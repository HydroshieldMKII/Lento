mod media;
mod player;

use player::{Cmd, Player, Status};
use tauri::{Manager, State};

// Limits so a server that accepts but never answers turns into an error the page can show.
static CLIENT: std::sync::LazyLock<reqwest::Client> = std::sync::LazyLock::new(|| {
    reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(5))
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .expect("HTTP client")
});

/// A GET to the Plex server with its identifying headers. Done here rather than in the page so
/// the webview's CORS and mixed-content rules don't apply.
fn get(url: &str, token: &str) -> reqwest::RequestBuilder {
    CLIENT
        .get(url)
        .header("X-Plex-Token", token)
        .header("X-Plex-Product", "Lento")
        .header("X-Plex-Client-Identifier", "lento")
}

/// Why a request got no answer, in words: reqwest's own message only says "error sending request".
fn unreachable(e: reqwest::Error) -> String {
    if e.is_timeout() {
        return "the server took too long to answer".into();
    }
    let mut cause: &dyn std::error::Error = &e;
    while let Some(next) = cause.source() {
        cause = next;
    }
    // std's io::Error adds " (os error 111)", which means nothing to a listener.
    let cause = cause.to_string();
    format!("could not reach the server: {}", cause.split(" (os error").next().unwrap_or_default())
}

/// GETs a Plex URL and returns its JSON (null for an empty reply, such as a scrobble's).
#[tauri::command]
async fn plex(url: String, token: String) -> Result<serde_json::Value, String> {
    let reply = get(&url, &token)
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(unreachable)?;
    match reply.status() {
        s if s.is_success() => {}
        reqwest::StatusCode::UNAUTHORIZED => return Err("the server refused the token".into()),
        s => return Err(format!("the server answered {s}")),
    }
    let text = reply.text().await.map_err(unreachable)?;
    if text.trim().is_empty() {
        return Ok(serde_json::Value::Null);
    }
    serde_json::from_str(&text).map_err(|e| format!("unexpected reply from the server: {e}"))
}

/// An image (a Plex photo transcode), from the disk cache or the server. Plex puts an update stamp in
/// every thumb path, so a changed cover has a new URL and a cached file never goes stale.
// shortcut: covers are never evicted (about 20 KB each); prune by age if a cache folder grows large.
pub(crate) async fn cached_art(app: &tauri::AppHandle, url: &str, token: &str) -> Result<Vec<u8>, String> {
    use std::hash::{DefaultHasher, Hash, Hasher};
    let mut h = DefaultHasher::new();
    url.hash(&mut h); // the URL holds no token: it goes as a header
    let file = app.path().app_cache_dir().ok().map(|d| d.join("art").join(format!("{:016x}", h.finish())));
    if let Some(bytes) = file.as_ref().and_then(|f| std::fs::read(f).ok()) {
        return Ok(bytes);
    }
    let bytes = get(url, token)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| e.to_string())?
        .bytes()
        .await
        .map_err(|e| e.to_string())?
        .to_vec();
    if let Some(f) = file {
        // write then rename, so a reader never sees half a file
        let tmp = f.with_extension("part");
        let _ = std::fs::create_dir_all(f.parent().unwrap())
            .and_then(|_| std::fs::write(&tmp, &bytes))
            .and_then(|_| std::fs::rename(&tmp, &f));
    }
    Ok(bytes)
}

/// The server the page is connected to: the `art:` scheme adds its token, so no URL in the page holds it.
#[derive(Default)]
struct Server(std::sync::Mutex<Option<(String, String)>>);

#[tauri::command]
fn set_server(s: State<'_, Server>, url: String, token: String) {
    *s.0.lock().unwrap() = Some((url.trim_end_matches('/').to_string(), token));
}

/// The `art:` scheme serves only photo transcodes of the configured server, so the token goes nowhere else.
fn is_cover_of(server: &str, url: &str) -> bool {
    url.strip_prefix(server).is_some_and(|rest| rest.starts_with("/photo/:/transcode?"))
}

