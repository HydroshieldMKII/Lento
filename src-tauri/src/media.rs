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
    files: Mutex<()>,
    last: Mutex<Option<String>>,
    #[cfg(test)]
    shown: Mutex<Vec<Option<String>>>,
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
    Media { controls: Mutex::new(controls), ..Media::default() }
}

type Cover = Option<(String, Option<Vec<u8>>)>;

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
    let dir = app.path().app_cache_dir().ok();
    let put = |cover: Cover| {
        let (app, dir, title, artist, album) = (app.clone(), dir.clone(), title.clone(), artist.clone(), album.clone());
        async move {
            let _ = tauri::async_runtime::spawn_blocking(move || {
                let meta = MediaMetadata {
                    title: Some(&title),
                    artist: Some(&artist),
                    album: Some(&album),
                    cover_url: None,
                    duration: length(duration),
                };
                show(&app.state::<Media>(), seq, dir.as_deref(), cover, meta);
            })
            .await;
        }
    };
    match (art, from) {
        (Some(url), Some((base, token))) if crate::plex::is_cover_of(&base, &url) => {
            let local = crate::plex::disk_art(&app, &url).await;
            let remote = async { crate::plex::cached_art(&app, &url, &token).await.ok() };
            publish(&media, seq, crate::plex::key(&url), local, remote, put).await;
        }
        _ => put(None).await,
    }
    Ok(())
}

async fn publish<F: Future<Output = ()>>(
    media: &Media,
    seq: u64,
    key: String,
    local: Option<Vec<u8>>,
    remote: impl Future<Output = Option<Vec<u8>>>,
    put: impl Fn(Cover) -> F,
) {
    if let Some(bytes) = local {
        return put(Some((key, Some(bytes)))).await;
    }
    put(Some((key.clone(), None))).await;
    if media.seq.load(SeqCst) == seq
        && let Some(bytes) = remote.await
    {
        put(Some((key, Some(bytes)))).await;
    }
}

fn show(media: &Media, seq: u64, dir: Option<&Path>, art: Cover, meta: MediaMetadata) {
    let _files = media.files.lock().unwrap();
    if media.seq.load(SeqCst) != seq {
        return;
    }
    let (cover, keep) = match art {
        Some((key, Some(bytes))) => place_cover(dir, Some((key, bytes))),
        Some((key, None)) => reuse(dir, media.last.lock().unwrap().clone(), &key),
        None => (None, None),
    };
    *media.last.lock().unwrap() = keep.clone().filter(|_| cover.is_some());
    #[cfg(test)]
    media.shown.lock().unwrap().push(cover.clone());
    if let Some(c) = media.controls.lock().unwrap().as_mut() {
        let _ = c.set_metadata(MediaMetadata { cover_url: cover.as_deref(), ..meta });
    }
    drop_old_covers(dir, keep.as_deref());
}

fn length(secs: Option<f64>) -> Option<Duration> {
    secs.filter(|d| *d > 0.0).and_then(|d| Duration::try_from_secs_f64(d).ok())
}

fn place_cover(dir: Option<&Path>, art: Option<(String, Vec<u8>)>) -> (Option<String>, Option<String>) {
    let Some((key, bytes)) = art else { return (None, None) };
    let name = format!("{}{key}.{}", cover_prefix(), crate::plex::image_type(&bytes).unwrap_or("jpeg"));
    let url = dir.and_then(|dir| {
        let path = dir.join(&name);
        if std::fs::read(&path).ok().as_deref() != Some(&bytes[..]) {
            let part = dir.join(format!("{name}.part"));
            std::fs::create_dir_all(dir).and_then(|()| std::fs::write(&part, bytes)).and_then(|()| std::fs::rename(&part, &path)).ok()?;
        }
        tauri::Url::from_file_path(&path).ok().map(|u| u.to_string())
    });
    (url, Some(name))
}

fn reuse(dir: Option<&Path>, last: Option<String>, key: &str) -> (Option<String>, Option<String>) {
    let ours = |n: &String| n.strip_prefix(&cover_prefix()).and_then(|r| r.rsplit_once('.')).is_some_and(|(k, _)| k == key);
    let Some((dir, name)) = dir.zip(last.filter(ours)) else { return (None, None) };
    let path = dir.join(&name);
    let url = path.exists().then(|| tauri::Url::from_file_path(&path).ok().map(|u| u.to_string())).flatten();
    (url, Some(name))
}

fn cover_prefix() -> String {
    format!("cover-{}-", std::process::id())
}

