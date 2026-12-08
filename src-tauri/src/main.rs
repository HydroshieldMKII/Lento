mod media;
mod player;

use player::{Cmd, Player, Status};
use tauri::{Manager, State};

static CLIENT: std::sync::LazyLock<reqwest::Client> = std::sync::LazyLock::new(|| {
    reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(5))
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .expect("HTTP client")
});

fn request(method: reqwest::Method, url: &str, token: &str) -> reqwest::RequestBuilder {
    CLIENT
        .request(method, url)
        .header("X-Plex-Token", token)
        .header("X-Plex-Product", "Lento")
        .header("X-Plex-Client-Identifier", "lento")
}

fn get(url: &str, token: &str) -> reqwest::RequestBuilder {
    request(reqwest::Method::GET, url, token)
}

fn unreachable(e: reqwest::Error) -> String {
    if e.is_timeout() {
        return "the server took too long to answer".into();
    }
    let mut cause: &dyn std::error::Error = &e;
    while let Some(next) = cause.source() {
        cause = next;
    }
    let cause = cause.to_string();
    format!("could not reach the server: {}", cause.split(" (os error").next().unwrap_or_default())
}

#[tauri::command]
async fn plex(url: String, token: String, method: Option<String>) -> Result<tauri::ipc::Response, String> {
    Ok(tauri::ipc::Response::new(fetch_json(&url, &token, method.as_deref()).await?))
}

async fn fetch_json(url: &str, token: &str, method: Option<&str>) -> Result<String, String> {
    use reqwest::Method;
    let method = match method {
        None | Some("GET") => Method::GET,
        Some("PUT") => Method::PUT,
        Some("POST") => Method::POST,
        Some("DELETE") => Method::DELETE,
        Some(other) => return Err(format!("unsupported method {other}")),
    };
    let reply = request(method, url, token)
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(unreachable)?;
    match reply.status() {
        s if s.is_success() => {}
        reqwest::StatusCode::UNAUTHORIZED => return Err("the server refused the token".into()),
        s => return Err(format!("the server answered {s}")),
    }
    let plain = reply
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|t| matches!(t.split(';').next().unwrap_or("").trim().to_ascii_lowercase().as_str(), "text/plain" | "application/octet-stream"));
    let text = reply.text().await.map_err(unreachable)?;
    if text.trim().is_empty() {
        return Ok("null".into());
    }
    if plain {
        return serde_json::to_string(&text).map_err(|e| e.to_string());
    }
    serde_json::from_str::<serde::de::IgnoredAny>(&text).map_err(|e| format!("unexpected reply from the server: {e}"))?;
    Ok(text)
}

pub(crate) async fn cached_art(app: &tauri::AppHandle, url: &str, token: &str) -> Result<Vec<u8>, String> {
    use std::hash::{DefaultHasher, Hash, Hasher};
    let mut h = DefaultHasher::new();
    url.hash(&mut h);
    let file = art_dir(app).map(|d| d.join(format!("{:016x}", h.finish())));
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
        let tmp = f.with_extension("part");
        let _ = std::fs::create_dir_all(f.parent().unwrap())
            .and_then(|_| std::fs::write(&tmp, &bytes))
            .and_then(|_| std::fs::rename(&tmp, &f));
    }
    Ok(bytes)
}

fn art_dir(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_cache_dir().ok().map(|d| d.join("art"))
}

fn prune(dir: &std::path::Path, max: u64, keep: u64) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let mut files: Vec<_> = entries
        .flatten()
        .filter_map(|e| e.metadata().ok().filter(|m| m.is_file()).map(|m| (m.modified().ok(), m.len(), e.path())))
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

#[derive(Default)]
struct Server(std::sync::Mutex<Option<(String, String)>>);

#[tauri::command]
fn set_server(s: State<'_, Server>, url: String, token: String) {
    *s.0.lock().unwrap() = Some((url.trim_end_matches('/').to_string(), token));
}

fn is_cover_of(server: &str, url: &str) -> bool {
    url.strip_prefix(server).is_some_and(|rest| rest.starts_with("/photo/:/transcode?"))
}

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
                .header("Cache-Control", "max-age=31536000, immutable")
                .body(b),
            None => reply.status(404).body(vec![]),
        }
        .unwrap());
    });
}

