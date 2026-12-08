use std::io::{self, Read, Seek, SeekFrom};
use std::panic::{self, AssertUnwindSafe};
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU32, AtomicU64, AtomicUsize, Ordering::*};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender, TryRecvError};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::thread;
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use symphonia::core::codecs::audio::{AudioDecoder, AudioDecoderOptions};
use symphonia::core::errors::Error;
use symphonia::core::formats::probe::Hint;
use symphonia::core::formats::{FormatOptions, FormatReader, SeekMode, SeekTo, TrackType};
use symphonia::core::io::{MediaSource, MediaSourceStream};
use symphonia::core::meta::MetadataOptions;
use symphonia::core::units::Time;

pub fn follow_file_rate() {
    #[cfg(target_os = "linux")]
    for (key, props) in [("PIPEWIRE_PROPS", "{ node.force-rate = 0 }"), ("PULSE_PROP", "node.force-rate=0")] {
        if std::env::var_os(key).is_none() {
            unsafe { std::env::set_var(key, props) }
        }
    }
}

pub enum Cmd {
    Play { urls: Option<Vec<String>>, index: usize, at: f64 },
    Queue { urls: Vec<String>, index: usize, at: f64 },
    Stop,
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

struct Mark {
    index: usize,
    frame: u64,
    offset: f64,
    rate: u32,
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
    cmds: AtomicUsize,
    repeat: AtomicU8,
    busy: AtomicUsize,
}

pub struct Player {
    tx: Sender<Cmd>,
    sh: Arc<Shared>,
}

impl Player {
    pub fn new() -> Self {
        let sh = Arc::new(Shared {
            volume: AtomicU32::new(1f32.to_bits()),
            end: AtomicU64::new(u64::MAX),
            ..Default::default()
        });
        let (tx, rx) = mpsc::channel();
        let engine_sh = sh.clone();
        thread::spawn(move || Engine::new(rx, engine_sh).run());
        Player { tx, sh }
    }

    pub fn send(&self, cmd: Cmd) {
        self.sh.busy.fetch_add(1, SeqCst);
        if !matches!(cmd, Cmd::Queue { .. }) {
            self.sh.cmds.fetch_add(1, SeqCst);
        }
        let _ = self.tx.send(cmd);
    }

    pub fn set_repeat(&self, mode: u8) {
        self.sh.repeat.store(mode, Relaxed)
    }

    pub fn set_paused(&self, paused: bool) {
        self.sh.paused.store(paused, Relaxed)
    }

    pub fn set_volume(&self, volume: f32) {
        self.sh.volume.store(volume.clamp(0.0, 1.0).to_bits(), Relaxed)
    }

    pub fn status(&self) -> Status {
        let played = self.sh.played.load(Relaxed);
        let marks = self.sh.marks.lock().unwrap();
        let mark = marks
            .iter()
            .rev()
            .find(|m| m.frame <= played)
            .filter(|_| played < self.sh.end.load(Relaxed));
        let busy = self.sh.busy.load(SeqCst) > 0;
        Status {
            busy,
            ended: !busy && !marks.is_empty() && played >= self.sh.end.load(Relaxed),
            index: mark.map(|m| m.index),
            position: mark.map_or(0.0, |m| m.offset + (played - m.frame) as f64 / m.rate as f64),
            rate: mark.map_or(0, |m| m.rate),
            paused: self.sh.paused.load(Relaxed),
            error: self.sh.error.lock().unwrap().clone(),
        }
    }
}

struct Dec {
    format: Box<dyn FormatReader>,
    decoder: Box<dyn AudioDecoder>,
    track: u32,
    rate: u32,
    channels: usize,
    dl: Option<Arc<Dl>>,
    prefetched: Option<String>,
    skip: u64,
}

struct Out {
    _stream: cpal::Stream,
    prod: rtrb::Producer<f32>,
    rate: u32,
    channels: usize,
}

struct Engine {
    rx: Receiver<Cmd>,
    sh: Arc<Shared>,
    queue: Vec<String>,
    index: usize,
    cache: Vec<(String, Arc<Dl>)>,
    dec: Option<Dec>,
    out: Option<Out>,
    pending: Vec<f32>,
    written: u64,
    next_cmd: Option<Cmd>,
    silent_run: usize,
    handling: bool,
}

const CACHE_BYTES: usize = 512 << 20;

impl Engine {
    fn new(rx: Receiver<Cmd>, sh: Arc<Shared>) -> Self {
        Engine {
            rx,
            sh,
            queue: vec![],
            index: 0,
            cache: vec![],
            dec: None,
            out: None,
            pending: vec![],
            written: 0,
            next_cmd: None,
            silent_run: 0,
            handling: false,
        }
    }

