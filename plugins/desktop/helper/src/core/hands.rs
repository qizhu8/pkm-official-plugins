//! The test of mouse and keyboard: what this computer takes without losing anything, measured in a window of our own that writes
//! down what reaches it. That window belongs to another process, so everything goes the way it goes to any program. No model; the
//! pictures of the popping figures (games.rs) stay in memory. The result is a table; its pace is what the engine uses from then on for paths and characters that are given exactly.

use super::drawings::drawing;
use super::fingers::{self, Came, Finger, Sent};
use super::engine::{self, Context, Mapping, Pace};
use super::guard::{Interrupt, Stop};
use super::motion::Speed;
use super::screens::Monitor;
use super::{now_ms, tongues, Desktop, Point, Rect};
use serde_json::{json, Value};
use std::cell::Cell;

/// The program of the test window on the fake desktop.
pub const TEST_APP: &str = "test-window.exe";
/// In `Got::flags`: PKM did not send this. It came from the user, another program or Windows itself.
pub const FOREIGN: u32 = 128;
/// Something that reached the window; `merged`: a movement Windows did not hand on, because the window was still busy with the one before. `flags`: what was held then: 1 left, 2 right, 4 Shift, 8 Ctrl, 16 middle, 32 Alt, 64 Space.
#[derive(Debug, Clone, PartialEq)]
pub struct Got {
    pub ms: u64,
    pub kind: String,
    pub x: i32,
    pub y: i32,
    pub flags: u32,
}

/// Where things are, in screen pixels.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Place {
    pub id: isize,
    /// The part that takes the pointer, and the text field.
    pub canvas: Rect,
    pub field: Rect,
    pub button: Rect,
}

pub trait Target {
    /// Puts the window there, in front.
    fn place(&mut self, desktop: &mut dyn Desktop, at: Rect) -> Result<Place, String>;
    fn take(&mut self, desktop: &mut dyn Desktop) -> Result<Vec<Got>, String>;
    /// So long it is busy with each movement (µs), as a slow program is.
    fn busy(&mut self, desktop: &mut dyn Desktop, us: u64) -> Result<(), String>;
    fn text(&mut self, desktop: &mut dyn Desktop) -> Result<String, String>;
    fn clear(&mut self, desktop: &mut dyn Desktop) -> Result<(), String>;
    /// On the white area, beside where the test works: what is tested now, what is done, how much is left (`State` in win/target.rs).
    fn show(&mut self, state: &Value) -> Result<(), String>;
    /// The pale original below a drawing; an empty one wipes the canvas.
    fn original(&mut self, strokes: &[Vec<Point>]) -> Result<(), String>;
    /// What the picture he took needs (picture.rs): its screens, the board, and what he clicked.
    fn ask(&mut self, desktop: &mut dyn Desktop, what: &Value) -> Result<Value, String>;
    /// Figures begin to pop up (games.rs): when, and how long it takes; none: it is over, and what became of each.
    fn game(&mut self, desktop: &mut dyn Desktop, ask: Option<&Value>) -> Result<Value, String>;
    /// Before all others while the mouse works in it; `false`: a window like any other, which he may cover, move and minimize.
    fn front(&mut self, desktop: &mut dyn Desktop, on: bool) -> Result<(), String>;
    /// Another small window comes to the front, as if the user worked there; or goes.
    fn elsewhere(&mut self, desktop: &mut dyn Desktop, on: bool) -> Result<(), String>;
}

/// Into which windows input may go.
#[derive(Default)]
pub struct May {
    pub blocked: Vec<String>,
    pub allowed: Vec<String>,
    pub only: Vec<String>,
}
impl May {
    pub fn only(app: &str) -> May {
        May { only: vec![app.into()], ..Default::default() }
    }
}
fn outcome(desktop: &mut dyn Desktop, actions: &[Value], pace: Pace, may: &May, interrupt: &Interrupt, sleep: &dyn Fn(u64), pause: &dyn Fn(u64)) -> engine::Outcome {
    let monitors = desktop.monitors();
    let ctx = Context { speed: Speed::Instant, pace, blocked: &may.blocked, allowed: &may.allowed, only: &may.only, consoles: &[], keep: &super::his::OFF, front: None, interrupt, map: Mapping::default(), screens: &monitors, within: None, point: &|_| 0, on_drag: &|_| {},
        on_act: &|_, _| {}, on_target: &|_| {}, home: None, opening: &|_, _| {}, kin: &|_| {}, bring: &|_, _| {}, arrived: &|_| {}, make_way: &|_| {}, held: &|| false, sleep, pause };
    engine::run(desktop, actions, &ctx)
}
fn ended(o: engine::Outcome) -> Is<()> {
    match o.status {
        "completed" => Ok(()),
        "interrupted" | "paused" => Err(End::Stopped),
        _ => Err(End::Broken(o.reason.unwrap_or_else(|| o.status.into()))),
    }
}
/// Input into these windows only, without a stop or a mistake.
pub fn sends(desktop: &mut dyn Desktop, actions: &[Value], pace: Pace, may: &May, interrupt: &Interrupt, sleep: &dyn Fn(u64), pause: &dyn Fn(u64)) -> Is<()> {
    ended(outcome(desktop, actions, pace, may, interrupt, sleep, pause))
}

pub struct Test<'a> {
    pub desktop: &'a mut dyn Desktop,
    pub target: &'a mut dyn Target,
    pub interrupt: &'a Interrupt,
    /// The program of the window.
    pub app: String,
    /// When the user's hand came to the mouse or the keyboard (ms).
    pub touched: &'a dyn Fn() -> u64,
    /// The user took over and is gone again: forgotten, for the next part.
    pub again: &'a dyn Fn(),
    pub sleep: &'a (dyn Fn(u64) + Sync),
    pub now: &'a (dyn Fn() -> u64 + Sync),
    pub pause: &'a (dyn Fn(u64) + Sync),
    /// `{text}`: what it does now, for the page; with `test, n, of` when another one begins, and `ended, ok` when one is over.
    pub progress: &'a dyn Fn(Value),
    /// Lets a helper end with a key down and lets go of it as the plugin does: whether it was down, and still is.
    pub dies: &'a dyn Fn() -> Option<(bool, bool)>,
    pub words: &'a Value,
    /// How long the user has to touch the mouse or press Esc twice (ms); 0: he is not asked.
    pub asks: u64,
    /// The paces that lose nothing here (`point`, `slow`, `character`, µs) and how many seconds each test took: one clean run confirms them.
    pub known: &'a Value,
    /// Look for the fastest ones anew.
    pub limits: bool,
    pub done: Vec<Value>,
    /// Which drawing it is: the same number draws the same.
    pub seed: u64,
    /// Only these; none: all of them.
    pub only: Vec<String>,
    /// What was drawn, as the window received it: it stays to be looked at.
    pub pictures: Vec<Value>,
}

/// In the order in which they are done: what needs the user comes last.
const ALL: [&str; 16] = ["screens", "across", "text", "clicks", "basic", "signature", "slow", "quiet", "fingers", "solids", "still", "pops", "packet", "stop", "mouse", "esc"];
/// Stopping by itself, by his mouse and by Esc is one thing to him.
fn item(id: &str) -> &str {
    if matches!(id, "mouse" | "esc") { "stop" } else { id }
}
/// How wide a picture is that is kept of a drawing.
pub(super) const SHOT: usize = 640;

const GAPS: [u64; 9] = [0, 100, 250, 500, 1000, 2000, 4000, 8000, 16000];
pub const QUIET: &str = "quiet 安静";

/// The same numbers each time.
pub(super) struct Dice(u64);
impl Dice {
    pub(super) fn new(seed: u64) -> Dice {
        let mut d = Dice(seed ^ 0x9E37_79B9_7F4A_7C15);
        d.next(2);
        d
    }
    pub(super) fn next(&mut self, below: i32) -> i32 {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        ((self.0 >> 33) % below.max(1) as u64) as i32
    }
}

/// `n` places in `r`, never two alike one after the other: to and fro in rows, as filling an area does.
pub fn wander(r: Rect, n: usize) -> Vec<Point> {
    let (w, h) = ((r.width - 8).max(8) as usize, (r.height - 8).max(8) as usize);
    let step = 3;
    let across = (w / step).max(1);
    (0..n).map(|i| {
        let (row, k) = (i / across, i % across);
        let k = if row % 2 == 0 { k } else { across - 1 - k };
        Point { x: r.x + 4 + (k * step) as i32, y: r.y + 4 + ((row * 5 + i % 3) % h) as i32 }
    }).collect()
}

/// How many of the points arrived, each at its place and in order.
pub fn arrived(sent: &[Point], got: &[Got]) -> usize {
    let (mut n, mut at) = (0, 0);
    let got: Vec<&Got> = got.iter().filter(|g| g.kind != "merged").collect();
    for p in sent {
        if let Some(k) = got[at..].iter().take(64).position(|g| (g.x - p.x).abs() <= 1 && (g.y - p.y).abs() <= 1) {
            at += k;
            n += 1;
        }
    }
    n
}

