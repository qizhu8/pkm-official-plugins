//! Trying a program out without anybody looking: where its buttons are when it tells no names, whether one is the same as last time, what
//! is different after something was tried, how a view moved, and all results in one picture. Only pictures in memory; what is pressed goes
//! the way of every other step.

use super::frame::{self, Bgra, Rgb};
use super::Rect;

fn light(b: &Bgra, x: usize, y: usize) -> i32 {
    let i = (y * b.width + x) * 4;
    (b.data[i] as i32 * 29 + b.data[i + 1] as i32 * 150 + b.data[i + 2] as i32 * 77) >> 8
}

/// A picture as light only, `k` pixels of the screen for one of it.
pub struct Grey {
    pub width: usize,
    pub height: usize,
    pub data: Vec<i32>,
}
pub fn grey(b: &Bgra, k: usize) -> Grey {
    let (width, height) = (b.width / k, b.height / k);
    let data = (0..width * height).map(|i| {
        let (x, y) = (i % width * k, i / width * k);
        let sum: i32 = (0..k).flat_map(|dy| (0..k).map(move |dx| (dx, dy))).map(|(dx, dy)| light(b, x + dx, y + dy)).sum();
        sum / (k * k) as i32
    }).collect();
    Grey { width, height, data }
}

/// What looks like buttons: small marks on an even ground, at least three of about the same height in a row, or one below the other. A
/// drawing has marks, too, but not on an even ground. `scale`: of the screen (1.5 = 150 %).
pub fn buttons(b: &Bgra, scale: f64) -> Vec<Rect> {
    let unit = |n: f64| (n * scale).round() as i32;
    let c = unit(3.0).max(3) as usize;
    let (w, h) = (b.width / c, b.height / c);
    if w < 4 || h < 4 {
        return Vec::new();
    }
    // Which small squares have something in them, and how light the even ones are.
    let (mut busy, mut tone) = (vec![false; w * h], vec![0i32; w * h]);
    for i in 0..w * h {
        let (x, y) = (i % w * c, i / w * c);
        let (mut low, mut high, mut sum) = (255, 0, 0);
        for (dx, dy) in (0..=c).flat_map(|dy| (0..=c).map(move |dx| (dx, dy))) {
            // One pixel of the next squares, too: an edge may lie exactly between two.
            let v = light(b, (x + dx).min(b.width - 1), (y + dy).min(b.height - 1));
            (low, high) = (low.min(v), high.max(v));
            if dx < c && dy < c {
                sum += v;
            }
        }
        (busy[i], tone[i]) = (high - low > 40, sum / (c * c) as i32);
    }
    // Long lines are edges of bars and frames, no marks; an icon close to one is not part of it.
    let long = (unit(130.0) as usize / c).max(8);
    let mut line = vec![false; w * h];
    for (count, length, at) in [(h, w, (|n, i, w| n * w + i) as fn(usize, usize, usize) -> usize), (w, h, |n, i, w| i * w + n)] {
        for n in 0..count {
            let mut from = 0;
            for i in 0..=length {
                if i < length && busy[at(n, i, w)] {
                    continue;
                }
                if i - from >= long {
                    (from..i).for_each(|j| line[at(n, j, w)] = true);
                }
                from = i + 1;
            }
        }
    }
    let busy: Vec<bool> = busy.iter().zip(&line).map(|(b, l)| *b && !*l).collect();
    // Squares with something in them that are close together are one mark: a letter and the next, an icon and the word below it.
    let mut of = vec![usize::MAX; w * h];
    let mut marks: Vec<(usize, usize, usize, usize)> = Vec::new();
    for start in 0..w * h {
        if !busy[start] || of[start] != usize::MAX {
            continue;
        }
        let n = marks.len();
        let (mut todo, mut r) = (vec![start], (w, h, 0, 0));
        of[start] = n;
        while let Some(i) = todo.pop() {
            let (x, y) = (i % w, i / w);
            r = (r.0.min(x), r.1.min(y), r.2.max(x), r.3.max(y));
            for (nx, ny) in (y.saturating_sub(3)..=(y + 3).min(h - 1)).flat_map(|ny| (x.saturating_sub(2)..=(x + 2).min(w - 1)).map(move |nx| (nx, ny))) {
                let j = ny * w + nx;
                if busy[j] && of[j] == usize::MAX {
                    of[j] = n;
                    todo.push(j);
                }
            }
        }
        marks.push(r);
    }
    // Around it nothing, and all of one tone.
    let ground = |r: &(usize, usize, usize, usize)| -> Option<i32> {
        let (x0, y0, x1, y1) = (r.0.checked_sub(1)?, r.1.checked_sub(1)?, r.2 + 1, r.3 + 1);
        if x1 >= w || y1 >= h {
            return None;
        }
        let ring: Vec<usize> = (x0..=x1).flat_map(|x| [y0 * w + x, y1 * w + x]).chain((y0..=y1).flat_map(|y| [y * w + x0, y * w + x1])).collect();
        let even: Vec<i32> = ring.iter().filter(|i| !busy[**i]).map(|i| tone[*i]).collect();
        let (low, high) = (even.iter().min()?, even.iter().max()?);
        (even.len() * 10 >= ring.len() * 9 && high - low < 24).then(|| even.iter().sum::<i32>() / even.len() as i32)
    };
    let sized: Vec<(Rect, i32)> = marks.iter().filter_map(|r| {
        let at = Rect { x: (r.0 * c) as i32, y: (r.1 * c) as i32, width: ((r.2 - r.0 + 1) * c) as i32, height: ((r.3 - r.1 + 1) * c) as i32 };
        (at.width >= unit(8.0) && at.width <= unit(120.0) && at.height >= unit(8.0) && at.height <= unit(64.0)).then(|| ground(r).map(|g| (at, g))).flatten()
    }).collect();
    let alike = |a: &(Rect, i32), b: &(Rect, i32), across: bool| {
        let (ca, cb) = (a.0.center(), b.0.center());
        let (off, far) = if across { ((ca.y - cb.y).abs(), (ca.x - cb.x).abs()) } else { ((ca.x - cb.x).abs(), (ca.y - cb.y).abs()) };
        let (small, large) = (a.0.height.min(b.0.height), a.0.height.max(b.0.height));
        off <= unit(6.0) && far <= unit(if across { 200.0 } else { 90.0 }) && large <= small * 2 && (a.1 - b.1).abs() < 24
            && (across || a.0.width.max(b.0.width) * 5 <= a.0.width.min(b.0.width) * 8)
    };
    // Between one button and the next there is nothing else.
    let clear = |a: Rect, b: Rect, across: bool| {
        let (x0, x1, y0, y1) = if across { (a.x + a.width, b.x, a.y.min(b.y), (a.y + a.height).max(b.y + b.height)) } else { (a.x.min(b.x), (a.x + a.width).max(b.x + b.width), a.y + a.height, b.y) };
        let cell = |v: i32| (v / c as i32).max(0) as usize;
        !(cell(y0)..cell(y1).min(h)).any(|y| (cell(x0)..cell(x1).min(w)).any(|x| busy[y * w + x]))
    };
    let mut keep = vec![false; sized.len()];
    for (across, least) in [(true, 3), (false, 4)] {
        let along = |r: &Rect| if across { r.x } else { r.y };
        let next: Vec<Option<usize>> = (0..sized.len()).map(|i| (0..sized.len()).filter(|j| along(&sized[*j].0) > along(&sized[i].0) && alike(&sized[i], &sized[*j], across)).min_by_key(|j| along(&sized[*j].0))
            .filter(|j| clear(sized[i].0, sized[*j].0, across))).collect();
        for i in (0..sized.len()).filter(|i| !next.contains(&Some(*i))) {
            let row: Vec<usize> = std::iter::successors(Some(i), |i| next[*i]).collect();
            if row.len() >= least {
                row.into_iter().for_each(|j| keep[j] = true);
            }
        }
    }
    let pad = unit(3.0);
    let whole = Rect { x: 0, y: 0, width: b.width as i32, height: b.height as i32 };
    let mut out: Vec<Rect> = sized.iter().zip(keep).filter(|(_, k)| *k).filter_map(|((r, _), _)| Rect { x: r.x - pad, y: r.y - pad, width: r.width + 2 * pad, height: r.height + 2 * pad }.intersect(whole)).collect();
    // As one reads: row by row.
    out.sort_by_key(|r| (r.center().y / unit(24.0).max(1), r.x));
    out
}

