use crate::draw;
use std::cell::RefCell;
use std::io::{BufRead, Write};
use std::mem::size_of;
use windows::core::{w, BOOL, HSTRING, PCWSTR};
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS};
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::{OpenProcess, WaitForSingleObject, INFINITE, PROCESS_SYNCHRONIZE};
use windows::Win32::UI::Accessibility::{SetWinEventHook, HWINEVENTHOOK};
use windows::Win32::UI::Controls::*;
use windows::Win32::UI::HiDpi::{GetDpiForWindow, SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
use windows::Win32::UI::Input::KeyboardAndMouse::{TrackMouseEvent, TME_LEAVE, TRACKMOUSEEVENT};
use windows::Win32::UI::Input::{GetCurrentInputMessageSource, IMO_INJECTED, INPUT_MESSAGE_SOURCE};
use windows::Win32::UI::WindowsAndMessaging::*;

const CLASS: PCWSTR = w!("PkmBrowserEye");
const WM_SAID: u32 = WM_APP + 1;
const WM_OVER: u32 = WM_APP + 2;
const WM_END: u32 = WM_APP + 3;
const TICK: usize = 1;
const CONTROL: usize = 10;
/// Where in the title bar it stands, in units of 96 to the inch: its middle under the top edge, and the gap to the minimise button.
const MIDDLE: f32 = 17.0;
const GAP: f32 = 8.0;
/// This much of the title bar stays free to move the window by.
const FREE: f32 = 36.0;
/// Three buttons of Windows, when the browser does not say where they are.
const BUTTONS: f32 = 138.0;

struct Words { name: &'static str, tip: &'static str, help: &'static str, blind: &'static str, hand: &'static str, busy: &'static str }
const EN: Words = Words {
    name: "By hand only", tip: "By hand only (whole browser)\r\nOnly you use it. Click to let agents help.",
    help: "Agents can help", blind: "Agents blind for this tab", hand: "By hand only (whole browser)",
    busy: "Opening again\u{2026}",
};
const ZH: Words = Words {
    name: "只用手操作", tip: "只用手操作（整个浏览器）\r\n只有您在用它。点击可让智能体帮忙。",
    help: "智能体可以帮忙", blind: "智能体看不到这个标签页", hand: "只用手操作（整个浏览器）",
    busy: "正在重新打开\u{2026}",
};

struct Eye { browser: HWND, window: HWND, /** From the browser's right edge, for its size then. */ from_right: i32, wide: bool, size: (i32, i32), scale: f32, looked: u64, drawn: Option<(bool, bool, bool, i32, i32)>, at: (i32, i32, i32, i32), hover: bool }
struct App { pid: u32, words: &'static Words, again: String, eyes: Vec<Eye>, base: HWND, tip: HWND, busy: bool, menu: bool, said: String }
thread_local! { static APP: RefCell<Option<App>> = const { RefCell::new(None) }; }

fn say(line: &str) {
    let mut out = std::io::stdout();
    let _ = writeln!(out, "{line}").and_then(|()| out.flush());
}
fn with<T>(f: impl FnOnce(&mut App) -> T) -> Option<T> {
    // Windows may call back while something here is being done: then the next tick does it.
    APP.with(|a| a.try_borrow_mut().ok().and_then(|mut a| a.as_mut().map(f)))
}

/// The browser of this folder: it names a hidden window after it, by which a second start finds the first.
unsafe fn browser_of(profile: &str) -> Option<u32> {
    let title = HSTRING::from(profile);
    let window = FindWindowExW(Some(HWND_MESSAGE), None, w!("Chrome_MessageWindow"), &title).ok()?;
    let mut pid = 0;
    GetWindowThreadProcessId(window, Some(&mut pid));
    (pid != 0).then_some(pid)
}

unsafe extern "system" fn each(window: HWND, to: LPARAM) -> BOOL {
    let (pid, found) = &mut *(to.0 as *mut (u32, Vec<HWND>));
    let mut own = 0;
    GetWindowThreadProcessId(window, Some(&mut own));
    if own == *pid && is_browser(window) { found.push(window); }
    TRUE
}
/// A window with a title bar in sight: no menu, no bubble, not minimised, not the whole screen.
unsafe fn is_browser(window: HWND) -> bool {
    if !IsWindowVisible(window).as_bool() || IsIconic(window).as_bool() { return false; }
    let style = GetWindowLongPtrW(window, GWL_STYLE) as u32;
    if style & WS_CAPTION.0 != WS_CAPTION.0 || GetWindow(window, GW_OWNER).is_ok_and(|o| !o.is_invalid()) { return false; }
    let mut name = [0u16; 32];
    let n = GetClassNameW(window, &mut name) as usize;
    if String::from_utf16_lossy(&name[..n]) != "Chrome_WidgetWin_1" { return false; }
    let mut cloaked = 0u32;
    let _ = DwmGetWindowAttribute(window, DWMWA_CLOAKED, (&mut cloaked as *mut u32).cast(), 4);
    cloaked == 0
}
/// The browser ends with everything saved, as when Windows signs off. One of its windows is enough; it may be minimised.
unsafe fn end(pid: u32) -> bool {
    unsafe extern "system" fn first(window: HWND, to: LPARAM) -> BOOL {
        let (pid, found) = &mut *(to.0 as *mut (u32, HWND));
        let mut own = 0;
        GetWindowThreadProcessId(window, Some(&mut own));
        let style = GetWindowLongPtrW(window, GWL_STYLE) as u32;
        if own != *pid || !IsWindowVisible(window).as_bool() || style & WS_CAPTION.0 != WS_CAPTION.0 { return TRUE; }
        *found = window;
        FALSE
    }
    let mut found = (pid, HWND::default());
    let _ = EnumWindows(Some(first), LPARAM(&mut found as *mut _ as isize));
    let window = found.1;
    if window.is_invalid() { return false; }
    let close = LPARAM(ENDSESSION_CLOSEAPP as isize);
    let mut may = 0usize;
    // Not when it does not answer, or says that it cannot now.
    if SendMessageTimeoutW(window, WM_QUERYENDSESSION, WPARAM(0), close, SMTO_ABORTIFHUNG, 3000, Some(&mut may)).0 == 0 || may == 0 { return false; }
    PostMessageW(Some(window), WM_ENDSESSION, WPARAM(1), close).is_ok()
}
/// What of it is in sight: without the invisible border, and maximised without what lies outside the screen.
unsafe fn bounds(window: HWND) -> RECT {
    let mut r = RECT::default();
    if DwmGetWindowAttribute(window, DWMWA_EXTENDED_FRAME_BOUNDS, (&mut r as *mut RECT).cast(), size_of::<RECT>() as u32).is_err() || r.right <= r.left { let _ = GetWindowRect(window, &mut r); }
    if IsZoomed(window).as_bool() {
        let mut m = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
        if GetMonitorInfoW(MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST), &mut m).as_bool() { r.top = r.top.max(m.rcWork.top); r.right = r.right.min(m.rcWork.right); }
    }
    r
}
/// What the browser says is at this point. None: it does not answer now.
unsafe fn hit(window: HWND, x: i32, y: i32) -> Option<u32> {
    let mut out = 0usize;
    let at = LPARAM(((y as u16 as u32) << 16 | x as u16 as u32) as i32 as isize);
    (SendMessageTimeoutW(window, WM_NCHITTEST, WPARAM(0), at, SMTO_ABORTIFHUNG | SMTO_BLOCK, 60, Some(&mut out)).0 != 0).then_some(out as u32)
}
/// Left of the browser's own buttons: how far from the right edge they reach, and how much title bar is free beside them.
unsafe fn place_in(window: HWND, r: RECT, scale: f32, most: i32) -> (i32, i32) {
    let step = ((4.0 * scale) as i32).max(2);
    let y = r.top + (MIDDLE * scale) as i32;
    let (mut x, mut edge) = (r.right - step, None);
    let far = r.right - (BUTTONS * 1.6 * scale) as i32;
    while x > far {
        match hit(window, x, y) { Some(HTMINBUTTON) => edge = Some(x), Some(_) if edge.is_some() => break, Some(_) => {}, None => break }
        x -= step;
    }
    // To the pixel.
    if let Some(x) = edge.as_mut() { for _ in 1..step { if hit(window, *x - 1, y) == Some(HTMINBUTTON) { *x -= 1; } } }
    let edge = edge.unwrap_or(r.right - (BUTTONS * scale) as i32);
    let (mut x, mut free) = (edge - step, 0);
    while free < most && x > r.left { if hit(window, x, y) != Some(HTCAPTION) { break; } free += step; x -= step; }
    (r.right - edge, free)
}

fn px(n: f32, scale: f32) -> i32 { (n * scale).round() as i32 }
unsafe fn font(scale: f32) -> HFONT {
    CreateFontW(-px(12.0, scale), 0, 0, 0, FW_SEMIBOLD.0 as i32, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, ANTIALIASED_QUALITY, 0, w!("Segoe UI"))
}
unsafe fn width_of(text: &str, scale: f32) -> i32 {
    let dc = CreateCompatibleDC(None);
    let f = font(scale);
    let old = SelectObject(dc, f.into());
    let (mut size, chars) = (SIZE::default(), text.encode_utf16().collect::<Vec<_>>());
    let _ = GetTextExtentPoint32W(dc, &chars, &mut size);
    SelectObject(dc, old);
    let _ = DeleteObject(f.into());
    let _ = DeleteDC(dc);
    size.cx
}

impl App {
    fn text(&self) -> &'static str { if self.busy { self.words.busy } else { self.words.name } }

    unsafe fn sync(&mut self) {
        let mut found = (self.pid, Vec::new());
        let _ = EnumWindows(Some(each), LPARAM(&mut found as *mut _ as isize));
        let windows = found.1;
        self.eyes.retain(|e| { let stays = windows.contains(&e.browser); if !stays { let _ = DestroyWindow(e.window); } stays });
        for w in windows {
            if self.eyes.iter().any(|e| e.browser == w) { continue; }
            let made = CreateWindowExW(WS_EX_LAYERED | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW, CLASS, &HSTRING::from(self.words.hand), WS_POPUP, 0, 0, 1, 1, None, None, Some(GetModuleHandleW(None).unwrap_or_default().into()), None);
            let Ok(window) = made else { continue };
            self.add_tip(window);
            self.eyes.push(Eye { browser: w, window, from_right: 0, wide: false, size: (0, 0), scale: 0.0, looked: 0, drawn: None, at: (0, 0, 0, 0), hover: false });
        }
        for i in 0..self.eyes.len() { self.place(i); }
        self.tell();
    }
    fn tell(&mut self) {
        let mut now: Vec<String> = self.eyes.iter().map(|e| format!("eye {} {} {} {}", e.at.0, e.at.1, e.at.2, e.at.3)).collect();
        if now.is_empty() { now.push("eye none".into()); }
        let now = now.join("\n");
        if now != self.said { say(&now); self.said = now; }
    }

    unsafe fn place(&mut self, i: usize) {
        let text = self.text();
        let e = &mut self.eyes[i];
        let r = bounds(e.browser);
        let scale = GetDpiForWindow(e.browser).max(96) as f32 / 96.0;
        let size = (r.right - r.left, r.bottom - r.top);
        let side = px(draw::SIDE, scale);
        let broad = side + width_of(text, scale) + px(8.0, scale);
        let now = windows::Win32::System::SystemInformation::GetTickCount64();
        // Tabs come and go: what is free is asked again now and then, and at once for another size.
        if size != e.size || scale != e.scale || now - e.looked > 700 {
            let (edge, free) = place_in(e.browser, r, scale, broad + px(GAP + FREE, scale) + 8);
            e.from_right = edge + px(GAP, scale);
            e.wide = free >= broad + px(GAP + FREE, scale);
            e.size = size; e.scale = scale; e.looked = now;
        }
        let w = if e.wide || self.busy { broad } else { side };
        let at = (r.right - e.from_right - w, r.top + px(MIDDLE, scale) - side / 2, w, side);
        let look = (e.wide || self.busy, e.hover, self.busy, w, side);
        if e.drawn != Some(look) { paint(e.window, text, look, scale); e.drawn = Some(look); }
        if e.at != at { let _ = SetWindowPos(e.window, None, at.0, at.1, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE); e.at = at; }
        // Right above its browser, and under whatever covers that.
        let above = GetWindow(e.browser, GW_HWNDPREV).ok().filter(|h| !h.is_invalid());
        if above != Some(e.window) {
            let top = |h: HWND| GetWindowLongPtrW(h, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST.0 != 0;
            match above {
                Some(h) if !top(h) || top(e.browser) => { let _ = SetWindowPos(e.window, Some(h), 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE); }
                // The browser is the first of all ordinary windows: so becomes the eye. (Straight to the top is only for who has the focus.)
                _ => for to in [HWND_TOPMOST, HWND_NOTOPMOST] { let _ = SetWindowPos(e.window, Some(to), 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE); },
            }
        }
        if !IsWindowVisible(e.window).as_bool() { let _ = ShowWindow(e.window, SW_SHOWNOACTIVATE); }
    }

    unsafe fn add_tip(&self, window: HWND) {
        let mut words: Vec<u16> = self.words.tip.encode_utf16().chain([0]).collect();
        // Without its last field, or the tooltips of old programs (this one brings no manifest) refuse it.
        let mut tool = TTTOOLINFOW { cbSize: (size_of::<TTTOOLINFOW>() - size_of::<usize>()) as u32, uFlags: TTF_IDISHWND | TTF_SUBCLASS, hwnd: window, uId: window.0 as usize, lpszText: windows::core::PWSTR(words.as_mut_ptr()), ..Default::default() };
        SendMessageW(self.tip, TTM_ADDTOOLW, None, Some(LPARAM(&mut tool as *mut _ as isize)));
        SendMessageW(self.tip, TTM_SETMAXTIPWIDTH, None, Some(LPARAM(420)));
    }
}

unsafe fn paint(window: HWND, text: &str, (wide, hover, busy, w, h): (bool, bool, bool, i32, i32), scale: f32) {
    let dc = CreateCompatibleDC(None);
    let info = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: w, biHeight: -h, biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() }, ..Default::default() };
    let mut bits = std::ptr::null_mut();
    let Ok(bitmap) = CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0) else { let _ = DeleteDC(dc); return };
    let old = SelectObject(dc, bitmap.into());
    let color: (u8, u8, u8) = if busy { (90, 96, 104) } else if hover { (22, 118, 210) } else { (11, 92, 173) };
    let pixels = std::slice::from_raw_parts_mut(bits as *mut u32, (w * h) as usize);
    pixels.fill((color.0 as u32) << 16 | (color.1 as u32) << 8 | color.2 as u32);
    if wide {
        let f = font(scale);
        let was = SelectObject(dc, f.into());
        SetBkMode(dc, TRANSPARENT);
        SetTextColor(dc, COLORREF(0x00ff_ffff));
        let mut chars: Vec<u16> = text.encode_utf16().collect();
        let mut place = RECT { left: h, top: 0, right: w, bottom: h };
        DrawTextW(dc, &mut chars, &mut place, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
        SelectObject(dc, was);
        let _ = DeleteObject(f.into());
        let _ = GdiFlush();
    }
    // The drawing is 16 units in the middle of a square of 24.
    let unit = h as f32 / draw::SIDE;
    for y in 0..h { for x in 0..w {
        let p = &mut pixels[(y * w + x) as usize];
        let ink = if x < h { draw::lid((x as f32 + 0.5) / unit - 4.0, (y as f32 + 0.5) / unit - 4.0) } else { 0.0 };
        let a = draw::ground(x as f32 + 0.5, y as f32 + 0.5, w as f32, h as f32, 5.0 * scale);
        let part = |shift: u32| { let c = (*p >> shift & 255) as f32; ((c + (255.0 - c) * ink) * a).round() as u32 };
        *p = ((a * 255.0).round() as u32) << 24 | part(16) << 16 | part(8) << 8 | part(0);
    } }
    let (size, from) = (SIZE { cx: w, cy: h }, POINT::default());
    let blend = BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, SourceConstantAlpha: 255, AlphaFormat: AC_SRC_ALPHA as u8, ..Default::default() };
    let _ = UpdateLayeredWindow(window, None, None, Some(&size), Some(dc), Some(&from), COLORREF(0), Some(&blend), ULW_ALPHA);
    SelectObject(dc, old);
    let _ = DeleteObject(bitmap.into());
    let _ = DeleteDC(dc);
}