/// What became of the points of a line: how many the program did not get one by one because Windows merged them with the next one or because they
/// lie within a pixel of the line it drew (no fault of the hand); and how many are gone.
pub fn gone(sent: &[Point], got: &[Got]) -> (usize, usize) {
    let near = |g: &Got, p: &Point| (g.x - p.x).abs() <= 1 && (g.y - p.y).abs() <= 1;
    let line: Vec<Point> = got.iter().filter(|g| g.kind != "merged").map(|g| Point { x: g.x, y: g.y }).collect();
    let missing = sent.len() - arrived(sent, got);
    // Mostly none is missing, and then nothing more is looked at.
    let gone = if missing == 0 { 0 } else { sent.iter().filter(|p| !got.iter().any(|g| near(g, p)) && away(**p, &line) > 1.0).count() };
    (missing.saturating_sub(gone), gone)
}

/// How many characters are wrong or missing, and the first place where they differ.
pub fn wrong(wanted: &str, is: &str) -> (usize, Option<usize>) {
    let is = is.replace("\r\n", "\n").replace('\r', "\n");
    let (a, b): (Vec<char>, Vec<char>) = (wanted.chars().collect(), is.chars().collect());
    let first = a.iter().zip(&b).position(|(x, y)| x != y).or((a.len() != b.len()).then(|| a.len().min(b.len())));
    (a.iter().zip(&b).filter(|(x, y)| x != y).count() + a.len().abs_diff(b.len()), first)
}

/// How far `p` is from a line through these points.
fn away(p: Point, line: &[Point]) -> f64 {
    let d = |a: Point, b: Point| {
        let (px, py, dx, dy) = ((p.x - a.x) as f64, (p.y - a.y) as f64, (b.x - a.x) as f64, (b.y - a.y) as f64);
        let k = if dx == 0.0 && dy == 0.0 { 0.0 } else { ((px * dx + py * dy) / (dx * dx + dy * dy)).clamp(0.0, 1.0) };
        (px - k * dx).hypot(py - k * dy)
    };
    match line {
        [] => 9999.0,
        [one] => d(*one, *one),
        _ => line.windows(2).map(|w| d(w[0], w[1])).fold(9999.0, f64::min),
    }
}

/// Milliseconds from `from` to `at`.
fn after(at: u64, from: u64) -> u64 {
    at.saturating_sub(from)
}

pub enum End {
    Stopped,
    Broken(String),
}
pub type Is<T> = Result<T, End>;

/// A path of these points, with `more` of the action.
fn path(points: &[Point], more: Value) -> Value {
    with(json!({ "type": "path", "space": "screen", "path": points.iter().map(|p| [p.x, p.y]).collect::<Vec<_>>() }), more)
}
fn with(mut a: Value, more: Value) -> Value {
    more.as_object().into_iter().flatten().for_each(|(k, v)| a[k] = v.clone());
    a
}
pub(super) fn click(p: Point, more: Value) -> Value {
    with(json!({ "type": "click", "x": p.x, "y": p.y, "space": "screen" }), more)
}

