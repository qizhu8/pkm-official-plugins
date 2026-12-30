//! The window of the self-test as an easel (core/picture.rs): the original and the boards beside it, all of one size, the palette below them, and the
//! buttons. The thread of the window only takes what the pointer does; the one that paints the head (target.rs) shows it.

use super::pick::{self, blit, Picked};
use super::target::{font_for, inside, write, HEAD};
use crate::core::art::{self, Pic};
use crate::core::easel::{Easel, Ink, Tool};
use crate::core::{photo, picture, report, Point, Rect};
use serde_json::{json, Value};
use std::sync::Mutex;
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::UI::Input::KeyboardAndMouse::{ReleaseCapture, SetCapture, SetFocus};
use windows::Win32::UI::WindowsAndMessaging::*;

/// How high the palette and the buttons at the end are, at 100 %.
const STRIP: i32 = 58;

#[derive(Default, Clone, Copy, PartialEq)]
enum View {
    #[default]
    Plain,
    Over,
    Differences,
}
#[derive(Default)]
struct Easels {
    /// What he took, and as large as it is shown.
    whole: Option<Pic>,
    shown: Option<Pic>,
    /// The original, then the boards.
    cells: Vec<Rect>,
    boards: Vec<(Option<Easel>, String)>,
    now: usize,
    name: String,
    /// The window, its name, and whether it only changes what is seen.
    buttons: Vec<(isize, String, bool)>,
    view: View,
    grey: bool,
    /// How much of the drawing is seen over the original, and whether he moves that.
    mix: f32,
    moves: bool,
    differs: Option<Pic>,
    /// Another colour or pen was chosen.
    chose: bool,
}
static EASELS: Mutex<Option<Easels>> = Mutex::new(None);
/// The photo of the self-test and what was drawn of it, for its result.
static KEPT: Mutex<Option<(Pic, Pic)>> = Mutex::new(None);

pub fn active() -> bool {
    report::lock(&EASELS).is_some()
}
/// Something was drawn that is not on the screen yet.
pub fn waits() -> bool {
    report::lock(&EASELS).as_ref().is_some_and(|e| e.chose || e.boards.get(e.now).is_some_and(|b| b.0.as_ref().is_some_and(|b| b.dirty.is_some())))
}

/// Pictures come larger than they are when he took a small one: then without steps.
fn fit(p: &Pic, (w, h): (i32, i32)) -> Pic {
    let new = p.scaled(w as usize, h as usize);
    let by = w as f64 / p.w as f64;
    if by > 1.5 { new.blurred((by / 2.0) as usize) } else { new }
}

