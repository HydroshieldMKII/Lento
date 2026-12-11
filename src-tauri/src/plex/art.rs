use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
use std::time::{Duration, SystemTime};

use tauri::async_runtime::{Receiver, Sender, channel};
use tauri::{AppHandle, Manager, Runtime, State};

use super::request;

const FETCHES: usize = 8;
const PRUNE_EVERY: u64 = 200;
const TOUCH_AFTER: Duration = Duration::from_hours(24);
const FETCH_LIMIT: Duration = Duration::from_secs(15);

static GATE: Gate = Gate::new(FETCHES);
static WRITES: AtomicU64 = AtomicU64::new(0);

#[derive(Default)]
pub struct Server(pub Mutex<Option<(String, String)>>);

#[tauri::command]
pub fn set_server(s: State<'_, Server>, url: String, token: String) {
    *s.0.lock().unwrap() = Some((url.trim_end_matches('/').to_string(), token));
}

pub fn is_cover_of(server: &str, url: &str) -> bool {
    url.strip_prefix(server).is_some_and(|rest| rest.starts_with("/photo/:/transcode?"))
}

pub fn key(url: &str) -> String {
    let h = url.bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3));
    format!("{h:016x}")
}

pub fn image_type(bytes: &[u8]) -> Option<&'static str> {
    match bytes {
        [0xff, 0xd8, 0xff, ..] => Some("jpeg"),
        [0x89, b'P', b'N', b'G', ..] => Some("png"),
        [b'G', b'I', b'F', b'8', ..] => Some("gif"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("webp"),
        _ => None,
    }
}

fn art_dir<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_cache_dir().ok().map(|d| d.join("art"))
}

pub async fn cached_art<R: Runtime>(app: &AppHandle<R>, url: &str, token: &str) -> Result<Vec<u8>, String> {
    fetch_cached(art_dir(app), url, token).await
}

pub async fn disk_art<R: Runtime>(app: &AppHandle<R>, url: &str) -> Option<Vec<u8>> {
    let f = art_dir(app)?.join(key(url));
    blocking(move || read_cached(&f)).await
}

async fn fetch_cached(dir: Option<PathBuf>, url: &str, token: &str) -> Result<Vec<u8>, String> {
    let file = dir.map(|d| d.join(key(url)));
    if let Some(f) = file.clone()
        && let Some(bytes) = blocking(move || read_cached(&f)).await
    {
        return Ok(bytes);
    }
    let permit = GATE.take().await;
    let reply = art_request(url, token).send().await.and_then(reqwest::Response::error_for_status).map_err(|e| e.to_string())?;
    let bytes = reply.bytes().await.map_err(|e| e.to_string())?.to_vec();
    drop(permit);
    if image_type(&bytes).is_none() {
        return Err("not an image".into());
    }
    if let Some(f) = file {
        let bytes = bytes.clone();
        drop(tauri::async_runtime::spawn_blocking(move || write_cached(&f, &bytes)));
    }
    Ok(bytes)
}

pub(super) struct Gate {
    max: usize,
    state: Mutex<(usize, Vec<Sender<()>>)>,
}

pub(super) struct Slot<'a>(&'a Gate);

impl Gate {
    pub(super) const fn new(max: usize) -> Self {
        Self { max, state: Mutex::new((0, Vec::new())) }
    }

    pub(super) async fn take(&self) -> Slot<'_> {
        let rx = {
            let mut s = self.state.lock().unwrap();
            if s.0 < self.max {
                s.0 += 1;
                return Slot(self);
            }
            let (tx, rx) = channel(1);
            s.1.push(tx);
            rx
        };
        let mut wait = Waiting(self, Some(rx));
        if let Some(rx) = wait.1.as_mut() {
            let _ = rx.recv().await;
        }
        wait.1 = None;
        Slot(self)
    }
}

struct Waiting<'a>(&'a Gate, Option<Receiver<()>>);

impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        if let Some(mut rx) = self.1.take() {
            rx.close();
            if rx.try_recv().is_ok() {
                drop(Slot(self.0));
            }
        }
    }
}

