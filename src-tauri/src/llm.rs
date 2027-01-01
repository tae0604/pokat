use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter};

static LLM_CANCEL_FLAG: AtomicBool = AtomicBool::new(false);

pub fn cancel_active_llm() {
    LLM_CANCEL_FLAG.store(true, Ordering::SeqCst);
}

pub fn map_ollama_reasoning_effort(effort: Option<&str>) -> Option<&'static str> {
    match effort {
        Some("instant") | Some("light") => Some("none"),
        Some("low") => Some("low"),
        Some("medium") => Some("medium"),
        Some("high") => Some("high"),
        _ => None,
    }
}

pub fn map_ollama_native_think(effort: Option<&str>) -> (Option<bool>, i64) {
    match effort {
        Some("instant") | Some("light") => (Some(false), 2048),
        Some("low") => (Some(true), 2048),
        Some("high") => (Some(true), 8192),
        Some("medium") | _ => (Some(true), 4096),
    }
}

pub fn resolve_ollama_effective_model(
    requested_model: &str,
    reasoning_effort: Option<&str>,
) -> (String, Option<&'static str>) {
    let is_instant = matches!(reasoning_effort, Some("instant") | Some("light"));
    if is_instant {
        return (requested_model.to_string(), None);
    }
    if let Some((think_id, fallback_base)) = crate::pebble::thinking_companion_model(requested_model)
    {
        return (think_id.to_string(), Some(fallback_base));
    }
    (requested_model.to_string(), None)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LLMStageEvent {
    pub request_id: String,
    pub stage: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderConfig {
    pub api_key: String,
    pub base_url: String,
    pub model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub args: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thought_signature: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolResult {
    pub call_id: String,
    pub name: String,
    pub ok: bool,
    pub summary: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_base64: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_mime_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stdout: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stderr: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub diff: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub id: String,
    pub role: String,
    #[serde(default)]
    pub content: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_base64: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_mime_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_calls: Option<Vec<ToolCall>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_results: Option<Vec<ToolResult>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolSchema {
    pub name: String,
    pub description: String,
    pub parameters: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LLMChatRequest {
    #[serde(default)]
    pub request_id: Option<String>,
    pub provider: String,
    pub config: ProviderConfig,
    pub system_prompt: String,
    pub messages: Vec<ChatMessage>,
    pub tools: Vec<ToolSchema>,
    pub temperature: Option<f64>,
    #[serde(default)]
    pub reasoning_effort: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LLMChatResponse {
    pub content: String,
    pub tool_calls: Vec<ToolCall>,
    pub model_used: String,
    pub raw_finish_reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thinking: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionTestResult {
    pub ok: bool,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub models: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LLMDeltaEvent {
    pub request_id: String,
    pub delta: String,
}

fn emit_delta(app: Option<&AppHandle>, req_id: Option<&str>, delta: &str) {
    if delta.is_empty() {
        return;
    }
    if let (Some(h), Some(id)) = (app, req_id) {
        let _ = h.emit(
            "pokat:llm-delta",
            LLMDeltaEvent {
                request_id: id.to_string(),
                delta: delta.to_string(),
            },
        );
    }
}

fn emit_thinking(app: Option<&AppHandle>, req_id: Option<&str>, delta: &str) {
    if delta.is_empty() {
        return;
    }
    if let (Some(h), Some(id)) = (app, req_id) {
        let _ = h.emit(
            "pokat:llm-thinking",
            LLMDeltaEvent {
                request_id: id.to_string(),
                delta: delta.to_string(),
            },
        );
    }
}

fn format_tool_result_payload_compact(tr: &ToolResult, compact: bool) -> Value {
    let mut map = serde_json::Map::new();
    map.insert("ok".to_string(), json!(tr.ok));
    map.insert("summary".to_string(), json!(tr.summary));
    if let Some(e) = &tr.error {
        map.insert("error".to_string(), json!(e));
    }
    if compact {
        if tr.data.is_some() || tr.stdout.is_some() || tr.stderr.is_some() || tr.diff.is_some() {
            map.insert("note".to_string(), json!("이전 도구 상세 출력 생략됨"));
        }
        return Value::Object(map);
    }
    if let Some(d) = &tr.data {
        map.insert("data".to_string(), d.clone());
    }
    if let Some(c) = &tr.command {
        map.insert("command".to_string(), json!(c));
    }
    if let Some(ec) = tr.exit_code {
        map.insert("exitCode".to_string(), json!(ec));
    }
    if let Some(s) = &tr.stdout {
        let clipped: String = if s.chars().count() > 8_000 {
            let mut part: String = s.chars().take(8_000).collect();
            part.push_str("\n... [출력 일부 생략됨]");
            part
        } else {
            s.clone()
        };
        map.insert("stdout".to_string(), json!(clipped));
    }
    if let Some(s) = &tr.stderr {
        let clipped: String = if s.chars().count() > 4_000 {
            let mut part: String = s.chars().take(4_000).collect();
            part.push_str("\n... [출력 일부 생략됨]");
            part
        } else {
            s.clone()
        };
        map.insert("stderr".to_string(), json!(clipped));
    }
    if let Some(diff) = &tr.diff {
        let clipped: String = diff.chars().take(12_000).collect();
        map.insert("diff".to_string(), json!(clipped));
    }
    Value::Object(map)
}

fn format_tool_result_payload(tr: &ToolResult) -> Value {
    format_tool_result_payload_compact(tr, false)
}

fn recent_tool_message_indices(messages: &[ChatMessage], keep: usize) -> std::collections::HashSet<usize> {
    messages
        .iter()
        .enumerate()
        .rev()
        .filter(|(_, m)| m.role == "tool")
        .take(keep)
        .map(|(i, _)| i)
        .collect()
}

pub fn extract_fallback_tool_calls(
    content: &str,
    allowed_tools: &[ToolSchema],
) -> (String, Vec<ToolCall>) {
    if allowed_tools.is_empty() || !content.contains("<tool_call>") {
        return (content.to_string(), vec![]);
    }
    let Ok(re) = regex::Regex::new(r"(?s)<tool_call>\s*(\{.*?\})\s*</tool_call>") else {
        return (content.to_string(), vec![]);
    };
    let allowed: std::collections::HashSet<&str> =
        allowed_tools.iter().map(|t| t.name.as_str()).collect();
    let mut parsed_calls = Vec::new();
    for cap in re.captures_iter(content) {
        let Ok(v) = serde_json::from_str::<Value>(&cap[1]) else {
            continue;
        };
        let Some(name) = v["name"].as_str().map(str::trim) else {
            continue;
        };
        if !allowed.contains(name) {
            continue;
        }
        let raw_args = v.get("arguments").or_else(|| v.get("args"));
        let args = match raw_args {
            Some(Value::Object(_)) => raw_args.unwrap().clone(),
            Some(Value::String(s)) => serde_json::from_str::<Value>(s).unwrap_or_else(|_| json!({})),
            _ => json!({}),
        };
        let idx = parsed_calls.len();
        parsed_calls.push(ToolCall {
            id: make_call_id(idx),
            name: name.to_string(),
            args,
            thought_signature: None,
        });
    }
    if parsed_calls.is_empty() {
        return (content.to_string(), vec![]);
    }
    let cleaned = re.replace_all(content, "").trim().to_string();
    (cleaned, parsed_calls)
}

const MAX_CONTEXT_IMAGES: usize = 2;

fn is_llm_vision_tool(name: &str) -> bool {
    matches!(name, "capture_screen" | "batch_actions")
}

fn select_kept_image_slots(
    messages: &[ChatMessage],
    max_images: usize,
) -> std::collections::HashSet<(usize, Option<usize>)> {
    let mut kept = std::collections::HashSet::new();
    for (msg_idx, msg) in messages.iter().enumerate().rev() {
        if kept.len() >= max_images {
            break;
        }
        match msg.role.as_str() {
            "tool" => {
                if let Some(trs) = &msg.tool_results {
                    for (tr_idx, tr) in trs.iter().enumerate().rev() {
                        if kept.len() >= max_images {
                            break;
                        }
                        if tr.image_base64.is_some() && is_llm_vision_tool(&tr.name) {
                            kept.insert((msg_idx, Some(tr_idx)));
                        }
                    }
                }
            }
            "user" => {
                if msg.image_base64.is_some() {
                    kept.insert((msg_idx, None));
                }
            }
            _ => {}
        }
    }
    kept
}

fn omitted_image_text(content: &str) -> String {
    if content.trim().is_empty() {
        "[이전 첨부 이미지 생략됨]".to_string()
    } else {
        format!("{content}\n[이전 첨부 이미지 생략됨]")
    }
}

pub fn build_gemini_payload(
    system_prompt: &str,
    messages: &[ChatMessage],
    tools: &[ToolSchema],
    temperature: f64,
) -> Value {
    let mut contents = Vec::new();
    let kept_images = select_kept_image_slots(messages, MAX_CONTEXT_IMAGES);
    let recent_tools = recent_tool_message_indices(messages, 2);

    for (msg_idx, msg) in messages.iter().enumerate() {
        match msg.role.as_str() {
            "user" => {
                let mut parts = Vec::new();
                let keep_user_img = msg.image_base64.is_some() && kept_images.contains(&(msg_idx, None));
                if keep_user_img {
                    if !msg.content.is_empty() {
                        parts.push(json!({ "text": msg.content }));
                    }
                    if let Some(b64) = &msg.image_base64 {
                        let mime = msg.image_mime_type.as_deref().unwrap_or("image/jpeg");
                        parts.push(json!({
                            "inlineData": { "mimeType": mime, "data": b64 }
                        }));
                    }
                } else if msg.image_base64.is_some() {
                    parts.push(json!({ "text": omitted_image_text(&msg.content) }));
                } else if !msg.content.is_empty() {
                    parts.push(json!({ "text": msg.content }));
                }
                if !parts.is_empty() {
                    contents.push(json!({ "role": "user", "parts": parts }));
                }
            }
            "assistant" => {
                let mut parts = Vec::new();
                if !msg.content.is_empty() {
                    parts.push(json!({ "text": msg.content }));
                }
                if let Some(tcs) = &msg.tool_calls {
                    for tc in tcs {
                        let args = if tc.args.is_null() { json!({}) } else { tc.args.clone() };
                        let mut part = json!({
                            "functionCall": {
                                "name": tc.name,
                                "args": args,
                            }
                        });
                        if let Some(sig) = &tc.thought_signature {
                            part.as_object_mut()
                                .unwrap()
                                .insert("thoughtSignature".to_string(), json!(sig));
                        }
                        parts.push(part);
                    }
                }
                if !parts.is_empty() {
                    contents.push(json!({ "role": "model", "parts": parts }));
                }
            }
            "tool" => {
                if let Some(trs) = &msg.tool_results {
                    let mut parts = Vec::new();
                    let mut img_parts = Vec::new();
                    for (tr_idx, tr) in trs.iter().enumerate() {
                        let compact = !recent_tools.contains(&msg_idx);
                        parts.push(json!({
                            "functionResponse": {
                                "name": tr.name,
                                "response": format_tool_result_payload_compact(tr, compact),
                            }
                        }));
                        if kept_images.contains(&(msg_idx, Some(tr_idx))) {
                            if let Some(b64) = &tr.image_base64 {
                                let mime = tr.image_mime_type.as_deref().unwrap_or("image/jpeg");
                                img_parts.push(json!({
                                    "text": format!("[{} 캡처 화면 — 좌표계 0~1000 정규화]", tr.name)
                                }));
                                img_parts.push(json!({
                                    "inlineData": { "mimeType": mime, "data": b64 }
                                }));
                            }
                        }
                    }
                    parts.extend(img_parts);
                    if !parts.is_empty() {
                        contents.push(json!({ "role": "user", "parts": parts }));
                    }
                }
            }
            _ => {}
        }
    }

    let mut body = json!({
        "systemInstruction": { "parts": [{ "text": system_prompt }] },
        "contents": contents,
        "generationConfig": { "temperature": temperature },
    });

    if !tools.is_empty() {
        let decls: Vec<Value> = tools
            .iter()
            .map(|t| {
                json!({
                    "name": t.name,
                    "description": t.description,
                    "parameters": t.parameters,
                })
            })
            .collect();
        body.as_object_mut()
            .unwrap()
            .insert("tools".to_string(), json!([{ "functionDeclarations": decls }]));
    }

    body
}

pub fn build_ollama_payload(
    model: &str,
    system_prompt: &str,
    messages: &[ChatMessage],
    tools: &[ToolSchema],
    temperature: f64,
    reasoning_effort: Option<&str>,
) -> Value {
    let mut out = vec![json!({ "role": "system", "content": system_prompt })];
    let kept_images = select_kept_image_slots(messages, MAX_CONTEXT_IMAGES);
    let recent_tools = recent_tool_message_indices(messages, 2);

    for (msg_idx, msg) in messages.iter().enumerate() {
        match msg.role.as_str() {
            "user" => {
                let keep_user_img = msg.image_base64.is_some() && kept_images.contains(&(msg_idx, None));
                if keep_user_img {
                    let txt = if msg.content.is_empty() {
                        "첨부된 화면을 확인해주세요.".to_string()
                    } else {
                        msg.content.clone()
                    };
                    let mut m = json!({ "role": "user", "content": txt });
                    if let Some(b64) = &msg.image_base64 {
                        m.as_object_mut()
                            .unwrap()
                            .insert("images".to_string(), json!([b64]));
                    }
                    out.push(m);
                } else if msg.image_base64.is_some() {
                    out.push(json!({ "role": "user", "content": omitted_image_text(&msg.content) }));
                } else {
                    out.push(json!({ "role": "user", "content": msg.content }));
                }
            }
            "assistant" => {
                let mut m = json!({
                    "role": "assistant",
                    "content": msg.content,
                });
                if let Some(tcs) = &msg.tool_calls {
                    if !tcs.is_empty() {
                        let calls: Vec<Value> = tcs
                            .iter()
                            .map(|tc| {
                                let args_obj = match &tc.args {
                                    Value::Object(_) => tc.args.clone(),
                                    Value::String(s) => {
                                        serde_json::from_str::<Value>(s).unwrap_or_else(|_| json!({}))
                                    }
                                    Value::Null => json!({}),
                                    other => other.clone(),
                                };
                                let final_args = if args_obj.is_object() {
                                    args_obj
                                } else {
                                    json!({})
                                };
                                json!({
                                    "type": "function",
                                    "function": {
                                        "name": tc.name,
                                        "arguments": final_args,
                                    }
                                })
                            })
                            .collect();
                        m.as_object_mut()
                            .unwrap()
                            .insert("tool_calls".to_string(), Value::Array(calls));
                    }
                }
                out.push(m);
            }
            "tool" => {
                if let Some(trs) = &msg.tool_results {
                    let mut images = Vec::new();
                    let compact = !recent_tools.contains(&msg_idx);
                    for (tr_idx, tr) in trs.iter().enumerate() {
                        let content = serde_json::to_string(&format_tool_result_payload_compact(tr, compact))
                            .unwrap_or_else(|_| "{}".to_string());
                        out.push(json!({
                            "role": "tool",
                            "tool_name": tr.name,
                            "content": content,
                        }));
                        if kept_images.contains(&(msg_idx, Some(tr_idx))) {
                            if let Some(b64) = &tr.image_base64 {
                                images.push(json!(b64));
                            }
                        }
                    }
                    if !images.is_empty() {
                        out.push(json!({
                            "role": "user",
                            "content": "[캡처 화면 — 좌표계 0~1000 정규화]",
                            "images": images,
                        }));
                    }
                }
            }
            _ => {}
        }
    }

    let non_thinking = crate::pebble::is_non_thinking_model(model);
    let (think_opt, num_predict) = if non_thinking {
        let pred = match reasoning_effort {
            Some("high") => 4096,
            _ => 2048,
        };
        (None, pred)
    } else {
        map_ollama_native_think(reasoning_effort)
    };
    let mut body = json!({
        "model": model,
        "messages": out,
        "stream": true,
        "keep_alive": "60m",
        "options": {
            "num_ctx": 16384,
            "temperature": temperature,
            "num_predict": num_predict,
        }
    });

    if let Some(think_val) = think_opt {
        body.as_object_mut()
            .unwrap()
            .insert("think".to_string(), json!(think_val));
    }

    if !tools.is_empty() {
        let defs: Vec<Value> = tools
            .iter()
            .map(|t| {
                json!({
                    "type": "function",
                    "function": {
                        "name": t.name,
                        "description": t.description,
                        "parameters": t.parameters,
                    }
                })
            })
            .collect();
        body.as_object_mut()
            .unwrap()
            .insert("tools".to_string(), Value::Array(defs));
    }

    body
}

fn parse_ollama_tool_calls(
    arr: &[Value],
    out: &mut Vec<ToolCall>,
) {
    for tc in arr {
        let name = tc["function"]["name"]
            .as_str()
            .unwrap_or("")
            .to_string();
        if name.is_empty() {
            continue;
        }
        let args = match &tc["function"]["arguments"] {
            Value::Object(_) => tc["function"]["arguments"].clone(),
            Value::String(s) => serde_json::from_str::<Value>(s).unwrap_or_else(|_| json!({})),
            Value::Null => json!({}),
            other => other.clone(),
        };
        let idx = out.len();
        let id = tc["id"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(String::from)
            .unwrap_or_else(|| make_call_id(idx));
        out.push(ToolCall {
            id,
            name,
            args,
            thought_signature: None,
        });
    }
}

async fn call_ollama_native(
    app: Option<&AppHandle>,
    req: &LLMChatRequest,
) -> Result<LLMChatResponse, String> {
    let raw_base = strip_slash(if req.config.base_url.trim().is_empty() {
        "http://127.0.0.1:11434"
    } else {
        req.config.base_url.trim()
    });
    let base = strip_slash(raw_base.strip_suffix("/v1").unwrap_or(&raw_base));
    let model = if req.config.model.trim().is_empty() {
        "qwen3-vl:8b"
    } else {
        req.config.model.trim()
    };
    let url = format!("{base}/api/chat");

    let (effective_model, fallback_base) =
        resolve_ollama_effective_model(model, req.reasoning_effort.as_deref());

    let mut payload = build_ollama_payload(
        &effective_model,
        &req.system_prompt,
        &req.messages,
        &req.tools,
        req.temperature.unwrap_or(0.25),
        req.reasoning_effort.as_deref(),
    );

    let client = http_client()?;
    let send_err = |e: reqwest::Error| {
        format!(
            "로컬 Ollama 엔진({base})이 아직 준비되지 않았습니다. 홈 화면 또는 설정의 [로컬 AI 자동 준비]를 눌러주세요. ({e})"
        )
    };

    let mut res = client.post(&url).json(&payload).send().await.map_err(send_err)?;

    if res.status().as_u16() == 404 && effective_model != model {
        let mut tried_fallback = false;
        if let Some(fb) = fallback_base {
            let fb_payload = build_ollama_payload(
                fb,
                &req.system_prompt,
                &req.messages,
                &req.tools,
                req.temperature.unwrap_or(0.25),
                req.reasoning_effort.as_deref(),
            );
            let r_fb = client.post(&url).json(&fb_payload).send().await.map_err(send_err)?;
            if r_fb.status().as_u16() != 404 {
                payload = fb_payload;
                res = r_fb;
                tried_fallback = true;
            }
        }
        if !tried_fallback {
            let inst_payload = build_ollama_payload(
                model,
                &req.system_prompt,
                &req.messages,
                &req.tools,
                req.temperature.unwrap_or(0.25),
                Some("instant"),
            );
            payload = inst_payload;
            res = client.post(&url).json(&payload).send().await.map_err(send_err)?;
        }
    }

    if !res.status().is_success() {
        let status = res.status();
        let raw = res.text().await.unwrap_or_default();
        let lower = raw.to_lowercase();

        if lower.contains("does not support thinking")
            || (status.as_u16() == 400 && lower.contains("think"))
        {
            if let Some(obj) = payload.as_object_mut() {
                obj.remove("think");
            }
            res = client.post(&url).json(&payload).send().await.map_err(send_err)?;
        } else if !req.tools.is_empty() && lower.contains("does not support tools") {
            let mut no_tools = payload.clone();
            if let Some(obj) = no_tools.as_object_mut() {
                obj.remove("tools");
                obj.insert("stream".to_string(), json!(false));
            }
            if let Ok(r2) = client.post(&url).json(&no_tools).send().await {
                if r2.status().is_success() {
                    if let Ok(j2) = r2.json::<Value>().await {
                        let txt = j2["message"]["content"].as_str().unwrap_or("").trim();
                        let full = format!("{txt}\n\n_(참고: 현재 모델은 도구 호출을 지원하지 않습니다. 설정에서 `Pebble 1.0 Pro` 모델을 선택하면 화면 및 터미널 제어가 가능합니다.)_");
                        emit_delta(app, req.request_id.as_deref(), &full);
                        return Ok(LLMChatResponse {
                            content: full,
                            tool_calls: vec![],
                            model_used: j2["model"].as_str().unwrap_or(model).to_string(),
                            raw_finish_reason: j2["done_reason"].as_str().map(String::from),
                            thinking: None,
                        });
                    }
                }
            }
            let msg = serde_json::from_str::<Value>(&raw)
                .ok()
                .and_then(|v| v["error"].as_str().map(String::from))
                .unwrap_or(raw);
            return Err(format!("OLLAMA 오류 ({status}): {msg}"));
        } else {
            let msg = serde_json::from_str::<Value>(&raw)
                .ok()
                .and_then(|v| v["error"].as_str().map(String::from))
                .unwrap_or(raw);
            return Err(format!("OLLAMA 오류 ({status}): {msg}"));
        }
    }

    if !res.status().is_success() {
        let status = res.status();
        let raw = res.text().await.unwrap_or_default();
        let lower = raw.to_lowercase();
        if !req.tools.is_empty() && lower.contains("does not support tools") {
            let mut no_tools = payload.clone();
            if let Some(obj) = no_tools.as_object_mut() {
                obj.remove("tools");
                obj.insert("stream".to_string(), json!(false));
            }
            if let Ok(r2) = client.post(&url).json(&no_tools).send().await {
                if r2.status().is_success() {
                    if let Ok(j2) = r2.json::<Value>().await {
                        let txt = j2["message"]["content"].as_str().unwrap_or("").trim();
                        let full = format!("{txt}\n\n_(참고: 현재 모델은 도구 호출을 지원하지 않습니다. 설정에서 `Pebble 1.0 Pro` 모델을 선택하면 화면 및 터미널 제어가 가능합니다.)_");
                        emit_delta(app, req.request_id.as_deref(), &full);
                        return Ok(LLMChatResponse {
                            content: full,
                            tool_calls: vec![],
                            model_used: j2["model"].as_str().unwrap_or(model).to_string(),
                            raw_finish_reason: j2["done_reason"].as_str().map(String::from),
                            thinking: None,
                        });
                    }
                }
            }
        }
        let msg = serde_json::from_str::<Value>(&raw)
            .ok()
            .and_then(|v| v["error"].as_str().map(String::from))
            .unwrap_or(raw);
        return Err(format!("OLLAMA 오류 ({status}): {msg}"));
    }

    let mut content = String::new();
    let mut thinking_buf = String::new();
    let mut tool_calls = Vec::new();
    let mut finish_reason: Option<String> = None;
    let mut model_used = model.to_string();
    let mut buf = String::new();
    let req_id = req.request_id.as_deref();

    let handle_line = |line: &str,
                       content: &mut String,
                       thinking_buf: &mut String,
                       tool_calls: &mut Vec<ToolCall>,
                       finish_reason: &mut Option<String>,
                       model_used: &mut String|
     -> Result<(), String> {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            return Ok(());
        }
        let v: Value = match serde_json::from_str(trimmed) {
            Ok(val) => val,
            Err(_) => return Ok(()),
        };
        if let Some(err) = v["error"].as_str() {
            return Err(format!("OLLAMA 오류: {err}"));
        }
        if let Some(m) = v["model"].as_str() {
            if !m.is_empty() {
                *model_used = m.to_string();
            }
        }
        let msg = &v["message"];
        if let Some(t) = msg["thinking"].as_str() {
            if !t.is_empty() {
                thinking_buf.push_str(t);
                emit_thinking(app, req_id, t);
            }
        }
        if let Some(c) = msg["content"].as_str() {
            if !c.is_empty() {
                content.push_str(c);
                emit_delta(app, req_id, c);
            }
        }
        if let Some(arr) = msg["tool_calls"].as_array() {
            parse_ollama_tool_calls(arr, tool_calls);
        }
        if v["done"].as_bool() == Some(true) {
            if let Some(dr) = v["done_reason"].as_str() {
                *finish_reason = Some(dr.to_string());
            }
        }
        Ok(())
    };

    let mut stream = res.bytes_stream();
    while let Some(chunk_res) = stream.next().await {
        if LLM_CANCEL_FLAG.load(Ordering::SeqCst) {
            finish_reason = Some("cancelled".to_string());
            break;
        }
        let chunk = chunk_res.map_err(|e| format!("Ollama 스트림 수신 오류: {e}"))?;
        buf.push_str(&String::from_utf8_lossy(&chunk));

        while let Some(nl) = buf.find('\n') {
            let line = buf[..nl].to_string();
            buf = buf[nl + 1..].to_string();
            handle_line(
                &line,
                &mut content,
                &mut thinking_buf,
                &mut tool_calls,
                &mut finish_reason,
                &mut model_used,
            )?;
        }
    }

    if finish_reason.as_deref() != Some("cancelled") && !buf.trim().is_empty() {
        handle_line(
            &buf,
            &mut content,
            &mut thinking_buf,
            &mut tool_calls,
            &mut finish_reason,
            &mut model_used,
        )?;
    }

    let thinking = {
        let t = thinking_buf.trim();
        if t.is_empty() {
            None
        } else {
            Some(t.to_string())
        }
    };

    Ok(LLMChatResponse {
        content: content.trim().to_string(),
        tool_calls,
        model_used,
        raw_finish_reason: finish_reason,
        thinking,
    })
}

pub fn build_openai_payload(
    model: &str,
    system_prompt: &str,
    messages: &[ChatMessage],
    tools: &[ToolSchema],
    temperature: f64,
) -> Value {
    let mut out = vec![json!({ "role": "system", "content": system_prompt })];
    let kept_images = select_kept_image_slots(messages, MAX_CONTEXT_IMAGES);
    let recent_tools = recent_tool_message_indices(messages, 2);

    for (msg_idx, msg) in messages.iter().enumerate() {
        match msg.role.as_str() {
            "user" => {
                let keep_user_img = msg.image_base64.is_some() && kept_images.contains(&(msg_idx, None));
                if keep_user_img {
                    if let Some(b64) = &msg.image_base64 {
                        let mime = msg.image_mime_type.as_deref().unwrap_or("image/jpeg");
                        let txt = if msg.content.is_empty() {
                            "첨부된 화면을 확인해주세요."
                        } else {
                            &msg.content
                        };
                        out.push(json!({
                            "role": "user",
                            "content": [
                                { "type": "text", "text": txt },
                                { "type": "image_url", "image_url": { "url": format!("data:{mime};base64,{b64}") } }
                            ]
                        }));
                    }
                } else if msg.image_base64.is_some() {
                    out.push(json!({ "role": "user", "content": omitted_image_text(&msg.content) }));
                } else {
                    out.push(json!({ "role": "user", "content": msg.content }));
                }
            }
            "assistant" => {
                let mut m = json!({
                    "role": "assistant",
                    "content": if msg.content.is_empty() { Value::Null } else { json!(msg.content) }
                });
                if let Some(tcs) = &msg.tool_calls {
                    if !tcs.is_empty() {
                        let calls: Vec<Value> = tcs
                            .iter()
                            .map(|tc| {
                                let empty_obj = json!({});
                                let args_ref = if tc.args.is_null() { &empty_obj } else { &tc.args };
                                let args_str = serde_json::to_string(args_ref)
                                    .unwrap_or_else(|_| "{}".to_string());
                                json!({
                                    "id": tc.id,
                                    "type": "function",
                                    "function": {
                                        "name": tc.name,
                                        "arguments": args_str,
                                    }
                                })
                            })
                            .collect();
                        m.as_object_mut()
                            .unwrap()
                            .insert("tool_calls".to_string(), Value::Array(calls));
                    }
                }
                out.push(m);
            }
            "tool" => {
                if let Some(trs) = &msg.tool_results {
                    let mut pending_imgs = Vec::new();
                    let compact = !recent_tools.contains(&msg_idx);
                    for (tr_idx, tr) in trs.iter().enumerate() {
                        let content = serde_json::to_string(&format_tool_result_payload_compact(tr, compact))
                            .unwrap_or_else(|_| "{}".to_string());
                        out.push(json!({
                            "role": "tool",
                            "tool_call_id": tr.call_id,
                            "content": content,
                        }));
                        if kept_images.contains(&(msg_idx, Some(tr_idx))) {
                            if let Some(b64) = &tr.image_base64 {
                                let mime = tr.image_mime_type.as_deref().unwrap_or("image/jpeg");
                                pending_imgs.push(json!({
                                    "type": "text",
                                    "text": format!("[{} 캡처 화면 — 좌표계 0~1000 정규화]", tr.name)
                                }));
                                pending_imgs.push(json!({
                                    "type": "image_url",
                                    "image_url": { "url": format!("data:{mime};base64,{b64}") }
                                }));
                            }
                        }
                    }
                    if !pending_imgs.is_empty() {
                        out.push(json!({ "role": "user", "content": pending_imgs }));
                    }
                }
            }
            _ => {}
        }
    }

    let mut body = json!({
        "model": model,
        "messages": out,
        "temperature": temperature,
    });

    if !tools.is_empty() {
        let defs: Vec<Value> = tools
            .iter()
            .map(|t| {
                json!({
                    "type": "function",
                    "function": {
                        "name": t.name,
                        "description": t.description,
                        "parameters": t.parameters,
                    }
                })
            })
            .collect();
        body.as_object_mut().unwrap().insert("tools".to_string(), Value::Array(defs));
    }

    body
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(180))
        .build()
        .map_err(|e| e.to_string())
}

fn strip_slash(url: &str) -> String {
    url.trim_end_matches('/').to_string()
}

fn make_call_id(idx: usize) -> String {
    let ts = chrono::Utc::now().timestamp_millis();
    format!("call_{ts}_{idx}")
}

async fn call_gemini(app: Option<&AppHandle>, req: &LLMChatRequest) -> Result<LLMChatResponse, String> {
    let api_key = req.config.api_key.trim();
    if api_key.is_empty() {
        return Err("Gemini API 키가 설정되지 않았습니다. 설정에서 API 키를 입력하거나 로컬 AI(Ollama)로 전환해주세요.".to_string());
    }
    let base = strip_slash(if req.config.base_url.trim().is_empty() {
        "https://generativelanguage.googleapis.com/v1beta"
    } else {
        req.config.base_url.trim()
    });
    let model = if req.config.model.trim().is_empty() {
        "gemini-2.5-flash"
    } else {
        req.config.model.trim()
    };
    let url = format!("{base}/models/{model}:streamGenerateContent?alt=sse&key={api_key}");
    let payload = build_gemini_payload(
        &req.system_prompt,
        &req.messages,
        &req.tools,
        req.temperature.unwrap_or(0.3),
    );

    let client = http_client()?;
    let res = client
        .post(&url)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Gemini 네트워크 오류: {e}"))?;
    let status = res.status();
    if !status.is_success() {
        let raw = res.text().await.unwrap_or_default();
        let msg = serde_json::from_str::<Value>(&raw)
            .ok()
            .and_then(|v| v["error"]["message"].as_str().map(String::from))
            .unwrap_or(raw);
        return Err(format!("Gemini API 오류 ({status}): {msg}"));
    }

    let mut content = String::new();
    let mut tool_calls = Vec::new();
    let mut finish_reason: Option<String> = None;
    let mut buf = String::new();
    let req_id = req.request_id.as_deref();

    let mut stream = res.bytes_stream();
    while let Some(chunk_res) = stream.next().await {
        if LLM_CANCEL_FLAG.load(Ordering::SeqCst) {
            finish_reason = Some("cancelled".to_string());
            break;
        }
        let chunk = chunk_res.map_err(|e| format!("Gemini 스트림 오류: {e}"))?;
        buf.push_str(&String::from_utf8_lossy(&chunk));
        while let Some(nl) = buf.find('\n') {
            let line = buf[..nl].trim().to_string();
            buf = buf[nl + 1..].to_string();
            if let Some(data) = line.strip_prefix("data:") {
                let json_str = data.trim();
                if json_str.is_empty() || json_str == "[DONE]" {
                    continue;
                }
                if let Ok(v) = serde_json::from_str::<Value>(json_str) {
                    let cand = &v["candidates"][0];
                    if let Some(fr) = cand["finishReason"].as_str() {
                        finish_reason = Some(fr.to_string());
                    }
                    if let Some(parts) = cand["content"]["parts"].as_array() {
                        for part in parts {
                            if let Some(t) = part["text"].as_str() {
                                content.push_str(t);
                                emit_delta(app, req_id, t);
                            } else if let Some(fc) = part["functionCall"].as_object() {
                                let name = fc.get("name").and_then(|x| x.as_str()).unwrap_or("").to_string();
                                let args = fc.get("args").cloned().unwrap_or_else(|| json!({}));
                                let sig = part["thoughtSignature"].as_str().map(String::from);
                                let idx = tool_calls.len();
                                tool_calls.push(ToolCall {
                                    id: make_call_id(idx),
                                    name,
                                    args,
                                    thought_signature: sig,
                                });
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(LLMChatResponse {
        content: content.trim().to_string(),
        tool_calls,
        model_used: model.to_string(),
        raw_finish_reason: finish_reason,
        thinking: None,
    })
}

#[derive(Default)]
struct PartialToolCall {
    id: String,
    name: String,
    args_buf: String,
}

async fn call_openai_compat(app: Option<&AppHandle>, req: &LLMChatRequest) -> Result<LLMChatResponse, String> {
    let is_ollama = req.provider == "ollama";
    let is_lm = req.provider == "lmstudio";
    let default_base = if is_ollama {
        "http://127.0.0.1:11434/v1"
    } else if is_lm {
        "http://127.0.0.1:1234/v1"
    } else {
        "https://api.openai.com/v1"
    };
    let mut base = strip_slash(if req.config.base_url.trim().is_empty() {
        default_base
    } else {
        req.config.base_url.trim()
    });
    if is_ollama && !base.ends_with("/v1") {
        base.push_str("/v1");
    }
    let api_key = req.config.api_key.trim();
    if !is_ollama && !is_lm && api_key.is_empty() {
        return Err("OpenAI API 키가 설정되지 않았습니다. 설정에서 API 키를 입력하거나 로컬 AI(Ollama)로 전환해주세요.".to_string());
    }
    let model = if req.config.model.trim().is_empty() {
        if is_ollama {
            "qwen3-vl:8b"
        } else if is_lm {
            "local-model"
        } else {
            "gpt-4.1"
        }
    } else {
        req.config.model.trim()
    };

    let url = format!("{base}/chat/completions");
    let mut payload = build_openai_payload(
        model,
        &req.system_prompt,
        &req.messages,
        &req.tools,
        req.temperature.unwrap_or(0.3),
    );
    payload.as_object_mut().unwrap().insert("stream".to_string(), json!(true));
    if is_ollama {
        if let Some(mapped) = map_ollama_reasoning_effort(req.reasoning_effort.as_deref()) {
            payload
                .as_object_mut()
                .unwrap()
                .insert("reasoning_effort".to_string(), json!(mapped));
        }
    }

    let client = http_client()?;
    let mut rb = client.post(&url).json(&payload);
    if !api_key.is_empty() {
        rb = rb.bearer_auth(api_key);
    }

    let res = rb.send().await.map_err(|e| {
        if is_ollama {
            format!("로컬 Ollama 엔진({base})이 아직 준비되지 않았습니다. 홈 화면 또는 설정의 [로컬 AI 자동 준비]를 눌러주세요. ({e})")
        } else if is_lm {
            format!("LM Studio 서버({base})에 연결할 수 없습니다. 로컬 서버가 시작되었는지 확인해주세요. ({e})")
        } else {
            format!("API 네트워크 오류: {e}")
        }
    })?;

    let status = res.status();
    if !status.is_success() {
        let raw = res.text().await.unwrap_or_default();
        if is_ollama && !req.tools.is_empty() && raw.to_lowercase().contains("does not support tools") {
            let mut no_tools = payload.clone();
            if let Some(obj) = no_tools.as_object_mut() {
                obj.remove("tools");
                obj.insert("stream".to_string(), json!(false));
            }
            if let Ok(r2) = client.post(&url).json(&no_tools).send().await {
                if r2.status().is_success() {
                    if let Ok(j2) = r2.json::<Value>().await {
                        let txt = j2["choices"][0]["message"]["content"].as_str().unwrap_or("").trim();
                        let full = format!("{txt}\n\n_(참고: 현재 모델은 도구 호출을 지원하지 않습니다. 설정에서 `Pebble 1.0 Pro` 모델을 선택하면 화면 및 터미널 제어가 가능합니다.)_");
                        emit_delta(app, req.request_id.as_deref(), &full);
                        return Ok(LLMChatResponse {
                            content: full,
                            tool_calls: vec![],
                            model_used: model.to_string(),
                            raw_finish_reason: j2["choices"][0]["finish_reason"].as_str().map(String::from),
                            thinking: None,
                        });
                    }
                }
            }
        }
        let msg = serde_json::from_str::<Value>(&raw)
            .ok()
            .and_then(|v| v["error"]["message"].as_str().map(String::from))
            .unwrap_or(raw);
        return Err(format!("{} 오류 ({status}): {msg}", req.provider.to_uppercase()));
    }

    let content_type = res
        .headers()
        .get("content-type")
        .and_then(|h| h.to_str().ok())
        .unwrap_or("")
        .to_lowercase();

    // Non-SSE fallback if custom server ignores stream:true and returns plain JSON
    if !content_type.contains("event-stream") && !content_type.contains("octet-stream") {
        let raw = res.text().await.unwrap_or_default();
        let json: Value = serde_json::from_str(&raw).map_err(|e| format!("응답 파싱 오류: {e}"))?;
        let choice = &json["choices"][0];
        let message = &choice["message"];
        let content = message["content"].as_str().unwrap_or("").trim().to_string();
        let thinking = message["reasoning"]
            .as_str()
            .or_else(|| message["reasoning_content"].as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        if let Some(t) = &thinking {
            emit_thinking(app, req.request_id.as_deref(), t);
        }
        emit_delta(app, req.request_id.as_deref(), &content);
        let mut tool_calls = Vec::new();
        if let Some(arr) = message["tool_calls"].as_array() {
            for (i, tc) in arr.iter().enumerate() {
                let id = tc["id"].as_str().map(String::from).unwrap_or_else(|| make_call_id(i));
                let name = tc["function"]["name"].as_str().unwrap_or("").to_string();
                let args = match &tc["function"]["arguments"] {
                    Value::String(s) => serde_json::from_str::<Value>(s).unwrap_or_else(|_| json!({})),
                    other => other.clone(),
                };
                tool_calls.push(ToolCall {
                    id,
                    name,
                    args,
                    thought_signature: None,
                });
            }
        }
        return Ok(LLMChatResponse {
            content,
            tool_calls,
            model_used: json["model"].as_str().unwrap_or(model).to_string(),
            raw_finish_reason: choice["finish_reason"].as_str().map(String::from),
            thinking,
        });
    }

    let mut content = String::new();
    let mut thinking_buf = String::new();
    let mut partial_calls: BTreeMap<usize, PartialToolCall> = BTreeMap::new();
    let mut finish_reason: Option<String> = None;
    let mut model_used = model.to_string();
    let mut buf = String::new();
    let req_id = req.request_id.as_deref();

    let mut stream = res.bytes_stream();
    while let Some(chunk_res) = stream.next().await {
        if LLM_CANCEL_FLAG.load(Ordering::SeqCst) {
            finish_reason = Some("cancelled".to_string());
            break;
        }
        let chunk = chunk_res.map_err(|e| format!("스트림 수신 오류: {e}"))?;
        buf.push_str(&String::from_utf8_lossy(&chunk));

        while let Some(nl) = buf.find('\n') {
            let line = buf[..nl].trim().to_string();
            buf = buf[nl + 1..].to_string();
            if let Some(data) = line.strip_prefix("data:") {
                let json_str = data.trim();
                if json_str.is_empty() || json_str == "[DONE]" {
                    continue;
                }
                if let Ok(v) = serde_json::from_str::<Value>(json_str) {
                    if let Some(m) = v["model"].as_str() {
                        if !m.is_empty() {
                            model_used = m.to_string();
                        }
                    }
                    let choice = &v["choices"][0];
                    if let Some(fr) = choice["finish_reason"].as_str() {
                        finish_reason = Some(fr.to_string());
                    }
                    let delta = &choice["delta"];
                    if let Some(rtxt) = delta["reasoning"]
                        .as_str()
                        .or_else(|| delta["reasoning_content"].as_str())
                    {
                        thinking_buf.push_str(rtxt);
                        emit_thinking(app, req_id, rtxt);
                    }
                    if let Some(txt) = delta["content"].as_str() {
                        content.push_str(txt);
                        emit_delta(app, req_id, txt);
                    }
                    if let Some(tcs) = delta["tool_calls"].as_array() {
                        for (pos, tc) in tcs.iter().enumerate() {
                            let idx = tc["index"].as_u64().map(|n| n as usize).unwrap_or(pos);
                            let entry = partial_calls.entry(idx).or_default();
                            if let Some(id) = tc["id"].as_str() {
                                if !id.is_empty() {
                                    entry.id = id.to_string();
                                }
                            }
                            if let Some(nm) = tc["function"]["name"].as_str() {
                                entry.name.push_str(nm);
                            }
                            match &tc["function"]["arguments"] {
                                Value::String(ag) => entry.args_buf.push_str(ag),
                                Value::Object(_) => {
                                    if let Ok(s) = serde_json::to_string(&tc["function"]["arguments"]) {
                                        entry.args_buf = s;
                                    }
                                }
                                _ => {}
                            }
                        }
                    }
                }
            }
        }
    }

    let tool_calls: Vec<ToolCall> = partial_calls
        .into_iter()
        .filter(|(_, p)| !p.name.is_empty())
        .map(|(idx, p)| {
            let args = serde_json::from_str::<Value>(&p.args_buf).unwrap_or_else(|_| json!({}));
            ToolCall {
                id: if p.id.is_empty() { make_call_id(idx) } else { p.id },
                name: p.name,
                args,
                thought_signature: None,
            }
        })
        .collect();

    let thinking = {
        let t = thinking_buf.trim();
        if t.is_empty() {
            None
        } else {
            Some(t.to_string())
        }
    };

    Ok(LLMChatResponse {
        content: content.trim().to_string(),
        tool_calls,
        model_used,
        raw_finish_reason: finish_reason,
        thinking,
    })
}

pub fn map_local_llama_thinking(effort: Option<&str>) -> (bool, &'static str, i64, i64) {
    match effort {
        Some("instant") | Some("light") => (false, "none", 0, 2048),
        Some("low") => (true, "low", 512, 3072),
        Some("high") => (true, "high", 4096, 8192),
        Some("medium") | _ => (true, "medium", 2048, 6144),
    }
}

pub fn build_local_llama_payload(
    model: &str,
    system_prompt: &str,
    messages: &[ChatMessage],
    tools: &[ToolSchema],
    temperature: f64,
    reasoning_effort: Option<&str>,
    strip_images: bool,
) -> Value {
    let spec = crate::pebble::find_pebble_spec(model);
    let effective_sys = if let Some(sp) = spec {
        if system_prompt.contains(sp.display_name) {
            system_prompt.to_string()
        } else if tools.is_empty() {
            format!(
                "{}\n\n{system_prompt}",
                crate::pebble::build_pebble_chat_system_prompt(sp)
            )
        } else {
            format!(
                "{}\n\n{system_prompt}",
                crate::pebble::build_pebble_system_prompt(sp)
            )
        }
    } else {
        system_prompt.to_string()
    };

    let clean_msgs: Vec<ChatMessage>;
    let msg_slice = if strip_images {
        clean_msgs = messages
            .iter()
            .map(|m| {
                let mut cloned = m.clone();
                cloned.image_base64 = None;
                if let Some(trs) = cloned.tool_results.as_mut() {
                    for tr in trs {
                        tr.image_base64 = None;
                    }
                }
                cloned
            })
            .collect();
        &clean_msgs
    } else {
        messages
    };

    let (enable_thinking, effort_str, reasoning_budget, max_tokens) =
        map_local_llama_thinking(reasoning_effort);
    let eff_temp = if enable_thinking {
        0.6
    } else {
        spec.map(|s| s.temperature).unwrap_or(0.25)
    };
    let eff_top_p = if enable_thinking {
        0.95
    } else {
        spec.map(|s| s.top_p).unwrap_or(0.9)
    };
    let eff_presence_penalty = if enable_thinking { 0.35 } else { 0.25 };
    let mut payload = build_openai_payload(model, &effective_sys, msg_slice, tools, eff_temp);
    if let Some(obj) = payload.as_object_mut() {
        obj.insert("stream".to_string(), json!(true));
        obj.insert("max_tokens".to_string(), json!(max_tokens));
        obj.insert("reasoning_effort".to_string(), json!(effort_str));
        obj.insert("reasoning_budget".to_string(), json!(reasoning_budget));
        obj.insert("reasoning_budget_tokens".to_string(), json!(reasoning_budget));
        obj.insert("top_p".to_string(), json!(eff_top_p));
        obj.insert("top_k".to_string(), json!(20));
        obj.insert("presence_penalty".to_string(), json!(eff_presence_penalty));
        obj.insert(
            "chat_template_kwargs".to_string(),
            json!({ "enable_thinking": enable_thinking }),
        );
        if let Some(sp) = spec {
            obj.insert("repeat_penalty".to_string(), json!(sp.repeat_penalty));
        } else {
            obj.insert("repeat_penalty".to_string(), json!(1.0));
        }
    }
    payload
}

async fn consume_openai_sse_response(
    app: Option<&AppHandle>,
    req_id: Option<&str>,
    fallback_model: &str,
    res: reqwest::Response,
) -> Result<LLMChatResponse, String> {
    let mut content = String::new();
    let mut thinking_buf = String::new();
    let mut partial_calls: BTreeMap<usize, PartialToolCall> = BTreeMap::new();
    let mut finish_reason: Option<String> = None;
    let mut model_used = fallback_model.to_string();
    let mut buf = String::new();

    let mut stream = res.bytes_stream();
    while let Some(chunk_res) = stream.next().await {
        if LLM_CANCEL_FLAG.load(Ordering::SeqCst) {
            finish_reason = Some("cancelled".to_string());
            break;
        }
        let chunk = chunk_res.map_err(|e| format!("스트림 수신 오류: {e}"))?;
        buf.push_str(&String::from_utf8_lossy(&chunk));

        while let Some(nl) = buf.find('\n') {
            let line = buf[..nl].trim().to_string();
            buf = buf[nl + 1..].to_string();
            if let Some(data) = line.strip_prefix("data:") {
                let json_str = data.trim();
                if json_str.is_empty() || json_str == "[DONE]" {
                    continue;
                }
                if let Ok(v) = serde_json::from_str::<Value>(json_str) {
                    if let Some(m) = v["model"].as_str() {
                        if !m.is_empty() {
                            model_used = m.to_string();
                        }
                    }
                    let choice = &v["choices"][0];
                    if let Some(fr) = choice["finish_reason"].as_str() {
                        finish_reason = Some(fr.to_string());
                    }
                    let delta = &choice["delta"];
                    if let Some(rtxt) = delta["reasoning"]
                        .as_str()
                        .or_else(|| delta["reasoning_content"].as_str())
                    {
                        thinking_buf.push_str(rtxt);
                        emit_thinking(app, req_id, rtxt);
                    }
                    if let Some(txt) = delta["content"].as_str() {
                        content.push_str(txt);
                        emit_delta(app, req_id, txt);
                    }
                    if let Some(tcs) = delta["tool_calls"].as_array() {
                        for (pos, tc) in tcs.iter().enumerate() {
                            let idx = tc["index"].as_u64().map(|n| n as usize).unwrap_or(pos);
                            let entry = partial_calls.entry(idx).or_default();
                            if let Some(id) = tc["id"].as_str() {
                                if !id.is_empty() {
                                    entry.id = id.to_string();
                                }
                            }
                            if let Some(nm) = tc["function"]["name"].as_str() {
                                entry.name.push_str(nm);
                            }
                            match &tc["function"]["arguments"] {
                                Value::String(ag) => entry.args_buf.push_str(ag),
                                Value::Object(_) => {
                                    if let Ok(s) = serde_json::to_string(&tc["function"]["arguments"]) {
                                        entry.args_buf = s;
                                    }
                                }
                                _ => {}
                            }
                        }
                    }
                }
            }
        }
    }

    let tool_calls: Vec<ToolCall> = partial_calls
        .into_iter()
        .filter(|(_, p)| !p.name.is_empty())
        .map(|(idx, p)| {
            let args = serde_json::from_str::<Value>(&p.args_buf).unwrap_or_else(|_| json!({}));
            ToolCall {
                id: if p.id.is_empty() { make_call_id(idx) } else { p.id },
                name: p.name,
                args,
                thought_signature: None,
            }
        })
        .collect();

    let thinking = {
        let t = thinking_buf.trim();
        if t.is_empty() {
            None
        } else {
            Some(t.to_string())
        }
    };

    Ok(LLMChatResponse {
        content: content.trim().to_string(),
        tool_calls,
        model_used,
        raw_finish_reason: finish_reason,
        thinking,
    })
}

async fn call_local_llama(
    app: Option<&AppHandle>,
    req: &LLMChatRequest,
) -> Result<LLMChatResponse, String> {
    let model = if req.config.model.trim().is_empty() {
        "pebble-pro"
    } else {
        req.config.model.trim()
    };
    let storage_root = crate::local_engine::resolve_storage_root(None);
    if let (Some(a), Some(rid)) = (app, req.request_id.as_deref()) {
        if !crate::local_engine::is_model_already_loaded(model).await {
            let _ = a.emit(
                "pokat:llm-stage",
                LLMStageEvent {
                    request_id: rid.to_string(),
                    stage: "loading_model".to_string(),
                },
            );
        }
    }
    let base_url = crate::local_engine::ensure_server_running_for_model(&storage_root, model).await?;
    if let (Some(a), Some(rid)) = (app, req.request_id.as_deref()) {
        let _ = a.emit(
            "pokat:llm-stage",
            LLMStageEvent {
                request_id: rid.to_string(),
                stage: "thinking".to_string(),
            },
        );
    }
    let url = format!("{base_url}/v1/chat/completions");
    let client = http_client()?;

    let payload = build_local_llama_payload(
        model,
        &req.system_prompt,
        &req.messages,
        &req.tools,
        req.temperature.unwrap_or(0.2),
        req.reasoning_effort.as_deref(),
        false,
    );

    let mut res = client
        .post(&url)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Pokat 내장 AI 엔진 요청 실패: {e}"))?;

    if !res.status().is_success() {
        let status = res.status();
        let raw = res.text().await.unwrap_or_default();
        let lower = raw.to_lowercase();
        if status.as_u16() == 400
            && (lower.contains("image") || lower.contains("multimodal") || lower.contains("mmproj"))
        {
            let retry_payload = build_local_llama_payload(
                model,
                &req.system_prompt,
                &req.messages,
                &req.tools,
                req.temperature.unwrap_or(0.2),
                req.reasoning_effort.as_deref(),
                true,
            );
            res = client
                .post(&url)
                .json(&retry_payload)
                .send()
                .await
                .map_err(|e| format!("Pokat 내장 AI 엔진 재시도 실패: {e}"))?;
            if !res.status().is_success() {
                let r2 = res.text().await.unwrap_or_default();
                return Err(format!("내장 AI 오류: {r2}"));
            }
        } else {
            let msg = serde_json::from_str::<Value>(&raw)
                .ok()
                .and_then(|v| v["error"]["message"].as_str().map(String::from))
                .unwrap_or(raw);
            return Err(format!("내장 AI 오류 ({status}): {msg}"));
        }
    }

    consume_openai_sse_response(app, req.request_id.as_deref(), model, res).await
}

pub async fn llm_chat(app: Option<&AppHandle>, req: LLMChatRequest) -> Result<LLMChatResponse, String> {
    struct LocalActivityGuard;
    impl Drop for LocalActivityGuard {
        fn drop(&mut self) {
            crate::local_engine::mark_llm_activity_end();
        }
    }
    let _local_guard = if req.provider == "local" {
        crate::local_engine::mark_llm_activity_start();
        Some(LocalActivityGuard)
    } else {
        None
    };
    LLM_CANCEL_FLAG.store(false, Ordering::SeqCst);
    let mut resp = if req.provider == "local" {
        call_local_llama(app, &req).await?
    } else if req.provider == "gemini" {
        call_gemini(app, &req).await?
    } else if req.provider == "ollama" {
        call_ollama_native(app, &req).await?
    } else {
        call_openai_compat(app, &req).await?
    };

    if resp.tool_calls.is_empty() && !req.tools.is_empty() && resp.raw_finish_reason.as_deref() != Some("cancelled") {
        let (cleaned, parsed) = extract_fallback_tool_calls(&resp.content, &req.tools);
        if !parsed.is_empty() {
            resp.content = cleaned;
            resp.tool_calls = parsed;
        }
    }
    Ok(resp)
}

pub async fn list_models(provider: &str, base_url: &str, api_key: Option<&str>) -> Result<Vec<String>, String> {
    let client = http_client()?;
    match provider {
        "local" => {
            let root = crate::local_engine::resolve_storage_root(None);
            Ok(crate::local_engine::list_installed_models(&root))
        }
        "ollama" => {
            let clean = strip_slash(if base_url.trim().is_empty() {
                "http://127.0.0.1:11434"
            } else {
                base_url.trim()
            })
            .trim_end_matches("/v1")
            .to_string();
            let res = client
                .get(format!("{clean}/api/tags"))
                .send()
                .await
                .map_err(|e| format!("Ollama 연결 실패: {e}"))?;
            if !res.status().is_success() {
                return Err(format!("Ollama 응답 오류 ({})", res.status()));
            }
            let json: Value = res.json().await.map_err(|e| e.to_string())?;
            Ok(json["models"]
                .as_array()
                .map(|arr| {
                    arr.iter()
                        .filter_map(|m| m["name"].as_str().map(String::from))
                        .collect()
                })
                .unwrap_or_default())
        }
        "lmstudio" => {
            let clean = strip_slash(if base_url.trim().is_empty() {
                "http://127.0.0.1:1234/v1"
            } else {
                base_url.trim()
            });
            let res = client
                .get(format!("{clean}/models"))
                .send()
                .await
                .map_err(|e| format!("LM Studio 연결 실패: {e}"))?;
            if !res.status().is_success() {
                return Err(format!("LM Studio 응답 오류 ({})", res.status()));
            }
            let json: Value = res.json().await.map_err(|e| e.to_string())?;
            Ok(json["data"]
                .as_array()
                .map(|arr| {
                    arr.iter()
                        .filter_map(|m| m["id"].as_str().map(String::from))
                        .collect()
                })
                .unwrap_or_default())
        }
        "gemini" => {
            let key = api_key.unwrap_or("").trim();
            if key.is_empty() {
                return Ok(vec![
                    "gemini-2.5-flash".to_string(),
                    "gemini-2.5-pro".to_string(),
                    "gemini-2.0-flash".to_string(),
                ]);
            }
            let clean = strip_slash(if base_url.trim().is_empty() {
                "https://generativelanguage.googleapis.com/v1beta"
            } else {
                base_url.trim()
            });
            let res = client
                .get(format!("{clean}/models?key={key}"))
                .send()
                .await
                .map_err(|e| format!("Gemini 모델 조회 실패: {e}"))?;
            if !res.status().is_success() {
                return Err(format!("Gemini 모델 조회 오류 ({})", res.status()));
            }
            let json: Value = res.json().await.map_err(|e| e.to_string())?;
            let list: Vec<String> = json["models"]
                .as_array()
                .map(|arr| {
                    arr.iter()
                        .filter(|m| {
                            m["supportedGenerationMethods"]
                                .as_array()
                                .map(|ms| ms.iter().any(|x| x.as_str() == Some("generateContent")))
                                .unwrap_or(false)
                        })
                        .filter_map(|m| m["name"].as_str().map(|s| s.trim_start_matches("models/").to_string()))
                        .collect()
                })
                .unwrap_or_default();
            Ok(if list.is_empty() {
                vec!["gemini-2.5-flash".to_string(), "gemini-2.5-pro".to_string()]
            } else {
                list
            })
        }
        _ => {
            let clean = strip_slash(if base_url.trim().is_empty() {
                "https://api.openai.com/v1"
            } else {
                base_url.trim()
            });
            let mut rb = client.get(format!("{clean}/models"));
            if let Some(k) = api_key {
                if !k.trim().is_empty() {
                    rb = rb.bearer_auth(k.trim());
                }
            }
            let res = rb.send().await.map_err(|e| format!("모델 목록 조회 실패: {e}"))?;
            if !res.status().is_success() {
                return Err(format!("모델 목록 오류 ({})", res.status()));
            }
            let json: Value = res.json().await.map_err(|e| e.to_string())?;
            Ok(json["data"]
                .as_array()
                .map(|arr| {
                    arr.iter()
                        .filter_map(|m| m["id"].as_str().map(String::from))
                        .take(60)
                        .collect()
                })
                .unwrap_or_default())
        }
    }
}

pub async fn test_connection(provider: String, config: ProviderConfig) -> ConnectionTestResult {
    if provider == "local" {
        let st = crate::local_engine::get_local_engine_status().await;
        let msg = if st.installed_models.is_empty() {
            "Pokat 내장 AI 엔진 준비 대기 중 - 모델을 1클릭 설치하세요.".to_string()
        } else {
            format!(
                "Pokat 내장 AI 준비됨 ({}) - {}개 모델 설치됨",
                st.backend,
                st.installed_models.len()
            )
        };
        return ConnectionTestResult {
            ok: st.engine_installed || !st.installed_models.is_empty(),
            message: msg,
            models: Some(st.installed_models),
        };
    }
    if provider == "ollama" || provider == "lmstudio" {
        return match list_models(&provider, &config.base_url, Some(&config.api_key)).await {
            Ok(models) => {
                let label = if provider == "ollama" { "Ollama" } else { "LM Studio" };
                let msg = if models.is_empty() {
                    format!("{label} 서버 연결됨 - 모델을 아래에서 1클릭 설치하세요.")
                } else {
                    format!("{label} 연결 완료 - {}개 모델 준비됨", models.len())
                };
                ConnectionTestResult {
                    ok: true,
                    message: msg,
                    models: Some(models),
                }
            }
            Err(e) => ConnectionTestResult {
                ok: false,
                message: e,
                models: None,
            },
        };
    }

    let req = LLMChatRequest {
        request_id: None,
        provider,
        config,
        system_prompt: "Reply strictly with OK".to_string(),
        messages: vec![ChatMessage {
            id: "ping".to_string(),
            role: "user".to_string(),
            content: "ping".to_string(),
            image_base64: None,
            image_mime_type: None,
            tool_calls: None,
            tool_results: None,
        }],
        tools: vec![],
        temperature: Some(0.0),
        reasoning_effort: None,
    };
    match llm_chat(None, req).await {
        Ok(resp) => {
            let preview: String = resp.content.chars().take(24).collect();
            ConnectionTestResult {
                ok: true,
                message: format!("연결 완료 ({} - {preview})", resp.model_used),
                models: None,
            }
        }
        Err(e) => ConnectionTestResult {
            ok: false,
            message: e,
            models: None,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_llama_payload_sets_thinking_budget_and_pebble_prompt() {
        let msgs = vec![ChatMessage {
            id: "u1".into(),
            role: "user".into(),
            content: "안녕".into(),
            image_base64: None,
            image_mime_type: None,
            tool_calls: None,
            tool_results: None,
        }];
        let p_inst = build_local_llama_payload("pebble-pro", "base sys", &msgs, &[], 0.2, Some("instant"), false);
        assert_eq!(p_inst["chat_template_kwargs"]["enable_thinking"].as_bool(), Some(false));
        assert_eq!(p_inst["reasoning_effort"].as_str(), Some("none"));
        assert_eq!(p_inst["reasoning_budget_tokens"].as_i64(), Some(0));
        assert!(p_inst["messages"][0]["content"].as_str().unwrap_or("").contains("Pebble 1.0 Pro"));

        let p_high = build_local_llama_payload("pebble-ultra", "base sys", &msgs, &[], 0.2, Some("high"), false);
        assert_eq!(p_high["chat_template_kwargs"]["enable_thinking"].as_bool(), Some(true));
        assert_eq!(p_high["reasoning_effort"].as_str(), Some("high"));
        assert_eq!(p_high["reasoning_budget_tokens"].as_i64(), Some(4096));
        assert!(p_high["messages"][0]["content"].as_str().unwrap_or("").contains("Pebble 1.0 Ultra"));

        let p_chat = build_local_llama_payload("pebble-mini", "base sys", &msgs, &[], 0.2, Some("medium"), false);
        let chat_sys = p_chat["messages"][0]["content"].as_str().unwrap_or("");
        assert!(chat_sys.contains("Pebble 1.0 Mini"));
        assert!(!chat_sys.contains("system_control"));
        assert!(!chat_sys.contains("inspect_ui"));
        assert!(!chat_sys.contains("save_memory"));

        let dummy_tools = vec![ToolSchema {
            name: "inspect_ui".into(),
            description: "inspect".into(),
            parameters: json!({"type": "object", "properties": {}}),
        }];
        let p_agent = build_local_llama_payload("pebble-mini", "base sys", &msgs, &dummy_tools, 0.2, Some("medium"), false);
        let agent_sys = p_agent["messages"][0]["content"].as_str().unwrap_or("");
        assert!(agent_sys.contains("도구 호출 절제"));
        assert!(agent_sys.contains("inspect_ui"));
    }

    #[test]
    fn gemini_payload_preserves_thought_signature() {
        let msgs = vec![
            ChatMessage {
                id: "u1".into(),
                role: "user".into(),
                content: "화면 봐줘".into(),
                image_base64: None,
                image_mime_type: None,
                tool_calls: None,
                tool_results: None,
            },
            ChatMessage {
                id: "a1".into(),
                role: "assistant".into(),
                content: "".into(),
                image_base64: None,
                image_mime_type: None,
                tool_calls: Some(vec![ToolCall {
                    id: "c1".into(),
                    name: "capture_screen".into(),
                    args: json!({}),
                    thought_signature: Some("SIG_XYZ_123".into()),
                }]),
                tool_results: None,
            },
            ChatMessage {
                id: "t1".into(),
                role: "tool".into(),
                content: "".into(),
                image_base64: None,
                image_mime_type: None,
                tool_calls: None,
                tool_results: Some(vec![ToolResult {
                    call_id: "c1".into(),
                    name: "capture_screen".into(),
                    ok: true,
                    summary: "captured".into(),
                    data: None,
                    error: None,
                    image_base64: Some("QUJD".into()),
                    image_mime_type: Some("image/jpeg".into()),
                    command: None,
                    stdout: None,
                    stderr: None,
                    exit_code: None,
                    diff: None,
                }]),
            },
        ];
        let payload = build_gemini_payload("sys", &msgs, &[], 0.2);
        assert_eq!(
            payload["contents"][1]["parts"][0]["thoughtSignature"].as_str(),
            Some("SIG_XYZ_123")
        );
        assert_eq!(
            payload["contents"][2]["parts"][2]["inlineData"]["data"].as_str(),
            Some("QUJD")
        );
    }

    #[test]
    fn openai_payload_appends_screenshot_as_user_message() {
        let msgs = vec![
            ChatMessage {
                id: "a1".into(),
                role: "assistant".into(),
                content: "".into(),
                image_base64: None,
                image_mime_type: None,
                tool_calls: Some(vec![ToolCall {
                    id: "c1".into(),
                    name: "capture_screen".into(),
                    args: json!({}),
                    thought_signature: None,
                }]),
                tool_results: None,
            },
            ChatMessage {
                id: "t1".into(),
                role: "tool".into(),
                content: "".into(),
                image_base64: None,
                image_mime_type: None,
                tool_calls: None,
                tool_results: Some(vec![ToolResult {
                    call_id: "c1".into(),
                    name: "capture_screen".into(),
                    ok: true,
                    summary: "ok".into(),
                    data: None,
                    error: None,
                    image_base64: Some("QUJD".into()),
                    image_mime_type: Some("image/jpeg".into()),
                    command: None,
                    stdout: None,
                    stderr: None,
                    exit_code: None,
                    diff: None,
                }]),
            },
        ];
        let payload = build_openai_payload("qwen3-vl:8b", "sys", &msgs, &[], 0.2);
        assert_eq!(payload["messages"][2]["role"].as_str(), Some("tool"));
        assert_eq!(payload["messages"][3]["role"].as_str(), Some("user"));
        assert_eq!(
            payload["messages"][3]["content"][1]["image_url"]["url"].as_str(),
            Some("data:image/jpeg;base64,QUJD")
        );
    }

    #[test]
    fn reasoning_effort_mapping_works() {
        assert_eq!(map_ollama_reasoning_effort(Some("instant")), Some("none"));
        assert_eq!(map_ollama_reasoning_effort(Some("light")), Some("none"));
        assert_eq!(map_ollama_reasoning_effort(Some("low")), Some("low"));
        assert_eq!(map_ollama_reasoning_effort(Some("medium")), Some("medium"));
        assert_eq!(map_ollama_reasoning_effort(Some("high")), Some("high"));
        assert_eq!(map_ollama_reasoning_effort(None), None);
        assert_eq!(map_ollama_native_think(Some("instant")), (Some(false), 2048));
        assert_eq!(map_ollama_native_think(Some("light")), (Some(false), 2048));
        assert_eq!(map_ollama_native_think(Some("low")), (Some(true), 2048));
        assert_eq!(map_ollama_native_think(Some("medium")), (Some(true), 4096));
        assert_eq!(map_ollama_native_think(Some("high")), (Some(true), 8192));
    }

    #[test]
    fn pebble_pro_effort_routing_works() {
        assert_eq!(
            resolve_ollama_effective_model("pebble-pro", Some("instant")),
            ("pebble-pro".to_string(), None)
        );
        assert_eq!(
            resolve_ollama_effective_model("pebble-pro", Some("medium")),
            ("pebble-pro".to_string(), None)
        );
        let msgs = vec![ChatMessage {
            id: "u1".into(),
            role: "user".into(),
            content: "안녕".into(),
            image_base64: None,
            image_mime_type: None,
            tool_calls: None,
            tool_results: None,
        }];
        let inst_payload = build_ollama_payload(
            "pebble-pro",
            "sys",
            &msgs,
            &[],
            0.2,
            Some("instant"),
        );
        assert_eq!(inst_payload["think"].as_bool(), Some(false));
        assert_eq!(inst_payload["options"]["num_predict"].as_i64(), Some(2048));

        let think_payload = build_ollama_payload(
            "pebble-pro",
            "sys",
            &msgs,
            &[],
            0.2,
            Some("medium"),
        );
        assert_eq!(think_payload["think"].as_bool(), Some(true));
        assert_eq!(think_payload["options"]["num_predict"].as_i64(), Some(4096));
    }

    #[test]
    fn ollama_payload_sets_num_ctx_think_and_tool_name() {
        let msgs = vec![
            ChatMessage {
                id: "u1".into(),
                role: "user".into(),
                content: "내 PC 사양 확인해줘".into(),
                image_base64: None,
                image_mime_type: None,
                tool_calls: None,
                tool_results: None,
            },
            ChatMessage {
                id: "a1".into(),
                role: "assistant".into(),
                content: "".into(),
                image_base64: None,
                image_mime_type: None,
                tool_calls: Some(vec![ToolCall {
                    id: "c1".into(),
                    name: "run_terminal".into(),
                    args: json!({ "command": "systeminfo" }),
                    thought_signature: None,
                }]),
                tool_results: None,
            },
            ChatMessage {
                id: "t1".into(),
                role: "tool".into(),
                content: "".into(),
                image_base64: None,
                image_mime_type: None,
                tool_calls: None,
                tool_results: Some(vec![ToolResult {
                    call_id: "c1".into(),
                    name: "run_terminal".into(),
                    ok: true,
                    summary: "종료 코드 0".into(),
                    data: None,
                    error: None,
                    image_base64: None,
                    image_mime_type: None,
                    command: Some("systeminfo".into()),
                    stdout: Some("OS Name: Windows 11".into()),
                    stderr: Some("".into()),
                    exit_code: Some(0),
                    diff: None,
                }]),
            },
        ];
        let payload = build_ollama_payload("qwen3-vl:8b", "sys", &msgs, &[], 0.25, Some("medium"));
        assert_eq!(payload["options"]["num_ctx"].as_i64(), Some(16384));
        assert_eq!(payload["think"].as_bool(), Some(true));
        assert_eq!(payload["keep_alive"].as_str(), Some("60m"));
        assert_eq!(
            payload["messages"][2]["tool_calls"][0]["function"]["arguments"]["command"].as_str(),
            Some("systeminfo")
        );
        assert!(payload["messages"][2]["tool_calls"][0]["function"]["arguments"].is_object());
        assert_eq!(payload["messages"][3]["role"].as_str(), Some("tool"));
        assert_eq!(payload["messages"][3]["tool_name"].as_str(), Some("run_terminal"));
    }

    #[test]
    fn ollama_payload_attaches_raw_base64_images() {
        let msgs = vec![
            ChatMessage {
                id: "u1".into(),
                role: "user".into(),
                content: "화면 봐줘".into(),
                image_base64: Some("AAAA".into()),
                image_mime_type: Some("image/jpeg".into()),
                tool_calls: None,
                tool_results: None,
            },
            ChatMessage {
                id: "t1".into(),
                role: "tool".into(),
                content: "".into(),
                image_base64: None,
                image_mime_type: None,
                tool_calls: None,
                tool_results: Some(vec![ToolResult {
                    call_id: "c1".into(),
                    name: "capture_screen".into(),
                    ok: true,
                    summary: "ok".into(),
                    data: None,
                    error: None,
                    image_base64: Some("BBBB".into()),
                    image_mime_type: Some("image/jpeg".into()),
                    command: None,
                    stdout: None,
                    stderr: None,
                    exit_code: None,
                    diff: None,
                }]),
            },
        ];
        let payload = build_ollama_payload("qwen3-vl:8b", "sys", &msgs, &[], 0.25, Some("light"));
        assert_eq!(payload["think"].as_bool(), Some(false));
        assert_eq!(payload["messages"][1]["images"][0].as_str(), Some("AAAA"));
        assert_eq!(payload["messages"][2]["role"].as_str(), Some("tool"));
        assert_eq!(payload["messages"][2]["tool_name"].as_str(), Some("capture_screen"));
        assert_eq!(payload["messages"][3]["role"].as_str(), Some("user"));
        assert_eq!(payload["messages"][3]["images"][0].as_str(), Some("BBBB"));
    }

    #[test]
    fn tool_result_truncates_large_stdout() {
        let big = "가".repeat(9_500);
        let tr = ToolResult {
            call_id: "c1".into(),
            name: "run_terminal".into(),
            ok: true,
            summary: "ok".into(),
            data: None,
            error: None,
            image_base64: None,
            image_mime_type: None,
            command: Some("big".into()),
            stdout: Some(big),
            stderr: Some("오".repeat(4_500)),
            exit_code: Some(0),
            diff: None,
        };
        let v = format_tool_result_payload(&tr);
        let out = v["stdout"].as_str().unwrap();
        let err = v["stderr"].as_str().unwrap();
        assert!(out.contains("... [출력 일부 생략됨]"));
        assert!(out.chars().count() < 8_100);
        assert!(err.contains("... [출력 일부 생략됨]"));
        assert!(err.chars().count() < 4_100);
    }

    #[test]
    fn pebble_pro_uses_native_think_and_16k_ctx() {
        let msgs = vec![ChatMessage {
            id: "u1".into(),
            role: "user".into(),
            content: "안녕".into(),
            image_base64: None,
            image_mime_type: None,
            tool_calls: None,
            tool_results: None,
        }];
        let payload = build_ollama_payload("pebble-pro", "sys", &msgs, &[], 0.2, Some("medium"));
        assert_eq!(payload["options"]["num_ctx"].as_i64(), Some(16384));
        assert_eq!(payload["think"].as_bool(), Some(true));
        assert_eq!(payload["options"]["num_predict"].as_i64(), Some(4096));
    }

    #[test]
    fn pebble_lite_and_ultra_toggle_native_think() {
        let msgs = vec![ChatMessage {
            id: "u1".into(),
            role: "user".into(),
            content: "안녕".into(),
            image_base64: None,
            image_mime_type: None,
            tool_calls: None,
            tool_results: None,
        }];
        let lite_instant = build_ollama_payload("pebble-lite", "sys", &msgs, &[], 0.2, Some("instant"));
        assert_eq!(lite_instant["think"].as_bool(), Some(false));
        assert_eq!(lite_instant["options"]["num_predict"].as_i64(), Some(2048));

        let ultra_high = build_ollama_payload("pebble-ultra", "sys", &msgs, &[], 0.25, Some("high"));
        assert_eq!(ultra_high["think"].as_bool(), Some(true));
        assert_eq!(ultra_high["options"]["num_predict"].as_i64(), Some(8192));
    }

    #[test]
    fn ollama_payload_keeps_only_latest_two_screenshots() {
        let msgs: Vec<ChatMessage> = (1..=5)
            .map(|i| ChatMessage {
                id: format!("t{i}"),
                role: "tool".into(),
                content: "".into(),
                image_base64: None,
                image_mime_type: None,
                tool_calls: None,
                tool_results: Some(vec![ToolResult {
                    call_id: format!("c{i}"),
                    name: "capture_screen".into(),
                    ok: true,
                    summary: format!("cap {i}"),
                    data: None,
                    error: None,
                    image_base64: Some(format!("IMG{i}")),
                    image_mime_type: Some("image/jpeg".into()),
                    command: None,
                    stdout: None,
                    stderr: None,
                    exit_code: None,
                    diff: None,
                }]),
            })
            .collect();

        let payload = build_ollama_payload("pebble-pro", "sys", &msgs, &[], 0.2, Some("instant"));
        let img_msgs: Vec<String> = payload["messages"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|m| m.get("images").and_then(|arr| arr[0].as_str()).map(String::from))
            .collect();
        assert_eq!(img_msgs, vec!["IMG4".to_string(), "IMG5".to_string()]);
    }

    #[test]
    fn ollama_payload_skips_stale_mouse_click_preview_images() {
        let msgs = vec![
            ChatMessage {
                id: "t1".into(),
                role: "tool".into(),
                content: "".into(),
                image_base64: None,
                image_mime_type: None,
                tool_calls: None,
                tool_results: Some(vec![ToolResult {
                    call_id: "c1".into(),
                    name: "capture_screen".into(),
                    ok: true,
                    summary: "cap".into(),
                    data: None,
                    error: None,
                    image_base64: Some("CAP1".into()),
                    image_mime_type: Some("image/jpeg".into()),
                    command: None,
                    stdout: None,
                    stderr: None,
                    exit_code: None,
                    diff: None,
                }]),
            },
            ChatMessage {
                id: "t2".into(),
                role: "tool".into(),
                content: "".into(),
                image_base64: None,
                image_mime_type: None,
                tool_calls: None,
                tool_results: Some(vec![ToolResult {
                    call_id: "c2".into(),
                    name: "mouse_click".into(),
                    ok: true,
                    summary: "click".into(),
                    data: None,
                    error: None,
                    image_base64: Some("CAP1".into()),
                    image_mime_type: Some("image/jpeg".into()),
                    command: None,
                    stdout: None,
                    stderr: None,
                    exit_code: None,
                    diff: None,
                }]),
            },
        ];

        let payload = build_ollama_payload("pebble-pro", "sys", &msgs, &[], 0.2, Some("instant"));
        let img_msgs: Vec<String> = payload["messages"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|m| m.get("images").and_then(|arr| arr[0].as_str()).map(String::from))
            .collect();
        assert_eq!(img_msgs, vec!["CAP1".to_string()]);
        assert_eq!(payload["messages"].as_array().unwrap().len(), 4);
    }

    #[test]
    fn extracts_fallback_xml_tool_calls() {
        let tools = vec![ToolSchema {
            name: "play_youtube".into(),
            description: "play video".into(),
            parameters: json!({"type": "object", "properties": {"query": {"type": "string"}}}),
        }];
        let raw = "찾아보겠습니다.\n<tool_call>{\"name\":\"play_youtube\",\"arguments\":{\"query\":\"엔믹스 헤비 세레나데 뮤비\"}}</tool_call>\n<tool_call>{\"name\":\"unknown_tool\",\"arguments\":{}}</tool_call>";
        let (cleaned, calls) = extract_fallback_tool_calls(raw, &tools);
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].name, "play_youtube");
        assert_eq!(calls[0].args["query"].as_str(), Some("엔믹스 헤비 세레나데 뮤비"));
        assert!(!cleaned.contains("play_youtube"));
        assert!(cleaned.contains("찾아보겠습니다."));
    }

    #[test]
    fn compacts_old_tool_results_keeping_recent_two() {
        let msgs: Vec<ChatMessage> = (1..=4)
            .map(|i| ChatMessage {
                id: format!("t{i}"),
                role: "tool".into(),
                content: "".into(),
                image_base64: None,
                image_mime_type: None,
                tool_calls: None,
                tool_results: Some(vec![ToolResult {
                    call_id: format!("c{i}"),
                    name: "run_terminal".into(),
                    ok: true,
                    summary: format!("step {i}"),
                    data: None,
                    error: None,
                    image_base64: None,
                    image_mime_type: None,
                    command: Some(format!("echo {i}")),
                    stdout: Some(format!("VERBOSE_OUTPUT_{i}")),
                    stderr: None,
                    exit_code: Some(0),
                    diff: None,
                }]),
            })
            .collect();
        let payload = build_openai_payload("pebble-pro", "sys", &msgs, &[], 0.2);
        let arr = payload["messages"].as_array().unwrap();
        let m1 = arr[1]["content"].as_str().unwrap();
        let m2 = arr[2]["content"].as_str().unwrap();
        let m3 = arr[3]["content"].as_str().unwrap();
        let m4 = arr[4]["content"].as_str().unwrap();
        assert!(!m1.contains("VERBOSE_OUTPUT_1"));
        assert!(m1.contains("step 1"));
        assert!(!m2.contains("VERBOSE_OUTPUT_2"));
        assert!(m3.contains("VERBOSE_OUTPUT_3"));
        assert!(m4.contains("VERBOSE_OUTPUT_4"));
    }
}
