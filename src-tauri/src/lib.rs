mod cursor;
mod input;

use std::sync::atomic::Ordering;
use tauri::menu::{CheckMenuItem, Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{Manager, PhysicalPosition, PhysicalSize};

/// Height of the overlay strip along the bottom of the screen.
const STRIP_HEIGHT: u32 = 280;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
#[derive(serde::Serialize)]
struct UserScene {
    dir: String,
    json: String,
}

/// Your own scenes: every folder with a scene.json under
/// <config>/paw-overlay/scenes (~/.config on Linux, %APPDATA% on Windows).
/// The folder is created on first run so it's easy to find.
#[tauri::command]
fn user_scenes(app: tauri::AppHandle) -> Vec<UserScene> {
    let Ok(config) = app.path().config_dir() else { return vec![] };
    let root = config.join("paw-overlay").join("scenes");
    let _ = std::fs::create_dir_all(&root);
    let mut out = vec![];
    if let Ok(entries) = std::fs::read_dir(&root) {
        for e in entries.flatten() {
            let dir = e.path();
            if let Ok(json) = std::fs::read_to_string(dir.join("scene.json")) {
                out.push(UserScene { dir: dir.to_string_lossy().into_owned(), json });
            }
        }
    }
    out.sort_by(|a, b| a.dir.cmp(&b.dir));
    out
}

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![user_scenes])
        .setup(|app| {
            let window = app.get_webview_window("main").expect("main window");

            // Full-width strip at the bottom so she can walk edge to edge.
            // (Wayland compositors ignore client positioning: see packaging/linux/hyprland.conf.)
            let monitor = window
                .primary_monitor()
                .ok()
                .flatten()
                .or_else(|| window.current_monitor().ok().flatten())
                .or_else(|| window.available_monitors().ok().and_then(|m| m.into_iter().next()));
            eprintln!("[window] monitor: {:?}", monitor.as_ref().map(|m| (m.size(), m.scale_factor())));
            let screen = monitor.as_ref().map(|m| {
                let k = m.scale_factor();
                [m.position().x as f64 / k, m.position().y as f64 / k, m.size().width as f64 / k, m.size().height as f64 / k]
            });
            if let Some(monitor) = monitor {
                let size = monitor.size();
                let pos = monitor.position();
                let h = (STRIP_HEIGHT as f64 * monitor.scale_factor()) as u32;
                let _ = window.set_size(PhysicalSize::new(size.width, h));
                let _ = window.set_position(PhysicalPosition::new(
                    pos.x,
                    pos.y + size.height as i32 - h as i32 - (48.0 * monitor.scale_factor()) as i32,
                ));
            }
            // Clicks pass through to whatever is underneath.
            let _ = window.set_ignore_cursor_events(true);

            let activity = input::start(app.handle().clone());
            cursor::start(app.handle().clone(), activity.clone(), screen);

            let pause = CheckMenuItem::with_id(app, "pause", "Pause", true, false, None::<&str>)?;
            let hide = CheckMenuItem::with_id(app, "hide", "Hide", true, false, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&pause, &hide, &quit])?;

            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Paw Overlay")
                .menu(&menu)
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "pause" => {
                        let p = !activity.paused.load(Ordering::Relaxed);
                        activity.paused.store(p, Ordering::Relaxed);
                    }
                    "hide" => {
                        if let Some(w) = app.get_webview_window("main") {
                            if w.is_visible().unwrap_or(true) {
                                let _ = w.hide();
                            } else {
                                let _ = w.show();
                            }
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::input::{key_position, paw_for_key, Paw};

    #[test]
    fn key_sides() {
        assert_eq!(paw_for_key("KeyQ"), Paw::Left);
        assert_eq!(paw_for_key("KEY_Q"), Paw::Left);
        assert_eq!(paw_for_key("Num3"), Paw::Left);
        assert_eq!(paw_for_key("KEY_LEFTSHIFT"), Paw::Left);
        assert_eq!(paw_for_key("KeyP"), Paw::Right);
        assert_eq!(paw_for_key("KEY_ENTER"), Paw::Right);
        assert_eq!(paw_for_key("Space"), Paw::Both);
        assert_eq!(paw_for_key("KEY_SPACE"), Paw::Both);
    }

    #[test]
    fn key_positions_agree_across_backends() {
        for (rdev, evdev) in [("KeyQ", "KEY_Q"), ("Num5", "KEY_5"), ("Return", "KEY_ENTER"),
                              ("ShiftLeft", "KEY_LEFTSHIFT"), ("SemiColon", "KEY_SEMICOLON"),
                              ("BackQuote", "KEY_GRAVE"), ("Space", "KEY_SPACE"), ("F5", "KEY_F5")] {
            assert_eq!(key_position(rdev), key_position(evdev), "{rdev} vs {evdev}");
        }
        let q = key_position("KEY_Q");
        let p = key_position("KEY_P");
        let z = key_position("KEY_Z");
        assert!(q[0] < p[0], "Q left of P");
        assert!(z[1] > q[1], "Z row below Q row");
        assert_eq!(key_position("KEY_SPACE"), [0.5, 1.0]);
    }
}
