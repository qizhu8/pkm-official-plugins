//! Runs one batch of actions on a `Desktop`: frame pixels → screen pixels, checks before every action (blocked and
//! admin windows, the task's app limit, password fields, PKM's own controls) and again right before each button press,
//! wheel turn, drop, key and character (another window may have come up meanwhile), visible cursor paths at the chosen
//! speed, and an immediate stop when the user takes over. Keys and buttons it pressed are released whenever it stops early.

use super::guard::{Interrupt, Stop};
use super::keys::{self, Key};
use super::motion::{self, Speed};
use super::open::{self, Verdict};
use super::screens::{self, Monitor};
use super::mark::Act;
use super::{policy, Button, Desktop, Element, Point, Rect, WindowInfo};
use serde_json::{json, Value};

/// The picture the model saw: which part of the desktop, and how many pixels it has. Both directions have their own
/// factor, since width and height are rounded one by one.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Mapping {
    pub region: Rect,
    pub width: i32,
    pub height: i32,
}

/// KolourPaint took it for a drag in 5 of 6 runs without a pause or with half a millisecond, and in none of 15 from two on: four times that.
const RESTS_US: u64 = 8000;

impl Mapping {
    /// The screen pixel in the middle of what the picture's pixel shows; always inside the region for a pixel of the picture.
    pub fn to_screen(&self, x: f64, y: f64) -> Point {
        let along = |v: f64, start: i32, real: i32, shown: i32| start + ((v + 0.5) * real as f64 / shown.max(1) as f64).floor() as i32;
        Point { x: along(x, self.region.x, self.region.width, self.width), y: along(y, self.region.y, self.region.height, self.height) }
    }
    pub fn to_frame(&self, p: Point) -> Point {
        let along = |v: i32, start: i32, real: i32, shown: i32| (((v - start) as f64 + 0.5) * shown as f64 / real.max(1) as f64).floor() as i32;
        Point { x: along(p.x, self.region.x, self.region.width, self.width), y: along(p.y, self.region.y, self.region.height, self.height) }
    }
    /// A rectangle in the picture, by its edges.
    pub fn rect(&self, r: Rect) -> Rect {
        let along = |v: i32, start: i32, real: i32, shown: i32| ((v - start) as f64 * shown as f64 / real.max(1) as f64).round() as i32;
        let (x, y) = (along(r.x, self.region.x, self.region.width, self.width), along(r.y, self.region.y, self.region.height, self.height));
        let (right, bottom) = (along(r.x + r.width, self.region.x, self.region.width, self.width), along(r.y + r.height, self.region.y, self.region.height, self.height));
        Rect { x, y, width: right - x, height: bottom - y }
    }
    pub fn scale(&self) -> f64 {
        self.width as f64 / self.region.width.max(1) as f64
    }
}

pub struct Context<'a> {
    pub speed: Speed,
    /// What this computer takes without losing anything (hands.rs), for paths, keys and characters that are given exactly.
    pub pace: Pace,
    pub blocked: &'a [String],
    pub allowed: &'a [String],
    /// The task's app limit: executables it may use (empty: any that is not blocked).
    pub only: &'a [String],
    /// Programs in whose consoles the user lets this task type.
    pub consoles: &'a [String],
    /// What is the user's and what is PKM's among documents and files (his.rs).
    pub keep: &'a std::sync::Mutex<super::his::Keep>,
    /// The window in front when the agent last looked: the first keys are meant for it.
    pub front: Option<isize>,
    pub interrupt: &'a Interrupt,
    pub map: Mapping,
    /// The screens when the agent last looked. Once they changed, no point it knows is right any more.
    pub screens: &'a [Monitor],
    /// The screen the user chose for this task: nothing is pointed at anywhere else.
    pub within: Option<Rect>,
    /// PKM's own pointer in the overlay goes to a point; how many ms it needs. It leads, the real pointer follows.
    pub point: &'a dyn Fn(Point) -> u64,
    /// The real pointer moved with a button held down.
    pub on_drag: &'a dyn Fn(Point),
    /// What it does now, for so many ms, for the mark at that place.
    pub on_act: &'a dyn Fn(Act, u64),
    /// The target it is about to click (None hides it).
    pub on_target: &'a dyn Fn(Option<Rect>),
    /// The screen of the task: a page opens in a new window when the browser only has windows on other screens.
    pub home: Option<Rect>,
    /// `open` starts this program now; the windows there are before.
    pub opening: &'a dyn Fn(&str, Vec<isize>),
    /// What that program started shows its window (see `Desktop::kin`): it belongs to the task from now on.
    pub kin: &'a dyn Fn(&str),
    /// The task opened this window or needs it: it comes to its screen, before it comes to the front.
    pub bring: &'a dyn Fn(&mut dyn Desktop, isize),
    /// A window came to the front: work on the screen it is on.
    pub arrived: &'a dyn Fn(&mut dyn Desktop),
    /// PKM's task list gets out of the way of these points; it is when this returns.
    pub make_way: &'a dyn Fn(&[Point]),
    /// The user drags the task list or a card: their mouse is theirs until they let go, and it is no takeover.
    pub held: &'a dyn Fn() -> bool,
    pub sleep: &'a dyn Fn(u64),
    /// Exactly so many microseconds, also less than a thousand.
    pub pause: &'a dyn Fn(u64),
}

/// The time between two points of a path and between two characters, in microseconds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Pace {
    pub point: u64,
    pub character: u64,
    /// Long texts at full speed, as much as the program's queue takes; false: with that pause, where the test found it faster.
    pub bursts: bool,
}

impl Default for Pace {
    /// Slow enough for every computer measured so far; the test of mouse and keyboard finds a better one.
    fn default() -> Self {
        Pace { point: 8000, character: 4000, bursts: true }
    }
}

#[derive(Debug)]
pub struct Outcome {
    /// `completed`, `failed`, `interrupted` (the user took over), `paused` (pause or stop), `handoff`, `denied` (outside
    /// the task's app limit), `blocked` (a window PKM never touches is there; the agent goes to another one).
    pub status: &'static str,
    pub results: Vec<Value>,
    pub reason: Option<String>,
    /// `(kind, reason)`: `password`, `elevated` (a prompt of Windows), `agent`.
    /// With the window it is about, when there is one.
    pub handoff: Option<(String, String, Option<WindowInfo>)>,
}

enum Halt {
    Interrupted(Stop),
    Handoff(String, String, Option<WindowInfo>),
    /// Outside the task's app limit: refused, the model may try something else.
    Outside(String),
    /// Not to be touched, but nothing the user has to do either: the right window can be brought up.
    Blocked(String, WindowInfo),
    Failed(String),
}

struct Run<'a, 'd> {
    /// Programs that one of this task started to show itself (`Desktop::kin`).
    kin: Vec<String>,
    desktop: &'d mut dyn Desktop,
    ctx: &'a Context<'a>,
    held_keys: Vec<Key>,
    held_buttons: Vec<Button>,
    /// Something of this action reached another program: a button, the wheel, a key, a character, a start.
    sent: bool,
    /// What this action goes to has a frame around it.
    framed: std::cell::Cell<bool>,
    /// `open`: the page was open already.
    found: bool,
    /// Of a path: so many of the looked at places did not change; and how many of its points were sent.
    unseen: Option<usize>,
    /// What came of typing (`compared`).
    typed: Option<Value>,
    at: usize,
    /// The window the next keys are meant for, and the windows there were when PKM last did something: one that came since is of its doing.
    meant: std::cell::Cell<Option<isize>>,
    opened: std::cell::RefCell<Option<Vec<isize>>>,
}

impl Run<'_, '_> {
    fn check(&self) -> Result<(), Halt> {
        loop {
            match self.ctx.interrupt.get() {
                Stop::None if (self.ctx.held)() => (self.ctx.sleep)(20),
                Stop::None => return Ok(()),
                why => return Err(Halt::Interrupted(why)),
            }
        }
    }

    /// Sleep in small slices so a takeover stops the batch within ~10 ms.
    fn wait(&self, ms: u64) -> Result<(), Halt> {
        let mut left = ms;
        while left > 0 {
            self.check()?;
            let slice = left.min(10);
            (self.ctx.sleep)(slice);
            left -= slice;
        }
        self.check()
    }

    fn limited(&self) -> bool {
        !self.ctx.only.is_empty()
    }

    /// The window that gets the input may be used: not blocked (asked first, it wins), and inside the app limit.
    fn window_ok(&self, w: &WindowInfo) -> Result<(), Halt> {
        if let Some(reason) = policy::refusal(w, self.ctx.blocked, self.ctx.allowed) {
            return Err(if policy::prompt(w) { Halt::Handoff("elevated".into(), reason, Some(w.clone())) } else { Halt::Blocked(reason, w.clone()) });
        }
        if self.kin.iter().any(|k| k.eq_ignore_ascii_case(&w.app)) { return Ok(()); }
        policy::outside(w, self.ctx.only).map_or(Ok(()), |reason| Err(Halt::Outside(reason)))
    }

    /// Right before a button or the wheel at `p`: the window there now. A limited task looks where the pointer really is
    /// (sent movement takes a moment to arrive, and another program can move it).
    fn pointer_ok(&self, p: Point) -> Result<(), Halt> {
        if !self.limited() {
            return self.window_ok(&self.desktop.window_at(p));
        }
        for _ in 0..20 {
            let at = self.desktop.cursor();
            if (at.x - p.x).abs() <= 2 && (at.y - p.y).abs() <= 2 {
                return self.window_ok(&self.desktop.window_at(at));
            }
            self.wait(5)?;
        }
        Err(Halt::Failed("the pointer did not reach the target".into()))
    }

    /// Right before a key or character: the window that gets it is the one checked (`seen`); another one is checked first.
    fn focus_ok(&self, seen: &mut WindowInfo, typing: bool) -> Result<(), Halt> {
        while self.desktop.foreground() != *seen {
            self.check()?;
            *seen = self.keyboard_ok(typing)?;
        }
        Ok(())
    }

    fn chord_ok(&self, chord: &[Key]) -> Result<(), Halt> {
        if let Some(why) = keys::forbidden(chord) {
            return Err(Halt::Failed(why.into()));
        }
        match keys::leaves_the_app(chord) {
            Some(why) if self.limited() => Err(Halt::Outside(why.into())),
            _ => Ok(()),
        }
    }

