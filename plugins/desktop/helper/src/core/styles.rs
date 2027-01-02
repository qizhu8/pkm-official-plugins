//! Three ways of drawing that are three styles at first sight. Dots: colours mixed by dots beside each other, so that from some distance there are more of them
//! than the program has. Outlines: a poster, few even areas with smooth borders and a dark line around the forms. Sketch: light and dark by hatching that follows
//! the form. What is drawn is planned for the colours and pens this program has; nothing here knows a program or a picture.

use super::art::{self, edges, lab, nearest, parts, simpler, smooth, Painter, Pic, Stroke};
use super::easel::Rgb;

fn linear(c: Rgb) -> [f32; 3] { c.map(|v| (v as f32 / 255.0).powf(2.2)) }
fn shown(c: [f32; 3]) -> Rgb { c.map(|v| (v.clamp(0.0, 1.0).powf(1.0 / 2.2) * 255.0).round() as u8) }
fn light(c: [f32; 3]) -> f32 { c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722 }

/// A dark or pale picture drawn with few colours drowns: its lightness over all that the paper has, the middle not too dark, its colours a little stronger.
pub fn lit(pic: &Pic, strong: f32, half: f32) -> Pic {
    let mut all: Vec<f32> = pic.px.iter().step_by((pic.px.len() / 8000).max(1)).map(|c| lab(*c)[0]).collect();
    all.sort_by(f32::total_cmp);
    let at = |p: f32| all[((all.len() - 1) as f32 * p) as usize];
    let (low, high) = (at(0.01), at(0.99).max(at(0.01) + 0.2));
    let middle = ((at(0.5) - low) / (high - low)).clamp(0.05, 0.95);
    let bend = if middle < half { (half.ln() / middle.ln()).clamp(0.5, 1.0) } else { 1.0 };
    let px = pic.px.iter().map(|c| {
        let l = lab(*c)[0];
        let to = ((l - low) / (high - low)).clamp(0.0, 1.0).powf(bend);
        // Two thirds of the way: it stays the same picture.
        let to = l + (to - l) * 0.7;
        let y = |l: f32| if l > 0.08 { ((l + 0.16) / 1.16).powi(3) } else { l / 9.033 };
        let (k, v) = ((y(to) / y(l).max(0.002)).min(6.0), linear(*c));
        let g = light(v) * k;
        shown(v.map(|v| g + (v * k - g) * strong))
    }).collect();
    Pic::new(pic.w, pic.h, px)
}

/// How far two colours are apart when the tint matters more than the lightness; a grey is no colour of something that has one.
fn kin(want: [f32; 3], has: [f32; 3]) -> f32 {
    let strong = |c: [f32; 3]| c[1].hypot(c[2]);
    let (a, b) = (strong(want), strong(has));
    let pale = if b < 0.06 && a > 0.05 { (a - 0.02).powi(2) * 6.0 } else { 0.0 };
    // Teal is no blue, however near its numbers are; and what is hardly coloured gets no strong colour.
    let same = if a > 0.02 && b > 0.02 { (want[1] * has[1] + want[2] * has[2]) / (a * b) } else { 1.0 };
    let pale = pale + ((1.0 - same) * b * 2.2).powi(2) + (b - a * 2.0 - 0.05).max(0.0).powi(2) * 2.0;
    (want[0] - has[0]).powi(2) * 0.9 + (want[1] - has[1]).powi(2) * 2.2 + (want[2] - has[2]).powi(2) * 1.6 + pale
}

/// In a dark place a dot whose colour is much stronger than the place itself is seen as a speck, however well it evens out.
fn loud(place: [f32; 3], dot: [f32; 3]) -> f32 {
    let more = (dot[1].hypot(dot[2]) - place[1].hypot(place[2]) - 0.05).max(0.0);
    more * more * 6.0 * ((0.5 - place[0]) / 0.25).clamp(0.0, 1.0)
}

/// Where somebody looks first: skin, and what stands out from what is around it. 0 to 1 for each pixel.
pub fn telling(pic: &Pic) -> Vec<f32> {
    let labs: Vec<[f32; 3]> = pic.px.iter().map(|c| lab(*c)).collect();
    let r = (pic.w.max(pic.h) / 60).max(2);
    let skin: Vec<f32> = labs.iter().map(|c| { let (s, hue) = (c[1].hypot(c[2]), c[2].atan2(c[1]).to_degrees()); ((0.3..0.93).contains(&c[0]) && (0.08..0.5).contains(&s) && (18.0..78.0).contains(&hue)) as u8 as f32 }).collect();
    let l: Vec<f32> = labs.iter().map(|c| c[0]).collect();
    let (near, wide, skin) = (art::blur(&l, pic.w, pic.h, r), art::blur(&l, pic.w, pic.h, r * 6), art::blur(&skin, pic.w, pic.h, r));
    let detail: Vec<f32> = art::blur(&l.iter().zip(&near).map(|(a, b)| (a - b).abs()).collect::<Vec<_>>(), pic.w, pic.h, r);
    (0..l.len()).map(|k| (skin[k] * 0.9 * (detail[k] * 14.0).min(1.0) + (near[k] - wide[k]).abs() * 0.9 + detail[k] * 2.0).clamp(0.0, 1.0)).collect()
}

/// The colour of every dot: what one of them is off is given on to its neighbours.
fn mixed(pic: &Pic, palette: &[Rgb]) -> Vec<usize> {
    let (w, h) = (pic.w, pic.h);
    let (has, light): (Vec<[f32; 3]>, Vec<[f32; 3]>) = (palette.iter().map(|c| lab(*c)).collect(), palette.iter().map(|c| linear(*c)).collect());
    let mut off = vec![[0f32; 3]; w * h];
    let mut out = vec![0; w * h];
    for y in 0..h {
        for i in 0..w {
            // One row to the right, the next one to the left: else it draws worms.
            let (x, on) = if y % 2 == 0 { (i, 1i32) } else { (w - 1 - i, -1) };
            let k = y * w + x;
            let own = linear(pic.px[k]);
            let want = [0, 1, 2].map(|c| (own[c] + off[k][c].clamp(-0.35, 0.35)).clamp(0.0, 1.0));
            let l = lab(shown(want));
            // Not one that has nothing to do with this place, however well it would even out.
            let near = lab(pic.px[k]);
            let c = (0..palette.len()).min_by(|a, b| {
                let d = |i: usize| { let far = |p: [f32; 3], q: [f32; 3]| (p[0] - q[0]).powi(2) + (p[1] - q[1]).powi(2) * 1.3 + (p[2] - q[2]).powi(2) * 1.3; // A green dot in brown evens out, too, and is seen as a speck: another tint costs more than another lightness.
                    let tint = { let (p, q) = (near[1].hypot(near[2]), has[i][1].hypot(has[i][2])); let same = if p > 0.02 && q > 0.02 { (near[1] * has[i][1] + near[2] * has[i][2]) / (p * q) } else { 1.0 }; (1.0 - same) * q * 0.55 };
                    far(l, has[i]) + far(near, has[i]) * 0.12 + tint * tint + loud(near, has[i]) };
                d(*a).total_cmp(&d(*b))
            }).unwrap_or(0);
            out[k] = c;
            let rest = [0, 1, 2].map(|i| want[i] - light[c][i]);
            for (dx, dy, part) in [(on, 0, 7.0), (-on, 1, 3.0), (0, 1, 5.0), (on, 1, 1.0)] {
                let (nx, ny) = (x as i32 + dx, y + dy as usize);
                if nx >= 0 && (nx as usize) < w && ny < h { for c in 0..3 { off[ny * w + nx as usize][c] += rest[c] * part / 16.0; } }
            }
        }
    }
    out
}

