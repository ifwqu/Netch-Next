//! Core config builder — turns a scene (node + modes + target processes) into a
//! Mihomo config. The node keeps its original share link (`raw`), so credentials
//! and transport options can be mapped into a real proxy entry.
//!
//! Config text is assembled as YAML where each structured value is emitted as a
//! JSON flow mapping (valid YAML for go-yaml / mihomo).

use base64::engine::general_purpose::{STANDARD_NO_PAD, URL_SAFE_NO_PAD};
use base64::Engine as _;
use serde_json::{json, Value};
use std::collections::HashMap;

pub struct SceneScope {
    pub has_process: bool,
    pub has_tun: bool,
    pub has_web: bool,
    pub has_share: bool,
    pub processes: Vec<String>,
}

pub struct ConfigPlan {
    pub yaml: String,
    pub node_name: String,
    pub scope: String,
    pub rules: Vec<String>,
    pub full_proxy: bool,
}

fn find_scene<'a>(state: &'a Value, scene_id: &str) -> Result<&'a Value, String> {
    state
        .get("scenes")
        .and_then(|v| v.as_array())
        .and_then(|arr| {
            arr.iter()
                .find(|s| s.get("id").and_then(|v| v.as_str()) == Some(scene_id))
        })
        .ok_or_else(|| "找不到该场景，请刷新后重试".to_string())
}

fn mode_type_for<'a>(id: &str, modes: &'a [Value]) -> &'a str {
    if let Some(t) = modes
        .iter()
        .find(|m| m.get("id").and_then(|v| v.as_str()) == Some(id))
        .and_then(|m| m.get("type"))
        .and_then(|v| v.as_str())
    {
        return t;
    }
    if id.starts_with("process/") {
        "process"
    } else if id.starts_with("tun/") {
        "tun"
    } else if id.starts_with("web/") {
        "web"
    } else if id.starts_with("share/") {
        "share"
    } else {
        ""
    }
}

pub fn scene_scope(state: &Value, scene_id: &str) -> Result<SceneScope, String> {
    let scene = find_scene(state, scene_id)?;
    let modes = state
        .get("modes")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let mut scope = SceneScope {
        has_process: false,
        has_tun: false,
        has_web: false,
        has_share: false,
        processes: Vec::new(),
    };
    if let Some(ids) = scene.get("modeIds").and_then(|v| v.as_array()) {
        for id in ids.iter().filter_map(|v| v.as_str()) {
            match mode_type_for(id, &modes) {
                "process" => scope.has_process = true,
                "tun" => scope.has_tun = true,
                "web" => scope.has_web = true,
                "share" => scope.has_share = true,
                _ => {}
            }
        }
    }
    if let Some(procs) = scene.get("processes").and_then(|v| v.as_array()) {
        for p in procs.iter().filter_map(|v| v.as_str()) {
            let cleaned = p
                .trim()
                .trim_matches('"')
                .rsplit(['\\', '/'])
                .next()
                .unwrap_or("")
                .trim()
                .to_string();
            if !cleaned.is_empty()
                && !scope
                    .processes
                    .iter()
                    .any(|x: &String| x.eq_ignore_ascii_case(&cleaned))
            {
                scope.processes.push(cleaned);
            }
        }
    }
    Ok(scope)
}