    /// The screen point of a pointer action, checked: it is on a screen the task may use, the window there may be used, and
    /// the element named by `verify` is still there.
    fn target(&self, a: &Value) -> Result<Point, Halt> {
        let Some(p) = point_of(&self.ctx.map, a) else { return Err(Halt::Failed("x and y are required".into())) };
        self.framed.set(false);
        let now = self.desktop.monitors();
        if now != self.ctx.screens {
            return Err(Halt::Failed("stale-target: the screens changed (plugged in or out, or their size); look again".into()));
        }
        if self.ctx.within.is_some_and(|chosen| !chosen.contains(p)) {
            return Err(Halt::Failed("the point is not on the screen the user chose for this task".into()));
        }
        if screens::at(&now, p).is_none() {
            return Err(Halt::Failed("the point is outside the screen".into()));
        }
        let window = self.desktop.window_at(p);
        self.window_ok(&window)?;
        self.desktop.reads().choose(&window);
        if let Some(expected) = a.get("verify") {
            let name = expected["name"].as_str().unwrap_or("").to_lowercase();
            let id = expected["id"].as_str().unwrap_or("");
            let is = |e: &super::Element| name.is_empty() || e.name.to_lowercase().contains(&name) || name.contains(&e.name.to_lowercase()) && !e.name.is_empty() || !id.is_empty() && e.automation_id.as_deref() == Some(id);
            // Many buttons have a picture or a text on them, and layers without a name between: outwards, until something else that has a name takes the press.
            let on = self.desktop.element_at(p);
            let mut aim = on.as_ref().map(|e| e.rect);
            if !on.as_ref().is_some_and(is) {
                let above = self.desktop.above(p);
                let first = above.iter().position(|e| is(e) || !e.name.trim().is_empty() && !super::is_decor(&e.role));
                // A row of a list is pressed wherever one presses it: its cells ("Date modified") have names of their own, and take nothing away from it.
                let row = above.iter().position(|e| is(e) && matches!(e.role.as_str(), "list item" | "tree item" | "data item" | "row"));
                let cells = row.is_some_and(|i| above[..i].iter().all(|e| e.name.trim().is_empty() || super::is_decor(&e.role) || matches!(e.role.as_str(), "edit" | "text" | "data item" | "header item")));
                let first = if cells { row } else { first };
                if !first.is_some_and(|i| is(&above[i])) {
                    let there: Vec<String> = above.iter().take(8).map(|e| format!("{} “{}”{}", e.role, e.name.chars().take(40).collect::<String>(), e.automation_id.as_ref().map_or(String::new(), |i| format!(" #{i}")))).collect();
                    return Err(Halt::Failed(format!("stale-target: {} is no longer there (there: {})", expected["name"].as_str().unwrap_or("the element"), if there.is_empty() { on.map_or("nothing that says what it is".into(), |e| format!("{} “{}”", e.role, e.name)) } else { there.join(" < ") })));
                }
                aim = first.map(|i| above[i].rect);
            }
            // He sees what it goes to press. A whole page or list is no button.
            if let Some(r) = aim.filter(|r| r.width > 0 && r.width < 700 && r.height < 300) { (self.ctx.on_act)(Act::Aim(r), 0); self.framed.set(true); }
        }
        Ok(p)
    }

    /// PKM's pointer goes first; the real one arrives with it or after it.
    fn move_to(&mut self, to: Point) -> Result<(), Halt> {
        let path = motion::path(self.desktop.cursor(), to, self.ctx.speed);
        let lead = (self.ctx.point)(to);
        self.wait(lead.saturating_sub(path.iter().map(|(_, delay)| delay).sum()))?;
        for (p, delay) in path {
            self.wait(delay)?;
            self.desktop.move_to(p);
        }
        self.desktop.settle(to);
        Ok(())
    }

    /// `hold`: how long the button is down, `gap`: how long it is up between two. No hand presses for no time at all, and controls that guard against a
    /// touch by mistake take such a press for none.
    fn click(&mut self, p: Point, b: Button, count: u32, hold: u64, gap: u64) -> Result<(), Halt> {
        // A 3D view looks for what is under the pointer only when it moves.
        if self.desktop.cursor() == p { self.desktop.move_to(Point { x: p.x - 1, y: p.y }); self.wait(15)?; }
        self.move_to(p)?;
        let (brisk, dwell) = (self.ctx.speed == Speed::Brisk, self.ctx.speed.click_dwell());
        // Shown for no time it is not seen.
        if dwell > 0 || !brisk {
            let highlight = self.desktop.element_at(p).map(|e| e.rect).filter(|r| r.width > 0 && r.width < 2000);
            (self.ctx.on_target)(highlight);
            self.wait(dwell)?;
            (self.ctx.on_target)(None);
        }
        for i in 0..count {
            if i == 0 {
                self.check()?;
                self.pointer_ok(p)?;
                // The frame stays where it is until the next one: the ring would take it away after a blink.
                if !(brisk && self.framed.get()) { (self.ctx.on_act)(Act::Click { button: b, count }, 0) }
            }
            if i > 0 {
                self.wait(gap)?;
            }
            self.check()?;
            self.pointer_ok(p)?;
            // Whichever button: a pen has a colour for the other one.
            if i == 0 { self.mark_ok(p, true)?; }
            if i == 0 && b == Button::Left && self.desktop.front().is_some_and(|f| f.area.contains(p)) { self.press_ok(self.desktop.element_at(p).as_ref())?; }
            self.sent = true;
            self.desktop.button(b, true);
            self.held_buttons.push(b);
            self.wait(hold)?;
            self.desktop.button(b, false);
            self.held_buttons.retain(|x| *x != b);
        }
        Ok(())
    }

    /// Drag with the button down. A limited task never passes over another app: hovering there already acts (it can open
    /// or accept things).
    fn drag_along(&mut self, path: &[Point], straight: bool) -> Result<(), Halt> {
        for to in path {
            let (from, way) = (self.desktop.cursor(), motion::path(self.desktop.cursor(), *to, self.ctx.speed));
            // As fast as a hand, but on the line itself where the place counts: a hand goes in a bow.
            let n = way.len().max(1) as f64;
            for (i, (p, delay)) in way.into_iter().enumerate() {
                let t = (i + 1) as f64 / n;
                let p = if straight { Point { x: (from.x as f64 + (to.x - from.x) as f64 * t).round() as i32, y: (from.y as f64 + (to.y - from.y) as f64 * t).round() as i32 } } else { p };
                self.wait(delay)?;
                if self.limited() {
                    self.window_ok(&self.desktop.window_at(p))?;
                }
                self.desktop.move_to(p);
                (self.ctx.on_drag)(p);
            }
            self.desktop.settle(*to);
        }
        path.last().map_or(Ok(()), |end| self.pointer_ok(*end))
    }

    /// A drag that may not end where it is: back to its start, so letting go drops nothing elsewhere. If that is covered
    /// too, Esc cancels it, when a window that may be used gets the key.
    fn cancel_drag(&mut self, start: Point) {
        self.desktop.move_to(start);
        if self.window_ok(&self.desktop.window_at(start)).is_err() && self.window_ok(&self.desktop.foreground()).is_ok() {
            let _ = self.desktop.key(Key::Vk(keys::VK_ESCAPE), true);
            let _ = self.desktop.key(Key::Vk(keys::VK_ESCAPE), false);
        }
    }

    /// The window that gets typing and keys now, checked.
    fn keyboard_ok(&self, typing: bool) -> Result<WindowInfo, Halt> {
        let window = self.desktop.foreground();
        self.window_ok(&window)?;
        self.desktop.reads().choose(&window);
        if typing && self.desktop.focused().is_some_and(|e| e.password) {
            return Err(Halt::Handoff("password".into(), "this is a password field: please type it yourself".into(), Some(window)));
        }
        Ok(window)
    }

    /// Before anything that changes what is in the window in front: it is PKM's page, or the user allows it.
    fn keep_ok(&mut self, field: bool) -> Result<(), Halt> {
        // A console has its own question (console_ok), and is no page.
        if self.desktop.focused().and_then(|e| super::console::is(&e, None)).is_some() { return Ok(()) }
        let why = self.ctx.keep.lock().unwrap_or_else(|e| e.into_inner()).refuses(&mut *self.desktop, field);
        why.map_or(Ok(()), |w| Err(Halt::Outside(w)))
    }

    /// Before a button is pressed: it writes over no file of the user, and changes no page of theirs.
    fn press_ok(&mut self, e: Option<&Element>) -> Result<(), Halt> {
        let Some(e) = e else { return Ok(()) };
        let why = self.ctx.keep.lock().unwrap_or_else(|e| e.into_inner()).overwrites(&*self.desktop, Some(&e.name));
        if let Some(w) = why { return Err(Halt::Outside(w)) }
        self.drop_ok(Some(&e.name))?;
        if super::his::changes(e) { self.keep_ok(false) } else { Ok(()) }
    }

    /// Before “Don't save”: text of his that was never saved is not thrown away.
    fn drop_ok(&self, pressed: Option<&str>) -> Result<(), Halt> {
        let why = self.ctx.keep.lock().unwrap_or_else(|e| e.into_inner()).loses(&*self.desktop, pressed);
        why.map_or(Ok(()), |w| Err(Halt::Outside(w)))
    }

    /// Before the button goes down for a drag, a line or a dot: whose page it is there.
    fn mark_ok(&mut self, p: Point, click: bool) -> Result<(), Halt> {
        let why = self.ctx.keep.lock().unwrap_or_else(|e| e.into_inner()).marks(&mut *self.desktop, p, click);
        why.map_or(Ok(()), |w| Err(Halt::Outside(w)))
    }

    /// Before keys: the window in front is the one they are meant for. One that came meanwhile, by itself or by the user's hand, gets none.
    fn front_ok(&self) -> Result<(), Halt> {
        if !self.ctx.keep.lock().unwrap_or_else(|e| e.into_inner()).on { return Ok(()) }
        let (Some(f), Some(meant)) = (self.desktop.front(), self.meant.get()) else { return Ok(()) };
        if f.id == meant || f.main == meant || self.opened.borrow().as_ref().is_some_and(|was| !was.contains(&f.id)) { return Ok(()) }
        // Asked for in the step before, it came after that one was over. A dialog nobody has seen yet is not meant.
        { let k = self.ctx.keep.lock().unwrap_or_else(|e| e.into_inner()); if k.front == Some(f.id) || f.id == f.main && !k.last.is_empty() && !k.last.contains(&f.id) { return Ok(()) } }
        let title = self.desktop.foreground().title;
        Err(Halt::Failed(format!("FRONT: “{title}” came to the front meanwhile, so this did not go there: nothing was sent. Look, and bring the window that is meant to the front")))
    }

    /// What is typed into a console runs: only where the user has allowed it for this task.
    fn console_ok(&self) -> Result<(), Halt> {
        let app = self.desktop.foreground().app;
        if self.ctx.consoles.iter().any(|a| a.eq_ignore_ascii_case(&app)) {
            return Ok(());
        }
        let Some(name) = self.desktop.focused().filter(|e| !e.password).and_then(|e| super::console::is(&e, self.desktop.field_text().as_deref())) else { return Ok(()) };
        Err(Halt::Outside(format!("CONSOLE: {app}: {name}")))
    }

    /// Before a pointer action: PKM's own panel must not be where it goes.
    fn clear_the_way(&self, a: &Value) -> Result<(), Halt> {
        let path = a["path"].as_array().map(Vec::as_slice).unwrap_or(std::slice::from_ref(a));
        let targets: Vec<Point> = path.iter().filter_map(|p| point_of(&self.ctx.map, p)).collect();
        if !targets.is_empty() {
            (self.ctx.make_way)(&targets);
        }
        self.check()
    }

    fn one(&mut self, a: &Value) -> Result<(), Halt> {
        self.check()?;
        let kind = a["type"].as_str().unwrap_or("");
        if matches!(kind, "click" | "double_click" | "triple_click" | "move" | "scroll" | "drag" | "path" | "press_name" | "fill_name") {
            self.clear_the_way(a)?;
        }
        // Held while the pointer does something: Ctrl, Shift, Alt, Space.
        let hold = self.chord_of(&a["hold"])?;
        if !hold.is_empty() && kind != "hold_key" {
            self.chord_ok(&hold)?;
            // As a hand does it: there first, then the key, then the click.
            if matches!(kind, "click" | "double_click" | "triple_click" | "scroll") {
                let p = self.target(a)?;
                self.move_to(p)?;
            }
            // They go to the window in front: that has to be the one that gets the click.
            let mut seen = self.keyboard_ok(false)?;
            for k in &hold {
                self.focus_ok(&mut seen, false)?;
                self.sent = true;
                self.desktop.key(*k, true).map_err(Halt::Failed)?;
                self.held_keys.push(*k);
            }
        }
        let done = self.does(kind, a);
        for k in hold.iter().rev().filter(|_| kind != "hold_key") {
            if self.held_keys.contains(k) {
                self.desktop.key(*k, false).map_err(Halt::Failed)?;
                self.held_keys.retain(|x| x != k);
            }
        }
        done
    }

    fn chord_of(&self, names: &Value) -> Result<Vec<Key>, Halt> {
        names.as_array().into_iter().flatten().filter_map(Value::as_str).map(|n| keys::parse(n).ok_or_else(|| Halt::Failed(format!("unknown key {n}")))).collect()
    }

