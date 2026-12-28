//! The panel at the edge of the screen: how to stop everything at once, what was done and what comes next. Its content,
//! its size and where it goes, as plain numbers. Sizes are in units of 1/96 inch and become pixels with the screen's
//! scale; places are screen pixels.
//!
//! It gets out of the agent's way, not out of the user's: before each pointer action of the agent it moves to the
//! opposite edge when the target is near. For the user it stays where its buttons are (the panel itself lets clicks
//! through) and only becomes more transparent.

use super::{Point, Rect};
use serde_json::Value;

const WIDTH: i32 = 640;
/// The stop line with the buttons, one line of text, the space below the last one.
pub const TOP: i32 = 44;
pub const LINE: i32 = 22;
const FOOT: i32 = 8;
/// Space to the edge of the screen and to a card.
pub const GAP: i32 = 8;
/// A pointer this near is in the way.
pub const NEAR: i32 = 24;
/// It moves at most this often.
const MOVE_MS: u64 = 1000;
/// The status, three ended steps, the current one, the next one.
const MOST_LINES: i32 = 6;

/// The monitor the agent works on.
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
    pub steps: Vec<(Mark, String)>,
}

/// One line: no line breaks or control characters, and not more than fits on any screen.
fn one_line(v: &Value) -> String {
    let text: String = v.as_str().unwrap_or("").chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(400).collect()
}

