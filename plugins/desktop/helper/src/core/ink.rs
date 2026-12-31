//! Drawing with real transparency: a picture in memory whose background lets the screen through and whose text does not.
//! The platform only tells how wide a text is and which pixels it covers (`Type`); everything else is computed here.
//!
//! Text stays readable on any background because each letter lies on its own dark halo, which lets much less through than
//! the panel around it (`HALO`). The contrast test at the end measures finished pictures on white, black and between.

use super::overlay::Color;
use super::Rect;

/// How much of the screen the panel hides, normally and while a pointer is over it; and the halo around letters.
pub const PANEL: f32 = 0.62;
pub const FADED: f32 = 0.35;
const HALO: f32 = 0.86;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Font {
    pub px: i32,
    pub bold: bool,
    pub emoji: bool,
}

/// What the platform's text drawing has to give. All sizes are pixels.
pub trait Type {
    fn width(&mut self, text: &str, font: Font) -> i32;
    /// Coverage (0-255) of `text` in a box, left-aligned and vertically centred.
    fn mask(&mut self, text: &str, font: Font, width: i32, height: i32) -> Option<Vec<u8>>;
}

/// For pictures without words.
pub struct NoType;
impl Type for NoType {
    fn width(&mut self, _: &str, _: Font) -> i32 { 0 }
    fn mask(&mut self, _: &str, _: Font, _: i32, _: i32) -> Option<Vec<u8>> { None }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Icon {
    Check,
    Cross,
    Play,
    Ring,
    /// Filled: the row it is at.
    Dot,
    /// Something waits.
    Bang,
    Up,
    Down,
    Left,
    Right,
    File,
    /// A mouse with this button filled.
    MouseRight,
    MouseMiddle,
    /// How much is seen through the list.
    Half,
}

/// One step of a picture, in units of 1/96 inch.
#[derive(Debug, Clone, PartialEq)]
pub enum Ink {
    Round { rect: Rect, radius: i32, color: Color, alpha: f32 },
    Icon { icon: Icon, rect: Rect, color: Color },
    /// The icon of a program.
    Logo { icon: std::sync::Arc<super::frame::Bgra>, rect: Rect },
    /// PKM's own pointer, its tip at `x`, `y`; `alpha`: how much is left of it while it fades.
    Arrow { x: i32, y: i32, color: Color, alpha: f32 },
    /// Around a click.
    Ring { x: i32, y: i32, radius: i32, color: Color, alpha: f32 },
    /// A line from point to point; `head`: from a dot to an arrow's head.
    Path { points: Vec<(i32, i32)>, color: Color, alpha: f32, head: bool },
    /// The rows `from` to `from + rect.height` (units) of a picture that is `rect.width` wide.
    Picture { picture: std::sync::Arc<Picture>, rect: Rect, from: i32 },
    /// One line, cut with "…". `keys`: draw the word Esc as a key.
    Line { text: String, rect: Rect, size: i32, bold: bool, color: Color, keys: bool, center: bool },
}

/// A picture for the list: RGB, top-down. Only ever in memory.
#[derive(PartialEq)]
pub struct Picture {
    pub width: i32,
    pub height: i32,
    pub rgb: Vec<u8>,
}

impl std::fmt::Debug for Picture {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}x{}", self.width, self.height)
    }
}

