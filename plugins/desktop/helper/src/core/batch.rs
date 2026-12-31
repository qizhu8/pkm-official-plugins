//! Many small steps in one go, each one judged by itself: what is at its place before, its input, then a look until something is different there and stands
//! still. Nobody is asked in between and nothing waits a fixed time. Whether it is right is the caller's to say: this tells what changed, where, in which colour,
//! what a field says, and how long it took. At the end every place is looked at once more: what came late, and what another step did to it, is said and never
//! counted for the wrong one.

use super::engine::Outcome;
use super::frame::Bgra;
use super::still::{Bench, Known};
use super::{Point, Rect};
use serde_json::{json, Value};

/// So much different (all three colours together) is ink; less is a soft edge or a light under the pointer.
const INK: i32 = 60;
/// Something is new when so many pixels are.
const LEAST: usize = 6;
const STEPS: usize = 80;
/// An effect that comes later than this after its step is not looked for in the steps after it.
const LATE: u64 = 3000;

/// A step that was done, with its place before and after.
pub struct Did {
    pub id: String,
    pub see: Option<Rect>,
    at: u64,
    pub before: Option<Bgra>,
    pub after: Option<Bgra>,
}

fn rect(v: &Value) -> Option<Rect> {
    let n = |i: usize| v[i].as_i64().map(|n| n as i32);
    Some(Rect { x: n(0)?, y: n(1)?, width: n(2)?, height: n(3)? }).filter(|r| r.width > 0 && r.height > 0)
}
fn far(a: &[u8], b: &[u8]) -> i32 { (0..3).map(|c| (a[c] as i32 - b[c] as i32).abs()).sum() }
fn changed(a: &Bgra, b: &Bgra) -> usize {
    if (a.width, a.height) != (b.width, b.height) { return usize::MAX; }
    a.data.chunks_exact(4).zip(b.data.chunks_exact(4)).filter(|(a, b)| far(a, b) > INK).count()
}
/// What is new in `b`: its box on the screen, how much, in which colour mostly, and where it touches each side of its box (left, top, right, bottom; 0 to 1).
pub fn ink(a: &Bgra, b: &Bgra, at: Rect) -> Value {
    let w = b.width;
    let new: Vec<(i32, i32)> = (0..w * b.height).filter(|i| far(&a.data[i * 4..], &b.data[i * 4..]) > INK).map(|i| ((i % w) as i32, (i / w) as i32)).collect();
    let Some((l, t, r, u)) = new.iter().fold(None, |o: Option<(i32, i32, i32, i32)>, p| Some(o.map_or((p.0, p.1, p.0, p.1), |o| (o.0.min(p.0), o.1.min(p.1), o.2.max(p.0), o.3.max(p.1))))) else { return Value::Null };
    let mut colours = std::collections::HashMap::new();
    for p in &new {
        let i = (p.1 as usize * w + p.0 as usize) * 4;
        *colours.entry([b.data[i + 2], b.data[i + 1], b.data[i]]).or_insert(0usize) += 1;
    }
    let colour = colours.into_iter().max_by_key(|c| (c.1, c.0)).map(|c| c.0);
    let side = |on: &dyn Fn(&(i32, i32)) -> bool, along: &dyn Fn(&(i32, i32)) -> i32, from: i32, long: i32| {
        let all = new.iter().filter(|p| on(p)).map(along);
        let (a, b) = all.fold((i32::MAX, i32::MIN), |o, v| (o.0.min(v), o.1.max(v)));
        let part = |v: i32| ((v - from) as f64 / long.max(1) as f64 * 100.0).round() / 100.0;
        [part(a), part(b)]
    };
    json!({ "box": [at.x + l, at.y + t, r - l + 1, u - t + 1], "count": new.len(), "colour": colour,
        "sides": [side(&|p| p.0 <= l + 1, &|p| p.1, t, u - t), side(&|p| p.1 <= t + 1, &|p| p.0, l, r - l), side(&|p| p.0 >= r - 1, &|p| p.1, t, u - t), side(&|p| p.1 >= u - 1, &|p| p.0, l, r - l)] })
}

