//! Many steps from data, in one window: paths, clicks, text, keys, fields and buttons by name, waiting, checks. The caller's program
//! wrote them; nobody decides anything in between.
//!
//! PKM knows what it did itself. Each step goes from sent to confirmed at the next checkpoint (every part, and within a long part
//! every one and a half seconds), by comparing the window with a picture of it from before, on this computer. What did not arrive is
//! done again, slower. So when the user takes over, only what was sent since the last checkpoint is doubtful. Before it goes on, PKM
//! looks: has the window moved, was it scrolled, what did he change? What he changed is his: nothing there is undone or painted over.
//! Then each doubtful step is kept, done again or, when nobody can tell, given back to the caller. A step that may happen only once
//! is never repeated on doubt.
//!
//! A path is a line only when its `colour` is given (`"any"`: one that is not known). Every other drag moves something, and is judged
//! like a click: by what should be `seen` after it.

use super::engine::{self, Context};
use super::frame::Bgra;
use super::guard::Stop;
use super::{now_ms, Desktop, Point, Rect};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};

/// A checkpoint at least so often.
const EVERY_MS: u64 = 1500;
/// A click or key that shows nothing itself is doubtful when it was sent so shortly before his hand came (ms); the test of mouse and
/// keyboard measures how late this computer is.
const MARGIN_MS: u64 = 150;
/// The side of a square in which something of his changed.
const TILE: i32 = 8;
const ROUNDS: usize = 3;
/// What is typed in.
const FIELDS: [&str; 3] = ["edit", "document", "combo box"];
/// So far from the last point of a line his first movement may have drawn on.
const TORN: i32 = 30;

