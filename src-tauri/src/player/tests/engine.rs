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
    let mut files = serve_files(vec![wav(100, 16, 2, &[0; 40]); 4]);
    let slow = wav(100, 16, 2, &[0; 40]);
    files[1] = super::serve(slow.len(), vec![(std::time::Duration::from_millis(400), slow)]);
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
    assert_eq!(e.drop_lost_output().as_deref(), Some("audio output: device unplugged"));
    assert!(e.pending.is_empty() && e.dec.is_none() && e.out.is_none());
    assert_eq!(e.sh.end.load(Relaxed), 40);
    assert_eq!(e.sh.error.lock().unwrap().as_deref(), Some("audio output: device unplugged"));
    assert_eq!(e.drop_lost_output(), None);
}

#[test]
fn a_device_lost_while_waiting_to_change_rate_stops_with_its_error() {
    let files = serve_files(vec![super::silence(44_100, 0.1)]);
    let mut e = engine(&[&files[0]], 0);
    e.out = Some(fake_device(&e.sh, 8_000, 2));
    e.sh.paused.store(true, Relaxed);
    e.written = 100;
    *e.sh.lost.lock().unwrap() = Some("device unplugged".into());
    assert_eq!(e.open(0, 0.0).unwrap_err(), "audio output: device unplugged");
    assert!(e.out.is_none(), "fell back to another device");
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
    whole.flush(&mut all);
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
fn the_playing_track_stays_reported_until_the_next_one_is_marked() {
    let mut e = Engine::new(mpsc::channel().1, Arc::new(Shared::default()), |sh, r, c| Ok(fake_device(sh, r, c)));
    e.queue = serve_files(vec![super::silence(44_100, 0.1)]);
    e.open(0, 0.0).unwrap();
    assert!(e.output(48_000, 2).unwrap());
    assert_eq!(e.sh.marks.lock().unwrap().len(), 1, "the status would show nothing playing");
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

#[test]
fn a_queue_edit_while_the_last_read_track_plays_out_keeps_it_and_plays_on() {
    let files = serve_files(vec![super::silence(8_000, 0.2), super::silence(8_000, 0.2)]);
    let (tx, rx) = mpsc::channel();
    let mut e = Engine::new(rx, Arc::new(Shared::default()), |sh, r, c| Ok(fake_device(sh, r, c)));
    e.sh.paused.store(true, Relaxed);
    e.queue = vec![files[0].clone()];
    e.open(0, 0.0).unwrap();
    while e.dec.is_some() || !e.pending.is_empty() {
        e.step();
    }
    let written = e.written;
    assert_eq!(e.sh.end.load(Relaxed), written);
    tx.send(Cmd::Queue { urls: files.clone(), index: 0, at: 0.0 }).unwrap();
    e.step();
    assert_eq!(e.written, written, "the track restarted");
    assert_eq!(e.sh.marks.lock().unwrap().iter().map(|m| m.index).collect::<Vec<_>>(), [0, 1]);
    assert_eq!(e.sh.end.load(Relaxed), u64::MAX);
    tx.send(Cmd::Queue { urls: files, index: 1, at: 0.0 }).unwrap();
    e.sh.played.store(written, Relaxed);
    e.sh.end.store(written, Relaxed);
    e.dec = None;
    e.step();
    assert_eq!(e.written, 0, "a track that already ended plays again from where the page asks");
}

#[test]
fn a_track_the_decoder_gives_up_on_is_logged_and_the_next_one_plays() {
    let files = serve_files(vec![b"x".to_vec(), wav(44_100, 16, 2, &[0; 400])]);
    let mut e = engine(&[&format!("{}?X-Plex-Token=secret", files[0]), &files[1]], 0);
    let mut d = open_decoder(Box::new(Cursor::new(wav(44_100, 16, 1, &[0; 4000]))), 0.0).unwrap();
    d.channels = 2;
    e.dec = Some(d);
    e.decode();
    assert_eq!(*e.sh.error.lock().unwrap(), None);
    assert_eq!(e.index, 1, "the next track opened");
    assert!(crate::log::logs().iter().any(|l| l.text == "could not decode the rest of /0.wav: a packet has 1 channels, the track 2"));
}

#[test]
fn a_queue_edit_stops_a_run_of_skips_through_the_old_queue() {
    let mut files = serve_files(vec![super::silence(8_000, 0.1), b"junk".repeat(64), b"more junk".repeat(64), super::silence(8_000, 0.1)]);
    files[0] = "http://10.0.0.2:32400/unused.wav".into();
    let (tx, rx) = mpsc::channel();
    let mut e = Engine::new(rx, Arc::new(Shared::default()), |sh, r, c| Ok(fake_device(sh, r, c)));
    e.queue = files.clone();
    e.dec = Some(open_decoder(Box::new(Cursor::new(wav(8_000, 16, 2, &[]))), 0.0).unwrap());
    tx.send(Cmd::Queue { urls: files, index: 0, at: 0.0 }).unwrap();
    e.decode();
    assert!(e.next_cmd.is_some(), "the edit waited behind the skips");
    assert!(e.dec.is_none(), "the old queue played on");
}

#[test]
fn repeat_one_tries_a_track_that_cannot_play_only_once() {
    let junk = serve_files(vec![b"junk".repeat(64)]).remove(0);
    let mut e = engine(&vec![junk.as_str(); 20], 0);
    e.sh.repeat.store(2, SeqCst);
    e.dec = Some(open_decoder(Box::new(Cursor::new(wav(8_000, 16, 2, &[]))), 0.0).unwrap());
    e.decode();
    assert_eq!(e.silent_run, 1, "the same broken track was tried again and again");
    assert!(e.sh.error.lock().unwrap().is_some());
}

#[test]
fn a_broken_file_is_logged_even_while_a_command_waits() {
    let mut e = engine(&["http://10.0.0.2:32400/library/busy-check.flac"], 0);
    let mut d = open_decoder(Box::new(Cursor::new(wav(44_100, 16, 1, &[0; 4000]))), 0.0).unwrap();
    d.channels = 2;
    e.dec = Some(d);
    e.sh.cmds.store(1, SeqCst);
    e.decode();
    assert!(crate::log::logs().iter().any(|l| l.text.starts_with("could not decode the rest of /library/busy-check.flac")));
}

#[test]
fn an_output_error_from_the_device_thread_is_logged_by_the_engine() {
    let mut e = engine(&["a"], 0);
    *e.sh.notice.lock().unwrap() = Some(cpal::Error::with_message(cpal::ErrorKind::Xrun, "notice-check xrun"));
    e.step();
    assert!(crate::log::logs().iter().any(|l| l.text == "audio output: notice-check xrun"));
    assert!(e.sh.notice.lock().unwrap().is_none());
}

#[test]
fn a_command_that_arrived_before_a_crash_is_still_handled() {
    let (tx, rx) = mpsc::channel();
    let mut e = Engine::new(rx, Arc::new(Shared::default()), |sh, r, c| Ok(fake_device(sh, r, c)));
    e.sh.busy.store(1, SeqCst);
    e.sh.cmds.store(1, SeqCst);
    e.next_cmd = Some(Cmd::Stop);
    e.crashed();
    drop(tx);
    e.step();
    assert_eq!(e.sh.busy.load(SeqCst), 0, "the player would stay busy for good");
}

#[test]
fn a_queue_edit_that_keeps_the_track_forgets_an_interrupted_open() {
    let (tx, rx) = mpsc::channel();
    let mut e = Engine::new(rx, Arc::new(Shared::default()), |sh, r, c| Ok(fake_device(sh, r, c)));
    e.queue = urls(&["a"]);
    assert!(e.open(7, 0.0).is_err());
    e.dec = Some(open_decoder(Box::new(Cursor::new(wav(44_100, 16, 2, &[0; 400]))), 0.0).unwrap());
    e.sh.marks.lock().unwrap().push(Mark { index: 0, frame: 0, offset: 0.0, rate: 44_100, source: 44_100 });
    tx.send(Cmd::Queue { urls: urls(&["a"]), index: 0, at: 0.0 }).unwrap();
    e.step();
    e.sh.cmds.store(1, SeqCst);
    tx.send(Cmd::Device(Some("other".into()))).unwrap();
    e.step();
    assert!(e.dec.is_some(), "a device change restarted another track");
}

#[test]
fn a_skip_during_a_stalled_download_is_not_logged_as_a_broken_file() {
    use std::time::{Duration, Instant};
    let file = wav(44_100, 16, 2, &vec![0; 44_100 * 4 * 2]);
    let half = file.len() / 2;
    let url = super::serve(file.len(), vec![(Duration::ZERO, file[..half].to_vec()), (Duration::from_secs(3), file[half..].to_vec())]);
    let url = url.replace("f.wav", "stalled.wav");
    let mut e = engine(&[&url], 0);
    e.open(0, 0.0).unwrap();
    let sh = e.sh.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(200));
        sh.cmds.store(1, SeqCst);
    });
    let t = Instant::now();
    while e.dec.is_some() && t.elapsed() < Duration::from_secs(2) {
        e.decode();
        e.pending.clear();
    }
    assert!(!crate::log::logs().iter().any(|l| l.text.contains("stalled.wav")), "a skip is not a decode failure");
}

