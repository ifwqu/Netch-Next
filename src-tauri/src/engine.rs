//! Engine orchestration — launches the bundled Mihomo core with a config built
//! for the chosen scene, exposes a local mixed-port entry, and applies the
//! system proxy (or hands traffic to TUN when elevated). Emits `engine://status`
//! and `engine://log` events that drive the VOLT UI.

use crate::corecfg;
use crate::env;
use crate::state as appstate;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};

pub struct Session {
    pub scene_id: String,
    pub started_at: u64,
    pub child: Option<Child>,
    pub proxy: Option<ProxyBackup>,
    pub tun: bool,
    pub port: u16,
}

#[derive(Default)]
pub struct EngineState {
    pub session: Arc<Mutex<Option<Session>>>,
    pub generation: Arc<AtomicU64>,
}

#[derive(Clone, Serialize, Default, Debug)]
#[serde(rename_all = "camelCase")]
struct StatusPayload {
    phase: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    scene_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    step: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    progress: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    started_at: Option<u64>,
}

#[derive(Clone, Serialize)]
struct LogPayload {
    level: &'static str,
    source: &'static str,
    msg: String,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn log(app: &AppHandle, level: &'static str, msg: &str) {
    let _ = app.emit(
        "engine://log",
        LogPayload {
            level,
            source: "engine",
            msg: msg.to_string(),
        },
    );
}

fn emit_status(
    app: &AppHandle,
    phase: &'static str,
    scene_id: Option<String>,
    step: Option<String>,
    progress: Option<u8>,
    started_at: Option<u64>,
) {
    let _ = app.emit(
        "engine://status",
        StatusPayload {
            phase,
            scene_id,
            step,
            progress,
            started_at,
        },
    );
}

/* ---------------- system proxy (WinINet registry) ---------------- */

#[derive(Clone, Debug, Default)]
pub struct ProxyBackup {
    enable: Option<String>,
    server: Option<String>,
    override_: Option<String>,
}

#[cfg(windows)]
const INET_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings";

#[cfg(windows)]
fn reg_query(name: &str) -> Option<String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let out = Command::new("reg")
        .args(["query", INET_KEY, "/v", name])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    for line in text.lines() {
        let mut parts = line.split_whitespace();
        if parts
            .next()
            .map(|p| p.eq_ignore_ascii_case(name))
            .unwrap_or(false)
        {
            let _kind = parts.next()?;
            return parts.next().map(|s| s.to_string());
        }
    }
    None
}

