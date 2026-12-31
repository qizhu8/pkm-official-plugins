//! What PKM's own pointer looks like and what it shows of what it does: sizes, colours, times and drawing, all in this file.
//! The same over a Windows program and over a page in Real Browser, and small in the picture of a page nobody can see.
//!
//! The pointer (`arrow`) glides to where PKM acts next. What it does there is marked at the place itself (`Mark`), which
//! stays for a second while the pointer already goes on: one ring for a click, two for a double click, a mouse with its
//! right side filled and the word for a right click, a line for a drag, arrows for the wheel, and in a box beside the place
//! the text that is typed, the keys as keys, the name of a file. Windows' "no animations" leaves out gliding and growing.

use super::ink::{Icon, Ink};
use super::overlay::{Color, AMBER, DARK, PURPLE};
use super::panel::Screen;
use super::{Button, Point, Rect};

pub const COLOR: Color = PURPLE;
/// Letters on `COLOR`.
const ON_COLOR: Color = 0x001F_1306;
const WHITE: Color = 0x00FF_FFFF;

/// How long the pointer glides: a base, and more for a long way. Less when PKM is told to be quick; never not at all.
const GLIDE_MS: (u64, u64) = (250, 400);
pub const LEAST_MS: u64 = 120;
/// How long a mark stays, how long it takes to fade, and how long a ring grows.
pub const MARK_MS: u64 = 1000;
pub const FADE_MS: u64 = 300;
const GROW_MS: u64 = 180;
/// How long the pointer rests where it last acted.
pub const REST_MS: u64 = 4000;

/// The pointer's tip inside its window, and the window, in units.
pub const TIP: i32 = 6;
pub const WINDOW: (i32, i32) = (60, 36);
const RINGS: [i32; 2] = [15, 22];
/// The box with words: its height, and how far it is from the place.
const BOX: i32 = 26;
const AWAY: i32 = 28;
/// More letters of a typed text are not shown.
const LETTERS: usize = 48;

pub fn glide(distance: f64, most: Option<u64>) -> u64 {
    let ms = (GLIDE_MS.0 + (distance / 6.0) as u64).min(GLIDE_MS.1);
    most.map_or(ms, |most| ms.min(most))
}
/// In a quick row for somebody who looks on it glides quickly, but it does.
pub fn quick_row(ms: u64) -> u64 { ms.max(LEAST_MS) }

#[derive(Debug, Clone, PartialEq)]
pub enum Act {
    /// What it goes to press: a frame around it, until the ring of the press.
    Aim(Rect),
    Click { button: Button, count: u32 },
    /// Where it goes along.
    Drag(Vec<Point>),
    Scroll { dx: i32, dy: i32 },
    /// `field`: beside it the text is shown. `secret`: only that something is typed.
    Type { text: String, field: Option<Rect>, secret: bool },
    Keys(Vec<String>),
    File(String),
}

impl Act {
    /// `C:\…\report.pdf` in the field of a file dialog is that file.
    pub fn typed(text: &str, field: Option<Rect>, secret: bool) -> Act {
        let path = text.len() > 3 && text.as_bytes()[0].is_ascii_alphabetic() && text[1..].starts_with(":\\") || text.starts_with("\\\\");
        match text.trim().rsplit('\\').next() {
            Some(name) if path && !secret && !text.contains('\n') && !name.is_empty() => Act::File(name.into()),
            _ => Act::Type { text: text.into(), field, secret },
        }
    }
    pub fn name(&self) -> &'static str {
        match self {
            Act::Aim(_) => "aim",
            Act::Click { button: Button::Right, .. } => "right-click",
            Act::Click { button: Button::Middle, .. } => "middle-click",
            Act::Click { count: 1, .. } => "click",
            Act::Click { .. } => "double-click",
            Act::Drag(_) => "drag", Act::Scroll { .. } => "scroll", Act::Type { .. } => "type", Act::Keys(_) => "keys", Act::File(_) => "file",
        }
    }
}

/// Words in the user's language.
#[derive(Debug, Clone, PartialEq)]
pub struct Words {
    pub right: String,
    pub middle: String,
    pub double: String,
    pub triple: String,
}

