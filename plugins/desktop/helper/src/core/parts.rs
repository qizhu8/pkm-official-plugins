//! One picture in parts, each drawn in a way of its own, several of them at the same time with the one mouse (turns.rs). On one paper all of them share its tools; a part
//! is a rectangle of the picture, so that they fit at their borders. Nothing here knows which program it is.

use super::art::Pic;
use super::engine::Pace;
use super::hands::{End, Is};
use super::paint::{Lent, Painting, Studio, Takes, Tools};
use super::turns::{Lane, Turns};
use super::{easel::{Ink, Rgb}, Desktop, Rect};
use serde_json::{json, Value};
use std::sync::atomic::Ordering::SeqCst;
use std::sync::Mutex;

/// `at`: which part of the picture, of 1 (left, top, width, height). Those with the same `turn` are drawn at the same time, the next ones after them.
#[derive(Debug, Clone)]
pub struct Part {
    pub way: String,
    pub at: [f64; 4],
    pub turn: u32,
    pub seconds: u64,
    /// What of the program's tools it draws with; none: all of them.
    pub tools: Option<Tools>,
}
impl Part {
    pub fn read(v: &Value, seconds: u64) -> Option<Part> {
        let at = [0, 1, 2, 3].map(|i| v["at"][i].as_f64().unwrap_or(-1.0));
        let fits = at.iter().all(|n| (0.0..=1.0).contains(n)) && at[2] > 0.0 && at[3] > 0.0 && at[0] + at[2] <= 1.0001 && at[1] + at[3] <= 1.0001;
        fits.then(|| Part { way: v["way"].as_str().unwrap_or("dots").into(), at, turn: v["turn"].as_u64().unwrap_or(0) as u32, seconds: v["seconds"].as_u64().unwrap_or(seconds).clamp(5, 3600), tools: None })
    }
    /// Its pixels of a picture of this size: no gap and no overlap to those beside it.
    pub fn rect(&self, w: usize, h: usize) -> Rect {
        let to = |v: f64, of: usize| ((v * of as f64).round() as i32).clamp(0, of as i32);
        let (l, t, r, b) = (to(self.at[0], w), to(self.at[1], h), to(self.at[0] + self.at[2], w), to(self.at[1] + self.at[3], h));
        Rect { x: l, y: t, width: (r - l).max(1), height: (b - t).max(1) }
    }
}
/// A picture in four quarters: the first three at the same time, the last one alone.
pub fn quarters(ways: [&str; 4], seconds: u64) -> Vec<Part> {
    [[0.0, 0.0], [0.5, 0.0], [0.0, 0.5], [0.5, 0.5]].iter().zip(ways).enumerate().map(|(i, (at, way))| Part { way: way.into(), at: [at[0], at[1], 0.5, 0.5], turn: (i == 3) as u32, seconds: (seconds / 4).max(5), tools: None }).collect()
}

/// The computer as several threads use it.
pub struct Room<'a> {
    pub act: &'a (dyn Fn(&mut dyn Desktop, &[Value], Pace) -> Is<()> + Sync),
    pub sleep: &'a (dyn Fn(u64) + Sync),
    pub now: &'a (dyn Fn() -> u64 + Sync),
    pub seed: u64,
    /// Where the whole picture is on the screen.
    pub at: Rect,
}
struct Ready(Tools, Takes);
impl Studio for Ready {
    fn has(&self) -> Option<Tools> { Some(self.0.clone()) }
    fn takes(&self) -> Option<Takes> { Some(self.1) }
    fn tools(&mut self, _: &mut dyn Desktop, _: &[Rgb], _: &[i32], _: Ink) -> Result<Tools, String> { Ok(self.0.clone()) }
}
fn cut(p: &Pic, r: Rect) -> Pic {
    let mut px = Vec::with_capacity((r.width * r.height) as usize);
    for y in r.y..r.y + r.height { let from = y as usize * p.w + r.x as usize; px.extend_from_slice(&p.px[from..from + r.width as usize]); }
    Pic::new(r.width as usize, r.height as usize, px)
}

