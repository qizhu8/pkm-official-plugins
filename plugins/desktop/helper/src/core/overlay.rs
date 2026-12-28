//! What the overlay shows, as plain data: commands and timers go in, window operations and drawing steps come out. The
//! Windows backend carries them out after it let go of this state. Win32 calls such as `SetWindowPos` and `BeginPaint`
//! send messages to our own window procedure before they return, so nothing here may hold a handle or call Windows.

use super::ink::{self, Icon, Ink};
use super::panel::{near, Content, Mark, Place, Screen, Way, GAP, LINE, NEAR, TOP};
use super::screens::{self, Monitor};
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
const NOTE: Color = 0x00C0_B4B8; // #b8b4c0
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
/// Longer texts are cut: nothing on the overlay has room for more, except a task, which can be scrolled.
const MAX_TEXT: usize = 600;
const MAX_TASK: usize = 4000;
/// So many lines of a task are shown at once.
const TASK_LINES: usize = 6;
/// PKM's pointer: its tip inside its window, and the window's size, in units.
const TIP: i32 = 20;
const POINTER: (i32, i32) = (74, 50);
const GLIDE_MS: (u64, u64) = (200, 300);
const RING_MS: u64 = 350;
/// How long the pointer rests where it last acted, and how long it takes to fade.
const REST_MS: u64 = 4000;
const FADE_MS: u64 = 400;

/// All screens, the agent's one, and the one the user looks at (where their pointer is, else the primary one).
#[derive(Debug, Clone, Default)]
pub struct Scene {
    pub spots: Vec<Spot>,
    pub agent: usize,
    pub eyes: usize,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Spot {
    pub name: String,
    pub number: u32,
    pub place: &'static str,
    pub screen: Screen,
}

impl Scene {
    pub fn of(monitors: &[Monitor], agent: &str, pointer: Option<Point>) -> Scene {
        let index = |m: Option<&Monitor>| m.and_then(|m| monitors.iter().position(|o| o.name == m.name));
        let eyes = index(pointer.and_then(|p| screens::at(monitors, p)).or_else(|| screens::primary(monitors))).unwrap_or(0);
        Scene {
            spots: monitors.iter().map(|m| Spot { name: m.name.clone(), number: m.number, place: screens::place_of(monitors, m),
                screen: Screen { bounds: m.bounds, work: m.work, scale: m.scale } }).collect(),
            // Before a task has a screen, everything is where the user looks.
            agent: monitors.iter().position(|m| m.name == agent).unwrap_or(eyes), eyes,
        }
    }
}

impl From<Screen> for Scene {
    fn from(screen: Screen) -> Scene {
        Scene { spots: vec![Spot { name: "one".into(), number: 1, place: "", screen }], agent: 0, eyes: 0 }
    }
}

/// The overlay's windows. The panel lets every click through; its buttons are a window of their own (`Bar`). The frames (screen edge, target, annotation) are four thin windows each.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Win {
    Edge(u8),
    Target(u8),
    Note(u8),
    /// PKM's own pointer.
    Pointer,
    Panel,
    Bar,
    Card,
    Label,
    /// The line on a screen the agent does not work on.
    Away(u8),
}

/// More screens than that get no line of their own.
const AWAY: usize = 5;

impl Win {
    pub const COUNT: usize = 17 + AWAY;

    pub fn index(self) -> usize {
        match self {
            Win::Edge(i) => i as usize,
            Win::Target(i) => 4 + i as usize,
            Win::Note(i) => 8 + i as usize,
            Win::Pointer => 12,
            Win::Panel => 13,
            Win::Bar => 14,
            Win::Card => 15,
            Win::Label => 16,
            Win::Away(i) => 17 + i as usize,
        }
    }

