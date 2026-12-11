use std::io::{Read, Seek, SeekFrom};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
use std::thread;
use std::time::{Duration, Instant};

use symphonia::core::io::MediaSource;

use super::super::Shared;
use super::super::decode::{next_samples, open_decoder};
use super::super::download::{Cache, Dl, Reader, download};
use super::{decode_all, pcm24, serve, serve_files, until, wav};

#[test]
fn streams_before_download_ends() {
    let (samples, data) = pcm24(96_000 * 2);
    let file = wav(96_000, 24, 2, &data);
    let half = file.len() / 2;
    let url = serve(file.len(), vec![(Duration::ZERO, file[..half].to_vec()), (Duration::from_millis(1500), file[half..].to_vec())]);
    let (sh, dl) = (Arc::new(Shared::default()), download(&url));
    until("half the file", || dl.buf.lock().unwrap().bytes.len() >= half);

    let t = Instant::now();
    let mut d = open_decoder(Box::new(Reader::new(&dl, &sh)), 0.0).unwrap();
    open_decoder(Box::new(Reader::new(&dl, &sh)), 0.25).unwrap();
    assert!(t.elapsed() < Duration::from_millis(500), "waited for the download: {:?}", t.elapsed());
    assert!(!dl.buf.lock().unwrap().done);
    assert_eq!(decode_all(&mut d), samples);
}

#[test]
fn command_interrupts_a_stalled_read() {
    let (sh, dl) = (Arc::new(Shared::default()), Arc::new(Dl::default()));
    let s = sh.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(50));
        s.cmds.store(1, SeqCst);
    });
    let t = Instant::now();
    assert!(Reader::new(&dl, &sh).read(&mut [0; 16]).is_err());
    assert!(t.elapsed() < Duration::from_millis(200), "{:?}", t.elapsed());
}

#[test]
fn failed_download_is_an_error() {
    let file = wav(44_100, 16, 2, &vec![0; 44_100 * 4]);
    let url = serve(file.len(), vec![(Duration::ZERO, file[..file.len() / 2].to_vec())]);
    let (sh, dl) = (Arc::new(Shared::default()), download(&url));
    let mut d = open_decoder(Box::new(Reader::new(&dl, &sh)), 0.0).unwrap();
    while next_samples(&mut d, &mut vec![]) {}
    let b = dl.buf.lock().unwrap();
    assert!(b.done && b.error.is_some(), "{:?}", b.error);
}

#[test]
fn a_refused_download_names_the_status_without_the_url() {
    let url = serve_files(vec![vec![]])[0].replace("0.wav", "9.wav");
    let dl = download(&format!("{url}?X-Plex-Token=secret"));
    until("the download to end", || dl.buf.lock().unwrap().done);
    let e = dl.buf.lock().unwrap().error.clone().unwrap();
    assert!(e.contains("404") && !e.contains("secret"), "{e}");
}

#[test]
fn reader_seeks_and_reports_its_length_once_done() {
    let sh = Arc::new(Shared::default());
    let dl = Arc::new(Dl::default());
    {
        let mut b = dl.buf.lock().unwrap();
        b.bytes = (0..10).collect();
    }
    let mut r = Reader::new(&dl, &sh);
    assert!(!r.is_seekable() && r.byte_len().is_none());
    dl.buf.lock().unwrap().done = true;
    assert!(r.is_seekable());
    assert_eq!(r.byte_len(), Some(10));
    assert_eq!(r.seek(SeekFrom::End(-3)).unwrap(), 7);
    assert_eq!(r.seek(SeekFrom::Current(-2)).unwrap(), 5);
    let mut two = [0; 2];
    assert_eq!(r.read(&mut two).unwrap(), 2);
    assert_eq!(two, [5, 6]);
    assert!(r.seek(SeekFrom::Current(-100)).is_err(), "before the start");
    r.seek(SeekFrom::Start(10)).unwrap();
    assert_eq!(r.read(&mut two).unwrap(), 0, "end of a finished download");
    dl.buf.lock().unwrap().error = Some("reset".into());
    assert_eq!(r.read(&mut two).unwrap_err().to_string(), "reset");
}

#[test]
fn the_cache_reuses_downloads_and_drops_failed_ones() {
    let urls = serve_files(vec![wav(8000, 16, 2, &[0; 40])]);
    let mut c = Cache::default();
    let a = c.fetch(&urls[0]);
    assert!(Arc::ptr_eq(&a, &c.fetch(&urls[0])), "a second fetch reuses the download");
    a.buf.lock().unwrap().error = Some("broken".into());
    assert!(!Arc::ptr_eq(&a, &c.fetch(&urls[0])), "a failed download is fetched again");
    assert_eq!(c.0.len(), 1);
}

