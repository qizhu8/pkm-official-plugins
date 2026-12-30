//! A red packet in a chat: messages come in and move all that is there upwards; at a moment nobody knows one of them is a red packet. A click on it brings
//! a coin, a click on the coin opens it. Others look nearly like it: a red message, a gift card of another colour, a packet that was opened already.
//! Whoever clicks anything else has clicked wrong.

use super::engine::Pace;
use super::frame::Bgra;
use super::games::{blobs, inside, median, Piece, Play, Shape};
use super::guard::Stop;
use super::hands::{click, Dice, End, Is, Place, Test};
use super::Point;
use serde_json::{json, Value};

type Rgb = [u8; 3];
const RED: Rgb = [214, 60, 48];
const GOLD: Rgb = [246, 196, 70];
/// A packet is gone after this: somebody else had it.
const LASTS: u64 = 1200;
const COIN_LASTS: u64 = 1500;

#[derive(Debug, Clone, Copy, PartialEq)]
enum Kind {
    Text,
    RedText,
    Gift,
    Opened,
    Packet,
}
#[derive(Debug, Clone)]
struct Message {
    kind: Kind,
    from: u64,
    /// Its width, and whether it is one of the user's own, at the right.
    wide: i32,
    mine: bool,
    shown: Option<u64>,
    clicked: Option<u64>,
    /// When the coin comes, and where; when it was there; when it was hit.
    after: u64,
    coin: Point,
    coin_shown: Option<u64>,
    opened: Option<u64>,
}
pub struct Chat {
    began: u64,
    size: (i32, i32),
    k: f64,
    messages: Vec<Message>,
    wrong: u32,
    /// What can be clicked now: the message, whether it is its coin, its edge.
    on: Vec<(usize, bool, Vec<Point>)>,
    next: Vec<(usize, bool, Vec<Point>)>,
}

fn square(x: i32, y: i32, w: i32, h: i32) -> Vec<Point> {
    vec![Point { x, y }, Point { x: x + w, y }, Point { x: x + w, y: y + h }, Point { x, y: y + h }]
}
/// Half of it white.
fn pale(c: Rgb) -> Rgb {
    c.map(|v| (v as u16 + 255 * 2).div_ceil(3) as u8)
}

impl Chat {
    pub fn new(seed: u64, size: (i32, i32), k: f64, began: u64) -> Chat {
        let mut dice = Dice::new(seed ^ 0x5EED);
        // Three packets among eleven messages, never the first two and never one after the other.
        let first = 2 + dice.next(2);
        let second = first + 2 + dice.next(2);
        let packets = [first, second, second + 2 + dice.next(2)];
        let (mut t, mut messages) = (300, Vec::new());
        for i in 0..11 {
            let packet = packets.contains(&i);
            let kind = if packet { Kind::Packet } else { [Kind::Text, Kind::RedText, Kind::Gift, Kind::Opened, Kind::Text][dice.next(5) as usize] };
            let wide = if kind == Kind::Text || kind == Kind::RedText { 160 + dice.next(220) } else { 210 };
            let coin = Point { x: size.0 / 4 + dice.next(size.0 / 2), y: size.1 / 4 + dice.next(size.1 / 2) };
            messages.push(Message { kind, from: t, wide: (wide as f64 * k) as i32, mine: !packet && dice.next(3) == 0, shown: None, clicked: None, after: 60 + dice.next(200) as u64, coin, coin_shown: None, opened: None });
            t += 220 + dice.next(380) as u64;
        }
        Chat { began, size, k, messages, wrong: 0, on: Vec::new(), next: Vec::new() }
    }
    fn packets(&self) -> impl Iterator<Item = &Message> {
        self.messages.iter().filter(|m| m.kind == Kind::Packet)
    }
}

