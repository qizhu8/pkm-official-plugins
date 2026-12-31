//! What the user sees while he shows PKM something: a red frame around the program and a small bar with what is written down, and the
//! microphone, Pause, Undo and Stop. Never active, never in a picture (core/show.rs blackens their place).
//! The bar stands beside the program where there is room; he can drag it elsewhere.

use super::{by_hand, client, draw, monitors, on_ui, place_of_message, rect_of, Letters, Paint, Sheet};
use crate::core::ink::{Font, Type};
use crate::core::overlay::{Color, Draw, Style};
use crate::core::report::{self, lock};
use crate::core::{Point, Rect};
use crate::show::{self, Stage};
use crate::Shared;
use serde_json::Value;
use std::cell::RefCell;
use std::sync::mpsc::channel;
use std::sync::{Arc, Mutex};
use windows::core::w;
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Input::KeyboardAndMouse::{RegisterHotKey, ReleaseCapture, SetCapture, UnregisterHotKey, MOD_NOREPEAT, VK_F8};
use windows::Win32::UI::WindowsAndMessaging::*;

const RED: Color = 0x001F_1FD0; // #d01f1f
const LIGHT_RED: Color = 0x0050_50DC;
const GREY: Color = 0x006C_645F; // #5f646c
const LIGHT_GREY: Color = 0x0088_817C;
const GREEN: Color = 0x0041_8B2E; // #2e8b41
const DARK_GREEN: Color = 0x002B_5E1F;
const WHITE: Color = 0x00FF_FFFF;
const EDGE: i32 = 4;

struct Told { at: Option<Rect>, here: bool, bar: Value }
struct Button { what: String, text: String, on: bool, rect: Rect }
#[derive(Default)]
struct Bar {
    edges: [isize; 4],
    window: isize,
    shared: Option<Arc<Shared>>,
    at: Option<Rect>,
    here: bool,
    bar: Value,
    steps: Vec<Draw>,
    buttons: Vec<Button>,
    size: (i32, i32),
    /// Where he dragged it, from the program's upper left corner.
    own: Option<(i32, i32)>,
    held: Option<(Point, (i32, i32))>,
}
thread_local!(static BAR: RefCell<Bar> = RefCell::default());
static AREAS: Mutex<Vec<Rect>> = Mutex::new(Vec::new());

struct Seen;
impl Stage for Seen {
    fn show(&mut self, at: Option<Rect>, here: bool, bar: &Value) -> Result<(), String> {
        let bar = bar.clone();
        on_ui(move || show(Told { at, here, bar }))
    }
    fn areas(&self) -> Vec<Rect> { lock(&AREAS).clone() }
}
impl Drop for Seen {
    fn drop(&mut self) {
        let _ = on_ui(|| {
            let (all, window) = BAR.with_borrow_mut(|b| { let b = std::mem::take(b); (b.edges, b.window) });
            unsafe {
                let _ = UnregisterHotKey(Some(HWND(window as _)), 1);
                for h in all.into_iter().chain([window]) { let _ = DestroyWindow(HWND(h as _)); }
            }
            lock(&AREAS).clear();
        });
    }
}

/// On the thread of the helper's other windows, which also hears his clicks on them.
pub fn stage(shared: Arc<Shared>) -> Result<Box<dyn Stage>, String> {
    let (ready, is) = channel();
    on_ui(move || { let _ = ready.send(unsafe { create(shared) }); })?;
    is.recv_timeout(std::time::Duration::from_secs(5)).map_err(|_| "Windows did not show the frame".to_string())??;
    Ok(Box::new(Seen))
}

unsafe fn create(shared: Arc<Shared>) -> Result<(), String> {
    unsafe {
        let instance: HINSTANCE = GetModuleHandleW(None).map_err(|e| e.message())?.into();
        let class = WNDCLASSW { lpfnWndProc: Some(proc), hInstance: instance, lpszClassName: w!("PKMDesktopShow"), hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(), ..Default::default() };
        // A second recording finds it registered already.
        RegisterClassW(&class);
        let make = |more: WINDOW_EX_STYLE| CreateWindowExW(WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED | more, w!("PKMDesktopShow"), w!(""), WS_POPUP, 0, 0, 1, 1, None, None, Some(instance), None).map_err(|e| format!("Windows did not make the frame: {e}"));
        let mut edges = [0isize; 4];
        for e in &mut edges {
            let h = make(WS_EX_TRANSPARENT)?;
            SetLayeredWindowAttributes(h, COLORREF(0), 235, LWA_ALPHA).map_err(|e| e.message())?;
            *e = h.0 as isize;
        }
        let bar = make(WINDOW_EX_STYLE(0))?;
        SetLayeredWindowAttributes(bar, COLORREF(0), 250, LWA_ALPHA).map_err(|e| e.message())?;
        // Another program may have F8 already; then the button is there.
        let _ = RegisterHotKey(Some(bar), 1, MOD_NOREPEAT, VK_F8.0 as u32);
        BAR.with_borrow_mut(|b| *b = Bar { edges, window: bar.0 as isize, shared: Some(shared), ..Default::default() });
        Ok(())
    }
}

