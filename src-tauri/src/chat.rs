//! Quick-chat mini window: lifecycle, global hotkey, session persistence and
//! message sanitization.
//!
//! The window is a frameless, always-on-top, taskbar-hidden floating panel
//! (`label = "chat"`). It is toggled by a dedicated Windows hotkey thread
//! (default `Ctrl+Alt+Space`), by `chat_open` / `chat_hide`, or by the
//! renderer's close button. Hiding only hides the webview and aborts any
//! running chat stream; the conversation itself is persisted as
//! `<data>/chat-session.json`.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition};

use crate::engine::EngineError;
use crate::settings::{
    normalize_chat_shortcut, parse_shortcut, Settings, Shortcut, DEFAULT_CHAT_SHORTCUT,
};
use crate::state::{lock, AppState};

/// Tauri label of the chat window (`tauri.conf.json`).
pub const CHAT_LABEL: &str = "chat";
/// Event pushed to the renderer when the panel is shown.
pub const EVENT_SHOW: &str = "chat-show";
/// Event pushed to the renderer when the effective UI language changes.
pub const EVENT_LOCALE: &str = "chat-locale";
/// Streaming event emitted to the chat window only: `chunk | done | error`.
pub const EVENT_STREAM: &str = "chat-event";
/// Conversation file inside `<data>/`.
pub const SESSION_FILE_NAME: &str = "chat-session.json";
const SESSION_VERSION: u32 = 1;
/// Context sent to the model: recent messages and a bounded character budget.
pub const MAX_CHAT_MESSAGES: usize = 20;
pub const MAX_CHAT_CHARS: usize = 8_000;
pub const MAX_CHAT_MESSAGE_CHARS: usize = 4_000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(default)]
struct SessionFile {
    version: u32,
    messages: Vec<ChatMessage>,
    updated_at: u64,
}

impl Default for SessionFile {
    fn default() -> Self {
        Self {
            version: SESSION_VERSION,
            messages: Vec::new(),
            updated_at: 0,
        }
    }
}

/// Keeps only user/assistant messages, trims content and retains the newest
/// complete turns within both the message-count and character budgets.
pub fn sanitize_messages(messages: &[ChatMessage]) -> Vec<ChatMessage> {
    let mut cleaned: Vec<ChatMessage> = Vec::new();
    for message in messages {
        let role = match message.role.trim().to_ascii_lowercase().as_str() {
            "user" => "user",
            "assistant" => "assistant",
            _ => continue,
        };
        let content: String = message
            .content
            .trim()
            .chars()
            .take(MAX_CHAT_MESSAGE_CHARS)
            .collect();
        if content.is_empty() {
            continue;
        }
        cleaned.push(ChatMessage {
            role: role.to_string(),
            content,
        });
    }
    // Keep the newest messages within both limits. Always retain at least the
    // final message so a very long prompt still reaches the model.
    let mut kept_reversed: Vec<ChatMessage> = Vec::new();
    let mut chars = 0usize;
    for message in cleaned.into_iter().rev() {
        let size = message.content.chars().count();
        if !kept_reversed.is_empty()
            && (kept_reversed.len() >= MAX_CHAT_MESSAGES || chars + size > MAX_CHAT_CHARS)
        {
            break;
        }
        chars += size;
        kept_reversed.push(message);
    }
    kept_reversed.reverse();
    kept_reversed
}

pub struct ChatStore {
    path: PathBuf,
    messages: Mutex<Vec<ChatMessage>>,
}

impl ChatStore {
    pub fn load(path: PathBuf) -> Self {
        let messages = std::fs::read_to_string(&path)
            .ok()
            .and_then(|text| serde_json::from_str::<SessionFile>(&text).ok())
            .map(|file| sanitize_messages(&file.messages))
            .unwrap_or_default();
        Self {
            path,
            messages: Mutex::new(messages),
        }
    }

    pub fn messages(&self) -> Vec<ChatMessage> {
        lock(&self.messages).clone()
    }