pub fn build_config(
    state: &Value,
    scene_id: &str,
    mixed_port: u16,
    tun_enabled: bool,
) -> Result<ConfigPlan, String> {
    let scene = find_scene(state, scene_id)?;
    let node_id = scene.get("nodeId").and_then(|v| v.as_str()).unwrap_or("");
    let node = state
        .get("nodes")
        .and_then(|v| v.as_array())
        .and_then(|arr| {
            arr.iter()
                .find(|n| n.get("id").and_then(|v| v.as_str()) == Some(node_id))
        })
        .ok_or_else(|| "场景绑定的节点不存在，请重新选择节点".to_string())?;
    let raw = node.get("raw").and_then(|v| v.as_str()).unwrap_or("").trim();
    if raw.is_empty() {
        return Err(
            "该节点没有保存原始分享链接（旧版本导入的节点）；请到「节点」页重新导入订阅或分享链接"
                .to_string(),
        );
    }
    let node_name = node
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("节点")
        .to_string();
    let proxy = proxy_from_link(raw, &node_name)?;

    let scope = scene_scope(state, scene_id)?;
    let procs: Vec<String> = scope
        .processes
        .iter()
        .map(|p| p.replace(',', " ").trim().to_string())
        .filter(|p| !p.is_empty())
        .collect();
    let full_proxy = procs.is_empty();
    let mut rules: Vec<String> = if full_proxy {
        vec!["MATCH,PROXY".to_string()]
    } else {
        let mut r: Vec<String> = procs
            .iter()
            .map(|p| format!("PROCESS-NAME,{p},PROXY"))
            .collect();
        r.push("MATCH,DIRECT".to_string());
        r
    };
    let scope_label = if full_proxy {
        "全局代理".to_string()
    } else {
        format!("只代理 {}", procs.join("、"))
    };

    let mut y = String::new();
    y.push_str(&format!(
        "mixed-port: {mixed_port}\nallow-lan: false\nbind-address: 127.0.0.1\nmode: rule\nlog-level: info\nipv6: false\nfind-process-mode: always\nunified-delay: true\nexternal-controller: 127.0.0.1:{}\n",
        mixed_port.saturating_add(1)
    ));
    y.push_str(
        "dns:\n  enable: true\n  ipv6: false\n  enhanced-mode: fake-ip\n  fake-ip-range: 198.18.0.1/16\n  default-nameserver: [\"223.5.5.5\", \"119.29.29.29\"]\n  nameserver: [\"223.5.5.5\", \"119.29.29.29\"]\n",
    );
    if tun_enabled {
        y.push_str(
            "tun:\n  enable: true\n  stack: mixed\n  auto-route: true\n  auto-detect-interface: true\n  dns-hijack:\n    - \"any:53\"\n  strict-route: false\n",
        );
    }
    y.push_str("proxies:\n  - ");
    y.push_str(&serde_json::to_string(&proxy).map_err(|e| e.to_string())?);
    y.push('\n');
    y.push_str("proxy-groups:\n  - {\"name\":\"PROXY\",\"type\":\"select\",\"proxies\":[\"node\"]}\n");
    y.push_str("rules:\n");
    for r in &rules {
        y.push_str("  - ");
        y.push_str(&serde_json::to_string(r).map_err(|e| e.to_string())?);
        y.push('\n');
    }
    rules.shrink_to_fit();

    Ok(ConfigPlan {
        yaml: y,
        node_name,
        scope: scope_label,
        rules,
        full_proxy,
    })
}

/* ---------------- link → mihomo proxy ---------------- */

fn b64_decode(input: &str) -> Option<Vec<u8>> {
    let cleaned: String = input.trim().chars().filter(|c| !c.is_whitespace()).collect();
    let cleaned = cleaned.trim_end_matches('=');
    STANDARD_NO_PAD
        .decode(cleaned)
        .or_else(|_| URL_SAFE_NO_PAD.decode(cleaned))
        .ok()
}

fn pct_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16);
            let lo = (bytes[i + 2] as char).to_digit(16);
            if let (Some(h), Some(l)) = (hi, lo) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn query_map(qs: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for pair in qs.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        map.insert(k.to_ascii_lowercase(), pct_decode(v));
    }
    map
}

fn split_host_port(input: &str, default_port: u16) -> Option<(String, u16)> {
    let s = input.trim().trim_end_matches('/');
    if s.is_empty() {
        return None;
    }
    if let Some(rest) = s.strip_prefix('[') {
        let (host, after) = rest.split_once(']')?;
        let port = after
            .strip_prefix(':')
            .and_then(|p| p.parse().ok())
            .unwrap_or(default_port);
        return Some((host.to_string(), port));
    }
    match s.rsplit_once(':') {
        Some((host, port)) if !host.is_empty() && !host.contains(':') => {
            Some((host.to_string(), port.parse().unwrap_or(default_port)))
        }
        _ => Some((s.to_string(), default_port)),
    }
}

fn strip_fragment(s: &str) -> &str {
    s.split('#').next().unwrap_or(s)
}

fn authority(rest: &str) -> Option<(String, String, u16, HashMap<String, String>)> {
    let no_frag = strip_fragment(rest);
    let (body, qs) = no_frag.split_once('?').unwrap_or((no_frag, ""));
    let (user, hostport) = body.rsplit_once('@')?;
    let (host, port) = split_host_port(hostport, 443)?;
    Some((user.to_string(), host, port, query_map(qs)))
}

