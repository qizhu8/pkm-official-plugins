// A window that looks and answers like a browser's on Windows, for tests/perf/eye-wine.mjs. `pretend <profile folder>`; commands on stdin:
// `tabs <n>` how far the tabs reach · `at <x> <y> <w> <h>` · `min` · `restore` · `max` · `full` · `cover` another window over it · `uncover` · `who <x> <y>` the window at this point · `end`
#![cfg_attr(not(windows), allow(unused))]
#[cfg(not(windows))]
fn main() {}
#[cfg(windows)]
fn main() { unsafe { win::run() } }

#[cfg(windows)]
mod win {
    use std::io::BufRead;
    use std::sync::atomic::{AtomicI32, Ordering::SeqCst};
    use windows::core::{w, HSTRING};
    use windows::Win32::Foundation::*;
    use windows::Win32::Graphics::Gdi::*;
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::WindowsAndMessaging::*;
    static TABS: AtomicI32 = AtomicI32::new(260);
    const BAR: i32 = 41;

    unsafe extern "system" fn proc(window: HWND, m: u32, w: WPARAM, l: LPARAM) -> LRESULT {
        match m {
            WM_NCCALCSIZE if w.0 != 0 => LRESULT(0),
            WM_NCHITTEST => {
                let (x, y) = (l.0 as i16 as i32, (l.0 >> 16) as i16 as i32);
                let mut r = RECT::default();
                let _ = GetWindowRect(window, &mut r);
                let (x, y, w) = (x - r.left, y - r.top, r.right - r.left);
                LRESULT(if y < 0 || y >= BAR { HTCLIENT } else if x >= w - 46 { HTCLOSE } else if x >= w - 92 { HTMAXBUTTON } else if x >= w - 138 { HTMINBUTTON } else if x < TABS.load(SeqCst).min(w - 138 - 42) { HTCLIENT } else { HTCAPTION } as isize)
            }
            WM_PAINT => {
                let mut p = PAINTSTRUCT::default();
                let dc = BeginPaint(window, &mut p);
                let mut r = RECT::default();
                let _ = GetClientRect(window, &mut r);
                let fill = |l, t, rr, b, c| { let brush = CreateSolidBrush(COLORREF(c)); FillRect(dc, &RECT { left: l, top: t, right: rr, bottom: b }, brush); let _ = DeleteObject(brush.into()); };
                fill(0, 0, r.right, BAR, 0xe6ddd3);
                fill(0, BAR, r.right, r.bottom, 0xffffff);
                let tabs = TABS.load(SeqCst).min(r.right - 180);
                let mut x = 8;
                while x + 60 < tabs { fill(x, 8, (x + 230).min(tabs), BAR, if x == 8 { 0xffffff } else { 0xf4eee8 }); x += 234; }
                for i in 0..3 { fill(r.right - 138 + i * 46 + 18, 19, r.right - 138 + i * 46 + 28, 21, 0x303030); }
                fill(90, BAR + 8, r.right - 120, BAR + 36, 0xf6f1ee);
                let _ = EndPaint(window, &p);
                LRESULT(0)
            }
            WM_CLOSE | WM_ENDSESSION => { PostQuitMessage(0); LRESULT(0) }
            _ => DefWindowProcW(window, m, w, l),
        }
    }
    unsafe extern "system" fn plain(window: HWND, m: u32, w: WPARAM, l: LPARAM) -> LRESULT { DefWindowProcW(window, m, w, l) }

    pub unsafe fn run() {
        let instance: HINSTANCE = GetModuleHandleW(None).unwrap().into();
        for (name, f) in [(w!("Chrome_WidgetWin_1"), proc as unsafe extern "system" fn(HWND, u32, WPARAM, LPARAM) -> LRESULT), (w!("Chrome_MessageWindow"), plain), (w!("Other"), plain)] {
            RegisterClassExW(&WNDCLASSEXW { cbSize: size_of::<WNDCLASSEXW>() as u32, lpfnWndProc: Some(f), hInstance: instance, lpszClassName: name, hbrBackground: HBRUSH((COLOR_WINDOW.0 + 1) as usize as _), ..Default::default() });
        }
        let make = |class, title: &str, style, r: (i32, i32, i32, i32), parent| CreateWindowExW(WINDOW_EX_STYLE(0), class, &HSTRING::from(title), style, r.0, r.1, r.2, r.3, parent, None, Some(instance), None).unwrap();
        make(w!("Chrome_MessageWindow"), &std::env::args().nth(1).unwrap(), WINDOW_STYLE(0), (0, 0, 0, 0), Some(HWND_MESSAGE));
        let b = make(w!("Chrome_WidgetWin_1"), "A page", WS_OVERLAPPEDWINDOW, (100, 80, 1000, 560), None);
        let _ = SetWindowPos(b, None, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED);
        let _ = ShowWindow(b, SW_SHOW);
        let cover = make(w!("Other"), "Something else", WS_OVERLAPPEDWINDOW, (760, 60, 420, 220), None);
        let (tx, rx) = std::sync::mpsc::channel::<String>();
        std::thread::spawn(move || for l in std::io::stdin().lock().lines().map_while(Result::ok) { let _ = tx.send(l); });
        SetTimer(None, 0, 30, None);
        let mut m = MSG::default();
        while GetMessageW(&mut m, None, 0, 0).0 > 0 {
            DispatchMessageW(&m);
            while let Ok(l) = rx.try_recv() {
                let a: Vec<&str> = l.split_whitespace().collect();
                let n = |i: usize| a.get(i).and_then(|x| x.parse().ok()).unwrap_or(0);
                match a.first().copied().unwrap_or("") {
                    "tabs" => { TABS.store(n(1), SeqCst); let _ = InvalidateRect(Some(b), None, true); }
                    "at" => { let _ = SetWindowPos(b, None, n(1), n(2), n(3), n(4), SWP_NOZORDER | SWP_NOACTIVATE); }
                    "min" => { let _ = ShowWindow(b, SW_MINIMIZE); }
                    "restore" => { let _ = SetWindowLongPtrW(b, GWL_STYLE, (WS_OVERLAPPEDWINDOW | WS_VISIBLE).0 as isize); let _ = ShowWindow(b, SW_RESTORE); }
                    "max" => { let _ = ShowWindow(b, SW_MAXIMIZE); }
                    "full" => { SetWindowLongPtrW(b, GWL_STYLE, (WS_POPUP | WS_VISIBLE).0 as isize); let _ = SetWindowPos(b, None, 0, 0, 1400, 900, SWP_NOZORDER | SWP_FRAMECHANGED); }
                    "cover" => { let _ = ShowWindow(cover, SW_SHOW); let _ = SetWindowPos(cover, Some(HWND_TOP), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE); let _ = SetForegroundWindow(cover); }
                    "uncover" => { let _ = ShowWindow(cover, SW_HIDE); let _ = SetForegroundWindow(b); }
                    "who" => {
                        let mut name = [0u16; 32];
                        let n = GetClassNameW(WindowFromPoint(POINT { x: n(1), y: n(2) }), &mut name) as usize;
                        println!("who {}", String::from_utf16_lossy(&name[..n]));
                    }
                    "end" => PostQuitMessage(0),
                    _ => {}
                }
            }
        }
    }
}
