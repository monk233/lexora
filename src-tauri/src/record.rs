//! Screen recording backend (Windows).
//!
//! Video is encoded by an external FFmpeg process (the user's PATH, the
//! `LEXORA_FFMPEG` environment variable or `record.ffmpegPath`); Lexora does
//! not bundle a GPL FFmpeg binary. Audio is captured through cpal 0.18's WASAPI
//! backend (output loopback for system sound, input device for a microphone)
//! and written to a 48 kHz stereo s16 WAV, then muxed to AAC by FFmpeg. Mouse
//! telemetry drives an optional post-recording zoompan auto-focus pass.
//!
//! Runtime ownership: a single `RecordService` slot guards start/stop
//! single-flight, countdown cancellation, the preview state, the last session
//! and the pending region-selection context. Background work is one pipeline
//! task per recording; every spawned FFmpeg process is registered in a Windows
//! Job Object with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`, so a crashed Lexora
//! cannot leave an orphan FFmpeg encoder behind. Temporary files live in
//! `<outputDir>/.lexora-tmp-<sessionId>/` and are removed on success, error,
//! reset and normal exit. Completed files are never deleted by cleanup.

use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::Write;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex, OnceLock};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use crate::logger::Logger;
use crate::record_audio::AudioRecorder;
use crate::settings::{
    normalize_record_shortcut, parse_shortcut, RecordSettings, Settings, Shortcut,
    DEFAULT_RECORD_SHORTCUT,
};
use crate::state::{lock, AppState};

pub const RECORD_BAR_LABEL: &str = "record-bar";
pub const RECORD_FRAME_LABEL: &str = "record-frame";
pub const RECORD_PREVIEW_LABEL: &str = "record-preview";
pub const RECORD_SELECT_LABEL: &str = "record-select";
pub const RECORD_START_LABEL: &str = "record-start";
/// Runtime state is pushed to the settings page, the floating bar and the
/// preview window. The preview also receives `record-session-ready`.
pub const EVENT_RECORD_STATE: &str = "record-state";
pub const EVENT_RECORD_SESSION_READY: &str = "record-session-ready";
pub const EVENT_RECORD_REGION_SELECTED: &str = "record-region-selected";
pub const EVENT_RECORD_START_OPEN: &str = "record-start-open";

/// `CREATE_NO_WINDOW` for every console child (FFmpeg invocation).
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// `GetMessageW` returns 0 for `WM_QUIT`; the hotkey thread exits and
/// unregisters its shortcut.
const HOTKEY_RELOAD_MESSAGE: u32 = 0x8003;
const RECORD_HOTKEY_ID: i32 = 0x5252; // 'RR'
static HOTKEY_THREAD_ID: AtomicU32 = AtomicU32::new(0);
static CURRENT_HOTKEY: Mutex<Option<Shortcut>> = Mutex::new(None);
static PENDING_HOTKEY: Mutex<Option<HotkeyRequest>> = Mutex::new(None);

static SESSION_COUNTER: AtomicU64 = AtomicU64::new(0);
static KILL_JOB: OnceLock<usize> = OnceLock::new();
static RECORD_FRAME_GENERATION: AtomicU64 = AtomicU64::new(0);
static RECORD_BAR_GENERATION: AtomicU64 = AtomicU64::new(0);
static FFMPEG_INSTALLING: AtomicBool = AtomicBool::new(false);
static H264_ENCODER_CACHE: OnceLock<Mutex<Option<(String, H264RawEncoder)>>> = OnceLock::new();
static FOCUS_ENCODER_CACHE: OnceLock<Mutex<Option<(String, H264RawEncoder)>>> = OnceLock::new();

const MIN_REGION_SIDE: f64 = 64.0;
const MAX_KEYFRAMES: usize = 300;
const KEYFRAME_INTERVAL_MS: u64 = 200;
/// Floating start capsule geometry, expressed in logical pixels on the primary
/// monitor. The backend positions/sizes it in physical pixels using xcap's
/// primary-monitor scale factor.
const START_PANEL_LOGICAL_WIDTH: f64 = 660.0;
const START_PANEL_MIN_LOGICAL_WIDTH: f64 = 240.0;
const START_PANEL_COLLAPSED_HEIGHT: f64 = 72.0;
const START_PANEL_MIN_HEIGHT: f64 = 72.0;
const START_PANEL_MAX_HEIGHT: f64 = 540.0;
const START_PANEL_BOTTOM_MARGIN_LOGICAL: f64 = 44.0;
const START_PANEL_ANIMATION_MS: u64 = 220;
/// Incremented by every new capsule layout target so older animation threads
/// stop at their next frame instead of fighting the latest target.
static START_PANEL_ANIMATION_GENERATION: AtomicU64 = AtomicU64::new(0);
/// Last requested physical rectangle. Identical follow-up requests (React
/// effect re-runs, ResizeObserver echoes) must not restart a running easing
/// curve from its midpoint, which used to show as a visible stutter.
static START_PANEL_ANIMATION_TARGET: OnceLock<Mutex<Option<StartPanelGeometry>>> = OnceLock::new();

// ---------------------------------------------------------------------------
// IPC payloads
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecordRuntimeState {
    /// idle | countdown | recording | processing | finished | error
    pub status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    pub elapsed_ms: u64,
    /// Processing progress 0..=100 while the preview is rendering the clip.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub progress: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remaining_ms: Option<u64>,
    #[serde(default)]
    pub source_label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_path: Option<String>,
}

impl RecordRuntimeState {
    pub fn idle() -> Self {
        Self {
            status: "idle".to_string(),
            session_id: None,
            elapsed_ms: 0,
            progress: None,
            remaining_ms: None,
            source_label: String::new(),
            error: None,
            hint: None,
            output_path: None,
        }
    }

