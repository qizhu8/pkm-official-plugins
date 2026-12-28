//! The user takes a window of the task by its title and puts it on another screen. Their hand paused the agent, as always;
//! but this drag says where they want it, not that they want the computer, so it goes on by itself after a quiet moment.
//!
//! Known only from two things together: a press of the left button by a mouse Windows names, and Windows' own word that a
//! window is being moved (EVENT_SYSTEM_MOVESIZESTART / -END). Whatever else the user does ends it, and they have to click
//! Resume: another press, the wheel, any key, a drag that ends on the same screen, moving on for long. A program that moves
//! its window by itself sends no such event; then it stays a takeover like any other.

/// From the movement that paused the agent to the press on the title.
pub const REACH_MS: u64 = 4000;
/// From the press to Windows saying that a window moves.
const START_MS: u64 = 500;
/// Without any input after the user let go.
pub const QUIET_MS: u64 = 2000;
/// The hand may still leave the window; who moves on longer has something else in mind.
const LEAVE_MS: u64 = 3000;

#[derive(Debug, Clone, Copy, PartialEq, Default)]
enum At {
    #[default]
    None,
    /// The mouse moved, and that paused the agent.
    Moved(u64),
    Pressed(u64),
    /// Windows moves a window of the task.
    Dragging(isize),
    /// On another screen, since; the last input.
    Put(u64, u64),
}

#[derive(Debug, Default)]
pub struct UserDrag {
    at: At,
}

impl UserDrag {
    /// The mouse moved. `paused_now`: this is what paused the agent.
    pub fn moved(&mut self, now: u64, paused_now: bool) {
        self.at = match self.at {
            _ if paused_now => At::Moved(now),
            At::Put(since, _) if now.saturating_sub(since) <= LEAVE_MS => At::Put(since, now),
            At::Put(..) => At::None,
            at => at,
        };
    }

    /// A button or the wheel. `left`: the left button of a mouse Windows names. `running`: nothing had paused the agent (its
    /// hand was still on the way from Allow or Resume), or this press does.
    pub fn pressed(&mut self, now: u64, left: bool, running: bool) {
        let reached = matches!(self.at, At::Moved(since) if now.saturating_sub(since) <= REACH_MS);
        self.at = if left && (reached || running) { At::Pressed(now) } else { At::None };
    }

    /// Any key, a pause by something else, Resume, the end of the task.
    pub fn over(&mut self) {
        self.at = At::None;
    }

    /// Windows moves a window; `ours`: of the task. Whether it is the user's drag of such a window.
    pub fn started(&mut self, now: u64, window: isize, ours: bool) -> bool {
        self.at = match self.at {
            At::Pressed(at) if ours && now.saturating_sub(at) <= START_MS => At::Dragging(window),
            _ => At::None,
        };
        self.at != At::None
    }

    /// Whether the user moved this window; `elsewhere`: to another screen.
    pub fn ended(&mut self, now: u64, window: isize, elsewhere: bool) -> bool {
        let theirs = self.at == At::Dragging(window);
        self.at = if theirs && elsewhere { At::Put(now, now) } else { At::None };
        theirs
    }

    /// Nothing happened since: the agent may go on. True once.
    pub fn quiet(&mut self, now: u64) -> bool {
        let quiet = matches!(self.at, At::Put(_, last) if now.saturating_sub(last) >= QUIET_MS);
        if quiet {
            self.at = At::None;
        }
        quiet
    }

    /// Whether it waits for the quiet moment.
    pub fn waits(&self) -> bool {
        matches!(self.at, At::Put(..))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The mouse to the title, the drag to the other screen; what comes next is the test's.
    fn dragged() -> UserDrag {
        let mut d = UserDrag::default();
        d.moved(1000, true);
        d.moved(1300, false);
        d.pressed(1500, true, false);
        assert!(d.started(1520, 7, true));
        d.moved(1700, false);
        assert!(d.ended(2500, 7, true) && d.waits());
        d
    }

    #[test]
    fn after_a_drag_to_the_other_screen_it_goes_on_when_it_is_quiet() {
        let mut d = dragged();
        assert!(!d.quiet(4499));
        assert!(d.quiet(4500) && !d.quiet(9000), "once");
        // The hand leaves: two seconds from its last movement.
        let mut d = dragged();
        d.moved(3000, false);
        assert!(!d.quiet(4900) && d.quiet(5000));
        // The first thing the user did, right after Allow.
        let mut d = UserDrag::default();
        d.pressed(10, true, true);
        assert!(d.started(20, 7, true) && d.ended(500, 7, true) && d.quiet(2500));
    }

    #[test]
    fn everything_else_stays_a_takeover() {
        type Then = fn(&mut UserDrag);
        let cases: [(&str, Then); 5] = [("a click", |d| d.pressed(3000, true, false)), ("the wheel", |d| d.pressed(3000, false, false)), ("a key", |d| d.over()),
            ("another drag of something else", |d| { d.pressed(3000, true, false); d.started(3010, 8, false); }), ("moving on and on", |d| (0..50).for_each(|i| d.moved(2600 + i * 100, false)))];
        for (name, then) in cases {
            let mut d = dragged();
            then(&mut d);
            assert!(!d.quiet(60_000), "{name}");
        }
        let drag = |setup: &dyn Fn(&mut UserDrag), ours, elsewhere| {
            let mut d = UserDrag::default();
            setup(&mut d);
            d.started(1520, 7, ours);
            d.ended(2500, 7, elsewhere);
            d.quiet(60_000)
        };
        let reach = |d: &mut UserDrag| { d.moved(1000, true); d.pressed(1500, true, false); };
        assert!(drag(&reach, true, true));
        assert!(!drag(&reach, false, true), "a window that is not the task's");
        assert!(!drag(&reach, true, false), "moved or resized on the same screen");
        assert!(!drag(&|_| {}, true, true), "no press by hand: a program, or PKM's own drag");
        assert!(!drag(&|d| { d.moved(1000, true); d.pressed(1500, false, false) }, true, true), "another button, or a mouse without a name");
        assert!(!drag(&|d| d.pressed(1500, true, false), true, true), "paused for another reason before");
        assert!(!drag(&|d| { d.moved(100, true); d.pressed(5000, true, false) }, true, true), "long after the pause");
        assert!(!drag(&|d| { d.moved(1000, true); d.pressed(1010, true, false) }, true, true), "the window moved long after the press");
    }
}
