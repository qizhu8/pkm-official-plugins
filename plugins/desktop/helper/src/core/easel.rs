//! The board on which PKM draws a picture (art.rs) with the pointer: paper, a palette, pens and a bucket, all chosen by clicking them, as in any drawing
//! program. It runs in the window of the self-test (win/target.rs) and on the fake desktop; what is on it is known only by looking at the screen.

use super::{Point, Rect};

pub type Rgb = [u8; 3];

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Tool {
    Colour(usize),
    Pen(usize),
    Bucket,
}

/// How a pen covers what is there.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub enum Ink {
    /// With hard edges, as a bucket needs them.
    #[default]
    Flat,
    Smooth,
    /// It makes the paper darker each time, never lighter.
    Pencil,
}

impl From<u64> for Ink {
    fn from(n: u64) -> Ink {
        [Ink::Flat, Ink::Smooth, Ink::Pencil][n.min(2) as usize]
    }
}

pub struct Easel {
    /// Where the paper is, and what can be chosen, in the pixels of whoever asks.
    pub board: Rect,
    pub tools: Vec<(Rect, Tool)>,
    pub palette: Vec<Rgb>,
    /// How wide each one draws.
    pub pens: Vec<i32>,
    pub ink: Ink,
    pub paper: Vec<Rgb>,
    pub colour: usize,
    pub tool: Tool,
    last: Option<Point>,
    trying: Option<Point>,
    /// What was below this stroke of the pencil, and how much of it is covered: it darkens each place only once.
    under: std::collections::HashMap<usize, (Rgb, f32)>,
    /// How many strokes and clicks came.
    pub strokes: u32,
    /// And how many points after the first ones: fewer than were sent when the window was too slow for them.
    pub points: u32,
    /// When a colour was let go (µs): the next press within a millisecond and a half drags it to its neighbour, as KolourPaint does.
    pub touchy: Option<u64>,
    pub dragged: u32,
    ended: Option<(Point, u64)>,
    /// What changed since somebody looked.
    pub dirty: Option<Rect>,
}

impl Easel {
    pub fn new(board: Rect, strip: Rect, palette: Vec<Rgb>, pens: Vec<i32>, ink: Ink) -> Easel {
        let all: Vec<Tool> = (0..palette.len()).map(Tool::Colour).chain((0..pens.len()).map(Tool::Pen)).chain([Tool::Bucket]).collect();
        let wide = (strip.width / all.len().max(1) as i32).min(strip.height * 2);
        let tools = all.into_iter().enumerate().map(|(i, t)| (Rect { x: strip.x + i as i32 * wide + 2, y: strip.y + 2, width: wide - 4, height: strip.height - 4 }, t)).collect();
        Easel { board, tools, palette, pens, ink, paper: vec![[255; 3]; (board.width * board.height) as usize], colour: 0, tool: Tool::Pen(0), last: None, trying: None, under: Default::default(), strokes: 0, points: 0, touchy: None, dragged: 0, ended: None, dirty: None }
    }

    fn on_paper(&self, p: Point) -> Point {
        Point { x: p.x - self.board.x, y: p.y - self.board.y }
    }
    pub fn down(&mut self, p: Point) {
        self.strokes += 1;
        if let Some((_, t)) = self.tools.iter().find(|(r, _)| r.contains(p)) {
            self.trying = Some(p);
            match *t {
                Tool::Colour(c) => self.colour = c,
                t => self.tool = t,
            }
        } else if self.board.contains(p) {
            let q = self.on_paper(p);
            if self.tool == Tool::Bucket {
                self.pour(q);
            } else {
                self.last = Some(q);
                self.under.clear();
                self.line(q, q);
            }
        }
    }
    /// `down` in a program whose colours can be dragged.
    pub fn down_at(&mut self, p: Point, now: u64) {
        let on = |p: Point, all: &[(Rect, Tool)]| all.iter().find(|(r, _)| r.contains(p)).and_then(|(_, t)| if let Tool::Colour(c) = t { Some(*c) } else { None });
        if let Some(t) = self.touchy {
            if now < t + 1500 && self.ended.is_none() {
                let (a, n) = (self.colour, self.palette.len());
                self.palette.swap(a, (a + 1) % n);
                self.dragged += 1;
            }
            // Two strokes that come faster than this are one for it.
            if let (true, Some(from), false) = (self.board.contains(p), self.ended.filter(|e| now < e.1 + 700).map(|e| e.0), self.tool == Tool::Bucket) {
                let to = self.on_paper(p);
                self.line(from, to);
            }
            self.touchy = Some(if on(p, &self.tools).is_some() { now } else { 0 });
        }
        self.down(p);
    }
    pub fn up_at(&mut self, p: Point, now: u64) {
        self.moved(p);
        self.ended = self.last.map(|l| (l, now));
        if let Some(t) = self.touchy.as_mut().filter(|t| **t > 0) { *t = now; }
        self.up(p);
    }
    pub fn moved(&mut self, p: Point) {
        // On a colour nothing is drawn, but it counts: so the pace is tried.
        if self.trying.is_some_and(|t| t != p) {
            self.trying = Some(p);
            self.points += 1;
        }
        if let Some(from) = self.last {
            let to = self.on_paper(p);
            if to != from {
                self.points += 1;
                self.line(from, to);
                self.last = Some(to);
            }
        }
    }
    pub fn up(&mut self, p: Point) {
        self.moved(p);
        (self.last, self.trying) = (None, None);
    }

