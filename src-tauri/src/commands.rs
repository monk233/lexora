//! Tauri commands exposed to the settings and picker webviews.
//!
//! Contract: `docs/contracts.md` §5.1 (settings window), §5.2 (picker window),
//! §5.3 (events) and §5.4 (`StatePayload`).
//!
//! Every long-running operation (translation stream, downloads, local engine)
//! is spawned on the Tauri async runtime and reports progress through events, so
//! the commands themselves return quickly and the webviews never block.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use crate::engine::{CatalogEntry, DownloadProgress, EngineStatus, ModelInfo, TestResult};
use crate::logger::Logger;
use crate::settings::Settings;
use crate::state::{lock, AppState, TranslateTask};

// ---------------------------------------------------------------------------
// StatePayload (§5.4)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub platform: String,
    pub packaged: bool,
    pub portable: bool,
    pub data_dir: String,
    pub models_dir: String,
    pub logs_dir: String,
    pub repo_url: String,
    pub license: String,
    /// Effective UI language after resolving `settings.app.language`.
    pub locale: String,
    /// Raw language setting (`system` / `zh` / `en`) for the settings page.
    pub language_setting: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatePayload {
    pub app: AppInfo,
    pub settings: Settings,
    /// Built-in English default prompts for the skill customization UI.
    pub prompt_defaults: serde_json::Value,
    pub engine: EngineStatus,
    pub models: Vec<ModelInfo>,
    pub catalog: Vec<CatalogEntry>,
    pub hardware_recommendation: crate::engine::hardware::HardwareRecommendation,
    /// Every download currently in flight (engine + one entry per model id).
    pub downloads: Vec<DownloadProgress>,
    pub picker: PickerRuntime,
    pub login_item: LoginItemState,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickerRuntime {
    pub visible: bool,
    pub pinned: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginItemState {
    pub supported: bool,
    pub enabled: bool,
}

/// `PORTABLE_EXECUTABLE_DIR` is used by portable launchers; a plain Lexora
/// zip has no such variable, so autostart stays available unless it is set.
pub fn portable_mode() -> bool {
    std::env::var_os("PORTABLE_EXECUTABLE_DIR").is_some()
}

pub fn build_state(app: &AppHandle, state: &AppState) -> StatePayload {
    let settings = state.settings.get();
    let login_supported = !portable_mode();
    let login_enabled = if login_supported {
        crate::autostart::is_enabled()
    } else {
        false
    };
    StatePayload {
        app: AppInfo {
            name: "Lexora".to_string(),
            version: env!("CARGO_PKG_VERSION").to_string(),
            platform: std::env::consts::OS.to_string(),
            packaged: !cfg!(debug_assertions),
            portable: portable_mode(),
            data_dir: state.paths.data_dir.to_string_lossy().to_string(),
            models_dir: state.paths.models_dir.to_string_lossy().to_string(),
            logs_dir: state.paths.logs_dir.to_string_lossy().to_string(),
            repo_url: "https://github.com/monk233/lexora".to_string(),
            license: "MITNC-1.0".to_string(),
            locale: settings.effective_language().to_string(),
            language_setting: settings.app.language.clone(),
        },
        settings,
        prompt_defaults: crate::engine::default_prompts(),
        engine: state.engine.status(),
        models: state.engine.installed_models(),
        catalog: state.engine.catalog(),
        hardware_recommendation: crate::engine::hardware::detect(),
        downloads: state.engine.download_state(),
        picker: PickerRuntime {
            visible: crate::windows::is_picker_visible(app),
            pinned: state.selection.is_panel_pinned(),
        },
        login_item: LoginItemState {
            supported: login_supported,
            enabled: login_enabled,
        },
    }
}

/// Pushes a fresh `StatePayload` to the settings window.
pub fn broadcast_state(app: &AppHandle, state: &AppState) {
    if state.is_quitting() {
        return;
    }
    let payload = build_state(app, state);
    let _ = app.emit_to(crate::windows::SETTINGS_LABEL, "state-changed", payload);
}

fn toast(app: &AppHandle, kind: &str, message: impl Into<String>) {
    let _ = app.emit_to(
        crate::windows::SETTINGS_LABEL,
        "toast",
        json!({ "type": kind, "message": message.into() }),
    );
}

/// Refreshes tray + settings UI after anything that changes the app state.
fn notify_changed(app: &AppHandle) {
    if let Some(state) = app.try_state::<Arc<AppState>>() {
        crate::tray::refresh(app);
        broadcast_state(app, &state);
    }
}

fn notify_animations(app: &AppHandle, enabled: bool) {
    let _ = app.emit(
        "app-animations-changed",
        json!({ "animations": enabled }),
    );
}

fn normalize_program_name(value: &str) -> String {
    value
        .trim()
        .trim_matches('"')
        .trim()
        .to_ascii_lowercase()
        .trim_end_matches(".exe")
        .trim()
        .to_string()
}

// ---------------------------------------------------------------------------
// Settings window commands (§5.1)
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn get_state(app: AppHandle, state: State<'_, Arc<AppState>>) -> StatePayload {
    build_state(&app, &state)
}

#[tauri::command]
pub fn update_settings(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    patch: Value,
) -> Result<Value, String> {
    let previous = state.settings.get();
    let previous_language = previous.effective_language();
    let mut patch = patch;
    archive_online_before_patch(&mut patch, &previous);
    let previous_shortcut = previous.capture.region_shortcut;
    let previous_capture_hotkey_enabled = previous.capture.hotkey_enabled;
    let previous_device = previous.provider.local.device.clone();
    let settings = state.settings.update_json(patch)?;
    if settings.app.animations != previous.app.animations {
        notify_animations(&app, settings.app.animations);
    }
    state.selection.apply_settings(&settings);
    state.abort_translate();
    if settings.picker.hotkey != previous.picker.hotkey
        || settings.picker.hotkey_enabled != previous.picker.hotkey_enabled
    {
        crate::selection::sync_hotkey(&app, &settings);
    }
    if settings.capture.region_shortcut != previous_shortcut
        || settings.capture.hotkey_enabled != previous_capture_hotkey_enabled
    {
        sync_capture_hotkey(&app, &state, &settings);
    }
    // Contract §3: a generic patch (settings page switch / recorded shortcut)
    // must re-register the quick-translate hotkey exactly like
    // `quick_set_hotkey` does.
    if settings.quick.hotkey != previous.quick.hotkey
        || settings.quick.enabled != previous.quick.enabled
        || settings.quick.hotkey_enabled != previous.quick.hotkey_enabled
    {
        sync_quick_hotkey(&app, &settings);
    }
    if settings.chat.hotkey != previous.chat.hotkey
        || settings.chat.enabled != previous.chat.enabled
        || settings.chat.hotkey_enabled != previous.chat.hotkey_enabled
    {
        crate::chat::sync_hotkey(&app, &settings);
    }
    // Any recording setting change re-syncs the shortcut service (a no-op when
    // the desired shortcut is already registered; a conflict is only logged).
    if settings.record != previous.record {
        crate::record::sync_hotkey(&app, &settings);
    }
    if settings.notes.hotkey != previous.notes.hotkey
        || settings.notes.hotkey_enabled != previous.notes.hotkey_enabled
    {
        crate::notes::sync_hotkey(&app, &settings);
    }
    // The panel lives outside the settings window: push the resolved language
    // when the patch actually switched it (raw `system` may resolve the same).
    if previous_language != settings.effective_language() {
        notify_quick_locale(&app, settings.effective_language());
        notify_chat_locale(&app, settings.effective_language());
    }
    // Switching the local model restarts a running engine automatically so the
    // new weights are loaded without asking the user to press 重启.
    let selected_model_changed =
        previous.provider.local.selected_model != settings.provider.local.selected_model;
    let device_changed = previous_device != settings.provider.local.device;
    if selected_model_changed || device_changed {
        if selected_model_changed {
            state.log.info(&format!(
                "local model selection changed: '{}' -> '{}'",
                previous.provider.local.selected_model, settings.provider.local.selected_model
            ));
        }
        if device_changed {
            state.log.info(&format!(
                "local inference device changed: '{}' -> '{}'",
                previous_device, settings.provider.local.device
            ));
        }
        let engine = state.engine.clone();
        let app_handle = app.clone();
        let previous_device_for_task = previous_device.clone();
        tauri::async_runtime::spawn(async move {
            if device_changed {
                engine
                    .on_local_runtime_changed(&previous_device_for_task)
                    .await;
            } else {
                engine.on_selected_model_changed().await;
            }
            if let Some(app_state) = app_handle.try_state::<Arc<AppState>>() {
                crate::tray::refresh(&app_handle);
                broadcast_state(&app_handle, &app_state);
            }
        });
    }
    crate::tray::refresh(&app);
    broadcast_state(&app, &state);
    Ok(json!({ "state": build_state(&app, &state) }))
}

#[tauri::command]
pub fn reset_settings(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    let previous = state.settings.get();
    let previous_language = previous.effective_language();
    let previous_shortcut = previous.capture.region_shortcut;
    let previous_capture_hotkey_enabled = previous.capture.hotkey_enabled;
    // Resetting settings aborts any in-flight countdown/recording/processing
    // (and kills its FFmpeg child); completed files on disk are untouched.
    crate::record::abort_active(&app);
    let settings = state.settings.reset();
    if settings.app.animations != previous.app.animations {
        notify_animations(&app, settings.app.animations);
    }
    let autostart_result = sync_reset_autostart(
        portable_mode(),
        settings.app.start_at_login,
        crate::autostart::set_enabled,
    );
    state.selection.apply_settings(&settings);
    if settings.picker.hotkey != previous.picker.hotkey
        || settings.picker.hotkey_enabled != previous.picker.hotkey_enabled
    {
        crate::selection::sync_hotkey(&app, &settings);
    }
    if settings.capture.region_shortcut != previous_shortcut
        || settings.capture.hotkey_enabled != previous_capture_hotkey_enabled
    {
        sync_capture_hotkey(&app, &state, &settings);
    }
    // A reset also restores the default quick hotkey/enabled state.
    if settings.quick.hotkey != previous.quick.hotkey
        || settings.quick.enabled != previous.quick.enabled
        || settings.quick.hotkey_enabled != previous.quick.hotkey_enabled
    {
        sync_quick_hotkey(&app, &settings);
    }
    if settings.chat.hotkey != previous.chat.hotkey
        || settings.chat.enabled != previous.chat.enabled
        || settings.chat.hotkey_enabled != previous.chat.hotkey_enabled
    {
        crate::chat::sync_hotkey(&app, &settings);
    }
    if settings.record != previous.record {
        crate::record::sync_hotkey(&app, &settings);
    }
    if settings.notes.hotkey != previous.notes.hotkey
        || settings.notes.hotkey_enabled != previous.notes.hotkey_enabled
    {
        crate::notes::sync_hotkey(&app, &settings);
    }
    if previous_language != settings.effective_language() {
        notify_quick_locale(&app, settings.effective_language());
        notify_chat_locale(&app, settings.effective_language());
    }
    crate::tray::refresh(&app);
    broadcast_state(&app, &state);
    autostart_result?;
    Ok(json!({ "state": build_state(&app, &state) }))
}

fn sync_reset_autostart(
    portable: bool,
    enabled: bool,
    set_enabled: impl FnOnce(bool) -> Result<(), String>,
) -> Result<(), String> {
    if portable {
        return Ok(());
    }
    set_enabled(enabled).map_err(|error| format!("默认设置已重置，但开机自启同步失败：{error}"))
}

/// Keeps the registered screenshot hotkey in sync when a generic settings patch
/// (or a reset) changed `capture.regionShortcut` outside `capture_set_hotkey`.
/// The hotkey thread is the single owner of the registration, so this is a
/// cheap no-op whenever the shortcut did not change.
fn sync_capture_hotkey(
    app: &AppHandle,
    _state: &Arc<AppState>,
    settings: &crate::settings::Settings,
) {
    crate::capture::sync_hotkey(app, settings);
}

/// Keeps the quick-translate hotkey in sync when a generic settings patch (or a
/// reset) changed `quick.hotkey` / `quick.enabled` outside `quick_set_hotkey`.
/// The dedicated hotkey thread owns the registration, so this is a cheap no-op
/// whenever nothing changed; failures are only logged (contract §3).
fn sync_quick_hotkey(app: &AppHandle, settings: &crate::settings::Settings) {
    crate::quicktranslate::sync_hotkey(app, settings);
}

fn online_profile_is_meaningful(profile: &crate::settings::OnlineSettings) -> bool {
    crate::settings::online_profile_configured(profile.preset.trim(), profile)
}

/// When the settings form switches the online preset, keep the previous
/// provider's endpoint/key/model under `provider.onlineProfiles` so the chat
/// selector can switch back to it later.
fn archive_online_before_patch(patch: &mut Value, previous: &crate::settings::Settings) {
    let Some(incoming_preset) = patch
        .pointer("/provider/online/preset")
        .and_then(Value::as_str)
        .map(str::trim)
    else {
        return;
    };
    if incoming_preset.is_empty()
        || incoming_preset == previous.provider.online.preset
        || !online_profile_is_meaningful(&previous.provider.online)
    {
        return;
    }
    let Some(root) = patch.as_object_mut() else {
        return;
    };
    let provider = root.entry("provider").or_insert_with(|| json!({}));
    let Some(provider) = provider.as_object_mut() else {
        return;
    };
    let profiles = provider
        .entry("onlineProfiles")
        .or_insert_with(|| json!({}));
    let Some(profiles) = profiles.as_object_mut() else {
        return;
    };
    if let Ok(value) = serde_json::to_value(&previous.provider.online) {
        profiles.insert(previous.provider.online.preset.clone(), value);
    }
}

/// Pushes the effective UI language to the quick-translate panel after a
/// settings change. `emit_to` delivers to the panel's webview regardless of
/// window visibility, so a hidden panel re-renders before its next `quick-show`.
fn notify_quick_locale(app: &AppHandle, locale: &str) {
    let _ = app.emit_to(
        crate::quicktranslate::QUICK_LABEL,
        crate::quicktranslate::EVENT_LOCALE,
        json!({ "locale": locale }),
    );
}

fn notify_chat_locale(app: &AppHandle, locale: &str) {
    let _ = app.emit_to(
        crate::chat::CHAT_LABEL,
        crate::chat::EVENT_LOCALE,
        json!({ "locale": locale }),
    );
}

#[tauri::command]
pub async fn test_online(
    state: State<'_, Arc<AppState>>,
    base_url: String,
    api_key: String,
    model: String,
    timeout_ms: Option<u64>,
) -> Result<TestResult, String> {
    let timeout = timeout_ms.unwrap_or(60_000);
    let api_key = if api_key.trim().is_empty() {
        saved_online_key_for(&state.settings.get_runtime(), &base_url)
    } else {
        api_key
    };
    Ok(state
        .engine
        .test_online(&base_url, &api_key, &model, timeout)
        .await)
}

#[tauri::command]
pub async fn list_online_models(
    state: State<'_, Arc<AppState>>,
    base_url: String,
    api_key: String,
) -> Result<Value, String> {
    let api_key = if api_key.trim().is_empty() {
        saved_online_key_for(&state.settings.get_runtime(), &base_url)
    } else {
        api_key
    };
    match state.engine.list_online_models(&base_url, &api_key).await {
        Ok(list) => Ok(json!({ "ok": true, "models": list.models, "limits": list.limits })),
        Err(error) => Ok(json!({
            "ok": false,
            "models": [],
            "limits": {},
            "error": error.message,
            "hint": error.hint,
        })),
    }
}

/// Only reuses the encrypted key for the endpoint it was saved for. A draft
/// base URL that has not been committed yet must not receive that credential.
fn saved_online_key_for(runtime: &crate::settings::Settings, base_url: &str) -> String {
    let saved = runtime.provider.online.base_url.trim().trim_end_matches('/');
    let requested = base_url.trim().trim_end_matches('/');
    if !saved.is_empty() && saved.eq_ignore_ascii_case(requested) {
        runtime.provider.online.api_key.clone()
    } else {
        String::new()
    }
}

/// Starts the llama.cpp engine download in the background. Progress is pushed
/// by the engine through `download-progress` events.
#[tauri::command]
pub fn download_engine(app: AppHandle, state: State<'_, Arc<AppState>>) -> Value {
    if state.engine.engine_installed() && !state.engine.engine_outdated() {
        return json!({ "ok": true, "installed": true });
    }
    // The engine has its own download slot; models can download in parallel.
    if state.engine.has_download("engine", "") {
        return json!({ "ok": false, "error": "引擎正在下载中，请等待完成或取消。" });
    }
    let engine = state.engine.clone();
    let task_app = app.clone();
    let device = state.settings.get().provider.local.device;
    tauri::async_runtime::spawn(async move {
        if let Some(state) = task_app.try_state::<Arc<AppState>>() {
            state.log.info("engine download started");
        }
        notify_changed(&task_app);
        match engine.install_engine(task_app.clone(), &device).await {
            Ok(()) => {
                toast(
                    &task_app,
                    "success",
                    if device == "gpu" {
                        "GPU 推理引擎（Vulkan）安装完成，可以启动本地模型了。"
                    } else {
                        "CPU 推理引擎（llama.cpp）安装完成，可以启动本地模型了。"
                    },
                );
            }
            Err(error) => {
                toast(
                    &task_app,
                    "error",
                    format!("引擎下载失败：{}", error.message),
                );
                if let Some(state) = task_app.try_state::<Arc<AppState>>() {
                    state.log.error(&format!(
                        "engine install failed: {} / {}",
                        error.message, error.hint
                    ));
                }
            }
        }
        notify_changed(&task_app);
    });
    json!({ "ok": true })
}

#[tauri::command]
pub fn download_model(app: AppHandle, state: State<'_, Arc<AppState>>, id: String) -> Value {
    let id = id.trim().to_string();
    if id.is_empty() {
        return json!({ "ok": false, "error": "缺少模型标识。" });
    }
    // Only the same model id is blocked; other models may download in parallel.
    if state.engine.has_download("model", &id) {
        return json!({ "ok": false, "error": "该模型正在下载中，请等待完成或取消。" });
    }
    let engine = state.engine.clone();
    let task_app = app.clone();
    tauri::async_runtime::spawn(async move {
        notify_changed(&task_app);
        match engine.download_model(task_app.clone(), &id).await {
            Ok(model) => {
                toast(&task_app, "success", format!("模型已安装：{}", model.name));
            }
            Err(error) => {
                toast(
                    &task_app,
                    "error",
                    format!("模型下载失败：{}", error.message),
                );
                if let Some(state) = task_app.try_state::<Arc<AppState>>() {
                    state.log.error(&format!(
                        "model download failed: {} / {}",
                        error.message, error.hint
                    ));
                }
            }
        }
        notify_changed(&task_app);
    });
    json!({ "ok": true })
}

/// Cancels one download or all of them: `id` is the model id or `engine`;
/// omitting it (or sending an empty string) cancels every active download.
#[tauri::command]
pub fn cancel_download(state: State<'_, Arc<AppState>>, id: Option<String>) -> Value {
    let wanted = id
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    state.engine.cancel_download(wanted.as_deref());
    json!({ "ok": true })
}

/// Opens the native `.gguf` file picker, then imports the chosen file.
#[tauri::command]
pub async fn import_model(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<Value, String> {
    let dialog_app = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        dialog_app
            .dialog()
            .file()
            .set_title("选择 GGUF 模型文件")
            .add_filter("GGUF 模型", &["gguf"])
            .blocking_pick_file()
    })
    .await
    .map_err(|error| format!("打开文件对话框失败：{error}"))?;

    let Some(file_path) = picked else {
        return Ok(json!({ "ok": false, "cancelled": true, "error": "已取消选择模型文件。" }));
    };
    let path: PathBuf = file_path
        .into_path()
        .map_err(|error| format!("无法读取所选文件路径：{error}"))?;

    match state.engine.import_model(path).await {
        Ok(model) => {
            toast(&app, "success", format!("模型已导入：{}", model.name));
            notify_changed(&app);
            Ok(json!({ "ok": true, "model": model }))
        }
        Err(error) => Ok(json!({
            "ok": false,
            "error": error.message,
            "hint": error.hint,
        })),
    }
}

#[tauri::command]
pub async fn remove_model(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    file: String,
) -> Result<Value, String> {
    let result = state.engine.remove_model_file(&file).await;
    notify_changed(&app);
    Ok(match result {
        Ok(()) => json!({ "ok": true }),
        Err(error) => json!({ "ok": false, "error": error.message, "hint": error.hint }),
    })
}

#[tauri::command]
pub async fn start_local(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    match state.engine.start_local().await {
        Ok(()) => {
            notify_changed(&app);
            Ok(json!({ "ok": true }))
        }
        Err(error) => {
            notify_changed(&app);
            Ok(json!({
                "ok": false,
                "error": error.message,
                "hint": error.hint,
            }))
        }
    }
}

#[tauri::command]
pub async fn restart_local(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<Value, String> {
    let result = state.engine.restart_local().await;
    notify_changed(&app);
    Ok(match result {
        Ok(()) => json!({ "ok": true }),
        Err(error) => json!({ "ok": false, "error": error.message, "hint": error.hint }),
    })
}

#[tauri::command]
pub async fn stop_local(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    match state.engine.stop_local().await {
        Ok(()) => {
            notify_changed(&app);
            Ok(json!({ "ok": true }))
        }
        Err(error) => {
            notify_changed(&app);
            Ok(json!({
                "ok": false,
                "error": error.message,
                "hint": error.hint,
            }))
        }
    }
}

#[tauri::command]
pub fn open_dir(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    which: String,
) -> Result<Value, String> {
    let path = match which.trim() {
        "models" => state.paths.models_dir.clone(),
        "logs" => state.paths.logs_dir.clone(),
        "engine" => state
            .paths
            .engine_dir_for(&state.settings.get().provider.local.device)
            .to_path_buf(),
        _ => state.paths.data_dir.clone(),
    };
    let _ = std::fs::create_dir_all(&path);
    app.opener()
        .open_path(path.to_string_lossy().to_string(), None::<&str>)
        .map_err(|error| format!("无法打开目录 {}：{error}", path.display()))?;
    Ok(json!({ "ok": true }))
}

fn is_allowed_external_url(url: &str) -> bool {
    let trimmed = url.trim();
    let lower = trimmed.to_ascii_lowercase();
    for scheme in ["https://", "http://"] {
        if let Some(rest) = lower.strip_prefix(scheme) {
            return !rest.is_empty()
                && !rest.starts_with(['/', '?', '#'])
                && !rest.chars().any(char::is_whitespace);
        }
    }
    false
}

#[tauri::command]
pub fn open_external(app: AppHandle, url: String) -> Result<Value, String> {
    let url = url.trim().to_string();
    if !is_allowed_external_url(&url) {
        return Err("仅允许打开 http 或 https 链接。".to_string());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|error| format!("无法打开链接：{error}"))?;
    Ok(json!({ "ok": true }))
}

#[tauri::command]
pub fn set_start_at_login(app: AppHandle, state: State<'_, Arc<AppState>>, enabled: bool) -> Value {
    if portable_mode() {
        return json!({
            "ok": false,
            "error": "便携版不支持开机自启，可手动创建快捷方式。",
        });
    }
    let result = crate::autostart::set_enabled(enabled);
    if let Err(error) = result {
        return json!({
            "ok": false,
            "error": format!("设置开机自启失败：{error}"),
        });
    }
    if let Err(error) = state
        .settings
        .update_json(json!({ "app": { "startAtLogin": enabled } }))
    {
        return json!({ "ok": false, "error": error });
    }
    notify_changed(&app);
    json!({ "ok": true })
}

#[tauri::command]
pub fn quit_app(app: AppHandle) {
    if let Some(state) = app.try_state::<Arc<AppState>>() {
        if state.is_quitting() {
            return;
        }
        state.set_quitting();
        state.log.info("quit requested by UI");
    }
    // Give the IPC response and the log flush a moment, then exit.
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(250));
        app.exit(0);
    });
}

