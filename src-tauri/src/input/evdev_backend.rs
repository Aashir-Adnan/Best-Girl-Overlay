//! Wayland: reads /dev/input, which needs the `input` group (docs/INSTALL.md).

use super::{wait, Activity};
use evdev::{Device, InputEventKind, Key, RelativeAxisType};
use std::collections::HashMap;
use std::os::fd::AsRawFd;
use std::path::PathBuf;
use std::time::{Duration, Instant};

const RESCAN: Duration = Duration::from_secs(2);

struct Source {
    dev: Device,
    // Touchpads report where the finger is; remember it to get movement.
    last: [Option<i32>; 2],
}

fn useful(d: &Device) -> bool {
    let keys = d.supported_keys();
    keys.is_some_and(|k| (k.contains(Key::KEY_A) && k.contains(Key::KEY_SPACE)) || k.contains(Key::BTN_TOUCH))
        || d.supported_relative_axes().is_some_and(|r| r.contains(RelativeAxisType::REL_X))
}

pub fn listen(activity: &Activity, ready: &dyn Fn()) -> Result<(), String> {
    // None: opened, but not a keyboard or mouse.
    let mut open: HashMap<PathBuf, Option<Source>> = HashMap::new();
    let mut scanned: Option<Instant> = None;
    let mut told = false;
    while !activity.private() {
        // Look again now and then, so a keyboard plugged in later works too.
        if scanned.is_none_or(|t| t.elapsed() > RESCAN) {
            scanned = Some(Instant::now());
            let denied = scan(&mut open);
            if open.values().any(Option::is_some) {
                if !told {
                    ready();
                    told = true;
                }
            } else if denied {
                return Err("no permission to read /dev/input: add yourself to the `input` group, then log in again".into());
            } else {
                return Err("no keyboard or mouse found".into());
            }
        }
        let live: Vec<PathBuf> = open.iter().filter(|(_, s)| s.is_some()).map(|(p, _)| p.clone()).collect();
        let fds: Vec<_> = live.iter().map(|p| open[p].as_ref().unwrap().dev.as_raw_fd()).collect();
        for (path, _) in live.iter().zip(wait(&fds)).filter(|(_, r)| *r) {
            let Some(Some(src)) = open.get_mut(path) else { continue };
            if !read(src, activity) {
                open.remove(path); // unplugged
            }
        }
    }
    Ok(()) // dropping `open` closes every device
}

/// Open devices we haven't seen; true if some were refused.
fn scan(open: &mut HashMap<PathBuf, Option<Source>>) -> bool {
    let mut denied = false;
    let Ok(entries) = std::fs::read_dir("/dev/input") else { return false };
    let paths: Vec<_> = entries
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with("event"))
        .map(|e| e.path())
        .collect();
    open.retain(|p, _| paths.contains(p));
    for path in paths {
        if open.contains_key(&path) {
            continue;
        }
        match Device::open(&path) {
            Ok(dev) => {
                let src = useful(&dev).then_some(Source { dev, last: [None; 2] });
                open.insert(path, src);
            }
            Err(_) => denied = true,
        }
    }
    denied
}

/// Pass on what's waiting; false if the device is gone.
fn read(src: &mut Source, activity: &Activity) -> bool {
    let Ok(events) = src.dev.fetch_events() else { return false };
    for ev in events {
        match ev.kind() {
            InputEventKind::Key(key) if ev.value() == 1 => match key.code() {
                0x110..=0x117 => activity.click(), // mouse buttons
                0x140..=0x14f => src.last = [None; 2], // finger down: start afresh
                0x100..=0x15f => {}                // other buttons (gamepads, pens)
                code => activity.key(code),
            },
            InputEventKind::RelAxis(RelativeAxisType::REL_X) => activity.moved(ev.value() as i64, 0),
            InputEventKind::RelAxis(RelativeAxisType::REL_Y) => activity.moved(0, ev.value() as i64),
            InputEventKind::AbsAxis(axis) => {
                let i = match axis.0 {
                    0x00 => 0,
                    0x01 => 1,
                    _ => continue,
                };
                let v = ev.value();
                if let Some(l) = src.last[i].replace(v) {
                    let d = ((v - l) / 4) as i64;
                    if i == 0 { activity.moved(d, 0) } else { activity.moved(0, d) }
                }
            }
            _ => {}
        }
    }
    true
}
