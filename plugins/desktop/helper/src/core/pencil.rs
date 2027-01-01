//! How a pencil sees a picture (art.rs draws with it): the tones after the picture was made as clear as it can be, the lines round things as thin lines of
//! their own, and shading that goes back and forth without lifting, which is many times as quick as single lines.

use super::art::Pic;

/// How large everything is, from a paper 540 high.
pub fn scale(w: usize, h: usize) -> f32 {
    (w.min(h) as f32 / 540.0).max(0.6)
}

fn soft(a: &[f32], w: usize, h: usize, sigma: f32) -> Vec<f32> {
    let r = (sigma * 3.0).ceil() as i32;
    let k: Vec<f32> = (-r..=r).map(|i| (-(i * i) as f32 / (2.0 * sigma * sigma)).exp()).collect();
    let sum: f32 = k.iter().sum();
    let pass = |a: &[f32], dx: i32, dy: i32| -> Vec<f32> { (0..w * h).map(|i| { let (x, y) = ((i % w) as i32, (i / w) as i32); k.iter().enumerate().map(|(n, v)| { let n = n as i32 - r; v * a[(y + n * dy).clamp(0, h as i32 - 1) as usize * w + (x + n * dx).clamp(0, w as i32 - 1) as usize] }).sum::<f32>() / sum }).collect() };
    pass(&pass(a, 1, 0), 0, 1)
}

/// Each part of the picture gets the greys it needs (histograms of `n` by `n` tiles, none of their steps more than `most` times the mean, blended into each other).
fn clear(g: &[f32], w: usize, h: usize, n: usize, most: f32) -> Vec<f32> {
    const B: usize = 64;
    let maps: Vec<[f32; B]> = (0..n * n).map(|t| {
        let (x0, x1, y0, y1) = (t % n * w / n, (t % n + 1) * w / n, t / n * h / n, (t / n + 1) * h / n);
        let mut c = [0f32; B];
        for y in y0..y1 { for x in x0..x1 { c[((g[y * w + x] * B as f32) as usize).min(B - 1)] += 1.0; } }
        let all = ((x1 - x0) * (y1 - y0)).max(1) as f32;
        let limit = most * all / B as f32;
        let over: f32 = c.iter().map(|v| (v - limit).max(0.0)).sum();
        let mut sum = 0.0;
        c.map(|v| { sum += v.min(limit) + over / B as f32; sum / all })
    }).collect();
    (0..w * h).map(|i| {
        let at = |v: usize, size: usize| { let p = ((v as f32 + 0.5) * n as f32 / size as f32 - 0.5).clamp(0.0, n as f32 - 1.0); let a = p as usize; (a, (a + 1).min(n - 1), p - a as f32) };
        let ((xa, xb, fx), (ya, yb, fy), b) = (at(i % w, w), at(i / w, h), ((g[i] * B as f32) as usize).min(B - 1));
        let m = |x: usize, y: usize| maps[y * n + x][b];
        (m(xa, ya) * (1.0 - fx) + m(xb, ya) * fx) * (1.0 - fy) + (m(xa, yb) * (1.0 - fx) + m(xb, yb) * fx) * fy
    }).collect()
}

/// A picture of few colours keeps its own greys: between two of them there is nothing to be made clear.
pub fn flat(pic: &Pic) -> bool {
    let mut all: Vec<[u8; 3]> = pic.px.iter().step_by(37).map(|c| c.map(|v| v / 12)).collect();
    all.sort_unstable(); all.dedup();
    all.len() < 14
}

/// 0 dark to 1 light.
pub fn tones(pic: &Pic) -> Vec<f32> {
    let g = pic.greys();
    let c = if flat(pic) { g } else { clear(&g, pic.w, pic.h, 4, 2.0) };
    let mut all: Vec<f32> = c.iter().step_by(7).copied().collect();
    all.sort_by(f32::total_cmp);
    let (low, high) = (all[all.len() * 3 / 100], all[(all.len() * 96 / 100).min(all.len() - 1)]);
    let span = (high - low).max(0.25);
    soft(&c.iter().map(|v| (1.0 - (high - v) / span).clamp(0.0, 1.0).powf(0.72)).collect::<Vec<_>>(), pic.w, pic.h, 1.3 * scale(pic.w, pic.h))
}

