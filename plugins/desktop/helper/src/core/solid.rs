//! A made-up viewer of 3D parts, as many are: icons drawn without a name, only a tip says what each is; one large view that says nothing of itself; what they do
//! is seen in the picture alone. The mouse turns, moves and zooms the part, too.

use super::sim::{el, win, SimDesktop};
use super::{Button, Element, Point, Rect};

pub const SOLID: &str = "Solid.exe";
const VIEW: Rect = Rect { x: 10, y: 80, width: 700, height: 440 };
const ICONS: [&str; 9] = ["Front view (F)", "Turn right", "Zoom in", "Fit to window", "Wireframe", "Cross section", "Properties", "Measure", "Parts list"];
pub struct Solid {
    pub log: usize,
    pub angle: f64,
    pub zoom: f64,
    pub at: (i32, i32),
    pub wire: bool,
    pub cut: bool,
    pub list: bool,
    pub measure: bool,
    pub marks: Vec<Point>,
    pub held: Option<(Button, Point)>,
    /// The names its icons say by themselves.
    pub named: bool,
    pub over: Option<(usize, std::time::Instant)>,
}
impl Default for Solid {
    fn default() -> Self { Solid { angle: 0.0, zoom: 1.0, at: (0, 0), wire: false, cut: false, list: false, measure: false, marks: Vec::new(), held: None, named: false, over: None, log: 0 } }
}
const fn icon(i: usize) -> Rect { Rect { x: 10 + i as i32 * 38, y: 36, width: 32, height: 32 } }
impl Solid {
    pub fn elements(&self, w: Rect) -> Vec<Element> {
        let on = |r: Rect| Rect { x: w.x + r.x, y: w.y + r.y, ..r };
        let mut all: Vec<Element> = ICONS.iter().enumerate().map(|(i, n)| { let r = on(icon(i)); Element { state: match i { 4 => Some(if self.wire { "on" } else { "off" }), 5 => Some(if self.cut { "on" } else { "off" }), 7 => Some(if self.measure { "on" } else { "off" }), _ => None }, ..el("button", if self.named { n } else { "" }, r.x, r.y, r.width, r.height) } }).collect();
        let v = on(VIEW);
        all.push(el("pane", "", v.x, v.y, v.width, v.height));
        // What it does it writes down, in a field nobody can write in.
        all.push(Element { value: Some("drawn anew\n".repeat(self.log)), ..el("document", "Solid log", w.x + 720, w.y + 330, 130, 140) });
        if self.list { for (i, n) in ["Parts: 3", "Body", "Lid", "Screw"].iter().enumerate() { all.push(el(if i > 0 { "tree item" } else { "text" }, n, w.x + 720, w.y + 90 + i as i32 * 26, 120, 24)) } }
        if self.marks.len() > 1 { all.push(el("text", &format!("Distance: {} mm", (self.marks[1].x - self.marks[0].x).abs() / 4), w.x + 20, w.y + 526, 200, 20)) }
        // The tip comes when the pointer has rested on it for a moment.
        if let Some((i, since)) = self.over { if since.elapsed().as_millis() > 400 { all.push(el("tool tip", ICONS[i], w.x + icon(i).x, w.y + 72, 90, 20)) } }
        all
    }
    pub fn hover(&mut self, p: Point) {
        let i = (0..ICONS.len()).find(|i| icon(*i).contains(p));
        if i != self.over.map(|o| o.0) { self.over = i.map(|i| (i, std::time::Instant::now())) }
        if let Some((b, from)) = self.held {
            let (dx, dy) = (p.x - from.x, p.y - from.y);
            match b { Button::Left if !self.measure => self.angle += dx as f64 / 90.0, Button::Right => self.at = (self.at.0 + dx, self.at.1 + dy), _ => {} }
            self.held = Some((b, p));
        }
    }
    pub fn down(&mut self, b: Button, p: Point) { if VIEW.contains(p) { if self.measure && b == Button::Left { if self.marks.len() > 1 { self.marks.clear() } self.marks.push(p) } self.held = Some((b, p)) } }
    pub fn up(&mut self) { self.held = None }
    pub fn wheel(&mut self, p: Point, dy: i32) { if VIEW.contains(p) { self.zoom = (self.zoom * if dy > 0 { 1.15 } else { 1.0 / 1.15 }).clamp(0.2, 4.0) } }
    pub fn click(&mut self, p: Point) {
        self.log += 1;
        match (0..ICONS.len()).find(|i| icon(*i).contains(p)) {
            Some(0) => (self.angle, self.zoom, self.at) = (0.0, 1.0, (0, 0)),
            Some(1) => self.angle += 0.5,
            Some(2) => self.zoom *= 1.25,
            Some(3) => (self.zoom, self.at) = (1.0, (0, 0)),
            Some(4) => self.wire = !self.wire,
            Some(5) => self.cut = !self.cut,
            Some(7) => { self.measure = !self.measure; self.marks.clear() }
            Some(8) => self.list = !self.list,
            _ => {}
        }
    }
    pub fn escape(&mut self) { self.measure = false; self.marks.clear() }
    pub fn paint(&self, home: Rect, paint: &mut dyn FnMut(Rect, [u8; 3])) {
        let v = Rect { x: home.x + VIEW.x, y: home.y + VIEW.y, ..VIEW };
        for i in 0..44 { paint(Rect { x: v.x, y: v.y + i * 10, width: v.width, height: 10 }, [20 + i as u8 * 2, 20 + i as u8 * 2, 60 + i as u8 * 3]) }
        let (cx, cy) = (v.x + v.width / 2 + self.at.0, v.y + v.height / 2 + self.at.1);
        // Two faces of a box, seen from the side it is turned to.
        let (w, h, a) = (160.0 * self.zoom, 120.0 * self.zoom, self.angle.rem_euclid(std::f64::consts::PI));
        let (front, side) = ((w * a.cos().abs()) as i32, (w * 0.5 * a.sin().abs()) as i32);
        let left = cx - (front + side) / 2;
        let mut face = |x: i32, wide: i32, c: [u8; 3]| {
            let wide = if self.cut { wide / 2 } else { wide };
            let Some(r) = (Rect { x, y: cy - h as i32 / 2, width: wide, height: h as i32 }).intersect(v) else { return };
            if self.wire { for e in [Rect { height: 2, ..r }, Rect { y: r.y + r.height - 2, height: 2, ..r }, Rect { width: 2, ..r }, Rect { x: r.x + r.width - 2, width: 2, ..r }] { paint(e, c) } } else { paint(r, c) }
        };
        face(left, front, [220, 220, 220]);
        face(left + front, side, [150, 150, 150]);
        for m in &self.marks { paint(Rect { x: home.x + m.x - 3, y: home.y + m.y - 3, width: 7, height: 7 }, [255, 60, 60]) }
        for i in 0..ICONS.len() { let r = icon(i); paint(Rect { x: home.x + r.x + 6, y: home.y + r.y + 6, width: 20, height: 20 }, [60 + i as u8 * 20, 90, 200 - i as u8 * 15]) }
    }
}
impl SimDesktop {
    pub fn solid_window(&mut self) { let r = Rect { x: 80, y: 50, width: 860, height: 560 }; self.windows.insert(0, win(SOLID, "part one - Solid", r, [235; 3], Vec::new())); self.solid_draw() }
    pub(super) fn solid_draw(&mut self) { if let (Some(d), Some(w)) = (&self.solid, self.windows.iter_mut().find(|w| w.app == SOLID)) { w.elements = d.elements(w.rect) } }
    /// Its window is in front: what the mouse does there, with the place inside of it.
    pub(super) fn solid_does(&mut self, p: Point, act: impl FnOnce(&mut Solid, Point)) {
        let Some(r) = self.windows.first().filter(|w| w.app == SOLID).map(|w| w.rect) else { return };
        if let Some(d) = self.solid.as_mut() { act(d, Point { x: p.x - r.x, y: p.y - r.y }); self.solid_draw() }
    }
}
