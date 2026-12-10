use std::io::Cursor;
use std::sync::atomic::{AtomicBool, Ordering::*};
use std::sync::{Arc, mpsc};
use std::thread;

use super::super::decode::open_decoder;
use super::super::engine::Engine;
use super::super::{Cmd, Mark, Shared};
use super::{Boom, engine, fake_device, no_device, pcm24, serve_files, until, wav};

fn urls(v: &[&str]) -> Vec<String> {
    v.iter().map(ToString::to_string).collect()
}

#[test]
fn a_play_without_urls_keeps_the_queue() {
    let mut e = engine(&["a", "b"], 0);
    e.load(None);
    assert_eq!(e.queue, ["a", "b"]);
    e.load(Some(vec!["c".into()]));
    assert_eq!(e.queue, ["c"]);
}

#[test]
fn following_by_repeat_mode() {
    let mut e = engine(&["a", "b", "c"], 2);
    let modes = |e: &Engine| {
        (0..3)
            .map(|m| {
                e.sh.repeat.store(m, Relaxed);
                e.following()
            })
            .collect::<Vec<_>>()
    };
    assert_eq!(modes(&e), [None, Some(0), Some(2)]);
    e.index = 1;
    assert_eq!(modes(&e), [Some(2), Some(2), Some(1)]);
    e.queue.clear();
    assert_eq!(modes(&e), [None, None, None], "an empty queue has nothing next");
}

#[test]
fn queue_swaps_only_inside_the_heard_track() {
    let mut e = engine(&["a", "b", "c"], 1);
    assert_eq!(e.can_swap(&urls(&["c", "b", "a"]), 1), None, "no decoder: restart");
    e.dec = Some(open_decoder(Box::new(Cursor::new(wav(44_100, 16, 2, &[0; 400]))), 0.0).unwrap());
    e.sh.marks.lock().unwrap().push(Mark { index: 1, frame: 0, offset: 0.0, rate: 44_100, source: 44_100 });
    assert_eq!(e.can_swap(&urls(&["c", "b", "a"]), 1), Some((0, 1)));
    assert_eq!(e.can_swap(&urls(&["b", "c", "a"]), 0), Some((0, 0)));
    assert_eq!(e.can_swap(&urls(&["a", "c", "b"]), 1), None, "another track at index");
    assert_eq!(e.can_swap(&urls(&["b"]), 5), None, "index out of range");
    e.sh.marks.lock().unwrap()[0].frame = 10;
    assert_eq!(e.can_swap(&urls(&["c", "b", "a"]), 1), None);
}

#[test]
fn a_queue_edit_while_the_next_track_is_buffered_keeps_playing() {
    let mut e = engine(&["a", "b", "c"], 1);
    e.dec = Some(open_decoder(Box::new(Cursor::new(wav(100, 16, 2, &[0; 400]))), 0.0).unwrap());
    e.sh.marks.lock().unwrap().extend([
        Mark { index: 0, frame: 0, offset: 10.0, rate: 100, source: 100 },
        Mark { index: 1, frame: 100, offset: 0.0, rate: 100, source: 100 },
    ]);
    e.sh.played.store(50, Relaxed);
    e.sh.end.store(u64::MAX, Relaxed);
    assert_eq!(e.can_swap(&urls(&["a", "b", "x"]), 0), Some((0, 1)), "next track unchanged: swap");
    assert_eq!(e.can_swap(&urls(&["z", "a", "b"]), 1), Some((0, 2)));
    assert_eq!(e.can_swap(&urls(&["a", "x", "b"]), 0), None, "next track changed: restart");
    assert_eq!(e.heard_at(&urls(&["a", "x", "b"]), 0), Some(10.5), "restart where the device is, not where the page last looked");
    assert_eq!(e.heard_at(&urls(&["x"]), 0), None);
    e.sh.marks.lock().unwrap().push(Mark { index: 2, frame: 120, offset: 0.0, rate: 100, source: 100 });
    assert_eq!(e.can_swap(&urls(&["a", "b", "c"]), 0), None, "two tracks ahead: restart");
}

#[test]
fn a_crash_while_decoding_is_reported_and_the_engine_lives_on() {
    let (tx, rx) = mpsc::channel();
    let sh = Arc::new(Shared::default());
    let mut e = Engine::new(rx, sh.clone(), |sh, r, c| Ok(fake_device(sh, r, c)));
    e.queue = vec!["a".into()];
    let (_, data) = pcm24(480_000);
    let armed = Arc::new(AtomicBool::new(false));
    e.dec = Some(open_decoder(Box::new(Boom(Cursor::new(wav(48_000, 24, 2, &data)), armed.clone())), 0.0).unwrap());
    armed.store(true, SeqCst);
    sh.marks.lock().unwrap().push(Mark { index: 0, frame: 0, offset: 0.0, rate: 48_000, source: 48_000 });
    let worker = thread::spawn(move || e.run());
    until("the crash to be reported", || sh.error.lock().unwrap().is_some());
    assert_eq!(sh.error.lock().unwrap().as_deref(), Some("could not play this file"));
    sh.busy.store(1, SeqCst);
    tx.send(Cmd::Stop).unwrap();
    until("the stop to be handled", || sh.busy.load(SeqCst) == 0);
    assert_eq!(*sh.error.lock().unwrap(), None, "still takes commands");
    drop(tx);
    worker.join().unwrap();
}