    pub fn at(index: usize) -> Option<Win> {
        Some(match index {
            0..=3 => Win::Edge(index as u8),
            4..=7 => Win::Target(index as u8 - 4),
            8..=11 => Win::Note(index as u8 - 8),
            12 => Win::Pointer,
            13 => Win::Panel,
            14 => Win::Bar,
            15 => Win::Card,
            16 => Win::Label,
            17..Win::COUNT => Win::Away(index as u8 - 17),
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
    /// The user moves the card to the other corner: it covers what they need.
    MoveCard,
    /// The screens changed (size, scale, taskbar, plugged in or out), or the agent works on another one now.
    Screen,
    /// The user clicked a choice on the card (`option:…`) or scrolls its task (`scroll:…`).
    Pick(String),
    /// The mouse is over the card at this place (px), or left it.
    Hover(Option<Point>),
    /// The card's text is in the clipboard now.
    Copied,
    Card(Value),
    HideCard(String),
    /// The agent's pointer is gone.
    NoPointer,
    /// The agent presses a button.
    Press,
    /// The agent drags: its pointer is with the real one.
    Drag(Point),
    Target(Option<Rect>),
    Annotate(String, Point, String, u64),
}

/// What to do with a window.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Op {
    Place(Win, Rect),
    /// Only its place changes, not its picture.
    Move(Win, Point),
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
    scene: Scene,
    /// The agent's.
    screen: Screen,
    panel: Option<Content>,
    place: Place,
    /// More transparent while a pointer is over the panel and not at its buttons.
    faded: bool,
    pointer: Option<Point>,
    panel_at: Option<Rect>,
    card: Value,
    /// In the left corner instead of the right one (`Cmd::MoveCard`).
    card_left: bool,
    /// The card's screen: where the user looked when it came. It stays there.
    card_on: Spot,
    /// The first line shown of a task that is too long for the card.
    scrolled: usize,
    /// The mouse is on *Copy*: what it does is said beside it.
    hover: bool,
    copied: bool,
    arrow: Arrow,
    label: String,
    note_until: u64,
    /// The time of the last command or timer: pictures are made right after it.
    clock: u64,
    bar_at: Option<Rect>,
    card_at: Option<Rect>,
}

/// PKM's own pointer: it leads, the real one follows. It rests where it last acted, then fades.
#[derive(Debug, Default)]
struct Arrow {
    at: Option<Point>,
    from: Point,
    to: Point,
    started: u64,
    /// 0: it does not move by itself (Windows' animations are off, or it is there already).
    ms: u64,
    motion: bool,
    pressed: Option<u64>,
    acted: u64,
    scale: f64,
}

impl Arrow {
    fn now(&self, now: u64) -> Point {
        let t = if self.ms == 0 { 1.0 } else { (now.saturating_sub(self.started) as f64 / self.ms as f64).min(1.0) };
        // Quick at first, gentle at the target.
        let e = 1.0 - (1.0 - t).powi(3);
        let along = |a: i32, b: i32| (a as f64 + (b - a) as f64 * e).round() as i32;
        Point { x: along(self.from.x, self.to.x), y: along(self.from.y, self.to.y) }
    }
    fn moving(&self, now: u64) -> bool {
        self.ms > 0 && now < self.started + self.ms
    }
    fn ring(&self, now: u64) -> bool {
        self.pressed.is_some_and(|at| now < at + RING_MS)
    }
    fn alpha(&self, now: u64) -> f32 {
        let since = now.saturating_sub(self.acted);
        if since < REST_MS { 1.0 } else if self.motion { 1.0 - ((since - REST_MS) as f32 / FADE_MS as f32).min(1.0) } else { 0.0 }
    }
    fn window(&self, tip: Point) -> Rect {
        let px = |units: i32| (units as f64 * self.scale).round() as i32;
        Rect { x: tip.x - px(TIP), y: tip.y - px(TIP), width: px(POINTER.0), height: px(POINTER.1) }
    }
}

/// What a card with rows looks like: its picture and buttons, and its size, all in units.
struct Shape {
    draws: Vec<Draw>,
    buttons: Vec<ButtonBox>,
    width: i32,
    height: i32,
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

/// How wide a text may get at most, for texts nobody has measured yet: better a line break too early than a cut line.
fn roomy(text: &str) -> i32 {
    text.chars().map(|c| match c {
        c if c as u32 >= 0x1100 => 16,
        'W' | 'M' | 'm' | 'w' | '@' | '%' => 14,
        c if c.is_uppercase() => 11,
        'i' | 'l' | 'j' | 't' | 'f' | 'r' | ' ' | '.' | ',' | ':' | ';' | '\'' | '|' | '!' | '(' | ')' => 6,
        _ => 9,
    }).sum()
}

/// `text` in lines of `width` units, at most `most`; the last one ends with "…" when something is left out. Breaks at
/// spaces and between wide characters, and inside a word only when it is longer than a line.
fn wrap(text: &str, width: i32, most: usize) -> Vec<String> {
    let text: String = text.chars().take(if most > TASK_LINES { MAX_TASK } else { MAX_TEXT }).collect();
    let mut words: Vec<String> = Vec::new();
    for c in text.chars() {
        let wide = |c: char| c as u32 >= 0x2E80;
        match words.last_mut() {
            // A closing mark stays with what is before it.
            Some(w) if c == ' ' || matches!(c, '，' | '。' | '、' | '”' | '）' | '：' | '；' | '？' | '！') || !w.ends_with(' ') && !wide(c) && !w.ends_with(wide) && roomy(w) + 16 <= width => w.push(c),
            _ => words.push(c.into()),
        }
    }
    let mut lines: Vec<String> = Vec::new();
    for word in words {
        match lines.last_mut() {
            Some(line) if roomy(&format!("{line}{}", word.trim_end())) <= width => line.push_str(&word),
            _ => lines.push(word),
        }
    }
    let cut = lines.len() > most;
    lines.truncate(most.max(1));
    if let (true, Some(last)) = (cut, lines.last_mut()) {
        while roomy(last) + 16 > width && last.pop().is_some() {}
        *last = format!("{}…", last.trim_end());
    }
    lines.iter().map(|l| l.trim_end().to_string()).filter(|l| !l.is_empty()).collect()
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

    /// Take over where the screens are now; an open card stays where it is while its screen exists.
    fn look(&mut self, scene: Scene) {
        if scene.spots.is_empty() {
            return;
        }
        self.screen = scene.spots[scene.agent].screen;
        if let Some(spot) = scene.spots.iter().find(|s| s.name == self.card_on.name).or(scene.spots.get(scene.eyes)) {
            self.card_on = spot.clone();
        }
        self.scene = scene;
    }

    /// The lines on the other screens, one each: only the emergency key and where PKM works.
    fn away(&self) -> Vec<(&Spot, String)> {
        // While it only asks whether it may, nothing works anywhere.
        if !self.on() || self.state == "grant" {
            return Vec::new();
        }
        let (key, fallback) = if self.waits() { ("awayPaused", "PKM waits on screen {screen} · Press Esc twice to stop") } else { ("away", "PKM is working on screen {screen} · Press Esc twice to stop") };
        let here = &self.scene.spots[self.scene.agent];
        let side = self.labels["places"][here.place].as_str().map(|p| format!(" ({p})")).unwrap_or_default();
        let text = self.label(key, fallback).replace("{screen}", &format!("{}{side}", here.number));
        self.scene.spots.iter().filter(|s| s.name != here.name).take(AWAY).map(|s| (s, text.clone())).collect()
    }

    fn away_ops(&self) -> Vec<Op> {
        let shown = self.away().len();
        (0..AWAY).map(|i| if i < shown { Op::Layer(Win::Away(i as u8)) } else { Op::Hide(Win::Away(i as u8)) }).collect()
    }

    fn away_rect(spot: &Spot, text: &str) -> Rect {
        let (w, px) = (spot.screen.work, |units| spot.screen.px(units));
        let width = px(roomy(text) + 24).min(w.width - 2 * px(20));
        rect(w.x + (w.width - width) / 2, w.y + px(4), width, px(26))
    }

    pub fn apply(&mut self, cmd: Cmd, scene: impl Into<Scene>, now: u64) -> Vec<Op> {
        self.look(scene.into());
        self.clock = now;
        let screen = self.screen;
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
                    ops.extend([Op::Hide(Win::Bar), Op::Hide(Win::Panel)]);
                    ops.extend(self.no_pointer());
                }
                ops.extend(self.away_ops());
            }
            Cmd::Panel(content) => {
                self.panel = Some(Content::read(&content));
                ops.extend(self.arrange());
            }
            Cmd::Fold => {
                self.place.folded = !self.place.folded;
                ops.extend(self.arrange());
            }
            Cmd::MoveCard => {
                if self.card_at.is_some() {
                    self.card_left = !self.card_left;
                    ops.extend([self.place_card(), Op::Repaint(Win::Card)]);
                    ops.extend(self.arrange());
                }
            }
            Cmd::Screen => {
                if self.on() {
                    ops.extend(frame(Win::Edge, Some(screen.bounds), px(4)));
                }
                if self.card_at.is_some() {
                    ops.extend([self.place_card(), Op::Repaint(Win::Card)]);
                }
                ops.extend(self.arrange());
                ops.extend(self.away_ops());
            }
            Cmd::Pick(id) => {
                if self.pick(&id) {
                    ops.push(Op::Repaint(Win::Card));
                }
            }
            Cmd::Hover(at) => {
                let on = at.is_some_and(|p| self.copy_button().is_some_and(|r| scaled(r, &self.card_on.screen).contains(p)));
                if on != self.hover {
                    (self.hover, self.copied) = (on, false);
                    ops.push(Op::Repaint(Win::Card));
                }
            }
            Cmd::Copied => {
                (self.hover, self.copied) = (true, true);
                ops.push(Op::Repaint(Win::Card));
            }
            Cmd::Card(card) => {
                let timer = if card["deadline"].is_u64() { Op::Timer(Win::Card, 100) } else { Op::StopTimer(Win::Card) };
                // It comes where the user looks now; the same one again (a reminder) too.
                self.card_on = self.scene.spots.get(self.scene.eyes).cloned().unwrap_or_default();
                (self.card, self.card_left, self.scrolled, self.hover, self.copied) = (card, false, 0, false, false);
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
            Cmd::NoPointer => ops.extend(self.no_pointer()),
            Cmd::Press => {
                if self.arrow.at.is_some() {
                    (self.arrow.pressed, self.arrow.acted) = (Some(now), now);
                    ops.extend([Op::Layer(Win::Pointer), Op::Timer(Win::Pointer, 50)]);
                }
            }
            Cmd::Drag(p) => {
                if self.arrow.at.is_some() {
                    self.arrow = Arrow { at: Some(p), from: p, to: p, ms: 0, acted: now, ..std::mem::take(&mut self.arrow) };
                    let r = self.arrow.window(p);
                    ops.push(Op::Move(Win::Pointer, Point { x: r.x, y: r.y }));
                }
                ops.extend(self.pointed(p));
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

    fn no_pointer(&mut self) -> Vec<Op> {
        self.arrow = Arrow::default();
        vec![Op::StopTimer(Win::Pointer), Op::Hide(Win::Pointer)]
    }

    /// The agent is about to act at `p`: PKM's pointer goes there. Returns the ms it takes. `motion`: Windows' animations are on.
    pub fn point(&mut self, p: Point, motion: bool, scene: impl Into<Scene>, now: u64) -> (Vec<Op>, u64) {
        self.look(scene.into());
        self.clock = now;
        if !self.on() {
            return (Vec::new(), 0);
        }
        let from = self.arrow.at.filter(|_| self.arrow.alpha(now) > 0.0).map_or(p, |_| self.arrow.now(now));
        let distance = f64::from(p.x - from.x).hypot(f64::from(p.y - from.y));
        let ms = if motion && distance >= 2.0 { GLIDE_MS.0 + ((distance / 8.0) as u64).min(GLIDE_MS.1 - GLIDE_MS.0) } else { 0 };
        let on = self.scene.spots.iter().find(|s| s.screen.bounds.contains(p)).map_or(self.screen, |s| s.screen);
        self.arrow = Arrow { at: Some(from), from, to: p, started: now, ms, motion, pressed: None, acted: now + ms, scale: on.scale };
        let mut ops = vec![Op::Layer(Win::Pointer), Op::Timer(Win::Pointer, if ms > 0 { 15 } else { 100 })];
        ops.extend(self.pointed(p));
        (ops, ms)
    }

    pub fn timer(&mut self, win: Win, now: u64) -> Vec<Op> {
        self.clock = now;
        match win {
            Win::Card if self.card["deadline"].is_u64() => vec![Op::Repaint(Win::Card)],
            Win::Label if now < self.note_until => Vec::new(),
            Win::Label => {
                let mut ops = Vec::from(frame(Win::Note, None, 3));
                ops.extend([Op::Hide(Win::Label), Op::StopTimer(Win::Label)]);
                ops
            }
            Win::Pointer if self.arrow.at.is_some() => {
                let (tip, was) = (self.arrow.now(now), self.arrow.at);
                self.arrow.at = Some(tip);
                let mut ops = Vec::new();
                if was != Some(tip) {
                    let r = self.arrow.window(tip);
                    ops.push(Op::Move(Win::Pointer, Point { x: r.x, y: r.y }));
                }
                if self.arrow.moving(now) {
                    return ops;
                }
                if was != Some(tip) {
                    ops.push(Op::Timer(Win::Pointer, 100));
                }
                if self.arrow.pressed.is_some() && !self.arrow.ring(now) {
                    self.arrow.pressed = None;
                    ops.push(Op::Layer(Win::Pointer));
                }
                match self.arrow.alpha(now) {
                    a if a >= 1.0 => {}
                    a if a > 0.0 => ops.extend([Op::Layer(Win::Pointer), Op::Timer(Win::Pointer, 40)]),
                    _ => ops.extend(self.no_pointer()),
                }
                ops
            }
            other => vec![Op::StopTimer(other)],
        }
    }

    /// The states in which the agent waits for the user.
    fn waits(&self) -> bool {
        matches!(self.state.as_str(), "paused" | "confirm" | "handoff" | "grant")
    }

    /// Whether the card is on the screen with the panel.
    fn card_by_panel(&self) -> bool {
        self.on() && self.scene.spots.get(self.scene.agent).is_none_or(|s| s.name == self.card_on.name)
    }

    fn place_card(&mut self) -> Op {
        let on = self.card_on.screen;
        let lines = self.card["lines"].as_array().map_or(0, |l| l.len().min(20)) as i32;
        let (width, height) = self.request().map_or((480, 92 + lines * 22 + 44), |s| (s.width, s.height));
        let (height, steps) = (on.px(height), self.panel.is_some());
        // The user works on the screen: the card goes beside it.
        let aside = self.card["kind"] == "do";
        let at = match (self.card_by_panel(), aside) {
            (true, true) => self.place.aside(&on, width, height, self.card_left, steps),
            (true, false) => self.place.card(&on, width, height, steps),
            (false, true) => Place::default().aside(&on, width, height, self.card_left, false),
            (false, false) => Place::alone(&on, width, height),
        };
        self.card_at = Some(at);
        place(Win::Card, self.card_at)
    }

    /// A click on a choice, or scrolling. Whether anything changed.
    fn pick(&mut self, id: &str) -> bool {
        if let Some(way) = id.strip_prefix("scroll:") {
            let before = self.scrolled;
            // `request` keeps it inside the text when it draws.
            self.scrolled = if way == "up" { before.saturating_sub(2) } else { before + 2 };
            self.scrolled = self.scrolled.min(self.request().map_or(0, |_| self.last_line()));
            return self.scrolled != before;
        }
        let mut parts = id.strip_prefix("option:").unwrap_or("").splitn(2, ':');
        let (name, item) = (parts.next().unwrap_or(""), parts.next());
        let Some(row) = self.card["rows"].as_array_mut().and_then(|rows| rows.iter_mut().find(|r| !name.is_empty() && r["id"] == name)) else { return false };
        let new = match item {
            Some(item) if row["items"].as_array().is_some_and(|items| items.iter().any(|i| i["id"] == item)) => Value::from(item),
            None if row["style"] == "check" => Value::from(row["value"] != true),
            _ => return false,
        };
        let changed = row["value"] != new;
        row["value"] = new;
        changed
    }

    /// *Copy* in the card's corner (units), when the card has words for it: its text cannot be selected, since a card never
    /// takes the focus.
    fn copy_button(&self) -> Option<Rect> {
        self.card["copy"].as_str()?;
        let width = self.card_at.map_or(480, |r| self.card_on.screen.units(r.width));
        Some(rect(width - 36 - if self.card["deadline"].is_u64() { 48 } else { 0 }, 8, 26, 24))
    }

    fn put_copy(&self, out: &mut Vec<Draw>) {
        let Some(r) = self.copy_button() else { return };
        // Two sheets, one behind the other.
        for (x, y, color) in [(8, 4, LIGHT), (4, 7, LIGHT)] {
            out.push(Draw::Fill(rect(r.x + x, r.y + y, 11, 13), color));
            out.push(Draw::Fill(rect(r.x + x + 1, r.y + y + 1, 9, 11), if self.hover { PLAIN } else { DARK }));
        }
        if self.hover {
            let text = self.card[if self.copied { "copied" } else { "copy" }].as_str().unwrap_or("");
            let width = roomy(text) + 16;
            let tip = rect(r.x - width - 4, r.y, width, 24);
            out.push(Draw::Fill(tip, PLAIN));
            put(out, text, tip, WHITE, false, Style::Center);
        }
    }

    /// The card as text: what it says, not its buttons.
    pub fn copy_text(&self) -> String {
        let mut out = vec![plain(&self.card["caption"]), plain(&self.card["title"])];
        out.extend(self.card["lines"].as_array().into_iter().flatten().map(plain));
        let mut step = 0;
        for row in self.card["rows"].as_array().into_iter().flatten() {
            let text = plain(&row["text"]);
            out.push(match row["style"].as_str() {
                Some("step") => { step += 1; format!("{step}. {text}") }
                Some("choice") => {
                    let chosen = row["items"].as_array().into_iter().flatten().find(|i| i["id"] == row["value"]).map(|i| plain(&i["label"]));
                    format!("{text} {}", chosen.unwrap_or_default())
                }
                Some("check") => format!("[{}] {text}", if row["value"] == true { "x" } else { " " }),
                _ => text,
            });
        }
        out.retain(|line| !line.trim().is_empty());
        out.join("\r\n")
    }

    /// What the user chose on the card, by the row's id.
    pub fn options(&self) -> Value {
        self.card["rows"].as_array().into_iter().flatten().filter(|r| matches!(r["style"].as_str(), Some("choice" | "check")))
            .filter_map(|r| Some((r["id"].as_str()?.to_string(), r["value"].clone()))).collect::<serde_json::Map<_, _>>().into()
    }

    /// The first line that may be on top when the task is scrolled to its end.
    fn last_line(&self) -> usize {
        let text = self.card["rows"].as_array().into_iter().flatten().find(|r| r["style"] == "task").map(|r| plain(&r["text"])).unwrap_or_default();
        wrap(&text, 480 - 18 - 48, 400).len().saturating_sub(3)
    }

    /// A card with `rows`: everything the user must know, with nothing cut. When the screen is low, the rows get fewer
    /// lines, then the card gets wider.
    fn request(&self) -> Option<Shape> {
        let rows = self.card["rows"].as_array()?;
        let screen = self.card_on.screen;
        let layout = |full: i32, most: usize, gap: i32| {
            let (mut out, mut y) = (Vec::new(), 12);
            // *Copy* is beside the first line.
            let corner = full - if self.card["copy"].is_string() { 30 } else { 0 };
            for (t, most, color) in [(plain(&self.card["caption"]), 1, AMBER), (plain(&self.card["title"]), most.max(2), LIGHT)] {
                for line in wrap(&t, corner - 38, most) {
                    put(&mut out, &line, rect(20, y, corner - 30, 22), color, true, Style::Line);
                    y += 22;
                }
            }
            let mut lines = |y: &mut i32, t: &str, x: i32, most: usize, color, bold| {
                for line in wrap(t, full - 18 - x, most) {
                    put(&mut out, &line, rect(x, *y, full - 10 - x, 22), color, bold, Style::Line);
                    *y += 22;
                }
            };
            y += gap;
            let (mut step, mut boxes, mut buttons) = (0, Vec::new(), Vec::new());
            for row in rows.iter().take(14) {
                let (t, top) = (plain(&row["text"]), y);
                let id = row["id"].as_str().unwrap_or("");
                match row["style"].as_str().unwrap_or("") {
                    "step" => {
                        step += 1;
                        lines(&mut top.clone(), &step.to_string(), 20, 1, AMBER, true);
                        lines(&mut y, &t, 42, most, LIGHT, false);
                    }
                    "value" => {
                        y += 4;
                        lines(&mut y, &t, 32, most.min(2), WHITE, true);
                        boxes.push(Draw::Fill(rect(20, top, full - 40, y + 4 - top), PLAIN));
                        y += 8;
                    }
                    // The task, all of it: what does not fit is scrolled.
                    "task" => {
                        let (all, shown) = (wrap(&t, full - 18 - 48, 400), TASK_LINES.min(most * 2));
                        let first = self.scrolled.min(all.len().saturating_sub(shown));
                        y += 4;
                        for line in all.iter().skip(first).take(shown) {
                            lines(&mut y, line, 32, 1, WHITE, false);
                        }
                        boxes.push(Draw::Fill(rect(20, top, full - 40, y + 4 - top), PLAIN));
                        if all.len() > shown {
                            let x = full - 20 - 26;
                            buttons.push(ButtonBox { id: "scroll:up".into(), label: "▲".into(), primary: false, rect: rect(x, top + 4, 22, 22) });
                            buttons.push(ButtonBox { id: "scroll:down".into(), label: "▼".into(), primary: false, rect: rect(x, y - 22, 22, 22) });
                        }
                        y += 8;
                    }
                    // One of several, e.g. the screen: the chosen one is filled.
                    "choice" => {
                        lines(&mut (top + 2).clone(), &t, 20, 1, LIGHT, false);
                        let start = 20 + roomy(&t) + 10;
                        let mut x = start;
                        for item in row["items"].as_array().into_iter().flatten().take(8) {
                            let label = plain(&item["label"]);
                            let width = 20 + roomy(&label);
                            if x > start && x + width > full - 20 {
                                (x, y) = (start, y + 30);
                            }
                            buttons.push(ButtonBox { id: format!("option:{id}:{}", item["id"].as_str().unwrap_or("")), label, primary: item["id"] == row["value"], rect: rect(x, y, width, 26) });
                            x += width + 6;
                        }
                        y += 30;
                    }
                    "check" => {
                        buttons.push(ButtonBox { id: format!("option:{id}"), label: if row["value"] == true { "✓" } else { " " }.into(), primary: row["value"] == true, rect: rect(20, y + 1, 20, 20) });
                        lines(&mut y, &t, 48, most.max(2), LIGHT, false);
                    }
                    "warn" => lines(&mut y, &t, 20, most, AMBER_TEXT, false),
                    "text" => lines(&mut y, &t, 20, most, LIGHT, false),
                    _ => lines(&mut y, &t, 20, most, NOTE, false),
                }
                y += (gap - 2).max(0);
            }
            boxes.append(&mut out);
            y += gap;
            let mut x = 20;
            for b in self.card["buttons"].as_array().into_iter().flatten().take(8) {
                let label = Some(plain(&b["label"])).filter(|l| !l.trim().is_empty()).unwrap_or_else(|| "OK".into());
                let width = (24 + roomy(&label)).min(full - 40);
                if x > 20 && x + width > full - 20 {
                    (x, y) = (20, y + 36);
                }
                buttons.push(ButtonBox { id: b["id"].as_str().unwrap_or("").into(), label, primary: b["primary"] == true, rect: rect(x, y, width, 30) });
                x += width + 8;
            }
            Shape { draws: boxes, buttons, width: full, height: y + if buttons_empty(&self.card) { 6 } else { 44 } }
        };
        // Beside the panel only its stop line needs room.
        let room = screen.units(screen.work.height) - if self.card_by_panel() { TOP + 3 * GAP } else { 2 * GAP };
        let wide = (screen.units(screen.work.width) - 40).clamp(300, 640);
        let made = [(480, 3, 6), (480, 2, 6), (480, 2, 2), (wide, 2, 2), (wide, 1, 0)].into_iter().map(|(w, m, g)| layout(w.min(wide), m, g)).find(|s| s.height <= room);
        Some(made.unwrap_or_else(|| layout(wide, 1, 0)))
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
        let before = self.pointer.replace(p);
        let mut ops: Vec<Op> = self.away().iter().enumerate().filter(|(_, (spot, text))| {
            let is_near = |p: Point| near(View::away_rect(spot, text), p, spot.screen.px(NEAR));
            before.is_some_and(is_near) != is_near(p)
        }).map(|(i, _)| Op::Layer(Win::Away(i as u8))).collect();
        let faded = self.fades(p);
        if faded != self.faded {
            self.faded = faded;
            ops.push(Op::Layer(Win::Panel));
        }
        ops
    }

    /// The agent is about to point at `targets`: the panel gets out of the way. Returns the ms to wait before asking again.
    pub fn make_way(&mut self, targets: &[Point], scene: impl Into<Scene>, now: u64) -> (Vec<Op>, u64) {
        self.look(scene.into());
        let screen = self.screen;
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
        // While the user does or answers something there is nothing to pause; how to go on is on the card.
        if self.state == "handoff" && self.card_at.is_some() {
            return vec![button("stop", stop.clone(), false, wide(&stop))];
        }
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
        if let Win::Away(i) = win {
            let all = self.away();
            let (spot, text) = all.get(i as usize)?;
            let at = View::away_rect(spot, text);
            let units = |px| spot.screen.units(px);
            let all = rect(0, 0, units(at.width), units(at.height));
            let near_it = self.pointer.is_some_and(|p| near(at, p, spot.screen.px(NEAR)));
            return Some((at, vec![Ink::Round { rect: all, radius: 8, color: DARK, alpha: if near_it { ink::FADED } else { ink::PANEL } },
                Ink::Line { text: text.clone(), rect: rect(10, 0, all.width - 20, all.height), size: 13, bold: false, color: WHITE, keys: true, center: true }], spot.screen.scale));
        }
        if win == Win::Pointer {
            let (tip, now, a) = (self.arrow.at?, self.clock, &self.arrow);
            let alpha = a.alpha(now);
            let mut out = Vec::new();
            if a.ring(now) {
                out.push(Ink::Ring { x: TIP, y: TIP, radius: 14, color: PURPLE, alpha });
            }
            out.push(Ink::Round { rect: rect(TIP + 15, TIP + 13, 34, 16), radius: 5, color: PURPLE, alpha });
            if alpha >= 1.0 {
                out.push(Ink::Line { text: "PKM".into(), rect: rect(TIP + 15, TIP + 13, 34, 16), size: 11, bold: true, color: ON_ACCENT, keys: false, center: true });
            }
            out.push(Ink::Arrow { x: TIP, y: TIP, color: PURPLE, alpha });
            return Some((a.window(tip), out, a.scale));
        }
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
        if let Some(shape) = self.request() {
            return shape.buttons;
        }
        let mut x = 16;
        self.card["buttons"].as_array().into_iter().flatten().map(|b| {
            let label = b["label"].as_str().unwrap_or("OK").to_string();
            let r = rect(x, height - 40, 24 + text_width(&label), 28);
            x += r.width + 8;
            ButtonBox { id: b["id"].as_str().unwrap_or("").into(), label, primary: b["primary"].as_bool() == Some(true), rect: r }
        }).collect()
    }

    /// The screen a window is on: the card's own, else the agent's. Sizes and letters follow its scale.
    pub fn screen_of(&self, win: Win) -> Screen {
        if win == Win::Card { self.card_on.screen } else { self.screen }
    }

    /// For tests of the whole: where everything is now.
    pub fn whereabouts(&self) -> Value {
        let r = |r: Option<Rect>| r.map_or(Value::Null, |r| serde_json::json!([r.x, r.y, r.width, r.height]));
        serde_json::json!({ "card": r(self.card_at), "panel": r(self.panel_at.filter(|_| self.on())), "edge": r(Some(self.screen.bounds).filter(|_| self.on())),
            "pointer": self.arrow.at.map(|_| serde_json::json!([self.arrow.to.x, self.arrow.to.y])),
            "away": self.away().iter().map(|(s, text)| serde_json::json!({ "screen": s.number, "text": text, "at": r(Some(View::away_rect(s, text))) })).collect::<Vec<_>>() })
    }

    /// How to draw `win`, `width` × `height` px (the transparent windows have `ink`).
    pub fn paint(&self, win: Win, width: i32, height: i32, now: u64) -> Vec<Draw> {
        let screen = self.screen_of(win);
        let all = rect(0, 0, screen.units(width), screen.units(height));
        let (width, height) = (all.width, all.height);
        let mut out = Vec::new();
        match win {
            Win::Card if self.card["rows"].is_array() => {
                out.extend([Draw::Fill(all, DARK), Draw::Fill(rect(0, 0, 5, height), AMBER)]);
                if let Some(shape) = self.request() {
                    out.extend(shape.draws);
                    shape.buttons.iter().for_each(|b| put_button(&mut out, b));
                }
                self.put_copy(&mut out);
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
                if self.card["copy"].is_string() {
                    title_width -= 30;
                }
                put(&mut out, self.card["title"].as_str().unwrap_or(""), rect(16, 14, title_width, 44), LIGHT, true, Style::Wrap);
                for (i, line) in self.card["lines"].as_array().into_iter().flatten().take(20).enumerate() {
                    put(&mut out, &format!("• {}", line.as_str().unwrap_or("")), rect(16, 62 + 22 * i as i32, width - 32, 22), MUTED, false, Style::Line);
                }
                self.card_buttons(height).iter().for_each(|b| put_button(&mut out, b));
                self.put_copy(&mut out);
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
                Draw::Fill(r, _) if *r == all => *r = grow(scaled(*r, &screen)),
                Draw::Fill(r, _) | Draw::Ellipse(r, _) | Draw::Text { rect: r, .. } => *r = scaled(*r, &screen),
            }
        }
        out
    }

    /// `(card, button)` at a point (px) of a window: `status` for the panel's buttons.
    pub fn click(&self, win: Win, height: i32, at: Point) -> Option<(String, String)> {
        let screen = self.screen_of(win);
        let hit = |buttons: Vec<ButtonBox>| buttons.into_iter().find(|b| scaled(b.rect, &screen).contains(at)).map(|b| b.id);
        match win {
            Win::Bar => hit(self.bar_buttons()).map(|id| ("status".into(), id)),
            Win::Card if self.copy_button().is_some_and(|r| scaled(r, &screen).contains(at)) => Some((self.card["card"].as_str().unwrap_or("").into(), "copy".into())),
            Win::Card => hit(self.card_buttons(screen.units(height))).map(|id| (self.card["card"].as_str().unwrap_or("").into(), id)),
            _ => None,
        }
    }
}

/// One line of plain text.
fn plain(v: &Value) -> String {
    v.as_str().unwrap_or("").chars().map(|c| if c.is_control() { ' ' } else { c }).collect()
}

fn buttons_empty(card: &Value) -> bool {
    card["buttons"].as_array().is_none_or(|b| b.is_empty())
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

    fn do_card(steps: &[&str]) -> Value {
        let rows: Vec<Value> = steps.iter().map(|t| json!({ "style": "step", "text": t })).chain([json!({ "style": "note", "text": "PKM does not look while you do this." })]).collect();
        json!({ "card": "r1", "kind": "do", "caption": "Your turn · Microsoft Edge", "title": "Sign in yourself", "rows": rows,
            "buttons": [{ "id": "done", "label": "Done, continue", "primary": true }, { "id": "stop", "label": "Stop" }, { "id": "move", "label": "Move" }] })
    }

    #[test]
    fn a_request_shows_all_of_its_text_and_buttons_inside_the_card() {
        let long = "Type your password into the field “Password” of the page, press Enter, and wait until the page of the project is there";
        let wide = "在“密码”框中输入你的密码，按回车键，等到项目主页出现，然后再点击下面的按钮，不要关闭这个窗口";
        for scale in [1.0, 1.5, 2.0] {
            for steps in [vec!["Sign in"], vec![long, wide, long]] {
                let mut v = working(scale);
                v.apply(Cmd::Status("handoff".into(), "Your turn".into(), String::new(), Value::Null), screen(scale), 0);
                v.apply(Cmd::Card(do_card(&steps)), screen(scale), 0);
                let (at, p) = (v.card_at.unwrap(), v.panel_at.unwrap());
                assert!(at.y >= 0 && at.y + at.height <= 860 && (p.y + p.height <= at.y || at.y + at.height <= p.y || at.x >= p.x + p.width), "{at:?} {p:?}");
                assert_eq!(lines(&v, Win::Bar), ["Stop"], "nothing to pause, and one way to go on");
                let drawn = v.paint(Win::Card, at.width, at.height, 0);
                for d in &drawn {
                    if let Draw::Text { text, rect: r, .. } = d {
                        assert!(r.x >= 0 && r.y >= 0 && r.x + r.width <= at.width && r.y + r.height <= at.height, "{text} at {r:?} in {at:?}");
                    }
                }
                if scale == 1.0 {
                    let all = texts(&drawn).concat().replace(' ', "");
                    assert!(steps.iter().all(|s| all.contains(&s.replace(' ', ""))), "nothing is cut: {all}");
                }
                let done = drawn.iter().find_map(|d| match d { Draw::Text { text, rect, .. } if text == "Done, continue" => Some(rect.center()), _ => None }).unwrap();
                assert_eq!(v.click(Win::Card, at.height, done), Some(("r1".into(), "done".into())));
            }
        }
    }

    #[test]
    fn a_request_moves_to_the_other_corner_and_back() {
        let mut v = working(1.0);
        v.apply(Cmd::Card(do_card(&["Sign in"])), screen(1.0), 0);
        let right = v.card_at.unwrap();
        v.apply(Cmd::MoveCard, screen(1.0), 0);
        let left = v.card_at.unwrap();
        assert!(right.x > 800 && left.x < 100 && left.y == right.y && v.hits().contains(&left), "{left:?} {right:?}");
        v.apply(Cmd::MoveCard, screen(1.0), 0);
        assert_eq!(v.card_at, Some(right));
        v.apply(Cmd::HideCard("*".into()), screen(1.0), 0);
        assert!(v.apply(Cmd::MoveCard, screen(1.0), 0).is_empty());
    }

    #[test]
    fn many_answers_wrap_into_rows_and_each_can_be_clicked() {
        let choices = ["someone@example.com", "other@example.org", "另一个账号", "None of these"];
        let buttons: Vec<Value> = choices.iter().enumerate().map(|(i, c)| json!({ "id": format!("choice:{i}"), "label": c })).chain([json!({ "id": "stop", "label": "Stop" })]).collect();
        let mut v = working(1.0);
        v.apply(Cmd::Card(json!({ "card": "q", "kind": "answer", "title": "Which account?", "rows": [{ "style": "value", "text": "someone@example.com" }], "buttons": buttons })), screen(1.0), 0);
        let at = v.card_at.unwrap();
        let boxes = v.card_buttons(at.height);
        for (i, b) in boxes.iter().enumerate() {
            assert!(b.rect.x + b.rect.width <= 480 && b.rect.y + b.rect.height <= at.height, "{:?}", b.rect);
            assert_eq!(v.click(Win::Card, at.height, b.rect.center()).unwrap().1, if i < 4 { format!("choice:{i}") } else { "stop".into() });
            assert!(boxes[..i].iter().all(|o| o.rect.y != b.rect.y || o.rect.x + o.rect.width < b.rect.x));
        }
    }

    #[test]
    fn a_broken_request_is_still_a_card() {
        for card in [json!({ "card": "x", "rows": [] }), json!({ "card": "x", "rows": [5, { "text": 7 }, {}], "buttons": [{}, 3], "title": ["?"] }),
            json!({ "card": "x", "kind": "do", "rows": [{ "style": "step", "text": "x".repeat(5000) }], "buttons": "none" })] {
            let mut v = View::default();
            v.apply(Cmd::Card(card), screen(2.0), 0);
            let at = v.card_at.unwrap();
            assert!(at.height > 0 && at.y + at.height <= 860);
            v.paint(Win::Card, at.width, at.height, 0);
        }
    }

    #[test]
    fn lines_break_at_words_and_long_words_break_too() {
        assert_eq!(wrap("one two three", 80, 9), ["one two", "three"]);
        assert_eq!(wrap("one two three four five six", 80, 2), ["one two", "three fo…"]);
        assert_eq!(wrap("输入密码，按回车", 70, 9), ["输入密", "码，按回", "车"]);
        assert!(wrap(&"x".repeat(100), 90, 99).iter().all(|l| roomy(l) <= 90));
        assert!(wrap("", 90, 3).is_empty());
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

    fn scene(monitors: &[Monitor], agent: usize, pointer: Point) -> Scene {
        Scene::of(monitors, &monitors[agent].name, Some(pointer))
    }

    /// The permission card as PKM sends it, with everything on it.
    fn grant(goal: &str) -> Value {
        let note = |t: &str| json!({ "style": "note", "text": t });
        json!({ "card": "grant", "kind": "grant", "caption": "Desktop Control", "title": "Let PKM do this on your computer?", "copy": "Copy", "copied": "Copied", "rows": [
            { "style": "text", "text": "Asked by Linux (A6000-CG2), agent copilot" }, { "style": "task", "text": goal }, { "style": "text", "text": "Apps: any, except the ones you blocked" },
            { "style": "choice", "id": "screen", "text": "Screen:", "value": "auto", "items": [{ "id": "auto", "label": "where the app opens" }, { "id": "1", "label": "1 (left)" }, { "id": "2", "label": "2 (right)" }] },
            note("The model GPT-5 mini (Copilot) gets pictures of the screen. They are never stored."), note("It ends when the task is done, at the latest after 200,000 tokens."),
            { "style": "check", "id": "next", "text": "Also the next tasks of this Chat, until 07:00", "value": false }, note("Stop at any time: move the mouse, or press Esc twice.") ],
            "buttons": [{ "id": "allow", "label": "Allow", "primary": true }, { "id": "deny", "label": "Don't allow" }] })
    }

    fn inside(a: Rect, b: Rect) -> bool {
        b.intersect(a) == Some(a)
    }

    #[test]
    fn cards_come_where_the_user_looks_and_the_rest_is_on_the_agents_screen() {
        for (name, monitors) in screens::desks::all() {
            for agent in 0..monitors.len() {
                for eyes in 0..monitors.len() {
                    let at = scene(&monitors, agent, monitors[eyes].bounds.center());
                    let mut v = View::default();
                    v.apply(Cmd::Status("working".into(), "PKM is working".into(), "Tidy".into(), Value::Null), at.clone(), 0);
                    v.apply(Cmd::Panel(steps()), at.clone(), 0);
                    for card in [grant("Tidy the notes"), do_card(&["Sign in"]), json!({ "card": "c", "title": "Send in 5 s", "lines": ["Send the mail"], "deadline": 5000, "buttons": [{ "id": "stop", "label": "Stop" }] })] {
                        v.apply(Cmd::Card(card), at.clone(), 0);
                        let (card, panel) = (v.card_at.unwrap(), v.panel_at.unwrap());
                        assert!(inside(card, monitors[eyes].work), "{name}: {card:?} not on screen {}", eyes + 1);
                        assert!(inside(panel, monitors[agent].work) && card.intersect(panel).is_none(), "{name}: {panel:?} {card:?}");
                        // Letters and buttons follow the scale of the card's own screen.
                        assert_eq!(v.screen_of(Win::Card).scale, monitors[eyes].scale);
                        let button = v.card_buttons(v.card_on.screen.units(card.height)).into_iter().next_back().unwrap();
                        assert_eq!(v.click(Win::Card, card.height, scaled(button.rect, &v.card_on.screen).center()).map(|c| c.1), Some(button.id));
                    }
                    let away = v.away();
                    assert_eq!(away.len(), monitors.len() - 1, "{name}: one line on each other screen, none with one screen");
                    for (i, (spot, text)) in away.iter().enumerate() {
                        assert!(text.contains(&format!("screen {}", agent + 1)) && text.contains("Esc twice"), "{text}");
                        let (at, _, scale) = v.ink(Win::Away(i as u8)).unwrap();
                        assert!(inside(at, spot.screen.work) && scale == spot.screen.scale, "{name}: {at:?}");
                        assert!(v.card_at.unwrap().intersect(at).is_none(), "{name}: the card covers the emergency key");
                    }
                }
            }
        }
    }

    #[test]
    fn an_unknown_pointer_means_the_primary_screen() {
        let monitors = screens::desks::all().remove(2).1;
        assert_eq!(Scene::of(&monitors, "", None).eyes, 0);
        assert_eq!(Scene::of(&monitors, "", Some(Point { x: 9000, y: 9000 })).eyes, 0, "between the screens");
        let s = Scene::of(&monitors, "", Some(Point { x: -100, y: 100 }));
        assert_eq!((s.eyes, s.agent), (1, 1), "before a task has a screen, everything is where the user looks");
    }

    #[test]
    fn an_open_card_stays_until_its_screen_is_gone() {
        let monitors = screens::desks::all().remove(1).1;
        let mut v = View::default();
        v.apply(Cmd::Status("handoff".into(), "Your turn".into(), String::new(), Value::Null), scene(&monitors, 0, Point { x: 2000, y: 50 }), 0);
        v.apply(Cmd::Card(do_card(&["Sign in"])), scene(&monitors, 0, Point { x: 2000, y: 50 }), 0);
        let before = v.card_at;
        v.apply(Cmd::Screen, scene(&monitors, 0, Point { x: 10, y: 10 }), 0);
        assert_eq!(v.card_at, before, "moving the mouse to the other screen does not move it");
        v.apply(Cmd::Screen, scene(&monitors[..1], 0, Point { x: 10, y: 10 }), 0);
        assert!(inside(v.card_at.unwrap(), monitors[0].work) && v.away().is_empty());
        v.apply(Cmd::Screen, Scene::default(), 0);
        assert!(v.card_at.is_some(), "all screens off for a moment");
    }

    #[test]
    fn the_lines_on_other_screens_end_with_the_task() {
        let monitors = screens::desks::all().remove(5).1;
        let at = scene(&monitors, 2, Point { x: 5, y: 5 });
        let mut v = View::default();
        let labels = json!({ "away": "PKM 正在屏幕 {screen} 上操作 · 连按两次 Esc 停止", "awayPaused": "PKM 在屏幕 {screen} 上等你 · 连按两次 Esc 停止", "places": { "right": "右" } });
        let ops = v.apply(Cmd::Status("working".into(), String::new(), String::new(), labels), at.clone(), 0);
        assert!(ops.contains(&Op::Layer(Win::Away(0))) && ops.contains(&Op::Layer(Win::Away(1))) && ops.contains(&Op::Hide(Win::Away(2))));
        assert_eq!(v.away()[0].1, "PKM 正在屏幕 3 (右) 上操作 · 连按两次 Esc 停止");
        v.apply(Cmd::Status("paused".into(), String::new(), String::new(), Value::Null), at.clone(), 0);
        assert!(v.away()[0].1.contains("等你"));
        let line = View::away_rect(v.away()[0].0, &v.away()[0].1);
        assert_eq!(v.pointed(line.center()), [Op::Layer(Win::Away(0))], "more transparent under the user's pointer");
        assert!(v.hits().iter().all(|r| r.intersect(line).is_none()), "it takes no clicks");
        let ops = v.apply(Cmd::Status("off".into(), String::new(), String::new(), Value::Null), at, 0);
        assert!((0..5).all(|i| ops.contains(&Op::Hide(Win::Away(i)))));
    }

    #[test]
    fn everything_on_the_permission_card_can_be_read_before_the_click() {
        let long = "Open the invoice of November in Outlook, write the total into the sheet “2026-Q4.xlsx” in the folder Invoices, and reply to Anna. ".repeat(12);
        for (width, height, scale) in [(1920, 1080, 1.0), (1366, 768, 1.0), (1920, 1080, 1.5), (2880, 1800, 2.0), (1920, 1080, 2.0), (1280, 720, 1.5)] {
            for goal in ["Tidy the notes", long.as_str()] {
                let s = Screen { bounds: rect(0, 0, width, height), work: rect(0, 0, width, height - (48.0 * scale) as i32), scale };
                let mut v = View::default();
                v.apply(Cmd::Card(grant(goal)), s, 0);
                let at = v.card_at.unwrap();
                assert!(inside(at, s.work), "{width}×{height} at {scale}: {at:?}");
                let all = texts(&v.paint(Win::Card, at.width, at.height, 0)).join(" ");
                let has = |t: &str| t.split(' ').all(|word| all.contains(word));
                assert!(has("Asked by Linux (A6000-CG2), agent copilot") && has("Apps: any, except the ones you blocked") && has("GPT-5 mini") && has("200,000 tokens.") && has("press Esc twice.") && has("until 07:00"), "{width}×{height} at {scale}: {all}");
                // A long task is scrolled to its last word.
                if goal.len() > 100 {
                    assert!(!all.contains('…'), "{all}");
                    let mut seen = all;
                    for _ in 0..60 {
                        v.apply(Cmd::Pick("scroll:down".into()), s, 0);
                        seen += &texts(&v.paint(Win::Card, at.width, at.height, 0)).join(" ");
                    }
                    assert!(seen.matches("Anna.").count() > 5 && v.card_at == Some(at));
                    let end = v.scrolled;
                    v.apply(Cmd::Pick("scroll:down".into()), s, 0);
                    assert_eq!(v.scrolled, end, "not past the end");
                } else {
                    assert!(v.request().unwrap().buttons.iter().all(|b| !b.id.starts_with("scroll")));
                }
            }
        }
    }

    #[test]
    fn choices_are_clicked_on_the_card_and_told_with_the_answer() {
        let mut v = View::default();
        v.apply(Cmd::Card(grant("Tidy")), screen(1.5), 0);
        assert_eq!(v.options(), json!({ "screen": "auto", "next": false }));
        let press = |v: &mut View, id: &str| {
            let (at, b) = (v.card_at.unwrap(), v.request().unwrap().buttons.into_iter().find(|b| b.id == id).unwrap());
            let (_, hit) = v.click(Win::Card, at.height, scaled(b.rect, &v.card_on.screen).center()).unwrap();
            assert_eq!(hit, id);
            v.apply(Cmd::Pick(hit), screen(1.5), 0)
        };
        assert_eq!(press(&mut v, "option:screen:2"), [Op::Repaint(Win::Card)]);
        press(&mut v, "option:next");
        assert_eq!(v.options(), json!({ "screen": "2", "next": true }));
        press(&mut v, "option:next");
        for odd in ["option:screen:9", "option:grant", "option:", "option:screen", "x"] {
            assert!(v.apply(Cmd::Pick(odd.into()), screen(1.5), 0).is_empty(), "{odd}");
        }
        assert_eq!(v.options(), json!({ "screen": "2", "next": false }));
    }

    #[test]
    fn copy_gives_the_whole_text_of_a_card_and_says_what_it_does() {
        let mut v = View::default();
        let mut card = do_card(&["Go to the window", "Type your password"]);
        card["copy"] = json!("Copy");
        card["copied"] = json!("Copied");
        v.apply(Cmd::Card(card), screen(2.0), 0);
        let at = v.card_at.unwrap();
        let on = scaled(v.copy_button().unwrap(), &v.card_on.screen).center();
        assert_eq!(v.click(Win::Card, at.height, on), Some(("r1".into(), "copy".into())));
        assert_eq!(v.copy_text(), "Your turn · Microsoft Edge\r\nSign in yourself\r\n1. Go to the window\r\n2. Type your password\r\nPKM does not look while you do this.");
        let says = |v: &View, t: &str| texts(&v.paint(Win::Card, at.width, at.height, 0)).contains(&t);
        assert!(!says(&v, "Copy"));
        assert_eq!(v.apply(Cmd::Hover(Some(on)), screen(2.0), 0), [Op::Repaint(Win::Card)]);
        assert!(says(&v, "Copy") && v.apply(Cmd::Hover(Some(on)), screen(2.0), 0).is_empty());
        v.apply(Cmd::Copied, screen(2.0), 0);
        assert!(says(&v, "Copied"));
        v.apply(Cmd::Hover(None), screen(2.0), 0);
        assert!(!says(&v, "Copied"));
        v.apply(Cmd::Card(json!({ "card": "x", "title": "No words for it" })), screen(2.0), 0);
        assert!(v.copy_button().is_none());
    }

    #[test]
    fn pkms_pointer_glides_to_the_target_rests_and_fades() {
        let monitors = screens::desks::all().remove(2).1;
        let (a, b) = (Point { x: 200, y: 200 }, Point { x: -1500, y: 700 });
        let at = || scene(&monitors, 0, a);
        let mut v = View::default();
        assert_eq!(v.point(a, true, at(), 0), (Vec::new(), 0), "no task, no pointer");
        v.apply(Cmd::Status("working".into(), String::new(), String::new(), Value::Null), at(), 0);
        assert_eq!(v.point(a, true, at(), 1000).1, 0, "it appears at its first target");
        let (ops, ms) = v.point(b, true, at(), 2000);
        assert!((200..=300).contains(&ms) && ops.contains(&Op::Timer(Win::Pointer, 15)));
        let mut last = v.arrow.at.unwrap();
        for now in (2015..2000 + ms).step_by(15) {
            v.timer(Win::Pointer, now);
            let p = v.arrow.at.unwrap();
            assert!(p.x <= last.x && p.x >= b.x, "straight on: {last:?} {p:?}");
            last = p;
        }
        v.timer(Win::Pointer, 2000 + ms);
        assert_eq!(v.arrow.at, Some(b), "exactly at the target when the real pointer may arrive");
        // Its window follows the scale of the screen it goes to, the tip stays on the point.
        let (r, ink, scale) = v.ink(Win::Pointer).unwrap();
        assert_eq!((scale, r.x + (20.0 * scale) as i32, r.y + (20.0 * scale) as i32), (1.5, b.x, b.y));
        assert!(ink.iter().any(|i| matches!(i, Ink::Arrow { x: 20, y: 20, .. })) && !ink.iter().any(|i| matches!(i, Ink::Ring { .. })));
        v.apply(Cmd::Press, at(), 2400);
        let ring = |v: &View| v.ink(Win::Pointer).unwrap().1.iter().any(|i| matches!(i, Ink::Ring { .. }));
        assert!(ring(&v));
        assert!(v.timer(Win::Pointer, 2800).contains(&Op::Layer(Win::Pointer)) && !ring(&v));
        assert!(v.timer(Win::Pointer, 5000).is_empty(), "it rests");
        v.timer(Win::Pointer, 2400 + REST_MS + FADE_MS / 2);
        assert!(v.ink(Win::Pointer).unwrap().1.iter().any(|i| matches!(i, Ink::Arrow { alpha, .. } if *alpha < 0.9)));
        assert!(v.timer(Win::Pointer, 2400 + REST_MS + FADE_MS).contains(&Op::Hide(Win::Pointer)) && v.ink(Win::Pointer).is_none());
        // Animations off: it is there at once, and gone at once.
        v.point(a, false, at(), 20_000);
        assert_eq!(v.point(b, false, at(), 20_100).1, 0);
        assert!(v.arrow.now(20_100) == b && v.timer(Win::Pointer, 20_100 + REST_MS).contains(&Op::Hide(Win::Pointer)));
        v.point(a, true, at(), 30_000);
        assert!(v.apply(Cmd::NoPointer, at(), 30_010).contains(&Op::Hide(Win::Pointer)), "the user does a step");
        assert!(v.hits().iter().all(|r| r.width > 0) && v.whereabouts()["pointer"].is_null());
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
