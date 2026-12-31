//! What is in the windows of a Linux program, by AT-SPI2, told in the words the plugin gets on Windows.

use crate::core::{tree, Element, Node, Point, Rect};
use futures_util::future::join_all;
use std::collections::HashMap;
use std::time::{Duration, Instant};
use zbus::{block_on, connection::Builder, Connection, Message, OwnedObjectPath, OwnedVariant, Variant};

const ACCESSIBLE: &str = "org.a11y.atspi.Accessible";
const ACTION: &str = "org.a11y.atspi.Action";
const COMPONENT: &str = "org.a11y.atspi.Component";
const PROPERTIES: &str = "org.freedesktop.DBus.Properties";
const TEXT: &str = "org.a11y.atspi.Text";
const VALUE: &str = "org.a11y.atspi.Value";
/// A program that does not answer (it computes, or a dialog of its own holds it) must not hold the helper.
const PATIENCE: Duration = Duration::from_millis(2000);
/// A whole window. What was read until then is used.
const WINDOW: Duration = Duration::from_millis(6000);
/// Lists that make their rows only when asked (a sheet has a million) are not asked for all of them.
const ROWS: i32 = 600;
const MOST: usize = 4000;

mod role {
    pub const CHECK_BOX: u32 = 7;
    pub const CHECK_MENU_ITEM: u32 = 8;
    pub const COMBO_BOX: u32 = 11;
    pub const LIST: u32 = 31;
    pub const MENU: u32 = 33;
    pub const MENU_BAR: u32 = 34;
    pub const MENU_ITEM: u32 = 35;
    pub const PAGE_TAB: u32 = 37;
    pub const PASSWORD: u32 = 40;
    pub const POPUP_MENU: u32 = 41;
    pub const PUSH_BUTTON: u32 = 43;
    pub const RADIO_BUTTON: u32 = 44;
    pub const RADIO_MENU_ITEM: u32 = 45;
    pub const SCROLL_PANE: u32 = 49;
    pub const TABLE: u32 = 55;
    pub const TOGGLE_BUTTON: u32 = 62;
    pub const TREE: u32 = 65;
    pub const TREE_TABLE: u32 = 66;
    pub const VIEWPORT: u32 = 68;
    pub const LIST_BOX: u32 = 98;
}
mod state {
    pub const CHECKED: u32 = 4;
    pub const CHECKABLE: u32 = 41;
    pub const EDITABLE: u32 = 7;
    pub const ENABLED: u32 = 8;
    pub const EXPANDABLE: u32 = 9;
    pub const EXPANDED: u32 = 10;
    pub const FOCUSED: u32 = 12;
    pub const MULTI_LINE: u32 = 17;
    pub const PRESSED: u32 = 20;
    pub const SELECTED: u32 = 23;
    pub const SENSITIVE: u32 = 24;
    pub const SHOWING: u32 = 25;
    pub const MANAGES_DESCENDANTS: u32 = 31;
    pub const INDETERMINATE: u32 = 32;
    pub const HAS_POPUP: u32 = 42;
}

/// Whose it is on the bus, and its path there.
pub type Ref = (String, OwnedObjectPath);

#[derive(Debug, Clone)]
pub struct Acc {
    pub at: Ref,
    pub name: String,
    pub rect: Rect,
    role: u32,
    states: u64,
    parent: Option<usize>,
    /// Its place among its parent's children; -1: not known.
    index: i32,
    value: Option<String>,
    id: Option<String>,
    /// A menu hangs on it; whether that is open.
    menu: Option<bool>,
}

impl Acc {
    fn is(&self, s: u32) -> bool {
        self.states >> s & 1 == 1
    }
}

/// How much of a window is read.
#[derive(Clone, Copy, PartialEq)]
enum What {
    All,
    /// Only what lies at a point, with what it stands in.
    At(Point),
    /// Kinds and states only: to find what has the keyboard.
    Focus,
}

struct Ask<'a>(&'a Ref, &'static str, &'static str, Body<'a>);
enum Body<'a> {
    Nothing,
    Property(&'static str, &'static str),
    Number(i32),
    Extent(u32),
    /// A place in a text, with what is the default there.
    Run(i32),
    Range(i32, i32),
    Place(Point),
    Words(&'a str),
    Set(&'static str, &'static str, f64),
}
fn property<'a>(r: &'a Ref, interface: &'static str, name: &'static str) -> Ask<'a> {
    Ask(r, PROPERTIES, "Get", Body::Property(interface, name))
}

/// How much of both together they share.
pub fn covers(a: Rect, b: Rect) -> f64 {
    let area = |r: Rect| r.width as f64 * r.height as f64;
    let both = a.intersect(b).map_or(0.0, area);
    both / (area(a) + area(b) - both).max(1.0)
}

