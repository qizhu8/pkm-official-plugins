//! What the overlay shows, as plain data: commands and timers go in, window operations and drawing steps come out. The
//! Windows backend carries them out after it let go of this state. Win32 calls such as `SetWindowPos` and `BeginPaint`
//! send messages to our own window procedure before they return, so nothing here may hold a handle or call Windows.

use super::ink::{self, Icon, Ink};
use super::panel::{near, Content, Mark, Place, Screen, Way, LINE, NEAR, TOP};
use super::{Point, Rect};
use serde_json::Value;

/// Windows' colour order: 0x00BBGGRR.
pub type Color = u32;
pub const PURPLE: Color = 0x00FF_8CB4; // #b48cff
pub const AMBER: Color = 0x0041_B3E0; // #e0b341
pub const PINK: Color = 0x00B6_7AFF; // #ff7ab6
pub const DARK: Color = 0x0026_1A1D; // #1d1a26
const LIGHT: Color = 0x00EE_EEEE;
const MUTED: Color = 0x0093_9D8B;
const ON_ACCENT: Color = 0x001F_1306;
const PRIMARY: Color = 0x00FF_A14E;
const PLAIN: Color = 0x0040_3A44;
const STOP: Color = 0x004B_31C4; // #c4314b
const WHITE: Color = 0x00FF_FFFF;
/// Panel texts; light enough on the letters' halo (see ink.rs).
const DIM: Color = 0x00D0_C4C8; // #c8c4d0
const PURPLE_TEXT: Color = 0x00FF_B8D2; // #d2b8ff
const AMBER_TEXT: Color = 0x0080_D2F2; // #f2d280
const RED_TEXT: Color = 0x00A5_A5FF; // #ffa5a5
/// The panel's buttons: height and the space between them.
const BUTTON: i32 = 32;
const APART: i32 = 6;
/// Longer texts are cut: nothing on the overlay has room for more.
const MAX_TEXT: usize = 600;

/// The overlay's windows. The panel lets every click through; its buttons are a window of their own (`Bar`). The frames (screen edge, target, annotation) are four thin windows each.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Win {
    Edge(u8),
    Target(u8),
    Note(u8),
    Halo,
    Panel,
    Bar,
    Card,
    Label,
}

impl Win {
    pub const COUNT: usize = 17;

    pub fn index(self) -> usize {
        match self {
            Win::Edge(i) => i as usize,
            Win::Target(i) => 4 + i as usize,
            Win::Note(i) => 8 + i as usize,
            Win::Halo => 12,
            Win::Panel => 13,
            Win::Bar => 14,
            Win::Card => 15,
            Win::Label => 16,
        }
    }

