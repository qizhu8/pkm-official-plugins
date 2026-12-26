//! pkm-desktop-helper: the only part of PKM Desktop Control that sees the screen and uses the mouse and keyboard.
//!
//! Started by the pkm.desktop plugin through `pkm.process` (privilege `desktop`), it speaks one JSON message per line on
//! stdin/stdout: requests `{id, op, …}` → `{id, ok: true, result}` / `{id, ok: false, error}`, and events `{event, …}`.
//! It has no network access of its own and writes nothing to disk; frames exist only in memory and leave it as base64
//! JPEG in the `observe` reply. The user always wins: physical input pauses the agent here, without asking PKM.
//!
//! `--backend sim` runs the scripted fake desktop (tests, Linux); `--backend win` (default on Windows) the real one.
//! `--release` only lets go of modifier keys and mouse buttons that are down: the plugin runs it after a helper that was
//! ended from outside in the middle of an action.
//!
//! It never ends silently: a panic becomes the error of the request (or an `error` event), a native crash one stderr line.

mod core;
#[cfg(windows)]
mod crash;
#[cfg(windows)]
mod win;

use crate::core::engine::{self, Mapping};
use crate::core::frame;
use crate::core::guard::{EscEsc, InputFrom, Interrupt, MouseMotion, Stop};
use crate::core::held::{self, Held};
use crate::core::motion::Speed;
use crate::core::report::{self, lock};
use crate::core::{now_ms, Desktop, Point, Rect};
use base64::Engine as _;
use serde_json::{json, Value};
use std::io::{BufRead, Write};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
/// After Allow or Resume, the user's hand is still on the mouse: 1.5 s before movement counts as taking over.
const GRACE_MS: u64 = 1500;
/// Exit codes of our own: the thread that draws and watches the user's input ended; the desktop cannot be used at all.
pub const EXIT_BROKEN: i32 = 70;
const EXIT_NO_DESKTOP: i32 = 71;

/// What the overlay shows. The Windows backend draws it (click-through, excluded from screen capture); the fake desktop
/// only records it.
pub trait Overlay: Send + Sync {
    /// `state`: `off`, `working`, `paused`, `confirm`, `handoff`, `grant`; `text` says it, `title` is the task.
    fn status(&self, state: &str, text: &str, title: &str, labels: &Value);
    /// The panel's content `{stop, title, steps: [{state, text}]}`, always all of it; `off` ends it.
    fn panel(&self, content: &Value) -> Result<(), String>;
    /// The agent is about to point at `targets`: the panel gets out of the way. Returns the ms to wait before asking again.
    fn make_way(&self, targets: &[Point]) -> u64;
    /// A card `{card, title, lines, buttons: [{id, label, primary?}], deadline?}` (grant, countdown, approval, handoff,
    /// "still there?"). Physical clicks on its buttons become `{event: "card", card, button}`.
    /// Returns once the card is on the screen, or with why it is not.
    fn card(&self, card: &Value) -> Result<(), String>;
    /// Whether `card` could be drawn now, without showing it.
    fn check(&self, card: &Value) -> Result<(), String>;
    /// `*` hides every card.
    fn hide_card(&self, id: &str);
    /// The agent's cursor halo (None hides it) and the element it is about to click.
    fn halo(&self, p: Option<Point>);
    fn target(&self, r: Option<Rect>);
    fn annotate(&self, shape: &str, at: Point, text: &str, ttl_ms: u64);
    /// Whether the screen point is on one of the overlay's clickable windows (cards, the panel's buttons).
    fn hit(&self, p: Point) -> bool;
    fn snapshot(&self) -> Value {
        Value::Null
    }
}

/// The fake desktop's overlay: remembers what would be shown.
#[derive(Default)]
struct Recorded {
    state: Mutex<Value>,
}

impl Overlay for Recorded {
    fn status(&self, state: &str, text: &str, title: &str, _labels: &Value) {
        let mut s = lock(&self.state);
        s["status"] = json!({ "state": state, "text": if title.is_empty() { text.to_string() } else { format!("{text} · {title}") } });
        if state == "off" {
            s["panel"] = Value::Null;
        }
    }
    fn panel(&self, content: &Value) -> Result<(), String> {
        lock(&self.state)["panel"] = content.clone();
        Ok(())
    }
    fn make_way(&self, _targets: &[Point]) -> u64 {
        0
    }
    fn card(&self, card: &Value) -> Result<(), String> {
        lock(&self.state)["card"] = card.clone();
        Ok(())
    }
    fn check(&self, _card: &Value) -> Result<(), String> {
        Ok(())
    }
    fn hide_card(&self, id: &str) {
        let mut s = lock(&self.state);
        if id == "*" || s["card"]["card"] == id {
            s["card"] = Value::Null;
        }
    }
    fn halo(&self, _p: Option<Point>) {}
    fn target(&self, _r: Option<Rect>) {}
    fn annotate(&self, shape: &str, at: Point, text: &str, _ttl: u64) {
        lock(&self.state)["annotation"] = json!({ "shape": shape, "x": at.x, "y": at.y, "text": text });
    }
    fn hit(&self, _p: Point) -> bool {
        false
    }
    fn snapshot(&self) -> Value {
        lock(&self.state).clone()
    }
}

