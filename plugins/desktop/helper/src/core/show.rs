//! What the user himself does in one program, while he shows it to PKM: which window, which button, how many letters, and what the
//! window said before and after. The plugin makes steps of it (src/show/steps.ts).
//!
//! Only the window he chose counts, with what belongs to it (its menus and dialogs, `pieces::group`). Of everything else nothing leaves
//! this file but one word, that he is elsewhere. Letters are counted, never named: what he wrote is read from the field afterwards, and
//! of a field for a password not even their number is told. Pictures stay here; the plugin gets the small parts it asks for.

use super::frame::Bgra;
use super::keys::*;
use super::{pieces, policy, Button, Desktop, Element, Node, Point, Rect};
use serde_json::{json, Value};
use std::collections::{HashSet, VecDeque};

/// Something the user did, at `at` (ms since the epoch).
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Got {
    Moved(Point),
    Down(Button, Point),
    Up(Button, Point),
    Wheel(Point),
    Key { vk: u16, ctrl: bool, alt: bool, shift: bool, win: bool },
}

/// The first look after something was done, and the next ones until two are the same.
const FIRST_MS: u64 = 120;
const NEXT_MS: u64 = 220;
const SETTLED_MS: u64 = 4_000;
/// What goes on for longer (an export) is looked for again, less often.
const LATER_MS: u64 = 1_000;
const WATCHED_MS: u64 = 60_000;
/// The field he writes in is read this often: its window may close with the next click.
const FIELD_MS: u64 = 50;
const HOVER_MS: u64 = 60;
const TWICE_MS: u64 = 500;
/// A window of the same program that comes so soon after something he did is what that opened.
const OPENED_MS: u64 = 3_000;
const NODES: usize = 600;
const DEPTH: usize = 40;
const KEPT: usize = 4;
pub const TEXT: usize = 20_000;

struct Look {
    n: u64,
    /// What is on the picture, and from where on the screen it is. None: something secret is there, or it could not be taken.
    picture: Option<(Bgra, Rect)>,
}

struct Press {
    at: u64,
    from: Point,
    button: Button,
    window: isize,
    said: Value,
}

struct Typed {
    from: u64,
    to: u64,
    n: u32,
    /// Letters since the field was read.
    dirty: bool,
    read: u64,
    field: Value,
}

pub struct Show {
    main: isize,
    pid: u32,
    /// The windows of the program that were there when it began: another document stays another one.
    there: HashSet<isize>,
    /// Those his steps opened that could stand alone.
    more: Vec<isize>,
    looks: VecDeque<Look>,
    n: u64,
    /// When he last did something here, and whether a look since then said how it ended.
    acted: u64,
    settled: bool,
    seen: u64,
    next: u64,
    hover: Option<(u64, Value, Rect)>,
    pointer: (Point, u64),
    hovered: Point,
    down: Option<Press>,
    clicked: Option<(u64, Point, Button)>,
    typed: Option<Typed>,
    pub paused: bool,
    /// Where PKM's own bar and frame are.
    pub own: Vec<Rect>,
    away: bool,
    ended: bool,
}

fn button(b: Button) -> &'static str {
    match b { Button::Left => "left", Button::Right => "right", Button::Middle => "middle" }
}

/// What a key is called that is a step of its own; None: it writes something, and is only counted.
fn name(vk: u16) -> Option<String> {
    Some(match vk {
        VK_RETURN => "Enter".into(), VK_TAB => "Tab".into(), VK_ESCAPE => "Esc".into(), VK_DELETE => "Delete".into(), VK_INSERT => "Insert".into(), VK_HOME => "Home".into(), VK_END => "End".into(),
        VK_PRIOR => "PageUp".into(), VK_NEXT => "PageDown".into(), VK_UP => "Up".into(), VK_DOWN => "Down".into(), VK_LEFT => "Left".into(), VK_RIGHT => "Right".into(), VK_APPS => "Menu".into(),
        0x70..=0x87 => format!("F{}", vk - VK_F1 + 1),
        _ => return None,
    })
}
/// A key of a shortcut.
fn chord(vk: u16) -> String {
    match vk {
        0x30..=0x39 | 0x41..=0x5A => ((vk as u8) as char).to_string(),
        0x60..=0x69 => (vk - 0x60).to_string(),
        VK_SPACE => "Space".into(), VK_BACK => "Backspace".into(), 0xBB | 0x6B => "+".into(), 0xBD | 0x6D => "-".into(), 0xBC => ",".into(), 0xBE => ".".into(), 0xBF | 0x6F => "/".into(),
        _ => name(vk).unwrap_or_else(|| format!("key {vk}")),
    }
}

