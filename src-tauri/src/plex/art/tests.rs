use std::future::Future;
use std::io::Write;
use std::time::{Duration, SystemTime};

use super::super::serve;
use super::{FETCH_LIMIT, art_request, cover_bytes, fetch_cached, image_type, is_cover_of, key, prune, prune_due, reply, temp_name};

fn temp(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("lento-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    dir
}

fn ok(body: &[u8]) -> Vec<u8> {
    [format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len()).as_bytes(), body].concat()
}

fn written(f: &std::path::Path, want: &[u8]) -> bool {
    (0..500).any(|_| {
        std::thread::sleep(Duration::from_millis(10));
        std::fs::read(f).ok().as_deref() == Some(want)
    })
}

fn png(len: usize) -> Vec<u8> {
    ok(&[b"\x89PNG", &vec![b'x'; len][..]].concat())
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
    assert_eq!(image_type(b"\x89PNG\r\n"), Some("png"));
    assert_eq!(image_type(b"\xff\xd8\xff"), Some("jpeg"));
    assert_eq!(image_type(b"GIF89a"), Some("gif"));
    assert_eq!(image_type(b"RIFF\0\0\0\0WEBPVP8 "), Some("webp"));
    assert_eq!(image_type(b"RIFF\0\0\0\0WAVE"), None);
    assert_eq!(image_type(b"<html>"), None);
    assert_eq!(image_type(b""), None);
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
    assert_eq!(image_type(&first), Some("png"));
    let file = dir.join(key(&url));
    assert!(written(&file, &first), "kept on disk");
    let set = |t| std::fs::File::options().write(true).open(&file).unwrap().set_modified(t).unwrap();
    let recent = SystemTime::now() - Duration::from_secs(3600);
    set(recent);
    assert_eq!(block(fetch_cached(Some(dir.clone()), &url, "t")).unwrap(), first, "the server is gone: served from disk");
    assert_eq!(std::fs::metadata(&file).unwrap().modified().unwrap(), recent, "a recent cover is not rewritten on every hit");
    let old = SystemTime::now() - Duration::from_hours(48);
    set(old);
    assert_eq!(block(fetch_cached(Some(dir.clone()), &url, "t")).unwrap(), first);
    assert!(std::fs::metadata(&file).unwrap().modified().unwrap() > old, "an old hit marks the cover as recently used");
    assert!(std::fs::read_dir(&dir).unwrap().all(|e| !e.unwrap().file_name().to_string_lossy().ends_with(".part")));
    std::fs::remove_dir_all(&dir).unwrap();
    let missing = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_string();
    assert!(block(fetch_cached(None, &serve(missing), "t")).unwrap_err().contains("404"));
}