pub fn answer(hwnd: HWND, ask: &Value) -> Option<Value> {
    let (r, px) = inside(hwnd);
    let mut at = POINT::default();
    let _ = unsafe { ClientToScreen(hwnd, &mut at) };
    let list = |r: &Rect, dx: i32, dy: i32| json!([r.x + dx, r.y + dy, r.width, r.height]);
    let again = || { let _ = unsafe { InvalidateRect(Some(hwnd), None, true) }; };
    let n = |k: &str| ask[k].as_i64().unwrap_or(0);
    Some(match ask["op"].as_str().unwrap_or("") {
        "room" => {
            *report::lock(&EASELS) = Some(Easels { name: ask["name"].as_str().unwrap_or("").into(), ..Default::default() });
            again();
            json!({ "area": [r.right, r.bottom - px(HEAD)], "scale": px(100) as f64 / 100.0 })
        }
        "pick" => {
            remove_buttons();
            if let Some(e) = report::lock(&EASELS).as_mut() {
                *e = Easels { name: std::mem::take(&mut e.name), ..Default::default() };
            }
            pick::begin(hwnd, (ask["mine"] == true).then(|| ask["seed"].as_u64().unwrap_or(0) ^ crate::core::now_ms()), ask["words"].clone());
            json!({})
        }
        "picked" => match pick::picked() {
            Picked::Waits => json!({ "state": "waits" }),
            Picked::Back => json!({ "state": "back" }),
            Picked::Failed(e) => json!({ "state": "back", "why": e }),
            Picked::There(pic, black) => {
                let size = [pic.w, pic.h];
                if let Some(e) = report::lock(&EASELS).as_mut() {
                    e.whole = Some(pic);
                }
                json!({ "state": "there", "black": black, "size": size })
            }
        },
        "photo" => {
            match (photo::photo(n("seed") as u64), report::lock(&EASELS).as_mut()) {
                (Ok(pic), Some(e)) => e.whole = Some(pic),
                (Err(e), _) => return Some(json!({ "error": e })),
                _ => return None,
            }
            json!({})
        }
        "keep" => {
            let e = report::lock(&EASELS).take();
            *report::lock(&KEPT) = e.and_then(|mut e| {
                let b = e.boards.first_mut()?.0.take()?;
                Some((e.shown?, Pic::new(b.board.width as usize, b.board.height as usize, b.paper)))
            });
            again();
            json!({})
        }
        "cells" => {
            let mut all = report::lock(&EASELS);
            let e = all.as_mut()?;
            let whole = e.whole.as_ref()?;
            let count = n("n").max(1) as usize;
            let ((w, h), cells) = picture::layout((r.right, r.bottom - px(HEAD) - px(STRIP)), px(100) as f64 / 100.0, whole.w as f64 / whole.h as f64, count);
            let pic = fit(whole, (w, h));
            let out = json!({ "size": [pic.w, pic.h], "picture": picture::packed(&pic), "cells": cells.iter().map(|c| list(c, 0, 0)).collect::<Vec<_>>(), "places": cells.iter().map(|c| list(c, at.x, at.y + px(HEAD))).collect::<Vec<_>>(), "boards": cells[1..].iter().map(|c| list(c, at.x, at.y + px(HEAD))).collect::<Vec<_>>() });
            e.cells = cells.iter().map(|c| Rect { y: c.y + px(HEAD), ..*c }).collect();
            (e.shown, e.boards, e.now, e.view, e.grey, e.mix, e.differs) = (Some(pic), (0..count).map(|_| (None, String::new())).collect(), 0, View::Plain, false, 0.5, None);
            drop(all);
            again();
            out
        }
        "easel" => {
            let mut all = report::lock(&EASELS);
            let e = all.as_mut()?;
            let i = n("board") as usize;
            let colours = ask["palette"].as_array().into_iter().flatten().map(|c| [0, 1, 2].map(|k| c[k].as_u64().unwrap_or(0) as u8)).collect();
            let pens = ask["pens"].as_array().into_iter().flatten().filter_map(|p| p.as_i64()).map(|p| p as i32).collect();
            let strip = Rect { x: px(12), y: r.bottom - px(STRIP - 8), width: r.right - px(24), height: px(STRIP - 14) };
            let easel = Easel::new(*e.cells.get(i + 1)?, strip, colours, pens, Ink::from(ask["ink"].as_u64().unwrap_or(0)));
            let tools: Vec<_> = easel.tools.iter().map(|(r, _)| { let c = r.center(); [c.x + at.x, c.y + at.y] }).collect();
            (e.now, e.chose) = (i, true);
            *e.boards.get_mut(i)? = (Some(easel), ask["name"].as_str().unwrap_or("").into());
            drop(all);
            again();
            json!({ "tools": tools, "strokes": 0 })
        }
        "count" => {
            let n = report::lock(&EASELS).as_ref().and_then(|e| e.boards.get(e.now)?.0.as_ref().map(|b| (b.strokes, b.points))).unwrap_or_default();
            json!({ "strokes": n.0, "points": n.1 })
        }
        "named" => {
            if let Some(b) = report::lock(&EASELS).as_mut().and_then(|e| e.boards.get_mut(n("board") as usize)) {
                b.1 = ask["name"].as_str().unwrap_or("").into();
            }
            again();
            json!({})
        }
        "buttons" => {
            buttons(hwnd, &ask["buttons"], px(HEAD));
            again();
            json!({})
        }
        _ => return None,
    })
}

