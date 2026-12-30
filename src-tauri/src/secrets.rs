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
mod unix_crypto {
    use super::ENTROPY;
    use sha2::{Digest, Sha256};
    use std::path::PathBuf;
    use std::sync::OnceLock;

    const MAGIC: &[u8; 4] = b"LXS1";
    const SALT_LEN: usize = 16;
    const TAG_LEN: usize = 16;
    #[cfg(target_os = "macos")]
    const KEYCHAIN_SERVICE: &str = "io.github.monk233.lexora";
    #[cfg(target_os = "macos")]
    const KEYCHAIN_ACCOUNT: &str = "master-key";

    fn hex_encode(bytes: &[u8]) -> String {
        let mut out = String::with_capacity(bytes.len() * 2);
        for byte in bytes {
            out.push_str(&format!("{byte:02x}"));
        }
        out
    }

    fn hex_decode(raw: &str) -> Option<Vec<u8>> {
        let trimmed = raw.trim();
        if trimmed.len() % 2 != 0 {
            return None;
        }
        let mut out = Vec::with_capacity(trimmed.len() / 2);
        for chunk in trimmed.as_bytes().chunks_exact(2) {
            let s = std::str::from_utf8(chunk).ok()?;
            out.push(u8::from_str_radix(s, 16).ok()?);
        }
        Some(out)
    }

    fn random_bytes(len: usize) -> Vec<u8> {
        use std::io::Read;
        let mut buf = vec![0u8; len];
        if let Ok(mut file) = std::fs::File::open("/dev/urandom") {
            if file.read_exact(&mut buf).is_ok() {
                return buf;
            }
        }
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let mut hasher = Sha256::new();
        hasher.update(nanos.to_le_bytes());
        hasher.update(std::process::id().to_le_bytes());
        hasher.update(ENTROPY);
        let digest = hasher.finalize();
        buf.copy_from_slice(&digest[..len.min(digest.len())]);
        buf
    }

    fn fallback_key_path() -> PathBuf {
        #[cfg(target_os = "macos")]
        if let Some(home) = std::env::var_os("HOME") {
            return PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join("Lexora")
                .join(".master.key");
        }
        if let Some(home) = std::env::var_os("HOME") {
            return PathBuf::from(home)
                .join(".config")
                .join("lexora")
                .join(".master.key");
        }
        std::env::temp_dir().join("lexora-master.key")
    }

    #[cfg(target_os = "macos")]
    fn load_keychain_key() -> Option<[u8; 32]> {
        let output = std::process::Command::new("/usr/bin/security")
            .args([
                "find-generic-password",
                "-s",
                KEYCHAIN_SERVICE,
                "-a",
                KEYCHAIN_ACCOUNT,
                "-w",
            ])
            .output()
            .ok()?;
        if !output.status.success() {
            return None;
        }
        let text = String::from_utf8(output.stdout).ok()?;
        let decoded = hex_decode(&text)?;
        decoded.try_into().ok()
    }

    #[cfg(target_os = "macos")]
    fn save_keychain_key(key: &[u8; 32]) -> bool {
        let hex = hex_encode(key);
        std::process::Command::new("/usr/bin/security")
            .args([
                "add-generic-password",
                "-U",
                "-s",
                KEYCHAIN_SERVICE,
                "-a",
                KEYCHAIN_ACCOUNT,
                "-w",
                &hex,
            ])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    }

    fn load_file_key(path: &std::path::Path) -> Option<[u8; 32]> {
        let text = std::fs::read_to_string(path).ok()?;
        let decoded = hex_decode(&text)?;
        decoded.try_into().ok()
    }

    fn save_file_key(path: &std::path::Path, key: &[u8; 32]) -> bool {
        if let Some(parent) = path.parent() {
            if std::fs::create_dir_all(parent).is_err() {
                return false;
            }
        }
        if std::fs::write(path, hex_encode(key)).is_err() {
            return false;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
        }
        true
    }

