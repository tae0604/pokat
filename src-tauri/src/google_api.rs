use base64::{
    engine::general_purpose::{STANDARD as B64, URL_SAFE_NO_PAD as B64URL},
    Engine as _,
};
use chrono::{DateTime, Duration as ChronoDuration, NaiveDate, Utc};
use regex::Regex;
use serde_json::{json, Value};
use std::time::Duration;

use crate::mail_proto::{MailMessageDetail, MailMessageSummary};

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent("Pokat/1.7.0")
        .build()
        .map_err(|e| format!("HTTP 클라이언트 생성 실패: {e}"))
}

fn encode_mime_word_utf8(s: &str) -> String {
    let clean = s.replace(['\r', '\n'], " ");
    format!("=?UTF-8?B?{}?=", B64.encode(clean.as_bytes()))
}

pub fn build_rfc2822_base64url(
    from_email: &str,
    to: &str,
    subject: &str,
    body: &str,
    in_reply_to: Option<&str>,
) -> Result<String, String> {
    let to_clean = to.trim();
    if to_clean.is_empty() || to_clean.contains('\r') || to_clean.contains('\n') {
        return Err("올바른 받는 사람 이메일 주소를 입력하세요.".to_string());
    }
    let mut lines = Vec::new();
    if !from_email.trim().is_empty() {
        lines.push(format!("From: {}", from_email.trim().replace(['\r', '\n'], "")));
    }
    lines.push(format!("To: {to_clean}"));
    lines.push(format!("Subject: {}", encode_mime_word_utf8(subject)));
    if let Some(reply_id) = in_reply_to.map(str::trim).filter(|s| !s.is_empty() && !s.contains('\r') && !s.contains('\n')) {
        lines.push(format!("In-Reply-To: {reply_id}"));
        lines.push(format!("References: {reply_id}"));
    }
    lines.push("MIME-Version: 1.0".to_string());
    lines.push("Content-Type: text/plain; charset=\"UTF-8\"".to_string());
    lines.push("Content-Transfer-Encoding: base64".to_string());
    lines.push(String::new());
    lines.push(B64.encode(body.as_bytes()));

    let raw = lines.join("\r\n");
    Ok(B64URL.encode(raw.as_bytes()))
}