// ---------------------------------------------------------------------------
// Update commands (§5.1)
// ---------------------------------------------------------------------------

/// Serializes [`crate::updater::UpdateInfo`] and adds the command-level `ok`
/// flag. The About page consumes `currentVersion` / `latestVersion` etc.
fn update_info_payload(info: crate::updater::UpdateInfo) -> Value {
    match serde_json::to_value(&info) {
        Ok(mut value) => {
            if let Some(object) = value.as_object_mut() {
                object.insert("ok".to_string(), json!(true));
            }
            value
        }
        Err(error) => json!({
            "ok": false,
            "error": "更新信息序列化失败。",
            "hint": format!("请重启程序后重试（{error}）。"),
        }),
    }
}

/// Checks GitHub for a newer release (About page "检查更新").
#[tauri::command]
pub async fn check_update(app: AppHandle) -> Value {
    let channel = {
        let state = app.state::<Arc<AppState>>();
        crate::updater::UpdateChannel::from_setting(&state.settings.get().app.update_channel)
    };
    match crate::updater::check_update(channel).await {
        Ok(info) => {
            let mut payload = update_info_payload(info);
            if let Some(object) = payload.as_object_mut() {
                object.insert("channel".to_string(), json!(channel.as_str()));
            }
            payload
        }
        Err(error) => json!({
            "ok": false,
            "error": error.message,
            "hint": error.hint,
        }),
    }
}

