//! Share-link parser — turns clipboard text into UI nodes.
//!
//! Supported schemes: vless, vmess, trojan, ss, ssr, hysteria2 / hy2, tuic,
//! socks5 / socks. Parsing runs entirely in Rust and is covered by unit tests.

use base64::engine::general_purpose::{STANDARD_NO_PAD, URL_SAFE_NO_PAD};
use base64::Engine as _;
use serde::Serialize;
use std::collections::HashMap;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ParsedNode {
    pub id: String,
    pub name: String,
    pub protocol: String,
    pub address: String,
    pub port: u16,
    pub group: String,
    pub cc: String,
    pub latency: Option<u32>,
    pub udp: bool,
    pub transport: String,
    pub tls: bool,
    pub demo: bool,
    /// Original share link (credentials + transport params) kept so the engine can build a real core config.
    pub raw: String,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub nodes: Vec<ParsedNode>,
    pub ignored: Vec<String>,
    /// "plain" (share links), "base64" (Base64-wrapped subscription), "clash-yaml", "empty"
    pub format: String,
    pub clash_yaml: bool,
    pub bytes: usize,
}

/* ---------------- helpers ---------------- */

fn fnv1a64(s: &str) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in s.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

fn b64(input: &str) -> Option<Vec<u8>> {
    let cleaned: String = input
        .trim()
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect();
    let cleaned = cleaned.trim_end_matches('=');
    STANDARD_NO_PAD
        .decode(cleaned)
        .or_else(|_| URL_SAFE_NO_PAD.decode(cleaned))
        .ok()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn pct(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn qmap(query: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for pair in query.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        map.insert(k.to_ascii_lowercase(), pct(v));
    }
    map
}

fn split_link(rest: &str) -> (&str, &str, String) {
    let (no_frag, frag) = rest.split_once('#').unwrap_or((rest, ""));
    let (body, query) = no_frag.split_once('?').unwrap_or((no_frag, ""));
    (body, query, pct(frag).trim().to_string())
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
        Some((host, _)) if host.contains(':') => Some((s.to_string(), default_port)),
        _ => Some((s.to_string(), default_port)),
    }
}