/// The lines round things, those that say most first: how firm each is, and its places one after the other.
pub fn lines(pic: &Pic) -> Vec<(f32, Vec<(i32, i32)>)> {
    let (w, h, k) = (pic.w, pic.h, scale(pic.w, pic.h));
    let g = pic.greys();
    let g = if flat(pic) { g } else { clear(&g, w, h, 6, 2.5) };
    let (fine, wide) = (soft(&g, w, h, 1.1 * k), soft(&g, w, h, 1.76 * k));
    let dark: Vec<f32> = wide.iter().zip(&fine).map(|(a, b)| a - b).collect();
    let mut m: Vec<bool> = dark.iter().map(|d| *d > 0.009).collect();
    thin(&mut m, w, h);
    let mut out: Vec<(f32, f32, Vec<(i32, i32)>)> = trace(&mut m, w, h).into_iter().filter(|p| p.len() as f32 >= 9.0 * k).map(|p| {
        let firm = p.iter().map(|q| dark[q.1 as usize * w + q.0 as usize]).sum::<f32>() / p.len() as f32;
        (firm * (p.len() as f32).min(120.0 * k).sqrt(), firm, p)
    }).collect();
    out.sort_by(|a, b| b.0.total_cmp(&a.0));
    out.into_iter().map(|l| (l.1, l.2)).collect()
}

/// To lines one pixel wide (Zhang and Suen).
fn thin(m: &mut [bool], w: usize, h: usize) {
    for i in 0..w * h { if i % w == 0 || i % w == w - 1 || i / w == 0 || i / w == h - 1 { m[i] = false; } }
    loop {
        let mut any = false;
        for odd in [false, true] {
            let go: Vec<usize> = (0..w * h).filter(|i| m[*i] && {
                let p = [i - w, i - w + 1, i + 1, i + w + 1, i + w, i + w - 1, i - 1, i - w - 1].map(|q| m[q]);
                let (n, turns) = (p.iter().filter(|v| **v).count(), (0..8).filter(|q| !p[*q] && p[(q + 1) % 8]).count());
                (2..=6).contains(&n) && turns == 1 && if odd { !(p[0] && p[2] && p[6]) && !(p[0] && p[4] && p[6]) } else { !(p[0] && p[2] && p[4]) && !(p[2] && p[4] && p[6]) }
            }).collect();
            any |= !go.is_empty();
            for i in go { m[i] = false; }
        }
        if !any { return; }
    }
}

fn trace(m: &mut [bool], w: usize, h: usize) -> Vec<Vec<(i32, i32)>> {
    const BESIDE: [(i32, i32); 8] = [(0, -1), (0, 1), (-1, 0), (1, 0), (-1, -1), (1, -1), (-1, 1), (1, 1)];
    let on = |m: &[bool], p: (i32, i32)| p.0 >= 0 && p.1 >= 0 && p.0 < w as i32 && p.1 < h as i32 && m[p.1 as usize * w + p.0 as usize];
    let near = |m: &[bool], p: (i32, i32)| BESIDE.iter().map(|d| (p.0 + d.0, p.1 + d.1)).filter(|q| on(m, *q)).collect::<Vec<_>>();
    let mut from: Vec<(bool, (i32, i32))> = (0..w * h).filter(|i| m[*i]).map(|i| ((i % w) as i32, (i / w) as i32)).map(|p| (near(m, p).len() != 1, p)).collect();
    from.sort_by_key(|f| f.0);
    let mut out = Vec::new();
    for (_, p) in from {
        if !on(m, p) { continue; }
        let mut line = vec![p];
        m[p.1 as usize * w + p.0 as usize] = false;
        for _ in 0..2 {
            loop {
                let last = line[line.len() - 1];
                let to = if line.len() > 3 { let b = line[line.len() - 4]; (last.0 - b.0, last.1 - b.1) } else { (0, 0) };
                // Straight on, where it forks.
                let Some(q) = near(m, last).into_iter().max_by_key(|q| (q.0 - last.0) * to.0 + (q.1 - last.1) * to.1) else { break };
                m[q.1 as usize * w + q.0 as usize] = false;
                line.push(q);
            }
            line.reverse();
        }
        out.push(line);
    }
    out
}

/// So many corners at most before the hand lets go: one that gets lost spoils no more than that.
const TURNS: usize = 24;