/// What sets a dot: a pen as broad as the dot, or a thinner one that goes to and fro in it.
#[derive(Clone, Copy)]
pub struct Nib { pub pen: usize, side: i32, thin: i32 }
impl Nib {
    /// Those for dots on such a paper, the finest first. Where no pen has a size that is right for them the finest one makes them.
    fn all(pens: &[i32], w: usize, h: usize) -> Vec<Nib> {
        let most = (w.min(h) as i32 / 40).max(6);
        let mut all: Vec<Nib> = (0..pens.len()).filter(|i| (2..=most).contains(&pens[*i])).map(|i| Nib { pen: i, side: pens[i], thin: pens[i] }).collect();
        all.sort_by_key(|n| n.side);
        let finest = all.first().map_or(i32::MAX, |n| n.side);
        if let Some(pen) = (0..pens.len()).filter(|i| (1..=most).contains(&pens[*i]) && finest > 4 && pens[*i] * 3 < finest).min_by_key(|i| pens[*i]) {
            all.insert(0, Nib { pen, side: pens[pen] * 3, thin: pens[pen] });
        }
        all
    }
    /// How many movements one costs.
    fn cost(&self) -> f64 { if self.side == self.thin { 3.0 } else { (self.side / self.thin * 2 + 2) as f64 } }
    /// `long`: so many beside each other in one go.
    fn points(&self, x: i32, y: i32, long: i32) -> Vec<(i32, i32)> {
        if self.side == self.thin && long < 2 { return vec![(x, y)]; }
        let from = |v: i32| v - self.side / 2 + self.thin / 2;
        let (left, right) = (from(x), from(x) + self.side * long - self.thin);
        (0..self.side / self.thin).flat_map(|i| { let v = from(y) + i * self.thin; if i % 2 == 0 { [(left, v), (right, v)] } else { [(right, v), (left, v)] } }).collect()
    }
}

/// Dots of one size beside each other, each in one colour of this program.
pub struct Dots { pub nib: Nib, w: usize, h: usize, cell: f64, is: Vec<usize>, first: Vec<f32> }
/// With the finest pens for which there is time (`most` movements), the larger ones first: all of the paper has its dots then, however early it ends, and finer
/// ones come over them, first where somebody looks first.
pub fn dots(lit: &Pic, painter: &Painter, most: usize) -> Vec<Dots> {
    let mut out: Vec<Dots> = Vec::new();
    let mut left = most as f64;
    for nib in Nib::all(&painter.pens, lit.w, lit.h).into_iter().rev() {
        let cell = nib.side as f64 * if nib.side == nib.thin { 0.95 } else { 1.0 };
        let (w, h) = (((lit.w as f64 / cell) as usize).max(1), ((lit.h as f64 / cell) as usize).max(1));
        // About half of them have their colour from what lies under them.
        let cost = (w * h) as f64 * 0.57 * nib.cost();
        // All of them, or at least those where it matters.
        if !out.is_empty() && cost * 0.35 > left { break; }
        // A larger one that leaves no time for the next is left out.
        left -= cost;
        let small = lit.scaled(w, h);
        out.push(Dots { nib, is: mixed(&small, &painter.palette), first: telling(&small), w, h, cell });
    }
    // Two sizes are enough: the rest is time for the finer ones.
    if out.len() > 2 { out.drain(..out.len() - 2); }
    out
}
impl Dots {
    /// Those that are not there yet, by what is seen: colour after colour, in each those first where somebody looks first.
    pub fn strokes(&self, pic: &Pic, palette: &[Rgb], seen: &Pic) -> Vec<Stroke> {
        let mut all: Vec<(usize, bool, (i32, i32), i32)> = Vec::new();
        let made = self.nib.side != self.nib.thin;
        for y in 0..self.h { let mut was = usize::MAX; for x in 0..self.w {
            let (k, at) = (y * self.w + x, (((x as f64 + 0.5) * self.cell) as i32, ((y as f64 + 0.5) * self.cell) as i32));
            let at = (at.0.min(pic.w as i32 - 1), at.1.min(pic.h as i32 - 1));
            let c = self.is[k];
            if seen.px[at.1 as usize * seen.w + at.0 as usize].iter().zip(palette[c]).all(|(a, b)| a.abs_diff(b) <= 24) { was = usize::MAX; continue; }
            // A thin pen does those of one colour beside each other in one go.
            if made && was == c { if let Some(a) = all.last_mut() { a.3 += 1; a.1 &= self.first[k] <= 0.2; continue; } }
            was = c;
            all.push((c, self.first[k] <= 0.2, at, 1));
        } }
        all.sort_by_key(|a| (a.1, a.0, a.2.1, a.2.0));
        let inside = |p: (i32, i32)| (p.0.clamp(0, pic.w as i32 - 1), p.1.clamp(0, pic.h as i32 - 1));
        all.into_iter().map(|a| Stroke { colour: a.0, pen: Some(self.nib.pen), points: self.nib.points(a.2.0, a.2.1, a.3).into_iter().map(inside).collect() }).collect()
    }
}