    /// True for the three busy phases that reject a new `record_start`.
    pub fn is_active(&self) -> bool {
        matches!(
            self.status.as_str(),
            "countdown" | "recording" | "processing"
        )
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecordSession {
    pub id: String,
    /// Absolute path of the finished (or edited) MP4.
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raw_path: Option<String>,
    /// File name including `.mp4`.
    pub name: String,
    /// Creation time in Unix epoch milliseconds.
    pub created_at: u64,
    pub duration_ms: u64,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub size_bytes: u64,
    pub source_kind: String,
    pub source_label: String,
    pub audio_mode: String,
    pub auto_focused: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edited_from: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    pub id: String,
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
    pub primary: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowInfo {
    /// Decimal HWND string.
    pub id: String,
    pub title: String,
    /// Process image name, e.g. `chrome.exe`.
    pub app: String,
    /// `window` or `browser`.
    pub kind: String,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AudioDeviceInfo {
    pub id: String,
    pub name: String,
    pub is_default: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DefaultOutputInfo {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegionContext {
    pub origin_x: i32,
    pub origin_y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct SourceBounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

impl SourceBounds {
    fn right(&self) -> i32 {
        self.x.saturating_add(self.width as i32)
    }

    fn bottom(&self) -> i32 {
        self.y.saturating_add(self.height as i32)
    }
}

#[derive(Debug, Clone)]
struct ResolvedSource {
    kind: String,
    id: String,
    label: String,
    bounds: SourceBounds,
}

#[derive(Debug, Clone)]
pub struct RecordError {
    pub error: String,
    pub hint: Option<String>,
}

impl RecordError {
    fn new(error: impl Into<String>, hint: impl Into<String>) -> Self {
        Self {
            error: error.into(),
            hint: Some(hint.into()),
        }
    }

    fn plain(error: impl Into<String>) -> Self {
        Self {
            error: error.into(),
            hint: None,
        }
    }
}

fn failure(error: &RecordError) -> Value {
    let mut value = json!({ "ok": false, "error": error.error });
    if let Some(hint) = &error.hint {
        value["hint"] = json!(hint);
    }
    value
}

// ---------------------------------------------------------------------------
// Runtime slot + process ownership
// ---------------------------------------------------------------------------

struct RuntimeSlot {
    state: RecordRuntimeState,
    /// Bumped when a countdown/recording is cancelled or a new session starts.
    /// A pipeline whose generation no longer matches must not touch UI state.
    generation: u64,
    starting: bool,
    stop_requested: bool,
    force_abort: bool,
    shutting_down: bool,
    active_child: Option<Arc<Mutex<Option<Child>>>>,
    /// FFmpeg processes for edits/other post-processing; reset/exit kills them.
    aux_children: Vec<Arc<Mutex<Option<Child>>>>,
    last_session: Option<RecordSession>,
    sessions: HashMap<String, RecordSession>,
    pending_region: Option<RegionContext>,
    start_panel_width: f64,
    active_pipelines: usize,
}

impl RuntimeSlot {
    fn new() -> Self {
        Self {
            state: RecordRuntimeState::idle(),
            generation: 0,
            starting: false,
            stop_requested: false,
            force_abort: false,
            shutting_down: false,
            active_child: None,
            aux_children: Vec::new(),
            last_session: None,
            sessions: HashMap::new(),
            pending_region: None,
            start_panel_width: START_PANEL_LOGICAL_WIDTH,
            active_pipelines: 0,
        }
    }
}

pub struct RecordService {
    slot: Mutex<RuntimeSlot>,
}

impl RecordService {
    pub fn new() -> Self {
        Self {
            slot: Mutex::new(RuntimeSlot::new()),
        }
    }

    pub fn state(&self) -> RecordRuntimeState {
        lock(&self.slot).state.clone()
    }
}

impl Default for RecordService {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for RecordService {
    fn drop(&mut self) {
        let mut slot = lock(&self.slot);
        slot.stop_requested = true;
        slot.force_abort = true;
        let mut handles = Vec::new();
        if let Some(handle) = slot.active_child.take() {
            handles.push(handle);
        }
        handles.append(&mut slot.aux_children);
        drop(slot);
        for handle in handles {
            let mut guard = lock(&handle);
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

/// Decrements the pipeline count even if the async task is cancelled/panics.
struct PipelineGuard {
    state: Arc<AppState>,
    generation: u64,
}

impl PipelineGuard {
    fn new(state: &Arc<AppState>, generation: u64) -> Self {
        lock(&state.record.slot).active_pipelines += 1;
        Self {
            state: state.clone(),
            generation,
        }
    }
}

impl Drop for PipelineGuard {
    fn drop(&mut self) {
        let mut slot = lock(&self.state.record.slot);
        slot.active_pipelines = slot.active_pipelines.saturating_sub(1);
        // Defensive panic guard: a pipeline that unwound while it still owned
        // the active generation must not leave the UI stuck in recording.
        if slot.generation == self.generation && slot.state.is_active() {
            slot.state = RecordRuntimeState::idle();
            self.state.selection.set_record_active(false);
        }
    }
}

/// Associates a spawned FFmpeg process with one process-wide Job Object that
/// kills all members when Lexora exits or crashes. The job handle is kept for
/// the lifetime of the process by design.
fn bind_child_to_kill_job(child: &Child) {
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE};
    let job = *KILL_JOB.get_or_init(|| unsafe {
        let Ok(job) = CreateJobObjectW(None, None) else {
            return 0;
        };
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let ok = SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const core::ffi::c_void,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        )
        .is_ok();
        if !ok {
            let _ = CloseHandle(job);
            0
        } else {
            job.0 as usize
        }
    });
    if job == 0 {
        return;
    }
    unsafe {
        if let Ok(process) = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, false, child.id()) {
            let _ = AssignProcessToJobObject(HANDLE(job as *mut core::ffi::c_void), process);
            let _ = CloseHandle(process);
        }
    }
}

fn kill_child_slot(slot: &Arc<Mutex<Option<Child>>>) {
    let mut guard = lock(slot);
    if let Some(mut child) = guard.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// Shows the theme-accent recording boundary exactly over the selected
/// monitor/window/region. The window is click-through and excluded from
/// capture so it is never baked into the recording.
fn position_record_frame(window: &tauri::WebviewWindow, bounds: SourceBounds) {
    if let Ok(hwnd) = window.hwnd() {
        let _ = set_hwnd_start_bounds(hwnd, bounds.x, bounds.y, bounds.width, bounds.height);
    }
}

fn show_record_frame(app: &AppHandle, bounds: &SourceBounds) {
    let Some(window) = app.get_webview_window(RECORD_FRAME_LABEL) else {
        return;
    };
    let generation = RECORD_FRAME_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let _ = crate::win32::set_capture_excluded(&window, true);
    let _ = crate::win32::set_no_activate(&window);
    let _ = window.set_ignore_cursor_events(true);
    let _ = window.set_always_on_top(true);
    // A first show can initialize/restore the hidden webview window after our
    // initial SetWindowPos (observed as 202×150 instead of the chosen window).
    // Apply the bounds after show and re-assert them while the window settles.
    let _ = window.show();
    let bounds_copy = *bounds;
    position_record_frame(&window, bounds_copy);
    let window_clone = window.clone();
    std::thread::spawn(move || {
        for delay_ms in [20u64, 60, 160, 320, 650, 1200, 2400, 4000] {
            std::thread::sleep(Duration::from_millis(delay_ms));
            if RECORD_FRAME_GENERATION.load(Ordering::SeqCst) != generation {
                return;
            }
            position_record_frame(&window_clone, bounds_copy);
        }
    });
    let _ = crate::win32::set_no_activate(&window);
}

fn hide_record_frame(app: &AppHandle) {
    RECORD_FRAME_GENERATION.fetch_add(1, Ordering::SeqCst);
    if let Some(window) = app.get_webview_window(RECORD_FRAME_LABEL) {
        let _ = window.hide();
    }
}

/// Top-center of the selected source rectangle (monitor, window or free-region
/// selection), inset by 24 logical px and clamped to the source's display.
fn record_bar_position(
    bounds: SourceBounds,
    monitor: Option<&MonitorInfo>,
    width: i32,
    height: i32,
) -> (i32, i32) {
    let scale = monitor
        .map(|item| item.scale_factor)
        .filter(|value| value.is_finite() && *value > 0.1)
        .unwrap_or(1.0);
    let margin = (24.0 * scale).round() as i32;
    let mut x = bounds
        .x
        .saturating_add((bounds.width as i32 - width) / 2);
    let mut y = bounds.y.saturating_add(margin);
    if let Some(monitor) = monitor {
        let max_x = monitor.x + (monitor.width as i32 - width).max(0);
        let max_y = monitor.y + (monitor.height as i32 - height).max(0);
        x = x.clamp(monitor.x, max_x);
        y = y.clamp(monitor.y, max_y);
    }
    (x, y)
}

/// Places the countdown/recording/processing capsule at the top center of the
/// selected source (display/window/region), and shows the fluorescent frame
/// around the source. Both overlays are excluded from capture.
fn show_record_bar(app: &AppHandle, bounds: &SourceBounds, show_bar: bool, show_frame: bool) {
    if show_frame {
        show_record_frame(app, bounds);
    } else {
        hide_record_frame(app);
    }
    if !show_bar {
        return;
    }
    let Some(window) = app.get_webview_window(RECORD_BAR_LABEL) else {
        return;
    };
    let generation = RECORD_BAR_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    // The control bar must never appear in its own recording.
    let _ = crate::win32::set_capture_excluded(&window, true);
    let _ = crate::win32::set_no_activate(&window);
    let size = window.outer_size().unwrap_or(PhysicalSize::new(420, 76));
    let width = size.width as i32;
    let height = size.height as i32;
    let center_x = bounds.x.saturating_add((bounds.width as i32) / 2);
    let center_y = bounds.y.saturating_add((bounds.height as i32) / 2);
    let monitors = enumerate_monitors().unwrap_or_default();
    let monitor = monitor_for_point(&monitors, center_x, center_y);
    let (x, y) = if monitor.is_some() {
        record_bar_position(*bounds, monitor.as_ref(), width, height)
    } else {
        let (cursor_x, cursor_y) = crate::win32::cursor_physical();
        let work = crate::win32::work_area_physical(cursor_x, cursor_y);
        (
            work.left + (work.width() - width).max(0) / 2,
            (work.top + 18).min(work.bottom - height),
        )
    };
    let _ = window.set_position(PhysicalPosition::new(x, y));
    let _ = window.set_always_on_top(true);
    let _ = window.show();
    let _ = window.set_position(PhysicalPosition::new(x, y));
    let window_clone = window.clone();
    std::thread::spawn(move || {
        for delay_ms in [20u64, 60, 160, 320, 650, 1200, 2400, 4000] {
            std::thread::sleep(Duration::from_millis(delay_ms));
            if RECORD_BAR_GENERATION.load(Ordering::SeqCst) != generation {
                return;
            }
            let _ = window_clone.set_position(PhysicalPosition::new(x, y));
        }
    });
    // Re-assert WS_EX_NOACTIVATE after showing so clicking the bar never takes
    // keyboard focus from the application being recorded.
    let _ = crate::win32::set_no_activate(&window);
}

fn hide_record_bar(app: &AppHandle) {
    RECORD_BAR_GENERATION.fetch_add(1, Ordering::SeqCst);
    if let Some(window) = app.get_webview_window(RECORD_BAR_LABEL) {
        let _ = window.hide();
    }
    hide_record_frame(app);
}

fn hide_record_select(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(RECORD_SELECT_LABEL) {
        let _ = window.hide();
    }
}

fn show_record_preview(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(RECORD_PREVIEW_LABEL) {
        let _ = window.center();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn hide_record_preview(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(RECORD_PREVIEW_LABEL) {
        let _ = window.hide();
    }
}

fn emit_record_state(app: &AppHandle, state: &RecordRuntimeState) {
    for label in [
        crate::windows::SETTINGS_LABEL,
        RECORD_BAR_LABEL,
        RECORD_PREVIEW_LABEL,
    ] {
        let _ = app.emit_to(label, EVENT_RECORD_STATE, state.clone());
    }
}

fn set_processing_progress(
    app: &AppHandle,
    state: &Arc<AppState>,
    generation: u64,
    progress: u8,
) {
    let snapshot = {
        let mut slot = lock(&state.record.slot);
        if slot.generation == generation && slot.state.status == "processing" {
            slot.state.progress = Some(progress.min(100));
            Some(slot.state.clone())
        } else {
            None
        }
    };
    if let Some(snapshot) = snapshot {
        emit_record_state(app, &snapshot);
    }
}

fn emit_record_session_ready(app: &AppHandle, session: &RecordSession) {
    for label in [RECORD_PREVIEW_LABEL, RECORD_BAR_LABEL] {
        let _ = app.emit_to(label, EVENT_RECORD_SESSION_READY, session.clone());
    }
}

/// Called from `main`'s setup: install capture exclusion/no-activate styles,
/// clean stale temp directories from an earlier crash and allow the configured
/// output directory in the asset protocol scope.
pub fn on_setup(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(RECORD_BAR_LABEL) {
        let _ = crate::win32::set_capture_excluded(&window, true);
        let _ = crate::win32::set_no_activate(&window);
    }
    if let Some(window) = app.get_webview_window(RECORD_FRAME_LABEL) {
        let _ = crate::win32::set_capture_excluded(&window, true);
        let _ = crate::win32::set_no_activate(&window);
        let _ = window.set_ignore_cursor_events(true);
    }
    if let Some(window) = app.get_webview_window(RECORD_SELECT_LABEL) {
        let _ = crate::win32::set_capture_excluded(&window, true);
    }
    for label in [
        RECORD_BAR_LABEL,
        RECORD_FRAME_LABEL,
        RECORD_SELECT_LABEL,
        RECORD_PREVIEW_LABEL,
        RECORD_START_LABEL,
    ] {
        if let Some(window) = app.get_webview_window(label) {
            let _ = crate::win32::disable_transitions(&window);
        }
    }
    if let Some(state) = app.try_state::<Arc<AppState>>() {
        let record = state.settings.get().record;
        let dir = record_output_dir(&state.paths, &record);
        let _ = fs::create_dir_all(&dir);
        let cleaned = cleanup_stale_temp_dirs(&dir, None);
        if cleaned > 0 {
            state.log.info(&format!(
                "record: removed {cleaned} stale temporary director{} from {}",
                if cleaned == 1 { "y" } else { "ies" },
                dir.display()
            ));
        }
        allow_asset_dir(app, &dir);
        state
            .log
            .info(&format!("record: output directory {}", dir.display()));
    }
}

/// `main` forwards `CloseRequested` for our three static recording windows.
pub fn is_record_window(label: &str) -> bool {
    matches!(
        label,
        RECORD_BAR_LABEL
            | RECORD_FRAME_LABEL
            | RECORD_PREVIEW_LABEL
            | RECORD_SELECT_LABEL
            | RECORD_START_LABEL
    )
}

/// Hide instead of destroying the reusable recording windows. Alt+F4 on the
/// selection overlay behaves like `record_region_cancel`.
pub fn on_window_close(app: &AppHandle, label: &str) {
    match label {
        RECORD_START_LABEL => hide_record_start(app),
        RECORD_PREVIEW_LABEL => hide_record_preview(app),
        RECORD_SELECT_LABEL => {
            hide_record_select(app);
            if let Some(state) = app.try_state::<Arc<AppState>>() {
                lock(&state.record.slot).pending_region = None;
            }
        }
        RECORD_BAR_LABEL | RECORD_FRAME_LABEL => hide_record_bar(app),
        _ => {}
    }
}

// ---------------------------------------------------------------------------
// Tauri commands (IPC contract)
// ---------------------------------------------------------------------------

/// `record_status {}`
#[tauri::command]
pub fn record_status(state: State<'_, Arc<AppState>>) -> Value {
    let settings = state.settings.get_runtime();
    let record = settings.record.clone();
    let output_dir = record_output_dir(&state.paths, &record)
        .to_string_lossy()
        .to_string();
    let snapshot = state.record.state();
    let (program, _source) = configured_ffmpeg(&record);
    match probe_ffmpeg(&record) {
        Ok(tool) => {
            let mut value = json!({
                "ok": true,
                "ffmpegAvailable": true,
                "available": true,
                "ffmpegPath": tool.display_path,
                "path": tool.display_path,
                "state": snapshot,
                "outputDir": output_dir,
            });
            if let Some(version) = tool.version {
                value["ffmpegVersion"] = json!(version);
                value["version"] = value["ffmpegVersion"].clone();
            }
            value
        }
        Err(error) => {
            let mut value = json!({
                "ok": true,
                "ffmpegAvailable": false,
                "available": false,
                "ffmpegPath": program,
                "path": program,
                "state": snapshot,
                "outputDir": output_dir,
                "error": error.error,
            });
            if let Some(hint) = error.hint {
                value["hint"] = json!(hint);
            }
            value
        }
    }
}

/// `record_sources {}`
#[tauri::command]
pub fn record_sources(state: State<'_, Arc<AppState>>) -> Value {
    let monitors = enumerate_monitors().unwrap_or_default();
    let windows = enumerate_windows();
    let (microphones, outputs, default_output) = enumerate_audio_sources();
    let output_dir = record_output_dir(&state.paths, &state.settings.get().record)
        .to_string_lossy()
        .to_string();
    json!({
        "ok": true,
        "monitors": monitors,
        "windows": windows,
        "microphones": microphones,
        "outputs": outputs,
        "defaultOutput": default_output,
        "outputDir": output_dir,
    })
}

/// `record_choose_dir {current?}`
#[tauri::command]
pub async fn record_choose_dir(app: AppHandle, current: Option<String>) -> Value {
    let dialog_app = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut builder = dialog_app.dialog().file().set_title("选择录屏保存文件夹");
        if let Some(current) = current
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            let path = PathBuf::from(current);
            if path.is_dir() {
                builder = builder.set_directory(path);
            }
        }
        builder.blocking_pick_folder()
    })
    .await;
    let picked = match picked {
        Ok(picked) => picked,
        Err(error) => {
            return failure(&RecordError::new(
                "打开文件夹选择对话框失败。",
                format!("请重试或重启程序（{error}）。"),
            ));
        }
    };
    let Some(folder) = picked else {
        return json!({ "ok": true, "canceled": true });
    };
    match folder.into_path() {
        Ok(path) => json!({ "ok": true, "path": path.to_string_lossy().to_string() }),
        Err(error) => failure(&RecordError::new(
            "无法读取所选文件夹路径。",
            format!("请重新选择（{error}）。"),
        )),
    }
}

/// `record_begin_region_select {}` — show the transparent selection overlay on
/// the monitor currently containing the mouse pointer.
#[tauri::command]
pub fn record_begin_region_select(app: AppHandle, state: State<'_, Arc<AppState>>) -> Value {
    {
        let slot = lock(&state.record.slot);
        if slot.starting || slot.state.is_active() {
            return failure(&RecordError::new(
                "当前有录制任务正在进行。",
                "请先结束当前录制，再框选新的区域。",
            ));
        }
        if slot.pending_region.is_some() {
            return failure(&RecordError::new(
                "区域选择已在进行中。",
                "请在屏幕上拖动框选，或按 Esc 取消。",
            ));
        }
    }
    if state.capture.is_active() || state.selection.is_capture_active() {
        return failure(&RecordError::new(
            "当前正在截图，无法同时框选录屏区域。",
            "请先完成或取消截图，然后重试。",
        ));
    }
    let monitors = match enumerate_monitors() {
        Ok(monitors) if !monitors.is_empty() => monitors,
        Ok(_) => {
            return failure(&RecordError::new(
                "未检测到显示器。",
                "请确认显示器连接正常后重试。",
            ));
        }
        Err(error) => return failure(&error),
    };
    let (cursor_x, cursor_y) = crate::win32::cursor_physical();
    let Some(active_monitor) = monitor_for_point(&monitors, cursor_x, cursor_y) else {
        return failure(&RecordError::new(
            "无法确定鼠标所在的显示器。",
            "请将鼠标移到要录制的显示器上后重试。",
        ));
    };
    let Some(desktop) = virtual_desktop_bounds(&monitors) else {
        return failure(&RecordError::new(
            "无法确定虚拟桌面范围。",
            "请确认显示器连接正常后重试。",
        ));
    };
    let context = RegionContext {
        origin_x: desktop.x,
        origin_y: desktop.y,
        width: desktop.width,
        height: desktop.height,
        scale_factor: active_monitor.scale_factor,
    };
    crate::windows::hide_picker(&app);
    crate::windows::hide_toolbar(&app);
    let Some(window) = app.get_webview_window(RECORD_SELECT_LABEL) else {
        return failure(&RecordError::new(
            "找不到录屏区域选择窗口。",
            "请重启程序后重试。",
        ));
    };
    if let Err(error) =
        window.set_position(PhysicalPosition::new(context.origin_x, context.origin_y))
    {
        return failure(&RecordError::new(
            "无法定位录屏区域选择窗口。",
            format!("请重试或重启程序（{error}）。"),
        ));
    }
    if let Err(error) = window.set_size(PhysicalSize::new(
        context.width.max(1),
        context.height.max(1),
    )) {
        return failure(&RecordError::new(
            "无法调整录屏区域选择窗口大小。",
            format!("请重试或重启程序（{error}）。"),
        ));
    }
    lock(&state.record.slot).pending_region = Some(context);
    let _ = crate::win32::set_capture_excluded(&window, true);
    let _ = window.set_always_on_top(true);
    let _ = window.show();
    let _ = window.set_focus();
    state.log.info(&format!(
        "record: region selection opened across {} monitor(s) at ({}, {}) {}x{} scale {:.3}",
        monitors.len(),
        context.origin_x,
        context.origin_y,
        context.width,
        context.height,
        context.scale_factor
    ));
    json!({ "ok": true })
}

/// `record_region_context {}` — overlay page queries the monitor rectangle.
#[tauri::command]
pub fn record_region_context(state: State<'_, Arc<AppState>>) -> Value {
    let context = lock(&state.record.slot).pending_region;
    match context {
        Some(context) => json!({
            "ok": true,
            "originX": context.origin_x,
            "originY": context.origin_y,
            "width": context.width,
            "height": context.height,
            "scaleFactor": context.scale_factor,
        }),
        None => failure(&RecordError::new(
            "当前没有进行中的区域选择。",
            "请从设置页重新点击框选区域。",
        )),
    }
}

/// `record_region_hover_at {x,y}` — physical global cursor position; returns
/// the topmost recordable window rectangle for click-to-snap, or `rect:null`
/// over the desktop/taskbar. Own recording overlays/panels are excluded.
#[tauri::command]
pub fn record_region_hover_at(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    x: i32,
    y: i32,
) -> Value {
    if lock(&state.record.slot).pending_region.is_none() {
        return json!({ "ok": true, "rect": null });
    }
    match crate::capture_hover::window_rect_at_excluding(&app, x, y, &["capture-", "record-"]) {
        Some(rect) => json!({ "ok": true, "rect": rect }),
        None => json!({ "ok": true, "rect": null }),
    }
}

/// `record_region_result {x,y,width,height}` — coordinates are global physical
/// pixels. The rectangle is clamped to the pending monitor, requires at least
/// 64×64 physical pixels, and is persisted as a `region` source.
#[tauri::command]
pub fn record_region_result(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Value {
    let Some(context) = lock(&state.record.slot).pending_region else {
        return failure(&RecordError::new(
            "区域选择已结束或尚未开始。",
            "请重新打开区域选择后重试。",
        ));
    };
    let rect = match validate_region_selection(
        x,
        y,
        width,
        height,
        context.origin_x,
        context.origin_y,
        context.width,
        context.height,
    ) {
        Ok(rect) => rect,
        Err(error) => return failure(&error),
    };
    let source_id = format!("{},{},{},{}", rect.x, rect.y, rect.width, rect.height);
    let source_label = format!("框选区域 {}×{}", rect.width, rect.height);
    if let Err(error) = state.settings.update_json(json!({
        "record": {
            "sourceKind": "region",
            "sourceId": source_id,
            "sourceLabel": source_label,
        }
    })) {
        return failure(&RecordError::new(
            "保存框选区域失败。",
            format!("请重试（{error}）。"),
        ));
    }
    hide_record_select(&app);
    lock(&state.record.slot).pending_region = None;
    let selected_payload = json!({
        "x": rect.x,
        "y": rect.y,
        "width": rect.width,
        "height": rect.height,
        "sourceId": source_id,
        "sourceLabel": source_label,
    });
    for label in [crate::windows::SETTINGS_LABEL, RECORD_START_LABEL] {
        let _ = app.emit_to(
            label,
            EVENT_RECORD_REGION_SELECTED,
            selected_payload.clone(),
        );
    }
    crate::commands::broadcast_state(&app, &state);
    state.log.info(&format!(
        "record: region selected x={} y={} w={} h={}",
        rect.x, rect.y, rect.width, rect.height
    ));
    json!({
        "ok": true,
        "sourceId": source_id,
        "sourceLabel": source_label,
    })
}

/// `record_region_cancel {}`
#[tauri::command]
pub fn record_region_cancel(app: AppHandle, state: State<'_, Arc<AppState>>) -> Value {
    hide_record_select(&app);
    lock(&state.record.slot).pending_region = None;
    json!({ "ok": true })
}

/// `record_start {sourceKind?, sourceId?, sourceLabel?}`
#[tauri::command]
pub fn record_start(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    source_kind: Option<String>,
    source_id: Option<String>,
    source_label: Option<String>,
) -> Value {
    let app_state = (*state).clone();
    let overrides = SourceOverride {
        source_kind,
        source_id,
        source_label,
    };
    match start_recording(&app, &app_state, overrides) {
        Ok(session_id) => {
            hide_record_start(&app);
            json!({ "ok": true, "sessionId": session_id })
        }
        Err(error) => failure(&error),
    }
}

fn hide_record_start(app: &AppHandle) {
    START_PANEL_ANIMATION_GENERATION.fetch_add(1, Ordering::SeqCst);
    clear_start_panel_target();
    if let Some(window) = app.get_webview_window(RECORD_START_LABEL) {
        let _ = window.hide();
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct StartPanelGeometry {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    logical_width: f64,
    logical_height: f64,
    scale_factor: f64,
}

/// Returns `None` for non-finite heights; finite values are clamped to the
/// capsule range 72..=540 logical pixels.
fn normalize_start_panel_height(height: f64) -> Option<f64> {
    height
        .is_finite()
        .then(|| height.clamp(START_PANEL_MIN_HEIGHT, START_PANEL_MAX_HEIGHT))
}

/// Returns `None` for non-finite widths; finite values are clamped to
/// 240..=660 logical pixels.
fn normalize_start_panel_width(width: f64) -> Option<f64> {
    width
        .is_finite()
        .then(|| width.clamp(START_PANEL_MIN_LOGICAL_WIDTH, START_PANEL_LOGICAL_WIDTH))
}

/// Physical-pixel geometry of the start capsule on the primary monitor:
/// 660 logical px wide, `logical_height` tall, horizontally centered and with
/// its bottom edge `44 * scale` physical pixels above the monitor bottom
/// (i.e. the bottom edge stays fixed while the capsule expands/collapses).
fn start_panel_geometry_with_width(
    monitor: &MonitorInfo,
    logical_width: f64,
    logical_height: f64,
) -> Option<StartPanelGeometry> {
    let logical_width = normalize_start_panel_width(logical_width)?;
    let logical_height = normalize_start_panel_height(logical_height)?;
    let scale = if monitor.scale_factor.is_finite() && monitor.scale_factor > 0.1 {
        monitor.scale_factor
    } else {
        1.0
    };
    let width =
        ((logical_width * scale).round() as i64).clamp(1, i64::from(u32::MAX)) as u32;
    let height = ((logical_height * scale).round() as i64).clamp(1, i64::from(u32::MAX)) as u32;
    let margin = (START_PANEL_BOTTOM_MARGIN_LOGICAL * scale).round() as i64;
    let center_x =
        i64::from(monitor.x) + (i64::from(monitor.width).saturating_sub(i64::from(width))) / 2;
    let bottom = i64::from(monitor.y) + i64::from(monitor.height) - margin;
    let y = bottom - i64::from(height);
    Some(StartPanelGeometry {
        x: center_x.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32,
        y: y.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32,
        width,
        height,
        logical_width,
        logical_height,
        scale_factor: scale,
    })
}

fn start_panel_geometry(monitor: &MonitorInfo, logical_height: f64) -> Option<StartPanelGeometry> {
    start_panel_geometry_with_width(monitor, START_PANEL_LOGICAL_WIDTH, logical_height)
}

fn primary_recording_monitor() -> Result<MonitorInfo, RecordError> {
    let monitors = enumerate_monitors()?;
    monitors
        .iter()
        .find(|monitor| monitor.primary)
        .cloned()
        .or_else(|| monitors.first().cloned())
        .ok_or_else(|| RecordError::new("未检测到可用显示器。", "请确认显示器连接正常后重试。"))
}

/// Resets physical size and position on the primary monitor. Used both before
/// every show (collapsed 660×72) and by `record_start_set_height` (bottom edge
/// pinned). No window animation is used because DWM transitions are disabled
/// for this window during setup.
/// Moves and resizes the capsule in ONE SetWindowPos call. Tauri's separate
/// set_size/set_position calls briefly painted the expanded window at the old
/// top-left (jumping upward before the position update), which showed as a
/// flicker every time a dropdown opened.
fn set_hwnd_start_bounds(
    hwnd: windows::Win32::Foundation::HWND,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
) -> Result<(), String> {
    unsafe {
        windows::Win32::UI::WindowsAndMessaging::SetWindowPos(
            hwnd,
            None,
            x,
            y,
            width as i32,
            height as i32,
            windows::Win32::UI::WindowsAndMessaging::SWP_NOACTIVATE
                | windows::Win32::UI::WindowsAndMessaging::SWP_NOZORDER,
        )
        .map_err(|error| error.to_string())
    }
}

fn set_start_panel_bounds(
    window: &tauri::WebviewWindow,
    geometry: &StartPanelGeometry,
) -> Result<(), String> {
    let hwnd = window.hwnd().map_err(|error| error.to_string())?;
    set_hwnd_start_bounds(hwnd, geometry.x, geometry.y, geometry.width, geometry.height)
}

fn start_panel_target_slot() -> &'static Mutex<Option<StartPanelGeometry>> {
    START_PANEL_ANIMATION_TARGET.get_or_init(|| Mutex::new(None))
}

fn remember_start_panel_target(geometry: StartPanelGeometry) {
    *lock(start_panel_target_slot()) = Some(geometry);
}

fn clear_start_panel_target() {
    *lock(start_panel_target_slot()) = None;
}

/// Smoothly interpolates the top-left/size from the current rectangle to the
/// target with an ease-out cubic curve. Each new target bumps the generation
/// counter, so rapid dropdown/tab switches retarget from the live rectangle
/// instead of queuing or snapping.
fn animate_start_panel_bounds(
    window: &tauri::WebviewWindow,
    from: StartPanelGeometry,
    to: StartPanelGeometry,
) {
    let generation = START_PANEL_ANIMATION_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    remember_start_panel_target(to);
    if from == to {
        let _ = set_start_panel_bounds(window, &to);
        return;
    }
    let window = window.clone();
    std::thread::spawn(move || {
        let Ok(hwnd) = window.hwnd() else {
            return;
        };
        let started = Instant::now();
        let duration = Duration::from_millis(START_PANEL_ANIMATION_MS);
        #[cfg(windows)]
        unsafe {
            let _ = windows::Win32::Media::timeBeginPeriod(1);
        }
        loop {
            if START_PANEL_ANIMATION_GENERATION.load(Ordering::SeqCst) != generation {
                #[cfg(windows)]
                unsafe {
                    let _ = windows::Win32::Media::timeEndPeriod(1);
                }
                return;
            }
            let progress = (started.elapsed().as_secs_f64() / duration.as_secs_f64()).min(1.0);
            // Ease-out quartic: quick response, long quiet settle.
            let eased = 1.0 - (1.0 - progress).powi(4);
            let lerp = |first: f64, last: f64| first + (last - first) * eased;
            let x = lerp(from.x as f64, to.x as f64).round() as i32;
            let y = lerp(from.y as f64, to.y as f64).round() as i32;
            let width = lerp(from.width as f64, to.width as f64).round().max(1.0) as u32;
            let height = lerp(from.height as f64, to.height as f64).round().max(1.0) as u32;
            let _ = set_hwnd_start_bounds(hwnd, x, y, width, height);
            if progress >= 1.0 {
                break;
            }
            std::thread::sleep(Duration::from_millis(6));
        }
        #[cfg(windows)]
        unsafe {
            let _ = windows::Win32::Media::timeEndPeriod(1);
        }
    });
}

fn apply_start_panel_geometry(
    app: &AppHandle,
    window: &tauri::WebviewWindow,
    logical_width: f64,
    logical_height: f64,
) -> Result<(StartPanelGeometry, MonitorInfo), RecordError> {
    START_PANEL_ANIMATION_GENERATION.fetch_add(1, Ordering::SeqCst);
    let monitor = primary_recording_monitor()?;
    let geometry = start_panel_geometry_with_width(&monitor, logical_width, logical_height)
        .ok_or_else(|| {
            RecordError::new("录制面板尺寸无效。", "请提供有效的胶囊宽度与高度。")
        })?;
    let _ = window.unminimize();
    let _ = window.set_always_on_top(true);
    set_start_panel_bounds(window, &geometry).map_err(|error| {
        RecordError::new(
            "无法调整录制面板尺寸。",
            format!("请重试或重启程序（{error}）。"),
        )
    })?;
    remember_start_panel_target(geometry);
    if let Some(state) = app.try_state::<Arc<AppState>>() {
        state.log.info(&format!(
            "record: start panel on primary {} at ({}, {}) {}x{} physical (logical {:.1}x{:.1}, scale {:.3}, bottom margin 44)",
            monitor.id,
            geometry.x,
            geometry.y,
            geometry.width,
            geometry.height,
            geometry.logical_width,
            geometry.logical_height,
            geometry.scale_factor
        ));
    }
    Ok((geometry, monitor))
}

/// Opens (or raises) the pre-recording panel where the user chooses the
/// source, video quality and audio mode before starting. Idle hotkey presses
/// and the settings page "Start recording" action enter this panel first.
pub fn open_start_panel(app: &AppHandle, state: &Arc<AppState>) -> Value {
    {
        let slot = lock(&state.record.slot);
        if slot.starting
            || matches!(
                slot.state.status.as_str(),
                "countdown" | "recording" | "processing"
            )
        {
            return json!({
                "ok": false,
                "error": "当前正在录制或处理中。",
                "hint": "请先停止当前录制。"
            });
        }
    }
    if state.capture.is_active() || state.selection.is_capture_active() {
        return json!({
            "ok": false,
            "error": "当前正在截图。",
            "hint": "请先完成或取消截图后再打开录制面板。"
        });
    }
    let Some(window) = app.get_webview_window(RECORD_START_LABEL) else {
        return json!({
            "ok": false,
            "error": "录制面板尚未就绪。",
            "hint": "请重启程序后重试。"
        });
    };
    // Every open starts collapsed at the content-fitted width reported by the
    // frontend (660 until the first measurement) × 72 logical on the primary
    // monitor, centered horizontally with a 44-logical-px bottom margin.
    let collapsed_width = lock(&state.record.slot).start_panel_width;
    if let Err(error) = apply_start_panel_geometry(
        app,
        &window,
        collapsed_width,
        START_PANEL_COLLAPSED_HEIGHT,
    ) {
        state.log.warn(&format!(
            "record: opening start panel failed: {} ({})",
            error.error,
            error.hint.as_deref().unwrap_or("")
        ));
        return failure(&error);
    }
    let _ = window.show();
    let _ = window.set_focus();
    let _ = app.emit_to(RECORD_START_LABEL, EVENT_RECORD_START_OPEN, json!({}));
    json!({ "ok": true })
}

/// `record_open_start {}`
#[tauri::command]
pub fn record_open_start(app: AppHandle, state: State<'_, Arc<AppState>>) -> Value {
    open_start_panel(&app, &(*state).clone())
}

/// `record_start_close {}`
#[tauri::command]
pub fn record_start_close(app: AppHandle) -> Value {
    hide_record_start(&app);
    json!({ "ok": true })
}

/// `record_start_set_height {height, width?}` — animates the capsule to the
/// content-fitted width (240..=660 logical) and height (72..=540 logical)
/// while keeping its horizontal center and bottom edge fixed. The collapsed
/// width is remembered so the next open appears content-fitted immediately.
#[tauri::command]
pub fn record_start_set_height(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    height: f64,
    width: Option<f64>,
    animate: Option<bool>,
) -> Value {
    let Some(applied) = normalize_start_panel_height(height) else {
        state.log.warn(&format!(
            "record: start panel height rejected (non-finite): {height}"
        ));
        return failure(&RecordError::new(
            "录制面板高度无效。",
            "请提供 72 到 540 之间的有限数值。",
        ));
    };
    let target_width = match width {
        Some(value) => match normalize_start_panel_width(value) {
            Some(width) => width,
            None => {
                state.log.warn(&format!(
                    "record: start panel width rejected (non-finite): {value}"
                ));
                return failure(&RecordError::new(
                    "录制面板宽度无效。",
                    "请提供 240 到 660 之间的有限数值。",
                ));
            }
        },
        None => lock(&state.record.slot).start_panel_width,
    };
    let Some(window) = app.get_webview_window(RECORD_START_LABEL) else {
        return failure(&RecordError::new(
            "录制面板尚未就绪。",
            "请重启程序后重试。",
        ));
    };
    if applied <= START_PANEL_COLLAPSED_HEIGHT + 0.01 {
        lock(&state.record.slot).start_panel_width = target_width;
    }
    let monitor = match primary_recording_monitor() {
        Ok(monitor) => monitor,
        Err(error) => return failure(&error),
    };
    let mut geometry = match start_panel_geometry_with_width(&monitor, target_width, applied) {
        Some(geometry) => geometry,
        None => {
            return failure(&RecordError::new(
                "录制面板尺寸无效。",
                "请提供有效的胶囊宽度与高度。",
            ));
        }
    };
    let _ = window.set_always_on_top(true);
    let current = match (window.outer_position(), window.outer_size()) {
        (Ok(position), Ok(size)) if size.width > 0 && size.height > 0 => Some(StartPanelGeometry {
            x: position.x,
            y: position.y,
            width: size.width,
            height: size.height,
            logical_width: target_width,
            logical_height: applied,
            scale_factor: geometry.scale_factor,
        }),
        _ => None,
    };
    if let Some(current) = current {
        let center_x = current.x as f64 + current.width as f64 / 2.0;
        geometry.x = (center_x - geometry.width as f64 / 2.0).round() as i32;
        geometry.y = current.y + current.height as i32 - geometry.height as i32;
        let duplicate = animate != Some(false) && lock(start_panel_target_slot()).map_or(false, |previous| {
            previous.x == geometry.x
                && previous.y == geometry.y
                && previous.width == geometry.width
                && previous.height == geometry.height
        });
        if duplicate {
            return json!({ "ok": true, "height": applied, "width": target_width });
        }
        if animate == Some(false) || !window.is_visible().unwrap_or(false) {
            START_PANEL_ANIMATION_GENERATION.fetch_add(1, Ordering::SeqCst);
            if let Err(error) = set_start_panel_bounds(&window, &geometry) {
                return failure(&RecordError::new(
                    "无法调整录制面板尺寸。",
                    format!("请重试或重启程序（{error}）。"),
                ));
            }
            remember_start_panel_target(geometry);
        } else {
            animate_start_panel_bounds(&window, current, geometry);
        }
    } else {
        if let Err(error) = set_start_panel_bounds(&window, &geometry) {
            return failure(&RecordError::new(
                "无法调整录制面板尺寸。",
                format!("请重试或重启程序（{error}）。"),
            ));
        }
        remember_start_panel_target(geometry);
    }
    state.log.info(&format!(
        "record: start panel bounds requested={:.1}x{height:.1} applied={:.1}x{applied:.1} logical ({}x{} physical px)",
        target_width, target_width, geometry.width, geometry.height
    ));
    json!({ "ok": true, "height": applied, "width": target_width })
}

/// `record_stop {}`
#[tauri::command]
pub async fn record_stop(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    let app_state = (*state).clone();
    match stop_and_wait(&app, &app_state).await {
        Ok(Some(session)) => Ok(json!({ "ok": true, "session": session })),
        Ok(None) => Ok(json!({ "ok": true, "session": null })),
        Err(error) => Ok(failure(&error)),
    }
}

/// `record_state {}`
#[tauri::command]
pub fn record_state(state: State<'_, Arc<AppState>>) -> Value {
    json!({ "ok": true, "state": state.record.state() })
}

/// `record_last_session {}`
#[tauri::command]
pub fn record_last_session(state: State<'_, Arc<AppState>>) -> Value {
    let session = lock(&state.record.slot).last_session.clone();
    json!({ "ok": true, "session": session })
}

/// `record_delete_session {}` — removes the recording shown by the preview.
#[tauri::command]
pub fn record_delete_session(app: AppHandle, state: State<'_, Arc<AppState>>) -> Value {
    let (target, previous_state) = {
        let mut slot = lock(&state.record.slot);
        if slot.starting || slot.state.is_active() {
            return failure(&RecordError::new(
                "录制或处理进行中，暂时无法删除。",
                "请等待当前任务完成后再删除。",
            ));
        }
        let Some(session) = slot.last_session.clone() else {
            return failure(&RecordError::plain("当前没有可删除的录制文件。"));
        };
        let previous_state = slot.state.clone();
        slot.last_session = None;
        slot.sessions.remove(&session.id);
        if slot.state.status == "finished" {
            slot.state = RecordRuntimeState::idle();
        }
        (session, previous_state)
    };
    let path = PathBuf::from(&target.path);
    if path.exists() {
        if let Err(error) = fs::remove_file(&path) {
            let mut slot = lock(&state.record.slot);
            slot.last_session = Some(target.clone());
            slot.sessions.insert(target.id.clone(), target.clone());
            slot.state = previous_state.clone();
            drop(slot);
            emit_record_state(&app, &previous_state);
            return failure(&RecordError::new(
                "无法删除录制文件。",
                format!("文件可能正在被占用，请关闭播放器后重试（{error}）。"),
            ));
        }
    }
    let idle = RecordRuntimeState::idle();
    emit_record_state(&app, &idle);
    crate::tray::refresh(&app);
    state
        .log
        .info(&format!("record: deleted recording {} ({})", target.id, target.path));
    json!({ "ok": true })
}

/// `record_open_folder {path?}`
#[tauri::command]
pub fn record_open_folder(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    path: Option<String>,
) -> Value {
    let requested = path
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let target = if let Some(requested) = requested {
        let candidate = PathBuf::from(requested);
        if candidate.is_dir() {
            candidate
        } else {
            candidate
                .parent()
                .map(Path::to_path_buf)
                .unwrap_or_else(|| candidate.clone())
        }
    } else {
        record_output_dir(&state.paths, &state.settings.get().record)
    };
    if !target.exists() {
        if let Err(error) = fs::create_dir_all(&target) {
            return failure(&RecordError::new(
                "无法创建录屏输出文件夹。",
                format!("请检查路径权限或重新选择文件夹（{error}）。"),
            ));
        }
    }
    if let Err(error) = app
        .opener()
        .open_path(target.to_string_lossy().to_string(), None::<&str>)
    {
        return failure(&RecordError::new(
            "无法在资源管理器中打开文件夹。",
            format!("文件夹：{}（{error}）", target.display()),
        ));
    }
    json!({ "ok": true })
}

/// `record_preview_close {}`
#[tauri::command]
pub fn record_preview_close(app: AppHandle, state: State<'_, Arc<AppState>>) -> Value {
    let _ = state;
    hide_record_preview(&app);
    json!({ "ok": true })
}

/// `record_set_hotkey {shortcut}`
#[tauri::command]
pub fn record_set_hotkey(
    app: AppHandle,
    _state: State<'_, Arc<AppState>>,
    shortcut: String,
) -> Value {
    match set_hotkey(&app, &shortcut) {
        HotkeyOutcome::Applied { shortcut, warning } => {
            if let Some(warning) = warning {
                json!({ "ok": true, "shortcut": shortcut, "hint": warning })
            } else {
                json!({ "ok": true, "shortcut": shortcut })
            }
        }
        HotkeyOutcome::Failed {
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
// Start/stop orchestration + recording pipeline
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Default)]
struct SourceOverride {
    source_kind: Option<String>,
    source_id: Option<String>,
    source_label: Option<String>,
}

impl SourceOverride {
    fn is_empty(&self) -> bool {
        self.source_kind
            .as_deref()
            .map(|value| value.trim().is_empty())
            .unwrap_or(true)
            && self
                .source_id
                .as_deref()
                .map(|value| value.trim().is_empty())
                .unwrap_or(true)
            && self
                .source_label
                .as_deref()
                .map(|value| value.trim().is_empty())
                .unwrap_or(true)
    }
}

#[derive(Debug, Clone)]
struct FfmpegTool {
    program: String,
    display_path: String,
    version: Option<String>,
}

#[derive(Debug, Clone)]
struct StartPlan {
    session_id: String,
    settings: RecordSettings,
    tool: FfmpegTool,
    source: ResolvedSource,
    label: String,
    output_dir: PathBuf,
    width: u32,
    height: u32,
    focus_encoder: H264RawEncoder,
}

fn start_recording(
    app: &AppHandle,
    state: &Arc<AppState>,
    overrides: SourceOverride,
) -> Result<String, RecordError> {
    {
        let mut slot = lock(&state.record.slot);
        if slot.shutting_down {
            return Err(RecordError::new(
                "应用正在退出，无法开始录制。",
                "请重新启动 Lexora 后重试。",
            ));
        }
        if slot.starting || slot.state.is_active() {
            return Err(RecordError::new(
                "已有录制任务正在进行。",
                "请先停止当前录制或等待处理完成。",
            ));
        }
        if state.capture.is_active() || state.selection.is_capture_active() {
            return Err(RecordError::new(
                "当前正在截图，无法同时开始录屏。",
                "请先完成或取消截图后重试。",
            ));
        }
        slot.starting = true;
        slot.force_abort = false;
        slot.stop_requested = false;
    }
    // A new recording owns the screen: close any pending region overlay so it
    // cannot float above the countdown or be captured.
    hide_record_select(app);
    lock(&state.record.slot).pending_region = None;

    let snapshot = state.settings.get_runtime();
    let mut effective = snapshot.record.clone();
    let has_override = !overrides.is_empty();
    if let Some(kind) = overrides
        .source_kind
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        effective.source_kind = kind.to_ascii_lowercase();
    }
    if let Some(id) = &overrides.source_id {
        effective.source_id = id.trim().to_string();
    }
    if let Some(label) = &overrides.source_label {
        effective.source_label = label.trim().to_string();
    }

    let prepare = || -> Result<StartPlan, RecordError> {
        let kind = effective.source_kind.trim().to_ascii_lowercase();
        let tool = probe_ffmpeg(&effective)?;
        // A source override without an explicit label must not inherit the
        // previous source's label (e.g. switching from window to monitor).
        let mut source_settings = effective.clone();
        source_settings.source_kind = kind.clone();
        if has_override && overrides.source_label.is_none() {
            source_settings.source_label.clear();
        }
        let source = resolve_capture_source(&source_settings)?;
        let label = overrides
            .source_label
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| source.label.clone());
        let (width, height) = compute_output_size(
            source.bounds.width,
            source.bounds.height,
            &effective.resolution,
        );
        let focus_encoder = if effective.auto_focus {
            select_focus_encoder(&tool, width, height, effective.fps, &effective.quality)
        } else {
            H264RawEncoder::X264
        };
        state.log.info(&format!(
            "record: focus encoder={} target={}x{}@{} quality={}",
            focus_encoder.codec(),
            width,
            height,
            effective.fps,
            effective.quality
        ));
        let raw_output_dir = record_output_dir(&state.paths, &effective);
        fs::create_dir_all(&raw_output_dir).map_err(|error| {
            RecordError::new(
                "无法创建录屏输出文件夹。",
                format!(
                    "请检查文件夹 {} 的权限或在设置中重新选择（{error}）。",
                    raw_output_dir.display()
                ),
            )
        })?;
        let output_dir = fs::canonicalize(&raw_output_dir).unwrap_or(raw_output_dir);
        Ok(StartPlan {
            session_id: new_session_id(),
            settings: RecordSettings {
                source_kind: kind,
                source_id: effective.source_id.clone(),
                source_label: label.clone(),
                ..effective.clone()
            },
            tool,
            source,
            label,
            output_dir,
            width,
            height,
            focus_encoder,
        })
    };

    let plan = match prepare() {
        Ok(plan) => plan,
        Err(error) => {
            let mut slot = lock(&state.record.slot);
            slot.starting = false;
            if slot.shutting_down || slot.force_abort {
                slot.force_abort = false;
                return Err(error);
            }
            slot.state = RecordRuntimeState {
                status: "error".to_string(),
                session_id: None,
                elapsed_ms: 0,
                progress: None,
                remaining_ms: None,
                source_label: effective.source_label.clone(),
                error: Some(error.error.clone()),
                hint: error.hint.clone(),
                output_path: None,
            };
            let snapshot = slot.state.clone();
            drop(slot);
            hide_record_bar(app);
            emit_record_state(app, &snapshot);
            state.log.warn(&format!(
                "record: start rejected: {} ({})",
                error.error,
                error.hint.as_deref().unwrap_or("")
            ));
            return Err(error);
        }
    };

    let countdown_ms = u64::from(plan.settings.countdown_secs) * 1000;
    let (generation, child_slot, snapshot) = {
        let mut slot = lock(&state.record.slot);
        if slot.shutting_down || slot.force_abort {
            slot.starting = false;
            slot.force_abort = false;
            return Err(RecordError::plain("录制已取消。"));
        }
        // Keep `starting` true while the bar/preview UI is armed below. This
        // prevents a stop/hotkey from cancelling the countdown in the tiny
        // window before the countdown event and pipeline task exist.
        slot.generation = slot.generation.wrapping_add(1);
        let generation = slot.generation;
        slot.stop_requested = false;
        slot.force_abort = false;
        let child_slot: Arc<Mutex<Option<Child>>> = Arc::new(Mutex::new(None));
        slot.active_child = Some(child_slot.clone());
        slot.pending_region = None;
        slot.state = RecordRuntimeState {
            status: "countdown".to_string(),
            session_id: Some(plan.session_id.clone()),
            elapsed_ms: 0,
            progress: None,
            remaining_ms: Some(countdown_ms),
            source_label: plan.label.clone(),
            error: None,
            hint: None,
            output_path: None,
        };
        let snapshot = slot.state.clone();
        (generation, child_slot, snapshot)
    };
    // Acquire the counter guard only after dropping the slot lock above (the
    // guard takes the same mutex; calling it while still locked would deadlock).
    // It is moved into the spawned future and drops when the pipeline ends.
    let pipeline_guard = PipelineGuard::new(state, generation);

    hide_record_select(app);
    hide_record_preview(app);
    hide_record_start(app);
    crate::windows::hide_picker(app);
    crate::windows::hide_toolbar(app);
    state.selection.set_record_active(true);
    allow_asset_dir(app, &plan.output_dir);
    show_record_bar(
        app,
        &plan.source.bounds,
        plan.settings.show_status_capsule,
        plan.settings.show_recording_frame,
    );
    emit_record_state(app, &snapshot);
    let session_id = plan.session_id.clone();
    state.log.info(&format!(
        "record: starting session {session_id} source={} id={} ({}) at ({}, {}) {}x{} -> {}x{}@{}",
        plan.source.kind,
        plan.source.id,
        plan.label,
        plan.source.bounds.x,
        plan.source.bounds.y,
        plan.source.bounds.width,
        plan.source.bounds.height,
        plan.width,
        plan.height,
        plan.settings.fps
    ));
    // Finish arming: from here on stop/hotkey may cancel the countdown. If a
    // settings reset/exit raced with the UI work above, abort cleanly instead
    // of spawning a pipeline that would emit a stale countdown.
    let armed = {
        let mut slot = lock(&state.record.slot);
        let still_owned = slot.generation == generation
            && slot.state.status == "countdown"
            && !slot.force_abort
            && !slot.shutting_down
            && !slot.stop_requested;
        slot.starting = false;
        still_owned
    };
    if !armed {
        hide_record_bar(app);
        state.selection.set_record_active(false);
        drop(pipeline_guard);
        return Err(RecordError::new("录制启动已取消。", "请重新开始录制。"));
    }
    let pipeline_app = app.clone();
    let pipeline_state = state.clone();
    let pipeline_plan = plan.clone();
    tauri::async_runtime::spawn(async move {
        let _guard = pipeline_guard;
        run_pipeline(
            pipeline_app,
            pipeline_state,
            pipeline_plan,
            generation,
            child_slot,
        )
        .await;
    });
    Ok(session_id)
}

struct StartedCapture {
    raw_path: PathBuf,
    raw_log: PathBuf,
    temp_dir: PathBuf,
    recording_started: Instant,
    created_at: u64,
    tracker: MouseTracker,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum AudioSourceKind {
    System,
    Microphone,
}

impl AudioSourceKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::System => "system",
            Self::Microphone => "microphone",
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::System => "系统声音",
            Self::Microphone => "麦克风",
        }
    }
}

/// The v25 capture decision: independent system-audio and microphone toggles.
/// The legacy `audioMode` field is intentionally not consulted.
fn planned_audio_sources(settings: &RecordSettings) -> Vec<AudioSourceKind> {
    let mut sources = Vec::with_capacity(2);
    if settings.system_audio_enabled {
        sources.push(AudioSourceKind::System);
    }
    if settings.microphone_enabled {
        sources.push(AudioSourceKind::Microphone);
    }
    sources
}

fn audio_track_filename(kind: AudioSourceKind) -> &'static str {
    match kind {
        AudioSourceKind::System => "audio-system.wav",
        AudioSourceKind::Microphone => "audio-mic.wav",
    }
}

struct AudioTrackRuntime {
    kind: AudioSourceKind,
    path: PathBuf,
    receiver: Option<mpsc::Receiver<Result<AudioRecorder, String>>>,
    starter: Option<JoinHandle<()>>,
    recorder: Option<AudioRecorder>,
    delay_ms: u64,
    finished: bool,
    warning: Option<String>,
    result: Option<Result<u64, String>>,
}

#[derive(Debug, Clone)]
struct ValidAudioTrack {
    kind: AudioSourceKind,
    path: PathBuf,
    delay_ms: u64,
}

struct MuxAttempt {
    wav: PathBuf,
    delay_ms: u64,
    mode: &'static str,
}

#[derive(Debug)]
enum LoopExit {
    Stop,
    Abort,
    EarlyExit(String),
}

fn abandon_requested(state: &Arc<AppState>, generation: u64) -> bool {
    let slot = lock(&state.record.slot);
    slot.generation != generation || slot.force_abort || slot.shutting_down
}

fn cleanup_temp_dir(temp_dir: &Path) {
    let _ = fs::remove_dir_all(temp_dir);
}

/// Marks the current generation idle after an abort. A stale pipeline (whose
/// generation was already replaced by `record_stop`/`record_start`) leaves the
/// new owner's state, bar and preview alone.
fn finish_abort_idle(app: &AppHandle, state: &Arc<AppState>, generation: u64) {
    let snapshot = {
        let mut slot = lock(&state.record.slot);
        if slot.generation != generation {
            return;
        }
        slot.active_child = None;
        slot.state = RecordRuntimeState::idle();
        let snapshot = slot.state.clone();
        state.selection.set_record_active(false);
        (snapshot, slot.shutting_down)
    };
    if !snapshot.1 {
        hide_record_bar(app);
        emit_record_state(app, &snapshot.0);
    }
}

fn finish_record_error(
    app: &AppHandle,
    state: &Arc<AppState>,
    generation: u64,
    error: RecordError,
    elapsed_ms: u64,
) {
    let snapshot = {
        let mut slot = lock(&state.record.slot);
        if slot.generation != generation {
            return;
        }
        slot.active_child = None;
        let previous = slot.state.clone();
        slot.state = RecordRuntimeState {
            status: "error".to_string(),
            session_id: previous.session_id,
            elapsed_ms,
            progress: None,
            remaining_ms: None,
            source_label: previous.source_label,
            error: Some(error.error.clone()),
            hint: error.hint.clone(),
            output_path: None,
        };
        state.selection.set_record_active(false);
        (slot.state.clone(), slot.shutting_down)
    };
    hide_record_bar(app);
    if !snapshot.1 {
        emit_record_state(app, &snapshot.0);
    }
    state.log.warn(&format!(
        "record: session failed: {} ({})",
        error.error,
        error.hint.as_deref().unwrap_or("")
    ));
}

fn start_capture_resources(
    plan: &StartPlan,
    child_slot: &Arc<Mutex<Option<Child>>>,
    log: &Logger,
) -> Result<StartedCapture, RecordError> {
    let own_temp_name = format!(".lexora-tmp-{}", plan.session_id);
    let _ = cleanup_stale_temp_dirs(&plan.output_dir, Some(&own_temp_name));
    let temp_dir = plan.output_dir.join(&own_temp_name);
    let _ = fs::remove_dir_all(&temp_dir);
    fs::create_dir_all(&temp_dir).map_err(|error| {
        RecordError::new(
            "无法创建录屏临时文件夹。",
            format!("请检查输出文件夹权限（{error}）。"),
        )
    })?;
    let raw_path = temp_dir.join("raw.mp4");
    let raw_log = temp_dir.join("ffmpeg.log");
    let mut raw_encoder = detect_raw_h264_encoder(&plan.tool);
    if raw_encoder != H264RawEncoder::X264
        && !hardware_encoder_supports_target(
            &plan.tool,
            raw_encoder,
            plan.width,
            plan.height,
            plan.settings.fps,
            &plan.settings.quality,
        )
    {
        log.warn(&format!(
            "record: raw hardware encoder {} failed at {}x{}@{}; falling back to libx264",
            raw_encoder.codec(),
            plan.width,
            plan.height,
            plan.settings.fps
        ));
        raw_encoder = H264RawEncoder::X264;
    }
    let child = loop {
        let args = raw_capture_args_with_encoder(
            &plan.source.bounds,
            plan.width,
            plan.height,
            &plan.settings,
            &raw_path,
            raw_encoder,
        );
        match spawn_ffmpeg(&plan.tool, &args, true, &raw_log) {
            Ok(mut child) => {
                lower_process_priority(child.id());
                if raw_encoder != H264RawEncoder::X264 {
                    // Catch an immediate driver/encoder startup failure and
                    // transparently retry with the software encoder so the
                    // first recording does not end in an error.
                    let mut early_exit = false;
                    for _ in 0..8 {
                        std::thread::sleep(Duration::from_millis(40));
                        match child.try_wait() {
                            Ok(Some(status)) => {
                                log.warn(&format!(
                                    "record: raw hardware encoder {} exited during startup ({status}); retrying with libx264",
                                    raw_encoder.codec()
                                ));
                                early_exit = true;
                                break;
                            }
                            Ok(None) => {}
                            Err(_) => {
                                early_exit = true;
                                break;
                            }
                        }
                    }
                    if early_exit {
                        let _ = child.kill();
                        let _ = child.wait();
                        let _ = fs::remove_file(&raw_path);
                        raw_encoder = H264RawEncoder::X264;
                        continue;
                    }
                }
                break child;
            }
            Err(error) => {
                if raw_encoder != H264RawEncoder::X264 {
                    log.warn(&format!(
                        "record: raw hardware encoder {} could not start ({}); retrying with libx264",
                        raw_encoder.codec(),
                        error.error
                    ));
                    raw_encoder = H264RawEncoder::X264;
                    continue;
                }
                cleanup_temp_dir(&temp_dir);
                return Err(error);
            }
        }
    };
    log.info(&format!(
        "record: raw capture encoder={} target={}x{}@{} quality={}",
        raw_encoder.codec(),
        plan.width,
        plan.height,
        plan.settings.fps,
        plan.settings.quality
    ));
    *lock(child_slot) = Some(child);
    let recording_started = Instant::now();
    let created_at = now_epoch_ms();
    let tracker = start_mouse_tracker(plan.source.bounds);
    log.info(&format!(
        "record: gdigrab started for session {} in {}",
        plan.session_id,
        temp_dir.display()
    ));
    Ok(StartedCapture {
        raw_path,
        raw_log,
        temp_dir,
        recording_started,
        created_at,
        tracker,
    })
}

async fn run_ffmpeg_async(
    tool: FfmpegTool,
    args: Vec<String>,
    log_path: PathBuf,
    child_slot: Arc<Mutex<Option<Child>>>,
) -> Result<(), RecordError> {
    tauri::async_runtime::spawn_blocking(move || {
        run_ffmpeg_tracked(&tool, &args, &log_path, &child_slot)
    })
    .await
    .map_err(|error| {
        RecordError::new(
            "FFmpeg 后处理线程异常退出。",
            format!("请重试或重启程序（{error}）。"),
        )
    })?
}

/// One recording's complete lifecycle: countdown → gdigrab + audio capture →
/// graceful stop → mux → optional auto-focus → preview/session events. Every
/// early exit removes the temp directory and never touches completed files.
async fn run_pipeline(
    app: AppHandle,
    state: Arc<AppState>,
    plan: StartPlan,
    generation: u64,
    child_slot: Arc<Mutex<Option<Child>>>,
) {
    // ---------------------------------------------------------- countdown
    let total_ms = u64::from(plan.settings.countdown_secs) * 1000;
    if total_ms > 0 {
        let countdown_started = Instant::now();
        loop {
            let update = {
                let mut slot = lock(&state.record.slot);
                if slot.generation != generation
                    || slot.state.status != "countdown"
                    || slot.stop_requested
                    || slot.force_abort
                {
                    None
                } else {
                    let elapsed = countdown_started.elapsed().as_millis() as u64;
                    let remaining = total_ms.saturating_sub(elapsed);
                    let changed = slot.state.remaining_ms != Some(remaining) || remaining == 0;
                    if changed {
                        slot.state.remaining_ms = Some(remaining);
                    }
                    let snapshot = if changed {
                        Some(slot.state.clone())
                    } else {
                        None
                    };
                    Some((remaining, snapshot))
                }
            };
            let Some((remaining, snapshot)) = update else {
                finish_abort_idle(&app, &state, generation);
                return;
            };
            if let Some(snapshot) = snapshot {
                // Only emit when the slot actually changed (or hit zero).
                emit_record_state(&app, &snapshot);
            }
            if remaining == 0 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }
    if abandon_requested(&state, generation) {
        finish_abort_idle(&app, &state, generation);
        return;
    }

    // ------------------------------------------------- start gdigrab/mouse
    let started = {
        let plan_for_block = plan.clone();
        let child_for_block = child_slot.clone();
        let log = state.log.clone();
        match tauri::async_runtime::spawn_blocking(move || {
            start_capture_resources(&plan_for_block, &child_for_block, &log)
        })
        .await
        {
            Ok(Ok(started)) => started,
            Ok(Err(error)) => {
                finish_record_error(&app, &state, generation, error, 0);
                return;
            }
            Err(error) => {
                cleanup_temp_dir(
                    &plan
                        .output_dir
                        .join(format!(".lexora-tmp-{}", plan.session_id)),
                );
                finish_record_error(
                    &app,
                    &state,
                    generation,
                    RecordError::new(
                        "启动录制线程失败。",
                        format!("请重试或重启程序（{error}）。"),
                    ),
                    0,
                );
                return;
            }
        }
    };

    // A stop while gdigrab was starting may have cancelled the countdown
    // generation. Clean the just-started resources without touching the new
    // owner state.
    if abandon_requested(&state, generation) {
        kill_child_slot(&child_slot);
        let _ = started.tracker.stop();
        cleanup_temp_dir(&started.temp_dir);
        finish_abort_idle(&app, &state, generation);
        return;
    }

    let recording_snapshot = {
        let mut slot = lock(&state.record.slot);
        if slot.generation != generation || slot.stop_requested || slot.force_abort {
            None
        } else {
            slot.state.status = "recording".to_string();
            slot.state.elapsed_ms = 0;
            slot.state.remaining_ms = None;
            slot.state.error = None;
            slot.state.hint = None;
            Some(slot.state.clone())
        }
    };
    let Some(recording_snapshot) = recording_snapshot else {
        kill_child_slot(&child_slot);
        let _ = started.tracker.stop();
        cleanup_temp_dir(&started.temp_dir);
        finish_abort_idle(&app, &state, generation);
        return;
    };
    emit_record_state(&app, &recording_snapshot);
    state
        .log
        .info(&format!("record: session {} is recording", plan.session_id));

    let StartedCapture {
        raw_path,
        raw_log,
        temp_dir,
        recording_started,
        created_at,
        tracker,
    } = started;
    let mut tracker = Some(tracker);

    // Start each enabled audio source on its own helper thread. System loopback
    // and microphone are independent: both can run together, either can fail
    // without discarding the other, and both disabled records silent video.
    // Device setup happens off the async task so UI ticks and stop stay
    // responsive even when an endpoint takes a moment to initialize.
    let planned_audio = planned_audio_sources(&plan.settings);
    let mut tracks: Vec<AudioTrackRuntime> = Vec::with_capacity(planned_audio.len());
    for kind in planned_audio {
        let path = temp_dir.join(audio_track_filename(kind));
        let (sender, receiver) = mpsc::channel::<Result<AudioRecorder, String>>();
        let log = state.log.clone();
        let path_for_thread = path.clone();
        let mode = kind.as_str();
        let microphone = if kind == AudioSourceKind::Microphone {
            plan.settings.microphone_id.clone()
        } else {
            String::new()
        };
        match std::thread::Builder::new()
            .name(format!("lexora-record-audio-start-{}", kind.as_str()))
            .spawn(move || {
                let result = AudioRecorder::start(path_for_thread, mode, &microphone, log);
                let _ = sender.send(result);
            }) {
            Ok(starter) => tracks.push(AudioTrackRuntime {
                kind,
                path,
                receiver: Some(receiver),
                starter: Some(starter),
                recorder: None,
                delay_ms: 0,
                finished: false,
                warning: None,
                result: None,
            }),
            Err(error) => {
                let warning = format!(
                    "{}音频采集线程未启动，已继续录制视频：{error}",
                    kind.label()
                );
                state.log.warn(&format!("record: {warning}"));
                tracks.push(AudioTrackRuntime {
                    kind,
                    path,
                    receiver: None,
                    starter: None,
                    recorder: None,
                    delay_ms: 0,
                    finished: true,
                    warning: Some(warning),
                    result: None,
                });
            }
        }
    }
    let mut last_emit = Instant::now();
    #[allow(unused_assignments)]
    let mut exit = LoopExit::Stop;

    // ---------------------------------------------------- recording loop
    loop {
        for track in tracks.iter_mut() {
            if track.finished {
                continue;
            }
            let event = match track.receiver.as_ref() {
                Some(receiver) => receiver.try_recv(),
                None => {
                    track.finished = true;
                    continue;
                }
            };
            match event {
                Ok(Ok(recorder)) => {
                    track.recorder = Some(recorder);
                    track.delay_ms = recording_started.elapsed().as_millis() as u64;
                    track.finished = true;
                    track.receiver = None;
                }
                Ok(Err(error)) => {
                    let warning = format!(
                        "{}音频采集未启动，已继续录制视频：{error}",
                        track.kind.label()
                    );
                    state.log.warn(&format!("record: {warning}"));
                    track.warning = Some(warning);
                    track.finished = true;
                    track.receiver = None;
                }
                Err(mpsc::TryRecvError::Empty) => {}
                Err(mpsc::TryRecvError::Disconnected) => {
                    let warning = format!(
                        "{}音频采集线程提前结束，已继续录制视频。",
                        track.kind.label()
                    );
                    state.log.warn(&format!("record: {warning}"));
                    track.warning = Some(warning);
                    track.finished = true;
                    track.receiver = None;
                }
            }
        }

        let flags = {
            let slot = lock(&state.record.slot);
            (
                slot.generation,
                slot.stop_requested,
                slot.force_abort,
                slot.shutting_down,
                slot.state.status.clone(),
            )
        };
        if flags.0 != generation || flags.3 || flags.4 != "recording" {
            exit = LoopExit::Abort;
            break;
        }
        if flags.1 {
            exit = if flags.2 {
                LoopExit::Abort
            } else {
                LoopExit::Stop
            };
            break;
        }

        let child_state = {
            let mut guard = lock(&child_slot);
            match guard.as_mut() {
                Some(child) => match child.try_wait() {
                    Ok(Some(status)) => Some(Ok(status)),
                    Ok(None) => None,
                    Err(error) => Some(Err(error.to_string())),
                },
                None => Some(Err("FFmpeg 进程句柄已丢失。".to_string())),
            }
        };
        if let Some(child_state) = child_state {
            let flags = {
                let slot = lock(&state.record.slot);
                (slot.stop_requested, slot.force_abort, slot.shutting_down)
            };
            if flags.0 || flags.1 || flags.2 {
                exit = if flags.1 || flags.2 {
                    LoopExit::Abort
                } else {
                    LoopExit::Stop
                };
            } else {
                match child_state {
                    Ok(status) => {
                        exit = LoopExit::EarlyExit(format!(
                            "FFmpeg 编码进程提前退出（{}）。",
                            exit_status_text(status)
                        ));
                    }
                    Err(error) => {
                        exit = LoopExit::EarlyExit(format!("读取 FFmpeg 进程状态失败：{error}"));
                    }
                }
            }
            break;
        }

        let elapsed_ms = recording_started.elapsed().as_millis() as u64;
        if last_emit.elapsed() >= Duration::from_millis(250) {
            last_emit = Instant::now();
            let snapshot = {
                let mut slot = lock(&state.record.slot);
                if slot.generation == generation && slot.state.status == "recording" {
                    slot.state.elapsed_ms = elapsed_ms;
                    Some(slot.state.clone())
                } else {
                    None
                }
            };
            if let Some(snapshot) = snapshot {
                emit_record_state(&app, &snapshot);
            } else {
                exit = LoopExit::Abort;
                break;
            }
        }
        tokio::time::sleep(Duration::from_millis(40)).await;
    }

    // --------------------------------------- stop FFmpeg process cleanly
    let mut ffmpeg_graceful: Option<bool> = None;
    if matches!(exit, LoopExit::Stop) {
        // Enter processing before waiting for the encoder so the UI reacts
        // immediately when the user clicks stop / presses the hotkey.
        let elapsed = recording_started.elapsed().as_millis() as u64;
        let snapshot = {
            let mut slot = lock(&state.record.slot);
            if slot.generation == generation {
                slot.state.status = "processing".to_string();
                slot.state.elapsed_ms = elapsed;
                slot.state.remaining_ms = None;
                slot.state.progress = Some(8);
                slot.state.error = None;
                slot.state.hint = None;
                Some(slot.state.clone())
            } else {
                None
            }
        };
        if let Some(snapshot) = snapshot {
            emit_record_state(&app, &snapshot);
            // Stop immediately reveals the preview; rendering progress lives
            // inside that panel while the status capsule/border retire.
            show_record_preview(&app);
            hide_record_bar(&app);
        }
        let wrote = {
            let mut guard = lock(&child_slot);
            if let Some(child) = guard.as_mut() {
                if let Some(mut stdin) = child.stdin.take() {
                    stdin.write_all(b"q\n").and_then(|_| stdin.flush()).is_ok()
                } else {
                    false
                }
            } else {
                false
            }
        };
        if !wrote {
            state
                .log
                .warn("record: FFmpeg stdin was not writable; falling back to kill on stop");
        }
        let deadline = Instant::now() + Duration::from_secs(8);
        let mut exited_early = false;
        while Instant::now() < deadline {
            let finished = {
                let mut guard = lock(&child_slot);
                match guard.as_mut() {
                    Some(child) => match child.try_wait() {
                        Ok(Some(_)) => Some(true),
                        Ok(None) => Some(false),
                        Err(_) => Some(true),
                    },
                    None => None,
                }
            };
            match finished {
                Some(true) => {
                    exited_early = true;
                    break;
                }
                None => break,
                Some(false) => tokio::time::sleep(Duration::from_millis(40)).await,
            }
        }
        let mut guard = lock(&child_slot);
        if let Some(mut child) = guard.take() {
            if !exited_early {
                state
                    .log
                    .warn("record: FFmpeg did not stop within 8s; killing encoder");
                let _ = child.kill();
            }
            let status = child.wait();
            ffmpeg_graceful = Some(status.map(|status| status.success()).unwrap_or(false));
        } else {
            // Another owner (exit/reset) killed and took the process.
            ffmpeg_graceful = Some(false);
        }
    } else {
        // Early exit already reaped; abort paths may or may not have. Ensure no
        // encoder survives this session.
        kill_child_slot(&child_slot);
    }
    let video_elapsed_ms = recording_started.elapsed().as_millis() as u64;

    // ----------------------- finish audio init (if still pending) + stop all
    // Tracks whose startup result never arrived while recording are awaited in
    // one blocking worker (their device setup threads already run in parallel).
    let pending: Vec<(
        usize,
        mpsc::Receiver<Result<AudioRecorder, String>>,
        JoinHandle<()>,
    )> = tracks
        .iter_mut()
        .enumerate()
        .filter_map(|(index, track)| {
            if track.finished {
                return None;
            }
            let receiver = track.receiver.take();
            let starter = track.starter.take();
            match (receiver, starter) {
                (Some(receiver), Some(starter)) => Some((index, receiver, starter)),
                _ => None,
            }
        })
        .collect();
    if !pending.is_empty() {
        let waited = tauri::async_runtime::spawn_blocking(move || {
            pending
                .into_iter()
                .map(|(index, receiver, starter)| {
                    let result = receiver.recv_timeout(Duration::from_secs(7));
                    let _ = starter.join();
                    (index, result)
                })
                .collect::<Vec<_>>()
        })
        .await
        .unwrap_or_default();
        for (index, result) in waited {
            let Some(track) = tracks.get_mut(index) else {
                continue;
            };
            match result {
                Ok(Ok(recorder)) => {
                    track.recorder = Some(recorder);
                    track.delay_ms = recording_started.elapsed().as_millis() as u64;
                }
                Ok(Err(error)) => {
                    track.warning = Some(format!(
                        "{}音频采集未启动，已继续录制视频：{error}",
                        track.kind.label()
                    ));
                }
                Err(_) => {
                    track.warning = Some(format!(
                        "等待{}音频采集启动超时，已继续录制视频。",
                        track.kind.label()
                    ));
                }
            }
            track.finished = true;
        }
    }
    // Join startup helper handles for tracks whose result was consumed inside
    // the loop; those threads have already sent their result and are exiting.
    let remaining_starters: Vec<JoinHandle<()>> = tracks
        .iter_mut()
        .filter_map(|track| track.starter.take())
        .collect();
    if !remaining_starters.is_empty() {
        let _ = tauri::async_runtime::spawn_blocking(move || {
            for starter in remaining_starters {
                let _ = starter.join();
            }
        })
        .await;
    }

    let recorder_indices: Vec<usize> = tracks
        .iter()
        .enumerate()
        .filter(|(_, track)| track.recorder.is_some())
        .map(|(index, _)| index)
        .collect();
    let recorders: Vec<(usize, AudioRecorder)> = tracks
        .iter_mut()
        .enumerate()
        .filter_map(|(index, track)| track.recorder.take().map(|recorder| (index, recorder)))
        .collect();
    if !recorders.is_empty() {
        match tauri::async_runtime::spawn_blocking(move || {
            recorders
                .into_iter()
                .map(|(index, recorder)| (index, recorder.stop()))
                .collect::<Vec<_>>()
        })
        .await
        {
            Ok(results) => {
                for (index, result) in results {
                    if let Some(track) = tracks.get_mut(index) {
                        track.result = Some(result);
                    }
                }
            }
            Err(error) => {
                for index in recorder_indices {
                    if let Some(track) = tracks.get_mut(index) {
                        track.warning = Some(format!(
                            "停止{}音频采集线程失败，已继续录制视频：{error}",
                            track.kind.label()
                        ));
                    }
                }
            }
        }
    }
    let mut warnings: Vec<String> = Vec::new();
    let mut valid_audio: Vec<ValidAudioTrack> = Vec::new();
    for track in &mut tracks {
        if let Some(warning) = track.warning.take() {
            warnings.push(warning);
        }
        match track.result.take() {
            Some(Ok(frames)) if frames > 0 && file_has_content(&track.path) => {
                valid_audio.push(ValidAudioTrack {
                    kind: track.kind,
                    path: track.path.clone(),
                    delay_ms: track.delay_ms,
                });
            }
            Some(Ok(_)) => warnings.push(format!(
                "{}未采集到有效音频数据，已继续保留视频。",
                track.kind.label()
            )),
            Some(Err(error)) => warnings.push(format!(
                "{}音频采集失败，已继续保留视频：{error}",
                track.kind.label()
            )),
            None => {}
        }
    }
    for warning in &warnings {
        state.log.warn(&format!("record: {warning}"));
    }
    set_processing_progress(&app, &state, generation, 32);
    let telemetry = if let Some(tracker) = tracker.take() {
        match tauri::async_runtime::spawn_blocking(move || tracker.stop()).await {
            Ok(points) => points,
            Err(error) => {
                state
                    .log
                    .warn(&format!("record: mouse telemetry join failed: {error}"));
                Vec::new()
            }
        }
    } else {
        Vec::new()
    };

    // Abort/exit overrides error reporting: clean temp, never publish a
    // partially finished file and never emit state over a newer session.
    let aborted = {
        let slot = lock(&state.record.slot);
        matches!(exit, LoopExit::Abort)
            || slot.generation != generation
            || slot.force_abort
            || slot.shutting_down
            || slot.state.status != "processing" && matches!(exit, LoopExit::Stop)
    };
    if aborted {
        cleanup_temp_dir(&temp_dir);
        finish_abort_idle(&app, &state, generation);
        state.log.info(&format!(
            "record: session {} aborted; temp removed",
            plan.session_id
        ));
        return;
    }

    let log_tail = read_log_tail(&raw_log, 360);
    if let LoopExit::EarlyExit(reason) = &exit {
        cleanup_temp_dir(&temp_dir);
        let hint = if log_tail.is_empty() {
            "请确认录制来源仍可见、FFmpeg 可用，并查看应用日志后重试。".to_string()
        } else {
            format!("FFmpeg 输出：{log_tail}")
        };
        finish_record_error(
            &app,
            &state,
            generation,
            RecordError::new(reason.clone(), hint),
            video_elapsed_ms,
        );
        return;
    }
    if !ffmpeg_graceful.unwrap_or(false) || !file_has_content(&raw_path) {
        cleanup_temp_dir(&temp_dir);
        let reason = if ffmpeg_graceful == Some(false) {
            "FFmpeg 录制进程异常退出或未生成有效视频。"
        } else {
            "录制结束但未生成有效的视频文件。"
        };
        let hint = if log_tail.is_empty() {
            "请确认录制来源仍可见、FFmpeg 可用，并查看应用日志后重试。".to_string()
        } else {
            format!("FFmpeg 输出：{log_tail}")
        };
        finish_record_error(
            &app,
            &state,
            generation,
            RecordError::new(reason, hint),
            video_elapsed_ms,
        );
        return;
    }

    set_processing_progress(&app, &state, generation, 45);
    // ------------------------------------------------------------ mux audio
    // `warnings` already contains any per-source capture failures. Build mux
    // attempts from the sources that actually produced usable WAV data:
    //  - both valid: mix with FFmpeg amix first (delays compensated), then mux;
    //    if the double mix/mux fails, degrade to a single valid source;
    //  - one valid: mux that source;
    //  - none: keep the video-only raw file (intentional mute has no warning).
    let mut candidate_path = raw_path.clone();
    let mut effective_audio_mode = "mute".to_string();
    let mut attempts: Vec<MuxAttempt> = Vec::new();
    match valid_audio.as_slice() {
        [] => {}
        [only] => attempts.push(MuxAttempt {
            wav: only.path.clone(),
            delay_ms: only.delay_ms,
            mode: only.kind.as_str(),
        }),
        many => {
            let system = many
                .iter()
                .find(|track| track.kind == AudioSourceKind::System);
            let microphone = many
                .iter()
                .find(|track| track.kind == AudioSourceKind::Microphone);
            if let (Some(system), Some(microphone)) = (system, microphone) {
                let mixed_path = temp_dir.join("audio-mixed.wav");
                let mix_log = temp_dir.join("mix.log");
                let mix = mix_audio_args(
                    &system.path,
                    system.delay_ms,
                    &microphone.path,
                    microphone.delay_ms,
                    &mixed_path,
                );
                match run_ffmpeg_async(plan.tool.clone(), mix, mix_log, child_slot.clone()).await {
                    Ok(()) if file_has_content(&mixed_path) => {
                        attempts.push(MuxAttempt {
                            wav: mixed_path,
                            delay_ms: 0,
                            mode: "both",
                        });
                        attempts.push(MuxAttempt {
                            wav: system.path.clone(),
                            delay_ms: system.delay_ms,
                            mode: system.kind.as_str(),
                        });
                        attempts.push(MuxAttempt {
                            wav: microphone.path.clone(),
                            delay_ms: microphone.delay_ms,
                            mode: microphone.kind.as_str(),
                        });
                    }
                    Ok(()) => {
                        warnings
                            .push("双路音频混音未生成有效文件，将尝试保留单路声音。".to_string());
                        attempts.push(MuxAttempt {
                            wav: system.path.clone(),
                            delay_ms: system.delay_ms,
                            mode: system.kind.as_str(),
                        });
                        attempts.push(MuxAttempt {
                            wav: microphone.path.clone(),
                            delay_ms: microphone.delay_ms,
                            mode: microphone.kind.as_str(),
                        });
                    }
                    Err(error) => {
                        if abandon_requested(&state, generation) {
                            cleanup_temp_dir(&temp_dir);
                            finish_abort_idle(&app, &state, generation);
                            return;
                        }
                        warnings.push(format!(
                            "双路音频混音失败，将尝试保留单路声音：{}",
                            error.error
                        ));
                        attempts.push(MuxAttempt {
                            wav: system.path.clone(),
                            delay_ms: system.delay_ms,
                            mode: system.kind.as_str(),
                        });
                        attempts.push(MuxAttempt {
                            wav: microphone.path.clone(),
                            delay_ms: microphone.delay_ms,
                            mode: microphone.kind.as_str(),
                        });
                    }
                }
            } else {
                for track in many {
                    attempts.push(MuxAttempt {
                        wav: track.path.clone(),
                        delay_ms: track.delay_ms,
                        mode: track.kind.as_str(),
                    });
                }
            }
        }
    }
    let first_attempt_is_both = attempts
        .first()
        .map(|attempt| attempt.mode == "both")
        .unwrap_or(false);
    let mut first_attempt_error: Option<String> = None;
    let mut later_attempt_error: Option<String> = None;
    for (index, attempt) in attempts.iter().enumerate() {
        let muxed_path = temp_dir.join(format!("muxed-{index}.mp4"));
        let log_path = temp_dir.join(format!("mux-{index}.log"));
        let args = mux_args(&raw_path, &attempt.wav, &muxed_path, attempt.delay_ms);
        match run_ffmpeg_async(plan.tool.clone(), args, log_path, child_slot.clone()).await {
            Ok(()) if file_has_content(&muxed_path) => {
                if index > 0 && first_attempt_is_both {
                    let detail = first_attempt_error
                        .clone()
                        .unwrap_or_else(|| "未生成有效文件".to_string());
                    let label = match attempt.mode {
                        "system" => "系统",
                        "microphone" => "麦克风",
                        _ => "单路",
                    };
                    warnings.push(format!("双路音频混流失败，已保留{label}声音：{detail}"));
                }
                candidate_path = muxed_path;
                effective_audio_mode = attempt.mode.to_string();
                break;
            }
            Ok(()) => {
                let message = "音频混流未生成有效文件。".to_string();
                if index == 0 {
                    first_attempt_error = Some(message);
                } else {
                    later_attempt_error = Some(message);
                }
            }
            Err(error) => {
                if abandon_requested(&state, generation) {
                    cleanup_temp_dir(&temp_dir);
                    finish_abort_idle(&app, &state, generation);
                    return;
                }
                if index == 0 {
                    first_attempt_error = Some(error.error);
                } else {
                    later_attempt_error = Some(error.error);
                }
            }
        }
    }
    if effective_audio_mode == "mute" && !attempts.is_empty() {
        let detail = if first_attempt_is_both {
            first_attempt_error
                .or(later_attempt_error)
                .unwrap_or_else(|| "未生成有效文件".to_string())
        } else {
            first_attempt_error
                .or(later_attempt_error)
                .unwrap_or_else(|| "未生成有效文件".to_string())
        };
        warnings.push(format!("音频混流失败，已保留无声音视频：{detail}"));
    }
    if abandon_requested(&state, generation) {
        cleanup_temp_dir(&temp_dir);
        finish_abort_idle(&app, &state, generation);
        return;
    }

    set_processing_progress(&app, &state, generation, 58);
    // --------------------------------------------------------- auto-focus
    let mut final_candidate = candidate_path.clone();
    let mut auto_focused = false;
    if plan.settings.auto_focus && !telemetry.is_empty() {
        set_processing_progress(&app, &state, generation, 68);
        let zoom = focus_zoom(&plan.settings.focus_strength);
        let smoothed = smooth_telemetry(&telemetry, 6);
        if let Some(mut filter) = build_focus_filter(
            &smoothed,
            video_elapsed_ms.max(1),
            zoom,
            plan.width,
            plan.height,
            plan.settings.fps,
        ) {
            append_click_effects(&mut filter, &smoothed, plan.width, plan.height);
            let focused_path = temp_dir.join("focused.mp4");
            let args = focus_args_with_encoder(
                &candidate_path,
                &focused_path,
                &filter,
                &plan.settings.quality,
                plan.focus_encoder,
                plan.width,
                plan.height,
                plan.settings.fps,
            );
            match run_ffmpeg_async(
                plan.tool.clone(),
                args,
                temp_dir.join("focus.log"),
                child_slot.clone(),
            )
            .await
            {
                Ok(()) if file_has_content(&focused_path) => {
                    final_candidate = focused_path;
                    auto_focused = true;
                }
                Ok(()) => {
                    warnings.push("自动聚焦未生成有效文件，已保留未聚焦成片。".to_string());
                }
                Err(error) => {
                    if abandon_requested(&state, generation) {
                        cleanup_temp_dir(&temp_dir);
                        finish_abort_idle(&app, &state, generation);
                        return;
                    }
                    warnings.push(format!("自动聚焦失败，已保留未聚焦成片：{}", error.error));
                }
            }
        }
    }
    if abandon_requested(&state, generation) {
        cleanup_temp_dir(&temp_dir);
        finish_abort_idle(&app, &state, generation);
        return;
    }

    set_processing_progress(&app, &state, generation, 90);
    // ------------------------------------------------------ publish final file
    let stamp = timestamp_now_compact();
    let base_name = format!("Lexora-record-{stamp}");
    let final_path = unique_output_path(&plan.output_dir, &base_name, "mp4");
    if let Err(error) = move_into_place(&final_candidate, &final_path) {
        cleanup_temp_dir(&temp_dir);
        let hint = if log_tail.is_empty() {
            format!("请检查输出文件夹权限后重试（{error}）。")
        } else {
            format!("FFmpeg 输出：{log_tail}")
        };
        finish_record_error(
            &app,
            &state,
            generation,
            RecordError::new("保存录制视频失败。", hint),
            video_elapsed_ms,
        );
        return;
    }
    cleanup_temp_dir(&temp_dir);
    set_processing_progress(&app, &state, generation, 96);

    let tool_for_probe = plan.tool.clone();
    let path_for_probe = final_path.clone();
    let probe =
        tauri::async_runtime::spawn_blocking(move || probe_media(&tool_for_probe, &path_for_probe))
            .await
            .unwrap_or(None);
    let duration_ms = probe
        .as_ref()
        .map(|media| media.duration_ms)
        .filter(|value| *value > 0)
        .unwrap_or(video_elapsed_ms.max(1));
    let (width, height, fps) = match probe {
        Some(media) => (
            media.width.max(2),
            media.height.max(2),
            if media.fps >= 1 {
                media.fps
            } else {
                plan.settings.fps
            },
        ),
        None => (plan.width, plan.height, plan.settings.fps),
    };
    let size_bytes = fs::metadata(&final_path)
        .map(|meta| meta.len())
        .unwrap_or(0);
    let name = final_path
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| format!("{base_name}.mp4"));
    let session = RecordSession {
        id: plan.session_id.clone(),
        path: plain_path(&final_path),
        raw_path: None,
        name,
        created_at,
        duration_ms,
        width,
        height,
        fps,
        size_bytes,
        source_kind: plan.settings.source_kind.clone(),
        source_label: plan.label.clone(),
        audio_mode: effective_audio_mode.clone(),
        auto_focused,
        edited_from: None,
        error: if warnings.is_empty() {
            None
        } else {
            Some(warnings.join("；"))
        },
    };

    // Publish last/session maps and the finished state atomically. A stop
    // request waiting in `stop_and_wait` polls these fields.
    let finished_snapshot = {
        let mut slot = lock(&state.record.slot);
        if slot.generation != generation {
            drop(slot);
            let _ = fs::remove_file(&final_path);
            return;
        }
        slot.active_child = None;
        slot.last_session = Some(session.clone());
        slot.sessions.insert(session.id.clone(), session.clone());
        slot.state = RecordRuntimeState {
            status: "finished".to_string(),
            session_id: Some(session.id.clone()),
            elapsed_ms: session.duration_ms,
            progress: None,
            remaining_ms: None,
            source_label: session.source_label.clone(),
            error: None,
            hint: None,
            output_path: Some(session.path.clone()),
        };
        slot.stop_requested = false;
        slot.force_abort = false;
        slot.state.clone()
    };
    state.selection.set_record_active(false);
    show_record_preview(&app);
    hide_record_bar(&app);
    emit_record_session_ready(&app, &session);
    emit_record_state(&app, &finished_snapshot);
    crate::tray::refresh(&app);
    state.log.info(&format!(
        "record: session {} finished {} ({} bytes, {} ms, {}x{}@{}fps, auto_focused={}, warning={})",
        session.id,
        session.path,
        session.size_bytes,
        session.duration_ms,
        session.width,
        session.height,
        session.fps,
        session.auto_focused,
        session.error.as_deref().unwrap_or("")
    ));
}

/// Stops gracefully (writes `q\n` to FFmpeg's stdin, waits up to 8s, then
/// kills) and waits for the pipeline to publish the finished session. During
/// countdown it cancels immediately and returns `Ok(None)`.
async fn stop_and_wait(
    app: &AppHandle,
    state: &Arc<AppState>,
) -> Result<Option<RecordSession>, RecordError> {
    enum StopAction {
        Noop,
        Cancel(RecordRuntimeState),
        Wait(String),
    }
    // Decide and mutate under one lock: a stop racing with the pipeline's
    // countdown→recording transition can never be misclassified as "already
    // idle" while a recording continues in the background.
    let action = {
        let mut slot = lock(&state.record.slot);
        if slot.starting {
            return Err(RecordError::new(
                "录制正在启动，请稍候。",
                "请等待倒计时开始后再停止录制。",
            ));
        }
        match slot.state.status.as_str() {
            "countdown" => {
                slot.generation = slot.generation.wrapping_add(1);
                slot.stop_requested = true;
                slot.active_child = None;
                slot.state = RecordRuntimeState::idle();
                StopAction::Cancel(slot.state.clone())
            }
            "recording" | "processing" => {
                slot.stop_requested = true;
                StopAction::Wait(slot.state.session_id.clone().unwrap_or_default())
            }
            _ => StopAction::Noop,
        }
    };
    match action {
        StopAction::Noop => Err(RecordError::new(
            "当前没有正在进行的录制。",
            "请先开始录制，再点击停止。",
        )),
        StopAction::Cancel(snapshot) => {
            state.selection.set_record_active(false);
            hide_record_bar(app);
            emit_record_state(app, &snapshot);
            Ok(None)
        }
        StopAction::Wait(session_id) => {
            // React immediately: the preview hosts the rendering progress.
            hide_record_bar(app);
            show_record_preview(app);
            let deadline = Instant::now() + Duration::from_secs(180);
            loop {
                tokio::time::sleep(Duration::from_millis(50)).await;
                let snapshot = {
                    let slot = lock(&state.record.slot);
                    (slot.state.clone(), slot.sessions.get(&session_id).cloned())
                };
                if !matches!(snapshot.0.status.as_str(), "recording" | "processing") {
                    if snapshot.0.status == "finished" {
                        if let Some(session) = snapshot.1 {
                            if session.id == session_id {
                                return Ok(Some(session));
                            }
                        }
                    }
                    if snapshot.0.status == "error"
                        && snapshot.0.session_id.as_deref() == Some(session_id.as_str())
                    {
                        return Err(RecordError {
                            error: snapshot.0.error.unwrap_or_else(|| "录制失败。".to_string()),
                            hint: snapshot.0.hint,
                        });
                    }
                    return Ok(None);
                }
                if Instant::now() >= deadline {
                    return Err(RecordError::new(
                        "等待录制完成超时。",
                        "请稍后查看输出文件夹；若仍无成片请重新录制。",
                    ));
                }
            }
        }
    }
}

/// Cancels any active countdown/recording/processing and kills all FFmpeg
/// children. Called by `reset_settings`; finished recordings stay on disk and
/// the last-session pointer is preserved unless a new recording has finished.
pub fn abort_active(app: &AppHandle) {
    let Some(state) = app.try_state::<Arc<AppState>>() else {
        return;
    };
    let (children, snapshot, was_active) = {
        let mut slot = lock(&state.record.slot);
        slot.pending_region = None;
        let phase = slot.state.status.clone();
        let was_active =
            slot.starting || matches!(phase.as_str(), "countdown" | "recording" | "processing");
        let mut children = Vec::new();
        if let Some(handle) = slot.active_child.take() {
            children.push(handle);
        }
        children.append(&mut slot.aux_children);
        let mut snapshot = None;
        if was_active {
            slot.generation = slot.generation.wrapping_add(1);
            slot.stop_requested = true;
            slot.force_abort = true;
            if phase != "idle" {
                slot.state = RecordRuntimeState::idle();
                snapshot = Some(slot.state.clone());
            }
        }
        (children, snapshot, was_active)
    };
    for handle in children {
        kill_child_slot(&handle);
    }
    state.selection.set_record_active(false);
    hide_record_bar(app);
    hide_record_select(app);
    hide_record_preview(app);
    if let Some(snapshot) = snapshot {
        emit_record_state(app, &snapshot);
    }
    if was_active {
        state
            .log
            .info("record: active session aborted (settings reset)");
    }
}

/// Normal exit path: exits the hotkey message loop, kills every FFmpeg child
/// (also covered by the Job Object if the process crashes) and waits briefly
/// for pipelines to remove their temporary directories.
pub fn shutdown(app: &AppHandle) {
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{PostThreadMessageW, WM_QUIT};
    let thread_id = HOTKEY_THREAD_ID.swap(0, Ordering::SeqCst);
    if thread_id != 0 {
        unsafe {
            let _ = PostThreadMessageW(thread_id, WM_QUIT, WPARAM(0), LPARAM(0));
        }
    }
    let Some(state) = app.try_state::<Arc<AppState>>() else {
        return;
    };
    let mut children = Vec::new();
    {
        let mut slot = lock(&state.record.slot);
        slot.shutting_down = true;
        slot.stop_requested = true;
        slot.force_abort = true;
        if matches!(
            slot.state.status.as_str(),
            "countdown" | "recording" | "processing"
        ) {
            slot.generation = slot.generation.wrapping_add(1);
        }
        if let Some(handle) = slot.active_child.take() {
            children.push(handle);
        }
        children.append(&mut slot.aux_children);
    }
    for handle in children {
        kill_child_slot(&handle);
    }
    state.selection.set_record_active(false);
    let deadline = Instant::now() + Duration::from_millis(1_600);
    while Instant::now() < deadline {
        if lock(&state.record.slot).active_pipelines == 0 {
            break;
        }
        std::thread::sleep(Duration::from_millis(30));
    }
    hide_record_bar(app);
    hide_record_select(app);
    hide_record_preview(app);
    state.log.info("record: shutdown cleanup finished");
}

// ---------------------------------------------------------------------------
// Output paths, temporary directories, asset scope
// ---------------------------------------------------------------------------

fn record_output_dir(paths: &crate::paths::AppPaths, settings: &RecordSettings) -> PathBuf {
    let trimmed = settings.output_dir.trim();
    if trimmed.is_empty() {
        paths.data_dir.join("recordings")
    } else {
        let configured = PathBuf::from(trimmed);
        if configured.is_absolute() {
            configured
        } else {
            paths.data_dir.join(configured)
        }
    }
}

fn allow_asset_dir(app: &AppHandle, dir: &Path) {
    let scope_dir = fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
    if let Err(error) = app.asset_protocol_scope().allow_directory(&scope_dir, true) {
        if let Some(state) = app.try_state::<Arc<AppState>>() {
            state.log.warn(&format!(
                "record: could not allow asset directory {}: {error}",
                scope_dir.display()
            ));
        }
    }
}

/// Removes only our own `.lexora-tmp-*` directories. `keep_name` protects the
/// current session when called just before starting another one. Completed
/// MP4 files in `dir` are never touched.
fn cleanup_stale_temp_dirs(dir: &Path, keep_name: Option<&str>) -> usize {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    let mut removed = 0;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.starts_with(".lexora-tmp-") {
            continue;
        }
        if keep_name == Some(name.as_str()) {
            continue;
        }
        let path = entry.path();
        if path.is_dir() && fs::remove_dir_all(&path).is_ok() {
            removed += 1;
        }
    }
    removed
}

fn file_has_content(path: &Path) -> bool {
    fs::metadata(path)
        .map(|meta| meta.is_file() && meta.len() > 0)
        .unwrap_or(false)
}

fn move_into_place(from: &Path, to: &Path) -> std::io::Result<()> {
    match fs::rename(from, to) {
        Ok(()) => Ok(()),
        Err(rename_error) => {
            fs::copy(from, to)?;
            fs::remove_file(from).map_err(|_| rename_error)?;
            Ok(())
        }
    }
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

fn new_session_id() -> String {
    let counter = SESSION_COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("rec-{}-{counter}", now_epoch_ms())
}

/// Local-time filename component `YYYYMMDD-HHMMSS`.
fn timestamp_now_compact() -> String {
    use windows::Win32::Foundation::SYSTEMTIME;
    use windows::Win32::System::SystemInformation::GetLocalTime;
    let time: SYSTEMTIME = unsafe { GetLocalTime() };
    format_compact_timestamp(&time)
}

fn format_compact_timestamp(time: &windows::Win32::Foundation::SYSTEMTIME) -> String {
    format!(
        "{:04}{:02}{:02}-{:02}{:02}{:02}",
        time.wYear, time.wMonth, time.wDay, time.wHour, time.wMinute, time.wSecond
    )
}

/// Picks a non-existing `<stem>.<ext>`, then `<stem>-2.<ext>`, `-3`…
/// (`same_directory` is always the provided directory). Unit-tested with a
/// temporary directory; filenames never overwrite an earlier recording/edit.
fn unique_output_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let ext = ext.trim_start_matches('.');
    let first = dir.join(format!("{stem}.{ext}"));
    if !first.exists() {
        return first;
    }
    for suffix in 2u32..10_000 {
        let candidate = dir.join(format!("{stem}-{suffix}.{ext}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    // Astronomically unlikely; still avoid overwriting by adding epoch ms.
    dir.join(format!("{stem}-{}-{ext}", now_epoch_ms(), ext = ext))
}

/// Strip the Win32 extended-length prefix from paths returned to the UI and
/// asset protocol. The underlying files are still accessed through the
/// canonical path internally.
fn plain_path(path: &Path) -> String {
    let text = path.to_string_lossy();
    text.strip_prefix(r"\\?\").unwrap_or(&text).to_string()
}

fn normalize_path_for_compare(path: &str) -> String {
    let candidate = PathBuf::from(path);
    let resolved = fs::canonicalize(&candidate).unwrap_or(candidate);
    let text = resolved.to_string_lossy().replace('/', "\\");
    if cfg!(windows) {
        text.to_ascii_lowercase()
    } else {
        text
    }
}

// ---------------------------------------------------------------------------
// Monitor enumeration / region geometry (pure helpers tested)
// ---------------------------------------------------------------------------

/// User-facing display name: prefer the EDID friendly model name, otherwise
/// turn a raw Windows device like `\\.\DISPLAY2` into `显示器 2` instead of
/// showing the device path in the capsule.
fn friendly_monitor_name(friendly: Option<&str>, device: Option<&str>, index: usize) -> String {
    if let Some(name) = friendly.map(str::trim).filter(|name| {
        let lower = name.to_ascii_lowercase();
        !name.is_empty()
            && !lower.starts_with("unknown monitor")
            && !lower.starts_with("generic pnp monitor")
    }) {
        return name.to_string();
    }
    let raw = device.map(str::trim).unwrap_or("");
    if let Some(number) = raw.rsplit_once("DISPLAY").map(|(_, tail)| tail).filter(|tail| {
        !tail.is_empty() && tail.chars().all(|character| character.is_ascii_digit())
    }) {
        return format!("显示器 {number}");
    }
    if !raw.is_empty() {
        return raw.to_string();
    }
    format!("显示器 {}", index + 1)
}

/// Bounding rectangle of the whole virtual desktop in physical pixels.
fn virtual_desktop_bounds(monitors: &[MonitorInfo]) -> Option<SourceBounds> {
    let first = monitors.first()?;
    let mut left = i64::from(first.x);
    let mut top = i64::from(first.y);
    let mut right = left + i64::from(first.width);
    let mut bottom = top + i64::from(first.height);
    for monitor in monitors.iter().skip(1) {
        let x = i64::from(monitor.x);
        let y = i64::from(monitor.y);
        left = left.min(x);
        top = top.min(y);
        right = right.max(x + i64::from(monitor.width));
        bottom = bottom.max(y + i64::from(monitor.height));
    }
    if right <= left || bottom <= top {
        return None;
    }
    Some(SourceBounds {
        x: left.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32,
        y: top.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32,
        width: (right - left).clamp(1, i64::from(u32::MAX)) as u32,
        height: (bottom - top).clamp(1, i64::from(u32::MAX)) as u32,
    })
}

fn enumerate_monitors() -> Result<Vec<MonitorInfo>, RecordError> {
    let monitors = xcap::Monitor::all().map_err(|error| {
        RecordError::new(
            "无法枚举显示器。",
            format!("请确认系统允许屏幕捕获后重试（{error}）。"),
        )
    })?;
    let mut result = Vec::new();
    for (index, monitor) in monitors.iter().enumerate() {
        let width = monitor.width().unwrap_or(0);
        let height = monitor.height().unwrap_or(0);
        if width == 0 || height == 0 {
            continue;
        }
        let name = friendly_monitor_name(
            monitor.friendly_name().ok().as_deref(),
            monitor.name().ok().as_deref(),
            index,
        );
        let scale = monitor
            .scale_factor()
            .ok()
            .map(|value| value as f64)
            .filter(|value| value.is_finite() && *value > 0.1)
            .unwrap_or(1.0);
        result.push(MonitorInfo {
            id: format!("monitor-{index}"),
            name,
            x: monitor.x().unwrap_or(0),
            y: monitor.y().unwrap_or(0),
            width,
            height,
            scale_factor: scale,
            primary: monitor.is_primary().unwrap_or(false),
        });
    }
    if result.is_empty() {
        return Err(RecordError::new(
            "未检测到可用显示器。",
            "请确认显示器连接正常后重试。",
        ));
    }
    if !result.iter().any(|monitor| monitor.primary) {
        let index = result
            .iter()
            .position(|monitor| monitor.x == 0 && monitor.y == 0)
            .unwrap_or(0);
        result[index].primary = true;
    }
    Ok(result)
}

fn monitor_for_point(monitors: &[MonitorInfo], x: i32, y: i32) -> Option<MonitorInfo> {
    if let Some(monitor) = monitors.iter().find(|monitor| {
        i64::from(x) >= i64::from(monitor.x)
            && i64::from(x) < i64::from(monitor.x) + i64::from(monitor.width)
            && i64::from(y) >= i64::from(monitor.y)
            && i64::from(y) < i64::from(monitor.y) + i64::from(monitor.height)
    }) {
        return Some(monitor.clone());
    }
    // Cursor on a gap between monitors or off-screen: choose the nearest
    // rectangle by squared distance to its edge.
    monitors
        .iter()
        .min_by_key(|monitor| {
            let left = i64::from(monitor.x);
            let top = i64::from(monitor.y);
            let right = left + i64::from(monitor.width);
            let bottom = top + i64::from(monitor.height);
            let dx = if i64::from(x) < left {
                left - i64::from(x)
            } else if i64::from(x) > right {
                i64::from(x) - right
            } else {
                0
            };
            let dy = if i64::from(y) < top {
                top - i64::from(y)
            } else if i64::from(y) > bottom {
                i64::from(y) - bottom
            } else {
                0
            };
            dx.saturating_mul(dx).saturating_add(dy.saturating_mul(dy))
        })
        .cloned()
}

fn monitors_union(monitors: &[MonitorInfo]) -> Option<SourceBounds> {
    let first = monitors.first()?;
    let mut left = i64::from(first.x);
    let mut top = i64::from(first.y);
    let mut right = left + i64::from(first.width);
    let mut bottom = top + i64::from(first.height);
    for monitor in &monitors[1..] {
        left = left.min(i64::from(monitor.x));
        top = top.min(i64::from(monitor.y));
        right = right.max(i64::from(monitor.x) + i64::from(monitor.width));
        bottom = bottom.max(i64::from(monitor.y) + i64::from(monitor.height));
    }
    let width = (right - left).clamp(0, i64::from(u32::MAX)) as u32;
    let height = (bottom - top).clamp(0, i64::from(u32::MAX)) as u32;
    Some(SourceBounds {
        x: left.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32,
        y: top.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32,
        width,
        height,
    })
}

fn intersect_bounds(a: SourceBounds, b: SourceBounds) -> Option<SourceBounds> {
    let left = i64::from(a.x).max(i64::from(b.x));
    let top = i64::from(a.y).max(i64::from(b.y));
    let right = i64::from(a.right()).min(i64::from(b.right()));
    let bottom = i64::from(a.bottom()).min(i64::from(b.bottom()));
    if right <= left || bottom <= top {
        return None;
    }
    Some(SourceBounds {
        x: left.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32,
        y: top.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32,
        width: (right - left).clamp(0, i64::from(u32::MAX)) as u32,
        height: (bottom - top).clamp(0, i64::from(u32::MAX)) as u32,
    })
}

/// Parses `monitor-<index>` (also tolerates a bare numeric index for
/// hand-edited settings). An empty id selects the primary monitor elsewhere.
fn parse_monitor_index(raw: &str) -> Option<usize> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let rest = trimmed
        .strip_prefix("monitor-")
        .or_else(|| trimmed.strip_prefix("monitor_"))
        .or_else(|| trimmed.strip_prefix("monitor"))
        .unwrap_or(trimmed);
    if rest.is_empty() || !rest.chars().all(|character| character.is_ascii_digit()) {
        return None;
    }
    rest.parse::<usize>().ok()
}

/// Parses a `x,y,w,h` region id. Negative coordinates are allowed (secondary
/// monitors can sit left of / above the primary); size must be positive.
fn parse_region_id(raw: &str) -> Option<SourceBounds> {
    let parts: Vec<&str> = raw.trim().split(',').map(str::trim).collect();
    if parts.len() != 4 {
        return None;
    }
    let x = parts[0].parse::<i64>().ok()?;
    let y = parts[1].parse::<i64>().ok()?;
    let width = parts[2].parse::<i64>().ok()?;
    let height = parts[3].parse::<i64>().ok()?;
    if !(0..=i64::from(i32::MAX)).contains(&width) || !(0..=i64::from(i32::MAX)).contains(&height) {
        return None;
    }
    if x < i64::from(i32::MIN)
        || x > i64::from(i32::MAX)
        || y < i64::from(i32::MIN)
        || y > i64::from(i32::MAX)
    {
        return None;
    }
    Some(SourceBounds {
        x: x as i32,
        y: y as i32,
        width: width as u32,
        height: height as u32,
    })
}

/// Validates the overlay's global physical-pixel rectangle: it must intersect
/// the pending monitor and both requested and clamped rectangles must be at
/// least 64×64.
fn validate_region_selection(
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    origin_x: i32,
    origin_y: i32,
    monitor_width: u32,
    monitor_height: u32,
) -> Result<SourceBounds, RecordError> {
    if !x.is_finite() || !y.is_finite() || !width.is_finite() || !height.is_finite() {
        return Err(RecordError::plain("框选区域坐标无效。"));
    }
    let left = x.round() as i64;
    let top = y.round() as i64;
    let requested_width = width.round() as i64;
    let requested_height = height.round() as i64;
    if requested_width < MIN_REGION_SIDE as i64 || requested_height < MIN_REGION_SIDE as i64 {
        return Err(RecordError::new(
            "框选区域太小。",
            "请至少框选 64×64 像素的区域。",
        ));
    }
    let right = left.saturating_add(requested_width);
    let bottom = top.saturating_add(requested_height);
    let monitor = SourceBounds {
        x: origin_x,
        y: origin_y,
        width: monitor_width,
        height: monitor_height,
    };
    let requested = SourceBounds {
        x: left.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32,
        y: top.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32,
        width: (right - left).clamp(0, i64::from(u32::MAX)) as u32,
        height: (bottom - top).clamp(0, i64::from(u32::MAX)) as u32,
    };
    let clipped = intersect_bounds(requested, monitor).ok_or_else(|| {
        RecordError::new("框选区域不在桌面范围内。", "请在显示器范围内重新框选。")
    })?;
    if clipped.width < MIN_REGION_SIDE as u32 || clipped.height < MIN_REGION_SIDE as u32 {
        return Err(RecordError::new(
            "框选区域太小。",
            "请至少框选 64×64 像素的有效区域。",
        ));
    }
    Ok(clipped)
}

fn resolve_capture_source(settings: &RecordSettings) -> Result<ResolvedSource, RecordError> {
    let monitors = enumerate_monitors()?;
    let union = monitors_union(&monitors)
        .ok_or_else(|| RecordError::new("未检测到可用显示器。", "请确认显示器连接正常后重试。"))?;
    let kind = settings.source_kind.trim().to_ascii_lowercase();
    match kind.as_str() {
        "monitor" => {
            let raw_id = settings.source_id.trim();
            let index = if raw_id.is_empty() {
                monitors
                    .iter()
                    .position(|monitor| monitor.primary)
                    .unwrap_or(0)
            } else {
                parse_monitor_index(raw_id)
                    .filter(|index| *index < monitors.len())
                    .ok_or_else(|| {
                        RecordError::new(
                            "找不到所选显示器。",
                            "请重新选择录制显示器；显示器可能已断开。",
                        )
                    })?
            };
            let monitor = &monitors[index];
            let label = if monitor.name.trim().is_empty() {
                format!("显示器 {}", index + 1)
            } else {
                monitor.name.clone()
            };
            Ok(ResolvedSource {
                kind: "monitor".to_string(),
                id: monitor.id.clone(),
                label,
                bounds: SourceBounds {
                    x: monitor.x,
                    y: monitor.y,
                    width: monitor.width,
                    height: monitor.height,
                },
            })
        }
        "window" => {
            let raw_id = settings.source_id.trim();
            if raw_id.is_empty() {
                return Err(RecordError::new(
                    "尚未选择要录制的窗口。",
                    "请在设置页选择一个窗口或浏览器标签页窗口后重试。",
                ));
            }
            let windows = enumerate_windows();
            let window = windows
                .into_iter()
                .find(|window| window.id == raw_id)
                .ok_or_else(|| {
                    RecordError::new(
                        "找不到所选窗口，它可能已关闭、最小化或暂时不可见。",
                        "请重新选择录制窗口后重试。",
                    )
                })?;
            let raw_bounds = SourceBounds {
                x: window.x,
                y: window.y,
                width: window.width.max(0) as u32,
                height: window.height.max(0) as u32,
            };
            let bounds = intersect_bounds(raw_bounds, union)
                .filter(|bounds| bounds.width >= 64 && bounds.height >= 64)
                .ok_or_else(|| {
                    RecordError::new(
                        "所选窗口不在可见屏幕范围内。",
                        "请将窗口移回屏幕内并保持可见后重试。",
                    )
                })?;
            Ok(ResolvedSource {
                kind: "window".to_string(),
                id: window.id,
                label: window.title,
                bounds,
            })
        }
        "region" => {
            let raw = parse_region_id(settings.source_id.trim()).ok_or_else(|| {
                RecordError::new("框选区域无效。", "请在设置页重新框选录制区域。")
            })?;
            if raw.width < MIN_REGION_SIDE as u32 || raw.height < MIN_REGION_SIDE as u32 {
                return Err(RecordError::new(
                    "框选区域太小。",
                    "请至少框选 64×64 像素的区域。",
                ));
            }
            let bounds = intersect_bounds(raw, union)
                .filter(|bounds| bounds.width >= 64 && bounds.height >= 64)
                .ok_or_else(|| {
                    RecordError::new("框选区域不在可见屏幕范围内。", "请重新框选录制区域。")
                })?;
            let label = if settings.source_label.trim().is_empty() {
                format!("框选区域 {}×{}", raw.width, raw.height)
            } else {
                settings.source_label.trim().to_string()
            };
            Ok(ResolvedSource {
                kind: "region".to_string(),
                id: format!(
                    "{},{},{},{}",
                    bounds.x, bounds.y, bounds.width, bounds.height
                ),
                label,
                bounds,
            })
        }
        _ => Err(RecordError::new(
            "不支持的录制来源类型。",
            "请选择显示器、窗口或框选区域。",
        )),
    }
}

// ---------------------------------------------------------------------------
// Window + audio source enumeration
// ---------------------------------------------------------------------------

struct WindowEnumState {
    own_pid: u32,
    virtual_bounds: SourceBounds,
    windows: Vec<WindowInfo>,
}

unsafe extern "system" fn enum_window_proc(
    hwnd: windows::Win32::Foundation::HWND,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::core::BOOL {
    use windows::core::BOOL;
    let state = &mut *(lparam.0 as *mut WindowEnumState);
    if state.windows.len() >= 600 {
        return BOOL(1);
    }
    if let Some(info) = inspect_candidate_window(hwnd, state.own_pid, state.virtual_bounds) {
        state.windows.push(info);
    }
    BOOL(1)
}

fn enumerate_windows() -> Vec<WindowInfo> {
    use windows::Win32::Foundation::LPARAM;
    use windows::Win32::System::Threading::GetCurrentProcessId;
    use windows::Win32::UI::WindowsAndMessaging::EnumWindows;

    let monitors = enumerate_monitors().unwrap_or_default();
    let Some(virtual_bounds) = monitors_union(&monitors) else {
        return Vec::new();
    };
    let mut state = WindowEnumState {
        own_pid: unsafe { GetCurrentProcessId() },
        virtual_bounds,
        windows: Vec::new(),
    };
    unsafe {
        let _ = EnumWindows(
            Some(enum_window_proc),
            LPARAM(&mut state as *mut WindowEnumState as isize),
        );
    }
    state.windows
}

fn inspect_candidate_window(
    hwnd: windows::Win32::Foundation::HWND,
    own_pid: u32,
    virtual_bounds: SourceBounds,
) -> Option<WindowInfo> {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::Graphics::Dwm::{
        DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetWindowLongPtrW, GetWindowRect, GetWindowTextLengthW, GetWindowTextW,
        GetWindowThreadProcessId, IsIconic, IsWindowVisible, GWL_EXSTYLE, WS_EX_TOOLWINDOW,
    };
    if hwnd.0.is_null() {
        return None;
    }
    if unsafe { !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() } {
        return None;
    }
    let ex_style = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) } as u32;
    if ex_style & WS_EX_TOOLWINDOW.0 != 0 {
        return None;
    }
    let mut cloaked = 0u32;
    let cloaked_result = unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            &mut cloaked as *mut u32 as *mut core::ffi::c_void,
            std::mem::size_of::<u32>() as u32,
        )
    };
    if cloaked_result.is_ok() && cloaked != 0 {
        return None;
    }
    let title_length = unsafe { GetWindowTextLengthW(hwnd) };
    if title_length <= 0 {
        return None;
    }
    let mut title_buffer = vec![0u16; (title_length as usize + 1).min(2049)];
    let title_copied = unsafe { GetWindowTextW(hwnd, &mut title_buffer) };
    if title_copied <= 0 {
        return None;
    }
    let title = String::from_utf16_lossy(&title_buffer[..title_copied as usize])
        .trim()
        .to_string();
    if title.is_empty() {
        return None;
    }
    let mut class_buffer = [0u16; 256];
    let class_length = unsafe { GetClassNameW(hwnd, &mut class_buffer) };
    let class_name = if class_length > 0 {
        String::from_utf16_lossy(&class_buffer[..class_length as usize])
    } else {
        String::new()
    };
    if is_excluded_shell_class(&class_name) {
        return None;
    }
    let mut pid = 0u32;
    unsafe {
        GetWindowThreadProcessId(hwnd, Some(&mut pid as *mut u32));
    }
    if pid == 0 || pid == own_pid {
        return None;
    }
    let app = window_process_name(pid);
    if app.is_empty() || is_excluded_system_app(&app) {
        return None;
    }
    let mut outer = RECT::default();
    if unsafe { GetWindowRect(hwnd, &mut outer) }.is_err() {
        return None;
    }
    let mut frame = RECT::default();
    let frame_result = unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            &mut frame as *mut RECT as *mut core::ffi::c_void,
            std::mem::size_of::<RECT>() as u32,
        )
    };
    let rect = if frame_result.is_ok() && frame.right > frame.left && frame.bottom > frame.top {
        frame
    } else {
        outer
    };
    let raw = SourceBounds {
        x: rect.left,
        y: rect.top,
        width: (i64::from(rect.right) - i64::from(rect.left)).clamp(0, i64::from(u32::MAX)) as u32,
        height: (i64::from(rect.bottom) - i64::from(rect.top)).clamp(0, i64::from(u32::MAX)) as u32,
    };
    if raw.width < 64 || raw.height < 64 || raw.width > 32_768 || raw.height > 32_768 {
        return None;
    }
    let clipped = intersect_bounds(raw, virtual_bounds)?;
    if clipped.width < 64 || clipped.height < 64 {
        return None;
    }
    Some(WindowInfo {
        id: format!("{}", hwnd.0 as usize),
        title,
        app: app.clone(),
        kind: window_kind_for_app(&app).to_string(),
        x: clipped.x,
        y: clipped.y,
        width: clipped.width as i32,
        height: clipped.height as i32,
    })
}

fn window_process_name(pid: u32) -> String {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    if pid == 0 {
        return String::new();
    }
    unsafe {
        let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return String::new();
        };
        let mut buffer = [0u16; 1024];
        let mut size = buffer.len() as u32;
        let ok = QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_WIN32,
            PWSTR(buffer.as_mut_ptr()),
            &mut size,
        )
        .is_ok();
        let _ = CloseHandle(handle);
        if !ok || size == 0 {
            return String::new();
        }
        let path = String::from_utf16_lossy(&buffer[..size as usize]);
        Path::new(&path)
            .file_name()
            .map(|name| name.to_string_lossy().to_ascii_lowercase())
            .unwrap_or_default()
    }
}

fn is_excluded_shell_class(class_name: &str) -> bool {
    matches!(
        class_name,
        "Progman"
            | "WorkerW"
            | "Shell_TrayWnd"
            | "Shell_SecondaryTrayWnd"
            | "Windows.UI.Core.CoreWindow"
            | "MultitaskingViewFrame"
            | "ForegroundStaging"
            | "SysShadow"
            | "tooltips_class32"
    )
}

fn is_excluded_system_app(app: &str) -> bool {
    let lower = app.to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "shellexperiencehost.exe"
            | "startmenuexperiencehost.exe"
            | "searchhost.exe"
            | "searchapp.exe"
            | "textinputhost.exe"
            | "lockapp.exe"
            | "dwm.exe"
            | "csrss.exe"
            | "winlogon.exe"
            | "logonui.exe"
            | "lexora.exe"
    )
}