fn strip_html_tags(html: &str) -> String {
    let re_script = Regex::new(r"(?is)<(script|style)\b[^>]*>.*?</(?:script|style)>").unwrap();
    let without_scripts = re_script.replace_all(html, " ");
    let re_br = Regex::new(r"(?i)<br\s*/?>|</p>|</div>|</li>|</tr>").unwrap();
    let with_breaks = re_br.replace_all(&without_scripts, "\n");
    let re_tags = Regex::new(r"<[^>]+>").unwrap();
    let stripped = re_tags.replace_all(&with_breaks, "");
    stripped
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

fn decode_gmail_b64url(data: &str) -> String {
    let normalized = data.trim().replace('-', "+").replace('_', "/");
    let pad = (4 - (normalized.len() % 4)) % 4;
    let padded = format!("{normalized}{}", "=".repeat(pad));
    B64.decode(padded)
        .ok()
        .map(|b| String::from_utf8_lossy(&b).to_string())
        .unwrap_or_default()
}

pub fn extract_gmail_body(payload: &Value) -> String {
    fn collect(node: &Value, plain: &mut Vec<String>, html: &mut Vec<String>) {
        let mime = node["mimeType"].as_str().unwrap_or("").to_lowercase();
        if let Some(data) = node["body"]["data"].as_str().filter(|s| !s.is_empty()) {
            let decoded = decode_gmail_b64url(data);
            if !decoded.trim().is_empty() {
                if mime.starts_with("text/plain") {
                    plain.push(decoded);
                } else if mime.starts_with("text/html") {
                    html.push(decoded);
                }
            }
        }
        if let Some(parts) = node["parts"].as_array() {
            for p in parts {
                collect(p, plain, html);
            }
        }
    }

    let mut plain = Vec::new();
    let mut html = Vec::new();
    collect(payload, &mut plain, &mut html);
    if !plain.is_empty() {
        plain.join("\n").trim().to_string()
    } else if !html.is_empty() {
        strip_html_tags(&html.join("\n"))
    } else {
        String::new()
    }
}

fn header_value(headers: &[Value], name: &str) -> String {
    headers
        .iter()
        .find(|h| {
            h["name"]
                .as_str()
                .map(|n| n.eq_ignore_ascii_case(name))
                .unwrap_or(false)
        })
        .and_then(|h| h["value"].as_str())
        .unwrap_or("")
        .to_string()
}

pub fn escape_drive_query_literal(raw: &str) -> String {
    raw.trim()
        .replace('\\', "\\\\")
        .replace('\'', "\\'")
}

// ============================================================
// GMAIL REST API v1
// ============================================================

pub async fn gmail_get_profile(token: &str) -> Result<String, String> {
    let c = http_client()?;
    let res = c
        .get("https://gmail.googleapis.com/gmail/v1/users/me/profile")
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| format!("Gmail 연결 실패: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("Gmail 인증 실패 (HTTP {})", res.status()));
    }
    let v = res.json::<Value>().await.unwrap_or_else(|_| json!({}));
    let email = v["emailAddress"].as_str().unwrap_or("Gmail");
    Ok(format!("Gmail 연결됨: {email}"))
}

pub async fn gmail_list_messages(
    token: &str,
    limit: usize,
    unseen_only: bool,
    query: Option<&str>,
) -> Result<Vec<MailMessageSummary>, String> {
    let c = http_client()?;
    let mut q_parts = Vec::new();
    if unseen_only {
        q_parts.push("is:unread".to_string());
    }
    if let Some(q) = query.map(str::trim).filter(|s| !s.is_empty()) {
        q_parts.push(q.to_string());
    }
    let max_res = limit.clamp(1, 20);
    let mut u = url::Url::parse("https://gmail.googleapis.com/gmail/v1/users/me/messages").unwrap();
    u.query_pairs_mut()
        .append_pair("maxResults", &max_res.to_string());
    if !q_parts.is_empty() {
        u.query_pairs_mut().append_pair("q", &q_parts.join(" "));
    }

    let list_res = c
        .get(u.as_str())
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| format!("Gmail 목록 조회 실패: {e}"))?;
    if !list_res.status().is_success() {
        return Err(format!("Gmail 목록 조회 오류 (HTTP {})", list_res.status()));
    }
    let list_val = list_res.json::<Value>().await.unwrap_or_else(|_| json!({}));
    let mut out = Vec::new();
    for item in list_val["messages"].as_array().into_iter().flatten() {
        let Some(id) = item["id"].as_str() else {
            continue;
        };
        let meta_url = format!(
            "https://gmail.googleapis.com/gmail/v1/users/me/messages/{id}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date"
        );
        if let Ok(mr) = c.get(&meta_url).bearer_auth(token).send().await {
            if mr.status().is_success() {
                if let Ok(mv) = mr.json::<Value>().await {
                    let headers = mv["payload"]["headers"].as_array().cloned().unwrap_or_default();
                    let unread = mv["labelIds"]
                        .as_array()
                        .map(|arr| arr.iter().any(|l| l.as_str() == Some("UNREAD")))
                        .unwrap_or(false);
                    out.push(MailMessageSummary {
                        uid: id.to_string(),
                        from: header_value(&headers, "From"),
                        subject: {
                            let s = header_value(&headers, "Subject");
                            if s.is_empty() { "(제목 없음)".to_string() } else { s }
                        },
                        date: header_value(&headers, "Date"),
                        seen: !unread,
                    });
                }
            }
        }
    }
    Ok(out)
}

pub async fn gmail_read_message(token: &str, msg_id: &str) -> Result<MailMessageDetail, String> {
    let id = msg_id.trim();
    if id.is_empty() {
        return Err("메일 ID가 비어 있습니다.".to_string());
    }
    let c = http_client()?;
    let url = format!("https://gmail.googleapis.com/gmail/v1/users/me/messages/{id}?format=full");
    let res = c
        .get(&url)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| format!("Gmail 메일 읽기 실패: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("Gmail 메일 읽기 오류 (HTTP {})", res.status()));
    }
    let v = res.json::<Value>().await.map_err(|e| e.to_string())?;
    let headers = v["payload"]["headers"].as_array().cloned().unwrap_or_default();
    let full_body = extract_gmail_body(&v["payload"]);
    let body: String = if full_body.is_empty() {
        v["snippet"].as_str().unwrap_or("").to_string()
    } else {
        full_body.chars().take(8000).collect()
    };
    Ok(MailMessageDetail {
        uid: id.to_string(),
        from: header_value(&headers, "From"),
        to: header_value(&headers, "To"),
        subject: header_value(&headers, "Subject"),
        date: header_value(&headers, "Date"),
        message_id: header_value(&headers, "Message-ID"),
        body,
    })
}

