//! The Windows desktop: GDI capture of the primary monitor, UI Automation, SendInput (tagged), Raw Input to tell the
//! user's physical mouse and keyboard from ours, session lock notifications, and the overlay (edge frame, status bar,
//! cards, cursor halo, target highlight) — every overlay window excluded from screen capture, so the model never sees
//! it, and its buttons act only on physical clicks.
//!
//! No `uiAccess`, never elevated: Windows itself keeps our input out of admin windows, UAC and the secure desktop.

pub mod teams;

use crate::core::frame::Bgra;
use crate::core::guard::{physical_click, InputFrom, Source};
use crate::core::held::{self, Held};
use crate::core::ink::{compose, Font, Type};
use crate::core::keys::{self, Key};
use crate::core::overlay::{Cmd, Color, Draw, Op, Style, View, Win, PINK, PURPLE};
use crate::core::panel::Screen;
use crate::core::report::{self, lock};
use crate::core::{now_ms, Button, Desktop, Element, Node, Owner, Point, Rect, WindowInfo};
use crate::{Overlay, Shared};
use serde_json::Value;
use std::cell::RefCell;
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use windows::core::{w, BOOL, PCWSTR, PWSTR};
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Dwm::DwmFlush;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
use windows::Win32::System::Com::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::RemoteDesktop::{ProcessIdToSessionId, WTSRegisterSessionNotification, NOTIFY_FOR_THIS_SESSION};
use windows::Win32::System::StationsAndDesktops::*;
use windows::Win32::System::Threading::*;
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::UI::Accessibility::*;
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::Input::*;
use windows::Win32::UI::WindowsAndMessaging::*;

/// `dwExtraInfo` of every input event we send: tells ours from anyone else's.
const TAG: usize = 0x504B_4D44; // "PKMD"
const WM_COMMAND_QUEUE: u32 = WM_APP + 1;
const WM_SESSION_CHANGE: u32 = 0x02B1;

static SHARED: OnceLock<Arc<Shared>> = OnceLock::new();
/// The last button event of a named device on the overlay.
static LAST_PHYSICAL_BUTTON: AtomicU64 = AtomicU64::new(0);

fn rect_of(r: RECT) -> Rect {
    Rect { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top }
}

// ---- interactive desktop ------------------------------------------------------------------------------------------

/// The name of the desktop that receives input now (`Default`, or `Winlogon` for UAC / the lock screen).
fn input_desktop() -> Option<String> {
    unsafe {
        let desk = OpenInputDesktop(DESKTOP_CONTROL_FLAGS(0), false, DESKTOP_ACCESS_FLAGS(0x0001)).ok()?;
        let mut buf = [0u16; 64];
        let mut needed = 0u32;
        let ok = GetUserObjectInformationW(HANDLE(desk.0), UOI_NAME, Some(buf.as_mut_ptr() as _), (buf.len() * 2) as u32, Some(&mut needed)).is_ok();
        let _ = CloseDesktop(desk);
        ok.then(|| String::from_utf16_lossy(&buf).trim_end_matches('\0').to_string())
    }
}

pub fn interactive() -> (bool, Option<String>) {
    unsafe {
        let mut session = 0u32;
        if ProcessIdToSessionId(GetCurrentProcessId(), &mut session).is_ok() && session == 0 {
            return (false, Some("PKM is not running on your desktop session (session 0): start PKM from your Windows sign-in".into()));
        }
    }
    match input_desktop().as_deref() {
        Some("Default") => (true, None),
        Some(other) => (false, Some(format!("Windows shows a secure screen ({other}); PKM waits"))),
        None => (false, Some("this process cannot reach the desktop that receives input".into())),
    }
}

// ---- processes ------------------------------------------------------------------------------------------------------

fn process_info(pid: u32) -> (String, bool) {
    unsafe {
        let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return (String::new(), true) };
        let mut buf = [0u16; 520];
        let mut size = buf.len() as u32;
        let name = if QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut size).is_ok() {
            let full = String::from_utf16_lossy(&buf[..size as usize]);
            full.rsplit(['\\', '/']).next().unwrap_or("").to_string()
        } else {
            String::new()
        };
        let mut elevated = false;
        let mut token = HANDLE::default();
        if OpenProcessToken(h, TOKEN_QUERY, &mut token).is_ok() {
            let mut e = TOKEN_ELEVATION::default();
            let mut len = 0u32;
            if GetTokenInformation(token, TokenElevation, Some(&mut e as *mut _ as _), std::mem::size_of::<TOKEN_ELEVATION>() as u32, &mut len).is_ok() {
                elevated = e.TokenIsElevated != 0;
            }
            let _ = CloseHandle(token);
        } else {
            // Higher integrity than us: treat as admin.
            elevated = true;
        }
        let _ = CloseHandle(h);
        (name, elevated)
    }
}

fn self_elevated() -> bool {
    process_info(unsafe { GetCurrentProcessId() }).1
}

fn process_of(hwnd: HWND) -> u32 {
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    pid
}

fn class_of(hwnd: HWND) -> String {
    let mut buf = [0u16; 256];
    let n = unsafe { GetClassNameW(hwnd, &mut buf) };
    String::from_utf16_lossy(&buf[..n.max(0) as usize])
}

/// The app inside a store app's frame (the frame itself belongs to ApplicationFrameHost.exe), or 0.
fn framed_app(frame: HWND) -> u32 {
    unsafe { FindWindowExW(Some(frame), None, w!("Windows.UI.Core.CoreWindow"), PCWSTR::null()) }.map(process_of).unwrap_or(0)
}

/// The top-level window of `hwnd`, the window that gets the input (the deepest one under the pointer, or the focus).
fn window_info(hwnd: HWND) -> WindowInfo {
    unsafe {
        if hwnd.0.is_null() {
            return WindowInfo::default();
        }
        let root = GetAncestor(hwnd, GA_ROOT);
        let root = if root.0.is_null() { hwnd } else { root };
        let mut buf = [0u16; 512];
        let n = GetWindowTextW(root, &mut buf);
        let title = String::from_utf16_lossy(&buf[..n.max(0) as usize]);
        let mut pid = process_of(root);
        let own = pid == GetCurrentProcessId();
        let (mut app, mut elevated) = process_info(pid);
        if app.eq_ignore_ascii_case("ApplicationFrameHost.exe") {
            let inside = framed_app(root);
            if inside != 0 && inside != pid {
                pid = inside;
                (app, elevated) = process_info(pid);
            }
        }
        let receiver = process_of(hwnd);
        let inner = (receiver != pid && receiver != process_of(root)).then(|| process_info(receiver).0);
        let top = GetAncestor(root, GA_ROOTOWNER);
        let owner = (!top.0.is_null() && top != root).then(|| {
            let mut pid = process_of(top);
            let mut app = process_info(pid).0;
            if app.eq_ignore_ascii_case("ApplicationFrameHost.exe") {
                pid = framed_app(top);
                app = if pid == 0 { String::new() } else { process_info(pid).0 };
            }
            Owner { app, class: class_of(top) }
        });
        WindowInfo { app, title, pid, elevated: elevated && !self_elevated(), own, class: class_of(root), owner, inner }
    }
}

// ---- UI Automation ----------------------------------------------------------------------------------------------------