#[test]
fn a_queue_edit_while_the_output_reopens_for_the_next_rate_plays_the_next_track() {
    reopen_with_queue_edit(false);
}

#[test]
fn a_queue_edit_while_the_output_reopens_skips_a_next_track_that_cannot_play() {
    reopen_with_queue_edit(true);
}

fn reopen_with_queue_edit(broken: bool) {
    let mut files = serve_files(vec![super::silence(8_000, 0.2), super::silence(16_000, 0.2), b"not audio".repeat(64)]);
    let junk = files.pop().unwrap();
    let (tx, rx) = mpsc::channel();
    let mut e = Engine::new(rx, Arc::new(Shared::default()), |sh, r, c| Ok(fake_device(sh, r, c)));
    e.queue = vec![files[0].clone()];
    e.open(0, 0.0).unwrap();
    while e.dec.is_some() || !e.pending.is_empty() {
        e.step();
    }
    let written = e.written;
    until("the first track to play out", || e.sh.played.load(SeqCst) >= written);
    e.queue = files.clone();
    e.sh.end.store(u64::MAX, Relaxed);
    e.dec = Some(open_decoder(Box::new(Cursor::new(wav(8_000, 16, 2, &[]))), 0.0).unwrap());
    let edited = if broken { vec![files[0].clone(), junk, files[1].clone()] } else { files };
    let want = edited.len() - 1;
    tx.send(Cmd::Queue { urls: edited, index: 0, at: 0.1 }).unwrap();
    e.decode();
    e.step();
    assert_eq!(e.sh.marks.lock().unwrap().iter().map(|m| m.index).collect::<Vec<_>>(), [want], "the first track played again");
    assert_eq!(*e.sh.error.lock().unwrap(), None);
}