/// How far its colours are from the picture's, seen from some distance (0 to about 100).
pub fn off(pic: &Pic, on: &Pic) -> f64 {
    pic.blurred(2).px.iter().zip(on.blurred(2).px).map(|(a, b)| { let (a, b) = (lab(*a), lab(b)); (a[0] - b[0]).hypot((a[1] - b[1]).hypot(a[2] - b[2])) as f64 }).sum::<f64>() / on.px.len() as f64 * 100.0
}
/// A place on the paper that has nothing to do with the picture, as a label or a tip that lies on it: even places of some size, all of them far off, while
/// the rest is not. A colour that this program does not have is no such thing. Where it is.
pub fn strange(want: &Pic, seen: &Pic, palette: &[Rgb]) -> Option<super::Rect> {
    const CELL: usize = 8;
    let (w, h) = (want.w / CELL, want.h / CELL);
    if w < 8 || h < 8 { return None; }
    let can = Pic::new(want.w, want.h, want.px.iter().map(|c| palette[nearest(palette, *c)]).collect());
    let (a, b, can) = (want.scaled(w, h), seen.scaled(w, h), can.scaled(w, h));
    let apart = |a: Rgb, b: Rgb| { let (a, b) = (lab(a), lab(b)); (a[0] - b[0]).hypot((a[1] - b[1]).hypot(a[2] - b[2])) };
    let far: Vec<f32> = (0..w * h).map(|k| apart(a.px[k], b.px[k]).min(apart(can.px[k], b.px[k]))).collect();
    let usual = { let mut all = far.clone(); all.sort_by(f32::total_cmp); all[all.len() * 9 / 10] };
    let off: Vec<bool> = far.iter().map(|v| *v > (usual * 2.0).max(0.3)).collect();
    let (of, all) = parts(&off, w);
    let (id, _) = all.iter().enumerate().filter(|(_, p)| p.0 && p.1 >= 6).max_by_key(|(_, p)| p.1)?;
    let at: Vec<(usize, usize)> = (0..w * h).filter(|k| of[*k] == id as u32).map(|k| (k % w, k / w)).collect();
    let (x0, x1) = (at.iter().map(|p| p.0).min()?, at.iter().map(|p| p.0).max()?);
    let (y0, y1) = (at.iter().map(|p| p.1).min()?, at.iter().map(|p| p.1).max()?);
    // Filled, as such a thing is; a thin winding part is a hard edge of the picture.
    if at.len() * 10 < (x1 - x0 + 1) * (y1 - y0 + 1) * 6 { return None; }
    let (l, t) = ((x0 * CELL).saturating_sub(4), (y0 * CELL).saturating_sub(4));
    let (r, u) = (((x1 + 1) * CELL + 4).min(want.w), ((y1 + 1) * CELL + 4).min(want.h));
    Some(super::Rect { x: l as i32, y: t as i32, width: (r - l) as i32, height: (u - t) as i32 })
}

/// What all these strokes make of white paper.
pub fn meant(all: &[Stroke], palette: &[Rgb], pens: &[i32], (w, h): (usize, usize)) -> Pic {
    let mut on = Pic::new(w, h, vec![[255; 3]; w * h]);
    draws(&mut on, palette, pens, all);
    on
}

/// Where the paper is not as it should be by what was sent (`on`), in pieces of some length: what has to be drawn there, and how many pixels it is.
/// Nothing to draw, but the number, when it is another drawing altogether.
#[cfg(test)]
pub fn unlike(on: &Pic, seen: &Pic, palette: &[Rgb], pens: &[i32]) -> (Vec<Stroke>, usize) { let (all, size, _) = wrong(on, seen, palette, pens); (all, size) }
/// The same, and how long the longest piece is: a line across the picture is seen, however few pixels it has; specks among dots are not.
pub fn wrong(on: &Pic, seen: &Pic, palette: &[Rgb], pens: &[i32]) -> (Vec<Stroke>, usize, usize) {
    let (w, h) = (seen.w, seen.h);
    let apart = |a: Rgb, b: Rgb| a.iter().zip(b).map(|(a, b)| a.abs_diff(b) as u32).max().unwrap_or(0);
    let odd: Vec<bool> = (0..w * h).map(|k| {
        let (x, y) = (k % w, k / w);
        // One pixel beside it is right, too: each program rounds in its own way.
        (y.saturating_sub(1)..=(y + 1).min(h - 1)).flat_map(|v| (x.saturating_sub(1)..=(x + 1).min(w - 1)).map(move |u| v * w + u)).all(|k2| apart(seen.px[k], on.px[k2]) > 40)
    }).collect();
    // So much that drawing over it helps nothing, as with another pen than was thought: it is told all the same.
    let much = odd.iter().filter(|o| **o).count();
    if much * 5 > w * h { return (Vec::new(), much, w.max(h)); }
    // Among mixed dots a line has gaps where it happens to be right: pieces are joined over two pixels.
    let near = art::blur(&odd.iter().map(|o| *o as u8 as f32).collect::<Vec<_>>(), w, h, 1);
    let joined: Vec<bool> = near.iter().map(|v| *v > 0.03).collect();
    let (of, all) = parts(&joined, w);
    let mut count = vec![0usize; all.len()];
    (0..w * h).filter(|k| odd[*k]).for_each(|k| count[of[k] as usize] += 1);
    let long = |id: u32| count[id as usize] >= 12;
    let mut around = vec![(w, 0usize, h, 0usize); all.len()];
    for k in (0..w * h).filter(|k| odd[*k] && long(of[*k])) {
        let (a, x, y) = (&mut around[of[k] as usize], k % w, k / w);
        *a = (a.0.min(x), a.1.max(x), a.2.min(y), a.3.max(y));
    }
    let longest = around.iter().filter(|a| a.0 <= a.1).map(|a| (a.1 - a.0).max(a.3 - a.2) + 1).max().unwrap_or(0);
    let Some(pen) = (0..pens.len()).min_by_key(|i| pens[*i]) else { return (Vec::new(), 0, 0) };
    let (mut out, mut size) = (Vec::new(), 0);
    let step = pens[pen].max(1) as usize;
    for y in 0..h {
        let mut x = 0;
        while x < w {
            let k = y * w + x;
            if !odd[k] || !long(of[k]) { x += 1; continue; }
            let from = x;
            while x < w && odd[y * w + x] && on.px[y * w + x] == on.px[k] { x += 1; }
            size += x - from;
            if y % step == 0 || y == 0 || !odd[k - w] { out.push(Stroke { colour: nearest(palette, on.px[k]), pen: Some(pen), points: if x - from > 1 { vec![(from as i32, y as i32), (x as i32 - 1, y as i32)] } else { vec![(from as i32, y as i32)] } }); }
        }
    }
    (neighbours(out), size, longest)
}

/// Colour after colour, each stroke beside the one before it where there is one, from the end that is nearer: a line that comes from one to the next by mistake
/// lies where it should be then.
pub fn neighbours(all: Vec<Stroke>) -> Vec<Stroke> {
    const CELL: i32 = 16;
    let mut out: Vec<Stroke> = Vec::with_capacity(all.len());
    let mut colours: Vec<usize> = all.iter().map(|s| s.colour).collect();
    colours.sort_unstable();
    colours.dedup();
    for c in colours {
        // By where their ends are.
        let mut left: std::collections::BTreeMap<(i32, i32), Vec<usize>> = Default::default();
        let ends = |i: usize| { let p = &all[i].points; [p[0], p[p.len() - 1]] };
        let cell = |p: (i32, i32)| (p.1.div_euclid(CELL), p.0.div_euclid(CELL));
        for i in (0..all.len()).filter(|i| all[*i].colour == c) {
            for e in ends(i) { left.entry(cell(e)).or_default().push(i); }
        }
        let mut used = vec![false; all.len()];
        let mut at: Option<(i32, i32)> = None;
        loop {
            let near = at.and_then(|p| {
                let (cy, cx) = cell(p);
                (cy - 1..=cy + 1).flat_map(|y| (cx - 1..=cx + 1).map(move |x| (y, x))).filter_map(|k| left.get(&k)).flatten().filter(|i| !used[**i])
                    .flat_map(|i| { let [a, b] = ends(*i); [(a, *i, false), (b, *i, true)] }).min_by_key(|(q, i, _)| ((q.0 - p.0).pow(2) + (q.1 - p.1).pow(2), *i)).map(|(_, i, turned)| (i, turned))
            });
            // None beside it: the next one from the top.
            let Some((i, turned)) = near.or_else(|| {
                while let Some((k, v)) = left.first_key_value() {
                    if let Some(i) = v.iter().find(|i| !used[**i]) { return Some((*i, false)); }
                    let k = *k;
                    left.remove(&k);
                }
                None
            }) else { break };
            used[i] = true;
            let mut s = all[i].clone();
            if turned { s.points.reverse(); }
            at = s.points.last().copied();
            out.push(s);
        }
    }
    out
}

