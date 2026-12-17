//! Runtime environment self-check — mirrors Netch's dependency diagnostics.

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Serialize, Clone, Debug)]
pub struct Check {
    pub id: String,
    pub label: String,
    pub detail: String,
    pub ok: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct EnvReport {
    pub elevated: bool,
    pub platform: String,
    pub arch: String,
    pub checks: Vec<Check>,
}

fn check(id: &str, label: &str, detail: &str, ok: bool) -> Check {
    Check {
        id: id.into(),
        label: label.into(),
        detail: detail.into(),
        ok,
    }
}

/// Candidate Netch home directories: explicit env var, the folder next to the
/// executable (portable layout), its parent (dev layout) and the working dir.
fn search_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Ok(home) = std::env::var("NETCH_HOME") {
        roots.push(PathBuf::from(home));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            roots.push(dir.to_path_buf());
            if let Some(parent) = dir.parent() {
                roots.push(parent.to_path_buf());
                if let Some(grand) = parent.parent() {
                    roots.push(grand.to_path_buf());
                }
            }
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        roots.push(cwd);
    }
    roots
}

/// Look for `bin/<name>`, `bin/<dir>/<name>`, `resources/bin/<name>` or
/// `resources/bin/<dir>/<name>` under one root. The installed app keeps bundled
/// components in `<install>/bin/` (Tauri resource mapping); dev builds keep them
/// in `src-tauri/resources/bin/`.
fn find_in_root(root: &Path, names: &[&str]) -> Option<PathBuf> {
    for bin in [root.join("bin"), root.join("resources").join("bin")] {
        let Ok(entries) = std::fs::read_dir(&bin) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                if let Some(file) = path.file_name().and_then(|s| s.to_str()) {
                    if names.iter().any(|n| file.eq_ignore_ascii_case(n)) {
                        return Some(path);
                    }
                }
            } else if path.is_dir() {
                if let Ok(inner) = std::fs::read_dir(&path) {
                    for sub in inner.flatten() {
                        let p = sub.path();
                        if let Some(file) = p.file_name().and_then(|s| s.to_str()) {
                            if names.iter().any(|n| file.eq_ignore_ascii_case(n)) {
                                return Some(p);
                            }
                        }
                    }
                }
            }
        }
    }
    None
}

fn find_in_bin(names: &[&str]) -> Option<PathBuf> {
    search_roots()
        .iter()
        .find_map(|root| find_in_root(root, names))
}

/// Locate a bundled runtime file (`bin/<name>` / `resources/bin/<name>`); used by the engine.
pub fn find_bundled(names: &[&str]) -> Option<PathBuf> {
    find_in_bin(names)
}

#[cfg(windows)]
fn is_elevated() -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::Security::{
        GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY,
    };
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    unsafe {
        let mut token: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return false;
        }
        let mut elevation = TOKEN_ELEVATION { TokenIsElevated: 0 };
        let mut returned: u32 = 0;
        let ok = GetTokenInformation(
            token,
            TokenElevation,
            &mut elevation as *mut _ as *mut std::ffi::c_void,
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut returned,
        );
        CloseHandle(token);
        ok != 0 && elevation.TokenIsElevated != 0
    }
}

#[cfg(not(windows))]
fn is_elevated() -> bool {
    false
}

