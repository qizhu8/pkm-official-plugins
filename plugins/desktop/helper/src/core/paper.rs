//! Where the paper of a drawing program is, from the picture of its window alone: no such program tells it. The largest field of one even
//! colour with straight edges, whatever is drawn on it already.

use super::frame::Bgra;
use super::Rect;

const STEP: usize = 4;

/// The paper and its colour. White paper counts before a larger grey field around it.
pub fn find(b: &Bgra) -> Option<(Rect, [u8; 3])> {
    let (w, h) = (b.width / STEP, b.height / STEP);
    let at = |k: usize| { let i = (k / w * STEP * b.width + k % w * STEP) * 4; [b.data[i + 2], b.data[i + 1], b.data[i]] };
    let mut seen = vec![false; w * h];
    let mut best: Option<(bool, usize, Rect, [u8; 3])> = None;
    for start in 0..w * h {
        if seen[start] {
            continue;
        }
        seen[start] = true;
        let colour = at(start);
        let (mut todo, mut n, mut x, mut y) = (vec![start], 0usize, (w, 0), (h, 0));
        let (mut columns, mut rows) = (vec![0usize; w], vec![0usize; h]);
        while let Some(k) = todo.pop() {
            let (cx, cy) = (k % w, k / w);
            columns[cx] += 1;
            rows[cy] += 1;
            (n, x, y) = (n + 1, (x.0.min(cx), x.1.max(cx)), (y.0.min(cy), y.1.max(cy)));
            for (nx, ny) in [(cx.wrapping_sub(1), cy), (cx + 1, cy), (cx, cy.wrapping_sub(1)), (cx, cy + 1)] {
                if nx < w && ny < h && !seen[ny * w + nx] && at(ny * w + nx) == colour {
                    seen[ny * w + nx] = true;
                    todo.push(ny * w + nx);
                }
            }
        }
        // Something of the same colour may touch it (a handle, a ruler, a list): an edge is where at least half of a line belongs to it.
        for _ in 0..2 {
            let (wide, high) = (x.1 + 1 - x.0, y.1 + 1 - y.0);
            while x.0 < x.1 && columns[x.0] * 2 < high { x.0 += 1 }
            while x.1 > x.0 && columns[x.1] * 2 < high { x.1 -= 1 }
            while y.0 < y.1 && rows[y.0] * 2 < wide { y.0 += 1 }
            while y.1 > y.0 && rows[y.1] * 2 < wide { y.1 -= 1 }
        }
        let (wide, high) = (x.1 + 1 - x.0.min(x.1), y.1 + 1 - y.0.min(y.1));
        // A bar or a frame is no paper; what is drawn on it may take a good part of it.
        if wide * STEP < 120 || high * STEP < 90 || n * 100 < wide * high * 45 {
            continue;
        }
        let white = colour.iter().all(|c| *c >= 254);
        if best.as_ref().is_none_or(|(w, m, ..)| (white, n) > (*w, *m)) {
            best = Some((white, n, Rect { x: (x.0 * STEP) as i32, y: (y.0 * STEP) as i32, width: (wide * STEP) as i32, height: (high * STEP) as i32 }, colour));
        }
    }
    let (_, _, r, colour) = best?;
    // To the pixel: outwards and inwards, by most of a line; a line drawn up to the edge does not move it.
    let line = |x: i32, y: i32, dx: i32, dy: i32, n: i32| {
        let on = (0..n).step_by(3).filter(|k| { let (x, y) = (x + dx * k, y + dy * k); x >= 0 && y >= 0 && (x as usize) < b.width && (y as usize) < b.height && { let i = (y as usize * b.width + x as usize) * 4; [b.data[i + 2], b.data[i + 1], b.data[i]] == colour } }).count();
        on * 2 > n as usize / 3
    };
    let mut r = r;
    // The far sides first: a line that reaches beyond the paper is never all paper.
    while r.width > 1 && !line(r.x + r.width - 1, r.y, 0, 1, r.height.min(12)) { r.width -= 1 }
    while r.height > 1 && !line(r.x, r.y + r.height - 1, 1, 0, r.width.min(12)) { r.height -= 1 }
    for _ in 0..STEP {
        if line(r.x - 1, r.y, 0, 1, r.height) { (r.x, r.width) = (r.x - 1, r.width + 1) }
        if line(r.x, r.y - 1, 1, 0, r.width) { (r.y, r.height) = (r.y - 1, r.height + 1) }
        if line(r.x + r.width, r.y, 0, 1, r.height) { r.width += 1 }
        if line(r.x, r.y + r.height, 1, 0, r.width) { r.height += 1 }
    }
    for _ in 0..STEP {
        if r.width > 1 && !line(r.x + r.width - 1, r.y, 0, 1, r.height) { r.width -= 1 }
        if r.height > 1 && !line(r.x, r.y + r.height - 1, 1, 0, r.width) { r.height -= 1 }
    }
    Some((r, colour))
}