thread_local! {
    static UIA: Option<IUIAutomation> = unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok()
    };
}

fn role_name(id: i32) -> &'static str {
    const NAMES: [&str; 41] = ["button", "calendar", "check box", "combo box", "edit", "hyperlink", "image", "list item", "list", "menu",
        "menu bar", "menu item", "progress bar", "radio button", "scroll bar", "slider", "spinner", "status bar", "tab", "tab item", "text",
        "tool bar", "tool tip", "tree", "tree item", "custom", "group", "thumb", "data grid", "data item", "document", "split button", "window",
        "pane", "header", "header item", "table", "title bar", "separator", "semantic zoom", "app bar"];
    NAMES.get((id - 50000).max(0) as usize).copied().unwrap_or("element")
}

fn current_element(e: &IUIAutomationElement) -> Element {
    unsafe {
        let password = e.CurrentIsPassword().map(|b| b.as_bool()).unwrap_or(false);
        let role = role_name(e.CurrentControlType().map(|t| t.0).unwrap_or(0));
        let value = if password || !matches!(role, "edit" | "combo box" | "document") { None } else {
            e.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId).ok()
                .and_then(|p| p.CurrentValue().ok()).map(|v| v.to_string().chars().take(200).collect())
        };
        Element {
            role: role.into(),
            name: e.CurrentName().map(|n| n.to_string()).unwrap_or_default().chars().take(200).collect(),
            rect: e.CurrentBoundingRectangle().map(rect_of).unwrap_or_default(),
            enabled: e.CurrentIsEnabled().map(|b| b.as_bool()).unwrap_or(true),
            focused: e.CurrentHasKeyboardFocus().map(|b| b.as_bool()).unwrap_or(false),
            password,
            value,
            automation_id: e.CurrentAutomationId().ok().map(|s| s.to_string()).filter(|s| !s.is_empty()),
        }
    }
}

fn cached_element(e: &IUIAutomationElement) -> Element {
    unsafe {
        Element {
            role: role_name(e.CachedControlType().map(|t| t.0).unwrap_or(0)).into(),
            name: e.CachedName().map(|n| n.to_string()).unwrap_or_default().chars().take(200).collect(),
            rect: e.CachedBoundingRectangle().map(rect_of).unwrap_or_default(),
            enabled: e.CachedIsEnabled().map(|b| b.as_bool()).unwrap_or(true),
            focused: e.CachedHasKeyboardFocus().map(|b| b.as_bool()).unwrap_or(false),
            password: e.CachedIsPassword().map(|b| b.as_bool()).unwrap_or(false),
            value: None,
            automation_id: e.CachedAutomationId().ok().map(|s| s.to_string()).filter(|s| !s.is_empty()),
        }
    }
}

fn tree(max_nodes: usize, depth: usize) -> Vec<Node> {
    UIA.with(|uia| {
        let Some(uia) = uia else { return Vec::new() };
        unsafe {
            let hwnd = GetForegroundWindow();
            let Ok(root) = uia.ElementFromHandle(hwnd) else { return Vec::new() };
            let Ok(request) = uia.CreateCacheRequest() else { return Vec::new() };
            for id in [UIA_NamePropertyId, UIA_ControlTypePropertyId, UIA_BoundingRectanglePropertyId, UIA_IsEnabledPropertyId,
                UIA_HasKeyboardFocusPropertyId, UIA_IsPasswordPropertyId, UIA_AutomationIdPropertyId] {
                let _ = request.AddProperty(id);
            }
            let _ = request.SetTreeScope(TreeScope_Subtree);
            // Only what is on screen, in the control view.
            if let (Ok(view), Ok(onscreen)) = (uia.ControlViewCondition(), uia.CreatePropertyCondition(UIA_IsOffscreenPropertyId, &VARIANT::from(false))) {
                if let Ok(both) = uia.CreateAndCondition(&view, &onscreen) {
                    let _ = request.SetTreeFilter(&both);
                }
            }
            let Ok(cached) = root.BuildUpdatedCache(&request) else { return Vec::new() };
            let mut nodes: Vec<Node> = Vec::new();
            // Breadth-first so the top of the window comes first when the tree is cut.
            let mut queue: VecDeque<(IUIAutomationElement, Option<usize>, usize)> = VecDeque::from([(cached, None, 0)]);
            while let Some((e, parent, level)) = queue.pop_front() {
                if nodes.len() >= max_nodes {
                    break;
                }
                let element = cached_element(&e);
                let container = matches!(element.role.as_str(), "pane" | "group" | "custom") && element.name.is_empty();
                let index = if container && parent.is_some() { parent } else {
                    nodes.push(Node { element, parent });
                    Some(nodes.len() - 1)
                };
                if level >= depth {
                    continue;
                }
                if let Ok(children) = e.GetCachedChildren() {
                    for i in 0..children.Length().unwrap_or(0) {
                        if let Ok(child) = children.GetElement(i) {
                            queue.push_back((child, index, level + 1));
                        }
                    }
                }
            }
            nodes
        }
    })
}

// ---- input ------------------------------------------------------------------------------------------------------------

fn send(inputs: &[INPUT]) {
    if let Some(shared) = SHARED.get() {
        shared.last_sent.store(now_ms(), Ordering::SeqCst);
    }
    unsafe {
        SendInput(inputs, std::mem::size_of::<INPUT>() as i32);
    }
}

fn mouse(flags: MOUSE_EVENT_FLAGS, dx: i32, dy: i32, data: i32) -> INPUT {
    INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT { dx, dy, mouseData: data as u32, dwFlags: flags, time: 0, dwExtraInfo: TAG } } }
}

fn keyboard(vk: u16, scan: u16, flags: KEYBD_EVENT_FLAGS) -> INPUT {
    INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VIRTUAL_KEY(vk), wScan: scan, dwFlags: flags, time: 0, dwExtraInfo: TAG } } }
}

fn button_event(b: Button, down: bool) -> INPUT {
    let flags = match (b, down) {
        (Button::Left, true) => MOUSEEVENTF_LEFTDOWN,
        (Button::Left, false) => MOUSEEVENTF_LEFTUP,
        (Button::Right, true) => MOUSEEVENTF_RIGHTDOWN,
        (Button::Right, false) => MOUSEEVENTF_RIGHTUP,
        (Button::Middle, true) => MOUSEEVENTF_MIDDLEDOWN,
        (Button::Middle, false) => MOUSEEVENTF_MIDDLEUP,
    };
    mouse(flags, 0, 0, 0)
}

fn key_event(k: Key, down: bool) {
    let up = if down { KEYBD_EVENT_FLAGS(0) } else { KEYEVENTF_KEYUP };
    match k {
        Key::Vk(vk) => {
            let ext = if keys::extended(vk) { KEYEVENTF_EXTENDEDKEY } else { KEYBD_EVENT_FLAGS(0) };
            let scan = unsafe { MapVirtualKeyW(vk as u32, MAPVK_VK_TO_VSC) } as u16;
            send(&[keyboard(vk, scan, up | ext)]);
        }
        Key::Char(c) => {
            let mut units = [0u16; 2];
            for unit in c.encode_utf16(&mut units) {
                send(&[keyboard(0, *unit, KEYEVENTF_UNICODE | up)]);
            }
        }
    }
}

