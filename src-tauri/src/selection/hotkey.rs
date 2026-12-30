//! Dedicated Win32 `RegisterHotKey` listener for explicitly capturing the
//! current text selection and showing the picker toolbar (default `Alt+C`).

use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use serde_json::json;
use tauri::{AppHandle, Manager};

use crate::engine::EngineError;
use crate::settings::{normalize_picker_shortcut, parse_shortcut, Settings, Shortcut, DEFAULT_PICKER_SHORTCUT};
use crate::state::AppState;

/// Outcome of `picker_set_hotkey`, mapped to the contract JSON by the command.
pub enum SetHotkeyOutcome {
    Applied {
        shortcut: String,
        warning: Option<String>,
    },
    Failed {
        shortcut: String,
        error: String,
        hint: String,
    },
}

#[derive(Debug, Clone, Copy)]
enum HotkeyCommand {
    Register(Shortcut),
    Unregister,
}

struct HotkeyRequest {
    command: HotkeyCommand,
    reply: mpsc::Sender<Result<(), EngineError>>,
}

const HOTKEY_ID: i32 = 0x504B; // 'PK'
const HOTKEY_RELOAD_MESSAGE: u32 = 0x8004;

static HOTKEY_THREAD_ID: AtomicU32 = AtomicU32::new(0);
static CURRENT_HOTKEY: Mutex<Option<Shortcut>> = Mutex::new(None);
static PENDING_HOTKEY: Mutex<Option<HotkeyRequest>> = Mutex::new(None);

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn state_of(app: &AppHandle) -> Option<tauri::State<'_, Arc<AppState>>> {
    app.try_state::<Arc<AppState>>()
}

fn log_of(app: &AppHandle) -> Option<crate::logger::Logger> {
    state_of(app).map(|state| state.log.clone())
}

fn default_picker_shortcut() -> Shortcut {
    parse_shortcut(DEFAULT_PICKER_SHORTCUT).expect("the default picker shortcut must parse")
}

fn registered_shortcut() -> Option<Shortcut> {
    *lock(&CURRENT_HOTKEY)
}

fn persist_hotkey(app: &AppHandle, shortcut: &str) -> SetHotkeyOutcome {
    let Some(state) = state_of(app) else {
        return SetHotkeyOutcome::Applied {
            shortcut: shortcut.to_string(),
            warning: Some("快捷键已生效，但应用状态不可用，未能保存设置。".to_string()),
        };
    };
    match state
        .settings
        .update_json(json!({ "picker": { "hotkey": shortcut } }))
    {
        Ok(updated) => {
            state
                .log
                .info(&format!("picker hotkey updated to {}", updated.picker.hotkey));
            crate::commands::broadcast_state(app, &state);
            SetHotkeyOutcome::Applied {
                shortcut: updated.picker.hotkey,
                warning: None,
            }
        }
        Err(error) => {
            state
                .log
                .warn(&format!("picker hotkey applied but not persisted: {error}"));
            SetHotkeyOutcome::Applied {
                shortcut: shortcut.to_string(),
                warning: Some(format!("快捷键已生效，但保存设置失败：{error}")),
            }
        }
    }
}

/// Applies `picker_set_hotkey`: normalize → re-register when enabled (with
/// rollback on failure) → persist + broadcast.
#[cfg(windows)]
pub fn set_hotkey(app: &AppHandle, raw: &str) -> SetHotkeyOutcome {
    let settings = state_of(app)
        .map(|state| state.settings.get())
        .unwrap_or_default();
    let normalized = normalize_picker_shortcut(raw);
    let requested = parse_shortcut(&normalized).unwrap_or_else(default_picker_shortcut);

    if !settings.picker.hotkey_enabled {
        return persist_hotkey(app, &normalized);
    }
    let current = registered_shortcut();
    if current == Some(requested) {
        return persist_hotkey(app, &normalized);
    }
    if let Err(error) = request_command(HotkeyCommand::Register(requested)) {
        return SetHotkeyOutcome::Failed {
            shortcut: current
                .map(|shortcut| shortcut.label())
                .unwrap_or_else(|| normalized.clone()),
            error: error.message,
            hint: error.hint,
        };
    }
    persist_hotkey(app, &normalized)
}

/// Keeps the registered picker shortcut in sync with `settings.picker`.
#[cfg(windows)]
pub fn sync_hotkey(app: &AppHandle, settings: &Settings) {
    let desired = if settings.picker.hotkey_enabled {
        Some(parse_shortcut(&settings.picker.hotkey).unwrap_or_else(default_picker_shortcut))
    } else {
        None
    };
    if desired == registered_shortcut() {
        return;
    }
    let command = match desired {
        Some(shortcut) => HotkeyCommand::Register(shortcut),
        None => HotkeyCommand::Unregister,
    };
    match request_command(command) {
        Ok(()) => {
            let description = match desired {
                Some(shortcut) => format!("registered {}", shortcut.label()),
                None => "unregistered (disabled)".to_string(),
            };
            if let Some(state) = state_of(app) {
                state
                    .log
                    .info(&format!("picker hotkey synchronized: {description}"));
            }
        }
        Err(error) => {
            if let Some(state) = state_of(app) {
                state.log.warn(&format!(
                    "picker hotkey sync failed: {} / {}",
                    error.message, error.hint
                ));
            }
        }
    }
}