/// Sends the native update notification once per latest version.
#[tauri::command]
pub fn notify_update_available(app: AppHandle, version: String) -> Value {
    match crate::updater::notify_update_once(&app, &version) {
        Ok(notified) => json!({ "ok": true, "notified": notified }),
        Err(error) => json!({
            "ok": false,
            "error": error.message,
            "hint": error.hint,
        }),
    }
}
/// Downloads and schedules the new portable exe. Progress is pushed to the
/// settings window as `update-progress`; the app exits right after this returns.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Value {
    let channel = {
        let state = app.state::<Arc<AppState>>();
        crate::updater::UpdateChannel::from_setting(&state.settings.get().app.update_channel)
    };
    match crate::updater::install_update(&app, channel).await {
        Ok(info) => json!({
            "ok": true,
            "version": info.latest_version,
        }),
        Err(error) => json!({
            "ok": false,
            "error": error.message,
            "hint": error.hint,
        }),
    }
}

// ---------------------------------------------------------------------------
// Screenshot capture commands (contract §10.3)
// ---------------------------------------------------------------------------

/// Starts a region screenshot: hides our own windows, grabs every monitor,
/// pre-encodes the images and creates one **hidden** overlay window per monitor.
/// The capture page shows its overlay through `capture_ready` once painted.
#[tauri::command]
pub async fn start_capture(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    preset_skill_id: Option<String>,
) -> Result<Value, String> {
    let app_state = (*state).clone();
    match crate::capture::start_capture(&app, app_state.as_ref(), preset_skill_id).await {
        Ok(monitors) => Ok(json!({ "ok": true, "monitors": monitors })),
        Err(error) => Ok(json!({ "ok": false, "error": error.message, "hint": error.hint })),
    }
}

/// JPEG data URL + size (+ preset) of one captured monitor. The display URL was
/// pre-encoded by `start_capture`, so this never blocks on image encoding.
#[tauri::command]
pub fn capture_monitor_info(state: State<'_, Arc<AppState>>, index: u32) -> Value {
    match state.capture.monitor_info(index) {
        Ok(mut info) => {
            if let Some(object) = info.as_object_mut() {
                object.insert("ok".to_string(), json!(true));
            }
            info
        }
        Err(error) => json!({ "ok": false, "error": error.message, "hint": error.hint }),
    }
}

/// Shows the overlay window of one monitor; the capture page calls this once
/// the screenshot image has been painted (contract §10.1, no black flash).
#[tauri::command]
pub fn capture_ready(app: AppHandle, state: State<'_, Arc<AppState>>, index: u32) -> Value {
    state.capture.mark_ready(index);
    if crate::windows::show_capture_window(&app, index) {
        json!({ "ok": true })
    } else {
        json!({
            "ok": false,
            "error": "找不到截图窗口。",
            "hint": "请重新发起截图。",
        })
    }
}

/// Copies the selected screenshot region (with the annotation layer composited,
/// contract §11.4) to the clipboard and closes the overlays. `globalRect`
/// selects a cross-monitor region; without it the legacy single-monitor
/// `index` + `rect` path is used.
#[tauri::command]
pub fn capture_copy(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    index: u32,
    rect: crate::capture::HitRect,
    annotations: Option<String>,
    global_rect: Option<crate::capture::GlobalRect>,
) -> Value {
    match state
        .capture
        .copy(&app, index, &rect, annotations, global_rect.as_ref())
    {
        Ok(()) => json!({ "ok": true }),
        Err(error) => json!({ "ok": false, "error": error.message, "hint": error.hint }),
    }
}

/// Writes plain text (e.g. the colour loupe's hex value from the screenshot
/// overlay) to the system clipboard. Returns `{"ok": true}` or a Chinese error
/// payload the page can show as a toast.
#[tauri::command]
pub fn capture_copy_text(app: AppHandle, text: String) -> Value {
    match app.clipboard().write_text(text) {
        Ok(()) => json!({ "ok": true }),
        Err(error) => json!({
            "ok": false,
            "error": "复制到剪贴板失败。",
            "hint": format!("请重试（{error}）。"),
        }),
    }
}

/// Pins the selected region as a new always-on-top desktop window
/// (`capture_pin`, contract §11.4/§11.5). `globalRect` pins a cross-monitor
/// selection; otherwise the legacy single-monitor path is used. The annotation
/// layer is composited into the pinned image; the capture overlay is closed on
/// success.
///
/// Async on purpose: creating a webview window from a sync command would block
/// the event loop that has to build it (deadlock).
#[tauri::command]
pub async fn capture_pin(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    index: u32,
    rect: crate::capture::HitRect,
    annotations: Option<String>,
    global_rect: Option<crate::capture::GlobalRect>,
) -> Result<Value, String> {
    let image = match state
        .capture
        .crop_selection(index, &rect, annotations, global_rect.as_ref())
    {
        Ok(image) => image,
        Err(error) => {
            return Ok(json!({ "ok": false, "error": error.message, "hint": error.hint }));
        }
    };
    // Place the pin where the selection was, not at the cursor (the toolbar
    // button that triggered this sits below the selection).
    let origin = match state
        .capture
        .selection_origin(index, &rect, global_rect.as_ref())
    {
        Ok(origin) => Some(origin),
        Err(_) => None,
    };
    match crate::pin::create_pin(&app, image, origin) {
        Ok((id, width, height)) => {
            state.capture.close(&app);
            Ok(json!({ "ok": true, "id": id, "width": width, "height": height }))
        }
        Err(error) => Ok(json!({ "ok": false, "error": error.message, "hint": error.hint })),
    }
}

/// Runs a scrolling long screenshot of the selected region (contract §11.6).
/// Progress/finish events are emitted to the capture overlay
/// (`capture-longshot-progress` / `capture-longshot-done`).
#[tauri::command]
pub async fn capture_longshot(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    index: u32,
    rect: crate::capture::HitRect,
) -> Result<Value, String> {
    match state.capture.longshot(&app, index, &rect).await {
        Ok(outcome) => Ok(outcome),
        Err(error) => Ok(json!({ "ok": false, "error": error.message, "hint": error.hint })),
    }
}

/// Runs a panel skill on the selected region (contract §10.3/§11.4): crop →
/// annotations → image clipboard → remember the last capture → close the
/// overlays → show the picker result panel (`picker-image`) → stream the result
/// through `translate-event`. `globalRect` runs the skill on a cross-monitor
/// selection; otherwise the legacy single-monitor path is used.
#[tauri::command]
pub fn capture_skill(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    request_id: String,
    index: u32,
    rect: crate::capture::HitRect,
    action: String,
    skill_id: Option<String>,
    target_lang: Option<String>,
    annotations: Option<String>,
    global_rect: Option<crate::capture::GlobalRect>,
) -> Value {
    match state.capture.skill(
        &app,
        index,
        &rect,
        &action,
        skill_id,
        target_lang,
        Some(request_id),
        annotations,
        global_rect.as_ref(),
    ) {
        Ok(job) => {
            let clipboard = job.clipboard();
            let app_state = (*state).clone();
            crate::capture::spawn_capture_job(app, app_state, job);
            json!({ "ok": true, "clipboard": clipboard })
        }
        Err(error) => json!({
            "ok": false,
            "clipboard": false,
            "error": error.message,
            "hint": error.hint,
        }),
    }
}

/// Re-runs the last screenshot action; the result is streamed into the panel
/// that is already open (`translate-event`). For screenshot translations
/// `targetLang` switches the target language before re-translating.
#[tauri::command]
pub fn capture_retry(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    request_id: String,
    target_lang: Option<String>,
) -> Value {
    match state.capture.retry(&app, request_id, target_lang) {
        Ok(job) => {
            let app_state = (*state).clone();
            crate::capture::spawn_capture_job(app, app_state, job);
            json!({ "ok": true })
        }
        Err(error) => json!({ "ok": false, "error": error.message, "hint": error.hint }),
    }
}

/// Switches the last screenshot result to another image skill (OCR/translate/
/// explain/custom) without recapturing the region.
#[tauri::command]
pub fn capture_switch_skill(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    request_id: String,
    action: String,
    skill_id: Option<String>,
    target_lang: Option<String>,
) -> Value {
    match state
        .capture
        .switch_skill(&app, request_id, action, skill_id, target_lang)
    {
        Ok(job) => {
            let app_state = (*state).clone();
            crate::capture::spawn_capture_job(app, app_state, job);
            json!({ "ok": true })
        }
        Err(error) => json!({ "ok": false, "error": error.message, "hint": error.hint }),
    }
}

/// One follow-up question about the last screenshot (contract §10.3): vision
/// actions continue with the image, OCR/translate with the recognized text.
#[tauri::command]
pub fn capture_followup(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    request_id: String,
    question: String,
    previous_answer: String,
    history: Vec<FollowupTurn>,
) -> Value {
    let question = question.trim().to_string();
    if question.is_empty() {
        return json!({
            "ok": false,
            "error": "没有可回答的问题。",
            "hint": "请在结果下方的输入框中输入要继续提问的问题后再提交。",
        });
    }
    let turns: Vec<(String, String)> = history
        .into_iter()
        .map(|turn| (turn.question, turn.answer))
        .collect();
    match state.capture.followup(
        request_id,
        question,
        previous_answer.trim().to_string(),
        turns,
    ) {
        Ok(job) => {
            let app_state = (*state).clone();
            crate::capture::spawn_followup_job(app, app_state, job);
            json!({ "ok": true })
        }
        Err(error) => json!({ "ok": false, "error": error.message, "hint": error.hint }),
    }
}

/// Closes the capture overlays and forgets the session. The last capture is
/// kept so retry/follow-up still work on an open result panel (contract §10.3).
#[tauri::command]
pub fn capture_close(app: AppHandle, state: State<'_, Arc<AppState>>) -> Value {
    state.capture.close(&app);
    json!({ "ok": true })
}

/// Updates the global screenshot shortcut: normalizes, re-registers it on the
/// hotkey thread and persists the canonical value (contract §10.4).
#[tauri::command]
pub fn capture_set_hotkey(app: AppHandle, shortcut: String) -> Value {
    match crate::capture::set_hotkey(&app, &shortcut) {
        crate::capture::SetHotkeyOutcome::Applied { shortcut, warning } => match warning {
            Some(warning) => json!({ "ok": true, "shortcut": shortcut, "hint": warning }),
            None => json!({ "ok": true, "shortcut": shortcut }),
        },
        crate::capture::SetHotkeyOutcome::Failed {
            shortcut,
            error,
            hint,
        } => json!({
            "ok": false,
            "shortcut": shortcut,
            "error": error,
            "hint": hint,
        }),
    }
}

// ---------------------------------------------------------------------------
// Pinned desktop windows (contract §11.5)
// ---------------------------------------------------------------------------

/// PNG data URL + physical size of a pinned image; `pin.html` calls this after
/// loading (contract §11.5). The PNG is encoded on a blocking worker because a
/// long-screenshot pin can be very large.
#[tauri::command]
pub async fn pin_ready(id: u64) -> Value {
    let encoded = tauri::async_runtime::spawn_blocking(move || crate::pin::ready(id)).await;
    match encoded {
        Ok(Ok(mut info)) => {
            if let Some(object) = info.as_object_mut() {
                object.insert("ok".to_string(), json!(true));
            }
            info
        }
        Ok(Err(error)) => json!({ "ok": false, "error": error.message, "hint": error.hint }),
        Err(error) => json!({
            "ok": false,
            "error": "读取钉图失败。",
            "hint": format!("请重试；若问题持续请重启程序（{error}）。"),
        }),
    }
}

/// Moves a pinned window by a logical-pixel delta, clamped into the work area.
#[tauri::command]
pub fn pin_drag(app: AppHandle, id: u64, dx: f64, dy: f64) -> Value {
    match crate::pin::drag(&app, id, dx, dy) {
        Ok(()) => json!({ "ok": true }),
        Err(error) => json!({ "ok": false, "error": error.message, "hint": error.hint }),
    }
}

/// Resizes a pinned window from the mouse wheel (zoom, 15% minimum; contract
/// §11.5). Returns the applied zoom, the window size and whether it scrolls.
#[tauri::command]
pub fn pin_zoom(app: AppHandle, id: u64, zoom: f64) -> Value {
    match crate::pin::zoom(&app, id, zoom) {
        Ok(payload) => payload,
        Err(error) => json!({ "ok": false, "error": error.message, "hint": error.hint }),
    }
}

/// Runs a panel skill (OCR / translate / explain / custom image skill) on the
/// pinned image, optionally with the pin editor's annotation layer
/// (`pin_skill`, contract §11.5). The result streams into the picker panel.
#[tauri::command]
pub fn pin_skill(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: u64,
    request_id: String,
    action: String,
    skill_id: Option<String>,
    target_lang: Option<String>,
    annotations: Option<String>,
) -> Value {
    match crate::pin::skill(
        &app,
        state.inner().as_ref(),
        id,
        &action,
        skill_id,
        target_lang,
        Some(request_id),
        annotations,
    ) {
        Ok(job) => {
            let clipboard = job.clipboard();
            let app_state = (*state).clone();
            crate::capture::spawn_capture_job(app, app_state, job);
            json!({ "ok": true, "clipboard": clipboard })
        }
        Err(error) => json!({
            "ok": false,
            "clipboard": false,
            "error": error.message,
            "hint": error.hint,
        }),
    }
}

