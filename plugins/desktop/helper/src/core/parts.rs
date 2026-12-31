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
    /// It has a window of its own.
    pub sheet: Option<Sheet>,
    /// It has a paper of its own beside the others, in the same window with the same tools: where the whole picture goes.
    pub paper: Option<Rect>,
}
/// A paper in a window of its own, with the tools of that window. `at`: where the whole picture goes.
#[derive(Debug, Clone)]
pub struct Sheet { pub window: isize, pub at: Rect, pub tools: Tools }
impl Part {
    pub fn read(v: &Value, seconds: u64) -> Option<Part> {
        let at = [0, 1, 2, 3].map(|i| v["at"][i].as_f64().unwrap_or(-1.0));
        let fits = at.iter().all(|n| (0.0..=1.0).contains(n)) && at[2] > 0.0 && at[3] > 0.0 && at[0] + at[2] <= 1.0001 && at[1] + at[3] <= 1.0001;
        fits.then(|| Part { way: v["way"].as_str().unwrap_or("dots").into(), at, turn: v["turn"].as_u64().unwrap_or(0) as u32, seconds: v["seconds"].as_u64().unwrap_or(seconds).clamp(5, 3600), tools: None, sheet: None, paper: None })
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
    [[0.0, 0.0], [0.5, 0.0], [0.0, 0.5], [0.5, 0.5]].iter().zip(ways).enumerate().map(|(i, (at, way))| Part { way: way.into(), at: [at[0], at[1], 0.5, 0.5], turn: (i == 3) as u32, seconds: (seconds / 4).max(5), tools: None, sheet: None, paper: None }).collect()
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
/// The tools of another window of the same program: its pens stand where those of the first do, so far from its colours, and are as broad.
fn there(t: &Tools, first: &Tools, known: &Tools) -> Tools {
    let at = |t: &Tools| t.pens.iter().flat_map(|p| &p.1).map(|c| c.at).next();
    let mut pens = known.clone();
    if let (Some(a), Some(b)) = (at(t), at(first)) { pens.goes(a.x - b.x, a.y - b.y); }
    Tools { colours: t.colours.clone(), pens: pens.pens, fill: None, ink: t.ink }
}
/// `n` places of the same size that fill this area: no gap, no overlap.
pub fn tiles(area: Rect, n: usize) -> Vec<Rect> {
    let across = if n > 1 { 2 } else { 1 };
    let down = n.div_ceil(across as usize).max(1) as i32;
    (0..n as i32).map(|i| {
        let (c, r) = (i % across, i / across);
        let (x, y) = (area.width * c / across, area.height * r / down);
        Rect { x: area.x + x, y: area.y + y, width: area.width * (c + 1) / across - x, height: area.height * (r + 1) / down - y }
    }).collect()
}
/// These windows side by side on the screen with the most room; when they do not become so small, on two screens. `at_once`: so many are seen whole at the same time; `least`: how small they become.
pub fn tile(desktop: &mut dyn Desktop, ids: &[isize]) -> Result<Value, String> {
    let mut screens = desktop.monitors();
    screens.sort_by_key(|m| -(m.work.width as i64 * m.work.height as i64));
    let big = screens.first().ok_or("no screen is on")?.work;
    for id in ids { if desktop.placed(*id).ok_or("one of these windows is gone")?.maximized { desktop.set_maximized(*id, false)?; } }
    let mut put = |all: &[Rect], ids: &[isize]| -> Result<(bool, Vec<Rect>), String> {
        let mut are = Vec::new();
        for (id, to) in ids.iter().zip(all) { are.push(desktop.set_place(*id, *to, true)?); }
        Ok((are.iter().zip(all).all(|(a, b)| a.width <= b.width && a.height <= b.height), are))
    };
    let told = |fits: usize, are: &[Rect]| json!({ "at_once": fits, "least": [are.iter().map(|r| r.width).max(), are.iter().map(|r| r.height).max()], "windows": ids.iter().zip(are).map(|(id, r)| json!({ "window": id, "at": [r.x, r.y, r.width, r.height] })).collect::<Vec<_>>() });
    let (fits, are) = put(&tiles(big, ids.len()), ids)?;
    if fits { return Ok(told(ids.len(), &are)); }
    if let (Some(second), true) = (screens.get(1).map(|m| m.work), ids.len() > 2) {
        let half = ids.len().div_ceil(2);
        let (fits, are) = put(&[tiles(big, half), tiles(second, ids.len() - half)].concat(), ids)?;
        if fits { return Ok(told(ids.len(), &are)); }
    }
    // Two at a time: the later ones stand over the first until it is their turn.
    let two = tiles(big, 2);
    let (fits, are) = put(&(0..ids.len()).map(|i| two[i % 2]).collect::<Vec<_>>(), ids)?;
    Ok(told(if fits { 2 } else { 1 }, &are))
}
/// Whether `n` windows like this one have room beside each other, as `tile` would do it, and `sees`: it can still be drawn in there. It is where it was then.
pub fn fits(desktop: &mut dyn Desktop, id: isize, n: usize, sees: &dyn Fn(&mut dyn Desktop, Rect) -> bool) -> Result<Value, String> {
    let was = desktop.placed(id).ok_or("this window is gone")?;
    let big = desktop.monitors().into_iter().map(|m| m.work).max_by_key(|w| w.width as i64 * w.height as i64).ok_or("no screen is on")?;
    if was.maximized { desktop.set_maximized(id, false)?; }
    let to = tiles(big, n)[0];
    let is = desktop.set_place(id, to, true)?;
    let fits = is.width <= to.width && is.height <= to.height && sees(desktop, is);
    if was.maximized { desktop.set_maximized(id, true)?; } else { desktop.set_place(id, was.rect, true)?; }
    Ok(json!({ "at_once": if fits { n } else { 1 } }))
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
    // One window shows how all windows of this program take strokes, and how broad their pens are.
    let first = parts.iter().find_map(|p| p.sheet.as_ref());
    let sized = |s: &Sheet| pic.scaled(s.at.width as usize, s.at.height as usize);
    let raw = own(first.map_or(tools, |s| &s.tools));
    let among = first.map(|s| (s.window, desktop.placed(s.window).map_or(s.at, |p| p.rect)));
    let (tools, takes) = Painting { desktop: Lent::Own(desktop), act: room.act, sleep: room.sleep, now: room.now, seed: room.seed, at: first.map_or(room.at, |s| s.at), last: None, inside: false, among: among.into_iter().collect() }
        .prepares(raw.clone(), &first.map_or_else(|| pic.clone(), sized), goes_on)?;
    let ready = (room.now)() - from;
    let mut order: Vec<u32> = parts.iter().map(|p| p.turn).collect();
    order.sort_unstable();
    order.dedup();
    let (mut done, mut changes, mut kept, mut stages) = (vec![Value::Null; parts.len()], 0, 0, Vec::new());
    for turn in order {
        let (turns, began) = (Turns::default(), (room.now)());
        let homes: Vec<(isize, Rect)> = parts.iter().filter(|p| p.turn == turn).filter_map(|p| p.sheet.as_ref()).map(|s| (s.window, desktop.placed(s.window).map_or(s.at, |p| p.rect))).collect();
        let all = Mutex::new(&mut *desktop as &mut dyn Desktop);
        let results: Vec<(usize, Is<Value>)> = std::thread::scope(|s| {
            let runs: Vec<_> = parts.iter().enumerate().filter(|(_, p)| p.turn == turn).map(|(i, p)| {
                let own = p.sheet.as_ref().map_or_else(|| tools.clone(), |s| there(&s.tools, &raw, &tools));
                let (turns, all, tools) = (&turns, &all, p.tools.clone().map_or(own, |t| Tools { fill: None, ..t }));
                let mut among = homes.clone();
                if let Some(s) = &p.sheet { among.sort_by_key(|h| h.0 != s.window); }
                s.spawn(move || {
                    let (place, whole) = p.sheet.as_ref().map_or_else(|| (p.paper.unwrap_or(room.at), pic.clone()), |s| (s.at, pic.scaled(s.at.width as usize, s.at.height as usize)));
                    let r = p.rect(whole.w, whole.h);
                    let lane = Lane::new(turns, i, room.now);
                    let now = || lane.now();
                    let at = Rect { x: place.x + r.x, y: place.y + r.y, ..r };
                    let mut painting = Painting { desktop: Lent::Shared(all, &lane), act: room.act, sleep: room.sleep, now: &now, seed: room.seed + i as u64, at, last: None, inside: true, among };
                    let r = painting.draw(&mut Ready(tools, takes), &p.way, &cut(&whole, r), p.seconds, goes_on).map(|mut v| {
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
    fn windows_and_quarters_fill_their_place_without_a_gap() {
        for (area, n) in [(Rect { x: 0, y: 0, width: 2560, height: 1391 }, 4), (Rect { x: -1921, y: 7, width: 1921, height: 1033 }, 4), (Rect { x: 0, y: 0, width: 801, height: 600 }, 2), (Rect { x: 5, y: 5, width: 700, height: 500 }, 3)] {
            let all = tiles(area, n);
            assert!(all.iter().enumerate().all(|(i, a)| all[..i].iter().all(|b| a.intersect(*b).is_none())), "{all:?}");
            if n != 3 { assert_eq!(all.iter().map(|r| r.width * r.height).sum::<i32>(), area.width * area.height, "{all:?}"); }
        }
        let four: Vec<Rect> = quarters(["dots", "outlines", "sketch", "close"], 60).iter().map(|p| p.rect(977, 641)).collect();
        assert_eq!(four.iter().map(|r| r.width * r.height).sum::<i32>(), 977 * 641);
        assert!(Part::read(&json!({ "at": [0.5, 0.0, 0.6, 1.0] }), 30).is_none() && Part::read(&json!({ "way": "dots" }), 30).is_none(), "outside of the picture, or nowhere");
    }

    #[test]
    fn a_part_draws_nothing_on_its_neighbours_and_a_stop_ends_all_of_them() {
        let (mut d, tools) = scene(5);
        let parts = &quarters(["close", "sketch", "outlines", "close"], 20)[..2];
        let (r, paper) = runs(&mut d, &tools, &photo(), parts, &Interrupt::default(), &|_, _| {});
        let Ok(r) = r else { panic!("it did not draw") };
        // However quick this computer is: both drew, and the mouse went to and fro between them.
        assert!(r["parts"].as_array().unwrap().iter().all(|p| p["strokes"].as_f64() > Some(0.0)) && r["changes"].as_u64() > Some(2), "both in turns: {r}");
        // Below them nothing; one pixel is the soft edge of a pen.
        let ink = |rows: std::ops::Range<usize>| paper.px[rows.start * paper.w..rows.end * paper.w].iter().filter(|c| c.iter().any(|v| *v < 240)).count();
        assert_eq!(ink(paper.h / 2 + 2..paper.h), 0);
        for (side, columns) in [(0, 0..paper.w / 2), (1, paper.w / 2..paper.w)] {
            let ink = (0..paper.h / 2).flat_map(|y| columns.clone().map(move |x| y * paper.w + x)).filter(|k| paper.px[*k].iter().any(|v| *v < 240)).count();
            assert!(ink > 200, "part {side}: {ink} px");
        }

        let (mut d, tools) = scene(5);
        let interrupt = std::sync::Arc::new(Interrupt::default());
        let stop = interrupt.clone();
        std::thread::spawn(move || { sleep(6000); stop.raise(super::super::guard::Stop::Takeover); });
        let from = now_ms();
        let (r, _) = runs(&mut d, &tools, &photo(), &quarters(["close", "dots", "sketch", "close"], 60), &interrupt, &|_, _| {});
        assert!(matches!(r, Err(End::Stopped)) && now_ms() - from < 7500, "{} ms", now_ms() - from);
        assert!(d.held().is_empty(), "no button stays down");
    }

    /// Red until strokes() slows down with the program (690aad50); then without `ignore`.
    #[test]
    #[ignore]
    fn a_program_that_falls_behind_leaves_no_line_that_nobody_drew() {
        let part = [Part { way: "sketch".into(), at: [0.0, 0.0, 1.0, 1.0], turn: 0, seconds: 14, tools: None, sheet: None, paper: None }];
        // Quick while its pace is tried, slow from then on.
        let [clean, late] = [None, Some((600, 2500))].map(|late| {
            let (mut d, tools) = scene(5);
            d.hears_late = late;
            let (r, paper) = runs(&mut d, &tools, &photo(), &part, &Interrupt::default(), &|_, _| {});
            assert!(r.is_ok());
            // Ink on the white wall behind the cup and the apple.
            let want = photo().scaled(paper.w, paper.h);
            paper.px.iter().zip(&want.px).filter(|(is, w)| w.iter().all(|v| *v > 235) && is.iter().any(|v| *v < 200)).count()
        });
        assert!(late <= clean + 1200, "{late} px against {clean}");
    }

    #[test]
    #[ignore]
    fn one_way_alone() {
        for (way, at) in [("dots", [0.0, 0.0, 1.0, 1.0]), ("dots", [0.0, 0.0, 0.5, 0.5])] {
            let (mut d, tools) = scene(5);
            let (r, paper) = runs(&mut d, &tools, &photo(), &[Part { way: way.into(), at, turn: 0, seconds: 20, tools: None, sheet: None, paper: None }], &Interrupt::default(), &|_, _| {});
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
