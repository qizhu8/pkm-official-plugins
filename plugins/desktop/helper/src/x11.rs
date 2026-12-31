//! Real Linux programs on a virtual X display (`--backend x11`, feature `x11`), for our own tests: many of them side by side, without
//! anybody's screen. Pictures and windows from X11 and a window manager (EWMH), input by XTEST, elements by AT-SPI2. Programs, files and
//! screens have the names and paths they would have on Windows (`gnome-calculator.exe`, `C:\notes.txt`), as the plugin knows no others.
//!
//! `DISPLAY` and `DBUS_SESSION_BUS_ADDRESS` say which display and session; the programs there are stand in `PKM_DESKTOP_X11_PROGRAMS`:
//! `[{ "exe": "gedit.exe", "name": "Text Editor", "run": ["gedit"], "opens": ["txt"], "version": "3.36" }]`. `C:\` is `HOME`.

mod atspi;
mod input;

use self::atspi::covers;
use crate::core::frame::Bgra;
use crate::core::held::{self, Held};
use crate::core::keys::Key;
use crate::core::open::Shell;
use crate::core::pieces::{self, Piece};
use crate::core::placement::Placed;
use crate::core::programs::Program;
use crate::core::reads::{web_class, Reads};
use crate::core::report::lock;
use crate::core::screens::Monitor;
use crate::core::ways::{Sent, Ways};
use crate::core::{Button, Desktop, Element, Front, Node, Owner, Point, Rect, WindowInfo};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use x11rb::connection::Connection;
use x11rb::protocol::xproto::{AtomEnum, ClientMessageEvent, ConnectionExt as _, EventMask, ImageFormat, MapState, WindowClass};
use x11rb::rust_connection::RustConnection;

x11rb::atom_manager! {
    Atoms: AtomsCookie {
        UTF8_STRING, WM_CLASS, WM_TRANSIENT_FOR, _GTK_FRAME_EXTENTS, _NET_ACTIVE_WINDOW, _NET_CLIENT_LIST, _NET_MOVERESIZE_WINDOW, _NET_RESTACK_WINDOW, _NET_WM_NAME, _NET_WM_PID,
        _NET_WM_STATE, _NET_WM_STATE_HIDDEN, _NET_WM_STATE_MAXIMIZED_HORZ, _NET_WM_STATE_MAXIMIZED_VERT, _NET_WM_STATE_MODAL, _NET_WM_WINDOW_TYPE,
        _NET_WM_WINDOW_TYPE_DESKTOP, _NET_WM_WINDOW_TYPE_DOCK, _NET_WM_WINDOW_TYPE_TOOLTIP, _NET_WM_WINDOW_TYPE_DND,
    }
}

const FOLDER: &str = r"C:\Program Files\";

/// A program of this session.
#[derive(Clone, serde::Deserialize)]
struct Listed {
    exe: String,
    name: String,
    run: Vec<String>,
    /// The process that has the windows, where that is another one: `swriter.exe` starts `soffice.bin`, on Windows as well.
    #[serde(default)]
    shows: String,
    #[serde(default)]
    opens: Vec<String>,
    #[serde(default)]
    version: String,
}

#[derive(Clone, Debug)]
struct Win {
    id: u32,
    /// With its title bar; `inner`: what the program draws.
    rect: Rect,
    inner: Rect,
    pid: u32,
    title: String,
    class: String,
    /// A menu, a tip, an open list: the window manager has nothing to do with it.
    popup: bool,
    tip: bool,
    owner: Option<u32>,
    modal: bool,
    shown: bool,
}

pub struct X11Desktop {
    x: RustConnection,
    root: u32,
    size: (i32, i32),
    atoms: Atoms,
    input: input::Input,
    bus: Mutex<Option<Arc<atspi::Bus>>>,
    reads: Reads,
    ways: Arc<Ways>,
    listed: Vec<Listed>,
}

pub fn desktop(ways: Arc<Ways>) -> Result<Box<dyn Desktop>, String> {
    let (x, screen) = x11rb::connect(None).map_err(|e| format!("no display: {e}"))?;
    let (root, size) = { let s = &x.setup().roots[screen]; (s.root, (s.width_in_pixels as i32, s.height_in_pixels as i32)) };
    let atoms = Atoms::new(&x).map_err(|e| e.to_string())?.reply().map_err(|e| e.to_string())?;
    let input = input::Input::new(&x, root)?;
    let listed = match std::env::var("PKM_DESKTOP_X11_PROGRAMS") {
        Ok(t) => serde_json::from_str(&t).map_err(|e| format!("PKM_DESKTOP_X11_PROGRAMS: {e}"))?,
        Err(_) => Vec::new(),
    };
    Ok(Box::new(X11Desktop { x, root, size, atoms, input, bus: Mutex::new(None), reads: Reads::default(), ways, listed }))
}