fn text(m: Option<&Message>) -> String {
    m.and_then(|m| m.body().deserialize::<OwnedVariant>().ok()).and_then(|v| String::try_from(v).ok()).unwrap_or_default()
}
fn number(m: Option<&Message>) -> Option<f64> {
    let v = m?.body().deserialize::<OwnedVariant>().ok()?;
    f64::try_from(&v).ok().or_else(|| i32::try_from(&v).ok().map(f64::from))
}
fn rect(m: Option<&Message>) -> Option<Rect> {
    let ((x, y, width, height),) = m?.body().deserialize::<((i32, i32, i32, i32),)>().ok()?;
    // What is not on the screen says the smallest number there is.
    (x > -30_000 && y > -30_000 && width >= 0 && height >= 0).then_some(Rect { x, y, width, height })
}
fn refs(m: Option<&Message>) -> Vec<Ref> {
    m.and_then(|m| m.body().deserialize::<Vec<Ref>>().ok()).unwrap_or_default()
}
fn yes(m: Option<&Message>) -> bool {
    m.is_some_and(|m| m.body().deserialize::<bool>().unwrap_or(false))
}

pub struct Bus(Connection);

/// A Qt program that tells its own tree over a socket (tests/support/qt-eye.py): `qt:<pid>` stands for its name on the bus.
mod eye {
    use super::{Acc, Rect};
    use serde_json::{json, Value};
    use std::io::{BufRead, Write};
    use std::os::unix::net::UnixStream;

    pub fn here(pid: u32) -> Option<String> {
        let file = format!("{}/qt-{pid}", std::env::var("PKM_X11_RUN").ok()?);
        std::path::Path::new(&file).exists().then(|| format!("qt:{pid}"))
    }
    pub fn is(a: &Acc) -> bool {
        a.at.0.starts_with("qt:")
    }
    pub fn ask(bus: &str, op: &str, at: &str, text: Option<&str>) -> Option<Value> {
        let pid = bus.strip_prefix("qt:")?;
        let mut s = UnixStream::connect(format!("{}/qt-{pid}", std::env::var("PKM_X11_RUN").ok()?)).ok()?;
        s.set_read_timeout(Some(super::PATIENCE * 2)).ok()?;
        writeln!(s, "{}", json!({ "op": op, "at": at, "text": text })).ok()?;
        let mut line = String::new();
        std::io::BufReader::new(s).read_line(&mut line).ok()?;
        serde_json::from_str::<Value>(&line).ok()?.get("ok").cloned()
    }
    pub fn all(bus: &str, op: &str, at: &str) -> Vec<Acc> {
        let list = ask(bus, op, at, None).unwrap_or_default();
        list.as_array().into_iter().flatten().filter_map(|n| {
            let r = |i: usize| n["rect"][i].as_i64().unwrap_or(0) as i32;
            let text = |k: &str| n[k].as_str().map(str::to_string);
            let role = if n["password"] == true { super::role::PASSWORD } else { n["role"].as_u64()? as u32 };
            Some(Acc { at: (bus.into(), super::OwnedObjectPath::try_from(n["at"].as_str()?).ok()?), name: text("name").unwrap_or_default(), rect: Rect { x: r(0), y: r(1), width: r(2), height: r(3) }, role,
                states: n["states"].as_array()?.iter().filter_map(|b| b.as_u64()).fold(0, |s, b| s | 1 << b), parent: n["parent"].as_u64().map(|p| p as usize), index: n["index"].as_i64().unwrap_or(-1) as i32,
                value: text("value").filter(|v| !v.is_empty()).map(|v| v.chars().take(200).collect()), id: text("id").filter(|i| !i.is_empty()), menu: None })
        }).collect()
    }
}

impl Bus {
    /// The bus of the accessible programs, which this session's own bus names.
    pub fn open() -> Result<Bus, String> {
        let said = |e: zbus::Error| format!("no accessibility bus: {e}");
        block_on(async {
            let session = Connection::session().await.map_err(said)?;
            let m = session.call_method(Some("org.a11y.Bus"), "/org/a11y/bus", Some("org.a11y.Bus"), "GetAddress", &()).await.map_err(said)?;
            let address: String = m.body().deserialize().map_err(said)?;
            Builder::address(address.as_str()).method_timeout(PATIENCE).build().await.map(Bus).map_err(said)
        })
    }

