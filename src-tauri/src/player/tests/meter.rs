use std::f32::consts::TAU;
use std::time::{Duration, Instant};

use super::super::meter::{BANDS, HOLD, Levels, Meter, SIZE, TAP};

fn sine(hz: f32, amp: f32, n: usize) -> impl Iterator<Item = f32> {
    (0..n).map(move |i| (i as f32 * hz * TAU / 48_000.0).sin() * amp)
}

fn heard(samples: impl Iterator<Item = f32>, rounds: usize) -> (Meter, Levels, Instant) {
    let mut m = Meter::default();
    let mut tap = m.tap();
    let all: Vec<f32> = samples.collect();
    let mut last = Levels::default();
    let now = Instant::now();
    for chunk in all.chunks(all.len() / rounds) {
        for s in chunk {
            tap.push(*s).unwrap();
        }
        last = m.levels(48_000, false, now);
    }
    (m, last, now)
}

#[test]
fn a_loud_bass_tone_reads_as_bass() {
    let (_, l, _) = heard(sine(60.0, 1.0, SIZE * 4), 4);
    assert!(l.bass > 0.6, "bass {}", l.bass);
    assert!(l.bass > l.high + 0.3, "bass {} high {}", l.bass, l.high);
    assert_eq!(l.bands.len(), BANDS);
}

#[test]
fn a_hi_hat_tone_reads_as_high() {
    let (_, l, _) = heard(sine(8_000.0, 1.0, SIZE * 4), 4);
    assert!(l.high > l.bass, "high {} bass {}", l.high, l.bass);
}

#[test]
fn silence_reads_as_nothing() {
    let (_, l, _) = heard(std::iter::repeat_n(0.0, SIZE * 2), 2);
    assert_eq!((l.bass, l.mid, l.high), (0.0, 0.0, 0.0));
    assert!(l.bands.iter().all(|b| *b == 0.0));
}

#[test]
fn levels_hold_between_two_audio_buffers() {
    let (mut m, l, now) = heard(sine(60.0, 1.0, SIZE * 4), 4);
    assert_eq!(m.levels(48_000, false, now + HOLD / 2), l);
}

#[test]
fn levels_fall_away_once_playback_pauses() {
    let (mut m, l, now) = heard(sine(60.0, 1.0, SIZE * 4), 4);
    let paused = m.levels(48_000, true, now);
    assert!(paused.bass < l.bass && paused.bass > 0.0, "{} then {}", l.bass, paused.bass);
}

#[test]
fn levels_fall_away_once_the_samples_stop() {
    let (mut m, l, now) = heard(sine(60.0, 1.0, SIZE * 4), 4);
    let next = m.levels(48_000, false, now + HOLD + Duration::from_millis(1));
    assert!(next.bass < l.bass && next.bass > 0.0, "{} then {}", l.bass, next.bass);
}

#[test]
fn without_a_tap_there_is_nothing_to_read() {
    let mut m = Meter::default();
    assert_eq!(m.levels(0, false, Instant::now()).bands, vec![0.0; BANDS]);
}

#[test]
fn small_polls_slide_the_window_like_real_playback() {
    let (_, l, _) = heard(sine(60.0, 1.0, SIZE * 6), 24);
    assert!(l.bass > 0.6, "bass {}", l.bass);
    assert!(l.bass > l.high + 0.3);
}

#[test]
fn a_tap_left_unread_until_full_is_thrown_away_instead_of_shown_late() {
    let mut m = Meter::default();
    let mut tap = m.tap();
    for s in sine(60.0, 1.0, TAP) {
        tap.push(s).unwrap();
    }
    assert_eq!(m.levels(48_000, false, Instant::now()).bass, 0.0, "old music is not drawn");
    for s in sine(60.0, 1.0, SIZE * 2) {
        tap.push(s).unwrap();
    }
    assert!(m.levels(48_000, false, Instant::now()).bass > 0.3, "fresh samples are");
}
