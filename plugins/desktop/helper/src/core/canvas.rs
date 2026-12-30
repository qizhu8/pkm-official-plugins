//! A program of the fake desktop to draw, fill in and send in, for the runs from data (stretch.rs): a canvas that scrolls, colours, a
//! menu, one step back, two fields, and a button that adds a row each time it is pressed. And the user, who takes the mouse in the
//! middle of it.

use super::guard::{Interrupt, Stop};
use super::sim::{el, win, SimDesktop};
use super::{Point, Rect};
use std::collections::HashMap;
use std::sync::Arc;

pub const APP: &str = "draw.exe";
pub const SIZE: (i32, i32) = (900, 600);
/// The canvas in the window.
pub const VIEW: Rect = Rect { x: 10, y: 60, width: 640, height: 500 };
const COLOURS: [(&str, [u8; 3]); 4] = [("Black", [0, 0, 0]), ("Red", [220, 30, 30]), ("Blue", [30, 60, 220]), ("Green", [20, 150, 60])];
const PAPER: [u8; 3] = [255, 255, 255];

type Dots = HashMap<(i32, i32), [u8; 3]>;

/// The user's hand: after so many inputs of ours the pointer jumps by so much, and everything stops.
pub struct Hand {
    pub after: usize,
    pub by: (i32, i32),
    /// He comes with the keyboard: this key is in the field, too.
    pub key: Option<char>,
    pub interrupt: Arc<Interrupt>,
}

pub struct Canvas {
    pub window: isize,
    /// What is drawn, in the document.
    pub dots: Dots,
    /// Before each line, for one step back.
    history: Vec<Dots>,
    pub colour: [u8; 3],
    pub scrolled: i32,
    pub menu: bool,
    /// Its menus are none that Windows knows of.
    pub modern: bool,
    pub rows: usize,
    last: Option<Point>,
    /// The row shows only after so many looks.
    pub slow: usize,
    pub pending: usize,
    /// A button that comes up on the canvas after so many inputs: its name and place.
    pub trap: Option<(usize, String, Rect)>,
}

impl Canvas {
    pub fn paint(&mut self, a: Point, b: Point, colour: [u8; 3]) {
        let n = (b.x - a.x).abs().max((b.y - a.y).abs()).max(1);
        for i in 0..=n {
            let (x, y) = (a.x + (b.x - a.x) * i / n, a.y + (b.y - a.y) * i / n);
            for (dx, dy) in (-1..=1).flat_map(|dx| (-1..=1).map(move |dy| (dx, dy))) {
                self.dots.insert((x + dx, y + dy), colour);
            }
        }
    }
}

impl SimDesktop {
    pub fn show_canvas(&mut self, x: i32, y: i32) -> isize {
        let mut elements: Vec<_> = COLOURS.iter().enumerate().map(|(i, (name, _))| el("button", name, x + 10 + i as i32 * 70, y + 10, 60, 26)).collect();
        elements.extend([el("button", "Shapes", x + 300, y + 10, 60, 26), el("button", "Add row", x + 670, y + 160, 100, 26), el("edit", "Name", x + 670, y + 60, 200, 26), el("edit", "City", x + 670, y + 100, 200, 26)]);
        let w = win(APP, "Drawing - Draw", Rect { x, y, width: SIZE.0, height: SIZE.1 }, [235, 235, 240], elements);
        let window = w.id;
        self.windows.insert(0, w);
        self.canvas = Some(Canvas { window, dots: Dots::new(), history: Vec::new(), colour: [0, 0, 0], scrolled: 0, menu: false, modern: false, rows: 0, last: None, slow: 0, pending: 0, trap: None });
        window
    }

    fn canvas_home(&self) -> Option<Rect> {
        let id = self.canvas.as_ref()?.window;
        self.windows.iter().find(|w| w.id == id).map(|w| w.rect)
    }

    /// A screen point in the document, when it is on the canvas.
    fn on_canvas(&self, p: Point) -> Option<Point> {
        let (home, c) = (self.canvas_home()?, self.canvas.as_ref()?);
        let q = Point { x: p.x - home.x, y: p.y - home.y };
        (VIEW.contains(q) && self.windows.iter().find(|w| w.rect.contains(p)).is_some_and(|w| w.id == c.window)).then_some(Point { x: q.x - VIEW.x, y: q.y - VIEW.y + c.scrolled })
    }

