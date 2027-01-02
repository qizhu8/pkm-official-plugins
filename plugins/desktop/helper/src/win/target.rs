//! The window of the test of mouse and keyboard (core/hands.rs), a program of its own (`--target`): it writes down what reaches it and
//! tells it on request, one JSON message per line. And the other side of it in the helper. Where that program does not come up, the same
//! window is opened in the helper itself, so that the user gets his numbers all the same.

use super::{board as easel, pick};
use crate::core::fingers;
use crate::core::games::{self, Piece, Play};
use crate::core::pops::LEVEL;
use crate::core::hands::{FOREIGN, Got, Place, Target};
use crate::core::{now_ms, Desktop, Point, Rect};
use serde_json::{json, Value};
use std::cell::RefCell;
use crate::core::{apart::Apart, policy, report};
use std::io::{BufRead, Write};
use std::os::windows::process::CommandExt;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Condvar, Mutex};
use std::time::Duration;
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::HiDpi::{GetDpiForWindow, SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::Input::Pointer::GetPointerType;
use windows::Win32::UI::WindowsAndMessaging::*;

const WM_ASKED: u32 = WM_APP + 7;
const WM_GAME: u32 = WM_APP + 8;
/// What is asked, and who gets the answer (none: the other program, on stdout).
static ASKED: Mutex<Vec<(Value, Option<Sender<Value>>)>> = Mutex::new(Vec::new());
static BUSY: AtomicU64 = AtomicU64::new(0);

#[derive(Default)]
struct Window {
    got: Vec<Got>,
    edit: HWND,
    button: HWND,
    other: HWND,
    /// The last movement of a stroke: on the screen, and when.
    last: (i32, i32, u32),
    /// Where each finger was last.
    fingers: std::collections::HashMap<u32, POINT>,
    /// The pale original of a drawing, in the canvas.
    original: Vec<Vec<POINT>>,
    /// Copy, again, close; which one he clicked.
    choices: [HWND; 4],
    chosen: Option<String>,
}
thread_local!(static WINDOW: RefCell<Window> = RefCell::default());

/// What is on the white area. A thread of its own draws it: as long as this window's thread draws, Windows keeps only the last movement of the pointer for it.
#[derive(Default)]
struct Sheet {
    /// What it says (`Test::begins`, `shows_end`), and since when.
    state: Value,
    since: u64,
    /// All of it is drawn again; else only what the time changes.
    all: bool,
    /// The strokes since it last looked; the end of the last one stays, the next piece begins there.
    ink: Vec<Vec<POINT>>,
}
static SHEET: Mutex<Option<Sheet>> = Mutex::new(None);
static CHANGED: Condvar = Condvar::new();
fn sheet<T>(with: impl FnOnce(&mut Sheet) -> T) -> T {
    with(report::lock(&SHEET).get_or_insert_default())
}
fn draw_all() {
    sheet(|s| s.all = true);
    CHANGED.notify_one();
}
fn at_the_end() -> bool {
    sheet(|s| s.state["end"] == true)
}

/// A game: where in the window, and what is on the screen of it now.
struct Game {
    board: Box<dyn Play>,
    at: Rect,
    shown: Option<(String, Vec<Piece>)>,
    count: String,
    counted: (usize, usize),
}
static GAME: Mutex<Option<Game>> = Mutex::new(None);
static TURN: AtomicBool = AtomicBool::new(false);

/// Every 4 ms, which no timer of Windows does: the window looks what is to be seen now.
fn turns(window: isize) {
    let hwnd = HWND(window as _);
    while report::lock(&GAME).is_some() && unsafe { IsWindow(Some(hwnd)) }.as_bool() {
        if !TURN.swap(true, Ordering::SeqCst) {
            let _ = unsafe { PostMessageW(Some(hwnd), WM_GAME, WPARAM(0), LPARAM(0)) };
        }
        std::thread::sleep(Duration::from_millis(4));
    }
}
fn plays(hwnd: HWND) {
    TURN.store(false, Ordering::SeqCst);
    let now = {
        let mut game = report::lock(&GAME);
        let Some(g) = game.as_mut() else { return };
        let scene = g.board.scene(now_ms());
        let now = Some((g.board.level(), scene));
        if now != g.shown {
            let (level, scene) = now.as_ref().expect("just made");
            unsafe {
                let dc = GetDC(Some(hwnd));
                // Put there at once, so that nobody sees half of it.
                let (sheet, bitmap) = (CreateCompatibleDC(Some(dc)), CreateCompatibleBitmap(dc, g.at.width, g.at.height));
                let old = (SelectObject(sheet, bitmap.into()), SelectObject(sheet, GetStockObject(NULL_PEN)), SelectObject(sheet, GetStockObject(DC_BRUSH)));
                let all = RECT { left: 0, top: 0, right: g.at.width, bottom: g.at.height };
                FillRect(sheet, &all, HBRUSH(GetStockObject(WHITE_BRUSH).0));
                let colour = |c: [u8; 3]| COLORREF(c[0] as u32 | (c[1] as u32) << 8 | (c[2] as u32) << 16);
                if !level.is_empty() {
                    write(hwnd, sheet, level, RECT { left: g.at.width / 12, top: g.at.height / 3, ..all }, 120, colour(LEVEL).0, true, false);
                }
                for p in scene {
                    SetDCBrushColor(sheet, colour(p.colour));
                    let _ = Polygon(sheet, &p.edge.iter().map(|p| POINT { x: p.x, y: p.y }).collect::<Vec<_>>());
                }
                let _ = BitBlt(dc, g.at.x, g.at.y, g.at.width, g.at.height, Some(sheet), 0, 0, SRCCOPY);
                (SelectObject(sheet, old.0), SelectObject(sheet, old.1), SelectObject(sheet, old.2));
                let _ = DeleteObject(bitmap.into());
                let _ = DeleteDC(sheet);
                let _ = GdiFlush();
                ReleaseDC(Some(hwnd), dc);
            }
            g.shown = now;
        }
        g.board.drawn(now_ms());
        let count = g.board.count();
        (std::mem::replace(&mut g.counted, count) != count).then(|| g.count.replace("{hit}", &count.0.to_string()).replace("{of}", &count.1.to_string()))
    };
    if let Some(line) = now {
        sheet(|s| s.state["line"] = json!(line));
        draw_all();
    }
}

/// Draws the white area until the window is gone.
fn paints(window: isize) {
    let hwnd = HWND(window as _);
    let mut shown = (-1, -1.0);
    while unsafe { IsWindow(Some(hwnd)) }.as_bool() {
        let (state, since, all, ink) = {
            let mut guard = report::lock(&SHEET);
            let s = guard.get_or_insert_default();
            if !s.all && s.ink.iter().all(|l| l.len() < 2) && !easel::waits() {
                let wait = Duration::from_millis(if s.state["end"] == true { 5000 } else if easel::active() { 30 } else { 200 });
                guard = CHANGED.wait_timeout(guard, wait).map(|g| g.0).unwrap_or_else(|e| e.into_inner().0);
            }
            let s = guard.get_or_insert_default();
            let rest = s.ink.last().and_then(|l| l.last()).map(|p| vec![*p]);
            (s.state.clone(), s.since, std::mem::take(&mut s.all), std::mem::replace(&mut s.ink, rest.into_iter().collect()))
        };
        unsafe {
            let dc = GetDC(Some(hwnd));
            let old = SelectObject(dc, GetStockObject(DC_PEN));
            SetDCPenColor(dc, COLORREF(0x00c0_5a10));
            for l in ink.iter().filter(|l| l.len() > 1) {
                let _ = Polyline(dc, l);
            }
            SelectObject(dc, old);
            easel::paint_new(hwnd, dc);
            if all || state["end"] != true {
                board(hwnd, dc, &state, since, all, &mut shown);
            }
            ReleaseDC(Some(hwnd), dc);
        }
        // What comes meanwhile is drawn together.
        std::thread::sleep(Duration::from_millis(15));
    }
}

fn place_of(hwnd: HWND) -> Rect {
    let mut r = RECT::default();
    unsafe {
        let _ = GetWindowRect(hwnd, &mut r);
    }
    Rect { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top }
}

/// The part for the pointer, the field and the button, from the inside of the window. Above them what is tested now, at their right what is done:
/// nothing the test does comes there.
fn parts(hwnd: HWND) -> (Rect, Rect, Rect) {
    let mut at = POINT::default();
    let (r, px) = inside(hwnd);
    let _ = unsafe { ClientToScreen(hwnd, &mut at) };
    let (top, below, wide) = (px(HEAD), px(96), r.right - list_width(hwnd));
    let high = r.bottom - below;
    (Rect { x: at.x, y: at.y + top, width: wide, height: high - top }, Rect { x: px(8), y: high + px(8), width: wide - px(150), height: below - px(16) }, Rect { x: wide - px(132), y: high + px(8), width: px(124), height: px(32) })
}
pub const HEAD: i32 = 136;
/// How wide the button is with which he takes a picture of his own.
const OWN: i32 = 260;
pub fn inside(hwnd: HWND) -> (RECT, impl Fn(i32) -> i32) {
    let mut r = RECT::default();
    let dpi = unsafe {
        let _ = GetClientRect(hwnd, &mut r);
        GetDpiForWindow(hwnd).max(96) as i32
    };
    (r, move |n: i32| n * dpi / 96)
}
fn list_width(hwnd: HWND) -> i32 {
    let (r, px) = inside(hwnd);
    (r.right * 2 / 5).min(px(620))
}

/// Text in `r`, as large as `size` (at 100 %), smaller when it does not fit. How high it became.
pub fn write(hwnd: HWND, dc: HDC, text: &str, mut r: RECT, size: i32, colour: u32, bold: bool, right: bool) -> i32 {
    let mut units: Vec<u16> = text.encode_utf16().collect();
    if units.is_empty() {
        return 0;
    }
    for size in [size, size * 5 / 6, size * 2 / 3, size / 2] {
        unsafe {
            let font = font_with(hwnd, size, if bold { 600 } else { 400 });
            let old = SelectObject(dc, font.into());
            let mut need = RECT { bottom: r.top, ..r };
            let how = if right { DT_RIGHT | DT_SINGLELINE } else { DT_WORDBREAK } | DT_NOPREFIX;
            DrawTextW(dc, &mut units, &mut need, how | DT_CALCRECT);
            let fits = need.bottom <= r.bottom && need.right - need.left <= r.right - r.left || size == size / 2;
            if fits || size <= 14 {
                SetBkMode(dc, TRANSPARENT);
                SetTextColor(dc, COLORREF(colour));
                DrawTextW(dc, &mut units, &mut r, how);
            }
            SelectObject(dc, old);
            let _ = DeleteObject(font.into());
            if fits || size <= 14 {
                return need.bottom - r.top;
            }
        }
    }
    0
}

/// The head and the list, on a sheet of their own that is then put there at once. Without `all` only what the time changed, `shown`: how far the
/// bar is, and the seconds.
fn board(hwnd: HWND, dc: HDC, state: &Value, since: u64, all: bool, shown: &mut (i32, f64)) {
    let (r, px) = inside(hwnd);
    let text = |k: &str| state[k].as_str().unwrap_or("").to_string();
    let gone = now_ms().saturating_sub(since) as f64 / 1000.0;
    let end = state["end"] == true;
    let wide = r.right - list_width(hwnd);
    let draw = |area: RECT, paint: &dyn Fn(HDC)| unsafe {
        let (w, h) = (area.right - area.left, area.bottom - area.top);
        let sheet = CreateCompatibleDC(Some(dc));
        let bitmap = CreateCompatibleBitmap(dc, w.max(1), h.max(1));
        let old = SelectObject(sheet, bitmap.into());
        let _ = SetViewportOrgEx(sheet, -area.left, -area.top, None);
        FillRect(sheet, &area, HBRUSH(GetStockObject(WHITE_BRUSH).0));
        paint(sheet);
        let _ = SetViewportOrgEx(sheet, 0, 0, None);
        let _ = BitBlt(dc, area.left, area.top, w, h, Some(sheet), 0, 0, SRCCOPY);
        SelectObject(sheet, old);
        let _ = DeleteObject(bitmap.into());
        let _ = DeleteDC(sheet);
    };
    let fill = |dc: HDC, r: RECT, c: u32| unsafe {
        let brush = CreateSolidBrush(COLORREF(c));
        FillRect(dc, &r, brush);
        let _ = DeleteObject(brush.into());
    };
    const DARK: u32 = 0x0020_2020;
    const BLUE: u32 = 0x00c0_5a10;
    let huge = text("huge");
    let n = |k: &str| state[k].as_f64().unwrap_or(0.0);
    let part = if n("seconds") > 0.0 { n("from") + (n("to") - n("from")) * (gone / n("seconds")).min(1.0) } else { n("to") };
    let bar = (r.right as f64 * part) as i32;
    let of = if huge.is_empty() { n("left") } else { n("count") / 1000.0 };
    let seconds = (of - gone).ceil().max(0.0);
    let (bar_moved, ticked) = (all || bar != shown.0, all || seconds != shown.1);
    *shown = (bar, seconds);
    if all || ticked && !huge.is_empty() {
        draw(RECT { left: 0, top: 0, right: r.right, bottom: px(HEAD - 6) }, &|dc| {
        let line = RECT { left: px(16), top: px(6), right: r.right - px(16), bottom: px(HEAD - 14) };
        if huge.is_empty() {
            let used = write(hwnd, dc, &text("title"), RECT { bottom: px(52), ..line }, 34, DARK, true, false);
            write(hwnd, dc, &text("line"), RECT { top: line.top + used + px(4), ..line }, 28, 0x0050_5050, false, false);
        } else {
            // From his place he has to see that it is his turn.
            write(hwnd, dc, &huge, RECT { right: r.right - px(150), ..line }, 64, 0x0020_20c0, true, false);
            write(hwnd, dc, &seconds.to_string(), RECT { left: r.right - px(140), ..line }, 84, 0x0020_20c0, true, true);
        }
        });
    }
    if bar_moved {
        draw(RECT { left: 0, top: px(HEAD - 6), right: r.right, bottom: px(HEAD) }, &|dc| {
            fill(dc, RECT { left: 0, top: px(HEAD - 6), right: r.right, bottom: px(HEAD) }, 0x00e6_e6e6);
            fill(dc, RECT { left: 0, top: px(HEAD - 6), right: bar, bottom: px(HEAD) }, BLUE);
        });
    }
    if ticked && !end && state["left"].is_number() && huge.is_empty() {
        let area = if state["wide"] == true { RECT { left: r.right - px(130), top: px(8), right: r.right - px(16), bottom: px(52) } } else { RECT { left: wide + px(16), top: r.bottom - px(46), right: r.right - px(14), bottom: r.bottom - px(4) } };
        draw(area, &|dc| drop(write(hwnd, dc, &format!("{seconds} s"), area, 28, 0x0080_8080, false, true)));
    }
    if !all || state["wide"] == true {
        return;
    }
    draw(RECT { left: wide, top: px(HEAD), right: r.right, bottom: r.bottom - if end { px(64) } else { px(46) } }, &|dc| {
        fill(dc, RECT { left: wide, top: px(HEAD), right: wide + px(1), bottom: r.bottom }, 0x00d8_d8d8);
        let done: Vec<Value> = state["done"].as_array().cloned().unwrap_or_default();
        let room = (r.bottom - px(HEAD) - px(if end { 72 } else { 56 })) / (done.len().max(9) as i32);
        let high = room.min(px(46));
        for (i, d) in done.iter().enumerate() {
            let line = RECT { left: wide + px(16), top: px(HEAD + 10) + i as i32 * high, right: r.right - px(14), bottom: px(HEAD + 10) + (i as i32 + 1) * high };
            let ok = d[0] == true;
            // Drawn, not written: no font is asked for it.
            unsafe {
                let pen = CreatePen(PS_SOLID, px(4), COLORREF(if ok { 0x0040_8020 } else { 0x0020_20c0 }));
                let old = SelectObject(dc, pen.into());
                let at = |x: i32, y: i32| POINT { x: line.left + px(x), y: line.top + px(y) };
                if ok {
                    let _ = Polyline(dc, &[at(2, 19), at(9, 27), at(23, 9)]);
                } else {
                    let _ = Polyline(dc, &[at(4, 10), at(21, 27)]);
                    let _ = Polyline(dc, &[at(21, 10), at(4, 27)]);
                }
                SelectObject(dc, old);
                let _ = DeleteObject(pen.into());
            }
            let middle = line.left + (line.right - line.left) * 58 / 100;
            write(hwnd, dc, d[1].as_str().unwrap_or(""), RECT { left: line.left + px(36), right: middle, ..line }, 28, DARK, false, false);
            write(hwnd, dc, d[2].as_str().unwrap_or(""), RECT { left: middle, ..line }, 28, 0x0050_5050, false, true);
        }
    });
}

/// The canvas: a pale original, or at the end what was drawn.
fn canvas(hwnd: HWND, dc: HDC) {
    if easel::active() {
        return easel::paint(hwnd, dc);
    }
    let (r, px) = inside(hwnd);
    let (state, original) = (sheet(|s| s.state.clone()), WINDOW.with_borrow(|w| w.original.clone()));
    let wide = r.right - list_width(hwnd);
    let lines = |lines: &[Vec<POINT>], colour: u32| unsafe {
        let old = SelectObject(dc, GetStockObject(DC_PEN));
        SetDCPenColor(dc, COLORREF(colour));
        for l in lines.iter().filter(|l| l.len() > 1) {
            let _ = Polyline(dc, l);
        }
        SelectObject(dc, old);
    };
    lines(&original, 0x00e8_ddd0);
    let pictures = state["pictures"].as_array().cloned().unwrap_or_default();
    if pictures.is_empty() {
        return;
    }
    let (across, high) = (if pictures.len() > 1 { 2 } else { 1 }, r.bottom - px(HEAD) - px(64));
    let down = pictures.len().div_ceil(across);
    let (w, h) = (wide / across as i32, high / down as i32);
    for (i, p) in pictures.iter().enumerate() {
        let (x, y) = ((i % across) as i32 * w, px(HEAD) + (i / across) as i32 * h);
        if p["kind"] == "still" {
            easel::paint_kept(dc, Rect { x: x + px(8), y: y + px(8), width: w - px(16), height: h - px(16) });
            continue;
        }
        let of = |k: usize| p["size"][k].as_f64().unwrap_or(1.0).max(1.0);
        let k = ((w - px(12)) as f64 / of(0)).min((h - px(12)) as f64 / of(1));
        let all: Vec<Vec<POINT>> = p["lines"].as_array().into_iter().flatten().map(|l| l.as_array().into_iter().flatten().map(|q| POINT { x: x + px(6) + (q[0].as_f64().unwrap_or(0.0) * k) as i32, y: y + px(6) + (q[1].as_f64().unwrap_or(0.0) * k) as i32 }).collect()).collect();
        lines(&all, 0x00c0_5a10);
        let place = |q: &Value| POINT { x: x + px(6) + (q[0].as_f64().unwrap_or(0.0) * k) as i32, y: y + px(6) + (q[1].as_f64().unwrap_or(0.0) * k) as i32 };
        let red: Vec<Vec<POINT>> = p["red"].as_array().into_iter().flatten().map(|l| l.as_array().into_iter().flatten().map(place).collect()).collect();
        lines(&red, 0x0020_20c0);
        for l in p["labels"].as_array().into_iter().flatten() {
            let (at, half) = (place(l), px(30));
            write(hwnd, dc, l[2].as_str().unwrap_or(""), RECT { left: at.x - half, top: at.y - px(9), right: at.x + (half as f64 * 0.45) as i32, bottom: at.y + px(12) }, 14, 0x0050_5050, false, true);
        }
    }
    write(hwnd, dc, state["number"].as_str().unwrap_or(""), RECT { left: px(16), top: r.bottom - px(52), right: wide - px(if state["own"].is_string() { OWN + 32 } else { 16 }), bottom: r.bottom - px(8) }, 20, 0x0080_8080, false, false);
}

fn note(kind: String, x: i32, y: i32, keys: u32) {
    let down = |k: VIRTUAL_KEY| unsafe { GetKeyState(k.0 as i32) } < 0;
    let ours = unsafe { GetMessageExtraInfo() }.0 as usize == super::TAG;
    let mods = (down(VK_SHIFT) as u32) << 2 | (down(VK_CONTROL) as u32) << 3 | (down(VK_MENU) as u32) << 5 | (down(VK_SPACE) as u32) << 6;
    WINDOW.with_borrow_mut(|w| w.got.push(Got { ms: now_ms(), kind, x, y, flags: keys & 31 | mods | if ours { 0 } else { FOREIGN } }));
}

/// Where the pointer was since the last movement that came here: Windows keeps it, also when it hands on only the last one.
fn between(x: i32, y: i32) {
    let time = unsafe { GetMessageTime() } as u32;
    let from = WINDOW.with_borrow_mut(|w| std::mem::replace(&mut w.last, (x, y, time)));
    let now = MOUSEMOVEPOINT { x: x & 0xffff, y: y & 0xffff, time, dwExtraInfo: 0 };
    let mut were = [MOUSEMOVEPOINT::default(); 64];
    let n = unsafe { GetMouseMovePointsEx(std::mem::size_of::<MOUSEMOVEPOINT>() as u32, &now, &mut were, GMMP_USE_DISPLAY_POINTS) };
    let signed = |v: i32| if v >= 0x8000 { v - 0x1_0000 } else { v };
    let mut missed: Vec<(i32, i32)> = were.iter().take(n.max(0) as usize).skip(1).map(|p| (signed(p.x), signed(p.y), p.time)).take_while(|p| *p != from && p.2 >= from.2).map(|p| (p.0, p.1)).collect();
    missed.reverse();
    WINDOW.with_borrow_mut(|w| w.got.extend(missed.into_iter().map(|(x, y)| Got { ms: now_ms(), kind: "merged".into(), x, y, flags: 0 })));
}

fn low(l: LPARAM) -> (i32, i32) {
    ((l.0 & 0xffff) as i16 as i32, (l.0 >> 16 & 0xffff) as i16 as i32)
}

/// An error in here must not end the program without a word, as Windows' own call has no way to hand it on.
unsafe extern "system" fn procedure(hwnd: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    report::guard(|| handles(hwnd, message, wparam, lparam)).unwrap_or_else(|e| {
        report::stderr(&format!("the test window, message 0x{message:X}: {e}"));
        LRESULT(0)
    })
}

fn handles(hwnd: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    let on_screen = || {
        let (x, y) = low(lparam);
        let mut p = POINT { x, y };
        let _ = unsafe { ClientToScreen(hwnd, &mut p) };
        (p.x, p.y)
    };
    let done = LRESULT(0);
    match message {
        WM_ASKED => {
            let asked = std::mem::take(&mut *report::lock(&ASKED));
            for (ask, to) in asked {
                let said = report::guard(|| answer(hwnd, &ask)).unwrap_or_else(|e| json!({ "error": e }));
                match to {
                    Some(to) => drop(to.send(said)),
                    None => {
                        let mut out = std::io::stdout();
                        if let Err(e) = writeln!(out, "{said}").and_then(|()| out.flush()) {
                            report::stderr(&format!("cannot answer: {e}"));
                        }
                    }
                }
            }
            done
        }
        WM_GAME => {
            plays(hwnd);
            done
        }
        pick::WM_PICK => {
            pick::goes_on(hwnd, wparam.0);
            done
        }
        WM_COMMAND if wparam.0 >> 16 == BN_CLICKED as usize && lparam.0 != 0 && easel::active() => {
            if let Some(id) = easel::clicked(hwnd, lparam.0).filter(|id| !id.is_empty()) {
                WINDOW.with_borrow_mut(|w| w.chosen = Some(id));
            }
            done
        }
        WM_CLOSE if easel::active() => {
            WINDOW.with_borrow_mut(|w| w.chosen = Some("close".into()));
            done
        }
        WM_MOUSEMOVE | WM_LBUTTONDOWN | WM_LBUTTONDBLCLK | WM_LBUTTONUP if easel::active() => {
            let (x, y) = low(lparam);
            easel::pointer(hwnd, message, x, y, wparam.0 & 1 != 0);
            CHANGED.notify_one();
            done
        }
        WM_MOUSEMOVE => {
            let (x, y) = on_screen();
            if wparam.0 & 1 != 0 {
                between(x, y);
            }
            note("move".into(), x, y, wparam.0 as u32);
            if wparam.0 & 1 != 0 {
                let (cx, cy) = low(lparam);
                let first = sheet(|s| {
                    if s.state["end"] == true {
                        return false;
                    }
                    let first = s.ink.iter().all(|l| l.len() < 2);
                    match s.ink.last_mut() { Some(l) => l.push(POINT { x: cx, y: cy }), None => s.ink.push(vec![POINT { x: cx, y: cy }]) }
                    first
                });
                if first {
                    CHANGED.notify_one();
                }
                let until = std::time::Instant::now() + std::time::Duration::from_micros(BUSY.load(Ordering::SeqCst));
                while std::time::Instant::now() < until {
                    std::hint::spin_loop();
                }
            }
            done
        }
        WM_LBUTTONDOWN | WM_LBUTTONDBLCLK | WM_RBUTTONDOWN | WM_MBUTTONDOWN | WM_LBUTTONUP | WM_RBUTTONUP | WM_MBUTTONUP => {
            let (x, y) = on_screen();
            let kind = match message {
                WM_LBUTTONDOWN => "down:left",
                WM_LBUTTONDBLCLK => "double:left",
                WM_RBUTTONDOWN => "down:right",
                WM_MBUTTONDOWN => "down:middle",
                WM_LBUTTONUP => "up:left",
                WM_RBUTTONUP => "up:right",
                _ => "up:middle",
            };
            note(kind.into(), x, y, wparam.0 as u32);
            if matches!(message, WM_LBUTTONDOWN | WM_LBUTTONDBLCLK) {
                if let Some(g) = report::lock(&GAME).as_mut() {
                    let (cx, cy) = low(lparam);
                    g.board.down(Point { x: cx - g.at.x, y: cy - g.at.y }, now_ms());
                }
                plays(hwnd);
            }
            // The number under the drawings: the same ones again.
            if message == WM_LBUTTONUP && at_the_end() {
                let ((r, px), (cx, cy)) = (inside(hwnd), low(lparam));
                if cy > r.bottom - px(60) && cx < r.right - list_width(hwnd) {
                    WINDOW.with_borrow_mut(|w| w.chosen = Some("same".into()));
                }
            }
            unsafe {
                if message == WM_LBUTTONDOWN || message == WM_LBUTTONDBLCLK {
                    WINDOW.with_borrow_mut(|w| w.last = (x, y, GetMessageTime() as u32));
                    let (cx, cy) = low(lparam);
                    sheet(|s| s.ink.push(vec![POINT { x: cx, y: cy }]));
                    SetCapture(hwnd);
                    let _ = SetFocus(Some(hwnd));
                } else if message == WM_LBUTTONUP {
                    let _ = ReleaseCapture();
                }
            }
            done
        }
        WM_MOUSEWHEEL => {
            note("wheel".into(), 0, (wparam.0 >> 16 & 0xffff) as i16 as i32, wparam.0 as u32);
            done
        }
        WM_MOUSEHWHEEL => {
            note("wheel".into(), (wparam.0 >> 16 & 0xffff) as i16 as i32, 0, wparam.0 as u32);
            done
        }
        // Also those with Alt: the window has no menu they could open.
        WM_KEYDOWN | WM_SYSKEYDOWN | WM_KEYUP | WM_SYSKEYUP => {
            note(format!("{}:{}", if matches!(message, WM_KEYDOWN | WM_SYSKEYDOWN) { "key" } else { "keyup" }, wparam.0), 0, 0, 0);
            done
        }
        WM_SYSCHAR | WM_CHAR => done,
        WM_POINTERDOWN | WM_POINTERUPDATE | WM_POINTERUP => {
            let (x, y) = low(lparam);
            let mut kind = POINTER_INPUT_TYPE::default();
            let _ = unsafe { GetPointerType((wparam.0 & 0xffff) as u32, &mut kind) };
            let name = match kind { PT_PEN => "pen", PT_TOUCH => "touch", _ => "pointer" };
            note(name.into(), x, y, 0);
            let id = (wparam.0 & 0xffff) as u32;
            WINDOW.with_borrow_mut(|w| if let Some(g) = w.got.last_mut() { g.flags = g.flags & 0xff | fingers::flags(id, message == WM_POINTERDOWN, message == WM_POINTERUP) });
            // Each finger draws a line of its own.
            let mut p = POINT { x, y };
            let _ = unsafe { ScreenToClient(hwnd, &mut p) };
            let from = WINDOW.with_borrow_mut(|w| if message == WM_POINTERUP { w.fingers.remove(&id) } else { w.fingers.insert(id, p) });
            if let (Some(from), true) = (from, message != WM_POINTERDOWN) {
                sheet(|s| if s.state["end"] != true { s.ink.insert(0, vec![from, p]) });
                CHANGED.notify_one();
            }
            done
        }
        WM_COMMAND if wparam.0 >> 16 == BN_CLICKED as usize && WINDOW.with_borrow(|w| w.choices.iter().any(|c| c.0 as isize == lparam.0)) => {
            WINDOW.with_borrow_mut(|w| {
                let which = w.choices.iter().position(|c| c.0 as isize == lparam.0).unwrap_or(2);
                if which == 0 {
                    let text = sheet(|s| s.state["copy"].as_str().unwrap_or("").replace('\n', "\r\n"));
                    let _ = super::to_clipboard(Some(hwnd), 13, &text.encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect::<Vec<u8>>());
                } else {
                    w.chosen = Some(["copy", "again", "close", "own"][which].into());
                }
            });
            done
        }
        WM_CLOSE if at_the_end() => {
            WINDOW.with_borrow_mut(|w| w.chosen = Some("close".into()));
            done
        }
        WM_COMMAND if wparam.0 >> 16 == BN_CLICKED as usize && lparam.0 != 0 && WINDOW.with_borrow(|w| w.button.0 as isize == lparam.0) => {
            note("button".into(), 0, 0, 0);
            done
        }
        // It is placed exactly, whatever the screen's scale.
        WM_DPICHANGED => done,
        WM_SIZE => {
            let (_, field, button) = parts(hwnd);
            WINDOW.with_borrow(|w| unsafe {
                let _ = SetWindowPos(w.edit, None, field.x, field.y, field.width, field.height, SWP_NOZORDER);
                let _ = SetWindowPos(w.button, None, button.x, button.y, button.width, button.height, SWP_NOZORDER);
            });
            done
        }
        WM_PAINT => {
            unsafe {
                let mut ps = PAINTSTRUCT::default();
                let dc = BeginPaint(hwnd, &mut ps);
                canvas(hwnd, dc);
                let _ = EndPaint(hwnd, &ps);
            }
            draw_all();
            // The game was wiped away with the rest.
            if let Some(g) = report::lock(&GAME).as_mut() {
                g.shown = None;
            }
            done
        }
        WM_DESTROY => {
            unsafe { PostQuitMessage(0) };
            done
        }
        _ => unsafe { DefWindowProcW(hwnd, message, wparam, lparam) },
    }
}

pub fn font_for(hwnd: HWND, size: i32) -> HFONT {
    font_with(hwnd, size, 400)
}
pub(super) fn font_with(hwnd: HWND, size: i32, weight: i32) -> HFONT {
    unsafe {
        let height = -(size * GetDpiForWindow(hwnd).max(96) as i32 / 96);
        CreateFontW(height, 0, 0, 0, weight, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, 0, w!("Segoe UI"))
    }
}

fn rect(r: Rect) -> Value {
    json!([r.x, r.y, r.width, r.height])
}

/// A window like any other from now on. The one he went to meanwhile stays before it.
fn rests(hwnd: HWND) {
    unsafe {
        let front = GetForegroundWindow();
        let keep = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE;
        let _ = SetWindowPos(hwnd, Some(HWND_NOTOPMOST), 0, 0, 0, 0, keep);
        if !front.0.is_null() && front != hwnd {
            let _ = SetWindowPos(hwnd, Some(front), 0, 0, 0, 0, keep);
        }
    }
}

fn answer(hwnd: HWND, ask: &Value) -> Value {
    let n = |i: usize| ask["at"][i].as_i64().unwrap_or(0) as i32;
    let edit = WINDOW.with_borrow(|w| w.edit);
    unsafe {
        match ask["op"].as_str().unwrap_or("") {
            "place" => {
                if IsIconic(hwnd).as_bool() {
                    let _ = ShowWindow(hwnd, SW_RESTORE);
                }
                // Twice: on a screen with another scale the first one may be changed on the way.
                for _ in 0..2 {
                    let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), n(0), n(1), n(2), n(3), SWP_SHOWWINDOW | SWP_NOACTIVATE);
                }
                let _ = InvalidateRect(Some(hwnd), None, true);
                let _ = UpdateWindow(hwnd);
                let font = font_for(hwnd, 14);
                SendMessageW(edit, WM_SETFONT, Some(WPARAM(font.0 as usize)), Some(LPARAM(1)));
                let _ = SetForegroundWindow(hwnd);
                let (canvas, ..) = parts(hwnd);
                json!({ "id": hwnd.0 as isize, "canvas": rect(canvas), "field": rect(place_of(edit)), "button": rect(place_of(WINDOW.with_borrow(|w| w.button))) })
            }
            "front" if ask["on"] == true => {
                if IsIconic(hwnd).as_bool() {
                    let _ = ShowWindow(hwnd, SW_RESTORE);
                }
                let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
                let _ = SetForegroundWindow(hwnd);
                json!({})
            }
            "front" => {
                rests(hwnd);
                json!({})
            }
            "take" => {
                let got = WINDOW.with_borrow_mut(|w| std::mem::take(&mut w.got));
                json!({ "got": got.iter().map(|g| json!([g.ms, g.kind, g.x, g.y, g.flags])).collect::<Vec<_>>() })
            }
            "busy" => {
                BUSY.store(ask["us"].as_u64().unwrap_or(0), Ordering::SeqCst);
                json!({})
            }
            "text" => {
                let mut buffer = vec![0u16; GetWindowTextLengthW(edit) as usize + 1];
                let n = GetWindowTextW(edit, &mut buffer) as usize;
                json!({ "text": String::from_utf16_lossy(&buffer[..n]) })
            }
            "clear" => {
                let _ = SetWindowTextW(edit, w!(""));
                json!({})
            }
            "show" => {
                let new = ask["state"].clone();
                let end = new["end"] == true;
                sheet(|s| {
                    if new["title"].is_string() || end {
                        (s.state, s.since) = (new, now_ms());
                    } else {
                        // Only the sentence is another one.
                        s.state["line"] = new["line"].clone();
                    }
                    s.ink.clear();
                });
                WINDOW.with_borrow_mut(|w| w.original.clear());
                if end {
                    let (r, px) = inside(hwnd);
                    let (edit, button, choices, names) = WINDOW.with_borrow(|w| (w.edit, w.button, w.choices, sheet(|s| (s.state["buttons"].clone(), s.state["own"].clone()))));
                    let _ = ShowWindow(edit, SW_HIDE);
                    let _ = ShowWindow(button, SW_HIDE);
                    let left = r.right - list_width(hwnd);
                    let wide = (r.right - left - px(32)) / 3;
                    let font = font_for(hwnd, 20);
                    for (i, c) in choices.into_iter().enumerate() {
                        // A picture of his own, below the photo and its drawing.
                        let own = i == 3;
                        if own && !names.1.is_string() {
                            continue;
                        }
                        let name: Vec<u16> = if own { &names.1 } else { &names.0[i] }.as_str().unwrap_or(["Copy result", "Again", "Close", ""][i]).encode_utf16().chain([0]).collect();
                        let (x, wide) = if own { (left - px(OWN + 16), px(OWN)) } else { (left + px(10) + i as i32 * (wide + px(6)), wide) };
                        let _ = SetWindowTextW(c, PCWSTR(name.as_ptr()));
                        SendMessageW(c, WM_SETFONT, Some(WPARAM(font.0 as usize)), Some(LPARAM(1)));
                        let _ = SetWindowPos(c, None, x, r.bottom - px(54), wide, px(44), SWP_NOZORDER | SWP_SHOWWINDOW);
                    }
                    // He reads it as long as he likes; other windows may be before it now.
                    rests(hwnd);
                }
                let _ = InvalidateRect(Some(hwnd), None, true);
                json!({})
            }
            "original" => {
                let mut at = POINT::default();
                let _ = ClientToScreen(hwnd, &mut at);
                let all = ask["strokes"].as_array().into_iter().flatten().map(|l| l.as_array().into_iter().flatten().map(|p| POINT { x: p[0].as_i64().unwrap_or(0) as i32 - at.x, y: p[1].as_i64().unwrap_or(0) as i32 - at.y }).collect()).collect();
                WINDOW.with_borrow_mut(|w| w.original = all);
                let _ = InvalidateRect(Some(hwnd), None, true);
                let _ = UpdateWindow(hwnd);
                json!({})
            }
            "room" => {
                let (edit, button) = WINDOW.with_borrow(|w| (w.edit, w.button));
                let _ = ShowWindow(edit, SW_HIDE);
                let _ = ShowWindow(button, SW_HIDE);
                easel::answer(hwnd, ask).unwrap_or_default()
            }
            "keep" => {
                let (edit, button) = WINDOW.with_borrow(|w| (w.edit, w.button));
                let r = easel::answer(hwnd, ask).unwrap_or_default();
                let _ = ShowWindow(edit, SW_SHOWNA);
                let _ = ShowWindow(button, SW_SHOWNA);
                r
            }
            "game" if ask["over"] == true => json!({ "over": report::lock(&GAME).as_ref().is_none_or(|g| g.board.over(now_ms())) }),
            "game" => {
                let mut at = POINT::default();
                let _ = ClientToScreen(hwnd, &mut at);
                let began = now_ms();
                *report::lock(&GAME) = Some(Game { board: games::game(ask, began), at: Rect { x: n(0) - at.x, y: n(1) - at.y, width: n(2), height: n(3) }, shown: None, count: ask["count"].as_str().unwrap_or("").into(), counted: (0, 0) });
                let id = hwnd.0 as isize;
                std::thread::spawn(move || turns(id));
                json!({ "began": began })
            }
            "game over" => report::lock(&GAME).take().map(|g| g.board.report()).unwrap_or_default(),
            "chosen" => json!({ "chosen": WINDOW.with_borrow_mut(|w| w.chosen.take()) }),
            "elsewhere" => {
                let other = WINDOW.with_borrow(|w| w.other);
                let r = place_of(hwnd);
                let _ = SetWindowPos(other, Some(HWND_TOPMOST), r.x + 20, (r.y - 90).max(0), 260, 80, SWP_NOACTIVATE | if ask["on"] == true { SWP_SHOWWINDOW } else { SWP_HIDEWINDOW });
                let _ = SetForegroundWindow(if ask["on"] == true { other } else { hwnd });
                json!({ "id": other.0 as isize })
            }
            _ => easel::answer(hwnd, ask).unwrap_or(json!({ "error": "unknown" })),
        }
    }
}

