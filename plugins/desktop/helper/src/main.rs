//! pkm-desktop-helper: the only part of PKM Desktop Control that sees the screen and uses the mouse and keyboard.
//!
//! Started by the pkm.desktop plugin through `pkm.process` (privilege `desktop`), it speaks one JSON message per line on
//! stdin/stdout: requests `{id, op, …}` → `{id, ok: true, result}` / `{id, ok: false, error}`, and events `{event, …}`.
//! It has no network access of its own and writes nothing to disk; frames exist only in memory and leave it as base64
//! JPEG in the `observe` reply. The user always wins: physical input pauses the agent here, without asking PKM.
//!
//! `--backend sim` runs the scripted fake desktop (tests, Linux); `--backend win` (default on Windows) the real one; `--backend x11`
//! (feature `x11`, never shipped) real Linux programs on a virtual display.
//! `--release` only lets go of modifier keys and mouse buttons that are down: the plugin runs it after a helper that was
//! ended from outside in the middle of an action.
//!
//! It never ends silently: a panic becomes the error of the request (or an `error` event), a native crash one stderr line.

mod core;
#[cfg(any(test, feature = "fake"))]
mod fake;
mod own;
mod kept;
mod paint;
mod change;
mod cover;
mod show;
mod tries;
#[cfg(windows)]
mod crash;
#[cfg(windows)]
mod win;
#[cfg(all(target_os = "linux", feature = "x11"))]
mod x11;