impl Play for Chat {
    fn scene(&mut self, t: u64) -> Vec<Piece> {
        let now = t.saturating_sub(self.began);
        let px = |n: i32| (n as f64 * self.k) as i32;
        let mut out = vec![Piece { edge: square(0, 0, self.size.0, self.size.1), colour: [243, 244, 246] }];
        self.next.clear();
        let mut y = self.size.1 - px(12);
        for (i, m) in self.messages.iter().enumerate().rev().filter(|(_, m)| m.from <= now) {
            let high = px(if matches!(m.kind, Kind::Text | Kind::RedText) { 42 } else { 66 });
            y -= high;
            if y < 0 {
                break;
            }
            let x = if m.mine { self.size.0 - m.wide - px(16) } else { px(16) };
            let gone = m.clicked.is_some() || m.shown.is_some_and(|s| t > s + LASTS);
            let card = match m.kind { Kind::Text => [255; 3], Kind::RedText => RED, Kind::Gift => [70, 130, 200], Kind::Opened => pale(RED), Kind::Packet if gone => pale(RED), Kind::Packet => RED };
            let edge = square(x, y, m.wide, high);
            out.push(Piece { edge: edge.clone(), colour: card });
            let line = |l: i32, part: i32, colour: Rgb| Piece { edge: square(x + l, y + px(18), (m.wide - l - px(16)) * part / 100, px(6)), colour };
            match m.kind {
                Kind::Text => out.push(line(px(14), 100, [190, 194, 200])),
                Kind::RedText => out.push(line(px(14), 100, [255; 3])),
                kind => {
                    let gold = if kind == Kind::Opened || kind == Kind::Packet && gone { pale(GOLD) } else { GOLD };
                    out.push(Piece { edge: Shape::Disc.outline(Point { x: x + px(34), y: y + high / 2 }, px(18)), colour: gold });
                    out.push(line(px(66), 100, pale(card)));
                }
            }
            self.next.push((i, false, edge));
            y -= px(10);
        }
        for (i, m) in self.messages.iter().enumerate() {
            let there = m.clicked.is_some_and(|c| t >= c + m.after) && m.opened.is_none() && m.coin_shown.is_none_or(|s| t < s + COIN_LASTS);
            if there {
                let r = px(52);
                out.push(Piece { edge: square(m.coin.x - r * 3 / 2, m.coin.y - r * 3 / 2, r * 3, r * 3), colour: RED });
                let edge = Shape::Disc.outline(m.coin, r);
                out.push(Piece { edge: edge.clone(), colour: GOLD });
                out.push(Piece { edge: square(m.coin.x - r / 4, m.coin.y - r / 4, r / 2, r / 2), colour: RED });
                self.next.push((i, true, edge));
            }
        }
        out
    }
    fn drawn(&mut self, t: u64) {
        self.on = std::mem::take(&mut self.next);
        for (i, coin, _) in &self.on {
            let m = &mut self.messages[*i];
            if *coin { m.coin_shown.get_or_insert(t) } else { m.shown.get_or_insert(t) };
        }
    }
    fn down(&mut self, p: Point, t: u64) {
        let hit = self.on.iter().rev().find(|(.., edge)| inside(edge, p)).map(|(i, coin, _)| (*i, *coin));
        match hit {
            Some((i, true)) => self.messages[i].opened = Some(t),
            Some((i, false)) if self.messages[i].kind == Kind::Packet && self.messages[i].clicked.is_none() && self.messages[i].shown.is_some_and(|s| t <= s + LASTS) => self.messages[i].clicked = Some(t),
            _ => self.wrong += 1,
        }
    }
    fn count(&self) -> (usize, usize) {
        (self.packets().filter(|m| m.opened.is_some()).count(), self.packets().filter(|m| m.shown.is_some()).count())
    }
    fn over(&self, t: u64) -> bool {
        t >= self.began + self.messages.last().map_or(0, |m| m.from) + 900
    }
    /// For each packet `[shown, clicked, its coin shown, opened]`.
    fn report(&self) -> Value {
        let at = |t: Option<u64>| t.map(|t| t.saturating_sub(self.began));
        json!({ "packets": self.packets().map(|m| [at(m.shown), at(m.clicked), at(m.coin_shown), at(m.opened)]).collect::<Vec<_>>(), "wrong": self.wrong, "messages": self.messages.len() })
    }
}

fn is(b: &Bgra, i: usize, c: Rgb) -> bool {
    (0..3).map(|k| b.data[i + k].abs_diff(c[2 - k]) as u32).sum::<u32>() < 60
}
/// What has to be clicked in this picture: the coin if there is one, else a red packet: something golden with this red left and right of it.
pub fn find(b: &Bgra) -> Option<(Point, bool)> {
    let golden = blobs(b, 12, &|i| is(b, i, GOLD));
    let red = |x: i32, y: i32| x >= 0 && y >= 0 && (x as usize) < b.width && (y as usize) < b.height && is(b, (y as usize * b.width + x as usize) * 4, RED);
    let seen: Vec<(Point, bool)> = golden.iter().filter_map(|s| {
        // How wide it is there.
        let r = (((s.size * 9) as f64 / std::f64::consts::PI).sqrt() * 1.12) as i32 + 3;
        let hole = red(s.at.x, s.at.y);
        (red(s.at.x - r, s.at.y) && red(s.at.x + r, s.at.y)).then_some((if hole { Point { x: s.at.x + r / 2, y: s.at.y } } else { s.at }, hole))
    }).collect();
    seen.iter().find(|s| s.1).or(seen.first()).copied()
}

