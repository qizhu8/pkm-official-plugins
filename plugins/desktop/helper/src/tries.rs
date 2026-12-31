//! Trying out a program (core/survey.rs), one thing after the other: what is there to press, what is different after each, whether it is as
//! before again, and all of it in one picture. What is pressed is sent by `act` like every step; nothing here moves anything.

use crate::core::frame::{self, Bgra, Still};
use crate::core::report::lock;
use crate::core::survey::{self, Cell, Moved};
use crate::core::{ink, now_ms, pieces, policy, screens, Desktop, Element, Node, Rect};
use crate::Shared;
use base64::Engine;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};

/// What can be pressed, by its role in the list of elements.
const PRESSED: [&str; 13] = ["button", "split button", "menu item", "tab item", "check box", "radio button", "list item", "tree item", "hyperlink", "combo box", "tool bar", "slider", "spinner"];

pub struct Tries {
    region: Rect,
    scale: f64,
    start: Bgra,
    windows: HashSet<isize>,
    names: HashSet<(String, String)>,
    items: Vec<Rect>,
    cells: BTreeMap<usize, Cell>,
}

/// A button learned earlier, by what it looks like; and where it is now.
#[derive(Default)]
pub struct Marks {
    pub learned: Vec<(String, Vec<u8>)>,
    pub there: Vec<(String, Rect)>,
}

fn rect(r: Rect) -> Value {
    json!([r.x, r.y, r.width, r.height])
}

/// The program in front with all its windows: where, and at which scale.
fn front(shared: &Shared, desktop: &dyn Desktop) -> Result<(Rect, f64), String> {
    let f = desktop.front().ok_or("window-gone: no window is in front")?;
    let info = desktop.foreground();
    if !shared.may(&info) || policy::blind(info.pid) {
        return Err("not-allowed: the task may not use the window in front".into());
    }
    let monitors = desktop.monitors();
    let m = screens::of_window(&monitors, f.rect).ok_or("window-gone: it is on no screen")?;
    let r = m.bounds.intersect(f.area).filter(|r| r.width >= 60 && r.height >= 60).ok_or("window-gone: too little of it is on the screen")?;
    Ok((r, m.scale))
}

/// Once it stands still, at most two seconds. What is not the program's is black.
fn still(desktop: &mut dyn Desktop, r: Rect) -> Result<Bgra, String> {
    let (mut still, until) = (Still::default(), now_ms() + 2000);
    let mut shot = desktop.capture_until(r, 70, &mut |s| still.is(s) || now_ms() >= until)?;
    let all = desktop.pieces();
    let group = desktop.front().map(|f| pieces::group(&all, f.id)).unwrap_or_default();
    for b in pieces::foreign(r, &all, &group) {
        shot.black(Rect { x: b.x - r.x, y: b.y - r.y, ..b });
    }
    Ok(shot)
}

/// Tips say nothing about the program below them: there it is as it was.
fn without_tips(shot: &mut Bgra, at: Rect, start: &Bgra, region: Rect, all: &[pieces::Piece]) {
    for tip in all.iter().filter(|p| p.tip).filter_map(|p| p.rect.intersect(region)).filter_map(|r| r.intersect(at)) {
        for y in tip.y..tip.y + tip.height {
            let (to, from) = (((y - at.y) as usize * shot.width + (tip.x - at.x) as usize) * 4, ((y - region.y) as usize * start.width + (tip.x - region.x) as usize) * 4);
            let n = tip.width as usize * 4;
            shot.data[to..to + n].copy_from_slice(&start.data[from..from + n]);
        }
    }
}

fn free(shared: &Shared) -> Result<(), String> {
    let s = lock(&shared.session);
    if !s.active { Err("no session".into()) } else if s.paused { Err("busy: the user has the computer".into()) } else { Ok(()) }
}

fn named(nodes: &[Node]) -> HashSet<(String, String)> {
    nodes.iter().filter(|n| !n.element.name.trim().is_empty()).map(|n| (n.element.role.clone(), n.element.name.trim().to_string())).collect()
}

