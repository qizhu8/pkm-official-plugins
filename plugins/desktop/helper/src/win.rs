//! The Windows desktop: GDI capture of the primary monitor, UI Automation, SendInput (tagged), Raw Input to tell the
//! user's physical mouse and keyboard from ours, session lock notifications, and the overlay (edge frame, status bar,
//! cards, cursor halo, target highlight) — every overlay window excluded from screen capture, so the model never sees
//! it, and its buttons act only on physical clicks.
//!
//! No `uiAccess`, never elevated: Windows itself keeps our input out of admin windows, UAC and the secure desktop.

use crate::core::frame::Bgra;
use crate::core::keys::{self, Key};
use crate::core::{now_ms, Button, Desktop, Element, Node, Owner, Point, Rect, WindowInfo};
use crate::{Overlay, Shared};
use serde_json::Value;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use windows::core::{w, BOOL, PCWSTR, PWSTR};
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
use windows::Win32::System::Com::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::RemoteDesktop::{ProcessIdToSessionId, WTSRegisterSessionNotification, NOTIFY_FOR_THIS_SESSION};
use windows::Win32::System::StationsAndDesktops::*;
use windows::Win32::System::Threading::*;
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::UI::Accessibility::*;
use windows::Win32::UI::HiDpi::{SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::Input::*;
use windows::Win32::UI::WindowsAndMessaging::*;

/// `dwExtraInfo` of every input event we send: tells ours from anyone else's.
const TAG: usize = 0x504B_4D44; // "PKMD"
const WM_COMMAND_QUEUE: u32 = WM_APP + 1;
const WM_SESSION_CHANGE: u32 = 0x02B1;

static SHARED: OnceLock<Arc<Shared>> = OnceLock::new();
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
        unsafe {
            let screen = GetDC(None);
            let mem = CreateCompatibleDC(Some(screen));
            let bmp = CreateCompatibleBitmap(screen, w, h);
            let old = SelectObject(mem, bmp.into());
            let blit = BitBlt(mem, 0, 0, w, h, Some(screen), self.screen.x, self.screen.y, SRCCOPY | CAPTUREBLT);
            let mut info = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32, biWidth: w, biHeight: -h,
                biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() }, ..Default::default() };
            let mut data = vec![0u8; (w * h * 4) as usize];
            let lines = GetDIBits(mem, bmp, 0, h as u32, Some(data.as_mut_ptr() as _), &mut info, DIB_RGB_COLORS);
            SelectObject(mem, old);
            let _ = DeleteObject(bmp.into());
            let _ = DeleteDC(mem);
            ReleaseDC(None, screen);
            blit.map_err(|e| format!("screen capture failed: {e}"))?;
            if lines == 0 {
                return Err("screen capture failed (GetDIBits)".into());
            }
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
        UIA.with(|uia| unsafe { uia.as_ref()?.ElementFromPoint(POINT { x: p.x, y: p.y }).ok().map(|e| current_element(&e)) })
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
        let flags = match (b, down) {
            (Button::Left, true) => MOUSEEVENTF_LEFTDOWN,
            (Button::Left, false) => MOUSEEVENTF_LEFTUP,
            (Button::Right, true) => MOUSEEVENTF_RIGHTDOWN,
            (Button::Right, false) => MOUSEEVENTF_RIGHTUP,
            (Button::Middle, true) => MOUSEEVENTF_MIDDLEDOWN,
            (Button::Middle, false) => MOUSEEVENTF_MIDDLEUP,
        };
        send(&[mouse(flags, 0, 0, 0)]);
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
            unsafe {
                let search = &mut *(lparam.0 as *mut Search);
                if IsWindowVisible(hwnd).as_bool() && GetWindowTextLengthW(hwnd) > 0 && GetAncestor(hwnd, GA_ROOTOWNER) == hwnd {
                    let w = window_info(hwnd);
                    let app = w.app.to_lowercase();
                    if app.trim_end_matches(".exe") == search.needle.trim_end_matches(".exe") || w.title.to_lowercase().contains(&search.needle) {
                        search.found.push((hwnd.0 as isize, w));
                    }
                }
                BOOL(1)
            }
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
            // Windows lets the process that sent the last input bring a window to the front: send a harmless ALT tap.
            send(&[keyboard(keys::VK_MENU, 0, KEYBD_EVENT_FLAGS(0)), keyboard(keys::VK_MENU, 0, KEYEVENTF_KEYUP)]);
            if !SetForegroundWindow(hwnd).as_bool() {
                return Err(format!("Windows did not let PKM bring {} to the front", window_info(hwnd).title));
            }
        }
        Ok(())
    }
}

