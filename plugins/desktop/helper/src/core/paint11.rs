//! Paint as Windows 11 has it (11.2611, what its control tree told a recording of 2026-12-30): every button has a picture without a name on it, the
//! brushes are half a button and half a list, a cover called "Light Dismiss" lies over the window while something is open, the canvas is called
//! after the tool, and tools bring buttons and sliders of their own.

use super::basics::{Basics, PAPER};
use super::sim::el;
use super::{Element, Point, Rect};

#[derive(Default)]
pub struct Real {
    /// 1 to 40.
    pub size: i32,
    opacity: i32,
    pub zoom: i32,
    /// The text tool leaves a box with its own bar and a sheet over the window; only Esc or a click takes it away.
    pub boxes: bool,
    /// A shape just drawn is still chosen: a dashed frame and handles around it, until a click beside it.
    pub picked: Option<Rect>,
    /// The pencil has a size of its own.
    pub fine: i32,
    brush: &'static str,
    open: &'static str,
}
const TOOLS: [(&str, &str); 6] = [("Pencil", "PencilTool"), ("Eraser", "EraserTool"), ("Fill", "FillTool"), ("Text", "TextTool"), ("Color picker", "ColorPickerTool"), ("Magnifier", "MagnifierTool")];
/// Its palette, in two rows.
const COLOURS: [(&str, [u8; 3]); 20] = [("Black", [0; 3]), ("Gray", [127; 3]), ("Dark red", [136, 0, 21]), ("Red", [237, 28, 36]), ("Orange", [255, 127, 39]), ("Yellow", [255, 242, 0]), ("Green", [34, 177, 76]), ("Turquoise", [0, 162, 232]), ("Indigo", [63, 72, 204]), ("Purple", [163, 73, 164]),
    ("White", [255; 3]), ("Light gray", [195; 3]), ("Brown", [185, 122, 87]), ("Rose", [255, 174, 201]), ("Gold", [255, 201, 14]), ("Light yellow", [239, 228, 176]), ("Lime", [181, 230, 29]), ("Light turquoise", [153, 217, 234]), ("Blue-gray", [112, 146, 190]), ("Lavender", [200, 191, 231])];
const fn swatch(i: usize) -> Rect { Rect { x: 700 + (i % 10) as i32 * 26, y: 56 + (i / 10) as i32 * 26, width: 20, height: 20 } }
pub fn swatches() -> impl Iterator<Item = (Rect, [u8; 3])> { COLOURS.iter().enumerate().map(|(i, c)| (swatch(i), c.1)) }
const SIZE: Rect = Rect { x: 30, y: 170, width: 24, height: 160 };
/// The shapes have the slider elsewhere, and longer.
fn size(tool: &str) -> Rect { if shape(tool) { Rect { y: 140, height: 210, ..SIZE } } else { SIZE } }
fn shape(tool: &str) -> bool { matches!(tool, "Line" | "Oval" | "Rectangle") }
const OPACITY: Rect = Rect { x: 30, y: 370, width: 24, height: 160 };

impl Real {
    pub fn new() -> Self { Real { size: 5, opacity: 100, zoom: 100, boxes: false, picked: None, fine: 1, brush: "Brush", open: "" } }
    pub fn width(&self, tool: &str) -> i32 { if tool == "Pencil" { self.fine } else { self.size } }
    pub fn is_open(&self) -> bool { !self.open.is_empty() }
    pub fn close(&mut self) { self.open = "" }
    pub fn text_box(&mut self) { if self.boxes { self.open = "Text" } }
}