impl Test<'_> {
    fn acts(&mut self, actions: &[Value], pace: Pace, pause: &dyn Fn(u64)) -> engine::Outcome {
        outcome(self.desktop, actions, pace, &May::only(&self.app), self.interrupt, self.sleep, pause)
    }
    fn act(&mut self, actions: &[Value], pace: Pace) -> engine::Outcome {
        let pause = self.pause;
        self.acts(actions, pace, pause)
    }
    /// Without a stop or a mistake.
    pub(super) fn does(&mut self, actions: &[Value], pace: Pace) -> Is<()> {
        ended(self.act(actions, pace))
    }
    fn word(&self, k: &str, id: &str) -> String {
        self.words[k][id].as_str().unwrap_or(id).to_string()
    }
    pub(super) fn fill(&self, k: &str, with: &[(&str, String)]) -> String {
        with.iter().fold(self.words[k].as_str().unwrap_or("{n} / {of}").to_string(), |t, (k, v)| t.replace(&format!("{{{k}}}"), v))
    }
    fn seconds(&self, id: &str) -> f64 {
        self.known["seconds"][id].as_f64().unwrap_or(match id { "basic" => 2.0, "signature" => 3.0, "solids" => 8.0, "still" => 15.0, "slow" => 3.0, "clicks" => 5.0, "pops" => 13.0, "packet" => 7.0, "text" => 5.0, "quiet" => 5.0, "fingers" => 7.0, "long" => 8.0, "stop" => 1.5, _ => 3.0 }) * if self.limits && matches!(id, "basic" | "slow" | "text") { 6.0 } else { 1.0 }
    }
    /// The next one begins: `at` of `all`.
    fn begins(&mut self, all: &[&str], at: usize) -> Is<()> {
        let id = all[at];
        let count = |ids: &[&str]| ids.iter().map(|i| item(i)).collect::<std::collections::BTreeSet<_>>().len();
        let (n, of) = (count(&all[..=at]), count(all));
        let title = self.fill("now", &[("n", n.to_string()), ("of", of.to_string()), ("what", self.word("names", item(id)))]);
        (self.progress)(json!({ "text": self.word("names", item(id)), "test": item(id), "n": n, "of": of }));
        let sum = |ids: &[&str]| ids.iter().map(|i| self.seconds(i)).sum::<f64>();
        let (whole, before) = (sum(all).max(0.1), sum(&all[..at]));
        let hand = matches!(id, "mouse" | "esc");
        // The photo and its drawing need all of the width.
        let state = json!({ "wide": id == "still", "title": title, "line": self.word("what", id), "done": self.lines(), "from": before / whole, "to": (before + self.seconds(id)) / whole, "seconds": self.seconds(id), "left": whole - before,
            "huge": hand.then(|| self.word("what", id)), "count": hand.then_some(self.asks) });
        self.target.show(&state).map_err(End::Broken)
    }
    fn ends(&mut self, id: &str, ok: bool, number: String) {
        let name = self.word("names", item(id));
        self.done.push(json!([ok, name, number, id]));
    }
    /// What is done, one line for each thing.
    fn lines(&self) -> Vec<Value> {
        let mut out: Vec<Value> = Vec::new();
        for d in &self.done {
            match out.last_mut().filter(|l| l[1] == d[1]) {
                // The number of the one that failed, else the latest: his own hand comes last.
                Some(l) if l[0] == true => *l = d.clone(),
                Some(_) => {}
                None => out.push(d.clone()),
            }
        }
        out
    }
    /// What is drawn there now, small, to be looked at later. None: there is no picture, which is no fault of the drawing.
    pub(super) fn shot(&mut self, at: Rect, wide: usize) -> Value {
        use base64::Engine;
        let Ok(b) = self.desktop.capture(at) else { return Value::Null };
        let p = super::paint::of_screen(&b);
        let by = (wide as f64 / p.w.max(1) as f64).min(1.0);
        let p = if by < 1.0 { p.scaled((p.w as f64 * by) as usize, (p.h as f64 * by) as usize) } else { p };
        let rgb = super::frame::Rgb { width: p.w, height: p.h, data: p.px.iter().flatten().copied().collect() };
        super::frame::encode_jpeg(&rgb, 78).map_or(Value::Null, |j| json!(base64::engine::general_purpose::STANDARD.encode(j)))
    }
    /// It takes longer now, and why.
    fn searches(&mut self) -> Is<()> {
        let text = self.fill("search", &[]);
        (self.progress)(json!({ "text": text }));
        self.target.show(&json!({ "line": text })).map_err(End::Broken)
    }
    pub(super) fn place(&mut self, at: Rect) -> Is<Place> {
        self.target.place(self.desktop, at).map_err(End::Broken)
    }
    fn text(&mut self) -> Is<String> {
        self.target.text(self.desktop).map_err(End::Broken)
    }
    fn clear(&mut self) -> Is<()> {
        self.target.clear(self.desktop).map_err(End::Broken)
    }
    /// What reached the window, once nothing comes any more.
    fn got(&mut self) -> Is<Vec<Got>> {
        let mut all = Vec::new();
        for quiet in 0.. {
            (self.sleep)(40);
            let more = self.target.take(self.desktop).map_err(End::Broken)?;
            let last = more.is_empty();
            all.extend(more);
            if last && quiet > 0 {
                break;
            }
        }
        Ok(all)
    }
    pub(super) fn fresh(&mut self) -> Is<()> {
        self.got().map(drop)
    }

    /// Single clicks at places nobody chose: how far from there they arrive.
    fn hits(&mut self, r: Rect, n: usize, pace: Pace) -> Is<Value> {
        self.fresh()?;
        let mut dice = Dice((n as i64 * 77 + r.x as i64) as u64);
        let places: Vec<Point> = (0..n).map(|_| Point { x: r.x + 2 + dice.next(r.width - 4), y: r.y + 2 + dice.next(r.height - 4) }).collect();
        for p in &places {
            self.does(&[click(*p, json!({}))], pace)?;
        }
        let got = self.got()?;
        let downs: Vec<&Got> = got.iter().filter(|g| g.kind == "down:left" || g.kind == "double:left").collect();
        let off: Vec<i32> = places.iter().zip(&downs).map(|(p, g)| (p.x - g.x).abs().max((p.y - g.y).abs())).collect();
        Ok(json!({ "of": n, "arrived": downs.len(), "within1": off.iter().filter(|d| **d <= 1).count(), "worst": off.iter().max() }))
    }

    /// The shortest pause at which nothing is lost. One clean run at the known one is enough. Else the first of `coarse` that is clean, and from
    /// there halfway to the last one that was not, until the two are 10 % apart. `once`: how many were lost, and how many went through a second.
    fn search(&mut self, known: Option<u64>, coarse: &[u64], once: &mut dyn FnMut(&mut Self, u64) -> Is<(usize, f64)>) -> Is<Value> {
        let mut tried = Vec::new();
        let mut run = |s: &mut Self, gap: u64| -> Is<(usize, f64)> {
            let (lost, rate) = once(s, gap)?;
            tried.push(json!({ "gapUs": gap, "perSecond": rate.round(), "lost": lost }));
            Ok((lost, rate))
        };
        let (mut bad, mut good) = (None, None);
        let began = std::time::Instant::now();
        if let Some(gap) = known.filter(|_| !self.limits) {
            match run(self, gap)? {
                (0, rate) => good = Some((gap, rate)),
                _ => bad = Some(gap),
            }
        }
        if good.is_none() {
            self.searches()?;
            let first = bad;
            for gap in coarse.iter().copied().filter(|g| first.is_none_or(|b| *g > b)) {
                match run(self, gap)? {
                    (0, rate) => {
                        good = Some((gap, rate));
                        break;
                    }
                    _ => bad = Some(gap),
                }
            }
            while let (Some(b), Some((g, _))) = (bad, good) {
                // It is no use to know it exactly when he waits for it.
                if (g - b) * 10 <= g || g - b < 20 || !self.limits && began.elapsed().as_secs() >= 5 {
                    break;
                }
                let gap = b + (g - b) / 2;
                match run(self, gap)? {
                    (0, rate) => good = Some((gap, rate)),
                    _ => bad = Some(gap),
                }
            }
        }
        Ok(json!({ "tried": tried, "gapUs": good.map(|g| g.0), "perSecond": good.map(|g| g.1.round()) }))
    }

    /// How many points the program did not get, how many went through a second; and of those how many are only merged, how many gone.
    fn line_once(&mut self, r: Rect, n: usize, gap: u64) -> Is<(usize, f64, (usize, usize))> {
        self.fresh()?;
        let points = wander(r, n);
        let began = std::time::Instant::now();
        self.does(&[path(&points, json!({ "gapUs": gap }))], Pace::default())?;
        let rate = n as f64 / began.elapsed().as_secs_f64().max(1e-6);
        let got = self.got()?;
        Ok((n - arrived(&points, &got), rate, gone(&points, &got)))
    }

    /// `gap`: a pause after each character; none: in bursts, as PKM types (engine.rs).
    fn text_once(&mut self, field: Rect, n: usize, gap: Option<u64>) -> Is<(usize, f64, Vec<Value>)> {
        let lines = tongues::text(self.seed, n);
        let text: String = lines.iter().map(|l| l.1.as_str()).collect();
        self.clear()?;
        self.does(&[click(field.center(), json!({}))], Pace::default())?;
        let began = std::time::Instant::now();
        self.does(&[with(json!({ "type": "type", "text": text, "exact": true }), gap.map_or(json!({}), |g| json!({ "gapUs": g })))], Pace::default())?;
        // The program may still be busy with it: only then it is over.
        let (mut is, mut took) = (self.text()?, began.elapsed());
        for _ in 0..200 {
            if wrong(&text, &is).0 == 0 {
                break;
            }
            (self.sleep)(100);
            let now = self.text()?;
            let same = now == is;
            is = now;
            if same {
                break;
            }
            took = began.elapsed();
        }
        let tongues = tongues::compared(&lines, &is);
        let bad = tongues.iter().map(|t| t["of"].as_u64().unwrap_or(0) - t["right"].as_u64().unwrap_or(0)).sum::<u64>() as usize;
        // Nothing missing, yet something else there: more than was typed.
        Ok((bad.max((wrong(&text, &is).0 > 0) as usize), n as f64 / took.as_secs_f64().max(1e-6), tongues))
    }

    /// 3,000 characters, more than Windows keeps for a program that is slower: a shorter text proves nothing.
    fn typed(&mut self, field: Rect) -> Is<Value> {
        let mut out = self.typed_fast(field)?;
        // The same way with Caps Lock on, and with his input method the other way round: a few sentences each, then all is as it was.
        for (name, caps) in [("caps", true), ("method", false)] {
            let was = self.desktop.writes(None, None);
            let set = if caps { (Some(!was.0), None) } else { (None, was.1.map(|on| !on)) };
            if set == (None, None) {
                continue;
            }
            self.desktop.writes(set.0, set.1);
            (self.sleep)(60);
            // Not every keyboard has an input method that can be turned on.
            let turned = caps || self.desktop.writes(None, None).1 == set.1;
            let r = if turned { self.text_once(field, 500, None).map(Some) } else { Ok(None) };
            self.desktop.writes(set.0.map(|c| !c), was.1.filter(|_| !caps));
            (self.sleep)(60);
            if let Some((bad, _, tongues)) = r? {
                out[name] = json!({ "on": if caps { !was.0 } else { was.1 == Some(false) }, "wrong": bad, "of": 500, "bad": tongues.into_iter().filter(|t| t["right"] != t["of"]).collect::<Vec<_>>() });
            }
        }
        Ok(out)
    }
    fn typed_fast(&mut self, field: Rect) -> Is<Value> {
        const N: usize = 3000;
        let (lost, rate, tongues) = self.text_once(field, N, None)?;
        let mut out = json!({ "characters": N, "bursts": { "wrong": lost, "perSecond": rate.round() }, "tongues": tongues });
        // The other way: the same pause after each. Only when bursts do not work here, are slower than that way was the last time, or it was never tried.
        let other = self.known["even"].as_f64();
        if lost > 0 || self.limits || other.is_none_or(|e| e > rate * 1.1) {
            let known = Some(self.known["character"].as_u64().unwrap_or(1000));
            // The longer the text, the surer the pace: what waits for a slow program fills up only slowly.
            let n = if self.limits { 6000 } else if lost == 0 { 1200 } else { N };
            let even = self.search(known, &[0, 250, 1000, 3000, 8000], &mut |s, gap| s.text_once(field, n, Some(gap)).map(|r| (r.0, r.1)))?;
            out["even"] = even;
        }
        let even = out["even"]["perSecond"].as_f64();
        let bursts = lost == 0 && even.is_none_or(|e| e <= rate);
        // Known the next time, so that it need not be tried again.
        out["evenPerSecond"] = json!(even.or(other));
        out["way"] = json!(if bursts { "bursts" } else { "even" });
        out["wrong"] = json!(if bursts || even.is_some() { 0 } else { lost });
        out["perSecond"] = json!(if bursts { Some(rate.round()) } else { even });
        // For a field that does not tell what is in it.
        out["gapUs"] = if out["even"]["gapUs"].is_u64() { out["even"]["gapUs"].clone() } else { json!(self.known["character"].as_u64().unwrap_or(1000)) };
        Ok(out)
    }

    /// One of the drawings (drawings.rs), stroke by stroke over its pale original. How far each line is from it is seen by what the window received.
    fn draws(&mut self, kind: &str, place: Place, pace: Pace) -> Is<Value> {
        let c = place.canvas;
        let strokes = drawing(kind, self.seed, Rect { x: c.x + 10, y: c.y + 10, width: c.width - 20, height: c.height - 20 });
        self.target.original(&strokes.iter().map(|s| s.points.clone()).collect::<Vec<_>>()).map_err(End::Broken)?;
        self.fresh()?;
        let actions: Vec<Value> = strokes.iter().map(|s| path(&s.points, if s.slow.is_empty() { json!({}) } else { json!({ "gapUs": s.slow.iter().map(|g| g + pace.point).collect::<Vec<_>>() }) })).collect();
        let began = std::time::Instant::now();
        self.does(&actions, pace)?;
        let seconds = began.elapsed().as_secs_f64();
        // From each press to its release.
        let got = self.got()?;
        let (mut lines, mut down, mut closed): (Vec<Vec<Point>>, bool, usize) = (Vec::new(), false, 0);
        for g in &got {
            let p = Point { x: g.x, y: g.y };
            match g.kind.as_str() {
                "down:left" | "double:left" => (down, _) = (true, lines.push(vec![p])),
                "up:left" if down => {
                    (closed, down) = (closed + 1, false);
                    lines.last_mut().expect("pressed").push(p);
                }
                "move" if down => lines.last_mut().expect("pressed").push(p),
                _ => {}
            }
        }
        let (mut largest, mut sum, mut n, mut merged, mut lost) = (0.0f64, 0.0, 0usize, 0usize, 0usize);
        for (i, s) in strokes.iter().enumerate() {
            let line = lines.get(i).map(Vec::as_slice).unwrap_or(&[]);
            let mut k = 0;
            for p in &s.points {
                let d = away(*p, line);
                (largest, sum, n) = (largest.max(d), sum + d, n + 1);
                match line[k.min(line.len())..].iter().take(8).position(|q| (q.x - p.x).abs() <= 1 && (q.y - p.y).abs() <= 1) {
                    Some(at) => k += at + 1,
                    None if d <= 1.0 => merged += 1,
                    None => lost += 1,
                }
            }
        }
        self.pictures.push(json!({ "kind": kind, "lines": lines.iter().map(|l| l.iter().map(|p| [p.x - c.x, p.y - c.y]).collect::<Vec<_>>()).collect::<Vec<_>>(), "size": [c.width, c.height] }));
        Ok(json!({ "name": kind, "strokes": strokes.len(), "arrived": closed, "points": n, "lost": lost, "merged": merged, "largest": (largest * 10.0).round() / 10.0, "mean": (sum / n.max(1) as f64 * 100.0).round() / 100.0, "seconds": (seconds * 10.0).round() / 10.0 }))
    }

    /// Buttons, double clicks, the wheel, what is held meanwhile, repeats: each once, and whether exactly that arrived.
    fn kinds(&mut self, place: Place, pace: Pace) -> Is<Value> {
        type Right = Box<dyn Fn(&[Got]) -> bool>;
        fn n(g: &[Got], kind: &str) -> usize {
            g.iter().filter(|x| x.kind == kind).count()
        }
        fn held(flag: u32) -> Right {
            Box::new(move |g| g.iter().any(|x| x.kind == "down:left" && x.flags & flag != 0))
        }
        // Each at another place: two clicks at one would become a double click, or cost the time in which they do.
        let places = Cell::new(0);
        let c = || { let n = places.get(); places.set(n + 1); Point { x: place.canvas.x + place.canvas.width * (n % 5 + 1) / 6, y: place.canvas.y + place.canvas.height * (n % 3 + 1) / 4 } };
        let wheel = |dx: i32, dy: i32| click(c(), json!({ "type": "scroll", "dx": dx, "dy": dy }));
        let line = wander(Rect { height: 40, ..place.canvas }, 60);
        let turns: Vec<(&str, Vec<Value>, Right)> = vec![
            ("right click", vec![click(c(), json!({ "button": "right" }))], Box::new(|g| n(g, "down:right") == 1 && n(g, "up:right") == 1)),
            ("middle click", vec![click(c(), json!({ "button": "middle" }))], Box::new(|g| n(g, "down:middle") == 1)),
            ("double click", vec![click(c(), json!({ "type": "double_click" }))], Box::new(|g| n(g, "double:left") == 1 && n(g, "up:left") == 2)),
            ("click with Ctrl", vec![click(c(), json!({ "hold": ["CTRL"] }))], held(8)),
            ("click with Shift", vec![click(c(), json!({ "hold": ["SHIFT"] }))], held(4)),
            ("click with Alt", vec![click(c(), json!({ "hold": ["ALT"] }))], held(32)),
            ("click with Space", vec![click(c(), json!({ "hold": ["SPACE"] }))], held(64)),
            ("wheel down", vec![wheel(0, 300)], Box::new(|g| g.iter().filter(|x| x.kind == "wheel").map(|x| x.y).sum::<i32>() == -360)),
            ("wheel up", vec![wheel(0, -100)], Box::new(|g| g.iter().filter(|x| x.kind == "wheel").map(|x| x.y).sum::<i32>() == 120)),
            ("wheel sideways", vec![wheel(200, 0)], Box::new(|g| g.iter().filter(|x| x.kind == "wheel").map(|x| x.x).sum::<i32>() == 240)),
            ("Shift during a drag", vec![path(&line, json!({ "keys": [[20, "SHIFT", true], [40, "SHIFT", false]] }))], Box::new(|g| {
                let m: Vec<bool> = g.iter().filter(|x| x.kind == "move" && x.flags & 1 != 0).map(|x| x.flags & 4 != 0).collect();
                m.first() == Some(&false) && m.iter().any(|s| *s) && m.last() == Some(&false)
            })),
            // As games want it: down once, up once.
            ("a key held", vec![click(c(), json!({})), json!({ "type": "hold_key", "key": "K", "ms": 300 })], Box::new(|g| n(g, "key:75") == 1 && n(g, "keyup:75") == 1)),
            ("a key that repeats", vec![click(c(), json!({})), json!({ "type": "hold_key", "key": "RIGHT", "times": 12, "gapUs": 15000 })], Box::new(|g| n(g, "key:39") == 12 && n(g, "keyup:39") == 1)),
        ];
        let (of, mut bad, mut arrived, mut taken) = (turns.len(), Vec::new(), json!({}), Vec::new());
        // With an input method for Chinese or Japanese a letter would become a word: the engine turns it off for such a key.
        let composes = self.desktop.composes();
        let mut disturbed = Vec::new();
        for (name, actions, right) in turns {
            // A key or button that somebody else pressed or let go in the middle spoils it, and says nothing about PKM: once more then.
            for left in (0..3).rev() {
                self.fresh()?;
                self.does(&actions, pace)?;
                let got = self.got()?;
                if right(&got) {
                    break;
                }
                arrived[name] = json!(got.iter().filter(|g| g.kind != "move").take(20).map(|g| format!("{} {}", g.kind, g.flags)).collect::<Vec<_>>());
                if left > 0 && got.iter().any(|g| g.flags & FOREIGN != 0 && !g.kind.starts_with("move") && g.kind != "merged") {
                    disturbed.push(name.to_string());
                    // Else it would be a double click, however slow he set them.
                    (self.sleep)(950);
                    continue;
                }
                bad.push(name.to_string());
                break;
            }
        }
        // A shortcut that another program owns never comes here, and that is no fault of the keyboard: then another one is tried.
        let mut came = false;
        for f in ["F9", "F8", "F11", "F6"] {
            let chord = ["CTRL", "SHIFT", f];
            self.fresh()?;
            self.does(&[json!({ "type": "keypress", "keys": chord })], pace)?;
            let got = self.got()?;
            let code = 0x70 + f[1..].parse::<u16>().unwrap_or(1) - 1;
            if got.iter().any(|x| x.kind == format!("key:{code}") && x.flags & 12 == 12) {
                came = true;
                break;
            }
            let name = chord.join("+");
            let keys: Vec<super::keys::Key> = chord.iter().filter_map(|k| super::keys::parse(k)).collect();
            if self.desktop.taken(&keys) { taken.push(name.clone()) }
            arrived[name] = json!(got.iter().take(20).map(|g| format!("{} {}", g.kind, g.flags)).collect::<Vec<_>>());
        }
        // All of them taken: nothing is known, and nothing is wrong with PKM.
        if !came && taken.len() < 4 {
            bad.push("a shortcut with Ctrl and Shift".into());
        }
        // In the field: all of it, replaced.
        self.clear()?;
        let word = |text: &str| json!({ "type": "type", "text": text, "exact": true });
        self.does(&[click(place.field.center(), json!({})), word("before"), json!({ "type": "keypress", "keys": ["CTRL", "HOME"] }), json!({ "type": "keypress", "keys": ["CTRL", "SHIFT", "END"] }), word("after")], pace)?;
        (self.sleep)(200);
        if self.text()? != "after" {
            bad.push("select and replace in a field".to_string());
        }
        Ok(json!({ "of": of + 2, "wrong": bad, "taken": taken, "disturbed": disturbed, "inputMethod": composes, "arrived": arrived }))
    }

    /// Stopped in the middle of a path with Shift held: when the last movement arrived after it, and what is down then. `by`: the user
    /// does it, `mouse` or `esc`; else it is done here.
    fn stops(&mut self, place: Place, pace: Pace, by: Option<&str>) -> Is<Value> {
        self.fresh()?;
        let gap = pace.point.max(500);
        let n = if by.is_some() { (self.asks * 1000 / gap).clamp(1000, 400_000) as usize } else { 3000 };
        let points: Vec<Point> = wander(place.canvas, 2000).into_iter().cycle().take(n).collect();
        let action = path(&points, json!({ "gapUs": gap, "hold": ["SHIFT"] }));
        let raised = Cell::new(0u64);
        let o = if by.is_none() {
            let (count, pause, interrupt) = (Cell::new(0), self.pause, self.interrupt);
            let counted = |us: u64| {
                count.set(count.get() + 1);
                if count.get() == 300 {
                    raised.set(now_ms());
                    interrupt.raise(Stop::Takeover);
                }
                pause(us)
            };
            self.acts(&[action], pace, &counted)
        } else {
            self.act(&[action], pace)
        };
        let (why, noticed) = (self.interrupt.get(), self.interrupt.since());
        // From the movement or key that counted. A hand on the mouse trembles before it moves: that is told, and is not PKM's time.
        let touched = (self.touched)();
        if by.is_some() {
            raised.set(Some(self.interrupt.happened()).filter(|h| *h > 0).unwrap_or(touched));
        }
        let got = self.got()?;
        let down = self.desktop.pressed();
        (self.again)();
        if o.status == "completed" {
            return Ok(json!({ "tried": false }));
        }
        // Only what is ours counts: with the user's hand on the mouse there are movements after it, too. Ours come with Shift.
        let last = got.iter().filter(|g| g.kind == "move" && g.flags & 5 == 5).map(|g| g.ms).max().unwrap_or(0);
        // What was sent and did not arrive, or arrived after his hand was there: nobody can say that it did what it should.
        let sent = o.results.last().and_then(|r| r["at"].as_u64()).unwrap_or(0) as usize;
        let sure = arrived(&points[..sent.min(points.len())], &got.into_iter().filter(|g| g.ms < raised.get()).collect::<Vec<_>>());
        Ok(json!({ "tried": true, "why": format!("{why:?}").to_lowercase(), "noticed": after(noticed, raised.get()), "hand": by.map(|_| raised.get().saturating_sub(touched)), "ms": last.saturating_sub(raised.get()), "at": sent, "doubtful": sent - sure.min(sent), "down": down }))
    }

    /// Ways that may leave his pointer and his window alone, tried while another window is in front.
    fn quiet(&mut self, place: Place) -> Is<Value> {
        let mut out = Vec::new();
        for way in ["pen", "touch", "messages", "element", "field"] {
            self.fresh()?;
            self.clear()?;
            self.target.elsewhere(self.desktop, true).map_err(End::Broken)?;
            (self.sleep)(250);
            let (front, cursor) = (self.desktop.front().map(|f| f.id), self.desktop.cursor());
            let points = wander(Rect { height: 60, ..place.canvas }, 80);
            let r = self.desktop.quietly(way, place.id, &points, if way == "element" { place.button } else { place.field });
            (self.sleep)(150);
            let (after, now) = (self.desktop.cursor(), self.desktop.front().map(|f| f.id));
            let got = self.got()?;
            let works = r.is_ok() && match way {
                "element" => got.iter().any(|g| g.kind == "button"),
                "field" => self.text()? == QUIET,
                _ => {
                    let kind = if way == "messages" { "move" } else { way };
                    let of: Vec<Got> = got.into_iter().filter(|g| g.kind == kind).collect();
                    arrived(&points, &of) * 10 >= points.len() * 9
                }
            };
            out.push(json!({ "way": way, "works": works, "movesPointer": (after.x - cursor.x).abs() + (after.y - cursor.y).abs() > 2, "takesFocus": now != front, "error": r.err() }));
            self.target.elsewhere(self.desktop, false).map_err(End::Broken)?;
        }
        Ok(json!(out))
    }

    /// More and more lines at the same moment, each by a finger of its own: how many of them arrive whole, and that all are lifted, also when it is stopped in the middle.
    fn several(&mut self, place: Place) -> Is<Value> {
        let (mut rows, interrupt) = (Vec::new(), self.interrupt);
        let area = Rect { x: place.canvas.x + 8, y: place.canvas.y + 8, width: place.canvas.width - 16, height: place.canvas.height - 16 };
        let mut tries = |t: &mut Self, n: usize, points: usize, stop: &dyn Fn() -> bool| -> Is<(Result<Sent, String>, Vec<Came>, Value)> {
            t.fresh()?;
            t.target.original(&[]).map_err(End::Broken)?;
            (t.sleep)(120);
            let (front, cursor, ways) = (t.desktop.front().map(|f| f.id), t.desktop.cursor(), fingers::lines(area, n, points));
            let all: Vec<Finger> = ways.iter().map(|w| Finger { home: t.desktop.root_at(w[0]), way: w.clone() }).collect();
            let r = t.desktop.fingers(&all, 8, &|| interrupt.get() != Stop::None || stop());
            (t.sleep)(200);
            let (now, after) = (t.desktop.cursor(), t.desktop.front().map(|f| f.id));
            let got: Vec<Got> = t.got()?.into_iter().filter(|g| g.kind == "touch").collect();
            // His hand came: that is no result of the fingers.
            if interrupt.get() != Stop::None { return Err(End::Stopped); }
            let came = fingers::judged(&ways, &got);
            Ok((r, came, json!({ "movesPointer": (now.x - cursor.x).abs() + (now.y - cursor.y).abs() > 2, "takesFocus": after != front })))
        };
        for n in [1, 2, 5, 10] {
            let (r, came, more) = tries(self, n, 90, &|| false)?;
            let whole = came.iter().filter(|c| c.part >= 0.95 && c.lifted).count();
            let ms = r.as_ref().map_or(0, |s| s.ms).max(1);
            let arrived: f64 = came.iter().map(|c| c.part * 90.0).sum();
            rows.push(with(json!({ "n": n, "whole": whole, "began": came.iter().filter(|c| c.part > 0.0).count(), "down": came.iter().filter(|c| c.part > 0.0 && !c.lifted).count(), "rate": (arrived * 1000.0 / ms as f64).round(), "error": r.err() }), more));
            if whole == 0 { break; }
        }
        let best = rows.iter().filter_map(|r| r["whole"].as_u64()).max().unwrap_or(0) as usize;
        let mut out = json!({ "rows": rows, "best": best });
        if best > 0 {
            // In the middle of all lines: every finger goes up at once.
            let steps = Cell::new(0);
            let (r, came, _) = tries(self, best, 90, &|| { steps.set(steps.get() + 1); steps.get() > 30 })?;
            out["stop"] = json!({ "stopped": r.is_ok_and(|s| s.stopped), "down": came.iter().filter(|c| c.part > 0.0 && !c.lifted).count(), "part": came.iter().map(|c| c.part).fold(0.0, f64::max) });
        }
        Ok(out)
    }

    pub(super) fn window_on(m: &Monitor) -> Rect {
        let (w, h) = ((m.work.width * 4 / 5).clamp(480, 2200), (m.work.height * 17 / 20).clamp(400, 1500));
        Rect { x: m.work.x + (m.work.width - w) / 2, y: m.work.y + (m.work.height - h) / 2, width: w, height: h }
    }

    /// The whole test, or the picture he takes himself (picture.rs).
    pub fn does_all(&mut self, picture: bool) -> Value {
        if picture { self.picture() } else { self.run() }
    }
    pub fn run(&mut self) -> Value {
        let began = now_ms();
        let mut out = json!({ "at": began });
        match self.all(&mut out) {
            Ok(()) => out["done"] = json!(true),
            Err(End::Stopped) => {
                out["done"] = json!(false);
                out["why"] = json!("stopped");
            }
            Err(End::Broken(e)) => {
                out["done"] = json!(false);
                // `window`: the test window did not answer; `front`: it did not come to the front.
                out["code"] = json!(["window", "front"].into_iter().find(|c| e.starts_with(&format!("{c}:"))).unwrap_or("input"));
                out["why"] = json!(e);
            }
        }
        out["down"] = json!(self.desktop.pressed());
        out["list"] = json!(self.done);
        self.shows_end(&out);
        out["seconds"] = json!((now_ms() - began) as f64 / 1000.0);
        out
    }

    fn all(&mut self, out: &mut Value) -> Is<()> {
        let monitors = self.desktop.monitors();
        let home = monitors.iter().find(|m| m.primary).or(monitors.first()).cloned().ok_or_else(|| End::Broken("no screen is on".into()))?;
        let mut ids: Vec<&str> = ALL.into_iter().filter(|i| self.asks > 0 || !matches!(*i, "mouse" | "esc")).filter(|i| self.only.is_empty() || self.only.iter().any(|o| o == i)).collect();
        if let (Some(at), true) = (ids.iter().position(|i| *i == "slow"), self.limits) {
            ids.insert(at, "long");
        }
        // There is nothing between one screen and none.
        if monitors.len() < 2 && ids.contains(&"across") {
            ids.retain(|i| *i != "across");
            out["skipped"] = json!({ "across": "one-screen" });
        }
        out["shots"] = json!({});
        out["seed"] = json!(self.seed);
        out["drawings"] = json!([]);
        let slow = self.known["slow"].as_u64();
        // Always at full speed first: what was needed once was needed by the window of that day, not by the hand.
        let mut pace = Pace { point: 0, ..Pace::default() };
        // Points that never came, and were not merged either: only then this computer needs a slower pace everywhere.
        let mut really = false;
        out["tests"] = json!({});
        for (n, id) in ids.iter().enumerate() {
            let place = self.place(Self::window_on(&home))?;
            self.begins(&ids, n)?;
            let from = std::time::Instant::now();
            match *id {
                "still" => {
                    let (mut r, shot) = self.draws_photo()?;
                    out["shots"][*id] = shot;
                    let n = |k: &str| r[k].as_f64().unwrap_or(0.0);
                    // The hand drew what was planned, and that is like the photo: anyone knows cup and apple again.
                    let fine = n("outlines") >= 99.0 && n("planned") >= 97.0 && n("lines") >= 70.0 && n("bright") >= 80.0;
                    self.ends(id, fine, format!("{} % · {} s", n("lines").min(n("bright")), r["seconds"]));
                    self.pictures.push(json!({ "kind": id, "size": r["size"] }));
                    (r["name"], r["ok"]) = (json!(id), json!(fine));
                    out["drawings"].as_array_mut().expect("a list").push(r);
                }
                "basic" | "signature" | "solids" => {
                    // Every stroke pressed and released, and no point more than a pixel beside it. A merged one that leaves the line where it is is no fault.
                    let off = |r: &Value| r["strokes"] != r["arrived"] || r["largest"].as_f64().is_none_or(|l| l > 1.0);
                    if self.limits && out["path"].is_null() {
                        let found = self.search(None, &GAPS, &mut |s, gap| {
                            let (missing, rate, (_, gone)) = s.line_once(place.canvas, 1000, gap)?;
                            really |= gone > 0;
                            Ok((missing, rate))
                        })?;
                        pace.point = found["gapUs"].as_u64().unwrap_or(16_000);
                        out["path"] = found;
                    }
                    let mut r = self.draws(id, place, pace)?;
                    // This one again, slower; the next drawing begins at full speed all the same.
                    for slower in [pace.point, 1000, 4000] {
                        if !off(&r) {
                            break;
                        }
                        self.searches()?;
                        self.pictures.pop();
                        r = self.draws(id, place, Pace { point: slower.max(pace.point), ..pace })?;
                        r["gapUs"] = json!(slower.max(pace.point));
                    }
                    let fine = !off(&r);
                    out["shots"][*id] = self.shot(place.canvas, SHOT);
                    self.ends(id, fine, format!("{} px · {} s", r["largest"], r["seconds"]));
                    out["drawings"].as_array_mut().expect("a list").push(r);
                }
                "long" => {
                    let points = 10_000;
                    let mut slower = 0;
                    let (took, lost, merged) = loop {
                        let (_, rate, (merged, lost)) = self.line_once(place.canvas, points, pace.point)?;
                        match GAPS.iter().find(|g| **g > pace.point).copied().filter(|_| slower < 3 && lost > 0) {
                            Some(gap) => (pace.point, slower) = (gap, slower + 1),
                            None => break (points as f64 / rate, lost, merged),
                        }
                    };
                    self.ends(id, lost == 0, format!("{} / {points}", points - lost));
                    out["long"] = json!({ "points": points, "lost": lost, "merged": merged, "whole": true, "slower": slower, "seconds": (took * 10.0).round() / 10.0 });
                }
                "slow" => {
                    // A program that needs 3 ms for each movement, as one that draws a lot. Windows keeps only the last movement for it: no burst helps.
                    self.target.busy(self.desktop, 3000).map_err(End::Broken)?;
                    let r = self.search(slow.or(Some(4000)), &GAPS, &mut |s, gap| s.line_once(place.canvas, 300, gap).map(|l| (l.0, l.1)));
                    self.target.busy(self.desktop, 0).map_err(End::Broken)?;
                    let r = r?;
                    self.ends(id, r["gapUs"].is_u64(), format!("{}/s", r["perSecond"].as_f64().unwrap_or(0.0)));
                    out["slow"] = r;
                }
                "clicks" => {
                    let r = self.kinds(place, pace)?;
                    let (of, bad) = (r["of"].as_u64().unwrap_or(0), r["wrong"].as_array().map_or(0, Vec::len) as u64);
                    self.ends(id, bad == 0, format!("{} / {of}", of.saturating_sub(bad)));
                    out["kinds"] = r;
                }
                "pops" => {
                    let r = self.pops(place)?;
                    self.ends(id, r["ok"] == true, match r["limit"].as_u64() { Some(ms) => format!("{ms} ms · {} / {}", r["hit"], r["of"]), None => format!("{} / {}", r["hit"], r["of"]) });
                    out["pops"] = r;
                }
                "packet" => {
                    let r = self.packets(place)?;
                    self.ends(id, r["ok"] == true, format!("{} / {} · {} ms", r["opened"], r["of"], r["click"].as_u64().unwrap_or(0) + r["open"].as_u64().unwrap_or(0)));
                    out["packet"] = r;
                }
                "text" => {
                    let r = self.typed(place.field)?;
                    let (of, bad) = (r["characters"].as_u64().unwrap_or(0), r["wrong"].as_u64().unwrap_or(0));
                    let ways = ["caps", "method"].iter().all(|w| r[w].is_null() || r[w]["wrong"] == 0);
                    self.ends(id, bad == 0 && ways, if bad == 0 { self.fill("tongues", &[("n", r["tongues"].as_array().into_iter().flatten().filter(|t| !["emoji", "rare", "code"].contains(&t["name"].as_str().unwrap_or(""))).count().to_string())]) } else { format!("{} / {of}", of.saturating_sub(bad)) });
                    out["pace"] = json!({ "pointUs": if really { pace.point } else { 0 }, "characterUs": r["gapUs"], "bursts": r["way"] == "bursts" });
                    out["text"] = r;
                }
                "screens" => self.on_screens(&monitors, pace, out)?,
                "across" => self.across(&monitors, &home, pace, out)?,
                "quiet" => {
                    let r = self.quiet(place)?;
                    let n = r.as_array().map_or(0, |a| a.iter().filter(|q| q["works"] == true).count());
                    // Which of them a computer has is no mistake; one is enough.
                    self.ends(id, n > 0, format!("{n} / 5"));
                    out["quiet"] = r;
                }
                "fingers" => {
                    let r = self.several(place)?;
                    let (best, down) = (r["best"].as_u64().unwrap_or(0), r["rows"].as_array().into_iter().flatten().chain([&r["stop"]]).filter_map(|r| r["down"].as_u64()).sum::<u64>());
                    let most = r["rows"].as_array().and_then(|a| a.last()).map_or((0, 0), |r| (r["whole"].as_u64().unwrap_or(0), r["n"].as_u64().unwrap_or(0)));
                    // How many this computer takes is no mistake; that none stays down is what counts, and more than one makes it worth it.
                    self.ends(id, best > 1 && down == 0 && r["stop"]["stopped"] == true, format!("{} / {}", most.0, most.1));
                    out["fingers"] = r;
                }
                "stop" => {
                    let r = self.stops(place, pace, None)?;
                    self.ends(id, r["down"].as_array().is_some_and(Vec::is_empty), format!("{} ms", r["ms"]));
                    out["stop"]["itself"] = r;
                    if let Some((before, after)) = (self.dies)() {
                        out["dies"] = json!({ "wasDown": before, "isDown": after });
                    }
                }
                by => {
                    (self.sleep)(1500);
                    (self.again)();
                    let r = self.stops(place, pace, Some(by))?;
                    self.ends(by, r["tried"] == true && r["noticed"].as_u64().is_some_and(|n| n <= 100) && r["ms"].as_u64().is_some_and(|n| n <= 100), if r["tried"] == true { format!("{} ms", r["noticed"]) } else { "–".into() });
                    out["stop"][by] = r;
                    (self.sleep)(1200);
                    (self.again)();
                }
            }
            out["tests"][*id] = json!((from.elapsed().as_secs_f64() * 10.0).round() / 10.0);
            // The page shows each figure as soon as it is there. Of what is one thing to him the first mistake counts.
            let ok = self.done.iter().filter(|d| d[3].as_str().is_some_and(|i| item(i) == item(id))).all(|d| d[0] == true);
            let mut so = out.clone();
            so["shots"].take();
            (self.progress)(json!({ "ended": item(id), "ok": ok, "so": so }));
        }
        Ok(())
    }

    fn on_screens(&mut self, monitors: &[Monitor], pace: Pace, out: &mut Value) -> Is<()> {
        let mut screens = Vec::new();
        for m in monitors {
            let place = self.place(Self::window_on(m))?;
            let hits = self.hits(place.canvas, 20, pace)?;
            let (.., (merged, lost)) = self.line_once(place.canvas, 500, pace.point)?;
            screens.push(json!({ "number": m.number, "width": m.bounds.width, "height": m.bounds.height, "x": m.bounds.x, "y": m.bounds.y, "scale": m.scale, "hits": hits, "lost": lost, "merged": merged, "of": 500 }));
        }
        let sum = |k: &str| screens.iter().map(|s| s["hits"][k].as_u64().unwrap_or(0)).sum::<u64>();
        let (ok, of) = (sum("within1"), sum("of"));
        let gone = screens.iter().map(|s| s["lost"].as_u64().unwrap_or(0)).sum::<u64>();
        let fine = ok == of && gone == 0;
        out["screens"] = json!(screens);
        self.ends("screens", fine, if gone > 0 { format!("{ok} / {of} · −{gone}") } else { format!("{ok} / {of}") });
        Ok(())
    }
    /// Pressed on one screen, released on the other, without letting go between.
    fn across(&mut self, monitors: &[Monitor], home: &Monitor, pace: Pace, out: &mut Value) -> Is<()> {
        let Some(other) = monitors.iter().find(|m| m.name != home.name) else { return Ok(()) };
        let place = self.place(Self::window_on(home))?;
        self.fresh()?;
        let (a, b) = (place.canvas.center(), other.work.center());
        let points: Vec<Point> = (0..=400).map(|i| Point { x: a.x + (b.x - a.x) * i / 400, y: a.y + (b.y - a.y) * i / 400 }).filter(|p| monitors.iter().any(|m| m.bounds.contains(*p))).collect();
        self.does(&[path(&points, json!({ "leaves": true }))], pace)?;
        let got = self.got()?;
        let (merged, lost) = gone(&points, &got);
        let whole = got.iter().filter(|g| g.kind == "up:left").count() == 1;
        out["across"] = json!({ "of": points.len(), "lost": lost, "merged": merged, "whole": whole });
        self.ends("across", lost == 0 && whole, format!("{} / {}", points.len() - lost, points.len()));
        Ok(())
    }

    /// The whole result stays on the white area until he closes it.
    fn shows_end(&mut self, out: &Value) {
        let lines = self.lines();
        let bad: Vec<String> = lines.iter().filter(|d| d[0] == false).filter_map(|d| d[3].as_str()).map(|id| self.word("bad", id)).collect();
        let title = if out["done"] != true { self.fill("stopped", &[]) } else if bad.is_empty() { self.fill("passed", &[]) } else { self.fill("failed", &[("n", bad.len().to_string())]) };
        // What Windows merged is told, and is no fault.
        let drawn = out["drawings"].as_array().into_iter().flatten().chain(out["screens"].as_array().into_iter().flatten()).chain([&out["across"], &out["long"]]);
        let merged: u64 = drawn.filter_map(|d| d["merged"].as_u64()).sum();
        let p = &out["pops"];
        let n = |k: &str| p[k].as_f64().map(|v| v.to_string());
        let limit = n("limit").map(|ms| {
            let more = n("small").map(|px| self.fill("smallest", &[("px", px)])).into_iter().chain(n("speed").map(|v| self.fill("fastest", &[("v", v)])));
            [self.fill(if p["screen"] == true { "screenLimit" } else { "limit" }, &[("ms", ms), ("frame", n("frame").unwrap_or_default())])].into_iter().chain(more).collect::<Vec<_>>().join(" ")
        });
        let line = if !bad.is_empty() { bad.join(" ") } else if let (Some(l), true) = (limit, out["done"] == true) { l } else if merged > 0 && out["done"] == true { self.fill("merged", &[("n", merged.to_string())]) } else { String::new() };
        let list: Vec<String> = lines.iter().map(|d| format!("{} {}: {}", if d[0] == true { "✓" } else { "✗" }, d[1].as_str().unwrap_or(""), d[2].as_str().unwrap_or(""))).collect();
        // What is copied is for reading: without pictures.
        let mut out = out.clone();
        out["shots"].take();
        let _ = self.target.show(&json!({ "title": title, "line": line, "done": lines, "end": true, "from": 1.0, "to": 1.0, "seconds": 0, "left": 0, "buttons": self.words["buttons"], "own": if self.pictures.iter().any(|p| p["kind"] == "still") { self.words["own"].clone() } else { Value::Null }, "pictures": self.pictures, "number": self.fill("number", &[("n", self.seed.to_string())]),
            "copy": format!("{title}\n{}\n\n{out}", list.join("\n")) }));
    }
}

