//! The user's screens and the one the agent works on, as plain numbers. All rectangles are physical pixels of Windows'
//! virtual desktop, where the primary screen is at 0,0 and others may lie left of it or above it (negative numbers).
//!
//! A task has one screen, its home: the one the user chose, else the one where they clicked Allow. The windows it opens or
//! uses are brought there (`Workplace`, placement.rs). Only what cannot be moved makes the agent go along instead.

use super::placement::Placed;
use super::{Point, Rect};
use serde_json::{json, Value};

#[derive(Debug, Clone, PartialEq)]
pub struct Monitor {
    /// Windows' device name (`\\.\DISPLAY2`): it stays while others come and go.
    pub name: String,
    /// What the user calls it: 1, 2, … (`numbered`).
    pub number: u32,
    pub bounds: Rect,
    /// Without the taskbar.
    pub work: Rect,
    /// 1.0 at 100 %.
    pub scale: f64,
    pub primary: bool,
}

/// Numbers as in Windows' display settings: by the number in the device name. After docking these have gaps (1, 5, 6),
/// which the settings do not show, so they are counted from 1 again.
pub fn numbered(mut monitors: Vec<Monitor>) -> Vec<Monitor> {
    let device = |m: &Monitor| {
        let digits: String = m.name.chars().rev().take_while(char::is_ascii_digit).collect();
        digits.chars().rev().collect::<String>().parse().unwrap_or(u32::MAX)
    };
    monitors.sort_by(|a, b| (device(a), &a.name).cmp(&(device(b), &b.name)));
    for (i, m) in monitors.iter_mut().enumerate() {
        m.number = i as u32 + 1;
    }
    monitors
}

/// Where a screen is among the others, when they are in one row or one column: `left`, `middle`, `right`, `top`,
/// `bottom`. Else nothing, rather than something the user would have to think about.
pub fn place_of(monitors: &[Monitor], m: &Monitor) -> &'static str {
    let along = |start: fn(&Rect) -> i32, length: fn(&Rect) -> i32, names: [&'static str; 3]| {
        let mut order: Vec<&Monitor> = monitors.iter().collect();
        order.sort_by_key(|m| start(&m.bounds));
        let apart = order.windows(2).all(|w| start(&w[0].bounds) + length(&w[0].bounds) <= start(&w[1].bounds));
        let at = order.iter().position(|o| o.name == m.name)?;
        match (apart, order.len(), at) {
            (true, 2, 0) | (true, 3, 0) => Some(names[0]),
            (true, 3, 1) => Some(names[1]),
            (true, 2, 1) | (true, 3, 2) => Some(names[2]),
            _ => None,
        }
    };
    along(|r| r.x, |r| r.width, ["left", "middle", "right"]).or_else(|| along(|r| r.y, |r| r.height, ["top", "middle", "bottom"])).unwrap_or("")
}

pub fn at(monitors: &[Monitor], p: Point) -> Option<&Monitor> {
    monitors.iter().find(|m| m.bounds.contains(p))
}

pub fn primary(monitors: &[Monitor]) -> Option<&Monitor> {
    monitors.iter().find(|m| m.primary).or(monitors.first())
}

/// The screen a window is on: the one with most of it, else (it is outside of all) the nearest.
pub fn of_window(monitors: &[Monitor], r: Rect) -> Option<&Monitor> {
    let shared = |m: &Monitor| m.bounds.intersect(r).map_or(0, |i| i.width as i64 * i.height as i64);
    let most = monitors.iter().rev().max_by_key(|m| shared(m)).filter(|m| shared(m) > 0);
    most.or_else(|| {
        let c = r.center();
        monitors.iter().min_by_key(|m| {
            let b = m.bounds;
            let (dx, dy) = ((b.x - c.x).max(c.x - (b.x + b.width - 1)).max(0) as i64, (b.y - c.y).max(c.y - (b.y + b.height - 1)).max(0) as i64);
            dx * dx + dy * dy
        })
    })
}