    /// Sanitizes and persists a conversation atomically, returning the version
    /// that is actually stored.
    pub fn save(&self, messages: &[ChatMessage]) -> Result<Vec<ChatMessage>, String> {
        let sanitized = sanitize_messages(messages);
        let file = SessionFile {
            version: SESSION_VERSION,
            messages: sanitized.clone(),
            updated_at: now_millis(),
        };
        if let Some(parent) = self.path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let tmp = self.path.with_extension("json.tmp");
        let body = serde_json::to_string_pretty(&file).map_err(|error| error.to_string())?;
        std::fs::write(&tmp, body).map_err(|error| error.to_string())?;
        if let Err(error) = std::fs::rename(&tmp, &self.path) {
            let _ = std::fs::remove_file(&self.path);
            std::fs::rename(&tmp, &self.path)
                .map_err(|second| format!("{error}; retry failed: {second}"))?;
        }
        *lock(&self.messages) = sanitized.clone();
        Ok(sanitized)
    }

    pub fn clear(&self) -> Result<(), String> {
        *lock(&self.messages) = Vec::new();
        match std::fs::remove_file(&self.path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error.to_string()),
        }
    }
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

fn state_of(app: &AppHandle) -> Option<tauri::State<'_, Arc<AppState>>> {
    app.try_state::<Arc<AppState>>()
}

pub fn is_enabled(app: &AppHandle) -> bool {
    state_of(app)
        .map(|state| state.settings.get().chat.enabled)
        .unwrap_or(false)
}

pub fn is_visible(app: &AppHandle) -> bool {
    app.get_webview_window(CHAT_LABEL)
        .and_then(|window| window.is_visible().ok())
        .unwrap_or(false)
}

/// Shows, unminimizes and focuses the chat window; the renderer receives
/// `chat-show` and focuses its composer.
pub fn show(app: &AppHandle) {
    let Some(window) = app.get_webview_window(CHAT_LABEL) else {
        if let Some(state) = state_of(app) {
            state.log.warn("chat window missing");
        }
        return;
    };
    let pinned = state_of(app)
        .map(|state| state.settings.get().chat.pinned)
        .unwrap_or(true);
    let _ = window.set_always_on_top(pinned);
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    let _ = app.emit_to(CHAT_LABEL, EVENT_SHOW, serde_json::json!({}));
    if let Some(state) = state_of(app) {
        state.log.info("chat window shown");
    }
}

/// Persists and applies the "pin on top" state of the mini window.
pub fn set_pinned(app: &AppHandle, pinned: bool) -> bool {
    let Some(state) = state_of(app) else {
        return false;
    };
    if let Err(error) = state
        .settings
        .update_json(serde_json::json!({ "chat": { "pinned": pinned } }))
    {
        state
            .log
            .warn(&format!("could not persist chat pin state: {error}"));
        return false;
    }
    if let Some(window) = app.get_webview_window(CHAT_LABEL) {
        let _ = window.set_always_on_top(pinned);
    }
    state
        .log
        .info(&format!("chat window pinned={pinned}"));
    true
}

/// Hides the panel and aborts the active stream (keeping the persisted session).
pub fn hide(app: &AppHandle) {
    let Some(window) = app.get_webview_window(CHAT_LABEL) else {
        return;
    };
    let was_visible = window.is_visible().unwrap_or(false);
    if was_visible {
        let _ = window.hide();
    }
    if let Some(state) = state_of(app) {
        if was_visible {
            state.abort_chat();
            state.log.info("chat window hidden");
        }
    }
}

pub fn toggle(app: &AppHandle) {
    if !is_enabled(app) {
        return;
    }
    if is_visible(app) {
        hide(app);
    } else {
        show(app);
    }
}

/// Moves the frameless window by a logical-pixel delta while clamped to the
/// virtual desktop.
pub fn drag_panel(app: &AppHandle, dx: f64, dy: f64) -> bool {
    let Some(window) = app.get_webview_window(CHAT_LABEL) else {
        return false;
    };
    if !window.is_visible().unwrap_or(false) || !dx.is_finite() || !dy.is_finite() {
        return false;
    }
    let scale = window
        .scale_factor()
        .ok()
        .filter(|value| value.is_finite() && *value > 0.1)
        .unwrap_or(1.0);
    let Ok(current) = window.outer_position() else {
        return false;
    };
    let size = window.outer_size().unwrap_or(tauri::PhysicalSize::new(1, 1));
    let x = current.x + (dx * scale).round() as i32;
    let y = current.y + (dy * scale).round() as i32;
    let (x, y) =
        crate::win32::clamp_to_virtual_screen(x, y, size.width as i32, size.height as i32);
    window.set_position(PhysicalPosition::new(x, y)).is_ok()
}