/// The three states by the same names as everywhere, the one that is so marked. True: agents may help.
unsafe fn choose(window: HWND) -> bool {
    let Some(((words, again), browser)) = with(|a| { a.menu = true; ((a.words, a.again.clone()), a.eyes.iter().find(|e| e.window == window).map(|e| (e.browser, e.at))) }) else { return false };
    let Some((browser, at)) = browser else { return false };
    let Ok(menu) = CreatePopupMenu() else { return false };
    let _ = AppendMenuW(menu, MF_STRING, CONTROL, &HSTRING::from(words.help));
    let _ = AppendMenuW(menu, MF_STRING | MF_GRAYED, 0, &HSTRING::from(words.blind));
    let _ = AppendMenuW(menu, MF_STRING, 11, &HSTRING::from(words.hand));
    let _ = CheckMenuRadioItem(menu, 0, 2, 2, MF_BYPOSITION.0);
    let _ = AppendMenuW(menu, MF_SEPARATOR, 0, None);
    // One sentence to a line: a menu does not break them.
    for line in again.split_inclusive(['.', '\u{3002}']).map(str::trim).filter(|l| !l.is_empty()) { let _ = AppendMenuW(menu, MF_STRING | MF_GRAYED, 0, &HSTRING::from(line)); }
    // A menu closes with a click elsewhere only when its window has the focus.
    let _ = SetForegroundWindow(window);
    let chosen = TrackPopupMenuEx(menu, (TPM_RETURNCMD | TPM_RIGHTALIGN | TPM_TOPALIGN | TPM_NONOTIFY).0, at.0 + at.2, at.1 + at.3 + 2, window, None);
    let _ = PostMessageW(Some(window), WM_NULL, WPARAM(0), LPARAM(0));
    let _ = DestroyMenu(menu);
    let _ = SetForegroundWindow(browser);
    with(|a| a.menu = false);
    chosen.0 as usize == CONTROL
}