fn remove_buttons() {
    let old = report::lock(&EASELS).as_mut().map(|e| std::mem::take(&mut e.buttons)).unwrap_or_default();
    for (h, ..) in old {
        let _ = unsafe { DestroyWindow(HWND(h as _)) };
    }
}
fn buttons(hwnd: HWND, all: &Value, down: i32) {
    let same = report::lock(&EASELS).as_ref().map(|e| e.buttons.iter().map(|b| b.1.clone()).collect::<Vec<_>>()).unwrap_or_default();
    let ids: Vec<String> = all.as_array().into_iter().flatten().map(|b| b["id"].as_str().unwrap_or("").to_string()).collect();
    let press = |h: isize, on: bool| unsafe { SendMessageW(HWND(h as _), BM_SETCHECK, Some(WPARAM(on as usize)), None) };
    if !ids.is_empty() && same == ids {
        // Only which ones are chosen: they stay, and so does where the keyboard is.
        let now = report::lock(&EASELS).as_ref().map(|e| e.buttons.iter().map(|b| b.0).collect::<Vec<_>>()).unwrap_or_default();
        for (h, b) in now.into_iter().zip(all.as_array().into_iter().flatten()) {
            press(h, b["on"] == true);
        }
        return;
    }
    remove_buttons();
    let mut made = Vec::new();
    for (i, b) in all.as_array().into_iter().flatten().enumerate() {
        let n = |k: usize| b["at"][k].as_i64().unwrap_or(0) as i32;
        let kind = if b["radio"] == true { BS_RADIOBUTTON | BS_PUSHLIKE } else if b["toggle"] == true { BS_CHECKBOX | BS_PUSHLIKE } else if b["first"] == true { BS_DEFPUSHBUTTON } else { BS_PUSHBUTTON };
        let text: Vec<u16> = b["text"].as_str().unwrap_or("").encode_utf16().chain([0]).collect();
        unsafe {
            let Ok(h) = CreateWindowExW(WINDOW_EX_STYLE(0), w!("BUTTON"), PCWSTR(text.as_ptr()), WS_CHILD | WS_VISIBLE | WS_TABSTOP | WINDOW_STYLE(kind as u32), n(0), n(1) + down, n(2), n(3), Some(hwnd), Some(HMENU((100 + i) as _)), None, None) else { continue };
            SendMessageW(h, WM_SETFONT, Some(WPARAM(font_for(hwnd, b["size"].as_i64().unwrap_or(20) as i32).0 as usize)), Some(LPARAM(1)));
            press(h.0 as isize, b["on"] == true);
            if b["first"] == true {
                let _ = SetFocus(Some(h));
            }
            made.push((h.0 as isize, ids[i].clone(), b["toggle"] == true));
        }
    }
    if let Some(e) = report::lock(&EASELS).as_mut() {
        e.buttons = made;
    }
}

/// One of its buttons was clicked. None: it is not one of them; an empty name: only what is seen changed.
pub fn clicked(hwnd: HWND, button: isize) -> Option<String> {
    let (id, checks) = {
        let mut all = report::lock(&EASELS);
        let e = all.as_mut()?;
        let (_, id, toggles) = e.buttons.iter().find(|b| b.0 == button)?.clone();
        if !toggles {
            return Some(id);
        }
        let to = |v: View, w: View| if v == w { View::Plain } else { w };
        match id.as_str() {
            "over" => e.view = to(e.view, View::Over),
            "differences" => e.view = to(e.view, View::Differences),
            _ => e.grey = !e.grey,
        }
        if e.view == View::Differences && e.differs.is_none() {
            let drawn = e.boards.first().and_then(|b| b.0.as_ref()).map(|b| (Pic::new(b.board.width as usize, b.board.height as usize, b.paper.clone()), b.ink == Ink::Pencil));
            e.differs = e.shown.as_ref().zip(drawn).map(|(p, (d, pencil))| art::differences(p, &d, pencil));
        }
        let on = |id: &str| match id { "over" => e.view == View::Over, "differences" => e.view == View::Differences, _ => e.grey };
        (String::new(), e.buttons.iter().filter(|b| b.2).map(|b| (b.0, on(&b.1))).collect::<Vec<_>>())
    };
    for (h, on) in checks {
        unsafe { SendMessageW(HWND(h as _), BM_SETCHECK, Some(WPARAM(on as usize)), None) };
    }
    let _ = unsafe { InvalidateRect(Some(hwnd), None, true) };
    Some(id)
}

