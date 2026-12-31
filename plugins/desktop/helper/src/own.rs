//! For a caller that does the work itself (an agent with a program of its own): which windows there are, a window or a part of it as a
//! file, what is in it as text and colours, and many steps from data in one go (core/stretch.rs). No picture goes through a message, and
//! nothing here decides anything.

use crate::core::engine::{self, Mapping};
use crate::core::frame::{self, Bgra};
use crate::core::guard::Stop;
use crate::core::report::{self, lock};
use crate::core::screens;
use crate::core::stretch::{End, Stretch};
use crate::core::{now_ms, policy, Desktop, Point, Rect, WindowInfo};
use crate::Shared;
use serde_json::{json, Value};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

const LARGEST: u64 = 64 << 20;

fn rect(r: Rect) -> Value {
    json!([r.x, r.y, r.width, r.height])
}
fn area(v: &Value) -> Option<Rect> {
    let n = |i: usize| v[i].as_f64().filter(|n| n.is_finite() && n.abs() < 1e6).map(|n| n.round() as i32);
    Some(Rect { x: n(0)?, y: n(1)?, width: n(2).filter(|n| *n > 0)?, height: n(3).filter(|n| *n > 0)? })
}

/// The screens as the user counts them, and the windows on them, front to back. Of a window the task may not use only its program is told.
pub fn windows(shared: &Shared) -> Value {
    let desktop = lock(&shared.desktop);
    let (monitors, front) = (desktop.monitors(), desktop.front().map(|f| f.id));
    let mut above: Vec<Rect> = Vec::new();
    let mut list = Vec::new();
    for (id, w, r) in desktop.windows() {
        if policy::everywhere(&w) {
            continue;
        }
        let screen = screens::of_window(&monitors, r);
        let mut v = json!({ "app": w.app, "at": rect(r), "screen": screen.map(|m| m.number), "scale": screen.map(|m| m.scale) });
        if shared.may(&w) {
            v["window"] = json!(id);
            v["title"] = json!(w.title);
            if above.iter().any(|a| a.intersect(r).is_some()) {
                v["covered"] = json!(true);
            }
            if Some(id) == front {
                v["front"] = json!(true);
            }
        } else {
            v["notYours"] = json!(true);
        }
        above.push(r);
        list.push(v);
    }
    for (id, w) in desktop.minimized().into_iter().filter(|(_, w)| shared.may(w)) {
        list.push(json!({ "window": id, "app": w.app, "title": w.title, "minimized": true }));
    }
    let screens: Vec<Value> = monitors.iter().map(|m| json!({ "number": m.number, "at": rect(m.bounds), "scale": m.scale, "primary": m.primary })).collect();
    json!({ "screens": screens, "windows": list })
}

/// A window of the task: it may be asked and shown from now on.
fn mine(shared: &Shared, desktop: &mut dyn Desktop, id: isize) -> Result<WindowInfo, String> {
    let info = desktop.windows().into_iter().find(|(w, ..)| *w == id).map(|(_, w, _)| w).or_else(|| desktop.minimized().into_iter().find(|(w, _)| *w == id).map(|(_, w)| w)).ok_or("window-gone: this window is not there any more")?;
    let (blocked, allowed, only) = { let s = lock(&shared.session); (s.blocked.clone(), s.allowed.clone(), s.only.clone()) };
    if let Some(why) = policy::refusal(&info, &blocked, &allowed).or_else(|| policy::outside(&info, &only)) {
        return Err(format!("not-allowed: {why}"));
    }
    desktop.reads().choose(&info);
    Ok(info)
}

/// Whether the user has the computer: then nothing is moved, and nothing is looked at.
fn free(shared: &Shared) -> Result<(), String> {
    let s = lock(&shared.session);
    if !s.active {
        return Err("no session".into());
    }
    if s.paused || shared.interrupt.get() != Stop::None {
        return Err("busy: the user has the computer; try again when they are done".into());
    }
    Ok(())
}