    pub fn at(index: usize) -> Option<Win> {
        Some(match index {
            0..=3 => Win::Edge(index as u8),
            4..=7 => Win::Target(index as u8 - 4),
            8..=11 => Win::Note(index as u8 - 8),
            12 => Win::Halo,
            13 => Win::Panel,
            14 => Win::Bar,
            15 => Win::Card,
            16 => Win::Label,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone)]
pub enum Cmd {
    /// State, what it says, the task, the labels.
    Status(String, String, String, Value),
    Panel(Value),
    /// The user folds or unfolds the panel.
    Fold,
    /// The screen changed: size, scale or taskbar.
    Screen,
    Card(Value),
    HideCard(String),
    Halo(Option<Point>),
    Target(Option<Rect>),
    Annotate(String, Point, String, u64),
}

/// What to do with a window.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Op {
    Place(Win, Rect),
    /// Draw this transparent window anew, where `View::ink` says, and show it.
    Layer(Win),
    Hide(Win),
    Color(Win, Color),
    Repaint(Win),
    Timer(Win, u32),
    StopTimer(Win),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Style {
    Center,
    /// One line, vertically centred, cut with an ellipsis.
    Line,
    Wrap,
}

/// One drawing step inside a window (client coordinates). A text is never empty.
#[derive(Debug, Clone, PartialEq)]
pub enum Draw {
    Fill(Rect, Color),
    Ellipse(Rect, Color),
    Text { text: String, rect: Rect, color: Color, bold: bool, style: Style },
}

struct ButtonBox {
    id: String,
    label: String,
    primary: bool,
    rect: Rect,
}

#[derive(Default)]
pub struct View {
    state: String,
    text: String,
    title: String,
    labels: Value,
    screen: Screen,
    panel: Option<Content>,
    place: Place,
    /// More transparent while a pointer is over the panel and not at its buttons.
    faded: bool,
    pointer: Option<Point>,
    panel_at: Option<Rect>,
    card: Value,
    label: String,
    note_until: u64,
    bar_at: Option<Rect>,
    card_at: Option<Rect>,
}

const fn rect(x: i32, y: i32, width: i32, height: i32) -> Rect {
    Rect { x, y, width, height }
}

fn place(win: Win, r: Option<Rect>) -> Op {
    match r {
        Some(r) if r.width > 0 && r.height > 0 => Op::Place(win, r),
        _ => Op::Hide(win),
    }
}

/// Four thin windows around a rectangle.
fn frame(win: fn(u8) -> Win, r: Option<Rect>, thick: i32) -> [Op; 4] {
    let parts = r.map(|r| [rect(r.x, r.y, r.width, thick), rect(r.x, r.y + r.height - thick, r.width, thick), rect(r.x, r.y, thick, r.height),
        rect(r.x + r.width - thick, r.y, thick, r.height)]);
    std::array::from_fn(|i| place(win(i as u8), parts.map(|p| p[i])))
}

/// Room a label needs: Chinese, Japanese and Korean characters are about twice as wide as Latin ones.
fn text_width(text: &str) -> i32 {
    text.chars().take(MAX_TEXT).map(|c| if c as u32 >= 0x1100 { 16 } else { 8 }).sum()
}

fn put(out: &mut Vec<Draw>, text: &str, rect: Rect, color: Color, bold: bool, style: Style) {
    let text: String = text.chars().take(MAX_TEXT).collect();
    if !text.is_empty() {
        out.push(Draw::Text { text, rect, color, bold, style });
    }
}

fn put_button(out: &mut Vec<Draw>, b: &ButtonBox) {
    out.push(Draw::Fill(b.rect, if b.primary { PRIMARY } else { PLAIN }));
    put(out, &b.label, b.rect, if b.primary { ON_ACCENT } else { LIGHT }, false, Style::Center);
}

fn scaled(r: Rect, screen: &Screen) -> Rect {
    rect(screen.px(r.x), screen.px(r.y), screen.px(r.width), screen.px(r.height))
}

impl View {
    /// Whether the panel is on the screen: from the first status to `off`.
    fn on(&self) -> bool {
        !matches!(self.state.as_str(), "" | "off")
    }

    pub fn apply(&mut self, cmd: Cmd, screen: Screen, now: u64) -> Vec<Op> {
        self.screen = screen;
        let px = |units| screen.px(units);
        let mut ops = Vec::new();
        match cmd {
            Cmd::Status(state, text, title, labels) => {
                if !labels.is_null() {
                    self.labels = labels;
                }
                (self.text, self.title, self.state) = (text, title, state);
                if self.on() {
                    let color = if self.waits() { AMBER } else { PURPLE };
                    ops.extend((0..4).map(|i| Op::Color(Win::Edge(i), color)));
                    ops.extend(frame(Win::Edge, Some(screen.bounds), px(4)));
                    ops.extend(self.arrange());
                } else {
                    // The next session starts with an unfolded panel at the top.
                    (self.panel, self.place, self.faded, self.panel_at, self.bar_at) = (None, Place::default(), false, None, None);
                    ops.extend(frame(Win::Edge, None, 4));
                    ops.extend([Op::Hide(Win::Bar), Op::Hide(Win::Panel), Op::Hide(Win::Halo)]);
                }
            }
            Cmd::Panel(content) => {
                self.panel = Some(Content::read(&content));
                ops.extend(self.arrange());
            }
            Cmd::Fold => {
                self.place.folded = !self.place.folded;
                ops.extend(self.arrange());
            }
            Cmd::Screen => {
                if self.on() {
                    ops.extend(frame(Win::Edge, Some(screen.bounds), px(4)));
                }
                if self.card_at.is_some() {
                    ops.extend([self.place_card(), Op::Repaint(Win::Card)]);
                }
                ops.extend(self.arrange());
            }
            Cmd::Card(card) => {
                let timer = if card["deadline"].is_u64() { Op::Timer(Win::Card, 100) } else { Op::StopTimer(Win::Card) };
                self.card = card;
                ops.extend([self.place_card(), Op::Repaint(Win::Card), timer]);
                ops.extend(self.arrange());
            }
            Cmd::HideCard(id) => {
                if id == "*" || self.card["card"].as_str() == Some(id.as_str()) {
                    self.card = Value::Null;
                    self.card_at = None;
                    ops.extend([Op::StopTimer(Win::Card), Op::Hide(Win::Card)]);
                    ops.extend(self.arrange());
                }
            }
            Cmd::Halo(p) => {
                ops.push(place(Win::Halo, p.map(|p| rect(p.x - 16, p.y - 16, 32, 32))));
                if let Some(p) = p {
                    ops.extend(self.pointed(p));
                }
            }
            Cmd::Target(r) => ops.extend(frame(Win::Target, r.map(|r| rect(r.x - 3, r.y - 3, r.width + 6, r.height + 6)), 3)),
            Cmd::Annotate(shape, at, text, ttl) => {
                ops.extend(frame(Win::Note, (shape != "text").then(|| rect(at.x - 28, at.y - 20, 56, 40)), 3));
                self.label = text.chars().take(60).collect();
                let width = if self.label.is_empty() { 0 } else { px(12 + text_width(&self.label)) };
                self.note_until = now + ttl.clamp(500, 15_000);
                ops.extend([place(Win::Label, Some(rect(at.x + 34, at.y - 16, width, px(26)))), Op::Repaint(Win::Label), Op::Timer(Win::Label, 250)]);
            }
        }
        ops
    }

    pub fn timer(&mut self, win: Win, now: u64) -> Vec<Op> {
        match win {
            Win::Card if self.card["deadline"].is_u64() => vec![Op::Repaint(Win::Card)],
            Win::Label if now < self.note_until => Vec::new(),
            Win::Label => {
                let mut ops = Vec::from(frame(Win::Note, None, 3));
                ops.extend([Op::Hide(Win::Label), Op::StopTimer(Win::Label)]);
                ops
            }
            other => vec![Op::StopTimer(other)],
        }
    }

    /// The states in which the agent waits for the user.
    fn waits(&self) -> bool {
        matches!(self.state.as_str(), "paused" | "confirm" | "handoff" | "grant")
    }

    fn place_card(&mut self) -> Op {
        let lines = self.card["lines"].as_array().map_or(0, |l| l.len().min(20)) as i32;
        self.card_at = Some(self.place.card(&self.screen, self.screen.px(92 + lines * 22 + 44), self.panel.is_some()));
        place(Win::Card, self.card_at)
    }

    /// What the panel says below its stop line: the state and the task.
    fn about(&self) -> String {
        let task = self.panel.as_ref().map(|p| p.title.as_str()).filter(|t| !t.is_empty()).unwrap_or(&self.title);
        [self.text.as_str(), task].into_iter().filter(|t| !t.is_empty()).collect::<Vec<_>>().join(" · ")
    }

    fn is_folded(&self) -> bool {
        self.place.is_folded(&self.screen, self.panel.is_some(), self.card_at)
    }

    /// Put the panel and its buttons where they belong now.
    fn arrange(&mut self) -> Vec<Op> {
        if !self.on() {
            return Vec::new();
        }
        let lines = 1 + self.panel.as_ref().map_or(0, |p| p.steps.len() as i32);
        let at = self.place.rect(&self.screen, lines, self.panel.is_some(), self.card_at);
        self.panel_at = Some(at);
        let width = self.screen.px(self.bar_buttons().last().map_or(0, |b| b.rect.x + b.rect.width));
        let space = self.screen.px((TOP - BUTTON) / 2);
        self.bar_at = Some(rect(at.x + at.width - space - width, at.y + space, width, self.screen.px(BUTTON)));
        self.faded = self.pointer.is_some_and(|p| self.fades(p));
        vec![Op::Layer(Win::Panel), Op::Layer(Win::Bar)]
    }

    /// Whether the panel lets more of the screen through for a pointer at `p`: over it, but not on the way to a button.
    /// Once it does, a little more distance is needed to end it, so it does not flicker at the border.
    fn fades(&self, p: Point) -> bool {
        let is_near = |r: Option<Rect>, units| r.is_some_and(|r| near(r, p, self.screen.px(units)));
        is_near(self.panel_at, if self.faded { NEAR + 12 } else { NEAR }) && !is_near(self.bar_at, NEAR)
    }

    /// A pointer moved, the user's or the agent's.
    pub fn pointed(&mut self, p: Point) -> Vec<Op> {
        self.pointer = Some(p);
        let faded = self.fades(p);
        if faded == self.faded {
            return Vec::new();
        }
        self.faded = faded;
        vec![Op::Layer(Win::Panel)]
    }

    /// The agent is about to point at `targets`: the panel gets out of the way. Returns the ms to wait before asking again.
    pub fn make_way(&mut self, targets: &[Point], screen: Screen, now: u64) -> (Vec<Op>, u64) {
        self.screen = screen;
        // An open card is a question to the user; the agent does not act then.
        if !self.on() || self.card_at.is_some() {
            return (Vec::new(), 0);
        }
        match self.place.make_way(&screen, targets, self.panel.is_some(), now) {
            Way::Free => (Vec::new(), 0),
            Way::Moved => (self.arrange(), 0),
            Way::Wait(ms) => (Vec::new(), ms),
        }
    }

    /// Where the clickable windows are: moving the mouse there is not a takeover, and the engine never clicks there.
    pub fn hits(&self) -> Vec<Rect> {
        self.bar_at.into_iter().chain(self.card_at).collect()
    }

    fn label(&self, key: &str, fallback: &str) -> String {
        self.labels[key].as_str().unwrap_or(fallback).to_string()
    }

    /// The panel's buttons, in units, from the left edge of their window. No folding while a card needs the room.
    fn bar_buttons(&self) -> Vec<ButtonBox> {
        let paused = self.state == "paused";
        let (id, text) = if paused { ("resume", self.label("resume", "Resume")) } else { ("pause", self.label("pause", "Pause")) };
        let mut x = 0;
        let mut button = |id: &str, label: String, primary, width: i32| {
            let b = ButtonBox { id: id.into(), label, primary, rect: rect(x, 0, width, BUTTON) };
            x += width + APART;
            b
        };
        let wide = |text: &str| (24 + text_width(text)).clamp(70, 150);
        let stop = self.label("stop", "Stop");
        let mut out = Vec::new();
        if self.panel.is_some() && self.card_at.is_none() {
            out.push(button("fold", String::new(), false, 30));
        }
        let width = wide(&text);
        out.push(button(id, text, paused, width));
        let width = wide(&stop);
        out.push(button("stop", stop, false, width));
        out
    }

    /// Place, picture and scale of a transparent window, or `None` when it is not shown.
    pub fn ink(&self, win: Win) -> Option<(Rect, Vec<Ink>, f64)> {
        let at = match win { Win::Panel => self.panel_at, Win::Bar => self.bar_at, _ => None }?;
        let (width, height) = (self.screen.units(at.width), self.screen.units(at.height));
        let line = |text: String, rect, size, bold, color| Ink::Line { text, rect, size, bold, color, keys: false, center: false };
        let mut out = Vec::new();
        if win == Win::Bar {
            for b in self.bar_buttons() {
                let (fill, color) = match b.id.as_str() { "stop" => (STOP, WHITE), _ if b.primary => (PRIMARY, ON_ACCENT), _ => (PLAIN, WHITE) };
                out.push(Ink::Round { rect: b.rect, radius: 6, color: fill, alpha: 0.96 });
                if b.id == "fold" {
                    out.push(Ink::Icon { icon: if self.is_folded() { Icon::Down } else { Icon::Up }, rect: rect(b.rect.x + 7, 8, 16, 16), color });
                } else {
                    let inner = rect(b.rect.x + 4, 0, b.rect.width - 8, BUTTON);
                    out.push(Ink::Line { text: b.label, rect: inner, size: 15, bold: b.id == "stop", color, keys: false, center: true });
                }
            }
            return Some((at, out, self.screen.scale));
        }
        let (accent, accent_text) = if self.waits() { (AMBER, AMBER_TEXT) } else { (PURPLE, PURPLE_TEXT) };
        out.push(Ink::Round { rect: rect(0, 0, width, height), radius: 10, color: DARK, alpha: if self.faded { ink::FADED } else { ink::PANEL } });
        out.push(Ink::Round { rect: rect(9, 10, 5, TOP - 20), radius: 2, color: accent, alpha: 1.0 });
        // The stop line is never empty and never hidden.
        let stop = self.panel.as_ref().map(|p| p.stop.clone()).filter(|t| !t.is_empty())
            .unwrap_or_else(|| Some(self.label("hint", "")).filter(|t| !t.trim().is_empty()).unwrap_or_else(|| "Esc Esc to stop".into()));
        let buttons = self.bar_at.map_or(0, |b| self.screen.units(at.x + at.width - b.x));
        out.push(Ink::Line { text: stop, rect: rect(24, 2, width - 24 - buttons - 10, TOP - 4), size: 19, bold: true, color: WHITE, keys: true, center: false });
        if self.is_folded() {
            return Some((at, out, self.screen.scale));
        }
        out.push(line(self.about(), rect(24, TOP, width - 40, LINE), 14, false, accent_text));
        for (i, (mark, text)) in self.panel.iter().flat_map(|p| &p.steps).enumerate() {
            let y = TOP + LINE * (i as i32 + 1);
            let (icon, icon_color, color) = match mark {
                Mark::Done => (Icon::Check, DIM, DIM),
                Mark::Failed => (Icon::Cross, RED_TEXT, DIM),
                Mark::Now => (Icon::Play, accent_text, WHITE),
                Mark::Next => (Icon::Ring, DIM, DIM),
            };
            out.push(Ink::Icon { icon, rect: rect(26, y + 4, 14, 14), color: icon_color });
            out.push(line(text.clone(), rect(48, y, width - 64, LINE), 15, *mark == Mark::Now, color));
        }
        Some((at, out, self.screen.scale))
    }

    fn card_buttons(&self, height: i32) -> Vec<ButtonBox> {
        let mut x = 16;
        self.card["buttons"].as_array().into_iter().flatten().map(|b| {
            let label = b["label"].as_str().unwrap_or("OK").to_string();
            let r = rect(x, height - 40, 24 + text_width(&label), 28);
            x += r.width + 8;
            ButtonBox { id: b["id"].as_str().unwrap_or("").into(), label, primary: b["primary"].as_bool() == Some(true), rect: r }
        }).collect()
    }

    /// How to draw `win`, `width` × `height` px (the transparent windows have `ink`).
    pub fn paint(&self, win: Win, width: i32, height: i32, now: u64) -> Vec<Draw> {
        let all = rect(0, 0, self.screen.units(width), self.screen.units(height));
        let (width, height) = (all.width, all.height);
        let mut out = Vec::new();
        match win {
            Win::Card => {
                out.push(Draw::Fill(all, DARK));
                let mut title_width = width - 32;
                if let Some(deadline) = self.card["deadline"].as_u64() {
                    let ring = rect(width - 54, 12, 40, 40);
                    out.push(Draw::Ellipse(ring, AMBER));
                    put(&mut out, &deadline.saturating_sub(now).div_ceil(1000).to_string(), ring, ON_ACCENT, true, Style::Center);
                    title_width -= 48;
                }
                put(&mut out, self.card["title"].as_str().unwrap_or(""), rect(16, 14, title_width, 44), LIGHT, true, Style::Wrap);
                for (i, line) in self.card["lines"].as_array().into_iter().flatten().take(20).enumerate() {
                    put(&mut out, &format!("• {}", line.as_str().unwrap_or("")), rect(16, 62 + 22 * i as i32, width - 32, 22), MUTED, false, Style::Line);
                }
                self.card_buttons(height).iter().for_each(|b| put_button(&mut out, b));
            }
            Win::Label => {
                out.push(Draw::Fill(all, PINK));
                put(&mut out, &self.label, all, 0x0014_0B1A, true, Style::Center);
            }
            _ => {}
        }
        for step in &mut out {
            match step {
                // One px more: rounding must not leave an undrawn edge.
                Draw::Fill(r, _) if *r == all => *r = grow(scaled(*r, &self.screen)),
                Draw::Fill(r, _) | Draw::Ellipse(r, _) | Draw::Text { rect: r, .. } => *r = scaled(*r, &self.screen),
            }
        }
        out
    }

    /// `(card, button)` at a point (px) of a window: `status` for the panel's buttons.
    pub fn click(&self, win: Win, height: i32, at: Point) -> Option<(String, String)> {
        let hit = |buttons: Vec<ButtonBox>| buttons.into_iter().find(|b| scaled(b.rect, &self.screen).contains(at)).map(|b| b.id);
        match win {
            Win::Bar => hit(self.bar_buttons()).map(|id| ("status".into(), id)),
            Win::Card => hit(self.card_buttons(self.screen.units(height))).map(|id| (self.card["card"].as_str().unwrap_or("").into(), id)),
            _ => None,
        }
    }
}

fn grow(r: Rect) -> Rect {
    rect(r.x, r.y, r.width + 1, r.height + 1)
}

#[cfg(test)]
mod tests {
    use super::super::ink::tests::worst_contrast;
    use super::*;
    use serde_json::json;

    fn screen(scale: f64) -> Screen {
        Screen { bounds: rect(0, 0, 1600, 900), work: rect(0, 0, 1600, 860), scale }
    }

    fn texts(draws: &[Draw]) -> Vec<&str> {
        draws.iter().filter_map(|d| match d { Draw::Text { text, .. } => Some(text.as_str()), _ => None }).collect()
    }

    fn lines(v: &View, win: Win) -> Vec<String> {
        v.ink(win).map(|(_, ink, _)| ink).into_iter().flatten().filter_map(|i| match i { Ink::Line { text, .. } => Some(text), _ => None }).collect()
    }

    fn steps() -> Value {
        json!({ "stop": "Press Esc twice to stop at once", "title": "Tidy the notes", "steps": [{ "state": "done", "text": "Opened Notepad" },
            { "state": "failed", "text": "Saved the file" }, { "state": "now", "text": "Typing" }, { "state": "next", "text": "Save again" }] })
    }

    /// A session at work, with steps.
    fn working(scale: f64) -> View {
        let mut v = View::default();
        v.apply(Cmd::Status("working".into(), "PKM is working".into(), "Tidy".into(), Value::Null), screen(scale), 0);
        v.apply(Cmd::Panel(steps()), screen(scale), 0);
        v
    }

    /// DrawTextW with an empty buffer read a dangling pointer: what ended 0.3.0 under Wine.
    #[test]
    fn an_empty_text_is_never_drawn() {
        let mut v = View::default();
        v.apply(Cmd::Card(json!({ "card": "e", "title": "", "lines": [""], "buttons": [{ "id": "x", "label": "" }] })), screen(1.0), 0);
        assert_eq!(texts(&v.paint(Win::Card, 480, 158, 0)), ["• "]);
        v.apply(Cmd::Annotate("circle".into(), Point { x: 5, y: 5 }, String::new(), 1000), screen(1.0), 0);
        assert!(texts(&v.paint(Win::Label, 12, 26, 0)).is_empty());
    }

    #[test]
    fn the_card_buttons_fit_their_text_and_can_be_clicked_before_the_first_paint() {
        for scale in [1.0, 1.5, 2.0] {
            let mut v = View::default();
            let buttons = json!([{ "id": "allow:30", "label": "允许 30 分钟", "primary": true }, { "id": "deny", "label": "拒绝" }]);
            let ops = v.apply(Cmd::Card(json!({ "card": "grant", "title": "允许？", "lines": ["任务"], "buttons": buttons })), screen(scale), 0);
            let Op::Place(Win::Card, at) = ops[0] else { panic!("{ops:?}") };
            assert_eq!(v.hits(), [at]);
            let drawn = v.paint(Win::Card, at.width, at.height, 0);
            let Some(Draw::Text { rect: first, .. }) = drawn.iter().find(|d| matches!(d, Draw::Text { text, .. } if text.starts_with("允许 30"))) else { panic!("{drawn:?}") };
            assert!(first.width as f64 >= (4 * 15 + 4 * 8) as f64 * scale, "{first:?}");
            assert_eq!(v.click(Win::Card, at.height, first.center()), Some(("grant".into(), "allow:30".into())));
            let deny = Point { x: first.x + first.width + (20.0 * scale) as i32, y: first.y + 5 };
            assert_eq!(v.click(Win::Card, at.height, deny), Some(("grant".into(), "deny".into())));
            v.apply(Cmd::HideCard("grant".into()), screen(scale), 0);
            assert!(v.hits().is_empty() && v.click(Win::Card, at.height, deny).is_none());
        }
    }

    #[test]
    fn a_countdown_repaints_until_another_card_replaces_it() {
        let mut v = View::default();
        assert!(v.apply(Cmd::Card(json!({ "card": "c", "deadline": 5000 })), screen(1.0), 0).contains(&Op::Timer(Win::Card, 100)));
        assert_eq!(texts(&v.paint(Win::Card, 480, 136, 1500)), ["4"]);
        assert_eq!(v.timer(Win::Card, 1600), [Op::Repaint(Win::Card)]);
        assert!(v.apply(Cmd::Card(json!({ "card": "d" })), screen(1.0), 0).contains(&Op::StopTimer(Win::Card)));
        assert_eq!(v.timer(Win::Card, 1700), [Op::StopTimer(Win::Card)]);
    }

    #[test]
    fn the_stop_line_is_always_there() {
        let mut v = working(1.0);
        assert_eq!(lines(&v, Win::Panel), ["Press Esc twice to stop at once", "PKM is working · Tidy the notes", "Opened Notepad", "Saved the file", "Typing", "Save again"]);
        v.apply(Cmd::Status("paused".into(), "PKM paused".into(), "Tidy".into(), Value::Null), screen(1.0), 0);
        assert_eq!(lines(&v, Win::Panel)[..2], ["Press Esc twice to stop at once", "PKM paused · Tidy the notes"]);
        assert_eq!(lines(&v, Win::Bar), ["Resume", "Stop"]);
        v.apply(Cmd::Fold, screen(1.0), 0);
        assert_eq!(lines(&v, Win::Panel), ["Press Esc twice to stop at once"]);
        for empty in [json!({}), json!({ "stop": "  ", "steps": [{ "state": "now", "text": "" }] })] {
            v.apply(Cmd::Panel(empty), screen(1.0), 0);
            assert_eq!(lines(&v, Win::Panel), ["Esc Esc to stop"]);
        }
    }

    #[test]
    fn folding_lasts_until_the_session_ends() {
        let mut v = working(1.0);
        let high = |v: &View| v.panel_at.unwrap().height;
        let fold = v.bar_at.map(|_| Point { x: 10, y: 10 }).unwrap();
        assert_eq!(v.click(Win::Bar, 32, fold), Some(("status".into(), "fold".into())));
        let buttons = v.bar_at;
        v.apply(Cmd::Fold, screen(1.0), 0);
        assert_eq!((high(&v), v.bar_at), (44, buttons), "the buttons stay under the mouse");
        v.apply(Cmd::Panel(steps()), screen(1.0), 0);
        assert_eq!(high(&v), 44, "new steps do not unfold it");
        v.apply(Cmd::Fold, screen(1.0), 0);
        assert_eq!(high(&v), 44 + 5 * 22 + 8);
        v.apply(Cmd::Fold, screen(1.0), 0);
        let ops = v.apply(Cmd::Status("off".into(), String::new(), String::new(), Value::Null), screen(1.0), 0);
        assert!(ops.contains(&Op::Hide(Win::Panel)) && ops.contains(&Op::Hide(Win::Bar)) && v.hits().is_empty() && v.ink(Win::Panel).is_none());
        v.apply(Cmd::Status("working".into(), "w".into(), String::new(), Value::Null), screen(1.0), 0);
        assert_eq!(lines(&v, Win::Panel), ["Esc Esc to stop", "w"], "nothing of the last session");
    }

    #[test]
    fn it_moves_for_the_agent_and_only_fades_for_the_user() {
        let mut v = working(1.0);
        let at = v.panel_at.unwrap();
        let over = Point { x: at.x + 60, y: at.y + 100 };
        assert_eq!(v.pointed(over), [Op::Layer(Win::Panel)]);
        assert!(v.faded && v.panel_at == Some(at));
        let border = Point { x: at.x - NEAR - 5, y: at.y + 100 };
        assert!(v.pointed(border).is_empty() && v.faded, "no flicker at the border");
        assert_eq!(v.pointed(Point { x: at.x - 60, y: at.y + 100 }), [Op::Layer(Win::Panel)]);
        assert!(v.pointed(v.bar_at.unwrap().center()).is_empty() && !v.faded, "solid on the way to a button");
        let (ops, wait) = v.make_way(&[over], screen(1.0), 5000);
        assert_eq!((ops, wait), (vec![Op::Layer(Win::Panel), Op::Layer(Win::Bar)], 0));
        assert!(v.panel_at.unwrap().y > 600);
        assert_eq!(v.make_way(&[v.panel_at.unwrap().center()], screen(1.0), 5400), (Vec::new(), 600));
        // While a card asks the user something, nothing moves away under their mouse.
        v.apply(Cmd::Card(json!({ "card": "c", "lines": [] })), screen(1.0), 0);
        assert_eq!(v.make_way(&[v.panel_at.unwrap().center()], screen(1.0), 9000), (Vec::new(), 0));
    }

    #[test]
    fn a_card_and_the_panel_do_not_overlap_whichever_comes_first() {
        let card = json!({ "card": "grant", "title": "?", "lines": ["1", "2", "3", "4", "5", "6"] });
        for scale in [1.0, 1.5, 2.0] {
            for card_first in [true, false] {
                let mut v = if card_first { View::default() } else { working(scale) };
                v.apply(Cmd::Card(card.clone()), screen(scale), 0);
                let opened = v.card_at;
                v.apply(Cmd::Status("grant".into(), "?".into(), String::new(), Value::Null), screen(scale), 0);
                v.apply(Cmd::Panel(steps()), screen(scale), 0);
                let (c, p) = (v.card_at.unwrap(), v.panel_at.unwrap());
                assert_eq!(v.card_at, opened, "the card does not move under the user's mouse");
                assert!(p.y + p.height <= c.y || c.y + c.height <= p.y, "{scale}: {c:?} {p:?}");
                v.apply(Cmd::HideCard("*".into()), screen(scale), 0);
                assert_eq!(v.panel_at.unwrap().height, (162.0 * scale) as i32);
            }
        }
    }

    /// At least 4.5:1 (WCAG AA), measured on the finished picture over a white, a black and grey screens.
    #[test]
    fn every_text_is_readable_on_any_background() {
        for (state, scale) in [("working", 1.0), ("working", 1.5), ("paused", 1.0), ("paused", 2.0)] {
            let mut v = working(scale);
            v.apply(Cmd::Status(state.into(), "PKM".into(), String::new(), Value::Null), screen(scale), 0);
            for faded in [false, true] {
                v.faded = faded;
                for win in [Win::Panel, Win::Bar] {
                    let (at, ink, _) = v.ink(win).unwrap();
                    for (color, worst) in worst_contrast(at.width, at.height, scale, &ink, &[0.0, 64.0, 128.0, 192.0, 255.0]) {
                        println!("{state} ×{scale} faded {faded} {win:?} {color:06X}: {worst:.1}");
                        assert!(worst >= 4.5, "{state} {win:?} ×{scale} faded {faded}: {color:06X} has only {worst:.2}:1");
                    }
                }
            }
        }
    }
}