    async fn one(&self, a: &Ask<'_>) -> zbus::Result<Message> {
        let Ask((bus, path), interface, method, body) = a;
        let (c, bus, path, i, m) = (&self.0, Some(bus.as_str()), path.as_str(), Some(*interface), *method);
        match body {
            Body::Nothing => c.call_method(bus, path, i, m, &()).await,
            Body::Property(of, name) => c.call_method(bus, path, i, m, &(*of, *name)).await,
            Body::Number(n) => c.call_method(bus, path, i, m, &(*n,)).await,
            Body::Extent(n) => c.call_method(bus, path, i, m, &(*n,)).await,
            Body::Run(at) => c.call_method(bus, path, i, m, &(*at, true)).await,
            Body::Range(from, to) => c.call_method(bus, path, i, m, &(*from, *to)).await,
            Body::Place(p) => c.call_method(bus, path, i, m, &(p.x, p.y, 0u32)).await,
            Body::Words(t) => c.call_method(bus, path, i, m, &(*t,)).await,
            Body::Set(of, name, v) => c.call_method(bus, path, i, m, &(*of, *name, Variant::from(*v))).await,
        }
    }
    /// All at once: none waits for the answer to the one before.
    fn all(&self, asks: &[Ask]) -> Vec<Option<Message>> {
        asks.chunks(400).flat_map(|c| block_on(join_all(c.iter().map(|a| async move { self.one(a).await.ok() })))).collect()
    }
    fn ask(&self, a: Ask) -> Option<Message> {
        block_on(self.one(&a)).ok()
    }

    /// The windows a program says it shows. Whose process it is, the bus knows.
    pub fn frames(&self, pid: u32) -> Vec<Acc> {
        if let Some(name) = eye::here(pid) {
            return eye::all(&name, "frames", "/0");
        }
        let known = |bus: &str, path: &str| -> Ref { (bus.into(), OwnedObjectPath::try_from(path).expect("a path")) };
        let registry = known("org.a11y.atspi.Registry", "/org/a11y/atspi/accessible/root");
        let bus = known("org.freedesktop.DBus", "/org/freedesktop/DBus");
        let programs = self.children(&registry);
        let pids = self.all(&programs.iter().map(|p| Ask(&bus, "org.freedesktop.DBus", "GetConnectionUnixProcessID", Body::Words(&p.0))).collect::<Vec<_>>());
        let mine = programs.iter().zip(&pids).filter(|(_, m)| m.as_ref().and_then(|m| m.body().deserialize::<u32>().ok()) == Some(pid));
        mine.flat_map(|(p, _)| self.level(self.children(p).into_iter().enumerate().map(|(i, r)| (r, None, i as i32)).collect(), true)).filter(|a| a.is(state::SHOWING)).collect()
    }

    fn children(&self, r: &Ref) -> Vec<Ref> {
        refs(self.ask(Ask(r, ACCESSIBLE, "GetChildren", Body::Nothing)).as_ref())
    }

    /// `whole`: with their names and places.
    fn level(&self, all: Vec<(Ref, Option<usize>, i32)>, whole: bool) -> Vec<Acc> {
        let each = if whole { 4 } else { 2 };
        let mut asks = Vec::with_capacity(all.len() * each);
        for (r, ..) in &all {
            asks.push(Ask(r, ACCESSIBLE, "GetRole", Body::Nothing));
            asks.push(Ask(r, ACCESSIBLE, "GetState", Body::Nothing));
            if whole {
                asks.push(Ask(r, COMPONENT, "GetExtents", Body::Extent(0)));
                asks.push(property(r, ACCESSIBLE, "Name"));
            }
        }
        let got = self.all(&asks);
        drop(asks);
        all.into_iter().zip(got.chunks(each)).filter_map(|((at, parent, index), m)| {
            let role = m[0].as_ref()?.body().deserialize::<u32>().ok()?;
            let states = m[1].as_ref()?.body().deserialize::<Vec<u32>>().ok()?;
            let half = |i: usize| states.get(i).copied().unwrap_or(0) as u64;
            let of = |i: usize| m.get(i).and_then(Option::as_ref);
            Some(Acc { at, role, states: half(0) | half(1) << 32, rect: rect(of(2)).unwrap_or_default(), name: text(of(3)), parent, index, value: None, id: None, menu: None })
        }).collect()
    }

