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

use crate::core::drag::UserDrag;
use crate::core::engine::{self, Mapping};
use crate::core::frame;
use crate::core::guard::{EscEsc, InputFrom, Interrupt, MouseMotion, Stop};
use crate::core::held::{self, Held};
use crate::core::motion::Speed;
use crate::core::open::{self, Shell, Verdict};
use crate::core::overlay::{Cmd, Scene, View, Win};
use crate::core::placement::{self, Placed};
use crate::core::report::{self, lock};
use crate::core::screens::{self, Ahead, Monitor, Step, Workplace};
use crate::core::{now_ms, policy, Desktop, Point, Rect, WindowInfo};
use base64::Engine as _;
use serde_json::{json, Value};
use std::io::{BufRead, Write};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
/// After Allow or Resume, the user's hand is still on the mouse: 1.5 s before movement counts as taking over.
const GRACE_MS: u64 = 1500;
/// So long after a movement of the mouse paused the agent, touching the task list still means that it was on the way there.
const REACH_MS: u64 = 4000;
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
    /// The agent is about to point at `targets`: the task list is out of the way when this returns, until `back`.
    fn make_way(&self, targets: &[Point]);
    fn back(&self);
    /// PKM opens a program: the lines on the other screens say that its window will be brought away from there.
    fn opening(&self, on: bool);
    /// The user drags the task list or a card now.
    fn held(&self) -> bool;
    /// Where the user had the task list with which screens (`{<layout>: place}`).
    fn places(&self, kept: &Value);
    /// A card `{card, title, lines, buttons: [{id, label, primary?}], deadline?}` (grant, countdown, approval, handoff,
    /// "still there?"). Physical clicks on its buttons become `{event: "card", card, button}`.
    /// Returns once the card is on the screen, or with why it is not.
    fn card(&self, card: &Value) -> Result<(), String>;
    /// Whether `card` could be drawn now, without showing it.
    fn check(&self, card: &Value) -> Result<(), String>;
    /// `*` hides every card.
    fn hide_card(&self, id: &str);
    /// The screens, and the name of the one the agent works on (empty: none yet). `pointer`: where the user's is.
    fn screens(&self, monitors: &[Monitor], agent: &str, pointer: Point);
    /// PKM's own pointer goes to `p`, where the agent acts next; the ms it takes. None: it is gone.
    fn point(&self, p: Option<Point>) -> u64;
    fn press(&self);
    fn drag(&self, p: Point);
    /// The element the agent is about to click.
    fn target(&self, r: Option<Rect>);
    fn annotate(&self, shape: &str, at: Point, text: &str, ttl_ms: u64);
    /// Whether the screen point is on one of the overlay's clickable windows (cards, the panel's buttons).
    fn hit(&self, p: Point) -> bool;
    /// Tests: a click on a choice of the card, and what is chosen now.
    fn pick(&self, _id: &str) {}
    /// Tests: the user drags the task list (`list`) or the card to a place.
    fn drag_to(&self, _what: &str, _at: Point) -> Value {
        Value::Null
    }
    fn options(&self) -> Value {
        Value::Null
    }
    fn snapshot(&self) -> Value {
        Value::Null
    }
}

/// The fake desktop's overlay: the same state as the real one, drawn nowhere, and what it was told in plain words.
#[derive(Default)]
struct Recorded {
    state: Mutex<Value>,
    view: Mutex<(View, Scene)>,
}

impl Recorded {
    fn apply(&self, cmd: Cmd) {
        let mut v = lock(&self.view);
        let scene = v.1.clone();
        v.0.apply(cmd, scene, now_ms());
    }
}

