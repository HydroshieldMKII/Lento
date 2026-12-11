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

fn fill(d: &Arc<Dl>, url: &str) -> Result<(), String> {
    let mut resp = crate::plex::BLOCKING
        .get(url)
        .send()
        .and_then(reqwest::blocking::Response::error_for_status)
        .map_err(|e| e.without_url().to_string())?;
    if let Some(len) = resp.content_length() {
        let mut b = d.buf.lock().unwrap();
        b.len = Some(len);
        let _ = b.bytes.try_reserve_exact(len.min(64 << 20) as usize);
    }
    let mut chunk = vec![0; 64 * 1024];
    loop {
        if Arc::strong_count(d) == 1 {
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