/// Let go of these keys and buttons. Takes no lock: it also runs while the process crashes.
pub fn release(held: &[Held]) {
    for h in held {
        match *h {
            Held::Key(k) => key_event(k, false),
            Held::Button(b) => send(&[button_event(b, false)]),
        }
    }
}

/// `--release`: let go of every modifier and mouse button that is down, whoever pressed it (a helper ended from outside
/// could not do it itself).
pub fn release_down() {
    let down = |vk: u16| unsafe { GetAsyncKeyState(vk as i32) } as u16 & 0x8000 != 0;
    let buttons = [(VK_LBUTTON, Button::Left), (VK_RBUTTON, Button::Right), (VK_MBUTTON, Button::Middle)];
    let modifiers = [VK_LSHIFT, VK_RSHIFT, VK_LCONTROL, VK_RCONTROL, VK_LMENU, VK_RMENU, VK_LWIN, VK_RWIN];
    let held: Vec<Held> = buttons.into_iter().filter(|(vk, _)| down(vk.0)).map(|(_, b)| Held::Button(b))
        .chain(modifiers.into_iter().filter(|vk| down(vk.0)).map(|vk| Held::Key(Key::Vk(vk.0)))).collect();
    release(&held);
}

pub struct WinDesktop {
    screen: Rect,
}

impl WinDesktop {
    fn new() -> WinDesktop {
        unsafe {
            WinDesktop { screen: Rect { x: 0, y: 0, width: GetSystemMetrics(SM_CXSCREEN), height: GetSystemMetrics(SM_CYSCREEN) } }
        }
    }
}

impl Desktop for WinDesktop {
    fn screen(&self) -> Rect {
        self.screen
    }

    fn capture(&mut self) -> Result<Bgra, String> {
        if input_desktop().as_deref() != Some("Default") {
            return Err("secure-desktop: Windows shows a secure screen (sign-in, UAC or lock); PKM waits".into());
        }
        let (w, h) = (self.screen.width, self.screen.height);
        let _hidden = Hidden::unless_excluded();
        unsafe {
            let screen = GetDC(None);
            let mem = CreateCompatibleDC(Some(screen));
            let bmp = CreateCompatibleBitmap(screen, w, h);
            let old = SelectObject(mem, bmp.into());
            let blit = BitBlt(mem, 0, 0, w, h, Some(screen), self.screen.x, self.screen.y, SRCCOPY | CAPTUREBLT);
            let data = bits(mem, bmp, w, h);
            SelectObject(mem, old);
            let _ = DeleteObject(bmp.into());
            let _ = DeleteDC(mem);
            ReleaseDC(None, screen);
            blit.map_err(|e| format!("screen capture failed: {e}"))?;
            let data = data.ok_or("screen capture failed (GetDIBits)")?;
            Ok(Bgra { width: w as usize, height: h as usize, data })
        }
    }

    fn cursor(&self) -> Point {
        let mut p = POINT::default();
        unsafe {
            let _ = GetCursorPos(&mut p);
        }
        Point { x: p.x, y: p.y }
    }

    fn foreground(&self) -> WindowInfo {
        unsafe {
            let front = GetForegroundWindow();
            let mut gui = GUITHREADINFO { cbSize: std::mem::size_of::<GUITHREADINFO>() as u32, ..Default::default() };
            let focus = GetGUIThreadInfo(0, &mut gui).map(|_| gui.hwndFocus).unwrap_or_default();
            // The focused child gets the keys, if it is in that window.
            window_info(if !focus.0.is_null() && GetAncestor(focus, GA_ROOT) == front { focus } else { front })
        }
    }

    fn window_at(&self, p: Point) -> WindowInfo {
        let at = POINT { x: p.x, y: p.y };
        unsafe {
            let hwnd = WindowFromPoint(at);
            // Our halo and frames let clicks through: what counts is the window below them.
            if process_of(hwnd) == GetCurrentProcessId() && GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TRANSPARENT.0 != 0 {
                return window_info(ChildWindowFromPointEx(GetDesktopWindow(), at, CWP_SKIPINVISIBLE | CWP_SKIPDISABLED | CWP_SKIPTRANSPARENT));
            }
            window_info(hwnd)
        }
    }

    fn element_at(&self, p: Point) -> Option<Element> {
        UIA.with(|uia| unsafe {
            let e = uia.as_ref()?.ElementFromPoint(POINT { x: p.x, y: p.y }).ok()?;
            // The overlay is no part of what the agent sees.
            let own = e.CurrentProcessId().is_ok_and(|pid| pid as u32 == GetCurrentProcessId());
            (!own).then(|| current_element(&e))
        })
    }

    fn focused(&self) -> Option<Element> {
        UIA.with(|uia| unsafe { uia.as_ref()?.GetFocusedElement().ok().map(|e| current_element(&e)) })
    }

    fn ui_tree(&self, max_nodes: usize, depth: usize) -> Vec<Node> {
        tree(max_nodes, depth)
    }

    fn move_to(&mut self, p: Point) {
        unsafe {
            let (vx, vy) = (GetSystemMetrics(SM_XVIRTUALSCREEN), GetSystemMetrics(SM_YVIRTUALSCREEN));
            let (vw, vh) = (GetSystemMetrics(SM_CXVIRTUALSCREEN).max(1), GetSystemMetrics(SM_CYVIRTUALSCREEN).max(1));
            let nx = ((p.x - vx) as i64 * 65535 / (vw - 1).max(1) as i64) as i32;
            let ny = ((p.y - vy) as i64 * 65535 / (vh - 1).max(1) as i64) as i32;
            send(&[mouse(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK, nx, ny, 0)]);
        }
    }

    fn button(&mut self, b: Button, down: bool) {
        held::note(Held::Button(b), down);
        send(&[button_event(b, down)]);
    }

    fn wheel(&mut self, dx: i32, dy: i32) {
        if dy != 0 {
            send(&[mouse(MOUSEEVENTF_WHEEL, 0, 0, dy)]);
        }
        if dx != 0 {
            send(&[mouse(MOUSEEVENTF_HWHEEL, 0, 0, dx)]);
        }
    }

    fn key(&mut self, k: Key, down: bool) -> Result<(), String> {
        held::note(Held::Key(k), down);
        key_event(k, down);
        Ok(())
    }

    fn text(&mut self, text: &str) {
        let mut inputs = Vec::new();
        for c in text.chars() {
            match c {
                '\n' => {
                    inputs.push(keyboard(keys::VK_RETURN, 0, KEYBD_EVENT_FLAGS(0)));
                    inputs.push(keyboard(keys::VK_RETURN, 0, KEYEVENTF_KEYUP));
                }
                '\r' => {}
                '\t' => {
                    inputs.push(keyboard(keys::VK_TAB, 0, KEYBD_EVENT_FLAGS(0)));
                    inputs.push(keyboard(keys::VK_TAB, 0, KEYEVENTF_KEYUP));
                }
                _ => {
                    let mut units = [0u16; 2];
                    for unit in c.encode_utf16(&mut units) {
                        inputs.push(keyboard(0, *unit, KEYEVENTF_UNICODE));
                        inputs.push(keyboard(0, *unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP));
                    }
                }
            }
        }
        send(&inputs);
    }