#[test]
fn the_next_two_tracks_are_fetched_ahead_one_after_the_other() {
    let files = serve_files(vec![wav(100, 16, 2, &[0; 40]); 4]);
    let mut e = engine(&files.iter().map(String::as_str).collect::<Vec<_>>(), 0);
    e.dec = Some(open_decoder(Box::new(Cursor::new(wav(100, 16, 2, &vec![0; 40_000]))), 0.0).unwrap());
    e.decode();
    assert_eq!(e.dec.as_ref().unwrap().prefetched, files[1..2]);
    e.decode();
    assert_eq!(e.cache.0.len(), 1, "the second waits for the first to arrive");
    let first = e.cache.0[0].1.clone();
    until("the next track to arrive", || first.buf.lock().unwrap().done);
    e.decode();
    e.decode();
    assert_eq!(e.dec.as_ref().unwrap().prefetched, files[1..3]);
    assert_eq!(e.cache.0.iter().map(|(u, _)| u.clone()).collect::<Vec<_>>(), files[1..3]);
}

#[test]
fn silent_track_does_not_loop() {
    let mut e = engine(&["a"], 0);
    e.sh.repeat.store(2, Relaxed);
    e.sh.end.store(u64::MAX, Relaxed);
    let mut d = open_decoder(Box::new(Cursor::new(wav(44_100, 16, 2, &[]))), 0.0).unwrap();
    d.prefetched = urls(&["a", "a"]);
    e.dec = Some(d);
    e.sh.marks.lock().unwrap().push(Mark { index: 0, frame: 0, offset: 0.0, rate: 44_100, source: 44_100 });
    e.decode();
    assert!(e.dec.is_none());
    assert_eq!(e.sh.end.load(Relaxed), 0, "queue should have ended");
    assert_eq!(*e.sh.error.lock().unwrap(), None);
}

#[test]
fn a_lost_device_ends_playback_with_an_error() {
    let mut e = engine(&["a"], 0);
    e.pending = vec![0.0; 64];
    e.written = 100;
    e.sh.played.store(40, Relaxed);
    *e.sh.lost.lock().unwrap() = Some("device unplugged".into());
    assert!(e.drop_lost_output());
    assert!(e.pending.is_empty() && e.dec.is_none() && e.out.is_none());
    assert_eq!(e.sh.end.load(Relaxed), 40);
    assert_eq!(e.sh.error.lock().unwrap().as_deref(), Some("audio output: device unplugged"));
    assert!(!e.drop_lost_output());
}

#[test]
fn opening_reports_why_a_track_cannot_play() {
    let files = serve_files(vec![b"not audio".to_vec(), wav(44_100, 16, 2, &[0; 400])]);
    let missing = files[0].replace("0.wav", "7.wav");
    let mut e = engine(&[&files[0], &missing], 0);
    assert!(e.open(0, 0.0).unwrap_err().contains("no suitable format reader"));
    let refused = e.open(1, 0.0).unwrap_err();
    assert!(refused.starts_with("download failed") && refused.contains("404"), "{refused}");
    assert_eq!(e.open(5, 0.0).unwrap_err(), "track not in queue");
    let mut quiet = Engine::new(mpsc::channel().1, Arc::new(Shared::default()), no_device);
    quiet.queue = vec![files[1].clone()];
    assert_eq!(quiet.open(0, 0.0).unwrap_err(), "no audio output device");
}

#[test]
fn a_download_failing_mid_track_is_reported() {
    let file = wav(8_000, 16, 2, &vec![0; 32_000]);
    let half = file[..file.len() / 2].to_vec();
    let url = super::serve(file.len(), vec![(std::time::Duration::ZERO, half), (std::time::Duration::from_millis(300), vec![])]);
    let mut e = engine(&[&url], 0);
    e.open(0, 0.0).unwrap();
    while e.dec.is_some() {
        e.decode();
        e.pending.clear();
    }
    let error = e.sh.error.lock().unwrap().clone().unwrap();
    assert!(error.starts_with("download failed: "), "{error}");
}