fn hash(nodes: &[Node], windows: &[Value]) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    for n in nodes {
        (&n.element.role, &n.element.name, &n.element.value, n.element.state, n.element.enabled).hash(&mut h);
    }
    windows.iter().for_each(|w| w["title"].as_str().hash(&mut h));
    h.finish()
}

impl Show {
    pub fn begin(d: &mut dyn Desktop, window: isize, now: u64) -> Result<(Show, Value), String> {
        let all = d.pieces();
        let info = d.windows().into_iter().find(|(id, ..)| *id == window).map(|(_, w, _)| w).ok_or("gone: this window is not there any more")?;
        if info.elevated {
            return Err("elevated: this program runs as administrator, and Windows does not let PKM see what is done there".into());
        }
        if info.own || policy::prompt(&info) || policy::blind(info.pid) {
            return Err("private: this window is not recorded".into());
        }
        d.reads().begin(d.with_windows(), &[]);
        d.reads().choose(&info);
        let p = d.cursor();
        let mut s = Show { main: window, pid: info.pid, there: all.iter().filter(|p| p.pid == info.pid).map(|p| p.id).collect(), more: Vec::new(), looks: VecDeque::new(), n: 0, acted: now, settled: false,
            seen: 0, next: 0, hover: None, pointer: (p, now), hovered: p, down: None, clicked: None, typed: None, paused: false, own: Vec::new(), away: false, ended: false };
        let mut out = Vec::new();
        s.look(d, now, true, &mut out);
        Ok((s, json!({ "app": info.app, "title": info.title, "pid": info.pid, "look": out.pop() })))
    }

    /// The windows that are recorded now, front first.
    fn ids(&self, all: &[pieces::Piece]) -> Vec<isize> {
        let mut ids: Vec<isize> = Vec::new();
        for w in std::iter::once(self.main).chain(self.more.iter().copied()) {
            ids.extend(pieces::group(all, w).iter().filter(|p| !p.through && !ids.contains(&p.id)).map(|p| p.id).collect::<Vec<_>>());
        }
        // Another document of the same program is another window, whatever the group says.
        ids.retain(|id| *id == self.main || self.more.contains(id) || !self.there.contains(id) || all.iter().any(|p| p.id == *id && !p.alone));
        ids
    }
    fn here(&self, d: &dyn Desktop, window: isize) -> bool {
        window == self.main || self.more.contains(&window) || self.ids(&d.pieces()).contains(&window)
    }

    /// Reads the windows. `done`: this is how it is now that nothing changes any more.
    fn look(&mut self, d: &mut dyn Desktop, now: u64, done: bool, out: &mut Vec<Value>) -> bool {
        let all = d.pieces();
        // What his step opened and could stand alone.
        for p in all.iter().filter(|p| p.pid == self.pid && p.alone && !self.there.contains(&p.id) && !self.more.contains(&p.id)).copied().collect::<Vec<_>>() {
            if now.saturating_sub(self.acted) < OPENED_MS && self.n > 0 { self.more.push(p.id) } else { self.there.insert(p.id); }
        }
        self.more.retain(|id| all.iter().any(|p| p.id == *id));
        if !all.iter().any(|p| p.id == self.main) {
            // A program that begins with a small window goes on in another one.
            match self.more.first() { Some(w) => self.main = *w, None => return false }
        }
        let ids = self.ids(&all);
        let infos: Vec<_> = ids.iter().filter_map(|id| all.iter().find(|p| p.id == *id)).map(|p| (*p, d.text_of(p.id))).collect();
        let nodes = d.tree_in(&ids, NODES, DEPTH);
        let secret = nodes.iter().any(|n| n.element.password);
        let windows: Vec<Value> = infos.iter().map(|(p, title)| json!({ "id": p.id, "title": title, "rect": p.rect, "main": p.id == self.main, "usable": p.usable, "tip": p.tip })).collect();
        let sig = hash(&nodes, &windows);
        let same = sig == self.seen;
        self.seen = sig;
        if same && self.settled && !done {
            return true;
        }
        // Twice the same: this is how it is now.
        let done = done || same;
        self.n += 1;
        let area = infos.iter().map(|(p, _)| p.rect).reduce(|a, b| a.union(b)).unwrap_or_default();
        // Whatever covers them is no part of the picture: black before anybody else has it.
        let picture = (done && !secret).then(|| d.capture(area).ok()).flatten().map(|mut shot| {
            for over in covers(&all, &ids).into_iter().chain(self.own.iter().copied()) {
                if let Some(r) = over.intersect(area) { shot.black(Rect { x: r.x - area.x, y: r.y - area.y, ..r }) }
            }
            for hole in outside(area, &infos.iter().map(|(p, _)| p.rect).collect::<Vec<_>>()) {
                shot.black(Rect { x: hole.x - area.x, y: hole.y - area.y, ..hole });
            }
            (shot, area)
        });
        self.looks.push_back(Look { n: self.n, picture });
        while self.looks.iter().filter(|l| l.picture.is_some()).count() > KEPT || self.looks.len() > 40 { self.looks.pop_front(); }
        let field = self.field(d);
        out.push(json!({ "event": "show.look", "n": self.n, "at": now, "done": done, "secret": secret, "windows": windows, "field": field, "nodes": nodes }));
        true
    }

