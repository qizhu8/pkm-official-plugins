//! He takes a picture of anything on his screen, and PKM draws it beside the original, with the pointer (art.rs says which strokes, easel.rs is the board). The
//! picture is only in memory and gone with the window; no model sees it. How like it the drawing became is measured on the screen, not in the plan.

use super::art::{self, Pic, Stroke};
use super::easel::Ink;
use super::engine::Pace;
use super::frame::Bgra;
use super::guard::Stop;
use super::hands::{End, Is, Test};
use super::{Point, Rect};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};

const WAYS: [&str; 3] = ["dots", "outlines", "sketch"];
const TIMES: [u64; 3] = [30, 60, 120];
/// Nobody decides for so long: the window closes.
const FORGOTTEN: u64 = 30 * 60_000;
/// So little contrast (0 to 1) that a pencil sketch shows little.
const FLAT: f32 = 0.22;

/// Where the original and `n` boards go in this area, all of the same size, with room for a heading above each. `k`: the scale; `shape`: width by height.
pub fn layout((w, h): (i32, i32), k: f64, shape: f64, n: usize) -> ((i32, i32), Vec<Rect>) {
    let px = |v: f64| (v * k).round() as i32;
    let (gap, head) = (px(12.0), px(44.0));
    let fits = |across: i32, down: i32| {
        let (cw, ch) = ((w - gap * (across + 1)) / across, (h - (head + gap) * down) / down);
        let by = (cw as f64 / shape).min(ch as f64).max(1.0);
        (across, down, (by * shape) as i32, by as i32)
    };
    // Whichever way it becomes larger: a wide one goes above the other.
    let all = if n > 1 { vec![fits(2, 2), fits(n as i32 + 1, 1)] } else { vec![fits(2, 1), fits(1, 2)] };
    let (across, _, cw, ch) = all.into_iter().max_by_key(|f| f.2).expect("two ways");
    let cells = (0..=n as i32).map(|i| {
        let (col, row) = (i % across, i / across);
        let left = (w - across * cw - (across - 1) * gap) / 2;
        Rect { x: left + col * (cw + gap), y: head + row * (ch + head + gap), width: cw, height: ch }
    }).collect();
    ((cw, ch), cells)
}

pub fn packed(p: &Pic) -> String {
    STANDARD.encode(p.px.concat())
}
fn unpacked(v: &Value) -> Option<Pic> {
    let (w, h) = (v["size"][0].as_u64()? as usize, v["size"][1].as_u64()? as usize);
    let bytes = STANDARD.decode(v["picture"].as_str()?).ok()?;
    (w > 0 && h > 0 && bytes.len() == w * h * 3).then(|| Pic::new(w, h, bytes.chunks(3).map(|c| [c[0], c[1], c[2]]).collect()))
}
pub fn of_screen(b: &Bgra) -> Pic {
    Pic::new(b.width, b.height, b.data.chunks(4).map(|c| [c[2], c[1], c[0]]).collect())
}

/// What he chose, kept for the next picture.
struct Choice {
    way: String,
    seconds: u64,
}
/// The board that is drawn on now.
struct Board {
    at: Rect,
    /// Where to click for each colour, each pen, and the bucket.
    tools: Vec<Point>,
    colours: usize,
    colour: usize,
    pen: Option<usize>,
    sent: u64,
    /// Points of lines that were sent, and the pause after each, so that all of them arrive.
    points: u64,
    gap: u64,
    /// Which part of them may get lost before it goes slower: in a contour it shows, a dot is simply drawn again.
    may_lose: f64,
    /// How many movements (`size`) go through in a second, as it was lately.
    rate: f64,
}
/// What the pointer has to do for it, without choosing a colour.
fn size(s: &Stroke) -> f64 {
    s.points.len() as f64 + 2.0
}
/// How long the photo of the self-test may take to draw (s). Where movements go through fast it is done much sooner.
const PHOTO: u64 = 25;
/// How many of them the window can count: one that stays where it was is none.
fn steps(l: &[[i32; 2]]) -> u64 {
    l.windows(2).filter(|p| p[0] != p[1]).count() as u64
}

fn cell(v: &Value) -> Rect {
    let n = |k: usize, or: i64| v[k].as_i64().unwrap_or(or) as i32;
    Rect { x: n(0, 0), y: n(1, 0), width: n(2, 100), height: n(3, 100) }
}

/// The original and what is drawn beside it, on the screen.
fn both(shown: &Value) -> Rect {
    let all: Vec<Rect> = shown["places"].as_array().into_iter().flatten().map(cell).collect();
    let (x, y) = (all.iter().map(|r| r.x).min().unwrap_or(0), all.iter().map(|r| r.y).min().unwrap_or(0));
    Rect { x, y, width: all.iter().map(|r| r.x + r.width).max().unwrap_or(1) - x, height: all.iter().map(|r| r.y + r.height).max().unwrap_or(1) - y }
}