/// What was done at `at`.
#[derive(Debug, Clone)]
pub struct Mark {
    pub act: Act,
    pub at: Point,
    pub since: u64,
    /// Until then it is going on (a text is typed, something is dragged).
    pub until: u64,
    pub motion: bool,
}

impl Mark {
    pub fn alpha(&self, now: u64) -> f32 {
        let over = now.saturating_sub(self.until);
        if over < MARK_MS { 1.0 } else if self.motion { 1.0 - ((over - MARK_MS) as f32 / FADE_MS as f32).min(1.0) } else { 0.0 }
    }
    /// Its picture changes: it grows, a text comes, it fades.
    pub fn moves(&self, now: u64) -> bool {
        self.motion && (now < (self.since + GROW_MS).max(if matches!(self.act, Act::Type { .. }) { self.until } else { 0 }) || now >= self.until + MARK_MS)
    }

    /// Where on the desktop, and what.
    pub fn ink(&self, screen: &Screen, words: &Words, wide: &dyn Fn(&str) -> i32, now: u64) -> (Rect, Vec<Ink>) {
        let units = |p: Point| (((p.x - self.at.x) as f64 / screen.scale).round() as i32, ((p.y - self.at.y) as f64 / screen.scale).round() as i32);
        let alpha = self.alpha(now);
        let grown = if self.motion { ((now.saturating_sub(self.since)) as f64 / GROW_MS as f64).min(1.0) } else { 1.0 };
        let mut out = Vec::new();
        // In units around `at`; put into a window of its own size at the end.
        let mut all = Rect { x: -4, y: -4, width: 8, height: 8 };
        match &self.act {
            Act::Click { button, count } => {
                for r in &RINGS[..if *count > 1 { 2 } else { 1 }] {
                    out.push(Ink::Ring { x: 0, y: 0, radius: (*r as f64 * (0.4 + 0.6 * grown)) as i32, color: COLOR, alpha });
                    all = join(all, square(r + 4));
                }
                let says = match (button, count) {
                    (Button::Right, _) => Some((Some(Icon::MouseRight), &words.right)),
                    (Button::Middle, _) => Some((Some(Icon::MouseMiddle), &words.middle)),
                    (_, 0 | 1) => None,
                    (_, 2) => Some((None, &words.double)),
                    _ => Some((None, &words.triple)),
                };
                if let Some((icon, text)) = says {
                    self.says(&mut out, &mut all, screen, None, icon, text, wide(text), alpha);
                }
            }
            Act::Aim(r) => {
                let (a, b) = (units(Point { x: r.x, y: r.y }), units(Point { x: r.x + r.width, y: r.y + r.height }));
                let (x, y, right, low) = (a.0 - 3, a.1 - 3, b.0 + 3, b.1 + 3);
                out.push(Ink::Path { points: vec![(x, y), (right, y), (right, low), (x, low), (x, y)], color: COLOR, alpha, head: false });
                all = join(all, Rect { x: x - 6, y: y - 6, width: right - x + 12, height: low - y + 12 });
            }
            Act::Drag(path) => {
                let path: Vec<(i32, i32)> = path.iter().map(|p| units(*p)).collect();
                for p in &path {
                    all = join(all, Rect { x: p.0 - 14, y: p.1 - 14, width: 28, height: 28 });
                }
                out.push(Ink::Path { points: path, color: COLOR, alpha, head: true });
            }
            Act::Scroll { dx, dy } => {
                let icon = if dy.abs() >= dx.abs() { if *dy >= 0 { Icon::Down } else { Icon::Up } } else if *dx >= 0 { Icon::Right } else { Icon::Left };
                let up = matches!(icon, Icon::Up | Icon::Down);
                let area = if up { Rect { x: -38, y: -32, width: 24, height: 64 } } else { Rect { x: -32, y: -38, width: 64, height: 24 } };
                out.push(Ink::Round { rect: area, radius: 12, color: DARK, alpha: 0.9 * alpha });
                for i in 0..if alpha < 1.0 { 0 } else { 3 } {
                    let step = i * 18;
                    out.push(Ink::Icon { icon, rect: Rect { x: area.x + if up { 4 } else { 6 + step }, y: area.y + if up { 6 + step } else { 4 }, width: 16, height: 16 }, color: COLOR });
                }
                all = join(all, area);
            }
            Act::Type { text, field, secret } => {
                let line: Vec<char> = text.chars().map(|c| if *secret { '●' } else if c.is_control() { ' ' } else { c }).collect();
                let come = if self.motion && self.until > self.since { (now.saturating_sub(self.since) as f64 / (self.until - self.since) as f64).min(1.0) } else { 1.0 };
                let come = ((line.len() as f64 * come).ceil() as usize).min(if *secret { 12 } else { line.len() });
                // The end of a long text, where it is being typed.
                let shown: String = if come > LETTERS { "…".chars().chain(line[come - LETTERS..come].iter().copied()).collect() } else { line[..come].iter().collect() };
                let whole: String = line.iter().take(LETTERS + 1).collect();
                self.says(&mut out, &mut all, screen, *field, None, &shown, wide(if line.len() > LETTERS { &shown } else { &whole }), alpha);
            }
            Act::File(name) => {
                let short: String = if name.chars().count() > LETTERS { "…".chars().chain(name.chars().skip(name.chars().count() - LETTERS)).collect() } else { name.clone() };
                self.says(&mut out, &mut all, screen, None, Some(Icon::File), &short, wide(&short), alpha);
            }
            Act::Keys(keys) => {
                let widths: Vec<i32> = keys.iter().map(|k| (wide(k) + 16).max(BOX)).collect();
                let r = beside(self.at, screen, None, widths.iter().sum::<i32>() + 6 * (keys.len() as i32 - 1), BOX);
                let mut x = r.x;
                for (k, w) in keys.iter().zip(widths) {
                    let cap = Rect { x, y: r.y, width: w, height: BOX };
                    out.push(Ink::Round { rect: cap, radius: 5, color: COLOR, alpha });
                    out.push(Ink::Round { rect: Rect { x: x + 2, y: r.y + 1, width: w - 4, height: BOX - 5 }, radius: 4, color: DARK, alpha });
                    letters(&mut out, k, Rect { height: BOX - 4, ..cap }, true, alpha);
                    x += w + 6;
                }
                all = join(all, r);
            }
        }
        for step in &mut out {
            shift(step, -all.x, -all.y);
        }
        let px = |v: i32| (v as f64 * screen.scale).round() as i32;
        (Rect { x: self.at.x + px(all.x), y: self.at.y + px(all.y), width: px(all.width), height: px(all.height) }, out)
    }

