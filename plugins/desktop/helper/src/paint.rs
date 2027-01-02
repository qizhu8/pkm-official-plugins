//! Drawing in the window of a task: a picture is taken in, the paper is found, it is drawn with the tools the caller knows of (core/paint.rs), compared and
//! repaired. Every answer comes from the screen; a program is never asked what arrived.

use crate::core::art::{self, Pic};
use crate::core::engine::Pace;
use crate::core::frame::{encode_jpeg, Rgb};
use crate::core::guard::Stop;
use crate::core::hands::{sends, End, May};
use crate::core::ink::Picture;
use crate::core::paint::{self, of_screen, Click, Painting, Studio, Tools};
use crate::core::report::{self, lock};
use crate::core::{easel::Ink, faults, now_ms, paper, parts, regions, Desktop, Point, Rect};
use crate::Shared;
use base64::Engine;
use serde_json::{json, Value};
use std::sync::atomic::Ordering;
use std::sync::Arc;

/// So many are kept in memory; the oldest goes first. The original and four ways of drawing it, each in two rounds, are nine.
const KEPT: usize = 10;
/// Larger ones only cost time: no paper on a screen shows more.
const LARGE: usize = 2000;

#[derive(Default)]
pub struct Pictures {
    /// What was on the paper at the last look, where that was, and the whole paper.
    paper: Option<(Pic, Rect, Rect)>,
    /// PKM asked for an end at the next stroke.
    stop: bool,
    /// On which paper was tried how it takes strokes, and what came of it.
    takes: Option<(Rect, paint::Takes)>,
    drawing: bool,
    n: u64,
    all: Vec<(u64, Pic)>,
}
impl Pictures {
    fn keep(&mut self, p: Pic) -> Value {
        self.n += 1;
        if self.all.len() >= KEPT {
            self.all.remove(0);
        }
        let by = LARGE as f64 / p.w.max(p.h) as f64;
        let p = if by < 1.0 { p.scaled((p.w as f64 * by) as usize, (p.h as f64 * by) as usize) } else { p };
        let r = json!({ "picture": self.n, "width": p.w, "height": p.h });
        self.all.push((self.n, p));
        r
    }
    fn of(&self, id: &Value) -> Result<Pic, String> {
        self.all.iter().find(|p| Some(p.0) == id.as_u64()).map(|p| p.1.clone()).ok_or("this picture is not there any more: read it again".into())
    }
}

fn png(bytes: &[u8]) -> Result<Pic, String> {
    let bad = |e: String| format!("the picture cannot be read: {e}");
    let mut d = png::Decoder::new(std::io::Cursor::new(bytes));
    d.set_transformations(png::Transformations::normalize_to_color8());
    let mut r = d.read_info().map_err(|e| bad(e.to_string()))?;
    if r.info().width as u64 * r.info().height as u64 > 100_000_000 {
        return Err("the picture is too large".into());
    }
    let mut buf = vec![0; r.output_buffer_size()];
    let i = r.next_frame(&mut buf).map_err(|e| bad(e.to_string()))?;
    let n = i.color_type.samples();
    // What can be seen through lies on white paper.
    let on = |c: u8, a: u8| ((c as u32 * a as u32 + 255 * (255 - a as u32)) / 255) as u8;
    let px = buf[..i.buffer_size()].chunks(n).map(|c| match n { 1 => [c[0]; 3], 2 => [on(c[0], c[1]); 3], 3 => [c[0], c[1], c[2]], _ => [on(c[0], c[3]), on(c[1], c[3]), on(c[2], c[3])] }).collect();
    Ok(Pic::new(i.width as usize, i.height as usize, px))
}