#[cfg(windows)]
fn reg_set(name: &str, kind: &str, value: &str) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let _ = Command::new("reg")
        .args([
            "add", INET_KEY, "/v", name, "/t", kind, "/d", value, "/f",
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
}

#[cfg(windows)]
fn reg_del(name: &str) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let _ = Command::new("reg")
        .args(["delete", INET_KEY, "/v", name, "/f"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
}

#[cfg(windows)]
fn notify_proxy_changed() {
    use windows_sys::Win32::Networking::WinInet::{
        InternetSetOptionW, INTERNET_OPTION_REFRESH, INTERNET_OPTION_SETTINGS_CHANGED,
    };
    unsafe {
        InternetSetOptionW(
            std::ptr::null_mut(),
            INTERNET_OPTION_SETTINGS_CHANGED,
            std::ptr::null_mut(),
            0,
        );
        InternetSetOptionW(
            std::ptr::null_mut(),
            INTERNET_OPTION_REFRESH,
            std::ptr::null_mut(),
            0,
        );
    }
}

#[cfg(windows)]
fn apply_system_proxy(port: u16) -> Result<ProxyBackup, String> {
    let backup = ProxyBackup {
        enable: reg_query("ProxyEnable"),
        server: reg_query("ProxyServer"),
        override_: reg_query("ProxyOverride"),
    };
    reg_set("ProxyEnable", "REG_DWORD", "1");
    reg_set("ProxyServer", "REG_SZ", &format!("127.0.0.1:{port}"));
    reg_set(
        "ProxyOverride",
        "REG_SZ",
        "<local>;localhost;127.*;10.*;172.16.*;192.168.*",
    );
    notify_proxy_changed();
    Ok(backup)
}

#[cfg(windows)]
fn restore_system_proxy(backup: &ProxyBackup) {
    match &backup.enable {
        Some(v) => reg_set("ProxyEnable", "REG_DWORD", v),
        None => reg_del("ProxyEnable"),
    }
    match &backup.server {
        Some(v) => reg_set("ProxyServer", "REG_SZ", v),
        None => reg_del("ProxyServer"),
    }
    match &backup.override_ {
        Some(v) => reg_set("ProxyOverride", "REG_SZ", v),
        None => reg_del("ProxyOverride"),
    }
    notify_proxy_changed();
}

#[cfg(not(windows))]
fn apply_system_proxy(_port: u16) -> Result<ProxyBackup, String> {
    Ok(ProxyBackup::default())
}

#[cfg(not(windows))]
fn restore_system_proxy(_backup: &ProxyBackup) {}

/* ---------------- core lifecycle ---------------- */

fn read_tail(path: &Path, max_chars: usize) -> String {
    let Ok(mut file) = std::fs::File::open(path) else {
        return "（没有核心日志）".to_string();
    };
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let start = len.saturating_sub(4096);
    let _ = file.seek(SeekFrom::Start(start));
    let mut buf = String::new();
    let _ = file.read_to_string(&mut buf);
    let cleaned: String = buf
        .lines()
        .rev()
        .take(6)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect::<Vec<_>>()
        .join(" | ");
    let chars: Vec<char> = cleaned.chars().collect();
    if chars.len() > max_chars {
        chars[chars.len() - max_chars..].iter().collect()
    } else {
        cleaned
    }
}

struct StartReport {
    node_name: String,
    scope: String,
    warnings: Vec<String>,
}

struct StartOutcome {
    session: Session,
    report: StartReport,
}

fn teardown(mut session: Session) {
    if let Some(mut child) = session.child.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    if let Some(backup) = session.proxy.take() {
        restore_system_proxy(&backup);
    }
}

fn start_core(app: &AppHandle, scene_id: &str) -> Result<StartOutcome, String> {
    let state = appstate::load_state(app)
        .ok_or_else(|| "尚未保存应用状态；请先导入节点并创建场景".to_string())?;
    let mixed_port = state
        .get("settings")
        .and_then(|s| s.get("mixedPort"))
        .and_then(|v| v.as_u64())
        .unwrap_or(2080);
    let mixed_port = if mixed_port < 1024 {
        2080
    } else if mixed_port > 65500 {
        65500
    } else {
        mixed_port as u16
    };
    let elevated = env::detect().elevated;
    let scope = corecfg::scene_scope(&state, scene_id)?;
    let needs_tun = scope.has_tun || scope.has_process || scope.has_share;
    let tun_enabled = elevated && needs_tun;
    let plan = corecfg::build_config(&state, scene_id, mixed_port, tun_enabled)?;

    let core_dir = appstate::config_dir(app).join("core");
    std::fs::create_dir_all(&core_dir).map_err(|e| format!("无法创建核心配置目录：{e}"))?;
    /* Keep the bundled GeoIP database beside the config so mihomo never downloads it. */
    if let Some(mmdb) = env::find_bundled(&["Country.mmdb"]) {
        let dest = core_dir.join("Country.mmdb");
        if !dest.exists() {
            let _ = std::fs::copy(&mmdb, &dest);
        }
    }
    let cfg_path = core_dir.join("config.yaml");
    std::fs::write(&cfg_path, &plan.yaml).map_err(|e| format!("写入核心配置失败：{e}"))?;

    let exe = env::find_bundled(&["mihomo.exe"])
        .ok_or_else(|| "未找到内置核心 mihomo.exe，请使用完整安装包".to_string())?;
    let log_path = core_dir.join("mihomo.log");
    let log1 =
        std::fs::File::create(&log_path).map_err(|e| format!("无法创建核心日志：{e}"))?;
    let log2 = log1.try_clone().map_err(|e| e.to_string())?;
    let mut cmd = Command::new(&exe);
    cmd.arg("-d")
        .arg(&core_dir)
        .arg("-f")
        .arg(&cfg_path)
        .stdin(Stdio::null())
        .stdout(Stdio::from(log1))
        .stderr(Stdio::from(log2));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd.spawn().map_err(|e| format!("无法启动 mihomo：{e}"))?;

    /* Wait until the local mixed-port accepts connections, or bail with the core log. */
    let mut ready = false;
    for _ in 0..75 {
        std::thread::sleep(Duration::from_millis(120));
        if let Ok(Some(status)) = child.try_wait() {
            let tail = read_tail(&log_path, 500);
            return Err(format!("mihomo 提前退出（{status}）：{tail}"));
        }
        let addr = std::net::SocketAddr::from(([127, 0, 0, 1], mixed_port));
        if std::net::TcpStream::connect_timeout(&addr, Duration::from_millis(150)).is_ok() {
            ready = true;
            break;
        }
    }
    if !ready {
        let _ = child.kill();
        let _ = child.wait();
        let tail = read_tail(&log_path, 500);
        return Err(format!(
            "核心启动超时：本地入口 127.0.0.1:{mixed_port} 未就绪：{tail}"
        ));
    }

    let mut warnings = Vec::new();
    let mut proxy = None;
    if !tun_enabled {
        proxy = Some(apply_system_proxy(mixed_port)?);
        if needs_tun && !elevated {
            warnings.push("未以管理员身份运行：无法创建 TUN 虚拟网卡，游戏 / 主机流量未被接管；已改用系统代理，仅对遵循系统代理的程序（浏览器等）生效。如需全局接管，请以管理员身份运行本程序。".to_string());
        } else if scope.has_process && !scope.processes.is_empty() {
            warnings.push(format!(
                "已按进程规则下发：只有 {} 的流量会走代理，其余程序直连。",
                scope.processes.join("、")
            ));
        }
    }

    Ok(StartOutcome {
        session: Session {
            scene_id: scene_id.to_string(),
            started_at: now_ms(),
            child: Some(child),
            proxy,
            tun: tun_enabled,
            port: mixed_port,
        },
        report: StartReport {
            node_name: plan.node_name,
            scope: plan.scope,
            warnings,
        },
    })
}

/* ---------------- live telemetry / connections (mihomo REST API) ---------------- */

fn bytes_num(v: &Value) -> u64 {
    v.as_u64().unwrap_or(0)
}

/// Turn one `/connections` snapshot into a compact telemetry payload: aggregate
/// byte rates (bytes/sec) plus per-connection rows with their own rates and rule kind.
pub fn build_telemetry(
    snapshot: &Value,
    prev_totals: &mut Option<(u64, u64)>,
    prev_conns: &mut HashMap<String, (u64, u64)>,
    elapsed: f64,
) -> Value {
    let dt = if elapsed > 0.05 { elapsed } else { 1.0 };
    let down_total = bytes_num(snapshot.get("downloadTotal").unwrap_or(&Value::Null));
    let up_total = bytes_num(snapshot.get("uploadTotal").unwrap_or(&Value::Null));
    let (down_rate, up_rate) = match *prev_totals {
        Some((pd, pu)) => (
            down_total.saturating_sub(pd) as f64 / dt,
            up_total.saturating_sub(pu) as f64 / dt,
        ),
        None => (0.0, 0.0),
    };
    *prev_totals = Some((down_total, up_total));

    let mut next_conns: HashMap<String, (u64, u64)> = HashMap::new();
    let mut rows: Vec<Value> = Vec::new();
    if let Some(arr) = snapshot.get("connections").and_then(|v| v.as_array()) {
        for c in arr {
            let id = c.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let up = bytes_num(c.get("upload").unwrap_or(&Value::Null));
            let down = bytes_num(c.get("download").unwrap_or(&Value::Null));
            let (pu, pd) = prev_conns.get(&id).copied().unwrap_or((up, down));
            next_conns.insert(id.clone(), (up, down));
            let md = c.get("metadata").cloned().unwrap_or(Value::Null);
            let host = md.get("host").and_then(|v| v.as_str()).unwrap_or("");
            let dest_ip = md
                .get("destinationIP")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let dest_port = md
                .get("destinationPort")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let target = if !host.is_empty() {
                host.to_string()
            } else {
                dest_ip.to_string()
            };
            let chains: Vec<String> = c
                .get("chains")
                .and_then(|v| v.as_array())
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x.as_str().map(|s| s.to_string()))
                        .collect()
                })
                .unwrap_or_default();
            let rule = c.get("rule").and_then(|v| v.as_str()).unwrap_or("");
            let rule_payload = c.get("rulePayload").and_then(|v| v.as_str()).unwrap_or("");
            let lower_rule = rule.to_ascii_lowercase();
            let rejected = lower_rule.contains("reject")
                || chains.iter().any(|x| x.eq_ignore_ascii_case("REJECT"));
            let direct = !rejected
                && (chains.is_empty() || chains.iter().any(|x| x.eq_ignore_ascii_case("DIRECT")));
            let kind = if rejected {
                "reject"
            } else if direct {
                "direct"
            } else {
                "proxy"
            };
            rows.push(json!({
                "id": id,
                "process": md.get("process").and_then(|v| v.as_str()).unwrap_or(""),
                "processPath": md.get("processPath").and_then(|v| v.as_str()).unwrap_or(""),
                "host": target,
                "port": dest_port,
                "network": md.get("network").and_then(|v| v.as_str()).unwrap_or("tcp"),
                "rule": rule,
                "rulePayload": rule_payload,
                "chains": chains,
                "kind": kind,
                "up": up,
                "down": down,
                "upSpeed": (up.saturating_sub(pu) as f64 / dt).round() as u64,
                "downSpeed": (down.saturating_sub(pd) as f64 / dt).round() as u64,
                "start": c.get("start").and_then(|v| v.as_str()).unwrap_or(""),
            }));
        }
    }
    *prev_conns = next_conns;
    json!({
        "down": down_rate.round() as u64,
        "up": up_rate.round() as u64,
        "connections": rows,
    })
}