    /// The showing elements of a window, each after its parent. `by`: so far its places are from those on the screen.
    /// LibreOffice counts its menu bar only after the pointer moved over it: until then both bars it tells stand at one place, and all below is told too high.
    pub fn too_high(&self, root: &Acc) -> bool {
        let mut level: Vec<Acc> = vec![root.clone()];
        let mut bars: Vec<i32> = Vec::new();
        for _ in 0..6 {
            let kids = self.all(&level.iter().map(|a| Ask(&a.at, ACCESSIBLE, "GetChildren", Body::Nothing)).collect::<Vec<_>>());
            let next: Vec<_> = kids.iter().flat_map(|m| refs(m.as_ref())).take(40).map(|r| (r, None, 0)).collect();
            level = self.level(next, true).into_iter().filter(|a| a.is(state::SHOWING)).collect();
            bars.extend(level.iter().filter(|a| a.role == role::MENU_BAR).map(|a| a.rect.y));
        }
        bars.len() == 2 && bars[0] == bars[1]
    }
    fn read(&self, root: &Acc, what: What, by: Point) -> Vec<Acc> {
        let until = Instant::now() + WINDOW;
        let shift = |mut a: Acc| { a.rect.x += by.x; a.rect.y += by.y; a };
        if eye::is(root) {
            return eye::all(&root.at.0, "read", root.at.1.as_str()).into_iter().map(shift).collect();
        }
        let mut out = vec![shift(Acc { parent: None, ..root.clone() })];
        let mut clip: Vec<Option<Rect>> = vec![None];
        let mut level = vec![0usize];
        while !level.is_empty() && out.len() < MOST && Instant::now() < until {
            let long: Vec<usize> = level.iter().copied().filter(|i| out[*i].is(state::MANAGES_DESCENDANTS) || matches!(out[*i].role, role::TABLE | role::TREE_TABLE | role::TREE | role::LIST)).collect();
            let counts = self.all(&long.iter().map(|i| property(&out[*i].at, ACCESSIBLE, "ChildCount")).collect::<Vec<_>>());
            let many: Vec<usize> = long.into_iter().zip(&counts).filter(|(_, m)| number(m.as_ref()).unwrap_or(0.0) as i32 > ROWS).map(|(i, _)| i).collect();
            let few: Vec<usize> = level.iter().copied().filter(|i| !many.contains(i)).collect();
            let kids = self.all(&few.iter().map(|i| Ask(&out[*i].at, ACCESSIBLE, "GetChildren", Body::Nothing)).collect::<Vec<_>>());
            let mut next: Vec<(Ref, Option<usize>, i32)> = Vec::new();
            for (i, m) in few.iter().zip(&kids) {
                next.extend(refs(m.as_ref()).into_iter().enumerate().map(|(n, r)| (r, Some(*i), n as i32)));
            }
            for i in many {
                next.extend(self.on_screen(&out[i], by).into_iter().map(|r| (r, Some(i), -1)));
            }
            next.truncate(MOST);
            level.clear();
            for a in self.level(next, what != What::Focus) {
                // Qt calls what opens a menu an entry like any other; the menu is its child, shown or not.
                if let Some(p) = a.parent.filter(|p| matches!(a.role, role::MENU | role::POPUP_MENU) && out[*p].role == role::MENU_ITEM) {
                    out[p].menu = Some(a.is(state::SHOWING) && a.rect.height > 0);
                }
                if !a.is(state::SHOWING) {
                    continue;
                }
                // Qt says of a closed list that it shows, somewhere at the corner of the screen.
                let closed = |c: &Acc| c.role == role::COMBO_BOX && !c.is(state::EXPANDED);
                if a.role == role::LIST && a.parent.is_some_and(|p| closed(&out[p])) {
                    continue;
                }
                let menu = matches!(a.role, role::MENU | role::POPUP_MENU);
                let a = shift(a);
                // LibreOffice tells its menu bar twice; the second one, without height, cannot be seen.
                if a.role == role::MENU_BAR && a.rect.height == 0 {
                    continue;
                }
                let above = clip[a.parent.unwrap_or(0)];
                let seen = a.rect.width > 0 && a.rect.height > 0;
                // Scrolled away: many programs still say that it shows.
                if seen && !menu && above.is_some_and(|c| c.intersect(a.rect).is_none()) {
                    continue;
                }
                // An open menu and an open list lie outside of what they belong to.
                let frees = menu || matches!(a.role, role::COMBO_BOX | role::MENU_BAR | role::MENU_ITEM);
                if let What::At(p) = what {
                    if seen && !frees && !a.rect.contains(p) {
                        continue;
                    }
                }
                let shows = if seen && matches!(a.role, role::SCROLL_PANE | role::VIEWPORT) { above.map_or(Some(a.rect), |c| c.intersect(a.rect)) } else { above };
                clip.push(if frees { None } else { shows });
                level.push(out.len());
                out.push(a);
            }
        }
        out
    }

