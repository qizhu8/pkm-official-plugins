//! The games in the window of the self-test (hands.rs): figures that show for a moment, and a red packet in a chat (packet.rs). The window draws
//! them, judges every click itself and writes down when each thing was really there; who plays sees nothing but the picture of the screen, which stays in
//! memory. The same games run in the real window (win/target.rs) and on the fake desktop (sim.rs).

use super::engine::Pace;
use super::frame::Bgra;
use super::guard::Stop;
use super::hands::{End, Is, Place, Test};
use super::{Point, Rect};
use serde_json::{json, Value};

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Shape {
    Disc,
    Square,
    Triangle,
    Leaf,
}
impl Shape {
    /// Its edge around `c`.
    pub fn outline(self, c: Point, r: i32) -> Vec<Point> {
        let round = |f: &dyn Fn(f64) -> f64| (0..28).map(|i| { let a = i as f64 / 28.0 * std::f64::consts::TAU; Point { x: c.x + (a.cos() * f(a) * r as f64).round() as i32, y: c.y + (a.sin() * f(a) * r as f64).round() as i32 } }).collect();
        let corners = |of: &[(i32, i32)]| of.iter().map(|(x, y)| Point { x: c.x + x * r / 10, y: c.y + y * r / 10 }).collect();
        match self {
            Shape::Disc => round(&|_| 1.0),
            Shape::Leaf => round(&|a| 0.72 + 0.2 * (3.0 * a).sin() + 0.08 * (7.0 * a).cos()),
            Shape::Square => corners(&[(-9, -9), (9, -9), (9, 9), (-9, 9)]),
            Shape::Triangle => corners(&[(0, -10), (10, 8), (-10, 8)]),
        }
    }
}

/// Something to be drawn, over what comes before it.
#[derive(Debug, Clone, PartialEq)]
pub struct Piece {
    pub edge: Vec<Point>,
    pub colour: [u8; 3],
}
pub trait Play: Send {
    /// What is to be seen at `t`.
    fn scene(&mut self, t: u64) -> Vec<Piece>;
    /// That is on the screen since `t`.
    fn drawn(&mut self, t: u64);
    /// A click, on what is on the screen.
    fn down(&mut self, p: Point, t: u64);
    /// How much of how much was hit.
    fn count(&self) -> (usize, usize);
    fn over(&self, t: u64) -> bool;
    /// How hard it is now, for the user: it stands large behind the game.
    fn level(&self) -> String {
        String::new()
    }
    fn report(&self) -> Value;
}
/// `what`: `kind`, `seed`, the size in `at`, `scale`, `frame` (ms between two pictures of the screen).
pub fn game(what: &Value, began: u64) -> Box<dyn Play> {
    let n = |i: usize| what["at"][i].as_i64().unwrap_or(0) as i32;
    let (seed, size, scale) = (what["seed"].as_u64().unwrap_or(0), (n(2), n(3)), what["scale"].as_f64().unwrap_or(1.0));
    if what["kind"] == "packet" { Box::new(super::packet::Chat::new(seed, size, scale, began)) } else { Box::new(super::pops::Board::new(seed, size, scale, what["frame"].as_f64().unwrap_or(17.0).ceil() as u64, began)) }
}

/// Whether `p` is inside of the outline.
pub fn inside(edge: &[Point], p: Point) -> bool {
    let mut is = false;
    for (i, a) in edge.iter().enumerate() {
        let b = edge[(i + 1) % edge.len()];
        if (a.y > p.y) != (b.y > p.y) && ((p.x - a.x) as i64 * (b.y - a.y) as i64 - (b.x - a.x) as i64 * (p.y - a.y) as i64 > 0) != (b.y < a.y) {
            is = !is;
        }
    }
    is
}

// ---- who plays: from the picture alone ------------------------------------------------------------------------------------------

/// Something in the picture that was not there before.
#[derive(Debug, Clone, PartialEq)]
pub struct Spot {
    pub at: Point,
    pub size: usize,
    pub colour: [u8; 3],
}

