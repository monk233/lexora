//! Raw UI Automation selection capture with an explicit watchdog.
//!
//! The `uiautomation` crate used by the research spike does not expose the
//! connection/transaction timeouts and its types are `!Send`, so the raw
//! `windows` COM interfaces are used directly:
//!
//! 1. every capture runs on its own `CoInitializeEx(MTA)` thread,
//! 2. `IUIAutomation2::SetConnectionTimeout(1500)` /
//!    `SetTransactionTimeout(1000)` limit the COM waits,
//! 3. the caller waits at most [`CAPTURE_TIMEOUT`] and abandons (detaches) the
//!    thread on timeout, because a hung provider can block a UIA call far
//!    beyond those limits.
//!
//! Focused element first, then `ElementFromPoint(mouse)` walking up to
//! [`MAX_PARENT_HOPS`] parents (Chromium and Office often expose the text
//! pattern on an ancestor of the element under the cursor).

use std::sync::mpsc;
use std::thread;
use std::time::Duration;

#[cfg(windows)]
use windows::core::Interface;
#[cfg(windows)]
use windows::Win32::Foundation::POINT;
#[cfg(windows)]
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
};
#[cfg(windows)]
use windows::Win32::UI::Accessibility::{
    CUIAutomation8, IUIAutomation, IUIAutomation2, IUIAutomationElement, IUIAutomationTextPattern,
    UIA_ButtonControlTypeId, UIA_CheckBoxControlTypeId, UIA_HeaderItemControlTypeId,
    UIA_MenuBarControlTypeId, UIA_MenuItemControlTypeId, UIA_RadioButtonControlTypeId,
    UIA_ScrollBarControlTypeId, UIA_SeparatorControlTypeId, UIA_SliderControlTypeId,
    UIA_SplitButtonControlTypeId, UIA_TabControlTypeId, UIA_TabItemControlTypeId,
    UIA_TextPatternId, UIA_ThumbControlTypeId, UIA_TitleBarControlTypeId,
    UIA_ToolBarControlTypeId, UIA_TreeItemControlTypeId, UIA_CONTROLTYPE_ID,
};

use super::win;

/// Hard watchdog for one capture attempt, including retries.
const CAPTURE_TIMEOUT: Duration = Duration::from_millis(1500);
/// `IUIAutomation2::SetConnectionTimeout` value in milliseconds.
const CONNECTION_TIMEOUT_MS: u32 = 1500;
/// `IUIAutomation2::SetTransactionTimeout` value in milliseconds.
const TRANSACTION_TIMEOUT_MS: u32 = 1000;
/// Number of focused-element attempts (first try + two retries).
const ATTEMPTS: u32 = 3;
/// Delay between attempts; some apps commit the selection on `WM_LBUTTONUP`.
const RETRY_DELAY: Duration = Duration::from_millis(150);
/// Maximum number of parents walked from the element under the mouse.
const MAX_PARENT_HOPS: usize = 6;
/// Text length requested per selection range.
const MAX_TEXT_LENGTH: i32 = 8192;

/// One successful capture: the selected text plus the image name of the process
/// that owns the element (used to re-check the blacklist).
pub(super) struct CapturedSelection {
    pub text: String,
    pub program_name: String,
}

/// Why a capture produced no text. The caller decides between retrying,
/// falling back to the clipboard and giving up.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum CaptureFailureKind {
    /// The element (and its inspected ancestors) exposes no `UIA_TextPattern`.
    NoTextPattern,
    /// `UIA_TextPattern` exists but the application reports no selection.
    EmptySelection,
    /// The watchdog fired: the target application did not answer in time.
    Timeout,
    /// COM / UIA client setup failed.
    Unavailable,
}

#[derive(Debug, Clone)]
pub(super) struct CaptureFailure {
    pub kind: CaptureFailureKind,
    pub detail: String,
}

impl CaptureFailure {
    fn new(kind: CaptureFailureKind, detail: impl Into<String>) -> Self {
        Self {
            kind,
            detail: detail.into(),
        }
    }
}

