use std::panic::{self, AssertUnwindSafe};
use std::sync::Arc;
use std::sync::atomic::Ordering::{AcqRel, Acquire, Relaxed, Release, SeqCst};
use std::sync::mpsc::{Receiver, RecvTimeoutError, TryRecvError};
use std::thread;
use std::time::{Duration, Instant};

use super::decode::{Dec, next_samples, open_decoder};
use super::device::take_error;
use super::download::{Cache, Reader};
use super::output::{Open, Out};
use super::resample::Resampler;
use super::{Cmd, Mark, Shared};
use crate::log::log;

const GRACE: Duration = Duration::from_millis(500);

pub(super) struct Engine {
    rx: Receiver<Cmd>,
    pub(super) sh: Arc<Shared>,
    open_output: Open,
    pub(super) queue: Vec<String>,
    pub(super) index: usize,
    pub(super) cache: Cache,
    pub(super) dec: Option<Dec>,
    pub(super) out: Option<Out>,
    pub(super) pending: Vec<f32>,
    pub(super) written: u64,
    pub(super) next_cmd: Option<Cmd>,
    pub(super) silent_run: usize,
    carry: Option<Resampler>,
    handling: bool,
    drained: bool,
    pub(super) opening: Option<(usize, f64)>,
    logged: Option<(String, Instant)>,
    unplayable: bool,
}

impl Engine {
    pub(super) fn new(rx: Receiver<Cmd>, sh: Arc<Shared>, open_output: Open) -> Self {
        Self {
            rx,
            sh,
            open_output,
            queue: vec![],
            index: 0,
            cache: Cache::default(),
            dec: None,
            out: None,
            pending: vec![],
            written: 0,
            next_cmd: None,
            silent_run: 0,
            carry: None,
            handling: false,
            drained: false,
            opening: None,
            logged: None,
            unplayable: false,
        }
    }

    pub(super) fn run(mut self) {
        loop {
            match panic::catch_unwind(AssertUnwindSafe(|| self.step())) {
                Ok(true) => {}
                Ok(false) => return,
                Err(_) => self.crashed(),
            }
        }
    }

    pub(super) fn step(&mut self) -> bool {
        self.drop_lost_output();
        let busy = self.dec.is_some() || !self.pending.is_empty();
        let cmd = match self.next_cmd.take() {
            Some(c) => Some(c),
            None if busy => match self.rx.try_recv() {
                Ok(c) => Some(self.take(c)),
                Err(TryRecvError::Empty) => None,
                Err(TryRecvError::Disconnected) => return false,
            },
            None if self.out.is_some() => match self.rx.recv_timeout(GRACE) {
                Ok(c) => Some(self.take(c)),
                Err(RecvTimeoutError::Timeout) => {
                    let drained = self.sh.played.load(Relaxed) >= self.written;
                    if drained && self.drained {
                        self.out = None;
                    }
                    self.drained = drained;
                    return true;
                }
                Err(RecvTimeoutError::Disconnected) => return false,
            },
            None => match self.rx.recv() {
                Ok(c) => Some(self.take(c)),
                Err(_) => return false,
            },
        };
        self.drained = false;
        self.handling = cmd.is_some();
        match cmd {
            Some(Cmd::Queue { urls, index, at }) => {
                if let Some((heard, next)) = self.can_swap(&urls, index) {
                    self.opening = None;
                    self.swap(urls, index, heard, next);
                    if self.dec.is_none()
                        && let Some(i) = self.following()
                    {
                        self.sh.end.store(u64::MAX, Relaxed);
                        self.advance(i);
                    }
                } else {
                    let at = self.heard_at(&urls, index).unwrap_or(at);
                    self.restart(Some(urls), index, at);
                }
            }
            Some(Cmd::Play { urls, index, at }) => self.restart(urls, index, at),
            Some(Cmd::Device(id)) => self.set_device(id),
            Some(Cmd::Stop) => {
                self.reset();
                self.out = None;
                *self.sh.error.lock().unwrap() = None;
            }
            None if !self.pending.is_empty() => {
                if !self.push() {
                    self.wait();
                }
            }
            None => self.decode(),
        }
        if std::mem::take(&mut self.handling) {
            self.done_with_cmd();
        }
        true
    }

    fn done_with_cmd(&self) {
        let _ = self.sh.busy.try_update(SeqCst, SeqCst, |n| n.checked_sub(1));
    }