impl Picture {
    pub fn read(jpeg: &[u8]) -> Result<Picture, String> {
        let mut decoder = zune_jpeg::JpegDecoder::new(jpeg);
        let rgb = decoder.decode().map_err(|e| format!("the picture cannot be read: {e:?}"))?;
        let (width, height) = decoder.dimensions().ok_or("the picture has no size")?;
        if width == 0 || height == 0 || rgb.len() < width * height * 3 {
            return Err("the picture is not a colour picture".into());
        }
        Ok(Picture { width: width as i32, height: height as i32, rgb })
    }
    /// One below the other, with a grey line between.
    pub fn below(all: &[Picture]) -> Picture {
        const LINE: i32 = 4;
        let width = all.iter().map(|p| p.width).max().unwrap_or(1);
        let mut rgb = Vec::new();
        for (i, p) in all.iter().enumerate() {
            if i > 0 {
                rgb.extend(std::iter::repeat_n(150, (width * LINE * 3) as usize));
            }
            for row in p.rgb.chunks_exact(p.width as usize * 3).take(p.height as usize) {
                rgb.extend(row);
                rgb.extend(std::iter::repeat_n(255, ((width - p.width) * 3) as usize));
            }
        }
        Picture { width, height: (rgb.len() / (width as usize * 3)) as i32, rgb }
    }
    /// As the clipboard of Windows takes a picture (CF_DIB): the rows from below, blue first, each filled up to four bytes.
    pub fn dib(&self) -> Vec<u8> {
        let (row, pad) = (self.width as usize * 3, (4 - self.width as usize * 3 % 4) % 4);
        let mut out = Vec::with_capacity(40 + (row + pad) * self.height as usize);
        for n in [40, self.width, self.height, 1 | 24 << 16, 0, ((row + pad) * self.height as usize) as i32, 0, 0, 0, 0] {
            out.extend(n.to_le_bytes());
        }
        for line in self.rgb.chunks_exact(row).take(self.height as usize).rev() {
            out.extend(line.chunks_exact(3).flat_map(|c| [c[2], c[1], c[0]]));
            out.extend(std::iter::repeat_n(0, pad));
        }
        out
    }
    /// With `steps` on it. `scale`: how much larger than usual, as it is made smaller for the list.
    pub fn with(mut self, steps: &[Ink], scale: f64, letters: &mut dyn Type) -> Picture {
        let Ok(over) = compose(self.width, self.height, scale, steps, letters) else { return self };
        for (to, from) in self.rgb.chunks_exact_mut(3).zip(over.px.chunks_exact(4)).filter(|(_, from)| from[3] > 0) {
            for c in 0..3 {
                to[c] = (from[2 - c] as u32 + to[c] as u32 * (255 - from[3] as u32) / 255).min(255) as u8;
            }
        }
        self
    }
    /// How high it is at this width.
    pub fn high(&self, width: i32) -> i32 {
        (width as i64 * self.height as i64 / self.width.max(1) as i64) as i32
    }
}

/// Premultiplied BGRA, top-down.
pub struct Canvas {
    pub width: i32,
    pub height: i32,
    pub px: Vec<u8>,
    /// Halos without their letters: what a text is read against (the contrast test).
    bare: bool,
}

fn channels(c: Color) -> [f32; 3] {
    [(c >> 16 & 255) as f32, (c >> 8 & 255) as f32, (c & 255) as f32]
}

impl Canvas {
    pub fn new(width: i32, height: i32) -> Canvas {
        let (width, height) = (width.max(1), height.max(1));
        Canvas { width, height, px: vec![0; width as usize * height as usize * 4], bare: false }
    }

    fn index(&self, x: i32, y: i32) -> Option<usize> {
        (x >= 0 && y >= 0 && x < self.width && y < self.height).then(|| (y as usize * self.width as usize + x as usize) * 4)
    }

    /// Smaller than it is: each pixel is the mean of those it stands for. `from`: how far down in the picture it begins, `whole`: its
    /// width here.
    fn picture(&mut self, p: &Picture, r: Rect, from: i32) {
        let k = p.width as f64 / r.width.max(1) as f64;
        for y in 0..r.height {
            let (top, bottom) = (((y + from) as f64 * k) as i32, (((y + from + 1) as f64 * k) as i32).max(((y + from) as f64 * k) as i32 + 1));
            if top >= p.height {
                break;
            }
            for x in 0..r.width {
                let (left, right) = ((x as f64 * k) as i32, (((x + 1) as f64 * k) as i32).max((x as f64 * k) as i32 + 1));
                let (mut sum, mut n) = ([0u32; 3], 0u32);
                for py in top..bottom.min(p.height) {
                    for px in left..right.min(p.width) {
                        let i = (py as usize * p.width as usize + px as usize) * 3;
                        for c in 0..3 { sum[c] += p.rgb[i + c] as u32; }
                        n += 1;
                    }
                }
                if n > 0 {
                    // The canvas is blue first.
                    self.put(r.x + x, r.y + y, [2, 1, 0].map(|c| (sum[c] / n) as f32), 1.0);
                }
            }
        }
    }

    fn put(&mut self, x: i32, y: i32, color: [f32; 3], alpha: f32) {
        let Some(i) = self.index(x, y).filter(|_| alpha > 0.0) else { return };
        for (c, value) in color.iter().enumerate() {
            self.px[i + c] = (value * alpha + self.px[i + c] as f32 * (1.0 - alpha)).round() as u8;
        }
        self.px[i + 3] = (255.0 * alpha + self.px[i + 3] as f32 * (1.0 - alpha)).round() as u8;
    }

