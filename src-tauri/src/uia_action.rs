use crate::win32;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::time::Duration;

fn validate(title: &str, label: &str, kind: &str, checked: Option<bool>) -> Result<(), String> {
    if title.trim().is_empty() || title.eq_ignore_ascii_case("pokat") || title.len()>2048 ||
        label.trim().is_empty() || label.chars().count()>120 || win32::is_likely_ad_label(label) ||
        !matches!(kind,"Button"|"Hyperlink"|"MenuItem"|"TabItem"|"RadioButton"|"ListItem"|"CheckBox") ||
        (kind=="CheckBox") != checked.is_some() {
        return Err("창 제목과 컨트롤의 정확한 이름, 종류를 확인하세요. 체크박스는 목표 상태가 필요합니다.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn act_on_control(window_title:String,label:String,kind:String,checked:Option<bool>) -> Result<Value,String> {
    validate(&window_title,&label,&kind,checked)?;
    let wins: Vec<_> = win32::list_visible_windows().into_iter().filter(|w| w.title == window_title).collect();
    if wins.len()!=1 { return Err("같은 제목의 창이 여러 개이거나 창이 닫혔습니다. 창 목록을 다시 확인하세요.".into()); }
    let mut cmd = tokio::process::Command::new("powershell.exe");
    cmd.args(["-NoProfile","-NonInteractive","-Command",include_str!("uia_action.ps1")])
        .env("PK_HWND",wins[0].hwnd.to_string())
        .env("PK_TITLE",STANDARD.encode(&window_title))
        .env("PK_LABEL",STANDARD.encode(&label))
        .env("PK_KIND",&kind)
        .env("PK_DESIRED",if checked==Some(true) {"On"} else {"Off"})
        .creation_flags(0x08000000).kill_on_drop(true);
    if win32::is_stop_requested(){ return Err("작업이 중단되었습니다.".into()); }
    let output = tokio::select! {
        result = cmd.output() => result.map_err(|_|"Windows 접근성 도구를 시작할 수 없습니다.")?,
        _ = tokio::time::sleep(Duration::from_secs(8)) => return Err("응답 시간 초과. 다시 누르기 전에 결과를 확인하세요.".into()),
        _ = async {while !win32::is_stop_requested(){tokio::time::sleep(Duration::from_millis(50)).await;}} => return Err("중단됨. 이미 실행된 동작은 취소되지 않습니다.".into()),
    };
    let result: Value = serde_json::from_slice(&output.stdout).map_err(|_|"지원되지 않거나 상태가 바뀐 컨트롤입니다. 화면을 다시 확인하세요.")?;
    match result["state"].as_str(){
        Some("verified" | "invoked") => Ok(json!({"state":result["state"],"label":label,"windowTitle":window_title,"detail":result["detail"]})),
        Some("ambiguous") => Err(format!("일치하는 컨트롤 {}개. 한 개일 때만 조작할 수 있습니다.",result["detail"])),
        _ => Err("동작 결과를 확인할 수 없습니다. 재시도 전에 화면을 확인하세요.".into()),
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn requires_unambiguous_control_intent(){
        assert!(validate("편집기","자동 저장","CheckBox",Some(true)).is_ok());
        assert!(validate("편집기","자동 저장","CheckBox",None).is_err());
        assert!(validate("Pokat","승인","Button",None).is_err());
        assert!(validate("편집기","비밀번호","Edit",None).is_err());
        assert!(validate("편집기","","Button",None).is_err());
    }
}
