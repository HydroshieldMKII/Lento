use std::sync::Arc;
use std::sync::atomic::Ordering::*;

use super::super::Shared;
use super::super::output::{FADE, Out, Output, fill, ring};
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
    fill(&sh, &mut cons, 2, &mut buf, &mut 1.0);
    assert_eq!(buf, [0.1, 0.2, 0.3, 0.4, 0.0, 0.0], "silence once the ring is empty");
    assert_eq!(sh.played.load(Relaxed), 2);
}

#[test]
fn fill_applies_volume() {
    let sh = Arc::new(Shared::default());
    let (prod, mut cons) = ring(10, 2);
    let mut out = Out::new(&sh, Box::new(()), prod, info(10));
    out.push(&mut vec![0.5, -0.5]);
    sh.volume.store(0.5f32.to_bits(), Relaxed);
    let mut buf = [1.0; 2];
    fill(&sh, &mut cons, 2, &mut buf, &mut 1.0);
    assert_eq!(buf, [0.25, -0.25], "half volume");
}

#[test]
fn a_faded_fill_holds_on_pause_and_drops_on_flush() {
    let sh = Arc::new(Shared::default());
    let (prod, mut cons) = ring(10, 2);
    let mut out = Out::new(&sh, Box::new(()), prod, info(10));
    out.push(&mut vec![0.5, -0.5, 0.25, -0.25]);
    sh.paused.store(true, Relaxed);
    let mut buf = [1.0; 2];
    fill(&sh, &mut cons, 2, &mut buf, &mut 0.0);
    assert_eq!((buf, sh.played.load(Relaxed)), ([0.0, 0.0], 0), "paused plays silence");
    sh.paused.store(false, Relaxed);
    sh.flush.store(true, Relaxed);
    fill(&sh, &mut cons, 2, &mut buf, &mut 0.0);
    assert_eq!(buf, [0.0, 0.0], "a flush drops what was queued");
    assert_eq!(cons.slots(), 0);
    assert!(!sh.flush.load(Relaxed));
}

fn ones(sh: &Arc<Shared>) -> rtrb::Consumer<f32> {
    let (prod, cons) = ring(1_000, 2);
    let mut out = Out::new(sh, Box::new(()), prod, info(1_000));
    out.push(&mut vec![1.0; 1_200]);
    cons
}

#[test]
fn pause_fades_out_then_holds() {
    let sh = Arc::new(Shared::default());
    sh.volume.store(1f32.to_bits(), Relaxed);
    let mut cons = ones(&sh);
    sh.paused.store(true, Relaxed);
    let (mut buf, mut gain) = (vec![9.0; 600], 1.0);
    fill(&sh, &mut cons, 2, &mut buf, &mut gain);
    assert_eq!(buf[0], 255.0 / 256.0);
    assert_eq!(buf[2 * FADE - 2..2 * FADE], [0.0, 0.0]);
    assert_eq!(sh.played.load(Relaxed), FADE as u64);
    fill(&sh, &mut cons, 2, &mut buf, &mut gain);
    assert_eq!(sh.played.load(Relaxed), FADE as u64, "a faded pause consumes nothing");
    assert_eq!(cons.slots(), 1_200 - 2 * FADE);
}

#[test]
fn resume_fades_in() {
    let sh = Arc::new(Shared::default());
    sh.volume.store(1f32.to_bits(), Relaxed);
    let mut cons = ones(&sh);
    let mut buf = vec![9.0; 600];
    fill(&sh, &mut cons, 2, &mut buf, &mut 0.0);
    assert_eq!(buf[0], 1.0 / 256.0);
    assert_eq!(buf[2 * FADE - 2..], [1.0; 600 - 2 * (FADE - 1)]);
}

#[test]
fn flush_fades_then_drops() {
    let sh = Arc::new(Shared::default());
    sh.volume.store(1f32.to_bits(), Relaxed);
    let mut cons = ones(&sh);
    sh.flush.store(true, Relaxed);
    let (mut buf, mut gain) = (vec![9.0; 600], 1.0);
    fill(&sh, &mut cons, 2, &mut buf, &mut gain);
    assert_eq!(buf[0], 255.0 / 256.0);
    assert_eq!(buf[2 * FADE - 2..], [0.0; 600 - 2 * (FADE - 1)]);
    assert_eq!((cons.slots(), sh.flush.load(Relaxed), gain), (0, false, 0.0));
}

#[test]
fn steady_playback_is_untouched() {
    let sh = Arc::new(Shared::default());
    sh.volume.store(1f32.to_bits(), Relaxed);
    let (prod, mut cons) = ring(1_000, 2);
    let mut out = Out::new(&sh, Box::new(()), prod, info(1_000));
    let input: Vec<f32> = (0..1_200).map(|i| (i as f32 * 0.37).sin()).collect();
    out.push(&mut input.clone());
    let (mut buf, mut gain) = (vec![9.0; 1_200], 1.0);
    fill(&sh, &mut cons, 2, &mut buf, &mut gain);
    assert!(buf.iter().zip(&input).all(|(a, b)| a.to_bits() == b.to_bits()));
    assert_eq!(gain, 1.0);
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
