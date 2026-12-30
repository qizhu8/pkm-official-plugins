//! What the self-test draws: four pictures, computed from a number, another one each time. Basic shapes; a cube, a cylinder and a sphere at a random
//! angle in a random light, with hidden edges dashed and shade as hatching; an apple and a cup; and a signature with a pen that slows down and lifts.
//! A picture is a list of strokes: what is drawn without letting go.

use super::{Point, Rect};
use std::f64::consts::{PI, TAU};

pub struct Dice(u64);
impl Dice {
    pub fn new(seed: u64) -> Dice {
        let mut d = Dice(seed ^ 0x9E37_79B9_7F4A_7C15);
        d.unit();
        d
    }
    /// From 0 to 1.
    pub fn unit(&mut self) -> f64 {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (self.0 >> 33) as f64 / (1u64 << 31) as f64
    }
    fn from(&mut self, a: f64, b: f64) -> f64 {
        a + (b - a) * self.unit()
    }
}

pub struct Stroke {
    pub points: Vec<Point>,
    /// How much longer than the pace the hand takes at each point (µs); empty: nowhere.
    pub slow: Vec<u64>,
}

type P2 = (f64, f64);
type P3 = (f64, f64, f64);
fn dot(a: P3, b: P3) -> f64 { a.0 * b.0 + a.1 * b.1 + a.2 * b.2 }
fn add(a: P3, b: P3, k: f64) -> P3 { (a.0 + b.0 * k, a.1 + b.1 * k, a.2 + b.2 * k) }
fn cross(a: P3, b: P3) -> P3 { (a.1 * b.2 - a.2 * b.1, a.2 * b.0 - a.0 * b.2, a.0 * b.1 - a.1 * b.0) }
fn unit(a: P3) -> P3 { let n = dot(a, a).sqrt().max(1e-9); (a.0 / n, a.1 / n, a.2 / n) }

/// The strokes so far, and how large it all is: on a large paper points and hatching are further apart.
struct Sheet(Vec<Stroke>, f64);
impl Sheet {
    /// Through these points, one every few pixels.
    fn line(&mut self, way: &[P2]) {
        let mut out: Vec<Point> = Vec::new();
        for (i, b) in way.iter().enumerate() {
            let a = way[i.saturating_sub(1)];
            let n = ((b.0 - a.0).hypot(b.1 - a.1) / (5.0 * self.1)).ceil().max(1.0) as usize;
            for k in 1..=n {
                let t = k as f64 / n as f64;
                let p = Point { x: (a.0 + (b.0 - a.0) * t).round() as i32, y: (a.1 + (b.1 - a.1) * t).round() as i32 };
                if out.last() != Some(&p) {
                    out.push(p);
                }
            }
        }
        if out.len() > 1 {
            self.0.push(Stroke { points: out, slow: Vec::new() });
        }
    }
    fn dashed(&mut self, way: &[P2]) {
        let mut gone = 0.0;
        let mut part: Vec<P2> = Vec::new();
        for w in way.windows(2) {
            let n = ((w[1].0 - w[0].0).hypot(w[1].1 - w[0].1) / 2.0).ceil().max(1.0) as usize;
            for k in 0..n {
                let t = k as f64 / n as f64;
                gone += (w[1].0 - w[0].0).hypot(w[1].1 - w[0].1) / n as f64;
                if gone % (18.0 * self.1) < 10.0 * self.1 { part.push((w[0].0 + (w[1].0 - w[0].0) * t, w[0].1 + (w[1].1 - w[0].1) * t)) } else { self.line(&std::mem::take(&mut part)) }
            }
        }
        self.line(&part);
    }
    /// Straight lines across `r`, `apart` pixels from each other; only where `dark` says so.
    fn hatch(&mut self, r: (f64, f64, f64, f64), angle: f64, apart: f64, dark: &dyn Fn(P2) -> bool) {
        let (c, half) = ((r.0 + r.2 / 2.0, r.1 + r.3 / 2.0), r.2.hypot(r.3) / 2.0);
        let (d, n) = ((angle.cos(), angle.sin()), (-angle.sin(), angle.cos()));
        let apart = apart * self.1;
        let lines = (half / apart) as i32;
        for i in -lines..=lines {
            let mut part: Vec<P2> = Vec::new();
            let at = |t: f64| (c.0 + n.0 * i as f64 * apart + d.0 * t, c.1 + n.1 * i as f64 * apart + d.1 * t);
            let steps = (half * 2.0 / 3.0) as i32;
            // To and fro, as a hand does it.
            for k in 0..=steps {
                let k = if i % 2 == 0 { k } else { steps - k };
                let p = at(-half + k as f64 * 3.0);
                if dark(p) { part.push(p) } else if part.len() > 3 { self.line(&[part[0], *part.last().expect("some")]); part.clear() } else { part.clear() }
            }
            if part.len() > 3 {
                self.line(&[part[0], *part.last().expect("some")]);
            }
        }
    }
}

