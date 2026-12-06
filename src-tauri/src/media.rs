//! The OS media center (MPRIS on Linux, Now Playing on macOS): shows the playing track and passes its
//! buttons to the page as the `media` event. Best-effort: any failure here leaves playback alone.
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering::SeqCst};
use std::time::Duration;

use souvlaki::{MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig, SeekDirection};
use tauri::{AppHandle, Emitter, Manager, State};

pub struct Media {
    controls: Mutex<Option<MediaControls>>,
    seq: AtomicU64, // the latest media_track call; an older one finishing late must not win
}

/// What a media center button asks the page to do: (action, seconds).
fn action(e: &MediaControlEvent) -> Option<(&'static str, f64)> {
    let signed = |dir: &SeekDirection, secs: f64| if matches!(dir, SeekDirection::Backward) { -secs } else { secs };
    Some(match e {
        MediaControlEvent::Play => ("play", 0.0),
        MediaControlEvent::Pause | MediaControlEvent::Stop => ("pause", 0.0),
        MediaControlEvent::Toggle => ("toggle", 0.0),
        MediaControlEvent::Next => ("next", 0.0),
        MediaControlEvent::Previous => ("previous", 0.0),
        MediaControlEvent::SetPosition(MediaPosition(p)) => ("seek", p.as_secs_f64()),
        MediaControlEvent::SeekBy(dir, d) => ("skip", signed(dir, d.as_secs_f64())),
        MediaControlEvent::Seek(dir) => ("skip", signed(dir, 10.0)), // macOS; MPRIS sends SeekBy
        _ => return None,
    })
}

pub fn start(app: &AppHandle) -> Media {
    let app = app.clone();
    let controls = MediaControls::new(PlatformConfig { display_name: "Lento", dbus_name: "lento", hwnd: None })
        .and_then(|mut c| {
            c.attach(move |e| {
                if matches!(e, MediaControlEvent::Raise) {
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.show().and_then(|_| w.set_focus());
                    }
                } else if let Some(a) = action(&e) {
                    let _ = app.emit("media", a);
                }
            })?;
            Ok(c)
        })
        .inspect_err(|e| eprintln!("media center unavailable: {e:?}"))
        .ok();
    Media { controls: Mutex::new(controls), seq: AtomicU64::new(0) }
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn media_track(
    app: AppHandle,
    media: State<'_, Media>,
    title: String,
    artist: String,
    album: String,
    duration: Option<f64>,
    art: Option<String>,
    token: String,
) -> Result<(), String> {
    let seq = media.seq.fetch_add(1, SeqCst) + 1;
    let bytes = match art {
        Some(url) => crate::cached_art(&app, &url, &token).await.ok(),
        None => None,
    };
    let mut controls = media.controls.lock().unwrap();
    let (Some(c), true) = (controls.as_mut(), media.seq.load(SeqCst) == seq) else { return Ok(()) };
    // A new file per track: media centers cache covers by their URL.
    let dir = app.path().app_cache_dir().ok();
    let cover = dir.as_ref().zip(bytes).and_then(|(dir, b)| {
        let path = dir.join(format!("cover-{seq}.jpg"));
        std::fs::create_dir_all(dir).and_then(|_| std::fs::write(&path, b)).ok()?;
        tauri::Url::from_file_path(&path).ok().map(|u| u.to_string())
    });
    let _ = c.set_metadata(MediaMetadata {
        title: Some(&title),
        artist: Some(&artist),
        album: Some(&album),
        cover_url: cover.as_deref(),
        duration: duration.filter(|d| d.is_finite() && *d > 0.0).map(Duration::from_secs_f64),
    });
    let keep = format!("cover-{seq}.jpg");
    for f in dir.and_then(|d| std::fs::read_dir(d).ok()).into_iter().flatten().flatten() {
        let name = f.file_name().to_string_lossy().into_owned();
        if name.starts_with("cover-") && name.ends_with(".jpg") && name != keep {
            let _ = std::fs::remove_file(f.path());
        }
    }
    Ok(())
}

#[tauri::command]
pub fn media_state(media: State<'_, Media>, state: String, position: f64) {
    let progress = Some(MediaPosition(Duration::from_secs_f64(position.max(0.0))));
    let playback = match state.as_str() {
        "playing" => MediaPlayback::Playing { progress },
        "paused" => MediaPlayback::Paused { progress },
        _ => MediaPlayback::Stopped,
    };
    if let Some(c) = media.controls.lock().unwrap().as_mut() {
        let _ = c.set_playback(playback);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn buttons_map_to_page_actions() {
        let s = Duration::from_secs_f64;
        assert_eq!(action(&MediaControlEvent::Toggle), Some(("toggle", 0.0)));
        assert_eq!(action(&MediaControlEvent::Stop), Some(("pause", 0.0)));
        assert_eq!(action(&MediaControlEvent::SetPosition(MediaPosition(s(30.0)))), Some(("seek", 30.0)));
        assert_eq!(action(&MediaControlEvent::SeekBy(SeekDirection::Backward, s(5.0))), Some(("skip", -5.0)));
        assert_eq!(action(&MediaControlEvent::SeekBy(SeekDirection::Forward, s(2.5))), Some(("skip", 2.5)));
        assert_eq!(action(&MediaControlEvent::Raise), None);
    }
}