#[cfg(windows)]
fn request_command(command: HotkeyCommand) -> Result<(), EngineError> {
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::PostThreadMessageW;

    let thread_id = HOTKEY_THREAD_ID.load(Ordering::SeqCst);
    if thread_id == 0 {
        return Err(EngineError::new(
            "划词快捷键服务尚未就绪。",
            "请重启程序后重试。",
        ));
    }
    let (sender, receiver) = mpsc::channel();
    *lock(&PENDING_HOTKEY) = Some(HotkeyRequest {
        command,
        reply: sender,
    });
    let posted =
        unsafe { PostThreadMessageW(thread_id, HOTKEY_RELOAD_MESSAGE, WPARAM(0), LPARAM(0)) };
    if posted.is_err() {
        *lock(&PENDING_HOTKEY) = None;
        return Err(EngineError::new(
            "无法通知划词快捷键服务。",
            "请重试；若仍失败请重启程序。",
        ));
    }
    match receiver.recv_timeout(Duration::from_millis(1_500)) {
        Ok(Ok(())) => Ok(()),
        Ok(Err(error)) => Err(error),
        Err(_) => {
            *lock(&PENDING_HOTKEY) = None;
            Err(EngineError::new(
                "快捷键更新超时。",
                "请重试；若仍失败请重启程序。",
            ))
        }
    }
}

fn swap_hotkey<U, R>(
    unregister: U,
    previous: Option<Shortcut>,
    new: Shortcut,
    mut register: R,
) -> Result<(), EngineError>
where
    U: FnOnce(),
    R: FnMut(Shortcut) -> bool,
{
    unregister();
    if register(new) {
        return Ok(());
    }
    if let Some(previous) = previous {
        let _ = register(previous);
    }
    Err(EngineError::new(
        "快捷键注册失败（可能已被其他程序占用）",
        "请换一个组合键后重试",
    ))
}