/// The name its program would have on Windows.
fn app_of(pid: u32, class: &str) -> String {
    let file = std::fs::read_link(format!("/proc/{pid}/exe")).ok().and_then(|p| p.file_name().map(|n| n.to_string_lossy().trim_end_matches(" (deleted)").to_string())).unwrap_or_default();
    // Written in a language of its own: the file is that of the language.
    let name = if file.is_empty() || ["python", "mono", "java", "perl", "node", "gjs"].iter().any(|l| file.starts_with(l)) { class.to_lowercase().replace(' ', "-") } else { file };
    if name.is_empty() || name.ends_with(".bin") { name } else { format!("{name}.exe") }
}

/// `C:\a\b.txt` in the home of this session.
fn here(path: &str) -> std::path::PathBuf {
    let home = std::path::PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| "/".into()));
    path.get(3..).unwrap_or("").split('\\').filter(|p| !p.is_empty()).fold(home, |at, p| at.join(p))
}

impl X11Desktop {
    fn numbers(&self, window: u32, what: u32) -> Vec<u32> {
        self.x.get_property(false, window, what, AtomEnum::ANY, 0, 4096).ok().and_then(|c| c.reply().ok()).and_then(|r| r.value32().map(Iterator::collect)).unwrap_or_default()
    }
    fn words(&self, window: u32, what: u32) -> String {
        self.x.get_property(false, window, what, AtomEnum::ANY, 0, 1024).ok().and_then(|c| c.reply().ok()).map(|r| String::from_utf8_lossy(&r.value).into_owned()).unwrap_or_default()
    }
    /// The window of the screen that this one is in: the window manager's frame, or itself.
    fn top(&self, mut window: u32) -> u32 {
        while let Some(t) = self.x.query_tree(window).ok().and_then(|c| c.reply().ok()) {
            if t.parent == self.root || t.parent == 0 {
                break;
            }
            window = t.parent;
        }
        window
    }
    /// Where it is on the screen, and whether it shows.
    fn geometry(&self, window: u32) -> Option<(Rect, bool, bool)> {
        let (g, a, t) = (self.x.get_geometry(window).ok()?, self.x.get_window_attributes(window).ok()?, self.x.translate_coordinates(window, self.root, 0, 0).ok()?);
        let (g, a, t) = (g.reply().ok()?, a.reply().ok()?, t.reply().ok()?);
        Some((Rect { x: t.dst_x as i32, y: t.dst_y as i32, width: g.width as i32, height: g.height as i32 }, a.map_state == MapState::VIEWABLE && a.class == WindowClass::INPUT_OUTPUT, a.override_redirect))
    }

    fn look_at(&self, id: u32, top: u32, client: bool) -> Option<Win> {
        let a = &self.atoms;
        let (inner, _, free) = self.geometry(id)?;
        let (outer, shown, _) = if top == id { self.geometry(id)? } else { self.geometry(top)? };
        if !client && !free {
            return None;
        }
        let pid = self.numbers(id, a._NET_WM_PID).first().copied().unwrap_or(0);
        let kinds = self.numbers(id, a._NET_WM_WINDOW_TYPE);
        if pid == 0 || [a._NET_WM_WINDOW_TYPE_DESKTOP, a._NET_WM_WINDOW_TYPE_DOCK, a._NET_WM_WINDOW_TYPE_DND].iter().any(|k| kinds.contains(k)) || inner.width < 3 || inner.height < 3 {
            return None;
        }
        // A program that draws its own shadow says how wide it is.
        let shadow = self.numbers(id, a._GTK_FRAME_EXTENTS);
        let rect = match shadow[..] {
            [l, r, t, b] if top == id || outer.width - inner.width < 8 => Rect { x: inner.x + l as i32, y: inner.y + t as i32, width: inner.width - (l + r) as i32, height: inner.height - (t + b) as i32 },
            _ => outer,
        };
        let mut title = self.words(id, a._NET_WM_NAME);
        // Windows hides the ends of file names unless he has changed it.
        if std::env::var("PKM_X11_NO_ENDINGS").is_ok() {
            for end in [".png", ".jpg", ".txt", ".rtf"] { title = title.replace(end, "") }
        }
        if title.is_empty() {
            title = self.words(id, AtomEnum::WM_NAME.into());
        }
        let class = self.words(id, a.WM_CLASS).split('\0').nth(1).unwrap_or("").to_string();
        let owner = self.numbers(id, a.WM_TRANSIENT_FOR).first().copied().filter(|o| *o != 0 && *o != self.root && *o != id);
        Some(Win { id, rect, inner, pid, title, class, popup: !client, tip: kinds.contains(&a._NET_WM_WINDOW_TYPE_TOOLTIP), owner, modal: self.numbers(id, a._NET_WM_STATE).contains(&a._NET_WM_STATE_MODAL), shown })
    }