    #[allow(clippy::too_many_arguments)]
    fn says(&self, out: &mut Vec<Ink>, all: &mut Rect, screen: &Screen, field: Option<Rect>, icon: Option<Icon>, text: &str, wide: i32, alpha: f32) {
        let left = if icon.is_some() { 30 } else { 10 };
        let r = beside(self.at, screen, field, left + wide + 12, BOX);
        out.push(Ink::Round { rect: r, radius: 7, color: COLOR, alpha });
        out.push(Ink::Round { rect: Rect { x: r.x + 2, y: r.y + 2, width: r.width - 4, height: r.height - 4 }, radius: 5, color: DARK, alpha });
        if alpha >= 1.0 {
            out.extend(icon.map(|icon| Ink::Icon { icon, rect: Rect { x: r.x + 7, y: r.y + 4, width: 18, height: 18 }, color: WHITE }));
        }
        letters(out, text, Rect { x: r.x + left, width: r.width - left - 4, ..r }, false, alpha);
        *all = join(*all, r);
    }
}

/// Letters have no transparency: while a box fades it is empty already.
fn letters(out: &mut Vec<Ink>, text: &str, rect: Rect, center: bool, alpha: f32) {
    if alpha >= 1.0 && !text.is_empty() {
        out.push(Ink::Line { text: text.into(), rect, size: 13, bold: true, color: WHITE, keys: false, center });
    }
}