/// `{}`: how it is now, to come back to, and what there is to press: with its name where the program tells it, else what looks like a button.
pub fn begin(shared: &Shared) -> Result<Value, String> {
    free(shared)?;
    let mut desktop = lock(&shared.desktop);
    let (region, scale) = front(shared, desktop.as_ref())?;
    let start = still(desktop.as_mut(), region)?;
    let nodes = desktop.ui_tree(1500, 40).unwrap_or_default();
    let mut items: Vec<(Rect, Option<(String, String)>)> = nodes.iter().map(|n| &n.element)
        .filter(|e| PRESSED.contains(&e.role.as_str()) && e.role != "tool bar" && !e.name.trim().is_empty() && e.enabled && e.rect.width >= 6 && e.rect.height >= 6 && region.intersect(e.rect) == Some(e.rect))
        .map(|e| (e.rect, Some((e.role.clone(), e.name.trim().to_string())))).collect();
    for r in survey::buttons(&start, scale) {
        let r = Rect { x: r.x + region.x, y: r.y + region.y, ..r };
        if !items.iter().any(|(i, _)| i.contains(r.center()) || r.contains(i.center())) {
            items.push((r, None));
        }
    }
    items.truncate(60);
    let out: Vec<Value> = items.iter().enumerate().map(|(i, (r, name))| {
        let c = r.center();
        let look = survey::patch(&start, Rect { x: r.x - region.x, y: r.y - region.y, ..*r });
        json!({ "n": i + 1, "at": [c.x, c.y], "rect": rect(*r), "name": name.as_ref().map(|n| &n.1), "role": name.as_ref().map(|n| &n.0), "look": look.map(|p| base64::engine::general_purpose::STANDARD.encode(p)) })
    }).collect();
    let mut open = Bgra { width: start.width, height: start.height, data: start.data.clone() };
    crate::cover::hide(shared, desktop.as_ref(), &mut open, region, &nodes);
    let cells = items.iter().enumerate().filter_map(|(i, (r, _))| Some((i + 1, Cell { n: i + 1, icon: Some(open.crop(Rect { x: r.x - region.x, y: r.y - region.y, ..*r })?), came: None }))).collect();
    let windows = desktop.pieces().iter().map(|p| p.id).collect();
    let main = desktop.front().map(|f| f.main).and_then(|m| desktop.placed(m)).map_or(region, |p| p.rect);
    *lock(&shared.tries) = Some(Tries { region, scale, start, windows, names: named(&nodes), items: items.into_iter().map(|i| i.0).collect(), cells });
    let w = desktop.foreground();
    Ok(json!({ "app": w.app, "title": w.title, "region": rect(region), "window": rect(main), "scale": scale, "items": out,
        // Where the pointer changes nothing: the title.
        "rest": [region.x + region.width / 2, region.y + (6.0 * scale) as i32] }))
}

/// `{n, hover?, about?}`: what is different from the start. `n`: its number on the sheet; `about`: the point a change went out from.
pub fn after(shared: &Shared, p: &Value) -> Result<Value, String> {
    free(shared)?;
    let mut held = lock(&shared.tries);
    let t = held.as_mut().ok_or("nothing was begun")?;
    let mut desktop = lock(&shared.desktop);
    let whole = desktop.monitors().iter().map(|m| m.bounds).find(|b| b.contains(t.region.center())).unwrap_or(t.region);
    let grown = desktop.front().map_or(t.region, |f| f.area.union(t.region)).intersect(whole).unwrap_or(t.region);
    let shot = still(desktop.as_mut(), grown)?;
    let inside = |r: Rect| Rect { x: r.x - grown.x, y: r.y - grown.y, ..r };
    let mut now = shot.crop(inside(t.region)).ok_or("the window left the screen")?;
    let all = desktop.pieces();
    without_tips(&mut now, t.region, &t.start, t.region, &all);
    let group = desktop.front().map(|f| pieces::group(&all, f.id)).unwrap_or_default();
    let new: Vec<_> = group.iter().filter(|w| !t.windows.contains(&w.id) && w.rect.intersect(whole).is_some()).copied().collect();
    let nodes = desktop.ui_tree(1500, 40).unwrap_or_default();
    let tip = nodes.iter().map(|n| &n.element).filter(|e| e.role == "tool tip" && !t.names.contains(&(e.role.clone(), e.name.trim().to_string()))).map(|e| e.name.trim().to_string()).find(|n| !n.is_empty())
        .or_else(|| new.iter().filter(|w| w.tip).map(|w| desktop.text_of(w.id)).find(|s| !s.trim().is_empty()));
    let came: Vec<_> = new.iter().filter(|w| !w.tip).collect();
    let mut more: Vec<String> = named(&nodes).difference(&t.names).filter(|(r, _)| r != "tool tip" && r != "window").map(|(r, n)| format!("{r} “{}”", n.chars().take(60).collect::<String>())).collect();
    more.sort();
    let (places, part) = survey::different(&t.start, &now);
    let n = p["n"].as_u64().unwrap_or(0) as usize;
    let mut out = json!({ "part": (part * 1000.0).round() / 1000.0, "tip": tip });
    if !more.is_empty() {
        out["new"] = json!(more.into_iter().take(30).collect::<Vec<_>>());
    }
    // Where to look: the window that came, else the largest place that is different.
    let place = if let Some(w) = came.first() {
        out["what"] = json!(if w.titled { "dialog" } else { "popup" });
        if w.titled {
            out["title"] = json!(desktop.text_of(w.id));
        }
        came.iter().map(|w| w.rect).reduce(|a, b| a.union(b))
    } else if let Some(r) = places.first().filter(|_| part >= 0.0015) {
        let (wide, high) = (r.width as f64 / t.region.width as f64, r.height as f64 / t.region.height as f64);
        let c = r.center();
        let side = |across: bool| if across { if c.x * 2 < t.region.width { "left" } else { "right" } } else if c.y * 2 < t.region.height { "top" } else { "bottom" };
        out["what"] = json!(if part < 0.02 { "small" } else if high > 0.5 && wide < 0.5 { "panel" } else if wide > 0.6 && high < 0.35 { "strip" } else { "view" });
        if out["what"] == "panel" || out["what"] == "strip" {
            out["side"] = json!(side(out["what"] == "panel"));
        }
        Some(Rect { x: r.x + t.region.x, y: r.y + t.region.y, ..*r })
    } else {
        out["what"] = json!("nothing");
        None
    };
    if let Some(r) = place {
        out["place"] = rect(r);
    }
    if p["moved"] == true && came.is_empty() {
        let view = places.first().copied().unwrap_or(Rect { x: 0, y: 0, width: t.region.width, height: t.region.height });
        let about = p["about"].as_array().and_then(|a| Some((a.first()?.as_i64()? as i32 - t.region.x - view.x, a.get(1)?.as_i64()? as i32 - t.region.y - view.y)));
        out["moved"] = match t.start.crop(view).zip(now.crop(view)).map(|(a, b)| survey::moved(&a, &b, about)) {
            Some(Moved::No) | None => json!({ "how": "no" }),
            Some(Moved::Shifted(x, y)) => json!({ "how": "shifted", "by": [x, y] }),
            Some(Moved::Zoomed(f)) => json!({ "how": "zoomed", "times": f }),
            Some(Moved::Turned(d)) => json!({ "how": "turned-flat", "degrees": d }),
            Some(Moved::Otherwise) => json!({ "how": "otherwise" }),
        };
    }
    // Of a hover only what has no words is for the sheet.
    if n > 0 && (p["hover"] != true || tip_seen(&new) && out["tip"].is_null()) {
        let mut shot = shot;
        crate::cover::hide(shared, desktop.as_ref(), &mut shot, grown, &nodes);
        if let Some(part) = place.or_else(|| new.first().map(|w| w.rect)).and_then(|r| grown.intersect(r)).and_then(|r| shot.crop(inside(r))) {
            t.cells.entry(n).or_insert(Cell { n, icon: None, came: None }).came = Some(part);
        }
    }
    Ok(out)
}
fn tip_seen(new: &[pieces::Piece]) -> bool {
    !new.is_empty()
}

