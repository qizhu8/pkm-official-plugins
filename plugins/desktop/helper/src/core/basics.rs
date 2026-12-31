//! Calculator, Notepad and Paint of Windows 11 on the fake desktop, as far as a task meets them: the calculator's program is not the one that is
//! started, Notepad has tabs (one of them is the user's), and Paint's paper has no name, lies somewhere in a grey field and is not what a click
//! reaches while one of its menus is open.

use super::sim::{el, win, SimDesktop};
use super::{Point, Rect};

pub const CALC: &str = "CalculatorApp.exe";
const NOTE: &str = "Notepad.exe";
const PAINT: &str = "mspaint.exe";
pub(super) const PAPER: Rect = Rect { x: 96, y: 170, width: 640, height: 340 };
const TOOLS: [&str; 7] = ["Select", "Pencil", "Fill", "Text", "Eraser", "Color picker", "Magnifier"];

pub struct Basics {
    /// Notepad as before Windows 11: one text in a window and no tabs. Or it comes up with the text of the last time.
    pub single: bool,
    pub restores: bool,
    /// Its keys make no new tab, only the button beside the last one does.
    pub nokeys: bool,
    /// Its texts do not say what is in them.
    pub mute: bool,
    pub inked: bool,
    pub blank: bool,
    /// Paint with the control tree of the real one (core/paint11.rs).
    pub real: Option<super::paint11::Real>,
    /// Calculator as Windows 11 has it (core/calc11.rs).
    pub calc: Option<super::calc11::Calc>,
    pub note: Option<super::note11::Note>,
    sum: (String, String, char),
    fresh: bool,
    display: String,
    /// Title, text; the first one is his.
    pub tabs: Vec<(String, String)>,
    tab: usize,
    asks: bool,
    pub paper: Vec<[u8; 3]>,
    /// The papers of the windows of Paint that were there before the one in front.
    pub papers: Vec<Vec<[u8; 3]>>,
    pub history: Vec<Vec<[u8; 3]>>,
    pub tool: String,
    pub colour: [u8; 3],
    last: Option<Point>,
    menu: bool,
    /// Notepad loses this character: as an editor that corrects what is typed.
    pub loses: Option<char>,
    /// Undone, to be done again.
    future: Vec<Vec<[u8; 3]>>,
    notes: (Vec<String>, Vec<String>),
    /// What is typed in one go is taken back in one go.
    typing: bool,
    /// A button of Paint has another name than it had: (was, is).
    pub renamed: Option<(String, String)>,
    /// After so many more clicks Paint shows a tip nobody asked for; 0: it is there.
    pub tip: Option<usize>,
    from: Option<Point>,
    /// Paint's tools have other names here.
    pub nameless: bool,
}

impl SimDesktop {
    /// VS Code is in front, his Notepad is open; the others are started.
    pub fn show_basics(&mut self, loses: Option<char>, nameless: bool) {
        self.windows.clear();
        self.basics = Some(Basics { single: false, restores: false, nokeys: false, mute: false, inked: false, blank: false, papers: Vec::new(), real: None, calc: None, note: None, sum: Default::default(), fresh: true, display: "0".into(), tabs: vec![("mine.txt".into(), "my own words".into())], tab: 0, asks: false, paper: vec![[255; 3]; (PAPER.width * PAPER.height) as usize],
            history: Vec::new(), tool: "Brushes".into(), colour: [0; 3], last: None, menu: false, loses, nameless, future: Vec::new(), notes: Default::default(), typing: false, renamed: None, tip: None, from: None });
        self.windows.push(win("Code.exe", "work - Visual Studio Code", Rect { x: 0, y: 0, width: 1280, height: 780 }, [30, 30, 30], Vec::new()));
        self.windows.push(win(NOTE, "mine.txt - Notepad", Rect { x: 60, y: 40, width: 700, height: 480 }, [250, 250, 250], Vec::new()));
        self.basics_draw();
    }

    /// What stands in his Notepad now.
    pub fn notes(&mut self) -> Option<Vec<(String, String)>> {
        self.basics_keep();
        self.basics.as_ref().map(|b| b.tabs.clone())
    }