fn guess_cc(name: &str, host: &str) -> &'static str {
    let keywords: &[(&str, &str)] = &[
        ("东京", "JP"), ("日本", "JP"), ("大阪", "JP"), ("tokyo", "JP"), ("japan", "JP"), ("osaka", "JP"),
        ("新加坡", "SG"), ("狮城", "SG"), ("singapore", "SG"),
        ("香港", "HK"), ("维港", "HK"), ("hong kong", "HK"),
        ("首尔", "KR"), ("韩国", "KR"), ("seoul", "KR"), ("korea", "KR"),
        ("台北", "TW"), ("台湾", "TW"), ("taipei", "TW"), ("taiwan", "TW"),
        ("洛杉矶", "US"), ("美国", "US"), ("西雅图", "US"), ("los angeles", "US"), ("usa", "US"),
        ("伦敦", "GB"), ("英国", "GB"), ("london", "GB"),
        ("法兰克福", "DE"), ("德国", "DE"), ("frankfurt", "DE"),
        ("悉尼", "AU"), ("澳洲", "AU"), ("sydney", "AU"),
        ("孟买", "IN"), ("印度", "IN"), ("mumbai", "IN"),
        ("巴黎", "FR"), ("法国", "FR"), ("paris", "FR"),
        ("阿姆斯特丹", "NL"), ("荷兰", "NL"),
        ("多伦多", "CA"), ("加拿大", "CA"),
        ("圣何塞", "US"), ("硅谷", "US"),
    ];
    let lower_name = name.to_lowercase();
    let lower_host = host.to_lowercase();
    for (kw, cc) in keywords {
        if lower_name.contains(kw) || lower_host.contains(kw) {
            return cc;
        }
    }
    /* Uppercase country-code tokens in the name ("US NODE A") and a 2-letter
       first host label ("us.example.org") — real subscriptions often name nodes this way. */
    const CODES: &[(&str, &str)] = &[
        ("US", "US"), ("USA", "US"), ("JP", "JP"), ("SG", "SG"), ("HK", "HK"), ("KR", "KR"),
        ("TW", "TW"), ("UK", "GB"), ("GB", "GB"), ("DE", "DE"), ("FR", "FR"), ("NL", "NL"),
        ("CA", "CA"), ("AU", "AU"), ("IN", "IN"), ("RU", "RU"), ("TR", "TR"), ("BR", "BR"),
        ("SE", "SE"), ("FI", "FI"), ("CH", "CH"), ("IT", "IT"), ("ES", "ES"), ("PL", "PL"),
        ("UA", "UA"), ("AE", "AE"), ("MY", "MY"), ("TH", "TH"), ("VN", "VN"), ("PH", "PH"),
        ("ID", "ID"), ("MO", "MO"),
    ];
    for tok in name.split(|c: char| !c.is_ascii_alphanumeric()) {
        if (tok.len() == 2 || tok.len() == 3) && !tok.chars().any(|c| c.is_ascii_lowercase()) {
            if let Some((_, cc)) = CODES.iter().find(|(code, _)| *code == tok) {
                return cc;
            }
        }
    }
    let first_label = lower_host.split('.').next().unwrap_or("");
    if first_label.len() == 2 && first_label != "ww" {
        if let Some((_, cc)) = CODES.iter().find(|(code, _)| code.eq_ignore_ascii_case(first_label)) {
            return cc;
        }
    }
    for (tld, cc) in [(".jp", "JP"), (".sg", "SG"), (".kr", "KR"), (".hk", "HK"), (".tw", "TW"), (".de", "DE"), (".uk", "GB"), (".au", "AU"), (".in", "IN"), (".us", "US")] {
        if lower_host.ends_with(tld) {
            return cc;
        }
    }
    "UN"
}

fn build(protocol: &str, address: &str, port: u16, name: &str, transport: &str, tls: bool, udp: bool) -> ParsedNode {
    let address = address.trim().trim_matches(['[', ']']).to_string();
    let name = if name.trim().is_empty() {
        format!("{address}:{port}")
    } else {
        name.trim().to_string()
    };
    let id = format!("imp-{:x}", fnv1a64(&format!("{protocol}|{address}|{port}|{name}")));
    let cc = guess_cc(&name, &address).to_string();
    ParsedNode {
        id,
        name,
        protocol: protocol.to_string(),
        address,
        port,
        group: "导入节点".into(),
        cc,
        latency: None,
        udp,
        transport: transport.to_string(),
        tls,
        demo: false,
        raw: String::new(),
    }
}

fn transport_of(net: &str, security: &str) -> (&'static str, bool) {
    let tls = matches!(security, "tls" | "reality" | "xtls");
    match net {
        "ws" | "websocket" => ("WS", tls),
        "grpc" => ("gRPC", tls),
        "xhttp" | "splithttp" => ("XHTTP", tls),
        "http" | "h2" => ("H2", tls),
        "kcp" => ("mKCP", false),
        "quic" => ("QUIC", true),
        _ => {
            if security == "reality" {
                ("REALITY", true)
            } else if tls {
                ("TLS", true)
            } else {
                ("TCP", false)
            }
        }
    }
}

/* ---------------- scheme parsers ---------------- */