/// Composites the pin editor's annotations into the pinned image; `apply`
/// replaces the pinned image (returning the new PNG), otherwise the result is
/// only copied to the clipboard (`pin_export_annotations`, contract §11.5).
#[tauri::command]
pub fn pin_export_annotations(
    app: AppHandle,
    id: u64,
    annotations: Option<String>,
    apply: bool,
) -> Value {
    match crate::pin::export_annotations(&app, id, annotations, apply) {
        Ok(payload) => payload,
        Err(error) => json!({ "ok": false, "error": error.message, "hint": error.hint }),
    }
}

/// Grows (or restores) a pinned window so the edit-mode toolbar floats outside
/// the image (contract §11.5). `toolbar_height`/`toolbar_width` are logical
/// pixels: the window grows by the strip height and is widened to the
/// single-row toolbar width. The reply carries `topPadding`/`leftPadding` for
/// the renderer (and `clamped` when the work area limited the width).
#[tauri::command]
pub fn pin_edit_window(
    app: AppHandle,
    id: u64,
    editing: bool,
    toolbar_height: f64,
    toolbar_width: f64,
) -> Value {
    match crate::pin::edit_window(&app, id, editing, toolbar_height, toolbar_width) {
        Ok(payload) => payload,
        Err(error) => json!({ "ok": false, "error": error.message, "hint": error.hint }),
    }
}

/// Writes the pinned image to the system clipboard.
#[tauri::command]
pub fn pin_copy(app: AppHandle, id: u64) -> Value {
    match crate::pin::copy(&app, id) {
        Ok(()) => json!({ "ok": true }),
        Err(error) => json!({ "ok": false, "error": error.message, "hint": error.hint }),
    }
}

/// Destroys the pinned window, forgets its image and emits `pin-close`.
#[tauri::command]
pub fn pin_close(app: AppHandle, id: u64) -> Value {
    crate::pin::close(&app, id);
    json!({ "ok": true })
}

// ---------------------------------------------------------------------------
// Picker window commands (§5.2)
// ---------------------------------------------------------------------------

fn picker_surface_label(surface: Option<String>) -> &'static str {
    if surface.as_deref() == Some("toolbar") {
        crate::windows::PICKER_TOOLBAR_LABEL
    } else {
        crate::windows::PICKER_LABEL
    }
}

#[tauri::command]
pub fn picker_ready(app: AppHandle, surface: Option<String>) -> Value {
    if picker_surface_label(surface) == crate::windows::PICKER_TOOLBAR_LABEL {
        if let Some(data) = crate::windows::take_toolbar_pending() {
            let _ = app.emit_to(
                crate::windows::PICKER_TOOLBAR_LABEL,
                "picker-toolbar-data",
                data,
            );
        }
    } else if let Some(data) = crate::windows::take_pending() {
        let _ = app.emit_to(crate::windows::PICKER_LABEL, "picker-data", data);
    }
    json!({ "ok": true })
}

#[tauri::command]
pub fn picker_close(app: AppHandle, surface: Option<String>) -> Value {
    if picker_surface_label(surface) == crate::windows::PICKER_TOOLBAR_LABEL {
        crate::windows::hide_toolbar(&app);
    } else {
        crate::windows::hide_picker(&app);
    }
    json!({ "ok": true })
}

/// A panel-opening tool selected from the transient toolbar. The old panel and
/// its stream remain alive until this exact click, then the main picker window
/// is repositioned and the requested tool starts against the latest selection.
#[tauri::command]
pub fn picker_toolbar_run_skill(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    skill: String,
) -> Value {
    let skill = skill.trim().to_string();
    if skill.is_empty() {
        return json!({ "ok": false, "error": "没有可执行的工具。" });
    }
    let Some(payload) = state.selection.last_selection() else {
        return json!({ "ok": false, "error": "划词内容已失效，请重新选择文本。" });
    };
    crate::windows::hide_toolbar(&app);
    if !crate::windows::show_picker(&app, &payload) {
        return json!({ "ok": false, "error": "工具面板窗口不可用。" });
    }
    let _ = app.emit_to(
        crate::windows::PICKER_LABEL,
        "picker-run-skill",
        json!({ "skill": skill }),
    );
    json!({ "ok": true })
}

/// Persists the "pin panel" preference so the picker can restore it later.
fn persist_panel_pinned(
    settings: &crate::settings::SettingsStore,
    pinned: bool,
) -> Result<crate::settings::Settings, String> {
    settings.update_json(json!({ "picker": { "panelPinned": pinned } }))
}

/// Pins the picker panel at runtime; with `remember == Some(true)` the
/// preference is also written to settings. A persistence failure keeps the
/// runtime pin and only reports the error.
#[tauri::command]
pub fn picker_pin(state: State<'_, Arc<AppState>>, pinned: bool, remember: Option<bool>) -> Value {
    state.selection.set_panel_pinned(pinned);
    let mut error: Option<String> = None;
    if remember == Some(true) {
        match persist_panel_pinned(&state.settings, pinned) {
            Ok(updated) => state.selection.apply_settings(&updated),
            Err(message) => error = Some(format!("保存固定面板偏好失败：{message}")),
        }
    }
    match error {
        Some(message) => json!({
            "ok": false,
            "pinned": state.selection.is_panel_pinned(),
            "error": message,
        }),
        None => json!({ "ok": true, "pinned": state.selection.is_panel_pinned() }),
    }
}

/// Tells the shell whether a tool panel is currently open. While open, the
/// global input hook no longer dismisses the picker (sticky panel).
#[tauri::command]
pub fn picker_panel_state(state: State<'_, Arc<AppState>>, open: bool) -> Value {
    state.selection.set_panel_open(open);
    json!({ "ok": true })
}

/// Makes the picker focusable so the follow-up input can receive keyboard
/// input, and returns it to non-activating mode when the panel closes.
#[tauri::command]
pub fn picker_activate(app: AppHandle, active: bool) -> Value {
    let Some(window) = app.get_webview_window(crate::windows::PICKER_LABEL) else {
        return json!({ "ok": false });
    };
    if active {
        if window.set_focusable(true).is_err() || window.set_focus().is_err() {
            return json!({ "ok": false });
        }
    } else if window.set_focusable(false).is_err() {
        return json!({ "ok": false });
    }
    json!({ "ok": true })
}

#[tauri::command]
pub fn picker_resize(
    app: AppHandle,
    width: Option<f64>,
    height: Option<f64>,
    surface: Option<String>,
) -> Option<Value> {
    crate::windows::resize_picker_surface(
        &app,
        picker_surface_label(surface),
        width.unwrap_or(440.0),
        height.unwrap_or(56.0),
    )
}

/// Moves the picker window by a logical-pixel delta (dragging the result panel).
#[tauri::command]
pub fn picker_drag_panel(app: AppHandle, dx: f64, dy: f64) -> Value {
    match crate::windows::move_picker_by(&app, dx, dy) {
        Some((x, y)) => json!({ "ok": true, "x": x, "y": y }),
        None => json!({ "ok": false }),
    }
}

#[tauri::command]
pub async fn picker_copy(app: AppHandle, text: String) -> Result<Value, String> {
    match app.clipboard().write_text(text) {
        Ok(()) => Ok(json!({ "ok": true })),
        Err(error) => Ok(json!({ "ok": false, "error": format!("复制到剪贴板失败：{error}") })),
    }
}

#[tauri::command]
pub fn picker_open_settings(app: AppHandle) -> Value {
    crate::windows::show_settings(&app);
    json!({ "ok": true })
}

/// Starts a streaming translation. Returns immediately; the stream itself is
/// pushed through `translate-event` events targeted at the picker window.
#[tauri::command]
pub fn picker_translate(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    request_id: String,
    text: String,
    target_lang: String,
) -> Value {
    let text = text.trim().to_string();
    if text.is_empty() {
        return json!({
            "ok": false,
            "error": "没有可翻译的文本。",
            "hint": "请先选中一段文字，然后再点击翻译。",
        });
    }

    // Only one stream at a time: abort the previous request.
    state.abort_translate();

    let engine = state.engine.clone();
    let task_app = app.clone();
    let rid = request_id.clone();
    let handle = tauri::async_runtime::spawn(async move {
        let emit = |payload: Value| {
            let _ = task_app.emit_to(crate::windows::PICKER_LABEL, "translate-event", payload);
        };

        match engine.translate_stream(&text, &target_lang).await {
            Ok(mut stream) => {
                while let Some(item) = stream.next().await {
                    match item {
                        Ok(chunk) => {
                            if chunk.is_empty() {
                                continue;
                            }
                            emit(json!({
                                "requestId": rid.clone(),
                                "type": "chunk",
                                "text": chunk,
                            }));
                        }
                        Err(error) => {
                            emit(json!({
                                "requestId": rid.clone(),
                                "type": "error",
                                "message": error.message,
                                "hint": error.hint,
                            }));
                            return;
                        }
                    }
                }
                emit(json!({
                    "requestId": rid.clone(),
                    "type": "done",
                }));
            }
            Err(error) => {
                emit(json!({
                    "requestId": rid.clone(),
                    "type": "error",
                    "message": error.message,
                                "hint": error.hint,
                }));
            }
        }
    });

    *lock(&state.translate_task) = Some(TranslateTask { request_id, handle });
    json!({ "ok": true })
}

/// Streams a polish (rewriting) request. Same event contract as
/// [`picker_translate`]: all chunks, errors and the final `done` event are
/// pushed through the picker's `translate-event` channel.
#[tauri::command]
pub fn picker_polish(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    request_id: String,
    text: String,
) -> Value {
    let text = text.trim().to_string();
    if text.is_empty() {
        return json!({
            "ok": false,
            "error": "没有可润色的文本。",
            "hint": "请先选中一段文字，然后再点击润色。",
        });
    }

    // Only one stream at a time: abort the previous request.
    state.abort_translate();

    let engine = state.engine.clone();
    let task_app = app.clone();
    let rid = request_id.clone();
    let handle = tauri::async_runtime::spawn(async move {
        let emit = |payload: Value| {
            let _ = task_app.emit_to(crate::windows::PICKER_LABEL, "translate-event", payload);
        };

        match engine.polish_stream(&text).await {
            Ok(mut stream) => {
                while let Some(item) = stream.next().await {
                    match item {
                        Ok(chunk) => {
                            if chunk.is_empty() {
                                continue;
                            }
                            emit(json!({
                                "requestId": rid.clone(),
                                "type": "chunk",
                                "text": chunk,
                            }));
                        }
                        Err(error) => {
                            emit(json!({
                                "requestId": rid.clone(),
                                "type": "error",
                                "message": error.message,
                                "hint": error.hint,
                            }));
                            return;
                        }
                    }
                }
                emit(json!({
                    "requestId": rid.clone(),
                    "type": "done",
                }));
            }
            Err(error) => {
                emit(json!({
                    "requestId": rid.clone(),
                    "type": "error",
                    "message": error.message,
                                "hint": error.hint,
                }));
            }
        }
    });

    *lock(&state.translate_task) = Some(TranslateTask { request_id, handle });
    json!({ "ok": true })
}

/// Streams a user-defined skill (`picker.customSkills`) through the same
/// `translate-event` channel as [`picker_translate`]: chunk/error/done events
/// carry the same payload shape, so the picker UI reuses one renderer.
#[tauri::command]
pub fn picker_custom_skill(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    request_id: String,
    skill_id: String,
    text: String,
    program_name: String,
) -> Value {
    let text = text.trim().to_string();
    if text.is_empty() {
        return json!({
            "ok": false,
            "error": "没有可翻译的文本。",
            "hint": "请先选中一段文字，然后再点击翻译。",
        });
    }
    let skill_id = skill_id.trim().to_string();
    // Custom skills follow the picker's default target language; there is no
    // per-request target on this command (the toolbar has one target setting).
    let target_lang = state.settings.get().picker.default_target_lang;

    // Only one stream at a time: abort the previous request.
    state.abort_translate();

    let engine = state.engine.clone();
    let task_app = app.clone();
    let rid = request_id.clone();
    let handle = tauri::async_runtime::spawn(async move {
        let emit = |payload: Value| {
            let _ = task_app.emit_to(crate::windows::PICKER_LABEL, "translate-event", payload);
        };

        match engine
            .custom_stream(&skill_id, &text, &target_lang, &program_name)
            .await
        {
            Ok(mut stream) => {
                while let Some(item) = stream.next().await {
                    match item {
                        Ok(chunk) => {
                            if chunk.is_empty() {
                                continue;
                            }
                            emit(json!({
                                "requestId": rid.clone(),
                                "type": "chunk",
                                "text": chunk,
                            }));
                        }
                        Err(error) => {
                            emit(json!({
                                "requestId": rid.clone(),
                                "type": "error",
                                "message": error.message,
                                "hint": error.hint,
                            }));
                            return;
                        }
                    }
                }
                emit(json!({
                    "requestId": rid.clone(),
                    "type": "done",
                }));
            }
            Err(error) => {
                emit(json!({
                    "requestId": rid.clone(),
                    "type": "error",
                    "message": error.message,
                                "hint": error.hint,
                }));
            }
        }
    });

    *lock(&state.translate_task) = Some(TranslateTask { request_id, handle });
    json!({ "ok": true })
}