impl Overlay for Recorded {
    fn status(&self, state: &str, text: &str, title: &str, labels: &Value) {
        self.apply(Cmd::Status(state.into(), text.into(), title.into(), labels.clone()));
        let mut s = lock(&self.state);
        s["status"] = json!({ "state": state, "text": if title.is_empty() { text.to_string() } else { format!("{text} · {title}") } });
        if state == "off" {
            s["panel"] = Value::Null;
        }
    }
    fn panel(&self, content: &Value) -> Result<(), String> {
        self.apply(Cmd::Panel(content.clone()));
        lock(&self.state)["panel"] = content.clone();
        Ok(())
    }
    fn make_way(&self, targets: &[Point]) {
        let mut v = lock(&self.view);
        let scene = v.1.clone();
        v.0.make_way(targets, scene, now_ms());
    }
    fn back(&self) {
        self.apply(Cmd::Back);
    }
    fn opening(&self, on: bool) {
        self.apply(Cmd::Opening(on));
    }
    fn held(&self) -> bool {
        lock(&self.view).0.is_held()
    }
    fn places(&self, kept: &Value) {
        self.apply(Cmd::Places(kept.clone()));
    }
    fn card(&self, card: &Value) -> Result<(), String> {
        self.apply(Cmd::Card(card.clone()));
        lock(&self.state)["card"] = card.clone();
        Ok(())
    }
    fn check(&self, _card: &Value) -> Result<(), String> {
        Ok(())
    }
    fn hide_card(&self, id: &str) {
        self.apply(Cmd::HideCard(id.into()));
        let mut s = lock(&self.state);
        if id == "*" || s["card"]["card"] == id {
            s["card"] = Value::Null;
        }
    }
    fn screens(&self, monitors: &[Monitor], agent: &str, pointer: Point) {
        lock(&self.view).1 = Scene::of(monitors, agent, Some(pointer));
        self.apply(Cmd::Screen);
    }
    fn point(&self, p: Option<Point>) -> u64 {
        match p {
            Some(p) => {
                let mut v = lock(&self.view);
                let scene = v.1.clone();
                v.0.point(p, false, scene, now_ms());
            }
            None => self.apply(Cmd::NoPointer),
        }
        0
    }
    fn press(&self) {
        self.apply(Cmd::Press);
    }
    fn drag(&self, p: Point) {
        self.apply(Cmd::Drag(p));
    }
    fn target(&self, _r: Option<Rect>) {}
    fn annotate(&self, shape: &str, at: Point, text: &str, _ttl: u64) {
        lock(&self.state)["annotation"] = json!({ "shape": shape, "x": at.x, "y": at.y, "text": text });
    }
    fn hit(&self, _p: Point) -> bool {
        false
    }
    fn pick(&self, id: &str) {
        if id == "copy" {
            lock(&self.state)["clipboard"] = json!(lock(&self.view).0.copy_text());
            return self.apply(Cmd::Copied);
        }
        self.apply(Cmd::Pick(id.into()));
    }
    fn options(&self) -> Value {
        lock(&self.view).0.options()
    }
    fn drag_to(&self, what: &str, at: Point) -> Value {
        let (list, card) = { let w = lock(&self.view).0.whereabouts(); (w["panel"].clone(), w["card"].clone()) };
        let r = if what == "list" { list } else { card };
        let from = Point { x: r[0].as_i64().unwrap_or(0) as i32 + 40, y: r[1].as_i64().unwrap_or(0) as i32 + 10 };
        self.apply(Cmd::Grab(if what == "list" { Win::Panel } else { Win::Card }, from));
        self.apply(Cmd::DragTo(at));
        self.apply(Cmd::Drop(at));
        lock(&self.view).0.place_value()
    }
    fn snapshot(&self) -> Value {
        let mut s = lock(&self.state).clone();
        s["where"] = lock(&self.view).0.whereabouts();
        s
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
    /// When a mouse movement, and nothing else, paused the agent.
    moved_at: AtomicU64,
    watch: Mutex<(EscEsc, MouseMotion)>,
    /// The user puts a window of the task on another screen.
    drag: Mutex<UserDrag>,
    /// The screen it was on when they took it.
    drag_from: Mutex<String>,
    /// The last picture's mapping (its px ↔ screen px).
    mapping: Mutex<Mapping>,
    /// The window the agent worked in when the user was asked something: it comes back if they answered in PKM, which is then
    /// in front.
    working: Mutex<Option<isize>>,
    /// The screen the agent works on, and the screens when it last looked.
    workplace: Mutex<(Workplace, Vec<Monitor>)>,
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
        self.overlay.point(None);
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
        self.overlay.opening(false);
        self.overlay.point(None);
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
        let (paused, handed) = { let s = lock(&self.session); (s.paused, s.handed) };
        // Another input after the movement: they do more than reach for the task list.
        if reason != "mouse" || handed { self.moved_at.store(0, Ordering::SeqCst) } else if !paused { self.moved_at.store(now_ms(), Ordering::SeqCst) }
        self.pause(event);
    }

    /// The user dragged, opened or scrolled the task list (a physical action on it). That is no takeover: when only the
    /// way of the mouse to it paused the agent, it goes on, and the hand may leave again.
    pub fn list_touched(&self) {
        let now = now_ms();
        self.last_physical.store(now, Ordering::SeqCst);
        self.grace_until.store(now + GRACE_MS, Ordering::SeqCst);
        let paused = { let s = lock(&self.session); s.active && s.paused && !s.handed };
        let moved = self.moved_at.swap(0, Ordering::SeqCst);
        if paused && now.saturating_sub(moved) < REACH_MS {
            self.emit(json!({ "event": "resume", "by": "list" }));
        }
    }

    /// The user put the task list somewhere, or opened or closed it: PKM keeps that for these screens.
    pub fn list_placed(&self, place: Value) {
        self.emit(json!({ "event": "place", "layout": place["layout"], "place": place["place"] }));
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
        if over_overlay {
            if button_or_wheel {
                self.drag_over();
            }
            return;
        }
        if now < self.grace_until.load(Ordering::SeqCst) {
            return;
        }
        let moved = lock(&self.watch).1.delta(dx, dy, now);
        if moved || button_or_wheel {
            self.last_physical.store(now, Ordering::SeqCst);
            let running = self.runs();
            self.taken_over(if button_or_wheel { "click" } else { "mouse" }, from);
            if !button_or_wheel {
                self.note_drag(|d| d.moved(now, running));
            }
        }
    }

    /// Whether the agent has the computer now.
    fn runs(&self) -> bool {
        let s = lock(&self.session);
        s.active && !s.paused
    }