    fn run(mut self) {
        loop {
            match panic::catch_unwind(AssertUnwindSafe(|| self.step())) {
                Ok(true) => {}
                Ok(false) => return,
                Err(_) => self.crashed(),
            }
        }
    }

    fn step(&mut self) -> bool {
        self.drop_lost_output();
        let busy = self.dec.is_some() || !self.pending.is_empty();
        let cmd = match self.next_cmd.take() {
            Some(c) => Some(c),
            None if busy => match self.rx.try_recv() {
                Ok(c) => Some(self.take(c)),
                Err(TryRecvError::Empty) => None,
                Err(TryRecvError::Disconnected) => return false,
            },
            None => match self.rx.recv() {
                Ok(c) => Some(self.take(c)),
                Err(_) => return false,
            },
        };
        self.handling = cmd.is_some();
        match cmd {
            Some(Cmd::Queue { urls, index, at }) => match self.can_swap(&urls, index) {
                Some((heard, next)) => {
                    let mut marks = self.sh.marks.lock().unwrap();
                    marks[heard].index = index;
                    if let Some(m) = marks.get_mut(heard + 1) {
                        m.index = next;
                    }
                    drop(marks);
                    self.queue = urls;
                    self.index = next;
                }
                None => {
                    let at = self.heard_at(&urls, index).unwrap_or(at);
                    self.restart(Some(urls), index, at)
                }
            },
            Some(Cmd::Play { urls, index, at }) => self.restart(urls, index, at),
            Some(Cmd::Stop) => {
                self.reset();
                *self.sh.error.lock().unwrap() = None;
            }
            None if !self.pending.is_empty() => {
                if !self.push() {
                    self.wait(Duration::from_millis(10));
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

    fn crashed(&mut self) {
        for m in [&self.sh.error, &self.sh.lost] {
            m.clear_poison();
        }
        self.sh.marks.clear_poison();
        self.dec = None;
        self.pending.clear();
        self.next_cmd = None;
        self.cache.clear();
        self.sh.end.store(self.sh.played.load(Relaxed), Relaxed);
        *self.sh.error.lock().unwrap() = Some("could not play this file".into());
        if std::mem::take(&mut self.handling) {
            self.done_with_cmd();
        }
    }

    fn drop_lost_output(&mut self) -> bool {
        let Some(e) = self.sh.lost.lock().unwrap().take() else { return false };
        self.dec = None;
        self.pending.clear();
        self.out = None;
        self.sh.end.store(self.sh.played.load(Relaxed), Relaxed);
        *self.sh.error.lock().unwrap() = Some(format!("audio output: {e}"));
        true
    }

    fn load(&mut self, urls: Option<Vec<String>>) {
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

    fn take(&self, c: Cmd) -> Cmd {
        if !matches!(c, Cmd::Queue { .. }) {
            self.sh.cmds.fetch_sub(1, SeqCst);
        }
        c
    }

    fn can_swap(&self, urls: &[String], index: usize) -> Option<(usize, usize)> {
        let played = self.sh.played.load(Relaxed);
        let marks = self.sh.marks.lock().unwrap();
        let heard = marks.iter().rposition(|m| m.frame <= played)?;
        let url = urls.get(index)?;
        if self.dec.is_none() || self.queue.get(marks[heard].index) != Some(url) {
            return None;
        }
        match marks.len() - heard {
            1 => Some((heard, index)),
            2 => {
                let next = self.after(index, urls.len())?;
                (urls.get(next) == self.queue.get(self.index)).then_some((heard, next))
            }
            _ => None,
        }
    }

    fn heard_at(&self, urls: &[String], index: usize) -> Option<f64> {
        let played = self.sh.played.load(Relaxed);
        let marks = self.sh.marks.lock().unwrap();
        let m = marks.iter().rev().find(|m| m.frame <= played)?;
        (played < self.sh.end.load(Relaxed) && urls.get(index).is_some() && self.queue.get(m.index) == urls.get(index))
            .then(|| m.offset + (played - m.frame) as f64 / m.rate as f64)
    }

    fn following(&self) -> Option<usize> {
        self.after(self.index, self.queue.len())
    }

    fn after(&self, i: usize, len: usize) -> Option<usize> {
        match self.sh.repeat.load(Relaxed) {
            _ if len == 0 => None,
            2 => Some(i),
            1 => Some((i + 1) % len),
            _ => Some(i + 1).filter(|&n| n < len),
        }
    }

    fn wait(&mut self, d: Duration) {
        match self.rx.recv_timeout(d) {
            Ok(c) => self.next_cmd = Some(self.take(c)),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => self.next_cmd = Some(Cmd::Stop),
        }
    }

    fn reset(&mut self) {
        self.dec = None;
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
                *self.sh.error.lock().unwrap() = Some(e);
            }
            self.sh.end.store(self.written, Relaxed);
        }
    }

    fn open(&mut self, index: usize, at: f64) -> Result<(), String> {
        let url = self.queue.get(index).ok_or("track not in queue")?.clone();
        let dl = self.fetch(&url);
        let reader = || Box::new(Reader { dl: dl.clone(), pos: 0, sh: self.sh.clone() });
        let mut dec = match open_decoder(reader(), at) {
            Err(_) if !dl.buf.lock().unwrap().done => {
                drop(reader().wait_for(|_| false).map_err(|e| e.to_string())?);
                open_decoder(reader(), at)
            }
            r => r,
        }
        .map_err(|e| dl.buf.lock().unwrap().error.clone().map_or(e, |d| format!("download failed: {d}")))?;
        dec.dl = Some(dl);
        self.output(dec.rate, dec.channels.max(2))?;
        self.sh.marks.lock().unwrap().push(Mark { index, frame: self.written, offset: at, rate: dec.rate });
        *self.sh.error.lock().unwrap() = None;
        self.index = index;
        self.dec = Some(dec);
        Ok(())
    }

    fn decode(&mut self) {
        let Some(d) = self.dec.as_ref() else { return };
        if d.dl.as_ref().is_none_or(|dl| dl.buf.lock().unwrap().done) {
            let next = self.following().and_then(|i| self.queue.get(i)).cloned();
            if next.is_some() && next != d.prefetched {
                self.fetch(next.as_deref().unwrap());
                self.dec.as_mut().unwrap().prefetched = next;
            }
        }
        let Some(d) = self.dec.as_mut() else { return };
        if next_samples(d, &mut self.pending) {
            return;
        }
        let failed = d.dl.as_ref().and_then(|dl| dl.buf.lock().unwrap().error.clone());
        self.dec = None;
        let silent = self.sh.marks.lock().unwrap().last().is_some_and(|m| m.frame == self.written);
        self.silent_run = if silent { self.silent_run + 1 } else { 0 };
        let looping = self.silent_run >= self.queue.len();
        if self.sh.cmds.load(SeqCst) > 0 {
        } else if let Some(e) = failed {
            self.report(Err(format!("download failed: {e}")));
        } else if let (false, Some(i)) = (looping, self.following()) {
            let r = self.open(i, 0.0);
            self.report(r);
        } else {
            self.sh.end.store(self.written, Relaxed);
        }
    }

    fn push(&mut self) -> bool {
        let Some(o) = self.out.as_mut() else {
            self.pending.clear();
            return true;
        };
        let n = o.prod.slots().min(self.pending.len());
        let n = n - n % o.channels;
        if let Ok(mut chunk) = o.prod.write_chunk(n) {
            let (a, b) = chunk.as_mut_slices();
            let (x, y) = self.pending[..n].split_at(a.len());
            a.copy_from_slice(x);
            b.copy_from_slice(y);
            chunk.commit_all();
        }
        self.pending.drain(..n);
        self.written += (n / o.channels) as u64;
        self.pending.is_empty()
    }

    fn output(&mut self, rate: u32, channels: usize) -> Result<(), String> {
        if self.out.as_ref().is_some_and(|o| o.rate == rate && o.channels == channels) {
            return Ok(());
        }
        while self.out.is_some() && self.sh.played.load(Relaxed) < self.written {
            if self.drop_lost_output() {
                break;
            }
            if self.next_cmd.is_some() {
                return Err("interrupted".into());
            }
            self.wait(Duration::from_millis(10));
        }
        self.out = None;
        self.written = 0;
        self.sh.played.store(0, Relaxed);
        self.sh.marks.lock().unwrap().clear();

        let device = cpal::default_host().default_output_device().ok_or("no audio output device")?;
        let config = cpal::StreamConfig {
            channels: channels as cpal::ChannelCount,
            sample_rate: rate,
            buffer_size: cpal::BufferSize::Default,
        };
        let (prod, mut cons) = rtrb::RingBuffer::new(rate as usize * channels);
        let (sh, lost) = (self.sh.clone(), self.sh.clone());
        let stream = device
            .build_output_stream(
                config,
                move |out: &mut [f32], _: &cpal::OutputCallbackInfo| fill(&sh, &mut cons, channels, out),
                move |e| match e.kind() {
                    cpal::ErrorKind::DeviceNotAvailable => *lost.lost.lock().unwrap() = Some(e.to_string()),
                    _ => eprintln!("audio output: {e}"),
                },
                None,
            )
            .map_err(|e| format!("cannot open the output at {rate} Hz, {channels} ch: {e}"))?;
        stream.play().map_err(|e| e.to_string())?;
        self.out = Some(Out { _stream: stream, prod, rate, channels });
        Ok(())
    }

    fn fetch(&mut self, url: &str) -> Arc<Dl> {
        self.cache.retain(|(_, d)| d.buf.lock().unwrap().error.is_none());
        let entry = match self.cache.iter().position(|(u, _)| u == url) {
            Some(i) => self.cache.remove(i),
            None => (url.to_string(), download(url)),
        };
        let dl = entry.1.clone();
        self.cache.push(entry);
        self.trim_cache(CACHE_BYTES);
        dl
    }

    fn trim_cache(&mut self, budget: usize) {
        let size = |c: &[(String, Arc<Dl>)]| c.iter().map(|(_, d)| d.buf.lock().unwrap().bytes.len()).sum::<usize>();
        while self.cache.len() > 3 || (self.cache.len() > 1 && size(&self.cache) > budget) {
            self.cache.remove(0);
        }
    }
}

fn fill(sh: &Shared, cons: &mut rtrb::Consumer<f32>, channels: usize, out: &mut [f32]) {
    if sh.flush.load(Acquire) {
        if let Ok(chunk) = cons.read_chunk(cons.slots()) {
            chunk.commit_all();
        }
        sh.flush.store(false, Release);
    }
    let n = if sh.paused.load(Relaxed) { 0 } else { out.len().min(cons.slots()) };
    if let Ok(chunk) = cons.read_chunk(n) {
        let (a, b) = chunk.as_slices();
        out[..a.len()].copy_from_slice(a);
        out[a.len()..n].copy_from_slice(b);
        chunk.commit_all();
    }
    out[n..].fill(0.0);
    let volume = f32::from_bits(sh.volume.load(Relaxed));
    if volume != 1.0 {
        out[..n].iter_mut().for_each(|s| *s *= volume);
    }
    sh.played.fetch_add((n / channels) as u64, Relaxed);
}

#[derive(Default)]
struct Dl {
    buf: Mutex<Buf>,
    grew: Condvar,
}

#[derive(Default)]
struct Buf {
    bytes: Vec<u8>,
    len: Option<u64>,
    done: bool,
    error: Option<String>,
}

fn download(url: &str) -> Arc<Dl> {
    let dl = Arc::new(Dl::default());
    let (d, url) = (dl.clone(), url.to_string());
    thread::spawn(move || {
        let r = (|| -> Result<(), String> {
            let mut resp = crate::plex::BLOCKING.get(&url).send().and_then(|r| r.error_for_status()).map_err(|e| e.without_url().to_string())?;
            if let Some(len) = resp.content_length() {
                let mut b = d.buf.lock().unwrap();
                b.len = Some(len);
                b.bytes.reserve_exact(len.min(1 << 30) as usize);
            }
            let mut chunk = vec![0; 64 * 1024];
            loop {
                if Arc::strong_count(&d) == 1 {
                    return Ok(());
                }
                let n = resp.read(&mut chunk).map_err(|e| e.to_string())?;
                if n == 0 {
                    let b = d.buf.lock().unwrap();
                    return match b.len {
                        Some(len) if len != b.bytes.len() as u64 => Err("the connection closed early".into()),
                        _ => Ok(()),
                    };
                }
                d.buf.lock().unwrap().bytes.extend_from_slice(&chunk[..n]);
                d.grew.notify_all();
            }
        })();
        let mut b = d.buf.lock().unwrap();
        b.done = true;
        b.error = r.err();
        d.grew.notify_all();
    });
    dl
}

struct Reader {
    dl: Arc<Dl>,
    pos: u64,
    sh: Arc<Shared>,
}

impl Reader {
    fn wait_for(&self, ready: impl Fn(&Buf) -> bool) -> io::Result<MutexGuard<'_, Buf>> {
        let mut b = self.dl.buf.lock().unwrap();
        while !ready(&b) && !b.done {
            if self.sh.cmds.load(SeqCst) > 0 {
                return Err(io::Error::other("interrupted"));
            }
            b = self.dl.grew.wait_timeout(b, Duration::from_millis(20)).unwrap().0;
        }
        Ok(b)
    }
}

impl Read for Reader {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        let pos = self.pos as usize;
        let b = self.wait_for(|b| b.bytes.len() > pos)?;
        if pos >= b.bytes.len() {
            return match &b.error {
                Some(e) => Err(io::Error::other(e.clone())),
                None => Ok(0),
            };
        }
        let n = out.len().min(b.bytes.len() - pos);
        out[..n].copy_from_slice(&b.bytes[pos..pos + n]);
        drop(b);
        self.pos += n as u64;
        Ok(n)
    }
}

impl Seek for Reader {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        let (base, delta) = match to {
            SeekFrom::Start(p) => (p, 0),
            SeekFrom::Current(d) => (self.pos, d),
            SeekFrom::End(d) => (self.wait_for(|_| false)?.bytes.len() as u64, d),
        };
        self.pos = base.checked_add_signed(delta).ok_or_else(|| io::Error::other("seek before the start"))?;
        Ok(self.pos)
    }
}

impl MediaSource for Reader {
    fn is_seekable(&self) -> bool {
        self.dl.buf.lock().unwrap().done
    }

