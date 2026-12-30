//! Low-level global input hook built on `rdev`.
//!
//! `rdev::listen` blocks and has no stop API, so the hook thread is installed
//! once and lives until the process exits; `picker.enabled` gates every trigger
//! instead of removing the hook. The callback only maintains a small state
//! machine and forwards work through channels: staying below the ~300 ms
//! low-level hook budget is a hard requirement, otherwise Windows silently
//! drops the hook.

use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use rdev::{listen, Button, Event, EventType, Key};

use super::{ActionRequest, Inner, TriggerSource};

/// Fallback drag distance in physical pixels (100% DPI). Production reads the
/// DPI-aware `SM_CXDRAG` value from [`crate::win32::drag_threshold_physical`],
/// this constant only backs the pure helpers and their tests.
const DRAG_THRESHOLD_PX: f64 = 4.0;

/// State tracked between events of the single hook callback.
#[derive(Default)]
struct HookState {
    mouse: Option<(f64, f64)>,
    press_origin: Option<(f64, f64)>,
    press_is_ibeam: bool,
    clicks: ClickChain,
    /// Modifier state for the Win+Shift+X screenshot shortcut.
    meta: bool,
    shift: bool,
    /// `true` once the shortcut fired, so auto-repeat only starts one capture.
    capture_fired: bool,
}

/// Tracks consecutive non-drag clicks so double/triple click selections can
/// trigger a capture while a single click stays silent (no UIA per click).
#[derive(Default)]
struct ClickChain {
    /// Release instant of the previous click in the chain.
    released_at: Option<Instant>,
    /// Release position of the previous click in the chain.
    point: Option<(f64, f64)>,
    /// Number of clicks in the current chain (0 = no chain).
    count: u32,
    /// Physical position tolerance (`SM_CXDOUBLECLK` at the monitor DPI);
    /// `None` falls back to [`DRAG_THRESHOLD_PX`].
    slop: Option<f64>,
}

impl ClickChain {
    /// Folds one click release into the chain and returns the new run length.
    /// Releasing too late or too far from the previous click starts a new chain.
    fn register(&mut self, point: (f64, f64), now: Instant, double_click_time: Duration) -> u32 {
        let slop = self.slop.unwrap_or(DRAG_THRESHOLD_PX);
        let continues = match (self.released_at, self.point) {
            (Some(released_at), Some(previous)) => {
                now.saturating_duration_since(released_at) <= double_click_time
                    && points_within(previous, point, slop)
            }
            _ => false,
        };
        self.count = if continues {
            self.count.saturating_add(1)
        } else {
            1
        };
        self.released_at = Some(now);
        self.point = Some(point);
        self.count
    }

    /// A drag selects text on its own, so it ends any multi-click chain.
    fn reset(&mut self) {
        self.released_at = None;
        self.point = None;
        self.count = 0;
    }
}

/// Spawns the hook thread. Called once by [`super::SelectionService::start`].
pub(super) fn start(inner: Arc<Inner>) {
    let logger = inner.logger.clone();
    let spawned = thread::Builder::new()
        .name("lexora-hook".to_string())
        .spawn(move || run(inner));
    if let Err(error) = spawned {
        logger.error(&format!("无法启动全局输入钩子线程：{error}"));
    }
}

fn run(inner: Arc<Inner>) {
    let mut consecutive_failures = 0u32;
    loop {
        let callback_inner = inner.clone();
        let mut state = HookState::default();
        let result = listen(move |event| on_event(&callback_inner, &mut state, event));
        let delay = if cfg!(target_os = "macos") && consecutive_failures >= 2 {
            Duration::from_secs(5)
        } else {
            Duration::from_secs(1)
        };
        match result {
            Ok(()) => {
                consecutive_failures = 0;
                inner.logger.warn("全局输入钩子已停止，1 秒后尝试重启");
            }
            Err(error) => {
                consecutive_failures = consecutive_failures.saturating_add(1);
                if consecutive_failures <= 3 || consecutive_failures % 12 == 0 {
                    inner.logger.warn(&format!(
                        "全局输入钩子安装失败：{error:?}，{} 秒后重试",
                        delay.as_secs()
                    ));
                }
            }
        }
        thread::sleep(delay);
    }
}