    /// A path exactly as it is given: no curve added, no point left out. `gapUs`: another pace than this computer's; `keys`: `[[point,
    /// "SHIFT", true], …]` go down or up on the way; `button: "none"`: the pointer only goes there; `seen`: afterwards it is looked
    /// whether the screen changed at its points.
    fn path(&mut self, a: &Value) -> Result<(), Halt> {
        let screen = a["space"] == "screen";
        let points: Vec<Point> = a["path"].as_array().into_iter().flatten().map(|p| {
            let (x, y) = if p.is_array() { (&p[0], &p[1]) } else { (&p["x"], &p["y"]) };
            point_of(&self.ctx.map, &json!({ "x": x, "y": y, "space": if screen || p["space"] == "screen" { "screen" } else { "" } })).ok_or_else(|| Halt::Failed("a path is a list of [x, y]".into()))
        }).collect::<Result<_, _>>()?;
        let (Some(first), Some(last)) = (points.first().copied(), points.last().copied()) else { return Err(Halt::Failed("the path has no points".into())) };
        // One for all, or one for each point (a hand is not equally fast everywhere).
        let gaps = a["gapUs"].as_array().map(|g| g.iter().map(|v| v.as_u64().unwrap_or(0).min(1_000_000)).collect::<Vec<_>>());
        let gap = a["gapUs"].as_u64().unwrap_or(self.ctx.pace.point).min(1_000_000);
        let button = (a["button"] != "none").then(|| Button::parse(a["button"].as_str()).ok_or_else(|| Halt::Failed("unknown button".into()))).transpose()?;
        let mut turns: Vec<(usize, Key, bool)> = a["keys"].as_array().into_iter().flatten().map(|k| {
            let key = k[1].as_str().and_then(keys::parse).ok_or_else(|| Halt::Failed("unknown key on the path".into()))?;
            self.chord_ok(&[key])?;
            Ok((k[0].as_u64().unwrap_or(0) as usize, key, k[2] != false))
        }).collect::<Result<_, _>>()?;
        turns.sort_by_key(|t| std::cmp::Reverse(t.0));
        // `leaves`: it is let go outside of the window it began in; only the test does that.
        for p in [first, last].into_iter().take(if a["leaves"] == true { 1 } else { 2 }) {
            self.target(&json!({ "x": p.x, "y": p.y, "space": "screen" }))?;
        }
        let looks = (a["seen"] == true).then(|| Looks::before(self.desktop, &points)).flatten();
        self.desktop.move_to(first);
        self.pause(gap)?;
        self.desktop.settle(first);
        self.pointer_ok(first)?;
        let home = self.desktop.root_at(first);
        self.at = 0;
        if let Some(b) = button {
            self.mark_ok(first, false)?;
            self.sent = true;
            self.desktop.button(b, true);
            self.held_buttons.push(b);
            self.pause(gap)?;
        }
        for (i, p) in points.iter().enumerate() {
            while turns.last().is_some_and(|t| t.0 <= i) {
                let (_, key, down) = turns.pop().expect("looked at");
                let mut seen = self.keyboard_ok(false)?;
                self.focus_ok(&mut seen, false)?;
                self.desktop.key(key, down).map_err(Halt::Failed)?;
                if down { self.held_keys.push(key) } else { self.held_keys.retain(|x| *x != key) }
            }
            if i > 0 {
                self.desktop.move_to(*p);
                let gap = gaps.as_ref().and_then(|g| g.get(i).copied()).unwrap_or(gap);
                // Where a line turns or ends its point must not be merged with the next one: there the program gets the time to take it.
                self.pause(if !a["gapUs"].is_u64() && turns_at(&points, i) { gap.max(3000) } else { gap })?;
            }
            self.at = i + 1;
            // Another window came between: asked again only then, since that takes much longer than a point. Without a button held the
            // pointer may cross other windows; with one it acts there.
            if button.is_some() && self.limited() && self.desktop.root_at(*p) != home && a["leaves"] != true {
                self.window_ok(&self.desktop.window_at(*p))?;
            }
        }
        self.desktop.settle(last);
        if let Some(b) = button {
            self.check()?;
            self.desktop.button(b, false);
            self.held_buttons.retain(|x| *x != b);
        }
        for k in std::mem::take(&mut self.held_keys).into_iter().rev() {
            if a["keys"].as_array().into_iter().flatten().any(|t| t[1].as_str().and_then(keys::parse) == Some(k)) {
                self.desktop.key(k, false).map_err(Halt::Failed)?;
            } else {
                self.held_keys.push(k);
            }
        }
        if let Some(looks) = looks {
            self.wait(40)?;
            self.unseen = Some(looks.same(self.desktop));
        }
        Ok(())
    }

    /// Many dots and lines one after the other in one window, each a list of points: as fast as it goes, or with a pause of
    /// `gapUs` after each point of a longer line and after each stroke; three of them: for a dot, for a line from one point to another, and for a longer one.
    /// A stop is noticed before each of them.
    fn strokes(&mut self, a: &Value) -> Result<(), Halt> {
        let point = |p: &Value| Some(Point { x: p[0].as_i64()? as i32, y: p[1].as_i64()? as i32 });
        let all: Vec<Vec<Point>> = a["strokes"].as_array().into_iter().flatten().map(|s| s.as_array().into_iter().flatten().filter_map(point).collect()).collect();
        if a["space"] != "screen" || all.iter().any(Vec::is_empty) {
            return Err(Halt::Failed("strokes are lists of [x, y] on the screen".into()));
        }
        let gaps: Vec<u64> = (0..3).map(|i| a["gapUs"][i].as_u64().or(a["gapUs"].as_u64()).unwrap_or(0).min(20_000)).collect();
        // After these the hand rests, however fast the rest goes: one that presses a colour and is on its way at once is taken for dragging that colour away.
        let rests: std::collections::HashMap<usize, u64> = a["rests"].as_array().into_iter().flatten().filter_map(|n| n.as_u64().map(|n| (n as usize, RESTS_US)).or_else(|| Some((n[0].as_u64()? as usize, n[1].as_u64()?)))).collect();
        let mut home = 0;
        self.at = 0;
        for (n, s) in all.iter().enumerate() {
            self.check()?;
            if n == 0 {
                self.desktop.move_to(s[0]);
                self.pointer_ok(s[0])?;
                self.mark_ok(s[0], false)?;
                home = self.desktop.root_at(s[0]);
            } else if n % 8 == 0 && self.desktop.root_at(s[0]) != home {
                // Another window came between.
                self.window_ok(&self.desktop.window_at(s[0]))?;
            }
            self.sent = true;
            let gap = gaps[s.len().min(3) - 1];
            // At once only where nothing gets lost: else the pointer rests before it is let go.
            if s.len() == 1 || s.len() == 2 && gap == 0 {
                self.desktop.dash(s[0], s.get(1).copied());
            } else {
                self.desktop.move_to(s[0]);
                self.desktop.button(Button::Left, true);
                self.held_buttons.push(Button::Left);
                for p in &s[1..] {
                    self.desktop.move_to(*p);
                    self.pause(gap)?;
                }
                self.desktop.button(Button::Left, false);
                self.held_buttons.retain(|b| *b != Button::Left);
            }
            self.at = n + 1;
            self.pause(rests.get(&n).map_or(gap, |us| gap.max((*us).min(20_000))))?;
        }
        Ok(())
    }

    /// Between two points. A stop is noticed before each of them.
    fn pause(&self, us: u64) -> Result<(), Halt> {
        if us >= 20_000 {
            return self.wait(us / 1000);
        }
        self.check()?;
        (self.ctx.pause)(us);
        self.check()
    }