    pub(super) fn crashed(&mut self) {
        for m in [&self.sh.error, &self.sh.lost, &self.sh.device] {
            m.clear_poison();
        }
        self.sh.marks.clear_poison();
        self.dec = None;
        self.pending.clear();
        self.opening = None;
        self.cache = Cache::default();
        self.sh.end.store(self.sh.played.load(Relaxed), Relaxed);
        log("the player crashed on this file");
        *self.sh.error.lock().unwrap() = Some("could not play this file".into());
        if std::mem::take(&mut self.handling) {
            self.done_with_cmd();
        }
    }

    pub(super) fn drop_lost_output(&mut self) -> Option<String> {
        take_error(&self.sh, &mut self.logged, Instant::now());
        let e = self.sh.lost.lock().unwrap().take()?;
        self.dec = None;
        self.pending.clear();
        self.out = None;
        self.sh.end.store(self.sh.played.load(Relaxed), Relaxed);
        log(format!("audio output lost: {e}"));
        let e = format!("audio output: {e}");
        *self.sh.error.lock().unwrap() = Some(e.clone());
        Some(e)
    }

    pub(super) fn load(&mut self, urls: Option<Vec<String>>) {
        if let Some(u) = urls {
            self.queue = u;
        }
    }

    fn restart(&mut self, urls: Option<Vec<String>>, index: usize, at: f64) {
        self.load(urls);
        self.reset();
        let r = self.open(index, at);
        self.report(r);
    }

    fn set_device(&mut self, id: Option<String>) {
        let mut device = self.sh.device.lock().unwrap();
        if *device == id {
            drop(device);
            let heard = self.heard().filter(|_| self.sh.end.load(Relaxed) == u64::MAX);
            if self.dec.is_none()
                && let Some((index, at)) = heard.or(self.opening)
            {
                self.restart(None, index, at);
            }
            return;
        }
        *device = id;
        drop(device);
        let target = self.heard().or(self.opening);
        if self.out.is_some() || target.is_some() {
            self.reset();
            self.out = None;
            if let Some((index, at)) = target {
                self.restart(None, index, at);
            }
        }
    }

    fn take(&self, c: Cmd) -> Cmd {
        if !matches!(c, Cmd::Queue { .. }) {
            self.sh.cmds.fetch_sub(1, SeqCst);
        }
        c
    }

    fn wait(&mut self) {
        let ms = if self.sh.paused.load(Relaxed) { 100 } else { 10 };
        match self.rx.recv_timeout(Duration::from_millis(ms)) {
            Ok(c) => self.next_cmd = Some(self.take(c)),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => self.next_cmd = Some(Cmd::Stop),
        }
    }

    fn reset(&mut self) {
        self.dec = None;
        self.carry = None;
        self.opening = None;
        self.pending.clear();
        if self.out.is_some() {
            self.sh.flush.store(true, Release);
            for _ in 0..100 {
                if !self.sh.flush.load(Acquire) {
                    break;
                }
                thread::sleep(Duration::from_millis(2));
            }
            if self.sh.flush.swap(false, AcqRel) {
                self.out = None;
            }
        }
        self.written = 0;
        self.silent_run = 0;
        self.sh.played.store(0, Relaxed);
        self.sh.end.store(u64::MAX, Relaxed);
        self.sh.marks.lock().unwrap().clear();
    }

    fn report(&mut self, r: Result<(), String>) {
        if let Err(e) = r {
            if self.next_cmd.is_none() && self.sh.cmds.load(SeqCst) == 0 {
                self.opening = None;
                log(format!("playback stopped: {e}"));
                *self.sh.error.lock().unwrap() = Some(e);
            }
            self.sh.end.store(self.written, Relaxed);
        }
    }

    pub(super) fn open(&mut self, index: usize, at: f64) -> Result<(), String> {
        self.opening = Some((index, at));
        let url = self.queue.get(index).ok_or("track not in queue")?.clone();
        let dl = self.cache.fetch(&url);
        let mut dec = match open_decoder(Box::new(Reader::new(&dl, &self.sh)), at) {
            Err(_) if !dl.buf.lock().unwrap().done => {
                drop(Reader::new(&dl, &self.sh).wait_for(|_| false).map_err(|e| e.to_string())?);
                open_decoder(Box::new(Reader::new(&dl, &self.sh)), at)
            }
            r => r,
        }
        .map_err(|e| {
            if let Some(d) = dl.buf.lock().unwrap().error.clone() {
                return format!("download failed: {d}");
            }
            self.unplayable = true;
            e
        })?;
        dec.dl = Some(dl);
        let channels = dec.channels.max(2);
        let fresh = self.output(dec.rate, channels)?;
        let rate = self.out.as_ref().map_or(dec.rate, |o| o.rate);
        if rate != dec.rate {
            let carried = self.carry.take().filter(|r| r.fits(dec.rate, rate, channels));
            dec.resample = Some(carried.unwrap_or_else(|| Resampler::new(dec.rate, rate, channels)));
        }
        self.carry = None;
        let sh = self.sh.clone();
        let mut marks = sh.marks.lock().unwrap();
        if fresh {
            self.forget(&mut marks);
        }
        marks.push(Mark { index, frame: self.written, offset: at, rate, source: dec.rate });
        drop(marks);
        *self.sh.error.lock().unwrap() = None;
        self.index = index;
        self.dec = Some(dec);
        self.opening = None;
        Ok(())
    }