/// The window of the test on the scripted fake desktop: what was shown there, and what he clicks there one after the other.
#[cfg(any(test, feature = "fake"))]
#[derive(Default)]
pub struct SimTarget(pub Vec<Value>, pub std::collections::VecDeque<String>);
#[cfg(any(test, feature = "fake"))]
impl Target for SimTarget {
    fn place(&mut self, desktop: &mut dyn Desktop, at: Rect) -> Result<Place, String> {
        desktop.as_sim().map(|s| s.test_window(at)).ok_or("not the fake desktop".into())
    }
    fn take(&mut self, desktop: &mut dyn Desktop) -> Result<Vec<Got>, String> {
        Ok(desktop.as_sim().map(|s| std::mem::take(&mut s.reached)).unwrap_or_default())
    }
    fn busy(&mut self, desktop: &mut dyn Desktop, us: u64) -> Result<(), String> {
        if let Some(s) = desktop.as_sim() {
            s.busy = us;
        }
        Ok(())
    }
    fn text(&mut self, desktop: &mut dyn Desktop) -> Result<String, String> {
        Ok(desktop.as_sim().and_then(|s| s.value_of("Test text")).unwrap_or_default())
    }
    fn clear(&mut self, desktop: &mut dyn Desktop) -> Result<(), String> {
        desktop.as_sim().map(|s| s.test_text(String::new())).ok_or("not the fake desktop".into())
    }
    fn show(&mut self, state: &Value) -> Result<(), String> {
        self.0.push(state.clone());
        Ok(())
    }
    fn front(&mut self, _desktop: &mut dyn Desktop, on: bool) -> Result<(), String> {
        self.0.push(json!({ "front": on }));
        Ok(())
    }
    fn original(&mut self, _strokes: &[Vec<Point>]) -> Result<(), String> {
        Ok(())
    }
    fn ask(&mut self, desktop: &mut dyn Desktop, what: &Value) -> Result<Value, String> {
        if what["op"] == "chosen" {
            return Ok(json!({ "chosen": self.1.pop_front() }));
        }
        self.0.push(what.clone());
        desktop.as_sim().map(|s| s.easel_ask(what)).ok_or("not the fake desktop".into())
    }
    fn game(&mut self, desktop: &mut dyn Desktop, ask: Option<&Value>) -> Result<Value, String> {
        desktop.as_sim().map(|s| s.test_game(ask)).ok_or("not the fake desktop".into())
    }
    fn elsewhere(&mut self, desktop: &mut dyn Desktop, on: bool) -> Result<(), String> {
        desktop.as_sim().map(|s| s.elsewhere(on)).ok_or("not the fake desktop".into())
    }
}

