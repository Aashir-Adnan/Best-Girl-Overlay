//! What her paws react to: where on the keyboard a press landed, clicks, and
//! how far the mouse moved.
//!
//! This is not a key logger, and it's built so it can't quietly become one:
//! - Backends turn the hardware key number into a spot on the keyboard picture
//!   straight away. Characters, words, window titles and timing are never read.
//! - A spot lives in memory for about 16 ms, until her paw is told to go there.
//!   Nothing is written to disk, printed or sent anywhere. The tests below fail
//!   if this folder ever gains file-writing, network or logging code.
//! - In private mode (see `private.rs`) the devices are closed, not just ignored.

#[cfg(target_os = "linux")]
mod evdev_backend;
#[cfg(target_os = "linux")]
mod x11_backend;
#[cfg(windows)]
mod windows_backend;

use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU32, Ordering::Relaxed};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

/// How often a backend checks whether private mode was switched on.
const CHECK_MS: i32 = 100;

#[derive(Default)]
pub struct Activity {
    clicks: AtomicU32,
    dx: AtomicI64,
    dy: AtomicI64,
    keys: Mutex<Vec<[f32; 2]>>,
    private: AtomicBool,
}

impl Activity {
    /// A key went down. `code` is the hardware key number (Linux numbering).
    fn key(&self, code: u16) {
        if self.private() {
            return;
        }
        if let Ok(mut q) = self.keys.lock() {
            if q.len() < 32 {
                q.push(key_spot(code));
            }
        }
    }
    fn click(&self) {
        if !self.private() {
            self.clicks.fetch_add(1, Relaxed);
        }
    }
    fn moved(&self, dx: i64, dy: i64) {
        if !self.private() {
            self.dx.fetch_add(dx, Relaxed);
            self.dy.fetch_add(dy, Relaxed);
        }
    }
    pub fn private(&self) -> bool {
        self.private.load(Relaxed)
    }
    pub fn set_private(&self, on: bool) {
        self.private.store(on, Relaxed);
        self.take(); // forget anything still waiting
    }
    fn take(&self) -> Snapshot {
        Snapshot {
            clicks: self.clicks.swap(0, Relaxed),
            dx: self.dx.swap(0, Relaxed),
            dy: self.dy.swap(0, Relaxed),
            keys: self.keys.lock().map(|mut q| std::mem::take(&mut *q)).unwrap_or_default(),
        }
    }
}

#[derive(Serialize, Clone)]
struct Snapshot {
    clicks: u32,
    dx: i64,
    dy: i64,
    /// Each press as [x, y] on a standard keyboard, both 0..1 (x left to right,
    /// y top row to space bar).
    keys: Vec<[f32; 2]>,
}

#[derive(Serialize, Clone)]
struct Status {
    ok: bool,
    message: String,
}

/// Where a key sits on a standard (ANSI) keyboard: [x, y], both 0..1. Keys are
/// numbered by position, not by letter, so this works for any layout.
fn key_spot(code: u16) -> [f32; 2] {
    let c = code as f32;
    // x in key widths across a 15-unit board; row 0 = numbers, 4 = space bar.
    let (x, row) = match code {
        1 => (0.5, 0.0),                    // Esc
        2..=13 => (c - 0.5, 0.0),           // number row
        14 => (14.0, 0.0),                  // Backspace
        15 => (0.75, 1.0),                  // Tab
        16..=27 => (c - 14.0, 1.0),         // top letter row
        28 | 96 => (13.9, 2.0),             // Enter
        29 => (0.6, 4.0),                   // left Ctrl
        30..=40 => (c - 27.75, 2.0),        // home row
        41 => (0.5, 0.0),                   // key left of 1
        42 => (1.1, 3.0),                   // left Shift
        43 | 86 => (14.25, 1.0),            // backslash
        44..=53 => (c - 41.25, 3.0),        // bottom letter row
        54 => (13.6, 3.0),                  // right Shift
        56 => (3.2, 4.0),                   // left Alt
        57 => (7.5, 4.0),                   // space bar
        58 => (0.9, 2.0),                   // Caps Lock
        59..=68 => (c - 57.0, 0.0),         // F1..F10, above the number row
        87 | 88 => (c - 75.0, 0.0),         // F11, F12
        97 | 126 | 127 => (12.4, 4.0),      // right Ctrl, Super, Menu
        100 => (11.2, 4.0),                 // right Alt
        102 | 104 | 107 | 109..=111 => (14.5, 1.0), // Home, End, Page, Ins, Del
        103 => (13.5, 3.0),                 // arrows
        105 => (12.8, 4.0),
        108 => (13.6, 4.0),
        106 => (14.4, 4.0),
        125 => (1.9, 4.0),                  // left Super
        _ => (13.0, 2.0),
    };
    [x / 15.0, row / 4.0]
}

