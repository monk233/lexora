//! Small Win32 helpers: cursor position, monitor work area, DPI.
//!
//! All values returned here are **physical pixels**, matching what UI Automation
//! and the low-level input hooks report. Tauri window positions are logical
//! pixels, so callers divide by the monitor scale factor.

use std::time::Duration;
use std::os::windows::ffi::OsStrExt;

use windows::core::PCWSTR;
use windows::Win32::Foundation::POINT;
use windows::Win32::Foundation::{HANDLE, HGLOBAL, LPARAM, WPARAM};
use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_TRANSITIONS_FORCEDISABLED};
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromPoint, HMONITOR, MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardSequenceNumber,
    IsClipboardFormatAvailable, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
};
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentProcessId, GetCurrentThreadId};
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, GetSystemMetricsForDpi, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::Shell::{ExtractIconExW, DROPFILES};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, GetDoubleClickTime, MapVirtualKeyW, SendInput, INPUT, INPUT_0,
    INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP,
    MAPVK_VK_TO_VSC, MOUSEEVENTF_HWHEEL, MOUSEEVENTF_WHEEL, MOUSEINPUT, VIRTUAL_KEY, VK_C,
    VK_CONTROL, VK_LBUTTON, VK_LCONTROL, VK_LMENU, VK_LSHIFT, VK_LWIN, VK_MENU, VK_RBUTTON,
    VK_RCONTROL, VK_RMENU, VK_RSHIFT, VK_RWIN, VK_SHIFT,
};
use windows::Win32::UI::WindowsAndMessaging::{
    BringWindowToTop, GetAncestor, GetCursorInfo, GetCursorPos, GetForegroundWindow,
    GetSystemMetrics, GetTopWindow, GetWindow, GetWindowLongPtrW, GetWindowRect,
    GetWindowThreadProcessId, IsWindowVisible, LoadCursorW, SetCursorPos, SetForegroundWindow,
    SendMessageW, SetWindowLongPtrW, SetWindowDisplayAffinity, SetWindowPos, WindowFromPoint,
    CURSORINFO, CURSOR_SHOWING, GA_ROOT, GWL_EXSTYLE, GW_HWNDNEXT, HWND_TOP, ICON_BIG, ICON_SMALL,
    IDC_IBEAM, WM_SETICON, WDA_EXCLUDEFROMCAPTURE, WDA_NONE, SM_CXDOUBLECLK, SM_CXDRAG,
    SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SWP_FRAMECHANGED,
    SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SYSTEM_METRICS_INDEX, WHEEL_DELTA,
    WS_EX_NOACTIVATE,
};

