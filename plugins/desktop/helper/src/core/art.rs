//! A picture as strokes of a pen: as dots like a printer, as outlines that are filled, or as a pencil sketch. Only arithmetic: no model, and nothing is known
//! of what the picture shows. How fine it becomes depends on how many movements of the pointer there is time for.

use super::easel::{Ink, Rgb};
use super::hands::Dice;

#[derive(Debug, Clone)]
pub struct Pic {
    pub w: usize,
    pub h: usize,
    pub px: Vec<Rgb>,
}
/// With the pen of this number, or the bucket.
#[derive(Debug, Clone, PartialEq)]
pub struct Stroke {
    pub colour: usize,
    pub pen: Option<usize>,
    pub points: Vec<(i32, i32)>,
}
#[derive(Debug, Clone, Default)]
pub struct Plan {
    pub palette: Vec<Rgb>,
    pub pens: Vec<i32>,
    pub ink: Ink,
    pub strokes: Vec<Stroke>,
}
/// What the pointer has to do for it: there, down, along, up; and choosing another colour or pen.
pub fn cost(strokes: &[Stroke]) -> usize {
    let mut was = (usize::MAX, Some(usize::MAX));
    strokes.iter().map(|s| {
        let n = s.points.len() + 2 + 3 * (s.colour != was.0) as usize + 3 * (s.pen != was.1) as usize;
        was = (s.colour, s.pen);
        n
    }).sum()
}

fn grey(c: Rgb) -> f32 {
    (c[0] as f32 * 0.299 + c[1] as f32 * 0.587 + c[2] as f32 * 0.114) / 255.0
}
/// Another tint is seen sooner than another brightness: green eyes stay green.
fn apart(a: Rgb, b: Rgb) -> i32 {
    let d = |i: usize| a[i] as i32 - b[i] as i32;
    let light = (d(0) * 3 + d(1) * 5 + d(2) * 2) / 10;
    light.pow(2) * 8 + (d(0) - d(1)).pow(2) * 7 + (d(2) - d(1)).pow(2) * 4
}
/// So light that the paper does.
fn is_paper(c: Rgb) -> bool {
    c.iter().all(|v| *v >= 246)
}

/// Means over a square of `2r + 1`, three times: nearly a round blur.
fn blur(v: &[f32], w: usize, h: usize, r: usize) -> Vec<f32> {
    if r == 0 {
        return v.to_vec();
    }
    let run = |from: &[f32], to: &mut [f32], n: usize, step: usize, lines: usize, next: usize| {
        for l in 0..lines {
            let at = |i: i64| from[l * next + (i.clamp(0, n as i64 - 1) as usize) * step];
            let mut sum: f32 = (-(r as i64)..=r as i64).map(at).sum();
            for i in 0..n {
                to[l * next + i * step] = sum / (2 * r + 1) as f32;
                sum += at(i as i64 + r as i64 + 1) - at(i as i64 - r as i64);
            }
        }
    };
    let (mut a, mut b) = (v.to_vec(), vec![0.0; v.len()]);
    for _ in 0..3 {
        run(&a, &mut b, w, 1, h, w);
        run(&b, &mut a, h, w, w, 1);
    }
    a
}

impl Pic {
    pub fn new(w: usize, h: usize, px: Vec<Rgb>) -> Pic {
        Pic { w, h, px }
    }
    /// Each new pixel is the mean of those it stands for.
    pub fn scaled(&self, w: usize, h: usize) -> Pic {
        let (w, h) = (w.max(1), h.max(1));
        let edge = |i: usize, n: usize, of: usize| (i as f64 * of as f64 / n as f64, (i + 1) as f64 * of as f64 / n as f64);
        let mean = |(a, b): (f64, f64), of: usize, at: &dyn Fn(usize) -> [f32; 3]| {
            let (mut sum, mut all) = ([0f64; 3], 0.0);
            for k in a as usize..(b.ceil() as usize).min(of) {
                let part = (b.min(k as f64 + 1.0) - a.max(k as f64)).max(0.0);
                let c = at(k);
                (0..3).for_each(|i| sum[i] += c[i] as f64 * part);
                all += part;
            }
            sum.map(|s| (s / all.max(1e-9)) as f32)
        };
        // First across, then down.
        let mut half = vec![[0f32; 3]; w * self.h];
        for y in 0..self.h {
            for x in 0..w {
                half[y * w + x] = mean(edge(x, w, self.w), self.w, &|k| self.px[y * self.w + k].map(|v| v as f32));
            }
        }
        let px = (0..w * h).map(|i| mean(edge(i / w, h, self.h), self.h, &|k| half[k * w + i % w]).map(|v| v.round() as u8)).collect();
        Pic { w, h, px }
    }
    pub fn blurred(&self, r: usize) -> Pic {
        let c = [0, 1, 2].map(|c| blur(&self.px.iter().map(|p| p[c] as f32).collect::<Vec<_>>(), self.w, self.h, r));
        Pic { w: self.w, h: self.h, px: (0..self.px.len()).map(|i| [0, 1, 2].map(|k| c[k][i].round() as u8)).collect() }
    }
    pub fn greys(&self) -> Vec<f32> {
        self.px.iter().map(|p| grey(*p)).collect()
    }
}