/// Starts the dedicated Win32 message thread for the picker hotkey.
#[cfg(windows)]
pub fn start_hotkey_listener(app: AppHandle) {
    let thread_app = app.clone();
    let spawned = std::thread::Builder::new()
        .name("lexora-picker-hotkey".to_string())
        .spawn(move || {
            use windows::Win32::System::Threading::GetCurrentThreadId;
            use windows::Win32::UI::Input::KeyboardAndMouse::{
                RegisterHotKey, UnregisterHotKey, HOT_KEY_MODIFIERS,
            };
            use windows::Win32::UI::WindowsAndMessaging::{
                GetMessageW, PeekMessageW, MSG, PM_NOREMOVE, WM_HOTKEY,
            };

            fn register(shortcut: Shortcut) -> windows::core::Result<()> {
                let (modifiers, virtual_key) = crate::capture::native_hotkey(shortcut);
                unsafe {
                    RegisterHotKey(None, HOTKEY_ID, HOT_KEY_MODIFIERS(modifiers), virtual_key)
                }
            }

            let thread_id = unsafe { GetCurrentThreadId() };
            let mut queue_message = MSG::default();
            unsafe {
                let _ = PeekMessageW(&mut queue_message, None, 0, 0, PM_NOREMOVE);
            }

            let picker = thread_app
                .try_state::<Arc<AppState>>()
                .map(|state| state.settings.get().picker);
            let initial = match picker {
                Some(picker) if picker.hotkey_enabled => {
                    Some(parse_shortcut(&picker.hotkey).unwrap_or_else(default_picker_shortcut))
                }
                Some(_) => None,
                None => Some(default_picker_shortcut()),
            };
            match initial {
                Some(shortcut) => match register(shortcut) {
                    Ok(()) => {
                        *lock(&CURRENT_HOTKEY) = Some(shortcut);
                        if let Some(log) = log_of(&thread_app) {
                            log.info(&format!("picker hotkey registered: {}", shortcut.label()));
                        }
                    }
                    Err(error) => {
                        *lock(&CURRENT_HOTKEY) = None;
                        if let Some(log) = log_of(&thread_app) {
                            log.warn(&format!(
                                "picker hotkey {} registration failed: {error:?}",
                                shortcut.label()
                            ));
                        }
                    }
                },
                None => {
                    if let Some(log) = log_of(&thread_app) {
                        log.info("picker hotkey not registered: disabled");
                    }
                }
            }
            HOTKEY_THREAD_ID.store(thread_id, Ordering::SeqCst);

            loop {
                let mut message = MSG::default();
                let result = unsafe { GetMessageW(&mut message, None, 0, 0) };
                if result.0 <= 0 {
                    break;
                }
                if message.message == HOTKEY_RELOAD_MESSAGE {
                    let Some(request) = lock(&PENDING_HOTKEY).take() else {
                        continue;
                    };
                    match request.command {
                        HotkeyCommand::Register(shortcut) => {
                            let previous = registered_shortcut();
                            let outcome = swap_hotkey(
                                || unsafe {
                                    let _ = UnregisterHotKey(None, HOTKEY_ID);
                                },
                                previous,
                                shortcut,
                                |shortcut| register(shortcut).is_ok(),
                            );
                            match outcome {
                                Ok(()) => {
                                    *lock(&CURRENT_HOTKEY) = Some(shortcut);
                                    if let Some(log) = log_of(&thread_app) {
                                        log.info(&format!(
                                            "picker hotkey registered: {}",
                                            shortcut.label()
                                        ));
                                    }
                                    let _ = request.reply.send(Ok(()));
                                }
                                Err(error) => {
                                    if let Some(log) = log_of(&thread_app) {
                                        log.warn(&format!(
                                            "picker hotkey {} rejected: {}",
                                            shortcut.label(),
                                            error.message
                                        ));
                                    }
                                    let _ = request.reply.send(Err(error));
                                }
                            }
                        }
                        HotkeyCommand::Unregister => {
                            unsafe {
                                let _ = UnregisterHotKey(None, HOTKEY_ID);
                            }
                            *lock(&CURRENT_HOTKEY) = None;
                            if let Some(log) = log_of(&thread_app) {
                                log.info("picker hotkey unregistered: disabled");
                            }
                            let _ = request.reply.send(Ok(()));
                        }
                    }
                    continue;
                }
                if message.message != WM_HOTKEY || message.wParam.0 as i32 != HOTKEY_ID {
                    continue;
                }
                if let Some(state) = state_of(&thread_app) {
                    state.log.info("picker hotkey pressed: triggering capture");
                    state.selection.trigger_hotkey();
                }
            }

            unsafe {
                let _ = UnregisterHotKey(None, HOTKEY_ID);
            }
            *lock(&CURRENT_HOTKEY) = None;
            HOTKEY_THREAD_ID.store(0, Ordering::SeqCst);
        });
    if let Err(error) = spawned {
        if let Some(log) = log_of(&app) {
            log.warn(&format!("could not start picker hotkey thread: {error}"));
        }
    }
}

#[cfg(target_os = "macos")]
pub fn set_hotkey(app: &AppHandle, raw: &str) -> SetHotkeyOutcome {
    let settings = state_of(app)
        .map(|state| state.settings.get())
        .unwrap_or_default();
    let normalized = normalize_picker_shortcut(raw);
    let requested = parse_shortcut(&normalized).unwrap_or_else(default_picker_shortcut);
    if !settings.picker.hotkey_enabled {
        return persist_hotkey(app, &normalized);
    }
    if let Err(error) =
        crate::macos_hotkey::register_slot(app, crate::macos_hotkey::HotkeySlot::Picker, requested)
    {
        let fallback = crate::macos_hotkey::current_shortcut(crate::macos_hotkey::HotkeySlot::Picker)
            .map(|s| s.label())
            .unwrap_or_else(|| normalized.clone());
        return SetHotkeyOutcome::Failed {
            shortcut: fallback,
            error: error.message,
            hint: error.hint,
        };
    }
    persist_hotkey(app, &normalized)
}

#[cfg(target_os = "macos")]
pub fn sync_hotkey(app: &AppHandle, settings: &Settings) {
    if settings.picker.hotkey_enabled {
        let shortcut = parse_shortcut(&settings.picker.hotkey).unwrap_or_else(default_picker_shortcut);
        if let Err(error) =
            crate::macos_hotkey::register_slot(app, crate::macos_hotkey::HotkeySlot::Picker, shortcut)
        {
            if let Some(log) = log_of(app) {
                log.warn(&format!("picker hotkey sync failed: {} / {}", error.message, error.hint));
            }
        }
    } else {
        crate::macos_hotkey::unregister_slot(app, crate::macos_hotkey::HotkeySlot::Picker);
    }
}

#[cfg(target_os = "macos")]
pub fn start_hotkey_listener(app: AppHandle) {
    let settings = state_of(&app)
        .map(|state| state.settings.get())
        .unwrap_or_default();
    sync_hotkey(&app, &settings);
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn set_hotkey(app: &AppHandle, raw: &str) -> SetHotkeyOutcome {
    persist_hotkey(app, &normalize_picker_shortcut(raw))
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn sync_hotkey(_app: &AppHandle, _settings: &Settings) {}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn start_hotkey_listener(_app: AppHandle) {}