/// Where a window goes when it is brought from one screen to another: as large as it looked, at the same relative place,
/// and wholly inside the part without the taskbar. `resizable`: else it keeps its size.
pub fn fit(r: Rect, from: &Monitor, to: &Monitor, resizable: bool) -> Rect {
    let factor = if resizable && from.scale > 0.0 { to.scale / from.scale } else { 1.0 };
    let along = |start: i32, length: i32, f: (i32, i32), t: (i32, i32)| {
        let wanted = (length as f64 * factor).round() as i32;
        let new = if resizable { wanted.min(t.1) } else { wanted };
        let (room, free) = ((f.1 - length).max(0), (t.1 - new).max(0));
        let part = if room > 0 { ((start - f.0) as f64 / room as f64).clamp(0.0, 1.0) } else { 0.0 };
        (t.0 + (part * free as f64).round() as i32, new)
    };
    let (x, width) = along(r.x, r.width, (from.work.x, from.work.width), (to.work.x, to.work.width));
    let (y, height) = along(r.y, r.height, (from.work.y, from.work.height), (to.work.y, to.work.height));
    Rect { x, y, width, height }
}

/// The rectangle around all screens.
#[cfg(test)]
pub fn desk(monitors: &[Monitor]) -> Rect {
    monitors.iter().map(|m| m.bounds).reduce(|a, b| a.union(b)).unwrap_or_default()
}

/// `SendInput`'s absolute coordinates for a pixel of the virtual desktop. Windows multiplies by the size, divides by 65536
/// and drops the rest, so the value is rounded up: rounding down would land one pixel before the target.
pub fn absolute(p: Point, desk: Rect) -> (i32, i32) {
    let along = |v: i32, start: i32, size: i32| {
        let size = size.max(1) as i64;
        (((v - start) as i64).clamp(0, size - 1) * 65_536 + size - 1).div_euclid(size) as i32
    };
    (along(p.x, desk.x, desk.width), along(p.y, desk.y, desk.height))
}

/// The window in front, as far as choosing a screen goes.
#[derive(Debug, Clone, Copy)]
pub struct Ahead {
    pub id: isize,
    pub rect: Rect,
    /// The task may use it, and it is a window (not the taskbar or the desktop, which are everywhere).
    pub usable: bool,
    /// It can be brought to another screen (Start and other parts of Windows cannot).
    pub movable: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Step {
    Stay,
    /// The agent works on another screen now.
    Changed,
    /// This window of the task is on another screen: it belongs home.
    Bring(isize),
    /// The screen the user chose is gone, or there is none at all: only the user can say how to go on.
    Gone,
}

/// How often a window that goes to another screen by itself is brought back before the agent goes along with it.
const TRIES: u8 = 2;

/// A window the task opened or works in.
#[derive(Debug, Clone, Default)]
struct Used {
    id: isize,
    /// Where it was before PKM moved it, if it is the user's (it was there before the task). None: nothing to put back.
    origin: Option<Placed>,
    /// Where PKM left it. When it is somewhere else, somebody moved it.
    put: Option<Placed>,
    /// The screen it was on when last looked at.
    screen: String,
    tries: u8,
    /// The user put it where it is: PKM never moves it again.
    theirs: bool,
}

/// The program an `open` waits for, and the windows there were before.
#[derive(Debug, Clone, Default)]
struct Expected {
    app: String,
    before: Vec<isize>,
}

/// The screen the agent works on, and the windows of its task.
#[derive(Debug, Clone, Default)]
pub struct Workplace {
    /// The screen of the task, where its windows belong.
    home: String,
    /// The user chose it on the card: nothing is looked at or done anywhere else.
    chosen: bool,
    current: String,
    /// The window in front and its screen when that was last looked at: only a change makes the agent go along, so it can
    /// also look at another screen than the one with the active window.
    seen: Option<(isize, String)>,
    /// Windows that are the user's: there before the task, or since they had the computer in between.
    known: Vec<isize>,
    used: Vec<Used>,
    expected: Option<Expected>,
    /// The agent clicked or pressed something since the last look: what comes to the front now is its doing.
    acted: bool,
}

impl Workplace {
    /// A task begins. `chosen`: the screen's number, if the user chose one. `allowed`: where they clicked Allow (their
    /// pointer). `windows`: those open now; they are the user's.
    pub fn begin(monitors: &[Monitor], chosen: Option<u32>, allowed: Option<&Monitor>, front: Option<Ahead>, windows: Vec<isize>) -> Workplace {
        let picked = chosen.and_then(|n| monitors.iter().find(|m| m.number == n));
        let home = picked.or(allowed).or_else(|| primary(monitors)).map(|m| m.name.clone()).unwrap_or_default();
        Workplace { current: home.clone(), home, chosen: picked.is_some(), seen: seen(monitors, front), known: windows, ..Default::default() }
    }