use crate::core::engine::{self, Mapping};
use crate::core::frame;
use crate::core::hands::{Target, Test, TEST_APP};
use crate::core::guard::{EscEsc, InputFrom, Interrupt, Stop};
use crate::core::held::{self, Held};
use crate::core::mark::{self, Act};
use crate::core::motion::Speed;
use crate::core::open::{self, Verdict};
use crate::core::placement::{self, Placed};
use crate::core::report::{self, lock};
use crate::core::screens::{self, Ahead, Monitor, Step, Workplace};
use crate::core::user::{Change, User};
use crate::core::ways::Ways;
use crate::core::{now_ms, policy, Desktop, Point, Rect, WindowInfo};
use base64::Engine as _;
use serde_json::{json, Value};
use std::io::{BufRead, Write};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
/// Exit codes of our own: the thread that draws and watches the user's input ended; the desktop cannot be used at all.
pub const EXIT_BROKEN: i32 = 70;
/// What it was built from (scripts/helper-source.mjs); a test compares it with the source.
const SOURCE: &str = match option_env!("PKM_HELPER_SOURCE") { Some(s) => s, None => "" };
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
    /// For pictures of it: every stroke, on the fake desktop.
    fn inks(&self) -> Value {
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
    /// Programs in whose consoles the user lets this task type (core/console.rs).
    consoles: Vec<String>,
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
    /// The user's own words for the task: a file they name is no secret (core/cover.rs).
    names: String,
    /// Names that are always his.
    hidden: Vec<String>,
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
    /// What is the user's among documents and files (core/his.rs).
    keep: Mutex<core::his::Keep>,
    /// The way that is given for this task, and what was sent.
    pub ways: Arc<Ways>,
    out: Mutex<std::io::Stdout>,
    pub interrupt: Arc<Interrupt>,
    pub(crate) show: show::Stand,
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
    /// What programs say they are, by process.
    pub(crate) said: Mutex<std::collections::HashMap<u32, Vec<String>>>,
    /// The window whose names were covered last, where it was, and its elements: with a dialog in front of it nobody reads it again.
    pub(crate) behind: Mutex<Option<(isize, Rect, Vec<core::Node>)>>,
    /// A program that is tried out, and its buttons that were learned.
    pub(crate) tries: Mutex<Option<tries::Tries>>,
    pub(crate) marks: Mutex<tries::Marks>,
    /// How a view looked before something was tried in it.
    pub(crate) view: Mutex<Option<crate::core::frame::Bgra>>,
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
    folders: Mutex<core::folders::Folders>,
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
    /// Until when PKM's own windows stay out of pictures; 0: they are in them.
    hidden: AtomicU64,
    /// How the window in front moves and how quick it is (core/still.rs).
    still: Mutex<core::still::Known>,
    /// The steps of the last batch, with their places before and after; only in memory.
    batch: Mutex<Vec<core::batch::Did>>,
    /// What is to be drawn (paint.rs).
    pictures: Mutex<paint::Pictures>,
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

    /// He writes at the foot of the task list (`begins`): keyboard and mouse are his, so PKM stops at once. `ends`: without a word; `said`: what, and with which picture.
    pub fn writes(&self, is: &str, text: &str, picture: Option<Value>) {
        self.last_physical.store(now_ms(), Ordering::SeqCst);
        if is == "begins" { self.pause(json!({ "event": "takeover", "reason": "words" })); }
        let mut event = json!({ "event": "words", "is": is });
        if !text.is_empty() { event["text"] = json!(text); }
        if let Some(p) = picture { event["picture"] = p; }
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
        if let Some(w) = window { lock(&self.folders).touched(w); }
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
        self.touch();
        self.user_acts("click", window, own, from, |u| u.pressed(own, now_ms()));
    }

    pub fn physical_release(&self) {
        lock(&self.user).released(now_ms());
    }

    pub fn physical_wheel(&self, window: Option<isize>, own: bool, from: InputFrom) {
        self.touch();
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

    /// Which folder windows are new, and whose.
    fn folders(&self, desktop: &dyn Desktop) -> Vec<isize> {
        let open: Vec<isize> = desktop.windows().into_iter().filter(|(_, w, _)| core::folders::is_folder(w)).map(|(id, ..)| id).collect();
        lock(&self.folders).notice(&open, self.last_physical.load(Ordering::SeqCst), now_ms());
        open
    }

    /// The task is over, done or not: the folders it opened are closed. How many.
    fn close_folders(&self, close: bool, keep: bool) -> usize {
        let mut desktop = lock(&self.desktop);
        let open = self.folders(desktop.as_ref());
        let ours = lock(&self.folders).end(&open, keep);
        if close { ours.into_iter().filter(|id| desktop.close_folder(*id).is_ok()).count() } else { 0 }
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
    let max = tree["maxNodes"].as_u64().unwrap_or(150).clamp(1, 6000) as usize;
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
        let at = window.and_then(|w| w.intersect(n.element.rect)).unwrap_or(n.element.rect);
        let (size, at) = ([at.width, at.height], at.center());
        v["at"] = json!({ "x": at.x, "y": at.y });
        // Where a place inside of it matters, or where it ends: a slider, a button that is a list as well, a tab.
        if n.element.opens || matches!(n.element.role.as_str(), "slider" | "thumb" | "tab item" | "window") {
            v["size"] = json!(size);
        }
        if tree["places"] == true {
            // For what he showed: a point in a drawing, or beside a thing without a name, needs all of the place.
            v["on"] = json!(n.element.rect);
        }
        v
    }).collect();
    for (i, e) in marks.iter().enumerate() {
        let (mut v, at) = (element_json(map, e), e.rect.center());
        (v["id"], v["parent"], v["at"], v["mark"]) = (json!(format!("e{}@s{snapshot}", asked.len() + i)), Value::Null, json!({ "x": at.x, "y": at.y }), json!(true));
        nodes.push(v);
    }
    let truncated = nodes.len() >= max;
    let mut out = json!({ "snapshot": format!("s{snapshot}"), "window": desktop.foreground().title, "nodes": nodes, "truncated": truncated });
    if readable {
        let mut names = crate::cover::found(shared, desktop, &asked).names;
        names.extend(crate::cover::elsewhere(shared, desktop));
        names.sort();
        names.dedup();
        if !names.is_empty() { out["private"] = json!(names); }
    }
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
    let mut out = json!({ "frontId": desktop.front().map(|f| f.id), "foreground": foreground, "uiTree": tree_json(shared, desktop.as_ref(), &p["uiTree"], &map, here && refused.is_none()) });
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
    let front_id = desktop.front().map(|f| f.id);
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
    let mut just = false;
    // `own`: only of a window of the task.
    let others = image["own"] == true && !desktop.may_ask_front();
    if what != "none" && !(what == "window" && (refused.is_some() || others)) {
        // Names of his files and documents are covered: what stands where, the elements say. They are read once, for the picture and for the words.
        let want = p.get("uiTree").filter(|t| t.is_object());
        let front_id = front.map(|f| f.id);
        let kept = lock(&shared.read).take().filter(|(at, id, _)| want.is_none_or(|t| t["same"] == true) && now_ms().saturating_sub(*at) < 1500 && front_id == Some(*id));
        let nodes = match kept { Some((.., nodes)) => nodes, None if here && refused.is_none() => desktop.ui_tree(want.and_then(|t| t["maxNodes"].as_u64()).unwrap_or(700).clamp(1, 1500) as usize, want.and_then(|t| t["depth"].as_u64()).unwrap_or(25).clamp(1, 60) as usize).unwrap_or_default(), None => Vec::new() };
        crate::cover::hide(shared, desktop.as_ref(), &mut shot, area, &nodes);
        if !nodes.is_empty() { *lock(&shared.read) = front_id.map(|id| (now_ms(), id, nodes)); just = true; }
        took("cover", &mut part);
        let shown = if region == area { shot } else { shot.crop(inside(region)).ok_or("the picture would be empty")? };
        // Models take images up to ~512 KiB (Copilot through VS Code): lower the quality, then the size, until it fits.
        let max_bytes = p["maxBytes"].as_u64().unwrap_or(480_000) as usize;
        let (mut rgb, _) = frame::downscale(&shown, max_edge);
        let mut jpeg = frame::encode_jpeg(&rgb, quality)?;
        let mut edge = max_edge;
        for q in [55u8, 45, 40, 40, 40] {
            if jpeg.len() <= max_bytes {
                break;
            }
            if q == 40 {
                edge = edge * 3 / 4;
                (rgb, _) = frame::downscale(&shown, edge.max(320));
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
        "frontId": front_id, "foreground": foreground, "changed": changed, "mime": "image/jpeg",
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
        let mut tree = tree.clone();
        if just && tree.is_object() { tree["same"] = json!(true); }
        out["uiTree"] = tree_json(shared, desktop.as_ref(), &tree, &map, here && refused.is_none());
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

struct Real<'a>(&'a mut dyn Desktop, &'a engine::Context<'a>);
impl core::still::Bench for Real<'_> {
    fn shoot(&mut self, r: Rect) -> Result<core::frame::Bgra, String> {
        let mut shot = self.0.capture(r)?;
        // Of a whole window: what lies over it and is not its own does not count.
        if r.width as i64 * r.height as i64 > 150_000 {
            let all = self.0.pieces();
            let group = self.0.front().map(|f| core::pieces::group(&all, f.id)).unwrap_or_default();
            for q in core::pieces::foreign(r, &all, &group) { shot.black(Rect { x: q.x - r.x, y: q.y - r.y, ..q }); }
        }
        Ok(shot)
    }
    fn act(&mut self, actions: &[Value]) -> engine::Outcome { engine::run(self.0, actions, self.1) }
    fn text(&mut self, p: Point) -> Option<String> { self.0.element_at(p).filter(|e| !e.password).map(|e| e.value.filter(|v| !v.is_empty()).unwrap_or(e.name)) }
    fn now(&self) -> u64 { now_ms() }
    fn sleep(&mut self, ms: u64) { std::thread::sleep(std::time::Duration::from_millis(ms)); }
    fn window(&self) -> Option<Rect> { self.0.front().map(|f| f.area) }
    fn windows(&self) -> Vec<core::still::Win> {
        let all = self.0.pieces();
        let Some(front) = self.0.front() else { return Vec::new() };
        let mut own: Vec<_> = core::pieces::group(&all, front.id).into_iter().filter(|p| !p.tip).map(|p| core::still::Win { id: p.id, rect: p.rect, title: self.0.text_of(p.id) }).collect();
        own.sort_by_key(|w| w.id != front.main);
        own
    }
    fn busy(&self) -> bool { self.0.at_work() }
    fn clips(&self) -> u64 { self.0.clips() }
}
/// `{only?: [ids], before?: true}`: the places of the last batch in one picture, numbered, for whoever has to look at the doubtful ones.
fn batch_sheet(shared: &Shared, p: &Value) -> Result<Value, String> {
    let only = strings(&p["only"]);
    let all = lock(&shared.batch);
    let some: Vec<_> = all.iter().filter(|d| d.after.is_some() && (only.is_empty() || only.contains(&d.id))).take(40).collect();
    if some.is_empty() { return Err("there is no picture of these".into()); }
    let desktop = lock(&shared.desktop);
    let nodes = desktop.ui_tree(700, 25).unwrap_or_default();
    let covered = |d: &core::batch::Did, mut b: core::frame::Bgra| { if let Some(at) = d.see { crate::cover::hide(shared, desktop.as_ref(), &mut b, at, &nodes); } b };
    let cells: Vec<_> = some.iter().enumerate().map(|(i, d)| core::survey::Cell { n: i + 1, icon: d.before.clone().filter(|_| p["before"] == true).map(|b| covered(d, b)), came: d.after.clone().map(|b| covered(d, b)) }).collect();
    let s = core::survey::sheet(&cells);
    let jpeg = core::frame::encode_jpeg(&s, 80)?;
    Ok(json!({ "ids": some.iter().map(|d| d.id.clone()).collect::<Vec<_>>(), "width": s.width, "height": s.height, "mime": "image/jpeg", "data": base64::Engine::encode(&base64::engine::general_purpose::STANDARD, jpeg) }))
}

/// PKM's own windows stay out of pictures while steps follow each other: taking them out for each one costs some frames.
fn hide(shared: &Shared, desktop: &mut dyn Desktop) {
    if shared.hidden.swap(now_ms() + 60_000, Ordering::SeqCst) == 0 { desktop.leave_out(true); }
}

fn act(shared: Arc<Shared>, id: Value, p: Value) {
    if shared.busy.swap(true, Ordering::SeqCst) {
        shared.emit(json!({ "id": id, "ok": false, "error": "busy: another batch is running" }));
        return;
    }
    std::thread::spawn(move || {
        let reply = report::guard(|| {
            let (blocked, allowed, only, consoles, active, paused) = {
                let s = lock(&shared.session);
                (s.blocked.clone(), s.allowed.clone(), s.only.clone(), s.consoles.clone(), s.active, s.paused)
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
            if let Ok(d) = shared.desktop.try_lock() { shared.folders(d.as_ref()); }
            // Many steps, each looked at by itself (core/batch.rs), or one.
            let steps = p["steps"].as_array();
            let actions: Vec<Value> = steps.map_or_else(|| p["actions"].as_array().cloned().unwrap_or_default(), |s| s.iter().flat_map(|s| s["do"].as_array().cloned().unwrap_or_default()).collect());
            if let Some(why) = shared.ways.refuses(&actions) {
                return json!({ "status": "other-way", "reason": why, "results": [] });
            }
            // The user is asked about this step only when it could be done.
            if p["dry"] == true {
                return json!({ "status": "completed", "results": [] });
            }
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
            let ctx = engine::Context { speed, pace: *lock(&shared.pace), pause: &Shared::exactly, blocked: &blocked, allowed: &allowed, only: &only, consoles: &consoles, keep: &shared.keep, front: p["in"].as_i64().filter(|n| *n >= 0).map(|n| n as isize), interrupt: &shared.interrupt, map, screens: &monitors, within,
                point: &|pt| overlay.point(Some(pt), (speed == Speed::Brisk).then_some(core::motion::BRISK_MS)), on_drag: &|pt| overlay.drag(pt), on_act: &|act, ms| overlay.act(act, ms), on_target: &|r| overlay.target(r),
                home, opening: &|app, before| { lock(&shared.workplace).0.opening(app, before); overlay.opening(true) },
                kin: &|app| lock(&shared.session).only.push(app.into()),
                bring: &|desktop, id| shared.uses(desktop, id), arrived: &|desktop| drop(shared.follow(desktop)), make_way: &|targets| overlay.make_way(targets), held: &|| overlay.held(),
                sleep: &|ms| std::thread::sleep(std::time::Duration::from_millis(ms)) };
            if let Some(steps) = steps {
                let mut desktop = lock(&shared.desktop);
                hide(&shared, desktop.as_mut());
                let (r, did) = core::batch::run(&mut Real(desktop.as_mut(), &ctx), &mut lock(&shared.still), steps);
                drop(desktop);
                *lock(&shared.batch) = did;
                return r;
            }
            // The window it began in: places in it are kept as parts of it.
            let front = lock(&shared.desktop).front().map(|f| json!([f.rect.x, f.rect.y, f.rect.width, f.rect.height]));
            let mut seen = Value::Null;
            let outcome = if p["until"] == "changed+still" {
                let mut desktop = lock(&shared.desktop);
                hide(&shared, desktop.as_mut());
                let mut b = Real(desktop.as_mut(), &ctx);
                let mut known = lock(&shared.still);
                let last = actions.last().cloned().unwrap_or_default();
                match known.before(&mut b, None) {
                    Err(e) => return json!({ "status": "failed", "reason": e, "results": [] }),
                    Ok(before) => {
                        let o = core::batch::does(&mut b, &actions, true, &mut Default::default());
                        let sent = now_ms();
                        if o.status == "completed" {
                            seen = known.after(&mut b, &before, sent, core::batch::kind(last["type"].as_str().unwrap_or("")), p["expect"].as_str().unwrap_or("picture"), p["mostMs"].as_u64(), false).map_or_else(|e| json!({ "error": e }), |s| s.value);
                            // Nothing to be seen: what the thing it was about says of itself.
                            if seen["changed"] == false {
                                let on = engine::point_of(&map, &last).and_then(|q| b.0.above(q).into_iter().find(|e| !e.name.trim().is_empty())).or_else(|| b.0.focused()).filter(|e| !e.password);
                                seen["on"] = on.map_or(Value::Null, |e| json!({ "role": e.role, "name": e.name, "value": e.value, "state": e.state }));
                            }
                            seen["waits"] = known.told(now_ms());
                        }
                        o
                    }
                }
            } else {
                let mut desktop = lock(&shared.desktop);
                let o = engine::run(desktop.as_mut(), &actions, &ctx);
                lock(&shared.still).unwatched();
                o
            };
            shared.ways.opened(&actions, &outcome.results);
            json!({ "seen": seen, "window": front, "status": outcome.status, "results": outcome.results, "reason": outcome.reason,
                "handoff": outcome.handoff.map(|(kind, reason, w)| json!({ "kind": kind, "reason": reason, "window": w.map(|w| json!({ "app": w.app, "title": w.title })) })) })
        });
        if reply.is_err() {
            shared.release_held();
        }
        shared.overlay.target(None);
        shared.overlay.opening(false);
        shared.overlay.back();
        if shared.hidden.load(Ordering::SeqCst) != 0 { shared.hidden.store(now_ms() + 2000, Ordering::SeqCst); }
        shared.busy.store(false, Ordering::SeqCst);
        shared.emit(match reply {
            Ok(result) => json!({ "id": id, "ok": true, "result": result }),
            Err(e) => json!({ "id": id, "ok": false, "error": format!("internal error in the desktop helper: {e}") }),
        });
    });
}

type Tries<'a> = dyn FnMut(&mut dyn Target) -> Value + 'a;

#[cfg(any(test, feature = "fake"))]
use fake::test_on as on_fake;
#[cfg(not(any(test, feature = "fake")))]
fn on_fake(_test: &mut Tries, _pretend: &Value) -> Value {
    Value::Null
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
    // Here and not later: a Stop that comes while it still waits for his hand counts.
    shared.interrupt.clear();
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
                if shared.interrupt.get() == Stop::Stop || now_ms().saturating_sub(shared.last_touch.load(Ordering::SeqCst)) > 1000 {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            if shared.interrupt.get() == Stop::Stop { return Ok(json!({ "at": now_ms(), "done": false, "why": "stopped", "list": [] })); }
            again();
            // He takes his own picture and looks at it in peace: PKM's list would lie over it. Moving the mouse stops the drawing.
            if p["picture"] == true {
                shared.unlisted.store(true, Ordering::SeqCst);
                shared.show_status("working", "", "", &Value::Null);
            }
            let mut desktop = lock(&shared.desktop);
            let monitors = desktop.monitors();
            let mut test = |target: &mut dyn Target| Test { desktop: desktop.as_mut(), target, interrupt: &shared.interrupt, app: app.clone(), touched: &|| shared.touched.load(Ordering::SeqCst), again: &again, sleep: &|ms| std::thread::sleep(std::time::Duration::from_millis(ms)), now: &now_ms,
                pause: &Shared::exactly, progress: &|mut p| { p["event"] = json!("hands"); shared.emit(p) }, dies: &dies, words: &p["words"], asks: p["asks"].as_u64().unwrap_or(0), known: &p["known"], limits: p["limits"] == true, done: Vec::new(), seed: p["seed"].as_u64().unwrap_or_else(now_ms) % 100_000, only: strings(&p["only"]), pictures: Vec::new() }.does_all(p["picture"] == true);
            // Why the window of its own did not work, if it did not: then the test runs in one of the helper.
            let (mut result, window) = if sim { (on_fake(&mut test, &p["pretend"]), None) } else { in_a_window(&mut test) };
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
            let ms = overlay.point(Some(at.center()), p["ms"].as_u64().map(core::mark::quick_row));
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

/// The icons that this shows are there before it is drawn. Gives back the one of the bar.
fn icons_of(shared: &Arc<Shared>, p: &Value) -> Value {
    let rows = p["rows"].as_array().into_iter().flatten();
    let all: Vec<String> = [&p["icon"]].into_iter().chain(rows.flat_map(|r| r["icons"].as_array().into_iter().flatten().chain(r["items"].as_array().into_iter().flatten().map(|i| &i["icon"])))).filter_map(|v| v.as_str().map(str::to_string)).collect();
    if !all.is_empty() { core::icons::load(&all, |id| shared.desktop.try_lock().ok().map(|d| d.program_icon(id))); }
    p["icon"].clone()
}

fn open_program(shared: &Arc<Shared>, p: &Value) -> Result<Value, String> {
    let (id, blocked, allowed) = (p["entry"].as_str().unwrap_or(""), strings(&p["blocked"]), strings(&p["allowed"]));
    let mut desktop = lock(&shared.desktop);
    let exe = match desktop.programs().into_iter().find(|x| x.id == id) {
        Some(x) => x.exe,
        None if core::open::is_program(id) => id.rsplit(['\\', '/']).next().unwrap_or("").to_string(),
        None => return Err("gone: it is not in Windows' list any more".into()),
    };
    if core::programs::never(&exe, &blocked, &allowed).is_some() { return Err("never: PKM does not work in this program".into()); }
    desktop.start(&core::open::starts(id), None).map(|_| json!({ "exe": exe })).map_err(|e| format!("failed: {e}"))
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
                "source": SOURCE, "features": { "stream": false, "screens": true, "uiTree": true, "overlay": shared.backend == "win", "elementTargets": true, "speed": true } }))
        }
        "session.begin" if shared.show.on.load(Ordering::SeqCst) => Err("busy: the user shows PKM something".into()),
        // Named by the task, or he said yes: this page may be changed, this file written over.
        "keep.allow" => {
            let desktop = lock(&shared.desktop);
            let mut k = lock(&shared.keep);
            if p["front"] == true { k.allow_front(desktop.as_ref()) } else if p["still"] == true { k.still.push(p["window"].as_i64().unwrap_or(0) as isize) } else if p["turn"] == true { k.turns.push(p["window"].as_i64().unwrap_or(0) as isize) } else if p["drop"] == true { k.drops.push(p["window"].as_i64().unwrap_or(0) as isize) } else if let Some(f) = p["file"].as_str() { k.files.push(f.rsplit(['/', '\\']).next().unwrap_or(f).trim().to_lowercase()) } else { k.allow(p["window"].as_i64().unwrap_or(0) as isize, p["name"].as_str().unwrap_or("")) }
            Ok(json!({}))
        }
        "console.allow" => {
            let app = p["app"].as_str().filter(|a| !a.is_empty()).map(str::to_string);
            app.ok_or_else(|| "which program?".to_string()).map(|a| { lock(&shared.session).consoles.push(a); json!({}) })
        }
        "session.begin" => {
            let only = strings(&p["only"]);
            let limit = only.len();
            {
                let mut s = lock(&shared.session);
                *s = Session { active: true, paused: false, handed: false, blocked: strings(&p["blocked"]), allowed: strings(&p["allowed"]), only, consoles: strings(&p["consoles"]),
                    speed: p["speed"].as_str().and_then(Speed::parse), continues: p["continues"] != false, elsewhere: false, asked: false, state: String::new(), labels: p["labels"].clone(),
                    title: p["title"].as_str().unwrap_or("").chars().take(120).collect(), names: p["title"].as_str().unwrap_or("").into(), hidden: strings(&p["hidden"]) };
            }
            crate::core::open::choose(&p["programs"], false);
            if p["places"].is_object() {
                shared.overlay.places(&p["places"]);
            }
            {
                let desktop = lock(&shared.desktop);
                desktop.reads().begin(desktop.with_windows(), &lock(&shared.session).only);
                lock(&shared.keep).begin(p["keep"].is_object(), p["keep"]["asks"] == true, desktop.as_ref());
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
            {
                let desktop = lock(&shared.desktop);
                let open: Vec<isize> = desktop.windows().into_iter().filter(|(_, w, _)| core::folders::is_folder(w)).map(|(id, ..)| id).collect();
                lock(&shared.folders).begin(&open, now_ms());
            }
            shared.status_text("working");
            shared.begins(true);
            // The plugin checks that the whole limit arrived: a helper that would not enforce it must not run the task.
            Ok(json!({ "active": true, "only": limit, "ways": shared.ways.begin(&strings(&p["ways"])) }))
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
        "panel" => shared.overlay.panel(&json!({ "stop": p["stop"], "title": p["title"], "usage": p["usage"], "sees": p["sees"], "steps": p["steps"], "tools": p["tools"], "part": p["part"], "short": p["short"], "copy": p["copy"], "trail": p["trail"], "say": p["say"], "icon": icons_of(shared, p) })).map(|()| json!({ "shown": true })),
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
            icons_of(shared, p);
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
        // A view that says nothing of itself: `keep` how it looks now, `against`: how much of it is different since, and where the part in it is and was.
        "view" => (|| {
            let mut desktop = lock(&shared.desktop);
            let info = desktop.foreground();
            let s = lock(&shared.session);
            if let Some(why) = policy::refusal(&info, &s.blocked, &s.allowed).or_else(|| policy::outside(&info, &s.only)) { return Err(why); }
            drop(s);
            let n = |i: usize| p["at"][i].as_i64().unwrap_or(0) as i32;
            let shot = desktop.capture(Rect { x: n(0), y: n(1), width: n(2).max(1), height: n(3).max(1) })?;
            let mut kept = lock(&shared.view);
            let out = kept.as_ref().filter(|_| p["against"] == true).map(|k| crate::core::figures::seen(k, &shot));
            let part = crate::core::figures::part(&shot);
            if p["keep"] == true { *kept = Some(shot); }
            Ok(json!({ "since": out, "part": part }))
        })(),
        // How the text at this place looks: lines, their height, how far they reach.
        "rows" => (|| {
            let mut desktop = lock(&shared.desktop);
            let info = desktop.foreground();
            let s = lock(&shared.session);
            if let Some(why) = policy::refusal(&info, &s.blocked, &s.allowed).or_else(|| policy::outside(&info, &s.only)) { return Err(why); }
            drop(s);
            let front = desktop.front().ok_or("no window is in front")?;
            let n = |i: usize| p["at"][i].as_i64().unwrap_or(0) as i32;
            let area = Rect { x: n(0), y: n(1), width: n(2), height: n(3) }.intersect(front.rect).ok_or("not in this window")?;
            Ok(crate::core::rows::rows(&desktop.capture(area)?))
        })(),
        // Every field and text of the program in front, whole: for PKM itself, to know whether something of his is in it, and whether it is as it was.
        // A folder of its own for what a run makes, among his documents: nothing of his is ever overwritten. The plugin itself cannot look there.
        "place.make" => (|| {
            let plain = |v: &Value| v.as_str().unwrap_or("").chars().filter(|c| !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') && !c.is_control()).collect::<String>().trim_matches(['.', ' ']).to_string();
            let (folder, name) = (plain(&p["folder"]), plain(&p["name"]));
            if folder.is_empty() || name.is_empty() { return Err("a folder and a name".into()); }
            let top = documents().join("PKM");
            let dir = (1..1000).map(|n| top.join(if n == 1 { folder.clone() } else { format!("{folder} ({n})") })).find(|d| !d.exists()).ok_or("no free folder")?;
            std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
            Ok(json!({ "file": dir.join(name).to_string_lossy() }))
        })(),
        // A copy of a file that has to stay as it is, for as long as this program runs; and the file made that again, byte for byte and with its time, when it is another one now.
        "file.keep" => kept::keep(p),
        "file.back" => kept::back(p),
        "file.look" => {
            let m = std::fs::metadata(p["path"].as_str().unwrap_or("")).ok().filter(|m| m.is_file());
            Ok(m.map_or(Value::Null, |m| json!({ "size": m.len(), "modified": m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64) })))
        }
        "front" => Ok(lock(&shared.desktop).front().map_or(Value::Null, |f| json!({ "window": [f.rect.x, f.rect.y, f.rect.width, f.rect.height] }))),
        "texts" => (|| {
            let desktop = lock(&shared.desktop);
            let info = desktop.foreground();
            let s = lock(&shared.session);
            if let Some(why) = policy::refusal(&info, &s.blocked, &s.allowed).or_else(|| policy::outside(&info, &s.only)) {
                return Err(why);
            }
            drop(s);
            let window = desktop.front().map(|f| f.rect).unwrap_or_default();
            Ok(json!({ "window": [window.x, window.y, window.width, window.height], "texts": desktop.texts().map(|all| all.into_iter().map(|t| json!({ "role": t.role, "name": t.name, "rect": [t.rect.x, t.rect.y, t.rect.width, t.rect.height], "text": t.text, "look": t.look, "fixed": t.fixed })).collect::<Vec<_>>()) }))
        })(),
        // How the largest text looks, piece by piece.
        "text.runs" => (|| {
            let desktop = lock(&shared.desktop);
            let info = desktop.foreground();
            let s = lock(&shared.session);
            if let Some(why) = policy::refusal(&info, &s.blocked, &s.allowed).or_else(|| policy::outside(&info, &s.only)) {
                return Err(why);
            }
            drop(s);
            Ok(json!({ "runs": desktop.text_runs() }))
        })(),
        // Where the paper of the drawing program in front is, and the colours at places of the screen.
        // Corners and edges of what is shown in a part of the window in front, as places of the screen.
        "view.marks" => (|| {
            let mut desktop = lock(&shared.desktop);
            let front = desktop.front().ok_or("no window is in front")?;
            let info = desktop.foreground();
            let s = lock(&shared.session);
            if let Some(why) = policy::refusal(&info, &s.blocked, &s.allowed).or_else(|| policy::outside(&info, &s.only)) {
                return Err(why);
            }
            drop(s);
            let n = |i: usize, other: i32| p["at"][i].as_i64().map_or(other, |v| v as i32);
            let r = front.rect;
            let area = r.intersect(Rect { x: n(0, r.x), y: n(1, r.y), width: n(2, r.width), height: n(3, r.height) }).ok_or("that is outside of the window")?;
            let off: Vec<Rect> = p["off"].as_array().into_iter().flatten().map(|q| { let n = |i: usize| q[i].as_i64().unwrap_or(0) as i32; Rect { x: n(0) - area.x, y: n(1) - area.y, width: n(2), height: n(3) } }).collect();
            let m = crate::core::corners::find(&desktop.capture(area)?, p["most"].as_u64().unwrap_or(60) as usize, &off);
            Ok(json!({ "corners": m.corners.iter().map(|c| [c.0 + area.x, c.1 + area.y]).collect::<Vec<_>>(), "edges": m.edges.iter().map(|e| [e.0 + area.x, e.1 + area.y, e.2]).collect::<Vec<_>>() }))
        })(),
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
            // `at`, `blank`: it is known where it is and what colour it has; covered all over, it would not be found any more.
            let known = p["at"].as_array().filter(|a| a.len() == 4).map(|a| { let n = |i: usize| a[i].as_i64().unwrap_or(0) as i32; Rect { x: n(0), y: n(1), width: n(2), height: n(3) } }).and_then(|r| r.intersect(area))
                .map(|r| (Rect { x: r.x - area.x, y: r.y - area.y, ..r }, [0, 1, 2].map(|i| p["blank"][i].as_u64().unwrap_or(255) as u8)));
            let found = known.or_else(|| crate::core::paper::find(&shot));
            // A thin line on a screen of 150 % may be a pixel beside: what is least like the paper counts.
            let paper = found.map_or([255; 3], |f| f.1);
            let colour = |x: i64, y: i64| (-1..=1).flat_map(|dx| (-1..=1).map(move |dy| (dx, dy))).filter_map(|(dx, dy)| one(x + dx, y + dy)).max_by_key(|c| c.iter().zip(paper).map(|(a, b)| a.abs_diff(b) as u32).sum::<u32>());
            // `keep`: this is how it looks before something is drawn; `figures`: what is on it, `new`: since then.
            let crop = found.map(|(r, _)| crate::core::frame::Bgra { width: r.width as usize, height: r.height as usize, data: (0..r.height as usize).flat_map(|y| { let i = ((r.y as usize + y) * shot.width + r.x as usize) * 4; shot.data[i..i + r.width as usize * 4].iter().copied() }).collect() });
            // Exactly how many points of it are not the paper's colour; its edge is not asked.
            let ink = crop.as_ref().filter(|_| p["ink"] == true).map(|c| (6..c.height.saturating_sub(6)).flat_map(|y| (6..c.width.saturating_sub(6)).map(move |x| (y * c.width + x) * 4)).filter(|i| [c.data[i + 2], c.data[i + 1], c.data[*i]].iter().zip(paper).map(|(a, b)| a.abs_diff(b) as u32).sum::<u32>() > 60).count());
            let mut kept = lock(&shared.paper);
            let figures = p["figures"].as_str().and_then(|what| crop.as_ref().map(|c| crate::core::figures::figures(c, if what == "new" { kept.as_ref() } else { None }, paper)));
            let relation = crop.as_ref().zip(kept.as_ref()).filter(|_| p["against"] == true).map(|(c, k)| crate::core::figures::relation(k, c, paper));
            if p["keep"] == true {
                *kept = crop;
            }
            drop(kept);
            Ok(json!({ "relation": relation, "ink": ink, "figures": figures, "window": n(front.rect), "app": info.app, "scale": screen.map(|m| m.scale), "paper": found.map(|(r, _)| n(Rect { x: r.x + area.x, y: r.y + area.y, ..r })), "colour": found.map(|f| f.1),
                "at": p["points"].as_array().into_iter().flatten().map(|q| colour(q[0].as_i64().unwrap_or(-1), q[1].as_i64().unwrap_or(-1))).collect::<Vec<_>>() }))
        })(),
        "tries.tip" => tries::tip(shared),
        "tries.sheet" => tries::sheet(shared, p),
        "tries.end" => { *lock(&shared.tries) = None; Ok(json!({})) }
        "marks.learn" => {
            let mut r = tries::learn(shared, p);
            r["version"] = json!(lock(&shared.desktop).version(p["app"].as_str().unwrap_or("")));
            Ok(r)
        }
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
        "paint.read" => paint::read(shared, p),
        "paint.canvas" => paint::canvas(shared, p),
        "paint.again" => paint::again(shared),
        "paint.tools" => paint::tools(shared, p),
        "paint.own" => paint::own(shared, p),
        "paint.tile" => paint::tile(shared, p),
        "paint.sheet" => paint::sheet(shared, p),
        "paint.compare" => paint::compare(shared, p),
        "paint.jpeg" => paint::jpeg(shared, p),
        "paint.stop" => paint::stop(shared),
        "paint.draw" => {
            paint::draw(shared.clone(), id.clone(), p.clone());
            return None;
        }
        "ways" => Ok(shared.ways.told()),
        "waits" => Ok(lock(&shared.still).told(now_ms())),
        "batch.sheet" => batch_sheet(shared, p),
        "act" | "batch" => {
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
            let closed = shared.close_folders(p["tidy"] == true, p["keepFront"] == true);
            let back = if back { shared.put_back() } else { 0 };
            Ok(json!({ "ended": true, "putBack": back, "closed": closed }))
        }
        #[cfg(any(test, feature = "fake"))]
        op if op.starts_with("sim.") && shared.backend != "win" => fake::asked(shared, op, p),
        "about" => show::about(shared, p),
        // Controls that must not be asked what is in them: those found out before are told (`know`), all are said.
        "silent" => {
            for k in p["know"].as_array().into_iter().flatten().take(200) {
                if let (Some(app), Some(id)) = (k[0].as_str(), k[1].as_str()) { core::tree::keeps_silent(app, id) }
            }
            Ok(json!({ "all": core::tree::silent() }))
        }
        // What is at a point, from the inside to the outside, and which window: said when a press was refused.
        "under" => {
            let desktop = lock(&shared.desktop);
            let at = core::Point { x: p["x"].as_i64().unwrap_or(0) as i32, y: p["y"].as_i64().unwrap_or(0) as i32 };
            let limits = { let s = lock(&shared.session); (s.blocked.clone(), s.allowed.clone(), s.only.clone()) };
            let window = desktop.window_at(at);
            let refused = policy::refusal(&window, &limits.0, &limits.1).or_else(|| policy::outside(&window, &limits.2));
            let screen = screens::of_window(&desktop.monitors(), Rect { x: at.x, y: at.y, width: 1, height: 1 }).map(|m| m.scale);
            let front = desktop.front().map(|f| json!([f.rect.x, f.rect.y, f.rect.width, f.rect.height]));
            let chain: Vec<Value> = if refused.is_some() { Vec::new() } else { desktop.above(at).iter().map(|e| json!({ "role": e.role, "name": e.name, "id": e.automation_id, "at": [e.rect.x, e.rect.y, e.rect.width, e.rect.height] })).collect() };
            Ok(json!({ "app": window.app, "title": if refused.is_some() { "" } else { window.title.as_str() }, "own": window.own, "refused": refused, "front": front, "scale": screen, "chain": chain }))
        }
        // The user chooses a program (ui/programs.js). The shell takes its time: nothing else waits for it.
        "programs.list" => {
            let desktop = lock(&shared.desktop);
            let mut all = desktop.programs();
            // Programs without an entry that he picked as a file once: those that are still at their place.
            for id in strings(&p["files"]) {
                if core::open::is_program(&id) && !all.iter().any(|x| x.path.eq_ignore_ascii_case(&id) || x.id.eq_ignore_ascii_case(&id)) && desktop.is_folder(&id) == Some(false) {
                    let exe = id.rsplit(['\\', '/']).next().unwrap_or("").to_string();
                    all.push(core::programs::Program { name: exe[..exe.len() - 4].to_string(), exe, path: id.clone(), id, store: false });
                }
            }
            let (b, a) = (strings(&p["blocked"]), strings(&p["allowed"])); Ok(json!({ "programs": all.iter().map(|x| core::programs::told(x, &b, &a)).collect::<Vec<_>>() })) }
        // What he typed or pasted is a path: the program there, or those of the folder.
        "programs.at" => {
            let Some(path) = core::portable::path_of(p["path"].as_str().unwrap_or(""), |n| std::env::var(n).ok()) else { return Some(Ok(json!({ "path": null, "programs": [] }))) };
            let desktop = lock(&shared.desktop);
            let all = match desktop.folder(&path) {
                Some(all) => core::portable::choose(&path, all),
                None if core::open::is_program(&path) && desktop.is_folder(&path) == Some(false) => { let exe = path.rsplit('\\').next().unwrap_or("").to_string(); vec![core::programs::Program { id: path.clone(), name: exe[..exe.len() - 4].into(), exe, path: path.clone(), store: false }] }
                None => Vec::new(),
            };
            let (b, a) = (strings(&p["blocked"]), strings(&p["allowed"]));
            Ok(json!({ "path": path, "programs": all.iter().map(|x| { let mut v = core::programs::told(x, &b, &a); v["inside"] = json!(x.path.strip_prefix(&path).unwrap_or("").trim_start_matches('\\')); v }).collect::<Vec<_>>() }))
        }
        "programs.use" => { crate::core::open::choose(&p["programs"], true); Ok(json!({})) }
        "programs.icon" => Ok(lock(&shared.desktop).program_icon(p["entry"].as_str().unwrap_or("")).and_then(|i| png_of(&i)).map_or(Value::Null, |d| json!({ "data": d }))),
        // He takes his time: what else is asked, Stop too, does not wait for it.
        "picture.pick" => {
            let (asks, shared, id) = (lock(&shared.desktop).picture_file(), shared.clone(), id.clone());
            std::thread::spawn(move || { let path = asks(); shared.emit(json!({ "id": id, "ok": true, "result": path.map_or(json!({ "none": true }), |p| json!({ "path": p })) })); });
            return None;
        }
        "programs.file" => { let one = lock(&shared.desktop).program_file(); let (b, a) = (strings(&p["blocked"]), strings(&p["allowed"])); Ok(one.map_or(Value::Null, |x| core::programs::told(&x, &b, &a))) }
        // The user clicked it, to show something in it. Only what Windows lists, or the file he picked; never a word.
        "programs.open" => open_program(shared, p),
        op if op.starts_with("show.") => show::handle(shared, &op[5..], p),
        "exit" => {
            shared.quit();
            kept::ends();
            shared.emit(json!({ "id": id, "ok": true, "result": { "exiting": true } }));
            std::process::exit(0);
        }
        other => Err(format!("unknown op {other}")),
    })
}

