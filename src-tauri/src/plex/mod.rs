pub mod art;
pub mod proxy;

use std::sync::LazyLock;
use std::time::Duration;

pub use art::{Server, cached_art, cover, image_type, is_cover_of, key, prune_art};

const CONNECT: Duration = Duration::from_secs(5);
const TIMEOUT: Duration = Duration::from_secs(30);

static CLIENT: LazyLock<reqwest::Client> =
    LazyLock::new(|| reqwest::Client::builder().connect_timeout(CONNECT).timeout(TIMEOUT).build().expect("HTTP client"));

pub static BLOCKING: LazyLock<reqwest::blocking::Client> =
    LazyLock::new(|| reqwest::blocking::Client::builder().connect_timeout(CONNECT).timeout(TIMEOUT).build().expect("HTTP client"));

fn request(method: reqwest::Method, url: &str, token: &str) -> reqwest::RequestBuilder {
    CLIENT
        .request(method, url)
        .header("X-Plex-Token", token)
        .header("X-Plex-Product", "Lento")
        .header("X-Plex-Client-Identifier", "lento")
        .header("X-Plex-Session-Identifier", "lento")
        .header("X-Plex-Device-Name", "Lento")
        .header("X-Plex-Platform", std::env::consts::OS)
        .header("X-Plex-Version", env!("CARGO_PKG_VERSION"))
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