/// `art://localhost/cover?u=<transcode URL>`: covers load through the webview's own image loader,
/// off the page's thread and into its image cache, instead of one IPC call and blob per row.
fn cover(app: tauri::AppHandle, request: tauri::http::Request<Vec<u8>>, responder: tauri::UriSchemeResponder) {
    let requested = tauri::Url::parse(&request.uri().to_string())
        .ok()
        .and_then(|u| u.query_pairs().find(|(k, _)| k == "u").map(|(_, v)| v.into_owned()));
    tauri::async_runtime::spawn(async move {
        let server = app.state::<Server>().0.lock().unwrap().clone();
        let bytes = match (server, requested) {
            (Some((base, token)), Some(url)) if is_cover_of(&base, &url) => cached_art(&app, &url, &token).await.ok(),
            _ => None,
        };
        let reply = tauri::http::Response::builder();
        responder.respond(match bytes {
            Some(b) => reply
                .header("Content-Type", if b.starts_with(b"\x89PNG") { "image/png" } else { "image/jpeg" })
                .header("Cache-Control", "max-age=31536000, immutable") // a changed cover has a new URL
                .body(b),
            None => reply.status(404).body(vec![]),
        }
        .unwrap());
    });
}

#[tauri::command]
fn play(p: State<'_, Player>, urls: Vec<String>, index: usize, at: f64) {
    p.send(Cmd::Play { urls, index, at })
}

/// A new play order around the track that is playing (shuffle on or off), without a restart.
#[tauri::command]
fn queue(p: State<'_, Player>, urls: Vec<String>, index: usize, at: f64) {
    p.send(Cmd::Queue { urls, index, at })
}

#[tauri::command]
fn repeat(p: State<'_, Player>, mode: String) {
    p.set_repeat(match mode.as_str() {
        "all" => 1,
        "one" => 2,
        _ => 0,
    })
}

#[tauri::command]
fn stop(p: State<'_, Player>) {
    p.send(Cmd::Stop)
}

#[tauri::command]
fn pause(p: State<'_, Player>, paused: bool) {
    p.set_paused(paused)
}

#[tauri::command]
fn volume(p: State<'_, Player>, volume: f32) {
    p.set_volume(volume)
}

#[tauri::command]
fn status(p: State<'_, Player>) -> Status {
    p.status()
}

fn main() {
    tauri::Builder::default()
        .manage(Player::new())
        .manage(Server::default())
        .register_asynchronous_uri_scheme_protocol("art", |ctx, request, responder| {
            cover(ctx.app_handle().clone(), request, responder)
        })
        .setup(|app| {
            app.manage(media::start(app.handle()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            plex, set_server, play, queue, repeat, stop, pause, volume, status, media::media_track, media::media_state
        ])
        .run(tauri::generate_context!())
        .expect("failed to start Lento");
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};

    /// Serves one canned HTTP reply on a local port and returns what `plex` makes of it.
    fn reply(raw: String) -> Result<serde_json::Value, String> {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            s.read(&mut [0; 4096]).unwrap();
            s.write_all(raw.as_bytes()).unwrap();
        });
        tauri::async_runtime::block_on(super::plex(url, "t".into()))
    }

    #[test]
    fn covers_only_from_the_configured_server() {
        let s = "http://10.0.0.2:32400";
        assert!(super::is_cover_of(s, "http://10.0.0.2:32400/photo/:/transcode?width=104&url=%2Fa"));
        assert!(!super::is_cover_of(s, "http://10.0.0.2:32400/library/sections"), "only photo transcodes");
        assert!(!super::is_cover_of(s, "http://10.0.0.2:32400.evil.test/photo/:/transcode?x"), "host suffix");
        assert!(!super::is_cover_of(s, "http://10.0.0.2:32400@evil.test/photo/:/transcode?x"), "userinfo trick");
        assert!(!super::is_cover_of(s, "https://evil.test/photo/:/transcode?u=http://10.0.0.2:32400"));
    }

    #[test]
    fn errors_read_as_words() {
        let http = |head: &str| format!("HTTP/1.1 {head}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        assert_eq!(reply(http("401 Unauthorized")), Err("the server refused the token".into()));
        assert_eq!(reply(http("503 Service Unavailable")), Err("the server answered 503 Service Unavailable".into()));
        let html = "HTTP/1.1 200 OK\r\nContent-Length: 6\r\nConnection: close\r\n\r\n<html>";
        assert!(reply(html.into()).unwrap_err().starts_with("unexpected reply from the server: "));
        assert_eq!(reply(http("200 OK")), Ok(serde_json::Value::Null));

        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let refused = tauri::async_runtime::block_on(super::plex(format!("http://127.0.0.1:{port}/"), "t".into()));
        assert_eq!(refused, Err("could not reach the server: Connection refused".into()));
    }
}
