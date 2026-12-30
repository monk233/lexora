//! Start-at-login support.
//!
//! On Windows we write the quoted command directly to
//! `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` so paths containing
//! spaces stay valid. On macOS we manage a per-user LaunchAgent plist at
//! `~/Library/LaunchAgents/io.github.monk233.lexora.plist`.

#[cfg(windows)]
use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WRITE};
#[cfg(windows)]
use winreg::RegKey;

#[cfg(windows)]
const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
#[cfg(windows)]
const VALUE_NAME: &str = "Lexora";

#[cfg(target_os = "macos")]
const LAUNCH_AGENT_LABEL: &str = "io.github.monk233.lexora";

fn current_exe() -> Option<String> {
    std::env::current_exe()
        .ok()
        .map(|path| path.to_string_lossy().to_string())
}

/// Command line stored in the autostart entry, e.g. `"C:\Tools\Lexora\lexora.exe" --autostart`.
pub fn command_line() -> Option<String> {
    current_exe().map(|exe| format!("\"{exe}\" --autostart"))
}

/// True when the login entry exists and points at the current executable.
#[cfg(windows)]
pub fn is_enabled() -> bool {
    let Ok(key) = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(RUN_KEY, KEY_READ)
    else {
        return false;
    };
    let Ok(stored) = key.get_value::<String, _>(VALUE_NAME) else {
        return false;
    };
    let Some(exe) = current_exe() else {
        return false;
    };
    stored
        .to_ascii_lowercase()
        .contains(&exe.to_ascii_lowercase())
}

/// Creates or removes the Run entry. Idempotent.
#[cfg(windows)]
pub fn set_enabled(enabled: bool) -> Result<(), String> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    if enabled {
        let command = command_line().ok_or_else(|| "无法确定程序路径".to_string())?;
        let (key, _) = hkcu
            .create_subkey(RUN_KEY)
            .map_err(|error| format!("无法打开开机启动注册表项：{error}"))?;
        key.set_value(VALUE_NAME, &command)
            .map_err(|error| format!("写入开机启动项失败：{error}"))
    } else {
        let key = hkcu
            .open_subkey_with_flags(RUN_KEY, KEY_WRITE)
            .map_err(|error| format!("无法打开开机启动注册表项：{error}"))?;
        match key.delete_value(VALUE_NAME) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(format!("删除开机启动项失败：{error}")),
        }
    }
}

#[cfg(target_os = "macos")]
fn launch_agent_path() -> Option<std::path::PathBuf> {
    let home = std::env::var_os("HOME")?;
    Some(
        std::path::PathBuf::from(home)
            .join("Library")
            .join("LaunchAgents")
            .join(format!("{LAUNCH_AGENT_LABEL}.plist")),
    )
}

#[cfg(target_os = "macos")]
fn xml_escape(raw: &str) -> String {
    raw.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

#[cfg(target_os = "macos")]
pub fn is_enabled() -> bool {
    let (Some(path), Some(exe)) = (launch_agent_path(), current_exe()) else {
        return false;
    };
    std::fs::read_to_string(path)
        .map(|content| content.contains(&xml_escape(&exe)))
        .unwrap_or(false)
}

#[cfg(target_os = "macos")]
pub fn set_enabled(enabled: bool) -> Result<(), String> {
    let path = launch_agent_path().ok_or_else(|| "无法确定用户主目录".to_string())?;
    if enabled {
        let exe = current_exe().ok_or_else(|| "无法确定程序路径".to_string())?;
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|error| format!("无法创建 LaunchAgents 目录：{error}"))?;
        }
        let plist = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>{LAUNCH_AGENT_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>{}</string>
    <string>--autostart</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
</dict>
</plist>
"#,
            xml_escape(&exe)
        );
        std::fs::write(&path, plist).map_err(|error| format!("写入开机启动项失败：{error}"))
    } else {
        match std::fs::remove_file(&path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(format!("删除开机启动项失败：{error}")),
        }
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn is_enabled() -> bool {
    false
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn set_enabled(_enabled: bool) -> Result<(), String> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn command_line_quotes_the_executable() {
        let command = command_line().expect("current exe path");
        assert!(command.starts_with('"'));
        assert!(command.ends_with("\" --autostart"));
    }
}