fn ring(f: impl Fn(f64) -> P2, from: f64, to: f64) -> Vec<P2> {
    (0..=72).map(|i| f(from + (to - from) * i as f64 / 72.0)).collect()
}
fn within(edge: &[P2], p: P2) -> bool {
    let mut is = false;
    for (i, a) in edge.iter().enumerate() {
        let b = edge[(i + 1) % edge.len()];
        if (a.1 > p.1) != (b.1 > p.1) && p.0 < (b.0 - a.0) * (p.1 - a.1) / (b.1 - a.1) + a.0 {
            is = !is;
        }
    }
    is
}
/// The outline around some points.
fn hull(mut p: Vec<P2>) -> Vec<P2> {
    p.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let turn = |o: P2, a: P2, b: P2| (a.0 - o.0) * (b.1 - o.1) - (a.1 - o.1) * (b.0 - o.0);
    let mut out: Vec<P2> = Vec::new();
    for round in 0..2 {
        let start = out.len();
        for q in p.iter() {
            while out.len() >= start + 2 && turn(out[out.len() - 2], out[out.len() - 1], *q) <= 0.0 {
                out.pop();
            }
            out.push(*q);
        }
        out.pop();
        if round == 0 {
            p.reverse();
        }
    }
    out
}
fn bounds(p: &[P2]) -> (f64, f64, f64, f64) {
    let (x0, x1) = p.iter().fold((f64::MAX, f64::MIN), |r, q| (r.0.min(q.0), r.1.max(q.0)));
    let (y0, y1) = p.iter().fold((f64::MAX, f64::MIN), |r, q| (r.0.min(q.1), r.1.max(q.1)));
    (x0, y0, x1 - x0, y1 - y0)
}

/// Lines further apart where there is more light; none in full light.
fn apart(light: f64) -> Option<f64> {
    (light < 0.72).then_some(7.0 + light.max(0.0) * 16.0)
}

fn basic(s: &mut Sheet, cell: impl Fn(usize) -> (P2, f64), dice: &mut Dice) {
    let polygon = |c: P2, k: f64, n: usize, skip: usize, turn: f64| (0..=n).map(|i| { let a = (i * skip) as f64 / n as f64 * TAU - PI / 2.0 + turn; (c.0 + a.cos() * k, c.1 + a.sin() * k) }).collect::<Vec<_>>();
    let tilt = dice.from(-0.3, 0.3);
    let (c, k) = cell(0);
    s.line(&ring(|a| (c.0 + a.cos() * k, c.1 + a.sin() * k), 0.0, TAU));
    let (c, k) = cell(1);
    s.line(&polygon(c, k, 4, 1, PI / 4.0 + tilt));
    let (c, k) = cell(2);
    s.line(&polygon(c, k, 3, 1, tilt));
    let (c, k) = cell(3);
    s.line(&polygon(c, k, 5, 2, tilt));
}