    pub fn paint_changes(&mut self, renamed: Option<(&str, &str)>, tip: Option<usize>) {
        if let Some(b) = self.basics.as_mut() {
            b.renamed = renamed.map(|(was, is)| (was.into(), is.into()));
            b.tip = tip;
        }
        self.basics_draw();
    }

    /// Whether it was one of them.
    pub fn basics_start(&mut self, app: &str) -> bool {
        if self.basics.is_none() {
            return false;
        }
        let (app, title, at, colour) = match app.to_lowercase().as_str() {
            "calc.exe" | "calculatorapp.exe" => (CALC, "Calculator", Rect { x: 700, y: 60, width: 340, height: 520 }, [243, 243, 243]),
            "mspaint.exe" => (PAINT, "Untitled - Paint", Rect { x: 40, y: 20, width: 1000, height: 640 }, [249, 249, 249]),
            "notepad.exe" => {
                if !self.windows.iter().any(|w| w.app == NOTE) {
                    if let Some(b) = self.basics.as_mut() { b.tabs.clear() }
                    self.windows.insert(0, win(NOTE, "Untitled - Notepad", Rect { x: 60, y: 40, width: 700, height: 480 }, [250, 250, 250], Vec::new()));
                }
                // None is open: it gets a window with an empty page.
                if !self.windows.iter().any(|w| w.app == NOTE) {
                    if let Some(b) = self.basics.as_mut() { (b.tabs, b.tab) = (Vec::new(), 0) }
                    self.windows.insert(0, win(NOTE, "Untitled - Notepad", Rect { x: 60, y: 40, width: 700, height: 480 }, [250, 250, 250], Vec::new()));
                }
                // It opens another tab in the window that is there.
                if let Some(b) = self.basics.as_mut().filter(|b| !b.single || b.tabs.is_empty()) {
                    let back = b.restores && b.tabs.is_empty();
                    b.tabs.push(if back { ("mine.txt".into(), "my own words".into()) } else { ("Untitled".into(), String::new()) });
                    b.tab = b.tabs.len() - 1;
                }
                if let Some(i) = self.windows.iter().position(|w| w.app == NOTE) {
                    let w = self.windows.remove(i);
                    self.windows.insert(0, w);
                }
                self.basics_draw();
                self.focus_text();
                return true;
            }
            _ => return false,
        };
        if let Some(b) = self.basics.as_mut().filter(|_| app == PAINT && self.windows.iter().any(|w| w.app == PAINT)) {
            let clean = vec![[255; 3]; b.paper.len()];
            b.papers.push(std::mem::replace(&mut b.paper, clean));
            (b.history, b.future, b.last, b.from, b.menu) = (Vec::new(), Vec::new(), None, None, false);
        }
        self.windows.insert(0, win(app, title, at, colour, Vec::new()));
        // A few points only: no sample of the paper falls on them.
        if let Some(b) = self.basics.as_mut().filter(|b| b.inked && app == PAINT) { for q in 0..9 { b.paper[((41 + q / 3) * PAPER.width + 37 + q % 3) as usize] = [0; 3] } }
        self.basics.iter_mut().filter(|_| app == CALC).filter_map(|b| b.calc.as_mut()).for_each(|c| c.since = Some(std::time::Instant::now()));
        self.basics_draw();
        true
    }

    pub fn his_note(&mut self, tabs: Vec<(String, String)>) {
        if let Some(b) = self.basics.as_mut() { b.tab = tabs.len().saturating_sub(1); b.tabs = tabs; b.asks = false }
        if let Some(i) = self.windows.iter().position(|w| w.app == NOTE) { let w = self.windows.remove(i); self.windows.insert(0, w) }
        self.basics_draw();
        self.focus_text();
    }

    fn focus_text(&mut self) {
        let title = self.windows.iter().find(|w| w.app == NOTE).map(|w| w.title.clone());
        self.focus = title.map(|t| (t, "Text editor".into()));
    }