    fn does(&mut self, kind: &str, a: &Value) -> Result<(), Halt> {
        match kind {
            "path" => self.path(a),
            "strokes" => self.strokes(a),
            // One key held down for `ms`: pressed once and let go, as games want it. Windows repeats a key only for a real keyboard; `repeat`
            // sends what one would send (after half a second 30 times a second), as text fields and lists want it. `times` and `gapUs`: exactly so.
            "hold_key" => {
                let key = keys::parse(a["key"].as_str().unwrap_or("")).ok_or_else(|| Halt::Failed("unknown key".into()))?;
                self.chord_ok(&[key])?;
                let mut seen = self.keyboard_ok(false)?;
                let ms = a["ms"].as_u64().unwrap_or(0).min(60_000);
                let exact = a["times"].as_u64().map(|n| (n.clamp(1, 1000), a["gapUs"].as_u64().unwrap_or(30_000)));
                self.desktop.letters(key);
                self.focus_ok(&mut seen, false)?;
                self.sent = true;
                self.desktop.key(key, true).map_err(Halt::Failed)?;
                self.held_keys.push(key);
                let (more, gap) = match exact {
                    Some((n, gap)) => (n - 1, gap),
                    None if a["repeat"] == true && ms > 500 => {
                        self.pause(500_000)?;
                        ((ms - 500) / 33, 33_000)
                    }
                    None => (0, ms * 1000),
                };
                for _ in 0..more {
                    self.pause(gap)?;
                    self.focus_ok(&mut seen, false)?;
                    self.desktop.key(key, true).map_err(Halt::Failed)?;
                }
                self.pause(gap)?;
                self.desktop.key(key, false).map_err(Halt::Failed)?;
                self.held_keys.retain(|x| *x != key);
                self.desktop.letters_end();
                Ok(())
            }
            "click" | "double_click" | "triple_click" => {
                let b = Button::parse(a["button"].as_str()).ok_or_else(|| Halt::Failed("unknown button".into()))?;
                let p = self.target(a)?;
                let count = match kind { "double_click" => 2, "triple_click" => 3, _ => 1 };
                self.click(p, b, count, a["hold_ms"].as_u64().unwrap_or(if count > 1 { 60 } else { 120 }).min(10_000), a["gap_ms"].as_u64().unwrap_or(80).min(1000))
            }
            "move" => {
                let p = self.target(a)?;
                self.move_to(p)
            }
            // In a task that is to go by names: what has none for Windows cannot be done so.
            // By the program's own interface, found by kind and id: for what a look at the point cannot tell.
            "press_element" => {
                let p = point_of(&self.ctx.map, a).ok_or(Halt::Failed("x and y are required".into()))?;
                let there = self.desktop.window_at(p);
                self.window_ok(&there)?;
                self.desktop.reads().choose(&there);
                self.check()?;
                // No mouse goes there: the frame says what is pressed.
                if let (Some(w), Some(h)) = (a["size"][0].as_i64().filter(|w| (1..700).contains(w)), a["size"][1].as_i64().filter(|h| (1..300).contains(h))) {
                    (self.ctx.on_act)(Act::Aim(Rect { x: p.x - w as i32 / 2, y: p.y - h as i32 / 2, width: w as i32, height: h as i32 }), 0);
                }
                self.press_ok(Some(&Element { role: a["role"].as_str().unwrap_or("").into(), name: a["name"].as_str().unwrap_or("").into(), ..Default::default() }))?;
                self.sent = true;
                let s = |k: &str| a[k].as_str().unwrap_or("").to_string();
                self.desktop.press_element(p, &s("role"), &s("name"), &s("id")).map_err(Halt::Failed)?;
                // Whoever looks whether it was taken needs no time for it (batch.rs).
                self.wait(a["waitMs"].as_u64().unwrap_or(150).min(5000))
            }
            "press_name" | "fill_name" => {
                let p = self.target(a)?;
                let there = self.desktop.element_at(p);
                if there.as_ref().is_some_and(|e| e.password) {
                    return Err(Halt::Handoff("password".into(), "this is a password field: please type it yourself".into(), Some(self.desktop.window_at(p))));
                }
                (self.ctx.on_target)(there.as_ref().map(|e| e.rect).filter(|r| r.width > 0 && r.width < 2000));
                let text = (kind == "fill_name").then(|| a["text"].as_str().unwrap_or(""));
                let app = self.desktop.window_at(p).app;
                if let Some(name) = there.as_ref().filter(|_| text.is_some() && !self.ctx.consoles.iter().any(|a| a.eq_ignore_ascii_case(&app))).and_then(|e| super::console::is(e, None)) {
                    return Err(Halt::Outside(format!("CONSOLE: {app}: {name}")));
                }
                if text.is_some() { self.keep_ok(there.as_ref().is_some_and(super::his::field))?; } else { self.press_ok(there.as_ref())?; }
                self.sent = true;
                let is = self.desktop.by_name(p, text);
                (self.ctx.on_target)(None);
                if let (Some(text), Some(is)) = (text, is.map_err(Halt::Failed)?) {
                    self.typed = Some(compared("", text, &is));
                }
                self.wait(150)
            }
            "scroll" => {
                let p = self.target(a)?;
                self.move_to(p)?;
                self.pointer_ok(p)?;
                if self.limited() {
                    // Depending on a Windows setting the wheel goes to the active window instead.
                    self.window_ok(&self.desktop.foreground())?;
                }
                let (dx, dy) = (a["dx"].as_f64().unwrap_or(0.0), a["dy"].as_f64().unwrap_or(0.0));
                // Models give pixels; the wheel moves in notches of ~100 px (120 units).
                (self.ctx.on_act)(Act::Scroll { dx: dx as i32, dy: dy as i32 }, 0);
                self.sent = true;
                self.desktop.wheel((dx * 1.2).round() as i32, (-dy * 1.2).round() as i32);
                self.wait(60)
            }
            "drag" => {
                let points: Vec<Value> = a["path"].as_array().cloned().unwrap_or_default();
                if points.len() < 2 {
                    return Err(Halt::Failed("path needs at least two points".into()));
                }
                let screen: Vec<Point> = points.iter().map(|p| self.target(p)).collect::<Result<_, _>>()?;
                self.move_to(screen[0])?;
                self.pointer_ok(screen[0])?;
                self.mark_ok(screen[0], false)?;
                let b = match a["button"].as_str() { Some("right") => Button::Right, Some("middle") => Button::Middle, _ => Button::Left };
                (self.ctx.on_act)(Act::Drag(screen.clone()), 0);
                self.sent = true;
                self.desktop.button(b, true);
                self.held_buttons.push(b);
                if let Err(halt) = self.drag_along(&screen[1..], a["straight"] == true) {
                    if !matches!(halt, Halt::Interrupted(_)) {
                        self.cancel_drag(screen[0]);
                    }
                    return Err(halt);
                }
                self.desktop.button(b, false);
                self.held_buttons.clear();
                Ok(())
            }
            "type" => {
                self.front_ok()?;
                let mut seen = self.keyboard_ok(true)?;
                self.console_ok()?;
                { let field = self.desktop.focused().is_some_and(|e| super::his::field(&e)); self.keep_ok(field)?; if !field { self.ctx.keep.lock().unwrap_or_else(|e| e.into_inner()).types(a["text"].as_str().unwrap_or("")); } }
                let text = a["text"].as_str().unwrap_or("");
                let was = self.desktop.field_text();
                let exact = a["exact"] == true;
                let gap = if exact { a["gapUs"].as_u64().unwrap_or(self.ctx.pace.character) } else { self.ctx.speed.char_delay() * 1000 };
                let delay = gap / 1000;
                // A field as large as a page is no place to stand beside.
                let field = self.desktop.focused().map(|e| e.rect).filter(|r| r.width > 0 && r.height > 0 && r.height < 200);
                (self.ctx.on_act)(Act::typed(text, field, false), (delay * text.chars().count() as u64).max(250));
                if a["gapUs"].is_null() && self.ctx.pace.bursts && (exact || delay <= 1) && self.bursts(text, &was, &mut seen)? {
                    return self.read_back(was, text);
                }
                if delay == 0 && !exact && !self.limited() {
                    self.sent = true;
                    self.desktop.text(text);
                    self.check()?;
                    return self.read_back(was, text);
                }
                let mut buf = [0u8; 4];
                for c in text.chars() {
                    self.check()?;
                    self.focus_ok(&mut seen, true)?;
                    self.sent = true;
                    self.desktop.text(c.encode_utf8(&mut buf));
                    self.at += 1;
                    self.pause(gap)?;
                }
                self.read_back(was, text)
            }
            "keypress" => {
                let names: Vec<&str> = a["keys"].as_array().map(|k| k.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
                let chord: Vec<Key> = names.iter().map(|n| keys::parse(n).ok_or_else(|| Halt::Failed(format!("unknown key {n}")))).collect::<Result<_, _>>()?;
                if chord.is_empty() {
                    return Err(Halt::Failed("keys must not be empty".into()));
                }
                // Together with what key_down still holds.
                self.chord_ok(&self.held_keys.iter().chain(&chord).copied().collect::<Vec<_>>())?;
                let typing = chord.iter().all(|k| !keys::is_modifier(*k)) && chord.len() == 1 && !matches!(chord[0], Key::Vk(keys::VK_RETURN | keys::VK_TAB | keys::VK_ESCAPE));
                // Start opens over any window; PKM does nothing in the one below it.
                let start = keys::opens_start(&chord) && self.held_keys.is_empty();
                let mut seen = if start { self.desktop.foreground() } else { self.keyboard_ok(typing)? };
                if !start { self.front_ok()?; }
                if !super::console::harmless(&chord) {
                    self.console_ok()?;
                }
                if !start && self.ctx.keep.lock().unwrap_or_else(|e| e.into_inner()).on {
                    let in_page = self.desktop.focused().is_some_and(|e| e.role == "document" || e.role == "edit" && e.rect.height > 60);
                    let all: Vec<Key> = self.held_keys.iter().chain(&chord).copied().collect();
                    if !super::his::quiet(&all, in_page) && !self.ctx.keep.lock().unwrap_or_else(|e| e.into_inner()).shows(&mut *self.desktop, &all) { { let field = self.desktop.focused().is_some_and(|e| super::his::field(&e)); self.keep_ok(field)?; } }
                    // Enter, the space bar and a letter with Alt press a button as well.
                    let presses = chord.iter().any(|k| matches!(k, Key::Vk(keys::VK_RETURN | keys::VK_SPACE))) || all.contains(&Key::Vk(keys::VK_MENU));
                    if presses && !in_page {
                        let why = self.ctx.keep.lock().unwrap_or_else(|e| e.into_inner()).overwrites(&*self.desktop, None);
                        if let Some(w) = why { return Err(Halt::Outside(w)) }
                    }
                    // In a dialog a letter alone presses its button, too. Which one Enter and the space bar press is known by what has the keys.
                    let dialog = self.desktop.front().is_some_and(|f| f.id != f.main);
                    if !in_page && (presses || dialog && chord.iter().any(|k| matches!(k, Key::Vk(0x41..=0x5A) | Key::Char(_)))) {
                        let on = self.desktop.focused().filter(|e| e.role == "button" && !e.name.is_empty() && !all.contains(&Key::Vk(keys::VK_MENU)) && presses);
                        self.drop_ok(on.as_ref().map(|e| e.name.as_str()))?;
                    }
                }
                (self.ctx.on_act)(Act::Keys(keys::caps(&names)), 0);
                // A letter alone is a shortcut of the program, not the beginning of a word.
                if let [only] = chord[..] {
                    self.desktop.letters(only);
                }
                for k in &chord {
                    if !start {
                        self.focus_ok(&mut seen, typing)?;
                    }
                    self.sent = true;
                    self.desktop.key(*k, true).map_err(Halt::Failed)?;
                    self.held_keys.push(*k);
                }
                for k in chord.iter().rev() {
                    self.desktop.key(*k, false).map_err(Halt::Failed)?;
                    self.held_keys.retain(|x| x != k);
                }
                self.wait(a["waitMs"].as_u64().unwrap_or(30).min(5000))?;
                self.desktop.letters_end();
                Ok(())
            }
            "key_down" | "key_up" => {
                let name = a["key"].as_str().unwrap_or("");
                let k = keys::parse(name).ok_or_else(|| Halt::Failed(format!("unknown key {name}")))?;
                if kind == "key_down" {
                    self.chord_ok(&self.held_keys.iter().copied().chain([k]).collect::<Vec<_>>())?;
                    self.keyboard_ok(false)?;
                    (self.ctx.on_act)(Act::Keys(keys::caps(&[name])), 0);
                    self.sent = true;
                    self.desktop.key(k, true).map_err(Halt::Failed)?;
                    self.held_keys.push(k);
                } else {
                    if self.limited() && !self.held_keys.contains(&k) {
                        self.keyboard_ok(false)?;
                    }
                    self.sent = true;
                    self.desktop.key(k, false).map_err(Halt::Failed)?;
                    self.held_keys.retain(|x| *x != k);
                }
                Ok(())
            }
            "wait" => self.wait(a["ms"].as_u64().unwrap_or(0).min(10_000)),
            "focus_app" => {
                let app = a["app"].as_str().unwrap_or("");
                let found = self.desktop.find_windows(app);
                // Title words find windows here but do not decide: a limited task takes the first one inside its limit.
                let inside = found.iter().find(|(_, w)| policy::outside(w, self.ctx.only).is_none());
                // Among several of one program the one that is meant.
                let named = found.iter().find(|(id, w)| a["window"].as_i64() == Some(*id as i64) && policy::outside(w, self.ctx.only).is_none());
                let Some((window, info)) = named.or(inside).or(found.first()) else {
                    return Err(Halt::Failed(format!("no open window of {app}")));
                };
                self.window_ok(info)?;
                (self.ctx.bring)(self.desktop, *window);
                self.check()?;
                self.desktop.raise(*window).map_err(Halt::Failed)?;
                self.wait(150)?;
                (self.ctx.arrived)(self.desktop);
                Ok(())
            }
            "open" => self.open(a),
            "annotate" | "annotate_clear" => Ok(()),
            "handoff" => Err(Halt::Handoff("agent".into(), a["reason"].as_str().unwrap_or("the agent needs you").into(), None)),
            other => Err(Halt::Failed(format!("unknown action {other}"))),
        }
    }

    /// At full speed, as far as a program's queue goes: Windows keeps some two thousand characters for a program that is slower, and drops what
    /// comes then. So never more than `MOST` wait there: the field is read, and as soon as there is room the next ones follow; the program never
    /// waits for them. False: a long text in a field that does not tell what is in it; nothing was typed.
    fn bursts(&mut self, text: &str, was: &Option<String>, seen: &mut WindowInfo) -> Result<bool, Halt> {
        const MOST: usize = 1400;
        const AT_ONCE: usize = 25;
        let all: Vec<char> = text.chars().collect();
        // A line break is one character, however the field writes it.
        let long = |s: &str| s.chars().filter(|c| *c != '\n').count() + s.chars().filter(|c| *c == '\n').count() - s.matches("\r\n").count();
        if all.len() > MOST && was.is_none() {
            return Ok(false);
        }
        // What the field had without ours; how much of ours it has.
        let (mut before, mut has) = (was.as_deref().map_or(0, long), 0);
        let (mut buf, mut sent) = (String::new(), 0);
        for part in all.chunks(AT_ONCE) {
            if sent + part.len() > has + MOST {
                let (mut last, mut still) = (usize::MAX, 0);
                while sent + part.len() > has + MOST / 2 {
                    self.wait(10)?;
                    let now = self.desktop.field_text().map_or(0, |t| long(&t));
                    still = if now == last { still + 1 } else { 0 };
                    last = now;
                    has = now.saturating_sub(before).min(sent);
                    // It stands still: all it will take is there. It had less than thought, as what was selected is gone.
                    if still >= 25 {
                        (before, has) = (now.saturating_sub(sent), sent);
                    }
                }
            }
            self.check()?;
            self.focus_ok(seen, true)?;
            self.sent = true;
            buf.clear();
            buf.extend(part);
            self.desktop.text(&buf);
            sent += part.len();
            self.at += part.len();
            self.pause(0)?;
        }
        Ok(true)
    }

    /// What stands in the field now, compared with what was typed: at once, or when a slow program has it.
    fn read_back(&mut self, was: Option<String>, text: &str) -> Result<(), Halt> {
        let Some(was) = was else { return Ok(()) };
        for round in 0..14 {
            self.wait(if round == 0 { 20 } else { 80 })?;
            let Some(is) = self.desktop.field_text() else { return Ok(()) };
            let v = compared(&was, text, &is);
            let same = v["same"] == true;
            let mut v = v;
            // Into a page, not into a field of a dialog: it has to stand there at the end, too.
            if self.desktop.focused().is_some_and(|e| e.role == "document" || e.role == "edit" && e.rect.height > 60) { v["page"] = json!(true); }
            self.typed = Some(v);
            if same {
                break;
            }
        }
        Ok(())
    }

    /// A field of one line in which something was chosen to be replaced: "2.00 50 mm" is not 50 mm. Once more with Ctrl+A; a number that is still another
    /// one ends the list there, before a button takes it.
    fn whole(&mut self, text: &str) -> Result<(), Halt> {
        let one = |s: &str| !s.contains(['\n', '\r']) && s.chars().count() <= 80;
        let Some(is) = self.desktop.field_text().filter(|s| one(s) && one(text)) else { return Ok(()) };
        if replaced(text, &is) { return Ok(()); }
        self.one(&json!({ "type": "keypress", "keys": ["CTRL", "A"] }))?;
        self.one(&json!({ "type": "type", "text": text }))?;
        let Some(is) = self.desktop.field_text() else { return Ok(()) };
        if replaced(text, &is) {
            self.typed = Some(json!({ "same": true, "all": is, "again": true }));
        } else if number(text).is_some() {
            return Err(Halt::Failed(format!("the field shows “{}”, not “{text}”; nothing after it was done", is.trim())));
        }
        Ok(())
    }

    /// Starts a program, a document or an address, and brings its window to the front on the agent's screen.
    fn open(&mut self, a: &Value) -> Result<(), Halt> {
        let mut what = open::decide(a, &*self.desktop, self.ctx.blocked, self.ctx.allowed, self.ctx.only);
        match what.verdict {
            Verdict::Yes => {}
            Verdict::Review(_) if a["reviewed"] == true => {}
            Verdict::Review(why) => return Err(Halt::Failed(format!("needs the user's review: {why}"))),
            Verdict::No(why) => return Err(if policy::outside(&WindowInfo { app: what.app.clone(), ..Default::default() }, self.ctx.only).is_some() { Halt::Outside(why) } else { Halt::Failed(why) }),
        }
        let (before, front) = (self.desktop.windows(), self.desktop.front().map(|f| f.id));
        // The browser windows the user has on other screens stay as they are: the page gets a window of its own.
        let home = |r: &Rect| self.ctx.home.is_none_or(|home| home.contains(r.center()));
        if open::has_new_window(&what.app) && a["newWindow"] != true && a["target"].as_str().is_some_and(|t| !t.is_empty()) {
            // A page that is open here is used: what the user or an earlier task did in it is still there.
            let here: Vec<isize> = before.iter().filter(|(_, w, r)| w.app.eq_ignore_ascii_case(&what.app) && self.window_ok(w).is_ok() && home(r)).map(|(id, ..)| *id).collect();
            if let Some(id) = self.desktop.show_page(&here, a["target"].as_str().unwrap_or(""), a["title"].as_str().unwrap_or("")) {
                self.found = true;
                (self.ctx.bring)(self.desktop, id);
                self.check()?;
                self.desktop.raise(id).map_err(Halt::Failed)?;
                self.wait(100)?;
                (self.ctx.arrived)(self.desktop);
                return Ok(());
            }
        }
        let there: Vec<Rect> = before.iter().filter(|(_, w, _)| w.app.eq_ignore_ascii_case(&what.app)).map(|(.., r)| *r).collect();
        if open::has_new_window(&what.app) && !there.is_empty() && self.ctx.home.is_some_and(|home| !there.iter().any(|r| home.contains(r.center()))) {
            let mut own = a.clone();
            own["newWindow"] = json!(true);
            what = open::decide(&own, &*self.desktop, self.ctx.blocked, self.ctx.allowed, self.ctx.only);
        }
        (self.ctx.opening)(&what.app, before.iter().map(|(id, ..)| *id).collect());
        self.sent = true;
        self.desktop.start(&what.file, what.argument.as_deref()).map_err(Halt::Failed)?;
        // A new window, or one of the same program that came to the front (a new tab): whichever program shows it.
        for round in 0..200u32 {
            self.wait(50)?;
            let (now, active) = (self.desktop.windows(), self.desktop.front().map(|f| f.id));
            let may = |w: &WindowInfo| self.window_ok(w).is_ok() && !policy::everywhere(w);
            // A file the user chose himself that only unpacks and starts another program: its window belongs to the task, too.
            if self.kin.is_empty() && !self.ctx.only.is_empty() {
                let other = now.iter().find(|(id, w, _)| !before.iter().any(|(old, ..)| old == id) && !w.own && !w.app.is_empty() && policy::refusal(w, self.ctx.blocked, self.ctx.allowed).is_none() && policy::outside(w, self.ctx.only).is_some());
                if let Some((_, w, _)) = other.filter(|_| open::is_program(&what.file)).filter(|(_, w, _)| self.desktop.kin(&what.file, w.pid)) {
                    let app = w.app.to_lowercase();
                    (self.ctx.kin)(&app);
                    self.kin.push(app);
                    continue;
                }
            }
            let new = now.iter().find(|(id, w, _)| may(w) && !before.iter().any(|(old, ..)| old == id));
            let same = |w: &WindowInfo| !what.app.is_empty() && w.app.eq_ignore_ascii_case(&what.app);
            let another_page = |id: &isize, w: &WindowInfo| before.iter().any(|(old, was, _)| old == id && was.title != w.title);
            let known = now.iter().find(|(id, w, _)| may(w) && same(w) && (Some(*id) == active && active != front || another_page(id, w) || round >= 20));
            if let Some((id, ..)) = new.or(known) {
                (self.ctx.bring)(self.desktop, *id);
                self.check()?;
                self.desktop.raise(*id).map_err(Halt::Failed)?;
                self.wait(150)?;
                (self.ctx.arrived)(self.desktop);
                return Ok(());
            }
        }
        Err(Halt::Failed(format!("{} was opened, but no window of it came up within 10 s", what.shown)))
    }

    /// Release whatever this batch still holds (a takeover in the middle of a chord or a drag).
    fn release(&mut self) {
        for b in std::mem::take(&mut self.held_buttons) {
            self.desktop.button(b, false);
        }
        for k in std::mem::take(&mut self.held_keys).into_iter().rev() {
            let _ = self.desktop.key(k, false);
        }
        self.desktop.letters_end();
    }
}

/// Whether the line changes its direction there by more than 40°, or ends. Looked at over three points on each side: what trembles is no corner.
fn turns_at(points: &[Point], i: usize) -> bool {
    let (a, p, b) = (points[i.saturating_sub(3)], points[i], points[(i + 3).min(points.len() - 1)]);
    let (u, v) = (((p.x - a.x) as f64, (p.y - a.y) as f64), ((b.x - p.x) as f64, (b.y - p.y) as f64));
    let long = u.0.hypot(u.1) * v.0.hypot(v.1);
    i + 1 == points.len() || long > 0.0 && (u.0 * v.0 + u.1 * v.1) / long < 0.766
}

/// The screen point an action names: a pixel of the picture the model saw, or (an element's middle, `space: "screen"`) a
/// pixel of the desktop as it is.
pub fn point_of(map: &Mapping, a: &Value) -> Option<Point> {
    let (x, y) = (a["x"].as_f64()?, a["y"].as_f64()?);
    Some(if a["space"] == "screen" { Point { x: x.floor() as i32, y: y.floor() as i32 } } else { map.to_screen(x, y) })
}

pub fn run(desktop: &mut dyn Desktop, actions: &[Value], ctx: &Context) -> Outcome {
    let mut run = Run { desktop, ctx, held_keys: Vec::new(), held_buttons: Vec::new(), sent: false, framed: Default::default(), found: false, kin: Vec::new(), unseen: None, typed: None, at: 0, meant: std::cell::Cell::new(ctx.front), opened: Default::default() };
    let mut results = Vec::new();
    for (index, a) in actions.iter().enumerate() {
        let kind = a["type"].as_str().unwrap_or("?").to_string();
        (run.sent, run.found, run.unseen, run.typed, run.at) = (false, false, None, None, 0);
        // What was chosen before it is typed is to be replaced: then the whole field is what was typed, or the next button must not be pressed.
        let instead = kind == "type" && actions[..index].iter().rfind(|b| b["type"] != "wait").is_some_and(chooses_all);
        let hands = !matches!(kind.as_str(), "wait" | "annotate" | "annotate_clear" | "move");
        let there = (hands && ctx.keep.lock().unwrap_or_else(|e| e.into_inner()).on).then(|| run.desktop.windows().into_iter().map(|(id, ..)| id).collect::<Vec<_>>());
        let did = run.one(a).and_then(|_| if instead { run.whole(a["text"].as_str().unwrap_or("")) } else { Ok(()) });
        match did {
            Ok(()) => {
                if there.is_some() {
                    run.meant.set(run.desktop.front().map(|f| f.id));
                    { let mut k = ctx.keep.lock().unwrap_or_else(|e| e.into_inner()); k.last = there.clone().unwrap_or_default(); k.front = run.meant.get(); }
                    *run.opened.borrow_mut() = there;
                    if matches!(kind.as_str(), "type" | "keypress" | "fill_name" | "key_up" | "click") { ctx.keep.lock().unwrap_or_else(|e| e.into_inner()).after(&*run.desktop) }
                }
                let mut r = json!({ "index": index, "type": kind, "status": "done" });
                if run.found {
                    r["found"] = json!(true);
                }
                // Where on the screen, and in which window: a picture and its pixels are gone later.
                if a["x"].is_number() {
                    if let Some(p) = point_of(&ctx.map, a) { r["place"] = json!([p.x, p.y]); }
                } else if let Some(all) = a["path"].as_array() {
                    r["places"] = all.iter().filter_map(|p| point_of(&ctx.map, p)).map(|p| json!([p.x, p.y])).collect();
                }
                if let Some(n) = run.unseen {
                    r["unseen"] = json!(n);
                }
                if let Some(v) = run.typed.take() {
                    r["typed"] = v;
                }
                results.push(r)
            }
            Err(halt) => {
                // How this program gives up a drag, when the caller knows it: then letting go drops nothing.
                let cancel = run.chord_of(&a["cancel"]).unwrap_or_default();
                let cancelled = !run.held_buttons.is_empty() && !cancel.is_empty() && run.window_ok(&run.desktop.foreground()).is_ok();
                for (k, down) in cancel.iter().filter(|_| cancelled).flat_map(|k| [(k, true), (k, false)]) {
                    let _ = run.desktop.key(*k, down);
                }
                // key_down without key_up is intended across actions, but never across an early stop.
                run.release();
                (ctx.on_target)(None);
                let (status, reason, handoff, error) = match halt {
                    Halt::Interrupted(Stop::Takeover) => ("interrupted", Some("takeover".to_string()), None, "you took over".to_string()),
                    Halt::Interrupted(Stop::Stop) => ("paused", Some("stopped".to_string()), None, "stopped".to_string()),
                    Halt::Interrupted(_) => ("paused", Some("paused".to_string()), None, "paused".to_string()),
                    Halt::Handoff(kind, reason, window) => ("handoff", Some(reason.clone()), Some((kind, reason.clone(), window)), reason),
                    Halt::Outside(reason) => ("denied", Some(reason.clone()), None, reason),
                    Halt::Blocked(reason, w) => {
                        let reason = format!("{reason}. PKM does nothing in this window ({}); bring the one you need to the front with focus_app or open", if w.app.is_empty() { "unknown program" } else { &w.app });
                        ("blocked", Some(reason.clone()), None, reason)
                    }
                    Halt::Failed(e) => ("failed", Some(e.clone()), None, e),
                };
                results.push(json!({ "index": index, "type": kind, "status": "failed", "error": error, "sent": run.sent, "at": run.at, "cancelled": cancelled }));
                for (rest, b) in actions.iter().enumerate().skip(index + 1) {
                    results.push(json!({ "index": rest, "type": b["type"].as_str().unwrap_or("?"), "status": "skipped" }));
                }
                return Outcome { status, results, reason, handoff };
            }
        }
    }
    if run.limited() {
        // The next batch would not know about a key still down (Alt held here, Tab there switches apps).
        run.release();
    }
    Outcome { status: "completed", results, reason: None, handoff: None }
}

/// Whether `text` was added to what stood there before: `{same}`, or where the first difference is and what stands there.
fn compared(was: &str, text: &str, is: &str) -> Value {
    let plain = |s: &str| s.replace("\r\n", "\n").replace(['\r', '\u{2028}', '\u{2029}'], "\n").replace('\u{a0}', " ");
    // Many editors end with a line of their own.
    let (was, text, is) = (plain(was), plain(text), plain(is));
    if is.matches(&text).count() > was.matches(&text).count() || is.trim_end_matches('\n') == text.trim_end_matches('\n') {
        return json!({ "same": true, "all": is.trim_end_matches('\n').chars().take(600).collect::<String>() });
    }
    // It was put somewhere in what was there: what is in front of it is the same as before.
    let (old, new): (Vec<char>, Vec<char>) = (was.chars().collect(), is.chars().collect());
    let front = old.iter().zip(&new).take_while(|(a, b)| a == b).count();
    let at = (0..=front).rev().max_by_key(|k| new[*k..].iter().zip(text.chars()).take_while(|(a, b)| **a == *b).count()).unwrap_or(0);
    let right = new[at..].iter().zip(text.chars()).take_while(|(a, b)| **a == *b).count();
    let part = |s: String| s.chars().skip(right.saturating_sub(5)).take(20).collect::<String>();
    json!({ "same": false, "at": right + 1, "wanted": part(text.clone()), "there": part(new[at..].iter().collect()) })
}

/// Everything in the field, or what a triple click takes, is chosen by it.
fn chooses_all(a: &Value) -> bool {
    a["type"] == "triple_click" || a["type"] == "keypress" && a["keys"].as_array().is_some_and(|k| k.len() == 2 && k[0].as_str().is_some_and(|k| k.eq_ignore_ascii_case("ctrl")) && k[1].as_str().is_some_and(|k| k.eq_ignore_ascii_case("a")))
}

/// "20", "-5 mm", "30,31°": the number, and what stands behind it.
fn number(s: &str) -> Option<(f64, &str)> {
    let s = s.trim();
    let end = s.char_indices().find(|(i, c)| !(c.is_ascii_digit() || matches!(c, '.' | ',') || *i == 0 && matches!(c, '-' | '+' | '−'))).map_or(s.len(), |(i, _)| i);
    let plain: String = s[..end].replace('−', "-");
    // One comma alone is a decimal point, else commas part thousands.
    let plain = if plain.matches(',').count() == 1 && !plain.contains('.') { plain.replace(',', ".") } else { plain.replace(',', "") };
    let unit = s[end..].trim();
    (unit.chars().count() <= 5 && !unit.contains(|c: char| c.is_ascii_digit() || c.is_whitespace())).then(|| plain.parse().ok()).flatten().map(|n| (n, unit))
}

/// Whether a field holds just what was typed: the same number, or the same text and at most what the program adds behind it.
fn replaced(text: &str, is: &str) -> bool {
    match (number(text), number(is)) {
        // In another unit it is another number: 6 cm are 2.36″. Whether it is right is looked at later (claims.ts).
        (Some((_, u)), Some((_, v))) if !u.is_empty() && !v.is_empty() && !u.eq_ignore_ascii_case(v) => true,
        (Some((a, _)), Some((b, _))) => (a - b).abs() < 1e-9 + a.abs() * 1e-6,
        (Some(_), None) => false,
        _ => is.trim_start().starts_with(text.trim()),
    }
}

/// Up to 40 places of a path, as they were before it.
struct Looks(Vec<(Point, [u8; 3])>);

impl Looks {
    fn colour(desktop: &mut dyn Desktop, p: Point) -> Option<[u8; 3]> {
        desktop.capture(Rect { x: p.x, y: p.y, width: 1, height: 1 }).ok().map(|b| [b.data[0], b.data[1], b.data[2]])
    }
    fn before(desktop: &mut dyn Desktop, points: &[Point]) -> Option<Looks> {
        let step = points.len().div_ceil(40).max(1);
        Some(Looks(points.iter().step_by(step).map(|p| Self::colour(desktop, *p).map(|c| (*p, c))).collect::<Option<_>>()?))
    }
    /// How many of them are as before: nothing was drawn or moved there.
    fn same(&self, desktop: &mut dyn Desktop) -> usize {
        self.0.iter().filter(|(p, c)| Self::colour(desktop, *p) == Some(*c)).count()
    }
}

#[cfg(test)]
mod tests {
    use super::super::sim::SimDesktop;
    use super::*;
    use std::sync::Arc;