#[cfg(windows)]
fn windows_version() -> String {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let out = Command::new("cmd")
        .args(["/C", "ver"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    if let Ok(out) = out {
        let text = String::from_utf8_lossy(&out.stdout);
        // "Microsoft Windows [Version 10.0.26100.4061]"
        if let Some(start) = text.find("Version ") {
            let rest = &text[start + 8..];
            let ver: String = rest
                .chars()
                .take_while(|c| c.is_ascii_digit() || *c == '.')
                .collect();
            let parts: Vec<&str> = ver.split('.').collect();
            if parts.len() >= 3 {
                let build: u32 = parts[2].parse().unwrap_or(0);
                let name = if build >= 22000 { "Windows 11" } else { "Windows 10" };
                return format!("{name} · {}.{} (build {})", parts[0], parts[1], build);
            }
        }
    }
    "Windows".into()
}

#[cfg(not(windows))]
fn windows_version() -> String {
    std::env::consts::OS.to_string()
}

#[cfg(windows)]
fn bfe_running() -> bool {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let out = Command::new("sc")
        .args(["query", "BFE"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    match out {
        Ok(out) => String::from_utf8_lossy(&out.stdout).contains("RUNNING"),
        Err(_) => false,
    }
}

#[cfg(not(windows))]
fn bfe_running() -> bool {
    false
}

fn npcap_installed() -> bool {
    let candidates = [
        r"C:\Windows\System32\Npcap",
        r"C:\Program Files\Npcap",
        r"C:\Program Files (x86)\Npcap",
    ];
    candidates.iter().any(|p| Path::new(p).exists())
}

fn exists_check(id: &str, label: &str, names: &[&str], ok_detail: &str) -> Check {
    match find_in_bin(names) {
        Some(p) => {
            let name = p
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("found")
                .to_string();
            check(id, label, &format!("{ok_detail} · {name}"), true)
        }
        None => check(id, label, "未找到", false),
    }
}

pub fn detect() -> EnvReport {
    let mut checks = Vec::new();

    checks.push(exists_check(
        "mihomo",
        "内核 · Mihomo",
        &["mihomo.exe", "mihomo"],
        "就绪",
    ));
    checks.push(exists_check(
        "driver",
        "驱动 · nfdriver.sys",
        &["nfdriver.sys"],
        "就绪",
    ));
    checks.push(if bfe_running() {
        check("bfe", "服务 · BFE", "运行中", true)
    } else {
        check("bfe", "服务 · BFE", "未运行", false)
    });
    checks.push(exists_check(
        "wintun",
        "虚拟网卡 · WinTUN",
        &["wintun.dll"],
        "就绪",
    ));
    checks.push(if npcap_installed() {
        check("npcap", "共享模式 · Npcap", "已安装", true)
    } else {
        check("npcap", "共享模式 · Npcap", "未安装", false)
    });
    checks.push(exists_check(
        "sing-box",
        "内核 · sing-box",
        &["sing-box.exe", "sing_box.exe", "sing-box"],
        "就绪",
    ));
    checks.push(exists_check(
        "xray",
        "内核 · Xray-core",
        &["xray.exe", "xray"],
        "就绪",
    ));
    checks.push(exists_check(
        "tun2socks",
        "TUN 转发 · tun2socks",
        &["tun2socks.exe", "tun2socks-windows-amd64-v3.exe", "tun2socks"],
        "就绪",
    ));
    checks.push(exists_check(
        "pcap2socks",
        "共享转发 · pcap2socks",
        &["pcap2socks.exe", "pcap2socks"],
        "就绪",
    ));
    checks.push(exists_check(
        "aiodns",
        "DNS · AioDNS 配置",
        &["aiodns.conf"],
        "就绪",
    ));
    checks.push(exists_check(
        "geoip",
        "GeoIP 数据库 · Country.mmdb",
        &["Country.mmdb", "country.mmdb"],
        "就绪",
    ));
    checks.push(exists_check(
        "pac",
        "PAC 规则表 · gfw / proxy / direct",
        &["pac-proxy-list.txt", "pac-gfw.txt"],
        "就绪",
    ));

    EnvReport {
        elevated: is_elevated(),
        platform: windows_version(),
        arch: std::env::consts::ARCH.to_string(),
        checks,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn report_has_stable_shape() {
        let r = detect();
        assert_eq!(r.checks.len(), 12);
        assert_eq!(r.checks[0].id, "mihomo");
        assert_eq!(r.checks[10].id, "geoip");
        assert_eq!(r.checks[11].id, "pac");
        assert!(!r.arch.is_empty());
        assert!(!r.platform.is_empty());
    }

    #[test]
    fn finds_bundled_binaries_in_bin_and_resources() {
        let base = std::env::temp_dir().join(format!("netch-next-env-test-{}", std::process::id()));
        let bin = base.join("bin");
        let res = base.join("resources").join("bin").join("sing_box");
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::create_dir_all(&res).unwrap();
        std::fs::write(bin.join("mihomo.exe"), b"x").unwrap();
        std::fs::write(res.join("sing-box.exe"), b"x").unwrap();
        assert!(find_in_root(&base, &["mihomo.exe"]).is_some());
        assert!(find_in_root(&base, &["SING-BOX.EXE"]).is_some());
        assert!(find_in_root(&base, &["missing.exe"]).is_none());
        let _ = std::fs::remove_dir_all(&base);
    }
}