// ---- overlay ---------------------------------------------------------------------------------------------------------

enum Cmd {
    Status(String, String, Value),
    Card(Value),
    HideCard(String),
    Halo(Option<Point>),
    Target(Option<Rect>),
    Annotate(String, Point, String, u64),
}

struct WinOverlay {
    tid: u32,
    queue: Arc<Mutex<VecDeque<Cmd>>>,
    hits: Arc<Mutex<Vec<Rect>>>,
}

impl WinOverlay {
    fn push(&self, cmd: Cmd) {
        self.queue.lock().unwrap().push_back(cmd);
        unsafe {
            let _ = PostThreadMessageW(self.tid, WM_COMMAND_QUEUE, WPARAM(0), LPARAM(0));
        }
    }
}

impl Overlay for WinOverlay {
    fn status(&self, state: &str, text: &str, labels: &Value) {
        self.push(Cmd::Status(state.into(), text.into(), labels.clone()));
    }
    fn card(&self, card: &Value) {
        self.push(Cmd::Card(card.clone()));
    }
    fn hide_card(&self, id: &str) {
        self.push(Cmd::HideCard(id.into()));
    }
    fn halo(&self, p: Option<Point>) {
        self.push(Cmd::Halo(p));
    }
    fn target(&self, r: Option<Rect>) {
        self.push(Cmd::Target(r));
    }
    fn annotate(&self, shape: &str, at: Point, text: &str, ttl_ms: u64) {
        self.push(Cmd::Annotate(shape.into(), at, text.into(), ttl_ms));
    }
    fn hit(&self, p: Point) -> bool {
        self.hits.lock().unwrap().iter().any(|r| r.contains(p))
    }
}

/// UI-thread state: the overlay windows and what they show.
struct Ui {
    edges: [HWND; 4],
    boxes: [HWND; 4],
    notes: [HWND; 4],
    halo: HWND,
    bar: HWND,
    card: HWND,
    label: HWND,
    state: String,
    text: String,
    labels: Value,
    card_spec: Value,
    card_buttons: Vec<(String, RECT)>,
    bar_buttons: Vec<(String, RECT)>,
    label_text: String,
    note_until: u64,
    hits: Arc<Mutex<Vec<Rect>>>,
}

thread_local! {
    static UI: std::cell::RefCell<Option<Ui>> = const { std::cell::RefCell::new(None) };
}

const PURPLE: COLORREF = COLORREF(0x00FF8CB4); // BGR of #b48cff
const AMBER: COLORREF = COLORREF(0x0041B3E0); // #e0b341
const PINK: COLORREF = COLORREF(0x00B67AFF); // #ff7ab6
const DARK: COLORREF = COLORREF(0x00261A1D); // #1d1a26
const LIGHT: COLORREF = COLORREF(0x00EEEEEE);
const MUTED: COLORREF = COLORREF(0x00939D8B);

fn label(labels: &Value, key: &str, fallback: &str) -> String {
    labels[key].as_str().unwrap_or(fallback).to_string()
}

unsafe fn make(class: PCWSTR, ex: WINDOW_EX_STYLE, color: Option<COLORREF>, alpha: u8) -> HWND {
    unsafe {
        let hwnd = CreateWindowExW(ex | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED, class, w!(""), WS_POPUP, 0, 0, 1, 1,
            None, None, None, None).unwrap_or_default();
        let _ = SetLayeredWindowAttributes(hwnd, COLORREF(0), alpha, LWA_ALPHA);
        let _ = SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE);
        if let Some(c) = color {
            // The window's own colour (WM_ERASEBKGND); all overlay windows share one class.
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, c.0 as isize + 1);
        }
        hwnd
    }
}

fn place(hwnd: HWND, r: Option<Rect>) {
    unsafe {
        match r {
            Some(r) if r.width > 0 && r.height > 0 => {
                let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), r.x, r.y, r.width, r.height, SWP_NOACTIVATE | SWP_SHOWWINDOW);
            }
            _ => {
                let _ = ShowWindow(hwnd, SW_HIDE);
            }
        }
    }
}

