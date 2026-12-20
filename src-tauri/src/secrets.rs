//! Encrypted API-key store.
//!
//! Secrets are encrypted with Windows DPAPI (Current User scope, app entropy)
//! and written to `<data>/secrets.json`. The settings file and every command
//! response only carry `apiKeySet` booleans; plaintext keys never leave Rust and
//! cannot be viewed again after saving.
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};

use base64::Engine as _;
use serde::{Deserialize, Serialize};

const SECRETS_FILE: &str = "secrets.json";
const ENTROPY: &[u8] = b"Lexora API credentials v1";

#[derive(Debug, Default, Serialize, Deserialize)]
struct SecretsFile {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    items: BTreeMap<String, String>,
}

pub struct SecretStore {
    file: PathBuf,
    inner: RwLock<BTreeMap<String, String>>,
}

impl SecretStore {
    pub fn load(data_dir: &std::path::Path) -> Arc<Self> {
        let file = data_dir.join(SECRETS_FILE);
        let mut items = BTreeMap::new();
        if let Ok(text) = fs::read_to_string(&file) {
            if let Ok(parsed) = serde_json::from_str::<SecretsFile>(&text) {
                for (id, encoded) in parsed.items {
                    if let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(encoded) {
                        if let Ok(plain) = decrypt(&bytes) {
                            if let Ok(value) = String::from_utf8(plain) {
                                if !value.trim().is_empty() {
                                    items.insert(id, value);
                                }
                            }
                        }
                    }
                }
            }
        }
        Arc::new(Self {
            file,
            inner: RwLock::new(items),
        })
    }

    pub fn get(&self, id: &str) -> Option<String> {
        self.inner.read().ok()?.get(id).cloned()
    }

    pub fn has(&self, id: &str) -> bool {
        self.inner
            .read()
            .map(|items| items.get(id).map(|v| !v.trim().is_empty()).unwrap_or(false))
            .unwrap_or(false)
    }

    /// Saves or deletes (empty value) one secret and encrypts the file.
    pub fn set(&self, id: &str, value: &str) -> Result<(), String> {
        let trimmed = value.trim();
        let mut guard = self
            .inner
            .write()
            .map_err(|_| "密钥存储暂不可用".to_string())?;
        let mut next = guard.clone();
        if trimmed.is_empty() {
            next.remove(id);
        } else {
            next.insert(id.to_string(), trimmed.to_string());
        }
        self.persist_map(&next)?;
        *guard = next;
        Ok(())
    }

    pub fn clear(&self) -> Result<(), String> {
        let mut guard = self
            .inner
            .write()
            .map_err(|_| "密钥存储暂不可用".to_string())?;
        self.persist_map(&BTreeMap::new())?;
        guard.clear();
        Ok(())
    }

    fn persist_map(&self, items: &BTreeMap<String, String>) -> Result<(), String> {
        let mut encoded = BTreeMap::new();
        for (id, value) in items {
            let cipher = encrypt(value.as_bytes())?;
            encoded.insert(
                id.clone(),
                base64::engine::general_purpose::STANDARD.encode(cipher),
            );
        }
        let payload = SecretsFile {
            version: 1,
            items: encoded,
        };
        let json = serde_json::to_string_pretty(&payload).map_err(|e| e.to_string())?;
        if let Some(parent) = self.file.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("无法创建密钥目录：{e}"))?;
        }
        let tmp = self.file.with_extension("json.tmp");
        fs::write(&tmp, json).map_err(|e| format!("无法写入密钥文件：{e}"))?;
        fs::rename(&tmp, &self.file).map_err(|e| format!("无法保存密钥文件：{e}"))
    }
}

#[cfg(windows)]
fn encrypt(plain: &[u8]) -> Result<Vec<u8>, String> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };
    use windows::core::PCWSTR;

    let input = CRYPT_INTEGER_BLOB {
        cbData: plain.len() as u32,
        pbData: plain.as_ptr() as *mut u8,
    };
    let mut entropy_bytes = ENTROPY.to_vec();
    let entropy = CRYPT_INTEGER_BLOB {
        cbData: entropy_bytes.len() as u32,
        pbData: entropy_bytes.as_mut_ptr(),
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptProtectData(
            &input,
            PCWSTR::null(),
            Some(&entropy),
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
        .map_err(|e| format!("Windows DPAPI 加密失败：{e}"))?;
        let bytes = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        let _ = LocalFree(Some(HLOCAL(output.pbData as *mut _)));
        Ok(bytes)
    }
}

#[cfg(windows)]
fn decrypt(cipher: &[u8]) -> Result<Vec<u8>, String> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let input = CRYPT_INTEGER_BLOB {
        cbData: cipher.len() as u32,
        pbData: cipher.as_ptr() as *mut u8,
    };
    let mut entropy_bytes = ENTROPY.to_vec();
    let entropy = CRYPT_INTEGER_BLOB {
        cbData: entropy_bytes.len() as u32,
        pbData: entropy_bytes.as_mut_ptr(),
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptUnprotectData(
            &input,
            None,
            Some(&entropy),
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
        .map_err(|e| format!("Windows DPAPI 解密失败：{e}"))?;
        let bytes = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        let _ = LocalFree(Some(HLOCAL(output.pbData as *mut _)));
        Ok(bytes)
    }
}

#[cfg(not(windows))]
fn encrypt(_plain: &[u8]) -> Result<Vec<u8>, String> {
    Err("API Key 加密存储仅支持 Windows DPAPI".to_string())
}

#[cfg(not(windows))]
fn decrypt(_cipher: &[u8]) -> Result<Vec<u8>, String> {
    Err("API Key 加密存储仅支持 Windows DPAPI".to_string())
}

/// Stable secret ids. Model provider keys are stored per preset id so archived
/// `onlineProfiles` keep their own encrypted key; tools use their own id.
pub fn provider_secret_id(preset: &str) -> String {
    format!("provider:online:{}", preset.trim().to_ascii_lowercase())
}

pub const TOOLS_SECRET_ID: &str = "tools:deepseek";

pub fn tools_secret_id(provider: &str) -> String {
    format!("tools:{}", provider.trim().to_ascii_lowercase())
}

pub type SharedSecretStore = Arc<SecretStore>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encrypts_roundtrip_and_never_stores_plaintext() {
        let dir = tempfile::tempdir().unwrap();
        let store = SecretStore::load(dir.path());
        store.set("provider:online:deepseek", "sk-secret-test").unwrap();
        assert_eq!(store.get("provider:online:deepseek").as_deref(), Some("sk-secret-test"));
        let raw = fs::read_to_string(dir.path().join(SECRETS_FILE)).unwrap();
        assert!(!raw.contains("sk-secret-test"));
        let reloaded = SecretStore::load(dir.path());
        assert_eq!(reloaded.get("provider:online:deepseek").as_deref(), Some("sk-secret-test"));
        reloaded.set("provider:online:deepseek", "").unwrap();
        assert!(!reloaded.has("provider:online:deepseek"));
    }
}
