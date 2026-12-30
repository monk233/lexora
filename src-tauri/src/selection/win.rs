//! Small process-name helpers shared by the selection pipeline.
//!
//! UI Automation / Accessibility and the input hook deal with process ids; the
//! blacklist and the "do not react to ourselves" rule need image names such as
//! `chrome.exe` or `Google Chrome`.

#[cfg(windows)]
use windows::core::PWSTR;
#[cfg(windows)]
use windows::Win32::Foundation::{CloseHandle, MAX_PATH};
#[cfg(windows)]
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_FORMAT, PROCESS_QUERY_LIMITED_INFORMATION,
};
#[cfg(windows)]
use windows::Win32::UI::WindowsAndMessaging::{
    GetClassNameW, GetForegroundWindow, GetWindowThreadProcessId,
};

/// Full image path of a process id. Returns an empty string when the process
/// cannot be opened (protected / elevated / already exited).
#[cfg(windows)]
pub(super) fn process_image_path(pid: u32) -> String {
    if pid == 0 {
        return String::new();
    }
    unsafe {
        let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return String::new();
        };
        let mut buffer = [0u16; MAX_PATH as usize];
        let mut size = buffer.len() as u32;
        let result = QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_FORMAT(0),
            PWSTR(buffer.as_mut_ptr()),
            &mut size,
        );
        let _ = CloseHandle(handle);
        if result.is_err() {
            return String::new();
        }
        String::from_utf16_lossy(&buffer[..size as usize])
    }
}

#[cfg(target_os = "macos")]
pub(super) fn process_image_path(pid: u32) -> String {
    if pid == 0 {
        return String::new();
    }
    const PROC_PIDPATHINFO_MAXSIZE: usize = 4096;
    extern "C" {
        fn proc_pidpath(pid: i32, buffer: *mut u8, buffersize: u32) -> i32;
    }
    let mut buf = vec![0u8; PROC_PIDPATHINFO_MAXSIZE];
    let len = unsafe { proc_pidpath(pid as i32, buf.as_mut_ptr(), buf.len() as u32) };
    if len <= 0 {
        return String::new();
    }
    buf.truncate(len as usize);
    String::from_utf8_lossy(&buf).into_owned()
}

#[cfg(not(any(windows, target_os = "macos")))]
pub(super) fn process_image_path(_pid: u32) -> String {
    String::new()
}

/// File name (e.g. `chrome.exe`) of a process id.
pub(super) fn process_image_name(pid: u32) -> String {
    file_name_of(&process_image_path(pid))
}

/// Returns `(pid, image name)` of the window that currently has the input
/// focus. Both values are empty / zero when no foreground window exists.
#[cfg(windows)]
pub(super) fn foreground_process() -> (u32, String) {
    unsafe {
        let window = GetForegroundWindow();
        if window.is_invalid() {
            return (0, String::new());
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(window, Some(&mut pid as *mut u32));
        (pid, process_image_name(pid))
    }
}

#[cfg(target_os = "macos")]
pub(super) fn foreground_process() -> (u32, String) {
    use std::ffi::c_void;
    #[link(name = "objc", kind = "dylib")]
    extern "C" {
        fn objc_getClass(name: *const std::os::raw::c_char) -> *mut c_void;
        fn sel_registerName(name: *const std::os::raw::c_char) -> *mut c_void;
        fn objc_msgSend();
    }
    unsafe {
        let cls = objc_getClass(b"NSWorkspace\0".as_ptr().cast());
        if cls.is_null() {
            return (0, String::new());
        }
        let sel_shared = sel_registerName(b"sharedWorkspace\0".as_ptr().cast());
        let sel_front = sel_registerName(b"frontmostApplication\0".as_ptr().cast());
        let sel_pid = sel_registerName(b"processIdentifier\0".as_ptr().cast());
        let msg_id: unsafe extern "C" fn(*mut c_void, *mut c_void) -> *mut c_void =
            std::mem::transmute(objc_msgSend as *const ());
        let msg_i32: unsafe extern "C" fn(*mut c_void, *mut c_void) -> i32 =
            std::mem::transmute(objc_msgSend as *const ());
        let ws = msg_id(cls, sel_shared);
        if ws.is_null() {
            return (0, String::new());
        }
        let app = msg_id(ws, sel_front);
        if app.is_null() {
            return (0, String::new());
        }
        let pid = msg_i32(app, sel_pid);
        if pid <= 0 {
            return (0, String::new());
        }
        let pid = pid as u32;
        (pid, process_image_name(pid))
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub(super) fn foreground_process() -> (u32, String) {
    (0, String::new())
}

/// Class name of the foreground window (e.g. `ConsoleWindowClass`), used to
/// tell a real console apart from a GUI app whose process happens to be
/// `powershell.exe`.
#[cfg(windows)]
pub(super) fn foreground_window_class() -> String {
    unsafe {
        let window = GetForegroundWindow();
        if window.is_invalid() {
            return String::new();
        }
        let mut buffer = [0u16; 256];
        let length = GetClassNameW(window, &mut buffer);
        if length <= 0 {
            return String::new();
        }
        String::from_utf16_lossy(&buffer[..length as usize])
    }
}

#[cfg(not(windows))]
pub(super) fn foreground_window_class() -> String {
    String::new()
}

fn file_name_of(path: &str) -> String {
    path.rsplit(['\\', '/'])
        .next()
        .unwrap_or_default()
        .to_string()
}