/// What the pointer does, in the pixels of the window. False: nothing of this is here.
pub fn pointer(hwnd: HWND, message: u32, x: i32, y: i32, held: bool) -> bool {
    let mut all = report::lock(&EASELS);
    let Some(e) = all.as_mut() else { return false };
    let p = Point { x, y };
    if e.view == View::Over {
        let Some(c) = e.cells.get(1).copied() else { return true };
        let bar = Rect { height: c.height + 40, ..c };
        match message {
            WM_LBUTTONDOWN | WM_LBUTTONDBLCLK if bar.contains(p) => {
                e.moves = true;
                unsafe { SetCapture(hwnd) };
            }
            WM_LBUTTONUP if std::mem::take(&mut e.moves) => {
                let _ = unsafe { ReleaseCapture() };
            }
            _ => {}
        }
        if e.moves {
            e.mix = ((x - c.x) as f32 / c.width as f32).clamp(0.0, 1.0);
            let part = RECT { left: c.x - 20, top: c.y, right: c.x + c.width + 20, bottom: c.y + c.height + 40 };
            let _ = unsafe { InvalidateRect(Some(hwnd), Some(&part), false) };
        }
        return true;
    }
    // When it is drawn his own clicks change nothing: only while the palette is there.
    let live = e.buttons.is_empty();
    let Some(b) = e.boards.get_mut(e.now).and_then(|b| b.0.as_mut()).filter(|_| live) else { return true };
    let was = (b.colour, b.tool);
    match message {
        // Without capturing the pointer: letting go of it brings a movement to where it is by then, which would be another stroke's.
        WM_LBUTTONDOWN | WM_LBUTTONDBLCLK => b.down(p),
        WM_LBUTTONUP => b.up(p),
        _ if held => b.moved(p),
        _ => {}
    }
    e.chose |= was != (b.colour, b.tool);
    true
}

fn show(dc: HDC, at: Rect, part: Rect, of: &dyn Fn(usize) -> [u8; 3]) {
    let pixels: Vec<u8> = (0..part.height).flat_map(|y| (0..part.width).map(move |x| ((y + part.y) * at.width + x + part.x) as usize)).flat_map(|k| { let c = of(k); [c[2], c[1], c[0], 255] }).collect();
    blit(dc, (at.x + part.x, at.y + part.y), &pixels, part.width, Rect { x: 0, y: 0, ..part });
}
fn whole(r: Rect) -> Rect {
    Rect { x: 0, y: 0, ..r }
}

/// What changed since it was last asked: only that. The pointer needs the paper all the time, so it is copied, and drawn when it is free again.
pub fn paint_new(hwnd: HWND, dc: HDC) {
    let (at, part, rows) = {
        let mut all = report::lock(&EASELS);
        let Some(e) = all.as_mut() else { return };
        if std::mem::take(&mut e.chose) && e.buttons.is_empty() {
            palette(hwnd, dc, e);
        }
        let Some(b) = e.boards.get_mut(e.now).and_then(|b| b.0.as_mut()) else { return };
        let Some(part) = b.dirty.take().and_then(|d| d.intersect(whole(b.board))) else { return };
        let from = (part.y * b.board.width) as usize;
        (b.board, part, b.paper[from..from + (part.height * b.board.width) as usize].to_vec())
    };
    let skip = (part.y * at.width) as usize;
    show(dc, at, part, &|k| rows[k - skip]);
}

fn palette(hwnd: HWND, dc: HDC, e: &Easels) {
    let Some(b) = e.boards.get(e.now).and_then(|b| b.0.as_ref()) else { return };
    let (_, px) = inside(hwnd);
    let rgb = |c: [u8; 3]| COLORREF(c[0] as u32 | (c[1] as u32) << 8 | (c[2] as u32) << 16);
    let fill = |r: Rect, c: COLORREF| unsafe {
        let brush = CreateSolidBrush(c);
        FillRect(dc, &RECT { left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height }, brush);
        let _ = DeleteObject(brush.into());
    };
    let grown = |r: Rect, by: i32| Rect { x: r.x - by, y: r.y - by, width: r.width + 2 * by, height: r.height + 2 * by };
    for (r, t) in &b.tools {
        let on = match t { Tool::Colour(c) => *c == b.colour, t => *t == b.tool };
        fill(grown(*r, 2), if on { COLORREF(0x00c0_5a10) } else { COLORREF(0x00ff_ffff) });
        let inner = grown(*r, if on { -px(3) } else { 0 });
        match t {
            Tool::Colour(c) => {
                fill(inner, COLORREF(0x00c8_c8c8));
                fill(grown(inner, -1), rgb(b.palette[*c]));
            }
            Tool::Pen(p) => {
                fill(inner, COLORREF(0x00f2_f2f2));
                let c = inner.center();
                let half = (b.pens[*p] / 2).clamp(1, inner.height / 2 - 1);
                fill(Rect { x: c.x - inner.width / 4, y: c.y - half, width: inner.width / 2, height: half * 2 }, COLORREF(0x0040_4040));
            }
            // A bucket that pours.
            Tool::Bucket => {
                fill(inner, COLORREF(0x00f2_f2f2));
                let (c, s) = (inner.center(), inner.height / 4);
                fill(Rect { x: c.x - s, y: c.y - s / 2, width: s * 2, height: s + s / 2 }, COLORREF(0x0040_4040));
                fill(Rect { x: c.x + s, y: c.y, width: (s / 3).max(2), height: s + s / 2 }, COLORREF(0x00c0_5a10));
            }
        }
    }
}

