//! What the overlay shows, as plain data: commands and timers go in, window operations and drawing steps come out. The
//! Windows backend carries them out after it let go of this state. Win32 calls such as `SetWindowPos` and `BeginPaint`
//! send messages to our own window procedure before they return, so nothing here may hold a handle or call Windows.

use super::icons;
use super::ink::{self, Icon, Ink};
use super::mark::{self, Act, FADE_MS, REST_MS};
use super::panel::{self, near, overlap, Content, Dock, Kind, Look, Mark, Place, Under, Screen, BUTTONS, GAP, GRIP, HANDLE, HEAD, NEAR, ROW, VEILS};
use super::screens::{self, Monitor};
use super::{Point, Rect};
use serde_json::Value;
use std::collections::HashMap;

/// Windows' colour order: 0x00BBGGRR.
pub type Color = u32;
pub const PURPLE: Color = 0x00FF_8CB4; // #b48cff
pub const AMBER: Color = 0x0041_B3E0; // #e0b341
pub const PINK: Color = 0x00B6_7AFF; // #ff7ab6
pub const DARK: Color = 0x0026_1A1D; // #1d1a26
const LIGHT: Color = 0x00EE_EEEE;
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
const GREEN_TEXT: Color = 0x008B_DD6F; // #6fdd8b
const RED_TEXT: Color = 0x00A5_A5FF; // #ffa5a5
/// How much of the screen the open list hides: it is read, so more than the line.
const LIST: f32 = 0.88;
/// The list's buttons: height and the space between them.
const BUTTON: i32 = 32;
const APART: i32 = 6;
/// Longer texts are cut: nothing on the overlay has room for more, except a task, which can be scrolled.
const MAX_TEXT: usize = 600;
const MAX_TASK: usize = 4000;
/// More lines than any text has: nothing is cut.
const ALL: usize = 10_000;
/// The user's pointer rests on what the floating list says for so long, and it goes aside; it comes back so long after.
const ASIDE_MS: u32 = 500;
const HOME_MS: u32 = 1500;

/// All screens, the agent's one, and the one the user looks at (where their pointer is, else the primary one).
#[derive(Debug, Clone, Default)]
pub struct Scene {
    pub spots: Vec<Spot>,
    pub agent: usize,
    pub eyes: usize,
    pub primary: usize,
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
            primary: index(screens::primary(monitors)).unwrap_or(0),
        }
    }
}

impl From<Screen> for Scene {
    fn from(screen: Screen) -> Scene {
        Scene { spots: vec![Spot { name: "one".into(), number: 1, place: "", screen }], agent: 0, eyes: 0, primary: 0 }
    }
}

/// The overlay's windows. The frames (screen edge, target, annotation) are four thin windows each.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Win {
    Edge(u8),
    Target(u8),
    Note(u8),
    /// PKM's own pointer.
    Pointer,
    /// What it did last, at that place (mark.rs).
    Mark,
    /// The task list: every part of it is a control (its head to drag it, the list to scroll, the buttons).
    Panel,
    /// The task list while it would be in the agent's way: only the stop key. Of the floating list what it says. It lets
    /// clicks through.
    Strip,
    Card,
    Label,
    /// The line on a screen without the task list.
    Away(u8),
    /// The field for his words, at the foot of the task list: a window of its own, as it takes the keys (win/say.rs).
    Say,
}

/// More screens than that get no line of their own.
const AWAY: usize = 5;

impl Win {
    pub const COUNT: usize = 19 + AWAY;

    pub fn index(self) -> usize {
        match self {
            Win::Edge(i) => i as usize,
            Win::Target(i) => 4 + i as usize,
            Win::Note(i) => 8 + i as usize,
            Win::Pointer => 12,
            Win::Panel => 13,
            Win::Strip => 14,
            Win::Card => 15,
            Win::Label => 16,
            Win::Mark => 17,
            Win::Away(i) => 18 + i as usize,
            Win::Say => 18 + AWAY,
        }
    }

    pub fn at(index: usize) -> Option<Win> {
        Some(match index {
            0..=3 => Win::Edge(index as u8),
            4..=7 => Win::Target(index as u8 - 4),
            8..=11 => Win::Note(index as u8 - 8),
            12 => Win::Pointer,
            13 => Win::Panel,
            14 => Win::Strip,
            15 => Win::Card,
            16 => Win::Label,
            17 => Win::Mark,
            _ if index == 18 + AWAY => Win::Say,
            18.. if index < Win::COUNT => Win::Away(index as u8 - 18),
            _ => return None,
        })
    }
}

#[derive(Debug, Clone)]
pub enum Cmd {
    /// State, what it says, the task, the labels.
    Status(String, String, String, Value),
    Panel(Value),
    /// The page the agent works in, for the list; none: it is in sight anyway.
    Picture(Option<std::sync::Arc<ink::Picture>>),
    /// Where the user had the task list with other screen layouts: `{<layout>: {at, size, screen, expanded}}`.
    Places(Value),
    /// A notification of Windows is here and takes the clicks.
    Under(Option<Rect>),
    /// He writes in the field at its foot, or no more.
    Writes(bool),
    /// The user shows all of the task list, or one line.
    Fold,
    /// The user wants to read all of the task, or no more.
    Goal,
    /// The user scrolls the task list or the card under the mouse: so many lines, down is positive.
    Wheel(Win, i32),
    /// The user took hold of the task list or the card at this place of the desktop, moves it, lets go of it.
    Grab(Win, Point),
    DragTo(Point),
    Drop(Point),
    /// Something took the mouse away in the middle: it stays where it was.
    LetGo,
    /// The user wants to see more or less through the floating list.
    Veil,
    /// The agent acted: the task list need not be out of its way any more.
    /// PKM opens a program now: its window may come up on another screen before PKM brings it here.
    Opening(bool),
    /// PKM works in Real Browser now, or on the screen again.
    Quiet(bool),
    /// Where the page of a job is on the screen; none: not to be seen.
    Page(Option<Rect>),
    Back,
    /// The screens changed (size, scale, taskbar, plugged in or out), or the agent works on another one now.
    Screen,
    /// The user clicked a choice on the card (`option:…`) or an arrow to scroll (`scroll:…`).
    Pick(String),
    /// The mouse is over the card at this place (px), or left it.
    Hover(Option<Point>),
    /// The card's text is in the clipboard now.
    Copied,
    Card(Value),
    HideCard(String),
    /// The card's countdown ends then; none: it stands still.
    Deadline(String, Option<u64>),
    /// The agent's pointer is gone.
    NoPointer,
    /// What the agent does now, for so many ms: at its pointer, or in the field it types in.
    Act(Act, u64),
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
}

/// One drawing step inside a window (client coordinates). A text is never empty.
#[derive(Debug, Clone, PartialEq)]
pub enum Draw {
    Fill(Rect, Color),
    Ellipse(Rect, Color),
    /// The icon of a program (icons.rs), on the card's own colour.
    Logo(Rect, std::sync::Arc<super::frame::Bgra>),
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
    picture: Option<std::sync::Arc<ink::Picture>>,
    page: Option<Rect>,
    /// It opened by itself, because something waits for the user.
    unfolded: bool,
    place: Place,
    /// The places with other screen layouts, by `layout`.
    places: HashMap<String, Place>,
    pointer: Option<Point>,
    panel_at: Option<Rect>,
    /// The user wants to read all of the task.
    whole: bool,
    /// The first row of the list that is shown; none: the current step is in view.
    row: Option<i32>,
    held: Option<Held>,
    card: Value,
    /// The card's screen: where the user looked when it came. It stays there, unless the user moves it.
    card_on: Spot,
    /// The user put it there.
    card_moved: bool,
    /// The first line shown of a task that is too long for the card, or of the whole card on a very low screen.
    scrolled: usize,
    /// The mouse is on *Copy*: what it does is said beside it.
    hover: bool,
    copied: bool,
    arrow: Arrow,
    mark: Option<mark::Mark>,
    /// Windows' animations are on.
    pub motion: bool,
    opening: bool,
    quiet: bool,
    /// PKM works in the page where the list would be: it is in the other corner, and stays there.
    dodge: Option<Dock>,
    label: String,
    note_until: u64,
    /// The time of the last command or timer: pictures are made right after it.
    clock: u64,
    card_at: Option<Rect>,
    under: Option<Rect>,
    writes: bool,
    say_at: Option<Rect>,
}

/// What the user drags now, and where in it they hold it.
#[derive(Debug, Clone, Copy)]
struct Held {
    win: Win,
    by: Point,
    at: Point,
    /// It is made larger or smaller, not moved: how it was.
    size: Option<Rect>,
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
    fn alpha(&self, now: u64) -> f32 {
        let since = now.saturating_sub(self.acted);
        if since < REST_MS { 1.0 } else if self.motion { 1.0 - ((since - REST_MS) as f32 / FADE_MS as f32).min(1.0) } else { 0.0 }
    }
    fn window(&self, tip: Point) -> Rect {
        let px = |units: i32| (units as f64 * self.scale).round() as i32;
        Rect { x: tip.x - px(mark::TIP), y: tip.y - px(mark::TIP), width: px(mark::WINDOW.0), height: px(mark::WINDOW.1) }
    }
}

