use std::io::Write;
use std::time::{Duration, SystemTime};

use super::super::serve;
use super::{cover_bytes, fetch_cached, image_type, is_cover_of, key, prune, reply};

fn temp(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("lento-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    dir
}

fn png(len: usize) -> Vec<u8> {
    let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", len + 4);
    [head.as_bytes(), b"\x89PNG", &vec![b'x'; len]].concat()
}

#[test]
fn prune_deletes_oldest_until_under_keep() {
    let dir = temp("prune");
    std::fs::create_dir_all(&dir).unwrap();
    let t0 = SystemTime::now() - Duration::from_secs(100);
    for i in 0..4u64 {
        let f = std::fs::File::create(dir.join(format!("f{i}"))).unwrap();
        (&f).write_all(&[0; 10]).unwrap();
        f.set_modified(t0 + Duration::from_secs(i * 10)).unwrap();
    }
    let names = || {
        let mut v: Vec<_> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        v.sort();
        v
    };
    prune(&dir, 30, 20);
    assert_eq!(names(), ["f2", "f3"]);
    prune(&dir, 30, 20);
    assert_eq!(names(), ["f2", "f3"]);
    std::fs::remove_dir_all(&dir).unwrap();
    prune(&dir, 0, 0);
}

#[test]
fn cache_keys_and_image_types_are_stable() {
    assert_eq!(key("x"), "af63f54c86021707");
    assert_eq!(key(""), "cbf29ce484222325");
    assert_eq!(image_type(b"\x89PNG\r\n"), "png");
    assert_eq!(image_type(b"\xff\xd8\xff"), "jpeg");
}

#[test]
fn covers_only_from_the_configured_server() {
    let s = "http://10.0.0.2:32400";
    assert!(is_cover_of(s, "http://10.0.0.2:32400/photo/:/transcode?width=104&url=%2Fa"));
    assert!(!is_cover_of(s, "http://10.0.0.2:32400/library/sections"), "only photo transcodes");
    assert!(!is_cover_of(s, "http://10.0.0.2:32400.evil.test/photo/:/transcode?x"), "host suffix");
    assert!(!is_cover_of(s, "http://10.0.0.2:32400@evil.test/photo/:/transcode?x"), "userinfo trick");
    assert!(!is_cover_of(s, "https://evil.test/photo/:/transcode?u=http://10.0.0.2:32400"));
}

#[test]
fn a_cover_is_downloaded_once_then_read_from_disk() {
    let dir = temp("art");
    let url = format!("{}photo/:/transcode?w=1", serve(png(3)));
    let block = |f| tauri::async_runtime::block_on(f);
    let first = block(fetch_cached(Some(dir.clone()), &url, "t")).unwrap();
    assert_eq!(image_type(&first), "png");
    let file = dir.join(key(&url));
    assert_eq!(std::fs::read(&file).unwrap(), first, "kept on disk");
    let old = SystemTime::now() - Duration::from_secs(3600);
    std::fs::File::options().write(true).open(&file).unwrap().set_modified(old).unwrap();
    assert_eq!(block(fetch_cached(Some(dir.clone()), &url, "t")).unwrap(), first, "the server is gone: served from disk");
    assert!(std::fs::metadata(&file).unwrap().modified().unwrap() > old, "a hit marks the cover as recently used");
    assert!(std::fs::read_dir(&dir).unwrap().all(|e| !e.unwrap().file_name().to_string_lossy().ends_with(".part")));
    std::fs::remove_dir_all(&dir).unwrap();
    let missing = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_string();
    assert!(block(fetch_cached(None, &serve(missing), "t")).unwrap_err().contains("404"));
}

#[test]
fn the_cover_protocol_serves_only_the_configured_server() {
    let block = |f| tauri::async_runtime::block_on(f);
    let base = serve(png(2));
    let server = Some((base.trim_end_matches('/').to_string(), "t".to_string()));
    let ask = |u: &str| {
        format!("art://localhost/cover?u={}", tauri::Url::parse(u).map(|u| u.to_string()).unwrap().replace('&', "%26").replace('?', "%3F"))
    };
    let good = format!("{base}photo/:/transcode?w=1");
    let (good, evil) = (ask(&good), ask("http://evil.test/photo/:/transcode?x"));
    assert_eq!(block(cover_bytes(None, None, &good)), None, "no server yet");
    assert_eq!(block(cover_bytes(None, server.clone(), "art://localhost/cover")), None, "no url");
    assert_eq!(block(cover_bytes(None, server.clone(), &evil)), None);
    assert_eq!(block(cover_bytes(None, server, &good)).map(|b| image_type(&b)), Some("png"));
}

#[test]
fn replies_name_the_image_type_or_404() {
    let ok = reply(Some(b"\x89PNG..".to_vec()));
    assert_eq!((ok.status().as_u16(), ok.headers()["Content-Type"].to_str().unwrap()), (200, "image/png"));
    assert!(ok.headers()["Cache-Control"].to_str().unwrap().contains("immutable"));
    assert_eq!(reply(Some(vec![0xff])).headers()["Content-Type"], "image/jpeg");
    assert_eq!(reply(None).status().as_u16(), 404);
}