/// Poll the core's `/connections` endpoint once a second and emit `engine://telemetry`.
fn spawn_monitor(app: AppHandle, generation: Arc<AtomicU64>, gen: u64, api_port: u16) {
    std::thread::spawn(move || {
        let agent = ureq::AgentBuilder::new()
            .timeout(Duration::from_millis(900))
            .build();
        let url = format!("http://127.0.0.1:{api_port}/connections");
        let mut prev_totals: Option<(u64, u64)> = None;
        let mut prev_conns: HashMap<String, (u64, u64)> = HashMap::new();
        let mut fails: u32 = 0;
        let mut last = std::time::Instant::now();
        while generation.load(Ordering::SeqCst) == gen {
            let started = std::time::Instant::now();
            match agent.get(&url).call() {
                Ok(resp) => {
                    fails = 0;
                    if let Ok(body) = resp.into_string() {
                        if let Ok(snap) = serde_json::from_str::<Value>(&body) {
                            let elapsed = last.elapsed().as_secs_f64();
                            let payload =
                                build_telemetry(&snap, &mut prev_totals, &mut prev_conns, elapsed);
                            let _ = app.emit("engine://telemetry", payload);
                        }
                    }
                }
                Err(_) => {
                    fails += 1;
                    if fails > 25 {
                        break;
                    }
                }
            }
            last = std::time::Instant::now();
            let spent = started.elapsed();
            let frame = Duration::from_millis(950);
            if spent < frame {
                std::thread::sleep(frame - spent);
            }
        }
    });
}

