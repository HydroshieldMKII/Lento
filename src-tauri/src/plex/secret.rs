const SERVICE: &str = "io.github.hydroshieldmkii.Lento";
const USER: &str = "plex-token";

pub fn load() -> Option<String> {
    keyring::Entry::new(SERVICE, USER).and_then(|e| e.get_password()).ok().filter(|t| !t.is_empty())
}

#[tauri::command(async)]
pub fn token_save(token: String) {
    let _ = keyring::Entry::new(SERVICE, USER).and_then(|e| e.set_password(&token));
}
