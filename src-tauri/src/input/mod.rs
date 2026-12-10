//! Global input capture.
//!
//! Backends push into a shared [`Activity`] accumulator; a 60 Hz emitter thread
//! forwards a compact snapshot to the webview: where on a standard keyboard
//! each press landed (so a paw can reach for that key), clicks, and how far the
//! mouse moved. Nothing is logged or stored, and it never leaves the app.

#[cfg(any(windows, target_os = "linux"))]
mod rdev_backend;
#[cfg(target_os = "linux")]
mod evdev_backend;

use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

#[derive(Default)]
pub struct Activity {
    left: AtomicU32,
    right: AtomicU32,
    clicks: AtomicU32,
    dx: AtomicI64,
    dy: AtomicI64,
    keys: Mutex<Vec<[f32; 2]>>,
    pub paused: AtomicBool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Paw {
    Left,
    Right,
    Both,
}

impl Activity {
    /// A key went down: queue where it sits, and count it for its paw.
    pub fn key_named(&self, name: &str) {
        let pos = key_position(name);
        if let Ok(mut q) = self.keys.lock() {
            if q.len() < 32 {
                q.push(pos);
            }
        }
        self.key(paw_for_key(name));
    }
    pub fn key(&self, paw: Paw) {
        match paw {
            Paw::Left => self.left.fetch_add(1, Ordering::Relaxed),
            Paw::Right => self.right.fetch_add(1, Ordering::Relaxed),
            Paw::Both => {
                self.left.fetch_add(1, Ordering::Relaxed);
                self.right.fetch_add(1, Ordering::Relaxed)
            }
        };
    }
    pub fn click(&self) {
        self.clicks.fetch_add(1, Ordering::Relaxed);
    }
    pub fn mouse_delta(&self, dx: i64, dy: i64) {
        self.dx.fetch_add(dx, Ordering::Relaxed);
        self.dy.fetch_add(dy, Ordering::Relaxed);
    }
}

#[derive(Serialize, Clone)]
struct Snapshot {
    left: u32,
    right: u32,
    clicks: u32,
    dx: i64,
    dy: i64,
    /// Each press as [x, y] on a standard keyboard, both 0..1 (x left to right,
    /// y top row to space bar).
    keys: Vec<[f32; 2]>,
}

#[derive(Serialize, Clone)]
pub struct BackendStatus {
    pub backend: &'static str,
    pub ok: bool,
    pub message: String,
}

/// Which half of the keyboard a key sits on. Accepts both rdev names (`KeyQ`,
/// `Num1`, `ShiftLeft`) and evdev names (`KEY_Q`, `KEY_1`, `KEY_LEFTSHIFT`).
pub fn paw_for_key(name: &str) -> Paw {
    let n = name
        .trim_start_matches("KEY_")
        .trim_start_matches("Key")
        .trim_start_matches("Num")
        .to_ascii_uppercase();
    const LEFT: &[&str] = &[
        "ESC", "ESCAPE", "GRAVE", "BACKQUOTE", "TAB", "CAPSLOCK", "LEFTSHIFT", "SHIFTLEFT",
        "LEFTCTRL", "CONTROLLEFT", "LEFTALT", "ALT", "LEFTMETA", "METALEFT", "1", "2", "3", "4",
        "5", "Q", "W", "E", "R", "T", "A", "S", "D", "F", "G", "Z", "X", "C", "V", "B", "F1",
        "F2", "F3", "F4", "F5", "F6",
    ];
    if n == "SPACE" {
        Paw::Both
    } else if LEFT.contains(&n.as_str()) {
        Paw::Left
    } else {
        Paw::Right
    }
}

/// Strip backend prefixes and map rdev/evdev spellings onto one name.
fn canonical(name: &str) -> String {
    let n = name.trim_start_matches("KEY_");
    let n = if n.len() > 3 && n.starts_with("Key") { &n[3..] } else { n };
    let n = if n.len() > 3 && n.starts_with("Num") && n[3..].chars().all(|c| c.is_ascii_digit()) { &n[3..] } else { n };
    let up = n.to_ascii_uppercase();
    let alias = match up.as_str() {
        "BACKQUOTE" | "GRAVE" => "GRAVE",
        "ESCAPE" | "ESC" => "ESC",
        "RETURN" | "ENTER" | "KPENTER" => "ENTER",
        "BACKSPACE" => "BACKSPACE",
        "LEFTBRACKET" | "LEFTBRACE" => "LBRACKET",
        "RIGHTBRACKET" | "RIGHTBRACE" => "RBRACKET",
        "BACKSLASH" | "INTLBACKSLASH" => "BACKSLASH",
        "SEMICOLON" => "SEMICOLON",
        "QUOTE" | "APOSTROPHE" => "QUOTE",
        "DOT" | "PERIOD" => "DOT",
        "SHIFTLEFT" | "LEFTSHIFT" => "LSHIFT",
        "SHIFTRIGHT" | "RIGHTSHIFT" => "RSHIFT",
        "CONTROLLEFT" | "LEFTCTRL" => "LCTRL",
        "CONTROLRIGHT" | "RIGHTCTRL" => "RCTRL",
        "ALT" | "LEFTALT" => "LALT",
        "ALTGR" | "RIGHTALT" => "RALT",
        "METALEFT" | "LEFTMETA" => "LMETA",
        "METARIGHT" | "RIGHTMETA" => "RMETA",
        "UPARROW" | "UP" => "UP",
        "DOWNARROW" | "DOWN" => "DOWN",
        "LEFTARROW" | "LEFT" => "LEFT",
        "RIGHTARROW" | "RIGHT" => "RIGHT",
        other => other,
    };
    alias.to_string()
}

/// Where a key sits on a standard (ANSI) keyboard: [x, y], both 0..1.
/// x is in key widths across a 15-unit board, y is the row (0 = number row,
/// 4 = space bar row). Function keys share the number row.
pub fn key_position(name: &str) -> [f32; 2] {
    const ROWS: [&[&str]; 4] = [
        &["GRAVE", "1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "MINUS", "EQUAL"],
        &["Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P", "LBRACKET", "RBRACKET"],
        &["A", "S", "D", "F", "G", "H", "J", "K", "L", "SEMICOLON", "QUOTE"],
        &["Z", "X", "C", "V", "B", "N", "M", "COMMA", "DOT", "SLASH"],
    ];
    // Left edge (in key units) of the first key in each row above.
    const START: [f32; 4] = [0.0, 1.5, 1.75, 2.25];
    let k = canonical(name);
    let (x, row): (f32, f32) = 'found: {
        for (r, keys) in ROWS.iter().enumerate() {
            if let Some(i) = keys.iter().position(|c| *c == k) {
                break 'found (START[r] + i as f32 + 0.5, r as f32);
            }
        }
        if let Some(f) = k.strip_prefix('F').and_then(|d| d.parse::<f32>().ok()) {
            break 'found ((1.0 + f).min(14.5), 0.0); // F1..F12 above the number row
        }
        match k.as_str() {
            "ESC" => (0.5, 0.0),
            "BACKSPACE" => (14.0, 0.0),
            "TAB" => (0.75, 1.0),
            "BACKSLASH" => (14.25, 1.0),
            "CAPSLOCK" => (0.9, 2.0),
            "ENTER" => (13.9, 2.0),
            "LSHIFT" => (1.1, 3.0),
            "RSHIFT" => (13.6, 3.0),
            "UP" => (13.5, 3.0),
            "LCTRL" => (0.6, 4.0),
            "LMETA" => (1.9, 4.0),
            "LALT" => (3.2, 4.0),
            "SPACE" => (7.5, 4.0),
            "RALT" => (11.2, 4.0),
            "RMETA" | "RCTRL" => (12.4, 4.0),
            "LEFT" => (12.8, 4.0),
            "DOWN" => (13.6, 4.0),
            "RIGHT" => (14.4, 4.0),
            "DELETE" | "HOME" | "END" | "PAGEUP" | "PAGEDOWN" | "INSERT" => (14.5, 1.0),
            _ => (13.0, 2.0),
        }
    };
    [x / 15.0, row / 4.0]
}

pub fn start(app: AppHandle) -> Arc<Activity> {
    let activity = Arc::new(Activity::default());

    let status = pick_backend(activity.clone());
    eprintln!("[input] {} ok={} {}", status.backend, status.ok, status.message);
    {
        // Let the frontend show a hint if input could not be captured.
        let app = app.clone();
        let status = status.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(1500));
            let _ = app.emit("input-status", status);
        });
    }

    let a = activity.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(16));
        let snap = Snapshot {
            left: a.left.swap(0, Ordering::Relaxed),
            right: a.right.swap(0, Ordering::Relaxed),
            clicks: a.clicks.swap(0, Ordering::Relaxed),
            dx: a.dx.swap(0, Ordering::Relaxed),
            dy: a.dy.swap(0, Ordering::Relaxed),
            keys: a.keys.lock().map(|mut q| std::mem::take(&mut *q)).unwrap_or_default(),
        };
        if a.paused.load(Ordering::Relaxed) {
            continue;
        }
        if snap.left + snap.right + snap.clicks > 0 || snap.dx != 0 || snap.dy != 0 {
            let _ = app.emit("input", snap);
        }
    });

    activity
}

#[cfg(windows)]
fn pick_backend(activity: Arc<Activity>) -> BackendStatus {
    rdev_backend::spawn(activity);
    BackendStatus { backend: "rdev", ok: true, message: "low-level hooks".into() }
}

#[cfg(target_os = "linux")]
fn pick_backend(activity: Arc<Activity>) -> BackendStatus {
    let wayland = std::env::var_os("WAYLAND_DISPLAY").is_some();
    let forced = std::env::var("PAW_INPUT").ok();
    let use_evdev = match forced.as_deref() {
        Some("evdev") => true,
        Some("x11") => false,
        _ => wayland,
    };
    if use_evdev {
        evdev_backend::spawn(activity)
    } else {
        rdev_backend::spawn(activity);
        BackendStatus { backend: "rdev-x11", ok: true, message: "XRecord".into() }
    }
}

#[cfg(not(any(windows, target_os = "linux")))]
fn pick_backend(_activity: Arc<Activity>) -> BackendStatus {
    BackendStatus { backend: "none", ok: false, message: "unsupported platform".into() }
}
