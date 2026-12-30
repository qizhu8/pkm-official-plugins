//! Figures that show for a moment, shorter and shorter, then smaller, then moving, until fewer than half of them are hit: that is the limit. What is played
//! next is decided by what was hit.

use super::engine::Pace;
use super::games::{inside, median, spots, Piece, Play, Shape};
use super::guard::Stop;
use super::hands::{click, Dice, End, Is, Place, Test};
use super::Point;
use serde_json::{json, Value};

/// What stays where one was, and how hard it is now: so pale that whoever looks for figures does not take it for one.
pub const HIT: [u8; 3] = [214, 233, 246];
pub const MISSED: [u8; 3] = [255, 216, 216];
pub const LEVEL: [u8; 3] = [226, 229, 234];
/// Who misses one that shows so long, or clicks beside, is too slow for ordinary programs.
const MUST: u64 = 200;
/// A click so long after a figure went was meant for it.
const LATE: u64 = 300;

#[derive(Debug, Clone, Copy, PartialEq)]
enum Kind {
    Time,
    Small,
    Moving,
}
#[derive(Debug, Clone, Copy)]
struct Stage {
    kind: Kind,
    ms: u64,
    /// Half of its size, and pixels in a second.
    r: i32,
    v: f64,
    of: usize,
}
impl Stage {
    fn level(&self) -> String {
        match self.kind { Kind::Time => format!("{} ms", self.ms), Kind::Small => format!("{} px", self.r * 2), Kind::Moving => format!("{} px/s", self.v) }
    }
}
/// `frame`: so long the screen shows one picture; nothing can be seen for a shorter time.
fn stages(k: f64, frame: u64) -> Vec<Stage> {
    let r = (24.0 * k).round() as i32;
    let time = [(700, 1), (350, 1), (200, 2), (130, 2), (90, 2), (60, 4), (45, 4), (30, 4), (24, 4), (17, 4), (12, 4), (8, 4)].into_iter().filter(|(ms, _)| *ms > frame).chain([(frame, 4)]);
    let time = time.map(|(ms, of)| Stage { kind: Kind::Time, ms, r, v: 0.0, of });
    let small = [12.0, 6.0, 3.0, 1.5].map(|s| Stage { kind: Kind::Small, ms: (3 * frame).max(60), r: (s * k).round() as i32, v: 0.0, of: 4 });
    let moving = [400.0, 800.0, 1600.0, 3200.0, 6400.0, 12_800.0, 25_600.0].map(|v| Stage { kind: Kind::Moving, ms: 500, r, v: (v * k).round(), of: 4 });
    time.chain(small).chain(moving).collect()
}

#[derive(Debug, Clone)]
struct Figure {
    stage: usize,
    shape: Shape,
    colour: [u8; 3],
    r: i32,
    at: Point,
    /// Pixels in a millisecond.
    v: f64,
    from: u64,
    until: u64,
    shown: Option<u64>,
    gone: Option<u64>,
    hit: Option<u64>,
}
impl Figure {
    fn edge(&self, t: u64) -> Vec<Point> {
        self.shape.outline(Point { x: self.at.x + (self.v * t.clamp(self.from, self.until).saturating_sub(self.from) as f64) as i32, y: self.at.y }, self.r)
    }
    fn shows(&self, t: u64) -> bool {
        self.hit.is_none() && t >= self.from && t < self.until
    }
}

pub struct Board {
    size: (i32, i32),
    dice: Dice,
    stages: Vec<Stage>,
    at: usize,
    over: Option<u64>,
    figures: Vec<Figure>,
    /// Clicks on nothing, and on what was there a moment before.
    beside: u32,
    where_beside: Vec<Value>,
    late: u32,
    began: u64,
    /// The one on the screen, as it was drawn; and what comes there next.
    on: Option<(usize, Vec<Point>)>,
    next: Option<(usize, Vec<Point>)>,
}