/// Browser classification is based on the process image name; the window title
/// is the current tab / page title exposed by that browser window.
fn window_kind_for_app(app: &str) -> &'static str {
    let lower = app.to_ascii_lowercase();
    let base = lower
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or(lower.as_str())
        .trim_end_matches(".exe");
    if matches!(
        base,
        "chrome"
            | "msedge"
            | "firefox"
            | "brave"
            | "opera"
            | "vivaldi"
            | "chromium"
            | "arc"
            | "floorp"
            | "librewolf"
            | "waterfox"
            | "zen"
    ) {
        "browser"
    } else {
        "window"
    }
}

fn enumerate_audio_sources() -> (
    Vec<AudioDeviceInfo>,
    Vec<AudioDeviceInfo>,
    Option<DefaultOutputInfo>,
) {
    use cpal::traits::{DeviceTrait, HostTrait};
    let host = cpal::default_host();
    let default_output_id = host
        .default_output_device()
        .and_then(|device| device.id().ok())
        .map(|id| id.to_string());
    let default_input_id = host
        .default_input_device()
        .and_then(|device| device.id().ok())
        .map(|id| id.to_string());
    let outputs = collect_audio_devices(host.output_devices().ok(), default_output_id.as_deref());
    let microphones = collect_audio_devices(host.input_devices().ok(), default_input_id.as_deref());
    let default_output = outputs
        .iter()
        .find(|device| device.is_default)
        .map(|device| DefaultOutputInfo {
            id: device.id.clone(),
            name: device.name.clone(),
        });
    (microphones, outputs, default_output)
}