    fn master_key() -> Result<[u8; 32], String> {
        static KEY: OnceLock<[u8; 32]> = OnceLock::new();
        if let Some(key) = KEY.get() {
            return Ok(*key);
        }
        let path = fallback_key_path();
        #[cfg(target_os = "macos")]
        if let Some(key) = load_keychain_key() {
            let _ = KEY.set(key);
            return Ok(key);
        }
        if let Some(key) = load_file_key(&path) {
            let _ = KEY.set(key);
            return Ok(key);
        }
        let mut generated = [0u8; 32];
        generated.copy_from_slice(&random_bytes(32));
        #[cfg(target_os = "macos")]
        let stored = save_keychain_key(&generated) || save_file_key(&path, &generated);
        #[cfg(not(target_os = "macos"))]
        let stored = save_file_key(&path, &generated);
        if !stored {
            return Err("无法保存密钥加密主密钥".to_string());
        }
        let _ = KEY.set(generated);
        Ok(generated)
    }

    fn xor_keystream(key: &[u8; 32], salt: &[u8], data: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(data.len());
        let mut counter = 0u64;
        while out.len() < data.len() {
            let mut hasher = Sha256::new();
            hasher.update(key);
            hasher.update(salt);
            hasher.update(ENTROPY);
            hasher.update(counter.to_le_bytes());
            let block = hasher.finalize();
            let remaining = data.len() - out.len();
            let take = remaining.min(block.len());
            for i in 0..take {
                out.push(data[out.len()] ^ block[i]);
            }
            counter = counter.wrapping_add(1);
        }
        out
    }

    fn compute_tag(key: &[u8; 32], salt: &[u8], cipher: &[u8]) -> [u8; TAG_LEN] {
        let mut hasher = Sha256::new();
        hasher.update(b"tag");
        hasher.update(key);
        hasher.update(salt);
        hasher.update(ENTROPY);
        hasher.update(cipher);
        let digest = hasher.finalize();
        let mut tag = [0u8; TAG_LEN];
        tag.copy_from_slice(&digest[..TAG_LEN]);
        tag
    }

    pub(super) fn encrypt(plain: &[u8]) -> Result<Vec<u8>, String> {
        let key = master_key()?;
        let salt = random_bytes(SALT_LEN);
        let cipher = xor_keystream(&key, &salt, plain);
        let tag = compute_tag(&key, &salt, &cipher);
        let mut out = Vec::with_capacity(MAGIC.len() + SALT_LEN + cipher.len() + TAG_LEN);
        out.extend_from_slice(MAGIC);
        out.extend_from_slice(&salt);
        out.extend_from_slice(&cipher);
        out.extend_from_slice(&tag);
        Ok(out)
    }

    pub(super) fn decrypt(payload: &[u8]) -> Result<Vec<u8>, String> {
        if payload.len() < MAGIC.len() + SALT_LEN + TAG_LEN || &payload[..MAGIC.len()] != MAGIC {
            return Err("密钥密文格式无效".to_string());
        }
        let key = master_key()?;
        let salt = &payload[MAGIC.len()..MAGIC.len() + SALT_LEN];
        let cipher_end = payload.len() - TAG_LEN;
        let cipher = &payload[MAGIC.len() + SALT_LEN..cipher_end];
        let tag = &payload[cipher_end..];
        let expected = compute_tag(&key, salt, cipher);
        if tag != expected {
            return Err("密钥密文校验失败".to_string());
        }
        Ok(xor_keystream(&key, salt, cipher))
    }
}

#[cfg(not(windows))]
fn encrypt(plain: &[u8]) -> Result<Vec<u8>, String> {
    unix_crypto::encrypt(plain)
}

#[cfg(not(windows))]
fn decrypt(cipher: &[u8]) -> Result<Vec<u8>, String> {
    unix_crypto::decrypt(cipher)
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
