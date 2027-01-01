//! The folder windows a task opened: closed when it is over, however it ended. Only windows of File Explorer, as nothing in them can be lost; another
//! program may hold what was not saved, and stays. What the user had open before, opened himself or touched is his.
use super::WindowInfo;
use std::collections::HashSet;

pub fn is_folder(w: &WindowInfo) -> bool {
    !w.own && w.app.eq_ignore_ascii_case("explorer.exe") && matches!(w.class.as_str(), "CabinetWClass" | "ExploreWClass")
}

#[derive(Default)]
pub struct Folders {
    on: bool,
    /// There before the task, opened by the user, or touched by him.
    his: HashSet<isize>,
    ours: HashSet<isize>,
    /// When it looked the last time, in ms.
    at: u64,
}

impl Folders {
    pub fn begin(&mut self, open: &[isize], now: u64) {
        *self = Folders { on: true, his: open.iter().copied().collect(), ours: HashSet::new(), at: now };
    }
    /// A window that is new since the last look is PKM's, unless the user did something meanwhile: then nobody knows, and it stays.
    pub fn notice(&mut self, open: &[isize], user_at: u64, now: u64) {
        if !self.on { return; }
        for id in open {
            if self.his.contains(id) { continue; }
            if user_at > self.at && !self.ours.contains(id) { self.his.insert(*id); } else { self.ours.insert(*id); }
        }
        self.at = now;
    }
    pub fn touched(&mut self, id: isize) {
        if self.on { self.his.insert(id); self.ours.remove(&id); }
    }
    /// The task is over: which to close. `open`: front first. `keep`: the first of them is what he asked to see.
    pub fn end(&mut self, open: &[isize], keep: bool) -> Vec<isize> {
        let was = std::mem::take(self);
        open.iter().copied().filter(|id| was.on && was.ours.contains(id)).skip(keep as usize).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_the_task_opened_and_nobody_touched_is_closed() {
        let mut f = Folders::default();
        f.begin(&[1], 100);
        f.notice(&[2, 1], 90, 200);
        // He opened 3 himself; 4 came by itself again later.
        f.notice(&[3, 2, 1], 250, 300);
        f.notice(&[4, 3, 2, 1], 250, 400);
        f.notice(&[5, 4, 3, 2, 1], 250, 500);
        f.touched(5);
        assert_eq!(f.end(&[5, 4, 3, 2, 1], false), [4, 2]);
        assert!(f.end(&[4, 2], false).is_empty(), "once");
    }

    #[test]
    fn the_folder_he_asked_to_see_stays() {
        let mut f = Folders::default();
        f.begin(&[], 100);
        f.notice(&[1], 0, 200);
        f.notice(&[2, 1], 0, 300);
        assert_eq!(f.end(&[2, 1], true), [1]);
        f.notice(&[9], 0, 400);
        assert!(f.end(&[9], false).is_empty(), "without a task nothing is closed");
    }
}
