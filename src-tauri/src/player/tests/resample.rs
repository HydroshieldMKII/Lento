use super::super::resample::Resampler;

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

fn worst_error(from: u32, to: u32, hz: f32) -> f32 {
    let out = convert(from, to, &sine(from, hz, from as usize / 5), 1152);
    let want = sine(to, hz, out.len() / 2);
    out.iter().zip(&want).skip(to as usize / 50).map(|(a, b)| (a - b).abs()).fold(0.0, f32::max)
}

#[test]
fn gives_the_same_samples_whatever_the_chunk_size() {
    let input = sine(48_000, 440.0, 48_000);
    let whole = convert(48_000, 44_100, &input, 48_000);
    for chunk in [1, 7, 1152] {
        assert!(convert(48_000, 44_100, &input, chunk) == whole, "chunk {chunk}");
    }
    for (from, to) in [(48_000, 44_100), (96_000, 44_100), (44_100, 48_000)] {
        let frames = convert(from, to, &sine(from, 440.0, from as usize), 4096).len() / 2;
        assert!((to as usize - to as usize / 100..=to as usize).contains(&frames), "{from} to {to}: {frames} frames");
    }
}

#[test]
fn keeps_a_tone_at_the_same_pitch_and_level_without_adding_others() {
    for (from, to, hz) in [
        (48_000, 44_100, 1000.0),
        (48_000, 44_100, 15_000.0),
        (48_000, 44_100, 18_000.0),
        (44_100, 48_000, 15_000.0),
        (44_100, 48_000, 18_000.0),
        (96_000, 44_100, 15_000.0),
        (96_000, 48_000, 18_000.0),
        (44_100, 47_999, 15_000.0),
    ] {
        let worst = worst_error(from, to, hz);
        assert!(worst < 0.005, "{from} to {to} at {hz} Hz: off by {worst}");
    }
}

#[test]
fn removes_what_the_lower_rate_cannot_hold_instead_of_folding_it_down() {
    for (from, to, hz) in [(96_000, 48_000, 30_000.0), (192_000, 48_000, 60_000.0), (192_000, 44_100, 25_000.0), (48_000, 44_100, 22_200.0)]
    {
        let out = convert(from, to, &sine(from, hz, from as usize / 5), 4096);
        let peak = out.iter().skip(to as usize / 50).map(|s| s.abs()).fold(0.0, f32::max);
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

#[test]
fn a_flush_plays_out_the_last_input_frames() {
    let mut r = Resampler::new(48_000, 44_100, 2);
    let mut out = sine(48_000, 440.0, 48_000);
    r.run(&mut out);
    let frames = r.flush(&mut out);
    assert!(frames > 0);
    assert_eq!(out.len(), 44_100 * 2, "every input frame has its output");
}
