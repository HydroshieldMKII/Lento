mod player;

use player::{Cmd, Player, Status};
use tauri::State;

/// GETs a Plex URL and returns its JSON (null for empty replies, such as a scrobble).
/// Done here rather than in the page so the webview's CORS and mixed-content rules don't apply.
#[tauri::command]
async fn plex(url: String, token: String) -> Result<serde_json::Value, String> {
    let text = reqwest::Client::new()
        .get(&url)
        .header("Accept", "application/json")
        .header("X-Plex-Token", token)
        .header("X-Plex-Product", "Tonearm")
        .header("X-Plex-Client-Identifier", "tonearm")
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| e.to_string())?
        .text()
        .await
        .map_err(|e| e.to_string())?;
    Ok(serde_json::from_str(&text).unwrap_or_default())
}

#[tauri::command]
fn play(p: State<'_, Player>, urls: Vec<String>, index: usize, at: f64) {
    p.send(Cmd::Play { urls, index, at })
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
    tauri::Builder::default()
        .manage(Player::new())
        .invoke_handler(tauri::generate_handler![plex, play, stop, pause, volume, status])
        .run(tauri::generate_context!())
        .expect("failed to start Tonearm");
}