pub fn handle_destroyed(app: &AppHandle) {
    if let Some(state) = state_of(app) {
        state.abort_chat();
        state.log.info("chat window destroyed");
    }
}

// ---------------------------------------------------------------------------
// Global hotkey thread
// ---------------------------------------------------------------------------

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

const HOTKEY_ID: i32 = 0x4348; // 'CH'
const HOTKEY_RELOAD_MESSAGE: u32 = 0x8002;
static HOTKEY_THREAD_ID: AtomicU32 = AtomicU32::new(0);
static CURRENT_HOTKEY: Mutex<Option<Shortcut>> = Mutex::new(None);
static PENDING_HOTKEY: Mutex<Option<HotkeyRequest>> = Mutex::new(None);

fn default_chat_shortcut() -> Shortcut {
    parse_shortcut(DEFAULT_CHAT_SHORTCUT).expect("the default chat shortcut must parse")
}

fn registered_shortcut() -> Option<Shortcut> {
    *lock(&CURRENT_HOTKEY)
}

fn persist_hotkey(app: &AppHandle, shortcut: &str) -> SetHotkeyOutcome {
    let Some(state) = state_of(app) else {
        return SetHotkeyOutcome::Applied {
            shortcut: shortcut.to_string(),
            warning: None,
        };
    };
    match state
        .settings
        .update_json(serde_json::json!({ "chat": { "hotkey": shortcut } }))
    {
        Ok(updated) => {
            if let Some(state) = state_of(app) {
                state
                    .log
                    .info(&format!("chat hotkey updated to {}", updated.chat.hotkey));
                // Keep the settings window and chat renderer in sync with the
                // canonical shortcut saved by the dedicated hotkey command.
                crate::commands::broadcast_state(app, &state);
            }
            SetHotkeyOutcome::Applied {
                shortcut: updated.chat.hotkey,
                warning: None,
            }
        }
        Err(error) => SetHotkeyOutcome::Applied {
            shortcut: shortcut.to_string(),
            warning: Some(format!("快捷键已生效但保存失败：{error}")),
        },
    }
}

