use std::sync::atomic::Ordering::*;
use std::sync::atomic::{AtomicBool, AtomicUsize};
use std::sync::{Arc, mpsc};
use std::thread;
use std::time::{Duration, Instant};

use super::super::engine::Engine;
use super::super::{Cmd, Mark, Player, Shared};
use super::{fake_device, lagging_device, serve, serve_files, silence, until, wav};

fn player() -> Player {
    Player::with_output(|sh, r, c| Ok(fake_device(sh, r, c)))
}

fn play(p: &Player, urls: &[String], index: usize, at: f64) {
    p.send(Cmd::Play { urls: Some(urls.to_vec()), index, at });
}

#[test]
fn status_reports_busy_and_ended() {
    let p = Player::new();
    p.send(Cmd::Stop);
    until("the stop to be handled", || !p.status().busy);
    assert!(!p.status().ended, "nothing was played");
    p.sh.marks.lock().unwrap().push(Mark { index: 0, frame: 0, offset: 0.0, rate: 44_100, source: 44_100 });
    p.sh.end.store(0, Relaxed);
    assert!(p.status().ended);
    p.sh.busy.store(1, SeqCst);
    let s = p.status();
    assert!(s.busy && !s.ended, "a waiting command: the old end says nothing about it");
}

#[test]
fn a_command_to_a_stopped_engine_is_reported_not_left_waiting() {
    let p = Player { tx: mpsc::channel().0, sh: Arc::new(Shared::default()) };
    p.send(Cmd::Stop);
    let s = p.status();
    assert!(!s.busy, "busy forever");
    assert_eq!(s.error.as_deref(), Some("the audio engine stopped"));
    assert_eq!(p.sh.cmds.load(SeqCst), 0);
}

#[test]
fn stop_clears_the_last_error() {
    let p = player();
    *p.sh.error.lock().unwrap() = Some("download failed".into());
    p.send(Cmd::Stop);
    until("the stop to be handled", || !p.status().busy);
    assert_eq!(p.status().error, None);
}

#[test]
fn stop_closes_the_output_and_the_next_play_reopens_it() {
    let urls = serve_files(vec![silence(8_000, 0.3)]);
    let p = player();
    play(&p, &urls, 0, 0.0);
    until("the track", || p.status().index == Some(0));
    assert!(p.audio_info().output.is_some());
    p.send(Cmd::Stop);
    until("the stop to be handled", || !p.status().busy);
    assert!(p.audio_info().output.is_none(), "a stopped player holds no output");
    play(&p, &urls, 0, 0.0);
    until("the track again", || p.status().index == Some(0));
    assert!(p.audio_info().output.is_some());
    until("the end", || p.status().ended);
}

#[test]
fn the_output_closes_after_the_queue_ends_and_the_next_play_reopens_it() {
    let urls = serve_files(vec![silence(8_000, 0.3), silence(8_000, 0.3)]);
    let p = player();
    play(&p, &urls, 0, 0.0);
    until("the second track", || p.status().index == Some(1));
    assert!(p.audio_info().output.is_some());
    until("the end", || p.status().ended);
    until("the output to close", || p.audio_info().output.is_none());
    assert!(p.status().ended, "still reported as ended");
    play(&p, &urls, 0, 0.0);
    until("the track again", || p.status().index == Some(0));
    assert!(p.audio_info().output.is_some());
    until("the end again", || p.status().ended);
}

fn idle_engine(paused: bool) -> (Engine, mpsc::Sender<Cmd>) {
    let (tx, rx) = mpsc::channel();
    let mut e = Engine::new(rx, Arc::new(Shared::default()), |sh, r, c| Ok(fake_device(sh, r, c)));
    e.sh.paused.store(paused, Relaxed);
    e.out = Some(fake_device(&e.sh, 8_000, 2));
    (e, tx)
}

#[test]
fn the_output_outlives_the_device_buffer_after_the_queue_ends() {
    let (mut e, _tx) = idle_engine(true);
    let clipped = Arc::new(AtomicBool::new(false));
    e.out = Some(lagging_device(&e.sh, 8_000, 2, Duration::from_millis(300), clipped.clone()));
    e.written = e.out.as_mut().unwrap().push(&mut vec![0.0; 1_600]);
    let sh = e.sh.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(400));
        sh.paused.store(false, Relaxed);
    });
    for _ in 0..4 {
        if e.out.is_none() {
            break;
        }
        e.step();
    }
    assert!(e.out.is_none(), "the output closes once drained");
    assert!(!clipped.load(SeqCst), "closed while the device still held the last buffer");
}

