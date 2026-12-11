mod cursor;
mod input;
mod panel;
mod private;
mod size;

use private::Private;
use std::sync::Arc;
use tauri::menu::{CheckMenuItem, Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{Manager, PhysicalPosition, PhysicalSize};

/// Height of the overlay window along the bottom of the screen: room for her at
/// the largest size. At 100% she uses 280 px, plus 16 px of padding.
const STRIP_HEIGHT: u32 = 280 * size::MAX / 100 + 16;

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

/// Ctrl+Alt+P switches private mode. The system watches for this one
/// combination itself, so it works while we aren't listening. Wayland has no
/// such thing: bind `paw-overlay --private` in the desktop's settings there.
fn shortcut(app: &tauri::AppHandle) {
    use tauri_plugin_global_shortcut::{Builder, ShortcutState};
    if std::env::var_os("WAYLAND_DISPLAY").is_some() {
        return;
    }
    let plugin = Builder::new()
        .with_shortcuts(["ctrl+alt+p"])
        .map(|b| b.with_handler(|app, _, e| {
            if e.state == ShortcutState::Pressed {
                private::toggle(app);
            }
        }));
    // Another program may already own it; the tray still works.
    if let Err(e) = plugin.map_err(|e| e.to_string()).and_then(|b| app.plugin(b.build()).map_err(|e| e.to_string())) {
        eprintln!("[shortcut] Ctrl+Alt+P not available: {e}");
    }
}

/// Wayland apps can't place themselves or stay on top. Hyprland has a window
/// rule for that; everywhere else go through XWayland, which allows both.
#[cfg(target_os = "linux")]
fn pick_display() {
    let set = |k: &str| std::env::var_os(k).is_some();
    if set("WAYLAND_DISPLAY") && set("DISPLAY") && !set("HYPRLAND_INSTANCE_SIGNATURE") && !set("GDK_BACKEND") {
        std::env::set_var("GDK_BACKEND", "x11");
    }
}

pub fn run() {
    #[cfg(target_os = "linux")]
    pick_display();

    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            user_scenes,
            private::is_private,
            private::set_private,
            size::size,
            size::set_size,
            panel::stop,
            panel::starts_at_login,
            panel::set_starts_at_login,
        ])
        // Starting it twice doesn't add a second dog: it opens the app window, or
        // passes the request on.
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            let now = app.state::<Private>().activity.private();
            if args.iter().any(|a| a == "--stop") {
                app.exit(0);
            } else if let Some(on) = private::from_args(&args, now) {
                private::set(app, on);
            } else {
                panel::open(app);
            }
        }))
        .plugin(tauri_plugin_autostart::Builder::new().arg(panel::AT_LOGIN).build())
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

            let args: Vec<String> = std::env::args().collect();
            if args.iter().any(|a| a == "--stop") {
                std::process::exit(0); // nothing was running
            }
            let activity = Arc::new(input::Activity::default());
            let remembered = private::remembered(app.handle());
            let start_private = private::from_args(&args, false).unwrap_or(remembered);
            let private_item = CheckMenuItem::with_id(app, "private", "Private mode (she just sleeps)", true, false, None::<&str>)?;
            app.manage(Private { activity: activity.clone(), item: private_item.clone() });
            // Before anything listens, so a private start never hears a key.
            private::set(app.handle(), start_private);

            input::start(app.handle().clone(), activity.clone());
            cursor::start(app.handle().clone(), activity, screen);
            shortcut(app.handle());

            if !args.iter().any(|a| a == panel::AT_LOGIN || a.starts_with("--private")) {
                panel::open(app.handle());
            }

            let settings = MenuItem::with_id(app, "open", "Open Paw Overlay", true, None::<&str>)?;
            let hide = CheckMenuItem::with_id(app, "hide", "Hide", true, false, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Stop", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&settings, &private_item, &hide, &quit])?;

            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Paw Overlay")
                .menu(&menu)
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "open" => panel::open(app),
                    "private" => private::toggle(app),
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