/// What is on the screen in `r`. What the task may not see is black, whatever lies over whatever.
fn seen(shared: &Shared, desktop: &mut dyn Desktop, r: Rect) -> Result<Bgra, String> {
    let whole = desktop.capture(r)?;
    let mut out = Bgra { width: whole.width, height: whole.height, data: whole.data.clone() };
    let windows = desktop.windows();
    for (_, w, at) in windows.iter().rev() {
        let Some(part) = at.intersect(r) else { continue };
        let part = Rect { x: part.x - r.x, y: part.y - r.y, ..part };
        if !shared.may(w) && !policy::everywhere(w) {
            out.black(part);
            continue;
        }
        for y in part.y as usize..(part.y + part.height) as usize {
            let i = (y * whole.width + part.x as usize) * 4;
            let n = part.width as usize * 4;
            out.data[i..i + n].copy_from_slice(&whole.data[i..i + n]);
        }
    }
    Ok(out)
}

/// The place of a window, brought up when it is covered or small. Its elements and colours are then those of what the user sees.
fn shown(desktop: &mut dyn Desktop, id: isize) -> Result<Rect, String> {
    let placed = |d: &dyn Desktop| d.placed(id).filter(|p| !p.minimized).map(|p| p.rect);
    let covered = |d: &dyn Desktop, r: Rect| d.windows().iter().take_while(|(w, ..)| *w != id).any(|(_, w, a)| !policy::everywhere(w) && a.intersect(r).is_some());
    if placed(desktop).is_none_or(|r| covered(desktop, r)) {
        desktop.put_above(id);
        std::thread::sleep(Duration::from_millis(250));
    }
    placed(desktop).ok_or_else(|| "window-gone: this window is not on the screen".into())
}

/// Until it stops changing, at most two seconds; a caret or a small animation is no reason to wait.
fn settled(shared: &Shared, desktop: &mut dyn Desktop, r: Rect) -> Result<Bgra, String> {
    let mut last = seen(shared, desktop, r)?;
    let mut hashes = frame::tile_hashes(&last);
    for _ in 0..10 {
        std::thread::sleep(Duration::from_millis(120));
        let next = seen(shared, desktop, r)?;
        let now = frame::tile_hashes(&next);
        let same = frame::changed(Some(&hashes), &now) < 0.004;
        (last, hashes) = (next, now);
        if same {
            break;
        }
    }
    Ok(last)
}

fn save(image: &Bgra, path: &str) -> Result<u64, String> {
    let file = std::fs::OpenOptions::new().write(true).create_new(true).open(path).map_err(|e| format!("the picture could not be written: {e}"))?;
    let mut encoder = png::Encoder::new(std::io::BufWriter::new(file), image.width as u32, image.height as u32);
    encoder.set_color(png::ColorType::Rgb);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_compression(png::Compression::Fast);
    let rgb: Vec<u8> = image.data.chunks_exact(4).flat_map(|p| [p[2], p[1], p[0]]).collect();
    let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
    writer.write_image_data(&rgb).map_err(|e| e.to_string())?;
    writer.finish().map_err(|e| e.to_string())?;
    std::fs::metadata(path).map(|m| m.len()).map_err(|e| e.to_string())
}