/// What a card with rows looks like: its picture and buttons, and its size, all in units.
struct Shape {
    draws: Vec<Draw>,
    buttons: Vec<ButtonBox>,
    width: i32,
    height: i32,
    /// How far it can be scrolled (`View::scrolled`).
    most: usize,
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

/// Broken between its parts (`a · b · c`) where they fit, else as any text.
fn parted(text: &str, width: i32, most: usize) -> Vec<String> {
    let mut lines: Vec<String> = Vec::new();
    for part in text.split(" · ") {
        match lines.last_mut() {
            Some(l) if roomy(&format!("{l} · {part}")) <= width => *l = format!("{l} · {part}"),
            _ => lines.push(part.to_string()),
        }
    }
    if lines.len() > most || lines.iter().any(|l| roomy(l) > width) { wrap(text, width, most) } else { lines.into_iter().filter(|l| !l.is_empty()).collect() }
}

/// `text` in lines of `width` units, at most `most`; the last one ends with "…" when something is left out. Breaks at
/// spaces and between wide characters, and inside a word only when it is longer than a line.
fn wrap(text: &str, width: i32, most: usize) -> Vec<String> {
    // Words with their width; adding a character only adds its own.
    let mut words: Vec<(String, i32)> = Vec::new();
    let wide = |c: char| c as u32 >= 0x2E80;
    for c in text.chars().take(MAX_TASK) {
        let own = roomy(c.encode_utf8(&mut [0; 4]));
        let joins = words.last().is_some_and(|(w, used)| {
            let last = w.chars().next_back().unwrap_or(' ');
            let separated = matches!(last, '\\' | '/') && !matches!(c, '\\' | '/' | ' ') && w.chars().nth(3).is_some();
            // A closing mark stays with what is before it. Long paths and addresses break after a separator.
            c == ' ' || matches!(c, '，' | '。' | '、' | '”' | '）' | '：' | '；' | '？' | '！') || !separated && last != ' ' && !wide(c) && !wide(last) && used + 16 <= width
        });
        match words.last_mut() {
            Some((w, used)) if joins => { w.push(c); *used += own; }
            _ => words.push((c.into(), own)),
        }
    }
    let mut lines: Vec<(String, i32)> = Vec::new();
    for (word, used) in words {
        let bare = used - roomy(&word[word.trim_end().len()..]);
        match lines.last_mut() {
            Some((line, taken)) if *taken + bare <= width => { line.push_str(&word); *taken += used; }
            _ => lines.push((word, used)),
        }
    }
    let cut = lines.len() > most;
    let mut lines: Vec<String> = lines.into_iter().take(most.max(1)).map(|(l, _)| l).collect();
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

/// How much of `room` each column gets: what it wants, as long as that is no more than its share of what is left.
fn shares(want: Vec<i32>, room: i32) -> Vec<i32> {
    let mut order: Vec<usize> = (0..want.len()).collect();
    order.sort_by_key(|i| want[*i]);
    let (mut out, mut left) = (want.clone(), room);
    for (n, i) in order.into_iter().enumerate() {
        out[i] = want[i].min(left / (want.len() - n) as i32);
        left -= out[i];
    }
    out
}

/// A text in as many lines as it needs, from `x` to the card's edge.
fn lines_at(out: &mut Vec<Draw>, y: &mut i32, text: &str, x: i32, full: i32, color: Color, bold: bool) {
    for line in wrap(text, full - 18 - x, ALL) {
        put(out, &line, rect(x, *y, full - 10 - x, 22), color, bold, Style::Line);
        *y += 22;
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

    /// Take over where the screens are now; an open card stays where it is while its screen exists, and the task list goes
    /// where the user had it with these screens.
    fn look(&mut self, scene: Scene) {
        if scene.spots.is_empty() {
            return;
        }
        self.screen = scene.spots[scene.agent].screen;
        if let Some(spot) = scene.spots.iter().find(|s| s.name == self.card_on.name).or(scene.spots.get(scene.eyes)) {
            if spot.screen != self.card_on.screen {
                self.card_moved = false;
            }
            self.card_on = spot.clone();
        }
        let (before, now) = (layout(&self.scene), layout(&scene));
        self.scene = scene;
        if before != now {
            let fresh = before.is_empty();
            if !fresh {
                self.places.insert(before, self.place.clone());
            }
            self.place = self.places.get(&now).cloned().unwrap_or_else(|| Place { squeezed: false, aside: None, ..self.place.clone() });
            if self.scene.spots.len() == 1 && self.held.is_some_and(|h| h.win == Win::Panel) {
                self.held = None;
            }
        }
    }

    /// PKM uses the mouse on the only screen: the task list floats. In a page of its own nothing of the screen is needed.
    fn floats(&self) -> bool {
        self.scene.spots.len() == 1 && !self.quiet
    }

    /// Whether it shows everything: unless the user folded it and nothing waits for them.
    fn open(&self) -> bool {
        self.unfolded || self.place.expanded.unwrap_or(true)
    }

    /// Where the list goes by itself: which screen, and which side of it.
    fn by_itself(&self) -> (usize, Dock) {
        let (spots, agent, primary) = (&self.scene.spots, self.scene.agent, self.scene.primary);
        let other = |than: usize| if primary != than { primary } else { usize::from(than == 0) };
        let Some((i, page)) = self.page.filter(|_| self.quiet).and_then(|p| Some((spots.iter().position(|s| s.screen.bounds.contains(p.center()))?, p))) else {
            return (if spots.len() < 2 { 0 } else { other(agent) }, Dock::Right);
        };
        // Beside the page, where the user looks anyway; else on the other screen; else over a lower corner of it.
        let (screen, w) = (spots[i].screen, spots[i].screen.work);
        let need = screen.px(self.place.width(&screen, Look::List) + 2 * GAP);
        if w.x + w.width - (page.x + page.width) >= need { (i, Dock::Right) } else if page.x - w.x >= need { (i, Dock::Left) }
            else if spots.len() > 1 { (other(i), Dock::Right) } else { (i, Dock::Right) }
    }

    /// The screen the task list is on: where the user put it, else another one than the agent's, the primary one first.
    fn list_on(&self) -> &Spot {
        static NONE: std::sync::OnceLock<Spot> = std::sync::OnceLock::new();
        self.scene.spots.iter().find(|s| self.place.screen.as_ref() == Some(&s.name))
            .or_else(|| self.scene.spots.get(self.by_itself().0))
            .unwrap_or_else(|| NONE.get_or_init(Spot::default))
    }

    /// Where the user has the task list with the screens there are now, for PKM to keep.
    pub fn place_value(&self) -> Value {
        serde_json::json!({ "layout": layout(&self.scene), "place": self.place.value() })
    }

    /// The lines on the screens without the task list, one each: only the emergency key and where PKM works.
    fn away(&self) -> Vec<(&Spot, String)> {
        // While it only asks whether it may, nothing works anywhere.
        if !self.on() || self.quiet || self.state == "grant" {
            return Vec::new();
        }
        let (key, fallback) = if self.waits() { ("awayPaused", "PKM waits on screen {screen} · Press Esc twice to stop") }
            else if self.opening { ("awayOpening", "PKM opens a window and brings it to screen {screen} · Press Esc twice to stop") } else { ("away", "PKM is working on screen {screen} · Press Esc twice to stop") };
        let (here, list) = (&self.scene.spots[self.scene.agent], self.list_on());
        let side = self.labels["places"][here.place].as_str().map(|p| format!(" ({p})")).unwrap_or_default();
        let text = self.label(key, fallback).replace("{screen}", &format!("{}{side}", here.number));
        let at_work = if self.waits() { self.label("awayHerePaused", "PKM waits · Press Esc twice to stop") } else { self.label("awayHere", "PKM is working here · Press Esc twice to stop") };
        self.scene.spots.iter().filter(|s| s.name != list.name).take(AWAY).map(|s| (s, if s.name == here.name { at_work.clone() } else { text.clone() })).collect()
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
        let ops = self.applied(cmd, scene, now);
        self.with_say(ops)
    }
    /// The field goes wherever the list goes.
    fn with_say(&mut self, mut ops: Vec<Op>) -> Vec<Op> {
        let at = self.say_rect();
        if at != self.say_at {
            self.say_at = at;
            ops.push(place(Win::Say, at));
        }
        ops
    }
    fn say_rect(&self) -> Option<Rect> {
        let r = self.panel_at.filter(|_| self.on() && self.place.say > 0 && self.list_look() != Look::Strip)?;
        let s = self.list_on().screen;
        Some(Rect { x: r.x + s.px(10), y: r.y + r.height - s.px(self.place.say), width: r.width - s.px(20), height: s.px(self.place.say - 8) })
    }
    /// What stands in the field and on its buttons, whether he writes there, and how large it is drawn.
    pub fn say(&self) -> (Value, bool, f64) { (self.panel.as_ref().map_or(Value::Null, |p| p.say.clone()), self.writes, self.list_on().screen.scale) }
    fn applied(&mut self, cmd: Cmd, scene: impl Into<Scene>, now: u64) -> Vec<Op> {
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
                let asks = |s: &str| matches!(s, "confirm" | "handoff");
                // A question of the task may have come just before: it stays open for that one.
                let asked = self.panel.as_ref().and_then(|c| c.trail.as_ref()).is_some_and(|t| !t.asks.is_empty());
                if asks(&state) != asks(&self.state) {
                    self.unfolded = (asks(&state) || asked) && self.place.expanded == Some(false);
                }
                (self.text, self.title, self.state) = (text, title, state);
                if self.on() {
                    let color = if self.waits() { AMBER } else { PURPLE };
                    ops.extend((0..4).map(|i| Op::Color(Win::Edge(i), color)));
                    ops.extend(frame(Win::Edge, Some(screen.bounds).filter(|_| !self.quiet), px(4)));
                    ops.extend(self.arrange());
                } else {
                    // The next task finds the list where the user had it.
                    (self.panel, self.panel_at, self.row, self.held, self.place.squeezed, self.place.aside, self.whole, self.writes) = (None, None, None, None, false, None, false, false);
                    ops.extend(frame(Win::Edge, None, 4));
                    ops.extend([Op::StopTimer(Win::Strip), Op::Hide(Win::Strip), Op::Hide(Win::Panel)]);
                    ops.extend(self.no_pointer());
                    ops.extend(self.no_mark());
                }
                ops.extend(self.away_ops());
            }
            Cmd::Picture(picture) => {
                if self.picture != picture {
                    self.picture = picture;
                    ops.extend(self.arrange());
                }
            }
            Cmd::Panel(content) => {
                let content = Content::read(&content);
                let asks = |c: Option<&Content>| c.and_then(|c| c.trail.as_ref()).is_some_and(|t| !t.asks.is_empty());
                let (was, now) = (asks(self.panel.as_ref()), asks(Some(&content)));
                // A question opens it, and it folds again when it is answered.
                if was != now {
                    self.unfolded = now && self.place.expanded == Some(false);
                }
                self.place.wide = content.trail.is_some();
                self.panel = Some(content);
                ops.extend(self.arrange());
            }
            Cmd::Places(kept) => {
                self.places = kept.as_object().into_iter().flatten().filter_map(|(k, v)| Some((k.clone(), Place::read(v)?))).collect();
                if let Some(place) = self.places.get(&layout(&self.scene)) {
                    self.place = place.clone();
                }
                ops.extend(self.arrange());
            }
            Cmd::Fold => {
                (self.place.expanded, self.row, self.unfolded) = (Some(!self.open()), None, false);
                ops.extend(self.arrange());
            }
            Cmd::Under(at) => {
                self.under = at;
                ops.extend(self.arrange());
            }
            Cmd::Writes(on) => {
                self.writes = on;
                ops.extend(self.arrange());
            }
            Cmd::Veil => {
                self.place.veil = (self.place.veil + 1) % VEILS.len();
                ops.extend(self.arrange());
            }
            Cmd::Opening(on) => {
                if std::mem::replace(&mut self.opening, on) != on {
                    ops.extend(self.away_ops());
                }
            }
            Cmd::Quiet(on) => {
                if std::mem::replace(&mut self.quiet, on) != on && self.on() {
                    ops.extend(frame(Win::Edge, Some(screen.bounds).filter(|_| !on), px(4)));
                    ops.extend([Op::Hide(Win::Strip), Op::Hide(Win::Panel)]);
                    ops.extend(self.arrange());
                    ops.extend(self.away_ops());
                }
            }
            Cmd::Page(at) => {
                if std::mem::replace(&mut self.page, at) != at && self.held.is_none() {
                    ops.extend(self.arrange());
                    ops.extend(self.away_ops());
                }
            }
            Cmd::Back => {
                if std::mem::take(&mut self.place.squeezed) {
                    ops.extend(self.arrange());
                }
            }
            Cmd::Wheel(Win::Card, by) => {
                if self.scroll(by) {
                    ops.push(Op::Repaint(Win::Card));
                }
            }
            Cmd::Goal => {
                self.whole = !self.whole;
                ops.extend(self.arrange());
                ops.push(Op::Layer(Win::Panel));
            }
            Cmd::Wheel(_, by) => {
                if matches!(self.list_look(), Look::List | Look::Float) && self.open() {
                    let (all, shown) = (self.body().len() as i32, self.step_rows());
                    self.row = Some((self.first_row() + by).clamp(0, (all - shown).max(0)));
                    ops.push(Op::Layer(if self.floats() { Win::Strip } else { Win::Panel }));
                }
            }
            Cmd::Grab(win, at) => {
                if let Some(r) = match win { Win::Card => self.card_at, Win::Panel => self.panel_at, _ => None } {
                    let grip = self.list_on().screen.px(GRIP);
                    let size = win == Win::Panel && self.list_look() == Look::List && at.x >= r.x + r.width - grip && at.y >= r.y + r.height - grip;
                    self.held = Some(Held { win, by: Point { x: at.x - r.x, y: at.y - r.y }, at, size: size.then_some(r) });
                }
            }
            Cmd::DragTo(at) => {
                let floats = self.floats();
                if let Some(r) = self.held.and_then(|h| h.size) {
                    let (screen, name) = (self.list_on().screen, self.list_on().name.clone());
                    self.place.screen = Some(name);
                    self.place.resize(&screen, r, at);
                    ops.extend(self.arrange());
                } else if let Some(held) = &mut self.held {
                    held.at = at;
                    match (held.win, held.by, self.card_at) {
                        (Win::Card, by, Some(r)) => {
                            let r = Rect { x: at.x - by.x, y: at.y - by.y, ..r };
                            self.card_at = Some(r);
                            ops.push(Op::Move(Win::Card, Point { x: r.x, y: r.y }));
                        }
                        // It goes along with the mouse, its two parts together.
                        (Win::Panel, by, _) if floats => {
                            let (x, y) = (at.x - by.x, at.y - by.y);
                            if let Some(r) = &mut self.panel_at { (r.x, r.y) = (x, y); }
                            if let Some(says) = self.float_says() { ops.extend([Op::Move(Win::Panel, Point { x, y }), Op::Move(Win::Strip, Point { x, y: says.y })]); }
                        }
                        (Win::Panel, by, _) => {
                            if let Some(r) = &mut self.panel_at {
                                (r.x, r.y) = (at.x - by.x, at.y - by.y);
                                ops.push(Op::Move(Win::Panel, Point { x: r.x, y: r.y }));
                            }
                        }
                        _ => {}
                    }
                }
            }
            Cmd::Drop(at) => {
                if let Some(held) = self.held.take() {
                    // Let go outside of every screen: the nearest one.
                    let spot = self.spot_near(at);
                    if held.win == Win::Card {
                        let same = spot.name == self.card_on.name;
                        (self.card_on, self.card_moved) = (spot.clone(), true);
                        if let Some(shape) = self.request() {
                            let on = spot.screen;
                            let r = Rect { x: at.x - held.by.x, y: at.y - held.by.y, width: on.px(shape.width), height: on.px(shape.height) };
                            self.card_at = Some(panel::keep_inside(r, on.work));
                        }
                        ops.push(place(Win::Card, self.card_at));
                        if !same {
                            ops.push(Op::Repaint(Win::Card));
                        }
                    } else if held.size.is_some() {
                        // As large as it was made.
                    } else if self.floats() {
                        let screen = self.list_on().screen;
                        if let Some(r) = self.panel_at { self.place.put_float(&screen, Rect { x: at.x - held.by.x, y: at.y - held.by.y, ..r }); }
                    } else {
                        let (look, rows) = if self.open() { (Look::List, self.all_rows() as usize) } else { (Look::Line, self.now_lines(Look::Line).len()) };
                        self.place.screen = Some(spot.name.clone());
                        // On another screen it may have another size.
                        let r = self.place.rect(&spot.screen, look, rows as i32);
                        self.place.put(&spot.screen, r, Point { x: at.x - held.by.x, y: at.y - held.by.y });
                    }
                    ops.extend(self.arrange());
                    ops.extend(self.away_ops());
                }
            }
            Cmd::LetGo => {
                if self.held.take().is_some() {
                    ops.extend(self.arrange());
                    if self.card_at.is_some() {
                        self.card_moved = false;
                        ops.push(self.place_card());
                    }
                }
            }
            Cmd::Screen => {
                if self.on() {
                    ops.extend(frame(Win::Edge, Some(screen.bounds).filter(|_| !self.quiet), px(4)));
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
                // What is about to be sent belongs to the list, and must not cover the page it was read from.
                if card["with"] == "list" && self.on() {
                    self.card_on = self.list_on().clone();
                }
                (self.card, self.card_moved, self.scrolled, self.hover, self.copied) = (card, false, 0, false, false);
                ops.extend([self.place_card(), Op::Repaint(Win::Card), timer]);
                ops.extend(self.arrange());
            }
            Cmd::Deadline(id, at) => {
                if self.card["card"].as_str() == Some(id.as_str()) {
                    self.card["deadline"] = at.map_or(Value::Null, Value::from);
                    ops.extend([Op::Repaint(Win::Card), if at.is_some() { Op::Timer(Win::Card, 100) } else { Op::StopTimer(Win::Card) }]);
                }
            }
            Cmd::HideCard(id) => {
                if id == "*" || self.card["card"].as_str() == Some(id.as_str()) {
                    self.card = Value::Null;
                    (self.card_at, self.place.aside) = (None, None);
                    self.held = self.held.filter(|h| h.win != Win::Card);
                    ops.extend([Op::StopTimer(Win::Card), Op::Hide(Win::Card)]);
                    ops.extend(self.arrange());
                }
            }
            Cmd::NoPointer => {
                ops.extend(self.no_pointer());
                ops.extend(self.no_mark());
            }
            Cmd::Act(act, ms) => {
                if self.on() {
                    self.arrow.acted = now + ms;
                    let field = if let Act::Type { field, .. } = &act { *field } else { None };
                    let low = self.screen.work;
                    let aim = if let Act::Aim(r) = &act { Some(r.center()) } else { None };
                    let at = aim.or(field.map(|f| Point { x: f.x, y: f.y + f.height })).or(self.arrow.at.map(|_| self.arrow.to))
                        .unwrap_or(Point { x: low.x + low.width / 2, y: low.y + low.height - px(80) });
                    self.mark = Some(mark::Mark { act, at, since: now, until: now + ms, motion: self.motion });
                    ops.extend([Op::Layer(Win::Mark), Op::Timer(Win::Mark, if self.motion { 20 } else { 100 })]);
                }
            }
            Cmd::Drag(p) => {
                if self.arrow.at.is_some() {
                    self.arrow = Arrow { at: Some(p), from: p, to: p, ms: 0, acted: now, ..std::mem::take(&mut self.arrow) };
                    if let Some(m) = &mut self.mark { m.until = m.until.max(now); }
                    let r = self.arrow.window(p);
                    ops.push(Op::Move(Win::Pointer, Point { x: r.x, y: r.y }));
                }
            }
            Cmd::Target(r) => {
                ops.extend(frame(Win::Target, r.map(|r| rect(r.x - 3, r.y - 3, r.width + 6, r.height + 6)), 3));
                // The pointer stays above its frame.
                ops.extend(self.arrow.at.filter(|_| r.is_some()).map(|_| Op::Layer(Win::Pointer)));
            }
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

    fn no_mark(&mut self) -> Vec<Op> {
        if self.mark.take().is_some() { vec![Op::StopTimer(Win::Mark), Op::Hide(Win::Mark)] } else { Vec::new() }
    }

    /// The agent is about to act at `p`: PKM's pointer goes there. Returns the ms it takes, `most` at most. `motion`: Windows' animations are on.
    pub fn point(&mut self, p: Point, most: Option<u64>, motion: bool, scene: impl Into<Scene>, now: u64) -> (Vec<Op>, u64) {
        self.look(scene.into());
        self.clock = now;
        if !self.on() {
            return (Vec::new(), 0);
        }
        let from = self.arrow.at.filter(|_| self.arrow.alpha(now) > 0.0).map_or(p, |_| self.arrow.now(now));
        let distance = f64::from(p.x - from.x).hypot(f64::from(p.y - from.y));
        let ms = if motion && distance >= 2.0 { mark::glide(distance / self.screen_at(p).scale.max(0.5), most) } else { 0 };
        self.motion = motion;
        self.arrow = Arrow { at: Some(from), from, to: p, started: now, ms, motion, acted: now + ms, scale: self.screen_at(p).scale };
        (vec![Op::Layer(Win::Pointer), Op::Timer(Win::Pointer, if ms > 0 { 15 } else { 100 })], ms)
    }

    fn screen_at(&self, p: Point) -> Screen {
        self.scene.spots.iter().find(|s| s.screen.bounds.contains(p)).map_or(self.screen, |s| s.screen)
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
            // The user's pointer rested on the floating list, or is away from its place for a while.
            Win::Strip => {
                let mut ops = vec![Op::StopTimer(Win::Strip)];
                if self.floats() && self.on() && self.card_at.is_none() && self.held.is_none() {
                    let (screen, rows) = (self.list_on().screen, self.float_rows());
                    if self.place.float_away(&screen, rows, self.pointer.as_slice(), None) {
                        ops.extend(self.arrange());
                    }
                }
                ops
            }
            Win::Mark => match &self.mark {
                Some(m) if m.alpha(now) > 0.0 => if m.moves(now) { vec![Op::Layer(Win::Mark)] } else { Vec::new() },
                _ => self.no_mark(),
            },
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
                    ops.extend([Op::Layer(Win::Pointer), Op::Timer(Win::Pointer, 100)]);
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
        matches!(self.state.as_str(), "waiting" | "paused" | "confirm" | "handoff" | "grant")
    }

    fn spot_near(&self, p: Point) -> Spot {
        let far = |s: &Spot| {
            let b = s.screen.bounds;
            let (dx, dy) = ((b.x - p.x).max(p.x - (b.x + b.width - 1)).max(0) as i64, (b.y - p.y).max(p.y - (b.y + b.height - 1)).max(0) as i64);
            dx * dx + dy * dy
        };
        self.scene.spots.iter().min_by_key(|s| far(s)).cloned().unwrap_or_default()
    }

    /// The task list's rectangle with that look.
    fn list_rect(&self, look: Look) -> Rect {
        let rows = match look { Look::Float => self.float_rows(), Look::List => self.all_rows(), _ => self.now_lines(Look::Line).len() as i32 };
        self.place.rect(&self.list_on().screen, look, rows)
    }

    /// The rows of the floating list: the stop key first.
    fn float_rows(&self) -> i32 {
        i32::from(!self.keys_on_stop()) + self.float_body().len() as i32
    }

    /// The keys that stop everything are never hidden: beside how a step is done they stand on the button.
    fn keys_on_stop(&self) -> bool {
        self.trail().is_some_and(|t| t.keys)
    }

    /// What the floating list says: closed the task and what PKM does now, open as much of everything as fits.
    fn float_body(&self) -> Vec<Row> {
        if self.open() {
            return self.visible();
        }
        if self.trail().is_some() {
            return self.head();
        }
        let width = panel::SIDE_WIDTH - 32;
        let task = self.panel.as_ref().map(|p| p.title.as_str()).filter(|t| !t.is_empty()).unwrap_or(&self.title);
        let rows = |text: &str, most, color| wrap(text, width, most).into_iter().map(move |text| Row { icon: None, x: 16, text, bold: false, color, now: false, pic: None, bar: None, ..Row::default() }).collect::<Vec<_>>();
        let mut out = rows(self.panel.as_ref().map_or("", |p| p.usage.as_str()), 2, WHITE);
        out.extend(rows(&panel::short_paths(task), 1, DIM));
        out.extend(rows(&self.now_text(), 3, self.accents().0));
        out
    }

    /// The task list where it is not in the way of a card.
    fn beside(&self) -> Option<Rect> {
        (self.on() && self.list_on().name == self.card_on.name).then(|| self.list_rect(if self.floats() { Look::Float } else if self.open() { Look::List } else { Look::Line }))
    }

    fn place_card(&mut self) -> Op {
        let on = self.card_on.screen;
        let shape = self.request();
        let (width, height) = shape.map_or((480, 100), |s| (s.width, s.height));
        self.card_at = Some(match self.card_at.filter(|_| self.card_moved) {
            Some(r) => panel::keep_inside(Rect { width: on.px(width), height: on.px(height), ..r }, on.work),
            // The user works on the screen: the card goes beside it.
            // Right at the floating list it belongs to.
            None if self.card["with"] == "list" && self.floats() && self.beside().is_some() => {
                let (list, gap) = (self.beside().unwrap_or_default(), on.px(GAP));
                let (width, height) = (on.px(width), on.px(height));
                let at = |y| panel::keep_inside(Rect { x: list.x + list.width - width, y, width, height }, on.work);
                [at(list.y - gap - height), at(list.y + list.height + gap)].into_iter().find(|r| !overlap(*r, list, 0))
                    .unwrap_or_else(|| panel::card(&on, on.units(width), on.units(height), Some(list), true))
            }
            None => panel::card(&on, width, height, self.beside(), self.card["kind"] == "do" || self.card["with"] == "list" && self.floats()),
        });
        place(Win::Card, self.card_at)
    }

    fn scroll(&mut self, by: i32) -> bool {
        let most = self.request().map_or(0, |s| s.most) as i32;
        let before = self.scrolled;
        self.scrolled = (before as i32 + by).clamp(0, most) as usize;
        self.scrolled != before
    }

    /// A click on a choice, or an arrow. Whether anything changed.
    fn pick(&mut self, id: &str) -> bool {
        if let Some(way) = id.strip_prefix("scroll:") {
            return self.scroll(if way == "up" { -2 } else { 2 });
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
        if self.card.is_null() {
            return self.panel.as_ref().map(|p| p.copy.clone()).unwrap_or_default();
        }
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
                Some("pair") => format!("{text}: {}", plain(&row["value"])),
                Some("table") => std::iter::once(&row["columns"]).chain(row["rows"].as_array().into_iter().flatten())
                    .map(|r| r.as_array().into_iter().flatten().map(plain).collect::<Vec<_>>().join("\t")).collect::<Vec<_>>().join("\r\n"),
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

    /// The card: everything the user must know, and nothing of it is cut. When the screen is low, the card gets wider, the
    /// task's own box shorter, and at last the whole card is scrolled.
    fn request(&self) -> Option<Shape> {
        if self.card.is_null() {
            return None;
        }
        // A card without rows has plain lines.
        let plain_lines: Vec<Value> = self.card["lines"].as_array().into_iter().flatten().map(|l| serde_json::json!({ "style": "note", "text": l })).collect();
        let rows = self.card["rows"].as_array().unwrap_or(&plain_lines);
        let screen = self.card_on.screen;
        let layout = |full: i32, task: usize, gap: i32| {
            let (mut out, mut y) = (Vec::new(), 12);
            // *Copy* and the countdown are beside the title.
            let corner = full - if self.card["copy"].is_string() { 30 } else { 0 } - if self.card["deadline"].is_u64() { 48 } else { 0 };
            for (t, color) in [(plain(&self.card["caption"]), AMBER), (plain(&self.card["title"]), LIGHT)] {
                for line in wrap(&t, corner - 38, ALL) {
                    put(&mut out, &line, rect(20, y, corner - 30, 22), color, true, Style::Line);
                    y += 22;
                }
            }
            y = if self.card["deadline"].is_u64() { y.max(58) } else { y } + gap;
            let head = y;
            macro_rules! lines { ($y:expr, $t:expr, $x:expr, $color:expr, $bold:expr) => { lines_at(&mut out, $y, $t, $x, full, $color, $bold) } }
            let (mut step, mut boxes, mut buttons, mut most) = (0, Vec::new(), Vec::new(), 0);
            for row in rows.iter().take(16) {
                let (t, top) = (plain(&row["text"]), y);
                let id = row["id"].as_str().unwrap_or("");
                match row["style"].as_str().unwrap_or("") {
                    "step" => {
                        step += 1;
                        lines!(&mut top.clone(), &step.to_string(), 20, AMBER, true);
                        lines!(&mut y, &t, 42, LIGHT, false);
                    }
                    "value" => {
                        y += 4;
                        lines!(&mut y, &t, 32, WHITE, true);
                        boxes.push(Draw::Fill(rect(20, top, full - 40, y + 4 - top), PLAIN));
                        y += 8;
                    }
                    // The task, all of it, in a box of its own: what does not fit is scrolled there.
                    "task" => {
                        let all = wrap(&t, full - 18 - 48, ALL);
                        most = all.len().saturating_sub(task);
                        y += 4;
                        for line in all.iter().skip(self.scrolled.min(most)).take(task) {
                            lines!(&mut y, line, 32, WHITE, false);
                        }
                        boxes.push(Draw::Fill(rect(20, top, full - 40, y + 4 - top), PLAIN));
                        if most > 0 {
                            for (id, label, y) in [("scroll:up", "▲", top + 4), ("scroll:down", "▼", y - 22)] {
                                buttons.push(ButtonBox { id: id.into(), label: label.into(), primary: false, rect: rect(full - 46, y, 22, 22) });
                            }
                        }
                        y += 8;
                    }
                    // What a field is called, and beside it what it holds.
                    "pair" => {
                        let left = (full * 2 / 5).min(200);
                        for (i, line) in wrap(&t, left - 30, ALL).into_iter().enumerate() {
                            put(&mut out, &line, rect(20, top + 22 * i as i32, left - 24, 22), NOTE, false, Style::Line);
                            y = y.max(top + 22 * (i as i32 + 1));
                        }
                        let mut right = top;
                        lines_at(&mut out, &mut right, &plain(&row["value"]), left, full, WHITE, true);
                        y = y.max(right);
                    }
                    // Rows with the same columns; the first one is the head. What does not fit is scrolled.
                    "table" => {
                        let cells = |r: &Value| r.as_array().into_iter().flatten().map(plain).collect::<Vec<_>>();
                        let all: Vec<Vec<String>> = row["rows"].as_array().into_iter().flatten().map(cells).collect();
                        let head = cells(&row["columns"]);
                        // A column is as wide as its longest cell; when that is too much, only the long ones give in: an
                        // id or a number is never cut.
                        let room = full - 40 - 34;
                        let wide: Vec<i32> = (0..head.len()).map(|c| all.iter().chain([&head]).filter_map(|r| r.get(c)).map(|t| roomy(&panel::short_paths(t)) + 16).max().unwrap_or(0)).collect();
                        let wide = shares(wide, room);
                        most = all.len().saturating_sub(task);
                        y += 4;
                        let shown = std::iter::once(&head).chain(all.iter().skip(self.scrolled.min(most)).take(task));
                        for (i, r) in shown.enumerate() {
                            let mut x = 32;
                            for (c, w) in r.iter().zip(&wide) {
                                let fits = wrap(&panel::short_paths(c), w - 10, 1).into_iter().next().unwrap_or_default();
                                put(&mut out, &fits, rect(x, y, *w, 22), if i == 0 { NOTE } else { WHITE }, i == 0, Style::Line);
                                x += w;
                            }
                            y += 22;
                        }
                        boxes.push(Draw::Fill(rect(20, top, full - 40, y + 4 - top), PLAIN));
                        if most > 0 {
                            for (id, label, y) in [("scroll:up", "▲", top + 4), ("scroll:down", "▼", y - 22)] {
                                buttons.push(ButtonBox { id: id.into(), label: label.into(), primary: false, rect: rect(full - 46, y, 22, 22) });
                            }
                        }
                        y += 8;
                    }
                    // One of several, e.g. the screen: the chosen one is filled.
                    "choice" => {
                        lines!(&mut (top + 2).clone(), &t, 20, LIGHT, false);
                        let start = 20 + roomy(&t) + 10;
                        let mut x = start;
                        for item in row["items"].as_array().into_iter().flatten().take(8) {
                            let label = plain(&item["label"]);
                            let icon = item["icon"].as_str().and_then(icons::get);
                            let left = if icon.is_some() { 26 } else { 0 };
                            let width = 20 + roomy(&label);
                            if x > start && x + left + width > full - 20 {
                                (x, y) = (start, y + 30);
                            }
                            if let Some(icon) = icon { out.push(Draw::Logo(rect(x, y + 3, 20, 20), icon)); x += left; }
                            buttons.push(ButtonBox { id: format!("option:{id}:{}", item["id"].as_str().unwrap_or("")), label, primary: item["id"] == row["value"], rect: rect(x, y, width, 26) });
                            x += width + 6;
                        }
                        y += 30;
                    }
                    "check" => {
                        buttons.push(ButtonBox { id: format!("option:{id}"), label: if row["value"] == true { "✓" } else { " " }.into(), primary: row["value"] == true, rect: rect(20, y + 1, 20, 20) });
                        lines!(&mut y, &t, 48, LIGHT, false);
                    }
                    "warn" => lines!(&mut y, &t, 20, AMBER_TEXT, false),
                    "text" => {
                        let mut x = 20;
                        for icon in row["icons"].as_array().into_iter().flatten().filter_map(|i| icons::get(i.as_str()?)).take(6) {
                            out.push(Draw::Logo(rect(x, y + 1, 20, 20), icon));
                            x += 26;
                        }
                        lines!(&mut y, &t, x, LIGHT, false);
                    }
                    _ => lines!(&mut y, &t, 20, NOTE, false),
                }
                y += (gap - 2).max(0);
            }
            boxes.append(&mut out);
            let body = y;
            y += gap;
            let mut x = 20;
            let mut answers = Vec::new();
            for b in self.card["buttons"].as_array().into_iter().flatten().take(8) {
                let label = Some(plain(&b["label"])).filter(|l| !l.trim().is_empty()).unwrap_or_else(|| "OK".into());
                let width = (24 + roomy(&label)).min(full - 40);
                if x > 20 && x + width > full - 20 {
                    (x, y) = (20, y + 36);
                }
                answers.push(ButtonBox { id: b["id"].as_str().unwrap_or("").into(), label, primary: b["primary"] == true, rect: rect(x, y, width, 30) });
                x += width + 8;
            }
            let height = y + if answers.is_empty() { 6 } else { 44 };
            (Shape { draws: boxes, buttons, width: full, height, most }, answers, head, body)
        };
        let room = screen.units(screen.work.height) - 2 * GAP;
        let wide = (screen.units(screen.work.width) - 40).clamp(300, 640);
        // A table is read: more of it at once.
        let table = rows.iter().any(|r| r["style"] == "table");
        let tries: &[(i32, usize, i32)] = if table { &[(wide, 12, 6), (wide, 8, 4), (wide, 5, 4), (wide, 2, 2)] } else { &[(480, 6, 6), (480, 4, 6), (wide, 4, 4), (wide, 2, 2)] };
        let made = tries.iter().map(|&(w, task, gap)| layout(w.min(wide), task, gap)).find(|(s, ..)| s.height <= room);
        let (mut shape, answers, head, body) = made.unwrap_or_else(|| layout(wide, 2, 0));
        let over = shape.height - room;
        if over > 0 {
            // Lines between the title and the buttons move up; what is not wholly there is not drawn.
            let (end, by) = (body - over, (self.scrolled as i32 * 22).min(over + 21));
            let moved = |r: Rect| Rect { y: r.y - by, ..r };
            let shows = |r: &Rect| r.y >= head && r.y + r.height <= end;
            shape.draws = shape.draws.into_iter().filter_map(|d| match d {
                Draw::Text { rect: r, text, color, bold, style } if r.y >= head => Some(moved(r)).filter(shows).map(|rect| Draw::Text { text, rect, color, bold, style }),
                Draw::Fill(r, c) if r.y >= head => moved(r).intersect(rect(0, head, wide, end - head)).map(|r| Draw::Fill(r, c)),
                other => Some(other),
            }).collect();
            shape.buttons = shape.buttons.into_iter().filter(|b| !b.id.starts_with("scroll")).map(|b| ButtonBox { rect: moved(b.rect), ..b }).filter(|b| shows(&b.rect)).collect();
            for (id, label, y) in [("scroll:up", "▲", head), ("scroll:down", "▼", end - 24)] {
                shape.buttons.push(ButtonBox { id: id.into(), label: label.into(), primary: false, rect: rect(wide - 28, y, 22, 22) });
            }
            (shape.height, shape.most) = (room, (over + 21) as usize / 22);
            shape.buttons.extend(answers.into_iter().map(|b| ButtonBox { rect: Rect { y: b.rect.y - over, ..b.rect }, ..b }));
        } else {
            shape.buttons.extend(answers);
        }
        Some(shape)
    }

    fn trail(&self) -> Option<&panel::Trail> {
        self.panel.as_ref()?.trail.as_ref()
    }

    /// With the steps open: what all of it is for.
    fn goal(&self) -> Option<&str> {
        self.trail().map(|t| t.goal.as_str()).filter(|g| !g.is_empty() && self.open() && !self.waits() && self.panel.as_ref().is_some_and(|p| p.steps.iter().any(|s| s.mark == Mark::Now)))
    }

    /// The state and what PKM does now, for the one line; a side list has up to three lines for it.
    fn now_text(&self) -> String {
        if let Some(t) = self.trail() {
            // Paused, or what waits for him, in the words of the task.
            return panel::short_paths(if t.now.is_empty() || self.state == "paused" && !self.text.is_empty() { &self.text } else { &t.now });
        }
        let now = self.panel.as_ref().and_then(Content::now);
        let what = now.map(str::to_string).unwrap_or_else(|| [self.text.as_str(), self.title.as_str()].into_iter().filter(|t| !t.is_empty()).collect::<Vec<_>>().join(" · "));
        panel::short_paths(&what)
    }

    fn now_lines(&self, look: Look) -> Vec<String> {
        if look != Look::Line {
            return vec![self.now_text()];
        }
        if let Some(t) = self.trail() {
            // Folded by him all the same: what is asked stands there, not only the buttons for it.
            return if t.asks.is_empty() { wrap(&t.sum, self.place.width(&self.list_on().screen, Look::Line) - 38, 1) } else { wrap(&t.asks, self.place.width(&self.list_on().screen, Look::Line) - 38, 3) };
        }
        // How far it is comes first.
        let short = self.panel.as_ref().map(|p| p.short.clone()).filter(|t| !t.is_empty());
        let width = self.place.width(&self.list_on().screen, Look::Line) - 32;
        let usage = self.panel.as_ref().map(|p| p.usage.clone()).filter(|t| !t.is_empty());
        let left = 3 - usize::from(short.is_some()) - usize::from(usage.is_some());
        let lines: Vec<String> = usage.iter().chain(short.iter()).flat_map(|t| wrap(t, width, 1)).chain(wrap(&self.now_text(), width, left)).collect();
        if lines.is_empty() { vec![String::new()] } else { lines }
    }

    fn stop_text(&self) -> String {
        // The stop key is never empty and never hidden.
        self.panel.as_ref().map(|p| p.stop.clone()).filter(|t| !t.is_empty())
            .unwrap_or_else(|| Some(self.label("hint", "")).filter(|t| !t.trim().is_empty()).unwrap_or_else(|| "Esc Esc to stop".into()))
    }

    /// What always stands at the top, however many steps there are: the state, what it cost of how much and by which model, the task
    /// in one line, what it sees.
    fn head(&self) -> Vec<Row> {
        let width = self.place.width(&self.list_on().screen, if self.floats() { Look::Float } else { Look::List });
        let (accent, _) = self.accents();
        let mut out = Vec::new();
        let p = self.panel.as_ref();
        let title = p.map(|p| p.title.as_str()).filter(|t| !t.is_empty()).unwrap_or(&self.title);
        if let Some(t) = p.and_then(|p| p.trail.as_ref()) {
            let row = |text: String, bold, color| Row { x: 16, text, bold, color, ..Row::default() };
            if let Some(g) = self.goal().filter(|_| self.floats()) {
                out.extend(wrap(g, width - 40, 1).into_iter().map(|t| row(t, false, DIM)));
            } else if self.floats() {
                out.extend(wrap(&self.now_text(), width - 40, 2).into_iter().map(|t| row(t, true, if self.waits() { accent } else { WHITE })));
                out.extend(t.how.clone().map(|b| Row { x: 16, badge: Some(b), ..Row::default() }));
            }
            out.extend(parted(&t.sum, width - 56, 2).into_iter().map(|s| row(s, t.news, if t.news { GREEN_TEXT } else { DIM })));
            if !t.asks.is_empty() {
                out.extend(wrap(&t.asks, width - 56, 5).into_iter().map(|t| row(t, true, AMBER_TEXT)));
            } else if !self.floats() {
                // What it can see is said when it is more than its own window.
                out.extend(p.into_iter().flat_map(|p| parted(&p.sees, width - 56, 1)).map(|s| row(s, false, NOTE)));
            }
            return out;
        }
        let says = |f: fn(&Content) -> &String| p.map_or("", |p| f(p).as_str());
        for (text, most, bold, color) in [(self.text.as_str(), 1, true, accent), (says(|p| &p.usage), 2, false, WHITE), (title, if self.whole { ALL } else { 1 }, false, WHITE), (says(|p| &p.sees), 1, false, DIM)] {
            out.extend(parted(text, width - 56, most).into_iter().map(|text| Row { icon: None, x: 16, text, bold, color, now: false, pic: None, bar: None, ..Row::default() }));
        }
        if let Some(part) = p.and_then(|p| p.part) {
            out.push(Row { icon: None, x: 16, text: String::new(), bold: false, color: accent, now: false, pic: None, bar: Some(part), ..Row::default() });
        }
        out
    }

    /// The row of the head with the task, when it says more than fits: a click shows all of it.
    fn title_row(&self) -> Option<i32> {
        let width = self.place.width(&self.list_on().screen, Look::List);
        let p = self.panel.as_ref().filter(|p| p.trail.is_none())?;
        (wrap(&p.title, width - 56, 2).len() > 1).then(|| i32::from(!self.text.is_empty()) + parted(&p.usage, width - 56, 2).len() as i32)
    }

    /// Each step with nothing cut.
    fn body(&self) -> Vec<Row> {
        let screen = self.list_on().screen;
        let width = self.place.width(&screen, if self.floats() { Look::Float } else { Look::List });
        let (accent, _) = self.accents();
        let mut out: Vec<Row> = Vec::new();
        let add = |out: &mut Vec<Row>, icon: Option<(Icon, Color)>, x: i32, text: &str, bold, color, now, right: &str| {
            for (i, line) in wrap(text, width - x - 40 - if right.is_empty() { 0 } else { roomy(right) + 8 }, ALL).into_iter().enumerate() {
                out.push(Row { icon: icon.filter(|_| i == 0), x, text: line, bold, color, now, right: if i == 0 { right.to_string() } else { String::new() }, ..Row::default() });
            }
        };
        for panel::Entry { mark, text, inner, how, right, under } in self.panel.iter().flat_map(|p| &p.steps) {
            let (icon, icon_color, color) = match mark {
                Mark::Row => (Icon::Dot, accent, WHITE),
                Mark::Waits => (Icon::Bang, AMBER_TEXT, AMBER_TEXT),
                Mark::Done => (Icon::Check, DIM, DIM),
                Mark::Failed => (Icon::Cross, RED_TEXT, DIM),
                Mark::Now => (Icon::Play, accent, WHITE),
                Mark::Next => (Icon::Ring, DIM, DIM),
            };
            let now = matches!(mark, Mark::Now | Mark::Waits);
            let x = if *inner { 58 } else { 38 };
            add(&mut out, Some((icon, icon_color)), x, text, now || *mark == Mark::Row, if how.is_some() && *mark == Mark::Done { WHITE } else { color }, now, right);
            out.extend(how.clone().map(|b| Row { x, badge: Some(b), now, ..Row::default() }));
            for u in under {
                let (sign, text, color, wrote) = match u { Under::Note(t) => ("", t, NOTE, false), Under::Wrote(t) => ("", t, WHITE, true), Under::Gone(t) => ("− ", t, RED_TEXT, true), Under::Came(t) => ("+ ", t, GREEN_TEXT, true) };
                out.extend(wrap(&format!("{sign}{text}"), width - x - 50, 3).into_iter().map(|text| Row { x, text, color, now, wrote, ..Row::default() }));
            }
        }
        // Under the step it does: the page, small.
        let mut under = Vec::new();
        let row = |pic| Row { icon: None, x: 16, text: String::new(), bold: false, color: DIM, now: true, pic, bar: None, ..Row::default() };
        // Not in the floating list: that one is over the program itself.
        if let Some(p) = self.picture.as_ref().filter(|_| !self.floats() || self.asks()) {
            // On a low screen the steps come first.
            let most = (screen.units(screen.work.height) / 5).min(240);
            under.extend((0..(p.high(width - 50).min(most) + ROW - 1) / ROW).map(|i| row(Some(i * ROW))));
        }
        let at = out.iter().rposition(|r| r.now).map_or(out.len(), |i| i + 1);
        out.splice(at..at, under);
        out
    }

    fn shown_rows(&self) -> i32 {
        if self.floats() {
            // It is over what the user looks at: a third of the screen.
            let screen = self.list_on().screen;
            // With how each step is done half of it, once he opened it, and a question is never cut.
            let trail = self.trail();
            let least = if trail.is_some_and(|t| !t.asks.is_empty()) { self.head().len() as i32 + 2 } else { 3 };
            return self.all_rows().min((screen.units(screen.work.height) / if trail.is_some() { 2 } else { 3 } - HANDLE - self.place.extra - self.place.say) / ROW).max(least);
        }
        self.place.rows(&self.list_on().screen, self.all_rows())
    }

    fn asks(&self) -> bool { self.trail().is_some_and(|t| !t.asks.is_empty()) }

    fn all_rows(&self) -> i32 {
        (self.head().len() + self.body().len()) as i32
    }

    /// The rows for the head; two are always left for the steps.
    fn head_rows(&self) -> i32 {
        (self.head().len() as i32).min(self.shown_rows() - 2).max(0)
    }
    fn step_rows(&self) -> i32 {
        self.shown_rows() - self.head_rows()
    }

    /// What is seen now: the head, then the steps from where they are scrolled to.
    fn visible(&self) -> Vec<Row> {
        self.head().into_iter().take(self.head_rows() as usize).chain(self.body().into_iter().skip(self.first_row() as usize).take(self.step_rows() as usize)).collect()
    }

    /// The first row that is shown: where the user scrolled, else so that the current step is in view.
    fn first_row(&self) -> i32 {
        let body = self.body();
        let (all, shown) = (body.len() as i32, self.step_rows());
        let last = body.iter().rposition(|r| r.now).map_or(all, |i| i as i32 + 1);
        // What stands under the step it does may be long: the step itself stays in sight.
        let from = body.iter().position(|r| r.now).filter(|_| self.trail().is_some()).map_or(all, |i| i as i32);
        self.row.unwrap_or((last - shown + 1).min(from)).clamp(0, (all - shown).max(0))
    }

    /// How much of the list is shown now: as the user wants, as far as it leaves a card free and the agent's way.
    fn list_look(&self) -> Look {
        if self.place.squeezed {
            return Look::Strip;
        }
        if self.floats() {
            return Look::Float;
        }
        if self.open() { Look::List } else { Look::Line }
    }

    /// Put the task list where it belongs now, and the field for his words with it.
    fn arrange(&mut self) -> Vec<Op> {
        let ops = self.arranged();
        self.with_say(ops)
    }
    fn arranged(&mut self) -> Vec<Op> {
        if !self.on() {
            self.picture = None;
            return Vec::new();
        }
        if self.quiet || self.place.moved.is_none() {
            self.place.dock = self.dodge.filter(|_| self.quiet).unwrap_or(self.by_itself().1);
            // An open card is there already: the other corner, if that is free.
            let look = if self.open() { Look::List } else { Look::Line };
            let under = |v: &View| v.card_at.or(v.under).is_some_and(|c| overlap(c, v.list_rect(look), 0));
            if self.place.at.is_none() && !self.floats() && under(self) {
                self.place.dock = self.place.dock.other();
                if under(self) {
                    self.place.dock = self.place.dock.other();
                }
            }
        }
        self.place.extra = 0;
        self.place.say = if self.state == "ended" || self.panel.as_ref().is_none_or(|p| p.say.is_null()) { 0 } else if self.writes { panel::SAY.1 } else { panel::SAY.0 };
        // Buttons without their question mean nothing.
        self.place.least = if self.asks() { self.head().len() as i32 + 2 } else { 0 };
        if self.floats() && self.state != "ended" {
            self.place.extra = self.tool_boxes(self.place.width(&self.list_on().screen, Look::Float) - 14).last().map_or(0, |b| b.rect.y + BUTTON + 4);
        } else if self.open() && self.state != "ended" {
            // The buttons for how it goes stand above Pause and Stop.
            let width = self.place.width(&self.list_on().screen, Look::List);
            self.place.extra = self.tool_boxes(width - 24).last().map_or(0, |b| b.rect.y + BUTTON + 4);
        }
        if self.floats() && self.held.is_some_and(|h| h.win == Win::Panel) {
            return vec![Op::Layer(Win::Strip), Op::Layer(Win::Panel)];
        }
        if self.floats() && !self.writes && (self.card_at.is_some() || self.under.is_some()) {
            let (screen, rows, card) = (self.list_on().screen, self.float_rows(), self.card_at.or(self.under));
            self.place.float_away(&screen, rows, &[], card);
        }
        let look = self.list_look();
        self.panel_at = Some(self.list_rect(look));
        if look == Look::Float {
            // The handle; what it says is under it.
            let handle = self.list_on().screen.px(HANDLE + self.place.extra + self.place.say);
            let above = self.says_above();
            self.panel_at = self.panel_at.map(|r| Rect { height: handle, y: if above { r.y + r.height - handle } else { r.y }, ..r });
            return vec![Op::Layer(Win::Strip), Op::Layer(Win::Panel)];
        }
        if look == Look::Strip { vec![Op::Hide(Win::Panel), Op::Layer(Win::Strip)] } else { vec![Op::Hide(Win::Strip), Op::Layer(Win::Panel)] }
    }

    /// The user's pointer moved: the lines on the other screens let more through when it is at them.
    pub fn pointed(&mut self, p: Point) -> Vec<Op> {
        let before = self.pointer.replace(p);
        let mut out = Vec::new();
        if self.floats() && self.on() && self.held.is_none() {
            let (says, home) = (self.float_says(), self.home());
            // On its way to the field it stays: he wants to write there.
            let (field, wide) = (self.say_at.and(self.panel_at), self.list_on().screen.px(NEAR));
            let on = |r: Option<Rect>, p: Point| r.is_some_and(|r| r.contains(p)) && !self.writes && field.is_none_or(|f| !near(f, p, wide));
            if on(says, p) != before.is_some_and(|b| on(says, b)) && self.place.aside.is_none() {
                out.push(if on(says, p) { Op::Timer(Win::Strip, ASIDE_MS) } else { Op::StopTimer(Win::Strip) });
            }
            let away = |p: Point| !near(home, p, self.list_on().screen.px(NEAR));
            if self.place.aside.is_some() && away(p) && !before.is_some_and(away) {
                out.push(Op::Timer(Win::Strip, HOME_MS));
            }
        }
        out.extend(self.away().iter().enumerate().filter(|(_, (spot, text))| {
            let is_near = |p: Point| near(View::away_rect(spot, text), p, spot.screen.px(NEAR));
            before.is_some_and(is_near) != is_near(p)
        }).map(|(i, _)| Op::Layer(Win::Away(i as u8))));
        out
    }

    /// The part of the floating list that lets clicks through.
    fn float_says(&self) -> Option<Rect> {
        let r = Some(self.list_look()).filter(|l| *l == Look::Float).and(self.panel_at)?;
        let all = self.list_rect(Look::Float);
        let height = (all.height - r.height).max(0);
        Some(Rect { y: if self.says_above() { r.y - height } else { r.y + r.height }, height, ..r })
    }

    /// In the lower half of the screen what the floating list says stands above its buttons: they and the field stay where they are while the text grows and shrinks, and do not
    /// move away from a mouse that is on its way to them.
    fn says_above(&self) -> bool { self.place.low() }

    /// Where the floating list belongs.
    fn home(&self) -> Rect {
        Place { aside: None, ..self.place.clone() }.float_rect(&self.list_on().screen, self.float_rows())
    }

    /// The agent is about to point at `targets`: the task list gets out of the way, until `Cmd::Back`.
    pub fn make_way(&mut self, targets: &[Point], scene: impl Into<Scene>, now: u64) -> Vec<Op> {
        self.look(scene.into());
        // An open card is a question to the user; the agent does not act then. While they drag it, it is theirs.
        if !self.on() || self.card_at.is_some() || self.held.is_some() {
            return Vec::new();
        }
        if self.floats() {
            let (screen, rows) = (self.list_on().screen, self.float_rows());
            return if self.place.float_away(&screen, rows, targets, None) { self.arrange() } else { Vec::new() };
        }
        if self.quiet {
            // Clicks in a page are not made with the mouse: nothing is in their way, but the user wants to see them.
            let at = |v: &View| { let r = v.list_rect(v.list_look()); targets.iter().any(|t| near(r, *t, v.list_on().screen.px(NEAR))) };
            if self.place.at.is_none() && at(self) {
                let was = (self.dodge, self.place.dock);
                (self.dodge, self.place.dock) = (Some(self.place.dock.other()), self.place.dock.other());
                if !at(self) {
                    return self.arrange();
                }
                (self.dodge, self.place.dock) = was;
            }
            return Vec::new();
        }
        let (screen, look) = (self.list_on().screen, if self.open() { Look::List } else { Look::Line });
        let rows = if look == Look::List { self.all_rows() } else { self.now_lines(look).len() as i32 };
        if self.place.make_way(&screen, look, rows, targets, now) { self.arrange() } else { Vec::new() }
    }

    /// Where the windows are that take clicks: moving the mouse there is not a takeover, and the engine never clicks there.
    /// The notification it keeps away from.
    pub fn under(&self) -> Option<Rect> { self.under }
    pub fn hits(&self) -> Vec<Rect> {
        self.panel_at.filter(|_| self.on() && self.list_look() != Look::Strip).into_iter().chain(self.card_at).collect()
    }

    /// The user holds the task list or the card: wherever their mouse goes then, it is not a takeover.
    pub fn is_held(&self) -> bool {
        self.held.is_some()
    }

    fn label(&self, key: &str, fallback: &str) -> String {
        self.labels[key].as_str().unwrap_or(fallback).to_string()
    }

    /// The other buttons in as many lines as they need, from 0, 0.
    fn tool_boxes(&self, width: i32) -> Vec<ButtonBox> {
        let (mut x, mut y) = (0, 0);
        self.panel.iter().flat_map(|p| p.tools.clone()).map(|(id, label)| {
            let w = (24 + text_width(&label)).clamp(60, width);
            if x > 0 && x + w > width { (x, y) = (0, y + BUTTON + 4); }
            let b = ButtonBox { id, label, primary: false, rect: rect(x, y, w, BUTTON) };
            x += w + APART;
            b
        }).collect()
    }

    /// The task list's buttons, in units.
    fn list_buttons(&self) -> Vec<ButtonBox> {
        let look = self.list_look();
        if look == Look::Strip {
            return Vec::new();
        }
        let width = self.place.width(&self.list_on().screen, look);
        let paused = self.state == "paused";
        let (id, text) = if paused { ("resume", self.label("resume", "Resume")) } else { ("pause", self.label("pause", "Pause")) };
        let stop = self.label("stop", "Stop");
        let wide = |text: &str| (24 + text_width(text)).clamp(70, 150);
        let mut row = Vec::new();
        // It is over: the result stays until the user has seen it.
        if self.state == "ended" {
            let close = self.label("close", "Close");
            let b = ButtonBox { id: "close".into(), label: close.clone(), primary: false, rect: Rect::default() };
            let mut x = 12;
            let y = if look == Look::Float { (HANDLE - BUTTON) / 2 } else { HEAD + if look == Look::List { self.shown_rows() } else { self.now_lines(look).len().clamp(1, 3) as i32 } * ROW + (BUTTONS - BUTTON) / 2 + 2 };
            let more = self.panel.iter().flat_map(|p| p.tools.clone()).map(|(id, label)| ButtonBox { id, label, primary: true, rect: Rect::default() });
            return more.chain([b]).map(|b| { let w = wide(&b.label).max(24 + text_width(&b.label)); let r = rect(x, y, w, BUTTON); x += w + APART; ButtonBox { rect: r, ..b } }).collect();
        }
        // While the user does or answers something there is nothing to pause; how to go on is on the card.
        if !(self.state == "handoff" && self.card_at.is_some()) {
            row.push((id.to_string(), text.clone(), paused, wide(&text)));
        }
        let float = look == Look::Float;
        let stop = if self.keys_on_stop() { format!("{stop} · Esc Esc") } else { stop };
        row.push(("stop".into(), stop.clone(), false, wide(&stop)));
        // In the bar there is room for the most important of the others.
        if look == Look::Line {
            if let Some((id, label)) = self.panel.as_ref().and_then(|p| p.tools.iter().find(|(id, _)| id == "tool:show" || id == "tool:teach")) {
                let b = (id.clone(), label.clone(), false, (24 + text_width(label)).clamp(70, 170));
                if self.trail().is_some() { row.push(b) } else { row.insert(0, b) }
            }
        }
        if float && self.state != "waiting" {
            row.push(("veil".into(), String::new(), false, 30));
        }
        row.push(("fold".into(), String::new(), false, 30));
        // While it waits both make sense: pause for good, or go on at once. The others stay where they are under the mouse.
        if self.state == "waiting" {
            let resume = self.label("resume", "Resume");
            let b = ("resume".to_string(), resume.clone(), true, wide(&resume));
            if float { row.insert(0, b) } else { row.push(b) }
        }
        let total: i32 = row.iter().map(|b| b.3 + APART).sum::<i32>() - APART;
        // Beside the stop key; in a side list below everything it says.
        let (mut x, y) = if float { (width - 6 - total, (HANDLE - BUTTON) / 2) } else {
            let lines = if look == Look::List { self.shown_rows() } else { self.now_lines(look).len().clamp(1, 3) as i32 };
            (12, HEAD + lines * ROW + if look == Look::List { self.place.extra } else { 0 } + (BUTTONS - BUTTON) / 2 + 2)
        };
        let mut out: Vec<ButtonBox> = row.into_iter().map(|(id, label, primary, w)| { let b = ButtonBox { id, label, primary, rect: rect(x, y, w, BUTTON) }; x += w + APART; b }).collect();
        if float || look == Look::List {
            let (left, top) = if float { (8, HANDLE - 2) } else { (12, HEAD + self.shown_rows() * ROW + (BUTTONS - BUTTON) / 2 + 2) };
            out.extend(self.tool_boxes(width - left - if float { 6 } else { 12 }).into_iter().map(|b| ButtonBox { rect: rect(b.rect.x + left, b.rect.y + top, b.rect.width, b.rect.height), ..b }));
        }
        if let Some(row) = self.title_row().filter(|r| look == Look::List && *r < self.head_rows()) {
            out.push(ButtonBox { id: "goal".into(), label: if self.whole { "▲" } else { "…" }.into(), primary: false, rect: rect(width - 32, HEAD + row * ROW, 24, ROW - 2) });
        }
        if look == Look::List && self.body().len() as i32 > self.step_rows() {
            let end = HEAD + self.shown_rows() * ROW;
            out.extend([("list:up", "▲", HEAD + self.head_rows() * ROW), ("list:down", "▼", end - 22)].map(|(id, label, y)| ButtonBox { id: id.into(), label: label.into(), primary: false, rect: rect(width - 32, y, 24, 22) }));
        }
        out
    }

    fn accents(&self) -> (Color, Color) {
        if self.waits() { (AMBER_TEXT, AMBER) } else { (PURPLE_TEXT, PURPLE) }
    }

    /// The task list in one line or with everything.
    fn list_ink(&self) -> Option<(Rect, Vec<Ink>, f64)> {
        let floats = self.list_look() == Look::Float;
        let (at, look, screen) = (self.panel_at?, self.list_look(), self.list_on().screen);
        let (width, height) = (screen.units(at.width), screen.units(at.height));
        let (text, accent) = self.accents();
        let line = |text: String, rect, size, bold, color, keys| Ink::Line { text, rect, size, bold, color, keys, center: false };
        let mut out = vec![Ink::Round { rect: rect(0, 0, width, height), radius: 10, color: DARK, alpha: if look == Look::List { LIST } else { ink::PANEL } }];
        // Six dots: it can be taken there.
        for i in 0..6 {
            out.push(Ink::Round { rect: rect(8 + 5 * (i % 2), 14 + 6 * (i / 2), 3, 3), radius: 1, color: accent, alpha: 1.0 });
        }
        let buttons = self.list_buttons();
        let first = width - 12;
        let logo = self.panel.as_ref().and_then(|p| icons::get(&p.icon));
        let from = if logo.is_some() { 52 } else { 26 };
        out.extend(logo.map(|icon| Ink::Logo { icon, rect: rect(26, (if floats { HANDLE } else { HEAD } - 20) / 2, 20, 20) }));
        let stop = self.stop_text();
        if floats {
            // Only its handle: the rest is in the part that lets clicks through.
        } else if let Some(t) = self.trail() {
            let mut end = first;
            if t.mouse {
                out.push(Ink::Icon { icon: Icon::MouseMiddle, rect: rect(end - 16, 14, 16, 16), color: badge_color(Kind::Action) });
                end -= 24;
            }
            let goal = self.goal().map(str::to_string);
            let how = t.how.as_ref().filter(|_| goal.is_none());
            // The words first; the way in what is left, at least half.
            let words = goal.clone().unwrap_or_else(|| self.now_text());
            let room = (roomy(&words) * 17 / 15).min(if how.is_some() { (end - from) * 55 / 100 } else { end - from });
            out.push(line(words, rect(from, 2, room, HEAD - 4), if goal.is_some() { 14 } else { 16 }, goal.is_none(), if goal.is_some() { DIM } else if self.waits() { text } else { WHITE }, false));
            if let Some(b) = how {
                badge_ink(&mut out, b, from + room + 6, 12, end - from - 6 - room);
            }
            if look == Look::Line {
                out.extend(self.now_lines(look).into_iter().enumerate().map(|(i, t2)| line(t2, rect(26, HEAD - 4 + ROW * i as i32, width - 38, ROW), 14, t.news, if t.news { GREEN_TEXT } else { DIM }, false)));
            }
        } else {
            out.push(line(stop, rect(from, 2, first - from - 10, HEAD - 4), 16, true, WHITE, true));
        }
        if look == Look::Line && self.trail().is_none() {
            out.extend(self.now_lines(look).into_iter().enumerate().map(|(i, t)| line(t, rect(16, HEAD + ROW * i as i32, width - 28, ROW), 15, false, text, false)));
        }
        if look == Look::List {
            for (i, r) in self.visible().into_iter().enumerate() {
                let y = HEAD + ROW * i as i32;
                if let (Some(from), Some(p)) = (r.pic, &self.picture) {
                    out.push(Ink::Picture { picture: p.clone(), rect: rect(16, y, width - 50, ROW), from });
                    continue;
                }
                if let Some(part) = r.bar {
                    let whole = rect(16, y + 8, width - 50, 6);
                    out.push(Ink::Round { rect: whole, radius: 3, color: PLAIN, alpha: 1.0 });
                    out.push(Ink::Round { rect: Rect { width: ((whole.width as f64 * part) as i32).max(6), ..whole }, radius: 3, color: r.color, alpha: 1.0 });
                    continue;
                }
                row_ink(&mut out, r, y, width - 34, 15);
            }
        }
        if look == Look::List {
            // Three strokes: its size is changed there.
            for i in 0..3 {
                for k in 0..=i { out.push(Ink::Round { rect: rect(width - 7 - 5 * k, height - 7 - 5 * (i - k), 3, 3), radius: 1, color: DIM, alpha: 1.0 }); }
            }
        }
        for b in buttons {
            let (fill, color) = match b.id.as_str() { "stop" => (STOP, WHITE), _ if b.primary => (PRIMARY, ON_ACCENT), _ => (PLAIN, WHITE) };
            out.push(Ink::Round { rect: b.rect, radius: 6, color: fill, alpha: 0.96 });
            if b.id == "veil" {
                out.push(Ink::Icon { icon: Icon::Half, rect: rect(b.rect.x + 7, b.rect.y + 8, 16, 16), color });
            } else if b.id == "fold" {
                let down = if floats { !self.open() } else { look == Look::Line };
                out.push(Ink::Icon { icon: if down { Icon::Down } else { Icon::Up }, rect: rect(b.rect.x + 7, b.rect.y + 8, 16, 16), color });
            } else {
                out.push(Ink::Line { text: b.label, rect: rect(b.rect.x + 2, b.rect.y, b.rect.width - 4, b.rect.height), size: 15, bold: b.id == "stop", color, keys: false, center: true });
            }
        }
        Some((at, out, screen.scale))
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
            return Some((a.window(tip), mark::arrow(alpha), a.scale));
        }
        if win == Win::Mark {
            let m = self.mark.as_ref()?;
            let screen = self.screen_at(m.at);
            let (at, out) = m.ink(&screen, &self.mark_words(), &|t| roomy(t), self.clock);
            return Some((at, out, screen.scale));
        }
        match win {
            Win::Panel => self.list_ink(),
            Win::Strip if self.list_look() == Look::Float => {
                let (at, screen) = (self.float_says()?, self.list_on().screen);
                let (width, height) = (screen.units(at.width), screen.units(at.height));
                let mut out = vec![Ink::Round { rect: rect(0, 0, width, height), radius: 10, color: DARK, alpha: VEILS[self.place.veil] }];
                let first = i32::from(!self.keys_on_stop());
                if first == 1 {
                    out.push(Ink::Line { text: self.stop_text(), rect: rect(16, 2, width - 28, ROW), size: 14, bold: true, color: WHITE, keys: true, center: false });
                }
                for (i, r) in self.float_body().into_iter().enumerate() {
                    let y = 2 + ROW * (i as i32 + first);
                    if let (Some(from), Some(p)) = (r.pic, &self.picture) {
                        out.push(Ink::Picture { picture: p.clone(), rect: rect(16, y, width - 50, ROW), from });
                        continue;
                    }
                    row_ink(&mut out, r, y, width - 12, 14);
                }
                Some((at, out, screen.scale))
            }
            Win::Strip => {
                let (at, screen) = (self.panel_at?, self.list_on().screen);
                let all = rect(0, 0, screen.units(at.width), screen.units(at.height));
                Some((at, vec![Ink::Round { rect: all, radius: 8, color: DARK, alpha: ink::PANEL },
                    Ink::Line { text: self.stop_text(), rect: rect(10, 0, all.width - 20, all.height), size: 14, bold: true, color: WHITE, keys: true, center: true }], screen.scale))
            }
            _ => None,
        }
    }

    fn mark_words(&self) -> mark::Words {
        let word = |key: &str, fallback: &str| self.labels["pointer"][key].as_str().unwrap_or(fallback).to_string();
        mark::Words { right: word("right", "Right-click"), middle: word("middle", "Middle click"), double: word("double", "Double-click"), triple: word("triple", "Triple click") }
    }

    fn card_buttons(&self) -> Vec<ButtonBox> {
        self.request().map(|shape| shape.buttons).unwrap_or_default()
    }

    /// The screen a window is on: the card's own, else the agent's. Sizes and letters follow its scale.
    pub fn screen_of(&self, win: Win) -> Screen {
        match win { Win::Card => self.card_on.screen, Win::Panel | Win::Strip => self.list_on().screen, _ => self.screen }
    }

    /// For tests of the whole: where everything is now.
    pub fn whereabouts(&self) -> Value {
        let r = |r: Option<Rect>| r.map_or(Value::Null, |r| serde_json::json!([r.x, r.y, r.width, r.height]));
        serde_json::json!({ "card": r(self.card_at), "panel": r(self.panel_at.filter(|_| self.on()).map(|r| if self.list_look() == Look::Float { self.list_rect(Look::Float) } else { r })), "open": self.open(), "look": format!("{:?}", self.list_look()), "dock": self.place.dock.name(), "screen": self.list_on().number, "edge": r(Some(self.screen.bounds).filter(|_| self.on() && !self.quiet)),
            "mark": self.mark.as_ref().map(|m| serde_json::json!({ "act": m.act.name(), "at": [m.at.x, m.at.y] })),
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
            Win::Card => {
                out.extend([Draw::Fill(all, DARK), Draw::Fill(rect(0, 0, 5, height), AMBER)]);
                if let Some(shape) = self.request() {
                    out.extend(shape.draws);
                    shape.buttons.iter().for_each(|b| put_button(&mut out, b));
                }
                if let Some(deadline) = self.card["deadline"].as_u64() {
                    let ring = rect(width - 52, 10, 40, 40);
                    out.push(Draw::Ellipse(ring, AMBER));
                    put(&mut out, &deadline.saturating_sub(now).div_ceil(1000).to_string(), ring, ON_ACCENT, true, Style::Center);
                }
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
                Draw::Fill(r, _) | Draw::Ellipse(r, _) | Draw::Logo(r, _) | Draw::Text { rect: r, .. } => *r = scaled(*r, &screen),
            }
        }
        out
    }

    /// `(card, button)` at a point (px) of a window: `status` for the task list. `drag`: the part it can be taken by.
    pub fn click(&self, win: Win, at: Point) -> Option<(String, String)> {
        let screen = self.screen_of(win);
        let hit = |buttons: Vec<ButtonBox>| buttons.into_iter().find(|b| scaled(b.rect, &screen).contains(at)).map(|b| b.id);
        let card = || self.card["card"].as_str().unwrap_or("").to_string();
        match win {
            Win::Panel => Some(("status".into(), hit(self.list_buttons()).unwrap_or_else(|| "drag".into()))),
            Win::Card if self.copy_button().is_some_and(|r| scaled(r, &screen).contains(at)) => Some((card(), "copy".into())),
            // Everything that is no button: the user takes it away from what they need to see.
            Win::Card => self.card_at.map(|_| (card(), hit(self.card_buttons()).unwrap_or_else(|| "drag".into()))),
            _ => None,
        }
    }
}

/// One row of the task list.
#[derive(Default)]
struct Row {
    icon: Option<(Icon, Color)>,
    x: i32,
    text: String,
    bold: bool,
    color: Color,
    now: bool,
    /// Not words: a part of the picture (how far down it begins), or how much is done.
    pic: Option<i32>,
    bar: Option<f64>,
    badge: Option<panel::Badge>,
    /// At the right end: seconds, credits.
    right: String,
    /// It belongs to a change of the manual.
    wrote: bool,
}

fn badge_color(kind: Kind) -> Color {
    // #79b8ff, #c9a6ff, #6fdd8b, #f0b35a, #ff9bce
    match kind { Kind::Action => 0x00FF_B879, Kind::Recipe => 0x00FF_A6C9, Kind::Manual => GREEN_TEXT, Kind::Hand => 0x005A_B3F0, Kind::Shown => 0x00CE_9BFF }
}

/// The words in a field of their own, at most `most` wide; where it ends.
fn badge_ink(out: &mut Vec<Ink>, b: &panel::Badge, x: i32, y: i32, most: i32) -> i32 {
    let width = (roomy(&b.text) * 13 / 15 + 14).min(most);
    out.push(Ink::Round { rect: rect(x, y + 1, width, ROW - 2), radius: 4, color: PLAIN, alpha: 1.0 });
    out.push(Ink::Line { text: b.text.clone(), rect: rect(x + 6, y + 1, width - 10, ROW - 2), size: 13, bold: true, color: badge_color(b.kind), keys: false, center: true });
    x + width
}

/// A row of words, with what belongs to it.
fn row_ink(out: &mut Vec<Ink>, r: Row, y: i32, end: i32, size: i32) {
    out.extend(r.icon.map(|(icon, color)| Ink::Icon { icon, rect: rect(r.x - 22, y + 3, 14, 14), color }));
    if r.wrote {
        out.push(Ink::Round { rect: rect(r.x, y, 3, ROW), radius: 1, color: GREEN_TEXT, alpha: 1.0 });
    }
    if let Some(b) = &r.badge {
        badge_ink(out, b, r.x, y, end - r.x);
        return;
    }
    let side = if r.right.is_empty() { 0 } else { roomy(&r.right) + 4 };
    if side > 0 {
        out.push(Ink::Line { text: r.right, rect: rect(end - side, y, side, ROW), size: 13, bold: false, color: NOTE, keys: false, center: true });
    }
    let x = r.x + if r.wrote { 10 } else { 0 };
    out.push(Ink::Line { text: r.text, rect: rect(x, y, end - x - side, ROW), size, bold: r.bold, color: r.color, keys: false, center: false });
}

/// Which screens there are, as a key: the same desk again finds the list where the user had it.
fn layout(scene: &Scene) -> String {
    scene.spots.iter().map(|s| { let b = s.screen.bounds; format!("{}x{}@{},{}*{}", b.width, b.height, b.x, b.y, s.screen.scale) }).collect::<Vec<_>>().join(" ")
}

/// One line of plain text.
fn plain(v: &Value) -> String {
    v.as_str().unwrap_or("").chars().map(|c| if c.is_control() { ' ' } else { c }).collect()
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

    /// Two screens: the agent works on the right one, the user looks at the left one, where the list is.
    fn two(scale: f64) -> Scene {
        let right = Screen { bounds: rect(1600, 0, 1600, 900), work: rect(1600, 0, 1600, 860), scale: 1.0 };
        let spot = |name: &str, number, place, screen| Spot { name: name.into(), number, place, screen };
        Scene { spots: vec![spot("a", 1, "left", screen(scale)), spot("b", 2, "right", right)], agent: 1, eyes: 0, primary: 0 }
    }

    fn texts(draws: &[Draw]) -> Vec<&str> {
        draws.iter().filter_map(|d| match d { Draw::Text { text, .. } => Some(text.as_str()), _ => None }).collect()
    }

    fn button(v: &View, id: &str) -> Rect {
        let on = v.list_on().screen;
        scaled(v.list_buttons().into_iter().find(|b| b.id == id).unwrap_or_else(|| panic!("no {id}")).rect, &on)
    }

    fn lines(v: &View, win: Win) -> Vec<String> {
        v.ink(win).map(|(_, ink, _)| ink).into_iter().flatten().filter_map(|i| match i { Ink::Line { text, .. } => Some(text), _ => None }).collect()
    }

    fn steps() -> Value {
        json!({ "stop": "Press Esc twice to stop at once", "title": "Tidy the notes", "steps": [{ "state": "done", "text": "Opened Notepad" },
            { "state": "failed", "text": "Saved the file" }, { "state": "now", "text": "Typing" }, { "state": "next", "text": "Save again" }] })
    }

    /// A session at work, with steps; the list as one line.
    fn working(scale: f64) -> View {
        let mut v = View { place: Place { expanded: Some(false), ..Place::default() }, ..View::default() };
        v.apply(Cmd::Status("working".into(), "PKM is working".into(), "Tidy".into(), Value::Null), two(scale), 0);
        v.apply(Cmd::Panel(steps()), two(scale), 0);
        v
    }

    /// DrawTextW with an empty buffer read a dangling pointer: what ended 0.3.0 under Wine.
    #[test]
    fn the_field_for_his_words_is_in_the_list_wherever_that_goes_and_it_does_not_run_from_his_mouse() {
        let with = |v: &mut View| v.apply(Cmd::Panel(json!({ "stop": "Stop", "title": "Draw", "steps": [{ "state": "now", "text": "Draw it" }], "say": { "hint": "Say it" } })), screen(1.0), 0);
        let mut v = View::default();
        v.apply(Cmd::Status("working".into(), "Works".into(), "Draw".into(), json!({})), screen(1.0), 0);
        let ops = with(&mut v);
        let inside = |v: &View| { let (f, p) = (v.say_at.expect("there is a field"), v.panel_at.unwrap()); assert!(p.intersect(f) == Some(f) && f.height > 20, "{f:?} in {p:?}"); f };
        let f = inside(&v);
        assert!(ops.contains(&Op::Place(Win::Say, f)));
        let small = f.height;
        v.apply(Cmd::Writes(true), screen(1.0), 0);
        assert!(inside(&v).height > small * 2);
        v.apply(Cmd::Writes(false), screen(1.0), 0);
        // More to say: its text grows, and the field does not move from under his mouse.
        let f = inside(&v);
        v.apply(Cmd::Panel(json!({ "stop": "Stop", "title": "Draw", "steps": [{ "state": "done", "text": "One" }, { "state": "done", "text": "Two" }, { "state": "now", "text": "Draw it" }], "say": { "hint": "Say it" } })), screen(1.0), 0);
        assert_eq!(inside(&v), f);
        // Just beside the field: no timer that takes it away. Out of its way it goes with the list.
        let f = inside(&v);
        v.pointed(Point { x: 10, y: 10 });
        assert!(v.pointed(Point { x: f.x + 30, y: v.panel_at.unwrap().y - 12 }).is_empty());
        v.make_way(&[f.center()], screen(1.0), 0);
        assert!(inside(&v) != f);
        v.apply(Cmd::Status("off".into(), String::new(), String::new(), json!({})), screen(1.0), 0);
        assert!(v.say_at.is_none());
    }
    #[test]
    fn an_empty_text_is_never_drawn() {
        let mut v = View::default();
        v.apply(Cmd::Card(json!({ "card": "e", "title": "", "lines": [""], "buttons": [{ "id": "x", "label": "" }] })), two(1.0), 0);
        assert_eq!(texts(&v.paint(Win::Card, 480, 158, 0)), ["OK"]);
        v.apply(Cmd::Annotate("circle".into(), Point { x: 5, y: 5 }, String::new(), 1000), two(1.0), 0);
        assert!(texts(&v.paint(Win::Label, 12, 26, 0)).is_empty());
    }

    #[test]
    fn the_card_buttons_fit_their_text_and_can_be_clicked_before_the_first_paint() {
        for scale in [1.0, 1.5, 2.0] {
            let mut v = View::default();
            let buttons = json!([{ "id": "allow:30", "label": "允许 30 分钟", "primary": true }, { "id": "deny", "label": "拒绝" }]);
            let ops = v.apply(Cmd::Card(json!({ "card": "grant", "title": "允许？", "lines": ["任务"], "buttons": buttons })), two(scale), 0);
            let Op::Place(Win::Card, at) = ops[0] else { panic!("{ops:?}") };
            assert_eq!(v.hits(), [at]);
            let drawn = v.paint(Win::Card, at.width, at.height, 0);
            let Some(Draw::Text { rect: first, .. }) = drawn.iter().find(|d| matches!(d, Draw::Text { text, .. } if text.starts_with("允许 30"))) else { panic!("{drawn:?}") };
            assert!(first.width as f64 >= (4 * 15 + 4 * 8) as f64 * scale, "{first:?}");
            assert_eq!(v.click(Win::Card, first.center()), Some(("grant".into(), "allow:30".into())));
            let deny = drawn.iter().find_map(|d| match d { Draw::Text { text, rect, .. } if text == "拒绝" => Some(rect.center()), _ => None }).unwrap();
            assert_eq!(v.click(Win::Card, deny), Some(("grant".into(), "deny".into())));
            v.apply(Cmd::HideCard("grant".into()), two(scale), 0);
            assert!(v.hits().is_empty() && v.click(Win::Card, deny).is_none());
        }
    }

    fn do_card(steps: &[&str]) -> Value {
        let rows: Vec<Value> = steps.iter().map(|t| json!({ "style": "step", "text": t })).chain([json!({ "style": "note", "text": "PKM does not look while you do this." })]).collect();
        json!({ "card": "r1", "kind": "do", "caption": "Your turn · Microsoft Edge", "title": "Sign in yourself", "rows": rows,
            "buttons": [{ "id": "done", "label": "Done, continue", "primary": true }, { "id": "stop", "label": "Stop" }] })
    }

    #[test]
    fn a_request_shows_all_of_its_text_and_buttons_inside_the_card() {
        let long = "Type your password into the field “Password” of the page, press Enter, and wait until the page of the project is there";
        let wide = "在“密码”框中输入你的密码，按回车键，等到项目主页出现，然后再点击下面的按钮，不要关闭这个窗口";
        for scale in [1.0, 1.5, 2.0] {
            for steps in [vec!["Sign in"], vec![long, wide, long]] {
                let mut v = working(scale);
                v.apply(Cmd::Status("handoff".into(), "Your turn".into(), String::new(), Value::Null), two(scale), 0);
                v.apply(Cmd::Card(do_card(&steps)), two(scale), 0);
                let (at, p) = (v.card_at.unwrap(), v.panel_at.unwrap());
                assert!(at.y >= 0 && at.y + at.height <= 860 && (scale > 1.5 || at.intersect(p).is_none()), "{at:?} {p:?}");
                assert!(v.list_buttons().iter().map(|b| b.id.as_str()).eq(["stop", "fold"]), "nothing to pause, and one way to go on");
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
                assert_eq!(v.click(Win::Card, done), Some(("r1".into(), "done".into())));
            }
        }
    }

    #[test]
    fn the_user_drags_a_card_away_also_to_another_screen() {
        for (name, monitors) in screens::desks::all() {
            for to in &monitors {
                let at = scene(&monitors, 0, Point { x: 5, y: 5 });
                let mut v = View::default();
                v.apply(Cmd::Status("handoff".into(), "Your turn".into(), String::new(), Value::Null), at.clone(), 0);
                v.apply(Cmd::Card(do_card(&["Sign in"])), at.clone(), 0);
                let before = v.card_at.unwrap();
                let grip = Point { x: before.x + 30, y: before.y + 20 };
                assert_eq!(v.click(Win::Card, Point { x: 30, y: 20 }), Some(("r1".into(), "drag".into())));
                v.apply(Cmd::Grab(Win::Card, grip), at.clone(), 0);
                assert!(v.is_held());
                assert_eq!(v.apply(Cmd::DragTo(Point { x: grip.x - 200, y: grip.y - 90 }), at.clone(), 0), [Op::Move(Win::Card, Point { x: before.x - 200, y: before.y - 90 })], "it follows the mouse");
                v.apply(Cmd::Drop(to.bounds.center()), at.clone(), 0);
                let r = v.card_at.unwrap();
                assert!(inside(r, to.work) && !v.is_held() && v.screen_of(Win::Card).scale == to.scale, "{name}: {r:?} on {}", to.name);
                // Let go outside of everything: on the nearest screen, all of it. New content stays there.
                v.apply(Cmd::Grab(Win::Card, r.center()), at.clone(), 0);
                v.apply(Cmd::Drop(Point { x: 50_000, y: 50_000 }), at.clone(), 0);
                assert!(monitors.iter().any(|m| inside(v.card_at.unwrap(), m.work)));
                v.apply(Cmd::Grab(Win::Card, r.center()), at.clone(), 0);
                v.apply(Cmd::LetGo, at.clone(), 0);
                assert!(!v.is_held() && monitors.iter().any(|m| inside(v.card_at.unwrap(), m.work)));
            }
        }
        assert!(View::default().apply(Cmd::Drop(Point { x: 1, y: 1 }), two(1.0), 0).is_empty());
    }

    #[test]
    fn many_answers_wrap_into_rows_and_each_can_be_clicked() {
        let choices = ["someone@example.com", "other@example.org", "另一个账号", "None of these"];
        let buttons: Vec<Value> = choices.iter().enumerate().map(|(i, c)| json!({ "id": format!("choice:{i}"), "label": c })).chain([json!({ "id": "stop", "label": "Stop" })]).collect();
        let mut v = working(1.0);
        v.apply(Cmd::Card(json!({ "card": "q", "kind": "answer", "title": "Which account?", "rows": [{ "style": "value", "text": "someone@example.com" }], "buttons": buttons })), two(1.0), 0);
        let at = v.card_at.unwrap();
        let boxes = v.card_buttons();
        for (i, b) in boxes.iter().enumerate() {
            assert!(b.rect.x + b.rect.width <= 480 && b.rect.y + b.rect.height <= at.height, "{:?}", b.rect);
            assert_eq!(v.click(Win::Card, b.rect.center()).unwrap().1, if i < 4 { format!("choice:{i}") } else { "stop".into() });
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
        assert_eq!(wrap("one two three", 80, ALL), ["one two", "three"]);
        assert_eq!(wrap("one two three four five six", 80, 2), ["one two", "three fo…"]);
        assert_eq!(wrap("输入密码，按回车", 70, ALL), ["输入密", "码，按回", "车"]);
        let path = wrap("C:/Users/someone/Local/page.html", 130, ALL);
        assert!(path.len() > 1 && path.concat() == "C:/Users/someone/Local/page.html" && path[..path.len() - 1].iter().all(|l| l.ends_with('/')), "{path:?}");
        for text in ["x".repeat(1500), "https://example.com/".repeat(60), "路径".repeat(500)] {
            let lines = wrap(&text, 90, ALL);
            assert!(lines.iter().all(|l| roomy(l) <= 90) && lines.concat() == text, "nothing is lost");
        }
        assert!(wrap("", 90, 3).is_empty());
    }

    #[test]
    fn a_countdown_repaints_until_another_card_replaces_it() {
        let mut v = View::default();
        assert!(v.apply(Cmd::Card(json!({ "card": "c", "deadline": 5000 })), two(1.0), 0).contains(&Op::Timer(Win::Card, 100)));
        assert_eq!(texts(&v.paint(Win::Card, 480, 136, 1500)), ["4"]);
        assert_eq!(v.timer(Win::Card, 1600), [Op::Repaint(Win::Card)]);
        assert!(v.apply(Cmd::Card(json!({ "card": "d" })), two(1.0), 0).contains(&Op::StopTimer(Win::Card)));
        assert_eq!(v.timer(Win::Card, 1700), [Op::StopTimer(Win::Card)]);
    }

    #[test]
    fn the_stop_key_is_always_there() {
        let mut v = working(1.0);
        assert_eq!(lines(&v, Win::Panel), ["Press Esc twice to stop at once", "Typing", "Pause", "Stop"], "the bar: what it does now and the emergency key");
        v.apply(Cmd::Fold, two(1.0), 0);
        assert_eq!(lines(&v, Win::Panel), ["Press Esc twice to stop at once", "PKM is working", "Tidy the notes", "Opened Notepad", "Saved the file", "Typing", "Save again", "Pause", "Stop"]);
        v.apply(Cmd::Status("paused".into(), "PKM paused".into(), "Tidy".into(), Value::Null), two(1.0), 0);
        assert!(lines(&v, Win::Panel)[..2] == ["Press Esc twice to stop at once", "PKM paused"] && lines(&v, Win::Panel).contains(&"Resume".into()));
        v.apply(Cmd::Fold, two(1.0), 0);
        for empty in [json!({}), json!({ "stop": "  ", "steps": [{ "state": "now", "text": "" }] })] {
            v.apply(Cmd::Panel(empty), two(1.0), 0);
            assert_eq!(lines(&v, Win::Panel)[..2], ["Esc Esc to stop", "PKM paused · Tidy"]);
        }
        for dock in Dock::ALL {
            for (expanded, squeezed) in [(false, false), (true, false), (false, true), (true, true)] {
                v.place = Place { dock, expanded: Some(expanded), squeezed, ..Place::default() };
                v.arrange();
                assert!(lines(&v, if squeezed { Win::Strip } else { Win::Panel })[0].contains("Esc"), "{dock:?}");
            }
        }
    }

    #[test]
    fn the_list_shows_every_step_whole_and_scrolls() {
        let long = "Open the local test page C:/Users/someone/AppData/Local/Temp/pkm-desktop-screens/pkm-desktop-test.html in a new window of Microsoft Edge";
        let all: Vec<Value> = (1..60).map(|i| json!({ "state": if i % 7 == 0 { "failed" } else { "done" }, "text": format!("Step {i}: {long}") })).chain([json!({ "state": "now", "text": "The current step" }), json!({ "state": "next", "text": "x".repeat(300) })]).collect();
        for (name, monitors) in screens::desks::all().into_iter().filter(|(_, m)| m.len() > 1) {
            for m in &monitors {
                for dock in Dock::ALL {
                    let at = scene(&monitors, 0, Point { x: 5, y: 5 });
                    let mut v = View::default();
                    v.apply(Cmd::Status("working".into(), "PKM is working".into(), String::new(), Value::Null), at.clone(), 0);
                    v.apply(Cmd::Panel(json!({ "stop": "Press Esc twice to stop", "title": long, "steps": all })), at.clone(), 0);
                    v.place = Place { dock, expanded: Some(true), screen: Some(m.name.clone()), ..Place::default() };
                    v.arrange();
                    let r = v.panel_at.unwrap();
                    assert!(inside(r, m.work) && r.height <= m_screen(m).px(530), "{name} {dock:?}: {r:?}");
                    let shown = |v: &View| lines(v, Win::Panel).join(" ");
                    assert!(shown(&v).contains("The current step"), "{name} {dock:?}: it opens at the current step");
                    // From the top to the end every line comes by, none is cut.
                    v.apply(Cmd::Wheel(Win::Panel, -9999), at.clone(), 0);
                    assert!(v.row == Some(0) && shown(&v).contains("PKM is working"));
                    let (mut seen, rows) = (Vec::new(), v.body());
                    while seen.len() < rows.len() {
                        let first = v.first_row() as usize;
                        seen.extend(rows[seen.len()..(first + v.step_rows() as usize)].iter().map(|r| r.text.clone()));
                        v.apply(Cmd::Wheel(Win::Panel, v.step_rows()), at.clone(), 0);
                    }
                    assert!(seen.iter().all(|l| !l.contains('…') && roomy(l) <= v.place.width(&m_screen(m), Look::List)));
                    assert_eq!(seen.concat().replace(' ', "").matches("pkm-desktop-test.html").count(), 59, "{name} {dock:?}");
                    // The buttons are inside and can be clicked; the arrows scroll.
                    for b in v.list_buttons() {
                        let b_at = scaled(b.rect, &m_screen(m));
                        assert!(b_at.x >= 0 && b_at.y >= 0 && b_at.x + b_at.width <= r.width && b_at.y + b_at.height <= r.height, "{name} {dock:?} {}: {b_at:?} in {r:?}", b.id);
                        assert_eq!(v.click(Win::Panel, b_at.center()), Some(("status".into(), b.id)));
                    }
                    assert_eq!(v.click(Win::Panel, Point { x: m_screen(m).px(12), y: m_screen(m).px(20) }), Some(("status".into(), "drag".into())), "the head");
                    assert_eq!(v.click(Win::Panel, Point { x: m_screen(m).px(60), y: m_screen(m).px(HEAD + 30) }), Some(("status".into(), "drag".into())), "anywhere beside the buttons");
                }
            }
        }
    }

    fn m_screen(m: &Monitor) -> Screen {
        Screen { bounds: m.bounds, work: m.work, scale: m.scale }
    }

    #[test]
    fn what_it_cost_and_the_model_stay_at_the_top_however_many_steps_there_are() {
        let usage = "8.9 of 20 credits · Some Model 5 · 19 of 40 pictures · 2:41";
        let goal = "Open the drawing, look at the part from the front, from the side and from above, and write down how wide, how high and how deep each of its five plates is, then close it again without saving";
        for (scale, one) in [(1.0, false), (1.5, false), (2.0, false), (1.0, true), (1.5, true)] {
            let at: Scene = if one { screen(scale).into() } else { two(scale) };
            for steps in [3, 40, 390] {
                let mut v = View::default();
                v.apply(Cmd::Status("working".into(), "PKM is working".into(), String::new(), Value::Null), at.clone(), 0);
                let all: Vec<Value> = (1..steps).map(|i| json!({ "state": "done", "text": format!("Step {i}") })).chain([json!({ "state": "now", "text": "The current step" })]).collect();
                v.apply(Cmd::Panel(json!({ "stop": "Press Esc twice to stop", "title": goal, "usage": usage, "sees": "Sees only: someprogram", "steps": all })), at.clone(), 0);
                let win = if one { Win::Strip } else { Win::Panel };
                let shows = |v: &View, t: &str| lines(v, win).join(" ").contains(t);
                assert!(shows(&v, "The current step"), "{scale} {one} {steps}: the newest step");
                for by in [-999, 1, 7, 999] {
                    v.apply(Cmd::Wheel(Win::Panel, by), at.clone(), 0);
                    assert!(["8.9 of 20 credits", "Some Model 5", "19 of 40 pictures", "2:41"].iter().all(|t| shows(&v, t)), "{scale} {one} {steps} {by}: {:?}", lines(&v, win));
                }
                assert!(!shows(&v, "without saving"), "the task is one line");
                assert!(lines(&v, win).iter().any(|l| l.contains("19 of 40 pictures")), "broken between its parts");
                if !one {
                    let b = v.list_buttons().into_iter().find(|b| b.id == "goal").expect("a way to read all of it");
                    let screen = v.list_on().screen;
                    assert_eq!(v.click(win, scaled(b.rect, &screen).center()).map(|c| c.1).as_deref(), Some("goal"));
                    v.apply(Cmd::Goal, at.clone(), 0);
                    assert!(shows(&v, "without saving") && shows(&v, "8.9 of 20 credits"));
                    v.apply(Cmd::Goal, at.clone(), 0);
                }
                // Folded to the bar, or closed: there, too.
                v.apply(Cmd::Fold, at.clone(), 0);
                assert!(shows(&v, "8.9 of 20 credits") && shows(&v, "The current step"), "{scale} {one}: {:?}", lines(&v, win));
            }
        }
    }

    #[test]
    fn a_long_path_shows_its_end_in_the_one_line() {
        let mut v = working(1.0);
        v.apply(Cmd::Panel(json!({ "stop": "Press Esc twice to stop", "steps": [{ "state": "now", "text": "Open the page C:/Users/someone/Local/pkm-desktop-test.html" }] })), two(1.0), 0);
        assert_eq!(lines(&v, Win::Panel)[1], "Open the page …/pkm-desktop-test.html");
    }

    #[test]
    fn the_user_drags_the_list_anywhere_on_any_screen_and_makes_it_larger_and_it_stays() {
        for (name, monitors) in screens::desks::all().into_iter().filter(|(_, m)| m.len() > 1) {
            for to in &monitors {
                let at = scene(&monitors, 0, Point { x: 5, y: 5 });
                let mut v = View::default();
                v.apply(Cmd::Status("working".into(), "PKM is working".into(), "Tidy".into(), Value::Null), at.clone(), 0);
                v.apply(Cmd::Panel(steps()), at.clone(), 0);
                assert_eq!(v.list_look(), Look::List, "{name}: open without a click");
                let from = v.panel_at.unwrap();
                // From anywhere that is no button, also in the middle of the rows.
                let grip = Point { x: from.x + from.width / 2, y: from.y + from.height / 3 };
                assert_eq!(v.click(Win::Panel, Point { x: from.width / 2, y: from.height / 3 }).map(|c| c.1).as_deref(), Some("drag"));
                v.apply(Cmd::Grab(Win::Panel, grip), at.clone(), 0);
                let end = Point { x: to.work.x + to.work.width / 2, y: to.work.y + to.work.height / 3 };
                assert_eq!(v.apply(Cmd::DragTo(end), at.clone(), 0), [Op::Move(Win::Panel, Point { x: end.x - from.width / 2, y: end.y - from.height / 3 })], "it goes along");
                assert!(v.make_way(&[from.center()], at.clone(), 99_000).is_empty(), "not away from under the user's hand");
                v.apply(Cmd::Drop(end), at.clone(), 0);
                let r = v.panel_at.unwrap();
                assert!(inside(r, to.work) && v.list_on().name == to.name, "{name}: {r:?} on {}", to.name);
                // Larger by its corner.
                let corner = Point { x: r.x + r.width - 4, y: r.y + r.height - 4 };
                v.apply(Cmd::Grab(Win::Panel, corner), at.clone(), 0);
                let px = |n| m_screen(to).px(n);
                v.apply(Cmd::DragTo(Point { x: r.x + r.width + px(40), y: r.y + r.height + px(60) }), at.clone(), 0);
                v.apply(Cmd::Drop(Point { x: r.x + r.width + px(40), y: r.y + r.height + px(60) }), at.clone(), 0);
                let large = v.panel_at.unwrap();
                assert!(large.width > r.width && large.height > r.height && inside(large, to.work), "{name}: {r:?} {large:?}");
                // The next task finds it there, and so large.
                let kept = v.place_value();
                let mut next = View::default();
                next.apply(Cmd::Places(json!({ (kept["layout"].as_str().unwrap()): kept["place"] })), at.clone(), 0);
                next.apply(Cmd::Status("working".into(), "w".into(), String::new(), Value::Null), at.clone(), 0);
                next.apply(Cmd::Panel(steps()), at.clone(), 0);
                assert_eq!(next.panel_at, v.panel_at, "{name}");
            }
        }
    }

    #[test]
    fn the_list_leaves_the_place_in_the_page_where_pkm_works_and_does_not_jump_back() {
        let one: Scene = screen(1.0).into();
        let mut v = View::default();
        v.apply(Cmd::Status("working".into(), "PKM is working".into(), "Lists".into(), Value::Null), one.clone(), 0);
        v.apply(Cmd::Quiet(true), one.clone(), 0);
        v.apply(Cmd::Page(Some(one.spots[0].screen.work)), one.clone(), 0);
        v.apply(Cmd::Panel(steps()), one.clone(), 0);
        let (at, w) = (v.panel_at.unwrap(), one.spots[0].screen.work);
        v.make_way(&[Point { x: w.x + 100, y: w.y + 100 }], one.clone(), 100);
        assert_eq!(v.panel_at, Some(at), "nothing is under it");
        v.make_way(&[at.center()], one.clone(), 200);
        let there = v.panel_at.unwrap();
        assert!(there.x < at.x && !there.contains(at.center()) && v.list_look() == Look::List);
        v.apply(Cmd::Back, one.clone(), 300);
        v.apply(Cmd::Panel(steps()), one.clone(), 300);
        assert_eq!(v.panel_at, Some(there));
    }

    #[test]
    fn a_job_in_a_page_has_its_list_open_beside_it_else_on_the_other_screen_and_folded_only_by_the_user() {
        let page_of = |w: Rect, part: f64| Rect { x: w.x + w.width - (w.width as f64 * part) as i32, y: w.y, width: (w.width as f64 * part) as i32, height: w.height };
        for (name, monitors) in screens::desks::all() {
            for (i, m) in monitors.iter().enumerate() {
                for (agent, part) in (0..monitors.len()).flat_map(|a| [(a, 0.5), (a, 1.0)]) {
                    // Whoever asked for the job and wherever he clicked Allow: only the page's place counts.
                    let at = scene(&monitors, agent, m.bounds.center());
                    let page = page_of(m.work, part);
                    let mut v = View::default();
                    v.apply(Cmd::Status("working".into(), "PKM is working".into(), "Lists".into(), Value::Null), at.clone(), 0);
                    v.apply(Cmd::Quiet(true), at.clone(), 0);
                    v.apply(Cmd::Page(Some(page)), at.clone(), 0);
                    v.apply(Cmd::Panel(json!({ "stop": "Only Stop ends this", "title": "Lists", "short": "3 of 45 · south", "steps": steps()["steps"] })), at.clone(), 0);
                    let r = v.panel_at.unwrap();
                    assert!(v.list_look() == Look::List && inside(r, v.list_on().screen.work), "{name}: {r:?}");
                    let room = m.work.width - page.width >= m_screen(m).px(380 + 2 * GAP);
                    if room { assert!(v.list_on().name == m.name && r.intersect(page).is_none(), "{name}: beside the page"); }
                    else if monitors.len() > 1 { assert!(v.list_on().name != monitors[i].name, "{name}: on the other screen"); }
                    else { assert!(r.y > m.work.y + m.work.height / 5 || m.work.height < 900, "{name}: not over the tabs: {r:?}"); }
                    // A question unfolds what the user folded, and only then.
                    v.apply(Cmd::Fold, at.clone(), 0);
                    assert_eq!(v.list_look(), Look::Line, "{name}");
                    assert!(lines(&v, Win::Panel).contains(&"3 of 45 · south".to_string()), "the bar says how far it is");
                    v.apply(Cmd::Status("confirm".into(), "PKM waits for you".into(), "Lists".into(), Value::Null), at.clone(), 0);
                    assert_eq!(v.list_look(), Look::List, "{name}: it waits for him");
                    v.apply(Cmd::Status("working".into(), "PKM is working".into(), "Lists".into(), Value::Null), at.clone(), 0);
                    assert_eq!(v.list_look(), Look::Line, "{name}: as he had it");
                    // It is over: the result stays, with a way to close it.
                    v.apply(Cmd::Status("ended".into(), "Done".into(), "Lists".into(), json!({ "close": "Close" })), at.clone(), 0);
                    assert_eq!(v.list_buttons().iter().map(|b| b.id.as_str()).collect::<Vec<_>>(), ["close"], "{name}");
                }
            }
        }
    }

    /// His screen, 2027-01-01: three buttons without the question they belong to, and "Looking at the screen" for 45 s.
    #[test]
    fn a_question_is_read_also_when_the_state_comes_after_it_and_in_the_folded_bar() {
        let monitors = screens::desks::all().into_iter().map(|d| d.1).find(|m| m.len() > 1).unwrap();
        let at = scene(&monitors, 0, monitors[0].bounds.center());
        let mut v = View::default();
        let status = |v: &mut View, s: &str| v.apply(Cmd::Status(s.into(), "PKM".into(), "Draw".into(), Value::Null), at.clone(), 0);
        let panel = |v: &mut View, asks: &str| v.apply(Cmd::Panel(json!({ "stop": "Stop", "title": "Draw", "steps": [], "trail": { "now": "Your turn", "sum": "0:37", "asks": asks } })), at.clone(), 0);
        status(&mut v, "working");
        panel(&mut v, "");
        let asked = |v: &View| lines(v, Win::Panel).iter().any(|l| l.contains("Is it this picture?"));
        panel(&mut v, "Is it this picture?");
        assert!(v.list_look() == Look::List && asked(&v), "in a list that is open and short: {:?}", lines(&v, Win::Panel));
        panel(&mut v, "");
        v.apply(Cmd::Fold, at.clone(), 0);
        status(&mut v, "confirm");
        panel(&mut v, "Is it this picture?");
        status(&mut v, "working");
        assert!(v.open() && asked(&v), "the question came before the state: {:?}", lines(&v, Win::Panel));
        v.apply(Cmd::Fold, at.clone(), 0);
        assert!(!v.open() && asked(&v), "he folds it all the same: {:?}", lines(&v, Win::Panel));
        panel(&mut v, "");
        assert!(lines(&v, Win::Panel).iter().any(|l| l.contains("0:37")));
    }

    #[test]
    fn its_place_is_kept_for_each_set_of_screens() {
        let both = screens::desks::all().remove(1).1;
        let one = &both[..1];
        let (two, single) = (|| scene(&both, 0, Point { x: 5, y: 5 }), || scene(one, 0, Point { x: 5, y: 5 }));
        let mut v = View::default();
        v.apply(Cmd::Status("working".into(), "w".into(), String::new(), Value::Null), two(), 0);
        v.apply(Cmd::Grab(Win::Panel, Point { x: 0, y: 0 }), two(), 0);
        v.apply(Cmd::Drop(Point { x: 3830, y: 500 }), two(), 0);
        assert_eq!(v.list_look(), Look::List, "on a screen of its own it shows everything");
        v.apply(Cmd::Fold, two(), 0);
        let kept = v.place_value();
        // The screen it is docked to is unplugged: it floats on what is left.
        v.apply(Cmd::Screen, single(), 0);
        assert!(inside(v.list_rect(Look::Float), one[0].work) && v.list_look() == Look::Float && v.away().is_empty());
        let r = v.panel_at.unwrap();
        v.apply(Cmd::Grab(Win::Panel, Point { x: r.x + 5, y: r.y + 5 }), single(), 0);
        v.apply(Cmd::Drop(Point { x: 105, y: 205 }), single(), 0);
        v.apply(Cmd::Veil, single(), 0);
        v.apply(Cmd::Screen, two(), 0);
        assert_eq!(v.place_value(), kept, "plugged in again: as it was there");
        v.apply(Cmd::Screen, single(), 0);
        assert!((v.panel_at.unwrap().x - 100).abs() <= 1 && (v.panel_at.unwrap().y - 200).abs() <= 1 && v.place.veil == 1);
        // From PKM's store, for the next task.
        let mut next = View::default();
        next.apply(Cmd::Status("working".into(), "w".into(), String::new(), Value::Null), two(), 0);
        next.apply(Cmd::Places(json!({ (kept["layout"].as_str().unwrap()): kept["place"], "other": { "dock": "?" }, "odd": 5 })), two(), 0);
        assert_eq!((next.place_value(), next.list_look()), (kept, Look::Line));
    }

    #[test]
    fn untouched_it_moves_out_of_the_agents_way_but_not_from_an_open_card() {
        let mut v = working(1.0);
        let at = v.panel_at.unwrap();
        let ops = v.make_way(&[at.center()], two(1.0), 5000);
        assert_eq!(ops, vec![Op::Hide(Win::Strip), Op::Layer(Win::Panel)]);
        assert!(at.x > 800 && v.panel_at.unwrap().x < 100, "from one corner to the other");
        // While a card asks the user something, nothing moves away under their mouse.
        v.apply(Cmd::Card(json!({ "card": "c", "lines": [] })), two(1.0), 0);
        assert!(v.make_way(&[v.panel_at.unwrap().center()], two(1.0), 9000).is_empty());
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
    fn cards_come_where_the_user_looks_and_the_list_is_not_on_the_agents_screen() {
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
                        let main = monitors.iter().position(|m| Some(m) == screens::primary(&monitors)).unwrap();
                        let list = if monitors.len() == 1 || main != agent { main } else { usize::from(agent == 0) };
                        assert!(inside(panel, monitors[list].work) && card.intersect(panel).is_none(), "{name}: {panel:?} {card:?}");
                        // Letters and buttons follow the scale of the card's own screen.
                        assert_eq!(v.screen_of(Win::Card).scale, monitors[eyes].scale);
                        let button = v.card_buttons().into_iter().next_back().unwrap();
                        assert_eq!(v.click(Win::Card, scaled(button.rect, &v.card_on.screen).center()).map(|c| c.1), Some(button.id));
                    }
                    let away = v.away();
                    assert_eq!(away.len(), monitors.len() - 1, "{name}: one line on each other screen, none with one screen");
                    for (i, (spot, text)) in away.iter().enumerate() {
                        assert!(text.contains(if spot.number == monitors[agent].number { "working here".to_string() } else { format!("screen {}", agent + 1) }.as_str()) && text.contains("Esc twice"), "{text}");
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
        assert_eq!((v.list_on().number, v.away()[1].0.number, v.away()[1].1.as_str()), (screens::primary(&monitors).unwrap().number, 3, "PKM is working here · Press Esc twice to stop"));
        assert_eq!(v.away()[0].1, "PKM 正在屏幕 3 (右) 上操作 · 连按两次 Esc 停止");
        v.apply(Cmd::Status("paused".into(), String::new(), String::new(), Value::Null), at.clone(), 0);
        assert!(v.away()[0].1.contains("等你"));
        v.apply(Cmd::Status("working".into(), "w".into(), "t".into(), Value::Null), at.clone(), 0);
        assert_eq!(v.apply(Cmd::Opening(true), at.clone(), 0)[0], Op::Layer(Win::Away(0)));
        assert_eq!(v.away()[0].1, "PKM opens a window and brings it to screen 3 (右) · Press Esc twice to stop");
        assert!(v.apply(Cmd::Opening(true), at.clone(), 0).is_empty());
        v.apply(Cmd::Opening(false), at.clone(), 0);
        let line = View::away_rect(v.away()[0].0, &v.away()[0].1);
        v.pointed(Point { x: 9000, y: 9000 });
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
            let (_, b) = (v.card_at.unwrap(), v.request().unwrap().buttons.into_iter().find(|b| b.id == id).unwrap());
            let (_, hit) = v.click(Win::Card, scaled(b.rect, &v.card_on.screen).center()).unwrap();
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
        assert_eq!(v.click(Win::Card, on), Some(("r1".into(), "copy".into())));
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
        assert_eq!(v.point(a, None, true, at(), 0), (Vec::new(), 0), "no task, no pointer");
        v.apply(Cmd::Status("working".into(), String::new(), String::new(), Value::Null), at(), 0);
        assert_eq!(v.point(a, None, true, at(), 1000).1, 0, "it appears at its first target");
        let (ops, ms) = v.point(b, None, true, at(), 2000);
        assert!((250..=400).contains(&ms) && ops.contains(&Op::Timer(Win::Pointer, 15)));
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
        assert_eq!((scale, r.x + (mark::TIP as f64 * scale) as i32, r.y + (mark::TIP as f64 * scale) as i32), (1.5, b.x, b.y));
        assert!(ink.iter().any(|i| matches!(i, Ink::Arrow { x: mark::TIP, y: mark::TIP, .. })) && v.ink(Win::Mark).is_none());
        v.apply(Cmd::Act(Act::Click { button: super::super::Button::Left, count: 1 }, 0), at(), 2400);
        // The click stays marked for a second, at its place, also when the pointer goes on.
        let ring = |v: &View| v.ink(Win::Mark).filter(|(r, ink, _)| r.contains(b) && ink.iter().any(|i| matches!(i, Ink::Ring { .. }))).is_some();
        assert!(ring(&v));
        v.timer(Win::Mark, 2400 + mark::MARK_MS - 1);
        assert!(ring(&v));
        assert!(v.timer(Win::Mark, 2400 + mark::MARK_MS + FADE_MS).contains(&Op::Hide(Win::Mark)) && !ring(&v));
        assert!(v.timer(Win::Pointer, 5000).is_empty(), "it rests");
        v.timer(Win::Pointer, 2400 + REST_MS + FADE_MS / 2);
        assert!(v.ink(Win::Pointer).unwrap().1.iter().any(|i| matches!(i, Ink::Arrow { alpha, .. } if *alpha < 0.9)));
        assert!(v.timer(Win::Pointer, 2400 + REST_MS + FADE_MS).contains(&Op::Hide(Win::Pointer)) && v.ink(Win::Pointer).is_none());
        // Animations off: it is there at once, and gone at once.
        assert_eq!(v.point(a, None, true, at(), 19_000).1, 0);
        assert_eq!(v.point(b, Some(mark::quick_row(40)), true, at(), 19_600).1, mark::LEAST_MS, "in a quick row it glides quickly, but it does");
        v.point(a, None, false, at(), 20_000);
        assert_eq!(v.point(b, None, false, at(), 20_100).1, 0);
        assert!(v.arrow.now(20_100) == b && v.timer(Win::Pointer, 20_100 + REST_MS).contains(&Op::Hide(Win::Pointer)));
        v.point(a, None, true, at(), 30_000);
        assert!(v.apply(Cmd::NoPointer, at(), 30_010).contains(&Op::Hide(Win::Pointer)), "the user does a step");
        assert!(v.hits().iter().all(|r| r.width > 0) && v.whereabouts()["pointer"].is_null());
    }

    #[test]
    fn a_card_and_the_list_do_not_overlap_whichever_comes_first() {
        for scale in [1.0, 1.5, 2.0] {
            for (card_first, dock, open) in [true, false].into_iter().flat_map(|f| Dock::ALL.into_iter().flat_map(move |d| [(f, d, false), (f, d, true)])) {
                let mut v = View { place: Place { dock, expanded: Some(open), ..Place::default() }, ..View::default() };
                let card = |v: &mut View| drop(v.apply(Cmd::Card(grant("Tidy the notes")), two(scale), 0));
                if card_first { card(&mut v); }
                let opened = v.card_at;
                v.apply(Cmd::Status("working".into(), "?".into(), String::new(), Value::Null), two(scale), 0);
                v.apply(Cmd::Panel(steps()), two(scale), 0);
                if card_first { assert_eq!(v.card_at, opened, "the card does not move under the user's mouse"); } else { card(&mut v); }
                let (c, p) = (v.card_at.unwrap(), v.panel_at.unwrap());
                // Both do not fit on a small screen; the card is in front.
                assert!(scale > 1.0 || p.intersect(c).is_none(), "{scale} {dock:?} {open}: {c:?} {p:?}");
                v.apply(Cmd::HideCard("*".into()), two(scale), 0);
                assert_eq!(v.list_look(), if open { Look::List } else { Look::Line });
            }
        }
    }

    /// One screen, with steps.
    fn floating(scale: f64) -> View {
        let mut v = View::default();
        v.apply(Cmd::Status("working".into(), "PKM is working".into(), "Tidy".into(), Value::Null), screen(scale), 0);
        v.apply(Cmd::Panel(steps()), screen(scale), 0);
        v
    }

    #[test]
    fn with_one_screen_it_floats_a_small_handle_takes_the_mouse_and_the_rest_lets_clicks_through() {
        for scale in [1.0, 1.5, 2.0] {
            let mut v = floating(scale);
            let work = screen(scale).work;
            assert!(lines(&v, Win::Strip).contains(&"Save again".into()), "open without a click");
            v.apply(Cmd::Fold, screen(scale), 0);
            assert_eq!(lines(&v, Win::Strip), ["Press Esc twice to stop at once", "Tidy the notes", "Typing"]);
            let (says, handle) = (v.ink(Win::Strip).unwrap().0, v.ink(Win::Panel).unwrap().0);
            assert!(inside(says, work) && inside(handle, work) && says.y + says.height == handle.y, "what it says stands above its buttons in the lower half");
            assert_eq!(v.hits(), [handle], "only the handle takes clicks");
            assert!(handle.height * 2 <= says.height * 3 && v.away().is_empty());
            for state in ["working", "waiting", "paused"] {
                v.apply(Cmd::Status(state.into(), "PKM".into(), String::new(), Value::Null), screen(scale), 0);
                for b in v.list_buttons() {
                    let at = scaled(b.rect, &screen(scale));
                    assert!(at.x >= 0 && at.x + at.width <= handle.width && at.y + at.height <= handle.height, "{state} {}: {at:?} in {handle:?}", b.id);
                    assert_eq!(v.click(Win::Panel, at.center()).map(|c| c.1), Some(b.id));
                }
            }
            assert_eq!(v.click(Win::Panel, Point { x: 5, y: 5 }).map(|c| c.1).as_deref(), Some("drag"));
            v.apply(Cmd::Status("working".into(), "PKM is working".into(), String::new(), Value::Null), screen(scale), 0);
            v.apply(Cmd::Fold, screen(scale), 0);
            let open = lines(&v, Win::Strip);
            assert!(["Tidy the notes", "Saved the file", "Typing", "Save again"].iter().all(|t| open.iter().any(|l| l == t)), "{open:?}");
            assert!(inside(v.list_rect(Look::Float), work) && v.list_rect(Look::Float).height <= work.height / 2);
        }
        // Many steps: as much as fits, the current one in view; the wheel over the handle scrolls.
        let mut v = floating(1.0);
        let all: Vec<Value> = (1..60).map(|i| json!({ "state": "done", "text": format!("Step {i}") })).chain([json!({ "state": "now", "text": "The current step" })]).collect();
        v.apply(Cmd::Panel(json!({ "stop": "Press Esc twice to stop", "title": "43 files", "steps": all })), screen(1.0), 0);
        assert!(lines(&v, Win::Strip).contains(&"The current step".into()));
        v.apply(Cmd::Wheel(Win::Panel, -99), screen(1.0), 0);
        assert!(lines(&v, Win::Strip).contains(&"43 files".into()));
    }

    #[test]
    fn the_floating_list_leaves_what_pkm_presses_the_users_pointer_and_a_card() {
        let mut v = floating(1.0);
        let home = v.list_rect(Look::Float);
        assert!(v.make_way(&[Point { x: 300, y: 300 }], screen(1.0), 0).is_empty());
        assert!(!v.make_way(&[home.center()], screen(1.0), 0).is_empty());
        let aside = v.list_rect(Look::Float);
        assert!(aside.intersect(home).is_none() && v.ink(Win::Strip).is_some());
        v.apply(Cmd::Back, screen(1.0), 0);
        assert_eq!(v.list_rect(Look::Float), aside, "it does not jump back between two clicks");
        v.make_way(&[Point { x: 700, y: 300 }], screen(1.0), 0);
        assert_eq!(v.list_rect(Look::Float), home);
        // The user's pointer rests on what it says.
        let over = Point { x: home.center().x, y: home.y + 20 };
        assert!(v.pointed(Point { x: 10, y: 10 }).is_empty());
        assert_eq!(v.pointed(over), [Op::Timer(Win::Strip, ASIDE_MS)]);
        assert_eq!(v.pointed(Point { x: home.x + 20, y: home.y + home.height - 10 }), [Op::StopTimer(Win::Strip)], "on the way to its buttons");
        v.pointed(over);
        assert!(v.timer(Win::Strip, 0).contains(&Op::Layer(Win::Strip)) && v.list_rect(Look::Float) == aside);
        assert_eq!(v.pointed(Point { x: 10, y: 10 }), [Op::Timer(Win::Strip, HOME_MS)]);
        v.timer(Win::Strip, 0);
        assert_eq!(v.list_rect(Look::Float), home);
        // A card on its place, wherever the user put it.
        for (x, y) in [(1.0, 1.0), (0.5, 0.3), (0.5, 0.0), (0.0, 0.5)] {
            let mut v = floating(1.0);
            v.place.float = Some((x, y));
            v.arrange();
            v.apply(Cmd::Card(grant("Tidy the notes")), screen(1.0), 0);
            assert!(v.list_look() == Look::Strip || v.list_rect(Look::Float).intersect(v.card_at.unwrap()).is_none(), "{x} {y}");
            v.apply(Cmd::HideCard("*".into()), screen(1.0), 0);
            assert_eq!(v.place.aside, None);
        }
        // Taken by its handle both parts go along; its place is kept.
        let (from, says) = (v.panel_at.unwrap(), v.float_says().unwrap().height);
        v.apply(Cmd::Grab(Win::Panel, Point { x: from.x + 6, y: from.y + 6 }), screen(1.0), 0);
        let ops = v.apply(Cmd::DragTo(Point { x: 206, y: 306 }), screen(1.0), 0);
        assert_eq!(ops, [Op::Move(Win::Panel, Point { x: 200, y: 300 }), Op::Move(Win::Strip, Point { x: 200, y: 300 - says })]);
        v.apply(Cmd::Panel(steps()), screen(1.0), 0);
        assert_eq!(v.panel_at.map(|r| (r.x, r.y)), Some((200, 300)), "a new step does not pull it out of the hand");
        v.apply(Cmd::Drop(Point { x: 206, y: 306 }), screen(1.0), 0);
        assert_eq!(v.panel_at.map(|r| (r.x, r.y)), Some((200, 300)));
        assert!(v.place_value()["place"]["float"].is_array());
    }

    #[test]
    fn a_table_never_cuts_what_is_short_and_a_review_stands_at_the_list() {
        assert_eq!(shares(vec![200, 900, 70, 60], 566), [200, 236, 70, 60]);
        assert_eq!(shares(vec![100, 100], 566), [100, 100]);
        let rows: Vec<Value> = (0..43).map(|i| json!([format!("Mid-West_{i}"), format!("C:\\Users\\me\\Some folder\\Mid-West_{i}.tsv"), "510747", "3"])).collect();
        for scale in [1.0, 1.5] {
            let mut v = View::default();
            v.apply(Cmd::Card(json!({ "card": "grant", "title": "Let PKM do this?", "rows": [{ "style": "table", "columns": ["43 rows", "file", "group", "readers"], "rows": rows }], "buttons": [{ "id": "allow", "label": "Allow" }] })), screen(scale), 0);
            let at = v.card_at.unwrap();
            let seen = |v: &View| texts(&v.paint(Win::Card, at.width, at.height, 0)).into_iter().map(str::to_string).collect::<Vec<_>>();
            assert!(["510747", "readers", "group", "3", "Mid-West_0"].iter().all(|t| seen(&v).iter().any(|s| s == t)), "{:?}", seen(&v));
            // All of it can be read.
            for _ in 0..43 { v.apply(Cmd::Wheel(Win::Card, 1), screen(scale), 0); }
            assert!(seen(&v).contains(&"Mid-West_42".into()) && v.copy_text().contains("C:\\Users\\me\\Some folder\\Mid-West_7.tsv\t510747"));
            // What is about to be sent: at the list, not over it, and every value whole.
            let mut v = floating(scale);
            v.apply(Cmd::Card(json!({ "card": "c", "with": "list", "title": "Is this right?", "rows": [{ "style": "pair", "text": "Task group", "value": "Address List EN - Default (510747)" }, { "style": "pair", "text": "Readers", "value": "3" }], "buttons": [{ "id": "proceed", "label": "OK, Submit" }] })), screen(scale), 0);
            let (card, list) = (v.card_at.unwrap(), v.list_rect(Look::Float));
            assert!(inside(card, screen(scale).work) && card.intersect(list).is_none() && card.x + card.width == list.x + list.width, "{card:?} {list:?}");
            assert!(v.copy_text().contains("Task group: Address List EN - Default (510747)\r\nReaders: 3"));
            // With two screens it is on the list's.
            let mut v = working(scale);
            v.apply(Cmd::Card(json!({ "card": "c", "with": "list", "title": "?" })), Scene { eyes: 1, ..two(scale) }, 0);
            assert_eq!(v.card_on.name, "a");
        }
        let mut v = floating(1.0);
        let ops = v.apply(Cmd::Quiet(true), screen(1.0), 0);
        assert!(ops.contains(&Op::Hide(Win::Edge(0))) && v.whereabouts()["edge"].is_null(), "in Real Browser the screen is the user's");
    }

    #[test]
    fn the_floating_list_is_readable_with_every_transparency() {
        for (veil, open) in (0..VEILS.len()).flat_map(|n| [(n, false), (n, true)]) {
            let mut v = floating(1.0);
            (v.place.veil, v.place.expanded) = (veil, Some(open));
            v.arrange();
            for win in [Win::Strip, Win::Panel] {
                let (at, ink, _) = v.ink(win).unwrap();
                for (color, worst) in worst_contrast(at.width, at.height, 1.0, &ink, &[0.0, 64.0, 128.0, 192.0, 255.0]) {
                    assert!(worst >= 4.5, "{win:?} {} {color:06X} has only {worst:.2}:1", VEILS[veil]);
                }
            }
        }
    }

    /// At least 4.5:1 (WCAG AA), measured on the finished picture over a white, a black and grey screens.
    #[test]
    fn every_text_is_readable_on_any_background() {
        for (state, scale, dock, look) in [("working", 1.0, Dock::Left, Look::Line), ("working", 1.5, Dock::Left, Look::List), ("paused", 1.0, Dock::Right, Look::Line), ("paused", 2.0, Dock::Right, Look::List), ("working", 1.0, Dock::Left, Look::Strip)] {
            let mut v = working(scale);
            v.place = Place { dock, expanded: Some(look == Look::List), squeezed: look == Look::Strip, ..Place::default() };
            v.apply(Cmd::Status(state.into(), "PKM".into(), String::new(), Value::Null), two(scale), 0);
            let win = if look == Look::Strip { Win::Strip } else { Win::Panel };
            let (at, ink, _) = v.ink(win).unwrap();
            for (color, worst) in worst_contrast(at.width, at.height, scale, &ink, &[0.0, 64.0, 128.0, 192.0, 255.0]) {
                println!("{state} ×{scale} {dock:?} {look:?} {color:06X}: {worst:.1}");
                assert!(worst >= 4.5, "{state} {dock:?} {look:?} ×{scale}: {color:06X} has only {worst:.2}:1");
            }
        }
    }

    #[test]
    fn the_list_has_the_page_in_small_and_buttons_for_how_it_goes() {
        let picture = std::sync::Arc::new(ink::Picture { width: 400, height: 250, rgb: [200, 60, 0].repeat(400 * 250) });
        let steps = json!({ "stop": "Only Stop ends this", "title": "Parcels: 2 of 5", "steps": [{ "state": "done", "text": "north" }, { "state": "now", "text": "Fill in “Drivers”: 3" }, { "state": "next", "text": "Click “Submit”" }],
            "tools": [{ "id": "show", "label": "Show the page" }, { "id": "slower", "label": "Slower" }, { "id": "step", "label": "Step by step" }] });
        for (name, scene) in [("docked", two(1.0)), ("docked, large", two(2.0)), ("beside a page on the only screen", screen(1.0).into()), ("beside it, large", screen(1.5).into())] {
            let mut v = View::default();
            v.apply(Cmd::Status("working".into(), "PKM is working".into(), "Parcels".into(), json!({})), scene.clone(), 0);
            v.apply(Cmd::Panel(steps.clone()), scene.clone(), 0);
            v.apply(Cmd::Quiet(scene.spots.len() == 1), scene.clone(), 0);
            let float = v.floats();
            let small = v.list_rect(if float { Look::Float } else { Look::List });
            v.apply(Cmd::Picture(Some(picture.clone())), scene.clone(), 0);
            let look = v.list_look();
            let all = v.list_rect(look);
            // Where there is no more room the rows give way to it, not the screen.
            assert!(all.height >= small.height && inside(all, v.list_on().screen.work), "{name}: {small:?} {all:?}");
            let buttons = v.list_buttons();
            assert_eq!(buttons.iter().filter(|b| b.id.starts_with("tool:")).map(|b| b.label.as_str()).collect::<Vec<_>>(), ["Show the page", "Slower", "Step by step"], "{name}");
            for (i, a) in buttons.iter().enumerate() {
                assert!(buttons[i + 1..].iter().all(|b| a.rect.intersect(b.rect).is_none()), "{name}: {} is over another", a.id);
                assert!(a.rect.x + a.rect.width <= v.list_on().screen.units(all.width), "{name}: {}", a.id);
            }
            let (at, ink, scale) = v.ink(if float { Win::Strip } else { Win::Panel }).unwrap();
            let slices = ink.iter().filter(|i| matches!(i, Ink::Picture { .. })).count();
            let list = v.list_on().screen;
            let high = picture.high(list.units(all.width) - 50).min((list.units(list.work.height) / 5).min(240));
            assert_eq!(slices as i32, (high + ROW - 1) / ROW, "{name}: all of it");
            let canvas = ink::compose(at.width, at.height, scale, &ink, &mut ink::tests::Bars).unwrap();
            let green = canvas.px.chunks_exact(4).filter(|p| p[2] > 150 && p[1] < 90 && p[0] < 60).count() as f64;
            let expected = (v.list_on().screen.units(all.width) - 50) as f64 * (slices as i32 * ROW).min(picture.high(v.list_on().screen.units(all.width) - 50)) as f64 * scale * scale;
            assert!((green / expected - 1.0).abs() < 0.1, "{name}: {green} of {expected}");
            // Without it the list is as small as before.
            v.apply(Cmd::Picture(None), scene.clone(), 0);
            assert_eq!(v.list_rect(look), small, "{name}");
        }
    }
}
