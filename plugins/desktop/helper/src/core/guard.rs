//! The user always wins: physical mouse movement or keys pause the agent; Esc twice stops it. Decided here, in the
//! helper, never waiting for PKM.

use std::sync::atomic::{AtomicU64, AtomicU8, Ordering};

/// Who a raw input event is from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InputFrom {
    /// This helper's own input (it carries our tag).
    Ours,
    /// A mouse or keyboard Windows names.
    Device,
    /// No device: a precision touchpad, the on-screen keyboard, or other software. Pausing for it is the safe side, so it
    /// counts as the user taking over; it is no proof of a person, so it never lets the agent go on.
    Unnamed,
}

impl InputFrom {
    /// `source`: what Windows says about the message, if it does. Input it calls injected is no device's, named or not.
    pub fn raw(has_device: bool, tagged: bool, source: Source) -> InputFrom {
        match (tagged, has_device && matches!(source.origin, UNAVAILABLE | HARDWARE)) {
            (true, _) => InputFrom::Ours,
            (_, true) => InputFrom::Device,
            _ => InputFrom::Unnamed,
        }
    }
}

/// What we sent without our mark. Each counts for one event that comes back just like it and soon; anything else is somebody else's.
#[derive(Debug, Default)]
pub struct Unmarked(Vec<(u32, u64)>);

impl Unmarked {
    const SOON_MS: u64 = 1000;
    pub const fn new() -> Self {
        Unmarked(Vec::new())
    }
    pub fn sent(&mut self, what: u32, now: u64) {
        self.0.retain(|s| now.saturating_sub(s.1) < Self::SOON_MS);
        self.0.push((what, now));
    }
    pub fn came(&mut self, what: u32, now: u64) -> bool {
        self.0.retain(|s| now.saturating_sub(s.1) < Self::SOON_MS);
        what != 0 && self.0.iter().position(|s| s.0 == what).map(|i| self.0.remove(i)).is_some()
    }
}

/// Windows' own word on where a mouse message comes from (`INPUT_MESSAGE_SOURCE`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Source {
    pub device: i32,
    pub origin: i32,
}

const UNAVAILABLE: i32 = 0;
const HARDWARE: i32 = 1;

/// How long a button event of a named device on the overlay vouches for a click message of unknown origin.
const VOUCH_MS: u64 = 1500;

/// Whether a click on a card or the status bar was made by a person. `since_button`: ms since a button event of a named
/// device on the overlay. Anything not known to be hardware is refused.
pub fn physical_click(tagged: bool, source: Source, since_button: u64) -> bool {
    const MOUSE_TOUCH_PEN_TOUCHPAD: i32 = 2 | 4 | 8 | 16;
    match source.origin {
        _ if tagged => false,
        HARDWARE => source.device & MOUSE_TOUCH_PEN_TOUCHPAD != 0,
        UNAVAILABLE => since_button <= VOUCH_MS,
        _ => false,
    }
}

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

/// When what the user did now happened, by Windows' own stamp (ms): before it waited in any queue. 0: not known.
pub static HAPPENED: AtomicU64 = AtomicU64::new(0);

/// The reason, when it was raised, and when what raised it happened.
#[derive(Default)]
pub struct Interrupt(AtomicU8, AtomicU64, AtomicU64);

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
        if cur == Stop::None as u8 {
            self.1.store(super::now_ms(), Ordering::SeqCst);
            self.2.store(HAPPENED.load(Ordering::SeqCst), Ordering::SeqCst);
        }
        while cur != Stop::Stop as u8 {
            match self.0.compare_exchange(cur, why as u8, Ordering::SeqCst, Ordering::SeqCst) {
                Ok(_) => return,
                Err(now) => cur = now,
            }
        }
    }
    /// The user leaves the computer alone again: only their takeover is over, not a pause or a stop.
    pub fn calm(&self) {
        let _ = self.0.compare_exchange(Stop::Takeover as u8, Stop::None as u8, Ordering::SeqCst, Ordering::SeqCst);
    }
    pub fn since(&self) -> u64 {
        self.1.load(Ordering::SeqCst)
    }
    /// When the user did what raised it, also if it was heard of later.
    pub fn happened(&self) -> u64 {
        self.2.load(Ordering::SeqCst)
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
    /// The last one was for something else.
    pub fn forget(&mut self) {
        self.last = None;
    }
    pub fn press(&mut self, now: u64) -> bool {
        let twice = self.last.is_some_and(|t| now.saturating_sub(t) <= 600);
        self.last = if twice { None } else { Some(now) };
        twice
    }
}