#[derive(Debug, Clone, Copy)]
pub struct WorkArea {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl WorkArea {
    pub fn width(&self) -> i32 {
        self.right - self.left
    }
    pub fn height(&self) -> i32 {
        self.bottom - self.top
    }
}

pub fn cursor_physical() -> (i32, i32) {
    let mut point = POINT::default();
    unsafe {
        let _ = GetCursorPos(&mut point);
    }
    (point.x, point.y)
}

/// Returns `true` when the system cursor is currently visible and using the
/// standard text-selection I-beam shape (`IDC_IBEAM`).
pub fn is_ibeam_cursor() -> bool {
    let mut info = CURSORINFO {
        cbSize: std::mem::size_of::<CURSORINFO>() as u32,
        ..Default::default()
    };
    unsafe {
        if GetCursorInfo(&mut info).is_err() {
            return false;
        }
        if (info.flags.0 & CURSOR_SHOWING.0) == 0 {
            return false;
        }
        let Ok(ibeam) = LoadCursorW(None, IDC_IBEAM) else {
            return false;
        };
        info.hCursor == ibeam
    }
}

/// Applies the embedded vermilion brand icon as both the large (taskbar) and
/// small (title-bar) window icon. Tauri's default only sets ICON_SMALL, so the
/// taskbar kept falling back to the old purple executable/class icon cached by
/// Explorer.
pub fn apply_brand_icons(app: &tauri::AppHandle) {
    use tauri::Manager;
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let wide: Vec<u16> = exe
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut large = windows::Win32::UI::WindowsAndMessaging::HICON::default();
    let mut small = windows::Win32::UI::WindowsAndMessaging::HICON::default();
    let count = unsafe {
        ExtractIconExW(
            PCWSTR(wide.as_ptr()),
            0,
            Some(&mut large),
            Some(&mut small),
            1,
        )
    };
    if count == 0 {
        return;
    }
    for (_, window) in app.webview_windows() {
        let Ok(hwnd) = window.hwnd() else {
            continue;
        };
        unsafe {
            if !large.is_invalid() {
                let _ = SendMessageW(
                    hwnd,
                    WM_SETICON,
                    Some(WPARAM(ICON_BIG as usize)),
                    Some(LPARAM(large.0 as isize)),
                );
            }
            if !small.is_invalid() {
                let _ = SendMessageW(
                    hwnd,
                    WM_SETICON,
                    Some(WPARAM(ICON_SMALL as usize)),
                    Some(LPARAM(small.0 as isize)),
                );
            }
        }
    }
}

/// Excludes a Lexora window from Windows Graphics Capture (or restores it).
/// Used for the live long-shot overlay: its dimming mask must stay visible to
/// the user but must not be baked into frames captured for stitching.
pub fn set_capture_excluded(window: &tauri::WebviewWindow, excluded: bool) -> bool {
    let Ok(hwnd) = window.hwnd() else {
        return false;
    };
    unsafe {
        SetWindowDisplayAffinity(
            hwnd,
            if excluded {
                WDA_EXCLUDEFROMCAPTURE
            } else {
                WDA_NONE
            },
        )
        .is_ok()
    }
}

/// Moves the physical cursor position (used to aim the long-screenshot scroll).
pub fn set_cursor_position(x: i32, y: i32) {
    unsafe {
        let _ = SetCursorPos(x, y);
    }
}

/// Sends `notches` mouse-wheel steps (positive = scroll down) through
/// `SendInput`, i.e. exactly what a real wheel would generate. Returns whether
/// the input was accepted by the OS.
pub fn scroll_wheel_notches(notches: i32) -> bool {
    send_wheel(MOUSEEVENTF_WHEEL, notches)
}

/// Sends `notches` horizontal wheel steps (positive = scroll right).
pub fn scroll_wheel_horizontal(notches: i32) -> bool {
    send_wheel(MOUSEEVENTF_HWHEEL, notches)
}

/// Whether Escape was pressed since the previous call (`GetAsyncKeyState`'s low
/// bit remembers the press until it is queried). Used by the manual long
/// screenshot: Esc cancels it even though the overlay is click-through and the
/// keyboard focus belongs to the scrolled application.
pub fn escape_pressed() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_ESCAPE};
    unsafe { (GetAsyncKeyState(VK_ESCAPE.0 as i32) & 0x0001) != 0 }
}

/// Whether the physical cursor is inside `(left, top, width, height)`.
pub fn cursor_inside(left: i32, top: i32, width: i32, height: i32) -> bool {
    let (x, y) = cursor_physical();
    x >= left && x < left.saturating_add(width) && y >= top && y < top.saturating_add(height)
}

fn send_wheel(
    flags: windows::Win32::UI::Input::KeyboardAndMouse::MOUSE_EVENT_FLAGS,
    notches: i32,
) -> bool {
    if notches == 0 {
        return true;
    }
    // A negative wheel delta scrolls down/right.
    let delta = -(WHEEL_DELTA as i32 * notches);
    let input = INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT {
                dx: 0,
                dy: 0,
                mouseData: delta as u32,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };
    unsafe { SendInput(&[input], std::mem::size_of::<INPUT>() as i32) == 1 }
}

