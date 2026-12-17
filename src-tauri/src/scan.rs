//! Folder scan for the "target process" picker: list `.exe` names under a
//! directory the user picked (bounded depth so a whole drive never stalls).

use std::path::Path;

const MAX_DEPTH: usize = 4;
const MAX_RESULTS: usize = 400;

fn walk(dir: &Path, depth: usize, out: &mut Vec<String>) {
    if depth > MAX_DEPTH || out.len() >= MAX_RESULTS {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if out.len() >= MAX_RESULTS {
            return;
        }
        let path = entry.path();
        let Ok(ft) = entry.file_type() else { continue };
        if ft.is_dir() {
            let name = entry.file_name().to_string_lossy().to_lowercase();
            if name.starts_with('.')
                || name == "$recycle.bin"
                || name == "system volume information"
                || name == "windowsapps"
            {
                continue;
            }
            walk(&path, depth + 1, out);
        } else if ft.is_file() {
            if let Some(name) = path.file_name().and_then(|s| s.to_str()) {
                if name.to_lowercase().ends_with(".exe")
                    && !out.iter().any(|x| x.eq_ignore_ascii_case(name))
                {
                    out.push(name.to_string());
                }
            }
        }
    }
}

pub fn scan_dir(path: &Path) -> Result<Vec<String>, String> {
    if !path.exists() {
        return Err(format!("文件夹不存在：{}", path.display()));
    }
    if !path.is_dir() {
        return Err(format!("不是文件夹：{}", path.display()));
    }
    let mut out = Vec::new();
    walk(path, 0, &mut out);
    out.sort_by(|a, b| a.to_lowercase().cmp(&b.to_lowercase()));
    Ok(out)
}

#[tauri::command]
pub fn scan_folder(path: String) -> Result<Vec<String>, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("文件夹路径为空".into());
    }
    scan_dir(Path::new(trimmed))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("netch-scan-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn finds_exe_files_recursively_and_dedupes() {
        let base = temp_dir("deep");
        let sub = base.join("Binaries").join("Win64");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(base.join("Game.exe"), b"x").unwrap();
        std::fs::write(sub.join("Launcher.EXE"), b"x").unwrap();
        std::fs::write(sub.join("readme.txt"), b"x").unwrap();
        std::fs::write(sub.join("Game.exe"), b"x").unwrap();
        let names = scan_dir(&base).unwrap();
        assert_eq!(
            names,
            vec!["Game.exe".to_string(), "Launcher.EXE".to_string()]
        );
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn rejects_missing_path_and_non_folder() {
        let base = temp_dir("err");
        let file = base.join("a.txt");
        std::fs::write(&file, b"x").unwrap();
        assert!(scan_dir(&base.join("nope")).is_err());
        assert!(scan_dir(&file).is_err());
        let _ = std::fs::remove_dir_all(&base);
    }
}