type Rgb = [u8; 3];
fn far(a: Rgb, b: Rgb) -> i32 {
    (0..3).map(|i| (a[i] as i32 - b[i] as i32).abs()).sum()
}
/// `c` is a mixture of `a` and `b`, as the soft edge of a line is.
fn between(a: Rgb, b: Rgb, c: Rgb) -> bool {
    let v = |i: usize| (b[i] as f64 - a[i] as f64, c[i] as f64 - a[i] as f64);
    let (dot, all) = (0..3).map(v).fold((0.0, 0.0), |(d, l), (x, y)| (d + x * y, l + x * x));
    let t = if all > 0.0 { (dot / all).clamp(0.0, 1.0) } else { 0.0 };
    (0..3).map(v).map(|(x, y)| (y - t * x).abs()).sum::<f64>() <= 70.0
}
/// "#rrggbb"
fn colour(v: &Value) -> Option<Rgb> {
    let s = v.as_str()?.strip_prefix('#')?;
    let n = u32::from_str_radix(s, 16).ok().filter(|_| s.len() == 6)?;
    Some([(n >> 16) as u8, (n >> 8) as u8, n as u8])
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum State {
    Open,
    Sent { at: u64, whole: bool },
    /// Seen, or there is no way to see it and nothing speaks against it.
    Done,
}

#[derive(Debug, Clone)]
struct Step {
    what: Value,
    state: State,
    tries: usize,
    field: Option<Field>,
    /// Of a text that arrived only in part: what is still to be typed; `true`: all of the field once more, since a key of his is in it.
    rest: Option<(String, bool)>,
}

/// The field a step types in.
#[derive(Debug, Clone)]
struct Field {
    was: String,
    wanted: String,
    name: String,
    /// In the window.
    at: Point,
    /// It holds plain text, and not much: all of it can be typed again.
    plain: bool,
}

/// Before a click or a key that may send, pay or delete: whether it may be done is not decided here.
#[derive(Debug, Clone, PartialEq)]
pub struct Asks {
    /// `point`: a click, or `keys`.
    pub kind: &'static str,
    pub action: Value,
    pub label: String,
    pub role: String,
    pub key: String,
    pub window: super::WindowInfo,
    /// It prepares a part: that is done again whenever PKM comes back to it.
    pub setup: bool,
}

/// What does something when it is clicked.
const PRESSED: [&str; 15] = ["button", "split button", "hyperlink", "menu item", "list item", "tree item", "tab item", "check box", "radio button", "data item", "header item", "table", "spinner", "app bar", "element"];

#[derive(Debug, Clone)]
struct Part {
    id: String,
    /// Brings the program into the state this part needs (tool, colour, page); done again whenever PKM comes back to it.
    setup: Vec<Value>,
    steps: Vec<Step>,
    seen: Vec<Value>,
    ready: bool,
    done: bool,
}

#[derive(Debug, PartialEq)]
enum Judged {
    There,
    Missing,
    Partly,
    Unknown,
}

/// Why it does not go on by itself.
#[derive(Debug, Clone, PartialEq)]
pub struct Halted {
    pub code: &'static str,
    pub why: String,
    pub part: String,
    pub step: Option<usize>,
}

/// A file that a program wrote and nobody read holds only lines and single points inside of `within`: no key, no text, no name.
pub fn only_within(plan: &Value, within: Rect) -> Result<(), String> {
    let parts = plan["parts"].as_array().cloned().unwrap_or_else(|| vec![plan.clone()]);
    for p in &parts {
        if !p["setup"].is_null() || !p["seen"].is_null() {
            return Err("with `within` the file holds lines and points only; what each part needs before it goes into `setup` of the call".into());
        }
        for (k, s) in list(&p["steps"]).iter().enumerate() {
            let plain = s.as_object().is_some_and(|o| o.keys().all(|k| ["path", "click", "move", "colour", "width", "button", "gapUs", "wait", "again"].contains(&k.as_str())));
            let all = points(s);
            if !plain || s["click"].is_string() || all.is_empty() && s["wait"].is_null() || all.iter().any(|q| !within.contains(*q)) {
                return Err(format!("step {} of part {} is no line or point inside of `within`", k + 1, p["id"].as_str().unwrap_or("1")));
            }
        }
    }
    Ok(())
}

/// What each part needs before it, from the call: `{part: [steps]}`, `*` for every part without its own.
pub fn set_ups(plan: &mut Value, setups: &serde_json::Map<String, Value>) -> Result<(), String> {
    if !plan["parts"].is_array() {
        let steps = plan["steps"].take();
        let undo = plan["undo"].take();
        *plan = json!({ "undo": undo, "parts": [{ "id": "1", "steps": steps }] });
    }
    let mut left: std::collections::HashSet<&String> = setups.keys().filter(|k| *k != "*").collect();
    for p in plan["parts"].as_array_mut().into_iter().flatten() {
        let id = p["id"].as_str().unwrap_or("").to_string();
        left.retain(|k| **k != id);
        if let Some(steps) = setups.get(&id).or_else(|| setups.get("*")).filter(|_| p["setup"].is_null()) {
            p["setup"] = steps.clone();
        }
    }
    left.iter().next().map_or(Ok(()), |k| Err(format!("there is no part {k} for its setup")))
}

pub struct Stretch {
    window: isize,
    parts: Vec<Part>,
    /// The keys that take back the last step in this program, when the caller knows them.
    undo: Vec<String>,
    /// Where the steps are, in the window.
    area: Rect,
    size: (i32, i32),
    /// The window at the last checkpoint.
    before: Option<Bgra>,
    checked: u64,
    /// What was in the fields when it began, by their names.
    fields: std::collections::HashMap<String, String>,
    /// Squares of the window in which the user changed something.
    his: std::collections::HashSet<(i32, i32)>,
    slower: u64,
    pace: u64,
    stopped: bool,
    /// What the keyboard was in after the last step: where in the window, and its name.
    focus: Option<(Point, String)>,
    cleared: std::collections::HashSet<String>,
    passed: Option<String>,
    /// The last piece of a line that was interrupted, in the window: his first movement came somewhere on it.
    torn: Option<Vec<Point>>,
    pub notes: Vec<Value>,
    pub counts: Counts,
    began: u64,
}

#[derive(Debug, Default, Clone, Copy, PartialEq)]
pub struct Counts {
    pub done: usize,
    pub again: usize,
    pub kept: usize,
    pub unproven: usize,
}

pub enum End {
    Done,
    /// The user has the computer, or it was paused or stopped. It goes on where it was with the next `go`.
    Waits(Stop),
    Halted(Halted),
    Asks(Asks),
}
type Is<T> = Result<T, End>;

fn list(v: &Value) -> Vec<Value> {
    v.as_array().cloned().unwrap_or_default()
}
fn pair(v: &Value) -> Option<Point> {
    let n = |i: usize| v[i].as_f64().filter(|n| n.is_finite() && n.abs() < 1e6).map(|n| n.round() as i32);
    Some(Point { x: n(0)?, y: n(1)? })
}
fn points(step: &Value) -> Vec<Point> {
    let of = |k: &str| step[k].as_array().map(|_| &step[k]);
    match (of("path"), of("click"), of("move"), of("at")) {
        (Some(p), ..) => p.as_array().into_iter().flatten().filter_map(pair).collect(),
        (_, Some(p), ..) | (_, _, Some(p), _) | (.., Some(p)) => pair(p).into_iter().collect(),
        _ => Vec::new(),
    }
}
fn is_path(step: &Value) -> bool {
    step["path"].is_array()
}
/// It leaves a line.
fn is_line(step: &Value) -> bool {
    is_path(step) && step["colour"].is_string()
}
fn is_text(step: &Value) -> bool {
    step["set"].is_string() || step["type"].is_string()
}
fn wide(step: &Value) -> i32 {
    step["width"].as_i64().unwrap_or(4).clamp(1, 400) as i32 / 2
}

impl Stretch {
    /// `parts: [{id, setup, steps, seen}]`, or `steps` alone. Coordinates are pixels of the window as `capture` gives it.
    pub fn read(window: isize, size: (i32, i32), v: &Value) -> Result<Stretch, String> {
        let raw = if v["parts"].is_array() { list(&v["parts"]) } else { vec![json!({ "id": "1", "steps": v["steps"] })] };
        let mut parts = Vec::new();
        let (mut l, mut t, mut r, mut b) = (i32::MAX, i32::MAX, i32::MIN, i32::MIN);
        for (n, p) in raw.iter().enumerate() {
            let id = p["id"].as_str().map(str::to_string).unwrap_or_else(|| (n + 1).to_string());
            for (k, s) in list(&p["setup"]).iter().chain(&list(&p["steps"])).enumerate() {
                check(s).map_err(|e| format!("part {id}, step {}: {e}", k + 1))?;
                for q in points(s) {
                    if q.x < 0 || q.y < 0 || q.x >= size.0 || q.y >= size.1 {
                        return Err(format!("part {id}, step {}: [{}, {}] is outside of the window, which is {} × {}", k + 1, q.x, q.y, size.0, size.1));
                    }
                }
            }
            for q in list(&p["steps"]).iter().filter(|s| is_line(s)).flat_map(points) {
                (l, t, r, b) = (l.min(q.x), t.min(q.y), r.max(q.x), b.max(q.y));
            }
            let steps: Vec<Step> = list(&p["steps"]).into_iter().map(|what| Step { what, state: State::Open, tries: 0, field: None, rest: None }).collect();
            if steps.is_empty() {
                return Err(format!("part {id} has no steps"));
            }
            parts.push(Part { id, setup: list(&p["setup"]), steps, seen: list(&p["seen"]), ready: false, done: false });
        }
        // These are sent without a question: nothing but what they are for.
        let keys = |v: &Value| list(v).iter().filter_map(Value::as_str).map(str::to_uppercase).collect::<Vec<_>>();
        let undo = keys(&v["undo"]);
        if !undo.is_empty() && !(undo.len() <= 3 && undo[0] == "CTRL" && ["Z", "Y"].contains(&undo[undo.len() - 1].as_str()) || undo == ["ALT", "BACKSPACE"]) {
            return Err("undo is the shortcut that takes back one step, such as [\"CTRL\", \"Z\"]".into());
        }
        if parts.is_empty() {
            return Err("there is nothing to do: give parts or steps".into());
        }
        let area = if l > r { Rect { x: 0, y: 0, width: size.0, height: size.1 } } else { Rect { x: l, y: t, width: r - l + 1, height: b - t + 1 } };
        Ok(Stretch { window, parts, undo: list(&v["undo"]).iter().filter_map(|k| k.as_str().map(str::to_string)).collect(), area, size, before: None, checked: 0, fields: Default::default(), his: Default::default(), slower: 1, pace: engine::Pace::default().point, stopped: false, focus: None, cleared: Default::default(), passed: None, torn: None,
            notes: Vec::new(), counts: Counts::default(), began: now_ms() })
    }

    pub fn only(&mut self, ids: &[String]) -> Result<(), String> {
        if let Some(no) = ids.iter().find(|id| !self.parts.iter().any(|p| p.id == **id)) {
            return Err(format!("there is no part {no}"));
        }
        self.parts.retain(|p| ids.is_empty() || ids.contains(&p.id));
        Ok(())
    }

    /// Parts that were done before, as far as there are such.
    pub fn skip(&mut self, ids: &[String]) {
        for p in self.parts.iter_mut().filter(|p| ids.contains(&p.id)) {
            p.done = true;
            p.steps.iter_mut().for_each(|s| s.state = State::Done);
        }
    }

    fn lines(&self) -> bool {
        self.parts.iter().flat_map(|p| &p.steps).any(|s| is_line(&s.what))
    }
    /// The answer to `Asks`: it is nothing to ask about, or (`once`) the user said yes to this one. Then it is never done twice.
    pub fn clear(&mut self, key: &str, once: bool) {
        if !once {
            self.cleared.insert(key.into());
            return;
        }
        self.passed = Some(key.into());
        if self.parts.iter().find(|p| !p.done).is_some_and(|p| !p.ready) {
            return;
        }
        if let Some(s) = self.parts.iter_mut().find(|p| !p.done).and_then(|p| p.steps.iter_mut().find(|s| s.state == State::Open)) {
            s.what["once"] = json!(true);
        }
    }
    /// The user or the caller looked and says what became of the step it stopped at.
    pub fn decide(&mut self, done: bool) {
        if let Some(s) = self.parts.iter_mut().flat_map(|p| &mut p.steps).find(|s| matches!(s.state, State::Sent { .. })) {
            (s.state, s.tries) = (if done { State::Done } else { State::Open }, 0);
        }
    }
    /// He used the computer meanwhile.
    pub fn look_first(&mut self) {
        self.stopped = true;
    }

    pub fn steps(&self) -> usize {
        self.parts.iter().map(|p| p.steps.len()).sum()
    }
    /// How far it is: steps that are done for good.
    pub fn done(&self) -> usize {
        self.parts.iter().flat_map(|p| &p.steps).filter(|s| s.state == State::Done).count()
    }
    fn doubtful(&self) -> usize {
        self.parts.iter().flat_map(|p| &p.steps).filter(|s| matches!(s.state, State::Sent { .. })).count()
    }
    pub fn view(&self) -> Value {
        json!({ "done": self.done(), "of": self.steps(), "doubtful": self.doubtful(), "parts": self.parts.iter().filter(|p| p.done).map(|p| p.id.as_str()).collect::<Vec<_>>(),
            "again": self.counts.again, "kept": self.counts.kept, "unproven": self.counts.unproven, "once": self.parts.iter().find(|p| !p.done).is_some_and(|p| p.steps.iter().any(|s| s.state != State::Open && s.what["once"] == true)), "part": self.parts.iter().find(|p| !p.done).map(|p| &p.id), "user": self.notes, "seconds": ((now_ms() - self.began) as f64 / 100.0).round() / 10.0 })
    }

    // ---- the window ----------------------------------------------------------------------------------------------------

    fn place(&self, d: &dyn Desktop) -> Is<Rect> {
        d.placed(self.window).filter(|p| !p.minimized).map(|p| p.rect).ok_or_else(|| self.halt("window-gone", "the window is closed or minimized", None))
    }
    fn halt(&self, code: &'static str, why: impl Into<String>, step: Option<usize>) -> End {
        End::Halted(Halted { code, why: why.into(), part: self.parts.iter().find(|p| !p.done).map(|p| p.id.clone()).unwrap_or_default(), step })
    }
    fn look(&self, d: &mut dyn Desktop, ctx: &Context) -> Is<Bgra> {
        let r = self.place(d)?;
        (ctx.sleep)(30);
        d.capture(r).map_err(|e| self.halt("cannot-see", e, None))
    }
    fn front(&self, d: &mut dyn Desktop, ctx: &Context) -> Is<()> {
        self.place(d)?;
        for _ in 0..6 {
            if d.front().is_some_and(|f| f.id == self.window) {
                return Ok(());
            }
            let _ = d.raise(self.window);
            (ctx.sleep)(80);
        }
        // A dialog of the same program is in front of it.
        Err(self.halt("covered", format!("“{}” is in front of the window", d.foreground().title), None))
    }

    // ---- one step ------------------------------------------------------------------------------------------------------

    fn named(&self, d: &dyn Desktop, name: &str, role: Option<&str>) -> Option<super::Element> {
        let nodes = d.ui_tree(900, 25)?;
        let fits = |e: &&super::Element| e.rect.width > 0 && role.is_none_or(|r| e.role.eq_ignore_ascii_case(r));
        let want = name.trim().to_lowercase();
        let all: Vec<super::Element> = nodes.into_iter().map(|n| n.element).collect();
        let exact: Vec<&super::Element> = all.iter().filter(fits).filter(|e| e.name.trim().to_lowercase() == want).collect();
        let found = if exact.is_empty() { all.iter().filter(fits).filter(|e| e.name.to_lowercase().contains(&want)).collect() } else { exact };
        // Of several the innermost; two different ones are no answer.
        let first = found.last()?;
        found.iter().all(|e| e.rect.intersect(first.rect).is_some()).then(|| (*first).clone())
    }

    /// What the engine has to do for it. `Err`: what is missing.
    fn actions(&self, d: &dyn Desktop, step: &Value, home: Rect) -> Result<Vec<Value>, String> {
        let there = |p: Point| (p.x + home.x, p.y + home.y);
        let kind = |k: &str| step.get(k).filter(|v| !v.is_null());
        let with = |mut a: Value| {
            for k in ["button", "hold", "keys", "gapUs", "cancel"] {
                if let Some(v) = kind(k).filter(|_| k != "keys" || is_path(step)) {
                    a[k] = v.clone();
                }
            }
            if self.slower > 1 && is_line(step) {
                a["gapUs"] = json!(step["gapUs"].as_u64().unwrap_or(self.pace) * self.slower);
            }
            a
        };
        let element = |name: &Value| {
            let name = name.as_str().unwrap_or("");
            self.named(d, name, step["role"].as_str()).ok_or_else(|| format!("“{name}” is not there, or there are several"))
        };
        let click = |p: Point| json!({ "type": match step["count"].as_u64() { Some(2) => "double_click", Some(3) => "triple_click", _ => "click" }, "x": p.x, "y": p.y, "space": "screen" });
        Ok(if is_path(step) {
            let all = points(step);
            (if is_line(step) { clip(&all, &self.his, wide(step) + 3) } else { vec![all] }).into_iter().map(|run| {
                let path: Vec<Value> = run.iter().map(|p| { let (x, y) = there(*p); json!([x, y]) }).collect();
                with(json!({ "type": "path", "space": "screen", "path": path }))
            }).collect()
        } else if let Some(c) = kind("click") {
            let p = if c.is_array() { let (x, y) = pair(c).map(there).ok_or("click needs [x, y] or a name")?; Point { x, y } } else { element(c)?.rect.center() };
            vec![with(click(p))]
        } else if let Some(p) = kind("move").and_then(pair) {
            let (x, y) = there(p);
            vec![json!({ "type": "path", "space": "screen", "button": "none", "path": [[x, y]] })]
        } else if let Some(w) = kind("wheel").and_then(pair) {
            let (x, y) = kind("at").and_then(pair).map(there).unwrap_or((home.x + self.area.x + self.area.width / 2, home.y + self.area.y + self.area.height / 2));
            vec![with(json!({ "type": "scroll", "x": x, "y": y, "space": "screen", "dx": w.x, "dy": w.y }))]
        } else if let Some(t) = kind("type") {
            vec![json!({ "type": "type", "text": t, "exact": true })]
        } else if let Some(k) = kind("keys") {
            vec![json!({ "type": "keypress", "keys": k })]
        } else if let Some(k) = kind("key") {
            vec![json!({ "type": "hold_key", "key": k, "ms": step["ms"].as_u64().unwrap_or(300).min(60_000), "repeat": step["repeat"] == true })]
        } else if let Some(name) = kind("set") {
            // All of the field, whatever is in it; so it may be done again.
            let p = element(name)?.rect.center();
            vec![json!({ "type": "click", "x": p.x, "y": p.y, "space": "screen" }), json!({ "type": "keypress", "keys": ["CTRL", "A"] }), json!({ "type": "type", "text": step["to"], "exact": true })]
        } else if let Some(ms) = kind("wait").and_then(Value::as_u64) {
            vec![json!({ "type": "wait", "ms": ms.min(10_000) })]
        } else {
            Vec::new()
        })
    }

    /// Runs one step. `Err(Waits)`: it was interrupted, and `at` says how much of it was sent (`None`: nothing).
    fn act(&mut self, d: &mut dyn Desktop, ctx: &Context, step: &Value, rest: Option<(String, bool, Point)>) -> Result<(), (End, Option<usize>)> {
        if let Some(until) = step.get("until") {
            return self.wait_for(d, ctx, until, step["seconds"].as_f64().unwrap_or(10.0)).map_err(|e| (e, None));
        }
        let home = self.place(d).map_err(|e| (e, None))?;
        let actions = match rest {
            // The keyboard is somewhere else by now.
            Some((text, all, at)) => vec![json!({ "type": "click", "x": at.x + home.x, "y": at.y + home.y, "space": "screen" }), json!({ "type": "keypress", "keys": ["CTRL", if all { "A" } else { "END" }] }), json!({ "type": "type", "text": text, "exact": true })],
            None => self.actions(d, step, home).map_err(|e| (self.halt("different", e, None), None))?,
        };
        if let Some(asks) = self.asks(d, step, &actions) {
            // A yes to sending something is for this one time.
            if self.passed.take().as_ref() != Some(&asks.key) {
                return Err((End::Asks(asks), None));
            }
        }
        if actions.is_empty() {
            return Ok(());
        }
        let o = engine::run(d, &actions, ctx);
        if o.status == "completed" {
            return Ok(());
        }
        let failed = o.results.iter().find(|r| r["status"] == "failed");
        let whole = o.results.iter().filter(|r| r["status"] == "done").count();
        let sent = failed.is_some_and(|r| r["sent"] == true && r["cancelled"] != true) || whole > 0;
        let i = failed.and_then(|r| r["index"].as_u64()).unwrap_or(0) as usize;
        let at = failed.and_then(|r| r["at"].as_u64()).unwrap_or(0) as usize;
        self.torn = actions[i]["path"].as_array().map(|p| p.iter().skip(at.saturating_sub(1)).take(2).filter_map(pair).map(|p| Point { x: p.x - home.x, y: p.y - home.y }).collect::<Vec<_>>()).filter(|p| !p.is_empty());
        let end = match o.status {
            "interrupted" => End::Waits(Stop::Takeover),
            "paused" => End::Waits(if o.reason.as_deref() == Some("stopped") { Stop::Stop } else { Stop::Pause }),
            "handoff" => self.halt("needs-user", o.reason.unwrap_or_default(), None),
            _ => self.halt("different", o.reason.unwrap_or_default(), None),
        };
        Err((end, sent.then_some(at)))
    }

    /// What is about to be pressed, asked for right before it: whether that sends, pays or deletes, and whether it can be known at all, is
    /// decided by who gets this. Once for each thing. Lines and drags press nothing, unless they begin and end on the same button.
    fn asks(&self, d: &dyn Desktop, step: &Value, actions: &[Value]) -> Option<Asks> {
        let act = actions.iter().find(|a| matches!(a["type"].as_str(), Some("click" | "double_click" | "triple_click" | "path" | "keypress" | "hold_key" | "type")))?;
        let at = |v: &Value| Some(Point { x: v[0].as_i64()? as i32, y: v[1].as_i64()? as i32 });
        let mut act = act.clone();
        let (first, last) = match act["path"].as_array() {
            Some(p) => (at(p.first()?)?, at(p.last()?)?),
            None => { let p = Point { x: act["x"].as_i64().unwrap_or(0) as i32, y: act["y"].as_i64().unwrap_or(0) as i32 }; (p, p) }
        };
        let made = |kind: &'static str, action: Value, e: Option<super::Element>, name: Option<&str>, w: super::WindowInfo| {
            let label = e.as_ref().map(|e| e.name.trim().to_string()).filter(|n| !n.is_empty()).or(name.map(str::to_string)).unwrap_or_default();
            let (role, place) = e.map(|e| (e.role, format!("{:?}", e.rect))).unwrap_or_default();
            // The same thing is the same by its name; one without a name by its place.
            let key = format!("{kind}|{}|{}|{role}|{}|{}", action["keys"], w.app, w.title, if label.is_empty() { place } else { label.clone() });
            Some(Asks { kind, action, label, role, key, window: w, setup: false }).filter(|a| !self.cleared.contains(&a.key))
        };
        let near = (first.x - last.x).abs().max((first.y - last.y).abs());
        match act["type"].as_str()? {
            "path" if act["button"] == "none" || near >= 400 => None,
            "path" if near > 8 => {
                let e = d.element_at(first).filter(|e| PRESSED.contains(&e.role.as_str()) && e.rect.contains(last))?;
                made("point", json!({ "type": "click", "x": first.x, "y": first.y }), Some(e), None, d.window_at(first))
            }
            "path" => made("point", json!({ "type": "click", "x": first.x, "y": first.y }), d.element_at(first), None, d.window_at(first)),
            // Into a field to be filled: what is typed there comes next.
            _ if step["set"].is_string() && !act["x"].is_null() => {
                if !step["to"].as_str().unwrap_or("").contains(['\n', '\r']) {
                    return None;
                }
                made("keys", json!({ "type": "keypress", "keys": ["ENTER"] }), d.element_at(first), None, d.foreground())
            }
            "click" | "double_click" | "triple_click" => made("point", act, d.element_at(first), step["click"].as_str(), d.window_at(first)),
            "type" => {
                if !act["text"].as_str().unwrap_or("").contains(['\n', '\r']) {
                    return None;
                }
                made("keys", json!({ "type": "keypress", "keys": ["ENTER"] }), d.focused(), None, d.foreground())
            }
            _ => {
                let names: Vec<String> = if act["key"].is_string() { vec![act["key"].as_str().unwrap_or("").to_uppercase()] } else { list(&act["keys"]).iter().filter_map(Value::as_str).map(str::to_uppercase).collect() };
                const GOES: [&str; 16] = ["UP", "DOWN", "LEFT", "RIGHT", "HOME", "END", "PAGEUP", "PAGEDOWN", "PGUP", "PGDN", "TAB", "ESC", "ESCAPE", "SHIFT", "CTRL", "BACKSPACE"];
                if names.iter().all(|k| GOES.contains(&k.as_str())) {
                    return None;
                }
                act = json!({ "type": "keypress", "keys": names });
                made("keys", act, d.focused(), None, d.foreground())
            }
        }
    }

    /// `{text}` / `{name, value?}` is there, `{gone}`, `{window}`: words of the title in front, `{pixel, colour}`. Null: it holds.
    fn missing(&self, d: &mut dyn Desktop, want: &Value) -> Option<String> {
        let is = |k: &str| want[k].as_str().map(str::to_lowercase);
        if let (Some(p), Some(c)) = (pair(&want["pixel"]), colour(&want["colour"])) {
            let r = d.placed(self.window)?.rect;
            let now = d.capture(Rect { x: r.x + p.x, y: r.y + p.y, width: 1, height: 1 }).ok().map(|b| [b.data[2], b.data[1], b.data[0]]);
            return (now.is_none_or(|n| far(n, c) > want["near"].as_i64().unwrap_or(60) as i32)).then(|| format!("the pixel {}, {} is {now:?}", p.x, p.y));
        }
        if let Some(t) = is("window") {
            let title = d.foreground().title;
            return (!title.to_lowercase().contains(&t)).then(|| format!("the window in front is “{title}”"));
        }
        let all: Vec<super::Element> = d.ui_tree(900, 25).unwrap_or_default().into_iter().map(|n| n.element).collect();
        let has = |t: &str| all.iter().any(|e| e.name.to_lowercase().contains(t) || e.value.as_ref().is_some_and(|v| v.to_lowercase().contains(t)));
        if let Some(t) = is("gone") {
            return has(&t).then(|| format!("“{t}” is still there"));
        }
        if let Some(name) = want["name"].as_str() {
            let e = self.named(d, name, want["role"].as_str());
            return match (e, want["value"].as_str()) {
                (None, _) => Some(format!("“{name}” is not there")),
                (Some(e), Some(v)) if e.value.as_deref() != Some(v) => Some(format!("“{name}” is “{}”", e.value.unwrap_or_default())),
                _ => None,
            };
        }
        is("text").filter(|t| !has(t)).map(|t| format!("“{t}” is not there"))
    }

    fn wait_for(&self, d: &mut dyn Desktop, ctx: &Context, want: &Value, seconds: f64) -> Is<()> {
        let mut left = (seconds.clamp(0.0, 600.0) * 1000.0) as i64;
        loop {
            if ctx.interrupt.get() != Stop::None {
                return Err(End::Waits(ctx.interrupt.get()));
            }
            match self.missing(d, want) {
                None => return Ok(()),
                Some(why) if left <= 0 => return Err(self.halt("not-proven", why, None)),
                _ => {}
            }
            (ctx.sleep)(100);
            left -= 100;
        }
    }

    // ---- what became of it ---------------------------------------------------------------------------------------------

    /// Places on a path where it can be seen whether it was drawn: not where a later step of the same part goes, nor where he changed something.
    fn samples(&self, part: &Part, k: usize) -> Vec<Point> {
        let later: Vec<(Vec<Point>, i32)> = part.steps[k + 1..].iter().filter(|s| s.state != State::Open && is_line(&s.what)).map(|s| (points(&s.what), wide(&s.what) + 3)).collect();
        along(&points(&part.steps[k].what), 24).into_iter().filter(|p| !near_his(&self.his, *p, wide(&part.steps[k].what) + 5) && !later.iter().any(|(q, w)| near(q, *p, *w))).collect()
    }

    fn judge(&self, d: &mut dyn Desktop, part: &Part, k: usize, now: &Bgra) -> Judged {
        let s = &part.steps[k];
        if let Some(want) = is_line(&s.what).then(|| colour(&s.what["colour"])) {
            let all: Vec<(Point, Rgb, Option<Rgb>)> = self.samples(part, k).into_iter().filter_map(|p| Some((p, pixel(now, p)?, self.before.as_ref().and_then(|b| pixel(b, p))))).collect();
            let near_by = |p: Point, c: Rgb| (-1..=1).any(|x| (-1..=1).any(|y| pixel(now, Point { x: p.x + x, y: p.y + y }).is_some_and(|v| far(v, c) <= 60)));
            let changed = |(_, n, was): &&(Point, Rgb, Option<Rgb>)| was.is_some_and(|w| far(w, *n) > 24);
            // Its own colour, when nobody said it: that of the places that changed. Where that was before, nothing can be seen.
            let own = all.iter().filter(changed).map(|a| a.1).nth(all.iter().filter(changed).count() / 2);
            let (yes, all) = match want {
                Some(c) => (all.iter().filter(|a| near_by(a.0, c)).count(), all.len()),
                None => (all.iter().filter(changed).count(), all.iter().filter(|a| changed(a) || !own.is_some_and(|o| a.2.is_some_and(|w| far(w, o) <= 60))).count()),
            };
            return match (yes, all) {
                (_, 0) => Judged::Unknown,
                // One that was interrupted lacks its end.
                _ if yes == all || yes * 100 >= all * 85 && !matches!(s.state, State::Sent { whole: false, .. }) => Judged::There,
                _ if yes * 100 <= all * 8 => Judged::Missing,
                _ => Judged::Partly,
            };
        }
        if let Some(f) = &s.field {
            return match self.value(d, &s.what, f) {
                Some(v) if v == f.wanted => Judged::There,
                Some(v) if v == f.was => Judged::Missing,
                // Typed in the middle of what was there.
                Some(v) if s.what["type"].as_str().is_some_and(|t| v.contains(t) && !f.was.contains(t)) => Judged::There,
                Some(_) => Judged::Partly,
                None => Judged::Unknown,
            };
        }
        if let (Some(c), Some(p)) = (colour(&s.what["colour"]), pair(&s.what["click"])) {
            return if pixel(now, p).is_some_and(|v| far(v, c) <= 60) { Judged::There } else { Judged::Missing };
        }
        match s.what.get("seen") {
            Some(want) if self.missing(d, want).is_none() => Judged::There,
            Some(_) => Judged::Missing,
            None => Judged::Unknown,
        }
    }

    fn value(&self, d: &dyn Desktop, step: &Value, f: &Field) -> Option<String> {
        let e = match step["set"].as_str() {
            Some(name) => self.named(d, name, step["role"].as_str()),
            None => {
                let home = d.placed(self.window)?.rect;
                d.element_at(Point { x: f.at.x + home.x, y: f.at.y + home.y })
            }
        }?;
        Some(e.value.unwrap_or_default().replace("\r\n", "\n"))
    }

    /// Everything sent so far is looked at. What is missing is open again; in the end all of it is done for good.
    fn checkpoint(&mut self, d: &mut dyn Desktop, ctx: &Context, at: usize) -> Is<bool> {
        let mut now = self.look(d, ctx)?;
        let mut again = false;
        for k in 0..self.parts[at].steps.len() {
            if !matches!(self.parts[at].steps[k].state, State::Sent { .. }) {
                continue;
            }
            let what = self.parts[at].steps[k].what.clone();
            let until = now_ms() + if what.get("seen").is_some() { (what["seen"]["seconds"].as_f64().unwrap_or(5.0).clamp(0.0, 600.0) * 1000.0) as u64 } else { 0 };
            let mut judged = self.judge(d, &self.parts[at], k, &now);
            // The program may still be at it.
            let mut looks = 0;
            while matches!(judged, Judged::Missing | Judged::Partly) && (looks < 3 || now_ms() < until) {
                if ctx.interrupt.get() != Stop::None {
                    return Err(End::Waits(ctx.interrupt.get()));
                }
                looks += 1;
                (ctx.sleep)(80);
                now = self.look(d, ctx)?;
                judged = self.judge(d, &self.parts[at], k, &now);
            }
            let s = &mut self.parts[at].steps[k];
            match judged {
                Judged::There => s.state = State::Done,
                Judged::Unknown => {
                    s.state = State::Done;
                    self.counts.unproven += 1;
                }
                _ if what["once"] == true => return Err(self.halt("unclear", "this step may happen only once, and it cannot be seen that it did", Some(k))),
                _ if s.tries >= ROUNDS => return Err(self.halt("not-proven", format!("done {ROUNDS} times, and it is not there"), Some(k))),
                _ if !(again_ok(&what) || is_line(&what) && judged == Judged::Missing) => return Err(self.halt("not-proven", "what should be seen after it is not there", Some(k))),
                _ => {
                    self.reopen(at, k);
                    again = true;
                }
            }
        }
        if again {
            self.slower = (self.slower * 2).min(16);
            // It may be the tool that is not right.
            self.parts[at].ready = false;
        }
        self.before = Some(now);
        self.checked = now_ms();
        Ok(again)
    }

    /// It is done once more, and so are the lines drawn over it since: what was on top is on top again.
    fn reopen(&mut self, at: usize, k: usize) {
        self.parts[at].steps[k].state = State::Open;
        self.counts.again += 1;
        let what = self.parts[at].steps[k].what.clone();
        if !is_line(&what) {
            return;
        }
        let mine = along(&points(&what), 4000);
        for j in k + 1..self.parts[at].steps.len() {
            let s = &self.parts[at].steps[j];
            if s.state != State::Open && is_line(&s.what) && again_ok(&s.what) {
                let (path, w) = (points(&s.what), wide(&s.what) + wide(&what) + 2);
                if mine.iter().any(|p| near(&path, *p, w)) {
                    self.reopen(at, j);
                }
            }
        }
    }

    // ---- after the user ------------------------------------------------------------------------------------------------

    /// What should be there by now, without looking: as it was at the last checkpoint, with the lines sent since. On paper that was
    /// empty then, only those show that it was scrolled.
    fn model(&self, before: &Bgra) -> (Bgra, Vec<Point>) {
        let (mut b, mut lines) = (before.clone(), Vec::new());
        for s in self.parts.iter().flat_map(|p| &p.steps) {
            let (State::Sent { whole, .. }, true, Some(c)) = (s.state, is_line(&s.what), colour(&s.what["colour"])) else { continue };
            let (path, w) = (points(&s.what), wide(&s.what));
            let end = self.torn.as_ref().filter(|_| !whole).and_then(|t| path.iter().position(|p| Some(p) == t.first())).unwrap_or(path.len() - 1);
            lines.extend(along(&path[..=end], 60));
            for p in along(&path[..=end], 4000) {
                for (x, y) in (-w..=w).flat_map(|x| (-w..=w).map(move |y| (p.x + x, p.y + y))) {
                    if x >= 0 && y >= 0 && (x as usize) < b.width && (y as usize) < b.height {
                        let i = (y as usize * b.width + x as usize) * 4;
                        b.data[i..i + 3].copy_from_slice(&[c[2], c[1], c[0]]);
                    }
                }
            }
        }
        (b, lines)
    }

    /// He scrolled: back to where it was.
    fn scroll_back(&mut self, d: &mut dyn Desktop, ctx: &Context, before: &Bgra, now: &mut Bgra) -> Is<()> {
        let area = self.area;
        let (model, lines) = self.model(before);
        let (mut last, mut sent) = ((0, 0), 0);
        for round in 0..40 {
            let Some(is) = shift(before, &model, &lines, now, area, (round > 0).then_some(last.1 != 0)) else {
                return Err(self.halt("different", "what is in the window is not where it was, and it was not only scrolled. Look at it again", None));
            };
            if is == (0, 0) {
                if round > 0 {
                    self.notes.push(json!({ "scrolled": "back" }));
                }
                return Ok(());
            }
            let by = is.0 + is.1;
            let gone = (last.0 + last.1) - by;
            if round > 0 && gone == 0 {
                break;
            }
            // How far one unit goes in this program is known after the first.
            let turn = if round == 0 { 100 * by.signum() } else { (by as f64 * sent as f64 / gone as f64).round() as i32 }.clamp(-2000, 2000);
            if turn == 0 {
                break;
            }
            let (home, c) = (self.place(d)?, area.center());
            let o = engine::run(d, &[json!({ "type": "scroll", "x": home.x + c.x, "y": home.y + c.y, "space": "screen", "dx": if is.0 != 0 { turn } else { 0 }, "dy": if is.1 != 0 { turn } else { 0 } })], ctx);
            if o.status != "completed" {
                return Err(if o.status == "interrupted" { End::Waits(Stop::Takeover) } else { self.halt("different", o.reason.unwrap_or_default(), None) });
            }
            (last, sent) = (is, turn);
            (ctx.sleep)(120);
            *now = self.look(d, ctx)?;
        }
        if last.0.abs() + last.1.abs() <= 2 {
            return Ok(());
        }
        Err(self.halt("different", format!("it was scrolled by {}, {} pixels and does not go back", last.0, last.1), None))
    }

    /// Before anything goes on: what is different now, and what became of the doubtful steps.
    fn recover(&mut self, d: &mut dyn Desktop, ctx: &Context, touched: u64) -> Is<()> {
        if self.parts.iter().all(|p| p.done) {
            self.his_fields(d);
            return Ok(());
        }
        let was = self.place(d)?;
        self.front(d, ctx)?;
        if (was.width, was.height) != self.size {
            return Err(self.halt("different", format!("the window is {} × {} now, not {} × {}: what is in it may be somewhere else. Look at it again", was.width, was.height, self.size.0, self.size.1), None));
        }
        for _ in 0..3 {
            if !d.in_menu() {
                break;
            }
            // He left a menu open: the first click would only close it.
            let _ = engine::run(d, &[json!({ "type": "keypress", "keys": ["ESC"] })], ctx);
            (ctx.sleep)(60);
        }
        let Some(before) = self.before.clone() else { return Ok(()) };
        let mut now = self.look(d, ctx)?;
        let area = self.area;
        self.scroll_back(d, ctx, &before, &mut now)?;
        let at = self.parts.iter().position(|p| !p.done).unwrap_or(0);
        if self.lines() {
            // His: what is different and is explained by none of our steps.
            let ours: Vec<(Vec<Point>, i32, Option<Rgb>)> = self.parts[at].steps.iter().filter(|s| matches!(s.state, State::Sent { .. }) && is_line(&s.what)).map(|s| (points(&s.what), wide(&s.what) + 4, colour(&s.what["colour"]))).collect();
            let fills: Vec<Rgb> = self.parts[at].steps.iter().filter(|s| matches!(s.state, State::Sent { .. }) && !is_line(&s.what)).filter_map(|s| colour(&s.what["colour"])).collect();
            // A line of ours that is all there in one other colour: it was the tool that was wrong, not his hand.
            let other: Vec<Rgb> = self.parts[at].steps.iter().filter(|s| is_line(&s.what)).filter_map(|s| {
                let (State::Sent { whole, .. }, Some(c)) = (s.state, colour(&s.what["colour"])) else { return None };
                let path = points(&s.what);
                let end = if whole { path.len() } else { 1 + self.torn.as_ref().and_then(|t| path.iter().position(|p| Some(p) == t.first()))? };
                let all = along(&path[..end], 24);
                let seen: Vec<Rgb> = all.iter().filter_map(|p| Some((pixel(&before, *p)?, pixel(&now, *p)?))).filter(|(a, b)| far(*a, *b) > 60).map(|x| x.1).collect();
                let d = *seen.get(seen.len() / 2)?;
                (far(c, d) > 60 && all.len() >= 8 && seen.iter().filter(|n| far(**n, d) <= 45).count() * 100 >= all.len() * 80).then_some(d)
            }).collect();
            // Where the line was when his hand came: his first movement may have drawn on.
            let torn = self.parts[at].steps.iter().find(|s| matches!(s.state, State::Sent { whole: false, .. }) && is_line(&s.what)).and(self.torn.clone());
            let torn_in = self.parts[at].steps.iter().find(|s| matches!(s.state, State::Sent { whole: false, .. })).and_then(|s| colour(&s.what["colour"]));
            let mut his = std::collections::HashMap::new();
            // Anything else in the window that changed: then the last step in its history may be his.
            let mut outside = 0;
            for y in 0..now.height as i32 {
                for x in 0..now.width as i32 {
                    let p = Point { x, y };
                    let (Some(a), Some(b)) = (pixel(&before, p), pixel(&now, p)) else { continue };
                    if far(a, b) <= 60 || fills.iter().any(|c| far(b, *c) <= 60) {
                        continue;
                    }
                    let ours_by = |c: &Option<Rgb>| c.is_none_or(|c| between(a, c, b) || other.iter().any(|d| between(a, *d, b)));
                    if torn.as_ref().is_some_and(|t| near(t, p, TORN)) && ours_by(&torn_in) {
                        continue;
                    }
                    // On a line of ours: another colour than it has, and none between it and what was there.
                    if ours.iter().any(|(q, w, c)| near(q, p, *w) && ours_by(c)) {
                        continue;
                    }
                    if !area.contains(p) {
                        outside += 1;
                        continue;
                    }
                    *his.entry((x.div_euclid(TILE), y.div_euclid(TILE))).or_insert(0) += 1;
                }
            }
            // A pixel or two alone are no change of his; beside one they are its edge.
            let sure = |x: i32, y: i32| his.get(&(x, y)).is_some_and(|n| *n >= 4);
            let fresh: Vec<(i32, i32)> = his.keys().copied().filter(|t| !self.his.contains(t) && (-1..=1).any(|a| (-1..=1).any(|b| sure(t.0 + a, t.1 + b)))).collect();
            if !fresh.is_empty() {
                let (l, t) = (fresh.iter().map(|t| t.0).min().unwrap_or(0) * TILE, fresh.iter().map(|t| t.1).min().unwrap_or(0) * TILE);
                let (r, b) = (fresh.iter().map(|t| t.0).max().unwrap_or(0) * TILE + TILE, fresh.iter().map(|t| t.1).max().unwrap_or(0) * TILE + TILE);
                self.notes.push(json!({ "changed": [l, t, r - l, b - t] }));
                self.his.extend(fresh.iter().copied());
            }
            self.torn(d, ctx, at, torn, fresh.is_empty() && outside < 4, &before, &mut now)?;
        }
        // The tool, the colour: as this part needs them.
        self.parts[at].ready = false;
        let known = self.doubts(d, at, touched, &now);
        self.his_fields(d);
        // From here on that is how it was, whatever comes next.
        self.before = Some(now);
        self.checked = now_ms();
        known?;
        self.focus_back(d, ctx, at)
    }

    fn values(&self, d: &dyn Desktop) -> Vec<(String, String)> {
        let sets = self.parts.iter().flat_map(|p| &p.steps).filter(|s| s.state == State::Open).filter_map(|s| s.what["set"].as_str());
        let names: std::collections::HashSet<&str> = sets.collect();
        if names.is_empty() {
            return Vec::new();
        }
        let all: Vec<super::Element> = d.ui_tree(900, 25).unwrap_or_default().into_iter().map(|n| n.element).filter(|e| FIELDS.contains(&e.role.as_str())).collect();
        names.into_iter().filter_map(|n| all.iter().find(|e| e.name.trim().eq_ignore_ascii_case(n.trim())).map(|e| (n.to_string(), e.value.clone().unwrap_or_default()))).collect()
    }

    /// He filled in a field that was still to come: what he wrote stays. He wrote in one that was done, or the first key he pressed
    /// went there: it stays too, and it is said.
    fn his_fields(&mut self, d: &dyn Desktop) {
        for s in self.parts.iter().flat_map(|p| &p.steps).filter(|s| s.state == State::Done) {
            let (Some(f), true) = (&s.field, s.what["again"] != true) else { continue };
            if let Some(value) = self.value(d, &s.what, f).filter(|v| *v != f.wanted) {
                let note = json!({ "field": s.what["set"].as_str().unwrap_or(&f.name), "value": value.chars().take(80).collect::<String>() });
                if !self.notes.contains(&note) {
                    self.notes.push(note);
                }
            }
        }
        // He wrote in one that was half typed: then it is his.
        for i in 0..self.parts.len() {
            for k in 0..self.parts[i].steps.len() {
                let s = &self.parts[i].steps[k];
                let (Some(f), Some((rest, false)), State::Open) = (&s.field, &s.rest, s.state) else { continue };
                let left = f.wanted.strip_suffix(rest.as_str()).unwrap_or("");
                let Some(value) = self.value(d, &s.what, f).filter(|v| v != left) else { continue };
                // Only the first key he pressed.
                if f.plain && value.strip_prefix(left).is_some_and(|more| more.chars().count() == 1) {
                    let all = f.wanted.clone();
                    self.parts[i].steps[k].rest = Some((all, true));
                    continue;
                }
                self.notes.push(json!({ "field": f.name, "value": value.chars().take(80).collect::<String>() }));
                self.counts.kept += 1;
                let s = &mut self.parts[i].steps[k];
                (s.state, s.rest) = (State::Done, None);
            }
        }
        for (name, value) in self.values(d) {
            if value.is_empty() || self.fields.get(&name).is_none_or(|was| *was == value) {
                continue;
            }
            for s in self.parts.iter_mut().flat_map(|p| &mut p.steps).filter(|s| s.state == State::Open && s.field.is_none() && s.what["set"] == name.as_str() && s.what["to"] != value.as_str()) {
                s.state = State::Done;
                self.counts.kept += 1;
                self.notes.push(json!({ "field": name, "value": value.chars().take(80).collect::<String>() }));
            }
        }
    }

    /// Each step that was sent and not yet seen: kept, done again, or nobody can tell.
    fn doubts(&mut self, d: &mut dyn Desktop, at: usize, touched: u64, now: &Bgra) -> Is<()> {
        for k in (0..self.parts[at].steps.len()).rev() {
            let State::Sent { at: when, whole } = self.parts[at].steps[k].state else { continue };
            let judged = self.judge(d, &self.parts[at], k, now);
            let s = self.parts[at].steps[k].what.clone();
            let f = self.parts[at].steps[k].field.clone();
            // A text that is neither ours nor what was there: he wrote it.
            let value = f.as_ref().and_then(|f| self.value(d, &s, f));
            if let (Some(f), Some(v)) = (&f, &value) {
                let begun = if s["set"].is_string() { v.clone() } else { v.strip_prefix(f.was.as_str()).unwrap_or("\u{0}").to_string() };
                let text = f.wanted.strip_prefix(if s["set"].is_string() { "" } else { f.was.as_str() }).unwrap_or(&f.wanted);
                let same = begun.chars().zip(text.chars()).take_while(|(a, b)| a == b).count();
                if judged == Judged::Partly && s["once"] != true {
                    // The first key he pressed may be in it.
                    if !whole && begun.chars().count() <= same + 1 || same == begun.chars().count() {
                        if !s["set"].is_string() {
                            self.parts[at].steps[k].rest = Some(if begun.chars().count() == same { (text.chars().skip(same).collect(), false) } else if f.plain { (f.wanted.clone(), true) } else {
                                return Err(self.halt("unclear", "a key of yours is in the text it was typing", Some(k)));
                            });
                        }
                        self.again(at, k);
                    } else {
                        self.notes.push(json!({ "field": s["set"].as_str().unwrap_or(&f.name), "value": v.chars().take(80).collect::<String>() }));
                        self.parts[at].steps[k].state = State::Done;
                        self.counts.kept += 1;
                    }
                    continue;
                }
                if judged == Judged::Missing && s["type"].is_string() && s["once"] != true {
                    self.parts[at].steps[k].rest = Some((text.into(), false));
                }
            }
            let next = match judged {
                // Close to what is his nobody looks, and the end of the line may be there.
                Judged::There if !whole && is_line(&s) && again_ok(&s) && !self.his.is_empty() => State::Open,
                Judged::There => State::Done,
                Judged::Missing | Judged::Partly if s["once"] == true => return Err(self.halt("unclear", "you took over just when it was done; it may happen only once, and it cannot be seen that it did", Some(k))),
                Judged::Missing => State::Open,
                Judged::Partly if again_ok(&s) => State::Open,
                Judged::Partly => return Err(self.halt("unclear", "it is only partly there, and it cannot be taken back", Some(k))),
                // Nothing shows it: doubtful only when it was sent as his hand came.
                Judged::Unknown if whole && when.abs_diff(touched) > MARGIN_MS => State::Done,
                Judged::Unknown if again_ok(&s) => State::Open,
                Judged::Unknown => return Err(self.halt("unclear", "you took over just when it was done, and nothing shows whether it was", Some(k))),
            };
            if next == State::Done {
                self.counts.kept += 1;
                self.parts[at].steps[k].state = next;
            } else {
                self.again(at, k);
            }
        }
        Ok(())
    }

    /// Once more, because he took over: that is no failed try.
    fn again(&mut self, at: usize, k: usize) {
        self.reopen(at, k);
        for s in &mut self.parts[at].steps[k..] {
            if s.state == State::Open {
                s.tries = 0;
            }
        }
    }

    /// The line that was interrupted, with what his first movement added to it: taken back in one, when the program can and he did
    /// nothing in it since. Then only the line is done again.
    #[allow(clippy::too_many_arguments)]
    fn torn(&mut self, d: &mut dyn Desktop, ctx: &Context, at: usize, torn: Option<Vec<Point>>, his_none: bool, before: &Bgra, now: &mut Bgra) -> Is<()> {
        let Some(place) = torn else { return Ok(()) };
        let k = self.parts[at].steps.iter().position(|s| matches!(s.state, State::Sent { whole: false, .. })).expect("torn");
        let edge = |of: fn(&Point) -> i32| (place.iter().map(of).min().unwrap_or(0) - TORN, place.iter().map(of).max().unwrap_or(0) + TORN);
        let ((l, r), (t, b)) = (edge(|p| p.x), edge(|p| p.y));
        let near_it = |now: &Bgra| (t..=b).flat_map(|y| (l..=r).map(move |x| Point { x, y })).filter(|p| near(&place, *p, TORN)).any(|p| matches!((pixel(before, p), pixel(now, p)), (Some(a), Some(b)) if far(a, b) > 60));
        if self.undo.is_empty() || !his_none || !near_it(now) {
            if near_it(now) {
                self.notes.push(json!({ "mark": [l, t, r - l, b - t] }));
            }
            return Ok(());
        }
        let o = engine::run(d, &[json!({ "type": "keypress", "keys": self.undo })], ctx);
        if o.results.first().is_some_and(|r| r["status"] == "done" || r["sent"] == true) {
            self.again(at, k);
        }
        if o.status != "completed" {
            return Err(if o.status == "interrupted" { End::Waits(Stop::Takeover) } else { self.halt("different", o.reason.unwrap_or_default(), None) });
        }
        (ctx.sleep)(120);
        *now = self.look(d, ctx)?;
        Ok(())
    }

    /// After a click into a field the keyboard is in it, or what is typed next would go nowhere: the click may only have closed a menu.
    fn focused(&mut self, d: &mut dyn Desktop, ctx: &Context, step: &Value) -> Result<(), (End, Option<usize>)> {
        if step["click"].is_null() || step["once"] == true {
            return Ok(());
        }
        let home = self.place(d).map_err(|e| (e, None))?;
        for again in [true, false] {
            let field = match step["click"].as_str() {
                Some(name) => self.named(d, name, step["role"].as_str()),
                None => pair(&step["click"]).and_then(|p| d.element_at(Point { x: p.x + home.x, y: p.y + home.y })),
            };
            let Some(field) = field.filter(|e| FIELDS.contains(&e.role.as_str())) else { return Ok(()) };
            for _ in 0..5 {
                if d.focused().is_some_and(|e| e.name == field.name || field.rect.intersect(e.rect).is_some()) {
                    return Ok(());
                }
                (ctx.sleep)(40);
            }
            if again {
                self.act(d, ctx, step, None)?;
            } else {
                return Err((self.halt("different", format!("a click on “{}” does not bring the keyboard there", field.name), None), None));
            }
        }
        Ok(())
    }

    /// The keyboard goes to where it was, when the next step needs it.
    fn focus_back(&mut self, d: &mut dyn Desktop, ctx: &Context, at: usize) -> Is<()> {
        let Some(next) = self.parts[at].steps.iter().find(|s| s.state == State::Open) else { return Ok(()) };
        if next.rest.is_some() || !(next.what["type"].is_string() || next.what["keys"].is_array() && !is_path(&next.what)) {
            return Ok(());
        }
        let Some((p, name)) = self.focus.clone() else { return Ok(()) };
        if d.focused().is_some_and(|e| e.name == name) {
            return Ok(());
        }
        let home = self.place(d)?;
        let there = Point { x: p.x + home.x, y: p.y + home.y };
        if d.element_at(there).is_none_or(|e| e.name != name || !FIELDS.contains(&e.role.as_str())) {
            return Err(self.halt("different", format!("the keyboard is not in “{name}” any more"), None));
        }
        let o = engine::run(d, &[json!({ "type": "click", "x": there.x, "y": there.y, "space": "screen" }), json!({ "type": "keypress", "keys": ["CTRL", "END"] })], ctx);
        if o.status == "completed" { Ok(()) } else { Err(End::Waits(ctx.interrupt.get())) }
    }

    // ---- all of it -----------------------------------------------------------------------------------------------------

    /// Until it is done, somebody interrupts, or it needs a decision. `touched`: when his hand came; `told`: how far it is.
    pub fn go(&mut self, d: &mut dyn Desktop, ctx: &Context, touched: u64, stop: &AtomicBool, told: &dyn Fn(&Stretch)) -> End {
        self.pace = ctx.pace.point;
        match self.goes(d, ctx, touched, stop, told) {
            Ok(()) => End::Done,
            Err(e) => {
                self.stopped |= !matches!(e, End::Asks(_));
                e
            }
        }
    }

    fn goes(&mut self, d: &mut dyn Desktop, ctx: &Context, touched: u64, stop: &AtomicBool, told: &dyn Fn(&Stretch)) -> Is<()> {
        self.front(d, ctx)?;
        if self.stopped {
            self.recover(d, ctx, touched)?;
            self.stopped = false;
            told(self);
        }
        let lines = self.lines();
        if self.fields.is_empty() {
            self.fields = self.values(d).into_iter().collect();
        }
        while let Some(at) = self.parts.iter().position(|p| !p.done) {
            if self.before.is_none() {
                self.before = Some(self.look(d, ctx)?);
                self.checked = now_ms();
            }
            if !self.parts[at].ready {
                self.set_up(d, ctx, at)?;
            }
            while let Some(k) = self.parts[at].steps.iter().position(|s| s.state == State::Open) {
                // Between two steps: everything before is looked at first, so that nothing is doubtful.
                if stop.load(Ordering::SeqCst) {
                    self.checkpoint(d, ctx, at)?;
                    return Err(self.halt("stopped", "it was asked to stop", Some(k)));
                }
                let what = self.parts[at].steps[k].what.clone();
                let once = what["once"] == true;
                if once {
                    // Everything before it is certain.
                    if self.checkpoint(d, ctx, at)? {
                        break;
                    }
                    if what.get("seen").is_some_and(|want| self.missing(d, want).is_none()) {
                        return Err(self.halt("different", "what should be seen after this step is there already, so it would prove nothing", Some(k)));
                    }
                }
                let rest = self.parts[at].steps[k].rest.clone().and_then(|(r, all)| Some((r, all, self.parts[at].steps[k].field.as_ref()?.at)));
                if rest.is_none() {
                    self.parts[at].steps[k].field = self.field(d, &what);
                }
                self.parts[at].steps[k].tries += 1;
                match self.act(d, ctx, &what, rest).and_then(|()| self.focused(d, ctx, &what)) {
                    Ok(()) => {
                        // Waiting and moving leave nothing behind.
                        let leaves = !["until", "wait", "move", "wheel"].iter().any(|k| what.get(*k).is_some());
                        let s = &mut self.parts[at].steps[k];
                        s.rest = None;
                        s.state = if leaves { State::Sent { at: now_ms(), whole: true } } else { State::Done };
                    }
                    Err((e, sent)) => {
                        let s = &mut self.parts[at].steps[k];
                        s.state = if sent.is_some() { State::Sent { at: now_ms(), whole: false } } else { State::Open };
                        s.tries -= 1;
                        // He is asked with nothing before it in doubt.
                        if matches!(e, End::Asks(_)) && self.checkpoint(d, ctx, at)? {
                            break;
                        }
                        return Err(match e {
                            End::Halted(mut h) => {
                                h.step = Some(k);
                                End::Halted(h)
                            }
                            e => e,
                        });
                    }
                }
                let next = self.parts[at].steps.get(k + 1).map(|s| s.what.clone()).unwrap_or_default();
                if !is_path(&what) && (next["type"].is_string() || next["keys"].is_array()) {
                    self.focus = d.focused().and_then(|e| d.placed(self.window).map(|p| (Point { x: e.rect.center().x - p.rect.x, y: e.rect.center().y - p.rect.y }, e.name)));
                }
                // Among lines, whatever else changes the picture is looked at by itself.
                if once || what.get("seen").is_some() || lines && !is_line(&what) || now_ms() - self.checked > EVERY_MS {
                    if self.checkpoint(d, ctx, at)? {
                        told(self);
                        break;
                    }
                }
                told(self);
            }
            if !self.parts[at].ready || self.checkpoint(d, ctx, at)? {
                continue;
            }
            for want in self.parts[at].seen.clone() {
                self.wait_for(d, ctx, &want, want["seconds"].as_f64().unwrap_or(5.0))?;
            }
            self.parts[at].done = true;
            self.counts.done += 1;
            told(self);
        }
        // He came at the very end: what he did is still looked at.
        match ctx.interrupt.get() {
            Stop::None => Ok(()),
            why => Err(End::Waits(why)),
        }
    }

    /// Twice, when it did not work: a click may only have closed a menu that was open.
    fn set_up(&mut self, d: &mut dyn Desktop, ctx: &Context, at: usize) -> Is<()> {
        'again: for round in 0..2 {
            for s in self.parts[at].setup.clone() {
                self.act(d, ctx, &s, None).map_err(|(e, _)| match e {
                    End::Asks(a) => End::Asks(Asks { setup: true, ..a }),
                    e => e,
                })?;
                if let Some(want) = s.get("seen") {
                    match self.wait_for(d, ctx, want, want["seconds"].as_f64().unwrap_or(2.0)) {
                        Err(End::Halted(_)) if round == 0 => continue 'again,
                        r => r?,
                    }
                }
            }
            break;
        }
        self.parts[at].ready = true;
        // What the setup changed is no trace of a step.
        self.before = Some(self.look(d, ctx)?);
        self.checked = now_ms();
        Ok(())
    }

    /// The field a step types in, and what must be in it afterwards.
    fn field(&self, d: &dyn Desktop, step: &Value) -> Option<Field> {
        if !is_text(step) {
            return None;
        }
        let home = d.placed(self.window)?.rect;
        let set = step["set"].as_str();
        let e = match set { Some(name) => self.named(d, name, step["role"].as_str()), None => d.focused() }?;
        let was = e.value.unwrap_or_default().replace("\r\n", "\n");
        let text = if set.is_some() { &step["to"] } else { &step["type"] }.as_str().unwrap_or("").replace("\r\n", "\n");
        let c = e.rect.center();
        let wanted = if set.is_some() { text } else { format!("{was}{text}") };
        Some(Field { name: e.name.clone(), plain: e.role != "document" && wanted.len() < 2000, wanted, was, at: Point { x: c.x - home.x, y: c.y - home.y } })
    }
}