fn parse_authority(scheme: &str, rest: &str) -> Option<ParsedNode> {
    let (body, query, name) = split_link(rest);
    let (_user, hostport) = body.rsplit_once('@')?;
    let (addr, port) = split_host_port(hostport, 443)?;
    let q = qmap(query);

    match scheme {
        "vless" | "trojan" => {
            let net = q
                .get("type")
                .or_else(|| q.get("net"))
                .map(|s| s.as_str())
                .unwrap_or("tcp");
            let sec = q.get("security").map(|s| s.as_str()).unwrap_or("");
            let (transport, tls) = transport_of(net, sec);
            Some(build(scheme, &addr, port, &name, transport, tls || scheme == "trojan", true))
        }
        "hysteria2" | "hy2" => Some(build("hysteria2", &addr, port, &name, "QUIC", true, true)),
        "tuic" => Some(build("tuic", &addr, port, &name, "QUIC", true, true)),
        "socks5" | "socks" => Some(build("socks5", &addr, port, &name, "TCP", false, true)),
        _ => None,
    }
}

fn parse_ss(rest: &str) -> Option<ParsedNode> {
    let (body, query, name) = split_link(rest);
    let decoded;
    let body_ref: &str = if body.contains('@') {
        body
    } else {
        decoded = String::from_utf8(b64(body)?).ok()?;
        &decoded
    };
    let (_user, hostport) = body_ref.rsplit_once('@')?;
    let (addr, port) = split_host_port(hostport, 8388)?;
    let q = qmap(query);
    let transport = q
        .get("plugin")
        .map(|p| p.split(';').next().unwrap_or(p).to_string())
        .filter(|p| !p.is_empty())
        .unwrap_or_else(|| "AEAD".into());
    Some(build("shadowsocks", &addr, port, &name, &transport, false, true))
}

fn parse_ssr(rest: &str) -> Option<ParsedNode> {
    let raw = rest.split('#').next().unwrap_or(rest);
    let decoded = String::from_utf8(b64(raw)?).ok()?;
    let (main, query) = match decoded.split_once("/?") {
        Some((a, b)) => (a, b),
        None => match decoded.split_once('?') {
            Some((a, b)) => (a, b),
            None => (decoded.as_str(), ""),
        },
    };
    let segs: Vec<&str> = main.split(':').collect();
    if segs.len() < 6 {
        return None;
    }
    let addr = segs[0].to_string();
    let port: u16 = segs[1].parse().ok()?;
    let obfs = segs[4];
    let q = qmap(query);
    let name = q
        .get("remarks")
        .and_then(|r| b64(r))
        .map(|b| String::from_utf8_lossy(&b).into_owned())
        .unwrap_or_default();
    Some(build("shadowsocksr", &addr, port, &name, obfs, false, true))
}

fn parse_vmess(rest: &str) -> Option<ParsedNode> {
    let raw = rest.split('#').next().unwrap_or(rest);
    let decoded = b64(raw)?;
    let v: serde_json::Value = serde_json::from_slice(&decoded).ok()?;
    let addr = v.get("add")?.as_str()?.to_string();
    let port = match v.get("port") {
        Some(serde_json::Value::Number(n)) => n.as_u64()? as u16,
        Some(serde_json::Value::String(s)) => s.parse().ok()?,
        _ => 443,
    };
    let name = v.get("ps").and_then(|x| x.as_str()).unwrap_or("");
    let net = v.get("net").and_then(|x| x.as_str()).unwrap_or("tcp");
    let sec = v.get("tls").and_then(|x| x.as_str()).unwrap_or("");
    let (transport, tls) = transport_of(net, sec);
    Some(build("vmess", &addr, port, name, transport, tls, true))
}

/// Parse one line. Returns `None` for unsupported / malformed input.
pub fn parse_line(line: &str) -> Option<ParsedNode> {
    let line = line.trim();
    let (scheme, rest) = line.split_once("://")?;
    let mut node = match scheme.to_ascii_lowercase().as_str() {
        "vless" => parse_authority("vless", rest),
        "trojan" => parse_authority("trojan", rest),
        "hysteria2" | "hy2" => parse_authority("hysteria2", rest),
        "tuic" => parse_authority("tuic", rest),
        "socks5" | "socks" => parse_authority("socks5", rest),
        "ss" => parse_ss(rest),
        "ssr" => parse_ssr(rest),
        "vmess" => parse_vmess(rest),
        _ => None,
    }?;
    node.raw = line.to_string();
    Some(node)
}

