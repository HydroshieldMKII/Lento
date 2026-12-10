pub(super) struct Resampler {
    from: u32,
    to: u32,
    channels: usize,
    index: usize,
    frac: u32,
    hist: Vec<f32>,
}

impl Resampler {
    pub(super) fn new(from: u32, to: u32, channels: usize) -> Self {
        Self { from, to, channels, index: 1, frac: 0, hist: vec![0.0; channels] }
    }

    pub(super) fn fits(&self, from: u32, to: u32, channels: usize) -> bool {
        (self.from, self.to, self.channels) == (from, to, channels)
    }

    pub(super) fn run(&mut self, samples: &mut Vec<f32>) {
        let ch = self.channels;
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
}

fn cubic(y0: f32, y1: f32, y2: f32, y3: f32, t: f32) -> f32 {
    let c1 = 0.5 * (y2 - y0);
    let c2 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
    let c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    ((c3 * t + c2) * t + c1) * t + y1
}
