//! Private mode: she just sleeps, and the app stops listening to the keyboard
//! and mouse. For passwords, calls, screen sharing, or whenever.
//!
//! Switch it in the app window, from the tray, with Ctrl+Alt+P (Windows and X11), or by running
//! `paw-overlay --private` again (bind that to a key on Wayland). It stays on
//! across restarts until it's switched off.

use crate::input::Activity;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::menu::CheckMenuItem;
use tauri::{AppHandle, Emitter, Manager, Wry};

pub struct Private {
    pub activity: Arc<Activity>,
    pub item: CheckMenuItem<Wry>,
}

/// An empty file that exists while private mode is on.
fn marker(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().config_dir().ok()?.join("paw-overlay").join("private"))
}

pub fn remembered(app: &AppHandle) -> bool {
    marker(app).is_some_and(|m| m.exists())
}

pub fn set(app: &AppHandle, on: bool) {
    let state = app.state::<Private>();
    state.activity.set_private(on);
    let _ = state.item.set_checked(on);
    let _ = app.emit("private", on);
    if let Some(m) = marker(app) {
        if on {
            let _ = m.parent().map(std::fs::create_dir_all);
            let _ = std::fs::write(m, "");
        } else {
            let _ = std::fs::remove_file(m);
        }
    }
}

pub fn toggle(app: &AppHandle) {
    let on = app.state::<Private>().activity.private();
    set(app, !on);
}

/// What the command line asks for, given whether private mode is on now.
pub fn from_args(args: &[String], now: bool) -> Option<bool> {
    args.iter().skip(1).find_map(|a| match a.as_str() {
        "--private" => Some(!now),
        "--private=on" => Some(true),
        "--private=off" => Some(false),
        _ => None,
    })
}

#[tauri::command]
pub fn set_private(app: AppHandle, on: bool) {
    set(&app, on);
}

#[tauri::command]
pub fn is_private(state: tauri::State<Private>) -> bool {
    state.activity.private()
}

#[cfg(test)]
mod tests {
    #[test]
    fn command_line() {
        let ask = |a: &str, now| super::from_args(&["paw-overlay".into(), a.into()], now);
        assert_eq!(ask("--private", false), Some(true));
        assert_eq!(ask("--private", true), Some(false));
        assert_eq!(ask("--private=on", true), Some(true));
        assert_eq!(ask("--private=off", true), Some(false));
        assert_eq!(ask("--other", true), None);
        assert_eq!(super::from_args(&["--private".into()], false), None); // the program's own name
    }
}