/// Rough Clash / Mihomo YAML detection (top-level keys) — not supported yet, but worth
/// telling the user precisely instead of dumping every line into "ignored".
pub fn looks_like_clash_yaml(text: &str) -> bool {
    text.lines().take(80).any(|l| {
        let t = l.trim_start();
        t.starts_with("proxies:")
            || t.starts_with("proxy-groups:")
            || t.starts_with("proxy-providers:")
            || t.starts_with("mixed-port:")
    })
}

/// Decode a subscription response body into share-link text.
/// Accepts plain share links or a Base64-wrapped list; returns `(text, "plain" | "base64")`.
pub fn decode_subscription_body(body: &str) -> Option<(String, &'static str)> {
    let trimmed = body.trim_start_matches('\u{feff}').trim();
    if trimmed.is_empty() || looks_like_clash_yaml(trimmed) {
        return None;
    }
    if trimmed.contains("://") {
        return Some((trimmed.to_string(), "plain"));
    }
    let bytes = b64(trimmed)?;
    let decoded = String::from_utf8_lossy(&bytes)
        .trim_start_matches('\u{feff}')
        .trim()
        .to_string();
    if decoded.contains("://") && !looks_like_clash_yaml(&decoded) {
        return Some((decoded, "base64"));
    }
    None
}

