use std::sync::Arc;
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};

use super::output::{Fade, Out, Output, fill, ring};
use super::{Found, Shared};

pub(super) fn open(sh: &Arc<Shared>, rate: u32, channels: usize) -> Result<Out, String> {
    let host = cpal::default_host();
    let chosen = sh.device.lock().unwrap().clone().and_then(|s| s.parse::<cpal::DeviceId>().ok()).and_then(|id| host.device_by_id(&id));
    if let Some(device) = chosen
        && let Ok(out) = build(sh, &host, device, rate, channels)
    {
        return Ok(out);
    }
    let device = host.default_output_device().ok_or("no audio output device")?;
    build(sh, &host, device, rate, channels)
}

fn build(sh: &Arc<Shared>, host: &cpal::Host, device: cpal::Device, rate: u32, channels: usize) -> Result<Out, String> {
    let config = cpal::StreamConfig { channels: channels as cpal::ChannelCount, sample_rate: rate, buffer_size: cpal::BufferSize::Default };
    let (prod, mut cons) = ring(rate, channels);
    let (play, lost) = (sh.clone(), sh.clone());
    let mut fade = Fade::new(channels);
    let stream = device
        .build_output_stream(
            config,
            move |out: &mut [f32], _: &cpal::OutputCallbackInfo| fill(&play, &mut cons, channels, out, &mut fade),
            move |e| match e.kind() {
                cpal::ErrorKind::DeviceNotAvailable => *lost.lost.lock().unwrap() = Some(e.to_string()),
                _ => eprintln!("audio output: {e}"),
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
    Ok(Out::new(sh, Box::new(stream), prod, info))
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
