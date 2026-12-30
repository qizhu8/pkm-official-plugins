//! Three little programs on the fake desktop that a user shows to PKM: one that makes labels, one with a table, and one that tells no
//! names at all. Each does what its buttons say, so a test can see whether steps that were recorded do the same again.

use super::sim::{el, win, SimDesktop, SimWindow};
use super::{Button, Element, Owner, Point, Rect};
use serde_json::{json, Value};

pub const LABELS: &str = "labels.exe";
pub const STOCK: &str = "stock.exe";
pub const ICONS: &str = "icons.exe";
const TYPES: [&str; 4] = ["EAN-13", "QR", "Code 39", "Plain"];
const TRACK: Rect = Rect { x: 20, y: 200, width: 200, height: 20 };
const SLOW_MS: u64 = 900;

#[derive(Default)]
pub struct Littles {
    /// The slider was pressed last: the arrow keys move it.
    slides: bool,
    number: String,
    kind: usize,
    price: bool,
    size: i32,
    labels: Vec<String>,
    file: String,
    files: Vec<String>,
    /// An export that is not over yet.
    exports: Option<(u64, String)>,
    exported: Option<String>,
    pub user: String,
    pub secret: String,
    signed: bool,
    search: String,
    rows: Vec<(String, String)>,
    edits: Option<usize>,
    amount: String,
    orders: bool,
    /// Of the one without names: which of its buttons are on, and what was written on it.
    pub lit: [bool; 6],
    pub written: String,
    pub pressed: Vec<String>,
    down: Option<Point>,
    twice: bool,
}

fn field(name: &str, value: &str, r: [i32; 4]) -> Element {
    Element { value: Some(value.into()), ..el("edit", name, r[0], r[1], r[2], r[3]) }
}
fn icon(i: usize) -> Rect {
    Rect { x: 16, y: 60 + i as i32 * 60, width: 44, height: 44 }
}

impl SimDesktop {
    /// All three, `front` in front.
    pub fn show_littles(&mut self, front: &str) {
        self.windows.clear();
        for (app, title, r) in [(ICONS, "Sketch", Rect { x: 640, y: 380, width: 560, height: 420 }), (STOCK, "Stock - Pantry", Rect { x: 660, y: 20, width: 580, height: 420 }), (LABELS, "Label Maker - sample.lbl", Rect { x: 40, y: 40, width: 560, height: 480 })] {
            self.windows.insert(0, win(app, title, r, [244, 244, 246], Vec::new()));
        }
        self.littles = Some(Littles { size: 20, rows: [("Apples", "12"), ("Beans", "4"), ("Coffee", "7"), ("Dates", "30"), ("Honey", "2")].map(|(a, b)| (a.into(), b.into())).to_vec(), files: vec!["old.png".into()], ..Default::default() });
        self.littles_front(front);
        self.littles_draw();
    }
    fn littles_front(&mut self, app: &str) {
        if let Some(i) = self.windows.iter().position(|w| w.app == app) { let w = self.windows.remove(i); self.windows.insert(0, w); }
    }
    pub fn littles_state(&mut self) -> Value {
        self.littles_keep();
        self.littles_draw();
        self.littles.as_ref().map_or(Value::Null, |l| json!({ "number": l.number, "type": TYPES[l.kind], "price": l.price, "size": l.size, "labels": l.labels, "files": l.files, "exported": l.exported, "signed": l.signed, "user": l.user,
            "search": l.search, "rows": l.rows, "orders": l.orders, "lit": l.lit, "written": l.written.chars().count(), "pressed": l.pressed }))
    }

    /// What stands in the fields now.
    fn littles_keep(&mut self) {
        let Some(l) = self.littles.as_mut() else { return };
        for e in self.windows.iter().filter(|w| [LABELS, STOCK].contains(&w.app.as_str())).flat_map(|w| &w.elements) {
            let v = || e.value.clone().unwrap_or_default();
            match e.name.as_str() {
                "Number" => l.number = v(), "File name" => l.file = v(), "User" => l.user = v(), "Password" => l.secret = v(), "Search" => l.search = v(), "Amount" => l.amount = v(),
                _ => {}
            }
        }
    }
    fn dialog(app: &str, title: &str, r: Rect, color: [u8; 3]) -> SimWindow {
        let mut w = win(app, title, r, color, Vec::new());
        (w.class, w.owner) = ("dialog".into(), Some(Owner { app: app.into(), ..Default::default() }));
        w
    }

