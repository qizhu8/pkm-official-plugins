//! What a way of drawing gets and what it gives. A way is pure code: it never sees a window, a mouse or a clock. The one who calls it (paint.rs) finds the tools
//! of the program, chooses them by clicking, draws, looks at the paper and asks again; so one way works in every program, on a part of a paper as on a whole
//! one, and alone as by turns with others.

use super::art::Pic;
use super::easel::Rgb;
use super::inks::{self, Kind, Trace};

/// The colours there are.
#[derive(Debug, Clone, PartialEq)]
pub enum Colours {
    /// Only these.
    These(Vec<Rgb>),
    /// Any, by a picker. Each new one costs `PICK` movements: colours that nobody can tell apart should be the same one.
    Any,
}

/// What a program has, as it was found and measured there.
#[derive(Debug, Clone, PartialEq)]
pub struct Kit {
    pub colours: Colours,
    /// Each kind of tool there is, and how broad it can be, thin to broad. A bucket has no width.
    pub tools: Vec<(Kind, Vec<i32>)>,
    /// The bare paper.
    pub paper: Rgb,
}
impl Kit {
    pub fn widths(&self, kind: Kind) -> &[i32] {
        self.tools.iter().find(|t| t.0 == kind).map_or(&[], |t| &t.1)
    }
    pub fn has(&self, kind: Kind) -> bool {
        self.tools.iter().any(|t| t.0 == kind)
    }
    /// The one of its colours that is nearest, or this very one.
    pub fn colour(&self, c: Rgb) -> Rgb {
        match &self.colours {
            Colours::These(all) if !all.is_empty() => all[super::art::nearest(all, c)],
            _ => c,
        }
    }
}

/// One stroke, from pressing to letting go: one point is a dot (or where the bucket pours). In pixels of the picture the way was given.
#[derive(Debug, Clone, PartialEq)]
pub struct Mark {
    pub kind: Kind,
    /// One of the kit's (`Kit::colour`).
    pub colour: Rgb,
    /// One of the kit's for this kind.
    pub width: i32,
    pub points: Vec<(i32, i32)>,
}

pub trait Way: Send {
    /// What comes next, for about `most` movements (`cost`), by what is on the paper now. In the order in which it is to be drawn: the caller sorts nothing, and
    /// may stop at any place. It may be asked at any time and any number of times; strokes may be missing on the paper, so only `seen` counts. Nothing: it is done.
    fn next(&mut self, seen: &Pic, most: usize) -> Vec<Mark>;
    /// How the paper should look in the end, where the way means something else than the picture (a poster): by that it is judged.
    fn meant(&self) -> Option<&Pic> {
        None
    }
    /// How like it is what is seen, of 100, by the way's own measure; for the line that is shown while it draws.
    fn like(&self, _seen: &Pic) -> Option<f64> {
        None
    }
}

/// How many movements choosing another colour, width or tool is worth, and picking a colour in a picker.
pub const CHANGE: usize = 6;
pub const PICK: usize = 14;

/// What the pointer has to do for these, in movements.
pub fn cost(all: &[Mark], kit: &Kit) -> usize {
    let colour = if kit.colours == Colours::Any { PICK } else { CHANGE };
    let mut was: Option<&Mark> = None;
    let mut sum = 0;
    for m in all {
        sum += m.points.len() + 2;
        if was.is_none_or(|w| w.colour != m.colour) {
            sum += colour;
        }
        if was.is_none_or(|w| (w.kind, w.width) != (m.kind, m.width)) {
            sum += CHANGE;
        }
        was = Some(m);
    }
    sum
}

/// These on a paper, without any window: as PKM's own drawing window lays its ink.
pub fn lay(on: &mut Pic, kit: &Kit, all: &[Mark]) {
    for m in all {
        if m.kind == Kind::Bucket {
            if let Some(p) = m.points.first() {
                inks::pour(on, m.colour, *p);
            }
            continue;
        }
        let mut trace = Trace::default();
        for p in m.points.windows(2) {
            inks::line(on, kit.paper, &mut trace, m.kind, m.colour, m.width, p[0], p[1]);
        }
        if let [p] = m.points[..] {
            inks::line(on, kit.paper, &mut trace, m.kind, m.colour, m.width, p, p);
        }
    }
}

/// A way from an empty paper to its end, or until `most` movements are spent, `each` at a time: to look at it, and for its tests. The paper, and what it cost.
pub fn tried(way: &mut dyn Way, kit: &Kit, (w, h): (usize, usize), most: usize, each: usize) -> (Pic, usize) {
    let (mut on, mut spent) = (Pic::new(w, h, vec![kit.paper; w * h]), 0);
    while spent < most {
        let next = way.next(&on, each.min(most - spent));
        if next.is_empty() {
            break;
        }
        lay(&mut on, kit, &next);
        spent += cost(&next, kit);
    }
    (on, spent)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The smallest way there is: each row in the colour of its middle.
    struct Rows(Pic, Kit);
    impl Way for Rows {
        fn next(&mut self, seen: &Pic, most: usize) -> Vec<Mark> {
            let (pic, kit) = (&self.0, &self.1);
            let mut out: Vec<Mark> = Vec::new();
            for y in 0..pic.h {
                let k = y * pic.w + pic.w / 2;
                let colour = kit.colour(pic.px[k]);
                if seen.px[k] != colour {
                    out.push(Mark { kind: Kind::Pen, colour, width: 1, points: vec![(0, y as i32), (pic.w as i32 - 1, y as i32)] });
                }
                if cost(&out, kit) > most {
                    break;
                }
            }
            out
        }
    }

    #[test]
    fn a_way_goes_on_by_what_is_seen_and_ends_by_itself() {
        let pic = Pic::new(20, 30, (0..600).map(|k| [(k / 20 * 8) as u8, 40, 200]).collect());
        for colours in [Colours::Any, Colours::These(vec![[0, 40, 200], [120, 40, 200], [240, 40, 200]])] {
            let kit = Kit { colours, tools: vec![(Kind::Pen, vec![1, 3])], paper: [255; 3] };
            let (on, spent) = tried(&mut Rows(pic.clone(), kit.clone()), &kit, (20, 30), 5000, 60);
            assert!(spent < 5000 && on.px.iter().zip(&pic.px).all(|(a, b)| *a == kit.colour(*b)));
        }
    }
}