fn solids(s: &mut Sheet, cell: impl Fn(usize) -> (P2, f64), dice: &mut Dice) {
    let (yaw, pitch) = (dice.from(0.25, 1.3), dice.from(0.35, 0.75));
    // From above and from the side, never from behind.
    let sun = if dice.unit() < 0.5 { dice.from(-2.9, -2.2) } else { dice.from(-0.95, -0.25) };
    let light = unit((sun.cos(), sun.sin() * 0.8, dice.from(0.6, 1.0)));
    // z is up; the eye looks along `eye`.
    let eye = (0.0, -pitch.cos(), pitch.sin());
    let flat = |p: P3, c: P2, k: f64| -> P2 { (c.0 + p.0 * k, c.1 - (p.2 * pitch.cos() + p.1 * pitch.sin()) * k) };
    let turned = |p: P3| (p.0 * yaw.cos() - p.1 * yaw.sin(), p.0 * yaw.sin() + p.1 * yaw.cos(), p.2);
    let ground = |p: P3| add(p, light, -p.2 / light.2);

    // The cube.
    let (c, k) = cell(0);
    let k = k * 0.85;
    let at = |p: P3| flat(turned(p), (c.0, c.1 + k * 0.7), k);
    let faces: [(P3, P3, P3); 6] = [((-0.7, -0.7, 0.0), (1.4, 0.0, 0.0), (0.0, 0.0, 1.4)), ((0.7, -0.7, 0.0), (0.0, 1.4, 0.0), (0.0, 0.0, 1.4)), ((0.7, 0.7, 0.0), (-1.4, 0.0, 0.0), (0.0, 0.0, 1.4)), ((-0.7, 0.7, 0.0), (0.0, -1.4, 0.0), (0.0, 0.0, 1.4)),
        ((-0.7, -0.7, 1.4), (1.4, 0.0, 0.0), (0.0, 1.4, 0.0)), ((-0.7, 0.7, 0.0), (1.4, 0.0, 0.0), (0.0, -1.4, 0.0))];
    let corners: Vec<P3> = (0..8).map(|i| (if i & 1 == 0 { -0.7 } else { 0.7 }, if i & 2 == 0 { -0.7 } else { 0.7 }, if i & 4 == 0 { 0.0 } else { 1.4 })).collect();
    let mut edges: Vec<(P3, P3, bool)> = Vec::new();
    for (o, u, v) in faces {
        let n = unit(turned(cross(u, v)));
        let seen = dot(n, eye) > 0.0;
        for (a, b) in [(o, add(o, u, 1.0)), (add(o, u, 1.0), add(add(o, u, 1.0), v, 1.0)), (add(add(o, u, 1.0), v, 1.0), add(o, v, 1.0)), (add(o, v, 1.0), o)] {
            let same = |p: P3, q: P3| (p.0 - q.0).abs() + (p.1 - q.1).abs() + (p.2 - q.2).abs() < 1e-6;
            match edges.iter_mut().find(|e| same(e.0, a) && same(e.1, b) || same(e.0, b) && same(e.1, a)) {
                Some(e) => e.2 |= seen,
                None => edges.push((a, b, seen)),
            }
        }
        if let (true, Some(gap)) = (seen, apart(dot(n, light))) {
            let long = { let (a, b) = (at(o), at(add(o, v, 1.0))); (a.0 - b.0).hypot(a.1 - b.1) };
            let lines = (long / (gap * s.1)) as i32;
            for i in 1..lines {
                let t = i as f64 / lines as f64;
                let (a, b) = (at(add(add(o, v, t), u, 0.03)), at(add(add(o, v, t), u, 0.97)));
                if i % 2 == 0 { s.line(&[a, b]) } else { s.line(&[b, a]) }
            }
        }
    }
    for (a, b, seen) in &edges {
        if *seen { s.line(&[at(*a), at(*b)]) } else { s.dashed(&[at(*a), at(*b)]) }
    }
    let body = hull(corners.iter().map(|p| at(*p)).collect());
    let shade = hull(corners.iter().map(|p| flat(ground(turned(*p)), (c.0, c.1 + k * 0.7), k)).collect());
    s.hatch(bounds(&shade), 0.12, 8.0, &|p| within(&shade, p) && !within(&body, p));

    // The cylinder.
    let (c, k) = cell(1);
    let (k, c) = (k * 0.9, (c.0, c.1 + k * 0.6));
    let rim = |a: f64, z: f64| flat((a.cos() * 0.7, a.sin() * 0.7, z), c, k);
    s.line(&ring(|a| rim(a, 1.5), 0.0, TAU));
    s.line(&ring(|a| rim(a, 0.0), -PI, 0.0));
    s.dashed(&ring(|a| rim(a, 0.0), 0.0, PI));
    s.line(&[rim(0.0, 0.0), rim(0.0, 1.5)]);
    s.line(&[rim(PI, 1.5), rim(PI, 0.0)]);
    let mut a = -PI + 0.06;
    while a < -0.06 {
        let gap = apart(dot((a.cos(), a.sin(), 0.0), light));
        if gap.is_some() {
            s.line(&[rim(a, 0.04), rim(a, 1.46)]);
        }
        a += (gap.unwrap_or(9.0) * s.1 / (k * 0.7) / a.sin().abs().max(0.25)).min(0.4);
    }
    let body = hull((0..40).flat_map(|i| { let a = i as f64 / 40.0 * TAU; [rim(a, 0.0), rim(a, 1.5)] }).collect());
    let shade = hull((0..40).flat_map(|i| { let a = i as f64 / 40.0 * TAU; [0.0, 1.5].map(|z| flat(ground((a.cos() * 0.7, a.sin() * 0.7, z)), c, k)) }).collect());
    s.hatch(bounds(&shade), 0.12, 8.0, &|p| within(&shade, p) && !within(&body, p));

    // The sphere: its lines are where the light falls equally.
    let (c, k) = cell(2);
    let (k, c) = (k * 0.85, (c.0, c.1 + k * 0.6));
    let r = 0.8;
    let place = |n: P3| flat((n.0 * r, n.1 * r, n.2 * r + r), c, k);
    let (right, up) = ((1.0, 0.0, 0.0), cross((1.0, 0.0, 0.0), eye));
    let up = unit((-up.0, -up.1, -up.2));
    s.line(&ring(|a| place(add((right.0 * a.cos(), right.1 * a.cos(), right.2 * a.cos()), up, a.sin())), 0.0, TAU));
    let (e1, e2) = { let e = unit(cross(light, (0.3, 0.1, 1.0))); (e, cross(light, e)) };
    let mut b: f64 = 0.62;
    while b > -0.95 {
        let q = (1.0 - b * b).sqrt();
        let mut part: Vec<P2> = Vec::new();
        for i in 0..=96 {
            let a = i as f64 / 96.0 * TAU;
            let n = add(add((light.0 * b, light.1 * b, light.2 * b), e1, a.cos() * q), e2, a.sin() * q);
            if dot(n, eye) > 0.02 { part.push(place(n)) } else { s.line(&std::mem::take(&mut part)) }
        }
        s.line(&part);
        b -= if b > 0.2 { 0.14 } else { 0.075 };
    }
    let ball: Vec<P2> = ring(|a| place(add((right.0 * a.cos(), right.1 * a.cos(), right.2 * a.cos()), up, a.sin())), 0.0, TAU);
    let shade = hull((0..200).map(|i| { let (z, a) = (1.0 - (i as f64 + 0.5) / 100.0, i as f64 * 2.399_963); let q = (1.0 - z * z).max(0.0).sqrt(); flat(ground((a.cos() * q * r, a.sin() * q * r, z * r + r)), c, k) }).collect());
    s.hatch(bounds(&shade), 0.12, 8.0, &|p| within(&shade, p) && !within(&ball, p));
}

