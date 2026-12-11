use super::{request, unreachable};

#[tauri::command]
pub async fn plex(url: String, token: String, method: Option<String>) -> Result<tauri::ipc::Response, String> {
    let body = fetch_json(&url, &token, method.as_deref())
        .await
        .inspect_err(|e| crate::log::log(format!("plex {}: {e}", url.split('?').next().unwrap_or_default())))?;
    Ok(tauri::ipc::Response::new(body))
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
    let reply = request(method, url, token).header("Accept", "application/json").send().await.map_err(|e| unreachable(&e, "the server"))?;
    match reply.status() {
        s if s.is_success() => {}
        reqwest::StatusCode::UNAUTHORIZED => return Err("the server refused the token".into()),
        s => return Err(format!("the server answered {s}")),
    }
    let plain = reply.headers().get("content-type").and_then(|v| v.to_str().ok()).is_some_and(|t| {
        matches!(t.split(';').next().unwrap_or("").trim().to_ascii_lowercase().as_str(), "text/plain" | "application/octet-stream")
    });
    let text = reply
        .text()
        .await
        .map_err(|e| if e.is_timeout() { unreachable(&e, "the server") } else { "the server reply was cut off".into() })?;
    if text.trim().is_empty() {
        return Ok("null".into());
    }
    if plain {
        return serde_json::to_string(&text).map_err(|e| e.to_string());
    }
    serde_json::from_str::<serde::de::IgnoredAny>(&text).map_err(|e| format!("unexpected reply from the server: {e}"))?;
    Ok(text)
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};

    use super::super::serve;

    fn fetch(url: &str, method: Option<&str>) -> Result<serde_json::Value, String> {
        tauri::async_runtime::block_on(super::fetch_json(url, "t", method)).map(|s| serde_json::from_str(&s).unwrap())
    }

    fn reply(raw: String) -> Result<serde_json::Value, String> {
        fetch(&serve(raw), None)
    }

    fn ok(kind: &str, body: &str) -> String {
        format!("HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {}\r\n\r\n{body}", body.len())
    }

    #[test]
    fn the_page_receives_parsed_json() {
        use tauri::test::{INVOKE_KEY, get_ipc_response, mock_builder, mock_context, noop_assets};
        let url = serve(ok("application/json", r#"{"MediaContainer":{"size":2}}"#));
        let app = mock_builder().invoke_handler(tauri::generate_handler![super::plex]).build(mock_context(noop_assets())).unwrap();
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", tauri::WebviewUrl::default()).build().unwrap();
        let got = get_ipc_response(
            &webview,
            tauri::webview::InvokeRequest {
                cmd: "plex".into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: "tauri://localhost".parse().unwrap(),
                body: tauri::ipc::InvokeBody::Json(serde_json::json!({ "url": url, "token": "t" })),
                headers: tauri::http::HeaderMap::default(),
                invoke_key: INVOKE_KEY.to_string(),
            },
        )
        .unwrap();
        assert!(matches!(got, tauri::ipc::InvokeResponseBody::Json(_)), "sent as JSON, not as bytes");
        assert_eq!(got.deserialize::<serde_json::Value>().unwrap()["MediaContainer"]["size"], 2);
    }

    #[test]
    fn a_text_reply_comes_back_as_a_string() {
        assert_eq!(reply(ok("text/plain", "[00:01.00]hi")), Ok(serde_json::Value::String("[00:01.00]hi".into())));
        assert_eq!(reply(ok("application/octet-stream; x=1", "raw")), Ok(serde_json::Value::String("raw".into())));
    }

    #[test]
    fn the_token_does_not_follow_a_redirect_to_another_host() {
        let elsewhere = serve(ok("application/json", "{}")).replace("127.0.0.1", "localhost");
        let moved = serve(format!("HTTP/1.1 302 Found\r\nLocation: {elsewhere}\r\nContent-Length: 0\r\n\r\n"));
        assert_eq!(fetch(&moved, None), Err("the server answered 302 Found".into()));
    }

    #[test]
    fn the_token_does_not_follow_a_redirect_to_another_port() {
        let other_port = serve(ok("application/json", "{}"));
        let moved = serve(format!("HTTP/1.1 302 Found\r\nLocation: {other_port}\r\nContent-Length: 0\r\n\r\n"));
        assert_eq!(fetch(&moved, None), Err("the server answered 302 Found".into()));
    }

    #[test]
    fn an_html_reply_is_an_error() {
        assert!(reply(ok("text/html", "<html></html>")).unwrap_err().contains("unexpected reply"));
    }

    #[test]
    fn plex_sends_the_method_asked_and_refuses_others() {
        for method in ["DELETE", "PUT", "POST", "GET"] {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let url = format!("http://{}/playlists/1", listener.local_addr().unwrap());
            let seen = std::thread::spawn(move || {
                let (mut s, _) = listener.accept().unwrap();
                let mut buf = [0; 4096];
                let n = s.read(&mut buf).unwrap();
                s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n").unwrap();
                String::from_utf8_lossy(&buf[..n]).split(' ').next().unwrap().to_string()
            });
            assert_eq!(fetch(&url, Some(method)), Ok(serde_json::Value::Null));
            assert_eq!(seen.join().unwrap(), method);
        }
        assert_eq!(fetch("http://127.0.0.1:1/", Some("PATCH")), Err("unsupported method PATCH".into()));
    }

    #[test]
    fn errors_read_as_words() {
        let http = |head: &str| format!("HTTP/1.1 {head}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        assert_eq!(reply(http("401 Unauthorized")), Err("the server refused the token".into()));
        assert_eq!(reply(http("503 Service Unavailable")), Err("the server answered 503 Service Unavailable".into()));
        let html = "HTTP/1.1 200 OK\r\nContent-Length: 6\r\nConnection: close\r\n\r\n<html>";
        assert!(reply(html.into()).unwrap_err().starts_with("unexpected reply from the server: "));
        assert_eq!(reply(http("200 OK")), Ok(serde_json::Value::Null));
        let cut = "HTTP/1.1 200 OK\r\nContent-Length: 100\r\nConnection: close\r\n\r\n{\"a\"";
        assert_eq!(reply(cut.into()), Err("the server reply was cut off".into()));

        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let refused = fetch(&format!("http://127.0.0.1:{port}/"), None);
        assert_eq!(refused, Err("could not reach the server: Connection refused".into()));
    }
}