/// Physical mouse movement counts once it leads more than 6 px away within 200 ms. A resting hand, a bump of the table and an
/// optical mouse that trembles where it lies do not: to and fro adds up to nothing.
#[derive(Default)]
pub struct MouseMotion {
    start: u64,
    moved: (f64, f64),
}

impl MouseMotion {
    pub fn delta(&mut self, dx: i32, dy: i32, now: u64) -> bool {
        if now.saturating_sub(self.start) > 200 {
            *self = MouseMotion { start: now, moved: (0.0, 0.0) };
        }
        // As f64: tablets and remote desktops report absolute positions, whose squares overflow i32.
        self.moved = (self.moved.0 + f64::from(dx), self.moved.1 + f64::from(dy));
        let far = self.moved.0.hypot(self.moved.1) > 6.0;
        if far {
            // The next movement counts for itself.
            *self = MouseMotion { start: now, moved: (0.0, 0.0) };
        }
        far
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_unmarked_click_of_ours_counts_once_and_only_soon() {
        let mut u = Unmarked::new();
        u.sent(1, 100);
        assert!(!u.came(4, 110), "another button is the user's");
        assert!(!u.came(0, 110), "a movement is the user's");
        assert!(u.came(1, 120));
        assert!(!u.came(1, 130), "the second one is the user's");
        u.sent(1, 200);
        assert!(!u.came(1, 1300), "too late to be ours");
    }

    #[test]
    fn esc_twice_within_600ms() {
        let mut e = EscEsc::default();
        assert!(!e.press(1000));
        assert!(e.press(1500));
        assert!(!e.press(1600), "a third press starts over");
        assert!(!e.press(3000));
    }

    #[test]
    fn a_raw_event_is_ours_only_by_its_tag() {
        let from = |origin| Source { device: 2, origin };
        for source in [Source::default(), from(1)] {
            assert_eq!(InputFrom::raw(true, false, source), InputFrom::Device);
            assert_eq!(InputFrom::raw(false, false, source), InputFrom::Unnamed, "a precision touchpad");
            assert_eq!(InputFrom::raw(false, true, source), InputFrom::Ours);
            assert_eq!(InputFrom::raw(true, true, source), InputFrom::Ours);
        }
        assert_eq!(InputFrom::raw(true, false, from(2)), InputFrom::Unnamed, "injected, although a device is named");
    }

    #[test]
    fn only_hardware_clicks_press_a_button() {
        const LONG_AGO: u64 = u64::MAX;
        let from = |device, origin| Source { device, origin };
        for (name, device) in [("mouse", 2), ("touch", 4), ("pen", 8), ("touchpad", 16)] {
            assert!(physical_click(false, from(device, 1), LONG_AGO), "{name}: hardware, whether or not raw input named it");
            assert!(!physical_click(true, from(device, 1), 0), "{name}: our tag");
            for (origin, value) in [("injected", 2), ("system", 4), ("one Windows adds later", 8)] {
                assert!(!physical_click(false, from(device, value), 0), "{name}: {origin}, even right after a real click");
            }
        }
        assert!(!physical_click(false, from(1, 1), 0), "a keyboard does not click");
        assert!(!physical_click(false, from(0, 1), 0), "hardware of no known kind");
        // Origin unknown: only right after a button event of a named device on the overlay.
        assert!(physical_click(false, Source::default(), 1500));
        assert!(!physical_click(false, Source::default(), 1501));
        assert!(!physical_click(true, Source::default(), 0));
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