pub async fn gmail_send_message(
    token: &str,
    from_email: &str,
    to: &str,
    subject: &str,
    body: &str,
    in_reply_to: Option<&str>,
) -> Result<String, String> {
    let raw = build_rfc2822_base64url(from_email, to, subject, body, in_reply_to)?;
    let c = http_client()?;
    let res = c
        .post("https://gmail.googleapis.com/gmail/v1/users/me/messages/send")
        .bearer_auth(token)
        .json(&json!({ "raw": raw }))
        .send()
        .await
        .map_err(|e| format!("Gmail 발송 실패: {e}"))?;
    if res.status().is_success() {
        Ok(format!("Gmail로 메일을 발송했습니다: {to}"))
    } else {
        let status = res.status();
        let err = res.text().await.unwrap_or_default();
        Err(format!("Gmail 발송 실패 (HTTP {status}): {}", err.chars().take(200).collect::<String>()))
    }
}

pub async fn gmail_create_draft(
    token: &str,
    from_email: &str,
    to: &str,
    subject: &str,
    body: &str,
    in_reply_to: Option<&str>,
) -> Result<Value, String> {
    let raw = build_rfc2822_base64url(from_email, to, subject, body, in_reply_to)?;
    let c = http_client()?;
    let res = c
        .post("https://gmail.googleapis.com/gmail/v1/users/me/drafts")
        .bearer_auth(token)
        .json(&json!({ "message": { "raw": raw } }))
        .send()
        .await
        .map_err(|e| format!("Gmail 초안 생성 실패: {e}"))?;
    if res.status().is_success() {
        let v = res.json::<Value>().await.unwrap_or_else(|_| json!({}));
        Ok(json!({
            "id": v["id"].as_str().unwrap_or(""),
            "subject": subject,
            "to": to,
        }))
    } else {
        Err(format!("Gmail 초안 생성 실패 (HTTP {})", res.status()))
    }
}

// ============================================================
// GOOGLE CALENDAR API v3
// ============================================================

pub async fn gcal_list_events(
    token: &str,
    calendar_id: &str,
    days_ahead: i64,
) -> Result<Vec<Value>, String> {
    let cal_id = if calendar_id.trim().is_empty() { "primary" } else { calendar_id.trim() };
    let now_rfc = Utc::now().to_rfc3339();
    let max_rfc = (Utc::now() + ChronoDuration::days(days_ahead.clamp(1, 30))).to_rfc3339();
    let mut u = url::Url::parse(&format!(
        "https://www.googleapis.com/calendar/v3/calendars/{}/events",
        url::form_urlencoded::byte_serialize(cal_id.as_bytes()).collect::<String>()
    ))
    .map_err(|e| e.to_string())?;
    u.query_pairs_mut()
        .append_pair("singleEvents", "true")
        .append_pair("orderBy", "startTime")
        .append_pair("timeMin", &now_rfc)
        .append_pair("timeMax", &max_rfc)
        .append_pair("maxResults", "30");

    let c = http_client()?;
    let res = c
        .get(u.as_str())
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| format!("Google Calendar 조회 실패: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("Google Calendar 조회 오류 (HTTP {})", res.status()));
    }
    let v = res.json::<Value>().await.unwrap_or_else(|_| json!({}));
    let mut events = Vec::new();
    for it in v["items"].as_array().into_iter().flatten() {
        let start_iso = it["start"]["dateTime"]
            .as_str()
            .or_else(|| it["start"]["date"].as_str())
            .unwrap_or("");
        if start_iso.is_empty() {
            continue;
        }
        events.push(json!({
            "id": format!("gc_{}", it["id"].as_str().unwrap_or("")),
            "title": it["summary"].as_str().unwrap_or("(제목 없음)"),
            "startIso": start_iso,
            "endIso": it["end"]["dateTime"].as_str().or_else(|| it["end"]["date"].as_str()),
            "allDay": it["start"]["date"].is_string(),
            "location": it["location"].as_str().unwrap_or(""),
            "description": it["description"].as_str().unwrap_or(""),
            "source": "google",
        }));
    }
    Ok(events)
}

