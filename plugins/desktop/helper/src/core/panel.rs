//! The task list: how to stop everything at once, what PKM does now, what was done and what comes next. Its content, its
//! size and where it goes, as plain numbers. Sizes are in units of 1/96 inch and become pixels with the screen's scale;
//! places are screen pixels.
//!
//! With several screens it is on another one than the agent's, with everything (`Look::List`, scrolled when that is more than
//! half of the screen) or as one line (`Look::Line`). The user drags it to any edge of any screen, and there it stays. When
//! it covers a point the agent has to act on, it becomes a thin strip that lets clicks through, for that moment
//! (`Look::Strip`). Only while the user never moved it, it goes to the opposite edge instead.
//!
//! With one screen it floats there (`Look::Float`): a small handle that takes the mouse, and under it what PKM does, half
//! transparent, which lets every click through. It goes out of the way of what PKM presses and of the user's pointer, and
//! comes back when its place is free.

use super::{Point, Rect};
use serde_json::{json, Value};

/// Docked at the top or bottom: one line; everything. Docked at a side.
const LINE_WIDTH: i32 = 900;
const LIST_WIDTH: i32 = 640;
pub const SIDE_WIDTH: i32 = 320;
/// The row with the stop key; in a side list the buttons have a row of their own.
pub const HEAD: i32 = 44;
pub const BUTTONS: i32 = 40;
pub const ROW: i32 = 20;
pub const FOOT: i32 = 8;
/// The floating list's part that takes the mouse.
pub const HANDLE: i32 = 40;
/// How much of the screen the floating list hides; the user chooses.
pub const VEILS: [f32; 3] = [0.6, 0.4, 0.86];
const STRIP: (i32, i32) = (300, 26);
/// Space to the edge of the screen and to a card.
pub const GAP: i32 = 8;
/// A pointer this near is in the way.
pub const NEAR: i32 = 24;
/// While the user never moved it, it changes the edge at most this often.
const MOVE_MS: u64 = 1000;

/// A monitor.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Screen {
    pub bounds: Rect,
    /// Without the taskbar.
    pub work: Rect,
    /// 1.0 at 100 %.
    pub scale: f64,
}

impl Default for Screen {
    fn default() -> Screen {
        Screen { bounds: Rect::default(), work: Rect::default(), scale: 1.0 }
    }
}

