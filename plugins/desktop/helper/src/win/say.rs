//! The field at the foot of the task list in which he says what should be different, while PKM works: typed, spoken, and with a picture (pasted, or a part of his screen
//! that he frames). It is a window of its own over the list, as it has to take the keys; the field in it is one of Windows, so that every input method works. From his first
//! click in it PKM stands still, until he sent it or left it empty.

use super::pick::{self, Picked};
use super::target::font_with;
use super::{apply, by_hand, hwnd, tell, view, visible, SHARED};
use crate::core::art::Pic;
use crate::core::overlay::{Cmd, Win};
use crate::core::Rect;
use crate::paint;
use serde_json::Value;
use std::cell::RefCell;
use std::sync::Mutex;
use windows::core::w;
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::System::DataExchange::IsClipboardFormatAvailable;
use windows::Win32::UI::Controls::EM_SETLIMITTEXT;
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::WindowsAndMessaging::*;

const FIELD: u32 = 0x3A2F33;
const EDGE: u32 = 0xFF8CB4;
const PLAIN: u32 = 0x52463F;
const MAIN: u32 = 0xFFA14E;
const LIGHT: u32 = 0xFFFFFF;
const SOFT: u32 = 0xC8BCC0;
/// A picture was taken from the clipboard.
const WM_COPIED: u32 = WM_APP + 21;
/// The keys went to another window.
const WM_LEFT: u32 = WM_APP + 22;
const ICON_SCREEN: &str = "\u{E7A8}";
const ICON_CLIP: &str = "\u{E77F}";
const ICON_VOICE: &str = "\u{E720}";
const ICON_SEND: &str = "\u{E724}";

static COPIED: Mutex<Option<Pic>> = Mutex::new(None);
#[derive(Default)]
struct Say {
    edit: HWND,
    was: Option<WNDPROC>,
    pic: Option<Pic>,
    picks: bool,
    /// The window that had the keys before he wrote here: PKM goes on there.
    from: HWND,
    font: HFONT,
    /// For which height the font was made.
    of: i32,
}
thread_local!(static SAY: RefCell<Say> = RefCell::default());

fn colour(c: u32) -> COLORREF { COLORREF(c) }
fn look() -> (Value, bool, f64) { view(|v| v.say()).unwrap_or((Value::Null, false, 1.0)) }
fn open() -> bool { look().1 }

pub fn create(instance: HINSTANCE) -> Result<HWND, String> {
    unsafe {
        let class = WNDCLASSW { lpfnWndProc: Some(proc), hInstance: instance, hCursor: LoadCursorW(None, IDC_IBEAM).unwrap_or_default(), lpszClassName: w!("PkmSay"), ..Default::default() };
        RegisterClassW(&class);
        // It belongs to the list: so it is above it always, also when the list is drawn anew and put on top.
        let h = CreateWindowExW(WS_EX_TOPMOST | WS_EX_TOOLWINDOW, w!("PkmSay"), w!("PKM"), WS_POPUP | WS_CLIPCHILDREN, 0, 0, 1, 1, Some(hwnd(Win::Panel)), None, Some(instance), None).map_err(|e| format!("Windows did not create the field for the user's words: {e}"))?;
        let edit = CreateWindowExW(WINDOW_EX_STYLE(0), w!("EDIT"), w!(""), WS_CHILD | WS_TABSTOP | WINDOW_STYLE((ES_MULTILINE | ES_AUTOVSCROLL) as u32), 0, 0, 1, 1, Some(h), None, Some(instance), None).map_err(|e| format!("Windows did not create the field for the user's words: {e}"))?;
        SendMessageW(edit, EM_SETLIMITTEXT, Some(WPARAM(1900)), None);
        let was: WNDPROC = std::mem::transmute(SetWindowLongPtrW(edit, GWLP_WNDPROC, keys as *const () as isize));
        SAY.with_borrow_mut(|s| (s.edit, s.was) = (edit, Some(was)));
        Ok(h)
    }
}

