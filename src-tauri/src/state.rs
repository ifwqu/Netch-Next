//! Local persistence for the UI state (scenes / nodes / settings / logs).

use std::path::PathBuf;
use tauri::{AppHandle, Manager};

pub fn config_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .app_config_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
}

pub fn state_file(app: &AppHandle) -> PathBuf {
    config_dir(app).join("state.json")
}

pub fn load_state(app: &AppHandle) -> Option<serde_json::Value> {
    let raw = std::fs::read_to_string(state_file(app)).ok()?;
    serde_json::from_str(&raw).ok()
}

/// Atomic write: temp file + rename so a crash never leaves a half-written config.
pub fn store_state(app: &AppHandle, state: &serde_json::Value) -> Result<(), String> {
    let dir = config_dir(app);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let tmp = dir.join("state.json.tmp");
    let bytes = serde_json::to_vec_pretty(state).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, state_file(app)).map_err(|e| e.to_string())
}