#[derive(Default)]
struct Session {
    active: bool,
    paused: bool,
    /// The user does or answers something now: nothing is looked at, nothing is sent, and their own mouse and keys do not
    /// count as taking over (they are paused already).
    handed: bool,
    blocked: Vec<String>,
    allowed: Vec<String>,
    /// The task's app limit: the only programs it may use (empty: no limit).
    only: Vec<String>,
    speed: Option<Speed>,
    labels: Value,
    title: String,
}

pub struct Shared {
    out: Mutex<std::io::Stdout>,
    pub interrupt: Arc<Interrupt>,
    session: Mutex<Session>,
    desktop: Mutex<Box<dyn Desktop>>,
    pub(crate) overlay: Box<dyn Overlay>,
    /// The panel is on the screen: a status other than `off`.
    shown: AtomicBool,
    busy: AtomicBool,
    hashes: Mutex<Option<Vec<u64>>>,
    seq: AtomicU64,
    snapshot: AtomicU64,
    last_physical: AtomicU64,
    /// When we last sent input ourselves.
    pub(crate) last_sent: AtomicU64,
    /// Physical input does not count as taking over until then: the hand that just clicked Allow or Resume.
    grace_until: AtomicU64,
    watch: Mutex<(EscEsc, MouseMotion)>,
    /// The last frame's mapping (frame px ↔ screen px).
    mapping: Mutex<Mapping>,
    backend: &'static str,
    /// Why the user's own mouse and keyboard cannot be watched: they could not take over, so no session may start.
    pub(crate) unwatched: Option<String>,
}

impl Shared {
    pub fn emit(&self, value: Value) {
        let mut out = lock(&self.out);
        let _ = writeln!(out, "{value}");
        let _ = out.flush();
    }

    /// Something failed that no request waits for. `overlay`: the user may not see or stop what happens; the task ends.
    pub fn failed(&self, part: &str, error: &str) {
        self.emit(json!({ "event": "error", "where": part, "error": error }));
    }

    /// Let go of every key and mouse button we still hold.
    fn release_held(&self) {
        let held = held::take();
        if held.is_empty() {
            return;
        }
        #[cfg(windows)]
        if self.backend == "win" {
            return win::release(&held);
        }
        let mut desktop = lock(&self.desktop);
        for h in held {
            match h {
                Held::Key(k) => drop(desktop.key(k, false)),
                Held::Button(b) => desktop.button(b, false),
            }
        }
    }