/// The `n` colours that stand for all of them best; the first is the paper.
fn palette(pic: &Pic, n: usize) -> Vec<Rgb> {
    let small = pic.scaled(pic.w.min(110), pic.h.min(110));
    let mut all: Vec<Rgb> = vec![[255; 3]];
    let near = |all: &[Rgb], p: Rgb| all.iter().enumerate().map(|(i, c)| (apart(p, *c), i)).min().unwrap_or((0, 0));
    while all.len() < n {
        // Each new one is where the ones so far fit worst.
        let Some((d, p)) = small.px.iter().map(|p| (near(&all, *p).0, *p)).max_by_key(|x| x.0) else { break };
        if d < 150 {
            break;
        }
        all.push(p);
        // Moved to the middle of what they stand for.
        for _ in 0..3 {
            let mut sum = vec![([0u32; 3], 0u32); all.len()];
            for p in &small.px {
                let s = &mut sum[near(&all, *p).1];
                (0..3).for_each(|c| s.0[c] += p[c] as u32);
                s.1 += 1;
            }
            for (i, (s, k)) in sum.iter().enumerate().skip(1).filter(|(_, s)| s.1 > 0) {
                all[i] = s.map(|v| (v / k) as u8);
            }
        }
    }
    all
}
fn nearest(palette: &[Rgb], c: Rgb) -> usize {
    if is_paper(c) {
        return 0;
    }
    palette.iter().enumerate().min_by_key(|(_, p)| apart(c, **p)).map_or(0, |x| x.0)
}

/// As dots: the whole picture in very large ones first (`plan`), which takes a small part of the time; then twice smaller ones where it is still farthest off
/// (`finer`). So it is whole whenever the time is up, also on a computer that became much slower than it was.
pub struct Dots {
    pub plan: Plan,
    /// How large the dots of each pen are.
    cells: [f64; 3],
}
/// The colour of each cell, in rows; those of the same colour next to each other in one go. `needs`: how much a cell gains by it; what gains nothing is
/// left out. With how much each stroke gains for each movement.
fn runs(is: &[usize], (gw, gh): (usize, usize), pic: &Pic, pen: usize, needs: &dyn Fn(usize) -> i32) -> Vec<(f32, Stroke)> {
    let at = |i: usize, n: usize, of: usize| (((i as f64 + 0.5) * of as f64 / n as f64) as i32).min(of as i32 - 1);
    let mut out = Vec::new();
    for y in 0..gh {
        let mut x = 0;
        while x < gw {
            let (from, c) = (x, is[y * gw + x]);
            while x < gw && is[y * gw + x] == c {
                x += 1;
            }
            let gains = |x: &usize| needs(y * gw + x);
            let Some(a) = (from..x).find(|x| gains(x) > 0) else { continue };
            let b = (a..x).rev().find(|x| gains(x) > 0).unwrap_or(a);
            let (l, r, py) = (at(a, gw, pic.w), at(b, gw, pic.w), at(y, gh, pic.h));
            let points = if a == b { vec![(l, py)] } else { vec![(l, py), (r, py)] };
            out.push(((a..=b).map(|x| gains(&x) as f32).sum::<f32>() / (points.len() + 2) as f32, Stroke { colour: c, pen: Some(pen), points }));
        }
    }
    out
}
/// A few rows at a time, colour by colour.
fn by_colour(strokes: &mut [Stroke], band: i32) {
    strokes.sort_by_key(|s| (s.points[0].1 / band.max(1), s.colour, s.points[0].1));
}
/// As small as `most` movements allow, a third of them for the large ones.
pub fn dots(pic: &Pic, most: usize) -> Dots {
    let palette = palette(pic, 30);
    let grid = |cell: f64| ((pic.w as f64 / cell).ceil() as usize, (pic.h as f64 / cell).ceil() as usize);
    let smallest = |least: f64, most: usize, strokes: &dyn Fn(f64) -> Vec<Stroke>| {
        let (mut low, mut high) = (least, 60.0);
        while high - low > 0.1 {
            let mid = (low + high) / 2.0;
            if cost(&strokes(mid)) <= most { high = mid } else { low = mid }
        }
        high
    };
    let large = |cell: f64| {
        let (gw, gh) = grid(cell);
        let is: Vec<usize> = pic.scaled(gw, gh).px.iter().map(|c| nearest(&palette, *c)).collect();
        let mut out: Vec<Stroke> = runs(&is, (gw, gh), pic, 0, &|k| (is[k] > 0) as i32).into_iter().map(|r| r.1).collect();
        by_colour(&mut out, (cell * 6.0) as i32);
        out
    };
    let big = smallest(4.0, most * 3 / 10, &large);
    let left = most.saturating_sub(cost(&large(big)));
    let strokes = large(big * 3.0);
    // What the paper will look like then.
    let seen = { let (gw, gh) = grid(big); let g = pic.scaled(gw, gh); Pic::new(pic.w, pic.h, (0..pic.w * pic.h).map(|k| palette[nearest(&palette, g.px[(k / pic.w) * gh / pic.h * gw + (k % pic.w) * gw / pic.w])]).collect()) };
    let mut d = Dots { plan: Plan { palette: palette.clone(), pens: Vec::new(), ink: Ink::Smooth, strokes }, cells: [big * 3.0, big, 2.0] };
    d.cells[2] = smallest(2.0, left, &|cell| Dots { plan: Plan { palette: palette.clone(), ..Default::default() }, cells: [cell; 3] }.finer(pic, &seen, 2));
    d.plan.pens = d.cells.map(|c| (c * 1.3).round().max(1.0) as i32).to_vec();
    d
}
impl Dots {
    /// The dots of this pen for what `seen` (the paper as it is now) does not show yet, those that change most first.
    pub fn finer(&self, pic: &Pic, seen: &Pic, pen: usize) -> Vec<Stroke> {
        let cell = self.cells[pen];
        let (gw, gh) = ((pic.w as f64 / cell).ceil() as usize, (pic.h as f64 / cell).ceil() as usize);
        let (want, is, palette) = (pic.scaled(gw, gh), seen.scaled(gw, gh), &self.plan.palette);
        let to: Vec<usize> = want.px.iter().map(|c| nearest(palette, *c)).collect();
        let gains: Vec<i32> = (0..gw * gh).map(|k| { let by = apart(want.px[k], is.px[k]) - apart(want.px[k], palette[to[k]]); if by > 300 { by } else { 0 } }).collect();
        let mut all = runs(&to, (gw, gh), pic, pen, &|k| gains[k]);
        all.sort_by(|a, b| b.0.total_cmp(&a.0));
        let mut out: Vec<Stroke> = all.into_iter().map(|a| a.1).collect();
        let part = out.len().div_ceil(6).max(1);
        out.chunks_mut(part).for_each(|c| by_colour(c, (cell * 8.0) as i32));
        out
    }
}

