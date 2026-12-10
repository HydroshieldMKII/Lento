use super::super::resample::Resampler;

fn sine(rate: u32, hz: f32, frames: usize) -> Vec<f32> {
    (0..frames).flat_map(|i| [(i as f32 * hz * std::f32::consts::TAU / rate as f32).sin(); 2]).collect()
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

#[test]
fn keeps_a_tone_at_the_same_pitch_and_level() {
    let out = convert(48_000, 44_100, &sine(48_000, 1000.0, 9600), 1152);
    let want = sine(44_100, 1000.0, out.len() / 2);
    let worst = out.iter().zip(&want).skip(8).map(|(a, b)| (a - b).abs()).fold(0.0, f32::max);
    assert!(worst < 0.01, "off by {worst}");
}

#[test]
fn keeps_channels_apart() {
    let mut r = Resampler::new(48_000, 44_100, 2);
    let mut buf: Vec<f32> = (0..2000).flat_map(|_| [1.0, -1.0]).collect();
    r.run(&mut buf);
    assert!(buf.chunks(2).skip(2).all(|f| (f[0] - 1.0).abs() < 1e-6 && (f[1] + 1.0).abs() < 1e-6));
}