#[test]
fn a_pause_after_the_queue_ends_still_closes_the_output() {
    let (mut e, _tx) = idle_engine(true);
    e.step();
    e.step();
    assert!(e.out.is_none(), "nothing buffered: a pause holds nothing open");
    let (mut e, _tx) = idle_engine(true);
    e.written = e.out.as_mut().unwrap().push(&mut vec![0.0; 200]);
    e.step();
    e.step();
    assert!(e.out.is_some(), "paused with audio still in the ring");
}

#[test]
fn plays_a_queue_gaplessly_to_the_end() {
    let urls = serve_files(vec![silence(44_100, 1.0), silence(44_100, 1.0)]);
    let p = player();
    play(&p, &urls, 0, 0.0);
    until("the first track", || p.status().index == Some(0));
    assert_eq!(p.status().rate, 44_100);
    until("the second track", || p.status().index == Some(1));
    until("the end of the queue", || p.status().ended);
    assert_eq!(p.status().error, None);
}

#[test]
fn reopens_the_output_when_the_rate_changes() {
    let urls = serve_files(vec![silence(44_100, 0.5), silence(96_000, 0.5)]);
    let p = player();
    play(&p, &urls, 0, 0.0);
    until("the 96 kHz track", || p.status().rate == 96_000);
    let out = p.audio_info().output.unwrap();
    assert_eq!((out.host.as_str(), out.rate, out.channels), ("test", 96_000, 2));
    until("the end", || p.status().ended);
}

#[test]
fn the_old_output_stays_open_for_a_grace_before_a_rate_change() {
    let urls = serve_files(vec![silence(44_100, 0.2), silence(96_000, 0.2)]);
    let p = player();
    play(&p, &urls, 0, 0.0);
    let rate = || p.audio_info().output.map(|o| o.rate);
    until("the first track to play out", || {
        let s = p.status();
        rate() == Some(96_000) || (s.rate == 44_100 && s.position >= 0.2)
    });
    let t = Instant::now();
    until("the 96 kHz output", || rate() == Some(96_000));
    assert!(t.elapsed() >= Duration::from_millis(300), "reopened {:?} after the last frame", t.elapsed());
    until("the end", || p.status().ended);
}

#[test]
fn a_play_at_another_rate_reopens_the_output_at_once() {
    let urls = serve_files(vec![silence(44_100, 3.0), silence(96_000, 0.2)]);
    let p = player();
    play(&p, &urls, 0, 0.0);
    let rate = || p.audio_info().output.map(|o| o.rate);
    until("the first track to play", || rate() == Some(44_100) && p.status().position > 0.1);
    let t = Instant::now();
    play(&p, &urls, 1, 0.0);
    until("the 96 kHz output", || rate() == Some(96_000));
    assert!(t.elapsed() < Duration::from_millis(200), "reopened {:?} after the play", t.elapsed());
    until("the end", || p.status().ended);
}

#[test]
fn a_play_starts_at_the_asked_position() {
    let urls = serve_files(vec![silence(8_000, 4.0)]);
    let p = player();
    p.set_paused(true);
    play(&p, &urls, 0, 2.5);
    until("the track to open", || p.status().index == Some(0));
    let s = p.status();
    assert!((s.position - 2.5).abs() < 0.01 && s.paused, "{}", s.position);
    thread::sleep(Duration::from_millis(50));
    assert!((p.status().position - 2.5).abs() < 0.01, "paused does not move");
    p.set_paused(false);
    until("the end", || p.status().ended);
}

#[test]
fn repeat_one_keeps_playing_until_turned_off() {
    let urls = serve_files(vec![silence(8_000, 0.3)]);
    let p = player();
    p.set_repeat(2);
    play(&p, &urls, 0, 0.0);
    until("the track", || p.status().index == Some(0));
    thread::sleep(Duration::from_millis(300));
    assert!(!p.status().ended, "still repeating");
    p.set_repeat(0);
    until("the end", || p.status().ended);
}