/// Whether mixing dots makes it more like the picture than its nearest colours do, in the time there is (`most` movements): with a photo it does, with an even
/// picture or in a few seconds it does not. Both are tried without the program.
pub fn mixing(pic: &Pic, lit: &Pic, plain: &Painter, seen: &Pic, most: usize) -> bool {
    let draw = |on: &mut Pic, all: &[Stroke], left: &mut usize| for s in all.chunks(200) {
        let cost = art::cost(s);
        if cost > *left { *left = 0; break; }
        draws(on, &plain.palette, &plain.pens, s);
        *left -= cost;
    };
    let ground = lit.blurred((pic.w.max(pic.h) / 90).max(2));
    let under = Painter::new(&ground, plain.palette.clone(), Vec::new(), Some(plain.pens.clone()));
    let (mut a, mut left) = (seen.clone(), most * 8 / 10);
    for _ in 0..2 { let s = under.next(&ground, &a, most / 10); draw(&mut a, &s, &mut left); }
    for d in dots(lit, &under, left) { let s = d.strokes(pic, &plain.palette, &a); draw(&mut a, &s, &mut left); }
    let (mut b, mut left) = (seen.clone(), most);
    for _ in 0..5 { let s = plain.next(pic, &b, left * 4 / 10); if s.is_empty() { break; } draw(&mut b, &s, &mut left); }
    let (mixed, plain) = ((art::likeness(pic, &a), off(pic, &a)), (art::likeness(pic, &b), off(pic, &b)));
    // Nearer in its colours from some distance; the forms it lacks yet come with what `better` does afterwards.
    // Where the program has colours that were mixed for this picture, even areas are as near already, and dots would only make them rough.
    mixed.0 > plain.0 || plain.0 < 80.0 && mixed.0 > plain.0 * 0.85 && mixed.1 < plain.1
}

/// The map of what is still wrong, turned into strokes: seen from some distance (`seen` against `want`, both a little blurred), a dot goes where it makes
/// the most of it right, in the colour that does it, first where somebody looks first. So more time always makes it better. It ends after `most` movements
/// or where no dot helps any more.
pub fn better(want: &Pic, seen: &Pic, palette: &[Rgb], pens: &[i32], most: usize) -> Vec<Stroke> {
    let (w, h) = (want.w, want.h);
    let mut fit = Nib::all(pens, w, h);
    fit.truncate(2);
    let Some(thin) = fit.first().map(|n| n.side) else { return Vec::new() };
    let far = ((w.max(h) as f32 / 320.0).round() as usize).max(1);
    let twice = |v: &[f32]| art::blur(&art::blur(v, w, h, far), w, h, far);
    let (has, tints): (Vec<[f32; 3]>, Vec<[f32; 3]>) = palette.iter().map(|c| (linear(*c), lab(*c))).unzip();
    let goal: Vec<[f32; 3]> = want.px.iter().map(|c| linear(*c)).collect();
    // In the dark a small difference is seen, too.
    let weight: Vec<f32> = telling(want).iter().zip(&goal).map(|(t, c)| (0.35 + t) * (light(*c) + 0.03).powf(-1.0)).collect();
    const TINT: [f32; 3] = [0.8, 1.3, 0.9];
    let mut on = seen.clone();
    let mut out: Vec<Stroke> = Vec::new();
    let mut spent = 0;
    // How much of a dot stays in its own place after the blur.
    let stays: Vec<f32> = fit.iter().map(|p| { let n = 8 * far + p.side as usize * 2 + 3; let mut v = Pic::new(n, n, vec![[0; 3]; n * n]); draws(&mut v, &[[255; 3]], pens, &[Stroke { colour: 0, pen: Some(p.pen), points: p.points(n as i32 / 2, n as i32 / 2, 1) }]); let v: Vec<f32> = v.px.iter().map(|c| c[0] as f32 / 255.0).collect(); let b = art::blur(&art::blur(&v, n, n, far), n, n, far); b.iter().zip(&v).map(|(a, b)| a * b).sum::<f32>() / v.iter().sum::<f32>() }).collect();
    for _ in 0..10 {
        let is: Vec<[f32; 3]> = on.px.iter().map(|c| linear(*c)).collect();
        let part = |c: usize| twice(&(0..w * h).map(|k| is[k][c] - goal[k][c]).collect::<Vec<_>>());
        let off = [part(0), part(1), part(2)];
        let mut all: Vec<(f32, usize, usize, i32, i32)> = Vec::new();
        for (n, nib) in fit.iter().enumerate() {
            let p = nib.side;
            let (step, r) = ((p / 2).max(1), p / 2);
            for y in (r..h as i32 - r).step_by(step as usize) { for x in (r..w as i32 - r).step_by(step as usize) {
                let (mut e, mut m, mut g, mut many) = ([0f32; 3], [0f32; 3], [0f32; 3], 0f32);
                for v in y - r..=y + r { for u in x - r..=x + r { if (u - x).pow(2) + (v - y).pow(2) <= r * r + 1 { let k = v as usize * w + u as usize; for c in 0..3 { e[c] += off[c][k]; m[c] += is[k][c]; g[c] += goal[k][c]; } many += 1.0; } } }
                let place = lab(shown(g.map(|v| v / many)));
                let win = |i: usize| (0..3).map(|c| { let (e, m, g, d) = (e[c] / many, m[c] / many, g[c] / many, has[i][c] - m[c] / many); -TINT[c] * (2.0 * e * d + stays[n] * d * d + 0.10 * ((has[i][c] - g).powi(2) - (m - g).powi(2))) }).sum::<f32>() - loud(place, tints[i]) * 0.06;
                let (i, won) = (0..palette.len()).map(|i| (i, win(i))).max_by(|a, b| a.1.total_cmp(&b.1)).unwrap_or((0, 0.0));
                let won = won * many * weight[y as usize * w + x as usize];
                if won > 0.004 * (thin * thin) as f32 { all.push((won / nib.cost() as f32 * 3.0, n, i, x, y)); }
            } }
        }
        all.sort_by(|a, b| b.0.total_cmp(&a.0));
        // Those near each other change each other's place: only the best of them, then it is looked at again.
        let mut taken = vec![false; w * h];
        let mut round: Vec<Stroke> = Vec::new();
        for (_, nib, colour, x, y) in all {
            let nib = fit[nib];
            if spent + round.len() * nib.cost() as usize > most { break; }
            if taken[y as usize * w + x as usize] { continue; }
            let r = (nib.side + 1).max(far as i32 * 2);
            for v in (y - r).max(0)..(y + r).min(h as i32) { for u in (x - r).max(0)..(x + r).min(w as i32) { taken[v as usize * w + u as usize] = true; } }
            round.push(Stroke { colour, pen: Some(nib.pen), points: nib.points(x, y, 1) });
        }
        if round.len() < 12 { break; }
        round.sort_by_key(|s| (s.pen, s.colour, s.points[0].1, s.points[0].0));
        draws(&mut on, palette, pens, &round);
        spent += art::cost(&round);
        out.extend(round);
        if spent >= most { break; }
    }
    out
}