/// Back and forth over `part`, the lines `gap` apart, `way` degrees; pieces of it with fewer than `least` pixels stay free.
pub fn shade(part: &[bool], w: usize, h: usize, gap: f32, way: f32, least: usize) -> Vec<Vec<(i32, i32)>> {
    let mut of = part.to_vec();
    let mut seen = vec![false; w * h];
    for i in 0..w * h {
        if !part[i] || seen[i] { continue; }
        let (mut all, mut n) = (vec![i], 0);
        seen[i] = true;
        while n < all.len() {
            let q = all[n]; n += 1;
            for p in [(q % w > 0).then(|| q - 1), (q % w + 1 < w).then(|| q + 1), q.checked_sub(w), (q + w < w * h).then(|| q + w)].into_iter().flatten() { if part[p] && !seen[p] { seen[p] = true; all.push(p); } }
        }
        if all.len() < least { for p in all { of[p] = false; } }
    }
    struct Open { points: Vec<(i32, i32)>, t: i32, row: i32 }
    let (s, c) = way.to_radians().sin_cos();
    let far = (w as f32).hypot(h as f32) / 2.0;
    let short = (gap * 1.6).max(5.0) as i32;
    let (mut open, mut out): (Vec<Open>, Vec<Vec<(i32, i32)>>) = (Vec::new(), Vec::new());
    for row in 0..(2.0 * far / gap) as i32 {
        let off = -far + row as f32 * gap;
        let place = |t: i32| ((w as f32 / 2.0 + t as f32 * c - off * s).round() as i32, (h as f32 / 2.0 + t as f32 * s + off * c).round() as i32);
        let inside = |t: i32| { let p = place(t); p.0 >= 1 && p.1 >= 1 && p.0 < w as i32 - 1 && p.1 < h as i32 - 1 && of[p.1 as usize * w + p.0 as usize] };
        let (mut from, mut next) = (None, Vec::new());
        for t in -far as i32..=far as i32 + 1 {
            match (from, inside(t)) {
                (None, true) => from = Some(t),
                (Some(a), false) => {
                    from = None;
                    let b = t - 1;
                    if b - a < short { continue; }
                    // On from the line before where its end is near to an end of this one.
                    let best = open.iter().enumerate().filter(|(_, o)| o.row == row - 1 && o.points.len() < TURNS).map(|(i, o)| (i, (o.t - a).abs().min((o.t - b).abs()))).filter(|o| (o.1 as f32) < gap * 2.2).min_by_key(|o| o.1);
                    match best {
                        Some((i, _)) => { let mut o = open.swap_remove(i); let (p, q) = if (o.t - a).abs() <= (o.t - b).abs() { (a, b) } else { (b, a) }; o.points.extend([place(p), place(q)]); o.t = q; o.row = row; next.push(o); }
                        None => next.push(Open { points: vec![place(a), place(b)], t: b, row }),
                    }
                }
                _ => {}
            }
        }
        out.extend(std::mem::replace(&mut open, next).into_iter().map(|o| o.points));
    }
    out.extend(open.into_iter().map(|o| o.points));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_square_is_shaded_in_few_strokes_and_a_speck_in_none() {
        let (w, h) = (120, 120);
        let part: Vec<bool> = (0..w * h).map(|i| (20..100).contains(&(i % w)) && (20..100).contains(&(i / w)) || i == 5 * w + 5).collect();
        let all = shade(&part, w, h, 4.0, -52.0, 20);
        let lines = all.iter().map(|p| p.len() / 2).sum::<usize>();
        assert!(lines > 20 && all.len() * 5 < lines, "{} strokes for {lines} lines", all.len());
        assert!(all.iter().flatten().all(|p| (19..=100).contains(&p.0) && (19..=100).contains(&p.1)));
    }

    #[test]
    fn a_ring_gives_lines_round_it() {
        let (w, h) = (200, 200);
        let pic = Pic { w, h, px: (0..w * h).map(|i| if ((i % w) as f32 - 100.0).hypot((i / w) as f32 - 100.0) < 60.0 { [60; 3] } else { [230; 3] }).collect() };
        let all = lines(&pic);
        assert!(!all.is_empty());
        assert!(all[0].1.iter().all(|p| ((p.0 as f32 - 100.0).hypot(p.1 as f32 - 100.0) - 60.0).abs() < 6.0), "on the rim");
        assert!(all.iter().map(|l| l.1.len()).sum::<usize>() > 250, "all the way round");
    }
}