/// Returns `true` for interactive/chrome control types where a double click is
/// used to activate, expand, toggle or navigate rather than select readable text.
#[cfg(windows)]
fn is_non_text_click_control_type(control_type: UIA_CONTROLTYPE_ID) -> bool {
    matches!(
        control_type,
        UIA_TitleBarControlTypeId
            | UIA_ButtonControlTypeId
            | UIA_CheckBoxControlTypeId
            | UIA_RadioButtonControlTypeId
            | UIA_ScrollBarControlTypeId
            | UIA_SliderControlTypeId
            | UIA_TabControlTypeId
            | UIA_TabItemControlTypeId
            | UIA_ToolBarControlTypeId
            | UIA_TreeItemControlTypeId
            | UIA_ThumbControlTypeId
            | UIA_SplitButtonControlTypeId
            | UIA_HeaderItemControlTypeId
            | UIA_SeparatorControlTypeId
            | UIA_MenuBarControlTypeId
            | UIA_MenuItemControlTypeId
    )
}

/// Returns `true` when `(x, y)` falls inside the bounding rectangle, or when the
/// provider reports an empty/invalid rectangle (avoiding false rejections).
fn rect_contains_point(left: i32, top: i32, right: i32, bottom: i32, x: i32, y: i32) -> bool {
    if right <= left || bottom <= top {
        return true;
    }
    x >= left && x <= right && y >= top && y <= bottom
}

/// Reads the current text selection of the foreground application.
///
/// `mouse` is the physical cursor position used by the `ElementFromPoint`
/// fallback (and chrome/bounds checks when `click_trigger` is `true`). Returns
/// a user-facing failure message on timeout / unsupported applications; never
/// blocks longer than [`CAPTURE_TIMEOUT`].
pub(super) fn capture_selection(
    mouse: Option<(i32, i32)>,
    click_trigger: bool,
) -> Result<CapturedSelection, CaptureFailure> {
    let (sender, receiver) = mpsc::sync_channel(1);
    let spawned = thread::Builder::new()
        .name("lexora-uia".to_string())
        .spawn(move || {
            let result = capture_on_thread(mouse, click_trigger);
            // The receiver is gone when the watchdog already gave up.
            let _ = sender.send(result);
        });
    if let Err(error) = spawned {
        return Err(CaptureFailure::new(
            CaptureFailureKind::Unavailable,
            format!("无法启动取词线程：{error}"),
        ));
    }

    match receiver.recv_timeout(CAPTURE_TIMEOUT) {
        Ok(result) => result,
        Err(mpsc::RecvTimeoutError::Timeout) => {
            // Do not join: a stuck provider thread is abandoned on purpose.
            Err(CaptureFailure::new(
                CaptureFailureKind::Timeout,
                "读取选中文本超时，目标应用未响应",
            ))
        }
        Err(mpsc::RecvTimeoutError::Disconnected) => Err(CaptureFailure::new(
            CaptureFailureKind::Unavailable,
            "取词线程异常退出",
        )),
    }
}

#[cfg(windows)]
fn capture_on_thread(
    mouse: Option<(i32, i32)>,
    click_trigger: bool,
) -> Result<CapturedSelection, CaptureFailure> {
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED)
            .ok()
            .map_err(|error| {
                CaptureFailure::new(
                    CaptureFailureKind::Unavailable,
                    format!("COM 初始化失败：{error}"),
                )
            })?;
    }
    let result = capture_with_automation(mouse, click_trigger);
    unsafe {
        CoUninitialize();
    }
    result
}

