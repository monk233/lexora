//! Local notes service and quick-notes global shortcut.
//!
//! Notes live as plain Markdown/text files under `<data-dir>/notes`; every
//! subdirectory is a category folder. Files/folders created outside Lexora are
//! picked up on the next `notes_list`. Favorites/order live in a tiny sidecar
//! `.lexora-notes.json` inside the same directory (never in user note files).

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

use crate::engine::EngineError;
use crate::settings::{
    normalize_notes_shortcut, parse_shortcut, Settings, Shortcut,
    DEFAULT_NOTES_SHORTCUT,
};
use crate::state::AppState;

pub const NOTES_LABEL: &str = "notes";
pub const EVENT_SHOW: &str = "notes-show";
pub const EVENT_REFRESH: &str = "notes-refresh";
const NOTES_DIR: &str = "notes";
const META_FILE: &str = ".lexora-notes.json";
const NOTE_EXTS: [&str; 3] = ["md", "markdown", "txt"];
const DEFAULT_TITLE: &str = "未命名笔记";

#[derive(Debug, Clone)]
pub enum SetHotkeyOutcome {
    Applied { shortcut: String, warning: Option<String> },
    Failed { shortcut: String, error: String, hint: String },
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct NotesMeta {
    favorites: Vec<String>,
    note_order: Vec<String>,
    folder_order: Vec<String>,
    created: HashMap<String, u64>,
    styles: HashMap<String, NoteStyle>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct NoteStyle {
    pub font: String,
    pub small_font: bool,
    /// Body font-size preset: "sm" | "md" | "lg" | "xl". Empty in legacy
    /// records; normalize_style derives it from small_font.
    pub font_size: String,
    pub full_width: bool,
    pub toc: bool,
    /// True when the user changed appearance for this note individually;
    /// otherwise the default appearance from settings applies.
    pub custom_style: bool,
}

impl Default for NoteStyle {
    fn default() -> Self {
        Self { font: "default".to_string(), small_font: false, font_size: String::new(), full_width: false, toc: false, custom_style: false }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct NoteSummary {
    id: String,
    title: String,
    folder: String,
    favorite: bool,
    created_at: u64,
    updated_at: u64,
    excerpt: String,
    search_text: String,
    style: NoteStyle,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FolderSummary {
    path: String,
    name: String,
}

fn state_of(app: &AppHandle) -> Option<State<'_, Arc<AppState>>> {
    app.try_state::<Arc<AppState>>()
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn notes_root(data_dir: &Path) -> PathBuf {
    data_dir.join(NOTES_DIR)
}

fn ensure_root(root: &Path) -> Result<(), String> {
    fs::create_dir_all(root).map_err(|e| format!("无法创建笔记目录：{e}"))
}

fn load_meta(root: &Path) -> NotesMeta {
    let Ok(raw) = fs::read_to_string(root.join(META_FILE)) else {
        return NotesMeta::default();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

fn save_meta(root: &Path, meta: &NotesMeta) -> Result<(), String> {
    let text = serde_json::to_string_pretty(meta).map_err(|e| format!("无法保存笔记元数据：{e}"))?;
    fs::write(root.join(META_FILE), text).map_err(|e| format!("无法保存笔记元数据：{e}"))
}

/// Convert a forward-slash relative id to a safe path under `root`.
fn safe_join(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let trimmed = rel.trim().replace('\\', "/");
    if trimmed.is_empty() || trimmed.starts_with('/') || trimmed.contains(':') {
        return Err("无效的笔记路径".to_string());
    }
    let mut out = root.to_path_buf();
    for segment in trimmed.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." || segment.starts_with('.') {
            return Err("无效的笔记路径".to_string());
        }
        out.push(segment);
    }
    Ok(out)
}

fn rel_string(root: &Path, path: &Path) -> String {
    let rel = path.strip_prefix(root).unwrap_or(path);
    rel.components()
        .map(|part| part.as_os_str().to_string_lossy().to_string())
        .collect::<Vec<_>>()
        .join("/")
}

fn is_note_file(path: &Path) -> bool {
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    NOTE_EXTS.iter().any(|allowed| ext.eq_ignore_ascii_case(allowed))
}

fn valid_existing_note(root: &Path, id: &str) -> Result<PathBuf, String> {
    let path = safe_join(root, id)?;
    if !path.is_file() {
        return Err("笔记不存在或已被移动".to_string());
    }
    Ok(path)
}

fn valid_existing_folder(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let path = safe_join(root, rel)?;
    if !path.is_dir() {
        return Err("文件夹不存在".to_string());
    }
    Ok(path)
}

fn sanitize_title(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
                ' '
            } else {
                c
            }
        })
        .collect();
    let compact = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = compact.trim_matches(|c| c == '.' || c == ' ').trim();
    let title: String = trimmed.chars().take(80).collect();
    if title.is_empty() {
        DEFAULT_TITLE.to_string()
    } else {
        title
    }
}

fn title_from_path(path: &Path) -> String {
    path.file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(DEFAULT_TITLE)
        .to_string()
}

fn unique_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let mut candidate = dir.join(format!("{stem}.{ext}"));
    let mut n = 2u32;
    while candidate.exists() {
        candidate = dir.join(format!("{stem} {n}.{ext}"));
        n += 1;
    }
    candidate
}

fn collect_folders(root: &Path, dir: &Path, folders: &mut Vec<FolderSummary>) {
    let Ok(read) = fs::read_dir(dir) else {
        return;
    };
    for entry in read.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if !path.is_dir() || name.starts_with('.') {
            continue;
        }
        folders.push(FolderSummary {
            path: rel_string(root, &path),
            name,
        });
        collect_folders(root, &path, folders);
    }
}

