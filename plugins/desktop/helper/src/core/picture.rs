//! He takes a picture of anything on his screen, and PKM draws it beside the original, with the pointer (art.rs says which strokes, easel.rs is the board). The
//! picture is only in memory and gone with the window; no model sees it. How like it the drawing became is measured on the screen, not in the plan.

use super::art::{self, Pic};
use super::easel::Ink;
use super::engine::Pace;
use super::guard::Stop;
use super::hands::{End, Is, Target, Test};
use super::paint::{Click, Painting, Studio, Tools};
use super::{Desktop, Point, Rect};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};

const WAYS: [&str; 3] = ["dots", "outlines", "sketch"];
/// One picture in four parts, four pictures: a way for each, at the same time (four.rs).
const SEVERAL: [&str; 2] = ["parts", "papers"];
/// Several papers need one bar for all of them; until the window has it (win/board.rs), only the first is offered.
const OFFERED: usize = 1;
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
    let all = if n > 1 { [(2, 2), (3, 2), (n as i32 + 1, 1)].into_iter().filter(|(a, d)| a * d > n as i32).map(|(a, d)| fits(a, d)).collect() } else { vec![fits(2, 1), fits(1, 2)] };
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
/// What he chose, kept for the next picture.
struct Choice {
    way: String,
    seconds: u64,
}
/// The bar of the test window with these colours and pens. `of`: for which board, or for how many papers at once (`papers`).
pub(super) fn bar(target: &mut dyn Target, desktop: &mut dyn Desktop, palette: &[[u8; 3]], pens: &[i32], ink: Ink, of: &Value) -> Result<Tools, String> {
    let mut ask = of.clone();
    (ask["op"], ask["palette"], ask["pens"], ask["ink"]) = (json!("easel"), json!(palette), json!(pens), json!(ink as u8));
    let r = target.ask(desktop, &ask)?;
    let at: Vec<Vec<Click>> = r["tools"].as_array().into_iter().flatten().map(|p| vec![Click { at: Point { x: p[0].as_i64().unwrap_or(0) as i32, y: p[1].as_i64().unwrap_or(0) as i32 }, wait: 0 }]).collect();
    if at.len() != palette.len() + pens.len() + 1 {
        return Err("window: it has no palette".into());
    }
    let (colours, rest) = at.split_at(palette.len());
    Ok(Tools { colours: palette.iter().copied().zip(colours.iter().cloned()).collect(), pens: pens.iter().copied().zip(rest.iter().cloned()).collect(), fill: rest.last().cloned(), ink })
}
/// The board of the test window: it makes any palette and any pens.
struct Easel<'a> {
    target: &'a mut dyn Target,
    board: usize,
    name: String,
}
impl Studio for Easel<'_> {
    fn has(&self) -> Option<Tools> {
        None
    }
    // It counts what comes in, and was made for this.
    fn tools(&mut self, desktop: &mut dyn Desktop, palette: &[[u8; 3]], pens: &[i32], ink: Ink) -> Result<Tools, String> {
        bar(self.target, desktop, palette, pens, ink, &json!({ "board": self.board, "name": self.name }))
    }
}
/// How long the photo of the self-test may take to draw (s). Where movements go through fast it is done much sooner.
const PHOTO: u64 = 25;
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
        // He has seen it as a part: the whole picture that way, without another question.
        let mut whole = false;
        loop {
            let shown = self.asks(json!({ "op": "cells", "n": 1 }))?;
            let pic = unpacked(&shown).ok_or_else(|| End::Broken("window: the picture did not arrive".into()))?;
            let flat = art::stretched(&pic.greys()).1 < FLAT;
            let line = if got["black"] == true { "black" } else if flat { "flat" } else { "howLine" };
            self.heads(self.say("how", &[]), self.say(line, &[]), 0.0)?;
            // The choices stand where the drawing will be.
            let to = cell(&shown["cells"][1]);
            while !std::mem::take(&mut whole) {
                let wide = (to.width - px(20.0)).min(px(520.0)).max(px(260.0));
                let x = (to.x + (to.width - wide) / 2).clamp(0, (area.0 - wide).max(0));
                // Nine rows, as high as there is room for.
                let row = ((area.1 - px(8.0)).min(px(9.0 * 54.0)) / 9).max(px(30.0));
                let top = (to.y + (to.height - row * 9) / 2).clamp(0, (area.1 - row * 9).max(0));
                let mut buttons: Vec<Value> = WAYS.iter().enumerate().map(|(i, w)| json!({ "id": format!("way:{w}"), "text": self.way(w), "at": [x, top + i as i32 * row, wide, row - px(6.0)], "size": 22, "radio": true, "on": choice.way == *w })).collect();
                // Several ways at the same time: on one paper, or each on a paper of its own.
                let half = (wide - px(6.0) * (OFFERED as i32 - 1)) / OFFERED as i32;
                buttons.extend(SEVERAL[..OFFERED].iter().enumerate().map(|(i, w)| json!({ "id": format!("way:{w}"), "text": self.way(w), "at": [x + i as i32 * (half + px(6.0)), top + 3 * row, half, row - px(6.0)], "size": if OFFERED > 1 { 18 } else { 22 }, "radio": true, "on": choice.way == *w })));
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
            // All of them, or the one he chose; what he wants whole of the parts is drawn at once.
            let several = SEVERAL.contains(&choice.way.as_str());
            let way = choice.way.clone();
            let papers = if way == "papers" { super::four::WAYS.len() } else { 1 };
            let shown = self.asks(json!({ "op": "cells", "n": papers }))?;
            let pic = unpacked(&shown).ok_or_else(|| End::Broken("window: the picture did not arrive".into()))?;
            let mut stopped = false;
            self.heads(self.say("draws", &[("way", self.way(&way))]), self.say("still", &[]), choice.seconds as f64)?;
            self.target.front(self.desktop, true).map_err(End::Broken)?;
            let boards: Vec<Rect> = shown["boards"].as_array().into_iter().flatten().map(cell).collect();
            let r = match self.my_turn() {
                Ok(()) if several => self.draws_four(&boards, &pic, choice.seconds).map(|mut r| { r["way"] = json!(way); r }),
                Ok(()) => self.draws_way(&way, 0, boards[0], &pic, choice.seconds),
                Err(e) => Err(e),
            };
            match r {
                Ok(r) => drawn.push(r),
                // His hand came: what is there stays, and he decides.
                Err(End::Stopped) if self.interrupt.get() != Stop::Stop => stopped = true,
                Err(e) => return Err(e),
            }
            // How it went, over each paper; parts of one paper say it on their buttons.
            let parts: Vec<Value> = drawn.last().filter(|_| several && !stopped).and_then(|r| r["parts"].as_array().cloned()).unwrap_or_default();
            if papers > 1 {
                for (i, p) in parts.iter().enumerate() { let name = self.told(p); self.asks(json!({ "op": "named", "board": i, "name": name }))?; }
            }
            let last = drawn.last().filter(|_| !stopped && !several);
            let line = last.map_or_else(|| self.say(if stopped { "touched" } else { "whole" }, &[]), |r| self.result(r));
            self.heads(self.say(if stopped { "stopped" } else { "ready" }, &[]), line, 0.0)?;
            // As it stands there now, whatever he looks at afterwards; it is only given on when he says so.
            let shot = if drawn.is_empty() || stopped { Value::Null } else { self.shot(both(&shown), super::hands::SHOT * 2) };
            // What he can look at in another way, then what comes next.
            let mut ids: Vec<&str> = Vec::new();
            if papers == 1 { ids.extend(["over", "differences"]); }
            ids.extend((way == "sketch").then_some("grey"));
            ids.extend((!shot.is_null()).then_some("keep"));
            ids.extend(["another", "other", "close"]);
            let of: Vec<(String, String)> = parts.iter().filter(|p| p["why"].is_null()).map(|p| (format!("whole:{}", p["way"].as_str().unwrap_or("")), self.told(p))).collect();
            let count = (ids.len() + of.len()) as i32;
            let (gap, high) = (px(6.0), px(46.0));
            let wide = ((area.0 - px(24.0) - gap * (count - 1)) / count).min(px(300.0));
            let left = (area.0 - (wide + gap) * count + gap) / 2;
            loop {
                let all = of.iter().cloned().chain(ids.iter().map(|id| (id.to_string(), self.say(id, &[]))));
                let buttons: Vec<Value> = all.enumerate().map(|(i, (id, text))| json!({ "id": id, "text": text, "at": [left + i as i32 * (wide + gap), area.1 - high - px(6.0), wide, high], "size": if count > 6 { 16 } else { 20 }, "toggle": matches!(id.as_str(), "over" | "differences" | "grey") })).collect();
                self.asks(json!({ "op": "buttons", "buttons": buttons, "end": true }))?;
                match self.choice()?.as_str() {
                    c if c.starts_with("whole:") => {
                        (choice.way, whole) = (c[6..].into(), true);
                        break;
                    }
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

    /// One of several, in a few words: "Dots · 62 %", or why it was not drawn.
    fn told(&self, r: &Value) -> String {
        let way = r["way"].as_str().unwrap_or("");
        let name = self.words["picture"]["short"][way].as_str().unwrap_or(way);
        if r["why"].is_string() { return format!("{name} · {}", self.say("missed", &[])); }
        format!("{name} · {:.0} % · {:.0} s", r["like"].as_f64().or(r["bright"].as_f64()).unwrap_or(0.0), r["seconds"].as_f64().unwrap_or(0.0))
    }
    fn result(&self, r: &Value) -> String {
        self.words_of(if r["way"] == "sketch" { "sketchResult" } else { "result" }, r)
    }
    fn words_of(&self, k: &str, r: &Value) -> String {
        let n = |k: &str| r[k].as_f64().unwrap_or(0.0).round().to_string();
        self.say(k, &[("like", n("like")), ("bright", n("bright")), ("lines", n("lines")), ("strokes", n("strokes")), ("seconds", n("seconds"))])
    }

    fn draws_way(&mut self, way: &str, i: usize, at: Rect, pic: &Pic, seconds: u64) -> Is<Value> {
        let name = self.say("drawnAs", &[("way", self.way(way))]);
        let (may, interrupt, sleep, pause) = (super::hands::May::only(&self.app), self.interrupt, self.sleep, self.pause);
        let act = |d: &mut dyn Desktop, a: &[Value], pace: Pace| super::hands::sends(d, a, pace, &may, interrupt, sleep, pause);
        let mut easel = Easel { target: self.target, board: i, name };
        let r = Painting { desktop: super::paint::Lent::Own(self.desktop), act: &act, sleep, now: self.now, seed: self.seed, at, last: None, inside: false, among: Vec::new() }.draw(&mut easel, way, pic, seconds, false)?;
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
    fn runs_at(clicks: &[&str], stop_at: Option<usize>, each: &(dyn Fn(u64) -> u64 + Sync)) -> (Value, Vec<Value>, super::super::sim::SimDesktop) {
        use super::super::{guard::Interrupt, hands::SimTarget, sim::{SimDesktop, TEST_APP}};
        let (mut desktop, interrupt) = (SimDesktop::scene(), Interrupt::default());
        let clock = desktop.clock.clone();
        let count = std::sync::atomic::AtomicUsize::new(0);
        let add = |us: u64| {
            let slow = each(clock.load(std::sync::atomic::Ordering::SeqCst) / 1000);
            clock.fetch_add(us.max(slow), std::sync::atomic::Ordering::SeqCst);
            if us == 0 {
                if stop_at == Some(count.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1) {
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
        let from = std::sync::atomic::AtomicU64::new(u64::MAX);
        let add = |us: u64| {
            let t = clock.fetch_add(us, SeqCst) + us;
            if us == 0 || us < 20_000 {
                let began = from.compare_exchange(u64::MAX, t, SeqCst, SeqCst).map_or_else(|b| b, |_| t);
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
        let (r, shown, _) = runs(&["take", "way:dots", "draw", "other", "way:outlines", "draw", "other", "way:sketch", "draw", "other", "way:dots", "time:60", "draw", "another", "mine", "close"], None);
        let d = r["drawn"].as_array().unwrap();
        assert_eq!((&r["done"], d.iter().map(|d| d["way"].as_str().unwrap()).collect::<Vec<_>>()), (&json!(true), vec!["dots", "outlines", "sketch", "dots"]), "{r}");
        assert!(d.iter().filter(|d| d["way"] != "sketch").all(|d| d["like"].as_f64() > Some(88.0)), "{d:?}");
        assert!(d[2]["bright"].as_f64() > Some(75.0) && d[2]["lines"].as_f64() > Some(75.0), "{}", d[2]);
        assert_eq!(d[3]["wanted"], 60);
        assert!(shown.iter().any(|s| s["buttons"].as_array().is_some_and(|b| b.iter().any(|b| b["id"] == "over"))), "original and drawing can be laid over each other");
    }

    #[test]
    fn several_ways_at_once_on_one_paper_or_on_four_and_then_the_whole_picture_in_the_one_he_likes() {
        for way in ["parts", "papers"] {
            let (r, shown, desktop) = runs(&["take", &format!("way:{way}"), "draw", "whole:outlines", "close"], None);
            let d = r["drawn"].as_array().unwrap();
            assert_eq!((&r["done"], d.iter().map(|d| d["way"].as_str().unwrap()).collect::<Vec<_>>()), (&json!(true), vec![way, "outlines"]), "{r}");
            let parts = d[0]["parts"].as_array().unwrap();
            assert_eq!(parts.iter().map(|p| p["way"].as_str().unwrap()).collect::<Vec<_>>(), super::super::four::WAYS);
            assert!(parts.iter().all(|p| p["why"].is_null() && p["strokes"].as_f64() > Some(20.0) && p["like"].as_f64().or(p["bright"].as_f64()) > Some(60.0)), "{way}: {parts:?}");
            // One bar for all of them, and one button for each when they are done.
            let bars: Vec<&Value> = shown.iter().filter(|s| s["op"] == "easel").collect();
            assert_eq!((bars.len(), &bars[0]["papers"]), (2, &json!(if way == "papers" { 4 } else { 1 })), "{way}");
            let ids: Vec<Vec<&str>> = shown.iter().filter_map(|s| s["buttons"].as_array()).map(|b| b.iter().filter_map(|b| b["id"].as_str()).collect()).collect();
            assert_eq!(ids.iter().filter(|b| b.contains(&"whole:close")).count(), 1);
            let offered = |id: &str| ids.iter().any(|b| b.contains(&id));
            assert!(offered("way:parts") && !offered("way:papers"), "his window has no bar for several papers yet");
            assert_eq!(shown.iter().filter(|s| s["op"] == "named" && s["name"].as_str().is_some_and(|n| n.contains(" % · "))).count(), if way == "papers" { 4 } else { 0 });
            assert!(desktop.held().is_empty());
        }
        // His hand comes: all of them end, what is there stays.
        let (r, shown, _) = runs(&["take", "way:papers", "draw", "close"], Some(60));
        assert!(r["done"] == true && r["drawn"].as_array().unwrap().is_empty() && !shown.iter().any(|s| s["buttons"].as_array().is_some_and(|b| b.iter().any(|b| b["id"] == "whole:dots"))), "{r}");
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
        assert!(waits >= 6 && draws >= 2, "{waits} {draws}");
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