    fn changed(&mut self, x0: i32, y0: i32, x1: i32, y1: i32) {
        let new = Rect { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
        self.dirty = Some(self.dirty.map_or(new, |d| {
            let (l, t) = (d.x.min(new.x), d.y.min(new.y));
            Rect { x: l, y: t, width: (d.x + d.width).max(new.x + new.width) - l, height: (d.y + d.height).max(new.y + new.height) - t }
        }));
    }

    /// Between these two, with round ends.
    fn line(&mut self, a: Point, b: Point) {
        let Tool::Pen(pen) = self.tool else { return };
        let (wide, colour) = (self.pens.get(pen).copied().unwrap_or(1).max(1), self.palette.get(self.colour).copied().unwrap_or([0; 3]));
        let (w, h) = (self.board.width, self.board.height);
        let r = wide as f32 / 2.0;
        let reach = r.ceil() as i32 + 1;
        let (y0, y1) = ((a.y.min(b.y) - reach).max(0), (a.y.max(b.y) + reach).min(h - 1));
        let (dx, dy) = ((b.x - a.x) as f32, (b.y - a.y) as f32);
        let long = (dx * dx + dy * dy).max(1e-6);
        for y in y0..=y1 {
            // The part of the line this row can meet.
            let at = |y: i32| a.x as f32 + dx * ((y - a.y) as f32 / dy).clamp(0.0, 1.0);
            let (l, m) = if dy.abs() < 0.5 { (a.x.min(b.x) as f32, a.x.max(b.x) as f32) } else { (at(y - reach).min(at(y + reach)), at(y - reach).max(at(y + reach))) };
            for x in (l as i32 - reach).max(0)..=(m as i32 + reach).min(w - 1) {
                let (px, py) = ((x - a.x) as f32, (y - a.y) as f32);
                let k = ((px * dx + py * dy) / long).clamp(0.0, 1.0);
                let d = (px - k * dx).hypot(py - k * dy);
                let cover = if self.ink != Ink::Flat { (r + 0.5 - d).clamp(0.0, 1.0) } else if d <= r.max(0.5) { 1.0 } else { 0.0 };
                if cover > 0.0 {
                    let k = (y * w + x) as usize;
                    let at = &mut self.paper[k];
                    let mut cover = cover;
                    if self.ink == Ink::Pencil {
                        let was = self.under.entry(k).or_insert((*at, 0.0));
                        was.1 = was.1.max(cover);
                        (*at, cover) = *was;
                    }
                    for c in 0..3 {
                        let to = if self.ink == Ink::Pencil { at[c] as f32 * colour[c] as f32 / 255.0 } else { colour[c] as f32 };
                        at[c] = (at[c] as f32 + (to - at[c] as f32) * cover).round() as u8;
                    }
                }
            }
        }
        self.changed((a.x.min(b.x) - reach).max(0), y0, (a.x.max(b.x) + reach).min(w - 1), y1);
    }

    /// All that hangs together there and has the same colour.
    fn pour(&mut self, p: Point) {
        let (w, h) = (self.board.width, self.board.height);
        let (was, colour) = (self.paper[(p.y * w + p.x) as usize], self.palette.get(self.colour).copied().unwrap_or([0; 3]));
        if was == colour {
            return;
        }
        let mut todo = vec![(p.y * w + p.x) as usize];
        let (mut x, mut y) = ((p.x, p.x), (p.y, p.y));
        while let Some(k) = todo.pop() {
            if self.paper[k] != was {
                continue;
            }
            self.paper[k] = colour;
            let (cx, cy) = (k as i32 % w, k as i32 / w);
            (x, y) = ((x.0.min(cx), x.1.max(cx)), (y.0.min(cy), y.1.max(cy)));
            if cx > 0 { todo.push(k - 1) }
            if cx + 1 < w { todo.push(k + 1) }
            if cy > 0 { todo.push(k - w as usize) }
            if cy + 1 < h { todo.push(k + w as usize) }
        }
        self.changed(x.0, y.0, x.1, y.1);
    }
}
