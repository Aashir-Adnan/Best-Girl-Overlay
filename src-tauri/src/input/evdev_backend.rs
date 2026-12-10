use super::{paw_for_key, Activity, BackendStatus};
use evdev::{Device, InputEventKind, Key, RelativeAxisType};
use std::sync::Arc;

fn is_keyboard(d: &Device) -> bool {
    d.supported_keys()
        .is_some_and(|k| k.contains(Key::KEY_A) && k.contains(Key::KEY_SPACE))
}

fn is_pointer(d: &Device) -> bool {
    d.supported_relative_axes()
        .is_some_and(|r| r.contains(RelativeAxisType::REL_X))
        || d.supported_keys().is_some_and(|k| k.contains(Key::BTN_TOUCH))
}

/// Reads every keyboard/mouse/touchpad under /dev/input. Requires read access,
/// i.e. the user is in the `input` group (see docs/INSTALL.md).
pub fn spawn(activity: Arc<Activity>) -> BackendStatus {
    let mut opened = 0;
    let mut denied = 0;

    if let Ok(entries) = std::fs::read_dir("/dev/input") {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.file_name().is_some_and(|n| n.to_string_lossy().starts_with("event")) {
                continue;
            }
            match Device::open(&path) {
                Ok(dev) if is_keyboard(&dev) || is_pointer(&dev) => {
                    opened += 1;
                    let a = activity.clone();
                    std::thread::spawn(move || read_loop(dev, a));
                }
                Ok(_) => {}
                Err(_) => denied += 1,
            }
        }
    }

    if opened > 0 {
        BackendStatus { backend: "evdev", ok: true, message: format!("{opened} devices") }
    } else {
        BackendStatus {
            backend: "evdev",
            ok: false,
            message: if denied > 0 {
                "no permission to read /dev/input: add yourself to the `input` group".into()
            } else {
                "no input devices found".into()
            },
        }
    }
}

fn read_loop(mut dev: Device, activity: Arc<Activity>) {
    // Touchpads report absolute positions; turn them into deltas.
    let (mut last_x, mut last_y): (Option<i32>, Option<i32>) = (None, None);
    loop {
        let events = match dev.fetch_events() {
            Ok(ev) => ev.collect::<Vec<_>>(),
            Err(_) => return, // device unplugged
        };
        for ev in events {
            match ev.kind() {
                InputEventKind::Key(key) if ev.value() == 1 => {
                    let name = format!("{key:?}");
                    if name.starts_with("BTN_TOUCH") || name.starts_with("BTN_TOOL") {
                        last_x = None;
                        last_y = None;
                    } else if name.starts_with("BTN_") {
                        activity.click();
                    } else {
                        activity.key(paw_for_key(&name));
                    }
                }
                InputEventKind::RelAxis(RelativeAxisType::REL_X) => {
                    activity.mouse_delta(ev.value() as i64, 0)
                }
                InputEventKind::RelAxis(RelativeAxisType::REL_Y) => {
                    activity.mouse_delta(0, ev.value() as i64)
                }
                InputEventKind::AbsAxis(axis) => {
                    let v = ev.value();
                    match axis.0 {
                        0x00 | 0x35 => {
                            // ABS_X / ABS_MT_POSITION_X
                            if let Some(l) = last_x {
                                activity.mouse_delta(((v - l) / 4) as i64, 0);
                            }
                            last_x = Some(v);
                        }
                        0x01 | 0x36 => {
                            if let Some(l) = last_y {
                                activity.mouse_delta(0, ((v - l) / 4) as i64);
                            }
                            last_y = Some(v);
                        }
                        _ => {}
                    }
                }
                _ => {}
            }
        }
    }
}