struct Boxes { edit: Rect, pic: Rect, buttons: Vec<(&'static str, &'static str, Rect)> }
/// Where everything is, in the window's own pixels.
fn boxes(h: HWND, open: bool, k: f64) -> Boxes {
    let mut r = RECT::default();
    let _ = unsafe { GetClientRect(h, &mut r) };
    let (s, wide, high) = (|v: i32| (v as f64 * k).round() as i32, r.right, r.bottom);
    if !open { return Boxes { edit: Rect::default(), pic: Rect::default(), buttons: vec![("voice", ICON_VOICE, Rect { x: wide - s(34), y: 0, width: s(34), height: high })] }; }
    let pic = SAY.with_borrow(|q| q.pic.is_some());
    let (low, left) = (high - s(36), if pic { s(66) } else { 0 });
    let mut buttons = vec![("screen", ICON_SCREEN), ("voice", ICON_VOICE)];
    if pasted() && !pic { buttons.insert(1, ("clip", ICON_CLIP)); }
    let each = s(36);
    let mut out: Vec<_> = buttons.into_iter().enumerate().map(|(i, (id, icon))| (id, icon, Rect { x: s(4) + i as i32 * (each + s(4)), y: low, width: each, height: s(30) })).collect();
    out.push(("send", ICON_SEND, Rect { x: wide - s(50), y: low, width: s(46), height: s(30) }));
    Boxes { edit: Rect { x: s(10) + left, y: s(8), width: wide - s(20) - left, height: low - s(12) }, pic: Rect { x: s(8), y: s(8), width: s(58), height: low - s(14) }, buttons: out }
}

/// It is at this place now, and shown unless PKM's windows are hidden at the moment.
pub fn goes(h: HWND, r: Rect, how: SET_WINDOW_POS_FLAGS) {
    unsafe { let _ = SetWindowPos(h, Some(HWND_TOPMOST), r.x, r.y, r.width, r.height, how | SWP_NOACTIVATE); }
    fits(h);
}
fn fits(h: HWND) {
    let (_, open, k) = look();
    let b = boxes(h, open, k);
    let (edit, font) = SAY.with_borrow_mut(|s| {
        let px = (15.0 * k) as i32;
        let old = (s.of != px).then(|| std::mem::replace(&mut s.font, font_with(h, 15, 400)));
        s.of = px;
        (s.edit, old.map(|o| (o, s.font)))
    });
    unsafe {
        if let Some((old, new)) = font {
            SendMessageW(edit, WM_SETFONT, Some(WPARAM(new.0 as usize)), Some(LPARAM(1)));
            if !old.0.is_null() { let _ = DeleteObject(old.into()); }
        }
        let _ = SetWindowPos(edit, None, b.edit.x, b.edit.y, b.edit.width, b.edit.height, SWP_NOZORDER | SWP_NOACTIVATE | if open { SWP_SHOWWINDOW } else { SWP_HIDEWINDOW });
        let round = (8.0 * k) as i32;
        let mut r = RECT::default();
        let _ = GetClientRect(h, &mut r);
        SetWindowRgn(h, Some(CreateRoundRectRgn(0, 0, r.right + 1, r.bottom + 1, round * 2, round * 2)), true);
        let _ = InvalidateRect(Some(h), None, true);
    }
}

