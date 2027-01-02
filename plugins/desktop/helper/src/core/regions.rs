//! A photo region by region, as somebody who can draw does it: the broad areas first, the details of the same colours over them, the finest lines last. Each region is
//! gone over to and fro in one go, along its longer side, because letting go and pressing again costs as much as twenty points in real Paint; and on the way from one
//! part to the next the pen may cross whatever is painted later anyway. What is worth drawing is decided by one price: how much nearer to the picture a millisecond has
//! to bring it. The price is found for the time there is. So more time always shows more of the picture, first where somebody looks first.

use super::art::{self, lab, Pic, Stroke};
use super::easel::Rgb;
use super::styles;

/// How long the hand takes here (ms): to press and let go, for each point, and for another colour or pen.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Costs { pub press: f32, pub point: f32, pub swap: f32 }
impl Costs {
    /// How long these take.
    pub fn of(&self, all: &[Stroke]) -> f32 {
        let points: usize = all.iter().map(|s| s.points.len()).sum();
        all.len() as f32 * self.press + points as f32 * self.point + all.chunk_by(|a, b| a.colour == b.colour && a.pen == b.pen).count() as f32 * self.swap
    }
}
/// To press and let go in the real Paint (ms): it is Windows itself that takes 13 of them, for every program of its new kind; the rest is looking and waiting.
pub const PRESS: f32 = 17.0;
/// Which of these pens draws the fine lines, and which one the whole picture before them.
pub fn pens(all: &[i32], w: usize, h: usize) -> (usize, usize) {
    let near = |to: f32| (0..all.len()).min_by(|a, b| (all[*a] as f32 - to).abs().total_cmp(&(all[*b] as f32 - to).abs())).unwrap_or(0);
    (near(1.0), near((w.min(h) as f32 / 65.0).max(5.0)))
}
/// How large a square a round pen of this breadth fills, its corners as well.
pub fn cell(pen: i32) -> usize { if pen <= 3 { pen.max(1) as usize } else { (pen as f32 / std::f32::consts::SQRT_2) as usize } }

/// The picture as eyes see it, and how much each pixel matters.
pub struct Want { pub w: usize, pub h: usize, lab: Vec<[f32; 3]>, pub weight: Vec<f32>, /** Here it is as white as bare paper. */ bare: Vec<bool> }
/// How far two colours are apart, as eyes see it (CIE 1976; 2 is hardly seen). Not its square: else a thousand drops of rain count for more than a face.
fn off(a: [f32; 3], b: [f32; 3]) -> f32 { ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2) + (a[2] - b[2]).powi(2)).sqrt() * 100.0 }
/// What looks like a place that was forgotten is so much worse than its colour says.
const FORGOTTEN: f32 = 4.0;
impl Want {
    pub fn new(pic: &Pic) -> Want {
        let skins = skin(pic);
        let weight = styles::telling(pic).into_iter().zip(&skins).map(|(t, s)| 0.35 + t + 3.0 * s).collect();
        Want { w: pic.w, h: pic.h, lab: pic.px.iter().map(|c| lab(*c)).collect(), weight, bare: pic.px.iter().map(|c| art::is_paper(*c)).collect() }
    }
}

/// Where there is skin, or what has its colour over some distance: there the smallest difference is seen. 0 to 1.
fn skin(pic: &Pic) -> Vec<f32> {
    let is: Vec<f32> = pic.px.iter().map(|c| { let c = lab(*c); let (s, hue) = (c[1].hypot(c[2]), c[2].atan2(c[1]).to_degrees()); ((0.3..0.95).contains(&c[0]) && (0.06..0.5).contains(&s) && (10.0..78.0).contains(&hue)) as u8 as f32 }).collect();
    art::blur(&is, pic.w, pic.h, (pic.w.max(pic.h) / 90).max(2)).into_iter().map(|v| ((v - 0.35) / 0.4).clamp(0.0, 1.0)).collect()
}

