mod decode;
mod device;
mod download;
mod engine;
mod meter;
mod output;
mod queue;
mod resample;
mod system;
#[cfg(test)]
mod tests;

use std::sync::atomic::{
    AtomicBool, AtomicU8, AtomicU32, AtomicU64, AtomicUsize,
    Ordering::{Relaxed, SeqCst},
};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex};
use std::thread;

pub use device::list as devices;
pub use meter::Levels;
pub use output::Output;
pub use system::{Hardware, follow_file_rate};

pub enum Cmd {
    Play { urls: Option<Vec<String>>, index: usize, at: f64 },
    Queue { urls: Vec<String>, index: usize, at: f64 },
    Stop,
    Device(Option<String>),
}

#[derive(serde::Serialize)]
pub struct Status {
    index: Option<usize>,
    position: f64,
    rate: u32,
    paused: bool,
    error: Option<String>,
    busy: bool,
    ended: bool,
}

#[derive(serde::Serialize)]
pub struct Found {
    id: String,
    name: String,
}

#[derive(serde::Serialize)]
pub struct AudioInfo {
    output: Option<Output>,
    hardware: Vec<Hardware>,
    rate_matching: Vec<String>,
}

struct Mark {
    index: usize,
    frame: u64,
    offset: f64,
    rate: u32,
    source: u32,
}

#[derive(Default)]
struct Shared {
    paused: AtomicBool,
    volume: AtomicU32,
    played: AtomicU64,
    end: AtomicU64,
    flush: AtomicBool,
    marks: Mutex<Vec<Mark>>,
    error: Mutex<Option<String>>,
    lost: Mutex<Option<String>>,
    notice: Mutex<Option<cpal::Error>>,
    output: Mutex<Option<Output>>,
    device: Mutex<Option<String>>,
    cmds: AtomicUsize,
    repeat: AtomicU8,
    busy: AtomicUsize,
    meter: Mutex<meter::Meter>,
}

pub struct Player {
    tx: Sender<Cmd>,
    sh: Arc<Shared>,
}

impl Player {
    pub fn new() -> Self {
        Self::with_output(device::open)
    }

    fn with_output(open: output::Open) -> Self {
        let sh = Arc::new(Shared { volume: AtomicU32::new(1f32.to_bits()), end: AtomicU64::new(u64::MAX), ..Default::default() });
        let (tx, rx) = mpsc::channel();
        let engine_sh = sh.clone();
        thread::spawn(move || engine::Engine::new(rx, engine_sh, open).run());
        Self { tx, sh }
    }

    pub fn send(&self, cmd: Cmd) {
        let counted = !matches!(cmd, Cmd::Queue { .. });
        self.sh.busy.fetch_add(1, SeqCst);
        if counted {
            self.sh.cmds.fetch_add(1, SeqCst);
        }
        if self.tx.send(cmd).is_err() {
            self.sh.busy.fetch_sub(1, SeqCst);
            if counted {
                self.sh.cmds.fetch_sub(1, SeqCst);
            }
            *self.sh.error.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = Some("the audio engine stopped".into());
        }
    }

    pub fn set_repeat(&self, mode: u8) {
        self.sh.repeat.store(mode, Relaxed);
    }

    pub fn set_paused(&self, paused: bool) {
        self.sh.paused.store(paused, Relaxed);
    }

    pub fn set_device(&self, id: Option<String>) {
        self.send(Cmd::Device(id));
    }

    pub fn set_volume(&self, volume: f32) {
        self.sh.volume.store(volume.clamp(0.0, 1.0).to_bits(), Relaxed);
    }

    pub fn status(&self) -> Status {
        let marks = self.sh.marks.lock().unwrap();
        let played = self.sh.played.load(Relaxed);
        let mark = marks.iter().rev().find(|m| m.frame <= played).filter(|_| played < self.sh.end.load(Relaxed));
        let busy = self.sh.busy.load(SeqCst) > 0;
        Status {
            busy,
            ended: !busy && !marks.is_empty() && played >= self.sh.end.load(Relaxed),
            index: mark.map(|m| m.index),
            position: mark.map_or(0.0, |m| m.offset + (played - m.frame) as f64 / f64::from(m.rate)),
            rate: mark.map_or(0, |m| m.source),
            paused: self.sh.paused.load(Relaxed),
            error: self.sh.error.lock().unwrap().clone(),
        }
    }

    pub fn levels(&self) -> Levels {
        let rate = self.sh.output.lock().unwrap().as_ref().map_or(0, |o| o.rate);
        self.sh.meter.lock().unwrap().levels(rate, self.sh.paused.load(Relaxed), std::time::Instant::now())
    }

    pub fn audio_info(&self) -> AudioInfo {
        let device = self.sh.device.lock().unwrap().clone();
        AudioInfo {
            output: self.sh.output.lock().unwrap().clone(),
            hardware: system::hardware(device.as_deref()),
            rate_matching: system::rate_matching(),
        }
    }
}