    fn find_windows(&self, app: &str) -> Vec<(isize, WindowInfo)> {
        struct Search {
            needle: String,
            found: Vec<(isize, WindowInfo)>,
        }
        unsafe extern "system" fn each(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let _ = report::guard(|| unsafe {
                let search = &mut *(lparam.0 as *mut Search);
                if IsWindowVisible(hwnd).as_bool() && GetWindowTextLengthW(hwnd) > 0 && GetAncestor(hwnd, GA_ROOTOWNER) == hwnd {
                    let w = window_info(hwnd);
                    let app = w.app.to_lowercase();
                    if app.trim_end_matches(".exe") == search.needle.trim_end_matches(".exe") || w.title.to_lowercase().contains(&search.needle) {
                        search.found.push((hwnd.0 as isize, w));
                    }
                }
            });
            BOOL(1)
        }
        let mut search = Search { needle: app.to_lowercase(), found: Vec::new() };
        unsafe {
            let _ = EnumWindows(Some(each), LPARAM(&mut search as *mut Search as isize));
        }
        search.found
    }

    fn raise(&mut self, window: isize) -> Result<(), String> {
        let hwnd = HWND(window as _);
        unsafe {
            if IsIconic(hwnd).as_bool() {
                let _ = ShowWindow(hwnd, SW_RESTORE);
            }
            if GetForegroundWindow() == hwnd {
                return Ok(());
            }
            // Windows lets the process that sent the last input bring a window to the front: send a harmless ALT tap. With
            // a key inside that means nothing: a lone ALT opens the menu bar, and what is typed next goes there.
            const NO_KEY: u16 = 0xE8;
            let (down, up) = (KEYBD_EVENT_FLAGS(0), KEYEVENTF_KEYUP);
            send(&[keyboard(keys::VK_MENU, 0, down), keyboard(NO_KEY, 0, down), keyboard(NO_KEY, 0, up), keyboard(keys::VK_MENU, 0, up)]);
            if !SetForegroundWindow(hwnd).as_bool() {
                return Err(format!("Windows did not let PKM bring {} to the front", window_info(hwnd).title));
            }
        }
        Ok(())
    }
}

// ---- overlay ---------------------------------------------------------------------------------------------------------

type Done = Result<(), String>;

/// Work for the UI thread. All but `Do` answer: whether it worked, or what was asked.
enum Job {
    Do(Cmd),
    Show(Value, Sender<Done>),
    Panel(Value, Sender<Done>),
    Check(Value, Sender<Done>),
    MakeWay(Vec<Point>, Sender<u64>),
    /// Take the whole overlay off the screen, or put it back.
    Hide(bool, Sender<Done>),
}

#[derive(Clone)]
struct WinOverlay {
    tid: u32,
    queue: Arc<Mutex<VecDeque<Job>>>,
}

impl WinOverlay {
    fn push(&self, job: Job) -> Result<(), String> {
        lock(&self.queue).push_back(job);
        unsafe { PostThreadMessageW(self.tid, WM_COMMAND_QUEUE, WPARAM(0), LPARAM(0)) }.map_err(|e| format!("the overlay thread does not answer: {e}"))
    }

    fn ask<T>(&self, job: impl FnOnce(Sender<T>) -> Job) -> Result<T, String> {
        let (tx, rx) = channel();
        self.push(job(tx))?;
        rx.recv_timeout(Duration::from_secs(3)).map_err(|_| "the overlay did not answer within 3 s".into())
    }
}

impl Overlay for WinOverlay {
    fn status(&self, state: &str, text: &str, title: &str, labels: &Value) {
        let _ = self.push(Job::Do(Cmd::Status(state.into(), text.into(), title.into(), labels.clone())));
    }
    fn panel(&self, content: &Value) -> Result<(), String> {
        self.ask(|reply| Job::Panel(content.clone(), reply))?
    }
    fn make_way(&self, targets: &[Point]) -> u64 {
        self.ask(|reply| Job::MakeWay(targets.to_vec(), reply)).unwrap_or(0)
    }
    fn card(&self, card: &Value) -> Result<(), String> {
        self.ask(|reply| Job::Show(card.clone(), reply))?
    }
    fn check(&self, card: &Value) -> Result<(), String> {
        self.ask(|reply| Job::Check(card.clone(), reply))?
    }
    fn hide_card(&self, id: &str) {
        let _ = self.push(Job::Do(Cmd::HideCard(id.into())));
    }
    fn halo(&self, p: Option<Point>) {
        let _ = self.push(Job::Do(Cmd::Halo(p)));
    }
    fn target(&self, r: Option<Rect>) {
        let _ = self.push(Job::Do(Cmd::Target(r)));
    }
    fn annotate(&self, shape: &str, at: Point, text: &str, ttl_ms: u64) {
        let _ = self.push(Job::Do(Cmd::Annotate(shape.into(), at, text.into(), ttl_ms)));
    }
    fn hit(&self, p: Point) -> bool {
        lock(&HITS).iter().any(|r| r.contains(p))
    }
}

/// The overlay's windows (`Win::index`), written once when the UI thread starts.
static WINDOWS: [AtomicIsize; Win::COUNT] = [const { AtomicIsize::new(0) }; Win::COUNT];
/// The clickable windows on the screen now.
static HITS: Mutex<Vec<Rect>> = Mutex::new(Vec::new());
/// The windows that belong on the screen, also while they are hidden for a screen image.
static WANTED: [AtomicBool; Win::COUNT] = [const { AtomicBool::new(false) }; Win::COUNT];
static HIDDEN: AtomicBool = AtomicBool::new(false);
/// Set when Windows did not agree to leave the overlay out of screen images: it is then hidden while one is taken.
static CAPTURED: OnceLock<WinOverlay> = OnceLock::new();
/// A drawing that began and did not end: Windows can swallow a crash inside a window procedure and carry on.
static DRAWING: AtomicBool = AtomicBool::new(false);

thread_local! {
    static VIEW: RefCell<View> = RefCell::new(View::default());
}

/// The only way to what the overlay shows. Never call Windows inside `f`: most window and drawing calls send messages to
/// `wndproc` before they return, and it comes back here. (`View` holds no handles, so there is nothing to call with.)
fn view<R>(f: impl FnOnce(&mut View) -> R) -> Option<R> {
    VIEW.with(|v| v.try_borrow_mut().ok().map(|mut v| f(&mut v)))
}

fn hwnd(win: Win) -> HWND {
    HWND(WINDOWS[win.index()].load(Ordering::SeqCst) as _)
}

fn win_of(hwnd: HWND) -> Option<Win> {
    WINDOWS.iter().position(|w| w.load(Ordering::SeqCst) == hwnd.0 as isize).and_then(Win::at)
}

/// The agent's monitor (the primary one, as in the screen images), now.
fn screen() -> Screen {
    unsafe {
        let bounds = Rect { x: 0, y: 0, width: GetSystemMetrics(SM_CXSCREEN), height: GetSystemMetrics(SM_CYSCREEN) };
        let monitor = MonitorFromPoint(POINT::default(), MONITOR_DEFAULTTOPRIMARY);
        let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
        let work = if GetMonitorInfoW(monitor, &mut info).as_bool() { rect_of(info.rcWork) } else { bounds };
        let (mut dpi, mut same) = (96u32, 96u32);
        let _ = GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi, &mut same);
        Screen { bounds, work, scale: (dpi as f64 / 96.0).clamp(1.0, 5.0) }
    }
}