    /// A button went down or the wheel turned, before `physical_mouse` hears of it. `left`: only the left button.
    pub fn physical_press(&self, left: bool, from: InputFrom) {
        let (now, running) = (now_ms(), self.runs());
        self.note_drag(|d| d.pressed(now, left && from == InputFrom::Device, running));
    }

    fn note_drag(&self, change: impl FnOnce(&mut UserDrag)) {
        let waited = {
            let mut d = lock(&self.drag);
            let before = d.waits();
            change(&mut d);
            before && !d.waits()
        };
        if waited {
            self.emit(json!({ "event": "goes-on", "soon": false }));
        }
    }

    fn drag_over(&self) {
        self.note_drag(UserDrag::over);
    }

    /// Windows starts (`begins`) or ends to move or resize a window by its frame. Never waits for the desktop: called by the
    /// thread that watches the user's input.
    pub fn window_moves(self: &Arc<Self>, begins: bool, id: isize, info: &WindowInfo, rect: Rect, monitors: &[Monitor]) {
        let now = now_ms();
        let at = screens::of_window(monitors, rect).map(|m| m.name.clone()).unwrap_or_default();
        let ours = lock(&self.session).active && self.may(info) && lock(&self.workplace).0.belongs(id, &info.app);
        if begins {
            if lock(&self.drag).started(now, id, ours) {
                *lock(&self.drag_from) = at;
                // Right after Allow or Resume their hand does not count yet; this does.
                self.pause(json!({ "event": "takeover", "reason": "mouse" }));
            }
            return;
        }
        let elsewhere = at != *lock(&self.drag_from);
        let theirs = lock(&self.drag).ended(now, id, elsewhere);
        // By the agent's own mouse too: a task may be to put a window somewhere.
        if !ours || !theirs && !self.busy.load(Ordering::SeqCst) || !theirs && !elsewhere {
            return;
        }
        lock(&self.workplace).0.put_by_user(monitors, id, rect);
        // The frame and the list go along; their hand is on the title.
        self.overlay.screens(monitors, &at, Point { x: rect.x + 40, y: rect.y + 10 });
        if !theirs || !elsewhere {
            return;
        }
        self.emit(json!({ "event": "goes-on", "soon": true }));
        let shared = self.clone();
        std::thread::spawn(move || {
            while lock(&shared.drag).waits() {
                std::thread::sleep(std::time::Duration::from_millis(50));
                if lock(&shared.drag).quiet(now_ms()) {
                    shared.emit(json!({ "event": "resume", "by": "drag" }));
                }
            }
        });
    }