    fn byte_len(&self) -> Option<u64> {
        let b = self.dl.buf.lock().unwrap();
        b.done.then_some(b.bytes.len() as u64)
    }
}

fn open_decoder(src: Box<dyn MediaSource>, at: f64) -> Result<Dec, String> {
    let mss = MediaSourceStream::new(src, Default::default());
    let mut format = symphonia::default::get_probe()
        .probe(&Hint::new(), mss, FormatOptions::default(), MetadataOptions::default())
        .map_err(|e| e.to_string())?;
    let track = format.default_track(TrackType::Audio).ok_or("no audio track")?;
    let time_base = track.time_base;
    let params = track.codec_params.as_ref().and_then(|p| p.audio()).ok_or("no audio track")?.clone();
    let track = track.id;
    let rate = params.sample_rate.ok_or("unknown sample rate")?;
    let channels = params.channels.as_ref().map_or(2, |c| c.count());
    let decoder = symphonia::default::get_codecs()
        .make_audio_decoder(&params, &AudioDecoderOptions::default())
        .map_err(|e| e.to_string())?;
    let mut skip = 0;
    if at > 0.0 {
        let time = Time::try_from_secs_f64(at).ok_or("bad seek position")?;
        let to = format
            .seek(SeekMode::Accurate, SeekTo::Time { time, track_id: Some(track) })
            .map_err(|e| e.to_string())?;
        let ahead = to.required_ts.get().saturating_sub(to.actual_ts.get()).max(0) as u128;
        skip = time_base.map_or(ahead, |tb| ahead * tb.numer.get() as u128 * rate as u128 / tb.denom.get() as u128) as u64;
    }
    Ok(Dec { format, decoder, track, rate, channels, dl: None, prefetched: None, skip })
}

fn next_samples(d: &mut Dec, out: &mut Vec<f32>) -> bool {
    loop {
        let packet = match d.format.next_packet() {
            Ok(Some(p)) => p,
            _ => return false,
        };
        if packet.track_id != d.track {
            continue;
        }
        match d.decoder.decode(&packet) {
            Ok(buf) if buf.num_planes() != d.channels => return false,
            Ok(buf) => {
                buf.copy_to_vec_interleaved(out);
                let early = (d.skip as usize).min(out.len() / d.channels);
                out.drain(..early * d.channels);
                d.skip -= early as u64;
                if d.channels == 1 {
                    *out = out.iter().flat_map(|&s| [s, s]).collect();
                }
                return true;
            }
            Err(Error::DecodeError(_)) => continue,
            Err(_) => return false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_24bit_bit_exact() {
        let (samples, data) = pcm24(9600);
        let mut d = open_decoder(Box::new(std::io::Cursor::new(wav(96_000, 24, 2, &data))), 0.0).unwrap();
        assert_eq!((d.rate, d.channels), (96_000, 2));
        assert_eq!(decode_all(&mut d), samples);
    }

    fn pcm24(n: i32) -> (Vec<i32>, Vec<u8>) {
        let samples: Vec<i32> = (0..n).map(|i| (i.wrapping_mul(7919) & 0xFF_FFFF) - (1 << 23)).collect();
        let data = samples.iter().flat_map(|s| s.to_le_bytes()[..3].to_vec()).collect();
        (samples, data)
    }

    fn decode_all(d: &mut Dec) -> Vec<i32> {
        let (mut got, mut buf) = (vec![], vec![]);
        while next_samples(d, &mut buf) {
            got.extend_from_slice(&buf);
        }
        got.iter().map(|s| (s * 8_388_608.0) as i32).collect()
    }

    fn wav(rate: u32, bits: u16, channels: u16, data: &[u8]) -> Vec<u8> {
        let align = channels * bits / 8;
        let mut w = Vec::new();
        for part in [&b"RIFF"[..], &(36 + data.len() as u32).to_le_bytes(), b"WAVEfmt ", &16u32.to_le_bytes(),
            &1u16.to_le_bytes(), &channels.to_le_bytes(), &rate.to_le_bytes(), &(rate * align as u32).to_le_bytes(),
            &align.to_le_bytes(), &bits.to_le_bytes(), b"data", &(data.len() as u32).to_le_bytes(), data] {
            w.extend_from_slice(part);
        }
        w
    }

    fn serve(len: usize, parts: Vec<(Duration, Vec<u8>)>) -> String {
        use std::io::Write;
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/f.wav", server.local_addr().unwrap());
        thread::spawn(move || {
            let (mut s, _) = server.accept().unwrap();
            let _ = s.read(&mut [0; 4096]);
            let _ = s.write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {len}\r\nConnection: close\r\n\r\n").as_bytes());
            for (pause, bytes) in parts {
                thread::sleep(pause);
                let _ = s.write_all(&bytes);
            }
        });
        url
    }

    fn reader(dl: &Arc<Dl>, sh: &Arc<Shared>) -> Box<Reader> {
        Box::new(Reader { dl: dl.clone(), pos: 0, sh: sh.clone() })
    }

    #[test]
    fn streams_before_download_ends() {
        let (samples, data) = pcm24(96_000 * 2);
        let file = wav(96_000, 24, 2, &data);
        let half = file.len() / 2;
        let url = serve(file.len(), vec![(Duration::ZERO, file[..half].to_vec()), (Duration::from_millis(1500), file[half..].to_vec())]);
        let (sh, dl) = (Arc::new(Shared::default()), download(&url));
        while dl.buf.lock().unwrap().bytes.len() < half {
            thread::sleep(Duration::from_millis(5));
        }

        let t = std::time::Instant::now();
        let mut d = open_decoder(reader(&dl, &sh), 0.0).unwrap();
        open_decoder(reader(&dl, &sh), 0.25).unwrap();
        assert!(t.elapsed() < Duration::from_millis(500), "waited for the download: {:?}", t.elapsed());
        assert!(!dl.buf.lock().unwrap().done);

        assert_eq!(decode_all(&mut d), samples);
    }

    #[test]
    fn command_interrupts_a_stalled_read() {
        let (sh, dl) = (Arc::new(Shared::default()), Arc::new(Dl::default()));
        let s = sh.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(50));
            s.cmds.store(1, SeqCst);
        });
        let t = std::time::Instant::now();
        assert!(reader(&dl, &sh).read(&mut [0; 16]).is_err());
        assert!(t.elapsed() < Duration::from_millis(200), "{:?}", t.elapsed());
    }

