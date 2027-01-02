//! Draws a picture into any window: a place on the screen, the tools that are there and where to click for each, and nothing else. It asks the window
//! nothing: what arrived, what is missing and how like the picture it became is only looked at on the screen (art.rs says which strokes). The Showroom, a
//! task and the Actions all use this one.

use super::{regions, styles};
use super::art::{self, Pic, Plan, Stroke};
use super::easel::{Ink, Rgb};
use super::engine::Pace;
use super::frame::Bgra;
use super::hands::{Dice, End, Is};
use super::turns::{Lane, Tool, Turn, PIECE};
use super::{now_ms, Desktop, Point, Rect};
use serde_json::{json, Value};

/// So far around the pointer a program may draw the brush it holds: what is there says nothing of the ink.
const POINTER: i32 = 12;
fn beside(p: (i32, i32), pointer: Option<(i32, i32)>) -> bool { pointer.is_none_or(|q| (p.0 - q.0).abs().max((p.1 - q.1).abs()) >= POINTER) }
/// From the end of one stroke to a place farther than this the hand takes at least so long (µs). KolourPaint took 28 of 4500 strokes and the next one for one
/// with half a millisecond between them, 2 with one, 14 with one and a half and none with two: a line right across the picture that nobody drew. Between
/// neighbours nobody sees it.
const JUMP: i32 = 12;
const APART_US: u64 = 2000;
/// What is seen later than this after the last of it was sent waited in the program.
const BEHIND_MS: u64 = 80;
/// A click on the way to a tool, and how long it takes until the next one makes sense: a menu that opens.
#[derive(Debug, Clone, PartialEq)]
pub struct Click {
    pub at: Point,
    pub wait: u64,
}
/// What a program has to draw with. The numbers in strokes are places in these lists.
#[derive(Debug, Clone, Default)]
pub struct Tools {
    pub colours: Vec<(Rgb, Vec<Click>)>,
    /// How wide each draws, round and with its middle on the pointer.
    pub pens: Vec<(i32, Vec<Click>)>,
    /// Pours a colour into what is of one colour.
    pub fill: Option<Vec<Click>>,
    pub ink: Ink,
}
fn spot(c: &[Click]) -> [i32; 2] { c.last().map_or([i32::MIN; 2], |c| [c.at.x, c.at.y]) }
impl Tools {
    /// The same tools of a window that stands elsewhere.
    pub fn goes(&mut self, dx: i32, dy: i32) {
        for c in self.colours.iter_mut().flat_map(|c| &mut c.1).chain(self.pens.iter_mut().flat_map(|p| &mut p.1)).chain(self.fill.iter_mut().flatten()) { (c.at.x, c.at.y) = (c.at.x + dx, c.at.y + dy); }
    }
    fn tool(&self, s: &Stroke) -> Tool { (spot(&self.colours[s.colour].1), s.pen.map_or([i32::MIN; 2], |p| spot(&self.pens[p].1))) }
    /// How long a turn is: many times as long as it takes to choose the tool anew (ms).
    fn piece(&self, s: &Stroke) -> u64 {
        let wait = |c: &[Click]| c.iter().map(|c| c.wait + 5).sum::<u64>();
        ((wait(&self.colours[s.colour].1) + s.pen.map_or(0, |p| wait(&self.pens[p].1))) * 6).clamp(PIECE.0, PIECE.1)
    }
    /// The pen and all it paints stay between the borders; its soft edge, one pixel, may reach over, so that no seam is left.
    fn keeps_inside(&self, s: &mut Stroke, w: i32, h: i32) {
        let r = s.pen.map_or(0, |p| (self.pens[p].0 - 1).max(0) / 2);
        let to = |v: i32, most: i32| if r * 2 >= most { most / 2 } else { v.clamp(r, most - 1 - r) };
        for p in &mut s.points { *p = (to(p.0, w), to(p.1, h)); }
    }
}
/// A turn in a window of its own is at least so long (ms): coming to the front costs time each time.
const WINDOW: u64 = 350;
/// How a program takes strokes: the pause (µs) after a dot, after a line, and after each point of a longer one, so that all of it is drawn.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Takes {
    /// None: a press without a movement draws nothing here; a dot is a line of one pixel then.
    pub dot: Option<u64>,
    pub line: u64,
    /// None: points of a longer line get lost at any pace worth it, so it is drawn piece by piece.
    pub path: Option<u64>,
}
impl Takes {
    /// Where nobody knows it yet.
    const CAREFUL: Takes = Takes { dot: Some(2000), line: 2000, path: None };
    fn gaps(&self) -> [u64; 3] {
        [self.dot.unwrap_or(self.line), self.line, self.path.unwrap_or(self.line)]
    }
    fn slower(&mut self, gaps: [u64; 3]) {
        *self = Takes { dot: self.dot.map(|_| gaps[0]), line: gaps[1], path: self.path.map(|_| gaps[2]) };
    }
    /// As it is drawn here.
    fn fits(&self, s: &[Stroke]) -> Vec<Stroke> {
        let mut out = Vec::with_capacity(s.len());
        for s in s {
            match s.points.len() {
                1 if self.dot.is_none() && s.pen.is_some() => { let (x, y) = s.points[0]; out.push(Stroke { points: vec![(x, y), (if x > 0 { x - 1 } else { x + 1 }, y)], ..s.clone() }) }
                3.. if self.path.is_none() => out.extend(s.points.windows(2).map(|p| Stroke { points: p.to_vec(), ..s.clone() })),
                _ => out.push(s.clone()),
            }
        }
        out
    }
}
/// Where the tools are.
pub trait Studio {
    /// `None`: it makes any palette and any pens. Else all it has, whatever is wished.
    fn has(&self) -> Option<Tools>;
    /// How broad its pens are was measured now.
    fn knows(&mut self, _: &Tools) {}
    /// How it takes strokes, if that is known.
    fn takes(&self) -> Option<Takes> {
        None
    }
    /// Colours that are mixed later, in another round: what is to have them is left to that one.
    fn later(&self) -> Vec<Rgb> {
        Vec::new()
    }
    /// The picture goes to the edges of the paper, where a program may have handles that change its size.
    fn rims(&self) -> bool {
        false
    }
    /// How it takes them was tried now.
    fn took(&mut self, _: Takes) {}
    /// The tools for this palette and these pens.
    fn tools(&mut self, desktop: &mut dyn Desktop, palette: &[Rgb], pens: &[i32], ink: Ink) -> Result<Tools, String>;
}

/// The one computer for several threads: whoever comes through has it alone.
pub trait Door: Sync { fn with(&self, act: &mut dyn FnMut(&mut dyn Desktop)); }
impl Door for std::sync::Mutex<&mut dyn Desktop> {
    fn with(&self, act: &mut dyn FnMut(&mut dyn Desktop)) { act(&mut **self.lock().unwrap_or_else(|e| e.into_inner())) }
}
/// The screen and the mouse: its own, or shared with other drawings (turns.rs).
pub enum Lent<'a> {
    Own(&'a mut dyn Desktop),
    Shared(&'a dyn Door, &'a Lane<'a>),
}
impl Lent<'_> {
    pub fn with<R>(&mut self, act: impl FnOnce(&mut dyn Desktop) -> R) -> R {
        match self {
            Lent::Own(d) => act(*d),
            Lent::Shared(door, lane) => {
                let (from, mut act, mut out) = (now_ms(), Some(act), None);
                door.with(&mut |d| {
                    lane.lost(now_ms().saturating_sub(from));
                    out = act.take().map(|a| a(d));
                });
                out.expect("the door lets everybody through once")
            }
        }
    }
}

