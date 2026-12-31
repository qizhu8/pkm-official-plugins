//! What is wrong with a drawing, in things a person would point at: clear edges of the picture that are not there, small closed outlines that are missing (a bolt
//! hole, an eye), and lines that nobody meant. A mean over all pixels says "100 of 100" of a flange without its holes; this does not.

use super::{art::{self, Pic}, easel::Rgb};
use serde_json::{json, Value};

#[derive(Debug, Clone, Default)]
pub struct Faults {
    /// Of 100: how much of the clear edges of the picture has a line or a step beside it, less what lines all over the paper would hit by chance.
    pub shown: Option<f64>,
    /// Small closed outlines of the picture: how many there are, and those that are missing (x, y, width, height).
    pub small: usize,
    pub missing: Vec<[i32; 4]>,
    /// Lines on the paper where nothing was meant.
    pub extra: Vec<[i32; 4]>,
}
/// Under this the picture is not recognised by its edges any more. 18 right drawings of flat pictures had 100, half of one 36 to 39; of photos nothing is said.
const SHOWN: f64 = 50.0;
/// So long something has to be to be called a line.
const LONG: i32 = 14;

impl Faults {
    pub fn bad(&self) -> bool { !self.missing.is_empty() || !self.extra.is_empty() || self.shown.is_some_and(|s| s < SHOWN) }
    /// Into the answer: only what is wrong, and `wrong` when something is.
    pub fn tell(&self, r: &mut Value) {
        if let Some(s) = self.shown { r["edges"] = json!(s.round()); }
        if !self.missing.is_empty() { r["missing"] = json!(self.missing.len()); }
        if !self.extra.is_empty() { r["extra"] = json!(self.extra.len()); }
        if self.shown.is_some_and(|s| s < SHOWN) { r["faint"] = json!(true); }
        if self.bad() { r["wrong"] = json!(true); }
    }
}

fn apart(a: [f32; 3], b: [f32; 3]) -> f32 { (a[0] - b[0]).hypot((a[1] - b[1]).hypot(a[2] - b[2])) }
fn labs(p: &Pic) -> Vec<[f32; 3]> { p.px.iter().map(|c| art::lab(*c)).collect() }
fn near(a: Rgb, b: Rgb, by: u8) -> bool { a.iter().zip(b).all(|(a, b)| a.abs_diff(b) <= by) }
/// Where a colour changes to the next pixel.
fn steps(p: &Pic, l: &[[f32; 3]], least: f32) -> Vec<bool> {
    (0..p.w * p.h).map(|k| (k % p.w + 1 < p.w && apart(l[k], l[k + 1]) > least) || (k + p.w < l.len() && apart(l[k], l[k + p.w]) > least)).collect()
}
fn wider(m: &[bool], w: usize, h: usize, r: usize) -> Vec<bool> {
    let row: Vec<bool> = (0..w * h).map(|k| { let (x, y) = (k % w, k / w); (x.saturating_sub(r)..=(x + r).min(w - 1)).any(|x| m[y * w + x]) }).collect();
    (0..w * h).map(|k| { let (x, y) = (k % w, k / w); (y.saturating_sub(r)..=(y + r).min(h - 1)).any(|y| row[y * w + x]) }).collect()
}
/// A drawing or a diagram, not a photo: most of it is even.
fn flat(p: &Pic) -> bool {
    let even = (0..p.w * p.h).filter(|k| k % p.w + 1 < p.w && k + p.w < p.px.len() && near(p.px[*k], p.px[k + 1], 3) && near(p.px[*k], p.px[k + p.w], 3)).count();
    even * 100 > p.px.len() * 80
}
/// The parts of a mask with their frames, those of some size only.
fn frames(m: &[bool], w: usize) -> Vec<(u32, [i32; 4], usize)> {
    let (of, all) = art::parts(m, w);
    let mut b = vec![[i32::MAX, i32::MAX, -1, -1]; all.len()];
    for (k, id) in of.iter().enumerate().filter(|(k, _)| m[*k]) {
        let (x, y, f) = ((k % w) as i32, (k / w) as i32, &mut b[*id as usize]);
        *f = [f[0].min(x), f[1].min(y), f[2].max(x), f[3].max(y)];
    }
    b.into_iter().enumerate().filter(|(i, f)| all[*i].0 && f[2] >= 0).map(|(i, f)| (i as u32, [f[0], f[1], f[2] - f[0] + 1, f[3] - f[1] + 1], all[i].1)).collect()
}