#[test]
fn a_queue_edit_keeps_the_playing_track_and_a_change_restarts() {
    let urls = serve_files(vec![silence(8_000, 3.0), silence(8_000, 3.0), silence(8_000, 3.0)]);
    let p = player();
    p.set_volume(0.5);
    play(&p, &urls, 0, 0.0);
    until("the first track", || p.status().index == Some(0));
    p.set_paused(true);
    let reordered = vec![urls[2].clone(), urls[0].clone()];
    p.send(Cmd::Queue { urls: reordered, index: 1, at: 0.0 });
    until("the swap", || !p.status().busy);
    assert_eq!(p.status().index, Some(1), "same track, new place in the queue");
    p.send(Cmd::Queue { urls: vec![urls[1].clone()], index: 0, at: 1.0 });
    until("the restart", || !p.status().busy && p.status().index == Some(0));
    assert!((p.status().position - 1.0).abs() < 0.01, "another track starts where asked");
}

#[test]
fn changing_the_device_reopens_the_output_where_it_was() {
    static OPENS: AtomicUsize = AtomicUsize::new(0);
    let urls = serve_files(vec![silence(8_000, 60.0)]);
    let p = Player::with_output(|sh, r, c| {
        OPENS.fetch_add(1, SeqCst);
        Ok(fake_device(sh, r, c))
    });
    play(&p, &urls, 0, 0.0);
    until("a second into the track", || p.status().position > 1.0);
    p.set_paused(true);
    until("the pause to hold", || {
        let at = p.sh.played.load(Relaxed);
        thread::sleep(Duration::from_millis(20));
        p.sh.played.load(Relaxed) == at
    });
    let before = p.status();
    p.send(Cmd::Device(Some("x".into())));
    until("the reopen", || !p.status().busy);
    let after = p.status();
    assert_eq!((OPENS.load(SeqCst), after.index), (2, before.index));
    assert!((after.position - before.position).abs() < 0.5, "{} then {}", before.position, after.position);
    p.send(Cmd::Device(Some("x".into())));
    until("the same device", || !p.status().busy);
    assert_eq!(OPENS.load(SeqCst), 2, "the device in use is kept");
}

#[test]
fn a_lost_device_stops_with_an_error() {
    let urls = serve_files(vec![silence(8_000, 3.0)]);
    let p = player();
    play(&p, &urls, 0, 0.0);
    until("the track", || p.status().index == Some(0));
    *p.sh.lost.lock().unwrap() = Some("unplugged".into());
    until("the error", || p.status().error.is_some());
    assert_eq!(p.status().error.as_deref(), Some("audio output: unplugged"));
}

#[test]
fn an_unplayable_track_is_reported() {
    let urls = serve_files(vec![b"nope".to_vec(), wav(8_000, 16, 2, &[0; 4])]);
    let p = player();
    play(&p, &urls, 0, 0.0);
    until("the error", || p.status().error.is_some());
    assert!(p.status().error.unwrap().contains("no suitable format reader"));
    assert!(p.audio_info().hardware.len() < 64);
}

#[test]
fn a_device_change_does_not_retry_a_track_that_failed_to_open() {
    let urls = serve_files(vec![b"nope".to_vec()]);
    let p = player();
    play(&p, &urls, 0, 0.0);
    until("the error", || p.status().error.is_some());
    *p.sh.error.lock().unwrap() = None;
    p.send(Cmd::Device(Some("other".into())));
    until("the device change", || !p.status().busy);
    assert_eq!(p.status().error, None, "the failed track was tried again");
}

#[test]
fn a_seek_past_the_end_plays_the_next_track() {
    let p = player();
    let urls = serve_files(vec![silence(8_000, 1.0), silence(8_000, 1.0)]);
    play(&p, &urls, 0, 1.2);
    until("track 1", || p.status().index == Some(1));
    assert_eq!(p.status().error, None);
}

#[test]
fn a_seek_into_a_file_still_downloading_plays_from_there() {
    let p = player();
    let w = silence(8_000, 5.0);
    let rest = w[4_000..].to_vec();
    let url = serve(w.len(), vec![(Duration::ZERO, w[..4_000].to_vec()), (Duration::from_millis(500), rest)]);
    play(&p, &[url], 0, 3.0);
    until("playing", || p.status().index == Some(0));
    assert_eq!(p.status().error, None);
    assert!((p.status().position - 3.0).abs() < 0.5, "{}", p.status().position);
}