/// Disables DWM open/close transitions for one of our windows. Without this the
/// transparent capture overlay fades out over ~150 ms when hidden, which reads as
/// a flash/jitter on exit (round 21). Returns `false` on unsupported systems.
pub fn disable_transitions(window: &tauri::WebviewWindow) -> bool {
    let Ok(hwnd) = window.hwnd() else {
        return false;
    };
    let value: i32 = 1;
    unsafe {
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_TRANSITIONS_FORCEDISABLED,
            &value as *const i32 as *const core::ffi::c_void,
            std::mem::size_of::<i32>() as u32,
        )
        .is_ok()
    }
}

/// Adds `WS_EX_NOACTIVATE` to one of our windows so showing/clicking it never
/// takes the foreground away from the application the user is scrolling
/// (contract §11.14). Buttons still receive mouse input; keyboard stays with the
/// previously active window. Returns `false` when the style cannot be applied.
pub fn set_no_activate(window: &tauri::WebviewWindow) -> bool {
    let Ok(hwnd) = window.hwnd() else {
        return false;
    };
    unsafe {
        let current = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let style = current | WS_EX_NOACTIVATE.0 as isize;
        if style != current {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style);
            // Style changes only take effect after a frame change.
            let _ = SetWindowPos(
                hwnd,
                None,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED,
            );
        }
    }
    true
}

/// Brings the top-level window under `(x, y)` to the foreground so synthetic
/// wheel input is delivered to it (Windows routes wheel events to the focused
/// window unless "scroll inactive windows on hover" is enabled). Our own hidden
/// overlay never appears under the cursor, so this targets the application being
/// captured. Failures are ignored (the long screenshot then relies on the hover
/// setting).
pub fn focus_window_at(x: i32, y: i32) -> bool {
    unsafe {
        // WindowFromPoint can return our own click-through/topmost capture or
        // long-shot overlay sitting above the real target. Walk the top-level
        // z-order instead and pick the first visible window of another process
        // whose bounds contain the point.
        let mut target = windows::Win32::Foundation::HWND::default();
        let mut current = GetTopWindow(None).unwrap_or_default();
        while !current.is_invalid() {
            if IsWindowVisible(current).as_bool() {
                let mut pid = 0u32;
                GetWindowThreadProcessId(current, Some(&mut pid));
                if pid != GetCurrentProcessId() {
                    let mut rect = windows::Win32::Foundation::RECT::default();
                    if GetWindowRect(current, &mut rect).is_ok()
                        && x >= rect.left
                        && x < rect.right
                        && y >= rect.top
                        && y < rect.bottom
                    {
                        target = current;
                        break;
                    }
                }
            }
            current = match GetWindow(current, GW_HWNDNEXT) {
                Ok(next) => next,
                Err(_) => break,
            };
        }
        if target.is_invalid() {
            let hwnd = WindowFromPoint(POINT { x, y });
            if hwnd.is_invalid() {
                return false;
            }
            let root = GetAncestor(hwnd, GA_ROOT);
            target = if root.is_invalid() { hwnd } else { root };
            let mut pid = 0u32;
            GetWindowThreadProcessId(target, Some(&mut pid));
            if pid == GetCurrentProcessId() {
                return false;
            }
        }
        // Raise it in the z-order (works even when another app owns the
        // foreground), then hand focus over by temporarily attaching to the
        // foreground thread's input queue (bypasses the foreground lock without
        // synthesizing keyboard input, which could open e.g. a menu).
        let _ = SetWindowPos(
            target,
            Some(HWND_TOP),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
        let foreground_thread = GetWindowThreadProcessId(GetForegroundWindow(), None);
        let current_thread = GetCurrentThreadId();
        let attached = foreground_thread != 0
            && foreground_thread != current_thread
            && AttachThreadInput(current_thread, foreground_thread, true).as_bool();
        let _ = BringWindowToTop(target);
        let focused = SetForegroundWindow(target).as_bool();
        if attached {
            let _ = AttachThreadInput(current_thread, foreground_thread, false);
        }
        focused
    }
}

/// Clamps a window's physical top-left position so a `width`×`height` window
/// stays fully inside `work` (pure, shared by the picker and pin window drags).
pub fn clamp_to_work_area(x: i32, y: i32, width: i32, height: i32, work: &WorkArea) -> (i32, i32) {
    let max_x = work.right - width.max(1);
    let x = if max_x >= work.left {
        x.clamp(work.left, max_x)
    } else {
        work.left
    };
    let max_y = work.bottom - height.max(1);
    let y = if max_y >= work.top {
        y.clamp(work.top, max_y)
    } else {
        work.top
    };
    (x, y)
}

/// Bounding box of the whole virtual desktop in **physical** pixels, i.e. every
/// monitor combined. The origin is negative when a monitor sits left of / above
/// the primary one. Used to let panels and pinned windows travel between
/// monitors instead of being clamped to the work area of a single monitor.
pub fn virtual_screen_bounds() -> WorkArea {
    unsafe {
        let left = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let top = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let width = GetSystemMetrics(SM_CXVIRTUALSCREEN);
        let height = GetSystemMetrics(SM_CYVIRTUALSCREEN);
        if width > 0 && height > 0 {
            WorkArea {
                left,
                top,
                right: left + width,
                bottom: top + height,
            }
        } else {
            // Metrics unavailable: fall back to a conservative single screen.
            WorkArea {
                left: 0,
                top: 0,
                right: 1920,
                bottom: 1080,
            }
        }
    }
}

/// Clamps a window position so the whole window stays inside the **virtual
/// desktop** (all monitors). Unlike `clamp_to_work_area` this does not lock a
/// panel to one monitor, so it can be dragged across monitors (user request).
pub fn clamp_to_virtual_screen(x: i32, y: i32, width: i32, height: i32) -> (i32, i32) {
    clamp_to_work_area(x, y, width, height, &virtual_screen_bounds())
}

/// Maximum interval between two clicks of a double click (system setting).
///
/// `GetDoubleClickTime` has no documented failure mode and is cheap enough to
/// call from the low-level hook callback; no UIA or blocking work is involved.
pub fn double_click_time() -> Duration {
    Duration::from_millis(u64::from(unsafe { GetDoubleClickTime() }))
}

fn monitor_from_point(x: i32, y: i32) -> HMONITOR {
    unsafe { MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST) }
}