unsafe extern "system" fn proc(window: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    match message {
        WM_MOUSEACTIVATE => return LRESULT(MA_NOACTIVATE as isize),
        WM_SETCURSOR => { if let Ok(c) = LoadCursorW(None, IDC_HAND) { SetCursor(Some(c)); } return LRESULT(1); }
        WM_MOUSEMOVE => {
            let mut leave = TRACKMOUSEEVENT { cbSize: size_of::<TRACKMOUSEEVENT>() as u32, dwFlags: TME_LEAVE, hwndTrack: window, dwHoverTime: 0 };
            let _ = TrackMouseEvent(&mut leave);
            hover(window, true);
        }
        WM_MOUSELEAVE_ => hover(window, false),
        WM_LBUTTONUP | WM_RBUTTONUP => {
            // Only his own hand lets agents in: no click that a program made.
            let mut from = INPUT_MESSAGE_SOURCE::default();
            let made = GetCurrentInputMessageSource(&mut from).is_ok() && from.originId == IMO_INJECTED;
            if !made && with(|a| !a.busy && !a.menu) == Some(true) && choose(window) {
                with(|a| { a.busy = true; a.sync(); });
                say("control");
            }
            return LRESULT(0);
        }
        WM_TIMER if w.0 == TICK => { with(|a| a.sync()); return LRESULT(0); }
        WM_SAID => {
            let words = *Box::from_raw(l.0 as *mut String);
            with(|a| { a.busy = false; a.sync(); });
            MessageBoxW(None, &HSTRING::from(words), w!("PKM"), MB_OK | MB_ICONINFORMATION | MB_SETFOREGROUND);
            return LRESULT(0);
        }
        WM_END => { if with(|a| end(a.pid)) == Some(true) { say("ends"); } return LRESULT(0); }
        WM_OVER => { PostQuitMessage(0); return LRESULT(0); }
        _ => {}
    }
    DefWindowProcW(window, message, w, l)
}
const WM_MOUSELEAVE_: u32 = 0x02A3;
unsafe fn hover(window: HWND, on: bool) {
    with(|a| if let Some(i) = a.eyes.iter().position(|e| e.window == window && e.hover != on) { a.eyes[i].hover = on; a.place(i); });
}

