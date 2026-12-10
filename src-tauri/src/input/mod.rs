//! Global input capture.
//!
//! Backends push into a shared [`Activity`] accumulator; a 60 Hz emitter thread
//! forwards a compact snapshot to the webview. Key codes never leave this module:
//! the frontend only learns *which paw* (left/right half of the keyboard) and
//! how far the mouse moved.

#[cfg(any(windows, target_os = "linux"))]
mod rdev_backend;
#[cfg(target_os = "linux")]
mod evdev_backend;

use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU32, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

#[derive(Default)]
pub struct Activity {
    left: AtomicU32,
    right: AtomicU32,
    clicks: AtomicU32,
    dx: AtomicI64,
    dy: AtomicI64,
    pub paused: AtomicBool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Paw {
    Left,
    Right,
    Both,
}

impl Activity {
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