/// The hand that draws, and what it knows of this window: which tool it holds, and how fast it goes here.
pub struct Painting<'a> {
    pub desktop: Lent<'a>,
    /// Sends input; it ends early when the user takes the mouse.
    pub act: &'a dyn Fn(&mut dyn Desktop, &[Value], Pace) -> Is<()>,
    pub sleep: &'a dyn Fn(u64),
    pub now: &'a dyn Fn() -> u64,
    pub seed: u64,
    /// The paper on the screen.
    pub at: Rect,
    /// What was on it at the last look: by that it is found again when the window rearranged itself.
    pub last: Option<Pic>,
    /// It is a part of a paper: what is beside it belongs to others.
    pub inside: bool,
    /// Drawing goes on in these windows at the same time; this one first, with its place when the drawing began. None: only here.
    pub among: Vec<(isize, Rect)>,
}
struct Held {
    tools: Tools,
    colour: usize,
    pen: Option<usize>,
    /// How many movements go through in a second, as it was lately.
    rate: f64,
    takes: Takes,
    /// How it takes strokes when nothing is in the way: slower for a while, never for good.
    known: Takes,
    /// The last clicks on tools: the same one twice in a moment would be a double click, which often means something else.
    clicked: Vec<(Point, u64)>,
    /// What should be on the paper by all that was sent, where that is followed.
    on: Option<Pic>,
    /// How long it draws before it looks (s): less when the program is behind.
    turn: f64,
    /// Before each far jump the last stroke has to be seen: a program that is behind draws a line to wherever the pointer is by then, whatever the pause.
    calm: bool,
    /// What each look costs beside the strokes, however few they are (ms); and how soon a stroke is seen when nothing is in the way. Taken for slow drawing it made every
    /// turn shorter, until in real Paint five strokes a second were left.
    fix: f64,
    quick: u64,
    /// What it did, in order: how many strokes and changes, and how long.
    log: Vec<Value>,
    /// How long it takes until the first stroke with another colour or pen is there (ms), as it was lately.
    swap: f64,
    /// So many points take as long as letting go and pressing again; and how long it draws at most before it looks (s).
    lift: f64,
    longest: f64,
    /// At the edges of this paper are handles (`inwards`).
    rims: bool,
}
fn another(b: &Held, s: &Stroke) -> bool { s.colour != b.colour || s.pen != b.pen }
/// Whether this stroke may touch that place.
fn near(s: &Stroke, x: i32, y: i32, wide: i32) -> bool {
    if wide == i32::MAX {
        return true;
    }
    let (r, mut of) = (wide as f32 / 2.0 + 2.0, s.points.windows(2).map(|p| (p[0], p[1])).chain([(s.points[0], s.points[0])]));
    of.any(|((ax, ay), (bx, by))| {
        let (dx, dy, px, py) = ((bx - ax) as f32, (by - ay) as f32, (x - ax) as f32, (y - ay) as f32);
        let k = ((px * dx + py * dy) / (dx * dx + dy * dy).max(1.0)).clamp(0.0, 1.0);
        (px - k * dx).hypot(py - k * dy) <= r
    })
}
/// Real Paint takes a press on the outermost pixels of its paper, and on some more at the lower right corner, for one on the handles there: the paper became two pixels
/// wide, and the drawing was gone. So a stroke begins inside: from its other end, or on its own way, back to where it began and on from there. `None`: a speck in the
/// corner, not worth it. `wide`: its pen; `path`: this program takes more than two points in one go.
fn inwards(s: &Stroke, wide: i32, path: bool, w: i32, h: i32) -> Option<Stroke> {
    const EDGE: i32 = 3;
    const CORNER: i32 = 12;
    let inside = |p: (i32, i32)| (p.0.clamp(EDGE, w - 1 - EDGE), p.1.clamp(EDGE, h - 1 - EDGE));
    let free = |p: (i32, i32)| p == inside(p) && (p.0 < w - CORNER || p.1 < h - CORNER);
    if s.pen.is_none() || free(s.points[0]) || w < CORNER * 3 || h < CORNER * 3 { return Some(s.clone()); }
    // A broad one reaches the edge from there as well.
    let mut s = s.clone();
    if wide > EDGE * 2 { for p in &mut s.points { *p = inside(*p); } }
    if !free(s.points[0]) { s.points.reverse(); }
    if free(s.points[0]) { return Some(s); }
    s.points.reverse();
    if !path && s.points.len() > 1 { return Some(s); }
    for (i, q) in s.points.windows(2).enumerate() {
        let n = (q[1].0 - q[0].0).abs().max((q[1].1 - q[0].1).abs()).max(1);
        let Some(p) = (0..=n).map(|k| (q[0].0 + (q[1].0 - q[0].0) * k / n, q[0].1 + (q[1].1 - q[0].1) * k / n)).find(|p| free(*p)) else { continue };
        return Some(Stroke { points: [p].into_iter().chain(s.points[..=i].iter().rev().copied()).chain(s.points[1..].iter().copied()).collect(), ..s });
    }
    let p = inside(s.points[0]);
    free(p).then(|| Stroke { points: [p].into_iter().chain(s.points.iter().copied()).collect(), ..s })
}
/// Whether the hand goes farther than to a neighbour from the one to the other.
fn far(a: &Stroke, b: &Stroke) -> bool {
    a.points.last().zip(b.points.first()).is_some_and(|(a, b)| (a.0 - b.0).abs().max((a.1 - b.1).abs()) > JUMP)
}
pub fn of_screen(b: &Bgra) -> Pic {
    Pic::new(b.width, b.height, b.data.chunks(4).map(|c| [c[2], c[1], c[0]]).collect())
}