    /// The field that gets the keys, when it is one of what is recorded: he can be in another program by the time it is asked, and nothing
    /// of that one may be read.
    fn field(&self, d: &mut dyn Desktop) -> Value {
        let mine = |d: &dyn Desktop| d.front().is_some_and(|f| self.here(d, f.id));
        if !mine(d) { return Value::Null; }
        let v = field_now(d);
        let n = |k: &str| v["rect"][k].as_i64().unwrap_or(0) as i32;
        let r = Rect { x: n("x"), y: n("y"), width: n("width"), height: n("height") };
        // Where it stands on the screen is one of the windows, or PKM's own bar lies there.
        let there = d.root_at(r.center());
        if v.is_null() || !mine(d) || !(self.here(d, there) || self.own.iter().any(|o| o.contains(r.center()))) { return Value::Null; }
        v
    }
    /// Something was done here.
    fn did(&mut self, now: u64) {
        self.acted = now;
        self.settled = false;
        self.next = now + FIRST_MS;
        self.hover = None;
        self.seen = 0;
        self.away = false;
    }
    fn elsewhere(&mut self, out: &mut Vec<Value>) {
        if !std::mem::replace(&mut self.away, true) { out.push(json!({ "event": "show.away" })) }
    }

    fn typed_over(&mut self, d: &mut dyn Desktop, out: &mut Vec<Value>) {
        let Some(mut t) = self.typed.take() else { return };
        if t.dirty {
            let f = self.field(d);
            // The next click may have gone to another field already.
            if !f.is_null() && (t.field.is_null() || same_field(&f, &t.field)) { t.field = f; t.dirty = false; }
        }
        let secret = t.field["password"] == true;
        out.push(json!({ "event": "show.typed", "at": t.from, "to": t.to, "n": if secret { Value::Null } else { json!(t.n) }, "secret": secret, "late": t.dirty, "field": if secret { without(&t.field) } else { t.field } }));
    }

