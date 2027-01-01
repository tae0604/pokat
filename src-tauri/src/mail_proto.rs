use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use regex::Regex;
use serde::Serialize;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::TcpStream;

#[derive(Debug, Clone)]
pub struct MailConfig {
    pub email: String,
    pub password: String,
    pub imap_host: String,
    pub imap_port: u16,
    pub smtp_host: String,
    pub smtp_port: u16,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MailMessageSummary {
    pub uid: String,
    pub from: String,
    pub subject: String,
    pub date: String,
    pub seen: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MailMessageDetail {
    pub uid: String,
    pub from: String,
    pub to: String,
    pub subject: String,
    pub date: String,
    pub message_id: String,
    pub body: String,
}

pub fn mail_preset_defaults(preset: &str) -> (&'static str, u16, &'static str, u16) {
    match preset.trim().to_lowercase().as_str() {
        "gmail" => ("imap.gmail.com", 993, "smtp.gmail.com", 465),
        "naver" => ("imap.naver.com", 993, "smtp.naver.com", 465),
        "kakao" | "daum" => ("imap.daum.net", 993, "smtp.daum.net", 465),
        "outlook" | "hotmail" | "office365" => {
            ("outlook.office365.com", 993, "smtp.office365.com", 587)
        }
        _ => ("imap.gmail.com", 993, "smtp.gmail.com", 465),
    }
}

pub fn sanitize_protocol_line(s: &str) -> Result<String, String> {
    if s.contains('\r') || s.contains('\n') || s.contains('\0') {
        return Err("메일 헤더 또는 명령에 허용되지 않는 줄바꿈 문자가 포함되어 있습니다.".to_string());
    }
    Ok(s.trim().to_string())
}

pub fn imap_quote(s: &str) -> Result<String, String> {
    let clean = sanitize_protocol_line(s)?;
    let escaped = clean.replace('\\', "\\\\").replace('"', "\\\"");
    Ok(format!("\"{escaped}\""))
}

pub fn decode_quoted_printable(input: &str) -> Vec<u8> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'=' {
            if i + 1 < bytes.len() && bytes[i + 1] == b'\n' {
                i += 2;
                continue;
            }
            if i + 2 < bytes.len() && bytes[i + 1] == b'\r' && bytes[i + 2] == b'\n' {
                i += 3;
                continue;
            }
            if i + 2 < bytes.len() {
                if let Ok(hex_str) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                    if let Ok(val) = u8::from_str_radix(hex_str, 16) {
                        out.push(val);
                        i += 3;
                        continue;
                    }
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    out
}

pub fn decode_rfc2047(raw: &str) -> String {
    let re = Regex::new(r"(?i)=\?([^?]+)\?([BQ])\?([^?]+)\?=").unwrap();
    let collapsed = Regex::new(r"\?=\s+=\?").unwrap();
    let joined = collapsed.replace_all(raw, "?==?").to_string();
    re.replace_all(&joined, |caps: &regex::Captures| {
        let charset = caps[1].to_lowercase();
        let enc = caps[2].to_uppercase();
        let payload = &caps[3];
        let decoded_bytes = if enc == "B" {
            B64.decode(payload).unwrap_or_else(|_| payload.as_bytes().to_vec())
        } else {
            let q_norm = payload.replace('_', " ");
            decode_quoted_printable(&q_norm)
        };
        if charset.contains("utf-8") || charset.contains("utf8") || charset.contains("ascii") {
            String::from_utf8_lossy(&decoded_bytes).to_string()
        } else {
            String::from_utf8_lossy(&decoded_bytes).to_string()
        }
    })
    .to_string()
}

fn strip_html_minimal(html: &str) -> String {
    let re_script = Regex::new(r"(?is)<(script|style)[^>]*>.*?</(script|style)>").unwrap();
    let re_br = Regex::new(r"(?i)<\s*(br|/p|/div|/li|/tr)\b[^>]*>").unwrap();
    let re_tag = Regex::new(r"(?s)<[^>]+>").unwrap();
    let re_ws = Regex::new(r"[ \t\x0b\x0c]+").unwrap();
    let re_nl = Regex::new(r"\n{3,}").unwrap();
    let s = re_script.replace_all(html, "");
    let s = re_br.replace_all(&s, "\n");
    let s = re_tag.replace_all(&s, " ");
    let s = s
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'");
    let s = re_ws.replace_all(&s, " ");
    re_nl.replace_all(&s, "\n\n").trim().to_string()
}

fn decode_body_part(headers: &str, body: &str) -> String {
    let lower = headers.to_lowercase();
    let is_html = lower.contains("content-type:") && lower.contains("text/html");
    let is_b64 = lower.contains("content-transfer-encoding:") && lower.contains("base64");
    let is_qp = lower.contains("content-transfer-encoding:") && lower.contains("quoted-printable");

    let text = if is_b64 {
        let compact: String = body.chars().filter(|c| !c.is_whitespace()).collect();
        B64.decode(compact)
            .map(|b| String::from_utf8_lossy(&b).to_string())
            .unwrap_or_else(|_| body.to_string())
    } else if is_qp {
        let bytes = decode_quoted_printable(body);
        String::from_utf8_lossy(&bytes).to_string()
    } else {
        body.to_string()
    };

    if is_html {
        strip_html_minimal(&text)
    } else {
        text.trim().to_string()
    }
}

pub fn extract_plain_text_from_mime(raw: &str) -> String {
    let normalized = raw.replace("\r\n", "\n");
    let (headers, body) = match normalized.find("\n\n") {
        Some(idx) => (&normalized[..idx], &normalized[idx + 2..]),
        None => ("", normalized.as_str()),
    };

    let re_boundary = Regex::new(r#"(?i)boundary\s*=\s*"?([^";\s]+)"?"#).unwrap();
    let text = if let Some(caps) = re_boundary.captures(headers) {
        let marker = format!("--{}", &caps[1]);
        let mut plain_candidate = None;
        let mut html_candidate = None;
        for chunk in body.split(&marker) {
            let trimmed = chunk.trim_start_matches('\n');
            if trimmed.is_empty() || trimmed.starts_with("--") {
                continue;
            }
            let (ph, pb) = match trimmed.find("\n\n") {
                Some(idx) => (&trimmed[..idx], &trimmed[idx + 2..]),
                None => continue,
            };
            let ph_low = ph.to_lowercase();
            if ph_low.contains("multipart/") {
                let nested = extract_plain_text_from_mime(trimmed);
                if !nested.trim().is_empty() && plain_candidate.is_none() {
                    plain_candidate = Some(nested);
                }
            } else if ph_low.contains("text/plain") && plain_candidate.is_none() {
                plain_candidate = Some(decode_body_part(ph, pb));
            } else if ph_low.contains("text/html") && html_candidate.is_none() {
                html_candidate = Some(decode_body_part(ph, pb));
            }
        }
        plain_candidate
            .or(html_candidate)
            .unwrap_or_else(|| body.trim().to_string())
    } else {
        decode_body_part(headers, body)
    };

    let chars: Vec<char> = text.trim().chars().collect();
    if chars.len() > 4000 {
        format!("{}…", chars[..4000].iter().collect::<String>())
    } else {
        chars.into_iter().collect()
    }
}

pub fn is_automated_noreply_mail(from: &str, subject: &str, vip_senders: &[String]) -> bool {
    let from_low = from.to_lowercase();
    let subj_low = subject.to_lowercase();
    if vip_senders
        .iter()
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty())
        .any(|vip| from_low.contains(&vip))
    {
        return false;
    }
    let bad_from = [
        "noreply",
        "no-reply",
        "no_reply",
        "donotreply",
        "do-not-reply",
        "mailer-daemon",
        "postmaster@",
        "newsletter",
        "notification@",
        "notifications@",
    ];
    if bad_from.iter().any(|p| from_low.contains(p)) {
        return true;
    }
    let bad_subj = [
        "(광고)",
        "[광고]",
        "광고]",
        "unsubscribe",
        "뉴스레터",
        "프로모션",
        "수신거부",
    ];
    bad_subj.iter().any(|p| subj_low.contains(p))
}

struct ImapReader<S> {
    stream: S,
    buf: Vec<u8>,
}

impl<S: AsyncRead + AsyncWrite + Unpin> ImapReader<S> {
    fn new(stream: S) -> Self {
        Self {
            stream,
            buf: Vec::with_capacity(4096),
        }
    }

    async fn read_line_bytes(&mut self) -> Result<Vec<u8>, String> {
        loop {
            if let Some(pos) = self.buf.iter().position(|&b| b == b'\n') {
                let line = self.buf.drain(..=pos).collect::<Vec<u8>>();
                return Ok(line);
            }
            let mut tmp = [0u8; 2048];
            let n = tokio::time::timeout(Duration::from_secs(15), self.stream.read(&mut tmp))
                .await
                .map_err(|_| "IMAP 응답 시간이 초과되었습니다.".to_string())?
                .map_err(|e| format!("IMAP 읽기 실패: {e}"))?;
            if n == 0 {
                if !self.buf.is_empty() {
                    return Ok(std::mem::take(&mut self.buf));
                }
                return Err("IMAP 서버가 연결을 종료했습니다.".to_string());
            }
            self.buf.extend_from_slice(&tmp[..n]);
        }
    }

    async fn read_exact_bytes(&mut self, count: usize) -> Result<Vec<u8>, String> {
        while self.buf.len() < count {
            let mut tmp = [0u8; 4096];
            let n = tokio::time::timeout(Duration::from_secs(15), self.stream.read(&mut tmp))
                .await
                .map_err(|_| "IMAP 본문 수신 시간이 초과되었습니다.".to_string())?
                .map_err(|e| format!("IMAP 본문 읽기 실패: {e}"))?;
            if n == 0 {
                break;
            }
            self.buf.extend_from_slice(&tmp[..n]);
        }
        let take = count.min(self.buf.len());
        Ok(self.buf.drain(..take).collect())
    }

    async fn send_command(&mut self, tag: &str, cmd: &str) -> Result<Vec<u8>, String> {
        let full = format!("{tag} {cmd}\r\n");
        tokio::time::timeout(Duration::from_secs(15), self.stream.write_all(full.as_bytes()))
            .await
            .map_err(|_| "IMAP 명령 전송 시간이 초과되었습니다.".to_string())?
            .map_err(|e| format!("IMAP 전송 실패: {e}"))?;

        let mut collected = Vec::new();
        let re_lit = Regex::new(r"\{(\d+)\}\r?\n$").unwrap();
        let tag_prefix = format!("{tag} ");
        loop {
            let line = self.read_line_bytes().await?;
            let line_str = String::from_utf8_lossy(&line).to_string();
            collected.extend_from_slice(&line);

            if let Some(caps) = re_lit.captures(&line_str) {
                if let Ok(n) = caps[1].parse::<usize>() {
                    let capped = n.min(2 * 1024 * 1024);
                    let lit = self.read_exact_bytes(capped).await?;
                    collected.extend_from_slice(&lit);
                    continue;
                }
            }
            if line_str.starts_with(&tag_prefix) {
                break;
            }
        }
        Ok(collected)
    }

    async fn read_greeting(&mut self) -> Result<String, String> {
        let line = self.read_line_bytes().await?;
        Ok(String::from_utf8_lossy(&line).to_string())
    }
}

async fn connect_imap(cfg: &MailConfig) -> Result<ImapReader<tokio_native_tls::TlsStream<TcpStream>>, String> {
    let host = sanitize_protocol_line(&cfg.imap_host)?;
    let addr = format!("{host}:{}", cfg.imap_port);
    let tcp = tokio::time::timeout(Duration::from_secs(15), TcpStream::connect(&addr))
        .await
        .map_err(|_| format!("IMAP 서버 연결 시간 초과: {addr}"))?
        .map_err(|e| format!("IMAP 서버 연결 실패 ({addr}): {e}"))?;

    let cx = native_tls::TlsConnector::new()
        .map_err(|e| format!("TLS 초기화 실패: {e}"))?;
    let cx = tokio_native_tls::TlsConnector::from(cx);
    let tls = tokio::time::timeout(Duration::from_secs(15), cx.connect(&host, tcp))
        .await
        .map_err(|_| "IMAP TLS 핸드셰이크 시간 초과".to_string())?
        .map_err(|e| format!("IMAP TLS 연결 실패: {e}"))?;

    let mut reader = ImapReader::new(tls);
    let greeting = reader.read_greeting().await?;
    if !greeting.to_uppercase().contains("OK") {
        return Err(format!("IMAP 서버 인사말 오류: {}", greeting.trim()));
    }
    let user_q = imap_quote(&cfg.email)?;
    let pass_q = imap_quote(&cfg.password)?;
    let login_raw = reader.send_command("A1", &format!("LOGIN {user_q} {pass_q}")).await?;
    let login_str = String::from_utf8_lossy(&login_raw);
    if !login_str.contains("A1 OK") {
        return Err("IMAP 로그인에 실패했습니다. 이메일 주소와 앱 비밀번호를 확인해주세요.".to_string());
    }
    Ok(reader)
}

fn parse_header_field(headers: &str, name: &str) -> String {
    let target = format!("{}:", name.to_lowercase());
    let normalized = headers.replace("\r\n", "\n");
    let mut collecting = false;
    let mut out = String::new();
    for line in normalized.lines() {
        if collecting {
            if line.starts_with(' ') || line.starts_with('\t') {
                out.push(' ');
                out.push_str(line.trim());
                continue;
            }
            break;
        }
        if line.to_lowercase().starts_with(&target) {
            collecting = true;
            out.push_str(line[target.len()..].trim());
        }
    }
    decode_rfc2047(out.trim())
}

pub async fn imap_test_login(cfg: &MailConfig) -> Result<String, String> {
    let mut imap = connect_imap(cfg).await?;
    let sel = imap.send_command("A2", "SELECT INBOX").await?;
    let sel_str = String::from_utf8_lossy(&sel);
    let _ = imap.send_command("A3", "LOGOUT").await;
    if !sel_str.contains("A2 OK") {
        return Err("INBOX 열기에 실패했습니다.".to_string());
    }
    let re_exists = Regex::new(r"(?i)\*\s+(\d+)\s+EXISTS").unwrap();
    let count = re_exists
        .captures(&sel_str)
        .and_then(|c| c[1].parse::<u64>().ok())
        .unwrap_or(0);
    Ok(format!("메일함 연결 성공 (받은편지함 {count}통)"))
}

pub async fn imap_fetch_recent(
    cfg: &MailConfig,
    limit: usize,
    unseen_only: bool,
    query: Option<&str>,
) -> Result<Vec<MailMessageSummary>, String> {
    let mut imap = connect_imap(cfg).await?;
    let sel = imap.send_command("A2", "SELECT INBOX").await?;
    if !String::from_utf8_lossy(&sel).contains("A2 OK") {
        let _ = imap.send_command("A9", "LOGOUT").await;
        return Err("받은편지함을 열지 못했습니다.".to_string());
    }

    let search_cmd = if unseen_only {
        "UID SEARCH UNSEEN"
    } else {
        "UID SEARCH ALL"
    };
    let search_raw = imap.send_command("A3", search_cmd).await?;
    let search_str = String::from_utf8_lossy(&search_raw);
    let mut uids: Vec<String> = Vec::new();
    for line in search_str.lines() {
        if line.to_uppercase().starts_with("* SEARCH") {
            for tok in line.split_whitespace().skip(2) {
                if tok.chars().all(|c| c.is_ascii_digit()) {
                    uids.push(tok.to_string());
                }
            }
        }
    }
    uids.reverse();
    let q_low = query.map(|q| q.trim().to_lowercase()).filter(|q| !q.is_empty());
    let fetch_cap = if q_low.is_some() { 40 } else { limit.clamp(1, 25) };
    uids.truncate(fetch_cap);

    let mut out = Vec::new();
    let re_seen = Regex::new(r"(?i)\\Seen").unwrap();
    for (idx, uid) in uids.iter().enumerate() {
        let tag = format!("F{}", idx + 1);
        let cmd = format!(
            "UID FETCH {uid} (FLAGS BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])"
        );
        let raw = imap.send_command(&tag, &cmd).await?;
        let text = String::from_utf8_lossy(&raw).to_string();
        let seen = re_seen.is_match(&text);
        let from = parse_header_field(&text, "From");
        let subject = parse_header_field(&text, "Subject");
        let date = parse_header_field(&text, "Date");
        if let Some(ref ql) = q_low {
            if !from.to_lowercase().contains(ql) && !subject.to_lowercase().contains(ql) {
                continue;
            }
        }
        out.push(MailMessageSummary {
            uid: uid.clone(),
            from,
            subject: if subject.is_empty() {
                "(제목 없음)".to_string()
            } else {
                subject
            },
            date,
            seen,
        });
        if out.len() >= limit.clamp(1, 25) {
            break;
        }
    }
    let _ = imap.send_command("A9", "LOGOUT").await;
    Ok(out)
}

pub async fn imap_fetch_body(cfg: &MailConfig, uid: &str) -> Result<MailMessageDetail, String> {
    let uid_clean = uid.trim();
    if uid_clean.is_empty() || !uid_clean.chars().all(|c| c.is_ascii_digit()) {
        return Err("유효한 메일 UID(숫자)가 필요합니다.".to_string());
    }
    let mut imap = connect_imap(cfg).await?;
    let sel = imap.send_command("A2", "SELECT INBOX").await?;
    if !String::from_utf8_lossy(&sel).contains("A2 OK") {
        let _ = imap.send_command("A9", "LOGOUT").await;
        return Err("받은편지함을 열지 못했습니다.".to_string());
    }
    let raw = imap
        .send_command("A3", &format!("UID FETCH {uid_clean} (BODY.PEEK[])"))
        .await?;
    let _ = imap.send_command("A9", "LOGOUT").await;
    let raw_str = String::from_utf8_lossy(&raw).to_string();
    // Strip IMAP envelope line prefix (`* N FETCH (... {len}\r\n`) and trailing `)\r\nA3 OK...`
    let start = raw_str.find("\r\n").map(|i| i + 2).unwrap_or(0);
    let end = raw_str
        .rfind("\r\nA3 ")
        .map(|i| raw_str[..i].rfind(")\r\n").unwrap_or(i))
        .unwrap_or(raw_str.len());
    let mime = if start < end {
        &raw_str[start..end]
    } else {
        raw_str.as_str()
    };
    let normalized = mime.replace("\r\n", "\n");
    let header_block = normalized
        .find("\n\n")
        .map(|i| &normalized[..i])
        .unwrap_or("");
    Ok(MailMessageDetail {
        uid: uid_clean.to_string(),
        from: parse_header_field(header_block, "From"),
        to: parse_header_field(header_block, "To"),
        subject: parse_header_field(header_block, "Subject"),
        date: parse_header_field(header_block, "Date"),
        message_id: parse_header_field(header_block, "Message-ID"),
        body: extract_plain_text_from_mime(mime),
    })
}

async fn smtp_read_reply<S: AsyncRead + Unpin>(stream: &mut S) -> Result<(u16, String), String> {
    let mut buf = Vec::new();
    let mut out = String::new();
    loop {
        buf.clear();
        loop {
            let mut b = [0u8; 1];
            let n = tokio::time::timeout(Duration::from_secs(15), stream.read(&mut b))
                .await
                .map_err(|_| "SMTP 응답 시간이 초과되었습니다.".to_string())?
                .map_err(|e| format!("SMTP 읽기 실패: {e}"))?;
            if n == 0 {
                break;
            }
            buf.push(b[0]);
            if b[0] == b'\n' {
                break;
            }
        }
        if buf.is_empty() {
            return Err("SMTP 서버가 연결을 종료했습니다.".to_string());
        }
        let line = String::from_utf8_lossy(&buf).to_string();
        out.push_str(&line);
        if line.len() >= 4 && line.as_bytes()[3] == b' ' {
            let code = line[..3].parse::<u16>().unwrap_or(0);
            return Ok((code, out));
        }
    }
}

async fn smtp_cmd<S: AsyncRead + AsyncWrite + Unpin>(
    stream: &mut S,
    cmd: &str,
    expect_prefixes: &[u16],
) -> Result<String, String> {
    tokio::time::timeout(
        Duration::from_secs(15),
        stream.write_all(format!("{cmd}\r\n").as_bytes()),
    )
    .await
    .map_err(|_| "SMTP 전송 시간 초과".to_string())?
    .map_err(|e| format!("SMTP 전송 실패: {e}"))?;
    let (code, text) = smtp_read_reply(stream).await?;
    if !expect_prefixes.contains(&code) {
        return Err(format!("SMTP 오류 ({code}): {}", text.trim()));
    }
    Ok(text)
}

async fn smtp_send_session<S: AsyncRead + AsyncWrite + Unpin>(
    stream: &mut S,
    cfg: &MailConfig,
    to: &str,
    subject: &str,
    body: &str,
    in_reply_to: Option<&str>,
) -> Result<(), String> {
    let from_clean = sanitize_protocol_line(&cfg.email)?;
    let to_clean = sanitize_protocol_line(to)?;
    let subj_clean = sanitize_protocol_line(subject)?;

    smtp_cmd(stream, "AUTH LOGIN", &[334]).await?;
    smtp_cmd(stream, &B64.encode(from_clean.as_bytes()), &[334]).await?;
    smtp_cmd(stream, &B64.encode(cfg.password.as_bytes()), &[235]).await?;
    smtp_cmd(stream, &format!("MAIL FROM:<{from_clean}>"), &[250]).await?;
    smtp_cmd(stream, &format!("RCPT TO:<{to_clean}>"), &[250, 251]).await?;
    smtp_cmd(stream, "DATA", &[354]).await?;

    let subj_b64 = format!("=?UTF-8?B?{}?=", B64.encode(subj_clean.as_bytes()));
    let body_b64 = B64.encode(body.as_bytes());
    let mut wrapped = String::new();
    for chunk in body_b64.as_bytes().chunks(76) {
        wrapped.push_str(&String::from_utf8_lossy(chunk));
        wrapped.push_str("\r\n");
    }
    let reply_header = match in_reply_to.and_then(|v| sanitize_protocol_line(v).ok()) {
        Some(mid) if !mid.is_empty() => format!("In-Reply-To: {mid}\r\nReferences: {mid}\r\n"),
        _ => String::new(),
    };
    let payload = format!(
        "From: <{from_clean}>\r\nTo: <{to_clean}>\r\nSubject: {subj_b64}\r\n{reply_header}MIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n{wrapped}.\r\n"
    );
    tokio::time::timeout(Duration::from_secs(20), stream.write_all(payload.as_bytes()))
        .await
        .map_err(|_| "SMTP 본문 전송 시간 초과".to_string())?
        .map_err(|e| format!("SMTP 본문 전송 실패: {e}"))?;
    let (code, txt) = smtp_read_reply(stream).await?;
    if code != 250 {
        return Err(format!("SMTP 발송 거절 ({code}): {}", txt.trim()));
    }
    let _ = smtp_cmd(stream, "QUIT", &[221, 250]).await;
    Ok(())
}

pub async fn smtp_send_mail(
    cfg: &MailConfig,
    to: &str,
    subject: &str,
    body: &str,
    in_reply_to: Option<&str>,
) -> Result<String, String> {
    let host = sanitize_protocol_line(&cfg.smtp_host)?;
    let addr = format!("{host}:{}", cfg.smtp_port);
    let tcp = tokio::time::timeout(Duration::from_secs(15), TcpStream::connect(&addr))
        .await
        .map_err(|_| format!("SMTP 서버 연결 시간 초과: {addr}"))?
        .map_err(|e| format!("SMTP 서버 연결 실패 ({addr}): {e}"))?;
    let cx = native_tls::TlsConnector::new()
        .map_err(|e| format!("TLS 초기화 실패: {e}"))?;
    let cx = tokio_native_tls::TlsConnector::from(cx);

    if cfg.smtp_port == 465 {
        let mut tls = tokio::time::timeout(Duration::from_secs(15), cx.connect(&host, tcp))
            .await
            .map_err(|_| "SMTP TLS 핸드셰이크 시간 초과".to_string())?
            .map_err(|e| format!("SMTP TLS 연결 실패: {e}"))?;
        let (code, greet) = smtp_read_reply(&mut tls).await?;
        if code != 220 {
            return Err(format!("SMTP 인사말 오류 ({code}): {}", greet.trim()));
        }
        smtp_cmd(&mut tls, "EHLO pokat.local", &[250]).await?;
        smtp_send_session(&mut tls, cfg, to, subject, body, in_reply_to).await?;
    } else {
        let mut plain = tcp;
        let (code, greet) = smtp_read_reply(&mut plain).await?;
        if code != 220 {
            return Err(format!("SMTP 인사말 오류 ({code}): {}", greet.trim()));
        }
        smtp_cmd(&mut plain, "EHLO pokat.local", &[250]).await?;
        smtp_cmd(&mut plain, "STARTTLS", &[220]).await?;
        let mut tls = tokio::time::timeout(Duration::from_secs(15), cx.connect(&host, plain))
            .await
            .map_err(|_| "SMTP STARTTLS 핸드셰이크 시간 초과".to_string())?
            .map_err(|e| format!("SMTP STARTTLS 실패: {e}"))?;
        smtp_cmd(&mut tls, "EHLO pokat.local", &[250]).await?;
        smtp_send_session(&mut tls, cfg, to, subject, body, in_reply_to).await?;
    }
    Ok(format!("{} 주소로 메일을 발송했습니다.", to.trim()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preset_defaults_cover_major_providers() {
        assert_eq!(mail_preset_defaults("gmail"), ("imap.gmail.com", 993, "smtp.gmail.com", 465));
        assert_eq!(mail_preset_defaults("naver"), ("imap.naver.com", 993, "smtp.naver.com", 465));
        assert_eq!(mail_preset_defaults("kakao"), ("imap.daum.net", 993, "smtp.daum.net", 465));
        assert_eq!(mail_preset_defaults("outlook").3, 587);
    }

    #[test]
    fn rejects_crlf_injection_in_protocol_lines() {
        assert!(sanitize_protocol_line("a@b.com\r\nBcc: evil@x.com").is_err());
        assert!(imap_quote("user\nname").is_err());
        assert_eq!(imap_quote(r#"a"b\c"#).unwrap(), r#""a\"b\\c""#);
    }

    #[test]
    fn decodes_rfc2047_base64_and_qp() {
        let subj_b = format!("=?UTF-8?B?{}?=", B64.encode("영수증 확인 요청".as_bytes()));
        assert_eq!(decode_rfc2047(&subj_b), "영수증 확인 요청");
        let subj_q = "=?UTF-8?Q?Hello_=EC=95=88=EB=85=95?=";
        assert_eq!(decode_rfc2047(subj_q), "Hello 안녕");
    }

    #[test]
    fn extracts_plain_text_from_multipart_mime() {
        let mime = "Content-Type: multipart/alternative; boundary=\"BND123\"\r\n\r\n--BND123\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n=EC=95=88=EB=85=95=ED=95=98=EC=84=B8=EC=9A=94 Pokat\r\n--BND123\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n<p>HTML</p>\r\n--BND123--\r\n";
        assert_eq!(extract_plain_text_from_mime(mime), "안녕하세요 Pokat");
    }

    #[test]
    fn extracts_and_strips_html_only_mime() {
        let mime = "Content-Type: text/html; charset=UTF-8\r\n\r\n<div><style>x{}</style><p>결제&nbsp;완료</p></div>";
        assert_eq!(extract_plain_text_from_mime(mime), "결제 완료");
    }

    #[test]
    fn filters_noreply_and_ads_while_respecting_vip() {
        assert!(is_automated_noreply_mail("no-reply@shop.com", "주문 완료", &[]));
        assert!(is_automated_noreply_mail("boss@co.com", "(광고) 세일 안내", &[]));
        assert!(!is_automated_noreply_mail("boss@co.com", "내일 미팅 안내", &[]));
        assert!(!is_automated_noreply_mail(
            "no-reply@important.com",
            "보안 알림",
            &["important.com".to_string()]
        ));
    }
}
