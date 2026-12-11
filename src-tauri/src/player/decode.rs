use std::sync::Arc;

use symphonia::core::codecs::audio::{AudioDecoder, AudioDecoderOptions};
use symphonia::core::errors::{Error, SeekErrorKind};
use symphonia::core::formats::probe::Hint;
use symphonia::core::formats::{FormatOptions, FormatReader, SeekMode, SeekTo, TrackType};
use symphonia::core::io::{MediaSource, MediaSourceStream, MediaSourceStreamOptions};
use symphonia::core::meta::MetadataOptions;
use symphonia::core::units::Time;

use super::download::Dl;
use super::resample::Resampler;

pub(super) struct Dec {
    format: Box<dyn FormatReader>,
    decoder: Box<dyn AudioDecoder>,
    track: u32,
    pub(super) rate: u32,
    pub(super) channels: usize,
    pub(super) dl: Option<Arc<Dl>>,
    pub(super) prefetched: Vec<String>,
    pub(super) resample: Option<Resampler>,
    pub(super) failed: Option<String>,
    skip: u64,
    done: bool,
}

pub(super) fn open_decoder(src: Box<dyn MediaSource>, at: f64) -> Result<Dec, String> {
    let mss = MediaSourceStream::new(src, MediaSourceStreamOptions::default());
    let mut format = symphonia::default::get_probe()
        .probe(&Hint::new(), mss, FormatOptions::default(), MetadataOptions::default())
        .map_err(|e| e.to_string())?;
    let track = format.default_track(TrackType::Audio).ok_or("no audio track")?;
    let time_base = track.time_base;
    let params = track.codec_params.as_ref().and_then(|p| p.audio()).ok_or("no audio track")?.clone();
    let track = track.id;
    let rate = params.sample_rate.filter(|r| (1..=768_000).contains(r)).ok_or("unsupported sample rate")?;
    let channels = params.channels.as_ref().map_or(2, symphonia::core::audio::Channels::count);
    let decoder =
        symphonia::default::get_codecs().make_audio_decoder(&params, &AudioDecoderOptions::default()).map_err(|e| e.to_string())?;
    let mut skip = 0;
    let mut done = false;
    if at > 0.0 {
        let time = Time::try_from_secs_f64(at).ok_or("bad seek position")?;
        match format.seek(SeekMode::Accurate, SeekTo::Time { time, track_id: Some(track) }) {
            Ok(to) => {
                let ahead = to.required_ts.get().saturating_sub(to.actual_ts.get()).max(0) as u128;
                skip =
                    time_base.map_or(ahead, |tb| ahead * u128::from(tb.numer.get()) * u128::from(rate) / u128::from(tb.denom.get())) as u64;
            }
            Err(Error::SeekError(SeekErrorKind::OutOfRange)) => done = true,
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(Dec { format, decoder, track, rate, channels, dl: None, prefetched: Vec::new(), resample: None, failed: None, skip, done })
}

pub(super) fn next_samples(d: &mut Dec, out: &mut Vec<f32>) -> bool {
    if d.done {
        return false;
    }
    loop {
        let packet = match d.format.next_packet() {
            Ok(Some(p)) => p,
            Ok(None) => return false,
            Err(Error::ResetRequired) => match reset(d) {
                Ok(()) => continue,
                Err(e) => {
                    d.failed = Some(e);
                    return false;
                }
            },
            Err(e) => {
                d.failed = Some(e.to_string());
                return false;
            }
        };
        if packet.track_id != d.track {
            continue;
        }
        match d.decoder.decode(&packet) {
            Ok(buf) if buf.num_planes() != d.channels => {
                d.failed = Some(format!("a packet has {} channels, the track {}", buf.num_planes(), d.channels));
                return false;
            }
            Ok(buf) => {
                buf.copy_to_vec_interleaved(out);
                let early = (d.skip as usize).min(out.len() / d.channels);
                out.drain(..early * d.channels);
                d.skip -= early as u64;
                if d.channels == 1 {
                    *out = out.iter().flat_map(|&s| [s, s]).collect();
                }
                if let Some(r) = d.resample.as_mut() {
                    r.run(out);
                }
                return true;
            }
            Err(Error::DecodeError(_)) => {}
            Err(Error::ResetRequired) => {
                if let Err(e) = reset(d) {
                    d.failed = Some(e);
                    return false;
                }
            }
            Err(e) => {
                d.failed = Some(e.to_string());
                return false;
            }
        }
    }
}

fn reset(d: &mut Dec) -> Result<(), String> {
    let track = d.format.default_track(TrackType::Audio).ok_or("no audio track")?;
    let params = track.codec_params.as_ref().and_then(|p| p.audio()).ok_or("no audio track")?.clone();
    let channels = params.channels.as_ref().map_or(2, symphonia::core::audio::Channels::count);
    if params.sample_rate != Some(d.rate) || channels != d.channels {
        return Err("the stream changed its sample rate or channels".into());
    }
    d.track = track.id;
    d.decoder = symphonia::default::get_codecs().make_audio_decoder(&params, &AudioDecoderOptions::default()).map_err(|e| e.to_string())?;
    Ok(())
}