    const WHOLE: Mapping = Mapping { region: Rect { x: 0, y: 0, width: 1280, height: 800 }, width: 1280, height: 800 };

    /// In a task, which may read what it works in.
    fn scene() -> SimDesktop {
        let d = SimDesktop::scene();
        d.reads.begin(Vec::new(), &[]);
        d
    }

    fn ctx<'a>(interrupt: &'a Interrupt, blocked: &'a [String]) -> Context<'a> {
        static ONE: std::sync::OnceLock<Vec<Monitor>> = std::sync::OnceLock::new();
        Context { speed: Speed::Fast, pace: Pace::default(), pause: &|_| {}, blocked, allowed: &[], only: &[], consoles: &[], keep: &super::super::his::OFF, front: None, interrupt, map: WHOLE, screens: ONE.get_or_init(|| SimDesktop::scene().monitors()), within: None,
            point: &|_| 0, on_drag: &|_| {}, on_act: &|_, _| {}, on_target: &|_| {}, home: None, opening: &|_, _| {}, kin: &|_| {}, bring: &|_, _| {}, arrived: &|_| {}, make_way: &|_| {}, held: &|| false, sleep: &|_| {} }
    }

    #[test]
    fn a_picture_without_a_name_on_a_button_does_not_hide_it_but_another_button_does() {
        let mut d = scene();
        d.show_basics(None, false);
        d.basics.as_mut().unwrap().real = Some(crate::core::paint11::Real::new());
        d.start("mspaint.exe", None).unwrap();
        let w = d.windows[0].rect;
        let i = Interrupt::default();
        let mut press = |name: &str, x: i32, y: i32| { let r = run(&mut d, &[json!({ "type": "click", "x": w.x + x, "y": w.y + y, "space": "screen", "verify": { "name": name } })], &ctx(&i, &[])); (r.status, format!("{:?}", r.results)) };
        let r = press("Pencil", 37, 77);
        assert_eq!(r.0, "completed", "its picture is there: {}", r.1);
        assert_eq!(press("Eraser", 37, 77).0, "failed", "Pencil is there");
        assert_eq!(press("Save", 300, 300).0, "failed", "the canvas is there");
    }