#[cfg(test)]
mod tests {
    use super::super::sim::{SimDesktop, TEST_APP};
    use super::*;

    fn test(desktop: &mut SimDesktop, words: &Value) -> Value {
        tests(desktop, words).0
    }
    fn tests(desktop: &mut SimDesktop, words: &Value) -> (Value, Vec<Value>) {
        let clock = desktop.clock.clone();
        let interrupt = Interrupt::default();
        let add = |us: u64| drop(clock.fetch_add(us.max(20), std::sync::atomic::Ordering::SeqCst));
        desktop.reads.begin(Vec::new(), &[TEST_APP.into()]);
        let mut target = SimTarget::default();
        let r = Test { desktop, target: &mut target, interrupt: &interrupt, app: TEST_APP.into(), touched: &|| 0, again: &|| interrupt.clear(), sleep: &|ms| add(ms * 1000), now: &|| clock.load(std::sync::atomic::Ordering::SeqCst) / 1000, pause: &add, progress: &|_| {}, dies: &|| None, words, asks: 0, known: &words["known"], limits: words["limits"] == true, done: Vec::new(), seed: 48213, only: words["only"].as_array().map_or_else(|| ["basic", "signature", "slow", "clicks", "text", "screens", "across", "quiet", "stop"].map(String::from).to_vec(), |o| o.iter().map(|o| o.as_str().unwrap_or("").into()).collect()), pictures: Vec::new() }.run();
        (r, target.0)
    }

