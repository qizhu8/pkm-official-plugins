//! The window of the test of mouse and keyboard (core/hands.rs), a program of its own (`--target`): it writes down what reaches it and
//! tells it on request, one JSON message per line. And the other side of it in the helper.

use crate::core::hands::{Got, Place, Target};
use crate::core::{now_ms, Desktop, Rect};
use serde_json::{json, Value};
use std::cell::RefCell;
use std::io::{BufRead, BufReader, Write};
use std::os::windows::process::CommandExt;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::HiDpi::{GetDpiForWindow, SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::Input::Pointer::GetPointerType;
use windows::Win32::UI::WindowsAndMessaging::*;

const WM_ASKED: u32 = WM_APP + 7;
static ASKED: Mutex<Vec<String>> = Mutex::new(Vec::new());
static BUSY: AtomicU64 = AtomicU64::new(0);

#[derive(Default)]
struct Window {
    got: Vec<Got>,
    edit: HWND,
    button: HWND,
    other: HWND,
    text: String,
    last: Option<POINT>,
}
thread_local!(static WINDOW: RefCell<Window> = RefCell::default());

fn place_of(hwnd: HWND) -> Rect {
    let mut r = RECT::default();
    unsafe {
        let _ = GetWindowRect(hwnd, &mut r);
    }
    Rect { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top }
}

/// The part for the pointer, the field and the button, from the inside of the window.
fn parts(hwnd: HWND) -> (Rect, Rect, Rect) {
    let mut r = RECT::default();
    let mut at = POINT::default();
    let dpi = unsafe {
        let _ = GetClientRect(hwnd, &mut r);
        let _ = ClientToScreen(hwnd, &mut at);
        GetDpiForWindow(hwnd).max(96) as i32
    };
    let px = |n: i32| n * dpi / 96;
    let (wide, high, below) = (r.right, r.bottom, px(96));
    (Rect { x: at.x, y: at.y, width: wide, height: high - below }, Rect { x: px(8), y: high - below + px(8), width: wide - px(150), height: below - px(16) }, Rect { x: wide - px(132), y: high - below + px(8), width: px(124), height: px(32) })
}

fn note(kind: String, x: i32, y: i32, keys: u32) {
    let down = |k: VIRTUAL_KEY| unsafe { GetKeyState(k.0 as i32) } < 0;
    let mods = (down(VK_SHIFT) as u32) << 2 | (down(VK_CONTROL) as u32) << 3 | (down(VK_MENU) as u32) << 5 | (down(VK_SPACE) as u32) << 6;
    WINDOW.with_borrow_mut(|w| w.got.push(Got { ms: now_ms(), kind, x, y, flags: keys & 31 | mods }));
}

fn low(l: LPARAM) -> (i32, i32) {
    ((l.0 & 0xffff) as i16 as i32, (l.0 >> 16 & 0xffff) as i16 as i32)
}

unsafe extern "system" fn procedure(hwnd: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    let on_screen = || {
        let (x, y) = low(lparam);
        let mut p = POINT { x, y };
        let _ = unsafe { ClientToScreen(hwnd, &mut p) };
        (p.x, p.y)
    };
    let done = LRESULT(0);
    match message {
        WM_ASKED => {
            for line in std::mem::take(&mut *ASKED.lock().unwrap_or_else(|e| e.into_inner())) {
                let ask: Value = serde_json::from_str(&line).unwrap_or(Value::Null);
                let mut out = std::io::stdout();
                let _ = writeln!(out, "{}", answer(hwnd, &ask));
                let _ = out.flush();
            }
            done
        }
        WM_MOUSEMOVE => {
            let (x, y) = on_screen();
            note("move".into(), x, y, wparam.0 as u32);
            if wparam.0 & 1 != 0 {
                let (cx, cy) = low(lparam);
                unsafe {
                    let dc = GetDC(Some(hwnd));
                    let old = SelectObject(dc, GetStockObject(DC_PEN));
                    SetDCPenColor(dc, COLORREF(0x00c0_5a10));
                    let from = WINDOW.with_borrow(|w| w.last).unwrap_or(POINT { x: cx, y: cy });
                    let _ = MoveToEx(dc, from.x, from.y, None);
                    let _ = LineTo(dc, cx, cy);
                    SelectObject(dc, old);
                    ReleaseDC(Some(hwnd), dc);
                }
                WINDOW.with_borrow_mut(|w| w.last = Some(POINT { x: cx, y: cy }));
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
            unsafe {
                if message == WM_LBUTTONDOWN || message == WM_LBUTTONDBLCLK {
                    WINDOW.with_borrow_mut(|w| w.last = None);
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
                let font = font_for(hwnd, 18);
                let old = SelectObject(dc, font.into());
                SetBkMode(dc, TRANSPARENT);
                SetTextColor(dc, COLORREF(0x0030_3030));
                let mut text: Vec<u16> = WINDOW.with_borrow(|w| w.text.encode_utf16().collect());
                let mut r = RECT::default();
                let _ = GetClientRect(hwnd, &mut r);
                r.top += r.bottom / 5;
                DrawTextW(dc, &mut text, &mut r, DT_CENTER | DT_WORDBREAK);
                SelectObject(dc, old);
                let _ = DeleteObject(font.into());
                let _ = EndPaint(hwnd, &ps);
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

fn font_for(hwnd: HWND, size: i32) -> HFONT {
    unsafe {
        let height = -(size * GetDpiForWindow(hwnd).max(96) as i32 / 96);
        CreateFontW(height, 0, 0, 0, 400, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, 0, w!("Segoe UI"))
    }
}

fn rect(r: Rect) -> Value {
    json!([r.x, r.y, r.width, r.height])
}

fn answer(hwnd: HWND, ask: &Value) -> Value {
    let n = |i: usize| ask["at"][i].as_i64().unwrap_or(0) as i32;
    let edit = WINDOW.with_borrow(|w| w.edit);
    unsafe {
        match ask["op"].as_str().unwrap_or("") {
            "place" => {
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
            "say" => {
                WINDOW.with_borrow_mut(|w| w.text = ask["text"].as_str().unwrap_or("").into());
                let _ = InvalidateRect(Some(hwnd), None, true);
                json!({})
            }
            "elsewhere" => {
                let other = WINDOW.with_borrow(|w| w.other);
                let r = place_of(hwnd);
                let _ = SetWindowPos(other, Some(HWND_TOPMOST), r.x + 20, (r.y - 90).max(0), 260, 80, SWP_NOACTIVATE | if ask["on"] == true { SWP_SHOWWINDOW } else { SWP_HIDEWINDOW });
                let _ = SetForegroundWindow(if ask["on"] == true { other } else { hwnd });
                json!({ "id": other.0 as isize })
            }
            _ => json!({ "error": "unknown" }),
        }
    }
}

/// The program `--target`.
pub fn run() {
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let Ok(module) = GetModuleHandleW(None) else { return };
        let class = WNDCLASSW { style: CS_DBLCLKS, lpfnWndProc: Some(procedure), hInstance: module.into(), lpszClassName: w!("PkmHandsTest"), hbrBackground: HBRUSH(GetStockObject(WHITE_BRUSH).0), hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(), ..Default::default() };
        RegisterClassW(&class);
        let window = |style: WINDOW_STYLE, class: PCWSTR, text: PCWSTR, parent: Option<HWND>| CreateWindowExW(if parent.is_none() { WS_EX_TOPMOST } else { WINDOW_EX_STYLE(0) }, class, text, style, 0, 0, 640, 480, parent, None, Some(module.into()), None);
        let Ok(hwnd) = window(WS_OVERLAPPED | WS_CAPTION, w!("PkmHandsTest"), w!("PKM · Mouse and keyboard"), None) else { return };
        let edit = window(WS_CHILD | WS_VISIBLE | WS_BORDER | WS_VSCROLL | WINDOW_STYLE((ES_MULTILINE | ES_AUTOVSCROLL | ES_WANTRETURN) as u32), w!("EDIT"), w!(""), Some(hwnd)).unwrap_or_default();
        SendMessageW(edit, 0x00C5, Some(WPARAM(1_000_000)), None); // EM_SETLIMITTEXT
        let button = window(WS_CHILD | WS_VISIBLE, w!("BUTTON"), w!("OK"), Some(hwnd)).unwrap_or_default();
        let other = window(WS_OVERLAPPED | WS_CAPTION, w!("STATIC"), w!("PKM · another window"), None).unwrap_or_default();
        WINDOW.with_borrow_mut(|w| (w.edit, w.button, w.other) = (edit, button, other));
        let id = hwnd.0 as isize;
        std::thread::spawn(move || {
            for line in std::io::stdin().lock().lines().map_while(Result::ok) {
                ASKED.lock().unwrap_or_else(|e| e.into_inner()).push(line);
                let _ = PostMessageW(Some(HWND(id as _)), WM_ASKED, WPARAM(0), LPARAM(0));
            }
            // The helper is gone.
            std::process::exit(0);
        });
        let mut message = MSG::default();
        while GetMessageW(&mut message, None, 0, 0).as_bool() {
            let _ = TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    }
}

/// The helper's side.
pub struct Other {
    child: Child,
    to: ChildStdin,
    from: BufReader<ChildStdout>,
    id: isize,
}

impl Other {
    pub fn start() -> Result<Other, String> {
        let program = std::env::current_exe().map_err(|e| e.to_string())?;
        // CREATE_NO_WINDOW: no console.
        let mut child = Command::new(program).arg("--target").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).creation_flags(0x0800_0000).spawn().map_err(|e| format!("the test window could not be opened: {e}"))?;
        let (to, from) = (child.stdin.take().ok_or("no way in")?, BufReader::new(child.stdout.take().ok_or("no way out")?));
        crate::core::policy::TEST.store(child.id(), Ordering::SeqCst);
        Ok(Other { child, to, from, id: 0 })
    }
    fn ask(&mut self, ask: Value) -> Result<Value, String> {
        let gone = |e: std::io::Error| format!("the test window is gone: {e}");
        writeln!(self.to, "{ask}").and_then(|()| self.to.flush()).map_err(gone)?;
        let mut line = String::new();
        self.from.read_line(&mut line).map_err(gone)?;
        serde_json::from_str(&line).map_err(|_| "the test window is gone".into())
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
        Err("Windows did not bring the test window to the front".into())
    }
}

impl Drop for Other {
    fn drop(&mut self) {
        crate::core::policy::TEST.store(0, Ordering::SeqCst);
        let _ = self.child.kill();
        let _ = self.child.wait();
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
    fn say(&mut self, text: &str) -> Result<(), String> {
        self.ask(json!({ "op": "say", "text": text })).map(drop)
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
