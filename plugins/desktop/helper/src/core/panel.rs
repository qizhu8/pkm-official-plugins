//! The task list: how to stop everything at once, what PKM does now, what was done and what comes next. Its content, its
//! size and where it goes, as plain numbers. Sizes are in units of 1/96 inch and become pixels with the screen's scale;
//! places are screen pixels.
//!
//! It is open, with everything (`Look::List`), on some screen as long as PKM works: beside the page of a job when there is
//! room on that screen, else on another screen, else in a lower corner; never over the top of a window, where its title, tabs
//! and address are. The user drags it anywhere, makes it larger, or folds it to a small bar (`Look::Line`), and each is kept
//! for these screens; when something waits for them it opens by itself. When it covers a point where the agent has to press
//! with the mouse, it goes to the other side, or is a thin strip for that moment that lets clicks through (`Look::Strip`).
//!
//! When PKM works with the mouse on the only screen there is, it floats (`Look::Float`): a small handle that takes the mouse,
//! and under it what PKM does, half transparent, which lets every click through. It goes out of the way of what PKM presses
//! and of the user's pointer, and comes back when its place is free.

use super::{Point, Rect};
use serde_json::{json, Value};

/// The list, before the user made it larger or smaller; and how small and large it may be.
const LIST: (i32, i32) = (380, 520);
const WIDE: i32 = 440;
const LEAST: (i32, i32) = (300, 260);
/// The corner where its size is changed.
pub const GRIP: i32 = 20;
pub const SIDE_WIDTH: i32 = 320;
/// The row with the stop key; the buttons have a row of their own.
pub const HEAD: i32 = 44;
pub const BUTTONS: i32 = 40;
pub const ROW: i32 = 20;
pub const FOOT: i32 = 8;
/// The floating list's part that takes the mouse.
pub const HANDLE: i32 = 40;
/// The field for his words: one line, and open.
pub const SAY: (i32, i32) = (42, 112);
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
    /// The row of a table PKM works on; its steps come under it.
    Row,
    /// What waits for the user.
    Waits,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    pub mark: Mark,
    pub text: String,
    /// A step of the row above it.
    pub inner: bool,
    pub how: Option<Badge>,
    /// Seconds and credits.
    pub right: String,
    pub under: Vec<Under>,
}

/// How a step is done, by its kind, and in words: "Action: Crop a picture".
#[derive(Debug, Clone, PartialEq)]
pub struct Badge {
    pub kind: Kind,
    pub text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Action,
    Recipe,
    Manual,
    Hand,
    Shown,
}

impl Badge {
    fn read(v: &Value) -> Option<Badge> {
        let kind = match v["kind"].as_str()? { "action" => Kind::Action, "recipe" => Kind::Recipe, "manual" => Kind::Manual, "shown" => Kind::Shown, "hand" => Kind::Hand, _ => return None };
        Some(Badge { kind, text: one_line(&v["text"], 120) }).filter(|b| !b.text.is_empty())
    }
}

/// What stands under a step.
#[derive(Debug, Clone, PartialEq)]
pub enum Under {
    Note(String),
    /// A manual was written: where; the line that went, the line that came.
    Wrote(String),
    Gone(String),
    Came(String),
}