pub fn import_text(text: &str) -> ImportResult {
    let body = text.trim_start_matches('\u{feff}');
    let bytes = body.len();
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return ImportResult { nodes: vec![], ignored: vec![], format: "empty".into(), clash_yaml: false, bytes };
    }
    if looks_like_clash_yaml(trimmed) {
        return ImportResult { nodes: vec![], ignored: vec![], format: "clash-yaml".into(), clash_yaml: true, bytes };
    }
    let decoded;
    let mut format = "plain";
    let mut source = trimmed;
    /* Pasting a raw Base64 subscription blob (no "://" at all) works too. */
    if !trimmed.contains("://") {
        if let Some((d, f)) = decode_subscription_body(trimmed) {
            decoded = d;
            source = &decoded;
            format = f;
        } else if let Some(raw) = b64(trimmed) {
            /* Base64-wrapped Clash YAML is common; name it instead of dumping every line. */
            let text = String::from_utf8_lossy(&raw).trim().to_string();
            if looks_like_clash_yaml(&text) {
                return ImportResult { nodes: vec![], ignored: vec![], format: "clash-yaml".into(), clash_yaml: true, bytes };
            }
        }
    }
    let mut nodes = Vec::new();
    let mut ignored = Vec::new();
    for raw in source.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        match parse_line(line) {
            Some(node) => {
                if !nodes.iter().any(|n: &ParsedNode| n.id == node.id) {
                    nodes.push(node);
                }
            }
            None => {
                let preview: String = line.chars().take(48).collect();
                ignored.push(preview);
            }
        }
    }
    ImportResult { nodes, ignored, format: format.to_string(), clash_yaml: false, bytes }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn b64s(s: &str) -> String {
        base64::engine::general_purpose::STANDARD.encode(s.as_bytes())
    }

    #[test]
    fn parses_vless_reality() {
        let line = "vless://11111111-2222-3333-4444-555555555555@jp-tok-03.netch.run:443?encryption=none&security=reality&sni=www.microsoft.com&type=tcp#%E4%B8%9C%E4%BA%AC%20%C2%B7%20%E6%96%B0%E5%B9%B2%E7%BA%BF";
        let n = parse_line(line).expect("vless should parse");
        assert_eq!(n.protocol, "vless");
        assert_eq!(n.address, "jp-tok-03.netch.run");
        assert_eq!(n.port, 443);
        assert_eq!(n.name, "东京 · 新干线");
        assert_eq!(n.transport, "REALITY");
        assert!(n.tls);
        assert!(n.udp);
        assert_eq!(n.cc, "JP");
        assert!(!n.demo);
        assert!(n.id.starts_with("imp-"));
    }

    #[test]
    fn parses_vless_ws_tls() {
        let n = parse_line("vless://uuid@example.com:8443?type=ws&security=tls#WS%20Node").unwrap();
        assert_eq!(n.transport, "WS");
        assert!(n.tls);
        assert_eq!(n.name, "WS Node");
        assert_eq!(n.cc, "UN");
    }

    #[test]
    fn parses_trojan_and_hysteria2_and_tuic() {
        let t = parse_line("trojan://pass@sg-sin-02.netch.run:443?security=tls#新加坡 · 狮城 B").unwrap();
        assert_eq!(t.protocol, "trojan");
        assert_eq!(t.transport, "TLS");
        assert!(t.tls);
        assert_eq!(t.cc, "SG");

        let h = parse_line("hy2://auth@us-lax-02.netch.run:8443?sni=x#洛杉矶 · 好莱坞").unwrap();
        assert_eq!(h.protocol, "hysteria2");
        assert_eq!(h.transport, "QUIC");
        assert_eq!(h.cc, "US");

        let u = parse_line("tuic://uuid:pass@kr-icn-02.netch.run:8443#首尔 · 南山").unwrap();
        assert_eq!(u.protocol, "tuic");
        assert_eq!(u.port, 8443);
        assert_eq!(u.cc, "KR");
    }

    #[test]
    fn parses_ss_sip002_and_legacy() {
        let user = b64s("aes-256-gcm:NetchPass");
        let n = parse_line(&format!("ss://{user}@kr-icn-02.netch.run:8388#首尔 · 南山")).unwrap();
        assert_eq!(n.protocol, "shadowsocks");
        assert_eq!(n.address, "kr-icn-02.netch.run");
        assert_eq!(n.port, 8388);
        assert_eq!(n.transport, "AEAD");
        assert_eq!(n.cc, "KR");

        let legacy = b64s("chacha20-ietf-poly1305:pw@1.2.3.4:8388");
        let n2 = parse_line(&format!("ss://{legacy}#Legacy%20SS")).unwrap();
        assert_eq!(n2.address, "1.2.3.4");
        assert_eq!(n2.name, "Legacy SS");
    }

    #[test]
    fn parses_vmess_json() {
        let json = r#"{"v":"2","ps":"东京 · VMess","add":"jp-tok-09.netch.run","port":"443","id":"uuid","aid":"0","net":"ws","type":"none","host":"","path":"/ws","tls":"tls"}"#;
        let n = parse_line(&format!("vmess://{}", b64s(json))).unwrap();
        assert_eq!(n.protocol, "vmess");
        assert_eq!(n.name, "东京 · VMess");
        assert_eq!(n.address, "jp-tok-09.netch.run");
        assert_eq!(n.port, 443);
        assert_eq!(n.transport, "WS");
        assert!(n.tls);
        assert_eq!(n.cc, "JP");
    }

    #[test]
    fn parses_ssr() {
        let inner = format!("in-bom-01.netch.run:8388:origin:aes-256-cfb:plain:{}?remarks={}", b64s("pw"), b64s("孟买 · 季风"));
        let n = parse_line(&format!("ssr://{}", b64s(&inner))).unwrap();
        assert_eq!(n.protocol, "shadowsocksr");
        assert_eq!(n.address, "in-bom-01.netch.run");
        assert_eq!(n.port, 8388);
        assert_eq!(n.name, "孟买 · 季风");
        assert_eq!(n.transport, "plain");
        assert_eq!(n.cc, "IN");
    }

    #[test]
    fn parses_socks5_with_credentials() {
        let n = parse_line("socks5://user:pass@10.0.0.2:1080#Office%20SOCKS").unwrap();
        assert_eq!(n.protocol, "socks5");
        assert_eq!(n.address, "10.0.0.2");
        assert_eq!(n.port, 1080);
        assert_eq!(n.name, "Office SOCKS");
    }

    #[test]
    fn import_text_counts_and_ignores() {
        let text = "\n# comment\nnot-a-link\nhttp://example.com/sub\nvless://uuid@a.example.com:443#A\nvless://uuid@a.example.com:443#A\n";
        let res = import_text(text);
        assert_eq!(res.nodes.len(), 1);
        assert_eq!(res.ignored.len(), 2);
    }

    #[test]
    fn ipv6_host_is_supported() {
        let n = parse_line("trojan://pw@[2001:db8::1]:443#IPv6").unwrap();
        assert_eq!(n.address, "2001:db8::1");
        assert_eq!(n.port, 443);
    }

    #[test]
    fn guess_cc_recognizes_country_tokens_and_host_prefix() {
        /* real-world naming: "US NODE A" on us.example.org */
        assert_eq!(guess_cc("US NODE A", "us.example.org"), "US");
        assert_eq!(guess_cc("US HY2 NODE", "node.example.org"), "US");
        assert_eq!(guess_cc("US NODE B", "cf.example.com"), "US");
        assert_eq!(guess_cc("SG Trojan 01", "edge.example.net"), "SG");
        /* host prefix fallback when the name carries no clue */
        assert_eq!(guess_cc("Node 01", "jp.example.com"), "JP");
        /* no false positives from protocol words / numbers / www */
        assert_eq!(guess_cc("Node 01", "www.example.com"), "UN");
        assert_eq!(guess_cc("NODE D", "www.example.com"), "UN");
    }

    #[test]
    fn decodes_base64_subscription_blob() {
        let links = "vless://uuid@us.example.org:443?security=reality&type=tcp#US%20NODE%20A\n\
hysteria2://pw@us.example.org:20000/?sni=example.com#US%20HY2%20NODE\n\
trojan://pw@sg.example.net:443#SG%20Trojan\n";
        let blob = b64s(links);
        let res = import_text(&blob);
        assert_eq!(res.format, "base64");
        assert!(!res.clash_yaml);
        assert!(res.ignored.is_empty());
        assert_eq!(res.nodes.len(), 3);
        assert_eq!(res.nodes[0].name, "US NODE A");
        assert_eq!(res.nodes[0].cc, "US");
        assert_eq!(res.nodes[0].transport, "REALITY");
        assert_eq!(res.nodes[1].protocol, "hysteria2");
        assert_eq!(res.nodes[1].port, 20000);
        assert_eq!(res.nodes[1].cc, "US");
        assert_eq!(res.nodes[2].cc, "SG");
        assert_eq!(res.bytes, blob.len());
    }

    #[test]
    fn flags_clash_yaml_without_dumping_lines() {
        let yaml = "mixed-port: 7890\nproxies:\n  - name: US NODE\n    type: vless\n    server: us.example.org\n    port: 443\n";
        let res = import_text(yaml);
        assert!(res.clash_yaml);
        assert_eq!(res.format, "clash-yaml");
        assert!(res.nodes.is_empty());
        assert!(res.ignored.is_empty());

        /* Base64-wrapped Clash YAML is reported the same way */
        let wrapped = import_text(&b64s(yaml));
        assert!(wrapped.clash_yaml);
        assert!(wrapped.nodes.is_empty());

        let empty = import_text("  \n\n");
        assert_eq!(empty.format, "empty");
        assert!(!empty.clash_yaml);
        assert!(empty.nodes.is_empty());
    }

    #[test]
    fn plain_subscription_body_is_detected() {
        let res = import_text("\u{feff}vless://uuid@a.example.com:443#A\r\ntrojan://pw@b.example.com:443#B\r\n");
        assert_eq!(res.format, "plain");
        assert_eq!(res.nodes.len(), 2);
    }
}
