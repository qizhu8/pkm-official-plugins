//! A drawing program that PKM has never seen, on the fake desktop: where its paper, colours and pens are, how many there are and what they are called comes
//! from a number, so nothing about it can be built in. It tells nobody what was drawn; only its paper shows it.

use super::easel::{Easel, Ink, Rgb, Tool};
use super::hands::Dice;
use super::sim::{el, win, SimDesktop};
use super::Rect;

const APP: &str = "daub.exe";
const PENS: [&str; 6] = ["Quill", "Reed", "Bristle", "Sponge", "Feather", "Roller"];
const COLOURS: [Rgb; 24] = [[0, 0, 0], [255, 255, 255], [90, 90, 90], [170, 170, 170], [136, 20, 30], [230, 40, 45], [240, 130, 50], [250, 210, 60], [255, 245, 190], [40, 150, 70], [150, 200, 60], [20, 90, 60], [40, 130, 220], [30, 60, 150], [150, 200, 240], [110, 60, 150], [200, 160, 220], [230, 120, 170], [120, 75, 45], [200, 150, 100], [240, 205, 170], [60, 45, 35], [90, 120, 140], [190, 195, 150]];

impl SimDesktop {
    /// What its tools are called: the pens from thin to broad, then the bucket.
    pub fn show_atelier(&mut self, seed: u64) -> Vec<String> {
        let mut dice = Dice::new(seed);
        self.windows.clear();
        self.windows.push(win("Code.exe", "work - Visual Studio Code", Rect { x: 0, y: 0, width: 1280, height: 780 }, [30, 30, 30], Vec::new()));
        let at = Rect { x: 20 + dice.next(120), y: 10 + dice.next(50), width: 860 + dice.next(200), height: 560 + dice.next(120) };
        // The strip with the tools is on one of the four sides.
        let (side, broad) = (dice.next(4), 96);
        let paper = match side { 0 => Rect { y: at.y + 30 + broad, height: at.height - 50 - broad, x: at.x + 20, width: at.width - 40 }, 1 => Rect { y: at.y + 40, height: at.height - 60 - broad, x: at.x + 20, width: at.width - 40 }, 2 => Rect { x: at.x + 20 + broad, width: at.width - 40 - broad, y: at.y + 40, height: at.height - 60 }, _ => Rect { x: at.x + 20, width: at.width - 40 - broad, y: at.y + 40, height: at.height - 60 } };
        let strip = match side { 0 => Rect { x: at.x + 20, y: at.y + 28, width: at.width - 40, height: broad - 6 }, 1 => Rect { x: at.x + 20, y: at.y + at.height - broad - 14, width: at.width - 40, height: broad - 6 }, 2 => Rect { x: at.x + 14, y: at.y + 40, width: broad - 6, height: at.height - 60 }, _ => Rect { x: at.x + at.width - broad - 12, y: at.y + 40, width: broad - 6, height: at.height - 60 } };
        let mut colours = COLOURS.to_vec();
        for i in (1..colours.len()).rev() { colours.swap(i, dice.next(i as i32 + 1) as usize) }
        colours.truncate(16 + dice.next(9) as usize);
        for must in [[0; 3], [255; 3]] { if !colours.contains(&must) { colours[dice.next(8) as usize] = must } }
        let (size, step) = (12 + dice.next(7), 22);
        let across = if side < 2 { 14 } else { 4 };
        let mut tools: Vec<(Rect, Tool)> = (0..colours.len() as i32).map(|i| (Rect { x: strip.x + 4 + i % across * step, y: strip.y + 4 + i / across * step, width: size, height: size }, Tool::Colour(i as usize))).collect();
        let pens = vec![1 + dice.next(2), 4 + dice.next(2), 8 + dice.next(3), 16 + dice.next(8)];
        let mut names = PENS.map(String::from).to_vec();
        for i in (1..names.len()).rev() { names.swap(i, dice.next(i as i32 + 1) as usize) }
        names.truncate(pens.len());
        names.push("Flood".into());
        let mut w = win(APP, "Daub", at, [225, 228, 232], Vec::new());
        // In any order, as in life.
        let mut order: Vec<usize> = (0..names.len()).collect();
        for i in (1..order.len()).rev() { order.swap(i, dice.next(i as i32 + 1) as usize) }
        for (k, i) in order.into_iter().enumerate() {
            let k = k as i32;
            let r = if side < 2 { Rect { x: strip.x + 340 + k * 70, y: strip.y + 10, width: 62, height: 26 } } else { Rect { x: strip.x + 4, y: strip.y + 170 + k * 34, width: 80, height: 26 } };
            w.elements.push(el("button", &names[i], r.x, r.y, r.width, r.height));
            tools.push((r, if i < pens.len() { Tool::Pen(i) } else { Tool::Bucket }));
        }
        let mut e = Easel::new(paper, Rect::default(), colours, pens, Ink::Flat);
        e.tools = tools;
        (e.tool, e.colour) = (Tool::Pen(1), e.palette.iter().position(|c| *c == [0; 3]).unwrap_or(0));
        self.windows.insert(0, w);
        self.easel = Some(e);
        names
    }
    /// Its bars were dragged to another side: paper, colours and tools are somewhere else in the window.
    pub fn atelier_moves(&mut self, dx: i32, dy: i32) {
        let go = |r: &mut Rect| { r.x += dx; r.y += dy };
        if let Some(e) = self.easel.as_mut() {
            go(&mut e.board);
            e.tools.iter_mut().for_each(|t| go(&mut t.0));
        }
        if let Some(w) = self.windows.iter_mut().find(|w| w.app == APP) {
            w.elements.iter_mut().for_each(|e| go(&mut e.rect));
            w.rect.x += dx.min(0); w.rect.y += dy.min(0); w.rect.width += dx.abs(); w.rect.height += dy.abs();
        }
    }
    /// What is on its paper, `across` × `down` fields of it: for the judge of a test.
    pub fn atelier(&self, across: usize, down: usize) -> Vec<Rgb> {
        self.easel.as_ref().map(|e| super::art::Pic::new(e.board.width as usize, e.board.height as usize, e.paper.clone()).scaled(across, down).px).unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::super::{paper, sim::SimDesktop, Desktop};
    use super::*;

    #[test]
    fn paper_and_every_colour_of_a_program_nobody_knows_are_found_by_looking() {
        for seed in 0..60 {
            let mut d = SimDesktop::scene();
            d.show_atelier(seed);
            let w = d.front().unwrap().rect;
            let b = d.capture(w).unwrap();
            let (p, white) = paper::find(&b).unwrap();
            let e = d.easel.as_ref().unwrap();
            assert_eq!((Rect { x: p.x + w.x, y: p.y + w.y, ..p }, white), (e.board, [255; 3]), "{seed}");
            let seen = paper::palette(&b, p);
            let missing: Vec<_> = e.tools.iter().map(|(r, t)| (*r, *t)).filter_map(|(r, t)| if let Tool::Colour(c) = t { Some((r, e.palette[c])) } else { None }).filter(|(r, c)| !seen.iter().any(|s| s.0 == *c && r.contains(super::super::Point { x: w.x + s.1.center().x, y: w.y + s.1.center().y }))).collect();
            assert!(missing.is_empty() && seen.len() == e.palette.len(), "{seed}: {missing:?}, {} seen", seen.len());
        }
    }
    #[test]
    fn a_drawing_is_found_again_where_it_went_and_another_one_is_not() {
        let mut dice = Dice::new(3);
        let mut pic = |w: usize, h: usize| { let c: Vec<_> = (0..40).map(|_| (dice.next(w as i32), dice.next(h as i32), 5 + dice.next(40), [0; 3].map(|_| dice.next(250) as u8))).collect(); super::super::art::Pic::new(w, h, (0..w * h).map(|k| { let (x, y) = ((k % w) as i32, (k / w) as i32); c.iter().rev().find(|b| (x - b.0).pow(2) + (y - b.1).pow(2) < b.2 * b.2).map_or([90; 3], |b| b.3) }).collect()) };
        let (was, other) = (pic(300, 200), pic(300, 200));
        let mut window = pic(700, 500);
        let mut put = |at: (usize, usize), p: &super::super::art::Pic| for y in 0..200 { for x in 0..300 { window.px[(at.1 + y) * 700 + at.0 + x] = p.px[y * 300 + x]; } };
        put((160, 90), &was);
        // A menu lies over a part of it.
        put((400, 250), &other);
        let moved = super::super::paint::moved(&was, &window, (120, 200), 240);
        assert_eq!(moved, Some((40, -110)));
        assert_eq!(super::super::paint::moved(&pic(300, 200), &window, (120, 200), 240), None);
    }
    #[test]
    fn a_window_without_colours_has_no_palette() {
        let mut d = SimDesktop::scene();
        d.show_basics(None, false);
        let w = d.front().unwrap().rect;
        assert!(paper::palette(&d.capture(w).unwrap(), Rect::default()).is_empty());
    }
}