/// Shows a window without activating it; while the overlay is hidden only notes that it belongs on the screen.
fn reveal(w: Win) -> SET_WINDOW_POS_FLAGS {
    WANTED[w.index()].store(true, Ordering::SeqCst);
    if HIDDEN.load(Ordering::SeqCst) { SWP_NOACTIVATE } else { SWP_NOACTIVATE | SWP_SHOWWINDOW }
}

/// The first error of a transparent window; the other steps are carried out all the same.
fn carry_out(ops: &[Op]) -> Done {
    let mut done = Ok(());
    for op in ops {
        unsafe {
            match *op {
                Op::Place(w, r) => drop(SetWindowPos(hwnd(w), Some(HWND_TOPMOST), r.x, r.y, r.width, r.height, reveal(w))),
                Op::Layer(w) => done = done.and(layer(w)),
                Op::Hide(w) => {
                    WANTED[w.index()].store(false, Ordering::SeqCst);
                    let _ = ShowWindow(hwnd(w), SW_HIDE);
                }
                Op::Color(w, c) => {
                    SetWindowLongPtrW(hwnd(w), GWLP_USERDATA, c as isize + 1);
                    let _ = InvalidateRect(Some(hwnd(w)), None, true);
                }
                Op::Repaint(w) => drop(InvalidateRect(Some(hwnd(w)), None, true)),
                Op::Timer(w, ms) => drop(SetTimer(Some(hwnd(w)), 1, ms, None)),
                Op::StopTimer(w) => drop(KillTimer(Some(hwnd(w)), 1)),
            }
        }
    }
    done
}

/// Change what the overlay shows, then carry it out.
fn change<T>(f: impl FnOnce(&mut View) -> (Vec<Op>, T)) -> Result<T, String> {
    let ((ops, result), hits) = view(|v| (f(v), v.hits())).ok_or("the overlay is busy")?;
    *lock(&HITS) = hits;
    carry_out(&ops).map(|()| result)
}

fn apply(cmd: Cmd) -> Done {
    let screen = screen();
    change(|v| (v.apply(cmd, screen, now_ms()), ()))
}

/// For what nobody waits for: the user can still stop with the keyboard, so the task goes on, and PKM's log says it.
fn tell(done: Done) {
    static TOLD: AtomicU64 = AtomicU64::new(0);
    if let (Err(e), Some(shared)) = (done, SHARED.get()) {
        if TOLD.fetch_add(1, Ordering::SeqCst) < 3 {
            shared.emit(serde_json::json!({ "event": "warning", "warning": format!("the panel: {e}") }));
        }
    }
}

/// While this lives the overlay is off the screen, if Windows would put it into screen images.
struct Hidden;

impl Hidden {
    fn unless_excluded() -> Option<Hidden> {
        let overlay = CAPTURED.get()?;
        let _ = overlay.ask(|reply| Job::Hide(true, reply));
        // What was behind it has to be drawn first.
        unsafe {
            let _ = DwmFlush();
        }
        std::thread::sleep(Duration::from_millis(40));
        Some(Hidden)
    }
}

impl Drop for Hidden {
    fn drop(&mut self) {
        if let Some(overlay) = CAPTURED.get() {
            let _ = overlay.push(Job::Hide(false, channel().0));
        }
    }
}

fn hide(hidden: bool) -> Done {
    HIDDEN.store(hidden, Ordering::SeqCst);
    for w in (0..Win::COUNT).filter_map(Win::at).filter(|w| WANTED[w.index()].load(Ordering::SeqCst)) {
        unsafe {
            let _ = ShowWindow(hwnd(w), if hidden { SW_HIDE } else { SW_SHOWNOACTIVATE });
        }
    }
    Ok(())
}

/// A picture in memory that GDI can draw on: 32 bits a pixel, top-down.
struct Sheet {
    dc: HDC,
    bmp: HBITMAP,
    old: HGDIOBJ,
    bits: *mut u8,
    len: usize,
}

impl Sheet {
    fn new(width: i32, height: i32) -> Option<Sheet> {
        unsafe {
            let info = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32, biWidth: width, biHeight: -height,
                biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() }, ..Default::default() };
            let dc = CreateCompatibleDC(None);
            let mut bits = std::ptr::null_mut();
            let Ok(bmp) = CreateDIBSection(None, &info, DIB_RGB_COLORS, &mut bits, None, 0) else {
                let _ = DeleteDC(dc);
                return None;
            };
            let old = SelectObject(dc, bmp.into());
            let sheet = Sheet { dc, bmp, old, bits: bits as *mut u8, len: width as usize * height as usize * 4 };
            (!bits.is_null()).then_some(sheet)
        }
    }

    fn pixels(&mut self) -> &mut [u8] {
        // SAFETY: the bitmap is ours and `len` bytes long; GDI is done with it after the flush.
        unsafe {
            let _ = GdiFlush();
            std::slice::from_raw_parts_mut(self.bits, self.len)
        }
    }
}

impl Drop for Sheet {
    fn drop(&mut self) {
        unsafe {
            SelectObject(self.dc, self.old);
            let _ = DeleteObject(self.bmp.into());
            let _ = DeleteDC(self.dc);
        }
    }
}

/// GDI's letters: it finds Chinese, Japanese, Korean and symbols in other fonts by itself; emoji get theirs.
struct Letters {
    dc: HDC,
    fonts: HashMap<Font, Gdi>,
}

impl Letters {
    fn new() -> Letters {
        Letters { dc: unsafe { CreateCompatibleDC(None) }, fonts: HashMap::new() }
    }

    fn font(&mut self, f: Font) -> HGDIOBJ {
        self.fonts.entry(f).or_insert_with(|| Gdi(unsafe {
            CreateFontW(-f.px, 0, 0, 0, if f.bold { 700 } else { 400 }, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, ANTIALIASED_QUALITY,
                0, if f.emoji { w!("Segoe UI Emoji") } else { w!("Segoe UI") })
        }.into())).0
    }

    fn extent(&mut self, text: &[u16], font: Font) -> SIZE {
        let mut size = SIZE::default();
        let font = self.font(font);
        // An empty buffer has a dangling pointer, which GDI may read.
        if !text.is_empty() {
            unsafe {
                let old = SelectObject(self.dc, font);
                let _ = GetTextExtentPoint32W(self.dc, text, &mut size);
                SelectObject(self.dc, old);
            }
        }
        size
    }
}

impl Drop for Letters {
    fn drop(&mut self) {
        unsafe {
            let _ = DeleteDC(self.dc);
        }
    }
}

impl Type for Letters {
    fn width(&mut self, text: &str, font: Font) -> i32 {
        let text: Vec<u16> = text.encode_utf16().collect();
        self.extent(&text, font).cx
    }