    /// The cells of a long list that can be seen: asked at places on it.
    fn on_screen(&self, a: &Acc, by: Point) -> Vec<Ref> {
        let r = a.rect;
        let mut asks = Vec::new();
        for y in (r.y + 4..r.y + r.height.min(2000)).step_by(14) {
            for x in (r.x + 6..r.x + r.width.min(4000)).step_by(60) {
                asks.push(Ask(&a.at, COMPONENT, "GetAccessibleAtPoint", Body::Place(Point { x: x - by.x, y: y - by.y })));
            }
        }
        let mut out: Vec<Ref> = Vec::new();
        for m in self.all(&asks).into_iter().flatten() {
            let Ok((r,)) = m.body().deserialize::<(Ref,)>() else { continue };
            if !r.1.as_str().ends_with("/null") && r != a.at && !out.contains(&r) {
                out.push(r);
            }
        }
        out
    }

    /// The elements of a window as the plugin gets them.
    pub fn tree(&self, root: &Acc, by: Point, max: usize, depth: usize) -> Vec<Node> {
        let mut all = self.read(root, What::All, by);
        // It closed while it was being read.
        if all.is_empty() { return Vec::new(); }
        self.fill(&mut all, 40);
        let mut kids: Vec<Vec<usize>> = vec![Vec::new(); all.len()];
        for (i, a) in all.iter().enumerate() {
            if let Some(p) = a.parent {
                kids[p].push(i);
            }
        }
        tree::pick(0usize, max, depth, |i| kids[*i].clone(), |i| told(&all, *i))
    }