    pub fn current<'a>(&self, monitors: &'a [Monitor]) -> Option<&'a Monitor> {
        named(monitors, &self.current).or_else(|| primary(monitors))
    }

    /// Where the windows of the task belong.
    pub fn home<'a>(&self, monitors: &'a [Monitor]) -> Option<&'a Monitor> {
        named(monitors, &self.home)
    }

    pub fn chosen<'a>(&self, monitors: &'a [Monitor]) -> Option<&'a Monitor> {
        self.home(monitors).filter(|_| self.chosen)
    }

    /// The model wants to see another screen.
    pub fn look_at(&mut self, monitors: &[Monitor], number: u32, front: Option<Ahead>) -> Result<(), String> {
        let Some(m) = monitors.iter().find(|m| m.number == number) else { return Err(format!("there is no screen {number}")) };
        if let Some(chosen) = self.chosen(monitors).filter(|c| c.name != m.name) {
            return Err(format!("the user chose screen {} for this task; screen {number} is not looked at", chosen.number));
        }
        self.current = m.name.clone();
        self.seen = seen(monitors, front);
        Ok(())
    }

    /// PKM starts `app` now (empty: nobody knows which program will show it).
    pub fn opening(&mut self, app: &str, before: Vec<isize>) {
        self.expected = Some(Expected { app: app.to_lowercase(), before });
    }

    /// The agent clicks, types or presses keys now.
    pub fn acts(&mut self) {
        self.acted = true;
    }

    /// PKM opened this window, or needs it.
    pub fn uses(&mut self, id: isize) {
        self.expected = None;
        self.entry(id);
    }

    fn entry(&mut self, id: isize) -> &mut Used {
        let i = self.used.iter().position(|u| u.id == id).unwrap_or_else(|| {
            self.used.push(Used { id, ..Default::default() });
            self.used.len() - 1
        });
        &mut self.used[i]
    }

    /// Whether a window belongs to the task: it opened it, works in it, or waits for one of this program.
    pub fn belongs(&self, id: isize, app: &str) -> bool {
        self.used.iter().any(|u| u.id == id) || self.expected.as_ref().is_some_and(|e| e.fits(id, app))
    }

    /// Whether PKM works in this window: the last one it opened or used.
    pub fn works_in(&self, id: isize) -> bool {
        self.used.iter().any(|u| u.id == id) && self.seen.as_ref().is_some_and(|(seen, _)| *seen == id)
    }

    /// Whether PKM moves this window of its task home now.
    pub fn wants_home(&self, monitors: &[Monitor], w: &Ahead) -> bool {
        let used = self.used.iter().find(|u| u.id == w.id);
        w.usable && w.movable && used.is_some_and(|u| !u.theirs && u.tries < TRIES)
            && self.home(monitors).zip(of_window(monitors, w.rect)).is_some_and(|(home, at)| home.name != at.name)
    }

    /// Before a look and after the agent brought a window up: where it works now. `app`: the program of the window in front.
    pub fn follow(&mut self, monitors: &[Monitor], front: Option<Ahead>, app: &str) -> Step {
        if monitors.is_empty() || self.chosen && self.home(monitors).is_none() {
            // Once the user resumes, the choice is over: that screen does not exist any more.
            self.chosen = false;
            return Step::Gone;
        }
        let before = self.current.clone();
        let fallback = || front.and_then(|f| of_window(monitors, f.rect)).or_else(|| primary(monitors)).map(|m| m.name.clone()).unwrap_or_default();
        if self.home(monitors).is_none() {
            self.home = fallback();
        }
        if named(monitors, &self.current).is_none() {
            self.current = fallback();
        }
        let now = seen(monitors, front);
        if let Some((f, at)) = front.filter(|f| f.usable).zip(now.as_ref().map(|(_, at)| at.clone())) {
            let (changed, new) = (now != self.seen, !self.known.contains(&f.id));
            let expected = self.expected.as_ref().is_some_and(|e| e.fits(f.id, app));
            if changed && (new || self.acted || expected) || new && expected {
                self.uses(f.id);
            } else if self.acted && at == self.current {
                self.entry(f.id);
            }
            if self.wants_home(monitors, &f) {
                return Step::Bring(f.id);
            }
            if changed && (!self.chosen || at == self.home) {
                self.current = at.clone();
            }
            if let Some(u) = self.used.iter_mut().find(|u| u.id == f.id) {
                u.screen = at;
            }
        }
        (self.seen, self.acted) = (now, false);
        if self.current == before { Step::Stay } else { Step::Changed }
    }

    /// PKM brought a window home, or could not: then it does not try again, and goes along with it (`follow`), unless the
    /// user chose the screen.
    pub fn brought(&mut self, monitors: &[Monitor], id: isize, moved: Option<(Placed, Placed)>) {
        let (home, theirs) = (self.home.clone(), self.known.contains(&id));
        let u = self.entry(id);
        match moved {
            Some((from, to)) => {
                u.tries += 1;
                u.origin = u.origin.or(theirs.then_some(from));
                u.screen = of_window(monitors, to.rect).map(|m| m.name.clone()).unwrap_or_default();
                u.put = Some(to);
                self.current = home;
            }
            None => u.tries = TRIES,
        }
        // The next look decides again where it is.
        self.seen = None;
    }

    /// The user put a window of the task somewhere with their own hand: it stays there, and the task goes on on that screen.
    pub fn put_by_user(&mut self, monitors: &[Monitor], id: isize, rect: Rect) {
        let Some(at) = of_window(monitors, rect).map(|m| m.name.clone()) else { return };
        self.expected = None;
        let u = self.entry(id);
        (u.theirs, u.origin, u.screen) = (true, None, at.clone());
        (self.home, self.current, self.seen) = (at.clone(), at.clone(), Some((id, at)));
    }

    /// The user had the computer: what they opened is theirs, and where they put a window of the task it stays. `front`:
    /// the window in front.
    pub fn resumed(&mut self, monitors: &[Monitor], windows: &[(isize, String, Rect)], front: Option<isize>) {
        self.acted = false;
        for (id, app, rect) in windows {
            let at = of_window(monitors, *rect).map(|m| m.name.clone()).unwrap_or_default();
            let moved = self.used.iter().any(|u| u.id == *id && !u.screen.is_empty() && u.screen != at);
            if moved && front == Some(*id) {
                self.put_by_user(monitors, *id, *rect);
            } else if moved {
                self.entry(*id).theirs = true;
            } else if !self.belongs(*id, app) && !self.known.contains(id) {
                self.known.push(*id);
            }
        }
    }

    /// The windows PKM moved that are the user's: where PKM left them, and where they were.
    pub fn to_put_back(&self) -> Vec<(isize, Placed, Placed)> {
        self.used.iter().filter(|u| !u.theirs).filter_map(|u| Some((u.id, u.put?, u.origin?))).collect()
    }
}

