//! A scripted fake desktop: Outlook-like mail, Notepad, File Explorer, and on demand a password dialog and a UAC prompt.
//! The helper runs it with `--backend sim` (PKM's tests and the Linux harness); the engine's unit tests use it directly.

use super::frame::Bgra;
use super::keys::Key;
use super::placement::Placed;
use super::screens::{self, Monitor};
use super::{Button, Desktop, Element, Front, Node, Point, Rect, WindowInfo};
use serde_json::{json, Value};

static NEXT: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(1);

#[derive(Debug, Clone)]
pub struct SimWindow {
    pub id: isize,
    pub app: String,
    pub title: String,
    pub rect: Rect,
    pub elevated: bool,
    pub elements: Vec<Element>,
    pub color: [u8; 3],
    pub class: String,
    pub owner: Option<super::Owner>,
    /// So many of its elements are in the tree (None: all).
    pub shown: Option<usize>,
    /// Its place when it is not maximized, while it is.
    pub normal: Option<Rect>,
    pub resizable: bool,
    /// It does not become smaller.
    pub least: (i32, i32),
}

/// The window of something that the user pinned on his screen.
const LID: isize = 990_001;
pub struct SimDesktop {
    /// It always stays on top, and is never in front.
    pub lid: Option<Rect>,
    /// What Windows' list of programs says.
    pub programs: Vec<super::programs::Program>,
    pub folders: Vec<(String, Vec<super::portable::Exe>)>,
    /// A file that carries a viewer with a model: its name, the program whose window comes, and what both say they are.
    pub packs: Option<(String, String, String)>,
    /// The file he picks when he is asked for a picture.
    pub picture: Option<String>,
    pub monitors: Vec<Monitor>,
    /// Windows' own windows that cannot be brought to another screen: their app names.
    pub fixed: Vec<String>,
    /// Where the next programs open their windows (None: near the upper left of the primary screen).
    pub opens_at: Option<Point>,
    pub splash: bool,
    pub cad: Option<super::cad::Cad>,
    /// Windows change their size themselves when they come to a screen with another scale, as most programs do.
    pub own_size: bool,
    /// The tabs of the browser: address, name, whether it shows.
    pub pages: Vec<(String, String, bool)>,
    /// Programs that count as started by Real Browser.
    pub marked: Vec<String>,
    /// What every program says its version is.
    pub version: String,
    /// What was captured: only ever the agent's screen.
    pub captured: Vec<Rect>,
    /// Top-level windows, the first is in front (foreground).
    pub windows: Vec<SimWindow>,
    pub cursor: Point,
    /// What happened, in words: `click Send`, `keys CTRL+S`, `typed 7 characters`, `sent`, …
    pub log: Vec<String>,
    pub(super) focus: Option<(String, String)>,
    held_keys: Vec<Key>,
    held_buttons: Vec<Button>,
    chord_logged: bool,
    /// A window that appears in front after so many more input events (another app steals the focus).
    popup: Option<(usize, SimWindow)>,
    /// A small window of another program that stays on top without being in front.
    pub over: Option<SimWindow>,
    /// What a real screen takes: ms for each picture, ms for each million pixels of it, ms to read the elements.
    pub delays: (u64, u64, u64),
    /// Here something moves all the time.
    pub moving: Option<Rect>,
    /// Windows shows its secure screen (UAC, sign-in): nothing can be captured.
    pub secure: bool,
    /// Outlook says in a line that a mail went out, and with which number.
    pub answers: Option<u32>,
    /// All of the field is selected (Ctrl+A).
    pub(super) selected: bool,
    /// Nothing can be chosen in its fields.
    pub stubborn: bool,
    pub reads: super::reads::Reads,
    /// The windows that were asked for what is in them.
    pub asked: std::cell::RefCell<Vec<String>>,
    /// How often the screen or the elements on it were read.
    pub looks: std::cell::Cell<usize>,
    /// What reached the window of the test of mouse and keyboard (hands.rs). That program loses a movement that comes sooner than
    /// `loses` µs (and `busy`, when it has that to do) after the one before.
    pub reached: Vec<super::hands::Got>,
    /// So many fingers its window takes at once; more come to nothing.
    pub hands: usize,
    pub loses: u64,
    /// As a real computer: how long each event takes on its way (µs), and one movement of how many Windows puts together with the next.
    pub way: (u64, u64),
    /// How much longer a press takes than a movement, and how long a look at the screen (µs), where a test has its own clock.
    pub slow: (u64, u64),
    moves: u64,
    /// What he takes a picture of, instead of the disc.
    pub taken: Option<super::art::Pic>,
    pub busy: u64,
    pub clock: std::sync::Arc<std::sync::atomic::AtomicU64>,
    last_move: u64,
    clicked: Option<(Point, u64)>,
    /// A Chinese input method is on: it takes letters. And shortcuts that another program owns.
    pub ime: bool,
    pub ime_off: bool,
    pub caps: bool,
    /// Where boards can be, and the one that is drawn on.
    boards: Vec<Rect>,
    pub easel: Option<super::easel::Easel>,
    /// After so many strokes it takes so long (µs) until it hears that the button went up, and asks only then where the pointer is: a line to there.
    pub hears_late: Option<(u32, u64)>,
    let_go: Option<(std::time::Instant, Point)>,
    pub clipboard: Option<Vec<u8>>,
    /// So often a key that is held is let go when the button goes down: by somebody else, or (false) it only gets lost.
    pub lets_go: (u32, bool),
    /// The photo of the self-test is there, of this number.
    photo: Option<u64>,
    pub owned: Vec<Vec<Key>>,
    /// Windows that are made small.
    pub small: Vec<SimWindow>,
    /// The window in front is a question of its program: no other comes before it.
    pub stuck: bool,
    pub canvas: Option<super::canvas::Canvas>,
    pub hand: Option<super::canvas::Hand>,
    /// The game in the window of the self-test, where it is, and what is on the screen of it now.
    game: Option<(Box<dyn super::games::Play>, Rect, Vec<super::games::Piece>)>,
    /// A program that tells no names (core/viewer.rs).
    pub viewer: Option<super::viewer::Viewer>,
    /// Calculator, Notepad and Paint (core/basics.rs).
    pub basics: Option<super::basics::Basics>,
    /// It says of no point what is there.
    pub dumb: bool,
    /// States behind states (core/deep.rs).
    pub deep: Option<super::deep::Deep>,
    /// A viewer of 3D parts (core/solid.rs).
    pub solid: Option<super::solid::Solid>,
    /// Three that a user shows to PKM (core/littles.rs).
    pub littles: Option<super::littles::Littles>,
    /// A slow editor: so many characters may wait, and so many µs it needs for each. What comes when all places are taken is lost.
    pub queue: Option<(usize, u64)>,
    free_at: u64,
}

pub use super::hands::TEST_APP;

pub(super) fn el(role: &str, name: &str, x: i32, y: i32, w: i32, h: i32) -> Element {
    Element { role: role.into(), name: name.into(), rect: Rect { x, y, width: w, height: h }, enabled: true, ..Default::default() }
}

pub fn window(app: &str, title: &str, rect: Rect, elements: Vec<Element>) -> SimWindow { win(app, title, rect, [250, 250, 250], elements) }
pub(super) fn win(app: &str, title: &str, rect: Rect, color: [u8; 3], elements: Vec<Element>) -> SimWindow {
    SimWindow { id: NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst), app: app.into(), title: title.into(), rect, elevated: false, elements, color,
        class: if ["code.exe", "browser.exe", "msedge.exe", "chrome.exe"].contains(&app.to_lowercase().as_str()) { "Chrome_WidgetWin_1".into() } else { String::new() }, owner: None, shown: None, normal: None, resizable: true, least: (0, 0) }
}