pub fn elements(b: &Basics, r: &Real, at: Rect, cursor: Point) -> Vec<Element> {
    let (x, y, mut all) = (at.x, at.y, Vec::new());
    let mut put = |role: &str, name: &str, id: &str, r: Rect, state: Option<&'static str>, opens: bool| all.push(Element { automation_id: (!id.is_empty()).then(|| id.into()), state, opens, ..el(role, name, x + r.x, y + r.y, r.width, r.height) });
    let place = |x, y, width, height| Rect { x, y, width, height };
    let draws = matches!(b.tool.as_str(), "Pencil" | "Eraser" | "Brushes") || shape(&b.tool);
    put("button", "Signed in as sam.example@mail.example", "", place(780, 4, 60, 26), None, false);
    put("menu item", "System", "", place(4, 4, 24, 24), None, true);
    for (i, n) in ["Minimize", "Maximize", "Close"].iter().enumerate() { put("button", n, n, place(870 + i as i32 * 42, 4, 40, 26), None, false) }
    put("menu item", "File", "", place(20, 32, 40, 22), None, true);
    put("button", "Undo", "", place(100, 32, 24, 22), None, false);
    put("pane", "", "scrollViewer", place(0, 150, 1000, 450), None, false);
    put("group", &format!("Using {} tool on Canvas", if b.tool == "Brushes" { r.brush } else { &b.tool }), "image", PAPER, None, false);
    for (i, (n, id)) in TOOLS.iter().enumerate() {
        let at = place(20 + i as i32 * 40, 60, 34, 34);
        put("button", n, id, at, Some(if b.tool == *n { "on" } else { "off" }), false);
        put("button", "", "", at, None, false);
        put("image", "", "", place(at.x + 5, at.y + 5, 24, 24), None, false);
    }
    put("radio button", "Brushes", "BrushesSplitButton", place(320, 54, 44, 60), Some(if r.open == "Brushes" { "expanded" } else if b.tool == "Brushes" { "selected" } else { "collapsed" }), true);
    put("image", "", "", place(326, 58, 32, 32), None, false);
    put("button", "Stickers", "", place(376, 54, 50, 60), Some(if r.open == "Stickers" { "expanded" } else { "collapsed" }), true);
    for (i, n) in ["Line", "Oval", "Rectangle"].iter().enumerate() { let at = place(450 + i as i32 * 40, 60, 34, 30); put("list item", n, "", at, None, false); put("button", n, "", at, Some(if b.tool == *n { "on" } else { "off" }), false); put("image", "", "", place(at.x + 5, at.y + 5, 20, 20), None, false) }
    put("radio button", &format!("Color 1: {}", COLOURS.iter().find(|c| c.1 == b.colour).map_or("Black", |c| c.0)), "", place(660, 60, 30, 26), Some("selected"), false);
    for (i, (n, _)) in COLOURS.iter().enumerate() { put("list item", n, "", swatch(i), None, false) }
    if b.tool == "Eraser" { put("button", "Generative erase", "", place(600, 60, 60, 30), None, false) }
    if draws {
        for (n, at, part) in [("Size", size(&b.tool), (r.width(&b.tool) - 1) * 100 / 39), ("Opacity", OPACITY, r.opacity)] {
            put("slider", n, "", at, None, false);
            put("thumb", "", "", place(at.x, at.y + (at.height - 10) * (100 - part) / 100, 24, 10), None, false);
        }
    }
    let q = Point { x: cursor.x - x - PAPER.x, y: cursor.y - y - PAPER.y };
    if q.x >= 0 && q.y >= 0 && q.x < PAPER.width && q.y < PAPER.height { put("text", &format!("{}, {}px", q.x, q.y), "", place(20, 610, 90, 20), None, false) }
    put("text", "640 × 340px", "", place(200, 610, 120, 20), None, false);
    put("combo box", "Zoom", "ZoomValuesComboBox", place(700, 610, 70, 20), Some("collapsed"), false);
    put("slider", "Zoom", "ZoomSliderControl", place(790, 610, 100, 20), None, false);
    put("button", "Zoom in", "", place(900, 610, 24, 20), None, false);
    if r.is_open() {
        put("button", "Close", "Light Dismiss", place(0, 0, 1000, 640), None, false);
        let (left, names): (i32, &[(&str, &str)]) = match r.open {
            "Brushes" => (320, &[("menu item", "Brush"), ("menu item", "Marker"), ("menu item", "Crayon")]),
            "Stickers" => (376, &[("text", "Collection"), ("list item", "Collection sticker"), ("button", "Generate stickers")]),
            "Text" => (420, &[("button", "Bold"), ("button", "Italic")]),
            "File" => (20, &[("menu item", "New"), ("menu item", "Open"), ("menu item", "Save"), ("menu item", "Exit")]),
            _ => (4, &[("menu item", "Move"), ("menu item", "Size")]),
        };
        for (i, (role, n)) in names.iter().enumerate() { put(role, n, "", place(left, 118 + i as i32 * 34, 180, 30), None, false) }
    }
    for e in &mut all {
        match e.name.as_str() { "Size" if e.role == "slider" => e.value = Some(match r.width(&b.tool) { 1 => "1 pixel".into(), n => format!("{n} pixels") }), "Zoom" if e.role == "slider" => e.value = Some(format!("{} percent", r.zoom)), "Opacity" => e.value = Some(format!("{}%", r.opacity)), "Zoom" => e.value = Some("100%".into()), "Undo" => e.enabled = b.drawn(), _ => {} }
    }
    all
}

/// What a click does here. True: its window goes, or it did what no test may do.
pub fn click(b: &mut Basics, r: &mut Real, name: &str, at: Point) -> bool {
    if !name.is_empty() && !name.starts_with("Using ") { r.picked = None }
    let part = |s: Rect| ((s.y + s.height - 5 - at.y) * 100 / (s.height - 10)).clamp(0, 100);
    match name {
        // The box is there as long as he writes in it.
        _ if r.open == "Text" && name.starts_with("Using ") => {}
        _ if r.is_open() => {
            let gone = matches!(name, "New" | "Open" | "Save" | "Exit" | "Generate stickers");
            if let Some(n) = ["Brush", "Marker", "Crayon"].into_iter().find(|n| *n == name) { (b.tool, r.brush) = ("Brushes".into(), n) }
            r.close();
            return gone;
        }
        "Close" | "Minimize" | "Maximize" | "Generative erase" => return true,
        // Above it chooses the brush that is on it; the list comes only below.
        "Brushes" if at.y < 92 => b.tool = name.into(),
        "Brushes" => r.open = "Brushes",
        "Stickers" => r.open = "Stickers",
        "File" => r.open = "File",
        "System" => r.open = "System",
        "Size" => { let n = 1 + part(size(&b.tool)) * 39 / 100; if b.tool == "Pencil" { r.fine = n } else { r.size = n } }
        "Opacity" => r.opacity = part(OPACITY),
        "Undo" => b.undo(),
        "Zoom in" => r.zoom += 100,
        n if COLOURS.iter().any(|c| c.0 == n) => b.colour = COLOURS.iter().find(|c| c.0 == n).map_or([0; 3], |c| c.1),
        n if TOOLS.iter().any(|t| t.0 == n) || matches!(n, "Line" | "Oval" | "Rectangle") => b.tool = n.into(),
        _ => {}
    }
    false
}