/// The kind of an input, as far as it matters for how long its answer takes.
pub fn kind(last: &str) -> &'static str {
    match last { "path" | "drag" => "drag", "keypress" => "keys", "type" | "fill_name" => "text", _ => "press" }
}
/// A step that was left as soon as it began to show: when that was, and when it changed last.
struct Open { n: usize, first: u64, at: u64, kind: &'static str }
/// One more look at a step that was left early; true when it stands still now.
fn tend(b: &mut dyn Bench, k: &mut Known, did: &mut [Did], open: &mut Vec<Open>, at: usize) -> bool {
    let Open { n, first, at: since, kind } = open[at];
    let Some(now) = did[n].see.and_then(|r| b.shoot(r).ok()) else { open.remove(at); return true };
    if did[n].after.as_ref().is_none_or(|l| changed(l, &now) > 0) {
        did[n].after = Some(now);
        open[at].at = b.now();
        // After the next input it may be that one's work: the frame around a shape goes when something else is pressed.
        if n + 1 == did.len() { k.learn(kind, None, b.now() - first, false); }
        return false;
    }
    let still = k.over(kind, first, since, b.now());
    if still { k.learn(kind, None, 0, true); open.remove(at); }
    still
}
/// How long this program takes to show that a button was taken: what it took so far, for the next ones.
#[derive(Default)]
pub struct Takes(Vec<u64>, /** How often a button showed nothing. */ u32);
impl Takes {
    /// Before enough is known the same as everywhere; then three times the slowest one.
    fn most(&self) -> u64 { if self.0.len() < 3 { if self.1 >= 3 { 40 } else { PRESS } } else { (self.0.iter().max().copied().unwrap_or(0) * 3).clamp(30, PRESS) } }
}
const PRESS: u64 = 150;
/// The actions of one step. After a button that is pressed by name the next one waits only until the button looks different and stands still: one that was
/// chosen already never does, and takes the longest time. What comes last is looked at by the step itself (`looks`).
pub fn does(b: &mut dyn Bench, actions: &[Value], looks: bool, takes: &mut Takes) -> Outcome {
    let mut rest = actions;
    let mut results = Vec::new();
    while !rest.is_empty() {
        let n = rest.iter().position(|a| a["type"] == "press_element").map_or(rest.len(), |i| i + 1);
        let (now, more) = rest.split_at(n);
        rest = more;
        let mut some = now.to_vec();
        let last = some.last_mut().filter(|a| a["type"] == "press_element" && a["waitMs"].is_null());
        let spot = last.and_then(|a| { a["waitMs"] = json!(0); Some(Rect { x: a["x"].as_f64()? as i32 - 24, y: a["y"].as_f64()? as i32 - 24, width: 48, height: 48 }) }).filter(|_| !rest.is_empty() || !looks);
        let before = spot.and_then(|r| b.shoot(r).ok());
        let mut o = b.act(&some);
        let end = o.status != "completed";
        results.append(&mut o.results);
        if end || rest.is_empty() && spot.is_none() { return Outcome { results, ..o }; }
        if let (Some(r), Some(first)) = (spot, before) {
            let (from, mut last, mut there) = (b.now(), None::<Bgra>, None);
            while b.now() < from + takes.most() {
                let Ok(now) = b.shoot(r) else { break };
                if there.is_none() && changed(&first, &now) >= LEAST { there = Some(b.now() - from); }
                if there.is_some() && last.as_ref().is_some_and(|l| changed(l, &now) == 0) { break; }
                last = Some(now);
                b.sleep(5);
            }
            takes.0.extend(there);
            takes.1 += u32::from(there.is_none());
        }
    }
    Outcome { status: "completed", results, reason: None, handoff: None }
}

/// `steps`: `{id, do: [actions], see?: [x, y, width, height] on the screen, quiet?: true (nothing to see), read?: {x, y, is?}, expect? (still.rs), most?: ms, must?: true}`.
/// Gives `{status, reason?, steps, next?, ms: {all, act, look}}`: `next` is the first one that was not begun. Each step: `status` changed, same, quiet or failed;
/// `ms` until it was there; `ink`, as it is at the end (`first`: its box at once, when a frame around it went since; the last step of all keeps its frame unless
/// a quiet one that ends it comes after it); `text`, `was`; `late` (it came after its time), `touched` (another step changed it afterwards; `left`: what is there now), `doubt` (nobody can tell whose
/// change it is).
pub fn run(b: &mut dyn Bench, k: &mut Known, steps: &[Value]) -> (Value, Vec<Did>) {
    let (from, waited) = (b.now(), k.waited);
    let (mut out, mut did, mut act_ms, mut look_ms) = (Vec::new(), Vec::<Did>::new(), 0, 0);
    let mut end = ("completed", None::<String>, None::<Value>);
    let mut next = None;
    let mut takes = Takes::default();
    // Steps that were left as soon as they began to show: which, and when they last changed.
    let mut open: Vec<Open> = Vec::new();
    for (n, s) in steps.iter().enumerate() {
        if n >= STEPS { next = Some(n); break; }
        let id = s["id"].as_str().map_or_else(|| n.to_string(), str::to_string);
        let quiet = s["quiet"] == true;
        let see = if quiet { None } else { rect(&s["see"]).or_else(|| b.window()) };
        // What is still coming at this place belongs to the step before.
        while let Some(at) = open.iter().position(|o| see.is_some_and(|r| did[o.n].see.is_some_and(|q| q.intersect(r).is_some()))) {
            if !tend(b, k, &mut did, &mut open, at) { b.sleep(8); }
        }
        let field = s["read"]["x"].as_f64().zip(s["read"]["y"].as_f64()).map(|(x, y)| Point { x: x as i32, y: y as i32 });
        let looked = b.now();
        let before = match see.map(|_| k.before(b, see)).transpose() { Ok(p) => p, Err(e) => { end = ("failed", Some(e), None); next = Some(n); break; } };
        let was = field.and_then(|p| b.text(p));
        let start = b.now();
        look_ms += start - looked;
        let o = does(b, s["do"].as_array().map_or(&[], Vec::as_slice), see.is_some(), &mut takes);
        let sent = b.now();
        act_ms += sent - start;
        if !matches!(o.status, "completed" | "failed") {
            // The user has the computer, or a window that is not ours is in front: this one may be half done.
            end = (o.status, o.reason, o.handoff.map(|(kind, reason, _)| json!({ "kind": kind, "reason": reason })));
            out.push(json!({ "id": id, "status": "cut" }));
            did.push(Did { id, see: None, at: sent, before: None, after: None });
            next = Some(n + 1);
            break;
        }
        if o.status == "failed" {
            let why = o.results.iter().find_map(|r| r["error"].as_str()).map(str::to_string).or(o.reason);
            out.push(json!({ "id": id, "status": "failed", "why": why }));
            did.push(Did { id, see: None, at: sent, before: None, after: None });
            if s["must"] == true { end = ("failed", why, None); next = Some(n + 1); break; }
            continue;
        }
        let mut r = json!({ "id": id, "status": "quiet" });
        let mut after = None;
        if let (Some(area), Some(there)) = (see, before.as_ref()) {
            // The next one works at another place: it need not wait until this one stands still.
            let hurry = field.is_none() && steps.get(n + 1).filter(|_| n + 1 < STEPS).is_some_and(|s| rect(&s["see"]).is_some_and(|q| q.intersect(area).is_none()));
            let last = s["do"].as_array().and_then(|d| d.last()).and_then(|a| a["type"].as_str()).unwrap_or("");
            let most = s["most"].as_u64().map(|m| m.min(10_000));
            match k.after(b, there, sent, kind(last), s["expect"].as_str().unwrap_or("picture"), most, hurry) {
                Err(e) => end = ("failed", Some(e), None),
                Ok(seen) => {
                    let mut shown = seen.shot;
                    let mut said = field.and_then(|p| b.text(p));
                    // Told what it should say, it is waited for: the first thing that moves may be only the beginning.
                    if let Some(is) = s["read"]["is"].as_str() {
                        while said.as_deref() != Some(is) && b.now() < sent + most.unwrap_or(1500) { b.sleep(12); said = field.and_then(|p| b.text(p)); }
                        if let Ok(p) = b.shoot(area) { shown = p; }
                    }
                    let new = changed(&there.shot, &shown) >= LEAST || said != was || ["opened", "closed", "title", "clipboard"].iter().any(|k| !seen.value[*k].is_null());
                    r["status"] = json!(if new { "changed" } else { "same" });
                    if new { (r["ms"], r["ink"]) = (json!(seen.first.unwrap_or(b.now() - sent)), ink(&there.shot, &shown, area)); }
                    for k in ["opened", "closed", "title", "clipboard", "later", "since"] { if !seen.value[k].is_null() { r[k] = seen.value[k].clone(); } }
                    if field.is_some() { (r["was"], r["text"]) = (json!(was), json!(said)); }
                    if hurry && new { open.push(Open { n, first: sent + seen.first.unwrap_or(0), at: b.now(), kind: kind(last) }); }
                    after = Some(shown);
                }
            }
            look_ms += b.now() - sent;
        }
        out.push(r);
        did.push(Did { id, see, at: sent, before: before.map(|b| b.shot), after });
        if end.0 != "completed" { next = Some(n + 1); break; }
        for at in (0..open.len()).rev() { tend(b, k, &mut did, &mut open, at); }
    }
    let tail = b.now();
    while !open.is_empty() && b.now() < tail + 6000 {
        for at in (0..open.len()).rev() { tend(b, k, &mut did, &mut open, at); }
        if !open.is_empty() { b.sleep(8); }
    }
    // What it was once it stood still, not how it looked when the next one began.
    for (i, d) in did.iter().enumerate() {
        if let (Some(area), Some(a), Some(z), Some("changed")) = (d.see, &d.before, &d.after, out[i]["status"].as_str()) {
            let now = ink(a, z, area);
            if !now.is_null() { out[i]["ink"] = now; }
        }
    }
    // Once more at every place, now that all of them had their time.
    let over = |a: &Did, b: &Did| a.see.zip(b.see).is_some_and(|(a, b)| a.intersect(b).is_some());
    for i in 0..did.len() {
        let Some((area, after)) = did[i].see.zip(did[i].after.as_ref()) else { continue };
        let same = out[i]["status"] == "same";
        let later: Vec<usize> = (i + 1..did.len()).filter(|j| over(&did[i], &did[*j])).collect();
        if later.is_empty() {
            let Ok(now) = b.shoot(area) else { continue };
            if changed(after, &now) < LEAST { continue; }
            if same {
                (out[i]["status"], out[i]["late"], out[i]["ink"]) = (json!("changed"), json!(true), did[i].before.as_ref().map_or(Value::Null, |b| ink(b, &now, area)));
            } else if let Some(before) = did[i].before.as_ref() {
                // A frame with handles goes when the next thing is done: what stays of it is what was made. Anything new, or another colour, is not its own.
                let news = |a: &Bgra, p: &Bgra| a.data.chunks_exact(4).zip(p.data.chunks_exact(4)).map(|(a, b)| far(a, b) > INK).collect::<Vec<_>>();
                let (first, last, other) = (news(before, after), news(before, &now), news(after, &now));
                let stays = last.iter().filter(|n| **n).count();
                // A handle lay over its line: there its own colour comes out now.
                let own: Vec<u8> = (0..3).rev().map(|c| out[i]["ink"]["colour"][c].as_u64().unwrap_or(0) as u8).collect();
                let strange = (0..last.len()).filter(|k| last[*k] && (!first[*k] || other[*k] && far(&now.data[k * 4..], &own) > INK)).count();
                if stays * 10 < first.iter().filter(|n| **n).count() || strange * 20 > stays {
                    out[i]["touched"] = json!(true);
                    out[i]["left"] = ink(before, &now, area);
                } else {
                    out[i]["first"] = out[i]["ink"]["box"].take();
                    out[i]["ink"] = ink(before, &now, area);
                }
            }
            did[i].after = Some(now);
        } else if same {
            // Its own change may have come while the next one was looked at.
            if let Some(j) = later.into_iter().find(|j| out[*j]["status"] == "changed" && did[*j].at < did[i].at + LATE) {
                (out[i]["doubt"], out[j]["doubt"]) = (json!(true), json!(true));
            }
        }
    }
    let mut r = json!({ "status": end.0, "steps": out, "ms": { "all": b.now() - from, "act": act_ms, "look": look_ms, "waited": k.waited - waited } });
    if let Some(w) = end.1 { r["reason"] = json!(w); }
    if let Some(h) = end.2 { r["handoff"] = h; }
    if let Some(n) = next.filter(|n| *n < steps.len()) { r["next"] = json!(n); }
    (r, did)
}

#[cfg(test)]
mod tests {
    use super::super::still::tests::Fake;
    use super::*;