#[tauri::command]
pub fn engine_start(
    app: AppHandle,
    engine: State<'_, EngineState>,
    scene_id: String,
) -> Result<(), String> {
    {
        let guard = engine
            .session
            .lock()
            .map_err(|_| "引擎状态锁异常".to_string())?;
        if guard.is_some() {
            return Err("已有场景正在运行，请先停止".into());
        }
    }
    let gen = engine.generation.fetch_add(1, Ordering::SeqCst) + 1;
    let slot = engine.session.clone();
    let generation = engine.generation.clone();
    let app_handle = app.clone();
    let sid = scene_id.clone();

    std::thread::spawn(move || {
        let steps: [(&str, u8, u64); 4] = [
            ("读取场景与节点", 16, 170),
            ("生成核心配置", 40, 150),
            ("启动核心 mihomo", 66, 120),
            ("验证本地入口", 88, 100),
        ];
        for (step, progress, delay) in steps {
            std::thread::sleep(Duration::from_millis(delay));
            if generation.load(Ordering::SeqCst) != gen {
                return;
            }
            emit_status(
                &app_handle,
                "starting",
                Some(sid.clone()),
                Some(step.to_string()),
                Some(progress),
                None,
            );
            log(&app_handle, "debug", step);
        }
        if generation.load(Ordering::SeqCst) != gen {
            return;
        }
        match start_core(&app_handle, &sid) {
            Ok(outcome) => {
                if generation.load(Ordering::SeqCst) != gen {
                    teardown(outcome.session);
                    return;
                }
                let started_at = outcome.session.started_at;
                let port = outcome.session.port;
                let tun = outcome.session.tun;
                let report = outcome.report;
                if let Ok(mut guard) = slot.lock() {
                    *guard = Some(outcome.session);
                }
                emit_status(
                    &app_handle,
                    "running",
                    Some(sid.clone()),
                    None,
                    Some(100),
                    Some(started_at),
                );
                log(
                    &app_handle,
                    "ok",
                    &format!(
                        "核心 mihomo 已启动 · 本地入口 127.0.0.1:{port} · 节点「{}」 · {}",
                        report.node_name, report.scope
                    ),
                );
                if tun {
                    log(
                        &app_handle,
                        "ok",
                        "TUN 已开启（auto-route + DNS 劫持），系统流量由 mihomo 接管",
                    );
                } else {
                    log(
                        &app_handle,
                        "ok",
                        &format!("系统代理已设置为 127.0.0.1:{port}，停止场景时自动恢复"),
                    );
                }
                for w in &report.warnings {
                    log(&app_handle, "warn", w);
                }
                if generation.load(Ordering::SeqCst) == gen {
                    spawn_monitor(
                        app_handle.clone(),
                        generation.clone(),
                        gen,
                        port.saturating_add(1),
                    );
                }
            }
            Err(msg) => {
                emit_status(&app_handle, "idle", None, None, None, None);
                log(&app_handle, "error", &format!("启动失败：{msg}"));
            }
        }
    });
    Ok(())
}