impl<'a> Painting<'a> {
    /// What is on the paper now, as the screen shows it.
    pub fn paper(&mut self) -> Is<Pic> {
        // A window needs a moment to show what came.
        (self.sleep)(60);
        let seen = self.look(self.at)?;
        self.last = Some(seen.clone());
        Ok(seen)
    }
    fn look(&mut self, at: Rect) -> Is<Pic> {
        self.desktop.with(|d| d.capture(at)).map(|b| of_screen(&b)).map_err(End::Broken)
    }
    fn acts(&mut self, a: &[Value], pace: Pace) -> Is<()> {
        let act = self.act;
        self.desktop.with(|d| act(d, a, pace))
    }
    /// With other drawings beside it, the mouse is asked for first.
    fn turn(&self, wants: Option<Tool>) -> Option<Turn<'a>> { match &self.desktop { Lent::Shared(_, l) => Some(l.turn(wants)), _ => None } }
    fn send(&mut self, lines: Vec<Vec<[i32; 2]>>, gap: [u64; 3]) -> Is<()> {
        if lines.is_empty() {
            return Ok(());
        }
        // A click beside the paper is one on a tool. Before it the hand rests, too, and before it goes to another drawing: a program that asks where the pointer is when
        // it hears that the button went up would draw a line to wherever it has got by then.
        let on = |p: [i32; 2]| self.at.contains(Point { x: p[0], y: p[1] });
        let tool = |i: usize| lines[i].len() == 1 && !on(lines[i][0]);
        let shared = matches!(self.desktop, Lent::Shared(..));
        let rests: Vec<Value> = (0..lines.len()).filter_map(|i| {
            let last = *lines[i].last()?;
            if tool(i) || if i + 1 < lines.len() { tool(i + 1) } else { shared } { return Some(json!(i)); }
            lines.get(i + 1).map(|l| l[0]).filter(|n| on(*n) && on(last) && (n[0] - last[0]).abs().max((n[1] - last[1]).abs()) > JUMP).map(|_| json!([i, APART_US]))
        }).collect();
        self.acts(&[json!({ "type": "strokes", "space": "screen", "strokes": lines, "gapUs": gap, "rests": rests })], Pace { point: 0, ..Pace::default() })
    }
    /// What is not as it was sent (`Held::on`), as a line that nobody drew where two strokes ran together, is drawn over as it should be there: slowly, so that
    /// this is right. How much of it stays, in pixels, and how long the longest piece of it is.
    fn mends(&mut self, b: &mut Held, most_ms: u64) -> Is<(usize, usize)> {
        let (palette, pens): (Vec<Rgb>, Vec<i32>) = (b.tools.colours.iter().map(|c| c.0).collect(), b.tools.pens.iter().map(|p| p.0).collect());
        let (until, mut before) = ((self.now)() + most_ms, usize::MAX);
        loop {
            let Some(mut on) = b.on.clone() else { return Ok((0, 0)) };
            self.aside()?;
            let seen = self.paper()?;
            // Where the pointer waits there may be a brush.
            for y in seen.h.saturating_sub(24)..seen.h { for x in seen.w.saturating_sub(24)..seen.w { on.px[y * seen.w + x] = seen.px[y * seen.w + x]; } }
            let (all, size, long) = styles::wrong(&on, &seen, &palette, &pens);
            // Once more only as long as that helps.
            if all.is_empty() || size * 10 > before.saturating_mul(8) || (self.now)() >= until { return Ok((size, long)); }
            before = size;
            let slow = |g: u64| (g * 2).clamp(3000, 8000);
            let (was, on) = ((b.takes, b.known, b.rate), b.on.clone());
            b.takes = Takes { dot: b.takes.dot.map(slow), line: slow(b.takes.line), path: b.takes.path.map(slow) };
            b.known = b.takes;
            b.calm = true;
            let done = self.strokes(b, &all, until);
            b.calm = false;
            done?;
            (b.takes, b.known, b.rate) = was;
            // It was meant to be so before, too.
            b.on = on;
        }
    }
    /// To the edge of the paper, and as long as a tip needs to go.
    fn aside(&mut self) -> Is<()> {
        let (x, y) = (self.at.x + self.at.width - 3, self.at.y + self.at.height - 3);
        { let _turn = self.turn(None); self.acts(&[json!({ "type": "path", "space": "screen", "path": [[x - 1, y], [x, y]], "button": "none", "gapUs": 0 })], Pace { point: 0, ..Pace::default() })?; }
        (self.sleep)(350);
        Ok(())
    }
    /// How many movements this computer takes in a second: measured above the paper with nothing pressed, so that nothing is drawn.
    fn pace(&mut self) -> Is<f64> {
        const N: usize = 240;
        let _turn = self.turn(None);
        let (c, from) = (self.at.center(), (self.now)());
        let path: Vec<Value> = (0..N).map(|i| json!([c.x + (i % 7) as i32 * 3, c.y + (i % 5) as i32 * 3])).collect();
        self.acts(&[json!({ "type": "path", "space": "screen", "path": path, "button": "none", "gapUs": 0 })], Pace { point: 0, ..Pace::default() })?;
        Ok((N as f64 * 1000.0 / ((self.now)() - from).max(1) as f64).clamp(100.0, 20_000.0))
    }
    fn hold(&self, tools: Tools, rate: f64, takes: Takes) -> Held {
        let waits = |all: &mut dyn Iterator<Item = &Vec<Click>>| all.map(|c| c.iter().map(|c| c.wait + 20).sum::<u64>()).max().unwrap_or(0) as f64;
        // On PKM's own board they are beside each other and nothing opens.
        let swap = waits(&mut tools.pens.iter().map(|p| &p.1)) + waits(&mut tools.colours.iter().map(|c| &c.1));
        Held { swap, log: Vec::new(), fix: 30.0, quick: u64::MAX, tools, colour: usize::MAX, pen: Some(usize::MAX), rate, takes, known: takes, clicked: Vec::new(), on: None, turn: 0.5, calm: false, lift: 2.0, longest: 0.5, rims: false }
    }
    /// Which clicks take this colour and this pen.
    fn choose(&self, b: &mut Held, s: &Stroke) -> Vec<Click> {
        let mut out: Vec<Click> = Vec::new();
        if s.colour != b.colour {
            out.extend(b.tools.colours[s.colour].1.iter().cloned());
            b.colour = s.colour;
        }
        if s.pen != b.pen {
            let all = match s.pen { Some(p) => b.tools.pens[p].1.clone(), None => b.tools.fill.clone().unwrap_or_default() };
            // The same pen with another breadth: it is in the hand already, and only its breadth is set.
            let held = b.pen.and_then(|p| b.tools.pens.get(p)).is_some_and(|q| all.len() > 1 && q.1.len() > 1 && q.1[0] == all[0]);
            out.extend(all.into_iter().skip(held as usize));
            b.pen = s.pen;
        }
        out
    }
    /// With other windows beside it: before each turn its own window has to be free where it draws, and is followed when it was moved. True: it is.
    fn free(&mut self, b: &mut Held, s: &Stroke) -> bool {
        let Some((home, was)) = self.among.first().copied() else { return true };
        let Some(is) = self.desktop.with(|d| d.placed(home)).filter(|p| !p.minimized) else { return false };
        let (dx, dy) = (is.rect.x - was.x, is.rect.y - was.y);
        if (is.rect.width, is.rect.height) != (was.width, was.height) { return false; }
        if (dx, dy) != (0, 0) {
            (self.at.x, self.at.y) = (self.at.x + dx, self.at.y + dy);
            b.tools.goes(dx, dy);
            b.clicked.clear();
            self.among[0].1 = is.rect;
        }
        let on = |p: &(i32, i32)| Point { x: self.at.x + p.0, y: self.at.y + p.1 };
        let mut places = vec![on(&s.points[0]), on(s.points.last().expect("it has points"))];
        places.extend(b.tools.colours[s.colour].1.iter().chain(s.pen.iter().flat_map(|p| &b.tools.pens[*p].1)).map(|c| c.at));
        self.desktop.with(|d| places.iter().all(|p| d.root_at(*p) == home))
    }
    /// The first press in a window that is not in front may do no more than bring it there, and what follows is torn: a line from where the pen was last. So the tool
    /// it holds is clicked once more, which changes nothing, and the drawing begins when the window has come.
    fn comes(&mut self, b: &mut Held, home: isize) -> Is<()> {
        if self.desktop.with(|d| d.front()).is_some_and(|f| f.id == home) { return Ok(()); }
        let n = b.pen.filter(|n| *n < b.tools.pens.len()).unwrap_or(0);
        for c in b.tools.pens[n].1.clone() {
            self.send(vec![vec![[c.at.x, c.at.y]]], [0; 3])?;
            (self.sleep)(c.wait);
        }
        b.pen = if b.tools.pens[n].1.is_empty() { b.pen } else { Some(n) };
        for _ in 0..40 {
            if self.desktop.with(|d| d.front()).is_none_or(|f| f.id == home) { break; }
            (self.sleep)(5);
        }
        (self.sleep)(15);
        Ok(())
    }
    /// What lies over it may be a question or a list of its own program: that one goes away by Esc, once it is in front.
    fn own_dialog(&mut self, b: &Held, s: &Stroke) -> Is<()> {
        let Some((home, _)) = self.among.first().copied() else { return Ok(()) };
        let mut places: Vec<Point> = s.points.iter().map(|p| Point { x: self.at.x + p.0, y: self.at.y + p.1 }).collect();
        places.extend(b.tools.colours[s.colour].1.iter().chain(s.pen.iter().flat_map(|p| &b.tools.pens[*p].1)).map(|c| c.at));
        let among: Vec<isize> = self.among.iter().map(|w| w.0).collect();
        let over = self.desktop.with(|d| {
            let all = d.windows();
            let pid = all.iter().find(|w| w.0 == home)?.1.pid;
            let id = places.iter().map(|p| d.root_at(*p)).find(|id| !among.contains(id))?;
            all.into_iter().find(|w| w.0 == id && w.1.pid == pid).map(|w| w.2)
        });
        let Some(r) = over else { return Ok(()) };
        // On its title, where a click does nothing but bring it to the front.
        self.send(vec![vec![[r.x + r.width / 3, r.y + 8]]], [0; 3])?;
        (self.sleep)(120);
        self.acts(&[json!({ "type": "keypress", "keys": ["ESC"] })], Pace::default())?;
        (self.sleep)(200);
        Ok(())
    }
    /// Its window is covered or away: only this drawing rests, the others go on. It waits for a minute.
    fn waits(&mut self, b: &mut Held, s: &Stroke) -> Is<Option<Turn<'a>>> {
        const AWAY: u64 = 60_000;
        for n in 0..AWAY / 200 {
            let turn = self.turn(Some(b.tools.tool(s)));
            if self.free(b, s) { return Ok(turn); }
            if n < 3 { self.own_dialog(b, s)?; }
            drop(turn);
            // The others may be done, and his Stop is heard only by whoever moves the mouse.
            self.acts(&[json!({ "type": "wait", "ms": 1 })], Pace::default())?;
            (self.sleep)(200);
            if let Lent::Shared(_, l) = &self.desktop { l.lost(200) }
        }
        Err(End::Broken("covered: its window was covered or closed, and did not come back".into()))
    }
    /// Something of the program came before its window, such as a question or a list of colours: away with it, or it swallows everything that follows.
    fn alone(&mut self, home: isize) -> Is<()> {
        for _ in 0..3 {
            if self.desktop.with(|d| d.front()).is_none_or(|f| f.id == home || self.among.iter().any(|w| w.0 == f.id)) {
                return Ok(());
            }
            let _turn = self.turn(None);
            self.acts(&[json!({ "type": "keypress", "keys": ["ESC"] })], Pace::default())?;
            (self.sleep)(250);
        }
        if self.desktop.with(|d| d.front()).is_none_or(|f| f.id == home || self.among.iter().any(|w| w.0 == f.id)) { Ok(()) } else { Err(End::Broken("another window came before the drawing and does not go away".into())) }
    }
    /// How this program takes strokes: some of each kind at one pace after the other, on the paper that is covered afterwards, until all of it is seen there.
    fn learns(&mut self, b: &mut Held, p: &art::Painter, pic: &Pic) -> Is<Takes> {
        // A colour that is seen on what is there now, and a pen in the middle: thin ones show too little, broad ones too much.
        let paper = self.paper()?;
        let mean = paper.scaled(1, 1).px[0];
        // Never in white: stopped here, that would look like paper he was promised not to see.
        let far = |of: Rgb| (0..p.palette.len()).filter(|i| p.palette[*i].iter().any(|v| *v < 230)).max_by_key(|i| p.palette[*i].iter().zip(of).map(|(a, b)| a.abs_diff(b) as u32).sum::<u32>()).unwrap_or(0);
        let colour = far(mean);
        let other = far(p.palette[colour]);
        let pen = (0..p.pens.len()).min_by_key(|i| (p.pens[*i] - 5).abs()).unwrap_or(0);
        let wide = p.pens[pen];
        let (w, h, step) = (pic.w as i32, pic.h as i32, wide + 5);
        let (long, rows) = ((w - 20).clamp(20, 260), ((h - 20) / step).clamp(3, 14));
        let mut turn = 0usize;
        let mut tried = |t: &mut Self, b: &mut Held, points: Vec<Vec<(i32, i32)>>, gap: u64| -> Is<f64> {
            turn += 1;
            let colour = if turn % 2 == 0 { other } else { colour };
            let all: Vec<Stroke> = points.into_iter().map(|points| Stroke { colour, pen: Some(pen), points }).collect();
            let mut lines = Vec::new();
            for c in t.choose(b, &all[0]) {
                t.send(vec![vec![[c.at.x, c.at.y]]], [0; 3])?;
                (t.sleep)(c.wait.max(120));
            }
            lines.extend(all.iter().map(|s| s.points.iter().map(|p| [t.at.x + p.0, t.at.y + p.1]).collect::<Vec<_>>()));
            let before = t.paper()?;
            t.send(lines, [gap; 3])?;
            let mut was = t.paper()?;
            for _ in 0..40 {
                let is = t.paper()?;
                if is.px == was.px { break }
                was = is;
            }
            // Of the middle of each stroke: what is on it has this colour now.
            let on = |x: i32, y: i32| was.px.get(y as usize * was.w + x as usize).is_some_and(|c| c.iter().zip(p.palette[colour]).all(|(a, b)| a.abs_diff(b) < 40));
            let (mut of, mut there) = (0u32, 0u32);
            let rests = all.last().and_then(|s| s.points.last().copied());
            for s in &all {
                for q in s.points.windows(2).map(|q| (q[0], q[1])).chain((s.points.len() == 1).then(|| (s.points[0], s.points[0]))) {
                    let n = ((q.1.0 - q.0.0).abs().max((q.1.1 - q.0.1).abs()) / 4).max(1);
                    for i in 0..=n {
                        let p = (q.0.0 + (q.1.0 - q.0.0) * i / n, q.0.1 + (q.1.1 - q.0.1) * i / n);
                        if beside(p, rests) { (of, there) = (of + 1, there + on(p.0, p.1) as u32) }
                    }
                }
            }
            // And nothing between two of them, where it has another colour before: some programs take two strokes that come fast for one.
            for s in all.windows(2).filter(|s| s[0].points.len() > 1) {
                let (a, b) = (s[0].points[s[0].points.len() - 1], s[1].points[0]);
                let new: Vec<bool> = [3, 4, 5].iter().map(|i| (a.0 + (b.0 - a.0) * i / 8, a.1 + (b.1 - a.1) * i / 8)).map(|(x, y)| on(x, y) && before.px.get(y as usize * before.w + x as usize) != was.px.get(y as usize * was.w + x as usize)).collect();
                if new.iter().all(|n| *n) { return Ok(0.0); }
            }
            Ok(there as f64 / of.max(1) as f64)
        };
        let at = |i: i32| 10 + step / 2 + i * step;
        let dots = || (0..rows).flat_map(|y| (0..long / (step * 2)).map(move |x| vec![(10 + x * step * 2, at(y))])).collect::<Vec<_>>();
        let lines = || (0..rows).map(|y| vec![(10, at(y)), (10 + long, at(y))]).collect::<Vec<_>>();
        let zigzag = || vec![(0..rows * 2).map(|i| (10 + if (i + 1) / 2 % 2 == 1 { long } else { 0 }, at(i / 2))).collect::<Vec<_>>()];
        let mut first = |t: &mut Self, b: &mut Held, what: &dyn Fn() -> Vec<Vec<(i32, i32)>>, paces: &[u64]| -> Is<Option<u64>> {
            for gap in paces {
                if tried(t, b, what(), *gap)? > 0.97 {
                    return Ok(Some(*gap));
                }
            }
            Ok(None)
        };
        let line = first(self, b, &lines, &[0, 500, 1500, 4000, 10_000, 20_000])?.ok_or(End::Broken("tools: what was drawn is not seen on the paper: the pen, the colour or the paper is not where it was said to be".into()))?;
        let dot = first(self, b, &dots, &[line, line.max(500) * 2, line.max(500) * 4])?;
        // Worth it only when a point more costs less than letting go and pressing again.
        let path = first(self, b, &zigzag, &[line, line.max(300), line.max(300) * 2])?;
        Ok(Takes { dot, line, path })
    }

    /// Sends these, colour and pen chosen by clicking them, and waits until the last one is seen. It ends at `until` (ms) however fast this computer is, as
    /// how fast it goes is measured all the time: the last ones, which are the least important, are left out then. How many were sent.
    fn strokes(&mut self, b: &mut Held, all: &[Stroke], until: u64) -> Is<usize> {
        let mut at = 0;
        let whole = b.rims.then(|| all.iter().filter_map(|s| inwards(s, s.pen.map_or(0, |p| b.tools.pens[p].0), b.takes.path.is_some(), self.at.width, self.at.height)).collect::<Vec<_>>());
        let (mut all, mut gaps) = (b.takes.fits(whole.as_deref().unwrap_or(all)), b.takes.gaps());
        // Beside other drawings on the same paper no pen reaches over its border.
        if self.inside { for s in &mut all { b.tools.keeps_inside(s, self.at.width, self.at.height) } }
        let (home, mut missed) = ({ let c = self.at.center(); self.desktop.with(|d| d.root_at(c)) }, 0u32);
        let (mut row, mut fine, known) = (0, 0, b.known.gaps());
        let (begun, mut changes, mut turns) = ((self.now)(), 0, 0);
        while at < all.len() {
            turns += 1;
            if another(b, &all[at]) { changes += 1; }
            let turn = self.waits(b, &all[at])?;
            // A window of its own keeps its tool.
            if self.among.is_empty() && turn.as_ref().is_some_and(|t| t.changed) {
                // Another one had the mouse: what is chosen there now is its tool, unless both need the same.
                let (c, p) = turn.as_ref().and_then(|t| t.held).unwrap_or(([i32::MIN; 2], [i32::MIN; 2]));
                b.colour = b.tools.colours.iter().position(|k| spot(&k.1) == c).unwrap_or(usize::MAX);
                b.pen = b.tools.pens.iter().position(|k| spot(&k.1) == p).map_or(Some(usize::MAX), Some);
                b.clicked.clear();
            }
            if !self.among.is_empty() && turn.as_ref().is_some_and(|t| t.changed) { self.comes(b, home)?; }
            // Shorter where the program is behind.
            let most = turn.as_ref().map_or(b.turn, |_| b.tools.piece(&all[at]).max(if self.among.is_empty() { 0 } else { WINDOW }) as f64 / 1000.0 * (b.turn * 2.0));
            let from = (self.now)();
            let time = until.saturating_sub(from) as f64 / 1000.0;
            if time <= 0.0 {
                break;
            }
            let (mut lines, mut sent, first): (Vec<Vec<[i32; 2]>>, f64, usize) = (Vec::new(), 0.0, at);
            let other = another(b, &all[at]);
            // Half a second, or its turn, then it looks at the time again. And never on to another tool before the last stroke is seen: some programs ask where the
            // pointer is now, not where it was when it was pressed. One that is behind draws a line to the palette then.
            while at < all.len() && at - first < 400 && sent < b.rate * time.min(most) {
                let s = &all[at];
                if at > first && (s.colour != b.colour || s.pen != b.pen || b.calm && far(&all[at - 1], s)) { break; }
                at += 1;
                sent += s.points.len() as f64 + b.lift;
                for c in self.choose(b, s) {
                    sent += 3.0;
                    let now = (self.now)();
                    b.clicked.retain(|k| now < k.1 + 700);
                    if b.clicked.last().is_some_and(|k| k.0 == c.at) {
                        self.send(std::mem::take(&mut lines), gaps)?;
                        (self.sleep)(700);
                    }
                    b.clicked.push((c.at, now));
                    lines.push(vec![[c.at.x, c.at.y]]);
                    if c.wait > 0 {
                        self.send(std::mem::take(&mut lines), gaps)?;
                        (self.sleep)(c.wait);
                    }
                }
                lines.push(s.points.iter().map(|p| [self.at.x + p.0, self.at.y + p.1]).collect());
            }
            // Everything arrives in its order, so the last one that can be seen is waited for: where its colour is not yet, and nothing after it covers it.
            let end = |s: &Stroke| *s.points.last().expect("it has points");
            let broad = |s: &Stroke| s.pen.map_or(i32::MAX, |p| b.tools.pens[p].0);
            let seen = |t: &mut Self, s: &Stroke| -> Is<bool> {
                let (x, y) = end(s);
                let is = t.look(Rect { x: t.at.x + x, y: t.at.y + y, width: 1, height: 1 })?.px[0];
                // A pencil on what is there already is darker than its own colour.
                Ok(is.iter().zip(b.tools.colours[s.colour].0).all(|(a, c)| if b.tools.ink == Ink::Pencil { *a <= c.saturating_add(12) } else { a.abs_diff(c) <= 12 }))
            };
            let mut sign = None;
            // Where the pointer rests a program may draw its brush: one that ends beside it is looked at first.
            let rests = all[first..at].last().map(|s| end(s));
            let (clear, hidden): (Vec<usize>, Vec<usize>) = (first..at).rev().take(24).partition(|n| beside(end(&all[*n]), rests));
            for n in clear.into_iter().take(12).chain(hidden) {
                let (s, (x, y)) = (&all[n], end(&all[n]));
                let later = all[n + 1..at].iter().any(|l| near(l, x, y, broad(l)));
                if !later && !seen(self, s)? {
                    sign = Some(s);
                    break;
                }
            }
            let sends = (self.now)();
            self.send(lines, gaps)?;
            let sending = ((self.now)().saturating_sub(sends) as f64).max(1.0);
            if let Some(t) = &turn { t.holds(b.tools.tool(&all[at - 1])); }
            if let Some(on) = b.on.take().filter(|_| all[first..at].iter().all(|s| s.pen.is_some())) {
                let mut on = on;
                let (palette, pens): (Vec<Rgb>, Vec<i32>) = (b.tools.colours.iter().map(|c| c.0).collect(), b.tools.pens.iter().map(|p| p.0).collect());
                styles::draws(&mut on, &palette, &pens, &all[first..at]);
                b.on = Some(on);
            }
            // The pointer rests on it, and a program may show its brush there: a little aside, on the paper, so that it is seen at once.
            if let Some((x, y)) = sign.map(|s| end(s)).filter(|p| !beside(*p, rests)) {
                let (w, h) = (self.at.width, self.at.height);
                let to = [self.at.x + if x + 60 < w { x + 50 } else { (x - 50).max(1) }, self.at.y + if y + 60 < h { y + 50 } else { (y - 50).max(1) }];
                self.acts(&[json!({ "type": "path", "space": "screen", "path": [to, to], "button": "none", "gapUs": 0 })], Pace { point: 0, ..Pace::default() })?;
            }
            let gone = (self.now)();
            // Its turn ends when the last stroke is seen: what the program has not taken yet would follow the pointer to the others.
            let latest = (self.now)() + if sign.is_some() { 600 } else { 25 };
            let mut came = sign.is_none();
            while let Some(s) = sign {
                came = seen(self, s)?;
                if came || (self.now)() >= latest {
                    break;
                }
                (self.sleep)(5);
            }
            drop(turn);
            // Only the sending itself is drawing; the rest was choosing a tool, looking and waiting.
            let rest = (self.now)().saturating_sub(from) as f64 - sending;
            if other { b.swap = b.swap * 0.7 + 0.3 * (rest - b.fix).clamp(0.0, 3000.0); } else { b.fix = b.fix * 0.7 + 0.3 * rest.clamp(0.0, 1000.0); }
            // How far it is behind with what it was sent: then strokes are lost or run together. Slower at once, before that shows.
            let lag = (self.now)() - gone;
            if sign.is_some() && came { b.quick = b.quick.min(lag); }
            let behind = sign.is_some() && came && lag > BEHIND_MS + b.quick;
            if behind {
                gaps = gaps.map(|g| (g * 3 / 2).clamp(500, 4000));
                b.takes.slower(gaps);
                b.turn = (b.turn / 2.0).max((b.fix / 1000.0).clamp(0.1, 0.5));
            } else if came {
                b.turn = (b.turn * 1.2).min(b.longest);
            }
            // Nothing of it can be seen for sure: a moment, as if it were behind a little.
            if sign.is_none() && at < all.len() { (self.sleep)(10); }
            missed = if came { missed.saturating_sub(1) } else { missed + 2 };
            fine = if came && !behind { fine + 1 } else { 0 };
            if fine >= 8 {
                // It was only a moment: back towards the pace that was measured.
                fine = 0;
                gaps = [0, 1, 2].map(|i| (gaps[i] * 2 / 3).max(known[i]));
                b.takes.slower(gaps);
            }
            row = if came { 0 } else { row + 1 };
            if row > 5 {
                return Err(End::Broken("tools: what is drawn is no longer seen on the paper: it moved, or a tool is not where it was".into()));
            }
            if missed > 2 {
                // Not only once: it gets lost, or this window is behind. Slower from here on, before more gets lost.
                missed = 0;
                gaps = gaps.map(|g| (g * 3 / 2).clamp(200, 4000));
                b.takes.slower(gaps);
            }
            self.alone(home)?;
            // How long a menu takes to open says nothing of how fast it draws: counted in, less and less would be planned.
            b.rate = (b.rate * 0.5 + sent / (sending / 1000.0) * 0.5).max(50.0);
        }
        b.log.push(json!([at, all.len(), changes, turns, (self.now)() - begun, b.rate as u64, b.swap as u64, b.fix as u64, b.quick.min(9999), (b.turn * 1000.0) as u64, gaps]));
        Ok(at)
    }

    /// The whole paper in one colour: whatever happens then, none of it is left white.
    fn covers(&mut self, b: &mut Held, p: &art::Painter, pic: &Pic) -> Is<()> {
        self.strokes(b, &p.whole(pic, None), u64::MAX)?;
        for _ in 0..3 {
            let missing = p.whole(pic, Some(&self.paper()?));
            if missing.is_empty() || p.palette[p.ground].iter().all(|v| *v >= 246) {
                break;
            }
            self.strokes(b, &missing, u64::MAX)?;
        }
        Ok(())
    }
    /// The whole picture with a broad pen, then what is still off the most with the finest one, again and again by what is really on the paper. `colours`: those of the
    /// program first, then those that come in a later round.
    fn regions(&mut self, b: &mut Held, pic: &Pic, colours: &[Rgb], goes_on: bool, end: u64) -> Is<usize> {
        let want = regions::Want::new(pic);
        let pens: Vec<i32> = b.tools.pens.iter().map(|p| p.0).collect();
        let (thin, broad) = regions::pens(&pens, pic.w, pic.h);
        let point = 1000.0 / b.rate.max(1.0) * 1.7 + b.takes.path.unwrap_or(b.takes.line) as f64 / 1000.0;
        let (mut count, mut price, mut slow, mut thinking) = (0, regions::START, 1.0f64, 0);
        b.rate = 1000.0 / point;
        (b.lift, b.longest) = (regions::PRESS as f64 / point, 4.0);
        b.on = Some(self.paper()?);
        for n in 0..12 {
            self.aside()?;
            let from = (self.now)();
            let left = end.saturating_sub(from + thinking) as f64;
            if left < 1000.0 { break; }
            let mut seen = self.paper()?;
            // Where the pointer waits there may be a brush.
            if let Some(on) = &b.on { for y in seen.h.saturating_sub(24)..seen.h { for x in seen.w.saturating_sub(24)..seen.w { seen.px[y * seen.w + x] = on.px[y * seen.w + x]; } } }
            b.on = Some(seen.clone());
            let first = n == 0 && !goes_on && broad != thin;
            let pen = if first { broad } else { thin };
            let costs = regions::Costs { press: (regions::PRESS as f64 * slow) as f32, point: (point * slow) as f32, swap: (b.swap.min(350.0) + b.fix) as f32 };
            // First all of it with what there is: whenever it ends after that, it is a whole picture.
            let mut all = regions::pass(&want, &seen, if first { &colours[..b.tools.colours.len()] } else { colours }, b.tools.colours.len(), pen, regions::cell(pens[pen]), costs, (left * if first { 0.25 } else if colours.len() > b.tools.colours.len() { 0.88 } else { 0.8 }) as f32, &mut price);
            if pens[pen] > 1 { for s in &mut all { b.tools.keeps_inside(s, self.at.width, self.at.height); } }
            thinking = (self.now)() - from;
            if all.is_empty() { if first { continue; } break; }
            let drawn = (self.now)();
            let sent = self.strokes(b, &all, end)?;
            count += sent;
            // How long it took without the changes against what was thought: by that the next one is planned.
            let done = &all[..sent.min(all.len())];
            let changes = regions::Costs { press: 0.0, point: 0.0, swap: 1.0 }.of(done) as f64;
            let (thought, took) = (costs.of(done) as f64 - changes * costs.swap as f64, ((self.now)() - drawn) as f64 - changes * (b.swap + b.fix));
            if thought > 1500.0 { slow = (slow * took / thought).clamp(0.5, 8.0); }
            b.log.push(json!(["pass", pens[pen], all.len(), sent, thought as u64, took as u64, thinking, price]));
        }
        Ok(count)
    }
    /// Until `end` the strokes that bring it nearest to the picture, each time by what is there now; then a look whether any paper is left.
    fn paints(&mut self, b: &mut Held, p: &art::Painter, pic: &Pic, end: u64) -> Is<usize> {
        let (mut count, last) = (0, end.saturating_sub(900));
        let mut by = p.clone();
        loop {
            let left = last.saturating_sub((self.now)()) as f64 / 1000.0;
            if left < 0.15 {
                break;
            }
            let seen = self.paper()?;
            // About a third of what is left, as the next look knows more.
            by.swap = b.swap * b.rate / 1000.0;
            let next = by.next(pic, &seen, (b.rate * 500.0 / (500.0 + b.fix) * if left < 1.5 { left } else { left * 0.3 }) as usize);
            if next.is_empty() {
                break;
            }
            count += self.strokes(b, &next, last)?;
        }
        // Also the last strokes are looked at: a click on a colour that did not arrive leaves dots in the wrong one, and those are the worst there are.
        for of in [0.4, 0.15, 0.0] {
            let seen = self.paper()?;
            let rest = [p.next(pic, &seen, (b.rate * of) as usize), p.last(pic, &seen)].concat();
            count += self.strokes(b, &rest, end)?;
        }
        Ok(count)
    }

    /// How broad each pen is that nobody knows yet: a line with it, a look at the line, and it is undone, so that the paper is as it was. One that draws nothing is left out.
    /// Breadths from before are only a guess: another zoom, screen or window, or a slider that does not follow, and every dot is too large. So three of them are
    /// tried first; where one is not as broad as it is said, all are measured anew. `goes_on`: what is on the paper is kept, and may not be covered again.
    fn measures(&mut self, has: &mut Tools, goes_on: bool) -> Is<()> {
        let known = !has.pens.is_empty() && has.pens.iter().all(|p| p.0 > 0);
        if known && goes_on {
            return Ok(());
        }
        if known {
            let mut order: Vec<usize> = (0..has.pens.len()).filter(|i| has.pens[*i].0 + 8 < self.strip_high()).collect();
            order.sort_by_key(|i| has.pens[*i].0);
            let mut three = match order.len() { 0 => return Ok(()), n => vec![order[n - 1], order[0], order[n / 2]] };
            three.dedup();
            let mut some = Tools { pens: three.iter().map(|i| (0, has.pens[*i].1.clone())).collect(), ..has.clone() };
            let as_said = match self.breadths(&mut some) {
                // By its clicks: one that draws nothing, or as broad as another one, is not in the list.
                Ok(()) => three.iter().all(|i| { let (said, clicks) = &has.pens[*i]; some.pens.iter().any(|(w, c)| c == clicks && (w - said).abs() <= (said * 3 / 20).max(1)) }),
                Err(End::Broken(_)) => false,
                Err(e) => return Err(e),
            };
            if as_said { return Ok(()); }
            // What the three turned out to be is known now; of the others every second one is enough, and the time is for drawing.
            let all = std::mem::take(&mut has.pens);
            for (n, i) in order.iter().enumerate() {
                let (_, clicks) = &all[*i];
                if let Some((w, _)) = some.pens.iter().find(|p| &p.1 == clicks) { has.pens.push((*w, clicks.clone())) } else if n % 2 == 1 && !three.contains(i) { has.pens.push((0, clicks.clone())) }
            }
            if has.pens.is_empty() { has.pens = all.into_iter().map(|p| (0, p.1)).collect(); }
        }
        self.breadths(has)
    }
    /// So much room a line has that is measured.
    fn strip_high(&self) -> i32 { (self.at.height / 6).clamp(24, 120) }
    fn breadths(&mut self, has: &mut Tools) -> Is<()> {
        if has.pens.iter().all(|p| p.0 > 0) {
            return Ok(());
        }
        let (mut colour, mut row, mut lines) = (usize::MAX, 0, 0);
        // The first line is taken back at once, and nobody waits for it: while the next pens are tried it is seen whether this program can do that.
        let (mut first, mut undo): (Option<(Rect, Pic)>, bool) = (None, false);
        let pens = std::mem::take(&mut has.pens);
        let mut hand: Option<Click> = None;
        for (width, clicks) in pens {
            if width > 0 {
                has.pens.push((width, clicks));
                continue;
            }
            let held = clicks.len() > 1 && hand.as_ref() == clicks.first();
            hand = clicks.first().cloned();
            for c in clicks.iter().skip(held as usize) {
                self.send(vec![vec![[c.at.x, c.at.y]]], [0; 3])?;
                (self.sleep)(c.wait.max(150));
            }
            // Room for a broad one, each on its own strip, and what is far from the colour there.
            let high = self.strip_high();
            let strip = Rect { x: self.at.x + self.at.width / 4, y: self.at.y + (row % 5) * high + high / 4, width: (self.at.width / 3).max(20), height: high };
            row += 1;
            if let Some((at, empty)) = first.as_ref().filter(|_| !undo && row < 6) { undo = self.look(*at)?.px == empty.px; }
            let was = self.look(strip)?;
            let there = was.px[was.px.len() / 2];
            let far = (0..has.colours.len()).max_by_key(|i| has.colours[*i].0.iter().zip(there).map(|(a, b)| a.abs_diff(b) as u32).sum::<u32>()).unwrap_or(0);
            if far != colour {
                for c in has.colours[far].1.clone() {
                    self.send(vec![vec![[c.at.x, c.at.y]]], [0; 3])?;
                    (self.sleep)(c.wait.max(150));
                }
                colour = far;
            }
            let y = strip.y + high / 2;
            self.send(vec![vec![[strip.x + 4, y], [strip.x + strip.width / 2, y], [strip.x + strip.width - 4, y]]], [8000; 3])?;
            (self.sleep)(120);
            let is = self.look(strip)?;
            let mut wide: Vec<i32> = [3, 4, 5].iter().map(|k| { let x = is.w * k / 8; (0..is.h).filter(|y| is.px[y * is.w + x].iter().zip(was.px[y * is.w + x]).any(|(a, b)| a.abs_diff(b) > 60)).count() as i32 }).collect();
            wide.sort_unstable();
            // To the very edge of the strip: it goes on beyond it, so what was counted is not its width.
            let over = [3, 4, 5].iter().any(|k| [0, is.h - 1].iter().any(|y| { let i = y * is.w + is.w * k / 8; is.px[i].iter().zip(was.px[i]).any(|(a, b)| a.abs_diff(b) > 60) }));
            // As broad as the strip or more: nobody knows how broad, and too much for this paper.
            if wide[1] > 0 && (!over && wide[1] < strip.height - 2 || has.pens.is_empty()) && !has.pens.iter().any(|p| p.0 == wide[1]) {
                has.pens.push((wide[1], clicks));
            }
            if wide[1] > 0 {
                lines += 1;
                // Only on empty paper: where something was drawn before, that could go with it, and the line is covered anyway.
                if first.is_none() && lines == 1 && was.px.iter().all(|c| *c == was.px[0]) {
                    self.acts(&[json!({ "type": "keypress", "keys": ["CTRL", "Z"] })], Pace::default())?;
                    first = Some((strip, was));
                }
            }
        }
        if undo && lines > 1 {
            self.acts(&vec![json!({ "type": "keypress", "keys": ["CTRL", "Z"] }); lines - 1], Pace::default())?;
            for _ in 0..40 { (self.sleep)(50); if { let p = self.paper()?; p.px.iter().all(|c| *c == p.px[0]) } { break; } }
        }
        if has.pens.is_empty() { Err(End::Broken("tools: a line that was drawn is not seen on the paper: the tool that is chosen does not draw".into())) } else { Ok(()) }
    }

    /// Once for all parts of a paper: how broad its pens are, how it takes strokes, and white paper again after that.
    pub fn prepares(&mut self, mut has: Tools, pic: &Pic, goes_on: bool) -> Is<(Tools, Takes)> {
        self.measures(&mut has, goes_on)?;
        let rate = self.pace()?;
        let mut white = art::Painter::new(pic, has.colours.iter().map(|c| c.0).collect(), Vec::new(), Some(has.pens.iter().map(|p| p.0).collect()));
        white.ground = art::nearest(&white.palette, [255; 3]);
        let mut b = self.hold(has.clone(), rate, Takes::CAREFUL);
        if goes_on || has.ink == Ink::Pencil { return Ok((has, b.takes)); }
        b.takes = self.learns(&mut b, &white, pic)?;
        b.known = b.takes;
        for _ in 0..3 {
            self.strokes(&mut b, &white.whole(pic, None), u64::MAX)?;
            let seen = self.paper()?;
            if seen.px.iter().filter(|c| c.iter().any(|v| *v < 240)).count() * 200 <= seen.px.len() { break; }
        }
        Ok((has, b.takes))
    }

    /// `way`: dots, outlines, sketch or close (as like it as these tools can); `goes_on`: what is there stays, and only what is still off is drawn. What came of it, measured on the screen.
    pub fn draw(&mut self, studio: &mut dyn Studio, way: &str, pic: &Pic, seconds: u64, goes_on: bool) -> Is<Value> {
        let now = self.now;
        let began = now();
        let mut meant = None;
        let mut unlike = (0, 0);
        // A poster needs its time: in a few seconds the areas alone, by the nearest colours, are more of a picture.
        let short = way == "outlines" && seconds < 15;
        let mut has = studio.has();
        if let Some(h) = &mut has {
            // Of several drawings at a time all pens were tried before the first one began (`prepares`).
            let just_now = self.inside || matches!(self.desktop, Lent::Shared(..));
            self.measures(h, goes_on || just_now)?;
            studio.knows(h);
        }
        let rate = self.pace()?;
        let ready = now();
        // Until then it draws; the last of the time is for looking at it. Finding out how broad its pens are and how fast it takes strokes counts as well, but on a
        // busy computer a short time would be over before the first stroke: from where it begins to draw, more than half of it is always left.
        let end = began + seconds * 1000 - 500;
        let enough = |end: u64| end.max(now() + seconds * 600);
        let most = |rate: f64, end: u64| (rate * end.saturating_sub(now()) as f64 / 1000.0 * 0.9) as usize;
        let mut count = 0;
        let mut planned = None;
        let takes;
        let log;
        match way {
            // With the colours and pens of a program: colours mixed by dots, or a poster with a line around its forms (styles.rs).
            "outlines" | "dots" if has.is_some() && !short => {
                let h = has.as_ref().expect("just looked");
                let palette: Vec<Rgb> = h.colours.iter().map(|c| c.0).collect();
                let lit = if way == "outlines" { styles::lit(pic, 1.6, 0.45) } else { styles::lit(pic, 1.25, 0.45) };
                let sheet = (way == "outlines").then(|| styles::poster(&lit, &palette, 12));
                // What is painted with broad pens first: the poster itself, or the ground on which the dots lie.
                let under = sheet.as_ref().map_or_else(|| lit.blurred((pic.w.max(pic.h) / 90).max(2)), |s| s.flat.clone());
                let p = art::Painter::new(&under, palette.clone(), Vec::new(), Some(h.pens.iter().map(|p| p.0).collect()));
                let plain = art::Painter::new(pic, palette.clone(), Vec::new(), Some(p.pens.clone()));
                let tools = self.desktop.with(|d| studio.tools(d, &p.palette, &p.pens, Ink::Smooth)).map_err(End::Broken)?;
                let mut b = self.hold(tools, rate, studio.takes().unwrap_or(Takes::CAREFUL));
                b.rims = studio.rims();
                if !goes_on { self.covers(&mut b, &p, &under)?; }
                // Never on a picture that stays: what it tries there would lie over it. It goes on at the careful pace then.
                if studio.takes().is_none() && !goes_on {
                    b.takes = self.learns(&mut b, &p, &under)?;
                    b.known = b.takes;
                    studio.took(b.takes);
                    self.covers(&mut b, &p, &under)?;
                }
                let mixes = sheet.is_none() && styles::mixing(pic, &lit, &plain, &self.paper()?, most(b.rate, enough(end)));
                // The shares are of the time in which it draws, not of what measuring and computing took.
                let (end, drawing) = (enough(end), now());
                let part = |of: f64| drawing + ((end - drawing) as f64 * of) as u64;
                b.on = Some(self.paper()?);
                if let Some(s) = &sheet {
                    if !goes_on && h.fill.is_some() {
                        let a = art::outlines(&under, &p, most(b.rate, end));
                        count += self.strokes(&mut b, &a.strokes, part(0.4))?;
                        for until in [0.5, 0.55] {
                            let fills = a.fills(&p, &self.paper()?);
                            count += self.strokes(&mut b, &fills, part(until))?;
                        }
                        b.on = Some(self.paper()?);
                    }
                    // The borders are smooth already where the bucket was; the time is for the lines.
                    count += self.paints(&mut b, &p, &under, part(0.62))?;
                    let own = s.lines(pic, &palette, &p.pens, styles::INNER);
                    let mut whole = s.flat.clone();
                    styles::draws(&mut whole, &palette, &p.pens, &own);
                    meant = Some(whole);
                    let lines = b.takes.fits(&own);
                    count += self.strokes(&mut b, &lines, end)?;
                } else if !mixes {
                    count += self.paints(&mut b, &plain, pic, end)?;
                } else {
                    if !goes_on { count += self.paints(&mut b, &p, &under, part(0.18))?; }
                    for d in styles::dots(&lit, &p, most(b.rate, end)) {
                        // What did not arrive is looked for and set once more.
                        for _ in 0..3 {
                            let all = d.strokes(pic, &palette, &self.paper()?);
                            if all.len() < 12 || now() + 400 > end { break; }
                            count += self.strokes(&mut b, &all, end)?;
                        }
                    }
                    // All the time that is left goes where it is still off the most; after each part it is looked at again. A tenth is for what has to be put right.
                    for _ in 0..40 {
                        let left = part(0.9).saturating_sub(now());
                        if left < 500 { break; }
                        let all = styles::better(&lit, &self.paper()?, &palette, &p.pens, (b.rate * (left as f64 / 1000.0).min(6.0)) as usize);
                        if all.len() < 12 { break; }
                        count += self.strokes(&mut b, &all, end)?;
                    }
                }
                // A poster is known to the pixel: by that, not by what was on the paper after the bucket, where a wrong line may be already.
                if sheet.is_some() { b.on = meant.clone(); }
                unlike = self.mends(&mut b, end.saturating_sub(now()).max((seconds * 100).max(1500)))?;
                takes = b.takes; log = std::mem::take(&mut b.log);
            }
            // Region by region, as somebody who can draw (regions.rs): with a pen that draws thin lines, and time for some thousand of them.
            "regions" if has.is_some() => {
                let h = has.as_ref().expect("just looked");
                let palette: Vec<Rgb> = h.colours.iter().map(|c| c.0).collect();
                let ground = art::Painter::new(pic, palette.clone(), Vec::new(), Some(h.pens.iter().map(|p| p.0).collect()));
                let tools = self.desktop.with(|d| studio.tools(d, &ground.palette, &ground.pens, Ink::Smooth)).map_err(End::Broken)?;
                let mut b = self.hold(tools, rate, studio.takes().unwrap_or(Takes::CAREFUL));
                b.rims = studio.rims();
                if studio.takes().is_none() && !goes_on {
                    b.takes = self.learns(&mut b, &ground, pic)?;
                    b.known = b.takes;
                    studio.took(b.takes);
                }
                if !goes_on { self.covers(&mut b, &ground, pic)?; }
                let end = enough(end);
                count += self.regions(&mut b, pic, &[palette, studio.later()].concat(), goes_on, end.saturating_sub((seconds * 30).max(1000)))?;
                unlike = self.mends(&mut b, end.saturating_sub(now()).max((seconds * 30).max(1000)))?;
                takes = b.takes; log = std::mem::take(&mut b.log);
            }
            "outlines" | "dots" | "close" => {
                let lines = way == "outlines" && !goes_on && has.as_ref().is_none_or(|h| h.fill.is_some());
                let palette = has.as_ref().map_or_else(|| art::palette(pic, if lines { 22 } else { 32 }), |h| h.colours.iter().map(|c| c.0).collect());
                let pens = has.as_ref().map(|h| h.pens.iter().map(|p| p.0).collect::<Vec<_>>());
                let p = art::Painter::new(pic, palette, if lines && has.is_none() { vec![3] } else { Vec::new() }, pens);
                let tools = self.desktop.with(|d| studio.tools(d, &p.palette, &p.pens, if lines { Ink::Flat } else { Ink::Smooth })).map_err(End::Broken)?;
                let mut b = self.hold(tools, rate, studio.takes().unwrap_or(Takes::CAREFUL));
                b.rims = studio.rims();
                // At once, so that none of it stays white when he stops it early.
                if !goes_on {
                    self.covers(&mut b, &p, pic)?;
                }
                if studio.takes().is_none() && !goes_on {
                    b.takes = self.learns(&mut b, &p, pic)?;
                    b.known = b.takes;
                    studio.took(b.takes);
                    self.covers(&mut b, &p, pic)?;
                }
                let (end, drawing) = (enough(end), now());
                let part = |of: f64| drawing + ((end - drawing) as f64 * of) as u64;
                if lines {
                    let a = art::outlines(pic, &p, most(b.rate, end));
                    count += self.strokes(&mut b, &a.strokes, part(0.55))?;
                    // From here on by what is really on the paper. The second time what the lines cut off.
                    for until in [0.7, 0.75] {
                        let fills = a.fills(&p, &self.paper()?);
                        count += self.strokes(&mut b, &fills, part(until))?;
                    }
                }
                count += self.paints(&mut b, &p, pic, end)?;
                takes = b.takes; log = std::mem::take(&mut b.log);
            }
            "sketch" => {
                let own = art::sketch(pic, most(rate, end));
                let fit = Fit::new(&own, has.as_ref());
                let p = fit.plan(&own);
                let tools = self.desktop.with(|d| studio.tools(d, &p.palette, &p.pens, p.ink)).map_err(End::Broken)?;
                let mut b = self.hold(tools, rate, studio.takes().unwrap_or(Takes::CAREFUL));
                b.rims = studio.rims();
                let mut white = art::Painter::new(pic, p.palette.clone(), Vec::new(), Some(p.pens.clone()));
                white.ground = art::nearest(&p.palette, [255; 3]);
                // It tries first, too, where the paper can be made white again. A pencil that nobody can take back begins slowly instead.
                if studio.takes().is_none() && !goes_on && p.ink != Ink::Pencil && p.palette[white.ground].iter().all(|v| *v >= 246) {
                    b.takes = self.learns(&mut b, &white, pic)?;
                    b.known = b.takes;
                    studio.took(b.takes);
                    self.strokes(&mut b, &white.whole(pic, None), u64::MAX)?;
                    let seen = self.paper()?;
                    if seen.px.iter().filter(|c| c.iter().any(|v| *v < 240)).count() * 200 > seen.px.len() {
                        self.strokes(&mut b, &white.whole(pic, None), u64::MAX)?;
                    }
                }
                let (end, drawing) = (enough(end), now());
                let part = |of: f64| drawing + ((end - drawing) as f64 * of) as u64;
                // The contours first, those of the main things before all others. They are long, and what gets lost in one shows: it is looked for and drawn again.
                let lines = b.takes.fits(&p.strokes);
                let n = self.strokes(&mut b, &lines, part(0.5))?;
                for _ in 0..2 {
                    let missing = art::lost(&lines[..n], &self.paper()?);
                    if missing.is_empty() {
                        break;
                    }
                    // Many: this window does not follow so fast.
                    if missing.len() * 10 > n {
                        b.takes.line = (b.takes.line * 2).clamp(500, 4000);
                        b.takes.path = b.takes.path.map(|p| (p * 2).clamp(500, 4000));
                    }
                    self.strokes(&mut b, &missing, part(0.7))?;
                }
                let wipes = b.tools.ink != Ink::Pencil && b.tools.colours[white.ground].0.iter().all(|v| *v >= 246);
                if wipes { b.on = Some(styles::meant(&lines[..n], &p.palette, &p.pens, (pic.w, pic.h))); self.mends(&mut b, (seconds * 100).max(1500))?; }
                let right = art::as_planned(&p, &lines[..n], &self.paper()?);
                let mut sent = lines[..n].to_vec();
                // Hatching is planned once for the time that is left: a second plan over the first would be too dark.
                let mut layers = b.takes.fits(&fit.strokes(art::hatching(pic, &own, most(b.rate, end), self.seed, fit.thin(), None)));
                while !layers.is_empty() && now() < end {
                    // Slower than when it was planned: the light layers alone would be a pale picture. What is still missing is planned again for the time there is.
                    if (most(b.rate, end) as f64) < art::cost(&layers) as f64 * 0.8 { layers = b.takes.fits(&fit.strokes(art::hatching(pic, &own, most(b.rate, end), self.seed, fit.thin(), Some(&self.paper()?)))); }
                    let more = self.strokes(&mut b, &layers, (now() + 2000).min(end))?;
                    if more == 0 { break; }
                    sent.extend_from_slice(&layers[..more]);
                    layers.drain(..more);
                }
                if wipes { b.on = Some(styles::meant(&sent, &p.palette, &p.pens, (pic.w, pic.h))); unlike = self.mends(&mut b, end.saturating_sub(now()).max((seconds * 100).max(1500)))?; }
                count = sent.len();
                takes = b.takes; log = std::mem::take(&mut b.log);
                planned = Some((p, sent, right));
            }
            _ => return Err(End::Broken(format!("no way of drawing is called {way}"))),
        }
        // Before it is judged: the pointer away from the tools, so that no tip hangs over the paper, and what lies on the paper that nobody drew is drawn over.
        let mut strange = None;
        if let (Some(h), true) = (&has, way != "sketch") {
            let palette: Vec<Rgb> = h.colours.iter().map(|c| c.0).collect();
            let want = meant.clone().unwrap_or_else(|| pic.clone());
            let pens = h.pens.iter().map(|p| p.0).collect();
            for _ in 0..3 {
                self.aside()?;
                let seen = self.paper()?;
                strange = styles::strange(&want, &seen, &palette);
                let Some(at) = strange else { break };
                let p = art::Painter::new(&want, palette.clone(), Vec::new(), Some(Vec::clone(&pens)));
                let tools = self.desktop.with(|d| studio.tools(d, &p.palette, &p.pens, Ink::Smooth)).map_err(End::Broken)?;
                let mut b = self.hold(tools, rate, takes);
                b.rims = studio.rims();
                // Everything else counts as right.
                let mut only = want.clone();
                for y in at.y..at.y + at.height { for x in at.x..at.x + at.width { let k = y as usize * want.w + x as usize; only.px[k] = seen.px[k]; } }
                let all = p.next(&want, &only, (rate * 2.0) as usize);
                if all.is_empty() { break; }
                count += self.strokes(&mut b, &all, now() + 3000)?;
            }
        }
        let took = (now() - began) as f64 / 1000.0;
        let ready = ready.saturating_sub(began) as f64 / 1000.0;
        let seen = self.paper()?;
        let mut r = judged(if short { "dots" } else { way }, pic, &seen, has.as_ref(), meant);
        if r["way"].is_string() { r["way"] = json!(way); }
        if let Some(at) = strange { r["strange"] = json!([at.x, at.y, at.width, at.height]); }
        r["ready"] = json!((ready * 10.0).round() / 10.0);
        r["log"] = json!(log);
        // Which of its pens drew, by where they are chosen, and how broad.
        if let Some(h) = &has {
            r["widths"] = h.pens.iter().filter_map(|(w, c)| c.last().map(|c| json!([c.at.x, c.at.y, w]))).collect();
        }
        // On a paper that was drawn on before, what was sent now is not all of it.
        let on = planned.as_ref().filter(|_| !goes_on).map(|(p, sent, _)| styles::meant(sent, &p.palette, &p.pens, (pic.w, pic.h)));
        let mut faults = super::faults::of(pic, &seen, on.as_ref());
        // Of a painting it is known by what was sent (`mends`); specks among its dots nobody sees, a line across it everybody.
        if way != "sketch" && faults.extra.is_empty() && unlike.1 > (self.at.width.max(self.at.height) / 7) as usize { faults.extra.push([0, 0, self.at.width, self.at.height]); }
        faults.tell(&mut r);
        for (k, v) in [("strokes", json!(count)), ("seconds", json!((took * 10.0).round() / 10.0)), ("wanted", json!(seconds)), ("perSecond", json!(rate.round())), ("gapUs", json!(takes.gaps()))] {
            r[k] = v;
        }
        if let Some((p, sent, contours)) = planned {
            r["planned"] = json!((art::as_planned(&p, &sent, &seen) * 10.0).round() / 10.0);
            r["outlines"] = json!((contours * 10.0).round() / 10.0);
        }
        Ok(r)
    }
}