type Made = (HWND, HWND);

/// The window and the small other one, on this thread.
fn make() -> Result<Made, String> {
    unsafe {
        let module = GetModuleHandleW(None).map_err(|e| format!("GetModuleHandle: {e}"))?;
        let class = WNDCLASSW { style: CS_DBLCLKS, lpfnWndProc: Some(procedure), hInstance: module.into(), lpszClassName: w!("PkmHandsTest"), hbrBackground: HBRUSH(GetStockObject(WHITE_BRUSH).0), hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(), ..Default::default() };
        // The second time in this program it is there already.
        let registered = if RegisterClassW(&class) == 0 { Some(windows::core::Error::from_thread()) } else { None };
        let window = |style: WINDOW_STYLE, class: PCWSTR, text: PCWSTR, parent: Option<HWND>| CreateWindowExW(WINDOW_EX_STYLE(0), class, text, style, 0, 0, 640, 480, parent, None, Some(module.into()), None);
        let hwnd = window(WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX | WS_CLIPCHILDREN, w!("PkmHandsTest"), w!("PKM · Mouse and keyboard"), None).map_err(|e| format!("Windows did not make the window: {e}{}", registered.map(|r| format!("; its class: {r}")).unwrap_or_default()))?;
        let edit = window(WS_CHILD | WS_VISIBLE | WS_BORDER | WS_VSCROLL | WINDOW_STYLE((ES_MULTILINE | ES_AUTOVSCROLL | ES_WANTRETURN) as u32), w!("EDIT"), w!(""), Some(hwnd)).map_err(|e| format!("Windows did not make the text field: {e}"))?;
        SendMessageW(edit, 0x00C5, Some(WPARAM(1_000_000)), None); // EM_SETLIMITTEXT
        let button = window(WS_CHILD | WS_VISIBLE, w!("BUTTON"), w!("OK"), Some(hwnd)).map_err(|e| format!("Windows did not make the button: {e}"))?;
        let other = window(WS_OVERLAPPED | WS_CAPTION, w!("STATIC"), w!("PKM · another window"), None).map_err(|e| format!("Windows did not make the other window: {e}"))?;
        let mut choices = [HWND::default(); 4];
        for c in &mut choices {
            *c = window(WS_CHILD, w!("BUTTON"), w!(""), Some(hwnd)).map_err(|e| format!("Windows did not make a button: {e}"))?;
        }
        WINDOW.with_borrow_mut(|w| *w = Window { edit, button, other, choices, ..Default::default() });
        let id = hwnd.0 as isize;
        std::thread::spawn(move || if let Err(e) = report::guard(|| paints(id)) { report::stderr(&format!("the white area is not drawn any more: {e}")) });
        Ok((hwnd, other))
    }
}