fn still(s: &mut Sheet, r: Rect, dice: &mut Dice) {
    let k = (r.width as f64 / 2.6).min(r.height as f64) * 0.44;
    let c = (r.x as f64 + r.width as f64 / 2.0, r.y as f64 + r.height as f64 * 0.56);
    let left = dice.unit() < 0.5;
    let light = unit((if left { -1.0 } else { 1.0 } * dice.from(0.5, 1.0), -dice.from(0.6, 1.0), 0.6));
    let (a, m) = ((c.0 - k * 1.05, c.1 + k * 0.12), (c.0 + k * 0.85, c.1 - k * 0.08));
    // The apple: round, with a dent where the stem is.
    let apple = ring(|t| { let q = 0.8 + 0.06 * (2.0 * t).cos() - 0.26 * (-((t + PI / 2.0) / 0.38).powi(2)).exp() - 0.07 * (-((t - PI / 2.0) / 0.3).powi(2)).exp(); (a.0 + t.cos() * q * k, a.1 + t.sin() * q * k * 0.94) }, -PI * 1.5, PI * 0.5);
    s.line(&apple);
    s.line(&[(a.0 - k * 0.16, a.1 - k * 0.52), (a.0, a.1 - k * 0.44), (a.0 + k * 0.17, a.1 - k * 0.53)]);
    s.line(&ring(|t| (a.0 + k * 0.16 * t * t, a.1 - k * (0.46 + 0.5 * t)), 0.0, 1.0));
    // The cup: its mouth, its sides that come together below, a handle.
    let mouth = |t: f64| (m.0 + t.cos() * k * 0.62, m.1 - k * 0.55 + t.sin() * k * 0.17);
    s.line(&ring(mouth, 0.0, TAU));
    s.line(&ring(|t| (m.0 + t.cos() * k * 0.53, m.1 - k * 0.54 + t.sin() * k * 0.11), 0.0, TAU));
    let side = |u: f64| (0.62 - 0.17 * u * u, -0.55 + 1.35 * u);
    let mut cup: Vec<P2> = (0..=20).map(|i| side(i as f64 / 20.0)).map(|(x, y)| (m.0 - x * k, m.1 + y * k)).collect();
    cup.extend((0..=20).map(|i| { let t = PI - i as f64 / 20.0 * PI; (m.0 + t.cos() * 0.45 * k, m.1 + 0.8 * k + t.sin() * 0.12 * k) }));
    cup.extend((0..=20).rev().map(|i| side(i as f64 / 20.0)).map(|(x, y)| (m.0 + x * k, m.1 + y * k)));
    s.line(&cup);
    for (w, h) in [(0.42, 0.36), (0.29, 0.23)] {
        s.line(&ring(|t| (m.0 + k * 0.56 + t.cos() * w * k, m.1 + k * 0.05 + t.sin() * h * k), -PI * 0.52, PI * 0.56));
    }
    // Shade: lines one way where it is dim, and across them where it is dark.
    let round = |p: P2, o: P2, rx: f64, ry: f64| { let (x, y) = ((p.0 - o.0) / rx, (p.1 - o.1) / ry); let z = (1.0 - x * x - y * y).max(0.0).sqrt(); dot((x, y, z), light) };
    let bent = |p: P2| { let x = ((p.0 - m.0) / (k * 0.62)).clamp(-1.0, 1.0); dot((x, 0.0, (1.0 - x * x).sqrt()), light) };
    s.hatch(bounds(&apple), -0.8, 11.0, &|p| within(&apple, p) && round(p, a, k * 0.86, k * 0.82) < 0.42);
    s.hatch(bounds(&apple), 0.7, 11.0, &|p| within(&apple, p) && round(p, a, k * 0.86, k * 0.82) < 0.02);
    let on_cup = |p: P2| within(&cup, p) && { let (x, y) = ((p.0 - m.0) / (k * 0.62), (p.1 - m.1 + k * 0.55) / (k * 0.17)); x * x + y * y > 1.0 };
    s.hatch(bounds(&cup), PI / 2.0, 11.0, &|p| on_cup(p) && bent(p) < 0.5);
    s.hatch(bounds(&cup), 0.5, 12.0, &|p| on_cup(p) && bent(p) < 0.12);
    // On the table, away from the light.
    let away = if light.0 < 0.0 { 1.0 } else { -1.0 };
    for (o, w) in [((a.0 + away * k * 0.45, a.1 + k * 0.74), 0.95), ((m.0 + away * k * 0.4, m.1 + k * 0.86), 0.85)] {
        let shade = ring(|t| (o.0 + t.cos() * w * k, o.1 + t.sin() * 0.13 * k), 0.0, TAU);
        s.hatch(bounds(&shade), 0.0, 8.0, &|p| within(&shade, p) && !within(&apple, p) && !within(&cup, p));
    }
}