/// `{window | screen, region?, to?, small?, points?, controls?}`: a picture as a file in full resolution (`to`), one that is at most
/// 1024 wide (`small`), the colours at places, and what is in it as text. `region` and all places are pixels of the window or screen.
pub fn look(shared: &Shared, p: &Value) -> Result<Value, String> {
    free(shared)?;
    let mut desktop = lock(&shared.desktop);
    let desktop = desktop.as_mut();
    let monitors = desktop.monitors();
    let (whole, window) = if let Some(id) = p["window"].as_i64() {
        let info = mine(shared, desktop, id as isize)?;
        (shown(desktop, id as isize)?, Some((id as isize, info)))
    } else {
        let n = p["screen"].as_u64().ok_or("which window or screen?")?;
        (monitors.iter().find(|m| m.number as u64 == n).ok_or(format!("there is no screen {n}"))?.bounds, None)
    };
    let part = match area(&p["region"]) {
        Some(a) => Rect { x: whole.x + a.x, y: whole.y + a.y, ..a }.intersect(whole).ok_or("the region is outside of it")?,
        None if p["region"].is_null() => whole,
        None => return Err("region is [x, y, width, height]".into()),
    };
    let mut out = json!({ "at": rect(whole), "size": [whole.width, whole.height], "scale": screens::of_window(&monitors, whole).map(|m| m.scale), "origin": [part.x - whole.x, part.y - whole.y] });
    if let Some((_, w)) = &window {
        out["title"] = json!(w.title);
        // Beyond the screens there is nothing to see of it.
        if !monitors.iter().any(|m| m.bounds.intersect(whole) == Some(whole)) {
            out["partly"] = json!("not all of the window is on one screen");
        }
    }
    if p["to"].is_string() || p["small"].is_string() || p["points"].is_array() || p["hash"] == true {
        let image = settled(shared, desktop, part)?;
        let hashes = frame::tile_hashes(&image);
        let hash = hashes.iter().fold(0xcbf2_9ce4_8422_2325u64, |h, t| (h ^ t).wrapping_mul(0x0100_0000_01b3));
        out["hash"] = json!(format!("{hash:016x}"));
        let same = p["unless"].as_str() == out["hash"].as_str();
        out["same"] = json!(same);
        // The file may go to a model; the numbers above and the colours below are PKM's own.
        let shown = if !same && (p["to"].is_string() || p["small"].is_string()) {
            let mut b = Bgra { width: image.width, height: image.height, data: image.data.clone() };
            let nodes = window.as_ref().map(|(id, _)| desktop.tree_in(&[*id], 700, 25)).or_else(|| desktop.ui_tree(700, 25)).unwrap_or_default();
            crate::cover::hide(shared, desktop, &mut b, part, &nodes);
            b
        } else { Bgra { width: 0, height: 0, data: Vec::new() } };
        if let Some(to) = p["to"].as_str().filter(|_| !same) {
            out["file"] = json!({ "path": to, "width": image.width, "height": image.height, "bytes": save(&shown, to)? });
        }
        if let Some(to) = p["small"].as_str().filter(|_| !same) {
            let (small, factor) = frame::downscale(&shown, 1024);
            let data = small.data.chunks_exact(3).flat_map(|c| [c[2], c[1], c[0], 255]).collect();
            let small = Bgra { width: small.width, height: small.height, data };
            save(&small, to)?;
            out["small"] = json!({ "path": to, "width": small.width, "height": small.height, "factor": factor });
        }
        if let Some(points) = p["points"].as_array() {
            out["colours"] = points.iter().take(20_000).map(|q| {
                let (x, y) = (q[0].as_i64().unwrap_or(-1) - (part.x - whole.x) as i64, q[1].as_i64().unwrap_or(-1) - (part.y - whole.y) as i64);
                if x < 0 || y < 0 || x as usize >= image.width || y as usize >= image.height {
                    return Value::Null;
                }
                let i = (y as usize * image.width + x as usize) * 4;
                json!(format!("#{:02x}{:02x}{:02x}", image.data[i + 2], image.data[i + 1], image.data[i]))
            }).collect();
        }
    }
    if p["controls"] == true {
        let Some((id, _)) = window else { return Err("controls are of a window".into()) };
        if !desktop.front().is_some_and(|f| f.id == id) {
            let _ = desktop.raise(id);
            std::thread::sleep(Duration::from_millis(150));
        }
        out["controls"] = controls(desktop, whole, part);
        // Its own question is in front of it.
        if let Some(f) = desktop.front().filter(|f| f.id != id) {
            out["inFront"] = json!({ "title": desktop.foreground().title, "at": [f.rect.x - whole.x, f.rect.y - whole.y, f.rect.width, f.rect.height] });
        }
    }
    Ok(out)
}

/// One line each: `button “Save” [x, y, width, height]`, with what is in a field.
fn controls(desktop: &dyn Desktop, whole: Rect, part: Rect) -> Value {
    let nodes = desktop.ui_tree(1500, 40).unwrap_or_default();
    let lines: Vec<Value> = nodes.iter().map(|n| &n.element).filter(|e| e.rect.width > 0 && e.rect.intersect(part).is_some() && (!e.name.trim().is_empty() || e.value.is_some())).map(|e| {
        let short = |s: &str, n: usize| s.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(n).collect::<String>();
        let mut line = format!("{} “{}” [{}, {}, {}, {}]", e.role, short(&e.name, 160), e.rect.x - whole.x, e.rect.y - whole.y, e.rect.width, e.rect.height);
        if e.password {
            line += " (password)";
        } else if let Some(v) = e.value.as_ref().filter(|v| !v.is_empty()) {
            line += &format!(" = “{}”", short(v, 400));
        }
        for more in [e.state.map(str::to_string), (!e.enabled).then(|| "disabled".into()), e.focused.then(|| "focus".into())].into_iter().flatten() {
            line += &format!(" ({more})");
        }
        json!(line)
    }).collect();
    json!(lines)
}

