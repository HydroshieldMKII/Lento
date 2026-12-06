mod player;

use player::{Cmd, Player, Status};
use tauri::State;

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
        .header("X-Plex-Product", "Tonearm")
        .header("X-Plex-Client-Identifier", "tonearm")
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

/// GETs an image (a Plex photo transcode) and returns its raw bytes, which the page shows as a blob.
#[tauri::command]
async fn art(url: String, token: String) -> Result<tauri::ipc::Response, String> {
    let bytes = get(&url, &token)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| e.to_string())?
        .bytes()
        .await
        .map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(bytes.to_vec()))
}

#[tauri::command]
fn play(p: State<'_, Player>, urls: Vec<String>, index: usize, at: f64) {
    p.send(Cmd::Play { urls, index, at })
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
        .invoke_handler(tauri::generate_handler![plex, art, play, stop, pause, volume, status])
        .run(tauri::generate_context!())
        .expect("failed to start Tonearm");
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