    /// The user's key press (`from`: never ours): Esc twice stops, Ctrl+Alt+Space stops, Ctrl+Alt+P pauses or resumes
    /// (resumes only from a named keyboard); any other key takes over.
    pub fn physical_key(&self, vk: u16, ctrl: bool, alt: bool, from: InputFrom) {
        use crate::core::keys::*;
        let now = now_ms();
        self.last_physical.store(now, Ordering::SeqCst);
        self.drag_over();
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

    /// Whether the task may work in this window.
    pub fn may(&self, w: &WindowInfo) -> bool {
        let s = lock(&self.session);
        !w.own && !policy::everywhere(w) && policy::refusal(w, &s.blocked, &s.allowed).is_none() && policy::outside(w, &s.only).is_none()
    }

    /// PKM asks the user something (`true`), or goes on.
    fn asking(&self, begins: bool) {
        // In use only while the agent acts, and then nobody is asked.
        let Ok(mut desktop) = self.desktop.try_lock() else { return };
        let front = desktop.front().map(|f| f.id);
        let usable = self.may(&desktop.foreground());
        let mut working = lock(&self.working);
        if begins {
            *working = front.filter(|_| usable).or(*working);
        } else if let Some(id) = working.take().filter(|id| !usable && Some(*id) != front && desktop.windows().iter().any(|(w, ..)| w == id)) {
            let _ = desktop.raise(id);
        }
    }

    /// The user had the computer until now: where they put things is right.
    fn had_by_user(&self) {
        let paused = { let s = lock(&self.session); s.active && s.paused };
        let Ok(desktop) = self.desktop.try_lock() else { return };
        if paused {
            let windows: Vec<_> = desktop.windows().into_iter().map(|(id, w, r)| (id, w.app, r)).collect();
            lock(&self.workplace).0.resumed(&desktop.monitors(), &windows, desktop.front().map(|f| f.id));
            self.arrange(desktop.as_ref());
        }
    }

    /// Tell the overlay where the screens are and which one is the agent's.
    fn arrange(&self, desktop: &dyn Desktop) {
        let monitors = desktop.monitors();
        let active = lock(&self.session).active;
        let agent = if active { lock(&self.workplace).0.current(&monitors).map(|m| m.name.clone()).unwrap_or_default() } else { String::new() };
        self.overlay.screens(&monitors, &agent, desktop.cursor());
    }

    /// The window in front, as far as the task goes, and its program.
    fn ahead(&self, desktop: &dyn Desktop) -> (Option<Ahead>, String) {
        let info = desktop.foreground();
        let front = desktop.front().map(|f| Ahead { id: f.id, rect: f.rect, movable: !policy::fixed(&info), usable: self.may(&info) });
        (front, info.app)
    }

    /// Before a look, and after the agent brought a window up: work on the task's screen and bring there what belongs to the
    /// task; go along with what cannot be moved. The screen it works on now; an error when only the user can say how to go on.
    fn follow(&self, desktop: &mut dyn Desktop) -> Result<Monitor, String> {
        let monitors = desktop.monitors();
        for _ in 0..3 {
            let (front, app) = self.ahead(desktop);
            let step = {
                let mut w = lock(&self.workplace);
                w.1 = monitors.clone();
                w.0.follow(&monitors, front, &app)
            };
            match step {
                Step::Stay => break,
                Step::Changed => {
                    self.arrange(desktop);
                    break;
                }
                Step::Bring(window) => self.bring(desktop, window),
                Step::Gone => {
                    self.arrange(desktop);
                    self.pause(json!({ "event": "takeover", "reason": "screen-gone" }));
                    return Err("screen-gone: the screen this task works on is not there any more; the user decides how it goes on".into());
                }
            }
        }
        lock(&self.workplace).0.current(&monitors).cloned().ok_or_else(|| "no screen is on".to_string())
    }

    /// PKM opened this window or needs it.
    fn uses(&self, desktop: &mut dyn Desktop, id: isize) {
        let monitors = desktop.monitors();
        let Some((_, info, rect)) = desktop.windows().into_iter().find(|(w, ..)| *w == id) else { return };
        let wants = {
            let mut w = lock(&self.workplace);
            w.0.uses(id);
            w.0.wants_home(&monitors, &Ahead { id, rect, usable: self.may(&info), movable: !policy::fixed(&info) })
        };
        if wants {
            self.bring(desktop, id);
        }
    }

    /// Brings a window of the task to its screen.
    fn bring(&self, desktop: &mut dyn Desktop, id: isize) {
        let monitors = desktop.monitors();
        // The user took over in this moment: their hand may be on this window.
        if self.interrupt.get() != Stop::None {
            return;
        }
        let Some(home) = lock(&self.workplace).0.home(&monitors).cloned() else { return };
        let moved = placement::carry(desktop, &monitors, id, &home);
        if let Err(e) = &moved {
            self.emit(json!({ "event": "warning", "warning": format!("a window could not be brought to screen {}: {e}", home.number) }));
        }
        let done = moved.is_ok();
        lock(&self.workplace).0.brought(&monitors, id, moved.ok());
        self.arrange(desktop);
        if done {
            self.emit(json!({ "event": "moved", "screen": home.number }));
        }
    }

    /// The task is over: the user's own windows go back to where they were, unless somebody touched them since. How many.
    fn put_back(&self) -> usize {
        let mut desktop = lock(&self.desktop);
        let monitors = desktop.monitors();
        let moved: Vec<(isize, Placed, Placed)> = lock(&self.workplace).0.to_put_back();
        moved.into_iter().filter(|(id, left, origin)| placement::put_back(desktop.as_mut(), &monitors, *id, *left, *origin)).count()
    }

    /// A physical click on a card button or the status bar. `options`: what is chosen on the card.
    pub fn overlay_click(&self, card: &str, button: &str, options: Value) {
        self.drag_over();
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
        let mut event = json!({ "event": "card", "card": card, "button": button });
        if options.as_object().is_some_and(|o| !o.is_empty()) {
            event["options"] = options;
        }
        self.emit(event);
    }

    /// Windows session changes: `lock` pauses; `unlock` is only reported.
    pub fn session_event(&self, what: &str) {
        self.drag_over();
        if what == "lock" {
            self.pause(json!({ "event": "lock" }));
        } else {
            self.emit(json!({ "event": what }));
        }
    }
}

fn element_json(m: &Mapping, e: &crate::core::Element) -> Value {
    let mut v = serde_json::to_value(e).unwrap_or(Value::Null);
    v["rect"] = json!(m.rect(e.rect));
    if e.password {
        if let Some(o) = v.as_object_mut() {
            o.remove("value");
        }
    }
    v
}

/// Windows on the screens, in words for the model: only names, and only of windows the task may use.
fn windows_on(monitors: &[Monitor], desktop: &dyn Desktop, may: &dyn Fn(&WindowInfo) -> bool) -> Vec<(u32, String)> {
    desktop.windows().into_iter().filter(|(_, w, _)| !w.title.is_empty() && may(w)).filter_map(|(_, w, r)| {
        let title: String = w.title.chars().take(60).collect();
        Some((screens::of_window(monitors, r)?.number, format!("{} — {title}", w.app)))
    }).collect()
}

/// `image`: what the picture shows. `{what: "none"}` no picture; `"window"` the active window with its menus; `"area"` a part
/// of the last picture (`x`, `y`, `width`, `height` in its pixels), sharper; else the whole screen the agent works on.
fn observe(shared: &Shared, p: &Value) -> Result<Value, String> {
    let image = &p["image"];
    let what = image["what"].as_str().unwrap_or("screen");
    let max_edge = image["maxEdge"].as_u64().or(p["maxEdge"].as_u64()).unwrap_or(1366).clamp(320, 2560) as usize;
    let quality = p["quality"].as_u64().unwrap_or(70) as u8;
    let began = std::time::Instant::now();
    let mut desktop = lock(&shared.desktop);
    if let Some(number) = p["screen"].as_u64() {
        let (monitors, info) = (desktop.monitors(), desktop.foreground());
        let front = desktop.front().map(|f| Ahead { id: f.id, rect: f.rect, usable: true, movable: !policy::fixed(&info) });
        lock(&shared.workplace).0.look_at(&monitors, number as u32, front)?;
        shared.arrange(desktop.as_ref());
    }
    // A user who chose an area looks at the last picture: nothing may move meanwhile.
    let screen = if lock(&shared.session).active { shared.follow(desktop.as_mut())? } else {
        screens::primary(&desktop.monitors()).cloned().ok_or("no screen is on")?
    };
    let monitors = lock(&shared.workplace).1.clone();
    let mut shot = desktop.capture(screen.bounds)?;
    let mut hashes = frame::tile_hashes(&shot);
    // Settle: wait until the screen stops changing (two captures `settleMs` apart are equal), at most 2 s.
    let settle = p["settleMs"].as_u64().unwrap_or(0).min(1000);
    if settle > 0 {
        let until = now_ms() + 2000;
        while now_ms() < until {
            std::thread::sleep(std::time::Duration::from_millis(settle));
            let next = desktop.capture(screen.bounds)?;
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
    let foreground = desktop.foreground();
    let front = desktop.front();
    let (blocked, allowed, only) = {
        let s = lock(&shared.session);
        (s.blocked.clone(), s.allowed.clone(), s.only.clone())
    };
    // A window PKM never touches: what is in it is not read, and no picture is made of it alone.
    let refused = policy::refusal(&foreground, &blocked, &allowed).or_else(|| policy::outside(&foreground, &only));
    let here = front.is_none_or(|f| screens::of_window(&monitors, f.rect).is_none_or(|m| m.name == screen.name));
    // The part of the screen the picture shows.
    let before = *lock(&shared.mapping);
    let number = |k: &str| image[k].as_f64().unwrap_or(0.0);
    let region = match what {
        "window" => front.filter(|_| here).map(|f| Rect { x: f.area.x - 8, y: f.area.y - 8, width: f.area.width + 16, height: f.area.height + 16 }),
        "area" => {
            let (a, b) = (before.to_screen(number("x"), number("y")), before.to_screen(number("x") + number("width"), number("y") + number("height")));
            Some(Rect { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y })
        }
        _ => None,
    }.and_then(|r| screen.bounds.intersect(r)).filter(|r| r.width >= 16 && r.height >= 16).unwrap_or(screen.bounds);
    let mut map = before;
    let mut picture = None;
    if what != "none" && !(what == "window" && refused.is_some()) {
        let part = shot.crop(Rect { x: region.x - screen.bounds.x, y: region.y - screen.bounds.y, ..region }).ok_or("the picture would be empty")?;
        // Models take images up to ~512 KiB (Copilot through VS Code): lower the quality, then the size, until it fits.
        let max_bytes = p["maxBytes"].as_u64().unwrap_or(480_000) as usize;
        let (mut rgb, _) = frame::downscale(&part, max_edge);
        let mut jpeg = frame::encode_jpeg(&rgb, quality)?;
        let mut edge = max_edge;
        for q in [55u8, 45, 40, 40, 40] {
            if jpeg.len() <= max_bytes {
                break;
            }
            if q == 40 {
                edge = edge * 3 / 4;
                (rgb, _) = frame::downscale(&part, edge.max(320));
            }
            jpeg = frame::encode_jpeg(&rgb, q)?;
        }
        map = Mapping { region, width: rgb.width as i32, height: rgb.height as i32 };
        *lock(&shared.mapping) = map;
        picture = Some(jpeg);
    }
    drop(shot);
    let cursor = map.to_frame(desktop.cursor());
    let mut out = json!({
        "seq": shared.seq.fetch_add(1, Ordering::SeqCst) + 1, "width": map.width, "height": map.height, "scale": map.scale(),
        "screen": { "number": screen.number, "width": screen.bounds.width, "height": screen.bounds.height }, "cursor": { "x": cursor.x, "y": cursor.y },
        "foreground": foreground, "changed": changed, "mime": "image/jpeg",
        "tookMs": began.elapsed().as_millis() as u64, "idleMs": now_ms().saturating_sub(shared.last_physical.load(Ordering::SeqCst)),
    });
    if let Some(why) = &refused {
        out["foreground"]["refused"] = json!(why);
    }
    if let Some(jpeg) = picture {
        out["image"] = json!(base64::engine::general_purpose::STANDARD.encode(&jpeg));
    }
    if monitors.len() > 1 {
        let may = |w: &WindowInfo| !w.own && policy::refusal(w, &blocked, &allowed).is_none() && policy::outside(w, &only).is_none();
        let windows = windows_on(&monitors, desktop.as_ref(), &may);
        let mut list = screens::list(&monitors, Some(&screen.name));
        for (entry, m) in list.iter_mut().zip(&monitors) {
            entry["windows"] = windows.iter().filter(|(n, _)| *n == m.number).map(|(_, w)| w.as_str()).take(6).collect();
        }
        out["screens"] = json!(list);
    }
    if !here {
        // In front, but on a screen the agent does not work on: what is in it is not read.
        out["elsewhere"] = json!(front.and_then(|f| screens::of_window(&monitors, f.rect)).map(|m| m.number));
    }
    if let Some(tree) = p.get("uiTree").filter(|t| !t.is_null() && **t != Value::Bool(false)) {
        let max = tree["maxNodes"].as_u64().unwrap_or(150).clamp(1, 600) as usize;
        let depth = tree["depth"].as_u64().unwrap_or(12).clamp(1, 30) as usize;
        let snapshot = shared.snapshot.fetch_add(1, Ordering::SeqCst) + 1;
        let window = front.map(|f| f.area);
        let nodes: Vec<Value> = if here && refused.is_none() { desktop.ui_tree(max, depth) } else { Vec::new() }.iter().enumerate().map(|(i, n)| {
            let mut v = element_json(&map, &n.element);
            v["id"] = json!(format!("e{i}@s{snapshot}"));
            v["parent"] = n.parent.map(|p| json!(format!("e{p}@s{snapshot}"))).unwrap_or(Value::Null);
            // Where to point at it, exactly: the middle of what shows of it (a long document reaches beyond its window).
            let at = window.and_then(|w| w.intersect(n.element.rect)).unwrap_or(n.element.rect).center();
            v["at"] = json!({ "x": at.x, "y": at.y });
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
        let at = engine::point_of(&map, pt).unwrap_or(Point { x: i32::MIN / 4, y: i32::MIN / 4 });
        // What counts is the window that will be there when the agent clicks, not a button of the panel.
        shared.overlay.make_way(&[at]);
        let mut window = serde_json::to_value(desktop.window_at(at)).unwrap_or(Value::Null);
        if shared.overlay.hit(at) {
            window["self"] = json!(true);
        }
        json!({ "window": window, "element": desktop.element_at(at).map(|e| element_json(&map, &e)) })
    }).collect()).unwrap_or_default();
    shared.overlay.back();
    let window = desktop.foreground();
    let mut foreground = serde_json::to_value(&window).unwrap_or(Value::Null);
    // Why the agent may not use it: after the user did a step, PKM looks whether the way is free.
    let s = lock(&shared.session);
    if let Some(why) = policy::refusal(&window, &s.blocked, &s.allowed).or_else(|| policy::outside(&window, &s.only)) {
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
            // Waiting and opening bring nothing to the front that was not asked for.
            let hands = actions.iter().any(|a| !matches!(a["type"].as_str().unwrap_or(""), "wait" | "annotate" | "annotate_clear" | "open" | "focus_app" | "handoff"));
            let (monitors, within, home) = {
                let mut w = lock(&shared.workplace);
                if hands {
                    w.0.acts();
                }
                (w.1.clone(), w.0.chosen(&w.1).map(|m| m.bounds), w.0.home(&w.1).map(|m| m.bounds))
            };
            let overlay = &shared.overlay;
            for a in actions.iter().filter(|a| a["type"] == "annotate") {
                let at = engine::point_of(&map, a).unwrap_or_default();
                overlay.annotate(a["shape"].as_str().unwrap_or("circle"), at, a["text"].as_str().unwrap_or(""), a["ttlMs"].as_u64().unwrap_or(4000));
            }
            let ctx = engine::Context { speed, blocked: &blocked, allowed: &allowed, only: &only, interrupt: &shared.interrupt, map, screens: &monitors, within,
                point: &|pt| overlay.point(Some(pt)), on_drag: &|pt| overlay.drag(pt), on_press: &|| overlay.press(), on_target: &|r| overlay.target(r),
                home, opening: &|app, before| { lock(&shared.workplace).0.opening(app, before); overlay.opening(true) },
                bring: &|desktop, id| shared.uses(desktop, id), arrived: &|desktop| drop(shared.follow(desktop)), make_way: &|targets| overlay.make_way(targets), held: &|| overlay.held(),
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
        shared.overlay.target(None);
        shared.overlay.opening(false);
        shared.overlay.back();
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
            shared.arrange(desktop.as_ref());
            let (interactive, reason) = match &shared.unwatched {
                Some(why) => (false, Some(format!("PKM cannot watch your mouse and keyboard here, so you could not take over: {why}"))),
                None => interactive(shared.backend),
            };
            Ok(json!({ "version": VERSION, "backend": shared.backend, "platform": std::env::consts::OS, "interactive": interactive, "reason": reason,
                "displays": screens::list(&desktop.monitors(), None),
                "features": { "stream": false, "screens": true, "uiTree": true, "overlay": shared.backend == "win", "elementTargets": true, "speed": true } }))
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
            if p["places"].is_object() {
                shared.overlay.places(&p["places"]);
            }
            {
                let desktop = lock(&shared.desktop);
                begin_on(shared, desktop.as_ref(), p["screen"].as_u64().map(|n| n as u32));
            }
            shared.interrupt.clear();
            *lock(&shared.working) = None;
            *lock(&shared.drag) = UserDrag::default();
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
        "panel" => shared.overlay.panel(&json!({ "stop": p["stop"], "title": p["title"], "usage": p["usage"], "steps": p["steps"] })).map(|()| json!({ "shown": true })),
        "card" => {
            // Where the user's pointer is now. The desktop is in use only while the agent acts, and then nobody is asked.
            if let Ok(desktop) = shared.desktop.try_lock() {
                shared.arrange(desktop.as_ref());
            }
            shared.overlay.card(p).map(|()| json!({ "shown": true }))
        }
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
        // What an `open` would start, before the user is asked or it is done.
        "open.check" => {
            let desktop = lock(&shared.desktop);
            let s = lock(&shared.session);
            let what = open::decide(p, desktop.as_ref(), &s.blocked, &s.allowed, &s.only);
            let (level, why) = match what.verdict { Verdict::Yes => ("ok", None), Verdict::Review(why) => ("review", Some(why)), Verdict::No(why) => ("refused", Some(why)) };
            Ok(json!({ "level": level, "why": why, "app": what.app, "shown": what.shown }))
        }
        "act" => {
            act(shared.clone(), id.clone(), p.clone());
            return None;
        }
        "control" => {
            match p["action"].as_str().unwrap_or("") {
                "pause" => {
                    shared.drag_over();
                    shared.asking(true);
                    shared.pause(json!({ "event": "paused", "by": "pkm" }));
                    shared.interrupt.raise(Stop::Pause);
                }
                // Before the user is asked to do or answer something. No event: PKM asked for it.
                "handoff" => {
                    shared.drag_over();
                    shared.asking(true);
                    {
                        let mut s = lock(&shared.session);
                        (s.paused, s.handed) = (true, true);
                    }
                    shared.interrupt.raise(Stop::Pause);
                    shared.overlay.point(None);
                    shared.overlay.target(None);
                    shared.status_text("handoff");
                }
                "resume" => {
                    lock(&shared.drag).over();
                    shared.had_by_user();
                    {
                        let mut s = lock(&shared.session);
                        (s.paused, s.handed) = (false, false);
                    }
                    shared.grace_until.store(now_ms() + GRACE_MS, Ordering::SeqCst);
                    shared.interrupt.clear();
                    shared.asking(false);
                    shared.status_text("working");
                }
                "stop" => shared.interrupt.raise(Stop::Stop),
                "speed" => lock(&shared.session).speed = p["value"].as_str().and_then(Speed::parse),
                other => return Some(Err(format!("unknown control {other}"))),
            }
            Ok(json!({ "ok": true }))
        }
        "session.end" => {
            lock(&shared.drag).over();
            // `putBack`: PKM's own end of the task. After an emergency stop nothing on the screen moves any more, nor while the
            // user has the computer.
            let back = p["putBack"] == true && { let s = lock(&shared.session); s.active && (!s.paused || s.handed) };
            {
                let mut s = lock(&shared.session);
                s.active = false;
                s.paused = false;
                s.handed = false;
            }
            shared.quit();
            let back = if back { shared.put_back() } else { 0 };
            Ok(json!({ "ended": true, "putBack": back }))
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
                "card" => match p["button"].as_str().unwrap_or("") {
                    choice if choice == "copy" || choice.starts_with("option:") || choice.starts_with("scroll:") => shared.overlay.pick(choice),
                    button => shared.overlay_click(p["card"].as_str().unwrap_or(""), button, shared.overlay.options()),
                },
                "press" => {
                    shared.physical_press(true, from);
                    shared.physical_mouse(0, 0, true, false, from);
                }
                "key" => shared.physical_key(b'A' as u16, false, false, from),
                "drag" => {
                    let (what, at) = (p["what"].as_str().unwrap_or("list"), Point { x: p["x"].as_i64().unwrap_or(0) as i32, y: p["y"].as_i64().unwrap_or(0) as i32 });
                    let place = shared.overlay.drag_to(what, at);
                    if what == "list" { shared.list_placed(place); }
                    shared.list_touched();
                }
                // The user takes a window by its title: the way there, the press, Windows' two events, and where they let go.
                "window" => {
                    if p["reach"] != false {
                        shared.physical_mouse(40, 0, false, false, from);
                    }
                    shared.physical_press(true, from);
                    shared.physical_mouse(0, 0, true, false, from);
                    let (app, to) = (p["app"].as_str().unwrap_or("").to_string(), (p["x"].as_i64().unwrap_or(0) as i32, p["y"].as_i64().unwrap_or(0) as i32));
                    let find = |d: &dyn Desktop| d.windows().into_iter().find(|(_, w, _)| w.app.eq_ignore_ascii_case(&app));
                    let (monitors, Some((id, info, rect))) = ({ let d = lock(&shared.desktop); (d.monitors(), find(d.as_ref())) }) else { return Some(Err(format!("no window of {app}"))) };
                    shared.window_moves(true, id, &info, rect, &monitors);
                    if let Some(sim) = lock(&shared.desktop).as_sim() {
                        sim.place(&app, to.0, to.1);
                    }
                    shared.physical_mouse(400, 0, false, false, from);
                    shared.window_moves(false, id, &info, Rect { x: to.0, y: to.1, ..rect }, &monitors);
                }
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
            let (log, looks, captured) = desktop.as_sim().map(|s| (s.log.clone(), s.looks.get(), s.captured.clone())).unwrap_or_default();
            let windows: Vec<Value> = desktop.windows().into_iter().map(|(_, w, r)| json!({ "app": w.app, "at": [r.x, r.y, r.width, r.height] })).collect();
            Ok(json!({ "overlay": shared.overlay.snapshot(), "windows": windows, "log": log, "looks": looks, "captured": captured, "busy": shared.busy.load(Ordering::SeqCst) }))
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
    fn monitors(&self) -> Vec<Monitor> { self.0.monitors() }
    fn capture(&mut self, area: Rect) -> Result<frame::Bgra, String> { self.0.capture(area) }
    fn front(&self) -> Option<crate::core::Front> { self.0.front() }
    fn windows(&self) -> Vec<(isize, WindowInfo, Rect)> { self.0.windows() }
    fn placed(&self, window: isize) -> Option<Placed> { self.0.placed(window) }
    fn set_place(&mut self, window: isize, to: Rect, size: bool) -> Result<Rect, String> { self.0.set_place(window, to, size) }
    fn set_maximized(&mut self, window: isize, on: bool) -> Result<(), String> { self.0.set_maximized(window, on) }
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
    fn start(&mut self, file: &str, argument: Option<&str>) -> Result<(), String> { self.0.start(file, argument) }
    fn as_sim(&mut self) -> Option<&mut crate::core::sim::SimDesktop> { Some(&mut self.0) }
}

impl Shell for SimBox {
    fn program(&self, exe: &str) -> Option<String> { self.0.program(exe) }
    fn handler(&self, kind: &str) -> Option<String> { self.0.handler(kind) }
    fn is_folder(&self, path: &str) -> Option<bool> { self.0.is_folder(path) }
    fn installed(&self, path: &str) -> bool { self.0.installed(path) }
}

/// Where a task works: the screen the user chose, else the one where they clicked Allow (their mouse is still there).
fn begin_on(shared: &Shared, desktop: &dyn Desktop, chosen: Option<u32>) {
    let monitors = desktop.monitors();
    let front = desktop.front();
    let ahead = front.map(|f| Ahead { id: f.id, rect: f.rect, usable: true, movable: true });
    let windows = desktop.windows().into_iter().map(|(id, ..)| id).chain(front.map(|f| f.id)).collect();
    *lock(&shared.workplace) = (Workplace::begin(&monitors, chosen, screens::at(&monitors, desktop.cursor()), ahead, windows), monitors.clone());
    shared.arrange(desktop);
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
        "vscode" => sim.show_vscode(),
        "secure" => sim.secure = true,
        // Screens as `[{name, x, y, width, height, scale}]`; a window or the pointer somewhere; a screen unplugged.
        "screens" => {
            let n = |v: &Value, k: &str| v[k].as_i64().unwrap_or(0) as i32;
            sim.monitors = screens::numbered(p["screens"].as_array().into_iter().flatten().map(|m| {
                let bounds = Rect { x: n(m, "x"), y: n(m, "y"), width: n(m, "width"), height: n(m, "height") };
                Monitor { name: m["name"].as_str().unwrap_or("sim").into(), number: 0, bounds, work: bounds, scale: m["scale"].as_f64().unwrap_or(1.0), primary: bounds.x == 0 && bounds.y == 0 }
            }).collect());
        }
        "window" => sim.place(p["app"].as_str().unwrap_or(""), p["x"].as_i64().unwrap_or(0) as i32, p["y"].as_i64().unwrap_or(0) as i32),
        // Where the next programs open their windows.
        "opens" => sim.opens_at = Some(Point { x: p["x"].as_i64().unwrap_or(0) as i32, y: p["y"].as_i64().unwrap_or(0) as i32 }),
        "fixed" => sim.fixed.push(p["app"].as_str().unwrap_or("").into()),
        "pointer" => sim.cursor = Point { x: p["x"].as_i64().unwrap_or(0) as i32, y: p["y"].as_i64().unwrap_or(0) as i32 },
        "unplug" => sim.unplug(p["number"].as_u64().unwrap_or(0) as u32),
        "tree" => sim.set_tree(p["app"].as_str().unwrap_or(""), p["elements"].as_u64().map(|n| n as usize)),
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
        snapshot: AtomicU64::new(0), last_physical: AtomicU64::new(now_ms()), last_sent: AtomicU64::new(0), grace_until: AtomicU64::new(0), moved_at: AtomicU64::new(0), watch: Mutex::new((EscEsc::default(), MouseMotion::default())), drag: Mutex::default(), drag_from: Mutex::default(),
        mapping: Mutex::new(Mapping::default()), working: Mutex::new(None), workplace: Mutex::default(), backend, unwatched: None,
    };
    #[cfg(windows)]
    if backend == "win" {
        return win::build(common);
    }
    Ok(common(Box::new(SimBox(crate::core::sim::SimDesktop::scene())), Box::new(Recorded::default())))
}