    #[test]
    fn failed_download_is_an_error() {
        let file = wav(44_100, 16, 2, &[0; 44_100 * 4]);
        let url = serve(file.len(), vec![(Duration::ZERO, file[..file.len() / 2].to_vec())]);
        let (sh, dl) = (Arc::new(Shared::default()), download(&url));
        let mut d = open_decoder(reader(&dl, &sh), 0.0).unwrap();
        while next_samples(&mut d, &mut vec![]) {}
        let b = dl.buf.lock().unwrap();
        assert!(b.done && b.error.is_some(), "{:?}", b.error);
    }

    fn engine(urls: &[&str], index: usize) -> Engine {
        let mut e = Engine::new(mpsc::channel().1, Arc::new(Shared::default()));
        e.queue = urls.iter().map(|u| u.to_string()).collect();
        e.index = index;
        e
    }

    #[test]
    fn status_reports_busy_and_ended() {
        let p = Player::new();
        p.send(Cmd::Stop);
        let t = std::time::Instant::now();
        while p.status().busy && t.elapsed() < Duration::from_secs(2) {
            thread::sleep(Duration::from_millis(5));
        }
        assert!(!p.status().busy, "a handled command leaves the engine idle");
        assert!(!p.status().ended, "nothing was played");
        p.sh.marks.lock().unwrap().push(Mark { index: 0, frame: 0, offset: 0.0, rate: 44_100 });
        p.sh.end.store(0, Relaxed);
        assert!(p.status().ended);
        p.sh.busy.store(1, SeqCst);
        let s = p.status();
        assert!(s.busy && !s.ended, "a waiting command: the old end says nothing about it");
    }