/// Whether it may simply be done once more: a field that is set, a line in a colour of its own over the same place, or its author says so.
fn again_ok(step: &Value) -> bool {
    step["once"] != true && (step["set"].is_string() || colour(&step["colour"]).is_some() || step["again"] == true)
}

/// What a step may be; anything else is a mistake of the caller, said before the first one runs.
fn check(s: &Value) -> Result<(), String> {
    const KINDS: [&str; 10] = ["path", "click", "move", "wheel", "type", "keys", "key", "set", "wait", "until"];
    let kinds: Vec<&str> = KINDS.into_iter().filter(|k| s.get(*k).is_some_and(|v| !v.is_null()) && !(*k == "keys" && is_path(s))).collect();
    let [kind] = kinds.as_slice() else { return Err(format!("exactly one of {}", KINDS.join(", "))) };
    match *kind {
        "path" if points(s).is_empty() || points(s).len() != s["path"].as_array().map_or(0, Vec::len) => Err("path is a list of [x, y]".into()),
        "click" if !s["click"].is_string() && pair(&s["click"]).is_none() => Err("click is [x, y] or the name of what is clicked".into()),
        "move" | "wheel" if pair(&s[*kind]).is_none() => Err(format!("{kind} is two numbers")),
        "type" if s["type"].as_str().is_none_or(str::is_empty) => Err("type is a text".into()),
        "set" if !s["set"].is_string() || !s["to"].is_string() => Err("set is the name of a field and to its text".into()),
        "keys" if s["keys"].as_array().is_none_or(|k| k.is_empty() || k.iter().any(|n| n.as_str().and_then(super::keys::parse).is_none())) => Err("keys is a list of key names, such as [\"CTRL\", \"S\"]".into()),
        "key" if s["key"].as_str().and_then(super::keys::parse).is_none() => Err("key is one key that is held for ms, such as \"RIGHT\"".into()),
        "wait" if s["wait"].as_u64().is_none() => Err("wait is milliseconds; better until".into()),
        "until" if !s["until"].is_object() => Err("until is {text}, {name, value}, {gone}, {window} or {pixel, colour}".into()),
        _ if s.get("cancel").is_some_and(|c| *c != json!(["ESC"])) => Err("cancel is [\"ESC\"]".into()),
        _ if list(&s["hold"]).iter().any(|k| !["CTRL", "SHIFT", "ALT", "SPACE"].contains(&k.as_str().unwrap_or("").to_uppercase().as_str())) => Err("hold is any of CTRL, SHIFT, ALT, SPACE".into()),
        "path" if list(&s["keys"]).iter().any(|k| !["CTRL", "SHIFT", "ALT", "SPACE"].contains(&k[1].as_str().unwrap_or("").to_uppercase().as_str())) => Err("keys on a path are CTRL, SHIFT, ALT or SPACE".into()),
        _ if s.get("colour").is_some() && colour(&s["colour"]).is_none() && s["colour"] != "any" => Err("colour is \"#rrggbb\", or \"any\" for a line whose colour is not known".into()),
        _ => Ok(()),
    }
}

