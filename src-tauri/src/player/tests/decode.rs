use std::io::Cursor;

use super::super::decode::{next_samples, open_decoder};
use super::{decode_all, pcm24, silence, wav};

#[test]
fn decodes_24bit_bit_exact() {
    let (samples, data) = pcm24(9600);
    let mut d = open_decoder(Box::new(Cursor::new(wav(96_000, 24, 2, &data))), 0.0).unwrap();
    assert_eq!((d.rate, d.channels), (96_000, 2));
    assert_eq!(decode_all(&mut d), samples);
}

#[test]
fn a_seek_starts_at_the_asked_frame() {
    let (samples, data) = pcm24(96_000);
    let mut d = open_decoder(Box::new(Cursor::new(wav(48_000, 24, 2, &data))), 0.3).unwrap();
    let skip = (0.3 * 48_000.0) as usize * 2;
    assert_eq!(decode_all(&mut d), samples[skip..]);
}

#[test]
fn mono_plays_on_both_channels() {
    let data: Vec<u8> = [1000i16, -2000, 3000].iter().flat_map(|s| s.to_le_bytes()).collect();
    let mut d = open_decoder(Box::new(Cursor::new(wav(44_100, 16, 1, &data))), 0.0).unwrap();
    assert_eq!(d.channels, 1);
    let mut out = vec![];
    assert!(next_samples(&mut d, &mut out));
    let back: Vec<i32> = out.iter().map(|s| (s * 32_768.0).round() as i32).collect();
    assert_eq!(back, [1000, 1000, -2000, -2000, 3000, 3000]);
}

#[test]
fn a_packet_with_other_channels_than_the_header_ends_the_track() {
    let mut d = open_decoder(Box::new(Cursor::new(wav(44_100, 16, 1, &[0; 4000]))), 0.0).unwrap();
    d.channels = 2;
    assert!(!next_samples(&mut d, &mut vec![]));
    assert_eq!(d.failed.as_deref(), Some("a packet has 1 channels, the track 2"));
}

#[test]
fn bad_input_is_an_error_not_a_crash() {
    let err = |bytes: Vec<u8>, at: f64| open_decoder(Box::new(Cursor::new(bytes)), at).err().unwrap();
    assert!(err(b"not audio at all".to_vec(), 0.0).contains("no suitable format reader"));
    assert_eq!(err(wav(44_100, 16, 2, &[0; 400]), f64::INFINITY), "bad seek position");
    assert_eq!(err(wav(4_000_000_000, 8, 1, &[0; 400]), 0.0), "unsupported sample rate");
}

#[test]
fn a_seek_past_the_end_opens_with_nothing_left() {
    let mut d = open_decoder(Box::new(Cursor::new(silence(8_000, 0.05))), 5.0).unwrap();
    let mut out = Vec::new();
    assert!(!next_samples(&mut d, &mut out));
    assert_eq!(out, Vec::<f32>::new());
}

#[test]
fn a_file_cut_short_ends_with_its_error_and_a_whole_one_without() {
    let file = silence(8_000, 1.0);
    let mut whole = open_decoder(Box::new(Cursor::new(file.clone())), 0.0).unwrap();
    decode_all(&mut whole);
    assert_eq!(whole.failed, None);
    let cut = file[..file.len() * 3 / 4].to_vec();
    let mut d = open_decoder(Box::new(Cursor::new(cut)), 0.0).unwrap();
    decode_all(&mut d);
    assert!(d.failed.as_deref().is_some_and(|e| e.contains("end of file")), "{:?}", d.failed);
}

#[test]
fn a_chained_stream_plays_past_the_point_where_its_format_restarts() {
    let file = include_bytes!("chained.ogg").to_vec();
    let mut d = open_decoder(Box::new(Cursor::new(file)), 0.0).unwrap();
    let frames = decode_all(&mut d).len() / 2;
    assert!(d.failed.is_none(), "{:?}", d.failed);
    assert!(frames > 80_000, "both links decode: {frames} frames");
}
