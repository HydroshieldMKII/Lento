use std::sync::Arc;
use std::sync::atomic::Ordering::*;

use super::super::Shared;
use super::super::output::{FADE, Fade, Out, Output, fill, ring};
use super::until;

fn info(rate: u32) -> Output {
    Output { host: "test".into(), device: "d".into(), rate, channels: 2 }
}

fn fade(gain: f32) -> Fade {
    Fade { gain, volume: 1.0, ..Fade::new(&Shared::default(), 2) }
}

#[test]
fn a_new_stream_starts_at_the_set_volume() {
    let sh = Arc::new(Shared::default());
    sh.volume.store(0.1f32.to_bits(), Relaxed);
    let (prod, mut cons) = ring(1000, 2);
    let mut out = Out::new(&sh, Box::new(()), prod, info(1000));
    out.push(&mut vec![1.0; 1000]);
    let mut buf = [0.0; 1000];
    fill(&sh, &mut cons, 2, &mut buf, &mut Fade { gain: 1.0, ..Fade::new(&sh, 2) });
    assert!(buf.iter().all(|s| *s <= 0.1), "no burst at full volume");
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
    fill(&sh, &mut cons, 2, &mut buf, &mut fade(1.0));
    let held = 255.0 / 256.0;
    assert_eq!(buf, [0.1, 0.2, 0.3, 0.4, 0.3 * held, 0.4 * held], "running dry fades the last frame out");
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
    fill(&sh, &mut cons, 2, &mut buf, &mut fade(1.0));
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
    fill(&sh, &mut cons, 2, &mut buf, &mut fade(0.0));
    assert_eq!((buf, sh.played.load(Relaxed)), ([0.0, 0.0], 0), "paused plays silence");
    sh.paused.store(false, Relaxed);
    sh.flush.store(true, Relaxed);
    fill(&sh, &mut cons, 2, &mut buf, &mut fade(0.0));
    assert_eq!(buf, [0.0, 0.0], "a flush drops what was queued");
    assert_eq!(cons.slots(), 0);
    assert!(!sh.flush.load(Relaxed));
}

fn ones(sh: &Arc<Shared>, frames: usize) -> rtrb::Consumer<f32> {
    let (prod, cons) = ring(1_000, 2);
    let mut out = Out::new(sh, Box::new(()), prod, info(1_000));
    out.push(&mut vec![1.0; 2 * frames]);
    cons
}

#[test]
fn pause_fades_out_then_holds() {
    let sh = Arc::new(Shared::default());
    sh.volume.store(1f32.to_bits(), Relaxed);
    let mut cons = ones(&sh, 600);
    sh.paused.store(true, Relaxed);
    let (mut buf, mut fade) = (vec![9.0; 600], fade(1.0));
    fill(&sh, &mut cons, 2, &mut buf, &mut fade);
    assert_eq!(buf[0], 255.0 / 256.0);
    assert_eq!(buf[2 * FADE - 2..2 * FADE], [0.0, 0.0]);
    assert_eq!(sh.played.load(Relaxed), FADE as u64);
    fill(&sh, &mut cons, 2, &mut buf, &mut fade);
    assert_eq!(sh.played.load(Relaxed), FADE as u64, "a faded pause consumes nothing");
    assert_eq!(cons.slots(), 1_200 - 2 * FADE);
}

#[test]
fn resume_fades_in() {
    let sh = Arc::new(Shared::default());
    sh.volume.store(1f32.to_bits(), Relaxed);
    let mut cons = ones(&sh, 600);
    let mut buf = vec![9.0; 600];
    fill(&sh, &mut cons, 2, &mut buf, &mut fade(0.0));
    assert_eq!(buf[0], 1.0 / 256.0);
    assert_eq!(buf[2 * FADE - 2..], [1.0; 600 - 2 * (FADE - 1)]);
}

#[test]
fn flush_fades_then_drops() {
    let sh = Arc::new(Shared::default());
    sh.volume.store(1f32.to_bits(), Relaxed);
    let mut cons = ones(&sh, 600);
    sh.flush.store(true, Relaxed);
    let (mut buf, mut fade) = (vec![9.0; 600], fade(1.0));
    fill(&sh, &mut cons, 2, &mut buf, &mut fade);
    assert_eq!(buf[0], 255.0 / 256.0);
    assert_eq!(buf[2 * FADE - 2..], [0.0; 600 - 2 * (FADE - 1)]);
    assert_eq!((cons.slots(), sh.flush.load(Relaxed), fade.gain), (0, false, 0.0));
}