    #[test]
    fn a_play_without_urls_keeps_the_queue() {
        let mut e = engine(&["a", "b"], 0);
        e.load(None);
        assert_eq!(e.queue, ["a", "b"]);
        e.load(Some(vec!["c".into()]));
        assert_eq!(e.queue, ["c"]);
    }

    #[test]
    fn following_by_repeat_mode() {
        let mut e = engine(&["a", "b", "c"], 2);
        let modes = |e: &Engine| (0..3).map(|m| { e.sh.repeat.store(m, Relaxed); e.following() }).collect::<Vec<_>>();
        assert_eq!(modes(&e), [None, Some(0), Some(2)]);
        e.index = 1;
        assert_eq!(modes(&e), [Some(2), Some(2), Some(1)]);
    }

    #[test]
    fn queue_swaps_only_inside_the_heard_track() {
        let mut e = engine(&["a", "b", "c"], 1);
        let urls = |v: &[&str]| v.iter().map(|u| u.to_string()).collect::<Vec<_>>();
        assert_eq!(e.can_swap(&urls(&["c", "b", "a"]), 1), None, "no decoder: restart");
        e.dec = Some(open_decoder(Box::new(std::io::Cursor::new(wav(44_100, 16, 2, &[0; 400]))), 0.0).unwrap());
        e.sh.marks.lock().unwrap().push(Mark { index: 1, frame: 0, offset: 0.0, rate: 44_100 });
        assert_eq!(e.can_swap(&urls(&["c", "b", "a"]), 1), Some((0, 1)));
        assert_eq!(e.can_swap(&urls(&["b", "c", "a"]), 0), Some((0, 0)));
        assert_eq!(e.can_swap(&urls(&["a", "c", "b"]), 1), None, "another track at index");
        assert_eq!(e.can_swap(&urls(&["b"]), 5), None, "index out of range");
        e.sh.marks.lock().unwrap()[0].frame = 10;
        assert_eq!(e.can_swap(&urls(&["c", "b", "a"]), 1), None);
    }