pub const PATCH: usize = 20;
/// What a mark looks like, small and without its brightness: the same on another scale, on a hovered ground, on another screen.
pub fn patch(b: &Bgra, r: Rect) -> Option<Vec<u8>> {
    let part = b.crop(r).filter(|p| p.width >= 6 && p.height >= 6)?;
    let v: Vec<f32> = (0..PATCH * PATCH).map(|i| {
        let (x, y) = (i % PATCH, i / PATCH);
        let along = |n: usize, k: usize| (n * k / PATCH, ((n + 1) * k / PATCH).max(n * k / PATCH + 1).min(k));
        let ((x0, x1), (y0, y1)) = (along(x, part.width), along(y, part.height));
        let sum: i32 = (y0..y1).flat_map(|y| (x0..x1).map(move |x| (x, y))).map(|(x, y)| light(&part, x, y)).sum();
        sum as f32 / ((x1 - x0) * (y1 - y0)).max(1) as f32
    }).collect();
    let mean = v.iter().sum::<f32>() / v.len() as f32;
    let spread = (v.iter().map(|x| (x - mean).powi(2)).sum::<f32>() / v.len() as f32).sqrt();
    (spread > 3.0).then(|| v.iter().map(|x| ((x - mean) / spread * 32.0 + 128.0).clamp(0.0, 255.0) as u8).collect())
}
/// 1: the same; about 0: nothing in common.
pub fn same(a: &[u8], b: &[u8]) -> f32 {
    if a.len() != b.len() || a.is_empty() {
        return 0.0;
    }
    let (mut ab, mut aa, mut bb) = (0.0f32, 0.0f32, 0.0f32);
    for (x, y) in a.iter().zip(b) {
        let (x, y) = (*x as f32 - 128.0, *y as f32 - 128.0);
        (ab, aa, bb) = (ab + x * y, aa + x * x, bb + y * y);
    }
    ab / (aa * bb).sqrt().max(1.0)
}
/// So much alike the same button is at least; and any other one must be clearly less alike.
const SAME: f32 = 0.9;
/// Which of the learned marks is where now: each at most once, the surest first.
pub fn find(b: &Bgra, scale: f64, learned: &[Vec<u8>]) -> Vec<Option<Rect>> {
    let there: Vec<(Rect, Vec<u8>)> = buttons(b, scale).into_iter().filter_map(|r| patch(b, r).map(|p| (r, p))).collect();
    let mut pairs: Vec<(f32, usize, usize)> = learned.iter().enumerate().flat_map(|(i, l)| there.iter().enumerate().map(move |(j, (_, p))| (same(l, p), i, j))).filter(|(s, ..)| *s > SAME).collect();
    // Two that look nearly alike are not told apart by their look: then it is neither.
    let all = pairs.clone();
    pairs.retain(|(s, i, j)| !all.iter().any(|(o, k, l)| (k == i) != (l == j) && 1.0 - *o < 0.01 + 2.0 * (1.0 - s)));
    pairs.sort_by(|a, b| b.0.total_cmp(&a.0));
    let (mut out, mut used) = (vec![None; learned.len()], vec![false; there.len()]);
    for (_, i, j) in pairs {
        if out[i].is_none() && !used[j] {
            (out[i], used[j]) = (Some(there[j].0), true);
        }
    }
    out
}