impl Test<'_> {
    pub(super) fn packets(&mut self, place: Place) -> Is<Value> {
        self.watching(|t| t.packets_now(place))
    }
    fn packets_now(&mut self, place: Place) -> Is<Value> {
        let (at, ..) = self.game("packet", place)?;
        let (now, interrupt) = (self.now, self.interrupt);
        let mut last: Option<(bool, u64)> = None;
        loop {
            let mut found = None;
            let until = now() + 500;
            self.desktop.capture_until(at, 1, &mut |picture| {
                // The one that was just clicked may still be in this picture.
                found = find(picture).filter(|(_, coin)| last.is_none_or(|(was, t)| was != *coin || now() > t + 60));
                found.is_some() || now() >= until || interrupt.get() != Stop::None
            }).map_err(End::Broken)?;
            if interrupt.get() != Stop::None {
                return Err(End::Stopped);
            }
            let Some((p, coin)) = found else {
                if self.game_over()? { break } else { continue }
            };
            self.does(&[click(Point { x: at.x + p.x, y: at.y + p.y }, json!({}))], Pace::default())?;
            last = Some((coin, now()));
        }
        self.fresh()?;
        let r = self.target.game(self.desktop, None).map_err(End::Broken)?;
        let packets: Vec<[Option<u64>; 4]> = r["packets"].as_array().into_iter().flatten().map(|p| [0, 1, 2, 3].map(|i| p[i].as_u64())).collect();
        let opened = packets.iter().filter(|p| p[3].is_some()).count();
        // Only what it took PKM: the time until the coin came is the program's.
        let took = |from: usize| median(packets.iter().filter_map(|p| Some(p[from + 1]?.saturating_sub(p[from]?))).collect());
        Ok(json!({ "ok": opened == packets.len() && r["wrong"] == 0, "opened": opened, "of": packets.len(), "messages": r["messages"], "wrong": r["wrong"], "click": took(0), "open": took(2) }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn picture(pieces: &[Piece], (w, h): (i32, i32)) -> Bgra {
        let mut b = Bgra { width: w as usize, height: h as usize, data: vec![255; (w * h * 4) as usize] };
        for p in pieces {
            let (xs, ys) = (p.edge.iter().map(|q| q.x), p.edge.iter().map(|q| q.y));
            for (x, y) in (ys.clone().min().unwrap().max(0)..=ys.max().unwrap().min(h - 1)).flat_map(|y| (xs.clone().min().unwrap().max(0)..=xs.clone().max().unwrap().min(w - 1)).map(move |x| (x, y))).filter(|(x, y)| inside(&p.edge, Point { x: *x, y: *y })) {
                let i = ((y * w + x) * 4) as usize;
                b.data[i..i + 3].copy_from_slice(&[p.colour[2], p.colour[1], p.colour[0]]);
            }
        }
        b
    }

    #[test]
    fn only_a_packet_that_can_be_opened_is_found_and_then_its_coin() {
        for (seed, k) in [(1, 1.0), (2, 1.5), (3, 1.0), (4, 2.0)] {
            let size = ((900.0 * k) as i32, (520.0 * k) as i32);
            let mut c = Chat::new(seed, size, k, 0);
            assert!(c.over(6_800));
            let kinds: std::collections::HashSet<_> = c.messages.iter().map(|m| format!("{:?}", m.kind)).collect();
            assert!(kinds.len() >= 3, "{kinds:?}");
            let mut t = 0;
            while !c.over(t) {
                let scene = c.scene(t);
                c.drawn(t);
                let there = c.packets().any(|m| m.shown.is_some_and(|s| t <= s + LASTS) && m.clicked.is_none());
                let coin = c.on.iter().any(|o| o.1);
                let found = find(&picture(&scene, size));
                assert_eq!(found.map(|f| f.1), if coin { Some(true) } else { there.then_some(false) }, "seed {seed} at {t}");
                if let Some((p, _)) = found { c.down(p, t + 1) }
                t += 40;
            }
            assert_eq!((c.count(), c.wrong), ((3, 3), 0), "seed {seed}");
        }
    }

    #[test]
    fn a_click_on_anything_else_is_wrong_and_a_packet_does_not_wait_for_ever() {
        let mut c = Chat::new(1, (900, 520), 1.0, 0);
        c.scene(300);
        c.drawn(300);
        c.down(Point { x: 5, y: 5 }, 301);
        let at = c.packets().next().unwrap().from;
        c.scene(at);
        c.drawn(at);
        let edge = c.on.iter().find(|o| c.messages[o.0].kind == Kind::Packet).unwrap().2.clone();
        c.down(Point { x: edge[0].x + 5, y: edge[0].y + 5 }, at + LASTS + 1);
        assert_eq!((c.wrong, c.count().0), (2, 0));
    }
}
