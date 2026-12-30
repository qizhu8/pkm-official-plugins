//! The test of mouse and keyboard: what this computer takes without losing anything, measured in a window of our own that writes
//! down what reaches it. That window belongs to another process, so everything goes the way it goes to any program. No model, no
//! picture. The result is a table; its pace is what the engine uses from then on for paths and characters that are given exactly.

use super::engine::{self, Context, Mapping, Pace};
use super::guard::{Interrupt, Stop};
use super::motion::Speed;
use super::screens::Monitor;
use super::{now_ms, Desktop, Point, Rect};
use serde_json::{json, Value};
use std::cell::Cell;

/// Something that reached the window. `flags`: what was held then: 1 left, 2 right, 4 Shift, 8 Ctrl, 16 middle, 32 Alt, 64 Space.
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
    fn say(&mut self, text: &str) -> Result<(), String>;
    /// Another small window comes to the front, as if the user worked there; or goes.
    fn elsewhere(&mut self, desktop: &mut dyn Desktop, on: bool) -> Result<(), String>;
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
    pub sleep: &'a dyn Fn(u64),
    pub pause: &'a dyn Fn(u64),
    pub progress: &'a dyn Fn(&str),
    /// Lets a helper end with a key down and lets go of it as the plugin does: whether it was down, and still is.
    pub dies: &'a dyn Fn() -> Option<(bool, bool)>,
    pub words: &'a Value,
    /// How long the user has to touch the mouse or press Esc twice (ms); 0: he is not asked.
    pub asks: u64,
}

const GAPS: [u64; 9] = [0, 100, 250, 500, 1000, 2000, 4000, 8000, 16000];
pub const QUIET: &str = "quiet 安静";