/// Four thin windows around a rectangle (the screen edge, a target, an annotation).
fn frame(windows: &[HWND; 4], r: Option<Rect>, thick: i32) {
    let parts = r.map(|r| [
        Rect { x: r.x, y: r.y, width: r.width, height: thick },
        Rect { x: r.x, y: r.y + r.height - thick, width: r.width, height: thick },
        Rect { x: r.x, y: r.y, width: thick, height: r.height },
        Rect { x: r.x + r.width - thick, y: r.y, width: thick, height: r.height },
    ]);
    for (i, hwnd) in windows.iter().enumerate() {
        place(*hwnd, parts.map(|p| p[i]));
    }
}

fn recolor(windows: &[HWND], c: COLORREF) {
    unsafe {
        for hwnd in windows {
            SetWindowLongPtrW(*hwnd, GWLP_USERDATA, c.0 as isize + 1);
            let _ = InvalidateRect(Some(*hwnd), None, true);
        }
    }
}

fn screen_rect() -> Rect {
    unsafe { Rect { x: 0, y: 0, width: GetSystemMetrics(SM_CXSCREEN), height: GetSystemMetrics(SM_CYSCREEN) } }
}

fn apply(ui: &mut Ui, cmd: Cmd) {
    let screen = screen_rect();
    match cmd {
        Cmd::Status(state, text, labels) => {
            ui.state = state.clone();
            ui.text = text;
            if !labels.is_null() {
                ui.labels = labels;
            }
            if state == "off" {
                frame(&ui.edges, None, 4);
                place(ui.bar, None);
                place(ui.halo, None);
            } else {
                recolor(&ui.edges, if matches!(state.as_str(), "paused" | "confirm" | "handoff" | "grant") { AMBER } else { PURPLE });
                frame(&ui.edges, Some(screen), 4);
                let width = 720.min(screen.width - 40);
                place(ui.bar, Some(Rect { x: screen.x + (screen.width - width) / 2, y: screen.y + 8, width, height: 36 }));
                unsafe {
                    let _ = InvalidateRect(Some(ui.bar), None, true);
                }
            }
        }
        Cmd::Card(spec) => {
            ui.card_spec = spec;
            let lines = ui.card_spec["lines"].as_array().map_or(0, |l| l.len()) as i32;
            let (width, height) = (480.min(screen.width - 40), 92 + lines * 22 + 44);
            place(ui.card, Some(Rect { x: screen.x + (screen.width - width) / 2, y: screen.y + 56, width, height }));
            unsafe {
                let _ = InvalidateRect(Some(ui.card), None, true);
                if ui.card_spec["deadline"].is_u64() {
                    SetTimer(Some(ui.card), 1, 100, None);
                }
            }
        }
        Cmd::HideCard(id) => {
            if id == "*" || ui.card_spec["card"].as_str() == Some(id.as_str()) {
                ui.card_spec = Value::Null;
                place(ui.card, None);
                unsafe {
                    let _ = KillTimer(Some(ui.card), 1);
                }
            }
        }
        Cmd::Halo(p) => place(ui.halo, p.map(|p| Rect { x: p.x - 16, y: p.y - 16, width: 32, height: 32 })),
        Cmd::Target(r) => frame(&ui.boxes, r.map(|r| Rect { x: r.x - 3, y: r.y - 3, width: r.width + 6, height: r.height + 6 }), 3),
        Cmd::Annotate(shape, at, text, ttl) => {
            let r = if shape == "text" { None } else { Some(Rect { x: at.x - 28, y: at.y - 20, width: 56, height: 40 }) };
            frame(&ui.notes, r, 3);
            ui.label_text = text;
            if !ui.label_text.is_empty() {
                place(ui.label, Some(Rect { x: at.x + 34, y: at.y - 16, width: 12 + 8 * ui.label_text.chars().count().min(60) as i32, height: 26 }));
                unsafe {
                    let _ = InvalidateRect(Some(ui.label), None, true);
                }
            }
            ui.note_until = now_ms() + ttl.clamp(500, 15_000);
            unsafe {
                SetTimer(Some(ui.label), 2, 250, None);
            }
        }
    }
    // Clickable areas (moving the mouse there is not a takeover; the engine never clicks there).
    let mut hits = Vec::new();
    for hwnd in [ui.bar, ui.card] {
        unsafe {
            if IsWindowVisible(hwnd).as_bool() {
                let mut r = RECT::default();
                let _ = GetWindowRect(hwnd, &mut r);
                hits.push(rect_of(r));
            }
        }
    }
    *ui.hits.lock().unwrap() = hits;
}