fn on_event(inner: &Arc<Inner>, state: &mut HookState, event: Event) {
    match event.event_type {
        EventType::KeyPress(key) => {
            if inner.consume_synthetic_key(true, key) {
                return;
            }
            inner.record_user_key();
            handle_key_press(inner, state, key);
        }
        EventType::KeyRelease(key) => {
            if inner.consume_synthetic_key(false, key) {
                return;
            }
            handle_key_release(state, key);
        }
        EventType::MouseMove { x, y } => state.mouse = Some((x, y)),
        EventType::ButtonPress(Button::Left) => {
            inner.record_user_mouse();
            handle_left_press(inner, state);
        }
        EventType::ButtonRelease(Button::Left) => handle_left_release(inner, state),
        // Any other user input means the toolbar is in the way: hide it so the
        // application under the cursor keeps receiving normal input.
        EventType::ButtonPress(Button::Right) | EventType::ButtonPress(Button::Middle) => {
            inner.record_user_mouse();
            dismiss_picker_on_input(inner, "鼠标按键");
        }
        // Wheel over a toolbar-only capsule dismisses it (the capsule is in the
        // way of normal scrolling). While a result panel is open the shell vetoes
        // this dismissal via `panel_open`, so long content stays scrollable.
        EventType::Wheel { .. } => {
            inner.record_user_mouse();
            dismiss_picker_on_input(inner, "滚轮");
        }
        _ => {}
    }
}

/// Keyboard input: track the Win/Shift modifiers, start a screenshot on
/// Win+Shift+X, and otherwise keep the legacy "typing dismisses the toolbar"
/// behavior.
fn handle_key_press(inner: &Arc<Inner>, state: &mut HookState, key: Key) {
    match key {
        Key::MetaLeft | Key::MetaRight => state.meta = true,
        Key::ShiftLeft | Key::ShiftRight => state.shift = true,
        Key::KeyX => {}
        _ => {}
    }
    if !key_dismisses_picker(key) {
        return;
    }
    dismiss_picker_on_input(inner, "键盘操作");
}

/// Modifier and lock keys must never dismiss the selection toolbar. rdev can
/// report repeated `KeyPress(CapsLock)` events while Caps Lock is toggled or
/// held, even without any new user input; treating those as typing made the
/// toolbar disappear by itself shortly after it settled. Shift/Ctrl/Alt/Win
/// alone are also not text input, so only non-modifier, non-lock keys dismiss.
fn key_dismisses_picker(key: Key) -> bool {
    !matches!(
        key,
        Key::CapsLock
            | Key::NumLock
            | Key::ScrollLock
            | Key::ShiftLeft
            | Key::ShiftRight
            | Key::ControlLeft
            | Key::ControlRight
            | Key::Alt
            | Key::AltGr
            | Key::MetaLeft
            | Key::MetaRight
    )
}

fn handle_key_release(state: &mut HookState, key: Key) {
    match key {
        Key::MetaLeft | Key::MetaRight => {
            state.meta = false;
            state.capture_fired = false;
        }
        Key::ShiftLeft | Key::ShiftRight => {
            state.shift = false;
            state.capture_fired = false;
        }
        Key::KeyX => state.capture_fired = false,
        _ => {}
    }
}

/// Hides an un-pinned toolbar when the user keeps typing/clicking.
///
/// The picker window is non-activating, so these events already go to the
/// foreground application; the toolbar only steps out of the way. A sticky
/// panel (pinned or an open result panel) is never dismissed this way.
fn dismiss_picker_on_input(inner: &Arc<Inner>, reason: &'static str) {
    if !inner.picker_visible.load(Ordering::Acquire) {
        return;
    }
    // A transient toolbar may sit above an open panel. Input dismisses only
    // that toolbar; the panel remains alive with its stream and pin state.
    //
    // Everything here is an atomic load on purpose: this runs inside the
    // low-level hook callback, where any blocking call (the Tauri window API
    // used to be queried here) can push the callback past
    // `LowLevelHooksTimeout` and make Windows silently drop the hook.
    if !inner.toolbar_visible.load(Ordering::Acquire)
        && (inner.panel_pinned.load(Ordering::Acquire) || inner.panel_open.load(Ordering::Acquire))
    {
        return;
    }
    inner.send_action(ActionRequest::DismissOnInput { reason });
}