    pub(super) fn canvas_down(&mut self, p: Point) {
        let at = self.on_canvas(p);
        let Some(c) = self.canvas.as_mut() else { return };
        // The first click only closes a menu.
        if at.is_some() && !std::mem::take(&mut c.menu) {
            c.history.push(c.dots.clone());
            c.last = at;
            let (p, colour) = (at.expect("on it"), c.colour);
            c.paint(p, p, colour);
        }
    }

    pub(super) fn canvas_move(&mut self, p: Point) {
        let at = self.on_canvas(p);
        let Some(c) = self.canvas.as_mut() else { return };
        if let (Some(from), Some(to)) = (c.last, at) {
            let colour = c.colour;
            c.paint(from, to, colour);
            c.last = Some(to);
        }
    }

    pub(super) fn canvas_up(&mut self) {
        if let Some(c) = self.canvas.as_mut() {
            c.last = None;
        }
    }

    /// The user writes in a field himself.
    #[cfg_attr(not(test), allow(dead_code))]
    pub fn he_writes(&mut self, field: &str, text: &str) {
        if let Some(e) = self.windows.iter_mut().filter(|w| w.app == APP).flat_map(|w| &mut w.elements).find(|e| e.name == field) {
            e.value = Some(text.into());
        }
    }

    /// Whether the click is still for what is under it.
    pub(super) fn canvas_click(&mut self, name: &str) -> bool {
        let Some(c) = self.canvas.as_mut() else { return true };
        if std::mem::take(&mut c.menu) {
            return false;
        }
        match name {
            "Shapes" => c.menu = true,
            "Add row" => {
                c.rows += 1;
                c.pending = c.slow;
                self.canvas_rows();
            }
            _ => c.colour = COLOURS.iter().find(|(n, _)| *n == name).map_or(c.colour, |(_, c)| *c),
        }
        true
    }

    pub(super) fn canvas_rows(&mut self) {
        let Some(home) = self.canvas_home() else { return };
        let Some(c) = self.canvas.as_mut() else { return };
        if c.pending > 0 {
            c.pending -= 1;
            return;
        }
        let (id, rows) = (c.window, c.rows);
        if let Some(w) = self.windows.iter_mut().find(|w| w.id == id) {
            w.elements.retain(|e| !e.name.starts_with("Row "));
            w.elements.extend((1..=rows).map(|n| el("text", &format!("Row {n} was added"), home.x + 670, home.y + 190 + n as i32 * 16, 200, 14)));
        }
    }

    pub(super) fn canvas_wheel(&mut self, dy: i32) {
        if self.on_canvas(self.cursor).is_some() {
            if let Some(c) = self.canvas.as_mut() {
                c.scrolled = (c.scrolled - dy / 2).clamp(0, 900);
            }
        }
    }

    pub(super) fn canvas_undo(&mut self) {
        if let Some(c) = self.canvas.as_mut() {
            c.dots = c.history.pop().unwrap_or_default();
        }
    }

    pub(super) fn canvas_pixels(&self) -> Option<(isize, Rect, impl Fn(i32, i32) -> [u8; 3] + '_)> {
        let (home, c) = (self.canvas_home()?, self.canvas.as_ref()?);
        Some((c.window, Rect { x: home.x + VIEW.x, y: home.y + VIEW.y, ..VIEW }, move |x, y| c.dots.get(&(x, y + c.scrolled)).copied().unwrap_or(PAPER)))
    }

    /// After an input of ours: his hand may come now.
    pub(super) fn hand_comes(&mut self) {
        if let Some((n, name, at)) = self.canvas.as_mut().and_then(|c| c.trap.take()) {
            if n > 0 {
                self.canvas.iter_mut().for_each(|c| c.trap = Some((n - 1, name.clone(), at)));
            } else if let Some(home) = self.canvas_home() {
                let id = self.canvas.as_ref().map(|c| c.window);
                self.windows.iter_mut().filter(|w| Some(w.id) == id).for_each(|w| w.elements.push(el("button", &name, home.x + at.x, home.y + at.y, at.width, at.height)));
            }
        }
        let Some(h) = self.hand.as_mut() else { return };
        if h.after > 0 {
            h.after -= 1;
            return;
        }
        let h = self.hand.take().expect("there");
        self.cursor = Point { x: self.cursor.x + h.by.0, y: self.cursor.y + h.by.1 };
        self.canvas_move(self.cursor);
        if let (Some(c), Some(e)) = (h.key, self.focused_mut()) {
            e.value.get_or_insert_with(String::new).push(c);
        }
        h.interrupt.raise(Stop::Takeover);
    }
}