impl SimDesktop {
    /// How the letters look in the editor in front.
    pub fn written(&self) -> Option<Vec<super::Run>> {
        self.basics.as_ref()?.runs(&self.page()?)
    }
    pub fn page(&self) -> Option<String> { self.windows.first()?.elements.iter().find(|e| e.role == "document").and_then(|e| e.value.clone()) }
    /// 1280×800: Mail in front, Notepad and File Explorer behind it.
    pub fn scene() -> SimDesktop {
        let mail = win("OUTLOOK.EXE", "Inbox - Outlook", Rect { x: 40, y: 30, width: 900, height: 560 }, [235, 240, 250], vec![
            el("list item", "Anna Berg — Invoice #4471", 50, 80, 260, 40),
            el("list item", "GitHub — CI passed", 50, 120, 260, 40),
            el("button", "Reply", 330, 70, 70, 26),
            el("button", "Send", 410, 70, 60, 26),
            el("edit", "Message body", 330, 110, 590, 300),
        ]);
        let notepad = win("notepad.exe", "Untitled - Notepad", Rect { x: 700, y: 400, width: 520, height: 330 }, [250, 250, 250], vec![
            el("edit", "Text editor", 705, 440, 510, 280),
            el("menu item", "File", 705, 410, 40, 24),
        ]);
        let mut explorer = win("explorer.exe", "Invoices - File Explorer", Rect { x: 200, y: 450, width: 460, height: 300 }, [245, 245, 235], vec![
            el("list item", "2026-Q4.xlsx", 210, 500, 440, 30),
            el("list item", "old-invoices.zip", 210, 530, 440, 30),
        ]);
        explorer.class = "CabinetWClass".into();
        let bounds = Rect { x: 0, y: 0, width: 1280, height: 800 };
        let one = Monitor { name: "sim1".into(), number: 1, bounds, work: bounds, scale: 1.0, primary: true };
        SimDesktop { lid: None, folders: Vec::new(), packs: None, clipboard: None, programs: installed(), picture: None, monitors: vec![one], fixed: Vec::new(), opens_at: None, splash: false, cad: None, own_size: false, pages: Vec::new(), marked: Vec::new(), version: String::new(), captured: Vec::new(), windows: vec![mail, notepad, explorer], cursor: Point { x: 640, y: 400 }, log: Vec::new(), focus: None,
            hands: 10, held_keys: Vec::new(), held_buttons: Vec::new(), chord_logged: false, popup: None, viewer: None, solid: None, littles: None, over: None, delays: (0, 0, 0), moving: None, secure: false, answers: None, selected: false, stubborn: false, looks: Default::default(), reads: Default::default(), asked: Default::default(), reached: Vec::new(), loses: 0, way: (0, 0), slow: (0, 0), moves: 0, taken: None, busy: 0, clock: Default::default(), last_move: 0, clicked: None, ime: false, ime_off: false, caps: false, owned: Vec::new(), small: Vec::new(), stuck: false, canvas: None, hand: None, basics: None, dumb: false, deep: None, queue: None, free_at: 0, game: None, boards: Vec::new(), easel: None, hears_late: None, let_go: None, lets_go: (0, false), photo: None }
    }

    /// Another program whose window title names an app of the scene.
    fn browser() -> SimWindow {
        win("chrome.exe", "notepad.exe - Untitled - Notepad", Rect { x: 700, y: 400, width: 520, height: 330 }, [255, 250, 240],
            vec![el("edit", "Search the web", 705, 440, 510, 280)])
    }

    pub fn show_browser(&mut self, app: Option<&str>) {
        let mut w = Self::browser();
        w.app = app.map_or(w.app, str::to_string);
        self.windows.insert(0, w);
    }

    /// The browser covers Notepad after `events` more input events (cursor steps, buttons, characters, keys).
    pub fn steal_focus_after(&mut self, events: usize) {
        self.popup = Some((events, Self::browser()));
    }

    /// As `steal_focus_after`, a small window over Notepad's top left corner only.
    pub fn cover_corner_after(&mut self, events: usize) {
        self.popup = Some((events, win("chrome.exe", "Chat", Rect { x: 700, y: 400, width: 200, height: 150 }, [255, 250, 240], vec![])));
    }

    pub fn show_over(&mut self) {
        let at = self.windows.first().map(|w| w.rect).unwrap_or_default();
        self.over = Some(win("chat.exe", "Chat", Rect { x: at.x - 40, y: at.y - 40, width: 160, height: 120 }, [255, 250, 240], vec![]));
    }

    /// A viewer as CAD programs are built: the main window with a bar at the bottom, a floating bar over the drawing that is a window of
    /// its own without a title, and what that bar opens. `part`: which of them the user or PKM clicked last and is in front now. Beside
    /// and between them another program can be seen.
    pub fn show_viewer(&mut self, part: &str) {
        self.windows.retain(|w| w.app != "viewer.exe" && w.app != "chat.exe");
        let owned = |mut w: SimWindow| { w.owner = Some(super::Owner { app: "viewer.exe".into(), ..Default::default() }); w };
        let main = win("viewer.exe", "Part - Viewer", Rect { x: 200, y: 100, width: 600, height: 500 }, [90, 90, 200], vec![
            el("menu item", "File", 210, 104, 50, 20), el("button", "Reset", 210, 560, 60, 36), el("button", "Measure", 280, 560, 60, 36), el("button", "Components", 700, 560, 90, 36)]);
        let bar = owned(win("viewer.exe", "", Rect { x: 400, y: 150, width: 200, height: 30 }, [200, 90, 90], vec![]));
        let flyout = owned(win("viewer.exe", "", Rect { x: 560, y: 180, width: 300, height: 80 }, [90, 200, 90], vec![]));
        let dialog = owned(win("viewer.exe", "Save As", Rect { x: 700, y: 300, width: 300, height: 200 }, [230, 230, 120], vec![el("edit", "File name", 710, 400, 200, 24)]));
        let chat = win("chat.exe", "Private chat", Rect { x: 780, y: 60, width: 400, height: 640 }, [250, 250, 250], vec![]);
        let front: Vec<SimWindow> = match part { "bar" => vec![bar, main], "flyout" => vec![flyout, bar, main], "dialog" => vec![dialog, bar, main], _ => vec![main] };
        self.windows.splice(0..0, front.into_iter().chain([chat]));
    }

    /// Notepad's own Save As dialog, a file dialog that a Windows program shows for Notepad, and one it shows for Mail.
    pub fn show_file_dialogs(&mut self) {
        let mut dialog = |app: &str, title: &str, field: &str, owner: &str, y: i32| {
            let mut w = win(app, title, Rect { x: 20, y, width: 400, height: 60 }, [240, 240, 240], vec![el("edit", field, 25, y + 10, 300, 30)]);
            w.class = "#32770".into();
            w.owner = Some(super::Owner { app: owner.into(), class: String::new() });
            self.windows.insert(0, w);
        };
        dialog("notepad.exe", "Save As", "File name", "notepad.exe", 600);
        dialog("PickerHost.exe", "Save a copy", "Copy name", "notepad.exe", 670);
        dialog("PickerHost.exe", "Insert", "Attachment", "OUTLOOK.EXE", 735);
    }

    /// Puts the window of `app` with everything in it somewhere else.
    pub fn place(&mut self, app: &str, x: i32, y: i32) {
        if let Some(i) = self.windows.iter().position(|w| w.app.eq_ignore_ascii_case(app)) {
            self.put(i, x, y);
        }
    }

    /// Tests: a window whose elements nobody can read (`Some(0)`), as games and remote desktops have.
    pub fn set_tree(&mut self, app: &str, elements: Option<usize>) {
        if let Some(w) = self.windows.iter_mut().find(|w| w.app.eq_ignore_ascii_case(app)) {
            w.shown = elements;
        }
    }

    fn put(&mut self, index: usize, x: i32, y: i32) {
        let w = &mut self.windows[index];
        let (dx, dy) = (x - w.rect.x, y - w.rect.y);
        for r in std::iter::once(&mut w.rect).chain(w.elements.iter_mut().map(|e| &mut e.rect)) {
            (r.x, r.y) = (r.x + dx, r.y + dy);
        }
    }

    /// A screen is unplugged: as Windows does, its windows go to the primary one.
    pub fn unplug(&mut self, number: u32) {
        let gone: Vec<usize> = self.windows.iter().enumerate().filter(|(_, w)| screens::of_window(&self.monitors, w.rect).is_some_and(|m| m.number == number)).map(|(i, _)| i).collect();
        self.monitors.retain(|m| m.number != number);
        gone.into_iter().for_each(|i| self.put(i, 100, 100));
    }

    fn handler_of(&self, file: &str) -> String {
        let kind = if file.starts_with("https://") { "https".into() } else { format!(".{}", file.rsplit('.').next().unwrap_or("")) };
        super::open::Shell::handler(self, &kind).and_then(|p| p.rsplit('\\').next().map(str::to_string)).unwrap_or_else(|| "msedge.exe".into())
    }

    pub fn show_taskbar(&mut self) {
        let mut bar = win("explorer.exe", "", Rect { x: 0, y: 760, width: 1280, height: 40 }, [20, 20, 20], vec![el("button", "Start", 600, 765, 40, 30)]);
        bar.class = "Shell_TrayWnd".into();
        self.windows.insert(0, bar);
    }