impl Board {
    /// `k`: the scale of the screen.
    pub fn new(seed: u64, size: (i32, i32), k: f64, frame: u64, began: u64) -> Board {
        let mut b = Board { size, dice: Dice::new(seed), stages: stages(k, frame), at: 0, over: None, figures: Vec::new(), beside: 0, where_beside: Vec::new(), late: 0, began, on: None, next: None };
        b.one_more(began + 400);
        b
    }
    fn hits(&self, stage: usize) -> (usize, usize) {
        let of = self.figures.iter().filter(|f| f.stage == stage);
        (of.clone().filter(|f| f.hit.is_some()).count(), of.count())
    }
    fn one_more(&mut self, t: u64) {
        let (s, dice, (w, h)) = (self.stages[self.at], &mut self.dice, self.size);
        let shapes = [Shape::Disc, Shape::Square, Shape::Triangle, Shape::Leaf];
        let shape = shapes[dice.next(if s.kind == Kind::Small { 2 } else { 4 }) as usize];
        let colour = [[36, 92, 210], [24, 140, 76], [226, 122, 14], [132, 58, 180]][dice.next(4) as usize];
        let r = s.r + 2;
        // A moving one goes from one side towards the other and stays inside.
        let way = ((s.v * s.ms as f64 / 1000.0) as i32).min(w - 2 * r);
        let ms = if s.v > 0.0 { (way as f64 / s.v * 1000.0) as u64 } else { s.ms };
        let right = dice.next(2) == 0;
        let mut at = Point::default();
        // Each at a place of its own, as far as there is room: they can still be told apart in the end.
        for _ in 0..40 {
            at = Point { x: r + dice.next(w - 2 * r - way), y: r + dice.next(h - 2 * r) };
            if self.figures.iter().all(|f| (f.at.x - at.x).abs().max((f.at.y - at.y).abs()) > (f.r + r) * 5 / 4) {
                break;
            }
        }
        if !right { at.x += way }
        let from = t + 80 + dice.next(80) as u64;
        self.figures.push(Figure { stage: self.at, shape, colour, r: s.r, at, v: if right { s.v } else { -s.v } / 1000.0, from, until: from + ms, shown: None, gone: None, hit: None });
    }
    /// The next one, when this one is over; what it is depends on how many of its kind were hit.
    fn goes_on(&mut self, t: u64) {
        if self.over.is_some() || self.figures.last().is_some_and(|f| f.hit.is_none() && t < f.until) {
            return;
        }
        let (stage, (hit, of)) = (self.stages[self.at], self.hits(self.at));
        if of == stage.of {
            // Not half of them: this kind is at its limit, and the next kind begins.
            let next = if hit * 2 >= of { self.at + 1 } else { self.stages.iter().position(|s| s.kind as u8 > stage.kind as u8).unwrap_or(usize::MAX) };
            match Some(next).filter(|n| *n < self.stages.len()) {
                Some(n) => self.at = n,
                None => {
                    self.over = Some(t);
                    return;
                }
            }
        }
        self.one_more(t);
    }
}