/// A picture as the clipboard has it: a header, sometimes masks or colours, then rows of pixels, mostly from below.
fn dib(b: &[u8]) -> Result<Pic, String> {
    let bad = || "the picture in the clipboard cannot be read".to_string();
    let n = |at: usize| b.get(at..at + 4).map(|x| i32::from_le_bytes([x[0], x[1], x[2], x[3]])).ok_or_else(bad);
    let (head, w, h, kind) = (n(0)? as usize, n(4)?, n(8)?, n(16)?);
    let bits = b.get(14..16).map(|x| u16::from_le_bytes([x[0], x[1]])).ok_or_else(bad)? as usize;
    if !(40..=200).contains(&head) || !matches!(bits, 24 | 32) || !matches!(kind, 0 | 3) || !(1..=20_000).contains(&w) || !(1..=20_000).contains(&h.abs()) || w as i64 * h.abs() as i64 > 100_000_000 {
        return Err(bad());
    }
    let (w, high) = (w as usize, h.unsigned_abs() as usize);
    // Masks stand behind the old header only; colours behind either, when it says so.
    let start = head + if kind == 3 && head == 40 { 12 } else { 0 } + (n(32)?.max(0) as usize).min(256) * 4;
    let (each, row) = (bits / 8, (w * bits).div_ceil(32) * 4);
    let data = b.get(start..start + row * high).ok_or_else(bad)?;
    let mut px = Vec::with_capacity(w * high);
    for y in 0..high {
        let from = if h > 0 { high - 1 - y } else { y } * row;
        px.extend(data[from..from + w * each].chunks_exact(each).map(|c| [c[2], c[1], c[0]]));
    }
    Ok(Pic::new(w, high, px))
}

fn rect(v: &Value) -> Option<Rect> {
    let n = |i: usize| v[i].as_i64().map(|n| n as i32);
    Some(Rect { x: n(0)?, y: n(1)?, width: n(2)?, height: n(3)? }).filter(|r| r.width > 0 && r.height > 0)
}

/// `{path}` (png or jpeg), `{data}` (base64 of one), `{region}` of the screen, or `{clipboard: true}`. `save`: where it is written, as a png.
pub fn read(shared: &Shared, p: &Value) -> Result<Value, String> {
    let pic = if let Some(r) = rect(&p["region"]) {
        of_screen(&lock(&shared.desktop).capture(r)?)
    } else if !p["kept"].is_null() {
        lock(&shared.pictures).of(&p["kept"])?
    } else if p["clipboard"] == true {
        dib(&lock(&shared.desktop).clipboard_picture().ok_or("no picture is in the clipboard")?)?
    } else {
        let bytes = match (p["path"].as_str(), p["data"].as_str()) {
            (Some(path), _) => std::fs::read(path).map_err(|e| format!("the picture cannot be read: {e}"))?,
            (_, Some(d)) => base64::engine::general_purpose::STANDARD.decode(d).map_err(|e| format!("the picture cannot be read: {e}"))?,
            _ => return Err("which picture: path, data or region?".into()),
        };
        if bytes.starts_with(b"\x89PNG") { png(&bytes)? } else { let j = Picture::read(&bytes)?; Pic::new(j.width as usize, j.height as usize, j.rgb.chunks(3).map(|c| [c[0], c[1], c[2]]).collect()) }
    };
    if pic.w < 16 || pic.h < 16 {
        return Err("the picture is too small to be drawn".into());
    }
    if let Some(to) = p["save"].as_str() {
        let mut out = Vec::new();
        let mut e = png::Encoder::new(&mut out, pic.w as u32, pic.h as u32);
        e.set_color(png::ColorType::Rgb);
        e.set_depth(png::BitDepth::Eight);
        e.write_header().and_then(|mut w| w.write_image_data(pic.px.as_flattened())).map_err(|e| e.to_string())?;
        let at = if p["new"] == true { writes_new(to, &out)? } else { std::fs::write(to, &out).map(|()| to.to_string()).map_err(|e| format!("the picture cannot be written: {e}"))? };
        // What is in the file now, not what was meant to be.
        let there = std::fs::read(&at).map_err(|e| e.to_string()).and_then(|b| self::png(&b))?;
        if (there.w, there.h) != (pic.w, pic.h) || there.px != pic.px {
            return Err("the picture in the file is not the one that was written".into());
        }
        let mut r = lock(&shared.pictures).keep(pic);
        r["file"] = json!(at);
        return Ok(r);
    }
    Ok(lock(&shared.pictures).keep(pic))
}

