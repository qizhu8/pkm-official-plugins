//! Several ways at the same time in PKM's own window (picture.rs): one picture in four parts, or four papers beside each other with one toolbar for all of them. One
//! mouse draws them in turns (turns.rs), so all of them are seen to grow, and are compared in one look.

use super::art::{self, Pic};
use super::easel::{Ink, Rgb};
use super::engine::Pace;
use super::hands::{End, Is, Test};
use super::parts::{self, Part, Room};
use super::{Desktop, Rect};
use serde_json::{json, Value};

/// The first three grow at the same time; the last one, which is to be the best, comes after them where they share one paper.
pub const WAYS: [&str; 4] = ["dots", "outlines", "sketch", "close"];
/// So many colours for all of them together: what the hand takes once is drawn on every paper.
const COLOURS: usize = 32;
/// The least time (s) for one of them.
const LEAST: u64 = 6;

/// The colours of the picture, with a black for lines.
fn colours(pic: &Pic) -> Vec<Rgb> {
    let mut all = art::palette(pic, COLOURS - 1);
    if !all.iter().any(|c| c.iter().all(|v| *v < 24)) { all.push([0; 3]); }
    all
}

impl Test<'_> {
    /// `boards`: one, and it is divided, or one for each way. The result has `parts`.
    pub(super) fn draws_four(&mut self, boards: &[Rect], pic: &Pic, seconds: u64) -> Is<Value> {
        let palette = colours(pic);
        let pens = art::Painter::new(pic, palette.clone(), Vec::new(), None).pens.into_iter().chain([1]).collect::<std::collections::BTreeSet<i32>>().into_iter().rev().collect::<Vec<_>>();
        let name = self.words["picture"]["drawnAs"].as_str().unwrap_or("").to_string();
        let tools = super::picture::bar(self.target, self.desktop, &palette, &pens, Ink::Flat, &json!({ "board": 0, "papers": boards.len(), "name": name })).map_err(End::Broken)?;
        let each = (seconds / 4).max(LEAST);
        let of = if boards.len() == 1 { parts::quarters(WAYS, each * 4) } else {
            boards.iter().zip(WAYS).map(|(at, way)| Part { way: way.into(), at: [0.0, 0.0, 1.0, 1.0], turn: 0, seconds: each * 2, tools: None, sheet: None, paper: Some(*at) }).collect()
        };
        let (may, interrupt, sleep, pause) = (super::hands::May::only(&self.app), self.interrupt, self.sleep, self.pause);
        let act = |d: &mut dyn Desktop, a: &[Value], pace: Pace| super::hands::sends(d, a, pace, &may, interrupt, sleep, pause);
        parts::draws(self.desktop, &Room { act: &act, sleep, now: self.now, seed: self.seed, at: boards[0] }, &tools, pic, &of, false, &|_, _| {})
    }
}