fn transport_fields(p: &mut Value, q: &HashMap<String, String>, host: &str) {
    let net = q
        .get("type")
        .or_else(|| q.get("net"))
        .map(|s| s.to_lowercase())
        .unwrap_or_else(|| "tcp".into());
    match net.as_str() {
        "ws" | "websocket" => {
            p["network"] = json!("ws");
            let mut ws = json!({ "path": q.get("path").cloned().unwrap_or_else(|| "/".into()) });
            if let Some(h) = q.get("host") {
                if !h.is_empty() {
                    ws["headers"] = json!({ "Host": h });
                }
            }
            p["ws-opts"] = ws;
        }
        "grpc" => {
            p["network"] = json!("grpc");
            p["grpc-opts"] = json!({
                "grpc-service-name": q.get("servicename").or_else(|| q.get("path")).cloned().unwrap_or_default()
            });
        }
        "xhttp" | "splithttp" => {
            p["network"] = json!("xhttp");
            let mut x = json!({ "path": q.get("path").cloned().unwrap_or_else(|| "/".into()) });
            if let Some(h) = q.get("host") {
                if !h.is_empty() {
                    x["host"] = json!(h);
                }
            }
            if let Some(m) = q.get("mode") {
                if !m.is_empty() {
                    x["mode"] = json!(m);
                }
            }
            p["xhttp-opts"] = x;
        }
        "http" | "h2" => {
            p["network"] = json!("h2");
            let hostv = q
                .get("host")
                .cloned()
                .filter(|h| !h.is_empty())
                .unwrap_or_else(|| host.to_string());
            p["h2-opts"] = json!({
                "path": q.get("path").cloned().unwrap_or_else(|| "/".into()),
                "host": [hostv]
            });
        }
        _ => {
            p["network"] = json!("tcp");
        }
    }
}

fn tls_fields(p: &mut Value, q: &HashMap<String, String>, host: &str, force_tls: bool) {
    let sec = q.get("security").map(|s| s.to_lowercase()).unwrap_or_default();
    let is_reality = sec == "reality";
    let is_tls = force_tls || is_reality || sec == "tls" || sec == "xtls";
    if !is_tls {
        return;
    }
    p["tls"] = json!(true);
    let sni = q
        .get("sni")
        .or_else(|| q.get("peer"))
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| host.to_string());
    p["servername"] = json!(sni);
    let fp = q
        .get("fp")
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "chrome".into());
    p["client-fingerprint"] = json!(fp);
    if is_reality {
        if let Some(pbk) = q.get("pbk").filter(|s| !s.is_empty()) {
            p["reality-opts"] = json!({
                "public-key": pbk,
                "short-id": q.get("sid").cloned().unwrap_or_default()
            });
        }
    }
    let insecure = q
        .get("insecure")
        .or_else(|| q.get("allowinsecure"))
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false);
    if insecure {
        p["skip-cert-verify"] = json!(true);
    }
}

fn vless_proxy(rest: &str) -> Result<Value, String> {
    let (user, host, port, q) =
        authority(rest).ok_or_else(|| "VLESS 链接格式无效".to_string())?;
    let mut p = json!({
        "name": "node", "type": "vless", "server": host, "port": port,
        "uuid": pct_decode(&user), "udp": true
    });
    tls_fields(&mut p, &q, &host, false);
    if let Some(flow) = q.get("flow") {
        if !flow.is_empty() {
            p["flow"] = json!(flow);
        }
    }
    transport_fields(&mut p, &q, &host);
    Ok(p)
}

fn trojan_proxy(rest: &str) -> Result<Value, String> {
    let (user, host, port, q) =
        authority(rest).ok_or_else(|| "Trojan 链接格式无效".to_string())?;
    let mut p = json!({
        "name": "node", "type": "trojan", "server": host, "port": port,
        "password": pct_decode(&user), "udp": true
    });
    tls_fields(&mut p, &q, &host, true);
    transport_fields(&mut p, &q, &host);
    Ok(p)
}