    /// Fill where `distance` (px, negative inside) says, with a smooth edge.
    fn fill(&mut self, r: Rect, color: Color, alpha: f32, distance: impl Fn(f32, f32) -> f32) {
        for y in r.y..r.y + r.height {
            for x in r.x..r.x + r.width {
                let inside = (0.5 - distance((x - r.x) as f32 + 0.5, (y - r.y) as f32 + 0.5)).clamp(0.0, 1.0);
                self.put(x, y, channels(color), alpha * inside);
            }
        }
    }

    fn round(&mut self, r: Rect, radius: f32, color: Color, alpha: f32) {
        let (hw, hh) = (r.width as f32 / 2.0, r.height as f32 / 2.0);
        let radius = radius.min(hw).min(hh);
        self.fill(r, color, alpha, |x, y| {
            let (dx, dy) = ((x - hw).abs() - hw + radius, (y - hh).abs() - hh + radius);
            dx.max(0.0).hypot(dy.max(0.0)) + dx.max(dy).min(0.0) - radius
        });
    }

    /// Paint `mask` in `color`. Where the picture lets the screen through, the letters get their halo first.
    fn cover(&mut self, r: Rect, mask: &[u8], color: Color, scale: f32) {
        let (spread, soft) = ((4.0 * scale).round() as i32, (2.0 * scale).round() as i32);
        let edge = spread + soft;
        let (w, h) = (r.width + 2 * edge, r.height + 2 * edge);
        let mut halo = vec![0f32; (w * h) as usize];
        for y in 0..r.height {
            for x in 0..r.width {
                halo[((y + edge) * w + x + edge) as usize] = (mask[(y * r.width + x) as usize] as f32 / 128.0).min(1.0);
            }
        }
        // Widen by `spread`, then soften by `soft`: full strength up to spread - soft px from a letter, gone after both.
        for (by, widest) in [(spread, true), (soft, false)] {
            for (step, line) in [(1, false), (w, true)] {
                let from = halo.clone();
                for y in 0..h {
                    for x in 0..w {
                        let (at, end) = if line { (y, h) } else { (x, w) };
                        let near = (at - by).max(0)..=(at + by).min(end - 1);
                        let value = |k: i32| from[(y * w + x + (k - at) * step) as usize];
                        halo[(y * w + x) as usize] = if widest { near.map(value).fold(0.0, f32::max) } else {
                            near.map(value).sum::<f32>() / (2 * by + 1) as f32
                        };
                    }
                }
            }
        }
        for y in 0..h {
            for x in 0..w {
                let Some(i) = self.index(r.x - edge + x, r.y - edge + y) else { continue };
                let (have, want) = (self.px[i + 3] as f32 / 255.0, HALO * halo[(y * w + x) as usize]);
                // Never outside the panel (its corners), never over something that already hides the screen.
                if have > 0.0 && have < want {
                    for (c, value) in channels(super::overlay::DARK).iter().enumerate() {
                        self.px[i + c] = (value * want).round() as u8;
                    }
                    self.px[i + 3] = (255.0 * want).round() as u8;
                }
            }
        }
        if self.bare {
            return;
        }
        for y in 0..r.height {
            for x in 0..r.width {
                self.put(r.x + x, r.y + y, channels(color), mask[(y * r.width + x) as usize] as f32 / 255.0);
            }
        }
    }

    /// A pointer with a white edge and a dark one around it, so that it shows on any background. The tip is exactly at `x`, `y`.
    fn arrow(&mut self, x: i32, y: i32, color: Color, alpha: f32, scale: f32) {
        const SHAPE: [(f32, f32); 7] = [(0.0, 0.0), (0.0, 20.5), (4.8, 16.0), (8.0, 23.2), (11.2, 21.8), (8.1, 14.7), (14.6, 14.7)];
        let distance = |px: f32, py: f32| {
            let (px, py) = (px / scale, py / scale);
            let (mut inside, mut least) = (false, f32::MAX);
            for (i, a) in SHAPE.iter().enumerate() {
                let b = SHAPE[(i + 1) % SHAPE.len()];
                let (dx, dy, wx, wy) = (b.0 - a.0, b.1 - a.1, px - a.0, py - a.1);
                let t = ((wx * dx + wy * dy) / (dx * dx + dy * dy)).clamp(0.0, 1.0);
                least = least.min((wx - t * dx).hypot(wy - t * dy));
                if (a.1 > py) != (b.1 > py) && px < (b.0 - a.0) * (py - a.1) / (b.1 - a.1) + a.0 {
                    inside = !inside;
                }
            }
            if inside { -least } else { least }
        };
        let edge = (3.0 * scale).ceil() as i32;
        let (width, height) = ((15.0 * scale).ceil() as i32 + 2 * edge, (24.0 * scale).ceil() as i32 + 2 * edge);
        for (grow, paint) in [(2.4, 0x0026_1A1D), (1.6, 0x00FF_FFFF), (0.0, color)] {
            self.fill(Rect { x: x - edge, y: y - edge, width, height }, paint, alpha, |px, py| (distance(px - edge as f32, py - edge as f32) - grow) * scale);
        }
    }