    /// While a dialog comes up the window manager has given the keyboard to nobody for a moment. Windows has no such gap to speak of.
    fn active(&self) -> Option<u32> {
        let now = || self.numbers(self.root, self.atoms._NET_ACTIVE_WINDOW).first().copied().filter(|w| *w != 0);
        now().or_else(|| {
            if self.numbers(self.root, self.atoms._NET_CLIENT_LIST).is_empty() { return None; }
            for _ in 0..12 {
                std::thread::sleep(Duration::from_millis(25));
                if let Some(w) = now() { return Some(w); }
            }
            None
        })
    }

    /// Everything that is a window, front first; also what is made small.
    fn all(&self) -> Vec<Win> {
        let clients: Vec<(u32, u32)> = self.numbers(self.root, self.atoms._NET_CLIENT_LIST).into_iter().map(|c| (self.top(c), c)).collect();
        let order = self.x.query_tree(self.root).ok().and_then(|c| c.reply().ok()).map(|t| t.children).unwrap_or_default();
        order.into_iter().rev().filter_map(|top| match clients.iter().find(|(t, _)| *t == top) {
            Some((_, c)) => self.look_at(*c, top, true),
            None => self.look_at(top, top, false),
        }).collect()
    }
    fn shown(&self) -> Vec<Win> {
        self.all().into_iter().filter(|w| w.shown).collect()
    }
    fn window(&self, id: isize) -> Option<Win> {
        self.all().into_iter().find(|w| w.id as isize == id)
    }
    /// The outermost window this one belongs to.
    fn outermost(all: &[Win], w: &Win) -> u32 {
        let mut at = w;
        for _ in 0..8 {
            match at.owner.and_then(|o| all.iter().find(|x| x.id == o)) { Some(o) => at = o, None => break }
        }
        at.id
    }
    fn info(&self, all: &[Win], w: &Win) -> WindowInfo {
        let root = Self::outermost(all, w);
        let owner = all.iter().find(|o| o.id == root && root != w.id).map(|o| Owner { app: self.app(o), class: o.class.clone() });
        WindowInfo { app: self.app(w), title: if w.popup { String::new() } else { w.title.clone() }, pid: w.pid, class: w.class.clone(), owner, ..Default::default() }
    }
    fn app(&self, w: &Win) -> String {
        app_of(w.pid, &w.class)
    }
    fn tell(&self, window: u32, what: u32, data: [u32; 5]) {
        let e = ClientMessageEvent::new(32, window, what, data);
        let _ = self.x.send_event(false, self.root, EventMask::SUBSTRUCTURE_REDIRECT | EventMask::SUBSTRUCTURE_NOTIFY, e);
        let _ = self.x.flush();
    }
    /// Until it is so; a window manager and a program answer when they want.
    fn until(&self, ms: u64, so: impl Fn() -> bool) -> bool {
        (0..ms / 10).any(|_| so() || { std::thread::sleep(Duration::from_millis(10)); false })
    }