/// `{was, keep?}`: whether it is as at the start again; `was`: how much was different. A switch that stays on is a small difference, and still one.
/// `keep`: how it is now counts as the start from here on, when only little of it is different.
pub fn back(shared: &Shared, p: &Value) -> Result<Value, String> {
    free(shared)?;
    let mut held = lock(&shared.tries);
    let t = held.as_mut().ok_or("nothing was begun")?;
    let mut desktop = lock(&shared.desktop);
    let mut now = still(desktop.as_mut(), t.region)?;
    let all = desktop.pieces();
    without_tips(&mut now, t.region, &t.start, t.region, &all);
    let left = desktop.front().map(|f| pieces::group(&all, f.id)).unwrap_or_default().iter().filter(|w| !t.windows.contains(&w.id) && !w.tip).count();
    let (_, part) = survey::different(&t.start, &now);
    // The pointer is somewhere else now, and what it is over looks a little different.
    let same = left == 0 && part < p["was"].as_f64().map_or(0.008, |w| (w / 2.0).clamp(0.0015, 0.008));
    let kept = !same && p["keep"] == true && left == 0 && part < 0.008;
    if kept {
        t.start = now;
    }
    Ok(json!({ "same": same, "kept": kept, "part": (part * 1000.0).round() / 1000.0, "windows": left }))
}

/// `{only?, to?}`: the results so far in one picture; as a file, or in the answer.
pub fn sheet(shared: &Shared, p: &Value) -> Result<Value, String> {
    let held = lock(&shared.tries);
    let t = held.as_ref().ok_or("nothing was begun")?;
    let only: Option<Vec<usize>> = p["only"].as_array().map(|a| a.iter().filter_map(|v| v.as_u64().map(|n| n as usize)).collect());
    let cells: Vec<Cell> = t.cells.values().filter(|c| only.as_ref().is_none_or(|o| o.contains(&c.n))).map(|c| Cell { n: c.n, icon: c.icon.clone(), came: c.came.clone().filter(|_| p["icons"] != true) }).collect();
    if cells.is_empty() {
        return Ok(json!({ "cells": 0 }));
    }
    let s = survey::sheet(&cells);
    let mut out = json!({ "cells": cells.len(), "width": s.width, "height": s.height, "items": t.items.len(), "scale": t.scale });
    let jpeg = frame::encode_jpeg(&s, 80)?;
    if let Some(to) = p["to"].as_str() {
        std::fs::write(to, jpeg).map_err(|e| format!("the picture could not be written: {e}"))?;
        out["path"] = json!(to);
    } else {
        out["image"] = json!(base64::engine::general_purpose::STANDARD.encode(jpeg));
    }
    Ok(out)
}