/// Never over a file that is there: "sketch.png", else "sketch (2).png". Where it is.
fn writes_new(to: &str, bytes: &[u8]) -> Result<String, String> {
    use std::io::Write;
    let path = std::path::Path::new(to);
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("this folder cannot be made: {e}"))?;
    }
    let (name, kind) = (path.file_stem().unwrap_or_default().to_string_lossy(), path.extension().unwrap_or_default().to_string_lossy());
    for n in 1..100 {
        let at = if n == 1 { path.to_path_buf() } else { path.with_file_name(format!("{name} ({n}).{kind}")) };
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&at) {
            Ok(mut f) => return f.write_all(bytes).map(|()| at.to_string_lossy().into_owned()).map_err(|e| format!("the picture cannot be written: {e}")),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(format!("the picture cannot be written: {e}")),
        }
    }
    Err("there are too many files of this name already".into())
}

/// The paper in the window in front: where it is, its colour, and the window. `on`: something was drawn on it, and an even part of a drawing looks like
/// paper itself: it is where that drawing is, else where it was in this window (`known`: x, y, width, height in the window, and the window's size).
pub fn canvas(shared: &Shared, p: &Value) -> Result<Value, String> {
    // First what lies over the window: else the part of it that is seen would be taken for the paper, and hidden colours for none.
    if let Some(over) = (p["over"] == true).then(|| over(shared)).flatten() { return Ok(json!({ "over": over })); }
    if p["on"] == true {
        let here = moved(shared).ok();
        let desktop = lock(&shared.desktop);
        let front = desktop.front().ok_or("no window is in front")?;
        let k: Vec<i32> = p["known"].as_array().into_iter().flatten().filter_map(|n| n.as_i64().map(|n| n as i32)).collect();
        let known = (k.len() == 6 && k[4] == front.rect.width && k[5] == front.rect.height).then(|| Rect { x: front.rect.x + k[0], y: front.rect.y + k[1], width: k[2], height: k[3] });
        if let Some(r) = here.map(|h| h.0).or(known) {
            return Ok(json!({ "canvas": [r.x, r.y, r.width, r.height], "window": front.id, "app": desktop.foreground().app, "at": [front.rect.x, front.rect.y, front.rect.width, front.rect.height] }));
        }
    }
    let mut desktop = lock(&shared.desktop);
    let front = desktop.front().ok_or("no window is in front")?;
    let info = desktop.foreground();
    let b = desktop.capture(front.rect)?;
    let (r, colour) = paper::find(&b).ok_or("no paper is seen in this window")?;
    // How much of it is not bare, in thousandths.
    let other = (r.y..r.y + r.height).step_by(2).flat_map(|y| (r.x..r.x + r.width).step_by(2).map(move |x| (y as usize * b.width + x as usize) * 4)).filter(|i| (0..3).any(|c| b.data[i + c].abs_diff(colour[2 - c]) > 24)).count();
    Ok(json!({ "used": other * 4000 / (r.width * r.height).max(1) as usize, "canvas": [front.rect.x + r.x, front.rect.y + r.y, r.width, r.height], "colour": colour, "window": front.id, "app": info.app, "at": [front.rect.x, front.rect.y, front.rect.width, front.rect.height] }))
}

/// `{windows: [ids]}`: side by side, without a gap and without one over another (core/parts.rs). `of`: only whether this one would fit there with so many.
pub fn tile(shared: &Shared, p: &Value) -> Result<Value, String> {
    let ids: Vec<isize> = p["windows"].as_array().into_iter().flatten().filter_map(|w| w.as_i64().map(|w| w as isize)).collect();
    let mut desktop = lock(&shared.desktop);
    // Before the others are opened: whether so many of them have room.
    if let (Some(n), [one]) = (p["of"].as_u64(), ids.as_slice()) { 
        return parts::fits(desktop.as_mut(), *one, n.clamp(1, 9) as usize, &|d, at| {
            // It draws itself anew at that size; a palette may have no room any more.
            (0..5).any(|_| { std::thread::sleep(std::time::Duration::from_millis(200)); d.capture(at).ok().and_then(|b| Some(!paper::palette(&b, paper::find(&b)?.0).is_empty())).unwrap_or(false) })
        });
    }
    parts::tile(desktop.as_mut(), &ids)
}
/// `{window}`: its paper and its colours, wherever it stands.
pub fn sheet(shared: &Shared, p: &Value) -> Result<Value, String> {
    let id = p["window"].as_i64().ok_or("which window?")? as isize;
    let mut desktop = lock(&shared.desktop);
    let at = desktop.placed(id).ok_or("this window is gone")?.rect;
    let b = desktop.capture(at)?;
    let (r, colour) = paper::find(&b).ok_or("no paper is seen in this window")?;
    let all = paper::palette(&b, r);
    Ok(json!({ "window": id, "canvas": [at.x + r.x, at.y + r.y, r.width, r.height], "colour": colour, "at": [at.x, at.y, at.width, at.height],
        "colours": all.iter().map(|(rgb, r)| { let m = r.center(); json!({ "rgb": rgb, "clicks": [[at.x + m.x, at.y + m.y]] }) }).collect::<Vec<_>>() }))
}

