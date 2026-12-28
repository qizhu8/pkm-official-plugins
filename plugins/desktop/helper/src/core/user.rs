//! The user uses the computer while PKM works on it: PKM waits, and goes on by itself when they leave it alone.
//!
//! It waits while the mouse moves, after a click, the wheel or a key, and as long as the pointer rests on one of PKM's own
//! windows. A hand on a mouse that lies still, or an optical mouse that trembles, is not enough (`MouseMotion`). Whoever keeps
//! interrupting has the computer for longer: then PKM waits until they are away, and does not fight for the mouse.
//!
//! Only what the user does comes here, never PKM's own input (guard.rs).

use super::guard::MouseMotion;
use std::collections::VecDeque;

/// Without any movement.
pub const STILL_MS: u64 = 1000;
/// After a click, the wheel or a key: who types thinks in between.
pub const TYPED_MS: u64 = 2000;
/// After they kept interrupting.
pub const AWAY_MS: u64 = 10_000;
/// So often within this time, or so long without a rest.
const OFTEN: usize = 5;
const WITHIN_MS: u64 = 60_000;
/// A button whose release nobody saw (it happened on Windows' secure screen).
const HELD_MS: u64 = 30_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Change {
    /// PKM waits from now on; `long`: until the user is away.
    Waits { long: bool },
    /// It would go on, but the pointer lies on one of PKM's windows.
    OnOwn,
    GoesOn,
}

#[derive(Debug, Clone, Copy)]
struct Busy {
    since: u64,
    /// The last thing they did.
    last: u64,
    /// The last click, wheel or key.
    typed: Option<u64>,
}

#[derive(Default)]
pub struct User {
    motion: MouseMotion,
    busy: Option<Busy>,
    /// Buttons held down.
    down: u8,
    /// When they interrupted lately.
    times: VecDeque<u64>,
    long: bool,
    /// They were told that the pointer lies on a window of PKM.
    told: bool,
    /// The last thing they did at all, also while nobody waited for it.
    last: Option<Busy>,
}

impl User {
    fn did(&mut self, now: u64, typed: bool) -> Option<Change> {
        let note = |b: Option<Busy>| Busy { since: b.map_or(now, |b| b.since), last: now, typed: if typed { Some(now) } else { b.and_then(|b| b.typed) } };
        self.last = Some(note(self.last.filter(|b| now.saturating_sub(b.last) < TYPED_MS)));
        let was = self.busy.replace(note(self.busy));
        if was.is_some() {
            // What it said about the pointer is over.
            return std::mem::take(&mut self.told).then_some(Change::Waits { long: self.long });
        }
        Some(self.interrupts(now))
    }

    fn interrupts(&mut self, now: u64) -> Change {
        self.times.push_back(now);
        while self.times.front().is_some_and(|t| now.saturating_sub(*t) > WITHIN_MS) {
            self.times.pop_front();
        }
        self.long |= self.times.len() >= OFTEN;
        Change::Waits { long: self.long }
    }

    pub fn moved(&mut self, dx: i32, dy: i32, now: u64) -> Option<Change> {
        if self.motion.delta(dx, dy, now) { self.did(now, false) } else { None }
    }

    /// `own`: on one of PKM's windows; that is no work of theirs.
    pub fn pressed(&mut self, own: bool, now: u64) -> Option<Change> {
        self.down = self.down.saturating_add(1);
        self.did(now, !own)
    }

    pub fn released(&mut self, now: u64) {
        self.down = self.down.saturating_sub(1);
        for b in [&mut self.busy, &mut self.last].into_iter().flatten() {
            b.last = now;
        }
    }

    /// The wheel or a key.
    pub fn typed(&mut self, own: bool, now: u64) -> Option<Change> {
        self.did(now, !own)
    }

    /// They work in the window PKM uses: it waits until they are away, or say what they want.
    pub fn stays(&mut self) -> Option<Change> {
        (self.busy.is_some() && !std::mem::replace(&mut self.long, true)).then_some(Change::Waits { long: true })
    }

    /// PKM gets the computer now: a task begins, or a question was answered. The hand that just clicked is still on the mouse.
    pub fn begins(&mut self, now: u64) -> Option<Change> {
        self.fresh();
        self.busy = self.last.filter(|b| now.saturating_sub(b.last) < STILL_MS).map(|b| Busy { since: now, typed: None, ..b });
        self.busy.map(|_| Change::Waits { long: false })
    }

    /// Resume: at once.
    pub fn fresh(&mut self) {
        let last = self.last;
        *self = User { last, ..User::default() };
    }

    pub fn is_busy(&self) -> bool {
        self.busy.is_some()
    }

