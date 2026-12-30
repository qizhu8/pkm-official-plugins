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
mod own;
mod change;
mod tries;
#[cfg(windows)]
mod crash;
#[cfg(windows)]
mod win;

use crate::core::engine::{self, Mapping};
use crate::core::frame;
use crate::core::hands::{SimTarget, Target, Test};
use crate::core::sim::TEST_APP;
use crate::core::guard::{EscEsc, InputFrom, Interrupt, Stop};
use crate::core::held::{self, Held};
use crate::core::mark::{self, Act};
use crate::core::motion::Speed;
use crate::core::open::{self, Shell, Verdict};
use crate::core::overlay::{Cmd, Scene, View, Win};
use crate::core::placement::{self, Placed};
use crate::core::report::{self, lock};
use crate::core::screens::{self, Ahead, Monitor, Step, Workplace};
use crate::core::user::{Change, User};
use crate::core::{now_ms, policy, Desktop, Point, Rect, WindowInfo};
use base64::Engine as _;
use serde_json::{json, Value};
use std::io::{BufRead, Write};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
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
    fn picture(&self, picture: Option<crate::core::ink::Picture>) -> Result<(), String>;
    /// Where the page of a job is on the screen.
    fn page(&self, at: Option<Rect>);
    /// Where the list really is now: `{screen, at: [x, y, width, height], look, shown}`; `why` when nobody can see it.
    fn listed(&self) -> Value;
    fn make_way(&self, targets: &[Point]);
    fn back(&self);
    /// PKM opens a program: the lines on the other screens say that its window will be brought away from there.
    fn opening(&self, on: bool);
    /// The user drags the task list or a card now.
    fn held(&self) -> bool;
    /// PKM works in Real Browser: no frame around a screen, and no line that says it works here.
    fn quiet(&self, on: bool);
    /// Where the user had the task list with which screens (`{<layout>: place}`).
    fn places(&self, kept: &Value);
    /// A card `{card, title, lines, buttons: [{id, label, primary?}], deadline?}` (grant, countdown, approval, handoff,
    /// "still there?"). Physical clicks on its buttons become `{event: "card", card, button}`.
    /// Returns once the card is on the screen, or with why it is not.
    fn card(&self, card: &Value) -> Result<(), String>;
    /// Whether `card` could be drawn now, without showing it.
    fn check(&self, card: &Value) -> Result<(), String>;
    fn deadline(&self, id: &str, at: Option<u64>);
    /// `*` hides every card.
    fn hide_card(&self, id: &str);
    /// The screens, and the name of the one the agent works on (empty: none yet). `pointer`: where the user's is.
    fn screens(&self, monitors: &[Monitor], agent: &str, pointer: Point);
    /// PKM's own pointer goes to `p`, where the agent acts next; the ms it takes. None: it is gone.
    fn point(&self, p: Option<Point>, most: Option<u64>) -> u64;
    /// What it does there, or in the field it types in, for so many ms.
    fn act(&self, act: Act, ms: u64);
    fn drag(&self, p: Point);
    /// The element the agent is about to click.
    fn target(&self, r: Option<Rect>);
    /// Windows' own notification with its short sound; none: it goes. A click on it becomes `{event: "notify", note}`.
    fn notify(&self, note: Option<(&str, &str, &str)>) -> Result<(), String>;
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

