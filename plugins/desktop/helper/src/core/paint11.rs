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
    pub opacity: i32,
    pub zoom: i32,
    /// The text tool leaves a box with its own bar and a sheet over the window; only Esc or a click takes it away.
    pub boxes: bool,
    /// A shape just drawn is still chosen: a dashed frame and handles around it, until a click beside it.
    pub picked: Option<Rect>,
    /// The pencil has a size of its own.
    pub fine: i32,
    brush: &'static str,
    open: &'static str,
    /// All its shapes, and what turns and mirrors the paper.
    pub gallery: bool,
    pub dead: bool,
    /// Its bars come later than its paper; and below this width the colours are folded into one button.
    pub late: Option<(std::time::Instant, u64)>,
    pub folds: i32,
}
/// Corners of the shapes in their box, 0 to 100.
pub const SHAPES: [(&str, &[(i32, i32)]); 18] = [
    ("Triangle", &[(50, 0), (100, 100), (0, 100)]), ("Right triangle", &[(0, 0), (100, 100), (0, 100)]), ("Diamond", &[(50, 0), (100, 50), (50, 100), (0, 50)]),
    ("Pentagon", &[(50, 0), (100, 38), (81, 100), (19, 100), (0, 38)]), ("Hexagon", &[(25, 0), (75, 0), (100, 50), (75, 100), (25, 100), (0, 50)]),
    ("Right arrow", &[(0, 25), (60, 25), (60, 0), (100, 50), (60, 100), (60, 75), (0, 75)]), ("Left arrow", &[(100, 25), (40, 25), (40, 0), (0, 50), (40, 100), (40, 75), (100, 75)]),
    ("Up arrow", &[(25, 100), (25, 40), (0, 40), (50, 0), (100, 40), (75, 40), (75, 100)]), ("Down arrow", &[(25, 0), (25, 60), (0, 60), (50, 100), (100, 60), (75, 60), (75, 0)]),
    ("Four-point star", &[(50, 0), (62, 38), (100, 50), (62, 62), (50, 100), (38, 62), (0, 50), (38, 38)]), ("Five-point star", &[(50, 0), (62, 36), (100, 38), (70, 60), (81, 100), (50, 75), (19, 100), (30, 60), (0, 38), (38, 36)]),
    ("Six-point star", &[(50, 0), (65, 25), (100, 25), (82, 50), (100, 75), (65, 75), (50, 100), (35, 75), (0, 75), (18, 50), (0, 25), (35, 25)]), ("Rounded rectangle", &[(8, 0), (92, 0), (100, 8), (100, 92), (92, 100), (8, 100), (0, 92), (0, 8)]),
    ("Rectangular callout", &[(0, 0), (100, 0), (100, 75), (45, 75), (25, 100), (25, 75), (0, 75)]), ("Oval callout", &[(50, 0), (90, 12), (100, 40), (85, 68), (45, 78), (20, 100), (24, 72), (0, 40), (10, 12)]),
    ("Cloud callout", &[(30, 5), (50, 0), (72, 6), (95, 20), (100, 45), (85, 70), (50, 78), (18, 100), (20, 72), (0, 45), (8, 18)]), ("Heart", &[(50, 20), (75, 0), (100, 28), (50, 100), (0, 28), (25, 0)]), ("Lightning", &[(40, 0), (65, 30), (58, 36), (82, 60), (74, 66), (100, 100), (45, 72), (54, 66), (22, 46), (32, 40), (0, 14)]),
];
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
    pub fn new() -> Self { Real { size: 5, opacity: 100, zoom: 100, boxes: false, picked: None, fine: 1, brush: "Brush", open: "", gallery: false, dead: false, late: None, folds: 0 } }
    pub fn colours_seen(&self, width: i32) -> bool { width >= self.folds && self.late.is_none_or(|(at, ms)| at.elapsed().as_millis() as u64 >= ms) }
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
    if r.gallery {
        for (i, (n, _)) in SHAPES.iter().enumerate() { let at = place(60 + i as i32 * 36, 120, 32, 26); put("list item", n, "", at, None, false); put("button", n, "", at, Some(if b.tool == *n { "on" } else { "off" }), false) }
        for (i, n) in ["Rotate", "Flip"].iter().enumerate() { put("button", n, "", place(880 + i as i32 * 46, 60, 42, 30), Some(if r.open == *n { "expanded" } else { "collapsed" }), true) }
    }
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
    put("button", "Zoom out", "", place(764 - 90, 610, 24, 20), None, false);
    put("button", "Zoom in", "", place(900, 610, 24, 20), None, false);
    if r.is_open() {
        put("button", "Close", "Light Dismiss", place(0, 0, 1000, 640), None, false);
        let (left, names): (i32, &[(&str, &str)]) = match r.open {
            "Brushes" => (320, &[("menu item", "Brush"), ("menu item", "Marker"), ("menu item", "Crayon")]),
            "Stickers" => (376, &[("text", "Collection"), ("list item", "Collection sticker"), ("button", "Generate stickers")]),
            "Text" => (420, &[("button", "Bold"), ("button", "Italic")]),
            "Rotate" => (800, &[("menu item", "Rotate 180°")]),
            "Flip" => (800, &[("menu item", "Flip horizontal"), ("menu item", "Flip vertical")]),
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
            if matches!(name, "Rotate 180°" | "Flip horizontal" | "Flip vertical") {
                b.history.push(b.paper.clone());
                let (w, h, was) = (PAPER.width, PAPER.height, b.paper.clone());
                for (i, p) in b.paper.iter_mut().enumerate() { let (x, y) = (i as i32 % w, i as i32 / w); let (x, y) = match name { "Flip horizontal" => (w - 1 - x, y), "Flip vertical" => (x, h - 1 - y), _ => (w - 1 - x, h - 1 - y) }; *p = was[(y * w + x) as usize] }
            }
            return gone;
        }
        "Close" | "Minimize" | "Maximize" | "Generative erase" => return true,
        // Above it chooses the brush that is on it; the list comes only below.
        "Brushes" if at.y < 92 => b.tool = name.into(),
        "Brushes" => r.open = "Brushes",
        "Stickers" => r.open = "Stickers",
        "Rotate" => r.open = "Rotate",
        "Flip" => r.open = "Flip",
        // One of them is broken: it leaves the tool that was there.
        "Hexagon" if r.dead => {}
        n if r.gallery && SHAPES.iter().any(|s| s.0 == n) => b.tool = n.into(),
        "File" => r.open = "File",
        "System" => r.open = "System",
        "Size" => { let n = 1 + part(size(&b.tool)) * 39 / 100; if b.tool == "Pencil" { r.fine = n } else { r.size = n } }
        "Opacity" => r.opacity = part(OPACITY),
        "Undo" => b.undo(),
        "Zoom in" => r.zoom += 100,
        "Zoom out" => r.zoom = (r.zoom - 100).max(100),
        n if COLOURS.iter().any(|c| c.0 == n) => b.colour = COLOURS.iter().find(|c| c.0 == n).map_or([0; 3], |c| c.1),
        n if TOOLS.iter().any(|t| t.0 == n) || matches!(n, "Line" | "Oval" | "Rectangle") => b.tool = n.into(),
        _ => {}
    }
    false
}