    pub fn got(&mut self, d: &mut dyn Desktop, g: Got, at: u64, out: &mut Vec<Value>) {
        if self.paused || self.ended { return; }
        match g {
            Got::Moved(p) => self.pointer = (p, at),
            Got::Wheel(p) => {
                if !self.here(d, d.root_at(p)) { return self.elsewhere(out); }
                self.typed_over(d, out);
                out.push(json!({ "event": "show.wheel", "at": at, "p": p }));
                self.did(at);
            }
            Got::Down(b, p) => {
                self.pointer = (p, at);
                let window = d.root_at(p);
                if !self.here(d, window) { self.down = None; return self.elsewhere(out); }
                self.typed_over(d, out);
                // What was under the pointer: seen before the press; a look of now may already show what the press did.
                let before = self.hover.as_ref().filter(|(t, _, r)| *t >= self.acted && r.contains(p)).map(|(_, e, _)| e.clone());
                let live = if before.is_none() { d.element_at(p).filter(|_| self.here(d, d.root_at(p))).map(|e| json!(clean(e))) } else { None };
                self.down = Some(Press { at, from: p, button: b, window, said: json!({ "look": self.looks.back().map(|l| l.n), "fresh": self.settled, "hover": before, "live": live }) });
            }
            Got::Up(b, p) => {
                let Some(press) = self.down.take().filter(|x| x.button == b) else { return };
                let drag = (press.from.x - p.x).abs().max((press.from.y - p.y).abs()) > 6;
                let twice = !drag && self.clicked.is_some_and(|(t, q, c)| c == b && press.at.saturating_sub(t) < TWICE_MS && (q.x - p.x).abs() < 5 && (q.y - p.y).abs() < 5);
                self.clicked = if twice || drag { None } else { Some((press.at, p, b)) };
                let mut e = json!({ "event": "show.press", "at": press.at, "to": at, "button": button(b), "count": if twice { 2 } else { 1 }, "p": press.from, "window": press.window });
                if drag {
                    let over = d.root_at(p);
                    // Dragged out of the window: that it left is all that is said.
                    if self.here(d, over) { e["end"] = json!(p); e["over"] = json!(d.element_at(p).map(clean)); } else { e["left"] = json!(true); }
                }
                if let (Some(to), Value::Object(said)) = (e.as_object_mut(), press.said) { to.extend(said) }
                out.push(e);
                self.did(at);
            }
            Got::Key { vk, ctrl, alt, shift, win } => {
                if matches!(vk, VK_SHIFT | VK_CONTROL | VK_MENU | VK_LWIN | 0x5C | VK_CAPITAL | 0xA0..=0xA5) { return; }
                // F8 is his Pause.
                if vk == VK_F1 + 7 && !ctrl && !alt && !shift && !win { return; }
                if !d.front().is_some_and(|f| self.here(d, f.id)) { return self.elsewhere(out); }
                // AltGr is Ctrl and Alt together, and writes.
                let short = win || ctrl != alt;
                if !short && name(vk).is_none() {
                    let t = self.typed.get_or_insert(Typed { from: at, to: at, n: 0, dirty: true, read: 0, field: Value::Null });
                    (t.to, t.n, t.dirty) = (at, t.n + 1, true);
                    self.away = false;
                    // The look comes when he stops.
                    (self.acted, self.settled, self.next, self.seen) = (at, false, at + 700, 0);
                    return;
                }
                let secret = self.typed.as_ref().is_some_and(|t| t.field["password"] == true);
                self.typed_over(d, out);
                // Moving about in a password is no step either.
                if !secret || matches!(vk, VK_RETURN | VK_TAB | VK_ESCAPE) {
                    let mut keys: Vec<String> = [(win, "Win"), (ctrl, "Ctrl"), (alt, "Alt"), (shift, "Shift")].iter().filter(|(on, _)| *on).map(|(_, n)| n.to_string()).collect();
                    keys.push(chord(vk));
                    let field = self.looks.back().map(|l| l.n);
                    let mut focus = self.field(d);
                    if let Some(f) = focus.as_object_mut() { f.remove("text"); }
                    out.push(json!({ "event": "show.key", "at": at, "keys": keys, "look": field, "focus": focus }));
                }
                self.did(at);
            }
        }
    }

    /// Again and again, some dozens of times a second.
    pub fn idle(&mut self, d: &mut dyn Desktop, now: u64, out: &mut Vec<Value>) {
        if self.paused || self.ended { return; }
        if let Some(t) = self.typed.as_ref().filter(|t| t.dirty && now.saturating_sub(t.read) >= FIELD_MS) {
            let (last, had) = (t.to, t.field.clone());
            let f = self.field(d);
            if let Some(t) = self.typed.as_mut() {
                t.read = now;
                if !f.is_null() && (had.is_null() || same_field(&f, &had)) { t.field = f; t.dirty = now.saturating_sub(last) < 30; }
            }
        }
        // What he is about to press, before he does.
        let (p, moved) = self.pointer;
        if self.down.is_none() && p != self.hovered && now.saturating_sub(moved) >= HOVER_MS {
            self.hovered = p;
            self.hover = if self.here(d, d.root_at(p)) { d.element_at(p).map(|e| (now, json!(clean(e.clone())), e.rect)) } else { None };
        }
        if now < self.next || self.down.is_some() { return; }
        let since = now.saturating_sub(self.acted);
        if self.settled && since > WATCHED_MS {
            self.next = u64::MAX;
            return;
        }
        // What he wrote is told before how it looks now.
        self.typed_over(d, out);
        let was = self.seen;
        let from = std::time::Instant::now();
        let done = self.settled || since > SETTLED_MS;
        let there = if self.settled { self.later(d, now, out) } else { self.look(d, now, done, out) };
        if !there {
            self.ended = true;
            out.push(json!({ "event": "show.ended", "why": "closed" }));
            return;
        }
        // A program that takes long to answer is asked less often.
        let took = from.elapsed().as_millis() as u64 * 3;
        self.settled |= self.seen == was || done;
        self.next = now + took.max(if self.settled { LATER_MS } else { NEXT_MS });
    }