/// PKM by hand: slower in the bends, and the pen is lifted between the letters.
fn signature(s: &mut Sheet, r: Rect, dice: &mut Dice) {
    let (slant, h) = (dice.from(0.12, 0.42), (r.height as f64 * 0.5).min(r.width as f64 * 0.24));
    let (x0, y0) = (r.x as f64 + (r.width as f64 - h * 3.3) / 2.0, r.y as f64 + r.height as f64 * 0.72);
    let mut wild = || dice.from(-0.03, 0.03);
    let letters: [Vec<P2>; 5] = [
        vec![(0.06, 0.95), (0.05, 0.5), (0.0, 0.0), (0.04, 0.35), (0.08, 0.85), (0.3, 1.04), (0.6, 0.9), (0.55, 0.6), (0.3, 0.46), (0.08, 0.5)],
        vec![(1.02, 1.0), (0.99, 0.5), (0.95, 0.0)],
        vec![(1.52, 1.02), (1.3, 0.75), (1.04, 0.48), (1.2, 0.5), (1.38, 0.25), (1.6, -0.02), (1.75, 0.06)],
        vec![(1.95, 0.0), (2.03, 0.5), (2.12, 0.98), (2.24, 0.6), (2.38, 0.2), (2.56, 0.6), (2.76, 1.0), (2.78, 0.5), (2.84, 0.04), (3.0, 0.02), (3.25, 0.2)],
        vec![(-0.1, -0.22), (0.9, -0.16), (1.9, -0.24), (3.2, -0.12)],
    ];
    for (i, l) in letters.into_iter().enumerate() {
        let p: Vec<P2> = l.into_iter().map(|(x, y)| (x + wild(), y + wild())).map(|(x, y)| (x0 + (x + y * slant) * h, y0 - y * h)).collect();
        // A bent line through all of them (Catmull-Rom).
        let q = |k: isize| p[k.clamp(0, p.len() as isize - 1) as usize];
        let mut way = vec![p[0]];
        for k in 0..p.len() as isize - 1 {
            let (a, b, c, d) = (q(k - 1), q(k), q(k + 1), q(k + 2));
            for j in 1..=14 {
                let t = j as f64 / 14.0;
                let f = |a: f64, b: f64, c: f64, d: f64| 0.5 * (2.0 * b + (c - a) * t + (2.0 * a - 5.0 * b + 4.0 * c - d) * t * t + (3.0 * b - a - 3.0 * c + d) * t * t * t);
                way.push((f(a.0, b.0, c.0, d.0), f(a.1, b.1, c.1, d.1)));
            }
        }
        s.line(&way);
        if let Some(l) = s.0.last_mut().filter(|_| i < 9) {
            let n = l.points.len();
            l.slow = (0..n).map(|k| {
                let (a, b, c) = (l.points[k.saturating_sub(4)], l.points[k], l.points[(k + 4).min(n - 1)]);
                let (u, v) = (((b.x - a.x) as f64, (b.y - a.y) as f64), ((c.x - b.x) as f64, (c.y - b.y) as f64));
                let bend = ((u.0 * v.1 - u.1 * v.0) / (u.0.hypot(u.1) * v.0.hypot(v.1)).max(1.0)).abs();
                (bend * 9000.0) as u64 + if k < 6 || k + 6 > n { 2500 } else { 300 }
            }).collect();
        }
    }
}