pub async fn gcal_create_event(
    token: &str,
    calendar_id: &str,
    title: &str,
    start_iso: &str,
    end_iso: Option<&str>,
    location: &str,
    description: &str,
) -> Result<Value, String> {
    let cal_id = if calendar_id.trim().is_empty() { "primary" } else { calendar_id.trim() };
    let start_trim = start_iso.trim();
    if title.trim().is_empty() || start_trim.is_empty() {
        return Err("일정 제목과 시작 시간이 필요합니다.".to_string());
    }

    let is_all_day = start_trim.len() == 10 && NaiveDate::parse_from_str(start_trim, "%Y-%m-%d").is_ok();
    let (start_obj, end_obj) = if is_all_day {
        let d = NaiveDate::parse_from_str(start_trim, "%Y-%m-%d").unwrap();
        let next_d = d + ChronoDuration::days(1);
        let end_d = end_iso
            .map(str::trim)
            .filter(|s| s.len() == 10)
            .map(String::from)
            .unwrap_or_else(|| next_d.format("%Y-%m-%d").to_string());
        (json!({ "date": start_trim }), json!({ "date": end_d }))
    } else {
        let end_val = end_iso
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from)
            .unwrap_or_else(|| {
                DateTime::parse_from_rfc3339(start_trim)
                    .map(|dt| (dt + ChronoDuration::hours(1)).to_rfc3339())
                    .unwrap_or_else(|_| start_trim.to_string())
            });
        (json!({ "dateTime": start_trim }), json!({ "dateTime": end_val }))
    };

    let body = json!({
        "summary": title.trim(),
        "start": start_obj,
        "end": end_obj,
        "location": location.trim(),
        "description": description.trim(),
    });
    let url = format!(
        "https://www.googleapis.com/calendar/v3/calendars/{}/events",
        url::form_urlencoded::byte_serialize(cal_id.as_bytes()).collect::<String>()
    );
    let c = http_client()?;
    let res = c
        .post(&url)
        .bearer_auth(token)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Google Calendar 일정 추가 실패: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("Google Calendar 일정 추가 오류 (HTTP {})", res.status()));
    }
    let v = res.json::<Value>().await.unwrap_or_else(|_| json!({}));
    Ok(json!({
        "id": format!("gc_{}", v["id"].as_str().unwrap_or("")),
        "title": v["summary"].as_str().unwrap_or(title),
        "htmlLink": v["htmlLink"].as_str().unwrap_or(""),
    }))
}

pub async fn gcal_delete_event(
    token: &str,
    calendar_id: &str,
    event_id: &str,
) -> Result<(), String> {
    let cal_id = if calendar_id.trim().is_empty() { "primary" } else { calendar_id.trim() };
    let clean_id = event_id.trim().strip_prefix("gc_").unwrap_or(event_id.trim());
    if clean_id.is_empty() {
        return Err("삭제할 Google 일정 ID가 비어 있습니다.".to_string());
    }
    let url = format!(
        "https://www.googleapis.com/calendar/v3/calendars/{}/events/{}",
        url::form_urlencoded::byte_serialize(cal_id.as_bytes()).collect::<String>(),
        url::form_urlencoded::byte_serialize(clean_id.as_bytes()).collect::<String>(),
    );
    let c = http_client()?;
    let res = c
        .delete(&url)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| format!("Google Calendar 일정 삭제 실패: {e}"))?;
    if res.status().is_success() || res.status().as_u16() == 410 {
        Ok(())
    } else {
        Err(format!("Google Calendar 일정 삭제 오류 (HTTP {})", res.status()))
    }
}

// ============================================================
// GOOGLE DRIVE API v3
// ============================================================