fn collect_notes(root: &Path, dir: &Path, notes: &mut Vec<(String, PathBuf)>) {
    let Ok(read) = fs::read_dir(dir) else {
        return;
    };
    for entry in read.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        if path.is_dir() {
            collect_notes(root, &path, notes);
        } else if path.is_file() && is_note_file(&path) {
            notes.push((rel_string(root, &path), path));
        }
    }
}

fn plain_text(md: &str) -> String {
    md.lines()
        .map(|line| {
            line.trim_start_matches(|c: char| c == '#' || c == '>' || c == '-' || c == '*' || c == '+' || c == ' ')
                .replace(['`', '*', '_', '[', ']', '(', ')', '~'], " ")
        })
        .collect::<Vec<_>>()
        .join(" ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn system_ms(time: std::io::Result<SystemTime>) -> u64 {
    time.ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn modified_ms(path: &Path) -> u64 {
    path.metadata().map(|m| system_ms(m.modified())).unwrap_or(0)
}

fn created_ms(path: &Path, meta: &NotesMeta, id: &str) -> u64 {
    if let Some(value) = meta.created.get(id) {
        return *value;
    }
    path.metadata()
        .map(|m| {
            let created = system_ms(m.created());
            if created > 0 { created } else { system_ms(m.modified()) }
        })
        .unwrap_or(0)
}

fn note_style(meta: &NotesMeta, id: &str) -> NoteStyle {
    normalize_style(meta.styles.get(id).cloned().unwrap_or_default())
}

fn build_listing(root: &Path) -> Value {
    let meta = load_meta(root);
    let mut folders = Vec::new();
    collect_folders(root, root, &mut folders);
    let mut folder_paths: Vec<String> = folders.iter().map(|f| f.path.clone()).collect();
    folder_paths.sort_by_key(|path| {
        meta.folder_order
            .iter()
            .position(|p| p == path)
            .unwrap_or(usize::MAX)
    });
    folders.sort_by_key(|f| {
        folder_paths
            .iter()
            .position(|p| p == &f.path)
            .unwrap_or(usize::MAX)
    });

    let mut raw_notes = Vec::new();
    collect_notes(root, root, &mut raw_notes);
    let mut summaries: Vec<NoteSummary> = raw_notes
        .into_iter()
        .filter_map(|(id, path)| {
            let content = fs::read_to_string(&path).unwrap_or_default();
            let plain = plain_text(&content);
            let updated_at = modified_ms(&path);
            let created_at = created_ms(&path, &meta, &id);
            let folder = id.rsplit_once('/').map(|(f, _)| f.to_string()).unwrap_or_default();
            Some(NoteSummary {
                id: id.clone(),
                title: title_from_path(&path),
                folder,
                favorite: meta.favorites.iter().any(|f| f == &id),
                created_at,
                updated_at,
                excerpt: plain.chars().take(120).collect(),
                search_text: plain.chars().take(8000).collect(),
                style: note_style(&meta, &id),
            })
        })
        .collect();
    summaries.sort_by(|a, b| {
        let pos = |id: &str| meta.note_order.iter().position(|p| p == id).unwrap_or(usize::MAX);
        pos(&a.id)
            .cmp(&pos(&b.id))
            .then_with(|| b.updated_at.cmp(&a.updated_at))
            .then_with(|| a.title.cmp(&b.title))
    });
    json!({ "ok": true, "root": root.to_string_lossy(), "notes": summaries, "folders": folders })
}

fn root_from_state(state: &State<'_, Arc<AppState>>) -> Result<PathBuf, String> {
    let root = notes_root(&state.paths.data_dir);
    ensure_root(&root)?;
    Ok(root)
}

fn error_value(error: String) -> Value {
    json!({ "ok": false, "error": error })
}

#[tauri::command]
pub fn notes_list(state: State<'_, Arc<AppState>>) -> Value {
    let root = match root_from_state(&state) {
        Ok(root) => root,
        Err(error) => return error_value(error),
    };
    build_listing(&root)
}

#[tauri::command]
pub fn notes_read(id: String, state: State<'_, Arc<AppState>>) -> Value {
    let root = match root_from_state(&state) {
        Ok(root) => root,
        Err(error) => return error_value(error),
    };
    let path = match valid_existing_note(&root, &id) {
        Ok(path) => path,
        Err(error) => return error_value(error),
    };
    let content = match fs::read_to_string(&path) {
        Ok(content) => content,
        Err(error) => return error_value(format!("无法读取笔记：{error}")),
    };
    let folder = id.rsplit_once('/').map(|(f, _)| f.to_string()).unwrap_or_default();
    let meta = load_meta(&root);
    let favorite = meta.favorites.iter().any(|f| f == &id);
    let created_at = created_ms(&path, &meta, &id);
    let updated_at = modified_ms(&path);
    let style = note_style(&meta, &id);
    json!({ "ok": true, "note": { "id": id, "title": title_from_path(&path), "folder": folder, "favorite": favorite, "content": content, "createdAt": created_at, "updatedAt": updated_at, "style": style } })
}

#[tauri::command]
pub fn notes_create(folder: Option<String>, state: State<'_, Arc<AppState>>) -> Value {
    let root = match root_from_state(&state) {
        Ok(root) => root,
        Err(error) => return error_value(error),
    };
    let target_dir = match folder.as_deref().map(str::trim).filter(|f| !f.is_empty()) {
        Some(rel) => match valid_existing_folder(&root, rel) {
            Ok(dir) => dir,
            Err(error) => return error_value(error),
        },
        None => root.clone(),
    };
    let path = unique_path(&target_dir, DEFAULT_TITLE, "md");
    if let Err(error) = fs::write(&path, "") {
        return error_value(format!("无法新建笔记：{error}"));
    }
    let id = rel_string(&root, &path);
    let mut meta = load_meta(&root);
    meta.note_order.insert(0, id.clone());
    meta.created.insert(id.clone(), now_millis());
    meta.styles.insert(id.clone(), NoteStyle::default());
    let _ = save_meta(&root, &meta);
    let created_at = created_ms(&path, &meta, &id);
    json!({ "ok": true, "note": { "id": id, "title": title_from_path(&path), "folder": folder.unwrap_or_default(), "favorite": false, "content": "", "createdAt": created_at, "updatedAt": modified_ms(&path), "style": NoteStyle::default() }, "listing": build_listing(&root) })
}

#[tauri::command]
pub fn notes_save(id: String, content: String, state: State<'_, Arc<AppState>>) -> Value {
    let root = match root_from_state(&state) {
        Ok(root) => root,
        Err(error) => return error_value(error),
    };
    let path = match valid_existing_note(&root, &id) {
        Ok(path) => path,
        Err(error) => return error_value(error),
    };
    match fs::write(&path, content) {
        Ok(()) => json!({ "ok": true, "updatedAt": now_millis() }),
        Err(error) => error_value(format!("无法保存笔记：{error}")),
    }
}

fn replace_meta_key(meta: &mut NotesMeta, old: &str, new: &str) {
    for list in [&mut meta.favorites, &mut meta.note_order] {
        for item in list.iter_mut() {
            if item == old {
                *item = new.to_string();
            }
        }
    }
    if let Some(value) = meta.created.remove(old) {
        meta.created.insert(new.to_string(), value);
    }
    if let Some(value) = meta.styles.remove(old) {
        meta.styles.insert(new.to_string(), value);
    }
}

fn normalize_style(mut style: NoteStyle) -> NoteStyle {
    if !matches!(style.font.as_str(), "default" | "sans" | "serif" | "mono" | "kai") {
        style.font = "default".to_string();
    }
    if !matches!(style.font_size.as_str(), "sm" | "md" | "lg" | "xl") {
        style.font_size = if style.small_font { "sm" } else { "md" }.to_string();
    }
    style.small_font = style.font_size == "sm";
    style
}

#[tauri::command]
pub fn notes_rename(id: String, title: String, state: State<'_, Arc<AppState>>) -> Value {
    let root = match root_from_state(&state) {
        Ok(root) => root,
        Err(error) => return error_value(error),
    };
    let old_path = match valid_existing_note(&root, &id) {
        Ok(path) => path,
        Err(error) => return error_value(error),
    };
    let safe = sanitize_title(&title);
    let ext = old_path.extension().and_then(|e| e.to_str()).unwrap_or("md").to_string();
    let dir = old_path.parent().unwrap_or(&root);
    let mut new_path = dir.join(format!("{safe}.{ext}"));
    if new_path != old_path {
        if new_path.exists() {
            new_path = unique_path(dir, &safe, &ext);
        }
        if let Err(error) = fs::rename(&old_path, &new_path) {
            return error_value(format!("无法重命名笔记：{error}"));
        }
    }
    let new_id = rel_string(&root, &new_path);
    let mut meta = load_meta(&root);
    replace_meta_key(&mut meta, &id, &new_id);
    let _ = save_meta(&root, &meta);
    json!({ "ok": true, "id": new_id, "title": title_from_path(&new_path), "listing": build_listing(&root) })
}

#[tauri::command]
pub fn notes_delete(id: String, state: State<'_, Arc<AppState>>) -> Value {
    let root = match root_from_state(&state) {
        Ok(root) => root,
        Err(error) => return error_value(error),
    };
    let path = match valid_existing_note(&root, &id) {
        Ok(path) => path,
        Err(error) => return error_value(error),
    };
    if let Err(error) = fs::remove_file(&path) {
        return error_value(format!("无法删除笔记：{error}"));
    }
    let mut meta = load_meta(&root);
    meta.favorites.retain(|item| item != &id);
    meta.note_order.retain(|item| item != &id);
    meta.created.remove(&id);
    meta.styles.remove(&id);
    let _ = save_meta(&root, &meta);
    json!({ "ok": true, "listing": build_listing(&root) })
}

#[tauri::command]
pub fn notes_set_favorite(id: String, favorite: bool, state: State<'_, Arc<AppState>>) -> Value {
    let root = match root_from_state(&state) {
        Ok(root) => root,
        Err(error) => return error_value(error),
    };
    if let Err(error) = valid_existing_note(&root, &id) {
        return error_value(error);
    }
    let mut meta = load_meta(&root);
    meta.favorites.retain(|item| item != &id);
    if favorite {
        meta.favorites.push(id);
    }
    if let Err(error) = save_meta(&root, &meta) {
        return error_value(error);
    }
    json!({ "ok": true, "listing": build_listing(&root) })
}

#[tauri::command]
pub fn notes_set_style(
    id: String,
    style: NoteStyle,
    state: State<'_, Arc<AppState>>,
) -> Value {
    let root = match root_from_state(&state) {
        Ok(root) => root,
        Err(error) => return error_value(error),
    };
    if let Err(error) = valid_existing_note(&root, &id) {
        return error_value(error);
    }
    let mut meta = load_meta(&root);
    let mut style = normalize_style(style);
    style.custom_style = true;
    meta.styles.insert(id, style);
    if let Err(error) = save_meta(&root, &meta) {
        return error_value(error);
    }
    json!({ "ok": true, "listing": build_listing(&root) })
}

#[tauri::command]
pub fn notes_create_folder(name: String, state: State<'_, Arc<AppState>>) -> Value {
    let root = match root_from_state(&state) {
        Ok(root) => root,
        Err(error) => return error_value(error),
    };
    let safe = sanitize_title(&name);
    let path = root.join(&safe);
    if path.exists() {
        return error_value("同名文件夹已存在".to_string());
    }
    if let Err(error) = fs::create_dir(&path) {
        return error_value(format!("无法创建文件夹：{error}"));
    }
    let rel = rel_string(&root, &path);
    let mut meta = load_meta(&root);
    meta.folder_order.push(rel.clone());
    let _ = save_meta(&root, &meta);
    json!({ "ok": true, "folder": rel, "listing": build_listing(&root) })
}

#[tauri::command]
pub fn notes_delete_folder(path: String, state: State<'_, Arc<AppState>>) -> Value {
    let root = match root_from_state(&state) {
        Ok(root) => root,
        Err(error) => return error_value(error),
    };
    let dir = match valid_existing_folder(&root, &path) {
        Ok(dir) => dir,
        Err(error) => return error_value(error),
    };
    let has_children = fs::read_dir(&dir)
        .map(|mut it| it.next().is_some())
        .unwrap_or(true);
    if has_children {
        return error_value("请先移出或删除文件夹内的笔记".to_string());
    }
    if let Err(error) = fs::remove_dir(&dir) {
        return error_value(format!("无法删除文件夹：{error}"));
    }
    let mut meta = load_meta(&root);
    meta.folder_order.retain(|item| item != &path);
    let _ = save_meta(&root, &meta);
    json!({ "ok": true, "listing": build_listing(&root) })
}

#[tauri::command]
pub fn notes_move(id: String, folder: Option<String>, state: State<'_, Arc<AppState>>) -> Value {
    let root = match root_from_state(&state) {
        Ok(root) => root,
        Err(error) => return error_value(error),
    };
    let old_path = match valid_existing_note(&root, &id) {
        Ok(path) => path,
        Err(error) => return error_value(error),
    };
    let target_dir = match folder.as_deref().map(str::trim).filter(|f| !f.is_empty()) {
        Some(rel) => match valid_existing_folder(&root, rel) {
            Ok(dir) => dir,
            Err(error) => return error_value(error),
        },
        None => root.clone(),
    };
    let file_name = old_path.file_name().and_then(|n| n.to_str()).unwrap_or("未命名笔记.md");
    let mut new_path = target_dir.join(file_name);
    if new_path != old_path && new_path.exists() {
        let stem = old_path.file_stem().and_then(|s| s.to_str()).unwrap_or(DEFAULT_TITLE);
        let ext = old_path.extension().and_then(|s| s.to_str()).unwrap_or("md");
        new_path = unique_path(&target_dir, stem, ext);
    }
    if new_path != old_path {
        if let Err(error) = fs::rename(&old_path, &new_path) {
            return error_value(format!("无法移动笔记：{error}"));
        }
    }
    let new_id = rel_string(&root, &new_path);
    let mut meta = load_meta(&root);
    replace_meta_key(&mut meta, &id, &new_id);
    let _ = save_meta(&root, &meta);
    json!({ "ok": true, "id": new_id, "folder": folder.unwrap_or_default(), "listing": build_listing(&root) })
}

#[tauri::command]
pub fn notes_reorder(
    notes: Vec<String>,
    folders: Vec<String>,
    state: State<'_, Arc<AppState>>,
) -> Value {
    let root = match root_from_state(&state) {
        Ok(root) => root,
        Err(error) => return error_value(error),
    };
    let mut raw_notes = Vec::new();
    collect_notes(&root, &root, &mut raw_notes);
    let existing_notes: Vec<String> = raw_notes.into_iter().map(|(id, _)| id).collect();
    let mut raw_folders = Vec::new();
    collect_folders(&root, &root, &mut raw_folders);
    let existing_folders: Vec<String> = raw_folders.into_iter().map(|f| f.path).collect();
    let mut meta = load_meta(&root);
    let mut next_notes: Vec<String> = notes.into_iter().filter(|id| existing_notes.contains(id)).collect();
    next_notes.dedup();
    for id in existing_notes {
        if !next_notes.contains(&id) {
            next_notes.push(id);
        }
    }
    let mut next_folders: Vec<String> = folders
        .into_iter()
        .filter(|path| existing_folders.contains(path))
        .collect();
    next_folders.dedup();
    for path in existing_folders {
        if !next_folders.contains(&path) {
            next_folders.push(path);
        }
    }
    meta.note_order = next_notes;
    meta.folder_order = next_folders;
    if let Err(error) = save_meta(&root, &meta) {
        return error_value(error);
    }
    json!({ "ok": true, "listing": build_listing(&root) })
}

/// Shows (and focuses) the notes panel. The window is hidden on close so its
/// editor state/sidebar layout survives until the next Alt+R.
/// Disable WebView2's built-in context menu for the notes window. The editor
/// renders its own React/Radix context menu; this also guarantees that
/// right-clicking any blank/title/sidebar area can never show the native menu.
#[cfg(windows)]
fn disable_window_native_context_menu(window: &tauri::WebviewWindow) {
    let _ = window.with_webview(|webview| unsafe {
        if let Ok(core) = webview.controller().CoreWebView2() {
            if let Ok(settings) = core.Settings() {
                let _ = settings.SetAreDefaultContextMenusEnabled(false);
            }
        }
    });
}

#[cfg(not(windows))]
fn disable_window_native_context_menu(_window: &tauri::WebviewWindow) {}

pub fn disable_native_context_menu(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(NOTES_LABEL) {
        disable_window_native_context_menu(&window);
    }
}

pub fn show(app: &AppHandle) {
    let window = match app.get_webview_window(NOTES_LABEL) {
        Some(window) => window,
        None => {
            if let Some(state) = state_of(app) {
                state
                    .log
                    .warn("notes window missing (possibly crashed/destroyed); recreating");
            }
            match recreate_notes_window(app) {
                Some(window) => window,
                None => return,
            }
        }
    };
    disable_window_native_context_menu(&window);
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    if let Some(state) = state_of(app) {
        state.log.info("notes window shown");
    }
    let _ = app.emit_to(NOTES_LABEL, EVENT_SHOW, json!({}));
    let _ = app.emit_to(NOTES_LABEL, EVENT_REFRESH, json!({}));
}

/// Rebuilds the notes window if WebView2 destroyed it after a renderer crash.
/// Keeping the same label preserves the capability grants and event target.
fn recreate_notes_window(app: &AppHandle) -> Option<tauri::WebviewWindow> {
    let built = WebviewWindowBuilder::new(
        app,
        NOTES_LABEL,
        WebviewUrl::App("notes.html".into()),
    )
    .title("Lexora 快捷笔记")
    .inner_size(1060.0, 720.0)
    .min_inner_size(760.0, 520.0)
    .resizable(true)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .visible(false)
    .background_color(tauri::window::Color(0, 0, 0, 0))
    .build();
    match built {
        Ok(window) => {
            let _ = window.center();
            if let Some(state) = state_of(app) {
                state.log.info("notes window recreated");
            }
            Some(window)
        }
        Err(error) => {
            if let Some(state) = state_of(app) {
                state
                    .log
                    .error(&format!("failed to recreate notes window: {error}"));
            }
            None
        }
    }
}

pub fn hide(app: &AppHandle) -> bool {
    let Some(window) = app.get_webview_window(NOTES_LABEL) else {
        return false;
    };
    let visible = window.is_visible().unwrap_or(false);
    if visible {
        let _ = window.hide();
    }
    visible
}

pub fn toggle(app: &AppHandle) {
    if app
        .get_webview_window(NOTES_LABEL)
        .map(|w| w.is_visible().unwrap_or(false))
        .unwrap_or(false)
    {
        let _ = hide(app);
    } else {
        show(app);
    }
}

pub fn handle_destroyed(app: &AppHandle) {
    *lock(&CURRENT_HOTKEY) = None;
    if let Some(state) = state_of(app) {
        state.log.warn("notes window destroyed (renderer crash or shutdown)");
    }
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

const HOTKEY_ID: i32 = 0x4E54; // 'NT'
const HOTKEY_RELOAD_MESSAGE: u32 = 0x8003;
static HOTKEY_THREAD_ID: AtomicU32 = AtomicU32::new(0);
static CURRENT_HOTKEY: Mutex<Option<Shortcut>> = Mutex::new(None);
static PENDING_HOTKEY: Mutex<Option<HotkeyRequest>> = Mutex::new(None);

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

fn default_notes_shortcut() -> Shortcut {
    parse_shortcut(DEFAULT_NOTES_SHORTCUT).expect("the default notes shortcut must parse")
}

fn registered_shortcut() -> Option<Shortcut> {
    *lock(&CURRENT_HOTKEY)
}

fn persist_hotkey(app: &AppHandle, shortcut: &str) -> SetHotkeyOutcome {
    let Some(state) = state_of(app) else {
        return SetHotkeyOutcome::Applied { shortcut: shortcut.to_string(), warning: None };
    };
    match state.settings.update_json(json!({ "notes": { "hotkey": shortcut } })) {
        Ok(updated) => {
            if let Some(state) = state_of(app) {
                state.log.info(&format!("notes hotkey updated to {}", updated.notes.hotkey));
                crate::commands::broadcast_state(app, &state);
            }
            SetHotkeyOutcome::Applied { shortcut: updated.notes.hotkey, warning: None }
        }
        Err(error) => SetHotkeyOutcome::Applied {
            shortcut: shortcut.to_string(),
            warning: Some(format!("快捷键已生效但保存失败：{error}")),
        },
    }
}

#[cfg(windows)]
pub fn set_hotkey(app: &AppHandle, raw: &str) -> SetHotkeyOutcome {
    let hotkey_enabled = state_of(app)
        .map(|state| state.settings.get().notes.hotkey_enabled)
        .unwrap_or(true);
    let normalized = normalize_notes_shortcut(raw);
    let requested = parse_shortcut(&normalized).unwrap_or_else(default_notes_shortcut);
    if !hotkey_enabled {
        return persist_hotkey(app, &normalized);
    }
    let current = registered_shortcut();
    if current == Some(requested) {
        return persist_hotkey(app, &normalized);
    }
    if let Err(error) = request_command(HotkeyCommand::Register(requested)) {
        return SetHotkeyOutcome::Failed {
            shortcut: current.map(|s| s.label()).unwrap_or(normalized),
            error: error.message,
            hint: error.hint,
        };
    }
    persist_hotkey(app, &normalized)
}

#[cfg(windows)]
pub fn sync_hotkey(app: &AppHandle, settings: &Settings) {
    let desired = if settings.notes.hotkey_enabled {
        Some(parse_shortcut(&settings.notes.hotkey).unwrap_or_else(default_notes_shortcut))
    } else {
        None
    };
    if registered_shortcut() == desired {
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
                state.log.info(&format!("notes hotkey synchronized: {description}"));
            }
        }
        Err(error) => {
            if let Some(state) = state_of(app) {
                state.log.warn(&format!("notes hotkey sync failed: {} / {}", error.message, error.hint));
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
        return Err(EngineError::new("快捷笔记快捷键服务尚未就绪。", "请重启程序后重试。"));
    }
    let (sender, receiver) = mpsc::channel();
    *lock(&PENDING_HOTKEY) = Some(HotkeyRequest { command, reply: sender });
    let posted = unsafe { PostThreadMessageW(thread_id, HOTKEY_RELOAD_MESSAGE, WPARAM(0), LPARAM(0)) };
    if posted.is_err() {
        *lock(&PENDING_HOTKEY) = None;
        return Err(EngineError::new("无法通知快捷笔记快捷键服务。", "请重试；若仍失败请重启程序。"));
    }
    match receiver.recv_timeout(std::time::Duration::from_millis(1_500)) {
        Ok(Ok(())) => Ok(()),
        Ok(Err(error)) => Err(error),
        Err(_) => {
            *lock(&PENDING_HOTKEY) = None;
            Err(EngineError::new("快捷键更新超时。", "请重试；若仍失败请重启程序。"))
        }
    }
}

fn swap_hotkey<U, R>(unregister: U, previous: Option<Shortcut>, new: Shortcut, mut register: R) -> Result<(), EngineError>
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

#[cfg(windows)]
pub fn start_hotkey_listener(app: AppHandle) {
    let thread_app = app.clone();
    let spawned = std::thread::Builder::new()
        .name("lexora-notes-hotkey".to_string())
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
                unsafe { RegisterHotKey(None, HOTKEY_ID, HOT_KEY_MODIFIERS(modifiers), virtual_key) }
            }
            let thread_id = unsafe { GetCurrentThreadId() };
            let mut queue_message = MSG::default();
            unsafe { let _ = PeekMessageW(&mut queue_message, None, 0, 0, PM_NOREMOVE); }
            let notes = thread_app
                .try_state::<Arc<AppState>>()
                .map(|state| state.settings.get().notes);
            let initial = match notes {
                Some(notes) if notes.hotkey_enabled => {
                    Some(parse_shortcut(&notes.hotkey).unwrap_or_else(default_notes_shortcut))
                }
                Some(_) => None,
                None => Some(default_notes_shortcut()),
            };
            match initial {
                Some(shortcut) => match register(shortcut) {
                    Ok(()) => {
                        *lock(&CURRENT_HOTKEY) = Some(shortcut);
                        if let Some(state) = state_of(&thread_app) {
                            state.log.info(&format!("notes hotkey registered: {}", shortcut.label()));
                        }
                    }
                    Err(error) => {
                        *lock(&CURRENT_HOTKEY) = None;
                        if let Some(state) = state_of(&thread_app) {
                            state.log.warn(&format!("notes hotkey {} registration failed: {error:?}", shortcut.label()));
                        }
                    }
                },
                None => {
                    if let Some(state) = state_of(&thread_app) {
                        state.log.info("notes hotkey not registered: disabled");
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
                    let Some(request) = lock(&PENDING_HOTKEY).take() else { continue; };
                    match request.command {
                        HotkeyCommand::Register(shortcut) => {
                            let previous = registered_shortcut();
                            let outcome = swap_hotkey(
                                || unsafe { let _ = UnregisterHotKey(None, HOTKEY_ID); },
                                previous,
                                shortcut,
                                |shortcut| register(shortcut).is_ok(),
                            );
                            match outcome {
                                Ok(()) => {
                                    *lock(&CURRENT_HOTKEY) = Some(shortcut);
                                    if let Some(state) = state_of(&thread_app) {
                                        state.log.info(&format!("notes hotkey registered: {}", shortcut.label()));
                                    }
                                    let _ = request.reply.send(Ok(()));
                                }
                                Err(error) => {
                                    if let Some(state) = state_of(&thread_app) {
                                        state.log.warn(&format!("notes hotkey {} rejected: {}", shortcut.label(), error.message));
                                    }
                                    let _ = request.reply.send(Err(error));
                                }
                            }
                        }
                        HotkeyCommand::Unregister => {
                            unsafe { let _ = UnregisterHotKey(None, HOTKEY_ID); }
                            *lock(&CURRENT_HOTKEY) = None;
                            let _ = request.reply.send(Ok(()));
                        }
                    }
                    continue;
                }
                if message.message != WM_HOTKEY || message.wParam.0 as i32 != HOTKEY_ID {
                    continue;
                }
                let app = thread_app.clone();
                tauri::async_runtime::spawn(async move { toggle(&app); });
            }
        });
    if let Err(error) = spawned {
        if let Some(state) = state_of(&app) {
            state.log.warn(&format!("could not start notes hotkey thread: {error}"));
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
    let hotkey_enabled = state_of(app)
        .map(|state| state.settings.get().notes.hotkey_enabled)
        .unwrap_or(true);
    let normalized = normalize_notes_shortcut(raw);
    let requested = parse_shortcut(&normalized).unwrap_or_else(default_notes_shortcut);
    if !hotkey_enabled {
        return persist_hotkey(app, &normalized);
    }
    if let Err(error) =
        crate::macos_hotkey::register_slot(app, crate::macos_hotkey::HotkeySlot::Notes, requested)
    {
        let fallback = crate::macos_hotkey::current_shortcut(crate::macos_hotkey::HotkeySlot::Notes)
            .map(|s| s.label())
            .unwrap_or(normalized);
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
    if settings.notes.hotkey_enabled {
        let shortcut = parse_shortcut(&settings.notes.hotkey).unwrap_or_else(default_notes_shortcut);
        if let Err(error) =
            crate::macos_hotkey::register_slot(app, crate::macos_hotkey::HotkeySlot::Notes, shortcut)
        {
            if let Some(state) = state_of(app) {
                state.log.warn(&format!(
                    "notes hotkey sync failed: {} / {}",
                    error.message, error.hint
                ));
            }
        }
    } else {
        crate::macos_hotkey::unregister_slot(app, crate::macos_hotkey::HotkeySlot::Notes);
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
    persist_hotkey(app, &normalize_notes_shortcut(raw))
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn sync_hotkey(_app: &AppHandle, _settings: &Settings) {}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn start_hotkey_listener(_app: &AppHandle) {}

fn clipboard_mime_extension(mime: &str) -> &'static str {
    match mime {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/bmp" => "bmp",
        "video/mp4" => "mp4",
        "video/webm" => "webm",
        "video/quicktime" => "mov",
        "audio/mpeg" | "audio/mp3" => "mp3",
        "audio/wav" | "audio/x-wav" => "wav",
        "audio/ogg" => "ogg",
        "audio/mp4" => "m4a",
        "application/pdf" => "pdf",
        "application/zip" => "zip",
        "text/plain" => "txt",
        _ => "bin",
    }
}

fn sanitize_clipboard_filename(raw: &str, mime: &str) -> String {
    let base = raw
        .rsplit(|c| c == '/' || c == '\\')
        .next()
        .unwrap_or("")
        .trim();
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
                '_'
            } else {
                c
            }
        })
        .collect();
    let fallback = format!("clipboard.{}", clipboard_mime_extension(mime));
    let mut name = if cleaned.is_empty() {
        fallback
    } else {
        cleaned
    };
    if name.len() > 180 {
        name.truncate(180);
    }
    if !name.contains('.') {
        name.push('.');
        name.push_str(clipboard_mime_extension(mime));
    }
    name
}

fn decode_media_data_url(url: &str) -> Result<(Vec<u8>, String), String> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    let rest = url
        .strip_prefix("data:")
        .ok_or_else(|| "不支持的媒体地址".to_string())?;
    let (meta, payload) = rest
        .split_once(',')
        .ok_or_else(|| "无效的媒体地址".to_string())?;
    let mime = meta.split(';').next().unwrap_or("").to_ascii_lowercase();
    if !meta.to_ascii_lowercase().contains(";base64") {
        return Err("不支持的媒体编码".to_string());
    }
    let bytes = STANDARD
        .decode(payload.trim())
        .map_err(|error| format!("媒体解码失败: {error}"))?;
    Ok((bytes, mime))
}

async fn download_media_url(url: &str) -> Result<(Vec<u8>, String), String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|error| format!("无法创建下载客户端: {error}"))?;
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|error| format!("媒体下载失败: {error}"))?;
    if !response.status().is_success() {
        return Err(format!("媒体下载失败: HTTP {}", response.status()));
    }
    let mime = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let bytes = response
        .bytes()
        .await
        .map_err(|error| format!("读取媒体内容失败: {error}"))?
        .to_vec();
    Ok((bytes, mime))
}

