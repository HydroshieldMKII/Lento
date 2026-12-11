use std::sync::Arc;
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};

use super::output::{Fade, Out, Output, fill, ring};
use super::{Found, Shared};
use crate::log::log;

pub(super) fn open(sh: &Arc<Shared>, rate: u32, channels: usize) -> Result<Out, String> {
    let host = cpal::default_host();
    let stored = sh.device.lock().unwrap().clone();
    if let Some(device) = chosen(&host, stored.as_deref()) {
        match start(sh, &host, &device, rate, channels) {
            Ok(out) => return Ok(out),
            Err(e) => log(format!("chosen output failed, trying the system default: {e}")),
        }
    }
    let device = host.default_output_device().ok_or("no audio output device")?;
    start(sh, &host, &device, rate, channels).inspect_err(|e| log(format!("output failed: {e}")))
}

pub(super) fn chosen(host: &cpal::Host, id: Option<&str>) -> Option<cpal::Device> {
    let found = find(host, id?);
    if found.is_none() {
        log("saved output device not found, using the default");
    }
    found
}

pub(super) fn find(host: &cpal::Host, id: &str) -> Option<cpal::Device> {
    id.parse::<cpal::DeviceId>().ok().and_then(|id| host.device_by_id(&id))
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
    let mut fade = Fade::new(sh, channels);
    fade.tap = Some(sh.meter.lock().unwrap().tap());
    let stream = device
        .build_output_stream(
            config,
            move |out: &mut [f32], _: &cpal::OutputCallbackInfo| fill(&play, &mut cons, channels, out, &mut fade),
            move |e| stream_error(&lost, e),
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

pub(super) fn stream_error(sh: &Shared, e: cpal::Error) {
    let lost = gone(&e);
    let slot = if lost { Ok(sh.notice.lock().unwrap()) } else { sh.notice.try_lock().map_err(drop) };
    if let Ok(mut slot) = slot
        && (lost || slot.is_none())
    {
        *slot = Some(e);
    }
}

pub(super) fn take_error(sh: &Shared, last: &mut Option<(String, Instant)>, now: Instant) -> bool {
    let Some(e) = sh.notice.lock().unwrap().take() else { return false };
    let text = e.to_string();
    if gone(&e) {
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

fn gone(e: &cpal::Error) -> bool {
    matches!(e.kind(), cpal::ErrorKind::DeviceNotAvailable | cpal::ErrorKind::StreamInvalidated)
}

const SKIP: [&str; 16] = [
    "surround",
    "null",
    "dmix",
    "dsnoop",
    "samplerate",
    "speexrate",
    "lavrate",
    "jack",
    "oss",
    "upmix",
    "vdownmix",
    "usbstream",
    "hw:",
    "front:",
    "iec958:",
    "hdmi:",
];

pub(super) fn skipped(id: &str) -> bool {
    SKIP.iter().any(|p| id.starts_with(p))
}

pub fn list() -> Vec<Found> {
    let host = cpal::default_host();
    host.output_devices()
        .into_iter()
        .flatten()
        .filter_map(|d| {
            let id = d.id().ok()?;
            let skip = cfg!(target_os = "linux") && skipped(id.id());
            (!skip).then(|| Found { name: d.description().map_or_else(|_| id.id().to_string(), |n| n.to_string()), id: id.to_string() })
        })
        .collect()
}