    /// The user makes the windows of a program small.
    pub fn make_small(&mut self, app: &str) {
        let (small, rest) = std::mem::take(&mut self.windows).into_iter().partition(|w| w.app.eq_ignore_ascii_case(app));
        self.windows = rest;
        self.small.extend::<Vec<_>>(small);
    }
    fn open_small(&mut self, id: isize) {
        if let Some(i) = self.small.iter().position(|w| w.id == id) {
            let w = self.small.remove(i);
            self.windows.insert(0, w);
        }
    }

    pub fn close_front(&mut self) {
        self.windows.remove(0);
        self.focus = None;
    }

    fn event(&mut self) {
        self.clock.fetch_add(self.way.0, std::sync::atomic::Ordering::SeqCst);
        self.hand_comes();
        match self.popup.take() {
            Some((0, w)) => self.windows.insert(0, w),
            Some((n, w)) => self.popup = Some((n - 1, w)),
            None => {}
        }
    }

    /// The user clicked Allow in PKM, which runs in VS Code.
    pub fn show_vscode(&mut self) {
        self.windows.insert(0, win("Code.exe", "PKM - notes - Visual Studio Code", Rect { x: 0, y: 0, width: 1280, height: 760 }, [30, 30, 30], vec![el("edit", "Terminal", 10, 600, 900, 150)]));
    }

    /// It shows a small picture of itself first; the program itself comes with `show_console`.
    pub fn show_splash(&mut self) { self.windows.insert(0, win("cad.exe", "CAD", Rect { x: 400, y: 250, width: 480, height: 220 }, [40, 60, 90], Vec::new())); }
    /// A drawing program with a console in it.
    pub fn show_console(&mut self) {
        self.windows.insert(0, win("cad.exe", "Part - CAD", Rect { x: 100, y: 60, width: 900, height: 640 }, [240, 240, 240], vec![el("button", "Make a disc", 120, 100, 120, 30), el("edit", "Python Console", 120, 500, 800, 150)]));
        self.windows[0].elements[1].value = Some("Python 3.11\n>>> ".into());
    }

    pub fn show_password_dialog(&mut self) {
        let mut pwd = vec![el("edit", "Password", 470, 330, 340, 30), el("button", "Sign in", 690, 380, 120, 30)];
        pwd[0].password = true;
        self.windows.insert(0, win("msedge.exe", "Sign in to Contoso Billing", Rect { x: 450, y: 280, width: 380, height: 160 }, [255, 255, 255], pwd));
    }

    pub fn show_uac(&mut self) {
        let mut uac = win("consent.exe", "User Account Control", Rect { x: 440, y: 260, width: 400, height: 240 }, [30, 60, 120],
            vec![el("button", "Yes", 560, 450, 100, 30), el("button", "No", 680, 450, 100, 30)]);
        uac.elevated = true;
        self.windows.insert(0, uac);
    }

    #[cfg_attr(not(test), allow(dead_code))]
    pub fn element_center(&self, name: &str) -> Point {
        self.windows.iter().flat_map(|w| &w.elements).find(|e| e.name == name).map(|e| e.rect.center()).expect(name)
    }

    #[cfg_attr(not(test), allow(dead_code))]
    pub fn value_of(&self, name: &str) -> Option<String> {
        self.windows.iter().flat_map(|w| &w.elements).find(|e| e.name == name).and_then(|e| e.value.clone())
    }

    #[cfg_attr(not(test), allow(dead_code))]
    pub fn held(&self) -> Vec<String> {
        self.held_keys.iter().map(|k| format!("{k:?}")).chain(self.held_buttons.iter().map(|b| format!("{b:?}"))).collect()
    }

    fn top_at(&self, p: Point) -> Option<usize> {
        self.windows.iter().position(|w| w.rect.contains(p))
    }

    pub fn browser_page(&mut self, title: &str, rect: Rect) {
        self.windows.insert(0, win("browser.exe", title, rect, [240, 240, 240], Vec::new()));
    }

    /// The windows of a program are of one process.
    fn pid(app: &str) -> u32 {
        app.to_lowercase().bytes().fold(1000, |n, b| (n * 31 + b as u32) % 1_000_003) + 1000
    }

    fn info(w: &SimWindow) -> WindowInfo {
        WindowInfo { app: w.app.clone(), title: w.title.clone(), pid: Self::pid(&w.app), elevated: w.elevated, own: false,
            class: w.class.clone(), owner: w.owner.clone(), inner: None }
    }

    /// Asks a window, if it may be asked.
    fn ask(&self, w: &SimWindow) -> bool {
        let may = self.reads.may(&Self::info(w), || super::reads::web_class(&w.class));
        if may && !self.asked.borrow().contains(&w.title) {
            self.asked.borrow_mut().push(w.title.clone());
        }
        may
    }

    fn nodes_of(&self, w: &SimWindow) -> Vec<Node> {
        let focused = self.focus.clone();
        let mut nodes = vec![Node { element: Element { role: "window".into(), name: w.title.clone(), rect: w.rect, enabled: true, ..Default::default() }, parent: None }];
        let silent = w.app == super::basics::CALC && self.basics.as_ref().and_then(|b| b.calc.as_ref()).is_some_and(|c| c.silent());
        // A tip comes by itself, some time after the pointer.
        let live = self.solid.as_ref().filter(|_| w.app == super::solid::SOLID).map(|d| d.elements(w.rect));
        for e in live.as_ref().unwrap_or(&w.elements).iter().take(if silent { 0 } else { w.shown.unwrap_or(usize::MAX) }) {
            let mut e = e.clone();
            e.focused = focused.as_ref().is_some_and(|(t, n)| *t == w.title && *n == e.name);
            if e.automation_id.as_deref() == Some("CalculatorResults") { if let Some(n) = self.basics.as_ref().and_then(|b| b.calc.as_ref()).and_then(|c| c.sci.as_ref()).and_then(|s| s.comes()) { e.name = format!("Display is {n}") } }
            // As on Windows: a list of everything has only the beginning of a long text.
            if matches!(e.role.as_str(), "edit" | "document") { e.value = e.value.filter(|_| !self.basics.as_ref().is_some_and(|b| b.mute)).map(|v| v.chars().take(200).collect()) }
            if e.password {
                e.value = None;
            }
            // A named group holds what lies in it.
            let parent = nodes.iter().rposition(|n| n.element.role == "group" && n.element.rect.height < 200 && n.element.rect.contains(e.rect.center()) && e.role == "button" || matches!(n.element.role.as_str(), "list" | "tab") && e.role.ends_with(" item") && n.element.rect.contains(e.rect.center())).or(Some(0));
            nodes.push(Node { element: e, parent });
        }
        nodes.extend(self.littles_late(w).map(|element| Node { element, parent: Some(0) }));
        nodes
    }

    pub(super) fn held_buttons_none(&self) -> bool {
        self.held_buttons.is_empty()
    }

    /// In µs: a test's own clock when it has one.
    fn now(&self) -> u64 {
        match self.clock.load(std::sync::atomic::Ordering::SeqCst) {
            0 => super::now_ms() * 1000,
            t => t,
        }
    }

    /// The window of the test, in front.
    pub fn test_window(&mut self, at: Rect) -> super::hands::Place {
        self.windows.retain(|w| w.app != TEST_APP);
        let (canvas, field, button) = (Rect { height: at.height - 90, ..at }, Rect { y: at.y + at.height - 80, height: 70, width: at.width - 120, ..at }, Rect { x: at.x + at.width - 110, y: at.y + at.height - 80, width: 100, height: 30 });
        let w = win(TEST_APP, "Test of mouse and keyboard", at, [250, 250, 250], vec![el("edit", "Test text", field.x, field.y, field.width, field.height), el("button", "Test button", button.x, button.y, button.width, button.height)]);
        let id = w.id;
        self.windows.insert(0, w);
        self.focus = None;
        super::hands::Place { id, canvas, field, button }
    }

    pub fn test_text(&mut self, text: String) {
        if let Some(e) = self.windows.iter_mut().filter(|w| w.app == TEST_APP).flat_map(|w| &mut w.elements).find(|e| e.name == "Test text") {
            e.value = Some(text);
        }
    }