/// Points that lie on the line between others are left out.
fn simpler(p: &[(i32, i32)], by: f32) -> Vec<(i32, i32)> {
    if p.len() < 3 {
        return p.to_vec();
    }
    let mut keep = vec![false; p.len()];
    (keep[0], keep[p.len() - 1]) = (true, true);
    let mut todo = vec![(0, p.len() - 1)];
    while let Some((a, b)) = todo.pop() {
        let (dx, dy) = ((p[b].0 - p[a].0) as f32, (p[b].1 - p[a].1) as f32);
        let long = dx.hypot(dy);
        let off = |q: (i32, i32)| {
            let (x, y) = ((q.0 - p[a].0) as f32, (q.1 - p[a].1) as f32);
            if long < 0.5 { x.hypot(y) } else { (x * dy - y * dx).abs() / long }
        };
        if let Some((k, d)) = (a + 1..b).map(|k| (k, off(p[k]))).max_by(|x, y| x.1.total_cmp(&y.1)) {
            if d > by {
                keep[k] = true;
                todo.extend([(a, k), (k, b)]);
            }
        }
    }
    p.iter().zip(keep).filter(|(_, k)| *k).map(|(q, _)| *q).collect()
}

/// What hangs together: the number of each pixel's part, and for each part its value and its size.
fn parts<T: PartialEq + Copy>(v: &[T], w: usize) -> (Vec<u32>, Vec<(T, usize)>) {
    let (mut of, mut all) = (vec![u32::MAX; v.len()], Vec::new());
    for start in 0..v.len() {
        if of[start] != u32::MAX {
            continue;
        }
        let (id, mut n, mut todo) = (all.len() as u32, 0, vec![start]);
        of[start] = id;
        while let Some(k) = todo.pop() {
            n += 1;
            let x = k % w;
            for m in [(x > 0).then(|| k - 1), (x + 1 < w).then_some(k + 1), k.checked_sub(w), Some(k + w).filter(|m| *m < v.len())].into_iter().flatten() {
                if of[m] == u32::MAX && v[m] == v[start] {
                    of[m] = id;
                    todo.push(m);
                }
            }
        }
        all.push((v[start], n));
    }
    (of, all)
}

/// Areas of one colour each, hardly one smaller than `least`.
fn areas(pic: &Pic, palette: &[Rgb], least: usize) -> Vec<usize> {
    let (w, h) = (pic.w, pic.h);
    let mut is: Vec<usize> = pic.px.iter().map(|c| nearest(palette, *c)).collect();
    for _ in 0..10 {
        let (of, all) = parts(&is, w);
        if all.iter().all(|a| a.1 >= least) {
            break;
        }
        // A small one becomes what is around it most.
        let mut around: Vec<Vec<(usize, u32)>> = vec![Vec::new(); all.len()];
        let mut meets = |a: usize, b: usize| {
            if of[a] != of[b] && all[of[a] as usize].1 < least {
                // Rather one that stays: two small ones would only change places.
                let more = if all[of[b] as usize].1 >= least { 8 } else { 1 };
                let list = &mut around[of[a] as usize];
                match list.iter_mut().find(|x| x.0 == is[b]) {
                    Some(x) => x.1 += more,
                    None => list.push((is[b], more)),
                }
            }
        };
        for k in 0..w * h {
            for m in [(k % w + 1 < w).then_some(k + 1), Some(k + w).filter(|m| *m < w * h)].into_iter().flatten() {
                meets(k, m);
                meets(m, k);
            }
        }
        let becomes: Vec<Option<usize>> = around.iter().map(|l| l.iter().max_by_key(|x| x.1).map(|x| x.0)).collect();
        for (k, id) in of.iter().enumerate() {
            if let Some(c) = becomes[*id as usize] {
                is[k] = c;
            }
        }
    }
    is
}

/// The pixels at the inside of each edge of every area, once around, for all areas that are not paper.
fn edges(is: &[usize], w: usize, h: usize) -> Vec<(usize, Vec<(i32, i32)>)> {
    let (of, _) = parts(is, w);
    let id = |x: i32, y: i32| if x < 0 || y < 0 || x >= w as i32 || y >= h as i32 { u32::MAX } else { of[y as usize * w + x as usize] };
    let mut seen = vec![false; w * h];
    let mut out = Vec::new();
    for k in 0..w * h {
        let (x, y, me) = ((k % w) as i32, (k / w) as i32, of[k]);
        if is[k] == 0 || seen[k] || id(x, y - 1) == me {
            continue;
        }
        // Along the edge with the area at the right hand: (0) to the right above it, (1) down, (2) to the left, (3) up.
        let (mut px, mut py, mut d) = (x, y, 0);
        let mut line = Vec::new();
        loop {
            if d == 0 {
                seen[py as usize * w + px as usize] = true;
            }
            if line.last() != Some(&(px, py)) {
                line.push((px, py));
            }
            let (fx, fy) = [(1, 0), (0, 1), (-1, 0), (0, -1)][d];
            let (lx, ly) = [(0, -1), (1, 0), (0, 1), (-1, 0)][d];
            if id(px + fx, py + fy) != me {
                d = (d + 1) % 4;
            } else if id(px + fx + lx, py + fy + ly) == me {
                (px, py, d) = (px + fx + lx, py + fy + ly, (d + 3) % 4);
            } else {
                (px, py) = (px + fx, py + fy);
            }
            if (px, py, d) == (x, y, 0) || line.len() > 4 * w * h {
                break;
            }
        }
        line.push(line[0]);
        out.push((is[k], line));
    }
    out
}