fn drop_old_covers(dir: Option<&Path>, keep: Option<&str>) {
    for f in dir.and_then(|d| std::fs::read_dir(d).ok()).into_iter().flatten().flatten() {
        let name = f.file_name().to_string_lossy().into_owned();
        let stale = || f.metadata().and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|age| age > Duration::from_hours(24)));
        if Some(name.as_str()) != keep && (name.starts_with(&cover_prefix()) || name.starts_with("cover-") && stale()) {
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
        let own = |k: &str| format!("cover-{}-{k}", std::process::id());
        let (url, keep) = place_cover(Some(&dir), Some(("abc".into(), b"\x89PNG".to_vec())));
        assert_eq!(keep, Some(own("abc.png")));
        assert!(url.unwrap().starts_with("file://") && dir.join(own("abc.png")).exists());
        let old = std::time::SystemTime::now() - Duration::from_secs(3600);
        let file = std::fs::File::options().write(true).open(dir.join(own("abc.png"))).unwrap();
        file.set_modified(old).unwrap();
        place_cover(Some(&dir), Some(("abc".into(), b"\x89PNG".to_vec())));
        assert_eq!(std::fs::metadata(dir.join(own("abc.png"))).unwrap().modified().unwrap(), old, "the same cover is not written again");
        std::fs::write(dir.join(own("old.jpeg")), b"x").unwrap();
        std::fs::write(dir.join("cover-1-other.png"), b"x").unwrap();
        std::fs::write(dir.join("cover-2-dead.png"), b"x").unwrap();
        let day_old = std::time::SystemTime::now() - Duration::from_hours(25);
        std::fs::File::options().write(true).open(dir.join("cover-2-dead.png")).unwrap().set_modified(day_old).unwrap();
        std::fs::File::options().write(true).open(dir.join(own("abc.png"))).unwrap().set_modified(day_old).unwrap();
        std::fs::write(dir.join("other"), b"x").unwrap();
        drop_old_covers(Some(&dir), keep.as_deref());
        let mut left: Vec<_> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        left.sort();
        assert_eq!(
            left,
            ["cover-1-other.png".into(), own("abc.png"), "other".into()],
            "a recent cover of another copy stays, a day-old one goes unless it is the one in use"
        );
        assert_eq!(place_cover(Some(&dir), None), (None, None));
        assert_eq!(place_cover(None, Some(("k".into(), vec![1]))), (None, Some(own("k.jpeg"))));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_stale_track_change_leaves_the_newer_cover_alone() {
        let dir = std::env::temp_dir().join(format!("lento-stale-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let media = Media::default();
        show(&media, 0, Some(&dir), Some(("new".into(), Some(b"\x89PNG".to_vec()))), MediaMetadata::default());
        media.seq.store(1, SeqCst);
        show(&media, 0, Some(&dir), Some(("old".into(), Some(b"\x89PNG".to_vec()))), MediaMetadata::default());
        let left: Vec<_> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        assert_eq!(left, [format!("cover-{}-new.png", std::process::id())]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_panel_gets_the_title_before_a_cover_that_has_to_be_downloaded() {
        let dir = std::env::temp_dir().join(format!("lento-late-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let media = Media::default();
        let remote = async {
            assert_eq!(*media.shown.lock().unwrap(), [None], "the title waited for the cover");
            Some(b"\x89PNG".to_vec())
        };
        let put = |cover: Cover| {
            show(&media, 0, Some(&dir), cover, MediaMetadata::default());
            async {}
        };
        tauri::async_runtime::block_on(publish(&media, 0, "k".into(), None, remote, put));
        assert!(media.shown.lock().unwrap()[1].as_deref().is_some_and(|u| u.ends_with(&format!("cover-{}-k.png", std::process::id()))));
        let cached = Media::default();
        let never = async { unreachable!() };
        let put = |cover: Cover| {
            show(&cached, 0, Some(&dir), cover, MediaMetadata::default());
            async {}
        };
        tauri::async_runtime::block_on(publish(&cached, 0, "k".into(), Some(b"\x89PNG".to_vec()), never, put));
        assert_eq!(cached.shown.lock().unwrap().len(), 1, "a cached cover is shown at once, without a blank step");
        let failed = async {
            assert_eq!(cached.shown.lock().unwrap().len(), 2, "the next track of the album waited for its cover");
            None
        };
        tauri::async_runtime::block_on(publish(&cached, 0, "k".into(), None, failed, put));
        assert!(cached.shown.lock().unwrap().iter().all(Option::is_some), "the album cover blinked off between its tracks");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