fn says(is: &str, text: &str, pic: Option<Pic>) {
    if let Some(s) = SHARED.get() { s.writes(is, text, pic.map(|p| paint::keep(s, p))); }
}
fn begins(h: HWND) {
    if !open() {
        let front = unsafe { GetForegroundWindow() };
        // In the moment of the click often none has them: then it is the uppermost of the ordinary windows.
        let other = |h: HWND| !h.0.is_null() && super::process_of(h) != std::process::id();
        let from = if other(front) { front } else { visible(|h| other(h) && unsafe { GetWindowTextLengthW(h) > 0 && GetWindowLongPtrW(h, GWL_EXSTYLE) as u32 & (WS_EX_TOPMOST | WS_EX_TOOLWINDOW).0 == 0 && !IsIconic(h).as_bool() }).first().copied().unwrap_or_default() };
        SAY.with_borrow_mut(|s| s.from = from);
        says("begins", "", None);
        tell(apply(Cmd::Writes(true)));
        fits(h);
    }
    let edit = SAY.with_borrow(|s| s.edit);
    unsafe {
        let _ = SetForegroundWindow(h);
        let _ = SetFocus(Some(edit));
    }
}
fn ends(h: HWND, send: bool) {
    let (text, pic) = (words().trim().to_string(), SAY.with_borrow_mut(|s| s.pic.take()));
    // While the keys are still here they may be given on. Went he elsewhere himself, that stays in front.
    let from = SAY.with_borrow_mut(|s| std::mem::take(&mut s.from));
    if unsafe { GetForegroundWindow() } == h && !from.0.is_null() { let _ = unsafe { SetForegroundWindow(from) }; }
    let (edit, send) = (SAY.with_borrow(|s| s.edit), send && !(text.is_empty() && pic.is_none()));
    unsafe { let _ = SetWindowTextW(edit, w!("")); }
    tell(apply(Cmd::Writes(false)));
    fits(h);
    // Told when another window has the keys again: whoever goes on at once would find none in front.
    std::thread::spawn(move || {
        for _ in 0..40 {
            let front = unsafe { GetForegroundWindow() };
            if !front.0.is_null() && super::process_of(front) != std::process::id() { break; }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        if send { says("said", &text, pic) } else { says("ends", "", None) }
    });
}
fn words() -> String {
    let edit = SAY.with_borrow(|q| q.edit);
    let mut buf = vec![0u16; 2000];
    let n = unsafe { GetWindowTextW(edit, &mut buf) } as usize;
    String::from_utf16_lossy(&buf[..n]).replace("\r\n", "\n")
}
/// A picture is in the clipboard, and no words.
fn pasted() -> bool { unsafe { IsClipboardFormatAvailable(8).is_ok() && IsClipboardFormatAvailable(13).is_err() } }
fn takes_copied(h: HWND) {
    let at = h.0 as isize;
    std::thread::spawn(move || {
        *COPIED.lock().unwrap_or_else(|e| e.into_inner()) = SHARED.get().and_then(|s| paint::copied(s));
        let _ = unsafe { PostMessageW(Some(HWND(at as _)), WM_COPIED, WPARAM(0), LPARAM(0)) };
    });
}
fn presses(h: HWND, id: &str) {
    begins(h);
    match id {
        "send" => ends(h, true),
        "clip" => takes_copied(h),
        // Windows' own voice typing writes into the field that has the keys: Win+H. What it writes counts as his.
        "voice" => {
            let key = |v: VIRTUAL_KEY, up: bool| INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: v, dwFlags: if up { KEYEVENTF_KEYUP } else { KEYBD_EVENT_FLAGS(0) }, ..Default::default() } } };
            super::send(&[key(VK_LWIN, false), key(VK_H, false), key(VK_H, true), key(VK_LWIN, true)]);
        }
        "screen" => {
            SAY.with_borrow_mut(|q| q.picks = true);
            pick::begin(h, None, look().0["frame"].clone());
        }
        _ => {}
    }
}

/// The field's own keys: Enter sends, with Shift it is a new line; Esc leaves it. While an input method is still choosing signs these keys are its own and do not come as such.
unsafe extern "system" fn keys(h: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    let parent = GetParent(h).unwrap_or_default();
    let down = |v: VIRTUAL_KEY| GetKeyState(v.0 as i32) < 0;
    match msg {
        WM_KEYDOWN if wp.0 == VK_RETURN.0 as usize && !down(VK_SHIFT) => { ends(parent, true); return LRESULT(0); }
        WM_KEYDOWN if wp.0 == VK_ESCAPE.0 as usize => { ends(parent, false); return LRESULT(0); }
        WM_KEYDOWN if wp.0 == VK_V.0 as usize && down(VK_CONTROL) && pasted() => { takes_copied(parent); return LRESULT(0); }
        WM_CHAR if (wp.0 == 13 && !down(VK_SHIFT)) || wp.0 == 27 => return LRESULT(0),
        WM_PASTE if pasted() => { takes_copied(parent); return LRESULT(0); }
        WM_KILLFOCUS => { let _ = PostMessageW(Some(parent), WM_LEFT, WPARAM(0), LPARAM(0)); }
        _ => {}
    }
    let was = SAY.with_borrow(|s| s.was).flatten();
    let out = CallWindowProcW(was, h, msg, wp, lp);
    if matches!(msg, WM_CHAR | WM_SETTEXT) { let _ = InvalidateRect(Some(parent), None, false); }
    out
}