fn scale_at(r: Rect) -> f64 { monitors().iter().find(|m| m.bounds.contains(r.center())).map_or(1.0, |m| m.scale) }

/// The bar's drawing for this state: a dot, what it is, what was done last, and the buttons.
fn lay(bar: &Value, here: bool, scale: f64) -> (Vec<Draw>, Vec<Button>, (i32, i32)) {
    let mut letters = Letters::new();
    let s = |n: i32| (n as f64 * scale).round() as i32;
    let mut width = |t: &str, bold: bool| letters.width(t, Font { px: s(if bold { 16 } else { 15 }), bold, emoji: false });
    let red = bar["state"] == "recording" && here;
    let (back, light) = if red { (RED, LIGHT_RED) } else { (GREY, LIGHT_GREY) };
    let high = s(36);
    let paused = bar["state"] == "paused";
    let words = if here || paused { bar["words"].as_str() } else { bar["away"].as_str() }.unwrap_or("");
    let more = if here || paused { bar["more"].as_str().unwrap_or("") } else { "" };
    let mut steps = Vec::new();
    let mut x = s(14);
    steps.push(Draw::Ellipse(Rect { x, y: high / 2 - s(5), width: s(10), height: s(10) }, WHITE));
    x += s(18);
    let w = width(words, true) + s(4);
    steps.push(Draw::Text { text: words.into(), rect: Rect { x, y: 0, width: w, height: high }, color: WHITE, bold: true, style: Style::Line });
    x += w + s(8);
    // His words come and go: the bar keeps its size meanwhile.
    let w = if bar["wide"] == true { s(350) } else { (width(more, false) + s(4)).min(s(380)) };
    if !more.is_empty() || bar["wide"] == true {
        steps.push(Draw::Text { text: more.into(), rect: Rect { x, y: 0, width: w, height: high }, color: WHITE, bold: false, style: Style::Line });
        x += w + s(10);
    }
    let mut buttons = Vec::new();
    for b in bar["buttons"].as_array().into_iter().flatten() {
        let (text, on) = (b["text"].as_str().unwrap_or(""), b["on"] == true);
        // The microphone that is on: green, with a level that moves while he speaks.
        let level = b["level"].as_f64();
        let bars = if level.is_some() { s(34) } else { 0 };
        let w = width(text, on) + s(22) + bars;
        let r = Rect { x, y: s(5), width: w, height: high - s(10) };
        steps.push(Draw::Fill(r, if on { GREEN } else { light }));
        if let Some(level) = level {
            for i in 0..5 {
                let h = s(4 + 3 * i);
                let full = level * 5.0 > i as f64 + 0.2;
                steps.push(Draw::Fill(Rect { x: x + s(8) + i * s(5), y: r.y + (r.height + s(16)) / 2 - h, width: s(3), height: h }, if full { WHITE } else { DARK_GREEN }));
            }
        }
        steps.push(Draw::Text { text: text.into(), rect: Rect { x: r.x + bars, width: r.width - bars, ..r }, color: WHITE, bold: on, style: Style::Center });
        buttons.push(Button { what: b["do"].as_str().unwrap_or("").into(), text: text.into(), on, rect: r });
        x += w + s(5);
    }
    // What takes more words stands below: where his voice would go.
    let mut size = (x + s(5), high);
    for line in bar["below"].as_array().into_iter().flatten().filter_map(Value::as_str).take(3) {
        let w = (width(line, false) + s(8)).min(s(760));
        steps.push(Draw::Text { text: line.into(), rect: Rect { x: s(14), y: size.1, width: w, height: s(24) }, color: WHITE, bold: false, style: Style::Line });
        size = (size.0.max(w + s(28)), size.1 + s(24));
    }
    if size.1 > high { size.1 += s(8) }
    steps.insert(0, Draw::Fill(Rect { x: 0, y: 0, width: size.0, height: size.1 }, back));
    (steps, buttons, size)
}

