//! Figures that show for a moment in the window of the self-test (hands.rs). The window draws them, judges every click itself and writes down when each
//! one was really there; who plays sees nothing but the picture of the screen, which stays in memory. The same board runs in the real window
//! (win/target.rs) and on the fake desktop (sim.rs).

use super::engine::Pace;
use super::frame::Bgra;
use super::guard::Stop;
use super::hands::{click, Dice, End, Is, Place, Test};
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

/// How long the figures show, and how many of each.
pub const LEVELS: [(u64, usize); 8] = [(700, 1), (350, 2), (200, 2), (130, 3), (90, 3), (60, 3), (45, 3), (30, 3)];
/// Who misses one of these, or clicks beside, is too slow for ordinary programs.
const MUST: u64 = 200;
/// A click so long after a figure went was meant for it.
const LATE: u64 = 300;

#[derive(Debug, Clone)]
struct Figure {
    look: Shown,
    /// From the start of the game.
    from: u64,
    until: u64,
    shown: Option<u64>,
    gone: Option<u64>,
    hit: Option<u64>,
}

/// What is to be seen now.
#[derive(Debug, Clone, PartialEq)]
pub struct Shown {
    pub n: usize,
    pub shape: Shape,
    pub at: Point,
    pub r: i32,
    pub colour: [u8; 3],
}
impl Shown {
    pub fn rect(&self) -> Rect {
        Rect { x: self.at.x - self.r - 1, y: self.at.y - self.r - 1, width: self.r * 2 + 3, height: self.r * 2 + 3 }
    }
    pub fn edge(&self) -> Vec<Point> {
        self.shape.outline(self.at, self.r)
    }
}

pub struct Board {
    began: u64,
    figures: Vec<Figure>,
    /// Clicks on nothing, and on what was there a moment before.
    beside: u32,
    late: u32,
}

impl Board {
    /// `scale`: of the screen.
    pub fn new(seed: u64, (w, h): (i32, i32), scale: f64, began: u64) -> Board {
        let mut dice = Dice::new(seed);
        let r = (24.0 * scale).round() as i32;
        let (mut figures, mut t) = (Vec::new(), 500);
        for ms in LEVELS.iter().flat_map(|(ms, n)| std::iter::repeat_n(*ms, *n)) {
            let shape = [Shape::Disc, Shape::Square, Shape::Triangle, Shape::Leaf][dice.next(4) as usize];
            let colour = [[36, 92, 210], [24, 140, 76], [226, 122, 14], [132, 58, 180]][dice.next(4) as usize];
            // Each at a place of its own, as far as there is room: they can still be told apart in the end.
            let mut at = Point::default();
            for _ in 0..40 {
                at = Point { x: r + 2 + dice.next(w - 2 * r - 4), y: r + 2 + dice.next(h - 2 * r - 4) };
                if figures.iter().all(|f: &Figure| (f.look.at.x - at.x).abs().max((f.look.at.y - at.y).abs()) > r * 5 / 2) {
                    break;
                }
            }
            figures.push(Figure { look: Shown { n: figures.len(), shape, at, r, colour }, from: t, until: t + ms, shown: None, gone: None, hit: None });
            t += ms + 110 + dice.next(110) as u64;
        }
        Board { began, figures, beside: 0, late: 0 }
    }

    /// When the last figure is gone, from the start.
    pub fn ends(&self) -> u64 {
        self.figures.iter().map(|f| f.until).max().unwrap_or(0)
    }
    /// What stays where one was, so that the user sees what happened: so pale that whoever looks for figures does not take it for one.
    pub fn trace(&self, n: usize) -> [u8; 3] {
        if self.figures[n].hit.is_some() { [214, 233, 246] } else { [255, 216, 216] }
    }
    /// How many were hit, of how many that showed.
    pub fn count(&self) -> (usize, usize) {
        (self.figures.iter().filter(|f| f.hit.is_some()).count(), self.figures.iter().filter(|f| f.shown.is_some()).count())
    }

    pub fn shown(&self, t: u64) -> Vec<Shown> {
        let now = t.saturating_sub(self.began);
        self.figures.iter().filter(|f| f.hit.is_none() && now >= f.from && now < f.until).map(|f| f.look.clone()).collect()
    }
    /// They were drawn, or taken away, at `t`.
    pub fn drew(&mut self, before: &[Shown], now: &[Shown], t: u64) {
        for s in now {
            self.figures[s.n].shown.get_or_insert(t);
        }
        for s in before.iter().filter(|b| !now.contains(b)) {
            self.figures[s.n].gone.get_or_insert(t);
        }
    }
    /// A click at `p`, while these were on the screen.
    pub fn down(&mut self, p: Point, shown: &[Shown], t: u64) {
        if let Some(s) = shown.iter().find(|s| inside(&s.edge(), p)) {
            self.figures[s.n].hit = Some(t);
        } else if self.figures.iter().any(|f| f.gone.is_some_and(|g| t.saturating_sub(g) < LATE) && inside(&f.look.edge(), p)) {
            self.late += 1;
        } else {
            self.beside += 1;
        }
    }