/// Where the paper is after the window rearranged itself, by what was drawn on it already.
pub fn again(shared: &Shared) -> Result<Value, String> {
    let (c, by) = moved(shared)?;
    Ok(json!({ "canvas": [c.x, c.y, c.width, c.height], "moved": by }))
}
fn moved(shared: &Shared) -> Result<(Rect, [i32; 2]), String> {
    let (was, at, c) = lock(&shared.pictures).paper.clone().ok_or("nothing was drawn yet")?;
    let mut desktop = lock(&shared.desktop);
    let w = desktop.front().ok_or("no window is in front")?.rect;
    let b = of_screen(&desktop.capture(w)?);
    let (dx, dy) = paint::moved(&was, &b, (at.x - w.x, at.y - w.y), 240).ok_or("the drawing is not in this window any more")?;
    Ok((Rect { x: c.x + dx, y: c.y + dy, ..c }, [dx, dy]))
}

/// One he gave, for whoever goes on with it.
pub fn keep(shared: &Shared, pic: Pic) -> Value { lock(&shared.pictures).keep(pic)["picture"].clone() }
/// The program whose window lies over a good part of the one in front, as one that always stays on top does; PKM's own windows make way by themselves.
fn over(shared: &Shared) -> Option<String> {
    let desktop = lock(&shared.desktop);
    let (front, me) = (desktop.front()?, std::process::id());
    let (wide, high) = (24, 14);
    let mut by: std::collections::HashMap<isize, usize> = Default::default();
    for k in 0..wide * high {
        let p = Point { x: front.rect.x + front.rect.width * (2 * (k % wide) + 1) / (2 * wide), y: front.rect.y + front.rect.height * (2 * (k / wide) + 1) / (2 * high) };
        let w = desktop.root_at(p);
        if w != 0 && w != front.id && !shared.overlay.hit(p) { *by.entry(w).or_default() += 1; }
    }
    let app = desktop.foreground().app;
    by.into_iter().filter(|(_, n)| n * 33 > (wide * high) as usize).filter_map(|(w, n)| Some((n, desktop.info_of(w)?))).filter(|(_, i)| i.pid != me && i.app != app).max_by_key(|x| x.0).map(|(_, i)| if i.title.is_empty() { i.app } else { i.title })
}
/// The picture that is in the clipboard, when there is one.
#[cfg(windows)]
pub fn copied(shared: &Shared) -> Option<Pic> { dib(&lock(&shared.desktop).clipboard_picture()?).ok() }
/// `{picture?, edge?}`: one that was taken in, or what was on the paper at the last look, to be kept for the user.
pub fn jpeg(shared: &Shared, p: &Value) -> Result<Value, String> {
    let pic = { let all = lock(&shared.pictures); if p["picture"].is_null() { all.paper.as_ref().map(|k| k.0.clone()).ok_or("nothing was drawn yet")? } else { all.of(&p["picture"])? } };
    let by = p["edge"].as_u64().unwrap_or(1000).clamp(64, LARGE as u64) as f64 / pic.w.max(pic.h) as f64;
    let pic = if by < 1.0 { pic.scaled(((pic.w as f64 * by) as usize).max(1), ((pic.h as f64 * by) as usize).max(1)) } else { pic };
    let data = encode_jpeg(&Rgb { width: pic.w, height: pic.h, data: pic.px.as_flattened().to_vec() }, 85)?;
    Ok(json!({ "image": base64::engine::general_purpose::STANDARD.encode(data), "width": pic.w, "height": pic.h }))
}

