//! Where the cursor is, so her head can follow it.
//!
//! Emits `cursor` {x, y} in CSS pixels relative to the overlay window, about
//! 30 times a second while it moves. Windows and X11 report it directly.
//! Wayland doesn't let apps ask, but Hyprland answers over its own socket; on
//! other Wayland desktops nothing is emitted and the frontend follows the
//! mouse's movement instead.

use crate::input::Activity;
use serde::Serialize;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

#[derive(Serialize, Clone, Copy, PartialEq)]
struct Cursor {
    x: f64,
    y: f64,
}

/// `monitor`: logical x, y, width, height of the screen the strip sits on.
pub fn start(app: AppHandle, activity: Arc<Activity>, monitor: Option<[f64; 4]>) {
    std::thread::spawn(move || {
        let mut last = None;
        loop {
            std::thread::sleep(Duration::from_millis(33));
            if activity.paused.load(Ordering::Relaxed) {
                continue;
            }
            let Some(pos) = position(&app, monitor) else {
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

fn position(app: &AppHandle, monitor: Option<[f64; 4]>) -> Option<Cursor> {
    #[cfg(target_os = "linux")]
    if std::env::var_os("WAYLAND_DISPLAY").is_some() {
        // A Wayland window doesn't know where it is; the strip sits on the
        // monitor's bottom edge, so measure from there.
        let (cx, cy) = hyprland()?;
        let [mx, my, _, mh] = monitor?;
        let win = app.get_webview_window("main")?;
        let h = win.inner_size().ok()?.height as f64 / win.scale_factor().ok()?;
        return Some(Cursor { x: cx - mx, y: cy - (my + mh - h) });
    }
    let _ = monitor;
    let win = app.get_webview_window("main")?;
    let scale = win.scale_factor().ok()?;
    let cur = app.cursor_position().ok()?;
    let org = win.inner_position().ok()?;
    Some(Cursor { x: (cur.x - org.x as f64) / scale, y: (cur.y - org.y as f64) / scale })
}

#[cfg(target_os = "linux")]
fn hyprland() -> Option<(f64, f64)> {
    use std::io::{Read, Write};
    let sig = std::env::var("HYPRLAND_INSTANCE_SIGNATURE").ok()?;
    let run = std::env::var("XDG_RUNTIME_DIR").ok()?;
    let mut s = std::os::unix::net::UnixStream::connect(format!("{run}/hypr/{sig}/.socket.sock")).ok()?;
    s.set_read_timeout(Some(Duration::from_millis(200))).ok()?;
    s.write_all(b"cursorpos").ok()?;
    let mut out = String::new();
    s.read_to_string(&mut out).ok()?;
    parse(&out)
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
}
