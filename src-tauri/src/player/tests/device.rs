use std::time::{Duration, Instant};

use cpal::{Error, ErrorKind};

use super::super::Shared;
use super::super::device::{QUIET, chosen, skipped, stream_error, take_error};
use crate::log::logs;

#[test]
fn a_burst_of_one_output_error_is_logged_once_until_it_comes_back_later() {
    let sh = Shared::default();
    let mut last = None;
    let t = Instant::now();
    let eio = Error::with_message(ErrorKind::BackendError, "avail_delay I/O error (5)");
    let other = Error::new(ErrorKind::Xrun);
    stream_error(&sh, eio.clone());
    stream_error(&sh, other.clone());
    assert_eq!(*sh.notice.lock().unwrap(), Some(eio.clone()), "handed to the engine thread as it came");
    assert!(!logs().iter().any(|l| l.text.contains("avail_delay")), "logged from the audio thread");
    let seen: Vec<bool> =
        [(&eio, t), (&eio, t), (&eio, t + Duration::from_millis(50)), (&other, t), (&other, t + QUIET), (&other, t + QUIET * 2)]
            .into_iter()
            .map(|(e, at)| {
                *sh.notice.lock().unwrap() = Some(e.clone());
                take_error(&sh, &mut last, at)
            })
            .collect();
    assert_eq!(seen, [true, false, false, true, false, true]);
    assert!(!take_error(&sh, &mut last, t), "nothing new");
    assert!(logs().iter().any(|l| l.text == "audio output: avail_delay I/O error (5)"));
}

#[test]
fn a_lost_device_is_recorded_not_logged() {
    let sh = Shared::default();
    stream_error(&sh, Error::new(ErrorKind::Xrun));
    stream_error(&sh, Error::with_message(ErrorKind::DeviceNotAvailable, "lost-check gone"));
    assert!(!take_error(&sh, &mut None, Instant::now()));
    assert_eq!(sh.lost.lock().unwrap().as_deref(), Some("lost-check gone"), "a lost device wins over a waiting xrun");
    assert!(!logs().iter().any(|l| l.text.contains("lost-check")));
    stream_error(&sh, Error::with_message(ErrorKind::StreamInvalidated, "rate changed"));
    assert!(!take_error(&sh, &mut None, Instant::now()));
    assert_eq!(sh.lost.lock().unwrap().as_deref(), Some("rate changed"), "a stream that must be rebuilt is gone too");
}

#[test]
fn raw_alsa_devices_that_cannot_take_float_samples_are_not_listed() {
    for id in ["hw:CARD=PCH,DEV=0", "front:CARD=PCH,DEV=0", "iec958:CARD=PCH,DEV=0", "hdmi:CARD=HDMI,DEV=0", "dmix:CARD=PCH"] {
        assert!(skipped(id), "{id}");
    }
    for id in ["plughw:CARD=PCH,DEV=0", "default", "pipewire", "sysdefault:CARD=PCH"] {
        assert!(!skipped(id), "{id}");
    }
}

#[test]
fn a_saved_device_that_is_gone_is_logged() {
    assert!(chosen(&cpal::default_host(), None).is_none());
    assert!(chosen(&cpal::default_host(), Some("gone-check")).is_none());
    assert!(logs().iter().any(|l| l.text == "saved output device not found, using the default"));
}