/// Work area (screen minus taskbar) of the monitor containing the point.
pub fn work_area_physical(x: i32, y: i32) -> WorkArea {
    let monitor = monitor_from_point(x, y);
    let mut info = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if !monitor.is_invalid() && unsafe { GetMonitorInfoW(monitor, &mut info) }.as_bool() {
        WorkArea {
            left: info.rcWork.left,
            top: info.rcWork.top,
            right: info.rcWork.right,
            bottom: info.rcWork.bottom,
        }
    } else {
        // Fall back to the primary screen bounds; still better than panicking.
        WorkArea {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1080,
        }
    }
}

/// Effective DPI scale (1.0 = 100%) of the monitor containing the point.
pub fn monitor_scale_factor(x: i32, y: i32) -> f64 {
    let monitor = monitor_from_point(x, y);
    if monitor.is_invalid() {
        return 1.0;
    }
    let mut dpi_x = 96u32;
    let mut dpi_y = 96u32;
    let result = unsafe { GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y) };
    if result.is_ok() && dpi_x > 0 {
        dpi_x as f64 / 96.0
    } else {
        1.0
    }
}

// ---------------------------------------------------------------------------
// Selection gesture metrics (DPI aware)
// ---------------------------------------------------------------------------

/// Physical distance (px) that turns a mouse press into a selection drag.
///
/// `SM_CXDRAG` is 4 logical pixels on a default system; scaling it through
/// `GetSystemMetricsForDpi` keeps the threshold identical to what the shell
/// itself uses for drags on every monitor (a hard-coded 6 px was too strict on
/// 100% screens and too loose on 200% ones).
pub fn drag_threshold_physical(x: i32, y: i32) -> f64 {
    system_metric_physical(SM_CXDRAG, x, y)
}