impl Content {
    /// The last three ended steps, the current and the next one; whatever else comes is left out.
    pub fn read(v: &Value) -> Content {
        let all: Vec<(Mark, String)> = v["steps"].as_array().into_iter().flatten().filter_map(|s| {
            let mark = match s["state"].as_str()? { "done" => Mark::Done, "failed" => Mark::Failed, "now" => Mark::Now, "next" => Mark::Next, _ => return None };
            Some((mark, one_line(&s["text"]))).filter(|(_, text)| !text.is_empty())
        }).collect();
        let of = |marks: &[Mark]| all.iter().filter(|(m, _)| marks.contains(m)).cloned().collect::<Vec<_>>();
        let ended = of(&[Mark::Done, Mark::Failed]);
        let mut steps = ended[ended.len().saturating_sub(3)..].to_vec();
        steps.extend(of(&[Mark::Now]).pop());
        steps.extend(of(&[Mark::Next]).into_iter().next());
        Content { stop: one_line(&v["stop"]), title: one_line(&v["title"]), steps }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Side {
    #[default]
    Top,
    Bottom,
}

impl Side {
    fn other(self) -> Side {
        if self == Side::Top { Side::Bottom } else { Side::Top }
    }
}

/// What `Place::make_way` did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Way {
    Free,
    Moved,
    /// It moved a moment ago; ask again after this many ms.
    Wait(u64),
}

/// Where the panel is.
#[derive(Debug, Clone, Default)]
pub struct Place {
    pub side: Side,
    /// The user folded it to the stop line.
    pub folded: bool,
    /// Folded because neither side has room for all of it.
    tight: bool,
    moved: Option<u64>,
}

fn grown(r: Rect, by: i32) -> Rect {
    Rect { x: r.x - by, y: r.y - by, width: r.width + 2 * by, height: r.height + 2 * by }
}

pub fn near(r: Rect, p: Point, by: i32) -> bool {
    grown(r, by).contains(p)
}

fn overlap(a: Rect, b: Rect) -> bool {
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/// Height with `lines` lines below the stop line.
fn height(lines: i32) -> i32 {
    TOP + if lines > 0 { lines * LINE + FOOT } else { 0 }
}

impl Place {
    /// The panel's rectangle with `lines` lines. `room`: the lines it may still get; the stop line stays where it is when
    /// steps come and go, also at the bottom of the screen, so the user can aim at its buttons.
    fn at(screen: &Screen, side: Side, lines: i32, room: i32) -> Rect {
        let w = screen.work;
        let width = screen.px(WIDTH).min(w.width - 2 * screen.px(20));
        let y = match side {
            Side::Top => w.y + screen.px(GAP),
            Side::Bottom => w.y + w.height - screen.px(GAP) - screen.px(height(room.max(lines))),
        };
        Rect { x: w.x + (w.width - width) / 2, y, width, height: screen.px(height(lines)) }
    }

    /// The whole place it needs, folded or not. Without steps (before the task began) only the status is below.
    fn whole(screen: &Screen, side: Side, folded: bool, steps: bool) -> Rect {
        let lines = if folded { 0 } else if steps { MOST_LINES } else { 1 };
        Place::at(screen, side, lines, lines)
    }

    fn fits(screen: &Screen) -> bool {
        Place::whole(screen, Side::Top, false, true).height + 2 * screen.px(GAP) <= screen.work.height
    }

    /// Whether only the stop line is shown: as the user wants, or because there is no room, or a card is in its place.
    pub fn is_folded(&self, screen: &Screen, steps: bool, card: Option<Rect>) -> bool {
        self.folded || self.tight || !Place::fits(screen)
            || card.is_some_and(|c| overlap(grown(c, screen.px(GAP) - 1), Place::whole(screen, self.side, false, steps)))
    }

    /// Where it is drawn, with `lines` lines unless folded.
    pub fn rect(&self, screen: &Screen, lines: i32, steps: bool, card: Option<Rect>) -> Rect {
        if self.is_folded(screen, steps, card) {
            return Place::at(screen, self.side, 0, 0);
        }
        Place::at(screen, self.side, lines, if steps { MOST_LINES } else { 1 })
    }

    /// Where a card `height` px high goes, so that the panel does not cover it: below the panel, or at the top while the
    /// panel is at the bottom. It keeps its place while it is open; the panel folds when there is no room for both, and
    /// on the lowest screens the card reaches over the taskbar.
    pub fn card(&mut self, screen: &Screen, width: i32, height: i32, steps: bool) -> Rect {
        let (w, gap) = (screen.work, screen.px(GAP));
        let width = screen.px(width).min(w.width - 2 * screen.px(20));
        // The first free pixel below or above the panel, when that leaves room.
        let spot = |side, folded| {
            let panel = Place::whole(screen, side, folded, steps);
            let (y, end) = match side { Side::Top => (panel.y + panel.height + gap, w.y + w.height - gap), Side::Bottom => (w.y + gap, panel.y - gap) };
            (y + height <= end).then_some(y)
        };
        let y = spot(self.side, self.folded || self.tight).or_else(|| spot(self.side, true)).unwrap_or_else(|| {
            self.side = Side::Top;
            let panel = Place::whole(screen, Side::Top, true, steps);
            panel.y + panel.height + gap
        });
        Rect { x: w.x + (w.width - width) / 2, y, width, height }
    }

    /// Where a card goes on a screen without the panel: in the middle, below the line there.
    pub fn alone(screen: &Screen, width: i32, height: i32) -> Rect {
        let (w, gap) = (screen.work, screen.px(GAP));
        let width = screen.px(width).min(w.width - 2 * screen.px(20));
        let y = ((w.height - height) / 2).min(screen.px(TOP) + 2 * gap).max(gap.min((w.height - height).max(0)));
        Rect { x: w.x + (w.width - width) / 2, y: w.y + y, width, height }
    }

    /// Where a card goes while the user works on the screen: in a corner, away from the middle, where sign-in windows and
    /// prompts are, and at the edge the panel is not at.
    pub fn aside(&mut self, screen: &Screen, units: i32, height: i32, left: bool, steps: bool) -> Rect {
        let (w, gap) = (screen.work, screen.px(GAP));
        let width = screen.px(units).min(w.width - 2 * screen.px(20));
        let y = if self.side == Side::Top { w.y + w.height - gap - height } else { w.y + gap };
        let at = Rect { x: if left { w.x + gap } else { w.x + w.width - gap - width }, y, width, height };
        if overlap(grown(at, gap - 1), Place::whole(screen, self.side, true, steps)) { self.card(screen, units, height, steps) } else { at }
    }

    /// Before the agent points at `targets`: when one is near the panel, the panel goes to the opposite edge; when that is
    /// no better (a low screen, targets at both edges), it folds.
    pub fn make_way(&mut self, screen: &Screen, targets: &[Point], steps: bool, now: u64) -> Way {
        let free = |side, tight| {
            let r = Place::whole(screen, side, self.folded || tight || !Place::fits(screen), steps);
            !targets.iter().any(|p| near(r, *p, screen.px(NEAR)))
        };
        let (side, tight) = (self.side, self.tight);
        let choices = [(side, false), (side, tight), (side.other(), false), (side, true), (side.other(), true)];
        // Unfolding again is a change too, but never worth waiting for.
        let waits = !free(side, tight);
        let Some(&next) = choices.iter().find(|(s, t)| free(*s, *t)) else { return Way::Free };
        if next == (side, tight) {
            return Way::Free;
        }
        let since = self.moved.map_or(MOVE_MS, |at| now.saturating_sub(at));
        if since < MOVE_MS {
            return if waits { Way::Wait(MOVE_MS - since) } else { Way::Free };
        }
        (self.side, self.tight) = next;
        self.moved = Some(now);
        Way::Moved
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const fn rect(x: i32, y: i32, width: i32, height: i32) -> Rect {
        Rect { x, y, width, height }
    }

    fn screen(width: i32, height: i32, scale: f64) -> Screen {
        Screen { bounds: rect(0, 0, width, height), work: rect(0, 0, width, height - (48.0 * scale) as i32), scale }
    }

    #[test]
    fn keeps_the_last_three_ended_the_current_and_the_next_step() {
        let step = |state: &str, text: &str| json!({ "state": state, "text": text });
        let c = Content::read(&json!({ "stop": " Press\nEsc ", "title": 5, "steps": [step("done", "1"), step("done", "2"), step("failed", "3"),
            step("done", ""), step("done", "4"), step("now", "5"), step("odd", "x"), step("next", "6"), step("next", "7"), 3] }));
        assert_eq!((c.stop.as_str(), c.title.as_str()), ("Press Esc", ""));
        assert_eq!(c.steps.iter().map(|(m, t)| (*m, t.as_str())).collect::<Vec<_>>(),
            [(Mark::Done, "2"), (Mark::Failed, "3"), (Mark::Done, "4"), (Mark::Now, "5"), (Mark::Next, "6")]);
        assert_eq!(Content::read(&json!({ "steps": "none" })), Content::default());
    }

    #[test]
    fn sizes_follow_the_scale_and_stay_on_the_screen() {
        for (w, h) in [(1280, 720), (1366, 768), (1920, 1080), (3840, 2160)] {
            for scale in [1.0, 1.25, 1.5, 1.75, 2.0] {
                let s = screen(w, h, scale);
                for side in [Side::Top, Side::Bottom] {
                    for folded in [false, true] {
                        let place = Place { side, folded, ..Place::default() };
                        let r = place.rect(&s, 6, true, None);
                        let inside = r.x >= s.work.x && r.y >= s.work.y && r.x + r.width <= s.work.width && r.y + r.height <= s.work.height;
                        assert!(inside, "{w}×{h} at {scale}: {r:?}");
                        assert_eq!(r.height, s.px(if folded { 44 } else { 184 }), "{w}×{h} at {scale}");
                        assert!((r.x * 2 + r.width - w).abs() <= 1, "centred");
                    }
                }
            }
        }
    }

    #[test]
    fn the_stop_line_keeps_its_place_when_steps_come_and_go() {
        let s = screen(1920, 1080, 1.0);
        for side in [Side::Top, Side::Bottom] {
            let place = Place { side, ..Place::default() };
            assert_eq!(place.rect(&s, 1, true, None).y, place.rect(&s, 6, true, None).y);
        }
    }

    #[test]
    fn it_is_on_the_agents_monitor_beside_others() {
        // The primary monitor is at 0,0; others lie left of it and above it. The taskbar is at the top here.
        let s = Screen { bounds: rect(0, 0, 2560, 1440), work: rect(0, 60, 2560, 1380), scale: 1.25 };
        let mut place = Place::default();
        assert_eq!(place.rect(&s, 6, true, None), rect(880, 70, 800, 230));
        assert_eq!(place.make_way(&s, &[Point { x: -900, y: 90 }, Point { x: 1200, y: -400 }], true, 0), Way::Free, "on other monitors");
        assert_eq!(place.make_way(&s, &[Point { x: 1200, y: 320 }], true, 0), Way::Moved, "20 px below it, 24 at 100 % are 30 here");
        assert_eq!(place.rect(&s, 6, true, None).y, 1440 - 10 - 230);
        // A monitor whose origin is not 0,0.
        let left = Screen { bounds: rect(-1920, 200, 1920, 1080), work: rect(-1920, 200, 1920, 1040), scale: 1.0 };
        assert_eq!(Place::default().rect(&left, 6, true, None), rect(-1280, 208, 640, 184));
    }

    #[test]
    fn it_moves_for_the_agents_target_at_most_once_a_second() {
        let s = screen(1920, 1080, 1.0);
        let mut place = Place::default();
        let r = place.rect(&s, 6, true, None);
        let (below, near_top) = (Point { x: 960, y: r.y + r.height + NEAR }, Point { x: 960, y: r.y + r.height + NEAR - 1 });
        assert_eq!(place.make_way(&s, &[below], true, 10_000), Way::Free, "24 px away");
        assert_eq!(place.make_way(&s, &[near_top], true, 10_000), Way::Moved);
        assert_eq!(place.side, Side::Bottom);
        assert_eq!(place.make_way(&s, &[near_top], true, 10_001), Way::Free, "it does not go back by itself");
        let bottom = Point { x: 960, y: 1000 };
        assert_eq!(place.make_way(&s, &[bottom], true, 10_300), Way::Wait(700));
        assert_eq!(place.side, Side::Bottom);
        assert_eq!(place.make_way(&s, &[bottom], true, 11_000), Way::Moved);
        assert_eq!(place.side, Side::Top);
    }

    #[test]
    fn it_folds_when_neither_edge_is_free_and_unfolds_again() {
        let s = screen(1920, 1080, 1.0);
        let mut place = Place::default();
        // A drag from the lower part of the top place to the bottom place.
        let drag = [Point { x: 960, y: 150 }, Point { x: 960, y: 1000 }];
        assert_eq!(place.make_way(&s, &drag, true, 5000), Way::Moved);
        assert_eq!((place.side, place.rect(&s, 6, true, None).height), (Side::Top, 44));
        assert!(!place.folded, "that was not the user");
        assert_eq!(place.make_way(&s, &[Point { x: 960, y: 500 }], true, 5500), Way::Free, "not worth a second change within a second");
        assert_eq!(place.make_way(&s, &[Point { x: 960, y: 500 }], true, 6000), Way::Moved);
        assert_eq!(place.rect(&s, 6, true, None).height, 184);
        // At both stop lines nothing helps: it stays, and what is below it still gets the click.
        assert_eq!(place.make_way(&s, &[Point { x: 960, y: 20 }, Point { x: 960, y: 1010 }], true, 9000), Way::Free);
    }

    #[test]
    fn a_card_beside_the_users_work_leaves_the_middle_free() {
        for (w, h) in [(1280, 720), (1920, 1080), (3840, 2160)] {
            for scale in [1.0, 1.5, 2.0] {
                let s = screen(w, h, scale);
                for (side, left) in [(Side::Top, false), (Side::Top, true), (Side::Bottom, false), (Side::Bottom, true)] {
                    let mut place = Place { side, ..Place::default() };
                    let card = place.aside(&s, 480, s.px(230), left, true);
                    assert!(!overlap(card, place.rect(&s, 6, true, Some(card))), "{w}×{h} at {scale}, {side:?}: {card:?}");
                    assert!(card.x >= 0 && card.x + card.width <= w && card.y >= 0 && card.y + card.height <= s.work.height, "{card:?}");
                    if w as f64 / scale >= 1900.0 {
                        assert!(!card.contains(Point { x: w / 2, y: h / 2 }) && (card.x + card.width / 2 < w / 2) == left, "{card:?}");
                    }
                }
            }
        }
    }

    #[test]
    fn it_never_covers_a_card() {
        for (w, h) in [(1280, 720), (1366, 768), (1920, 1080), (3840, 2160)] {
            for scale in [1.0, 1.25, 1.5, 1.75, 2.0] {
                let s = screen(w, h, scale);
                for side in [Side::Top, Side::Bottom] {
                    for steps in [false, true] {
                        for lines in [1, 6] {
                            let mut place = Place { side, ..Place::default() };
                            // The grant card with an app limit: five lines, or six.
                            let card = place.card(&s, 480, s.px(92 + lines * 22 + 44), steps);
                            let panel = place.rect(&s, if steps { 6 } else { 1 }, steps, Some(card));
                            assert!(!overlap(card, panel), "{w}×{h} at {scale}, {side:?}: card {card:?}, panel {panel:?}");
                            // On the lowest screen the longest card reaches over the taskbar.
                            assert!(card.y >= 0 && card.y + card.height <= h, "{w}×{h} at {scale}: {card:?}");
                        }
                    }
                }
            }
        }
    }
}