    fn bus(&self) -> Option<Arc<atspi::Bus>> {
        let mut bus = lock(&self.bus);
        if bus.is_none() {
            *bus = atspi::Bus::open().map_err(|e| crate::core::report::stderr(&e)).ok().map(Arc::new);
        }
        bus.clone()
    }
    /// What the program calls this window, and how far its places are from those on the screen.
    fn frame(&self, bus: &atspi::Bus, w: &Win) -> Option<(atspi::Acc, Point)> {
        let frames = bus.frames(w.pid);
        let alone = frames.len() == 1 && !w.popup;
        let fits = |f: &atspi::Acc| covers(f.rect, w.inner).max(covers(f.rect, w.rect)) + if !w.popup && f.name == w.title { 0.6 } else { 0.0 };
        let best = frames.into_iter().max_by(|a, b| fits(a).total_cmp(&fits(b)))?;
        if !alone && fits(&best) < if w.popup { 0.9 } else { 0.5 } {
            return None;
        }
        let same = |r: Rect| (r.width - best.rect.width).abs() <= 2 && (r.height - best.rect.height).abs() <= 2;
        let by = [w.inner, w.rect].into_iter().find(|r| same(*r)).map_or(Point::default(), |r| Point { x: r.x - best.rect.x, y: r.y - best.rect.y });
        Some((best, by))
    }
    fn tree_of(&self, w: &Win, max: usize, depth: usize) -> Vec<Node> {
        let Some(bus) = self.bus() else { return Vec::new() };
        let Some((f, by)) = self.frame(&bus, w) else { return Vec::new() };
        if w.class.to_lowercase().starts_with("libreoffice") && !w.popup && bus.too_high(&f) {
            let p = self.cursor();
            for x in [1, 0] {
                self.input.move_to(&self.x, Point { x: p.x + x, ..p });
                std::thread::sleep(Duration::from_millis(60));
            }
        }
        bus.tree(&f, by, max, depth)
    }
    /// What is at a point, inside first, when this window may be asked.
    fn chain(&self, p: Point) -> Vec<(atspi::Acc, Element)> {
        let all = self.shown();
        let Some(w) = all.iter().find(|w| w.rect.contains(p)) else { return Vec::new() };
        if !self.may(&all, w) {
            return Vec::new();
        }
        let Some(bus) = self.bus() else { return Vec::new() };
        if let Some((f, by)) = self.frame(&bus, w) {
            let found = bus.at(&f, by, p, None);
            if found.len() > 1 || !w.popup {
                return found;
            }
        }
        // The menus of many programs are told as parts of the window they belong to.
        let main = all.iter().find(|o| o.id == Self::outermost(&all, w) && o.id != w.id).or_else(|| all.iter().find(|o| w.popup && o.pid == w.pid && !o.popup));
        main.and_then(|m| self.frame(&bus, m)).map(|(f, by)| bus.at(&f, by, p, Some(w.rect))).unwrap_or_default()
    }
    fn may(&self, all: &[Win], w: &Win) -> bool {
        self.reads.may(&self.info(all, w), || web_class(&w.class))
    }
    fn in_front(&self) -> Option<(Vec<Win>, Win)> {
        // Twice, when it came up while the others were listed.
        (0..2).find_map(|_| {
            let (id, all) = (self.active()?, self.shown());
            let w = all.iter().find(|w| w.id == id)?.clone();
            Some((all, w))
        })
    }
    fn pieces_of(all: &[Win]) -> Vec<Piece> {
        let modal = all.iter().find(|w| w.modal);
        all.iter().map(|w| {
            let root = Self::outermost(all, w);
            Piece { id: w.id as isize, rect: w.rect, pid: w.pid, root: root as isize, titled: !w.popup && !w.title.is_empty(), alone: !w.popup && !w.title.is_empty() && root == w.id && !w.modal, tip: w.tip,
                usable: w.popup || modal.is_none_or(|m| m.id == w.id || m.pid != w.pid), through: false }
        }).collect()
    }
    /// What has the keyboard, in the window in front.
    fn with_keyboard(&self) -> Option<(Arc<atspi::Bus>, atspi::Acc, Element)> {
        let (all, w) = self.in_front()?;
        if !self.may(&all, &w) {
            return None;
        }
        let bus = self.bus()?;
        let (f, by) = self.frame(&bus, &w)?;
        let (a, e) = bus.focused(&f, by)?;
        Some((bus, a, e))
    }
    /// How a window is, by what the window manager wrote on it.
    fn is(&self, window: isize, states: &[u32]) -> bool {
        let now = self.numbers(window as u32, self.atoms._NET_WM_STATE);
        states.iter().all(|s| now.contains(s))
    }
}

impl Desktop for X11Desktop {
    fn monitors(&self) -> Vec<Monitor> {
        let bounds = Rect { x: 0, y: 0, width: self.size.0, height: self.size.1 };
        vec![Monitor { name: r"\\.\DISPLAY1".into(), number: 1, bounds, work: bounds, scale: 1.0, primary: true }]
    }