#[test]
fn a_fade_that_runs_out_of_frames_decays_the_last_one() {
    let ramp: Vec<f32> = (0..300).flat_map(|i| [(255.0 - i as f32).max(0.0) / 256.0; 2]).collect();
    for volume in [1.0f32, 0.5] {
        let sh = Arc::new(Shared::default());
        sh.volume.store(volume.to_bits(), Relaxed);
        let mut cons = ones(&sh, 100);
        sh.paused.store(true, Relaxed);
        let mut buf = vec![9.0; 600];
        fill(&sh, &mut cons, 2, &mut buf, &mut Fade { volume, ..fade(1.0) });
        assert_eq!(buf, ramp.iter().map(|s| s * volume).collect::<Vec<_>>(), "the held frame keeps the ramp going to 0");
        assert_eq!(sh.played.load(Relaxed), 100, "held frames are not counted");
    }

    let sh = Arc::new(Shared::default());
    sh.volume.store(1f32.to_bits(), Relaxed);
    let (mut cons, mut f) = (ones(&sh, 10), fade(1.0));
    let mut buf = vec![9.0; 600];
    fill(&sh, &mut cons, 2, &mut buf, &mut f);
    sh.paused.store(true, Relaxed);
    fill(&sh, &mut cons, 2, &mut buf, &mut f);
    assert!(buf.iter().all(|&s| s == 0.0), "after running dry a pause does not replay an old sample");

    let sh = Arc::new(Shared::default());
    sh.volume.store(1f32.to_bits(), Relaxed);
    let (mut cons, mut f) = (ones(&sh, 100), fade(1.0));
    sh.flush.store(true, Relaxed);
    let mut buf = vec![9.0; 128];
    for _ in 0..3 {
        fill(&sh, &mut cons, 2, &mut buf, &mut f);
        assert!(sh.flush.load(Relaxed) && f.gain > 0.0, "the flush waits for the tail");
    }
    fill(&sh, &mut cons, 2, &mut buf, &mut f);
    assert_eq!((sh.flush.load(Relaxed), f.gain), (false, 0.0));
}

#[test]
fn steady_playback_is_untouched() {
    let sh = Arc::new(Shared::default());
    sh.volume.store(1f32.to_bits(), Relaxed);
    let (prod, mut cons) = ring(1_000, 2);
    let mut out = Out::new(&sh, Box::new(()), prod, info(1_000));
    let input: Vec<f32> = (0..1_200).map(|i| (i as f32 * 0.37).sin()).collect();
    out.push(&mut input.clone());
    let (mut buf, mut fade) = (vec![9.0; 1_200], fade(1.0));
    fill(&sh, &mut cons, 2, &mut buf, &mut fade);
    assert!(buf.iter().zip(&input).all(|(a, b)| a.to_bits() == b.to_bits()));
    assert_eq!(fade.gain, 1.0);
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

#[test]
fn fill_taps_the_played_frames_as_mono_before_the_volume() {
    let sh = Arc::new(Shared::default());
    sh.volume.store(0.5f32.to_bits(), Relaxed);
    let (prod, mut cons) = ring(10, 2);
    let mut out = Out::new(&sh, Box::new(()), prod, info(10));
    out.push(&mut vec![0.2, 0.4, 0.6, 0.8]);
    let (tap, mut heard) = rtrb::RingBuffer::new(1);
    let mut f = Fade { tap: Some(tap), volume: 0.5, ..fade(1.0) };
    let mut buf = [0.0; 4];
    fill(&sh, &mut cons, 2, &mut buf, &mut f);
    assert_eq!(buf, [0.1, 0.2, 0.3, 0.4], "the speakers get the volume");
    assert!((heard.pop().unwrap() - 0.3).abs() < 1e-6, "the meter gets the full signal");
    assert!(heard.pop().is_err(), "a full tap drops frames instead of waiting");
}

#[test]
fn a_volume_change_ramps_across_the_buffer() {
    let sh = Arc::new(Shared::default());
    let mut cons = ones(&sh, 8);
    sh.volume.store(0f32.to_bits(), Relaxed);
    let (mut buf, mut f) = (vec![9.0; 8], fade(1.0));
    fill(&sh, &mut cons, 2, &mut buf, &mut f);
    assert_eq!(buf, [0.75, 0.75, 0.5, 0.5, 0.25, 0.25, 0.0, 0.0], "no step to the new volume");
    fill(&sh, &mut cons, 2, &mut buf, &mut f);
    assert_eq!(buf, [0.0; 8], "then it holds");
}

#[test]
fn running_dry_fades_out_and_the_music_fades_back_in() {
    let sh = Arc::new(Shared::default());
    sh.volume.store(1f32.to_bits(), Relaxed);
    let (prod, mut cons) = ring(1_000, 2);
    let mut out = Out::new(&sh, Box::new(()), prod, info(1_000));
    out.push(&mut vec![1.0; 20]);
    let (mut buf, mut f) = (vec![9.0; 600], fade(1.0));
    fill(&sh, &mut cons, 2, &mut buf, &mut f);
    assert_eq!(buf[..20], [1.0; 20]);
    assert_eq!(buf[20], 255.0 / 256.0, "no cut to silence");
    assert_eq!((f.gain, sh.played.load(Relaxed)), (0.0, 10));
    out.push(&mut vec![1.0; 600]);
    fill(&sh, &mut cons, 2, &mut buf, &mut f);
    assert_eq!(buf[0], 1.0 / 256.0, "the music comes back with a fade in");
}
