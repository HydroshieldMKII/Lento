mod decode;
mod device;
mod download;
mod engine;
mod meter;
mod output;
mod player;
mod resample;
mod system;

use std::io::{self, Read, Seek, SeekFrom, Write};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::{Duration, Instant};

use symphonia::core::io::MediaSource;

use super::Shared;
use super::decode::{Dec, next_samples};
use super::engine::Engine;
use super::output::{Fade, Out, Output, fill, ring};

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
    for part in [
        &b"RIFF"[..],
        &(36 + data.len() as u32).to_le_bytes(),
        b"WAVEfmt ",
        &16u32.to_le_bytes(),
        &1u16.to_le_bytes(),
        &channels.to_le_bytes(),
        &rate.to_le_bytes(),
        &(rate * u32::from(align)).to_le_bytes(),
        &align.to_le_bytes(),
        &bits.to_le_bytes(),
        b"data",
        &(data.len() as u32).to_le_bytes(),
        data,
    ] {
        w.extend_from_slice(part);
    }
    w
}

fn silence(rate: u32, secs: f64) -> Vec<u8> {
    wav(rate, 16, 2, &vec![0; (f64::from(rate) * secs) as usize * 4])
}

fn serve(len: usize, parts: Vec<(Duration, Vec<u8>)>) -> String {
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

fn serve_files(files: Vec<Vec<u8>>) -> Vec<String> {
    let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", server.local_addr().unwrap());
    let urls = (0..files.len()).map(|i| format!("{base}/{i}.wav")).collect();
    thread::spawn(move || {
        for mut s in server.incoming().flatten() {
            let mut head = [0; 4096];
            let n = s.read(&mut head).unwrap_or(0);
            let path = String::from_utf8_lossy(&head[..n]).split(' ').nth(1).unwrap_or("").to_string();
            let file = path.trim_start_matches('/').trim_end_matches(".wav").parse::<usize>().ok().and_then(|i| files.get(i));
            let reply = match file {
                Some(f) => [format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", f.len()).into_bytes(), f.clone()]
                    .concat(),
                None => b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec(),
            };
            let _ = s.write_all(&reply);
        }
    });
    urls
}

fn engine(urls: &[&str], index: usize) -> Engine {
    let mut e = Engine::new(mpsc::channel().1, Arc::new(Shared::default()), |sh, r, c| Ok(fake_device(sh, r, c)));
    e.queue = urls.iter().map(ToString::to_string).collect();
    e.index = index;
    e
}

fn until(what: &str, ready: impl Fn() -> bool) {
    let t = Instant::now();
    while !ready() {
        assert!(t.elapsed() < Duration::from_secs(10), "timed out waiting: {what}");
        thread::sleep(Duration::from_millis(5));
    }
}

struct Stop {
    halt: Arc<AtomicBool>,
    last: Arc<Mutex<Instant>>,
    lag: Duration,
    clipped: Arc<AtomicBool>,
}

impl Drop for Stop {
    fn drop(&mut self) {
        self.halt.store(true, SeqCst);
        if self.last.lock().unwrap().elapsed() < self.lag {
            self.clipped.store(true, SeqCst);
        }
    }
}

fn fake_device(sh: &Arc<Shared>, rate: u32, channels: usize) -> Out {
    lagging_device(sh, rate, channels, Duration::ZERO, Arc::default())
}

fn lagging_device(sh: &Arc<Shared>, rate: u32, channels: usize, lag: Duration, clipped: Arc<AtomicBool>) -> Out {
    let (prod, mut cons) = ring(rate, channels);
    let stop = Stop { halt: Arc::default(), last: Arc::new(Mutex::new(Instant::now())), lag, clipped };
    let (s, halt, last) = (sh.clone(), stop.halt.clone(), stop.last.clone());
    thread::spawn(move || {
        let mut buf = vec![0.0; 256 * channels];
        let mut fade = Fade::new(&s, channels);
        while !halt.load(SeqCst) {
            let before = s.played.load(SeqCst);
            fill(&s, &mut cons, channels, &mut buf, &mut fade);
            if s.played.load(SeqCst) > before {
                *last.lock().unwrap() = Instant::now();
            }
            thread::sleep(Duration::from_millis(1));
        }
    });
    let info = Output { host: "test".into(), device: "fake".into(), rate, channels };
    Out::new(sh, Box::new(stop), prod, info)
}

fn no_device(_: &Arc<Shared>, _: u32, _: usize) -> Result<Out, String> {
    Err("no audio output device".into())
}

struct Boom(io::Cursor<Vec<u8>>, Arc<AtomicBool>);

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