/// Where this piece of a drawing is now, near where it was: by how many pixels it moved. `None`: it is not there any more.
pub fn moved(was: &Pic, window: &Pic, at: (i32, i32), far: i32) -> Option<(i32, i32)> {
    // Places all over it whose neighbours differ: an even field fits everywhere.
    let mut dice = Dice::new(5);
    let px = |p: &Pic, x: i32, y: i32| (x >= 0 && y >= 0 && x < p.w as i32 && y < p.h as i32).then(|| p.px[y as usize * p.w + x as usize]);
    let apart = |a: [u8; 3], b: [u8; 3]| a.iter().zip(b).any(|(a, b)| a.abs_diff(b) > 12);
    let mut spots = Vec::new();
    for _ in 0..20_000 {
        let (x, y) = (dice.next(was.w as i32), dice.next(was.h as i32));
        let me = px(was, x, y)?;
        if spots.len() < 240 && (spots.len() < 60 || px(was, x + 2, y).is_some_and(|n| apart(me, n)) || px(was, x, y + 2).is_some_and(|n| apart(me, n))) {
            spots.push((x, y, me));
        }
    }
    let fits = |dx: i32, dy: i32, most: usize| {
        let mut wrong = 0;
        for (x, y, c) in &spots {
            if px(window, at.0 + x + dx, at.1 + y + dy).is_none_or(|n| apart(n, *c)) {
                wrong += 1;
                if wrong > most { break }
            }
        }
        wrong
    };
    let stayed = fits(0, 0, spots.len());
    // The last strokes may have come after the look.
    if stayed * 5 <= spots.len() { return Some((0, 0)); }
    let mut best = (spots.len() * 2 / 5, None);
    for dy in -far..=far {
        for dx in -far..=far {
            let wrong = fits(dx, dy, best.0);
            if wrong < best.0 {
                best = (wrong, Some((dx, dy)));
            }
        }
    }
    // Stopped in the middle there is more on the paper than at the last look. Then some shift always fits a little better than none, and drawing would go on beside
    // the paper: it moved only where that explains most of what does not fit.
    if best.1.is_some_and(|b| b != (0, 0)) && best.0 * 2 > stayed {
        return (stayed <= spots.len() * 2 / 5).then_some((0, 0));
    }
    best.1
}