    #[test]
    fn several_lines_at_once_are_counted_and_a_stop_lifts_every_finger() {
        for (hands, best, last) in [(10, 10, "10 / 10"), (5, 5, "5 / 10"), (1, 1, "1 / 10")] {
            let mut d = SimDesktop::scene();
            d.hands = hands;
            let (r, _) = tests(&mut d, &json!({ "only": ["fingers"] }));
            let f = &r["fingers"];
            assert_eq!((&r["done"], &f["best"], &r["list"][0][2]), (&json!(true), &json!(best), &json!(last)), "{r}");
            assert_eq!((&r["list"][0][0], &f["stop"]["stopped"], &f["stop"]["down"]), (&json!(hands > 1), &json!(true), &json!(0)), "{r}");
            assert!(f["stop"]["part"].as_f64() < Some(0.5), "it was in the middle: {f}");
        }
    }
    #[test]
    fn one_clean_run_at_the_known_pace_is_enough_and_the_window_shows_how_far_it_is() {
        let mut d = SimDesktop::scene();
        let (r, shown) = tests(&mut d, &json!({ "only": ["basic", "signature", "slow", "clicks", "pops", "packet", "text", "screens", "across", "quiet", "stop"], "known": { "even": 1 }, "now": "{n} of {of} · {what}", "passed": "All passed", "names": { "text": "Typing" } }));
        assert_eq!(r["done"], true, "{r}");
        assert_eq!((r["path"].is_null(), r["slow"]["tried"].as_array().map(Vec::len), &r["text"]["way"], r["text"]["even"].is_null()), (true, Some(1), &json!("bursts"), true), "nothing is looked for: {r}");
        assert_eq!((&r["kinds"]["wrong"], &r["text"]["wrong"], &r["down"], &r["pace"]["pointUs"]), (&json!([]), &json!(0), &json!([]), &json!(0)), "{r}");
        for s in r["drawings"].as_array().unwrap() {
            assert!(s["lost"] == 0 && s["largest"].as_f64() == Some(0.0) && s["strokes"] == s["arrived"], "{s}");
        }
        assert_eq!((&r["screens"][0]["hits"]["within1"], &r["screens"][0]["lost"]), (&json!(20), &json!(0)));
        let stop = &r["stop"]["itself"];
        assert_eq!((&stop["tried"], &stop["down"], &stop["at"]), (&json!(true), &json!([]), &json!(298)), "{r}");
        assert!(shown.iter().any(|s| s["title"] == "2 of 10 · Typing" && s["done"].as_array().map(Vec::len) == Some(1) && s["left"].as_f64() > Some(0.0)), "{shown:?}");
        let end = shown.last().unwrap();
        assert_eq!((&end["end"], end["done"].as_array().map(Vec::len)), (&json!(true), Some(10)));
        assert_eq!((&r["skipped"], r["shots"]["basic"].as_str().is_some_and(|s| s.starts_with("/9j/"))), (&json!({ "across": "one-screen" }), true));
        assert!(!end["copy"].as_str().unwrap().contains("/9j/"), "the text to copy has no pictures in it");
        assert_eq!((r["text"]["tongues"].as_array().map(Vec::len), &r["text"]["caps"]["wrong"], &r["text"]["method"]["wrong"]), (Some(19), &json!(0), &json!(0)), "{}", r["text"]);
        assert_eq!((d.caps, d.ime), (false, false), "as it was");
        assert_eq!(end["pictures"].as_array().map(Vec::len), Some(3));
        let p = &r["packet"];
        assert_eq!((&p["ok"], &p["opened"], &p["wrong"]), (&json!(true), &json!(3), &json!(0)), "{p}");
        let p = &r["pops"];
        assert_eq!((&p["ok"], &p["limit"], &p["screen"], &p["beside"]), (&json!(true), &json!(17), &json!(true), &json!(0)), "{p}");
        assert!(p["speed"].as_f64() >= Some(800.0), "{p}");
        assert_eq!(end["title"], json!("1 / {of}"), "the fake desktop has no quiet way, so one did not pass");
    }