pub async fn gdrive_test(token: &str) -> Result<String, String> {
    let c = http_client()?;
    let res = c
        .get("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)")
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| format!("Google Drive 연결 실패: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("Google Drive 인증 실패 (HTTP {})", res.status()));
    }
    let v = res.json::<Value>().await.unwrap_or_else(|_| json!({}));
    let email = v["user"]["emailAddress"]
        .as_str()
        .or_else(|| v["user"]["displayName"].as_str())
        .unwrap_or("Google Drive");
    Ok(format!("Google Drive 연결됨: {email}"))
}

pub async fn gdrive_list_or_search(
    token: &str,
    query: Option<&str>,
    limit: usize,
) -> Result<Vec<Value>, String> {
    let page_size = limit.clamp(1, 30);
    let q_str = match query.map(str::trim).filter(|s| !s.is_empty()) {
        Some(q) => {
            let esc = escape_drive_query_literal(q);
            format!("trashed=false and (name contains '{esc}' or fullText contains '{esc}')")
        }
        None => "trashed=false".to_string(),
    };
    let mut u = url::Url::parse("https://www.googleapis.com/drive/v3/files").unwrap();
    u.query_pairs_mut()
        .append_pair("pageSize", &page_size.to_string())
        .append_pair("orderBy", "modifiedTime desc")
        .append_pair("fields", "files(id,name,mimeType,modifiedTime,webViewLink,size)")
        .append_pair("q", &q_str);

    let c = http_client()?;
    let res = c
        .get(u.as_str())
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| format!("Google Drive 조회 실패: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("Google Drive 조회 오류 (HTTP {})", res.status()));
    }
    let v = res.json::<Value>().await.unwrap_or_else(|_| json!({}));
    Ok(v["files"].as_array().cloned().unwrap_or_default())
}

pub async fn gdrive_read_file(token: &str, file_id: &str) -> Result<Value, String> {
    let fid = file_id.trim();
    if fid.is_empty() {
        return Err("Drive 파일 ID가 비어 있습니다.".to_string());
    }
    let c = http_client()?;
    let meta_url = format!(
        "https://www.googleapis.com/drive/v3/files/{fid}?fields=id,name,mimeType,modifiedTime,webViewLink,size"
    );
    let meta_res = c
        .get(&meta_url)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| format!("Google Drive 파일 정보 조회 실패: {e}"))?;
    if !meta_res.status().is_success() {
        return Err(format!("Google Drive 파일 조회 오류 (HTTP {})", meta_res.status()));
    }
    let meta = meta_res.json::<Value>().await.unwrap_or_else(|_| json!({}));
    let mime = meta["mimeType"].as_str().unwrap_or("");
    let name = meta["name"].as_str().unwrap_or("파일");

    let download_url = match mime {
        "application/vnd.google-apps.document" => Some(format!(
            "https://www.googleapis.com/drive/v3/files/{fid}/export?mimeType=text/plain"
        )),
        "application/vnd.google-apps.spreadsheet" => Some(format!(
            "https://www.googleapis.com/drive/v3/files/{fid}/export?mimeType=text/csv"
        )),
        "application/vnd.google-apps.presentation" => Some(format!(
            "https://www.googleapis.com/drive/v3/files/{fid}/export?mimeType=text/plain"
        )),
        m if m.starts_with("text/")
            || m == "application/json"
            || m == "application/xml"
            || m == "application/javascript" =>
        {
            Some(format!(
                "https://www.googleapis.com/drive/v3/files/{fid}?alt=media"
            ))
        }
        _ => None,
    };

    let content = if let Some(dl) = download_url {
        match c.get(&dl).bearer_auth(token).send().await {
            Ok(r) if r.status().is_success() => {
                let txt = r.text().await.unwrap_or_default();
                txt.chars().take(12_000).collect::<String>()
            }
            _ => String::new(),
        }
    } else {
        format!(
            "이 파일 형식({mime})은 본문 미리보기를 지원하지 않습니다. 링크에서 확인하세요: {}",
            meta["webViewLink"].as_str().unwrap_or("")
        )
    };

    Ok(json!({
        "id": fid,
        "name": name,
        "mimeType": mime,
        "webViewLink": meta["webViewLink"].as_str().unwrap_or(""),
        "content": content,
    }))
}