#[tauri::command]
pub fn picker_abort_translate(state: State<'_, Arc<AppState>>, request_id: String) -> Value {
    let mut guard = lock(&state.translate_task);
    let matches_current = guard
        .as_ref()
        .map(|task| task.request_id == request_id)
        .unwrap_or(false);
    if matches_current {
        if let Some(task) = guard.take() {
            task.handle.abort();
        }
    }
    json!({ "ok": true })
}

/// Streams a summarize/explain request through the same `translate-event`
/// channel as translation. Returns immediately; chunks/errors/done are emitted
/// to the picker window so every AI result in the UI is rendered as a stream.
#[tauri::command]
pub fn picker_assist(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    request_id: String,
    action: String,
    text: String,
) -> Value {
    let action = action.trim().to_ascii_lowercase();
    if action != "summarize" && action != "explain" {
        return json!({ "ok": false, "error": "不支持的操作。" });
    }
    let text = text.trim().to_string();
    if text.is_empty() {
        return json!({
            "ok": false,
            "error": "没有可处理的文本。",
            "hint": "请先选中一段文字。",
        });
    }

    // Only one stream at a time: abort the previous request.
    state.abort_translate();

    let engine = state.engine.clone();
    let task_app = app.clone();
    let rid = request_id.clone();
    let handle = tauri::async_runtime::spawn(async move {
        let emit = |payload: Value| {
            let _ = task_app.emit_to(crate::windows::PICKER_LABEL, "translate-event", payload);
        };

        match engine.assist_stream(&action, &text).await {
            Ok(mut stream) => {
                while let Some(item) = stream.next().await {
                    match item {
                        Ok(chunk) => {
                            if chunk.is_empty() {
                                continue;
                            }
                            emit(json!({
                                "requestId": rid.clone(),
                                "type": "chunk",
                                "text": chunk,
                            }));
                        }
                        Err(error) => {
                            emit(json!({
                                "requestId": rid.clone(),
                                "type": "error",
                                "message": error.message,
                                "hint": error.hint,
                            }));
                            return;
                        }
                    }
                }
                emit(json!({
                    "requestId": rid.clone(),
                    "type": "done",
                }));
            }
            Err(error) => {
                emit(json!({
                    "requestId": rid.clone(),
                    "type": "error",
                    "message": error.message,
                                "hint": error.hint,
                }));
            }
        }
    });

    *lock(&state.translate_task) = Some(TranslateTask { request_id, handle });
    json!({ "ok": true })
}

/// One Q/A turn of the picker's follow-up thread (frontend `history` items).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FollowupTurn {
    pub question: String,
    pub answer: String,
}

/// Cancel only auxiliary suggestions and wait until model/HTTP work has exited.
#[tauri::command]
pub async fn cancel_followups(app: AppHandle, request_id: String) -> Value {
    let state = app.state::<Arc<AppState>>().inner().clone();
    match state.engine.cancel_followups(&request_id).await {
        Ok(()) => json!({"ok": true}),
        Err(error) => json!({"ok": false, "error": error.message}),
    }
}

/// Suggestions are optional and must never interrupt or abort a primary model request.
#[tauri::command]
pub async fn generate_followups(
    app: AppHandle,
    request_id: String,
    skill: String,
    source: String,
    initial_answer: String,
    history: Vec<FollowupTurn>,
) -> Value {
    let state = app.state::<Arc<AppState>>().inner().clone();
    let turns = history
        .into_iter()
        .map(|turn| (turn.question, turn.answer))
        .collect::<Vec<_>>();
    let suggestions = state
        .engine
        .generate_followups(&request_id, &skill, &source, &initial_answer, &turns)
        .await;
    json!({"ok": true, "requestId": request_id, "suggestions": suggestions})
}

/// Streams a follow-up question about the original selection and the previous
/// answer through the same `translate-event` channel as translation; the picker
/// appends the streamed answer below the previous result.
#[tauri::command]
pub fn picker_followup(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    request_id: String,
    text: String,
    previous_answer: String,
    question: String,
    history: Vec<FollowupTurn>,
) -> Value {
    let question = question.trim().to_string();
    if question.is_empty() {
        return json!({
            "ok": false,
            "error": "没有可回答的问题。",
            "hint": "请在结果下方的输入框中输入要继续提问的问题后再提交。",
        });
    }
    let text = text.trim().to_string();
    let previous_answer = previous_answer.trim().to_string();
    let turns: Vec<(String, String)> = history
        .into_iter()
        .map(|turn| (turn.question, turn.answer))
        .collect();

    // Only one stream at a time: abort the previous request.
    state.abort_translate();

    let engine = state.engine.clone();
    let task_app = app.clone();
    let rid = request_id.clone();
    let handle = tauri::async_runtime::spawn(async move {
        let emit = |payload: Value| {
            let _ = task_app.emit_to(crate::windows::PICKER_LABEL, "translate-event", payload);
        };

        match engine
            .followup_stream(&text, &previous_answer, &question, &turns)
            .await
        {
            Ok(mut stream) => {
                while let Some(item) = stream.next().await {
                    match item {
                        Ok(chunk) => {
                            if chunk.is_empty() {
                                continue;
                            }
                            emit(json!({
                                "requestId": rid.clone(),
                                "type": "chunk",
                                "text": chunk,
                            }));
                        }
                        Err(error) => {
                            emit(json!({
                                "requestId": rid.clone(),
                                "type": "error",
                                "message": error.message,
                                "hint": error.hint,
                            }));
                            return;
                        }
                    }
                }
                emit(json!({
                    "requestId": rid.clone(),
                    "type": "done",
                }));
            }
            Err(error) => {
                emit(json!({
                    "requestId": rid.clone(),
                    "type": "error",
                    "message": error.message,
                                "hint": error.hint,
                }));
            }
        }
    });

    *lock(&state.translate_task) = Some(TranslateTask { request_id, handle });
    json!({ "ok": true })
}

#[tauri::command]
pub fn picker_status(state: State<'_, Arc<AppState>>) -> Value {
    let settings = state.settings.get();
    let status = state.engine.status();
    let configured = if settings.is_local_mode() {
        status.engine_available
    } else {
        status.online_configured
    };
    json!({
        "mode": status.mode,
        "ready": status.ready,
        "configured": configured,
        "suggestionsAvailable": state.engine.suggestions_available(),
        "providerLabel": status.provider_label,
        "localState": status.local_state,
        "hint": status.hint,
    })
}

#[tauri::command]
pub fn picker_disable_in_app(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    program_name: String,
) -> Value {
    let program_name = program_name.trim().to_string();
    if program_name.is_empty() {
        return json!({ "ok": false, "error": "无法识别当前应用名称，暂时不能禁用。" });
    }
    let settings = state.settings.get();
    let mut blacklist = settings.picker.blacklist.clone();
    let normalized = normalize_program_name(&program_name);
    let already = blacklist
        .iter()
        .any(|entry| normalize_program_name(entry) == normalized);
    if !already {
        blacklist.push(program_name);
    }
    match state
        .settings
        .update_json(json!({ "picker": { "blacklist": blacklist } }))
    {
        Ok(updated) => {
            state.selection.apply_settings(&updated);
            notify_changed(&app);
            json!({ "ok": true })
        }
        Err(error) => json!({ "ok": false, "error": error }),
    }
}

#[tauri::command]
pub fn picker_disable_tool(app: AppHandle, state: State<'_, Arc<AppState>>) -> Value {
    match state
        .settings
        .update_json(json!({ "picker": { "enabled": false } }))
    {
        Ok(updated) => {
            state.selection.apply_settings(&updated);
            crate::windows::hide_picker(&app);
            notify_changed(&app);
            toast(
                &app,
                "info",
                "划词工具已禁用，可在托盘菜单或设置中重新启用。",
            );
            json!({ "ok": true })
        }
        Err(error) => json!({ "ok": false, "error": error }),
    }
}

// ---------------------------------------------------------------------------
// Quick-translate panel commands (docs/quick-translate.md §4)
// ---------------------------------------------------------------------------

/// Resolves the target of a `quick_translate` request: an explicit concrete
/// language wins, anything else (`auto`, unknown, empty) falls back to the
/// remembered panel target (which settings normalization keeps concrete).
fn resolve_quick_target(requested: &str, remembered: &str, text: &str, ui_lang: &str) -> String {
    let requested = requested.trim().to_ascii_lowercase();
    if requested == "auto" {
        return crate::engine::resolve_auto_target_lang(text, ui_lang);
    }
    if !requested.is_empty() && crate::settings::TARGET_LANGS.contains(&requested.as_str()) {
        return requested;
    }
    let remembered = remembered.trim().to_ascii_lowercase();
    if remembered != "auto" && crate::settings::TARGET_LANGS.contains(&remembered.as_str()) {
        remembered
    } else {
        crate::engine::resolve_auto_target_lang(text, ui_lang)
    }
}

/// Resolves the source language of a `quick_translate` request: an explicit
/// supported `sourceLang` wins, empty/`auto`/unknown falls back to the
/// remembered `quick.sourceLang`, and `auto` there is detected from the text.
/// The result is always concrete (never `auto`) — history and prompts need it.
fn resolve_quick_source(text: &str, requested: &str, remembered: &str) -> &'static str {
    let requested = requested.trim().to_ascii_lowercase();
    let chosen = if requested != "auto"
        && !requested.is_empty()
        && crate::settings::SOURCE_LANGS.contains(&requested.as_str())
    {
        requested
    } else {
        remembered.trim().to_ascii_lowercase()
    };
    crate::quicktranslate::resolve_source_lang(text, &chosen)
}

/// Refreshes the renderer configuration: the `quick` settings block (schema v10
/// now includes `sourceLang` / `wordLookupPrompt`) plus the built-in English
/// paragraph default prompt (`promptDefault`, with its `{source}` / `{target}`
/// placeholders) so the panel can show/reset it.
#[tauri::command]
pub fn chat_ready(state: State<'_, Arc<AppState>>) -> Value {
    let settings = state.settings.get();
    let status = state.engine.status();
    let view = state.chat_store.view();
    json!({
        "ok": true,
        "settings": {
            "enabled": settings.chat.enabled,
            "hotkey": settings.chat.hotkey,
            "systemPrompt": settings.chat.system_prompt,
            "pinned": settings.chat.pinned,
        },
        "locale": settings.effective_language(),
        "messages": view.messages,
        "activeId": view.active_id,
        "sessions": view.sessions,
        "providers": chat_provider_options(&settings),
        "instructions": settings.chat.instructions,
        "tools": crate::tools::status(&settings),
        "provider": {
            "mode": status.mode,
            "label": status.provider_label,
            "ready": status.ready,
            "localState": status.local_state,
            "hint": status.hint,
            "onlineConfigured": status.online_configured,
        },
    })
}

#[tauri::command]
pub fn chat_open(app: AppHandle) -> Value {
    crate::chat::show(&app);
    json!({ "ok": true })
}

#[tauri::command]
pub fn chat_hide(app: AppHandle) -> Value {
    crate::chat::hide(&app);
    json!({ "ok": true })
}

#[tauri::command]
pub fn chat_drag_panel(app: AppHandle, dx: f64, dy: f64) -> Value {
    let ok = crate::chat::drag_panel(&app, dx, dy);
    json!({ "ok": ok })
}

#[tauri::command]
pub fn chat_set_pinned(app: AppHandle, pinned: bool) -> Value {
    if crate::chat::set_pinned(&app, pinned) {
        json!({ "ok": true, "pinned": pinned })
    } else {
        json!({ "ok": false, "error": "无法保存置顶状态。" })
    }
}

/// Normalizes + re-registers the quick-chat hotkey and persists the canonical
/// value. A conflict keeps the previous shortcut and returns an error + hint.
#[tauri::command]
pub fn chat_set_hotkey(app: AppHandle, shortcut: String) -> Value {
    match crate::chat::set_hotkey(&app, &shortcut) {
        crate::chat::SetHotkeyOutcome::Applied { shortcut, warning } => match warning {
            Some(warning) => json!({ "ok": true, "shortcut": shortcut, "hint": warning }),
            None => json!({ "ok": true, "shortcut": shortcut }),
        },
        crate::chat::SetHotkeyOutcome::Failed {
            shortcut,
            error,
            hint,
        } => json!({
            "ok": false,
            "shortcut": shortcut,
            "error": error,
            "hint": hint,
        }),
    }
}