/// The photo and its drawing beside each other, both as large as there is room for in `at`.
pub fn paint_kept(dc: HDC, at: Rect) {
    let kept = report::lock(&KEPT);
    let Some((photo, drawn)) = kept.as_ref() else { return };
    let gap = at.width / 60;
    let by = (((at.width - gap) / 2) as f64 / photo.w as f64).min(at.height as f64 / photo.h as f64);
    let (w, h) = (((photo.w as f64 * by) as i32).max(1), ((photo.h as f64 * by) as i32).max(1));
    for (i, p) in [photo, drawn].into_iter().enumerate() {
        let small = p.scaled(w as usize, h as usize);
        let r = Rect { x: at.x + i as i32 * (w + gap), y: at.y + (at.height - h) / 2, width: w, height: h };
        show(dc, r, whole(r), &|k| small.px[k]);
    }
}

/// All of it, below the head.
pub fn paint(hwnd: HWND, dc: HDC) {
    let all = report::lock(&EASELS);
    let Some(e) = all.as_ref() else { return };
    let (_, px) = inside(hwnd);
    let Some(original) = &e.shown else { return };
    let grey = |c: [u8; 3]| [((c[0] as u32 * 299 + c[1] as u32 * 587 + c[2] as u32 * 114) / 1000) as u8; 3];
    let frame = |r: Rect| unsafe {
        let brush = CreateSolidBrush(COLORREF(0x00d0_d0d0));
        FrameRect(dc, &RECT { left: r.x - 1, top: r.y - 1, right: r.x + r.width + 1, bottom: r.y + r.height + 1 }, brush);
        let _ = DeleteObject(brush.into());
    };
    let heading = |r: Rect, text: &str| {
        let top = r.y - px(42);
        let area = RECT { left: r.x, top, right: r.x + r.width, bottom: r.y - px(3) };
        unsafe { FillRect(dc, &area, HBRUSH(GetStockObject(WHITE_BRUSH).0)) };
        write(hwnd, dc, text, area, 26, 0x0020_2020, true, false);
    };
    for (i, c) in e.cells.iter().enumerate() {
        if i == 0 {
            frame(*c);
            heading(*c, &e.name);
            show(dc, *c, whole(*c), &|k| if e.grey { grey(original.px[k]) } else { original.px[k] });
            continue;
        }
        let Some((Some(b), name)) = e.boards.get(i - 1) else { continue };
        frame(*c);
        heading(*c, name);
        match (e.view, &e.differs) {
            (View::Over, _) => {
                let mix = |k: usize| { let (a, d) = (original.px[k], b.paper[k]); [0, 1, 2].map(|i| (a[i] as f32 + (d[i] as f32 - a[i] as f32) * e.mix) as u8) };
                show(dc, *c, whole(*c), &mix);
                // Where he is between the two.
                unsafe {
                    let bar = RECT { left: c.x - 20, top: c.y + c.height + 2, right: c.x + c.width + 20, bottom: c.y + c.height + px(16) };
                    FillRect(dc, &bar, HBRUSH(GetStockObject(WHITE_BRUSH).0));
                    let (line, knob) = (CreateSolidBrush(COLORREF(0x00c8_c8c8)), CreateSolidBrush(COLORREF(0x00c0_5a10)));
                    let y = c.y + c.height + px(8);
                    FillRect(dc, &RECT { left: c.x, top: y - px(1), right: c.x + c.width, bottom: y + px(1) }, line);
                    let x = c.x + (c.width as f32 * e.mix) as i32;
                    FillRect(dc, &RECT { left: x - px(6), top: y - px(6), right: x + px(6), bottom: y + px(6) }, knob);
                    let _ = DeleteObject(line.into());
                    let _ = DeleteObject(knob.into());
                }
            }
            (View::Differences, Some(d)) => show(dc, *c, whole(*c), &|k| d.px[k]),
            _ => show(dc, *c, whole(*c), &|k| b.paper[k]),
        }
    }
    if e.buttons.is_empty() {
        palette(hwnd, dc, e);
    }
}
