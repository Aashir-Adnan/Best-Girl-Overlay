use super::{paw_for_key, Activity};
use rdev::{listen, Event, EventType};
use std::sync::Arc;

pub fn spawn(activity: Arc<Activity>) {
    std::thread::spawn(move || {
        let mut last: Option<(f64, f64)> = None;
        let result = listen(move |event: Event| match event.event_type {
            EventType::KeyPress(key) => activity.key(paw_for_key(&format!("{key:?}"))),
            EventType::ButtonPress(_) => activity.click(),
            EventType::MouseMove { x, y } => {
                if let Some((lx, ly)) = last {
                    activity.mouse_delta((x - lx) as i64, (y - ly) as i64);
                }
                last = Some((x, y));
            }
            _ => {}
        });
        if let Err(e) = result {
            eprintln!("[input] rdev listen failed: {e:?}");
        }
    });
}