impl Play for Board {
    fn scene(&mut self, t: u64) -> Vec<Piece> {
        self.goes_on(t);
        let now = self.figures.iter().enumerate().find(|(_, f)| f.shows(t)).map(|(i, f)| (i, f.edge(t)));
        let was = self.figures.iter().enumerate().filter(|(i, f)| f.shown.is_some() && now.as_ref().is_none_or(|n| n.0 != *i)).map(|(_, f)| Piece { edge: f.edge(f.hit.unwrap_or(f.until)), colour: if f.hit.is_some() { HIT } else { MISSED } });
        let out = was.chain(now.iter().map(|(i, e)| Piece { edge: e.clone(), colour: self.figures[*i].colour })).collect();
        self.next = now;
        out
    }
    fn drawn(&mut self, t: u64) {
        let was = std::mem::replace(&mut self.on, self.next.take());
        if let Some((i, _)) = &self.on {
            self.figures[*i].shown.get_or_insert(t);
        }
        if let Some((i, _)) = was.filter(|w| self.on.as_ref().is_none_or(|o| o.0 != w.0)) {
            self.figures[i].gone.get_or_insert(t);
        }
    }
    fn down(&mut self, p: Point, t: u64) {
        // Where a moving one was a moment ago the click came late, too.
        // At the limit of what can be seen a pixel or two decide: that is no click on something else.
        let nearly = |f: &Figure| self.stages[f.stage].kind == Kind::Small && f.shown.is_some() && f.gone.is_none_or(|g| t.saturating_sub(g) < LATE) && (f.at.x - p.x).abs().max((f.at.y - p.y).abs()) <= f.r + 8;
        // A pointer that runs before a fast one, or behind it, is on its way at least.
        let along = |f: &Figure| f.v != 0.0 && f.shown.is_some() && f.gone.is_none_or(|g| t.saturating_sub(g) < LATE) && (f.at.y - p.y).abs() <= f.r;
        let was = |f: &Figure| nearly(f) || along(f) || f.shown.is_some_and(|s| f.gone.is_none_or(|g| t.saturating_sub(g) < LATE) && (s.max(t.saturating_sub(LATE))..=t).step_by(4).any(|t| inside(&f.edge(t), p)));
        match &self.on {
            Some((i, edge)) if self.figures[*i].hit.is_none() && inside(edge, p) => self.figures[*i].hit = Some(t),
            _ if self.figures.iter().rev().take(2).any(was) => self.late += 1,
            _ => {
                self.beside += 1;
                self.where_beside.push(json!([self.level(), t - self.began, p.x, p.y, self.figures.iter().rev().take(2).map(|f| json!([f.at.x, f.at.y, f.r, f.shown.map(|s| s - self.began), f.gone.map(|s| s - self.began), f.hit.is_some()])).collect::<Vec<_>>()]));
            }
        }
    }
    fn count(&self) -> (usize, usize) {
        (self.figures.iter().filter(|f| f.hit.is_some()).count(), self.figures.iter().filter(|f| f.shown.is_some()).count())
    }
    fn over(&self, t: u64) -> bool {
        self.over.is_some_and(|o| t >= o + 60)
    }
    fn level(&self) -> String {
        self.stages[self.at].level()
    }
    fn report(&self) -> Value {
        let at = |t: Option<u64>| t.map(|t| t.saturating_sub(self.began));
        let stages: Vec<Value> = self.stages.iter().enumerate().filter(|(i, _)| self.hits(*i).1 > 0).map(|(i, s)| {
            // As long as it was really there; one that was hit went before its time.
            let real = median(self.figures.iter().filter(|f| f.stage == i && f.hit.is_none()).filter_map(|f| Some(f.gone? - f.shown?)).collect());
            json!({ "kind": format!("{:?}", s.kind).to_lowercase(), "ms": s.ms, "px": s.r * 2, "speed": s.v, "level": s.level(), "hit": self.hits(i).0, "of": self.hits(i).1, "real": real })
        }).collect();
        json!({ "stages": stages, "where": self.where_beside, "beside": self.beside, "late": self.late,
            "figures": self.figures.iter().map(|f| { let e = f.edge(f.hit.unwrap_or(f.until)); json!({ "shown": at(f.shown), "hit": at(f.hit), "label": self.stages[f.stage].level().split(' ').next(), "edge": e.iter().chain(e.first()).map(|p| [p.x, p.y]).collect::<Vec<_>>() }) }).collect::<Vec<_>>() })
    }
}