    /// Stop a running batch, let go of what is held and take everything off the screen.
    fn quit(&self) {
        self.interrupt.raise(Stop::Stop);
        let until = now_ms() + 500;
        while self.busy.load(Ordering::SeqCst) && now_ms() < until {
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        self.release_held();
        self.show_status("off", "", "", &Value::Null);
        self.overlay.hide_card("*");
        self.overlay.halo(None);
        self.overlay.target(None);
    }

    fn speed(&self) -> Speed {
        lock(&self.session).speed.unwrap_or(Speed::Normal)
    }

    fn show_status(&self, state: &str, text: &str, title: &str, labels: &Value) {
        self.shown.store(state != "off", Ordering::SeqCst);
        self.overlay.status(state, text, title, labels);
    }

    fn status_text(&self, state: &str) {
        let s = lock(&self.session);
        let key = match state { "paused" => "paused", "confirm" => "confirm", "handoff" => "handoff", _ => "working" };
        let label = s.labels[key].as_str().map(str::to_string).unwrap_or_else(|| match key { "paused" => "PKM paused", _ => "PKM is working" }.into());
        let (title, labels) = (s.title.clone(), s.labels.clone());
        drop(s);
        self.show_status(state, &label, &title, &labels);
    }

    fn pause(&self, event: Value) {
        {
            let mut s = lock(&self.session);
            if !s.active || s.paused {
                return;
            }
            s.paused = true;
        }
        self.interrupt.raise(Stop::Takeover);
        self.overlay.halo(None);
        self.overlay.target(None);
        self.status_text("paused");
        self.emit(event);
    }

    /// The user took over. An event without a device tells how long ago we sent input: always a few ms would mean that
    /// Windows drops our tag and the agent pauses itself.
    fn taken_over(&self, reason: &str, from: InputFrom) {
        let mut event = json!({ "event": "takeover", "reason": reason });
        if from == InputFrom::Unnamed {
            event["device"] = json!(false);
            event["sinceOwnMs"] = json!(now_ms().saturating_sub(self.last_sent.load(Ordering::SeqCst)));
        }
        self.pause(event);
    }

    fn stop(&self, reason: &str) {
        let active = lock(&self.session).active;
        if !active {
            return;
        }
        self.interrupt.raise(Stop::Stop);
        self.emit(json!({ "event": "stop", "reason": reason }));
    }

    /// The user's mouse (`from`: never ours). `over_overlay`: the pointer is on a card or the status bar (moving there to
    /// click Stop or Send now is not taking over).
    pub fn physical_mouse(&self, dx: i32, dy: i32, button_or_wheel: bool, over_overlay: bool, from: InputFrom) {
        let now = now_ms();
        // Software that nudges the mouse to keep the PC awake does not show that the user is there.
        if from == InputFrom::Device {
            self.last_physical.store(now, Ordering::SeqCst);
        }
        if over_overlay || now < self.grace_until.load(Ordering::SeqCst) {
            return;
        }
        let moved = lock(&self.watch).1.delta(dx, dy, now);
        if moved || button_or_wheel {
            self.last_physical.store(now, Ordering::SeqCst);
            self.taken_over(if button_or_wheel { "click" } else { "mouse" }, from);
        }
    }

    /// The user's key press (`from`: never ours): Esc twice stops, Ctrl+Alt+Space stops, Ctrl+Alt+P pauses or resumes
    /// (resumes only from a named keyboard); any other key takes over.
    pub fn physical_key(&self, vk: u16, ctrl: bool, alt: bool, from: InputFrom) {
        use crate::core::keys::*;
        let now = now_ms();
        self.last_physical.store(now, Ordering::SeqCst);
        if ctrl && alt && vk == VK_SPACE {
            let active = lock(&self.session).active;
            if active { self.stop("shortcut") } else { self.emit(json!({ "event": "shortcut" })) }
            return;
        }
        if ctrl && alt && vk == VK_P {
            let paused = lock(&self.session).paused;
            if !paused {
                self.taken_over("shortcut", from);
            } else if from == InputFrom::Device {
                self.emit(json!({ "event": "resume", "by": "shortcut" }));
            }
            return;
        }
        if vk == VK_ESCAPE && lock(&self.watch).0.press(now) {
            self.stop("esc-esc");
            return;
        }
        if matches!(vk, VK_SHIFT | VK_CONTROL | VK_MENU | VK_LWIN) || now < self.grace_until.load(Ordering::SeqCst) {
            return;
        }
        self.taken_over("keyboard", from);
    }

    /// A physical click on a card button or the status bar.
    pub fn overlay_click(&self, card: &str, button: &str) {
        self.last_physical.store(now_ms(), Ordering::SeqCst);
        if card == "status" {
            match button {
                "stop" => self.stop("overlay"),
                "pause" => self.pause(json!({ "event": "takeover", "reason": "overlay" })),
                "resume" => self.emit(json!({ "event": "resume", "by": "overlay" })),
                _ => {}
            }
            return;
        }
        self.emit(json!({ "event": "card", "card": card, "button": button }));
    }

    /// Windows session changes: `lock` pauses; `unlock` is only reported.
    pub fn session_event(&self, what: &str) {
        if what == "lock" {
            self.pause(json!({ "event": "lock" }));
        } else {
            self.emit(json!({ "event": what }));
        }
    }
}

fn frame_rect(m: &Mapping, r: Rect) -> Value {
    let a = m.to_frame(Point { x: r.x, y: r.y });
    json!({ "x": a.x, "y": a.y, "width": (r.width as f64 * m.scale).round() as i32, "height": (r.height as f64 * m.scale).round() as i32 })
}

fn element_json(m: &Mapping, e: &crate::core::Element) -> Value {
    let mut v = serde_json::to_value(e).unwrap_or(Value::Null);
    v["rect"] = frame_rect(m, e.rect);
    if e.password {
        if let Some(o) = v.as_object_mut() {
            o.remove("value");
        }
    }
    v
}

fn observe(shared: &Shared, p: &Value) -> Result<Value, String> {
    let max_edge = p["maxEdge"].as_u64().unwrap_or(1366).clamp(320, 2560) as usize;
    let quality = p["quality"].as_u64().unwrap_or(70) as u8;
    let mut desktop = lock(&shared.desktop);
    let screen = desktop.screen();
    let mut shot = desktop.capture()?;
    let mut hashes = frame::tile_hashes(&shot);
    // Settle: wait until the screen stops changing (two captures `settleMs` apart are equal), at most 2 s.
    let settle = p["settleMs"].as_u64().unwrap_or(0).min(1000);
    if settle > 0 {
        let until = now_ms() + 2000;
        while now_ms() < until {
            std::thread::sleep(std::time::Duration::from_millis(settle));
            let next = desktop.capture()?;
            let next_hashes = frame::tile_hashes(&next);
            let same = next_hashes == hashes;
            shot = next;
            hashes = next_hashes;
            if same {
                break;
            }
        }
    }
    let changed = frame::changed(lock(&shared.hashes).as_deref(), &hashes);
    *lock(&shared.hashes) = Some(hashes);
    // Models take images up to ~512 KiB (Copilot through VS Code): lower the quality, then the size, until it fits.
    let max_bytes = p["maxBytes"].as_u64().unwrap_or(480_000) as usize;
    let (mut rgb, mut scale) = frame::downscale(&shot, max_edge);
    let mut jpeg = frame::encode_jpeg(&rgb, quality)?;
    let mut edge = max_edge;
    for q in [55u8, 45, 40, 40, 40] {
        if jpeg.len() <= max_bytes {
            break;
        }
        if q == 40 {
            edge = edge * 3 / 4;
            (rgb, scale) = frame::downscale(&shot, edge.max(320));
        }
        jpeg = frame::encode_jpeg(&rgb, q)?;
    }
    drop(shot);
    let map = Mapping { scale, origin: Point { x: screen.x, y: screen.y } };
    *lock(&shared.mapping) = map;
    let cursor = map.to_frame(desktop.cursor());
    let foreground = desktop.foreground();
    let mut out = json!({
        "seq": shared.seq.fetch_add(1, Ordering::SeqCst) + 1, "width": rgb.width, "height": rgb.height, "scale": scale,
        "screen": { "width": screen.width, "height": screen.height }, "cursor": { "x": cursor.x, "y": cursor.y },
        "foreground": foreground, "changed": changed, "mime": "image/jpeg",
        "idleMs": now_ms().saturating_sub(shared.last_physical.load(Ordering::SeqCst)),
        "image": base64::engine::general_purpose::STANDARD.encode(&jpeg),
    });
    if let Some(tree) = p.get("uiTree").filter(|t| !t.is_null() && **t != Value::Bool(false)) {
        let max = tree["maxNodes"].as_u64().unwrap_or(150).clamp(1, 600) as usize;
        let depth = tree["depth"].as_u64().unwrap_or(12).clamp(1, 30) as usize;
        let snapshot = shared.snapshot.fetch_add(1, Ordering::SeqCst) + 1;
        let nodes: Vec<Value> = desktop.ui_tree(max, depth).iter().enumerate().map(|(i, n)| {
            let mut v = element_json(&map, &n.element);
            v["id"] = json!(format!("e{i}@s{snapshot}"));
            v["parent"] = n.parent.map(|p| json!(format!("e{p}@s{snapshot}"))).unwrap_or(Value::Null);
            v
        }).collect();
        let truncated = nodes.len() >= max;
        out["uiTree"] = json!({ "snapshot": format!("s{snapshot}"), "window": foreground.title, "nodes": nodes, "truncated": truncated });
    }
    Ok(out)
}

fn probe(shared: &Shared, p: &Value) -> Value {
    let desktop = lock(&shared.desktop);
    let map = *lock(&shared.mapping);
    let targets: Vec<Value> = p["points"].as_array().map(|a| a.iter().map(|pt| {
        let at = map.to_screen(pt["x"].as_f64().unwrap_or(-1.0), pt["y"].as_f64().unwrap_or(-1.0));
        // What counts is the window that will be there when the agent clicks, not a button of the panel.
        for _ in 0..3 {
            match shared.overlay.make_way(&[at]) {
                0 => break,
                ms => std::thread::sleep(std::time::Duration::from_millis(ms.min(1000))),
            }
        }
        let mut window = serde_json::to_value(desktop.window_at(at)).unwrap_or(Value::Null);
        if shared.overlay.hit(at) {
            window["self"] = json!(true);
        }
        json!({ "window": window, "element": desktop.element_at(at).map(|e| element_json(&map, &e)) })
    }).collect()).unwrap_or_default();
    let window = desktop.foreground();
    let mut foreground = serde_json::to_value(&window).unwrap_or(Value::Null);
    // Why the agent may not use it: after the user did a step, PKM looks whether the way is free.
    let s = lock(&shared.session);
    if let Some(why) = crate::core::policy::refusal(&window, &s.blocked, &s.allowed).or_else(|| crate::core::policy::outside(&window, &s.only)) {
        foreground["refused"] = json!(why);
    }
    drop(s);
    json!({ "targets": targets, "focused": desktop.focused().map(|e| element_json(&map, &e)), "foreground": foreground })
}

fn act(shared: Arc<Shared>, id: Value, p: Value) {
    if shared.busy.swap(true, Ordering::SeqCst) {
        shared.emit(json!({ "id": id, "ok": false, "error": "busy: another batch is running" }));
        return;
    }
    std::thread::spawn(move || {
        let reply = report::guard(|| {
            let (blocked, allowed, only, active, paused) = {
                let s = lock(&shared.session);
                (s.blocked.clone(), s.allowed.clone(), s.only.clone(), s.active, s.paused)
            };
            if !active {
                return json!({ "status": "paused", "reason": "no session", "results": [] });
            }
            if paused {
                return json!({ "status": "paused", "reason": "paused", "results": [] });
            }
            let actions: Vec<Value> = p["actions"].as_array().cloned().unwrap_or_default();
            let speed = p["speed"].as_str().and_then(Speed::parse).unwrap_or_else(|| shared.speed());
            let map = *lock(&shared.mapping);
            let overlay = &shared.overlay;
            for a in actions.iter().filter(|a| a["type"] == "annotate") {
                let at = map.to_screen(a["x"].as_f64().unwrap_or(0.0), a["y"].as_f64().unwrap_or(0.0));
                overlay.annotate(a["shape"].as_str().unwrap_or("circle"), at, a["text"].as_str().unwrap_or(""), a["ttlMs"].as_u64().unwrap_or(4000));
            }
            let ctx = engine::Context { speed, blocked: &blocked, allowed: &allowed, only: &only, interrupt: &shared.interrupt, map,
                on_move: &|pt| overlay.halo(Some(pt)), on_target: &|r| overlay.target(r), make_way: &|targets| overlay.make_way(targets),
                sleep: &|ms| std::thread::sleep(std::time::Duration::from_millis(ms)) };
            let outcome = {
                let mut desktop = lock(&shared.desktop);
                engine::run(desktop.as_mut(), &actions, &ctx)
            };
            json!({ "status": outcome.status, "results": outcome.results, "reason": outcome.reason,
                "handoff": outcome.handoff.map(|(kind, reason, w)| json!({ "kind": kind, "reason": reason, "window": w.map(|w| json!({ "app": w.app, "title": w.title })) })) })
        });
        if reply.is_err() {
            shared.release_held();
        }
        shared.overlay.halo(None);
        shared.overlay.target(None);
        shared.busy.store(false, Ordering::SeqCst);
        shared.emit(match reply {
            Ok(result) => json!({ "id": id, "ok": true, "result": result }),
            Err(e) => json!({ "id": id, "ok": false, "error": format!("internal error in the desktop helper: {e}") }),
        });
    });
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array().map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect()).unwrap_or_default()
}