/// Copy a notes media/file node to the real OS clipboard: CF_HDROP file list
/// (for Explorer and app paste), UTF-16 filename/URL text and PNG image data
/// when the source is an image. Uploaded files are stored as data URLs in
/// notes, so decode to a temporary file first; http(s) URLs are downloaded.
#[tauri::command]
pub async fn notes_copy_media_to_clipboard(
    name: Option<String>,
    url: String,
    text: Option<String>,
) -> Result<(), String> {
    let (bytes, mime) = if url.starts_with("data:") {
        decode_media_data_url(&url)?
    } else if url.starts_with("http://") || url.starts_with("https://") {
        download_media_url(&url).await?
    } else if let Some(path) = url.strip_prefix("file://") {
        let path = path.replace("%20", " ");
        let path = if path.starts_with('/') && path.len() > 2 && path.as_bytes()[2] == b':' {
            path[1..].to_string()
        } else {
            path
        };
        let bytes = fs::read(&path).map_err(|error| format!("读取文件失败: {error}"))?;
        (bytes, String::new())
    } else {
        return Err("不支持的媒体地址".to_string());
    };
    if bytes.is_empty() {
        return Err("媒体内容为空".to_string());
    }
    let fallback_name = if url.starts_with("http://") || url.starts_with("https://") {
        url.split('?').next().unwrap_or(&url).rsplit('/').next().unwrap_or("")
    } else {
        ""
    };
    let raw_name = name
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or(fallback_name);
    let filename = sanitize_clipboard_filename(raw_name, &mime);
    let display_text = text
        .filter(|value| !value.trim().is_empty())
        .or_else(|| name.clone())
        .unwrap_or_else(|| filename.clone());
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    let dir = std::env::temp_dir()
        .join("lexora-clipboard")
        .join(format!("{}-{stamp}", std::process::id()));
    fs::create_dir_all(&dir).map_err(|error| format!("无法创建剪贴板临时目录: {error}"))?;
    let path = dir.join(&filename);
    fs::write(&path, &bytes).map_err(|error| format!("无法写入剪贴板文件: {error}"))?;

    let (png, dib) = if mime.starts_with("image/") {
        if let Ok(decoded) = image::load_from_memory(&bytes) {
            let mut output = Vec::new();
            let mut cursor = std::io::Cursor::new(&mut output);
            let png = decoded
                .write_to(&mut cursor, image::ImageFormat::Png)
                .ok()
                .map(|_| output);
            let rgba = decoded.to_rgba8();
            let width = rgba.width();
            let height = rgba.height();
            let image_size = width as usize * height as usize * 4;
            let mut dib = Vec::with_capacity(40 + image_size);
            dib.extend_from_slice(&40u32.to_le_bytes());
            dib.extend_from_slice(&(width as i32).to_le_bytes());
            dib.extend_from_slice(&(height as i32).to_le_bytes());
            dib.extend_from_slice(&1u16.to_le_bytes());
            dib.extend_from_slice(&32u16.to_le_bytes());
            dib.extend_from_slice(&0u32.to_le_bytes());
            dib.extend_from_slice(&(image_size as u32).to_le_bytes());
            dib.extend_from_slice(&0i32.to_le_bytes());
            dib.extend_from_slice(&0i32.to_le_bytes());
            dib.extend_from_slice(&0u32.to_le_bytes());
            dib.extend_from_slice(&0u32.to_le_bytes());
            for row in rgba.rows().rev() {
                for pixel in row {
                    let [r, g, b, a] = pixel.0;
                    dib.extend_from_slice(&[b, g, r, a]);
                }
            }
            (png, Some(dib))
        } else {
            (None, None)
        }
    } else {
        (None, None)
    };
    if crate::win32::write_clipboard_files(
        std::slice::from_ref(&path),
        &display_text,
        png.as_deref(),
        dib.as_deref(),
    ) {
        Ok(())
    } else {
        Err("无法写入系统剪贴板".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("lexora-notes-{name}-{}", now_millis()));
        fs::create_dir_all(&root).unwrap();
        root
    }

    #[test]
    fn listing_discovers_external_folders_and_notes_and_meta_roundtrips() {
        let root = temp_root("list");
        fs::create_dir_all(root.join("工作")).unwrap();
        fs::write(root.join("root.md"), "# 根笔记\n正文").unwrap();
        fs::write(root.join("工作/会议.txt"), "会议记录").unwrap();
        let meta = NotesMeta { favorites: vec!["工作/会议.txt".into()], note_order: vec!["工作/会议.txt".into(), "root.md".into()], folder_order: vec!["工作".into()], ..Default::default() };
        save_meta(&root, &meta).unwrap();
        let listing = build_listing(&root);
        let notes = listing["notes"].as_array().unwrap();
        assert_eq!(notes.len(), 2);
        assert_eq!(notes[0]["title"], "会议");
        assert_eq!(notes[0]["favorite"], true);
        assert_eq!(notes[0]["folder"], "工作");
        assert_eq!(listing["folders"][0]["path"], "工作");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn safe_join_rejects_escape_and_sanitize_strips_separators() {
        let root = Path::new("root");
        assert!(safe_join(root, "../secret.md").is_err());
        assert!(safe_join(root, "a/../../secret.md").is_err());
        assert_eq!(sanitize_title("  a/b:c*  "), "a b c");
        assert_eq!(safe_join(root, "工作/会议.md").unwrap(), root.join("工作").join("会议.md"));
    }
}