/// Physical double-click position tolerance (`SM_CXDOUBLECLK`, 4 logical px).
pub fn double_click_slop_physical(x: i32, y: i32) -> f64 {
    system_metric_physical(SM_CXDOUBLECLK, x, y)
}

fn system_metric_physical(index: SYSTEM_METRICS_INDEX, x: i32, y: i32) -> f64 {
    let dpi = dpi_at_point(x, y);
    let for_point = unsafe { GetSystemMetricsForDpi(index, dpi) };
    let fallback = unsafe { GetSystemMetrics(index) };
    let value = if for_point > 0 { for_point } else { fallback };
    let physical = if value > 0 {
        value as f64
    } else {
        4.0 * dpi as f64 / 96.0
    };
    physical.clamp(2.0, 64.0)
}

fn dpi_at_point(x: i32, y: i32) -> u32 {
    let monitor = monitor_from_point(x, y);
    if monitor.is_invalid() {
        return 96;
    }
    let mut dpi_x = 96u32;
    let mut dpi_y = 96u32;
    let result = unsafe { GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y) };
    if result.is_ok() && dpi_x > 0 {
        dpi_x
    } else {
        96
    }
}

// ---------------------------------------------------------------------------
// Clipboard fallback (apps without UIA_TextPattern)
// ---------------------------------------------------------------------------

const CF_BITMAP: u32 = 2;
const CF_DIB: u32 = 8;
const CF_UNICODETEXT: u32 = 13;
const CF_ENHMETAFILE: u32 = 14;
const CF_HDROP: u32 = 15;
/// The clipboard is a shared, lock-guarded resource; other processes may hold
/// it for a few milliseconds while they publish their own data.
const CLIPBOARD_OPEN_ATTEMPTS: u32 = 6;