    /// The picture he took is a yellow disc on blue.
    pub fn easel_ask(&mut self, what: &Value) -> Value {
        use super::{art::Pic, easel::{Easel, Ink}, picture};
        let home = self.windows.iter().find(|w| w.app == TEST_APP).map(|w| w.rect).unwrap_or_default();
        let area = Rect { height: home.height - 90, ..home };
        let screen = |r: &Rect| Rect { x: r.x + area.x, y: r.y + area.y, ..*r };
        let numbers = |v: &Value| v.as_array().into_iter().flatten().filter_map(Value::as_i64).map(|n| n as i32).collect::<Vec<_>>();
        match what["op"].as_str().unwrap_or("") {
            "photo" => {
                self.photo = what["seed"].as_u64();
                json!({})
            }
            "keep" => {
                (self.photo, self.easel) = (None, None);
                json!({})
            }
            "room" => json!({ "area": [area.width, area.height], "scale": 1.0 }),
            "picked" => json!({ "state": "there" }),
            "cells" => {
                let ((w, h), cells) = picture::layout((area.width, area.height), 1.0, self.taken.as_ref().map_or(1.6, |p| p.w as f64 / p.h as f64), what["n"].as_u64().unwrap_or(1) as usize);
                let disc = |k: i32| { let (x, y) = (k % w - w / 2, k / w - h / 2); if x * x + y * y < h * h / 9 { [240, 200, 60] } else { [60, 90, 200] } };
                let pic = match self.photo.and_then(|seed| super::photo::photo(seed).ok()) {
                    Some(p) => p.scaled(w as usize, h as usize),
                    None if self.taken.is_some() => self.taken.as_ref().expect("looked at").scaled(w as usize, h as usize),
                    None => Pic::new(w as usize, h as usize, (0..w * h).map(disc).collect()),
                };
                self.boards = cells[1..].iter().map(screen).collect();
                let list = |r: &[Rect]| r.iter().map(|r| json!([r.x, r.y, r.width, r.height])).collect::<Vec<_>>();
                json!({ "size": [w, h], "picture": picture::packed(&pic), "cells": list(&cells), "boards": list(&self.boards), "places": list(&cells.iter().map(screen).collect::<Vec<_>>()) })
            }
            "easel" => {
                let palette = what["palette"].as_array().into_iter().flatten().map(|c| { let c = numbers(c); [c[0] as u8, c[1] as u8, c[2] as u8] }).collect();
                let strip = Rect { x: area.x, y: area.y + area.height + 10, width: area.width, height: 30 };
                // Several papers with one bar: one surface over all of them.
                let first = what["board"].as_u64().unwrap_or(0) as usize;
                let board = self.boards[first..].iter().take(what["papers"].as_u64().unwrap_or(1) as usize).skip(1).fold(self.boards[first], |a, b| { let (x, y) = (a.x.min(b.x), a.y.min(b.y)); Rect { x, y, width: (a.x + a.width).max(b.x + b.width) - x, height: (a.y + a.height).max(b.y + b.height) - y } });
                let e = Easel::new(board, strip, palette, numbers(&what["pens"]), Ink::from(what["ink"].as_u64().unwrap_or(0)));
                let tools: Vec<_> = e.tools.iter().map(|(r, _)| { let c = r.center(); [c.x, c.y] }).collect();
                self.easel = Some(e);
                json!({ "tools": tools, "strokes": 0 })
            }
            "count" => json!({ "strokes": self.easel.as_ref().map_or(0, |e| e.strokes), "points": self.easel.as_ref().map_or(0, |e| e.points) }),
            _ => json!({}),
        }
    }
    pub fn test_game(&mut self, ask: Option<&Value>) -> Value {
        let Some(ask) = ask else { return self.game.take().map(|(b, ..)| b.report()).unwrap_or_default() };
        if ask["over"] == true {
            return json!({ "over": self.game.as_ref().is_none_or(|g| g.0.over(self.now() / 1000)) });
        }
        let (n, t) = (|i: usize| ask["at"][i].as_i64().unwrap_or(0) as i32, self.now() / 1000);
        let at = Rect { x: n(0), y: n(1), width: n(2), height: n(3) };
        let board = super::games::game(ask, t);
        self.game = Some((board, at, Vec::new()));
        json!({ "began": t })
    }
    fn game_turn(&mut self) {
        let t = self.now() / 1000;
        if let Some((b, _, shown)) = self.game.as_mut() {
            *shown = b.scene(t);
            b.drawn(t);
        }
    }

    pub fn elsewhere(&mut self, on: bool) {
        self.windows.retain(|w| w.title != "Elsewhere");
        if on {
            self.windows.insert(0, win(TEST_APP, "Elsewhere", Rect { x: 0, y: 0, width: 60, height: 40 }, [200, 200, 200], Vec::new()));
        }
    }

    /// The window of the test writes down what comes to it: all of it while a button is held, else what is over it.
    fn reach(&mut self, kind: &str, dx: i32, dy: i32) {
        let front = self.windows.first().is_some_and(|w| w.app == TEST_APP);
        let over = self.top_at(self.cursor).is_some_and(|i| self.windows[i].app == TEST_APP);
        if !(over || front && (kind.starts_with("key") || !self.held_buttons.is_empty())) {
            return;
        }
        use super::keys::*;
        let button = |b| self.held_buttons.contains(&b) as u32;
        let key = |k: u16| self.held_keys.contains(&Key::Vk(k)) as u32;
        let flags = button(Button::Left) | button(Button::Right) << 1 | key(VK_SHIFT) << 2 | key(VK_CONTROL) << 3 | button(Button::Middle) << 4 | key(VK_MENU) << 5 | key(VK_SPACE) << 6;
        let (x, y) = if kind == "wheel" { (dx, dy) } else { (self.cursor.x, self.cursor.y) };
        self.reached.push(super::hands::Got { ms: super::now_ms(), kind: kind.into(), x, y, flags });
    }

    pub(super) fn put_text(&mut self, text: &str) {
        let all = std::mem::take(&mut self.selected);
        if let Some(e) = self.focused_mut() {
            if all {
                e.value = None;
            }
            e.value.get_or_insert_with(String::new).push_str(text);
        }
    }

    pub(super) fn focused_mut(&mut self) -> Option<&mut Element> {
        let (title, name) = self.focus.clone()?;
        self.windows.iter_mut().find(|w| w.title == title)?.elements.iter_mut().find(|e| e.name == name)
    }

    fn key_name(k: Key) -> String {
        use super::keys::*;
        match k {
            Key::Vk(VK_CONTROL) => "CTRL".into(),
            Key::Vk(VK_MENU) => "ALT".into(),
            Key::Vk(VK_SHIFT) => "SHIFT".into(),
            Key::Vk(VK_LWIN) => "WIN".into(),
            Key::Vk(VK_RETURN) => "ENTER".into(),
            Key::Vk(VK_DELETE) => "DELETE".into(),
            Key::Vk(VK_ESCAPE) => "ESC".into(),
            Key::Vk(VK_TAB) => "TAB".into(),
            Key::Vk(v) if (0x30..=0x5A).contains(&v) => (v as u8 as char).to_string(),
            Key::Vk(v) => format!("VK{v:02X}"),
            Key::Char(c) => c.to_string(),
        }
    }
}

impl SimDesktop {
    /// It hears now that the button went up a while ago; where the pointer has gone since, a line leads.
    fn hears(&mut self, p: Point) {
        let (Some((at, was)), Some((_, late)), now) = (self.let_go.take(), self.hears_late, self.now()) else { return };
        if let Some(e) = self.easel.as_mut() {
            e.up_at(if (at.elapsed().as_micros() as u64) < late { p } else { was }, now);
        }
    }
}
impl Desktop for SimDesktop {
    fn as_sim(&mut self) -> Option<&mut SimDesktop> {
        Some(self)
    }

    fn monitors(&self) -> Vec<Monitor> {
        self.monitors.clone()
    }

    fn page_area(&self, window: isize) -> Option<Rect> {
        self.windows.iter().find(|w| w.id == window).map(|w| Rect { y: w.rect.y + 80, height: w.rect.height - 80, ..w.rect })
    }

    fn front(&self) -> Option<Front> {
        let all = self.pieces();
        self.windows.first().map(|w| Front { id: w.id, rect: w.rect, area: super::pieces::area(&super::pieces::group(&all, w.id)), main: super::pieces::main(&all, w.id) })
    }

    fn version(&self, _app: &str) -> String {
        self.version.clone()
    }

    fn real_browsers(&self) -> Vec<u32> {
        self.windows.iter().filter(|w| self.marked.contains(&w.app)).map(|w| Self::info(w).pid).collect()
    }