#[test]
fn a_reply_that_is_not_an_image_is_not_cached() {
    let dir = temp("not-image");
    let block = |f| tauri::async_runtime::block_on(f);
    for body in [&b"<html>error</html>"[..], b""] {
        let url = format!("{}photo/:/transcode?w=1", serve(ok(body)));
        assert_eq!(tauri::async_runtime::block_on(fetch_cached(Some(dir.clone()), &url, "t")), Err("not an image".into()));
    }
    assert!(!dir.exists(), "nothing written");
    let url = format!("{}photo/:/transcode?w=1", serve(ok(b"\xff\xd8\xff\xe0")));
    assert!(block(fetch_cached(Some(dir.clone()), &url, "t")).is_ok());
    assert!(written(&dir.join(key(&url)), b"\xff\xd8\xff\xe0"));
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_cached_file_that_is_not_an_image_is_fetched_again() {
    let dir = temp("bad-cache");
    let block = |f| tauri::async_runtime::block_on(f);
    std::fs::create_dir_all(&dir).unwrap();
    let url = format!("{}photo/:/transcode?w=1", serve(png(3)));
    std::fs::write(dir.join(key(&url)), b"<html>").unwrap();
    let got = block(fetch_cached(Some(dir.clone()), &url, "t")).unwrap();
    assert_eq!(image_type(&got), Some("png"));
    assert!(written(&dir.join(key(&url)), &got));
    let missing = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
    let gone = format!("{}photo/:/transcode?w=2", serve(missing));
    std::fs::write(dir.join(key(&gone)), b"").unwrap();
    assert!(block(fetch_cached(Some(dir.clone()), &gone, "t")).is_err());
    assert!(!dir.join(key(&gone)).exists(), "the bad copy is dropped");
    std::fs::remove_dir_all(&dir).unwrap();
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
    assert_eq!(block(cover_bytes(None, server, &good)).and_then(|b| image_type(&b)), Some("png"));
}

#[test]
fn replies_name_the_image_type_or_404() {
    let ok = reply(Some(b"\x89PNG..".to_vec()));
    assert_eq!((ok.status().as_u16(), ok.headers()["Content-Type"].to_str().unwrap()), (200, "image/png"));
    assert!(ok.headers()["Cache-Control"].to_str().unwrap().contains("immutable"));
    assert!(ok.headers().get("Access-Control-Allow-Origin").is_none());
    assert_eq!(reply(Some(vec![0xff])).headers()["Content-Type"], "image/jpeg");
    assert_eq!(reply(None).status().as_u16(), 404);
}

#[test]
fn temp_names_carry_the_process_and_pruning_comes_every_200_writes() {
    let name = temp_name(std::path::Path::new("/c/abc"), 7);
    assert_eq!(name.file_name().unwrap().to_str().unwrap(), format!("abc.{}.7.part", std::process::id()));
    assert_eq!((0..1000).filter(|n| prune_due(*n)).collect::<Vec<_>>(), [199, 399, 599, 799, 999]);
}

#[test]
fn at_most_eight_covers_are_fetched_at_once() {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}/", listener.local_addr().unwrap());
    let (open, most) = (Arc::new(AtomicUsize::new(0)), Arc::new(AtomicUsize::new(0)));
    let (o, m) = (open, most.clone());
    std::thread::spawn(move || {
        for _ in 0..20 {
            let (mut s, _) = listener.accept().unwrap();
            let (o, m) = (o.clone(), m.clone());
            std::thread::spawn(move || {
                use std::io::Read;
                m.fetch_max(o.fetch_add(1, SeqCst) + 1, SeqCst);
                let _ = s.read(&mut [0; 4096]);
                std::thread::sleep(Duration::from_millis(150));
                let _ = s.write_all(&png(3));
                o.fetch_sub(1, SeqCst);
            });
        }
    });
    let tasks: Vec<_> = (0..20)
        .map(|i| {
            let url = format!("{base}photo/:/transcode?w={i}");
            tauri::async_runtime::spawn(async move { fetch_cached(None, &url, "t").await })
        })
        .collect();
    for t in tasks {
        assert!(tauri::async_runtime::block_on(t).unwrap().is_ok());
    }
    let most = most.load(SeqCst);
    assert!((2..=8).contains(&most), "{most} at once");
}

#[test]
fn a_cover_gives_up_its_fetch_slot_long_before_other_requests_time_out() {
    let req = art_request("http://10.0.0.2:32400/photo/:/transcode?x=1", "t").build().unwrap();
    assert_eq!(req.timeout(), Some(&FETCH_LIMIT));
    assert!(FETCH_LIMIT < super::super::TOTAL);
}

#[test]
fn the_newest_cover_waiting_gets_the_next_free_fetch_slot() {
    let gate: &'static super::Gate = Box::leak(Box::new(super::Gate::new(1)));
    let order: &'static std::sync::Mutex<Vec<&str>> = Box::leak(Box::default());
    let first = tauri::async_runtime::block_on(gate.take());
    let waiter = |name: &'static str| {
        tauri::async_runtime::spawn(async move {
            let _slot = gate.take().await;
            order.lock().unwrap().push(name);
        })
    };
    let old = waiter("scrolled away");
    std::thread::sleep(Duration::from_millis(50));
    let new = waiter("on screen");
    std::thread::sleep(Duration::from_millis(50));
    drop(first);
    tauri::async_runtime::block_on(async {
        old.await.unwrap();
        new.await.unwrap();
    });
    assert_eq!(*order.lock().unwrap(), ["on screen", "scrolled away"]);
    drop(tauri::async_runtime::block_on(gate.take()));
}

#[test]
fn a_waiting_cover_dropped_after_its_turn_came_passes_the_slot_on() {
    let gate = super::Gate::new(1);
    let first = tauri::async_runtime::block_on(gate.take());
    let mut waiting = Box::pin(gate.take());
    let mut cx = std::task::Context::from_waker(std::task::Waker::noop());
    assert!(waiting.as_mut().poll(&mut cx).is_pending());
    drop(first);
    drop(waiting);
    assert!(Box::pin(gate.take()).as_mut().poll(&mut cx).is_ready(), "the slot was lost");
}