/// Where a box of that size (units) goes: under the field, or over it at the lower edge of the screen; without one above the
/// place, where the pointer does not cover it, or under it at the upper edge. In units around `at`.
fn beside(at: Point, screen: &Screen, field: Option<Rect>, width: i32, height: i32) -> Rect {
    let units = |px: i32| (px as f64 / screen.scale).round() as i32;
    let b = screen.bounds;
    let (left, right, top, bottom) = (units(b.x - at.x), units(b.x + b.width - at.x), units(b.y - at.y), units(b.y + b.height - at.y));
    let (x, y) = match field {
        Some(f) => {
            let (under, over) = (units(f.y + f.height - at.y) + 6, units(f.y - at.y) - height - 6);
            (units(f.x - at.x), if under + height <= bottom - 4 || over < top { under } else { over })
        }
        None => (10, if -AWAY - height >= top { -AWAY - height } else { AWAY + 12 }),
    };
    Rect { x: x.min(right - 4 - width).max(left + 4), y: y.min(bottom - 4 - height).max(top + 4), width, height }
}

/// The pointer in its window, its tip at `TIP`.
pub fn arrow(alpha: f32) -> Vec<Ink> {
    let tag = Rect { x: TIP + 15, y: TIP + 13, width: 34, height: 16 };
    let mut out = vec![Ink::Round { rect: tag, radius: 5, color: COLOR, alpha }];
    if alpha >= 1.0 {
        out.push(Ink::Line { text: "PKM".into(), rect: tag, size: 11, bold: true, color: ON_COLOR, keys: false, center: true });
    }
    out.push(Ink::Arrow { x: TIP, y: TIP, color: COLOR, alpha });
    out
}

/// In the small picture of a page: what is framed (in the picture's own pixels) and the pointer on it. `waits`: for the user.
pub fn on_picture(target: Rect, clicked: bool, waits: bool) -> Vec<Ink> {
    let (color, c) = (if waits { AMBER } else { COLOR }, target.center());
    let corners = [(target.x - 4, target.y - 4), (target.x + target.width + 4, target.y - 4), (target.x + target.width + 4, target.y + target.height + 4), (target.x - 4, target.y + target.height + 4), (target.x - 4, target.y - 4)];
    let mut out: Vec<Ink> = corners.windows(2).map(|w| Ink::Path { points: vec![w[0], w[1]], color, alpha: 1.0, head: false }).collect();
    if clicked {
        out.push(Ink::Ring { x: c.x, y: c.y, radius: RINGS[0], color: COLOR, alpha: 1.0 });
    }
    if !waits {
        out.push(Ink::Arrow { x: c.x, y: c.y, color: COLOR, alpha: 1.0 });
    }
    out
}

fn square(r: i32) -> Rect {
    Rect { x: -r, y: -r, width: 2 * r, height: 2 * r }
}

fn join(a: Rect, b: Rect) -> Rect {
    let (x, y) = (a.x.min(b.x), a.y.min(b.y));
    Rect { x, y, width: (a.x + a.width).max(b.x + b.width) - x, height: (a.y + a.height).max(b.y + b.height) - y }
}