    fn run(f: &mut Fake, steps: &[Value]) -> (Value, Vec<Did>) { super::run(f, &mut Known::default(), steps) }

    fn cell(n: i32) -> [i32; 4] { [n % 4 * 100, n / 4 * 100, 100, 100] }
    fn paints(n: i32, more: Value) -> Value {
        let c = cell(n);
        let mut a = json!({ "paints": [c[0] + 20, c[1] + 30, 40, 20] });
        for (k, v) in more.as_object().into_iter().flatten() { a[k] = v.clone(); }
        json!({ "id": format!("f{n}"), "see": c, "do": [a] })
    }

    #[test]
    fn each_step_is_judged_at_its_own_place_as_soon_as_it_is_there() {
        let mut f = Fake::new();
        let (r, did) = run(&mut f, &(0..12).map(|n| paints(n, json!({}))).collect::<Vec<_>>());
        assert_eq!((&r["status"], r.get("next"), did.len()), (&json!("completed"), None, 12));
        for (n, s) in r["steps"].as_array().unwrap().iter().enumerate() {
            let c = cell(n as i32);
            assert_eq!((&s["status"], &s["ink"]["box"], &s["ink"]["colour"], &s["ink"]["sides"][1]), (&json!("changed"), &json!([c[0] + 20, c[1] + 30, 40, 20]), &json!([200, 0, 0]), &json!([0.0, 1.0])), "{s}");
            assert!(s["ms"].as_u64().unwrap() < 60);
        }
        // 300 ms to learn what moves by itself, once; a pause at the end, as this program is new.
        assert!(r["ms"]["all"].as_u64().unwrap() < 600 + 12 * 60, "{}", r["ms"]);
    }
    #[test]
    fn five_faults_among_the_right_ones_are_all_found_and_none_of_the_others_is_blamed() {
        let mut f = Fake::new();
        let mut steps: Vec<_> = (0..12).map(|n| paints(n, json!({}))).collect();
        steps[1] = json!({ "id": "f1", "see": cell(1), "do": [{ "dead": "stale-target: Star is no longer there" }] });
        steps[3] = json!({ "id": "f3", "see": cell(3), "do": [{}] });
        // It comes after its time.
        steps[5] = paints(5, json!({ "after": 700 }));
        // It paints where another one was.
        steps[8] = json!({ "id": "f8", "see": cell(8), "do": [{ "paints": [cell(2)[0], cell(2)[1], 60, 60] }] });
        steps[10] = paints(10, json!({ "paints": [cell(10)[0] + 5, cell(10)[1] + 5, 90, 4] }));
        let r = run(&mut f, &steps).0;
        let of = |n: usize| r["steps"][n].clone();
        assert_eq!((&of(1)["status"], of(1)["why"].as_str().unwrap().contains("Star")), (&json!("failed"), true));
        assert_eq!(of(3)["status"], "same");
        assert_eq!((&of(5)["status"], &of(5)["late"]), (&json!("changed"), &json!(true)));
        assert_eq!((&of(8)["status"], &of(2)["touched"]), (&json!("same"), &json!(true)));
        assert_eq!(of(10)["ink"]["box"], json!([205, 205, 90, 4]), "a wrong shape is seen by its box");
        for n in [0, 4, 6, 7, 9, 11] { assert_eq!((&of(n)["status"], of(n).get("late"), of(n).get("touched"), of(n).get("doubt")), (&json!("changed"), None, None, None), "{n}"); }
    }
    #[test]
    fn a_pressed_button_is_waited_for_by_its_look_and_the_time_it_may_take_is_learned() {
        let mut f = Fake::new();
        // Each button lights up after 12 ms at its own place; the last one is chosen already and shows nothing.
        let press = |n: i32, lights: bool| { let mut a = json!({ "type": "press_element", "x": 30 + n * 60, "y": 250 }); if lights { (a["paints"], a["after"]) = (json!([20 + n * 60, 240, 20, 20]), json!(12)); } a };
        let steps: Vec<_> = (0..6).map(|n| { let mut s = paints(n, json!({})); let own = s["do"][0].clone(); s["do"] = json!([press(n, n < 5), own]); s }).collect();
        let r = run(&mut f, &steps).0;
        assert!(r["steps"].as_array().unwrap().iter().all(|s| s["status"] == "changed" && s.get("touched").is_none()), "{r}");
        assert!(r["ms"]["act"].as_u64().unwrap() < 6 * 65, "{}", r["ms"]);
        // Alone in its step nothing is waited for: the look at its place does it.
        let mut f = Fake::new();
        assert!(run(&mut f, &[json!({ "id": "x", "see": [0, 200, 400, 100], "do": [press(0, true)] })]).0["ms"]["act"].as_u64().unwrap() <= 5);
    }
    #[test]
    fn a_frame_that_goes_with_the_next_step_is_no_ink_and_nobody_touched_it() {
        let mut f = Fake::new();
        let c = cell(1);
        // The frame, then the shape in it; the next step takes the frame away.
        let framed = json!({ "id": "a", "see": c, "do": [{ "paints": [c[0] + 10, c[1] + 10, 70, 60] }, { "paints": [c[0] + 20, c[1] + 20, 50, 40] }] });
        let white = |r: [i32; 4]| json!({ "white": r });
        let r = run(&mut f, &[framed, json!({ "id": "b", "see": cell(2), "do": [white([c[0] + 10, c[1] + 10, 70, 10]), white([c[0] + 10, c[1] + 60, 70, 10]), white([c[0] + 10, c[1] + 10, 10, 60]), white([c[0] + 70, c[1] + 10, 10, 60]), { "paints": [cell(2)[0] + 5, 20, 30, 30] }] })]).0;
        assert_eq!((&r["steps"][0]["ink"]["box"], r["steps"][0].get("touched")), (&json!([c[0] + 20, c[1] + 20, 50, 40]), None), "{r}");
    }
    #[test]
    fn a_frame_that_goes_with_the_next_step_makes_nobody_wait_longer() {
        let (mut f, mut k, mut waits) = (Fake::new(), Known::default(), Vec::new());
        for round in 0..8 {
            // Each shape has a frame around it, which the next one takes away.
            let steps: Vec<_> = (0..5).map(|n| {
                let (c, mut all) = (cell(n), Vec::new());
                if n > 0 { let q = cell(n - 1); all.push(json!({ "white": [q[0] + 10, q[1] + 10, 70, 8] })); }
                all.extend([json!({ "paints": [c[0] + 10, c[1] + 10, 70, 8] }), json!({ "paints": [c[0] + 20, c[1] + 20, 50, 40] })]);
                json!({ "id": format!("{round}{n}"), "see": c, "do": all })
            }).collect();
            let r = super::run(&mut f, &mut k, &steps).0;
            waits.push(r["ms"]["waited"].as_u64().unwrap());
            f.act(&[json!({ "white": [0, 0, 400, 300] })]);
            f.now += 100;
            k.unwatched();
        }
        assert!(waits[3..].iter().all(|w| *w < 400), "{waits:?}");
    }
    #[test]
    fn at_one_place_for_all_a_late_change_is_nobodys() {
        let mut f = Fake::new();
        let key = |id: &str, says: &str, after: u64| json!({ "id": id, "do": [{ "says": says, "after": after }], "read": { "x": 1, "y": 1 }, "most": 100 });
        let r = run(&mut f, &[key("1", "1", 10), key("dead", "12", 130), key("+", "12+", 60), key("3", "12+3", 10)]).0;
        assert_eq!((&r["steps"][0]["text"], r["steps"][0].get("doubt")), (&json!("1"), None));
        assert_eq!((&r["steps"][1]["status"], &r["steps"][1]["doubt"], &r["steps"][2]["doubt"]), (&json!("same"), &json!(true), &json!(true)), "{r}");
        assert_eq!((&r["steps"][3]["text"], r["steps"][3].get("doubt")), (&json!("12+3"), None));
        // Told what it should say, it waits for that and not for the first thing that moves.
        let mut f = Fake::new();
        f.says = vec![(1040, "…".into())];
        let r = run(&mut f, &[json!({ "id": "=", "do": [{ "says": "15", "after": 200 }], "read": { "x": 1, "y": 1, "is": "15" } })]).0;
        assert_eq!(r["steps"][0]["text"], "15");
    }
    #[test]
    fn his_hand_ends_it_and_what_was_not_begun_is_said() {
        let mut f = Fake::new();
        f.hand = Some(3);
        let r = run(&mut f, &(0..6).map(|n| paints(n, json!({}))).collect::<Vec<_>>()).0;
        assert_eq!((&r["status"], &r["reason"], &r["next"], &r["steps"][2]["status"], r["steps"].as_array().unwrap().len()), (&json!("interrupted"), &json!("takeover"), &json!(3), &json!("cut"), 3));
        // One that all others need ends it as well; one that shows nothing costs no look.
        let mut f = Fake::new();
        let r = run(&mut f, &[json!({ "id": "tool", "quiet": true, "do": [{}] }), json!({ "id": "x", "must": true, "do": [{ "dead": "gone" }] }), paints(1, json!({}))]).0;
        assert_eq!((&r["steps"][0]["status"], &r["status"], &r["next"], f.shots <= 13), (&json!("quiet"), &json!("failed"), &json!(2), true));
    }
}