#[test]
fn the_download_cache_keeps_to_its_byte_budget() {
    let dl = |n: usize| {
        let d = Arc::new(Dl::default());
        d.buf.lock().unwrap().bytes = vec![0; n];
        d
    };
    let mut c = Cache(vec![("a".into(), dl(40)), ("b".into(), dl(40)), ("c".into(), dl(40))]);
    c.trim(100);
    assert_eq!(c.0.iter().map(|(u, _)| u.as_str()).collect::<Vec<_>>(), ["b", "c"]);
    c.0.push(("d".into(), dl(500)));
    c.trim(100);
    assert_eq!(c.0.len(), 1, "the newest stays even when it alone is over budget");
    for u in ["e", "f", "g", "h", "i", "j"] {
        c.0.push((u.into(), dl(1)));
    }
    c.trim(usize::MAX);
    assert_eq!(c.0.len(), 5, "never more than five files");
}

#[test]
fn the_cache_keeps_a_file_still_being_played_even_over_budget() {
    let done = |n: usize| {
        let d = Arc::new(Dl::default());
        let mut b = d.buf.lock().unwrap();
        b.bytes = vec![0; n];
        b.done = true;
        drop(b);
        d
    };
    let playing = done(500);
    let mut c = Cache(vec![("old".into(), done(10)), ("playing".into(), playing.clone()), ("next".into(), done(10))]);
    c.trim(100);
    assert_eq!(c.0.iter().map(|(u, _)| u.as_str()).collect::<Vec<_>>(), ["playing", "next"]);
    assert!(Arc::ptr_eq(&c.0[0].1, &playing));
}

#[test]
fn the_cache_drops_abandoned_downloads_but_keeps_the_newest_and_the_playing_one() {
    let entries = ["abandoned", "playing", "a", "b", "c"].map(|u| (u.to_string(), Arc::new(Dl::default())));
    let threads = entries.clone();
    let playing = entries[1].1.clone();
    let mut c = Cache(entries.into());
    c.trim(usize::MAX);
    assert_eq!(c.0.iter().map(|(u, _)| u.as_str()).collect::<Vec<_>>(), ["playing", "a", "b", "c"]);
    drop((threads, playing));
}

#[test]
fn a_huge_content_length_reserves_at_most_64_mib() {
    let dl = download(&serve(1 << 30, vec![(Duration::ZERO, vec![0; 16])]));
    until("the download to end", || dl.buf.lock().unwrap().done);
    let b = dl.buf.lock().unwrap();
    assert!(b.bytes.capacity() <= 64 << 20, "{}", b.bytes.capacity());
}