fn collect_audio_devices<I: Iterator<Item = cpal::Device>>(
    devices: Option<I>,
    default_id: Option<&str>,
) -> Vec<AudioDeviceInfo> {
    use cpal::traits::DeviceTrait;
    let mut result = Vec::new();
    let mut seen = HashSet::new();
    let Some(devices) = devices else {
        return result;
    };
    for device in devices {
        let Ok(id) = device.id() else {
            continue;
        };
        let id = id.to_string();
        if id.is_empty() || !seen.insert(id.clone()) {
            continue;
        }
        let name = device
            .description()
            .map(|description| description.name().to_string())
            .unwrap_or_else(|_| device.to_string());
        result.push(AudioDeviceInfo {
            is_default: default_id == Some(id.as_str()),
            id,
            name,
        });
    }
    result
}

// ---------------------------------------------------------------------------
// FFmpeg discovery, media probing, argument builders and process helpers
// ---------------------------------------------------------------------------

/// Priority: explicit `record.ffmpegPath`, `LEXORA_FFMPEG`, then `ffmpeg` on
/// PATH. Surrounding double quotes are stripped so a pasted Explorer path with
/// spaces works.
fn configured_ffmpeg(settings: &RecordSettings) -> (String, &'static str) {
    let configured = settings.ffmpeg_path.trim().trim_matches('"');
    if !configured.trim().is_empty() {
        return (configured.trim().to_string(), "setting");
    }
    if let Ok(from_env) = std::env::var("LEXORA_FFMPEG") {
        let from_env = from_env.trim().trim_matches('"').trim().to_string();
        if !from_env.is_empty() {
            return (from_env, "environment");
        }
    }
    ("ffmpeg".to_string(), "path")
}

