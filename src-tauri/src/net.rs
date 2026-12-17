//! Network primitives implemented in Rust: TCP handshake latency + STUN NAT probe.

use serde::Serialize;
use std::net::{IpAddr, SocketAddr, TcpStream, ToSocketAddrs, UdpSocket};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/* ---------------- TCP latency ---------------- */

#[tauri::command]
pub async fn ping_node(address: String, port: u16, timeout_ms: Option<u64>) -> Result<u32, String> {
    let timeout = Duration::from_millis(timeout_ms.unwrap_or(2500).clamp(200, 10_000));
    tauri::async_runtime::spawn_blocking(move || {
        let start = Instant::now();
        let addrs: Vec<SocketAddr> = (address.as_str(), port)
            .to_socket_addrs()
            .map_err(|e| format!("解析失败：{e}"))?
            .collect();
        if addrs.is_empty() {
            return Err("没有可用地址".into());
        }
        let mut last_err = String::from("连接超时");
        for addr in addrs {
            match TcpStream::connect_timeout(&addr, timeout) {
                Ok(stream) => {
                    drop(stream);
                    return Ok(start.elapsed().as_millis().max(1) as u32);
                }
                Err(e) => last_err = e.to_string(),
            }
        }
        Err(last_err)
    })
    .await
    .map_err(|e| e.to_string())?
}

/* ---------------- STUN / NAT ---------------- */

const MAGIC: [u8; 4] = [0x21, 0x12, 0xA4, 0x42];
const BINDING_REQUEST: u16 = 0x0001;
const BINDING_SUCCESS: u16 = 0x0101;
const ATTR_MAPPED: u16 = 0x0001;
const ATTR_XOR_MAPPED: u16 = 0x0020;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NatResult {
    pub ok: bool,
    pub public_ip: String,
    pub public_port: u16,
    pub rtt_ms: u32,
    pub kind: String,
    pub detail: String,
}

fn transaction_id() -> [u8; 12] {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id() as u128;
    let mixed = nanos ^ (pid << 64) ^ (nanos >> 7);
    let mut out = [0u8; 12];
    out.copy_from_slice(&mixed.to_be_bytes()[4..16]);
    out
}

fn binding_request(txid: &[u8; 12]) -> [u8; 20] {
    let mut buf = [0u8; 20];
    buf[0..2].copy_from_slice(&BINDING_REQUEST.to_be_bytes());
    buf[2..4].copy_from_slice(&0u16.to_be_bytes());
    buf[4..8].copy_from_slice(&MAGIC);
    buf[8..20].copy_from_slice(txid);
    buf
}

/// Parse a STUN Binding Success Response and extract the mapped transport address.
fn parse_mapped(buf: &[u8], txid: &[u8; 12]) -> Option<(IpAddr, u16)> {
    if buf.len() < 20 {
        return None;
    }
    let msg_type = u16::from_be_bytes([buf[0], buf[1]]);
    let msg_len = u16::from_be_bytes([buf[2], buf[3]]) as usize;
    if msg_type != BINDING_SUCCESS || &buf[4..8] != MAGIC || &buf[8..20] != txid {
        return None;
    }
    let end = (20 + msg_len).min(buf.len());
    let mut pos = 20;
    let mut xor_addr: Option<(IpAddr, u16)> = None;
    let mut plain_addr: Option<(IpAddr, u16)> = None;
    while pos + 4 <= end {
        let attr = u16::from_be_bytes([buf[pos], buf[pos + 1]]);
        let len = u16::from_be_bytes([buf[pos + 2], buf[pos + 3]]) as usize;
        let val_start = pos + 4;
        let val_end = val_start + len;
        if val_end > end {
            break;
        }
        let val = &buf[val_start..val_end];
        if (attr == ATTR_XOR_MAPPED || attr == ATTR_MAPPED) && val.len() >= 8 {
            let family = val[1];
            let raw_port = u16::from_be_bytes([val[2], val[3]]);
            if attr == ATTR_XOR_MAPPED {
                let port = raw_port ^ 0x2112;
                match family {
                    0x01 if val.len() >= 8 => {
                        let mut ip = [0u8; 4];
                        for i in 0..4 {
                            ip[i] = val[4 + i] ^ MAGIC[i];
                        }
                        xor_addr = Some((IpAddr::from(ip), port));
                    }
                    0x02 if val.len() >= 20 => {
                        let mut ip = [0u8; 16];
                        let mask = [
                            MAGIC[0], MAGIC[1], MAGIC[2], MAGIC[3], txid[0], txid[1], txid[2], txid[3],
                            txid[4], txid[5], txid[6], txid[7], txid[8], txid[9], txid[10], txid[11],
                        ];
                        for i in 0..16 {
                            ip[i] = val[4 + i] ^ mask[i];
                        }
                        xor_addr = Some((IpAddr::from(ip), port));
                    }
                    _ => {}
                }
            } else {
                match family {
                    0x01 if val.len() >= 8 => {
                        plain_addr = Some((IpAddr::from([val[4], val[5], val[6], val[7]]), raw_port));
                    }
                    0x02 if val.len() >= 20 => {
                        let mut ip = [0u8; 16];
                        ip.copy_from_slice(&val[4..20]);
                        plain_addr = Some((IpAddr::from(ip), raw_port));
                    }
                    _ => {}
                }
            }
        }
        // attributes are padded to a 4-byte boundary
        pos = val_start + ((len + 3) & !3);
    }
    xor_addr.or(plain_addr)
}