pub struct Areas {
    pub plan: Plan,
    /// Which colour each pixel is to have.
    is: Vec<usize>,
}
/// First the outlines of all areas, each closed and in its own colour; what is left of the movements is for `fills` and `touches`.
pub fn outlines(pic: &Pic, most: usize) -> Areas {
    let mut calm = pic.blurred(1);
    let palette = palette(&calm, 22);
    let (mut least, mut round) = (12, 0);
    loop {
        // Fur and leaves have too many edges for the time: then it looks from farther away.
        round += 1;
        if round % 3 == 0 {
            calm = calm.blurred(1);
        }
        let is = areas(&calm, &palette, least);
        let mut lines: Vec<Stroke> = edges(&is, pic.w, pic.h).into_iter().map(|(c, l)| Stroke { colour: c, pen: Some(0), points: simpler(&l, 1.0) }).collect();
        // A click for each area and what the lines cut off.
        if cost(&lines) + lines.len() * 5 <= most * 7 / 10 || round > 14 {
            // The large ones first, so that he sees early what it becomes.
            let long = |s: &Stroke| s.points.windows(2).map(|p| (p[0].0 - p[1].0).abs() + (p[0].1 - p[1].1).abs()).sum::<i32>();
            lines.sort_by_key(|s| std::cmp::Reverse((long(s) as u32).max(1).ilog2()));
            lines.chunks_mut(40).for_each(|c| c.sort_by_key(|s| s.colour));
            return Areas { plan: Plan { palette, pens: vec![3, 4], ink: Ink::Flat, strokes: lines }, is };
        }
        least = least * 4 / 3 + 2;
    }
}
impl Areas {
    /// A click into each white field that `seen` (the paper as it is now) shows, in the colour most of it should have.
    pub fn fills(&self, seen: &Pic) -> Vec<Stroke> {
        let (w, n) = (seen.w, seen.w * seen.h);
        let white: Vec<bool> = seen.px.iter().map(|c| c.iter().all(|v| *v >= 252)).collect();
        let (of, all) = parts(&white, w);
        let mut votes: Vec<Vec<u32>> = all.iter().map(|a| if a.0 { vec![0; self.plan.palette.len()] } else { Vec::new() }).collect();
        // How far each white pixel is from a line: the click goes into the middle.
        let mut far = vec![0u16; n];
        for k in (0..n).filter(|k| white[*k]) {
            votes[of[k] as usize][self.is[k]] += 1;
            let (left, up) = (if k % w > 0 { far[k - 1] } else { 0 }, if k >= w { far[k - w] } else { 0 });
            far[k] = left.min(up).saturating_add(1);
        }
        let mut best: Vec<(u16, usize)> = vec![(0, 0); all.len()];
        for k in (0..n).rev().filter(|k| white[*k]) {
            let (right, down) = (if k % w + 1 < w { far[k + 1] } else { 0 }, if k + w < n { far[k + w] } else { 0 });
            far[k] = far[k].min(right.min(down).saturating_add(1));
            let b = &mut best[of[k] as usize];
            if far[k] > b.0 {
                *b = (far[k], k);
            }
        }
        let mut out: Vec<(usize, Stroke)> = all.iter().enumerate().filter(|(_, a)| a.0).filter_map(|(i, a)| {
            let c = votes[i].iter().enumerate().max_by_key(|v| v.1)?.0;
            let k = best[i].1;
            // Single pixels between two lines are touched with the pen: that takes its neighbours, too.
            (c > 0).then(|| (a.1, Stroke { colour: c, pen: if a.1 >= 6 { None } else { Some(0) }, points: vec![((k % w) as i32, (k / w) as i32)] }))
        }).collect();
        out.sort_by_key(|o| std::cmp::Reverse(o.0));
        out.chunks_mut(80).for_each(|c| c.sort_by_key(|s| (s.1.pen, s.1.colour)));
        out.into_iter().map(|o| o.1).collect()
    }
    /// Where `seen` is still farthest from the picture, a dot each, as many as there are movements for.
    pub fn touches(&self, pic: &Pic, seen: &Pic, most: usize) -> Vec<Stroke> {
        const CELL: usize = 4;
        let (gw, gh) = (pic.w / CELL, pic.h / CELL);
        let (want, is, palette) = (pic.scaled(gw, gh), seen.scaled(gw, gh), &self.plan.palette);
        let better = |k: usize| apart(want.px[k], is.px[k]) - apart(want.px[k], palette[nearest(palette, want.px[k])]);
        let mut worst: Vec<(i32, usize)> = (0..gw * gh).map(|k| (better(k), k)).filter(|x| x.0 > 900).collect();
        worst.sort_by_key(|x| std::cmp::Reverse(x.0));
        worst.truncate(most.saturating_sub(120) / 3);
        let mut out: Vec<Stroke> = worst.into_iter().map(|(_, k)| Stroke { colour: nearest(palette, want.px[k]), pen: Some(1), points: vec![(((k % gw) * pic.w / gw + CELL / 2) as i32, ((k / gw) * pic.h / gh + CELL / 2) as i32)] }).collect();
        out.sort_by_key(|s| (s.colour, s.points[0].1, s.points[0].0));
        out
    }
}

/// Its greys over all of the paper's: a flat picture gets contrast. And how much it had by itself (0 to 1).
pub fn stretched(g: &[f32]) -> (Vec<f32>, f32) {
    let mut v: Vec<f32> = g.iter().step_by((g.len() / 5000).max(1)).copied().collect();
    v.sort_by(f32::total_cmp);
    let at = |p: f32| v.get(((v.len() - 1) as f32 * p) as usize).copied().unwrap_or(0.0);
    let (a, b) = (at(0.02), at(0.98));
    // The lightest becomes the paper. Never more than three times: else only noise is drawn.
    let by = (1.0 / (b - a).max(0.02)).min(3.0);
    (g.iter().map(|v| (1.0 - (b - v) * by).clamp(0.0, 1.0)).collect(), b - a)
}