    fn capture(&mut self, area: Rect) -> Result<Bgra, String> {
        let mut out = Bgra { width: area.width.max(0) as usize, height: area.height.max(0) as usize, data: vec![0; area.width.max(0) as usize * area.height.max(0) as usize * 4] };
        let Some(r) = area.intersect(Rect { x: 0, y: 0, width: self.size.0, height: self.size.1 }) else { return Ok(out) };
        let shot = self.x.get_image(ImageFormat::Z_PIXMAP, self.root, r.x as i16, r.y as i16, r.width as u16, r.height as u16, !0).map_err(|e| e.to_string())?.reply().map_err(|e| format!("no picture of the display: {e}"))?;
        let line = r.width as usize * 4;
        if shot.data.len() != line * r.height as usize {
            return Err("this display has no 32 bits a pixel".into());
        }
        for (y, from) in shot.data.chunks_exact(line).enumerate() {
            let at = ((r.y - area.y) as usize + y) * out.width * 4 + (r.x - area.x) as usize * 4;
            out.data[at..at + line].copy_from_slice(from);
        }
        Ok(out)
    }

    fn front(&self) -> Option<Front> {
        let (all, w) = self.in_front()?;
        let (pieces, id) = (Self::pieces_of(&all), w.id as isize);
        Some(Front { id, rect: w.rect, area: pieces::area(&pieces::group(&pieces, id)), main: pieces::main(&pieces, id) })
    }
    fn areas(&self, pids: &[u32]) -> Vec<Rect> {
        self.shown().into_iter().filter(|w| pids.contains(&w.pid)).map(|w| w.rect).collect()
    }
    fn real_browsers(&self) -> Vec<u32> {
        let mut pids: Vec<u32> = self.shown().into_iter().map(|w| w.pid).collect();
        pids.sort_unstable();
        pids.dedup();
        pids.retain(|p| std::fs::read(format!("/proc/{p}/cmdline")).is_ok_and(|c| crate::core::policy::from_real_browser(&String::from_utf8_lossy(&c).replace('\0', " "))));
        pids
    }
    fn windows(&self) -> Vec<(isize, WindowInfo, Rect)> {
        let all = self.shown();
        all.iter().filter(|w| !w.popup && !w.title.is_empty() && Self::outermost(&all, w) == w.id).map(|w| (w.id as isize, self.info(&all, w), w.rect)).collect()
    }
    fn version(&self, app: &str) -> String {
        self.listed.iter().find(|l| l.exe.eq_ignore_ascii_case(app)).map(|l| l.version.clone()).unwrap_or_default()
    }
    fn pieces(&self) -> Vec<Piece> {
        Self::pieces_of(&self.shown())
    }
    fn text_of(&self, window: isize) -> String {
        self.window(window).map(|w| w.title).unwrap_or_default()
    }
    fn copy_picture(&mut self, _dib: &[u8]) -> Result<(), String> {
        Err("the clipboard of the virtual display takes no pictures".into())
    }

    fn placed(&self, window: isize) -> Option<Placed> {
        let w = self.window(window)?;
        let a = &self.atoms;
        Some(Placed { rect: w.rect, maximized: self.is(window, &[a._NET_WM_STATE_MAXIMIZED_HORZ, a._NET_WM_STATE_MAXIMIZED_VERT]), minimized: self.is(window, &[a._NET_WM_STATE_HIDDEN]), resizable: !w.modal })
    }
    fn set_place(&mut self, window: isize, to: Rect, size: bool) -> Result<Rect, String> {
        let w = self.window(window).ok_or("this window is gone")?;
        if w.rect == to {
            return Ok(to);
        }
        // Places are those of the frame, sizes those of what is inside. Bits 8 to 11: which of the four are given; 13: from a program that works for the user.
        let (width, height) = (to.width - (w.rect.width - w.inner.width), to.height - (w.rect.height - w.inner.height));
        let (x, y) = (to.x - (w.rect.x - w.inner.x.min(w.rect.x)), to.y - (w.rect.y - w.inner.y.min(w.rect.y)));
        self.tell(w.id, self.atoms._NET_MOVERESIZE_WINDOW, [if size { 0b10_1111 << 8 } else { 0b10_0011 << 8 } | 1, x as u32, y as u32, width.max(1) as u32, height.max(1) as u32]);
        let now = || self.window(window).map_or(w.rect, |w| w.rect);
        self.until(300, || now() == to);
        Ok(now())
    }
    fn set_maximized(&mut self, window: isize, on: bool) -> Result<(), String> {
        let a = &self.atoms;
        let both = [a._NET_WM_STATE_MAXIMIZED_HORZ, a._NET_WM_STATE_MAXIMIZED_VERT];
        let front = self.active();
        self.tell(window as u32, a._NET_WM_STATE, [on as u32, both[0], both[1], 2, 0]);
        if !self.until(500, || self.is(window, &both) == on) {
            return Err("the window manager did not change its size".into());
        }
        std::thread::sleep(Duration::from_millis(60));
        if let Some(f) = front.filter(|f| self.active() != Some(*f)) {
            let _ = self.raise(f as isize);
        }
        Ok(())
    }