    fn ring(&mut self, x: i32, y: i32, radius: f32, color: Color, alpha: f32, scale: f32) {
        let r = radius.ceil() as i32 + (3.0 * scale).ceil() as i32;
        let area = Rect { x: x - r, y: y - r, width: 2 * r + 1, height: 2 * r + 1 };
        for (half, paint) in [(2.4, 0x00FF_FFFF), (1.5, color)] {
            self.fill(area, paint, alpha, |px, py| ((px - r as f32 - 0.5).hypot(py - r as f32 - 0.5) - radius).abs() - half * scale);
        }
    }

    /// Dark at its edges, so that it shows on any background.
    fn path(&mut self, points: &[(f32, f32)], color: Color, alpha: f32, scale: f32, head: bool) {
        let half = if head { 2.0 } else { 1.5 };
        let mut lines: Vec<[(f32, f32); 2]> = points.windows(2).map(|w| [w[0], w[1]]).filter(|[a, b]| a != b).collect();
        if let Some([a, b]) = lines.last().copied().filter(|_| head) {
            let (dx, dy) = (a.0 - b.0, a.1 - b.1);
            let k = 11.0 * scale / dx.hypot(dy);
            let (dx, dy) = (dx * k, dy * k);
            lines.extend([[b, (b.0 + dx * 0.82 - dy * 0.57, b.1 + dy * 0.82 + dx * 0.57)], [b, (b.0 + dx * 0.82 + dy * 0.57, b.1 + dy * 0.82 - dx * 0.57)]]);
        }
        for (grow, paint) in [(1.4, 0x0026_1A1D), (0.0, color)] {
            for [a, b] in &lines {
                let edge = ((half + grow + 1.0) * scale).ceil();
                let (x, y) = ((a.0.min(b.0) - edge).floor(), (a.1.min(b.1) - edge).floor());
                let area = Rect { x: x as i32, y: y as i32, width: ((a.0 - b.0).abs() + 2.0 * edge).ceil() as i32 + 1, height: ((a.1 - b.1).abs() + 2.0 * edge).ceil() as i32 + 1 };
                let (dx, dy) = (b.0 - a.0, b.1 - a.1);
                self.fill(area, paint, alpha, |px, py| {
                    let (wx, wy) = (px + x - a.0, py + y - a.1);
                    let t = ((wx * dx + wy * dy) / (dx * dx + dy * dy)).clamp(0.0, 1.0);
                    (wx - t * dx).hypot(wy - t * dy) - (half + grow) * scale
                });
            }
            if let Some(start) = points.first().filter(|_| head) {
                let r = (4.0 + grow) * scale;
                let area = Rect { x: (start.0 - r) as i32 - 1, y: (start.1 - r) as i32 - 1, width: 2 * r as i32 + 4, height: 2 * r as i32 + 4 };
                self.fill(area, paint, alpha, |px, py| (px + area.x as f32 - start.0).hypot(py + area.y as f32 - start.1) - r);
            }
        }
    }