fn hidden_command(program: &str) -> Command {
    let mut command = Command::new(program);
    command.creation_flags(CREATE_NO_WINDOW);
    command
}

fn sanitize_tool_error(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    let line = text
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or("");
    line.chars()
        .map(|character| {
            if character.is_control() {
                ' '
            } else {
                character
            }
        })
        .take(240)
        .collect::<String>()
}

fn parse_ffmpeg_version(stdout: &str) -> Option<String> {
    let line = stdout.lines().next()?.trim();
    if line.is_empty() {
        return None;
    }
    let rest = line.strip_prefix("ffmpeg version ").unwrap_or(line);
    let token = rest.split_whitespace().next().unwrap_or(rest).trim();
    (!token.is_empty()).then(|| token.chars().take(120).collect())
}

/// Resolve the executable actually used so settings can display the real
/// ffmpeg.exe path (including the common `ffmpeg`-from-PATH case).
fn resolve_ffmpeg_program(program: &str) -> String {
    let trimmed = program.trim().trim_matches('"');
    let path = Path::new(trimmed);
    if path.is_file() {
        return path.to_string_lossy().into_owned();
    }
    if path.components().count() > 1 || path.is_absolute() {
        return trimmed.to_string();
    }
    if let Some(paths) = std::env::var_os("PATH") {
        let lower = trimmed.to_ascii_lowercase();
        let file_name = if lower.ends_with(".exe") {
            trimmed.to_string()
        } else {
            format!("{trimmed}.exe")
        };
        for directory in std::env::split_paths(&paths) {
            let candidate = directory.join(&file_name);
            if candidate.is_file() {
                return candidate.to_string_lossy().into_owned();
            }
        }
    }
    trimmed.to_string()
}

fn probe_ffmpeg(settings: &RecordSettings) -> Result<FfmpegTool, RecordError> {
    let (program, _source) = configured_ffmpeg(settings);
    let program = resolve_ffmpeg_program(&program);
    let missing_hint = "请在设置页点击「下载」自动安装，或将 FFmpeg 加入 PATH（也可设置环境变量 LEXORA_FFMPEG）。";
    let output = hidden_command(&program)
        .arg("-version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output();
    let output = match output {
        Ok(output) => output,
        Err(error) => {
            return Err(RecordError::new(
                format!("未找到可用的 FFmpeg（{program}）：{error}"),
                missing_hint,
            ));
        }
    };
    if !output.status.success() {
        let detail = if output.stderr.iter().any(|byte| !byte.is_ascii_whitespace()) {
            sanitize_tool_error(&output.stderr)
        } else {
            sanitize_tool_error(&output.stdout)
        };
        let error = if detail.is_empty() {
            format!("FFmpeg 无法运行（{program}）。")
        } else {
            format!("FFmpeg 无法运行（{program}）：{detail}")
        };
        return Err(RecordError::new(error, missing_hint));
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let version = parse_ffmpeg_version(&stdout);
    Ok(FfmpegTool {
        program: program.clone(),
        display_path: program,
        version,
    })
}

const FFMPEG_DOWNLOAD_URL: &str =
    "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0/ffmpeg-win32-x64.gz";

fn extract_ffmpeg_gz(archive: &Path, bin_dir: &Path) -> Result<PathBuf, String> {
    let file = File::open(archive).map_err(|error| format!("无法打开下载的压缩包：{error}"))?;
    let mut decoder = flate2::read::GzDecoder::new(std::io::BufReader::new(file));
    let temp = bin_dir.join("ffmpeg.exe.installing");
    let output = bin_dir.join("ffmpeg.exe");
    let mut out = File::create(&temp)
        .map_err(|error| format!("无法写入 FFmpeg 安装目录：{error}"))?;
    std::io::copy(&mut decoder, &mut out)
        .map_err(|error| format!("无法解压 ffmpeg.exe：{error}"))?;
    out.flush()
        .map_err(|error| format!("无法保存 ffmpeg.exe：{error}"))?;
    drop(out);
    if output.exists() {
        let _ = fs::remove_file(&output);
    }
    fs::rename(&temp, &output)
        .map_err(|error| format!("无法安装 ffmpeg.exe：{error}"))?;
    Ok(output)
}

async fn install_ffmpeg_tool(state: &Arc<AppState>) -> Result<(String, Option<String>), RecordError> {
    use futures_util::StreamExt;

    let tools_dir = state.paths.data_dir.join("tools").join("ffmpeg");
    let bin_dir = tools_dir.join("bin");
    fs::create_dir_all(&bin_dir).map_err(|error| {
        RecordError::new(
            "无法创建 FFmpeg 安装目录。",
            format!("请检查数据目录权限（{error}）。"),
        )
    })?;
    let archive_path = tools_dir.join("ffmpeg-static-6.0-win32-x64.gz");
    state
        .log
        .info("record: downloading ffmpeg-static 6.0 Windows build for automatic install");
    let client = reqwest::Client::builder()
        .user_agent("Lexora/0.4.4 (Windows)")
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|error| {
            RecordError::new(
                "无法初始化 FFmpeg 下载。",
                format!("请检查网络后重试（{error}）。"),
            )
        })?;
    let response = client.get(FFMPEG_DOWNLOAD_URL).send().await.map_err(|error| {
        RecordError::new(
            "无法下载 FFmpeg。",
            format!("请检查网络连接后重试（{error}）。"),
        )
    })?;
    let status = response.status();
    if !status.is_success() {
        return Err(RecordError::new(
            format!("下载 FFmpeg 失败（HTTP {}）。", status.as_u16()),
            "请稍后重试。",
        ));
    }
    let mut file = File::create(&archive_path).map_err(|error| {
        RecordError::new(
            "无法保存 FFmpeg 安装包。",
            format!("请检查数据目录权限（{error}）。"),
        )
    })?;
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|error| {
            RecordError::new(
                "下载 FFmpeg 时连接中断。",
                format!("请检查网络连接后重试（{error}）。"),
            )
        })?;
        file.write_all(&chunk).map_err(|error| {
            RecordError::new(
                "无法写入 FFmpeg 安装包。",
                format!("请检查磁盘空间（{error}）。"),
            )
        })?;
    }
    file.flush().map_err(|error| {
        RecordError::new(
            "无法保存 FFmpeg 安装包。",
            format!("请检查磁盘空间（{error}）。"),
        )
    })?;
    drop(file);

    let archive_for_extract = archive_path.clone();
    let bin_for_extract = bin_dir.clone();
    let extracted = tauri::async_runtime::spawn_blocking(move || {
        extract_ffmpeg_gz(&archive_for_extract, &bin_for_extract)
    })
    .await
    .map_err(|error| RecordError::new("解压 FFmpeg 失败。", format!("请重试（{error}）。")))?
    .map_err(|error| RecordError::new("解压 FFmpeg 失败。", error))?;
    let _ = fs::remove_file(&archive_path);

    let mut settings = state.settings.get_runtime().record.clone();
    settings.ffmpeg_path = extracted.to_string_lossy().to_string();
    let tool = probe_ffmpeg(&settings)?;
    state.log.info(&format!(
        "record: installed FFmpeg at {} ({})",
        tool.display_path,
        tool.version.as_deref().unwrap_or("unknown version")
    ));
    Ok((tool.display_path, tool.version))
}

#[tauri::command]
pub async fn record_install_ffmpeg(state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    if FFMPEG_INSTALLING.swap(true, Ordering::SeqCst) {
        return Ok(failure(&RecordError::plain("FFmpeg 正在下载安装，请稍候。")));
    }
    let app_state = (*state).clone();
    let result = install_ffmpeg_tool(&app_state).await;
    FFMPEG_INSTALLING.store(false, Ordering::SeqCst);
    match result {
        Ok((path, version)) => Ok(json!({ "ok": true, "path": path, "version": version })),
        Err(error) => {
            app_state
                .log
                .warn(&format!("record: FFmpeg install failed: {} ({})", error.error, error.hint.as_deref().unwrap_or("")));
            Ok(failure(&error))
        }
    }
}

fn quality_crf(quality: &str) -> u8 {
    match quality.trim().to_ascii_lowercase().as_str() {
        "high" => 18,
        "compact" => 26,
        _ => 22,
    }
}

fn focus_zoom(strength: &str) -> f64 {
    match strength.trim().to_ascii_lowercase().as_str() {
        "subtle" => 1.30,
        "strong" => 1.85,
        _ => 1.50,
    }
}

/// Computes the encoded video size. Resolution presets cap height at
/// 1080/720/480, preserve the source aspect ratio, never upscale and round both
/// axes down to even numbers (required by yuv420p / libx264).
fn compute_output_size(source_width: u32, source_height: u32, resolution: &str) -> (u32, u32) {
    let source_width = source_width.max(2);
    let source_height = source_height.max(2);
    let target_height = match resolution.trim().to_ascii_lowercase().as_str() {
        "1080p" => Some(1080u32),
        "720p" => Some(720u32),
        "480p" => Some(480u32),
        _ => None,
    };
    let (mut width, mut height) = (source_width, source_height);
    if let Some(target) = target_height {
        if source_height > target {
            height = target;
            width = ((source_width as f64 * target as f64) / source_height as f64)
                .round()
                .max(2.0) as u32;
        }
    }
    width &= !1;
    height &= !1;
    (width.max(2), height.max(2))
}

fn push_args(args: &mut Vec<String>, values: &[&str]) {
    args.extend(values.iter().map(|value| (*value).to_string()));
}

/// gdigrab captures a rectangle of the virtual desktop in physical pixels.
/// `raw.mp4` is video-only H.264 (yuv420p) with `+faststart`; audio is muxed
/// later so a failed audio device never blocks video recording.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum H264RawEncoder {
    Amf,
    Nvenc,
    Qsv,
    X264,
}

impl H264RawEncoder {
    fn codec(self) -> &'static str {
        match self {
            Self::Amf => "h264_amf",
            Self::Nvenc => "h264_nvenc",
            Self::Qsv => "h264_qsv",
            Self::X264 => "libx264",
        }
    }
}

fn append_hardware_h264_args(
    args: &mut Vec<String>,
    encoder: H264RawEncoder,
    bitrate: &str,
    maxrate: &str,
    bufsize: &str,
) {
    let values: &[&str] = match encoder {
        H264RawEncoder::Amf => &[
            "-c:v",
            "h264_amf",
            "-quality",
            "speed",
            "-usage",
            "lowlatency_high_quality",
            "-rc",
            "cbr",
            "-b:v",
            bitrate,
            "-maxrate",
            maxrate,
            "-pix_fmt",
            "nv12",
        ],
        H264RawEncoder::Nvenc => &[
            "-c:v",
            "h264_nvenc",
            "-preset",
            "p1",
            "-tune",
            "ll",
            "-rc",
            "cbr",
            "-b:v",
            bitrate,
            "-maxrate",
            maxrate,
            "-bufsize",
            bufsize,
            "-zerolatency",
            "1",
            "-pix_fmt",
            "yuv420p",
        ],
        H264RawEncoder::Qsv => &[
            "-c:v",
            "h264_qsv",
            "-preset",
            "veryfast",
            "-look_ahead",
            "0",
            "-rc",
            "cbr",
            "-b:v",
            bitrate,
            "-maxrate",
            maxrate,
            "-bufsize",
            bufsize,
            "-pix_fmt",
            "nv12",
        ],
        H264RawEncoder::X264 => &[],
    };
    for value in values {
        args.push((*value).to_string());
    }
}

fn hardware_encoder_works(tool: &FfmpegTool, encoder: H264RawEncoder) -> bool {
    let mut args: Vec<String> = vec![
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=256x144:r=30",
        "-frames:v",
        "3",
        "-an",
    ]
    .into_iter()
    .map(str::to_string)
    .collect();
    append_hardware_h264_args(&mut args, encoder, "2M", "2M", "4M");
    args.extend(["-f", "null", "-"].into_iter().map(str::to_string));
    hidden_command(&tool.program)
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|status| status.success())
        .unwrap_or(false)
}

/// Some drivers list/succeed with h264_amf at tiny sizes but reject 4K.
/// Validate the candidate at the actual capture size before selecting it.
fn hardware_encoder_supports_target(
    tool: &FfmpegTool,
    encoder: H264RawEncoder,
    width: u32,
    height: u32,
    fps: u32,
    quality: &str,
) -> bool {
    let w = width.max(2) & !1;
    let h = height.max(2) & !1;
    let source = format!("color=c=black:s={w}x{h}:rate={fps}");
    let mut args: Vec<String> = vec![
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostats",
        "-f",
        "lavfi",
        "-i",
        &source,
        "-frames:v",
        "3",
        "-an",
    ]
    .into_iter()
    .map(str::to_string)
    .collect();
    let (bitrate, maxrate, bufsize) = raw_hardware_bitrates(w, h, fps, quality);
    append_hardware_h264_args(&mut args, encoder, &bitrate, &maxrate, &bufsize);
    args.extend(["-f", "null", "-"].into_iter().map(str::to_string));
    hidden_command(&tool.program)
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|status| status.success())
        .unwrap_or(false)
}