#[cfg(windows)]
fn capture_with_automation(
    mouse: Option<(i32, i32)>,
    click_trigger: bool,
) -> Result<CapturedSelection, CaptureFailure> {
    let automation: IUIAutomation = unsafe { CoCreateInstance(&CUIAutomation8, None, CLSCTX_ALL) }
        .map_err(|error| {
            CaptureFailure::new(
                CaptureFailureKind::Unavailable,
                format!("创建 UI Automation 客户端失败：{error}"),
            )
        })?;

    unsafe {
        if let Ok(automation2) = automation.cast::<IUIAutomation2>() {
            let _ = automation2.SetConnectionTimeout(CONNECTION_TIMEOUT_MS);
            let _ = automation2.SetTransactionTimeout(TRANSACTION_TIMEOUT_MS);
        }
    }

    // For multi-click triggers, reject chrome/navigation controls under the
    // cursor before touching the focused element so double-clicking a tab,
    // tree node, button, title bar or scrollbar never captures stale text.
    if click_trigger {
        if let Some((x, y)) = mouse {
            if let Ok(element) = unsafe { automation.ElementFromPoint(POINT { x, y }) } {
                if let Ok(control_type) = unsafe { element.CurrentControlType() } {
                    if is_non_text_click_control_type(control_type) {
                        return Err(CaptureFailure::new(
                            CaptureFailureKind::NoTextPattern,
                            "点击位置为非文本控件",
                        ));
                    }
                }
            }
        }
    }

    let required_point = if click_trigger { mouse } else { None };
    let mut last_error = CaptureFailure::new(CaptureFailureKind::Unavailable, "未获取到选中文本");
    for attempt in 0..ATTEMPTS {
        match read_focused_selection(&automation, required_point) {
            Ok(selection) => return Ok(selection),
            Err(failure) => {
                // A missing text pattern will not appear by waiting; only an
                // empty selection can still be committed by the application
                // right after `WM_LBUTTONUP`. Retrying the former wasted ~300 ms
                // that the clipboard fallback now uses instead.
                let retry = failure.kind == CaptureFailureKind::EmptySelection;
                last_error = failure;
                if !retry {
                    break;
                }
            }
        }
        if attempt + 1 < ATTEMPTS {
            thread::sleep(RETRY_DELAY);
        }
    }

    // Fallback for applications whose focused element is a container without a
    // text pattern.
    if let Some((x, y)) = mouse {
        match read_point_selection(&automation, x, y) {
            Ok(Some(selection)) => return Ok(selection),
            Ok(None) => {}
            Err(failure) => {
                if last_error.kind == CaptureFailureKind::EmptySelection {
                    last_error = failure;
                }
            }
        }
    }

    Err(last_error)
}

#[cfg(windows)]
fn read_focused_selection(
    automation: &IUIAutomation,
    required_point: Option<(i32, i32)>,
) -> Result<CapturedSelection, CaptureFailure> {
    unsafe {
        let element = automation.GetFocusedElement().map_err(|error| {
            CaptureFailure::new(
                CaptureFailureKind::Unavailable,
                format!("无法获取焦点控件：{error}"),
            )
        })?;
        read_element_selection(&element, required_point)
    }
}

#[cfg(windows)]
fn read_point_selection(
    automation: &IUIAutomation,
    x: i32,
    y: i32,
) -> Result<Option<CapturedSelection>, CaptureFailure> {
    unsafe {
        let mut element = automation
            .ElementFromPoint(POINT { x, y })
            .map_err(|error| {
                CaptureFailure::new(
                    CaptureFailureKind::NoTextPattern,
                    format!("鼠标位置没有可用的 UI 元素：{error}"),
                )
            })?;
        let walker = automation.ControlViewWalker().ok();
        for _ in 0..MAX_PARENT_HOPS {
            if let Ok(selection) = read_element_selection(&element, None) {
                return Ok(Some(selection));
            }
            let Some(walker) = walker.as_ref() else {
                break;
            };
            match walker.GetParentElement(&element) {
                Ok(parent) => element = parent,
                Err(_) => break,
            }
        }
        Ok(None)
    }
}