// ============================================================
// MICROSOFT GRAPH (OUTLOOK MAIL & CALENDAR)
// ============================================================

pub async fn ms_test_profile(token: &str) -> Result<String, String> {
    let c = http_client()?;
    let res = c
        .get("https://graph.microsoft.com/v1.0/me?$select=displayName,mail,userPrincipalName")
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| format!("Microsoft 연결 실패: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("Microsoft 인증 실패 (HTTP {})", res.status()));
    }
    let v = res.json::<Value>().await.unwrap_or_else(|_| json!({}));
    let email = v["mail"]
        .as_str()
        .or_else(|| v["userPrincipalName"].as_str())
        .unwrap_or("Microsoft");
    Ok(format!("Microsoft 연결됨: {email}"))
}

pub async fn ms_list_messages(
    token: &str,
    limit: usize,
    unseen_only: bool,
    query: Option<&str>,
) -> Result<Vec<MailMessageSummary>, String> {
    let c = http_client()?;
    let top = limit.clamp(1, 20);
    let mut u = url::Url::parse("https://graph.microsoft.com/v1.0/me/messages").unwrap();
    u.query_pairs_mut()
        .append_pair("$top", &top.to_string())
        .append_pair("$select", "id,subject,from,receivedDateTime,isRead")
        .append_pair("$orderby", "receivedDateTime desc");
    if unseen_only {
        u.query_pairs_mut().append_pair("$filter", "isRead eq false");
    }
    if let Some(q) = query.map(str::trim).filter(|s| !s.is_empty()) {
        u.query_pairs_mut().append_pair("$search", &format!("\"{q}\""));
    }
    let res = c
        .get(u.as_str())
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| format!("Outlook 메일 조회 실패: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("Outlook 메일 조회 오류 (HTTP {})", res.status()));
    }
    let v = res.json::<Value>().await.unwrap_or_else(|_| json!({}));
    let mut out = Vec::new();
    for m in v["value"].as_array().into_iter().flatten() {
        out.push(MailMessageSummary {
            uid: m["id"].as_str().unwrap_or("").to_string(),
            from: m["from"]["emailAddress"]["address"].as_str().unwrap_or("").to_string(),
            subject: m["subject"].as_str().unwrap_or("(제목 없음)").to_string(),
            date: m["receivedDateTime"].as_str().unwrap_or("").to_string(),
            seen: m["isRead"].as_bool().unwrap_or(false),
        });
    }
    Ok(out)
}

pub async fn ms_read_message(token: &str, msg_id: &str) -> Result<MailMessageDetail, String> {
    let c = http_client()?;
    let url = format!(
        "https://graph.microsoft.com/v1.0/me/messages/{}?$select=id,subject,from,toRecipients,receivedDateTime,internetMessageId,body",
        msg_id.trim()
    );
    let res = c
        .get(&url)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| format!("Outlook 메일 읽기 실패: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("Outlook 메일 읽기 오류 (HTTP {})", res.status()));
    }
    let m = res.json::<Value>().await.map_err(|e| e.to_string())?;
    let raw_body = m["body"]["content"].as_str().unwrap_or("");
    let content_type = m["body"]["contentType"].as_str().unwrap_or("text");
    let body = if content_type.eq_ignore_ascii_case("html") {
        strip_html_tags(raw_body)
    } else {
        raw_body.to_string()
    };
    let to = m["toRecipients"]
        .as_array()
        .and_then(|a| a.first())
        .and_then(|r| r["emailAddress"]["address"].as_str())
        .unwrap_or("")
        .to_string();
    Ok(MailMessageDetail {
        uid: m["id"].as_str().unwrap_or("").to_string(),
        from: m["from"]["emailAddress"]["address"].as_str().unwrap_or("").to_string(),
        to,
        subject: m["subject"].as_str().unwrap_or("").to_string(),
        date: m["receivedDateTime"].as_str().unwrap_or("").to_string(),
        message_id: m["internetMessageId"].as_str().unwrap_or("").to_string(),
        body: body.chars().take(8000).collect(),
    })
}