/// How steep the grey is at each pixel, and in which direction.
fn slopes(g: &[f32], w: usize, h: usize) -> Vec<(f32, f32, f32)> {
    let at = |x: i64, y: i64| g[y.clamp(0, h as i64 - 1) as usize * w + x.clamp(0, w as i64 - 1) as usize];
    (0..(w * h) as i64).map(|k| {
        let (x, y) = (k % w as i64, k / w as i64);
        let gx = at(x + 1, y - 1) + 2.0 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2.0 * at(x - 1, y) - at(x - 1, y + 1);
        let gy = at(x - 1, y + 1) + 2.0 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2.0 * at(x, y - 1) - at(x + 1, y - 1);
        (gx.hypot(gy), gx, gy)
    }).collect()
}
/// Lines along the steepest places, the most telling first: how much each says, and its points.
fn contours(pic: &Pic, g: &[f32], r: usize) -> Vec<(f32, Vec<(i32, i32)>)> {
    let (w, h) = (pic.w, pic.h);
    let mut s = slopes(&blur(g, w, h, r), w, h);
    // Also where only the colour changes: a red apple before dark green.
    for c in 0..3 {
        let (one, _) = stretched(&pic.px.iter().map(|p| p[c] as f32 / 255.0).collect::<Vec<_>>());
        for (a, b) in s.iter_mut().zip(slopes(&blur(&one, w, h, r), w, h)) {
            if b.0 > a.0 {
                *a = b;
            }
        }
    }
    // Only the top of each slope.
    let top: Vec<f32> = (0..w * h).map(|k| {
        let (x, y) = (k % w, k / w);
        if x == 0 || y == 0 || x + 1 == w || y + 1 == h {
            return 0.0;
        }
        let (m, gx, gy) = s[k];
        let (a, b) = if gx.abs() > 2.4 * gy.abs() { (k - 1, k + 1) } else if gy.abs() > 2.4 * gx.abs() { (k - w, k + w) } else if gx * gy > 0.0 { (k - w - 1, k + w + 1) } else { (k - w + 1, k + w - 1) };
        if m >= s[a].0 && m > s[b].0 { m } else { 0.0 }
    }).collect();
    let mut all: Vec<f32> = top.iter().copied().filter(|m| *m > 0.02).collect();
    all.sort_by(f32::total_cmp);
    let at = |p: f32| all.get((all.len() as f32 * p) as usize).copied().unwrap_or(1.0);
    let (high, low) = (at(0.75).max(0.05), at(0.45).max(0.03));
    let around = |k: usize| { let w = w as i64; [1, w, -1, -w, 1 + w, w - 1, -1 - w, 1 - w].map(|d| (k as i64 + d) as usize) };
    let mut used = vec![false; w * h];
    let mut out = Vec::new();
    let mut starts: Vec<usize> = (0..w * h).filter(|k| top[*k] >= high).collect();
    starts.sort_by(|a, b| top[*b].total_cmp(&top[*a]));
    for start in starts {
        if used[start] {
            continue;
        }
        used[start] = true;
        let mut sides = [Vec::new(), Vec::new()];
        for side in &mut sides {
            let mut k = start;
            // What has a top is never at the edge of the picture: all its neighbours are there.
            while let Some(m) = around(k).into_iter().filter(|m| !used[*m] && top[*m] >= low).max_by(|a, b| top[*a].total_cmp(&top[*b])) {
                // The ones beside it belong to the same line.
                around(k)[..4].iter().for_each(|q| used[*q] = true);
                used[m] = true;
                side.push(m);
                k = m;
            }
        }
        let [mut back, on] = sides;
        back.reverse();
        let line: Vec<usize> = back.into_iter().chain([start]).chain(on).collect();
        if line.len() >= 8 {
            out.push((line.iter().map(|k| top[*k]).sum::<f32>(), line.iter().map(|k| ((k % w) as i32, (k / w) as i32)).collect()));
        }
    }
    out.sort_by(|a, b| b.0.total_cmp(&a.0));
    out
}