/// `kind`: basic, signature, solids or still.
pub fn drawing(kind: &str, seed: u64, r: Rect) -> Vec<Stroke> {
    let (mut s, mut dice) = (Sheet(Vec::new(), (r.height as f64 / 620.0).clamp(0.7, 2.5)), Dice::new(seed.wrapping_mul(7).wrapping_add(kind.len() as u64)));
    let cells = |n: usize| move |i: usize| { let w = r.width as f64 / n as f64; ((r.x as f64 + w * (i as f64 + 0.5), r.y as f64 + r.height as f64 / 2.0), (w.min(r.height as f64)) * 0.42) };
    match kind {
        "basic" => basic(&mut s, cells(4), &mut dice),
        "solids" => solids(&mut s, cells(3), &mut dice),
        "still" => still(&mut s, r, &mut dice),
        _ => signature(&mut s, r, &mut dice),
    }
    // Never outside of the paper.
    for l in &mut s.0 {
        l.points.iter_mut().for_each(|p| (p.x, p.y) = (p.x.clamp(r.x + 2, r.x + r.width - 3), p.y.clamp(r.y + 2, r.y + r.height - 3)));
    }
    s.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn four_pictures_another_one_for_each_number_and_the_same_one_again() {
        let r = Rect { x: 10, y: 20, width: 1200, height: 620 };
        for (kind, least, most) in [("basic", 200, 1200), ("signature", 200, 1200), ("solids", 1000, 8000), ("still", 1500, 4000)] {
            for seed in [1, 48213, 777] {
                let d = drawing(kind, seed, r);
                let n: usize = d.iter().map(|s| s.points.len()).sum();
                assert!((least..=most).contains(&n), "{kind} {seed}: {n} points in {} strokes", d.len());
                assert!(d.iter().all(|s| s.points.len() > 1 && s.points.iter().all(|p| r.contains(*p)) && (s.slow.is_empty() || s.slow.len() == s.points.len())));
            }
            let points = |seed| drawing(kind, seed, r).into_iter().flat_map(|s| s.points).collect::<Vec<_>>();
            assert!(points(48213) == points(48213) && points(48213) != points(48214), "{kind}");
        }
        // For looking at them: PKM_DRAWINGS=folder cargo test drawings
        if let Ok(to) = std::env::var("PKM_DRAWINGS") {
            for (kind, seed) in ["basic", "signature", "solids", "still"].iter().flat_map(|k| [1u64, 48213].map(|s| (*k, s))) {
                let lines: String = drawing(kind, seed, r).iter().map(|s| format!("<polyline points='{}'/>", s.points.iter().map(|p| format!("{},{}", p.x, p.y)).collect::<Vec<_>>().join(" "))).collect();
                std::fs::write(format!("{to}/{kind}-{seed}.svg"), format!("<svg xmlns='http://www.w3.org/2000/svg' width='1220' height='660' fill='none' stroke='#105ac0'><rect width='1220' height='660' fill='white'/>{lines}</svg>")).unwrap();
            }
        }
    }
}