    fn cursor(&self) -> Point {
        self.x.query_pointer(self.root).ok().and_then(|c| c.reply().ok()).map_or(Point::default(), |r| Point { x: r.root_x as i32, y: r.root_y as i32 })
    }
    fn foreground(&self) -> WindowInfo {
        self.in_front().map(|(all, w)| self.info(&all, &w)).unwrap_or_default()
    }
    fn window_at(&self, p: Point) -> WindowInfo {
        let all = self.shown();
        all.iter().find(|w| w.rect.contains(p)).map(|w| {
            let mut i = self.info(&all, w);
            if i.title.is_empty() {
                i.title = all.iter().find(|o| o.id == Self::outermost(&all, w)).filter(|o| !o.popup).map(|o| o.title.clone()).unwrap_or_default();
            }
            i
        }).unwrap_or_default()
    }
    fn root_at(&self, p: Point) -> isize {
        self.shown().iter().find(|w| w.rect.contains(p)).map_or(0, |w| w.id as isize)
    }
    fn reads(&self) -> &Reads {
        &self.reads
    }
    fn may_ask_front(&self) -> bool {
        self.in_front().is_some_and(|(all, w)| self.may(&all, &w))
    }
    fn with_windows(&self) -> Vec<u32> {
        let mut pids: Vec<u32> = self.all().into_iter().map(|w| w.pid).collect();
        pids.dedup();
        pids
    }