    #[test]
    fn a_row_of_a_list_is_pressed_on_any_of_its_cells_but_not_on_a_button_in_it() {
        let mut d = scene();
        let w = d.windows[0].rect;
        let el = |role: &str, name: &str, x: i32, wide: i32| super::super::Element { role: role.into(), name: name.into(), rect: Rect { x: w.x + x, y: w.y + 100, width: wide, height: 24 }, enabled: true, ..Default::default() };
        d.windows[0].elements = vec![el("list item", "a1", 20, 300), el("edit", "Date modified", 120, 80), el("button", "Share", 220, 60)];
        let i = Interrupt::default();
        let mut press = |name: &str, x: i32| run(&mut d, &[json!({ "type": "click", "x": w.x + x, "y": w.y + 110, "space": "screen", "verify": { "name": name } })], &ctx(&i, &[])).status;
        assert_eq!((press("a1", 150), press("a1", 240), press("a2", 150)), ("completed", "failed", "failed"));
    }

    #[test]
    fn what_was_typed_is_compared_with_what_stands_there() {
        assert_eq!(compared("", "a\nb", "a\rb\r")["same"], true);
        assert_eq!(compared("abc ", "abc", "abc abc")["same"], true);
        assert_eq!(compared("xabc", "abc", "xabc")["same"], false, "it stood there before");
        let v = compared("old ", "Hello 你好", "old Hell 你好");
        assert_eq!((&v["at"], &v["wanted"], &v["there"]), (&json!(5), &json!("Hello 你好"), &json!("Hell 你好")), "{v}");
        let mut d = scene();
        d.show_basics(Some('l'), false);
        d.reads.begin(Vec::new(), &[]);
        let i = Interrupt::default();
        let out = run(&mut d, &[json!({ "type": "open", "app": "notepad.exe" }), json!({ "type": "type", "text": "Hello" }), json!({ "type": "type", "text": " 你好 🙂" })], &ctx(&i, &[]));
        assert_eq!((&out.results[1]["typed"]["at"], &out.results[2]["typed"]["same"]), (&json!(4), &json!(true)), "{out:?}");
        assert_eq!(d.basics.as_ref().unwrap().tabs[0].1, "my own words");
    }

    #[test]
    fn what_is_typed_over_a_chosen_text_is_the_whole_field() {
        for (text, is, yes) in [("50 mm", "2.00 50 mm", false), ("-1", "0.00 -1", false), ("35", "35 mm", true), ("20", "20.00 mm", true), ("12,5", "12.50", true), ("10", "510", false), ("-5", "−5 mm", true), ("30.31", "30.311 mm", false), ("Flange", "UnnamedFlange", false), ("Flange", "Flange.FCStd", true), ("Flange", "Flange", true), ("20", "20 of 30", false), ("6 cm", "2.36″", true)] {
            assert_eq!(replaced(text, is), yes, "{text} | {is}");
        }
        // A triple click chooses nothing in this field, as in a slow program; a button follows.
        let go = |held: bool| {
            let mut d = scene();
            let (i, at) = (Interrupt::default(), { let e = d.windows[0].elements.iter_mut().find(|e| e.role == "edit").unwrap(); e.value = Some("2.00 ".into()); e.rect.center() });
            d.stubborn = held;
            let click = |k: &str| json!({ "type": k, "x": at.x, "y": at.y, "space": "screen" });
            let out = run(&mut d, &[click("triple_click"), json!({ "type": "type", "text": "50 mm" }), json!({ "type": "keypress", "keys": ["TAB"] })], &ctx(&i, &[]));
            (out, d.windows[0].elements.iter().find(|e| e.role == "edit").unwrap().value.clone().unwrap())
        };
        let (out, is) = go(false);
        assert_eq!((out.status, is.as_str(), &out.results[1]["typed"]["again"]), ("completed", "50 mm", &json!(true)), "{out:?}");
        let (out, _) = go(true);
        assert_eq!((out.status, &out.results[2]["status"]), ("failed", &json!("skipped")), "{out:?}");
        assert!(out.reason.unwrap().starts_with("the field shows “2.00"), "said with what stands there");
    }