fn hysteria2_proxy(rest: &str) -> Result<Value, String> {
    let (user, host, port, q) =
        authority(rest).ok_or_else(|| "Hysteria2 链接格式无效".to_string())?;
    let mut p = json!({
        "name": "node", "type": "hysteria2", "server": host, "port": port,
        "password": pct_decode(&user), "udp": true
    });
    tls_fields(&mut p, &q, &host, true);
    if let Some(sni) = q.get("sni").filter(|s| !s.is_empty()) {
        p["sni"] = json!(sni);
    }
    Ok(p)
}

fn tuic_proxy(rest: &str) -> Result<Value, String> {
    let (user, host, port, q) =
        authority(rest).ok_or_else(|| "TUIC 链接格式无效".to_string())?;
    let decoded = pct_decode(&user);
    let (uuid, password) = decoded
        .split_once(':')
        .ok_or_else(|| "TUIC 链接缺少 uuid:password".to_string())?;
    let mut p = json!({
        "name": "node", "type": "tuic", "server": host, "port": port,
        "uuid": uuid, "password": password, "udp": true
    });
    tls_fields(&mut p, &q, &host, true);
    if let Some(sni) = q.get("sni").filter(|s| !s.is_empty()) {
        p["sni"] = json!(sni);
    }
    if let Some(cc) = q.get("congestion_controller").or_else(|| q.get("congestion-controller")) {
        if !cc.is_empty() {
            p["congestion-controller"] = json!(cc);
        }
    }
    Ok(p)
}

fn socks_proxy(rest: &str) -> Result<Value, String> {
    let (user, host, port, _q) =
        authority(rest).ok_or_else(|| "SOCKS5 链接格式无效".to_string())?;
    let mut p = json!({
        "name": "node", "type": "socks5", "server": host, "port": port, "udp": true
    });
    let decoded = pct_decode(&user);
    if let Some((u, pw)) = decoded.split_once(':') {
        p["username"] = json!(u);
        p["password"] = json!(pw);
    } else if !decoded.is_empty() {
        p["username"] = json!(decoded);
    }
    Ok(p)
}

fn ss_proxy(rest: &str) -> Result<Value, String> {
    let no_frag = strip_fragment(rest);
    let body = no_frag.split_once('?').map(|(b, _)| b).unwrap_or(no_frag);
    let (creds, hostport) = match body.rsplit_once('@') {
        Some((c, hp)) => {
            let creds = match b64_decode(c) {
                Some(bytes) => String::from_utf8_lossy(&bytes).to_string(),
                None => pct_decode(c),
            };
            (creds, hp.to_string())
        }
        None => {
            let bytes = b64_decode(body).ok_or_else(|| "Shadowsocks 链接无法解码".to_string())?;
            let full = String::from_utf8_lossy(&bytes).to_string();
            let (c, hp) = full
                .rsplit_once('@')
                .ok_or_else(|| "Shadowsocks 链接缺少服务器地址".to_string())?;
            (c.to_string(), hp.to_string())
        }
    };
    let (method, password) = creds
        .split_once(':')
        .ok_or_else(|| "Shadowsocks 链接缺少加密方式".to_string())?;
    let (host, port) =
        split_host_port(&hostport, 8388).ok_or_else(|| "Shadowsocks 链接格式无效".to_string())?;
    Ok(json!({
        "name": "node", "type": "ss", "server": host, "port": port,
        "cipher": method, "password": password, "udp": true
    }))
}