    /// For each `[ms it was meant to show, shown, gone, hit, its edge]`, from the start; and the other clicks.
    pub fn report(&self) -> Value {
        let at = |t: Option<u64>| t.map(|t| t.saturating_sub(self.began));
        json!({ "figures": self.figures.iter().map(|f| json!([f.until - f.from, at(f.shown), at(f.gone), at(f.hit), f.look.edge().iter().map(|p| [p.x, p.y]).collect::<Vec<_>>()])).collect::<Vec<_>>(), "beside": self.beside, "late": self.late })
    }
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

/// What is new in `now`, the largest first. Every third pixel is looked at.
pub fn spots(before: &Bgra, now: &Bgra) -> Vec<Spot> {
    const STEP: usize = 3;
    let (w, h) = (now.width / STEP, now.height / STEP);
    if (before.width, before.height) != (now.width, now.height) {
        return Vec::new();
    }
    let i = |x: usize, y: usize| (y * STEP * now.width + x * STEP) * 4;
    let mut new: Vec<bool> = (0..w * h).map(|k| { let i = i(k % w, k / w); (0..3).map(|c| before.data[i + c].abs_diff(now.data[i + c]) as u32).sum::<u32>() > 90 }).collect();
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
        if n >= 12 {
            let (x, y) = (sum.0 / n, sum.1 / n);
            let i = i(x, y);
            out.push(Spot { at: Point { x: (x * STEP) as i32, y: (y * STEP) as i32 }, size: n, colour: [now.data[i + 2], now.data[i + 1], now.data[i]] });
        }
    }
    out.sort_by_key(|s| std::cmp::Reverse(s.size));
    out
}
fn median(mut v: Vec<u64>) -> Option<u64> {
    v.sort_unstable();
    (!v.is_empty()).then(|| v[v.len() / 2])
}

