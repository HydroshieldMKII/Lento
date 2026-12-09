use std::sync::Arc;
use std::sync::atomic::Ordering::*;

use super::super::Shared;
use super::super::output::{Out, Output, fill, ring};
use super::until;

fn info(rate: u32) -> Output {
    Output { host: "test".into(), device: "d".into(), rate, channels: 2 }
}

#[test]
fn fill_plays_what_was_pushed_and_counts_frames() {
    let sh = Arc::new(Shared::default());
    sh.volume.store(1f32.to_bits(), Relaxed);
    let (prod, mut cons) = ring(10, 2);
    let mut out = Out::new(&sh, Box::new(()), prod, info(10));
    let mut pending = vec![0.1, 0.2, 0.3, 0.4, 0.5];
    assert_eq!(out.push(&mut pending), 2, "only whole frames");
    assert_eq!(pending, [0.5]);
    let mut buf = [9.0; 6];
    fill(&sh, &mut cons, 2, &mut buf);
    assert_eq!(buf, [0.1, 0.2, 0.3, 0.4, 0.0, 0.0], "silence once the ring is empty");
    assert_eq!(sh.played.load(Relaxed), 2);
}

#[test]
fn fill_applies_volume_pause_and_flush() {
    let sh = Arc::new(Shared::default());
    let (prod, mut cons) = ring(10, 2);
    let mut out = Out::new(&sh, Box::new(()), prod, info(10));
    out.push(&mut vec![0.5, -0.5, 0.25, -0.25]);
    sh.volume.store(0.5f32.to_bits(), Relaxed);
    sh.paused.store(true, Relaxed);
    let mut buf = [1.0; 2];
    fill(&sh, &mut cons, 2, &mut buf);
    assert_eq!((buf, sh.played.load(Relaxed)), ([0.0, 0.0], 0), "paused plays silence");
    sh.paused.store(false, Relaxed);
    fill(&sh, &mut cons, 2, &mut buf);
    assert_eq!(buf, [0.25, -0.25], "half volume");
    sh.flush.store(true, Relaxed);
    fill(&sh, &mut cons, 2, &mut buf);
    assert_eq!(buf, [0.0, 0.0], "a flush drops what was queued");
    assert!(!sh.flush.load(Relaxed));
}

#[test]
fn an_open_output_is_reported_until_it_closes() {
    let sh = Arc::new(Shared::default());
    let out = Out::new(&sh, Box::new(()), ring(48_000, 2).0, info(48_000));
    assert_eq!(sh.output.lock().unwrap().as_ref().map(|o| o.rate), Some(48_000));
    drop(out);
    assert!(sh.output.lock().unwrap().is_none());
}

#[test]
#[ignore = "needs an audio output device"]
fn the_device_plays_what_is_pushed() {
    let sh = Arc::new(Shared::default());
    let mut out = super::super::device::open(&sh, 48_000, 2).unwrap();
    assert_eq!(out.push(&mut vec![0.0; 9_600]), 4_800);
    until("the device plays it", || sh.played.load(Relaxed) == 4_800);
    assert_eq!(sh.output.lock().unwrap().as_ref().map(|o| (o.rate, o.channels)), Some((48_000, 2)));
}