/// The paper, and a pencil held lightly, normally and firmly.
const LEADS: [Rgb; 4] = [[255; 3], [150, 150, 156], [98, 98, 106], [44, 44, 50]];
/// How light a pencil draws a colour: a strong one is lighter than its grey, as with a red filter before a camera. Else a red apple is as dark as its shadow.
fn for_eyes(c: Rgb) -> f32 {
    grey(c) * 0.4 + *c.iter().max().unwrap_or(&0) as f32 / 255.0 * 0.6
}
/// What a pencil makes of the greys: dark parts get some of the difference to what is around them, else all in them is lost; and no part becomes black.
fn for_pencil(pic: &Pic) -> Vec<f32> {
    let (w, h) = (pic.w, pic.h);
    let (g, _) = stretched(&pic.px.iter().map(|c| for_eyes(*c)).collect::<Vec<_>>());
    let around = blur(&g, w, h, (w.max(h) / 24).max(4));
    g.iter().zip(&around).map(|(v, a)| (0.16 + 0.84 * v.powf(0.72) + 0.75 * (v - a)).clamp(0.12, 1.0)).collect()
}
/// A pencil sketch: the main contours, the long and strong ones first and firmer; then `hatching`.
pub fn sketch(pic: &Pic, most: usize, k: f64) -> Plan {
    let (w, h) = (pic.w, pic.h);
    let g = for_pencil(pic);
    let size = w.max(h) as f64;
    // The last three are for the hatching.
    let pens = [1.0, 1.5, 2.2].map(|p| (p * k * 0.8).round().max(1.0) as i32).into_iter().chain([1, 2, 3]).collect();
    let lines = contours(pic, &g, ((size / 380.0).round() as usize).max(1));
    let strongest = lines.first().map_or(1.0, |l| l.0);
    let mut strokes: Vec<Stroke> = Vec::new();
    let mut used = 0;
    for (says, line) in lines.iter().filter(|l| l.0 > strongest * 0.02 && l.1.len() as f64 > size / 45.0) {
        let points = simpler(line, 0.8);
        used += points.len() + 2;
        if used > most * 30 / 100 {
            break;
        }
        let mean = says / line.len() as f32;
        let (lead, pen) = if *says > strongest * 0.2 && mean > 0.3 { (3, 2) } else if mean > 0.25 { (3, 1) } else if mean > 0.14 { (2, 0) } else { (1, 0) };
        strokes.push(Stroke { colour: lead, pen: Some(pen), points });
    }
    Plan { palette: LEADS.to_vec(), pens, ink: Ink::Pencil, strokes }
}
/// Up to eight layers of lines, crossed and firmer in the dark, as near to each other as `most` movements allow. The paper stays white in the light. It goes
/// over the whole picture four times, each time with a quarter of every layer: so light and dark are right whenever the time is up.
pub fn hatching(pic: &Pic, plan: &Plan, most: usize, seed: u64) -> Vec<Stroke> {
    let (w, h) = (pic.w, pic.h);
    let g = for_pencil(pic);
    // Where there is less time the lines are farther apart and longer, and the pencil is a little blunter.
    let blunt = |gap: f32| (gap * 0.3).round().clamp(1.0, 3.0);
    let hatch = |gap: f32| {
        let soft = blur(&g, w, h, ((gap * 0.4) as usize).max(1));
        let mut dice = Dice::new(seed);
        let far = (w as f32).hypot(h as f32) / 2.0;
        let mut rounds: [Vec<Stroke>; 4] = Default::default();
        // So light the paper is after each layer.
        let mut tone = 1.0f32;
        for (angle, shift, lead) in [(-52.0f32, 0.0, 1), (-52.0, 0.5, 1), (-46.0, 0.25, 2), (38.0, 0.0, 2), (38.0, 0.5, 2), (-49.0, 0.75, 3), (41.0, 0.25, 3), (-8.0, 0.0, 3)] {
            let next = tone * (1.0 - (blunt(gap) / gap).min(0.7) * (1.0 - grey(LEADS[lead])));
            let limit = (tone + next) / 2.0;
            tone = next;
            let (s, c) = angle.to_radians().sin_cos();
            let mut off = -far + shift * gap;
            let (mut turn, mut row_at) = (false, 0);
            while off < far {
                let place = |t: f32| (w as f32 / 2.0 + t * c - off * s, h as f32 / 2.0 + t * s + off * c);
                let dark = |t: f32| { let (x, y) = place(t); x >= 1.0 && y >= 1.0 && x < w as f32 - 1.0 && y < h as f32 - 1.0 && soft[y as usize * w + x as usize] < limit };
                let fit = |p: (f32, f32)| ((p.0 as i32).clamp(0, w as i32 - 1), (p.1 as i32).clamp(0, h as i32 - 1));
                let mut row = Vec::new();
                let mut from: Option<f32> = None;
                let mut t = -far;
                while t <= far {
                    match (from, dark(t)) {
                        (None, true) => from = Some(t),
                        (Some(a), false) => {
                            if t - a >= gap {
                                // A hand does not end each one at the same place.
                                let (p, q) = (fit(place(a + dice.next(3) as f32 - 1.0)), fit(place(t + dice.next(3) as f32 - 1.0)));
                                row.push(if turn { vec![q, p] } else { vec![p, q] });
                            }
                            from = None;
                        }
                        _ => {}
                    }
                    t += 1.0;
                }
                if turn {
                    row.reverse();
                }
                turn = !turn;
                // Those between the ones that are there.
                let round = [0, 2, 1, 3][row_at % 4];
                row_at += 1;
                rounds[round].extend(row.into_iter().map(|points| Stroke { colour: lead, pen: Some(2 + blunt(gap) as usize), points }));
                off += gap;
            }
        }
        rounds.concat()
    };
    let mut gap = plan.pens[0] as f32 * 2.2;
    let mut layers = hatch(gap);
    while cost(&layers) > most && gap < 40.0 {
        gap *= 1.1;
        layers = hatch(gap);
    }
    layers
}