    /// The values of what can have one, and the names of fields that only have a label beside them.
    fn fill(&self, all: &mut [Acc], most: usize) {
        if all.first().is_some_and(eye::is) {
            return;
        }
        let asked: Vec<(usize, &'static str)> = (0..all.len()).map(|i| (i, word(all, i))).filter(|(i, w)| matches!(*w, "edit" | "combo box" | "document" | "slider" | "spinner" | "progress bar") && all[*i].role != role::PASSWORD).take(most).collect();
        for (i, word) in asked {
            let a = &all[i];
            let counts = matches!(word, "slider" | "spinner" | "progress bar");
            let written = if counts && word != "spinner" { None } else { self.ask(Ask(&a.at, TEXT, "GetText", Body::Range(0, 200))).and_then(|m| m.body().deserialize::<String>().ok()).filter(|t| !t.is_empty()) };
            let value = written.or_else(|| if counts { number(self.ask(property(&a.at, VALUE, "CurrentValue")).as_ref()).map(|v| format!("{}", (v * 100.0).round() / 100.0)) } else { None })
                .or_else(|| (a.role == role::COMBO_BOX && !a.name.is_empty()).then(|| a.name.clone()));
            let name = if a.name.is_empty() {
                let relations = self.ask(Ask(&a.at, ACCESSIBLE, "GetRelationSet", Body::Nothing)).and_then(|m| m.body().deserialize::<Vec<(u32, Vec<Ref>)>>().ok()).unwrap_or_default();
                // 2: labelled by.
                relations.into_iter().find(|(kind, _)| *kind == 2).and_then(|(_, r)| r.into_iter().next()).map(|label| text(self.ask(property(&label, ACCESSIBLE, "Name")).as_ref()))
            } else { None };
            all[i].value = value.map(|v| v.chars().take(200).collect());
            if let Some(n) = name {
                all[i].name = n;
            }
        }
    }

    /// What is at a point of this window, from the inside to the outside. `over`: only what is in this part of the screen, an open menu
    /// or list, which the program tells as a part of its window.
    pub fn at(&self, root: &Acc, by: Point, p: Point, over: Option<Rect>) -> Vec<(Acc, Element)> {
        let mut all = self.read(root, What::At(p), by);
        let mut kids: Vec<Vec<usize>> = vec![Vec::new(); all.len()];
        // What the point is in, and what has more to say there than that it is an area.
        let mut there: Vec<(bool, bool)> = all.iter().enumerate().map(|(i, a)| { let is = a.rect.contains(p); (is, is && !matches!(word(&all, i), "pane" | "group" | "window")) }).collect();
        for i in (1..all.len()).rev() {
            let up = all[i].parent.unwrap_or(0);
            there[up] = (there[up].0 || there[i].0, there[up].1 || there[i].1);
            kids[up].insert(0, i);
        }
        let from = match over {
            None => 0,
            Some(r) => match (1..all.len()).rev().find(|i| there[*i].0 && matches!(word(&all, *i), "menu" | "list" | "tool tip" | "window") && covers(all[*i].rect, r) > 0.8) { Some(i) => i, None => return Vec::new() },
        };
        // Of things that lie over each other the later one is on top.
        let mut at = from;
        while let Some(next) = kids[at].iter().rev().find(|k| there[**k].1).or_else(|| kids[at].iter().rev().find(|k| there[**k].0)) {
            at = *next;
        }
        if !all[at].rect.contains(p) {
            return Vec::new();
        }
        let mut chain = vec![at];
        while let Some(p) = all[chain[chain.len() - 1]].parent {
            chain.push(p);
        }
        self.fill(&mut all, 3);
        chain.into_iter().map(|i| (all[i].clone(), told(&all, i))).collect()
    }

    pub fn focused(&self, root: &Acc, by: Point) -> Option<(Acc, Element)> {
        let all = self.read(root, What::Focus, by);
        // A chosen tab says so, too, while the keyboard is elsewhere.
        let has = |a: &&Acc| a.is(state::FOCUSED) && a.parent.is_some();
        let found = all.iter().rev().find(|a| has(a) && a.role != role::PAGE_TAB).or_else(|| all.iter().rev().find(has))?;
        let parent = Acc { parent: None, ..all[found.parent?].clone() };
        if eye::is(root) {
            let pair = [parent, Acc { parent: Some(0), ..found.clone() }];
            return Some((pair[1].clone(), told(&pair, 1)));
        }
        let mut a = self.level(vec![(found.at.clone(), Some(0), found.index)], true).pop()?;
        a.rect.x += by.x;
        a.rect.y += by.y;
        let mut pair = vec![parent, a];
        self.fill(&mut pair, 2);
        let e = told(&pair, 1);
        pair.pop().map(|a| (a, e))
    }

    /// All that stands in a field.
    /// Every field and text, whole.
    pub fn texts(&self, root: &Acc, by: Point) -> Vec<crate::core::Text> {
        let all = self.read(root, What::All, by);
        (0..all.len()).filter(|i| matches!(word(&all, *i), "edit" | "document") && all[*i].role != role::PASSWORD).take(60)
            .map(|i| crate::core::Text { role: word(&all, i).into(), name: all[i].name.clone(), rect: Rect { x: all[i].rect.x + by.x, y: all[i].rect.y + by.y, ..all[i].rect }, text: self.whole_text(&all[i]).or_else(|| self.paragraphs(&all, i)), look: None, fixed: Some(!all[i].is(state::EDITABLE)) }).collect()
    }
    /// A document whose text is told by its paragraphs only (LibreOffice): those that are shown.
    fn paragraphs(&self, all: &[Acc], doc: usize) -> Option<String> {
        let inside = |mut i: usize| loop {
            match all[i].parent {
                Some(p) if p == doc => return true,
                Some(p) => i = p,
                None => return false,
            }
        };
        let lines: Vec<String> = (0..all.len()).filter(|&i| matches!(all[i].role, 73 | 83) && inside(i)).filter_map(|i| self.whole_text(&all[i])).collect();
        (!lines.is_empty()).then(|| lines.join("\n"))
    }
    /// The largest text piece by piece, each with how its letters look. Paragraphs are elements of their own there.
    pub fn runs(&self, root: &Acc, by: Point) -> Option<Vec<crate::core::Run>> {
        let all = self.read(root, What::All, by);
        if eye::is(root) {
            return None;
        }
        let area = |i: &usize| all[*i].rect.width as i64 * all[*i].rect.height as i64;
        let page = (0..all.len()).filter(|i| word(&all, *i) == "document").max_by_key(area)?;
        let inside = |mut i: usize| loop { match all[i].parent { Some(p) if p == page => break true, Some(p) => i = p, None => break false } };
        let mut parts: Vec<usize> = (0..all.len()).filter(|i| matches!(all[*i].role, 73 | 83) && inside(*i)).collect();
        if parts.is_empty() {
            parts.push(page);
        }
        let mut out = Vec::new();
        for i in parts {
            let a = &all[i];
            let own: HashMap<String, String> = self.ask(Ask(&a.at, ACCESSIBLE, "GetAttributes", Body::Nothing)).and_then(|m| m.body().deserialize().ok()).unwrap_or_default();
            let text: Vec<char> = self.whole_text(a)?.chars().collect();
            let list = text.first().is_some_and(|c| "•●◦▪–\u{f0b7}\u{f0a7}\u{2023}".contains(*c)) || own.keys().any(|k| k.contains("list"));
            let mut at = 0usize;
            while at < text.len() && out.len() < 2000 {
                let (looks, _, end): (HashMap<String, String>, i32, i32) = self.ask(Ask(&a.at, TEXT, "GetAttributeRun", Body::Run(at as i32)))?.body().deserialize().ok()?;
                let to = (end.max(at as i32 + 1) as usize).min(text.len());
                let number = |k: &str| looks.get(k).and_then(|v| v.trim_end_matches(|c: char| c.is_alphabetic()).parse::<f64>().ok());
                out.push(crate::core::Run {
                    text: text[at..to].iter().collect(),
                    size: number("size"),
                    bold: Some(number("weight").is_some_and(|w| w >= 600.0)),
                    italic: Some(looks.get("style").is_some_and(|s| s == "italic" || s == "oblique")),
                    style: if a.role == 83 { Some("heading".into()) } else { list.then(|| "item".into()) },
                });
                if std::env::var("PKM_X11_LOOKS").is_ok() { eprintln!("{own:?} {looks:?} {:?}", out.last()); }
                at = to;
            }
            out.push(crate::core::Run { text: "\n".into(), ..Default::default() });
        }
        Some(out)
    }
    pub fn whole_text(&self, a: &Acc) -> Option<String> {
        if a.role == role::PASSWORD {
            return None;
        }
        if eye::is(a) {
            return eye::ask(&a.at.0, "text", a.at.1.as_str(), None)?.as_str().map(str::to_string);
        }
        self.ask(Ask(&a.at, TEXT, "GetText", Body::Range(0, -1)))?.body().deserialize().ok()
    }

    /// Finds one by its kind and its name or id.
    pub fn find(&self, root: &Acc, by: Point, kind: &str, name: &str, id: &str) -> Option<(Acc, Element)> {
        let all = self.read(root, What::All, by);
        (0..all.len()).map(|i| (i, told(&all, i))).find(|(_, e)| e.role == kind && if id.is_empty() { e.name == name } else { e.automation_id.as_deref() == Some(id) }).map(|(i, e)| (all[i].clone(), e))
    }

    /// Uses it by its own interface, without the pointer.
    pub fn press(&self, a: &Acc) -> Result<(), String> {
        if eye::is(a) {
            return if eye::ask(&a.at.0, "press", a.at.1.as_str(), None) == Some(true.into()) { Ok(()) } else { Err("the program knows no way to use it by its name".into()) };
        }
        // One by one: asked for all of them, programs with an older GTK end themselves.
        let n = number(self.ask(property(&a.at, ACTION, "NActions")).as_ref()).unwrap_or(0.0) as i32;
        let actions: Vec<String> = self.all(&(0..n.min(12)).map(|i| Ask(&a.at, ACTION, "GetName", Body::Number(i))).collect::<Vec<_>>()).iter().map(|m| m.as_ref().and_then(|m| m.body().deserialize().ok()).unwrap_or_default()).collect();
        let named = |n: &str| actions.iter().position(|x| x.eq_ignore_ascii_case(n));
        let opens = matches!(a.role, role::COMBO_BOX | role::MENU | role::MENU_ITEM);
        if let Some(i) = ["click", "press", "toggle", "activate", "jump"].iter().find_map(|n| named(n)).or_else(|| if opens { named("ShowMenu") } else { None }) {
            return match block_on(self.one(&Ask(&a.at, ACTION, "DoAction", Body::Number(i as i32)))) {
                Ok(m) if m.body().deserialize::<bool>().unwrap_or(true) => Ok(()),
                Ok(_) => Err("the program did not do it".into()),
                // It opened a dialog that waits for its answer: done all the same.
                Err(zbus::Error::InputOutput(e)) if e.kind() == std::io::ErrorKind::TimedOut => Ok(()),
                Err(e) => Err(e.to_string()),
            };
        }
        let parent = self.ask(property(&a.at, ACCESSIBLE, "Parent")).and_then(|m| m.body().deserialize::<OwnedVariant>().ok()).and_then(|v| Ref::try_from(v).ok());
        match parent.filter(|_| a.index >= 0) {
            Some(p) if yes(self.ask(Ask(&p, "org.a11y.atspi.Selection", "SelectChild", Body::Number(a.index))).as_ref()) => Ok(()),
            _ => Err("the program knows no way to use it by its name".into()),
        }
    }

    /// Writes into it; what stands there then. None: it is nothing to write in.
    pub fn write(&self, a: &Acc, words: &str) -> Option<Result<Option<String>, String>> {
        if eye::is(a) {
            return matches!(a.role, 11 | 15 | 51 | 52 | 61).then(|| Ok(eye::ask(&a.at.0, "write", a.at.1.as_str(), Some(words)).and_then(|v| v.as_str().map(str::to_string))));
        }
        if let Some(m) = self.ask(Ask(&a.at, "org.a11y.atspi.EditableText", "SetTextContents", Body::Words(words))) {
            return Some(if yes(Some(&m)) { Ok(self.whole_text(a)) } else { Err("this field takes no text".into()) });
        }
        let now = || number(self.ask(property(&a.at, VALUE, "CurrentValue")).as_ref());
        now()?;
        let Ok(v) = words.trim().parse::<f64>() else { return Some(Err("this takes a number".into())) };
        self.ask(Ask(&a.at, PROPERTIES, "Set", Body::Set(VALUE, "CurrentValue", v)));
        Some(Ok(now().map(|v| format!("{v}"))))
    }
}

/// The kind of an element in the words of Windows.
fn word(all: &[Acc], i: usize) -> &'static str {
    let a = &all[i];
    let parent = a.parent.map_or(0, |p| all[p].role);
    match a.role {
        role::PUSH_BUTTON | role::TOGGLE_BUTTON => "button",
        role::CHECK_BOX => "check box",
        role::RADIO_BUTTON => "radio button",
        role::COMBO_BOX => "combo box",
        role::MENU if matches!(parent, role::MENU_BAR | role::MENU | role::POPUP_MENU) => "menu item",
        role::MENU | role::POPUP_MENU => "menu",
        role::MENU_BAR => "menu bar",
        role::MENU_ITEM | role::CHECK_MENU_ITEM | role::RADIO_MENU_ITEM | 59 => "menu item",
        role::PAGE_TAB => "tab item",
        38 => "tab",
        role::PASSWORD | 76 | 77 | 79 => "edit",
        60 => "document",
        61 if a.is(state::MULTI_LINE) => "document",
        61 => if a.is(state::EDITABLE) || !matches!(parent, role::TABLE | role::TREE_TABLE) { "edit" } else { "text" },
        82 | 92..=96 => "document",
        1 | 29 | 73 | 81 | 83 | 113 | 116 => "text",
        13 | 26 | 27 => "image",
        15 | 51 => "slider",
        52 => "spinner",
        42 | 103 => "progress bar",
        48 => "scroll bar",
        50 => "separator",
        54 => "status bar",
        63 => "tool bar",
        64 => "tool tip",
        role::LIST | role::LIST_BOX => "list",
        32 => "list item",
        role::TREE | role::TREE_TABLE => "tree",
        91 => "tree item",
        role::TABLE => "table",
        56 if matches!(parent, role::TREE | role::TREE_TABLE) => "tree item",
        // A list that opened at a combo box has a window of its own and is told as a table.
        56 | 90 if std::iter::successors(a.parent, |p| all[*p].parent).any(|p| matches!(all[p].role, 69 | 23) && all[p].name.is_empty()) => "list item",
        56 | 90 => "data item",
        10 | 47 | 57 | 58 => "header item",
        71 => "header",
        88 => "hyperlink",
        2 | 9 | 16 | 19 | 22 | 23 | 28 | 69 => "window",
        104 => "title bar",
        5 | 12 => "calendar",
        6 | 18 => "custom",
        36 | 87 | 99 => "group",
        _ => "pane",
    }
}

