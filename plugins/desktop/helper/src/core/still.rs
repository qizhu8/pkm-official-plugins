//! After every input: has something changed, and does it stand still again? Answered by looking at pictures, never by a fixed time. What moves by itself (a caret,
//! a clock, a film) is learned and left out; how long this program takes to begin, and how long its whole answer lasts from the first change to the last, is learned
//! for each kind of input. When something changes after a step was called still, the next look says so, and from then on PKM waits longer there.

use super::engine::Outcome;
use super::frame::Bgra;
use super::{Point, Rect};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

/// So much different (all three colours together) is no noise.
pub const SEEN: i32 = 24;
/// Pictures are compared in squares of so many pixels.
const TILE: i32 = 8;
/// One look after the other, about as often as a screen is drawn.
const BEAT: u64 = 12;
/// No change for so long is still, once this program is known; before that every pause of up to `CALM` is waited out.
const REST: u64 = 50;
const CALM: u64 = 260;
/// So many steps of a kind tell how this program does it.
const KNOWN: usize = 3;
/// Nothing at all has changed: so long is waited, by what is known of it.
const NOTHING: (u64, u64) = (250, 1500);
/// Something that changes without a pause for so long moves by itself, if it is small.
const RESTLESS: u64 = 700;
/// A program that is visibly at work is waited for so long.
const LATER: u64 = 60_000;

#[derive(Debug, Clone, PartialEq)]
pub struct Win { pub id: isize, pub rect: Rect, pub title: String }
/// The window, the hand and the clock.
pub trait Bench {
    fn shoot(&mut self, r: Rect) -> Result<Bgra, String>;
    fn act(&mut self, actions: &[Value]) -> Outcome;
    /// What the field at this place says.
    fn text(&mut self, p: Point) -> Option<String>;
    fn now(&self) -> u64;
    fn sleep(&mut self, ms: u64);
    /// The window in front with all that belongs to it.
    fn window(&self) -> Option<Rect>;
    /// These windows, menus and dialogs among them; no tips.
    fn windows(&self) -> Vec<Win> { Vec::new() }
    /// The program shows that it works, or does not answer.
    fn busy(&self) -> bool { false }
    /// Rises with every change of the clipboard.
    fn clips(&self) -> u64 { 0 }
}

struct Last { area: Rect, shot: Bgra, kind: String, first: u64, end: u64 }
#[derive(Default, Clone, Debug)]
struct Kind { first: Vec<u64>, /** From the first change to the last, the longest one. */ span: u64, steps: usize, /** How often nothing was to be seen. */ none: usize }
/// What is known of the window in front; it lives as long as the helper does.
#[derive(Default)]
pub struct Known {
    window: isize,
    restless: HashSet<(i32, i32)>,
    kinds: HashMap<String, Kind>,
    /// The end of the last look: what changes after it came too late for it.
    last: Option<Last>,
    pub waited: u64,
    from: u64,
}
impl Known {
    /// Whether an answer that began at `first` and changed last at `at` is over: it stands still, and has lasted as long as others of its kind did.
    pub fn over(&self, kind: &str, first: u64, at: u64, now: u64) -> bool {
        match self.kinds.get(kind).filter(|k| k.steps >= KNOWN) {
            None => now >= at + CALM,
            Some(k) => now >= at + REST && (k.span < REST || now >= first + k.span * 23 / 20 + REST / 2),
        }
    }
    fn nothing(&self, kind: &str, most: Option<u64>) -> u64 {
        let own = self.kinds.get(kind).map_or(&[][..], |k| &k.first);
        let none = self.kinds.get(kind).map_or(0, |k| k.none);
        most.unwrap_or(if own.len() < KNOWN { if none > 1 { NOTHING.1 * 2 / 5 } else { NOTHING.1 } } else { (own.iter().max().unwrap_or(&0) * 3).clamp(NOTHING.0, NOTHING.1) })
    }
    /// `whole`: it was watched until it stood still.
    pub fn learn(&mut self, kind: &str, first: Option<u64>, span: u64, whole: bool) {
        let k = self.kinds.entry(kind.into()).or_default();
        k.first.extend(first);
        if k.first.len() > 40 { k.first.remove(0); }
        k.steps += usize::from(whole);
        k.span = k.span.max(span.min(900));
    }
    /// Seconds waited, and since the first look.
    pub fn told(&self, now: u64) -> Value { json!({ "waited": self.waited, "of": now.saturating_sub(self.from) }) }
}
/// How it was before the input.
pub struct Before { pub area: Rect, pub shot: Bgra, windows: Vec<Win>, clips: u64, since: Value, /** What was learned from `since`, to be taken back when it was a film. */ span: Option<(String, u64)> }
/// What a look found. `shot`: the place at the end.
pub struct Seen { pub shot: Bgra, pub first: Option<u64>, pub still: u64, pub tiles: Vec<Rect>, pub value: Value }