#[tauri::command]
pub fn picker_set_hotkey(app: AppHandle, shortcut: String) -> Value {
    match crate::selection::set_hotkey(&app, &shortcut) {
        crate::selection::SetHotkeyOutcome::Applied { shortcut, warning } => match warning {
            Some(warning) => json!({ "ok": true, "shortcut": shortcut, "hint": warning }),
            None => json!({ "ok": true, "shortcut": shortcut }),
        },
        crate::selection::SetHotkeyOutcome::Failed {
            shortcut,
            error,
            hint,
        } => json!({
            "ok": false,
            "shortcut": shortcut,
            "error": error,
            "hint": hint,
        }),
    }
}

#[tauri::command]
pub fn notes_set_hotkey(app: AppHandle, shortcut: String) -> Value {
    match crate::notes::set_hotkey(&app, &shortcut) {
        crate::notes::SetHotkeyOutcome::Applied { shortcut, warning } => match warning {
            Some(warning) => json!({ "ok": true, "shortcut": shortcut, "hint": warning }),
            None => json!({ "ok": true, "shortcut": shortcut }),
        },
        crate::notes::SetHotkeyOutcome::Failed { shortcut, error, hint } => json!({
            "ok": false,
            "shortcut": shortcut,
            "error": error,
            "hint": hint,
        }),
    }
}

#[tauri::command]
pub fn notes_show(app: AppHandle) -> Value {
    crate::notes::show(&app);
    json!({ "ok": true })
}

#[tauri::command]
pub fn notes_hide(app: AppHandle) -> Value {
    crate::notes::hide(&app);
    json!({ "ok": true })
}

/// Receives frontend crash reports (React ErrorBoundary / window.onerror /
/// unhandledrejection) and persists them to `<data>/logs/crash.log`. The
/// payload is bounded and passes through the logger's secret redaction.
#[tauri::command]
pub fn report_frontend_crash(state: State<'_, Arc<AppState>>, payload: Value) -> Value {
    let mut text = serde_json::to_string(&payload).unwrap_or_else(|_| payload.to_string());
    if text.chars().count() > 60_000 {
        text = text.chars().take(60_000).collect();
    }
    let crash_log = Logger::new(&state.paths.logs_dir, "crash");
    crash_log.error(&text);
    let preview: String = text.chars().take(600).collect();
    state.log.error(&format!("frontend crash report: {preview}"));
    json!({ "ok": true })
}

#[tauri::command]
pub fn chat_open_settings(app: AppHandle) -> Value {
    crate::windows::show_settings(&app);
    json!({ "ok": true })
}

#[tauri::command]
pub fn chat_copy(app: AppHandle, text: String) -> Value {
    match app.clipboard().write_text(text) {
        Ok(()) => json!({ "ok": true }),
        Err(error) => json!({
            "ok": false,
            "error": format!("复制到剪贴板失败：{error}"),
        }),
    }
}

#[tauri::command]
pub fn chat_save_session(
    state: State<'_, Arc<AppState>>,
    session_id: Option<String>,
    messages: Vec<crate::chat::ChatMessage>,
) -> Value {
    match state.chat_store.save(session_id.as_deref(), &messages) {
        Ok(view) => chat_store_view_json(view),
        Err(error) => json!({ "ok": false, "error": error }),
    }
}

#[tauri::command]
pub fn chat_clear_session(state: State<'_, Arc<AppState>>) -> Value {
    match state.chat_store.clear_active() {
        Ok(view) => chat_store_view_json(view),
        Err(error) => json!({ "ok": false, "error": error }),
    }
}

#[tauri::command]
pub fn chat_new_session(state: State<'_, Arc<AppState>>) -> Value {
    state.abort_chat();
    match state.chat_store.new_session() {
        Ok(view) => chat_store_view_json(view),
        Err(error) => json!({ "ok": false, "error": error }),
    }
}

#[tauri::command]
pub fn chat_branch_session(state: State<'_, Arc<AppState>>, message_index: usize) -> Value {
    state.abort_chat();
    match state.chat_store.branch_active(message_index) {
        Ok(view) => chat_store_view_json(view),
        Err(error) => json!({ "ok": false, "error": error }),
    }
}

#[tauri::command]
pub fn chat_select_session(state: State<'_, Arc<AppState>>, id: String) -> Value {
    state.abort_chat();
    match state.chat_store.select(&id) {
        Ok(view) => chat_store_view_json(view),
        Err(error) => json!({ "ok": false, "error": error }),
    }
}

#[tauri::command]
pub fn chat_delete_session(state: State<'_, Arc<AppState>>, id: String) -> Value {
    if state.chat_store.view().active_id == id.trim() {
        state.abort_chat();
    }
    match state.chat_store.delete(&id) {
        Ok(view) => chat_store_view_json(view),
        Err(error) => json!({ "ok": false, "error": error }),
    }
}

#[tauri::command]
pub fn chat_rename_session(
    state: State<'_, Arc<AppState>>,
    id: String,
    title: String,
) -> Value {
    match state.chat_store.rename(&id, &title) {
        Ok(view) => chat_store_view_json(view),
        Err(error) => json!({ "ok": false, "error": error }),
    }
}

fn chat_store_view_json(view: crate::chat::ChatStoreView) -> Value {
    json!({
        "ok": true,
        "activeId": view.active_id,
        "sessions": view.sessions,
        "messages": view.messages,
    })
}

fn chat_profile_configured(id: &str, profile: &crate::settings::OnlineSettings) -> bool {
    crate::settings::online_profile_configured(id, profile)
}

/// Options shown in the chat window's model selector. The local model is
/// always listed; online providers appear only once they are fully configured.
fn chat_provider_options(settings: &crate::settings::Settings) -> Vec<Value> {
    let local_selected = settings.provider.local.selected_model.trim();
    let local_detail = crate::engine::models::spec_by_id(local_selected)
        .map(|spec| spec.name.to_string())
        .unwrap_or_else(|| local_selected.to_string());
    let mut options = vec![json!({
        "id": "local",
        "kind": "local",
        "preset": "local",
        "detail": local_detail,
        "configured": !local_selected.is_empty(),
        "current": settings.provider.mode == "local",
    })];
    let mut ids: Vec<String> = Vec::new();
    for id in [
        "deepseek",
        "openai",
        "moonshot",
        "zhipu",
        "opencode-go",
        "ollama",
        "lmstudio",
        "custom",
    ] {
        if settings.provider.online_profiles.contains_key(id)
            || (settings.provider.mode == "online"
                && settings.provider.online.preset.trim() == id
                && chat_profile_configured(id, &settings.provider.online))
        {
            ids.push(id.to_string());
        }
    }
    for id in settings.provider.online_profiles.keys() {
        if !ids.contains(id) {
            ids.push(id.clone());
        }
    }
    let current_preset = settings.provider.online.preset.trim().to_string();
    if !current_preset.is_empty()
        && !ids.contains(&current_preset)
        && chat_profile_configured(&current_preset, &settings.provider.online)
    {
        ids.push(current_preset);
    }
    for id in ids {
        let is_current = settings.provider.mode == "online"
            && settings.provider.online.preset.trim() == id;
        let profile = if is_current {
            settings.provider.online.clone()
        } else {
            settings
                .provider
                .online_profiles
                .get(&id)
                .cloned()
                .unwrap_or_else(|| crate::settings::default_online_profile(&id))
        };
        if !chat_profile_configured(&id, &profile) {
            continue;
        }
        let detail = profile.model.trim().to_string();
        options.push(json!({
            "id": id,
            "kind": "online",
            "preset": id,
            "detail": detail,
            "configured": chat_profile_configured(&id, &profile),
            "current": is_current,
        }));
    }
    options
}

#[tauri::command]
pub async fn tools_web_search(state: State<'_, Arc<AppState>>, query: String) -> Result<Value, String> {
    let settings = state.settings.get_runtime();
    Ok(match crate::tools::web_search(&settings, &query).await {
        Ok(result) => result,
        Err(error) => json!({ "ok": false, "error": error, "context": "", "sources": [] }),
    })
}

#[tauri::command]
pub async fn tools_tts(
    state: State<'_, Arc<AppState>>,
    text: String,
    voice_id: Option<String>,
) -> Result<Value, String> {
    let settings = state.settings.get_runtime();
    Ok(match crate::tools::tts(&settings, &text, voice_id.as_deref()).await {
        Ok(result) => result,
        Err(error) => json!({ "ok": false, "error": error }),
    })
}

