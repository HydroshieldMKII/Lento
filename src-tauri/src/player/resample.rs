use std::f64::consts::PI;

pub(super) struct Resampler {
    from: u32,
    to: u32,
    channels: usize,
    index: usize,
    frac: u32,
    hist: Vec<f32>,
    taps: Vec<f32>,
    held: Vec<f32>,
}

impl Resampler {
    pub(super) fn new(from: u32, to: u32, channels: usize) -> Self {
        let taps = lowpass(from, to);
        let held = vec![0.0; taps.len().saturating_sub(1) * channels];
        Self { from, to, channels, index: 1, frac: 0, hist: vec![0.0; channels], taps, held }
    }

    pub(super) fn fits(&self, from: u32, to: u32, channels: usize) -> bool {
        (self.from, self.to, self.channels) == (from, to, channels)
    }

    pub(super) fn run(&mut self, samples: &mut Vec<f32>) {
        let ch = self.channels;
        if !self.taps.is_empty() {
            self.filter(samples);
        }
        self.hist.extend_from_slice(samples);
        samples.clear();
        let frames = self.hist.len() / ch;
        while self.index + 2 < frames {
            let t = (f64::from(self.frac) / f64::from(self.to)) as f32;
            let at = |k: usize, c: usize| self.hist[k * ch + c];
            for c in 0..ch {
                let i = self.index;
                samples.push(cubic(at(i - 1, c), at(i, c), at(i + 1, c), at(i + 2, c), t));
            }
            let step = self.frac + self.from;
            self.index += (step / self.to) as usize;
            self.frac = step % self.to;
        }
        let gone = (self.index - 1).min(frames);
        self.hist.drain(..gone * ch);
        self.index -= gone;
    }

    fn filter(&mut self, samples: &mut Vec<f32>) {
        let ch = self.channels;
        self.held.extend_from_slice(samples);
        samples.clear();
        let frames = self.held.len() / ch + 1 - self.taps.len();
        for j in 0..frames {
            for c in 0..ch {
                samples.push(self.taps.iter().enumerate().map(|(k, h)| h * self.held[(j + k) * ch + c]).sum());
            }
        }
        self.held.drain(..frames * ch);
    }
}

pub(super) fn lowpass(from: u32, to: u32) -> Vec<f32> {
    if to >= from {
        return vec![];
    }
    let n = 64 * from.div_ceil(to) as usize + 1;
    let cut = 0.45 * f64::from(to) / f64::from(from);
    let mid = (n / 2) as f64;
    let span = (n - 1) as f64;
    let raw: Vec<f64> = (0..n)
        .map(|i| {
            let x = i as f64 - mid;
            let sinc = if x == 0.0 { 2.0 * cut } else { (2.0 * PI * cut * x).sin() / (PI * x) };
            let a = 2.0 * PI * i as f64 / span;
            sinc * (0.42 - 0.5 * a.cos() + 0.08 * (2.0 * a).cos())
        })
        .collect();
    let sum: f64 = raw.iter().sum();
    raw.iter().map(|h| (h / sum) as f32).collect()
}

fn cubic(y0: f32, y1: f32, y2: f32, y3: f32, t: f32) -> f32 {
    let c1 = 0.5 * (y2 - y0);
    let c2 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
    let c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    ((c3 * t + c2) * t + c1) * t + y1
}
