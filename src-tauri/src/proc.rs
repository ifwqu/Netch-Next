//! Enumerate running process image names for the target-process picker.
//! Store apps (e.g. StoreApp) live under WindowsApps where folder scanning cannot
//! see them — picking from the live process list is the reliable way.

use std::collections::HashSet;

/// Parse `tasklist /FO CSV /NH` output into unique image names, sorted case-insensitively.
/// Only tokens ending in `.exe` are accepted, which also drops localized `INFO:` lines.
pub fn parse_tasklist(csv: &str) -> Vec<String> {
    let mut seen: HashSet<String> = HashSet::new();
    let mut names: Vec<String> = Vec::new();
    for line in csv.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with("INFO:") {
            continue;
        }
        let first = if let Some(rest) = line.strip_prefix('"') {
            rest.split('"').next().unwrap_or("")
        } else {
            line.split(',').next().unwrap_or("").trim()
        };
        let name = first.trim();
        if name.len() < 5 || !name.to_lowercase().ends_with(".exe") {
            continue;
        }
        if seen.insert(name.to_lowercase()) {
            names.push(name.to_string());
        }
    }
    names.sort_by(|a, b| a.to_lowercase().cmp(&b.to_lowercase()));
    names
}

#[tauri::command]
pub fn list_processes() -> Result<Vec<String>, String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let out = std::process::Command::new("tasklist")
            .args(["/FO", "CSV", "/NH"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("无法枚举进程：{e}"))?;
        if !out.status.success() {
            return Err("tasklist 执行失败".into());
        }
        Ok(parse_tasklist(&String::from_utf8_lossy(&out.stdout)))
    }
    #[cfg(not(windows))]
    {
        Err("当前平台暂不支持".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_csv_and_dedupes_case_insensitively() {
        let csv = "\"StoreApp.exe\",\"2712\",\"Console\",\"1\",\"12,000 K\"\r\n\"msedgewebview2.exe\",\"18848\",\"Console\",\"1\",\"40,000 K\"\r\n\"STOREAPP.EXE\",\"999\",\"Console\",\"1\",\"1 K\"\n\"explorer.exe\",\"123\",\"Console\",\"1\",\"30,000 K\"\n";
        let names = parse_tasklist(csv);
        assert_eq!(
            names,
            vec![
                "explorer.exe".to_string(),
                "msedgewebview2.exe".to_string(),
                "StoreApp.exe".to_string()
            ]
        );
    }

    #[test]
    fn drops_info_lines_and_non_image_tokens() {
        /* Chinese Windows tasklist prints a localized INFO line without quotes */
        let csv = "\r\nINFO: No tasks are running which match the specified criteria.\r\n信息: 没有运行的任务匹配指定标准。\r\n\"a.exe\",\"1\",\"Console\",\"1\",\"1 K\"\r\n\"服务\",\"123\",\"Console\",\"1\",\"1 K\"\r\n";
        assert_eq!(parse_tasklist(csv), vec!["a.exe".to_string()]);
    }
}