/// `{canvas}`: the colours this program offers, found by looking at its window.
pub fn tools(shared: &Shared, p: &Value) -> Result<Value, String> {
    let c = rect(&p["canvas"]).ok_or("where is the paper?")?;
    let mut desktop = lock(&shared.desktop);
    let w = desktop.front().ok_or("no window is in front")?.rect;
    let b = desktop.capture(w)?;
    let all = paper::palette(&b, Rect { x: c.x - w.x, y: c.y - w.y, ..c });
    Ok(json!({ "colours": all.iter().map(|(rgb, r)| { let m = r.center(); json!({ "rgb": rgb, "clicks": [[w.x + m.x, w.y + m.y]] }) }).collect::<Vec<_>>() }))
}

fn colours_of(v: &Value) -> Vec<[u8; 3]> { v.as_array().into_iter().flatten().map(|c| [0, 1, 2].map(|k| c[k].as_u64().unwrap_or(0).min(255) as u8)).collect() }
/// `{picture, canvas, colours, most}`: the colours this picture needs beside those that are there, the most needed first, and in the place of which one.
/// `regions`: for a drawing region by region (core/regions.rs), in the order in which they are painted.
pub fn own(shared: &Shared, p: &Value) -> Result<Value, String> {
    let pic = lock(&shared.pictures).of(&p["picture"])?;
    let have = colours_of(&p["colours"]);
    if p["regions"] == true {
        let at = fitted(&pic, rect(&p["canvas"]).ok_or("where is the paper?")?);
        let want = regions::Want::new(&pic.scaled(at.width as usize, at.height as usize));
        let (all, spare) = regions::in_order(&want, &have, regions::colours(&want, &have, p["most"].as_u64().unwrap_or(10).min(60) as usize));
        return Ok(json!({ "own": all.iter().enumerate().map(|(i, c)| json!({ "rgb": c, "instead": spare.get(i % have.len().max(1)) })).collect::<Vec<_>>() }));
    }
    let all = art::own(&pic, &have, p["most"].as_u64().unwrap_or(12) as usize);
    Ok(json!({ "own": all.iter().map(|(at, c)| json!({ "rgb": c, "instead": at })).collect::<Vec<_>>() }))
}

/// Where the picture goes on this paper: as large as it fits, in the middle.
fn fitted(pic: &Pic, c: Rect) -> Rect {
    let by = (c.width as f64 / pic.w as f64).min(c.height as f64 / pic.h as f64);
    let (w, h) = ((pic.w as f64 * by) as i32, (pic.h as f64 * by) as i32);
    Rect { x: c.x + (c.width - w) / 2, y: c.y + (c.height - h) / 2, width: w.max(1), height: h.max(1) }
}

/// The tools of a program, as the caller knows them: from its user manual.
struct Known(Tools, Option<paint::Takes>, Vec<[u8; 3]>, bool);
impl Known {
    fn read(v: &Value) -> Result<Known, String> {
        let clicks = |v: &Value| v.as_array().into_iter().flatten().filter_map(|c| Some(Click { at: Point { x: c[0].as_i64()? as i32, y: c[1].as_i64()? as i32 }, wait: c[2].as_u64().unwrap_or(0).min(3000) })).collect::<Vec<_>>();
        let n = |v: &Value| v.as_u64().unwrap_or(0).min(255) as u8;
        let colours: Vec<_> = v["colours"].as_array().into_iter().flatten().map(|c| ([n(&c["rgb"][0]), n(&c["rgb"][1]), n(&c["rgb"][2])], clicks(&c["clicks"]))).collect();
        let pens: Vec<_> = v["pens"].as_array().into_iter().flatten().map(|c| (c["width"].as_i64().unwrap_or(0).clamp(0, 400) as i32, clicks(&c["clicks"]))).collect();
        if colours.is_empty() {
            return Err("which colours does this program have?".into());
        }
        // Without a pen: the one it holds now, measured on the paper.
        let pens = if pens.is_empty() { vec![(0, Vec::new())] } else { pens };
        Ok(Known(Tools { colours, pens, fill: v["fill"].is_array().then(|| clicks(&v["fill"])), ink: Ink::Flat }, None, Vec::new(), false))
    }
}
impl Studio for Known {
    fn knows(&mut self, t: &Tools) {
        self.0 = t.clone();
    }
    fn takes(&self) -> Option<paint::Takes> {
        self.1
    }
    fn took(&mut self, t: paint::Takes) {
        self.1 = Some(t);
    }
    fn later(&self) -> Vec<[u8; 3]> {
        self.2.clone()
    }
    fn rims(&self) -> bool {
        self.3
    }
    fn has(&self) -> Option<Tools> {
        Some(self.0.clone())
    }
    fn tools(&mut self, _: &mut dyn Desktop, _: &[[u8; 3]], _: &[i32], _: Ink) -> Result<Tools, String> {
        Ok(self.0.clone())
    }
}