    fn copy_picture(&mut self, dib: &[u8]) -> Result<(), String> {
        let n = |at: usize| i32::from_le_bytes(dib[at..at + 4].try_into().expect("four bytes"));
        // A process of its own copies: the picture itself goes nowhere here.
        if n(4) > 0 && n(8) > 0 && dib.len() > 40 { Ok(()) } else { Err("no picture".into()) }
    }

    fn text_of(&self, window: isize) -> String {
        self.over.iter().chain(&self.windows).find(|w| w.id == window).map(|w| w.title.clone()).unwrap_or_default()
    }

    fn pieces(&self) -> Vec<super::pieces::Piece> {
        let root = |w: &SimWindow| w.owner.as_ref().and_then(|_| self.windows.iter().find(|m| m.app == w.app && m.owner.is_none())).map_or(w.id, |m| m.id);
        self.over.iter().chain(&self.windows).map(|w| super::pieces::Piece { id: w.id, rect: w.rect, pid: Self::pid(&w.app), root: root(w), titled: !w.title.is_empty(), alone: w.owner.is_none() && !w.title.is_empty(), through: false, tip: w.class == "tip",
            usable: w.owner.is_some() || !self.windows.iter().any(|d| d.owner.is_some() && !d.title.is_empty() && root(d) == w.id) }).collect()
    }

    fn windows(&self) -> Vec<(isize, WindowInfo, Rect)> {
        self.over.iter().chain(&self.windows).map(|w| (w.id, Self::info(w), w.rect)).collect()
    }

    fn placed(&self, window: isize) -> Option<Placed> {
        let w = self.windows.iter().find(|w| w.id == window)?;
        Some(Placed { rect: w.rect, maximized: w.normal.is_some(), minimized: false, resizable: w.resizable })
    }

    fn set_place(&mut self, window: isize, to: Rect, size: bool) -> Result<Rect, String> {
        let i = self.windows.iter().position(|w| w.id == window).ok_or("no such window")?;
        if self.fixed.contains(&self.windows[i].app) {
            return Err("Windows does not let this window be moved".into());
        }
        let scale = |d: &Self, r: Rect| screens::of_window(&d.monitors, r).map_or(1.0, |m| m.scale);
        let before = scale(self, self.windows[i].rect);
        if self.windows[i].rect != to {
            self.log.push(format!("bring {} to {},{}", self.windows[i].app, to.x, to.y));
        }
        self.put(i, to.x, to.y);
        let w = &mut self.windows[i];
        if size && w.resizable {
            (w.rect.width, w.rect.height) = (to.width.max(w.least.0), to.height.max(w.least.1));
        }
        let factor = scale(self, self.windows[i].rect) / before;
        if self.own_size && factor != 1.0 && self.windows[i].resizable {
            let r = &mut self.windows[i].rect;
            (r.width, r.height) = ((r.width as f64 * factor) as i32, (r.height as f64 * factor) as i32);
        }
        Ok(self.windows[i].rect)
    }

    fn set_maximized(&mut self, window: isize, on: bool) -> Result<(), String> {
        let monitors = self.monitors.clone();
        let w = self.windows.iter_mut().find(|w| w.id == window).ok_or("no such window")?;
        match (on, w.normal) {
            (true, None) => {
                w.normal = Some(w.rect);
                w.rect = screens::of_window(&monitors, w.rect).map_or(w.rect, |m| m.work);
            }
            (false, Some(normal)) => {
                w.rect = normal;
                w.normal = None;
            }
            _ => {}
        }
        Ok(())
    }

    fn capture(&mut self, area: Rect) -> Result<Bgra, String> {
        self.looks.set(self.looks.get() + 1);
        self.clock.fetch_add(self.slow.1, std::sync::atomic::Ordering::SeqCst);
        self.canvas_rows();
        self.captured.push(area);
        // The first window of a store app was only there to begin with.
        if self.basics.as_mut().and_then(|b| b.calc.as_mut()).is_some_and(|c| self.windows.first().is_some_and(|w| w.app == super::basics::CALC) && std::mem::take(&mut c.swaps)) {
            self.windows[0].id = NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        }
        if self.game.is_some() && self.clock.load(std::sync::atomic::Ordering::SeqCst) > 0 {
            // Where a test has its own clock a picture takes 8 ms.
            self.clock.fetch_add(8000, std::sync::atomic::Ordering::SeqCst);
        }
        self.game_turn();
        if self.secure {
            return Err("secure-desktop: Windows shows a secure screen (sign-in, UAC or lock); PKM waits".into());
        }
        let (w, h) = (area.width as usize, area.height as usize);
        let mut data = vec![0u8; w * h * 4];
        for px in data.chunks_mut(4) {
            px.copy_from_slice(&[120, 70, 30, 255]);
        }
        let mut paint = |r: Rect, rgb: [u8; 3]| {
            let r = Rect { x: r.x - area.x, y: r.y - area.y, ..r };
            for y in r.y.max(0)..(r.y + r.height).min(h as i32) {
                for x in r.x.max(0)..(r.x + r.width).min(w as i32) {
                    let i = (y as usize * w + x as usize) * 4;
                    data[i..i + 4].copy_from_slice(&[rgb[2], rgb[1], rgb[0], 255]);
                }
            }
        };
        for win in self.windows.iter().rev() {
            paint(win.rect, win.color);
            for e in &win.elements {
                // Text shows as a bar whose length follows the value, so typing changes the frame.
                let len = e.value.as_ref().map_or(0, |v| v.chars().count() as i32 * 6).min(e.rect.width);
                paint(Rect { x: e.rect.x, y: e.rect.y, width: e.rect.width, height: 2 }, [180, 180, 180]);
                paint(Rect { x: e.rect.x + 2, y: e.rect.y + 6, width: len, height: 8 }, [20, 20, 20]);
            }
            self.viewer_paint(win.id, &mut paint);
            self.littles_paint(win, &mut paint);
            self.paper_paint(&win.app, win.rect, &mut paint);
            if let Some((_, r, dot)) = self.canvas_pixels().filter(|c| c.0 == win.id) {
                for (x, y) in (0..r.width).flat_map(|x| (0..r.height).map(move |y| (x, y))) {
                    paint(Rect { x: r.x + x, y: r.y + y, width: 1, height: 1 }, dot(x, y));
                }
            }
        }
        for (at, s) in self.game.iter().flat_map(|(_, at, shown)| shown.iter().map(move |s| (at, s))) {
            let (xs, ys) = (s.edge.iter().map(|p| p.x), s.edge.iter().map(|p| p.y));
            let (x, y) = (xs.clone().min().unwrap_or(0)..xs.max().unwrap_or(0) + 1, ys.clone().min().unwrap_or(0)..ys.max().unwrap_or(0) + 1);
            for p in y.flat_map(|y| x.clone().map(move |x| Point { x, y })).filter(|p| super::games::inside(&s.edge, *p)) {
                paint(Rect { x: at.x + p.x, y: at.y + p.y, width: 1, height: 1 }, s.colour);
            }
        }
        if let Some(e) = &self.easel {
            for (r, t) in &e.tools {
                if let super::easel::Tool::Colour(c) = t { paint(*r, e.palette[*c]) }
            }
            for (k, c) in e.paper.iter().enumerate() {
                paint(Rect { x: e.board.x + k as i32 % e.board.width, y: e.board.y + k as i32 / e.board.width, width: 1, height: 1 }, *c);
            }
        }
        if let Some(w) = &self.over {
            paint(w.rect, w.color);
        }
        if let Some(r) = self.moving {
            let n = self.looks.get() as u8;
            paint(r, [n.wrapping_mul(37), n.wrapping_mul(91), 40]);
        }
        std::thread::sleep(std::time::Duration::from_millis(self.delays.0 + self.delays.1 * (w * h) as u64 / 1_000_000));
        Ok(Bgra { width: w, height: h, data })
    }

    fn cursor(&self) -> Point {
        self.cursor
    }

    fn foreground(&self) -> WindowInfo {
        let mut w = self.windows.first().map(Self::info).unwrap_or_default();
        if w.title.is_empty() {
            w.title = self.windows.iter().find(|m| m.app == w.app && !m.title.is_empty() && m.owner.is_none()).map(|m| m.title.clone()).unwrap_or_default();
        }
        w
    }

    fn window_at(&self, p: Point) -> WindowInfo {
        self.top_at(p).map(|i| Self::info(&self.windows[i])).unwrap_or(WindowInfo { app: "explorer.exe".into(), title: "Desktop".into(), ..Default::default() })
    }

    fn reads(&self) -> &super::reads::Reads { &self.reads }

