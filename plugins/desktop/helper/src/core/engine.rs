//! Runs one batch of actions on a `Desktop`: frame pixels → screen pixels, checks before every action (blocked and
//! admin windows, the task's app limit, password fields, PKM's own controls) and again right before each button press,
//! wheel turn, drop, key and character (another window may have come up meanwhile), visible cursor paths at the chosen
//! speed, and an immediate stop when the user takes over. Keys and buttons it pressed are released whenever it stops early.

use super::guard::{Interrupt, Stop};
use super::keys::{self, Key};
use super::motion::{self, Speed};
use super::{policy, Button, Desktop, Point, Rect, WindowInfo};
use serde_json::{json, Value};

/// Frame pixels → screen pixels: `screen = origin + frame / scale`.
#[derive(Debug, Clone, Copy)]
pub struct Mapping {
    pub scale: f64,
    pub origin: Point,
}

impl Mapping {
    pub fn to_screen(&self, x: f64, y: f64) -> Point {
        let s = if self.scale > 0.0 { self.scale } else { 1.0 };
        Point { x: self.origin.x + (x / s).round() as i32, y: self.origin.y + (y / s).round() as i32 }
    }
    pub fn to_frame(&self, p: Point) -> Point {
        Point { x: ((p.x - self.origin.x) as f64 * self.scale).round() as i32, y: ((p.y - self.origin.y) as f64 * self.scale).round() as i32 }
    }
}

pub struct Context<'a> {
    pub speed: Speed,
    pub blocked: &'a [String],
    pub allowed: &'a [String],
    /// The task's app limit: executables it may use (empty: any that is not blocked).
    pub only: &'a [String],
    pub interrupt: &'a Interrupt,
    pub map: Mapping,
    /// The overlay: where the agent's cursor is, and the target it is about to click (None hides it).
    pub on_move: &'a dyn Fn(Point),
    pub on_target: &'a dyn Fn(Option<Rect>),
    /// PKM's panel gets out of the way of these points; the ms to wait before asking again (0: go on).
    pub make_way: &'a dyn Fn(&[Point]) -> u64,
    pub sleep: &'a dyn Fn(u64),
}

#[derive(Debug)]
pub struct Outcome {
    /// `completed`, `failed`, `interrupted` (the user took over), `paused` (pause or stop), `handoff`, `denied` (outside
    /// the task's app limit).
    pub status: &'static str,
    pub results: Vec<Value>,
    pub reason: Option<String>,
    /// `(kind, reason)`: `password`, `elevated`, `blocked-app`, `secure-desktop`, `agent`.
    /// With the window it is about, when there is one.
    pub handoff: Option<(String, String, Option<WindowInfo>)>,
}

enum Halt {
    Interrupted(Stop),
    Handoff(String, String, Option<WindowInfo>),
    /// Outside the task's app limit: refused, the model may try something else.
    Outside(String),
    Failed(String),
}

struct Run<'a, 'd> {
    desktop: &'d mut dyn Desktop,
    ctx: &'a Context<'a>,
    held_keys: Vec<Key>,
    held_buttons: Vec<Button>,
}