#[test]
fn converts_only_when_the_output_runs_at_another_rate() {
    let files = serve_files(vec![super::silence(48_000, 0.1), super::silence(44_100, 0.1)]);
    let mut e = Engine::new(mpsc::channel().1, Arc::new(Shared::default()), |sh, r, c| {
        let mut out = fake_device(sh, 44_100, c);
        out.want = r;
        Ok(out)
    });
    e.queue = files;
    e.open(0, 0.0).unwrap();
    assert!(e.dec.as_ref().unwrap().resample.is_some());
    let mark = e.sh.marks.lock().unwrap().pop().unwrap();
    assert_eq!((mark.rate, mark.source), (44_100, 48_000));
    e.open(1, 0.0).unwrap();
    assert!(e.dec.as_ref().unwrap().resample.is_none());
}

fn converting(sh: &Arc<Shared>, r: u32, c: usize) -> super::super::output::Out {
    let mut out = fake_device(sh, 48_000, c);
    out.want = r;
    out
}

fn gapless(rate: u32, device: u32, open: super::super::output::Open) {
    let tone = |n: usize| {
        wav(rate, 16, 2, &(0..n).flat_map(|i| (((i as f32 * 0.07).sin() * 20_000.0) as i16).to_le_bytes().repeat(2)).collect::<Vec<_>>())
    };
    let n = rate as usize / 10;
    let mut e = Engine::new(mpsc::channel().1, Arc::new(Shared::default()), open);
    e.queue = serve_files(vec![tone(n), tone(n)]);
    e.open(0, 0.0).unwrap();
    let mut got = 0;
    while e.dec.is_some() {
        e.decode();
        got += e.pending.len();
        e.pending.clear();
    }
    let mut whole = super::super::resample::Resampler::new(rate, device, 2);
    let mut all = vec![0.0; n * 4];
    whole.run(&mut all);
    assert_eq!(got, all.len(), "{rate} Hz files on a {device} Hz device");
}

#[test]
fn gapless_tracks_share_one_converter_so_no_samples_are_lost_between_them() {
    gapless(44_100, 48_000, |sh, r, c| Ok(converting(sh, r, c)));
    gapless(48_000, 44_100, |sh, r, c| {
        let mut out = fake_device(sh, 44_100, c);
        out.want = r;
        Ok(out)
    });
}

#[test]
fn keeps_the_output_open_when_it_already_runs_at_the_next_track_rate() {
    static OPENS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let mut e = Engine::new(mpsc::channel().1, Arc::new(Shared::default()), |sh, r, c| {
        OPENS.fetch_add(1, SeqCst);
        Ok(converting(sh, r, c))
    });
    e.queue = serve_files(vec![super::silence(44_100, 0.1), super::silence(48_000, 0.1)]);
    e.open(0, 0.0).unwrap();
    e.open(1, 0.0).unwrap();
    assert_eq!(OPENS.load(SeqCst), 1);
    assert!(e.dec.as_ref().unwrap().resample.is_none());
}

#[test]
fn the_last_track_stays_reported_while_the_output_reopens_for_the_next_rate() {
    static MARKED: AtomicBool = AtomicBool::new(true);
    let mut e = Engine::new(mpsc::channel().1, Arc::new(Shared::default()), |sh, r, c| {
        if r == 48_000 {
            MARKED.store(!sh.marks.lock().unwrap().is_empty(), SeqCst);
        }
        Ok(fake_device(sh, r, c))
    });
    e.queue = serve_files(vec![super::silence(44_100, 0.1), super::silence(48_000, 0.1)]);
    e.open(0, 0.0).unwrap();
    e.open(1, 0.0).unwrap();
    assert!(MARKED.load(SeqCst));
    assert_eq!(e.sh.marks.lock().unwrap().iter().map(|m| m.index).collect::<Vec<_>>(), [1]);
}

#[test]
fn a_new_output_forgets_where_the_old_one_ended() {
    let mut e = Engine::new(mpsc::channel().1, Arc::new(Shared::default()), |sh, r, c| Ok(fake_device(sh, r, c)));
    e.queue = serve_files(vec![super::silence(44_100, 0.1), super::silence(48_000, 0.1)]);
    e.open(0, 0.0).unwrap();
    e.sh.end.store(5, Relaxed);
    e.open(1, 0.0).unwrap();
    assert_eq!(e.sh.end.load(Relaxed), u64::MAX, "the next track would read as ended after 5 frames");
}

#[test]
fn the_same_device_again_resumes_a_track_its_command_interrupted() {
    let (tx, rx) = mpsc::channel();
    let mut e = Engine::new(rx, Arc::new(Shared::default()), |sh, r, c| Ok(fake_device(sh, r, c)));
    e.queue = serve_files(vec![super::silence(8_000, 1.0)]);
    e.open(0, 0.0).unwrap();
    e.dec = None;
    e.sh.cmds.fetch_add(1, SeqCst);
    tx.send(Cmd::Device(None)).unwrap();
    e.step();
    assert!(e.dec.is_some(), "the track stopped for good");
}