fn vmess_proxy(rest: &str) -> Result<Value, String> {
    let body = strip_fragment(rest).split('?').next().unwrap_or("");
    let bytes = b64_decode(body).ok_or_else(|| "VMess 链接无法解码".to_string())?;
    let v: Value = serde_json::from_slice(&bytes).map_err(|_| "VMess 链接 JSON 无效".to_string())?;
    let server = v.get("add").and_then(|x| x.as_str()).unwrap_or("");
    let port = v
        .get("port")
        .and_then(|x| x.as_str())
        .and_then(|s| s.parse::<u16>().ok())
        .or_else(|| v.get("port").and_then(|x| x.as_u64()).map(|p| p as u16))
        .unwrap_or(443);
    let id = v.get("id").and_then(|x| x.as_str()).unwrap_or("");
    if server.is_empty() || id.is_empty() {
        return Err("VMess 链接缺少服务器或 UUID".to_string());
    }
    let aid = v
        .get("aid")
        .and_then(|x| x.as_u64())
        .or_else(|| v.get("aid").and_then(|x| x.as_str()).and_then(|s| s.parse().ok()))
        .unwrap_or(0);
    let net = v.get("net").and_then(|x| x.as_str()).unwrap_or("tcp").to_lowercase();
    let tls_on = v.get("tls").and_then(|x| x.as_str()).map(|s| s == "tls").unwrap_or(false);
    let host = v.get("host").and_then(|x| x.as_str()).unwrap_or("");
    let path = v.get("path").and_then(|x| x.as_str()).unwrap_or("");
    let sni = v.get("sni").and_then(|x| x.as_str()).unwrap_or("");
    let mut p = json!({
        "name": "node", "type": "vmess", "server": server, "port": port,
        "uuid": id, "alterId": aid, "cipher": "auto", "udp": true
    });
    if tls_on {
        p["tls"] = json!(true);
        p["servername"] = json!(if !sni.is_empty() { sni } else if !host.is_empty() { host } else { server });
        p["client-fingerprint"] = json!("chrome");
        p["skip-cert-verify"] = json!(true);
    }
    match net.as_str() {
        "ws" => {
            p["network"] = json!("ws");
            let mut ws = json!({ "path": if path.is_empty() { "/" } else { path } });
            if !host.is_empty() {
                ws["headers"] = json!({ "Host": host });
            }
            p["ws-opts"] = ws;
        }
        "grpc" => {
            p["network"] = json!("grpc");
            p["grpc-opts"] = json!({ "grpc-service-name": path });
        }
        "h2" | "http" => {
            p["network"] = json!("h2");
            let hv = if host.is_empty() { server } else { host };
            p["h2-opts"] = json!({ "path": if path.is_empty() { "/" } else { path }, "host": [hv] });
        }
        _ => {
            p["network"] = json!("tcp");
        }
    }
    Ok(p)
}