/// Switches the active chat model service directly from the chat dropdown:
/// archives the current online provider and loads the selected saved profile
/// (or its preset defaults when it has never been configured).
#[tauri::command]
pub fn chat_select_provider(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Value {
    let id = id.trim().to_ascii_lowercase();
    if id.is_empty() {
        return json!({ "ok": false, "error": "未指定模型服务。" });
    }
    let current = state.settings.get();
    if id == "local" {
        if current.provider.mode == "local" {
            return json!({ "ok": true, "id": id });
        }
    }
    const KNOWN: [&str; 8] = [
        "deepseek",
        "openai",
        "moonshot",
        "zhipu",
        "opencode-go",
        "ollama",
        "lmstudio",
        "custom",
    ];
    if id != "local"
        && !KNOWN.contains(&id.as_str())
        && !current.provider.online_profiles.contains_key(&id)
    {
        return json!({ "ok": false, "error": "不支持的模型服务。" });
    }
    let mut profiles = current.provider.online_profiles.clone();
    if online_profile_is_meaningful(&current.provider.online) {
        profiles.insert(
            current.provider.online.preset.clone(),
            current.provider.online.clone(),
        );
    }
    if id != "local" {
        let target = if current.provider.mode == "online"
            && current.provider.online.preset.trim() == id
        {
            Some(current.provider.online.clone())
        } else {
            profiles.get(&id).cloned()
        };
        let Some(target) = target.filter(|profile| chat_profile_configured(&id, profile)) else {
            return json!({
                "ok": false,
                "error": "该服务尚未配置，请先在设置中填写 API Key 与模型。"
            });
        };
        let mut target = target;
        target.preset = id.clone();
        let patch = json!({
            "provider": {
                "mode": "online",
                "online": target,
                "onlineProfiles": profiles,
            }
        });
        return match state.settings.update_json(patch) {
            Ok(settings) => {
                state.selection.apply_settings(&settings);
                state.log.info(&format!("chat model service switched: {}", id));
                crate::tray::refresh(&app);
                broadcast_state(&app, &state);
                json!({ "ok": true, "id": id })
            }
            Err(error) => json!({ "ok": false, "error": error }),
        };
    }
    if current.provider.mode == "local" {
        return json!({ "ok": true, "id": id });
    }
    let patch = if id == "local" {
        json!({
            "provider": {
                "mode": "local",
                "onlineProfiles": profiles,
            }
        })
    } else {
        unreachable!("online providers returned above")
    };
    match state.settings.update_json(patch) {
        Ok(settings) => {
            state.selection.apply_settings(&settings);
            state
                .log
                .info(&format!("chat model service switched: {}", id));
            crate::tray::refresh(&app);
            broadcast_state(&app, &state);
            json!({ "ok": true, "id": id })
        }
        Err(error) => json!({ "ok": false, "error": error }),
    }
}

/// Starts one streaming quick-chat reply. Chunks/done/errors are pushed to the
/// chat window as `chat-event`; the renderer persists the final turn itself.
#[tauri::command]
pub fn chat_send(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    request_id: String,
    messages: Vec<crate::chat::ChatMessage>,
) -> Value {
    let cleaned = crate::chat::sanitize_messages(&messages);
    let Some(last) = cleaned.last() else {
        return json!({
            "ok": false,
            "error": "没有可发送的消息。",
            "hint": "请输入内容后再发送。",
        });
    };
    if last.role != "user" {
        return json!({
            "ok": false,
            "error": "最后一条消息必须是用户消息。",
            "hint": "请重新输入后再发送。",
        });
    }
    let request_id = request_id.trim().to_string();
    if request_id.is_empty() {
        return json!({
            "ok": false,
            "error": "缺少请求标识。",
            "hint": "请重试。",
        });
    }
    state.abort_chat();
    let engine = state.engine.clone();
    let task_state = state.inner().clone();
    let task_app = app.clone();
    let rid = request_id.clone();
    let handle = tauri::async_runtime::spawn(async move {
        let emit = |payload: Value| {
            let _ = task_app.emit_to(
                crate::chat::CHAT_LABEL,
                crate::chat::EVENT_STREAM,
                payload,
            );
        };
        let started = std::time::Instant::now();
        let mut answer = String::new();
        let status_app = task_app.clone();
        let status_rid = rid.clone();
        let status_sink: Option<Arc<dyn Fn(&str, &str) + Send + Sync>> =
            Some(Arc::new(move |state: &str, detail: &str| {
                let _ = status_app.emit_to(
                    crate::chat::CHAT_LABEL,
                    crate::chat::EVENT_STREAM,
                    json!({
                        "requestId": status_rid.clone(),
                        "type": "status",
                        "state": state,
                        "detail": detail,
                    }),
                );
            }));
        match engine.chat_stream(&cleaned, status_sink).await {
            Ok(mut stream) => {
                while let Some(item) = stream.next().await {
                    match item {
                        Ok(chunk) => {
                            if chunk.is_empty() {
                                continue;
                            }
                            answer.push_str(&chunk);
                            emit(json!({
                                "requestId": rid.clone(),
                                "type": "chunk",
                                "text": chunk,
                            }));
                        }
                        Err(error) => {
                            task_state.log.warn(&format!(
                                "chat stream failed: request={rid} error={}",
                                error.message
                            ));
                            emit(json!({
                                "requestId": rid.clone(),
                                "type": "error",
                                "message": error.message,
                                "hint": error.hint,
                            }));
                            return;
                        }
                    }
                }
                let elapsed_ms = started.elapsed().as_millis() as u64;
                task_state.log.info(&format!(
                    "chat stream done: request={rid} chars={} elapsed_ms={elapsed_ms}",
                    answer.chars().count()
                ));
                emit(json!({
                    "requestId": rid,
                    "type": "done",
                    "elapsedMs": elapsed_ms,
                }));
            }
            Err(error) => {
                task_state.log.warn(&format!(
                    "chat stream failed: request={rid} error={}",
                    error.message
                ));
                emit(json!({
                    "requestId": rid,
                    "type": "error",
                    "message": error.message,
                    "hint": error.hint,
                }));
            }
        }
    });
    *lock(&state.chat_task) = Some(TranslateTask { request_id, handle });
    json!({ "ok": true })
}

#[tauri::command]
pub fn chat_abort(state: State<'_, Arc<AppState>>, request_id: String) -> Value {
    let mut guard = lock(&state.chat_task);
    let matches_current = guard
        .as_ref()
        .map(|task| task.request_id == request_id)
        .unwrap_or(false);
    if matches_current {
        if let Some(task) = guard.take() {
            task.handle.abort();
        }
    }
    json!({ "ok": true })
}

/// Starts one streaming AI reply for the quick-notes window. Reuses the
/// configured chat provider/engine, but emits only to the notes window and
/// owns its own task slot so writing in a note never interrupts chat.
#[tauri::command]
pub fn notes_ai_send(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    request_id: String,
    messages: Vec<crate::chat::ChatMessage>,
) -> Value {
    let cleaned = crate::chat::sanitize_messages(&messages);
    let Some(last) = cleaned.last() else {
        return json!({
            "ok": false,
            "error": "没有可发送的消息。",
            "hint": "请先选择文字或输入 AI 指令。",
        });
    };
    if last.role != "user" {
        return json!({
            "ok": false,
            "error": "最后一条消息必须是用户消息。",
            "hint": "请重试。",
        });
    }
    let request_id = request_id.trim().to_string();
    if request_id.is_empty() {
        return json!({
            "ok": false,
            "error": "缺少请求标识。",
            "hint": "请重试。",
        });
    }
    state.abort_notes_ai();
    let engine = state.engine.clone();
    let task_state = state.inner().clone();
    let task_app = app.clone();
    let rid = request_id.clone();
    let handle = tauri::async_runtime::spawn(async move {
        let emit = |payload: Value| {
            let _ = task_app.emit_to(crate::notes::NOTES_LABEL, "notes-ai-event", payload);
        };
        let started = std::time::Instant::now();
        let mut answer = String::new();
        let status_app = task_app.clone();
        let status_rid = rid.clone();
        let status_sink: Option<Arc<dyn Fn(&str, &str) + Send + Sync>> =
            Some(Arc::new(move |state: &str, detail: &str| {
                let _ = status_app.emit_to(
                    crate::notes::NOTES_LABEL,
                    "notes-ai-event",
                    json!({
                        "requestId": status_rid.clone(),
                        "type": "status",
                        "state": state,
                        "detail": detail,
                    }),
                );
            }));
        match engine.chat_stream(&cleaned, status_sink).await {
            Ok(mut stream) => {
                while let Some(item) = stream.next().await {
                    match item {
                        Ok(chunk) => {
                            if chunk.is_empty() {
                                continue;
                            }
                            answer.push_str(&chunk);
                            emit(json!({
                                "requestId": rid.clone(),
                                "type": "chunk",
                                "text": chunk,
                            }));
                        }
                        Err(error) => {
                            task_state.log.warn(&format!(
                                "notes ai stream failed: request={rid} error={}",
                                error.message
                            ));
                            emit(json!({
                                "requestId": rid.clone(),
                                "type": "error",
                                "message": error.message,
                                "hint": error.hint,
                            }));
                            return;
                        }
                    }
                }
                let elapsed_ms = started.elapsed().as_millis() as u64;
                task_state.log.info(&format!(
                    "notes ai stream done: request={rid} chars={} elapsed_ms={elapsed_ms}",
                    answer.chars().count()
                ));
                emit(json!({
                    "requestId": rid,
                    "type": "done",
                    "elapsedMs": elapsed_ms,
                }));
            }
            Err(error) => {
                task_state.log.warn(&format!(
                    "notes ai stream failed: request={rid} error={}",
                    error.message
                ));
                emit(json!({
                    "requestId": rid,
                    "type": "error",
                    "message": error.message,
                    "hint": error.hint,
                }));
            }
        }
    });
    *lock(&state.notes_ai_task) = Some(TranslateTask { request_id, handle });
    json!({ "ok": true })
}

#[tauri::command]
pub fn notes_ai_abort(state: State<'_, Arc<AppState>>, request_id: String) -> Value {
    let mut guard = lock(&state.notes_ai_task);
    let matches_current = guard
        .as_ref()
        .map(|task| task.request_id == request_id)
        .unwrap_or(false);
    if matches_current {
        if let Some(task) = guard.take() {
            task.handle.abort();
        }
    }
    json!({ "ok": true })
}

#[tauri::command]
pub fn quick_ready(state: State<'_, Arc<AppState>>) -> Value {
    let settings = state.settings.get();
    json!({
        "ok": true,
        "locale": settings.effective_language(),
        "quick": settings.quick,
        "promptDefault": crate::engine::DEFAULT_QUICK_TRANSLATE_PROMPT,
    })
}

/// Shows + focuses the panel. The panel does not open while `quick.enabled` is
/// off (contract §7: disabled means "hotkey not registered, panel not shown").
#[tauri::command]
pub fn quick_open(app: AppHandle, state: State<'_, Arc<AppState>>) -> Value {
    if !state.settings.get().quick.enabled {
        return json!({
            "ok": false,
            "error": "快捷翻译已关闭。",
            "hint": "请在设置中启用快捷翻译后再试。",
        });
    }
    crate::quicktranslate::show(&app);
    json!({ "ok": true })
}

/// Hides the panel (renderer `Esc` / title-bar close) and aborts its stream.
#[tauri::command]
pub fn quick_hide(app: AppHandle) -> Value {
    crate::quicktranslate::hide(&app);
    json!({ "ok": true })
}

/// Renderer-controlled panel size (contract §4 `quick_resize`): `width`/`height`
/// are logical (CSS) pixels. The shell converts them to physical pixels, clamps
/// them to `[640,1600]×[420,min(760, work-area height-80)]` and keeps the window
/// inside the virtual desktop; the applied logical size is returned.
#[tauri::command]
pub fn quick_resize(app: AppHandle, width: f64, height: f64) -> Value {
    match crate::quicktranslate::resize(&app, width, height) {
        Some((width, height)) => json!({ "ok": true, "width": width, "height": height }),
        None => json!({
            "ok": false,
            "error": "快捷翻译窗口不可用。",
        }),
    }
}

/// Drags the borderless panel by a logical-pixel delta (contract §4
/// `quick_drag_panel`); the top bar calls this while the user moves the window.
#[tauri::command]
pub fn quick_drag_panel(app: AppHandle, dx: f64, dy: f64) -> Value {
    if crate::quicktranslate::drag_panel(&app, dx, dy) {
        json!({ "ok": true })
    } else {
        json!({ "ok": false })
    }
}

/// Toggles the panel's "always on top" state and remembers it in
/// `quick.pinned` (contract §2/§4).
#[tauri::command]
pub fn quick_pin(app: AppHandle, state: State<'_, Arc<AppState>>, pinned: bool) -> Value {
    if !crate::quicktranslate::set_pinned(&app, pinned) {
        return json!({
            "ok": false,
            "pinned": false,
            "error": "快捷翻译窗口不可用。",
        });
    }
    match state
        .settings
        .update_json(json!({ "quick": { "pinned": pinned } }))
    {
        Ok(_) => json!({ "ok": true, "pinned": pinned }),
        Err(error) => {
            state
                .log
                .warn(&format!("quick pin preference not persisted: {error}"));
            json!({
                "ok": false,
                "pinned": pinned,
                "error": format!("保存置顶偏好失败：{error}"),
            })
        }
    }
}

/// Normalizes + re-registers the panel hotkey and persists the canonical value;
/// an invalid combination falls back to `Alt+Space`, a conflict keeps the
/// previous shortcut (contract §3/§4).
#[tauri::command]
pub fn quick_set_hotkey(app: AppHandle, shortcut: String) -> Value {
    match crate::quicktranslate::set_hotkey(&app, &shortcut) {
        crate::quicktranslate::SetHotkeyOutcome::Applied { shortcut, warning } => match warning {
            Some(warning) => json!({ "ok": true, "shortcut": shortcut, "hint": warning }),
            None => json!({ "ok": true, "shortcut": shortcut }),
        },
        crate::quicktranslate::SetHotkeyOutcome::Failed {
            shortcut,
            error,
            hint,
        } => json!({
            "ok": false,
            "shortcut": shortcut,
            "error": error,
            "hint": hint,
        }),
    }
}

/// Remembers the panel's target language (`auto` = detect per request).
#[tauri::command]
pub fn quick_set_target_lang(state: State<'_, Arc<AppState>>, target_lang: String) -> Value {
    let language = target_lang.trim().to_ascii_lowercase();
    if !crate::settings::TARGET_LANGS.contains(&language.as_str()) {
        return json!({
            "ok": false,
            "error": "不支持的目标语言。",
            "hint": "请选择自动识别或一种受支持的目标语言。",
        });
    }
    match state
        .settings
        .update_json(json!({ "quick": { "targetLang": language } }))
    {
        Ok(settings) => json!({ "ok": true, "targetLang": settings.quick.target_lang }),
        Err(error) => json!({
            "ok": false,
            "error": format!("保存目标语言失败：{error}"),
        }),
    }
}

/// Remembers the panel's source language (`auto` = detect per request). Every
/// [`crate::settings::SOURCE_LANGS`] entry is accepted; anything else is
/// rejected so the renderer can roll its select back.
#[tauri::command]
pub fn quick_set_source_lang(state: State<'_, Arc<AppState>>, source_lang: String) -> Value {
    let language = source_lang.trim().to_ascii_lowercase();
    if !crate::settings::SOURCE_LANGS.contains(&language.as_str()) {
        return json!({
            "ok": false,
            "error": "不支持的源语言。",
            "hint": "请从源语言列表中选择，或选择「自动识别」。",
        });
    }
    match state
        .settings
        .update_json(json!({ "quick": { "sourceLang": language } }))
    {
        Ok(settings) => json!({ "ok": true, "sourceLang": settings.quick.source_lang }),
        Err(error) => json!({
            "ok": false,
            "error": format!("保存源语言失败：{error}"),
        }),
    }
}

/// Starts a streaming quick translation. Returns immediately; chunks, errors
/// and the final `done` (`elapsedMs` included) are pushed as
/// `translate-event` **targeted at the quick panel** (contract §4). A completed
/// stream writes one history entry; cancelled or failed streams never do
/// (contract §5).
#[tauri::command]
pub fn quick_translate(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    request_id: String,
    text: String,
    target_lang: String,
    source_lang: Option<String>,
) -> Value {
    let text = text.trim().to_string();
    if text.is_empty() {
        return json!({
            "ok": false,
            "error": "没有可翻译的文本。",
            "hint": "请输入要翻译的内容后再试。",
        });
    }
    let settings = state.settings.get();
    let target = resolve_quick_target(
        &target_lang,
        &settings.quick.target_lang,
        &text,
        settings.effective_language(),
    );
    let remembered_source = settings.quick.source_lang.clone();
    let paragraph_prompt = settings.quick.prompt.clone();
    let word_prompt = settings.quick.word_lookup_prompt.clone();
    // Contract §4: an over-long paste is truncated to 20 000 characters, never
    // rejected, and history stores the same truncated source.
    let source = crate::engine::truncate_chars(&text, crate::engine::QUICK_MAX_TEXT_CHARS);
    // The resolved source is always concrete: explicit request language, else
    // the remembered setting, else offline detection. History stores this value.
    let resolved_source = resolve_quick_source(
        &source,
        source_lang.as_deref().unwrap_or_default(),
        &remembered_source,
    )
    .to_string();

    // Only one stream at a time: abort the previous request (the slot is shared
    // with the picker, so a new request always wins).
    state.abort_translate();

    let engine = state.engine.clone();
    let task_state = state.inner().clone();
    let task_app = app.clone();
    let rid = request_id.clone();
    let handle = tauri::async_runtime::spawn(async move {
        let emit = |payload: Value| {
            let _ = task_app.emit_to(
                crate::quicktranslate::QUICK_LABEL,
                crate::quicktranslate::EVENT_TRANSLATE,
                payload,
            );
        };
        let started = std::time::Instant::now();
        let mut answer = String::new();
        match engine
            .quick_translate_stream(
                &source,
                &resolved_source,
                &target,
                &paragraph_prompt,
                &word_prompt,
            )
            .await
        {
            Ok(mut stream) => {
                while let Some(item) = stream.next().await {
                    match item {
                        Ok(chunk) => {
                            if chunk.is_empty() {
                                continue;
                            }
                            answer.push_str(&chunk);
                            emit(json!({
                                "requestId": rid.clone(),
                                "type": "chunk",
                                "text": chunk,
                            }));
                        }
                        Err(error) => {
                            task_state.log.warn(&format!(
                                "quick translate failed: action=quick_translate request={rid} error={}",
                                error.message
                            ));
                            emit(json!({
                                "requestId": rid.clone(),
                                "type": "error",
                                "message": error.message,
                                "hint": error.hint,
                            }));
                            return;
                        }
                    }
                }
                let elapsed_ms = started.elapsed().as_millis() as u64;
                // Write history before `done`: the renderer refreshes its list
                // on `done` and must already see this entry.
                let entry = crate::quicktranslate::HistoryEntry {
                    id: crate::quicktranslate::new_entry_id(),
                    source: source.clone(),
                    target: crate::engine::truncate_chars(
                        &answer,
                        crate::engine::QUICK_MAX_TEXT_CHARS,
                    ),
                    source_lang: resolved_source.clone(),
                    target_lang: target.clone(),
                    created_at: crate::quicktranslate::now_millis(),
                    elapsed_ms,
                };
                if let Err(error) = task_state.quick_history.add(entry) {
                    task_state
                        .log
                        .warn(&format!("quick history write failed: {error}"));
                }
                task_state.log.info(&format!(
                    "quick translate done: action=quick_translate request={rid} chars={} source={resolved_source} target={target} elapsed_ms={elapsed_ms}",
                    source.chars().count()
                ));
                emit(json!({
                    "requestId": rid,
                    "type": "done",
                    "elapsedMs": elapsed_ms,
                }));
            }
            Err(error) => {
                task_state.log.warn(&format!(
                    "quick translate failed: action=quick_translate request={rid} error={}",
                    error.message
                ));
                emit(json!({
                    "requestId": rid,
                    "type": "error",
                    "message": error.message,
                    "hint": error.hint,
                }));
            }
        }
    });

    *lock(&state.translate_task) = Some(TranslateTask { request_id, handle });
    json!({ "ok": true })
}

/// Aborts the panel stream (same shared slot as the picker). `requestId` only
/// aborts when it still is the current request.
#[tauri::command]
pub fn quick_abort_translate(state: State<'_, Arc<AppState>>, request_id: String) -> Value {
    let mut guard = lock(&state.translate_task);
    let matches_current = guard
        .as_ref()
        .map(|task| task.request_id == request_id)
        .unwrap_or(false);
    if matches_current {
        if let Some(task) = guard.take() {
            task.handle.abort();
        }
    }
    json!({ "ok": true })
}

/// Translation history, newest first (contract §5).
#[tauri::command]
pub fn quick_history_list(state: State<'_, Arc<AppState>>) -> Value {
    json!({ "ok": true, "entries": state.quick_history.list() })
}

#[tauri::command]
pub fn quick_history_delete(state: State<'_, Arc<AppState>>, id: String) -> Value {
    match state.quick_history.delete(id.trim()) {
        Ok(_) => json!({ "ok": true }),
        Err(error) => json!({
            "ok": false,
            "error": format!("删除翻译历史失败：{error}"),
        }),
    }
}

#[tauri::command]
pub fn quick_history_clear(state: State<'_, Arc<AppState>>) -> Value {
    match state.quick_history.clear() {
        Ok(()) => json!({ "ok": true }),
        Err(error) => json!({
            "ok": false,
            "error": format!("清空翻译历史失败：{error}"),
        }),
    }
}

/// Writes text (e.g. the streamed translation) to the system clipboard.
#[tauri::command]
pub fn quick_copy(app: AppHandle, text: String) -> Value {
    match app.clipboard().write_text(text) {
        Ok(()) => json!({ "ok": true }),
        Err(error) => json!({
            "ok": false,
            "error": format!("复制到剪贴板失败：{error}"),
        }),
    }
}

/// Opens the settings window from the panel.
#[tauri::command]
pub fn quick_open_settings(app: AppHandle) -> Value {
    crate::windows::show_settings(&app);
    json!({ "ok": true })
}

#[cfg(test)]
mod tests {
    use super::{
        archive_online_before_patch, chat_profile_configured, persist_panel_pinned,
        picker_surface_label, resolve_quick_source, resolve_quick_target, saved_online_key_for,
        sync_reset_autostart,
    };
    use crate::settings::Settings;
    use serde_json::json;

    #[test]
    fn switching_online_preset_archives_the_previous_provider_profile() {
        let mut previous = Settings::default();
        previous.provider.mode = "online".into();
        previous.provider.online.preset = "gemini".into();
        previous.provider.online.base_url = "https://generativelanguage.googleapis.com/v1beta/openai".into();
        previous.provider.online.model = "gemini-2.0-flash".into();
        previous.provider.online.api_key_set = true;
        let mut patch = json!({
            "provider": {
                "online": {
                    "preset": "openai",
                    "baseUrl": "https://api.openai.com/v1",
                    "apiKey": "",
                    "model": ""
                }
            }
        });
        archive_online_before_patch(&mut patch, &previous);
        let archived = &patch["provider"]["onlineProfiles"]["gemini"];
        assert_eq!(archived["preset"], "gemini");
        assert_eq!(archived["model"], "gemini-2.0-flash");
        assert_eq!(archived["apiKeySet"], true);
        assert!(archived.get("apiKey").is_none());
        assert_eq!(patch["provider"]["online"]["preset"], "openai");

        // Saving fields for the same preset must not clobber its archive.
        let mut same = json!({"provider": {"online": {"preset": "gemini", "model": "new-model"}}});
        archive_online_before_patch(&mut same, &previous);
        assert!(same["provider"].get("onlineProfiles").is_none());

        assert!(chat_profile_configured(
            "deepseek",
            &crate::settings::OnlineSettings {
                base_url: "https://api.deepseek.com".into(),
                model: "deepseek-chat".into(),
                api_key: "sk-test".into(),
                ..Default::default()
            }
        ));
        assert!(!chat_profile_configured(
            "deepseek",
            &crate::settings::default_online_profile("deepseek")
        ));
    }

    #[test]
    fn reset_syncs_the_requested_autostart_value() {
        for enabled in [true, false] {
            let mut called = false;
            let result = sync_reset_autostart(false, enabled, |actual| {
                called = true;
                assert_eq!(actual, enabled);
                Ok(())
            });
            assert_eq!(result, Ok(()));
            assert!(called);
        }
    }

    #[test]
    fn portable_reset_does_not_touch_system_autostart() {
        assert_eq!(
            sync_reset_autostart(true, true, |_| panic!("must not touch registry")),
            Ok(())
        );
    }

    #[test]
    fn reset_reports_autostart_failure_after_settings_reset() {
        let error = sync_reset_autostart(false, true, |_| Err("access denied".into())).unwrap_err();
        assert_eq!(error, "默认设置已重置，但开机自启同步失败：access denied");
    }

    #[test]
    fn picker_surface_routes_resize_and_close_to_the_right_window() {
        assert_eq!(
            picker_surface_label(Some("toolbar".to_string())),
            crate::windows::PICKER_TOOLBAR_LABEL
        );
        assert_eq!(picker_surface_label(None), crate::windows::PICKER_LABEL);
        assert_eq!(
            picker_surface_label(Some("panel".to_string())),
            crate::windows::PICKER_LABEL
        );
    }

    #[test]
    fn pin_preference_is_persisted_through_settings() {
        let dir = tempfile::TempDir::new().unwrap();
        let file = dir.path().join("settings.json");
        let store = crate::settings::SettingsStore::load(file.clone());
        assert!(!store.get().picker.panel_pinned);

        let updated = persist_panel_pinned(&store, true).unwrap();
        assert!(updated.picker.panel_pinned);
        assert!(store.get().picker.panel_pinned);
        let reloaded = crate::settings::SettingsStore::load(file.clone());
        assert!(reloaded.get().picker.panel_pinned);

        let cleared = persist_panel_pinned(&store, false).unwrap();
        assert!(!cleared.picker.panel_pinned);
        let reloaded = crate::settings::SettingsStore::load(file);
        assert!(!reloaded.get().picker.panel_pinned);
    }

    #[test]
    fn quick_translate_target_uses_interface_language_rule() {
        // A concrete requested language wins.
        assert_eq!(resolve_quick_target("ja", "zh", "hello", "zh"), "ja");
        assert_eq!(resolve_quick_target(" ZH-HANT ", "zh", "hello", "zh"), "zh-hant");
        // Explicit `auto` ignores the remembered target and follows the new rule.
        assert_eq!(resolve_quick_target("auto", "ja", "这是中文。", "zh"), "en");
        assert_eq!(resolve_quick_target("auto", "ja", "Hello world.", "zh"), "zh");
        assert_eq!(
            resolve_quick_target("auto", "zh", "日本語のテキストです。", "zh"),
            "zh"
        );
        // English interface: foreign text → English; English → English.
        assert_eq!(resolve_quick_target("auto", "zh", "Hello world.", "en"), "en");
        // Unknown/empty requests fall back to the remembered concrete target.
        assert_eq!(resolve_quick_target("", "de", "hello", "zh"), "de");
        assert_eq!(resolve_quick_target("xx", "fr", "hello", "zh"), "fr");
        // No usable remembered target: auto rule again.
        assert_eq!(resolve_quick_target("", "nonsense", "Hello world.", "zh"), "zh");
        assert_eq!(resolve_quick_target("auto", "auto", "这是中文。", "zh"), "en");
    }

    #[test]
    fn quick_translate_source_prefers_request_then_remembered_then_detection() {
        let swedish = "Hej! Det är en verkligen underbar dag. Önskar dig en god morgon...";
        // 1. An explicit, supported request language wins without detection.
        assert_eq!(resolve_quick_source("hello world", "sv", "auto"), "sv");
        assert_eq!(resolve_quick_source(swedish, "en", "auto"), "en");
        // 2. Empty / `auto` / unknown request falls back to the remembered value.
        assert_eq!(resolve_quick_source("hello world", "", "sv"), "sv");
        assert_eq!(resolve_quick_source("hello world", "auto", "sv"), "sv");
        assert_eq!(resolve_quick_source("hello world", "xx", "sv"), "sv");
        // 3. `auto` in the remembered setting runs the offline detector.
        assert_eq!(resolve_quick_source(swedish, "", "auto"), "sv");
        assert_eq!(resolve_quick_source(swedish, "auto", "auto"), "sv");
        // A corrupted remembered value falls back to detection, not a panic.
        assert_eq!(resolve_quick_source(swedish, "auto", "nonsense"), "sv");
        // Never `auto`, always a concrete SOURCE_LANGS code.
        for (text, requested, remembered) in [
            ("", "", "auto"),
            ("hello", "auto", "auto"),
            ("中文", "", "auto"),
            (swedish, "auto", "auto"),
        ] {
            let code = resolve_quick_source(text, requested, remembered);
            assert!(crate::settings::SOURCE_LANGS.contains(&code), "code={code}");
            assert_ne!(code, "auto");
        }
    }

    #[test]
    fn saved_online_key_is_only_reused_for_the_matching_endpoint() {
        let mut runtime = Settings::default();
        runtime.provider.online.base_url = "https://api.deepseek.com/".into();
        runtime.provider.online.api_key = "sk-saved".into();
        assert_eq!(
            saved_online_key_for(&runtime, "https://api.deepseek.com"),
            "sk-saved"
        );
        assert_eq!(saved_online_key_for(&runtime, "https://evil.example/v1"), "");
        runtime.provider.online.base_url.clear();
        assert_eq!(saved_online_key_for(&runtime, ""), "");
    }

    #[test]
    fn allowed_external_urls_accept_http_and_https_only() {
        use super::is_allowed_external_url;
        assert!(is_allowed_external_url("https://example.com/path"));
        assert!(is_allowed_external_url("http://localhost:3000"));
        assert!(is_allowed_external_url("HTTP://192.168.1.1:8080"));
        assert!(!is_allowed_external_url("https://"));
        assert!(!is_allowed_external_url("http:///invalid"));
        assert!(!is_allowed_external_url("https://example.com/bad path"));
        assert!(!is_allowed_external_url("javascript:alert(1)"));
        assert!(!is_allowed_external_url("file:///C:/Windows"));
        assert!(!is_allowed_external_url("mailto:test@example.com"));
    }
}