    /// Asked again and again. `own`: the pointer is on one of PKM's windows now.
    pub fn look(&mut self, own: bool, now: u64) -> Option<Change> {
        let b = self.busy?;
        let since = |t: u64| now.saturating_sub(t);
        if !self.long && since(b.since) >= WITHIN_MS && since(b.last) < STILL_MS {
            self.long = true;
            return Some(Change::Waits { long: true });
        }
        let held = self.down > 0 && since(b.last) < HELD_MS;
        let rest = if self.long { since(b.last) >= AWAY_MS } else { since(b.last) >= STILL_MS && b.typed.is_none_or(|t| since(t) >= TYPED_MS) };
        if held || !rest {
            return None;
        }
        if own {
            return (!std::mem::replace(&mut self.told, true)).then_some(Change::OnOwn);
        }
        if std::mem::take(&mut self.long) {
            self.times.clear();
        }
        (self.busy, self.down, self.told) = (None, 0, false);
        Some(Change::GoesOn)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const WAITS: Option<Change> = Some(Change::Waits { long: false });
    const LONG: Option<Change> = Some(Change::Waits { long: true });
    const ON: Option<Change> = Some(Change::GoesOn);

    /// When it goes on after `from`, looked at every 50 ms.
    fn goes_on(u: &mut User, own: bool, from: u64) -> Option<u64> {
        (0..2400).map(|i| from + i * 50).find(|t| u.look(own, *t) == ON).map(|t| t - from)
    }

    #[test]
    fn it_waits_while_the_mouse_moves_and_goes_on_when_it_is_still() {
        let mut u = User::default();
        assert_eq!(u.look(false, 0), None, "nobody is there");
        assert_eq!(u.moved(40, 0, 1000), WAITS);
        assert_eq!(u.moved(40, 0, 1900), None, "it waits already");
        assert_eq!(u.look(false, 2800), None);
        assert_eq!((u.look(false, 2900), u.look(false, 9000)), (ON, None), "a second after the last movement, once");
        // On the task list, a card, or Resume: as long as the pointer rests there.
        u.moved(40, 0, 10_000);
        assert_eq!((u.look(true, 10_900), u.look(true, 11_000), u.look(true, 11_050)), (None, Some(Change::OnOwn), None), "they are told once why it waits");
        assert_eq!(goes_on(&mut u, true, 10_000), None);
        assert_eq!(goes_on(&mut u, false, 200_000), Some(0));
    }

    #[test]
    fn a_mouse_that_lies_still_does_not_hold_it_up() {
        let mut u = User::default();
        // An optical mouse on a bad surface, 125 times a second.
        for i in 0..20_000u64 {
            assert_eq!(u.moved(if i % 2 == 0 { 2 } else { -2 }, [1, 0, -1][i as usize % 3], i * 8), None, "{i}");
        }
        u.moved(50, 0, 200_000);
        for i in 0..20u64 {
            u.moved(1, 0, 200_100 + i * 60);
        }
        assert_eq!(goes_on(&mut u, false, 200_000), Some(1000), "trembling after the movement does not count either");
    }

    #[test]
    fn after_a_click_or_a_key_it_waits_two_seconds() {
        let mut u = User::default();
        assert_eq!(u.pressed(false, 1000), WAITS);
        u.released(1100);
        assert_eq!(goes_on(&mut u, false, 1100), Some(1900));
        assert_eq!(u.typed(false, 5000), WAITS);
        u.typed(false, 6500);
        assert_eq!(goes_on(&mut u, false, 6500), Some(2000));
        // The movement after the click does not shorten it, and a click on PKM's own card is only the hand.
        u.pressed(false, 10_000);
        u.released(10_050);
        u.moved(30, 0, 10_100);
        assert_eq!(goes_on(&mut u, false, 10_100), Some(1900));
        u.pressed(true, 20_000);
        u.released(20_100);
        assert_eq!(goes_on(&mut u, false, 20_100), Some(1000));
        // While a button is held it is theirs; one whose release was not seen ends some time.
        u.pressed(false, 30_000);
        assert_eq!(goes_on(&mut u, false, 30_000), Some(30_000));
    }

    #[test]
    fn who_keeps_interrupting_has_it_until_they_are_away() {
        let mut u = User::default();
        for i in 0..4 {
            assert_eq!(u.moved(40, 0, i * 5000), WAITS, "{i}");
            assert_eq!(goes_on(&mut u, false, i * 5000), Some(1000));
        }
        assert_eq!(u.moved(40, 0, 20_000), LONG, "the fifth time within a minute");
        assert_eq!(goes_on(&mut u, false, 20_000), Some(10_000));
        assert_eq!(u.moved(40, 0, 31_000), WAITS, "then it starts over");
        // Rarely enough it never gets there.
        let mut u = User::default();
        for i in 0..20 {
            assert_eq!(u.moved(40, 0, i * 16_000), WAITS);
            goes_on(&mut u, false, i * 16_000);
        }
        // A minute without a rest.
        let mut u = User::default();
        u.moved(40, 0, 0);
        let told: Vec<u64> = (1..700u64).filter(|i| { u.moved(40, 0, i * 100); u.look(false, i * 100 + 50) == LONG }).collect();
        assert_eq!(told, [600]);
        assert_eq!(goes_on(&mut u, false, 69_900), Some(10_000));
    }

    #[test]
    fn resume_is_at_once_and_an_answer_waits_for_the_hand() {
        let mut u = User::default();
        (0..5).for_each(|i| { u.moved(40, 0, i * 3000); goes_on(&mut u, false, i * 3000); });
        u.moved(40, 0, 15_000);
        u.fresh();
        assert!(!u.is_busy());
        assert_eq!(u.moved(40, 0, 15_100), WAITS, "and what was before does not count any more");
        // Yes was clicked half a second ago.
        let mut u = User::default();
        u.pressed(true, 1000);
        u.released(1080);
        assert_eq!(u.begins(1500), WAITS);
        assert_eq!(goes_on(&mut u, false, 1500), Some(600));
        assert_eq!(u.begins(9000), None, "answered long ago, or on the phone");
        // In the window PKM uses.
        u.typed(false, 10_000);
        assert_eq!((u.stays(), u.stays()), (LONG, None));
        assert_eq!(goes_on(&mut u, false, 10_000), Some(10_000));
        assert_eq!(User::default().stays(), None);
    }
}
