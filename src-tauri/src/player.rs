//! Audio engine: fetches the original file from Plex, decodes it with symphonia and plays it at
//! its own sample rate and channel count, so nothing in this app resamples or alters the samples
//! (only the volume does, below 100%).
use std::io::Cursor;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering::*};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender, TryRecvError};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use symphonia::core::codecs::audio::{AudioDecoder, AudioDecoderOptions};
use symphonia::core::errors::Error;
use symphonia::core::formats::probe::Hint;
use symphonia::core::formats::{FormatOptions, FormatReader, SeekMode, SeekTo, TrackType};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::units::Time;

pub enum Cmd {
    Play { urls: Vec<String>, index: usize, at: f64 },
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
        let _ = self.tx.send(cmd);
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
}

struct Out {
    _stream: cpal::Stream,
    prod: rtrb::Producer<f32>,
    rate: u32,
    channels: usize,
}

type Download = JoinHandle<Result<Arc<[u8]>, String>>;

struct Engine {
    rx: Receiver<Cmd>,
    sh: Arc<Shared>,
    queue: Vec<String>,
    index: usize, // track being decoded, which runs ahead of the one being heard
    cache: Vec<(String, Arc<[u8]>)>,
    prefetch: Option<(String, Download)>,
    dec: Option<Dec>,
    out: Option<Out>,
    pending: Vec<f32>, // decoded samples not yet in the ring buffer
    written: u64,      // frames put in the ring buffer since the last reset
    next_cmd: Option<Cmd>,
}

impl Engine {
    fn new(rx: Receiver<Cmd>, sh: Arc<Shared>) -> Self {
        Engine {
            rx,
            sh,
            queue: vec![],
            index: 0,
            cache: vec![],
            prefetch: None,
            dec: None,
            out: None,
            pending: vec![],
            written: 0,
            next_cmd: None,
        }
    }

    fn run(mut self) {
        loop {
            let busy = self.dec.is_some() || !self.pending.is_empty();
            let cmd = match self.next_cmd.take() {
                Some(c) => Some(c),
                None if busy => match self.rx.try_recv() {
                    Ok(c) => Some(c),
                    Err(TryRecvError::Empty) => None,
                    Err(TryRecvError::Disconnected) => return,
                },
                None => match self.rx.recv() {
                    Ok(c) => Some(c),
                    Err(_) => return,
                },
            };
            match cmd {
                Some(Cmd::Play { urls, index, at }) => {
                    if urls != self.queue {
                        self.queue = urls;
                        self.cache.clear();
                    }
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

    /// Waits up to `d` for a command, keeping it for the main loop.
    fn wait(&mut self, d: Duration) {
        match self.rx.recv_timeout(d) {
            Ok(c) => self.next_cmd = Some(c),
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
        self.sh.played.store(0, Relaxed);
        self.sh.end.store(u64::MAX, Relaxed);
        self.sh.marks.lock().unwrap().clear();
    }

    fn report(&mut self, r: Result<(), String>) {
        if let Err(e) = r {
            if self.next_cmd.is_none() {
                *self.sh.error.lock().unwrap() = Some(e);
            }
            self.sh.end.store(self.written, Relaxed);
        }
    }

    fn open(&mut self, index: usize, at: f64) -> Result<(), String> {
        let url = self.queue.get(index).ok_or("track not in queue")?.clone();
        let dec = open_decoder(self.fetch(&url)?, at)?;
        self.output(dec.rate, dec.channels.max(2))?; // mono is sent as stereo
        self.sh.marks.lock().unwrap().push(Mark { index, frame: self.written, offset: at, rate: dec.rate });
        *self.sh.error.lock().unwrap() = None;
        self.index = index;
        self.dec = Some(dec);
        if let Some(next) = self.queue.get(index + 1).cloned() {
            self.start_prefetch(next);
        }
        Ok(())
    }

    fn decode(&mut self) {
        let Some(d) = self.dec.as_mut() else { return };
        if next_samples(d, &mut self.pending) {
            return;
        }
        // End of track: go on with the next one, gapless when its format matches.
        self.dec = None;
        if self.index + 1 < self.queue.len() {
            let r = self.open(self.index + 1, 0.0);
            self.report(r);
        } else {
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

    fn fetch(&mut self, url: &str) -> Result<Arc<[u8]>, String> {
        if let Some((_, b)) = self.cache.iter().find(|(u, _)| u == url) {
            return Ok(b.clone());
        }
        // shortcut: whole files are downloaded before they play and block commands meanwhile;
        // stream into the decoder if start-up is slow on remote (non-LAN) servers.
        let bytes = match self.prefetch.take() {
            Some((u, h)) if u == url => h.join().map_err(|_| "download thread panicked")??,
            other => {
                self.prefetch = other;
                download(url)?
            }
        };
        self.cache.push((url.to_string(), bytes.clone()));
        if self.cache.len() > 3 {
            self.cache.remove(0);
        }
        Ok(bytes)
    }

    fn start_prefetch(&mut self, url: String) {
        let busy = self.prefetch.as_ref().is_some_and(|(u, _)| *u == url);
        if busy || self.cache.iter().any(|(u, _)| *u == url) {
            return;
        }
        let u = url.clone();
        self.prefetch = Some((url, thread::spawn(move || download(&u))));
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

fn download(url: &str) -> Result<Arc<[u8]>, String> {
    let client = reqwest::blocking::Client::builder().timeout(None).build().map_err(|e| e.to_string())?;
    let resp = client.get(url).send().and_then(|r| r.error_for_status()).map_err(|e| e.to_string())?;
    Ok(Arc::from(&resp.bytes().map_err(|e| e.to_string())?[..]))
}

fn open_decoder(bytes: Arc<[u8]>, at: f64) -> Result<Dec, String> {
    let mss = MediaSourceStream::new(Box::new(Cursor::new(bytes)), Default::default());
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
    Ok(Dec { format, decoder, track, rate, channels })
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

        let mut d = open_decoder(Arc::from(wav), 0.0).unwrap();
        assert_eq!((d.rate, d.channels), (rate, 2));
        let (mut got, mut buf) = (vec![], vec![]);
        while next_samples(&mut d, &mut buf) {
            got.extend_from_slice(&buf);
        }
        let back: Vec<i32> = got.iter().map(|s| (s * 8_388_608.0) as i32).collect();
        assert_eq!(back, samples);
    }

    /// Download, decode and play through the real device, silently. `cargo test -- --ignored`
    #[test]
    #[ignore = "needs an audio output device"]
    fn plays_over_http_on_the_device() {
        let rate = 88_200u32;
        let data = vec![0u8; rate as usize * 4]; // 1 s of 16-bit stereo silence
        let mut wav = Vec::new();
        for part in [&b"RIFF"[..], &(36 + data.len() as u32).to_le_bytes(), b"WAVEfmt ", &16u32.to_le_bytes(),
            &1u16.to_le_bytes(), &2u16.to_le_bytes(), &rate.to_le_bytes(), &(rate * 4).to_le_bytes(),
            &4u16.to_le_bytes(), &16u16.to_le_bytes(), b"data", &(data.len() as u32).to_le_bytes(), &data] {
            wav.extend_from_slice(part);
        }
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
