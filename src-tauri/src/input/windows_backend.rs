//! Windows: Raw Input. It gets a copy of key and mouse events, so unlike a
//! keyboard hook it can't change, block or slow down typing.

use super::{Activity, CHECK_MS};
use std::mem::{size_of, zeroed};
use std::ptr::{null, null_mut};
use windows_sys::Win32::UI::Input::*;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

const MOUSE: u16 = 2;
const KEYBOARD: u16 = 6;

fn register(flags: RAWINPUTDEVICE_FLAGS, hwnd: windows_sys::Win32::Foundation::HWND) -> bool {
    let devices = [KEYBOARD, MOUSE].map(|usage| RAWINPUTDEVICE {
        usUsagePage: 1,
        usUsage: usage,
        dwFlags: flags,
        hwndTarget: hwnd,
    });
    unsafe { RegisterRawInputDevices(devices.as_ptr(), 2, size_of::<RAWINPUTDEVICE>() as u32) != 0 }
}

pub fn listen(activity: &Activity, ready: &dyn Fn()) -> Result<(), String> {
    unsafe {
        // An invisible window, only there to receive the messages.
        let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
        let hwnd = CreateWindowExW(0, class.as_ptr(), null(), 0, 0, 0, 0, 0, HWND_MESSAGE, null_mut(), null_mut(), null());
        if hwnd.is_null() {
            return Err("could not create the input window".into());
        }
        if !register(RIDEV_INPUTSINK, hwnd) {
            DestroyWindow(hwnd);
            return Err("Windows refused raw input".into());
        }
        ready();
        while !activity.private() {
            MsgWaitForMultipleObjectsEx(0, null(), CHECK_MS as u32, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
            let mut msg: MSG = zeroed();
            while PeekMessageW(&mut msg, null_mut(), 0, 0, PM_REMOVE) != 0 {
                if msg.message == WM_INPUT {
                    read(msg.lParam as HRAWINPUT, activity);
                }
                DispatchMessageW(&msg);
            }
        }
        register(RIDEV_REMOVE, null_mut());
        DestroyWindow(hwnd);
    }
    Ok(())
}

unsafe fn read(handle: HRAWINPUT, activity: &Activity) {
    let mut raw: RAWINPUT = zeroed();
    let mut size = size_of::<RAWINPUT>() as u32;
    let got = GetRawInputData(handle, RID_INPUT, &mut raw as *mut _ as *mut _, &mut size, size_of::<RAWINPUTHEADER>() as u32);
    if got == u32::MAX {
        return;
    }
    if raw.header.dwType == RIM_TYPEKEYBOARD {
        let k = raw.data.keyboard;
        let released = k.Flags & RI_KEY_BREAK as u16 != 0;
        if !released {
            if let Some(code) = linux_code(k.MakeCode, k.Flags & RI_KEY_E0 as u16 != 0) {
                activity.key(code);
            }
        }
    } else if raw.header.dwType == RIM_TYPEMOUSE {
        let m = raw.data.mouse;
        let pressed = (RI_MOUSE_LEFT_BUTTON_DOWN | RI_MOUSE_RIGHT_BUTTON_DOWN | RI_MOUSE_MIDDLE_BUTTON_DOWN) as u16;
        if m.Anonymous.Anonymous.usButtonFlags & pressed != 0 {
            activity.click();
        }
        // Remote desktops and pens report places, not movement; her head still
        // follows the cursor then, through cursor.rs.
        if m.usFlags & MOUSE_MOVE_ABSOLUTE as u16 == 0 {
            activity.moved(m.lLastX as i64, m.lLastY as i64);
        }
    }
}

/// PC scan codes match Linux key numbers, except the keys added after 1981.
fn linux_code(scan: u16, extended: bool) -> Option<u16> {
    if !extended {
        return (1..=88).contains(&scan).then_some(scan);
    }
    Some(match scan {
        0x1c => 96,
        0x1d => 97,
        0x35 => 98,
        0x38 => 100,
        0x47 => 102,
        0x48 => 103,
        0x49 => 104,
        0x4b => 105,
        0x4d => 106,
        0x4f => 107,
        0x50 => 108,
        0x51 => 109,
        0x52 => 110,
        0x53 => 111,
        0x5b => 125,
        0x5c => 126,
        0x5d => 127,
        _ => return None, // 0x2a and friends: padding, not real keys
    })
}

#[cfg(test)]
pub mod tests {
    use std::mem::{size_of, zeroed};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;

    pub fn press_a_and_move() {
        unsafe {
            let key = |flags| {
                let mut i: INPUT = zeroed();
                i.r#type = INPUT_KEYBOARD;
                i.Anonymous.ki.wScan = 0x1e;
                i.Anonymous.ki.dwFlags = KEYEVENTF_SCANCODE | flags;
                i
            };
            let mouse = |dx, flags| {
                let mut i: INPUT = zeroed();
                i.r#type = INPUT_MOUSE;
                i.Anonymous.mi.dx = dx;
                i.Anonymous.mi.dwFlags = flags;
                i
            };
            let all = [
                key(0),
                key(KEYEVENTF_KEYUP),
                mouse(40, MOUSEEVENTF_MOVE),
                mouse(0, MOUSEEVENTF_LEFTDOWN),
                mouse(0, MOUSEEVENTF_LEFTUP),
            ];
            assert_eq!(SendInput(all.len() as u32, all.as_ptr(), size_of::<INPUT>() as i32), all.len() as u32);
        }
    }
}