    #[test]
    fn the_panel_makes_way_before_anything_is_checked_or_moved() {
        let mut d = scene();
        let (i, before) = (Interrupt::default(), d.cursor());
        let asked = std::cell::RefCell::new(Vec::new());
        let moved = std::cell::Cell::new(false);
        let c = Context { make_way: &|t| { assert!(!moved.get()); asked.borrow_mut().push(t.to_vec()); }, point: &|_| { moved.set(true); 0 }, ..ctx(&i, &[]) };
        let to = Point { x: before.x + 40, y: before.y };
        run(&mut d, &[json!({ "type": "move", "x": to.x, "y": to.y })], &c);
        assert_eq!(*asked.borrow(), [vec![to]]);
        assert!(moved.get());
        asked.borrow_mut().clear();
        moved.set(false);
        run(&mut d, &[json!({ "type": "drag", "path": [{ "x": 300, "y": 300 }, { "x": 320, "y": 330 }] }), json!({ "type": "wait", "ms": 1 })], &c);
        assert_eq!(asked.borrow()[0], [Point { x: 300, y: 300 }, Point { x: 320, y: 330 }], "a drag needs its whole path");
    }

    #[test]
    fn clicks_types_and_presses_keys() {
        let mut d = scene();
        let i = Interrupt::default();
        let body = d.element_center("Message body");
        let out = run(&mut d, &[json!({ "type": "focus_app", "app": "outlook" }), json!({ "type": "click", "x": body.x, "y": body.y }),
            json!({ "type": "type", "text": "Hi Anna" }), json!({ "type": "keypress", "keys": ["CTRL", "S"] })], &ctx(&i, &[]));
        assert_eq!(out.status, "completed", "{out:?}");
        assert_eq!(d.value_of("Message body").as_deref(), Some("Hi Anna"));
        assert!(d.log.iter().any(|l| l == "keys CTRL+S"), "{:?}", d.log);
    }

    #[test]
    fn a_button_and_a_field_by_their_names_need_no_pointer_and_no_key() {
        let (mut d, i) = (scene(), Interrupt::default());
        let (body, send, was) = (d.element_center("Message body"), d.element_center("Send"), d.cursor);
        let at = |kind: &str, p: Point, more: Value| { let mut a = json!({ "type": kind, "x": p.x, "y": p.y, "space": "screen", "verify": { "name": "" } }); more.as_object().unwrap().iter().for_each(|(k, v)| a[k] = v.clone()); a };
        let out = run(&mut d, &[at("fill_name", body, json!({ "text": "Hi Anna" })), at("press_name", send, json!({}))], &ctx(&i, &[]));
        assert_eq!((out.status, &out.results[0]["typed"]["same"]), ("completed", &json!(true)), "{out:?}");
        assert!(d.log.iter().any(|l| l == "sent") && !d.log.iter().any(|l| l.starts_with("press in") || l.starts_with("keys")) && d.cursor == was, "{:?}", d.log);
        d.show_password_dialog();
        let field = d.element_center("Password");
        assert_eq!(run(&mut d, &[at("fill_name", field, json!({ "text": "secret" }))], &ctx(&i, &[])).status, "handoff");
    }

    #[test]
    fn a_console_in_a_program_gets_no_keys_unless_the_user_lets_it() {
        let i = Interrupt::default();
        let mut d = scene();
        d.show_console();
        let c = ctx(&i, &[]);
        let go = |d: &mut SimDesktop, a: Value, c: &Context| run(d, &[a], c);
        let at = d.element_center("Python Console");
        assert_eq!(go(&mut d, json!({ "type": "click", "x": at.x, "y": at.y }), &c).status, "completed");
        for a in [json!({ "type": "type", "text": "rm -r x" }), json!({ "type": "keypress", "keys": ["ENTER"] }), json!({ "type": "keypress", "keys": ["CTRL", "V"] }), json!({ "type": "keypress", "keys": ["a"] }), json!({ "type": "fill_name", "x": at.x, "y": at.y, "text": "ls" })] {
            let out = go(&mut d, a.clone(), &c);
            assert_eq!((out.status, out.reason.as_deref()), ("denied", Some("CONSOLE: cad.exe: Python Console")), "{a}");
            assert_eq!(out.results[0]["sent"], false, "{a}");
        }
        assert_eq!(go(&mut d, json!({ "type": "keypress", "keys": ["ESC"] }), &c).status, "completed");
        let (other, here) = (["notepad.exe".to_string()], ["CAD.EXE".to_string()]);
        assert_eq!(go(&mut d, json!({ "type": "type", "text": "ls" }), &Context { consoles: &other, ..ctx(&i, &[]) }).status, "denied", "one program is not all of them");
        assert_eq!(go(&mut d, json!({ "type": "type", "text": "ls" }), &Context { consoles: &here, ..ctx(&i, &[]) }).status, "completed");
    }

    #[test]
    fn hands_password_fields_admin_and_blocked_windows_to_the_user() {
        let i = Interrupt::default();
        let mut d = scene();
        d.show_password_dialog();
        let field = d.element_center("Password");
        let out = run(&mut d, &[json!({ "type": "click", "x": field.x, "y": field.y }), json!({ "type": "type", "text": "secret" })], &ctx(&i, &[]));
        assert_eq!((out.status, out.handoff.as_ref().map(|h| h.0.as_str())), ("handoff", Some("password")));
        assert!(d.value_of("Password").unwrap_or_default().is_empty(), "nothing typed");

        let mut d = scene();
        d.show_uac();
        let yes = d.element_center("Yes");
        let out = run(&mut d, &[json!({ "type": "click", "x": yes.x, "y": yes.y })], &ctx(&i, &[]));
        assert_eq!(out.status, "handoff");
        assert!(!d.log.iter().any(|l| l.starts_with("click Yes")));

        let mut d = scene();
        let notepad = d.element_center("Text editor");
        let blocked = vec!["notepad.exe".to_string()];
        let out = run(&mut d, &[json!({ "type": "click", "x": notepad.x, "y": notepad.y })], &ctx(&i, &blocked));
        assert_eq!((out.status, out.handoff.is_none()), ("blocked", true));
    }

    /// The second test on the real PC: the user had allowed the task in PKM, so VS Code (blocked) was in front.
    #[test]
    fn a_blocked_window_in_front_does_not_stop_the_task() {
        let i = Interrupt::default();
        let blocked = vec!["code.exe".to_string()];
        let page = r"C:\Users\someone\Local\pkm-desktop-test.html";
        let mut d = scene();
        d.show_vscode();
        let c = ctx(&i, &blocked);
        let typed = run(&mut d, &[json!({ "type": "type", "text": "msedge" })], &c);
        assert_eq!((typed.status, typed.handoff.is_none()), ("blocked", true));
        assert!(typed.reason.unwrap().contains("focus_app or open"));
        let out = run(&mut d, &[json!({ "type": "open", "app": "msedge.exe", "target": page, "newWindow": true })], &c);
        assert_eq!((out.status, d.foreground().app.as_str()), ("completed", "msedge.exe"), "{out:?}");
        assert!(d.foreground().title.contains("pkm-desktop-test.html") && d.log.iter().all(|l| !l.contains("in Code.exe")), "{:?}", d.log);
        // Another window of the task, or Start, from the same situation.
        for a in [json!({ "type": "focus_app", "app": "notepad" }), json!({ "type": "keypress", "keys": ["WIN"] })] {
            let mut d = scene();
            d.show_vscode();
            assert_eq!(run(&mut d, &[a], &c).status, "completed");
        }
        assert_eq!(run(&mut d, &[json!({ "type": "open", "app": "code.exe" })], &c).status, "failed", "a blocked program is not opened either");
    }

    #[test]
    fn open_starts_only_what_the_rules_and_the_user_allow() {
        let i = Interrupt::default();
        let mut d = scene();
        let setup = json!({ "type": "open", "target": r"C:\Users\me\Downloads\setup.exe" });
        let out = run(&mut d, &[setup.clone()], &ctx(&i, &[]));
        assert!(out.status == "failed" && out.reason.unwrap().contains("needs the user's review") && !d.log.iter().any(|l| l.starts_with("start")));
        let mut reviewed = setup;
        reviewed["reviewed"] = json!(true);
        assert_eq!(run(&mut d, &[reviewed], &ctx(&i, &[])).status, "completed");
        let only = vec!["notepad.exe".to_string()];
        let c = Context { only: &only, ..ctx(&i, &[]) };
        assert_eq!(run(&mut d, &[json!({ "type": "open", "target": "https://example.com" })], &c).status, "denied");
        assert_eq!(run(&mut d, &[json!({ "type": "open", "app": "notepad.exe", "target": r"C:\a\b.txt" })], &c).status, "completed");
    }

    #[test]
    fn a_page_gets_its_own_window_when_the_browser_is_only_on_another_screen() {
        let i = Interrupt::default();
        let page = json!({ "type": "open", "target": "https://example.com/a" });
        let home = Some(Rect { x: 0, y: 0, width: 1280, height: 800 });
        let started = |x: Option<i32>, home| {
            let mut d = scene();
            if let Some(x) = x {
                d.show_password_dialog();
                d.place("msedge.exe", x, 50);
            }
            let (order, known) = (std::cell::RefCell::new(Vec::new()), d.windows().len());
            let c = Context { home, opening: &|app, before| order.borrow_mut().push(format!("open {app} {}", before.len() == known)), bring: &|d, id| order.borrow_mut().push(format!("bring {}", d.front().unwrap().id != id)),
                arrived: &|_| order.borrow_mut().push("arrived".into()), ..ctx(&i, &[]) };
            assert_eq!(run(&mut d, std::slice::from_ref(&page), &c).status, "completed");
            assert_eq!(order.borrow().join(", "), "open msedge.exe true, bring true, arrived", "moved before it comes to the front");
            d.log.iter().find(|l| l.starts_with("start")).cloned().unwrap()
        };
        assert_eq!(started(None, home), "start a");
        assert_eq!(started(Some(100), home), "start a", "a tab in the window that is here");
        assert_eq!(started(Some(3000), home), "start msedge.exe --new-window \"https://example.com/a\"");
        assert_eq!(started(Some(3000), None), "start a");
    }

    #[test]
    fn a_takeover_stops_the_batch_and_releases_keys() {
        let mut d = scene();
        let i = Arc::new(Interrupt::default());
        let flag = i.clone();
        let sleeps = std::cell::Cell::new(0);
        let sleep = |_| { sleeps.set(sleeps.get() + 1); if sleeps.get() == 3 { flag.raise(Stop::Takeover); } };
        let c = Context { speed: Speed::Slow, sleep: &sleep, ..ctx(&i, &[]) };
        let out = run(&mut d, &[json!({ "type": "key_down", "key": "SHIFT" }), json!({ "type": "click", "x": 900, "y": 600 }),
            json!({ "type": "type", "text": "never" })], &c);
        assert_eq!(out.status, "interrupted");
        assert_eq!(out.results[2]["status"], "skipped");
        assert!(d.held().is_empty(), "SHIFT was released: {:?}", d.held());
    }

    #[test]
    fn refuses_the_users_chords_and_stale_targets() {
        let mut d = scene();
        let i = Interrupt::default();
        let out = run(&mut d, &[json!({ "type": "keypress", "keys": ["CTRL", "ALT", "SPACE"] })], &ctx(&i, &[]));
        assert_eq!(out.status, "failed");
        let send = d.element_center("Send");
        let out = run(&mut d, &[json!({ "type": "click", "x": send.x, "y": send.y, "verify": { "name": "Delete" } })], &ctx(&i, &[]));
        assert!(out.reason.unwrap().starts_with("stale-target"));
    }

