//! What a piece of text looks like, without reading it: how many lines are to be seen, how high they are, how far to the right they reach. For what changes only
//! the look: size, wrapping, bold, a bar that takes room.

use super::frame::Bgra;
use serde_json::{json, Value};

pub fn rows(b: &Bgra) -> Value {
    let (w, h) = (b.width, b.height);
    let at = |x: usize, y: usize| { let i = (y * w + x) * 4; [b.data[i], b.data[i + 1], b.data[i + 2]] };
    // The background is what most of it is.
    let mut seen = std::collections::HashMap::new();
    for y in (0..h).step_by(5) { for x in (0..w).step_by(5) { *seen.entry(at(x, y)).or_insert(0usize) += 1 } }
    let ground = seen.into_iter().max_by_key(|c| (c.1, c.0)).map_or([255; 3], |c| c.0);
    let far = |c: [u8; 3]| (0..3).map(|i| (c[i] as i32 - ground[i] as i32).abs()).sum::<i32>() > 90;
    let (mut bands, mut from, mut ink, mut right) = (Vec::new(), None::<usize>, 0usize, 0usize);
    for y in 0..=h {
        let n = if y < h { (0..w).filter(|x| far(at(*x, y))).inspect(|x| right = right.max(*x)).count() } else { 0 };
        ink += n;
        match (n > 0, from) { (true, None) => from = Some(y), (false, Some(f)) => { if y - f > 2 { bands.push(y - f) } from = None } _ => {} }
    }
    bands.sort_unstable();
    json!({ "lines": bands.len(), "high": bands.get(bands.len() / 2), "right": right, "ink": ink })
}