fn far(a: &[u8], b: &[u8]) -> i32 { (0..3).map(|c| (a[c] as i32 - b[c] as i32).abs()).sum() }
/// The squares in which the two differ, on the screen.
fn tiles(a: &Bgra, b: &Bgra, at: Rect) -> HashSet<(i32, i32)> {
    let mut out = HashSet::new();
    if (a.width, a.height) != (b.width, b.height) { return HashSet::from([(at.x.div_euclid(TILE), at.y.div_euclid(TILE))]); }
    let row = a.width * 4;
    for y in 0..a.height {
        let (ra, rb) = (&a.data[y * row..(y + 1) * row], &b.data[y * row..(y + 1) * row]);
        if ra == rb { continue; }
        for x in 0..a.width {
            if far(&ra[x * 4..], &rb[x * 4..]) > SEEN { out.insert(((at.x + x as i32).div_euclid(TILE), (at.y + y as i32).div_euclid(TILE))); }
        }
    }
    out
}
/// Squares that touch each other are one place.
fn places(all: &HashSet<(i32, i32)>) -> Vec<Rect> {
    let (mut left, mut out) = (all.clone(), Vec::new());
    while let Some(first) = left.iter().next().copied() {
        left.remove(&first);
        let (mut todo, mut b) = (vec![first], (first.0, first.1, first.0, first.1));
        while let Some((x, y)) = todo.pop() {
            b = (b.0.min(x), b.1.min(y), b.2.max(x), b.3.max(y));
            for (dx, dy) in (-2..=2).flat_map(|dx| (-2..=2).map(move |dy| (dx, dy))) { if left.remove(&(x + dx, y + dy)) { todo.push((x + dx, y + dy)); } }
        }
        out.push(Rect { x: b.0 * TILE, y: b.1 * TILE, width: (b.2 - b.0 + 1) * TILE, height: (b.3 - b.1 + 1) * TILE });
    }
    out.sort_by_key(|r| -(r.width as i64 * r.height as i64));
    out.truncate(24);
    out
}
/// A line of at most three pixels as high as a letter: a caret, which blinks and tells nothing.
fn caret(a: &Bgra, b: &Bgra, at: Rect, r: Rect) -> bool {
    if r.width > 2 * TILE || r.height > 10 * TILE { return false; }
    let (mut l, mut h) = (i32::MAX, i32::MIN);
    for y in r.y.max(at.y)..(r.y + r.height).min(at.y + at.height) { for x in r.x.max(at.x)..(r.x + r.width).min(at.x + at.width) {
        let i = ((y - at.y) as usize * a.width + (x - at.x) as usize) * 4;
        if far(&a.data[i..], &b.data[i..]) > SEEN { (l, h) = (l.min(x), h.max(x)); }
    } }
    h >= l && h - l < 3 && r.height > TILE
}
fn rects(all: &[Rect]) -> Value { json!(all.iter().map(|r| [r.x, r.y, r.width, r.height]).collect::<Vec<_>>()) }

