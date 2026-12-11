use std::time::{Duration, Instant};

use cpal::{Error, ErrorKind};

use super::super::Shared;
use super::super::device::{QUIET, stream_error};
use crate::log::logs;

#[test]
fn a_burst_of_one_output_error_is_logged_once_until_it_comes_back_later() {
    let sh = Shared::default();
    let mut last = None;
    let t = Instant::now();
    let eio = Error::with_message(ErrorKind::BackendError, "avail_delay I/O error (5)");
    let other = Error::new(ErrorKind::Xrun);
    let seen: Vec<bool> =
        [(&eio, t), (&eio, t), (&eio, t + Duration::from_millis(50)), (&other, t), (&other, t + QUIET), (&other, t + QUIET * 2)]
            .into_iter()
            .map(|(e, at)| stream_error(&sh, &mut last, e, at))
            .collect();
    assert_eq!(seen, [true, false, false, true, false, true]);
}

#[test]
fn a_lost_device_is_recorded_not_logged() {
    let sh = Shared::default();
    let lost = Error::with_message(ErrorKind::DeviceNotAvailable, "lost-check gone");
    assert!(!stream_error(&sh, &mut None, &lost, Instant::now()));
    assert_eq!(sh.lost.lock().unwrap().as_deref(), Some("lost-check gone"));
    assert!(!logs().iter().any(|l| l.text.contains("lost-check")));
}