impl Test<'_> {
    /// Figures that show for a moment, shorter each time.
    pub(super) fn pops(&mut self, place: Place) -> Is<Value> {
        self.desktop.leave_out(true);
        let r = self.pops_now(place);
        self.desktop.leave_out(false);
        r
    }
    fn pops_now(&mut self, place: Place) -> Is<Value> {
        let scale = self.desktop.monitors().iter().find(|m| m.bounds.contains(place.canvas.center())).map_or(1.0, |m| m.scale);
        let c = place.canvas;
        let (w, h) = ((c.width - 16).min((900.0 * scale) as i32), (c.height - 16).min((520.0 * scale) as i32));
        let at = Rect { x: c.x + (c.width - w) / 2, y: c.y + (c.height - h) / 2, width: w, height: h };
        self.target.original(&[]).map_err(End::Broken)?;
        // The pointer is no figure.
        let aside = place.field.center();
        self.does(&[json!({ "type": "move", "x": aside.x, "y": aside.y, "space": "screen" })], Pace::default())?;
        (self.sleep)(120);
        let empty = self.desktop.capture(at).map_err(End::Broken)?;
        let count = self.fill("hits", &[]);
        let r = self.target.game(self.desktop, Some(&json!({ "seed": self.seed, "at": [at.x, at.y, w, h], "scale": scale, "count": count }))).map_err(End::Broken)?;
        let began = r["began"].as_u64().unwrap_or(0);
        let over = began + r["ends"].as_u64().unwrap_or(0) + 60;
        // When the picture was ready in which each one was seen, and when it was found there.
        let mut acts: Vec<(u64, u64)> = Vec::new();
        let mut last: Option<(Point, u64)> = None;
        let (now, interrupt) = (self.now, self.interrupt);
        while now() < over {
            let mut spot = None;
            self.desktop.capture_until(at, 1, &mut |picture| {
                let seen = now();
                // The one that was just clicked may still be in this picture.
                let new = spots(&empty, picture).into_iter().find(|s| last.is_none_or(|(p, t)| (p.x - s.at.x).abs() + (p.y - s.at.y).abs() > 6 || seen > t + 60));
                spot = new.map(|s| (s.at, seen, now()));
                spot.is_some() || seen >= over || interrupt.get() != Stop::None
            }).map_err(End::Broken)?;
            if interrupt.get() != Stop::None {
                return Err(End::Stopped);
            }
            let Some((p, seen, found)) = spot else { break };
            self.does(&[click(Point { x: at.x + p.x, y: at.y + p.y }, json!({}))], Pace::default())?;
            acts.push((seen.saturating_sub(began), found.saturating_sub(began)));
            last = Some((p, now()));
        }
        self.fresh()?;
        let r = self.target.game(self.desktop, None).map_err(End::Broken)?;
        let figures: Vec<[Option<u64>; 4]> = r["figures"].as_array().into_iter().flatten().map(|f| [0, 1, 2, 3].map(|i| f[i].as_u64())).collect();
        let (mut levels, mut shortest, mut all, mut must) = (Vec::new(), None, true, true);
        for (ms, n) in LEVELS {
            let part: Vec<_> = figures.iter().filter(|f| f[0] == Some(ms)).collect();
            let hit = part.iter().filter(|f| f[3].is_some()).count();
            // As long as it was really there; one that was hit went before its time.
            let real = median(part.iter().filter(|f| f[3].is_none()).filter_map(|f| Some(f[2]? - f[1]?)).collect());
            all &= hit == n;
            must &= hit == n || ms < MUST;
            if all {
                shortest = Some(ms);
            }
            levels.push(json!({ "ms": ms, "real": real, "of": n, "hit": hit }));
        }
        let of = |what: &dyn Fn(u64, u64, u64, u64) -> u64| median(figures.iter().filter_map(|f| { let (shown, hit) = (f[1]?, f[3]?); acts.iter().rev().find(|a| a.0 >= shown && a.0 <= hit).map(|a| what(shown, hit, a.0, a.1)) }).collect());
        // To be looked at in the end: blue what was hit, red what was not, with its time.
        let edges = |hit: bool| r["figures"].as_array().into_iter().flatten().filter(|f| f[3].is_u64() == hit).map(|f| { let mut e = f[4].clone(); let first = e[0].clone(); if let Some(e) = e.as_array_mut() { e.push(first) } e }).collect::<Vec<_>>();
        let labels: Vec<Value> = r["figures"].as_array().into_iter().flatten().map(|f| { let mean = |k: usize| { let e = f[4].as_array().map(Vec::as_slice).unwrap_or(&[]); e.iter().filter_map(|p| p[k].as_i64()).sum::<i64>() / e.len().max(1) as i64 }; json!([mean(0), mean(1), f[0].to_string()]) }).collect();
        self.pictures.push(json!({ "kind": "pops", "lines": edges(true), "red": edges(false), "labels": labels, "size": [w, h] }));
        Ok(json!({ "ok": must && r["beside"] == 0, "levels": levels, "shortest": shortest, "hit": figures.iter().filter(|f| f[3].is_some()).count(), "of": figures.len(), "beside": r["beside"], "late": r["late"],
            "see": of(&|shown, _, seen, _| seen - shown), "find": of(&|_, _, seen, found| found - seen), "click": of(&|_, hit, _, found| hit.saturating_sub(found)), "whole": of(&|shown, hit, _, _| hit - shown) }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_click_counts_inside_the_edge_while_it_shows_later_it_is_late_and_elsewhere_beside() {
        let mut b = Board::new(7, (800, 500), 1.0, 1000);
        assert!(b.ends() < 7_500, "{} ms", b.ends());
        let (from, until) = (1000 + b.figures[0].from, 1000 + b.figures[0].until);
        assert!(b.shown(from - 1).is_empty());
        let now = b.shown(from);
        b.drew(&[], &now, from);
        let s = now[0].clone();
        b.down(Point { x: s.at.x + s.r + 3, y: s.at.y }, &now, from + 5);
        assert_eq!((b.beside, b.figures[0].hit), (1, None));
        let mut slow = Board::new(7, (800, 500), 1.0, 1000);
        slow.drew(&now, &[], until);
        slow.down(s.at, &[], until + 20);
        assert_eq!((slow.late, slow.beside), (1, 0));
        b.down(s.at, &now, from + 9);
        assert_eq!(b.figures[0].hit, Some(from + 9));
        assert!(b.shown(from + 10).is_empty(), "it is taken away");
        assert_ne!(Board::new(8, (800, 500), 1.0, 0).figures[3].look, b.figures[3].look, "others each time");
    }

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
        let mut b = Board::new(1, (300, 200), 1.0, 0);
        b.figures[0].hit = Some(1);
        for n in [0, 1] {
            let c = b.trace(n);
            let pale = Bgra { data: [c[2], c[1], c[0], 255].repeat(60_000), ..blank };
            assert!(spots(&Bgra { data: [255; 4].repeat(60_000), ..blank }, &pale).is_empty(), "what stays of one is no figure");
        }
    }
}
