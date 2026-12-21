//! System tray integration.
//!
//! Menu layout (contract §6.3):
//!
//! * 显示设置 — opens/focuses the settings window;
//! * 启用划词 — check item, mirrors `settings.picker.enabled`, toggles and
//!   persists on click;
//! * 快速翻译 / 快速聊天 — opens the existing quick-translation / chat window
//!   when that feature is enabled in settings;
//! * 快速录屏 — opens the pre-recording capsule (same entry as Alt+Q);
//! * 退出 — quits the app (local engines are stopped from `main.rs` on exit).
//! Local model start/stop is intentionally managed from the local-model page
//! (lazy on-demand loading) instead of a tray command.
//!
//! Double-clicking the tray icon (Windows only event) opens the settings window.

use std::sync::Arc;

use serde_json::json;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Wry};

use crate::state::AppState;

pub const TRAY_ID: &str = "lexora-tray";

const MENU_SHOW_SETTINGS: &str = "lexora:show-settings";
const MENU_TOGGLE_PICKER: &str = "lexora:toggle-picker";
const MENU_QUICK_TRANSLATE: &str = "lexora:quick-translate";
const MENU_QUICK_CHAT: &str = "lexora:quick-chat";
const MENU_START_RECORD: &str = "lexora:start-record";
const MENU_QUIT: &str = "lexora:quit";

#[derive(Debug, Clone, Copy)]
struct TrayLabels {
    tooltip: &'static str,
    show_settings: &'static str,
    toggle_picker: &'static str,
    quick_translate: &'static str,
    quick_chat: &'static str,
    start_record: &'static str,
    quit: &'static str,
}

fn labels_for(english: bool) -> TrayLabels {
    if english {
        TrayLabels {
            tooltip: "Lexora — Selection translation & AI tools",
            show_settings: "Open settings",
            toggle_picker: "Enable selection translation",
            quick_translate: "Quick translate",
            quick_chat: "Quick chat",
            start_record: "Start recording",
            quit: "Quit Lexora",
        }
    } else {
        TrayLabels {
            tooltip: "Lexora — 划词翻译与 AI 工具",
            show_settings: "显示设置",
            toggle_picker: "启用划词",
            quick_translate: "快速翻译",
            quick_chat: "快速聊天",
            start_record: "快速录屏",
            quit: "退出 Lexora",
        }
    }
}

fn tray_english(app: &AppHandle) -> bool {
    app.try_state::<Arc<AppState>>()
        .map(|state| {
            state
                .settings
                .get()
                .app
                .language
                .trim()
                .to_ascii_lowercase()
                .starts_with("en")
        })
        .unwrap_or(false)
}

/// Creates the tray icon. Called once from the Tauri `setup` hook.
pub fn setup(app: &tauri::App) -> tauri::Result<()> {
    let menu = build_menu(app.handle())?;
    let icon = match app.default_window_icon() {
        Some(icon) => icon.clone(),
        None => generated_icon(),
    };

    let labels = labels_for(tray_english(app.handle()));
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip(labels.tooltip)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            handle_menu_event(app, event.id().0.as_str());
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::DoubleClick {
                button: MouseButton::Left,
                ..
            } = event
            {
                crate::windows::show_settings(tray.app_handle());
            }
        })
        .build(app)?;

    if let Some(state) = app.try_state::<Arc<AppState>>() {
        state.log.info("tray icon created");
    }
    Ok(())
}

/// Rebuilds the tray menu so checked/enabled state follows settings and engine.
pub fn refresh(app: &AppHandle) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };
    match build_menu(app) {
        Ok(menu) => {
            if let Err(error) = tray.set_menu(Some(menu)) {
                log_warn(app, &format!("tray menu refresh failed: {error}"));
            }
        }
        Err(error) => log_warn(app, &format!("tray menu build failed: {error}")),
    }
}

fn build_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let state = app.try_state::<Arc<AppState>>();
    let (picker_enabled, quick_enabled, chat_enabled) = match state.as_ref() {
        Some(state) => {
            let settings = state.settings.get();
            (settings.picker.enabled, settings.quick.enabled, settings.chat.enabled)
        }
        None => (true, false, false),
    };
    let labels = labels_for(tray_english(app));

    let show_settings = MenuItem::with_id(app, MENU_SHOW_SETTINGS, labels.show_settings, true, None::<&str>)?;
    let toggle_picker = CheckMenuItem::with_id(
        app,
        MENU_TOGGLE_PICKER,
        labels.toggle_picker,
        true,
        picker_enabled,
        None::<&str>,
    )?;
    let quick_translate = MenuItem::with_id(app, MENU_QUICK_TRANSLATE, labels.quick_translate, quick_enabled, None::<&str>)?;
    let quick_chat = MenuItem::with_id(app, MENU_QUICK_CHAT, labels.quick_chat, chat_enabled, None::<&str>)?;
    let start_record = MenuItem::with_id(app, MENU_START_RECORD, labels.start_record, true, None::<&str>)?;
    let separator_a = PredefinedMenuItem::separator(app)?;
    let separator_b = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, MENU_QUIT, labels.quit, true, None::<&str>)?;

    Menu::with_items(
        app,
        &[
            &show_settings,
            &toggle_picker,
            &separator_a,
            &quick_translate,
            &quick_chat,
            &start_record,
            &separator_b,
            &quit,
        ],
    )
}

