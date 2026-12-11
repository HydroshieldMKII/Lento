use serde_json::{Value, json};
use tauri::test::{INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder, mock_context, noop_assets};
use tauri::{Manager, WebviewWindow};

fn app() -> WebviewWindow<MockRuntime> {
    let app = super::build(mock_builder(), super::Player::new()).build(mock_context(noop_assets())).unwrap();
    tauri::WebviewWindowBuilder::new(&app, "main", tauri::WebviewUrl::default()).build().unwrap()
}

fn call(w: &WebviewWindow<MockRuntime>, cmd: &str, args: Value) -> Result<Value, Value> {
    get_ipc_response(
        w,
        tauri::webview::InvokeRequest {
            cmd: cmd.into(),
            callback: tauri::ipc::CallbackFn(0),
            error: tauri::ipc::CallbackFn(1),
            url: "tauri://localhost".parse().unwrap(),
            body: tauri::ipc::InvokeBody::Json(args),
            headers: tauri::http::HeaderMap::default(),
            invoke_key: INVOKE_KEY.to_string(),
        },
    )
    .map(|r| r.deserialize::<Value>().unwrap())
}

#[test]
fn repeat_modes() {
    assert_eq!(["off", "all", "one", "x"].map(super::repeat_mode), [0, 1, 2, 0]);
}

#[test]
fn the_page_drives_the_player_with_the_argument_names_it_sends() {
    let w = app();
    call(&w, "pause", json!({ "paused": true })).unwrap();
    call(&w, "volume", json!({ "volume": 0.5 })).unwrap();
    call(&w, "repeat", json!({ "mode": "one" })).unwrap();
    call(&w, "stop", json!({})).unwrap();
    call(&w, "queue", json!({ "urls": [], "index": 0, "at": 0.0 })).unwrap();
    call(&w, "play", json!({ "urls": null, "index": 3, "at": 0.0 })).unwrap();
    let t = std::time::Instant::now();
    let status = loop {
        let s = call(&w, "status", json!({})).unwrap();
        if s["busy"] == false || t.elapsed().as_secs() > 5 {
            break s;
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
    };
    assert_eq!((status["paused"].clone(), status["index"].clone()), (json!(true), Value::Null));
    assert_eq!(status["error"], "track not in queue");
    let info = call(&w, "audio_info", json!({})).unwrap();
    assert!(info["output"].is_null() && info["hardware"].is_array() && info["rate_matching"].is_array());
    call(&w, "set_output_device", json!({ "id": null })).unwrap();
    assert!(call(&w, "audio_devices", json!({})).unwrap().is_array());
    assert!(call(&w, "pause", json!({})).is_err(), "a missing argument is refused");
}

#[test]
fn the_page_sets_the_server_the_covers_come_from() {
    let w = app();
    call(&w, "set_server", json!({ "url": "http://10.0.0.2:32400/", "token": "t" })).unwrap();
    let server = w.state::<super::plex::Server>().0.lock().unwrap().clone();
    assert_eq!(server, Some(("http://10.0.0.2:32400".into(), "t".into())));
}

#[test]
fn the_page_tells_the_media_center_with_the_argument_names_it_sends() {
    let w = app();
    w.manage(super::media::Media::default());
    call(&w, "media_track", json!({ "title": "t", "artist": "a", "album": "b", "duration": 1.5, "art": null })).unwrap();
    call(&w, "media_state", json!({ "state": "playing", "position": 1.0 })).unwrap();
    assert!(call(&w, "media_track", json!({ "title": "t" })).is_err(), "a missing argument is refused");
}

#[test]
fn the_page_checks_a_sign_in_with_the_argument_names_it_sends() {
    let w = app();
    assert_eq!(call(&w, "signin_check", json!({ "id": 42, "code": "a/b" })), Err(json!("not a sign-in code")));
    assert!(call(&w, "signin_check", json!({ "code": "abc" })).is_err(), "a missing argument is refused");
}

#[test]
fn the_token_is_only_given_to_the_apps_own_pages() {
    let script = super::token_script("a\"b");
    assert!(script.starts_with("if(location.protocol==='tauri:'||location.hostname==='tauri.localhost'"), "{script}");
    assert!(script.ends_with("{window.__lentoToken=\"a\\\"b\";}"), "{script}");
    assert!(!script.contains('*'));
}