/// Until the window is gone; why, when Windows says so.
fn messages() -> Result<(), String> {
    let mut message = MSG::default();
    loop {
        match unsafe { GetMessageW(&mut message, None, 0, 0) }.0 {
            0 => return Ok(()),
            -1 => return Err(format!("GetMessage: {}", windows::core::Error::from_thread())),
            // Tab and Enter go from button to button.
            _ if easel::active() && !pick::open_now() && unsafe { IsDialogMessageW(GetAncestor(message.hwnd, GA_ROOT), &message) }.as_bool() => {}
            _ => unsafe {
                let _ = TranslateMessage(&message);
                DispatchMessageW(&message);
            },
        }
    }
}

/// The program `--target`. However it ends, it says why.
pub fn run() {
    #[cfg(feature = "pretend-screens")]
    if let Some(code) = std::env::var("PKM_TARGET_ENDS").ok().and_then(|c| c.parse().ok()) {
        std::process::exit(code);
    }
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
    let ends = |why: String, code: i32| {
        println!("{}", json!({ "error": why }));
        report::stderr(&why);
        std::process::exit(code)
    };
    let (hwnd, _) = match make() {
        Ok(made) => made,
        Err(e) => return ends(e, 3),
    };
    let id = hwnd.0 as isize;
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines() {
            let line = match line {
                Ok(line) => line,
                Err(e) => {
                    report::stderr(&format!("cannot read what is asked: {e}"));
                    std::process::exit(4);
                }
            };
            report::lock(&ASKED).push((serde_json::from_str(&line).unwrap_or(Value::Null), None));
            if let Err(e) = unsafe { PostMessageW(Some(HWND(id as _)), WM_ASKED, WPARAM(0), LPARAM(0)) } {
                report::stderr(&format!("the window does not hear: {e}"));
                std::process::exit(5);
            }
        }
        // The helper is gone.
        std::process::exit(0);
    });
    let end = messages();
    ends(end.err().unwrap_or_else(|| "the window was closed".into()), 6)
}

