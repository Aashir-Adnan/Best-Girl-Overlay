//! Where the cursor is, so her head can follow it, and which parts of the
//! window she shouldn't be drawn on.
//!
//! Emits `cursor` {x, y} in CSS pixels relative to the overlay window, about
//! 30 times a second while it moves. Windows and X11 report it directly.
//! Wayland doesn't let apps ask, but Hyprland answers over its own socket; on
//! other Wayland desktops nothing is emitted and the frontend follows the
//! mouse's movement instead.
//!
//! Emits `insets` {left, top, right, bottom}: px at the window's edges taken by
//! the desktop's bars. On Windows and X11 the window is sized to the free area,
//! so they're 0. On Hyprland the window covers the whole monitor (a window rule
//! puts it there), so they come from the monitor's reserved space.

use crate::input::Activity;
use serde::Serialize;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

#[derive(Serialize, Clone, Copy, PartialEq)]
struct Cursor {
    x: f64,
    y: f64,
}

#[derive(Serialize, Clone, Copy, PartialEq, Default, Debug)]
pub struct Insets {
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
}

/// Window position on the desktop, logical px (Hyprland only), and the insets.
#[derive(Default)]
pub struct Geometry(Mutex<(Option<(f64, f64)>, Insets)>);

#[tauri::command]
pub fn insets(geo: tauri::State<Geometry>) -> Insets {
    geo.0.lock().unwrap().1
}

pub fn start(app: AppHandle, activity: Arc<Activity>) {
    app.manage(Geometry::default());
    #[cfg(target_os = "linux")]
    if std::env::var_os("WAYLAND_DISPLAY").is_some() {
        let app = app.clone();
        std::thread::spawn(move || loop {
            if let Some((origin, insets)) = hyprland_geometry() {
                let geo = app.state::<Geometry>();
                let mut g = geo.0.lock().unwrap();
                if g.1 != insets {
                    let _ = app.emit("insets", insets);
                }
                *g = (Some(origin), insets);
            }
            std::thread::sleep(Duration::from_secs(2));
        });
    }
    std::thread::spawn(move || {
        let mut last = None;
        loop {
            std::thread::sleep(Duration::from_millis(33));
            if activity.private() {
                continue;
            }
            let Some(pos) = position(&app) else {
                std::thread::sleep(Duration::from_secs(1));
                continue;
            };
            if last != Some(pos) {
                last = Some(pos);
                let _ = app.emit("cursor", pos);
            }
        }
    });
}

fn position(app: &AppHandle) -> Option<Cursor> {
    #[cfg(target_os = "linux")]
    if std::env::var_os("WAYLAND_DISPLAY").is_some() {
        let (cx, cy) = parse(&hyprland("cursorpos")?)?;
        let (wx, wy) = app.state::<Geometry>().0.lock().unwrap().0?;
        return Some(Cursor { x: cx - wx, y: cy - wy });
    }
    let win = app.get_webview_window("main")?;
    let scale = win.scale_factor().ok()?;
    let cur = app.cursor_position().ok()?;
    let org = win.inner_position().ok()?;
    Some(Cursor { x: (cur.x - org.x as f64) / scale, y: (cur.y - org.y as f64) / scale })
}

#[cfg(target_os = "linux")]
fn hyprland(request: &str) -> Option<String> {
    use std::io::{Read, Write};
    let sig = std::env::var("HYPRLAND_INSTANCE_SIGNATURE").ok()?;
    let run = std::env::var("XDG_RUNTIME_DIR").ok()?;
    let mut s = std::os::unix::net::UnixStream::connect(format!("{run}/hypr/{sig}/.socket.sock")).ok()?;
    s.set_read_timeout(Some(Duration::from_millis(500))).ok()?;
    s.write_all(request.as_bytes()).ok()?;
    let mut out = String::new();
    s.read_to_string(&mut out).ok()?;
    Some(out)
}

/// Our window's top-left, and the insets from its monitor's reserved space.
#[cfg(target_os = "linux")]
fn hyprland_geometry() -> Option<((f64, f64), Insets)> {
    let clients: serde_json::Value = serde_json::from_str(&hyprland("j/clients")?).ok()?;
    let monitors: serde_json::Value = serde_json::from_str(&hyprland("j/monitors")?).ok()?;
    let pid = std::process::id() as i64;
    let win = clients.as_array()?.iter().find(|c| c["pid"].as_i64() == Some(pid) && c["title"] == "paw-overlay")?;
    let mon = monitors.as_array()?.iter().find(|m| m["id"] == win["monitor"])?;
    let n = |v: &serde_json::Value, i: usize| v[i].as_f64().unwrap_or(0.0);
    let k = mon["scale"].as_f64().unwrap_or(1.0);
    let (at, size, res) = (&win["at"], &win["size"], &mon["reserved"]);
    let f = |key: &str| mon[key].as_f64().unwrap_or(0.0);
    let screen = [f("x"), f("y"), f("width") / k, f("height") / k];
    Some(((n(at, 0), n(at, 1)), insets_for([n(at, 0), n(at, 1), n(size, 0), n(size, 1)], screen,
        [n(res, 0), n(res, 1), n(res, 2), n(res, 3)])))
}

/// win and screen: x, y, width, height. reserved: left, top, right, bottom.
#[cfg(any(target_os = "linux", test))]
fn insets_for(win: [f64; 4], screen: [f64; 4], reserved: [f64; 4]) -> Insets {
    let [wx, wy, ww, wh] = win;
    let [sx, sy, sw, sh] = screen;
    Insets {
        left: (sx + reserved[0] - wx).max(0.0),
        top: (sy + reserved[1] - wy).max(0.0),
        right: (wx + ww - (sx + sw - reserved[2])).max(0.0),
        bottom: (wy + wh - (sy + sh - reserved[3])).max(0.0),
    }
}

#[cfg(any(target_os = "linux", test))]
fn parse(reply: &str) -> Option<(f64, f64)> {
    let (x, y) = reply.trim().split_once(',')?;
    Some((x.trim().parse().ok()?, y.trim().parse().ok()?))
}

#[cfg(test)]
mod tests {
    #[test]
    fn parses_hyprland_reply() {
        assert_eq!(super::parse("715, 1008\n"), Some((715.0, 1008.0)));
        assert_eq!(super::parse("-12, 4"), Some((-12.0, 4.0)));
        assert_eq!(super::parse("unknown request"), None);
    }

    #[test]
    fn insets_from_reserved_space() {
        // Window over the whole 1920x1080 monitor, a 60 px bar on the left.
        let i = super::insets_for([0.0, 0.0, 1920.0, 1080.0], [0.0, 0.0, 1920.0, 1080.0], [60.0, 10.0, 10.0, 10.0]);
        assert_eq!((i.left, i.top, i.right, i.bottom), (60.0, 10.0, 10.0, 10.0));
        // Window nudged 10 px up and left: the free area starts further in.
        let i = super::insets_for([-10.0, -10.0, 1920.0, 1080.0], [0.0, 0.0, 1920.0, 1080.0], [60.0, 10.0, 10.0, 10.0]);
        assert_eq!((i.left, i.top, i.right, i.bottom), (70.0, 20.0, 0.0, 0.0));
    }
}