fn told(all: &[Acc], i: usize) -> Element {
    let a = &all[i];
    let role = word(all, i);
    let open = a.menu.or_else(|| (a.role == role::MENU_ITEM && a.parent.is_some_and(|p| all[p].role == role::MENU_BAR)).then_some(false));
    let submenu = a.role == role::MENU && role == "menu item" || open.is_some();
    let expands = a.is(state::EXPANDABLE) || a.role == role::COMBO_BOX || submenu;
    let state = match a.role {
        role::CHECK_BOX if a.is(state::INDETERMINATE) => Some("mixed"),
        role::CHECK_BOX | role::CHECK_MENU_ITEM | role::TOGGLE_BUTTON => Some(if a.is(state::CHECKED) || a.is(state::PRESSED) { "on" } else { "off" }),
        role::RADIO_BUTTON | role::RADIO_MENU_ITEM if a.is(state::CHECKED) => Some("selected"),
        role::PUSH_BUTTON | role::MENU_ITEM if a.is(state::CHECKED) && !submenu => Some("on"),
        role::MENU_ITEM if a.is(state::CHECKABLE) && !submenu => Some("off"),
        _ if a.is(state::SELECTED) && !matches!(role, "menu item" | "menu") => Some("selected"),
        _ if expands => Some(if a.is(state::EXPANDED) || open == Some(true) || submenu && open.is_none() && a.is(state::SELECTED) { "expanded" } else { "collapsed" }),
        _ => None,
    };
    // As a program that draws its bars itself: its buttons are there and say nothing.
    static NAMELESS: std::sync::LazyLock<bool> = std::sync::LazyLock::new(|| std::env::var("PKM_DESKTOP_X11_NAMELESS").is_ok());
    let mute = *NAMELESS && matches!(role, "button" | "check box" | "radio button" | "tool bar");
    Element {
        role: role.into(), name: if mute { String::new() } else { a.name.chars().take(200).collect() }, rect: a.rect, enabled: a.is(state::SENSITIVE) || a.is(state::ENABLED), focused: a.is(state::FOCUSED),
        password: a.role == role::PASSWORD, value: a.value.clone(), state, automation_id: a.id.clone().filter(|_| !mute), opens: expands || a.is(state::HAS_POPUP),
    }
}