/// Where two pictures of the same size are different: rectangles, large ones first, and which part of it is.
pub fn different(a: &Bgra, b: &Bgra) -> (Vec<Rect>, f64) {
    let (ha, hb) = (frame::tile_hashes(a), frame::tile_hashes(b));
    let (cols, rows) = (a.width.div_ceil(frame::TILE), a.height.div_ceil(frame::TILE));
    let is: Vec<bool> = (0..cols * rows).map(|i| ha.get(i) != hb.get(i)).collect();
    let (mut seen, mut out) = (vec![false; is.len()], Vec::new());
    for start in 0..is.len() {
        if !is[start] || seen[start] {
            continue;
        }
        let (mut todo, mut r) = (vec![start], (cols, rows, 0, 0));
        seen[start] = true;
        while let Some(i) = todo.pop() {
            let (x, y) = (i % cols, i / cols);
            r = (r.0.min(x), r.1.min(y), r.2.max(x), r.3.max(y));
            for j in (y.saturating_sub(1)..=(y + 1).min(rows - 1)).flat_map(|ny| (x.saturating_sub(1)..=(x + 1).min(cols - 1)).map(move |nx| ny * cols + nx)) {
                if is[j] && !seen[j] {
                    seen[j] = true;
                    todo.push(j);
                }
            }
        }
        let t = frame::TILE as i32;
        let whole = Rect { x: 0, y: 0, width: a.width as i32, height: a.height as i32 };
        out.extend(Rect { x: r.0 as i32 * t, y: r.1 as i32 * t, width: (r.2 - r.0 + 1) as i32 * t, height: (r.3 - r.1 + 1) as i32 * t }.intersect(whole));
    }
    out.sort_by_key(|r| -(r.width as i64 * r.height as i64));
    (out, is.iter().filter(|d| **d).count() as f64 / is.len().max(1) as f64)
}

