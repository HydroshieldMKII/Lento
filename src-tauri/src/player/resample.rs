use std::f64::consts::PI;

const PHASES: usize = 256;

pub(super) struct Resampler {
    from: u32,
    to: u32,
    channels: usize,
    index: usize,
    frac: u32,
    hist: Vec<f32>,
    table: Vec<f32>,
    taps: Vec<f32>,
}

impl Resampler {
    pub(super) fn new(from: u32, to: u32, channels: usize) -> Self {
        let table = kernel(from, to);
        let n = table.len() / (PHASES + 1);
        Self { from, to, channels, index: n / 2 - 1, frac: 0, hist: vec![0.0; (n / 2 - 1) * channels], table, taps: vec![0.0; n] }
    }

    pub(super) fn fits(&self, from: u32, to: u32, channels: usize) -> bool {
        (self.from, self.to, self.channels) == (from, to, channels)
    }

    pub(super) fn run(&mut self, samples: &mut Vec<f32>) {
        let ch = self.channels;
        let n = self.taps.len();
        let half = n / 2;
        self.hist.extend_from_slice(samples);
        samples.clear();
        let frames = self.hist.len() / ch;
        while self.index + half < frames {
            let pos = f64::from(self.frac) * PHASES as f64 / f64::from(self.to);
            let phase = pos as usize;
            let blend = (pos - phase as f64) as f32;
            let lo = &self.table[phase * n..(phase + 1) * n];
            let hi = &self.table[(phase + 1) * n..(phase + 2) * n];
            for ((tap, lo), hi) in self.taps.iter_mut().zip(lo).zip(hi) {
                *tap = lo + blend * (hi - lo);
            }
            let start = samples.len();
            samples.resize(start + ch, 0.0);
            let base = self.index + 1 - half;
            for (frame, t) in self.hist[base * ch..(base + n) * ch].chunks_exact(ch).zip(&self.taps) {
                for (o, x) in samples[start..].iter_mut().zip(frame) {
                    *o += t * x;
                }
            }
            let step = self.frac + self.from;
            self.index += (step / self.to) as usize;
            self.frac = step % self.to;
        }
        let gone = (self.index + 1 - half).min(frames);
        self.hist.drain(..gone * ch);
        self.index -= gone;
    }
}

fn kernel(from: u32, to: u32) -> Vec<f32> {
    let n = 128 * from.div_ceil(to) as usize;
    let half = (n / 2) as f64;
    let cut = 0.45 * f64::from(from.min(to)) / f64::from(from);
    let mut table = Vec::with_capacity((PHASES + 1) * n);
    for p in 0..=PHASES {
        let row: Vec<f64> = (0..n)
            .map(|j| {
                let x = p as f64 / PHASES as f64 + half - 1.0 - j as f64;
                let sinc = if x == 0.0 { 2.0 * cut } else { (2.0 * PI * cut * x).sin() / (PI * x) };
                let r = PI * x / half;
                sinc * (0.42 + 0.5 * r.cos() + 0.08 * (2.0 * r).cos())
            })
            .collect();
        let sum: f64 = row.iter().sum();
        table.extend(row.iter().map(|h| (h / sum) as f32));
    }
    table
}
