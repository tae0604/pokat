use regex::Regex;
use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebSearchResult {
    pub title: String,
    pub url: String,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebFetchResult {
    pub url: String,
    pub title: String,
    pub content: String,
    pub truncated: bool,
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16);
            let lo = (bytes[i + 2] as char).to_digit(16);
            if let (Some(h), Some(l)) = (hi, lo) {
                out.push(((h << 4) | l) as u8);
                i += 3;
                continue;
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

pub fn decode_html_entities(input: &str) -> String {
    let mut s = input
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&nbsp;", " ");

    if s.contains("&#") {
        let dec_re = Regex::new(r"&#(\d+);").unwrap();
        s = dec_re
            .replace_all(&s, |caps: &regex::Captures| {
                caps[1]
                    .parse::<u32>()
                    .ok()
                    .and_then(char::from_u32)
                    .map(|c| c.to_string())
                    .unwrap_or_else(|| caps[0].to_string())
            })
            .to_string();

        let hex_re = Regex::new(r"&#[xX]([0-9a-fA-F]+);").unwrap();
        s = hex_re
            .replace_all(&s, |caps: &regex::Captures| {
                u32::from_str_radix(&caps[1], 16)
                    .ok()
                    .and_then(char::from_u32)
                    .map(|c| c.to_string())
                    .unwrap_or_else(|| caps[0].to_string())
            })
            .to_string();
    }
    s
}

pub fn extract_ddg_target_url(href: &str) -> String {
    let decoded = decode_html_entities(href.trim());
    if let Some(pos) = decoded.find("uddg=") {
        let rest = &decoded[pos + 5..];
        let val = rest.split('&').next().unwrap_or(rest);
        let target = percent_decode(val);
        if target.starts_with("http://") || target.starts_with("https://") {
            return target;
        }
    }
    if decoded.starts_with("//") {
        format!("https:{decoded}")
    } else {
        decoded
    }
}

pub fn strip_html_to_text(html: &str) -> (String, String) {
    let title_re = Regex::new(r"(?is)<title[^>]*>(.*?)</title>").unwrap();
    let title = title_re
        .captures(html)
        .map(|c| {
            let tag_re = Regex::new(r"<[^>]+>").unwrap();
            let raw = tag_re.replace_all(&c[1], "");
            decode_html_entities(&raw).split_whitespace().collect::<Vec<_>>().join(" ")
        })
        .unwrap_or_default();

    let drop_re = Regex::new(r"(?is)<(script|style|noscript|svg)[^>]*>.*?</(script|style|noscript|svg)>").unwrap();
    let cleaned = drop_re.replace_all(html, " ");
    let block_re = Regex::new(r"(?i)</?(p|div|br|li|h[1-6]|tr|section|article|header|footer)[^>]*>").unwrap();
    let spaced = block_re.replace_all(&cleaned, "\n");
    let tag_re = Regex::new(r"<[^>]+>").unwrap();
    let no_tags = tag_re.replace_all(&spaced, "");
    let decoded = decode_html_entities(&no_tags);

    let mut lines = Vec::new();
    for line in decoded.lines() {
        let compact = line.split_whitespace().collect::<Vec<_>>().join(" ");
        if !compact.is_empty() {
            lines.push(compact);
        }
    }
    (title, lines.join("\n"))
}

fn parse_ddg_html(body: &str, max_results: usize) -> Vec<WebSearchResult> {
    let link_re = Regex::new(r#"(?is)<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>(.*?)</a>"#).unwrap();
    let snip_re = Regex::new(r#"(?is)<(?:a|div|span)[^>]*class="[^"]*result__snippet[^"]*"[^>]*>(.*?)</(?:a|div|span)>"#).unwrap();
    let tag_re = Regex::new(r"<[^>]+>").unwrap();

    let snippets: Vec<String> = snip_re
        .captures_iter(body)
        .map(|c| {
            let raw = tag_re.replace_all(&c[1], "");
            decode_html_entities(&raw).split_whitespace().collect::<Vec<_>>().join(" ")
        })
        .collect();

    let mut results = Vec::new();
    for (idx, cap) in link_re.captures_iter(body).enumerate() {
        if results.len() >= max_results {
            break;
        }
        let url = extract_ddg_target_url(&cap[1]);
        if !url.starts_with("http://") && !url.starts_with("https://") {
            continue;
        }
        if url.contains("duckduckgo.com/y.js") {
            continue;
        }
        let raw_title = tag_re.replace_all(&cap[2], "");
        let title = decode_html_entities(&raw_title)
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        if title.is_empty() {
            continue;
        }
        let snippet = snippets.get(idx).cloned().unwrap_or_default();
        results.push(WebSearchResult { title, url, snippet });
    }
    results
}

fn parse_ddg_lite(body: &str, max_results: usize) -> Vec<WebSearchResult> {
    let link_re = Regex::new(r#"(?is)<a[^>]*href="([^"]+)"[^>]*class='result-link'[^>]*>(.*?)</a>|<a[^>]*class="result-link"[^>]*href="([^"]+)"[^>]*>(.*?)</a>"#).unwrap();
    let tag_re = Regex::new(r"<[^>]+>").unwrap();
    let mut results = Vec::new();
    for cap in link_re.captures_iter(body) {
        if results.len() >= max_results {
            break;
        }
        let href = cap.get(1).or_else(|| cap.get(3)).map(|m| m.as_str()).unwrap_or("");
        let t_raw = cap.get(2).or_else(|| cap.get(4)).map(|m| m.as_str()).unwrap_or("");
        let url = extract_ddg_target_url(href);
        let title = decode_html_entities(&tag_re.replace_all(t_raw, ""))
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        if (url.starts_with("http://") || url.starts_with("https://")) && !title.is_empty() {
            results.push(WebSearchResult {
                title,
                url,
                snippet: String::new(),
            });
        }
    }
    results
}

fn build_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| format!("HTTP 클라이언트 오류: {e}"))
}

pub async fn web_search(query: &str, max_results: usize) -> Result<Vec<WebSearchResult>, String> {
    let q = query.trim();
    if q.is_empty() {
        return Err("검색어가 비어 있습니다.".to_string());
    }
    let limit = max_results.clamp(1, 10);
    let client = build_client()?;

    if let Ok(res) = client
        .post("https://html.duckduckgo.com/html/")
        .form(&[("q", q), ("kl", "kr-kr")])
        .send()
        .await
    {
        if res.status().is_success() {
            if let Ok(html) = res.text().await {
                let parsed = parse_ddg_html(&html, limit);
                if !parsed.is_empty() {
                    return Ok(parsed);
                }
            }
        }
    }

    let res2 = client
        .post("https://lite.duckduckgo.com/lite/")
        .form(&[("q", q), ("kl", "kr-kr")])
        .send()
        .await
        .map_err(|e| format!("웹 검색 실패: {e}"))?;
    let body2 = res2.text().await.map_err(|e| format!("웹 검색 응답 오류: {e}"))?;
    Ok(parse_ddg_lite(&body2, limit))
}

fn is_blocked_ssrf_host(url: &str) -> bool {
    let lower = url.to_lowercase();
    let without_scheme = lower
        .strip_prefix("https://")
        .or_else(|| lower.strip_prefix("http://"))
        .unwrap_or(&lower);
    let host_port = without_scheme.split('/').next().unwrap_or("");
    let host = if host_port.starts_with('[') {
        host_port.split(']').next().unwrap_or("").trim_start_matches('[')
    } else {
        host_port.split(':').next().unwrap_or("")
    };
    host == "localhost"
        || host == "127.0.0.1"
        || host == "::1"
        || host == "0.0.0.0"
        || host.starts_with("169.254.")
        || host.ends_with(".localhost")
}

pub async fn web_fetch(url: &str, max_chars: usize) -> Result<WebFetchResult, String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return Err("http:// 또는 https:// 주소만 읽을 수 있습니다.".to_string());
    }
    if is_blocked_ssrf_host(trimmed) {
        return Err("보안상 로컬/내부 주소는 web_fetch로 접근할 수 없습니다.".to_string());
    }
    let limit = max_chars.clamp(500, 12_000);
    let client = build_client()?;
    let res = client
        .get(trimmed)
        .send()
        .await
        .map_err(|e| format!("웹 페이지 요청 실패: {e}"))?;
    let status = res.status();
    if !status.is_success() {
        return Err(format!("웹 페이지 응답 오류 ({status})"));
    }
    let ctype = res
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();
    let raw = res.text().await.map_err(|e| format!("본문 읽기 실패: {e}"))?;

    let (title, full_text) = if ctype.contains("text/plain") || ctype.contains("application/json") {
        (String::new(), raw)
    } else {
        strip_html_to_text(&raw)
    };

    let char_count = full_text.chars().count();
    let truncated = char_count > limit;
    let content: String = if truncated {
        let mut s: String = full_text.chars().take(limit).collect();
        s.push_str("\n... [본문 일부 생략됨]");
        s
    } else {
        full_text
    };

    Ok(WebFetchResult {
        url: trimmed.to_string(),
        title,
        content,
        truncated,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_ddg_redirect_and_entities() {
        let raw = "//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fsearch%3Fq%3Dpokat%26a%3D1&amp;rut=abc";
        assert_eq!(
            extract_ddg_target_url(raw),
            "https://example.com/search?q=pokat&a=1"
        );
        assert_eq!(decode_html_entities("A &amp; B &#39;C&#39; &quot;D&quot;"), "A & B 'C' \"D\"");
    }

    #[test]
    fn strips_html_scripts_and_tags() {
        let html = "<html><head><title>테스트 &amp; 제목</title><script>var x=1;</script></head><body><style>.a{}</style><h1>안녕</h1><p>세상</p></body></html>";
        let (title, text) = strip_html_to_text(html);
        assert_eq!(title, "테스트 & 제목");
        assert!(!text.contains("var x=1"));
        assert!(!text.contains(".a{}"));
        assert!(text.contains("안녕"));
        assert!(text.contains("세상"));
    }
}
