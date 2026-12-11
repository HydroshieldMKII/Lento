use std::f64::consts::PI;

const MAX_PHASES: u32 = 1024;

pub(super) struct Resampler {
    from: u32,
    to: u32,
    index: usize,
    frac: u32,
    phases: u32,
    width: usize,
    hist: Vec<Vec<f32>>,
    table: Vec<f32>,
}

impl Resampler {
    pub(super) fn new(from: u32, to: u32, channels: usize) -> Self {
        let phases = (to / gcd(from, to)).min(MAX_PHASES);
        let width = ((128 * u64::from(from)).div_ceil(u64::from(to)).max(128) as usize).next_multiple_of(8);
        let table = kernel(from, to, phases, width);
        let index = width / 2 - 1;
        Self { from, to, index, frac: 0, phases, width, hist: vec![vec![0.0; index]; channels], table }
    }

    pub(super) fn fits(&self, from: u32, to: u32, channels: usize) -> bool {
        (self.from, self.to, self.hist.len()) == (from, to, channels)
    }

    pub(super) fn flush(&mut self, out: &mut Vec<f32>) -> u64 {
        let mut tail = vec![0.0; self.width / 2 * self.hist.len()];
        self.run(&mut tail);
        out.extend_from_slice(&tail);
        (tail.len() / self.hist.len()) as u64
    }

    pub(super) fn run(&mut self, samples: &mut Vec<f32>) {
        let ch = self.hist.len();
        for (c, h) in self.hist.iter_mut().enumerate() {
            h.extend(samples.iter().skip(c).step_by(ch));
        }
        samples.clear();
        let half = self.width / 2;
        let frames = self.hist[0].len();
        while self.index + half < frames {
            let phase = (u64::from(self.frac) * u64::from(self.phases) / u64::from(self.to)) as usize;
            let row = &self.table[phase * self.width..][..self.width];
            let base = self.index + 1 - half;
            samples.extend(self.hist.iter().map(|h| dot(row, &h[base..base + self.width])));
            let step = self.frac + self.from;
            self.index += (step / self.to) as usize;
            self.frac = step % self.to;
        }
        let gone = (self.index + 1 - half).min(frames);
        for h in &mut self.hist {
            h.drain(..gone);
        }
        self.index -= gone;
    }
}

fn dot(a: &[f32], b: &[f32]) -> f32 {
    let mut acc = [0.0f32; 8];
    for (x, y) in a.as_chunks::<8>().0.iter().zip(b.as_chunks::<8>().0) {
        for i in 0..8 {
            acc[i] += x[i] * y[i];
        }
    }
    acc.iter().sum()
}

fn gcd(a: u32, b: u32) -> u32 {
    if b == 0 { a } else { gcd(b, a % b) }
}

fn kernel(from: u32, to: u32, phases: u32, width: usize) -> Vec<f32> {
    let half = (width / 2) as f64;
    let cut = 0.45 * f64::from(from.min(to)) / f64::from(from);
    let mut table = Vec::with_capacity(phases as usize * width);
    for p in 0..phases {
        let row: Vec<f64> = (0..width)
            .map(|j| {
                let x = f64::from(p) / f64::from(phases) + half - 1.0 - j as f64;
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