/// Pick a real-time-friendly hardware H.264 encoder for raw capture, verified
/// with a tiny encode so merely being listed in `-encoders` is not enough.
fn detect_raw_h264_encoder(tool: &FfmpegTool) -> H264RawEncoder {
    if let Some((program, encoder)) = lock(H264_ENCODER_CACHE.get_or_init(|| Mutex::new(None))).clone() {
        if program == tool.program {
            return encoder;
        }
    }
    let listed = hidden_command(&tool.program)
        .args(["-hide_banner", "-encoders"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
        .ok()
        .map(|output| String::from_utf8_lossy(&output.stdout).into_owned())
        .unwrap_or_default();
    let has_codec = |codec: &str| {
        listed
            .lines()
            .any(|line| line.split_whitespace().any(|token| token == codec))
    };
    let mut selected = H264RawEncoder::X264;
    for candidate in [
        H264RawEncoder::Amf,
        H264RawEncoder::Nvenc,
        H264RawEncoder::Qsv,
    ] {
        if has_codec(candidate.codec()) && hardware_encoder_works(tool, candidate) {
            selected = candidate;
            break;
        }
    }
    *lock(H264_ENCODER_CACHE.get_or_init(|| Mutex::new(None))) =
        Some((tool.program.clone(), selected));
    selected
}

fn focus_profile(quality: &str) -> (&'static str, &'static str, &'static str) {
    match quality.trim().to_ascii_lowercase().as_str() {
        "high" => ("21", "12M", "24M"),
        "compact" => ("25", "6M", "12M"),
        _ => ("23", "8M", "16M"),
    }
}

fn benchmark_focus_encoder(
    tool: &FfmpegTool,
    encoder: H264RawEncoder,
    width: u32,
    height: u32,
    fps: u32,
    quality: &str,
) -> Option<Duration> {
    let w = width.max(2) & !1;
    let h = height.max(2) & !1;
    let frames = fps.clamp(24, 60);
    let source = format!("testsrc2=size={w}x{h}:rate={fps}");
    let mut args: Vec<String> = vec![
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostats",
        "-f",
        "lavfi",
        "-i",
        &source,
        "-frames:v",
        &frames.to_string(),
        "-an",
    ]
    .into_iter()
    .map(str::to_string)
    .collect();
    if encoder == H264RawEncoder::X264 {
        let (crf, maxrate, bufsize) = focus_profile(quality);
        for value in [
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-tune",
            "zerolatency",
            "-crf",
            crf,
            "-maxrate",
            maxrate,
            "-bufsize",
            bufsize,
            "-pix_fmt",
            "yuv420p",
        ] {
            args.push(value.to_string());
        }
    } else {
        let (bitrate, maxrate, bufsize) = raw_hardware_bitrates(w, h, fps, quality);
        append_hardware_h264_args(&mut args, encoder, &bitrate, &maxrate, &bufsize);
    }
    args.extend(["-f", "null", "-"].into_iter().map(str::to_string));
    let started = Instant::now();
    let status = hidden_command(&tool.program)
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .ok()?;
    if !status.success() {
        return None;
    }
    Some(started.elapsed())
}

/// For the post-recording focus pass, use a working hardware encoder only when
/// a short real-size benchmark shows it is faster than CPU ultrafast. On fast
/// CPUs this keeps CPU x264; on weaker laptops with a capable iGPU it avoids
/// multi-second 4K re-encodes on the CPU.
fn select_focus_encoder(
    tool: &FfmpegTool,
    width: u32,
    height: u32,
    fps: u32,
    quality: &str,
) -> H264RawEncoder {
    let hardware = detect_raw_h264_encoder(tool);
    if hardware == H264RawEncoder::X264 {
        return H264RawEncoder::X264;
    }
    let key = format!("{}|{}x{}@{}|{}", tool.program, width, height, fps, quality);
    if let Some((cached_key, encoder)) = lock(FOCUS_ENCODER_CACHE.get_or_init(|| Mutex::new(None))).clone() {
        if cached_key == key {
            return encoder;
        }
    }
    let selected = match (
        benchmark_focus_encoder(tool, H264RawEncoder::X264, width, height, fps, quality),
        benchmark_focus_encoder(tool, hardware, width, height, fps, quality),
    ) {
        (Some(cpu), Some(hw)) if hw < cpu => hardware,
        _ => H264RawEncoder::X264,
    };
    *lock(FOCUS_ENCODER_CACHE.get_or_init(|| Mutex::new(None))) = Some((key, selected));
    selected
}

fn raw_hardware_bitrates(width: u32, height: u32, fps: u32, quality: &str) -> (String, String, String) {
    let bits_per_pixel = match quality.trim().to_ascii_lowercase().as_str() {
        "high" => 0.06,
        "compact" => 0.025,
        _ => 0.04,
    };
    let min_kbps = match quality.trim().to_ascii_lowercase().as_str() {
        "high" => 4000.0,
        "compact" => 1500.0,
        _ => 2500.0,
    };
    let kbps = ((f64::from(width) * f64::from(height) * f64::from(fps) * bits_per_pixel) / 1000.0)
        .max(min_kbps)
        .round() as u64;
    let bitrate = format!("{kbps}k");
    let bufsize = format!("{}k", kbps.saturating_mul(2));
    (bitrate.clone(), bitrate, bufsize)
}

fn raw_capture_args(
    bounds: &SourceBounds,
    output_width: u32,
    output_height: u32,
    settings: &RecordSettings,
    raw_path: &Path,
) -> Vec<String> {
    raw_capture_args_with_encoder(
        bounds,
        output_width,
        output_height,
        settings,
        raw_path,
        H264RawEncoder::X264,
    )
}

fn raw_capture_args_with_encoder(
    bounds: &SourceBounds,
    output_width: u32,
    output_height: u32,
    settings: &RecordSettings,
    raw_path: &Path,
    encoder: H264RawEncoder,
) -> Vec<String> {
    let fps = settings.fps.to_string();
    let crf = quality_crf(&settings.quality).to_string();
    let video_size = format!("{}x{}", bounds.width, bounds.height);
    let target_w = output_width.max(2) & !1;
    let target_h = output_height.max(2) & !1;
    let mut args = Vec::new();
    push_args(
        &mut args,
        &[
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostats",
            "-y",
            "-f",
            "gdigrab",
            "-framerate",
            &fps,
            "-draw_mouse",
            if settings.show_cursor { "1" } else { "0" },
            "-offset_x",
            &bounds.x.to_string(),
            "-offset_y",
            &bounds.y.to_string(),
            "-video_size",
            &video_size,
            "-i",
            "desktop",
            "-an",
        ],
    );
    // Capturing at the native size needs no scaling pass: gdigrab already
    // delivers the source frame size and libx264 can consume it directly.
    if bounds.width != target_w || bounds.height != target_h {
        let filter = format!("scale={target_w}:{target_h}:flags=lanczos");
        push_args(&mut args, &["-vf", &filter]);
    }
    if encoder == H264RawEncoder::X264 {
        let pixels = u64::from(target_w) * u64::from(target_h);
        let preset = if pixels >= 3840 * 2160 && settings.fps >= 30 {
            "ultrafast"
        } else if pixels >= 1920 * 1080 && settings.fps >= 60 {
            "superfast"
        } else {
            "veryfast"
        };
        push_args(
            &mut args,
            &[
                "-c:v",
                "libx264",
                "-preset",
                preset,
                "-tune",
                "zerolatency",
                "-crf",
                &crf,
                "-pix_fmt",
                "yuv420p",
                "-r",
                &fps,
                "-movflags",
                "+faststart",
                &raw_path.to_string_lossy(),
            ],
        );
    } else {
        let (bitrate, maxrate, bufsize) =
            raw_hardware_bitrates(target_w, target_h, settings.fps, &settings.quality);
        append_hardware_h264_args(&mut args, encoder, &bitrate, &maxrate, &bufsize);
        push_args(
            &mut args,
            &["-r", &fps, "-movflags", "+faststart", &raw_path.to_string_lossy()],
        );
    }
    args
}

/// Muxes the video-only raw MP4 with the WAV (AAC 160k). `audio_delay_ms` is
/// the measured delay between gdigrab start and audio capture start; a positive
/// value offsets the audio input so system/microphone sound stays in sync.
fn mux_args(
    raw_path: &Path,
    wav_path: &Path,
    output_path: &Path,
    audio_delay_ms: u64,
) -> Vec<String> {
    let mut args = Vec::new();
    push_args(
        &mut args,
        &[
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostats",
            "-y",
            "-filter_threads",
            "0",
            "-i",
            &raw_path.to_string_lossy(),
        ],
    );
    if audio_delay_ms > 0 {
        let delay = format!("{:.3}", audio_delay_ms as f64 / 1000.0);
        push_args(&mut args, &["-itsoffset", &delay]);
    }
    push_args(
        &mut args,
        &[
            "-i",
            &wav_path.to_string_lossy(),
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-b:a",
            "160k",
            "-movflags",
            "+faststart",
            &output_path.to_string_lossy(),
        ],
    );
    args
}

/// Mixes the system-loopback and microphone WAVs into one 48 kHz stereo
/// 16-bit WAV. `adelay` pads each source's measured startup delay (silence at
/// the beginning), and `amix` with `normalize=1` scales the sum by the input
/// count so two simultaneous loud sources cannot clip. The caller then muxes
/// this mixed WAV with the video (delay 0 because leading silence is baked in).
fn mix_audio_args(
    system_wav: &Path,
    system_delay_ms: u64,
    microphone_wav: &Path,
    microphone_delay_ms: u64,
    output_wav: &Path,
) -> Vec<String> {
    let mut args = Vec::new();
    push_args(
        &mut args,
        &[
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostats",
            "-y",
            "-i",
            &system_wav.to_string_lossy(),
            "-i",
            &microphone_wav.to_string_lossy(),
        ],
    );
    let system_filter = if system_delay_ms > 0 {
        format!("[0:a]adelay=delays={system_delay_ms}:all=1[sys]")
    } else {
        "[0:a]anull[sys]".to_string()
    };
    let microphone_filter = if microphone_delay_ms > 0 {
        format!("[1:a]adelay=delays={microphone_delay_ms}:all=1[mic]")
    } else {
        "[1:a]anull[mic]".to_string()
    };
    let graph = format!(
        "{system_filter};{microphone_filter};[sys][mic]amix=inputs=2:duration=longest:dropout_transition=0:normalize=1[a]"
    );
    push_args(
        &mut args,
        &[
            "-filter_complex",
            &graph,
            "-map",
            "[a]",
            "-c:a",
            "pcm_s16le",
            "-ar",
            "48000",
            "-ac",
            "2",
            &output_wav.to_string_lossy(),
        ],
    );
    args
}

/// Auto-focus re-encodes the muxed candidate with the crop/scale focus graph.
/// `ultrafast` + a bitrate ceiling keeps post-processing close to real time
/// while bounding file growth; audio (if present) is copied without another
/// lossy generation.
fn focus_args(
    input_path: &Path,
    output_path: &Path,
    filter: &str,
    quality: &str,
) -> Vec<String> {
    let (crf, maxrate, bufsize) = match quality {
        "high" => ("21", "12M", "24M"),
        "compact" => ("25", "6M", "12M"),
        _ => ("23", "8M", "16M"),
    };
    let mut args = Vec::new();
    push_args(
        &mut args,
        &[
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostats",
            "-y",
            "-i",
            &input_path.to_string_lossy(),
            "-vf",
            filter,
            "-map",
            "0:v:0",
            "-map",
            "0:a:0?",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-tune",
            "zerolatency",
            "-crf",
            crf,
            "-maxrate",
            maxrate,
            "-bufsize",
            bufsize,
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "copy",
            "-movflags",
            "+faststart",
            &output_path.to_string_lossy(),
        ],
    );
    args
}

fn focus_args_with_encoder(
    input_path: &Path,
    output_path: &Path,
    filter: &str,
    quality: &str,
    encoder: H264RawEncoder,
    width: u32,
    height: u32,
    fps: u32,
) -> Vec<String> {
    if encoder == H264RawEncoder::X264 {
        return focus_args(input_path, output_path, filter, quality);
    }
    let (bitrate, maxrate, bufsize) = raw_hardware_bitrates(width, height, fps, quality);
    let mut args: Vec<String> = vec![
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostats",
        "-y",
        "-filter_threads",
        "0",
        "-i",
        &input_path.to_string_lossy(),
        "-vf",
        filter,
        "-map",
        "0:v:0",
        "-map",
        "0:a:0?",
    ]
    .into_iter()
    .map(str::to_string)
    .collect();
    append_hardware_h264_args(&mut args, encoder, &bitrate, &maxrate, &bufsize);
    args.extend(
        [
            "-c:a",
            "copy",
            "-movflags",
            "+faststart",
            &output_path.to_string_lossy(),
        ]
        .into_iter()
        .map(str::to_string),
    );
    args
}

/// Accurate trim + re-encode: `-ss`/`-t` around the input, libx264
/// veryfast/crf20/yuv420p, `+faststart`, AAC 160k when not muted, `-an` when
/// muted. Source resolution and frame rate are preserved (no scale/rate).
fn edit_args(
    input_path: &Path,
    output_path: &Path,
    start_seconds: f64,
    duration_seconds: f64,
    mute: bool,
) -> Vec<String> {
    let mut args = Vec::new();
    let start = format!("{:.3}", start_seconds.max(0.0));
    let duration = format!("{:.3}", duration_seconds.max(0.001));
    push_args(
        &mut args,
        &[
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostats",
            "-y",
            "-ss",
            &start,
            "-i",
            &input_path.to_string_lossy(),
            "-t",
            &duration,
            "-map",
            "0:v:0",
        ],
    );
    if mute {
        push_args(&mut args, &["-an"]);
    } else {
        push_args(
            &mut args,
            &["-map", "0:a:0?", "-c:a", "aac", "-b:a", "160k"],
        );
    }
    push_args(
        &mut args,
        &[
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "20",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            &output_path.to_string_lossy(),
        ],
    );
    args
}

/// Validates an edit range against the probed source duration. A sub-250ms
/// container tail is clamped to the known duration; larger overruns and
/// reversed ranges are rejected so the output duration is predictable.
fn validate_edit_range(
    start_ms: f64,
    end_ms: f64,
    duration_ms: u64,
) -> Result<(u64, u64), RecordError> {
    if !start_ms.is_finite() || !end_ms.is_finite() || start_ms < 0.0 || end_ms <= start_ms {
        return Err(RecordError::new(
            "裁剪时间范围无效。",
            "开始时间必须小于结束时间，且不能为负数。",
        ));
    }
    let total = duration_ms as f64;
    if start_ms >= total {
        return Err(RecordError::new(
            "裁剪开始时间超出录制时长。",
            format!("录制时长为 {duration_ms} ms，请重新选择范围。"),
        ));
    }
    if end_ms > total + 250.0 {
        return Err(RecordError::new(
            "裁剪结束时间超出录制时长。",
            format!("录制时长为 {duration_ms} ms，请重新选择范围。"),
        ));
    }
    let clamped_end = end_ms.min(total);
    if clamped_end - start_ms < 10.0 {
        return Err(RecordError::new(
            "裁剪片段过短。",
            "请至少保留 10 ms 的视频。",
        ));
    }
    let start = start_ms.round() as u64;
    let end = clamped_end.round() as u64;
    if end <= start {
        return Err(RecordError::new(
            "裁剪片段过短。",
            "请至少保留 10 ms 的视频。",
        ));
    }
    Ok((start, end))
}

fn spawn_ffmpeg(
    tool: &FfmpegTool,
    args: &[String],
    stdin_piped: bool,
    log_path: &Path,
) -> Result<Child, RecordError> {
    let log = File::create(log_path).map_err(|error| {
        RecordError::new(
            "无法创建 FFmpeg 日志文件。",
            format!("请检查临时目录权限（{error}）。"),
        )
    })?;
    let mut command = hidden_command(&tool.program);
    command
        .args(args)
        .stdin(if stdin_piped {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::null())
        .stderr(Stdio::from(log));
    let child = command.spawn().map_err(|error| {
        RecordError::new(
            format!("无法启动 FFmpeg（{}）。", tool.display_path),
            format!("请确认 FFmpeg 路径有效且可执行：{error}"),
        )
    })?;
    bind_child_to_kill_job(&child);
    Ok(child)
}

/// Keep live capture/encode below the foreground app so the desktop stays
/// responsive while FFmpeg is recording.
fn lower_process_priority(pid: u32) {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        OpenProcess, SetPriorityClass, BELOW_NORMAL_PRIORITY_CLASS, PROCESS_SET_INFORMATION,
    };
    unsafe {
        if let Ok(handle) = OpenProcess(PROCESS_SET_INFORMATION, false, pid) {
            let _ = SetPriorityClass(handle, BELOW_NORMAL_PRIORITY_CLASS);
            let _ = CloseHandle(handle);
        }
    }
}

fn read_log_tail(path: &Path, max_chars: usize) -> String {
    let Ok(bytes) = fs::read(path) else {
        return String::new();
    };
    let text = String::from_utf8_lossy(&bytes);
    let cleaned: String = text
        .chars()
        .map(|character| {
            if character.is_control() && character != '\n' && character != '\t' {
                ' '
            } else {
                character
            }
        })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    // Keep the tail (the actual error) and normalise whitespace/newlines.
    let chars: Vec<char> = trimmed.chars().collect();
    let start = chars.len().saturating_sub(max_chars);
    chars[start..]
        .iter()
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn exit_status_text(status: std::process::ExitStatus) -> String {
    match status.code() {
        Some(code) => format!("退出码 {code}"),
        None => "被系统终止".to_string(),
    }
}

/// Spawns a post-processing FFmpeg command, stores its Child in `child_slot`
/// (so reset/exit can kill it) and waits without holding the slot lock.
fn run_ffmpeg_tracked(
    tool: &FfmpegTool,
    args: &[String],
    log_path: &Path,
    child_slot: &Arc<Mutex<Option<Child>>>,
) -> Result<(), RecordError> {
    let child = spawn_ffmpeg(tool, args, false, log_path)?;
    *lock(child_slot) = Some(child);
    let mut poll_error = None;
    let mut status = None;
    loop {
        let poll = {
            let mut guard = lock(child_slot);
            match guard.as_mut() {
                Some(child) => child.try_wait(),
                None => {
                    poll_error = None;
                    break;
                }
            }
        };
        match poll {
            Ok(Some(exit)) => {
                status = Some(exit);
                break;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(25)),
            Err(error) => {
                poll_error = Some(error.to_string());
                break;
            }
        }
    }
    {
        let mut guard = lock(child_slot);
        if let Some(mut child) = guard.take() {
            if status.is_none() && poll_error.is_some() {
                let _ = child.kill();
            }
            if let Ok(waited) = child.wait() {
                status = Some(waited);
            }
        }
    }
    let tail = read_log_tail(log_path, 360);
    if status.map(|exit| exit.success()).unwrap_or(false) {
        return Ok(());
    }
    let hint = if let Some(error) = poll_error {
        format!("等待 FFmpeg 进程失败：{error}")
    } else if tail.is_empty() {
        "请确认 FFmpeg 可用并查看应用日志后重试。".to_string()
    } else {
        format!("FFmpeg 输出：{tail}")
    };
    Err(RecordError::new("FFmpeg 后处理失败。", hint))
}

struct MediaProbe {
    duration_ms: u64,
    width: u32,
    height: u32,
    fps: u32,
}

fn ffprobe_program(tool: &FfmpegTool) -> String {
    if let Ok(from_env) = std::env::var("LEXORA_FFPROBE") {
        let from_env = from_env.trim().trim_matches('"').trim().to_string();
        if !from_env.is_empty() {
            return from_env;
        }
    }
    let ffmpeg = Path::new(&tool.program);
    if let Some(parent) = ffmpeg.parent() {
        let candidate = parent.join(if cfg!(windows) {
            "ffprobe.exe"
        } else {
            "ffprobe"
        });
        if candidate.is_file() {
            return candidate.to_string_lossy().to_string();
        }
    }
    "ffprobe".to_string()
}

fn parse_fps(raw: &str) -> u32 {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return 0;
    }
    if let Some((numerator, denominator)) = trimmed.split_once('/') {
        let (Ok(numerator), Ok(denominator)) = (
            numerator.trim().parse::<f64>(),
            denominator.trim().parse::<f64>(),
        ) else {
            return 0;
        };
        if denominator <= 0.0
            || numerator <= 0.0
            || !numerator.is_finite()
            || !denominator.is_finite()
        {
            return 0;
        }
        return (numerator / denominator).round().clamp(1.0, 1000.0) as u32;
    }
    trimmed
        .parse::<f64>()
        .ok()
        .filter(|value| value.is_finite() && *value > 0.0)
        .map(|value| value.round().clamp(1.0, 1000.0) as u32)
        .unwrap_or(0)
}

fn json_duration(value: Option<&Value>) -> Option<f64> {
    let value = value?;
    value
        .as_f64()
        .or_else(|| value.as_str().and_then(|text| text.parse::<f64>().ok()))
        .filter(|seconds| seconds.is_finite() && *seconds >= 0.0)
}

fn probe_media(tool: &FfmpegTool, path: &Path) -> Option<MediaProbe> {
    let program = ffprobe_program(tool);
    let mut command = hidden_command(&program);
    command
        .args([
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height,r_frame_rate,duration:format=duration",
            "-of",
            "json",
        ])
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let output = command.output().ok()?;
    if !output.status.success() {
        return None;
    }
    let value: Value = serde_json::from_slice(&output.stdout).ok()?;
    let stream = value.get("streams")?.get(0)?;
    let width = stream.get("width").and_then(Value::as_u64).unwrap_or(0) as u32;
    let height = stream.get("height").and_then(Value::as_u64).unwrap_or(0) as u32;
    let fps = stream
        .get("r_frame_rate")
        .and_then(Value::as_str)
        .map(parse_fps)
        .unwrap_or(0);
    let duration = json_duration(stream.get("duration"))
        .or_else(|| json_duration(value.pointer("/format/duration")))?;
    Some(MediaProbe {
        duration_ms: (duration * 1000.0).round() as u64,
        width,
        height,
        fps,
    })
}

/// Returns whether the file contains at least one audio stream. `None` means
/// ffprobe could not be run/read, letting callers use a conservative fallback.
fn probe_has_audio(tool: &FfmpegTool, path: &Path) -> Option<bool> {
    let program = ffprobe_program(tool);
    let mut command = hidden_command(&program);
    command
        .args([
            "-v",
            "error",
            "-select_streams",
            "a:0",
            "-show_entries",
            "stream=codec_type",
            "-of",
            "csv=p=0",
        ])
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let output = command.output().ok()?;
    output
        .status
        .success()
        .then(|| !String::from_utf8_lossy(&output.stdout).trim().is_empty())
}

// ---------------------------------------------------------------------------
// Mouse telemetry + auto-focus expression generation
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq)]
struct TelemetryPoint {
    t_ms: u64,
    /// Cursor position normalised to the captured source rectangle, clamped
    /// to 0..1. (0,0) is the source's top-left physical pixel.
    x: f64,
    y: f64,
    click: bool,
}

struct MouseTracker {
    stop: Arc<AtomicBool>,
    join: Option<JoinHandle<Vec<TelemetryPoint>>>,
}

impl MouseTracker {
    fn stop(mut self) -> Vec<TelemetryPoint> {
        self.stop.store(true, Ordering::Release);
        match self.join.take() {
            Some(join) => join.join().unwrap_or_default(),
            None => Vec::new(),
        }
    }
}

impl Drop for MouseTracker {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(join) = self.join.take() {
            let _ = join.join();
        }
    }
}

fn normalize_cursor(global_x: i32, global_y: i32, bounds: SourceBounds) -> (f64, f64) {
    let x = (f64::from(global_x) - f64::from(bounds.x)) / f64::from(bounds.width.max(1));
    let y = (f64::from(global_y) - f64::from(bounds.y)) / f64::from(bounds.height.max(1));
    (x.clamp(0.0, 1.0), y.clamp(0.0, 1.0))
}

fn start_mouse_tracker(bounds: SourceBounds) -> MouseTracker {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
    let stop = Arc::new(AtomicBool::new(false));
    let thread_stop = stop.clone();
    let join = std::thread::Builder::new()
        .name("lexora-record-mouse".to_string())
        .spawn(move || {
            let started = Instant::now();
            let mut points = Vec::with_capacity(2048);
            let mut previous_down = false;
            loop {
                let state = unsafe { GetAsyncKeyState(VK_LBUTTON.0 as i32) };
                let down = (state as u16 & 0x8000) != 0;
                let pressed_since_last = (state & 0x0001) != 0;
                // GetAsyncKeyState's low bit latches quick clicks between polls;
                // the rising edge covers held-button detection.
                let click = pressed_since_last || (down && !previous_down);
                previous_down = down;
                let (global_x, global_y) = crate::win32::cursor_physical();
                let (x, y) = normalize_cursor(global_x, global_y, bounds);
                points.push(TelemetryPoint {
                    t_ms: started.elapsed().as_millis() as u64,
                    x,
                    y,
                    click,
                });
                if thread_stop.load(Ordering::Acquire) {
                    break;
                }
                std::thread::sleep(Duration::from_millis(33));
            }
            points
        });
    MouseTracker {
        stop,
        join: join.ok(),
    }
}