/// The list of steps with how each is done (trail.ts): two lines when folded, one question of its own.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Trail {
    pub now: String,
    /// Stands at the top while the steps are open: then the one it does says itself what it is.
    pub goal: String,
    pub how: Option<Badge>,
    /// "3 of 7 · 0:41 · 3 credits · manual +2", or for a moment what was written into a manual.
    pub sum: String,
    pub news: bool,
    /// It has the mouse now.
    pub mouse: bool,
    /// Esc Esc stops it: that stands on the Stop button.
    pub keys: bool,
    pub asks: String,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Content {
    pub stop: String,
    pub title: String,
    /// The program it works in, by what Windows starts it by (icons.rs).
    pub icon: String,
    /// For the bar: "12 of 45 · the row".
    pub short: String,
    /// What it cost so far, of how much, by which model: never scrolled away.
    pub usage: String,
    /// What it can see.
    pub sees: String,
    /// How much of a job is done, 0 to 1.
    pub part: Option<f64>,
    pub steps: Vec<Entry>,
    /// What its *Copy* gives: the result as a table.
    pub copy: String,
    /// More buttons, by their ids: how fast it goes, where to see the page.
    pub tools: Vec<(String, String)>,
    pub trail: Option<Trail>,
    /// He can say something here: what stands in the field and on its buttons (win/say.rs).
    pub say: Value,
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
            let mark = match s["state"].as_str()? { "done" => Mark::Done, "failed" => Mark::Failed, "now" => Mark::Now, "next" => Mark::Next, "row" => Mark::Row, "waits" => Mark::Waits, _ => return None };
            let under = s["under"].as_array().into_iter().flatten().filter_map(|u| Some(match u["is"].as_str()? { "note" => Under::Note, "wrote" => Under::Wrote, "gone" => Under::Gone, "came" => Under::Came, _ => return None }(one_line(&u["text"], 300)))).take(12).collect();
            Some(Entry { mark, text: one_line(&s["text"], 600), inner: s["inner"] == true, how: Badge::read(&s["how"]), right: one_line(&s["right"], 40), under }).filter(|e| !e.text.is_empty())
        }).take(400).collect();
        let tools = v["tools"].as_array().into_iter().flatten().filter_map(|t| Some((if t["id"] == "copy" { "copy".into() } else { format!("tool:{}", one_line(&t["id"], 20)) }, one_line(&t["label"], 24)))).filter(|(id, label)| !matches!(id.as_str(), "" | "tool:") && !label.is_empty()).take(3).collect();
        let t = &v["trail"];
        let trail = t.is_object().then(|| Trail { now: one_line(&t["now"], 300), goal: one_line(&t["goal"], 300), how: Badge::read(&t["how"]), sum: one_line(&t["sum"], 200), news: t["news"] == true, mouse: t["mouse"] == true, keys: t["keys"] == true, asks: one_line(&t["asks"], 500) });
        Content { say: if v["say"].is_object() { v["say"].clone() } else { Value::Null }, icon: v["icon"].as_str().unwrap_or("").into(), trail, tools, part: v["part"].as_f64().filter(|p| (0.0..=1.0).contains(p)), copy: v["copy"].as_str().unwrap_or("").chars().take(200_000).collect(), short: one_line(&v["short"], 200), stop: one_line(&v["stop"], 80), title: one_line(&v["title"], 2000), usage: one_line(&v["usage"], 200), sees: one_line(&v["sees"], 120), steps }
    }
    pub fn now(&self) -> Option<&str> {
        self.steps.iter().rev().find(|e| matches!(e.mark, Mark::Now | Mark::Waits)).map(|e| e.text.as_str())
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

/// The lower corner it is in, as long as the user did not put it anywhere.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Dock {
    Left,
    #[default]
    Right,
}

impl Dock {
    #[cfg(test)]
    pub const ALL: [Dock; 2] = [Dock::Left, Dock::Right];