enum Way {
    /// A program of its own.
    Apart(Apart),
    /// A thread of the helper: its window, and the way to it.
    Inside(isize),
}

/// The helper's side.
pub struct Other {
    way: Way,
    id: isize,
}

impl Other {
    /// Err: all that is known about why it did not start.
    pub fn apart() -> Result<Other, Value> {
        let program = std::env::current_exe().map_err(|e| json!({ "step": "start", "why": e.to_string() }))?;
        let mut command = Command::new(program);
        // CREATE_NO_WINDOW: no console.
        command.arg("--target").creation_flags(0x0800_0000);
        let child = Apart::start(command, Duration::from_secs(5))?;
        policy::TEST.store(child.id(), Ordering::SeqCst);
        Ok(Other { way: Way::Apart(child), id: 0 })
    }

    /// The window in the helper itself.
    pub fn inside() -> Result<Other, String> {
        let (tx, rx) = channel();
        std::thread::spawn(move || {
            let made = report::guard(make).unwrap_or_else(Err);
            if let Ok((a, b)) = &made {
                policy::test_windows(vec![a.0 as isize, b.0 as isize]);
            }
            let ok = made.is_ok();
            let _ = tx.send(made.map(|m| m.0.0 as isize));
            if ok {
                if let Err(e) = messages() {
                    report::stderr(&e);
                }
            }
        });
        let window = rx.recv_timeout(Duration::from_secs(10)).map_err(|_| "the test window did not come up within 10 s".to_string())??;
        policy::TEST.store(std::process::id(), Ordering::SeqCst);
        Ok(Other { way: Way::Inside(window), id: 0 })
    }

