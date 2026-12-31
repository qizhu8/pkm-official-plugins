//! What Windows 11's Notepad has beside its text: menus in lists of their own, a line at the bottom with the place, the letters and the zoom, a box to find.

use super::sim::el;
use super::{Element, Rect};

#[derive(Clone)]
pub struct Note {
    pub zoom: i32,
    pub wrap: bool,
    find: bool,
    open: &'static str,
    /// It formats: what is typed next, and how each letter of the tab in front looks.
    pub rich: bool,
    now: Look,
    looks: Vec<Look>,
    tab: usize,
}
#[derive(Clone, Copy, Default, PartialEq)]
struct Look { level: u8, bold: bool, italic: bool, list: u8 }
const LEVELS: [&str; 5] = ["Title", "Subtitle", "Heading", "Subheading", "Body"];
impl Note {
    pub fn new() -> Self { Note { zoom: 100, wrap: true, find: false, open: "", rich: false, now: Look::default(), looks: Vec::new(), tab: 0 } }
    /// Its lines as they are seen, for the picture: wrapped or cut, as large as the zoom.
    pub fn paint(&self, home: Rect, text: &str, paint: &mut dyn FnMut(Rect, [u8; 3])) {
        let (cw, lh, across) = ((8 * self.zoom / 100).max(1), (18 * self.zoom / 100).max(3), 680);
        let fit = (across / cw).max(1) as usize;
        let mut y = home.y + 76;
        for line in text.split('\n') {
            let c: Vec<char> = line.chars().collect();
            for part in if self.wrap && !c.is_empty() { c.chunks(fit).map(|p| p.len()).collect::<Vec<_>>() } else { vec![c.len().min(fit)] } {
                if y + lh > home.y + 450 { return }
                if part > 0 { paint(Rect { x: home.x + 8, y: y + 2, width: part as i32 * cw, height: lh - 5 }, [30; 3]) }
                y += lh;
            }
        }
    }
    pub fn add(&self, all: &mut Vec<Element>, w: Rect, text: &str) {
        let (x, y) = (w.x, w.y);
        let mut put = |role: &str, name: &str, id: &str, r: (i32, i32, i32, i32), state: Option<&'static str>, opens: bool| all.push(Element { automation_id: (!id.is_empty()).then(|| id.into()), state, opens, ..el(role, name, x + r.0, y + r.1, r.2, r.3) });
        for (i, n) in ["File", "Edit", "View"].iter().enumerate() { put("menu item", n, n, (6 + i as i32 * 52, 36, 48, 28), Some(if self.open == *n { "expanded" } else { "collapsed" }), true) }
        put("button", "Settings", "SettingsButton", (650, 36, 34, 28), None, false);
        let lines = text.split('\n').count();
        put("text", &format!("Ln {lines}, Col {}", text.rsplit('\n').next().unwrap_or("").chars().count() + 1), "ContentTextBlock", (10, 455, 90, 20), None, false);
        put("text", &format!("{} characters", text.chars().count()), "", (110, 455, 90, 20), None, false);
        put("text", &format!("{}%", self.zoom), "", (420, 455, 60, 20), None, false);
        put("text", "UTF-8", "", (600, 455, 60, 20), None, false);
        if self.find { put("edit", "Find", "FindTextBox", (200, 76, 200, 26), None, false); put("button", "Close Find", "CloseButton", (404, 76, 26, 26), None, false) }
        if self.rich {
            for (i, (n, opens)) in [("Headings", true), ("Lists", true), ("Bold", false), ("Italic", false), ("Clear formatting", false)].iter().enumerate() {
                let on = match *n { "Bold" => self.now.bold, "Italic" => self.now.italic, _ => self.open == *n };
                put("button", n, "", (180 + i as i32 * 60, 36, 56, 28), Some(match (*opens, on) { (true, true) => "expanded", (true, _) => "collapsed", (_, true) => "on", _ => "off" }), *opens);
            }
        }
        if !self.open.is_empty() {
            put("button", "Close", "Light Dismiss", (0, 0, w.width, w.height), None, false);
            let (left, names): (i32, &[&str]) = match self.open { "File" => (6, &["New tab", "New window", "Open", "Save", "Save as", "Print", "Exit"]), "Edit" => (58, &["Undo", "Cut", "Find", "Time/Date"]), "Headings" => (180, &LEVELS), "Lists" => (240, &["Bulleted list", "Numbered list"]), _ => (110, &["Zoom in", "Zoom out", "Restore default zoom", "Word wrap"]) };
            for (i, n) in names.iter().enumerate() { put("menu item", n, "", (left, 68 + i as i32 * 32, 190, 30), (*n == "Word wrap").then_some(if self.wrap { "on" } else { "off" }), false) }
        }
    }
    /// The text as it is now: what is new looks as was chosen. A heading ends with its line; a list goes on until an empty point.
    pub fn sync(&mut self, tab: usize, text: &str) {
        let n = text.chars().count();
        if tab != self.tab || n == 0 { (self.tab, self.looks, self.now) = (tab, Vec::new(), if tab == self.tab && self.looks.is_empty() { self.now } else { Look::default() }) }
        self.looks.truncate(n);
        let mut last = text.chars().take(self.looks.len()).last();
        for c in text.chars().skip(self.looks.len()) {
            self.looks.push(self.now);
            if c == '\n' { if self.now.level > 0 { self.now = Look { list: self.now.list, ..Look::default() } } if last == Some('\n') { self.now.list = 0 } }
            last = Some(c);
        }
    }
    pub fn runs(&self, text: &str) -> Vec<super::Run> {
        let mut out: Vec<(Look, String)> = Vec::new();
        for (c, l) in text.chars().zip(&self.looks) { match out.last_mut() { Some((was, t)) if was == l => t.push(c), _ => out.push((*l, c.into())) } }
        out.into_iter().map(|(l, text)| super::Run { text, size: Some([11.0, 26.0, 20.0, 16.0, 13.0][l.level as usize]), bold: Some(l.bold || l.level > 0), italic: Some(l.italic), style: if l.level > 0 { Some("heading".into()) } else { (l.list > 0).then(|| "item".into()) } }).collect()
    }
    fn formats(&mut self, name: &str) -> bool {
        match name {
            n if LEVELS.contains(&n) => self.now.level = LEVELS.iter().position(|l| *l == n).map_or(0, |i| (i as u8 + 1) % 5),
            "Bold" => self.now.bold = !self.now.bold,
            "Italic" => self.now.italic = !self.now.italic,
            "Bulleted list" => self.now.list = if self.now.list == 1 { 0 } else { 1 },
            "Numbered list" => self.now.list = if self.now.list == 2 { 0 } else { 2 },
            _ => return false,
        }
        true
    }
    /// What the editor has to do then: `undo`, `time`; `NEVER`: what no test may do.
    pub fn click(&mut self, name: &str) -> &'static str {
        if !self.open.is_empty() {
            self.open = "";
            if self.rich && self.formats(name) { return "" }
            return match name {
                "Zoom in" => { self.zoom += 10; "" }
                "Zoom out" => { self.zoom -= 10; "" }
                "Restore default zoom" => { self.zoom = 100; "" }
                "Word wrap" => { self.wrap = !self.wrap; "" }
                "Find" => { self.find = true; "" }
                "Undo" => "undo",
                "Cut" => "cut",
                "Time/Date" => "time",
                "Close" => "",
                _ => "NEVER",
            };
        }
        if self.rich && self.formats(name) { return "" }
        match name { "Headings" if self.rich => self.open = "Headings", "Lists" if self.rich => self.open = "Lists", "Clear formatting" => self.now = Look::default(), "File" => self.open = "File", "Edit" => self.open = "Edit", "View" => self.open = "View", "Close Find" => self.find = false, "Settings" => return "NEVER", _ => {} }
        ""
    }
    /// Whether it was one of its own keys.
    pub fn key(&mut self, chord: &str) -> bool {
        match chord {
            "CTRL+VK6B" => self.zoom += 10,
            "CTRL+VK6D" => self.zoom -= 10,
            "CTRL+F" => self.find = true,
            "CTRL+B" | "CTRL+VK66" if self.rich => { self.formats("Bold"); }
            "CTRL+I" | "CTRL+VK73" if self.rich => { self.formats("Italic"); }
            "ESC" if !self.open.is_empty() => self.open = "",
            "ESC" if self.find => self.find = false,
            _ => return false,
        }
        true
    }
}
