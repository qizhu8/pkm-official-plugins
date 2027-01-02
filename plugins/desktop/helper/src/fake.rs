//! The scripted fake desktop behind the helper (`--backend sim`), for the tests of the plugin. It is not in the program that is shipped (feature `fake`).

use super::*;
use crate::core::hands::SimTarget;
use crate::core::open::Shell;
use crate::core::overlay::{Cmd, Scene, View, Win};
use crate::core::sim::SimDesktop;
use crate::core::ways::Sent;

pub fn desktop(ways: Arc<Ways>) -> Box<dyn Desktop> {
    let mut desktop: Box<dyn Desktop> = Box::new(SimBox(SimDesktop::scene(), ways));
    // Started by a real PKM nobody can set the scene: it lies beside the program.
    if let Some(p) = std::env::current_exe().ok().and_then(|e| std::fs::read(e.with_file_name("scene.json")).ok()).and_then(|b| serde_json::from_slice(&b).ok()) {
        let _ = sim_scene(desktop.as_mut(), &p);
    }
    desktop
}

pub fn teams() -> crate::core::teams_sim::Sim {
    crate::core::teams_sim::Sim::new()
}

/// What only tests ask: the user's hand, another scene, what the fake desktop saw.
pub fn asked(shared: &Arc<Shared>, op: &str, p: &Value) -> Result<Value, String> {
    match op {
        "sim.physical" => {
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
                other => return Err(format!("unknown physical input {other}")),
            }
            Ok(json!({ "ok": true }))
        }
        // The user's own hand: it does something on the fake desktop, and the helper hears of it as from Windows.
        // He writes at the foot of the list: begins, ends, or says it, with a picture when he has one.
        "sim.says" => {
            let picture = p["size"].as_array().map(|s| paint::keep(shared, crate::core::art::Pic::new(s[0].as_u64().unwrap_or(64) as usize, s[1].as_u64().unwrap_or(48) as usize, vec![[10, 120, 200]; (s[0].as_u64().unwrap_or(64) * s[1].as_u64().unwrap_or(48)) as usize])));
            shared.writes(p["is"].as_str().unwrap_or("said"), p["text"].as_str().unwrap_or(""), picture);
            Ok(Value::Null)
        }
        "sim.hand" => hand(shared, p),
        "sim.littles" => Ok(lock(&shared.desktop).as_sim().map(|s| s.littles_state()).unwrap_or_default()),
        "sim.stage" => Ok(json!(lock(&crate::show::SHOWN).clone())),
        "sim.scene" => {
            let mut desktop = lock(&shared.desktop);
            sim_scene(desktop.as_mut(), p)
        }
        "sim.state" => {
            let mut desktop = lock(&shared.desktop);
            let (log, looks, captured, asked) = desktop.as_sim().map(|s| (s.log.clone(), s.looks.get(), s.captured.clone(), s.asked.borrow().clone())).unwrap_or_default();
            let windows: Vec<Value> = desktop.windows().into_iter().map(|(_, w, r)| json!({ "app": w.app, "at": [r.x, r.y, r.width, r.height] })).collect();
            Ok(json!({ "entered": desktop.as_sim().and_then(|s| s.deep.as_ref()).map(|d| d.entered.clone()), "cad": desktop.as_sim().and_then(|s| s.cad.as_ref()).map(|c| c.made.clone()), "solid": desktop.as_sim().and_then(|s| s.solid.as_ref()).map(|d| json!({ "angle": d.angle, "zoom": d.zoom, "at": [d.at.0, d.at.1], "wire": d.wire, "cut": d.cut })), "settings": desktop.as_sim().and_then(|s| s.basics.as_ref()).and_then(|b| b.note.as_ref()).map(|n| json!({ "zoom": n.zoom, "wrap": n.wrap })), "tabs": desktop.as_sim().and_then(|s| s.notes()), "runs": desktop.as_sim().and_then(|s| s.written()), "page": desktop.as_sim().and_then(|s| s.page()), "papers": desktop.as_sim().and_then(|s| s.basics.as_ref()).map(|b| b.papers.len() + 1), "overlay": shared.overlay.snapshot(), "windows": windows, "log": log, "looks": looks, "asked": asked, "captured": captured, "viewer": desktop.as_sim().and_then(|s| s.viewer.as_ref()).map(|v| json!({ "pressed": v.pressed, "shift": [v.shift.0, v.shift.1], "zoom": v.zoom })), "busy": shared.busy.load(Ordering::SeqCst) }))
        }
        // How the list looks: every stroke of it, in units.
        // The colours at parts of Paint's paper: `at` as [[x, y], …] from 0 to 1.
        "sim.paper" => Ok(json!(lock(&shared.desktop).as_sim().and_then(|s| s.basics.as_ref()).map(|b| p["at"].as_array().into_iter().flatten().map(|q| b.at(q[0].as_f64().unwrap_or(0.0), q[1].as_f64().unwrap_or(0.0), p["near"].as_i64().unwrap_or(4) as i32)).collect::<Vec<_>>()))),
        // What is on the paper of the drawing program nobody knows, as so many fields.
        "sim.atelier" if p["size"] == true => Ok(json!({ "board": lock(&shared.desktop).as_sim().and_then(|s| s.easel.as_ref()).map(|e| [e.board.width, e.board.height]), "at": lock(&shared.desktop).as_sim().and_then(|s| s.easel.as_ref()).map(|e| [e.board.x, e.board.y]), "dragged": lock(&shared.desktop).as_sim().and_then(|s| s.easel.as_ref()).map(|e| e.dragged) })),
        "sim.atelier" => Ok(json!(lock(&shared.desktop).as_sim().map(|s| s.atelier(p["across"].as_u64().unwrap_or(16) as usize, p["down"].as_u64().unwrap_or(12) as usize)))),
        // What the window in front shows now, as one number.
        "sim.shown" => { let mut d = lock(&shared.desktop); let r = d.front().ok_or("no window")?.rect; let b = d.capture(r)?; Ok(json!(frame::tile_hashes(&b).iter().fold(7u64, |h, t| (h ^ t).wrapping_mul(0x9e3779b97f4a7c15)).to_string())) }
        "sim.ink" => Ok(shared.overlay.inks()),
        "sim.fault" => match p["kind"].as_str().unwrap_or("") {
            "exit" => {
                report::stderr(p["stderr"].as_str().unwrap_or(""));
                std::process::exit(p["code"].as_i64().unwrap_or(1) as i32);
            }
            _ => panic!("a test asked for this"),
        },
        other => Err(format!("unknown op {other}")),
    }
}