/// Handle one request; `None` when the reply is sent later (act).
fn handle(shared: &Arc<Shared>, op: &str, p: &Value, id: &Value) -> Option<Result<Value, String>> {
    Some(match op {
        "hello" => {
            let desktop = lock(&shared.desktop);
            let screen = desktop.screen();
            let (interactive, reason) = match &shared.unwatched {
                Some(why) => (false, Some(format!("PKM cannot watch your mouse and keyboard here, so you could not take over: {why}"))),
                None => interactive(shared.backend),
            };
            Ok(json!({ "version": VERSION, "backend": shared.backend, "platform": std::env::consts::OS, "interactive": interactive, "reason": reason,
                "displays": [{ "id": "primary", "x": screen.x, "y": screen.y, "width": screen.width, "height": screen.height, "scale": 1, "primary": true }],
                "features": { "stream": false, "uiTree": true, "overlay": shared.backend == "win", "elementTargets": true, "speed": true } }))
        }
        "session.begin" => {
            let only = strings(&p["only"]);
            let limit = only.len();
            {
                let mut s = lock(&shared.session);
                *s = Session { active: true, paused: false, handed: false, blocked: strings(&p["blocked"]), allowed: strings(&p["allowed"]), only,
                    speed: p["speed"].as_str().and_then(Speed::parse), labels: p["labels"].clone(),
                    title: p["title"].as_str().unwrap_or("").chars().take(120).collect() };
            }
            shared.interrupt.clear();
            *lock(&shared.hashes) = None;
            shared.last_physical.store(now_ms(), Ordering::SeqCst);
            shared.grace_until.store(now_ms() + GRACE_MS, Ordering::SeqCst);
            shared.status_text("working");
            // The plugin checks that the whole limit arrived: a helper that would not enforce it must not run the task.
            Ok(json!({ "active": true, "only": limit }))
        }
        "overlay" => {
            let state = p["state"].as_str().unwrap_or("working");
            match p["text"].as_str() {
                Some(text) => {
                    let labels = lock(&shared.session).labels.clone();
                    shared.show_status(state, text, "", &labels);
                }
                None => shared.status_text(state),
            }
            Ok(json!({ "shown": true }))
        }
        // After `off` a late one must not bring the panel back.
        "panel" if !shared.shown.load(Ordering::SeqCst) => Err("the panel belongs to a session, and none is shown now".into()),
        "panel" => shared.overlay.panel(&json!({ "stop": p["stop"], "title": p["title"], "steps": p["steps"] })).map(|()| json!({ "shown": true })),
        "card" => shared.overlay.card(p).map(|()| json!({ "shown": true })),
        "check" => shared.overlay.check(p).map(|()| json!({ "drawn": true })),
        "card.hide" => {
            shared.overlay.hide_card(p["card"].as_str().unwrap_or(""));
            Ok(json!({ "hidden": true }))
        }
        "observe" | "probe" if lock(&shared.session).handed => Err("handed-over: the user has the computer now; PKM does not look until they are done".into()),
        "observe" => {
            if shared.busy.load(Ordering::SeqCst) {
                return Some(Err("busy: a batch is running".into()));
            }
            observe(shared, p)
        }
        "probe" => Ok(probe(shared, p)),
        "act" => {
            act(shared.clone(), id.clone(), p.clone());
            return None;
        }
        "control" => {
            match p["action"].as_str().unwrap_or("") {
                "pause" => {
                    shared.pause(json!({ "event": "paused", "by": "pkm" }));
                    shared.interrupt.raise(Stop::Pause);
                }
                // Before the user is asked to do or answer something. No event: PKM asked for it.
                "handoff" => {
                    {
                        let mut s = lock(&shared.session);
                        (s.paused, s.handed) = (true, true);
                    }
                    shared.interrupt.raise(Stop::Pause);
                    shared.overlay.halo(None);
                    shared.overlay.target(None);
                    shared.status_text("handoff");
                }
                "resume" => {
                    {
                        let mut s = lock(&shared.session);
                        (s.paused, s.handed) = (false, false);
                    }
                    shared.grace_until.store(now_ms() + GRACE_MS, Ordering::SeqCst);
                    shared.interrupt.clear();
                    shared.status_text("working");
                }
                "stop" => shared.interrupt.raise(Stop::Stop),
                "speed" => lock(&shared.session).speed = p["value"].as_str().and_then(Speed::parse),
                other => return Some(Err(format!("unknown control {other}"))),
            }
            Ok(json!({ "ok": true }))
        }
        "session.end" => {
            {
                let mut s = lock(&shared.session);
                s.active = false;
                s.paused = false;
                s.handed = false;
            }
            shared.quit();
            Ok(json!({ "ended": true }))
        }
        "sim.physical" if shared.backend == "sim" => {
            use crate::core::keys::{VK_ESCAPE, VK_SPACE};
            // Tests act at once after Allow; `respectGrace` keeps the grace period to test it.
            if p["respectGrace"] != true {
                shared.grace_until.store(0, Ordering::SeqCst);
            }
            let from = InputFrom::raw(p["device"] != false, false, Default::default());
            match p["kind"].as_str().unwrap_or("mouse") {
                "mouse" => shared.physical_mouse(p["dx"].as_i64().unwrap_or(40) as i32, 0, false, false, from),
                "esc" => {
                    shared.physical_key(VK_ESCAPE, false, false, from);
                    shared.physical_key(VK_ESCAPE, false, false, from);
                }
                "shortcut" => shared.physical_key(VK_SPACE, true, true, from),
                "resume" => shared.physical_key(crate::core::keys::VK_P, true, true, from),
                "card" => shared.overlay_click(p["card"].as_str().unwrap_or(""), p["button"].as_str().unwrap_or("")),
                "key" => shared.physical_key(b'A' as u16, false, false, from),
                "lock" => shared.session_event("lock"),
                other => return Some(Err(format!("unknown physical input {other}"))),
            }
            Ok(json!({ "ok": true }))
        }
        "sim.scene" if shared.backend == "sim" => {
            let mut desktop = lock(&shared.desktop);
            sim_scene(desktop.as_mut(), p)
        }
        "sim.state" if shared.backend == "sim" => {
            let mut desktop = lock(&shared.desktop);
            let (log, looks) = desktop.as_sim().map(|s| (s.log.clone(), s.looks.get())).unwrap_or_default();
            Ok(json!({ "overlay": shared.overlay.snapshot(), "log": log, "looks": looks, "busy": shared.busy.load(Ordering::SeqCst) }))
        }
        "sim.fault" if shared.backend == "sim" => match p["kind"].as_str().unwrap_or("") {
            "exit" => {
                report::stderr(p["stderr"].as_str().unwrap_or(""));
                std::process::exit(p["code"].as_i64().unwrap_or(1) as i32);
            }
            _ => panic!("a test asked for this"),
        },
        "exit" => {
            shared.quit();
            shared.emit(json!({ "id": id, "ok": true, "result": { "exiting": true } }));
            std::process::exit(0);
        }
        other => Err(format!("unknown op {other}")),
    })
}