fn handle_menu_event(app: &AppHandle, id: &str) {
    match id {
        MENU_SHOW_SETTINGS => crate::windows::show_settings(app),
        MENU_TOGGLE_PICKER => toggle_picker_enabled(app),
        MENU_QUICK_TRANSLATE => crate::quicktranslate::show(app),
        MENU_QUICK_CHAT => crate::chat::show(app),
        MENU_START_RECORD => open_recording_panel(app),
        MENU_QUIT => {
            if let Some(state) = app.try_state::<Arc<AppState>>() {
                state.log.info("quit requested from tray");
                state.set_quitting();
            }
            app.exit(0);
        }
        other => log_warn(app, &format!("unknown tray menu id: {other}")),
    }
}

fn toggle_picker_enabled(app: &AppHandle) {
    let Some(state) = app.try_state::<Arc<AppState>>() else {
        return;
    };
    let next = !state.settings.get().picker.enabled;
    match state
        .settings
        .update_json(json!({ "picker": { "enabled": next } }))
    {
        Ok(settings) => {
            state.selection.apply_settings(&settings);
            if !next {
                crate::windows::hide_picker(app);
            }
            refresh(app);
            crate::commands::broadcast_state(app, &state);
            let message = if next {
                "划词工具已启用"
            } else {
                "划词工具已禁用"
            };
            let _ = app.emit_to(
                crate::windows::SETTINGS_LABEL,
                "toast",
                json!({ "type": "info", "message": message }),
            );
            state
                .log
                .info(&format!("picker enabled toggled from tray: {next}"));
        }
        Err(error) => {
            state
                .log
                .error(&format!("tray toggle picker failed: {error}"));
        }
    }
}

fn open_recording_panel(app: &AppHandle) {
    let Some(state) = app.try_state::<Arc<AppState>>() else {
        return;
    };
    let result = crate::record::open_start_panel(app, state.inner());
    if result.get("ok").and_then(|value| value.as_bool()) != Some(true) {
        log_warn(
            app,
            &format!(
                "tray start recording rejected: {}",
                result.get("error").and_then(|value| value.as_str()).unwrap_or("unknown")
            ),
        );
    }
}

fn log_warn(app: &AppHandle, message: &str) {
    if let Some(state) = app.try_state::<Arc<AppState>>() {
        state.log.warn(message);
    }
}

/// Fallback tray icon when no window icon is configured (solid square).
fn generated_icon() -> tauri::image::Image<'static> {
    let size: u32 = 32;
    let mut rgba = vec![0u8; (size * size * 4) as usize];
    for y in 0..size {
        for x in 0..size {
            let index = ((y * size + x) * 4) as usize;
            let border = x < 2 || y < 2 || x >= size - 2 || y >= size - 2;
            let (r, g, b) = if border {
                (67, 56, 202)
            } else {
                (99, 102, 241)
            };
            rgba[index] = r;
            rgba[index + 1] = g;
            rgba[index + 2] = b;
            rgba[index + 3] = 255;
        }
    }
    tauri::image::Image::new_owned(rgba, size, size)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tray_labels_follow_language_and_omit_manual_local_model_start() {
        let zh = labels_for(false);
        let en = labels_for(true);
        assert_eq!(zh.show_settings, "显示设置");
        assert_eq!(zh.toggle_picker, "启用划词");
        assert_eq!(zh.quick_translate, "快速翻译");
        assert_eq!(zh.quick_chat, "快速聊天");
        assert_eq!(zh.start_record, "快速录屏");
        assert_eq!(zh.quit, "退出 Lexora");
        assert_eq!(en.show_settings, "Open settings");
        assert_eq!(en.quick_translate, "Quick translate");
        assert_eq!(en.quick_chat, "Quick chat");
        assert_eq!(en.start_record, "Start recording");
        for label in [zh.tooltip, zh.show_settings, zh.toggle_picker, zh.quick_translate, zh.quick_chat, zh.start_record, zh.quit, en.tooltip, en.show_settings, en.toggle_picker, en.quick_translate, en.quick_chat, en.start_record, en.quit] {
            assert!(!label.contains("本地模型") && !label.contains("local model"));
        }
    }
}
