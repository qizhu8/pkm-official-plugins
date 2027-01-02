//! Platform-neutral parts of the desktop helper: geometry, keys, cursor motion, frames, input guards, block rules, the
//! backend trait and the action engine. Unit-tested on every platform; the Windows backend (`win`) and the scripted
//! fake desktop (`sim`) implement `Desktop`.

pub mod rows;
#[cfg(any(test, not(windows)))]
pub mod solid;
pub mod apart;
pub mod art;
#[cfg(any(test, feature = "fake"))]
pub mod atelier;
#[cfg(any(test, feature = "fake"))]
pub mod basics;
pub mod batch;
#[cfg(any(test, feature = "fake"))]
pub mod calc11;
#[cfg(any(test, feature = "fake"))]
pub mod calcsci;
#[cfg(any(test, feature = "fake"))]
pub mod deep;
#[cfg(any(test, feature = "fake"))]
pub mod note11;
#[cfg(any(test, feature = "fake"))]
pub mod paint11;
#[cfg(any(test, feature = "fake"))]
pub mod cad;
#[cfg(any(test, feature = "fake"))]
pub mod canvas;
pub mod console;
pub mod his;
pub mod cover;
pub mod drawings;
pub mod easel;
pub mod four;
pub mod parts;
pub mod turns;
pub mod fingers;
pub mod engine;
pub mod faults;
pub mod figures;
pub mod folders;
pub mod frame;
pub mod games;
pub mod guard;
pub mod hands;
pub mod held;
#[cfg_attr(not(windows), allow(dead_code))]
pub mod icons;
pub mod ink;
pub mod keys;
#[cfg(any(test, feature = "fake"))]
pub mod littles;
#[cfg_attr(not(windows), allow(dead_code))]
pub mod mark;
pub mod corners;
pub mod pencil;
pub mod motion;
pub mod open;
pub mod packet;
// Only the Windows backend draws.
#[cfg_attr(not(windows), allow(dead_code))]
pub mod overlay;
#[cfg_attr(not(windows), allow(dead_code))]
pub mod panel;
pub mod paint;
pub mod paper;
pub mod photo;
pub mod picture;
pub mod pieces;
pub mod placement;
pub mod policy;
pub mod portable;
pub mod programs;
pub mod pops;
pub mod reads;
pub mod report;
pub mod screens;
pub mod show;
#[cfg(any(test, feature = "fake"))]
pub mod sim;
pub mod still;
pub mod stretch;
pub mod regions;
pub mod styles;
pub mod inks;
pub mod marks;
pub mod survey;
pub mod teams;
pub mod tongues;
#[cfg(any(test, feature = "fake"))]
pub mod teams_sim;
#[cfg_attr(not(windows), allow(dead_code))]
pub mod tree;
pub mod unseen;
pub mod user;
pub mod ways;
#[cfg(any(test, feature = "fake"))]
pub mod viewer;

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Default)]
pub struct Point {
    pub x: i32,
    pub y: i32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Default)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

impl Rect {
    pub fn contains(&self, p: Point) -> bool {
        p.x >= self.x && p.y >= self.y && p.x < self.x + self.width && p.y < self.y + self.height
    }
    pub fn center(&self) -> Point {
        Point { x: self.x + self.width / 2, y: self.y + self.height / 2 }
    }
    pub fn intersect(&self, o: Rect) -> Option<Rect> {
        let (x, y) = (self.x.max(o.x), self.y.max(o.y));
        let (width, height) = ((self.x + self.width).min(o.x + o.width) - x, (self.y + self.height).min(o.y + o.height) - y);
        (width > 0 && height > 0).then_some(Rect { x, y, width, height })
    }
    pub fn union(&self, o: Rect) -> Rect {
        let (x, y) = (self.x.min(o.x), self.y.min(o.y));
        Rect { x, y, width: (self.x + self.width).max(o.x + o.width) - x, height: (self.y + self.height).max(o.y + o.height) - y }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Button {
    Left,
    Right,
    Middle,
}

impl Button {
    pub fn parse(name: Option<&str>) -> Option<Button> {
        match name.unwrap_or("left") {
            "left" => Some(Button::Left),
            "right" => Some(Button::Right),
            "middle" => Some(Button::Middle),
            _ => None,
        }
    }
}

/// A top-level window (the one at a point, or the foreground one).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct WindowInfo {
    /// Executable file name, e.g. `OUTLOOK.EXE`.
    pub app: String,
    pub title: String,
    pub pid: u32,
    /// Runs elevated (admin) while this helper does not: Windows refuses our input there anyway.
    pub elevated: bool,
    /// One of this helper's own overlay windows.
    #[serde(rename = "self")]
    pub own: bool,
    /// Window class: tells File Explorer's windows from the taskbar and the desktop, which are explorer.exe too.
    #[serde(skip)]
    pub class: String,
    /// The window this one belongs to (a dialog's app), if any.
    #[serde(skip)]
    pub owner: Option<Owner>,
    /// Executable of the child window that gets the input, when that is another program (embedded content).
    #[serde(skip)]
    pub inner: Option<String>,
}

/// The outermost owner of a window.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Owner {
    pub app: String,
    pub class: String,
}

