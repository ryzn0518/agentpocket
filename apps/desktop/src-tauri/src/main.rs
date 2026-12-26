use agentpocket_hub::management as hub;
use serde_json::Value;
use std::sync::Mutex;
use tauri::{menu::MenuBuilder, tray::TrayIconBuilder, Emitter, Manager};
#[cfg(target_os = "macos")]
mod netbird;
static ACTION: Mutex<()> = Mutex::new(());
#[tauri::command]
async fn workspace(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    profile: String,
    request: Value,
) -> Result<Value, String> {
    let reading = matches!(request["op"].as_str(), Some("list" | "screen"));
    if window.label() != "main"
        || !window.is_visible().unwrap_or(false)
        || (!reading && !window.is_focused().unwrap_or(false))
    {
        return Err("请在主窗口操作".into());
    }
    let home = app.path().home_dir().map_err(|_| "无法定位用户目录")?;
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "macos")]
        {
            hub::workspace(&home, &profile, request)
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (home, profile, request);
            Err("工作台仅支持 Mac")
        }
    })
    .await
    .map_err(|_| "本机请求中断，请核对会话")?
    .map_err(String::from)
}
#[tauri::command]
async fn hub(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    op: String,
    profile: String,
    expected: Option<String>,
) -> Result<Value, String> {
    if window.label() != "main"
        || (matches!(
            op.as_str(),
            "pair"
                | "create"
                | "start"
                | "stop"
                | "restart"
                | "update"
                | "openNetBird"
                | "installGuide"
        ) && !window.is_focused().unwrap_or(false))
    {
        return Err("请在主窗口操作".into());
    }
    let home = app.path().home_dir().map_err(|_| "无法定位用户目录")?;
    tauri::async_runtime::spawn_blocking(move || match op.as_str() {
        #[cfg(target_os = "macos")]
        "netBirdInstalled" | "openNetBird" | "installGuide" => netbird::shortcut(&home, &op),
        "create" | "update" => {
            let _guard = ACTION.try_lock().map_err(|_| "正在处理其他操作")?;
            let binary = app
                .path()
                .resource_dir()
                .map_err(|_| "Hub 组件不可用")?
                .join("agentpocket-hub");
            if op == "update" {
                #[cfg(target_os = "macos")]
                {
                    hub::update_from_bundle(&home, &profile, &binary)?;
                    return hub::inspect(&home, &profile, false);
                }
                #[cfg(not(target_os = "macos"))]
                return Err("当前平台不支持桌面更新");
            }
            if !profile.is_empty() {
                hub::add_network(
                    &home,
                    &profile,
                    expected.as_deref().ok_or("请先选择 NetBird 网络")?,
                )?;
                return Ok(Value::String(profile));
            }
            Ok(Value::String(hub::provision(&home, &binary)?))
        }
        "initialTab" => Ok(Value::String(
            match std::env::args().nth(1).as_deref() {
                Some("--pair") => "pair",
                Some("--sessions") => "sessions",
                _ => "overview",
            }
            .into(),
        )),
        "profiles" => Ok(serde_json::json!(hub::profiles(&home))),
        "status" => {
            let v = hub::inspect(&home, &profile, false)?;
            if let Some(tray) = app.tray_by_id("hub") {
                let state = if v["healthy"] == true {
                    "在线"
                } else if v["waiting"] == true {
                    "等待网络"
                } else if v["running"] == true {
                    "需检查"
                } else {
                    "已停止"
                };
                let current = v["currentNetwork"].as_str().unwrap_or(&profile);
                let _ = tray.set_tooltip(Some(format!("AgentPocket Hub · {current} · {state}")));
            }
            Ok(v)
        }
        "pair" => hub::inspect(&home, &profile, true),
        "logs" => hub::logs(&home, &profile),
        "start" | "restart" | "stop" => {
            let _guard = ACTION.try_lock().map_err(|_| "正在处理其他操作")?;
            hub::control(&home, &profile, &op)?;
            hub::inspect(&home, &profile, false)
        }
        _ => Err("操作不支持"),
    })
    .await
    .map_err(|_| "读取失败")?
    .map_err(String::from)
}
fn show(app: &tauri::AppHandle, page: &str) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
        let _ = w.emit("navigate", page);
    }
}
fn main() {
    if std::env::args().nth(1).as_deref() == Some("--check") {
        let home = std::path::PathBuf::from(std::env::var_os("HOME").expect("HOME"));
        for name in hub::profiles(&home) {
            match hub::inspect(&home, &name, false) {
                Ok(v) => {
                    // Report readiness only. Never print terminal IDs, names or output.
                    #[cfg(target_os = "macos")]
                    let workspace = v["managed"] == true
                        && v["running"] == true
                        && v["bundledUpdate"].is_null()
                        && hub::workspace(&home, &name, serde_json::json!({"op":"list"}))
                            .is_ok_and(|r| r["ok"] == true && r["data"]["agents"].is_array());
                    #[cfg(not(target_os = "macos"))]
                    let workspace = false;
                    let recent = v["lastClientSeconds"].as_u64().is_some_and(|age| age < 60);
                    println!(
                        "running={} healthy={} network={} stats={} managed={} rust={} recent_client={recent} workspace={workspace}",
                        v["running"], v["healthy"], v["network"], v["stats"].is_object(), v["managed"], v["rust"]
                    );
                }
                Err(e) => eprintln!("{e}"),
            }
        }
        return;
    }
    let app = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![hub, workspace])
        .setup(|app| {
            let menu = MenuBuilder::new(app)
                .text("overview", "打开 AgentPocket Hub")
                .separator()
                .text("sessions", "会话工作台")
                .text("pair", "手机配对…")
                .text("check", "连接诊断")
                .text("logs", "运行日志")
                .separator()
                .text("quit", "退出管理界面（后台服务继续运行）")
                .build()?;
            TrayIconBuilder::with_id("hub")
                .icon_templated(tauri::image::Image::from_bytes(include_bytes!(
                    "../icons/tray.png"
                ))?)
                .tooltip("AgentPocket Hub")
                .menu(&menu)
                .on_menu_event(|app, event| {
                    let page = event.id().as_ref();
                    if page == "quit" {
                        app.exit(0)
                    } else {
                        show(app, page)
                    }
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.emit("conceal", ());
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("无法启动 AgentPocket Hub");
    app.run(|handle, event| {
        #[cfg(target_os = "macos")]
        if matches!(event, tauri::RunEvent::Reopen { .. }) {
            if let Some(w) = handle.get_webview_window("main") {
                let _ = w.show();
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }
    });
}
