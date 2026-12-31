//! What each kind of tool leaves on the paper. PKM's own drawing window lays its ink with this, and a way of drawing (marks.rs) can be tried with it without any
//! window: both give the same picture.

use super::art::Pic;
use super::easel::Rgb;
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Kind {
    /// Even, with a soft edge.
    Brush,
    /// Hard edges, for thin dark lines and as a border for the bucket.
    Pen,
    /// All that hangs together and has the same colour.
    Bucket,
    /// Light and grainy: the paper is seen through it. Each stroke over a place makes it stronger, and colours laid over each other mix.
    Pencil,
    /// The paper again.
    Eraser,
}
/// How much of a pencil's colour one stroke leaves where the paper takes it best.
const PRESSURE: f32 = 0.62;

/// How well the paper takes a pencil at this place (0 to 1): always the same there, so that layers leave the same white spots.
pub fn grain(x: i32, y: i32) -> f32 {
    let at = |x: i32, y: i32| {
        let mut h = (x as u32).wrapping_mul(0x9E37_79B1) ^ (y as u32).wrapping_mul(0x85EB_CA77);
        h ^= h >> 15;
        h = h.wrapping_mul(0x2C1B_3C6D);
        h ^= h >> 12;
        (h & 0xffff) as f32 / 65535.0
    };
    // A little larger than one pixel, as paper is.
    let v = at(x, y) * 0.5 + (at(x + 1, y) + at(x, y + 1) + at(x - 1, y) + at(x, y - 1)) * 0.125;
    ((v - 0.22) * 2.1).clamp(0.12, 1.0)
}

/// One stroke from pressing to letting go: a place gets its ink only once in it, however often the hand passes.
#[derive(Default)]
pub struct Trace(HashMap<usize, (Rgb, f32)>);

/// From `a` to `b` in one colour, `wide` pixels broad. What changed: left, top, right, bottom.
#[allow(clippy::too_many_arguments)]
pub fn line(on: &mut Pic, paper: Rgb, trace: &mut Trace, kind: Kind, colour: Rgb, wide: i32, a: (i32, i32), b: (i32, i32)) -> (i32, i32, i32, i32) {
    let (w, h, r) = (on.w as i32, on.h as i32, wide.max(1) as f32 / 2.0);
    let reach = r.ceil() as i32 + 1;
    let (dx, dy) = ((b.0 - a.0) as f32, (b.1 - a.1) as f32);
    let long = (dx * dx + dy * dy).max(1e-6);
    let colour = if kind == Kind::Eraser { paper } else { colour };
    let (y0, y1) = ((a.1.min(b.1) - reach).max(0), (a.1.max(b.1) + reach).min(h - 1));
    for y in y0..=y1 {
        // The part of the line this row can meet.
        let at = |y: i32| a.0 as f32 + dx * ((y - a.1) as f32 / dy).clamp(0.0, 1.0);
        let (l, m) = if dy.abs() < 0.5 { (a.0.min(b.0) as f32, a.0.max(b.0) as f32) } else { (at(y - reach).min(at(y + reach)), at(y - reach).max(at(y + reach))) };
        for x in (l as i32 - reach).max(0)..=(m as i32 + reach).min(w - 1) {
            let (px, py) = ((x - a.0) as f32, (y - a.1) as f32);
            let k = ((px * dx + py * dy) / long).clamp(0.0, 1.0);
            let d = (px - k * dx).hypot(py - k * dy);
            let soft = (r + 0.5 - d).clamp(0.0, 1.0);
            let cover = match kind {
                Kind::Pen | Kind::Eraser | Kind::Bucket => (d <= r.max(0.5)) as u8 as f32,
                Kind::Brush => soft,
                Kind::Pencil => soft * PRESSURE * grain(x, y),
            };
            if cover <= 0.0 {
                continue;
            }
            let k = (y * w + x) as usize;
            let (was, cover) = {
                let t = trace.0.entry(k).or_insert((on.px[k], 0.0));
                t.1 = t.1.max(cover);
                *t
            };
            for c in 0..3 {
                let (at, full) = (was[c] as f32, colour[c] as f32);
                // Half of a pencil's colour is a glaze, half covers: so blue over yellow gets green, and white is seen on black paper.
                let to = if kind == Kind::Pencil { (at * full / 255.0 + full) / 2.0 } else { full };
                on.px[k][c] = (at + (to - at) * cover).round() as u8;
            }
        }
    }
    ((a.0.min(b.0) - reach).max(0), y0, (a.0.max(b.0) + reach).min(w - 1), y1)
}

/// All that hangs together there and has the same colour. What changed, or nothing.
pub fn pour(on: &mut Pic, colour: Rgb, (x, y): (i32, i32)) -> Option<(i32, i32, i32, i32)> {
    let (w, h) = (on.w as i32, on.h as i32);
    if x < 0 || y < 0 || x >= w || y >= h {
        return None;
    }
    let was = on.px[(y * w + x) as usize];
    if was == colour {
        return None;
    }
    let (mut todo, mut at) = (vec![(y * w + x) as usize], (x, y, x, y));
    while let Some(k) = todo.pop() {
        if on.px[k] != was {
            continue;
        }
        on.px[k] = colour;
        let (cx, cy) = (k as i32 % w, k as i32 / w);
        at = (at.0.min(cx), at.1.min(cy), at.2.max(cx), at.3.max(cy));
        if cx > 0 { todo.push(k - 1) }
        if cx + 1 < w { todo.push(k + 1) }
        if cy > 0 { todo.push(k - w as usize) }
        if cy + 1 < h { todo.push(k + w as usize) }
    }
    Some(at)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mean(p: &Pic) -> [f32; 3] {
        [0, 1, 2].map(|c| p.px.iter().map(|v| v[c] as f32).sum::<f32>() / p.px.len() as f32)
    }
    fn over(paper: Rgb, layers: &[Rgb]) -> [f32; 3] {
        let mut on = Pic::new(40, 40, vec![paper; 1600]);
        for c in layers {
            line(&mut on, paper, &mut Trace::default(), Kind::Pencil, *c, 90, (0, 20), (39, 20));
        }
        mean(&on)
    }

    #[test]
    fn a_pencil_gets_stronger_by_layers_mixes_and_is_seen_on_dark_paper() {
        let (one, two) = (over([255; 3], &[[30, 60, 160]]), over([255; 3], &[[30, 60, 160], [30, 60, 160]]));
        assert!(one[0] > two[0] + 20.0 && two[0] > 60.0, "{one:?} {two:?}");
        let green = over([255; 3], &[[250, 220, 40], [60, 130, 220], [250, 220, 40], [60, 130, 220]]);
        assert!(green[1] > green[0] + 10.0 && green[1] > green[2], "{green:?}");
        assert!(over([20; 3], &[[255; 3]])[0] > 60.0);
    }

    #[test]
    fn in_one_stroke_a_place_gets_its_ink_once() {
        let mut on = Pic::new(60, 20, vec![[255; 3]; 1200]);
        let mut t = Trace::default();
        line(&mut on, [255; 3], &mut t, Kind::Pencil, [0; 3], 5, (5, 10), (50, 10));
        let once = on.px.clone();
        line(&mut on, [255; 3], &mut t, Kind::Pencil, [0; 3], 5, (50, 10), (5, 10));
        assert_eq!(once, on.px);
    }
}
