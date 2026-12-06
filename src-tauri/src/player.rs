//! Audio engine: streams the original file from Plex, decodes it with symphonia as it arrives and
//! plays it at its own sample rate and channel count, so nothing in this app resamples or alters the
//! samples (only the volume does, below 100%).
use std::io::{self, Read, Seek, SeekFrom};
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

pub enum Cmd {
    Play { urls: Vec<String>, index: usize, at: f64 },
    /// The same track goes on, now at `index` of `urls`; if it cannot (the decoder already moved on,
    /// or the queue ended), this is a `Play`.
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
}

/// Where a track starts, in frames the device has played.
struct Mark {
    index: usize,
    frame: u64,
    offset: f64,
    rate: u32,
}

#[derive(Default)]
struct Shared {
    paused: AtomicBool,
    volume: AtomicU32, // f32 bits
    played: AtomicU64, // frames the device took since the last reset
    end: AtomicU64,    // frame where the queue runs out
    flush: AtomicBool, // set by the engine, cleared by the callback once the buffer is dropped
    marks: Mutex<Vec<Mark>>,
    error: Mutex<Option<String>>,
    cmds: AtomicUsize, // Play and Stop commands sent and not yet taken: a read waiting for data gives up
    repeat: AtomicU8,  // 0 off, 1 all, 2 one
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
        // The engine is built on its own thread because a cpal stream may not move between threads.
        thread::spawn(move || Engine::new(rx, engine_sh).run());
        Player { tx, sh }
    }

    pub fn send(&self, cmd: Cmd) {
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
        Status {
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
    dl: Option<Arc<Dl>>, // None for an in-memory file
    prefetched: Option<String>, // the following track's URL, once fetched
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
    index: usize, // track being decoded, which runs ahead of the one being heard
    cache: Vec<(String, Arc<Dl>)>, // least recently used first
    dec: Option<Dec>,
    out: Option<Out>,
    pending: Vec<f32>, // decoded samples not yet in the ring buffer
    written: u64,      // frames put in the ring buffer since the last reset
    next_cmd: Option<Cmd>,
    silent_run: usize, // tracks in a row that gave no sound
}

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
        }
    }

    fn run(mut self) {
        loop {
            let busy = self.dec.is_some() || !self.pending.is_empty();
            let cmd = match self.next_cmd.take() {
                Some(c) => Some(c),
                None if busy => match self.rx.try_recv() {
                    Ok(c) => Some(self.take(c)),
                    Err(TryRecvError::Empty) => None,
                    Err(TryRecvError::Disconnected) => return,
                },
                None => match self.rx.recv() {
                    Ok(c) => Some(self.take(c)),
                    Err(_) => return,
                },
            };
            match cmd {
                Some(Cmd::Queue { urls, index, .. }) if self.can_swap(&urls, index) => {
                    self.queue = urls;
                    self.index = index;
                    if let Some(m) = self.sh.marks.lock().unwrap().last_mut() {
                        m.index = index;
                    }
                }
                Some(Cmd::Play { urls, index, at } | Cmd::Queue { urls, index, at }) => {
                    self.queue = urls;
                    self.reset();
                    let r = self.open(index, at);
                    self.report(r);
                }
                Some(Cmd::Stop) => self.reset(),
                None if !self.pending.is_empty() => {
                    if !self.push() {
                        self.wait(Duration::from_millis(10));
                    }
                }
                None => self.decode(),
            }
        }
    }

    /// Counts a command as taken off the channel.
    fn take(&self, c: Cmd) -> Cmd {
        if !matches!(c, Cmd::Queue { .. }) {
            self.sh.cmds.fetch_sub(1, SeqCst);
        }
        c
    }

    /// Whether a `Queue` can go on without a restart: the decoder is still in the track being heard,
    /// and that track is at `index` of the new list.
    fn can_swap(&self, urls: &[String], index: usize) -> bool {
        let heard = self.sh.marks.lock().unwrap().last().is_some_and(|m| m.frame <= self.sh.played.load(Relaxed));
        self.dec.is_some() && heard && urls.get(index).is_some_and(|u| self.queue.get(self.index) == Some(u))
    }

    /// The track after the current one, by the repeat mode.
    fn following(&self) -> Option<usize> {
        match self.sh.repeat.load(Relaxed) {
            2 => Some(self.index),
            1 => Some((self.index + 1) % self.queue.len()),
            _ => Some(self.index + 1).filter(|&i| i < self.queue.len()),
        }
    }

    /// Waits up to `d` for a command, keeping it for the main loop.
    fn wait(&mut self, d: Duration) {
        match self.rx.recv_timeout(d) {
            Ok(c) => self.next_cmd = Some(self.take(c)),
            Err(RecvTimeoutError::Timeout) => {}
            // the app is closing: wake up so `run` sees the disconnect and returns
            Err(RecvTimeoutError::Disconnected) => self.next_cmd = Some(Cmd::Stop),
        }
    }

    /// Stops decoding and drops whatever the device has not played yet.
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
                self.out = None; // the device stopped calling back: open a fresh stream next time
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
            // An MP4 whose index sits after the audio can only be read whole: wait for it and retry.
            Err(_) if !dl.buf.lock().unwrap().done => {
                drop(reader().wait_for(|_| false).map_err(|e| e.to_string())?);
                open_decoder(reader(), at)?
            }
            r => r?,
        };
        dec.dl = Some(dl);
        self.output(dec.rate, dec.channels.max(2))?; // mono is sent as stereo
        self.sh.marks.lock().unwrap().push(Mark { index, frame: self.written, offset: at, rate: dec.rate });
        *self.sh.error.lock().unwrap() = None;
        self.index = index;
        self.dec = Some(dec);
        Ok(())
    }

    fn decode(&mut self) {
        let Some(d) = self.dec.as_ref() else { return };
        // Fetch the next file only once this one is in, so they never share the bandwidth. The next
        // one changes with the repeat mode and the play order, so this is checked as it goes.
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
        // a whole queue without sound would, under repeat, reopen forever
        let looping = self.silent_run >= self.queue.len();
        if self.sh.cmds.load(SeqCst) > 0 {
            // a command cut a read short: it decides what plays next
        } else if let Some(e) = failed {
            self.report(Err(format!("download failed: {e}")));
        } else if let (false, Some(i)) = (looping, self.following()) {
            // End of track: go on with the next one, gapless when its format matches.
            let r = self.open(i, 0.0);
            self.report(r);
        } else {
            // the queue ran out, or nothing in it gives sound
            self.sh.end.store(self.written, Relaxed);
        }
    }

    /// Moves pending samples into the ring buffer; true once all of them fit.
    fn push(&mut self) -> bool {
        let Some(o) = self.out.as_mut() else {
            self.pending.clear();
            return true;
        };
        let n = o.prod.slots().min(self.pending.len());
        let n = n - n % o.channels; // whole frames only, so the callback never splits one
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

    /// Opens a device stream at exactly this rate and channel count, unless one is already open.
    fn output(&mut self, rate: u32, channels: usize) -> Result<(), String> {
        if self.out.as_ref().is_some_and(|o| o.rate == rate && o.channels == channels) {
            return Ok(());
        }
        // A new format needs a new stream: let the old one play out first (a short gap is unavoidable).
        while self.out.is_some() && self.sh.played.load(Relaxed) < self.written {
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
        let (prod, mut cons) = rtrb::RingBuffer::new(rate as usize * channels); // one second
        let sh = self.sh.clone();
        let stream = device
            .build_output_stream(
                config,
                move |out: &mut [f32], _: &cpal::OutputCallbackInfo| fill(&sh, &mut cons, channels, out),
                |e| eprintln!("audio output: {e}"),
                None,
            )
            .map_err(|e| format!("cannot open the output at {rate} Hz, {channels} ch: {e}"))?;
        stream.play().map_err(|e| e.to_string())?;
        self.out = Some(Out { _stream: stream, prod, rate, channels });
        Ok(())
    }

    /// The file at `url`, downloaded or on its way: the last three are kept.
    fn fetch(&mut self, url: &str) -> Arc<Dl> {
        self.cache.retain(|(_, d)| d.buf.lock().unwrap().error.is_none());
        let entry = match self.cache.iter().position(|(u, _)| u == url) {
            Some(i) => self.cache.remove(i),
            None => (url.to_string(), download(url)),
        };
        let dl = entry.1.clone();
        self.cache.push(entry);
        if self.cache.len() > 3 {
            self.cache.remove(0);
        }
        dl
    }
}

/// The real-time callback: copies samples out, never blocks or allocates.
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

/// A file being downloaded; readers get its bytes as they arrive.
#[derive(Default)]
struct Dl {
    buf: Mutex<Buf>,
    grew: Condvar,
}

#[derive(Default)]
struct Buf {
    bytes: Vec<u8>,
    len: Option<u64>, // from Content-Length
    done: bool,
    error: Option<String>,
}

/// Starts downloading `url` on its own thread and returns at once.
fn download(url: &str) -> Arc<Dl> {
    let dl = Arc::new(Dl::default());
    let (d, url) = (dl.clone(), url.to_string());
    thread::spawn(move || {
        let r = (|| -> Result<(), String> {
            // the timeout is per read: a server that stalls for 30 s ends the download with an error
            let client = reqwest::blocking::Client::builder()
                .connect_timeout(Duration::from_secs(5))
                .timeout(Duration::from_secs(30))
                .build()
                .map_err(|e| e.to_string())?;
            let mut resp = client.get(&url).send().and_then(|r| r.error_for_status()).map_err(|e| e.to_string())?;
            if let Some(len) = resp.content_length() {
                let mut b = d.buf.lock().unwrap();
                b.len = Some(len);
                b.bytes.reserve_exact(len.min(1 << 30) as usize); // a bogus length must not abort the app
            }
            let mut chunk = vec![0; 64 * 1024];
            loop {
                if Arc::strong_count(&d) == 1 {
                    return Ok(()); // nobody wants this file any more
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

/// Reads a `Dl`, waiting for bytes that have not arrived yet.
struct Reader {
    dl: Arc<Dl>,
    pos: u64,
    sh: Arc<Shared>,
}

impl Reader {
    /// Waits until `ready` holds or the download ends; gives up when a command is waiting.
    fn wait_for(&self, ready: impl Fn(&Buf) -> bool) -> io::Result<MutexGuard<'_, Buf>> {
        let mut b = self.dl.buf.lock().unwrap();
        while !ready(&b) && !b.done {
            if self.sh.cmds.load(SeqCst) > 0 {
                // not ErrorKind::Interrupted: read_exact would retry it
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

/// Not seekable until the whole file is in: symphonia's probe and FLAC/MP3 seeks jump to the end
/// of a seekable source, which would wait for the whole download. While it streams, a seek decodes
/// forward to its target instead.
// shortcut: a seek far past what has arrived waits for the download to get there; use HTTP Range
// requests if that is slow on remote servers.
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
    let params = track.codec_params.as_ref().and_then(|p| p.audio()).ok_or("no audio track")?.clone();
    let track = track.id;
    let rate = params.sample_rate.ok_or("unknown sample rate")?;
    let channels = params.channels.as_ref().map_or(2, |c| c.count());
    let decoder = symphonia::default::get_codecs()
        .make_audio_decoder(&params, &AudioDecoderOptions::default())
        .map_err(|e| e.to_string())?;
    if at > 0.0 {
        let time = Time::try_from_secs_f64(at).ok_or("bad seek position")?;
        format
            .seek(SeekMode::Accurate, SeekTo::Time { time, track_id: Some(track) })
            .map_err(|e| e.to_string())?;
    }
    Ok(Dec { format, decoder, track, rate, channels, dl: None, prefetched: None })
}

/// Decodes the next packet into `out` as interleaved f32; false at the end of the track.
fn next_samples(d: &mut Dec, out: &mut Vec<f32>) -> bool {
    loop {
        let packet = match d.format.next_packet() {
            Ok(Some(p)) => p,
            _ => return false, // end of file, or a read error, which also ends the track
        };
        if packet.track_id != d.track {
            continue;
        }
        match d.decoder.decode(&packet) {
            Ok(buf) => {
                buf.copy_to_vec_interleaved(out);
                if d.channels == 1 {
                    *out = out.iter().flat_map(|&s| [s, s]).collect();
                }
                return true;
            }
            Err(Error::DecodeError(_)) => continue, // skip a corrupt packet, as players do
            Err(_) => return false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A 24-bit file must come out sample-for-sample identical: no dither, no rounding.
    #[test]
    fn decodes_24bit_bit_exact() {
        let (rate, channels) = (96_000u32, 2u16);
        let samples: Vec<i32> = (0..9600).map(|i: i32| (i.wrapping_mul(7919) & 0xFF_FFFF) - (1 << 23)).collect();
        let data: Vec<u8> = samples.iter().flat_map(|s| s.to_le_bytes()[..3].to_vec()).collect();
        let mut wav = Vec::new();
        wav.extend(b"RIFF");
        wav.extend((36 + data.len() as u32).to_le_bytes());
        wav.extend(b"WAVEfmt ");
        wav.extend(16u32.to_le_bytes());
        wav.extend(1u16.to_le_bytes()); // PCM
        wav.extend(channels.to_le_bytes());
        wav.extend(rate.to_le_bytes());
        wav.extend((rate * 6).to_le_bytes());
        wav.extend(6u16.to_le_bytes());
        wav.extend(24u16.to_le_bytes());
        wav.extend(b"data");
        wav.extend((data.len() as u32).to_le_bytes());
        wav.extend(&data);

        let mut d = open_decoder(Box::new(std::io::Cursor::new(wav)), 0.0).unwrap();
        assert_eq!((d.rate, d.channels), (rate, 2));
        let (mut got, mut buf) = (vec![], vec![]);
        while next_samples(&mut d, &mut buf) {
            got.extend_from_slice(&buf);
        }
        let back: Vec<i32> = got.iter().map(|s| (s * 8_388_608.0) as i32).collect();
        assert_eq!(back, samples);
    }

    /// A 16- or 24-bit PCM WAV file.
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

    /// Serves one request: declares `len` bytes, then sends each part after its pause.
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

    /// Decoding starts on the first bytes, a seek inside what has arrived does not wait for the rest,
    /// and the streamed samples are bit-exact.
    #[test]
    fn streams_before_download_ends() {
        let samples: Vec<i32> = (0..96_000 * 2).map(|i: i32| (i.wrapping_mul(7919) & 0xFF_FFFF) - (1 << 23)).collect();
        let data: Vec<u8> = samples.iter().flat_map(|s| s.to_le_bytes()[..3].to_vec()).collect();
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

        let (mut got, mut buf) = (vec![], vec![]);
        while next_samples(&mut d, &mut buf) {
            got.extend_from_slice(&buf);
        }
        let back: Vec<i32> = got.iter().map(|s| (s * 8_388_608.0) as i32).collect();
        assert_eq!(back, samples);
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
        assert!(!e.can_swap(&urls(&["c", "b", "a"]), 1), "no decoder: restart");
        e.dec = Some(open_decoder(Box::new(std::io::Cursor::new(wav(44_100, 16, 2, &[0; 400]))), 0.0).unwrap());
        e.sh.marks.lock().unwrap().push(Mark { index: 1, frame: 0, offset: 0.0, rate: 44_100 });
        assert!(e.can_swap(&urls(&["c", "b", "a"]), 1));
        assert!(e.can_swap(&urls(&["b", "c", "a"]), 0));
        assert!(!e.can_swap(&urls(&["a", "c", "b"]), 1), "another track at index");
        assert!(!e.can_swap(&urls(&["b"]), 5), "index out of range");
        e.sh.marks.lock().unwrap()[0].frame = 10; // the decoder is ahead, in a track not heard yet
        assert!(!e.can_swap(&urls(&["c", "b", "a"]), 1));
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

    /// Download, decode and play through the real device, silently. `cargo test -- --ignored`
    #[test]
    #[ignore = "needs an audio output device"]
    fn plays_over_http_on_the_device() {
        let rate = 88_200u32;
        let wav = wav(rate, 16, 2, &vec![0u8; rate as usize * 4]); // 1 s of 16-bit stereo silence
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
        p.send(Cmd::Play { urls: vec![url], index: 0, at: 0.0 });
        thread::sleep(Duration::from_millis(600));
        let s = p.status();
        assert_eq!(s.error, None);
        assert_eq!((s.index, s.rate), (Some(0), rate));
        assert!(s.position > 0.1, "device did not consume audio: {}", s.position);
        thread::sleep(Duration::from_millis(900));
        assert_eq!(p.status().index, None, "queue should have ended");
    }
}