impl Test<'_> {
    fn asks(&mut self, what: Value) -> Is<Value> {
        self.target.ask(self.desktop, &what).map_err(End::Broken)
    }
    fn say(&self, k: &str, with: &[(&str, String)]) -> String {
        with.iter().fold(self.words["picture"][k].as_str().unwrap_or(k).to_string(), |t, (k, v)| t.replace(&format!("{{{k}}}"), v))
    }
    fn way(&self, way: &str) -> String {
        self.words["picture"]["ways"][way].as_str().unwrap_or(way).to_string()
    }
    /// The head of the window, over all of its width.
    fn heads(&mut self, title: String, line: String, seconds: f64) -> Is<()> {
        (self.progress)(json!({ "text": title }));
        self.target.show(&json!({ "title": title, "line": line, "wide": true, "done": [], "from": 0.0, "to": if seconds > 0.0 { 1.0 } else { 0.0 }, "seconds": seconds, "left": if seconds > 0.0 { json!(seconds) } else { Value::Null } })).map_err(End::Broken)
    }
    /// Until he clicked a button of the window. His hand is free all that time.
    fn choice(&mut self) -> Is<String> {
        // He looks for a picture, reads, thinks: his other windows come first.
        self.target.front(self.desktop, false).map_err(End::Broken)?;
        for _ in 0..FORGOTTEN / 60 {
            if let Some(c) = self.asks(json!({ "op": "chosen" }))?["chosen"].as_str() {
                return Ok(c.into());
            }
            if self.interrupt.get() == Stop::Stop {
                return Err(End::Stopped);
            }
            (self.sleep)(60);
        }
        Ok("close".into())
    }
    /// His hand is still: then it is PKM's turn.
    fn my_turn(&mut self) -> Is<()> {
        for _ in 0..40 {
            if self.interrupt.get() == Stop::Stop {
                return Err(End::Stopped);
            }
            (self.again)();
            (self.sleep)(500);
            if self.interrupt.get() == Stop::None {
                return Ok(());
            }
        }
        Err(End::Stopped)
    }

    /// The whole of it, until he closes the window.
    pub fn picture(&mut self) -> Value {
        let mut drawn = Vec::new();
        let r = self.pictures(&mut drawn);
        let mut out = json!({ "at": super::now_ms(), "done": r.is_ok(), "drawn": drawn });
        match r {
            Err(End::Broken(e)) => {
                out["code"] = json!(["window", "front"].into_iter().find(|c| e.starts_with(&format!("{c}:"))).unwrap_or("input"));
                out["why"] = json!(e);
            }
            Err(End::Stopped) => out["why"] = json!("stopped"),
            Ok(()) => {}
        }
        out
    }

    fn pictures(&mut self, drawn: &mut Vec<Value>) -> Is<()> {
        let monitors = self.desktop.monitors();
        let home = monitors.iter().find(|m| m.primary).or(monitors.first()).cloned().ok_or_else(|| End::Broken("no screen is on".into()))?;
        self.place(Self::window_on(&home))?;
        let room = self.asks(json!({ "op": "room", "name": self.say("original", &[]) }))?;
        let (area, k) = ((room["area"][0].as_i64().unwrap_or(800) as i32, room["area"][1].as_i64().unwrap_or(500) as i32), room["scale"].as_f64().unwrap_or(1.0));
        let px = |v: f64| (v * k).round() as i32;
        let mut choice = Choice { way: "sketch".into(), seconds: 30 };
        let mut note = String::new();
        loop {
            self.heads(self.say("take", &[]), if note.is_empty() { self.say("takeLine", &[]) } else { std::mem::take(&mut note) }, 0.0)?;
            let mid = area.0 / 2;
            self.asks(json!({ "op": "buttons", "buttons": [
                { "id": "take", "text": self.say("takeIt", &[]), "at": [mid - px(220.0), area.1 / 2 - px(110.0), px(440.0), px(110.0)], "size": 40, "first": true },
                { "id": "mine", "text": self.say("mine", &[]), "at": [mid - px(220.0), area.1 / 2 + px(30.0), px(440.0), px(50.0)], "size": 20 },
                { "id": "close", "text": self.say("close", &[]), "at": [mid - px(90.0), area.1 / 2 + px(110.0), px(180.0), px(44.0)], "size": 20 }] }))?;
            let what = self.choice()?;
            if what == "close" {
                return Ok(());
            }
            if what == "mine" {
                // He is told before it happens.
                self.asks(json!({ "op": "buttons", "buttons": [] }))?;
                self.heads(self.say("mineSoon", &[]), self.say("mineLine", &[]), 3.0)?;
                (self.sleep)(3000);
            }
            // PKM's own windows and questions are not in it.
            self.desktop.leave_out(true);
            let got = self.picks(what == "mine");
            self.desktop.leave_out(false);
            let got = got?;
            if got["state"] != "there" {
                note = if got["why"].is_string() { self.say("failed", &[]) } else { String::new() };
                continue;
            }
            if !self.draws_it(&got, area, k, &mut choice, drawn)? {
                return Ok(());
            }
        }
    }

    fn picks(&mut self, mine: bool) -> Is<Value> {
        self.asks(json!({ "op": "pick", "mine": mine, "seed": self.seed, "words": self.words["picture"] }))?;
        for _ in 0..FORGOTTEN / 60 {
            let r = self.asks(json!({ "op": "picked" }))?;
            if r["state"] != "waits" {
                return Ok(r);
            }
            if self.interrupt.get() == Stop::Stop {
                return Err(End::Stopped);
            }
            (self.sleep)(60);
        }
        Err(End::Stopped)
    }

    /// The same picture in as many ways as he likes. True: he wants another one.
    fn draws_it(&mut self, got: &Value, area: (i32, i32), k: f64, choice: &mut Choice, drawn: &mut Vec<Value>) -> Is<bool> {
        let px = |v: f64| (v * k).round() as i32;
        loop {
            let shown = self.asks(json!({ "op": "cells", "n": 1 }))?;
            let pic = unpacked(&shown).ok_or_else(|| End::Broken("window: the picture did not arrive".into()))?;
            let flat = art::stretched(&pic.greys()).1 < FLAT;
            let line = if got["black"] == true { "black" } else if flat { "flat" } else { "howLine" };
            self.heads(self.say("how", &[]), self.say(line, &[]), 0.0)?;
            // The choices stand where the drawing will be.
            let to = cell(&shown["cells"][1]);
            loop {
                let wide = (to.width - px(20.0)).min(px(520.0)).max(px(260.0));
                let x = (to.x + (to.width - wide) / 2).clamp(0, (area.0 - wide).max(0));
                // Nine rows, as high as there is room for.
                let row = ((area.1 - px(8.0)).min(px(9.0 * 54.0)) / 9).max(px(30.0));
                let top = (to.y + (to.height - row * 9) / 2).clamp(0, (area.1 - row * 9).max(0));
                let mut buttons: Vec<Value> = ["dots", "outlines", "sketch", "all"].iter().enumerate().map(|(i, w)| json!({ "id": format!("way:{w}"), "text": self.way(w), "at": [x, top + i as i32 * row, wide, row - px(6.0)], "size": 22, "radio": true, "on": choice.way == *w })).collect();
                let third = (wide - px(12.0)) / 3;
                buttons.extend(TIMES.iter().enumerate().map(|(i, s)| json!({ "id": format!("time:{s}"), "text": self.words["picture"]["times"][i].as_str().unwrap_or("?"), "at": [x + i as i32 * (third + px(6.0)), top + row * 9 / 2, third, row - px(6.0)], "size": 20, "radio": true, "on": choice.seconds == *s })));
                buttons.push(json!({ "id": "draw", "text": self.say("draw", &[]), "at": [x, top + row * 6, wide, row * 3 / 2 - px(6.0)], "size": 32, "first": true }));
                buttons.push(json!({ "id": "another", "text": self.say("another", &[]), "at": [x, top + row * 8, (wide - px(6.0)) / 2, row - px(6.0)], "size": 18 }));
                buttons.push(json!({ "id": "close", "text": self.say("close", &[]), "at": [x + (wide + px(6.0)) / 2, top + row * 8, (wide - px(6.0)) / 2, row - px(6.0)], "size": 18 }));
                self.asks(json!({ "op": "buttons", "buttons": buttons }))?;
                let c = self.choice()?;
                match c.split_once(':') {
                    Some(("way", w)) => choice.way = w.into(),
                    Some(("time", s)) => choice.seconds = s.parse().unwrap_or(30),
                    _ if c == "draw" => break,
                    _ if c == "another" => return Ok(true),
                    _ if c == "close" => return Ok(false),
                    _ => {}
                }
            }
            self.asks(json!({ "op": "buttons", "buttons": [] }))?;
            let ways: Vec<&str> = if choice.way == "all" { WAYS.to_vec() } else { WAYS.into_iter().filter(|w| *w == choice.way).collect() };
            let shown = self.asks(json!({ "op": "cells", "n": ways.len() }))?;
            let pic = unpacked(&shown).ok_or_else(|| End::Broken("window: the picture did not arrive".into()))?;
            let mut stopped = false;
            for (i, way) in ways.iter().enumerate() {
                self.heads(if ways.len() > 1 { self.say("drawsOne", &[("way", self.way(way)), ("n", (i + 1).to_string()), ("of", ways.len().to_string())]) } else { self.say("draws", &[("way", self.way(way))]) }, self.say("still", &[]), choice.seconds as f64)?;
                self.target.front(self.desktop, true).map_err(End::Broken)?;
                let r = match self.my_turn() { Ok(()) => self.draws_way(way, i, cell(&shown["boards"][i]), &pic, choice.seconds), Err(e) => Err(e) };
                match r {
                    Ok(r) => drawn.push(r),
                    // His hand came: what is there stays, and he decides.
                    Err(End::Stopped) if self.interrupt.get() != Stop::Stop => {
                        stopped = true;
                        break;
                    }
                    Err(e) => return Err(e),
                }
            }
            let last = drawn.last().filter(|_| !stopped && ways.len() == 1);
            let line = last.map_or_else(|| self.say(if stopped { "touched" } else { "compare" }, &[]), |r| self.result(r));
            self.heads(self.say(if stopped { "stopped" } else { "ready" }, &[]), line, 0.0)?;
            // As it stands there now, whatever he looks at afterwards; it is only given on when he says so.
            let shot = if drawn.is_empty() || stopped { Value::Null } else { self.shot(both(&shown), super::hands::SHOT * 2) };
            // What he can look at in another way, then what comes next.
            let mut ids = Vec::new();
            if ways.len() == 1 {
                ids.extend(["over", "differences"]);
                ids.extend((ways[0] == "sketch").then_some("grey"));
            }
            ids.extend((!shot.is_null()).then_some("keep"));
            ids.extend(["another", "other", "close"]);
            let (gap, high) = (px(6.0), px(46.0));
            let wide = ((area.0 - px(24.0) - gap * (ids.len() as i32 - 1)) / ids.len() as i32).min(px(300.0));
            let left = (area.0 - (wide + gap) * ids.len() as i32 + gap) / 2;
            loop {
                let buttons: Vec<Value> = ids.iter().enumerate().map(|(i, id)| json!({ "id": id, "text": self.say(id, &[]), "at": [left + i as i32 * (wide + gap), area.1 - high - px(6.0), wide, high], "size": 20, "toggle": matches!(*id, "over" | "differences" | "grey") })).collect();
                self.asks(json!({ "op": "buttons", "buttons": buttons, "end": true }))?;
                match self.choice()?.as_str() {
                    "keep" => {
                        if let Some(d) = drawn.last_mut() { d["shot"] = shot.clone() }
                        ids.iter_mut().filter(|i| **i == "keep").for_each(|i| *i = "kept");
                    }
                    "another" => return Ok(true),
                    "other" => break,
                    "close" => return Ok(false),
                    // What is only shown differently the window does by itself.
                    _ => {}
                }
            }
        }
    }

    fn result(&self, r: &Value) -> String {
        self.words_of(if r["way"] == "sketch" { "sketchResult" } else { "result" }, r)
    }
    fn words_of(&self, k: &str, r: &Value) -> String {
        let n = |k: &str| r[k].as_f64().unwrap_or(0.0).round().to_string();
        self.say(k, &[("like", n("like")), ("bright", n("bright")), ("lines", n("lines")), ("strokes", n("strokes")), ("seconds", n("seconds"))])
    }

    /// Sends these strokes, colour and pen chosen by clicking them, and waits until the window has them. It ends at `until` (ms) however fast this
    /// computer is, as how fast it goes is measured all the time: the last ones, which are the least important, are left out then. How many were sent.
    fn strokes(&mut self, b: &mut Board, all: &[Stroke], until: u64) -> Is<usize> {
        let mut at = 0;
        while at < all.len() {
            let from = (self.now)();
            let time = until.saturating_sub(from) as f64 / 1000.0;
            if time <= 0.0 {
                break;
            }
            let (mut lines, mut sent, first): (Vec<Vec<[i32; 2]>>, f64, usize) = (Vec::new(), 0.0, at);
            // A third of a second, then it looks at the time again.
            while at < all.len() && at - first < 150 && sent < b.rate * time.min(0.35) {
                let s = &all[at];
                at += 1;
                sent += size(s);
                let mut choose = |i: usize| { sent += 3.0; lines.push(vec![[b.tools[i].x, b.tools[i].y]]) };
                if s.colour != b.colour {
                    choose(s.colour);
                    b.colour = s.colour;
                }
                if s.pen != b.pen {
                    choose(s.pen.map_or(b.tools.len() - 1, |p| b.colours + p));
                    b.pen = s.pen;
                }
                lines.push(s.points.iter().map(|p| [b.at.x + p.0, b.at.y + p.1]).collect());
            }
            self.sends(b, lines)?;
            let now = sent / ((self.now)().saturating_sub(from).max(1) as f64 / 1000.0);
            b.rate = (b.rate * 0.5 + now * 0.5).max(50.0);
        }
        Ok(at)
    }
    /// Never more under way than Windows keeps for a window. When other points arrive than were sent, the next ones are sent slower. How many are
    /// missing or too many, when it is more than one of a hundred.
    fn sends(&mut self, b: &mut Board, lines: Vec<Vec<[i32; 2]>>) -> Is<u64> {
        b.sent += lines.len() as u64;
        let new = lines.iter().map(|l| steps(l)).sum::<u64>();
        b.points += new;
        self.does(&[json!({ "type": "strokes", "space": "screen", "strokes": lines, "gapUs": b.gap })], Pace { point: 0, ..Pace::default() })?;
        let mut came = 0;
        for _ in 0..400 {
            let n = self.asks(json!({ "op": "count" }))?;
            came = n["strokes"].as_u64().unwrap_or(0);
            if came >= b.sent {
                // Too few: some were merged. Too many: something else moves the pointer, too.
                let points = n["points"].as_u64().unwrap_or(0);
                let off = b.points.abs_diff(points);
                b.points = points;
                // A few are no reason: Windows puts one of a hundred together with the next at any pace, and a mouse on the table trembles. In a contour it
                // never becomes faster again: a long line whose points were lost cannot be taken back.
                let lost = if off as f64 > new as f64 * b.may_lose { off } else { 0 };
                if lost > 0 {
                    b.gap = (b.gap * 3 / 2).clamp(150, 4000);
                }
                return Ok(lost);
            }
            (self.sleep)(5);
        }
        Err(End::Broken(format!("input: {came} of {} strokes arrived", b.sent)))
    }

    /// How many movements go through here in a second, as short lines here and there and as a long one; and how many points were lost.
    fn pace(&mut self, b: &mut Board) -> Is<(f64, f64, u64)> {
        let now = self.now;
        let there = [b.tools[0], b.tools[1]];
        let mut fast = |t: &mut Self, lines: Vec<Vec<[i32; 2]>>| -> Is<(f64, u64)> {
            let (from, n) = (now(), lines.iter().map(|l| l.len() + 2).sum::<usize>());
            let lost = t.sends(b, lines)?;
            Ok(((n as f64 / ((now() - from).max(1) as f64 / 1000.0)).clamp(100.0, 20_000.0), lost))
        };
        let (short, wrong) = fast(self, (0..100).map(|i| { let p = there[i % 2]; vec![[p.x, p.y], [p.x + 3, p.y + 1]] }).collect())?;
        let (long, also) = fast(self, vec![(0..160).map(|i| [there[0].x + i % 3, there[0].y + i % 2]).collect()])?;
        // They chose something there.
        (b.colour, b.pen) = (usize::MAX, Some(usize::MAX));
        Ok((short, long, wrong + also))
    }

    /// The whole paper in one colour: whatever happens then, none of it is left white.
    fn covers(&mut self, b: &mut Board, p: &art::Painter, pic: &Pic, at: Rect) -> Is<()> {
        self.strokes(b, &p.whole(pic, None), u64::MAX)?;
        for _ in 0..3 {
            let missing = p.whole(pic, Some(&self.paper(at)?));
            if missing.is_empty() || p.ground == 0 {
                break;
            }
            self.strokes(b, &missing, u64::MAX)?;
        }
        Ok(())
    }
    /// Until `end` the strokes that bring it nearest to the picture, each time by what is there now; then a look whether any paper is left.
    fn paints(&mut self, b: &mut Board, p: &art::Painter, pic: &Pic, at: Rect, end: u64) -> Is<usize> {
        let (mut count, last) = (0, end.saturating_sub(900));
        loop {
            let left = last.saturating_sub((self.now)()) as f64 / 1000.0;
            if left < 0.15 {
                break;
            }
            let seen = self.paper(at)?;
            // About a third of what is left, as the next look knows more.
            let next = p.next(pic, &seen, (b.rate * if left < 1.5 { left } else { left * 0.3 }) as usize);
            if next.is_empty() {
                break;
            }
            count += self.strokes(b, &next, last)?;
        }
        // Also the last strokes are looked at: a click on a colour that did not arrive leaves dots in the wrong one, and those are the worst there are.
        for of in [0.4, 0.15, 0.0] {
            let seen = self.paper(at)?;
            let rest = [p.next(pic, &seen, (b.rate * of) as usize), p.last(pic, &seen)].concat();
            count += self.strokes(b, &rest, end)?;
        }
        Ok(count)
    }

    fn draws_way(&mut self, way: &str, i: usize, at: Rect, pic: &Pic, seconds: u64) -> Is<Value> {
        let now = self.now;
        let easel = |t: &mut Self, palette: &[[u8; 3]], pens: &[i32], ink: Ink, gap: u64| -> Is<Board> {
            let r = t.asks(json!({ "op": "easel", "board": i, "palette": palette, "pens": pens, "ink": ink as u8, "name": t.say("drawnAs", &[("way", t.way(way))]) }))?;
            let tools: Vec<Point> = r["tools"].as_array().into_iter().flatten().map(|p| Point { x: p[0].as_i64().unwrap_or(0) as i32, y: p[1].as_i64().unwrap_or(0) as i32 }).collect();
            if tools.len() != palette.len() + pens.len() + 1 {
                return Err(End::Broken("window: it has no palette".into()));
            }
            Ok(Board { at, tools, colours: palette.len(), colour: usize::MAX, pen: Some(usize::MAX), sent: 0, points: 0, gap, may_lose: match way { "dots" => 0.2, "outlines" => 0.03, _ => 0.03 }, rate: 300.0 })
        };
        // At a pace at which exactly what was sent arrives. On the palette, where it draws nothing.
        let mut b = easel(self, &[[255; 3]], &[1], Ink::Flat, 0)?;
        let (mut dots, mut moves) = (300.0, 300.0);
        let tries = now();
        while now() < tries + 1500 {
            let (d, m, lost) = self.pace(&mut b)?;
            (dots, moves) = (d, m);
            if lost == 0 {
                break;
            }
        }
        let gap = b.gap;
        let rate = match way { "dots" => dots, _ => moves };
        // Until then it draws; the last of the time is for looking at it.
        let end = tries + seconds * 1000 - 500;
        let part = |of: f64| tries + ((end - tries) as f64 * of) as u64;
        let most = |rate: f64| (rate * end.saturating_sub(now()) as f64 / 1000.0 * 0.9) as usize;
        let (mut count, mut planned) = (0, None);
        match way {
            "outlines" => {
                let a = art::outlines(pic, most(rate));
                b = Board { rate, ..easel(self, &a.plan.palette, &a.plan.pens, a.plan.ink, gap)? };
                self.covers(&mut b, &a.painter, pic, at)?;
                count += self.strokes(&mut b, &a.plan.strokes, part(0.55))?;
                // From here on by what is really on the paper. The second time what the lines cut off.
                for until in [0.7, 0.75] {
                    let fills = a.fills(&self.paper(at)?);
                    count += self.strokes(&mut b, &fills, part(until))?;
                }
                count += self.paints(&mut b, &a.painter, pic, at, end)?;
            }
            "dots" => {
                let p = art::Painter::dots(pic);
                b = Board { rate, ..easel(self, &p.palette, &p.pens, Ink::Smooth, gap)? };
                self.covers(&mut b, &p, pic, at)?;
                count += self.paints(&mut b, &p, pic, at, end)?;
            }
            _ => {
                let p = art::sketch(pic, most(rate));
                b = Board { rate, ..easel(self, &p.palette, &p.pens, p.ink, gap)? };
                // The contours first, those of the main things before all others. They are long, and what gets lost in one shows. A pencil cannot take it back,
                // so they are looked at, and drawn once more, slower and on a new sheet, when they are not right.
                let (mut n, mut right) = (0, 0.0);
                for (again, of) in [(false, 0.3), (true, 0.5), (true, 0.7)] {
                    if again {
                        let gap = (b.gap * 2).max(1000);
                        b = Board { rate: b.rate, ..easel(self, &p.palette, &p.pens, p.ink, gap)? };
                    }
                    n = self.strokes(&mut b, &p.strokes, part(of))?;
                    let missing = art::lost(&p.strokes[..n], &self.paper(at)?);
                    self.strokes(&mut b, &missing, part(of))?;
                    right = art::as_planned(&p, &p.strokes[..n], &self.paper(at)?);
                    // Even one line across the picture is seen at once.
                    if right >= 99.0 {
                        break;
                    }
                }
                let mut sent = p.strokes[..n].to_vec();
                // Hatching is many short lines, which go at another pace. It is planned once for the time that is left: a second plan over the first would be
                // too dark.
                let (short, ..) = self.pace(&mut b)?;
                b.rate = short;
                let layers = art::hatching(pic, &p, most(short), self.seed);
                let more = self.strokes(&mut b, &layers, end)?;
                sent.extend_from_slice(&layers[..more]);
                count = sent.len();
                planned = Some((p, sent, right));
            }
        }
        let took = (now() - tries) as f64 / 1000.0;
        let seen = self.paper(at)?;
        let mut r = json!({ "way": way, "strokes": count, "seconds": (took * 10.0).round() / 10.0, "wanted": seconds, "perSecond": rate.round(), "gapUs": b.gap, "size": [pic.w, pic.h] });
        if way == "sketch" {
            let (bright, lines) = art::sketch_likeness(pic, &seen);
            if let Some((p, sent, contours)) = planned {
                r["planned"] = json!((art::as_planned(&p, &sent, &seen) * 10.0).round() / 10.0);
                r["outlines"] = json!((contours * 10.0).round() / 10.0);
            }
            (r["bright"], r["lines"]) = (json!(bright.round()), json!(lines.round()));
        } else {
            r["like"] = json!(art::likeness(pic, &seen).round());
        }
        let short = self.words_of(if way == "sketch" { "sketchLike" } else { "like" }, &r);
        self.asks(json!({ "op": "named", "board": i, "name": format!("{} · {short}", self.way(way)) }))?;
        Ok(r)
    }
    /// The self-test: the photo of a cup and an apple as a pencil sketch, the photo beside it all the time. Both stay in the window until the end.
    pub(super) fn draws_photo(&mut self) -> Is<(Value, Value)> {
        self.asks(json!({ "op": "room", "name": self.say("photo", &[]) }))?;
        self.asks(json!({ "op": "photo", "seed": self.seed }))?;
        let shown = self.asks(json!({ "op": "cells", "n": 1 }))?;
        let pic = unpacked(&shown).ok_or_else(|| End::Broken("window: the photo did not arrive".into()))?;
        let r = self.draws_way("sketch", 0, cell(&shown["boards"][0]), &pic, PHOTO);
        let shot = if r.is_ok() { self.shot(both(&shown), super::hands::SHOT * 2) } else { Value::Null };
        // Also after a stop: the window is as it was, and what is drawn stays to be looked at.
        self.asks(json!({ "op": "keep" }))?;
        r.map(|r| (r, shot))
    }
    /// What is on the paper now, as the screen shows it.
    fn paper(&mut self, at: Rect) -> Is<Pic> {
        // The window draws every 15 ms what came.
        (self.sleep)(90);
        self.desktop.capture(at).map(|b| of_screen(&b)).map_err(End::Broken)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn original_and_drawing_have_the_same_size_and_do_not_meet() {
        for (shape, n) in [(1.5, 1), (0.6, 1), (4.0, 1), (1.5, 3), (0.5, 3)] {
            let ((w, h), cells) = layout((1500, 700), 1.0, shape, n);
            assert_eq!(cells.len(), n + 1);
            assert!(w > 200 && h > 100, "{shape}: {w} x {h}");
            for (i, a) in cells.iter().enumerate() {
                assert_eq!((a.width, a.height), (w, h));
                assert!(a.x >= 0 && a.y >= 40 && a.x + w <= 1500 && a.y + h <= 700, "{a:?}");
                assert!(cells[..i].iter().all(|b| a.intersect(*b).is_none()), "{cells:?}");
            }
        }
        let (_, wide) = layout((1500, 900), 1.0, 4.0, 1);
        assert_eq!(wide[0].x, wide[1].x, "a wide one stands above the other");
    }

    fn runs(clicks: &[&str], stop_at: Option<usize>) -> (Value, Vec<Value>, super::super::sim::SimDesktop) {
        runs_at(clicks, stop_at, &|_| 20)
    }
    /// `each`: how long one movement takes here (µs), at this time (ms).
    fn runs_at(clicks: &[&str], stop_at: Option<usize>, each: &dyn Fn(u64) -> u64) -> (Value, Vec<Value>, super::super::sim::SimDesktop) {
        use super::super::{guard::Interrupt, hands::SimTarget, sim::{SimDesktop, TEST_APP}};
        let (mut desktop, interrupt) = (SimDesktop::scene(), Interrupt::default());
        let clock = desktop.clock.clone();
        let count = std::cell::Cell::new(0);
        let add = |us: u64| {
            let slow = each(clock.load(std::sync::atomic::Ordering::SeqCst) / 1000);
            clock.fetch_add(us.max(slow), std::sync::atomic::Ordering::SeqCst);
            if us == 0 {
                count.set(count.get() + 1);
                if stop_at == Some(count.get()) {
                    interrupt.raise(Stop::Takeover);
                }
            }
        };
        desktop.reads.begin(Vec::new(), &[TEST_APP.into()]);
        let mut target = SimTarget(Vec::new(), clicks.iter().map(|c| c.to_string()).collect());
        let r = Test { desktop: &mut desktop, target: &mut target, interrupt: &interrupt, app: TEST_APP.into(), touched: &|| 0, again: &|| interrupt.clear(), sleep: &|ms| add(ms * 1000), now: &|| clock.load(std::sync::atomic::Ordering::SeqCst) / 1000, pause: &add, progress: &|_| {}, dies: &|| None,
            words: &json!({}), asks: 0, known: &json!({}), limits: false, done: Vec::new(), seed: 7, only: Vec::new(), pictures: Vec::new() }.picture();
        (r, target.0, desktop)
    }

    /// On a computer as his: 0.81 ms for each event, one movement of ninety put together with the next, a screen of 2560 × 1600.
    pub(super) fn on_his(pic: &Pic, way: &str, seconds: u64, stop_at_ms: Option<u64>) -> (Value, Pic, Pic) {
        use super::super::{guard::Interrupt, hands::SimTarget, sim::{SimDesktop, TEST_APP}};
        use std::sync::atomic::Ordering::SeqCst;
        let (mut desktop, interrupt) = (SimDesktop::scene(), Interrupt::default());
        let all = Rect { x: 0, y: 0, width: 2560, height: 1600 };
        (desktop.monitors[0].bounds, desktop.monitors[0].work) = (all, all);
        (desktop.way, desktop.taken) = ((810, 90), Some(pic.clone()));
        let clock = desktop.clock.clone();
        let from = std::cell::Cell::new(None);
        let add = |us: u64| {
            let t = clock.fetch_add(us, SeqCst) + us;
            if us == 0 || us < 20_000 {
                let began = from.get().unwrap_or(t);
                from.set(Some(began));
                if stop_at_ms.is_some_and(|ms| t - began > ms * 1000) {
                    interrupt.raise(Stop::Takeover);
                }
            }
        };
        desktop.reads.begin(Vec::new(), &[TEST_APP.into()]);
        let clicks = ["take".to_string(), format!("way:{way}"), format!("time:{seconds}"), "draw".into(), "close".into()];
        let mut target = SimTarget(Vec::new(), clicks.into_iter().collect());
        let r = Test { desktop: &mut desktop, target: &mut target, interrupt: &interrupt, app: TEST_APP.into(), touched: &|| 0, again: &|| interrupt.clear(), sleep: &|ms| add(ms * 1000), now: &|| clock.load(SeqCst) / 1000, pause: &add, progress: &|_| {}, dies: &|| None,
            words: &json!({}), asks: 0, known: &json!({}), limits: false, done: Vec::new(), seed: 7, only: Vec::new(), pictures: Vec::new() }.picture();
        let e = desktop.easel.as_ref().unwrap();
        let (w, h) = (e.board.width as usize, e.board.height as usize);
        (r, pic.scaled(w, h), Pic::new(w, h, e.paper.clone()))
    }
    /// Blobs of any colour over a gradient, with details of all sizes.
    fn anything(seed: u64, w: usize, h: usize) -> Pic {
        let mut dice = super::super::hands::Dice::new(seed);
        let blobs: Vec<([f64; 3], [u8; 3])> = (0..60).map(|i| ([dice.next(w as i32) as f64, dice.next(h as i32) as f64, w as f64 / (3.0 + i as f64)], [0; 3].map(|_| dice.next(240) as u8))).collect();
        Pic::new(w, h, (0..w * h).map(|k| {
            let (x, y) = ((k % w) as f64, (k / w) as f64);
            blobs.iter().rev().find(|(b, _)| (x - b[0]).hypot(y - b[1]) < b[2]).map_or([(x * 200.0 / w as f64) as u8, (y * 200.0 / h as f64) as u8, 120], |b| b.1)
        }).collect())
    }

    #[test]
    fn no_paper_is_left_at_his_pace_whatever_the_picture_the_size_and_the_time_also_when_he_stops_it_early() {
        // As wide as the paper is at 100, 125, 150 and 175 percent, and tall ones.
        for (i, (w, h)) in [(640, 400), (801, 503), (961, 747), (1123, 702), (430, 760), (377, 251)].into_iter().enumerate() {
            // The first one is the photo; the others are harder than any photo.
            let pic = if i == 0 { super::super::photo::photo(701).unwrap() } else { anything(i as u64, w, h) };
            for way in ["dots", "outlines"] {
                let (r, want, got) = on_his(&pic, way, 30, None);
                let d = &r["drawn"][0];
                assert_eq!(art::bare(&want, &got), 0, "{w} x {h} {way}: {d}");
                assert!(d["like"].as_f64() >= Some(if i == 0 { 85.0 } else { 78.0 }) && d["seconds"].as_f64() <= Some(30.3) && d["perSecond"].as_f64() > Some(1000.0), "{w} x {h}: {d}");
                // He moves the mouse after a second.
                let (_, want, got) = on_his(&pic, way, 30, Some(1000));
                assert_eq!(art::bare(&want, &got), 0, "{w} x {h} {way}, stopped early");
            }
        }
    }

    fn ppm(at: &str) -> Pic {
        let b = std::fs::read(at).unwrap();
        let ends: Vec<usize> = b.iter().enumerate().filter(|x| *x.1 == b'\n').map(|x| x.0).take(3).collect();
        let n: Vec<usize> = String::from_utf8_lossy(&b[ends[0] + 1..ends[1]]).split(' ').map(|v| v.parse().unwrap()).collect();
        Pic::new(n[0], n[1], b[ends[2] + 1..].chunks(3).map(|c| [c[0], c[1], c[2]]).collect())
    }
    /// To look at: PICS=a.ppm,b.ppm WAYS=dots TIMES=30 OUT=folder cargo test --release drawn_on_his -- --ignored --nocapture
    #[test]
    #[ignore]
    fn drawn_on_his() {
        let v = |k: &str, or: &str| std::env::var(k).unwrap_or(or.into()).split(',').map(String::from).collect::<Vec<_>>();
        for at in v("PICS", "") {
            for way in v("WAYS", "dots") {
                for s in v("TIMES", "30") {
                    let pic = ppm(&at);
                    let (r, want, got) = on_his(&pic, &way, s.parse().unwrap(), None);
                    let name = std::path::Path::new(&at).file_stem().unwrap().to_string_lossy().into_owned();
                    let bare = art::bare(&want, &got);
                    println!("{name} {way} {s} s: bare {bare} {}", r["drawn"][0]);
                    let mut out = format!("P6\n{} {}\n255\n", got.w, got.h).into_bytes();
                    out.extend(got.px.iter().flatten());
                    std::fs::write(format!("{}/{name}-{way}-{s}.ppm", v("OUT", ".")[0]), out).unwrap();
                }
            }
        }
    }

    #[test]
    fn he_takes_a_picture_and_it_is_drawn_in_each_way_likened_by_what_is_on_the_screen() {
        let (r, shown, _) = runs(&["take", "way:all", "draw", "other", "way:dots", "time:60", "draw", "another", "mine", "close"], None);
        let d = r["drawn"].as_array().unwrap();
        assert_eq!((&r["done"], d.iter().map(|d| d["way"].as_str().unwrap()).collect::<Vec<_>>()), (&json!(true), vec!["dots", "outlines", "sketch", "dots"]), "{r}");
        assert!(d.iter().filter(|d| d["way"] != "sketch").all(|d| d["like"].as_f64() > Some(88.0)), "{d:?}");
        assert!(d[2]["bright"].as_f64() > Some(75.0) && d[2]["lines"].as_f64() > Some(75.0), "{}", d[2]);
        assert_eq!(d[3]["wanted"], 60);
        assert!(shown.iter().any(|s| s["buttons"].as_array().is_some_and(|b| b.iter().any(|b| b["id"] == "over"))), "original and drawing can be laid over each other");
    }

    #[test]
    fn it_ends_in_the_time_he_chose_also_where_it_becomes_slower_on_the_way_and_is_a_whole_picture_then() {
        for way in ["dots", "outlines", "sketch"] {
            // Fast when it is measured, and ten times slower from the fourth second on.
            let (r, _, desktop) = runs_at(&["take", &format!("way:{way}"), "draw", "close"], None, &|ms| if ms < 4000 { 3000 } else { 30_000 });
            let d = &r["drawn"][0];
            let seconds = d["seconds"].as_f64().unwrap();
            assert!(seconds <= 30.3 && (seconds > 24.0 || d["like"].as_f64().or(d["bright"].as_f64()) > Some(90.0)), "{d}");
            assert!(d["like"].as_f64().or(d["bright"].as_f64()) > Some(75.0), "{d}");
            // Something in the last part of the paper, too.
            let e = desktop.easel.unwrap();
            let last = &e.paper[e.paper.len() * 9 / 10..];
            assert!(last.iter().filter(|c| **c != [255; 3]).count() > last.len() / 8, "{way}: the lower part is empty");
        }
    }

    #[test]
    fn the_window_is_before_all_others_only_while_the_mouse_draws() {
        let (_, shown, _) = runs(&["take", "way:dots", "draw", "another", "take", "draw", "close"], None);
        let (mut front, mut waits, mut draws) = (true, 0, 0);
        for s in &shown {
            front = s["front"].as_bool().unwrap_or(front);
            // Whenever there is something to click it is the turn of his windows, and it draws only with nothing to click.
            if s["buttons"].as_array().is_some_and(|b| !b.is_empty()) { waits += 1 }
            if s["op"] == "easel" { draws += 1; assert!(front, "{s}") }
        }
        let flags: Vec<bool> = shown.iter().filter_map(|s| s["front"].as_bool()).collect();
        assert!(waits >= 6 && draws >= 4, "{waits} {draws}");
        assert_eq!(flags, [false, false, false, true, false, false, false, true, false]);
        // His hand stops it: it does not stay before the window he went to.
        let (_, shown, _) = runs(&["take", "way:dots", "draw", "close"], Some(420));
        assert_eq!(shown.iter().rev().find_map(|s| s["front"].as_bool()), Some(false));
    }

    #[test]
    fn his_own_picture_is_given_on_only_when_he_keeps_it() {
        let (r, ..) = runs(&["take", "way:dots", "draw", "close"], None);
        assert!(r["drawn"][0]["shot"].is_null() && !r.to_string().contains("/9j/"));
        let (r, shown, _) = runs(&["take", "way:dots", "draw", "keep", "close"], None);
        assert!(r["drawn"][0]["shot"].as_str().is_some_and(|s| s.starts_with("/9j/")), "{r}");
        assert!(shown.iter().any(|s| s["buttons"].as_array().is_some_and(|b| b.iter().any(|b| b["id"] == "kept"))));
    }

    #[test]
    fn his_hand_stops_it_what_is_drawn_stays_and_he_decides() {
        let (r, shown, d) = runs(&["take", "way:dots", "draw", "close"], Some(420));
        assert_eq!((&r["done"], &r["drawn"]), (&json!(true), &json!([])), "{r}");
        assert!(shown.iter().any(|s| s["title"] == "stopped" && s["line"] == "touched"), "{shown:?}");
        let e = d.easel.unwrap();
        assert!(e.paper.iter().all(|c| *c != [255; 3]), "it is not finished, and no paper is left");
    }
}