/// A place on an edge and the direction the edge has there.
type Place = ((f32, f32), (f32, f32));
struct Eye<'a> { w: usize, h: usize, want: &'a [[f32; 3]], is: &'a [[f32; 3]] }
impl Eye<'_> {
    fn mean(&self, v: &[[f32; 3]], (x, y): (f32, f32), (dx, dy): (f32, f32), off: f32) -> Option<[f32; 3]> {
        let (mut sum, mut n) = ([0f32; 3], 0f32);
        for t in -3..=3 {
            let (px, py) = (x + dx * t as f32 - dy * off, y + dy * t as f32 + dx * off);
            if px < 0.0 || py < 0.0 || px >= self.w as f32 || py >= self.h as f32 { continue; }
            let c = v[py as usize * self.w + px as usize];
            (sum, n) = ([sum[0] + c[0], sum[1] + c[1], sum[2] + c[2]], n + 1.0);
        }
        (n > 4.0).then(|| sum.map(|s| s / n))
    }
    /// How much a line stands out from both of its sides here, and how far the sides are apart.
    fn at(&self, v: &[[f32; 3]], p: (f32, f32), d: (f32, f32)) -> Option<(f32, f32)> {
        let side = |s: f32| { let all: Vec<_> = [3.0, 4.0, 5.0].iter().filter_map(|o| self.mean(v, p, d, o * s)).collect(); (!all.is_empty()).then(|| { let n = all.len() as f32; all.iter().fold([0f32; 3], |a, c| [a[0] + c[0] / n, a[1] + c[1] / n, a[2] + c[2] / n]) }) };
        let (a, b) = (side(-1.0)?, side(1.0)?);
        let line = [-1.5, -0.5, 0.5, 1.5].iter().filter_map(|o| self.mean(v, p, d, *o)).map(|c| apart(c, a).min(apart(c, b))).fold(0f32, f32::max);
        Some((line, apart(a, b)))
    }
    /// The share of these places with something to be seen, less what is hit by chance beside them.
    fn shown(&self, all: &[Place], far: f32) -> Option<f64> {
        let found = |by: (f32, f32)| {
            let (mut of, mut hit) = (0usize, 0usize);
            for (p, d) in all {
                let Some((line, step)) = self.at(self.want, *p, *d) else { continue };
                if line.max(step) < 0.05 { continue; }
                let Some((l, s)) = self.at(self.is, (p.0 + by.0, p.1 + by.1), *d) else { continue };
                of += 1;
                hit += (l > (line.max(step) * 0.35).clamp(0.05, 0.18) || step > 0.05 && s > step * 0.4) as usize;
            }
            (of > 5).then(|| hit as f64 / of as f64)
        };
        let there = found((0.0, 0.0))?;
        let beside: Vec<f64> = [(far, far), (-far, far), (far, -far), (-far, -far)].into_iter().filter_map(found).collect();
        let chance = beside.iter().sum::<f64>() / beside.len().max(1) as f64;
        Some((100.0 * (there - chance) / (1.0 - chance).max(0.05)).clamp(0.0, 100.0))
    }
}