#[tauri::command]
fn play(p: State<'_, Player>, urls: Option<Vec<String>>, index: usize, at: f64) {
    p.send(Cmd::Play { urls, index, at })
}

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
    #[cfg(target_os = "linux")]
    if ["/proc/driver/nvidia", "/sys/module/nvidia"].iter().any(|p| std::path::Path::new(p).exists()) && std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        unsafe { std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1") }
    }
    tauri::Builder::default()
        .manage(Player::new())
        .manage(Server::default())
        .register_asynchronous_uri_scheme_protocol("art", |ctx, request, responder| {
            cover(ctx.app_handle().clone(), request, responder)
        })
        .setup(|app| {
            app.manage(media::start(app.handle()));
            if let Some(d) = art_dir(app.handle()) {
                std::thread::spawn(move || prune(&d, 200 << 20, 150 << 20));
            }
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

    #[test]
    fn prune_deletes_oldest_until_under_keep() {
        let dir = std::env::temp_dir().join(format!("lento-prune-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let t0 = std::time::SystemTime::now() - std::time::Duration::from_secs(100);
        for i in 0..4u64 {
            let f = std::fs::File::create(dir.join(format!("f{i}"))).unwrap();
            (&f).write_all(&[0; 10]).unwrap();
            f.set_modified(t0 + std::time::Duration::from_secs(i * 10)).unwrap();
        }
        let names = || {
            let mut v: Vec<_> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
            v.sort();
            v
        };
        super::prune(&dir, 30, 20);
        assert_eq!(names(), ["f2", "f3"]);
        super::prune(&dir, 30, 20);
        assert_eq!(names(), ["f2", "f3"]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    fn fetch(url: &str, method: Option<&str>) -> Result<serde_json::Value, String> {
        tauri::async_runtime::block_on(super::fetch_json(url, "t", method)).map(|s| serde_json::from_str(&s).unwrap())
    }

    fn serve(raw: String) -> String {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            s.read(&mut [0; 4096]).unwrap();
            s.write_all(raw.as_bytes()).unwrap();
        });
        url
    }

    fn reply(raw: String) -> Result<serde_json::Value, String> {
        fetch(&serve(raw), None)
    }

    #[test]
    fn the_page_receives_parsed_json() {
        use tauri::test::{INVOKE_KEY, get_ipc_response, mock_builder, mock_context, noop_assets};
        let body = r#"{"MediaContainer":{"size":2}}"#;
        let url = serve(format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len()));
        let app = mock_builder().invoke_handler(tauri::generate_handler![super::plex]).build(mock_context(noop_assets())).unwrap();
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
        let got = get_ipc_response(
            &webview,
            tauri::webview::InvokeRequest {
                cmd: "plex".into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: "tauri://localhost".parse().unwrap(),
                body: tauri::ipc::InvokeBody::Json(serde_json::json!({ "url": url, "token": "t" })),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.to_string(),
            },
        )
        .unwrap();
        assert!(matches!(got, tauri::ipc::InvokeResponseBody::Json(_)), "sent as JSON, not as bytes");
        assert_eq!(got.deserialize::<serde_json::Value>().unwrap()["MediaContainer"]["size"], 2);
    }

    #[test]
    fn a_text_reply_comes_back_as_a_string() {
        let body = "[00:01.00]hi";
        let raw = format!("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: {}\r\n\r\n{body}", body.len());
        assert_eq!(reply(raw), Ok(serde_json::Value::String(body.into())));
    }

    #[test]
    fn an_html_reply_is_an_error() {
        let body = "<html></html>";
        let raw = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\n\r\n{body}", body.len());
        assert!(reply(raw).unwrap_err().contains("unexpected reply"));
    }

    #[test]
    fn plex_sends_the_method_asked_and_refuses_others() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/playlists/1", listener.local_addr().unwrap());
        let seen = std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut buf = [0; 4096];
            let n = s.read(&mut buf).unwrap();
            s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n").unwrap();
            String::from_utf8_lossy(&buf[..n]).split(' ').next().unwrap().to_string()
        });
        let r = fetch(&url, Some("DELETE"));
        assert_eq!(r, Ok(serde_json::Value::Null));
        assert_eq!(seen.join().unwrap(), "DELETE");
        let r = fetch(&url, Some("PATCH"));
        assert_eq!(r, Err("unsupported method PATCH".into()));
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
        let refused = fetch(&format!("http://127.0.0.1:{port}/"), None);
        assert_eq!(refused, Err("could not reach the server: Connection refused".into()));
    }
}
