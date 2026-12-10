use std::collections::hash_map::RandomState;
use std::hash::BuildHasher;
use std::path::Path;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering::SeqCst};
use std::time::Duration;

use souvlaki::{MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig, SeekDirection};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

#[derive(Default)]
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

fn bus_name() -> String {
    format!("lento.instance{:016x}", RandomState::new().hash_one(()))
}

pub fn start(app: &AppHandle) -> Media {
    let app = app.clone();
    let name = bus_name();
    let controls = MediaControls::new(PlatformConfig { display_name: "Lento", dbus_name: &name, hwnd: None })
        .and_then(|mut c| {
            c.attach(move |e| {
                if matches!(e, MediaControlEvent::Quit) {
                    app.exit(0);
                } else if matches!(e, MediaControlEvent::Raise) {
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.show().and_then(|()| w.unminimize()).and_then(|()| w.set_focus());
                    }
                } else if let Some(a) = action(&e) {
                    let _ = app.emit("media", a);
                }
            })?;
            Ok(c)
        })
        .inspect_err(|e| crate::log::log(format!("media center unavailable: {e:?}")))
        .ok();
    Media { controls: Mutex::new(controls), seq: AtomicU64::new(0) }
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn media_track<R: Runtime>(
    app: AppHandle<R>,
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
    let (cover, keep) = place_cover(dir.as_deref(), art);
    let _ = c.set_metadata(MediaMetadata {
        title: Some(&title),
        artist: Some(&artist),
        album: Some(&album),
        cover_url: cover.as_deref(),
        duration: length(duration),
    });
    drop_old_covers(dir.as_deref(), keep.as_deref());
    Ok(())
}

fn length(secs: Option<f64>) -> Option<Duration> {
    secs.filter(|d| *d > 0.0).and_then(|d| Duration::try_from_secs_f64(d).ok())
}

fn place_cover(dir: Option<&Path>, art: Option<(String, Vec<u8>)>) -> (Option<String>, Option<String>) {
    let Some((key, bytes)) = art else { return (None, None) };
    let name = format!("cover-{key}.{}", crate::plex::image_type(&bytes).unwrap_or("jpeg"));
    let url = dir.and_then(|dir| {
        let path = dir.join(&name);
        std::fs::create_dir_all(dir).and_then(|()| std::fs::write(&path, bytes)).ok()?;
        tauri::Url::from_file_path(&path).ok().map(|u| u.to_string())
    });
    (url, Some(name))
}

fn drop_old_covers(dir: Option<&Path>, keep: Option<&str>) {
    for f in dir.and_then(|d| std::fs::read_dir(d).ok()).into_iter().flatten().flatten() {
        let name = f.file_name().to_string_lossy().into_owned();
        if name.starts_with("cover-") && Some(name.as_str()) != keep {
            let _ = std::fs::remove_file(f.path());
        }
    }
}

fn playback(state: &str, position: f64) -> MediaPlayback {
    let progress = Duration::try_from_secs_f64(position.max(0.0)).ok().map(MediaPosition);
    match state {
        "playing" => MediaPlayback::Playing { progress },
        "paused" => MediaPlayback::Paused { progress },
        _ => MediaPlayback::Stopped,
    }
}

#[tauri::command]
pub fn media_state(media: State<'_, Media>, state: String, position: f64) {
    if let Some(c) = media.controls.lock().unwrap().as_mut() {
        let _ = c.set_playback(playback(&state, position));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn buttons_map_to_page_actions() {
        let s = Duration::from_secs_f64;
        assert_eq!(action(&MediaControlEvent::Play), Some(("play", 0.0)));
        assert_eq!(action(&MediaControlEvent::Pause), Some(("pause", 0.0)));
        assert_eq!(action(&MediaControlEvent::Toggle), Some(("toggle", 0.0)));
        assert_eq!(action(&MediaControlEvent::Stop), Some(("pause", 0.0)));
        assert_eq!(action(&MediaControlEvent::Next), Some(("next", 0.0)));
        assert_eq!(action(&MediaControlEvent::Previous), Some(("previous", 0.0)));
        assert_eq!(action(&MediaControlEvent::SetPosition(MediaPosition(s(30.0)))), Some(("seek", 30.0)));
        assert_eq!(action(&MediaControlEvent::SeekBy(SeekDirection::Backward, s(5.0))), Some(("skip", -5.0)));
        assert_eq!(action(&MediaControlEvent::SeekBy(SeekDirection::Forward, s(2.5))), Some(("skip", 2.5)));
        assert_eq!(action(&MediaControlEvent::Seek(SeekDirection::Forward)), Some(("skip", 10.0)));
        assert_eq!(action(&MediaControlEvent::Raise), None);
    }

    #[test]
    fn each_running_copy_gets_its_own_media_center_name() {
        let (a, b) = (bus_name(), bus_name());
        assert!(a.starts_with("lento.instance") && a.len() == 30, "{a}");
        assert_ne!(a, b);
    }

    #[test]
    fn states_and_lengths_for_the_media_center() {
        let at = |p: f64| Some(MediaPosition(Duration::from_secs_f64(p)));
        assert!(matches!(playback("playing", 3.0), MediaPlayback::Playing { progress } if progress == at(3.0)));
        assert!(matches!(playback("paused", -1.0), MediaPlayback::Paused { progress } if progress == at(0.0)));
        assert!(matches!(playback("stopped", 1.0), MediaPlayback::Stopped));
        assert_eq!(length(Some(2.5)), Some(Duration::from_millis(2500)));
        assert!(matches!(playback("playing", 1e300), MediaPlayback::Playing { progress: None }));
        assert!(matches!(playback("paused", f64::NAN), MediaPlayback::Paused { progress } if progress == at(0.0)));
        assert_eq!(length(Some(f64::NAN)), None);
        assert_eq!(length(Some(1e300)), None);
        assert_eq!(length(Some(0.0)), None);
        assert_eq!(length(None), None);
    }

    #[test]
    fn one_cover_file_per_track_named_after_its_art() {
        let dir = std::env::temp_dir().join(format!("lento-covers-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let (url, keep) = place_cover(Some(&dir), Some(("abc".into(), b"\x89PNG".to_vec())));
        assert_eq!(keep.as_deref(), Some("cover-abc.png"));
        assert!(url.unwrap().starts_with("file://") && dir.join("cover-abc.png").exists());
        std::fs::write(dir.join("cover-old.jpeg"), b"x").unwrap();
        std::fs::write(dir.join("other"), b"x").unwrap();
        drop_old_covers(Some(&dir), keep.as_deref());
        let mut left: Vec<_> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        left.sort();
        assert_eq!(left, ["cover-abc.png", "other"]);
        assert_eq!(place_cover(Some(&dir), None), (None, None));
        assert_eq!(place_cover(None, Some(("k".into(), vec![1]))), (None, Some("cover-k.jpeg".into())));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