    fn icon(&mut self, icon: Icon, r: Rect, color: Color, scale: f32) {
        let s = r.width as f32;
        let line = |x: f32, y: f32, (ax, ay): (f32, f32), (bx, by): (f32, f32)| {
            let (px, py, dx, dy) = (x / s - ax, y / s - ay, bx - ax, by - ay);
            let t = ((px * dx + py * dy) / (dx * dx + dy * dy)).clamp(0.0, 1.0);
            (px - t * dx).hypot(py - t * dy) * s
        };
        let half = 1.1 * scale;
        let distance = |x: f32, y: f32| match icon {
            Icon::Check => line(x, y, (0.12, 0.52), (0.4, 0.8)).min(line(x, y, (0.4, 0.8), (0.88, 0.22))) - half,
            Icon::Cross => line(x, y, (0.18, 0.18), (0.82, 0.82)).min(line(x, y, (0.82, 0.18), (0.18, 0.82))) - half,
            Icon::Ring => ((x - s / 2.0).hypot(y - s / 2.0) - s * 0.36).abs() - half * 0.8,
            Icon::Dot => (x - s / 2.0).hypot(y - s / 2.0) - s * 0.36,
            Icon::Bang => (line(x, y, (0.5, 0.12), (0.5, 0.58)) - half * 1.5).min((x - s * 0.5).hypot(y - s * 0.86) - half * 1.6),
            Icon::Play => (s * 0.2 - x).max((x - s * 0.9) * 0.55 + (y - s / 2.0).abs() * 0.84),
            // A ring, its left half filled.
            Icon::Half => {
                let r = (x - s / 2.0).hypot(y - s / 2.0) - s * 0.36;
                (r.abs() - half * 0.8).min(r.max(x - s / 2.0))
            }
            Icon::Left => line(x, y, (0.65, 0.2), (0.35, 0.5)).min(line(x, y, (0.35, 0.5), (0.65, 0.8))) - half,
            Icon::Right => line(x, y, (0.35, 0.2), (0.65, 0.5)).min(line(x, y, (0.65, 0.5), (0.35, 0.8))) - half,
            // A sheet with a turned corner.
            Icon::File => line(x, y, (0.2, 0.08), (0.58, 0.08)).min(line(x, y, (0.58, 0.08), (0.82, 0.32))).min(line(x, y, (0.82, 0.32), (0.82, 0.92)))
                .min(line(x, y, (0.82, 0.92), (0.2, 0.92))).min(line(x, y, (0.2, 0.92), (0.2, 0.08)))
                .min(line(x, y, (0.56, 0.1), (0.56, 0.34))).min(line(x, y, (0.56, 0.34), (0.8, 0.34))) - half * 0.8,
            Icon::MouseRight | Icon::MouseMiddle => {
                let (dx, dy) = ((x - s * 0.5).abs(), (y - s * 0.5).abs() - s * 0.16);
                let body = dx.hypot(dy.max(0.0)) - s * 0.3;
                let button = if icon == Icon::MouseRight { body.max(s * 0.5 - x) } else { dx - s * 0.09 };
                (body.abs() - half * 0.7).min(line(x, y, (0.2, 0.46), (0.8, 0.46)) - half * 0.6).min(button.max(body).max(y - s * 0.46))
            }
            Icon::Up => line(x, y, (0.2, 0.65), (0.5, 0.35)).min(line(x, y, (0.5, 0.35), (0.8, 0.65))) - half,
            Icon::Down => line(x, y, (0.2, 0.35), (0.5, 0.65)).min(line(x, y, (0.5, 0.65), (0.8, 0.35))) - half,
        };
        let mask: Vec<u8> = (0..r.height).flat_map(|y| (0..r.width).map(move |x| (x, y)))
            .map(|(x, y)| ((0.5 - distance(x as f32 + 0.5, y as f32 + 0.5)).clamp(0.0, 1.0) * 255.0) as u8).collect();
        self.cover(r, &mask, color, scale);
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Plain,
    Key,
    Emoji,
}

fn is_emoji(c: char) -> bool {
    matches!(c as u32, 0x1F000..=0x1FAFF | 0x2600..=0x27BF | 0x2B00..=0x2BFF)
}

/// Marks that belong to the emoji before them: joiner, variation selector, keycap.
fn joins(c: char) -> bool {
    matches!(c as u32, 0x200D | 0xFE0F | 0x20E3)
}

/// Pieces drawn with their own font or look, in order.
fn pieces(text: &str, keys: bool) -> Vec<(Kind, String)> {
    let mut out: Vec<(Kind, String)> = Vec::new();
    let mut rest = text;
    while let Some(c) = rest.chars().next() {
        let after = |n: usize| rest[n..].chars().next();
        let starts = !out.last().is_some_and(|(k, t)| *k == Kind::Plain && t.ends_with(|c: char| c.is_ascii_alphanumeric()));
        if keys && starts && (rest.starts_with("Esc") || rest.starts_with("ESC")) && !after(3).is_some_and(|c| c.is_ascii_alphanumeric()) {
            out.push((Kind::Key, rest[..3].into()));
            rest = &rest[3..];
            continue;
        }
        let kind = if is_emoji(c) || joins(c) && out.last().is_some_and(|(k, _)| *k == Kind::Emoji) { Kind::Emoji } else { Kind::Plain };
        match out.last_mut() {
            Some((k, t)) if *k == kind => t.push(c),
            _ => out.push((kind, c.into())),
        }
        rest = &rest[c.len_utf8()..];
    }
    out
}

/// The pieces with their place in `room` px; the first that does not fit ends with "…". `width` includes a key's border.
fn fit(pieces: Vec<(Kind, String)>, room: i32, mut width: impl FnMut(Kind, &str) -> i32) -> Vec<(Kind, String, i32, i32)> {
    let widths: Vec<i32> = pieces.iter().map(|(k, t)| width(*k, t)).collect();
    let dots = width(Kind::Plain, "…");
    let (mut out, mut x) = (Vec::new(), 0);
    for (i, (kind, text)) in pieces.into_iter().enumerate() {
        let w = widths[i];
        if x + widths[i..].iter().sum::<i32>() <= room || x + w + dots <= room {
            out.push((kind, text, x, w));
            x += w;
            continue;
        }
        let mut cut = String::from("…");
        if kind != Kind::Key {
            // The longest beginning that leaves room for the dots.
            let ends: Vec<usize> = text.char_indices().map(|(i, _)| i).filter(|i| !text[*i..].starts_with(joins)).collect();
            let best = ends.partition_point(|end| width(kind, &format!("{}…", text[..*end].trim_end())) <= room - x);
            cut = format!("{}…", text[..best.checked_sub(1).map_or(0, |b| ends[b])].trim_end());
        }
        let w = width(if kind == Kind::Key { Kind::Plain } else { kind }, &cut);
        if w <= room - x {
            out.push((if kind == Kind::Key { Kind::Plain } else { kind }, cut, x, w));
        }
        break;
    }
    out
}

/// Draw `steps` at `scale` on an empty picture of that size.
pub fn compose(width: i32, height: i32, scale: f64, steps: &[Ink], letters: &mut dyn Type) -> Result<Canvas, String> {
    let mut canvas = Canvas::new(width, height);
    draw(&mut canvas, scale, steps, letters)?;
    Ok(canvas)
}

fn draw(canvas: &mut Canvas, scale: f64, steps: &[Ink], letters: &mut dyn Type) -> Result<(), String> {
    let px = |units: i32| (units as f64 * scale).round() as i32;
    let to_px = |r: Rect| Rect { x: px(r.x), y: px(r.y), width: px(r.width), height: px(r.height) };
    for step in steps {
        match step {
            Ink::Round { rect, radius, color, alpha } => canvas.round(to_px(*rect), px(*radius) as f32, *color, *alpha),
            Ink::Picture { picture, rect, from } => canvas.picture(picture, to_px(*rect), px(*from)),
            Ink::Path { points, color, alpha, head } => canvas.path(&points.iter().map(|p| ((p.0 as f64 * scale) as f32, (p.1 as f64 * scale) as f32)).collect::<Vec<_>>(), *color, *alpha, scale as f32, *head),
            Ink::Logo { icon, rect } => {
                let r = to_px(*rect);
                for (i, p) in super::icons::sized(icon, r.width).into_iter().enumerate() {
                    let (i, w, a) = (i as i32, r.width.max(1), p[3] / 255.0);
                    if a > 0.0 { canvas.put(r.x + i % w, r.y + i / w, [p[0] / a, p[1] / a, p[2] / a], a); }
                }
            }
            Ink::Icon { icon, rect, color } => canvas.icon(*icon, to_px(*rect), *color, scale as f32),
            Ink::Arrow { x, y, color, alpha } => canvas.arrow(px(*x), px(*y), *color, *alpha, scale as f32),
            Ink::Ring { x, y, radius, color, alpha } => canvas.ring(px(*x), px(*y), (*radius as f64 * scale) as f32, *color, *alpha, scale as f32),
            Ink::Line { text, rect, size, bold, color, keys, center } => {
                let (r, border) = (to_px(*rect), px(7));
                let font = |kind| Font { px: px(*size), bold: *bold, emoji: kind == Kind::Emoji };
                let placed = fit(pieces(text, *keys), r.width, |kind, t| letters.width(t, font(kind)) + if kind == Kind::Key { 2 * border } else { 0 });
                let used = placed.last().map_or(0, |(_, _, x, w)| x + w);
                let start = r.x + if *center { (r.width - used) / 2 } else { 0 };
                for (kind, t, x, w) in placed {
                    let mut at = Rect { x: start + x, y: r.y, width: w, height: r.height };
                    if kind == Kind::Key {
                        let high = px(size + 9).min(r.height);
                        let cap = Rect { x: at.x + px(1), y: r.y + (r.height - high) / 2, width: w - px(2), height: high };
                        canvas.round(cap, px(5) as f32, 0x00D4_C8CC, 1.0);
                        let inner = Rect { x: cap.x + px(1), y: cap.y + px(1), width: cap.width - 2 * px(1), height: cap.height - px(1) - px(3) };
                        canvas.round(inner, px(4) as f32, 0x0045_3A40, 1.0);
                        at = Rect { x: at.x + border, y: inner.y, width: w - 2 * border, height: inner.height };
                    }
                    if at.width <= 0 || at.height <= 0 || t.trim().is_empty() {
                        continue;
                    }
                    let mask = letters.mask(&t, font(kind), at.width, at.height).ok_or("Windows could not draw a text")?;
                    canvas.cover(at, &mask, *color, scale as f32);
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// Letters as bars, 0.6 of the size wide (wide characters: the size), with a gap: thin strokes on the background.
    pub struct Bars;

    impl Type for Bars {
        fn width(&mut self, text: &str, font: Font) -> i32 {
            text.chars().map(|c| if joins(c) { 0 } else if c as u32 >= 0x1100 && c != '…' { font.px } else { font.px * 6 / 10 }).sum()
        }
        fn mask(&mut self, text: &str, font: Font, width: i32, height: i32) -> Option<Vec<u8>> {
            let mut out = vec![0; (width * height) as usize];
            let mut x = 1;
            for c in text.chars() {
                for y in height / 4..height * 3 / 4 {
                    if c != ' ' && x + 1 < width {
                        out[(y * width + x) as usize] = 255;
                        out[(y * width + x + 1) as usize] = 90;
                    }
                }
                x += self.width(&c.to_string(), font);
            }
            Some(out)
        }
    }

    fn luminance(rgb: [f32; 3]) -> f32 {
        let l = rgb.map(|v| { let v = v / 255.0; if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) } });
        // Channels are blue, green, red.
        0.0722 * l[0] + 0.7152 * l[1] + 0.2126 * l[2]
    }

    /// WCAG contrast of the worst letter pixel in each colour, with the greys `behind` as the screen: against the same
    /// picture without letters, at that pixel and up to 2 px around it.
    pub fn worst_contrast(width: i32, height: i32, scale: f64, steps: &[Ink], behind: &[f32]) -> Vec<(Color, f32)> {
        let picture = compose(width, height, scale, steps, &mut Bars).unwrap();
        let mut paper = Canvas { bare: true, ..Canvas::new(width, height) };
        draw(&mut paper, scale, steps, &mut Bars).unwrap();
        let mut worst: Vec<(Color, f32)> = Vec::new();
        for color in steps.iter().filter_map(|s| match s { Ink::Line { color, .. } | Ink::Icon { color, .. } => Some(*color), _ => None }) {
            if worst.iter().any(|(c, _)| *c == color) {
                continue;
            }
            let (text, mut least) = (channels(color), f32::NAN);
            for i in (0..picture.px.len()).step_by(4) {
                if picture.px[i..i + 4] == paper.px[i..i + 4] || (0..3).any(|c| (picture.px[i + c] as f32 - text[c]).abs() >= 2.0) {
                    continue;
                }
                let (x, y) = ((i as i32 / 4) % width, (i as i32 / 4) / width);
                for (dx, dy) in [(0, 0), (-1, 0), (1, 0), (0, -1), (0, 1), (-2, 0), (2, 0), (0, -2), (0, 2)] {
                    let Some(k) = paper.index(x + dx, y + dy) else { continue };
                    let through = 1.0 - paper.px[k + 3] as f32 / 255.0;
                    for grey in behind {
                        let (a, b) = (luminance(text), luminance([0, 1, 2].map(|c| paper.px[k + c] as f32 + grey * through)));
                        least = least.min((a.max(b) + 0.05) / (a.min(b) + 0.05));
                    }
                }
            }
            worst.push((color, least));
        }
        worst
    }

    #[test]
    fn esc_is_a_key_and_emoji_have_their_own_font() {
        let got = |t: &str| pieces(t, true).into_iter().map(|(k, t)| format!("{k:?}:{t}")).collect::<Vec<_>>();
        assert_eq!(got("Press Esc twice"), ["Plain:Press ", "Key:Esc", "Plain: twice"]);
        assert_eq!(got("连按两下Esc立即停止"), ["Plain:连按两下", "Key:Esc", "Plain:立即停止"]);
        assert_eq!(got("Escape, DEsc"), ["Plain:Escape, DEsc"]);
        assert_eq!(got("a 👩‍💻✅ b"), ["Plain:a ", "Emoji:👩‍💻✅", "Plain: b"]);
        assert!(got("").is_empty());
    }

    #[test]
    fn a_long_line_ends_with_dots_inside_its_room() {
        let wide = |k: Kind, t: &str| Bars.width(t, Font { px: 10, bold: false, emoji: false }) + if k == Kind::Key { 14 } else { 0 };
        for text in ["Press Esc twice to stop everything at once", "在浏览器里打开项目主页并检查 🙂🙂🙂🙂🙂 每一部分", "Esc Esc Esc Esc", "x"] {
            for room in 0..300 {
                let out = fit(pieces(text, true), room, wide);
                let end = out.last().map_or(0, |(_, _, x, w)| x + w);
                assert!(end <= room, "{text} in {room}: {out:?}");
                let all: String = out.iter().map(|(_, t, _, _)| t.as_str()).collect();
                assert!(all == text || all.ends_with('…') || room < 6, "{text} in {room}: {all}");
            }
        }
        assert_eq!(fit(pieces("abcdef", false), 24, wide)[0].1, "abc…");
    }

    #[test]
    fn pictures_go_into_the_clipboard_one_below_the_other() {
        let of = |width: i32, height: i32, c: u8| Picture { width, height, rgb: vec![c; (width * height * 3) as usize] };
        let both = Picture::below(&[of(3, 2, 10), of(5, 1, 20)]);
        assert_eq!((both.width, both.height, both.rgb.len()), (5, 7, 105));
        let dib = both.dib();
        // The last row comes first, and 15 bytes are filled up to 16.
        assert_eq!((dib.len(), &dib[40..56]), (40 + 7 * 16, &[&[20u8; 15][..], &[0]].concat()[..]));
    }

    #[test]
    fn the_arrows_tip_is_where_it_points() {
        for scale in [1.0, 1.25, 1.5, 2.0] {
            let at = (18.0 * scale) as i32;
            let c = compose((60.0 * scale) as i32, (50.0 * scale) as i32, scale, &[Ink::Arrow { x: 18, y: 18, color: super::super::overlay::PURPLE, alpha: 1.0 }], &mut Bars).unwrap();
            let alpha = |x: i32, y: i32| c.px[c.index(x, y).unwrap() + 3];
            assert!(alpha(at, at) > 200 && alpha(at + (3.0 * scale) as i32, at + (8.0 * scale) as i32) == 255);
            assert_eq!(alpha(at - (4.0 * scale) as i32, at - (4.0 * scale) as i32), 0, "nothing before the tip");
        }
    }

    #[test]
    fn the_screen_shines_through_but_not_behind_letters() {
        let steps = [Ink::Round { rect: Rect { x: 0, y: 0, width: 200, height: 60 }, radius: 10, color: super::super::overlay::DARK, alpha: PANEL },
            Ink::Line { text: "ab".into(), rect: Rect { x: 20, y: 10, width: 100, height: 40 }, size: 20, bold: false, color: 0x00FF_FFFF, keys: false, center: false }];
        for scale in [1.0, 1.5, 2.0] {
            let c = compose((200.0 * scale) as i32, (60.0 * scale) as i32, scale, &steps, &mut Bars).unwrap();
            let alpha = |x: f64, y: f64| c.px[c.index((x * scale) as i32, (y * scale) as i32).unwrap() + 3];
            assert_eq!(alpha(180.0, 30.0), (255.0 * PANEL).round() as u8, "the panel");
            assert_eq!(alpha(0.0, 0.0), 0, "outside the round corner");
            assert!(alpha(19.0, 30.0) as f32 >= 255.0 * HALO - 1.0, "beside a letter");
        }
    }
}