    #[test]
    fn a_queue_edit_while_the_next_track_is_buffered_keeps_playing() {
        let mut e = engine(&["a", "b", "c"], 1);
        let urls = |v: &[&str]| v.iter().map(|u| u.to_string()).collect::<Vec<_>>();
        e.dec = Some(open_decoder(Box::new(std::io::Cursor::new(wav(100, 16, 2, &[0; 400]))), 0.0).unwrap());
        e.sh.marks.lock().unwrap().extend([Mark { index: 0, frame: 0, offset: 10.0, rate: 100 }, Mark { index: 1, frame: 100, offset: 0.0, rate: 100 }]);
        e.sh.played.store(50, Relaxed);
        e.sh.end.store(u64::MAX, Relaxed);
        assert_eq!(e.can_swap(&urls(&["a", "b", "x"]), 0), Some((0, 1)), "next track unchanged: swap");
        assert_eq!(e.can_swap(&urls(&["z", "a", "b"]), 1), Some((0, 2)));
        assert_eq!(e.can_swap(&urls(&["a", "x", "b"]), 0), None, "next track changed: restart");
        assert_eq!(e.heard_at(&urls(&["a", "x", "b"]), 0), Some(10.5), "restart where the device is, not where the page last looked");
        assert_eq!(e.heard_at(&urls(&["x"]), 0), None);
    }