pub fn start(app: AppHandle, activity: Arc<Activity>) {
    // Listen until private mode closes the devices; start again when it ends.
    let (a, handle) = (activity.clone(), app.clone());
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(800)); // let the page load first
        let tell = |ok: bool, message: String| {
            let _ = handle.emit("input-status", Status { ok, message });
        };
        loop {
            if a.private() {
                std::thread::sleep(Duration::from_millis(CHECK_MS as u64));
            } else if let Err(why) = listen(&a, &|| tell(true, String::new())) {
                tell(false, why);
                std::thread::sleep(Duration::from_secs(3));
            }
        }
    });

    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(16));
        let s = activity.take();
        if s.clicks > 0 || !s.keys.is_empty() || s.dx != 0 || s.dy != 0 {
            let _ = app.emit("input", s);
        }
    });
}

/// Feed `activity` until private mode is on (Ok) or listening fails (Err).
/// `ready` is called once it works.
#[cfg(windows)]
fn listen(activity: &Activity, ready: &dyn Fn()) -> Result<(), String> {
    windows_backend::listen(activity, ready)
}

#[cfg(target_os = "linux")]
fn listen(activity: &Activity, ready: &dyn Fn()) -> Result<(), String> {
    let evdev = match std::env::var("PAW_INPUT").ok().as_deref() {
        Some("evdev") => true,
        Some("x11") => false,
        _ => std::env::var_os("WAYLAND_DISPLAY").is_some(),
    };
    if evdev {
        evdev_backend::listen(activity, ready)
    } else {
        x11_backend::listen(activity, ready)
    }
}

#[cfg(not(any(windows, target_os = "linux")))]
fn listen(_: &Activity, _: &dyn Fn()) -> Result<(), String> {
    Err("unsupported platform".into())
}

/// Wait until one of `fds` has something to read, or the check interval is up.
#[cfg(target_os = "linux")]
fn wait(fds: &[std::os::fd::RawFd]) -> Vec<bool> {
    let mut p: Vec<_> = fds.iter().map(|&fd| libc::pollfd { fd, events: libc::POLLIN, revents: 0 }).collect();
    unsafe { libc::poll(p.as_mut_ptr(), p.len() as libc::nfds_t, CHECK_MS) };
    p.iter().map(|f| f.revents != 0).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_land_where_they_sit() {
        let units = |c| { let [x, y] = key_spot(c); (x * 15.0, y * 4.0) };
        let near = |c, x: f32, row: f32| { let u = units(c); assert!((u.0 - x).abs() < 0.01 && u.1 == row, "{c}: {u:?}"); };
        near(2, 1.5, 0.0);    // 1
        near(16, 2.0, 1.0);   // Q
        near(30, 2.25, 2.0);  // A
        near(36, 8.25, 2.0);  // J
        near(44, 2.75, 3.0);  // Z
        near(57, 7.5, 4.0);   // space
        for c in 0..=800 {
            let [x, y] = key_spot(c);
            assert!((0.0..=1.0).contains(&x) && (0.0..=1.0).contains(&y), "{c}");
        }
    }

    #[test]
    fn private_mode_takes_nothing() {
        let a = Activity::default();
        a.key(30);
        a.set_private(true); // also drops what was waiting
        a.key(30);
        a.click();
        a.moved(5, 5);
        a.set_private(false);
        let s = a.take();
        assert!(s.keys.is_empty() && s.clicks == 0 && s.dx == 0 && s.dy == 0);
    }

    /// The promise in this file's header, checked on every build.
    #[test]
    fn input_code_cannot_record_or_send() {
        let sources = [
            include_str!("mod.rs").split("mod tests").next().unwrap(),
            include_str!("evdev_backend.rs"),
            include_str!("x11_backend.rs").split("mod tests").next().unwrap(),
            include_str!("windows_backend.rs").split("mod tests").next().unwrap(),
        ];
        for src in sources {
            for banned in ["File", "fs::write", "OpenOptions", "net::", "UnixStream", "http", "Command", "print!",
                           "println!", "dbg!", "log::", "ToUnicode", "GetKeyNameText", "GetWindowText", "xkb", "keysym"] {
                assert!(!src.contains(banned), "input code must not use {banned}");
            }
        }
    }

    /// Needs a display: press a fake key, see it arrive, then check that
    /// private mode really stops listening. CI runs it on Windows and on Xvfb.
    #[test]
    #[ignore]
    fn hears_then_goes_deaf() {
        #[cfg(target_os = "linux")]
        use x11_backend::{listen, tests::press_a_and_move};
        #[cfg(windows)]
        use windows_backend::{listen, tests::press_a_and_move};

        let a = Arc::new(Activity::default());
        let (tx, rx) = std::sync::mpsc::channel();
        let b = a.clone();
        let t = std::thread::spawn(move || listen(&b, &|| tx.send(()).unwrap()));
        rx.recv_timeout(Duration::from_secs(5)).expect("listening");
        press_a_and_move();
        std::thread::sleep(Duration::from_millis(500));
        let s = a.take();
        assert_eq!(s.keys.first(), Some(&key_spot(30)));
        assert!(s.dx > 0, "mouse moved right, got {}", s.dx);
        assert!(s.clicks > 0);

        a.set_private(true);
        t.join().unwrap().unwrap(); // returned, so the device handles are closed
        press_a_and_move();
        a.set_private(false);
        assert!(a.take().keys.is_empty());
    }
}