/// The steps: from the message, or from a file the caller wrote.
fn plan(p: &Value) -> Result<Value, String> {
    let Some(path) = p["file"].as_str() else { return Ok(p["plan"].clone()) };
    let bytes = std::fs::metadata(path).map_err(|e| format!("the file with the steps cannot be read: {e}"))?.len();
    if bytes > LARGEST {
        return Err("the file with the steps is larger than 64 MB".into());
    }
    let data = std::fs::read(path).map_err(|e| format!("the file with the steps cannot be read: {e}"))?;
    if let Some(want) = p["digest"].as_str() {
        use sha2::Digest;
        let is: String = sha2::Sha256::digest(&data).iter().map(|b| format!("{b:02x}")).collect();
        if !is.eq_ignore_ascii_case(want.trim_start_matches("sha256:")) {
            return Err("the file with the steps is not the one that was meant: its digest is another".into());
        }
    }
    // Nothing of what is in it, whatever it is.
    serde_json::from_slice(&data).map_err(|e| format!("the file with the steps is no JSON (line {}, column {})", e.line(), e.column()))
}

/// `{window, plan | file, digest?, within?, setup?, only?}`: read and checked, nothing done yet.
pub fn load(shared: &Shared, p: &Value) -> Result<Value, String> {
    let id = p["window"].as_i64().ok_or("which window?")? as isize;
    let mut plan = plan(p)?;
    if let Some(within) = area(&p["within"]) {
        crate::core::stretch::only_within(&plan, within)?;
    } else if !p["within"].is_null() {
        return Err("within is [x, y, width, height]".into());
    }
    if let Some(setups) = p["setup"].as_object() {
        crate::core::stretch::set_ups(&mut plan, setups)?;
    }
    let mut desktop = lock(&shared.desktop);
    mine(shared, desktop.as_mut(), id)?;
    let place = desktop.placed(id).filter(|p| !p.minimized).map(|p| p.rect);
    let place = match place { Some(r) => r, None => { free(shared)?; shown(desktop.as_mut(), id)? } };
    if let Some(size) = p["size"].as_array() {
        if [Some(place.width as i64), Some(place.height as i64)] != [size.first().and_then(Value::as_i64), size.get(1).and_then(Value::as_i64)] {
            return Err(format!("different: the window is {} × {} now, not {size:?} as when it was looked at", place.width, place.height));
        }
    }
    let mut stretch = Stretch::read(id, (place.width, place.height), &plan)?;
    stretch.only(&crate::strings(&p["only"]))?;
    stretch.skip(&crate::strings(&p["skip"]));
    let view = stretch.view();
    *lock(&shared.stretch) = Some(stretch);
    shared.stretch_stop.store(false, Ordering::SeqCst);
    Ok(view)
}

/// `{clear?, decide?, look?}`: goes on where it is, until it is done, somebody has to decide something, or it is stopped. Meanwhile the
/// user may take the computer as often as he likes: it waits for him here.
pub fn go(shared: Arc<Shared>, id: Value, p: Value) {
    if shared.busy.swap(true, Ordering::SeqCst) {
        shared.emit(json!({ "id": id, "ok": false, "error": "busy: another batch is running" }));
        return;
    }
    std::thread::spawn(move || {
        let reply = report::guard(|| goes(&shared, &p));
        if reply.is_err() {
            shared.release_held();
        }
        shared.overlay.target(None);
        shared.overlay.back();
        shared.busy.store(false, Ordering::SeqCst);
        shared.emit(match reply {
            Ok(Ok(result)) => json!({ "id": id, "ok": true, "result": result }),
            Ok(Err(e)) => json!({ "id": id, "ok": false, "error": e }),
            Err(e) => json!({ "id": id, "ok": false, "error": format!("internal error in the desktop helper: {e}") }),
        });
    });
}