    struct Boom(std::io::Cursor<Vec<u8>>, Arc<AtomicBool>);
    impl Read for Boom {
        fn read(&mut self, b: &mut [u8]) -> io::Result<usize> {
            assert!(!self.1.load(SeqCst), "decoder blew up");
            self.0.read(b)
        }
    }
    impl Seek for Boom {
        fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
            self.0.seek(to)
        }
    }
    impl MediaSource for Boom {
        fn is_seekable(&self) -> bool {
            true
        }
        fn byte_len(&self) -> Option<u64> {
            Some(self.0.get_ref().len() as u64)
        }
    }

    #[test]
    fn a_crash_while_decoding_is_reported_and_the_engine_lives_on() {
        let (tx, rx) = mpsc::channel();
        let sh = Arc::new(Shared::default());
        let mut e = Engine::new(rx, sh.clone());
        e.queue = vec!["a".into()];
        let (_, data) = pcm24(480_000);
        let armed = Arc::new(AtomicBool::new(false));
        e.dec = Some(open_decoder(Box::new(Boom(std::io::Cursor::new(wav(48_000, 24, 2, &data)), armed.clone())), 0.0).unwrap());
        armed.store(true, SeqCst);
        sh.marks.lock().unwrap().push(Mark { index: 0, frame: 0, offset: 0.0, rate: 48_000 });
        let engine = thread::spawn(move || e.run());
        let t = std::time::Instant::now();
        while sh.error.lock().unwrap().is_none() && t.elapsed() < Duration::from_secs(5) {
            thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(sh.error.lock().unwrap().as_deref(), Some("could not play this file"));
        sh.busy.store(1, SeqCst);
        tx.send(Cmd::Stop).unwrap();
        while sh.busy.load(SeqCst) > 0 && t.elapsed() < Duration::from_secs(5) {
            thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(*sh.error.lock().unwrap(), None, "still takes commands");
        drop(tx);
        engine.join().unwrap();
    }

    #[test]
    fn the_download_cache_keeps_to_its_byte_budget() {
        let mut e = engine(&[], 0);
        let dl = |n: usize| {
            let d = Arc::new(Dl::default());
            d.buf.lock().unwrap().bytes = vec![0; n];
            d
        };
        e.cache = vec![("a".into(), dl(40)), ("b".into(), dl(40)), ("c".into(), dl(40))];
        e.trim_cache(100);
        assert_eq!(e.cache.iter().map(|(u, _)| u.as_str()).collect::<Vec<_>>(), ["b", "c"]);
        e.cache.push(("d".into(), dl(500)));
        e.trim_cache(100);
        assert_eq!(e.cache.len(), 1, "the newest stays even when it alone is over budget");
    }

    #[test]
    fn a_packet_with_other_channels_than_the_header_ends_the_track() {
        let mut d = open_decoder(Box::new(std::io::Cursor::new(wav(44_100, 16, 1, &[0; 4000]))), 0.0).unwrap();
        d.channels = 2;
        assert!(!next_samples(&mut d, &mut vec![]));
    }

    #[test]
    fn silent_track_does_not_loop() {
        let mut e = engine(&["a"], 0);
        e.sh.repeat.store(2, Relaxed);
        e.sh.end.store(u64::MAX, Relaxed);
        let mut d = open_decoder(Box::new(std::io::Cursor::new(wav(44_100, 16, 2, &[]))), 0.0).unwrap();
        d.prefetched = Some("a".into());
        e.dec = Some(d);
        e.sh.marks.lock().unwrap().push(Mark { index: 0, frame: 0, offset: 0.0, rate: 44_100 });
        e.decode();
        assert!(e.dec.is_none());
        assert_eq!(e.sh.end.load(Relaxed), 0, "queue should have ended");
        assert_eq!(*e.sh.error.lock().unwrap(), None);
    }

    #[test]
    fn stop_clears_the_last_error() {
        let p = Player::new();
        *p.sh.error.lock().unwrap() = Some("download failed".into());
        p.send(Cmd::Stop);
        let t = std::time::Instant::now();
        while p.status().busy && t.elapsed() < Duration::from_secs(2) {
            thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(p.status().error, None);
    }

    #[test]
    fn a_refused_download_reports_the_server_answer() {
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/f.flac?X-Plex-Token=secret", server.local_addr().unwrap());
        thread::spawn(move || {
            use std::io::Write;
            let (mut s, _) = server.accept().unwrap();
            let _ = s.read(&mut [0; 4096]);
            let _ = s.write_all(b"HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        });
        let mut e = engine(&[&url], 0);
        let err = e.open(0, 0.0).unwrap_err();
        assert!(err.contains("401") && !err.contains("secret"), "{err}");
    }

    #[test]
    fn a_seek_starts_at_the_asked_frame() {
        let (samples, data) = pcm24(96_000);
        let file = wav(48_000, 24, 2, &data);
        let mut d = open_decoder(Box::new(std::io::Cursor::new(file)), 0.3).unwrap();
        let skip = (0.3 * 48_000.0) as usize * 2;
        assert_eq!(decode_all(&mut d), samples[skip..]);
    }

    #[test]
    fn a_lost_device_ends_playback_with_an_error() {
        let mut e = engine(&["a"], 0);
        e.pending = vec![0.0; 64];
        e.written = 100;
        e.sh.played.store(40, Relaxed);
        *e.sh.lost.lock().unwrap() = Some("device unplugged".into());
        assert!(e.drop_lost_output());
        assert!(e.pending.is_empty() && e.dec.is_none() && e.out.is_none());
        assert_eq!(e.sh.end.load(Relaxed), 40);
        assert_eq!(e.sh.error.lock().unwrap().as_deref(), Some("audio output: device unplugged"));
        assert!(!e.drop_lost_output());
    }

    #[test]
    #[ignore = "needs an audio output device"]
    fn plays_over_http_on_the_device() {
        let rate = 88_200u32;
        let wav = wav(rate, 16, 2, &vec![0u8; rate as usize * 4]);
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/a.wav", server.local_addr().unwrap());
        thread::spawn(move || {
            use std::io::{Read, Write};
            for mut s in server.incoming().flatten() {
                let _ = s.read(&mut [0; 4096]);
                let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", wav.len());
                let _ = s.write_all(head.as_bytes()).and_then(|_| s.write_all(&wav));
            }
        });

        let p = Player::new();
        p.set_volume(0.0);
        p.send(Cmd::Play { urls: Some(vec![url]), index: 0, at: 0.0 });
        thread::sleep(Duration::from_millis(600));
        let s = p.status();
        assert_eq!(s.error, None);
        assert_eq!((s.index, s.rate), (Some(0), rate));
        assert!(s.position > 0.1, "device did not consume audio: {}", s.position);
        thread::sleep(Duration::from_millis(900));
        assert_eq!(p.status().index, None, "queue should have ended");
    }
}