// ---- geometry ----------------------------------------------------------------------------------------------------------

fn pixel(b: &Bgra, p: Point) -> Option<Rgb> {
    if p.x < 0 || p.y < 0 || p.x as usize >= b.width || p.y as usize >= b.height {
        return None;
    }
    let i = (p.y as usize * b.width + p.x as usize) * 4;
    Some([b.data[i + 2], b.data[i + 1], b.data[i]])
}

/// `n` places along a path, evenly.
fn along(path: &[Point], n: usize) -> Vec<Point> {
    let long: Vec<f64> = path.windows(2).map(|w| (((w[1].x - w[0].x).pow(2) + (w[1].y - w[0].y).pow(2)) as f64).sqrt()).collect();
    let all: f64 = long.iter().sum();
    if all < 1.0 {
        return path.first().copied().into_iter().collect();
    }
    let n = n.min((all / 2.0) as usize + 1).max(2);
    let (mut k, mut gone) = (0, 0.0);
    (0..n).map(|i| {
        let want = all * i as f64 / (n - 1) as f64;
        while k + 1 < long.len() && gone + long[k] < want {
            gone += long[k];
            k += 1;
        }
        let t = if long[k] > 0.0 { ((want - gone) / long[k]).clamp(0.0, 1.0) } else { 0.0 };
        Point { x: (path[k].x as f64 + (path[k + 1].x - path[k].x) as f64 * t).round() as i32, y: (path[k].y as f64 + (path[k + 1].y - path[k].y) as f64 * t).round() as i32 }
    }).collect()
}