    pub(super) fn decode(&mut self) {
        let Some(d) = self.dec.as_ref() else { return };
        if d.dl.as_ref().is_none_or(|dl| dl.buf.lock().unwrap().done) {
            let want = self.ahead();
            let had = want.iter().zip(&d.prefetched).take_while(|(a, b)| a == b).count();
            if had < want.len() && (had == 0 || self.cache.roomy(&want[had - 1])) {
                self.cache.fetch(&want[had]);
                let d = self.dec.as_mut().unwrap();
                d.prefetched.truncate(had);
                d.prefetched.push(want[had].clone());
            }
        }
        let Some(d) = self.dec.as_mut() else { return };
        if next_samples(d, &mut self.pending) {
            return;
        }
        let failed = d.dl.as_ref().and_then(|dl| dl.buf.lock().unwrap().error.clone()).map(|e| format!("download failed: {e}"));
        if let (None, Some(e)) = (&failed, d.failed.take().filter(|e| !e.ends_with("interrupted"))) {
            let url = self.queue.get(self.index).map_or("", |u| u.split('?').next().unwrap_or_default());
            log(format!("could not decode the rest of /{}: {e}", url.splitn(4, '/').nth(3).unwrap_or(url)));
        }
        self.carry = self.dec.take().and_then(|d| d.resample);
        let silent = self.sh.marks.lock().unwrap().last().is_some_and(|m| m.frame == self.written);
        self.silent_run = if silent { self.silent_run + 1 } else { 0 };
        let looping = self.silent_run >= self.queue.len();
        if self.sh.cmds.load(SeqCst) > 0 {
        } else if let Some(e) = failed {
            self.report(Err(e));
        } else if let (false, Some(i)) = (looping, self.following()) {
            self.advance(i);
        } else {
            let tail = self.carry.take().map_or(0, |mut r| r.flush(&mut self.pending));
            self.sh.end.store(self.written + tail, Relaxed);
        }
    }

    fn advance(&mut self, mut i: usize) {
        loop {
            self.unplayable = false;
            let r = self.open(i, 0.0);
            if self.next_cmd.is_none()
                && let Ok(c) = self.rx.try_recv()
            {
                self.next_cmd = Some(self.take(c));
            }
            let skip = self.unplayable && self.next_cmd.is_none() && self.sh.cmds.load(SeqCst) == 0;
            let (Err(e), true) = (&r, skip) else { return self.report(r) };
            log(format!("skipping a track that cannot be played: {e}"));
            self.silent_run += 1;
            self.index = i;
            match self.following().filter(|&n| n != i && self.silent_run < self.queue.len()) {
                Some(n) => i = n,
                None => return self.report(r),
            }
        }
    }

    fn push(&mut self) -> bool {
        let Some(o) = self.out.as_mut() else {
            self.pending.clear();
            return true;
        };
        self.written += o.push(&mut self.pending);
        self.pending.is_empty()
    }

    pub(super) fn output(&mut self, rate: u32, channels: usize) -> Result<bool, String> {
        if self.out.as_ref().is_some_and(|o| (o.want == rate || o.rate == rate) && o.channels == channels) {
            return Ok(false);
        }
        let mut drained: Option<Instant> = None;
        while self.out.is_some() && self.written > 0 && drained.is_none_or(|t| t.elapsed() < GRACE) {
            if let Some(e) = self.drop_lost_output() {
                return Err(e);
            }
            if self.next_cmd.is_some() {
                return Err("interrupted".into());
            }
            if self.sh.played.load(Relaxed) >= self.written {
                drained.get_or_insert_with(Instant::now);
            }
            self.wait();
        }
        self.out = None;
        let opened = (self.open_output)(&self.sh, rate, channels);
        if opened.is_err() {
            let sh = self.sh.clone();
            self.forget(&mut sh.marks.lock().unwrap());
        }
        self.out = Some(opened?);
        Ok(true)
    }

    fn forget(&mut self, marks: &mut Vec<Mark>) {
        marks.clear();
        self.written = 0;
        self.sh.played.store(0, Relaxed);
        self.sh.end.store(u64::MAX, Relaxed);
    }
}