/// `pic`: the picture as large as it is drawn; `seen`: the paper there; `meant`: what the strokes that were sent make of white paper, where that is known.
pub fn of(pic: &Pic, seen: &Pic, meant: Option<&Pic>) -> Faults {
    let (w, h) = (pic.w, pic.h);
    let mut out = Faults::default();
    if w < 60 || h < 60 || seen.w != w || seen.h != h { return out; }
    let more = meant.filter(|m| m.w == w && m.h == h).map(|on| unlike(on, seen));
    // Of a photo no outline is clear, and each line may be one of it: only what was not sent is told.
    if !flat(pic) { out.extra = more.map_or_else(Vec::new, |m| long(&m, w, h)); return out; }
    let (want, is) = (labs(pic), labs(seen));
    let eye = Eye { w, h, want: &want, is: &is };
    let lines: Vec<Place> = art::contours(pic, art::eye(w, h)).iter().filter(|l| l.1.len() * 25 > w.max(h)).flat_map(|(_, line)| {
        let line = art::smooth(line);
        (4..line.len().saturating_sub(4)).step_by(3).filter_map(|i| { let (a, b) = (line[i - 4], line[i + 4]); let (dx, dy) = ((b.0 - a.0) as f32, (b.1 - a.1) as f32); let n = dx.hypot(dy); (n > 2.0).then(|| ((line[i].0 as f32, line[i].1 as f32), (dx / n, dy / n))) }).collect::<Vec<_>>()
    }).collect();
    out.shown = eye.shown(&lines, 13.0);

    // Small closed outlines: parts of the edges that stand by themselves and have something inside.
    let edge = steps(pic, &want, 0.06);
    let joined = wider(&edge, w, h, 1);
    let (of, _) = art::parts(&joined, w);
    let most = (w.max(h) / 6) as i32;
    for (id, f, _) in frames(&joined, w) {
        // Smaller ones may be letters. A round hole seen from the side is flat: then its longer side counts.
        let (short, long) = (f[2].min(f[3]), f[2].max(f[3]));
        if short < 8 || short < 12 && long < 15 || long > most { continue; }
        // From outside: what cannot be reached is inside.
        let (bw, bh) = (f[2] as usize + 2, f[3] as usize + 2);
        let on = |x: usize, y: usize| x > 0 && y > 0 && x <= f[2] as usize && y <= f[3] as usize && { let k = (f[1] as usize + y - 1) * w + f[0] as usize + x - 1; joined[k] && of[k] == id };
        let mut out_ = vec![false; bw * bh];
        let mut todo = vec![(0usize, 0usize)];
        while let Some((x, y)) = todo.pop() {
            if out_[y * bw + x] || on(x, y) { continue; }
            out_[y * bw + x] = true;
            if x > 0 { todo.push((x - 1, y)) } if y > 0 { todo.push((x, y - 1)) } if x + 1 < bw { todo.push((x + 1, y)) } if y + 1 < bh { todo.push((x, y + 1)) }
        }
        let inside = (0..bw * bh).filter(|k| !out_[*k] && !on(k % bw, k / bw)).count();
        // Of a small one its own line takes most of the room: a bolt hole of 17 x 10 px has an eighth inside, a word of the same height a twentieth;
        // a small square, as in a palette, is not one a person misses.
        let flat = long >= 15 && long * 10 > short * 13 && long <= short * 2;
        let least = if short < 18 && flat { 10 } else { 25 };
        if inside * 100 < (f[2] * f[3]) as usize * least { continue; }
        // Its outer rim, one pixel in (it was made wider by one).
        let rim: Vec<(f32, f32)> = (0..bw * bh).filter(|k| { let (x, y) = (k % bw, k / bw); on(x, y) && [(0i32, -1i32), (0, 1), (-1, 0), (1, 0)].iter().any(|(a, b)| out_[((y as i32 + b) as usize) * bw + (x as i32 + a) as usize]) }).map(|k| ((f[0] + (k % bw) as i32 - 1) as f32, (f[1] + (k / bw) as i32 - 1) as f32)).collect();
        let (cx, cy) = (f[0] as f32 + f[2] as f32 / 2.0, f[1] as f32 + f[3] as f32 / 2.0);
        let places: Vec<Place> = rim.iter().filter_map(|p| {
            // Which way it runs here: by its neighbours on the rim.
            let (mut xx, mut xy, mut yy) = (0f32, 0f32, 0f32);
            for q in rim.iter().filter(|q| (q.0 - p.0).abs() <= 4.0 && (q.1 - p.1).abs() <= 4.0) { let (a, b) = (q.0 - p.0, q.1 - p.1); xx += a * a; xy += a * b; yy += b * b; }
            let t = 0.5 * (2.0 * xy).atan2(xx - yy);
            let (a, b) = (cx - p.0, cy - p.1);
            let n = a.hypot(b).max(1.0);
            Some(((p.0 + a / n, p.1 + b / n), (t.cos(), t.sin())))
        }).collect();
        // Beside it, not on the next one.
        let Some(share) = eye.shown(&places, f[2].min(f[3]) as f32 * 0.4 + 3.0) else { continue };
        out.small += 1;
        if share < 35.0 { out.missing.push(f); }
    }

    // Lines where nothing is in the picture: on the even ground that goes round it, some pixels away from every edge.
    let calm = wider(&edge, w, h, 5);
    let ground: Vec<bool> = calm.iter().map(|c| !c).collect();
    let (gof, _) = art::parts(&ground, w);
    let big: Vec<u32> = frames(&ground, w).iter().filter(|(_, f, n)| *n * 20 > w * h && (f[0] == 0 || f[1] == 0 || f[0] + f[2] == w as i32 || f[1] + f[3] == h as i32)).map(|g| g.0).collect();
    let paper: Vec<bool> = (0..w * h).map(|k| ground[k] && big.contains(&gof[k])).collect();
    let mut odd: Vec<bool> = (0..w * h).map(|k| paper[k] && !near(seen.px[k], [255; 3], 24) && apart(is[k], want[k]) > 0.06).collect();
    // So much ink there is a tone that was meant.
    if odd.iter().filter(|o| **o).count() * 100 > paper.iter().filter(|p| **p).count() * 6 { odd = vec![false; w * h]; }
    if let Some(m) = more { for (o, m) in odd.iter_mut().zip(m) { *o |= m; } }
    out.extra = long(&odd, w, h);
    out
}

