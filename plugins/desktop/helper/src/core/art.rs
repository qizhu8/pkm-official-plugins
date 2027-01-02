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
pub(super) fn is_paper(c: Rgb) -> bool {
    c.iter().all(|v| *v >= 246)
}

/// Means over a square of `2r + 1`, three times: nearly a round blur.
pub fn blur(v: &[f32], w: usize, h: usize, r: usize) -> Vec<f32> {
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
pub fn palette(pic: &Pic, n: usize) -> Vec<Rgb> {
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
/// Which colours a picture needs that are not there, the most needed first, and in the place of which one each goes: every time the colour that takes
/// away the most of what looks wrong, for the one whose loss is felt the least. Far off counts more than large: a small red flag stays red. The paper's
/// white and the darkest one stay.
pub fn own(pic: &Pic, have: &[Rgb], most: usize) -> Vec<(usize, Rgb)> {
    if have.len() < 4 {
        return Vec::new();
    }
    let small: Vec<[f32; 3]> = pic.scaled(pic.w.min(80), pic.h.min(80)).px.iter().map(|c| lab(*c)).collect();
    let row = |c: Rgb| { let c = lab(c); small.iter().map(|p| (0..3).map(|k| (p[k] - c[k]).powi(2)).sum::<f32>()).collect::<Vec<f32>>() };
    let bright = |i: &usize| have[*i].iter().map(|v| *v as u32).sum::<u32>();
    let stays = [(0..have.len()).max_by_key(bright), (0..have.len()).min_by_key(bright)];
    let mut now: Vec<Vec<f32>> = have.iter().map(|c| row(*c)).collect();
    let mut want: Vec<(Rgb, Vec<f32>)> = palette(pic, have.len() + 10).into_iter().skip(1).map(|c| (c, row(c))).collect();
    let (mut free, mut out): (Vec<usize>, Vec<(usize, Rgb)>) = ((0..have.len()).filter(|i| !stays.contains(&Some(*i))).collect(), Vec::new());
    // What is wrong in all, for each place without the colour that is the nearest there: that is what its loss costs.
    let wrong = |now: &[Vec<f32>], without: Option<usize>, with: Option<&[f32]>| (0..small.len()).map(|p| now.iter().enumerate().filter(|(i, _)| Some(*i) != without).map(|(_, r)| r[p]).chain(with.map(|r| r[p])).fold(f32::MAX, f32::min)).sum::<f32>();
    let first = wrong(&now, None, None);
    let mut so_far = first;
    while out.len() < most && !free.is_empty() && !want.is_empty() {
        let (k, _) = want.iter().enumerate().map(|(k, w)| (k, wrong(&now, None, Some(&w.1)))).min_by(|a, b| a.1.total_cmp(&b.1)).unwrap_or((0, 0.0));
        let (c, r) = want.swap_remove(k);
        let (f, then) = free.iter().enumerate().map(|(f, i)| (f, wrong(&now, Some(*i), Some(&r)))).min_by(|a, b| a.1.total_cmp(&b.1)).unwrap_or((0, f32::MAX));
        // It is not worth a second when nobody sees it.
        if so_far - then < first / 400.0 {
            break;
        }
        let i = free.swap_remove(f);
        now[i] = r;
        so_far = then;
        out.push((i, c));
    }
    out
}
pub fn nearest(palette: &[Rgb], c: Rgb) -> usize {
    // The paper's own white only for what is white: else a light place looks as if it was forgotten. Wherever it stands in this palette.
    let (white, best) = (is_paper(c), |of: &dyn Fn(Rgb) -> bool| palette.iter().enumerate().filter(|(_, p)| of(**p)).min_by_key(|(_, p)| apart(c, **p)).map(|x| x.0));
    best(&|p| is_paper(p) == white).or_else(|| best(&|_| true)).unwrap_or(0)
}

/// As dots: the whole paper in one colour first, so that none of it is left white however early it ends. Then again and again the strokes that bring what is
/// there nearest to the picture for each movement of the pointer, in large dots where it is calm and in small ones where it has details, by what is really on
/// the paper: so it is as good as it can be whenever the time is up, and what did not arrive is drawn again.
#[derive(Clone)]
pub struct Painter {
    pub palette: Vec<Rgb>,
    /// Those of whoever paints before it, one for each size of dots, and the one for the whole paper; or those the program has.
    pub pens: Vec<i32>,
    /// How far the dots of each size are apart, which colour each of them has, and with which pen they are made; the large ones first.
    sizes: Vec<(f64, Vec<usize>, usize)>,
    /// The pen for the whole paper.
    broad: usize,
    /// The colour of the whole paper: what most of the picture is.
    pub ground: usize,
    /// The picture as the strokes are chosen by, smaller when it is large.
    small: Pic,
    /// So many movements one change of colour or pen costs: in real Paint four tenths of a second, in which a thousand dots could be drawn.
    pub swap: f64,
}
/// How wide a round dot must be so that no corner of its square is left out, also when places are rounded. The finest lie on what is painted already: there
/// a pixel more would only blur what they show.
fn covers(apart: f64) -> i32 {
    (apart * std::f64::consts::SQRT_2).ceil() as i32 + (apart > 5.0) as i32
}
/// The colour that most of it has.
fn most_of(is: &[usize], n: usize) -> usize {
    let mut count = vec![0u32; n];
    is.iter().for_each(|c| count[*c] += 1);
    (0..n).max_by_key(|c| count[*c]).unwrap_or(0)
}
impl Painter {
    /// `pens`: those that are taken for something else; `given`: all pens there are, else those it likes best are made.
    pub fn new(pic: &Pic, palette: Vec<Rgb>, mut pens: Vec<i32>, given: Option<Vec<i32>>) -> Painter {
        let ground = most_of(&pic.scaled(pic.w.min(120), pic.h.min(120)).px.iter().map(|c| nearest(&palette, *c)).collect::<Vec<_>>(), palette.len());
        let side = pic.w.min(pic.h) as f64;
        let mut sizes = Vec::new();
        let mut size = |cell: f64, pen: usize| {
            let (gw, gh) = grid(pic, cell);
            sizes.push((cell, pic.scaled(gw, gh).px.iter().map(|c| nearest(&palette, *c)).collect(), pen));
        };
        let broad = if let Some(all) = given {
            pens = all;
            let mut order: Vec<usize> = (0..pens.len()).collect();
            order.sort_by_key(|i| std::cmp::Reverse(pens[*i]));
            order.dedup_by_key(|i| pens[*i]);
            // As far apart as this pen still covers its square; one that is too broad for a dot of this picture is only for the whole paper.
            for i in order.iter().filter(|i| pens[**i] as f64 <= side / 6.0) {
                size(((pens[*i] - 1).max(1) as f64 / std::f64::consts::SQRT_2).max(1.0), *i);
            }
            order.first().copied().unwrap_or(0)
        } else {
            let mut cell = (side / 14.0).clamp(6.0, 70.0);
            while cell > 1.7 {
                size(cell, pens.len());
                pens.push(covers(cell));
                cell /= 1.5;
            }
            pens.push((pic.w.max(pic.h) as i32 / 10).max(24));
            pens.len() - 1
        };
        let by = (pic.w.max(pic.h) as f64 / 640.0).max(1.0);
        Painter { palette, pens, sizes, broad, ground, small: pic.scaled((pic.w as f64 / by) as usize, (pic.h as f64 / by) as usize), swap: 0.0 }
    }
    /// The whole paper, in bands that lie over each other; `seen`: only where some of it is still white.
    pub fn whole(&self, pic: &Pic, seen: Option<&Pic>) -> Vec<Stroke> {
        let pen = self.broad;
        let wide = self.pens[pen];
        let step = (wide - (wide / 8).clamp(1, 4)).max(1);
        (0..=(pic.h as i32 - 1) / step).map(|i| (i * step + step / 2).min(pic.h as i32 - 1)).filter(|y| seen.is_none_or(|s| {
            let rows = (y - step / 2).max(0) as usize * s.w..((y + step / 2 + 1).max(0) as usize * s.w).min(s.px.len());
            s.px[rows].iter().any(white)
        })).map(|y| Stroke { colour: self.ground, pen: Some(pen), points: vec![(0, y), (pic.w as i32 - 1, y)] }).collect()
    }
    /// The best ones for so many movements.
    pub fn next(&self, pic: &Pic, seen: &Pic, most: usize) -> Vec<Stroke> {
        let (w, h) = (self.small.w, self.small.h);
        let by = pic.w as f64 / w as f64;
        let is = seen.scaled(w, h);
        // As people see it: an edge that is missing says more than a tone that is a little off.
        let off: Vec<i32> = self.small.px.iter().zip(&is.px).map(|(a, b)| apart(*a, *b)).collect();
        let mut all: Vec<(f32, usize, Stroke)> = Vec::new();
        for (n, (cell, to, pen)) in self.sizes.iter().enumerate() {
            let (gw, gh) = grid(pic, *cell);
            let r = self.pens[*pen] as f64 / 2.0 / by;
            let middle = |i: usize, n: usize, of: usize| ((i as f64 + 0.5) * of as f64 / n as f64).min(of as f64 - 1.0);
            // For each row of the round dot how far it reaches.
            let reach: Vec<(i32, i32)> = (-(r.ceil() as i32)..=r.ceil() as i32).filter(|y| (*y as f64).abs() <= r).map(|y| (y, (r * r - (y * y) as f64).sqrt() as i32)).collect();
            let gain = |k: usize| {
                let (x, y) = (middle(k % gw, gw, w) as i32, middle(k / gw, gh, h) as i32);
                let colour = self.palette[to[k]];
                let mut sum = 0i64;
                for (dy, wide) in &reach {
                    let y = y + dy;
                    if y < 0 || y >= h as i32 { continue }
                    for p in (y * w as i32 + (x - wide).max(0)) as usize..=(y * w as i32 + (x + wide).min(w as i32 - 1)) as usize {
                        sum += (off[p] - apart(self.small.px[p], colour)) as i64;
                    }
                }
                (sum as f64 * by * by) as f32
            };
            let gains: Vec<f32> = (0..gw * gh).map(gain).collect();
            for y in 0..gh {
                let mut x = 0;
                while x < gw {
                    let (from, c) = (x, to[y * gw + x]);
                    while x < gw && to[y * gw + x] == c { x += 1 }
                    let mut a = from;
                    while a < x {
                        if gains[y * gw + a] <= 0.0 { a += 1; continue }
                        // On as long as it gains, over one between that does not.
                        let (mut b, mut sum, mut end) = (a, 0.0, a);
                        while b < x && (gains[y * gw + b] > 0.0 || b + 1 < x && gains[y * gw + b + 1] > 0.0) { sum += gains[y * gw + b]; if gains[y * gw + b] > 0.0 { end = b } b += 1 }
                        let p = |x: usize| (middle(x, gw, pic.w) as i32, middle(y, gh, pic.h) as i32);
                        let points = if a == end { vec![p(a)] } else { vec![p(a), p(end)] };
                        all.push((sum / (points.len() + 2) as f32, n, Stroke { colour: c, pen: Some(*pen), points }));
                        a = b.max(a + 1);
                    }
                }
            }
        }
        all.sort_by(|a, b| b.0.total_cmp(&a.0));
        // However dear it is: some tools have to fit into the time there is.
        let swap = self.swap.min(most as f64 / 5.0);
        if swap > 0.0 { all = worth(all, most, swap); }
        // Each place once: what a smaller dot brings there is known when the larger one is there.
        const FIELD: i32 = 6;
        let (fw, fh) = (pic.w as i32 / FIELD + 1, pic.h as i32 / FIELD + 1);
        let mut taken = vec![false; (fw * fh) as usize];
        let (mut out, mut spent): (Vec<Stroke>, usize) = (Vec::new(), 0);
        let mut tools = std::collections::HashSet::new();
        for (_, n, s) in all.into_iter().take_while(|x| x.0 > 400.0) {
            if swap > 0.0 && tools.insert((s.pen, s.colour)) { spent += swap as usize; }
            if spent + s.points.len() + 2 > most { break }
            let half = (self.sizes[n].0 / 2.0) as i32;
            let (l, r, y) = (s.points[0].0 - half, s.points.last().map_or(0, |p| p.0) + half, s.points[0].1);
            let fields: Vec<usize> = ((y - half).max(0) / FIELD..=((y + half) / FIELD).min(fh - 1)).flat_map(|fy| (l.max(0) / FIELD..=(r / FIELD).min(fw - 1)).map(move |fx| (fy * fw + fx) as usize)).collect();
            if fields.iter().filter(|f| taken[**f]).count() * 2 > fields.len() { continue }
            fields.iter().for_each(|f| taken[*f] = true);
            spent += s.points.len() + 2;
            out.push(s);
        }
        // Large ones first: small ones lie on them. A few tools at a time, so that little is spent on choosing them.
        let broad = |s: &Stroke| std::cmp::Reverse(s.pen.map_or(0, |p| self.pens[p]));
        out.sort_by_key(|s| (broad(s), s.colour, s.points[0].1, s.points[0].0));
        joined(out, &|pen| self.sizes.iter().find(|s| s.2 == pen).map_or(0.0, |s| s.0 * 1.5))
    }
    /// A dot on each place that is still white and must not be.
    pub fn last(&self, pic: &Pic, seen: &Pic) -> Vec<Stroke> {
        let pen = self.sizes.iter().find(|s| s.0 < 9.0).or(self.sizes.last()).map_or(self.broad, |s| s.2);
        // The square that lies whole in the round dot.
        let wide = (self.pens[pen] as f64 / std::f64::consts::SQRT_2) as i32 - 1;
        let mut left: Vec<bool> = pic.px.iter().zip(&seen.px).map(|(p, d)| white(d) && !is_paper(*p)).collect();
        let mut out = Vec::new();
        for k in 0..left.len() {
            if !left[k] { continue }
            let (x, y) = ((k % pic.w) as i32, (k / pic.w) as i32);
            let at = ((x + wide / 2).min(pic.w as i32 - 1), (y + wide / 2).min(pic.h as i32 - 1));
            for q in (at.1 - wide / 2).max(0)..=(at.1 + wide / 2).min(pic.h as i32 - 1) {
                for p in (at.0 - wide / 2).max(0)..=(at.0 + wide / 2).min(pic.w as i32 - 1) { left[q as usize * pic.w + p as usize] = false }
            }
            out.push(Stroke { colour: nearest(&self.palette, pic.px[k]), pen: Some(pen), points: vec![at] });
        }
        out.sort_by_key(|s| s.colour);
        out
    }
}
/// Those for which it is worth taking their colour and pen: what a tool brings together has to pay for the change as well. `floor`: what a movement must bring
/// at least, as high as the time asks for.
fn worth(all: Vec<(f32, usize, Stroke)>, most: usize, swap: f64) -> Vec<(f32, usize, Stroke)> {
    let mut by: std::collections::HashMap<(Option<usize>, usize), Vec<(f64, f64)>> = Default::default();
    for (v, _, s) in all.iter().filter(|x| x.0 > 400.0) { by.entry((s.pen, s.colour)).or_default().push((*v as f64, s.points.len() as f64 + 2.0)); }
    let pays = |its: &[(f64, f64)], floor: f64| {
        let (net, cost) = its.iter().take_while(|x| x.0 > floor).fold((0.0, 0.0), |a, x| (a.0 + (x.0 - floor) * x.1, a.1 + x.1));
        (net > floor * swap && cost > 0.0).then_some(cost + swap)
    };
    let (mut low, mut high) = (400.0, all.first().map_or(400.0, |x| x.0 as f64));
    for _ in 0..24 {
        let floor = (low + high) / 2.0;
        // Places lie over each other, and each is drawn once: about twice as much is looked at as will be drawn.
        if by.values().filter_map(|i| pays(i, floor)).sum::<f64>() > most as f64 * 1.6 { low = floor } else { high = floor }
    }
    let takes: std::collections::HashSet<_> = by.iter().filter(|(_, i)| pays(i, high).is_some()).map(|(k, _)| *k).collect();
    if takes.is_empty() { return all; }
    all.into_iter().filter(|(v, _, s)| *v as f64 > high && takes.contains(&(s.pen, s.colour))).collect()
}
fn grid(pic: &Pic, cell: f64) -> (usize, usize) {
    ((pic.w as f64 / cell).ceil() as usize, (pic.h as f64 / cell).ceil() as usize)
}
/// Bare paper: a pen with soft edges leaves nearly white there.
pub(super) fn white(c: &Rgb) -> bool {
    c.iter().all(|v| *v >= 253)
}
/// Those with the same pen and colour that begin where another one ends are drawn in one go: that saves letting go, going there and pressing.
fn joined(all: Vec<Stroke>, near: &dyn Fn(usize) -> f64) -> Vec<Stroke> {
    let mut out: Vec<Stroke> = Vec::new();
    for group in all.chunk_by(|a, b| a.pen == b.pen && a.colour == b.colour) {
        let reach = near(group[0].pen.unwrap_or(0));
        let far = |a: (i32, i32), b: (i32, i32)| ((a.0 - b.0) as f64).hypot((a.1 - b.1) as f64);
        let mut used = vec![false; group.len()];
        for i in 0..group.len() {
            if used[i] { continue }
            used[i] = true;
            let mut s = group[i].clone();
            // They are in rows: what is near is not far behind.
            while s.points.len() < 80 {
                let end = *s.points.last().expect("it has points");
                let next = (i + 1..group.len()).take_while(|j| (group[*j].points[0].1 - end.1) as f64 <= reach).filter(|j| !used[*j]).find_map(|j| {
                    let p = &group[j].points;
                    if far(end, p[0]) <= reach { Some((j, false)) } else if far(end, p[p.len() - 1]) <= reach { Some((j, true)) } else { None }
                });
                let Some((j, back)) = next else { break };
                used[j] = true;
                if back { s.points.extend(group[j].points.iter().rev()) } else { s.points.extend(&group[j].points) }
            }
            out.push(s);
        }
    }
    out
}

/// Points that lie on the line between others are left out.
pub fn simpler(p: &[(i32, i32)], by: f32) -> Vec<(i32, i32)> {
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
pub fn parts<T: PartialEq + Copy>(v: &[T], w: usize) -> (Vec<u32>, Vec<(T, usize)>) {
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
pub fn areas(pic: &Pic, palette: &[Rgb], least: usize) -> Vec<usize> {
    areas_by(pic, palette, least, &|_| 1.0)
}
/// The same where a pixel can count for more than one.
pub fn areas_by(pic: &Pic, palette: &[Rgb], least: usize, counts: &dyn Fn(usize) -> f32) -> Vec<usize> {
    let (w, h) = (pic.w, pic.h);
    let mut is: Vec<usize> = pic.px.iter().map(|c| nearest(palette, *c)).collect();
    for _ in 0..10 {
        let (of, mut all) = parts(&is, w);
        let mut sums = vec![0f32; all.len()];
        of.iter().enumerate().for_each(|(k, id)| sums[*id as usize] += counts(k));
        all.iter_mut().zip(&sums).for_each(|(a, s)| a.1 = *s as usize);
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

/// The pixels at the inside of each edge of every area, once around, for all areas that have not the colour of the whole paper.
pub fn edges(is: &[usize], ground: usize, w: usize, h: usize) -> Vec<(usize, Vec<(i32, i32)>)> {
    let (of, _) = parts(is, w);
    let id = |x: i32, y: i32| if x < 0 || y < 0 || x >= w as i32 || y >= h as i32 { u32::MAX } else { of[y as usize * w + x as usize] };
    let mut seen = vec![false; w * h];
    let mut out = Vec::new();
    for k in 0..w * h {
        let (x, y, me) = ((k % w) as i32, (k / w) as i32, of[k]);
        if is[k] == ground || seen[k] || id(x, y - 1) == me {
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
    pub strokes: Vec<Stroke>,
    /// Which colour each pixel is to have.
    is: Vec<usize>,
}
/// First the outlines of all areas, each closed and in its own colour; what is left of the movements is for `fills` and the dots.
/// `painter`: which colours and pens there are, and the colour of the whole paper before it.
pub fn outlines(pic: &Pic, painter: &Painter, most: usize) -> Areas {
    let mut calm = pic.blurred(1);
    // The one that is nearest to three pixels: a line of that colour, not so thin that a bucket runs through it.
    let pen = (0..painter.pens.len()).min_by_key(|i| (painter.pens[*i] - 3).abs()).unwrap_or(0);
    let (mut least, mut round) = (12, 0);
    loop {
        // Fur and leaves have too many edges for the time: then it looks from farther away.
        round += 1;
        if round % 3 == 0 {
            calm = calm.blurred(1);
        }
        let is = areas(&calm, &painter.palette, least);
        let mut lines: Vec<Stroke> = edges(&is, painter.ground, pic.w, pic.h).into_iter().map(|(c, l)| Stroke { colour: c, pen: Some(pen), points: simpler(&l, 1.0) }).collect();
        // A click for each area and what the lines cut off.
        if cost(&lines) + lines.len() * 5 <= most * 7 / 10 || round > 14 {
            // The large ones first, so that he sees early what it becomes.
            let long = |s: &Stroke| s.points.windows(2).map(|p| (p[0].0 - p[1].0).abs() + (p[0].1 - p[1].1).abs()).sum::<i32>();
            lines.sort_by_key(|s| std::cmp::Reverse((long(s) as u32).max(1).ilog2()));
            lines.chunks_mut(40).for_each(|c| c.sort_by_key(|s| s.colour));
            return Areas { strokes: lines, is };
        }
        least = least * 4 / 3 + 2;
    }
}
impl Areas {
    /// A click into each field that has only the colour of the whole paper in what `seen` (the paper as it is now) shows, in the colour most of it should have.
    pub fn fills(&self, painter: &Painter, seen: &Pic) -> Vec<Stroke> {
        let (w, n) = (seen.w, seen.w * seen.h);
        let ground = painter.ground;
        let bare = painter.palette[ground];
        let pen = (0..painter.pens.len()).min_by_key(|i| (painter.pens[*i] - 3).abs()).unwrap_or(0);
        let white: Vec<bool> = seen.px.iter().map(|c| c.iter().zip(bare).all(|(a, b)| a.abs_diff(b) <= 2)).collect();
        let (of, all) = parts(&white, w);
        let mut votes: Vec<Vec<u32>> = all.iter().map(|a| if a.0 { vec![0; painter.palette.len()] } else { Vec::new() }).collect();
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
            (c != ground).then(|| (a.1, Stroke { colour: c, pen: if a.1 >= 6 { None } else { Some(pen) }, points: vec![((k % w) as i32, (k / w) as i32)] }))
        }).collect();
        out.sort_by_key(|o| std::cmp::Reverse(o.0));
        out.chunks_mut(80).for_each(|c| c.sort_by_key(|s| (s.1.pen, s.1.colour)));
        out.into_iter().map(|o| o.1).collect()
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

/// Lightness, red to green and yellow to blue (CIE Lab, over 100): as far apart as two colours are seen.
pub fn lab(c: Rgb) -> [f32; 3] {
    let l = c.map(|v| { let v = v as f32 / 255.0; if v <= 0.040_45 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) } });
    let f = |v: f32| if v > 0.008_856 { v.cbrt() } else { 7.787 * v + 16.0 / 116.0 };
    let x = f((0.4124 * l[0] + 0.3576 * l[1] + 0.1805 * l[2]) / 0.9505);
    let y = f(0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]);
    let z = f((0.0193 * l[0] + 0.1192 * l[1] + 0.9505 * l[2]) / 1.089);
    [1.16 * y - 0.16, 5.0 * (x - y), 2.0 * (y - z)]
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
pub(super) fn contours(pic: &Pic, r: usize) -> Vec<(f32, Vec<(i32, i32)>)> {
    let (w, h) = (pic.w, pic.h);
    // As far apart as eyes see two colours, not only two greys: a red apple before dark green has a contour, too.
    let lab: Vec<[f32; 3]> = pic.px.iter().map(|c| lab(*c)).collect();
    let mut s = vec![(0.0f32, 0.0f32, 0.0f32); w * h];
    let mut most = vec![0.0f32; w * h];
    let by = 1.0 / stretched(&lab.iter().map(|c| c[0]).collect::<Vec<_>>()).1.clamp(0.33, 1.0);
    for c in 0..3 {
        for (k, one) in slopes(&blur(&lab.iter().map(|p| p[c] * by).collect::<Vec<_>>(), w, h, r), w, h).into_iter().enumerate() {
            let all = s[k].0.hypot(one.0);
            if one.0 > most[k] {
                (most[k], s[k]) = (one.0, one);
            }
            s[k].0 = all;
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
    // As clear as the clearest quarter of a photo is clear in any picture: in a drawing with a few strong edges, such as a part from a CAD program, the fine ones count, too.
    let (high, low) = (at(0.75).clamp(0.05, 0.5), at(0.45).clamp(0.03, 0.25));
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

/// By what the others are measured: the first of them, but no more than it says in a photo at most. Else the rim of a part from a CAD program makes nothing of its holes.
fn strongest(lines: &[(f32, Vec<(i32, i32)>)], w: usize, h: usize) -> f32 {
    lines.first().map_or(1.0, |l| l.0.min((w + h) as f32 * 0.5))
}

/// The paper, and a pencil held lightly, normally and firmly.
const LEADS: [Rgb; 4] = [[255; 3], [172, 172, 178], [104, 104, 112], [40, 40, 46]];
/// How light a pencil draws a colour: a strong one is lighter than its grey, as with a red filter before a camera. Else a red apple is as dark as its shadow.
fn for_eyes(c: Rgb) -> f32 {
    grey(c) * 0.4 + *c.iter().max().unwrap_or(&0) as f32 / 255.0 * 0.6
}
/// What a pencil makes of the greys: the paper where it is light, a middle grey where it is darkest, never black: in that nothing would be seen. Parts get
/// some of the difference to what is around them.
fn for_pencil(pic: &Pic) -> Vec<f32> {
    let (w, h) = (pic.w, pic.h);
    let (g, _) = stretched(&pic.px.iter().map(|c| for_eyes(*c)).collect::<Vec<_>>());
    let around = blur(&g, w, h, (w.max(h) / 24).max(4));
    g.iter().zip(&around).map(|(v, a)| {
        // The eye sees a small difference in the dark as well as a large one in the light.
        let tone = 0.34 + 0.66 * (v.powf(0.7) + 1.3 * (v - a) / (a + 0.35)).clamp(0.0, 1.0);
        // Nearly white is the paper.
        tone + (1.0 - tone) * ((tone - 0.86) / 0.06).clamp(0.0, 1.0)
    }).collect()
}
/// How far the pencil looks for contours: finer than this is no thing of its own.
pub(super) fn eye(w: usize, h: usize) -> usize {
    ((w.max(h) as f64 / 380.0).round() as usize).max(1)
}
/// Without the steps of the pixels it was found on.
pub fn smooth(line: &[(i32, i32)]) -> Vec<(i32, i32)> {
    let n = line.len();
    (0..n).map(|i| {
        let r = 3.min(i).min(n - 1 - i);
        let part = &line[i - r..=i + r];
        let mean = |of: &dyn Fn(&(i32, i32)) -> i32| (part.iter().map(of).sum::<i32>() as f32 / part.len() as f32).round() as i32;
        (mean(&|p| p.0), mean(&|p| p.1))
    }).collect()
}
/// How many pens there are for the contours; those after them are for the hatching, 1 to `HATCH` wide.
const CONTOUR: usize = 3;
const HATCH: usize = 5;
/// A hand lets go so often in a contour: a point that gets lost then spoils a short piece, never a line across the picture, and each piece can be looked for.
const PIECE: usize = 12;
/// A pencil sketch: the contours, those of the main things first and firmer. `hatching` comes after them.
pub fn sketch(pic: &Pic, most: usize) -> Plan {
    let (w, h) = (pic.w, pic.h);
    let size = w.max(h) as f64;
    let pens = [1.3, 2.6, 4.2].map(|p| (p * size / 750.0).round().max(1.0) as i32).into_iter().chain(1..=HATCH as i32).collect();
    // A plain thing, as a CAD program shows it, has no folds and no faces: its rims are all there is.
    let (lines, k) = (if super::pencil::flat(pic) { Vec::new() } else { super::pencil::lines(pic) }, super::pencil::scale(w, h));
    let mut strokes: Vec<Stroke> = Vec::new();
    let mut used = 0;
    // What the other way of looking finds as well: the rim of a plain thing, a small hole. Only where no line is yet.
    let mut near = vec![false; w * h];
    let reach = (3.0 * k).ceil() as i32;
    for (x, y) in lines.iter().take(400).flat_map(|l| l.1.iter().copied()) { for b in (y - reach).max(0)..=(y + reach).min(h as i32 - 1) { for a in (x - reach).max(0)..=(x + reach).min(w as i32 - 1) { near[b as usize * w + a as usize] = true; } } }
    let other = contours(pic, eye(w, h));
    let top = strongest(&other, w, h);
    let more: Vec<(f32, Vec<(i32, i32)>)> = other.into_iter().filter(|l| l.0 > top * 0.03 && l.1.len() as f64 > size / 45.0 && l.1.iter().filter(|p| !near[p.1 as usize * w + p.0 as usize]).count() * 10 > l.1.len() * 6).map(|l| (if l.0 > top * 0.15 { 0.04 } else { 0.02 }, l.1)).collect();
    let firm = more.iter().filter(|l| l.0 > 0.03).count();
    let lines: Vec<(f32, Vec<(i32, i32)>)> = more[..firm].iter().cloned().chain(lines).chain(more[firm..].iter().cloned()).collect();
    for (firm, line) in &lines {
        let points = simpler(&smooth(line), 0.55);
        if points.len() < 2 { continue; }
        let pieces: Vec<Vec<(i32, i32)>> = (0..points.len() - 1).step_by(PIECE).map(|i| points[i..(i + PIECE + 1).min(points.len())].to_vec()).collect();
        used += pieces.iter().map(|p| p.len() + 2).sum::<usize>();
        if used > most * 7 / 10 {
            break;
        }
        let (lead, pen) = if *firm > 0.030 && line.len() as f32 > 22.0 * k { (3, 1) } else if *firm > 0.014 { (3, 0) } else { (2, 0) };
        strokes.extend(pieces.into_iter().map(|points| Stroke { colour: lead, pen: Some(pen), points }));
    }
    Plan { palette: LEADS.to_vec(), pens, ink: Ink::Pencil, strokes }
}
/// Which pixels lie beside a firm contour.
fn rim(plan: &Plan, w: usize, h: usize) -> Vec<bool> {
    let wide = (w.max(h) as f32 / 450.0).max(1.5);
    let r = wide.ceil() as i32;
    let round: Vec<(i32, i32)> = (-r..=r).flat_map(|a| (-r..=r).map(move |b| (a, b))).filter(|d| (d.0 as f32).hypot(d.1 as f32) <= wide).collect();
    let mut near = vec![false; w * h];
    for p in plan.strokes.iter().filter(|s| s.colour == 3).flat_map(|s| s.points.windows(2)) {
        let ((x0, y0), (x1, y1)) = (p[0], p[1]);
        let n = (x1 - x0).abs().max((y1 - y0).abs()).max(1);
        for (i, (dx, dy)) in (0..=n).flat_map(|i| round.iter().map(move |d| (i, *d))) {
            let (x, y) = (x0 + (x1 - x0) * i / n + dx, y0 + (y1 - y0) * i / n + dy);
            if x >= 0 && y >= 0 && (x as usize) < w && (y as usize) < h {
                near[y as usize * w + x as usize] = true;
            }
        }
    }
    near
}
/// The shades, from light to dark, each back and forth in one direction without lifting the pencil, as a hand does it: light grey over all that is not
/// light, a darker one over the half tones, and only where it is darkest a second direction across. As near to each other as `most` movements allow.
/// Beside a firm contour a thin rim stays free, so that it is seen. `thin`: the thinnest pen there is. `seen`: what is drawn already.
pub fn hatching(pic: &Pic, plan: &Plan, most: usize, seed: u64, thin: i32, seen: Option<&Pic>) -> Vec<Stroke> {
    let (w, h) = (pic.w, pic.h);
    let (mut tone, rim, k) = (super::pencil::tones(pic), rim(plan, w, h), super::pencil::scale(w, h));
    // Where some of it is on the paper already only what is still too light is shaded: else it gets too dark.
    if let Some(s) = seen {
        let r = (w.max(h) / 60).max(4);
        for ((t, is), want) in tone.iter_mut().zip(blur(&s.greys(), w, h, r)).zip(blur(&for_pencil(pic), w, h, r)) { if want > is - 0.03 { *t = 1.0; } }
    }
    let pen = (k.round() as usize).clamp(1, HATCH).max((thin as usize).min(HATCH));
    let wide = k.max(pen as f32 * 0.9);
    let turn = Dice::new(seed).next(5) as f32 - 2.0;
    // Most of the paper stays light: a ground that is as dark as in the picture swallows the figures.
    let layers = |more: f32| -> Vec<Stroke> {
        // Where there is less time the lines are farther apart and the pencil is blunter: else the shades are hardly there.
        let pen = ((pen as f32 * more.sqrt()).round() as usize).clamp(pen, HATCH);
        [(0.74, 5.0, -52.0, 1, 90.0), (0.52, 4.0, -50.0, 2, 90.0), (0.33, 4.0, -28.0, 2, 90.0), (0.17, 3.4, -50.0, 3, 40.0)].into_iter().flat_map(|(limit, gap, way, lead, least)| {
            let part: Vec<bool> = (0..w * h).map(|i| tone[i] < limit && !rim[i]).collect();
            super::pencil::shade(&part, w, h, gap * wide * more, way + turn, (least * k * k * more * more) as usize).into_iter().map(move |points| Stroke { colour: lead, pen: Some(CONTOUR + pen - 1), points })
        }).collect()
    };
    let (mut more, mut all) = (1.0f32, layers(1.0));
    while cost(&all) > most && more < 30.0 { more *= 1.18; all = layers(more); }
    // With hardly any time the dark masses come first, and all over the paper before any of them is finished: whenever it ends, it is a whole picture.
    if more > 2.5 {
        let (n, lead) = (all.len(), |s: &Stroke| std::cmp::Reverse(s.colour));
        let mut turns: Vec<(std::cmp::Reverse<usize>, usize, Stroke)> = all.into_iter().enumerate().map(|(i, s)| (lead(&s), i % 4 * n + i, s)).collect();
        turns.sort_by_key(|t| (t.0, t.1));
        all = turns.into_iter().map(|t| t.2).collect();
    }
    all
}

/// How like the picture the drawing is, of 100: its colours, seen from some distance so that dots become areas, where 0 would be the empty paper; and how
/// much of the main contours is where it should be. Both alike: good colours without eyes and mouth are no face.
/// How many pixels are still paper where the picture is not white.
pub fn bare(pic: &Pic, drawn: &Pic) -> usize {
    pic.px.iter().zip(&drawn.px).filter(|(p, d)| d.iter().all(|v| *v >= 253) && !is_paper(**p)).count()
}
pub fn likeness(pic: &Pic, drawn: &Pic) -> f64 {
    // As near as he sits to it: steps and missing details count.
    let (a, b) = (pic.blurred(1), drawn.blurred(1));
    let off = |y: &dyn Fn(usize) -> Rgb| a.px.iter().enumerate().map(|(i, c)| c.iter().zip(y(i)).map(|(p, q)| p.abs_diff(q) as f64).sum::<f64>()).sum::<f64>();
    let colours = (100.0 * (1.0 - off(&|i| b.px[i]) / off(&|_| [255; 3]).max(1.0))).max(0.0);
    (colours + same_contours(&a.greys(), &b.greys(), pic.w, pic.h)) / 2.0
}
/// How much of what one sees in it is there, of 100: in each small place how bright it is, how strong its differences are and how they run (the structural similarity that is
/// used for pictures). `likeness` says how far it came with its tools; this is what one would call like it: blots in the right colours are not.
pub fn detail(pic: &Pic, drawn: &Pic) -> f64 {
    const R: usize = 1;
    let (w, h, a, b) = (pic.w, pic.h, pic.greys(), drawn.greys());
    let mean = |v: &[f32]| blur(v, w, h, R);
    let of = |x: &[f32], y: &[f32]| mean(&x.iter().zip(y).map(|(p, q)| p * q).collect::<Vec<_>>());
    let (ma, mb, aa, bb, ab) = (mean(&a), mean(&b), of(&a, &a), of(&b, &b), of(&a, &b));
    let sum: f64 = (0..a.len()).map(|i| {
        let (x, y) = (ma[i], mb[i]);
        let (c1, c2) = (0.0001, 0.0009);
        ((2.0 * x * y + c1) * (2.0 * (ab[i] - x * y) + c2) / ((x * x + y * y + c1) * ((aa[i] - x * x).max(0.0) + (bb[i] - y * y).max(0.0) + c2))) as f64
    }).sum();
    (100.0 * sum / a.len().max(1) as f64).clamp(0.0, 100.0)
}
/// For a sketch, whose colours are no fault: its brightness, and the contours.
pub fn sketch_likeness(pic: &Pic, drawn: &Pic) -> (f64, f64) {
    let (w, h) = (pic.w, pic.h);
    let r = (w.max(h) / 160).max(2);
    let (want, is) = (blur(&for_pencil(pic), w, h, r * 2), blur(&drawn.greys(), w, h, r * 2));
    // Light where the picture is light and dark where it is dark, however strongly: a drawing that is as black as its picture is no better for it.
    let n = (w * h) as f64;
    let (mw, mi) = (want.iter().map(|v| *v as f64).sum::<f64>() / n, is.iter().map(|v| *v as f64).sum::<f64>() / n);
    let (mut both, mut a2, mut b2) = (0.0f64, 0.0f64, 0.0f64);
    for (a, b) in want.iter().zip(&is) { let (a, b) = (*a as f64 - mw, *b as f64 - mi); both += a * b; a2 += a * a; b2 += b * b; }
    // Hardly any difference in it at all: paper, or the same scribble everywhere.
    let bright = if b2 / n < 1e-5 { 0.0 } else { 100.0 * (both / (a2 * b2).sqrt().max(1e-9)).max(0.0) };
    (bright, contours_drawn(pic, drawn))
}
/// How much of the main contours of the picture (of 100) someone sees in the drawing: at each place either a line that is darker than both sides, or a step
/// from light to dark in the right direction; seen along the contour, so that hatching across it is none. What lines all over the paper would hit by chance,
/// which is how much is found beside the contours, does not count.
pub fn contours_drawn(pic: &Pic, drawn: &Pic) -> f64 {
    let (w, h) = (pic.w, pic.h);
    let k = (w.max(h) as f32 / 750.0).max(0.6);
    let (tones, is) = (blur(&for_pencil(pic), w, h, 1), drawn.greys());
    // The lines a hand draws (`sketch`): of a photo those that say most, of a plain thing its rims.
    let plain = super::pencil::flat(pic);
    let lines = if plain { contours(pic, eye(w, h)) } else { super::pencil::lines(pic).into_iter().filter(|l| l.0 > 0.014).collect() };
    let strongest = if plain { strongest(&lines, w, h) } else { 0.0 };
    // Where, and in which direction.
    let mut places: Vec<((f32, f32), (f32, f32))> = Vec::new();
    for (_, line) in lines.iter().filter(|l| l.0 > strongest * 0.06 && l.1.len() as f32 > w.max(h) as f32 / 25.0) {
        let line = smooth(line);
        for i in (4..line.len().saturating_sub(4)).step_by(3) {
            let (a, b) = (line[i - 4], line[i + 4]);
            let (dx, dy) = ((b.0 - a.0) as f32, (b.1 - a.1) as f32);
            let long = dx.hypot(dy);
            if long > 2.0 {
                places.push(((line[i].0 as f32, line[i].1 as f32), (dx / long, dy / long)));
            }
        }
    }
    let found = |shift: (f32, f32)| {
        let (mut of, mut hit) = (0usize, 0usize);
        for ((x, y), (dx, dy)) in &places {
            let (x, y) = (x + shift.0, y + shift.1);
            // The mean along the contour, `off` pixels beside it.
            let mean = |v: &[f32], off: f32| {
                let all: Vec<f32> = (-5..=5).filter_map(|t| {
                    let (px, py) = (x + dx * t as f32 * k - dy * off, y + dy * t as f32 * k + dx * off);
                    (px >= 0.0 && py >= 0.0 && px < w as f32 && py < h as f32).then(|| v[py as usize * w + px as usize])
                }).collect();
                (all.len() > 5).then(|| all.iter().sum::<f32>() / all.len() as f32)
            };
            let side = |v: &[f32], way: f32| {
                let m: Vec<f32> = [4.0, 5.0, 6.0, 7.0, 8.0].iter().filter_map(|o| mean(v, o * way * k)).collect();
                (m.len() > 2).then(|| m.iter().sum::<f32>() / m.len() as f32)
            };
            let (Some(a), Some(b), Some(ta), Some(tb)) = (side(&is, -1.0), side(&is, 1.0), side(&tones, -1.0), side(&tones, 1.0)) else { continue };
            of += 1;
            let line = (-2..=2).filter_map(|o| mean(&is, o as f32 * k)).fold(1.0f32, f32::min);
            let step = (tb - ta).abs() > 0.1 && (b - a) * (tb - ta).signum() > (tb - ta).abs() * 0.6;
            hit += (line < a.min(b) - 0.1 || step) as usize;
        }
        (of > 0).then(|| hit as f64 / of as f64)
    };
    let Some(there) = found((0.0, 0.0)) else { return 100.0 };
    let far = 13.0 * k;
    let beside: Vec<f64> = [(far, far), (-far, far), (far, -far), (-far, -far)].into_iter().filter_map(found).collect();
    let chance = beside.iter().sum::<f64>() / beside.len().max(1) as f64;
    (100.0 * (there - chance) / (1.0 - chance).max(0.01)).max(0.0)
}
/// Those of these contours that are not on the paper, all of them or a good part: a line that got lost can be drawn once more.
pub fn lost(strokes: &[Stroke], seen: &Pic) -> Vec<Stroke> {
    let dark = |x: i32, y: i32| (-1..=1).flat_map(|a| (-1..=1).map(move |b| (x + a, y + b))).any(|(x, y)| x >= 0 && y >= 0 && (x as usize) < seen.w && seen.px.get(y as usize * seen.w + x as usize).is_some_and(|c| grey(*c) < 0.8));
    strokes.iter().filter(|s| {
        let (mut of, mut there) = (0, 0);
        for p in s.points.windows(2) {
            let n = (p[1].0 - p[0].0).abs().max((p[1].1 - p[0].1).abs()).max(1);
            for i in 0..=n {
                (of, there) = (of + 1, there + dark(p[0].0 + (p[1].0 - p[0].0) * i / n, p[0].1 + (p[1].1 - p[0].1) * i / n) as i32);
            }
        }
        there * 10 < of * 8
    }).cloned().collect()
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
pub(super) mod tests {
    use super::super::easel::{Easel, Tool};

    /// A disc with a bore and six bolt holes, as a CAD program shows it: a strong rim, thin lines around the holes.
    fn flange(holes: bool) -> Pic {
        let (w, h) = (400usize, 240usize);
        let ring = |x: f32, y: f32, cx: f32, cy: f32, r: f32| ((x - cx).hypot((y - cy) / 0.6) - r).abs();
        Pic::new(w, h, (0..w * h).map(|k| {
            let (x, y) = ((k % w) as f32, (k / w) as f32);
            let from = (x - 200.0).hypot((y - 120.0) / 0.6);
            let hole = holes && (0..6).any(|i| { let a = i as f32 * std::f32::consts::TAU / 6.0; ring(x, y, 200.0 + 60.0 * a.cos(), 120.0 + 36.0 * a.sin(), 9.0) < 0.6 });
            if from > 90.0 || from < 25.0 { [247; 3] } else if hole { [60, 190, 235] } else { [16, 255, 255] }
        }).collect())
    }
    #[test]
    fn the_holes_of_a_part_are_drawn_and_missed_when_they_are_not() {
        let part = flange(true);
        let plan = sketch(&part, 20_000);
        let near = |s: &Stroke, (cx, cy): (f32, f32)| s.points.iter().any(|p| (p.0 as f32 - cx).hypot((p.1 as f32 - cy) / 0.6) < 13.0);
        for i in 0..6 {
            let a = i as f32 * std::f32::consts::TAU / 6.0;
            assert!(plan.strokes.iter().any(|s| near(s, (200.0 + 60.0 * a.cos(), 120.0 + 36.0 * a.sin()))), "hole {i} is not in the plan");
        }
        let drawn = |of: &Plan| { let mut on = Pic::new(400, 240, vec![[255; 3]; 400 * 240]); super::super::styles::draws(&mut on, &of.palette, &of.pens, &of.strokes); contours_drawn(&part, &on) };
        let (whole, without) = (drawn(&plan), drawn(&sketch(&flange(false), 20_000)));
        assert!(whole > 85.0 && without < 80.0, "with its holes {whole}, without them {without}");
    }

    #[test]
    fn a_picture_gets_the_colours_it_lacks_and_a_small_red_flag_keeps_its_red() {
        // Browns and blues, and one place in fifty is red.
        let of = |x: usize, y: usize| if x < 14 && y < 14 { [214, 30, 32] } else if y < 50 { [120 + (x / 2) as u8, 140, 190] } else { [80 + (x / 4) as u8, 60, 40] };
        let pic = Pic::new(100, 100, (0..10_000).map(|k| of(k % 100, k / 100)).collect());
        let have: Vec<Rgb> = vec![[255; 3], [0; 3], [128; 3], [255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [255, 0, 255], [0, 255, 255], [128, 0, 0]];
        let all = own(&pic, &have, 6);
        assert!((3..=6).contains(&all.len()) && all.iter().all(|(i, _)| *i > 1), "white and black stay: {all:?}");
        let mut then = have.clone();
        all.iter().for_each(|(i, c)| then[*i] = *c);
        let red = then[nearest(&then, [214, 30, 32])];
        assert!(red[0] > 150 && red[1] < 70 && red[2] < 70, "{red:?}");
        let off = |p: &[Rgb]| pic.px.iter().map(|c| apart(*c, p[nearest(p, *c)]) as i64).sum::<i64>();
        assert!(off(&then) * 8 < off(&have), "{} of {}", off(&then), off(&have));
        assert!(own(&pic, &then, 6).len() < 3, "with its colours there is little left to wish");
        assert!(own(&pic, &have[..3], 6).is_empty() && own(&pic, &have, 0).is_empty());
    }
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
    pub fn all(pic: &Pic, most: usize) -> [(Pic, usize); 3] {
        let paint = |p: &Painter, e: &mut Easel, spent: &mut usize| for _ in 0..8 {
            let left = most.saturating_sub(*spent);
            let next = p.next(pic, &seen(e), if left < most / 10 { left } else { left * 3 / 10 });
            painted(e, &next);
            *spent += cost(&next);
        };
        let p = Painter::new(pic, palette(pic, 32), Vec::new(), None);
        let mut a = easel(&Plan { palette: p.palette.clone(), pens: p.pens.clone(), ink: Ink::Smooth, strokes: Vec::new() }, pic);
        let whole = p.whole(pic, None);
        painted(&mut a, &whole);
        assert_eq!(a.paper.iter().filter(|c| white(c)).count(), if p.ground == 0 { a.paper.len() } else { 0 }, "no paper is left after the first strokes");
        let mut first = cost(&whole);
        paint(&p, &mut a, &mut first);
        let q = Painter::new(pic, palette(pic, 22), vec![3], None);
        let o = outlines(pic, &q, most);
        let mut b = easel(&Plan { palette: q.palette.clone(), pens: q.pens.clone(), ink: Ink::Flat, strokes: Vec::new() }, pic);
        painted(&mut b, &q.whole(pic, None));
        painted(&mut b, &o.strokes);
        let fills = o.fills(&q, &seen(&b));
        painted(&mut b, &fills);
        let mut spent = cost(&o.strokes) + cost(&fills);
        paint(&q, &mut b, &mut spent);
        let s = sketch(pic, most);
        let layers = hatching(pic, &s, most.saturating_sub(cost(&s.strokes)), 7, 1, None);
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
        assert!(detail(&pic, &pic) > 99.9 && detail(&pic, &other) < 97.0);
        // Noise in the same colours on the whole has nothing of what one sees in it.
        let noise = |by: i32| Pic::new(200, 120, (0..24_000).map(|k| [(120 + by * (((k * 7919) % 13) as i32 - 6)) as u8; 3]).collect());
        assert!(detail(&noise(8), &noise(0)) < 40.0);
        assert!(likeness(&pic, &pic) > 99.0 && likeness(&pic, &other) < likeness(&pic, &pic) - 1.0 && likeness(&pic, &Pic::new(200, 120, vec![[255; 3]; 24_000])) < 1.0, "{} {}", likeness(&pic, &other), likeness(&pic, &Pic::new(200, 120, vec![[255; 3]; 24_000])));
        let flat = Pic::new(200, 120, vec![[255; 3]; 24_000]);
        let (i, r) = telling(&[flat, pic], 5);
        assert!(i == 1 && r.x < 100 && r.x + r.width > 100, "{i} {r:?}");
    }

    fn opened(f: &std::path::Path) -> Pic {
        let mut r = png::Decoder::new(std::io::BufReader::new(std::fs::File::open(f).unwrap())).read_info().unwrap();
        let mut buf = vec![0; r.output_buffer_size()];
        let i = r.next_frame(&mut buf).unwrap();
        Pic::new(i.width as usize, i.height as usize, buf[..i.buffer_size()].chunks(3).map(|c| [c[0], c[1], c[2]]).collect())
    }
    #[test]
    fn a_sketch_in_which_the_things_are_seen_scores_high_and_a_dark_scribble_or_empty_paper_does_not() {
        let pic = super::super::photo::photo(701).unwrap().scaled(750, 468);
        let drawn = |plan: &Plan, strokes: &[Stroke]| { let mut e = easel(plan, &pic); painted(&mut e, strokes); seen(&e) };
        let p = sketch(&pic, 6000);
        let layers = hatching(&pic, &p, 6000, 7, 1, None);
        let whole = sketch_likeness(&pic, &drawn(&p, &[p.strokes.clone(), layers].concat()));
        if let Ok(f) = std::env::var("PKM_SKETCH") { let pic = opened(std::path::Path::new(&f)); let p = sketch(&pic, 9000); let l = hatching(&pic, &p, 9000, 7, 1, None); let all = [p.strokes.clone(), l].concat(); let d = { let mut e = easel(&p, &pic); painted(&mut e, &all); seen(&e) }; println!("SKETCH {:?} {} strokes cost {}", sketch_likeness(&pic, &d), all.len(), cost(&all)); let mut out = format!("P6 {} {} 255\n", d.w, d.h).into_bytes(); out.extend(d.px.iter().flatten()); std::fs::write(format!("{f}.ppm"), out).unwrap(); }
        assert!(whole.0 > 85.0 && whole.1 > 90.0, "{whole:?}");
        // Dark lines, crossed, all over the paper.
        let scribble: Vec<Stroke> = (0..240).map(|i| Stroke { colour: 3, pen: Some(CONTOUR + 2), points: if i % 2 == 0 { vec![(i * 5 - 300, 0), (i * 5 + 168, 467)] } else { vec![(i * 5 - 300, 467), (i * 5 + 168, 0)] } }).collect();
        let bad = sketch_likeness(&pic, &drawn(&p, &scribble));
        assert!(bad.0 < 50.0 && bad.1 < 30.0, "{bad:?}");
        assert!(contours_drawn(&pic, &Pic::new(750, 468, vec![[255; 3]; 750 * 468])) < 1.0);
        // The outlines alone are enough to know the things again, and one that is missing is found.
        let (outlines, some) = (drawn(&p, &p.strokes), drawn(&p, &p.strokes[4..]));
        let (score, gone, others) = (contours_drawn(&pic, &outlines), lost(&p.strokes[..4], &some).len(), lost(&p.strokes[4..], &some).len());
        assert!(score > 90.0 && gone >= 3 && others == 0, "{score} {gone} {others} of {}", p.strokes.len());
        // A line across the picture that nobody planned.
        let across = Stroke { colour: 3, pen: Some(1), points: vec![(100, 60), (420, 300)] };
        let stray = as_planned(&p, &p.strokes, &drawn(&p, &[p.strokes.clone(), vec![across]].concat()));
        assert!(as_planned(&p, &p.strokes, &outlines) == 100.0 && stray < 99.0, "{stray}");
    }

    /// `PKM_PAIR=photo.png,drawing.png`: what the score says of a drawing that was kept.
    #[test]
    fn a_kept_drawing_is_judged() {
        let Ok(pair) = std::env::var("PKM_PAIR") else { return };
        let all: Vec<Pic> = pair.split(',').map(|f| opened(f.as_ref())).collect();
        eprintln!("PAIR {:?}", sketch_likeness(&all[0], &all[1]));
    }

    /// `PKM_ART=folder`: each picture in it (png) as the three drawings, to be looked at.
    #[test]
    fn to_be_looked_at() {
        let Ok(dir) = std::env::var("PKM_ART") else { return };
        let most = std::env::var("PKM_ART_MOST").ok().and_then(|v| v.parse().ok()).unwrap_or(30_000);
        for f in std::fs::read_dir(&dir).unwrap().flatten().map(|f| f.path()).filter(|p| p.extension().is_some_and(|e| e == "png") && !p.to_string_lossy().contains("--")) {
            let pic = opened(&f);
            let k = (900.0 / pic.w as f64).min(700.0 / pic.h as f64);
            let pic = pic.scaled((pic.w as f64 * k) as usize, (pic.h as f64 * k) as usize);
            let began = std::time::Instant::now();
            let [a, b, c] = all(&pic, most);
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

#[cfg(test)]
mod swaps {
    use super::*;
    #[test]
    fn where_changing_tools_is_dear_few_of_them_bring_more() {
        let (w, h) = (360, 300);
        let pic = Pic::new(w, h, (0..w * h).map(|k| { let (x, y) = ((k % w) as i32, (k / w) as i32); let near = |cx: i32, cy: i32, r: i32| (x - cx).pow(2) + (y - cy).pow(2) < r * r; if near(120, 130, 60) { [200, 60, 50] } else if near(250, 190, 45) { [60, 90, 190] } else if (x / 9 + y / 7) % 5 == 0 { [90, 110, 80] } else { [(120 + x / 4) as u8, (150 + y / 4) as u8, 170] } }).collect());
        let (palette, pens): (Vec<Rgb>, Vec<i32>) = ([[0, 0, 0], [255, 255, 255], [127, 127, 127], [195, 195, 195], [200, 60, 50], [60, 90, 190], [90, 110, 80], [150, 180, 170], [190, 200, 170], [130, 160, 170]].to_vec(), vec![1, 2, 3, 5, 8, 12, 18, 28]);
        let drawn = |swap: f64| {
            let mut p = Painter::new(&pic, palette.clone(), Vec::new(), Some(pens.clone()));
            p.swap = swap;
            let (mut on, mut left) = (Pic::new(w, h, vec![[255; 3]; w * h]), 40_000.0);
            for _ in 0..30 {
                let (mut done, mut was) = (Vec::new(), None);
                for s in p.next(&pic, &on, (left * 0.3) as usize) {
                    left -= s.points.len() as f64 + 2.0 + if was == Some((s.pen, s.colour)) { 0.0 } else { 1200.0 };
                    if left < 0.0 { break; }
                    was = Some((s.pen, s.colour));
                    done.push(s);
                }
                super::super::styles::draws(&mut on, &palette, &pens, &done);
            }
            likeness(&pic, &on)
        };
        let (blind, knows) = (drawn(0.0), drawn(1200.0));
        assert!(knows > blind + 5.0, "{blind} {knows}");
    }
}
