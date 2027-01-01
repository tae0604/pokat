mod clipboard_watch;
mod context_tracker;
mod files;
mod google_api;
mod hardware;
mod llm;
mod local_engine;
mod mail_proto;
mod oauth;
mod ollama_manager;
mod overlay;
mod pebble;
mod plugins;
mod power;
mod proactive;
mod projects;
mod remote;
mod routines;
mod secrets;
mod storage;
mod terminal;
mod updater;
mod watchers;
mod web;
mod uia_action;
mod win32;

use serde::Deserialize;
use serde_json::{json, Value};
use std::fs;
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::sync::atomic::{AtomicIsize, Ordering};
use std::time::Duration;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
static INSTANCE_MUTEX: AtomicIsize = AtomicIsize::new(0);

fn is_smoke_arg() -> bool {
    std::env::args().any(|a| a == "--smoke-screenshot")
}

fn acquire_single_instance_or_focus_existing() -> bool {
    use windows_sys::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS};
    use windows_sys::Win32::System::Threading::CreateMutexW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        FindWindowW, SetForegroundWindow, ShowWindow, SW_RESTORE, SW_SHOW,
    };

    let name: Vec<u16> = "Local\\PokatDesktopSingleInstanceMutex"
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    unsafe {
        let handle = CreateMutexW(std::ptr::null(), 0, name.as_ptr());
        if handle.is_null() {
            return true;
        }
        if GetLastError() == ERROR_ALREADY_EXISTS {
            let title: Vec<u16> = "Pokat"
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();
            let hwnd = FindWindowW(std::ptr::null(), title.as_ptr());
            if !hwnd.is_null() {
                ShowWindow(hwnd, SW_SHOW);
                ShowWindow(hwnd, SW_RESTORE);
                SetForegroundWindow(hwnd);
            }
            return false;
        }
        INSTANCE_MUTEX.store(handle as isize, Ordering::SeqCst);
        true
    }
}

fn sync_launch_at_login(enabled: bool) {
    if is_smoke_arg() {
        return;
    }
    if enabled {
        if let Ok(exe) = std::env::current_exe() {
            let val = format!("\"{}\"", exe.to_string_lossy());
            let _ = std::process::Command::new("reg.exe")
                .args([
                    "add",
                    r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
                    "/v",
                    "Pokat",
                    "/t",
                    "REG_SZ",
                    "/d",
                    &val,
                    "/f",
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .status();
        }
    } else {
        let _ = std::process::Command::new("reg.exe")
            .args([
                "delete",
                r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
                "/v",
                "Pokat",
                "/f",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .status();
    }
}

fn install_panic_cleanup_hook() {
    let prev = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        local_engine::stop_local_engine();
        overlay::shutdown();
        terminal::kill_all_terminal_runs();
        prev(info);
    }));
}

#[tauri::command]
fn get_app_version_cmd() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
fn remote_get_status_cmd() -> remote::RemoteServerStatus {
    remote::get_status()
}

#[tauri::command]
fn remote_update_config_cmd(enabled: bool, allow_control: bool) -> Result<remote::RemoteServerStatus, String> {
    remote::update_config(enabled, allow_control)
}

#[tauri::command]
fn remote_regenerate_pin_cmd() -> Result<remote::RemoteServerStatus, String> {
    remote::regenerate_pin()
}

#[tauri::command]
async fn update_check_cmd(feed_url: Option<String>) -> Result<updater::UpdateCheckResult, String> {
    updater::check_for_updates(feed_url).await
}

#[tauri::command]
async fn update_download_and_install_cmd(
    app: AppHandle,
    download_url: String,
    asset_name: String,
    sha256: Option<String>,
) -> Result<(), String> {
    updater::download_and_install_update(app, download_url, asset_name, sha256).await
}

#[tauri::command]
fn update_cancel_cmd() {
    updater::cancel_update();
}

fn log_action(app: &AppHandle, action: &str, detail: &str) {
    let _ = app.emit(
        "pokat:action-log",
        json!({
            "time": chrono::Utc::now().timestamp_millis(),
            "action": action,
            "detail": detail,
        }),
    );
}

fn toggle_main_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let visible = w.is_visible().unwrap_or(false);
        let focused = w.is_focused().unwrap_or(false);
        if visible && focused {
            let _ = w.hide();
        } else {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
        }
    }
}

fn trigger_stop_all(app: &AppHandle) {
    llm::cancel_active_llm();
    win32::trigger_emergency_stop();
    overlay::hide();
    terminal::kill_all_terminal_runs();
    let _ = app.emit("pokat:emergency-stop", json!({}));
    log_action(app, "긴급 정지", "모든 터미널 및 마우스/키보드 조작이 중단되었습니다.");
}

fn register_shortcuts(app: &AppHandle, settings: &Value) {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();

    let toggle_key = settings["hotkeyToggleDot"].as_str().unwrap_or("Alt+Space");
    for candidate in [toggle_key, "Alt+Space", "Ctrl+Shift+P"] {
        if candidate.trim().is_empty() {
            continue;
        }
        let app_h = app.clone();
        if gs
            .on_shortcut(candidate, move |_app, _sc, ev| {
                if ev.state() == ShortcutState::Pressed {
                    toggle_main_window(&app_h);
                }
            })
            .is_ok()
        {
            break;
        }
    }

    let stop_key = settings["hotkeyEmergencyStop"].as_str().unwrap_or("Ctrl+Alt+X");
    for candidate in [stop_key, "Ctrl+Alt+X", "Ctrl+Shift+X"] {
        if candidate.trim().is_empty() {
            continue;
        }
        let app_h = app.clone();
        if gs
            .on_shortcut(candidate, move |_app, _sc, ev| {
                if ev.state() == ShortcutState::Pressed {
                    trigger_stop_all(&app_h);
                }
            })
            .is_ok()
        {
            break;
        }
    }

    let app_act = app.clone();
    let _ = gs.on_shortcut("Ctrl+Alt+U", move |_app, _sc, ev| {
        if ev.state() == ShortcutState::Pressed {
            if let Some(w) = app_act.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
            let _ = app_act.emit("pokat:open-activity", json!({}));
        }
    });
}

// --- Window Commands ---

#[tauri::command]
fn win_minimize(app: AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.minimize();
    }
}

#[tauri::command]
fn win_maximize_toggle(app: AppHandle) -> bool {
    if let Some(w) = app.get_webview_window("main") {
        if w.is_maximized().unwrap_or(false) {
            let _ = w.unmaximize();
            return false;
        } else {
            let _ = w.maximize();
            return true;
        }
    }
    false
}