unsafe fn text_at(hdc: HDC, text: &str, r: RECT, color: COLORREF, flags: DRAW_TEXT_FORMAT) {
    unsafe {
        SetTextColor(hdc, color);
        let mut buf: Vec<u16> = text.encode_utf16().collect();
        let mut r = r;
        DrawTextW(hdc, &mut buf, &mut r, flags | DT_NOPREFIX);
    }
}

unsafe fn button(hdc: HDC, r: RECT, text: &str, primary: bool) {
    unsafe {
        let brush = CreateSolidBrush(if primary { COLORREF(0x00FFA14E) } else { COLORREF(0x00403A44) });
        FillRect(hdc, &r, brush);
        let _ = DeleteObject(brush.into());
        text_at(hdc, text, r, if primary { COLORREF(0x001F1306) } else { LIGHT }, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
    }
}

fn paint(ui: &mut Ui, hwnd: HWND) {
    unsafe {
        let mut ps = PAINTSTRUCT::default();
        let hdc = BeginPaint(hwnd, &mut ps);
        let mut rc = RECT::default();
        let _ = GetClientRect(hwnd, &mut rc);
        let bg = CreateSolidBrush(if hwnd == ui.label { PINK } else { DARK });
        FillRect(hdc, &rc, bg);
        let _ = DeleteObject(bg.into());
        SetBkMode(hdc, TRANSPARENT);
        let font = CreateFontW(-15, 0, 0, 0, 400, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, 0, w!("Segoe UI"));
        let bold = CreateFontW(-16, 0, 0, 0, 700, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, 0, w!("Segoe UI"));
        let old = SelectObject(hdc, font.into());
        if hwnd == ui.bar {
            let paused = ui.state == "paused";
            let accent = CreateSolidBrush(if paused { AMBER } else { PURPLE });
            FillRect(hdc, &RECT { left: 10, top: 10, right: 26, bottom: 26 }, accent);
            let _ = DeleteObject(accent.into());
            let stop = RECT { left: rc.right - 84, top: 5, right: rc.right - 8, bottom: rc.bottom - 5 };
            let toggle = RECT { left: rc.right - 170, top: 5, right: rc.right - 92, bottom: rc.bottom - 5 };
            ui.bar_buttons = vec![("stop".into(), stop), (if paused { "resume" } else { "pause" }.into(), toggle)];
            button(hdc, toggle, &if paused { label(&ui.labels, "resume", "Resume") } else { label(&ui.labels, "pause", "Pause") }, paused);
            button(hdc, stop, &label(&ui.labels, "stop", "Stop"), false);
            text_at(hdc, &format!("{}   ({})", ui.text, label(&ui.labels, "hint", "Esc Esc to stop")),
                RECT { left: 36, top: 0, right: toggle.left - 8, bottom: rc.bottom }, LIGHT, DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS);
        } else if hwnd == ui.card {
            let spec = ui.card_spec.clone();
            SelectObject(hdc, bold.into());
            let mut y = 14;
            let mut title_rect = RECT { left: 16, top: y, right: rc.right - 64, bottom: y + 44 };
            if let Some(deadline) = spec["deadline"].as_u64() {
                let left = deadline.saturating_sub(now_ms()).div_ceil(1000);
                let ring = CreateSolidBrush(AMBER);
                let old_brush = SelectObject(hdc, ring.into());
                let _ = Ellipse(hdc, rc.right - 54, 12, rc.right - 14, 52);
                SelectObject(hdc, old_brush);
                let _ = DeleteObject(ring.into());
                text_at(hdc, &left.to_string(), RECT { left: rc.right - 54, top: 12, right: rc.right - 14, bottom: 52 }, COLORREF(0x001F1306),
                    DT_CENTER | DT_VCENTER | DT_SINGLELINE);
            } else {
                title_rect.right = rc.right - 16;
            }
            text_at(hdc, spec["title"].as_str().unwrap_or(""), title_rect, LIGHT, DT_WORDBREAK);
            y += 48;
            SelectObject(hdc, font.into());
            for line in spec["lines"].as_array().into_iter().flatten() {
                text_at(hdc, &format!("• {}", line.as_str().unwrap_or("")), RECT { left: 16, top: y, right: rc.right - 16, bottom: y + 22 }, MUTED,
                    DT_SINGLELINE | DT_END_ELLIPSIS);
                y += 22;
            }
            let mut x = 16;
            ui.card_buttons.clear();
            for b in spec["buttons"].as_array().into_iter().flatten() {
                let text = b["label"].as_str().unwrap_or("OK");
                let width = 24 + 8 * text.chars().count() as i32;
                let r = RECT { left: x, top: rc.bottom - 40, right: x + width, bottom: rc.bottom - 12 };
                button(hdc, r, text, b["primary"].as_bool() == Some(true));
                ui.card_buttons.push((b["id"].as_str().unwrap_or("").to_string(), r));
                x += width + 8;
            }
        } else if hwnd == ui.label {
            SelectObject(hdc, bold.into());
            text_at(hdc, &ui.label_text, rc, COLORREF(0x00140B1A), DT_CENTER | DT_VCENTER | DT_SINGLELINE);
        }
        SelectObject(hdc, old);
        let _ = DeleteObject(font.into());
        let _ = DeleteObject(bold.into());
        let _ = EndPaint(hwnd, &ps);
    }
}

fn click(ui: &Ui, hwnd: HWND, x: i32, y: i32) -> Option<(String, String)> {
    // Only physical clicks: not ours (the tag), and a physical button event just happened.
    let extra = unsafe { GetMessageExtraInfo() }.0 as usize;
    if extra == TAG || now_ms().saturating_sub(LAST_PHYSICAL_BUTTON.load(Ordering::SeqCst)) > 1500 {
        return None;
    }
    let inside = |r: &RECT| x >= r.left && x < r.right && y >= r.top && y < r.bottom;
    if hwnd == ui.bar {
        return ui.bar_buttons.iter().find(|(_, r)| inside(r)).map(|(id, _)| ("status".into(), id.clone()));
    }
    if hwnd == ui.card {
        let card = ui.card_spec["card"].as_str().unwrap_or("").to_string();
        return ui.card_buttons.iter().find(|(_, r)| inside(r)).map(|(id, _)| (card, id.clone()));
    }
    None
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
        // SendInput events (ours, or other software's) have no device.
        if raw.header.hDevice.0.is_null() {
            return;
        }
        if raw.header.dwType == RIM_TYPEMOUSE.0 {
            let m = raw.data.mouse;
            if m.ulExtraInformation as usize == TAG {
                return;
            }
            let flags = m.Anonymous.Anonymous.usButtonFlags as u32;
            let button = flags & 0x0155 != 0 || flags & (RI_MOUSE_WHEEL as u32 | RI_MOUSE_HWHEEL as u32) != 0;
            if flags & 0x0155 != 0 {
                LAST_PHYSICAL_BUTTON.store(now_ms(), Ordering::SeqCst);
            }
            let mut p = POINT::default();
            let _ = GetCursorPos(&mut p);
            let over = shared.overlay.hit(Point { x: p.x, y: p.y });
            shared.physical_mouse(m.lLastX, m.lLastY, button, over);
        } else if raw.header.dwType == RIM_TYPEKEYBOARD.0 {
            let k = raw.data.keyboard;
            if k.ExtraInformation as usize == TAG || k.Flags as u32 & RI_KEY_BREAK as u32 != 0 {
                return;
            }
            let down = |vk: u16| GetAsyncKeyState(vk as i32) as u16 & 0x8000 != 0;
            shared.physical_key(k.VKey, down(keys::VK_CONTROL), down(keys::VK_MENU));
        }
    }
}

unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    unsafe {
        match msg {
            WM_INPUT => {
                raw_input(lparam);
                DefWindowProcW(hwnd, msg, wparam, lparam)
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
                UI.with(|ui| if let Some(ui) = ui.borrow_mut().as_mut() { paint(ui, hwnd) });
                LRESULT(0)
            }
            WM_MOUSEACTIVATE => LRESULT(MA_NOACTIVATE as isize),
            WM_ERASEBKGND => {
                let color = GetWindowLongPtrW(hwnd, GWLP_USERDATA);
                if color != 0 {
                    let mut rc = RECT::default();
                    let _ = GetClientRect(hwnd, &mut rc);
                    let brush = CreateSolidBrush(COLORREF((color - 1) as u32));
                    FillRect(HDC(wparam.0 as _), &rc, brush);
                    let _ = DeleteObject(brush.into());
                }
                LRESULT(1)
            }
            WM_LBUTTONUP => {
                let (x, y) = ((lparam.0 & 0xFFFF) as i16 as i32, ((lparam.0 >> 16) & 0xFFFF) as i16 as i32);
                let hit = UI.with(|ui| ui.borrow().as_ref().and_then(|ui| click(ui, hwnd, x, y)));
                if let (Some((card, button)), Some(shared)) = (hit, SHARED.get()) {
                    shared.overlay_click(&card, &button);
                }
                LRESULT(0)
            }
            WM_TIMER => {
                UI.with(|ui| {
                    if let Some(ui) = ui.borrow_mut().as_mut() {
                        if wparam.0 == 1 {
                            let _ = InvalidateRect(Some(ui.card), None, true);
                        } else if wparam.0 == 2 && now_ms() >= ui.note_until {
                            frame(&ui.notes, None, 3);
                            place(ui.label, None);
                            let _ = KillTimer(Some(ui.label), 2);
                        }
                    }
                });
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }
}

/// The UI thread: overlay windows, Raw Input, session notifications, and the queue of overlay commands.
fn ui_thread(queue: Arc<Mutex<VecDeque<Cmd>>>, hits: Arc<Mutex<Vec<Rect>>>, ready: std::sync::mpsc::Sender<u32>) {
    unsafe {
        let instance = GetModuleHandleW(None).unwrap_or_default();
        let class = w!("PKMDesktopOverlay");
        let wc = WNDCLASSW { lpfnWndProc: Some(wndproc), hInstance: instance.into(), lpszClassName: class, hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(),
            ..Default::default() };
        RegisterClassW(&wc);
        let through = WS_EX_TRANSPARENT;
        let thin = |c| make(class, through, Some(c), 190);
        let ui = Ui {
            edges: [thin(PURPLE), thin(PURPLE), thin(PURPLE), thin(PURPLE)],
            boxes: [thin(PURPLE), thin(PURPLE), thin(PURPLE), thin(PURPLE)],
            notes: [thin(PINK), thin(PINK), thin(PINK), thin(PINK)],
            halo: make(class, through, Some(PURPLE), 110),
            bar: make(class, WINDOW_EX_STYLE(0), None, 240),
            card: make(class, WINDOW_EX_STYLE(0), None, 245),
            label: make(class, through, None, 235),
            state: "off".into(), text: String::new(), labels: Value::Null, card_spec: Value::Null, card_buttons: Vec::new(), bar_buttons: Vec::new(),
            label_text: String::new(), note_until: 0, hits,
        };
        let _ = SetWindowRgn(ui.halo, Some(CreateEllipticRgn(0, 0, 32, 32)), false);
        // Raw Input and session changes go to a hidden window of this thread.
        let sink = CreateWindowExW(WS_EX_TOOLWINDOW, class, w!("PKM Desktop Control"), WS_POPUP, 0, 0, 0, 0, None, None, Some(instance.into()), None)
            .unwrap_or_default();
        let devices = [
            RAWINPUTDEVICE { usUsagePage: 1, usUsage: 2, dwFlags: RIDEV_INPUTSINK, hwndTarget: sink },
            RAWINPUTDEVICE { usUsagePage: 1, usUsage: 6, dwFlags: RIDEV_INPUTSINK, hwndTarget: sink },
        ];
        if let Err(e) = RegisterRawInputDevices(&devices, std::mem::size_of::<RAWINPUTDEVICE>() as u32) {
            if let Some(shared) = SHARED.get() {
                shared.emit(serde_json::json!({ "event": "warning", "warning": format!("cannot watch the mouse and keyboard: {e}") }));
            }
        }
        let _ = WTSRegisterSessionNotification(sink, NOTIFY_FOR_THIS_SESSION);
        UI.with(|cell| *cell.borrow_mut() = Some(ui));
        let _ = ready.send(GetCurrentThreadId());
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {
            if msg.message == WM_COMMAND_QUEUE {
                loop {
                    let cmd = queue.lock().unwrap().pop_front();
                    let Some(cmd) = cmd else { break };
                    UI.with(|ui| if let Some(ui) = ui.borrow_mut().as_mut() { apply(ui, cmd) });
                }
                continue;
            }
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
}

pub fn build(common: impl FnOnce(Box<dyn Desktop>, Box<dyn Overlay>) -> Shared) -> Shared {
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
    let queue = Arc::new(Mutex::new(VecDeque::new()));
    let hits = Arc::new(Mutex::new(Vec::new()));
    let (tx, rx) = std::sync::mpsc::channel();
    let (q, h) = (queue.clone(), hits.clone());
    std::thread::spawn(move || ui_thread(q, h, tx));
    let tid = rx.recv().unwrap_or(0);
    common(Box::new(WinDesktop::new()), Box::new(WinOverlay { tid, queue, hits }))
}

/// After `build`: let the UI thread report physical input and session changes.
pub fn start(shared: Arc<Shared>) {
    let _ = SHARED.set(shared);
}
