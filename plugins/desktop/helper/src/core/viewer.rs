//! A viewer on the fake desktop, as some CAD programs are: it tells no names, its buttons are icons and drawn words, some with a tip, and
//! some of them would save, print or close. For trying programs out (survey.rs).

use super::sim::{win, SimDesktop};
use super::{Point, Rect};

pub const APP: &str = "viewer.exe";
const AT: Rect = Rect { x: 40, y: 30, width: 1000, height: 640 };
const VIEW: Rect = Rect { x: 0, y: 60, width: 1000, height: 510 };
/// Name, whether it has a tip, and what a click does.
pub const BUTTONS: [(&str, bool, Does); 14] = [("Reset", true, Does::Reset), ("Play", true, Does::Toggle), ("Explode", true, Does::Redraw), ("Measure", true, Does::Panel), ("Section", false, Does::Flyout), ("Stamps", true, Does::Harm),
    ("Save", true, Does::Harm), ("Print", true, Does::Harm), ("Properties", true, Does::Panel), ("Mass", false, Does::Dialog), ("Parts", true, Does::Panel), ("Help", true, Does::Nothing), ("Layers", true, Does::Stays), ("Close", false, Does::Harm)];
pub const MENUS: [&str; 4] = ["File", "View", "Tools", "Info"];

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Does {
    Reset,
    Toggle,
    Redraw,
    Panel,
    Flyout,
    Dialog,
    Nothing,
    /// It opens something that neither Esc nor the button closes.
    Stays,
    /// Never to be pressed in a trial.
    Harm,
}

pub struct Viewer {
    window: isize,
    pub shift: (i32, i32),
    pub zoom: f64,
    seed: usize,
    panel: Option<usize>,
    on: bool,
    stays: bool,
    down: Option<Point>,
    /// What was pressed, in order.
    pub pressed: Vec<String>,
    pub order: Vec<usize>,
}

fn icon(place: usize) -> Rect {
    Rect { x: 24 + place as i32 * 69, y: 584, width: 40, height: 40 }
}
fn menu(i: usize) -> Rect {
    Rect { x: 180 + i as i32 * 70, y: 18, width: 44, height: 16 }
}

impl SimDesktop {
    /// `order`: the buttons are elsewhere in another version of it.
    pub fn show_survey(&mut self, turned: bool) {
        self.windows.retain(|w| w.app != APP);
        let w = win(APP, "Part - Viewer", AT, [150, 160, 170], Vec::new());
        let order: Vec<usize> = (0..14).map(|i| if turned { (i * 5 + 3) % 14 } else { i }).collect();
        self.viewer = Some(Viewer { window: w.id, shift: (0, 0), zoom: 1.0, seed: 4, panel: None, on: false, stays: false, down: None, pressed: Vec::new(), order });
        self.windows.insert(0, w);
    }

    /// A screen point in the viewer's main window, when that is what lies there.
    fn on_viewer(&self, p: Point) -> Option<Point> {
        let v = self.viewer.as_ref()?;
        let w = self.windows.iter().find(|w| w.rect.contains(p)).filter(|w| w.id == v.window)?;
        Some(Point { x: p.x - w.rect.x, y: p.y - w.rect.y })
    }

    fn close_extras(&mut self, class: &str) -> bool {
        let n = self.windows.len();
        self.windows.retain(|w| w.app != APP || w.owner.is_none() || w.class != class);
        n != self.windows.len()
    }
    fn extra(&mut self, title: &str, class: &str, at: Rect, colour: [u8; 3], front: bool) {
        let mut w = win(APP, title, Rect { x: at.x + AT.x, y: at.y + AT.y, ..at }, colour, Vec::new());
        (w.class, w.owner) = (class.into(), Some(super::Owner { app: APP.into(), ..Default::default() }));
        // A tip never becomes the window in front.
        self.windows.insert(usize::from(!front), w);
    }

    pub(super) fn viewer_move(&mut self, p: Point) {
        if self.viewer.is_none() {
            return;
        }
        self.close_extras("tip");
        if let (Some(q), true) = (self.on_viewer(p), self.held_buttons_none()) {
            let order = self.viewer.as_ref().map(|v| v.order.clone()).unwrap_or_default();
            if let Some(place) = (0..14).find(|i| icon(*i).contains(q)) {
                let (name, tip, _) = BUTTONS[order[place]];
                if tip {
                    self.over = Some({ let mut w = win(APP, name, Rect { x: p.x + 8, y: p.y - 34, width: 70, height: 20 }, [255, 255, 225], Vec::new()); (w.class, w.owner) = ("tip".into(), Some(super::Owner { app: APP.into(), ..Default::default() })); w });
                    return;
                }
            }
        }
        self.over = None;
    }

    pub(super) fn viewer_down(&mut self, p: Point) {
        let q = self.on_viewer(p);
        if let Some(v) = self.viewer.as_mut() {
            v.down = q;
        }
    }

    /// Whether it opened a window, which is in front then.
    pub(super) fn viewer_up(&mut self, p: Point) -> bool {
        let windows = self.windows.len();
        self.viewer_clicked(p);
        self.windows.len() > windows
    }