fn drops_then_resumes(file: Vec<u8>, honour_range: bool) -> String {
    use std::io::Write;
    let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/f.wav", server.local_addr().unwrap());
    thread::spawn(move || {
        let (mut s, _) = server.accept().unwrap();
        let _ = s.read(&mut [0; 4096]);
        let half = file.len() / 2;
        let _ = s.write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", file.len()).as_bytes());
        let _ = s.write_all(&file[..half]);
        drop(s);
        let (mut s, _) = server.accept().unwrap();
        let mut head = [0; 4096];
        let n = s.read(&mut head).unwrap_or(0);
        let head = String::from_utf8_lossy(&head[..n]).to_lowercase();
        let from = head.split("range: bytes=").nth(1).and_then(|r| r.split('-').next()).and_then(|v| v.parse::<usize>().ok());
        let reply = match (honour_range, from) {
            (true, Some(at)) => [
                format!(
                    "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {at}-{}/{}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    file.len() - 1,
                    file.len(),
                    file.len() - at
                )
                .into_bytes(),
                file[at..].to_vec(),
            ]
            .concat(),
            _ => [format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", file.len()).into_bytes(), file.clone()]
                .concat(),
        };
        let _ = s.write_all(&reply);
    });
    url
}

#[test]
fn a_dropped_download_resumes_where_it_stopped() {
    for honour_range in [true, false] {
        let file: Vec<u8> = (0..200_000u32).map(|i| (i % 251) as u8).collect();
        let dl = download(&drops_then_resumes(file.clone(), honour_range));
        until("the download to end", || dl.buf.lock().unwrap().done);
        let b = dl.buf.lock().unwrap();
        assert!(b.error.is_none(), "{:?}", b.error);
        assert!(b.bytes == file, "the bytes match the file when the server {} the range", if honour_range { "honours" } else { "ignores" });
    }
}

#[test]
fn a_download_dropped_while_it_waits_to_retry_asks_the_server_nothing_more() {
    use std::io::Write;
    let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/f.wav", server.local_addr().unwrap());
    let asked = Arc::new(AtomicUsize::new(0));
    let count = asked.clone();
    thread::spawn(move || {
        for mut s in server.incoming().flatten() {
            count.fetch_add(1, SeqCst);
            let _ = s.read(&mut [0; 4096]);
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 100\r\nConnection: close\r\n\r\nhalf");
        }
    });
    let dl = download(&url);
    while dl.buf.lock().unwrap().bytes.len() < 4 {
        thread::sleep(Duration::from_millis(1));
    }
    drop(dl);
    thread::sleep(Duration::from_millis(100));
    assert_eq!(asked.load(SeqCst), 1);
}

fn flaky(replies: Vec<Vec<u8>>) -> String {
    counted(replies).0
}

fn counted(replies: Vec<Vec<u8>>) -> (String, Arc<AtomicUsize>) {
    use std::io::Write;
    let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/f.wav", server.local_addr().unwrap());
    let asked = Arc::new(AtomicUsize::new(0));
    let count = asked.clone();
    thread::spawn(move || {
        let mut replies = replies.into_iter();
        for mut s in server.incoming().flatten() {
            count.fetch_add(1, SeqCst);
            let _ = s.read(&mut [0; 4096]);
            let _ = s.write_all(&replies.next().unwrap_or_default());
        }
    });
    (url, asked)
}

fn partial(from: usize, part: &[u8], total: usize) -> Vec<u8> {
    let head = format!(
        "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {from}-{}/{total}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        total - 1,
        total - from
    );
    [head.as_bytes(), part].concat()
}

#[test]
fn a_download_that_keeps_dropping_but_keeps_moving_finishes() {
    let file: Vec<u8> = (0..80u8).collect();
    let mut replies = vec![[b"HTTP/1.1 200 OK\r\nContent-Length: 80\r\nConnection: close\r\n\r\n".to_vec(), file[..10].to_vec()].concat()];
    replies.extend((1..7).map(|i| partial(i * 10, &file[i * 10..i * 10 + 10], 80)));
    replies.push(partial(70, &file[70..], 80));
    let dl = download(&flaky(replies));
    until("the download to end", || dl.buf.lock().unwrap().done);
    let b = dl.buf.lock().unwrap();
    assert!(b.error.is_none(), "{:?}", b.error);
    assert_eq!(b.bytes, file);
}

#[test]
fn a_resume_past_the_end_of_a_stream_of_unknown_length_counts_as_done() {
    let chunked = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n4\r\nRIFF\r\n".to_vec();
    let past = b"HTTP/1.1 416 Range Not Satisfiable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec();
    let dl = download(&flaky(vec![chunked, past]));
    until("the download to end", || dl.buf.lock().unwrap().done);
    let b = dl.buf.lock().unwrap();
    assert!(b.error.is_none(), "{:?}", b.error);
    assert_eq!(b.bytes, b"RIFF");
}

#[test]
fn a_server_that_answers_nothing_fails_at_once_without_retrying() {
    let (url, asked) = counted(vec![]);
    let dl = download(&url);
    until("the download to end", || dl.buf.lock().unwrap().done);
    assert!(dl.buf.lock().unwrap().error.is_some());
    assert_eq!(asked.load(SeqCst), 1);
}

#[test]
fn a_refused_resume_short_of_the_known_length_is_an_error() {
    let first = b"HTTP/1.1 200 OK\r\nContent-Length: 100\r\nConnection: close\r\n\r\nRIFF".to_vec();
    let past = b"HTTP/1.1 416 Range Not Satisfiable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec();
    let dl = download(&flaky(vec![first, past]));
    until("the download to end", || dl.buf.lock().unwrap().done);
    assert_eq!(dl.buf.lock().unwrap().error.as_deref(), Some("the connection closed early"));
}

#[test]
fn a_resume_that_meets_a_restarting_server_tries_again() {
    let file: Vec<u8> = (0..40u8).collect();
    let first = [b"HTTP/1.1 200 OK\r\nContent-Length: 40\r\nConnection: close\r\n\r\n".to_vec(), file[..10].to_vec()].concat();
    let busy = b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec();
    let dl = download(&flaky(vec![first, busy, partial(10, &file[10..], 40)]));
    until("the download to end", || dl.buf.lock().unwrap().done);
    let b = dl.buf.lock().unwrap();
    assert!(b.error.is_none(), "{:?}", b.error);
    assert_eq!(b.bytes, file);
}