impl Test<'_> {
    pub(super) fn pops(&mut self, place: Place) -> Is<Value> {
        self.watching(|t| t.pops_now(place))
    }
    fn pops_now(&mut self, place: Place) -> Is<Value> {
        let (at, empty, began, frame) = self.game("pop", place)?;
        let (now, interrupt) = (self.now, self.interrupt);
        // When the picture was ready in which each one was seen, and when it was found there.
        let mut acts: Vec<(u64, u64)> = Vec::new();
        let mut last: Option<(Point, u64)> = None;
        // Since when it is seen without a break, and where it was then: from that comes how fast it goes.
        let mut track: Option<(Point, u64, [u8; 3])> = None;
        // A picture is some ms old when it is there. How many shows only trying: the lead after which one was gone is the right one.
        let leads = [0.5, 1.0, 0.0, 1.5, 2.0, 2.5].map(|f| f * frame);
        let (mut lead, mut tried, mut takes) = (0usize, false, 3.0);
        loop {
            let mut spot = None;
            let until = now() + 700;
            self.desktop.capture_until(at, 1, &mut |picture| {
                let seen = now();
                match spots(&empty, picture).into_iter().next() {
                    None => {
                        track = None;
                        tried = false;
                    }
                    Some(s) => {
                        // Another one, not the same further on: they move along a line and keep their colour.
                        if track.is_some_and(|k| (k.0.y - s.at.y).abs() > 4 || k.2 != s.colour) {
                            (track, tried) = (None, false);
                        }
                        // The one that was just clicked may still be in this picture.
                        let old = last.is_some_and(|(p, t)| if track.is_some_and(|k| k.0 != s.at) && tried { (seen as f64) < t as f64 + frame + 8.0 } else { (p.x - s.at.x).abs() + (p.y - s.at.y).abs() <= 6 && seen < t + 60 });
                        if !old {
                            spot = Some((s.at, seen, now(), s.colour));
                        }
                    }
                }
                spot.is_some() || seen >= until || interrupt.get() != Stop::None
            }).map_err(End::Broken)?;
            let Some((p, seen, found, colour)) = spot else {
                if self.game_over()? { break } else { continue }
            };
            if interrupt.get() != Stop::None {
                return Err(End::Stopped);
            }
            let from = *track.get_or_insert((p, seen, colour));
            let mut to = p;
            if (p.x - from.0.x).abs() > 6 && seen > from.1 {
                // The last lead did not do.
                if tried { lead = (lead + 1) % leads.len() }
                tried = true;
                to.x += ((p.x - from.0.x) as f64 / (seen - from.1) as f64 * (leads[lead] + takes)) as i32;
            }
            // It will have left the game by then: nothing is to be hit there.
            if to.x < 0 || to.x >= at.width {
                last = Some((p, now()));
                continue;
            }
            let to = Point { x: at.x + to.x, y: at.y + to.y };
            self.does(&[click(to, json!({}))], Pace::default())?;
            let done = now();
            takes = takes * 0.7 + (done - seen) as f64 * 0.3;
            acts.push((seen.saturating_sub(began), found.saturating_sub(began)));
            last = Some((p, done));
        }
        self.fresh()?;
        let r = self.target.game(self.desktop, None).map_err(End::Broken)?;
        let list = |v: &Value| v.as_array().cloned().unwrap_or_default();
        let (stages, figures) = (list(&r["stages"]), list(&r["figures"]));
        let half = |s: &&Value| s["hit"].as_u64().unwrap_or(0) * 2 >= s["of"].as_u64().unwrap_or(1);
        let last_of = |kind: &str| stages.iter().filter(|s| s["kind"] == kind).filter(half).next_back();
        let limit = last_of("time").map(|s| s["ms"].clone());
        let must = stages.iter().filter(|s| s["kind"] == "time" && s["ms"].as_u64() >= Some(MUST)).all(|s| s["hit"] == s["of"]);
        let of = |what: &dyn Fn(u64, u64, u64, u64) -> u64| median(figures.iter().filter_map(|f| { let (shown, hit) = (f["shown"].as_u64()?, f["hit"].as_u64()?); acts.iter().rev().find(|a| a.0 >= shown && a.0 <= hit).map(|a| what(shown, hit, a.0, a.1)) }).collect());
        // To be looked at in the end: blue what was hit, red what was not and how hard that was.
        let edges = |hit: bool| figures.iter().filter(|f| f["hit"].is_u64() == hit).map(|f| f["edge"].clone()).collect::<Vec<_>>();
        let labels: Vec<Value> = figures.iter().filter(|f| f["hit"].is_null()).map(|f| { let e = list(&f["edge"]); let mean = |k: usize| e.iter().filter_map(|p| p[k].as_i64()).sum::<i64>() / e.len().max(1) as i64; json!([mean(0), mean(1), f["label"]]) }).collect();
        self.pictures.push(json!({ "kind": "pops", "lines": edges(true), "red": edges(false), "labels": labels, "size": [at.width, at.height] }));
        let frame = frame.ceil() as u64;
        Ok(json!({ "ok": must && limit.is_some() && r["beside"] == 0, "stages": stages, "limit": limit, "frame": frame, "screen": limit == Some(json!(frame)), "small": last_of("small").map(|s| s["px"].clone()), "speed": last_of("moving").map(|s| s["speed"].clone()),
            "hit": figures.iter().filter(|f| f["hit"].is_u64()).count(), "of": figures.len(), "beside": r["beside"], "where": r["where"], "late": r["late"],
            "see": of(&|shown, _, seen, _| seen - shown), "find": of(&|_, _, seen, found| found - seen), "click": of(&|_, hit, _, found| hit.saturating_sub(found)), "whole": of(&|shown, hit, _, _| hit - shown) }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Played by somebody who hits all that shows longer than `needs` ms, wherever it is.
    fn played(needs: u64) -> (Board, Value) {
        let mut b = Board::new(7, (900, 520), 1.0, 17, 1000);
        let mut t = 1000;
        while !b.over(t) {
            b.scene(t);
            b.drawn(t);
            if let Some((i, e)) = b.on.clone().filter(|o| b.figures[o.0].hit.is_none() && t >= b.figures[o.0].shown.unwrap() + needs) {
                let n = e.len() as i32;
                let mid = Point { x: e.iter().map(|p| p.x).sum::<i32>() / n, y: e.iter().map(|p| p.y).sum::<i32>() / n };
                b.down(mid, t);
                assert!(b.figures[i].hit.is_some());
            }
            t += 1;
            assert!(t < 60_000, "it ends");
        }
        let r = b.report();
        (b, r)
    }

    #[test]
    fn it_goes_on_until_fewer_than_half_are_hit() {
        let (_, r) = played(20);
        let s = r["stages"].as_array().unwrap();
        assert_eq!((&s[9]["ms"], &s[9]["hit"], &s[8]["ms"], &s[8]["hit"]), (&json!(17), &json!(0), &json!(24), &json!(4)), "{r}");
        let kinds: Vec<_> = r["stages"].as_array().unwrap().iter().map(|s| s["level"].as_str().unwrap().to_string()).collect();
        assert_eq!(kinds[8..], ["24 ms", "17 ms", "24 px", "12 px", "6 px", "4 px", "400 px/s", "800 px/s", "1600 px/s", "3200 px/s", "6400 px/s", "12800 px/s", "25600 px/s"], "each kind to its limit");
        let (b, _) = played(0);
        assert_eq!(b.at + 1, b.stages.len(), "whoever hits all gets all");
    }

    #[test]
    fn a_click_counts_inside_the_edge_while_it_shows_later_it_is_late_and_elsewhere_beside() {
        let board = || { let mut b = Board::new(7, (800, 500), 1.0, 17, 1000); let from = b.figures[0].from; assert!(b.scene(from - 1).is_empty()); b.scene(from); b.drawn(from); (b, from) };
        let (mut b, from) = board();
        let f = b.figures[0].clone();
        b.down(Point { x: f.at.x + f.r + 3, y: f.at.y }, from + 5);
        assert_eq!((b.beside, b.figures[0].hit), (1, None));
        b.down(f.at, from + 9);
        assert_eq!(b.figures[0].hit, Some(from + 9));
        assert_eq!(b.scene(from + 10), [Piece { edge: f.edge(from), colour: HIT }], "only its trace is left");
        let (mut slow, _) = board();
        slow.scene(f.until);
        slow.drawn(f.until);
        slow.down(f.at, f.until + 20);
        assert_eq!((slow.late, slow.beside), (1, 0));
    }
}
