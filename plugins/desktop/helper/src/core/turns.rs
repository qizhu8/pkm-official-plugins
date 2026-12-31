//! Several drawings at once with one mouse: each has a thread and a clock of its own, and the mouse goes from one to the other in short pieces. What needs no mouse
//! (planning, waiting until a stroke is seen, looking) goes on beside the others. The one whose turn it is next is the one that needs what the hand holds already;
//! nobody waits longer than `LONGEST`, so all of them are seen to grow.

use std::sync::atomic::{AtomicU64, Ordering::SeqCst};
use std::sync::{Condvar, Mutex, MutexGuard};

/// Nobody waits longer than this for the mouse, whatever the others hold (ms).
pub const LONGEST: u64 = 1500;
/// A turn is so long when changing the tool costs nothing, and never longer than the other (ms).
pub const PIECE: (u64, u64) = (100, 900);
/// What the hand holds: where its colour and its pen are chosen. The same place is the same tool, whoever asks.
pub type Tool = ([i32; 2], [i32; 2]);

#[derive(Default)]
struct Queue {
    busy: bool,
    /// Who waits, for which tool, since when.
    waits: Vec<(usize, Option<Tool>, u64)>,
    held: Option<Tool>,
    last: Option<usize>,
}
#[derive(Default)]
pub struct Turns {
    queue: Mutex<Queue>,
    free: Condvar,
    /// How often the hand went from one to another, and how often it could keep its tool then.
    pub changes: AtomicU64,
    pub kept: AtomicU64,
}
fn locked<T>(m: &Mutex<T>) -> MutexGuard<'_, T> { m.lock().unwrap_or_else(|e| e.into_inner()) }

/// Who is next: the one that has waited too long, else one that needs what the hand holds, else the one that has waited longest.
fn next(q: &Queue, now: u64) -> Option<usize> {
    let oldest = q.waits.iter().min_by_key(|w| w.2)?;
    if now.saturating_sub(oldest.2) >= LONGEST { return Some(oldest.0); }
    q.waits.iter().filter(|w| q.held.is_some() && w.1 == q.held && Some(w.0) != q.last).min_by_key(|w| w.2).or(Some(oldest)).map(|w| w.0)
}

/// One of the drawings: which it is, and how long it has waited, which its own clock leaves out.
pub struct Lane<'a> {
    pub turns: &'a Turns,
    pub id: usize,
    pub waited: AtomicU64,
    now: &'a (dyn Fn() -> u64 + Sync),
}
/// The mouse is its own until this goes.
pub struct Turn<'a> {
    turns: &'a Turns,
    /// Somebody else had it since: the hand holds another tool, unless it is this one.
    pub changed: bool,
    pub held: Option<Tool>,
}
impl<'a> Lane<'a> {
    pub fn new(turns: &'a Turns, id: usize, now: &'a (dyn Fn() -> u64 + Sync)) -> Lane<'a> { Lane { turns, id, waited: AtomicU64::new(0), now } }
    /// Its own time: what it drew, planned and looked, never what the others took.
    pub fn now(&self) -> u64 { (self.now)().saturating_sub(self.waited.load(SeqCst)) }
    /// `wants`: the tool of its next stroke.
    pub fn turn(&self, wants: Option<Tool>) -> Turn<'a> {
        let from = (self.now)();
        let mut q = locked(&self.turns.queue);
        q.waits.push((self.id, wants, from));
        while q.busy || next(&q, (self.now)()) != Some(self.id) {
            q = self.turns.free.wait_timeout(q, std::time::Duration::from_millis(20)).unwrap_or_else(|e| e.into_inner()).0;
        }
        q.waits.retain(|w| w.0 != self.id);
        q.busy = true;
        // Without a tool of its own (Esc, a look how fast it goes) it says nothing of what the hand holds.
        let (changed, held) = (q.last != Some(self.id), q.held);
        if wants.is_some() { (q.last, q.held) = (Some(self.id), None); }
        if changed && wants.is_some() {
            self.turns.changes.fetch_add(1, SeqCst);
            if wants == held { self.turns.kept.fetch_add(1, SeqCst); }
        }
        self.waited.fetch_add((self.now)().saturating_sub(from), SeqCst);
        Turn { turns: self.turns, changed, held }
    }
    /// Time it lost to the others otherwise, such as for a look while one of them draws.
    pub fn lost(&self, ms: u64) { self.waited.fetch_add(ms, SeqCst); }
}
impl Turn<'_> {
    pub fn holds(&self, tool: Tool) { locked(&self.turns.queue).held = Some(tool); }
}
impl Drop for Turn<'_> {
    fn drop(&mut self) {
        locked(&self.turns.queue).busy = false;
        self.turns.free.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_same_tool_goes_first_and_nobody_waits_for_ever() {
        let mut q = Queue { waits: vec![(0, Some(([1, 0], [0, 0])), 100), (1, Some(([2, 0], [0, 0])), 200)], held: Some(([2, 0], [0, 0])), ..Default::default() };
        assert_eq!(next(&q, 300), Some(1), "it needs what the hand holds");
        assert_eq!(next(&q, 100 + LONGEST), Some(0), "it has waited long enough");
        q.held = Some(([5, 0], [0, 0]));
        assert_eq!(next(&q, 300), Some(0), "nobody needs it: the one that came first");
        // The one that just had it does not get it again and again while another one wants the same.
        q = Queue { waits: vec![(0, Some(([2, 0], [0, 0])), 250), (1, Some(([2, 0], [0, 0])), 260)], held: Some(([2, 0], [0, 0])), last: Some(0), ..Default::default() };
        assert_eq!(next(&q, 300), Some(1));
    }

    #[test]
    fn each_has_its_own_clock_and_only_one_has_the_mouse() {
        let (turns, now, both) = (Turns::default(), || super::super::now_ms(), AtomicU64::new(0));
        let from = now();
        let own: Vec<u64> = std::thread::scope(|s| {
            (0..3).map(|id| {
                let (turns, now, both) = (&turns, &now, &both);
                s.spawn(move || {
                    let lane = Lane::new(turns, id, now);
                    let began = lane.now();
                    for _ in 0..10 {
                        let t = lane.turn(Some(([id as i32, 0], [0, 0])));
                        assert_eq!(both.fetch_add(1, SeqCst), 0, "two have the mouse");
                        std::thread::sleep(std::time::Duration::from_millis(10));
                        both.fetch_sub(1, SeqCst);
                        drop(t);
                    }
                    lane.now() - began
                })
            }).collect::<Vec<_>>().into_iter().map(|h| h.join().unwrap()).collect()
        });
        let all = now() - from;
        assert!(all >= 300 && own.iter().all(|t| *t < all * 6 / 10), "{own:?} of {all}");
    }
}
