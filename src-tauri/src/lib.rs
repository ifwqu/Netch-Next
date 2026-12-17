//! Netch Next — Rust core (Tauri v2).
//!
//! Commands exposed to the VOLT UI:
//!   bootstrap     → app info + environment self-check + persisted state
//!   save_state    → atomic JSON persistence of scenes / nodes / settings / logs
//!   import_links  → parse share links (vless / vmess / trojan / ss / ssr / hy2 / tuic / socks5)
//!   fetch_subscription → download a subscription URL (Base64 / plain) and parse it into nodes
//!   ping_node     → real TCP handshake latency
//!   nat_probe     → STUN binding request (RFC 5389) NAT probe
//!   engine_start / engine_stop → staged engine state machine with events
//!   open_url / open_path / quit_app → shell helpers

mod corecfg;
mod engine;
mod env;
mod net;
mod proc;
mod scan;
mod share;
mod state;
mod sub;

use engine::EngineState;
use serde_json::json;
use tauri::{Emitter, Manager};

#[tauri::command]
fn bootstrap(app: tauri::AppHandle) -> serde_json::Value {
    let report = env::detect();
    let config_dir = state::config_dir(&app).to_string_lossy().to_string();
    let app_info = json!({
        "version": app.package_info().version.to_string(),
        "platform": report.platform,
        "arch": report.arch,
        "configDir": config_dir,
        "elevated": report.elevated,
    });
    json!({
        "app": app_info,
        "env": report,
        "state": state::load_state(&app),
    })
}

#[tauri::command]
fn save_state(app: tauri::AppHandle, state: serde_json::Value) -> Result<(), String> {
    state::store_state(&app, &state)
}

#[tauri::command]
fn import_links(text: String) -> share::ImportResult {
    share::import_text(&text)
}

#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://") || url.starts_with("tg://")) {
        return Err("仅允许打开 http / https / tg 链接".into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &url])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        let _ = url;
        Err("当前平台暂不支持".into())
    }
}

#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    if path.trim().is_empty() {
        return Err("路径为空".into());
    }
    let p = std::path::Path::new(&path);
    if !p.exists() {
        return Err(format!("路径不存在：{path}"));
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("explorer")
            .arg(&path)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        let _ = p;
        Err("当前平台暂不支持".into())
    }
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    engine::shutdown(&app);
    app.exit(0);
}

#[cfg(windows)]
fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let show = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出 Netch Next", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quit])?;

    let mut builder = TrayIconBuilder::with_id("netch-tray")
        .tooltip("Netch Next")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.show();
                    let _ = w.set_focus();
                }
            }
            "quit" => {
                engine::shutdown(&app);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.show();
                    let _ = w.set_focus();
                }
            }
        });

    if let Ok(icon) = tauri::image::Image::from_bytes(include_bytes!("../icons/32x32.png")) {
        builder = builder.icon(icon);
    } else if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(EngineState::default())
        .invoke_handler(tauri::generate_handler![
            bootstrap,
            save_state,
            import_links,
            sub::fetch_subscription,
            open_url,
            open_path,
            quit_app,
            net::ping_node,
            net::nat_probe,
            scan::scan_folder,
            proc::list_processes,
            engine::engine_start,
            engine::engine_stop,
        ])
        .setup(|app| {
            #[cfg(windows)]
            if let Err(err) = setup_tray(app) {
                eprintln!("tray init failed: {err}");
            }
            /* Explicitly set the chicken icon at runtime so stale shell/icon caches never show the default mark. */
            if let Some(window) = app.get_webview_window("main") {
                if let Ok(icon) = tauri::image::Image::from_bytes(include_bytes!("../icons/128x128.png")) {
                    let _ = window.set_icon(icon);
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // Close button hides to tray; use the tray menu to really quit.
                let _ = window.hide();
                api.prevent_close();
                let _ = window.emit("app://hidden-to-tray", ());
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Netch Next");
}