#[tauri::command]
pub fn engine_stop(app: AppHandle, engine: State<'_, EngineState>) -> Result<(), String> {
    let _ = engine.generation.fetch_add(1, Ordering::SeqCst);
    let session = engine.session.lock().ok().and_then(|mut g| g.take());
    let app_handle = app.clone();
    std::thread::spawn(move || {
        emit_status(
            &app_handle,
            "stopping",
            None,
            Some("正在停止核心 mihomo".into()),
            Some(50),
            None,
        );
        std::thread::sleep(Duration::from_millis(140));
        let had_proxy = session.as_ref().map(|s| s.proxy.is_some()).unwrap_or(false);
        if let Some(s) = session {
            teardown(s);
        }
        emit_status(
            &app_handle,
            "stopping",
            None,
            Some("正在恢复系统代理".into()),
            Some(86),
            None,
        );
        std::thread::sleep(Duration::from_millis(120));
        emit_status(&app_handle, "idle", None, None, None, None);
        if had_proxy {
            log(
                &app_handle,
                "info",
                "场景已停止，核心 mihomo 已退出，系统代理已恢复",
            );
        } else {
            log(&app_handle, "info", "场景已停止，核心 mihomo 已退出");
        }
    });
    Ok(())
}

/// Kill any running core and restore the system proxy (used on app quit).
pub fn shutdown(app: &AppHandle) {
    if let Some(state) = app.try_state::<EngineState>() {
        let _ = state.generation.fetch_add(1, Ordering::SeqCst);
        let session = state.session.lock().ok().and_then(|mut g| g.take());
        if let Some(s) = session {
            teardown(s);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_payload_uses_camel_case_keys() {
        let p = StatusPayload {
            phase: "starting",
            scene_id: Some("sc-night".into()),
            step: Some("启动核心 mihomo".into()),
            progress: Some(68),
            started_at: None,
        };
        let v = serde_json::to_value(&p).unwrap();
        assert_eq!(v["phase"], "starting");
        assert_eq!(v["sceneId"], "sc-night");
        assert_eq!(v["progress"], 68);
        assert!(v.get("startedAt").is_none(), "None fields must be skipped");
    }

    #[test]
    fn generation_counter_advances() {
        let state = EngineState::default();
        let g1 = state.generation.fetch_add(1, Ordering::SeqCst) + 1;
        let g2 = state.generation.fetch_add(1, Ordering::SeqCst) + 1;
        assert_eq!(g1, 1);
        assert_eq!(g2, 2);
        assert!(state.session.lock().unwrap().is_none());
    }

    #[test]
    fn build_telemetry_computes_rates_and_rows() {
        let snap1 = json!({
            "downloadTotal": 1000, "uploadTotal": 500,
            "connections": [
                { "id": "c1", "upload": 100, "download": 200, "rule": "Match", "rulePayload": "",
                  "chains": ["PROXY", "node"], "start": "2026-12-17T09:00:00Z",
                  "metadata": { "process": "StoreApp.exe", "processPath": "C:\\Games\\StoreApp.exe", "host": "api.example.org", "destinationIP": "1.2.3.4", "destinationPort": "443", "network": "tcp" } },
                { "id": "c2", "upload": 10, "download": 20, "rule": "Match", "rulePayload": "",
                  "chains": ["DIRECT"], "start": "2026-12-17T09:00:01Z",
                  "metadata": { "process": "chrome.exe", "processPath": "", "host": "", "destinationIP": "9.9.9.9", "destinationPort": "80", "network": "tcp" } }
            ]
        });
        let mut totals = None;
        let mut conns = HashMap::new();
        let first = build_telemetry(&snap1, &mut totals, &mut conns, 1.0);
        assert_eq!(first["down"], 0, "first sample has no baseline");
        assert_eq!(first["connections"].as_array().unwrap().len(), 2);

        let snap2 = json!({
            "downloadTotal": 1049576, "uploadTotal": 262644,
            "connections": [
                { "id": "c1", "upload": 6100, "download": 204800, "rule": "Match", "rulePayload": "",
                  "chains": ["PROXY", "node"], "start": "2026-12-17T09:00:00Z",
                  "metadata": { "process": "StoreApp.exe", "processPath": "C:\\Games\\StoreApp.exe", "host": "api.example.org", "destinationIP": "1.2.3.4", "destinationPort": "443", "network": "tcp" } },
                { "id": "c3", "upload": 1, "download": 1, "rule": "Reject", "rulePayload": "",
                  "chains": ["REJECT"], "start": "2026-12-17T09:00:02Z",
                  "metadata": { "process": "evil.exe", "processPath": "", "host": "ads.example.com", "destinationIP": "", "destinationPort": "443", "network": "tcp" } }
            ]
        });
        let second = build_telemetry(&snap2, &mut totals, &mut conns, 1.0);
        assert_eq!(second["down"], 1048576);
        assert_eq!(second["up"], 262144);
        let rows = second["connections"].as_array().unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["process"], "StoreApp.exe");
        assert_eq!(rows[0]["host"], "api.example.org");
        assert_eq!(rows[0]["kind"], "proxy");
        assert_eq!(rows[0]["downSpeed"], 204600);
        assert_eq!(rows[0]["upSpeed"], 6000);
        assert_eq!(rows[1]["kind"], "reject");
        assert_eq!(rows[1]["host"], "ads.example.com");
        /* brand-new connection has no baseline yet, and the vanished c2 must not leak a delta */
        assert_eq!(rows[1]["downSpeed"], 0);
    }

    #[test]
    fn read_tail_returns_last_lines() {
        let dir = std::env::temp_dir().join(format!("netch-engine-test-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let file = dir.join("core.log");
        std::fs::write(&file, "line1\nline2\nline3\n").unwrap();
        let tail = read_tail(&file, 200);
        assert!(tail.contains("line3"));
        assert!(tail.contains("line1"));
        let missing = read_tail(&dir.join("missing.log"), 50);
        assert!(missing.contains("没有核心日志"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