/// Ink on the paper beside the picture, which is at `at` in `sheet`. `before`: how the paper was; what was there already is not ours.
/// `rim`: so far beside the picture its own brushes reach.
pub fn beside(sheet: &Pic, before: Option<&Pic>, at: [i32; 4], rim: i32) -> Vec<[i32; 4]> {
    let (w, h) = (sheet.w, sheet.h);
    let ground = { let mut all = std::collections::HashMap::new(); sheet.px.iter().step_by(7).for_each(|c| *all.entry(*c).or_insert(0usize) += 1); all.into_iter().max_by_key(|c| c.1).map_or([255; 3], |c| c.0) };
    let odd: Vec<bool> = (0..w * h).map(|k| {
        let (x, y) = ((k % w) as i32, (k / w) as i32);
        // The rim of the paper has shadows and handles.
        if x < 3 || y < 3 || x >= w as i32 - 3 || y >= h as i32 - 3 || x >= at[0] - rim && y >= at[1] - rim && x < at[0] + at[2] + rim && y < at[1] + at[3] + rim { return false; }
        !near(sheet.px[k], ground, 24) && before.filter(|b| b.w == w && b.h == h).is_none_or(|b| !near(sheet.px[k], b.px[k], 24))
    }).collect();
    // So much of it is another picture or another window, no stray line.
    if odd.iter().filter(|o| **o).count() * 20 > w * h { return Vec::new(); }
    long(&odd, w, h)
}

/// Where the paper is not as the strokes that were sent make it (after 690aad50's count): one pixel beside it is right, too, each program rounds in its own way.
fn unlike(on: &Pic, seen: &Pic) -> Vec<bool> {
    let (w, h) = (seen.w, seen.h);
    let odd: Vec<bool> = (0..w * h).map(|k| { let (x, y) = (k % w, k / w); !near(seen.px[k], [255; 3], 24) && (y.saturating_sub(1)..=(y + 1).min(h - 1)).all(|v| (x.saturating_sub(1)..=(x + 1).min(w - 1)).all(|u| !near(seen.px[k], on.px[v * w + u], 60))) }).collect();
    // Another pen than was thought, or another drawing altogether: not lines.
    if odd.iter().filter(|o| **o).count() * 20 > w * h { vec![false; w * h] } else { odd }
}
/// Its pieces that are long enough to be seen as a line; gaps of a pixel or two do not part one.
fn long(odd: &[bool], w: usize, h: usize) -> Vec<[i32; 4]> { frames(&wider(odd, w, h, 1), w).into_iter().filter(|(_, f, _)| f[2].max(f[3]) >= LONG + 2).map(|(_, f, _)| f).collect() }

