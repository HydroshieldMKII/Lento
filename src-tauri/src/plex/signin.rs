use reqwest::Method;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use super::{client_id, request, unreachable};

const PLEX: &str = "https://plex.tv";
const UNEXPECTED: &str = "unexpected reply from plex.tv";

#[derive(Serialize, Debug)]
pub struct Pin {
    id: u64,
    code: String,
    url: String,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct Found {
    name: String,
    token: String,
    uris: Vec<String>,
}

#[tauri::command]
pub async fn signin_start() -> Result<Pin, String> {
    let pin = start(PLEX).await?;
    let open = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    let url = pin.url.clone();
    std::thread::spawn(move || open_browser(open, &url));
    Ok(pin)
}

fn open_browser(program: &str, url: &str) {
    match std::process::Command::new(program).arg(url).status() {
        Ok(s) if s.success() => {}
        Ok(s) => crate::log::log(format!("could not open the browser: {program} {s}")),
        Err(e) => crate::log::log(format!("could not open the browser: {program}: {e}")),
    }
}

#[tauri::command]
pub async fn signin_check(id: u64, code: String) -> Result<Option<Vec<Found>>, String> {
    check(PLEX, id, &code).await
}

fn is_code(code: &str) -> bool {
    !code.is_empty() && code.bytes().all(|b| b.is_ascii_alphanumeric())
}

async fn ask<T: DeserializeOwned>(method: Method, url: &str, token: &str) -> Result<T, String> {
    let reply = request(method, url, token).header("Accept", "application/json").send().await.map_err(|e| unreachable(&e, "plex.tv"))?;
    if !reply.status().is_success() {
        return Err(format!("plex.tv answered {}", reply.status()));
    }
    let text = reply.text().await.map_err(|e| unreachable(&e, "plex.tv"))?;
    serde_json::from_str(&text).map_err(|_| UNEXPECTED.to_string())
}

async fn start(base: &str) -> Result<Pin, String> {
    #[derive(Deserialize)]
    struct Reply {
        id: u64,
        code: String,
    }
    let r: Reply = ask(Method::POST, &format!("{}/api/v2/pins?strong=true", base.trim_end_matches('/')), "").await?;
    if !is_code(&r.code) {
        return Err(UNEXPECTED.into());
    }
    let url = format!("https://app.plex.tv/auth#?clientID={}&code={}&context%5Bdevice%5D%5Bproduct%5D=Lento", client_id(), r.code);
    Ok(Pin { id: r.id, code: r.code, url })
}

async fn check(base: &str, id: u64, code: &str) -> Result<Option<Vec<Found>>, String> {
    #[derive(Deserialize)]
    struct Reply {
        #[serde(rename = "authToken")]
        token: Option<String>,
    }
    if !is_code(code) {
        return Err("not a sign-in code".into());
    }
    let base = base.trim_end_matches('/');
    let r: Reply = ask(Method::GET, &format!("{base}/api/v2/pins/{id}?code={code}"), "").await?;
    match r.token.filter(|t| !t.is_empty()) {
        Some(token) => servers(base, &token).await.map(Some),
        None => Ok(None),
    }
}

async fn servers(base: &str, token: &str) -> Result<Vec<Found>, String> {
    #[derive(Deserialize, Default)]
    #[serde(default, rename_all = "camelCase")]
    struct Resource {
        name: String,
        provides: String,
        owned: bool,
        public_address_matches: bool,
        access_token: Option<String>,
        connections: Vec<Connection>,
    }
    #[derive(Deserialize, Default)]
    #[serde(default)]
    struct Connection {
        uri: String,
        local: bool,
        relay: bool,
    }
    let list: Vec<Resource> = ask(Method::GET, &format!("{base}/api/v2/resources?includeHttps=1&includeRelay=1"), token).await?;
    Ok(list
        .into_iter()
        .filter(|r| r.provides.split(',').any(|p| p.trim() == "server"))
        .filter_map(|mut r| {
            let trusted = r.owned || r.public_address_matches;
            r.connections.retain(|c| !c.uri.starts_with("http://") || (c.local && trusted));
            r.connections.sort_by_key(|c| (c.relay, c.uri.starts_with("http://"), !c.local));
            let uris = r.connections.into_iter().map(|c| c.uri).collect();
            Some(Found { name: r.name, token: r.access_token.filter(|t| !t.is_empty())?, uris })
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};

    use super::super::{serve, use_test_client_id};
    use super::*;

    fn block<T>(f: impl Future<Output = T>) -> T {
        tauri::async_runtime::block_on(f)
    }

    fn json(body: &str) -> String {
        format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
    }

    fn listen(replies: Vec<String>) -> (String, std::thread::JoinHandle<Vec<String>>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        let seen = std::thread::spawn(move || {
            replies
                .into_iter()
                .map(|reply| {
                    let (mut s, _) = listener.accept().unwrap();
                    let mut buf = [0; 4096];
                    let n = s.read(&mut buf).unwrap();
                    s.write_all(reply.as_bytes()).unwrap();
                    String::from_utf8_lossy(&buf[..n]).to_ascii_lowercase()
                })
                .collect()
        });
        (url, seen)
    }

    const RESOURCES: &str = r#"[
        {"name":"TV","provides":"client,player","accessToken":"p","connections":[{"uri":"http://tv","local":true,"relay":false}]},
        {"name":"Home","provides":"server","owned":true,"accessToken":"s","connections":[
            {"uri":"https://relay","local":false,"relay":true},
            {"uri":"https://remote","local":false,"relay":false},
            {"uri":"http://local","local":true,"relay":false},
            {"uri":"https://local","local":true,"relay":false}
        ]}
    ]"#;

    #[test]
    fn a_pin_is_created_and_its_url_names_the_client() {
        use_test_client_id();
        let (base, seen) = listen(vec![json(r#"{"id":42,"code":"abc123","other":1}"#)]);
        let pin = block(start(&base)).unwrap();
        assert_eq!((pin.id, pin.code.as_str()), (42, "abc123"));
        let want = format!("https://app.plex.tv/auth#?clientID={}&code=abc123&context%5Bdevice%5D%5Bproduct%5D=Lento", client_id());
        assert_eq!(pin.url, want);
        let sent = &seen.join().unwrap()[0];
        assert!(sent.starts_with("post /api/v2/pins?strong=true "), "{sent}");
        assert!(!sent.contains("x-plex-token"), "no token before sign-in");
        assert!(sent.contains("accept: application/json"));
        let odd = block(start(&serve(json(r#"{"id":1,"code":"a&b"}"#))));
        assert_eq!(odd.unwrap_err(), UNEXPECTED);
    }

    #[test]
    fn a_browser_that_cannot_open_is_logged() {
        open_browser("lento-no-such-opener", "https://x");
        assert!(crate::log::logs().iter().any(|l| l.text.contains("could not open the browser: lento-no-such-opener")));
        open_browser("false", "https://x");
        assert!(crate::log::logs().iter().any(|l| l.text.contains("could not open the browser: false")));
    }

    #[test]
    fn an_unclaimed_pin_gives_nothing() {
        assert_eq!(block(check(&serve(json(r#"{"id":42,"authToken":null}"#)), 42, "abc")), Ok(None));
        assert_eq!(block(check(&serve(json(r#"{"id":42}"#)), 42, "abc")), Ok(None));
        let gone = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        assert_eq!(block(check(&serve(gone), 42, "abc")), Err("plex.tv answered 404 Not Found".into()));
        assert_eq!(block(check(&serve(json("<html>")), 42, "abc")), Err(UNEXPECTED.into()));
        assert_eq!(block(check("http://127.0.0.1:1/", 42, "a/b")), Err("not a sign-in code".into()));
    }

    #[test]
    fn a_claimed_pin_gives_the_servers() {
        let (base, seen) = listen(vec![json(r#"{"id":42,"authToken":"tok"}"#), json(RESOURCES)]);
        let found = block(check(&base, 42, "abc")).unwrap().unwrap();
        assert_eq!(found.iter().map(|f| (f.name.as_str(), f.token.as_str())).collect::<Vec<_>>(), [("Home", "s")]);
        let sent = seen.join().unwrap();
        assert!(sent[0].starts_with("get /api/v2/pins/42?code=abc "), "{}", sent[0]);
        assert!(sent[1].starts_with("get /api/v2/resources?includehttps=1&includerelay=1 "), "{}", sent[1]);
        assert!(sent[1].contains("x-plex-token: tok"));
    }

    #[test]
    fn only_servers_are_listed_direct_https_first_then_local_http_then_relay() {
        let found = block(servers(serve(json(RESOURCES)).trim_end_matches('/'), "tok")).unwrap();
        let uris = ["https://local", "https://remote", "http://local", "https://relay"].map(String::from).to_vec();
        assert_eq!(found, [Found { name: "Home".into(), token: "s".into(), uris }]);
        let plain = r#"[{"name":"Away","provides":"server","owned":true,"accessToken":"s","connections":[
            {"uri":"http://remote","local":false,"relay":false},{"uri":"http://lan","local":true,"relay":false}]}]"#;
        let kept = block(servers(serve(json(plain)).trim_end_matches('/'), "tok")).unwrap();
        assert_eq!(kept[0].uris, ["http://lan"], "a plain http address that is not local would send the token in the clear");
        let shared = r#"[{"name":"Friend","provides":"server","owned":false,"publicAddressMatches":false,"accessToken":"s","connections":[
            {"uri":"http://10.0.0.2:32400","local":true,"relay":false},{"uri":"https://friend","local":false,"relay":false}]}]"#;
        let theirs = block(servers(serve(json(shared)).trim_end_matches('/'), "tok")).unwrap();
        assert_eq!(theirs[0].uris, ["https://friend"], "a shared server's private address may be someone else's host");
        let same_network = shared.replace("\"publicAddressMatches\":false", "\"publicAddressMatches\":true");
        let near = block(servers(serve(json(&same_network)).trim_end_matches('/'), "tok")).unwrap();
        assert_eq!(near[0].uris, ["https://friend", "http://10.0.0.2:32400"]);
        let tokenless = r#"[{"name":"Shared","provides":"server","connections":[]}]"#;
        assert_eq!(block(servers(serve(json(tokenless)).trim_end_matches('/'), "tok")), Ok(vec![]));
    }
}