/// The fake desktop with test scenes.
struct SimBox(crate::core::sim::SimDesktop);

impl Desktop for SimBox {
    fn screen(&self) -> Rect { self.0.screen() }
    fn capture(&mut self) -> Result<frame::Bgra, String> { self.0.capture() }
    fn cursor(&self) -> Point { self.0.cursor() }
    fn foreground(&self) -> crate::core::WindowInfo { self.0.foreground() }
    fn window_at(&self, p: Point) -> crate::core::WindowInfo { self.0.window_at(p) }
    fn element_at(&self, p: Point) -> Option<crate::core::Element> { self.0.element_at(p) }
    fn focused(&self) -> Option<crate::core::Element> { self.0.focused() }
    fn ui_tree(&self, m: usize, d: usize) -> Vec<crate::core::Node> { self.0.ui_tree(m, d) }
    fn move_to(&mut self, p: Point) { self.0.move_to(p) }
    fn button(&mut self, b: crate::core::Button, down: bool) {
        held::note(Held::Button(b), down);
        self.0.button(b, down)
    }
    fn wheel(&mut self, dx: i32, dy: i32) { self.0.wheel(dx, dy) }
    fn key(&mut self, k: crate::core::keys::Key, down: bool) -> Result<(), String> {
        held::note(Held::Key(k), down);
        self.0.key(k, down)
    }
    fn text(&mut self, t: &str) { self.0.text(t) }
    fn find_windows(&self, app: &str) -> Vec<(isize, crate::core::WindowInfo)> { self.0.find_windows(app) }
    fn raise(&mut self, window: isize) -> Result<(), String> { self.0.raise(window) }
    fn as_sim(&mut self) -> Option<&mut crate::core::sim::SimDesktop> { Some(&mut self.0) }
}