    pub fn littles_draw(&mut self) {
        let now = super::now_ms();
        let Some(l) = self.littles.as_mut() else { return };
        // It takes its time.
        if let Some((_, name)) = l.exports.take_if(|(at, _)| now >= *at) {
            l.exported = Some(name.clone());
            if !l.files.contains(&name) { l.files.push(name) }
        }
        for w in &mut self.windows {
            let at = |r: Rect| [w.rect.x + r.x, w.rect.y + r.y, r.width, r.height];
            let e = |role: &str, name: &str, x: i32, y: i32, width: i32, height: i32| { let r = at(Rect { x, y, width, height }); el(role, name, r[0], r[1], r[2], r[3]) };
            match (w.app.as_str(), w.title.as_str()) {
                (LABELS, "Save as") => w.elements = vec![field("File name", &l.file, at(Rect { x: 110, y: 40, width: 240, height: 26 })), e("text", "Save as type: PNG", 110, 80, 240, 20), e("button", "Save", 170, 120, 80, 28), e("button", "Cancel", 270, 120, 80, 28)],
                (LABELS, "Replace?") => w.elements = vec![e("text", &format!("{} is there already. Replace it?", l.file), 20, 30, 300, 20), e("button", "Yes", 120, 80, 80, 28), e("button", "No", 220, 80, 80, 28)],
                (LABELS, "Sign in") => w.elements = vec![field("User", &l.user, at(Rect { x: 110, y: 30, width: 200, height: 26 })), { let mut p = field("Password", &l.secret, at(Rect { x: 110, y: 70, width: 200, height: 26 })); p.password = true; p }, e("button", "Sign in", 220, 115, 90, 28)],
                (LABELS, "") => w.elements = TYPES.iter().enumerate().map(|(i, t)| e("list item", t, 2, 2 + i as i32 * 24, 176, 22)).collect(),
                (LABELS, _) => {
                    let mut kind = e("combo box", "Type", 120, 70, 180, 26);
                    kind.value = Some(TYPES[l.kind].into());
                    let mut price = e("check box", "Show price", 20, 110, 140, 22);
                    price.state = Some(if l.price { "on" } else { "off" });
                    let mut size = e("slider", "Size", TRACK.x, TRACK.y, TRACK.width, TRACK.height);
                    size.value = Some(l.size.to_string());
                    w.elements = vec![e("menu item", "File", 8, 4, 40, 20), field("Number", &l.number, at(Rect { x: 120, y: 34, width: 180, height: 26 })), kind, price, size, e("button", "Add barcode", 20, 150, 110, 30), e("button", "Export…", 140, 150, 90, 30), e("button", "Sign in…", 240, 150, 90, 30)];
                    w.elements.extend(l.labels.iter().enumerate().map(|(i, t)| e("list item", t, 340, 40 + i as i32 * 24, 200, 22)));
                    if let Some(f) = &l.exported { w.elements.push(e("text", &format!("Exported {f}"), 20, 440, 300, 20)) }
                    if l.signed { w.elements.push(e("text", &format!("Signed in as {}", l.user), 320, 440, 220, 20)) }
                }
                (STOCK, "Change amount") => w.elements = vec![e("text", &l.edits.and_then(|i| l.rows.get(i)).map(|r| r.0.clone()).unwrap_or_default(), 20, 20, 200, 20), field("Amount", &l.amount, at(Rect { x: 110, y: 50, width: 120, height: 26 })), e("button", "OK", 60, 100, 80, 28), e("button", "Cancel", 160, 100, 80, 28)],
                (STOCK, _) => {
                    let mut tabs = [e("tab item", "Stock", 10, 6, 80, 24), e("tab item", "Orders", 94, 6, 80, 24)];
                    tabs[usize::from(l.orders)].state = Some("selected");
                    w.elements = tabs.to_vec();
                    w.elements.push(field("Search", &l.search, at(Rect { x: 200, y: 6, width: 200, height: 24 })));
                    if !l.orders {
                        let want = l.search.to_lowercase();
                        w.elements.extend(l.rows.iter().filter(|r| r.0.to_lowercase().contains(&want)).enumerate().map(|(i, r)| e("list item", &format!("{} {}", r.0, r.1), 10, 44 + i as i32 * 28, 400, 26)));
                    } else { w.elements.push(e("text", "No orders", 10, 50, 200, 20)) }
                }
                _ => {}
            }
        }
    }

    pub(super) fn littles_down(&mut self, p: Point, twice: bool) {
        if let Some(l) = self.littles.as_mut() { (l.down, l.twice) = (Some(p), twice) }
    }