    fn element_at(&self, p: Point) -> Option<Element> {
        self.chain(p).into_iter().next().map(|(_, e)| e)
    }
    fn above(&self, p: Point) -> Vec<Element> {
        self.chain(p).into_iter().map(|(_, e)| e).take(12).collect()
    }
    fn press_element(&mut self, at: Point, role: &str, name: &str, id: &str) -> Result<(), String> {
        let all = self.shown();
        let w = all.iter().find(|w| w.rect.contains(at)).ok_or("there is no window")?;
        if !self.may(&all, w) {
            return Err("this window is not asked".into());
        }
        let bus = self.bus().ok_or("no accessibility bus")?;
        let (f, by) = self.frame(&bus, w).ok_or("the program does not tell of this window")?;
        let (a, e) = bus.find(&f, by, role, name, id).ok_or("it is not in the window")?;
        if e.password || !e.enabled {
            return Err("it cannot be used now".into());
        }
        bus.press(&a)
    }
    fn by_name(&mut self, p: Point, text: Option<&str>) -> Result<Option<String>, String> {
        if !self.ways.sends(Sent::Name, 0) {
            return Err("not by its name in this task".into());
        }
        let bus = self.bus().ok_or("no accessibility bus")?;
        let mut why = "the program knows no way to use it by its name".to_string();
        for (a, _) in self.chain(p).into_iter().take(4) {
            let done = match text {
                Some(t) => match bus.write(&a, t) { Some(r) => r, None => continue },
                None => bus.press(&a).map(|()| None),
            };
            match done {
                Ok(v) => { self.ways.sends(Sent::Name, 1); return Ok(v); }
                Err(e) if text.is_some() => return Err(e),
                Err(e) => why = e,
            }
        }
        Err(why)
    }
    fn quietly(&mut self, way: &str, _window: isize, _points: &[Point], at: Rect) -> Result<(), String> {
        let bus = self.bus().ok_or("no accessibility bus")?;
        let (a, _) = self.chain(at.center()).into_iter().next().ok_or("nothing is there")?;
        match way {
            "element" => bus.press(&a),
            "field" => bus.write(&a, crate::core::hands::QUIET).unwrap_or_else(|| Err("this field takes no text".into())).map(drop),
            _ => Err(format!("{way} is not possible here")),
        }
    }
    fn focused(&self) -> Option<Element> {
        self.with_keyboard().map(|(.., e)| e)
    }
    fn field_text(&self) -> Option<String> {
        self.with_keyboard().and_then(|(bus, a, _)| bus.whole_text(&a))
    }
    fn texts(&self) -> Option<Vec<crate::core::Text>> {
        let (all, front) = self.in_front()?;
        if !self.may(&all, &front) || self.reads.is_mute(&self.info(&all, &front)) {
            return None;
        }
        let bus = self.bus()?;
        // For the test alone: what stands in all windows, also behind an open question (bench/detect.mjs).
        if std::env::var("PKM_X11_ALL").is_ok() {
            return Some(all.iter().filter(|w| !w.popup).filter_map(|w| self.frame(&bus, w)).flat_map(|(f, by)| bus.texts(&f, by)).collect());
        }
        self.frame(&bus, &front).map(|(f, by)| bus.texts(&f, by))
    }
    fn text_runs(&self) -> Option<Vec<crate::core::Run>> {
        let (all, front) = self.in_front()?;
        if !self.may(&all, &front) || self.reads.is_mute(&self.info(&all, &front)) {
            return None;
        }
        let bus = self.bus()?;
        self.frame(&bus, &front).and_then(|(f, by)| bus.runs(&f, by))
    }
    fn ui_tree(&self, max: usize, depth: usize) -> Option<Vec<Node>> {
        let (all, front) = self.in_front()?;
        if !self.may(&all, &front) {
            return None;
        }
        let ids = pieces::read(&Self::pieces_of(&all), front.id as isize);
        Some(self.tree_in(&ids, max, depth))
    }
    fn tree_in(&self, windows: &[isize], max: usize, depth: usize) -> Vec<Node> {
        let all = self.shown();
        pieces::joined(windows.iter().filter_map(|id| all.iter().find(|w| w.id as isize == *id)).filter(|w| self.may(&all, w)).map(|w| {
            let info = self.info(&all, w);
            if self.reads.is_mute(&info) {
                return Vec::new();
            }
            let from = std::time::Instant::now();
            let nodes = self.tree_of(w, max, depth);
            self.reads.took(&info, from.elapsed().as_millis() as u64, &nodes);
            nodes
        }).collect(), max)
    }
    fn about(&self, pid: u32) -> Option<Value> {
        let all = self.all();
        let exe = self.app(all.iter().find(|w| w.pid == pid)?);
        Some(self.about_file(&format!("{FOLDER}{exe}")).unwrap_or_else(|| json!({ "exe": exe, "path": format!("{FOLDER}{exe}") })))
    }
    fn kin(&self, file: &str, pid: u32) -> bool {
        self.listed.iter().any(|l| !l.shows.is_empty() && file.eq_ignore_ascii_case(&format!("{FOLDER}{}", l.exe)) && l.shows == app_of(pid, ""))
    }
    fn about_file(&self, path: &str) -> Option<Value> {
        let l = self.listed.iter().find(|l| path.eq_ignore_ascii_case(&format!("{FOLDER}{}", l.exe)))?;
        Some(json!({ "exe": l.exe, "path": path, "product": l.name, "version": l.version }))
    }
    fn programs(&self) -> Vec<Program> {
        self.listed.iter().map(|l| { let path = format!("{FOLDER}{}", l.exe); Program { id: path.clone(), name: l.name.clone(), exe: l.exe.clone(), path, store: false } }).collect()
    }
    fn in_menu(&self) -> bool {
        let front = self.in_front().map_or(0, |(_, w)| w.pid);
        self.shown().iter().any(|w| w.popup && !w.tip && w.pid == front)
    }
    fn pressed(&self) -> Vec<String> {
        self.input.pressed(&self.x)
    }

    fn move_to(&mut self, p: Point) {
        if self.ways.sends(Sent::Move, 1) {
            self.input.move_to(&self.x, p)
        }
    }
    fn button(&mut self, b: Button, down: bool) {
        if down && !self.ways.sends(Sent::Press, 1) {
            return;
        }
        held::note(Held::Button(b), down);
        self.input.button(&self.x, b, down)
    }
    fn wheel(&mut self, dx: i32, dy: i32) {
        if self.ways.sends(Sent::Wheel, 1) {
            self.input.wheel(&self.x, dx, dy)
        }
    }
    fn key(&mut self, k: Key, down: bool) -> Result<(), String> {
        if down && !self.ways.sends(Sent::Key, 1) {
            return Err("no keys in this task".into());
        }
        held::note(Held::Key(k), down);
        self.input.key(&self.x, k, down)
    }
    fn text(&mut self, text: &str) {
        if self.ways.sends(Sent::Character, text.chars().count()) {
            self.input.text(&self.x, text)
        }
    }