/// The colours a drawing program offers, found by looking: small even fields of one size in rows, each in another colour. `not`: the paper, where a picture
/// may look like that, too. Where each is, and its colour; empty when nothing here looks like a palette.
pub fn palette(b: &Bgra, not: Rect) -> Vec<([u8; 3], Rect)> {
    let (w, h) = (b.width, b.height);
    let at = |k: usize| [b.data[k * 4 + 2], b.data[k * 4 + 1], b.data[k * 4]];
    let mut seen = vec![false; w * h];
    let mut all: Vec<([u8; 3], Rect)> = Vec::new();
    for start in 0..w * h {
        if seen[start] || not.contains(super::Point { x: (start % w) as i32, y: (start / w) as i32 }) {
            continue;
        }
        seen[start] = true;
        let colour = at(start);
        let (mut todo, mut n, mut x, mut y) = (vec![start], 0usize, (w, 0), (h, 0));
        while let Some(k) = todo.pop() {
            let (cx, cy) = (k % w, k / w);
            (n, x, y) = (n + 1, (x.0.min(cx), x.1.max(cx)), (y.0.min(cy), y.1.max(cy)));
            for (nx, ny) in [(cx.wrapping_sub(1), cy), (cx + 1, cy), (cx, cy.wrapping_sub(1)), (cx, cy + 1)] {
                if nx < w && ny < h && !seen[ny * w + nx] && at(ny * w + nx) == colour {
                    seen[ny * w + nx] = true;
                    todo.push(ny * w + nx);
                }
            }
        }
        let (wide, high) = (x.1 + 1 - x.0, y.1 + 1 - y.0);
        // Round ones, too; a letter or a frame is no even field.
        if (8..=60).contains(&wide) && (8..=60).contains(&high) && wide * 3 >= high * 2 && high * 3 >= wide * 2 && n * 100 >= wide * high * 70 {
            all.push((colour, Rect { x: x.0 as i32, y: y.0 as i32, width: wide as i32, height: high as i32 }));
        }
    }
    // Those of one size that stand in the row or the column of others, near them.
    let kin = |a: &Rect, c: &Rect| (a.width - c.width).abs() <= 2 && (a.height - c.height).abs() <= 2;
    let near = |a: &Rect, c: &Rect| { let (dx, dy) = ((a.x - c.x).abs(), (a.y - c.y).abs()); dy <= 1 && dx <= a.width * 5 / 2 || dx <= 1 && dy <= a.height * 5 / 2 };
    let mut left: Vec<usize> = (0..all.len()).collect();
    let mut best: Vec<usize> = Vec::new();
    let colours = |g: &[usize]| { let mut c: Vec<[u8; 3]> = g.iter().map(|i| all[*i].0).collect(); c.sort_unstable(); c.dedup(); c.len() };
    while let Some(first) = left.pop() {
        let mut group = vec![first];
        let mut k = 0;
        while k < group.len() {
            let me = all[group[k]].1;
            let (joins, rest): (Vec<usize>, Vec<usize>) = left.iter().partition(|i| kin(&me, &all[**i].1) && near(&me, &all[**i].1));
            group.extend(joins);
            left = rest;
            k += 1;
        }
        if colours(&group) > colours(&best) {
            best = group;
        }
    }
    if colours(&best) < 6 {
        return Vec::new();
    }
    let mut out: Vec<([u8; 3], Rect)> = Vec::new();
    for i in best {
        if !out.iter().any(|o| o.0 == all[i].0) {
            out.push(all[i]);
        }
    }
    out.sort_by_key(|o| (o.1.y, o.1.x));
    out
}

#[cfg(test)]
mod tests {
    use super::super::sim::SimDesktop;
    use super::super::Desktop;
    use super::*;

    #[test]
    fn the_paper_is_found_in_its_window_also_with_something_on_it() {
        let mut d = SimDesktop::scene();
        d.show_basics(None, false);
        d.start("mspaint.exe", None).unwrap();
        let w = d.windows[0].rect;
        let find = |d: &mut SimDesktop| { let b = d.capture(w).unwrap(); super::find(&b) };
        assert_eq!(find(&mut d), Some((Rect { x: 96, y: 170, width: 640, height: 340 }, [255; 3])));
        let b = d.basics.as_mut().unwrap();
        for (i, p) in b.paper.iter_mut().enumerate() {
            let (x, y) = (i % 640, i / 640);
            if (200..420).contains(&x) && (60..280).contains(&y) { *p = [0; 3] }
        }
        assert_eq!(find(&mut d).unwrap().0, Rect { x: 96, y: 170, width: 640, height: 340 }, "a filled square on it");
        // Run 3 on the real Paint: something white touches the paper at its upper left corner (a handle, a ruler). The paper must not become a strip of three
        // lines: what was drawn as a rectangle came out as "927 × 1px".
        let mut b = Bgra { width: 1000, height: 640, data: [226, 214, 205, 255].repeat(640_000) };
        let mut white = |x: usize, y: usize, w: usize, h: usize| for (x, y) in (y..y + h).flat_map(|y| (x..x + w).map(move |x| (x, y))) { b.data[(y * 1000 + x) * 4..][..4].copy_from_slice(&[255; 4]) };
        white(96, 170, 640, 340);
        white(84, 170, 12, 5);
        white(736, 336, 10, 10);
        white(410, 510, 10, 10);
        assert_eq!(super::find(&b), Some((Rect { x: 96, y: 170, width: 640, height: 340 }, [255; 3])), "white things touch it");
        // A window without any: a text field that is as large.
        assert_eq!(super::find(&Bgra { width: 400, height: 60, data: [255; 4].repeat(24_000) }), None);
    }
}
