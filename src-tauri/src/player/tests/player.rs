use std::sync::atomic::Ordering::*;
use std::thread;
use std::time::Duration;

use super::super::{Cmd, Mark, Player};
use super::{fake_device, serve_files, silence, until, wav};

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
    p.sh.marks.lock().unwrap().push(Mark { index: 0, frame: 0, offset: 0.0, rate: 44_100 });
    p.sh.end.store(0, Relaxed);
    assert!(p.status().ended);
    p.sh.busy.store(1, SeqCst);
    let s = p.status();
    assert!(s.busy && !s.ended, "a waiting command: the old end says nothing about it");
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