/// `{do: click|double|right|drag|type|key|move|wait|sound, name | x, y, …}`. `quick`: without the moment a hand rests before it clicks.
fn hand(shared: &Arc<Shared>, p: &Value) -> Result<Value, String> {
    use crate::core::show::Got;
    use crate::core::{keys, Button};
    let rest = |ms: u64| std::thread::sleep(std::time::Duration::from_millis(if p["quick"] == true { ms / 10 } else { ms }));
    let n = |k: &str| p[k].as_i64().map(|n| n as i32);
    let told = |g: Got| crate::show::input(shared, g);
    let find = |name: &str| -> Result<Point, String> {
        let app = p["app"].as_str();
        let mut d = lock(&shared.desktop);
        let sim = d.as_sim().ok_or("not the fake desktop")?;
        let at = sim.windows.iter().filter(|w| app.is_none_or(|a| w.app == a)).find_map(|w| w.elements.iter().find(|e| e.name == name)).map(|e| e.rect.center());
        at.ok_or_else(|| format!("no {name} there"))
    };
    let go = |q: Point| { lock(&shared.desktop).move_to(q); told(Got::Moved(q)); };
    let press = |b: Button, down: bool, q: Point| {
        // As on Windows: the program has it when the helper hears of it.
        lock(&shared.desktop).button(b, down);
        told(if down { Got::Down(b, q) } else { Got::Up(b, q) });
    };
    let what = p["do"].as_str().unwrap_or("");
    let at = match (p["name"].as_str(), n("x"), n("y")) { (Some(name), ..) => Some(find(name)?), (None, Some(x), Some(y)) => Some(Point { x, y }), _ => None };
    match what {
        "click" | "double" | "right" | "move" | "drag" => {
            let q = at.ok_or("where?")?;
            go(q);
            rest(120);
            if what == "move" { return Ok(json!({ "at": q })); }
            let b = if what == "right" { Button::Right } else { Button::Left };
            press(b, true, q);
            rest(40);
            let mut to = q;
            if what == "drag" {
                to = match p["to"].as_str() { Some(name) => find(name)?, None => Point { x: q.x + n("dx").unwrap_or(0), y: q.y + n("dy").unwrap_or(0) } };
                for i in 1..=5 { go(Point { x: q.x + (to.x - q.x) * i / 5, y: q.y + (to.y - q.y) * i / 5 }); rest(20); }
            }
            press(b, false, to);
            if what == "double" { rest(60); press(b, true, q); rest(40); press(b, false, q); }
            Ok(json!({ "at": q }))
        }
        "type" => {
            for c in p["text"].as_str().unwrap_or("").chars() {
                lock(&shared.desktop).text(&c.to_string());
                told(Got::Key { vk: if c.is_ascii_alphanumeric() { c.to_ascii_uppercase() as u16 } else if c == ' ' { 0x20 } else { 0xE5 }, ctrl: false, alt: false, shift: c.is_ascii_uppercase(), win: false });
                rest(30);
            }
            Ok(json!({}))
        }
        "key" => {
            let names = strings(&p["keys"]);
            rest(120);
            let all: Vec<keys::Key> = names.iter().map(|k| keys::parse(k).ok_or_else(|| format!("no key {k}"))).collect::<Result<_, _>>()?;
            let mut d = lock(&shared.desktop);
            for k in &all { let _ = d.key(*k, true); }
            for k in all.iter().rev() { let _ = d.key(*k, false); }
            drop(d);
            let has = |vk: u16| all.contains(&keys::Key::Vk(vk));
            let vk = match all.last() { Some(keys::Key::Vk(v)) => *v, Some(keys::Key::Char(c)) => c.to_ascii_uppercase() as u16, None => return Err("which key?".into()) };
            told(Got::Key { vk, ctrl: has(keys::VK_CONTROL), alt: has(keys::VK_MENU), shift: has(keys::VK_SHIFT), win: has(keys::VK_LWIN) });
            Ok(json!({}))
        }
        // He says something: a tenth of a second of sound, when the microphone is on.
        "sound" => {
            let on = lock(&shared.show.mic).is_some();
            if on { shared.emit(json!({ "event": "show.sound", "data": p["data"] })); }
            Ok(json!({ "heard": on }))
        }
        "button" => { crate::show::button(shared, p["which"].as_str().unwrap_or("")); Ok(json!({})) }
        "close" => { if let Some(s) = lock(&shared.desktop).as_sim() { let app = p["app"].as_str().unwrap_or(""); s.windows.retain(|w| w.app != app) } Ok(json!({})) }
        "wait" => { std::thread::sleep(std::time::Duration::from_millis(p["ms"].as_u64().unwrap_or(0))); Ok(json!({})) }
        other => Err(format!("a hand cannot {other}")),
    }
}

