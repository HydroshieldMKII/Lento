use std::time::Duration;

use crate::log::log;

const SERVICE: &str = "io.github.hydroshieldmkii.Lento";
const USER: &str = "plex-token";
const SLOW: Duration = Duration::from_secs(2);

pub fn load() -> Option<String> {
    read(SLOW, || keyring::Entry::new(SERVICE, USER).and_then(|e| e.get_password()), log)
}

fn read(slow: Duration, get: impl FnOnce() -> keyring::Result<String>, say: impl Fn(String) + Sync) -> Option<String> {
    let (done, waiting) = std::sync::mpsc::channel::<()>();
    let say = &say;
    let found = std::thread::scope(|s| {
        s.spawn(move || {
            if waiting.recv_timeout(slow) == Err(std::sync::mpsc::RecvTimeoutError::Timeout) {
                say("reading the saved sign-in is taking long".into());
            }
        });
        let found = get();
        drop(done);
        found
    });
    match found {
        Err(keyring::Error::NoEntry) => None,
        Err(e) => {
            say(format!("could not read the saved sign-in: {e}"));
            None
        }
        Ok(t) => Some(t).filter(|t| !t.is_empty()),
    }
}

#[tauri::command(async)]
pub fn token_save(token: String) {
    let _ = keyring::Entry::new(SERVICE, USER)
        .and_then(|e| e.set_password(&token))
        .inspect_err(|e| log(format!("could not save the sign-in: {e}")));
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    #[test]
    fn a_slow_keyring_is_logged_while_it_is_still_loading() {
        let said = Mutex::new(vec![]);
        let say = |m| said.lock().unwrap().push(m);
        let got = read(
            Duration::from_millis(20),
            || {
                std::thread::sleep(Duration::from_millis(300));
                assert_eq!(said.lock().unwrap().len(), 1, "logged before the load returned");
                Ok("t".into())
            },
            say,
        );
        assert_eq!(got.as_deref(), Some("t"));
        assert_eq!(read(Duration::from_secs(5), || Ok("t".into()), say).as_deref(), Some("t"));
        assert_eq!(read(Duration::from_secs(5), || Err(keyring::Error::NoEntry), say), None);
        assert_eq!(said.lock().unwrap().len(), 1, "a quick load is not logged");
        assert_eq!(read(Duration::from_secs(5), || Ok(String::new()), say), None);
    }
}
