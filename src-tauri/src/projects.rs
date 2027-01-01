use std::{fs, io::Write, path::Path, sync::Mutex};
use tauri_plugin_dialog::DialogExt;
use crate::{secrets, storage};

static LOCK: Mutex<()> = Mutex::new(());
const STORE: &str = "projects.v1.dpapi";

fn load_at(path: &Path) -> Result<String, String> {
    match fs::read_to_string(path) {
        Ok(data) if !data.is_empty() => secrets::unprotect_string(&data),
        Ok(_) => Err("프로젝트 파일이 비어 있습니다.".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok("[]".into()),
        Err(e) => Err(e.to_string()),
    }
}

fn save_at(path: &Path, data: &str) -> Result<(), String> {
    if data.len() > 24*1024*1024 {return Err("프로젝트 저장 한도 24MB를 초과했습니다.".into());}
    let _: Vec<serde_json::Value> = serde_json::from_str(data).map_err(|e|e.to_string())?;
    let encrypted = secrets::protect_string(data)?;
    let temp = path.with_extension("new");
    let mut file = fs::File::create(&temp).map_err(|e|e.to_string())?;
    file.write_all(encrypted.as_bytes()).and_then(|_|file.sync_all()).map_err(|e|e.to_string())?;
    drop(file);
    fs::rename(temp, path).map_err(|e|e.to_string())
}

#[tauri::command]
pub fn project_load() -> Result<String,String> {
    let _guard = LOCK.lock().map_err(|e|e.to_string())?;
    load_at(&storage::data_dir().join(STORE))
}

#[tauri::command]
pub fn project_save(data:String) -> Result<(),String> {
    let _guard = LOCK.lock().map_err(|e|e.to_string())?;
    save_at(&storage::data_dir().join(STORE), &data)
}

#[tauri::command]
pub async fn project_export(app:tauri::AppHandle, data:String) -> Result<bool,String> {
    let Some(file) = app.dialog().file().add_filter("Markdown",&["md"])
        .set_file_name("Pokat.md").blocking_save_file() else {return Ok(false)};
    let path = file.into_path().map_err(|e|e.to_string())?;
    if !path.extension().is_some_and(|x|x.eq_ignore_ascii_case("md")) {
        return Err("파일 확장자는 .md를 사용하세요.".into());
    }
    let mut out=fs::OpenOptions::new().write(true).create_new(true).open(path)
        .map_err(|e|if e.kind()==std::io::ErrorKind::AlreadyExists {"다른 파일 이름을 선택하세요.".to_string()}else{e.to_string()})?;
    out.write_all(data.as_bytes()).map_err(|e|e.to_string())?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn private_round_trip_and_failed_write() {
        let path=std::env::temp_dir().join(format!("pokat-project-{}.dpapi",std::process::id()));
        let data=r#"[{"title":"Private launch plan"}]"#;
        save_at(&path,data).unwrap();
        assert!(!fs::read_to_string(&path).unwrap().contains("Private"));
        assert!(save_at(&path,"{}").is_err());
        assert_eq!(load_at(&path).unwrap(),data);
        save_at(&path,"[]").unwrap();
        assert_eq!(load_at(&path).unwrap(),"[]");
        fs::write(&path,"broken").unwrap();
        assert!(load_at(&path).is_err());
        fs::remove_file(path).unwrap();
    }
}
