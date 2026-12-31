//! What is drawn on a paper, judged from its pixels alone (paper.rs finds the paper): for each figure whether it is closed, how round or how square it
//! is, its colours and its place. Nobody has to believe a model that it drew a circle.

use super::frame::Bgra;
use serde_json::{json, Value};

type Rgb = [u8; 3];
fn at(b: &Bgra, k: usize) -> Rgb {
    [b.data[k * 4 + 2], b.data[k * 4 + 1], b.data[k * 4]]
}
fn apart(a: Rgb, b: Rgb) -> u32 {
    a.iter().zip(b).map(|(a, b)| a.abs_diff(b) as u32).sum()
}
/// The colour most of them have, and how many of them.
fn most(colours: &[Rgb]) -> Option<(Rgb, usize)> {
    colours.iter().map(|c| (*c, colours.iter().filter(|o| apart(*c, **o) < 60).count())).max_by_key(|c| c.1)
}

/// The box of what stands in a view, and how much it is: what differs from the ground at the edge of its line (a ground is even or runs from top to bottom).
pub fn part(b: &Bgra) -> Value {
    let (w, h) = (b.width, b.height);
    let (mut n, mut x, mut y, mut sum) = (0usize, (w, 0), (h, 0), (0usize, 0usize));
    for r in (0..h).step_by(2) {
        let ground = at(b, r * w + 2);
        for c in (0..w).step_by(2) {
            if apart(at(b, r * w + c), ground) > 60 { n += 1; (x, y) = ((x.0.min(c), x.1.max(c)), (y.0.min(r), y.1.max(r))); sum = (sum.0 + c, sum.1 + r) }
        }
    }
    if n == 0 { return Value::Null }
    json!({ "box": [x.0, y.0, x.1 - x.0 + 1, y.1 - y.0 + 1], "ink": n * 4, "middle": [sum.0 / n, sum.1 / n] })
}
/// How much of a view is another picture now, from 0 to 1.
pub fn seen(was: &Bgra, now: &Bgra) -> Value {
    if (was.width, was.height) != (now.width, now.height) { return json!({ "part": 1.0, "was": part(was) }) }
    let n = (0..was.width * was.height).filter(|k| apart(at(was, *k), at(now, *k)) > 40).count();
    json!({ "part": (n as f64 / (was.width * was.height).max(1) as f64 * 10_000.0).round() / 10_000.0, "was": part(was) })
}

/// What became of the whole picture: the same, mirrored, turned. The part of the ink that lies elsewhere than it should then, for each; and how many points are new.
pub fn relation(was: &Bgra, now: &Bgra, paper: Rgb) -> Value {
    let (w, h, nw, nh) = (was.width as i32, was.height as i32, now.width as i32, now.height as i32);
    let inked = |b: &Bgra, k: usize| apart(at(b, k), paper) > 60;
    let all = (0..was.width * was.height).filter(|k| inked(was, *k)).count().max(1);
    let near = |a: i32, b: i32| (a - b).abs() <= 2;
    // The paper may be found a point larger or smaller: compared from its middle, and a point beside is the same.
    let off = |to: &dyn Fn(i32, i32) -> (i32, i32)| -> f64 {
        let mut wrong = 0usize;
        for k in (0..was.width * was.height).filter(|k| inked(was, *k)) {
            let (x, y) = to(k as i32 % w, k as i32 / w);
            let here = (-1..=1).flat_map(|dx| (-1..=1).map(move |dy| (x + dx, y + dy))).any(|(x, y)| x >= 0 && y >= 0 && x < nw && y < nh && apart(at(now, (y * nw + x) as usize), at(was, k)) < 90);
            wrong += usize::from(!here);
        }
        (wrong as f64 / all as f64 * 1000.0).round() / 1000.0
    };
    let mut out = serde_json::Map::new();
    if near(w, nw) && near(h, nh) {
        out.insert("same".into(), off(&|x, y| (x, y)).into());
        out.insert("mirrored".into(), off(&|x, y| (nw - 1 - x, y)).into());
        out.insert("upside down".into(), off(&|x, y| (x, nh - 1 - y)).into());
        out.insert("turned half".into(), off(&|x, y| (nw - 1 - x, nh - 1 - y)).into());
    }
    if near(w, nh) && near(h, nw) {
        out.insert("turned right".into(), off(&|x, y| (nw - 1 - y, x)).into());
        out.insert("turned left".into(), off(&|x, y| (y, nh - 1 - x)).into());
    }
    let new = if (w, h) == (nw, nh) { (0..was.width * was.height).filter(|k| apart(at(was, *k), at(now, *k)) > 60).count() } else { 0 };
    json!({ "off": out, "ink": all, "new": new, "inkNow": (0..now.width * now.height).filter(|k| inked(now, *k)).count(), "size": [nw, nh], "was": [w, h] })
}