/// How a view moved between two pictures of it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Moved {
    No,
    /// By so many pixels of the screen.
    Shifted(i32, i32),
    /// So many times as large.
    Zoomed(f64),
    /// In the plane of the screen, in degrees, clockwise.
    Turned(f64),
    /// None of these: it was turned in space, or drawn anew.
    Otherwise,
}

/// Edges say more than light: a ground that shades from top to bottom stays where it is.
fn edges(g: &Grey) -> Grey {
    let at = |x: usize, y: usize| g.data[y * g.width + x];
    let data = (0..g.width * g.height).map(|i| {
        let (x, y) = (i % g.width, i / g.width);
        if x + 1 >= g.width || y + 1 >= g.height { 0 } else { ((at(x + 1, y) - at(x, y)).abs() + (at(x, y + 1) - at(x, y)).abs()).min(120) }
    }).collect();
    Grey { width: g.width, height: g.height, data }
}

/// `about`: what the change went out from (the pointer), else the middle.
pub fn moved(a: &Bgra, b: &Bgra, about: Option<(i32, i32)>) -> Moved {
    if (a.width, a.height) != (b.width, b.height) || a.width < 48 || a.height < 48 {
        return Moved::Otherwise;
    }
    let k = (a.width.max(a.height) / 200).max(1);
    let (mut ea, mut eb) = (edges(&grey(a, k)), edges(&grey(b, k)));
    // What stands where it stood (bars, a frame) says nothing about the view.
    for i in 0..ea.data.len() {
        if (ea.data[i] - eb.data[i]).abs() < 6 {
            (ea.data[i], eb.data[i]) = (0, 0);
        }
    }
    let (w, h) = (ea.width as i32, ea.height as i32);
    let total: i64 = ea.data.iter().chain(&eb.data).map(|v| *v as i64).sum();
    if total < (w * h) as i64 / 4 {
        return Moved::No;
    }
    // How much of the edges is explained when each pixel of `b` came from `from` in `a`; a neighbour counts, too.
    let points: Vec<(i32, i32, i32)> = (0..w * h).filter_map(|i| { let v = eb.data[i as usize]; (v > 14).then_some((i % w, i / w, v)) }).collect();
    let near: Vec<i32> = (0..w * h).map(|i| {
        let (x, y) = (i % w, i / w);
        (-1..=1).flat_map(|dy| (-1..=1).map(move |dx| (x + dx, y + dy))).filter(|(x, y)| *x >= 0 && *y >= 0 && *x < w && *y < h).map(|(x, y)| ea.data[(y * w + x) as usize]).max().unwrap_or(0)
    }).collect();
    let fits = |every: usize, from: &dyn Fn(i32, i32) -> (f64, f64)| -> f64 {
        let (mut hit, mut all, mut inside) = (0i64, 0i64, 0usize);
        for (x, y, v) in points.iter().step_by(every) {
            let (fx, fy) = from(*x, *y);
            let (fx, fy) = (fx.round() as i32, fy.round() as i32);
            if fx < 0 || fy < 0 || fx >= w || fy >= h {
                continue;
            }
            inside += 1;
            all += *v as i64;
            hit += (*v).min(near[(fy * w + fx) as usize]) as i64;
        }
        if inside * every * 2 < points.len() || all == 0 { 0.0 } else { hit as f64 / all as f64 }
    };
    let every = (points.len() / 1500).max(1);
    let mut best = (0.0, Moved::Otherwise);
    let mut try_ = |score: f64, m: Moved| if score > best.0 + 0.005 { best = (score, m) };
    let shift = |dx: i32, dy: i32, every: usize| fits(every, &|x, y| ((x - dx) as f64, (y - dy) as f64));
    let mut found = (0.0, 0, 0);
    let (mut any, mut tried) = (0.0, 0);
    for (dx, dy) in (-h * 2 / 5..=h * 2 / 5).step_by(2).flat_map(|dy| (-w * 2 / 5..=w * 2 / 5).step_by(2).map(move |dx| (dx, dy))) {
        let s = shift(dx, dy, every * 4);
        (any, tried) = (any + s, tried + usize::from(s > 0.0));
        if s > found.0 { found = (s, dx, dy) }
    }
    for (dx, dy) in (-2..=2).flat_map(|y| (-2..=2).map(move |x| (found.1 + x, found.2 + y))) {
        try_(shift(dx, dy, every), Moved::Shifted(dx * k as i32, dy * k as i32));
    }
    let (cx, cy) = about.map(|(x, y)| (x as f64 / k as f64, y as f64 / k as f64)).unwrap_or((w as f64 / 2.0, h as f64 / 2.0));
    for (cx, cy) in [(cx, cy), (w as f64 / 2.0, h as f64 / 2.0)] {
        for i in (-28..=28).filter(|i| *i != 0) {
            let f = 1.025f64.powi(i);
            try_(fits(every, &|x, y| ((x as f64 - cx) / f + cx, (y as f64 - cy) / f + cy)), Moved::Zoomed((f * 100.0).round() / 100.0));
        }
        for i in (-45..=45).filter(|i: &i32| i.abs() > 1) {
            let (sin, cos) = (i as f64 * 2.0).to_radians().sin_cos();
            try_(fits(every, &|x, y| { let (dx, dy) = (x as f64 - cx, y as f64 - cy); (dx * cos + dy * sin + cx, dy * cos - dx * sin + cy) }), Moved::Turned(i as f64 * 2.0));
        }
    }
    // Much better than any place would do: a picture full of marks fits everywhere a little.
    if best.0 > 0.84 && best.0 > 1.3 * any / tried.max(1) as f64 { best.1 } else { Moved::Otherwise }
}

