pub mod art;
pub mod proxy;
pub mod secret;
pub mod signin;

use std::hash::{BuildHasher, Hasher};
use std::path::Path;
use std::sync::{LazyLock, OnceLock};
use std::time::Duration;

pub use art::{Server, cached_art, cover, disk_art, image_type, is_cover_of, key, prune_art};

const CONNECT: Duration = Duration::from_secs(5);
const TIMEOUT: Duration = Duration::from_secs(30);
const TOTAL: Duration = Duration::from_secs(120);

static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .connect_timeout(CONNECT)
        .read_timeout(TIMEOUT)
        .timeout(TOTAL)
        .redirect(same_host())
        .build()
        .expect("HTTP client")
});

static SESSION: LazyLock<String> = LazyLock::new(random_id);

static CLIENT_ID: OnceLock<String> = OnceLock::new();

pub static BLOCKING: LazyLock<reqwest::blocking::Client> = LazyLock::new(|| {
    reqwest::blocking::Client::builder().connect_timeout(CONNECT).timeout(TIMEOUT).redirect(same_host()).build().expect("HTTP client")
});

fn same_host() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|a| {
        let from = a.previous().first().cloned();
        let safe = from.is_some_and(|f| {
            f.host_str() == a.url().host_str()
                && f.port_or_known_default() == a.url().port_or_known_default()
                && (f.scheme() == "http" || a.url().scheme() == "https")
        });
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
    let id = random_id();
    if let Err(e) = std::fs::create_dir_all(dir).and_then(|()| std::fs::write(&file, &id)) {
        crate::log::log(format!("could not save the client id, this launch gets a new one: {e}"));
    }
    id
}

fn random_id() -> String {
    let random = || std::collections::hash_map::RandomState::new().build_hasher().finish();
    format!("{:016x}{:016x}", random(), random())
}

fn request(method: reqwest::Method, url: &str, token: &str) -> reqwest::RequestBuilder {
    let req = CLIENT
        .request(method, url)
        .header("X-Plex-Product", "Lento")
        .header("X-Plex-Client-Identifier", client_id())
        .header("X-Plex-Session-Identifier", SESSION.as_str())
        .header("X-Plex-Device-Name", "Lento")
        .header("X-Plex-Platform", std::env::consts::OS)
        .header("X-Plex-Version", env!("CARGO_PKG_VERSION"));
    if token.is_empty() { req } else { req.header("X-Plex-Token", token) }
}

fn client_id() -> &'static str {
    CLIENT_ID.get().map_or("lento", String::as_str)
}

fn unreachable(e: &reqwest::Error, who: &str) -> String {
    if e.is_timeout() {
        return format!("{who} took too long to answer");
    }
    let mut cause: &dyn std::error::Error = e;
    while let Some(next) = cause.source() {
        cause = next;
    }
    let cause = cause.to_string();
    format!("could not reach {who}: {}", cause.split(" (os error").next().unwrap_or_default())
}

#[cfg(test)]
fn use_test_client_id() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| set_client_id("abc".into()));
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
    fn requests_carry_the_client_id_and_a_session_of_their_own() {
        use_test_client_id();
        let req = request(reqwest::Method::GET, "http://x/", "t").build().unwrap();
        assert_eq!(req.headers()["X-Plex-Client-Identifier"], "abc");
        let session = req.headers()["X-Plex-Session-Identifier"].to_str().unwrap();
        assert_ne!(session, "abc");
        assert_eq!(session.len(), 32);
        let again = request(reqwest::Method::GET, "http://x/", "t").build().unwrap();
        assert_eq!(again.headers()["X-Plex-Session-Identifier"], session);
    }

    #[test]
    fn a_client_id_that_cannot_be_saved_is_logged() {
        let root = std::env::temp_dir().join(format!("lento-client-id-file-{}", std::process::id()));
        std::fs::write(&root, b"x").unwrap();
        assert_eq!(load_client_id(&root).len(), 32);
        assert!(crate::log::logs().iter().any(|l| l.text.contains("could not save the client id")));
        std::fs::remove_file(root).unwrap();
    }
}
