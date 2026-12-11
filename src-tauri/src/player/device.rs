use std::sync::Arc;
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};

use super::output::{Fade, Out, Output, fill, ring};
use super::{Found, Shared};
use crate::log::log;

pub(super) fn open(sh: &Arc<Shared>, rate: u32, channels: usize) -> Result<Out, String> {
    let host = cpal::default_host();
    let chosen = sh.device.lock().unwrap().clone().and_then(|s| s.parse::<cpal::DeviceId>().ok()).and_then(|id| host.device_by_id(&id));
    if let Some(device) = chosen {
        match start(sh, &host, &device, rate, channels) {
            Ok(out) => return Ok(out),
            Err(e) => log(format!("chosen output failed, trying the system default: {e}")),
        }
    }
    let device = host.default_output_device().ok_or("no audio output device")?;
    start(sh, &host, &device, rate, channels).inspect_err(|e| log(format!("output failed: {e}")))
}

fn start(sh: &Arc<Shared>, host: &cpal::Host, device: &cpal::Device, rate: u32, channels: usize) -> Result<Out, String> {
    let first = match build(sh, host, device, rate, channels) {
        Ok(out) => return Ok(out),
        Err(e) => e,
    };
    let native = device.default_output_config().map_err(|e| format!("{first}; {e}"))?.sample_rate();
    if native == rate {
        return Err(first);
    }
    let mut out = build(sh, host, device, native, channels).map_err(|e| format!("{first}; {e}"))?;
    log(format!("{first}; converting {rate} Hz to {native} Hz"));
    out.want = rate;
    Ok(out)
}

fn build(sh: &Arc<Shared>, host: &cpal::Host, device: &cpal::Device, rate: u32, channels: usize) -> Result<Out, String> {
    let config = cpal::StreamConfig { channels: channels as cpal::ChannelCount, sample_rate: rate, buffer_size: cpal::BufferSize::Default };
    let (prod, mut cons) = ring(rate, channels);
    let (play, lost) = (sh.clone(), sh.clone());
    let mut logged = None;
    let mut fade = Fade::new(channels);
    fade.tap = Some(sh.meter.lock().unwrap().tap());
    let stream = device
        .build_output_stream(
            config,
            move |out: &mut [f32], _: &cpal::OutputCallbackInfo| fill(&play, &mut cons, channels, out, &mut fade),
            move |e| {
                stream_error(&lost, &mut logged, &e, Instant::now());
            },
            Some(Duration::from_secs(5)),
        )
        .map_err(|e| format!("{e} (output at {rate} Hz, {channels} ch)"))?;
    stream.play().map_err(|e| e.to_string())?;
    let info = Output {
        host: host.id().name().to_string(),
        device: device.description().map_or_else(|_| String::new(), |d| d.to_string()),
        rate,
        channels,
    };
    log(format!("output open: {} at {rate} Hz, {channels} ch", info.device));
    Ok(Out::new(sh, Box::new(stream), prod, info))
}

pub(super) const QUIET: Duration = Duration::from_secs(5);

pub(super) fn stream_error(sh: &Shared, last: &mut Option<(String, Instant)>, e: &cpal::Error, now: Instant) -> bool {
    let text = e.to_string();
    if e.kind() == cpal::ErrorKind::DeviceNotAvailable {
        *sh.lost.lock().unwrap() = Some(text);
        return false;
    }
    if last.as_ref().is_some_and(|(seen, at)| *seen == text && now.saturating_duration_since(*at) <= QUIET) {
        return false;
    }
    log(format!("audio output: {text}"));
    *last = Some((text, now));
    true
}

const SKIP: [&str; 12] =
    ["surround", "null", "dmix", "dsnoop", "samplerate", "speexrate", "lavrate", "jack", "oss", "upmix", "vdownmix", "usbstream"];

pub fn list() -> Vec<Found> {
    let host = cpal::default_host();
    host.output_devices()
        .into_iter()
        .flatten()
        .filter_map(|d| {
            let id = d.id().ok()?;
            let skip = cfg!(target_os = "linux") && SKIP.iter().any(|p| id.id().starts_with(p));
            (!skip).then(|| Found { name: d.description().map_or_else(|_| id.id().to_string(), |n| n.to_string()), id: id.to_string() })
        })
        .collect()
}