impl Run<'_, '_> {
    fn check(&self) -> Result<(), Halt> {
        match self.ctx.interrupt.get() {
            Stop::None => Ok(()),
            why => Err(Halt::Interrupted(why)),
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
            return Err(Halt::Handoff(if w.elevated { "elevated" } else { "blocked-app" }.into(), reason, Some(w.clone())));
        }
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

    /// The screen point of a pointer action, checked: the window there may be used, and the element named by `verify`
    /// is still there.
    fn target(&self, a: &Value) -> Result<Point, Halt> {
        let (x, y) = (a["x"].as_f64(), a["y"].as_f64());
        let (Some(x), Some(y)) = (x, y) else { return Err(Halt::Failed("x and y are required".into())) };
        let p = self.ctx.map.to_screen(x, y);
        let screen = self.desktop.screen();
        if !screen.contains(p) {
            return Err(Halt::Failed("the point is outside the screen".into()));
        }
        self.window_ok(&self.desktop.window_at(p))?;
        if let Some(expected) = a.get("verify") {
            let name = expected["name"].as_str().unwrap_or("").to_lowercase();
            let found = self.desktop.element_at(p);
            let same = found.as_ref().is_some_and(|e| name.is_empty() || e.name.to_lowercase().contains(&name) || name.contains(&e.name.to_lowercase()) && !e.name.is_empty());
            if !same {
                return Err(Halt::Failed(format!("stale-target: {} is no longer there", expected["name"].as_str().unwrap_or("the element"))));
            }
        }
        Ok(p)
    }

    fn move_to(&mut self, to: Point) -> Result<(), Halt> {
        let from = self.desktop.cursor();
        for (p, delay) in motion::path(from, to, self.ctx.speed) {
            self.wait(delay)?;
            self.desktop.move_to(p);
            (self.ctx.on_move)(p);
        }
        Ok(())
    }

    fn click(&mut self, p: Point, b: Button, count: u32) -> Result<(), Halt> {
        self.move_to(p)?;
        let highlight = self.desktop.element_at(p).map(|e| e.rect).filter(|r| r.width > 0 && r.width < 2000);
        (self.ctx.on_target)(highlight);
        self.wait(self.ctx.speed.click_dwell())?;
        (self.ctx.on_target)(None);
        for i in 0..count {
            if i > 0 {
                (self.ctx.sleep)(40);
            }
            self.check()?;
            self.pointer_ok(p)?;
            self.desktop.button(b, true);
            self.held_buttons.push(b);
            self.desktop.button(b, false);
            self.held_buttons.retain(|x| *x != b);
        }
        Ok(())
    }

    /// Drag with the button down. A limited task never passes over another app: hovering there already acts (it can open
    /// or accept things).
    fn drag_along(&mut self, path: &[Point]) -> Result<(), Halt> {
        for to in path {
            if !self.limited() {
                self.move_to(*to)?;
                continue;
            }
            for (p, delay) in motion::path(self.desktop.cursor(), *to, self.ctx.speed) {
                self.wait(delay)?;
                self.window_ok(&self.desktop.window_at(p))?;
                self.desktop.move_to(p);
                (self.ctx.on_move)(p);
            }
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
        if typing && self.desktop.focused().is_some_and(|e| e.password) {
            return Err(Halt::Handoff("password".into(), "this is a password field: please type it yourself".into(), Some(window)));
        }
        Ok(window)
    }

    /// Before a pointer action: PKM's own panel must not be where it goes.
    fn clear_the_way(&self, a: &Value) -> Result<(), Halt> {
        let path = a["path"].as_array().map(Vec::as_slice).unwrap_or(std::slice::from_ref(a));
        let targets: Vec<Point> = path.iter().filter_map(|p| Some(self.ctx.map.to_screen(p["x"].as_f64()?, p["y"].as_f64()?))).collect();
        if targets.is_empty() {
            return Ok(());
        }
        for _ in 0..3 {
            match (self.ctx.make_way)(&targets) {
                0 => break,
                ms => self.wait(ms.min(1000))?,
            }
        }
        Ok(())
    }

    fn one(&mut self, a: &Value) -> Result<(), Halt> {
        self.check()?;
        let kind = a["type"].as_str().unwrap_or("");
        if matches!(kind, "click" | "double_click" | "triple_click" | "move" | "scroll" | "drag") {
            self.clear_the_way(a)?;
        }
        match kind {
            "click" | "double_click" | "triple_click" => {
                let b = Button::parse(a["button"].as_str()).ok_or_else(|| Halt::Failed("unknown button".into()))?;
                let p = self.target(a)?;
                self.click(p, b, match kind { "double_click" => 2, "triple_click" => 3, _ => 1 })
            }
            "move" => {
                let p = self.target(a)?;
                self.move_to(p)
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
                self.desktop.button(Button::Left, true);
                self.held_buttons.push(Button::Left);
                if let Err(halt) = self.drag_along(&screen[1..]) {
                    if !matches!(halt, Halt::Interrupted(_)) {
                        self.cancel_drag(screen[0]);
                    }
                    return Err(halt);
                }
                self.desktop.button(Button::Left, false);
                self.held_buttons.clear();
                Ok(())
            }
            "type" => {
                let mut seen = self.keyboard_ok(true)?;
                let text = a["text"].as_str().unwrap_or("");
                let delay = self.ctx.speed.char_delay();
                if delay == 0 && !self.limited() {
                    self.desktop.text(text);
                    return self.check();
                }
                let mut buf = [0u8; 4];
                for c in text.chars() {
                    self.check()?;
                    self.focus_ok(&mut seen, true)?;
                    self.desktop.text(c.encode_utf8(&mut buf));
                    self.wait(delay)?;
                }
                Ok(())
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
                let mut seen = self.keyboard_ok(typing)?;
                for k in &chord {
                    self.focus_ok(&mut seen, typing)?;
                    self.desktop.key(*k, true).map_err(Halt::Failed)?;
                    self.held_keys.push(*k);
                }
                for k in chord.iter().rev() {
                    self.desktop.key(*k, false).map_err(Halt::Failed)?;
                    self.held_keys.retain(|x| x != k);
                }
                self.wait(30)
            }
            "key_down" | "key_up" => {
                let name = a["key"].as_str().unwrap_or("");
                let k = keys::parse(name).ok_or_else(|| Halt::Failed(format!("unknown key {name}")))?;
                if kind == "key_down" {
                    self.chord_ok(&self.held_keys.iter().copied().chain([k]).collect::<Vec<_>>())?;
                    self.keyboard_ok(false)?;
                    self.desktop.key(k, true).map_err(Halt::Failed)?;
                    self.held_keys.push(k);
                } else {
                    if self.limited() && !self.held_keys.contains(&k) {
                        self.keyboard_ok(false)?;
                    }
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
                let Some((window, info)) = inside.or(found.first()) else {
                    return Err(Halt::Failed(format!("no open window of {app}")));
                };
                if let Err(halt) = self.window_ok(info) {
                    return Err(if matches!(halt, Halt::Outside(_)) { halt } else { Halt::Failed(format!("{} is blocked", info.title)) });
                }
                self.desktop.raise(*window).map_err(Halt::Failed)?;
                self.wait(150)
            }
            "annotate" | "annotate_clear" => Ok(()),
            "handoff" => Err(Halt::Handoff("agent".into(), a["reason"].as_str().unwrap_or("the agent needs you").into(), None)),
            other => Err(Halt::Failed(format!("unknown action {other}"))),
        }
    }

    /// Release whatever this batch still holds (a takeover in the middle of a chord or a drag).
    fn release(&mut self) {
        for b in std::mem::take(&mut self.held_buttons) {
            self.desktop.button(b, false);
        }
        for k in std::mem::take(&mut self.held_keys).into_iter().rev() {
            let _ = self.desktop.key(k, false);
        }
    }
}

pub fn run(desktop: &mut dyn Desktop, actions: &[Value], ctx: &Context) -> Outcome {
    let mut run = Run { desktop, ctx, held_keys: Vec::new(), held_buttons: Vec::new() };
    let mut results = Vec::new();
    for (index, a) in actions.iter().enumerate() {
        let kind = a["type"].as_str().unwrap_or("?").to_string();
        match run.one(a) {
            Ok(()) => results.push(json!({ "index": index, "type": kind, "status": "done" })),
            Err(halt) => {
                // key_down without key_up is intended across actions, but never across an early stop.
                run.release();
                (ctx.on_target)(None);
                let (status, reason, handoff, error) = match halt {
                    Halt::Interrupted(Stop::Takeover) => ("interrupted", Some("takeover".to_string()), None, "you took over".to_string()),
                    Halt::Interrupted(Stop::Stop) => ("paused", Some("stopped".to_string()), None, "stopped".to_string()),
                    Halt::Interrupted(_) => ("paused", Some("paused".to_string()), None, "paused".to_string()),
                    Halt::Handoff(kind, reason, window) => ("handoff", Some(reason.clone()), Some((kind, reason.clone(), window)), reason),
                    Halt::Outside(reason) => ("denied", Some(reason.clone()), None, reason),
                    Halt::Failed(e) => ("failed", Some(e.clone()), None, e),
                };
                results.push(json!({ "index": index, "type": kind, "status": "failed", "error": error }));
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

#[cfg(test)]
mod tests {
    use super::super::sim::SimDesktop;
    use super::*;
    use std::sync::Arc;

    fn ctx<'a>(interrupt: &'a Interrupt, blocked: &'a [String]) -> Context<'a> {
        Context { speed: Speed::Fast, blocked, allowed: &[], only: &[], interrupt, map: Mapping { scale: 1.0, origin: Point::default() },
            on_move: &|_| {}, on_target: &|_| {}, make_way: &|_| 0, sleep: &|_| {} }
    }

    #[test]
    fn the_panel_makes_way_before_anything_is_checked_or_moved() {
        let mut d = SimDesktop::scene();
        let (i, before) = (Interrupt::default(), d.cursor());
        let asked = std::cell::RefCell::new(Vec::new());
        let (moved, slept) = (std::cell::Cell::new(false), std::cell::Cell::new(0));
        let c = Context { make_way: &|t| { assert!(!moved.get()); asked.borrow_mut().push(t.to_vec()); if asked.borrow().len() == 1 { 250 } else { 0 } },
            on_move: &|_| moved.set(true), sleep: &|ms| if !moved.get() { slept.set(slept.get() + ms) }, ..ctx(&i, &[]) };
        let to = Point { x: before.x + 40, y: before.y };
        run(&mut d, &[json!({ "type": "move", "x": to.x, "y": to.y })], &c);
        assert_eq!(*asked.borrow(), [vec![to], vec![to]], "asked again after the time it gave");
        assert!(slept.get() >= 250 && moved.get());
        asked.borrow_mut().clear();
        moved.set(false);
        run(&mut d, &[json!({ "type": "drag", "path": [{ "x": 300, "y": 300 }, { "x": 320, "y": 330 }] }), json!({ "type": "wait", "ms": 1 })], &c);
        assert_eq!(asked.borrow()[0], [Point { x: 300, y: 300 }, Point { x: 320, y: 330 }], "a drag needs its whole path");
    }

    #[test]
    fn clicks_types_and_presses_keys() {
        let mut d = SimDesktop::scene();
        let i = Interrupt::default();
        let body = d.element_center("Message body");
        let out = run(&mut d, &[json!({ "type": "focus_app", "app": "outlook" }), json!({ "type": "click", "x": body.x, "y": body.y }),
            json!({ "type": "type", "text": "Hi Anna" }), json!({ "type": "keypress", "keys": ["CTRL", "S"] })], &ctx(&i, &[]));
        assert_eq!(out.status, "completed", "{out:?}");
        assert_eq!(d.value_of("Message body").as_deref(), Some("Hi Anna"));
        assert!(d.log.iter().any(|l| l == "keys CTRL+S"), "{:?}", d.log);
    }

    #[test]
    fn hands_password_fields_admin_and_blocked_windows_to_the_user() {
        let i = Interrupt::default();
        let mut d = SimDesktop::scene();
        d.show_password_dialog();
        let field = d.element_center("Password");
        let out = run(&mut d, &[json!({ "type": "click", "x": field.x, "y": field.y }), json!({ "type": "type", "text": "secret" })], &ctx(&i, &[]));
        assert_eq!((out.status, out.handoff.as_ref().map(|h| h.0.as_str())), ("handoff", Some("password")));
        assert!(d.value_of("Password").unwrap_or_default().is_empty(), "nothing typed");

        let mut d = SimDesktop::scene();
        d.show_uac();
        let yes = d.element_center("Yes");
        let out = run(&mut d, &[json!({ "type": "click", "x": yes.x, "y": yes.y })], &ctx(&i, &[]));
        assert_eq!(out.status, "handoff");
        assert!(!d.log.iter().any(|l| l.starts_with("click Yes")));

        let mut d = SimDesktop::scene();
        let notepad = d.element_center("Text editor");
        let blocked = vec!["notepad.exe".to_string()];
        let out = run(&mut d, &[json!({ "type": "click", "x": notepad.x, "y": notepad.y })], &ctx(&i, &blocked));
        assert_eq!(out.handoff.unwrap().0, "blocked-app");
    }

    #[test]
    fn a_takeover_stops_the_batch_and_releases_keys() {
        let mut d = SimDesktop::scene();
        let i = Arc::new(Interrupt::default());
        let flag = i.clone();
        let sleeps = std::cell::Cell::new(0);
        let sleep = |_| { sleeps.set(sleeps.get() + 1); if sleeps.get() == 3 { flag.raise(Stop::Takeover); } };
        let c = Context { speed: Speed::Slow, blocked: &[], allowed: &[], only: &[], interrupt: &i, map: Mapping { scale: 1.0, origin: Point::default() },
            on_move: &|_| {}, make_way: &|_| 0, on_target: &|_| {}, sleep: &sleep };
        let out = run(&mut d, &[json!({ "type": "key_down", "key": "SHIFT" }), json!({ "type": "click", "x": 900, "y": 600 }),
            json!({ "type": "type", "text": "never" })], &c);
        assert_eq!(out.status, "interrupted");
        assert_eq!(out.results[2]["status"], "skipped");
        assert!(d.held().is_empty(), "SHIFT was released: {:?}", d.held());
    }

    #[test]
    fn refuses_the_users_chords_and_stale_targets() {
        let mut d = SimDesktop::scene();
        let i = Interrupt::default();
        let out = run(&mut d, &[json!({ "type": "keypress", "keys": ["CTRL", "ALT", "SPACE"] })], &ctx(&i, &[]));
        assert_eq!(out.status, "failed");
        let send = d.element_center("Send");
        let out = run(&mut d, &[json!({ "type": "click", "x": send.x, "y": send.y, "verify": { "name": "Delete" } })], &ctx(&i, &[]));
        assert!(out.reason.unwrap().starts_with("stale-target"));
    }

    #[test]
    fn maps_frame_pixels_to_the_screen() {
        let m = Mapping { scale: 0.5, origin: Point { x: 100, y: 0 } };
        assert_eq!(m.to_screen(10.0, 20.0), Point { x: 120, y: 40 });
        assert_eq!(m.to_frame(Point { x: 120, y: 40 }), Point { x: 10, y: 20 });
    }
}