impl Expected {
    fn fits(&self, id: isize, app: &str) -> bool {
        if self.app.is_empty() { !self.before.contains(&id) } else { app.eq_ignore_ascii_case(&self.app) }
    }
}

fn named<'a>(monitors: &'a [Monitor], name: &str) -> Option<&'a Monitor> {
    monitors.iter().find(|m| m.name == name)
}

fn seen(monitors: &[Monitor], front: Option<Ahead>) -> Option<(isize, String)> {
    front.map(|f| (f.id, of_window(monitors, f.rect).map(|m| m.name.clone()).unwrap_or_default()))
}

/// For PKM: which screens there are. `current`: the one worked on.
pub fn list(monitors: &[Monitor], current: Option<&str>) -> Vec<Value> {
    monitors.iter().map(|m| json!({ "id": m.name, "number": m.number, "place": place_of(monitors, m), "x": m.bounds.x, "y": m.bounds.y,
        "width": m.bounds.width, "height": m.bounds.height, "scale": m.scale, "primary": m.primary, "current": current == Some(m.name.as_str()) })).collect()
}

/// Layouts the tests of every part use: what people have on their desks.
#[cfg(test)]
pub mod desks {
    use super::*;

    pub fn monitor(name: &str, x: i32, y: i32, width: i32, height: i32, scale: f64) -> Monitor {
        let bounds = Rect { x, y, width, height };
        Monitor { name: name.into(), number: 0, bounds, work: Rect { height: height - (48.0 * scale) as i32, ..bounds }, scale, primary: x == 0 && y == 0 }
    }