impl Drop for Slot<'_> {
    fn drop(&mut self) {
        let mut s = self.0.state.lock().unwrap();
        while let Some(next) = s.1.pop() {
            if next.try_send(()).is_ok() {
                return;
            }
        }
        s.0 -= 1;
    }
}

fn art_request(url: &str, token: &str) -> reqwest::RequestBuilder {
    request(reqwest::Method::GET, url, token).timeout(FETCH_LIMIT)
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Option<T> + Send + 'static) -> Option<T> {
    tauri::async_runtime::spawn_blocking(work).await.ok().flatten()
}

fn read_cached(f: &Path) -> Option<Vec<u8>> {
    let bytes = std::fs::read(f).ok()?;
    if image_type(&bytes).is_none() {
        let _ = std::fs::remove_file(f);
        return None;
    }
    let stale = std::fs::metadata(f).and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|age| age > TOUCH_AFTER));
    if stale {
        let _ = std::fs::File::options().write(true).open(f).and_then(|h| h.set_modified(SystemTime::now()));
    }
    Some(bytes)
}

fn write_cached(f: &Path, bytes: &[u8]) {
    let n = WRITES.fetch_add(1, Relaxed);
    let tmp = temp_name(f, n);
    let _ = std::fs::create_dir_all(f.parent().unwrap()).and_then(|()| store(&tmp, bytes)).and_then(|()| std::fs::rename(&tmp, f));
    if prune_due(n) {
        prune(f.parent().unwrap(), 200 << 20, 150 << 20);
    }
}

fn temp_name(file: &Path, n: u64) -> PathBuf {
    file.with_extension(format!("{}.{n}.part", std::process::id()))
}

fn store(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut file = std::fs::File::create(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

fn prune_due(n: u64) -> bool {
    n % PRUNE_EVERY == PRUNE_EVERY - 1
}

pub fn prune_art<R: Runtime>(app: &AppHandle<R>) {
    if let Some(d) = art_dir(app) {
        std::thread::spawn(move || prune(&d, 200 << 20, 150 << 20));
    }
}

fn prune(dir: &Path, max: u64, keep: u64) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let mut files: Vec<_> = entries
        .flatten()
        .filter_map(|e| e.metadata().ok().filter(std::fs::Metadata::is_file).map(|m| (m.modified().ok(), m.len(), e.path())))
        .collect();
    let mut total: u64 = files.iter().map(|f| f.1).sum();
    if total <= max {
        return;
    }
    files.sort();
    for (_, len, path) in files {
        if total <= keep {
            break;
        }
        if std::fs::remove_file(path).is_ok() {
            total -= len;
        }
    }
}

pub fn cover<R: Runtime>(app: AppHandle<R>, request: &tauri::http::Request<Vec<u8>>, responder: tauri::UriSchemeResponder) {
    let uri = request.uri().to_string();
    tauri::async_runtime::spawn(async move {
        let server = app.state::<Server>().0.lock().unwrap().clone();
        responder.respond(reply(cover_bytes(art_dir(&app), server, &uri).await));
    });
}

async fn cover_bytes(dir: Option<PathBuf>, server: Option<(String, String)>, uri: &str) -> Option<Vec<u8>> {
    let url = tauri::Url::parse(uri).ok()?.query_pairs().find(|(k, _)| k == "u").map(|(_, v)| v.into_owned())?;
    let (base, token) = server?;
    if !is_cover_of(&base, &url) {
        return None;
    }
    fetch_cached(dir, &url, &token).await.ok()
}

fn reply(bytes: Option<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
    let reply = tauri::http::Response::builder();
    match bytes {
        Some(b) => reply
            .header("Content-Type", format!("image/{}", image_type(&b).unwrap_or("jpeg")))
            .header("Cache-Control", "max-age=31536000, immutable")
            .body(b),
        None => reply.status(404).body(vec![]),
    }
    .unwrap()
}

#[cfg(test)]
mod tests;