/// `{marks: [{name, look}]}`: buttons learned earlier. From now on they are in the list of elements wherever they are seen.
pub fn learn(shared: &Shared, p: &Value) -> Value {
    let learned: Vec<(String, Vec<u8>)> = p["marks"].as_array().into_iter().flatten().take(120).filter_map(|m| {
        let look = base64::engine::general_purpose::STANDARD.decode(m["look"].as_str()?).ok().filter(|l| l.len() == survey::PATCH * survey::PATCH)?;
        Some((m["name"].as_str()?.chars().take(80).collect(), look))
    }).collect();
    let n = learned.len();
    *lock(&shared.marks) = Marks { learned, there: Vec::new() };
    json!({ "marks": n })
}

/// `{paths}`: pictures of the plugin's own folder into the clipboard, one below the other.
pub fn copy(shared: &Shared, p: &Value) -> Result<Value, String> {
    let all = p["paths"].as_array().into_iter().flatten().filter_map(|v| v.as_str()).map(|at| std::fs::read(at).map_err(|e| e.to_string()).and_then(|j| ink::Picture::read(&j))).collect::<Result<Vec<_>, _>>()?;
    let picture = ink::Picture::below(&all);
    lock(&shared.desktop).copy_picture(&picture.dib())?;
    Ok(json!({ "copied": all.len(), "width": picture.width, "height": picture.height }))
}

/// `{}`: the tip that is there now, of the program in front.
pub fn tip(shared: &Shared) -> Result<Value, String> {
    free(shared)?;
    let desktop = lock(&shared.desktop);
    let all = desktop.pieces();
    let group = desktop.front().map(|f| pieces::group(&all, f.id)).unwrap_or_default();
    // What the tip's window itself has in it; the title of such a window is often only the program's name.
    let ids: Vec<isize> = group.iter().filter(|p| p.tip).map(|p| p.id).collect();
    let said = |all: Vec<crate::core::Node>| all.into_iter().map(|n| n.element).filter(|e| matches!(e.role.as_str(), "tool tip" | "text" | "document" | "window" | "pane")).map(|e| e.name).filter(|n| !n.trim().is_empty()).max_by_key(|n| n.chars().count());
    let text = Some(&ids).filter(|i| !i.is_empty()).and_then(|i| said(desktop.tree_in(i, 60, 12)))
        .or_else(|| desktop.ui_tree(1500, 40).unwrap_or_default().into_iter().map(|n| n.element).filter(|e| e.role == "tool tip").map(|e| e.name).find(|n| !n.trim().is_empty()))
        .or_else(|| ids.iter().map(|id| desktop.text_of(*id)).find(|t| !t.trim().is_empty()));
    Ok(json!({ "tip": text.map(|t| t.trim().to_string()) }))
}

/// Where the learned buttons are in this picture of `area`; none where the program itself names something.
pub fn seen(shared: &Shared, shot: &Bgra, area: Rect, scale: f64) {
    let mut marks = lock(&shared.marks);
    if marks.learned.is_empty() {
        return;
    }
    let looks: Vec<Vec<u8>> = marks.learned.iter().map(|m| m.1.clone()).collect();
    marks.there = survey::find(shot, scale, &looks).into_iter().zip(&marks.learned).filter_map(|(r, (name, _))| r.map(|r| (name.clone(), Rect { x: r.x + area.x, y: r.y + area.y, ..r }))).collect();
}
pub fn nodes(shared: &Shared, named: &[Node]) -> Vec<Element> {
    lock(&shared.marks).there.iter().filter(|(_, r)| !named.iter().any(|n| !n.element.name.trim().is_empty() && PRESSED.contains(&n.element.role.as_str()) && n.element.rect.contains(r.center()) && n.element.rect.width < r.width * 3))
        .map(|(name, r)| Element { role: "button".into(), name: name.clone(), rect: *r, enabled: true, ..Default::default() }).collect()
}
/// The learned button at a place, when the program does not say what is there.
pub fn at(shared: &Shared, p: crate::core::Point) -> Option<Element> {
    lock(&shared.marks).there.iter().find(|(_, r)| r.contains(p)).map(|(name, r)| Element { role: "button".into(), name: name.clone(), rect: *r, enabled: true, ..Default::default() })
}