/// Centered moving average over telemetry samples. Time stamps and click flags
/// are preserved; x/y stay clamped to 0..1. This removes 30 Hz cursor jitter
/// before keyframe sampling.
fn smooth_telemetry(points: &[TelemetryPoint], radius: usize) -> Vec<TelemetryPoint> {
    if points.is_empty() {
        return Vec::new();
    }
    let mut result = Vec::with_capacity(points.len());
    for (index, point) in points.iter().enumerate() {
        let start = index.saturating_sub(radius);
        let end = (index + radius + 1).min(points.len());
        let count = (end - start).max(1) as f64;
        let mut sum_x = 0.0;
        let mut sum_y = 0.0;
        for sample in &points[start..end] {
            sum_x += sample.x;
            sum_y += sample.y;
        }
        result.push(TelemetryPoint {
            t_ms: point.t_ms,
            x: (sum_x / count).clamp(0.0, 1.0),
            y: (sum_y / count).clamp(0.0, 1.0),
            click: point.click,
        });
    }
    result
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct FocusKeyframe {
    t_ms: u64,
    x: f64,
    y: f64,
    zoom: f64,
}

fn sample_telemetry(points: &[TelemetryPoint], t_ms: u64) -> (f64, f64) {
    if points.is_empty() {
        return (0.5, 0.5);
    }
    let idx = points.partition_point(|point| point.t_ms < t_ms);
    if idx == 0 {
        return (points[0].x, points[0].y);
    }
    if idx >= points.len() {
        let last = points[points.len() - 1];
        return (last.x, last.y);
    }
    let previous = points[idx - 1];
    let next = points[idx];
    if next.t_ms <= previous.t_ms {
        return (next.x, next.y);
    }
    let fraction = (t_ms.saturating_sub(previous.t_ms)) as f64 / (next.t_ms - previous.t_ms) as f64;
    (
        (previous.x + (next.x - previous.x) * fraction).clamp(0.0, 1.0),
        (previous.y + (next.y - previous.y) * fraction).clamp(0.0, 1.0),
    )
}

/// Samples smoothed telemetry at ~200ms keyframes for video duration. The count
/// is capped at `max_keyframes` (clamped to 2..=300); longer recordings use a
/// correspondingly wider sampling interval.
fn build_focus_track(
    points: &[TelemetryPoint],
    duration_ms: u64,
    interval_ms: u64,
    max_keyframes: usize,
    zoom: f64,
) -> Vec<FocusKeyframe> {
    if points.is_empty() {
        return Vec::new();
    }
    let duration = duration_ms.max(1);
    let interval = interval_ms.max(1);
    let cap = max_keyframes.clamp(2, MAX_KEYFRAMES) as u64;
    let mut count = ((duration + interval - 1) / interval + 1).max(2).min(cap);
    if count < 2 {
        count = 2;
    }
    let step = duration as f64 / (count - 1) as f64;
    let mut track = Vec::with_capacity(count as usize);
    let zoom = zoom.max(1.0);
    for index in 0..count {
        let t_ms = ((index as f64 * step).round() as u64).min(duration);
        let (x, y) = sample_telemetry(points, t_ms);
        track.push(FocusKeyframe { t_ms, x, y, zoom });
    }
    // When duration is tiny, rounding may produce a repeated middle timestamp.
    // Keep strictly increasing timestamps so interpolation never divides by 0.
    let mut deduped: Vec<FocusKeyframe> = Vec::with_capacity(track.len());
    for keyframe in track {
        if deduped
            .last()
            .map(|previous| previous.t_ms < keyframe.t_ms)
            .unwrap_or(true)
        {
            deduped.push(keyframe);
        }
    }
    if deduped.len() == 1 {
        deduped[0].t_ms = 0;
        let (x, y) = sample_telemetry(points, duration);
        deduped.push(FocusKeyframe {
            t_ms: duration.max(1),
            x,
            y,
            zoom,
        });
    }
    deduped
}

fn linear_segment_expr(
    first: &FocusKeyframe,
    second: &FocusKeyframe,
    axis: fn(&FocusKeyframe) -> f64,
    variable: &str,
) -> String {
    let t0 = first.t_ms as f64 / 1000.0;
    let t1 = (second.t_ms.max(first.t_ms + 1)) as f64 / 1000.0;
    let value0 = axis(first);
    let value1 = axis(second);
    let slope = (value1 - value0) / (t1 - t0);
    format!("{value0:.5}+({slope:.5})*({variable}-{t0:.4})")
}

/// Builds a balanced binary decision tree over the piecewise-linear segments.
/// A right-nested `if(...)` chain was ~80 keyframes deep and hit FFmpeg's
/// expression parser recursion limit; this tree is O(log n) deep (≈9 levels
/// for 300 segments) while evaluating the same interpolation.
fn piecewise_tree(
    track: &[FocusKeyframe],
    lo: usize,
    hi: usize,
    axis: fn(&FocusKeyframe) -> f64,
    variable: &str,
) -> String {
    if hi - lo == 1 {
        return linear_segment_expr(&track[lo], &track[lo + 1], axis, variable);
    }
    let mid = lo + (hi - lo) / 2;
    let boundary = track[mid].t_ms as f64 / 1000.0;
    let left = piecewise_tree(track, lo, mid, axis, variable);
    let right = piecewise_tree(track, mid, hi, axis, variable);
    format!("if(lt({variable},{boundary:.4}),{left},{right})")
}

fn piecewise_expr(track: &[FocusKeyframe], axis: fn(&FocusKeyframe) -> f64, variable: &str) -> String {
    match track.len() {
        0 => "0.5".to_string(),
        1 => format!("{:.5}", axis(&track[0])),
        len => piecewise_tree(track, 0, len - 1, axis, variable),
    }
}

/// FFmpeg command lines on Windows are limited to 32767 UTF-16 code units. A
/// 300-segment expression can exceed that, so the filter builder rejects
/// oversized expressions and the caller adaptively reduces keyframes.
const MAX_FOCUS_FILTER_CHARS: usize = 29_000;

/// Builds a faster fixed-zoom auto-focus graph: `crop` pans a constant-size
/// window with piecewise-linear cursor expressions (evaluated per frame on
/// `t`), then `scale` restores the requested output geometry. This replaces
/// FFmpeg's slow per-frame `zoompan` scaler while keeping the same targeting.
fn build_crop_focus_filter(
    track: &[FocusKeyframe],
    width: u32,
    height: u32,
    fps: u32,
) -> Option<String> {
    if track.is_empty() || width < 2 || height < 2 || fps == 0 {
        return None;
    }
    let zoom = track[0].zoom.clamp(1.0, 3.0);
    let x_expr = piecewise_expr(track, |keyframe| keyframe.x, "t");
    let y_expr = piecewise_expr(track, |keyframe| keyframe.y, "t");
    let out_w = width.max(2) & !1;
    let out_h = height.max(2) & !1;
    let crop_w = (((out_w as f64 / zoom).floor() as u32).max(2) & !1).min(out_w);
    let crop_h = (((out_h as f64 / zoom).floor() as u32).max(2) & !1).min(out_h);
    let filter = format!(
        "crop={cw}:{ch}:x='max(0,min(iw-{cw},({x_expr})*iw-{cw}/2))':y='max(0,min(ih-{ch},({y_expr})*ih-{ch}/2))',scale={w}:{h}:flags=bicubic",
        cw = crop_w,
        ch = crop_h,
        x_expr = x_expr,
        y_expr = y_expr,
        w = out_w,
        h = out_h
    );
    if filter.len() > MAX_FOCUS_FILTER_CHARS {
        None
    } else {
        Some(filter)
    }
}

/// Adaptive keyframe reduction keeps the focus filter under the Windows
/// command-line limit for very long recordings. Returns None only if even a
/// tiny expression cannot be built.
fn build_focus_filter(
    smoothed_points: &[TelemetryPoint],
    duration_ms: u64,
    zoom: f64,
    width: u32,
    height: u32,
    fps: u32,
) -> Option<String> {
    let mut max_keyframes = MAX_KEYFRAMES;
    loop {
        let track = build_focus_track(
            smoothed_points,
            duration_ms,
            KEYFRAME_INTERVAL_MS,
            max_keyframes,
            zoom,
        );
        if let Some(filter) = build_crop_focus_filter(&track, width, height, fps) {
            return Some(filter);
        }
        if max_keyframes <= 32 {
            return None;
        }
        max_keyframes = (max_keyframes * 3 / 4).max(32);
    }
}

fn click_box_filter(
    width: u32,
    height: u32,
    center_x: f64,
    center_y: f64,
    size: f64,
    thickness: &str,
    color: &str,
    start_ms: u64,
    end_ms: u64,
) -> String {
    let size = (size.round() as u32).min(width).min(height).max(2) & !1;
    let max_x = width.saturating_sub(size) as i32;
    let max_y = height.saturating_sub(size) as i32;
    let x = ((center_x.clamp(0.0, 1.0) * f64::from(width)).round() as i32 - size as i32 / 2)
        .clamp(0, max_x.max(0));
    let y = ((center_y.clamp(0.0, 1.0) * f64::from(height)).round() as i32 - size as i32 / 2)
        .clamp(0, max_y.max(0));
    format!(
        "drawbox=x={x}:y={y}:w={size}:h={size}:color={color}:t={thickness}:enable='between(t,{:.3},{:.3})'",
        start_ms as f64 / 1000.0,
        end_ms as f64 / 1000.0
    )
}

/// Visual click feedback applied before the focus crop so the reticle follows
/// the zoomed cursor. Each click expands through a small dot and three rings.
fn build_click_effect_filters(
    points: &[TelemetryPoint],
    width: u32,
    height: u32,
) -> Vec<String> {
    if width < 2 || height < 2 {
        return Vec::new();
    }
    let scale = (f64::from(height) / 1080.0).clamp(0.5, 4.0);
    let ring_thickness = |base: f64| format!("{}", (base * scale).round().max(1.0) as u32);
    let mut effects = Vec::new();
    let mut last_click_ms: Option<u64> = None;
    for point in points.iter().filter(|point| point.click) {
        if last_click_ms.is_some_and(|previous| point.t_ms.saturating_sub(previous) < 120) {
            continue;
        }
        last_click_ms = Some(point.t_ms);
        let t = point.t_ms;
        let dot = click_box_filter(
            width, height, point.x, point.y, 12.0 * scale, "fill", "white@0.95", t, t + 430,
        );
        let ring1 = click_box_filter(
            width, height, point.x, point.y, 30.0 * scale, &ring_thickness(4.0), "0x00E5FF@0.95", t, t + 130,
        );
        let ring2 = click_box_filter(
            width, height, point.x, point.y, 56.0 * scale, &ring_thickness(3.5), "0x00E5FF@0.68", t + 70, t + 260,
        );
        let ring3 = click_box_filter(
            width, height, point.x, point.y, 88.0 * scale, &ring_thickness(3.0), "0x00E5FF@0.38", t + 140, t + 430,
        );
        effects.push(format!("{dot},{ring1},{ring2},{ring3}"));
    }
    effects
}

fn append_click_effects(filter: &mut String, points: &[TelemetryPoint], width: u32, height: u32) {
    let effects = build_click_effect_filters(points, width, height);
    if effects.is_empty() {
        return;
    }
    let budget = MAX_FOCUS_FILTER_CHARS.saturating_sub(filter.len() + 32);
    let mut selected = Vec::new();
    let mut used = 0usize;
    let stride = {
        let total: usize = effects.iter().map(|effect| effect.len() + 1).sum();
        if total <= budget { 1 } else { (total + budget.saturating_sub(1)) / budget.max(1) }
    };
    for effect in effects.iter().step_by(stride.max(1)) {
        let needed = effect.len() + 1;
        if used + needed > budget {
            break;
        }
        used += needed;
        selected.push(effect.as_str());
    }
    if selected.is_empty() {
        return;
    }
    *filter = format!("{},{}", selected.join(","), filter);
}

// ---------------------------------------------------------------------------
// Independent recording hotkey (Win32 RegisterHotKey message thread)
// ---------------------------------------------------------------------------

struct HotkeyRequest {
    shortcut: Shortcut,
    reply: mpsc::Sender<Result<(), RecordError>>,
}

pub enum HotkeyOutcome {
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

fn default_record_shortcut() -> Shortcut {
    parse_shortcut(DEFAULT_RECORD_SHORTCUT).expect("the default record shortcut must parse")
}

fn registered_shortcut() -> Option<Shortcut> {
    *lock(&CURRENT_HOTKEY)
}

fn record_log_info(app: &AppHandle, message: &str) {
    if let Some(state) = app.try_state::<Arc<AppState>>() {
        state.log.info(message);
    }
}

fn record_log_warn(app: &AppHandle, message: &str) {
    if let Some(state) = app.try_state::<Arc<AppState>>() {
        state.log.warn(message);
    }
}

fn swap_hotkey<U, R>(
    unregister: U,
    previous: Option<Shortcut>,
    new: Shortcut,
    mut register: R,
) -> Result<(), RecordError>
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
    Err(RecordError::new(
        "录屏快捷键注册失败（可能已被其他程序占用）。",
        "请换一个组合键后重试；原快捷键已恢复。",
    ))
}

fn request_hotkey_change(shortcut: Shortcut) -> Result<(), RecordError> {
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::PostThreadMessageW;
    let thread_id = HOTKEY_THREAD_ID.load(Ordering::SeqCst);
    if thread_id == 0 {
        return Err(RecordError::new(
            "录屏快捷键服务尚未就绪。",
            "请稍候重试；若仍失败请重启程序。",
        ));
    }
    let (sender, receiver) = mpsc::channel();
    *lock(&PENDING_HOTKEY) = Some(HotkeyRequest {
        shortcut,
        reply: sender,
    });
    let posted =
        unsafe { PostThreadMessageW(thread_id, HOTKEY_RELOAD_MESSAGE, WPARAM(0), LPARAM(0)) };
    if posted.is_err() {
        *lock(&PENDING_HOTKEY) = None;
        return Err(RecordError::new(
            "无法通知录屏快捷键服务。",
            "请重试；若仍失败请重启程序。",
        ));
    }
    match receiver.recv_timeout(Duration::from_millis(1_500)) {
        Ok(Ok(())) => Ok(()),
        Ok(Err(error)) => Err(error),
        Err(_) => {
            *lock(&PENDING_HOTKEY) = None;
            Err(RecordError::new(
                "录屏快捷键更新超时。",
                "请重试；若仍失败请重启程序。",
            ))
        }
    }
}

fn persist_record_hotkey(app: &AppHandle, normalized: &str) -> HotkeyOutcome {
    let Some(state) = app.try_state::<Arc<AppState>>() else {
        return HotkeyOutcome::Applied {
            shortcut: normalized.to_string(),
            warning: Some("快捷键已生效，但应用状态不可用，未能保存设置。".to_string()),
        };
    };
    match state
        .settings
        .update_json(json!({ "record": { "hotkey": normalized } }))
    {
        Ok(_) => {
            state
                .log
                .info(&format!("record hotkey updated to {normalized}"));
            crate::commands::broadcast_state(app, &state);
            HotkeyOutcome::Applied {
                shortcut: normalized.to_string(),
                warning: None,
            }
        }
        Err(error) => {
            state.log.warn(&format!(
                "record hotkey {normalized} applied but not persisted: {error}"
            ));
            HotkeyOutcome::Applied {
                shortcut: normalized.to_string(),
                warning: Some(format!("快捷键已生效，但保存设置失败：{error}")),
            }
        }
    }
}

/// `record_set_hotkey`: normalize, re-register on the message thread (rollback
/// on conflict), persist only on success and broadcast `state-changed`.
pub fn set_hotkey(app: &AppHandle, raw: &str) -> HotkeyOutcome {
    let normalized = normalize_record_shortcut(raw);
    let requested = parse_shortcut(&normalized).unwrap_or_else(default_record_shortcut);
    let current = registered_shortcut();
    if current == Some(requested) {
        return persist_record_hotkey(app, &normalized);
    }
    if let Err(error) = request_hotkey_change(requested) {
        return HotkeyOutcome::Failed {
            shortcut: current.map(|shortcut| shortcut.label()).unwrap_or_else(|| {
                parse_shortcut(&normalized)
                    .unwrap_or_else(default_record_shortcut)
                    .label()
            }),
            error: error.error,
            hint: error.hint.unwrap_or_default(),
        };
    }
    persist_record_hotkey(app, &normalized)
}

/// Re-synchronizes the registered shortcut after `update_settings` /
/// `reset_settings`. Failures are logged and leave the previously registered
/// shortcut active.
pub fn sync_hotkey(app: &AppHandle, settings: &Settings) {
    let desired = parse_shortcut(&settings.record.hotkey).unwrap_or_else(default_record_shortcut);
    if registered_shortcut() == Some(desired) {
        return;
    }
    match request_hotkey_change(desired) {
        Ok(()) => record_log_info(
            app,
            &format!("record hotkey synchronized: registered {}", desired.label()),
        ),
        Err(error) => record_log_warn(
            app,
            &format!(
                "record hotkey sync failed: {} / {}",
                error.error,
                error.hint.as_deref().unwrap_or("")
            ),
        ),
    }
}

/// Dedicated message thread for `Alt+Shift+R` (configurable, independent from
/// the screenshot/chat/quick shortcuts). `WM_APP+3` re-registers at runtime
/// with rollback; `WM_HOTKEY` toggles the recorder on a Tauri async task.
pub fn start_hotkey_listener(app: AppHandle) {
    let thread_app = app.clone();
    let spawned = std::thread::Builder::new()
        .name("lexora-record-hotkey".to_string())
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
                    RegisterHotKey(
                        None,
                        RECORD_HOTKEY_ID,
                        HOT_KEY_MODIFIERS(modifiers),
                        virtual_key,
                    )
                }
            }

            let thread_id = unsafe { GetCurrentThreadId() };
            let mut queue_message = MSG::default();
            unsafe {
                let _ = PeekMessageW(&mut queue_message, None, 0, 0, PM_NOREMOVE);
            }

            let initial = thread_app
                .try_state::<Arc<AppState>>()
                .map(|state| state.settings.get().record.hotkey.clone())
                .and_then(|value| parse_shortcut(&value))
                .unwrap_or_else(default_record_shortcut);
            match register(initial) {
                Ok(()) => {
                    *lock(&CURRENT_HOTKEY) = Some(initial);
                    record_log_info(
                        &thread_app,
                        &format!("record hotkey registered: {}", initial.label()),
                    );
                }
                Err(error) => {
                    *lock(&CURRENT_HOTKEY) = None;
                    record_log_warn(
                        &thread_app,
                        &format!(
                            "record hotkey {} registration failed: {error:?}",
                            initial.label()
                        ),
                    );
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
                    let previous = registered_shortcut();
                    let outcome = swap_hotkey(
                        || unsafe {
                            let _ = UnregisterHotKey(None, RECORD_HOTKEY_ID);
                        },
                        previous,
                        request.shortcut,
                        |shortcut| register(shortcut).is_ok(),
                    );
                    match outcome {
                        Ok(()) => {
                            *lock(&CURRENT_HOTKEY) = Some(request.shortcut);
                            record_log_info(
                                &thread_app,
                                &format!("record hotkey registered: {}", request.shortcut.label()),
                            );
                            let _ = request.reply.send(Ok(()));
                        }
                        Err(error) => {
                            record_log_warn(
                                &thread_app,
                                &format!(
                                    "record hotkey {} rejected: {}",
                                    request.shortcut.label(),
                                    error.error
                                ),
                            );
                            let _ = request.reply.send(Err(error));
                        }
                    }
                    continue;
                }
                if message.message != WM_HOTKEY {
                    continue;
                }
                if message.wParam.0 as i32 != RECORD_HOTKEY_ID {
                    continue;
                }
                let toggle_app = thread_app.clone();
                tauri::async_runtime::spawn(async move {
                    hotkey_toggle(&toggle_app).await;
                });
            }
            // Leaving the message loop (WM_QUIT from shutdown): release the
            // global shortcut so a new instance can register it immediately.
            unsafe {
                let _ = UnregisterHotKey(None, RECORD_HOTKEY_ID);
            }
            *lock(&CURRENT_HOTKEY) = None;
            HOTKEY_THREAD_ID.store(0, Ordering::SeqCst);
        });
    if let Err(error) = spawned {
        record_log_warn(
            &app,
            &format!("could not start record hotkey thread: {error}"),
        );
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum IdleHotkeyAction {
    HideStartPanel,
    IgnoreScreenshot,
    OpenStartPanel,
}

/// Idle/finished/error hotkey behavior. A visible start capsule is dismissed
/// first (even if a screenshot is also active); otherwise an active screenshot
/// suppresses opening the panel and the normal case opens it.
fn idle_hotkey_action(start_panel_visible: bool, screenshot_active: bool) -> IdleHotkeyAction {
    if start_panel_visible {
        IdleHotkeyAction::HideStartPanel
    } else if screenshot_active {
        IdleHotkeyAction::IgnoreScreenshot
    } else {
        IdleHotkeyAction::OpenStartPanel
    }
}

/// Hotkey toggle semantics: idle/finished/error → hide a visible start panel,
/// else open the panel; countdown/recording → stop gracefully; processing →
/// ignored. A screenshot in progress suppresses opening (never interferes
/// with capture), while a visible start panel always toggles closed.
async fn hotkey_toggle(app: &AppHandle) {
    let Some(state) = app.try_state::<Arc<AppState>>() else {
        return;
    };
    let state = state.inner().clone();
    let (status, starting) = {
        let slot = lock(&state.record.slot);
        (slot.state.status.clone(), slot.starting)
    };
    if starting {
        state
            .log
            .info("record hotkey ignored: recording is starting");
        return;
    }
    match status.as_str() {
        "processing" => {
            state
                .log
                .info("record hotkey ignored: recording is being processed");
            return;
        }
        "countdown" | "recording" => {
            state
                .log
                .info("record hotkey pressed: stopping current recording");
            if let Err(error) = stop_and_wait(app, &state).await {
                state.log.warn(&format!(
                    "record hotkey stop failed: {} / {}",
                    error.error,
                    error.hint.as_deref().unwrap_or("")
                ));
            }
            return;
        }
        _ => {}
    }
    let start_visible = app
        .get_webview_window(RECORD_START_LABEL)
        .and_then(|window| window.is_visible().ok())
        .unwrap_or(false);
    match idle_hotkey_action(
        start_visible,
        state.capture.is_active() || state.selection.is_capture_active(),
    ) {
        IdleHotkeyAction::HideStartPanel => {
            state
                .log
                .info("record hotkey pressed: hiding the start panel");
            hide_record_start(app);
            return;
        }
        IdleHotkeyAction::IgnoreScreenshot => {
            state
                .log
                .info("record hotkey ignored: a screenshot is in progress");
            return;
        }
        IdleHotkeyAction::OpenStartPanel => {}
    }
    state
        .log
        .info("record hotkey pressed: opening the start panel");
    let opened = open_start_panel(app, &state);
    if opened.get("ok").and_then(Value::as_bool) != Some(true) {
        state.log.warn(&format!(
            "record hotkey open start panel failed: {}",
            opened
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("unknown")
        ));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn arg_after<'a>(args: &'a [String], flag: &str) -> &'a str {
        let index = args
            .iter()
            .position(|value| value == flag)
            .unwrap_or_else(|| panic!("missing flag {flag} in {args:?}"));
        args.get(index + 1)
            .map(String::as_str)
            .unwrap_or_else(|| panic!("flag {flag} has no value"))
    }

    #[test]
    fn runtime_state_and_session_serialize_the_contract_camel_case() {
        let countdown = RecordRuntimeState {
            status: "countdown".to_string(),
        session_id: Some("rec-1".to_string()),
        elapsed_ms: 0,
        progress: None,
            remaining_ms: Some(1_500),
            source_label: "DISPLAY1".to_string(),
            error: None,
            hint: None,
            output_path: None,
        };
        let value = serde_json::to_value(&countdown).unwrap();
        assert_eq!(value["status"], "countdown");
        assert_eq!(value["sessionId"], "rec-1");
        assert_eq!(value["elapsedMs"], 0);
        assert_eq!(value["remainingMs"], 1500);
        assert_eq!(value["sourceLabel"], "DISPLAY1");
        assert!(value.get("error").is_none());
        assert!(value.get("hint").is_none());
        assert!(countdown.is_active());
        assert!(!RecordRuntimeState::idle().is_active());

        let session = RecordSession {
            id: "rec-1".to_string(),
            path: "C:\\recordings\\clip.mp4".to_string(),
            raw_path: None,
            name: "clip.mp4".to_string(),
            created_at: 1_700_000_000_000,
            duration_ms: 3_000,
            width: 1280,
            height: 720,
            fps: 30,
            size_bytes: 1_024,
            source_kind: "monitor".to_string(),
            source_label: "DISPLAY1".to_string(),
            audio_mode: "system".to_string(),
            auto_focused: true,
            edited_from: Some("rec-0".to_string()),
            error: None,
        };
        let value = serde_json::to_value(&session).unwrap();
        assert_eq!(value["createdAt"], 1_700_000_000_000u64);
        assert_eq!(value["durationMs"], 3_000);
        assert_eq!(value["sizeBytes"], 1_024);
        assert_eq!(value["sourceKind"], "monitor");
        assert_eq!(value["sourceLabel"], "DISPLAY1");
        assert_eq!(value["audioMode"], "system");
        assert_eq!(value["autoFocused"], true);
        assert_eq!(value["editedFrom"], "rec-0");
        assert!(value.get("rawPath").is_none());
        assert!(value.get("error").is_none());
    }

    #[test]
    fn source_id_parsers_and_browser_classification_are_strict_but_practical() {
        assert_eq!(parse_monitor_index("monitor-0"), Some(0));
        assert_eq!(parse_monitor_index(" monitor-12 "), Some(12));
        assert_eq!(parse_monitor_index("monitor_3"), Some(3));
        assert_eq!(parse_monitor_index("monitor2"), Some(2));
        assert_eq!(parse_monitor_index("1"), Some(1));
        assert_eq!(parse_monitor_index(""), None);
        assert_eq!(parse_monitor_index("monitor-"), None);
        assert_eq!(parse_monitor_index("monitor-x"), None);
        assert_eq!(parse_monitor_index("monitor-2x"), None);
        assert_eq!(parse_monitor_index("-1"), None);

        assert_eq!(
            parse_region_id("-1920, 0, 1280, 720"),
            Some(SourceBounds {
                x: -1920,
                y: 0,
                width: 1280,
                height: 720
            })
        );
        assert_eq!(parse_region_id("0,0,64,64").unwrap().width, 64);
        assert_eq!(parse_region_id("0,0,-5,64"), None);
        assert_eq!(parse_region_id("0,0,640"), None);
        assert_eq!(parse_region_id("x,0,640,480"), None);
        assert_eq!(parse_region_id("0,0,999999999999999,64"), None);

        for app in [
            "chrome.exe",
            "msedge.exe",
            "firefox.exe",
            "brave.exe",
            "opera.exe",
            "vivaldi.exe",
            "CHROME.EXE",
            "C:\\Program Files\\Chrome\\chrome.exe",
        ] {
            assert_eq!(window_kind_for_app(app), "browser", "{app}");
        }
        for app in ["notepad.exe", "Code.exe", "explorer.exe", "Lexora.exe"] {
            assert_eq!(window_kind_for_app(app), "window", "{app}");
        }
        // File Explorer folder windows are legitimate recording targets; the
        // desktop/taskbar surfaces are rejected by their shell class names.
        assert!(!is_excluded_system_app("explorer.exe"));
        assert!(is_excluded_system_app("lexora.exe"));
        assert!(!is_excluded_system_app("chrome.exe"));
        assert!(is_excluded_shell_class("Progman"));
        assert!(is_excluded_shell_class("Shell_TrayWnd"));
        assert!(!is_excluded_shell_class("Chrome_WidgetWin_1"));
    }

    #[test]
    fn region_selection_clamps_to_the_pending_monitor_and_rejects_tiny_rects() {
        // Secondary monitor to the left of the primary.
        let rect =
            validate_region_selection(-2000.0, -20.0, 320.0, 200.0, -1920, 0, 1920, 1080).unwrap();
        assert_eq!(
            rect,
            SourceBounds {
                x: -1920,
                y: 0,
                width: 240,
                height: 180
            }
        );
        let inside =
            validate_region_selection(100.0, 200.0, 640.5, 480.0, 0, 0, 1920, 1080).unwrap();
        assert_eq!((inside.x, inside.y), (100, 200));
        // The overlay rounds half-way coordinates to the nearest physical pixel.
        assert_eq!(inside.width, 641);
        // 64×64 is allowed; 63×64 is not.
        assert!(validate_region_selection(0.0, 0.0, 64.0, 64.0, 0, 0, 1920, 1080).is_ok());
        assert!(validate_region_selection(0.0, 0.0, 63.0, 64.0, 0, 0, 1920, 1080).is_err());
        // Outside the monitor, or only a thin sliver overlapping it.
        assert!(validate_region_selection(2000.0, 0.0, 100.0, 100.0, 0, 0, 1920, 1080).is_err());
        assert!(validate_region_selection(1900.0, 100.0, 100.0, 100.0, 0, 0, 1920, 1080).is_err());
        assert!(validate_region_selection(f64::NAN, 0.0, 100.0, 100.0, 0, 0, 1920, 1080).is_err());
    }

    #[test]
    fn monitor_for_point_prefers_containment_and_falls_back_to_nearest() {
        let monitors = vec![
            MonitorInfo {
                id: "monitor-0".into(),
                name: "left".into(),
                x: -1920,
                y: 0,
                width: 1920,
                height: 1080,
                scale_factor: 1.0,
                primary: false,
            },
            MonitorInfo {
                id: "monitor-1".into(),
                name: "primary".into(),
                x: 0,
                y: 0,
                width: 2560,
                height: 1440,
                scale_factor: 1.5,
                primary: true,
            },
        ];
        assert_eq!(
            monitor_for_point(&monitors, -10, 500).unwrap().id,
            "monitor-0"
        );
        assert_eq!(
            monitor_for_point(&monitors, 100, 100).unwrap().id,
            "monitor-1"
        );
        // Left of every monitor: nearest is monitor-0.
        assert_eq!(
            monitor_for_point(&monitors, -4000, 100).unwrap().id,
            "monitor-0"
        );
        // Below both: the taller primary is closer vertically.
        assert_eq!(
            monitor_for_point(&monitors, 50, 2000).unwrap().id,
            "monitor-1"
        );
    }

    #[test]
    fn ffmpeg_quality_resolution_and_argument_builders_match_the_contract() {
        assert_eq!(quality_crf("high"), 18);
        assert_eq!(quality_crf("balanced"), 22);
        assert_eq!(quality_crf("compact"), 26);
        assert_eq!(quality_crf("unknown"), 22);
        assert_eq!(focus_zoom("subtle"), 1.30);
        assert_eq!(focus_zoom("standard"), 1.50);
        assert_eq!(focus_zoom("strong"), 1.85);

        assert_eq!(compute_output_size(1920, 1080, "source"), (1920, 1080));
        assert_eq!(compute_output_size(2560, 1440, "720p"), (1280, 720));
        assert_eq!(compute_output_size(1280, 720, "1080p"), (1280, 720));
        assert_eq!(compute_output_size(1920, 1080, "480p"), (852, 480));
        assert_eq!(compute_output_size(1919, 1079, "source"), (1918, 1078));
        assert_eq!(compute_output_size(1366, 768, "480p"), (854, 480));
        assert_eq!(compute_output_size(1080, 1920, "720p"), (404, 720));

        let settings = RecordSettings {
            fps: 60,
            quality: "high".into(),
            resolution: "720p".into(),
            show_cursor: false,
            ..RecordSettings::default()
        };
        let bounds = SourceBounds {
            x: -120,
            y: 40,
            width: 1920,
            height: 1080,
        };
        let raw = raw_capture_args(&bounds, 1280, 720, &settings, Path::new("C:\\tmp\\raw.mp4"));
        assert_eq!(arg_after(&raw, "-f"), "gdigrab");
        assert_eq!(arg_after(&raw, "-framerate"), "60");
        assert_eq!(arg_after(&raw, "-draw_mouse"), "0");
        assert_eq!(arg_after(&raw, "-offset_x"), "-120");
        assert_eq!(arg_after(&raw, "-offset_y"), "40");
        assert_eq!(arg_after(&raw, "-video_size"), "1920x1080");
        assert_eq!(arg_after(&raw, "-i"), "desktop");
        assert_eq!(arg_after(&raw, "-vf"), "scale=1280:720:flags=lanczos");
        assert_eq!(arg_after(&raw, "-c:v"), "libx264");
        assert_eq!(arg_after(&raw, "-preset"), "veryfast");
        assert_eq!(arg_after(&raw, "-crf"), "18");
        assert_eq!(arg_after(&raw, "-pix_fmt"), "yuv420p");
        assert_eq!(arg_after(&raw, "-r"), "60");
        assert_eq!(arg_after(&raw, "-movflags"), "+faststart");
        assert!(raw.contains(&"-an".to_string()));
        assert_eq!(raw.last().unwrap(), "C:\\tmp\\raw.mp4");

        let no_audio = mux_args(
            Path::new("raw.mp4"),
            Path::new("audio.wav"),
            Path::new("muxed.mp4"),
            0,
        );
        assert!(!no_audio.contains(&"-itsoffset".to_string()));
        let delayed = mux_args(
            Path::new("raw.mp4"),
            Path::new("audio.wav"),
            Path::new("muxed.mp4"),
            125,
        );
        let offset = delayed
            .iter()
            .position(|value| value == "-itsoffset")
            .unwrap();
        assert_eq!(delayed[offset + 1], "0.125");
        let second_input = delayed
            .iter()
            .enumerate()
            .filter(|(_, value)| value.as_str() == "-i")
            .nth(1)
            .unwrap()
            .0;
        assert!(offset < second_input);
        assert_eq!(arg_after(&delayed, "-c:v"), "copy");
        assert_eq!(arg_after(&delayed, "-c:a"), "aac");
        assert_eq!(arg_after(&delayed, "-b:a"), "160k");
        assert_eq!(arg_after(&delayed, "-movflags"), "+faststart");

        let focus = focus_args(
            Path::new("muxed.mp4"),
            Path::new("focused.mp4"),
            "crop=test",
            "balanced",
        );
        assert_eq!(arg_after(&focus, "-vf"), "crop=test");
        assert_eq!(arg_after(&focus, "-preset"), "ultrafast");
        assert_eq!(arg_after(&focus, "-crf"), "23");
        assert_eq!(arg_after(&focus, "-maxrate"), "8M");
        assert_eq!(arg_after(&focus, "-bufsize"), "16M");
        assert_eq!(arg_after(&focus, "-c:a"), "copy");
        assert_eq!(arg_after(&focus, "-movflags"), "+faststart");
        assert_eq!(
            arg_after(&focus_args(Path::new("a.mp4"), Path::new("b.mp4"), "crop=test", "high"), "-crf"),
            "21"
        );
        assert_eq!(
            arg_after(&focus_args(Path::new("a.mp4"), Path::new("b.mp4"), "crop=test", "compact"), "-crf"),
            "25"
        );

        // Native-size capture skips the identity scale filter.
        let native = raw_capture_args(
            &SourceBounds { x: 0, y: 0, width: 1920, height: 1080 },
            1920,
            1080,
            &settings,
            Path::new("C:\\tmp\\native.mp4"),
        );
        assert!(!native.contains(&"-vf".to_string()));

        let edit = edit_args(
            Path::new("source.mp4"),
            Path::new("out.mp4"),
            1.5,
            2.25,
            false,
        );
        assert_eq!(arg_after(&edit, "-ss"), "1.500");
        assert_eq!(arg_after(&edit, "-t"), "2.250");
        assert_eq!(arg_after(&edit, "-c:v"), "libx264");
        assert_eq!(arg_after(&edit, "-preset"), "veryfast");
        assert_eq!(arg_after(&edit, "-crf"), "20");
        assert_eq!(arg_after(&edit, "-pix_fmt"), "yuv420p");
        assert_eq!(arg_after(&edit, "-c:a"), "aac");
        assert_eq!(arg_after(&edit, "-b:a"), "160k");
        assert!(!edit.contains(&"-an".to_string()));
        assert!(!edit.iter().any(|value| value == "-vf" || value == "-r"));
        let muted = edit_args(
            Path::new("source.mp4"),
            Path::new("out.mp4"),
            0.0,
            1.0,
            true,
        );
        assert!(muted.contains(&"-an".to_string()));
        assert!(!muted.contains(&"-c:a".to_string()));
        assert!(
            !muted.contains(&"-map".to_string())
                || muted.iter().filter(|v| v.as_str() == "-map").count() == 1
        );

        assert_eq!(
            parse_ffmpeg_version(
                "ffmpeg version 9.0.1-full_build-www.gyan.dev Copyright (c) 2026\nbuilt"
            )
            .as_deref(),
            Some("9.0.1-full_build-www.gyan.dev")
        );
        assert_eq!(parse_ffmpeg_version(""), None);
        assert_eq!(parse_fps("30000/1001"), 30);
        assert_eq!(parse_fps("60/1"), 60);
        assert_eq!(parse_fps("0/0"), 0);
        assert_eq!(parse_fps("25"), 25);
    }

    #[test]
    fn edit_range_validation_clamps_only_a_small_container_tail() {
        assert_eq!(
            validate_edit_range(1000.0, 3000.0, 5000).unwrap(),
            (1000, 3000)
        );
        assert_eq!(validate_edit_range(0.0, 5100.0, 5000).unwrap(), (0, 5000));
        assert_eq!(
            validate_edit_range(1000.0, 2100.0, 2000).unwrap(),
            (1000, 2000)
        );
        assert!(validate_edit_range(-1.0, 1000.0, 5000).is_err());
        assert!(validate_edit_range(1000.0, 1000.0, 5000).is_err());
        assert!(validate_edit_range(2000.0, 1000.0, 5000).is_err());
        assert!(validate_edit_range(5000.0, 6000.0, 5000).is_err());
        assert!(validate_edit_range(1000.0, 6000.0, 5000).is_err());
        assert!(validate_edit_range(0.0, 5.0, 5000).is_err());
        assert!(validate_edit_range(f64::NAN, 1000.0, 5000).is_err());
    }

    #[test]
    fn session_filename_dedup_timestamp_format_and_temp_cleanup() {
        let temp = tempfile::tempdir().unwrap();
        let first = unique_output_path(temp.path(), "Lexora-record-20261221-123456", "mp4");
        assert_eq!(
            first.file_name().unwrap().to_string_lossy(),
            "Lexora-record-20261221-123456.mp4"
        );
        File::create(&first).unwrap();
        let second = unique_output_path(temp.path(), "Lexora-record-20261221-123456", "mp4");
        assert_eq!(
            second.file_name().unwrap().to_string_lossy(),
            "Lexora-record-20261221-123456-2.mp4"
        );
        File::create(&second).unwrap();
        let third = unique_output_path(temp.path(), "Lexora-record-20261221-123456", "mp4");
        assert_eq!(
            third.file_name().unwrap().to_string_lossy(),
            "Lexora-record-20261221-123456-3.mp4"
        );
        assert_ne!(first, second);
        assert!(first.exists() && second.exists());

        let time = windows::Win32::Foundation::SYSTEMTIME {
            wYear: 2026,
            wMonth: 12,
            wDay: 21,
            wHour: 5,
            wMinute: 45,
            wSecond: 2,
            ..Default::default()
        };
        assert_eq!(format_compact_timestamp(&time), "20261221-054502");

        let stale = temp.path().join(".lexora-tmp-old");
        fs::create_dir_all(&stale).unwrap();
        fs::write(stale.join("raw.mp4"), b"partial").unwrap();
        let done = temp.path().join("Lexora-record-20261221-123456.mp4");
        let kept = temp.path().join(".lexora-tmp-current");
        fs::create_dir_all(&kept).unwrap();
        let unrelated = temp.path().join("other");
        fs::create_dir_all(&unrelated).unwrap();
        assert_eq!(
            cleanup_stale_temp_dirs(temp.path(), Some(".lexora-tmp-current")),
            1
        );
        assert!(!stale.exists());
        assert!(kept.exists());
        assert!(done.exists());
        assert!(unrelated.exists());
        assert!(cleanup_stale_temp_dirs(temp.path(), None) >= 1);
        assert!(!kept.exists());
        assert!(done.exists());
    }

    #[test]
    fn telemetry_normalisation_and_smoothing_are_clamped_and_centered() {
        let bounds = SourceBounds {
            x: 100,
            y: 50,
            width: 200,
            height: 100,
        };
        let (x, y) = normalize_cursor(200, 100, bounds);
        assert!((x - 0.5).abs() < 1e-9 && (y - 0.5).abs() < 1e-9);
        assert_eq!(normalize_cursor(0, 0, bounds), (0.0, 0.0));
        assert_eq!(normalize_cursor(1000, 1000, bounds), (1.0, 1.0));
        // A secondary monitor can have negative physical coordinates.
        let left = SourceBounds {
            x: -1920,
            y: 0,
            width: 1920,
            height: 1080,
        };
        let (x, y) = normalize_cursor(-960, 540, left);
        assert!((x - 0.5).abs() < 1e-9 && (y - 0.5).abs() < 1e-9);

        let points: Vec<TelemetryPoint> = (0..=4)
            .map(|index| TelemetryPoint {
                t_ms: index as u64 * 33,
                x: [0.0, 1.0, 0.0, 1.0, 0.0][index],
                y: 0.5,
                click: index == 2,
            })
            .collect();
        let smoothed = smooth_telemetry(&points, 1);
        assert_eq!(smoothed.len(), points.len());
        assert!((smoothed[0].x - 0.5).abs() < 1e-9);
        assert!((smoothed[1].x - 1.0 / 3.0).abs() < 1e-9);
        assert!((smoothed[2].x - 2.0 / 3.0).abs() < 1e-9);
        assert!((smoothed[3].x - 1.0 / 3.0).abs() < 1e-9);
        assert!((smoothed[4].x - 0.5).abs() < 1e-9);
        for (before, after) in points.iter().zip(&smoothed) {
            assert_eq!(before.t_ms, after.t_ms);
            assert_eq!(before.click, after.click);
            assert_eq!(after.y, 0.5);
            assert!((0.0..=1.0).contains(&after.x));
        }
        assert!(smooth_telemetry(&[], 4).is_empty());
    }

    #[test]
    fn focus_track_is_interpolated_capped_and_expressed_as_clamped_crop_scale() {
        let points: Vec<TelemetryPoint> = (0..=300)
            .map(|index| TelemetryPoint {
                t_ms: index as u64 * 100,
                x: (index as f64 / 300.0).clamp(0.0, 1.0),
                y: (1.0 - index as f64 / 300.0).clamp(0.0, 1.0),
                click: false,
            })
            .collect();
        let smoothed = smooth_telemetry(&points, 6);
        let track = build_focus_track(&smoothed, 30_000, 200, 300, 1.32);
        assert_eq!(track.len(), 151); // every 200 ms across 30 s
        assert_eq!(track.first().unwrap().t_ms, 0);
        assert_eq!(track.last().unwrap().t_ms, 30_000);
        assert!(track.iter().all(|key| key.zoom == 1.32));
        assert!(track.windows(2).all(|pair| pair[0].t_ms < pair[1].t_ms));
        assert!(track
            .iter()
            .all(|key| (0.0..=1.0).contains(&key.x) && (0.0..=1.0).contains(&key.y)));
        let middle = track[track.len() / 2];
        assert!((middle.x - 0.5).abs() < 0.02);
        assert!((middle.y - 0.5).abs() < 0.02);
        // The sampled values are interpolated from the smoothed track.
        let (sx, sy) = sample_telemetry(&smoothed, 5_050);
        let near = track.iter().find(|key| key.t_ms == 5_000).unwrap();
        assert!((near.x - sample_telemetry(&smoothed, 5_000).0).abs() < 1e-9);
        assert!((near.y - sample_telemetry(&smoothed, 5_000).1).abs() < 1e-9);
        let _ = (sx, sy);

        let long = build_focus_track(&smoothed, 600_000, 200, 300, 1.48);
        assert!(long.len() <= MAX_KEYFRAMES);
        assert_eq!(long.last().unwrap().t_ms, 600_000);

        let filter = build_crop_focus_filter(&track, 1280, 720, 30).unwrap();
        assert!(filter.starts_with("crop=968:544:"));
        assert!(filter.contains("x='max(0,min(iw-968,"));
        assert!(filter.contains("y='max(0,min(ih-544,"));
        assert!(filter.ends_with(",scale=1280:720:flags=bicubic"));
        assert!(filter.contains("lt(t,"));
        assert!(!filter.contains("zoompan"));
        assert!(filter.len() <= MAX_FOCUS_FILTER_CHARS);
        assert!(build_crop_focus_filter(&[], 1280, 720, 30).is_none());

        // Very long recordings adaptively reduce keyframes so the complete
        // filter still fits a Windows command line.
        let long_points: Vec<TelemetryPoint> = (0..=6000)
            .map(|index| TelemetryPoint {
                t_ms: index as u64 * 100,
                x: ((index as f64 * 0.01).sin() + 1.0) / 2.0,
                y: ((index as f64 * 0.02).cos() + 1.0) / 2.0,
                click: false,
            })
            .collect();
        let long_filter =
            build_focus_filter(&long_points, 2_400_000, 1.32, 1920, 1080, 30).unwrap();
        assert!(long_filter.len() <= MAX_FOCUS_FILTER_CHARS);
        assert!(long_filter.contains("lt(t,"));
    }

    #[test]
    fn recording_hotkey_parses_to_alt_q_native_registration() {
        let shortcut = default_record_shortcut();
        assert_eq!(shortcut.label(), DEFAULT_RECORD_SHORTCUT);
        assert_eq!(shortcut.label(), "Alt+Q");
        let (modifiers, virtual_key) = crate::capture::native_hotkey(shortcut);
        assert_eq!(virtual_key, 0x51);
        assert_ne!(modifiers & 0x0001, 0); // MOD_ALT
        assert_eq!(modifiers & 0x0004, 0); // no Shift
        assert_ne!(modifiers & 0x4000, 0); // MOD_NOREPEAT
        assert_eq!(modifiers & 0x0002, 0); // no Ctrl
        assert_eq!(normalize_record_shortcut("alt + shift + r"), "Alt+Shift+R");
        assert_eq!(
            normalize_record_shortcut("not a valid shortcut"),
            DEFAULT_RECORD_SHORTCUT
        );
    }

    #[test]
    fn audio_capture_toggles_are_independent_from_legacy_audio_mode() {
        let mut settings = RecordSettings::default();
        assert!(settings.system_audio_enabled && settings.microphone_enabled);
        assert_eq!(
            planned_audio_sources(&settings),
            vec![AudioSourceKind::System, AudioSourceKind::Microphone]
        );
        assert_eq!(
            audio_track_filename(AudioSourceKind::System),
            "audio-system.wav"
        );
        assert_eq!(
            audio_track_filename(AudioSourceKind::Microphone),
            "audio-mic.wav"
        );

        // The legacy v24 selector must not override the two independent toggles.
        settings.audio_mode = "mute".to_string();
        assert_eq!(
            planned_audio_sources(&settings),
            vec![AudioSourceKind::System, AudioSourceKind::Microphone]
        );
        settings.audio_mode = "microphone".to_string();
        settings.system_audio_enabled = false;
        assert_eq!(
            planned_audio_sources(&settings),
            vec![AudioSourceKind::Microphone]
        );
        settings.system_audio_enabled = true;
        settings.microphone_enabled = false;
        assert_eq!(
            planned_audio_sources(&settings),
            vec![AudioSourceKind::System]
        );
        settings.system_audio_enabled = false;
        assert!(planned_audio_sources(&settings).is_empty());
        settings.audio_mode = "system".to_string();
        settings.microphone_enabled = true;
        assert_eq!(
            planned_audio_sources(&settings),
            vec![AudioSourceKind::Microphone]
        );
    }

    #[test]
    fn mix_audio_args_compensates_delays_and_prevents_clipping() {
        let args = mix_audio_args(
            Path::new("C:\\tmp\\audio-system.wav"),
            80,
            Path::new("C:\\tmp\\audio-mic.wav"),
            0,
            Path::new("C:\\tmp\\audio-mixed.wav"),
        );
        let inputs: Vec<&str> = args
            .iter()
            .enumerate()
            .filter(|(_, value)| value.as_str() == "-i")
            .map(|(index, _)| args[index + 1].as_str())
            .collect();
        assert_eq!(
            inputs,
            vec!["C:\\tmp\\audio-system.wav", "C:\\tmp\\audio-mic.wav"]
        );
        let graph = arg_after(&args, "-filter_complex");
        assert_eq!(
            graph,
            "[0:a]adelay=delays=80:all=1[sys];[1:a]anull[mic];[sys][mic]amix=inputs=2:duration=longest:dropout_transition=0:normalize=1[a]"
        );
        assert_eq!(arg_after(&args, "-map"), "[a]");
        assert_eq!(arg_after(&args, "-c:a"), "pcm_s16le");
        assert_eq!(arg_after(&args, "-ar"), "48000");
        assert_eq!(arg_after(&args, "-ac"), "2");
        assert_eq!(args.last().unwrap(), "C:\\tmp\\audio-mixed.wav");

        // Both delayed, and both zero-delay cases.
        let both_delayed = mix_audio_args(
            Path::new("sys.wav"),
            35,
            Path::new("mic.wav"),
            120,
            Path::new("mixed.wav"),
        );
        let graph = arg_after(&both_delayed, "-filter_complex");
        assert!(graph.contains("[0:a]adelay=delays=35:all=1[sys]"));
        assert!(graph.contains("[1:a]adelay=delays=120:all=1[mic]"));
        assert!(graph.ends_with("normalize=1[a]"));

        let both_zero = mix_audio_args(
            Path::new("sys.wav"),
            0,
            Path::new("mic.wav"),
            0,
            Path::new("mixed.wav"),
        );
        let graph = arg_after(&both_zero, "-filter_complex");
        assert!(graph.starts_with("[0:a]anull[sys];[1:a]anull[mic];"));
        assert!(!graph.contains("adelay"));
    }

    #[test]
    fn monitor_names_prefer_friendly_edid_and_clean_raw_windows_devices() {
        assert_eq!(
            friendly_monitor_name(Some("DELL U2720Q"), Some("\\\\.\\DISPLAY2"), 1),
            "DELL U2720Q"
        );
        assert_eq!(
            friendly_monitor_name(Some("Generic PnP Monitor"), Some("\\\\.\\DISPLAY2"), 1),
            "显示器 2"
        );
        assert_eq!(
            friendly_monitor_name(None, Some("\\\\.\\DISPLAY1"), 0),
            "显示器 1"
        );
        assert_eq!(
            friendly_monitor_name(None, Some("Custom Screen"), 0),
            "Custom Screen"
        );
        assert_eq!(
            friendly_monitor_name(Some("Unknown Monitor 7"), None, 2),
            "显示器 3"
        );
    }

    #[test]
    fn click_effects_add_bounded_reticle_to_focus_filter() {
        let points = vec![
            TelemetryPoint { t_ms: 500, x: 0.5, y: 0.5, click: true },
            TelemetryPoint { t_ms: 560, x: 0.51, y: 0.51, click: true },
            TelemetryPoint { t_ms: 900, x: 0.2, y: 0.2, click: false },
            TelemetryPoint { t_ms: 1500, x: 0.999, y: 0.001, click: true },
        ];
        let effects = build_click_effect_filters(&points, 1920, 1080);
        assert_eq!(effects.len(), 2);
        assert!(effects[0].contains("drawbox="));
        assert!(effects[0].contains("color=white@0.95"));
        assert!(effects[0].contains("0x00E5FF@0.95"));
        assert!(effects[0].contains("between(t,0.500,0.930)"));
        assert!(effects[1].contains("between(t,1.500,1.930)"));
        let mut filter = "crop=100:100:0:0,scale=1920:1080:flags=bicubic".to_string();
        append_click_effects(&mut filter, &points, 1920, 1080);
        assert!(filter.starts_with("drawbox="));
        assert!(filter.ends_with("scale=1920:1080:flags=bicubic"));
        assert!(filter.len() <= MAX_FOCUS_FILTER_CHARS);
        let many: Vec<TelemetryPoint> = (0..240)
            .map(|index| TelemetryPoint { t_ms: index as u64 * 180, x: 0.4, y: 0.6, click: true })
            .collect();
        let mut long = "crop=100:100:0:0,scale=1920:1080:flags=bicubic".to_string();
        append_click_effects(&mut long, &many, 1920, 1080);
        assert!(long.contains("drawbox="));
        assert!(long.len() <= MAX_FOCUS_FILTER_CHARS);
    }

    #[test]
    fn hardware_raw_args_are_low_latency_and_bitrate_scales_with_quality() {
        let mut args = Vec::new();
        append_hardware_h264_args(&mut args, H264RawEncoder::Amf, "12000k", "12000k", "24000k");
        assert!(args.windows(2).any(|pair| pair == ["-c:v", "h264_amf"]));
        assert!(args.windows(2).any(|pair| pair == ["-usage", "lowlatency_high_quality"]));
        assert!(args.windows(2).any(|pair| pair == ["-rc", "cbr"]));
        assert!(args.windows(2).any(|pair| pair == ["-pix_fmt", "nv12"]));
        let mut nvenc = Vec::new();
        append_hardware_h264_args(&mut nvenc, H264RawEncoder::Nvenc, "8000k", "8000k", "16000k");
        assert!(nvenc.windows(2).any(|pair| pair == ["-c:v", "h264_nvenc"]));
        assert!(nvenc.windows(2).any(|pair| pair == ["-zerolatency", "1"]));
        let (high, maxrate, _) = raw_hardware_bitrates(3840, 2160, 60, "high");
        assert_eq!(high, maxrate);
        assert!(high.ends_with('k'));
        assert!(high.trim_end_matches('k').parse::<u64>().unwrap() > 20_000);
        let (compact, _, _) = raw_hardware_bitrates(1280, 720, 30, "compact");
        assert_eq!(compact, "1500k");
        let mut software = raw_capture_args(
            &SourceBounds { x: 0, y: 0, width: 3840, height: 2160 },
            3840,
            2160,
            &RecordSettings { fps: 60, quality: "high".to_string(), show_cursor: false, ..RecordSettings::default() },
            Path::new("C:\\tmp\\raw.mp4"),
        );
        assert!(software.windows(2).any(|pair| pair == ["-preset", "ultrafast"]));
        assert!(software.windows(2).any(|pair| pair == ["-tune", "zerolatency"]));
        assert!(software.iter().all(|value| value != "veryfast"));
        software.clear();
    }

    #[test]
    fn record_bar_tracks_source_top_center_and_clamps_to_display() {
        let monitor = MonitorInfo {
            id: "monitor-0".into(),
            name: "Main".into(),
            x: 0,
            y: 0,
            width: 3840,
            height: 2160,
            scale_factor: 1.5,
            primary: true,
        };
        let display = SourceBounds { x: 0, y: 0, width: 3840, height: 2160 };
        assert_eq!(record_bar_position(display, Some(&monitor), 630, 114), (1605, 36));
        let window = SourceBounds { x: 895, y: 383, width: 1877, height: 1322 };
        assert_eq!(record_bar_position(window, Some(&monitor), 630, 114), (1518, 419));
        let region = SourceBounds { x: 200, y: 150, width: 1280, height: 720 };
        assert_eq!(record_bar_position(region, Some(&monitor), 630, 114), (525, 186));
        let narrow = SourceBounds { x: 20, y: 100, width: 200, height: 100 };
        assert_eq!(record_bar_position(narrow, Some(&monitor), 630, 114), (0, 136));
    }

    #[test]
    fn start_panel_geometry_centers_on_primary_bottom_and_pins_bottom_edge() {
        assert_eq!(normalize_start_panel_height(72.0), Some(72.0));
        assert_eq!(normalize_start_panel_height(460.0), Some(460.0));
        assert_eq!(normalize_start_panel_height(-5.0), Some(72.0));
        assert_eq!(normalize_start_panel_height(10_000.0), Some(540.0));
        assert_eq!(normalize_start_panel_height(f64::NAN), None);
        assert_eq!(normalize_start_panel_height(f64::INFINITY), None);
        assert_eq!(normalize_start_panel_width(100.0), Some(240.0));
        assert_eq!(normalize_start_panel_width(480.0), Some(480.0));
        assert_eq!(normalize_start_panel_width(900.0), Some(660.0));
        assert_eq!(normalize_start_panel_width(f64::NAN), None);

        let wide_monitors = vec![
            MonitorInfo {
                id: "monitor-0".into(),
                name: "left".into(),
                x: -1920,
                y: 0,
                width: 1920,
                height: 1080,
                scale_factor: 1.0,
                primary: false,
            },
            MonitorInfo {
                id: "monitor-1".into(),
                name: "primary".into(),
                x: 0,
                y: -200,
                width: 2560,
                height: 1440,
                scale_factor: 1.0,
                primary: true,
            },
        ];
        let desktop = virtual_desktop_bounds(&wide_monitors).unwrap();
        assert_eq!(
            (desktop.x, desktop.y, desktop.width, desktop.height),
            (-1920, -200, 4480, 1440)
        );
        let primary = MonitorInfo {
            id: "monitor-0".to_string(),
            name: "Primary".to_string(),
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
            scale_factor: 1.0,
            primary: true,
        };
        // A narrower fitted width stays centered on the monitor and even.
        let narrow = start_panel_geometry_with_width(&primary, 480.0, 72.0).unwrap();
        assert_eq!((narrow.width, narrow.logical_width), (480, 480.0));
        assert_eq!(
            narrow.x + narrow.width as i32 / 2,
            primary.x + primary.width as i32 / 2
        );
        let collapsed = start_panel_geometry(&primary, 72.0).unwrap();
        assert_eq!(collapsed.width, 660);
        assert_eq!(collapsed.height, 72);
        assert_eq!(collapsed.x, 630);
        assert_eq!(collapsed.y, 964);
        assert_eq!(collapsed.y + collapsed.height as i32, 1080 - 44);
        let expanded = start_panel_geometry(&primary, 460.0).unwrap();
        assert_eq!((expanded.x, expanded.width), (630, 660));
        assert_eq!((expanded.y, expanded.height), (576, 460));
        // Bottom edge is unchanged by expansion; width stays 660 logical.
        assert_eq!(expanded.y + expanded.height as i32, 1036);
        let clamped = start_panel_geometry(&primary, 10_000.0).unwrap();
        assert_eq!((clamped.height, clamped.logical_height), (540, 540.0));
        assert_eq!(clamped.y + clamped.height as i32, 1036);

        // 150% scaling on an arbitrary primary-monitor origin (negative y):
        // physical geometry is 990x72*1.5..540*1.5, 66 px margin, centered on
        // that monitor, and the bottom edge stays at the same physical pixel.
        let hidpi = MonitorInfo {
            id: "monitor-1".to_string(),
            name: "HiDPI".to_string(),
            x: 2560,
            y: -200,
            width: 2560,
            height: 1440,
            scale_factor: 1.5,
            primary: true,
        };
        let collapsed = start_panel_geometry(&hidpi, 72.0).unwrap();
        assert_eq!((collapsed.width, collapsed.height), (990, 108));
        assert_eq!(collapsed.x, 2560 + (2560 - 990) / 2);
        assert_eq!(collapsed.y + collapsed.height as i32, -200 + 1440 - 66);
        let expanded = start_panel_geometry(&hidpi, 500.0).unwrap();
        assert_eq!((expanded.width, expanded.height), (990, 750));
        assert_eq!(expanded.x, collapsed.x);
        assert_eq!(
            expanded.y + expanded.height as i32,
            collapsed.y + collapsed.height as i32
        );
    }

    #[test]
    fn idle_hotkey_action_toggles_visible_capsule_before_screenshot_guard() {
        assert_eq!(
            idle_hotkey_action(true, false),
            IdleHotkeyAction::HideStartPanel
        );
        // A visible capsule is dismissed by the hotkey even if a screenshot is
        // also active; otherwise a screenshot suppresses opening.
        assert_eq!(
            idle_hotkey_action(true, true),
            IdleHotkeyAction::HideStartPanel
        );
        assert_eq!(
            idle_hotkey_action(false, true),
            IdleHotkeyAction::IgnoreScreenshot
        );
        assert_eq!(
            idle_hotkey_action(false, false),
            IdleHotkeyAction::OpenStartPanel
        );
    }

    fn wait_child_graceful(child: &mut Child, timeout: Duration) -> bool {
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(b"q\n");
            let _ = stdin.flush();
        }
        let deadline = Instant::now() + timeout;
        loop {
            match child.try_wait() {
                Ok(Some(status)) => return status.success(),
                Ok(None) if Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(40))
                }
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return false;
                }
            }
        }
    }

    fn write_test_wav(path: &Path, frames: usize) {
        let data_bytes = (frames * 4) as u32;
        let mut bytes = Vec::with_capacity(44 + data_bytes as usize);
        bytes.extend_from_slice(&crate::record_audio::build_wav_header(data_bytes));
        for index in 0..frames {
            let sample = (index as f32 * 2.0 * std::f32::consts::PI * 440.0 / 48_000.0).sin() * 0.1;
            let pcm = crate::record_audio::float_to_i16(sample).to_le_bytes();
            bytes.extend_from_slice(&pcm);
            bytes.extend_from_slice(&pcm);
        }
        fs::write(path, bytes).unwrap();
    }

    /// Manual end-to-end FFmpeg smoke test (ignored by default): a real 2.4s
    /// gdigrab capture of the primary monitor's top-left 640×360 region, a
    /// synthetic WAV mux, the zoompan auto-focus filter, ffprobe metadata and
    /// a trim+mute edit. Run with:
    /// `cargo test real_ffmpeg_gdigrab_mux_focus_edit_smoke -- --ignored --nocapture`
    #[test]
    #[ignore = "requires a Windows desktop and FFmpeg/ffprobe on PATH"]
    fn real_ffmpeg_gdigrab_mux_focus_edit_smoke() {
        let settings = RecordSettings {
            fps: 30,
            quality: "compact".into(),
            resolution: "source".into(),
            show_cursor: true,
            ..RecordSettings::default()
        };
        let tool = probe_ffmpeg(&settings).expect("ffmpeg must be available for smoke test");
        let monitors = enumerate_monitors().expect("monitors");
        let monitor = monitors
            .iter()
            .find(|monitor| monitor.primary)
            .unwrap_or(&monitors[0]);
        assert!(
            monitor.width >= 700 && monitor.height >= 420,
            "desktop too small: {:?}",
            monitor
        );
        let bounds = SourceBounds {
            x: monitor.x + 30,
            y: monitor.y + 30,
            width: 640,
            height: 360,
        };
        let temp = tempfile::tempdir().unwrap();
        let raw_path = temp.path().join("raw.mp4");
        let raw_log = temp.path().join("raw.log");
        let raw_args = raw_capture_args(&bounds, 640, 360, &settings, &raw_path);
        let mut child = spawn_ffmpeg(&tool, &raw_args, true, &raw_log).expect("spawn gdigrab");
        std::thread::sleep(Duration::from_millis(2_400));
        let raw_exited = child.try_wait().unwrap();
        if let Some(status) = raw_exited {
            panic!(
                "gdigrab exited early: {status:?}; log={}",
                read_log_tail(&raw_log, 2_000)
            );
        }
        assert!(
            wait_child_graceful(&mut child, Duration::from_secs(12)),
            "gdigrab did not stop gracefully; log={}",
            read_log_tail(&raw_log, 2_000)
        );
        assert!(
            file_has_content(&raw_path),
            "raw missing; log={}",
            read_log_tail(&raw_log, 2_000)
        );
        let raw_probe = probe_media(&tool, &raw_path).expect("ffprobe raw via ffprobe");
        println!(
            "raw: {} ms {}x{}@{} fps {}",
            raw_probe.duration_ms,
            raw_probe.width,
            raw_probe.height,
            raw_probe.fps,
            raw_log.display()
        );
        assert_eq!((raw_probe.width, raw_probe.height), (640, 360));
        assert!(
            (1_500..=5_000).contains(&raw_probe.duration_ms),
            "raw duration {}",
            raw_probe.duration_ms
        );

        let wav_path = temp.path().join("audio.wav");
        write_test_wav(&wav_path, 48_000 * 24 / 10);
        let muxed_path = temp.path().join("muxed.mp4");
        let mux_log = temp.path().join("mux.log");
        let mux_slot = Arc::new(Mutex::new(None));
        run_ffmpeg_tracked(
            &tool,
            &mux_args(&raw_path, &wav_path, &muxed_path, 80),
            &mux_log,
            &mux_slot,
        )
        .unwrap_or_else(|error| {
            panic!(
                "mux failed: {:?}; log={}",
                error,
                read_log_tail(&mux_log, 2_000)
            )
        });
        assert!(file_has_content(&muxed_path));
        let mux_probe = probe_media(&tool, &muxed_path).expect("ffprobe muxed");
        assert!((1_500..=5_500).contains(&mux_probe.duration_ms));
        // Muxed output must contain an AAC audio stream.
        let ffprobe = ffprobe_program(&tool);
        let streams = hidden_command(&ffprobe)
            .args([
                "-v",
                "error",
                "-show_entries",
                "stream=codec_type,codec_name",
                "-of",
                "csv=p=0",
            ])
            .arg(&muxed_path)
            .output()
            .unwrap();
        let streams_text = String::from_utf8_lossy(&streams.stdout);
        println!("muxed streams:\n{streams_text}");
        assert!(
            streams_text.contains("audio"),
            "muxed output has no audio stream"
        );
        assert!(streams_text.contains("aac"), "audio stream is not AAC");
        assert!(streams_text.contains("h264"), "video stream is not H.264");
        assert_eq!(probe_has_audio(&tool, &muxed_path), Some(true));
        assert_eq!(probe_has_audio(&tool, &raw_path), Some(false));

        // v25 dual audio path: mix system + microphone WAVs with amix/adelay,
        // verify the mixed WAV format/duration, then mux it with the raw video.
        let mic_path = temp.path().join("audio-mic.wav");
        write_test_wav(&mic_path, 48_000 * 24 / 10);
        let mixed_path = temp.path().join("audio-mixed.wav");
        let mix_log = temp.path().join("mix.log");
        let mix_slot = Arc::new(Mutex::new(None));
        let mix_args_dual = mix_audio_args(&wav_path, 40, &mic_path, 120, &mixed_path);
        run_ffmpeg_tracked(&tool, &mix_args_dual, &mix_log, &mix_slot).unwrap_or_else(|error| {
            panic!(
                "dual mix failed: {:?}; log={}",
                error,
                read_log_tail(&mix_log, 2_000)
            )
        });
        assert!(file_has_content(&mixed_path));
        let mixed_meta = hidden_command(&ffprobe)
            .args([
                "-v",
                "error",
                "-show_entries",
                "stream=codec_name,sample_rate,channels:format=duration",
                "-of",
                "json",
            ])
            .arg(&mixed_path)
            .output()
            .unwrap();
        let mixed_json: Value = serde_json::from_slice(&mixed_meta.stdout).unwrap();
        let mixed_stream = &mixed_json["streams"][0];
        let mixed_duration = json_duration(mixed_json.pointer("/format/duration")).unwrap_or(0.0);
        println!(
            "dual mix: codec={} rate={} channels={} duration={:.3}s",
            mixed_stream["codec_name"],
            mixed_stream["sample_rate"],
            mixed_stream["channels"],
            mixed_duration
        );
        assert_eq!(mixed_stream["codec_name"], "pcm_s16le");
        assert_eq!(mixed_stream["sample_rate"], "48000");
        assert_eq!(mixed_stream["channels"], 2);
        // Both 2.4s sources with 40ms/120ms leading silence: amix keeps the
        // longest delayed tail (~2.52s), without clipping normalization.
        assert!(
            (2.35..=2.8).contains(&mixed_duration),
            "unexpected mixed duration {mixed_duration}"
        );
        let muxed_both_path = temp.path().join("muxed-both.mp4");
        let mux_both_log = temp.path().join("mux-both.log");
        let mux_both_slot = Arc::new(Mutex::new(None));
        run_ffmpeg_tracked(
            &tool,
            &mux_args(&raw_path, &mixed_path, &muxed_both_path, 0),
            &mux_both_log,
            &mux_both_slot,
        )
        .unwrap_or_else(|error| {
            panic!(
                "dual mux failed: {:?}; log={}",
                error,
                read_log_tail(&mux_both_log, 2_000)
            )
        });
        let both_probe = probe_media(&tool, &muxed_both_path).expect("ffprobe both muxed");
        let both_streams = hidden_command(&ffprobe)
            .args([
                "-v",
                "error",
                "-show_entries",
                "stream=codec_type,codec_name",
                "-of",
                "csv=p=0",
            ])
            .arg(&muxed_both_path)
            .output()
            .unwrap();
        let both_streams = String::from_utf8_lossy(&both_streams.stdout);
        println!(
            "dual muxed: {} ms {}x{} streams={}",
            both_probe.duration_ms,
            both_probe.width,
            both_probe.height,
            both_streams.replace('\n', " ")
        );
        assert!(both_streams.contains("h264") && both_streams.contains("video"));
        assert!(both_streams.contains("aac") && both_streams.contains("audio"));

        // Synthetic mouse telemetry covering the recording duration.
        let duration_ms = mux_probe.duration_ms.max(2_400);
        let telemetry: Vec<TelemetryPoint> = (0..=(duration_ms / 33) as usize)
            .map(|index| {
                let t_ms = index as u64 * 33;
                let phase = t_ms as f64 / duration_ms.max(1) as f64;
                TelemetryPoint {
                    t_ms,
                    x: (0.2 + 0.6 * phase).clamp(0.0, 1.0),
                    y: (0.3 + 0.4 * (phase * std::f64::consts::PI).sin()).clamp(0.0, 1.0),
                    click: index % 20 == 0,
                }
            })
            .collect();
        let smoothed = smooth_telemetry(&telemetry, 6);
        let filter =
            build_focus_filter(&smoothed, duration_ms, focus_zoom("standard"), 640, 360, 30)
                .expect("crop focus filter");
        assert!(filter.len() <= MAX_FOCUS_FILTER_CHARS);
        let focused_path = temp.path().join("focused.mp4");
        let focus_log = temp.path().join("focus.log");
        let focus_slot = Arc::new(Mutex::new(None));
        run_ffmpeg_tracked(
            &tool,
            &focus_args(&muxed_path, &focused_path, &filter, "balanced"),
            &focus_log,
            &focus_slot,
        )
        .unwrap_or_else(|error| {
            panic!(
                "focus failed: {:?}; filter_len={}; log={}",
                error,
                filter.len(),
                read_log_tail(&focus_log, 2_000)
            )
        });
        let focused_probe = probe_media(&tool, &focused_path).expect("ffprobe focused");
        println!(
            "focused: {} ms {}x{}@{} fps; filter_len={}",
            focused_probe.duration_ms,
            focused_probe.width,
            focused_probe.height,
            focused_probe.fps,
            filter.len()
        );
        assert_eq!((focused_probe.width, focused_probe.height), (640, 360));
        let delta = (focused_probe.duration_ms as i64 - mux_probe.duration_ms as i64).abs();
        assert!(
            delta <= 350,
            "auto-focus changed duration: mux={} focused={}",
            mux_probe.duration_ms,
            focused_probe.duration_ms
        );
        let focused_streams = hidden_command(&ffprobe)
            .args([
                "-v",
                "error",
                "-show_entries",
                "stream=codec_type,codec_name",
                "-of",
                "csv=p=0",
            ])
            .arg(&focused_path)
            .output()
            .unwrap();
        let focused_streams = String::from_utf8_lossy(&focused_streams.stdout);
        assert!(
            focused_streams.contains("audio") && focused_streams.contains("aac"),
            "focus lost audio: {focused_streams}"
        );

        // Accurate trim + mute export (different range from the source).
        let edited_path = temp.path().join("edited.mp4");
        let edit_log = temp.path().join("edit.log");
        let edit_slot = Arc::new(Mutex::new(None));
        let edit = edit_args(&muxed_path, &edited_path, 0.5, 1.2, true);
        run_ffmpeg_tracked(&tool, &edit, &edit_log, &edit_slot).unwrap_or_else(|error| {
            panic!(
                "edit failed: {:?}; log={}",
                error,
                read_log_tail(&edit_log, 2_000)
            )
        });
        let edited_probe = probe_media(&tool, &edited_path).expect("ffprobe edited");
        println!(
            "edited (mute): {} ms {}x{}@{} fps",
            edited_probe.duration_ms, edited_probe.width, edited_probe.height, edited_probe.fps
        );
        assert_eq!((edited_probe.width, edited_probe.height), (640, 360));
        assert!(
            (950..=1_450).contains(&edited_probe.duration_ms),
            "edited duration {}",
            edited_probe.duration_ms
        );
        let edited_streams = hidden_command(&ffprobe)
            .args([
                "-v",
                "error",
                "-show_entries",
                "stream=codec_type",
                "-of",
                "csv=p=0",
            ])
            .arg(&edited_path)
            .output()
            .unwrap();
        let edited_streams = String::from_utf8_lossy(&edited_streams.stdout);
        assert!(
            !edited_streams.contains("audio"),
            "muted edit still has audio: {edited_streams}"
        );
        // Non-muted edit re-encodes audio to AAC 160k and keeps the video.
        let edited_audio_path = temp.path().join("edited-audio.mp4");
        let edit_audio_log = temp.path().join("edit-audio.log");
        let edit_audio_slot = Arc::new(Mutex::new(None));
        let edit_audio = edit_args(&muxed_path, &edited_audio_path, 0.3, 0.8, false);
        run_ffmpeg_tracked(&tool, &edit_audio, &edit_audio_log, &edit_audio_slot).unwrap_or_else(
            |error| {
                panic!(
                    "non-muted edit failed: {:?}; log={}",
                    error,
                    read_log_tail(&edit_audio_log, 2_000)
                )
            },
        );
        let edited_audio_probe =
            probe_media(&tool, &edited_audio_path).expect("ffprobe non-muted edit");
        let edited_audio_streams = hidden_command(&ffprobe)
            .args([
                "-v",
                "error",
                "-show_entries",
                "stream=codec_type,codec_name",
                "-of",
                "csv=p=0",
            ])
            .arg(&edited_audio_path)
            .output()
            .unwrap();
        let edited_audio_streams = String::from_utf8_lossy(&edited_audio_streams.stdout);
        println!(
            "edited (audio kept): {} ms {}x{} streams={}",
            edited_audio_probe.duration_ms,
            edited_audio_probe.width,
            edited_audio_probe.height,
            edited_audio_streams.replace('\n', " ")
        );
        assert!((650..=1_050).contains(&edited_audio_probe.duration_ms));
        assert_eq!(probe_has_audio(&tool, &edited_audio_path), Some(true));
        assert!(edited_audio_streams.contains("aac"));
        assert!(
            file_has_content(&raw_path) && file_has_content(&muxed_path),
            "originals must remain untouched"
        );
        println!("smoke temp: {}", temp.path().display());
    }

    /// Manual proof that a long adaptive zoompan expression (tens of KB) is
    /// accepted by FFmpeg 9 and still produces a video of the input duration.
    #[test]
    #[ignore = "requires FFmpeg/ffprobe on PATH"]
    fn real_ffmpeg_long_zoompan_expression_smoke() {
        let settings = RecordSettings::default();
        let tool = probe_ffmpeg(&settings).expect("ffmpeg");
        let temp = tempfile::tempdir().unwrap();
        let input = temp.path().join("synthetic.mp4");
        let status = hidden_command(&tool.program)
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=640x360:rate=30:duration=1.2",
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-pix_fmt",
                "yuv420p",
            ])
            .arg(&input)
            .status()
            .expect("synthetic input");
        assert!(status.success() && file_has_content(&input));
        // 100s of oscillating cursor motion; the adaptive builder must reduce
        // keyframes so the complete filter fits under our 28k-char budget.
        let points: Vec<TelemetryPoint> = (0..=10_000)
            .map(|index| TelemetryPoint {
                t_ms: index as u64 * 10,
                x: (0.5 + 0.45 * (index as f64 * 0.013).sin()).clamp(0.0, 1.0),
                y: (0.5 + 0.45 * (index as f64 * 0.017).cos()).clamp(0.0, 1.0),
                click: false,
            })
            .collect();
        let smoothed = smooth_telemetry(&points, 6);
        let filter =
            build_focus_filter(&smoothed, 100_000, 1.32, 640, 360, 30).expect("long filter");
        println!("long filter length: {} chars", filter.len());
        assert!(filter.len() <= MAX_FOCUS_FILTER_CHARS);
        assert!(
            filter.len() > 12_000,
            "expected a genuinely large multi-keyframe expression"
        );
        let output = temp.path().join("long-focus.mp4");
        let log = temp.path().join("long-focus.log");
        let slot = Arc::new(Mutex::new(None));
        run_ffmpeg_tracked(&tool, &focus_args(&input, &output, &filter, "balanced"), &log, &slot)
            .unwrap_or_else(|error| {
                panic!(
                    "long focus failed: {:?}; log={}",
                    error,
                    read_log_tail(&log, 4_000)
                )
            });
        let probe = probe_media(&tool, &output).expect("ffprobe long focus");
        println!(
            "long-focus duration: {} ms, {}x{}",
            probe.duration_ms, probe.width, probe.height
        );
        assert_eq!((probe.width, probe.height), (640, 360));
        assert!(
            (900..=1_500).contains(&probe.duration_ms),
            "long expression changed duration: {}",
            probe.duration_ms
        );
    }
}