pub async fn ms_send_message(
    token: &str,
    to: &str,
    subject: &str,
    body: &str,
) -> Result<String, String> {
    let c = http_client()?;
    let payload = json!({
        "message": {
            "subject": subject,
            "body": { "contentType": "Text", "content": body },
            "toRecipients": [{ "emailAddress": { "address": to.trim() } }]
        },
        "saveToSentItems": true
    });
    let res = c
        .post("https://graph.microsoft.com/v1.0/me/sendMail")
        .bearer_auth(token)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Outlook 발송 실패: {e}"))?;
    if res.status().is_success() {
        Ok(format!("Outlook으로 메일을 발송했습니다: {to}"))
    } else {
        Err(format!("Outlook 발송 실패 (HTTP {})", res.status()))
    }
}

pub async fn ms_list_calendar_events(token: &str, days_ahead: i64) -> Result<Vec<Value>, String> {
    let start = Utc::now().to_rfc3339();
    let end = (Utc::now() + ChronoDuration::days(days_ahead.clamp(1, 30))).to_rfc3339();
    let mut u = url::Url::parse("https://graph.microsoft.com/v1.0/me/calendarView").unwrap();
    u.query_pairs_mut()
        .append_pair("startDateTime", &start)
        .append_pair("endDateTime", &end)
        .append_pair("$top", "25")
        .append_pair("$select", "id,subject,start,end,location,isAllDay");
    let c = http_client()?;
    let res = c
        .get(u.as_str())
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| format!("Outlook 일정 조회 실패: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("Outlook 일정 조회 오류 (HTTP {})", res.status()));
    }
    let v = res.json::<Value>().await.unwrap_or_else(|_| json!({}));
    let mut events = Vec::new();
    for ev in v["value"].as_array().into_iter().flatten() {
        events.push(json!({
            "id": format!("ms_{}", ev["id"].as_str().unwrap_or("")),
            "title": ev["subject"].as_str().unwrap_or("(제목 없음)"),
            "startIso": ev["start"]["dateTime"].as_str().unwrap_or(""),
            "endIso": ev["end"]["dateTime"].as_str(),
            "allDay": ev["isAllDay"].as_bool().unwrap_or(false),
            "location": ev["location"]["displayName"].as_str().unwrap_or(""),
            "source": "microsoft",
        }));
    }
    Ok(events)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_rfc2822_utf8_korean_mime_and_base64url() {
        let raw_b64 = build_rfc2822_base64url(
            "me@gmail.com",
            "you@example.com",
            "안녕하세요 테스트",
            "본문입니다.",
            Some("<msg-1@example.com>"),
        )
        .unwrap();
        let raw = String::from_utf8(B64URL.decode(raw_b64).unwrap()).unwrap();
        assert!(raw.contains("From: me@gmail.com\r\n"));
        assert!(raw.contains("To: you@example.com\r\n"));
        assert!(raw.contains("Subject: =?UTF-8?B?"));
        assert!(raw.contains("In-Reply-To: <msg-1@example.com>\r\n"));
        assert!(raw.contains(&B64.encode("본문입니다.".as_bytes())));
    }

    #[test]
    fn extracts_plain_or_html_body_from_nested_gmail_mime_payload() {
        let plain_b64 = B64URL.encode("중요한 메일 본문".as_bytes());
        let nested = json!({
            "mimeType": "multipart/mixed",
            "parts": [
                {
                    "mimeType": "multipart/alternative",
                    "parts": [
                        { "mimeType": "text/plain", "body": { "data": plain_b64 } },
                        { "mimeType": "text/html", "body": { "data": B64URL.encode("<p>html</p>".as_bytes()) } }
                    ]
                }
            ]
        });
        assert_eq!(extract_gmail_body(&nested), "중요한 메일 본문");

        let html_only = json!({
            "mimeType": "text/html",
            "body": { "data": B64URL.encode("<div>안녕<br/><b>세상</b></div>".as_bytes()) }
        });
        assert_eq!(extract_gmail_body(&html_only), "안녕\n세상");
    }

    #[test]
    fn escapes_drive_search_query_safely() {
        assert_eq!(
            escape_drive_query_literal("Pokat's \\보고서"),
            "Pokat\\'s \\\\보고서"
        );
    }
}
