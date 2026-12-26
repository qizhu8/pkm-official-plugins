//! The user always wins: physical mouse movement or keys pause the agent; Esc twice stops it. Decided here, in the
//! helper, never waiting for PKM.

use std::sync::atomic::{AtomicU8, Ordering};

/// Why the agent's input must stop now (shared between the input watcher and the action engine).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum Stop {
    None = 0,
    /// The user moved the mouse, clicked or typed.
    Takeover = 1,
    /// Esc Esc, the shortcut, the overlay's Stop, or PKM said stop.
    Stop = 2,
    /// Pause (overlay, shortcut, lock, PKM).
    Pause = 3,
}

#[derive(Default)]
pub struct Interrupt(AtomicU8);

impl Interrupt {
    pub fn get(&self) -> Stop {
        match self.0.load(Ordering::SeqCst) {
            1 => Stop::Takeover,
            2 => Stop::Stop,
            3 => Stop::Pause,
            _ => Stop::None,
        }
    }
    /// Raise a reason; a stronger one (Stop) is never downgraded.
    pub fn raise(&self, why: Stop) {
        let mut cur = self.0.load(Ordering::SeqCst);
        while cur != Stop::Stop as u8 {
            match self.0.compare_exchange(cur, why as u8, Ordering::SeqCst, Ordering::SeqCst) {
                Ok(_) => return,
                Err(now) => cur = now,
            }
        }
    }
    pub fn clear(&self) {
        self.0.store(0, Ordering::SeqCst);
    }
}

/// Esc pressed twice within 600 ms (physical presses only).
#[derive(Default)]
pub struct EscEsc {
    last: Option<u64>,
}

impl EscEsc {
    pub fn press(&mut self, now: u64) -> bool {
        let twice = self.last.is_some_and(|t| now.saturating_sub(t) <= 600);
        self.last = if twice { None } else { Some(now) };
        twice
    }
}

/// Physical mouse movement counts as taking over once it adds up to more than 6 px within 200 ms (a resting hand or a
/// table bump does not); a button, the wheel or a key always does.
#[derive(Default)]
pub struct MouseMotion {
    start: u64,
    moved: f64,
}

impl MouseMotion {
    pub fn delta(&mut self, dx: i32, dy: i32, now: u64) -> bool {
        if now.saturating_sub(self.start) > 200 {
            self.start = now;
            self.moved = 0.0;
        }
        // As f64: tablets and remote desktops report absolute positions, whose squares overflow i32.
        self.moved += f64::from(dx).hypot(f64::from(dy));
        self.moved > 6.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn esc_twice_within_600ms() {
        let mut e = EscEsc::default();
        assert!(!e.press(1000));
        assert!(e.press(1500));
        assert!(!e.press(1600), "a third press starts over");
        assert!(!e.press(3000));
    }

    #[test]
    fn small_jitter_is_not_a_takeover() {
        let mut m = MouseMotion::default();
        assert!(!m.delta(1, 1, 1000));
        assert!(!m.delta(1, 0, 1050));
        assert!(m.delta(6, 0, 1100));
        assert!(!m.delta(2, 0, 2000), "a new window");
        assert!(m.delta(65_535, 65_535, 3000), "an absolute position");
    }

    #[test]
    fn stop_is_never_downgraded() {
        let i = Interrupt::default();
        i.raise(Stop::Takeover);
        assert_eq!(i.get(), Stop::Takeover);
        i.raise(Stop::Stop);
        i.raise(Stop::Pause);
        assert_eq!(i.get(), Stop::Stop);
        i.clear();
        assert_eq!(i.get(), Stop::None);
    }
}