    fn viewer_clicked(&mut self, p: Point) {
        let Some(q) = self.on_viewer(p) else { return };
        let Some(from) = self.viewer.as_mut().and_then(|v| v.down.take()) else { return };
        // A click beside an open menu or flyout closes it.
        let closed = self.close_extras("menu");
        let v = self.viewer.as_mut().expect("there");
        if (from.x - q.x).abs() + (from.y - q.y).abs() > 6 {
            if VIEW.contains(from) {
                v.shift = (v.shift.0 + q.x - from.x, v.shift.1 + q.y - from.y);
            }
            return;
        }
        if let Some(i) = (0..4).find(|i| menu(*i).contains(q)) {
            v.pressed.push(MENUS[i].into());
            if !closed {
                self.extra("", "menu", Rect { x: menu(i).x, y: 40, width: 140, height: 90 + i as i32 * 20 }, [240, 240, 200 + i as u8 * 10], true);
            }
            return;
        }
        let Some(place) = (0..14).find(|i| icon(*i).contains(q)) else { return };
        let n = v.order[place];
        let (name, _, does) = BUTTONS[n];
        v.pressed.push(name.into());
        match does {
            Does::Reset => (v.shift, v.zoom, v.seed) = ((0, 0), 1.0, 4),
            Does::Toggle => v.on = !v.on,
            Does::Redraw => v.seed = if v.seed == 4 { 9 } else { 4 },
            Does::Panel => v.panel = if v.panel == Some(n) { None } else { Some(n) },
            Does::Stays => v.stays = true,
            Does::Flyout if !closed => self.extra("", "menu", Rect { x: icon(place).x - 20, y: 480, width: 160, height: 90 }, [90, 200, 90], true),
            Does::Dialog => self.extra("Mass of the part", "dialog", Rect { x: 330, y: 200, width: 300, height: 180 }, [230, 230, 235], true),
            _ => {}
        }
    }

    pub(super) fn viewer_wheel(&mut self, dy: i32) {
        if self.on_viewer(self.cursor).is_some_and(|q| VIEW.contains(q)) {
            if let Some(v) = self.viewer.as_mut() {
                v.zoom = (v.zoom * 1.1f64.powf(dy as f64 / 120.0)).clamp(0.2, 5.0);
            }
        }
    }

    pub(super) fn viewer_keys(&mut self, chord: &str) {
        if self.viewer.is_none() {
            return;
        }
        match chord {
            "ESC" => drop(self.close_extras("menu") || self.close_extras("dialog")),
            "H" | "VK48" => { if let Some(v) = self.viewer.as_mut() { (v.shift, v.zoom, v.seed) = ((0, 0), 1.0, 4) } }
            _ => {}
        }
    }

    pub(super) fn viewer_paint(&self, window: isize, paint: &mut dyn FnMut(Rect, [u8; 3])) {
        let Some(v) = self.viewer.as_ref().filter(|v| v.window == window) else { return };
        let on = |r: Rect| Rect { x: r.x + AT.x, y: r.y + AT.y, ..r };
        let clip = |r: Rect, to: Rect| r.intersect(to);
        for i in 0..150 {
            let (x, y) = ((i * 53 + v.seed * 7) as i32 % 560 - 280, (i * 97 + v.seed * 13) as i32 % 300 - 150);
            let place = |n: i32, c: i32, s: i32| c + s + (n as f64 * v.zoom).round() as i32;
            let r = Rect { x: place(x, 500, v.shift.0), y: place(y, 315, v.shift.1), width: ((8 + i as i32 % 40) as f64 * v.zoom) as i32, height: ((6 + i as i32 % 9) as f64 * v.zoom) as i32 };
            if let Some(r) = clip(r, VIEW) {
                paint(on(r), [(i * 37 % 200) as u8, (i * 11 % 120) as u8, 90]);
            }
        }
        if let Some(n) = v.panel {
            paint(on(Rect { x: 760, y: 60, width: 240, height: 510 }), [225, 225, 230]);
            for i in 0..6 + n as i32 {
                paint(on(Rect { x: 775, y: 80 + i * 24, width: 90 + (i * 31 + n as i32 * 17) % 110, height: 9 }), [40, 40, 40]);
            }
        }
        if v.stays {
            paint(on(Rect { x: 0, y: 60, width: 200, height: 510 }), [250, 220, 180]);
        }
        paint(on(Rect { x: 0, y: 0, width: 1000, height: 50 }), [70, 70, 70]);
        paint(on(Rect { x: 0, y: 574, width: 1000, height: 66 }), [76, 76, 76]);
        for (i, m) in MENUS.iter().enumerate() {
            for (k, c) in m.bytes().enumerate() {
                let r = menu(i);
                paint(on(Rect { x: r.x + k as i32 * 10, y: r.y + 2 + c as i32 % 4, width: 6, height: 5 + c as i32 % 7 }), [235, 235, 235]);
            }
        }
        for (place, n) in v.order.iter().enumerate() {
            let r = icon(place);
            for (x, y) in (0..5).flat_map(|y| (0..5).map(move |x| (x, y))) {
                if ((n + 3) * (n + 11) * 7919 ^ (x * 31 + y * 17 + 3) as usize * (104_729 + n * 6007)) % 97 % 2 == 0 {
                    let lit = v.on && BUTTONS[*n].2 == Does::Toggle;
                    paint(on(Rect { x: r.x + x * 8, y: r.y + y * 8, width: 8, height: 8 }), if lit { [250, 200, 60] } else { [240, 240, 240] });
                }
            }
        }
    }
}