fn handle_left_press(inner: &Arc<Inner>, state: &mut HookState) {
    // `ButtonRelease` carries no coordinates, so the latest `MouseMove` is the
    // drag origin. Mouse events are always delivered before the button event.
    state.press_origin = state.mouse;
    state.press_is_ibeam = crate::win32::is_ibeam_cursor();

    if !inner.picker_visible.load(Ordering::Acquire)
        || inner.panel_pinned.load(Ordering::Acquire)
        || inner.capture_active.load(Ordering::Acquire)
    {
        return;
    }
    if let Some((x, y)) = state.mouse {
        inner.send_action(ActionRequest::OutsideClick {
            x: x.round() as i32,
            y: y.round() as i32,
        });
    }
}

fn handle_left_release(inner: &Arc<Inner>, state: &mut HookState) {
    let press_is_ibeam = state.press_is_ibeam;
    state.press_is_ibeam = false;
    let Some(origin) = state.press_origin.take() else {
        return;
    };
    let Some(end) = state.mouse else {
        return;
    };

    let anchor = (end.0.round() as i32, end.1.round() as i32);
    // Both tolerances come from the shell's own metrics at the monitor DPI, so
    // a 100% screen uses 4 px instead of the old hard-coded 6 px (which made
    // short drags and slightly shaky double clicks go unnoticed).
    let drag_threshold = crate::win32::drag_threshold_physical(anchor.0, anchor.1);
    let click_slop = crate::win32::double_click_slop_physical(anchor.0, anchor.1);

    if is_drag_gesture(origin, end, drag_threshold) {
        state.clicks.reset();
        if !inner.enabled.load(Ordering::Acquire) {
            return;
        }
        let cursor_is_ibeam = press_is_ibeam || crate::win32::is_ibeam_cursor();
        inner.send_capture(TriggerSource::Mouse, Some(anchor), cursor_is_ibeam);
        return;
    }

    // Plain click: the first click of a chain never captures, only a
    // double/triple click selects a word or paragraph worth reading.
    state.clicks.slop = Some(click_slop);
    let count = state
        .clicks
        .register(end, Instant::now(), crate::win32::double_click_time());
    if count >= 2 && inner.enabled.load(Ordering::Acquire) {
        inner.send_capture(TriggerSource::Click, Some(anchor), false);
    }
}

/// A selection gesture needs a real drag, otherwise every click would fire UIA.
fn is_drag_gesture(origin: (f64, f64), end: (f64, f64), threshold: f64) -> bool {
    let dx = end.0 - origin.0;
    let dy = end.1 - origin.1;
    dx * dx + dy * dy >= threshold * threshold
}