/// Reads the selection of one element through `UIA_TextPatternId`.
#[cfg(windows)]
fn read_element_selection(
    element: &IUIAutomationElement,
    required_point: Option<(i32, i32)>,
) -> Result<CapturedSelection, CaptureFailure> {
    unsafe {
        let pattern: IUIAutomationTextPattern = element
            .GetCurrentPatternAs(UIA_TextPatternId)
            .map_err(|error| {
                CaptureFailure::new(
                    CaptureFailureKind::NoTextPattern,
                    format!("控件不支持文本选区：{error}"),
                )
            })?;
        let ranges = pattern.GetSelection().map_err(|error| {
            CaptureFailure::new(
                CaptureFailureKind::EmptySelection,
                format!("读取选区失败：{error}"),
            )
        })?;
        let count = ranges.Length().map_err(|error| {
            CaptureFailure::new(
                CaptureFailureKind::EmptySelection,
                format!("读取选区数量失败：{error}"),
            )
        })?;
        if count <= 0 {
            return Err(CaptureFailure::new(
                CaptureFailureKind::EmptySelection,
                "没有选中文本",
            ));
        }

        if let Some((x, y)) = required_point {
            if let Ok(rect) = element.CurrentBoundingRectangle() {
                if !rect_contains_point(rect.left, rect.top, rect.right, rect.bottom, x, y) {
                    return Err(CaptureFailure::new(
                        CaptureFailureKind::EmptySelection,
                        "选区不在双击位置",
                    ));
                }
            }
        }

        let mut text = String::new();
        for index in 0..count {
            let range = ranges.GetElement(index).map_err(|error| {
                CaptureFailure::new(
                    CaptureFailureKind::EmptySelection,
                    format!("读取选区失败：{error}"),
                )
            })?;
            let value = range.GetText(MAX_TEXT_LENGTH).map_err(|error| {
                CaptureFailure::new(
                    CaptureFailureKind::EmptySelection,
                    format!("读取选区文本失败：{error}"),
                )
            })?;
            text.push_str(&value.to_string());
        }

        let text = text.trim().to_string();
        if text.is_empty() {
            return Err(CaptureFailure::new(
                CaptureFailureKind::EmptySelection,
                "没有选中文本",
            ));
        }

        let pid = element.CurrentProcessId().unwrap_or(0).max(0) as u32;
        Ok(CapturedSelection {
            text,
            program_name: win::process_image_name(pid),
        })
    }
}

