//! Choices made in the app window: her size, which corner she sits in, and
//! whether to look for updates. Kept in <config>/paw-overlay/settings.json.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

const MIN: u32 = 50;
const MAX: u32 = 200;
const CORNERS: [&str; 4] = ["bottom-right", "bottom-left", "top-right", "top-left"];

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(default)]
pub struct Settings {
    /// Percent.
    pub size: u32,
    pub corner: String,
    pub check_updates: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { size: 100, corner: CORNERS[0].into(), check_updates: true }
    }
}

impl Settings {
    fn fixed(mut self) -> Self {
        self.size = self.size.clamp(MIN, MAX);
        if !CORNERS.contains(&self.corner.as_str()) {
            self.corner = CORNERS[0].into();
        }
        self
    }
}

pub struct Current(pub Mutex<Settings>);

fn dir(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().config_dir().ok()?.join("paw-overlay"))
}

pub fn load(app: &AppHandle) -> Settings {
    let Some(dir) = dir(app) else { return Settings::default() };
    if let Ok(text) = std::fs::read_to_string(dir.join("settings.json")) {
        return serde_json::from_str::<Settings>(&text).unwrap_or_default().fixed();
    }
    // v0.1.5 kept only the size, in a file of its own.
    let size = std::fs::read_to_string(dir.join("size")).ok().and_then(|t| t.trim().parse().ok());
    Settings { size: size.unwrap_or(100), ..Settings::default() }.fixed()
}

#[derive(Serialize, Clone)]
struct Layout {
    size: u32,
    corner: String,
}

#[tauri::command]
pub fn settings(state: tauri::State<Current>) -> Settings {
    state.0.lock().unwrap().clone()
}

/// `save` is false while the size slider is still being dragged.
#[tauri::command]
pub fn set_settings(app: AppHandle, state: tauri::State<Current>, new: Settings, save: bool) {
    let new = new.fixed();
    *state.0.lock().unwrap() = new.clone();
    let _ = app.emit("layout", Layout { size: new.size, corner: new.corner.clone() });
    if let (true, Some(dir)) = (save, dir(&app)) {
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::remove_file(dir.join("size"));
        if let Err(e) = std::fs::write(dir.join("settings.json"), serde_json::to_string_pretty(&new).unwrap()) {
            eprintln!("[settings] {e}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Settings;

    #[test]
    fn bad_values_are_fixed() {
        let s: Settings = serde_json::from_str(r#"{"size": 5000, "corner": "middle"}"#).unwrap();
        let s = s.fixed();
        assert_eq!((s.size, s.corner.as_str(), s.check_updates), (200, "bottom-right", true));
        let s: Settings = serde_json::from_str(r#"{"size": 1, "corner": "top-left", "check_updates": false}"#).unwrap();
        let s = s.fixed();
        assert_eq!((s.size, s.corner.as_str(), s.check_updates), (50, "top-left", false));
    }
}