    fn find_windows(&self, app: &str) -> Vec<(isize, WindowInfo)> {
        let needle = app.to_lowercase();
        self.windows().into_iter().filter(|(_, w, _)| w.app.to_lowercase().trim_end_matches(".exe") == needle.trim_end_matches(".exe") || w.title.to_lowercase().contains(&needle)).map(|(id, w, _)| (id, w)).collect()
    }
    fn small_windows(&self, pid: u32) -> Vec<isize> {
        self.all().into_iter().filter(|w| w.pid == pid && self.is(w.id as isize, &[self.atoms._NET_WM_STATE_HIDDEN])).map(|w| w.id as isize).collect()
    }
    fn minimized(&self) -> Vec<(isize, WindowInfo)> {
        let all = self.all();
        all.iter().filter(|w| self.is(w.id as isize, &[self.atoms._NET_WM_STATE_HIDDEN])).map(|w| (w.id as isize, self.info(&all, w))).collect()
    }
    fn put_above(&mut self, window: isize) {
        self.tell(window as u32, self.atoms._NET_RESTACK_WINDOW, [2, 0, 0, 0, 0]);
    }
    fn put_behind(&mut self, window: isize) {
        if let Some(front) = self.active().filter(|f| *f as isize != window) {
            self.tell(window as u32, self.atoms._NET_RESTACK_WINDOW, [2, front, 1, 0, 0]);
        }
    }
    fn raise(&mut self, window: isize) -> Result<(), String> {
        if self.active() == Some(window as u32) {
            return Ok(());
        }
        self.tell(window as u32, self.atoms._NET_ACTIVE_WINDOW, [2, 0, 0, 0, 0]);
        // A dialog of it that has to be answered first keeps the keyboard, as on Windows: it is its program that is in front.
        let there = || self.active() == Some(window as u32) || self.in_front().is_some_and(|(all, w)| Self::outermost(&all, &w) as isize == window);
        // The picture a program shows while it starts is gone again before it could come to the front.
        if self.until(1000, || there() || self.window(window).is_none()) { Ok(()) } else { Err(format!("the window manager did not bring {} to the front", self.text_of(window))) }
    }
    fn start(&mut self, file: &str, argument: Option<&str>) -> Result<(), String> {
        let name = file.rsplit('\\').next().unwrap_or("");
        let (program, document) = match self.listed.iter().find(|l| l.exe.eq_ignore_ascii_case(name)) {
            Some(l) => (l, argument.map(|a| a.trim_matches('"').to_string())),
            None => (self.listed.iter().find(|l| l.opens.iter().any(|e| name.to_lowercase().ends_with(&format!(".{e}")))).ok_or("no program of this session opens it")?, Some(file.to_string())),
        };
        let (first, rest) = program.run.split_first().ok_or("this program has no command")?;
        let mut command = std::process::Command::new(first);
        command.args(rest).args(document.map(|d| here(&d))).current_dir(here("")).stdin(std::process::Stdio::null());
        // What it says goes to the log of the display, and how it ended.
        let log = std::env::var("PKM_X11_RUN").ok().and_then(|d| std::fs::File::options().append(true).open(format!("{d}/log")).ok());
        let out = || log.as_ref().and_then(|f| f.try_clone().ok()).map_or_else(std::process::Stdio::null, Into::into);
        command.stdout(out()).stderr(out());
        let mut child = command.spawn().map_err(|e| format!("{first} did not start: {e}"))?;
        let exe = program.exe.clone();
        std::thread::spawn(move || {
            let end = child.wait();
            if let (Some(mut f), Ok(end)) = (log, end) {
                let _ = std::io::Write::write_all(&mut f, format!("{exe} ended: {end}\n").as_bytes());
            }
        });
        Ok(())
    }
    fn show_page(&mut self, _windows: &[isize], _page: &str, _title: &str) -> Option<isize> {
        None
    }
}

impl Shell for X11Desktop {
    fn program(&self, exe: &str) -> Option<String> {
        self.listed.iter().find(|l| l.exe.eq_ignore_ascii_case(exe)).map(|l| format!("{FOLDER}{}", l.exe))
    }
    fn handler(&self, kind: &str) -> Option<String> {
        self.listed.iter().find(|l| l.opens.iter().any(|e| kind.trim_start_matches('.') == e)).map(|l| format!("{FOLDER}{}", l.exe))
    }
    fn is_folder(&self, path: &str) -> Option<bool> {
        if self.programs().iter().any(|p| p.path.eq_ignore_ascii_case(path)) {
            return Some(false);
        }
        std::fs::metadata(here(path)).ok().map(|m| m.is_dir())
    }
    fn installed(&self, path: &str) -> bool {
        path.starts_with(FOLDER)
    }
}
