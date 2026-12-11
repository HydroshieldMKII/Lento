use std::sync::atomic::Ordering::Relaxed;

use super::engine::Engine;

impl Engine {
    pub(super) fn swap(&mut self, urls: Vec<String>, index: usize, heard: usize, next: usize) {
        let mut marks = self.sh.marks.lock().unwrap();
        marks[heard].index = index;
        if let Some(m) = marks.get_mut(heard + 1) {
            m.index = next;
        }
        drop(marks);
        self.queue = urls;
        self.index = next;
    }

    pub(super) fn can_swap(&self, urls: &[String], index: usize) -> Option<(usize, usize)> {
        let played = self.sh.played.load(Relaxed);
        let marks = self.sh.marks.lock().unwrap();
        let heard = marks.iter().rposition(|m| m.frame <= played)?;
        let url = urls.get(index)?;
        let drained = self.dec.is_none() && self.opening.is_none() && (marks.len() - heard > 1 || played >= self.sh.end.load(Relaxed));
        if drained || self.queue.get(marks[heard].index) != Some(url) {
            return None;
        }
        match marks.len() - heard {
            1 => Some((heard, index)),
            2 => {
                let next = self.after(index, urls.len())?;
                (urls.get(next) == self.queue.get(self.index)).then_some((heard, next))
            }
            _ => None,
        }
    }

    pub(super) fn heard(&self) -> Option<(usize, f64)> {
        let played = self.sh.played.load(Relaxed);
        let marks = self.sh.marks.lock().unwrap();
        let m = marks.iter().rev().find(|m| m.frame <= played)?;
        (played < self.sh.end.load(Relaxed)).then(|| (m.index, m.offset + (played - m.frame) as f64 / f64::from(m.rate)))
    }

    pub(super) fn heard_at(&self, urls: &[String], index: usize) -> Option<f64> {
        let (heard, at) = self.heard()?;
        (urls.get(index).is_some() && self.queue.get(heard) == urls.get(index)).then_some(at)
    }

    pub(super) fn following(&self) -> Option<usize> {
        self.after(self.index, self.queue.len())
    }

    pub(super) fn ahead(&self) -> Vec<String> {
        let mut i = self.index;
        (0..2)
            .map_while(|_| {
                i = self.after(i, self.queue.len())?;
                self.queue.get(i).cloned()
            })
            .collect()
    }

    fn after(&self, i: usize, len: usize) -> Option<usize> {
        match self.sh.repeat.load(Relaxed) {
            _ if len == 0 => None,
            2 => Some(i),
            1 => Some((i + 1) % len),
            _ => Some(i + 1).filter(|&n| n < len),
        }
    }
}
