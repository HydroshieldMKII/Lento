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
    pub(super) channels: usize,
}

impl Out {
    pub(super) fn new(sh: &Arc<Shared>, device: Box<dyn Any + Send>, prod: rtrb::Producer<f32>, info: Output) -> Self {
        let (rate, channels) = (info.rate, info.channels);
        *sh.output.lock().unwrap() = Some(info);
        Self { sh: sh.clone(), _device: device, prod, rate, channels }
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

pub(super) fn fill(sh: &Shared, cons: &mut rtrb::Consumer<f32>, channels: usize, out: &mut [f32], gain: &mut f32) {
    let flush = sh.flush.load(Acquire);
    let stop = flush || sh.paused.load(Relaxed);
    let frames = (out.len() / channels).min(cons.slots() / channels);
    let mut n = 0;
    if let Ok(chunk) = cons.read_chunk(frames * channels) {
        let (a, b) = chunk.as_slices();
        out[..a.len()].copy_from_slice(a);
        out[a.len()..frames * channels].copy_from_slice(b);
        for frame in out[..frames * channels].chunks_exact_mut(channels) {
            if stop && *gain == 0.0 {
                break;
            }
            *gain = if stop { (*gain - 1.0 / FADE as f32).max(0.0) } else { (*gain + 1.0 / FADE as f32).min(1.0) };
            if *gain < 1.0 {
                for s in frame {
                    *s *= *gain;
                }
            }
            n += channels;
        }
        chunk.commit(n);
    }
    if flush && (*gain == 0.0 || cons.slots() < channels) {
        if let Ok(chunk) = cons.read_chunk(cons.slots()) {
            chunk.commit_all();
        }
        *gain = 0.0;
        sh.flush.store(false, Release);
    }
    out[n..].fill(0.0);
    let bits = sh.volume.load(Relaxed);
    if bits != 1f32.to_bits() {
        let volume = f32::from_bits(bits);
        out[..n].iter_mut().for_each(|s| *s *= volume);
    }
    sh.played.fetch_add((n / channels) as u64, Relaxed);
}
