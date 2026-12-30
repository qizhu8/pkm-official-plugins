//! A part of the screen that the user chooses himself: every screen stands still and dark, he drags a frame around what he wants. Esc or the right button goes
//! back. Only what is in the frame leaves this file. PKM's own windows are not in it, and a window that forbids pictures is black, as Windows gives it.

use super::target::write;
use super::{class_of, monitors, process_of, shoot, visible};
use crate::core::art::{self, Pic};
use crate::core::{report, Point, Rect};
use serde_json::Value;
use std::cell::RefCell;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use windows::core::w;
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Input::KeyboardAndMouse::{ReleaseCapture, SetCapture, SetFocus, VK_ESCAPE};
use windows::Win32::UI::WindowsAndMessaging::*;

/// To the window that asked: 0: the screens are there to choose from; 1: it is over.
pub const WM_PICK: u32 = WM_APP + 9;
/// Less than this is too small to draw.
const LEAST: i32 = 100;

pub enum Picked {
    Waits,
    Back,
    Failed(String),
    /// And whether a part of it was black because its window forbids pictures.
    There(Pic, bool),
}
static NOW: Mutex<Picked> = Mutex::new(Picked::Back);
/// How it went; what was chosen is given away once.
pub fn picked() -> Picked {
    let mut now = report::lock(&NOW);
    let next = if matches!(*now, Picked::Waits) { Picked::Waits } else { Picked::Back };
    std::mem::replace(&mut now, next)
}

struct Shot {
    at: Rect,
    bright: Vec<u8>,
    dark: Vec<u8>,
}
static SHOTS: Mutex<Vec<Arc<Shot>>> = Mutex::new(Vec::new());

#[derive(Default)]
struct Pick {
    owner: HWND,
    screens: Vec<(HWND, Arc<Shot>)>,
    /// On which screen, and from where to where.
    frame: Option<(usize, POINT, POINT)>,
    down: bool,
    words: Value,
}
thread_local!(static PICK: RefCell<Pick> = RefCell::default());

/// Hides the window that asks and takes the picture. `mine`: PKM chooses a part of it by this number, and nobody is asked.
pub fn begin(owner: HWND, mine: Option<u64>, words: Value) {
    *report::lock(&NOW) = Picked::Waits;
    PICK.with_borrow_mut(|p| *p = Pick { owner, words, ..Default::default() });
    let _ = unsafe { ShowWindow(owner, SW_HIDE) };
    let id = owner.0 as isize;
    std::thread::spawn(move || {
        // Until what was below it is drawn.
        std::thread::sleep(Duration::from_millis(400));
        let shots: Result<Vec<Arc<Shot>>, String> = monitors().into_iter().map(|m| shoot(m.bounds).map(|b| {
            let dark = b.data.chunks(4).flat_map(|c| [c[0] / 5 * 2, c[1] / 5 * 2, c[2] / 5 * 2, 255]).collect();
            Arc::new(Shot { at: m.bounds, bright: b.data, dark })
        })).collect();
        let over = match (shots, mine) {
            (Err(e), _) => {
                *report::lock(&NOW) = Picked::Failed(e);
                1
            }
            (Ok(shots), Some(seed)) => {
                let small: Vec<Pic> = shots.iter().map(|s| { let (w, h) = (s.at.width / 8, s.at.height / 8); Pic::new(w as usize, h as usize, (0..w * h).map(|k| colour(s, k % w * 8, k / w * 8)).collect()) }).collect();
                let (i, r) = art::telling(&small, seed);
                take(&shots[i], Rect { x: r.x * 8, y: r.y * 8, width: r.width * 8, height: r.height * 8 });
                1
            }
            (Ok(shots), None) => {
                *report::lock(&SHOTS) = shots;
                0
            }
        };
        let _ = unsafe { PostMessageW(Some(HWND(id as _)), WM_PICK, WPARAM(over), LPARAM(0)) };
    });
}

fn colour(s: &Shot, x: i32, y: i32) -> [u8; 3] {
    let i = ((y * s.at.width + x) * 4) as usize;
    [s.bright[i + 2], s.bright[i + 1], s.bright[i]]
}
/// This part of the screen is it.
fn take(s: &Shot, r: Rect) {
    let pic = Pic::new(r.width as usize, r.height as usize, (0..r.width * r.height).map(|k| colour(s, r.x + k % r.width, r.y + k / r.width)).collect());
    let there = Rect { x: s.at.x + r.x, y: s.at.y + r.y, ..r };
    let forbids = |h: HWND| {
        let mut how = 0u32;
        unsafe { GetWindowDisplayAffinity(h, &mut how) }.is_ok() && how != 0
    };
    let me = std::process::id();
    let black = visible(|_| true).into_iter().filter(|h| process_of(*h) != me && !class_of(*h).starts_with("Pkm") && forbids(*h)).any(|h| {
        let mut b = RECT::default();
        let _ = unsafe { GetWindowRect(h, &mut b) };
        Rect { x: b.left, y: b.top, width: b.right - b.left, height: b.bottom - b.top }.intersect(there).is_some()
    });
    *report::lock(&NOW) = Picked::There(pic, black);
}