/// `n` colours that stand for this picture best beside those that are `there`: the middles of its groups of colours, where a face and a small red flower count for more.
pub fn colours(want: &Want, there: &[Rgb], n: usize) -> Vec<Rgb> {
    let step = ((want.w * want.h) as f32 / 12_000.0).sqrt().max(1.0) as usize;
    let all: Vec<([f32; 3], f32)> = (0..want.h).step_by(step).flat_map(|y| (0..want.w).step_by(step).map(move |x| y * want.w + x)).map(|k| (want.lab[k], want.weight[k])).collect();
    let fixed: Vec<[f32; 3]> = there.iter().map(|c| lab(*c)).collect();
    let mut own: Vec<[f32; 3]> = Vec::new();
    let near = |own: &[[f32; 3]], p: [f32; 3]| fixed.iter().chain(own).enumerate().map(|(i, c)| (off(p, *c), i)).fold((f32::MAX, 0), |a, b| if b.0 < a.0 { b } else { a });
    for _ in 0..n {
        // The next one where the ones so far leave the most: of some places that are far off, the one that takes away the most.
        let now: Vec<f32> = all.iter().map(|(p, _)| near(&own, *p).0).collect();
        let total: f32 = now.iter().zip(&all).map(|(d, p)| d * p.1).sum();
        let mut sum = 0.0;
        let mut tries: Vec<[f32; 3]> = Vec::new();
        for (d, p) in now.iter().zip(&all) { sum += d * p.1; if sum > total * (tries.len() as f32 + 0.5) / 40.0 { tries.push(p.0); } }
        let gain = |c: [f32; 3]| all.iter().zip(&now).map(|(p, d)| (d - off(p.0, c)).max(0.0) * p.1).sum::<f32>();
        let Some(c) = tries.into_iter().map(|c| (gain(c), c)).max_by(|a, b| a.0.total_cmp(&b.0)).filter(|c| c.0 > 0.0) else { break };
        own.push(c.1);
    }
    for _ in 0..12 {
        let mut sum = vec![([0f32; 3], 0f32); own.len()];
        for (p, w) in &all { if let Some(i) = near(&own, *p).1.checked_sub(fixed.len()) { (0..3).for_each(|c| sum[i].0[c] += p[c] * w); sum[i].1 += w; } }
        for (c, (s, w)) in own.iter_mut().zip(sum) { if w > 0.0 { *c = s.map(|v| v / w); } }
    }
    own.into_iter().map(shown).collect()
}
/// The same in the order in which they are painted, those of broad areas first: what is mixed in a second round, when the first ones have lost their places in the palette,
/// is for the details that lie on them. And of those that are there, which ones are needed the least, for a program in which a new one takes the place of another.
pub fn in_order(want: &Want, there: &[Rgb], own: Vec<Rgb>) -> (Vec<Rgb>, Vec<usize>) {
    let all: Vec<Rgb> = there.iter().chain(&own).copied().collect();
    let white = Pic::new(want.w, want.h, vec![[255; 3]; want.w * want.h]);
    let p = Pass::new(want, &white, &all, all.len(), 0, ((want.w * want.h) as f32 / 60_000.0).sqrt().ceil().max(1.0) as usize, Costs { press: 13.0, point: 0.75, swap: 0.0 });
    let is = p.labels(20.0, &vec![false; all.len() + 1]);
    let order = p.order(&is);
    let mut own: Vec<(usize, Rgb)> = own.into_iter().enumerate().map(|(i, c)| (order.iter().position(|o| *o == i + there.len()).unwrap_or(usize::MAX), c)).collect();
    own.sort_by_key(|o| o.0);
    let mut spare: Vec<usize> = (0..there.len()).collect();
    spare.sort_by_key(|i| is.iter().filter(|c| **c as usize == *i).count());
    (own.into_iter().map(|o| o.1).collect(), spare)
}
/// The colour whose lightness and tints these are (art::lab backwards).
fn shown(c: [f32; 3]) -> Rgb {
    let y = (c[0] + 0.16) / 1.16;
    let back = |v: f32| if v > 0.206_893 { v.powi(3) } else { (v - 16.0 / 116.0) / 7.787 };
    let (x, y, z) = (back(y + c[1] / 5.0) * 0.9505, back(y), back(y - c[2] / 2.0) * 1.089);
    [3.2406 * x - 1.5372 * y - 0.4986 * z, -0.9689 * x + 1.8758 * y + 0.0415 * z, 0.0557 * x - 0.2040 * y + 1.0570 * z].map(|v| { let v = v.clamp(0.0, 1.0); ((if v <= 0.003_130_8 { v * 12.92 } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 }) * 255.0).round() as u8 })
}

/// The number of a colour: some programs have more than 256.
type Label = u16;
/// One pass over the paper with one pen, on a grid of cells as large as the pen covers.
struct Pass<'a> {
    want: &'a Want,
    cell: usize,
    gw: usize,
    gh: usize,
    k: usize,
    /// How far each colour is off in each cell, and after them how far off is what is there now.
    off: Vec<f32>,
    /// So many of the colours can be taken now; the others come later.
    now: usize,
    pen: usize,
    costs: Costs,
}
/// Runs of one colour beside each other in one direction.
struct Run { a: (i32, i32), b: (i32, i32), gain: f32, used: bool }