/// Beside the program where there is room: below, above, else over its title.
fn stand(at: Rect, size: (i32, i32), own: Option<(i32, i32)>) -> Point {
    let all = monitors();
    let m = all.iter().find(|m| m.bounds.contains(at.center())).or(all.first()).map(|m| m.work).unwrap_or(at);
    let keep = |p: Point| Point { x: p.x.clamp(m.x, (m.x + m.width - size.0).max(m.x)), y: p.y.clamp(m.y, (m.y + m.height - size.1).max(m.y)) };
    if let Some((x, y)) = own { return keep(Point { x: at.x + x, y: at.y + y }); }
    let x = at.x + (at.width - size.0) / 2;
    if at.y + at.height + EDGE + size.1 + 4 <= m.y + m.height { return keep(Point { x, y: at.y + at.height + EDGE + 4 }); }
    if at.y - EDGE - size.1 - 4 >= m.y { return keep(Point { x, y: at.y - EDGE - size.1 - 4 }); }
    keep(Point { x, y: at.y + 2 })
}

fn show(t: Told) {
    let (edges, window, own) = BAR.with_borrow_mut(|b| { (b.at, b.here, b.bar) = (t.at, t.here, t.bar.clone()); (b.edges, b.window, b.own) });
    let hwnd = HWND(window as _);
    let Some(at) = t.at else {
        unsafe { for h in edges.into_iter().chain([window]) { let _ = ShowWindow(HWND(h as _), SW_HIDE); } }
        lock(&AREAS).clear();
        return;
    };
    let scale = scale_at(at);
    let (steps, buttons, size) = lay(&t.bar, t.here, scale);
    BAR.with_borrow_mut(|b| (b.steps, b.buttons, b.size) = (steps, buttons, size));
    let red = t.bar["state"] == "recording";
    let e = (EDGE as f64 * scale).round() as i32;
    let sides = [Rect { x: at.x - e, y: at.y - e, width: at.width + 2 * e, height: e }, Rect { x: at.x - e, y: at.y + at.height, width: at.width + 2 * e, height: e }, Rect { x: at.x - e, y: at.y, width: e, height: at.height }, Rect { x: at.x + at.width, y: at.y, width: e, height: at.height }];
    let mut areas = Vec::new();
    unsafe {
        for (h, r) in edges.into_iter().zip(sides) {
            let h = HWND(h as _);
            SetWindowLongPtrW(h, GWLP_USERDATA, if red { RED } else { GREY } as isize + 1);
            // He is in another program: no frame lies over that one.
            if t.here {
                // Of a maximized window the frame would be outside of the screen.
                let r = inside(r, at, e);
                let _ = SetWindowPos(h, Some(HWND_TOPMOST), r.x, r.y, r.width, r.height, SWP_NOACTIVATE | SWP_SHOWWINDOW);
                let _ = InvalidateRect(Some(h), None, true);
                areas.push(r);
            } else {
                let _ = ShowWindow(h, SW_HIDE);
            }
        }
        let p = stand(at, size, own);
        let round = CreateRoundRectRgn(0, 0, size.0 + 1, size.1 + 1, size.1, size.1);
        SetWindowRgn(hwnd, Some(round), true);
        if BAR.with_borrow(|b| b.held.is_none()) {
            if t.here {
                let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), p.x, p.y, size.0, size.1, SWP_NOACTIVATE | SWP_SHOWWINDOW);
            } else {
                // He works in another program: the bar is no longer before all others, and stands behind the window he went to.
                let _ = SetWindowPos(hwnd, None, p.x, p.y, size.0, size.1, SWP_NOACTIVATE | SWP_NOZORDER | SWP_SHOWWINDOW);
                rests(hwnd);
            }
        }
        let _ = InvalidateRect(Some(hwnd), None, false);
        let mut r = RECT::default();
        let _ = GetWindowRect(hwnd, &mut r);
        areas.push(rect_of(r));
    }
    *lock(&AREAS) = areas;
}
/// Without its flag alone it would come before what he has just opened.
unsafe fn rests(hwnd: HWND) {
    let (front, keep) = (GetForegroundWindow(), SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    let _ = SetWindowPos(hwnd, Some(HWND_NOTOPMOST), 0, 0, 0, 0, keep);
    if !front.0.is_null() && front != hwnd {
        let _ = SetWindowPos(hwnd, Some(front), 0, 0, 0, 0, keep);
    }
}
fn inside(r: Rect, at: Rect, e: i32) -> Rect {
    let on = monitors().iter().any(|m| m.bounds.contains(r.center()));
    if on { return r; }
    Rect { x: if r.x < at.x && r.width == e { at.x } else if r.x >= at.x + at.width { at.x + at.width - e } else { r.x }, y: if r.y < at.y && r.height == e { at.y } else if r.y >= at.y + at.height { at.y + at.height - e } else { r.y }, ..r }
}

unsafe extern "system" fn proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    report::guard(|| message(hwnd, msg, wparam, lparam)).unwrap_or(LRESULT(0))
}
fn press(what: &str) {
    // Beside this thread: the program may just be read, and the frame must not stand still for that.
    if let Some(shared) = BAR.with_borrow(|b| b.shared.clone()) { let what = what.to_string(); std::thread::spawn(move || show::button(&shared, &what)); }
}
fn message(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    let on_screen = || { let mut p = POINT::default(); unsafe { let _ = GetCursorPos(&mut p); } Point { x: p.x, y: p.y } };
    match msg {
        WM_HOTKEY => { press("pause"); LRESULT(0) }
        WM_MOUSEACTIVATE => LRESULT(MA_NOACTIVATE as isize),
        WM_ERASEBKGND => {
            let color = unsafe { GetWindowLongPtrW(hwnd, GWLP_USERDATA) };
            if color != 0 { let (width, height) = client(hwnd); draw(HDC(wparam.0 as _), &[Draw::Fill(Rect { x: 0, y: 0, width, height }, (color - 1) as Color)], 1.0); }
            LRESULT(1)
        }
        WM_PAINT => {
            let on = Paint::begin(hwnd);
            let (steps, at, mine) = BAR.with_borrow(|b| (b.steps.clone(), b.at, b.window == hwnd.0 as isize));
            let (width, height) = client(hwnd);
            if let Some(sheet) = mine.then(|| Sheet::new(width, height)).flatten() {
                draw(sheet.dc, &steps, at.map_or(1.0, scale_at));
                unsafe { let _ = BitBlt(on.2, 0, 0, width, height, Some(sheet.dc), 0, 0, SRCCOPY); }
            }
            LRESULT(0)
        }
        WM_LBUTTONDOWN => {
            let p = place_of_message(lparam);
            let button = BAR.with_borrow(|b| b.buttons.iter().any(|x| x.rect.contains(p)));
            if !button {
                let mut r = RECT::default();
                unsafe { let _ = GetWindowRect(hwnd, &mut r); SetCapture(hwnd); }
                BAR.with_borrow_mut(|b| b.held = Some((on_screen(), (r.left, r.top))));
            }
            LRESULT(0)
        }
        WM_MOUSEMOVE => {
            if let Some((from, (x, y))) = BAR.with_borrow(|b| b.held) {
                let p = on_screen();
                unsafe { let _ = SetWindowPos(hwnd, None, x + p.x - from.x, y + p.y - from.y, 0, 0, SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOZORDER); }
            }
            LRESULT(0)
        }
        WM_LBUTTONUP => {
            if BAR.with_borrow_mut(|b| b.held.take()).is_some() {
                let mut r = RECT::default();
                unsafe { let _ = ReleaseCapture(); let _ = GetWindowRect(hwnd, &mut r); }
                let r = rect_of(r);
                BAR.with_borrow_mut(|b| if let Some(at) = b.at { b.own = Some((r.x - at.x, r.y - at.y)) });
                let edges = lock(&AREAS).len().saturating_sub(1);
                let mut areas = lock(&AREAS);
                areas.truncate(edges);
                areas.push(r);
                return LRESULT(0);
            }
            let p = place_of_message(lparam);
            let what = BAR.with_borrow(|b| b.buttons.iter().find(|x| x.rect.contains(p)).map(|x| x.what.clone()));
            // Only his own hand: no program presses these.
            if let Some(what) = what.filter(|_| by_hand()) { press(&what); }
            LRESULT(0)
        }
        _ => unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) },
    }
}
/// For the tests by hand under Wine: what the bar says now.
#[allow(dead_code)]
pub fn told() -> Vec<(String, bool)> { BAR.with_borrow(|b| b.buttons.iter().map(|x| (x.text.clone(), x.on)).collect()) }