pub fn set_hotkey(app: &AppHandle, raw: &str) -> SetHotkeyOutcome {
    let settings = state_of(app)
        .map(|state| state.settings.get())
        .unwrap_or_default();
    let normalized = normalize_chat_shortcut(raw);
    let requested = parse_shortcut(&normalized).unwrap_or_else(default_chat_shortcut);
    if !settings.chat.enabled {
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

/// Keeps the chat hotkey thread in sync after settings changes.
pub fn sync_hotkey(app: &AppHandle, settings: &Settings) {
    let desired = if settings.chat.enabled {
        Some(parse_shortcut(&settings.chat.hotkey).unwrap_or_else(default_chat_shortcut))
    } else {
        None
    };
    if !settings.chat.enabled && is_visible(app) {
        hide(app);
    }
    if desired == registered_shortcut() {
        return;
    }
    let command = match desired {
        Some(shortcut) => HotkeyCommand::Register(shortcut),
        None => HotkeyCommand::Unregister,
    };
    match request_command(command) {
        Ok(()) => {
            if let Some(state) = state_of(app) {
                let description = match desired {
                    Some(shortcut) => format!("registered {}", shortcut.label()),
                    None => "unregistered (disabled)".to_string(),
                };
                state
                    .log
                    .info(&format!("chat hotkey synchronized: {description}"));
            }
        }
        Err(error) => {
            if let Some(state) = state_of(app) {
                state.log.warn(&format!(
                    "chat hotkey sync failed: {} / {}",
                    error.message, error.hint
                ));
            }
        }
    }
}

fn request_command(command: HotkeyCommand) -> Result<(), EngineError> {
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::PostThreadMessageW;

    let thread_id = HOTKEY_THREAD_ID.load(Ordering::SeqCst);
    if thread_id == 0 {
        return Err(EngineError::new(
            "快速聊天快捷键服务尚未就绪。",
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
            "无法通知快速聊天快捷键服务。",
            "请重试；若仍失败请重启程序。",
        ));
    }
    match receiver.recv_timeout(std::time::Duration::from_millis(1_500)) {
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

/// Starts the dedicated chat hotkey message thread.
pub fn start_hotkey_listener(app: AppHandle) {
    let thread_app = app.clone();
    let spawned = std::thread::Builder::new()
        .name("lexora-chat-hotkey".to_string())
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

            let chat = thread_app
                .try_state::<Arc<AppState>>()
                .map(|state| state.settings.get().chat);
            let initial = match chat {
                Some(chat) if chat.enabled => Some(
                    parse_shortcut(&chat.hotkey).unwrap_or_else(default_chat_shortcut),
                ),
                Some(_) => None,
                None => Some(default_chat_shortcut()),
            };
            match initial {
                Some(shortcut) => match register(shortcut) {
                    Ok(()) => {
                        *lock(&CURRENT_HOTKEY) = Some(shortcut);
                        if let Some(state) = state_of(&thread_app) {
                            state.log.info(&format!(
                                "chat hotkey registered: {}",
                                shortcut.label()
                            ));
                        }
                    }
                    Err(error) => {
                        *lock(&CURRENT_HOTKEY) = None;
                        if let Some(state) = state_of(&thread_app) {
                            state.log.warn(&format!(
                                "chat hotkey {} registration failed: {error:?}",
                                shortcut.label()
                            ));
                        }
                    }
                },
                None => {
                    if let Some(state) = state_of(&thread_app) {
                        state.log.info("chat hotkey not registered: panel disabled");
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
                                    if let Some(state) = state_of(&thread_app) {
                                        state.log.info(&format!(
                                            "chat hotkey registered: {}",
                                            shortcut.label()
                                        ));
                                    }
                                    let _ = request.reply.send(Ok(()));
                                }
                                Err(error) => {
                                    if let Some(state) = state_of(&thread_app) {
                                        state.log.warn(&format!(
                                            "chat hotkey {} rejected: {}",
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
                            if let Some(state) = state_of(&thread_app) {
                                state
                                    .log
                                    .info("chat hotkey unregistered: panel disabled");
                            }
                            let _ = request.reply.send(Ok(()));
                        }
                    }
                    continue;
                }
                if message.message != WM_HOTKEY {
                    continue;
                }
                if message.wParam.0 as i32 != HOTKEY_ID {
                    continue;
                }
                let app = thread_app.clone();
                tauri::async_runtime::spawn(async move {
                    toggle(&app);
                });
            }
        });
    if let Err(error) = spawned {
        if let Some(state) = state_of(&app) {
            state
                .log
                .warn(&format!("could not start chat hotkey thread: {error}"));
        }
    }
}

/// Chat window helper used by tests / commands to read the persisted session.
pub fn session_path(data_dir: &Path) -> PathBuf {
    data_dir.join(SESSION_FILE_NAME)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_keeps_roles_trims_and_bounds_context() {
        let input = vec![
            ChatMessage { role: "system".into(), content: "ignored".into() },
            ChatMessage { role: "user".into(), content: "  hello  ".into() },
            ChatMessage { role: "assistant".into(), content: "   ".into() },
            ChatMessage { role: "tool".into(), content: "ignored".into() },
            ChatMessage { role: "assistant".into(), content: "hi".into() },
        ];
        let out = sanitize_messages(&input);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].content, "hello");
        assert_eq!(out[1].role, "assistant");

        let many: Vec<ChatMessage> = (0..30)
            .map(|index| ChatMessage {
                role: if index % 2 == 0 { "user".into() } else { "assistant".into() },
                content: format!("message {index}"),
            })
            .collect();
        let bounded = sanitize_messages(&many);
        assert_eq!(bounded.len(), MAX_CHAT_MESSAGES);
        assert_eq!(bounded.last().unwrap().content, "message 29");
        assert_eq!(bounded.first().unwrap().content, "message 10");
    }

    #[test]
    fn store_roundtrips_save_clear() {
        let dir = tempfile::tempdir().unwrap();
        let path = session_path(dir.path());
        let store = ChatStore::load(path.clone());
        assert!(store.messages().is_empty());
        let saved = store
            .save(&[ChatMessage { role: "user".into(), content: "Hi".into() }])
            .unwrap();
        assert_eq!(saved.len(), 1);
        let reloaded = ChatStore::load(path.clone());
        assert_eq!(reloaded.messages(), saved);
        reloaded.clear().unwrap();
        assert!(!path.exists());
        assert!(ChatStore::load(path).messages().is_empty());
    }
}