/// The figures on this paper, the largest first. `before`: only what was not there then, as one that lies over another is no figure of its own else.
pub fn figures(now: &Bgra, before: Option<&Bgra>, paper: Rgb) -> Vec<Value> {
    let (w, h) = (now.width, now.height);
    let before = before.filter(|b| (b.width, b.height) == (w, h));
    let mut ink: Vec<bool> = (0..w * h).map(|k| before.map_or_else(|| apart(at(now, k), paper) > 60, |b| apart(at(now, k), at(b, k)) > 60)).collect();
    if before.is_some() {
        // Where it crosses a line of the same colour nothing changed: that is no gap.
        let new: Vec<usize> = (0..w * h).filter(|k| ink[*k]).collect();
        for k in new {
            for (dx, dy) in (-3..=3).flat_map(|dx| (-3..=3).map(move |dy| (dx, dy))) {
                let (x, y) = ((k % w) as i32 + dx, (k / w) as i32 + dy);
                if x >= 0 && y >= 0 && (x as usize) < w && (y as usize) < h {
                    let n = y as usize * w + x as usize;
                    ink[n] |= apart(at(now, n), paper) > 60;
                }
            }
        }
    }
    // What is reached from the edge without crossing a line is outside.
    let mut outside = vec![false; w * h];
    let mut todo: Vec<usize> = (0..w).flat_map(|x| [x, (h - 1) * w + x]).chain((0..h).flat_map(|y| [y * w, y * w + w - 1])).filter(|k| !ink[*k]).collect();
    todo.iter().for_each(|k| outside[*k] = true);
    while let Some(k) = todo.pop() {
        let (x, y) = (k % w, k / w);
        for n in [(x > 0).then(|| k - 1), (x + 1 < w).then(|| k + 1), (y > 0).then(|| k - w), (y + 1 < h).then(|| k + w)].into_iter().flatten() {
            if !outside[n] && !ink[n] {
                outside[n] = true;
                todo.push(n);
            }
        }
    }
    let mut part = vec![0u32; w * h];
    let mut out: Vec<(usize, Value)> = Vec::new();
    for start in 0..w * h {
        if outside[start] || part[start] > 0 {
            continue;
        }
        let id = out.len() as u32 + 1;
        part[start] = id;
        let mut lines = 0usize;
        let (mut todo, mut n, mut sum, mut bx, mut by) = (vec![start], 0usize, (0usize, 0usize), (w, 0), (h, 0));
        while let Some(k) = todo.pop() {
            let (x, y) = (k % w, k / w);
            lines += ink[k] as usize;
            (n, sum, bx, by) = (n + 1, (sum.0 + x, sum.1 + y), (bx.0.min(x), bx.1.max(x)), (by.0.min(y), by.1.max(y)));
            for (dx, dy) in (-1..=1).flat_map(|dx| (-1..=1).map(move |dy| (dx, dy))) {
                let (x, y) = (x as i32 + dx, y as i32 + dy);
                if x >= 0 && y >= 0 && (x as usize) < w && (y as usize) < h {
                    let m = y as usize * w + x as usize;
                    if !outside[m] && part[m] == 0 {
                        part[m] = id;
                        todo.push(m);
                    }
                }
            }
        }
        let (wide, high) = (bx.1 - bx.0 + 1, by.1 - by.0 + 1);
        if n < 60 || wide.max(high) < 12 {
            // A crumb: its number is given to the next one, which cannot touch it.
            continue;
        }
        let (cx, cy) = (sum.0 as f64 / n as f64, sum.1 as f64 / n as f64);
        let inside = |x: f64, y: f64| x >= 0.0 && y >= 0.0 && (x as usize) < w && (y as usize) < h && part[y as usize * w + x as usize] == id;
        let (mut radii, mut edge) = (Vec::new(), Vec::new());
        for i in 0..72 {
            let a = i as f64 / 72.0 * std::f64::consts::TAU;
            let to = |r: f64| (cx + 0.5 + a.cos() * r, cy + 0.5 + a.sin() * r);
            let mut r = (wide + high) as f64;
            while r > 0.0 && !{ let (x, y) = to(r); inside(x, y) } {
                r -= 0.5;
            }
            radii.push(r);
            // The line itself is where it is least like the paper; its outer pixels are half paper.
            let near: Vec<Rgb> = (0..5).map(|d| to((r - d as f64).max(0.0))).filter(|(x, y)| inside(*x, *y)).map(|(x, y)| at(now, y as usize * w + x as usize)).collect();
            let strongest = near.iter().map(|c| apart(*c, paper)).max().unwrap_or(0);
            edge.extend(near.into_iter().find(|c| apart(*c, paper) * 10 >= strongest * 6));
        }
        let (low, far) = (radii.iter().copied().fold(f64::MAX, f64::min), radii.iter().copied().fold(1.0, f64::max));
        let full = n as f64 / (wide * high) as f64;
        // Its middle, without what may be a line there.
        let middle: Vec<usize> = (0..81).map(|i| ((cy + (i / 9 - 4) as f64 * high as f64 * 0.05).max(0.0) as usize).min(h - 1) * w + ((cx + (i % 9 - 4) as f64 * wide as f64 * 0.05).max(0.0) as usize).min(w - 1)).collect();
        let is: Vec<Rgb> = middle.iter().map(|k| at(now, *k)).collect();
        let filling = most(&is).filter(|m| m.1 * 10 >= is.len() * 8).map(|m| m.0);
        let same = before.is_some_and(|b| middle.iter().filter(|k| apart(at(now, **k), at(b, **k)) < 60).count() * 10 >= middle.len() * 8);
        let two = |v: f64| (v * 100.0).round() / 100.0;
        out.push((n, json!({ "box": [bx.0, by.0, wide, high], "ink": lines, "width": wide, "height": high, "ratio": two(wide as f64 / high as f64), "round": two(low / far), "full": two(full), "closed": full >= 0.35, "outline": most(&edge).map(|m| m.0), "inside": filling, "empty": same || filling.is_some_and(|f| apart(f, paper) < 60),
            "at": [((bx.0 + wide / 2) as f64 / w as f64 * 100.0).round(), ((by.0 + high / 2) as f64 / h as f64 * 100.0).round()], "high": (high as f64 / h as f64 * 100.0).round() })));
    }
    out.sort_by_key(|o| std::cmp::Reverse(o.0));
    out.into_iter().map(|o| o.1).take(60).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const WHITE: Rgb = [255; 3];
    fn sheet() -> Bgra {
        Bgra { width: 600, height: 400, data: vec![255; 600 * 400 * 4] }
    }
    fn dot(b: &mut Bgra, x: f64, y: f64, c: Rgb) {
        for (dx, dy) in (0..3).flat_map(|dx| (0..3).map(move |dy| (dx, dy))) {
            let k = ((y as usize + dy) * b.width + x as usize + dx) * 4;
            b.data[k..k + 3].copy_from_slice(&[c[2], c[1], c[0]]);
        }
    }
    /// An oval; `part` of it.
    fn oval(b: &mut Bgra, (cx, cy): (f64, f64), (rx, ry): (f64, f64), part: f64, c: Rgb) {
        (0..(2000.0 * part) as i32).for_each(|i| { let a = i as f64 / 2000.0 * std::f64::consts::TAU; dot(b, cx + a.cos() * rx, cy + a.sin() * ry, c) });
    }
    fn frame(b: &mut Bgra, (x, y, w, h): (i32, i32, i32, i32), c: Rgb, filled: Option<Rgb>) {
        for (px, py) in (0..=h).flat_map(|py| (0..=w).map(move |px| (px, py))) {
            if let Some(f) = filled { dot(b, (x + px) as f64, (y + py) as f64, f) }
        }
        for (px, py) in (0..=w).flat_map(|k| [(k, 0), (k, h)]).chain((0..=h).flat_map(|k| [(0, k), (w, k)])) {
            dot(b, (x + px) as f64, (y + py) as f64, c);
        }
    }

    #[test]
    fn a_circle_a_square_and_what_only_looks_like_one_are_told_apart() {
        let (black, red) = ([0; 3], [237, 28, 36]);
        let mut b = sheet();
        oval(&mut b, (150.0, 200.0), (90.0, 90.0), 1.0, black);
        frame(&mut b, (350, 120, 160, 160), black, Some(red));
        let f = figures(&b, None, WHITE);
        assert_eq!(f.len(), 2, "{f:?}");
        assert!(f[0]["full"].as_f64() > Some(0.98) && f[0]["ratio"] == 1.0 && f[0]["inside"] == json!(red) && f[0]["outline"] == json!(black) && f[0]["empty"] == false, "{}", f[0]);
        assert!(f[1]["round"].as_f64() > Some(0.96) && f[1]["ratio"] == 1.0 && f[1]["empty"] == true && f[1]["closed"] == true && f[1]["at"] == json!([25.0, 50.0]), "{}", f[1]);
        let mut b = sheet();
        oval(&mut b, (150.0, 200.0), (110.0, 90.0), 1.0, black);
        oval(&mut b, (450.0, 200.0), (90.0, 90.0), 0.97, black);
        let f = figures(&b, None, WHITE);
        let (wide, open) = if f[0]["closed"] == true { (&f[0], &f[1]) } else { (&f[1], &f[0]) };
        assert!(wide["ratio"].as_f64() > Some(1.2) && wide["round"].as_f64() < Some(0.9), "{wide}");
        assert_eq!(open["closed"], false, "a gap in the line: {open}");
    }

    #[test]
    fn one_drawn_over_another_is_judged_by_what_is_new() {
        let mut before = sheet();
        frame(&mut before, (200, 100, 200, 200), [0; 3], None);
        let mut now = Bgra { data: before.data.clone(), ..before };
        oval(&mut now, (300.0, 200.0), (150.0, 150.0), 1.0, [0; 3]);
        let f = figures(&now, Some(&before), WHITE);
        assert!(f.len() == 1 && f[0]["round"].as_f64() > Some(0.96) && f[0]["closed"] == true && f[0]["ratio"] == 1.0, "{f:?}");
    }
}