#[tauri::command]
fn win_is_maximized(app: AppHandle) -> bool {
    app.get_webview_window("main")
        .and_then(|w| w.is_maximized().ok())
        .unwrap_or(false)
}

#[tauri::command]
fn win_is_focused(app: AppHandle) -> bool {
    app.get_webview_window("main")
        .map(|w| {
            w.is_visible().unwrap_or(false)
                && !w.is_minimized().unwrap_or(false)
                && w.is_focused().unwrap_or(false)
        })
        .unwrap_or(false)
}

#[tauri::command]
fn win_close_tray(app: AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.hide();
    }
}

#[tauri::command]
fn win_quit(app: AppHandle) {
    local_engine::stop_local_engine();
    overlay::shutdown();
    terminal::kill_all_terminal_runs();
    app.exit(0);
}

#[tauri::command]
fn win_show_main(app: AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

// --- Storage Commands ---

#[tauri::command]
fn get_settings() -> Value {
    storage::load_settings()
}

#[tauri::command]
fn get_initial_theme() -> String {
    storage::load_settings()["theme"]
        .as_str()
        .unwrap_or("light")
        .to_string()
}

#[tauri::command]
fn save_settings(app: AppHandle, mut settings: Value) -> Result<Value, String> {
    let existing = storage::load_settings();
    if let Some(obj) = settings.as_object_mut() {
        if let Some(pin) = existing.get("remotePin").and_then(|v| v.as_str()) {
            if pin.len() == 6 && pin.chars().all(|c| c.is_ascii_digit()) {
                obj.insert("remotePin".to_string(), json!(pin));
            }
        }
        if let Some(tok) = existing.get("remoteToken").and_then(|v| v.as_str()) {
            if tok.len() >= 16 {
                obj.insert("remoteToken".to_string(), json!(tok));
            }
        }
    }
    let saved = storage::save_settings(settings)?;
    if saved.get("provider").and_then(|v| v.as_str()).unwrap_or("local") != "local" {
        local_engine::stop_local_engine();
    }
    if let Some(enabled) = saved.get("launchAtLogin").and_then(|v| v.as_bool()) {
        sync_launch_at_login(enabled);
    }
    register_shortcuts(&app, &saved);
    let theme = saved["theme"].as_str().unwrap_or("light");
    let _ = app.emit("pokat:theme-change", theme);
    Ok(saved)
}

#[tauri::command]
fn get_threads() -> Value {
    storage::load_threads()
}

#[tauri::command]
fn save_threads(threads: Value) -> Result<(), String> {
    storage::save_threads(threads)
}

#[tauri::command]
fn get_routines() -> Value {
    storage::load_routines()
}

#[tauri::command]
fn save_routines(app: AppHandle, routines: Value) -> Result<(), String> {
    storage::save_routines(routines.clone())?;
    let _ = app.emit("pokat:routines-updated", routines);
    Ok(())
}

#[tauri::command]
fn upsert_routine_cmd(app: AppHandle, routine: Value) -> Result<Value, String> {
    let next = storage::upsert_routine_entry(routine)?;
    let _ = app.emit("pokat:routines-updated", next.clone());
    Ok(next)
}

#[tauri::command]
fn toggle_routine_cmd(app: AppHandle, id_or_name: String, enabled: bool) -> Result<Value, String> {
    let res = storage::toggle_routine_entry(&id_or_name, enabled)?;
    if res["ok"].as_bool() == Some(true) {
        let _ = app.emit("pokat:routines-updated", res["routines"].clone());
    }
    Ok(res)
}

#[tauri::command]
fn delete_routine_cmd(app: AppHandle, id_or_name: String) -> Result<Value, String> {
    let res = storage::delete_routine_entry(&id_or_name)?;
    if res["ok"].as_bool() == Some(true) {
        let _ = app.emit("pokat:routines-updated", res["routines"].clone());
    }
    Ok(res)
}

#[tauri::command]
fn get_activity_cmd() -> Value {
    storage::load_activity()
}

#[tauri::command]
fn append_activity_cmd(
    app: AppHandle,
    kind: String,
    title: String,
    summary: String,
    status: String,
    read: Option<bool>,
    routine_id: Option<String>,
) -> Result<Value, String> {
    let next = storage::append_activity_item(
        &kind,
        &title,
        &summary,
        &status,
        read.unwrap_or(false),
        routine_id,
    )?;
    let _ = app.emit("pokat:activity-updated", next.clone());
    Ok(next)
}

#[tauri::command]
fn mark_all_activity_read_cmd(app: AppHandle) -> Result<Value, String> {
    let next = storage::mark_all_activity_read()?;
    let _ = app.emit("pokat:activity-updated", next.clone());
    Ok(next)
}

#[tauri::command]
fn clear_activity_cmd(app: AppHandle) -> Result<(), String> {
    storage::clear_activity()?;
    let _ = app.emit("pokat:activity-updated", json!([]));
    Ok(())
}

#[tauri::command]
fn get_action_items_cmd() -> Value {
    storage::load_action_items()
}

#[tauri::command]
fn upsert_action_item_cmd(app: AppHandle, item: Value) -> Result<Value, String> {
    let next = storage::upsert_action_item_entry(item)?;
    let _ = app.emit("pokat:action-items-updated", next.clone());
    Ok(next)
}

#[tauri::command]
fn toggle_action_item_cmd(
    app: AppHandle,
    id_or_title: String,
    status: String,
) -> Result<Value, String> {
    let res = storage::toggle_action_item_entry(&id_or_title, &status)?;
    if res["ok"].as_bool() == Some(true) {
        let _ = app.emit("pokat:action-items-updated", res["items"].clone());
    }
    Ok(res)
}

#[tauri::command]
fn delete_action_item_cmd(app: AppHandle, id_or_title: String) -> Result<Value, String> {
    let res = storage::delete_action_item_entry(&id_or_title)?;
    if res["ok"].as_bool() == Some(true) {
        let _ = app.emit("pokat:action-items-updated", res["items"].clone());
    }
    Ok(res)
}

#[tauri::command]
fn get_notes_cmd() -> Value {
    storage::load_notes()
}

#[tauri::command]
fn upsert_note_cmd(app: AppHandle, note: Value) -> Result<Value, String> {
    let next = storage::upsert_note_entry(note)?;
    let _ = app.emit("pokat:notes-updated", next.clone());
    Ok(next)
}

#[tauri::command]
fn delete_note_cmd(app: AppHandle, id_or_title: String) -> Result<Value, String> {
    let res = storage::delete_note_entry(&id_or_title)?;
    if res["ok"].as_bool() == Some(true) {
        let _ = app.emit("pokat:notes-updated", res["notes"].clone());
    }
    Ok(res)
}

#[tauri::command]
fn get_watchers_cmd() -> Value {
    storage::load_watchers()
}

#[tauri::command]
fn upsert_watcher_cmd(app: AppHandle, watcher: Value) -> Result<Value, String> {
    let next = storage::upsert_watcher_entry(watcher)?;
    let _ = app.emit("pokat:watchers-updated", next.clone());
    Ok(next)
}

#[tauri::command]
fn toggle_watcher_cmd(
    app: AppHandle,
    id_or_name: String,
    enabled: bool,
) -> Result<Value, String> {
    let res = storage::toggle_watcher_entry(&id_or_name, enabled)?;
    if res["ok"].as_bool() == Some(true) {
        let _ = app.emit("pokat:watchers-updated", res["watchers"].clone());
    }
    Ok(res)
}

#[tauri::command]
fn delete_watcher_cmd(app: AppHandle, id_or_name: String) -> Result<Value, String> {
    let res = storage::delete_watcher_entry(&id_or_name)?;
    if res["ok"].as_bool() == Some(true) {
        let _ = app.emit("pokat:watchers-updated", res["watchers"].clone());
    }
    Ok(res)
}

#[tauri::command]
async fn run_heartbeat_now_cmd(app: AppHandle) -> Result<Value, String> {
    tokio::task::spawn_blocking(move || proactive::run_heartbeat_sweep(Some(&app), true))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn get_plugins_cmd() -> Value {
    Value::Array(plugins::list_plugins_with_status())
}

#[tauri::command]
fn save_plugin_config_cmd(
    app: AppHandle,
    plugin_id: String,
    enabled: bool,
    config: Value,
    secrets: Option<Value>,
    clear_secrets: Option<Vec<String>>,
) -> Result<Value, String> {
    let next = Value::Array(plugins::save_plugin_config(
        &plugin_id,
        enabled,
        config,
        secrets,
        clear_secrets,
    )?);
    let _ = app.emit("pokat:plugins-updated", next.clone());
    Ok(next)
}

#[tauri::command]
async fn test_plugin_cmd(app: AppHandle, plugin_id: String) -> Result<Value, String> {
    let res = plugins::test_plugin(&plugin_id).await;
    let _ = app.emit(
        "pokat:plugins-updated",
        Value::Array(plugins::list_plugins_with_status()),
    );
    Ok(res)
}

#[tauri::command]
async fn execute_plugin_action_cmd(
    plugin_id: String,
    action: String,
    params: Option<Value>,
) -> Result<Value, String> {
    Ok(plugins::execute_plugin_action(&plugin_id, &action, params.unwrap_or_else(|| json!({}))).await)
}

#[tauri::command]
async fn sync_plugins_now_cmd(app: AppHandle, plugin_id: Option<String>) -> Result<Value, String> {
    Ok(plugins::sync_plugins_now(&app, plugin_id.as_deref()).await)
}

#[tauri::command]
async fn discover_local_plugins_cmd() -> Result<Value, String> {
    tokio::task::spawn_blocking(|| Value::Array(plugins::discover_local_plugins()))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn connect_plugin_cmd(
    app: AppHandle,
    plugin_id: String,
    config: Value,
    secrets: Option<Value>,
    clear_secrets: Option<Vec<String>>,
    import_gh_cli: Option<bool>,
) -> Result<Value, String> {
    plugins::connect_plugin_one_click(
        &app,
        &plugin_id,
        config,
        secrets,
        clear_secrets,
        import_gh_cli.unwrap_or(false),
    )
    .await
}

#[tauri::command]
async fn quick_connect_plugin_cmd(app: AppHandle, raw: String) -> Result<Value, String> {
    plugins::quick_connect_input(&app, &raw).await
}

#[tauri::command]
async fn fetch_plugin_options_cmd(plugin_id: String) -> Result<Value, String> {
    plugins::fetch_plugin_options(&plugin_id).await
}

#[tauri::command]
async fn oauth_get_broker_status_cmd() -> Value {
    oauth::get_oauth_broker_status().await
}

#[tauri::command]
async fn oauth_start_login_cmd(
    app: AppHandle,
    plugin_id: String,
    provider: String,
) -> Result<Value, String> {
    oauth::start_oauth_login(&app, &plugin_id, &provider).await
}

#[tauri::command]
fn oauth_cancel_login_cmd() {
    oauth::cancel_oauth_login();
}

#[tauri::command]
fn oauth_disconnect_account_cmd(
    app: AppHandle,
    plugin_id: String,
    account_id: String,
) -> Result<Value, String> {
    oauth::disconnect_oauth_account(&plugin_id, &account_id)?;
    let next = Value::Array(plugins::list_plugins_with_status());
    let _ = app.emit("pokat:plugins-updated", next.clone());
    Ok(next)
}

#[tauri::command]
fn oauth_save_local_config_cmd(
    broker_url: Option<String>,
    google_client_id: Option<String>,
    google_client_secret: Option<String>,
) -> Result<Value, String> {
    oauth::save_local_oauth_config(broker_url, google_client_id, google_client_secret)
}

#[tauri::command]
fn get_automation_rules_cmd() -> Value {
    storage::load_automation_rules()
}

#[tauri::command]
fn upsert_automation_rule_cmd(app: AppHandle, rule: Value) -> Result<Value, String> {
    let next = storage::upsert_automation_rule_entry(rule)?;
    let _ = app.emit("pokat:automation-rules-updated", next.clone());
    Ok(next)
}

#[tauri::command]
fn toggle_automation_rule_cmd(
    app: AppHandle,
    id_or_name: String,
    enabled: bool,
) -> Result<Value, String> {
    let res = storage::toggle_automation_rule_entry(&id_or_name, enabled)?;
    if res["ok"].as_bool() == Some(true) {
        let _ = app.emit("pokat:automation-rules-updated", res["rules"].clone());
    }
    Ok(res)
}

#[tauri::command]
fn delete_automation_rule_cmd(app: AppHandle, id_or_name: String) -> Result<Value, String> {
    let res = storage::delete_automation_rule_entry(&id_or_name)?;
    if res["ok"].as_bool() == Some(true) {
        let _ = app.emit("pokat:automation-rules-updated", res["rules"].clone());
    }
    Ok(res)
}

#[tauri::command]
fn get_calendar_events_cmd() -> Value {
    storage::load_calendar_events()
}

#[tauri::command]
fn upsert_calendar_event_cmd(event: Value) -> Result<Value, String> {
    storage::upsert_calendar_event_entry(event)
}

#[tauri::command]
fn delete_calendar_event_cmd(id_or_title: String) -> Result<Value, String> {
    storage::delete_calendar_event_entry(&id_or_title)
}

#[tauri::command]
fn get_power_status_cmd() -> Value {
    let settings = storage::load_settings();
    power::current_power_status(&settings)
}

#[tauri::command]
fn unload_local_engine_now_cmd(app: AppHandle) -> Result<(), String> {
    local_engine::stop_local_engine();
    let _ = app.emit(
        "pokat:local-engine-unloaded",
        json!({
            "reason": "manual",
            "freedAt": chrono::Utc::now().timestamp_millis(),
        }),
    );
    Ok(())
}

#[tauri::command]
fn get_pc_history_cmd(hours: Option<f64>, query: Option<String>) -> Value {
    context_tracker::query_pc_history(hours, query)
}

#[tauri::command]
fn clear_pc_history_cmd() -> Result<(), String> {
    storage::save_pc_history(json!([]))
}

#[tauri::command]
async fn pick_folder(app: AppHandle) -> Option<String> {
    let folder = app.dialog().file().blocking_pick_folder()?;
    folder.into_path().ok().map(|p| p.to_string_lossy().to_string())
}

// --- Hardware & Local AI (Ollama) Commands ---

#[tauri::command]
async fn get_hardware_profile_cmd() -> Result<hardware::HardwareProfile, String> {
    tokio::task::spawn_blocking(hardware::detect_hardware_profile)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn ollama_get_status_cmd(base_url: Option<String>) -> ollama_manager::OllamaStatus {
    ollama_manager::get_ollama_status(base_url).await
}

#[tauri::command]
async fn ollama_bootstrap_cmd(
    app: AppHandle,
    target_model: Option<String>,
    storage_dir: Option<String>,
    base_url: Option<String>,
) -> Result<ollama_manager::OllamaStatus, String> {
    ollama_manager::bootstrap_local_ai(app, target_model, storage_dir, base_url).await
}

#[tauri::command]
fn ollama_cancel_bootstrap_cmd() {
    ollama_manager::cancel_bootstrap();
}

#[tauri::command]
async fn ollama_delete_model_cmd(base_url: String, model: String) -> Result<(), String> {
    ollama_manager::delete_ollama_model(&base_url, &model).await
}

// --- Built-in Standalone Local Engine (llama-server) Commands ---

#[tauri::command]
async fn local_engine_get_status_cmd() -> local_engine::LocalEngineStatus {
    local_engine::get_local_engine_status().await
}

#[tauri::command]
async fn local_engine_bootstrap_cmd(
    app: AppHandle,
    target_model: Option<String>,
    storage_dir: Option<String>,
) -> Result<local_engine::LocalEngineStatus, String> {
    local_engine::bootstrap_local_engine(Some(&app), target_model, storage_dir, true).await
}

#[tauri::command]
fn local_engine_cancel_bootstrap_cmd() {
    local_engine::cancel_bootstrap();
}

#[tauri::command]
fn local_engine_stop_cmd() {
    local_engine::stop_local_engine();
}

#[tauri::command]
fn local_engine_delete_model_cmd(model: String) -> Result<(), String> {
    let root = local_engine::resolve_storage_root(None);
    local_engine::delete_local_model(&root, &model)
}

#[tauri::command]
async fn local_engine_import_gguf_cmd(
    app: AppHandle,
    storage_dir: Option<String>,
) -> Result<Option<String>, String> {
    let picked = app
        .dialog()
        .file()
        .add_filter("GGUF Model", &["gguf"])
        .blocking_pick_file();
    let Some(fp) = picked else {
        return Ok(None);
    };
    let path = fp.into_path().map_err(|e| e.to_string())?;
    let root = local_engine::resolve_storage_root(storage_dir.as_deref());
    let slug = tokio::task::spawn_blocking(move || local_engine::import_local_gguf(&root, &path))
        .await
        .map_err(|e| e.to_string())??;
    Ok(Some(slug))
}

// --- LLM Commands ---

#[tauri::command]
async fn llm_chat_cmd(app: AppHandle, req: llm::LLMChatRequest) -> Result<llm::LLMChatResponse, String> {
    llm::llm_chat(Some(&app), req).await
}

#[tauri::command]
async fn llm_test_cmd(provider: String, config: llm::ProviderConfig) -> llm::ConnectionTestResult {
    llm::test_connection(provider, config).await
}

#[tauri::command]
async fn llm_list_models_cmd(
    provider: String,
    base_url: String,
    api_key: Option<String>,
) -> Result<Vec<String>, String> {
    llm::list_models(&provider, &base_url, api_key.as_deref()).await
}

// --- Terminal Commands ---

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TerminalRunArgs {
    run_id: String,
    command: String,
    cwd: Option<String>,
    timeout_sec: Option<u64>,
}

#[tauri::command]
async fn term_run(app: AppHandle, args: TerminalRunArgs) -> terminal::TerminalRunResult {
    log_action(&app, "터미널", &args.command);
    terminal::run_terminal_command(Some(&app), args.run_id, args.command, args.cwd, args.timeout_sec).await
}

#[tauri::command]
fn term_kill(run_id: String) -> bool {
    terminal::kill_terminal_run(&run_id)
}

#[tauri::command]
fn term_kill_all() {
    terminal::kill_all_terminal_runs();
}

#[tauri::command]
fn term_classify(command: String) -> String {
    terminal::classify_command_risk(&command).to_string()
}

// --- Screen & Win32 Commands ---

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct CaptureOpts {
    hide_pokat: Option<bool>,
    restore_after: Option<bool>,
    max_width: Option<u32>,
    draw_grid: Option<bool>,
}

#[tauri::command]
async fn capture_screen_cmd(
    app: AppHandle,
    opts: Option<CaptureOpts>,
) -> Result<win32::ScreenCaptureResult, String> {
    let settings = storage::load_settings();
    let opts = opts.unwrap_or_default();
    let should_hide = opts
        .hide_pokat
        .unwrap_or_else(|| settings["hideMainOnCapture"].as_bool().unwrap_or(true));
    let restore_after = opts.restore_after.unwrap_or(true);
    let max_w = opts.max_width.unwrap_or(960);
    let draw_grid = opts
        .draw_grid
        .unwrap_or_else(|| settings["sendCoordGrid"].as_bool().unwrap_or(true));

    let main_win = app.get_webview_window("main");
    let was_main = main_win.as_ref().and_then(|w| w.is_visible().ok()).unwrap_or(false);

    if should_hide {
        if was_main {
            if let Some(w) = &main_win {
                let _ = w.hide();
            }
            overlay::show("화면 확인 중");
        }
        tokio::time::sleep(Duration::from_millis(55)).await;
    }

    let temp_hid = overlay::temporarily_hide_for_capture();
    let res = tokio::task::spawn_blocking(move || win32::capture_screen_jpeg(max_w, draw_grid))
        .await
        .map_err(|e| e.to_string())?;
    if temp_hid {
        overlay::restore_after_capture();
    }

    if should_hide && was_main && restore_after {
        overlay::hide();
        if let Some(w) = &main_win {
            let _ = w.show();
        }
    }

    res
}

#[tauri::command]
fn set_computer_control_overlay_cmd(active: bool, detail: Option<String>) {
    if active {
        overlay::show(detail.as_deref().unwrap_or("컴퓨터 조작 준비 중"));
    } else {
        overlay::hide();
    }
}

#[tauri::command]
fn list_windows_cmd() -> Vec<win32::WindowInfo> {
    win32::list_visible_windows()
}

#[tauri::command]
fn focus_window_cmd(app: AppHandle, title_contains: String) -> Value {
    let res = win32::focus_window(&title_contains);
    let detail = if res["ok"].as_bool().unwrap_or(false) {
        res["title"].as_str().unwrap_or("").to_string()
    } else {
        format!("찾지 못함: {title_contains}")
    };
    log_action(&app, "창 전환", &detail);
    res
}

#[tauri::command]
fn close_window_cmd(app: AppHandle, title_contains: String) -> Value {
    let res = win32::close_window(&title_contains);
    let detail = if res["ok"].as_bool().unwrap_or(false) {
        res["title"].as_str().unwrap_or("").to_string()
    } else {
        format!("찾지 못함: {title_contains}")
    };
    log_action(&app, "창 닫기", &detail);
    res
}

#[tauri::command]
fn open_app_cmd(app: AppHandle, target: String, args: Option<String>) -> Result<String, String> {
    let launched = win32::open_app_or_url(&target, args.as_deref())?;
    log_action(&app, "앱 실행", &launched);
    Ok(launched)
}

#[tauri::command]
async fn inspect_ui_cmd(
    window_title: Option<String>,
    filter: Option<String>,
    max_items: Option<usize>,
) -> Result<win32::UiInspectResult, String> {
    tokio::task::spawn_blocking(move || {
        win32::inspect_foreground_ui(
            window_title.as_deref(),
            filter.as_deref(),
            max_items.unwrap_or(50),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn clipboard_read_cmd() -> Result<String, String> {
    tokio::task::spawn_blocking(win32::clipboard_read)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn clipboard_write_cmd(app: AppHandle, text: String) -> Result<(), String> {
    let preview: String = text.chars().take(36).collect();
    log_action(&app, "클립보드 복사", &preview);
    tokio::task::spawn_blocking(move || win32::clipboard_write(&text))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn get_memories_cmd() -> Value {
    storage::load_memories()
}

#[tauri::command]
fn save_memories_cmd(memories: Value) -> Result<(), String> {
    storage::save_memories(memories)
}

#[tauri::command]
fn upsert_memory_cmd(
    app: AppHandle,
    category: String,
    content: String,
    tags: Option<Vec<String>>,
) -> Result<Value, String> {
    let saved = storage::upsert_memory_entry(&category, &content, tags.unwrap_or_default())?;
    log_action(&app, "기억 저장", &content);
    Ok(saved)
}

#[tauri::command]
fn delete_memory_cmd(id_or_query: String) -> Result<Value, String> {
    storage::delete_memory_entry(&id_or_query)
}

#[tauri::command]
async fn web_search_cmd(
    query: String,
    max_results: Option<usize>,
) -> Result<Vec<web::WebSearchResult>, String> {
    web::web_search(&query, max_results.unwrap_or(5)).await
}

#[tauri::command]
async fn web_fetch_cmd(
    url: String,
    max_chars: Option<usize>,
) -> Result<web::WebFetchResult, String> {
    web::web_fetch(&url, max_chars.unwrap_or(6000)).await
}

#[tauri::command]
async fn youtube_search_cmd(
    query: String,
    max_results: Option<usize>,
) -> Result<Vec<web::YouTubeVideoResult>, String> {
    web::youtube_search(&query, max_results.unwrap_or(8)).await
}

#[tauri::command]
async fn play_youtube_cmd(
    app: AppHandle,
    query: String,
    browser: Option<String>,
) -> Result<Value, String> {
    let videos = web::youtube_search(&query, 8).await.unwrap_or_default();
    let target_browser = browser.as_deref().map(str::trim).filter(|s| !s.is_empty());

    if let Some(best) = web::pick_best_youtube_video(&query, &videos).cloned() {
        let launched = if let Some(br) = target_browser {
            win32::open_app_or_url(br, Some(&best.url))?
        } else {
            win32::open_app_or_url(&best.url, None)?
        };
        log_action(&app, "유튜브 재생", &best.title);
        let top5: Vec<web::YouTubeVideoResult> = videos.into_iter().take(5).collect();
        return Ok(json!({
            "video": best,
            "results": top5,
            "launched": launched,
            "fallbackSearch": false,
        }));
    }

    let fallback_url = web::build_browser_search_url(&query, "youtube")?;
    let launched = if let Some(br) = target_browser {
        win32::open_app_or_url(br, Some(&fallback_url))?
    } else {
        win32::open_app_or_url(&fallback_url, None)?
    };
    log_action(&app, "유튜브 검색", &query);
    Ok(json!({
        "video": Value::Null,
        "results": [],
        "launched": launched,
        "fallbackSearch": true,
    }))
}

#[tauri::command]
async fn browser_search_cmd(
    app: AppHandle,
    query: String,
    site: Option<String>,
    browser: Option<String>,
) -> Result<Value, String> {
    let site_label = site.as_deref().unwrap_or("google").trim();
    let site_final = if site_label.is_empty() { "google" } else { site_label };
    let url = web::build_browser_search_url(&query, site_final)?;
    let target_browser = browser.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let launched = if let Some(br) = target_browser {
        win32::open_app_or_url(br, Some(&url))?
    } else {
        win32::open_app_or_url(&url, None)?
    };
    log_action(&app, "브라우저 검색", &format!("{site_final}: {query}"));
    Ok(json!({
        "url": url,
        "site": site_final,
        "launched": launched,
    }))
}

#[tauri::command]
async fn system_control_cmd(app: AppHandle, action: String) -> Result<String, String> {
    let msg = win32::system_control(&action).await?;
    log_action(&app, "시스템 제어", &action);
    Ok(msg)
}

#[tauri::command]
async fn send_notification_cmd(app: AppHandle, title: String, message: String) -> Result<(), String> {
    log_action(&app, "알림", &title);
    tokio::task::spawn_blocking(move || win32::send_notification(&title, &message))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn get_cursor_pos_cmd() -> win32::CursorPosition {
    win32::get_cursor_position()
}

#[tauri::command]
async fn mouse_move_cmd(app: AppHandle, x: f64, y: f64, mode: Option<String>) -> Result<Value, String> {
    log_action(&app, "커서 이동", &format!("({x}, {y})"));
    win32::mouse_move(x, y, mode.as_deref().unwrap_or("normalized_1000")).await
}

#[tauri::command]
async fn mouse_click_cmd(
    app: AppHandle,
    x: f64,
    y: f64,
    button: Option<String>,
    double_click: Option<bool>,
    mode: Option<String>,
) -> Result<Value, String> {
    let btn = button.as_deref().unwrap_or("left");
    let dbl = double_click.unwrap_or(false);
    log_action(
        &app,
        "클릭",
        &format!("{}{btn} ({x}, {y})", if dbl { "더블 " } else { "" }),
    );
    win32::mouse_click(x, y, btn, dbl, mode.as_deref().unwrap_or("normalized_1000")).await
}

#[tauri::command]
async fn mouse_drag_cmd(
    app: AppHandle,
    from_x: f64,
    from_y: f64,
    to_x: f64,
    to_y: f64,
    mode: Option<String>,
) -> Result<Value, String> {
    log_action(&app, "드래그", &format!("({from_x}, {from_y}) → ({to_x}, {to_y})"));
    win32::mouse_drag(from_x, from_y, to_x, to_y, mode.as_deref().unwrap_or("normalized_1000")).await
}

#[tauri::command]
async fn mouse_scroll_cmd(
    app: AppHandle,
    delta_y: f64,
    x: Option<f64>,
    y: Option<f64>,
    mode: Option<String>,
) -> Result<Value, String> {
    log_action(&app, "스크롤", &format!("{delta_y}"));
    win32::mouse_scroll(delta_y, x, y, mode.as_deref().unwrap_or("normalized_1000")).await
}

#[tauri::command]
async fn keyboard_type_cmd(app: AppHandle, text: String, press_enter: Option<bool>) -> Result<Value, String> {
    let pe = press_enter.unwrap_or(false);
    let preview: String = text.chars().take(40).collect();
    log_action(&app, "타이핑", &format!("{preview}{}", if pe { " ↵" } else { "" }));
    win32::keyboard_type(&text, pe).await
}

#[tauri::command]
async fn keyboard_hotkey_cmd(app: AppHandle, keys: Vec<String>) -> Result<Value, String> {
    log_action(&app, "단축키", &keys.join("+"));
    win32::keyboard_hotkey(keys).await
}

#[tauri::command]
fn emergency_stop_cmd(app: AppHandle) {
    trigger_stop_all(&app);
}

#[tauri::command]
fn clear_emergency_stop_cmd() {
    win32::clear_emergency_stop();
}

// --- Files Commands ---

#[tauri::command]
fn files_list(dir_path: String) -> Result<Vec<files::FileEntry>, String> {
    files::list_directory(&dir_path)
}

#[tauri::command]
fn files_read(
    file_path: String,
    start_line: Option<usize>,
    end_line: Option<usize>,
) -> Result<files::FileReadResult, String> {
    files::read_text_file(&file_path, start_line, end_line)
}

#[tauri::command]
fn files_write(app: AppHandle, file_path: String, content: String) -> Result<files::FileWriteResult, String> {
    log_action(&app, "파일 저장", &file_path);
    files::write_text_file(&file_path, &content)
}

#[tauri::command]
fn files_search(root_dir: String, query: String) -> Vec<files::SearchMatch> {
    files::search_files(&root_dir, &query)
}

#[tauri::command]
fn get_system_telemetry_cmd() -> proactive::SystemTelemetry {
    proactive::read_system_telemetry()
}

#[tauri::command]
fn get_live_system_specs_cmd() -> Value {
    hardware::read_live_system_specs()
}

#[tauri::command]
fn get_clipboard_history_cmd() -> Vec<clipboard_watch::ClipboardHistoryItem> {
    clipboard_watch::get_clipboard_history()
}

#[tauri::command]
fn clear_clipboard_history_cmd() {
    clipboard_watch::clear_clipboard_history();
}

#[tauri::command]
fn is_smoke_mode_cmd() -> bool {
    std::env::args().any(|a| a == "--smoke-screenshot")
}

#[tauri::command]
fn smoke_signal_ready(_kind: String) {}

fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let toggle_item =
        MenuItem::with_id(app, "toggle_main", "Pokat 열기 / 숨기기 (Alt+Space)", true, None::<&str>)?;
    let activity_item =
        MenuItem::with_id(app, "open_activity", "활동 및 예약 열기 (Ctrl+Alt+U)", true, None::<&str>)?;
    let pause_item =
        MenuItem::with_id(app, "toggle_dot_pause", "백그라운드 일시 중지 / 재개", true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let stop_item = MenuItem::with_id(app, "stop", "긴급 정지 (Ctrl+Alt+X)", true, None::<&str>)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "quit", "완전 종료", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[&toggle_item, &activity_item, &pause_item, &sep1, &stop_item, &sep2, &quit_item],
    )?;

    let icon_bytes = include_bytes!("../icons/32x32.png");
    let icon = tauri::image::Image::from_bytes(icon_bytes)?;

    TrayIconBuilder::new()
        .icon(icon)
        .tooltip("Pokat — 내 Windows 로컬 AI 비서")
        .menu(&menu)
        .on_menu_event(|app, ev| match ev.id().as_ref() {
            "toggle_main" => toggle_main_window(app),
            "open_activity" => {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.unminimize();
                    let _ = w.show();
                    let _ = w.set_focus();
                }
                let _ = app.emit("pokat:open-activity", json!({}));
            }
            "toggle_dot_pause" => {
                let mut settings = storage::load_settings();
                let next_paused = !settings["dotPaused"].as_bool().unwrap_or(false);
                if let Some(obj) = settings.as_object_mut() {
                    obj.insert("dotPaused".to_string(), json!(next_paused));
                }
                let _ = storage::save_settings(settings);
                let _ = app.emit("pokat:dot-pause-toggled", next_paused);
                log_action(
                    app,
                    "Pokat 상태",
                    if next_paused {
                        "백그라운드 실행이 일시 중지되었습니다."
                    } else {
                        "백그라운드 실행이 재개되었습니다."
                    },
                );
            }
            "stop" => trigger_stop_all(app),
            "quit" => {
                local_engine::stop_local_engine();
                overlay::shutdown();
                terminal::kill_all_terminal_runs();
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, ev| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = ev
            {
                toggle_main_window(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

fn capture_window_to_file(win: &WebviewWindow, out_path: &PathBuf) -> Result<(), String> {
    let pos = win.outer_position().map_err(|e| e.to_string())?;
    let size = win.outer_size().map_err(|e| e.to_string())?;
    let png = win32::capture_rect_png(pos.x, pos.y, size.width as i32, size.height as i32)?;
    fs::write(out_path, png).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn run() {
    install_panic_cleanup_hook();

    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--remote-server-only") {
        remote::run_standalone_remote_server();
        return;
    }
    if let Some(pair) = args.windows(2).find(|w| w[0] == "--verify-local-engine") {
        let code = local_engine::run_verify_local_engine_cli(&pair[1]);
        std::process::exit(code);
    }
    let smoke_dir = args
        .windows(2)
        .find(|w| w[0] == "--smoke-screenshot")
        .map(|w| PathBuf::from(&w[1]));

    if smoke_dir.is_none() && !acquire_single_instance_or_focus_existing() {
        return;
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .setup(move |app| {
            let handle = app.handle().clone();
            let settings = storage::load_settings();

            if let Some(main_win) = handle.get_webview_window("main") {
                let mw_emit = main_win.clone();
                let mw_hide = main_win.clone();
                let is_smoke = smoke_dir.is_some();
                main_win.on_window_event(move |ev| match ev {
                    tauri::WindowEvent::CloseRequested { api, .. } if !is_smoke => {
                        api.prevent_close();
                        let _ = mw_hide.hide();
                    }
                    tauri::WindowEvent::Resized(_) => {
                        let max = mw_emit.is_maximized().unwrap_or(false);
                        let _ = mw_emit.emit("pokat:main-maximized", max);
                    }
                    _ => {}
                });
            }

            if let Some(out_dir) = smoke_dir.clone() {
                tauri::async_runtime::spawn(async move {
                    let _ = fs::create_dir_all(&out_dir);
                    tokio::time::sleep(Duration::from_millis(2600)).await;
                    if let Some(main_win) = handle.get_webview_window("main") {
                        let _ = main_win.show();
                        let _ = main_win.set_focus();
                        let _ = main_win.eval("window.__pokatSmokeSetTheme && window.__pokatSmokeSetTheme('light'); window.__pokatSmokePreviewOnboarding && window.__pokatSmokePreviewOnboarding(true);");
                        tokio::time::sleep(Duration::from_millis(450)).await;
                        let _ = main_win.eval("window.__pokatSmokeSetOnboardingStep && window.__pokatSmokeSetOnboardingStep(0);");
                        tokio::time::sleep(Duration::from_millis(450)).await;
                        if let Err(e) = capture_window_to_file(&main_win, &out_dir.join("main-onboarding-welcome-light.png")) {
                            eprintln!("onboarding-welcome-light capture failed: {e}");
                        }
                        let _ = main_win.eval("window.__pokatSmokeSetOnboardingStep && window.__pokatSmokeSetOnboardingStep(1);");
                        tokio::time::sleep(Duration::from_millis(450)).await;
                        if let Err(e) = capture_window_to_file(&main_win, &out_dir.join("main-onboarding-step1-light.png")) {
                            eprintln!("onboarding-step1-light capture failed: {e}");
                        }
                        let _ = main_win.eval("window.__pokatSmokeSetOnboardingStep && window.__pokatSmokeSetOnboardingStep(2);");
                        tokio::time::sleep(Duration::from_millis(450)).await;
                        if let Err(e) = capture_window_to_file(&main_win, &out_dir.join("main-onboarding-step2-light.png")) {
                            eprintln!("onboarding-step2-light capture failed: {e}");
                        }
                        let _ = main_win.eval("window.__pokatSmokeSetTheme && window.__pokatSmokeSetTheme('dark');");
                        tokio::time::sleep(Duration::from_millis(400)).await;
                        if let Err(e) = capture_window_to_file(&main_win, &out_dir.join("main-onboarding-step2-dark.png")) {
                            eprintln!("onboarding-step2-dark capture failed: {e}");
                        }
                        let _ = main_win.eval("window.__pokatSmokePreviewOnboarding && window.__pokatSmokePreviewOnboarding(false); window.__pokatSmokeSetTheme && window.__pokatSmokeSetTheme('light');");
                        tokio::time::sleep(Duration::from_millis(450)).await;
                        if let Err(e) = capture_window_to_file(&main_win, &out_dir.join("main-home-light.png")) {
                            eprintln!("home-light capture failed: {e}");
                        }
                        let _ = main_win.eval("window.__pokatSmokeSetTheme && window.__pokatSmokeSetTheme('dark');");
                        tokio::time::sleep(Duration::from_millis(400)).await;
                        if let Err(e) = capture_window_to_file(&main_win, &out_dir.join("main-home-dark.png")) {
                            eprintln!("home-dark capture failed: {e}");
                        }
                        let _ = main_win.eval("window.__pokatSmokeSetTheme && window.__pokatSmokeSetTheme('light'); window.__pokatSmokePreviewChat && window.__pokatSmokePreviewChat();");
                        tokio::time::sleep(Duration::from_millis(500)).await;
                        if let Err(e) = capture_window_to_file(&main_win, &out_dir.join("main-chat-light.png")) {
                            eprintln!("chat-light capture failed: {e}");
                        }
                        let _ = main_win.eval("window.__pokatSmokeSetTheme && window.__pokatSmokeSetTheme('dark');");
                        tokio::time::sleep(Duration::from_millis(450)).await;
                        if let Err(e) = capture_window_to_file(&main_win, &out_dir.join("main-chat-dark.png")) {
                            eprintln!("chat-dark capture failed: {e}");
                        }
                        let _ = main_win.eval("window.__pokatSmokeSetTheme && window.__pokatSmokeSetTheme('light');");
                        let _ = main_win.eval("window.__pokatSmokePreviewSettings && window.__pokatSmokePreviewSettings('local');");
                        tokio::time::sleep(Duration::from_millis(500)).await;
                        if let Err(e) = capture_window_to_file(&main_win, &out_dir.join("main-settings-local-light.png")) {
                            eprintln!("settings-local-light capture failed: {e}");
                        }
                        let _ = main_win.eval("window.__pokatSmokePreviewSettings && window.__pokatSmokePreviewSettings('general');");
                        tokio::time::sleep(Duration::from_millis(500)).await;
                        if let Err(e) = capture_window_to_file(&main_win, &out_dir.join("main-settings-light.png")) {
                            eprintln!("settings-light capture failed: {e}");
                        }
                        let _ = main_win.eval("window.__pokatSmokeCloseSettings && window.__pokatSmokeCloseSettings(); window.__pokatSmokePreviewHome && window.__pokatSmokePreviewHome(); window.__pokatSmokeSetTheme && window.__pokatSmokeSetTheme('light');");
                        let _ = main_win.maximize();
                        tokio::time::sleep(Duration::from_millis(600)).await;
                        if let Err(e) = capture_window_to_file(&main_win, &out_dir.join("main-home-maximized-light.png")) {
                            eprintln!("home-max-light capture failed: {e}");
                        }
                        let _ = main_win.eval("window.__pokatSmokeSetTheme && window.__pokatSmokeSetTheme('dark');");
                        tokio::time::sleep(Duration::from_millis(450)).await;
                        if let Err(e) = capture_window_to_file(&main_win, &out_dir.join("main-home-maximized-dark.png")) {
                            eprintln!("home-max-dark capture failed: {e}");
                        }
                        let _ = main_win.unmaximize();
                    }
                    handle.exit(0);
                });
            } else {
                let _ = setup_tray(&handle);
                register_shortcuts(&handle, &settings);
                remote::spawn_remote_server(&settings);
                routines::spawn_routine_scheduler(handle.clone());
                context_tracker::spawn_context_tracker();
                clipboard_watch::spawn_clipboard_watcher(handle.clone());
                watchers::spawn_watcher_daemon(handle.clone());
                local_engine::spawn_idle_reaper(handle.clone());
                local_engine::spawn_startup_warmup();
                plugins::spawn_plugin_poller(handle.clone());
                proactive::spawn_proactive_watcher(handle);
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            win_minimize,
            win_maximize_toggle,
            win_is_maximized,
            win_is_focused,
            win_close_tray,
            win_quit,
            win_show_main,
            get_settings,
            get_initial_theme,
            save_settings,
            get_threads,
            save_threads,
            get_routines,
            save_routines,
            upsert_routine_cmd,
            toggle_routine_cmd,
            delete_routine_cmd,
            get_activity_cmd,
            append_activity_cmd,
            mark_all_activity_read_cmd,
            clear_activity_cmd,
            get_action_items_cmd,
            upsert_action_item_cmd,
            toggle_action_item_cmd,
            delete_action_item_cmd,
            get_notes_cmd,
            upsert_note_cmd,
            delete_note_cmd,
            get_watchers_cmd,
            upsert_watcher_cmd,
            toggle_watcher_cmd,
            delete_watcher_cmd,
            run_heartbeat_now_cmd,
            get_plugins_cmd,
            save_plugin_config_cmd,
            test_plugin_cmd,
            execute_plugin_action_cmd,
            sync_plugins_now_cmd,
            discover_local_plugins_cmd,
            connect_plugin_cmd,
            quick_connect_plugin_cmd,
            fetch_plugin_options_cmd,
            oauth_get_broker_status_cmd,
            oauth_start_login_cmd,
            oauth_cancel_login_cmd,
            oauth_disconnect_account_cmd,
            oauth_save_local_config_cmd,
            get_automation_rules_cmd,
            upsert_automation_rule_cmd,
            toggle_automation_rule_cmd,
            delete_automation_rule_cmd,
            get_calendar_events_cmd,
            upsert_calendar_event_cmd,
            delete_calendar_event_cmd,
            get_power_status_cmd,
            unload_local_engine_now_cmd,
            get_pc_history_cmd,
            clear_pc_history_cmd,
            get_system_telemetry_cmd,
            get_live_system_specs_cmd,
            get_clipboard_history_cmd,
            clear_clipboard_history_cmd,
            pick_folder,
            get_hardware_profile_cmd,
            ollama_get_status_cmd,
            ollama_bootstrap_cmd,
            ollama_cancel_bootstrap_cmd,
            ollama_delete_model_cmd,
            local_engine_get_status_cmd,
            local_engine_bootstrap_cmd,
            local_engine_cancel_bootstrap_cmd,
            local_engine_stop_cmd,
            local_engine_delete_model_cmd,
            local_engine_import_gguf_cmd,
            llm_chat_cmd,
            llm_test_cmd,
            llm_list_models_cmd,
            term_run,
            term_kill,
            term_kill_all,
            term_classify,
            capture_screen_cmd,
            set_computer_control_overlay_cmd,
            list_windows_cmd,
            focus_window_cmd,
            close_window_cmd,
            open_app_cmd,
            inspect_ui_cmd,
            uia_action::act_on_control,
            clipboard_read_cmd,
            clipboard_write_cmd,
            get_memories_cmd,
            save_memories_cmd,
            upsert_memory_cmd,
            delete_memory_cmd,
            web_search_cmd,
            web_fetch_cmd,
            youtube_search_cmd,
            play_youtube_cmd,
            browser_search_cmd,
            system_control_cmd,
            send_notification_cmd,
            get_cursor_pos_cmd,
            mouse_move_cmd,
            mouse_click_cmd,
            mouse_drag_cmd,
            mouse_scroll_cmd,
            keyboard_type_cmd,
            keyboard_hotkey_cmd,
            emergency_stop_cmd,
            clear_emergency_stop_cmd,
            files_list,
            projects::project_load,
            projects::project_save,
            projects::project_export,
            files_read,
            files_write,
            files_search,
            is_smoke_mode_cmd,
            get_app_version_cmd,
            update_check_cmd,
            update_download_and_install_cmd,
            update_cancel_cmd,
            remote_get_status_cmd,
            remote_update_config_cmd,
            remote_regenerate_pin_cmd,
            smoke_signal_ready,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Pokat")
        .run(|_app, ev| {
            if let tauri::RunEvent::Exit = ev {
                local_engine::stop_local_engine();
                overlay::shutdown();
            }
        });
}
