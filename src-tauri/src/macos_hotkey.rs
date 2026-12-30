//! macOS global shortcut coordinator backed by `tauri-plugin-global-shortcut`.
//!
//! All six global hotkey slots (`picker`, `capture`, `quicktranslate`, `chat`,
//! `record`, `notes`) share a single plugin handler that dispatches pressed
//! events directly to the owning module.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use tauri::AppHandle;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut as NativeShortcut, ShortcutState};

use crate::engine::EngineError;
use crate::settings::{Shortcut, ShortcutKey};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum HotkeySlot {
    Picker,
    Capture,
    QuickTranslate,
    Chat,
    Record,
    Notes,
}

#[derive(Default)]
struct Registry {
    by_slot: HashMap<HotkeySlot, (Shortcut, NativeShortcut)>,
}

fn registry() -> &'static Mutex<Registry> {
    static REGISTRY: OnceLock<Mutex<Registry>> = OnceLock::new();
    REGISTRY.get_or_init(|| Mutex::new(Registry::default()))
}

fn lock() -> std::sync::MutexGuard<'static, Registry> {
    registry()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, native, event| {
            if event.state() != ShortcutState::Pressed {
                return;
            }
            let slot = {
                let guard = lock();
                guard
                    .by_slot
                    .iter()
                    .find(|(_, (_, registered))| registered == native)
                    .map(|(slot, _)| *slot)
            };
            let Some(slot) = slot else {
                return;
            };
            match slot {
                HotkeySlot::Picker => crate::selection::trigger_hotkey_capture(app),
                HotkeySlot::Capture => crate::capture::trigger_hotkey_capture(app),
                HotkeySlot::QuickTranslate => crate::quicktranslate::trigger_hotkey(app),
                HotkeySlot::Chat => crate::chat::trigger_hotkey(app),
                HotkeySlot::Record => crate::record::trigger_hotkey(app),
                HotkeySlot::Notes => crate::notes::trigger_hotkey(app),
            }
        })
        .build()
}

pub fn current_shortcut(slot: HotkeySlot) -> Option<Shortcut> {
    lock().by_slot.get(&slot).map(|(shortcut, _)| *shortcut)
}

pub fn register_slot(
    app: &AppHandle,
    slot: HotkeySlot,
    shortcut: Shortcut,
) -> Result<(), EngineError> {
    let native = to_native_shortcut(shortcut).ok_or_else(|| {
        EngineError::new("当前系统不支持该快捷键。", "请换一个组合键后重试。")
    })?;
    let previous = lock().by_slot.get(&slot).copied();
    if previous.map(|(s, _)| s) == Some(shortcut) {
        return Ok(());
    }
    let manager = app.global_shortcut();
    if let Some((_, old_native)) = previous {
        let _ = manager.unregister(old_native);
    }
    if let Err(error) = manager.register(native) {
        if let Some((_, old_native)) = previous {
            let _ = manager.register(old_native);
        }
        return Err(EngineError::new(
            "快捷键注册失败（可能已被其他程序占用）",
            format!("请换一个组合键后重试（{error}）。"),
        ));
    }
    lock().by_slot.insert(slot, (shortcut, native));
    Ok(())
}

pub fn unregister_slot(app: &AppHandle, slot: HotkeySlot) {
    let removed = lock().by_slot.remove(&slot);
    if let Some((_, old_native)) = removed {
        let _ = app.global_shortcut().unregister(old_native);
    }
}

pub fn unregister_all(app: &AppHandle) {
    let entries: Vec<NativeShortcut> = lock()
        .by_slot
        .drain()
        .map(|(_, (_, native))| native)
        .collect();
    let manager = app.global_shortcut();
    for native in entries {
        let _ = manager.unregister(native);
    }
}