impl<'a> Pass<'a> {
    fn new(want: &'a Want, seen: &Pic, colours: &[Rgb], now: usize, pen: usize, cell: usize, costs: Costs) -> Pass<'a> {
        let (gw, gh, k) = (want.w.div_ceil(cell), want.h.div_ceil(cell), colours.len());
        let labs: Vec<[f32; 3]> = colours.iter().map(|c| lab(*c)).collect();
        let white: Vec<bool> = colours.iter().map(art::white).collect();
        let mut off = vec![0f32; gw * gh * (k + 1)];
        for y in 0..want.h { for x in 0..want.w {
            let p = y * want.w + x;
            let at = (y / cell * gw + x / cell) * (k + 1);
            let (c, w) = (want.lab[p], want.weight[p]);
            let more = |white: bool| if white && !want.bare[p] { FORGOTTEN } else { 0.0 };
            for ((o, l), white) in off[at..at + k].iter_mut().zip(&labs).zip(&white) { *o += (self::off(c, *l) + more(*white)) * w; }
            off[at + k] += (self::off(c, lab(seen.px[p])) + more(art::white(&seen.px[p]))) * w;
        } }
        Pass { want, cell, gw, gh, k, off, now, pen, costs }
    }
    /// Which colour each cell gets, or `k`: it stays as it is. Every border between two of them costs `border`.
    fn labels(&self, border: f32, without: &[bool]) -> Vec<Label> {
        let (gw, gh, n) = (self.gw, self.gh, self.k + 1);
        let best = |k: usize| { let o = &self.off[k * n..k * n + n]; (0..n).filter(|i| !without[*i]).fold(self.k, |a, b| if o[b] < o[a] { b } else { a }) as Label };
        let mut is: Vec<Label> = (0..gw * gh).map(best).collect();
        for round in 0..3 {
            let down = round % 2 == 1;
            let lines = if down { gw } else { gh };
            // Every second line hangs on those between, which stay as they are meanwhile: so many are worked out at the same time.
            for odd in 0..2 {
                let all: Vec<usize> = (odd..lines).step_by(2).collect();
                let now = &is;
                let made: Vec<(usize, Vec<Label>)> = std::thread::scope(|t| {
                    let parts: Vec<_> = all.chunks(all.len().div_ceil(hands()).max(1)).map(|part| t.spawn(move || { let mut room = (Vec::new(), Vec::new()); part.iter().map(|l| (*l, self.line(*l, down, now, border, without, &mut room))).collect::<Vec<_>>() })).collect();
                    parts.into_iter().flat_map(|p| p.join().unwrap_or_default()).collect()
                });
                for (l, line) in made { for (i, c) in line.into_iter().enumerate() { is[if down { i * gw + l } else { l * gw + i }] = c; } }
            }
        }
        is
    }
    /// One line of them, the best of all there are for what its neighbours have.
    fn line(&self, l: usize, down: bool, is: &[Label], border: f32, without: &[bool], room: &mut (Vec<f32>, Vec<Label>)) -> Vec<Label> {
        let (gw, gh, k, n) = (self.gw, self.gh, self.k, self.k + 1);
        // Staying as it is begins no run of its own.
        let (stays, side) = (border * 0.5, border * 0.5);
        let (lines, long, step, next) = if down { (gw, gh, gw, 1) } else { (gh, gw, 1, gw) };
        let (sum, from) = (&mut room.0, &mut room.1);
        sum.clear();
        sum.extend(without.iter().map(|w| if *w { 1e12 } else { 0.0 }));
        from.resize(long * n, 0);
        for i in 0..long {
            let p = l * next + i * step;
            let m = sum[..k].iter().copied().fold(f32::MAX, f32::min);
            let a = sum[..k].iter().position(|s| *s == m).unwrap_or(k);
            let here = sum[k];
            let (other, by) = if here + stays < m + border { (here + stays, k as Label) } else { (m + border, a as Label) };
            let (f, o) = (&mut from[i * n..i * n + n], &self.off[p * n..p * n + n]);
            // What the lines on both sides have is a little cheaper. Small numbers stay exact.
            for (c, ((s, f), o)) in sum[..k].iter_mut().zip(f.iter_mut()).zip(o).enumerate() {
                let turns = *s > other;
                *f = if turns { by } else { c as Label };
                *s = if turns { other } else { *s } + o - m;
            }
            let (v, b) = if here <= m + stays { (here, k) } else { (m + stays, a) };
            sum[k] = v + o[k] - m;
            f[k] = b as Label;
            if l > 0 { sum[is[p - next] as usize] -= side; }
            if l + 1 < lines { sum[is[p + next] as usize] -= side; }
            for c in 0..k { if without[c] { sum[c] = 1e12; } }
        }
        let mut c = (0..n).fold(0, |a, b| if sum[b] < sum[a] { b } else { a });
        let mut out = vec![0; long];
        for i in (0..long).rev() { out[i] = c as Label; c = from[i * n + c] as usize; }
        out
    }
    /// The colours in the order in which they are painted: those of broad areas first, those of thin lines last.
    fn order(&self, is: &[Label]) -> Vec<usize> {
        let (mut area, mut edge) = (vec![0f32; self.k + 1], vec![0f32; self.k + 1]);
        for p in 0..is.len() {
            area[is[p] as usize] += 1.0;
            for q in [(p % self.gw + 1 < self.gw).then_some(p + 1), Some(p + self.gw).filter(|q| *q < is.len())].into_iter().flatten() { if is[q] != is[p] { edge[is[p] as usize] += 1.0; edge[is[q] as usize] += 1.0; } }
        }
        let mut all: Vec<usize> = (0..self.now).filter(|c| area[*c] > 0.0).collect();
        all.sort_by(|a, b| (area[*b] / edge[*b].max(1.0)).total_cmp(&(area[*a] / edge[*a].max(1.0))));
        all
    }
    fn place(&self, c: (i32, i32)) -> (i32, i32) {
        let m = |v: i32, most: usize| (v * self.cell as i32 + (self.cell as i32 - 1) / 2).min(most as i32 - 1);
        (m(c.0, self.want.w), m(c.1, self.want.h))
    }
    /// The strokes at this price, how long they take (ms), and which colours are not worth being taken.
    fn strokes(&self, is: &[Label], price: f32) -> (Vec<Stroke>, f32, Vec<usize>) {
        let (gw, n) = (self.gw, self.k + 1);
        let order = self.order(is);
        let mut rank = vec![usize::MAX; n];
        for (i, c) in order.iter().enumerate() { rank[*c] = i; }
        // Later ones come after all, and what stays was there before all.
        let first = |c: usize| if c == self.k { -1 } else if rank[c] == usize::MAX { i32::MAX } else { rank[c] as i32 };
        let first: Vec<i32> = (0..n).map(first).collect();
        let (of, parts) = art::parts(is, gw);
        // Along its longer side: where a part has fewer runs.
        let mut runs = vec![(0u32, 0u32); parts.len()];
        for p in 0..is.len() {
            if p % gw == 0 || of[p - 1] != of[p] { runs[of[p] as usize].0 += 1; }
            if p < gw || of[p - gw] != of[p] { runs[of[p] as usize].1 += 1; }
        }
        let mut cells: Vec<Vec<u32>> = vec![Vec::new(); n];
        for (p, c) in is.iter().enumerate() { cells[*c as usize].push(p as u32); }
        let mut now: Vec<Label> = vec![self.k as Label; is.len()];
        let (mut out, mut time, mut poor) = (Vec::new(), 0f32, Vec::new());
        for c in order {
            let gain = |p: usize, now: &[Label]| self.off[p * n + now[p] as usize] - self.off[p * n + c];
            let mut all: Vec<Run> = Vec::new();
            let at = |p: usize| ((p % gw) as i32, (p / gw) as i32);
            for p in cells[c].iter().map(|p| *p as usize) {
                let id = of[p] as usize;
                let down = runs[id].1 < runs[id].0;
                let step = if down { gw } else { 1 };
                // Where a run begins.
                if if down { p >= gw && of[p - gw] as usize == id } else { p % gw > 0 && of[p - 1] as usize == id } { continue; }
                let (mut q, mut sum, mut a, mut b) = (p, 0.0, None, p);
                loop {
                    let g = gain(q, &now);
                    if g > 0.0 { sum += g; a = a.or(Some(q)); b = q; }
                    q += step;
                    if q >= is.len() || !down && q % gw == 0 || of[q] as usize != id { break; }
                }
                if let Some(a) = a { all.push(Run { a: at(a), b: at(b), gain: sum, used: false }); }
            }
            let (strokes, ms, good, touched) = self.chains(c, &mut all, is, &now, &first, price);
            if good - ms * price < self.costs.swap * price { if !all.is_empty() { poor.push(c); } continue; }
            time += ms + self.costs.swap;
            for p in touched { now[p] = c as Label; }
            out.extend(strokes);
        }
        (out, time, poor)
    }
    /// What lies between two cells, without them.
    fn between(&self, a: (i32, i32), b: (i32, i32), mut each: impl FnMut(usize) -> bool) -> bool {
        let (dx, dy) = (b.0 - a.0, b.1 - a.1);
        let long = dx.abs().max(dy.abs());
        (1..long).all(|i| { let r = |d: i32| (2 * d * i + long * d.signum()) / (2 * long); each((a.1 + r(dy)) as usize * self.gw + (a.0 + r(dx)) as usize) })
    }
    /// These runs of one colour, as many as possible without letting go: to the nearest end of another one wherever the way there harms less than letting go costs.
    fn chains(&self, c: usize, all: &mut [Run], is: &[Label], now: &[Label], first: &[i32], price: f32) -> (Vec<Stroke>, f32, f32, Vec<usize>) {
        const FIELD: i32 = 8;
        let (n, gw) = (self.k + 1, self.gw);
        let (fw, fh) = (self.gw as i32 / FIELD + 1, self.gh as i32 / FIELD + 1);
        let mut fields: Vec<Vec<(u32, bool)>> = vec![Vec::new(); (fw * fh) as usize];
        let field = |p: (i32, i32)| (p.1 / FIELD * fw + p.0 / FIELD) as usize;
        for (i, r) in all.iter().enumerate() { fields[field(r.a)].push((i as u32, false)); if r.a != r.b { fields[field(r.b)].push((i as u32, true)); } }
        let harm = |p: usize| if is[p] as usize == c || first[is[p] as usize] > first[c] { 0.0 } else { (self.off[p * n + c] - self.off[p * n + now[p] as usize]).max(0.0) };
        let (mut out, mut time, mut good, mut touched) = (Vec::new(), 0f32, 0f32, Vec::new());
        for start in 0..all.len() {
            if all[start].used { continue; }
            all[start].used = true;
            let (mut line, mut gain, mut lost, mut mine) = (vec![all[start].a], all[start].gain, 0.0, vec![start]);
            if all[start].b != all[start].a { line.push(all[start].b); }
            let mut ways: Vec<((i32, i32), (i32, i32))> = Vec::new();
            loop {
                let e = line[line.len() - 1];
                let most = self.costs.press + 2.0;
                let mut best: Option<(f32, f32, usize, bool)> = None;
                let (ex, ey) = (e.0 / FIELD, e.1 / FIELD);
                // From near to far: one that is beside it ends the search.
                for ring in 0i32..=3 {
                    if best.as_ref().is_some_and(|b| b.0 < self.costs.point * 2.0 + ring as f32 * 0.5) { break; }
                    for fy in (ey - ring).max(0)..=(ey + ring).min(fh - 1) { for fx in (ex - ring).max(0)..=(ex + ring).min(fw - 1) {
                        if (fx - ex).abs().max((fy - ey).abs()) != ring { continue; }
                        let f = &mut fields[(fy * fw + fx) as usize];
                        f.retain(|(i, _)| !all[*i as usize].used);
                        for (i, turned) in f.iter() {
                            let r = &all[*i as usize];
                            let to = if *turned { r.b } else { r.a };
                            let far = (to.0 - e.0).abs().max((to.1 - e.1).abs()) as f32;
                            let least = self.costs.point * 2.0 + far * 0.06;
                            if least >= best.as_ref().map_or(most, |b| b.0) { continue; }
                            let room = (best.as_ref().map_or(most, |b| b.0) - least) * price;
                            let mut sum = 0.0;
                            if self.between(e, to, |p| { sum += harm(p); sum <= room }) { best = Some((least + sum / price, sum, *i as usize, *turned)); }
                        }
                    } }
                }
                let Some((_, sum, i, turned)) = best else { break };
                let r = &mut all[i];
                r.used = true;
                gain += r.gain;
                lost += sum;
                let (to, end) = if turned { (r.b, r.a) } else { (r.a, r.b) };
                ways.push((e, to));
                line.push(to);
                if end != to { line.push(end); }
                mine.push(i);
            }
            // Three on one line are two.
            let mut points: Vec<(i32, i32)> = Vec::with_capacity(line.len());
            for p in line {
                if let [.., a, b] = points[..] { if (b.0 - a.0) * (p.1 - b.1) == (b.1 - a.1) * (p.0 - b.0) && (b.0 - a.0) * (p.0 - b.0) + (b.1 - a.1) * (p.1 - b.1) >= 0 { points.pop(); } }
                points.push(p);
            }
            let ms = self.costs.press + self.costs.point * points.len() as f32;
            if gain - lost < ms * price { continue; }
            time += ms;
            good += gain - lost;
            for i in mine { let r = &all[i]; for p in [r.a, r.b] { touched.push(p.1 as usize * gw + p.0 as usize); } self.between(r.a, r.b, |p| { touched.push(p); true }); }
            for (a, b) in ways { self.between(a, b, |p| { touched.push(p); true }); }
            let points: Vec<(i32, i32)> = points.into_iter().map(|p| self.place(p)).collect();
            // In pieces: where he takes the mouse, or something got lost, only a piece is missing.
            for i in (0..points.len()).step_by(PIECE) { let p = &points[i..(i + PIECE + 1).min(points.len())]; if i == 0 || p.len() > 1 { out.push(Stroke { colour: c, pen: Some(self.pen), points: p.to_vec() }); } }
        }
        (out, time, good, touched)
    }
}
/// So many threads for the arithmetic: the program that is drawn in needs the others.
fn hands() -> usize { std::thread::available_parallelism().map_or(1, |n| n.get()).clamp(1, 4) }
/// So many points at most without letting go.
const PIECE: usize = 300;

/// What a pass with this pen brings in so many milliseconds: the price for which it fits is searched.
#[allow(clippy::too_many_arguments)]
pub fn pass(want: &Want, seen: &Pic, colours: &[Rgb], now: usize, pen: usize, cell: usize, costs: Costs, most: f32, price: &mut f32) -> Vec<Stroke> {
    let p = Pass::new(want, seen, colours, now, pen, cell, costs);
    let at = |price: f32| {
        let mut without = vec![false; p.k + 1];
        let mut r = (Vec::new(), 0.0);
        // Without those that are not worth their change: others take their places.
        for _ in 0..5 {
            let is = p.labels(price * (costs.point * 2.0 + 0.3), &without);
            let (s, t, poor) = p.strokes(&is, price);
            r = (s, t);
            if poor.is_empty() { break; }
            for c in poor { without[c] = true; }
        }
        r
    };
    // What fits hangs on the price nearly as a straight line, both as logarithms: from two of them the next one is guessed.
    let (mut low, mut high, mut best): (Option<(f32, f32)>, Option<(f32, f32)>, Vec<Stroke>) = (None, None, Vec::new());
    // Where nothing fits, the least of it is begun all the same, its broad areas first.
    let mut least: (f32, Vec<Stroke>) = (f32::MAX, Vec::new());
    for _ in 0..7 {
        let (s, t) = at(*price);
        let here = (price.ln(), t.max(1.0).ln());
        if t <= most { high = Some(here); best = s; if t > most * 0.92 { break; } } else { low = Some(here); if t < least.0 { least = (t, s); } }
        *price = match (low, high) {
            (Some(a), Some(b)) => { let goal = (most * 0.96).ln(); let k = ((a.1 - goal) / (a.1 - b.1).max(0.01)).clamp(0.1, 0.9); (a.0 + (b.0 - a.0) * k).exp() }
            (Some(a), None) => *price * ((a.1 - most.ln()) * 1.2).exp().clamp(1.3, 30.0),
            (None, Some(b)) => *price / ((most.ln() - b.1) * 1.2).exp().clamp(1.3, 30.0),
            _ => *price,
        };
        // Cheaper than that nobody sees it.
        *price = price.min(1e6);
        if *price < LEAST { *price = LEAST; if high.is_some_and(|h| h.0 <= LEAST.ln() + 0.01) { break; } }
    }
    if best.is_empty() { least.1 } else { best }
}
/// At which price the search ends, and where it begins.
const LEAST: f32 = 0.1;
pub const START: f32 = 40.0;

#[cfg(test)]
mod tests {
    use super::*;
    pub const PAINT: [Rgb; 20] = [[0; 3], [127; 3], [136, 0, 21], [237, 28, 36], [255, 127, 39], [255, 242, 0], [34, 177, 76], [0, 162, 232], [63, 72, 204], [163, 73, 164], [255; 3], [195; 3], [185, 122, 87], [255, 174, 201], [255, 201, 14], [239, 228, 176], [181, 230, 29], [153, 217, 234], [112, 146, 190], [200, 191, 231]];
    fn ppm(at: &str) -> Pic {
        let b = std::fs::read(at).unwrap();
        let ends: Vec<usize> = b.iter().enumerate().filter(|x| *x.1 == b'\n').map(|x| x.0).take(3).collect();
        let n: Vec<usize> = String::from_utf8_lossy(&b[ends[0] + 1..ends[1]]).split(' ').map(|v| v.parse().unwrap()).collect();
        Pic::new(n[0], n[1], b[ends[2] + 1..].chunks(3).map(|c| [c[0], c[1], c[2]]).collect())
    }
    /// The real Paint of Windows 11, as far as drawing goes: its colours and ten of one's own, its pens by a slider, and what each thing costs there (measured in it:
    /// 13 ms to press and let go, 0.43 ms for a movement). What came of it, and the paper.
    pub fn on_paint(pic: &Pic, rounds: &[Vec<Rgb>], way: &str, seconds: u64) -> (serde_json::Value, Pic) {
        use super::super::{easel::{Easel, Ink, Tool}, engine::Pace, guard::Interrupt, hands::May, paint::{Click, Lent, Painting, Studio, Takes, Tools}, sim::SimDesktop, Desktop, Point, Rect};
        use std::sync::atomic::Ordering::SeqCst;
        struct Paint(Tools, Option<Takes>, Vec<Rgb>);
        impl Studio for Paint {
            fn has(&self) -> Option<Tools> { Some(self.0.clone()) }
            fn knows(&mut self, t: &Tools) { self.0 = t.clone(); }
            fn takes(&self) -> Option<Takes> { self.1 }
            fn later(&self) -> Vec<Rgb> { self.2.clone() }
            fn took(&mut self, t: Takes) { self.1 = Some(t); }
            fn tools(&mut self, _: &mut dyn Desktop, _: &[Rgb], _: &[i32], _: Ink) -> Result<Tools, String> { Ok(self.0.clone()) }
        }
        let mut d = SimDesktop::scene();
        d.show_atelier(1);
        let all = Rect { x: 0, y: 0, width: 1600, height: 900 };
        (d.monitors[0].bounds, d.monitors[0].work, d.windows[0].rect) = (all, all, all);
        d.windows[0].elements.clear();
        let board = Rect { x: 300, y: 190, width: pic.w as i32, height: pic.h as i32 };
        let (pens, palette): (Vec<i32>, Vec<Rgb>) = (vec![1, 2, 3, 4, 6, 8, 11, 16, 26, 42], PAINT.iter().chain(&rounds[0]).copied().collect());
        let mut e = Easel::new(board, Rect::default(), palette.clone(), pens.clone(), Ink::Flat);
        let at = |i: usize, y: i32| Rect { x: 10 + i as i32 * 24, y, width: 20, height: 20 };
        e.tools = (0..palette.len()).map(|i| (at(i, 20), Tool::Colour(i))).chain((0..pens.len()).map(|i| (at(i, 60), Tool::Pen(i)))).collect();
        d.easel = Some(e);
        let click = |p: Point, wait: u64| Click { at: p, wait };
        let tools = |palette: &[Rgb]| Tools { colours: palette.iter().enumerate().map(|(i, c)| (*c, vec![click(at(i, 20).center(), 0)])).collect(), pens: pens.iter().enumerate().map(|(i, w)| (*w, vec![click(Point { x: 20, y: 110 }, 150), click(Point { x: 60, y: 110 }, 40), click(at(i, 60).center(), 150)])).collect(), fill: None, ink: Ink::Flat };
        d.reads.begin(Vec::new(), &["daub.exe".into()]);
        (d.way, d.slow) = ((430, 0), (11_300, 20_000));
        let (clock, interrupt, may) = (d.clock.clone(), Interrupt::default(), May::only("daub.exe"));
        let add = |us: u64| { clock.fetch_add(us, SeqCst); };
        add(1);
        let act = |d: &mut dyn Desktop, a: &[serde_json::Value], pace: Pace| super::super::hands::sends(d, a, pace, &may, &interrupt, &|ms| add(ms * 1000), &add);
        let (mut studio, mut r, mut left) = (Paint(tools(&palette), None, Vec::new()), serde_json::Value::Null, seconds as f64);
        for (i, own) in rounds.iter().enumerate() {
            // Each colour of one's own takes a second there, and the eleventh has the place of the first.
            let from = clock.load(SeqCst);
            if way == "regions" { add(own.len() as u64 * 1_000_000); }
            let palette: Vec<Rgb> = PAINT.iter().chain(own).copied().collect();
            d.easel.as_mut().unwrap().palette = palette.clone();
            let widths = studio.0.pens.clone();
            studio = Paint(Tools { pens: if i > 0 { widths } else { tools(&palette).pens }, ..tools(&palette) }, studio.1, rounds[i + 1..].concat());
            let ahead: f64 = rounds[i + 1..].iter().map(|r| r.len() as f64).sum();
            let here = if way == "regions" { (left - ahead) / (rounds.len() - i) as f64 - own.len() as f64 } else { left };
            r = match (Painting { desktop: Lent::Own(&mut d), act: &act, sleep: &|ms| add(ms * 1000), now: &|| clock.load(SeqCst) / 1000, seed: 1, at: board, last: None, inside: false, among: Vec::new() }.draw(&mut studio, way, pic, here as u64, i > 0)) { Ok(r) => r, Err(super::super::hands::End::Broken(e)) => panic!("{e}"), Err(_) => panic!("stopped") };
            left -= (clock.load(SeqCst) - from) as f64 / 1e6;
        }
        r["whole"] = serde_json::json!(seconds as f64 - left);
        (r, Pic::new(pic.w, pic.h, d.easel.unwrap().paper))
    }
    /// The same as they will be mixed in Paint, in rounds of so many.
    fn rounds(pic: &Pic, n: &[usize]) -> Vec<Vec<Rgb>> {
        let want = Want::new(pic);
        let mut all = in_order(&want, &PAINT, colours(&want, &PAINT, n.iter().sum())).0.into_iter();
        n.iter().map(|n| all.by_ref().take(*n).collect()).collect()
    }
    /// To look at, with all that Paint costs: PICS=a.ppm WAYS=regions,dots TIMES=60,180 OWN=10+10+10 OUT=folder cargo test --release drawn_in_paint -- --ignored --nocapture
    #[test]
    #[ignore]
    fn drawn_in_paint() {
        let var = |k: &str, or: &str| std::env::var(k).unwrap_or(or.into());
        let own: Vec<usize> = var("OWN", "10+10+10").split('+').map(|n| n.parse().unwrap()).collect();
        for at in var("PICS", "").split(',') { for way in var("WAYS", "regions").split(',') { for s in var("TIMES", "180").split(',') {
            let whole = ppm(at);
            let by = f64::min(1250.0 / whole.w as f64, 588.0 / whole.h as f64);
            let pic = whole.scaled((whole.w as f64 * by) as usize, (whole.h as f64 * by) as usize);
            let t = std::time::Instant::now();
            let (r, paper) = on_paint(&pic, &rounds(&pic, if way == "regions" { &own } else { &own[..1] }), way, s.parse().unwrap());
            let name = std::path::Path::new(at).file_stem().unwrap().to_string_lossy().into_owned();
            println!("{name} {way} {s} s, {own:?} own: {} s in all, like {} of {}, {} strokes in the last {} s; computed in {} ms", r["whole"], r["like"], r["most"], r["strokes"], r["seconds"], t.elapsed().as_millis());
            std::fs::write(format!("{}/{name}-{way}-{s}.ppm", var("OUT", ".")), [format!("P6\n{} {}\n255\n", paper.w, paper.h).into_bytes(), paper.px.as_flattened().to_vec()].concat()).unwrap();
        } } }
    }