/// How like the picture what is on the paper is (of 100), and how many places are still bare. Of a sketch its brightness and its contours.
pub fn compare(way: &str, pic: &Pic, seen: &Pic) -> Value {
    let mut r = json!({ "way": way, "size": [pic.w, pic.h] });
    if way == "sketch" {
        let (bright, lines) = art::sketch_likeness(pic, seen);
        (r["bright"], r["lines"]) = (json!(bright.round()), json!(lines.round()));
    } else {
        r["like"] = json!(art::likeness(pic, seen).round());
        r["bare"] = json!(art::bare(pic, seen));
    }
    r
}

/// The same with what this program has: how much is possible with its colours. A poster leaves colours out on purpose: it is as good as it is the poster it should be.
pub fn judged(way: &str, pic: &Pic, seen: &Pic, has: Option<&Tools>, meant: Option<Pic>) -> Value {
    let mut r = compare(way, pic, seen);
    let (Some(h), true) = (has, r["like"].is_number()) else { return r };
    let palette: Vec<Rgb> = h.colours.iter().map(|c| c.0).collect();
    if way == "outlines" {
        let pens: Vec<i32> = h.pens.iter().map(|p| p.0.max(1)).collect();
        (r["like"], r["most"]) = (json!(art::likeness(&meant.unwrap_or_else(|| styles::sheet(pic, &palette, &pens, styles::INNER)), seen).round()), json!(100));
    } else {
        r["most"] = json!(best(pic, &palette));
        r["detail"] = json!(art::detail(pic, seen).round());
    }
    r
}