    #[test]
    fn a_pixel_of_the_picture_and_the_screen_agree_on_every_screen() {
        for (name, monitors) in screens::desks::all() {
            for m in &monitors {
                let b = m.bounds;
                let window = Rect { x: b.x + b.width / 5, y: b.y + b.height / 7, width: b.width / 2 + 1, height: b.height / 3 + 2 };
                for region in [b, window] {
                    for edge in [1024usize, 1366, 9999] {
                        let shot = super::super::frame::Bgra { width: region.width as usize, height: region.height as usize, data: vec![0; (region.width * region.height * 4) as usize] };
                        let (img, _) = super::super::frame::downscale(&shot, edge);
                        let map = Mapping { region, width: img.width as i32, height: img.height as i32 };
                        for i in 0..=200 {
                            let f = Point { x: (map.width - 1) * i / 200, y: (map.height - 1) * (200 - i) / 200 };
                            let p = map.to_screen(f.x as f64, f.y as f64);
                            assert!(region.contains(p), "{name} {}: {f:?} is {p:?}", m.name);
                            assert_eq!(map.to_frame(p), f, "{name} {}", m.name);
                            // The other way it comes back within the pixel of the picture.
                            let s = Point { x: region.x + (region.width - 1) * i / 200, y: region.y + (region.height - 1) * i / 200 };
                            let g = map.to_frame(s);
                            let back = map.to_screen(g.x as f64, g.y as f64);
                            let most = (0.5 / map.scale()).ceil() as i32 + 1;
                            assert!((back.x - s.x).abs() <= most && (back.y - s.y).abs() <= most, "{name}: {s:?} → {g:?} → {back:?}");
                        }
                        if img.width as i32 == region.width {
                            assert_eq!(map.to_screen(10.0, 20.0), Point { x: region.x + 10, y: region.y + 20 }, "not scaled: the same pixels");
                        }
                        assert_eq!(map.rect(region), Rect { x: 0, y: 0, width: map.width, height: map.height });
                    }
                }
            }
        }
    }

    /// Notepad is on a second screen at 150 %, left of the first one and higher up.
    fn two_screens() -> SimDesktop {
        let mut d = scene();
        d.monitors.push(screens::desks::monitor("sim2", -1920, -300, 1920, 1080, 1.5));
        d.monitors[1].number = 2;
        d.place("notepad.exe", -1500, -100);
        d
    }

    #[test]
    fn points_and_checks_work_on_the_other_screen() {
        let (mut d, i) = (two_screens(), Interrupt::default());
        let monitors = d.monitors();
        let editor = d.element_center("Text editor");
        assert!(editor.x < 0 && editor.y > -300);
        let map = Mapping { region: monitors[1].bounds, width: 1366, height: 768 };
        let f = map.to_frame(editor);
        let only = vec!["notepad.exe".to_string()];
        let c = Context { screens: &monitors, map, only: &only, ..ctx(&i, &[]) };
        let out = run(&mut d, &[json!({ "type": "click", "x": f.x, "y": f.y, "verify": { "name": "Text editor" } }), json!({ "type": "type", "text": "hi" }),
            json!({ "type": "click", "x": editor.x, "y": editor.y, "space": "screen" })], &c);
        assert_eq!((out.status, d.value_of("Text editor").as_deref()), ("completed", Some("hi")), "{out:?}");
        assert_eq!(d.cursor(), editor, "exactly the element's middle");
        // The app limit, the block list, a password field and an admin window decide the same there.
        d.place("OUTLOOK.EXE", -1900, -290);
        let send = d.element_center("Send");
        let click = |p: Point| json!({ "type": "click", "x": p.x, "y": p.y, "space": "screen" });
        assert_eq!(run(&mut d, &[click(send)], &c).status, "denied");
        let blocked = vec!["outlook.exe".to_string()];
        assert_eq!(run(&mut d, &[click(send)], &Context { screens: &monitors, ..ctx(&i, &blocked) }).status, "blocked");
        d.show_password_dialog();
        d.place("msedge.exe", -900, 100);
        let field = d.element_center("Password");
        let c = Context { screens: &monitors, ..ctx(&i, &[]) };
        assert_eq!(run(&mut d, &[click(field), json!({ "type": "type", "text": "secret" })], &c).handoff.unwrap().0, "password");
        d.show_uac();
        d.place("consent.exe", -900, 100);
        let yes = d.element_center("Yes");
        assert_eq!(run(&mut d, &[click(yes)], &c).handoff.unwrap().0, "elevated");
        assert!(d.log.iter().all(|l| l != "sent" && l != "click Yes" && !l.starts_with("typed 6")), "{:?}", d.log);
    }

    #[test]
    fn nothing_is_pointed_at_between_the_screens_outside_the_chosen_one_or_after_they_changed() {
        let (mut d, i) = (two_screens(), Interrupt::default());
        let monitors = d.monitors();
        let at = |x: i32, y: i32| json!({ "type": "move", "x": x, "y": y, "space": "screen" });
        let c = Context { screens: &monitors, ..ctx(&i, &[]) };
        assert!(run(&mut d, &[at(-100, 790)], &c).reason.unwrap().contains("outside the screen"), "below the left screen, beside the right one");
        assert_eq!(run(&mut d, &[at(-100, 700)], &c).status, "completed");
        let c = Context { within: Some(monitors[1].bounds), ..c };
        assert!(run(&mut d, &[at(100, 100)], &c).reason.unwrap().contains("the user chose"));
        d.monitors.pop();
        assert!(run(&mut d, &[at(-100, 700)], &c).reason.unwrap().starts_with("stale-target: the screens changed"));
    }

    #[test]
    fn it_waits_while_the_user_drags_the_task_list() {
        let mut d = scene();
        let i = Interrupt::default();
        let left = std::cell::Cell::new(5);
        let c = Context { held: &|| left.get() > 0, sleep: &|_| left.set(left.get() - 1), ..ctx(&i, &[]) };
        assert_eq!(run(&mut d, &[json!({ "type": "keypress", "keys": ["CTRL", "S"] })], &c).status, "completed");
        assert_eq!(left.get().min(0), left.get(), "only once they let go");
        let c = Context { held: &|| true, sleep: &|_| i.raise(Stop::Stop), ..ctx(&i, &[]) };
        assert_eq!(run(&mut d, &[json!({ "type": "keypress", "keys": ["CTRL", "S"] })], &c).status, "paused", "Esc twice works also then");
    }

    #[test]
    fn brisk_is_seen_as_a_movement_and_the_frame_stays_instead_of_a_ring() {
        let mut d = scene();
        d.show_basics(None, false);
        d.basics.as_mut().unwrap().real = Some(crate::core::paint11::Real::new());
        d.start("mspaint.exe", None).unwrap();
        let (i, w) = (Interrupt::default(), d.windows[0].rect);
        let (log, slept) = (std::cell::RefCell::new(Vec::new()), std::cell::Cell::new(0));
        let c = Context { speed: Speed::Brisk, on_act: &|act, _| log.borrow_mut().push(act.name()), on_target: &|r| if r.is_some() { log.borrow_mut().push("target") }, sleep: &|ms| slept.set(slept.get() + ms), ..ctx(&i, &[]) };
        let pencil = json!({ "x": w.x + 37, "y": w.y + 77, "space": "screen", "verify": { "name": "Pencil" } });
        let act = |kind: &str, more: Value| { let mut a = pencil.clone(); a["type"] = json!(kind); a.as_object_mut().unwrap().extend(more.as_object().unwrap().clone()); a };
        let out = run(&mut d, &[act("click", json!({}))], &c);
        assert_eq!((out.status, log.borrow().join(" ")), ("completed", "aim".into()), "{:?}", out.results);
        assert!((121..=super::super::motion::BRISK_MS + 120).contains(&slept.get()), "{} ms on the way", slept.get());
        log.borrow_mut().clear();
        // Nobody knows what is there: then the ring says where it was pressed.
        run(&mut d, &[json!({ "type": "click", "x": w.x + 37, "y": w.y + 77, "space": "screen" })], &c);
        assert_eq!(log.borrow().join(" "), "click");
        log.borrow_mut().clear();
        let all = d.windows[0].elements.clone();
        let e = all.iter().find(|e| e.name == "Pencil").unwrap();
        let out = run(&mut d, &[act("press_element", json!({ "role": e.role, "name": "Pencil", "id": e.automation_id, "size": [e.rect.width, e.rect.height], "waitMs": 0 }))], &c);
        assert_eq!((out.status, log.borrow().join(" ")), ("completed", "aim".into()), "without a mouse it is seen, too: {:?}", out.results);
    }

    #[test]
    fn pkms_pointer_leads_and_the_real_one_follows() {
        let mut d = scene();
        let i = Interrupt::default();
        let (log, slept) = (std::cell::RefCell::new(Vec::new()), std::cell::Cell::new(0));
        let c = Context { speed: Speed::Instant, point: &|p| { log.borrow_mut().push(format!("to {},{}", p.x, p.y)); 250 }, on_act: &|act, _| log.borrow_mut().push(act.name().into()),
            on_drag: &|_| log.borrow_mut().push("drag".into()), sleep: &|ms| slept.set(slept.get() + ms), ..ctx(&i, &[]) };
        run(&mut d, &[json!({ "type": "click", "x": 300, "y": 300 })], &c);
        assert_eq!((log.borrow().join(" "), slept.get()), ("to 300,300 click".into(), 250 + 120));
        log.borrow_mut().clear();
        run(&mut d, &[json!({ "type": "drag", "path": [{ "x": 300, "y": 300 }, { "x": 320, "y": 330 }] })], &c);
        assert_eq!(log.borrow().join(" "), "to 300,300 drag drag");
        log.borrow_mut().clear();
        run(&mut d, &[json!({ "type": "click", "x": 300, "y": 300, "button": "right" }), json!({ "type": "double_click", "x": 300, "y": 300 }), json!({ "type": "scroll", "x": 300, "y": 300, "dy": 200 }),
            json!({ "type": "type", "text": "C:\\work\\list.csv" }), json!({ "type": "type", "text": "hello" }), json!({ "type": "keypress", "keys": ["CTRL", "S"] })], &c);
        assert_eq!(log.borrow().join(" "), "to 300,300 right-click to 300,300 double-click to 300,300 scroll file type keys", "each kind says what it is, a double click once");
        log.borrow_mut().clear();
        d.show_basics(None, false);
        d.basics.as_mut().unwrap().real = Some(crate::core::paint11::Real::new());
        d.start("mspaint.exe", None).unwrap();
        let w = d.windows[0].rect;
        for (name, said) in [("Eraser", ""), ("Pencil", "aim to ")] {
            run(&mut d, &[json!({ "type": "click", "x": w.x + 37, "y": w.y + 77, "space": "screen", "verify": { "name": name } })], &c);
            assert!(log.borrow().join(" ").starts_with(said) && (said.is_empty() == log.borrow().is_empty()), "a frame around the button before the pointer goes there, none when another is there: {}", log.borrow().join(" "));
        }
    }

    #[test]
    fn a_line_takes_its_time_only_where_it_turns() {
        let p = |v: &[(i32, i32)]| v.iter().map(|(x, y)| Point { x: *x, y: *y }).collect::<Vec<_>>();
        let square = p(&[(0, 0), (4, 0), (8, 0), (12, 0), (12, 4), (12, 8), (12, 12)]);
        assert_eq!((1..7).filter(|i| turns_at(&square, *i)).collect::<Vec<_>>(), [2, 3, 4, 6]);
        let trembles = p(&(0..40).map(|i| (i * 3, i % 3)).collect::<Vec<_>>());
        assert_eq!((3..37).filter(|i| turns_at(&trembles, *i)).count(), 0);
        let round: Vec<Point> = (0..120).map(|i| { let a = i as f64 / 119.0 * std::f64::consts::TAU; Point { x: (a.cos() * 200.0) as i32, y: (a.sin() * 200.0) as i32 } }).collect();
        assert_eq!((1..119).filter(|i| turns_at(&round, *i)).count(), 0);
    }
}