    /// A face with eyes and a mouth before dark leaves, thin light rain over them, a small red flower.
    fn scene() -> Pic {
        let (w, h) = (300usize, 220usize);
        Pic::new(w, h, (0..w * h).map(|k| {
            let (x, y) = ((k % w) as f32, (k / w) as f32);
            let d = (x - 150.0).hypot((y - 100.0) * 0.8);
            if (x - 135.0).hypot(y - 90.0) < 4.0 || (x - 165.0).hypot(y - 90.0) < 4.0 { return [30, 22, 24]; }
            if (x - 150.0).abs() < 10.0 && (y - 128.0).abs() < 2.5 { return [176, 60, 58]; }
            if d < 45.0 { let s = 1.0 - (x - 110.0) / 260.0; return [(236.0 * s) as u8, (196.0 * s) as u8, (176.0 * s) as u8]; }
            if (x - 250.0).hypot(y - 180.0) < 9.0 { return [214, 52, 60]; }
            if (x + y * 0.2) as usize % 29 == 0 && y as usize / 14 % 3 == 0 { return [214, 222, 220]; }
            [14 + (x / 12.0) as u8, 44 + (y / 9.0) as u8, 50]
        }).collect())
    }
    #[test]
    fn in_the_time_there_is_a_face_gets_its_eyes_and_its_shades_where_dots_leave_blocks() {
        let pic = scene();
        let (r, new) = on_paint(&pic, &rounds(&pic, &[5]), "regions", 40);
        let (_, old) = on_paint(&pic, &rounds(&pic, &[5]), "dots", 40);
        assert!(r["whole"].as_f64() < Some(41.0), "{r}");
        // How far the pixels are off, without a blur that would hide what is missing: of the face, and of the thin light lines of the rain.
        let far = |on: &Pic, of: &dyn Fn(usize) -> bool| { let all: Vec<f32> = (0..pic.px.len()).filter(|k| of(*k)).map(|k| off(lab(pic.px[k]), lab(on.px[k]))).collect(); all.iter().sum::<f32>() / all.len() as f32 };
        let (face, rain) = (|k: usize| ((k % pic.w) as f32 - 150.0).hypot((k / pic.w) as f32 - 100.0) < 42.0, |k: usize| pic.px[k] == [214, 222, 220]);
        assert!(far(&new, &face) < 4.0 && far(&new, &face) < far(&old, &face), "the face: {} against {}", far(&new, &face), far(&old, &face));
        assert!(far(&new, &rain) < 12.0 && far(&new, &rain) < far(&old, &rain) * 0.7, "the rain: {} against {}", far(&new, &rain), far(&old, &rain));
        for (x, y) in [(135, 90), (165, 90), (150, 128), (250, 180)] { assert!(off(lab(pic.px[y * pic.w + x]), lab(new.px[y * pic.w + x])) < 25.0, "{x},{y}"); }
    }
    #[test]
    fn a_plan_keeps_to_its_time_and_leaves_to_a_later_round_what_is_its() {
        let pic = scene();
        let (want, white) = (Want::new(&pic), Pic::new(pic.w, pic.h, vec![[255; 3]; pic.w * pic.h]));
        // The colours of the face come later.
        let all: Vec<Rgb> = [[16, 52, 50], [214, 222, 220], [0; 3], [228, 189, 170], [196, 163, 146]].to_vec();
        let costs = Costs { press: 13.0, point: 0.75, swap: 300.0 };
        let mut left = f32::MAX;
        for most in [3000.0, 9000.0, 30_000.0] {
            let plan = pass(&want, &white, &all, 3, 0, 1, costs, most, &mut START.clone());
            assert!(costs.of(&plan) <= most * 1.01 && plan.iter().all(|s| s.colour < 3), "{} of {most}", costs.of(&plan));
            let mut on = white.clone();
            styles::draws(&mut on, &all, &[1], &plan);
            let dark = (0..pic.px.len()).filter(|k| ((k % pic.w) as f32 - 150.0).hypot((k / pic.w) as f32 - 100.0) > 60.0).map(|k| off(lab(pic.px[k]), lab(on.px[k]))).sum::<f32>();
            assert!(dark <= left, "more time, and not nearer");
            left = dark;
        }
        // Where nothing fits it begins all the same.
        assert!(!pass(&want, &white, &all, 3, 0, 1, costs, 350.0, &mut START.clone()).is_empty());
    }
}