/// From `View::whereabouts`: only what is about the list.
pub fn listed(all: &Value) -> Value {
    let at = &all["panel"];
    if at.is_null() { json!({ "shown": false, "why": "there is no list now" }) } else { json!({ "shown": all["look"] != "Strip", "screen": all["screen"], "at": at, "look": all["look"].as_str().unwrap_or("").to_lowercase() }) }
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
    fn picture(&self, picture: Option<crate::core::ink::Picture>) -> Result<(), String> {
        lock(&self.state)["picture"] = picture.as_ref().map(|p| json!([p.width, p.height])).unwrap_or(Value::Null);
        self.apply(Cmd::Picture(picture.map(Arc::new)));
        Ok(())
    }
    fn page(&self, at: Option<Rect>) {
        self.apply(Cmd::Page(at));
    }
    fn listed(&self) -> Value {
        listed(&lock(&self.view).0.whereabouts())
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
    fn quiet(&self, on: bool) {
        self.apply(Cmd::Quiet(on));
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
    fn deadline(&self, id: &str, at: Option<u64>) {
        self.apply(Cmd::Deadline(id.into(), at));
        lock(&self.state)["card"]["deadline"] = json!(at);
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
    fn point(&self, p: Option<Point>, most: Option<u64>) -> u64 {
        match p {
            Some(p) => {
                let mut v = lock(&self.view);
                let scene = v.1.clone();
                v.0.point(p, most, false, scene, now_ms());
            }
            None => self.apply(Cmd::NoPointer),
        }
        0
    }
    fn act(&self, act: Act, ms: u64) {
        let mut s = lock(&self.state);
        let mut all = s["acts"].as_array().cloned().unwrap_or_default();
        all.push(match &act { Act::Type { text, .. } => json!([act.name(), text]), Act::File(name) => json!([act.name(), name]), Act::Keys(k) => json!([act.name(), k.join("+")]), _ => json!([act.name()]) });
        s["acts"] = json!(all[all.len().saturating_sub(40)..]);
        drop(s);
        self.apply(Cmd::Act(act, ms));
    }
    fn drag(&self, p: Point) {
        self.apply(Cmd::Drag(p));
    }
    fn target(&self, r: Option<Rect>) {
        lock(&self.state)["target"] = r.map_or(Value::Null, |r| json!([r.x, r.y, r.width, r.height]));
        self.apply(Cmd::Target(r));
    }
    fn notify(&self, note: Option<(&str, &str, &str)>) -> Result<(), String> {
        let mut s = lock(&self.state);
        if let Some((id, title, text)) = note {
            let mut all = s["notes"].as_array().cloned().unwrap_or_default();
            all.push(json!({ "note": id, "title": title, "text": text }));
            s["notes"] = json!(all);
        }
        s["note"] = note.map_or(Value::Null, |n| json!(n.0));
        Ok(())
    }
    fn annotate(&self, shape: &str, at: Point, text: &str, _ttl: u64) {
        lock(&self.state)["annotation"] = json!({ "shape": shape, "x": at.x, "y": at.y, "text": text });
    }
    fn hit(&self, _p: Point) -> bool {
        false
    }
    fn pick(&self, id: &str) {
        if id == "fold" {
            return self.apply(Cmd::Fold);
        }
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
    /// What the overlay shows: `working`, `waiting`, `paused`, `confirm`, `handoff`.
    state: String,
    /// It goes on by itself when the user leaves the computer alone; else only after Resume.
    continues: bool,
    /// The steps now are in a page of Real Browser: the mouse and the keyboard are the user's, and using them pauses nothing.
    elsewhere: bool,
    /// The user was asked whether they want the window PKM uses.
    asked: bool,
    labels: Value,
    title: String,
}

/// The last looks of a task.
#[derive(Default)]
struct Looked {
    /// Their number and what they showed, in tiles.
    frames: std::collections::VecDeque<(u64, Vec<u64>)>,
    /// The last picture was one of the whole screen.
    whole: bool,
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
    looked: Mutex<Looked>,
    /// The elements read last: when, of which window.
    read: Mutex<Option<(u64, isize, Vec<core::Node>)>>,
    /// A program that is tried out, and its buttons that were learned.
    pub(crate) tries: Mutex<Option<tries::Tries>>,
    pub(crate) marks: Mutex<tries::Marks>,
    /// How the window was before the action.
    pub(crate) change: Mutex<Option<change::Before>>,
    /// The program's window the task looked at last: it comes to the front again after a question to the user.
    works_in: Mutex<Option<isize>>,
    /// He answered something, perhaps in another window, which is in front now. That is no part of the task.
    answered: AtomicBool,
    seq: AtomicU64,
    snapshot: AtomicU64,
    last_physical: AtomicU64,
    /// When his hand came to the mouse or the keyboard after a pause: the first of these movements, before it is known that he takes over.
    touched: AtomicU64,
    last_touch: AtomicU64,
    /// When we last sent input ourselves.
    pub(crate) last_sent: AtomicU64,
    esc: Mutex<EscEsc>,
    /// The fake desktop: the pointer is on one of PKM's windows.
    over: AtomicBool,
    /// Whether the user uses the computer, and PKM waits.
    user: Mutex<User>,
    /// The plugin was told that they do.
    told_busy: AtomicBool,
    /// He looks at a picture: PKM's list and frame are not on the screen.
    unlisted: AtomicBool,
    /// The last picture's mapping (its px ↔ screen px).
    mapping: Mutex<Mapping>,
    /// The window the agent worked in when the user was asked something: it comes back if they answered in PKM, which is then
    /// in front.
    working: Mutex<Option<isize>>,
    /// The screen the agent works on, and the screens when it last looked.
    workplace: Mutex<(Workplace, Vec<Monitor>)>,
    backend: &'static str,
    /// The steps from data that are being done or can go on, and whether they are to stop at the next safe point.
    stretch: Mutex<Option<crate::core::stretch::Stretch>>,
    stretch_stop: AtomicBool,
    /// What this computer takes (hands.rs).
    pace: Mutex<engine::Pace>,
    /// The paper before the piece that is being drawn; gone with the session.
    paper: Mutex<Option<core::frame::Bgra>>,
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

    /// Exactly so long: a sleep is only right to about a millisecond.
    fn exactly(us: u64) {
        let until = std::time::Instant::now() + std::time::Duration::from_micros(us);
        if us > 2500 {
            std::thread::sleep(std::time::Duration::from_micros(us - 1500));
        }
        while std::time::Instant::now() < until {
            std::hint::spin_loop();
        }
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
        self.overlay.point(None, None);
        self.overlay.target(None);
    }

    fn speed(&self) -> Speed {
        lock(&self.session).speed.unwrap_or(Speed::Normal)
    }

    fn show_status(&self, state: &str, text: &str, title: &str, labels: &Value) {
        self.shown.store(state != "off", Ordering::SeqCst);
        self.overlay.status(if self.unlisted.load(Ordering::SeqCst) { "off" } else { state }, text, title, labels);
    }

    fn status_text(&self, state: &str) {
        let mut s = lock(&self.session);
        s.state = state.to_string();
        let key = match state { "paused" => "paused", "waiting" => "waiting", "confirm" => "confirm", "handoff" => "handoff", _ => "working" };
        let label = s.labels[key].as_str().map(str::to_string).unwrap_or_else(|| match key { "paused" => "PKM paused", "waiting" => "PKM waits", _ => "PKM is working" }.into());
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
        self.overlay.point(None, None);
        self.overlay.target(None);
        self.status_text("paused");
        self.emit(event);
    }

    /// What the user did, as an event. One without a device tells how long ago we sent input: always a few ms would mean
    /// that Windows drops our tag and the agent stops for itself.
    fn told(&self, mut event: Value, from: InputFrom) -> Value {
        if from == InputFrom::Unnamed {
            event["device"] = json!(false);
            event["sinceOwnMs"] = json!(now_ms().saturating_sub(self.last_sent.load(Ordering::SeqCst)));
        }
        event
    }

    fn taken_over(&self, reason: &str, from: InputFrom) {
        self.pause(self.told(json!({ "event": "takeover", "reason": reason }), from));
    }

    /// The user does something: `did` tells `User`, `window` is where it goes. Until they stop, PKM does nothing.
    fn user_acts(&self, reason: &str, window: Option<isize>, own: bool, from: InputFrom, did: impl FnOnce(&mut User) -> Option<Change>) {
        self.last_physical.store(now_ms(), Ordering::SeqCst);
        let (runs, continues, asked) = { let s = lock(&self.session); (s.active && !s.paused && !s.elsewhere, s.continues, s.asked) };
        let change = did(&mut lock(&self.user));
        if !runs {
            return;
        }
        if !continues {
            let acts = lock(&self.user).is_busy();
            lock(&self.user).fresh();
            // Going to PKM's own windows is no takeover there.
            if acts && !own {
                self.taken_over(reason, from);
            }
            return;
        }
        self.waits(change, reason, from);
        if window.is_some_and(|w| lock(&self.workplace).0.works_in(w)) && !asked {
            lock(&self.session).asked = true;
            let change = lock(&self.user).stays();
            self.waits(change, reason, from);
            self.emit(json!({ "event": "same-window" }));
        }
    }

    fn waits(&self, change: Option<Change>, reason: &str, from: InputFrom) {
        if change.is_some() {
            self.told_busy.store(change != Some(Change::GoesOn), Ordering::SeqCst);
        }
        match change {
            None => {}
            Some(Change::OnOwn) => self.emit(json!({ "event": "user", "busy": true, "own": true })),
            Some(Change::Waits { long }) => {
                self.interrupt.raise(Stop::Takeover);
                self.overlay.opening(false);
                self.overlay.point(None, None);
                self.overlay.target(None);
                self.look_like("working", "waiting");
                self.emit(self.told(json!({ "event": "user", "busy": true, "long": long, "reason": reason }), from));
            }
            Some(Change::GoesOn) => {
                self.had_by_user();
                self.interrupt.calm();
                self.look_like("waiting", "working");
                self.emit(json!({ "event": "user", "busy": false }));
            }
        }
    }

    /// The overlay shows `to` where it showed `from`; a review or a question stays as it is.
    fn look_like(&self, from: &str, to: &str) {
        let is = { let s = lock(&self.session); s.state == from };
        if is {
            self.status_text(to);
        }
    }

    fn pointer_on_own(&self) -> bool {
        #[cfg(windows)]
        if self.backend == "win" {
            return win::pointer_on_own();
        }
        self.over.load(Ordering::SeqCst)
    }

    /// Again and again: whether the user left the computer alone. `own`: the pointer is on one of PKM's windows.
    fn watch(&self, own: bool) {
        let runs = { let s = lock(&self.session); s.active && !s.paused && !s.elsewhere };
        let change = if runs { lock(&self.user).look(own, now_ms()) } else { None };
        self.waits(change, "", InputFrom::Device);
    }

    /// The user dragged, opened or scrolled the task list.
    pub fn list_touched(&self) {
        self.last_physical.store(now_ms(), Ordering::SeqCst);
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

    fn touch(&self) {
        let now = now_ms();
        if now.saturating_sub(self.last_touch.swap(now, Ordering::SeqCst)) > 400 {
            self.touched.store(now, Ordering::SeqCst);
        }
    }

    /// The user's mouse moved (`from`: never ours). `own`: it is on a card or the task list.
    pub fn physical_move(&self, dx: i32, dy: i32, own: bool, from: InputFrom) {
        self.touch();
        // Software that nudges the mouse to keep the PC awake does not show that the user is there.
        let before = self.last_physical.load(Ordering::SeqCst);
        let mut far = false;
        self.user_acts("mouse", None, own, from, |u| { let c = u.moved(dx, dy, now_ms()); far = u.is_busy(); c });
        if from != InputFrom::Device && !far {
            self.last_physical.store(before, Ordering::SeqCst);
        }
    }

    /// A button went down, over `window`.
    pub fn physical_press(&self, window: Option<isize>, own: bool, from: InputFrom) {
        self.user_acts("click", window, own, from, |u| u.pressed(own, now_ms()));
    }

    pub fn physical_release(&self) {
        lock(&self.user).released(now_ms());
    }

    pub fn physical_wheel(&self, window: Option<isize>, own: bool, from: InputFrom) {
        self.user_acts("wheel", window, own, from, |u| u.typed(own, now_ms()));
    }

    /// PKM's own mouse moved a window by its frame (a task may be to put it somewhere): it belongs where it is now. What the
    /// user moves is seen when PKM goes on. Never waits for the desktop: called by the thread that watches the user's input.
    pub fn window_moved(&self, id: isize, info: &WindowInfo, rect: Rect, monitors: &[Monitor]) {
        if self.busy.load(Ordering::SeqCst) && !lock(&self.user).is_busy() && self.may(info) && lock(&self.workplace).0.belongs(id, &info.app) {
            lock(&self.workplace).0.put_by_user(monitors, id, rect);
        }
    }

    /// The user's key press (`from`: never ours): Esc twice stops, Ctrl+Alt+Space stops, Ctrl+Alt+P pauses or resumes
    /// (resumes only from a named keyboard); for any other key PKM waits. `window`: the one that gets it.
    pub fn physical_key(&self, vk: u16, ctrl: bool, alt: bool, window: Option<isize>, from: InputFrom) {
        use crate::core::keys::*;
        self.touch();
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
        // While PKM works in Real Browser only, the user's Esc is for what they do meanwhile. Stop is in the list.
        let elsewhere = lock(&self.session).elsewhere;
        if vk == VK_ESCAPE && elsewhere {
            lock(&self.esc).forget();
            return;
        }
        if vk == VK_ESCAPE && lock(&self.esc).press(now) {
            self.stop("esc-esc");
            return;
        }
        if matches!(vk, VK_SHIFT | VK_CONTROL | VK_MENU | VK_LWIN) {
            return;
        }
        // One Esc may be the first of two.
        self.user_acts("keyboard", window.filter(|_| vk != VK_ESCAPE), false, from, |u| u.typed(false, now));
    }

    /// PKM gets the computer: at once, or (`answered`) when the hand that just clicked is still.
    fn begins(&self, answered: bool) {
        // In Real Browser the hand on the mouse is in nobody's way.
        let continues = { let s = lock(&self.session); s.continues && !s.elsewhere };
        let change = { let mut u = lock(&self.user); if answered && continues { u.begins(now_ms()) } else { u.fresh(); None } };
        if change.is_none() && self.told_busy.swap(false, Ordering::SeqCst) {
            self.emit(json!({ "event": "user", "busy": false }));
        }
        self.waits(change, "click", InputFrom::Device);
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
        let had = { let s = lock(&self.session); s.active && (s.paused || self.interrupt.get() == Stop::Takeover) };
        let Ok(desktop) = self.desktop.try_lock() else { return };
        if had {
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
        desktop.reads().choose(&info);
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
        self.last_physical.store(now_ms(), Ordering::SeqCst);
        if card == "status" {
            match button {
                "stop" => self.stop("overlay"),
                "pause" => self.pause(json!({ "event": "takeover", "reason": "overlay" })),
                "resume" => self.emit(json!({ "event": "resume", "by": "overlay" })),
                "close" => self.emit(json!({ "event": "tool", "id": "close" })),
                tool if tool.starts_with("tool:") => self.emit(json!({ "event": "tool", "id": &tool[5..] })),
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

/// The elements of the window in front, in the last picture's pixels, and where to point at each. `readable`: it may be read.
fn tree_json(shared: &Shared, desktop: &dyn Desktop, tree: &Value, map: &Mapping, readable: bool) -> Value {
    let max = tree["maxNodes"].as_u64().unwrap_or(150).clamp(1, 1500) as usize;
    let depth = tree["depth"].as_u64().unwrap_or(12).clamp(1, 60) as usize;
    let snapshot = shared.snapshot.fetch_add(1, Ordering::SeqCst) + 1;
    let front = desktop.front();
    let window = front.map(|f| f.area);
    // The picture is added to what was read a moment ago: reading it again may take longer than everything else.
    let kept = (tree["same"] == true && readable).then(|| lock(&shared.read).take()).flatten().filter(|(at, id, _)| now_ms().saturating_sub(*at) < 1500 && front.is_some_and(|f| f.id == *id));
    let asked = if !readable { Some(Vec::new()) } else if let Some((.., nodes)) = kept { Some(nodes) } else { desktop.ui_tree(max, depth) };
    *lock(&shared.read) = front.filter(|_| readable).zip(asked.clone()).map(|(f, nodes)| (now_ms(), f.id, nodes));
    let unread = asked.is_none();
    let asked = asked.unwrap_or_default();
    let marks = if readable { tries::nodes(shared, &asked) } else { Vec::new() };
    let mut nodes: Vec<Value> = asked.iter().enumerate().map(|(i, n)| {
        let mut v = element_json(map, &n.element);
        v["id"] = json!(format!("e{i}@s{snapshot}"));
        v["parent"] = n.parent.map(|p| json!(format!("e{p}@s{snapshot}"))).unwrap_or(Value::Null);
        // Where to point at it, exactly: the middle of what shows of it (a long document reaches beyond its window).
        let at = window.and_then(|w| w.intersect(n.element.rect)).unwrap_or(n.element.rect).center();
        v["at"] = json!({ "x": at.x, "y": at.y });
        v
    }).collect();
    for (i, e) in marks.iter().enumerate() {
        let (mut v, at) = (element_json(map, e), e.rect.center());
        (v["id"], v["parent"], v["at"], v["mark"]) = (json!(format!("e{}@s{snapshot}", asked.len() + i)), Value::Null, json!({ "x": at.x, "y": at.y }), json!(true));
        nodes.push(v);
    }
    let truncated = nodes.len() >= max;
    let mut out = json!({ "snapshot": format!("s{snapshot}"), "window": desktop.foreground().title, "nodes": nodes, "truncated": truncated });
    if unread {
        out["unread"] = json!(true);
    }
    out
}

/// Whether there are learned buttons to look for in a picture.
fn has_marks(shared: &Shared) -> bool {
    !lock(&shared.marks).learned.is_empty()
}

/// Only the window in front and its elements, without looking at the screen: to see again and again whether something is
/// there now.
fn peek(shared: &Shared, p: &Value) -> Result<Value, String> {
    let mut desktop = lock(&shared.desktop);
    let screen = shared.follow(desktop.as_mut())?;
    let foreground = shown(desktop.foreground());
    let refused = {
        let s = lock(&shared.session);
        policy::refusal(&foreground, &s.blocked, &s.allowed).or_else(|| policy::outside(&foreground, &s.only))
    };
    let monitors = lock(&shared.workplace).1.clone();
    let here = desktop.front().is_none_or(|f| screens::of_window(&monitors, f.rect).is_none_or(|m| m.name == screen.name));
    let map = *lock(&shared.mapping);
    if has_marks(shared) && here && refused.is_none() {
        if let Some(r) = desktop.front().and_then(|f| screen.bounds.intersect(f.area)) {
            let shot = desktop.capture(r)?;
            tries::seen(shared, &shot, r, screen.scale);
        }
    }
    let mut out = json!({ "foreground": foreground, "uiTree": tree_json(shared, desktop.as_ref(), &p["uiTree"], &map, here && refused.is_none()) });
    if let Some(why) = refused {
        out["foreground"]["refused"] = json!(why);
    }
    Ok(out)
}

/// A window as PKM may name it: the title of a hidden tab is hidden, too.
fn shown(mut w: WindowInfo) -> WindowInfo {
    if policy::blind(w.pid) {
        w.title = String::new();
    }
    w
}

/// `image`: what the picture shows. `{what: "none"}` no picture; `"window"` the active window with its menus; `"area"` a part
/// of the last picture (`x`, `y`, `width`, `height` in its pixels), sharper; `own: true` no window that is not the task's; else the whole screen the agent works on.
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
    if shared.answered.swap(false, Ordering::SeqCst) {
        let id = *lock(&shared.works_in);
        if let Some(id) = id.filter(|id| desktop.front().is_none_or(|f| f.main != *id) && desktop.placed(*id).is_some_and(|p| !p.minimized)) {
            let _ = desktop.raise(id);
            std::thread::sleep(std::time::Duration::from_millis(150));
        }
    }
    // A user who chose an area looks at the last picture: nothing may move meanwhile.
    let screen = if lock(&shared.session).active { shared.follow(desktop.as_mut())? } else {
        screens::primary(&desktop.monitors()).cloned().ok_or("no screen is on")?
    };
    let monitors = lock(&shared.workplace).1.clone();
    // Where the time goes, for the test and for whoever looks why it is slow.
    let mut ms = serde_json::Map::new();
    let mut part = began;
    let mut took = |name: &str, part: &mut std::time::Instant| {
        ms.insert(name.into(), json!(part.elapsed().as_millis() as u64));
        *part = std::time::Instant::now();
    };
    // Only the window in front counts, and only it is copied, unless more is asked for: what moves beside it says nothing about it.
    let wide = !matches!(what, "window" | "none");
    let window = |desktop: &dyn Desktop| desktop.front().filter(|f| screens::of_window(&monitors, f.rect).is_none_or(|m| m.name == screen.name))
        .and_then(|f| screen.bounds.intersect(f.area)).filter(|r| r.width >= 16 && r.height >= 16).unwrap_or(screen.bounds);
    // What the user hid is black before anything else is done with the picture.
    let shoot = |desktop: &mut dyn Desktop, area: Rect| -> Result<frame::Bgra, String> {
        let hidden = policy::blinds();
        let before = desktop.areas(&hidden);
        let mut shot = desktop.capture(area)?;
        if !hidden.is_empty() {
            // Where such a window was before and is after it: it may have moved in between.
            let (all, info) = ([before, desktop.areas(&hidden)].concat(), desktop.foreground());
            let front = desktop.front().filter(|_| !policy::blind(info.pid)).map(|f| f.rect);
            policy::black(area, &all, front).into_iter().for_each(|r| shot.black(r));
        }
        Ok(shot)
    };
    let mut view = window(desktop.as_ref());
    // Settle: wait until the window stops changing (two pictures `settleMs` apart are equal), at most 2 s.
    let settle = p["settleMs"].as_u64().unwrap_or(0).min(1000);
    let mut shot = None;
    if settle > 0 {
        let until = now_ms() + 2000;
        let mut still = frame::Still::default();
        let last = desktop.capture_until(view, settle, &mut |shot| still.is(shot) || now_ms() >= until)?;
        // Good for the look itself when nothing has to be hidden in it and the window is still there.
        let now = window(desktop.as_ref());
        shot = Some(last).filter(|_| !wide && now == view && policy::blinds().is_empty());
        view = now;
        took("still", &mut part);
    }
    let area = if wide { screen.bounds } else { view };
    let mut shot = match shot { Some(shot) => shot, None => shoot(desktop.as_mut(), area)? };
    took("capture", &mut part);
    let inside = |r: Rect| Rect { x: r.x - area.x, y: r.y - area.y, ..r };
    let hashes = if area == view { frame::tile_hashes(&shot) } else { frame::tile_hashes(&shot.crop(inside(view)).ok_or("the picture would be empty")?) };
    let changed = frame::changed(lock(&shared.hashes).as_deref(), &hashes);
    let seq = shared.seq.fetch_add(1, Ordering::SeqCst) + 1;
    // Which of the last looks were the same: whoever does the same from the same place goes round in circles.
    let like: Vec<u64> = {
        let mut looked = lock(&shared.looked);
        let like = looked.frames.iter().filter(|(_, h)| frame::changed(Some(h), &hashes) < 0.004).map(|(n, _)| *n).collect();
        looked.frames.push_back((seq, hashes.clone()));
        if looked.frames.len() > 24 { looked.frames.pop_front(); }
        like
    };
    *lock(&shared.hashes) = Some(hashes);
    let foreground = shown(desktop.foreground());
    let front = desktop.front();
    let (blocked, allowed, only) = {
        let s = lock(&shared.session);
        (s.blocked.clone(), s.allowed.clone(), s.only.clone())
    };
    if has_marks(shared) {
        match if area == view { None } else { shot.crop(inside(view)) } { Some(part) => tries::seen(shared, &part, view, screen.scale), None => tries::seen(shared, &shot, view, screen.scale) }
    }
    took("compare", &mut part);
    // A window PKM never touches: what is in it is not read, and no picture is made of it alone.
    let refused = policy::refusal(&foreground, &blocked, &allowed).or_else(|| policy::outside(&foreground, &only));
    let here = front.is_none_or(|f| screens::of_window(&monitors, f.rect).is_none_or(|m| m.name == screen.name));
    if refused.is_none() && here {
        *lock(&shared.works_in) = front.map(|f| f.main);
    }
    // The part of the screen the picture shows.
    let before = *lock(&shared.mapping);
    let number = |k: &str| image[k].as_f64().unwrap_or(0.0);
    let region = match what {
        // Nothing beside it: what is around the window is not the task's.
        "window" => front.filter(|_| here).map(|f| f.area),
        "area" if image["at"].is_array() => {
            let n = |i: usize| image["at"][i].as_i64().unwrap_or(0) as i32;
            Some(Rect { x: n(0), y: n(1), width: n(2), height: n(3) })
        }
        "area" => {
            let (a, b) = (before.to_screen(number("x"), number("y")), before.to_screen(number("x") + number("width"), number("y") + number("height")));
            Some(Rect { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y })
        }
        _ => Some(screen.bounds),
    }.and_then(|r| screen.bounds.intersect(r)).filter(|r| r.width >= 16 && r.height >= 16);
    // No window to show is no reason to show the whole screen.
    let what = if region.is_none() { "none" } else { what };
    let region = region.unwrap_or(screen.bounds);
    if what == "window" || what == "area" && !lock(&shared.looked).whole {
        // Windows of others that lie over it, and what is seen between its own.
        let all = desktop.pieces();
        let group = front.map(|f| core::pieces::group(&all, f.id)).unwrap_or_default();
        core::pieces::foreign(region, &all, &group).into_iter().for_each(|r| shot.black(inside(r)));
    }
    if matches!(what, "window" | "screen") {
        lock(&shared.looked).whole = what == "screen";
    }
    let mut map = before;
    let mut picture = None;
    // `own`: only of a window of the task.
    let others = image["own"] == true && !desktop.may_ask_front();
    if what != "none" && !(what == "window" && (refused.is_some() || others)) {
        let part = if region == area { shot } else { shot.crop(inside(region)).ok_or("the picture would be empty")? };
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
    took("encode", &mut part);
    let cursor = map.to_frame(desktop.cursor());
    let mut out = json!({
        "seq": seq, "like": like, "width": map.width, "height": map.height, "scale": map.scale(),
        "screen": { "number": screen.number, "width": screen.bounds.width, "height": screen.bounds.height }, "cursor": { "x": cursor.x, "y": cursor.y },
        "foreground": foreground, "changed": changed, "mime": "image/jpeg",
        "idleMs": now_ms().saturating_sub(shared.last_physical.load(Ordering::SeqCst)),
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
        part = std::time::Instant::now();
        out["uiTree"] = tree_json(shared, desktop.as_ref(), tree, &map, here && refused.is_none());
        took("elements", &mut part);
    }
    out["ms"] = Value::Object(ms);
    out["tookMs"] = json!(began.elapsed().as_millis() as u64);
    Ok(out)
}

fn probe(shared: &Shared, p: &Value) -> Value {
    let desktop = lock(&shared.desktop);
    let limits = { let s = lock(&shared.session); (s.blocked.clone(), s.allowed.clone(), s.only.clone()) };
    let allowed = |w: &WindowInfo| policy::refusal(w, &limits.0, &limits.1).or_else(|| policy::outside(w, &limits.2)).is_none();
    let map = *lock(&shared.mapping);
    let targets: Vec<Value> = p["points"].as_array().map(|a| a.iter().map(|pt| {
        let at = engine::point_of(&map, pt).unwrap_or(Point { x: i32::MIN / 4, y: i32::MIN / 4 });
        // What counts is the window that will be there when the agent clicks, not a button of the panel.
        shared.overlay.make_way(&[at]);
        let info = desktop.window_at(at);
        let readable = !policy::blind(info.pid) && allowed(&info);
        // `later`: another window will be there by then.
        if readable && pt["later"] != true {
            desktop.reads().choose(&info);
        }
        let mut window = serde_json::to_value(shown(info)).unwrap_or(Value::Null);
        if shared.overlay.hit(at) {
            window["self"] = json!(true);
        }
        json!({ "window": window, "element": readable.then(|| desktop.element_at(at).filter(|e| !e.name.trim().is_empty() || tries::at(shared, at).is_none()).or_else(|| tries::at(shared, at))).flatten().map(|e| element_json(&map, &e)) })
    }).collect()).unwrap_or_default();
    shared.overlay.back();
    let front = desktop.foreground();
    // It is about to get the keys.
    if p["keys"] == true && allowed(&front) {
        desktop.reads().choose(&front);
    }
    let window = shown(front);
    let mut foreground = serde_json::to_value(&window).unwrap_or(Value::Null);
    // Why the agent may not use it: after the user did a step, PKM looks whether the way is free.
    let s = lock(&shared.session);
    if let Some(why) = policy::refusal(&window, &s.blocked, &s.allowed).or_else(|| policy::outside(&window, &s.only)) {
        foreground["refused"] = json!(why);
    }
    drop(s);
    json!({ "targets": targets, "focused": desktop.focused().filter(|_| !policy::blind(window.pid)).map(|e| element_json(&map, &e)), "foreground": foreground })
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
            // Nothing was done: PKM looks again when they are done.
            if lock(&shared.user).is_busy() {
                return json!({ "status": "interrupted", "reason": "takeover", "results": [] });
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
            let ctx = engine::Context { speed, pace: *lock(&shared.pace), pause: &Shared::exactly, blocked: &blocked, allowed: &allowed, only: &only, interrupt: &shared.interrupt, map, screens: &monitors, within,
                point: &|pt| overlay.point(Some(pt), None), on_drag: &|pt| overlay.drag(pt), on_act: &|act, ms| overlay.act(act, ms), on_target: &|r| overlay.target(r),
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

type Tries<'a> = dyn FnMut(&mut dyn Target) -> Value + 'a;

/// `pretend`: a program that stands for a test window that does not work.
fn on_sim(test: &mut Tries, pretend: &Value) -> Value {
    // What he would click there.
    if pretend.is_array() {
        return test(&mut SimTarget(Vec::new(), strings(pretend).into()));
    }
    let Some(script) = pretend.as_str() else { return test(&mut SimTarget::default()) };
    let mut sh = std::process::Command::new("sh");
    sh.args(["-c", script]);
    let failure = match crate::core::apart::Apart::start(sh, std::time::Duration::from_millis(500)) {
        Ok(mut a) => a.ask(&json!({ "op": "place" })).err().and(a.failure.clone()),
        Err(f) => Some(f),
    };
    let mut r = test(&mut SimTarget::default());
    r["apart"] = json!(failure);
    r
}

#[cfg(not(windows))]
type Stays = ();
#[cfg(windows)]
type Stays = win::target::Other;

#[cfg(not(windows))]
fn in_a_window(_test: &mut Tries) -> (Value, Option<Stays>) {
    (json!({ "at": now_ms(), "done": false, "code": "window", "why": "only on Windows" }), None)
}

/// With the window, which stays with the result on it.
#[cfg(windows)]
fn in_a_window(test: &mut Tries) -> (Value, Option<Stays>) {
    let failure = match win::target::Other::apart() {
        Ok(mut o) => {
            let r = test(&mut o);
            match (o.failure(), r["code"].as_str()) {
                (Some(f), _) => f,
                (None, Some("front")) => json!({ "step": "front", "why": r["why"] }),
                _ => return (r, Some(o)),
            }
        }
        Err(f) => f,
    };
    report::stderr(&format!("the test window as a program of its own: {failure}"));
    let (mut r, window) = match win::target::Other::inside() {
        Ok(mut o) => (test(&mut o), Some(o)),
        Err(e) => (json!({ "at": now_ms(), "done": false, "code": "window", "why": e, "seconds": 0 }), None),
    };
    r["apart"] = failure;
    (r, window)
}

/// The test of mouse and keyboard (hands.rs), in a session of its own.
fn hands(shared: Arc<Shared>, id: Value, p: Value) {
    if !lock(&shared.session).active || shared.busy.swap(true, Ordering::SeqCst) {
        shared.emit(json!({ "id": id, "ok": false, "error": "busy, or no session" }));
        return;
    }
    std::thread::spawn(move || {
        let stays: Mutex<Option<Stays>> = Mutex::new(None);
        let reply = report::guard(|| -> Result<Value, String> {
            let sim = shared.backend == "sim";
            let app = if sim { TEST_APP.into() } else { std::env::current_exe().ok().and_then(|p| p.file_name().map(|n| n.to_string_lossy().into_owned())).unwrap_or_default() };
            lock(&shared.session).only = vec![app.clone()];
            let again = || {
                shared.interrupt.clear();
                let mut s = lock(&shared.session);
                (s.active, s.paused) = (true, false);
                drop(s);
                lock(&shared.user).fresh();
                shared.told_busy.store(false, Ordering::SeqCst);
            };
            let dies = || {
                #[cfg(windows)]
                if !sim {
                    return win::target::dies();
                }
                None
            };
            // He just clicked "Test now": it begins when his hand is still.
            for _ in 0..100 {
                if now_ms().saturating_sub(shared.last_touch.load(Ordering::SeqCst)) > 1000 {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            again();
            // He takes his own picture and looks at it in peace: PKM's list would lie over it. Moving the mouse stops the drawing.
            if p["picture"] == true {
                shared.unlisted.store(true, Ordering::SeqCst);
                shared.show_status("working", "", "", &Value::Null);
            }
            let mut desktop = lock(&shared.desktop);
            let monitors = desktop.monitors();
            let mut test = |target: &mut dyn Target| Test { desktop: desktop.as_mut(), target, interrupt: &shared.interrupt, app: app.clone(), touched: &|| shared.touched.load(Ordering::SeqCst), again: &again, sleep: &|ms| std::thread::sleep(std::time::Duration::from_millis(ms)), now: &now_ms,
                pause: &Shared::exactly, progress: &|text| shared.emit(json!({ "event": "hands", "text": text })), dies: &dies, words: &p["words"], asks: p["asks"].as_u64().unwrap_or(0), known: &p["known"], limits: p["limits"] == true, done: Vec::new(), seed: p["seed"].as_u64().unwrap_or_else(now_ms) % 100_000, everything: p["everything"] == true, only: strings(&p["only"]), pictures: Vec::new() }.does_all(p["picture"] == true);
            // Why the window of its own did not work, if it did not: then the test runs in one of the helper.
            let (mut result, window) = if sim { (on_sim(&mut test, &p["pretend"]), None) } else { in_a_window(&mut test) };
            drop(desktop);
            // The easel is closed when he has seen enough; the result of the test stays.
            *lock(&stays) = window.filter(|_| p["picture"] != true);
            #[cfg(windows)]
            let about = if sim { json!({}) } else { win::about() };
            #[cfg(not(windows))]
            let about = json!({});
            result["about"] = about;
            result["about"]["screens"] = screens::list(&monitors, None).into_iter().zip(&monitors).map(|(mut s, m)| { s["x"] = json!(m.bounds.x); s["y"] = json!(m.bounds.y); s["scale"] = json!(m.scale); s }).collect();
            Ok(result)
        });
        shared.unlisted.store(false, Ordering::SeqCst);
        shared.release_held();
        shared.busy.store(false, Ordering::SeqCst);
        shared.emit(match reply {
            Ok(Ok(result)) => json!({ "id": id, "ok": true, "result": result }),
            Ok(Err(e)) => json!({ "id": id, "ok": false, "error": e }),
            Err(e) => json!({ "id": id, "ok": false, "error": format!("internal error in the desktop helper: {e}") }),
        });
        let chosen = rests(stays.into_inner().ok().flatten());
        shared.emit(json!({ "event": "hands.end", "chosen": chosen }));
    });
}

/// The result stays on its white area until he closes it, an hour at most.
#[cfg(windows)]
fn rests(window: Option<Stays>) -> String {
    let Some(mut w) = window else { return "close".into() };
    for _ in 0..18_000 {
        match w.chosen() {
            Ok(Some(c)) => return c,
            Ok(None) => std::thread::sleep(std::time::Duration::from_millis(200)),
            Err(_) => break,
        }
    }
    "close".into()
}
#[cfg(not(windows))]
fn rests(_window: Option<Stays>) -> String {
    "close".into()
}

/// What PKM does in the page, on its small picture: nobody sees it on the page itself.
fn marked(picture: crate::core::ink::Picture, m: &Value) -> crate::core::ink::Picture {
    let n = |v: &Value| v.as_f64().unwrap_or(0.0);
    let k = picture.width as f64 / n(&m["view"][0]).max(1.0);
    if !m["rect"].is_array() {
        return picture;
    }
    // It is about 340 units wide in the list.
    let scale = (picture.width as f64 / 340.0 * 0.8).max(1.0);
    let [x, y, width, height] = [0, 1, 2, 3].map(|i| (n(&m["rect"][i]) * k / scale) as i32);
    picture.with(&mark::on_picture(Rect { x, y, width, height }, m["clicked"] == true, m["waits"] == true), scale, &mut crate::core::ink::NoType)
}

fn page_point(shared: &Shared, p: &Value) -> Result<Value, String> {
    let overlay = &shared.overlay;
    if !p["rect"].is_array() {
        overlay.point(None, None);
        overlay.target(None);
        return Ok(json!({ "shown": false }));
    }
    let n = |v: &Value| v.as_f64().unwrap_or(0.0);
    let i = |k: &str| n(&p[k]) as i32;
    let r = [0, 1, 2, 3].map(|k| n(&p["rect"][k]));
    let at = {
        let desktop = lock(&shared.desktop);
        let windows = desktop.windows();
        let window = placement::page_window(&windows, i("pid") as u32, Rect { x: i("x"), y: i("y"), width: i("width"), height: i("height") });
        // Without the browser's own window for the page: where it says the page begins.
        let guess = || Some(Rect { x: n(&p["origin"][0]) as i32, y: n(&p["origin"][1]) as i32, width: (n(&p["view"][0]) * n(&p["origin"][2])) as i32, height: (n(&p["view"][1]) * n(&p["origin"][2])) as i32 }).filter(|g| g.width > 0 && g.height > 0);
        match window {
            None => Err("its window is not on the screen"),
            Some(id) => match desktop.page_area(id).or_else(guess) {
                None => Err("it is not known where the page begins"),
                Some(area) => placement::in_page(&windows, id, area, (n(&p["view"][0]), n(&p["view"][1])), r),
            },
        }
    };
    let at = match at {
        Ok(at) => at,
        Err(why) => {
            overlay.point(None, None);
            overlay.target(None);
            return Ok(json!({ "shown": false, "why": why }));
        }
    };
    let act = &p["act"];
    let text = act["text"].as_str().unwrap_or("");
    let act = match act["kind"].as_str() {
        None => {
            overlay.make_way(&[at.center()]);
            let ms = overlay.point(Some(at.center()), p["ms"].as_u64());
            overlay.target(Some(at));
            return Ok(json!({ "shown": true, "ms": ms, "at": [at.x, at.y, at.width, at.height] }));
        }
        Some("type") => Act::Type { text: text.into(), field: Some(at), secret: act["secret"] == true },
        Some("file") => Act::File(text.into()),
        Some("keys") => Act::Keys(vec![text.into()]),
        Some("right-click") => Act::Click { button: crate::core::Button::Right, count: 1 },
        Some("double-click") => Act::Click { button: crate::core::Button::Left, count: 2 },
        Some("scroll") => Act::Scroll { dx: 0, dy: act["dy"].as_f64().unwrap_or(1.0) as i32 },
        Some(_) => Act::Click { button: crate::core::Button::Left, count: 1 },
    };
    let ms = if matches!(act, Act::Type { .. }) { 250 } else { 0 };
    overlay.target(None);
    overlay.act(act, ms);
    Ok(json!({ "shown": true }))
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array().map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect()).unwrap_or_default()
}

/// Handle one request; `None` when the reply is sent later (act).
/// Null for one that cannot be read, or that would take so long that Stop had to wait.
fn digest_of(file: &std::path::Path) -> Option<String> {
    use std::{hash::Hasher, io::Read};
    let mut f = std::fs::File::open(file).ok()?;
    let size = f.metadata().ok().filter(|m| m.is_file() && m.len() <= 200 << 20)?.len();
    #[allow(deprecated)]
    let (mut a, mut b) = (std::hash::SipHasher::new_with_keys(1, 2), std::hash::SipHasher::new_with_keys(3, 4));
    let mut part = vec![0u8; 1 << 20];
    loop {
        let n = f.read(&mut part).ok()?;
        if n == 0 { break; }
        a.write(&part[..n]);
        b.write(&part[..n]);
    }
    Some(format!("{size:x}-{:016x}{:016x}", a.finish(), b.finish()))
}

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
                    speed: p["speed"].as_str().and_then(Speed::parse), continues: p["continues"] != false, elsewhere: false, asked: false, state: String::new(), labels: p["labels"].clone(),
                    title: p["title"].as_str().unwrap_or("").chars().take(120).collect() };
            }
            if p["places"].is_object() {
                shared.overlay.places(&p["places"]);
            }
            {
                let desktop = lock(&shared.desktop);
                desktop.reads().begin(desktop.with_windows(), &lock(&shared.session).only);
                begin_on(shared, desktop.as_ref(), p["screen"].as_u64().map(|n| n as u32));
            }
            if let Some(point) = p["pace"]["pointUs"].as_u64() {
                *lock(&shared.pace) = engine::Pace { point, character: p["pace"]["characterUs"].as_u64().unwrap_or(4000), bursts: p["pace"]["bursts"] != false };
            }
            shared.overlay.quiet(false);
            shared.interrupt.clear();
            *lock(&shared.working) = None;
            *lock(&shared.hashes) = None;
            *lock(&shared.looked) = Looked::default();
            *lock(&shared.read) = None;
            *lock(&shared.works_in) = None;
            *lock(&shared.tries) = None;
            *lock(&shared.marks) = tries::Marks::default();
            shared.last_physical.store(now_ms(), Ordering::SeqCst);
            shared.status_text("working");
            shared.begins(true);
            // The plugin checks that the whole limit arrived: a helper that would not enforce it must not run the task.
            Ok(json!({ "active": true, "only": limit }))
        }
        "overlay" => {
            let state = p["state"].as_str().unwrap_or("working");
            let state = if state == "working" && shared.told_busy.load(Ordering::SeqCst) { "waiting" } else { state };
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
        "panel" => shared.overlay.panel(&json!({ "stop": p["stop"], "title": p["title"], "usage": p["usage"], "sees": p["sees"], "steps": p["steps"], "tools": p["tools"], "part": p["part"], "short": p["short"], "copy": p["copy"] })).map(|()| json!({ "shown": true })),
        // What the page looks like now, for the list on this screen; it is kept nowhere.
        "panel.picture" if !shared.shown.load(Ordering::SeqCst) => Err("the list belongs to a session, and none is shown now".into()),
        "panel.picture" => match p["data"].as_str() {
            None => shared.overlay.picture(None).map(|()| json!({ "shown": false })),
            Some(data) => base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| e.to_string()).and_then(|j| crate::core::ink::Picture::read(&j)).map(|picture| marked(picture, &p["mark"])).and_then(|picture| shared.overlay.picture(Some(picture))).map(|()| json!({ "shown": true })),
        },
        "notify" => {
            let note = p["note"].as_str().map(|id| (id, p["title"].as_str().unwrap_or("PKM"), p["text"].as_str().unwrap_or("")));
            shared.overlay.notify(note).map(|()| json!({ "shown": note.is_some() }))
        }
        "card" => {
            // Where the user's pointer is now. The desktop is in use only while the agent acts, and then nobody is asked.
            if let Ok(desktop) = shared.desktop.try_lock() {
                shared.arrange(desktop.as_ref());
            }
            shared.overlay.card(p).map(|()| json!({ "shown": true }))
        }
        "check" => shared.overlay.check(p).map(|()| json!({ "drawn": true })),
        // A countdown stands still while the user moves the mouse (null), and starts over after it.
        "card.deadline" => {
            shared.overlay.deadline(p["card"].as_str().unwrap_or(""), p["deadline"].as_u64());
            Ok(json!({ "ok": true }))
        }
        "card.hide" => {
            shared.overlay.hide_card(p["card"].as_str().unwrap_or(""));
            Ok(json!({ "hidden": true }))
        }
        "observe" | "probe" if lock(&shared.session).handed => Err("handed-over: the user has the computer now; PKM does not look until they are done".into()),
        "observe" => {
            if shared.busy.load(Ordering::SeqCst) {
                return Some(Err("busy: a batch is running".into()));
            }
            if p["quick"] == true && lock(&shared.session).active { peek(shared, p) } else { observe(shared, p) }
        }
        "probe" => Ok(probe(shared, p)),
        // The processes of browsers that Real Browser started, and those that show a tab the user hid.
        "browsers" => Ok(json!({ "pids": lock(&shared.desktop).real_browsers() })),
        "blind" => {
            policy::set_blind(p["pids"].as_array().into_iter().flatten().filter_map(Value::as_u64).map(|n| n as u32).collect());
            Ok(json!({ "ok": true }))
        }
        // Where a page of its own may be seen without being in the way: on the screen the user does not work on, else beside.
        "page.where" => {
            let desktop = lock(&shared.desktop);
            let monitors = desktop.monitors();
            let front = desktop.front().and_then(|f| screens::of_window(&monitors, f.rect)).or_else(|| screens::at(&monitors, desktop.cursor())).map(|m| m.name.clone());
            match placement::for_page(&monitors, front.as_deref()) {
                Some((m, r)) => Ok(json!({ "x": r.x, "y": r.y, "width": r.width, "height": r.height, "scale": m.scale, "screen": m.number, "other": monitors.len() > 1 })),
                None => Err("no screen is on".into()),
            }
        }
        // Whether the user can see the list, and where: PKM writes it down.
        "list.where" => Ok(shared.overlay.listed()),
        // How much of that window the user sees (0 to 1); `behind`: it goes behind the window they work in, once.
        "page.seen" => {
            let mut desktop = lock(&shared.desktop);
            let n = |k: &str| p[k].as_f64().unwrap_or(0.0) as i32;
            let (pid, at) = (p["pid"].as_u64().unwrap_or(0) as u32, Rect { x: n("x"), y: n("y"), width: n("width"), height: n("height") });
            // A small one is in no list of what is on the screen; its program has often only that one.
            let small = if p["above"] == true { desktop.small_windows(pid).first().copied() } else { None };
            match placement::page_window(&desktop.windows(), pid, at).filter(|_| p["minimized"] != true).or(small) {
                Some(id) => {
                    let at = desktop.windows().into_iter().find(|(w, ..)| *w == id).map(|(.., r)| r);
                    shared.overlay.page(at);
                    if p["behind"] == true { desktop.put_behind(id); }
                    if p["above"] == true { desktop.put_above(id); }
                    Ok(json!({ "seen": placement::seen(&desktop.windows(), id) }))
                }
                None => {
                    shared.overlay.page(None);
                    Ok(json!({ "seen": 0 }))
                }
            }
        }
        // PKM's pointer over the page of a job. First where it goes (`rect` in the page, `view`: how large the page is), framed;
        // then with `act` what it did there. `page: null`: it is gone.
        "page.point" => page_point(shared, p),
        // What is in a file a job saved, as a number to compare with the others of the job; nothing of it is told.
        "file.digest" => Ok(json!({ "digest": digest_of(std::path::Path::new(p["file"].as_str().unwrap_or(""))) })),
        // What an `open` would start, before the user is asked or it is done.
        "open.check" => {
            let desktop = lock(&shared.desktop);
            let s = lock(&shared.session);
            let what = open::decide(p, desktop.as_ref(), &s.blocked, &s.allowed, &s.only);
            let (level, why) = match what.verdict { Verdict::Yes => ("ok", None), Verdict::Review(why) => ("review", Some(why)), Verdict::No(why) => ("refused", Some(why)) };
            Ok(json!({ "level": level, "why": why, "app": what.app, "shown": what.shown }))
        }
        "change.mark" => change::mark(shared),
        "change.look" => change::look(shared, p),
        "tries.begin" => tries::begin(shared),
        "tries.after" => tries::after(shared, p),
        "tries.back" => tries::back(shared, p),
        "pictures.copy" => tries::copy(shared, p),
        // Where the paper of the drawing program in front is, and the colours at places of the screen.
        "paper" => (|| {
            let mut desktop = lock(&shared.desktop);
            let front = desktop.front().ok_or("no window is in front")?;
            let info = desktop.foreground();
            let s = lock(&shared.session);
            if let Some(why) = policy::refusal(&info, &s.blocked, &s.allowed).or_else(|| policy::outside(&info, &s.only)) {
                return Err(why);
            }
            drop(s);
            let monitors = desktop.monitors();
            let screen = screens::of_window(&monitors, front.rect);
            let area = screen.and_then(|m| m.bounds.intersect(front.rect)).ok_or("the window is outside of the screens")?;
            let shot = desktop.capture(area)?;
            let n = |r: Rect| json!([r.x, r.y, r.width, r.height]);
            let one = |x: i64, y: i64| { let (x, y) = (x - area.x as i64, y - area.y as i64); (x >= 0 && y >= 0 && x < shot.width as i64 && y < shot.height as i64).then(|| { let i = (y as usize * shot.width + x as usize) * 4; [shot.data[i + 2], shot.data[i + 1], shot.data[i]] }) };
            let found = crate::core::paper::find(&shot);
            // A thin line on a screen of 150 % may be a pixel beside: what is least like the paper counts.
            let paper = found.map_or([255; 3], |f| f.1);
            let colour = |x: i64, y: i64| (-1..=1).flat_map(|dx| (-1..=1).map(move |dy| (dx, dy))).filter_map(|(dx, dy)| one(x + dx, y + dy)).max_by_key(|c| c.iter().zip(paper).map(|(a, b)| a.abs_diff(b) as u32).sum::<u32>());
            // `keep`: this is how it looks before something is drawn; `figures`: what is on it, `new`: since then.
            let crop = found.map(|(r, _)| crate::core::frame::Bgra { width: r.width as usize, height: r.height as usize, data: (0..r.height as usize).flat_map(|y| { let i = ((r.y as usize + y) * shot.width + r.x as usize) * 4; shot.data[i..i + r.width as usize * 4].iter().copied() }).collect() });
            let mut kept = lock(&shared.paper);
            let figures = p["figures"].as_str().and_then(|what| crop.as_ref().map(|c| crate::core::figures::figures(c, if what == "new" { kept.as_ref() } else { None }, paper)));
            if p["keep"] == true {
                *kept = crop;
            }
            drop(kept);
            Ok(json!({ "figures": figures, "window": n(front.rect), "app": info.app, "scale": screen.map(|m| m.scale), "paper": found.map(|(r, _)| n(Rect { x: r.x + area.x, y: r.y + area.y, ..r })), "colour": found.map(|f| f.1),
                "at": p["points"].as_array().into_iter().flatten().map(|q| colour(q[0].as_i64().unwrap_or(-1), q[1].as_i64().unwrap_or(-1))).collect::<Vec<_>>() }))
        })(),
        "tries.tip" => tries::tip(shared),
        "tries.sheet" => tries::sheet(shared, p),
        "tries.end" => { *lock(&shared.tries) = None; Ok(json!({})) }
        "marks.learn" => Ok(tries::learn(shared, p)),
        "own.windows" => Ok(own::windows(shared)),
        "own.look" => own::look(shared, p),
        "stretch.load" => own::load(shared, p),
        "stretch.go" => {
            own::go(shared.clone(), id.clone(), p.clone());
            return None;
        }
        "stretch.stop" => {
            shared.stretch_stop.store(true, Ordering::SeqCst);
            Ok(json!({ "stopping": true }))
        }
        "hands.test" => {
            hands(shared.clone(), id.clone(), p.clone());
            return None;
        }
        "act" => {
            act(shared.clone(), id.clone(), p.clone());
            return None;
        }
        "control" => {
            match p["action"].as_str().unwrap_or("") {
                "pause" => {
                    shared.asking(true);
                    shared.pause(json!({ "event": "paused", "by": "pkm" }));
                    shared.interrupt.raise(Stop::Pause);
                }
                // Before the user is asked to do or answer something. No event: PKM asked for it.
                "handoff" => {
                    shared.asking(true);
                    {
                        let mut s = lock(&shared.session);
                        (s.paused, s.handed) = (true, true);
                    }
                    shared.interrupt.raise(Stop::Pause);
                    shared.overlay.point(None, None);
                    shared.overlay.target(None);
                    shared.status_text("handoff");
                }
                "resume" => {
                    shared.had_by_user();
                    {
                        let mut s = lock(&shared.session);
                        (s.paused, s.handed) = (false, false);
                    }
                    shared.interrupt.clear();
                    shared.asking(false);
                    shared.status_text("working");
                    // `after: "answer"`: the hand that clicked it is still on the mouse. After Resume it goes on at once.
                    shared.begins(p["after"] == "answer");
                    if p["after"] == "answer" {
                        shared.answered.store(true, Ordering::SeqCst);
                    }
                }
                "stop" => shared.interrupt.raise(Stop::Stop),
                "way" => {
                    let elsewhere = p["value"] == "browser";
                    lock(&shared.session).elsewhere = elsewhere;
                    shared.overlay.quiet(elsewhere);
                    if elsewhere {
                        shared.overlay.point(None, None);
                        shared.overlay.target(None);
                    }
                    // What the user did until now does not count for what comes.
                    shared.begins(false);
                    shared.look_like("waiting", "working");
                }
                "speed" => lock(&shared.session).speed = p["value"].as_str().and_then(Speed::parse),
                other => return Some(Err(format!("unknown control {other}"))),
            }
            Ok(json!({ "ok": true }))
        }
        "session.end" => {
            // `putBack`: PKM's own end of the task. After an emergency stop nothing on the screen moves any more, nor while the
            // user has the computer.
            *lock(&shared.paper) = None;
            let back = p["putBack"] == true && { let s = lock(&shared.session); s.active && (!s.paused || s.handed) };
            {
                let mut s = lock(&shared.session);
                s.active = false;
                s.paused = false;
                s.handed = false;
            }
            shared.quit();
            lock(&shared.desktop).stops_reading();
            let back = if back { shared.put_back() } else { 0 };
            Ok(json!({ "ended": true, "putBack": back }))
        }
        "sim.physical" if shared.backend == "sim" => {
            use crate::core::keys::{VK_ESCAPE, VK_SPACE};
            let from = InputFrom::raw(p["device"] != false, false, Default::default());
            match p["kind"].as_str().unwrap_or("mouse") {
                "mouse" => {
                    // `own`: it goes to one of PKM's windows, and stays there.
                    shared.over.store(p["own"] == true, Ordering::SeqCst);
                    shared.physical_move(p["dx"].as_i64().unwrap_or(40) as i32, 0, p["own"] == true, from);
                }
                "esc" => {
                    shared.physical_key(VK_ESCAPE, false, false, None, from);
                    shared.physical_key(VK_ESCAPE, false, false, None, from);
                }
                "shortcut" => shared.physical_key(VK_SPACE, true, true, None, from),
                "resume" => shared.physical_key(crate::core::keys::VK_P, true, true, None, from),
                "notify" => shared.emit(json!({ "event": "notify", "note": p["note"] })),
                "card" => match p["button"].as_str().unwrap_or("") {
                    "fold" => shared.overlay.pick("fold"),
                    choice if choice == "copy" || choice.starts_with("option:") || choice.starts_with("scroll:") => shared.overlay.pick(choice),
                    button => {
                        // A click by hand.
                        shared.physical_press(None, true, from);
                        shared.physical_release();
                        shared.overlay_click(p["card"].as_str().unwrap_or(""), button, shared.overlay.options());
                    }
                },
                "press" | "key" => {
                    // `in`: the program whose window gets it.
                    let app = p["in"].as_str().unwrap_or("");
                    let window = lock(&shared.desktop).windows().into_iter().find(|(_, w, _)| w.app.eq_ignore_ascii_case(app)).map(|(id, ..)| id);
                    if p["kind"] == "key" { shared.physical_key(b'A' as u16, false, false, window, from) } else {
                        shared.physical_press(window, false, from);
                        shared.physical_release();
                    }
                }
                "drag" => {
                    let (what, at) = (p["what"].as_str().unwrap_or("list"), Point { x: p["x"].as_i64().unwrap_or(0) as i32, y: p["y"].as_i64().unwrap_or(0) as i32 });
                    let place = shared.overlay.drag_to(what, at);
                    if what == "list" { shared.list_placed(place); }
                    shared.list_touched();
                }
                // The user drags a window by its title.
                "window" => {
                    let app = p["app"].as_str().unwrap_or("");
                    shared.physical_move(40, 0, false, from);
                    shared.physical_press(None, false, from);
                    if let Some(sim) = lock(&shared.desktop).as_sim() {
                        sim.place(app, p["x"].as_i64().unwrap_or(0) as i32, p["y"].as_i64().unwrap_or(0) as i32);
                    }
                    shared.physical_move(400, 0, false, from);
                    shared.physical_release();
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
            let (log, looks, captured, asked) = desktop.as_sim().map(|s| (s.log.clone(), s.looks.get(), s.captured.clone(), s.asked.borrow().clone())).unwrap_or_default();
            let windows: Vec<Value> = desktop.windows().into_iter().map(|(_, w, r)| json!({ "app": w.app, "at": [r.x, r.y, r.width, r.height] })).collect();
            Ok(json!({ "tabs": desktop.as_sim().and_then(|s| s.basics.as_ref()).map(|b| b.tabs.clone()), "overlay": shared.overlay.snapshot(), "windows": windows, "log": log, "looks": looks, "asked": asked, "captured": captured, "viewer": desktop.as_sim().and_then(|s| s.viewer.as_ref()).map(|v| json!({ "pressed": v.pressed, "shift": [v.shift.0, v.shift.1], "zoom": v.zoom })), "busy": shared.busy.load(Ordering::SeqCst) }))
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
    fn real_browsers(&self) -> Vec<u32> {
        self.0.real_browsers()
    }
    fn monitors(&self) -> Vec<Monitor> { self.0.monitors() }
    fn capture(&mut self, area: Rect) -> Result<frame::Bgra, String> { self.0.capture(area) }
    fn capture_until(&mut self, area: Rect, pause: u64, enough: &mut dyn FnMut(&frame::Bgra) -> bool) -> Result<frame::Bgra, String> { self.0.capture_until(area, pause, enough) }
    fn front(&self) -> Option<crate::core::Front> { self.0.front() }
    fn windows(&self) -> Vec<(isize, WindowInfo, Rect)> { self.0.windows() }
    fn pieces(&self) -> Vec<core::pieces::Piece> { self.0.pieces() }
    fn text_of(&self, window: isize) -> String { self.0.text_of(window) }
    fn copy_picture(&mut self, dib: &[u8]) -> Result<(), String> { self.0.copy_picture(dib) }
    fn placed(&self, window: isize) -> Option<Placed> { self.0.placed(window) }
    fn set_place(&mut self, window: isize, to: Rect, size: bool) -> Result<Rect, String> { self.0.set_place(window, to, size) }
    fn set_maximized(&mut self, window: isize, on: bool) -> Result<(), String> { self.0.set_maximized(window, on) }
    fn cursor(&self) -> Point { self.0.cursor() }
    fn foreground(&self) -> crate::core::WindowInfo { self.0.foreground() }
    fn window_at(&self, p: Point) -> crate::core::WindowInfo { self.0.window_at(p) }
    fn element_at(&self, p: Point) -> Option<crate::core::Element> { self.0.element_at(p) }
    fn focused(&self) -> Option<crate::core::Element> { self.0.focused() }
    fn field_text(&self) -> Option<String> { self.0.field_text() }
    fn reads(&self) -> &crate::core::reads::Reads { self.0.reads() }
    fn stops_reading(&self) { self.0.stops_reading() }
    fn may_ask_front(&self) -> bool { self.0.may_ask_front() }
    fn ui_tree(&self, m: usize, d: usize) -> Option<Vec<crate::core::Node>> { self.0.ui_tree(m, d) }
    fn root_at(&self, p: Point) -> isize { self.0.root_at(p) }
    fn pressed(&self) -> Vec<String> { self.0.pressed() }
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
    fn small_windows(&self, pid: u32) -> Vec<isize> { self.0.small_windows(pid) }
    fn minimized(&self) -> Vec<(isize, WindowInfo)> { self.0.minimized() }
    fn in_menu(&self) -> bool { self.0.in_menu() }
    fn composes(&self) -> bool { self.0.composes() }
    fn taken(&self, keys: &[crate::core::keys::Key]) -> bool { self.0.taken(keys) }
    fn letters(&mut self, k: crate::core::keys::Key) { self.0.letters(k) }
    fn letters_end(&mut self) { self.0.letters_end() }
    fn put_above(&mut self, window: isize) { self.0.put_above(window) }
    fn put_behind(&mut self, window: isize) { self.0.put_behind(window) }
    fn find_windows(&self, app: &str) -> Vec<(isize, crate::core::WindowInfo)> { self.0.find_windows(app) }
    fn raise(&mut self, window: isize) -> Result<(), String> { self.0.raise(window) }
    fn start(&mut self, file: &str, argument: Option<&str>) -> Result<(), String> { self.0.start(file, argument) }
    fn show_page(&mut self, windows: &[isize], page: &str, title: &str) -> Option<isize> { self.0.show_page(windows, page, title) }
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
        "browser" => {
            sim.show_browser(p["app"].as_str());
            // Started by Real Browser.
            if p["marked"] == true {
                sim.marked.push(p["app"].as_str().unwrap_or("chrome.exe").into());
            }
        }
        "over" => sim.show_over(),
        "viewer" => sim.show_viewer(p["part"].as_str().unwrap_or("")),
        "slow" => {
            let n = |k: &str| p[k].as_u64().unwrap_or(0);
            sim.delays = (n("picture"), n("million"), n("elements"));
        }
        "moving" => {
            let n = |i: usize| p["at"][i].as_i64().unwrap_or(0) as i32;
            sim.moving = p["at"].is_array().then(|| Rect { x: n(0), y: n(1), width: n(2), height: n(3) });
        }
        "nothing" => sim.windows.clear(),
        "survey" => sim.show_survey(p["turned"] == true),
        "basics" => {
            sim.show_basics(p["loses"].as_str().and_then(|s| s.chars().next()), p["nameless"] == true);
            // He left another colour in Paint.
            if let (Some(b), true) = (sim.basics.as_mut(), p["colour"] == "Red") { b.colour = [237, 28, 36] }
        }
        "cover-corner" => sim.cover_corner_after(p["after"].as_u64().unwrap_or(0) as usize),
        "steal-focus" => sim.steal_focus_after(p["after"].as_u64().unwrap_or(0) as usize),
        "file-dialogs" => sim.show_file_dialogs(),
        "answers" => sim.answers = Some(100),
        // A program to draw and fill in (core/canvas.rs); a window made small; the user scrolls it, or picks another tool.
        "canvas" => {
            sim.show_canvas(p["x"].as_i64().unwrap_or(200) as i32, p["y"].as_i64().unwrap_or(100) as i32);
        }
        "canvas-button" => {
            let n = |k: &str| p[k].as_i64().unwrap_or(0) as i32;
            let trap = (p["after"].as_u64().unwrap_or(0) as usize, p["name"].as_str().unwrap_or("").to_string(), Rect { x: n("x"), y: n("y"), width: n("width"), height: n("height") });
            sim.canvas.iter_mut().for_each(|c| c.trap = Some(trap.clone()));
        }
        "small" => sim.make_small(p["app"].as_str().unwrap_or("")),
        "scrolled" => sim.canvas.iter_mut().for_each(|c| c.scrolled = p["by"].as_i64().unwrap_or(0) as i32),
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
        // A browser's window with a job's page, in front.
        "job-page" => sim.browser_page(p["title"].as_str().unwrap_or("Page"), {
            let n = |k: &str| p[k].as_i64().unwrap_or(0) as i32;
            Rect { x: n("x"), y: n("y"), width: n("width"), height: n("height") }
        }),
        "window" => sim.place(p["app"].as_str().unwrap_or(""), p["x"].as_i64().unwrap_or(0) as i32, p["y"].as_i64().unwrap_or(0) as i32),
        // Where the next programs open their windows.
        // A tab of the browser: its address and name; `active`: the one that shows.
        "page" => sim.pages.push((p["page"].as_str().unwrap_or("").into(), p["title"].as_str().unwrap_or("").into(), p["active"] == true)),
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
        // Before anything else: neither is a helper.
        if args.iter().any(|a| a == "--target") {
            return win::target::run();
        }
        if args.iter().any(|a| a == "--press") {
            return win::target::press_and_end();
        }
        if args.iter().any(|a| a == "--release") {
            return win::release_down();
        }
    }
    if args.iter().any(|a| ["--release", "--target", "--press"].contains(&a.as_str())) {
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
    let watched = shared.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(50));
        let _ = report::guard(|| watched.watch(watched.pointer_on_own()));
    });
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
        desktop: Mutex::new(desktop), overlay, shown: AtomicBool::new(false), busy: AtomicBool::new(false), hashes: Mutex::new(None), looked: Mutex::default(), read: Mutex::new(None), tries: Mutex::new(None), marks: Mutex::default(), change: Mutex::new(None), works_in: Mutex::new(None), answered: AtomicBool::new(false), seq: AtomicU64::new(0),
        snapshot: AtomicU64::new(0), last_physical: AtomicU64::new(now_ms()), touched: AtomicU64::new(0), last_touch: AtomicU64::new(0), last_sent: AtomicU64::new(0), over: AtomicBool::new(false), esc: Mutex::default(), user: Mutex::default(), told_busy: AtomicBool::new(false), unlisted: AtomicBool::new(false),
        mapping: Mutex::new(Mapping::default()), working: Mutex::new(None), workplace: Mutex::default(), backend, stretch: Mutex::new(None), stretch_stop: AtomicBool::new(false), pace: Mutex::default(), paper: Mutex::default(), unwatched: None,
    };
    #[cfg(windows)]
    if backend == "win" {
        return win::build(common);
    }
    Ok(common(Box::new(SimBox(crate::core::sim::SimDesktop::scene())), Box::new(Recorded::default())))
}
