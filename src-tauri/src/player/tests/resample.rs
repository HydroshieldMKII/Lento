use super::super::resample::{Resampler, lowpass};

fn sine(rate: u32, hz: f32, frames: usize) -> Vec<f32> {
    (0..frames).flat_map(|i| [(i as f64 * f64::from(hz) * std::f64::consts::TAU / f64::from(rate)).sin() as f32; 2]).collect()
}

fn convert(from: u32, to: u32, input: &[f32], chunk: usize) -> Vec<f32> {
    let mut r = Resampler::new(from, to, 2);
    let mut out = Vec::new();
    for part in input.chunks(chunk * 2) {
        let mut buf = part.to_vec();
        r.run(&mut buf);
        out.extend(buf);
    }
    out
}

#[test]
fn changes_the_length_by_the_rate_ratio_whatever_the_chunk_size() {
    let input = sine(48_000, 440.0, 48_000);
    for chunk in [1, 7, 1152, 48_000] {
        let frames = convert(48_000, 44_100, &input, chunk).len() / 2;
        assert!((44_097..=44_100).contains(&frames), "chunk {chunk}: {frames} frames");
    }
    let frames = convert(96_000, 44_100, &sine(96_000, 440.0, 96_000), 4096).len() / 2;
    assert!((44_097..=44_100).contains(&frames), "{frames} frames");
}

fn peak_after(out: &[f32], frames: usize) -> f32 {
    out.iter().skip(frames * 2).map(|s| s.abs()).fold(0.0, f32::max)
}

#[test]
fn keeps_a_tone_at_the_same_pitch_and_level() {
    for (from, to, hz) in [(48_000, 44_100, 1000.0), (96_000, 48_000, 1000.0), (96_000, 48_000, 18_000.0), (44_100, 48_000, 1000.0)] {
        let out = convert(from, to, &sine(from, hz, from as usize / 5), 1152);
        let delay = (lowpass(from, to).len() / 2) as f64 / f64::from(from);
        let want = |i: usize| ((i as f64 / f64::from(to) - delay) * f64::from(hz) * std::f64::consts::TAU).sin() as f32;
        let settle = to as usize / 100;
        let worst =
            out.chunks(2).enumerate().skip(settle).map(|(i, f)| (f[0] - want(i)).abs().max((f[1] - want(i)).abs())).fold(0.0, f32::max);
        assert!(worst < 0.02, "{from} to {to} at {hz} Hz: off by {worst}");
    }
}

#[test]
fn removes_what_the_lower_rate_cannot_hold_instead_of_folding_it_down() {
    for (from, to, hz) in [(96_000, 48_000, 30_000.0), (192_000, 48_000, 60_000.0), (192_000, 44_100, 25_000.0), (48_000, 44_100, 23_000.0)]
    {
        let out = convert(from, to, &sine(from, hz, from as usize / 5), 4096);
        let peak = peak_after(&out, to as usize / 100);
        assert!(peak < 0.001, "{from} to {to} at {hz} Hz: {peak}");
    }
}

#[test]
fn keeps_channels_apart() {
    let mut r = Resampler::new(48_000, 44_100, 2);
    let mut buf: Vec<f32> = (0..2000).flat_map(|_| [1.0, -1.0]).collect();
    r.run(&mut buf);
    assert!(buf.chunks(2).skip(200).all(|f| (f[0] - 1.0).abs() < 1e-5 && (f[1] + 1.0).abs() < 1e-5));
}