    fn mask(&mut self, text: &str, font: Font, width: i32, height: i32) -> Option<Vec<u8>> {
        let text: Vec<u16> = text.encode_utf16().collect();
        let mut sheet = Sheet::new(width, height)?;
        let high = self.extent(&text, font).cy;
        if !text.is_empty() {
            let font = self.font(font);
            unsafe {
                let old = SelectObject(sheet.dc, font);
                SetBkMode(sheet.dc, TRANSPARENT);
                SetTextColor(sheet.dc, COLORREF(0x00FF_FFFF));
                let _ = TextOutW(sheet.dc, 0, (height - high) / 2, &text);
                SelectObject(sheet.dc, old);
            }
        }
        Some(sheet.pixels().chunks_exact(4).map(|p| p[0].max(p[1]).max(p[2])).collect())
    }
}

/// Draw a transparent window and put it on the screen, picture and place in one step.
fn layer(win: Win) -> Done {
    let Some((at, steps, scale)) = view(|v| v.ink(win)).flatten() else { return Ok(()) };
    let picture = compose(at.width, at.height, scale, &steps, &mut Letters::new())?;
    let mut sheet = Sheet::new(picture.width, picture.height).ok_or("Windows has no memory for its picture")?;
    sheet.pixels().copy_from_slice(&picture.px);
    let blend = BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, BlendFlags: 0, SourceConstantAlpha: 255, AlphaFormat: AC_SRC_ALPHA as u8 };
    unsafe {
        UpdateLayeredWindow(hwnd(win), None, Some(&POINT { x: at.x, y: at.y }), Some(&SIZE { cx: picture.width, cy: picture.height }), Some(sheet.dc),
            Some(&POINT::default()), COLORREF(0), Some(&blend), ULW_ALPHA).map_err(|e| format!("Windows did not draw it: {e}"))?;
        SetWindowPos(hwnd(win), Some(HWND_TOPMOST), 0, 0, 0, 0, reveal(win) | SWP_NOMOVE | SWP_NOSIZE).map_err(|e| format!("Windows did not show it: {e}"))
    }
}

fn show_panel(content: Value) -> Done {
    apply(Cmd::Panel(content))?;
    let there = HIDDEN.load(Ordering::SeqCst) || unsafe { IsWindowVisible(hwnd(Win::Panel)).as_bool() && IsWindowVisible(hwnd(Win::Bar)).as_bool() };
    if there { Ok(()) } else { Err("Windows did not show the panel".into()) }
}

/// Put the card on the screen, drawn, and say whether it is there.
fn show(card: Value) -> Result<(), String> {
    DRAWING.store(false, Ordering::SeqCst);
    tell(apply(Cmd::Card(card)));
    unsafe {
        let _ = UpdateWindow(hwnd(Win::Card));
        if DRAWING.load(Ordering::SeqCst) {
            return Err("drawing the card failed".into());
        }
        if !IsWindowVisible(hwnd(Win::Card)).as_bool() {
            return Err("Windows did not show the card on the screen".into());
        }
    }
    Ok(())
}

/// Draw the card into memory and look whether anything came out; nothing appears on the screen.
fn check(card: Value) -> Result<(), String> {
    unsafe {
        if (0..Win::COUNT).filter_map(Win::at).any(|w| !IsWindow(Some(hwnd(w))).as_bool()) {
            return Err("a window of the overlay is gone".into());
        }
        let mut probe = View::default();
        let ops = probe.apply(Cmd::Card(card), screen(), now_ms());
        let Some(&Op::Place(_, r)) = ops.first() else { return Err("the screen has no room for the card".into()) };
        let steps = probe.paint(Win::Card, r.width, r.height, now_ms());
        let screen = GetDC(None);
        let mem = CreateCompatibleDC(Some(screen));
        let bmp = CreateCompatibleBitmap(screen, r.width, r.height);
        let old = SelectObject(mem, bmp.into());
        draw(mem, &steps, crate::win::screen().scale);
        let pixels = bits(mem, bmp, r.width, r.height);
        SelectObject(mem, old);
        let _ = DeleteObject(bmp.into());
        let _ = DeleteDC(mem);
        ReleaseDC(None, screen);
        let pixels = pixels.ok_or("Windows could not draw the card")?;
        let drawn = pixels.chunks_exact(4).filter(|p| p[..3] != pixels[..3]).count();
        if drawn < 50 {
            return Err("Windows drew an empty card".into());
        }
    }
    // The panel says how to stop: a task without it must not begin.
    let mut letters = Letters::new();
    let font = Font { px: 19, bold: true, emoji: false };
    let width = letters.width("Esc", font);
    let drawn = letters.mask("Esc", font, width.max(1), 30).is_some_and(|m| m.iter().filter(|c| **c > 128).count() > 10);
    if drawn { Ok(()) } else { Err("Windows cannot draw the panel's text".into()) }
}

/// The bitmap's pixels, top-down BGRA.
unsafe fn bits(dc: HDC, bmp: HBITMAP, w: i32, h: i32) -> Option<Vec<u8>> {
    let mut info = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32, biWidth: w, biHeight: -h,
        biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() }, ..Default::default() };
    let mut data = vec![0u8; w.max(0) as usize * h.max(0) as usize * 4];
    let lines = unsafe { GetDIBits(dc, bmp, 0, h.max(0) as u32, Some(data.as_mut_ptr() as _), &mut info, DIB_RGB_COLORS) };
    (lines != 0 && !data.is_empty()).then_some(data)
}

fn to_rect(r: Rect) -> RECT {
    RECT { left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height }
}

/// A brush or font of ours, deleted when it goes out of use.
struct Gdi(HGDIOBJ);

impl Drop for Gdi {
    fn drop(&mut self) {
        unsafe {
            let _ = DeleteObject(self.0);
        }
    }
}

fn draw(hdc: HDC, steps: &[Draw], scale: f64) {
    unsafe {
        let font = |size: f64, weight| Gdi(CreateFontW(-(size * scale).round() as i32, 0, 0, 0, weight, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS,
            CLEARTYPE_QUALITY, 0, w!("Segoe UI")).into());
        let (plain, bold) = (font(15.0, 400), font(16.0, 700));
        SetBkMode(hdc, TRANSPARENT);
        for step in steps {
            match step {
                Draw::Fill(r, c) => {
                    let brush = CreateSolidBrush(COLORREF(*c));
                    FillRect(hdc, &to_rect(*r), brush);
                    drop(Gdi(brush.into()));
                }
                Draw::Ellipse(r, c) => {
                    let brush = Gdi(CreateSolidBrush(COLORREF(*c)).into());
                    let old = SelectObject(hdc, brush.0);
                    let _ = Ellipse(hdc, r.x, r.y, r.x + r.width, r.y + r.height);
                    SelectObject(hdc, old);
                }
                Draw::Text { text, rect, color, bold: strong, style } => {
                    let mut buf: Vec<u16> = text.encode_utf16().collect();
                    // An empty buffer has a dangling pointer, which DrawTextW may read.
                    if buf.is_empty() {
                        continue;
                    }
                    let old = SelectObject(hdc, if *strong { bold.0 } else { plain.0 });
                    SetTextColor(hdc, COLORREF(*color));
                    let how = match style {
                        Style::Center => DT_CENTER | DT_VCENTER | DT_SINGLELINE,
                        Style::Line => DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS,
                        Style::Wrap => DT_WORDBREAK,
                    };
                    DrawTextW(hdc, &mut buf, &mut to_rect(*rect), how | DT_NOPREFIX);
                    SelectObject(hdc, old);
                }
            }
        }
    }
}