fn probe_one(server: &str) -> Result<(String, u16, u32), String> {
    let socket = UdpSocket::bind("0.0.0.0:0").map_err(|e| e.to_string())?;
    socket
        .set_read_timeout(Some(Duration::from_millis(1600)))
        .map_err(|e| e.to_string())?;
    let addr = server
        .to_socket_addrs()
        .map_err(|e| e.to_string())?
        .next()
        .ok_or_else(|| "无法解析 STUN 服务器".to_string())?;
    let txid = transaction_id();
    let req = binding_request(&txid);
    let start = Instant::now();
    socket.send_to(&req, addr).map_err(|e| e.to_string())?;
    let mut buf = [0u8; 512];
    let (n, _) = socket.recv_from(&mut buf).map_err(|e| e.to_string())?;
    let rtt = start.elapsed().as_millis().max(1) as u32;
    let (ip, port) = parse_mapped(&buf[..n], &txid).ok_or_else(|| "响应解析失败".to_string())?;
    Ok((ip.to_string(), port, rtt))
}

#[tauri::command]
pub async fn nat_probe() -> Result<NatResult, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let servers = [
            "stun.cloudflare.com:3478",
            "stun.l.google.com:19302",
            "stun1.l.google.com:19302",
        ];
        let mut last_err = String::from("所有 STUN 服务器均不可达");
        for server in servers {
            match probe_one(server) {
                Ok((ip, port, rtt)) => {
                    let local = UdpSocket::bind("0.0.0.0:0")
                        .ok()
                        .and_then(|s| s.local_addr().ok())
                        .map(|a| a.ip());
                    let is_private = match local {
                        Some(IpAddr::V4(v4)) => v4.is_private() || v4.is_loopback(),
                        _ => true,
                    };
                    let (kind, detail) = if !is_private && local.map(|l| l.to_string()) == Some(ip.clone()) {
                        ("公网直连（无 NAT）".to_string(), "本机直接持有公网地址，UDP 入站可达".to_string())
                    } else {
                        (
                            "位于 NAT 之后 · 已获取映射".to_string(),
                            format!("STUN 服务器 {server} 观测到的外网映射地址，可用于 UDP 打洞与全锥检测"),
                        )
                    };
                    return Ok(NatResult {
                        ok: true,
                        public_ip: ip,
                        public_port: port,
                        rtt_ms: rtt,
                        kind,
                        detail,
                    });
                }
                Err(e) => last_err = e,
            }
        }
        Err(last_err)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_xor_mapped_ipv4_response() {
        let txid = [7u8; 12];
        let mut buf = Vec::new();
        buf.extend_from_slice(&BINDING_SUCCESS.to_be_bytes());
        buf.extend_from_slice(&12u16.to_be_bytes()); // attribute length
        buf.extend_from_slice(&MAGIC);
        buf.extend_from_slice(&txid);
        // XOR-MAPPED-ADDRESS
        buf.extend_from_slice(&ATTR_XOR_MAPPED.to_be_bytes());
        buf.extend_from_slice(&8u16.to_be_bytes());
        buf.push(0);
        buf.push(0x01); // IPv4
        let port: u16 = 51820 ^ 0x2112;
        buf.extend_from_slice(&port.to_be_bytes());
        let ip = [203u8, 0, 113, 7];
        for i in 0..4 {
            buf.push(ip[i] ^ MAGIC[i]);
        }
        let (got_ip, got_port) = parse_mapped(&buf, &txid).expect("should parse");
        assert_eq!(got_ip.to_string(), "203.0.113.7");
        assert_eq!(got_port, 51820);
    }

    #[test]
    fn rejects_foreign_transaction() {
        let txid = [1u8; 12];
        let mut buf = Vec::new();
        buf.extend_from_slice(&BINDING_SUCCESS.to_be_bytes());
        buf.extend_from_slice(&12u16.to_be_bytes());
        buf.extend_from_slice(&MAGIC);
        buf.extend_from_slice(&[2u8; 12]);
        buf.extend_from_slice(&ATTR_MAPPED.to_be_bytes());
        buf.extend_from_slice(&8u16.to_be_bytes());
        buf.extend_from_slice(&[0, 1, 0x1f, 0x90, 1, 2, 3, 4]);
        assert!(parse_mapped(&buf, &txid).is_none());
    }

    #[test]
    fn binding_request_has_rfc5389_header() {
        let txid = [9u8; 12];
        let req = binding_request(&txid);
        assert_eq!(&req[0..2], &[0x00, 0x01]);
        assert_eq!(&req[4..8], &MAGIC);
        assert_eq!(&req[8..20], &txid);
    }
}
