use std::sync::Arc;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};

use super::Shared;
use super::output::{Fade, Out, Output, fill, ring};

pub(super) fn open(sh: &Arc<Shared>, rate: u32, channels: usize) -> Result<Out, String> {
    let host = cpal::default_host();
    let device = host.default_output_device().ok_or("no audio output device")?;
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
            None,
        )
        .map_err(|e| format!("cannot open the output at {rate} Hz, {channels} ch: {e}"))?;
    stream.play().map_err(|e| e.to_string())?;
    let info = Output {
        host: host.id().name().to_string(),
        device: device.description().map_or_else(|_| String::new(), |d| d.to_string()),
        rate,
        channels,
    };
    Ok(Out::new(sh, Box::new(stream), prod, info))
}
