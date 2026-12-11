use std::any::Any;
use std::sync::Arc;
use std::sync::atomic::Ordering::{Acquire, Relaxed, Release};

use super::Shared;

pub(super) type Open = fn(&Arc<Shared>, u32, usize) -> Result<Out, String>;

#[derive(serde::Serialize, Clone, Debug, PartialEq)]
pub struct Output {
    pub(super) host: String,
    pub(super) device: String,
    pub(super) rate: u32,
    pub(super) channels: usize,
}

pub(super) struct Out {
    sh: Arc<Shared>,
    _device: Box<dyn Any + Send>,
    prod: rtrb::Producer<f32>,
    pub(super) rate: u32,
    pub(super) want: u32,
    pub(super) channels: usize,
}

impl Out {
    pub(super) fn new(sh: &Arc<Shared>, device: Box<dyn Any + Send>, prod: rtrb::Producer<f32>, info: Output) -> Self {
        let (rate, channels) = (info.rate, info.channels);
        *sh.output.lock().unwrap() = Some(info);
        Self { sh: sh.clone(), _device: device, prod, rate, want: rate, channels }
    }

    pub(super) fn push(&mut self, pending: &mut Vec<f32>) -> u64 {
        let n = self.prod.slots().min(pending.len());
        let n = n - n % self.channels;
        if let Ok(mut chunk) = self.prod.write_chunk(n) {
            let (head, tail) = chunk.as_mut_slices();
            let (first, rest) = pending[..n].split_at(head.len());
            head.copy_from_slice(first);
            tail.copy_from_slice(rest);
            chunk.commit_all();
        }
        pending.drain(..n);
        (n / self.channels) as u64
    }
}

impl Drop for Out {
    fn drop(&mut self) {
        *self.sh.output.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = None;
    }
}

pub(super) fn ring(rate: u32, channels: usize) -> (rtrb::Producer<f32>, rtrb::Consumer<f32>) {
    rtrb::RingBuffer::new(rate as usize * channels)
}

pub(super) const FADE: usize = 256;

pub(super) struct Fade {
    pub(super) gain: f32,
    pub(super) volume: f32,
    pub(super) last: Vec<f32>,
    pub(super) tap: Option<rtrb::Producer<f32>>,
}

impl Fade {
    pub(super) fn new(sh: &Shared, channels: usize) -> Self {
        Self { gain: 0.0, volume: f32::from_bits(sh.volume.load(Relaxed)), last: vec![0.0; channels], tap: None }
    }
}

pub(super) fn fill(sh: &Shared, cons: &mut rtrb::Consumer<f32>, channels: usize, out: &mut [f32], fade: &mut Fade) {
    let flush = sh.flush.load(Acquire);
    let stop = flush || sh.paused.load(Relaxed);
    let frames = (out.len() / channels).min(cons.slots() / channels);
    let mut n = 0;
    if let Ok(chunk) = cons.read_chunk(frames * channels) {
        let (a, b) = chunk.as_slices();
        out[..a.len()].copy_from_slice(a);
        out[a.len()..frames * channels].copy_from_slice(b);
        for frame in out[..frames * channels].chunks_exact_mut(channels) {
            if stop && fade.gain == 0.0 {
                break;
            }
            fade.last.copy_from_slice(frame);
            fade.gain = if stop { (fade.gain - 1.0 / FADE as f32).max(0.0) } else { (fade.gain + 1.0 / FADE as f32).min(1.0) };
            if fade.gain < 1.0 {
                for s in frame {
                    *s *= fade.gain;
                }
            }
            n += channels;
        }
        chunk.commit(n);
    }
    let mut end = n;
    if stop || frames < out.len() / channels {
        for frame in out[n..].chunks_exact_mut(channels) {
            if fade.gain == 0.0 {
                break;
            }
            fade.gain = (fade.gain - 1.0 / FADE as f32).max(0.0);
            for (s, l) in frame.iter_mut().zip(&fade.last) {
                *s = l * fade.gain;
            }
            end += channels;
        }
    }
    let flushed = flush && fade.gain == 0.0;
    if flushed && let Ok(chunk) = cons.read_chunk(cons.slots()) {
        chunk.commit_all();
    }
    out[end..].fill(0.0);
    if let Some(tap) = fade.tap.as_mut() {
        let room = tap.slots();
        for frame in out[..end].chunks_exact(channels).take(room) {
            let _ = tap.push(frame.iter().sum::<f32>() / channels as f32);
        }
    }
    let volume = f32::from_bits(sh.volume.load(Relaxed));
    if volume.to_bits() != 1f32.to_bits() || fade.volume.to_bits() != 1f32.to_bits() {
        let slope = (volume - fade.volume) / (end / channels).max(1) as f32;
        for (i, frame) in out[..end].chunks_exact_mut(channels).enumerate() {
            let gain = fade.volume + slope * (i + 1) as f32;
            for s in frame {
                *s *= gain;
            }
        }
    }
    fade.volume = volume;
    sh.played.fetch_add((n / channels) as u64, Relaxed);
    if flushed {
        sh.flush.store(false, Release);
    }
}