unsafe extern "system" fn moved(_: HWINEVENTHOOK, event: u32, window: HWND, object: i32, child: i32, _: u32, _: u32) {
    if object != OBJID_WINDOW.0 || child != 0 { return; }
    with(|a| match a.eyes.iter().position(|e| e.browser == window) {
        Some(i) if event == EVENT_OBJECT_LOCATIONCHANGE && is_browser(window) => { a.place(i); a.tell(); }
        // Something else of the browser's moved: a menu, a bubble.
        None if event == EVENT_OBJECT_LOCATIONCHANGE => {}
        _ => a.sync(),
    });
}

pub fn run() {
    let args: Vec<String> = std::env::args().collect();
    let (profile, pid) = (args.get(1).cloned().unwrap_or_default(), args.get(2).and_then(|n| n.parse::<u32>().ok()));
    let words = if args.get(3).is_some_and(|l| l.starts_with("zh")) { &ZH } else { &EN };
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        // It may only be starting.
        let mut found = None;
        for _ in 0..100 { found = browser_of(&profile); if found.is_some() { break; } std::thread::sleep(std::time::Duration::from_millis(100)); }
        let Some(pid) = found.or(pid) else { say("eye none"); return };
        let Ok(process) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) else { say("eye none"); return };
        say(&format!("pid {pid}"));

        let instance = GetModuleHandleW(None).unwrap_or_default();
        let class = WNDCLASSEXW { cbSize: size_of::<WNDCLASSEXW>() as u32, lpfnWndProc: Some(proc), hInstance: instance.into(), lpszClassName: CLASS, ..Default::default() };
        RegisterClassExW(&class);
        let _ = InitCommonControlsEx(&INITCOMMONCONTROLSEX { dwSize: size_of::<INITCOMMONCONTROLSEX>() as u32, dwICC: ICC_WIN95_CLASSES });
        let Ok(base) = CreateWindowExW(WS_EX_TOOLWINDOW, CLASS, w!("PKM"), WS_POPUP, 0, 0, 0, 0, None, None, Some(instance.into()), None) else { return };
        let tip = CreateWindowExW(WS_EX_TOPMOST, TOOLTIPS_CLASSW, None, WS_POPUP | WINDOW_STYLE(TTS_ALWAYSTIP | TTS_NOPREFIX), 0, 0, 0, 0, Some(base), None, Some(instance.into()), None).unwrap_or_default();
        let again = args.get(4).cloned().unwrap_or_default();
        APP.with(|a| *a.borrow_mut() = Some(App { pid, words, again, eyes: Vec::new(), base, tip, busy: false, menu: false, said: String::new() }));

        // The end of the browser, or of PKM.
        let to = base.0 as isize;
        let process = process.0 as isize;
        std::thread::spawn(move || { WaitForSingleObject(HANDLE(process as _), INFINITE); let _ = PostMessageW(Some(HWND(to as _)), WM_OVER, WPARAM(0), LPARAM(0)); });
        std::thread::spawn(move || {
            for line in std::io::stdin().lock().lines() {
                let Ok(line) = line else { break };
                if line == "end" { let _ = PostMessageW(Some(HWND(to as _)), WM_END, WPARAM(0), LPARAM(0)); }
                if let Some(words) = line.strip_prefix("error ") { let _ = PostMessageW(Some(HWND(to as _)), WM_SAID, WPARAM(0), LPARAM(Box::into_raw(Box::new(words.to_string())) as isize)); }
            }
            let _ = PostMessageW(Some(HWND(to as _)), WM_OVER, WPARAM(0), LPARAM(0));
        });
        SetWinEventHook(EVENT_OBJECT_CREATE, EVENT_OBJECT_LOCATIONCHANGE, None, Some(moved), pid, 0, WINEVENT_OUTOFCONTEXT);
        SetWinEventHook(EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZEEND, None, Some(moved), pid, 0, WINEVENT_OUTOFCONTEXT);
        SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, None, Some(moved), 0, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS);
        SetTimer(Some(base), TICK, 400, None);
        with(|a| a.sync());
        let mut m = MSG::default();
        while GetMessageW(&mut m, None, 0, 0).0 > 0 { let _ = TranslateMessage(&m); DispatchMessageW(&m); }
        with(|a| { for e in &a.eyes { let _ = DestroyWindow(e.window); } let _ = DestroyWindow(a.base); });
    }
}