/// The best that these colours allow, were every point painted in the nearest one.
pub fn best(pic: &Pic, all: &[Rgb]) -> f64 {
    art::likeness(pic, &Pic::new(pic.w, pic.h, pic.px.iter().map(|c| all[art::nearest(all, *c)]).collect())).round() as f64
}

/// A plan with what the program has: for each lead and each pen the one that is nearest.
struct Fit(Option<(Vec<usize>, Vec<usize>, Tools)>);
impl Fit {
    fn new(p: &Plan, has: Option<&Tools>) -> Fit {
        Fit(has.map(|h| {
            let all: Vec<Rgb> = h.colours.iter().map(|c| c.0).collect();
            (p.palette.iter().map(|c| art::nearest(&all, *c)).collect(), p.pens.iter().map(|w| h.pens.iter().enumerate().min_by_key(|(_, q)| (q.0 - w).abs()).map_or(0, |q| q.0)).collect(), h.clone())
        }))
    }
    /// The finest that there is.
    fn thin(&self) -> i32 {
        self.0.as_ref().and_then(|f| f.2.pens.iter().map(|p| p.0).min()).unwrap_or(1).max(1)
    }
    fn strokes(&self, all: Vec<Stroke>) -> Vec<Stroke> {
        let Some((colours, pens, _)) = &self.0 else { return all };
        all.into_iter().map(|s| Stroke { colour: colours[s.colour], pen: s.pen.map(|n| pens[n]), points: s.points }).collect()
    }
    fn plan(&self, p: &Plan) -> Plan {
        let strokes = self.strokes(p.strokes.clone());
        match &self.0 {
            Some((.., h)) => Plan { palette: h.colours.iter().map(|c| c.0).collect(), pens: h.pens.iter().map(|q| q.0).collect(), ink: h.ink, strokes },
            None => Plan { strokes, ..p.clone() },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_stroke_begins_on_the_handles_of_a_paper_and_none_is_missing() {
        let (w, h) = (452, 607);
        let s = |points: &[(i32, i32)]| Stroke { colour: 0, pen: Some(0), points: points.to_vec() };
        let draws = |all: &[Stroke]| styles::meant(all, &[[0; 3]], &[1], (w as usize, h as usize));
        // From edge to edge at half its height, along the edge, into the corner and back.
        for line in [vec![(0, 303), (451, 303)], vec![(0, 290), (0, 320), (40, 320)], vec![(451, 606), (300, 606), (300, 500)], vec![(20, 0), (100, 0)], vec![(0, 300), (200, 310)]] {
            let (was, is) = (s(&line), inwards(&s(&line), 1, true, w, h).unwrap());
            let (x, y) = is.points[0];
            assert!(x >= 3 && y >= 3 && x < w - 3 && y < h - 3 && (x < w - 12 || y < h - 12), "{line:?} begins at {x},{y}");
            let (a, b) = (draws(&[was]), draws(&[is]));
            assert!(a.px.iter().zip(&b.px).all(|(a, b)| a[0] == 255 || b[0] == 0) && a.px.iter().zip(&b.px).filter(|(a, b)| a != b).count() <= 4, "{line:?}");
        }
        assert_eq!(inwards(&s(&[(200, 200), (0, 200)]), 1, true, w, h), Some(s(&[(200, 200), (0, 200)])));
        assert_eq!(inwards(&s(&[(448, 604)]), 1, true, w, h), None);
    }
}