    /// Still the same after it was settled? Only what is different is told.
    fn later(&mut self, d: &mut dyn Desktop, now: u64, out: &mut Vec<Value>) -> bool {
        let n = out.len();
        let there = self.look(d, now, false, out);
        for l in &mut out[n..] { l["later"] = json!(true); }
        there
    }

    pub fn pause(&mut self, d: &mut dyn Desktop, on: bool, now: u64, out: &mut Vec<Value>) {
        if on == self.paused { return; }
        if on {
            self.typed_over(d, out);
            // Nothing of the time before or after is mixed up.
            (self.down, self.hover, self.clicked) = (None, None, None);
            self.paused = true;
        } else {
            self.paused = false;
            self.pointer.1 = now;
            self.did(now);
            // How it is now: what he did meanwhile is no part of the next step.
            self.look(d, now, true, out);
            self.did(now);
        }
    }
    pub fn end(&mut self, d: &mut dyn Desktop, now: u64, out: &mut Vec<Value>) {
        if !self.ended && !self.paused {
            self.typed_over(d, out);
            if !self.settled { self.look(d, now, true, out); }
        }
        self.ended = true;
        self.looks.clear();
        d.stops_reading();
    }

    /// A part of the picture of a look, for a button without a name.
    pub fn cut(&self, n: u64, r: Rect) -> Option<Bgra> {
        let look = self.looks.iter().rev().find(|l| l.n <= n && l.picture.is_some())?;
        let (shot, area) = look.picture.as_ref()?;
        shot.crop(Rect { x: r.x - area.x, y: r.y - area.y, ..r })
    }
    /// He works in it now, not somewhere else.
    pub fn at_work(&self, d: &dyn Desktop) -> bool {
        d.front().is_some_and(|f| self.here(d, f.id))
    }
    pub fn place(&self, d: &dyn Desktop) -> Option<Rect> {
        d.pieces().iter().find(|p| p.id == self.main).map(|p| p.rect)
    }
}

/// What lies over the windows `ids` without belonging to them. `all` is front first.
fn covers(all: &[pieces::Piece], ids: &[isize]) -> Vec<Rect> {
    let lowest = all.iter().rposition(|p| ids.contains(&p.id)).unwrap_or(0);
    all[..lowest].iter().filter(|p| !ids.contains(&p.id) && !p.through).map(|p| p.rect).collect()
}
/// What of `area` none of them covers.
fn outside(area: Rect, of: &[Rect]) -> Vec<Rect> {
    let mut rest = vec![area];
    for r in of {
        rest = rest.into_iter().flat_map(|x| pieces::without(x, *r)).collect();
    }
    rest
}

/// An element as it leaves the helper: of a password only that it is one.
fn clean(e: Element) -> Element {
    if e.password { Element { value: None, ..e } } else { e }
}
fn without(field: &Value) -> Value {
    let mut f = field.clone();
    if let Some(o) = f.as_object_mut() { o.remove("text"); o.remove("value"); }
    f
}
/// The field that gets the keys, with all that stands in it. `Show::field` says whose it is.
fn field_now(d: &mut dyn Desktop) -> Value {
    let Some(e) = d.focused() else { return Value::Null };
    let secret = e.password;
    let text = if secret { None } else { d.field_text() };
    let mut v = json!(clean(e));
    if let Some(t) = text {
        v["long"] = json!(t.chars().count() > TEXT);
        v["text"] = json!(t.chars().take(TEXT).collect::<String>());
    }
    v
}
fn same_field(a: &Value, b: &Value) -> bool {
    a["role"] == b["role"] && a["name"] == b["name"] && a["automationId"] == b["automationId"] && a["rect"]["x"] == b["rect"]["x"] && a["rect"]["y"] == b["rect"]["y"]
}
