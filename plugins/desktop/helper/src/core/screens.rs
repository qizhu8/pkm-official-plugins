//! The user's screens and the one the agent works on, as plain numbers. All rectangles are physical pixels of Windows'
//! virtual desktop, where the primary screen is at 0,0 and others may lie left of it or above it (negative numbers).
//!
//! The agent works on one screen at a time: the one with the window it works in (`Workplace`). It goes along when a window
//! it may use comes to the front elsewhere; when the user chose a screen, such a window is brought there instead.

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
    /// The user chose a screen: this window belongs there.
    Bring(isize, Rect),
    /// The screen the user chose is gone, or there is none at all: only the user can say how to go on.
    Gone,
}

/// The screen the agent works on.
#[derive(Debug, Clone, Default)]
pub struct Workplace {
    current: String,
    /// The user's choice on the permission card.
    chosen: Option<String>,
    /// The window in front and its screen when that was last looked at: only a change makes the agent go along, so it can
    /// also look at another screen than the one with the active window.
    seen: Option<(isize, String)>,
}

impl Workplace {
    /// A task begins. `chosen`: the screen's number, if the user chose one. `start`: the screen of the window it will
    /// work in, as far as that is known. `front`: the window in front, which is the user's until the agent brings it up.
    pub fn begin(monitors: &[Monitor], chosen: Option<u32>, start: Option<&Monitor>, front: Option<Ahead>) -> Workplace {
        let picked = chosen.and_then(|n| monitors.iter().find(|m| m.number == n));
        let first = picked.or(start).or_else(|| primary(monitors));
        Workplace { current: first.map(|m| m.name.clone()).unwrap_or_default(), chosen: picked.map(|m| m.name.clone()), seen: seen(monitors, front) }
    }

    pub fn current<'a>(&self, monitors: &'a [Monitor]) -> Option<&'a Monitor> {
        monitors.iter().find(|m| m.name == self.current).or_else(|| primary(monitors))
    }

    pub fn chosen<'a>(&self, monitors: &'a [Monitor]) -> Option<&'a Monitor> {
        self.chosen.as_ref().and_then(|name| monitors.iter().find(|m| m.name == *name))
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

    /// Before a look and after the agent brought a window up: where it works now.
    pub fn follow(&mut self, monitors: &[Monitor], front: Option<Ahead>) -> Step {
        if monitors.is_empty() || self.chosen.is_some() && self.chosen(monitors).is_none() {
            // Once the user resumes, the choice is over: that screen does not exist any more.
            self.chosen = None;
            return Step::Gone;
        }
        let before = self.current.clone();
        if !monitors.iter().any(|m| m.name == self.current) {
            self.current = front.and_then(|f| of_window(monitors, f.rect)).or_else(|| primary(monitors)).map(|m| m.name.clone()).unwrap_or_default();
        }
        let now = seen(monitors, front);
        if let (Some(f), Some(home)) = (front.filter(|f| f.usable), front.and_then(|f| of_window(monitors, f.rect))) {
            if now != self.seen {
                match self.chosen(monitors) {
                    Some(chosen) if chosen.name != home.name && f.movable => return Step::Bring(f.id, fit(f.rect, home, chosen, true)),
                    Some(_) => {}
                    None => self.current = home.name.clone(),
                }
            }
        }
        self.seen = now;
        if self.current == before { Step::Stay } else { Step::Changed }
    }

    /// The window was brought (or could not be): do not try again until something changes.
    pub fn brought(&mut self, monitors: &[Monitor], front: Option<Ahead>) {
        self.seen = seen(monitors, front);
    }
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

    #[test]
    fn it_goes_along_with_the_window_it_works_in() {
        let m = two();
        let mut w = Workplace::begin(&m, None, None, ahead(1, 0, 0));
        assert_eq!(w.current(&m).unwrap().number, 1);
        assert_eq!(w.follow(&m, ahead(1, 0, 0)), Step::Stay);
        assert_eq!(w.follow(&m, ahead(2, 2000, 50)), Step::Changed, "the app opened on the other screen");
        assert_eq!(w.current(&m).unwrap().number, 2);
        assert_eq!(w.follow(&m, ahead(2, 10, 50)), Step::Changed, "it moved");
        // A blocked window, or the taskbar, does not take it along.
        let other = ahead(3, 2000, 50).map(|f| Ahead { usable: false, ..f });
        assert_eq!((w.follow(&m, other), w.current(&m).unwrap().number), (Step::Stay, 1));
        assert_eq!(w.follow(&m, None), Step::Stay);
    }

    #[test]
    fn it_can_look_at_another_screen_until_another_window_comes_up() {
        let m = two();
        let mut w = Workplace::begin(&m, None, None, ahead(1, 0, 0));
        assert_eq!(w.look_at(&m, 3, None), Err("there is no screen 3".into()));
        w.look_at(&m, 2, ahead(1, 0, 0)).unwrap();
        assert_eq!((w.follow(&m, ahead(1, 0, 0)), w.current(&m).unwrap().number), (Step::Stay, 2), "the active window stays where it is");
        assert_eq!((w.follow(&m, ahead(5, 100, 0)), w.current(&m).unwrap().number), (Step::Changed, 1));
    }

    #[test]
    fn on_a_chosen_screen_the_windows_of_the_task_come_to_it() {
        let m = two();
        let mut w = Workplace::begin(&m, Some(2), None, ahead(1, 0, 0));
        assert_eq!(w.follow(&m, ahead(1, 0, 0)), Step::Stay, "what was in front before is the user's and stays");
        assert_eq!(w.follow(&m, ahead(2, 100, 80)), Step::Bring(2, Rect { x: 2020, y: 80, width: 600, height: 400 }));
        w.brought(&m, ahead(2, 2020, 80));
        assert_eq!((w.follow(&m, ahead(2, 2020, 80)), w.current(&m).unwrap().number), (Step::Stay, 2));
        // Start cannot be moved; it works on where it is.
        let start = ahead(3, 0, 300).map(|f| Ahead { movable: false, ..f });
        assert_eq!((w.follow(&m, start), w.current(&m).unwrap().number), (Step::Stay, 2));
        assert!(w.look_at(&m, 1, None).unwrap_err().contains("chose screen 2"));
        assert!(w.look_at(&m, 2, None).is_ok());
    }

    #[test]
    fn screens_that_come_and_go() {
        let (both, one) = (two(), vec![two().remove(0)]);
        let mut w = Workplace::begin(&both, None, both.get(1), None);
        assert_eq!((w.follow(&one, ahead(1, 0, 0)), w.current(&one).unwrap().number), (Step::Changed, 1), "Windows moved the window to what is left");
        let mut w = Workplace::begin(&both, Some(2), None, None);
        assert_eq!(w.follow(&one, ahead(1, 0, 0)), Step::Gone, "the user's choice is gone: they decide");
        assert_eq!((w.follow(&one, ahead(1, 0, 0)), w.current(&one).unwrap().number), (Step::Changed, 1), "after they resumed");
        assert_eq!(Workplace::begin(&one, None, None, None).follow(&[], None), Step::Gone, "the lid is closed");
        assert_eq!(Workplace::begin(&one, Some(7), None, None).follow(&one, None), Step::Stay, "a number that does not exist is no choice");
    }
}