/// An accessibility element (UI Automation on Windows).
#[derive(Debug, Clone, Default, Serialize)]
pub struct Element {
    pub role: String,
    pub name: String,
    pub rect: Rect,
    pub enabled: bool,
    pub focused: bool,
    pub password: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
    /// `on`, `off`, `mixed`, `selected`, `expanded`, `collapsed`: what a picture would show.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub state: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none", rename = "automationId")]
    pub automation_id: Option<String>,
    /// Something can be opened from it, whatever else its state says: a chosen button may have a list as well.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub opens: bool,
}

/// On a button, or around one; never what is pressed itself.
pub fn is_decor(role: &str) -> bool {
    matches!(role, "image" | "text" | "group" | "pane" | "custom" | "")
}

/// What stands in a field or a text, for PKM itself.
#[derive(Debug, Clone)]
pub struct Text {
    pub role: String,
    pub name: String,
    pub rect: Rect,
    /// None: it does not tell what is in it.
    pub text: Option<String>,
    /// Nobody can write in it: what the program says, not what the user wrote. None: it does not tell.
    pub fixed: Option<bool>,
    /// How its letters look, when all of them look the same; None: they differ, or it does not tell.
    pub look: Option<String>,
}

/// A piece of a text whose letters all look the same. None: it does not tell.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Run {
    pub text: String,
    pub size: Option<f64>,
    pub bold: Option<bool>,
    pub italic: Option<bool>,
    /// "heading", "item", or what else its style is called.
    pub style: Option<String>,
}

/// One node of a UI tree snapshot: an element and its parent's index.
#[derive(Debug, Clone, Serialize)]
pub struct Node {
    #[serde(flatten)]
    pub element: Element,
    pub parent: Option<usize>,
}

/// The window in front.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Front {
    pub id: isize,
    pub rect: Rect,
    /// With everything else of its program that is on the screen: bars, menus, lists, dialogs (`pieces::group`).
    pub area: Rect,
    /// The window all of these belong to.
    pub main: isize,
}