/// With what is clear in it. The shell multiplies the colours by it.
fn png_of(b: &core::frame::Bgra) -> Option<String> {
    let whole = b.data.chunks_exact(4).all(|c| c[3] == 0);
    let data: Vec<u8> = b.data.chunks_exact(4).flat_map(|c| { let a = if whole { 255 } else { c[3] }; let f = |v: u8| if a == 0 { 0 } else { (v as u32 * 255 / a as u32).min(255) as u8 }; [f(c[2]), f(c[1]), f(c[0]), a] }).collect();
    let mut out = Vec::new();
    let mut e = png::Encoder::new(&mut out, b.width as u32, b.height as u32);
    e.set_color(png::ColorType::Rgba);
    e.set_depth(png::BitDepth::Eight);
    e.write_header().ok()?.write_image_data(&data).ok()?;
    Some(base64::Engine::encode(&base64::engine::general_purpose::STANDARD, out))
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
    #[cfg(any(test, feature = "fake"))]
    let mut sim = (backend == "sim").then(fake::teams);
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
        let answer = report::guard(|| {
            #[cfg(any(test, feature = "fake"))]
            if let Some(sim) = &mut sim {
                return match op.strip_prefix("sim.") { Some(op) => sim.sim(op, &msg), None => session.handle(sim, op, &msg) };
            }
            #[cfg(windows)]
            return session.handle(&mut real, op, &msg);
            #[cfg(not(windows))]
            Err("Teams can only be used on Windows".to_string())
        }).unwrap_or_else(|e| Err(format!("internal error in the desktop helper: {e}")));
        println!("{}", match answer {
            Ok(result) => json!({ "id": msg["id"], "ok": true, "result": result }),
            Err(error) => json!({ "id": msg["id"], "ok": false, "error": error }),
        });
    }
}