#[cfg(target_os = "macos")]
fn capture_on_thread(
    _mouse: Option<(i32, i32)>,
    _click_trigger: bool,
) -> Result<CapturedSelection, CaptureFailure> {
    use std::ffi::c_void;

    const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXUIElementCreateSystemWide() -> *mut c_void;
        fn AXUIElementCopyAttributeValue(
            element: *mut c_void,
            attribute: *const c_void,
            value: *mut *mut c_void,
        ) -> i32;
        fn AXUIElementGetPid(element: *mut c_void, pid: *mut i32) -> i32;
        fn AXIsProcessTrusted() -> bool;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFRelease(cf: *const c_void);
        fn CFStringCreateWithBytes(
            alloc: *const c_void,
            bytes: *const u8,
            num_bytes: isize,
            encoding: u32,
            is_external_representation: bool,
        ) -> *const c_void;
        fn CFStringGetTypeID() -> usize;
        fn CFGetTypeID(cf: *const c_void) -> usize;
        fn CFStringGetLength(s: *const c_void) -> isize;
        fn CFStringGetMaximumSizeForEncoding(length: isize, encoding: u32) -> isize;
        fn CFStringGetCString(
            s: *const c_void,
            buffer: *mut u8,
            buffer_size: isize,
            encoding: u32,
        ) -> bool;
    }

    unsafe {
        if !AXIsProcessTrusted() {
            return Err(CaptureFailure::new(
                CaptureFailureKind::Unavailable,
                "未授予 macOS 辅助功能权限",
            ));
        }
        let system = AXUIElementCreateSystemWide();
        if system.is_null() {
            return Err(CaptureFailure::new(
                CaptureFailureKind::Unavailable,
                "无法连接辅助功能服务",
            ));
        }
        let attr_focused = CFStringCreateWithBytes(
            std::ptr::null(),
            b"AXFocusedUIElement".as_ptr(),
            "AXFocusedUIElement".len() as isize,
            K_CF_STRING_ENCODING_UTF8,
            false,
        );
        let mut focused: *mut c_void = std::ptr::null_mut();
        let err = AXUIElementCopyAttributeValue(system, attr_focused, &mut focused);
        CFRelease(attr_focused);
        CFRelease(system);
        if err != 0 || focused.is_null() {
            return Err(CaptureFailure::new(
                CaptureFailureKind::NoTextPattern,
                "当前焦点元素不支持辅助功能取词",
            ));
        }
        let mut pid = 0i32;
        let _ = AXUIElementGetPid(focused, &mut pid);
        let attr_text = CFStringCreateWithBytes(
            std::ptr::null(),
            b"AXSelectedText".as_ptr(),
            "AXSelectedText".len() as isize,
            K_CF_STRING_ENCODING_UTF8,
            false,
        );
        let mut value: *mut c_void = std::ptr::null_mut();
        let text_err = AXUIElementCopyAttributeValue(focused, attr_text, &mut value);
        CFRelease(attr_text);
        CFRelease(focused);
        if text_err != 0 || value.is_null() {
            return Err(CaptureFailure::new(
                CaptureFailureKind::NoTextPattern,
                "当前应用未暴露选中文本",
            ));
        }
        let is_string = CFGetTypeID(value) == CFStringGetTypeID();
        let text = if is_string {
            let len = CFStringGetLength(value);
            let max_bytes = CFStringGetMaximumSizeForEncoding(len, K_CF_STRING_ENCODING_UTF8) + 1;
            let mut buf = vec![0u8; max_bytes.max(1) as usize];
            if CFStringGetCString(value, buf.as_mut_ptr(), max_bytes, K_CF_STRING_ENCODING_UTF8) {
                let end = buf.iter().position(|b| *b == 0).unwrap_or(buf.len());
                String::from_utf8_lossy(&buf[..end]).into_owned()
            } else {
                String::new()
            }
        } else {
            String::new()
        };
        CFRelease(value);
        if text.trim().is_empty() {
            return Err(CaptureFailure::new(
                CaptureFailureKind::EmptySelection,
                "未检测到选中文本",
            ));
        }
        let program_name = if pid > 0 {
            win::process_image_name(pid as u32)
        } else {
            String::new()
        };
        Ok(CapturedSelection { text, program_name })
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
fn capture_on_thread(
    _mouse: Option<(i32, i32)>,
    _click_trigger: bool,
) -> Result<CapturedSelection, CaptureFailure> {
    Err(CaptureFailure::new(
        CaptureFailureKind::Unavailable,
        "当前平台不支持辅助功能取词",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    use windows::Win32::UI::Accessibility::{
        UIA_DocumentControlTypeId, UIA_EditControlTypeId, UIA_GroupControlTypeId,
        UIA_HyperlinkControlTypeId, UIA_ListItemControlTypeId, UIA_PaneControlTypeId,
        UIA_TextControlTypeId,
    };

    #[cfg(windows)]
    #[test]
    fn non_text_click_control_types_reject_chrome_and_keep_text_surfaces() {
        for control_type in [
            UIA_TitleBarControlTypeId,
            UIA_ButtonControlTypeId,
            UIA_CheckBoxControlTypeId,
            UIA_RadioButtonControlTypeId,
            UIA_ScrollBarControlTypeId,
            UIA_SliderControlTypeId,
            UIA_TabControlTypeId,
            UIA_TabItemControlTypeId,
            UIA_ToolBarControlTypeId,
            UIA_TreeItemControlTypeId,
            UIA_ThumbControlTypeId,
            UIA_SplitButtonControlTypeId,
            UIA_HeaderItemControlTypeId,
            UIA_SeparatorControlTypeId,
            UIA_MenuBarControlTypeId,
            UIA_MenuItemControlTypeId,
        ] {
            assert!(
                is_non_text_click_control_type(control_type),
                "{control_type:?} should be excluded for click triggers"
            );
        }

        for control_type in [
            UIA_TextControlTypeId,
            UIA_EditControlTypeId,
            UIA_DocumentControlTypeId,
            UIA_HyperlinkControlTypeId,
            UIA_ListItemControlTypeId,
            UIA_PaneControlTypeId,
            UIA_GroupControlTypeId,
        ] {
            assert!(
                !is_non_text_click_control_type(control_type),
                "{control_type:?} must remain eligible for click triggers"
            );
        }
    }

    #[test]
    fn rect_contains_point_checks_bounds_and_allows_empty_rects() {
        assert!(rect_contains_point(10, 20, 100, 80, 50, 50));
        assert!(rect_contains_point(10, 20, 100, 80, 10, 20));
        assert!(rect_contains_point(10, 20, 100, 80, 100, 80));
        assert!(!rect_contains_point(10, 20, 100, 80, 9, 50));
        assert!(!rect_contains_point(10, 20, 100, 80, 50, 81));
        // Empty/invalid provider rectangles do not falsely reject a valid selection.
        assert!(rect_contains_point(0, 0, 0, 0, 500, 500));
        assert!(rect_contains_point(100, 50, 100, 80, 500, 500));
        assert!(rect_contains_point(10, 80, 100, 20, 500, 500));
    }
}
