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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YouTubeVideoResult {
    pub video_id: String,
    pub title: String,
    pub channel: String,
    pub duration: String,
    pub url: String,
}

pub fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for &b in input.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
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

fn strip_cdata_and_tags(raw: &str, tag_re: &Regex) -> String {
    let trimmed = raw.trim();
    let inner = trimmed
        .strip_prefix("<![CDATA[")
        .and_then(|s| s.strip_suffix("]]>"))
        .unwrap_or(trimmed);
    let no_tags = tag_re.replace_all(inner, "");
    decode_html_entities(&no_tags)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn slice_after_utf8(src: &str, start: usize, max_bytes: usize) -> &str {
    if start >= src.len() {
        return "";
    }
    let mut s = start;
    while s < src.len() && !src.is_char_boundary(s) {
        s += 1;
    }
    let mut e = (s + max_bytes).min(src.len());
    while e > s && !src.is_char_boundary(e) {
        e -= 1;
    }
    &src[s..e]
}

fn clean_html_text(raw: &str, tag_re: &Regex) -> String {
    strip_cdata_and_tags(raw, tag_re)
}

#[cfg(test)]
pub fn parse_bing_rss(xml: &str, max_results: usize) -> Vec<WebSearchResult> {
    let item_re = Regex::new(r"(?is)<item[^>]*>(.*?)</item>").unwrap();
    let title_re = Regex::new(r"(?is)<title[^>]*>(.*?)</title>").unwrap();
    let link_re = Regex::new(r"(?is)<link[^>]*>(.*?)</link>").unwrap();
    let desc_re = Regex::new(r"(?is)<description[^>]*>(.*?)</description>").unwrap();
    let tag_re = Regex::new(r"<[^>]+>").unwrap();

    let mut results = Vec::new();
    for cap in item_re.captures_iter(xml) {
        if results.len() >= max_results {
            break;
        }
        let block = &cap[1];
        let url = link_re
            .captures(block)
            .map(|c| strip_cdata_and_tags(&c[1], &tag_re))
            .unwrap_or_default();
        if !url.starts_with("http://") && !url.starts_with("https://") {
            continue;
        }
        let title = title_re
            .captures(block)
            .map(|c| strip_cdata_and_tags(&c[1], &tag_re))
            .unwrap_or_default();
        if title.is_empty() {
            continue;
        }
        let snippet = desc_re
            .captures(block)
            .map(|c| strip_cdata_and_tags(&c[1], &tag_re))
            .unwrap_or_default();
        results.push(WebSearchResult { title, url, snippet });
    }
    results
}

fn parse_ddg_html(body: &str, max_results: usize) -> Vec<WebSearchResult> {
    let block_re = Regex::new(r#"(?is)<div[^>]*class="[^"]*result__body[^"]*"[^>]*>(.*?)</div>\s*</div>"#).unwrap();
    let link_re = Regex::new(r#"(?is)<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>(.*?)</a>"#).unwrap();
    let snip_re = Regex::new(r#"(?is)<(?:a|div|span)[^>]*class="[^"]*result__snippet[^"]*"[^>]*>(.*?)</(?:a|div|span)>"#).unwrap();
    let tag_re = Regex::new(r"<[^>]+>").unwrap();

    let mut results = Vec::new();
    for block_cap in block_re.captures_iter(body) {
        if results.len() >= max_results {
            break;
        }
        let block = &block_cap[1];
        let Some(cap) = link_re.captures(block) else {
            continue;
        };
        let url = extract_ddg_target_url(&cap[1]);
        if !url.starts_with("http://") && !url.starts_with("https://") {
            continue;
        }
        if url.contains("duckduckgo.com/y.js") {
            continue;
        }
        let title = strip_cdata_and_tags(&cap[2], &tag_re);
        if title.is_empty() {
            continue;
        }
        let snippet = snip_re
            .captures(block)
            .map(|c| strip_cdata_and_tags(&c[1], &tag_re))
            .unwrap_or_default();
        results.push(WebSearchResult { title, url, snippet });
    }

    if !results.is_empty() {
        return results;
    }

    // Fallback when DDG markup omits result__body wrapper
    for cap in link_re.captures_iter(body) {
        if results.len() >= max_results {
            break;
        }
        let url = extract_ddg_target_url(&cap[1]);
        if (!url.starts_with("http://") && !url.starts_with("https://"))
            || url.contains("duckduckgo.com/y.js")
        {
            continue;
        }
        let title = strip_cdata_and_tags(&cap[2], &tag_re);
        if title.is_empty() {
            continue;
        }
        results.push(WebSearchResult {
            title,
            url,
            snippet: String::new(),
        });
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
        .timeout(Duration::from_secs(8))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| format!("HTTP 클라이언트 오류: {e}"))
}

pub fn parse_naver_instant(html: &str) -> Vec<WebSearchResult> {
    let mut results = Vec::new();
    let tag_re = Regex::new(r"<[^>]+>").unwrap();
    let md_link_re = Regex::new(r"\[([^\]]+)\]\([^\)]+\)").unwrap();

    // 1. Naver AI Briefing instant answer summary
    if let Ok(aib_re) = Regex::new(
        r#"(?s)"templateId":"aibAnswer".*?"summary":\{"markdown":"((?:\\.|[^"\\])+)""#,
    ) {
        if let Some(cap) = aib_re.captures(html) {
            let escaped = format!("\"{}\"", &cap[1]);
            if let Ok(decoded) = serde_json::from_str::<String>(&escaped) {
                let no_tags = tag_re.replace_all(&decoded, "");
                let no_links = md_link_re.replace_all(&no_tags, "$1");
                let cleaned = decode_html_entities(&no_links)
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ");
                if !cleaned.is_empty() {
                    let snippet: String = cleaned.chars().take(420).collect();
                    results.push(WebSearchResult {
                        title: "네이버 요약".to_string(),
                        url: "https://search.naver.com".to_string(),
                        snippet,
                    });
                }
            }
        }
    }

    // 2. Naver live weather summary card
    if let Ok(weather_re) = Regex::new(
        r#"(?is)<div[^>]*class="temperature_text"[^>]*>(.*?)</div>.*?<p[^>]*class="summary"[^>]*>(.*?)</p>"#,
    ) {
        if let Some(cap) = weather_re.captures(html) {
            let temp = clean_html_text(&cap[1], &tag_re);
            let sum = clean_html_text(&cap[2], &tag_re);
            let snippet = format!("{temp} {sum}").trim().to_string();
            if !snippet.is_empty() {
                results.push(WebSearchResult {
                    title: "네이버 실시간 날씨".to_string(),
                    url: "https://search.naver.com".to_string(),
                    snippet,
                });
            }
        }
    }

    results
}

pub fn parse_naver_web_links(html: &str, max_results: usize) -> Vec<WebSearchResult> {
    let patterns = [
        r#"(?is)<a[^>]*href="(https?://[^"]+)"[^>]*class="[^"]*(?:link_tit|title_link|news_tit|total_tit)[^"]*"[^>]*>(.*?)</a>"#,
        r#"(?is)<a[^>]*class="[^"]*(?:link_tit|title_link|news_tit|total_tit)[^"]*"[^>]*href="(https?://[^"]+)"[^>]*>(.*?)</a>"#,
    ];
    let desc_re = Regex::new(
        r#"(?is)<(?:div|a|span|p)[^>]*class="[^"]*(?:dsc_txt|api_txt_lines|total_dsc|dsc_wrap|dsc)[^"]*"[^>]*>(.*?)</(?:div|a|span|p)>"#,
    )
    .unwrap();
    let tag_re = Regex::new(r"<[^>]+>").unwrap();

    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for pat in patterns {
        let re = Regex::new(pat).unwrap();
        for cap in re.captures_iter(html) {
            if out.len() >= max_results {
                return out;
            }
            let url = decode_html_entities(&cap[1]);
            if url.contains("adcr.naver.com") || url.contains("search.naver.com") || seen.contains(&url) {
                continue;
            }
            let title = clean_html_text(&cap[2], &tag_re);
            if title.chars().count() < 3 {
                continue;
            }
            let after = cap
                .get(0)
                .map(|m| slice_after_utf8(html, m.end(), 1200))
                .unwrap_or("");
            let snippet: String = desc_re
                .captures(after)
                .map(|c| clean_html_text(&c[1], &tag_re))
                .unwrap_or_default()
                .chars()
                .take(240)
                .collect();
            seen.insert(url.clone());
            out.push(WebSearchResult { title, url, snippet });
        }
    }
    out
}

pub fn parse_daum_knowledge_card(html: &str) -> Option<WebSearchResult> {
    let card_re = Regex::new(r"(?is)<c-list-grid-desc[^>]*>(.*?)</c-list-grid-desc>").unwrap();
    let pair_re = Regex::new(r"(?is)<dt[^>]*>(.*?)</dt>\s*<dd[^>]*>(.*?)</dd>").unwrap();
    let tag_re = Regex::new(r"<[^>]+>").unwrap();

    let block = card_re.captures(html)?;
    let mut pairs = Vec::new();
    for cap in pair_re.captures_iter(&block[1]) {
        if pairs.len() >= 6 {
            break;
        }
        let k = clean_html_text(&cap[1], &tag_re);
        let v = clean_html_text(&cap[2], &tag_re);
        if !k.is_empty() && !v.is_empty() {
            pairs.push(format!("{k}: {v}"));
        }
    }
    if pairs.is_empty() {
        return None;
    }
    Some(WebSearchResult {
        title: "다음 요약 정보".to_string(),
        url: "https://search.daum.net".to_string(),
        snippet: pairs.join(", "),
    })
}

pub fn parse_daum_results(html: &str, max_results: usize) -> Vec<WebSearchResult> {
    let title_re =
        Regex::new(r#"(?is)<c-title[^>]*data-href="(https?://[^"]+)"[^>]*>(.*?)</c-title>"#)
            .unwrap();
    let desc_re =
        Regex::new(r"(?is)<c-contents-desc[^>]*>(.*?)</c-contents-desc>").unwrap();
    let fallback_re = Regex::new(
        r#"(?is)<a[^>]*href="(https?://[^"]+)"[^>]*class="[^"]*(?:tit_main|f_link_b|link_txt)[^"]*"[^>]*>(.*?)</a>"#,
    )
    .unwrap();
    let fallback_desc_re = Regex::new(r#"(?is)<p[^>]*class="[^"]*desc[^"]*"[^>]*>(.*?)</p>"#).unwrap();
    let tag_re = Regex::new(r"<[^>]+>").unwrap();

    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();

    for cap in title_re.captures_iter(html) {
        if out.len() >= max_results {
            return out;
        }
        let url = decode_html_entities(&cap[1]);
        if url.contains("ad.daum") || url.contains("search.daum.net") || seen.contains(&url) {
            continue;
        }
        let title = clean_html_text(&cap[2], &tag_re);
        if title.is_empty() {
            continue;
        }
        let after = cap
            .get(0)
            .map(|m| slice_after_utf8(html, m.end(), 1600))
            .unwrap_or("");
        let snippet: String = desc_re
            .captures(after)
            .map(|c| clean_html_text(&c[1], &tag_re))
            .unwrap_or_default()
            .chars()
            .take(240)
            .collect();
        seen.insert(url.clone());
        out.push(WebSearchResult { title, url, snippet });
    }

    if out.len() < max_results {
        for cap in fallback_re.captures_iter(html) {
            if out.len() >= max_results {
                break;
            }
            let url = decode_html_entities(&cap[1]);
            if url.contains("daum.net") || seen.contains(&url) {
                continue;
            }
            let title = clean_html_text(&cap[2], &tag_re);
            if title.chars().count() < 3 {
                continue;
            }
            let after = cap
                .get(0)
                .map(|m| slice_after_utf8(html, m.end(), 1000))
                .unwrap_or("");
            let snippet: String = fallback_desc_re
                .captures(after)
                .map(|c| clean_html_text(&c[1], &tag_re))
                .unwrap_or_default()
                .chars()
                .take(240)
                .collect();
            seen.insert(url.clone());
            out.push(WebSearchResult { title, url, snippet });
        }
    }

    out
}

pub fn parse_google_news_rss(xml: &str, max_results: usize) -> Vec<WebSearchResult> {
    let item_re = Regex::new(r"(?is)<item[^>]*>(.*?)</item>").unwrap();
    let title_re = Regex::new(r"(?is)<title[^>]*>(.*?)</title>").unwrap();
    let link_re = Regex::new(r"(?is)<link[^>]*>(.*?)</link>").unwrap();
    let pub_re = Regex::new(r"(?is)<pubDate[^>]*>(.*?)</pubDate>").unwrap();
    let tag_re = Regex::new(r"<[^>]+>").unwrap();

    let mut out = Vec::new();
    for cap in item_re.captures_iter(xml) {
        if out.len() >= max_results {
            break;
        }
        let block = &cap[1];
        let url = link_re
            .captures(block)
            .map(|c| clean_html_text(&c[1], &tag_re))
            .unwrap_or_default();
        if !url.starts_with("http://") && !url.starts_with("https://") {
            continue;
        }
        let title = title_re
            .captures(block)
            .map(|c| clean_html_text(&c[1], &tag_re))
            .unwrap_or_default();
        if title.is_empty() {
            continue;
        }
        let snippet = pub_re
            .captures(block)
            .map(|c| clean_html_text(&c[1], &tag_re))
            .unwrap_or_default();
        out.push(WebSearchResult { title, url, snippet });
    }
    out
}

fn extract_json_object(src: &str, start_brace: usize) -> Option<&str> {
    let bytes = src.as_bytes();
    if bytes.get(start_brace) != Some(&b'{') {
        return None;
    }
    let mut depth = 0usize;
    let mut in_string = false;
    let mut escaped = false;
    for (offset, &b) in bytes[start_brace..].iter().enumerate() {
        if in_string {
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_string = false;
            }
            continue;
        }
        match b {
            b'"' => in_string = true,
            b'{' => depth += 1,
            b'}' => {
                depth = depth.saturating_sub(1);
                if depth == 0 {
                    return Some(&src[start_brace..start_brace + offset + 1]);
                }
            }
            _ => {}
        }
    }
    None
}

fn collect_youtube_videos(
    val: &serde_json::Value,
    seen: &mut std::collections::HashSet<String>,
    out: &mut Vec<YouTubeVideoResult>,
    max_results: usize,
) {
    if out.len() >= max_results {
        return;
    }
    match val {
        serde_json::Value::Object(map) => {
            if let Some(vr) = map.get("videoRenderer") {
                let video_id = vr["videoId"].as_str().unwrap_or("").trim().to_string();
                if !video_id.is_empty() && !seen.contains(&video_id) {
                    let title: String = vr["title"]["runs"]
                        .as_array()
                        .map(|arr| {
                            arr.iter()
                                .filter_map(|r| r["text"].as_str())
                                .collect::<Vec<_>>()
                                .join("")
                        })
                        .or_else(|| vr["title"]["simpleText"].as_str().map(String::from))
                        .unwrap_or_default()
                        .trim()
                        .to_string();
                    if !title.is_empty() {
                        let channel: String = vr["ownerText"]["runs"]
                            .as_array()
                            .or_else(|| vr["longBylineText"]["runs"].as_array())
                            .map(|arr| {
                                arr.iter()
                                    .filter_map(|r| r["text"].as_str())
                                    .collect::<Vec<_>>()
                                    .join("")
                            })
                            .unwrap_or_default()
                            .trim()
                            .to_string();
                        let duration = vr["lengthText"]["simpleText"]
                            .as_str()
                            .unwrap_or("")
                            .trim()
                            .to_string();
                        seen.insert(video_id.clone());
                        out.push(YouTubeVideoResult {
                            url: format!("https://www.youtube.com/watch?v={video_id}"),
                            video_id,
                            title,
                            channel,
                            duration,
                        });
                        if out.len() >= max_results {
                            return;
                        }
                    }
                }
            }
            for (k, v) in map {
                if k == "adSlotRenderer" || k == "promotedSparklesWebRenderer" || k == "searchPyvRenderer" {
                    continue;
                }
                collect_youtube_videos(v, seen, out, max_results);
                if out.len() >= max_results {
                    return;
                }
            }
        }
        serde_json::Value::Array(arr) => {
            for item in arr {
                collect_youtube_videos(item, seen, out, max_results);
                if out.len() >= max_results {
                    return;
                }
            }
        }
        _ => {}
    }
}

pub fn parse_youtube_initial_data(html: &str, max_results: usize) -> Vec<YouTubeVideoResult> {
    let markers = ["var ytInitialData = ", "window[\"ytInitialData\"] = "];
    let mut json_slice: Option<&str> = None;
    for marker in markers {
        if let Some(pos) = html.find(marker) {
            let after = pos + marker.len();
            if let Some(rel_brace) = html[after..].find('{') {
                let start = after + rel_brace;
                if let Some(s) = extract_json_object(html, start) {
                    json_slice = Some(s);
                    break;
                }
            }
        }
    }
    let Some(raw_json) = json_slice else {
        return vec![];
    };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(raw_json) else {
        return vec![];
    };
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    collect_youtube_videos(&val, &mut seen, &mut out, max_results.max(1));
    out
}

fn has_ascii_word(haystack: &str, word: &str) -> bool {
    let pattern = format!(r"(?i)\b{}\b", regex::escape(word));
    Regex::new(&pattern).map(|re| re.is_match(haystack)).unwrap_or(false)
}

pub fn pick_best_youtube_video<'a>(
    query: &str,
    videos: &'a [YouTubeVideoResult],
) -> Option<&'a YouTubeVideoResult> {
    if videos.is_empty() {
        return None;
    }
    let q_lower = query.to_lowercase();
    let wants_mv = ["뮤비", "mv", "m/v", "뮤직비디오", "노래", "곡"]
        .iter()
        .any(|kw| q_lower.contains(kw));
    let wants_shorts = q_lower.contains("쇼츠") || q_lower.contains("shorts");
    let tokens: Vec<&str> = q_lower
        .split_whitespace()
        .filter(|t| t.chars().count() >= 2)
        .collect();

    videos
        .iter()
        .enumerate()
        .max_by(|(idx_a, a), (idx_b, b)| {
            let score = |v: &YouTubeVideoResult| -> i32 {
                let t = v.title.to_lowercase();
                let ch = v.channel.to_lowercase();
                let mut s = 0i32;
                for tok in &tokens {
                    if t.contains(tok) {
                        s += 2;
                    } else if ch.contains(tok) {
                        s += 1;
                    }
                }
                if wants_mv
                    && (t.contains("m/v")
                        || has_ascii_word(&t, "mv")
                        || t.contains("official")
                        || t.contains("뮤비")
                        || t.contains("공식"))
                {
                    s += 4;
                }
                if !wants_shorts && (t.contains("#shorts") || has_ascii_word(&t, "shorts")) {
                    s -= 3;
                }
                s
            };
            score(a).cmp(&score(b)).then_with(|| idx_b.cmp(idx_a))
        })
        .map(|(_, v)| v)
}

pub async fn youtube_search(query: &str, max_results: usize) -> Result<Vec<YouTubeVideoResult>, String> {
    let q = query.trim();
    if q.is_empty() {
        return Err("유튜브 검색어가 비어 있습니다.".to_string());
    }
    let limit = max_results.clamp(1, 15);
    let url = format!("https://www.youtube.com/results?search_query={}", percent_encode(q));
    let client = build_client()?;
    let res = client
        .get(&url)
        .header("Accept-Language", "ko-KR,ko;q=0.9,en-US;q=0.8")
        .send()
        .await
        .map_err(|e| format!("유튜브 검색 요청 실패: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("유튜브 검색 응답 오류 ({})", res.status()));
    }
    let html = res
        .text()
        .await
        .map_err(|e| format!("유튜브 응답 읽기 실패: {e}"))?;
    Ok(parse_youtube_initial_data(&html, limit))
}

pub fn build_browser_search_url(query: &str, site: &str) -> Result<String, String> {
    let q = query.trim();
    if q.is_empty() {
        return Err("검색어가 비어 있습니다.".to_string());
    }
    let enc = percent_encode(q);
    let url = match site.trim().to_lowercase().as_str() {
        "naver" | "네이버" => format!("https://search.naver.com/search.naver?query={enc}"),
        "youtube" | "유튜브" => format!("https://www.youtube.com/results?search_query={enc}"),
        "youtube_music" | "ytmusic" | "유튜브 뮤직" | "유튜브뮤직" => {
            format!("https://music.youtube.com/search?q={enc}")
        }
        "namuwiki" | "나무위키" => format!("https://namu.wiki/Search?q={enc}"),
        "github" => format!("https://github.com/search?q={enc}"),
        _ => format!("https://www.google.com/search?q={enc}"),
    };
    Ok(url)
}

pub async fn web_search(query: &str, max_results: usize) -> Result<Vec<WebSearchResult>, String> {
    let q = query.trim();
    if q.is_empty() {
        return Err("검색어가 비어 있습니다.".to_string());
    }
    let limit = max_results.clamp(1, 10);
    let enc = percent_encode(q);
    let client = build_client()?;

    let naver_url = format!("https://search.naver.com/search.naver?where=nexearch&query={enc}");
    let daum_url = format!("https://search.daum.net/search?w=tot&q={enc}");
    let gnews_url = format!(
        "https://news.google.com/rss/search?q={enc}&hl=ko&gl=KR&ceid=KR:ko"
    );

    let fetch_text = |url: String| {
        let c = client.clone();
        async move {
            let res = c
                .get(&url)
                .header("Accept-Language", "ko-KR,ko;q=0.9,en-US;q=0.8")
                .send()
                .await
                .ok()?;
            if !res.status().is_success() {
                return None;
            }
            res.text().await.ok()
        }
    };

    // Fetch Naver, Daum, and Google News RSS in parallel (no Bing spam)
    let (naver_html, daum_html, gnews_xml) = tokio::join!(
        fetch_text(naver_url),
        fetch_text(daum_url),
        fetch_text(gnews_url)
    );

    let mut merged: Vec<WebSearchResult> = Vec::new();
    let mut seen_keys = std::collections::HashSet::new();
    let mut push_unique = |item: WebSearchResult| {
        if merged.len() >= limit {
            return;
        }
        let is_instant = item.url == "https://search.naver.com" || item.url == "https://search.daum.net";
        let key = if is_instant {
            format!("{}::{}", item.url, item.title)
        } else {
            item.url.clone()
        };
        if seen_keys.insert(key) {
            merged.push(item);
        }
    };

    if let Some(ref nh) = naver_html {
        for item in parse_naver_instant(nh) {
            push_unique(item);
        }
    }
    if let Some(ref dh) = daum_html {
        if let Some(card) = parse_daum_knowledge_card(dh) {
            push_unique(card);
        }
        for item in parse_daum_results(dh, limit) {
            push_unique(item);
        }
    }
    if let Some(ref nh) = naver_html {
        for item in parse_naver_web_links(nh, limit) {
            push_unique(item);
        }
    }
    if let Some(ref gx) = gnews_xml {
        for item in parse_google_news_rss(gx, limit) {
            push_unique(item);
        }
    }

    if !merged.is_empty() {
        return Ok(merged);
    }

    // Fallback 1: DuckDuckGo HTML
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

    // Fallback 2: DuckDuckGo Lite
    let res2 = client
        .post("https://lite.duckduckgo.com/lite/")
        .form(&[("q", q), ("kl", "kr-kr")])
        .send()
        .await
        .map_err(|e| format!("웹 검색 실패: {e}"))?;
    let body2 = res2.text().await.map_err(|e| format!("웹 검색 응답 오류: {e}"))?;
    Ok(parse_ddg_lite(&body2, limit))
}

fn is_private_ipv4(host: &str) -> bool {
    let parts: Vec<&str> = host.split('.').collect();
    if parts.len() != 4 {
        return false;
    }
    let Ok(a) = parts[0].parse::<u8>() else {
        return false;
    };
    let Ok(b) = parts[1].parse::<u8>() else {
        return false;
    };
    if parts[2].parse::<u8>().is_err() || parts[3].parse::<u8>().is_err() {
        return false;
    }
    a == 10 || (a == 192 && b == 168) || (a == 172 && (16..=31).contains(&b))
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
        || is_private_ipv4(host)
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

    #[test]
    fn parses_bing_rss_items() {
        let xml = r#"<rss><channel>
            <item><title><![CDATA[테스트 &amp; 뉴스]]></title><link>https://example.com/1</link><description>요약 내용</description></item>
            <item><title>두번째</title><link>https://example.com/2</link><description><![CDATA[<b>설명</b>]]></description></item>
            <item><title>잘못된 링크</title><link>javascript:alert(1)</link><description>무시</description></item>
        </channel></rss>"#;
        let items = parse_bing_rss(xml, 5);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].title, "테스트 & 뉴스");
        assert_eq!(items[0].url, "https://example.com/1");
        assert_eq!(items[1].snippet, "설명");
    }

    #[test]
    fn parses_youtube_initial_data_skipping_ads() {
        let html = r#"<script>var ytInitialData = {"contents":{"items":[
            {"adSlotRenderer":{"videoRenderer":{"videoId":"AD123","title":{"runs":[{"text":"광고 영상"}]}}}},
            {"videoRenderer":{"videoId":"REAL1","title":{"runs":[{"text":"NMIXX Heavy Serenade #Shorts"}]},"ownerText":{"runs":[{"text":"Fan"}]},"lengthText":{"simpleText":"0:30"}}},
            {"videoRenderer":{"videoId":"REAL2","title":{"runs":[{"text":"NMIXX \"Heavy Serenade\" M/V"}]},"ownerText":{"runs":[{"text":"JYP Entertainment"}]},"lengthText":{"simpleText":"3:32"}}},
            {"videoRenderer":{"videoId":"REAL2","title":{"runs":[{"text":"duplicate"}]},"ownerText":{"runs":[{"text":"JYP"}]}}}
        ]}};</script>"#;
        let vids = parse_youtube_initial_data(html, 10);
        assert_eq!(vids.len(), 2);
        assert_eq!(vids[0].video_id, "REAL1");
        assert_eq!(vids[1].video_id, "REAL2");
        assert_eq!(vids[1].url, "https://www.youtube.com/watch?v=REAL2");
        assert_eq!(vids[1].duration, "3:32");
    }

    #[test]
    fn picks_best_mv_match() {
        let vids = vec![
            YouTubeVideoResult {
                video_id: "s1".into(),
                title: "NMIXX Heavy Serenade #Shorts".into(),
                channel: "Fan".into(),
                duration: "0:25".into(),
                url: "https://www.youtube.com/watch?v=s1".into(),
            },
            YouTubeVideoResult {
                video_id: "mv1".into(),
                title: "NMIXX \"Heavy Serenade\" M/V".into(),
                channel: "JYP Entertainment".into(),
                duration: "3:32".into(),
                url: "https://www.youtube.com/watch?v=mv1".into(),
            },
        ];
        let best = pick_best_youtube_video("NMIXX Heavy Serenade 뮤비", &vids).unwrap();
        assert_eq!(best.video_id, "mv1");
    }

    #[test]
    fn builds_browser_search_urls() {
        assert_eq!(
            build_browser_search_url("엔믹스", "naver").unwrap(),
            "https://search.naver.com/search.naver?query=%EC%97%94%EB%AF%B9%EC%8A%A4"
        );
        assert_eq!(
            build_browser_search_url("pokat ai", "youtube").unwrap(),
            "https://www.youtube.com/results?search_query=pokat%20ai"
        );
        assert_eq!(
            build_browser_search_url("rust", "github").unwrap(),
            "https://github.com/search?q=rust"
        );
        assert_eq!(
            build_browser_search_url("test", "google").unwrap(),
            "https://www.google.com/search?q=test"
        );
    }

    #[test]
    fn parses_naver_instant_and_weather() {
        let html = r#"
        {"templateId":"aibAnswer","props":{"summary":{"markdown":"2027년은 **정미년(丁未年)**으로 [붉은 양의 해](https://example.com)입니다."}}}
        <div class="temperature_text"><strong>현재 온도 -8.9°</strong></div><p class="summary">어제보다 8.5° 낮아요 맑음</p>
        "#;
        let items = parse_naver_instant(html);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].title, "네이버 요약");
        assert!(items[0].snippet.contains("정미년(丁未年)"));
        assert!(items[0].snippet.contains("붉은 양의 해"));
        assert!(!items[0].snippet.contains("https://example.com"));
        assert_eq!(items[1].title, "네이버 실시간 날씨");
        assert!(items[1].snippet.contains("-8.9°"));
    }

    #[test]
    fn parses_daum_results_and_knowledge_card() {
        let html = r#"
        <c-list-grid-desc slot="contents">
            <dt>소속사</dt><dd>JYP엔터테인먼트</dd>
            <dt>데뷔</dt><dd>2022년 2월 22일</dd>
        </c-list-grid-desc>
        <c-title data-href="https://example.com/sheep">2027년 무슨 해</c-title>
        <c-contents-desc>정미년 <b>붉은 양의 해</b>입니다.</c-contents-desc>
        <c-title data-href="https://search.daum.net/skip">내부 링크</c-title>
        "#;
        let card = parse_daum_knowledge_card(html).expect("card must exist");
        assert!(card.snippet.contains("소속사: JYP엔터테인먼트"));
        assert!(card.snippet.contains("데뷔: 2022년 2월 22일"));
        let results = parse_daum_results(html, 5);
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].title, "2027년 무슨 해");
        assert_eq!(results[0].snippet, "정미년 붉은 양의 해입니다.");
    }

    #[test]
    fn parses_google_news_rss() {
        let xml = r#"<rss><channel>
            <item><title>2027년 정미년 뜻 - 뉴스</title><link>https://news.google.com/articles/1</link><pubDate>Thu, 31 Dec 2026 15:00:00 GMT</pubDate></item>
        </channel></rss>"#;
        let items = parse_google_news_rss(xml, 3);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].title, "2027년 정미년 뜻 - 뉴스");
        assert!(items[0].snippet.contains("2026"));
    }

    #[test]
    fn blocks_private_ssrf_hosts() {
        assert!(is_blocked_ssrf_host("http://127.0.0.1:8080/a"));
        assert!(is_blocked_ssrf_host("http://10.0.0.1/admin"));
        assert!(is_blocked_ssrf_host("http://192.168.1.10/status"));
        assert!(is_blocked_ssrf_host("http://172.16.0.5/x"));
        assert!(is_blocked_ssrf_host("http://172.31.255.1/x"));
        assert!(!is_blocked_ssrf_host("http://172.32.0.1/ok"));
        assert!(!is_blocked_ssrf_host("https://www.youtube.com/watch?v=123"));
    }
}