impl Known {
    /// What differs and does not move by itself.
    fn news(&self, a: &Bgra, b: &Bgra, at: Rect) -> HashSet<(i32, i32)> {
        let mut t = tiles(a, b, at);
        t.retain(|t| !self.restless.contains(t));
        if t.len() <= 40 { for r in places(&t).into_iter().filter(|r| caret(a, b, at, *r)).collect::<Vec<_>>() { t.retain(|t| !r.contains(Point { x: t.0 * TILE, y: t.1 * TILE })); } }
        t
    }
    /// PKM did something that nobody watched: what has changed by the next look is its own work, and no late answer to the input before it.
    pub fn unwatched(&mut self) { self.last = None; }
    /// Before the input. A window that is new to PKM is watched for a moment first: what moves in it does so by itself. `area`: only this part counts.
    pub fn before(&mut self, b: &mut dyn Bench, area: Option<Rect>) -> Result<Before, String> {
        let whole = b.window().ok_or("no window is in front")?;
        let windows = b.windows();
        if self.from == 0 { self.from = b.now(); }
        let id = windows.first().map_or(1, |w| w.id);
        let area = area.unwrap_or(whole);
        let mut shot = b.shoot(area)?;
        if id != self.window {
            (self.window, self.last) = (id, None);
            self.restless.clear();
            let from = b.now();
            let mut last = b.shoot(whole)?;
            while b.now() < from + 300 {
                b.sleep(30);
                let now = b.shoot(whole)?;
                self.restless.extend(tiles(&last, &now, whole));
                last = now;
            }
            shot = b.shoot(area)?;
        }
        let (mut since, mut span) = (Value::Null, None);
        if let Some(l) = self.last.take().filter(|l| l.area == area) {
            let t = self.news(&l.shot, &shot, l.area);
            if !t.is_empty() {
                // It was called still too early: the next ones of this kind get so much longer.
                let gap = b.now().saturating_sub(l.end);
                span = Some((l.kind.clone(), self.kinds.get(&l.kind).map_or(0, |k| k.span)));
                self.learn(&l.kind, None, l.end - l.first + gap.min(450), false);
                since = json!({ "ms": gap, "rects": rects(&places(&t)) });
            }
        }
        Ok(Before { area, shot, windows, clips: b.clips(), since, span })
    }
    /// After the input, sent at `sent`. `kind`: of the input. `expect`: `picture` (default), `state`, `clipboard`, `file`: these may show nothing; `later`: long work.
    /// `most`: how long it may take to begin. `hurry`: whoever looks at this place later wants to know only that it began.
    pub fn after(&mut self, b: &mut dyn Bench, was: &Before, sent: u64, kind: &str, expect: &str, most: Option<u64>, hurry: bool) -> Result<Seen, String> {
        let mut limit = self.nothing(kind, most);
        if matches!(expect, "state" | "clipboard" | "file") { limit = limit.min(NOTHING.0); }
        let mut last = was.shot.clone();
        let (mut first, mut changed_at, mut later) = (None::<u64>, sent, false);
        // Its time begins when it is done with its work.
        let mut free = sent;
        // A film was among it: how long this answer lasted tells nothing.
        let mut film_too = false;
        let mut windows = was.windows.clone();
        let (mut all, mut began) = (HashSet::new(), HashMap::<(i32, i32), (u64, u64)>::new());
        loop {
            let shot = b.shoot(was.area)?;
            let now = b.now();
            let there = b.windows();
            let moved = self.news(&last, &shot, was.area);
            let other = there != windows;
            if !moved.is_empty() || other {
                first.get_or_insert(now);
                changed_at = now;
                for t in moved { let e = began.entry(t).or_insert((now, now)); if now - e.1 > 120 { e.0 = now } e.1 = now; all.insert(t); }
                // Some small place has not paused for long: a film, a spinner. It is no answer to the input.
                let film: Vec<_> = began.iter().filter(|(_, t)| t.1 == now && now - t.0 >= RESTLESS).map(|(t, _)| *t).collect();
                if !film.is_empty() && expect != "later" && (film.len() as i32 * TILE * TILE) < was.area.width * was.area.height / 4 {
                    self.restless.extend(&film);
                    film_too = true;
                    if let Some((kind, span)) = &was.span { if let Some(k) = self.kinds.get_mut(kind) { k.span = *span; } }
                    all.retain(|t| !self.restless.contains(t));
                    began.retain(|t, _| !self.restless.contains(t));
                    changed_at = began.values().map(|t| t.1).max().unwrap_or(sent);
                    if all.is_empty() && there == was.windows { first = None; }
                }
            }
            (last, windows) = (shot, there);
            let clip = b.clips() != was.clips;
            if first.is_some() && (hurry || first.is_some_and(|f| self.over(kind, f, changed_at, now))) || clip && expect == "clipboard" { if !b.busy() || later && now - sent > LATER { break; } }
            if b.busy() { (later, free) = (true, now); }
            if first.is_none() && now >= free + limit { break; }
            if now >= sent + if later || expect == "later" { LATER } else { 6000 } { break; }
            b.sleep(BEAT);
        }
        // Without what moved and came back to what it was.
        let end = b.now();
        let left = self.news(&was.shot, &last, was.area);
        let places = places(if left.is_empty() { &all } else { &left });
        let opened: Vec<_> = windows.iter().filter(|w| !was.windows.iter().any(|o| o.id == w.id)).map(|w| json!({ "id": w.id, "title": w.title, "at": [w.rect.x, w.rect.y, w.rect.width, w.rect.height] })).collect();
        let closed: Vec<_> = was.windows.iter().filter(|w| !windows.iter().any(|o| o.id == w.id)).map(|w| w.id).collect();
        let title = windows.first().zip(was.windows.first()).filter(|(a, b)| a.id == b.id && a.title != b.title).map(|(a, _)| a.title.clone());
        if !later { self.learn(kind, first.map(|f| f - sent), first.filter(|_| !hurry && !film_too).map_or(0, |f| changed_at - f), first.is_some() && !hurry); }
        if first.is_none() { self.kinds.entry(kind.into()).or_default().none += 1; }
        self.waited += end - sent;
        if !hurry { self.last = Some(Last { area: was.area, shot: last.clone(), kind: kind.into(), first: first.unwrap_or(sent), end }); }
        let mut v = json!({ "changed": first.is_some(), "stillMs": end - sent, "rects": rects(&places) });
        if let Some(f) = first { v["firstMs"] = json!(f - sent); }
        for (k, some, is) in [("opened", !opened.is_empty(), json!(opened)), ("closed", !closed.is_empty(), json!(closed)), ("title", title.is_some(), json!(title)), ("clipboard", b.clips() != was.clips, json!(true)), ("later", later, json!(true)), ("since", !was.since.is_null(), was.since.clone())] {
            if some { v[k] = is; }
        }
        Ok(Seen { shot: last, first: first.map(|f| f - sent), still: end - sent, tiles: places, value: v })
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub type Paints = (u64, Rect, [u8; 3]);
    /// A white window of 400 × 300. What an input does is said with it: `{paints: [x, y, w, h], after, colour}`, `fade`: from white to it in so many ms, `says`, `opens`,
    /// `works`: it shows that it works for so many ms, `copies`.
    pub struct Fake { pub now: u64, pub px: Bgra, pub comes: Vec<Paints>, pub field: String, pub says: Vec<(u64, String)>, pub hand: Option<usize>, pub n: usize, pub shots: usize,
        pub caret: bool, pub film: Option<Rect>, pub wins: Vec<(u64, u64, Win)>, pub busy: u64, pub clips: u64 }
    impl Fake {
        pub fn new() -> Fake { Fake { now: 1000, px: Bgra { width: 400, height: 300, data: vec![255; 400 * 300 * 4] }, comes: vec![], field: "0".into(), says: vec![], hand: None, n: 0, shots: 0, caret: false, film: None, wins: vec![], busy: 0, clips: 0 } }
        fn fill(px: &mut Bgra, r: Rect, c: [u8; 3]) { for y in r.y..r.y + r.height { for x in r.x..r.x + r.width { let i = (y as usize * 400 + x as usize) * 4; px.data[i..i + 3].copy_from_slice(&[c[2], c[1], c[0]]); } } }
        pub fn settle(&mut self) {
            let now = self.now;
            for (_, r, c) in self.comes.extract_if(.., |c| c.0 <= now).collect::<Vec<_>>() { Fake::fill(&mut self.px, r, c); }
            for (_, t) in self.says.extract_if(.., |s| s.0 <= now).collect::<Vec<_>>() { self.field = t; }
        }
    }
    fn rect(v: &Value) -> Option<Rect> { let n = |i: usize| v[i].as_i64().map(|n| n as i32); Some(Rect { x: n(0)?, y: n(1)?, width: n(2)?, height: n(3)? }) }
    impl Bench for Fake {
        fn shoot(&mut self, r: Rect) -> Result<Bgra, String> {
            self.now += 3;
            self.shots += 1;
            self.settle();
            let mut px = self.px.clone();
            if self.caret && self.now / 530 % 2 == 0 { Fake::fill(&mut px, Rect { x: 200, y: 20, width: 1, height: 18 }, [0; 3]); }
            if let Some(f) = self.film { Fake::fill(&mut px, f, [(self.now / 30 * 90 % 256) as u8, (self.now / 30 * 50 % 256) as u8, 40]); }
            px.crop(r).ok_or("outside".into())
        }
        fn act(&mut self, all: &[Value]) -> Outcome {
            self.n += 1;
            self.now += 5;
            if self.hand == Some(self.n) { return Outcome { status: "interrupted", results: vec![], reason: Some("takeover".into()), handoff: None }; }
            for a in all {
                if a["dead"].is_string() { return Outcome { status: "failed", results: vec![json!({ "error": a["dead"] })], reason: None, handoff: None }; }
                let after = self.now + a["after"].as_u64().unwrap_or(30);
                if let Some(r) = rect(&a["paints"]) {
                    let fade = a["fade"].as_u64().unwrap_or(0);
                    for k in 0..=fade / 16 { let part = if fade == 0 { 1.0 } else { k as f64 / (fade / 16) as f64 }; self.comes.push((after + k * 16, r, [200, 0, 0].map(|c| (255.0 + (c as f64 - 255.0) * part) as u8))); }
                }
                if let Some(r) = rect(&a["white"]) { self.comes.push((self.now + 10, r, [255; 3])); }
                if let Some(t) = a["says"].as_str() { self.says.push((after, t.into())); }
                if let Some(t) = a["opens"].as_str() { self.wins.push((after, u64::MAX, Win { id: 7, rect: Rect { x: 380, y: 280, width: 90, height: 120 }, title: t.into() })); }
                if let Some(ms) = a["works"].as_u64() { self.busy = self.now + ms; }
                if a["copies"] == true { self.clips += 1; }
            }
            Outcome { status: "completed", results: vec![], reason: None, handoff: None }
        }
        fn text(&mut self, _: Point) -> Option<String> { self.settle(); Some(self.field.clone()) }
        fn now(&self) -> u64 { self.now }
        fn sleep(&mut self, ms: u64) { self.now += ms; }
        fn window(&self) -> Option<Rect> { Some(Rect { x: 0, y: 0, width: 400, height: 300 }) }
        fn windows(&self) -> Vec<Win> { [Win { id: 1, rect: Rect { x: 0, y: 0, width: 400, height: 300 }, title: "Fake".into() }].into_iter().chain(self.wins.iter().filter(|w| w.0 <= self.now && w.1 > self.now).map(|w| w.2.clone())).collect() }
        fn busy(&self) -> bool { self.now < self.busy }
        fn clips(&self) -> u64 { self.clips }
    }
    fn step(f: &mut Fake, k: &mut Known, a: Value, expect: &str) -> Value {
        let was = k.before(f, None).unwrap();
        f.act(&a.as_array().cloned().unwrap_or_else(|| vec![a]));
        let sent = f.now;
        k.after(f, &was, sent, "press", expect, None, false).unwrap().value
    }
    /// Another place each time.
    fn paints(n: i32, more: Value) -> Value { let mut a = json!({ "paints": [n % 8 * 48 + 4, n / 8 * 60 + 60, 24, 20] }); for (k, v) in more.as_object().into_iter().flatten() { a[k] = v.clone(); } a }

    #[test]
    fn whatever_the_delay_nothing_is_missed_or_taken_for_still_too_early_and_soon_no_time_is_lost() {
        for delay in [10, 60, 300, 1200] {
            let (mut f, mut k) = (Fake::new(), Known::default());
            f.caret = true;
            let mut waits = Vec::new();
            for n in 0..10 {
                let v = step(&mut f, &mut k, paints(n, json!({ "after": delay })), "picture");
                assert_eq!((v["changed"].as_bool(), v.get("since")), (Some(true), None), "{delay} ms, step {n}: {v}");
                assert!(v["firstMs"].as_u64().unwrap().abs_diff(delay) <= 20, "{v}");
                let r = &v["rects"][0];
                assert!(v["rects"].as_array().unwrap().len() == 1 && (r[0].as_i64().unwrap() - (n as i64 % 8 * 48 + 4)).abs() < 8, "{v}");
                waits.push(v["stillMs"].as_u64().unwrap() - delay);
            }
            assert!(waits[4..].iter().all(|w| *w < 90), "{delay}: {waits:?}");
        }
    }
    #[test]
    fn what_pkm_did_itself_between_two_looks_is_no_late_answer() {
        let (mut f, mut k) = (Fake::new(), Known::default());
        for n in 0..12 {
            let v = step(&mut f, &mut k, paints(n, json!({})), "picture");
            assert!(v.get("since").is_none(), "{v}");
            if n > 3 { assert!(v["stillMs"].as_u64().unwrap() < 130, "step {n} waits as long as the program needs: {v}"); }
            // It takes it back, as after each try; nobody looks how.
            f.act(&[json!({ "white": [0, 0, 400, 300] })]);
            f.now += 500;
            k.unwatched();
        }
    }
    #[test]
    fn a_fade_and_a_second_change_are_waited_for_and_a_late_one_is_told_and_learned() {
        let (mut f, mut k) = (Fake::new(), Known::default());
        for n in 0..5 {
            let v = step(&mut f, &mut k, paints(n, json!({ "fade": 220 })), "picture");
            assert!(v["stillMs"].as_u64().unwrap() >= 250 && v.get("since").is_none(), "{v}");
        }
        assert_eq!(f.px.data[(70 * 400 + 10) * 4..][..3], [0, 0, 200], "the picture is the end of the fade");
        // The second change comes 200 ms after the first: seen while the program is new, and never called still before it afterwards.
        let (mut f, mut k) = (Fake::new(), Known::default());
        for n in 0..8 {
            let v = step(&mut f, &mut k, json!([paints(n, json!({ "after": 40 })), { "paints": [100 + n * 20, 200, 16, 16], "after": 240 }]), "picture");
            assert_eq!((v["rects"].as_array().unwrap().len(), v.get("since")), (2, None), "step {n}: {v}");
        }
        // In a program known to be quick a late one comes once: told at the next step, waited for from then on.
        let (mut f, mut k) = (Fake::new(), Known::default());
        for n in 0..5 { step(&mut f, &mut k, paints(n, json!({})), "picture"); }
        let late = |n: i32| json!([paints(5 + n, json!({})), { "paints": [100 + n * 20, 200, 16, 16], "after": 230 }]);
        assert_eq!(step(&mut f, &mut k, late(0), "picture")["rects"].as_array().unwrap().len(), 1);
        f.now += 200;
        let v = step(&mut f, &mut k, paints(20, json!({})), "picture");
        assert_eq!(v["since"]["rects"], json!([[96, 200, 24, 16]]), "{v}");
        assert_eq!(step(&mut f, &mut k, late(2), "picture")["rects"].as_array().unwrap().len(), 2);
    }
    #[test]
    fn a_film_and_a_caret_do_not_count_also_when_they_begin_later() {
        let (mut f, mut k) = (Fake::new(), Known::default());
        (f.caret, f.film) = (true, Some(Rect { x: 300, y: 200, width: 60, height: 40 }));
        for n in 0..6 {
            let v = step(&mut f, &mut k, paints(n, json!({})), "picture");
            assert_eq!(v["rects"].as_array().unwrap().len(), 1, "{v}");
            assert!(v["stillMs"].as_u64().unwrap() < 400);
        }
        assert_eq!(step(&mut f, &mut k, json!({}), "picture")["changed"], false);
        f.film = Some(Rect { x: 20, y: 220, width: 60, height: 40 });
        let v = step(&mut f, &mut k, paints(9, json!({})), "picture");
        assert_eq!(v["rects"].as_array().unwrap().len(), 1, "{v}");
        let v = step(&mut f, &mut k, paints(10, json!({})), "picture");
        assert!(v["stillMs"].as_u64().unwrap() < 150 && v.get("since").is_none(), "it is known from then on: {v} {:?}", k.kinds);
    }
    #[test]
    fn nothing_visible_a_menu_the_clipboard_and_long_work() {
        let (mut f, mut k) = (Fake::new(), Known::default());
        for n in 0..4 { step(&mut f, &mut k, paints(n, json!({})), "picture"); }
        let v = step(&mut f, &mut k, json!({}), "picture");
        assert_eq!((&v["changed"], v["stillMs"].as_u64().unwrap() < 280), (&json!(false), true), "{v}");
        let v = step(&mut f, &mut k, json!({ "copies": true }), "clipboard");
        assert_eq!((&v["clipboard"], v["stillMs"].as_u64().unwrap() < 30), (&json!(true), true), "{v}");
        // A menu is a window of its own, mostly outside of the one it belongs to.
        let v = step(&mut f, &mut k, json!({ "opens": "Menu" }), "picture");
        assert_eq!((&v["changed"], &v["opened"][0]["title"]), (&json!(true), &json!("Menu")), "{v}");
        let v = step(&mut f, &mut k, paints(12, json!({ "works": 3000, "after": 3100 })), "picture");
        assert_eq!((&v["changed"], &v["later"]), (&json!(true), &json!(true)), "{v}");
    }
}