fn to_rect(r: Rect) -> RECT { RECT { left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height } }
unsafe fn write(dc: HDC, text: &str, r: Rect, font: HFONT, c: u32, how: DRAW_TEXT_FORMAT) {
    let old = SelectObject(dc, font.into());
    SetBkMode(dc, TRANSPARENT);
    SetTextColor(dc, colour(c));
    let (mut t, mut r): (Vec<u16>, RECT) = (text.encode_utf16().collect(), to_rect(r));
    DrawTextW(dc, &mut t, &mut r, how | DT_NOPREFIX);
    SelectObject(dc, old);
}
unsafe fn fill(dc: HDC, r: Rect, c: u32) { let b = CreateSolidBrush(colour(c)); FillRect(dc, &to_rect(r), b); let _ = DeleteObject(b.into()); }
unsafe fn icons(px: i32) -> HFONT {
    CreateFontW(-px, 0, 0, 0, 400, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, 0, w!("Segoe MDL2 Assets"))
}
unsafe fn draws(h: HWND, dc: HDC) {
    let (says, open, k) = look();
    let (b, s) = (boxes(h, open, k), |v: i32| (v as f64 * k).round() as i32);
    let mut all = RECT::default();
    let _ = GetClientRect(h, &mut all);
    let (wide, high) = (all.right, all.bottom);
    fill(dc, Rect { x: 0, y: 0, width: wide, height: high }, FIELD);
    let (font, icon) = (font_with(h, 15, 400), icons(s(16)));
    if open {
        let edge = CreateSolidBrush(colour(EDGE));
        FrameRgn(dc, { let r = CreateRoundRectRgn(0, 0, wide + 1, high + 1, s(16), s(16)); r }, edge, s(2).max(1), s(2).max(1)).as_bool();
        let _ = DeleteObject(edge.into());
    } else {
        write(dc, says["hint"].as_str().unwrap_or(""), Rect { x: s(12), y: 0, width: wide - s(50), height: high }, font, SOFT, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS);
    }
    SAY.with_borrow(|q| if let (true, Some(p)) = (open, q.pic.as_ref().filter(|p| p.w > 0 && p.h > 0)) {
        let by = (b.pic.width as f64 / p.w as f64).min(b.pic.height as f64 / p.h as f64);
        let (w, high) = (((p.w as f64 * by) as i32).max(1), ((p.h as f64 * by) as i32).max(1));
        let data: Vec<u8> = p.px.iter().flat_map(|c| [c[2], c[1], c[0], 255]).collect();
        let info = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32, biWidth: p.w as i32, biHeight: -(p.h as i32), biPlanes: 1, biBitCount: 32, ..Default::default() }, ..Default::default() };
        SetStretchBltMode(dc, HALFTONE);
        StretchDIBits(dc, b.pic.x, b.pic.y, w, high, 0, 0, p.w as i32, p.h as i32, Some(data.as_ptr() as _), &info, DIB_RGB_COLORS, SRCCOPY);
        // A click takes it away again.
        let x = Rect { x: b.pic.x + w - s(18), y: b.pic.y, width: s(18), height: s(18) };
        fill(dc, x, PLAIN);
        write(dc, "×", x, font, LIGHT, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
    });
    for (id, sign, r) in &b.buttons {
        let main = *id == "send";
        if open { fill(dc, *r, if main { MAIN } else { PLAIN }); }
        write(dc, sign, *r, icon, if main { 0x1F1306 } else if open { LIGHT } else { SOFT }, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
    }
    // What the buttons are for, in words, where there is room.
    if open {
        let (from, to) = (b.buttons.iter().filter(|q| q.0 != "send").map(|q| q.2.x + q.2.width).max().unwrap_or(0) + s(8), b.buttons.iter().find(|q| q.0 == "send").map_or(wide, |q| q.2.x) - s(6));
        let y = b.buttons[0].2;
        write(dc, says["note"].as_str().unwrap_or(""), Rect { x: from, y: y.y, width: (to - from).max(0), height: y.height }, font, SOFT, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS);
    }
    let _ = DeleteObject(font.into());
    let _ = DeleteObject(icon.into());
}

