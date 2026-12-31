//! Several pointers at once: how many lines a program takes that are drawn at the very same time, each by a finger of Windows' own making. Here is what is drawn and how
//! it is judged; the fingers themselves are Windows' (`Desktop::fingers`).

use super::hands::Got;
use super::{Point, Rect};

/// One finger: where it goes, and the only window it may touch.
#[derive(Debug, Clone)]
pub struct Finger { pub home: isize, pub way: Vec<Point> }
/// What was sent: how many points of each, and whether it ended early. All of them are lifted in any case.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Sent { pub points: Vec<usize>, pub stopped: bool, pub ms: u64 }

/// In `Got::flags` of a finger: which one it is, and whether it came down or went up.
pub const DOWN: u32 = 256;
pub const UP: u32 = 512;
pub fn flags(id: u32, down: bool, up: bool) -> u32 { id << 16 | if down { DOWN } else { 0 } | if up { UP } else { 0 } }

/// `n` lines, each in a place of its own. No two go the same way: several fingers that move alike are a gesture of Windows, which would take them away from the program.
pub fn lines(area: Rect, n: usize, points: usize) -> Vec<Vec<Point>> {
    let across = (n as f64).sqrt().ceil().max(1.0) as i32;
    let down = (n as i32 + across - 1) / across;
    let (w, h) = (area.width / across, area.height / down);
    (0..n as i32).map(|i| {
        let (mx, my) = (area.x + i % across * w + w / 2, area.y + i / across * h + h / 2);
        let r = (w.min(h) as f64 * 0.36).max(8.0);
        // Flowers with more and more leaves, to the left and to the right.
        let (leaves, turn, from) = ((2 + i % 4) as f64, if i % 2 == 0 { 1.0 } else { -1.0 }, i as f64 * 0.7);
        (0..points).map(|k| {
            let a = from + turn * std::f64::consts::TAU * k as f64 / (points - 1).max(1) as f64;
            let by = r * (0.65 + 0.35 * (leaves * a).cos());
            Point { x: mx + (by * a.cos()).round() as i32, y: my + (by * a.sin()).round() as i32 }
        }).collect()
    }).collect()
}

/// What came of each line: the part of its points the window got from one and the same finger, and whether that one was lifted.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Came { pub part: f64, pub lifted: bool }
pub fn judged(lines: &[Vec<Point>], got: &[Got]) -> Vec<Came> {
    let near = |g: &Got, p: &Point| (g.x - p.x).abs() <= 1 && (g.y - p.y).abs() <= 1;
    lines.iter().map(|l| {
        // Whichever of them began where this line begins: Windows gives them numbers of its own.
        let Some(id) = got.iter().find(|g| g.flags & DOWN != 0 && near(g, &l[0])).map(|g| g.flags >> 16) else { return Came::default() };
        let own: Vec<&Got> = got.iter().filter(|g| g.flags >> 16 == id).collect();
        let mut at = 0;
        // Windows may put movements together: a point that lies on the way it went is there, too.
        let there = l.iter().filter(|p| own[at..].iter().position(|g| near(g, p)).inspect(|k| at += k).is_some()).count();
        Came { part: there as f64 / l.len() as f64, lifted: own.iter().any(|g| g.flags & UP != 0) }
    }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    fn got(p: &Point, id: u32, down: bool, up: bool) -> Got { Got { ms: 0, kind: "touch".into(), x: p.x, y: p.y, flags: flags(id, down, up) } }

    #[test]
    fn every_line_has_its_own_place_and_no_two_go_alike() {
        for n in [1, 2, 5, 10] {
            let area = Rect { x: 40, y: 60, width: 900, height: 500 };
            let all = lines(area, n, 60);
            assert_eq!(all.len(), n);
            assert!(all.iter().flatten().all(|p| area.contains(*p)));
            let boxes: Vec<Rect> = all.iter().map(|l| { let (x, y) = (l.iter().map(|p| p.x).min().unwrap(), l.iter().map(|p| p.y).min().unwrap()); Rect { x, y, width: l.iter().map(|p| p.x).max().unwrap() - x, height: l.iter().map(|p| p.y).max().unwrap() - y } }).collect();
            for (i, a) in boxes.iter().enumerate() { assert!(a.width > 40 && a.height > 40 && boxes[..i].iter().all(|b| a.intersect(*b).is_none()), "{n}: {boxes:?}"); }
            // Never three of them in about the same direction at the same moment.
            for k in 1..60 {
                let ways: Vec<(i32, i32)> = all.iter().map(|l| ((l[k].x - l[k - 1].x).signum(), (l[k].y - l[k - 1].y).signum())).collect();
                assert!(n < 3 || ways.iter().any(|w| *w != ways[0]), "{n} at {k}: {ways:?}");
            }
        }
    }

    #[test]
    fn a_lost_line_one_that_is_torn_and_one_that_stays_down_are_seen() {
        let all = lines(Rect { x: 0, y: 0, width: 800, height: 600 }, 4, 50);
        let mut got_ = Vec::new();
        for k in 0..50 {
            for (i, l) in all.iter().enumerate() {
                // The first is whole; the second ends in the middle; the third is never lifted; the fourth did not come at all.
                if i == 3 || i == 1 && k > 24 { continue; }
                got_.push(got(&l[k], 7 + i as u32, k == 0, i != 2 && k == if i == 1 { 24 } else { 49 }));
            }
        }
        let came = judged(&all, &got_);
        assert_eq!(came[0], Came { part: 1.0, lifted: true });
        assert_eq!((came[1].part, came[1].lifted), (0.5, true));
        assert_eq!(came[2], Came { part: 1.0, lifted: false });
        assert_eq!(came[3], Came::default());
    }
}