/// The dark screens are there: Esc is theirs.
pub fn open_now() -> bool {
    PICK.with_borrow(|p| !p.screens.is_empty())
}

/// `WM_PICK` came to the window that asked.
pub fn goes_on(owner: HWND, over: usize) {
    if over == 0 {
        if let Err(e) = open() {
            *report::lock(&NOW) = Picked::Failed(e);
            close(owner);
        }
    } else {
        close(owner);
    }
}

fn open() -> Result<(), String> {
    let shots = std::mem::take(&mut *report::lock(&SHOTS));
    unsafe {
        let module = GetModuleHandleW(None).map_err(|e| e.to_string())?;
        // The second time it is there already.
        RegisterClassW(&WNDCLASSW { lpfnWndProc: Some(procedure), hInstance: module.into(), lpszClassName: w!("PkmPick"), hCursor: LoadCursorW(None, IDC_CROSS).unwrap_or_default(), ..Default::default() });
        let mut at = POINT::default();
        let _ = GetCursorPos(&mut at);
        for s in shots {
            let h = CreateWindowExW(WS_EX_TOPMOST | WS_EX_TOOLWINDOW, w!("PkmPick"), w!("PKM"), WS_POPUP, s.at.x, s.at.y, s.at.width, s.at.height, None, None, Some(module.into()), None).map_err(|e| e.to_string())?;
            let here = s.at.contains(Point { x: at.x, y: at.y });
            PICK.with_borrow_mut(|p| p.screens.push((h, s)));
            let _ = ShowWindow(h, SW_SHOWNOACTIVATE);
            if here {
                let _ = SetForegroundWindow(h);
                let _ = SetFocus(Some(h));
            }
        }
    }
    Ok(())
}
fn close(owner: HWND) {
    let screens = PICK.with_borrow_mut(|p| std::mem::take(&mut p.screens));
    unsafe {
        for (h, _) in screens {
            let _ = DestroyWindow(h);
        }
        let _ = ShowWindow(owner, SW_SHOW);
        let _ = SetWindowPos(owner, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
        let _ = SetForegroundWindow(owner);
    }
}

unsafe extern "system" fn procedure(hwnd: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    report::guard(|| handles(hwnd, message, wparam, lparam)).unwrap_or(LRESULT(0))
}
fn chosen(a: POINT, b: POINT) -> Rect {
    Rect { x: a.x.min(b.x), y: a.y.min(b.y), width: (a.x - b.x).abs(), height: (a.y - b.y).abs() }
}
fn handles(hwnd: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    let done = LRESULT(0);
    let screen = || PICK.with_borrow(|p| p.screens.iter().position(|s| s.0 == hwnd).map(|i| (i, p.screens[i].1.clone())));
    let back = || {
        *report::lock(&NOW) = Picked::Back;
        close(PICK.with_borrow(|p| p.owner));
    };
    match message {
        WM_LBUTTONDOWN | WM_MOUSEMOVE | WM_LBUTTONUP => {
            let Some((i, shot)) = screen() else { return done };
            let p = POINT { x: ((lparam.0 & 0xffff) as i16 as i32).clamp(0, shot.at.width), y: ((lparam.0 >> 16 & 0xffff) as i16 as i32).clamp(0, shot.at.height) };
            let redraw = |r: Option<(usize, POINT, POINT)>| {
                if let Some((_, a, b)) = r {
                    let r = chosen(a, b);
                    // With the size, which stands below it.
                    let area = RECT { left: r.x - 4, top: r.y - 80, right: r.x + r.width.max(420) + 4, bottom: r.y + r.height + 80 };
                    let _ = unsafe { InvalidateRect(Some(hwnd), Some(&area), false) };
                }
            };
            if message == WM_LBUTTONDOWN {
                unsafe { SetCapture(hwnd) };
                redraw(PICK.with_borrow_mut(|k| { k.down = true; k.frame.replace((i, p, p)) }));
            } else if PICK.with_borrow(|k| k.down) {
                redraw(PICK.with_borrow(|k| k.frame));
                let r = PICK.with_borrow_mut(|k| {
                    let f = k.frame.get_or_insert((i, p, p));
                    f.2 = p;
                    chosen(f.1, f.2)
                });
                redraw(PICK.with_borrow(|k| k.frame));
                if message == WM_LBUTTONUP {
                    PICK.with_borrow_mut(|k| k.down = false);
                    let _ = unsafe { ReleaseCapture() };
                    // One that is too small stays with a word about it, and he draws another.
                    if r.width >= LEAST && r.height >= LEAST {
                        take(&shot, r);
                        close(PICK.with_borrow(|p| p.owner));
                    }
                }
            }
            done
        }
        WM_RBUTTONUP => {
            back();
            done
        }
        WM_KEYDOWN if wparam.0 == VK_ESCAPE.0 as usize => {
            back();
            done
        }
        WM_ERASEBKGND => LRESULT(1),
        WM_PAINT => {
            let mut ps = PAINTSTRUCT::default();
            unsafe {
                let dc = BeginPaint(hwnd, &mut ps);
                if let Some((i, shot)) = screen() {
                    paint(hwnd, dc, i, &shot, ps.rcPaint);
                }
                let _ = EndPaint(hwnd, &ps);
            }
            done
        }
        _ => unsafe { DefWindowProcW(hwnd, message, wparam, lparam) },
    }
}

/// A part of these pixels (four bytes each, `wide` in a row), at its place.
pub fn blit(dc: HDC, to: (i32, i32), pixels: &[u8], wide: i32, part: Rect) {
    let from = ((part.y * wide + part.x) * 4) as usize;
    if part.width <= 0 || part.height <= 0 || from + ((part.height - 1) * wide + part.width) as usize * 4 > pixels.len() {
        return;
    }
    // Its own rows only: which row of a picture is its first is read differently from one Windows to the next.
    let rows: Vec<u8> = (0..part.height).flat_map(|y| { let i = from + (y * wide * 4) as usize; pixels[i..i + part.width as usize * 4].iter().copied() }).collect();
    let info = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32, biWidth: part.width, biHeight: -part.height, biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() }, ..Default::default() };
    unsafe {
        SetDIBitsToDevice(dc, to.0, to.1, part.width as u32, part.height as u32, 0, 0, 0, part.height as u32, rows.as_ptr() as _, &info, DIB_RGB_COLORS);
    }
}