/// Draws all parts; `told`: one of them is done. Each result has its `part`; one that failed says why, and the others go on. `goes_on`: what is on the paper stays.
pub fn draws(desktop: &mut dyn Desktop, room: &Room, tools: &Tools, pic: &Pic, parts: &[Part], goes_on: bool, told: &(dyn Fn(usize, &Value) + Sync)) -> Is<Value> {
    let from = (room.now)();
    // The bucket would run over the border into what others draw.
    let own = |t: &Tools| Tools { fill: None, ..t.clone() };
    let (tools, takes) = Painting { desktop: Lent::Own(desktop), act: room.act, sleep: room.sleep, now: room.now, seed: room.seed, at: room.at, last: None, inside: false }.prepares(own(tools), pic, goes_on)?;
    let ready = (room.now)() - from;
    let mut order: Vec<u32> = parts.iter().map(|p| p.turn).collect();
    order.sort_unstable();
    order.dedup();
    let (mut done, mut changes, mut kept, mut stages) = (vec![Value::Null; parts.len()], 0, 0, Vec::new());
    for turn in order {
        let (turns, began) = (Turns::default(), (room.now)());
        let all = Mutex::new(&mut *desktop as &mut dyn Desktop);
        let results: Vec<(usize, Is<Value>)> = std::thread::scope(|s| {
            let runs: Vec<_> = parts.iter().enumerate().filter(|(_, p)| p.turn == turn).map(|(i, p)| {
                let (turns, all, tools) = (&turns, &all, p.tools.as_ref().map_or_else(|| tools.clone(), own));
                s.spawn(move || {
                    let r = p.rect(pic.w, pic.h);
                    let lane = Lane::new(turns, i, room.now);
                    let now = || lane.now();
                    let at = Rect { x: room.at.x + r.x, y: room.at.y + r.y, ..r };
                    let mut painting = Painting { desktop: Lent::Shared(all, &lane), act: room.act, sleep: room.sleep, now: &now, seed: room.seed + i as u64, at, last: None, inside: true };
                    let r = painting.draw(&mut Ready(tools, takes), &p.way, &cut(pic, r), p.seconds, goes_on).map(|mut v| {
                        (v["part"], v["waited"]) = (json!(i), json!((lane.waited.load(SeqCst) as f64 / 100.0).round() / 10.0));
                        told(i, &v);
                        v
                    });
                    (i, r)
                })
            }).collect();
            runs.into_iter().map(|r| r.join().unwrap_or_else(|_| (usize::MAX, Err(End::Broken("a drawing broke off".into()))))).collect()
        });
        changes += turns.changes.load(SeqCst);
        kept += turns.kept.load(SeqCst);
        stages.push(json!({ "parts": results.len(), "seconds": ((room.now)() - began) as f64 / 1000.0 }));
        for (i, r) in results {
            match r {
                Ok(v) => done[i] = v,
                Err(End::Stopped) => return Err(End::Stopped),
                Err(End::Broken(why)) if i < done.len() => { done[i] = json!({ "part": i, "way": parts[i].way, "why": why }); told(i, &done[i]); }
                Err(e) => return Err(e),
            }
        }
    }
    let n = |k: &str| done.iter().filter_map(|d| d[k].as_f64()).sum::<f64>();
    Ok(json!({ "parts": done, "strokes": n("strokes"), "seconds": (((room.now)() - from) as f64 / 100.0).round() / 10.0, "ready": ready as f64 / 1000.0, "alone": (n("seconds") * 10.0).round() / 10.0, "changes": changes, "kept": kept, "stages": stages }))
}

#[cfg(test)]
mod tests {
    use super::super::{easel::Tool, guard::Interrupt, now_ms, paint::Click, sim::SimDesktop};
    use super::*;

