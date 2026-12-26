//! What the overlay shows, as plain data: commands and timers go in, window operations and drawing steps come out. The
//! Windows backend carries them out after it let go of this state. Win32 calls such as `SetWindowPos` and `BeginPaint`
//! send messages to our own window procedure before they return, so nothing here may hold a handle or call Windows.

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
/// Longer texts are cut: nothing on the overlay has room for more.
const MAX_TEXT: usize = 600;

/// The overlay's windows. The frames (screen edge, target, annotation) are four thin windows each.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Win {
    Edge(u8),
    Target(u8),
    Note(u8),
    Halo,
    Bar,
    Card,
    Label,
}

impl Win {
    pub const COUNT: usize = 16;

    pub fn index(self) -> usize {
        match self {
            Win::Edge(i) => i as usize,
            Win::Target(i) => 4 + i as usize,
            Win::Note(i) => 8 + i as usize,
            Win::Halo => 12,
            Win::Bar => 13,
            Win::Card => 14,
            Win::Label => 15,
        }
    }

    pub fn at(index: usize) -> Option<Win> {
        Some(match index {
            0..=3 => Win::Edge(index as u8),
            4..=7 => Win::Target(index as u8 - 4),
            8..=11 => Win::Note(index as u8 - 8),
            12 => Win::Halo,
            13 => Win::Bar,
            14 => Win::Card,
            15 => Win::Label,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone)]
pub enum Cmd {
    Status(String, String, Value),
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
    labels: Value,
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

impl View {
    pub fn apply(&mut self, cmd: Cmd, screen: Rect, now: u64) -> Vec<Op> {
        let mut ops = Vec::new();
        match cmd {
            Cmd::Status(state, text, labels) => {
                if !labels.is_null() {
                    self.labels = labels;
                }
                self.text = text;
                if state == "off" {
                    self.bar_at = None;
                    ops.extend(frame(Win::Edge, None, 4));
                    ops.extend([Op::Hide(Win::Bar), Op::Hide(Win::Halo)]);
                } else {
                    let color = if matches!(state.as_str(), "paused" | "confirm" | "handoff" | "grant") { AMBER } else { PURPLE };
                    ops.extend((0..4).map(|i| Op::Color(Win::Edge(i), color)));
                    ops.extend(frame(Win::Edge, Some(screen), 4));
                    let width = 720.min(screen.width - 40);
                    self.bar_at = Some(rect(screen.x + (screen.width - width) / 2, screen.y + 8, width, 36));
                    ops.extend([place(Win::Bar, self.bar_at), Op::Repaint(Win::Bar)]);
                }
                self.state = state;
            }
            Cmd::Card(card) => {
                let lines = card["lines"].as_array().map_or(0, |l| l.len().min(20)) as i32;
                let width = 480.min(screen.width - 40);
                self.card_at = Some(rect(screen.x + (screen.width - width) / 2, screen.y + 56, width, 92 + lines * 22 + 44));
                ops.extend([place(Win::Card, self.card_at), Op::Repaint(Win::Card),
                    if card["deadline"].is_u64() { Op::Timer(Win::Card, 100) } else { Op::StopTimer(Win::Card) }]);
                self.card = card;
            }
            Cmd::HideCard(id) => {
                if id == "*" || self.card["card"].as_str() == Some(id.as_str()) {
                    self.card = Value::Null;
                    self.card_at = None;
                    ops.extend([Op::StopTimer(Win::Card), Op::Hide(Win::Card)]);
                }
            }
            Cmd::Halo(p) => ops.push(place(Win::Halo, p.map(|p| rect(p.x - 16, p.y - 16, 32, 32)))),
            Cmd::Target(r) => ops.extend(frame(Win::Target, r.map(|r| rect(r.x - 3, r.y - 3, r.width + 6, r.height + 6)), 3)),
            Cmd::Annotate(shape, at, text, ttl) => {
                ops.extend(frame(Win::Note, (shape != "text").then(|| rect(at.x - 28, at.y - 20, 56, 40)), 3));
                self.label = text.chars().take(60).collect();
                let width = if self.label.is_empty() { 0 } else { 12 + text_width(&self.label) };
                self.note_until = now + ttl.clamp(500, 15_000);
                ops.extend([place(Win::Label, Some(rect(at.x + 34, at.y - 16, width, 26))), Op::Repaint(Win::Label), Op::Timer(Win::Label, 250)]);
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

    /// Where the clickable windows are: moving the mouse there is not a takeover, and the engine never clicks there.
    pub fn hits(&self) -> Vec<Rect> {
        self.bar_at.into_iter().chain(self.card_at).collect()
    }

    fn label(&self, key: &str, fallback: &str) -> String {
        self.labels[key].as_str().unwrap_or(fallback).to_string()
    }

    fn bar_buttons(&self, width: i32, height: i32) -> [ButtonBox; 2] {
        let paused = self.state == "paused";
        let (id, text) = if paused { ("resume", self.label("resume", "Resume")) } else { ("pause", self.label("pause", "Pause")) };
        [ButtonBox { id: id.into(), label: text, primary: paused, rect: rect(width - 170, 5, 78, height - 10) },
            ButtonBox { id: "stop".into(), label: self.label("stop", "Stop"), primary: false, rect: rect(width - 84, 5, 76, height - 10) }]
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

    /// How to draw `win`, `width` × `height` px.
    pub fn paint(&self, win: Win, width: i32, height: i32, now: u64) -> Vec<Draw> {
        let all = rect(0, 0, width, height);
        let mut out = Vec::new();
        match win {
            Win::Bar => {
                out.push(Draw::Fill(all, DARK));
                out.push(Draw::Fill(rect(10, 10, 16, 16), if self.state == "paused" { AMBER } else { PURPLE }));
                let buttons = self.bar_buttons(width, height);
                let text = format!("{}   ({})", self.text, self.label("hint", "Esc Esc to stop"));
                put(&mut out, &text, rect(36, 0, buttons[0].rect.x - 8 - 36, height), LIGHT, false, Style::Line);
                buttons.iter().for_each(|b| put_button(&mut out, b));
            }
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
        out
    }

    /// `(card, button)` at a point of a window: `status` for the bar's buttons.
    pub fn click(&self, win: Win, width: i32, height: i32, at: Point) -> Option<(String, String)> {
        let hit = |buttons: Vec<ButtonBox>| buttons.into_iter().find(|b| b.rect.contains(at)).map(|b| b.id);
        match win {
            Win::Bar => hit(self.bar_buttons(width, height).into()).map(|id| ("status".into(), id)),
            Win::Card => hit(self.card_buttons(height)).map(|id| (self.card["card"].as_str().unwrap_or("").into(), id)),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const SCREEN: Rect = rect(0, 0, 1600, 900);

    fn texts(draws: &[Draw]) -> Vec<&str> {
        draws.iter().filter_map(|d| match d { Draw::Text { text, .. } => Some(text.as_str()), _ => None }).collect()
    }

    /// DrawTextW with an empty buffer read a dangling pointer: what ended 0.3.0 under Wine.
    #[test]
    fn an_empty_text_is_never_drawn() {
        let mut v = View::default();
        v.apply(Cmd::Card(json!({ "card": "e", "title": "", "lines": [""], "buttons": [{ "id": "x", "label": "" }] })), SCREEN, 0);
        assert_eq!(texts(&v.paint(Win::Card, 480, 158, 0)), ["• "]);
        v.apply(Cmd::Annotate("circle".into(), Point { x: 5, y: 5 }, String::new(), 1000), SCREEN, 0);
        assert!(texts(&v.paint(Win::Label, 12, 26, 0)).is_empty());
        v.apply(Cmd::Status("working".into(), String::new(), json!({ "hint": "", "stop": "", "pause": "" })), SCREEN, 0);
        assert_eq!(texts(&v.paint(Win::Bar, 720, 36, 0)), ["   ()"]);
    }

    #[test]
    fn the_card_buttons_fit_their_text_and_can_be_clicked_before_the_first_paint() {
        let mut v = View::default();
        let buttons = json!([{ "id": "allow:30", "label": "允许 30 分钟", "primary": true }, { "id": "deny", "label": "拒绝" }]);
        let ops = v.apply(Cmd::Card(json!({ "card": "grant", "title": "允许？", "lines": ["任务"], "buttons": buttons })), SCREEN, 0);
        let Op::Place(Win::Card, at) = ops[0] else { panic!("{ops:?}") };
        assert_eq!(v.hits(), [at]);
        let drawn = v.paint(Win::Card, at.width, at.height, 0);
        let Some(Draw::Text { rect: first, .. }) = drawn.iter().find(|d| matches!(d, Draw::Text { text, .. } if text.starts_with("允许 30"))) else { panic!("{drawn:?}") };
        assert!(first.width >= 4 * 15 + 4 * 8, "{first:?}");
        assert_eq!(v.click(Win::Card, at.width, at.height, first.center()), Some(("grant".into(), "allow:30".into())));
        let deny = Point { x: first.x + first.width + 20, y: first.y + 5 };
        assert_eq!(v.click(Win::Card, at.width, at.height, deny), Some(("grant".into(), "deny".into())));
        v.apply(Cmd::HideCard("grant".into()), SCREEN, 0);
        assert!(v.hits().is_empty() && v.click(Win::Card, at.width, at.height, deny).is_none());
    }

    #[test]
    fn a_countdown_repaints_until_another_card_replaces_it() {
        let mut v = View::default();
        assert!(v.apply(Cmd::Card(json!({ "card": "c", "deadline": 5000 })), SCREEN, 0).contains(&Op::Timer(Win::Card, 100)));
        assert_eq!(texts(&v.paint(Win::Card, 480, 136, 1500)), ["4"]);
        assert_eq!(v.timer(Win::Card, 1600), [Op::Repaint(Win::Card)]);
        assert!(v.apply(Cmd::Card(json!({ "card": "d" })), SCREEN, 0).contains(&Op::StopTimer(Win::Card)));
        assert_eq!(v.timer(Win::Card, 1700), [Op::StopTimer(Win::Card)]);
    }
}