/// Every third pixel is looked at.
const STEP: usize = 3;
/// Where at least so many of them for which `is` holds hang together, the largest first.
pub fn blobs(b: &Bgra, least: usize, is: &dyn Fn(usize) -> bool) -> Vec<Spot> {
    let (w, h) = (b.width / STEP, b.height / STEP);
    let i = |k: usize| (k / w * STEP * b.width + k % w * STEP) * 4;
    let mut new: Vec<bool> = (0..w * h).map(|k| is(i(k))).collect();
    let mut out = Vec::new();
    for start in 0..w * h {
        if !new[start] {
            continue;
        }
        new[start] = false;
        let (mut todo, mut sum, mut n) = (vec![start], (0usize, 0usize), 0usize);
        while let Some(k) = todo.pop() {
            let (x, y) = (k % w, k / w);
            (sum, n) = ((sum.0 + x, sum.1 + y), n + 1);
            for (x, y) in [(x.wrapping_sub(1), y), (x + 1, y), (x, y.wrapping_sub(1)), (x, y + 1)] {
                if x < w && y < h && new[y * w + x] {
                    new[y * w + x] = false;
                    todo.push(y * w + x);
                }
            }
        }
        if n >= least {
            let (x, y) = (sum.0 / n, sum.1 / n);
            let i = i(y * w + x);
            out.push(Spot { at: Point { x: (x * STEP) as i32, y: (y * STEP) as i32 }, size: n, colour: [b.data[i + 2], b.data[i + 1], b.data[i]] });
        }
    }
    out.sort_by_key(|s| std::cmp::Reverse(s.size));
    out
}
/// What is new in `now`.
pub fn spots(before: &Bgra, now: &Bgra) -> Vec<Spot> {
    if (before.width, before.height) != (now.width, now.height) {
        return Vec::new();
    }
    blobs(now, 2, &|i| (0..3).map(|c| before.data[i + c].abs_diff(now.data[i + c]) as u32).sum::<u32>() > 90)
}

pub(super) fn median(mut v: Vec<u64>) -> Option<u64> {
    v.sort_unstable();
    (!v.is_empty()).then(|| v[v.len() / 2])
}

impl Test<'_> {
    /// With PKM's own windows out of the pictures all the time.
    pub(super) fn watching<T>(&mut self, play: impl FnOnce(&mut Self) -> Is<T>) -> Is<T> {
        self.desktop.leave_out(true);
        let r = play(self);
        self.desktop.leave_out(false);
        r
    }
    /// A game in the middle of the canvas: where it is on the screen, what is there before it, when it began, and how long the screen shows one picture (ms).
    pub(super) fn game(&mut self, kind: &str, place: Place) -> Is<(Rect, Bgra, u64, f64)> {
        let scale = self.desktop.monitors().iter().find(|m| m.bounds.contains(place.canvas.center())).map_or(1.0, |m| m.scale);
        let c = place.canvas;
        let (w, h) = ((c.width - 16).min((900.0 * scale) as i32), (c.height - 16).min((520.0 * scale) as i32));
        let at = Rect { x: c.x + (c.width - w) / 2, y: c.y + (c.height - h) / 2, width: w, height: h };
        self.target.original(&[]).map_err(End::Broken)?;
        // The pointer is not part of it.
        let aside = place.field.center();
        self.does(&[json!({ "type": "move", "x": aside.x, "y": aside.y, "space": "screen" })], Pace::default())?;
        (self.sleep)(120);
        let empty = self.desktop.capture(at).map_err(End::Broken)?;
        let count = self.fill(if kind == "packet" { "opens" } else { "hits" }, &[]);
        let frame = 1000.0 / self.desktop.refresh(place.canvas.center()).max(24) as f64;
        let r = self.target.game(self.desktop, Some(&json!({ "kind": kind, "seed": self.seed, "at": [at.x, at.y, w, h], "scale": scale, "count": count, "frame": frame }))).map_err(End::Broken)?;
        Ok((at, empty, r["began"].as_u64().unwrap_or(0), frame))
    }
    pub(super) fn game_over(&mut self) -> Is<bool> {
        if self.interrupt.get() != Stop::None {
            return Err(End::Stopped);
        }
        self.target.game(self.desktop, Some(&json!({ "over": true }))).map(|r| r["over"] != false).map_err(End::Broken)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_new_in_a_picture_is_found_with_its_middle_and_colour() {
        let blank = Bgra { width: 300, height: 200, data: [250, 250, 250, 255].repeat(60_000) };
        let colour = [24, 140, 76];
        for shape in [Shape::Disc, Shape::Square, Shape::Triangle, Shape::Leaf] {
            let mut now = Bgra { data: blank.data.clone(), ..blank };
            let edge = shape.outline(Point { x: 151, y: 88 }, 24);
            for (x, y) in (0..200).flat_map(|y| (0..300).map(move |x| (x, y))).filter(|(x, y)| inside(&edge, Point { x: *x, y: *y })) {
                let i = (y as usize * 300 + x as usize) * 4;
                now.data[i..i + 3].copy_from_slice(&[colour[2], colour[1], colour[0]]);
            }
            let found = spots(&blank, &now);
            assert_eq!(found.len(), 1, "{shape:?}");
            assert!((found[0].at.x - 151).abs() <= 6 && (found[0].at.y - 88).abs() <= 6 && inside(&edge, found[0].at) && found[0].colour == colour, "{shape:?} {found:?}");
        }
        assert!(spots(&blank, &blank).is_empty());
        for c in [super::super::pops::HIT, super::super::pops::MISSED, super::super::pops::LEVEL] {
            let pale = Bgra { data: [c[2], c[1], c[0], 255].repeat(60_000), ..blank };
            assert!(spots(&Bgra { data: [255; 4].repeat(60_000), ..blank }, &pale).is_empty(), "what the user is shown is no figure");
        }
    }
}