    fn may_ask_front(&self) -> bool {
        self.windows.first().is_none_or(|w| self.reads.may(&Self::info(w), || super::reads::web_class(&w.class)))
    }

    fn element_at(&self, p: Point) -> Option<Element> {
        let w = &self.windows[self.top_at(p)?];
        if !self.ask(w) {
            return None;
        }
        w.elements.iter().filter(|e| e.rect.contains(p) && (!self.dumb || e.name.is_empty())).last().cloned()
    }

    fn above(&self, p: Point) -> Vec<Element> {
        let Some(w) = self.top_at(p).map(|i| &self.windows[i]).filter(|w| self.ask(w) && !self.dumb) else { return Vec::new() };
        w.elements.iter().rev().filter(|e| e.rect.contains(p)).cloned().collect()
    }

    fn fingers(&mut self, all: &[super::fingers::Finger], _each: u64, stop: &dyn Fn() -> bool) -> Result<super::fingers::Sent, String> {
        use super::fingers::{flags, Sent};
        let mut sent = Sent { points: vec![0; all.len()], ..Default::default() };
        let mut down = vec![false; all.len()];
        for k in 0..all.iter().map(|f| f.way.len()).max().unwrap_or(0) {
            sent.stopped = stop();
            for (i, f) in all.iter().enumerate().take(self.hands) {
                let last = sent.stopped || k + 1 >= f.way.len();
                if !(down[i] || k == 0) { continue; }
                let p = f.way[k.min(f.way.len() - 1)];
                self.reached.push(super::hands::Got { ms: super::now_ms(), kind: "touch".into(), x: p.x, y: p.y, flags: flags(i as u32 + 3, k == 0, last) });
                (down[i], sent.points[i]) = (!last, k + 1);
            }
            sent.ms += 8;
            if sent.stopped { break; }
        }
        Ok(sent)
    }
    fn press_element(&mut self, at: Point, role: &str, name: &str, id: &str) -> Result<(), String> {
        let e = self.top_at(at).map(|i| &self.windows[i]).and_then(|w| w.elements.iter().find(|e| e.role == role && if name.is_empty() && id.is_empty() { e.rect.contains(at) } else if id.is_empty() { e.name == name } else { e.automation_id.as_deref() == Some(id) })).cloned().ok_or("it is not in the window")?;
        self.log.push(format!("by interface {}", e.name));
        let was = std::mem::replace(&mut self.cursor, e.rect.center());
        self.cad_click(&e.name);
        self.basics_click(&e.name);
        let here = self.cursor;
        self.solid_does(here, |d, p| d.click(p));
        self.cursor = was;
        Ok(())
    }

    fn focused(&self) -> Option<Element> {
        self.looks.set(self.looks.get() + 1);
        // Asked is the window in front, whichever it is.
        if !self.ask(self.windows.first()?) {
            return None;
        }
        let (title, name) = self.focus.clone()?;
        let mut e = self.windows.iter().find(|w| w.title == title)?.elements.iter().find(|e| e.name == name)?.clone();
        e.focused = true;
        Some(e)
    }

    fn field_text(&self) -> Option<String> {
        self.focused().filter(|e| !e.password && matches!(e.role.as_str(), "edit" | "document")).map(|e| { let v = e.value.unwrap_or_default(); let waits = self.queue.map_or(0, |q| self.free_at.saturating_sub(self.now()) / q.1) as usize; v.chars().take(v.chars().count().saturating_sub(waits)).collect() })
    }

    fn texts(&self) -> Option<Vec<super::Text>> {
        let w = self.windows.first().filter(|w| self.ask(w))?;
        let mute = self.basics.as_ref().is_some_and(|b| b.mute);
        Some(w.elements.iter().filter(|e| matches!(e.role.as_str(), "edit" | "document") && !e.password).map(|e| super::Text { role: e.role.clone(), name: e.name.clone(), rect: e.rect, text: (!mute).then(|| e.value.clone().unwrap_or_default()), look: Some("plain".into()), fixed: Some(e.name.ends_with("log")) }).collect())
    }

    fn text_runs(&self) -> Option<Vec<super::Run>> {
        self.windows.first().filter(|w| self.ask(w))?;
        self.written()
    }

    fn ui_tree(&self, max_nodes: usize, _depth: usize) -> Option<Vec<Node>> {
        self.looks.set(self.looks.get() + 1);
        let Some(w) = self.windows.first() else { return Some(Vec::new()) };
        if !self.ask(w) {
            return None;
        }
        let of = |w: &SimWindow| self.nodes_of(w);
        let ids = super::pieces::read(&self.pieces(), w.id);
        Some(super::pieces::joined(ids.iter().filter_map(|id| self.windows.iter().find(|w| w.id == *id)).filter(|w| self.ask(w)).filter(|w| !self.reads.is_mute(&Self::info(w))).map(|w| {
            // The main window is the one that takes long.
            let ms = if w.owner.is_none() { self.delays.2 } else { 0 };
            std::thread::sleep(std::time::Duration::from_millis(ms));
            let nodes = of(w);
            self.reads.took(&Self::info(w), ms, &nodes);
            nodes
        }).collect(), max_nodes))
    }

    fn tree_in(&self, windows: &[isize], max_nodes: usize, _depth: usize) -> Vec<Node> {
        super::pieces::joined(windows.iter().filter_map(|id| self.windows.iter().find(|w| w.id == *id)).filter(|w| self.ask(w)).map(|w| self.nodes_of(w)).collect(), max_nodes)
    }

    fn programs(&self) -> Vec<super::programs::Program> { self.programs.clone() }
    fn program_icon(&self, id: &str) -> Option<super::frame::Bgra> { (!id.contains("NoIcon")).then(|| super::frame::Bgra { width: 32, height: 32, data: [200, 120, 40, 255].repeat(32 * 32) }) }
    fn picture_file(&self) -> Box<dyn FnOnce() -> Option<String> + Send> { let p = self.picture.clone(); Box::new(move || p) }
    fn folder(&self, path: &str) -> Option<Vec<super::portable::Exe>> { self.folders.iter().find(|(f, _)| f.eq_ignore_ascii_case(path)).map(|(_, all)| all.clone()) }
    fn clipboard_picture(&self) -> Option<Vec<u8>> { self.clipboard.clone() }
    fn program_file(&self) -> Option<super::programs::Program> { self.programs.iter().find(|p| p.id.starts_with("C:")).cloned() }
    /// The version stands in the name of its folder here: `FreeCAD_26.3`.
    fn kin(&self, file: &str, pid: u32) -> bool { self.packs.as_ref().is_some_and(|(f, app, _)| file.to_lowercase().ends_with(&format!("\\{}", f.to_lowercase())) && Self::pid(app) == pid) }
    fn about_file(&self, path: &str) -> Option<Value> { if let Some((_, _, says)) = self.packs.as_ref().filter(|(f, ..)| path.to_lowercase().ends_with(&f.to_lowercase())) { return Some(json!({ "path": path, "says": says, "product": says, "version": "3.0.0.0", "maker": "Viewer Inc" })); } let v = path.split('_').nth(1)?.split(['-', '\\']).next()?; Some(json!({ "path": path, "version": format!("{v}.0.0"), "maker": "Nobody" })) }
    fn about(&self, pid: u32) -> Option<Value> {
        let w = self.windows.iter().find(|w| Self::pid(&w.app) == pid)?;
        if let Some((_, _, says)) = self.packs.as_ref().filter(|(_, app, _)| app.eq_ignore_ascii_case(&w.app)) { return Some(json!({ "exe": w.app, "says": says, "product": says, "version": "3.0.0.0", "maker": "Viewer Inc" })); }
        Some(json!({ "exe": w.app, "product": w.app.trim_end_matches(".exe"), "version": if self.version.is_empty() { "4.2.0.1" } else { self.version.as_str() }, "maker": "Nobody" }))
    }

    fn info_of(&self, window: isize) -> Option<WindowInfo> {
        if window == LID { return self.lid.map(|_| WindowInfo { app: "Pins.exe".into(), title: "A pinned picture".into(), ..WindowInfo::default() }); }
        self.windows().into_iter().find(|w| w.0 == window).map(|w| w.1)
    }
    fn root_at(&self, p: Point) -> isize {
        if self.lid.is_some_and(|r| r.contains(p)) { return LID; }
        self.top_at(p).map_or(0, |i| self.windows[i].id)
    }

