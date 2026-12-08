mod media;
mod player;
mod plex;

use player::{Cmd, Player, Status};
use tauri::{Manager, State};

#[tauri::command]
fn play(p: State<'_, Player>, urls: Option<Vec<String>>, index: usize, at: f64) {
    p.send(Cmd::Play { urls, index, at })
}

#[tauri::command]
fn queue(p: State<'_, Player>, urls: Vec<String>, index: usize, at: f64) {
    p.send(Cmd::Queue { urls, index, at })
}

#[tauri::command]
fn repeat(p: State<'_, Player>, mode: String) {
    p.set_repeat(match mode.as_str() {
        "all" => 1,
        "one" => 2,
        _ => 0,
    })
}

#[tauri::command]
fn stop(p: State<'_, Player>) {
    p.send(Cmd::Stop)
}

#[tauri::command]
fn pause(p: State<'_, Player>, paused: bool) {
    p.set_paused(paused)
}

#[tauri::command]
fn volume(p: State<'_, Player>, volume: f32) {
    p.set_volume(volume)
}

#[tauri::command]
fn status(p: State<'_, Player>) -> Status {
    p.status()
}

fn main() {
    #[cfg(target_os = "linux")]
    if ["/proc/driver/nvidia", "/sys/module/nvidia"].iter().any(|p| std::path::Path::new(p).exists()) && std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        unsafe { std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1") }
    }
    player::follow_file_rate();
    tauri::Builder::default()
        .manage(Player::new())
        .manage(plex::Server::default())
        .register_asynchronous_uri_scheme_protocol("art", |ctx, request, responder| {
            plex::cover(ctx.app_handle().clone(), request, responder)
        })
        .setup(|app| {
            app.manage(media::start(app.handle()));
            plex::prune_art(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            plex::plex, plex::set_server, play, queue, repeat, stop, pause, volume, status, media::media_track, media::media_state
        ])
        .run(tauri::generate_context!())
        .expect("failed to start Lento");
}