    /// Which button he clicked under the result; Err: the window is gone.
    pub fn chosen(&mut self) -> Result<Option<String>, String> {
        self.ask(json!({ "op": "chosen" })).map(|v| v["chosen"].as_str().map(String::from))
    }

    pub fn failure(&self) -> Option<Value> {
        match &self.way { Way::Apart(a) => a.failure.clone(), Way::Inside(_) => None }
    }

    fn ask(&mut self, ask: Value) -> Result<Value, String> {
        let window = |e: String| format!("window: {e}");
        match &mut self.way {
            Way::Apart(a) => a.ask(&ask).map_err(window),
            Way::Inside(id) => {
                let (tx, rx) = channel();
                report::lock(&ASKED).push((ask, Some(tx)));
                unsafe { PostMessageW(Some(HWND(*id as _)), WM_ASKED, WPARAM(0), LPARAM(0)) }.map_err(|e| window(e.to_string()))?;
                let v = rx.recv_timeout(Duration::from_secs(10)).map_err(|_| window("no answer within 10 s".into()))?;
                if v["error"].is_null() { Ok(v) } else { Err(window(v["error"].as_str().unwrap_or("an error").into())) }
            }
        }
    }
    fn front(desktop: &mut dyn Desktop, id: isize) -> Result<(), String> {
        for _ in 0..8 {
            std::thread::sleep(std::time::Duration::from_millis(60));
            if desktop.front().is_some_and(|f| f.id == id) {
                return Ok(());
            }
            // It asked itself; a window of another program may only be brought up by who sent the last input.
            let _ = desktop.raise(id);
        }
        let w = desktop.foreground();
        Err(format!("front: Windows did not bring the test window to the front; in front is {} (window class {})", w.app, w.class))
    }
}