pub fn proxy_from_link(raw: &str, _fallback_name: &str) -> Result<Value, String> {
    let link = raw.trim();
    let (scheme, rest) = link
        .split_once("://")
        .ok_or_else(|| "节点链接格式无效".to_string())?;
    match scheme.to_ascii_lowercase().as_str() {
        "vless" => vless_proxy(rest),
        "vmess" => vmess_proxy(rest),
        "trojan" => trojan_proxy(rest),
        "hysteria2" | "hy2" => hysteria2_proxy(rest),
        "tuic" => tuic_proxy(rest),
        "ss" => ss_proxy(rest),
        "socks5" | "socks" => socks_proxy(rest),
        "ssr" => Err("暂不支持 SSR 节点的内核配置，请改用其他节点".to_string()),
        other => Err(format!("暂不支持将 {other} 节点交给 mihomo 运行")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixtures(raw: &str, mode_ids: Value, processes: Value) -> Value {
        json!({
            "nodes": [
                { "id": "n1", "name": "节点 A", "protocol": "vless", "address": "edge.example.com", "port": 443, "raw": raw }
            ],
            "modes": [
                { "id": "process/Custom", "type": "process" },
                { "id": "process/Global", "type": "process" },
                { "id": "tun/Global", "type": "tun" },
                { "id": "web/PAC", "type": "web" }
            ],
            "scenes": [
                { "id": "sc1", "name": "测试", "nodeId": "n1", "modeIds": mode_ids, "processes": processes }
            ]
        })
    }

    #[test]
    fn vless_reality_maps_to_mihomo_proxy() {
        let link = "vless://11111111-2222-3333-4444-555555555555@edge.example.com:443?encryption=none&flow=xtls-rprx-vision&security=reality&sni=www.microsoft.com&fp=chrome&pbk=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG&sid=1a2b3c4d&type=tcp#%E8%8A%82%E7%82%B9";
        let st = fixtures(link, json!(["web/PAC"]), json!([]));
        let plan = build_config(&st, "sc1", 2080, false).expect("config");
        assert!(plan.yaml.contains("\"type\":\"vless\""));
        assert!(plan.yaml.contains("\"flow\":\"xtls-rprx-vision\""));
        assert!(plan.yaml.contains("\"reality-opts\""));
        assert!(plan.yaml.contains("\"public-key\":\"abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG\""));
        assert!(plan.yaml.contains("\"short-id\":\"1a2b3c4d\""));
        assert!(plan.yaml.contains("\"servername\":\"www.microsoft.com\""));
        assert!(plan.yaml.contains("\"network\":\"tcp\""));
        assert!(plan.yaml.contains("find-process-mode: always"), "process lookup stays on so connections always carry process names");
        assert_eq!(plan.rules, vec!["MATCH,PROXY".to_string()]);
        assert!(plan.full_proxy);
        assert!(!plan.yaml.contains("tun:"));
    }

    #[test]
    fn vless_xhttp_maps_transport_opts() {
        let link = "vless://11111111-2222-3333-4444-555555555555@cdn.example.com:443?encryption=none&security=tls&sni=cdn.example.com&fp=chrome&type=xhttp&host=cdn.example.com&path=%2Fabc&mode=auto#X";
        let st = fixtures(link, json!(["web/PAC"]), json!([]));
        let plan = build_config(&st, "sc1", 2080, false).expect("config");
        assert!(plan.yaml.contains("\"network\":\"xhttp\""));
        assert!(plan.yaml.contains("\"xhttp-opts\""));
        assert!(plan.yaml.contains("\"path\":\"/abc\""));
        assert!(plan.yaml.contains("\"mode\":\"auto\""));
    }

    #[test]
    fn hysteria2_and_trojan_links_map() {
        let hy = "hysteria2://secret-pass@us.example.org:20000/?sni=us.example.org&insecure=0#HY";
        let st = fixtures(hy, json!(["tun/Global"]), json!([]));
        let plan = build_config(&st, "sc1", 2080, true).expect("hy2 config");
        assert!(plan.yaml.contains("\"type\":\"hysteria2\""));
        assert!(plan.yaml.contains("\"password\":\"secret-pass\""));
        assert!(plan.yaml.contains("\"sni\":\"us.example.org\""));
        assert!(plan.yaml.contains("tun:"));
        assert!(plan.yaml.contains("auto-route: true"));

        let tr = "trojan://p%40ss@t.example.org:443?sni=t.example.org&type=ws&path=%2Fws#T";
        let st2 = fixtures(tr, json!(["process/Global"]), json!([]));
        let plan2 = build_config(&st2, "sc1", 2080, false).expect("trojan config");
        assert!(plan2.yaml.contains("\"type\":\"trojan\""));
        assert!(plan2.yaml.contains("\"password\":\"p@ss\""));
        assert!(plan2.yaml.contains("\"network\":\"ws\""));
        assert!(plan2.yaml.contains("\"path\":\"/ws\""));
    }

    #[test]
    fn process_rules_only_proxy_named_processes() {
        let link = "vless://11111111-2222-3333-4444-555555555555@edge.example.com:443?encryption=none&security=tls&sni=edge.example.com&type=tcp#N";
        let st = fixtures(link, json!(["process/Custom"]), json!(["TslGame.exe", "C:\\Games\\Launcher.exe"]));
        let scope = scene_scope(&st, "sc1").expect("scope");
        assert!(scope.has_process);
        assert_eq!(scope.processes, vec!["TslGame.exe".to_string(), "Launcher.exe".to_string()]);
        let plan = build_config(&st, "sc1", 2080, false).expect("config");
        assert_eq!(
            plan.rules,
            vec![
                "PROCESS-NAME,TslGame.exe,PROXY".to_string(),
                "PROCESS-NAME,Launcher.exe,PROXY".to_string(),
                "MATCH,DIRECT".to_string()
            ]
        );
        assert!(!plan.full_proxy);
        assert!(plan.yaml.contains("\"PROCESS-NAME,TslGame.exe,PROXY\""));
    }

    #[test]
    fn empty_process_list_falls_back_to_full_proxy_and_missing_raw_errors() {
        let link = "vless://11111111-2222-3333-4444-555555555555@edge.example.com:443?encryption=none&security=tls&type=tcp#N";
        let st = fixtures(link, json!(["process/Global"]), json!([]));
        let plan = build_config(&st, "sc1", 2080, false).expect("config");
        assert!(plan.full_proxy);
        assert_eq!(plan.rules, vec!["MATCH,PROXY".to_string()]);

        let st2 = fixtures("", json!(["web/PAC"]), json!([]));
        let err = build_config(&st2, "sc1", 2080, false).err().expect("must error without raw link");
        assert!(err.contains("原始分享链接"));
    }
}