fn shift(step: &mut Ink, dx: i32, dy: i32) {
    match step {
        Ink::Round { rect, .. } | Ink::Logo { rect, .. } | Ink::Icon { rect, .. } | Ink::Line { rect, .. } | Ink::Picture { rect, .. } => (rect.x, rect.y) = (rect.x + dx, rect.y + dy),
        Ink::Arrow { x, y, .. } | Ink::Ring { x, y, .. } => (*x, *y) = (*x + dx, *y + dy),
        Ink::Path { points, .. } => points.iter_mut().for_each(|p| *p = (p.0 + dx, p.1 + dy)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::placement;

    fn words() -> Words {
        Words { right: "Right-click".into(), middle: "Middle click".into(), double: "Double-click".into(), triple: "Triple click".into() }
    }
    fn wide(t: &str) -> i32 {
        t.chars().count() as i32 * 9
    }
    fn screens() -> Vec<Screen> {
        [(0, 0, 1.0), (-2560, -300, 1.5), (1920, 200, 2.0)].map(|(x, y, scale)| { let r = Rect { x, y, width: 1920, height: 1080 }; Screen { bounds: r, work: Rect { height: 1040, ..r }, scale } }).into()
    }

    #[test]
    fn every_kind_is_readable_at_its_place_on_every_screen_and_in_every_corner() {
        let b = |s: &Screen| s.bounds;
        for s in screens() {
            for (fx, fy) in [(0.5, 0.5), (0.0, 0.0), (1.0, 0.0), (0.0, 1.0), (1.0, 1.0)] {
                let at = Point { x: b(&s).x + ((b(&s).width - 1) as f64 * fx) as i32, y: b(&s).y + ((b(&s).height - 1) as f64 * fy) as i32 };
                let field = Rect { x: at.x - 100, y: at.y - 30, width: 200, height: 30 }.intersect(b(&s));
                for (act, text) in [(Act::Click { button: Button::Left, count: 1 }, ""), (Act::Click { button: Button::Right, count: 1 }, "Right-click"), (Act::Click { button: Button::Left, count: 2 }, "Double-click"),
                    (Act::Scroll { dx: 0, dy: 100 }, ""), (Act::typed("north.csv", field, false), "north.csv"), (Act::typed("C:\\work\\list.csv", field, false), "list.csv"), (Act::Keys(vec!["Ctrl".into(), "S".into()]), "Ctrl")] {
                    let name = act.name();
                    let m = Mark { act, at, since: 0, until: 0, motion: false };
                    let (r, ink) = m.ink(&s, &words(), &wide, 0);
                    // Inside its window, the words also inside the screen, and the rings around the very point.
                    let to_px = |v: i32| (v as f64 * s.scale).round() as i32;
                    for i in &ink {
                        match i {
                            Ink::Line { text: t, rect, .. } => {
                                let there = Rect { x: r.x + to_px(rect.x), y: r.y + to_px(rect.y), width: to_px(rect.width), height: to_px(rect.height) };
                                assert_eq!(there.intersect(b(&s)), Some(there), "{name} {t} at {at:?}, scale {}", s.scale);
                                assert!(wide(t) <= rect.width, "{t}");
                            }
                            Ink::Ring { x, y, .. } => assert!((r.x + to_px(*x) - at.x).abs() <= 2 && (r.y + to_px(*y) - at.y).abs() <= 2, "{name} at {at:?}: {}", s.scale),
                            _ => {}
                        }
                    }
                    assert!(text.is_empty() || ink.iter().any(|i| matches!(i, Ink::Line { text: t, .. } if t == text)), "{name}");
                    assert_eq!(ink.iter().filter(|i| matches!(i, Ink::Ring { .. })).count(), match name { "click" | "right-click" => 1, "double-click" => 2, _ => 0 });
                }
            }
        }
    }

    #[test]
    fn a_secret_is_dots_and_a_long_text_shows_where_it_is() {
        let s = screens().remove(0);
        let says = |text: &str, secret, now| {
            let m = Mark { act: Act::typed(text, Some(Rect { x: 500, y: 500, width: 100, height: 20 }), secret), at: Point { x: 500, y: 520 }, since: 0, until: 1000, motion: true };
            m.ink(&s, &words(), &wide, now).1.into_iter().find_map(|i| match i { Ink::Line { text, .. } => Some(text), _ => None }).unwrap_or_default()
        };
        assert_eq!(says("hunter2", true, 1000), "●●●●●●●");
        assert_eq!((says("abcdefgh", false, 500), says("abcdefgh", false, 1000)), ("abcd".into(), "abcdefgh".into()), "it comes as it is typed");
        let long = "x".repeat(100) + "end";
        assert!(says(&long, false, 1000).starts_with('…') && says(&long, false, 1000).ends_with("end"));
    }

    #[test]
    fn a_place_in_a_page_is_exact_on_the_screen_and_only_where_the_user_sees_it() {
        let info = |pid| crate::core::WindowInfo { app: "browser.exe".into(), pid, ..Default::default() };
        let (page, over) = (Rect { x: -1500, y: 100, width: 1200, height: 900 }, Rect { x: -1400, y: 600, width: 300, height: 300 });
        let windows = vec![(2, info(9), over), (1, info(7), page)];
        // 150 %: 780 page pixels are 1170 of the screen.
        let area = Rect { x: -1485, y: 220, width: 1170, height: 765 };
        let at = |x: f64, y: f64| placement::in_page(&windows, 1, area, (780.0, 510.0), [x, y, 80.0, 20.0]);
        assert_eq!(at(100.0, 40.0), Ok(Rect { x: -1335, y: 280, width: 120, height: 30 }));
        assert_eq!(at(100.0, 300.0), Err("another window covers it"));
        assert_eq!(at(100.0, 600.0), Err("it is not in sight in the page"));
    }
}