fn open_clipboard() -> bool {
    for _ in 0..CLIPBOARD_OPEN_ATTEMPTS {
        if unsafe { OpenClipboard(None) }.is_ok() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    false
}

/// True when the clipboard owns content that cannot be restored as plain text
/// (images, files, metafiles). The fallback then leaves the clipboard alone
/// instead of destroying the user's data.
pub fn clipboard_has_non_text_content() -> bool {
    [CF_BITMAP, CF_DIB, CF_HDROP, CF_ENHMETAFILE]
        .iter()
        .any(|format| unsafe { IsClipboardFormatAvailable(*format) }.is_ok())
}

/// Reads the clipboard's `CF_UNICODETEXT`, if any.
pub fn read_clipboard_text() -> Option<String> {
    if !open_clipboard() {
        return None;
    }
    let mut text = None;
    unsafe {
        if let Ok(handle) = GetClipboardData(CF_UNICODETEXT) {
            if !handle.is_invalid() {
                let global = HGLOBAL(handle.0);
                let pointer = GlobalLock(global) as *const u16;
                if !pointer.is_null() {
                    let mut length = 0usize;
                    while *pointer.add(length) != 0 && length < 1_048_576 {
                        length += 1;
                    }
                    let slice = std::slice::from_raw_parts(pointer, length);
                    text = Some(String::from_utf16_lossy(slice));
                    let _ = GlobalUnlock(global);
                }
            }
        }
        let _ = CloseClipboard();
    }
    text
}

/// Replaces the clipboard with `text` as `CF_UNICODETEXT`.
pub fn write_clipboard_text(text: &str) -> bool {
    if !open_clipboard() {
        return false;
    }
    let mut written = false;
    unsafe {
        if EmptyClipboard().is_ok() {
            let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
            let bytes = wide.len() * std::mem::size_of::<u16>();
            if let Ok(memory) = GlobalAlloc(GMEM_MOVEABLE, bytes) {
                let pointer = GlobalLock(memory) as *mut u16;
                if !pointer.is_null() {
                    std::ptr::copy_nonoverlapping(wide.as_ptr(), pointer, wide.len());
                    let _ = GlobalUnlock(memory);
                    // On success the clipboard owns the block; on failure it is
                    // intentionally not freed here (see win32 GlobalAlloc docs:
                    // SetClipboardData takes ownership).
                    written = SetClipboardData(CF_UNICODETEXT, Some(HANDLE(memory.0))).is_ok();
                }
            }
        }
        let _ = CloseClipboard();
    }
    written
}

unsafe fn set_clipboard_bytes(format: u32, bytes: &[u8]) -> bool {
    let Ok(memory) = GlobalAlloc(GMEM_MOVEABLE, bytes.len()) else {
        return false;
    };
    let pointer = GlobalLock(memory) as *mut u8;
    if pointer.is_null() {
        return false;
    }
    std::ptr::copy_nonoverlapping(bytes.as_ptr(), pointer, bytes.len());
    let _ = GlobalUnlock(memory);
    SetClipboardData(format, Some(HANDLE(memory.0))).is_ok()
}

/// Replaces the clipboard with a CF_HDROP file list plus optional UTF-16 text
/// and PNG image data.  Used by the notes custom menu's copy/cut actions so
/// media and ordinary files can be pasted into Explorer and other apps.
pub fn write_clipboard_files(
    paths: &[std::path::PathBuf],
    text: &str,
    png: Option<&[u8]>,
    dib: Option<&[u8]>,
) -> bool {
    if paths.is_empty() || !open_clipboard() {
        return false;
    }
    let mut wrote_files = false;
    unsafe {
        if EmptyClipboard().is_ok() {
            let mut wide: Vec<u16> = Vec::new();
            for path in paths {
                wide.extend(path.as_os_str().encode_wide());
                wide.push(0);
            }
            wide.push(0);
            let header = DROPFILES {
                pFiles: std::mem::size_of::<DROPFILES>() as u32,
                pt: POINT { x: 0, y: 0 },
                fNC: false.into(),
                fWide: true.into(),
            };
            let header_bytes = std::slice::from_raw_parts(
                &header as *const DROPFILES as *const u8,
                std::mem::size_of::<DROPFILES>(),
            );
            let wide_bytes = std::slice::from_raw_parts(
                wide.as_ptr() as *const u8,
                wide.len() * std::mem::size_of::<u16>(),
            );
            let mut drop_bytes = Vec::with_capacity(header_bytes.len() + wide_bytes.len());
            drop_bytes.extend_from_slice(header_bytes);
            drop_bytes.extend_from_slice(wide_bytes);
            wrote_files = set_clipboard_bytes(CF_HDROP, &drop_bytes);

            let text_wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
            let text_bytes = std::slice::from_raw_parts(
                text_wide.as_ptr() as *const u8,
                text_wide.len() * std::mem::size_of::<u16>(),
            );
            let _ = set_clipboard_bytes(CF_UNICODETEXT, text_bytes);

            if let Some(png_bytes) = png {
                let format_name: Vec<u16> =
                    "PNG".encode_utf16().chain(std::iter::once(0)).collect();
                let format =
                    RegisterClipboardFormatW(PCWSTR(format_name.as_ptr()));
                if format != 0 {
                    let _ = set_clipboard_bytes(format, png_bytes);
                }
            }
            if let Some(dib_bytes) = dib {
                let _ = set_clipboard_bytes(CF_DIB, dib_bytes);
            }
        }
        let _ = CloseClipboard();
    }
    wrote_files
}

/// Empties the clipboard (restores a previously empty clipboard).
pub fn clear_clipboard() -> bool {
    if !open_clipboard() {
        return false;
    }
    let result = unsafe {
        let cleared = EmptyClipboard().is_ok();
        let _ = CloseClipboard();
        cleared
    };
    result
}

/// Tag attached to `SendInput` events emitted by Lexora.
const LEXORA_SYNTHETIC_INPUT_TAG: usize = 0x4C45_584F;

/// Returns `true` when any modifier key or primary mouse button is currently
/// held down physically. Synthetic shortcuts must never fire in that state:
/// sending a synthetic `Ctrl` release while the user holds `Ctrl` turns their
/// subsequent `C` into a plain `c` character.
pub fn any_modifier_or_mouse_down() -> bool {
    const KEYS: [VIRTUAL_KEY; 13] = [
        VK_CONTROL,
        VK_LCONTROL,
        VK_RCONTROL,
        VK_SHIFT,
        VK_LSHIFT,
        VK_RSHIFT,
        VK_MENU,
        VK_LMENU,
        VK_RMENU,
        VK_LWIN,
        VK_RWIN,
        VK_LBUTTON,
        VK_RBUTTON,
    ];
    KEYS.iter()
        .any(|vk| unsafe { (GetAsyncKeyState(vk.0 as i32) as u16 & 0x8000) != 0 })
}

/// Lock-free clipboard change counter (`0` if unavailable).
pub fn clipboard_sequence_number() -> u32 {
    unsafe { GetClipboardSequenceNumber() }
}

/// True when the clipboard currently holds a file/folder drop list (`CF_HDROP`).
pub fn clipboard_has_file_drop() -> bool {
    unsafe { IsClipboardFormatAvailable(CF_HDROP).is_ok() }
}

/// Synthesizes a copy shortcut into the foreground application through
/// `SendInput`, i.e. exactly what a real key press would do. `shift` selects
/// `Ctrl+Shift+C`, which is what terminals (Windows Terminal, JetBrains
/// terminals, mintty) use for copy: plain `Ctrl+C` would interrupt their
/// running command.
pub fn send_copy_shortcut(shift: bool) -> bool {
    if any_modifier_or_mouse_down() {
        return false;
    }
    fn key(vk: VIRTUAL_KEY, released: bool) -> INPUT {
        let scan = unsafe { MapVirtualKeyW(vk.0 as u32, MAPVK_VK_TO_VSC) } as u16;
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: scan,
                    dwFlags: if released {
                        KEYEVENTF_KEYUP
                    } else {
                        KEYBD_EVENT_FLAGS(0)
                    },
                    time: 0,
                    dwExtraInfo: LEXORA_SYNTHETIC_INPUT_TAG,
                },
            },
        }
    }
    let mut inputs = vec![key(VK_LCONTROL, false)];
    if shift {
        inputs.push(key(VK_LSHIFT, false));
    }
    inputs.push(key(VK_C, false));
    inputs.push(key(VK_C, true));
    if shift {
        inputs.push(key(VK_LSHIFT, true));
    }
    inputs.push(key(VK_LCONTROL, true));
    unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) == inputs.len() as u32 }
}

#[cfg(test)]
mod tests {
    use super::{clamp_to_work_area, WorkArea};

    fn work() -> WorkArea {
        WorkArea {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1080,
        }
    }

    #[test]
    fn window_positions_are_clamped_to_the_work_area() {
        // Inside stays untouched.
        assert_eq!(clamp_to_work_area(100, 200, 400, 300, &work()), (100, 200));
        // Negative / beyond the right/bottom edges are pulled back in.
        assert_eq!(clamp_to_work_area(-50, -20, 400, 300, &work()), (0, 0));
        assert_eq!(
            clamp_to_work_area(5000, 5000, 400, 300, &work()),
            (1520, 780)
        );
        // A multi-monitor work area with a negative origin.
        let secondary = WorkArea {
            left: -1920,
            top: 0,
            right: 0,
            bottom: 1040,
        };
        assert_eq!(
            clamp_to_work_area(-2000, 3000, 800, 600, &secondary),
            (-1920, 440)
        );
        // A window larger than the work area anchors at the top-left corner.
        assert_eq!(clamp_to_work_area(50, 50, 4000, 3000, &work()), (0, 0));
    }
}
