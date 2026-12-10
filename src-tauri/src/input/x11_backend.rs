//! X11: XInput2 raw events. Listen-only, key numbers only.

use super::{wait, Activity};
use std::os::fd::{AsFd, AsRawFd};
use x11rb::connection::Connection;
use x11rb::protocol::xinput::{ConnectionExt as _, Device, EventMask, XIEventMask};
use x11rb::protocol::Event;

pub fn listen(activity: &Activity, ready: &dyn Fn()) -> Result<(), String> {
    run(activity, ready).map_err(|e| format!("X11: {e}"))
}

fn run(activity: &Activity, ready: &dyn Fn()) -> Result<(), Box<dyn std::error::Error>> {
    let (conn, screen) = x11rb::connect(None)?;
    let root = conn.setup().roots[screen].root;
    conn.xinput_xi_query_version(2, 2)?.reply()?;
    let mask = XIEventMask::RAW_KEY_PRESS | XIEventMask::RAW_BUTTON_PRESS | XIEventMask::RAW_MOTION;
    conn.xinput_xi_select_events(root, &[EventMask { deviceid: Device::ALL_MASTER.into(), mask: vec![mask] }])?
        .check()?;
    ready();
    let fd = conn.stream().as_fd().as_raw_fd();
    let mut rest = [0.0f64; 2]; // movement smaller than a pixel, carried over
    while !activity.private() {
        while let Some(event) = conn.poll_for_event()? {
            match event {
                // X numbers keys 8 higher than Linux does.
                Event::XinputRawKeyPress(e) => activity.key((e.detail as u16).saturating_sub(8)),
                Event::XinputRawButtonPress(e) if !(4..=7).contains(&e.detail) => activity.click(), // 4-7: scroll
                Event::XinputRawMotion(e) => {
                    let bits = e.valuator_mask.first().copied().unwrap_or(0);
                    let mut values = e.axisvalues.iter();
                    for (axis, left) in rest.iter_mut().enumerate() {
                        if bits & (1 << axis) != 0 {
                            if let Some(v) = values.next() {
                                *left += v.integral as f64 + v.frac as f64 / 4294967296.0;
                            }
                        }
                    }
                    activity.moved(rest[0] as i64, rest[1] as i64);
                    rest = rest.map(f64::fract);
                }
                _ => {}
            }
        }
        wait(&[fd]);
    }
    Ok(()) // dropping `conn` ends the subscription
}

#[cfg(test)]
pub mod tests {
    use x11rb::connection::Connection;
    use x11rb::protocol::xtest::ConnectionExt as _;

    pub fn press_a_and_move() {
        let (conn, screen) = x11rb::connect(None).unwrap();
        let root = conn.setup().roots[screen].root;
        // press A, release, move right 40, click, release
        for (kind, detail, x) in [(2, 38, 0), (3, 38, 0), (6, 1, 40), (4, 1, 0), (5, 1, 0)] {
            conn.xtest_fake_input(kind, detail, 0, root, x, 0, 0).unwrap().check().unwrap();
        }
        conn.flush().unwrap();
    }
}