    /// A button was let go. True: the rest of the fake desktop has nothing more to do.
    pub(super) fn littles_up(&mut self, b: Button, p: Point) -> bool {
        let Some(twice) = self.littles.as_mut().map(|l| std::mem::take(&mut l.twice)) else { return false };
        self.littles_keep();
        let from = self.littles.as_mut().and_then(|l| l.down.take()).unwrap_or(p);
        let Some(top) = self.windows.iter().find(|w| w.rect.contains(p) || w.rect.contains(from)).map(|w| (w.id, w.app.clone(), w.title.clone(), w.rect)) else { return false };
        // An open list closes with the next click, whatever that is on.
        let list = self.windows.iter().position(|w| w.app == LABELS && w.title.is_empty());
        let name = self.windows.iter().find(|w| w.id == top.0).and_then(|w| w.elements.iter().rev().find(|e| e.rect.contains(from))).map(|e| e.name.clone()).unwrap_or_default();
        if list.is_some() && !(top.1 == LABELS && top.2.is_empty()) {
            self.windows.remove(list.unwrap_or(0));
            return true;
        }
        // Behind a dialog nothing is pressed.
        if self.windows.iter().any(|w| w.app == top.1 && w.owner.is_some() && !w.title.is_empty() && w.id != top.0) { return true; }
        if b != Button::Left { return false; }
        let home = self.windows.iter().find(|w| w.app == top.1 && w.owner.is_none()).map(|w| w.rect).unwrap_or(top.3);
        let l = self.littles.as_mut().expect("there");
        l.slides = name == "Size";
        let mut opens: Option<SimWindow> = None;
        let mut closes = false;
        let mut focus: Option<(&str, &str)> = None;
        match (top.1.as_str(), top.2.as_str(), name.as_str()) {
            (ICONS, ..) => {
                let q = Point { x: from.x - top.3.x, y: from.y - top.3.y };
                if let Some(i) = (0..6).find(|i| icon(*i).contains(q)) { l.lit[i] = !l.lit[i]; l.pressed.push(format!("icon {i}")) }
                else if (from.x - p.x).abs() > 6 || (from.y - p.y).abs() > 6 { l.pressed.push("line".into()) }
            }
            (LABELS, "Save as", "Save") => {
                if l.files.contains(&l.file) { opens = Some(Self::dialog(LABELS, "Replace?", Rect { x: home.x + 100, y: home.y + 180, width: 340, height: 130 }, [250, 240, 230])) }
                else { l.exports = Some((super::now_ms() + SLOW_MS, l.file.clone())); }
                closes = true;
            }
            (LABELS, "Replace?", "Yes") => { l.exports = Some((super::now_ms() + SLOW_MS, l.file.clone())); l.pressed.push("replaced".into()); closes = true }
            (LABELS, "Save as" | "Replace?", "Cancel" | "No") => closes = true,
            (LABELS, "Sign in", "Sign in") => { l.signed = !l.secret.is_empty(); closes = true }
            (LABELS, "", t) => { l.kind = TYPES.iter().position(|x| *x == t).unwrap_or(l.kind); closes = true }
            (LABELS, _, "Type") if list.is_none() => opens = Some(Self::dialog(LABELS, "", Rect { x: home.x + 120, y: home.y + 98, width: 180, height: 100 }, [255, 255, 255])),
            (LABELS, _, "Show price") => l.price = !l.price,
            (LABELS, _, "Size") => l.size = ((p.x - home.x - TRACK.x) * 100 / TRACK.width).clamp(0, 100),
            (LABELS, _, "Add barcode") if !l.number.is_empty() => { let t = format!("{} {}", TYPES[l.kind], l.number); l.labels.push(t); }
            (LABELS, _, "Export…") => { (l.file, l.exported) = (String::new(), None); focus = Some(("Save as", "File name")); opens = Some(Self::dialog(LABELS, "Save as", Rect { x: home.x + 80, y: home.y + 150, width: 380, height: 170 }, [240, 240, 240])) }
            (LABELS, _, "Sign in…") => opens = Some(Self::dialog(LABELS, "Sign in", Rect { x: home.x + 90, y: home.y + 140, width: 340, height: 160 }, [240, 240, 240])),
            (STOCK, "Change amount", "OK") => { if let Some(r) = l.edits.and_then(|i| l.rows.get_mut(i)) { r.1 = l.amount.clone() } closes = true }
            (STOCK, "Change amount", "Cancel") => closes = true,
            (STOCK, _, "Stock") => l.orders = false,
            (STOCK, _, "Orders") => l.orders = true,
            (STOCK, _, row) if twice => if let Some(i) = l.rows.iter().position(|r| format!("{} {}", r.0, r.1) == row) {
                (l.edits, l.amount) = (Some(i), l.rows[i].1.clone());
                focus = Some(("Change amount", "Amount"));
                opens = Some(Self::dialog(STOCK, "Change amount", Rect { x: home.x + 120, y: home.y + 120, width: 280, height: 150 }, [240, 240, 240]));
            },
            _ => {}
        }
        if closes { self.windows.retain(|w| w.id != top.0); }
        let opened = opens.is_some();
        if opened || closes { self.littles_front(&top.1); }
        if let Some(w) = opens { self.windows.insert(0, w); }
        self.littles_draw();
        if let Some((title, name)) = focus {
            self.focus = Some((title.into(), name.into()));
            return true;
        }
        closes || opened
    }

