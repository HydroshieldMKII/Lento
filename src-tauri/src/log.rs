use std::collections::VecDeque;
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
    eprintln!("{text}");
    let at = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX));
    let mut lines = LINES.lock().unwrap_or_else(PoisonError::into_inner);
    if lines.len() == KEEP {
        lines.pop_front();
    }
    lines.push_back(Line { at, text });
}

#[tauri::command]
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
}