fn goes(shared: &Shared, p: &Value) -> Result<Value, String> {
    let mut held = lock(&shared.stretch).take().ok_or("there are no steps to go on with")?;
    shared.stretch_stop.store(false, Ordering::SeqCst);
    if let Some(key) = p["clear"].as_str() {
        held.clear(key, p["once"] == true);
    }
    if let Some(done) = p["decide"].as_str() {
        held.decide(done == "done");
    }
    if p["look"] == true {
        held.look_first();
    }
    let told = std::cell::Cell::new(0u64);
    let tell = |s: &Stretch, waits: bool| {
        if now_ms() - told.get() > 400 || waits {
            told.set(now_ms());
            let mut v = s.view();
            v["event"] = json!("stretch");
            v["waits"] = json!(waits);
            shared.emit(v);
        }
    };
    let end = loop {
        // It is his turn.
        let mut waited = false;
        loop {
            let (active, paused) = { let s = lock(&shared.session); (s.active, s.paused) };
            if !active || shared.interrupt.get() == Stop::Stop || shared.stretch_stop.load(Ordering::SeqCst) {
                let mut v = held.view();
                v["status"] = json!("stopped");
                *lock(&shared.stretch) = Some(held);
                return Ok(v);
            }
            if !paused && shared.interrupt.get() == Stop::None && !lock(&shared.user).is_busy() {
                break;
            }
            if !waited {
                tell(&held, true);
            }
            waited = true;
            std::thread::sleep(Duration::from_millis(50));
        }
        let (blocked, allowed, only) = { let s = lock(&shared.session); (s.blocked.clone(), s.allowed.clone(), s.only.clone()) };
        let monitors = {
            let desktop = lock(&shared.desktop);
            let monitors = desktop.monitors();
            let mut w = lock(&shared.workplace);
            w.0.acts();
            w.1 = monitors.clone();
            monitors
        };
        let overlay = &shared.overlay;
        let ctx = engine::Context { speed: crate::core::motion::Speed::Instant, pace: *lock(&shared.pace), pause: &Shared::exactly, blocked: &blocked, allowed: &allowed, only: &only, consoles: &[], keep: &crate::core::his::OFF, front: None, interrupt: &shared.interrupt, map: Mapping::default(), screens: &monitors, within: None,
            point: &|_| 0, on_drag: &|_| {}, on_act: &|_, _| {}, on_target: &|r| overlay.target(r), home: None, opening: &|_, _| {}, kin: &|_| {}, bring: &|_, _| {}, arrived: &|_| {}, make_way: &|targets: &[Point]| overlay.make_way(targets), held: &|| overlay.held(),
            sleep: &|ms| std::thread::sleep(Duration::from_millis(ms)) };
        let end = {
            let mut desktop = lock(&shared.desktop);
            held.go(desktop.as_mut(), &ctx, shared.touched.load(Ordering::SeqCst), &shared.stretch_stop, &|s| tell(s, false))
        };
        match end {
            End::Waits(_) => continue,
            end => break end,
        }
    };
    let mut v = held.view();
    match end {
        End::Done => v["status"] = json!("done"),
        End::Asks(a) => {
            v["status"] = json!("asks");
            v["asks"] = json!({ "key": a.key, "kind": a.kind, "action": a.action, "label": a.label, "role": a.role, "setup": a.setup, "window": { "app": a.window.app, "title": a.window.title } });
            let desktop = lock(&shared.desktop);
            v["asks"]["focused"] = json!(desktop.focused().map(|e| json!({ "role": e.role, "name": e.name, "password": e.password })));
        }
        End::Halted(h) => {
            v["status"] = json!(if h.code == "stopped" { "stopped" } else { "halted" });
            v["halted"] = json!({ "code": h.code, "why": h.why, "part": h.part, "step": h.step.map(|s| s + 1) });
        }
        End::Waits(_) => unreachable!("waited for above"),
    }
    *lock(&shared.stretch) = Some(held);
    Ok(v)
}