    pub(super) fn littles_text(&mut self, text: &str) -> bool {
        if self.windows.first().is_some_and(|w| w.app == ICONS) {
            if let Some(l) = self.littles.as_mut() { l.written.push_str(text); return true; }
        }
        false
    }
    /// After letters or a key: what depends on them.
    pub(super) fn littles_after(&mut self, chord: &str) {
        if self.littles.is_none() { return; }
        self.littles_keep();
        let front = self.windows.first().map(|w| (w.app.clone(), w.title.clone(), w.rect)).unwrap_or_default();
        let press = match (chord, front.1.as_str()) { ("ENTER", "Save as") => Some("Save"), ("ENTER", "Change amount") => Some("OK"), ("ENTER", "Replace?") => Some("Yes"), ("ESC", _) if !front.1.is_empty() => Some(if front.1 == "Replace?" { "No" } else { "Cancel" }), _ => None };
        let at = press.and_then(|n| self.windows[0].elements.iter().find(|e| e.name == n)).map(|e| e.rect.center());
        if let Some(p) = at { self.littles_up(Button::Left, p); }
        if let (Some(l), "LEFT" | "RIGHT" | "VK25" | "VK27") = (self.littles.as_mut().filter(|l| l.slides), chord) {
            l.size = (l.size + if matches!(chord, "RIGHT" | "VK27") { 1 } else { -1 }).clamp(0, 100);
        }
        if chord == "TAB" {
            let names: Vec<String> = self.windows[0].elements.iter().filter(|e| e.role == "edit").map(|e| e.name.clone()).collect();
            let i = self.focus.as_ref().and_then(|f| names.iter().position(|n| *n == f.1)).map_or(0, |i| (i + 1) % names.len());
            if let Some(n) = names.get(i) { self.focus = Some((self.windows[0].title.clone(), n.clone())) }
        }
        if front.0 == LABELS && matches!(chord, "CTRL+E" | "CTRL+VK69") {
            let e = self.windows[0].elements.iter().find(|e| e.name == "Export…").map(|e| e.rect.center());
            if let Some(p) = e { self.littles_up(Button::Left, p); }
        }
        self.littles_draw();
    }
    pub(super) fn littles_paint(&self, w: &SimWindow, paint: &mut dyn FnMut(Rect, [u8; 3])) {
        let Some(l) = self.littles.as_ref().filter(|_| w.app == ICONS) else { return };
        for i in 0..6 {
            let r = icon(i);
            for (x, y) in (0..5).flat_map(|y| (0..5).map(move |x| (x, y))) {
                if ((i + 5) * (i + 13) * 6151 ^ (x * 29 + y * 13 + 7) as usize * (97_711 + i * 5003)) % 89 % 2 == 0 {
                    paint(Rect { x: w.rect.x + r.x + 2 + x * 8, y: w.rect.y + r.y + 2 + y * 8, width: 8, height: 8 }, if l.lit[i] { [240, 160, 30] } else { [60, 60, 70] });
                }
            }
        }
    }
    /// What came by itself since it was drawn.
    pub(super) fn littles_late(&self, w: &SimWindow) -> Option<Element> {
        let (at, name) = self.littles.as_ref()?.exports.as_ref()?;
        (w.app == LABELS && w.owner.is_none() && super::now_ms() >= *at).then(|| el("text", &format!("Exported {name}"), w.rect.x + 20, w.rect.y + 440, 300, 20))
    }
}
