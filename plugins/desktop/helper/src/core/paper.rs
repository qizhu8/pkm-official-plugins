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
    // To the pixel: outwards while a whole line is still paper.
    let line = |x: i32, y: i32, dx: i32, dy: i32, n: i32| (0..n).step_by(3).all(|k| { let (x, y) = (x + dx * k, y + dy * k); x >= 0 && y >= 0 && (x as usize) < b.width && (y as usize) < b.height && { let i = (y as usize * b.width + x as usize) * 4; [b.data[i + 2], b.data[i + 1], b.data[i]] == colour } });
    let mut r = r;
    for _ in 0..STEP {
        if line(r.x - 1, r.y, 0, 1, r.height) { (r.x, r.width) = (r.x - 1, r.width + 1) }
        if line(r.x, r.y - 1, 1, 0, r.width) { (r.y, r.height) = (r.y - 1, r.height + 1) }
    }
    while r.width > 1 && !line(r.x + r.width - 1, r.y, 0, 1, r.height.min(12)) { r.width -= 1 }
    while r.height > 1 && !line(r.x, r.y + r.height - 1, 1, 0, r.width.min(12)) { r.height -= 1 }
    Some((r, colour))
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
        // A window without any: a text field that is as large.
        assert_eq!(super::find(&Bgra { width: 400, height: 60, data: [255; 4].repeat(24_000) }), None);
    }
}
