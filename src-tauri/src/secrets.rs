use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde_json::{json, Value};
use std::fs;
use std::ptr;
use std::sync::{LazyLock, Mutex};
use windows_sys::Win32::Foundation::LocalFree;
use windows_sys::Win32::Security::Cryptography::{
    CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
};

use crate::storage;

const SECRETS_FILE: &str = "plugin_secrets.json";
static SECRETS_LOCK: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));

pub fn protect_string(plain: &str) -> Result<String, String> {
    if plain.is_empty() {
        return Ok(String::new());
    }
    let bytes = plain.as_bytes();
    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: ptr::null_mut(),
    };
    let ok = unsafe {
        CryptProtectData(
            &in_blob,
            ptr::null(),
            ptr::null(),
            ptr::null(),
            ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
    };
    if ok == 0 || out_blob.pbData.is_null() {
        return Err("Windows DPAPI 암호화에 실패했습니다.".to_string());
    }
    let enc = unsafe {
        let slice = std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize);
        let copy = slice.to_vec();
        LocalFree(out_blob.pbData as _);
        copy
    };
    Ok(B64.encode(enc))
}

pub fn unprotect_string(encoded: &str) -> Result<String, String> {
    if encoded.is_empty() {
        return Ok(String::new());
    }
    let enc = B64
        .decode(encoded.trim())
        .map_err(|e| format!("보안 저장소 Base64 디코딩 실패: {e}"))?;
    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: enc.len() as u32,
        pbData: enc.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: ptr::null_mut(),
    };
    let ok = unsafe {
        CryptUnprotectData(
            &in_blob,
            ptr::null_mut(),
            ptr::null(),
            ptr::null(),
            ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
    };
    if ok == 0 || out_blob.pbData.is_null() {
        return Err("Windows DPAPI 복호화에 실패했습니다.".to_string());
    }
    let plain = unsafe {
        let slice = std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize);
        let copy = slice.to_vec();
        LocalFree(out_blob.pbData as _);
        copy
    };
    String::from_utf8(plain).map_err(|e| format!("UTF-8 변환 실패: {e}"))
}

fn load_map() -> Value {
    let fp = storage::data_dir().join(SECRETS_FILE);
    if !fp.exists() {
        return json!({});
    }
    fs::read_to_string(&fp)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .filter(|v| v.is_object())
        .unwrap_or_else(|| json!({}))
}

fn save_map(map: &Value) -> Result<(), String> {
    let dir = storage::data_dir();
    let fp = dir.join(SECRETS_FILE);
    let tmp = dir.join(format!("{SECRETS_FILE}.tmp"));
    let data = serde_json::to_string_pretty(map).map_err(|e| e.to_string())?;
    fs::write(&tmp, data).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &fp).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn set_secret(key: &str, val: &str) -> Result<(), String> {
    let k = key.trim();
    if k.is_empty() {
        return Err("시크릿 키 이름이 비어 있습니다.".to_string());
    }
    let _guard = SECRETS_LOCK.lock().map_err(|_| "시크릿 잠금 실패".to_string())?;
    let mut map = load_map();
    if let Some(obj) = map.as_object_mut() {
        if val.is_empty() {
            obj.remove(k);
        } else {
            let enc = protect_string(val)?;
            obj.insert(k.to_string(), Value::String(enc));
        }
    }
    save_map(&map)
}

pub fn get_secret(key: &str) -> Option<String> {
    let k = key.trim();
    if k.is_empty() {
        return None;
    }
    let _guard = SECRETS_LOCK.lock().ok()?;
    let map = load_map();
    let raw = map.get(k)?.as_str()?;
    if raw.is_empty() {
        return None;
    }
    unprotect_string(raw).ok()
}

pub fn has_secret(key: &str) -> bool {
    let k = key.trim();
    if k.is_empty() {
        return false;
    }
    let Ok(_guard) = SECRETS_LOCK.lock() else {
        return false;
    };
    let map = load_map();
    map.get(k)
        .and_then(|v| v.as_str())
        .map(|s| !s.is_empty())
        .unwrap_or(false)
}

pub fn delete_secret(key: &str) -> Result<(), String> {
    let k = key.trim();
    if k.is_empty() {
        return Ok(());
    }
    let _guard = SECRETS_LOCK.lock().map_err(|_| "시크릿 잠금 실패".to_string())?;
    let mut map = load_map();
    if let Some(obj) = map.as_object_mut() {
        obj.remove(k);
    }
    save_map(&map)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dpapi_roundtrip_handles_utf8_and_empty() {
        assert_eq!(protect_string("").unwrap(), "");
        assert_eq!(unprotect_string("").unwrap(), "");

        let sample = "포켓-앱비밀번호!@#_test_1234";
        let enc = protect_string(sample).unwrap();
        assert!(!enc.is_empty());
        assert_ne!(enc, sample);
        assert_eq!(unprotect_string(&enc).unwrap(), sample);
    }
}