/// Whether `p` is at most `w` from the path.
fn near(path: &[Point], p: Point, w: i32) -> bool {
    let d2 = |a: Point, b: Point| {
        let (vx, vy, wx, wy) = ((b.x - a.x) as f64, (b.y - a.y) as f64, (p.x - a.x) as f64, (p.y - a.y) as f64);
        let l = vx * vx + vy * vy;
        let t = if l > 0.0 { ((wx * vx + wy * vy) / l).clamp(0.0, 1.0) } else { 0.0 };
        (wx - t * vx).powi(2) + (wy - t * vy).powi(2)
    };
    let most = (w * w) as f64;
    if path.len() == 1 { d2(path[0], path[0]) <= most } else { path.windows(2).any(|s| p.x >= s[0].x.min(s[1].x) - w && p.x <= s[0].x.max(s[1].x) + w && p.y >= s[0].y.min(s[1].y) - w && p.y <= s[0].y.max(s[1].y) + w && d2(s[0], s[1]) <= most) }
}

/// Whether something of his is at most `r` from `p`.
fn near_his(his: &std::collections::HashSet<(i32, i32)>, p: Point, r: i32) -> bool {
    !his.is_empty() && ((p.y - r).div_euclid(TILE)..=(p.y + r).div_euclid(TILE)).any(|y| ((p.x - r).div_euclid(TILE)..=(p.x + r).div_euclid(TILE)).any(|x| his.contains(&(x, y))))
}