/// How like the picture the drawing is, of 100: its colours, seen from some distance so that dots become areas, where 0 would be the empty paper; and how
/// much of the main contours is where it should be. Both alike: good colours without eyes and mouth are no face.
pub fn likeness(pic: &Pic, drawn: &Pic) -> f64 {
    // As near as he sits to it: steps and missing details count.
    let (a, b) = (pic.blurred(1), drawn.blurred(1));
    let off = |y: &dyn Fn(usize) -> Rgb| a.px.iter().enumerate().map(|(i, c)| c.iter().zip(y(i)).map(|(p, q)| p.abs_diff(q) as f64).sum::<f64>()).sum::<f64>();
    let colours = (100.0 * (1.0 - off(&|i| b.px[i]) / off(&|_| [255; 3]).max(1.0))).max(0.0);
    (colours + same_contours(&a.greys(), &b.greys(), pic.w, pic.h)) / 2.0
}
/// For a sketch, whose colours are no fault: its brightness, and the contours.
pub fn sketch_likeness(pic: &Pic, drawn: &Pic) -> (f64, f64) {
    let (w, h) = (pic.w, pic.h);
    let r = (w.max(h) / 160).max(2);
    let (want, is) = (blur(&for_pencil(pic), w, h, r), blur(&drawn.greys(), w, h, r));
    let empty: f32 = want.iter().map(|v| 1.0 - v).sum::<f32>().max(1.0);
    let bright = 100.0 * (1.0 - want.iter().zip(&is).map(|(a, b)| (a - b).abs()).sum::<f32>() / empty).max(0.0);
    (bright as f64, same_contours(&want, &is, w, h))
}
/// How much of what is drawn (of 100) is where these strokes should have put it, and the other way round, to the pixel beside it: whether the hand drew what
/// was planned, however fine that was.
pub fn as_planned(plan: &Plan, strokes: &[Stroke], seen: &Pic) -> f64 {
    use super::{easel::{Easel, Tool}, Point, Rect};
    let mut e = Easel::new(Rect { x: 0, y: 0, width: seen.w as i32, height: seen.h as i32 }, Rect::default(), plan.palette.clone(), plan.pens.clone(), plan.ink);
    let at = |p: &(i32, i32)| Point { x: p.0, y: p.1 };
    for s in strokes {
        (e.colour, e.tool) = (s.colour, s.pen.map_or(Tool::Bucket, Tool::Pen));
        e.down(at(&s.points[0]));
        s.points[1..].iter().for_each(|p| e.moved(at(p)));
        e.up(at(&s.points[s.points.len() - 1]));
    }
    let (w, h) = (seen.w, seen.h);
    let (want, is): (Vec<f32>, Vec<f32>) = (e.paper.iter().map(|c| grey(*c)).collect(), seen.greys());
    // As dark in the other one, there or right beside it.
    let there = |of: &[f32], k: usize, v: f32| {
        let (x, y) = (k % w, k / w);
        (y.saturating_sub(1)..=(y + 1).min(h - 1)).any(|y| (x.saturating_sub(1)..=(x + 1).min(w - 1)).any(|x| (of[y * w + x] - v).abs() < 0.15))
    };
    let (mut drawn, mut right) = (0usize, 0usize);
    for (a, b) in [(&want, &is), (&is, &want)] {
        for (k, v) in a.iter().enumerate().filter(|v| *v.1 < 0.9) {
            (drawn, right) = (drawn + 1, right + there(b, k, *v) as usize);
        }
    }
    100.0 * right as f64 / drawn.max(1) as f64
}
/// How much of where the first one is steep is as steep there in the other, and in the same direction.
fn same_contours(want: &[f32], is: &[f32], w: usize, h: usize) -> f64 {
    let (a, b) = (slopes(want, w, h), slopes(is, w, h));
    let mut steep: Vec<f32> = a.iter().map(|s| s.0).collect();
    steep.sort_by(f32::total_cmp);
    let main = steep[(steep.len() - 1) * 93 / 100].max(0.01);
    let (mut of, mut there) = (0usize, 0usize);
    for (m, n) in a.iter().zip(&b).filter(|(m, _)| m.0 >= main) {
        of += 1;
        there += (n.0 >= m.0 * 0.5 && (m.1 * n.1 + m.2 * n.2) / (m.0 * n.0).max(1e-6) > 0.8) as usize;
    }
    // Without any contour there is none to miss.
    if of == 0 { 100.0 } else { 100.0 * there as f64 / of as f64 }
}

/// The drawing in pale grey, and in red where it is off.
pub fn differences(pic: &Pic, drawn: &Pic, pencil: bool) -> Pic {
    let (w, h) = (pic.w, pic.h);
    let r = (w.max(h) / 200).max(2);
    let off: Vec<f32> = if pencil {
        blur(&for_pencil(pic), w, h, r).iter().zip(blur(&drawn.greys(), w, h, r)).map(|(a, b)| (a - b).abs()).collect()
    } else {
        let (a, b) = (pic.blurred(r), drawn.blurred(r));
        a.px.iter().zip(&b.px).map(|(a, b)| a.iter().zip(b).map(|(p, q)| p.abs_diff(*q) as f32).sum::<f32>() / 765.0).collect()
    };
    let px = off.iter().zip(&drawn.px).map(|(d, c)| {
        let pale = 170.0 + grey(*c) * 80.0;
        // From a tenth on it is seen.
        let red = ((d - 0.08) / 0.2).clamp(0.0, 1.0);
        [pale + (225.0 - pale) * red, pale + (40.0 - pale) * red, pale + (40.0 - pale) * red].map(|v| v as u8)
    }).collect();
    Pic { w, h, px }
}

/// A part of one of these that shows something, by chance: which one, and where.
pub fn telling(all: &[Pic], seed: u64) -> (usize, super::Rect) {
    let mut dice = Dice::new(seed);
    let mut best = (-1.0f32, 0, super::Rect::default());
    for _ in 0..60 {
        let i = dice.next(all.len() as i32) as usize;
        let p = &all[i];
        let w = (p.w as i32 / 4 + dice.next(p.w as i32 / 4 + 1)).max(1);
        let h = (w * (55 + dice.next(35)) / 100).clamp(1, p.h as i32);
        let r = super::Rect { x: dice.next(p.w as i32 - w + 1), y: dice.next(p.h as i32 - h + 1), width: w, height: h };
        let g: Vec<f32> = (0..w * h).map(|k| grey(p.px[((r.y + k / w) * p.w as i32 + r.x + k % w) as usize])).collect();
        let mean = g.iter().sum::<f32>() / g.len() as f32;
        let wide = g.iter().map(|v| (v - mean).powi(2)).sum::<f32>() / g.len() as f32;
        if wide > best.0 {
            best = (wide, i, r);
        }
    }
    (best.1, best.2)
}

#[cfg(test)]
mod tests {
    use super::super::easel::{Easel, Tool};
    use super::super::{Point, Rect};
    use super::*;