impl Screen {
    pub fn px(&self, units: i32) -> i32 {
        (units as f64 * self.scale).round() as i32
    }
    pub fn units(&self, px: i32) -> i32 {
        (px as f64 / self.scale).round() as i32
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mark {
    Done,
    Failed,
    Now,
    Next,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Content {
    pub stop: String,
    pub title: String,
    /// What it cost so far.
    pub usage: String,
    pub steps: Vec<(Mark, String)>,
    /// More buttons, by their ids: how fast it goes, where to see the page.
    pub tools: Vec<(String, String)>,
}

/// One line: no line breaks or control characters.
fn one_line(v: &Value, most: usize) -> String {
    let text: String = v.as_str().unwrap_or("").chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(most).collect()
}

impl Content {
    /// The ended steps, the current and the next one; whatever else comes is left out.
    pub fn read(v: &Value) -> Content {
        let steps = v["steps"].as_array().into_iter().flatten().filter_map(|s| {
            let mark = match s["state"].as_str()? { "done" => Mark::Done, "failed" => Mark::Failed, "now" => Mark::Now, "next" => Mark::Next, _ => return None };
            Some((mark, one_line(&s["text"], 600))).filter(|(_, text)| !text.is_empty())
        }).take(400).collect();
        let tools = v["tools"].as_array().into_iter().flatten().filter_map(|t| Some((format!("tool:{}", one_line(&t["id"], 20)), one_line(&t["label"], 24)))).filter(|(id, label)| id.len() > 5 && !label.is_empty()).take(3).collect();
        Content { tools, stop: one_line(&v["stop"], 80), title: one_line(&v["title"], 2000), usage: one_line(&v["usage"], 200), steps }
    }
    pub fn now(&self) -> Option<&str> {
        self.steps.iter().rev().find(|(m, _)| *m == Mark::Now).map(|(_, t)| t.as_str())
    }
}

/// A file path or address in one line shows its end, which tells which one it is: `…\page.html`.
pub fn short_paths(text: &str) -> String {
    text.split(' ').map(|word| {
        let trail: String = word.chars().rev().take_while(|c| ".,;:)”\"'".contains(*c)).collect::<Vec<_>>().into_iter().rev().collect();
        let body = &word[..word.len() - trail.len()];
        let end = body.trim_end_matches(['\\', '/']).rfind(['\\', '/']);
        match end {
            Some(i) if body.chars().count() > 24 && i > 0 => format!("…{}{trail}", &body[i..]),
            _ => word.to_string(),
        }
    }).collect::<Vec<_>>().join(" ")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Dock {
    Top,
    /// Title bars, tabs and address bars are at the top.
    #[default]
    Bottom,
    Left,
    Right,
}

impl Dock {
    pub const ALL: [Dock; 4] = [Dock::Top, Dock::Bottom, Dock::Left, Dock::Right];

    pub fn name(self) -> &'static str {
        match self { Dock::Top => "top", Dock::Bottom => "bottom", Dock::Left => "left", Dock::Right => "right" }
    }
    pub fn side(self) -> bool {
        matches!(self, Dock::Left | Dock::Right)
    }
    fn other(self) -> Dock {
        match self { Dock::Top => Dock::Bottom, Dock::Bottom => Dock::Top, Dock::Left => Dock::Right, Dock::Right => Dock::Left }
    }
    /// The edge of `screen` a dragged list docks to when it is let go at `p` (inside or outside of it): the nearest one,
    /// as a part of the screen's width and height, so that a wide screen has no more top than side.
    pub fn nearest(screen: &Screen, p: Point) -> Dock {
        let b = screen.bounds;
        let (x, y) = ((p.x - b.x) as f64 / b.width.max(1) as f64, (p.y - b.y) as f64 / b.height.max(1) as f64);
        let all = [(y, Dock::Top), (1.0 - y, Dock::Bottom), (x, Dock::Left), (1.0 - x, Dock::Right)];
        all.into_iter().min_by(|a, b| a.0.total_cmp(&b.0)).map_or(Dock::Top, |(_, d)| d)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Look {
    /// Only the stop key; every click goes through.
    Strip,
    Line,
    List,
    /// With one screen.
    Float,
}

/// Where the list is, and whether it shows everything.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Place {
    pub dock: Dock,
    /// None: the user never opened or closed it.
    pub expanded: Option<bool>,
    /// The screen the user docked it to; none: they never moved it, and it is on the agent's.
    pub screen: Option<String>,
    /// It covers what the agent acts on now.
    pub squeezed: bool,
    pub moved: Option<u64>,
    /// Where the user put the floating list, as parts of the room there is (0, 0: top left).
    pub float: Option<(f64, f64)>,
    /// Where it is while its own place is needed.
    pub aside: Option<(f64, f64)>,
    /// Which of `VEILS`.
    pub veil: usize,
    /// The floating list's handle is higher by this (units): it has another row of buttons.
    pub extra: i32,
}

/// Where the floating list goes when its place is needed: the corners, then the middle of the sides.
const SPOTS: [(f64, f64); 7] = [(1.0, 1.0), (0.0, 1.0), (1.0, 0.0), (0.0, 0.0), (1.0, 0.5), (0.0, 0.5), (0.5, 0.0)];

/// The points the pointer passes on its way through `targets`.
fn passing(targets: &[Point]) -> Vec<Point> {
    let between = |a: Point, b: Point| (0..=20).map(move |i| Point { x: a.x + (b.x - a.x) * i / 20, y: a.y + (b.y - a.y) * i / 20 });
    targets.first().copied().into_iter().chain(targets.windows(2).flat_map(|w| between(w[0], w[1]))).collect()
}

fn grown(r: Rect, by: i32) -> Rect {
    Rect { x: r.x - by, y: r.y - by, width: r.width + 2 * by, height: r.height + 2 * by }
}

pub fn near(r: Rect, p: Point, by: i32) -> bool {
    grown(r, by).contains(p)
}

pub fn overlap(a: Rect, b: Rect, gap: i32) -> bool {
    grown(a, gap).intersect(b).is_some()
}

impl Place {
    /// As PKM keeps it between tasks.
    pub fn value(&self) -> Value {
        json!({ "dock": self.dock.name(), "expanded": self.expanded, "screen": self.screen, "float": self.float.map(|(x, y)| [x, y]), "veil": self.veil })
    }
    pub fn read(v: &Value) -> Option<Place> {
        let dock = Dock::ALL.into_iter().find(|d| v["dock"] == d.name())?;
        Some(Place { dock, expanded: v["expanded"].as_bool(), screen: v["screen"].as_str().map(str::to_string),
            float: v["float"][0].as_f64().zip(v["float"][1].as_f64()).map(|(x, y)| (x.clamp(0.0, 1.0), y.clamp(0.0, 1.0))),
            veil: v["veil"].as_u64().map_or(0, |n| n as usize % VEILS.len()), ..Place::default() })
    }

    /// The floating list, handle and all, with `rows` under the handle.
    pub fn float_rect(&self, screen: &Screen, rows: i32) -> Rect {
        self.float_at(screen, rows, self.aside.or(self.float).unwrap_or(SPOTS[0]))
    }

    fn float_at(&self, screen: &Screen, rows: i32, (x, y): (f64, f64)) -> Rect {
        let (w, gap) = (screen.work, screen.px(GAP));
        let width = screen.px(self.width(screen, Look::Float));
        let height = screen.px(HANDLE + self.extra + rows.max(1) * ROW + FOOT).min(w.height - 2 * gap);
        let along = |start: i32, room: i32, part: f64| start + gap + ((room - 2 * gap).max(0) as f64 * part).round() as i32;
        Rect { x: along(w.x, w.width - width, x), y: along(w.y, w.height - height, y), width, height }
    }

    /// The user let go of the floating list with its corner at `p`.
    pub fn put_float(&mut self, screen: &Screen, rows: i32, p: Point) {
        let (w, gap, r) = (screen.work, screen.px(GAP), self.float_rect(screen, rows));
        let part = |v: i32, start: i32, room: i32| ((v - start - gap) as f64 / (room - 2 * gap).max(1) as f64).clamp(0.0, 1.0);
        (self.float, self.aside) = (Some((part(p.x, w.x, w.width - r.width), part(p.y, w.y, w.height - r.height))), None);
    }

    /// Whether the floating list has to leave its own place because of `points` or `card`, or can go back to it. It stays
    /// aside while it is well there and its own place is needed. Whether anything changed.
    pub fn float_away(&mut self, screen: &Screen, rows: i32, points: &[Point], card: Option<Rect>) -> bool {
        let before = self.clone();
        let points = passing(points);
        let free = |at: (f64, f64)| {
            let r = self.float_at(screen, rows, at);
            !points.iter().any(|p| near(r, *p, screen.px(NEAR))) && card.is_none_or(|c| !overlap(r, c, screen.px(GAP) - 1))
        };
        let home = self.float.unwrap_or(SPOTS[0]);
        let to = [Some(home), self.aside].into_iter().flatten().chain(SPOTS).find(|at| free(*at));
        self.squeezed = to.is_none();
        self.aside = to.filter(|at| *at != home);
        *self != before
    }

    /// Its width in units.
    pub fn width(&self, screen: &Screen, look: Look) -> i32 {
        let most = screen.units(screen.work.width) - 2 * 20;
        match look { Look::Strip => STRIP.0, Look::Float => SIDE_WIDTH, _ if self.dock.side() => SIDE_WIDTH, Look::Line => LINE_WIDTH, Look::List => LIST_WIDTH }.min(most)
    }

    /// The rows of an expanded list that fit: with the head at most half of the screen.
    pub fn rows(&self, screen: &Screen, rows: i32) -> i32 {
        let head = HEAD + FOOT + if self.dock.side() { BUTTONS } else { 0 };
        rows.min(((screen.units(screen.work.height) / 2 - head) / ROW).max(3))
    }

    /// Its rectangle. `rows`: of an expanded list, or the lines a side list needs for what it does now.
    pub fn rect(&self, screen: &Screen, look: Look, rows: i32) -> Rect {
        if look == Look::Float {
            return self.float_rect(screen, rows);
        }
        let w = screen.work;
        let high = match (look, self.dock.side()) {
            (Look::Strip, _) => STRIP.1,
            (Look::Line, false) => HEAD,
            (Look::Line, true) => HEAD + rows.clamp(1, 3) * ROW + BUTTONS + FOOT,
            (_, side) => HEAD + self.rows(screen, rows) * ROW + FOOT + if side { BUTTONS } else { 0 },
        };
        let (width, height, gap) = (screen.px(self.width(screen, look)), screen.px(high).min(w.height - 2 * screen.px(GAP)), screen.px(GAP));
        let x = match self.dock { Dock::Left => w.x + gap, Dock::Right => w.x + w.width - gap - width, _ => w.x + (w.width - width) / 2 };
        let y = if self.dock == Dock::Bottom { w.y + w.height - gap - height } else { w.y + gap };
        Rect { x, y, width, height }
    }

    /// Before the agent acts at `targets` (the points of a drag in order): whether it changed. `rows` as for `rect`.
    pub fn make_way(&mut self, screen: &Screen, look: Look, rows: i32, targets: &[Point], now: u64) -> bool {
        // Between the points of a drag the pointer passes too.
        let path = passing(targets);
        let covers = |place: &Place| { let r = place.rect(screen, look, rows); path.iter().any(|p| near(r, *p, screen.px(NEAR))) };
        let before = self.clone();
        self.squeezed = false;
        if look != Look::Strip && covers(self) {
            let other = Place { dock: self.dock.other(), ..self.clone() };
            let calm = self.moved.is_none_or(|at| now.saturating_sub(at) >= MOVE_MS);
            if self.screen.is_none() && calm && !covers(&other) {
                (self.dock, self.moved) = (other.dock, Some(now));
            } else {
                self.squeezed = true;
            }
        }
        *self != before
    }
}

/// Where a card goes: the first place without the list that is wholly on the screen. While the user works on the screen
/// (`aside`) it is in a corner, away from the middle, where sign-in windows and prompts are.
pub fn card(screen: &Screen, width: i32, height: i32, list: Option<Rect>, aside: bool) -> Rect {
    let (w, gap) = (screen.work, screen.px(GAP));
    let (width, height) = (screen.px(width).min(w.width - 2 * gap), screen.px(height));
    let (left, mid, right) = (w.x + gap, w.x + (w.width - width) / 2, w.x + w.width - gap - width);
    let (top, bottom) = (w.y + gap, w.y + (w.height - gap - height).max(0));
    let under = list.map_or(w.y + screen.px(HEAD) + 2 * gap, |r| r.y + r.height + gap).min(bottom);
    let above = list.map_or(bottom, |r| (r.y - gap - height).max(w.y));
    let spots = if aside { vec![(right, bottom), (left, bottom), (right, top), (left, top), (right, under), (right, above)] }
        else { vec![(mid, under), (mid, above), (mid, top), (mid, bottom), (right, top), (left, top), (right, bottom), (left, bottom)] };
    let at = |(x, y)| Rect { x, y, width, height };
    let free = |r: &Rect| w.intersect(*r) == Some(*r) && list.is_none_or(|l| !overlap(*r, l, gap - 1));
    spots.iter().map(|s| at(*s)).find(free).unwrap_or(at(spots[0]))
}

/// `r` moved as little as possible so that it is on the screen.
pub fn keep_inside(r: Rect, work: Rect) -> Rect {
    let along = |v: i32, size: i32, start: i32, room: i32| v.min(start + room - size).max(start);
    Rect { x: along(r.x, r.width, work.x, work.width), y: along(r.y, r.height, work.y, work.height), ..r }
}

#[cfg(test)]
mod tests {
    use super::super::screens::desks;
    use super::*;

    fn screens() -> Vec<Screen> {
        desks::all().into_iter().flat_map(|(_, m)| m).map(|m| Screen { bounds: m.bounds, work: m.work, scale: m.scale }).collect()
    }

    fn inside(a: Rect, b: Rect) -> bool {
        b.intersect(a) == Some(a)
    }

    #[test]
    fn content_keeps_every_step_whole() {
        let step = |state: &str, text: &str| json!({ "state": state, "text": text });
        let long = "x".repeat(500);
        let c = Content::read(&json!({ "stop": " Press\nEsc ", "title": 5, "steps": [step("done", "1"), step("failed", &long), step("done", ""), step("now", "5"), step("odd", "x"), step("next", "6"), 3] }));
        assert_eq!((c.stop.as_str(), c.title.as_str(), c.now()), ("Press Esc", "", Some("5")));
        assert_eq!(c.steps.iter().map(|(m, t)| (*m, t.len())).collect::<Vec<_>>(), [(Mark::Done, 1), (Mark::Failed, 500), (Mark::Now, 1), (Mark::Next, 1)]);
        assert_eq!(Content::read(&json!({ "steps": "none" })), Content::default());
    }

    #[test]
    fn a_path_shows_its_end_in_one_line() {
        assert_eq!(short_paths(r"Open the page C:\Users\someone\Local\Temp\pkm-desktop-test.html."), r"Open the page …\pkm-desktop-test.html.");
        assert_eq!(short_paths("Go to https://github.com/qizhu8/pkm-official-plugins/pulls now"), "Go to …/pulls now");
        assert_eq!(short_paths(r"Open C:\notes.txt and and/or"), r"Open C:\notes.txt and and/or", "short ones stay");
        assert_eq!(short_paths("打开 D:/文档/项目/二〇二六/十二月/报告/总结.docx"), "打开 …/总结.docx");
    }

    #[test]
    fn docked_to_every_edge_of_every_screen_it_is_wholly_there() {
        for s in screens() {
            for dock in Dock::ALL {
                for (look, rows) in [(Look::Strip, 0), (Look::Line, 1), (Look::Line, 9), (Look::List, 4), (Look::List, 300)] {
                    let r = Place { dock, ..Place::default() }.rect(&s, look, rows);
                    assert!(inside(r, s.work), "{dock:?} {look:?} on {s:?}: {r:?}");
                    assert!(r.height <= s.work.height / 2 + s.px(ROW + 60), "at most about half: {r:?} of {s:?}");
                    let gaps = [r.y - s.work.y, s.work.y + s.work.height - r.y - r.height, r.x - s.work.x, s.work.x + s.work.width - r.x - r.width];
                    let i = Dock::ALL.iter().position(|d| *d == dock).unwrap();
                    assert_eq!(gaps[i], s.px(GAP), "{dock:?}");
                    if dock.side() && look != Look::Strip { assert_eq!(r.width, s.px(320)); }
                }
            }
        }
    }

    #[test]
    fn a_drag_docks_to_the_nearest_edge_also_from_outside() {
        for s in screens() {
            let b = s.bounds;
            let at = |x: f64, y: f64| Dock::nearest(&s, Point { x: b.x + (b.width as f64 * x) as i32, y: b.y + (b.height as f64 * y) as i32 });
            assert_eq!([at(0.5, 0.1), at(0.5, 0.9), at(0.1, 0.5), at(0.9, 0.5)], Dock::ALL);
            assert_eq!([at(0.5, -3.0), at(0.5, 4.0), at(-2.0, 0.5), at(5.0, 0.5)], Dock::ALL);
        }
    }

    #[test]
    fn its_place_is_kept_as_plain_data() {
        let p = Place { dock: Dock::Left, expanded: Some(true), screen: Some(r"\\.\DISPLAY2".into()), squeezed: true, extra: 0, moved: Some(5), float: Some((0.25, 1.0)), aside: Some((0.0, 0.0)), veil: 2 };
        assert_eq!(Place::read(&p.value()), Some(Place { squeezed: false, moved: None, aside: None, ..p }));
        let old = Place::read(&json!({ "dock": "left", "expanded": false, "screen": null })).unwrap();
        assert_eq!((old.expanded, old.float, old.veil), (Some(false), None, 0), "as 0.6.0-beta.3 kept it");
        assert_eq!(Place::read(&Place::default().value()), Some(Place::default()));
        for odd in [json!(null), json!({}), json!({ "dock": "middle" }), json!([1])] { assert_eq!(Place::read(&odd), None); }
    }

    #[test]
    fn untouched_it_changes_the_edge_where_the_user_put_it_it_becomes_a_strip() {
        let s = Screen { bounds: Rect { x: 0, y: 0, width: 1920, height: 1080 }, work: Rect { x: 0, y: 0, width: 1920, height: 1032 }, scale: 1.0 };
        let (top, bottom, middle) = (Point { x: 960, y: 60 }, Point { x: 960, y: 1000 }, Point { x: 960, y: 500 });
        let mut p = Place { dock: Dock::Top, ..Place::default() };
        assert!(!p.make_way(&s, Look::Line, 1, &[middle], 0));
        assert!(p.make_way(&s, Look::Line, 1, &[top], 10_000));
        assert_eq!((p.dock, p.squeezed), (Dock::Bottom, false));
        // Not to and fro: within a second it becomes a strip.
        assert!(p.make_way(&s, Look::Line, 1, &[bottom], 10_300));
        assert_eq!((p.dock, p.squeezed), (Dock::Bottom, true));
        assert!(p.make_way(&s, Look::Line, 1, &[middle], 10_400) && !p.squeezed, "back again");
        // A drag from edge to edge, and one that only passes under it.
        assert!(p.make_way(&s, Look::Line, 1, &[top, bottom], 20_000) && p.squeezed);
        let mut p = Place { dock: Dock::Left, screen: Some("a".into()), ..Place::default() };
        assert!(p.make_way(&s, Look::List, 10, &[Point { x: 100, y: 600 }, Point { x: 100, y: 20 }], 0));
        assert_eq!((p.dock, p.squeezed), (Dock::Left, true), "it stays where the user put it");
        let mut p = Place { dock: Dock::Top, screen: Some("a".into()), ..Place::default() };
        assert!(p.make_way(&s, Look::Line, 1, &[Point { x: 700, y: 200 }, Point { x: 700, y: -100 }], 0) && p.squeezed, "between two points of a drag");
    }

    #[test]
    fn floating_it_is_on_the_screen_and_leaves_what_pkm_presses_and_comes_back() {
        for s in screens() {
            let c = |r: Rect| Point { x: r.x + r.width / 2, y: r.y + r.height / 2 };
            for home in [None, Some((0.0, 0.0)), Some((0.3, 0.6)), Some((1.0, 0.2))] {
                let mut p = Place { float: home, ..Place::default() };
                let at = p.float_rect(&s, 5);
                assert!(inside(at, s.work), "{at:?} on {s:?}");
                assert!(p.float_away(&s, 5, &[c(at)], None), "it is in the way");
                let aside = p.float_rect(&s, 5);
                assert!(!p.squeezed && inside(aside, s.work) && !near(aside, c(at), s.px(NEAR)));
                assert!(!p.float_away(&s, 5, &[Point { x: at.x + 5, y: at.y + 5 }], None), "still needed: it stays where it is, no to and fro");
                assert!(p.float_away(&s, 5, &[], None) && p.float_rect(&s, 5) == at, "its place is free again");
                // A drag across the whole screen passes everywhere on its line, and a card may be anywhere.
                let b = s.work;
                p.float_away(&s, 5, &[Point { x: b.x, y: b.y }, Point { x: b.x + b.width - 1, y: b.y + b.height - 1 }], None);
                assert!(p.squeezed || !near(p.float_rect(&s, 5), Point { x: b.x, y: b.y }, 1));
                p.float_away(&s, 5, &[], Some(at));
                assert!(p.squeezed || !overlap(p.float_rect(&s, 5), at, 0));
            }
            let mut p = Place::default();
            p.put_float(&s, 5, Point { x: s.work.x - 500, y: s.work.y + s.work.height * 2 });
            assert_eq!(p.float, Some((0.0, 1.0)), "let go outside of the screen");
            let to = Point { x: s.work.x + s.px(40), y: s.work.y + s.px(60) };
            p.put_float(&s, 5, to);
            let r = p.float_rect(&s, 5);
            assert!((r.x - to.x).abs() <= 1 && (r.y - to.y).abs() <= 1, "where the user let go");
        }
    }

    #[test]
    fn a_card_is_wholly_on_the_screen_and_does_not_cover_the_list() {
        for s in screens() {
            for dock in Dock::ALL {
                for (width, height) in [(480, 200), (480, 330), (640, 400)] {
                    for aside in [false, true] {
                        if height > s.units(s.work.height) - 80 { continue; }
                        let list = Place { dock, ..Place::default() }.rect(&s, Look::Line, 2);
                        let r = card(&s, width, height, Some(list), aside);
                        assert!(inside(r, s.work), "{r:?} on {s:?}");
                        // Beside a side list a very narrow screen has no room; the list is a strip then.
                        if s.units(s.work.width) >= 1100 || !dock.side() { assert!(!overlap(r, list, 0), "{dock:?}, {aside}: {r:?} over {list:?} on {s:?}"); }
                    }
                }
            }
            let alone = card(&s, 480, 200, None, false);
            assert!((alone.x - s.work.x) * 2 + alone.width - s.work.width <= 1 && alone.y > s.work.y + s.px(HEAD), "{alone:?}");
        }
        assert_eq!(keep_inside(Rect { x: -50, y: 900, width: 100, height: 200 }, Rect { x: 0, y: 0, width: 800, height: 1000 }), Rect { x: 0, y: 800, width: 100, height: 200 });
    }
}