/// `{picture, canvas, way, seconds, tools, goesOn?, parts?}` (`parts`: core/parts.rs, instead of one way for all of it); a pen without a width is measured first: on a thread of its own; the user can take the mouse at any moment. `goesOn`: what is there stays, and only
/// what is still missing is drawn.
pub fn draw(shared: Arc<Shared>, id: Value, p: Value) {
    if !lock(&shared.session).active || shared.busy.swap(true, Ordering::SeqCst) {
        shared.emit(json!({ "id": id, "ok": false, "error": "busy, or no session" }));
        return;
    }
    std::thread::spawn(move || {
        let reply = report::guard(|| draws(&shared, &p));
        if !matches!(reply, Ok(Ok(_))) {
            shared.release_held();
        }
        shared.busy.store(false, Ordering::SeqCst);
        shared.emit(match reply {
            Ok(Ok(result)) => json!({ "id": id, "ok": true, "result": result }),
            Ok(Err(e)) => json!({ "id": id, "ok": false, "error": e }),
            Err(e) => json!({ "id": id, "ok": false, "error": format!("internal error in the desktop helper: {e}") }),
        });
    });
}
fn draws(shared: &Shared, p: &Value) -> Result<Value, String> {
    let pic = lock(&shared.pictures).of(&p["picture"])?;
    let canvas = rect(&p["canvas"]).ok_or("where is the paper?")?;
    let at = fitted(&pic, canvas);
    let pic = pic.scaled(at.width as usize, at.height as usize);
    let mut studio = Known::read(&p["tools"])?;
    studio.2 = colours_of(&p["later"]);
    studio.3 = at.x - canvas.x < 6 || at.y - canvas.y < 6;
    let may = { let s = lock(&shared.session); May { blocked: s.blocked.clone(), allowed: s.allowed.clone(), only: s.only.clone() } };
    let act = |d: &mut dyn Desktop, a: &[Value], pace: Pace| sends(d, a, pace, &may, &shared.interrupt, &|ms| std::thread::sleep(std::time::Duration::from_millis(ms)), &Shared::exactly);
    // On the paper on which it was tried it need not be tried again: what stands there stays.
    if p["goesOn"] == true { studio.1 = lock(&shared.pictures).takes.filter(|t| t.0 == canvas).map(|t| t.1); }
    { let mut p = lock(&shared.pictures); (p.stop, p.drawing) = (false, true); }
    // PKM's own list stands at the edge of the screen, and a large paper reaches under it: it goes to a place where nothing is drawn, before the first stroke.
    let edge = |k: i32, of: i32, from: i32, long: i32| from + (long - 1) * k / of;
    shared.overlay.make_way(&(0..=6).flat_map(|i| { let y = edge(i, 6, at.y, at.height); let (a, b) = (Point { x: at.x, y }, Point { x: edge(1, 1, at.x, at.width), y }); if i % 2 == 0 { [a, b] } else { [b, a] } }).collect::<Vec<_>>());
    let mut desktop = lock(&shared.desktop);
    let way = p["way"].as_str().unwrap_or("dots");
    let parts: Vec<_> = p["parts"].as_array().into_iter().flatten().filter_map(|v| {
        let mut part = parts::Part::read(v, p["seconds"].as_u64().unwrap_or(30))?;
        // In a window of its own, with the tools of that window.
        if let (Some(window), Some(paper)) = (v["window"].as_i64(), rect(&v["canvas"])) { part.sheet = Some(parts::Sheet { window: window as isize, at: fitted(&pic, paper), tools: Known::read(&v["tools"]).ok()?.0 }); }
        Some(part)
    }).collect();
    if !parts.is_empty() {
        let act = |d: &mut dyn Desktop, a: &[Value], pace: Pace| sends(d, a, pace, &may, &shared.interrupt, &|ms| std::thread::sleep(std::time::Duration::from_millis(ms)), &Shared::exactly);
        let homes: Vec<Option<Rect>> = parts.iter().map(|s| desktop.placed(s.sheet.as_ref()?.window).map(|p| p.rect)).collect();
        let room = parts::Room { act: &act, sleep: &|ms| std::thread::sleep(std::time::Duration::from_millis(ms)), now: &now_ms, seed: p["seed"].as_u64().unwrap_or(1), at };
        let done = studio.has().ok_or(End::Broken("which tools does this program have?".into())).and_then(|has| parts::draws(desktop.as_mut(), &room, &has, &pic, &parts, p["goesOn"] == true, &|_, v| shared.emit(json!({ "event": "part", "of": v }))));
        let seen = desktop.capture(at).ok().map(|b| of_screen(&b));
        // What became of each in a window of its own, to be shown beside the picture.
        let done = done.map(|mut r| {
            for (i, s) in parts.iter().enumerate().filter_map(|(i, s)| Some((i, s.sheet.as_ref()?))) {
                let to = homes[i].zip(desktop.placed(s.window)).map_or((0, 0), |(was, is)| (is.rect.x - was.x, is.rect.y - was.y));
                if let Ok(b) = desktop.capture(Rect { x: s.at.x + to.0, y: s.at.y + to.1, ..s.at }) { r["parts"][i]["picture"] = lock(&shared.pictures).keep(of_screen(&b))["picture"].clone(); }
            }
            r
        });
        drop(desktop);
        return ends(shared, done, seen, at, canvas);
    }
    let window = desktop.front().map(|f| (f.id, f.rect));
    let mut painting = Painting { desktop: crate::core::paint::Lent::Own(desktop.as_mut()), act: &act, sleep: &|ms| std::thread::sleep(std::time::Duration::from_millis(ms)), now: &now_ms, seed: p["seed"].as_u64().unwrap_or(1), at, last: None, inside: false, among: Vec::new() };
    let sheet = |p: &mut Painting| p.desktop.with(|d| d.capture(canvas)).ok().map(|b| of_screen(&b));
    let before = sheet(&mut painting);
    let mut done = painting.draw(&mut studio, way, &pic, p["seconds"].as_u64().unwrap_or(30).clamp(5, 3600), p["goesOn"] == true);
    // Stopped between two looks more is on the paper than at the last one: by an old look it would seem to have moved.
    if matches!(done, Err(End::Stopped)) && painting.last.is_some() && painting.desktop.with(|d| d.front()).map(|f| (f.id, f.rect)) == window {
        let _ = painting.paper();
    }
    if let (Ok(r), Some(now)) = (&mut done, sheet(&mut painting)) { strays(r, &now, before.as_ref(), at, canvas); }
    let last = painting.last.take();
    if let Some(t) = studio.1 { lock(&shared.pictures).takes = Some((canvas, t)); }
    drop(desktop);
    ends(shared, done, last, at, canvas)
}
fn ends(shared: &Shared, done: Result<Value, End>, last: Option<Pic>, at: Rect, canvas: Rect) -> Result<Value, String> {
    let asked = { let mut p = lock(&shared.pictures); p.drawing = false; std::mem::take(&mut p.stop) };
    if asked && shared.interrupt.get() == Stop::Pause {
        shared.interrupt.clear();
    }
    if let Some(seen) = last {
        lock(&shared.pictures).paper = Some((seen, at, canvas));
    }
    let place = json!([at.x, at.y, at.width, at.height]);
    match done {
        Ok(mut r) => { r["status"] = json!("done"); r["at"] = place; Ok(r) }
        Err(End::Stopped) => Ok(json!({ "status": if shared.interrupt.get() == Stop::Stop { "stopped" } else { "paused" }, "at": place })),
        Err(End::Broken(e)) => Ok(json!({ "status": "failed", "why": e, "at": place })),
    }
}

