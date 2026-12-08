use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering::SeqCst};
use std::time::Duration;

use souvlaki::{MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig, SeekDirection};
use tauri::{AppHandle, Emitter, Manager, State};

pub struct Media {
    controls: Mutex<Option<MediaControls>>,
    seq: AtomicU64,
}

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
        MediaControlEvent::Seek(dir) => ("skip", signed(dir, 10.0)),
        _ => return None,
    })
}

pub fn start(app: &AppHandle) -> Media {
    let app = app.clone();
    let controls = MediaControls::new(PlatformConfig { display_name: "Lento", dbus_name: "lento", hwnd: None })
        .and_then(|mut c| {
            c.attach(move |e| {
                if matches!(e, MediaControlEvent::Quit) {
                    app.exit(0);
                } else if matches!(e, MediaControlEvent::Raise) {
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.show().and_then(|_| w.unminimize()).and_then(|_| w.set_focus());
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
    server: State<'_, crate::plex::Server>,
    title: String,
    artist: String,
    album: String,
    duration: Option<f64>,
    art: Option<String>,
) -> Result<(), String> {
    let seq = media.seq.fetch_add(1, SeqCst) + 1;
    let from = server.0.lock().unwrap().clone();
    let art = match (art, from) {
        (Some(url), Some((base, token))) if crate::plex::is_cover_of(&base, &url) => {
            crate::plex::cached_art(&app, &url, &token).await.ok().map(|b| (crate::plex::key(&url), b))
        }
        _ => None,
    };
    let mut controls = media.controls.lock().unwrap();
    let (Some(c), true) = (controls.as_mut(), media.seq.load(SeqCst) == seq) else { return Ok(()) };
    let dir = app.path().app_cache_dir().ok();
    let keep = art.as_ref().map(|(k, b)| format!("cover-{k}.{}", crate::plex::image_type(b)));
    let cover = dir.as_ref().zip(art).zip(keep.as_ref()).and_then(|((dir, (_, b)), name)| {
        let path = dir.join(name);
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
    for f in dir.and_then(|d| std::fs::read_dir(d).ok()).into_iter().flatten().flatten() {
        let name = f.file_name().to_string_lossy().into_owned();
        if name.starts_with("cover-") && Some(&name) != keep.as_ref() {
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