/// His documents, wherever Windows has them.
fn documents() -> std::path::PathBuf {
    #[cfg(windows)]
    if let Some(d) = win::documents() { return d.into(); }
    let home = std::path::PathBuf::from(std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).unwrap_or_else(|_| ".".into()));
    let docs = home.join("Documents");
    if docs.is_dir() { docs } else { home }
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
        #[cfg(all(target_os = "linux", feature = "x11"))]
        Some("x11") => "x11",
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
        // Two seconds without another step: they are in pictures again.
        let until = watched.hidden.load(Ordering::SeqCst);
        if until != 0 && now_ms() > until && !watched.busy.load(Ordering::SeqCst) {
            if let Ok(mut d) = watched.desktop.try_lock() { d.leave_out(false); watched.hidden.store(0, Ordering::SeqCst); }
        }
    });
    #[cfg(windows)]
    let mouse = win::mouse_times();
    #[cfg(not(windows))]
    let mouse = Value::Null;
    shared.emit(json!({ "event": "ready", "version": VERSION, "backend": backend, "mouse": mouse }));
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
    shared.close_folders(!lock(&shared.session).paused, false);
    std::thread::sleep(std::time::Duration::from_millis(50));
}

fn build(backend: &'static str) -> Result<Shared, String> {
    let ways = Arc::new(Ways::default());
    let common = |desktop: Box<dyn Desktop>, overlay: Box<dyn Overlay>| Shared {
        ways: ways.clone(), out: Mutex::new(std::io::stdout()), interrupt: Arc::new(Interrupt::default()), session: Mutex::new(Session::default()), show: show::Stand::default(),
        desktop: Mutex::new(desktop), overlay, shown: AtomicBool::new(false), busy: AtomicBool::new(false), view: Mutex::default(), keep: Mutex::new(core::his::Keep::default()), hashes: Mutex::new(None), looked: Mutex::default(), read: Mutex::new(None), said: Mutex::default(), behind: Mutex::default(), tries: Mutex::new(None), marks: Mutex::default(), change: Mutex::new(None), works_in: Mutex::new(None), answered: AtomicBool::new(false), seq: AtomicU64::new(0),
        snapshot: AtomicU64::new(0), last_physical: AtomicU64::new(now_ms()), touched: AtomicU64::new(0), last_touch: AtomicU64::new(0), last_sent: AtomicU64::new(0), folders: Mutex::default(), over: AtomicBool::new(false), esc: Mutex::default(), user: Mutex::default(), told_busy: AtomicBool::new(false), unlisted: AtomicBool::new(false),
        mapping: Mutex::new(Mapping::default()), working: Mutex::new(None), workplace: Mutex::default(), backend, stretch: Mutex::new(None), hidden: AtomicU64::new(0), still: Mutex::default(), batch: Mutex::default(), pictures: Mutex::default(), stretch_stop: AtomicBool::new(false), pace: Mutex::default(), paper: Mutex::default(), unwatched: None,
    };
    #[cfg(windows)]
    if backend == "win" {
        return win::build(common);
    }
    #[cfg(all(target_os = "linux", feature = "x11"))]
    if backend == "x11" {
        return x11::desktop(ways.clone()).map(|d| common(d, Box::new(fake::Recorded::default())));
    }
    #[cfg(any(test, feature = "fake"))]
    return Ok(common(fake::desktop(ways.clone()), Box::new(fake::Recorded::default())));
    #[cfg(not(any(test, feature = "fake")))]
    Err("this helper has no fake desktop".into())
}