fn client(hwnd: HWND) -> (i32, i32) {
    let mut r = RECT::default();
    unsafe {
        let _ = GetClientRect(hwnd, &mut r);
    }
    (r.right, r.bottom)
}

/// A paint that always ends: BeginPaint alone validates the window (without it Windows sends WM_PAINT for ever).
struct Paint(HWND, PAINTSTRUCT, HDC);

impl Paint {
    fn begin(hwnd: HWND) -> Paint {
        let mut ps = PAINTSTRUCT::default();
        let hdc = unsafe { BeginPaint(hwnd, &mut ps) };
        Paint(hwnd, ps, hdc)
    }
}

impl Drop for Paint {
    fn drop(&mut self) {
        unsafe {
            let _ = EndPaint(self.0, &self.1);
        }
    }
}

fn paint(hwnd: HWND) {
    let on = Paint::begin(hwnd);
    let (width, height) = client(hwnd);
    if let Some(win) = win_of(hwnd) {
        DRAWING.store(true, Ordering::SeqCst);
        draw(on.2, &view(|v| v.paint(win, width, height, now_ms())).unwrap_or_default(), screen().scale);
        DRAWING.store(false, Ordering::SeqCst);
    }
}

/// Where Windows says the message being handled comes from; unknown for posted and sent ones.
fn source() -> Source {
    let mut s = INPUT_MESSAGE_SOURCE::default();
    match unsafe { GetCurrentInputMessageSource(&mut s) } {
        Ok(()) => Source { device: s.deviceType.0, origin: s.originId.0 },
        Err(_) => Source::default(),
    }
}

fn click(hwnd: HWND, at: Point) -> Option<(String, String)> {
    let tagged = unsafe { GetMessageExtraInfo() }.0 as usize == TAG;
    let source = source();
    let since_button = now_ms().saturating_sub(LAST_PHYSICAL_BUTTON.load(Ordering::SeqCst));
    if source != Source::default() {
        // That button event was this click's: it does not vouch for a message posted after it.
        LAST_PHYSICAL_BUTTON.store(0, Ordering::SeqCst);
    }
    if !physical_click(tagged, source, since_button) {
        return None;
    }
    let (_, height) = client(hwnd);
    let win = win_of(hwnd)?;
    view(|v| v.click(win, height, at)).flatten()
}

fn raw_input(lparam: LPARAM) {
    let Some(shared) = SHARED.get() else { return };
    unsafe {
        let mut size = 0u32;
        let header = std::mem::size_of::<RAWINPUTHEADER>() as u32;
        GetRawInputData(HRAWINPUT(lparam.0 as _), RID_INPUT, None, &mut size, header);
        if size == 0 || size as usize > 1024 {
            return;
        }
        let mut buf = vec![0u8; size as usize];
        if GetRawInputData(HRAWINPUT(lparam.0 as _), RID_INPUT, Some(buf.as_mut_ptr() as _), &mut size, header) != size {
            return;
        }
        let raw = &*(buf.as_ptr() as *const RAWINPUT);
        // Without a device: SendInput (ours has the tag), and also precision touchpads.
        let named = !raw.header.hDevice.0.is_null();
        if raw.header.dwType == RIM_TYPEMOUSE.0 {
            let m = raw.data.mouse;
            let from = InputFrom::raw(named, m.ulExtraInformation as usize == TAG, source());
            if from == InputFrom::Ours {
                return;
            }
            let flags = m.Anonymous.Anonymous.usButtonFlags as u32;
            let button = flags & 0x0155 != 0 || flags & (RI_MOUSE_WHEEL as u32 | RI_MOUSE_HWHEEL as u32) != 0;
            let mut p = POINT::default();
            let _ = GetCursorPos(&mut p);
            let over = shared.overlay.hit(Point { x: p.x, y: p.y });
            tell(change(|v| (v.pointed(Point { x: p.x, y: p.y }), ())));
            if from == InputFrom::Device && over && flags & 0x03FF != 0 {
                LAST_PHYSICAL_BUTTON.store(now_ms(), Ordering::SeqCst);
            }
            shared.physical_mouse(m.lLastX, m.lLastY, button, over, from);
        } else if raw.header.dwType == RIM_TYPEKEYBOARD.0 {
            let k = raw.data.keyboard;
            let from = InputFrom::raw(named, k.ExtraInformation as usize == TAG, source());
            if from == InputFrom::Ours || k.Flags as u32 & RI_KEY_BREAK as u32 != 0 {
                return;
            }
            let down = |vk: u16| GetAsyncKeyState(vk as i32) as u16 & 0x8000 != 0;
            shared.physical_key(k.VKey, down(keys::VK_CONTROL), down(keys::VK_MENU), from);
        }
    }
}

unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    // A panic may not leave this function: it would end the process.
    report::guard(|| message(hwnd, msg, wparam, lparam)).unwrap_or_else(|e| {
        overlay_failed(&e);
        LRESULT(0)
    })
}

/// The overlay hit an internal error: the user may not see what happens, so PKM ends the task.
fn overlay_failed(error: &str) {
    static TOLD: AtomicU64 = AtomicU64::new(0);
    if TOLD.fetch_add(1, Ordering::SeqCst) < 3 {
        if let Some(shared) = SHARED.get() {
            shared.failed("overlay", error);
        }
    }
}

fn message(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match msg {
        WM_INPUT => {
            raw_input(lparam);
            unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
        }
        WM_SESSION_CHANGE => {
            if let Some(shared) = SHARED.get() {
                match wparam.0 {
                    7 => shared.session_event("lock"),
                    8 => shared.session_event("unlock"),
                    _ => {}
                }
            }
            LRESULT(0)
        }
        WM_PAINT => {
            paint(hwnd);
            LRESULT(0)
        }
        WM_MOUSEACTIVATE => LRESULT(MA_NOACTIVATE as isize),
        WM_ERASEBKGND => {
            // The frames have no content, only their own colour.
            let color = unsafe { GetWindowLongPtrW(hwnd, GWLP_USERDATA) };
            if color != 0 {
                let (width, height) = client(hwnd);
                draw(HDC(wparam.0 as _), &[Draw::Fill(Rect { x: 0, y: 0, width, height }, (color - 1) as Color)], 1.0);
            }
            LRESULT(1)
        }
        WM_LBUTTONUP => {
            let at = Point { x: (lparam.0 & 0xFFFF) as i16 as i32, y: ((lparam.0 >> 16) & 0xFFFF) as i16 as i32 };
            match (click(hwnd, at), SHARED.get()) {
                (Some((card, button)), _) if card == "status" && button == "fold" => tell(apply(Cmd::Fold)),
                (Some((_, button)), _) if button == "move" => tell(apply(Cmd::MoveCard)),
                (Some((card, button)), Some(shared)) => shared.overlay_click(&card, &button),
                _ => {}
            }
            LRESULT(0)
        }
        // Resolution, scale or taskbar changed. Every window hears it; once is enough.
        WM_DISPLAYCHANGE | WM_DPICHANGED | WM_SETTINGCHANGE => {
            if win_of(hwnd) == Some(Win::Panel) {
                tell(apply(Cmd::Screen));
            }
            LRESULT(0)
        }
        WM_TIMER => {
            if let Some(win) = win_of(hwnd) {
                tell(change(|v| (v.timer(win, now_ms()), ())));
            }
            LRESULT(0)
        }
        _ => unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) },
    }
}

