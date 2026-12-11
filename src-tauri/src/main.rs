mod log;
mod media;
mod player;
mod plex;

use player::{Cmd, Player, Status};
use tauri::{Manager, State};

#[tauri::command]
fn play(p: State<'_, Player>, urls: Option<Vec<String>>, index: usize, at: f64) {
    p.send(Cmd::Play { urls, index, at });
}

#[tauri::command]
fn queue(p: State<'_, Player>, urls: Vec<String>, index: usize, at: f64) {
    p.send(Cmd::Queue { urls, index, at });
}

#[tauri::command]
fn repeat(p: State<'_, Player>, mode: String) {
    p.set_repeat(repeat_mode(&mode));
}

fn repeat_mode(mode: &str) -> u8 {
    match mode {
        "all" => 1,
        "one" => 2,
        _ => 0,
    }
}

#[tauri::command]
fn stop(p: State<'_, Player>) {
    p.send(Cmd::Stop);
}

#[tauri::command]
fn pause(p: State<'_, Player>, paused: bool) {
    p.set_paused(paused);
}

#[tauri::command]
fn volume(p: State<'_, Player>, volume: f32) {
    p.set_volume(volume);
}

#[tauri::command]
fn status(p: State<'_, Player>) -> Status {
    p.status()
}

#[tauri::command]
fn audio_info(p: State<'_, Player>) -> player::AudioInfo {
    p.audio_info()
}

#[tauri::command]
fn set_output_device(p: State<'_, Player>, id: Option<String>) {
    p.set_device(id);
}

#[tauri::command]
fn levels(p: State<'_, Player>) -> player::Levels {
    p.levels()
}

#[tauri::command(async)]
fn audio_devices() -> Vec<player::Found> {
    player::devices()
}

fn token_script(token: &str) -> String {
    let dev = if cfg!(debug_assertions) { "||location.origin==='http://localhost:5173'" } else { "" };
    format!(
        "if(location.protocol==='tauri:'||location.hostname==='tauri.localhost'{dev}){{window.__lentoToken={};}}",
        serde_json::to_string(token).unwrap()
    )
}

fn main() {
    player::follow_file_rate();
    let builder = match plex::secret::load() {
        Some(t) => tauri::Builder::default().append_invoke_initialization_script(token_script(&t)),
        None => tauri::Builder::default(),
    };
    build(builder, Player::new())
        .setup(|app| {
            app.manage(media::start(app.handle()));
            plex::prune_art(app.handle());
            match app.path().app_data_dir() {
                Ok(dir) => plex::set_client_id(plex::load_client_id(&dir)),
                Err(e) => log::log(format!("no data folder, every install shares one client id: {e}")),
            }
            if let Some(window) = app.get_webview_window("main") {
                #[cfg(target_os = "linux")]
                let _ = window.with_webview(|view| {
                    use webkit2gtk::{SecurityManagerExt, WebContextExt, WebViewExt};
                    if let Some(security) = view.inner().context().and_then(|c| c.security_manager()) {
                        security.register_uri_scheme_as_cors_enabled("art");
                    }
                });
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(2));
                    let _ = window.show();
                });
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("failed to start Lento");
}

fn build<R: tauri::Runtime>(builder: tauri::Builder<R>, player: Player) -> tauri::Builder<R> {
    builder
        .manage(player)
        .manage(plex::Server::default())
        .register_asynchronous_uri_scheme_protocol("art", |ctx, request, responder| {
            plex::cover(ctx.app_handle().clone(), &request, responder);
        })
        .invoke_handler(tauri::generate_handler![
            plex::proxy::plex,
            plex::art::set_server,
            plex::signin::signin_start,
            plex::signin::signin_check,
            plex::secret::token_save,
            play,
            queue,
            repeat,
            stop,
            pause,
            volume,
            status,
            audio_info,
            set_output_device,
            audio_devices,
            levels,
            log::logs,
            media::media_track,
            media::media_state
        ])
}

#[cfg(test)]
mod tests;