fn to_native_shortcut(shortcut: Shortcut) -> Option<NativeShortcut> {
    let mut modifiers = Modifiers::empty();
    if shortcut.modifiers.win {
        modifiers |= Modifiers::SUPER;
    }
    if shortcut.modifiers.alt {
        modifiers |= Modifiers::ALT;
    }
    if shortcut.modifiers.ctrl {
        modifiers |= Modifiers::CONTROL;
    }
    if shortcut.modifiers.shift {
        modifiers |= Modifiers::SHIFT;
    }
    let code = to_code(shortcut.key)?;
    let mods = if modifiers.is_empty() {
        None
    } else {
        Some(modifiers)
    };
    Some(NativeShortcut::new(mods, code))
}

fn to_code(key: ShortcutKey) -> Option<Code> {
    match key {
        ShortcutKey::Letter(ch) => match ch.to_ascii_uppercase() {
            'A' => Some(Code::KeyA),
            'B' => Some(Code::KeyB),
            'C' => Some(Code::KeyC),
            'D' => Some(Code::KeyD),
            'E' => Some(Code::KeyE),
            'F' => Some(Code::KeyF),
            'G' => Some(Code::KeyG),
            'H' => Some(Code::KeyH),
            'I' => Some(Code::KeyI),
            'J' => Some(Code::KeyJ),
            'K' => Some(Code::KeyK),
            'L' => Some(Code::KeyL),
            'M' => Some(Code::KeyM),
            'N' => Some(Code::KeyN),
            'O' => Some(Code::KeyO),
            'P' => Some(Code::KeyP),
            'Q' => Some(Code::KeyQ),
            'R' => Some(Code::KeyR),
            'S' => Some(Code::KeyS),
            'T' => Some(Code::KeyT),
            'U' => Some(Code::KeyU),
            'V' => Some(Code::KeyV),
            'W' => Some(Code::KeyW),
            'X' => Some(Code::KeyX),
            'Y' => Some(Code::KeyY),
            'Z' => Some(Code::KeyZ),
            _ => None,
        },
        ShortcutKey::Digit(d) => match d {
            0 => Some(Code::Digit0),
            1 => Some(Code::Digit1),
            2 => Some(Code::Digit2),
            3 => Some(Code::Digit3),
            4 => Some(Code::Digit4),
            5 => Some(Code::Digit5),
            6 => Some(Code::Digit6),
            7 => Some(Code::Digit7),
            8 => Some(Code::Digit8),
            9 => Some(Code::Digit9),
            _ => None,
        },
        ShortcutKey::Function(n) => match n {
            1 => Some(Code::F1),
            2 => Some(Code::F2),
            3 => Some(Code::F3),
            4 => Some(Code::F4),
            5 => Some(Code::F5),
            6 => Some(Code::F6),
            7 => Some(Code::F7),
            8 => Some(Code::F8),
            9 => Some(Code::F9),
            10 => Some(Code::F10),
            11 => Some(Code::F11),
            12 => Some(Code::F12),
            13 => Some(Code::F13),
            14 => Some(Code::F14),
            15 => Some(Code::F15),
            16 => Some(Code::F16),
            17 => Some(Code::F17),
            18 => Some(Code::F18),
            19 => Some(Code::F19),
            20 => Some(Code::F20),
            21 => Some(Code::F21),
            22 => Some(Code::F22),
            23 => Some(Code::F23),
            24 => Some(Code::F24),
            _ => None,
        },
        ShortcutKey::Named(name) => match name {
            "PrintScreen" => Some(Code::PrintScreen),
            "Space" => Some(Code::Space),
            "Tab" => Some(Code::Tab),
            "Enter" => Some(Code::Enter),
            "Esc" => Some(Code::Escape),
            "Backspace" => Some(Code::Backspace),
            "Insert" => Some(Code::Insert),
            "Delete" => Some(Code::Delete),
            "Home" => Some(Code::Home),
            "End" => Some(Code::End),
            "PageUp" => Some(Code::PageUp),
            "PageDown" => Some(Code::PageDown),
            "Up" => Some(Code::ArrowUp),
            "Down" => Some(Code::ArrowDown),
            "Left" => Some(Code::ArrowLeft),
            "Right" => Some(Code::ArrowRight),
            _ => None,
        },
    }
}