    fn painted(e: &mut Easel, strokes: &[Stroke]) {
        for s in strokes {
            e.colour = s.colour;
            e.tool = s.pen.map_or(Tool::Bucket, Tool::Pen);
            let p = |q: &(i32, i32)| Point { x: q.0, y: q.1 };
            e.down(p(&s.points[0]));
            s.points[1..].iter().for_each(|q| e.moved(p(q)));
            e.up(p(s.points.last().unwrap()));
        }
    }
    fn easel(p: &Plan, pic: &Pic) -> Easel {
        Easel::new(Rect { x: 0, y: 0, width: pic.w as i32, height: pic.h as i32 }, Rect::default(), p.palette.clone(), p.pens.clone(), p.ink)
    }
    fn seen(e: &Easel) -> Pic {
        Pic::new(e.board.width as usize, e.board.height as usize, e.paper.clone())
    }
    /// All three, as they look in the end, and what each cost.
    fn all(pic: &Pic, most: usize, k: f64) -> [(Pic, usize); 3] {
        let p = dots(pic, most);
        let mut a = easel(&p.plan, pic);
        painted(&mut a, &p.plan.strokes);
        let mut first = cost(&p.plan.strokes);
        for pen in [1, 2] {
            let finer = p.finer(pic, &seen(&a), pen);
            painted(&mut a, &finer);
            first += cost(&finer);
        }
        let o = outlines(pic, most);
        let mut b = easel(&o.plan, pic);
        painted(&mut b, &o.plan.strokes);
        let fills = o.fills(&seen(&b));
        painted(&mut b, &fills);
        let mut spent = cost(&o.plan.strokes) + cost(&fills);
        let touches = o.touches(pic, &seen(&b), most.saturating_sub(spent));
        painted(&mut b, &touches);
        spent += cost(&touches);
        let s = sketch(pic, most, k);
        let layers = hatching(pic, &s, most.saturating_sub(cost(&s.strokes)), 7);
        let mut c = easel(&s, pic);
        painted(&mut c, &s.strokes);
        painted(&mut c, &layers);
        [(seen(&a), first), (seen(&b), spent), (seen(&c), cost(&s.strokes) + cost(&layers))]
    }

    #[test]
    fn a_small_error_is_marked_where_it_is_and_a_part_that_shows_something_is_found() {
        let at = |k: usize| (k % 200, k / 200);
        let pic = Pic::new(200, 120, (0..24_000).map(|k| if at(k).0 < 100 { [240; 3] } else { [40, 90, 160] }).collect());
        let mut other = pic.clone();
        (0..24_000).filter(|k| at(*k).0 > 140 && at(*k).0 < 170 && at(*k).1 > 40 && at(*k).1 < 80).for_each(|k| other.px[k] = [255; 3]);
        let d = differences(&pic, &other, false);
        let red = |x: usize, y: usize| { let c = d.px[y * 200 + x]; c[0] as i32 - c[1] as i32 > 80 };
        assert!(red(155, 60) && !red(30, 60) && !red(110, 20));
        assert!(likeness(&pic, &pic) > 99.0 && likeness(&pic, &other) < likeness(&pic, &pic) - 1.0 && likeness(&pic, &Pic::new(200, 120, vec![[255; 3]; 24_000])) < 1.0, "{} {}", likeness(&pic, &other), likeness(&pic, &Pic::new(200, 120, vec![[255; 3]; 24_000])));
        let flat = Pic::new(200, 120, vec![[255; 3]; 24_000]);
        let (i, r) = telling(&[flat, pic], 5);
        assert!(i == 1 && r.x < 100 && r.x + r.width > 100, "{i} {r:?}");
    }

    /// `PKM_ART=folder`: each picture in it (png) as the three drawings, to be looked at.
    #[test]
    fn to_be_looked_at() {
        let Ok(dir) = std::env::var("PKM_ART") else { return };
        let most = std::env::var("PKM_ART_MOST").ok().and_then(|v| v.parse().ok()).unwrap_or(30_000);
        for f in std::fs::read_dir(&dir).unwrap().flatten().map(|f| f.path()).filter(|p| p.extension().is_some_and(|e| e == "png") && !p.to_string_lossy().contains("--")) {
            let mut r = png::Decoder::new(std::io::BufReader::new(std::fs::File::open(&f).unwrap())).read_info().unwrap();
            let mut buf = vec![0; r.output_buffer_size()];
            let i = r.next_frame(&mut buf).unwrap();
            let pic = Pic::new(i.width as usize, i.height as usize, buf[..i.buffer_size()].chunks(3).map(|c| [c[0], c[1], c[2]]).collect());
            let k = (900.0 / pic.w as f64).min(700.0 / pic.h as f64);
            let pic = pic.scaled((pic.w as f64 * k) as usize, (pic.h as f64 * k) as usize);
            let began = std::time::Instant::now();
            let [a, b, c] = all(&pic, most, 1.5);
            let (bright, lines) = sketch_likeness(&pic, &c.0);
            eprintln!("LOOK {} {}x{}: dots {:.0} % ({}), outlines {:.0} % ({}), sketch {bright:.0} % / {lines:.0} % ({}), {:?}", f.file_stem().unwrap().to_string_lossy(), pic.w, pic.h, likeness(&pic, &a.0), a.1, likeness(&pic, &b.0), b.1, c.1, began.elapsed());
            let (w, h) = (pic.w, pic.h);
            let mut sheet = vec![200u8; (w * 2 + 10) * (h * 2 + 10) * 3];
            for (n, p) in [&pic, &a.0, &b.0, &c.0].into_iter().enumerate() {
                for (k, c) in p.px.iter().enumerate() {
                    let at = ((n / 2 * (h + 10) + k / w) * (w * 2 + 10) + n % 2 * (w + 10) + k % w) * 3;
                    sheet[at..at + 3].copy_from_slice(c);
                }
            }
            let out = std::fs::File::create(f.with_file_name(format!("{}--all.png", f.file_stem().unwrap().to_string_lossy()))).unwrap();
            let mut e = png::Encoder::new(out, (w * 2 + 10) as u32, (h * 2 + 10) as u32);
            e.set_color(png::ColorType::Rgb);
            e.write_header().unwrap().write_image_data(&sheet).unwrap();
        }
    }
}