/// The same numbers each time.
struct Dice(u64);
impl Dice {
    fn next(&mut self, below: i32) -> i32 {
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
    for p in sent {
        if let Some(k) = got[at..].iter().take(64).position(|g| (g.x - p.x).abs() <= 1 && (g.y - p.y).abs() <= 1) {
            at += k;
            n += 1;
        }
    }
    n
}

pub const SAMPLE: &str = "The quick brown fox, 0123456789; 你好，世界！画一条线：横平竖直。Ünïcödé ñ ß — “quotes” 日本語テスト 한국어 αβγ €100 ✓ 🙂 (a+b)*c/{d}[e]<f>|g~h^j%k&l#m@n$o\n";
pub fn long_text(n: usize) -> String {
    SAMPLE.chars().cycle().take(n).collect()
}
/// How many characters are wrong or missing, and the first place where they differ.
pub fn wrong(wanted: &str, is: &str) -> (usize, Option<usize>) {
    let is = is.replace("\r\n", "\n").replace('\r', "\n");
    let (a, b): (Vec<char>, Vec<char>) = (wanted.chars().collect(), is.chars().collect());
    let first = a.iter().zip(&b).position(|(x, y)| x != y).or((a.len() != b.len()).then(|| a.len().min(b.len())));
    (a.iter().zip(&b).filter(|(x, y)| x != y).count() + a.len().abs_diff(b.len()), first)
}

/// Milliseconds from `from` to `at`.
fn after(at: u64, from: u64) -> u64 {
    at.saturating_sub(from)
}

enum End {
    Stopped,
    Broken(String),
}
type Is<T> = Result<T, End>;

/// A path of these points, with `more` of the action.
fn path(points: &[Point], more: Value) -> Value {
    with(json!({ "type": "path", "space": "screen", "path": points.iter().map(|p| [p.x, p.y]).collect::<Vec<_>>() }), more)
}
fn with(mut a: Value, more: Value) -> Value {
    more.as_object().into_iter().flatten().for_each(|(k, v)| a[k] = v.clone());
    a
}
fn click(p: Point, more: Value) -> Value {
    with(json!({ "type": "click", "x": p.x, "y": p.y, "space": "screen" }), more)
}

impl Test<'_> {
    fn acts(&mut self, actions: &[Value], pace: Pace, pause: &dyn Fn(u64)) -> engine::Outcome {
        let monitors = self.desktop.monitors();
        let only = [self.app.clone()];
        let ctx = Context { speed: Speed::Instant, pace, blocked: &[], allowed: &[], only: &only, interrupt: self.interrupt, map: Mapping::default(), screens: &monitors, within: None, point: &|_| 0, on_drag: &|_| {},
            on_act: &|_, _| {}, on_target: &|_| {}, home: None, opening: &|_, _| {}, bring: &|_, _| {}, arrived: &|_| {}, make_way: &|_| {}, held: &|| false, sleep: self.sleep, pause };
        engine::run(self.desktop, actions, &ctx)
    }
    fn act(&mut self, actions: &[Value], pace: Pace) -> engine::Outcome {
        let pause = self.pause;
        self.acts(actions, pace, pause)
    }
    /// Without a stop or a mistake.
    fn does(&mut self, actions: &[Value], pace: Pace) -> Is<()> {
        let o = self.act(actions, pace);
        match o.status {
            "completed" => Ok(()),
            "interrupted" | "paused" => Err(End::Stopped),
            _ => Err(End::Broken(o.reason.unwrap_or_else(|| o.status.into()))),
        }
    }
    fn say(&mut self, key: &str) -> Is<()> {
        let text = self.words[key].as_str().unwrap_or(key).to_string();
        (self.progress)(&text);
        self.target.say(&text).map_err(End::Broken)
    }
    fn place(&mut self, at: Rect) -> Is<Place> {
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
    fn fresh(&mut self) -> Is<()> {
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

    /// The shortest time between two points at which none is lost, twice in a row.
    fn fastest(&mut self, r: Rect, n: usize) -> Is<Value> {
        let (mut tried, mut chosen) = (Vec::new(), None);
        for gap in GAPS {
            let (mut lost, mut rate) = (0, 0.0);
            for _ in 0..2 {
                self.fresh()?;
                let points = wander(r, n);
                let began = std::time::Instant::now();
                self.does(&[path(&points, json!({ "gapUs": gap }))], Pace::default())?;
                rate = n as f64 / began.elapsed().as_secs_f64().max(1e-6);
                let got = self.got()?;
                lost = lost.max(n - arrived(&points, &got));
                if lost > 0 {
                    break;
                }
            }
            tried.push(json!({ "gapUs": gap, "perSecond": rate.round(), "lost": lost, "of": n }));
            if lost == 0 {
                chosen = Some((gap, rate));
                break;
            }
        }
        Ok(json!({ "tried": tried, "gapUs": chosen.map(|c| c.0), "perSecond": chosen.map(|c| c.1.round()) }))
    }

    fn typed(&mut self, field: Rect, n: usize) -> Is<Value> {
        let text = long_text(n);
        let mut tried = Vec::new();
        for gap in [0, 250, 1000, 3000, 8000] {
            self.clear()?;
            self.does(&[click(field.center(), json!({}))], Pace::default())?;
            let began = std::time::Instant::now();
            self.does(&[json!({ "type": "type", "text": text, "exact": true, "gapUs": gap })], Pace::default())?;
            let rate = n as f64 / began.elapsed().as_secs_f64().max(1e-6);
            // The program may still be busy with it.
            let mut is = self.text()?;
            for _ in 0..200 {
                (self.sleep)(100);
                let now = self.text()?;
                let same = now == is;
                is = now;
                if same {
                    break;
                }
            }
            let (bad, first) = wrong(&text, &is);
            tried.push(json!({ "gapUs": gap, "perSecond": rate.round(), "wrong": bad, "of": n, "first": first, "there": first.map(|f| is.chars().skip(f.saturating_sub(3)).take(12).collect::<String>()) }));
            if bad == 0 {
                return Ok(json!({ "tried": tried, "gapUs": gap, "perSecond": rate.round(), "characters": n, "wrong": 0 }));
            }
        }
        Ok(json!({ "characters": n, "wrong": tried.last().map(|t| t["wrong"].clone()), "gapUs": null, "tried": tried }))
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
        let c = place.canvas.center();
        let wheel = |dx: i32, dy: i32| click(c, json!({ "type": "scroll", "dx": dx, "dy": dy }));
        let line = wander(Rect { height: 40, ..place.canvas }, 60);
        let turns: Vec<(&str, Vec<Value>, Right)> = vec![
            ("right click", vec![click(c, json!({ "button": "right" }))], Box::new(|g| n(g, "down:right") == 1 && n(g, "up:right") == 1)),
            ("middle click", vec![click(c, json!({ "button": "middle" }))], Box::new(|g| n(g, "down:middle") == 1)),
            ("double click", vec![click(c, json!({ "type": "double_click" }))], Box::new(|g| n(g, "double:left") == 1 && n(g, "up:left") == 2)),
            ("click with Ctrl", vec![click(c, json!({ "hold": ["CTRL"] }))], held(8)),
            ("click with Shift", vec![click(c, json!({ "hold": ["SHIFT"] }))], held(4)),
            ("click with Alt", vec![click(c, json!({ "hold": ["ALT"] }))], held(32)),
            ("click with Space", vec![click(c, json!({ "hold": ["SPACE"] }))], held(64)),
            ("wheel down", vec![wheel(0, 300)], Box::new(|g| g.iter().filter(|x| x.kind == "wheel").map(|x| x.y).sum::<i32>() == -360)),
            ("wheel up", vec![wheel(0, -100)], Box::new(|g| g.iter().filter(|x| x.kind == "wheel").map(|x| x.y).sum::<i32>() == 120)),
            ("wheel sideways", vec![wheel(200, 0)], Box::new(|g| g.iter().filter(|x| x.kind == "wheel").map(|x| x.x).sum::<i32>() == 240)),
            ("Shift during a drag", vec![path(&line, json!({ "keys": [[20, "SHIFT", true], [40, "SHIFT", false]] }))], Box::new(|g| {
                let m: Vec<bool> = g.iter().filter(|x| x.kind == "move" && x.flags & 1 != 0).map(|x| x.flags & 4 != 0).collect();
                m.first() == Some(&false) && m.iter().any(|s| *s) && m.last() == Some(&false)
            })),
            // As games want it: down once, up once.
            ("a key held", vec![click(c, json!({})), json!({ "type": "hold_key", "key": "K", "ms": 300 })], Box::new(|g| n(g, "key:75") == 1 && n(g, "keyup:75") == 1)),
            ("a key that repeats", vec![click(c, json!({})), json!({ "type": "hold_key", "key": "RIGHT", "times": 12, "gapUs": 15000 })], Box::new(|g| n(g, "key:39") == 12 && n(g, "keyup:39") == 1)),
        ];
        let (of, mut bad, mut arrived, mut taken) = (turns.len(), Vec::new(), json!({}), Vec::new());
        // With an input method for Chinese or Japanese a letter would become a word: the engine turns it off for such a key.
        let composes = self.desktop.composes();
        for (name, actions, right) in turns {
            // Two clicks at one place must not become a double click.
            (self.sleep)(600);
            self.fresh()?;
            self.does(&actions, pace)?;
            let got = self.got()?;
            if !right(&got) {
                bad.push(name.to_string());
                arrived[name] = json!(got.iter().filter(|g| g.kind != "move").take(20).map(|g| format!("{} {}", g.kind, g.flags)).collect::<Vec<_>>());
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
        Ok(json!({ "of": of + 2, "wrong": bad, "taken": taken, "inputMethod": composes, "arrived": arrived }))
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
        if by.is_some() {
            raised.set((self.touched)());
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
        Ok(json!({ "tried": true, "why": format!("{why:?}").to_lowercase(), "noticed": after(noticed, raised.get()), "ms": last.saturating_sub(raised.get()), "at": sent, "doubtful": sent - sure.min(sent), "down": down }))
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

    fn window_on(m: &Monitor) -> Rect {
        let (w, h) = ((m.work.width * 3 / 5).clamp(480, 1600), (m.work.height * 3 / 5).clamp(360, 1000));
        Rect { x: m.work.x + (m.work.width - w) / 2, y: m.work.y + (m.work.height - h) / 2, width: w, height: h }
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
        out["seconds"] = json!((now_ms() - began) as f64 / 1000.0);
        out
    }

    fn all(&mut self, out: &mut Value) -> Is<()> {
        let monitors = self.desktop.monitors();
        let home = monitors.iter().find(|m| m.primary).or(monitors.first()).cloned().ok_or_else(|| End::Broken("no screen is on".into()))?;
        let place = self.place(Self::window_on(&home))?;
        self.say("speed")?;
        let fast = self.fastest(place.canvas, 1000)?;
        out["path"] = fast.clone();
        // A program that needs 3 ms for each movement, as one that draws a lot.
        self.target.busy(self.desktop, 3000).map_err(End::Broken)?;
        out["slow"] = self.fastest(place.canvas, 400)?;
        self.target.busy(self.desktop, 0).map_err(End::Broken)?;
        let mut pace = Pace { point: fast["gapUs"].as_u64().unwrap_or(16_000), ..Pace::default() };
        self.say("long")?;
        let points = wander(place.canvas, 10_000);
        // What went well for a thousand points may lose one in ten thousand: then slower, until none is.
        let mut slower = 0;
        let (took, got) = loop {
            self.fresh()?;
            let t = std::time::Instant::now();
            self.does(&[path(&points, json!({}))], pace)?;
            let (took, got) = (t.elapsed().as_secs_f64(), self.got()?);
            let next = GAPS.iter().find(|g| **g > pace.point).copied();
            match next.filter(|_| slower < 3 && arrived(&points, &got) < points.len()) {
                Some(gap) => (pace.point, slower) = (gap, slower + 1),
                None => break (took, got),
            }
        };
        let count = |kind: &str| got.iter().filter(|g| g.kind == kind).count();
        let whole = count("down:left") == 1 && count("up:left") == 1 && got.iter().position(|g| g.kind == "up:left").is_some_and(|u| !got[u..].iter().any(|g| g.kind == "move" && g.flags & 1 != 0));
        out["long"] = json!({ "points": points.len(), "lost": points.len() - arrived(&points, &got), "whole": whole, "slower": slower, "seconds": (took * 10.0).round() / 10.0 });
        self.say("clicks")?;
        out["kinds"] = self.kinds(place, pace)?;
        self.say("text")?;
        let text = self.typed(place.field, 10_000)?;
        out["text"] = text.clone();
        out["pace"] = json!({ "pointUs": pace.point, "characterUs": text["gapUs"] });
        let mut screens = Vec::new();
        for m in &monitors {
            self.say("screens")?;
            let place = self.place(Self::window_on(m))?;
            let hits = self.hits(place.canvas, 40, pace)?;
            self.fresh()?;
            let points = wander(place.canvas, 1000);
            self.does(&[path(&points, json!({}))], pace)?;
            let lost = points.len() - arrived(&points, &self.got()?);
            screens.push(json!({ "number": m.number, "width": m.bounds.width, "height": m.bounds.height, "x": m.bounds.x, "y": m.bounds.y, "scale": m.scale, "hits": hits, "lost": lost, "of": points.len() }));
        }
        out["screens"] = json!(screens);
        if let Some(other) = monitors.iter().find(|m| m.name != home.name) {
            // Pressed on one screen, released on the other, without letting go between.
            let place = self.place(Self::window_on(&home))?;
            self.fresh()?;
            let (a, b) = (place.canvas.center(), other.work.center());
            let points: Vec<Point> = (0..=400).map(|i| Point { x: a.x + (b.x - a.x) * i / 400, y: a.y + (b.y - a.y) * i / 400 }).filter(|p| monitors.iter().any(|m| m.bounds.contains(*p))).collect();
            self.does(&[path(&points, json!({ "leaves": true }))], pace)?;
            let got = self.got()?;
            out["across"] = json!({ "of": points.len(), "lost": points.len() - arrived(&points, &got), "whole": got.iter().filter(|g| g.kind == "up:left").count() == 1 });
        }
        let place = self.place(Self::window_on(&home))?;
        self.say("quiet")?;
        out["quiet"] = self.quiet(place)?;
        let place = self.place(Self::window_on(&home))?;
        self.say("stop")?;
        out["stop"] = json!({ "itself": self.stops(place, pace, None)? });
        if self.asks > 0 {
            for by in ["mouse", "esc"] {
                self.say(by)?;
                (self.sleep)(1500);
                (self.again)();
                out["stop"][by] = self.stops(place, pace, Some(by))?;
                (self.sleep)(1200);
                (self.again)();
            }
        }
        if let Some((before, after)) = (self.dies)() {
            out["dies"] = json!({ "wasDown": before, "isDown": after });
        }
        Ok(())
    }
}

/// The window of the test on the scripted fake desktop.
pub struct SimTarget;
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
    fn say(&mut self, _text: &str) -> Result<(), String> {
        Ok(())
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
        let clock = desktop.clock.clone();
        let interrupt = Interrupt::default();
        let add = |us: u64| drop(clock.fetch_add(us.max(20), std::sync::atomic::Ordering::SeqCst));
        desktop.reads.begin(Vec::new(), &[TEST_APP.into()]);
        Test { desktop, target: &mut SimTarget, interrupt: &interrupt, app: TEST_APP.into(), touched: &|| 0, again: &|| interrupt.clear(), sleep: &|ms| add(ms * 1000), pause: &add, progress: &|_| {}, dies: &|| None, words, asks: 0 }.run()
    }

    #[test]
    fn the_pace_is_the_fastest_at_which_nothing_is_lost_and_all_of_it_arrives() {
        let mut d = SimDesktop::scene();
        d.loses = 700;
        let r = test(&mut d, &json!({}));
        assert_eq!(r["done"], true, "{r}");
        assert_eq!((&r["pace"]["pointUs"], &r["path"]["tried"][0]["lost"]), (&json!(1000), &json!(998)), "{r}");
        assert_eq!(r["slow"]["gapUs"], 4000, "a slow program needs its own pace");
        assert_eq!((&r["long"]["lost"], &r["long"]["whole"]), (&json!(0), &json!(true)));
        assert_eq!((&r["kinds"]["wrong"], &r["text"]["wrong"], &r["down"]), (&json!([]), &json!(0), &json!([])), "{r}");
        assert_eq!((&r["screens"][0]["hits"]["within1"], &r["screens"][0]["lost"]), (&json!(40), &json!(0)));
        let stop = &r["stop"]["itself"];
        assert_eq!((&stop["tried"], &stop["down"], &stop["at"]), (&json!(true), &json!([]), &json!(298)), "{r}");
        assert_eq!(r["quiet"].as_array().unwrap().iter().filter(|q| q["works"] == true).count(), 0, "the fake desktop has none");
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
    fn two_screens_one_left_of_the_other_and_larger() {
        let mut d = SimDesktop::scene();
        let bounds = Rect { x: -3840, y: -300, width: 3840, height: 2160 };
        d.monitors.insert(0, Monitor { name: "sim2".into(), number: 2, bounds, work: bounds, scale: 2.0, primary: false });
        let r = test(&mut d, &json!({}));
        assert_eq!((r["done"] == true, r["screens"].as_array().map(Vec::len), &r["across"]["lost"], &r["across"]["whole"]), (true, Some(2), &json!(0), &json!(true)), "{r}");
        assert!(r["screens"].as_array().unwrap().iter().all(|s| s["hits"]["within1"] == 40 && s["lost"] == 0), "{r}");
    }

    #[test]
    fn what_is_wrong_in_a_text_is_said() {
        assert_eq!(wrong("你好\nab", "你好\r\nab"), (0, None));
        assert_eq!(wrong("abcd", "abd"), (2, Some(2)));
        assert_eq!(wrong("ab", "abc"), (1, Some(2)));
        assert_eq!(long_text(10_000).chars().count(), 10_000);
    }
}