/// Few even areas: which colour each pixel has.
pub struct Poster { pub flat: Pic, is: Vec<usize>, lit: Pic }
pub fn poster(lit: &Pic, palette: &[Rgb], most: usize) -> Poster {
    let (w, h) = (lit.w, lit.h);
    let calm = lit.blurred(1).blurred(1);
    let has: Vec<[f32; 3]> = palette.iter().map(|c| lab(*c)).collect();
    // Which colours it needs is seen on a small one, too.
    let by = (w.max(h) as f32 / 100.0).max(1.0);
    let small = calm.scaled(((w as f32 / by) as usize).max(8), ((h as f32 / by) as usize).max(8));
    let wants: Vec<[f32; 3]> = small.px.iter().map(|c| lab(*c)).collect();
    let weight = telling(&small);
    // Those with which all of it is off the least, one after the other.
    let mut few: Vec<usize> = Vec::new();
    let mut off = vec![f32::MAX; wants.len()];
    while few.len() < most.min(palette.len()) {
        let best = (0..palette.len()).filter(|i| !few.contains(i)).map(|i| (i, wants.iter().zip(&off).zip(&weight).map(|((c, o), s)| kin(*c, has[i]).min(*o).min(2.0) * (0.6 + s)).sum::<f32>())).min_by(|a, b| a.1.total_cmp(&b.1));
        let (Some((i, sum)), had) = (best, off.iter().zip(&weight).map(|(o, s)| o.min(2.0) * (0.6 + s)).sum::<f32>()) else { break };
        if few.len() >= 5 && had - sum < had * 0.015 { break; }
        few.push(i);
        for (o, c) in off.iter_mut().zip(&wants) { *o = o.min(kin(*c, has[i])); }
    }
    let of = |c: Rgb| { let l = lab(c); few.iter().copied().min_by(|a, b| kin(l, has[*a]).total_cmp(&kin(l, has[*b]))).unwrap_or(0) };
    // Colours that nobody could tell apart are looked for once.
    let mut known = vec![usize::MAX; 1 << 18];
    let first: Vec<usize> = calm.px.iter().map(|c| {
        let k = (c[0] as usize >> 2) << 12 | (c[1] as usize >> 2) << 6 | c[2] as usize >> 2;
        if known[k] == usize::MAX { known[k] = of(*c); }
        known[k]
    }).collect();
    // Smooth borders: each pixel as most of those around it; and no specks.
    let mut is = first.clone();
    let r = (w.max(h) as i32 / 260).max(2);
    for _ in 0..2 {
        let mut count: Vec<Vec<f32>> = Vec::new();
        for c in &few { count.push(art::blur(&is.iter().map(|v| (v == c) as u8 as f32).collect::<Vec<_>>(), w, h, (r / 2).max(1) as usize)); }
        is = (0..w * h).map(|k| few[(0..few.len()).max_by(|a, b| count[*a][k].total_cmp(&count[*b][k])).unwrap_or(0)]).collect();
    }
    let flat = |is: &[usize]| Pic::new(w, h, is.iter().map(|c| palette[*c]).collect());
    // Where somebody looks first, as at a face, the form is in the small areas: less smoothed there, and much smaller ones stay.
    let near = telling(&calm);
    for k in 0..w * h { if near[k] > 0.3 { is[k] = first[k]; } }
    let least = (w * h / 2200).max(12);
    // On a small paper a fifth of it would be a speck.
    let fine = (least as f32 / 16.0).clamp(1.0, 5.0);
    is = art::areas_by(&flat(&is), palette, least, &|k| if near[k] > 0.3 { fine } else { 1.0 });
    Poster { flat: flat(&is), is, lit: calm }
}
impl Poster {
    /// The dark line around the forms: along the borders of the areas where the picture itself has an edge; each border once.
    /// `pic`: the picture as it is; `most` movements are for the lines inside.
    pub fn lines(&self, pic: &Pic, palette: &[Rgb], pens: &[i32], most: usize) -> Vec<Stroke> {
        let (w, h) = (self.flat.w, self.flat.h);
        let dark = (0..palette.len()).min_by(|a, b| lab(palette[*a])[0].total_cmp(&lab(palette[*b])[0])).unwrap_or(0);
        let want = (w.max(h) as f32 / 260.0).clamp(1.6, 4.0);
        let near = |p: f32| (0..pens.len()).min_by(|a, b| (pens[*a] as f32 - p).abs().total_cmp(&(pens[*b] as f32 - p).abs())).unwrap_or(0);
        let (thin, thick) = (near(want), near(want * 1.7));
        let labs: Vec<[f32; 3]> = self.lit.px.iter().map(|c| lab(*c)).collect();
        let at = |x: i32, y: i32| labs[y.clamp(0, h as i32 - 1) as usize * w + x.clamp(0, w as i32 - 1) as usize];
        let reach = (w.max(h) as i32 / 150).max(2);
        // How different the picture is on both sides of a border.
        let edge = |x: i32, y: i32| [(reach, 0), (0, reach), (reach, reach), (reach, -reach)].iter().map(|(dx, dy)| { let (a, b) = (at(x - dx, y - dy), at(x + dx, y + dy)); (a[0] - b[0]).abs() + (a[1] - b[1]).hypot(a[2] - b[2]) }).fold(0f32, f32::max);
        let mut done = vec![false; w * h];
        let mut out: Vec<(f32, Stroke)> = Vec::new();
        for (_, line) in edges(&self.is, usize::MAX, w, h) {
            // A border at the edge of the picture is none, nor one that has its line already.
            let line: Vec<((i32, i32), f32)> = line.into_iter().map(|(x, y)| ((x, y), if x <= 1 || y <= 1 || x >= w as i32 - 2 || y >= h as i32 - 2 || done[y as usize * w + x as usize] { 0.0 } else { edge(x, y) })).collect();
            let mut run: Vec<(i32, i32)> = Vec::new();
            let mut sum = 0f32;
            let mut ends = |run: &mut Vec<(i32, i32)>, sum: &mut f32| {
                if run.len() as i32 > reach * 4 {
                    let mean = *sum / run.len() as f32;
                    for (x, y) in run.iter() { for (dx, dy) in (-2..=2).flat_map(|a| (-2..=2).map(move |b| (a, b))) { let (x, y) = (x + dx, y + dy); if x >= 0 && y >= 0 && (x as usize) < w && (y as usize) < h { done[y as usize * w + x as usize] = true; } } }
                    let points = simpler(&smooth(run), 0.8);
                    out.push((mean * run.len() as f32, Stroke { colour: dark, pen: Some(if mean > 0.42 { thick } else { thin }), points }));
                }
                (*run, *sum) = (Vec::new(), 0.0);
            };
            for ((x, y), e) in line {
                if e > 0.16 { run.push((x, y)); sum += e; } else { ends(&mut run, &mut sum); }
            }
            ends(&mut run, &mut sum);
        }
        // And the lines inside of the forms: eyes, hands, folds. They have no border between two areas.
        let inner = art::sketch(pic, most);
        for s in inner.strokes.into_iter().filter(|s| s.colour >= 2) {
            let free = s.points.iter().filter(|p| !done[p.1 as usize * w + p.0 as usize]).count();
            if free * 2 > s.points.len() { out.push((0.0, Stroke { colour: dark, pen: Some(near(want)), points: s.points })); }
        }
        out.sort_by(|a, b| b.0.total_cmp(&a.0));
        out.into_iter().map(|o| o.1).collect()
    }
}

