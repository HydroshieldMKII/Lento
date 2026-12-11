use std::f32::consts::TAU;
use std::sync::Arc;
use std::time::{Duration, Instant};

use rustfft::num_complex::Complex;
use rustfft::{Fft, FftPlanner};

pub(super) const SIZE: usize = 2048;
pub(super) const BANDS: usize = 48;
pub(super) const TAP: usize = 16_384;
const MIN_DB: f32 = -78.0;
const MAX_DB: f32 = -16.0;
const SMOOTHING: f32 = 0.55;
const DECAY: f32 = 0.8;
pub(super) const HOLD: Duration = Duration::from_millis(150);

#[derive(serde::Serialize, Clone, Default, Debug, PartialEq)]
pub struct Levels {
    pub(super) bass: f32,
    pub(super) mid: f32,
    pub(super) high: f32,
    pub(super) bands: Vec<f32>,
}

pub(super) struct Meter {
    source: Option<rtrb::Consumer<f32>>,
    window: Vec<f32>,
    blackman: Vec<f32>,
    fft: Arc<dyn Fft<f32>>,
    buf: Vec<Complex<f32>>,
    smooth: Vec<f32>,
    bins: Vec<f32>,
    last: Levels,
    fresh: Option<Instant>,
}

impl Default for Meter {
    fn default() -> Self {
        let n = SIZE as f32;
        let blackman =
            (0..SIZE).map(|i| (i as f32 / n * TAU).cos().mul_add(-0.5, 0.42) + 0.08 * (2.0 * i as f32 / n * TAU).cos()).collect();
        Self {
            source: None,
            window: vec![0.0; SIZE],
            blackman,
            fft: FftPlanner::new().plan_fft_forward(SIZE),
            buf: vec![Complex::default(); SIZE],
            smooth: vec![0.0; SIZE / 2],
            bins: vec![0.0; SIZE / 2],
            last: Levels { bands: vec![0.0; BANDS], ..Levels::default() },
            fresh: None,
        }
    }
}

impl Meter {
    pub(super) fn tap(&mut self) -> rtrb::Producer<f32> {
        let (prod, cons) = rtrb::RingBuffer::new(TAP);
        self.source = Some(cons);
        self.window.fill(0.0);
        self.smooth.fill(0.0);
        self.fresh = None;
        prod
    }

    fn drain(&mut self) -> usize {
        let Some(cons) = self.source.as_mut() else { return 0 };
        let Ok(chunk) = cons.read_chunk(cons.slots()) else { return 0 };
        let n = chunk.len();
        if n == TAP {
            chunk.commit_all();
            self.window.fill(0.0);
            self.smooth.fill(0.0);
            self.fresh = None;
            return 0;
        }
        let (a, b) = chunk.as_slices();
        let fresh = a.iter().chain(b).skip(n.saturating_sub(SIZE));
        let keep = SIZE - n.min(SIZE);
        self.window.copy_within(SIZE - keep.., 0);
        for (slot, s) in self.window[keep..].iter_mut().zip(fresh) {
            *slot = *s;
        }
        chunk.commit_all();
        n
    }

    pub(super) fn levels(&mut self, rate: u32, paused: bool, now: Instant) -> Levels {
        let drained = self.drain();
        if drained > 0 {
            self.fresh = Some(now);
        }
        if drained == 0 && !paused && self.fresh.is_some_and(|at| now.saturating_duration_since(at) <= HOLD) {
            return self.last.clone();
        }
        if drained == 0 || paused {
            let fall = |v: &mut f32| *v *= DECAY;
            fall(&mut self.last.bass);
            fall(&mut self.last.mid);
            fall(&mut self.last.high);
            self.last.bands.iter_mut().for_each(fall);
            return self.last.clone();
        }
        for ((c, s), w) in self.buf.iter_mut().zip(&self.window).zip(&self.blackman) {
            *c = Complex::new(s * w, 0.0);
        }
        self.fft.process(&mut self.buf);
        let n = SIZE as f32;
        for ((bin, smooth), x) in self.bins.iter_mut().zip(&mut self.smooth).zip(&self.buf) {
            *smooth = SMOOTHING * *smooth + (1.0 - SMOOTHING) * x.norm() / n;
            *bin = ((20.0 * smooth.log10() - MIN_DB) / (MAX_DB - MIN_DB)).clamp(0.0, 1.0);
        }
        let hz = f64::from(if rate == 0 { 48_000 } else { rate }) / SIZE as f64;
        let range = |a: f64, b: f64| {
            let lo = ((a / hz).round() as usize).max(1);
            let hi = ((b / hz).round() as usize).max(lo + 1).min(SIZE / 2);
            let lo = lo.min(hi - 1);
            self.bins[lo..hi].iter().sum::<f32>() / (hi - lo) as f32
        };
        let edge = |i: usize| 30.0 * (14_000.0_f64 / 30.0).powf(i as f64 / BANDS as f64);
        self.last = Levels {
            bass: range(35.0, 140.0),
            mid: range(300.0, 2_000.0),
            high: range(5_000.0, 12_000.0),
            bands: (0..BANDS).map(|i| range(edge(i), edge(i + 1))).collect(),
        };
        self.last.clone()
    }
}