/// `pretend`: a program that stands for a test window that does not work.
pub fn test_on(test: &mut Tries, pretend: &Value) -> Value {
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

/// The fake desktop with test scenes.
struct SimBox(SimDesktop, Arc<Ways>);

/// A program that shows late what was done: `ms` after the last input, then a fade, then (`late`) one more small change. And a caret that blinks.
#[derive(Default)]
struct Lag { ms: u64, fade: u64, late: u64, caret: Option<Point>, old: Option<(frame::Bgra, u64)>, n: u8 }
static LAG: Mutex<Lag> = Mutex::new(Lag { ms: 0, fade: 0, late: 0, caret: None, old: None, n: 0 });
impl SimBox {
    /// What fields say is on the screen as well, as a row of squares that is another one for every other text.
    fn raw(&mut self, area: Rect) -> Result<frame::Bgra, String> {
        let mut is = self.0.capture(area)?;
        let all = self.0.front().map(|f| self.0.tree_in(&[f.id], 400, 12)).unwrap_or_default();
        for e in all.iter().map(|n| &n.element).filter(|e| e.value.is_some() || e.name.starts_with("Display is")) {
            let mut n = e.value.as_deref().unwrap_or(&e.name).bytes().fold(7u64, |h, b| (h ^ b as u64).wrapping_mul(0x9e3779b97f4a7c15));
            for k in 0..12 { n = n.rotate_left(7);
                for (x, y) in (0..8).flat_map(|y| (0..8).map(move |x| (e.rect.x + 6 + k * 10 + x, e.rect.y + 6 + y))) { if area.contains(Point { x, y }) { let i = ((y - area.y) as usize * is.width + (x - area.x) as usize) * 4; is.data[i..i + 3].fill(n as u8 & 0xc0); } }
            }
        }
        Ok(is)
    }
    fn stir(&mut self) {
        let mut l = lock(&LAG);
        if l.ms + l.fade + l.late == 0 { return; }
        let now = now_ms();
        if l.old.as_ref().is_none_or(|o| now > o.1 + l.ms + l.fade + l.late) {
            let all = self.0.monitors()[0].bounds;
            drop(l);
            let Ok(shot) = self.raw(all) else { return };
            l = lock(&LAG);
            l.n = l.n.wrapping_add(1);
            l.old = Some((shot, now));
        }
        if let Some(o) = l.old.as_mut() { o.1 = now; }
    }
    fn shows(&mut self, area: Rect) -> Result<frame::Bgra, String> {
        if { let l = lock(&LAG); l.ms + l.fade + l.late == 0 } { return self.0.capture(area); }
        let mut is = self.raw(area)?;
        let l = lock(&LAG);
        let now = now_ms();
        let mut put = |x: i32, y: i32, w: i32, h: i32, c: u8| for (x, y) in (y..y + h).flat_map(|y| (x..x + w).map(move |x| (x, y))) {
            if area.contains(Point { x, y }) { let i = ((y - area.y) as usize * is.width + (x - area.x) as usize) * 4; is.data[i..i + 3].fill(c); }
        };
        if let Some(c) = l.caret.filter(|_| now / 530 % 2 == 0) { put(c.x, c.y, 1, 18, 0); }
        // A small sign at the edge that comes after all the rest.
        if let (Some(o), true, Some(f)) = (&l.old, l.late > 0, self.0.front()) {
            let n = if now >= o.1 + l.ms + l.late { l.n } else { l.n.wrapping_sub(1) };
            put(f.rect.x + 4, f.rect.y + f.rect.height - 14, 40, 10, n.wrapping_mul(70));
        }
        let Some((old, at)) = &l.old else { return Ok(is) };
        if now >= at + l.ms + l.fade { return Ok(is); }
        let all = self.0.monitors()[0].bounds;
        let Some(was) = old.crop(Rect { x: area.x - all.x, y: area.y - all.y, ..area }).filter(|w| w.data.len() == is.data.len()) else { return Ok(is) };
        let part = now.saturating_sub(at + l.ms) as f64 / l.fade.max(1) as f64;
        if now < at + l.ms { return Ok(was); }
        for (a, b) in is.data.iter_mut().zip(&was.data) { *a = (*b as f64 + (*a as f64 - *b as f64) * part) as u8; }
        Ok(is)
    }
}

impl Desktop for SimBox {
    fn version(&self, app: &str) -> String { self.0.version(app) }
    fn real_browsers(&self) -> Vec<u32> {
        self.0.real_browsers()
    }
    fn monitors(&self) -> Vec<Monitor> { self.0.monitors() }
    fn capture(&mut self, area: Rect) -> Result<frame::Bgra, String> { self.shows(area) }
    fn capture_until(&mut self, area: Rect, pause: u64, enough: &mut dyn FnMut(&frame::Bgra) -> bool) -> Result<frame::Bgra, String> { self.0.capture_until(area, pause, enough) }
    fn front(&self) -> Option<crate::core::Front> { self.0.front() }
    fn windows(&self) -> Vec<(isize, WindowInfo, Rect)> { self.0.windows() }
    fn info_of(&self, window: isize) -> Option<WindowInfo> { self.0.info_of(window) }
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
    fn above(&self, p: Point) -> Vec<crate::core::Element> { self.0.above(p) }
    fn at_work(&self) -> bool { self.0.at_work() }
    fn clips(&self) -> u64 { self.0.clips() }
    fn fingers(&mut self, all: &[crate::core::fingers::Finger], each: u64, stop: &dyn Fn() -> bool) -> Result<crate::core::fingers::Sent, String> { self.0.fingers(all, each, stop) }
    fn press_element(&mut self, at: Point, role: &str, name: &str, id: &str) -> Result<(), String> { self.stir(); self.0.press_element(at, role, name, id) }
    fn focused(&self) -> Option<crate::core::Element> { self.0.focused() }
    fn field_text(&self) -> Option<String> { self.0.field_text() }
    fn reads(&self) -> &crate::core::reads::Reads { self.0.reads() }
    fn stops_reading(&self) { self.0.stops_reading() }
    fn may_ask_front(&self) -> bool { self.0.may_ask_front() }
    fn texts(&self) -> Option<Vec<crate::core::Text>> { self.0.texts() }
    fn text_runs(&self) -> Option<Vec<crate::core::Run>> { self.0.text_runs() }
    fn ui_tree(&self, m: usize, d: usize) -> Option<Vec<crate::core::Node>> { self.0.ui_tree(m, d) }
    fn root_at(&self, p: Point) -> isize { self.0.root_at(p) }
    fn tree_in(&self, w: &[isize], m: usize, d: usize) -> Vec<crate::core::Node> { self.0.tree_in(w, m, d) }
    fn programs(&self) -> Vec<crate::core::programs::Program> { self.0.programs() }
    fn program_icon(&self, id: &str) -> Option<crate::core::frame::Bgra> { self.0.program_icon(id) }
    fn picture_file(&self) -> Box<dyn FnOnce() -> Option<String> + Send> { self.0.picture_file() }
    fn clipboard_picture(&self) -> Option<Vec<u8>> { self.0.clipboard_picture() }
    fn program_file(&self) -> Option<crate::core::programs::Program> { self.0.program_file() }
    fn folder(&self, path: &str) -> Option<Vec<crate::core::portable::Exe>> { self.0.folder(path) }
    fn about(&self, pid: u32) -> Option<Value> { self.0.about(pid) }
    fn kin(&self, file: &str, pid: u32) -> bool { self.0.kin(file, pid) }
    fn about_file(&self, path: &str) -> Option<Value> { self.0.about_file(path) }
    fn pressed(&self) -> Vec<String> { self.0.pressed() }
    fn move_to(&mut self, p: Point) {
        if self.1.sends(Sent::Move, 1) { self.0.move_to(p) }
    }
    fn button(&mut self, b: crate::core::Button, down: bool) {
        self.stir();
        if down && !self.1.sends(Sent::Press, 1) { return }
        held::note(Held::Button(b), down);
        self.0.button(b, down)
    }
    fn wheel(&mut self, dx: i32, dy: i32) {
        self.stir();
        if self.1.sends(Sent::Wheel, 1) { self.0.wheel(dx, dy) }
    }
    fn by_name(&mut self, p: Point, text: Option<&str>) -> Result<Option<String>, String> {
        if !self.1.sends(Sent::Name, 0) { return Err("not by its name in this task".into()) }
        self.0.by_name(p, text).inspect(|_| drop(self.1.sends(Sent::Name, 1)))
    }
    fn key(&mut self, k: crate::core::keys::Key, down: bool) -> Result<(), String> {
        self.stir();
        if down && !self.1.sends(Sent::Key, 1) { return Err("no keys in this task".into()) }
        held::note(Held::Key(k), down);
        self.0.key(k, down)
    }
    fn text(&mut self, t: &str) {
        self.stir();
        if self.1.sends(Sent::Character, t.chars().count()) { self.0.text(t) }
    }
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
    fn close_folder(&mut self, window: isize) -> Result<(), String> { self.0.close_folder(window) }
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

fn sim_scene(desktop: &mut dyn Desktop, p: &Value) -> Result<Value, String> {
    let sim = desktop.as_sim().ok_or("not the fake desktop")?;
    if let Some(v) = p["version"].as_str() {
        sim.version = v.into();
    }
    let show = p["show"].as_str().unwrap_or("");
    match show {
        "" if p["version"].is_string() => {}
        "browser" => {
            sim.show_browser(p["app"].as_str());
            // Started by Real Browser.
            if p["marked"] == true {
                sim.marked.push(p["app"].as_str().unwrap_or("chrome.exe").into());
            }
        }
        "copied" => sim.clipboard = p["dib"].as_str().and_then(|d| base64::Engine::decode(&base64::engine::general_purpose::STANDARD, d).ok()),
        "rearranged" => sim.atelier_moves(p["dx"].as_i64().unwrap_or(0) as i32, p["dy"].as_i64().unwrap_or(0) as i32),
        "atelier" => {
            let names = sim.show_atelier(p["seed"].as_u64().unwrap_or(1));
            if let (Some(e), true) = (sim.easel.as_mut(), p["touchy"] == true) { e.touchy = Some(0); }
            return Ok(json!({ "names": names }));
        }
        "over" => sim.show_over(),
        "viewer" => sim.show_viewer(p["part"].as_str().unwrap_or("")),
        "lag" => {
            let n = |k: &str| p[k].as_u64().unwrap_or(0);
            *lock(&LAG) = Lag { ms: n("ms"), fade: n("fade"), late: n("late"), caret: p["caret"][0].as_i64().zip(p["caret"][1].as_i64()).map(|(x, y)| Point { x: x as i32, y: y as i32 }), old: None, n: 0 };
        }
        "slow" => {
            let n = |k: &str| p[k].as_u64().unwrap_or(0);
            sim.delays = (n("picture"), n("million"), n("elements"));
        }
        "moving" => {
            let n = |i: usize| p["at"][i].as_i64().unwrap_or(0) as i32;
            sim.moving = p["at"].is_array().then(|| Rect { x: n(0), y: n(1), width: n(2), height: n(3) });
        }
        "pick" => sim.picture = p["path"].as_str().map(String::from),
        "nothing" => sim.windows.clear(),
        // One window of these: [role, name, x, y, width, height]; `ink`: how long the dark line in it is, which stands for its words.
        "things" => {
            let n = |v: &Value, i: usize| v[i].as_i64().unwrap_or(0) as i32;
            let things = p["things"].as_array().into_iter().flatten().map(|v| crate::core::Element { role: v[0].as_str().unwrap_or("").into(), name: v[1].as_str().unwrap_or("").into(), rect: Rect { x: n(v, 2), y: n(v, 3), width: n(v, 4), height: n(v, 5) }, enabled: true, value: v[6].as_i64().map(|k| "x".repeat(k as usize)), ..Default::default() }).collect();
            sim.windows.insert(0, crate::core::sim::window(p["app"].as_str().unwrap_or("writer.exe"), p["title"].as_str().unwrap_or(""), if p["at"].is_array() { Rect { x: n(&p["at"], 0), y: n(&p["at"], 1), width: n(&p["at"], 2), height: n(&p["at"], 3) } } else { Rect { x: 100, y: 50, width: 800, height: 600 } }, things));
            if p["over"] == true && sim.windows.len() > 1 { sim.windows[0].owner = Some(crate::core::Owner { app: "writer.exe".into(), class: String::new() }); }
        }
        // Folders of portable programs: { "C:\\x": [["bin\\x.exe", size, has windows]] }.
        "folders" => sim.folders = p["folders"].as_object().into_iter().flatten().map(|(k, v)| (k.clone(), v.as_array().into_iter().flatten().map(|e| crate::core::portable::Exe { at: e[0].as_str().unwrap_or("").into(), size: e[1].as_u64().unwrap_or(0), windows: e[2] == true }).collect())).collect(),
        "packs" => sim.packs = Some((p["file"].as_str().unwrap_or("").into(), p["app"].as_str().unwrap_or("").into(), p["says"].as_str().unwrap_or("").into())),
        "programs" => {
            let t = |v: &Value, k: &str| v[k].as_str().unwrap_or("").to_string();
            sim.programs = p["programs"].as_array().into_iter().flatten().map(|v| crate::core::programs::Program { id: t(v, "id"), name: t(v, "name"), exe: t(v, "exe"), path: t(v, "path"), store: v["store"] == true }).collect();
        }
        "littles" => sim.show_littles(p["front"].as_str().unwrap_or(crate::core::littles::LABELS)),
        "survey" => sim.show_survey(p["turned"] == true),
        "basics" => {
            sim.show_basics(p["loses"].as_str().and_then(|s| s.chars().next()), p["nameless"] == true);
            if let (Some(b), true) = (sim.basics.as_mut(), p["real"] == true) {
                b.real = Some(crate::core::paint11::Real::new());
                if let Some(ms) = p["late"].as_u64() { b.real.as_mut().unwrap().late = Some((std::time::Instant::now(), ms)) }
                b.real.as_mut().unwrap().folds = p["folds"].as_i64().unwrap_or(0) as i32;
                if let Some(n) = p["opacity"].as_i64() { b.real.as_mut().unwrap().opacity = n as i32 }
                // What else is known of such programs: nothing at a point says its name; the text tool leaves its box and a sheet open.
                sim.dumb = p["dumb"] == true;
                b.real.iter_mut().for_each(|r| (r.boxes, r.gallery, r.dead) = (p["boxes"] == true, p["gallery"] == true, p["dead"] == true));
            }
            // It was left with another tool.
            if let (Some(b), Some(t)) = (sim.basics.as_mut(), p["tool"].as_str()) { b.tool = t.into() }
            if let Some(b) = sim.basics.as_mut() { b.single = p["single"] == true; b.restores = p["restores"] == true; b.nokeys = p["nokeys"] == true; b.mute = p["mute"] == true }
            // His Notepad is not open.
            if p["alone"] == true { sim.windows.retain(|w| w.app != "Notepad.exe"); }
            if let (Some(b), true) = (sim.basics.as_mut(), p["calc"] == true) { b.calc = Some(crate::core::calc11::Calc::new());
                if p["sci"] == true { b.calc.iter_mut().for_each(|c| { let mut s = crate::core::calcsci::Sci::new(); s.faulty = p["faulty"] == true; c.sci = Some(s) }) }
            }
            if let (Some(b), true) = (sim.basics.as_mut(), p["note"] == true) { let mut n = crate::core::note11::Note::new(); n.rich = p["rich"] == true; b.note = Some(n) }
            // His text is another one; something is on the paper; a part of the calculator says nothing of itself.
            if let (Some(b), Some(w)) = (sim.basics.as_mut(), p["words"].as_str()) { b.tabs[0].1 = w.into(); sim.basics_draw() }
            if let (Some(b), true) = (sim.basics.as_mut(), p["inked"] == true) { b.inked = true }
            if let (Some(b), true) = (sim.basics.as_mut(), p["blank"] == true) { b.blank = true }
            if p["solid"] == true { sim.solid = Some(crate::core::solid::Solid { named: p["named"] == true, ..Default::default() }) }
            if p["deep"] == true { sim.deep = Some(Default::default()) }
            // Open already: he works in it.
            if let Some(app) = p["starts"].as_str() { sim.basics_start(app); }
            // He left another colour in Paint.
            if let (Some(b), true) = (sim.basics.as_mut(), p["colour"] == "Red") { b.colour = [237, 28, 36] }
        }
        // Paint is not as it was: a button has another name, a tip comes in between.
        // He did something in his Notepad himself: these are its texts now, the last one is in front.
        "his-note" => sim.his_note(p["tabs"].as_array().into_iter().flatten().map(|t| (t[0].as_str().unwrap_or("").to_string(), t[1].as_str().unwrap_or("").to_string())).collect()),
        // He closed a program.
        "he-closes" => { let app = p["app"].as_str().unwrap_or("").to_string(); sim.windows.retain(|w| w.app != app); }
        "paint-changes" => sim.paint_changes(p["was"].as_str().zip(p["is"].as_str()), p["tip"].as_u64().map(|n| n as usize)),
        // He pinned a picture on his screen, or took it away.
        "pinned" => sim.lid = p["at"].as_array().map(|a| { let n = |i: usize| a[i].as_i64().unwrap_or(0) as i32; Rect { x: n(0), y: n(1), width: n(2), height: n(3) } }),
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
        "console" => sim.show_console(),
        "splash" => sim.splash = true,
        "cad" => sim.show_cad(p["renamed"][0].as_str().zip(p["renamed"][1].as_str())),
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

/// The fake desktop's overlay: the same state as the real one, drawn nowhere, and what it was told in plain words.
#[derive(Default)]
pub struct Recorded {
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
    fn inks(&self) -> Value {
        use crate::core::ink::Ink;
        let v = lock(&self.view);
        let one = |win: Win| v.0.ink(win).map(|(at, inks, scale)| json!({ "at": [at.x, at.y, at.width, at.height], "scale": scale, "ink": inks.iter().map(|i| match i {
            Ink::Round { rect: r, radius, color, alpha } => json!({ "is": "round", "at": [r.x, r.y, r.width, r.height], "radius": radius, "color": color, "alpha": alpha }),
            Ink::Icon { icon, rect: r, color } => json!({ "is": "icon", "icon": format!("{icon:?}"), "at": [r.x, r.y, r.width, r.height], "color": color }),
            Ink::Logo { rect: r, .. } => json!({ "is": "logo", "at": [r.x, r.y, r.width, r.height] }),
            Ink::Line { text, rect: r, size, bold, color, center, .. } => json!({ "is": "line", "text": text, "at": [r.x, r.y, r.width, r.height], "size": size, "bold": bold, "color": color, "center": center }),
            _ => Value::Null,
        }).collect::<Vec<_>>() }));
        json!({ "panel": one(Win::Panel), "strip": one(Win::Strip), "card": v.0.whereabouts()["card"].as_array().map(|at| {
            use crate::core::overlay::{Draw, Style};
            let n = |i: usize| at[i].as_i64().unwrap_or(0) as i32;
            let r = |r: &crate::core::Rect| json!([r.x, r.y, r.width, r.height]);
            json!({ "at": at, "scale": v.0.screen_of(Win::Card).scale, "ink": v.0.paint(Win::Card, n(2), n(3), crate::core::now_ms()).into_iter().map(|d| match d {
                Draw::Fill(q, c) => json!({ "is": "round", "at": r(&q), "radius": 3, "color": c, "alpha": 1 }),
                Draw::Logo(..) => Value::Null,
                Draw::Ellipse(q, c) => json!({ "is": "round", "at": r(&q), "radius": q.width / 2, "color": c, "alpha": 1 }),
                Draw::Text { text, rect: q, color, bold, style } => json!({ "is": "line", "text": text, "at": r(&q), "size": 15, "bold": bold, "color": color, "center": matches!(style, Style::Center) }),
            }).collect::<Vec<_>>() })
        }) })
    }
    fn snapshot(&self) -> Value {
        let mut s = lock(&self.state).clone();
        s["where"] = lock(&self.view).0.whereabouts();
        s
    }
}