#[test]
fn a_device_change_while_loading_still_plays() {
    let p = player();
    let w = silence(8_000, 5.0);
    let url = serve(w.len(), vec![(Duration::from_millis(800), w)]);
    play(&p, &[url], 0, 0.0);
    thread::sleep(Duration::from_millis(200));
    p.send(Cmd::Device(Some("other".into())));
    until("playing", || p.status().index == Some(0));
    assert_eq!(p.status().error, None);
    assert_eq!(*p.sh.device.lock().unwrap(), Some("other".to_string()));
}

#[test]
fn the_same_device_chosen_while_loading_still_plays() {
    let p = player();
    let w = silence(8_000, 5.0);
    let url = serve(w.len(), vec![(Duration::from_millis(800), w)]);
    play(&p, &[url], 0, 0.0);
    thread::sleep(Duration::from_millis(200));
    p.send(Cmd::Device(None));
    until("playing", || p.status().index == Some(0));
    assert_eq!(p.status().error, None);
}

#[test]
#[ignore = "needs an audio output device"]
fn plays_over_http_on_the_device() {
    let rate = 88_200;
    let urls = serve_files(vec![silence(rate, 1.0)]);
    let p = Player::new();
    p.set_volume(0.0);
    play(&p, &urls, 0, 0.0);
    thread::sleep(Duration::from_millis(600));
    let s = p.status();
    assert_eq!(s.error, None);
    assert_eq!((s.index, s.rate), (Some(0), rate));
    assert!(s.position > 0.1, "device did not consume audio: {}", s.position);
    assert_eq!(p.audio_info().output.map(|o| o.rate), Some(rate));
    thread::sleep(Duration::from_millis(900));
    assert_eq!(p.status().index, None, "queue should have ended");
}

#[test]
fn converts_a_track_the_device_cannot_play_at_its_own_rate() {
    let urls = serve_files(vec![silence(48_000, 0.5), silence(44_100, 0.5)]);
    let p = Player::with_output(|sh, r, c| {
        let mut out = fake_device(sh, 44_100, c);
        out.want = r;
        Ok(out)
    });
    play(&p, &urls, 0, 0.0);
    until("the 48 kHz track", || p.status().index == Some(0));
    assert_eq!(p.status().rate, 48_000, "the source rate is reported");
    assert_eq!(p.audio_info().output.map(|o| o.rate), Some(44_100));
    until("halfway", || p.status().position > 0.2);
    until("the 44.1 kHz track", || p.status().index == Some(1));
    until("the end", || p.status().ended);
}

#[test]
fn a_device_change_does_not_retry_a_track_that_crashed_the_player() {
    static OPENS: AtomicUsize = AtomicUsize::new(0);
    let urls = serve_files(vec![silence(8_000, 1.0)]);
    let p = Player::with_output(|_, _, _| {
        OPENS.fetch_add(1, SeqCst);
        panic!("the device crashed")
    });
    play(&p, &urls, 0, 0.0);
    until("the crash", || p.status().error.is_some());
    p.send(Cmd::Device(Some("other".into())));
    until("the device change", || !p.status().busy);
    assert_eq!(OPENS.load(SeqCst), 1, "the crashing track was tried again");
}

#[test]
fn a_track_that_cannot_be_opened_is_skipped_and_the_queue_plays_on() {
    let urls = serve_files(vec![silence(8_000, 0.3), b"not audio at all".repeat(64), silence(8_000, 0.3)]);
    let p = player();
    play(&p, &urls, 0, 0.0);
    until("the third track", || p.status().index == Some(2));
    assert!(p.status().error.is_none(), "{:?}", p.status().error);
    until("the end", || p.status().ended);
}

#[test]
fn a_track_the_server_will_not_send_stops_the_queue_with_its_error() {
    let mut urls = serve_files(vec![silence(8_000, 0.3), silence(8_000, 0.3)]);
    urls.insert(1, urls[0].replace("0.wav", "7.wav"));
    let p = player();
    play(&p, &urls, 0, 0.0);
    until("the error", || p.status().error.is_some());
    assert!(p.status().error.unwrap().starts_with("download failed"));
    assert_ne!(p.status().index, Some(2), "the queue moved on past a server that refused");
}

#[test]
fn a_queue_where_nothing_can_be_opened_stops_with_an_error() {
    let urls = serve_files(vec![silence(8_000, 0.3), b"junk".repeat(64), b"more junk".repeat(64)]);
    let p = player();
    play(&p, &urls, 0, 0.0);
    until("the error", || p.status().error.is_some());
}