/// The drawing ends at its next stroke; what stands there stays. The task itself is not paused.
pub fn stop(shared: &Shared) -> Result<Value, String> {
    let mut p = lock(&shared.pictures);
    if p.drawing && shared.interrupt.get() == Stop::None {
        p.stop = true;
        shared.interrupt.raise(Stop::Pause);
    }
    Ok(json!({ "stopping": p.stop }))
}

/// `{picture, canvas, way?, tools?}`: how like it what stands there now is.
pub fn compare(shared: &Shared, p: &Value) -> Result<Value, String> {
    let pic = lock(&shared.pictures).of(&p["picture"])?;
    let at = fitted(&pic, rect(&p["canvas"]).ok_or("where is the paper?")?);
    let seen = of_screen(&lock(&shared.desktop).capture(at)?);
    let pic = pic.scaled(at.width as usize, at.height as usize);
    let mut r = paint::judged(p["way"].as_str().unwrap_or("dots"), &pic, &seen, Known::read(&p["tools"]).ok().map(|k| k.0).as_ref(), None);
    faults::of(&pic, &seen, None).tell(&mut r);
    let canvas = rect(&p["canvas"]).ok_or("where is the paper?")?;
    if let Ok(b) = lock(&shared.desktop).capture(canvas) { strays(&mut r, &of_screen(&b), None, at, canvas); }
    Ok(r)
}
/// Lines on the paper beside the picture, into the answer.
fn strays(r: &mut Value, sheet: &Pic, before: Option<&Pic>, at: Rect, canvas: Rect) {
    // A broad brush reaches over the edge of the picture by half of its width.
    let brush = r["widths"].as_array().into_iter().flatten().filter_map(|w| w[2].as_i64()).max().unwrap_or(0) as i32;
    let n = faults::beside(sheet, before, [at.x - canvas.x, at.y - canvas.y, at.width, at.height], (brush / 2 + 3).max(16)).len();
    if n > 0 { r["extra"] = json!(r["extra"].as_u64().unwrap_or(0) + n as u64); r["wrong"] = json!(true); }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_picture_from_the_clipboard_is_read_whichever_way_its_rows_go_and_nothing_else_is() {
        let made = |bits: u16, kind: i32, high: i32, extra: usize| {
            let (w, h) = (3usize, 2usize);
            let row = (w * bits as usize).div_ceil(32) * 4;
            let mut b = vec![0u8; 40];
            b[0] = 40; b[4] = 3; b[8..12].copy_from_slice(&high.to_le_bytes()); b[12] = 1; b[14..16].copy_from_slice(&bits.to_le_bytes()); b[16..20].copy_from_slice(&kind.to_le_bytes());
            b.resize(40 + extra, 0);
            for y in 0..h {
                let top = if high > 0 { h - 1 - y } else { y };
                let mut line: Vec<u8> = (0..w).flat_map(|x| { let mut p = vec![(top * 10 + x) as u8, 50, 200]; if bits == 32 { p.push(0) } p }).collect();
                line.resize(row, 0);
                b.extend(line);
            }
            b
        };
        for b in [made(24, 0, 2, 0), made(32, 0, -2, 0), made(32, 3, 2, 12)] {
            assert_eq!(dib(&b).unwrap().px, [[200, 50, 0], [200, 50, 1], [200, 50, 2], [200, 50, 10], [200, 50, 11], [200, 50, 12]]);
        }
        let mut short = made(24, 0, 2, 0);
        short.truncate(50);
        assert!(dib(&short).is_err() && dib(&[]).is_err() && dib(&made(8, 0, 2, 0)).is_err() && dib(&made(24, 0, 2_000_000, 0)).is_err());
    }
}