    /// What is typed in the editor, back into its tab.
    fn basics_keep(&mut self) {
        let text = self.windows.iter().find(|w| w.app == NOTE).and_then(|w| w.elements.iter().find(|e| e.name == "Text editor")).and_then(|e| e.value.clone());
        if let (Some(b), Some(t)) = (self.basics.as_mut(), text) {
            let at = b.tab;
            if let Some(tab) = b.tabs.get_mut(at) {
                tab.1 = t;
            }
            if let (Some(n), Some(tab)) = (b.note.as_mut(), b.tabs.get(at)) { n.sync(at, &tab.1) }
        }
    }

    pub fn basics_draw(&mut self) {
        let cursor = self.cursor;
        if let Some(s) = self.basics.as_mut().and_then(|b| b.calc.as_mut()).and_then(|c| c.sci.as_mut()) { s.catch_up() }
        let Some(b) = self.basics.as_ref() else { return };
        for w in &mut self.windows {
            let (x, y) = (w.rect.x, w.rect.y);
            match w.app.as_str() {
                CALC if b.calc.is_some() => {
                    w.elements = b.calc.as_ref().map(|c| c.elements(w.rect)).unwrap_or_default();
                    if b.blank && !w.elements.is_empty() { w.elements.push(el("pane", "", x, y, w.rect.width, w.rect.height / 2)) }
                }
                CALC => {
                    w.elements = vec![el("text", &format!("Display is {}", b.display), x + 10, y + 60, 300, 50), el("button", "Equals", x + 250, y + 460, 70, 40)];
                    for (i, n) in ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Multiply by"].iter().enumerate() {
                        w.elements.push(el("button", n, x + 10 + i as i32 % 4 * 80, y + 200 + i as i32 / 4 * 60, 70, 50));
                    }
                }
                NOTE => {
                    let (title, text) = b.tabs.get(b.tab).cloned().unwrap_or_default();
                    w.title = format!("{title} - Notepad");
                    w.elements = b.tabs.iter().enumerate().filter(|_| !b.single).map(|(i, t)| { let mut e = el("tab item", &t.0, x + 10 + i as i32 * 110, y + 4, 100, 26); e.state = (i == b.tab).then_some("selected"); e }).collect();
                    if !b.single { w.elements.push(el("button", "Add New Tab", x + 14 + b.tabs.len() as i32 * 110, y + 4, 30, 26)); }
                    let mut e = el("document", "Text editor", x + 4, y + 70, 690, 400);
                    e.value = Some(text);
                    w.elements.push(e);
                    if let Some(n) = &b.note { n.add(&mut w.elements, w.rect, &b.tabs.get(b.tab).map(|t| t.1.clone()).unwrap_or_default()) }
                    if b.asks {
                        w.elements.push(el("text", &format!("Do you want to save changes to {title}?"), x + 150, y + 200, 400, 30));
                        for (i, n) in ["Save", "Don't save", "Cancel"].iter().enumerate() {
                            w.elements.push(el("button", n, x + 150 + i as i32 * 130, y + 250, 120, 32));
                        }
                    }
                }
                PAINT if b.real.is_some() => w.elements = b.real.as_ref().map(|r| super::paint11::elements(b, r, w.rect, cursor)).unwrap_or_default(),
                PAINT => {
                    w.elements = TOOLS.iter().enumerate().map(|(i, n)| el("button", if b.nameless { "" } else { n }, x + 20 + i as i32 * 40, y + 60, 34, 34)).collect();
                    w.elements.push(el("split button", "Brushes", x + 320, y + 60, 50, 50));
                    w.elements.push(el("button", "Shapes", x + 400, y + 60, 60, 50));
                    if b.menu {
                        for (i, n) in ["Line", "Oval", "Rectangle"].iter().enumerate() {
                            w.elements.push(el("list item", n, x + 400 + i as i32 * 40, y + 114, 34, 30));
                        }
                    }
                    for (i, n) in ["Black", "Red", "Indigo"].iter().enumerate() {
                        w.elements.push(el("button", n, x + 700 + i as i32 * 30, y + 60, 26, 26));
                    }
                    w.elements.push(el("text", "640 × 340px", x + 20, y + 610, 120, 20));
                    // As the real one: the drawing itself is one thing, and its name says which tool is on.
                    if !b.nameless { w.elements.push(crate::core::Element { automation_id: Some("image".into()), ..el("group", &format!("Using {} tool on Canvas", b.tool), x + PAPER.x, y + PAPER.y, PAPER.width, PAPER.height) }); }
                    if let Some((was, is)) = &b.renamed {
                        w.elements.iter_mut().filter(|e| e.name == *was).for_each(|e| e.name = is.clone());
                    }
                    if b.tip == Some(0) {
                        w.elements.push(el("text", "Tip of the day: you can zoom with the wheel.", x + 300, y + 250, 360, 30));
                        w.elements.push(el("button", "Got it", x + 430, y + 300, 90, 30));
                    }
                }
                _ => {}
            }
        }
    }

    pub(super) fn basics_click(&mut self, name: &str) {
        self.basics_keep();
        let front = self.windows[0].app.clone();
        let Some(b) = self.basics.as_mut() else { return };
        b.typing = false;
        if let Some(n) = b.note.as_mut().filter(|_| front == NOTE && name != "Add New Tab" && !b.asks) {
            match n.click(name) {
                "NEVER" => self.log.push(format!("NEVER {name}")),
                "undo" => if let Some(t) = b.notes.0.pop() { b.notes.1.push(std::mem::replace(&mut b.tabs[b.tab].1, t)) },
                "cut" => if self.selected { b.notes.0.push(b.tabs[b.tab].1.clone()); b.tabs[b.tab].1.clear() }
                "time" => { b.notes.0.push(b.tabs[b.tab].1.clone()); b.tabs[b.tab].1 += "3:07 PM 12/30/2026" }
                _ => {}
            }
            self.basics_draw();
            return self.focus_text();
        }
        if let Some(c) = b.calc.as_mut().filter(|_| front == CALC) {
            if c.click(name) { self.log.push(format!("NEVER {name}")) }
            return self.basics_draw();
        }
        if let Some(mut r) = b.real.take_if(|_| front == PAINT) {
            let w = self.windows[0].rect;
            let gone = super::paint11::click(b, &mut r, name, Point { x: self.cursor.x - w.x, y: self.cursor.y - w.y });
            b.real = Some(r);
            if gone { self.log.push(format!("NEVER {name}")) }
            return self.basics_draw();
        }
        let was = b.renamed.as_ref().filter(|(_, is)| is == name).map(|(was, _)| was.clone());
        let name = was.as_deref().unwrap_or(name);
        if front == PAINT && b.tip == Some(0) {
            if name == "Got it" { b.tip = None; }
            self.basics_draw();
            return;
        }
        if front == PAINT { b.tip = b.tip.map(|n| n.saturating_sub(1)); }
        match (front.as_str(), name) {
            (NOTE, "Add New Tab") => {
                b.tabs.push(("Untitled".into(), String::new()));
                b.tab = b.tabs.len() - 1;
            }
            (NOTE, "Don't save") => {
                b.asks = false;
                b.tabs.remove(b.tab);
                b.tab = b.tab.saturating_sub(1);
            }
            (NOTE, "Cancel") => b.asks = false,
            (PAINT, "Shapes") => b.menu = !b.menu,
            (PAINT, "Black" | "Red" | "Indigo") => b.colour = match name { "Red" => [237, 28, 36], "Indigo" => [63, 72, 204], _ => [0; 3] },
            (PAINT, t) if !t.starts_with("Using ") => (b.tool, b.menu) = (name.into(), false),
            (CALC, _) => {
                let digit = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"].iter().position(|n| *n == name);
                let c = digit.map(|d| (b'0' + d as u8) as char).unwrap_or(if name == "Equals" { '=' } else { '*' });
                b.calculate(c);
            }
            _ => {}
        }
        self.basics_draw();
        if name == "Add New Tab" { self.focus_text() }
        if front == NOTE {
            self.focus_text();
        }
    }

    /// Whether it took the text.
    pub(super) fn basics_text(&mut self, text: &str) -> bool {
        let front = self.windows.first().map(|w| w.app.clone()).unwrap_or_default();
        if front == NOTE { self.basics_keep(); }
        let Some(b) = self.basics.as_mut() else { return false };
        if front == NOTE && !(b.note.is_some() && std::mem::replace(&mut b.typing, true)) { b.notes.0.push(b.tabs[b.tab].1.clone()); b.notes.1.clear(); }
        if front != CALC {
            if let (NOTE, Some(c)) = (front.as_str(), b.loses.filter(|c| text.contains(*c))) {
                b.loses = None;
                let less = text.replacen(c, "", 1);
                self.put_text(&less);
                return true;
            }
            return false;
        }
        if let Some(c) = b.calc.as_mut() { text.chars().for_each(|k| c.key(k)) } else { text.chars().for_each(|c| b.calculate(c)) }
        self.basics_draw();
        true
    }
    pub(super) fn basics_keys(&mut self, chord: &str) {
        if chord == "ESC" && self.windows.first().is_some_and(|w| w.app == super::solid::SOLID) {
            self.solid.iter_mut().for_each(|d| d.escape());
            return self.solid_draw();
        }
        if chord == "ESC" && self.windows.first().is_some_and(|w| w.app == super::deep::DEEP) {
            self.deep.iter_mut().for_each(|d| d.escape());
            return self.deep_draw();
        }
        self.basics_keep();
        let front = self.windows.first().map(|w| w.app.clone()).unwrap_or_default();
        let Some(b) = self.basics.as_mut() else { return };
        b.typing = false;
        if b.note.as_mut().filter(|_| front == NOTE).is_some_and(|n| n.key(chord)) {
            return self.basics_draw();
        }
        match (front.as_str(), chord) {
            (NOTE, "CTRL+N" | "CTRL+VK78") if b.nokeys => {}
            (NOTE, "CTRL+N" | "CTRL+T" | "CTRL+VK78" | "CTRL+VK84") => {
                // It would ask about his text.
                if b.single { b.asks = true; self.basics_draw(); return }
                b.tabs.push(("Untitled".into(), String::new()));
                b.tab = b.tabs.len() - 1;
            }
            (NOTE, k) if !b.single && k.strip_prefix("CTRL+").and_then(|n| n.strip_prefix("VK").and_then(|n| n.parse::<u8>().ok()).map(|n| n as char).or_else(|| n.chars().next().filter(|_| n.len() == 1))).is_some_and(|c| c.is_ascii_digit() && c != '0' && (c as usize - 49) < b.tabs.len()) => {
                b.tab = k.chars().last().filter(|_| !k.contains("VK")).map_or_else(|| k[7..].parse::<usize>().unwrap_or(49) - 49, |c| c as usize - 49);
            }
            // Of the programs started here only; his Notepad would ask.
            (CALC | PAINT, "ALT+F4" | "ALT+VK115") => { self.windows.remove(0); }
            (NOTE, "CTRL+W" | "CTRL+VK87") => {
                if b.tabs[b.tab].1.is_empty() { b.tabs.remove(b.tab); b.tab = b.tab.saturating_sub(1) } else { b.asks = true }
            }
            (PAINT, "CTRL+Z" | "CTRL+VK90") => b.undo(),
            (PAINT, "CTRL+Y" | "CTRL+VK89") => if let Some(p) = b.future.pop() { b.history.push(std::mem::replace(&mut b.paper, p)) },
            (NOTE, "CTRL+Z" | "CTRL+VK90") => if let Some(t) = b.notes.0.pop() { b.notes.1.push(std::mem::replace(&mut b.tabs[b.tab].1, t)) },
            (NOTE, "CTRL+Y" | "CTRL+VK89") => if let Some(t) = b.notes.1.pop() { b.notes.0.push(std::mem::replace(&mut b.tabs[b.tab].1, t)) },
            (PAINT, "ESC") => { b.menu = false; b.real.iter_mut().for_each(|r| r.close()) }
            (CALC, k) if b.calc.is_some() => {
                let c = b.calc.as_mut().expect("looked at");
                match k { "ESC" => c.escape(), "ENTER" => c.key('='), "VK6A" => c.key('*'), "VK6B" => c.key('+'), "VK6D" => c.key('-'), "VK6F" => c.key('/'), _ => if k.len() == 1 { k.chars().for_each(|d| c.key(d)) } }
            }
            (CALC, "ENTER") => b.calculate('='),
            (CALC, "ESC") => (b.sum, b.display, b.fresh) = (Default::default(), "0".into(), true),
            (CALC, k) => {
                if let Some(c) = k.strip_prefix("VK").and_then(|n| n.parse::<u8>().ok()).and_then(|n| match n { 48..=57 => Some(n as char), 96..=105 => Some((n - 48) as char), 106 => Some('*'), 107 => Some('+'), _ => None }) {
                    b.calculate(c);
                }
            }
            _ => return,
        }
        self.basics_draw();
        if front == NOTE {
            self.focus_text();
        }
    }

    fn on_paper(&self, p: Point) -> Option<Point> {
        let w = self.windows.iter().find(|w| w.rect.contains(p)).filter(|w| w.app == PAINT)?;
        let q = Point { x: p.x - w.rect.x - PAPER.x, y: p.y - w.rect.y - PAPER.y };
        (q.x >= 0 && q.y >= 0 && q.x < PAPER.width && q.y < PAPER.height).then_some(q)
    }
    pub(super) fn paper_down(&mut self, p: Point) {
        let at = self.on_paper(p);
        let Some(b) = self.basics.as_mut() else { return };
        let Some(q) = at.filter(|_| b.tip != Some(0)) else { return };
        // The first click only closes the menu.
        if std::mem::take(&mut b.menu) || b.real.as_ref().is_some_and(|r| r.is_open()) {
            b.real.iter_mut().for_each(|r| r.close());
            self.basics_draw();
            return;
        }
        // A shape that is still chosen: a click beside it only lets it go.
        if b.real.as_mut().is_some_and(|r| r.picked.take().is_some_and(|p| !p.contains(q))) && (matches!(b.tool.as_str(), "Line" | "Oval" | "Rectangle") || super::paint11::SHAPES.iter().any(|s| s.0 == b.tool)) {
            return;
        }
        b.history.push(b.paper.clone());
        b.future.clear();
        match b.tool.as_str() {
            "Fill" => {
                let i = |q: Point| (q.y * PAPER.width + q.x) as usize;
                let (was, colour) = (b.paper[i(q)], b.colour);
                let mut todo = vec![q];
                while let Some(q) = todo.pop() {
                    if q.x < 0 || q.y < 0 || q.x >= PAPER.width || q.y >= PAPER.height || b.paper[i(q)] != was || was == colour {
                        continue;
                    }
                    b.paper[i(q)] = colour;
                    todo.extend([(1, 0), (-1, 0), (0, 1), (0, -1)].map(|(dx, dy)| Point { x: q.x + dx, y: q.y + dy }));
                }
            }
            "Pencil" | "Brushes" => { b.last = Some(q); b.dot(q) }
            "Text" => b.real.iter_mut().for_each(|r| r.text_box()),
            "Eraser" if b.real.is_some() => { b.last = Some(q); b.dot(q) }
            "Line" | "Oval" | "Rectangle" => { b.from = Some(q); b.last = Some(q) }
            t if super::paint11::SHAPES.iter().any(|s| s.0 == t) => { b.from = Some(q); b.last = Some(q) }
            _ => {}
        }
    }
    pub(super) fn paper_move(&mut self, p: Point) {
        let at = self.on_paper(p);
        let Some(b) = self.basics.as_mut() else { return };
        if b.from.is_some() {
            b.last = at.or(b.last);
        } else if let (Some(from), Some(to)) = (b.last, at) {
            let n = (to.x - from.x).abs().max((to.y - from.y).abs()).max(1);
            (0..=n).for_each(|i| b.dot(Point { x: from.x + (to.x - from.x) * i / n, y: from.y + (to.y - from.y) * i / n }));
            b.last = Some(to);
        }
    }
    pub(super) fn paper_up(&mut self) {
        if let Some(b) = self.basics.as_mut() {
            // A shape comes when the button is let go.
            if let (Some(a), Some(c)) = (b.from.take(), b.last) {
                let frame = Rect { x: a.x.min(c.x) - 8, y: a.y.min(c.y) - 8, width: (a.x - c.x).abs() + 16, height: (a.y - c.y).abs() + 16 };
                b.real.iter_mut().for_each(|r| r.picked = Some(frame));
                let mix = |x: f64, y: f64| Point { x: (a.x as f64 + (c.x - a.x) as f64 * x).round() as i32, y: (a.y as f64 + (c.y - a.y) as f64 * y).round() as i32 };
                for i in 0..=2000 {
                    let t = i as f64 / 2000.0;
                    match b.tool.as_str() {
                        "Line" => b.dot(mix(t, t)),
                        "Oval" => b.dot(mix(0.5 + 0.5 * (t * std::f64::consts::TAU).cos(), 0.5 + 0.5 * (t * std::f64::consts::TAU).sin())),
                        n if super::paint11::SHAPES.iter().any(|s| s.0 == n) => {
                            let c = super::paint11::SHAPES.iter().find(|s| s.0 == n).map_or(&[][..], |s| s.1);
                            let at = t * c.len() as f64;
                            let (i, part) = (at as usize % c.len(), at.fract());
                            let (p, q) = (c[i], c[(i + 1) % c.len()]);
                            b.dot(mix((p.0 as f64 + (q.0 - p.0) as f64 * part) / 100.0, (p.1 as f64 + (q.1 - p.1) as f64 * part) / 100.0));
                        }
                        _ => [mix(t, 0.0), mix(t, 1.0), mix(0.0, t), mix(1.0, t)].into_iter().for_each(|p| b.dot(p)),
                    }
                }
            }
            b.last = None;
        }
    }
    pub(super) fn paper_paint(&self, app: &str, home: Rect, paint: &mut dyn FnMut(Rect, [u8; 3])) {
        if let Some(c) = self.basics.as_ref().filter(|_| app == CALC).and_then(|b| b.calc.as_ref()) { return c.paint(home, paint) }
        if let Some(d) = self.solid.as_ref().filter(|_| app == super::solid::SOLID) { return d.paint(home, paint) }
        if let Some((n, t)) = self.basics.as_ref().filter(|_| app == NOTE).and_then(|b| b.note.as_ref().zip(b.tabs.get(b.tab))) { return n.paint(home, &t.1, paint) }
        let Some(b) = self.basics.as_ref().filter(|_| app == PAINT) else { return };
        paint(Rect { x: home.x, y: home.y + 150, width: home.width, height: home.height - 190 }, [205, 214, 226]);
        for y in 0..PAPER.height {
            for x in 0..PAPER.width {
                paint(Rect { x: home.x + PAPER.x + x, y: home.y + PAPER.y + y, width: 1, height: 1 }, b.paper[(y * PAPER.width + x) as usize]);
            }
        }
        if let Some(r) = &b.real {
            for (s, c) in super::paint11::swatches().filter(|_| r.colours_seen(home.width)) { paint(Rect { x: home.x + s.x, y: home.y + s.y, ..s }, c) }
            // Zoomed, less of it is grey around: the paper is larger on the screen.
            if r.zoom > 100 { paint(Rect { x: home.x + PAPER.x + PAPER.width, y: home.y + PAPER.y, width: 80, height: PAPER.height }, [255; 3]) }
            // White, and it touches the paper: as in his third run.
            paint(Rect { x: home.x + PAPER.x - 12, y: home.y + PAPER.y, width: 12, height: 5 }, [255; 3]);
            if let Some(f) = r.picked {
                let (x, y) = (home.x + PAPER.x + f.x, home.y + PAPER.y + f.y);
                for k in (0..f.width).step_by(8) { for dy in [0, f.height] { paint(Rect { x: x + k, y: y + dy, width: 4, height: 1 }, [0, 120, 212]) } }
                for k in (0..f.height).step_by(8) { for dx in [0, f.width] { paint(Rect { x: x + dx, y: y + k, width: 1, height: 4 }, [0, 120, 212]) } }
                for (dx, dy) in [(0, 0), (f.width, 0), (0, f.height), (f.width, f.height), (f.width / 2, 0), (f.width / 2, f.height)] { paint(Rect { x: x + dx - 4, y: y + dy - 4, width: 9, height: 9 }, [0, 120, 212]) }
            }
            // The tool shows itself under the pointer.
            if let Some(q) = self.on_paper(self.cursor) { paint(Rect { x: home.x + PAPER.x + q.x - 3, y: home.y + PAPER.y + q.y - 3, width: 7, height: 7 }, [90; 3]) }
        }
    }
}

