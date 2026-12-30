//! Quick-chat mini window: lifecycle, global hotkey, session persistence and
//! message sanitization.
//!
//! The window is a frameless, always-on-top, taskbar-hidden floating panel
//! (`label = "chat"`). It is toggled by a dedicated Windows hotkey thread
//! (default `Ctrl+Alt+Space`), by `chat_open` / `chat_hide`, or by the
//! renderer's close button. Hiding only hides the webview and aborts any
//! running chat stream; conversations are persisted as
//! `<data>/chat-sessions.json` (the legacy `<data>/chat-session.json` is
//! imported once during upgrade).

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
use base64::Engine as _;

/// Tauri label of the chat window (`tauri.conf.json`).
pub const CHAT_LABEL: &str = "chat";
/// Event pushed to the renderer when the panel is shown.
pub const EVENT_SHOW: &str = "chat-show";
/// Event pushed to the renderer when the effective UI language changes.
pub const EVENT_LOCALE: &str = "chat-locale";
/// Streaming event emitted to the chat window only: `chunk | done | error`.
pub const EVENT_STREAM: &str = "chat-event";
/// Multi-conversation file inside `<data>/`.
pub const SESSIONS_FILE_NAME: &str = "chat-sessions.json";
/// Legacy single-conversation file, imported once on upgrade.
pub const SESSION_FILE_NAME: &str = "chat-session.json";
const SESSION_VERSION: u32 = 2;
/// Context sent to the model: recent messages and a bounded character budget.
pub const MAX_CHAT_MESSAGES: usize = 20;
pub const MAX_CHAT_CHARS: usize = 8_000;
pub const MAX_CHAT_MESSAGE_CHARS: usize = 4_000;
/// Images allowed per message and across the model context.
pub const MAX_CHAT_IMAGES_PER_MESSAGE: usize = 4;
const MAX_CONTEXT_IMAGES: usize = 4;
/// Decoded bytes / base64 characters accepted for one attached image.
const MAX_IMAGE_BYTES: usize = 1_200_000;
const MAX_IMAGE_DATA_CHARS: usize = 1_700_000;
/// Limits for the persisted conversation history (the model context is still
/// trimmed to `MAX_CHAT_MESSAGES` / `MAX_CHAT_CHARS` on each request).
const MAX_STORED_MESSAGES: usize = 200;
const MAX_STORED_CHARS: usize = 8_000_000;
const MAX_STORED_MESSAGE_CHARS: usize = 40_000;
const MAX_STORED_IMAGES: usize = 24;
const MAX_TITLE_CHARS: usize = 36;
const MAX_PREVIEW_CHARS: usize = 72;
const MAX_CHAT_INSTRUCTION_NAME_CHARS: usize = 20;
const MAX_CHAT_INSTRUCTION_PROMPT_CHARS: usize = 2000;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct ChatMessage {
    pub role: String,
    #[serde(default)]
    pub content: String,
    /// Images attached to a user turn as validated base64 data (no data URL).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub images: Vec<ChatImage>,
    /// Optional slash command attached to a user turn; its prompt is applied
    /// to the model request without being shown in the message text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub instruction: Option<ChatInstructionUse>,
    /// Ephemeral web-search context attached to the outgoing user turn by the
    /// composer. It is applied to the model request but is not persisted.
    #[serde(default, rename = "webContext", skip_serializing_if = "Option::is_none")]
    pub web_context: Option<String>,
    /// When true on the latest user turn, the model may call the app's
    /// DeepSeek web_search / web_fetch function tools natively.
    #[serde(default, rename = "webAccess")]
    pub web_access: bool,
    /// Persisted generation failure. Only stored history keeps this; model
    /// context always drops failed assistant turns.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<ChatError>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct ChatError {
    pub message: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub hint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChatImage {
    pub mime: String,
    pub data: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChatInstructionUse {
    pub id: String,
    pub name: String,
    pub prompt: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(default)]
struct LegacySessionFile {
    version: u32,
    messages: Vec<ChatMessage>,
    updated_at: u64,
}

impl Default for LegacySessionFile {
    fn default() -> Self {
        Self {
            version: 1,
            messages: Vec::new(),
            updated_at: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChatSession {
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub created_at: u64,
    #[serde(default)]
    pub updated_at: u64,
    #[serde(default)]
    pub messages: Vec<ChatMessage>,
}

impl ChatSession {
    fn new(id: String) -> Self {
        let now = now_millis();
        Self {
            id,
            title: String::new(),
            created_at: now,
            updated_at: now,
            messages: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChatSessionSummary {
    pub id: String,
    pub title: String,
    pub preview: String,
    pub updated_at: u64,
    pub message_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChatStoreView {
    pub active_id: String,
    pub sessions: Vec<ChatSessionSummary>,
    pub messages: Vec<ChatMessage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct SessionsFile {
    version: u32,
    active_id: String,
    sessions: Vec<ChatSession>,
}

impl Default for SessionsFile {
    fn default() -> Self {
        Self {
            version: SESSION_VERSION,
            active_id: String::new(),
            sessions: Vec::new(),
        }
    }
}

fn clean_text(raw: &str, max_chars: usize) -> String {
    raw.trim()
        .chars()
        .take(max_chars)
        .collect::<String>()
        .trim_end()
        .to_string()
}

fn normalize_messages(
    messages: &[ChatMessage],
    max_messages: usize,
    max_chars: usize,
    max_message_chars: usize,
    count_image_chars: bool,
    keep_errors: bool,
    max_total_images: usize,
) -> Vec<ChatMessage> {
    let mut cleaned: Vec<ChatMessage> = Vec::new();
    for message in messages {
        let role = match message.role.trim().to_ascii_lowercase().as_str() {
            "user" => "user",
            "assistant" => "assistant",
            _ => continue,
        };
        // A failed assistant turn is kept for display/history but never sent
        // back to the model.
        if !keep_errors && message.error.is_some() {
            continue;
        }
        let content = clean_text(&message.content, max_message_chars);
        let images = if role == "user" {
            message
                .images
                .iter()
                .take(MAX_CHAT_IMAGES_PER_MESSAGE)
                .filter_map(normalize_image)
                .collect::<Vec<_>>()
        } else {
            Vec::new()
        };
        let instruction = if role == "user" {
            message.instruction.as_ref().and_then(|instruction| {
                let id = clean_text(&instruction.id, 48);
                let prompt = clean_text(&instruction.prompt, MAX_CHAT_INSTRUCTION_PROMPT_CHARS);
                if prompt.is_empty() {
                    return None;
                }
                let name = clean_text(&instruction.name, MAX_CHAT_INSTRUCTION_NAME_CHARS);
                Some(ChatInstructionUse {
                    id: id.clone(),
                    name: if name.is_empty() { id } else { name },
                    prompt,
                })
            })
        } else {
            None
        };
        let web_context = if role == "user" {
            message
                .web_context
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(|value| value.chars().take(24_000).collect::<String>())
        } else {
            None
        };
        let error = if keep_errors && role == "assistant" {
            message.error.as_ref().and_then(|error| {
                let text = clean_text(&error.message, 2_000);
                let hint = clean_text(&error.hint, 4000);
                if text.is_empty() && hint.is_empty() {
                    return None;
                }
                Some(ChatError {
                    message: if text.is_empty() {
                        "生成失败".to_string()
                    } else {
                        text
                    },
                    hint,
                })
            })
        } else {
            None
        };
        if content.is_empty() && images.is_empty() && error.is_none() {
            continue;
        }
        cleaned.push(ChatMessage {
            role: role.to_string(),
            content,
            images,
            instruction,
            web_context,
            web_access: role == "user" && message.web_access,
            error,
        });
    }
    // Keep the newest messages within both limits. Always retain at least the
    // final message so a very long prompt still reaches the model.
    let mut kept_reversed: Vec<ChatMessage> = Vec::new();
    let mut chars = 0usize;
    let mut images = 0usize;
    for mut message in cleaned.into_iter().rev() {
        if !message.images.is_empty() {
            let room = max_total_images.saturating_sub(images);
            message.images.truncate(room);
            if message.images.is_empty() && message.content.is_empty() {
                continue;
            }
        }
        let image_chars = if count_image_chars {
            message.images.iter().map(|image| image.data.len()).sum::<usize>()
        } else {
            0
        };
        let size = message.content.chars().count() + image_chars;
        let size = size
            + message
                .instruction
                .as_ref()
                .map(|instruction| instruction.prompt.chars().count())
                .unwrap_or(0);
        if !kept_reversed.is_empty()
            && (kept_reversed.len() >= max_messages || chars + size > max_chars)
        {
            break;
        }
        chars += size;
        images += message.images.len();
        kept_reversed.push(message);
    }
    kept_reversed.reverse();
    kept_reversed
}

fn normalize_image(image: &ChatImage) -> Option<ChatImage> {
    let mime = match image.mime.trim().to_ascii_lowercase().as_str() {
        "image/jpeg" | "image/jpg" => "image/jpeg",
        "image/png" => "image/png",
        "image/webp" => "image/webp",
        _ => return None,
    };
    let mut data = image.data.trim();
    if let Some(rest) = data.strip_prefix("data:") {
        if let Some((_, payload)) = rest.split_once(";base64,") {
            data = payload;
        }
    }
    if data.is_empty() || data.len() > MAX_IMAGE_DATA_CHARS {
        return None;
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).ok()?;
    if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
        return None;
    }
    Some(ChatImage {
        mime: mime.to_string(),
        data: data.to_string(),
    })
}

/// Keeps only user/assistant messages, trims content and retains the newest
/// complete turns within both the message-count and character budgets sent to
/// the model, plus the optional quoted selection.
pub fn sanitize_messages(messages: &[ChatMessage]) -> Vec<ChatMessage> {
    normalize_messages(
        messages,
        MAX_CHAT_MESSAGES,
        MAX_CHAT_CHARS,
        MAX_CHAT_MESSAGE_CHARS,
        false,
        false,
        MAX_CONTEXT_IMAGES,
    )
}

/// Same as [`sanitize_messages`] but with a model-specific character budget
/// derived from the provider/model context window.
pub fn sanitize_messages_with_budget(
    messages: &[ChatMessage],
    max_chars: usize,
) -> Vec<ChatMessage> {
    normalize_messages(
        messages,
        MAX_CHAT_MESSAGES,
        max_chars.max(1_000),
        MAX_CHAT_MESSAGE_CHARS,
        false,
        false,
        MAX_CONTEXT_IMAGES,
    )
}

/// Sanitizes a persisted conversation. Storage keeps more history than the
/// model context; individual long answers are preserved up to 40k characters.
pub fn sanitize_stored_messages(messages: &[ChatMessage]) -> Vec<ChatMessage> {
    normalize_messages(
        messages,
        MAX_STORED_MESSAGES,
        MAX_STORED_CHARS,
        MAX_STORED_MESSAGE_CHARS,
        true,
        true,
        MAX_STORED_IMAGES,
    )
}

fn title_from_messages(messages: &[ChatMessage]) -> String {
    let Some(first) = messages.iter().find(|message| message.role == "user") else {
        return String::new();
    };
    let mut single_line = first
        .content
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if single_line.is_empty() {
        let instruction = first
            .instruction
            .as_ref()
            .map(|instruction| instruction.name.trim())
            .filter(|name| !name.is_empty());
        single_line = match (instruction, !first.images.is_empty()) {
            (Some(name), true) => format!("{name} · 图片"),
            (Some(name), false) => name.to_string(),
            (None, true) => "图片消息".to_string(),
            (None, false) => String::new(),
        };
    }
    clean_text(&single_line, MAX_TITLE_CHARS)
}

fn preview_from_messages(messages: &[ChatMessage]) -> String {
    let Some(last) = messages.last() else {
        return String::new();
    };
    let single_line = last
        .content
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    clean_text(&single_line, MAX_PREVIEW_CHARS)
}

fn summary_of(session: &ChatSession) -> ChatSessionSummary {
    ChatSessionSummary {
        id: session.id.clone(),
        title: if session.title.trim().is_empty() {
            title_from_messages(&session.messages)
        } else {
            session.title.clone()
        },
        preview: preview_from_messages(&session.messages),
        updated_at: session.updated_at,
        message_count: session.messages.len(),
    }
}

fn state_view(state: &StoreState) -> ChatStoreView {
    let mut sessions: Vec<ChatSessionSummary> =
        state.sessions.iter().map(summary_of).collect();
    sessions.sort_by(|left, right| right.updated_at.cmp(&left.updated_at));
    let messages = state
        .sessions
        .iter()
        .find(|session| session.id == state.active_id)
        .map(|session| session.messages.clone())
        .unwrap_or_default();
    ChatStoreView {
        active_id: state.active_id.clone(),
        sessions,
        messages,
    }
}

struct StoreState {
    active_id: String,
    sessions: Vec<ChatSession>,
}

static SESSION_SEQ: AtomicU32 = AtomicU32::new(0);

fn new_session_id() -> String {
    format!(
        "chat-{:x}-{:x}",
        now_millis(),
        SESSION_SEQ.fetch_add(1, Ordering::Relaxed)
    )
}

pub struct ChatStore {
    path: PathBuf,
    legacy_path: PathBuf,
    state: Mutex<StoreState>,
}

impl ChatStore {
    pub fn load(path: PathBuf, legacy_path: PathBuf) -> Self {
        let loaded = std::fs::read_to_string(&path)
            .ok()
            .and_then(|text| serde_json::from_str::<SessionsFile>(&text).ok());
        let mut migrated = false;
        let mut state = if let Some(file) = loaded {
            let mut seen: Vec<String> = Vec::new();
            let sessions: Vec<ChatSession> = file
                .sessions
                .into_iter()
                .filter_map(|mut session| {
                    session.id = session.id.trim().to_string();
                    if session.id.is_empty() || seen.contains(&session.id) {
                        return None;
                    }
                    seen.push(session.id.clone());
                    session.messages = sanitize_stored_messages(&session.messages);
                    if session.title.trim().is_empty() {
                        session.title = title_from_messages(&session.messages);
                    }
                    if session.created_at == 0 {
                        session.created_at = session.updated_at;
                    }
                    if session.updated_at == 0 {
                        session.updated_at = session.created_at;
                    }
                    Some(session)
                })
                .collect();
            let mut sessions = sessions;
            let active_id = if sessions.iter().any(|session| session.id == file.active_id) {
                file.active_id
            } else if let Some(first) = sessions.first() {
                first.id.clone()
            } else {
                String::new()
            };
            if sessions.is_empty() {
                let id = new_session_id();
                sessions.push(ChatSession::new(id.clone()));
                StoreState {
                    active_id: id,
                    sessions,
                }
            } else {
                StoreState {
                    active_id,
                    sessions,
                }
            }
        } else {
            // Import the legacy single conversation once, if present.
            let legacy = std::fs::read_to_string(&legacy_path)
                .ok()
                .and_then(|text| serde_json::from_str::<LegacySessionFile>(&text).ok())
                .map(|file| sanitize_stored_messages(&file.messages))
                .unwrap_or_default();
            if legacy.is_empty() {
                let id = new_session_id();
                StoreState {
                    active_id: id.clone(),
                    sessions: vec![ChatSession::new(id)],
                }
            } else {
                migrated = true;
                let id = new_session_id();
                let now = now_millis();
                let title = title_from_messages(&legacy);
                let session = ChatSession {
                    id: id.clone(),
                    title,
                    created_at: now,
                    updated_at: now,
                    messages: legacy,
                };
                StoreState {
                    active_id: id,
                    sessions: vec![session],
                }
            }
        };
        // Keep an active session invariant at all times.
        if !state.sessions.iter().any(|session| session.id == state.active_id) {
            if let Some(first) = state.sessions.first() {
                state.active_id = first.id.clone();
            }
        }
        let store = Self {
            path,
            legacy_path,
            state: Mutex::new(state),
        };
        if migrated {
            let state = lock(&store.state);
            if store.persist_locked(&state).is_ok() {
                let _ = std::fs::remove_file(&store.legacy_path);
            }
        }
        store
    }

    pub fn messages(&self) -> Vec<ChatMessage> {
        let state = lock(&self.state);
        state
            .sessions
            .iter()
            .find(|session| session.id == state.active_id)
            .map(|session| session.messages.clone())
            .unwrap_or_default()
    }

    pub fn view(&self) -> ChatStoreView {
        state_view(&lock(&self.state))
    }

    fn persist_locked(&self, state: &StoreState) -> Result<(), String> {
        let file = SessionsFile {
            version: SESSION_VERSION,
            active_id: state.active_id.clone(),
            sessions: state.sessions.clone(),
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
        Ok(())
    }

    /// Saves a conversation into `session_id` (or the active session), creating
    /// it when needed. Returns the full store view so the renderer can refresh
    /// summaries, auto-title and the active id in one round trip.
    pub fn save(
        &self,
        session_id: Option<&str>,
        messages: &[ChatMessage],
    ) -> Result<ChatStoreView, String> {
        let sanitized = sanitize_stored_messages(messages);
        let mut state = lock(&self.state);
        let target_id = session_id
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| state.active_id.clone());
        let now = now_millis();
        if let Some(session) = state
            .sessions
            .iter_mut()
            .find(|session| session.id == target_id)
        {
            session.messages = sanitized;
            session.updated_at = now;
            if session.title.trim().is_empty() {
                let title = title_from_messages(&session.messages);
                if !title.is_empty() {
                    session.title = title;
                }
            }
        } else {
            let title = title_from_messages(&sanitized);
            state.sessions.push(ChatSession {
                id: target_id.clone(),
                title,
                created_at: now,
                updated_at: now,
                messages: sanitized,
            });
        }
        state.active_id = target_id;
        self.persist_locked(&state)?;
        Ok(state_view(&state))
    }

    /// Creates (or reuses) an empty conversation and makes it active.
    pub fn new_session(&self) -> Result<ChatStoreView, String> {
        let mut state = lock(&self.state);
        let active_is_empty = state
            .sessions
            .iter()
            .find(|session| session.id == state.active_id)
            .map(|session| session.messages.is_empty())
            .unwrap_or(false);
        if !active_is_empty {
            state.sessions.retain(|session| !session.messages.is_empty());
            let id = new_session_id();
            state.sessions.push(ChatSession::new(id.clone()));
            state.active_id = id;
        }
        self.persist_locked(&state)?;
        Ok(state_view(&state))
    }

    /// Clears only the active conversation's messages.
    pub fn clear_active(&self) -> Result<ChatStoreView, String> {
        let mut state = lock(&self.state);
        let active_id = state.active_id.clone();
        if let Some(session) = state
            .sessions
            .iter_mut()
            .find(|session| session.id == active_id)
        {
            session.messages.clear();
            session.title.clear();
            session.updated_at = now_millis();
        }
        self.persist_locked(&state)?;
        Ok(state_view(&state))

    }

    /// Forks the active conversation into a new session, copying messages up
    /// to and including `message_index` and switching to the new branch.
    pub fn branch_active(&self, message_index: usize) -> Result<ChatStoreView, String> {
        let mut state = lock(&self.state);
        let active_id = state.active_id.clone();
        let Some(source) = state
            .sessions
            .iter()
            .find(|session| session.id == active_id)
            .cloned()
        else {
            return Err("对话不存在。".to_string());
        };
        if message_index >= source.messages.len() {
            return Err("无法分支：消息不存在。".to_string());
        }
        let messages = source.messages[..=message_index].to_vec();
        let title = title_from_messages(&messages);
        let id = new_session_id();
        let mut session = ChatSession::new(id.clone());
        session.title = title;
        session.messages = messages;
        state.sessions.push(session);
        state.active_id = id;
        self.persist_locked(&state)?;
        Ok(state_view(&state))
    }

    pub fn select(&self, id: &str) -> Result<ChatStoreView, String> {
        let mut state = lock(&self.state);
        let id = id.trim();
        if !state.sessions.iter().any(|session| session.id == id) {
            return Err("对话不存在。".to_string());
        }
        state.active_id = id.to_string();
        self.persist_locked(&state)?;
        Ok(state_view(&state))
    }

    /// Renames one conversation; the custom title survives later saves.
    pub fn rename(&self, id: &str, title: &str) -> Result<ChatStoreView, String> {
        let id = id.trim();
        let single_line = title.split_whitespace().collect::<Vec<_>>().join(" ");
        let title = clean_text(&single_line, MAX_TITLE_CHARS);
        if title.is_empty() {
            return Err("对话名称不能为空。".to_string());
        }
        let mut state = lock(&self.state);
        let Some(session) = state.sessions.iter_mut().find(|session| session.id == id) else {
            return Err("对话不存在。".to_string());
        };
        session.title = title;
        self.persist_locked(&state)?;
        Ok(state_view(&state))
    }

    pub fn delete(&self, id: &str) -> Result<ChatStoreView, String> {
        let mut state = lock(&self.state);
        let id = id.trim();
        let Some(index) = state.sessions.iter().position(|session| session.id == id) else {
            return Err("对话不存在。".to_string());
        };
        let was_active = state.active_id == id;
        state.sessions.remove(index);
        if state.sessions.is_empty() {
            let id = new_session_id();
            state.sessions.push(ChatSession::new(id.clone()));
            state.active_id = id;
        } else if was_active {
            state.active_id = state
                .sessions
                .iter()
                .max_by_key(|session| session.updated_at)
                .map(|session| session.id.clone())
                .unwrap_or_default();
        }
        self.persist_locked(&state)?;
        Ok(state_view(&state))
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

#[cfg(windows)]
pub fn set_hotkey(app: &AppHandle, raw: &str) -> SetHotkeyOutcome {
    let settings = state_of(app)
        .map(|state| state.settings.get())
        .unwrap_or_default();
    let normalized = normalize_chat_shortcut(raw);
    let requested = parse_shortcut(&normalized).unwrap_or_else(default_chat_shortcut);
    if !settings.chat.enabled || !settings.chat.hotkey_enabled {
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
#[cfg(windows)]
pub fn sync_hotkey(app: &AppHandle, settings: &Settings) {
    let desired = if settings.chat.enabled && settings.chat.hotkey_enabled {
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

#[cfg(windows)]
fn request_command(command: HotkeyCommand) -> Result<(), EngineError> {
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::PostThreadMessageW;

    let thread_id = HOTKEY_THREAD_ID.load(Ordering::SeqCst);
    if thread_id == 0 {
        return Err(EngineError::new(
            "快捷聊天快捷键服务尚未就绪。",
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
            "无法通知快捷聊天快捷键服务。",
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
#[cfg(windows)]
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
                Some(chat) if chat.enabled && chat.hotkey_enabled => Some(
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

#[cfg(target_os = "macos")]
pub fn trigger_hotkey(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        toggle(&app);
    });
}

#[cfg(target_os = "macos")]
pub fn set_hotkey(app: &AppHandle, raw: &str) -> SetHotkeyOutcome {
    let settings = state_of(app)
        .map(|state| state.settings.get())
        .unwrap_or_default();
    let normalized = normalize_chat_shortcut(raw);
    let requested = parse_shortcut(&normalized).unwrap_or_else(default_chat_shortcut);
    if !settings.chat.enabled || !settings.chat.hotkey_enabled {
        return persist_hotkey(app, &normalized);
    }
    if let Err(error) =
        crate::macos_hotkey::register_slot(app, crate::macos_hotkey::HotkeySlot::Chat, requested)
    {
        let fallback = crate::macos_hotkey::current_shortcut(crate::macos_hotkey::HotkeySlot::Chat)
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
    if !settings.chat.enabled && is_visible(app) {
        hide(app);
    }
    if settings.chat.enabled && settings.chat.hotkey_enabled {
        let shortcut = parse_shortcut(&settings.chat.hotkey).unwrap_or_else(default_chat_shortcut);
        if let Err(error) =
            crate::macos_hotkey::register_slot(app, crate::macos_hotkey::HotkeySlot::Chat, shortcut)
        {
            if let Some(state) = state_of(app) {
                state.log.warn(&format!(
                    "chat hotkey sync failed: {} / {}",
                    error.message, error.hint
                ));
            }
        }
    } else {
        crate::macos_hotkey::unregister_slot(app, crate::macos_hotkey::HotkeySlot::Chat);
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
    persist_hotkey(app, &normalize_chat_shortcut(raw))
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn sync_hotkey(app: &AppHandle, settings: &Settings) {
    if !settings.chat.enabled && is_visible(app) {
        hide(app);
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn start_hotkey_listener(_app: &AppHandle) {}

/// Chat window helper used by tests / commands to read the persisted session.
pub fn session_path(data_dir: &Path) -> PathBuf {
    data_dir.join(SESSIONS_FILE_NAME)
}

/// Legacy single-conversation file (migrated on first load).
pub fn legacy_session_path(data_dir: &Path) -> PathBuf {
    data_dir.join(SESSION_FILE_NAME)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message(role: &str, content: &str) -> ChatMessage {
        ChatMessage {
            role: role.into(),
            content: content.into(),
            images: Vec::new(),
            instruction: None,
            web_context: None,
            web_access: false,
            error: None,
        }
    }

    fn image(mime: &str, data: &str) -> ChatImage {
        ChatImage {
            mime: mime.into(),
            data: data.into(),
        }
    }

    #[test]
    fn sanitize_keeps_roles_images_and_bounds_context() {
        let input = vec![
            message("system", "ignored"),
            ChatMessage {
                images: vec![
                    image("image/png", "AA=="),
                    image("image/jpg", "data:image/jpeg;base64,AA=="),
                    image("image/gif", "AA=="),
                    image("image/png", "not-base64!"),
                ],
                ..message("user", "  hello  ")
            },
            message("assistant", "   "),
            message("tool", "ignored"),
            message("assistant", "hi"),
        ];
        let out = sanitize_messages(&input);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].content, "hello");
        assert_eq!(out[0].images.len(), 2);
        assert_eq!(out[0].images[0].mime, "image/png");
        assert_eq!(out[0].images[1].mime, "image/jpeg");
        assert_eq!(out[0].images[1].data, "AA==");
        assert!(out[1].images.is_empty());
        assert_eq!(out[1].role, "assistant");

        let with_instruction = sanitize_messages(&[
            ChatMessage {
                role: "user".into(),
                content: "hello".into(),
                images: Vec::new(),
                instruction: Some(ChatInstructionUse {
                    id: "translate".into(),
                    name: "翻译".into(),
                    prompt: "Translate naturally:\n".into(),
                }),
                web_context: None,
                web_access: false,
                error: None,
            },
            ChatMessage {
                role: "assistant".into(),
                content: "ok".into(),
                images: Vec::new(),
                instruction: Some(ChatInstructionUse {
                    id: "translate".into(),
                    name: "翻译".into(),
                    prompt: "ignored on assistant".into(),
                }),
                web_context: None,
                web_access: false,
                error: None,
            },
        ]);
        assert_eq!(
            with_instruction[0].instruction.as_ref().map(|item| item.prompt.as_str()),
            Some("Translate naturally:")
        );
        assert!(with_instruction[1].instruction.is_none());

        // Image-only user turns are valid, and context keeps only the newest
        // `MAX_CONTEXT_IMAGES` images across older turns.
        let image_only = sanitize_messages(&[ChatMessage {
            role: "user".into(),
            content: String::new(),
            images: vec![image("image/png", "AA==")],
            instruction: None,
            web_context: None,
            web_access: false,
            error: None,
        }]);
        assert_eq!(image_only.len(), 1);
        assert_eq!(image_only[0].images.len(), 1);

        let mut image_turns: Vec<ChatMessage> = (0..6)
            .map(|index| ChatMessage {
                role: "user".into(),
                content: format!("turn {index}"),
                images: vec![image("image/png", "AA==")],
                instruction: None,
                web_context: None,
                web_access: false,
                error: None,
            })
            .collect();
        image_turns.push(message("assistant", "ok"));
        let context = sanitize_messages(&image_turns);
        let kept_images: usize = context.iter().map(|message| message.images.len()).sum();
        assert_eq!(kept_images, MAX_CONTEXT_IMAGES);
        assert!(context.last().unwrap().images.is_empty());

        let many: Vec<ChatMessage> = (0..30)
            .map(|index| {
                message(
                    if index % 2 == 0 { "user" } else { "assistant" },
                    &format!("message {index}"),
                )
            })
            .collect();
        let bounded = sanitize_messages(&many);
        assert_eq!(bounded.len(), MAX_CHAT_MESSAGES);
        assert_eq!(bounded.last().unwrap().content, "message 29");
        assert_eq!(bounded.first().unwrap().content, "message 10");

        let long = "x".repeat(MAX_STORED_MESSAGE_CHARS + 100);
        let stored = sanitize_stored_messages(&[message("user", &long)]);
        assert_eq!(stored[0].content.chars().count(), MAX_STORED_MESSAGE_CHARS);
        let stored_images = sanitize_stored_messages(
            &(0..30)
                .map(|index| ChatMessage {
                    role: "user".into(),
                    content: format!("image {index}"),
                    images: vec![image("image/png", "AA==")],
                    instruction: None,
                    web_context: None,
                    web_access: false,
                    error: None,
                })
                .collect::<Vec<_>>(),
        );
        assert!(
            stored_images
                .iter()
                .map(|message| message.images.len())
                .sum::<usize>()
                <= MAX_STORED_IMAGES
        );
    }

    #[test]
    fn store_roundtrips_sessions_save_select_delete_and_clear() {
        let dir = tempfile::tempdir().unwrap();
        let path = session_path(dir.path());
        let legacy = legacy_session_path(dir.path());
        let store = ChatStore::load(path.clone(), legacy.clone());
        assert!(store.messages().is_empty());
        let initial_id = store.view().active_id;
        let saved = store
            .save(
                Some(&initial_id),
                &[
                    message("user", "  First question  "),
                    message("assistant", "First answer"),
                ],
            )
            .unwrap();
        assert_eq!(saved.messages.len(), 2);
        assert_eq!(saved.sessions[0].title, "First question");
        assert_eq!(saved.sessions[0].preview, "First answer");
        assert_eq!(saved.sessions[0].message_count, 2);

        let reloaded = ChatStore::load(path.clone(), legacy.clone());
        assert_eq!(reloaded.view(), saved);

        let created = reloaded.new_session().unwrap();
        assert_eq!(created.sessions.len(), 2);
        let second_id = created.active_id.clone();
        assert!(created.messages.is_empty());
        let second = reloaded
            .save(
                Some(&second_id),
                &[ChatMessage {
                    images: vec![image("image/jpeg", "AA==")],
                    ..message("user", "Second question")
                }],
            )
            .unwrap();
        assert_eq!(second.messages[0].images.len(), 1);
        assert_eq!(second.messages[0].images[0].mime, "image/jpeg");
        assert_eq!(second.sessions.len(), 2);

        let switched = reloaded.select(&initial_id).unwrap();
        assert_eq!(switched.active_id, initial_id);
        assert_eq!(switched.messages.len(), 2);
        let deleted = reloaded.delete(&initial_id).unwrap();
        assert_eq!(deleted.active_id, second_id);
        assert_eq!(deleted.sessions.len(), 1);

        let cleared = reloaded.clear_active().unwrap();
        assert!(cleared.messages.is_empty());
        assert_eq!(cleared.sessions[0].message_count, 0);
        assert!(path.exists());
        assert!(ChatStore::load(path, legacy).messages().is_empty());
        assert!(reloaded.select("missing").is_err());
        assert!(reloaded.delete("missing").is_err());
    }

    #[test]
    fn store_imports_legacy_single_session_once() {
        let dir = tempfile::tempdir().unwrap();
        let path = session_path(dir.path());
        let legacy = legacy_session_path(dir.path());
        let old = LegacySessionFile {
            version: 1,
            messages: vec![
                message("user", "Old question"),
                message("assistant", "Old answer"),
            ],
            updated_at: 123,
        };
        std::fs::write(&legacy, serde_json::to_string_pretty(&old).unwrap()).unwrap();
        let store = ChatStore::load(path.clone(), legacy.clone());
        let view = store.view();
        assert_eq!(view.messages.len(), 2);
        assert_eq!(view.sessions.len(), 1);
        assert_eq!(view.sessions[0].title, "Old question");
        assert_eq!(view.sessions[0].preview, "Old answer");
        assert!(path.exists());
        assert!(!legacy.exists(), "legacy file should be removed after import");

        // A new session reuses the empty default but never duplicates legacy data.
        let fresh = store.new_session().unwrap();
        assert_eq!(fresh.sessions.len(), 2);
        assert!(fresh.messages.is_empty());
        assert_ne!(fresh.active_id, view.active_id);
    }

    #[test]
    fn branch_forks_prefix_into_new_active_session() {
        let dir = tempfile::tempdir().unwrap();
        let path = session_path(dir.path());
        let legacy = legacy_session_path(dir.path());
        let store = ChatStore::load(path.clone(), legacy);
        let initial_id = store.view().active_id;
        let saved = store
            .save(
                Some(&initial_id),
                &[
                    message("user", "First question"),
                    message("assistant", "First answer"),
                    message("user", "Second question"),
                    message("assistant", "Second answer"),
                ],
            )
            .unwrap();
        let branched = store.branch_active(1).unwrap();
        assert_eq!(branched.sessions.len(), 2);
        assert_ne!(branched.active_id, saved.active_id);
        assert_eq!(branched.messages.len(), 2);
        assert_eq!(branched.messages[1].content, "First answer");
        assert_eq!(branched.sessions[1].title, "First question");
        assert!(store.branch_active(99).is_err());

        let reloaded = ChatStore::load(path, legacy_session_path(dir.path()));
        assert_eq!(reloaded.view().active_id, branched.active_id);
        assert_eq!(reloaded.view().messages.len(), 2);
    }

    #[test]
    fn title_falls_back_to_instruction_and_images_when_content_is_empty() {
        let mut first = message("user", "");
        first.images = vec![image("image/png", "AA==")];
        first.instruction = Some(ChatInstructionUse {
            id: "explain".into(),
            name: "解释".into(),
            prompt: "Explain:".into(),
        });
        assert_eq!(title_from_messages(&[first.clone()]), "解释 · 图片");
        first.instruction = None;
        assert_eq!(title_from_messages(&[first]), "图片消息");
    }

    #[test]
    fn failed_assistant_messages_persist_but_are_not_sent_to_the_model() {
        let mut failed = message("assistant", "");
        failed.error = Some(ChatError {
            message: "在线模型只返回了推理内容，没有生成正文。".into(),
            hint: "请提高最大输出 token 或换用普通对话模型。".into(),
        });
        let history = vec![message("user", "hello"), failed.clone()];

        let stored = sanitize_stored_messages(&history);
        assert_eq!(stored.len(), 2);
        let error = stored[1].error.as_ref().expect("failure must persist");
        assert_eq!(error.message, "在线模型只返回了推理内容，没有生成正文。");
        assert!(error.hint.contains("最大输出"));
        let roundtrip: ChatMessage =
            serde_json::from_str(&serde_json::to_string(&stored[1]).unwrap()).unwrap();
        assert_eq!(roundtrip.error, stored[1].error);

        // Even a failed turn with partial text must never pollute the next request.
        let mut partial = message("assistant", "partial text");
        partial.error = failed.error.clone();
        let context = sanitize_messages(&[message("user", "hello"), partial]);
        assert_eq!(context.len(), 1);
        assert_eq!(context[0].role, "user");
    }

    #[test]
    fn rename_persists_trimmed_title_and_rejects_empty_names() {
        let dir = tempfile::tempdir().unwrap();
        let path = session_path(dir.path());
        let store = ChatStore::load(path.clone(), legacy_session_path(dir.path()));
        let saved = store
            .save(None, &[message("user", "原名对话")])
            .unwrap();
        let id = saved.active_id.clone();
        let renamed = store.rename(&id, "  新名称\n测试  ").unwrap();
        assert_eq!(renamed.sessions[0].title, "新名称 测试");
        let reloaded = ChatStore::load(path.clone(), legacy_session_path(dir.path()));
        assert_eq!(reloaded.view().sessions[0].title, "新名称 测试");
        // Later saves must keep the custom title.
        reloaded
            .save(Some(&id), &[message("user", "新消息")])
            .unwrap();
        assert_eq!(reloaded.view().sessions[0].title, "新名称 测试");
        assert!(store.rename(&id, "   ").is_err());
        assert!(store.rename("missing", "任意").is_err());
    }
}