    pub fn all() -> Vec<(&'static str, Vec<Monitor>)> {
        let d = |n: u32| format!("\\\\.\\DISPLAY{n}");
        vec![
            ("one", vec![monitor(&d(1), 0, 0, 1920, 1080, 1.0)]),
            ("two alike, the second on the right", vec![monitor(&d(1), 0, 0, 1920, 1080, 1.0), monitor(&d(2), 1920, 0, 1920, 1080, 1.0)]),
            ("a 4K screen at 150 % left of a laptop at 200 %", vec![monitor(&d(1), 0, 0, 2880, 1800, 2.0), monitor(&d(2), -3840, -360, 3840, 2160, 1.5)]),
            ("a portrait screen on the right, higher up", vec![monitor(&d(1), 0, 0, 2560, 1440, 1.25), monitor(&d(5), 2560, -560, 1440, 2560, 1.75)]),
            ("one above the other", vec![monitor(&d(1), 0, 0, 1366, 768, 1.0), monitor(&d(2), -277, -1080, 1920, 1080, 1.0)]),
            ("three in a row, the primary in the middle", vec![monitor(&d(2), 0, 0, 1920, 1200, 1.0), monitor(&d(1), -1280, 100, 1280, 1024, 1.0), monitor(&d(3), 1920, 0, 3440, 1440, 1.25)]),
        ].into_iter().map(|(name, monitors)| (name, numbered(monitors))).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::desks::{all, monitor};
    use super::*;

    fn two() -> Vec<Monitor> {
        all().remove(1).1
    }

    fn ahead(id: isize, x: i32, y: i32) -> Option<Ahead> {
        Some(Ahead { id, rect: Rect { x, y, width: 600, height: 400 }, usable: true, movable: true })
    }

    #[test]
    fn names_are_windows_numbers_and_a_side() {
        let named = |i: usize| { let m = all().remove(i).1; m.iter().map(|x| (x.number, x.bounds.x, place_of(&m, x))).collect::<Vec<_>>() };
        assert_eq!(named(0), [(1, 0, "")]);
        assert_eq!(named(1), [(1, 0, "left"), (2, 1920, "right")]);
        assert_eq!(named(2), [(1, 0, "right"), (2, -3840, "left")]);
        assert_eq!(named(3), [(1, 0, "left"), (2, 2560, "right")], "DISPLAY5 after docking is screen 2");
        assert_eq!(named(4), [(1, 0, "bottom"), (2, -277, "top")]);
        assert_eq!(named(5), [(1, -1280, "left"), (2, 0, "middle"), (3, 1920, "right")]);
        // Four in a square have no simple side.
        let square = numbered(vec![monitor("a1", 0, 0, 100, 100, 1.0), monitor("a2", 100, 0, 100, 100, 1.0), monitor("a3", 0, 100, 100, 100, 1.0), monitor("a10", 100, 100, 100, 100, 1.0)]);
        assert_eq!(square.iter().map(|m| (m.name.as_str(), place_of(&square, m))).collect::<Vec<_>>(), [("a1", ""), ("a2", ""), ("a3", ""), ("a10", "")]);
    }

    /// What Windows does with `SendInput`'s absolute coordinates.
    fn windows(n: (i32, i32), desk: Rect) -> Point {
        let along = |n: i32, start: i32, size: i32| start + ((n as i64 * size as i64) >> 16) as i32;
        Point { x: along(n.0, desk.x, desk.width), y: along(n.1, desk.y, desk.height) }
    }

    #[test]
    fn sent_input_lands_on_the_pixel_on_every_screen() {
        for (name, monitors) in all() {
            let desk = desk(&monitors);
            for m in &monitors {
                let b = m.bounds;
                for x in (b.x..b.x + b.width).step_by(7).chain([b.x + b.width - 1]) {
                    let p = Point { x, y: b.y + (x - b.x) % b.height };
                    assert_eq!(windows(absolute(p, desk), desk), p, "{name}: {}", m.name);
                }
                for y in b.y..b.y + b.height {
                    let p = Point { x: b.x + b.width - 1, y };
                    assert_eq!(windows(absolute(p, desk), desk), p, "{name}: {}", m.name);
                }
            }
            let n = absolute(Point { x: 99_999, y: -99_999 }, desk);
            assert!(n.0 <= 65_535 && n.1 == 0, "a point outside stays on the desktop: {n:?}");
        }
    }

    #[test]
    fn a_window_is_on_the_screen_with_most_of_it() {
        let m = two();
        let on = |x, width| of_window(&m, Rect { x, y: 10, width, height: 300 }).unwrap().number;
        assert_eq!((on(1800, 400), on(1700, 300), on(1720, 400)), (2, 1, 1));
        assert_eq!((on(-900, 300), on(9000, 300)), (1, 2), "outside of all: the nearest");
        assert!(of_window(&[], Rect::default()).is_none());
    }

    #[test]
    fn a_window_brought_to_another_screen_is_wholly_there() {
        for (name, monitors) in all() {
            for from in &monitors {
                for to in &monitors {
                    for part in [0.0, 0.4, 1.0] {
                        for size in [(300, 200), (1000, 700), (from.work.width, from.work.height)] {
                            let at = |start: i32, room: i32| start + (room as f64 * part) as i32;
                            let r = Rect { x: at(from.work.x, from.work.width - size.0), y: at(from.work.y, from.work.height - size.1), width: size.0, height: size.1 };
                            let new = fit(r, from, to, true);
                            assert_eq!(to.work.intersect(new), Some(new), "{name}: {r:?} from {} to {}", from.name, to.name);
                        }
                    }
                }
            }
        }
        let m = all().remove(2).1;
        assert_eq!(fit(Rect { x: 0, y: 0, width: 800, height: 600 }, &m[0], &m[1], true), Rect { x: -3840, y: -360, width: 600, height: 450 }, "as large as it looked");
        assert_eq!(fit(Rect { x: 0, y: 0, width: 800, height: 600 }, &m[0], &m[1], false), Rect { x: -3840, y: -360, width: 800, height: 600 }, "a fixed dialog");
    }

    fn placed(x: i32) -> Placed {
        Placed { rect: Rect { x, y: 0, width: 600, height: 400 }, resizable: true, ..Default::default() }
    }

    #[test]
    fn the_task_is_at_home_where_the_user_clicked_allow() {
        let m = two();
        let home = |chosen, allowed: Option<&Monitor>| Workplace::begin(&m, chosen, allowed, ahead(1, 0, 0), vec![1]).current(&m).unwrap().number;
        assert_eq!((home(None, m.get(1)), home(Some(1), m.get(1)), home(None, None), home(Some(7), m.get(1))), (2, 1, 1, 2));
    }

    #[test]
    fn what_pkm_opened_or_needs_comes_home_and_the_users_windows_stay() {
        let m = two();
        let begin = || Workplace::begin(&m, None, m.first(), ahead(1, 0, 0), vec![1, 2, 3]);
        // A new window on the other screen.
        let mut w = begin();
        assert_eq!(w.follow(&m, ahead(9, 2000, 50), "msedge.exe"), Step::Bring(9));
        w.brought(&m, 9, Some((placed(2000), placed(80))));
        assert_eq!((w.follow(&m, ahead(9, 80, 50), "msedge.exe"), w.current(&m).unwrap().number), (Step::Stay, 1));
        assert!(w.to_put_back().is_empty(), "a new window stays");
        // The user's own window that came to the front by itself: PKM looks where it is and moves nothing.
        let mut w = begin();
        assert_eq!((w.follow(&m, ahead(2, 2000, 50), "teams.exe"), w.current(&m).unwrap().number), (Step::Changed, 2));
        assert!(!w.belongs(2, "teams.exe"));
        // The same window, needed for the task (`focus_app`), or brought up by a click of the agent.
        for by_click in [false, true] {
            let mut w = begin();
            if by_click { w.acts() } else { w.uses(2) }
            assert_eq!(w.follow(&m, ahead(2, 2000, 50), "outlook.exe"), Step::Bring(2));
            w.brought(&m, 2, Some((placed(2000), placed(80))));
            assert_eq!(w.to_put_back(), [(2, placed(80), placed(2000))]);
        }
        // Another window of the task on the other screen, after the first one.
        let mut w = begin();
        w.uses(2);
        assert_eq!(w.follow(&m, ahead(2, 100, 50), "outlook.exe"), Step::Stay);
        assert_eq!(w.follow(&m, ahead(10, 2100, 50), "outlook.exe"), Step::Bring(10));
    }

    #[test]
    fn it_goes_along_when_a_window_cannot_be_moved_or_does_not_stay() {
        let m = two();
        let mut w = Workplace::begin(&m, None, m.first(), None, vec![]);
        assert_eq!(w.follow(&m, ahead(9, 2000, 50), "a.exe"), Step::Bring(9));
        w.brought(&m, 9, None);
        assert_eq!((w.follow(&m, ahead(9, 2000, 50), "a.exe"), w.current(&m).unwrap().number), (Step::Changed, 2));
        // It goes back by itself each time: PKM does not fight with it.
        let mut w = Workplace::begin(&m, None, m.first(), None, vec![]);
        for _ in 0..2 {
            assert_eq!(w.follow(&m, ahead(9, 2000, 50), "a.exe"), Step::Bring(9));
            w.brought(&m, 9, Some((placed(2000), placed(80))));
        }
        assert_eq!((w.follow(&m, ahead(9, 2000, 50), "a.exe"), w.current(&m).unwrap().number), (Step::Changed, 2));
        // Start and the like, a blocked window, the taskbar.
        let mut w = Workplace::begin(&m, None, m.first(), None, vec![]);
        let start = ahead(3, 2000, 300).map(|f| Ahead { movable: false, ..f });
        assert_eq!((w.follow(&m, start, "startmenuexperiencehost.exe"), w.current(&m).unwrap().number), (Step::Changed, 2));
        let blocked = ahead(4, 0, 300).map(|f| Ahead { usable: false, ..f });
        assert_eq!((w.follow(&m, blocked, "code.exe"), w.current(&m).unwrap().number), (Step::Stay, 2));
        assert_eq!(w.follow(&m, None, ""), Step::Stay);
    }

    #[test]
    fn on_a_chosen_screen_nothing_is_done_elsewhere() {
        let m = two();
        let mut w = Workplace::begin(&m, Some(2), m.first(), ahead(1, 0, 0), vec![1]);
        assert_eq!(w.follow(&m, ahead(1, 0, 0), "a.exe"), Step::Stay, "what was in front before is the user's and stays");
        assert_eq!(w.follow(&m, ahead(2, 100, 80), "b.exe"), Step::Bring(2));
        w.brought(&m, 2, None);
        assert_eq!((w.follow(&m, ahead(2, 100, 80), "b.exe"), w.current(&m).unwrap().number), (Step::Stay, 2), "it is not looked at where it is");
        assert!(w.look_at(&m, 1, None).unwrap_err().contains("chose screen 2"));
        assert!(w.look_at(&m, 2, None).is_ok());
    }

    #[test]
    fn it_can_look_at_another_screen_until_another_window_comes_up() {
        let m = two();
        let mut w = Workplace::begin(&m, None, None, ahead(1, 0, 0), vec![1]);
        assert_eq!(w.look_at(&m, 3, None), Err("there is no screen 3".into()));
        w.look_at(&m, 2, ahead(1, 0, 0)).unwrap();
        assert_eq!((w.follow(&m, ahead(1, 0, 0), ""), w.current(&m).unwrap().number), (Step::Stay, 2), "the active window stays where it is");
        assert_eq!((w.follow(&m, ahead(5, 100, 0), ""), w.current(&m).unwrap().number), (Step::Changed, 1));
    }

    #[test]
    fn where_the_user_puts_a_window_of_the_task_the_task_goes_on() {
        let m = two();
        for chosen in [None, Some(1)] {
            let mut w = Workplace::begin(&m, chosen, m.first(), None, vec![2]);
            w.opening("MSEDGE.EXE", vec![2]);
            assert!(w.belongs(9, "msedge.exe") && !w.belongs(9, "outlook.exe"), "the browser PKM waits for");
            w.put_by_user(&m, 9, Rect { x: 2100, y: 10, width: 600, height: 400 });
            assert_eq!((w.follow(&m, ahead(9, 2100, 10), "msedge.exe"), w.home(&m).unwrap().number, w.current(&m).unwrap().number), (Step::Stay, 2, 2));
            assert_eq!(w.follow(&m, ahead(10, 0, 0), "msedge.exe"), Step::Bring(10), "the next one comes to the new screen");
        }
        // Moved while the user had the computer, by hand or by keys; what they opened meanwhile is theirs.
        let mut w = Workplace::begin(&m, None, m.first(), None, vec![2]);
        w.uses(2);
        w.follow(&m, ahead(2, 100, 0), "a.exe");
        let at = |id, x| (id, "a.exe".to_string(), Rect { x, y: 0, width: 600, height: 400 });
        w.resumed(&m, &[at(2, 2100), at(7, 2200)], Some(2));
        assert_eq!((w.follow(&m, ahead(2, 2100, 0), "a.exe"), w.home(&m).unwrap().number), (Step::Stay, 2));
        let mut w = Workplace::begin(&m, None, m.first(), None, vec![]);
        w.resumed(&m, &[at(7, 2200)], Some(7));
        assert_eq!((w.follow(&m, ahead(7, 2200, 0), "a.exe"), w.current(&m).unwrap().number, w.home(&m).unwrap().number), (Step::Changed, 2, 1), "PKM looks at it and leaves it there");
    }

    #[test]
    fn screens_that_come_and_go() {
        let (both, one) = (two(), vec![two().remove(0)]);
        let mut w = Workplace::begin(&both, None, both.get(1), None, vec![1]);
        assert_eq!((w.follow(&one, ahead(1, 0, 0), ""), w.current(&one).unwrap().number), (Step::Changed, 1), "Windows moved the window to what is left");
        assert_eq!(w.home(&one).unwrap().number, 1);
        let mut w = Workplace::begin(&both, Some(2), None, None, vec![1]);
        assert_eq!(w.follow(&one, ahead(1, 0, 0), ""), Step::Gone, "the user's choice is gone: they decide");
        assert_eq!((w.follow(&one, ahead(1, 0, 0), ""), w.current(&one).unwrap().number), (Step::Changed, 1), "after they resumed");
        assert_eq!(Workplace::begin(&one, None, None, None, vec![]).follow(&[], None, ""), Step::Gone, "the lid is closed");
        assert_eq!(Workplace::begin(&one, Some(7), None, None, vec![]).follow(&one, None, ""), Step::Stay, "a number that does not exist is no choice");
    }
}