impl Basics {
    pub(super) fn runs(&self, text: &str) -> Option<Vec<super::Run>> { let mut n = self.note.clone().filter(|n| n.rich)?; n.sync(self.tab, text); Some(n.runs(text)) }
    pub(super) fn drawn(&self) -> bool { !self.history.is_empty() }
    pub(super) fn undo(&mut self) { self.real.iter_mut().for_each(|r| r.picked = None); if let Some(p) = self.history.pop() { self.future.push(std::mem::replace(&mut self.paper, p)) } }
    fn dot(&mut self, q: Point) {
        let wide = match &self.real { Some(r) if self.tool != "Eraser" => r.width(&self.tool) / 2, Some(r) => r.size.max(12) / 2, None if self.tool == "Pencil" => 0, _ => 2 };
        let colour = if self.tool == "Eraser" { [255; 3] } else { self.colour };
        // What shows through is nearly the paper itself.
        let full = self.real.as_ref().filter(|_| self.tool == "Brushes").map_or(100, |r| r.opacity);
        let colour = colour.map(|c| (255 - (255 - c as i32) * full / 100) as u8);
        for (dx, dy) in (-wide..=wide).flat_map(|dx| (-wide..=wide).map(move |dy| (dx, dy))) {
            let (x, y) = (q.x + dx, q.y + dy);
            if x >= 0 && y >= 0 && x < PAPER.width && y < PAPER.height {
                self.paper[(y * PAPER.width + x) as usize] = colour;
            }
        }
    }
    fn calculate(&mut self, c: char) {
        let shown = |n: &str| { let d: Vec<char> = n.chars().rev().collect(); d.chunks(3).map(|c| c.iter().collect::<String>()).collect::<Vec<_>>().join(",").chars().rev().collect::<String>() };
        match c {
            '0'..='9' => {
                if std::mem::take(&mut self.fresh) { self.sum.1.clear() }
                self.sum.1.push(c);
                self.display = shown(&self.sum.1);
            }
            '*' | '+' | '-' | '×' => (self.sum.0, self.sum.2, self.fresh) = (self.sum.1.clone(), c, true),
            '=' => {
                let (a, b): (i64, i64) = (self.sum.0.parse().unwrap_or(0), self.sum.1.parse().unwrap_or(0));
                let r = match self.sum.2 { '+' => a + b, '-' => a - b, '*' | '×' => a * b, _ => b };
                (self.sum, self.display, self.fresh) = ((String::new(), r.to_string(), ' '), shown(&r.to_string()), true);
            }
            _ => {}
        }
    }
}

impl Basics {
    /// The colour at a part of the paper, for whoever judges what was drawn: what is least white around it, for a line of one pixel.
    pub fn at(&self, x: f64, y: f64, near: i32) -> [u8; 3] {
        let i = |v: f64, n: i32| (v * n as f64) as i32;
        let (x, y) = (i(x, PAPER.width), i(y, PAPER.height));
        (-near..=near).flat_map(|dx| (-near..=near).map(move |dy| (x + dx, y + dy))).filter(|(x, y)| *x >= 0 && *y >= 0 && *x < PAPER.width && *y < PAPER.height)
            .map(|(x, y)| self.paper[(y * PAPER.width + x) as usize]).min_by_key(|c| c.iter().map(|v| *v as u32).sum::<u32>()).unwrap_or([255; 3])
    }
}