/// The pieces of a path that keep `r` away from what is his.
fn clip(path: &[Point], his: &std::collections::HashSet<(i32, i32)>, r: i32) -> Vec<Vec<Point>> {
    if his.is_empty() {
        return vec![path.to_vec()];
    }
    let free = |p: Point| !near_his(his, p, r);
    let (mut out, mut run) = (Vec::new(), Vec::new());
    let mut put = |p: Point| if free(p) { if run.last() != Some(&p) { run.push(p) } } else if !run.is_empty() { out.push(std::mem::take(&mut run)) };
    put(path[0]);
    for s in path.windows(2) {
        // Only near his squares every pixel counts.
        let n = (s[1].x - s[0].x).abs().max((s[1].y - s[0].y).abs()).max(1);
        let whole = free(s[1]) && (0..=n).step_by(2).all(|i| free(Point { x: s[0].x + (s[1].x - s[0].x) * i / n, y: s[0].y + (s[1].y - s[0].y) * i / n }));
        if whole {
            put(s[1]);
        } else {
            (1..=n).for_each(|i| put(Point { x: s[0].x + (s[1].x - s[0].x) * i / n, y: s[0].y + (s[1].y - s[0].y) * i / n }));
        }
    }
    if !run.is_empty() {
        out.push(run);
    }
    out
}