/// True when two points are at most `threshold` physical pixels apart.
fn points_within(a: (f64, f64), b: (f64, f64), threshold: f64) -> bool {
    let dx = b.0 - a.0;
    let dy = b.1 - a.1;
    dx * dx + dy * dy <= threshold * threshold
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_inner() -> (
        tempfile::TempDir,
        Arc<Inner>,
        std::sync::mpsc::Receiver<ActionRequest>,
    ) {
        let dir = tempfile::TempDir::new().unwrap();
        let store = Arc::new(crate::settings::SettingsStore::load(
            dir.path().join("settings.json"),
        ));
        let logger = crate::logger::Logger::new(&dir.path().join("logs"), "hook-test");
        let service = super::super::SelectionService::new(store, logger);
        service.set_picker_visible(true);
        service.set_panel_open(true);
        let (sender, receiver) = std::sync::mpsc::channel();
        *super::super::lock(&service.inner.action_tx) = Some(sender);
        (dir, service.inner, receiver)
    }

    #[test]
    fn unpinned_panel_dismisses_on_press_without_repeating_on_release() {
        let (_dir, inner, receiver) = test_inner();
        let mut state = HookState {
            mouse: Some((100.0, 200.0)),
            ..Default::default()
        };
        handle_left_press(&inner, &mut state);
        assert!(matches!(
            receiver.try_recv(),
            Ok(ActionRequest::OutsideClick { x: 100, y: 200 })
        ));
        handle_left_release(&inner, &mut state);
        assert!(receiver.try_recv().is_err());
    }

    #[test]
    fn pinned_panel_and_screenshot_do_not_queue_outside_clicks() {
        let (_dir, inner, receiver) = test_inner();
        let mut state = HookState {
            mouse: Some((100.0, 200.0)),
            ..Default::default()
        };
        inner.panel_pinned.store(true, Ordering::Release);
        handle_left_press(&inner, &mut state);
        assert!(receiver.try_recv().is_err());
        inner.panel_pinned.store(false, Ordering::Release);
        inner.capture_active.store(true, Ordering::Release);
        handle_left_press(&inner, &mut state);
        assert!(receiver.try_recv().is_err());
    }

    #[test]
    fn outside_drag_queues_dismissal_before_release_capture() {
        let (_dir, inner, receiver) = test_inner();
        let mut state = HookState {
            mouse: Some((100.0, 200.0)),
            ..Default::default()
        };
        handle_left_press(&inner, &mut state);
        state.mouse = Some((160.0, 200.0));
        handle_left_release(&inner, &mut state);
        assert!(matches!(
            receiver.try_recv(),
            Ok(ActionRequest::OutsideClick { x: 100, y: 200 })
        ));
        match receiver.try_recv().unwrap() {
            ActionRequest::Capture(request) => {
                assert_eq!(request.source, TriggerSource::Mouse);
                assert_eq!(request.anchor, Some((160, 200)));
            }
            _ => panic!("drag release must queue a capture"),
        }
        assert!(receiver.try_recv().is_err());
    }

    /// System default double-click time, used by the pure-function tests.
    const TEST_DOUBLE_CLICK: Duration = Duration::from_millis(500);

    #[test]
    fn drag_threshold_is_four_physical_pixels_at_100_percent() {
        assert!(!is_drag_gesture((0.0, 0.0), (3.9, 0.0), DRAG_THRESHOLD_PX));
        assert!(is_drag_gesture((0.0, 0.0), (4.0, 0.0), DRAG_THRESHOLD_PX));
        assert!(is_drag_gesture((0.0, 0.0), (4.1, 0.0), DRAG_THRESHOLD_PX));
        // A 3-4-5 triangle is 5 px: above 4, below the old hard-coded 6.
        assert!(is_drag_gesture((0.0, 0.0), (3.0, 4.0), 5.0));
        assert!(!is_drag_gesture((0.0, 0.0), (3.0, 4.0), 6.0));
        // Negative directions work as well.
        assert!(is_drag_gesture(
            (100.0, 100.0),
            (93.0, 102.0),
            DRAG_THRESHOLD_PX
        ));
        assert!(is_drag_gesture((0.0, 0.0), (0.0, -4.0), DRAG_THRESHOLD_PX));
        assert!(!is_drag_gesture((0.0, 0.0), (0.0, 0.0), DRAG_THRESHOLD_PX));
    }

    #[test]
    fn click_points_use_the_system_double_click_slop() {
        assert!(points_within((0.0, 0.0), (0.0, 0.0), DRAG_THRESHOLD_PX));
        assert!(points_within((0.0, 0.0), (2.0, 2.0), DRAG_THRESHOLD_PX));
        assert!(points_within((0.0, 0.0), (4.0, 0.0), DRAG_THRESHOLD_PX));
        assert!(!points_within((0.0, 0.0), (4.0, 1.0), DRAG_THRESHOLD_PX));
        assert!(!points_within(
            (100.0, 100.0),
            (100.0, 110.0),
            DRAG_THRESHOLD_PX
        ));
    }

    #[test]
    fn nearby_click_within_double_click_time_counts_as_double_click() {
        let start = Instant::now();
        let mut chain = ClickChain::default();
        assert_eq!(chain.register((100.0, 100.0), start, TEST_DOUBLE_CLICK), 1);
        assert_eq!(
            chain.register(
                (101.0, 101.0),
                start + Duration::from_millis(120),
                TEST_DOUBLE_CLICK
            ),
            2
        );
        // Exactly at the double-click threshold is still one chain.
        assert_eq!(
            chain.register(
                (100.0, 100.0),
                start + Duration::from_millis(620),
                TEST_DOUBLE_CLICK
            ),
            3
        );
    }

    #[test]
    fn slow_follow_up_click_starts_a_new_chain() {
        let start = Instant::now();
        let mut chain = ClickChain::default();
        assert_eq!(chain.register((10.0, 10.0), start, TEST_DOUBLE_CLICK), 1);
        let count = chain.register(
            (10.0, 10.0),
            start + Duration::from_millis(600),
            TEST_DOUBLE_CLICK,
        );
        assert_eq!(count, 1);
    }

    #[test]
    fn distant_follow_up_click_starts_a_new_chain() {
        let start = Instant::now();
        let mut chain = ClickChain::default();
        assert_eq!(chain.register((10.0, 10.0), start, TEST_DOUBLE_CLICK), 1);
        let count = chain.register(
            (30.0, 10.0),
            start + Duration::from_millis(80),
            TEST_DOUBLE_CLICK,
        );
        assert_eq!(count, 1);
    }

    #[test]
    fn triple_click_counts_three_and_drag_resets_the_chain() {
        let start = Instant::now();
        let mut chain = ClickChain::default();
        let mut count = 0;
        for step in 0u64..3 {
            count = chain.register(
                (50.0, 50.0),
                start + Duration::from_millis(step * 100),
                TEST_DOUBLE_CLICK,
            );
        }
        assert_eq!(count, 3);

        chain.reset();
        assert_eq!(
            chain.register(
                (50.0, 50.0),
                start + Duration::from_millis(400),
                TEST_DOUBLE_CLICK
            ),
            1
        );
    }

    #[test]
    fn lock_and_modifier_keys_do_not_dismiss_the_selection_toolbar() {
        for key in [
            Key::CapsLock,
            Key::NumLock,
            Key::ScrollLock,
            Key::ShiftLeft,
            Key::ShiftRight,
            Key::ControlLeft,
            Key::ControlRight,
            Key::Alt,
            Key::AltGr,
            Key::MetaLeft,
            Key::MetaRight,
        ] {
            assert!(!key_dismisses_picker(key), "{key:?} must not dismiss the picker");
        }
        for key in [Key::KeyA, Key::KeyZ, Key::Return, Key::Escape, Key::Backspace, Key::Space] {
            assert!(key_dismisses_picker(key), "{key:?} should still dismiss the picker");
        }
    }

    fn key_event(event_type: EventType) -> Event {
        Event {
            time: std::time::SystemTime::now(),
            name: None,
            event_type,
        }
    }

    #[test]
    fn real_ctrl_bumps_key_seq_while_armed_synthetic_copy_is_filtered() {
        let (_dir, inner, receiver) = test_inner();
        inner.panel_open.store(false, Ordering::Release);
        let mut state = HookState::default();

        // A real Ctrl press records user intent without hiding the toolbar.
        assert_eq!(inner.user_key_seq(), 0);
        on_event(&inner, &mut state, key_event(EventType::KeyPress(Key::ControlLeft)));
        assert_eq!(inner.user_key_seq(), 1);
        assert!(receiver.try_recv().is_err());

        // Armed synthetic Ctrl+C events are swallowed: key_seq stays unchanged
        // and no DismissOnInput is emitted.
        inner.arm_synthetic_copy(false);
        for ev in [
            EventType::KeyPress(Key::ControlLeft),
            EventType::KeyPress(Key::KeyC),
            EventType::KeyRelease(Key::KeyC),
            EventType::KeyRelease(Key::ControlLeft),
        ] {
            on_event(&inner, &mut state, key_event(ev));
        }
        assert_eq!(inner.user_key_seq(), 1);
        assert!(receiver.try_recv().is_err());

        // Once the synthetic sequence finishes, real keys behave normally again.
        on_event(&inner, &mut state, key_event(EventType::KeyPress(Key::KeyC)));
        assert_eq!(inner.user_key_seq(), 2);
        assert!(matches!(
            receiver.try_recv(),
            Ok(ActionRequest::DismissOnInput { .. })
        ));
    }
}