    #[test]
    fn a_drawing_that_is_not_right_is_drawn_again_slower_and_nothing_else_becomes_slow() {
        let mut d = SimDesktop::scene();
        d.loses = 700;
        let known = json!({ "slow": 4000, "character": 0, "even": 1 });
        let (r, shown) = tests(&mut d, &json!({ "search": "once more, slower", "known": known }));
        assert_eq!((&r["pace"]["pointUs"], &r["path"], &r["drawings"][0]["gapUs"]), (&json!(0), &Value::Null, &json!(1000)), "{r}");
        assert!(r["drawings"].as_array().unwrap().iter().all(|s| s["lost"] == 0 && s["largest"].as_f64() <= Some(1.0)), "{r}");
        assert!(shown.iter().any(|s| s["line"] == "once more, slower"));
        let r = test(&mut d, &json!({ "limits": true, "known": known }));
        assert!(r["path"]["gapUs"].as_u64().is_some_and(|g| (680..=780).contains(&g)), "{}", r["path"]);
        assert_eq!(r["pace"]["pointUs"], 0, "it is the window that is slow, not this computer: tasks do not become slower");
    }

    #[test]
    fn all_drawings_arrive_line_by_line_and_the_photo_is_sketched_beside_itself() {
        let (r, shown) = tests(&mut SimDesktop::scene(), &json!({ "only": ["basic", "signature", "solids", "still"], "own": "Take one yourself" }));
        let d = r["drawings"].as_array().unwrap();
        assert_eq!(d.iter().map(|d| d["name"].as_str().unwrap()).collect::<Vec<_>>(), ["basic", "signature", "solids", "still"]);
        assert!(d[3]["ok"] == true && d[3]["planned"].as_f64() == Some(100.0) && d[3]["bright"].as_f64() > Some(80.0) && d[3]["lines"].as_f64() > Some(80.0) && d[3]["seconds"].as_f64() <= Some(25.5), "{}", d[3]);
        assert!(shown.iter().any(|s| s["wide"] == true && s["title"].is_string()) && shown.last().unwrap()["own"] == "Take one yourself");
        assert!(d[..3].iter().all(|s| s["lost"] == 0 && s["largest"] == 0.0 && s["strokes"] == s["arrived"]), "{d:?}");
    }