impl Drop for Other {
    fn drop(&mut self) {
        policy::TEST.store(0, Ordering::SeqCst);
        policy::test_windows(Vec::new());
        if let Way::Inside(id) = self.way {
            unsafe {
                let _ = PostMessageW(Some(HWND(id as _)), WM_CLOSE, WPARAM(0), LPARAM(0));
            }
        }
    }
}

impl Target for Other {
    fn place(&mut self, desktop: &mut dyn Desktop, at: Rect) -> Result<Place, String> {
        let r = self.ask(json!({ "op": "place", "at": [at.x, at.y, at.width, at.height] }))?;
        let rect = |k: &str| { let n = |i: usize| r[k][i].as_i64().unwrap_or(0) as i32; Rect { x: n(0), y: n(1), width: n(2), height: n(3) } };
        self.id = r["id"].as_i64().unwrap_or(0) as isize;
        Self::front(desktop, self.id)?;
        Ok(Place { id: self.id, canvas: rect("canvas"), field: rect("field"), button: rect("button") })
    }
    fn take(&mut self, _desktop: &mut dyn Desktop) -> Result<Vec<Got>, String> {
        let r = self.ask(json!({ "op": "take" }))?;
        Ok(r["got"].as_array().into_iter().flatten().map(|g| Got { ms: g[0].as_u64().unwrap_or(0), kind: g[1].as_str().unwrap_or("").into(), x: g[2].as_i64().unwrap_or(0) as i32, y: g[3].as_i64().unwrap_or(0) as i32, flags: g[4].as_u64().unwrap_or(0) as u32 }).collect())
    }
    fn busy(&mut self, _desktop: &mut dyn Desktop, us: u64) -> Result<(), String> {
        self.ask(json!({ "op": "busy", "us": us })).map(drop)
    }
    fn text(&mut self, _desktop: &mut dyn Desktop) -> Result<String, String> {
        Ok(self.ask(json!({ "op": "text" }))?["text"].as_str().unwrap_or("").into())
    }
    fn clear(&mut self, _desktop: &mut dyn Desktop) -> Result<(), String> {
        self.ask(json!({ "op": "clear" })).map(drop)
    }
    fn show(&mut self, state: &Value) -> Result<(), String> {
        self.ask(json!({ "op": "show", "state": state })).map(drop)
    }
    fn original(&mut self, strokes: &[Vec<Point>]) -> Result<(), String> {
        self.ask(json!({ "op": "original", "strokes": strokes.iter().map(|s| s.iter().map(|p| [p.x, p.y]).collect::<Vec<_>>()).collect::<Vec<_>>() })).map(drop)
    }
    fn ask(&mut self, _desktop: &mut dyn Desktop, what: &Value) -> Result<Value, String> {
        self.ask(what.clone())
    }
    fn game(&mut self, _desktop: &mut dyn Desktop, ask: Option<&Value>) -> Result<Value, String> {
        self.ask(ask.map_or(json!({ "op": "game over" }), |a| { let mut a = a.clone(); a["op"] = json!("game"); a }))
    }
    fn front(&mut self, desktop: &mut dyn Desktop, on: bool) -> Result<(), String> {
        self.ask(json!({ "op": "front", "on": on }))?;
        if on { Self::front(desktop, self.id) } else { Ok(()) }
    }
    fn elsewhere(&mut self, desktop: &mut dyn Desktop, on: bool) -> Result<(), String> {
        let id = self.ask(json!({ "op": "elsewhere", "on": on }))?["id"].as_i64().unwrap_or(0) as isize;
        Self::front(desktop, if on { id } else { self.id })
    }
}

/// `--press`: a helper that ends in the middle of its work, with Shift down.
pub fn press_and_end() {
    super::key_event(crate::core::keys::Key::Vk(VK_SHIFT.0), true);
    unsafe {
        let _ = windows::Win32::System::Threading::TerminateProcess(windows::Win32::System::Threading::GetCurrentProcess(), 1);
    }
}

/// Such a helper, and then the one that lets go of what it left (`--release`): whether Shift was down, and still is.
pub fn dies() -> Option<(bool, bool)> {
    let run = |arg: &str| std::env::current_exe().ok().and_then(|p| Command::new(p).arg(arg).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).creation_flags(0x0800_0000).status().ok());
    let down = || {
        std::thread::sleep(std::time::Duration::from_millis(60));
        unsafe { GetAsyncKeyState(VK_SHIFT.0 as i32) as u16 & 0x8000 != 0 }
    };
    run("--press")?;
    let was = down();
    run("--release");
    let is = down();
    if is {
        super::release_down();
    }
    Some((was, is))
}
