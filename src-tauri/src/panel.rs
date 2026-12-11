//! The app's own window, where she's stopped and set up. It opens when you
//! start the app, and again whenever you open the app while she's running.

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_autostart::ManagerExt;

/// Given to the copy started at login, which shouldn't open a window.
pub const AT_LOGIN: &str = "--at-login";

pub fn open(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("panel") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    // Windows can deadlock when a window is made inside an event handler.
    let app = app.clone();
    std::thread::spawn(move || {
        let made = WebviewWindowBuilder::new(&app, "panel", WebviewUrl::App("panel.html".into()))
            .title("Paw Overlay")
            .inner_size(360.0, 500.0)
            .resizable(false)
            .maximizable(false)
            .center()
            .build();
        if let Err(e) = made {
            eprintln!("[panel] {e}");
        }
    });
}

#[tauri::command]
pub fn stop(app: AppHandle) {
    app.exit(0);
}

/// None on Hyprland, which ignores the usual autostart folder.
#[tauri::command]
pub fn starts_at_login(app: AppHandle) -> Option<bool> {
    if std::env::var_os("HYPRLAND_INSTANCE_SIGNATURE").is_some() {
        return None;
    }
    Some(app.autolaunch().is_enabled().unwrap_or(false))
}

/// Returns how it ended up, in case the system refused.
#[tauri::command]
pub fn set_starts_at_login(app: AppHandle, on: bool) -> bool {
    let auto = app.autolaunch();
    let done = if on { auto.enable() } else { auto.disable() };
    if let Err(e) = done {
        eprintln!("[login] {e}");
    }
    auto.is_enabled().unwrap_or(false)
}