/// The desktop: what the engine needs from a platform. Coordinates are screen pixels (physical, virtual-screen space).
pub trait Desktop: Send + open::Shell {
    /// The screens there are now (`screens::numbered`); none while all are off.
    fn monitors(&self) -> Vec<screens::Monitor>;
    /// A part of the virtual desktop as top-down BGRA; the agent's screen is the only one ever asked for.
    fn capture(&mut self, area: Rect) -> Result<frame::Bgra, String>;
    /// Pictures of `area`, `pause` ms apart, until `enough`; the last one. The overlay is left out once for all of them.
    /// While it is on, PKM's own windows stay out of pictures: for whoever takes one after the other, as leaving them out takes some frames each time.
    fn leave_out(&mut self, _on: bool) {}
    /// How often in a second the screen at this place is drawn.
    fn refresh(&self, _p: Point) -> u32 {
        60
    }
    fn capture_until(&mut self, area: Rect, pause: u64, enough: &mut dyn FnMut(&frame::Bgra) -> bool) -> Result<frame::Bgra, String> {
        loop {
            let shot = self.capture(area)?;
            if enough(&shot) {
                return Ok(shot);
            }
            std::thread::sleep(std::time::Duration::from_millis(pause));
        }
    }
    fn front(&self) -> Option<Front>;
    /// Every window of these processes on the screen, also menus and those without a title.
    fn areas(&self, pids: &[u32]) -> Vec<Rect> {
        self.windows().into_iter().filter(|(_, w, _)| pids.contains(&w.pid)).map(|(.., r)| r).collect()
    }
    /// The processes of browsers on the screen that Real Browser started.
    fn real_browsers(&self) -> Vec<u32>;
    /// The open windows, front to back.
    fn windows(&self) -> Vec<(isize, WindowInfo, Rect)>;
    /// Also of one without a title, which is in no list.
    fn info_of(&self, window: isize) -> Option<WindowInfo> { self.windows().into_iter().find(|w| w.0 == window).map(|w| w.1) }
    /// Which version of this program is open: four numbers, or nothing when it says none.
    fn version(&self, _app: &str) -> String {
        String::new()
    }
    /// Everything on the screens that is a window, also without a title, front first.
    fn pieces(&self) -> Vec<pieces::Piece>;
    /// The title of one of them, or the text of a tip.
    fn text_of(&self, window: isize) -> String;
    /// Into the clipboard, after the user clicked *Copy*: a picture as a DIB.
    fn copy_picture(&mut self, dib: &[u8]) -> Result<(), String>;
    /// How a window is on the screen now.
    fn placed(&self, window: isize) -> Option<placement::Placed>;
    /// Puts a window that is not maximized at `to` and says where it is then. Nothing is activated; `size`: it can take another one.
    fn set_place(&mut self, window: isize, to: Rect, size: bool) -> Result<Rect, String>;
    fn set_maximized(&mut self, window: isize, on: bool) -> Result<(), String>;
    /// The pointer arrived at `p`: exactly there, before a button is pressed.
    fn settle(&mut self, _p: Point) {}
    fn cursor(&self) -> Point;
    fn foreground(&self) -> WindowInfo;
    fn window_at(&self, p: Point) -> WindowInfo;
    /// Which windows may be asked for what is in them; the three below ask it first.
    fn reads(&self) -> &reads::Reads;
    /// The task is over: nothing is asked any more, and what asking needs is let go, although the result stays on the screen.
    fn stops_reading(&self) {
        self.reads().end();
    }
    /// Whether the window in front may be asked.
    fn may_ask_front(&self) -> bool;
    /// The processes that have a window, also a hidden or minimized one.
    fn with_windows(&self) -> Vec<u32> {
        self.windows().into_iter().map(|(_, w, _)| w.pid).collect()
    }
    fn element_at(&self, p: Point) -> Option<Element>;
    /// What is at a point, from the inside to the outside, with what it stands in: a button often has a picture without a name on it.
    fn above(&self, p: Point) -> Vec<Element> {
        self.element_at(p).into_iter().collect()
    }
    /// Uses a thing of the window at a point by the program's own interface, found by its kind and its id or name: no pointer.
    fn press_element(&mut self, _at: Point, _role: &str, _name: &str, _id: &str) -> Result<(), String> {
        Err("not possible here".into())
    }
    fn focused(&self) -> Option<Element>;
    /// All that stands in the field that gets the keys. None: a password, or it does not tell.
    fn field_text(&self) -> Option<String>;
    /// Every field and text of the window in front, whole. None: not asked, or nobody can say.
    fn texts(&self) -> Option<Vec<Text>> {
        None
    }
    /// The largest text of the window in front, piece by piece as it looks. None: not asked, or it does not tell.
    fn text_runs(&self) -> Option<Vec<Run>> {
        None
    }
    /// None: the window in front is no window of the task and was not asked.
    fn ui_tree(&self, max_nodes: usize, depth: usize) -> Option<Vec<Node>>;
    /// What is in these windows, the first one first (core/show.rs). Only those that may be asked.
    fn tree_in(&self, _windows: &[isize], _max_nodes: usize, _depth: usize) -> Vec<Node> {
        Vec::new()
    }
    /// What a program says of itself: `{exe, product, version, maker}`.
    /// Whether this process is what that program file started to show itself: a file that packs a viewer with a model.
    fn kin(&self, _file: &str, _pid: u32) -> bool { false }
    fn about_file(&self, _path: &str) -> Option<serde_json::Value> { None }
    fn about(&self, _pid: u32) -> Option<serde_json::Value> {
        None
    }
    /// The programs of this computer, as Windows lists them.
    fn programs(&self) -> Vec<programs::Program> { Vec::new() }
    /// Its icon.
    fn program_icon(&self, _id: &str) -> Option<frame::Bgra> { None }
    /// He picks a picture, in a window of Windows.
    /// What asks him, to be called when nothing is locked: he takes his time.
    fn picture_file(&self) -> Box<dyn FnOnce() -> Option<String> + Send> { Box::new(|| None) }
    /// The picture he copied last, as the clipboard has it (CF_DIB). Only after he clicked that it shall be taken from there.
    /// The program in front shows that it works (the busy pointer over its window), or does not answer.
    fn at_work(&self) -> bool { false }
    /// Rises with every change of the clipboard; what is in it is not read.
    fn clips(&self) -> u64 { 0 }
    fn clipboard_picture(&self) -> Option<Vec<u8>> { None }
    /// He picks one as a file, in a window of Windows.
    fn program_file(&self) -> Option<programs::Program> { None }
    /// The programs in this folder; None: there is none.
    fn folder(&self, path: &str) -> Option<Vec<portable::Exe>> { let p = std::path::Path::new(path); p.is_dir().then(|| portable::list(p)) }
    /// The outermost window at a point: only its number, which is quick.
    fn root_at(&self, p: Point) -> isize;
    /// A way that may leave the user's pointer and the window in front alone: `pen`, `touch` and `messages` along `points`, `element`
    /// (the one at `at` is invoked) or `field` (the one at `at` gets the text `hands::QUIET`).
    fn quietly(&mut self, way: &str, _window: isize, _points: &[Point], _at: Rect) -> Result<(), String> {
        Err(format!("{way} is not possible here"))
    }
    /// Several fingers of Windows' own making at the same moment, a step for all of them every `each` ms. One whose place is no longer in its window is lifted, and all of
    /// them are when `stop` says so or anything goes wrong: none stays down.
    fn fingers(&mut self, _all: &[fingers::Finger], _each: u64, _stop: &dyn Fn() -> bool) -> Result<fingers::Sent, String> {
        Err("several fingers are not possible here".into())
    }
    /// A menu is open in the window in front: the next click would only close it.
    fn in_menu(&self) -> bool {
        false
    }
    /// The keys and buttons that are down now, whoever pressed them.
    fn pressed(&self) -> Vec<String> {
        Vec::new()
    }
    /// Before a key that stands for itself: an input method that would make a word of it (Chinese, Japanese) is off until `letters_end`.
    fn letters(&mut self, _k: keys::Key) {}
    fn letters_end(&mut self) {}
    /// Whether an input method would take a letter now; and whether another program owns this shortcut.
    fn composes(&self) -> bool {
        false
    }
    /// Caps Lock, and whether the input method writes its own language: set where given. What they were; `None`: no input method here.
    fn writes(&mut self, _caps: Option<bool>, _native: Option<bool>) -> (bool, Option<bool>) {
        (false, None)
    }
    fn taken(&self, _keys: &[keys::Key]) -> bool {
        false
    }
    fn move_to(&mut self, p: Point);
    /// A dot, or a line from one point to the other, with the left button: at once, where that loses nothing.
    fn dash(&mut self, from: Point, to: Option<Point>) {
        self.move_to(from);
        self.button(Button::Left, true);
        if let Some(to) = to {
            self.move_to(to);
        }
        self.button(Button::Left, false);
    }
    fn button(&mut self, b: Button, down: bool);
    fn wheel(&mut self, dx: i32, dy: i32);
    /// Presses what is at `p`, or writes `text` into it, by its name in Windows: without pointer and keys. What stands there then, if it says.
    fn by_name(&mut self, _p: Point, _text: Option<&str>) -> Result<Option<String>, String> {
        Err("this desktop knows no names".into())
    }
    fn key(&mut self, k: keys::Key, down: bool) -> Result<(), String>;
    fn text(&mut self, text: &str);
    /// The open windows of `app` (exe name or title words), front to back, each with a handle for `raise`.
    fn find_windows(&self, app: &str) -> Vec<(isize, WindowInfo)>;
    /// The minimized windows of a program.
    fn small_windows(&self, _pid: u32) -> Vec<isize> {
        Vec::new()
    }
    /// All windows that are made small, with a title.
    fn minimized(&self) -> Vec<(isize, WindowInfo)> {
        Vec::new()
    }
    /// Shows a window above the others, also one that was made small. Nothing is activated.
    fn put_above(&mut self, _window: isize) {}
    /// Where a browser's window shows its page, without tabs and address.
    fn page_area(&self, _window: isize) -> Option<Rect> {
        None
    }
    /// Puts a window right behind the one in front. Nothing is activated.
    fn put_behind(&mut self, _window: isize) {}
    /// Bring a window of `find_windows` or `windows` to the front.
    fn raise(&mut self, window: isize) -> Result<(), String>;
    /// Asks a folder window to close, as its own X does.
    fn close_folder(&mut self, _window: isize) -> Result<(), String> {
        Err("not possible here".into())
    }
    /// Let Windows start a program or open a file or address (`open::decide` said yes).
    fn start(&mut self, file: &str, argument: Option<&str>) -> Result<(), String>;
    /// Brings the tab with this page to the front in one of these browser windows: the one that shows it, or the one with
    /// that `title` (empty: not known). Which window; none has it.
    fn show_page(&mut self, windows: &[isize], page: &str, title: &str) -> Option<isize>;
    /// The scripted fake desktop behind this one, if it is that (test scenes).
    #[cfg(any(test, feature = "fake"))]
    fn as_sim(&mut self) -> Option<&mut sim::SimDesktop> {
        None
    }
}

/// Milliseconds since the Unix epoch.
pub fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}