/// One result for the sheet: its number, what was tried, what came of it.
pub struct Cell {
    pub n: usize,
    pub icon: Option<Bgra>,
    pub came: Option<Bgra>,
}

const DIGITS: [[u8; 7]; 10] = [[14, 17, 19, 21, 25, 17, 14], [4, 12, 4, 4, 4, 4, 14], [14, 17, 1, 2, 4, 8, 31], [31, 2, 4, 2, 1, 17, 14], [2, 6, 10, 18, 31, 2, 2],
    [31, 16, 30, 1, 1, 17, 14], [6, 8, 16, 30, 17, 17, 14], [31, 1, 2, 4, 8, 8, 8], [14, 17, 17, 14, 17, 17, 14], [14, 17, 17, 15, 1, 2, 12]];

fn number(to: &mut Rgb, n: usize, x: usize, y: usize) {
    let text: Vec<usize> = n.to_string().bytes().map(|b| (b - b'0') as usize).collect();
    let mut dot = |x: usize, y: usize, c: [u8; 3]| if x < to.width && y < to.height { let i = (y * to.width + x) * 3; to.data[i..i + 3].copy_from_slice(&c) };
    for (dx, dy) in (0..24).flat_map(|dy| (0..text.len() * 14 + 6).map(move |dx| (dx, dy))) {
        dot(x + dx, y + dy, [200, 20, 90]);
    }
    for (i, d) in text.iter().enumerate() {
        for (row, col) in (0..7).flat_map(|r| (0..5).map(move |c| (r, c))).filter(|(r, c)| DIGITS[*d][*r] >> (4 - c) & 1 == 1) {
            for (dx, dy) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
                dot(x + 5 + i * 14 + col * 2 + dx, y + 5 + row * 2 + dy, [255, 255, 255]);
            }
        }
    }
}

