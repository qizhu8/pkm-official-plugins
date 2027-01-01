//! The eyes for a picture of something (a part in a CAD viewer): its corners and the middle of each of its edges, which are thin dark lines on it, so that
//! they can be clicked. No program is known here.

use super::frame::Bgra;
use super::Rect;

#[derive(Debug, Default, PartialEq)]
pub struct Marks {
    pub corners: Vec<(i32, i32)>,
    /// A place on the edge, and how long it is in the picture.
    pub edges: Vec<(i32, i32, i32)>,
}

fn span<F: Fn(u8, u8) -> u8>(g: &[u8], w: usize, h: usize, r: usize, f: F) -> Vec<u8> {
    let mut a = vec![0u8; w * h];
    for y in 0..h { for x in 0..w { a[y * w + x] = (x.saturating_sub(r)..(x + r + 1).min(w)).map(|k| g[y * w + k]).reduce(&f).unwrap_or(0); } }
    let mut b = vec![0u8; w * h];
    for y in 0..h { for x in 0..w { b[y * w + x] = (y.saturating_sub(r)..(y + r + 1).min(h)).map(|k| a[k * w + x]).reduce(&f).unwrap_or(0); } }
    b
}

/// `most`: at most so many corners. What is as plain as the right border of its row is background.
/// `off`: parts of the picture that belong to something else, such as a panel with texts.
pub fn find(f: &Bgra, most: usize, off: &[Rect]) -> Marks {
    let (w, h) = (f.width, f.height);
    if w < 20 || h < 20 { return Marks::default(); }
    let px = |x: usize, y: usize| { let i = (y * w + x) * 4; [f.data[i], f.data[i + 1], f.data[i + 2]] };
    let g: Vec<u8> = (0..w * h).map(|i| { let p = px(i % w, i / w); ((p[2] as u32 * 299 + p[1] as u32 * 587 + p[0] as u32 * 114) / 1000) as u8 }).collect();
    let thing: Vec<u8> = (0..w * h).map(|i| { let (p, q) = (px(i % w, i / w), px(w - 2, i / w)); p.iter().zip(q).any(|(a, b)| a.abs_diff(b) > 9) as u8 }).collect();
    let mut thing = span(&thing, w, h, 2, u8::max);
    for r in off { for y in r.y.max(0)..(r.y + r.height).clamp(0, h as i32) { for x in r.x.max(0)..(r.x + r.width).clamp(0, w as i32) { thing[y as usize * w + x as usize] = 0; } } }
    // Thin and darker than what is round about.
    let closed = span(&span(&g, w, h, 3, u8::max), w, h, 3, u8::min);
    let mut e: Vec<u8> = (0..w * h).map(|i| (closed[i] as i32 - g[i] as i32 > 22 && thing[i] > 0) as u8).collect();
    // Corners (Shi and Tomasi): where the lines go in two directions.
    let soft: Vec<f32> = { let k = [1.0f32, 4.0, 6.0, 4.0, 1.0]; let pass = |a: &[f32], dx: usize, dy: usize| -> Vec<f32> { (0..w * h).map(|i| { let (x, y) = (i % w, i / w); (0..5).map(|n| { let (x, y) = ((x + n * dx).saturating_sub(2 * dx).min(w - 1), (y + n * dy).saturating_sub(2 * dy).min(h - 1)); k[n] * a[y * w + x] }).sum::<f32>() / 16.0 }).collect() }; let a: Vec<f32> = e.iter().map(|v| *v as f32 * 255.0).collect(); pass(&pass(&a, 1, 0), 0, 1) };
    let mut sums = vec![[0f64; 3]; (w + 1) * (h + 1)];
    for y in 0..h { let mut row = [0f64; 3]; for x in 0..w {
        let at = |dx: i32, dy: i32| soft[(y as i32 + dy).clamp(0, h as i32 - 1) as usize * w + (x as i32 + dx).clamp(0, w as i32 - 1) as usize] as f64;
        let gx = at(1, -1) + 2.0 * at(1, 0) + at(1, 1) - at(-1, -1) - 2.0 * at(-1, 0) - at(-1, 1); let gy = at(-1, 1) + 2.0 * at(0, 1) + at(1, 1) - at(-1, -1) - 2.0 * at(0, -1) - at(1, -1);
        for (k, v) in [gx * gx, gx * gy, gy * gy].into_iter().enumerate() { row[k] += v; sums[(y + 1) * (w + 1) + x + 1][k] = sums[y * (w + 1) + x + 1][k] + row[k]; }
    } }
    let score: Vec<f32> = (0..w * h).map(|i| { let (x, y) = (i % w, i / w); let (a, b, c, d) = (x.saturating_sub(4), y.saturating_sub(4), (x + 5).min(w), (y + 5).min(h)); let s = |k: usize| sums[d * (w + 1) + c][k] - sums[b * (w + 1) + c][k] - sums[d * (w + 1) + a][k] + sums[b * (w + 1) + a][k]; let (p, q, r) = (s(0), s(1), s(2)); ((p + r) / 2.0 - (((p - r) / 2.0).powi(2) + q * q).sqrt()) as f32 }).collect();
    let top = score.iter().cloned().fold(0f32, f32::max);
    let mut order: Vec<usize> = (0..w * h).filter(|i| score[*i] > top * 0.12 && { let (x, y) = (i % w, i / w); (y.saturating_sub(1)..(y + 2).min(h)).all(|b| (x.saturating_sub(1)..(x + 2).min(w)).all(|a| score[b * w + a] <= score[*i])) }).collect();
    order.sort_by(|a, b| score[*b].total_cmp(&score[*a]));
    let mut corners: Vec<(i32, i32)> = Vec::new();
    for i in order { let (x, y) = ((i % w) as i32, (i / w) as i32); if corners.len() >= most { break; } if corners.iter().all(|c| (c.0 - x).pow(2) + (c.1 - y).pow(2) >= 81) { corners.push((x, y)); } }
    // Without its corners each edge is a piece of its own.
    for (cx, cy) in &corners { for y in (cy - 6).max(0)..(cy + 7).min(h as i32) { for x in (cx - 6).max(0)..(cx + 7).min(w as i32) { if (x - cx).pow(2) + (y - cy).pow(2) <= 36 { e[y as usize * w + x as usize] = 0; } } } }
    let mut edges = Vec::new();
    for i in 0..w * h {
        if e[i] != 1 { continue; }
        let (mut all, mut n) = (vec![i], 0); e[i] = 2;
        while n < all.len() { let (x, y) = (all[n] % w, all[n] / w); n += 1; for b in y.saturating_sub(1)..(y + 2).min(h) { for a in x.saturating_sub(1)..(x + 2).min(w) { let k = b * w + a; if e[k] == 1 { e[k] = 2; all.push(k); } } } }
        let (xs, ys) = (all.iter().map(|k| k % w).collect::<Vec<_>>(), all.iter().map(|k| k / w).collect::<Vec<_>>());
        let long = (xs.iter().max().unwrap() - xs.iter().min().unwrap()).max(ys.iter().max().unwrap() - ys.iter().min().unwrap()) as i32;
        if long < 7 { continue; }
        let mid = |mut v: Vec<usize>| { v.sort_unstable(); v[v.len() / 2] as i32 }; let (mx, my) = (mid(xs), mid(ys));
        let at = all.iter().min_by_key(|k| ((*k % w) as i32 - mx).pow(2) + ((*k / w) as i32 - my).pow(2)).unwrap();
        edges.push(((at % w) as i32, (at / w) as i32, long));
    }
    edges.sort_by_key(|e| -e.2);
    Marks { corners, edges }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_plate_has_four_corners_and_four_edges_and_its_shadow_none() {
        let (w, h) = (200usize, 140usize);
        let mut data = vec![200u8; w * h * 4];
        let mut put = |x: usize, y: usize, v: u8| { let i = (y * w + x) * 4; data[i..i + 3].fill(v); };
        for y in 30..90 { for x in 40..140 { put(x, y, 130); } }
        for x in 40..140 { put(x, 30, 10); put(x, 89, 10); }
        for y in 30..90 { put(40, y, 10); put(139, y, 10); }
        // A soft shadow.
        for y in 100..120 { for x in 60..160 { put(x, y, 200 - (10 - (y as i32 - 110).abs()) as u8 * 4); } }
        let same = data.clone();
        let m = find(&Bgra { width: w, height: h, data }, 30, &[]);
        assert_eq!(m.corners.len(), 4, "{m:?}");
        assert!(m.corners.iter().all(|c| [(40, 30), (139, 30), (40, 89), (139, 89)].iter().any(|k: &(i32, i32)| (k.0 - c.0).abs() < 4 && (k.1 - c.1).abs() < 4)), "{m:?}");
        assert_eq!(m.edges.len(), 4, "{m:?}");
        assert!(m.edges[0].2 > 80 && m.edges[3].2 > 40);
        assert_eq!(find(&Bgra { width: w, height: h, data: same }, 30, &[Rect { x: 0, y: 0, width: 90, height: 140 }]).corners.iter().filter(|c| c.0 < 80).count(), 0);
    }
}