#[cfg(test)]
mod tests {
    use super::*;
    fn opened(f: &str) -> Pic {
        let mut d = png::Decoder::new(std::io::BufReader::new(std::fs::File::open(f).unwrap()));
        d.set_transformations(png::Transformations::normalize_to_color8());
        let mut r = d.read_info().unwrap();
        let mut b = vec![0; r.output_buffer_size()];
        let i = r.next_frame(&mut b).unwrap();
        let n = i.color_type.samples();
        Pic::new(i.width as usize, i.height as usize, b.chunks(n).map(|c| if n < 3 { [c[0]; 3] } else { [c[0], c[1], c[2]] }).collect())
    }
    fn ring(p: &mut Pic, (cx, cy): (f32, f32), (rx, ry): (f32, f32), c: Rgb, fill: Option<Rgb>) {
        for y in 0..p.h { for x in 0..p.w {
            let r = ((x as f32 - cx) / rx).hypot((y as f32 - cy) / ry);
            if (r - 1.0).abs() * rx.min(ry) < 0.9 { p.px[y * p.w + x] = c; } else if let (true, Some(f)) = (r < 1.0, fill) { p.px[y * p.w + x] = f; }
        } }
    }
    const HOLES: [(f32, f32); 6] = [(290.0, 110.0), (200.0, 120.0), (350.0, 150.0), (170.0, 170.0), (320.0, 200.0), (230.0, 210.0)];
    /// A cyan disc with thin blue outlines, whose brightness is nearly that of the disc: `holes` of its six small ones.
    fn disc(holes: usize, sketch: bool) -> Pic {
        let mut p = Pic::new(520, 340, vec![if sketch { [255; 3] } else { [247; 3] }; 520 * 340]);
        let (line, area) = if sketch { ([30; 3], None) } else { ([10, 160, 240], Some([16, 255, 255])) };
        ring(&mut p, (260.0, 165.0), (180.0, 110.0), line, area);
        ring(&mut p, (260.0, 160.0), (50.0, 28.0), line, None);
        HOLES[..holes].iter().for_each(|c| ring(&mut p, *c, (18.0, 11.0), line, None));
        p
    }
    fn across(p: &mut Pic, from: (i32, i32), to: (i32, i32)) { for i in 0..=400 { let (x, y) = (from.0 + (to.0 - from.0) * i / 400, from.1 + (to.1 - from.1) * i / 400); p.px[y as usize * p.w + x as usize] = [60; 3]; } }
    #[test]
    fn what_a_person_would_point_at_is_found_and_nothing_in_a_right_drawing() {
        let pic = disc(6, false);
        for right in [disc(6, true), disc(6, false)] { let f = of(&pic, &right, None); assert!(!f.bad() && f.small == 6, "{f:?}"); }
        let f = of(&pic, &disc(0, true), None);
        assert_eq!((f.missing.len(), f.extra.len()), (6, 0), "{f:?}");
        assert_eq!(of(&pic, &disc(5, true), None).missing.len(), 1);
        let mut line = disc(6, true);
        across(&mut line, (420, 90), (510, 10));
        across(&mut line, (20, 20), (90, 20));
        let f = of(&pic, &line, None);
        assert_eq!((f.missing.len(), f.extra.len()), (0, 2), "{f:?}");
        assert!(of(&pic, &Pic::new(520, 340, vec![[255; 3]; 520 * 340]), None).shown < Some(10.0), "an empty paper shows nothing of it");
        let mut r = json!({});
        f.tell(&mut r);
        assert_eq!((&r["wrong"], &r["extra"], r["missing"].is_null()), (&json!(true), &json!(2), true));
    }
    /// The paper of a program is often small: there a hole is a flat ring of 17 x 10 px, and still one a person misses.
    #[test]
    fn holes_are_missed_on_a_small_paper_too() {
        let small = |holes: usize, sketch: bool| {
            let mut p = Pic::new(400, 237, vec![if sketch { [255; 3] } else { [247; 3] }; 400 * 237]);
            let (line, area) = if sketch { ([30; 3], None) } else { ([10, 160, 240], Some([16, 255, 255])) };
            ring(&mut p, (200.0, 118.0), (84.0, 55.0), line, area);
            [(158.0, 88.0), (215.0, 79.0), (256.0, 103.0), (241.0, 135.0), (184.0, 144.0), (143.0, 120.0)][..holes].iter().for_each(|c| ring(&mut p, *c, (8.5, 5.0), line, None));
            p
        };
        let pic = small(6, false);
        let (right, bare) = (of(&pic, &small(6, true), None), of(&pic, &small(0, true), None));
        assert!(!right.bad() && right.small == 6, "{right:?}");
        assert_eq!(bare.missing.len(), 6, "{bare:?}");
    }
    #[test]
    fn a_line_beside_the_picture_counts_and_what_was_there_before_does_not() {
        let mut sheet = Pic::new(700, 500, vec![[255; 3]; 700 * 500]);
        across(&mut sheet, (20, 480), (200, 480));
        let at = [100, 60, 500, 380];
        assert_eq!(beside(&sheet, None, at, 16).len(), 1);
        assert!(beside(&sheet, Some(&sheet.clone()), at, 16).is_empty());
        across(&mut sheet, (150, 100), (500, 300));
        assert_eq!(beside(&sheet, None, at, 16).len(), 1, "inside of it is another matter");
    }
    #[test]
    fn a_line_nobody_sent_is_found_in_a_photo_too() {
        let photo = Pic::new(300, 200, (0..60_000).map(|k| [(k * 7 % 251) as u8, (k / 300) as u8, (k * 13 % 97) as u8]).collect());
        let mut on = Pic::new(300, 200, vec![[255; 3]; 60_000]);
        // Hatched below, white above: among dense hatching a thin line is in too many pieces to be told from it.
        for y in (110..200).step_by(6) { across(&mut on, (0, y), (299, y)); }
        assert!(!of(&photo, &on, Some(&on)).bad());
        let mut seen = on.clone();
        across(&mut seen, (30, 10), (250, 190));
        assert!(!of(&photo, &seen, Some(&on)).extra.is_empty());
        assert!(!of(&photo, &seen, None).bad(), "without knowing what was sent nothing is said of a photo");
    }
    /// `PKM_FAULTS=folder`: pairs `<name>.pic.png` and `<name>.is.png`: what is wrong with each.
    #[test]
    fn kept_pairs() {
        let Ok(dir) = std::env::var("PKM_FAULTS") else { return };
        let mut all: Vec<String> = std::fs::read_dir(&dir).unwrap().flatten().filter_map(|f| f.file_name().to_string_lossy().strip_suffix(".pic.png").map(String::from)).collect();
        all.sort();
        for n in all {
            let (pic, is) = (opened(&format!("{dir}/{n}.pic.png")), opened(&format!("{dir}/{n}.is.png")));
            let f = of(&pic.scaled(is.w, is.h), &is, None);
            eprintln!("PAIR {} {n}: edges {:?}, small {} missing {:?}, extra {:?}", if f.bad() { "WRONG" } else { "right" }, f.shown.map(|s| s.round()), f.small, f.missing, f.extra);
        }
    }
    /// `PKM_FLAT=folder`: each picture in it is drawn in the three ways without a program; the drawings are kept beside it, to be looked at, and judged.
    #[test]
    fn drawn_here() {
        let Ok(dir) = std::env::var("PKM_FLAT") else { return };
        for f in std::fs::read_dir(&dir).unwrap().flatten().map(|f| f.path()).filter(|p| p.to_string_lossy().ends_with(".flat.png")) {
            let (pic, name) = (opened(&f.to_string_lossy()), f.file_name().unwrap().to_string_lossy().replace(".flat.png", ""));
            for (way, (on, _)) in ["dots", "outlines", "sketch"].iter().zip(super::super::art::tests::all(&pic, 60_000)) {
                let f = of(&pic, &on, None);
                eprintln!("DRAWN {} {name} {way}: edges {:?}, small {} missing {:?}, extra {:?}", if f.bad() { "WRONG" } else { "right" }, f.shown.map(|s| s.round()), f.small, f.missing, f.extra);
                let mut e = png::Encoder::new(std::fs::File::create(format!("{dir}/{name}-{way}.png")).unwrap(), on.w as u32, on.h as u32);
                e.set_color(png::ColorType::Rgb);
                e.write_header().unwrap().write_image_data(&on.px.concat()).unwrap();
            }
        }
    }
}