    fn letters(&mut self, _k: Key) {
        self.ime_off = true;
    }
    fn letters_end(&mut self) {
        self.ime_off = false;
    }
    fn composes(&self) -> bool {
        self.ime && !self.ime_off
    }
    fn writes(&mut self, caps: Option<bool>, native: Option<bool>) -> (bool, Option<bool>) {
        let was = (self.caps, Some(self.ime));
        self.caps = caps.unwrap_or(self.caps);
        self.ime = native.unwrap_or(self.ime);
        was
    }
    fn taken(&self, keys: &[Key]) -> bool {
        self.owned.iter().any(|o| o == keys)
    }

    fn in_menu(&self) -> bool {
        self.canvas.as_ref().is_some_and(|c| c.menu && !c.modern)
    }

    fn pressed(&self) -> Vec<String> {
        self.held()
    }

    fn move_to(&mut self, p: Point) {
        self.event();
        self.cursor = p;
        let now = self.now();
        self.moves += 1;
        self.hears(p);
        // In no regular order, as it is in life.
        let merges = self.way.1 > 0 && (self.moves * 2_654_435_761) % (1 << 32) < (1u64 << 32) / self.way.1;
        if self.held_buttons.is_empty() || !merges && now - self.last_move >= self.loses.max(self.busy) {
            self.reach("move", 0, 0);
            if let (Some(e), false) = (self.easel.as_mut(), self.held_buttons.is_empty()) {
                e.moved(p);
            }
            self.canvas_move(p);
            self.paper_move(p);
            self.solid_does(p, |d, p| d.hover(p));
        } else {
            self.reach("merged", 0, 0);
        }
        self.viewer_move(p);
        self.last_move = now;
    }

    fn button(&mut self, b: Button, down: bool) {
        let name = match b { Button::Left => "left", Button::Right => "right", Button::Middle => "middle" };
        if down {
            self.clock.fetch_add(self.way.0 + self.slow.0, std::sync::atomic::Ordering::SeqCst);
            self.log.push(format!("press in {}", self.window_at(self.cursor).app));
            if self.lets_go.0 > 0 && !self.held_keys.is_empty() {
                self.lets_go.0 -= 1;
                self.held_keys.clear();
                if self.lets_go.1 {
                    self.reached.push(super::hands::Got { ms: super::now_ms(), kind: "keyup:32".into(), x: 0, y: 0, flags: super::hands::FOREIGN });
                }
            }
            self.held_buttons.push(b);
            self.canvas_down(self.cursor);
            self.paper_down(self.cursor);
            self.solid_does(self.cursor, |d, p| d.down(b, p));
            self.viewer_down(self.cursor);
            let now = self.now();
            if let Some(e) = self.easel.as_mut() {
                e.down_at(self.cursor, now);
            }
            self.game_turn();
            let (p, t) = (self.cursor, self.now() / 1000);
            if let Some((b, at, _)) = self.game.as_mut() {
                b.down(Point { x: p.x - at.x, y: p.y - at.y }, t);
            }
            let twice = b == Button::Left && self.clicked.is_some_and(|(p, at)| p == self.cursor && self.now() - at < 500_000);
            self.littles_down(self.cursor, twice);
            self.reach(&format!("{}:{name}", if twice { "double" } else { "down" }), 0, 0);
            return;
        }
        self.reach(&format!("up:{name}"), 0, 0);
        let now = self.now();
        if let Some(e) = self.easel.as_mut() {
            if self.hears_late.is_some_and(|(n, _)| e.strokes >= n) { self.let_go = Some((std::time::Instant::now(), self.cursor)) } else { e.up_at(self.cursor, now) }
        }
        self.canvas_up();
        self.paper_up();
        let at = self.cursor;
        self.solid_does(at, |d, p| { d.up(); if b == Button::Left { d.click(p) } });
        self.clicked = Some((self.cursor, self.now()));
        self.held_buttons.retain(|x| *x != b);
        self.log.push(format!("release in {}", self.window_at(self.cursor).app));
        self.event();
        let p = self.cursor;
        if b == Button::Left && self.viewer_up(p) {
            return;
        }
        if self.littles_up(b, p) {
            return;
        }
        let Some(i) = self.top_at(p) else { return };
        // A click brings the window to the front and focuses the element.
        let w = self.windows.remove(i);
        self.windows.insert(0, w);
        let there = |named: bool| self.windows[0].elements.iter().rev().find(|e| e.rect.contains(p) && (!named || !e.name.is_empty())).cloned();
        let target = there(true).or_else(|| there(false));
        if let Some(e) = target.filter(|e| self.canvas_click(&e.name)) {
            self.log.push(format!("click {}", e.name));
            if e.name == "Send" {
                self.log.push("sent".into());
                if let Some(n) = self.answers.as_mut() {
                    *n += 1;
                    let line = el("text", &format!("Message M-{n} was sent"), 330, 420, 300, 20);
                    if let Some(w) = self.windows.iter_mut().find(|w| w.app == "OUTLOOK.EXE") {
                        w.elements.retain(|e| !e.name.starts_with("Message M-"));
                        w.elements.push(line);
                    }
                }
            }
            // A menu leaves what is chosen in the text as it is.
            if e.role != "menu item" { self.selected = false }
            self.focus = Some((self.windows[0].title.clone(), e.name.clone()));
            if let (Some(d), true) = (self.deep.as_mut(), self.windows[0].app == super::deep::DEEP) {
                d.click(&e.name);
                self.deep_draw();
                return;
            }
            self.cad_click(&e.name);
            self.basics_click(&e.name);
        }
    }

    fn by_name(&mut self, p: Point, text: Option<&str>) -> Result<Option<String>, String> {
        let i = self.top_at(p).ok_or("nothing is there")?;
        let e = self.windows[i].elements.iter_mut().filter(|e| e.rect.contains(p)).last().ok_or("nothing with a name is there")?;
        self.log.push(format!("by name {}", e.name));
        if let Some(text) = text {
            if !matches!(e.role.as_str(), "edit" | "document") {
                return Err("it takes no text by its name".into());
            }
            e.value = Some(text.into());
            return Ok(e.value.clone());
        }
        // What a click there does, without the pointer.
        let was = std::mem::replace(&mut self.cursor, p);
        self.button(Button::Left, false);
        self.cursor = was;
        Ok(None)
    }

    fn wheel(&mut self, dx: i32, dy: i32) {
        self.reach("wheel", dx, dy);
        self.canvas_wheel(dy);
        self.viewer_wheel(dy);
        let at = self.cursor;
        self.solid_does(at, |d, p| d.wheel(p, dy));
        self.log.push(format!("wheel {dx} {dy} in {}", self.window_at(self.cursor).app));
    }

    fn key(&mut self, k: Key, down: bool) -> Result<(), String> {
        if down {
            self.log.push(format!("key in {}", self.foreground().app));
            self.event();
            if !self.held_keys.contains(&k) {
                self.held_keys.push(k);
            }
            if let (Key::Vk(v), false) = (k, self.owned.contains(&self.held_keys)) {
                self.reach(&format!("key:{}", if self.composes() && (0x30..=0x5A).contains(&v) { 229 } else { v }), 0, 0);
            }
            self.chord_logged = false;
            return Ok(());
        }
        if self.held_keys.contains(&k) {
            if !self.chord_logged {
                let chord: Vec<String> = self.held_keys.iter().map(|k| Self::key_name(*k)).collect();
                self.log.push(format!("keys {}", chord.join("+")));
                if self.basics.is_some() || self.littles.is_some() {
                    // As an editor does it.
                    match (chord.join("+").as_str(), self.selected) {
                        ("ENTER", _) if self.basics.is_some() => self.put_text("\n"),
                        ("DELETE" | "BACKSPACE" | "VK8", true) => { self.put_text(""); }
                        ("BACKSPACE" | "VK8", false) => if let Some(v) = self.focused_mut().and_then(|e| e.value.as_mut()) { v.pop(); },
                        _ => {}
                    }
                }
                self.selected = !self.stubborn && matches!(chord.join("+").as_str(), "CTRL+A" | "CTRL+SHIFT+VK23");
                if let Some(c) = self.canvas.as_mut().filter(|_| chord == ["ESC"]) {
                    c.menu = false;
                }
                self.viewer_keys(&chord.join("+"));
                self.basics_keys(&chord.join("+"));
                self.littles_after(&chord.join("+"));
                if chord.join("+") == "CTRL+Z" {
                    self.canvas_undo();
                }
                self.chord_logged = true;
            }
            self.held_keys.retain(|x| *x != k);
            if let Key::Vk(v) = k {
                self.reach(&format!("keyup:{v}"), 0, 0);
            }
        }
        Ok(())
    }

