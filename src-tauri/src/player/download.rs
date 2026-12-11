use std::io::{self, Read, Seek, SeekFrom};
use std::sync::atomic::Ordering::SeqCst;
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::thread;
use std::time::Duration;

use symphonia::core::io::MediaSource;

use super::Shared;

const CACHE_BYTES: usize = 256 << 20;

#[derive(Default)]
pub(super) struct Dl {
    pub(super) buf: Mutex<Buf>,
    grew: Condvar,
}

#[derive(Default)]
pub(super) struct Buf {
    pub(super) bytes: Vec<u8>,
    len: Option<u64>,
    pub(super) done: bool,
    pub(super) error: Option<String>,
}

pub(super) fn download(url: &str) -> Arc<Dl> {
    let dl = Arc::new(Dl::default());
    let (d, url) = (dl.clone(), url.to_string());
    thread::spawn(move || {
        let r = fill(&d, &url);
        let mut b = d.buf.lock().unwrap();
        b.done = true;
        b.error = r.err();
        d.grew.notify_all();
    });
    dl
}

#[cfg(not(test))]
const RETRY: [u64; 5] = [1_000, 2_000, 4_000, 8_000, 15_000];
#[cfg(test)]
const RETRY: [u64; 5] = [10, 20, 40, 80, 150];

fn fill(d: &Arc<Dl>, url: &str) -> Result<(), String> {
    let mut waits = RETRY.iter();
    loop {
        let had = d.buf.lock().unwrap().bytes.len();
        let r = stream(d, url);
        if d.buf.lock().unwrap().bytes.len() > had {
            waits = RETRY.iter();
        }
        match r {
            Err((e, true)) if Arc::strong_count(d) > 1 && !d.buf.lock().unwrap().bytes.is_empty() => match waits.next() {
                Some(ms) => {
                    thread::sleep(Duration::from_millis(*ms));
                    if Arc::strong_count(d) == 1 {
                        return Ok(());
                    }
                }
                None => return Err(e),
            },
            r => return r.map_err(|(e, _)| e),
        }
    }
}

fn stream(d: &Arc<Dl>, url: &str) -> Result<(), (String, bool)> {
    let have = d.buf.lock().unwrap().bytes.len();
    let mut req = crate::plex::BLOCKING.get(url);
    if have > 0 {
        req = req.header(reqwest::header::RANGE, format!("bytes={have}-"));
    }
    let resp = req.send().map_err(|e| (e.without_url().to_string(), true))?;
    if have > 0 && resp.status() == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
        return match d.buf.lock().unwrap().len {
            Some(len) if (have as u64) < len => Err(("the connection closed early".into(), false)),
            _ => Ok(()),
        };
    }
    let passing = resp.status().is_server_error() || matches!(resp.status().as_u16(), 408 | 429);
    let mut resp = resp.error_for_status().map_err(|e| (e.without_url().to_string(), have > 0 && passing))?;
    let mut skip = if resp.status() == reqwest::StatusCode::PARTIAL_CONTENT { 0 } else { have };
    if let (0, Some(len)) = (have, resp.content_length()) {
        let mut b = d.buf.lock().unwrap();
        b.len = Some(len);
        let _ = b.bytes.try_reserve_exact(len.min(64 << 20) as usize);
    }
    let mut chunk = vec![0; 64 * 1024];
    loop {
        if Arc::strong_count(d) == 1 {
            return Ok(());
        }
        let n = resp.read(&mut chunk).map_err(|e| (e.to_string(), true))?;
        if n == 0 {
            let b = d.buf.lock().unwrap();
            return match b.len {
                Some(len) if len != b.bytes.len() as u64 => Err(("the connection closed early".into(), true)),
                _ => Ok(()),
            };
        }
        let gone = skip.min(n);
        skip -= gone;
        d.buf.lock().unwrap().bytes.extend_from_slice(&chunk[gone..n]);
        d.grew.notify_all();
    }
}

#[derive(Default)]
pub(super) struct Cache(pub(super) Vec<(String, Arc<Dl>)>);

impl Cache {
    pub(super) fn fetch(&mut self, url: &str) -> Arc<Dl> {
        self.0.retain(|(_, d)| d.buf.lock().unwrap().error.is_none());
        let entry = match self.0.iter().position(|(u, _)| u == url) {
            Some(i) => self.0.remove(i),
            None => (url.to_string(), download(url)),
        };
        let dl = entry.1.clone();
        self.0.push(entry);
        self.trim(CACHE_BYTES);
        dl
    }

    fn size(&self) -> usize {
        self.0.iter().map(|(_, d)| d.buf.lock().unwrap().bytes.len()).sum()
    }

    pub(super) fn roomy(&self, after: &str) -> bool {
        self.0.iter().any(|(u, d)| u == after && d.buf.lock().unwrap().done) && self.size() < CACHE_BYTES / 2
    }

    pub(super) fn trim(&mut self, budget: usize) {
        let mut newer = self.0.len();
        self.0.retain(|(_, d)| {
            newer -= 1;
            newer < 3 || Arc::strong_count(d) != 2 || d.buf.lock().unwrap().done
        });
        while self.0.len() > 5 || self.size() > budget {
            let older = &self.0[..self.0.len().saturating_sub(1)];
            let Some(i) = older.iter().position(|(_, d)| Arc::strong_count(d) <= 1 + usize::from(!d.buf.lock().unwrap().done)) else {
                return;
            };
            self.0.remove(i);
        }
    }
}

pub(super) struct Reader {
    dl: Arc<Dl>,
    pos: u64,
    sh: Arc<Shared>,
}

impl Reader {
    pub(super) fn new(dl: &Arc<Dl>, sh: &Arc<Shared>) -> Self {
        Self { dl: dl.clone(), pos: 0, sh: sh.clone() }
    }

    pub(super) fn wait_for(&self, ready: impl Fn(&Buf) -> bool) -> io::Result<MutexGuard<'_, Buf>> {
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