/// What the UI thread tells when its windows exist.
struct Started {
    tid: u32,
    /// Why physical input cannot be watched.
    unwatched: Option<String>,
    warnings: Vec<String>,
}

fn create(win: Win, instance: HINSTANCE, warnings: &mut Vec<String>) -> Result<(), String> {
    let (through, color, alpha) = match win {
        Win::Edge(_) | Win::Target(_) => (true, Some(PURPLE), 190),
        Win::Note(_) => (true, Some(PINK), 190),
        Win::Halo => (true, Some(PURPLE), 110),
        // These two bring their own transparency with every picture (`layer`).
        Win::Panel => (true, None, 0),
        Win::Bar => (false, None, 0),
        Win::Card => (false, None, 245),
        Win::Label => (true, None, 235),
    };
    let ex = WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED | if through { WS_EX_TRANSPARENT } else { WINDOW_EX_STYLE(0) };
    unsafe {
        let hwnd = CreateWindowExW(ex, CLASS, w!(""), WS_POPUP, 0, 0, 1, 1, None, None, Some(instance), None)
            .map_err(|e| format!("Windows did not create the overlay window {win:?}: {e}"))?;
        // A layered window without attributes stays invisible.
        if alpha > 0 {
            SetLayeredWindowAttributes(hwnd, COLORREF(0), alpha, LWA_ALPHA).map_err(|e| format!("Windows cannot show the overlay window {win:?}: {e}"))?;
        }
        if let Err(e) = SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE) {
            if warnings.is_empty() {
                warnings.push(format!("{IN_IMAGES} (Windows 10 before version 2004?): {e}"));
            }
        }
        if let Some(c) = color {
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, c as isize + 1);
        }
        WINDOWS[win.index()].store(hwnd.0 as isize, Ordering::SeqCst);
    }
    Ok(())
}

const IN_IMAGES: &str = "Windows does not keep the overlay out of screen images, so it is hidden for a moment while one is taken";
const CLASS: PCWSTR = w!("PKMDesktopOverlay");

fn set_up() -> Result<Started, String> {
    let mut warnings = Vec::new();
    unsafe {
        let instance: HINSTANCE = GetModuleHandleW(None).map_err(|e| format!("GetModuleHandle: {e}"))?.into();
        let wc = WNDCLASSW { lpfnWndProc: Some(wndproc), hInstance: instance, lpszClassName: CLASS, hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(),
            ..Default::default() };
        if RegisterClassW(&wc) == 0 {
            return Err(format!("Windows did not register the overlay's window class: {}", windows::core::Error::from_thread()));
        }
        for win in (0..Win::COUNT).filter_map(Win::at) {
            create(win, instance, &mut warnings)?;
        }
        let _ = SetWindowRgn(hwnd(Win::Halo), Some(CreateEllipticRgn(0, 0, 32, 32)), false);
        // Raw Input and session changes go to a hidden window of this thread.
        let sink = CreateWindowExW(WS_EX_TOOLWINDOW, CLASS, w!("PKM Desktop Control"), WS_POPUP, 0, 0, 0, 0, None, None, Some(instance), None)
            .map_err(|e| format!("Windows did not create the input window: {e}"))?;
        let devices = [
            RAWINPUTDEVICE { usUsagePage: 1, usUsage: 2, dwFlags: RIDEV_INPUTSINK, hwndTarget: sink },
            RAWINPUTDEVICE { usUsagePage: 1, usUsage: 6, dwFlags: RIDEV_INPUTSINK, hwndTarget: sink },
        ];
        let unwatched = RegisterRawInputDevices(&devices, std::mem::size_of::<RAWINPUTDEVICE>() as u32).err().map(|e| e.to_string());
        if let Err(e) = WTSRegisterSessionNotification(sink, NOTIFY_FOR_THIS_SESSION) {
            warnings.push(format!("locking the PC will not pause a task: {e}"));
        }
        Ok(Started { tid: GetCurrentThreadId(), unwatched, warnings })
    }
}

/// The UI thread: overlay windows, Raw Input, session notifications, and the queue of overlay jobs.
fn ui_thread(queue: &Mutex<VecDeque<Job>>, ready: Sender<Result<Started, String>>) {
    let started = set_up();
    let failed = started.is_err();
    let _ = ready.send(started);
    if failed {
        return;
    }
    let mut msg = MSG::default();
    // 0: quit, -1: an error.
    while unsafe { GetMessageW(&mut msg, None, 0, 0) }.0 > 0 {
        if msg.message != WM_COMMAND_QUEUE {
            unsafe {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            continue;
        }
        loop {
            let job = lock(queue).pop_front();
            let Some(job) = job else { break };
            let (reply, done) = match job {
                Job::Do(cmd) => (None, report::guard(|| tell(apply(cmd))).map(Ok)),
                Job::MakeWay(targets, reply) => (None, report::guard(|| {
                    let screen = screen();
                    let _ = reply.send(change(|v| v.make_way(&targets, screen, now_ms())).unwrap_or(0));
                }).map(Ok)),
                Job::Show(card, reply) => (Some(reply), report::guard(|| show(card))),
                Job::Panel(content, reply) => (Some(reply), report::guard(|| show_panel(content))),
                Job::Check(card, reply) => (Some(reply), report::guard(|| check(card))),
                Job::Hide(hidden, reply) => (Some(reply), report::guard(|| hide(hidden))),
            };
            if let Err(e) = &done {
                overlay_failed(e);
            }
            if let Some(reply) = reply {
                let _ = reply.send(done.unwrap_or_else(|e| Err(format!("internal error in the desktop helper: {e}"))));
            }
        }
    }
}

pub fn build(common: impl FnOnce(Box<dyn Desktop>, Box<dyn Overlay>) -> Shared) -> Result<Shared, String> {
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
    let queue = Arc::new(Mutex::new(VecDeque::new()));
    let (tx, rx) = channel();
    let jobs = queue.clone();
    std::thread::spawn(move || {
        let ended = report::guard(|| ui_thread(&jobs, tx));
        // Without this thread nobody sees the overlay or notices the user taking over: never go on without it.
        if let Some(shared) = SHARED.get() {
            release(&held::take());
            shared.failed("overlay", &format!("the overlay ended{}", ended.err().map(|e| format!(": {e}")).unwrap_or_default()));
            report::stderr("the overlay ended");
            std::process::exit(crate::EXIT_BROKEN);
        }
    });
    let started = rx.recv().map_err(|_| "the overlay thread ended while it started".to_string())??;
    let overlay = WinOverlay { tid: started.tid, queue };
    if started.warnings.iter().any(|w| w.starts_with(IN_IMAGES)) {
        let _ = CAPTURED.set(overlay.clone());
    }
    let mut shared = common(Box::new(WinDesktop::new()), Box::new(overlay));
    shared.unwatched = started.unwatched;
    for warning in started.warnings {
        shared.emit(serde_json::json!({ "event": "warning", "warning": warning }));
    }
    Ok(shared)
}

/// After `build`: let the UI thread report physical input and session changes.
pub fn start(shared: Arc<Shared>) {
    let _ = SHARED.set(shared);
}