fn paste(to: &mut Rgb, part: &Bgra, x: usize, y: usize, most: (usize, usize)) -> (usize, usize) {
    // Small ones twice as large: a model reads a word of 11 pixels badly.
    let up = if part.width * 2 <= most.0 && part.height * 2 <= most.1 { 2 } else { 1 };
    let k = (part.width as f64 / most.0 as f64).max(part.height as f64 / most.1 as f64).max(1.0);
    let (small, _) = frame::downscale(part, ((part.width.max(part.height)) as f64 / k).floor().max(1.0) as usize);
    let (w, h) = (small.width * up, small.height * up);
    for (dx, dy) in (0..h).flat_map(|dy| (0..w).map(move |dx| (dx, dy))) {
        if x + dx < to.width && y + dy < to.height {
            let (i, j) = (((y + dy) * to.width + x + dx) * 3, (dy / up * small.width + dx / up) * 3);
            to.data[i..i + 3].copy_from_slice(&small.data[j..j + 3]);
        }
    }
    (w, h)
}

/// All results in one picture, four beside each other: the number, the button, and below it what came.
pub fn sheet(cells: &[Cell]) -> Rgb {
    const WIDE: usize = 300;
    let with = cells.iter().any(|c| c.came.is_some());
    let high = if with { 250 } else { 84 };
    let columns = 4.min(cells.len().max(1));
    let mut out = Rgb { width: columns * WIDE, height: cells.len().div_ceil(columns).max(1) * high, data: Vec::new() };
    out.data = vec![236; out.width * out.height * 3];
    for (i, c) in cells.iter().enumerate() {
        let (x, y) = (i % columns * WIDE, i / columns * high);
        if let Some(icon) = &c.icon {
            paste(&mut out, icon, x + 48, y + 6, (WIDE - 56, 72));
        }
        if let Some(came) = &c.came {
            paste(&mut out, came, x + 6, y + 84, (WIDE - 14, high - 92));
        }
        number(&mut out, c.n, x + 6, y + 8);
        for y in y..y + high - 2 {
            let i = (y * out.width + x + WIDE - 2) * 3;
            out.data[i..i + 3].copy_from_slice(&[150; 3]);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A program's window: a bar with icons on an even ground, and a drawing with many marks that are no buttons.
    fn window(k: usize, order: &[usize], seed: usize) -> (Bgra, Vec<Rect>) {
        let (width, height) = (900 * k, 600 * k);
        let mut b = Bgra { width, height, data: [170, 160, 150, 255].repeat(width * height) };
        fn fill(b: &mut Bgra, r: Rect, c: [u8; 3]) {
            for (x, y) in (r.y..r.y + r.height).flat_map(|y| (r.x..r.x + r.width).map(move |x| (x, y))) {
                let i = (y as usize * b.width + x as usize) * 4;
                b.data[i..i + 3].copy_from_slice(&c);
            }
        }
        let u = k as i32;
        fill(&mut b, Rect { x: 0, y: 540 * u, width: 900 * u, height: 60 * u }, [76; 3]);
        // Stripes and spots, as a part with holes has them.
        for i in 0..160 {
            let (x, y) = ((i * 53 + seed * 7) as i32 % 620 + 120, (i * 97 + seed * 13) as i32 % 380 + 70);
            fill(&mut b, Rect { x: x * u, y: y * u, width: (8 + i as i32 % 40) * u, height: (6 + i as i32 % 9) * u }, [(i * 37 % 200) as u8; 3]);
        }
        let mut at = Vec::new();
        for (place, icon) in order.iter().enumerate() {
            let r = Rect { x: (30 + place as i32 * 84) * u, y: 550 * u, width: 40 * u, height: 40 * u };
            for (cx, cy) in (0..5).flat_map(|y| (0..5).map(move |x| (x, y))) {
                let h = (icon * 7919 + (cx * 31 + cy * 17 + 3) as usize * 104_729) % 97;
                if h % 2 == 0 || cx == cy {
                    fill(&mut b, Rect { x: r.x + cx * 8 * u, y: r.y + cy * 8 * u, width: 8 * u, height: 8 * u }, [240; 3]);
                }
            }
            at.push(r);
        }
        (b, at)
    }
    fn shifted(b: &Bgra, from: impl Fn(f64, f64) -> (f64, f64)) -> Bgra {
        let mut out = b.clone();
        for (x, y) in (0..b.height).flat_map(|y| (0..b.width).map(move |x| (x, y))) {
            let (fx, fy) = from(x as f64, y as f64);
            let i = (y * b.width + x) * 4;
            let px = if fx >= 0.0 && fy >= 0.0 && (fx as usize) < b.width && (fy as usize) < b.height { let j = (fy as usize * b.width + fx as usize) * 4; [b.data[j], b.data[j + 1], b.data[j + 2]] } else { [170, 160, 150] };
            out.data[i..i + 3].copy_from_slice(&px);
        }
        out
    }

    #[test]
    fn the_buttons_of_a_bar_are_found_and_nothing_of_the_drawing() {
        for (k, scale) in [(1, 1.0), (2, 2.0)] {
            for seed in 0..12 {
                let (b, at) = window(k, &[1, 2, 3, 4, 5, 6, 7, 8, 9], seed);
                let found = buttons(&b, scale);
                for r in &at {
                    assert_eq!(found.iter().filter(|f| f.contains(r.center())).count(), 1, "{seed}: {r:?} in {found:?}");
                }
                assert_eq!(found.len(), at.len(), "seed {seed}, scale {scale}: {found:?}");
            }
        }
    }

    #[test]
    fn a_learned_button_is_found_again_elsewhere_and_on_another_scale_and_a_new_one_is_none_of_them() {
        let (b, at) = window(1, &[1, 2, 3, 4, 5, 6, 7], 3);
        let learned: Vec<Vec<u8>> = buttons(&b, 1.0).into_iter().filter_map(|r| patch(&b, r)).collect();
        assert_eq!(learned.len(), at.len());
        // In another order, two of them gone, one new.
        let (now, there) = window(2, &[7, 3, 1, 20, 5, 2], 8);
        let found = find(&now, 2.0, &learned);
        let place = |icon: usize| found[icon - 1].map(|r| r.center()).and_then(|c| there.iter().position(|t| t.contains(c)));
        assert_eq!([1, 2, 3, 4, 5, 6, 7].map(place), [Some(2), Some(5), Some(1), None, Some(4), None, Some(0)]);
    }

    #[test]
    fn how_a_view_moved_is_measured() {
        let (b, _) = window(1, &[], 5);
        let b = b.crop(Rect { x: 0, y: 0, width: 900, height: 530 }).unwrap();
        assert_eq!(moved(&b, &b, None), Moved::No);
        for (dx, dy) in [(100, 0), (-60, 40), (0, -120)] {
            let Moved::Shifted(x, y) = moved(&b, &shifted(&b, |x, y| (x - dx as f64, y - dy as f64)), None) else { panic!("{dx}, {dy}") };
            assert!((x - dx).abs() <= 8 && (y - dy).abs() <= 8, "{x}, {y} for {dx}, {dy}");
        }
        for f in [1.25, 0.8, 1.6] {
            let Moved::Zoomed(is) = moved(&b, &shifted(&b, |x, y| ((x - 450.0) / f + 450.0, (y - 265.0) / f + 265.0)), None) else { panic!("{f}") };
            assert!((is / f - 1.0).abs() < 0.05, "{is} for {f}");
        }
        for turn in [30.0f64, -20.0] {
            let (sin, cos) = turn.to_radians().sin_cos();
            let Moved::Turned(is) = moved(&b, &shifted(&b, |x, y| { let (x, y) = (x - 450.0, y - 265.0); (x * cos + y * sin + 450.0, y * cos - x * sin + 265.0) }), None) else { panic!("{turn}") };
            assert!((is - turn).abs() <= 4.0, "{is} for {turn}");
        }
        for other in [77, 101, 250] {
        assert_eq!(moved(&b, &window(1, &[], other).0.crop(Rect { x: 0, y: 0, width: 900, height: 530 }).unwrap(), None), Moved::Otherwise);
        }
    }

    #[test]
    fn where_something_came_is_one_place_and_the_sheet_has_a_cell_for_each() {
        let (a, _) = window(1, &[1, 2, 3], 1);
        let mut b = a.clone();
        b.black(Rect { x: 600, y: 100, width: 250, height: 300 });
        let (places, part) = different(&a, &b);
        assert!(places.len() == 1 && (places[0].center().x - 725).abs() < 32 && part > 0.1 && part < 0.25, "{places:?} {part}");
        assert_eq!(different(&a, &a), (Vec::new(), 0.0));
        let cells: Vec<Cell> = (1..=6).map(|n| Cell { n, icon: a.crop(Rect { x: 30, y: 550, width: 40, height: 40 }), came: (n % 2 == 0).then(|| a.clone()) }).collect();
        let s = sheet(&cells);
        assert_eq!((s.width, s.height), (1200, 500));
    }
}