/// As a hand would do it: round pens.
pub fn draws(on: &mut Pic, palette: &[Rgb], pens: &[i32], all: &[Stroke]) {
    for s in all {
        let r = pens[s.pen.unwrap_or(0)] as f32 / 2.0;
        let mut dot = |x: f32, y: f32| for v in (y - r).ceil() as i32..=(y + r) as i32 { for u in (x - r).ceil() as i32..=(x + r) as i32 { if u >= 0 && v >= 0 && (u as usize) < on.w && (v as usize) < on.h && (u as f32 - x).hypot(v as f32 - y) <= r + 0.1 { on.px[v as usize * on.w + u as usize] = palette[s.colour]; } } };
        for q in s.points.windows(2).map(|q| (q[0], q[1])).chain((s.points.len() == 1).then(|| (s.points[0], s.points[0]))) {
            let n = (q.1.0 - q.0.0).abs().max((q.1.1 - q.0.1).abs()).max(1);
            for i in 0..=n { dot(q.0.0 as f32 + (q.1.0 - q.0.0) as f32 * i as f32 / n as f32, q.0.1 as f32 + (q.1.1 - q.0.1) as f32 * i as f32 / n as f32); }
        }
    }
}
/// The poster as it is meant to be: its areas with its lines on them. By that it is judged, not by the colours it leaves out on purpose.
pub fn sheet(pic: &Pic, palette: &[Rgb], pens: &[i32], most: usize) -> Pic {
    let p = poster(&lit(pic, 1.6, 0.45), palette, 12);
    let mut on = p.flat.clone();
    draws(&mut on, palette, pens, &p.lines(pic, palette, pens, most));
    on
}
/// So many movements are for the lines inside of the forms, whatever time there is: how it is judged does not hang on it.
pub const INNER: usize = 6000;

/// In which of four directions the hatching runs at each place: along the form, across the way it gets lighter. Even over some distance.
pub fn flow(g: &[f32], w: usize, h: usize, r: usize) -> Vec<u8> {
    let at = |x: usize, y: usize| g[y * w + x];
    let (mut a, mut b) = (vec![0f32; w * h], vec![0f32; w * h]);
    for y in 1..h.saturating_sub(1) { for x in 1..w.saturating_sub(1) {
        let (dx, dy) = (at(x + 1, y) - at(x - 1, y), at(x, y + 1) - at(x, y - 1));
        (a[y * w + x], b[y * w + x]) = (dx * dx - dy * dy, 2.0 * dx * dy);
    } }
    let (a, b) = (art::blur(&a, w, h, r), art::blur(&b, w, h, r));
    a.iter().zip(&b).map(|(a, b)| {
        // Twice the angle in which it gets lighter; the hatching is across it.
        let along = (b.atan2(*a) / 2.0).to_degrees() + 90.0;
        ((along.rem_euclid(180.0) + 22.5) / 45.0) as u8 % 4
    }).collect()
}
#[allow(dead_code)]
pub fn specks(is: &[usize], w: usize, least: usize) -> usize { parts(is, w).1.iter().filter(|p| p.1 < least).count() }

#[cfg(test)]
mod tests {
    use super::*;

    const PALETTE: [Rgb; 20] = [[0; 3], [127; 3], [136, 0, 21], [237, 28, 36], [255, 127, 39], [255, 242, 0], [34, 177, 76], [0, 162, 232], [63, 72, 204], [163, 73, 164], [255; 3], [195; 3], [185, 122, 87], [255, 174, 201], [255, 201, 14], [239, 228, 176], [181, 230, 29], [153, 217, 234], [112, 146, 190], [200, 191, 231]];
    /// A dark room with a face and a red cloth in it.
    fn scene() -> Pic {
        let (w, h) = (240, 180);
        Pic::new(w, h, (0..w * h).map(|k| { let (x, y) = ((k % w) as f32, (k / w) as f32); if (x - 120.0).hypot((y - 70.0) * 0.8) < 28.0 { let s = 1.0 - (x - 100.0) / 120.0; [(205.0 * s) as u8, (155.0 * s) as u8, (125.0 * s) as u8] } else if x > 150.0 && y < 70.0 { [150, 40, 38] } else { [44 + (x / 8.0) as u8, 36 + (x / 9.0) as u8, 30 + (x / 12.0) as u8] } }).collect())
    }
    fn mean(p: &Pic, x: usize, y: usize, r: usize) -> [f32; 3] { let mut s = [0f32; 3]; for v in y - r..y + r { for u in x - r..x + r { let l = linear(p.px[v * p.w + u]); for c in 0..3 { s[c] += l[c]; } } } lab(shown(s.map(|v| v / (4 * r * r) as f32))) }
    fn far(a: [f32; 3], b: [f32; 3]) -> f32 { (a[0] - b[0]).hypot((a[1] - b[1]).hypot(a[2] - b[2])) }