    pub fn name(self) -> &'static str {
        match self { Dock::Left => "left", Dock::Right => "right" }
    }
    pub fn other(self) -> Dock {
        match self { Dock::Left => Dock::Right, Dock::Right => Dock::Left }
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
    /// Where the user put it, as parts of the room there is (0, 0: top left), and its size in units if they changed it.
    pub at: Option<(f64, f64)>,
    pub size: Option<(i32, i32)>,
    /// None: the user never opened or closed it.
    pub expanded: Option<bool>,
    /// The screen the user put it on; none: they never moved it.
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
    /// So high is the field at its foot in which he says something (units); 0: there is none.
    pub say: i32,
    /// So many rows at least: what is asked is never cut, however small he made it.
    pub least: i32,
    /// It shows how each step is done: wider, unless the user changed its size.
    pub wide: bool,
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
        json!({ "v": 2, "at": self.at.map(|(x, y)| [x, y]), "size": self.size.map(|(w, h)| [w, h]), "expanded": self.expanded, "screen": self.screen, "float": self.float.map(|(x, y)| [x, y]), "veil": self.veil })
    }
    pub fn read(v: &Value) -> Option<Place> {
        v.as_object()?;
        let part = |v: &Value| v[0].as_f64().zip(v[1].as_f64()).map(|(x, y)| (x.clamp(0.0, 1.0), y.clamp(0.0, 1.0)));
        let now = v["v"].as_i64() == Some(2);
        // Until 0.6.0-beta.6 it was a bar at an edge: folded once, it stayed a bar for ever, also over the tabs of a browser.
        Some(Place { at: part(&v["at"]).filter(|_| now), size: v["size"][0].as_i64().zip(v["size"][1].as_i64()).filter(|_| now).map(|(w, h)| (w.clamp(0, 4000) as i32, h.clamp(0, 4000) as i32)),
            expanded: v["expanded"].as_bool().filter(|_| now), screen: v["screen"].as_str().filter(|_| now).map(str::to_string), float: part(&v["float"]), veil: v["veil"].as_u64().map_or(0, |n| n as usize % VEILS.len()), ..Place::default() })
    }

    /// The floating list, handle and all, with `rows` under the handle.
    pub fn float_rect(&self, screen: &Screen, rows: i32) -> Rect {
        self.float_at(screen, rows, self.aside.or(self.float).unwrap_or(SPOTS[0]))
    }

    fn float_at(&self, screen: &Screen, rows: i32, (x, y): (f64, f64)) -> Rect {
        let (w, gap) = (screen.work, screen.px(GAP));
        let width = screen.px(self.width(screen, Look::Float));
        let height = screen.px(HANDLE + self.extra + self.say + rows.max(1) * ROW + FOOT).min(w.height - 2 * gap);
        let along = |start: i32, room: i32, part: f64| start + gap + ((room - 2 * gap).max(0) as f64 * part).round() as i32;
        // By the edge at which its buttons are, which stays where it is however much it says.
        let edge = along(w.y, w.height, y);
        let top = if y > 0.5 { edge - height } else { edge }.min(w.y + w.height - gap - height).max(w.y + gap);
        Rect { x: along(w.x, w.width - width, x), y: top, width, height }
    }

    /// In the lower half of the screen its buttons are below what it says, else above.
    pub fn low(&self) -> bool { self.aside.or(self.float).unwrap_or(SPOTS[0]).1 > 0.5 }

    /// The user let go of the floating list with its handle there.
    pub fn put_float(&mut self, screen: &Screen, handle: Rect) {
        let (w, gap) = (screen.work, screen.px(GAP));
        let part = |v: i32, start: i32, room: i32| ((v - start - gap) as f64 / (room - 2 * gap).max(1) as f64).clamp(0.0, 1.0);
        let y = if handle.center().y > w.center().y { part(handle.y + handle.height, w.y, w.height).max(0.51) } else { part(handle.y, w.y, w.height).min(0.5) };
        (self.float, self.aside) = (Some((part(handle.x, w.x, w.width - handle.width), y)), None);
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
        match look { Look::Strip => STRIP.0, Look::Float => if self.wide { LIST.0 } else { SIDE_WIDTH }, Look::Line => if self.wide { WIDE } else { LIST.0 }, Look::List => self.size.map_or(if self.wide { WIDE } else { LIST.0 }, |s| s.0.max(LEAST.0)) }.min(most)
    }

    /// The rows of the open list that fit in its height.
    pub fn rows(&self, screen: &Screen, rows: i32) -> i32 {
        let most = screen.units(screen.work.height) - 2 * GAP;
        let high = self.size.map_or(LIST.1, |s| s.1.max(LEAST.1)).min(most);
        let fit = ((high - HEAD - FOOT - BUTTONS - self.extra - self.say) / ROW).max(3);
        if self.size.is_some() { fit } else { rows.min(fit).max(3) }.max(self.least)
    }

    /// Its rectangle. `rows`: of an open list, or the lines the bar needs for what it does now.
    pub fn rect(&self, screen: &Screen, look: Look, rows: i32) -> Rect {
        if look == Look::Float {
            return self.float_rect(screen, rows);
        }
        let (w, gap) = (screen.work, screen.px(GAP));
        let high = match look {
            Look::Strip => STRIP.1,
            Look::Line => HEAD + rows.clamp(1, 3) * ROW + BUTTONS + FOOT + self.say,
            _ => HEAD + self.rows(screen, rows) * ROW + FOOT + BUTTONS + self.extra + self.say,
        };
        let (width, height) = (screen.px(self.width(screen, look)), screen.px(high).min(w.height - 2 * gap));
        let along = |start: i32, room: i32, part: f64| start + gap + ((room - 2 * gap).max(0) as f64 * part).round() as i32;
        let (x, y) = self.at.unwrap_or((if self.dock == Dock::Left { 0.0 } else { 1.0 }, 1.0));
        Rect { x: along(w.x, w.width - width, x), y: along(w.y, w.height - height, y), width, height }
    }

    /// The user let go of the list with its corner at `p`; it is `r` large.
    pub fn put(&mut self, screen: &Screen, r: Rect, p: Point) {
        let (w, gap) = (screen.work, screen.px(GAP));
        let part = |v: i32, start: i32, room: i32| ((v - start - gap) as f64 / (room - 2 * gap).max(1) as f64).clamp(0.0, 1.0);
        self.at = Some((part(p.x, w.x, w.width - r.width), part(p.y, w.y, w.height - r.height)));
    }

    /// Its lower right corner is at `p` now.
    pub fn resize(&mut self, screen: &Screen, r: Rect, p: Point) {
        let most = (screen.units(screen.work.width) - 2 * GAP, screen.units(screen.work.height) - 2 * GAP);
        self.size = Some((screen.units(p.x - r.x).clamp(LEAST.0, most.0.max(LEAST.0)), screen.units(p.y - r.y).clamp(LEAST.1, most.1.max(LEAST.1))));
        // Its upper left corner stays where it is.
        let now = self.rect(screen, Look::List, i32::MAX / 100);
        self.put(screen, now, Point { x: r.x, y: r.y });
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
            if self.screen.is_none() && self.at.is_none() && calm && !covers(&other) {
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
        assert_eq!(c.steps.iter().map(|e| (e.mark, e.text.len())).collect::<Vec<_>>(), [(Mark::Done, 1), (Mark::Failed, 500), (Mark::Now, 1), (Mark::Next, 1)]);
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
    fn wherever_it_is_put_and_however_large_it_is_wholly_there() {
        for s in screens() {
            for (at, size) in [None, Some((0.0, 0.0)), Some((0.4, 0.2)), Some((1.0, 1.0))].into_iter().flat_map(|a| [None, Some((300, 220)), Some((900, 700)), Some((9000, 9000))].map(|z| (a, z))) {
                for dock in Dock::ALL {
                    for (look, rows) in [(Look::Strip, 0), (Look::Line, 1), (Look::Line, 9), (Look::List, 4), (Look::List, 300)] {
                        let r = Place { dock, at, size, ..Place::default() }.rect(&s, look, rows);
                        assert!(inside(r, s.work), "{at:?} {size:?} {look:?} on {s:?}: {r:?}");
                        let gap = s.px(GAP);
                        if at.is_none() { assert_eq!((if dock == Dock::Left { r.x - s.work.x } else { s.work.x + s.work.width - r.x - r.width }, s.work.y + s.work.height - r.y - r.height), (gap, gap), "a lower corner, away from titles and tabs"); }
                    }
                }
            }
            // Dragged there, and made larger from there: the corner under the hand stays.
            let mut p = Place::default();
            let r = p.rect(&s, Look::List, 100);
            let to = Point { x: s.work.x + s.px(60), y: s.work.y + s.px(40) };
            p.put(&s, r, to);
            let r = p.rect(&s, Look::List, 100);
            assert!((r.x - to.x).abs() <= 1 && (r.y - to.y).abs() <= 1, "{r:?} for {to:?}");
            p.resize(&s, r, Point { x: r.x + s.px(500), y: r.y + s.px(300) });
            let now = p.rect(&s, Look::List, 100);
            assert!((now.x - r.x).abs() <= 2 && (now.y - r.y).abs() <= 2 && (now.width - s.px(500)).abs() <= 2 && (now.height - s.px(300)).abs() <= s.px(ROW), "{r:?} {now:?}");
            p.resize(&s, now, Point { x: 0, y: 0 });
            assert!(p.rect(&s, Look::List, 100).width >= s.px(300) - 1, "not smaller than it can be read");
        }
    }

    #[test]
    fn its_place_is_kept_as_plain_data() {
        let p = Place { say: 0, dock: Dock::Right, at: Some((0.5, 0.25)), size: Some((420, 600)), expanded: Some(true), screen: Some(r"\\.\DISPLAY2".into()), squeezed: true, extra: 0, least: 0, wide: false, moved: Some(5), float: Some((0.25, 1.0)), aside: Some((0.0, 0.0)), veil: 2 };
        assert_eq!(Place::read(&p.value()), Some(Place { squeezed: false, moved: None, aside: None, ..p }));
        let old = Place::read(&json!({ "dock": "top", "expanded": false, "screen": "a", "float": [0.5, 0.5], "veil": 1 })).unwrap();
        assert_eq!(old, Place { float: Some((0.5, 0.5)), veil: 1, ..Place::default() }, "a bar at the top, folded long ago, is open again");
        assert_eq!(Place::read(&Place::default().value()), Some(Place::default()));
        for odd in [json!(null), json!([1])] { assert_eq!(Place::read(&odd), None); }
    }

    #[test]
    fn untouched_it_changes_the_side_where_the_user_put_it_it_becomes_a_strip() {
        let s = Screen { bounds: Rect { x: 0, y: 0, width: 1920, height: 1080 }, work: Rect { x: 0, y: 0, width: 1920, height: 1032 }, scale: 1.0 };
        let (left, right, middle) = (Point { x: 100, y: 1000 }, Point { x: 1800, y: 1000 }, Point { x: 960, y: 500 });
        let mut p = Place::default();
        assert!(!p.make_way(&s, Look::Line, 1, &[middle], 0));
        assert!(p.make_way(&s, Look::Line, 1, &[right], 10_000));
        assert_eq!((p.dock, p.squeezed), (Dock::Left, false));
        // Not to and fro: within a second it becomes a strip.
        assert!(p.make_way(&s, Look::Line, 1, &[left], 10_300));
        assert_eq!((p.dock, p.squeezed), (Dock::Left, true));
        assert!(p.make_way(&s, Look::Line, 1, &[middle], 10_400) && !p.squeezed, "back again");
        // A drag from side to side.
        assert!(p.make_way(&s, Look::Line, 1, &[left, right], 20_000) && p.squeezed);
        let mut p = Place { at: Some((0.5, 0.5)), screen: Some("a".into()), ..Place::default() };
        let r = p.rect(&s, Look::List, 10);
        assert!(p.make_way(&s, Look::List, 10, &[Point { x: r.x + 20, y: r.y - 300 }, Point { x: r.x + 20, y: r.y + r.height + 300 }], 0));
        assert_eq!((p.at, p.squeezed), (Some((0.5, 0.5)), true), "it stays where the user put it, also between two points of a drag");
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
            p.put_float(&s, Rect { x: s.work.x - 500, y: s.work.y + s.work.height * 2, ..p.float_rect(&s, 1) });
            assert_eq!(p.float, Some((0.0, 1.0)), "let go outside of the screen");
            let to = Point { x: s.work.x + s.px(40), y: s.work.y + s.px(60) };
            p.put_float(&s, Rect { x: to.x, y: to.y, width: p.float_rect(&s, 1).width, height: s.px(HANDLE) });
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
                        let list = Place { dock, ..Place::default() }.rect(&s, Look::List, 30);
                        let r = card(&s, width, height, Some(list), aside);
                        assert!(inside(r, s.work), "{r:?} on {s:?}");
                        // On a very narrow screen both have no room; the card is in front then.
                        if s.units(s.work.width) >= 1500 { assert!(!overlap(r, list, 0), "{dock:?}, {aside}: {r:?} over {list:?} on {s:?}"); }
                    }
                }
            }
            let alone = card(&s, 480, 200, None, false);
            assert!((alone.x - s.work.x) * 2 + alone.width - s.work.width <= 1 && alone.y > s.work.y + s.px(HEAD), "{alone:?}");
        }
        assert_eq!(keep_inside(Rect { x: -50, y: 900, width: 100, height: 200 }, Rect { x: 0, y: 0, width: 800, height: 1000 }), Rect { x: 0, y: 800, width: 100, height: 200 });
    }
}