    fn text(&mut self, text: &str) {
        let n = text.chars().count();
        if let Some((most, us)) = self.queue {
            let now = self.now();
            if self.free_at.saturating_sub(now) / us >= most as u64 {
                return;
            }
            self.free_at = self.free_at.max(now) + us * n as u64;
        }
        if !self.basics_text(text) && !self.littles_text(text) {
            self.put_text(text);
        }
        self.littles_after("");
        self.log.push(format!("typed {n} characters"));
        self.log.push(format!("text in {}", self.foreground().app));
        self.event();
    }

    fn minimized(&self) -> Vec<(isize, WindowInfo)> {
        self.small.iter().map(|w| (w.id, Self::info(w))).collect()
    }

    fn put_above(&mut self, window: isize) {
        self.open_small(window);
        if let Some(i) = self.windows.iter().position(|w| w.id == window) {
            let w = self.windows.remove(i);
            self.windows.insert(0, w);
        }
    }

    fn put_behind(&mut self, window: isize) {
        if let Some(i) = self.windows.iter().position(|w| w.id == window).filter(|i| *i != 1) {
            let w = self.windows.remove(i);
            self.windows.insert(1.min(self.windows.len()), w);
        }
    }

    fn find_windows(&self, app: &str) -> Vec<(isize, WindowInfo)> {
        let needle = app.to_lowercase();
        self.windows.iter().enumerate().filter(|(_, w)| w.app.to_lowercase().trim_end_matches(".exe") == needle.trim_end_matches(".exe")
            || w.title.to_lowercase().contains(&needle)).map(|(_, w)| (w.id, Self::info(w))).collect()
    }

    /// A new window opens, not in front (Windows often leaves that to the user), on the first screen.
    fn start(&mut self, file: &str, argument: Option<&str>) -> Result<(), String> {
        let name = |p: &str| p.trim_matches('"').rsplit(['\\', '/']).next().unwrap_or("").to_string();
        self.log.push(format!("start {} {}", name(file), argument.unwrap_or("")).trim_end().into());
        // An entry of the list, as Windows starts it.
        let entry = file.strip_prefix("shell:AppsFolder\\").and_then(|id| self.programs.iter().find(|p| p.id == id)).map(|p| p.exe.clone());
        let file = entry.as_deref().unwrap_or(file);
        let is_app = file.to_lowercase().ends_with(".exe");
        let app = if is_app { name(file) } else { self.handler_of(file) };
        if let Some((f, inner, _)) = self.packs.clone().filter(|(f, ..)| f.eq_ignore_ascii_case(&app)) {
            // It shows the model's name in its title.
            if !self.basics_start(&inner) { self.windows.insert(0, win(&inner, &format!("{} - {inner}", f.trim_end_matches(".exe")), Rect { x: 120, y: 90, width: 900, height: 560 }, [255, 255, 255], vec![el("button", "Turn", 140, 120, 80, 30)])); }
            return Ok(());
        }
        if self.deep.is_some() && app.eq_ignore_ascii_case(super::deep::DEEP) {
            self.deep_window();
            return Ok(());
        }
        if self.solid.is_some() && app.eq_ignore_ascii_case(super::solid::SOLID) {
            self.solid_window();
            return Ok(());
        }
        if self.basics_start(&app) {
            return Ok(());
        }
        if self.cad_start(&app) {
            return Ok(());
        }
        if self.splash {
            self.show_splash();
            return Ok(());
        }
        let page = argument.map(|a| name(a.split("window ").last().unwrap_or(a))).unwrap_or_else(|| if is_app { "New".into() } else { name(file) });
        let mut w = win(&app, &format!("{page} - {}", app.trim_end_matches(".exe")), Rect { x: 120, y: 90, width: 900, height: 560 }, [255, 255, 255], vec![el("edit", "Address", 130, 100, 700, 28), el("button", "Continue", 140, 300, 120, 30), el("edit", "Name", 140, 240, 300, 28), el("check box", "Remember me", 140, 340, 200, 24)]);
        w.elements[0].value = Some(argument.unwrap_or(file).into());
        if app.eq_ignore_ascii_case("explorer.exe") { w.class = "CabinetWClass".into(); }
        self.windows.insert(1.min(self.windows.len()), w);
        if let Some(p) = self.opens_at {
            self.put(1.min(self.windows.len() - 1), p.x, p.y);
        }
        Ok(())
    }

    fn show_page(&mut self, windows: &[isize], page: &str, title: &str) -> Option<isize> {
        let i = self.pages.iter().position(|(at, name, shows)| super::open::same_page(at, page) && (*shows || !title.is_empty() && name == title))?;
        let window = windows.first().copied()?;
        self.pages.iter_mut().for_each(|p| p.2 = false);
        self.pages[i].2 = true;
        self.log.push(format!("tab {}", self.pages[i].1));
        Some(window)
    }

    fn close_folder(&mut self, window: isize) -> Result<(), String> {
        let i = self.windows.iter().position(|w| w.id == window && super::folders::is_folder(&Self::info(w))).ok_or("no folder window")?;
        let w = self.windows.remove(i);
        self.log.push(format!("close {}", w.title));
        Ok(())
    }

    fn raise(&mut self, window: isize) -> Result<(), String> {
        self.open_small(window);
        let i = self.windows.iter().position(|w| w.id == window).ok_or("no such window")?;
        if self.stuck {
            return Err("Windows did not bring it to the front".into());
        }
        let w = self.windows.remove(i);
        self.log.push(format!("focus {}", w.title));
        self.windows.insert(0, w);
        Ok(())
    }
}

/// What Windows' list says on the fake computer.
fn installed() -> Vec<super::programs::Program> {
    [("Microsoft.Paint_8wekyb3d8bbwe!App", "Paint", "mspaint.exe", ""), ("Microsoft.WindowsNotepad_8wekyb3d8bbwe!App", "Notepad", "Notepad.exe", ""), ("Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", "Calculator", "CalculatorApp.exe", ""),
        ("MSEdge", "Microsoft Edge", "msedge.exe", r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"), ("Microsoft.Office.WINWORD.EXE.15", "Word", "WINWORD.EXE", r"C:\Program Files\Microsoft Office\root\Office16\WINWORD.EXE"),
        ("Microsoft.Office.EXCEL.EXE.15", "Excel", "EXCEL.EXE", r"C:\Program Files\Microsoft Office\root\Office16\EXCEL.EXE"), ("Microsoft.Windows.Explorer", "File Explorer", "explorer.exe", r"C:\Windows\explorer.exe"),
        ("Microsoft.VisualStudioCode", "Visual Studio Code", "Code.exe", r"C:\Program Files\Microsoft VS Code\Code.exe"), ("Microsoft.Windows.RegistryEditor", "Registry Editor", "regedit.exe", r"C:\Windows\regedit.exe"), ("Made.Up.Deep", "Deep", "Deep.exe", r"C:\Program Files\Deep\Deep.exe"), ("Made.Up.Solid", "Solid", "Solid.exe", r"C:\Program Files\Solid\Solid.exe")]
        .map(|(id, name, exe, path)| super::programs::Program { id: id.into(), name: name.into(), exe: exe.into(), path: path.into(), store: path.is_empty() }).to_vec()
}

impl super::open::Shell for SimDesktop {
    fn program(&self, exe: &str) -> Option<String> {
        Some(match exe {
            "msedge.exe" => r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe".into(),
            "notepad.exe" => r"C:\Windows\System32\notepad.exe".into(),
            "explorer.exe" => r"C:\Windows\explorer.exe".into(),
            "calc.exe" => r"C:\Windows\System32\calc.exe".into(),
            "deep.exe" => r"C:\Program Files\Deep\Deep.exe".into(),
            "solid.exe" => r"C:\Program Files\Solid\Solid.exe".into(),
            "mspaint.exe" => r"C:\Program Files\WindowsApps\Paint\mspaint.exe".into(),
            "code.exe" => r"C:\Program Files\Microsoft VS Code\Code.exe".into(),
            _ => return None,
        })
    }
    fn handler(&self, kind: &str) -> Option<String> {
        self.program(match kind { "https" | ".html" => "msedge.exe", ".txt" => "notepad.exe", _ => "" })
    }
    fn is_folder(&self, path: &str) -> Option<bool> {
        (!path.contains("missing")).then(|| path.ends_with("Documents"))
    }
    fn installed(&self, path: &str) -> bool {
        path.starts_with(r"C:\Windows\") || path.starts_with(r"C:\Program Files") || path.contains(r"\AppData\Local\Programs\")
    }
}
