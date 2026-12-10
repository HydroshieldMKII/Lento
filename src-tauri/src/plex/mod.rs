pub mod art;
pub mod proxy;
pub mod secret;
pub mod signin;

use std::hash::{BuildHasher, Hasher};
use std::path::Path;
use std::sync::{LazyLock, OnceLock};
use std::time::Duration;

pub use art::{Server, cached_art, cover, image_type, is_cover_of, key, prune_art};

const CONNECT: Duration = Duration::from_secs(5);
const TIMEOUT: Duration = Duration::from_secs(30);

static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder().connect_timeout(CONNECT).timeout(TIMEOUT).redirect(same_host()).build().expect("HTTP client")
});

static CLIENT_ID: OnceLock<String> = OnceLock::new();

pub static BLOCKING: LazyLock<reqwest::blocking::Client> = LazyLock::new(|| {
    reqwest::blocking::Client::builder().connect_timeout(CONNECT).timeout(TIMEOUT).redirect(same_host()).build().expect("HTTP client")
});

fn same_host() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|a| {
        let from = a.previous().first().cloned();
        let safe = from.is_some_and(|f| f.host_str() == a.url().host_str() && (f.scheme() == "http" || a.url().scheme() == "https"));
        if safe && a.previous().len() < 10 { a.follow() } else { a.stop() }
    })
}

pub fn set_client_id(id: String) {
    let _ = CLIENT_ID.set(id);
}

pub fn load_client_id(dir: &Path) -> String {
    let file = dir.join("client-id");
    let saved = std::fs::read_to_string(&file).unwrap_or_default();
    let saved = saved.trim();
    if saved.len() == 32 && saved.bytes().all(|b| b.is_ascii_hexdigit()) {
        return saved.to_string();
    }
    let random = || std::collections::hash_map::RandomState::new().build_hasher().finish();
    let id = format!("{:016x}{:016x}", random(), random());
    let _ = std::fs::create_dir_all(dir).and_then(|()| std::fs::write(&file, &id));
    id
}

fn request(method: reqwest::Method, url: &str, token: &str) -> reqwest::RequestBuilder {
    let req = CLIENT
        .request(method, url)
        .header("X-Plex-Product", "Lento")
        .header("X-Plex-Client-Identifier", client_id())
        .header("X-Plex-Session-Identifier", client_id())
        .header("X-Plex-Device-Name", "Lento")
        .header("X-Plex-Platform", std::env::consts::OS)
        .header("X-Plex-Version", env!("CARGO_PKG_VERSION"));
    if token.is_empty() { req } else { req.header("X-Plex-Token", token) }
}

fn client_id() -> &'static str {
    CLIENT_ID.get().map_or("lento", String::as_str)
}

fn unreachable(e: &reqwest::Error) -> String {
    if e.is_timeout() {
        return "the server took too long to answer".into();
    }
    let mut cause: &dyn std::error::Error = e;
    while let Some(next) = cause.source() {
        cause = next;
    }
    let cause = cause.to_string();
    format!("could not reach the server: {}", cause.split(" (os error").next().unwrap_or_default())
}

#[cfg(test)]
fn serve(raw: impl Into<Vec<u8>>) -> String {
    use std::io::{Read, Write};
    let raw = raw.into();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        let (mut s, _) = listener.accept().unwrap();
        let _ = s.read(&mut [0; 4096]);
        s.write_all(&raw).unwrap();
    });
    url
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_client_id_is_made_once_per_data_folder() {
        let root = std::env::temp_dir().join(format!("lento-client-id-{}", std::process::id()));
        let (a, b) = (root.join("a"), root.join("b"));
        let id = load_client_id(&a);
        assert_eq!(id.len(), 32);
        assert!(id.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(id, load_client_id(&b));
        assert_eq!(load_client_id(&a), id);
        std::fs::write(b.join("client-id"), " \n").unwrap();
        let fresh = load_client_id(&b);
        assert_eq!(fresh.len(), 32);
        assert_eq!(load_client_id(&b), fresh);
        std::fs::write(b.join("client-id"), "not an id\u{7}").unwrap();
        let replaced = load_client_id(&b);
        assert!(replaced.len() == 32 && replaced.chars().all(|c| c.is_ascii_hexdigit()));
        assert_eq!(load_client_id(&b), replaced);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn requests_carry_the_client_id() {
        set_client_id("abc".into());
        let req = request(reqwest::Method::GET, "http://x/", "t").build().unwrap();
        for name in ["X-Plex-Client-Identifier", "X-Plex-Session-Identifier"] {
            assert_eq!(req.headers()[name], CLIENT_ID.get().unwrap().as_str());
        }
    }
}