type Mark = (Point, Rgb, Rgb, Rgb);

/// Places in `area` that tell something, beside another colour: a few hundred, from all over it.
fn marks(b: &Bgra, area: Rect) -> Vec<Mark> {
    let mut all = Vec::new();
    for y in area.y..area.y + area.height {
        for x in area.x..area.x + area.width {
            if let (Some(a), Some(r), Some(u)) = (pixel(b, Point { x, y }), pixel(b, Point { x: x + 2, y }), pixel(b, Point { x, y: y + 2 })) {
                if far(a, r) > 60 || far(a, u) > 60 {
                    all.push((Point { x, y }, a, r, u));
                }
            }
        }
    }
    all.iter().step_by(all.len().div_ceil(300).max(1)).copied().collect()
}

/// How far what is in `area` was scrolled, from what was seen before and what should be there now (`model`): (0, 0) also when only
/// something in it changed. None: it is something else.
/// `turning`: it is being turned back along this axis, so a pixel more or less counts.
/// `lines`: places on them, in whatever colour they came out; on paper that was empty before, only these tell.
fn shift(before: &Bgra, model: &Bgra, lines: &[Point], now: &Bgra, area: Rect, turning: Option<bool>) -> Option<(i32, i32)> {
    // How many are there with that shift, exactly and nearly (a program does not draw a line as this one would to the pixel), and how
    // many could be.
    let count = |marks: &[Mark], dx: i32, dy: i32| {
        let (mut inside, mut same, mut exact) = (0, 0, 0);
        for (p, a, b, c) in marks {
            let q = Point { x: p.x + dx, y: p.y + dy };
            if !area.contains(q) {
                continue;
            }
            inside += 1;
            let is = |p: Point, c: &Rgb| pixel(now, p).is_some_and(|v| far(v, *c) <= 45);
            let all = |q: Point| is(q, a) && is(Point { x: q.x + 2, ..q }, b) && is(Point { y: q.y + 2, ..q }, c);
            let here = all(q);
            exact += here as usize;
            same += (here || (-1..=1).any(|x| (-1..=1).any(|y| all(Point { x: q.x + x, y: q.y + y })))) as usize;
        }
        (same, exact, inside)
    };
    let (real, all) = (marks(before, area), marks(model, area));
    // Nothing in it yet: nothing can be somewhere else.
    if real.len() < 12 && lines.len() < 6 {
        return Some((0, 0));
    }
    // What was really there counts, and so do the lines that should be there by now: either is enough.
    let drawn = |at: (i32, i32)| {
        let there: Vec<bool> = lines.iter().map(|p| Point { x: p.x + at.0, y: p.y + at.1 }).filter(|q| area.contains(*q)).filter_map(|q| Some(far(pixel(before, q)?, pixel(now, q)?) > 60)).collect();
        let hit = there.iter().filter(|h| **h).count();
        (there.len() * 4 >= lines.len() && hit * 100 >= there.len() * 70).then_some(hit * 1000 / lines.len().max(1))
    };
    let good = |at: (i32, i32)| if real.len() < 12 { drawn(at) } else { [&real, &all].into_iter().filter(|m| m.len() >= 12).filter_map(|m| {
        let (same, exact, inside) = count(m, at.0, at.1);
        (inside * 4 >= m.len() && same * 100 >= inside * 55 || inside >= 20 && exact * 100 >= inside * 95).then_some((same + exact) * 1000 / m.len())
    }).max() };
    let sharp = |at: (i32, i32)| {
        // To the pixel, by what was really seen; by the lines alone only along the axis it moves on.
        let seen = real.len() >= 12;
        let marks = if seen { &real } else { &all };
        let near = (-2..=2).flat_map(|d| [(seen || turning == Some(false)).then_some((at.0 + d, at.1)), (seen || turning == Some(true)).then_some((at.0, at.1 + d))]).flatten();
        near.fold((at, count(marks, at.0, at.1).1), |best, d| { let n = count(marks, d.0, d.1).1; if n > best.1 { (d, n) } else { best } }).0
    };
    if good((0, 0)).is_some() {
        return Some(sharp((0, 0)));
    }
    let mut best = ((0, 0), 0);
    for (along_y, far) in [(true, area.height), (false, area.width)] {
        for d in (1..far * 3 / 4).flat_map(|d| [d, -d]) {
            let at = if along_y { (0, d) } else { (d, 0) };
            if let Some(n) = good(at).filter(|n| *n > best.1) {
                best = (at, n);
            }
        }
    }
    // A line or two of ours are a weak sign for a few pixels: it was only begun.
    if real.len() < 12 && best.1 > 0 && best.0.0.abs() + best.0.1.abs() < 12 {
        return Some((0, 0));
    }
    (best.1 > 0).then(|| sharp(best.0))
}

#[cfg(test)]
mod tests {
    use super::super::canvas::{Hand, APP, SIZE, VIEW};
    use super::super::guard::Interrupt;
    use super::super::sim::SimDesktop;
    use super::*;
    use std::sync::Arc;

    struct Dice(u64);
    impl Dice {
        fn to(&mut self, n: i32) -> i32 {
            self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            ((self.0 >> 33) % n as u64) as i32
        }
    }

    fn scene() -> (SimDesktop, isize) {
        let mut d = SimDesktop::scene();
        d.reads.begin(Vec::new(), &[]);
        let w = d.show_canvas(200, 100);
        (d, w)
    }

    fn plain<'a>(interrupt: &'a Interrupt, screens: &'a [super::super::screens::Monitor]) -> Context<'a> {
        Context { speed: super::super::motion::Speed::Fast, pace: Default::default(), pause: &|_| {}, blocked: &[], allowed: &[], only: &[], consoles: &[], keep: &super::super::his::OFF, front: None, interrupt, map: Default::default(), screens, within: None, point: &|_| 0, on_drag: &|_| {}, on_act: &|_, _| {},
            on_target: &|_| {}, home: None, opening: &|_, _| {}, kin: &|_| {}, bring: &|_, _| {}, arrived: &|_| {}, make_way: &|_| {}, held: &|| false, sleep: &|_| {} }
    }

    /// Goes on until it ends; `between` is what the user does while he has the computer.
    fn go(d: &mut SimDesktop, s: &mut Stretch, interrupt: &Arc<Interrupt>, between: &mut dyn FnMut(&mut SimDesktop)) -> End {
        let screens = d.monitors();
        let only = [APP.to_string()];
        let ctx = Context { only: &only, ..plain(interrupt, &screens) };
        loop {
            match s.go(d, &ctx, interrupt.since(), &AtomicBool::new(false), &|_| {}) {
                End::Asks(a) => s.clear(&a.key, false),
                End::Waits(Stop::Takeover) => {
                    assert!(d.held().is_empty(), "nothing is held while he has it: {:?}", d.held());
                    between(d);
                    interrupt.clear();
                }
                end => return end,
            }
        }
    }

    fn because(end: End) -> String {
        match end {
            End::Done => "done".into(),
            End::Halted(h) => format!("{}: {} (part {}, step {:?})", h.code, h.why, h.part, h.step),
            End::Waits(s) => format!("waits {s:?}"),
            End::Asks(a) => format!("asks {}", a.label),
        }
    }

    /// Crossing lines in three colours, then two fields and two rows that may be added only once.
    fn work(dice: &mut Dice) -> Value {
        let mut parts: Vec<Value> = [("Red", "#dc1e1e"), ("Blue", "#1e3cdc"), ("Green", "#14963c")].iter().map(|(name, colour)| {
            let steps: Vec<Value> = (0..5).map(|_| {
                let (mut x, mut y) = (40 + dice.to(500), 80 + dice.to(420));
                let path: Vec<Value> = (0..6).map(|_| { (x, y) = ((x + dice.to(160) - 80).clamp(20, 620), (y + dice.to(160) - 80).clamp(70, 540)); json!([x, y]) }).collect();
                json!({ "path": path, "colour": colour, "width": 3 })
            }).collect();
            json!({ "id": name, "setup": [{ "click": name }], "steps": steps })
        }).collect();
        parts.push(json!({ "id": "form", "steps": [{ "set": "Name", "to": "Anna 安娜" }, { "click": "Add row", "once": true, "seen": { "text": "Row 1 was added" } },
            { "click": "City" }, { "type": "Gießen" }, { "click": "Add row", "once": true, "seen": { "text": "Row 2 was added" } }] }));
        json!({ "undo": ["CTRL", "Z"], "parts": parts })
    }

    #[test]
    fn undisturbed_it_is_done_once_and_everything_is_seen() {
        let (mut d, w) = scene();
        let mut s = Stretch::read(w, SIZE, &work(&mut Dice(7))).unwrap();
        let end = go(&mut d, &mut s, &Arc::default(), &mut |_| {});
        assert_eq!(because(end), "done");
        assert_eq!((s.counts.again, d.canvas.as_ref().unwrap().rows), (0, 2));
        assert_eq!((d.value_of("Name").as_deref(), d.value_of("City").as_deref()), (Some("Anna 安娜"), Some("Gießen")));
    }

    #[test]
    fn a_program_that_loses_points_gets_the_line_again_slower() {
        let (mut d, w) = scene();
        d.loses = 12_000;
        d.clock.store(1_000_000, std::sync::atomic::Ordering::SeqCst);
        let clock = d.clock.clone();
        let path: Vec<Value> = (0..120).map(|i| json!([40 + i * 4, 200 + (i % 2) * 90])).collect();
        let mut s = Stretch::read(w, SIZE, &json!({ "steps": [{ "path": path, "colour": "#000000", "width": 3 }] })).unwrap();
        let (screens, interrupt) = (d.monitors(), Interrupt::default());
        let ctx = Context { pause: &|us| { clock.fetch_add(us, std::sync::atomic::Ordering::SeqCst); }, ..plain(&interrupt, &screens) };
        assert_eq!(because(s.go(&mut d, &ctx, 0, &AtomicBool::new(false), &|_| {})), "done");
        assert!(s.counts.again > 0 && s.slower > 1, "{}", s.view());
    }