fn paint(hwnd: HWND, dc: HDC, i: usize, shot: &Shot, area: RECT) {
    let all = Rect { x: 0, y: 0, width: shot.at.width, height: shot.at.height };
    let Some(area) = (Rect { x: area.left, y: area.top, width: area.right - area.left, height: area.bottom - area.top }).intersect(all) else { return };
    let (frame, hint, small) = PICK.with_borrow(|p| (p.frame.filter(|f| f.0 == i), p.words["frame"].as_str().unwrap_or("").to_string(), p.words["small"].as_str().unwrap_or("").to_string()));
    unsafe {
        // Put there at once: nothing flickers while he drags.
        let (sheet, bitmap) = (CreateCompatibleDC(Some(dc)), CreateCompatibleBitmap(dc, area.width, area.height));
        let old = SelectObject(sheet, bitmap.into());
        let _ = SetViewportOrgEx(sheet, -area.x, -area.y, None);
        blit(sheet, (area.x, area.y), &shot.dark, shot.at.width, area);
        if let Some((_, a, b)) = frame {
            let r = chosen(a, b);
            if let Some(r) = r.intersect(area) {
                blit(sheet, (r.x, r.y), &shot.bright, shot.at.width, r);
            }
            let line = CreateSolidBrush(COLORREF(0x00f0_9040));
            for d in 0..2 {
                FrameRect(sheet, &RECT { left: r.x - 1 - d, top: r.y - 1 - d, right: r.x + r.width + 1 + d, bottom: r.y + r.height + 1 + d }, line);
            }
            let _ = DeleteObject(line.into());
            let text = if r.width >= LEAST && r.height >= LEAST { format!("{} × {}", r.width, r.height) } else { format!("{} × {} · {small}", r.width, r.height) };
            let top = if r.y + r.height + 60 < shot.at.height { r.y + r.height + 6 } else { r.y - 60 };
            write(hwnd, sheet, &text, RECT { left: r.x, top, right: r.x + r.width.max(400), bottom: top + 54 }, 20, 0x00ff_ffff, true, false);
        } else {
            write(hwnd, sheet, &hint, RECT { left: shot.at.width / 10, top: shot.at.height / 3, right: shot.at.width * 9 / 10, bottom: shot.at.height * 2 / 3 }, 40, 0x00ff_ffff, true, false);
        }
        let _ = SetViewportOrgEx(sheet, 0, 0, None);
        let _ = BitBlt(dc, area.x, area.y, area.width, area.height, Some(sheet), 0, 0, SRCCOPY);
        SelectObject(sheet, old);
        let _ = DeleteObject(bitmap.into());
        let _ = DeleteDC(sheet);
    }
}
