use std::collections::VecDeque;
use std::io::Write;
use std::sync::{Mutex, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

const KEEP: usize = 200;

static LINES: Mutex<VecDeque<Line>> = Mutex::new(VecDeque::new());

#[derive(serde::Serialize, Clone, Debug, PartialEq)]
pub struct Line {
    at: u64,
    pub(crate) text: String,
}

pub fn log(text: impl Into<String>) {
    let text = text.into();
    let _ = writeln!(std::io::stderr(), "{text}");
    let at = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX));
    let mut lines = LINES.lock().unwrap_or_else(PoisonError::into_inner);
    if lines.len() == KEEP {
        lines.pop_front();
    }
    lines.push_back(Line { at, text });
}

#[tauri::command(async)]
pub fn logs() -> Vec<Line> {
    LINES.lock().unwrap_or_else(PoisonError::into_inner).iter().cloned().collect()
}

#[cfg(test)]
mod tests {
    use super::{KEEP, log, logs};

    #[test]
    fn keeps_only_the_latest_lines() {
        for i in 0..KEEP + 5 {
            log(format!("line {i}"));
        }
        let all = logs();
        assert_eq!(all.len(), KEEP);
        assert!(all.iter().any(|l| l.text == format!("line {}", KEEP + 4)));
        assert!(all.iter().all(|l| l.text != "line 0"));
    }

    #[test]
    fn logging_goes_on_when_nobody_reads_the_output() {
        if std::env::var_os("LENTO_CLOSED_STDERR").is_some() {
            for i in 0..100 {
                log(format!("line {i}"));
                std::thread::sleep(std::time::Duration::from_millis(2));
            }
            return;
        }
        let mut child = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["log::tests::logging_goes_on_when_nobody_reads_the_output", "--exact", "--nocapture"])
            .env("LENTO_CLOSED_STDERR", "1")
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        drop(child.stderr.take());
        assert!(child.wait().unwrap().success());
    }
}
