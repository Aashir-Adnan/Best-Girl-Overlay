//! How big she is, in percent, set in the app window. The overlay window
//! always has room for the largest size; only what's drawn in it changes.

use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager};

pub const MAX: u32 = 200;
const MIN: u32 = 50;
const NORMAL: u32 = 100;

/// A text file with just the number in it.
fn file(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().config_dir().ok()?.join("paw-overlay").join("size"))
}

fn parse(text: &str) -> u32 {
    text.trim().parse().map_or(NORMAL, |n: u32| n.clamp(MIN, MAX))
}

#[tauri::command]
pub fn size(app: AppHandle) -> u32 {
    file(&app).and_then(|f| std::fs::read_to_string(f).ok()).map_or(NORMAL, |t| parse(&t))
}

/// `save` is false while the slider is still being dragged.
#[tauri::command]
pub fn set_size(app: AppHandle, percent: u32, save: bool) {
    let percent = percent.clamp(MIN, MAX);
    let _ = app.emit("size", percent);
    if let (true, Some(f)) = (save, file(&app)) {
        let _ = f.parent().map(std::fs::create_dir_all);
        if let Err(e) = std::fs::write(f, percent.to_string()) {
            eprintln!("[size] {e}");
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn remembered_size() {
        assert_eq!(super::parse("150\n"), 150);
        assert_eq!(super::parse("5000"), super::MAX);
        assert_eq!(super::parse("1"), super::MIN);
        assert_eq!(super::parse("huge"), super::NORMAL);
    }
}