    #[test]
    fn what_may_happen_only_once_waits_for_its_proof_and_is_asked_about_first() {
        let add = json!({ "steps": [{ "click": "Add row", "once": true, "seen": { "text": "Row 1 was added", "seconds": 0.3 } }, { "set": "Name", "to": "x" }] });
        let (screens, interrupt) = (SimDesktop::scene().monitors(), Interrupt::default());
        let ctx = plain(&interrupt, &screens);
        // The answer comes late.
        let (mut d, w) = scene();
        d.canvas.as_mut().unwrap().slow = 6;
        // Time enough on a busy computer: it goes on as soon as the row is there.
        let mut late = add.clone();
        late["steps"][0]["seen"]["seconds"] = json!(20);
        let mut s = Stretch::read(w, SIZE, &late).unwrap();
        let End::Asks(a) = s.go(&mut d, &ctx, 0, &AtomicBool::new(false), &|_| {}) else { panic!("not asked") };
        assert_eq!((a.label.as_str(), a.role.as_str(), d.canvas.as_ref().unwrap().rows), ("Add row", "button", 0));
        s.clear(&a.key, false);
        assert_eq!(because(s.go(&mut d, &ctx, 0, &AtomicBool::new(false), &|_| {})), "done");
        assert_eq!(d.canvas.as_ref().unwrap().rows, 1);
        // Never: it is not pressed again, whoever says go; only when somebody looked and says so.
        let (mut d, w) = scene();
        d.canvas.as_mut().unwrap().slow = 100_000;
        let mut s = Stretch::read(w, SIZE, &add).unwrap();
        s.clear(&a.key, false);
        for _ in 0..3 {
            assert!(because(s.go(&mut d, &ctx, 0, &AtomicBool::new(false), &|_| {})).starts_with("unclear"));
        }
        assert_eq!(d.canvas.as_ref().unwrap().rows, 1);
        s.decide(true);
        assert_eq!(because(s.go(&mut d, &ctx, 0, &AtomicBool::new(false), &|_| {})), "done");
        assert_eq!((d.canvas.as_ref().unwrap().rows, d.value_of("Name").as_deref()), (1, Some("x")));
        // What proves it is there before it: it would prove nothing.
        let mut s = Stretch::read(w, SIZE, &add).unwrap();
        d.canvas.as_mut().unwrap().pending = 0;
        s.clear(&a.key, false);
        assert!(because(s.go(&mut d, &ctx, 0, &AtomicBool::new(false), &|_| {})).starts_with("different"));
        assert_eq!(d.canvas.as_ref().unwrap().rows, 1);
    }

    #[test]
    fn a_drag_he_interrupts_is_given_up_the_way_the_program_knows() {
        let (mut d, w) = scene();
        let interrupt: Arc<Interrupt> = Arc::default();
        d.hand = Some(Hand { after: 6, by: (3, 0), key: None, interrupt: interrupt.clone() });
        let path: Vec<Value> = (0..30).map(|i| json!([700 + i, 400])).collect();
        let mut s = Stretch::read(w, SIZE, &json!({ "steps": [{ "path": path, "cancel": ["ESC"] }] })).unwrap();
        assert_eq!(because(go(&mut d, &mut s, &interrupt, &mut |_| {})), "done");
        let log = d.log.join("\n");
        let (esc, up) = (log.find("keys ESC").expect("Esc"), log.find("release in").expect("up"));
        assert!(esc < up, "{log}");
        assert_eq!(log.matches("press in draw.exe").count(), 2, "once more, from its beginning");
    }

    #[test]
    fn where_it_cannot_go_on_it_says_why() {
        let one = json!({ "steps": [{ "path": [[100, 100], [200, 200], [300, 100], [400, 200], [500, 100]], "colour": "#000000" }] });
        for (steps, why) in [(json!([{ "path": [[1, 1], [5000, 1]] }]), "outside of the window"), (json!([{ "press": "x" }]), "exactly one of"), (json!([{ "keys": ["CTRL", "Nope"] }]), "key names"), (json!([]), "no steps")] {
            assert!(Stretch::read(1, SIZE, &json!({ "steps": steps })).err().expect("refused").contains(why));
        }
        let interrupt: Arc<Interrupt> = Arc::default();
        for (change, code) in [("bigger", "different"), ("closed", "window-gone"), ("covered", "covered")] {
            let (mut d, w) = scene();
            let mut s = Stretch::read(w, SIZE, &one).unwrap();
            d.hand = Some(Hand { after: 2, by: (20, 0), key: None, interrupt: interrupt.clone() });
            let end = go(&mut d, &mut s, &interrupt, &mut |d| match change {
                "bigger" => d.windows[0].rect.width += 50,
                "closed" => d.close_front(),
                _ => { d.stuck = true; d.show_password_dialog() }
            });
            assert!(because(end).starts_with(code), "{change}");
        }
    }

    #[test]
    fn he_takes_the_mouse_at_any_moment_and_the_result_is_the_same_with_what_he_did() {
        let asked = std::sync::atomic::AtomicU64::new(0);
        let runs = std::env::var("PKM_RUNS").ok().and_then(|n| n.parse().ok()).unwrap_or(24u64);
        let first = std::env::var("PKM_FIRST").ok().and_then(|n| n.parse().ok()).unwrap_or(0u64);
        let next = std::sync::atomic::AtomicU64::new(first);
        let one = |seed: u64| {
            let plan = work(&mut Dice(seed));
            let (mut calm, w) = scene();
            assert_eq!(because(go(&mut calm, &mut Stretch::read(w, SIZE, &plan).unwrap(), &Arc::default(), &mut |_| {})), "done");
            let mut dice = Dice(seed * 31 + 5);
            let (mut d, w) = scene();
            let interrupt: Arc<Interrupt> = Arc::default();
            let hand = |dice: &mut Dice| Some(Hand { after: dice.to(170) as usize, by: (dice.to(21) - 10, dice.to(21) - 10), key: (dice.to(4) == 0).then_some('x'), interrupt: interrupt.clone() });
            d.hand = hand(&mut dice);
            let mut s = Stretch::read(w, SIZE, &plan).unwrap();
            let (mut times, mut his, mut did) = (0, Vec::new(), Vec::new());
            let end = go(&mut d, &mut s, &interrupt, &mut |d| {
                times += 1;
                match dice.to(8) {
                    0 => { did.push("moved the window"); d.place(APP, 150 + dice.to(200), 40 + dice.to(150)) }
                    // On empty paper nobody can see it.
                    1 if d.canvas.as_ref().unwrap().dots.len() > 400 => { did.push("scrolled"); d.canvas.as_mut().unwrap().scrolled = dice.to(4) * 45 }
                    2 => { did.push("another tool"); d.canvas.as_mut().unwrap().colour = [0, 0, 0] }
                    3 => { did.push("a menu"); d.canvas.as_mut().unwrap().modern = dice.to(2) == 1; d.canvas.as_mut().unwrap().menu = true }
                    4 => {
                        did.push("drew");
                        // In a colour nobody else has.
                        let (a, b) = (Point { x: 100 + dice.to(300), y: 100 + dice.to(300) }, Point { x: 100 + dice.to(300), y: 100 + dice.to(300) });
                        d.canvas.as_mut().unwrap().paint(a, b, [240, 160, 0]);
                        his.push((a, b));
                    }
                    5 => { did.push("another window"); let n = d.windows.iter().find(|w| w.app == "notepad.exe").unwrap().id; let _ = d.raise(n); }
                    6 => { did.push("wrote"); let field = ["Name", "City"][dice.to(2) as usize]; d.he_writes(field, "Berta") }
                    _ => did.push("nothing"),
                }
                if times < 4 {
                    d.hand = hand(&mut dice);
                }
            });
            let why = because(end);
            let c = d.canvas.as_ref().unwrap();
            assert!(c.rows <= 2, "seed {seed}: a row was added twice");
            // Most of the little there was is scrolled away: then it looks again instead of guessing.
            if why.starts_with("unclear") || why.starts_with("different: what is in the window") && did.contains(&"scrolled") {
                asked.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                return;
            }
            assert_eq!(why, "done", "seed {seed}: {did:?} {}", s.view());
            assert_eq!(c.rows, 2, "seed {seed}");
            for (name, ours) in [("Name", "Anna 安娜"), ("City", "Gießen")] {
                let is = d.value_of(name).unwrap_or_default();
                let told = s.notes.iter().any(|n| n["field"] == name && n["value"] == is.as_str());
                // Keys from more than one takeover: that he wrote it himself cannot be ruled out, so it stays and is told.
                assert!(is == ours || told && ours.starts_with(is.trim_end_matches('x')) || did.contains(&"wrote") && ["Berta", "BertaGießen"].contains(&is.trim_end_matches('x')), "seed {seed}: {name} is {is}: {did:?} {:?} {}", s.notes, s.view());
            }
            let mark: Vec<Rect> = s.notes.iter().filter_map(|n| serde_json::from_value::<[i32; 4]>(n["mark"].clone()).ok()).map(|[x, y, width, height]| Rect { x, y, width: width + 1, height: height + 1 }).collect();
            let reference = calm.canvas.as_ref().unwrap();
            // Scrolled while there was nothing but a line nobody had looked at yet: back to a pixel each time.
            let off = did.iter().filter(|x| **x == "scrolled").count().clamp(1, 2) as i32;
            let loose = s.notes.iter().any(|n| n["scrolled"] == "back");
            let close = |a: &std::collections::HashMap<(i32, i32), Rgb>, b: &std::collections::HashMap<(i32, i32), Rgb>, x: i32, y: i32| (-off..=off).any(|dx| (-off..=off).any(|dy| a.get(&(x + dx, y + dy)) == b.get(&(x, y))));
            // His hand pulled our open line along while he drew: whose dots these are nobody knows. A small gap, told as his and as not proven.
            let his_place: Vec<Rect> = s.notes.iter().filter_map(|n| serde_json::from_value::<[i32; 4]>(n["changed"].clone()).ok()).map(|[x, y, width, height]| Rect { x, y, width, height }).collect();
            let (unproven, mut gap) = (s.view()["unproven"].as_u64().unwrap_or(0) > 0, 0);
            for (x, y) in (0..VIEW.width).flat_map(|x| (0..VIEW.height).map(move |y| (x, y))) {
                let (is, want) = (c.dots.get(&(x, y)), reference.dots.get(&(x, y)));
                let at = Point { x, y };
                let by_him = his.iter().any(|(a, b)| near(&[*a, *b], at, 1));
                if by_him {
                    // Where it was drawn over, it was a line that nobody had finished: none of his may be lost.
                    // His own hand may have drawn on over it while our pen was down: then it is said where.
                    if is != Some(&[240, 160, 0]) && !mark.iter().any(|m| m.contains(Point { x: x + VIEW.x, y: y + VIEW.y })) {
                        assert!(near_any(&his, at), "seed {seed}");
                        panic!("seed {seed}: his line was painted over at {x}, {y}: {is:?}; {did:?} {}", s.view());
                    }
                } else if is != want && !(loose && close(&reference.dots, &c.dots, x, y) && close(&c.dots, &reference.dots, x, y)) && !near_any_wide(&his, at) && !mark.iter().any(|m| m.contains(Point { x: x + VIEW.x, y: y + VIEW.y })) {
                    gap += 1;
                    // Or a line that runs back beside itself, cut off on the way back: a sliver along the same colour.
                    let beside = (-3..=3).any(|dx| (-3..=3).any(|dy| c.dots.get(&(x + dx, y + dy)) == want));
                    let told = unproven && is.is_none() && (beside || his_place.iter().any(|r| r.contains(Point { x: x + VIEW.x, y: y + VIEW.y })));
                    assert!(told && gap <= 60, "seed {seed}: {x}, {y} is {is:?}, not {want:?}; {did:?} {}", s.view());
                }
            }
        };
        std::thread::scope(|scope| for _ in 0..6 {
            scope.spawn(|| loop {
                let seed = next.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                if seed >= first + runs {
                    break;
                }
                one(seed);
            });
        });
        let asked = asked.into_inner();
        println!("{runs} runs, he was asked in {asked}");
        assert!(asked * 100 <= runs * 5, "he was asked {asked} times in {runs}");
    }

    fn near_any(his: &[(Point, Point)], p: Point) -> bool {
        his.iter().any(|(a, b)| near(&[*a, *b], p, 1))
    }
    /// The gap that is left around what is his.
    fn near_any_wide(his: &[(Point, Point)], p: Point) -> bool {
        his.iter().any(|(a, b)| near(&[*a, *b], p, TILE * 3))
    }
}