    #[test]
    fn a_program_that_drops_what_comes_too_fast_gets_bursts_and_loses_nothing() {
        let mut d = SimDesktop::scene();
        let everything = ["basic", "slow", "text"];
        d.queue = Some((2200, 1000));
        let r = test(&mut d, &json!({ "known": { "even": 1 } }));
        assert_eq!((&r["text"]["way"], &r["text"]["wrong"]), (&json!("bursts"), &json!(0)), "{}", r["text"]);
        let r = test(&mut d, &json!({ "only": everything, "limits": true, "known": { "character": 1000 } }));
        let even = &r["text"]["even"];
        assert!(even["tried"][0]["lost"].as_u64() > Some(0) && even["gapUs"].as_u64().is_some_and(|g| (600..=1100).contains(&g)) && r["long"]["lost"] == 0, "{r}");
    }

    #[test]
    fn a_chinese_input_method_takes_no_key_and_a_shortcut_of_another_program_is_named() {
        use super::super::keys::parse;
        let mut d = SimDesktop::scene();
        d.ime = true;
        d.owned.push(["CTRL", "SHIFT", "F9"].iter().filter_map(|k| parse(k)).collect());
        let k = test(&mut d, &json!({}))["kinds"].clone();
        assert_eq!((&k["wrong"], &k["taken"], &k["inputMethod"]), (&json!([]), &json!(["CTRL+SHIFT+F9"]), &json!(true)), "{k}");
        assert!(d.composes(), "it is on again");
    }

    #[test]
    fn a_key_that_somebody_else_lets_go_spoils_no_result_and_one_that_gets_lost_does() {
        let mut d = SimDesktop::scene();
        d.lets_go = (2, true);
        let k = test(&mut d, &json!({}))["kinds"].clone();
        assert_eq!((&k["wrong"], k["disturbed"].as_array().map(Vec::len)), (&json!([]), Some(2)), "{k}");
        d.lets_go = (1, false);
        let k = test(&mut d, &json!({}))["kinds"].clone();
        assert_eq!((k["wrong"].as_array().map(Vec::len), &k["disturbed"]), (Some(1), &json!([])), "{k}");
        // Three times one after the other is no accident any more.
        d.lets_go = (3, true);
        assert_eq!(test(&mut d, &json!({}))["kinds"]["wrong"].as_array().map(Vec::len), Some(1));
    }

    #[test]
    fn his_part_is_one_thing_the_last_one_and_as_good_as_its_worst() {
        let (mut d, seen) = (SimDesktop::scene(), std::cell::RefCell::new(Vec::new()));
        let (clock, interrupt, mut target) = (d.clock.clone(), Interrupt::default(), SimTarget::default());
        let add = |us: u64| drop(clock.fetch_add(us.max(20), std::sync::atomic::Ordering::SeqCst));
        d.reads.begin(Vec::new(), &[TEST_APP.into()]);
        let words = json!({ "now": "{n} of {of} · {what}", "names": { "stop": "Stops" } });
        let r = Test { desktop: &mut d, target: &mut target, interrupt: &interrupt, app: TEST_APP.into(), touched: &|| 0, again: &|| interrupt.clear(), sleep: &|ms| add(ms * 1000), now: &|| 0, pause: &add, progress: &|p| seen.borrow_mut().push(p), dies: &|| None, words: &words, asks: 1, known: &Value::Null, limits: false,
            done: Vec::new(), seed: 1, only: ["mouse", "basic", "esc", "stop"].map(String::from).to_vec(), pictures: Vec::new() }.run();
        let seen = seen.into_inner();
        let begun: Vec<(&str, u64, u64)> = seen.iter().filter(|p| p["n"].is_u64()).map(|p| (p["test"].as_str().unwrap(), p["n"].as_u64().unwrap(), p["of"].as_u64().unwrap())).collect();
        assert_eq!(begun, [("basic", 1, 2), ("stop", 2, 2), ("stop", 2, 2), ("stop", 2, 2)]);
        // Nobody moved the mouse: that part was not shown, and the whole of it is no ✓.
        assert_eq!((r["list"].as_array().map(Vec::len), &seen.last().unwrap()["ok"]), (Some(4), &json!(false)));
        let end = target.0.last().unwrap()["done"].clone();
        assert_eq!((end.as_array().map(Vec::len), &end[1][0], &end[1][1]), (Some(2), &json!(false), &json!("Stops")), "{end}");
    }

    #[test]
    fn two_screens_one_left_of_the_other_and_larger() {
        let mut d = SimDesktop::scene();
        let bounds = Rect { x: -3840, y: -300, width: 3840, height: 2160 };
        d.monitors.insert(0, Monitor { name: "sim2".into(), number: 2, bounds, work: bounds, scale: 2.0, primary: false });
        let r = test(&mut d, &json!({}));
        assert_eq!((r["done"] == true, r["screens"].as_array().map(Vec::len), &r["across"]["lost"], &r["across"]["whole"]), (true, Some(2), &json!(0), &json!(true)), "{r}");
        assert!(r["screens"].as_array().unwrap().iter().all(|s| s["hits"]["within1"] == 20 && s["lost"] == 0), "{r}");
    }

    #[test]
    fn what_is_wrong_in_a_text_is_said() {
        assert_eq!(wrong("你好\nab", "你好\r\nab"), (0, None));
        assert_eq!(wrong("abcd", "abd"), (2, Some(2)));
        assert_eq!(wrong("ab", "abc"), (1, Some(2)));
    }
}
