use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};

use tauri::{AppHandle, Manager, Runtime, State};

use super::request;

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

async fn fetch_cached(dir: Option<PathBuf>, url: &str, token: &str) -> Result<Vec<u8>, String> {
    let file = dir.map(|d| d.join(key(url)));
    if let Some((f, bytes)) = file.as_ref().and_then(|f| std::fs::read(f).ok().map(|b| (f, b))) {
        if image_type(&bytes).is_some() {
            let _ = std::fs::File::options().write(true).open(f).and_then(|h| h.set_modified(std::time::SystemTime::now()));
            return Ok(bytes);
        }
        let _ = std::fs::remove_file(f);
    }
    let reply =
        request(reqwest::Method::GET, url, token).send().await.and_then(reqwest::Response::error_for_status).map_err(|e| e.to_string())?;
    let bytes = reply.bytes().await.map_err(|e| e.to_string())?.to_vec();
    if image_type(&bytes).is_none() {
        return Err("not an image".into());
    }
    if let Some(f) = file {
        static WRITES: AtomicU64 = AtomicU64::new(0);
        let tmp = f.with_extension(format!("{}.part", WRITES.fetch_add(1, Relaxed)));
        let _ = std::fs::create_dir_all(f.parent().unwrap())
            .and_then(|()| std::fs::write(&tmp, &bytes))
            .and_then(|()| std::fs::rename(&tmp, &f));
    }
    Ok(bytes)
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
            .header("Access-Control-Allow-Origin", "*")
            .body(b),
        None => reply.status(404).body(vec![]),
    }
    .unwrap()
}

#[cfg(test)]
mod tests;