    #[test]
    fn dots_of_twenty_colours_give_skin_and_red_from_some_distance() {
        let pic = scene();
        let is = mixed(&pic, &PALETTE);
        let (dots, plain) = (Pic::new(pic.w, pic.h, is.iter().map(|c| PALETTE[*c]).collect()), Pic::new(pic.w, pic.h, pic.px.iter().map(|c| PALETTE[nearest(&PALETTE, *c)]).collect()));
        for (x, y) in [(112, 70), (190, 30), (40, 140)] {
            let (want, a, b) = (mean(&pic, x, y, 8), far(mean(&pic, x, y, 8), mean(&dots, x, y, 8)), far(mean(&pic, x, y, 8), mean(&plain, x, y, 8)));
            assert!(a < 0.08 && a < b * 0.6, "{x},{y}: {want:?} {a} against {b}");
        }
    }
    #[test]
    fn a_label_on_the_paper_is_found_and_a_drawing_alone_has_none() {
        let pic = scene();
        let on = Pic::new(pic.w, pic.h, pic.px.iter().map(|c| PALETTE[nearest(&PALETTE, *c)]).collect());
        assert!(strange(&pic, &on, &PALETTE).is_none());
        // Without any red: the red area is far off, but it is the best there is.
        let few: Vec<Rgb> = PALETTE.iter().copied().filter(|c| i32::from(c[0]) < i32::from(c[1].max(c[2])) + 60).collect();
        assert!(strange(&pic, &Pic::new(pic.w, pic.h, pic.px.iter().map(|c| few[nearest(&few, *c)]).collect()), &few).is_none());
        let mut with = on.clone();
        for y in 20..42 { for x in 160..216 { with.px[y * pic.w + x] = if (x / 3 + y / 5) % 4 == 0 { [0; 3] } else { [255; 3] }; } }
        let at = strange(&pic, &with, &PALETTE).expect("it lies there");
        assert!(at.x <= 164 && at.y <= 24 && at.x + at.width >= 212 && at.y + at.height >= 38 && at.width < 90 && at.height < 60, "{at:?}");
    }
    #[test]
    fn a_line_that_nobody_drew_is_found_also_over_hatching_and_nothing_else_is_harmed() {
        let s = |a: (i32, i32), b: (i32, i32), colour| Stroke { colour, pen: Some(0), points: vec![a, b] };
        let sent: Vec<Stroke> = (0..20).map(|i| s((20 + i * 6, 20), (40 + i * 6, 100), 1)).chain([s((10, 10), (60, 14), 0), s((100, 80), (150, 82), 0), s((20, 120), (90, 125), 0)]).collect();
        let good = meant(&sent, &PALETTE, &[1], (240, 180));
        assert_eq!(unlike(&good, &good, &PALETTE, &[1]).1, 0);
        // One, and a whole net of them.
        for wrong in [vec![s((60, 14), (100, 80), 0)], vec![s((5, 170), (230, 30), 0), s((10, 20), (220, 175), 0), s((120, 5), (110, 175), 0), s((5, 90), (235, 95), 0)]] {
            let mut bad = good.clone();
            draws(&mut bad, &PALETTE, &[1], &wrong);
            let off = |p: &Pic| p.px.iter().zip(&good.px).filter(|(a, b)| a != b).count();
            let before = off(&bad);
            let again = unlike(&good, &bad, &PALETTE, &[1]).0;
            draws(&mut bad, &PALETTE, &[1], &again);
            assert!(off(&bad) * 4 < before && unlike(&good, &bad, &PALETTE, &[1]).1 < 6, "{before} → {}", off(&bad));
        }
    }
    #[test]
    fn another_drawing_altogether_is_not_told_as_right() {
        let good = Pic::new(240, 180, vec![[255; 3]; 240 * 180]);
        let bad = Pic::new(240, 180, vec![[0; 3]; 240 * 180]);
        assert_eq!(unlike(&good, &bad, &PALETTE, &[1]), (Vec::new(), 240 * 180));
        // One line across is long; as many pixels in specks are not.
        let (mut line, mut specks) = (good.clone(), good.clone());
        for i in 0..160 { line.px[90 * 240 + 40 + i] = [255, 0, 255]; }
        for i in 0..10 { for k in 0..16 { specks.px[(20 + i * 14) * 240 + 30 + k + (i % 3) * 60] = [255, 0, 255]; } }
        let (l, s) = (wrong(&good, &line, &PALETTE, &[1]), wrong(&good, &specks, &PALETTE, &[1]));
        assert!(l.2 > 100 && s.2 < 30, "{} and {}", l.2, s.2);
    }
    #[test]
    fn what_is_drawn_again_goes_along_the_wrong_line_and_not_row_by_row() {
        let s = |a: (i32, i32), b: (i32, i32)| Stroke { colour: 0, pen: Some(0), points: vec![a, b] };
        let good = Pic::new(240, 180, vec![[255; 3]; 240 * 180]);
        let mut bad = good.clone();
        draws(&mut bad, &PALETTE, &[1], &[s((5, 170), (230, 30)), s((10, 20), (220, 175))]);
        let (all, _) = unlike(&good, &bad, &PALETTE, &[1]);
        let jumps = all.windows(2).filter(|w| { let (a, b) = (w[0].points[w[0].points.len() - 1], w[1].points[0]); (a.0 - b.0).abs().max((a.1 - b.1).abs()) > 12 }).count();
        assert!(all.len() > 100 && jumps <= 4, "{} strokes, {jumps} jumps", all.len());
    }
    #[test]
    fn a_bar_across_a_painting_of_dots_is_found_and_drawn_over() {
        let pic = scene();
        let p = Painter::new(&pic, PALETTE.to_vec(), Vec::new(), Some(vec![1, 3, 8]));
        let mut on = pic.blurred(4);
        for c in &mut on.px { *c = PALETTE[nearest(&PALETTE, *c)]; }
        for d in dots(&pic, &p, 60_000) { let s = d.strokes(&pic, &PALETTE, &on); draws(&mut on, &PALETTE, &[1, 3, 8], &s); }
        assert_eq!(unlike(&on, &on, &PALETTE, &[1, 3, 8]).1, 0);
        for pen in [0, 2] {
            let mut seen = on.clone();
            draws(&mut seen, &PALETTE, &[1, 3, 8], &[Stroke { colour: 5, pen: Some(pen), points: vec![(60, 20), (200, 178)] }]);
            let (all, size) = unlike(&on, &seen, &PALETTE, &[1, 3, 8]);
            assert!(size > 60, "{size}");
            draws(&mut seen, &PALETTE, &[1, 3, 8], &all);
            let left = unlike(&on, &seen, &PALETTE, &[1, 3, 8]).1;
            assert!(left * 12 < size, "{size} → {left}");
        }
    }
    #[test]
    fn a_poster_has_few_colours_no_specks_and_skin_is_not_grey() {
        let pic = scene();
        let p = poster(&lit(&pic, 1.5, 0.45), &PALETTE, 10);
        let used: std::collections::HashSet<_> = p.is.iter().collect();
        assert!(used.len() <= 10 && used.len() >= 3, "{used:?}");
        assert_eq!(specks(&p.is, pic.w, 60), 0);
        let face = lab(p.flat.px[70 * 240 + 112]);
        assert!(face[1].hypot(face[2]) > 0.1, "{face:?}");
        let lines = p.lines(&pic, &PALETTE, &[1, 3, 5, 9], 4000);
        assert!(!lines.is_empty() && lines.iter().all(|l| l.colour == 0));
    }
    /// To look at, without a program: PIC=a.ppm OUT=folder SIZE=425x340 PENS=1,3,5,9 MOST=60000 cargo test --release styles_to_look_at -- --ignored --nocapture
    #[test]
    #[ignore]
    fn styles_to_look_at() {
        let var = |k: &str, d: &str| std::env::var(k).unwrap_or(d.into());
        let raw = std::fs::read(var("PIC", "")).unwrap();
        let mut at = 0;
        let mut word = || { while raw[at].is_ascii_whitespace() { at += 1 } let a = at; while !raw[at].is_ascii_whitespace() { at += 1 } String::from_utf8_lossy(&raw[a..at]).to_string() };
        let (_, w, h, _) = (word(), word().parse::<usize>().unwrap(), word().parse::<usize>().unwrap(), word());
        let pic = Pic::new(w, h, raw[at + 1..].chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect());
        let pens: Vec<i32> = var("PENS", "1,3,5,9,19,32").split(',').map(|p| p.parse().unwrap()).collect();
        let most: usize = var("MOST", "60000").parse().unwrap();
        const PLAIN: [Rgb; 20] = [[0, 0, 0], [128, 128, 128], [255, 0, 0], [255, 128, 0], [255, 255, 0], [0, 255, 0], [0, 255, 255], [0, 0, 255], [255, 0, 255], [255, 128, 128], [128, 255, 128], [255, 255, 255], [192, 192, 192], [128, 0, 0], [128, 64, 0], [128, 128, 0], [0, 128, 0], [0, 128, 128], [0, 0, 128], [128, 128, 255]];
        let palette: Vec<Rgb> = match std::env::var("PALETTE") { Ok(n) if n == "plain" => PLAIN.to_vec(), Ok(n) => art::palette(&pic, n.parse().unwrap()), _ => PALETTE.to_vec() };
        let save = |name: &str, p: &Pic| std::fs::write(format!("{}/{name}.ppm", var("OUT", ".")), [format!("P6 {} {} 255\n", p.w, p.h).into_bytes(), p.px.as_flattened().to_vec()].concat()).unwrap();
        let bright = lit(&pic, 1.25, 0.45);
        let ground = bright.blurred(4);
        let p = Painter::new(&ground, palette.clone(), Vec::new(), Some(pens.clone()));
        let mut on = Pic::new(w, h, ground.px.iter().map(|c| palette[nearest(&palette, *c)]).collect());
        for d in dots(&bright, &p, most) { let s = d.strokes(&pic, &palette, &on); println!("dots {} px: {} strokes", d.nib.side, s.len()); draws(&mut on, &palette, &pens, &s); }
        let off = |on: &Pic| super::off(&pic, on);
        println!("dots mixed: {}", mixing(&pic, &bright, &Painter::new(&pic, palette.clone(), Vec::new(), Some(pens.clone())), &Pic::new(w, h, vec![[255; 3]; w * h]), most));
        println!("dots before: {:.0} like, off {:.1}", art::likeness(&pic, &on), off(&on));
        for _ in 0..4 { let s = better(&bright, &on, &palette, &pens, var("MORE", "6000").parse().unwrap()); draws(&mut on, &palette, &pens, &s); println!("dots better: {} strokes {:.0} like, off {:.1}", s.len(), art::likeness(&pic, &on), off(&on)); }
        println!("dots: {:.0} like", art::likeness(&pic, &on)); save("dots", &on);
        let s = poster(&lit(&pic, 1.6, 0.45), &palette, 12);
        let mut on = s.flat.clone();
        let l = s.lines(&pic, &palette, &pens, INNER);
        println!("outlines: {} lines, {} colours", l.len(), s.is.iter().collect::<std::collections::HashSet<_>>().len());
        draws(&mut on, &palette, &pens, &l); save("outlines", &on);
        let s = art::sketch(&pic, most);
        let layers = art::hatching(&pic, &s, most.saturating_sub(art::cost(&s.strokes)), 7, 1, None);
        let mut on = Pic::new(w, h, vec![[255; 3]; w * h]);
        for all in [&layers, &s.strokes] { draws(&mut on, &s.palette, &s.pens, all); }
        let (bright, lines) = art::sketch_likeness(&pic, &on);
        println!("sketch: {} lines, {} hatched, cost {}, bright {bright:.0}, lines {lines:.0}", s.strokes.len(), layers.len(), art::cost(&layers) + art::cost(&s.strokes)); save("sketch", &on);
    }
    #[test]
    #[ignore]
    fn how_long_it_computes() {
        let pic = Pic::new(900, 560, (0..900 * 560).map(|k| [(k % 251) as u8, (k / 900 * 255 / 560) as u8, (k % 900 * 255 / 900) as u8]).collect()).blurred(2);
        let t = std::time::Instant::now(); let mut at = 0; let mut say = |n: &str| { let m = t.elapsed().as_millis(); println!("DBG {n} {} ms", m - at); at = m; };
        let l = lit(&pic, 1.6, 0.45); say("lit");
        let _ = telling(&l); say("telling");
        let p = poster(&l, &PALETTE, 12); say("poster");
        let _ = p.lines(&pic, &PALETTE, &[1, 3, 5, 9], INNER); say("lines");
        let _ = art::sketch(&pic, INNER); say("sketch");
        let q = Painter::new(&l, PALETTE.to_vec(), Vec::new(), Some(vec![1, 3, 5, 9])); say("painter");
        let _ = dots(&l, &q, 30000); say("dots");
        let _ = better(&l, &pic, &PALETTE, &[1, 3, 5, 9], 6000); say("better");
        let _ = mixing(&pic, &l, &q, &pic, 30000); say("mixing");
        let _ = art::likeness(&pic, &l); say("likeness");
    }
    #[test]
    fn a_dark_picture_gets_lighter_and_a_good_one_stays() {
        let pic = scene();
        let all = |p: &Pic| { let mut l: Vec<f32> = p.px.iter().map(|c| lab(*c)[0]).collect(); l.sort_by(f32::total_cmp); l[l.len() / 2] };
        assert!(all(&lit(&pic, 1.1, 0.45)) > all(&pic) + 0.04);
        let even = Pic::new(64, 64, (0..4096).map(|k| [(k % 64 * 4) as u8; 3]).collect());
        assert!((all(&lit(&even, 1.1, 0.45)) - all(&even)).abs() < 0.05);
    }
}