unsafe extern "system" fn proc(h: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    match msg {
        // Only a click of his hand opens it: one that was sent never speaks for him.
        WM_MOUSEACTIVATE => LRESULT(if open() { MA_ACTIVATE } else { MA_NOACTIVATE } as isize),
        WM_LBUTTONUP if by_hand() => {
            let at = crate::core::Point { x: (lp.0 & 0xffff) as i16 as i32, y: (lp.0 >> 16 & 0xffff) as i16 as i32 };
            let (_, open, k) = look();
            let b = boxes(h, open, k);
            if open && b.pic.contains(at) && SAY.with_borrow(|q| q.pic.is_some()) {
                SAY.with_borrow_mut(|q| q.pic = None);
                fits(h);
                begins(h);
            } else if let Some((id, ..)) = b.buttons.iter().find(|q| q.2.contains(at)) { presses(h, id) } else { begins(h) }
            LRESULT(0)
        }
        WM_COPIED => {
            if let Some(p) = COPIED.lock().unwrap_or_else(|e| e.into_inner()).take() { SAY.with_borrow_mut(|q| q.pic = Some(p)); }
            fits(h);
            begins(h);
            LRESULT(0)
        }
        // Left without a word he wants nothing. With one he may be fetching a picture for it: PKM goes on waiting.
        WM_LEFT => {
            let empty = SAY.with_borrow(|q| q.pic.is_none() && !q.picks) && words().trim().is_empty();
            if open() && empty && GetForegroundWindow() != hwnd(Win::Say) { ends(h, false); }
            LRESULT(0)
        }
        WM_ACTIVATE => { if wp.0 & 0xffff != 0 && open() { let e = SAY.with_borrow(|q| q.edit); let _ = SetFocus(Some(e)); fits(h); } LRESULT(0) }
        pick::WM_PICK => {
            pick::goes_on(h, wp.0);
            if wp.0 != 0 { picked(h); }
            LRESULT(0)
        }
        // The frame is over: the window that asked is shown again.
        WM_SHOWWINDOW => { if wp.0 != 0 && SAY.with_borrow(|q| q.picks) { let _ = PostMessageW(Some(h), WM_TIMER, WPARAM(7), LPARAM(0)); } DefWindowProcW(h, msg, wp, lp) }
        WM_TIMER if wp.0 == 7 => { picked(h); LRESULT(0) }
        WM_CTLCOLOREDIT => {
            let dc = HDC(wp.0 as _);
            SetTextColor(dc, colour(LIGHT));
            SetBkColor(dc, colour(FIELD));
            thread_local!(static BRUSH: HBRUSH = unsafe { CreateSolidBrush(colour(FIELD)) });
            LRESULT(BRUSH.with(|b| b.0 as isize))
        }
        WM_ERASEBKGND => LRESULT(1),
        WM_PAINT => {
            let mut ps = PAINTSTRUCT::default();
            let dc = BeginPaint(h, &mut ps);
            draws(h, dc);
            let _ = EndPaint(h, &ps);
            LRESULT(0)
        }
        WM_CLOSE => LRESULT(0),
        _ => DefWindowProcW(h, msg, wp, lp),
    }
}
fn picked(h: HWND) {
    if !SAY.with_borrow(|q| q.picks) { return; }
    match pick::picked() {
        Picked::Waits => return,
        Picked::There(pic, _) => SAY.with_borrow_mut(|q| (q.picks, q.pic) = (false, Some(pic))),
        _ => SAY.with_borrow_mut(|q| q.picks = false),
    }
    fits(h);
    begins(h);
}