    /// So long one movement takes on his computer (µs).
    const EACH: u64 = 810;
    fn exactly(us: u64) { let end = std::time::Instant::now() + std::time::Duration::from_micros(us); if us > 1500 { std::thread::sleep(std::time::Duration::from_micros(us - 1000)); } while std::time::Instant::now() < end { std::hint::spin_loop() } }
    fn sleep(ms: u64) { std::thread::sleep(std::time::Duration::from_millis(ms)) }
    pub(super) fn scene(seed: u64) -> (SimDesktop, Tools) {
        let mut d = SimDesktop::scene();
        d.show_atelier(seed);
        d.reads.begin(Vec::new(), &["daub.exe".into()]);
        let e = d.easel.as_ref().unwrap();
        let at = |t: Tool| e.tools.iter().find(|x| x.1 == t).map(|x| vec![Click { at: x.0.center(), wait: 0 }]).unwrap();
        let tools = Tools { colours: e.palette.iter().enumerate().map(|(i, c)| (*c, at(Tool::Colour(i)))).collect(), pens: (0..e.pens.len()).map(|i| (0, at(Tool::Pen(i)))).collect(), fill: Some(at(Tool::Bucket)), ink: Ink::Flat };
        (d, tools)
    }
    /// `each`: µs for one movement. What came of it, and the paper.
    pub(super) fn runs(d: &mut SimDesktop, tools: &Tools, pic: &Pic, parts: &[Part], interrupt: &Interrupt, told: &(dyn Fn(usize, &Value) + Sync)) -> (Is<Value>, Pic) {
        let board = d.easel.as_ref().unwrap().board;
        let pic = pic.scaled(board.width as usize, board.height as usize);
        let may = super::super::hands::May::only("daub.exe");
        let act = |d: &mut dyn Desktop, a: &[Value], pace: Pace| {
            let points: usize = a.iter().map(|a| a["strokes"].as_array().or(a["path"].as_array()).map_or(1, |s| s.iter().map(|s| s.as_array().map_or(1, |p| p.len() + 2)).sum())).sum();
            let r = super::super::hands::sends(d, a, pace, &may, interrupt, &sleep, &exactly);
            exactly(points as u64 * EACH);
            r
        };
        let r = draws(d, &Room { act: &act, sleep: &sleep, now: &now_ms, seed: 3, at: board }, tools, &pic, parts, false, told);
        let e = d.easel.as_ref().unwrap();
        (r, Pic::new(board.width as usize, board.height as usize, e.paper.clone()))
    }
    fn photo() -> Pic { super::super::photo::photo(4).unwrap() }

    #[test]
    #[ignore]
    fn one_way_alone() {
        for (way, at) in [("dots", [0.0, 0.0, 1.0, 1.0]), ("dots", [0.0, 0.0, 0.5, 0.5])] {
            let (mut d, tools) = scene(5);
            let (r, paper) = runs(&mut d, &tools, &photo(), &[Part { way: way.into(), at, turn: 0, seconds: 20, tools: None }], &Interrupt::default(), &|_, _| {});
            let Ok(r) = r else { panic!() };
            println!("{way} {at:?} {}", r["parts"][0]);
            if let Ok(to) = std::env::var("PARTS_OUT") { std::fs::write(format!("{to}/alone-{way}-{}.ppm", at[2]), [format!("P6 {} {} 255\n", paper.w, paper.h).into_bytes(), paper.px.concat()].concat()).unwrap(); }
        }
    }
    /// `cargo test --release at_once -- --ignored --nocapture`: the numbers.
    #[test]
    #[ignore]
    fn at_once_against_one_after_the_other() {
        let ways = ["dots", "outlines", "sketch", "close"];
        for (name, seconds) in [("30 s", 30u64), ("60 s", 60)] {
            for once in [false, true] {
                let (mut d, tools) = scene(5);
                let mut parts = quarters(ways, seconds);
                if !once { for (i, p) in parts.iter_mut().enumerate() { p.turn = i as u32 } }
                let (r, paper) = runs(&mut d, &tools, &photo(), &parts, &Interrupt::default(), &|_, _| {});
                let r = match r { Ok(r) => r, Err(End::Stopped) => panic!("stopped"), Err(End::Broken(e)) => panic!("{e}") };
                println!("{name} {}: {} s, ready {} s, {} strokes, changes {}, kept {}, stages {}", if once { "at once" } else { "one by one" }, r["seconds"], r["ready"], r["strokes"], r["changes"], r["kept"], r["stages"]);
                for p in r["parts"].as_array().unwrap() { println!("   {} like {} bright {} lines {} bare {} strokes {} seconds {} waited {} {}", p["way"], p["like"], p["bright"], p["lines"], p["bare"], p["strokes"], p["seconds"], p["waited"], p["why"]); }
                if let Ok(to) = std::env::var("PARTS_OUT") { std::fs::write(format!("{to}/{}-{}.ppm", name.replace(' ', ""), once), [format!("P6 {} {} 255\n", paper.w, paper.h).into_bytes(), paper.px.concat()].concat()).unwrap(); }
            }
        }
    }
}