fn sim_scene(desktop: &mut dyn Desktop, p: &Value) -> Result<Value, String> {
    let sim = desktop.as_sim().ok_or("not the fake desktop")?;
    let show = p["show"].as_str().unwrap_or("");
    match show {
        "browser" => sim.show_browser(),
        "cover-corner" => sim.cover_corner_after(p["after"].as_u64().unwrap_or(0) as usize),
        "steal-focus" => sim.steal_focus_after(p["after"].as_u64().unwrap_or(0) as usize),
        "file-dialogs" => sim.show_file_dialogs(),
        "taskbar" => sim.show_taskbar(),
        "password" => sim.show_password_dialog(),
        "uac" => sim.show_uac(),
        "secure" => sim.secure = true,
        // The user finished: the window in front is gone, or the secure screen.
        "done" if sim.secure => sim.secure = false,
        "done" => sim.close_front(),
        other => return Err(format!("unknown scene {other}")),
    }
    Ok(json!({ "shown": show }))
}

/// Whether this process can see and drive the user's desktop.
fn interactive(backend: &str) -> (bool, Option<String>) {
    #[cfg(windows)]
    if backend == "win" {
        return win::interactive();
    }
    let _ = backend;
    (true, None)
}

/// Another program in the same file: reads and answers one Teams chat (core/teams.rs), and has no way to do anything else.
fn teams(chat: &str, backend: &str, requests: mpsc::Receiver<String>) {
    let mut sim = (backend == "sim").then(core::teams_sim::Sim::new);
    #[cfg(windows)]
    let mut real = win::teams::RealTeams::default();
    let mut session = core::teams::Session::new(chat);
    println!("{}", json!({ "event": "ready", "version": VERSION, "backend": backend }));
    for line in requests {
        let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
        let op = msg["op"].as_str().unwrap_or("");
        if op == "exit" {
            return;
        }
        let answer = report::guard(|| match (&mut sim, op.strip_prefix("sim.")) {
            (Some(sim), Some(op)) => sim.sim(op, &msg),
            (Some(sim), None) => session.handle(sim, op, &msg),
            #[cfg(windows)]
            (None, _) => session.handle(&mut real, op, &msg),
            #[cfg(not(windows))]
            (None, _) => Err("Teams can only be used on Windows".to_string()),
        }).unwrap_or_else(|e| Err(format!("internal error in the desktop helper: {e}")));
        println!("{}", match answer {
            Ok(result) => json!({ "id": msg["id"], "ok": true, "result": result }),
            Err(error) => json!({ "id": msg["id"], "ok": false, "error": error }),
        });
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let arg = |name: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned();
    if args.iter().any(|a| a == "--version") {
        println!("{VERSION}");
        return;
    }
    let backend: &'static str = match arg("--backend").as_deref() {
        Some("sim") => "sim",
        Some("win") => "win",
        _ if cfg!(windows) => "win",
        _ => "sim",
    };
    report::install();
    #[cfg(windows)]
    if backend == "win" {
        crash::install();
        if args.iter().any(|a| a == "--release") {
            return win::release_down();
        }
    }
    if args.iter().any(|a| a == "--release") {
        return;
    }
    let (tx, rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines() {
            match line {
                Ok(l) if l.trim().is_empty() => continue,
                Ok(l) => {
                    if tx.send(l).is_err() {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
    });
    if let Some(chat) = arg("--teams") {
        return teams(&chat, backend, rx);
    }
    let shared = match report::guard(|| build(backend)).unwrap_or_else(Err) {
        Ok(shared) => Arc::new(shared),
        Err(e) => {
            println!("{}", json!({ "event": "error", "where": "start", "error": e }));
            report::stderr(&format!("cannot use the desktop: {e}"));
            std::process::exit(EXIT_NO_DESKTOP);
        }
    };
    #[cfg(windows)]
    if backend == "win" {
        win::start(shared.clone());
    }
    shared.emit(json!({ "event": "ready", "version": VERSION, "backend": backend }));
    for line in rx {
        let msg: Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(e) => {
                shared.emit(json!({ "event": "error", "error": format!("bad request: {e}") }));
                continue;
            }
        };
        let id = msg["id"].clone();
        let op = msg["op"].as_str().unwrap_or("").to_string();
        let reply = report::guard(|| handle(&shared, &op, &msg, &id))
            .unwrap_or_else(|e| Some(Err(format!("internal error in the desktop helper: {e}"))));
        if let Some(reply) = reply {
            shared.emit(match reply {
                Ok(result) => json!({ "id": id, "ok": true, "result": result }),
                Err(error) => json!({ "id": id, "ok": false, "error": error }),
            });
        }
    }
    // stdin closed (the plugin or PKM stopped): stop at once, leave nothing pressed and nothing on screen.
    shared.quit();
    std::thread::sleep(std::time::Duration::from_millis(50));
}

fn build(backend: &'static str) -> Result<Shared, String> {
    let common = |desktop: Box<dyn Desktop>, overlay: Box<dyn Overlay>| Shared {
        out: Mutex::new(std::io::stdout()), interrupt: Arc::new(Interrupt::default()), session: Mutex::new(Session::default()),
        desktop: Mutex::new(desktop), overlay, shown: AtomicBool::new(false), busy: AtomicBool::new(false), hashes: Mutex::new(None), seq: AtomicU64::new(0),
        snapshot: AtomicU64::new(0), last_physical: AtomicU64::new(now_ms()), last_sent: AtomicU64::new(0), grace_until: AtomicU64::new(0), watch: Mutex::new((EscEsc::default(), MouseMotion::default())),
        mapping: Mutex::new(Mapping { scale: 1.0, origin: Point::default() }), backend, unwatched: None,
    };
    #[cfg(windows)]
    if backend == "win" {
        return win::build(common);
    }
    Ok(common(Box::new(SimBox(crate::core::sim::SimDesktop::scene())), Box::new(Recorded::default())))
}
