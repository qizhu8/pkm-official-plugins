//! The Windows desktop: GDI capture of any monitor, UI Automation, SendInput (tagged), Raw Input to tell the
//! user's physical mouse and keyboard from ours, session lock notifications, and the overlay (edge frame, task list,
//! cards, PKM's pointer, target highlight). The overlay is left out of screen images only while PKM takes one, so the
//! model never sees it and the user's own screenshots do; its buttons act only on physical clicks.
//!
//! No `uiAccess`, never elevated: Windows itself keeps our input out of admin windows, UAC and the secure desktop.

pub mod teams;
pub mod programs;
pub mod show;
pub mod mic;

use crate::core::frame::Bgra;
use crate::core::guard::{physical_click, InputFrom, Source, HAPPENED};
use crate::core::held::{self, Held};
use crate::core::ink::{compose, Font, Type};
use crate::core::keys::{self, Key};
use crate::core::mark::Act;
use crate::core::open::Shell;
use crate::core::overlay::{Cmd, Color, Draw, Op, Scene, Style, View, Win, PINK, PURPLE};
use crate::core::pieces;
use crate::core::placement::Placed;
use crate::core::report::{self, lock};
use crate::core::screens::{self, Monitor};
use crate::core::unseen::{self, Curtain};
use crate::core::ways::Sent;
use crate::core::{now_ms, Button, Desktop, Element, Front, Node, Owner, Point, Rect, WindowInfo};
use crate::{Overlay, Shared};
use serde_json::{json, Value};
use std::cell::RefCell;
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use windows::core::{w, BOOL, GUID, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Dwm::*;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
use windows::Win32::System::Com::*;
use windows::Win32::System::SystemInformation::GetTickCount;
use windows::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, SearchPathW, VerQueryValueW, VS_FIXEDFILEINFO};
use windows::Win32::System::DataExchange::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Memory::*;
use windows::Win32::System::Registry::*;
use windows::Win32::System::RemoteDesktop::{ProcessIdToSessionId, WTSRegisterSessionNotification, NOTIFY_FOR_THIS_SESSION};
use windows::Win32::System::StationsAndDesktops::*;
use windows::Win32::System::Threading::*;
use windows::Win32::System::Variant::*;
use windows::Win32::UI::Accessibility::*;
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::Input::*;
use windows::Win32::UI::Shell::*;
use windows::Win32::UI::WindowsAndMessaging::*;

pub mod board;
pub mod pick;
mod say;
pub mod target;
use windows::Win32::UI::Controls::{CreateSyntheticPointerDevice, DestroySyntheticPointerDevice, HSYNTHETICPOINTERDEVICE, POINTER_FEEDBACK_NONE, POINTER_TYPE_INFO, POINTER_TYPE_INFO_0};
use windows::Win32::UI::Input::Pointer::*;

/// `dwExtraInfo` of the keys and movements we send: tells ours from anyone else's. Buttons and the wheel go without it to other programs: a 3D view
/// (eDrawings) takes no click that has any. Those are known by `SENT`.
const TAG: usize = 0x504B_4D44; // "PKMD"
const WM_COMMAND_QUEUE: u32 = WM_APP + 1;
const WM_SESSION_CHANGE: u32 = 0x02B1;
const WM_MOUSELEAVE: u32 = 0x02A3;

static SHARED: OnceLock<Arc<Shared>> = OnceLock::new();
/// The last button event of a named device on the overlay.
static LAST_PHYSICAL_BUTTON: AtomicU64 = AtomicU64::new(0);

/// Read where it lies: Wine has no `VariantToBoolean` and no `VariantToInt32`, and their absence ends the program that asks.
pub(crate) fn truth(v: &VARIANT) -> Option<bool> {
    let v = unsafe { &v.Anonymous.Anonymous };
    (v.vt == VT_BOOL).then(|| unsafe { v.Anonymous.boolVal }.0 != 0)
}
fn whole(v: &VARIANT) -> Option<i32> {
    let v = unsafe { &v.Anonymous.Anonymous };
    (v.vt == VT_I4).then(|| unsafe { v.Anonymous.lVal })
}

/// A value in words. None: an object, as for letters that look different in one text.
fn said(v: &VARIANT) -> Option<String> {
    let v = unsafe { &v.Anonymous.Anonymous };
    unsafe {
        match v.vt {
            t if t == VT_I4 => Some(v.Anonymous.lVal.to_string()),
            t if t == VT_BOOL => Some(v.Anonymous.boolVal.0.to_string()),
            t if t == VT_R8 => Some(v.Anonymous.dblVal.to_string()),
            t if t == VT_BSTR => Some(v.Anonymous.bstrVal.to_string()),
            t if t == VT_EMPTY => Some(String::new()),
            _ => None,
        }
    }
}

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

/// What may matter when something does not work here: Windows, the job PKM put this program in, and what that job forbids.
pub fn about() -> Value {
    use windows::Win32::System::JobObjects::*;
    let text = |name: PCWSTR| {
        let (mut buf, mut size) = ([0u16; 128], 256u32);
        unsafe { RegGetValueW(HKEY_LOCAL_MACHINE, w!("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion"), name, RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr() as _), Some(&mut size)) }.is_ok().then(|| String::from_utf16_lossy(&buf[..(size as usize / 2).saturating_sub(1)])).unwrap_or_default()
    };
    let mut patch = 0u32;
    let mut size = 4u32;
    let mut inside = windows::core::BOOL::default();
    let (mut limits, mut ui) = (JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default(), JOBOBJECT_BASIC_UI_RESTRICTIONS::default());
    unsafe {
        let _ = RegGetValueW(HKEY_LOCAL_MACHINE, w!("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion"), w!("UBR"), RRF_RT_REG_DWORD, None, Some(&mut patch as *mut _ as _), Some(&mut size));
        let _ = IsProcessInJob(GetCurrentProcess(), None, &mut inside);
        let _ = QueryInformationJobObject(None, JobObjectExtendedLimitInformation, &mut limits as *mut _ as _, std::mem::size_of_val(&limits) as u32, None);
        let _ = QueryInformationJobObject(None, JobObjectBasicUIRestrictions, &mut ui as *mut _ as _, std::mem::size_of_val(&ui) as u32, None);
    }
    let basic = limits.BasicLimitInformation;
    let has = |l: JOB_OBJECT_LIMIT| basic.LimitFlags.0 & l.0 != 0;
    json!({ "helper": env!("CARGO_PKG_VERSION"), "windows": format!("{} {} ({}.{patch})", text(w!("ProductName")), text(w!("DisplayVersion")), text(w!("CurrentBuild"))), "admin": self_elevated(),
        "job": inside.as_bool().then(|| json!({ "limits": format!("0x{:X}", basic.LimitFlags.0), "programs": has(JOB_OBJECT_LIMIT_ACTIVE_PROCESS).then_some(basic.ActiveProcessLimit), "ui": format!("0x{:X}", ui.UIRestrictionsClass.0),
            "memoryMb": has(JOB_OBJECT_LIMIT_JOB_MEMORY).then_some(limits.JobMemoryLimit >> 20), "eachMb": has(JOB_OBJECT_LIMIT_PROCESS_MEMORY).then_some(limits.ProcessMemoryLimit >> 20), "mostMb": limits.PeakJobMemoryUsed >> 20 })) })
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

#[link(name = "ntdll")]
extern "system" {
    fn NtQueryInformationProcess(process: HANDLE, class: i32, out: *mut std::ffi::c_void, size: u32, needed: *mut u32) -> i32;
}

/// How a process was started; empty when Windows does not say it.
fn command_line(pid: u32) -> String {
    // ProcessCommandLineInformation: a UNICODE_STRING with its text behind it.
    const COMMAND_LINE: i32 = 60;
    unsafe {
        let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return String::new() };
        let mut needed = 0u32;
        let _ = NtQueryInformationProcess(h, COMMAND_LINE, std::ptr::null_mut(), 0, &mut needed);
        let mut text = String::new();
        if needed as usize >= std::mem::size_of::<UNICODE_STRING>() && needed < 1 << 20 {
            let mut buf = vec![0u64; needed as usize / 8 + 1];
            if NtQueryInformationProcess(h, COMMAND_LINE, buf.as_mut_ptr() as _, needed, &mut needed) >= 0 {
                let s = &*(buf.as_ptr() as *const UNICODE_STRING);
                if !s.Buffer.0.is_null() {
                    text = String::from_utf16_lossy(std::slice::from_raw_parts(s.Buffer.0, s.Length as usize / 2));
                }
            }
        }
        let _ = CloseHandle(h);
        text
    }
}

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

/// As its file says it: 11.2410.28.0.
fn version_of(pid: u32) -> Option<String> {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let (mut path, mut size) = ([0u16; 1024], 1023u32);
        let named = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(path.as_mut_ptr()), &mut size);
        let _ = CloseHandle(h);
        named.ok()?;
        let path = PCWSTR(path.as_ptr());
        let mut data = vec![0u64; GetFileVersionInfoSizeW(path, None) as usize / 8 + 1];
        GetFileVersionInfoW(path, None, data.len() as u32 * 8, data.as_mut_ptr() as _).ok()?;
        let (mut found, mut len) = (std::ptr::null_mut(), 0u32);
        if !VerQueryValueW(data.as_ptr() as _, w!("\\"), &mut found, &mut len).as_bool() || (len as usize) < std::mem::size_of::<VS_FIXEDFILEINFO>() {
            return None;
        }
        let v = &*(found as *const VS_FIXEDFILEINFO);
        let all = [v.dwFileVersionMS >> 16, v.dwFileVersionMS & 0xFFFF, v.dwFileVersionLS >> 16, v.dwFileVersionLS & 0xFFFF];
        all.iter().any(|n| *n > 0).then(|| all.map(|n| n.to_string()).join("."))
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
        let own = pid == GetCurrentProcessId() && !crate::core::policy::is_test_window(root.0 as isize);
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
    /// Where the button went down on a window of ours.
    static PRESSED: std::cell::Cell<Option<Point>> = const { std::cell::Cell::new(None) };
    static COM: () = unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    };
}

/// COM is ready on this thread.
fn com() {
    COM.with(|_| ());
}

/// UI Automation. A program notices when it is asked: at the first `ElementFromHandle`, `ElementFromPoint` or `GetFocusedElement`
/// that reaches one of its windows, Windows sends it WM_GETOBJECT, and a web engine (VS Code, Teams, a browser) then builds its
/// accessibility tree. By what is asked then, at the latest by the Text pattern, it takes the caller for a screen reader: VS Code
/// says "Screen Reader Optimized" and plays its sounds. So every call here is for a window that `Reads` lets through, there is no event handler (one
/// on the desktop would reach every program), and the client exists only while a task runs.
struct Client(IUIAutomation);
// It is made in the multithreaded apartment, which every thread that uses it is in (`com`).
unsafe impl Send for Client {}
static UIA: std::sync::Mutex<Option<Client>> = std::sync::Mutex::new(None);

/// So long one question to another program may take, and all of them for one look at a window that answers in parts only.
const ANSWER_MS: u32 = 1500;
const PARTS_MS: u128 = 4000;

/// Controls that keep their whole program from answering when they are asked what is in them: program and automation id. Paint's empty list of own colours
/// does; others are found out by their silence, once.
fn silent(app: &str) -> Vec<String> { crate::core::tree::silent().into_iter().filter(|(a, _)| a.eq_ignore_ascii_case(app)).map(|(_, id)| id).collect() }

fn uia() -> Option<IUIAutomation> {
    com();
    let mut client = UIA.lock().unwrap_or_else(|e| e.into_inner());
    if client.is_none() {
        // Without a limit of its own Windows waits for ever for a control that does not answer.
        let limited = unsafe { CoCreateInstance::<_, IUIAutomation2>(&CUIAutomation8, None, CLSCTX_INPROC_SERVER) }.ok().and_then(|c| unsafe {
            c.SetConnectionTimeout(ANSWER_MS).ok()?;
            c.SetTransactionTimeout(ANSWER_MS).ok()?;
            windows::core::Interface::cast::<IUIAutomation>(&c).ok()
        });
        *client = limited.or_else(|| unsafe { CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER) }.ok()).map(Client);
    }
    client.as_ref().map(|c| c.0.clone())
}

fn role_name(id: i32) -> &'static str {
    const NAMES: [&str; 41] = ["button", "calendar", "check box", "combo box", "edit", "hyperlink", "image", "list item", "list", "menu",
        "menu bar", "menu item", "progress bar", "radio button", "scroll bar", "slider", "spinner", "status bar", "tab", "tab item", "text",
        "tool bar", "tool tip", "tree", "tree item", "custom", "group", "thumb", "data grid", "data item", "document", "split button", "window",
        "pane", "header", "header item", "table", "title bar", "separator", "semantic zoom", "app bar"];
    NAMES.get((id - 50000).max(0) as usize).copied().unwrap_or("element")
}

/// Its name; a button that is only an icon may have none, then what its tip says.
fn name_or_tip(name: windows::core::Result<windows::core::BSTR>, tip: impl Fn() -> windows::core::Result<windows::core::BSTR>) -> String {
    let text = |t: windows::core::Result<windows::core::BSTR>| t.map(|n| n.to_string()).unwrap_or_default();
    let name = text(name);
    if name.trim().is_empty() { text(tip()).lines().next().unwrap_or("").trim().chars().take(80).collect() } else { name.chars().take(200).collect() }
}

fn current_element(e: &IUIAutomationElement) -> Element {
    unsafe {
        let password = e.CurrentIsPassword().map(|b| b.as_bool()).unwrap_or(false);
        let role = role_name(e.CurrentControlType().map(|t| t.0).unwrap_or(0));
        let value = if role == "slider" { slider_value(e) } else if password || !matches!(role, "edit" | "combo box" | "document") { None } else {
            e.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId).ok()
                .and_then(|p| p.CurrentValue().ok()).map(|v| v.to_string().chars().take(200).collect())
        };
        Element {
            role: role.into(),
            name: name_or_tip(e.CurrentName(), || e.CurrentHelpText()),
            rect: e.CurrentBoundingRectangle().map(rect_of).unwrap_or_default(),
            enabled: e.CurrentIsEnabled().map(|b| b.as_bool()).unwrap_or(true),
            focused: e.CurrentHasKeyboardFocus().map(|b| b.as_bool()).unwrap_or(false),
            password,
            value,
            state: None,
            automation_id: e.CurrentAutomationId().ok().map(|s| s.to_string()).filter(|s| !s.is_empty()),
            opens: false,
        }
    }
}

/// On or off, chosen, open: what a look at the picture would tell.
fn cached_state(e: &IUIAutomationElement, role: &str) -> Option<&'static str> {
    let number = |id| unsafe { e.GetCachedPropertyValueEx(id, true) }.ok().and_then(|v| whole(&v));
    let chosen = unsafe { e.GetCachedPropertyValueEx(UIA_SelectionItemIsSelectedPropertyId, true) }.ok().and_then(|v| truth(&v));
    match (number(UIA_ToggleToggleStatePropertyId), number(UIA_ExpandCollapseExpandCollapseStatePropertyId), chosen) {
        (Some(0), ..) => Some("off"),
        (Some(1), ..) => Some("on"),
        (Some(2), ..) => Some("mixed"),
        // A chosen button whose list is open just now: that says more.
        (_, Some(1 | 2), _) if matches!(role, "radio button" | "split button" | "button") => Some("expanded"),
        (_, _, Some(true)) => Some("selected"),
        (_, Some(0), _) => Some("collapsed"),
        (_, Some(1 | 2), _) => Some("expanded"),
        _ => None,
    }
}

/// What a slider says ("24 pixels"), else its number.
fn slider_value(e: &IUIAutomationElement) -> Option<String> {
    unsafe {
        e.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId).ok().and_then(|p| p.CurrentValue().ok()).map(|v| v.to_string().chars().take(60).collect::<String>()).filter(|v| !v.trim().is_empty())
            .or_else(|| e.GetCurrentPatternAs::<IUIAutomationRangeValuePattern>(UIA_RangeValuePatternId).ok().and_then(|p| p.CurrentValue().ok()).filter(|v| v.is_finite()).map(|v| format!("{}", (v * 100.0).round() / 100.0)))
    }
}

/// What a text field contains. Never asked of a password field.
fn text_of(e: &IUIAutomationElement) -> Option<String> {
    unsafe {
        let web = e.CurrentFrameworkId().is_ok_and(|f| crate::core::reads::web_framework(&f.to_string()));
        let value = e.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId).ok().and_then(|p| p.CurrentValue().ok()).map(|v| v.to_string()).filter(|v| !v.is_empty());
        // Editors without a value have a text.
        value.or_else(|| if web { None } else { Some(e) }?.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId).ok()?.DocumentRange().ok()?.GetText(200).ok().map(|t| t.to_string()))
            .map(|v| v.chars().take(200).collect())
    }
}

fn cached_element(e: &IUIAutomationElement) -> Element {
    unsafe {
        Element {
            role: role_name(e.CachedControlType().map(|t| t.0).unwrap_or(0)).into(),
            name: name_or_tip(e.CachedName(), || e.CachedHelpText()),
            rect: e.CachedBoundingRectangle().map(rect_of).unwrap_or_default(),
            enabled: e.CachedIsEnabled().map(|b| b.as_bool()).unwrap_or(true),
            focused: e.CachedHasKeyboardFocus().map(|b| b.as_bool()).unwrap_or(false),
            password: e.CachedIsPassword().map(|b| b.as_bool()).unwrap_or(false),
            value: None,
            state: cached_state(e, role_name(e.CachedControlType().map(|t| t.0).unwrap_or(0))),
            automation_id: e.CachedAutomationId().ok().map(|s| s.to_string()).filter(|s| !s.is_empty()),
            opens: e.GetCachedPropertyValueEx(UIA_ExpandCollapseExpandCollapseStatePropertyId, true).ok().and_then(|v| whole(&v)).is_some_and(|n| n < 3),
        }
    }
}

/// All below `root` for which `which` holds. In a program with a control that silences it (`silent`) this goes from level to level and round that control, always:
/// to look first whether it is there is not enough, for it comes with a dialog while the window is searched. One search through all of Paint's colour
/// dialog kept the program from answering for 17 s.
fn below(uia: &IUIAutomation, root: &IUIAutomationElement, app: &str, which: &IUIAutomationCondition) -> Vec<IUIAutomationElement> {
    let list = |all: windows::core::Result<IUIAutomationElementArray>| all.map(|all| (0..unsafe { all.Length() }.unwrap_or(0)).filter_map(|i| unsafe { all.GetElement(i) }.ok()).collect::<Vec<_>>()).unwrap_or_default();
    let shut = silent(app);
    if shut.is_empty() { return list(unsafe { root.FindAll(TreeScope_Descendants, which) }); }
    let (Ok(any), Ok(ids)) = (unsafe { uia.CreateTrueCondition() }, unsafe { uia.CreateCacheRequest() }) else { return Vec::new() };
    if unsafe { ids.AddProperty(UIA_AutomationIdPropertyId) }.is_err() { return Vec::new() }
    let (mut out, mut todo, from) = (Vec::new(), vec![root.clone()], std::time::Instant::now());
    while let Some(e) = todo.pop() {
        if from.elapsed().as_millis() > PARTS_MS { break }
        out.extend(list(unsafe { e.FindAll(TreeScope_Children, which) }));
        todo.extend(list(unsafe { e.FindAllBuildCache(TreeScope_Children, &any, &ids) }).into_iter().filter(|c| unsafe { c.CachedAutomationId() }.map_or(true, |id| !shut.contains(&id.to_string()))).rev());
    }
    out
}

/// A whole window, or a list of many hundred rows, may take longer than one question should.
fn patient<T>(uia: &IUIAutomation, ask: impl FnOnce() -> T) -> T {
    let client = windows::core::Interface::cast::<IUIAutomation2>(uia).ok();
    let limit = |ms: u32| if let Some(c) = &client { let _ = unsafe { c.SetTransactionTimeout(ms) }; let _ = unsafe { c.SetConnectionTimeout(ms) }; };
    limit(15_000);
    let answer = ask();
    limit(ANSWER_MS);
    answer
}

fn tree(hwnd: HWND, max_nodes: usize, depth: usize) -> Vec<Node> {
    let Some(uia) = uia() else { return Vec::new() };
    unsafe {
        let Ok(root) = uia.ElementFromHandle(hwnd) else { return Vec::new() };
        let Ok(request) = uia.CreateCacheRequest() else { return Vec::new() };
        for id in [UIA_NamePropertyId, UIA_HelpTextPropertyId, UIA_ControlTypePropertyId, UIA_BoundingRectanglePropertyId, UIA_IsEnabledPropertyId,
            UIA_HasKeyboardFocusPropertyId, UIA_IsPasswordPropertyId, UIA_AutomationIdPropertyId, UIA_ToggleToggleStatePropertyId,
            UIA_ExpandCollapseExpandCollapseStatePropertyId, UIA_SelectionItemIsSelectedPropertyId] {
            let _ = request.AddProperty(id);
        }
        let _ = request.SetTreeScope(TreeScope_Subtree);
        // Only what is on screen, in the control view.
        if let (Ok(view), Ok(onscreen)) = (uia.ControlViewCondition(), uia.CreatePropertyCondition(UIA_IsOffscreenPropertyId, &VARIANT::from(false))) {
            if let Ok(both) = uia.CreateAndCondition(&view, &onscreen) {
                let _ = request.SetTreeFilter(&both);
            }
        }
        // One control that does not answer keeps the whole window from being read at once: then it is read part by part, without that one.
        // A program known for one is never read at once (`below` says why).
        let app = window_info(hwnd).app;
        let shut = silent(&app);
        let gone = std::cell::Cell::new(false);
        let from = std::time::Instant::now();
        let (cached, parts) = match if !shut.is_empty() { None } else {
            // The whole window gets its time: eDrawings needs 2 s, and one that is cut off in the middle does not answer the next question either.
            patient(&uia, || root.BuildUpdatedCache(&request).ok())
        } {
            Some(c) => (c, false),
            None => {
                let _ = request.SetTreeScope(TreeScope(TreeScope_Element.0 | TreeScope_Children.0));
                let Ok(c) = root.BuildUpdatedCache(&request) else { return Vec::new() };
                (c, true)
            }
        };
        let texts = std::cell::Cell::new(0);
        crate::core::tree::pick(cached, max_nodes, depth, |e| {
            let id = || e.CachedAutomationId().map(|s| s.to_string()).unwrap_or_default();
            if parts && (gone.get() || shut.contains(&id())) { return Vec::new() }
            let asked = std::time::Instant::now();
            let fresh = if parts && from.elapsed().as_millis() < PARTS_MS { e.BuildUpdatedCache(&request).ok() } else { None };
            // After it nothing in this window answers.
            if parts && fresh.is_none() && asked.elapsed().as_millis() + 200 >= ANSWER_MS as u128 {
                gone.set(true);
                if !id().is_empty() { crate::core::tree::keeps_silent(&app, &id()); }
            }
            if parts && fresh.is_none() { return Vec::new() }
            let e = fresh.as_ref().unwrap_or(e);
            let Ok(children) = e.GetCachedChildren() else { return Vec::new() };
            (0..children.Length().unwrap_or(0)).filter_map(|i| children.GetElement(i).ok()).collect()
        }, |e| {
            let mut element = cached_element(e);
            // Without a picture the text of a field is only known from here. Each costs a call to the other program.
            let asked = std::time::Instant::now();
            if !element.password && matches!(element.role.as_str(), "edit" | "combo box" | "document" | "slider") && texts.get() < 40 {
                texts.set(texts.get() + 1);
                element.value = text_of(e);
            } else if element.role == "slider" && texts.get() < 40 {
                texts.set(texts.get() + 1);
                element.value = slider_value(e);
            }
            // One that did not answer: no more are asked.
            if asked.elapsed().as_millis() >= ANSWER_MS as u128 { texts.set(40) }
            element
        })
    }
}

/// The address bar and the tabs of a browser window, never anything of its pages.
fn browser_parts(uia: &IUIAutomation, hwnd: HWND) -> Option<(Vec<IUIAutomationElement>, Vec<IUIAutomationElement>)> {
    let (mut edits, mut tabs) = (Vec::new(), Vec::new());
    unsafe {
        let walker = uia.ControlViewWalker().ok()?;
        let mut todo = vec![(uia.ElementFromHandle(hwnd).ok()?, 0)];
        let mut seen = 0;
        while let Some((e, level)) = todo.pop() {
            seen += 1;
            if seen > 600 || level > 24 {
                continue;
            }
            let role = role_name(e.CurrentControlType().map(|t| t.0).unwrap_or(0));
            match role {
                "document" => continue,
                "edit" => edits.push(e.clone()),
                "tab item" => { tabs.push(e.clone()); continue }
                _ => {}
            }
            let mut child = walker.GetFirstChildElement(&e).ok();
            while let Some(c) = child {
                child = walker.GetNextSiblingElement(&c).ok();
                todo.push((c, level + 1));
            }
        }
    }
    Some((edits, tabs))
}

// ---- input ------------------------------------------------------------------------------------------------------------

/// Presses what is there, or writes into it, by UI Automation. What stands there then.
fn named(p: Point, text: Option<&str>) -> Result<Option<String>, String> {
    let uia = uia().ok_or("Windows has no UI Automation")?;
    let said = |e: windows::core::Error| e.message();
    unsafe {
        // The text on a button is an element of its own: what takes the press is around it.
        let mut e = uia.ElementFromPoint(POINT { x: p.x, y: p.y }).map_err(said)?;
        let up = uia.ControlViewWalker().map_err(said)?;
        for _ in 0..4 {
            if let Some(text) = text {
                if let Ok(v) = e.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId) {
                    if v.CurrentIsReadOnly().is_ok_and(|r| r.as_bool()) {
                        return Err("this field takes no text".into());
                    }
                    v.SetValue(&windows::core::BSTR::from(text)).map_err(said)?;
                    return Ok(v.CurrentValue().ok().map(|v| v.to_string()));
                }
            } else if let Ok(i) = e.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId) {
                return i.Invoke().map(|()| None).map_err(said);
            } else if let Ok(i) = e.GetCurrentPatternAs::<IUIAutomationSelectionItemPattern>(UIA_SelectionItemPatternId) {
                return i.Select().map(|()| None).map_err(said);
            } else if let Ok(i) = e.GetCurrentPatternAs::<IUIAutomationTogglePattern>(UIA_TogglePatternId) {
                return i.Toggle().map(|()| None).map_err(said);
            } else if let Ok(i) = e.GetCurrentPatternAs::<IUIAutomationExpandCollapsePattern>(UIA_ExpandCollapsePatternId) {
                return i.Expand().map(|()| None).map_err(said);
            }
            e = up.GetParentElement(&e).map_err(|_| "Windows knows no way to use it by its name")?;
        }
    }
    Err("Windows knows no way to use it by its name".into())
}

/// Whether something of this kind may be sent in this task; it is counted then (core/ways.rs).
fn may(what: Sent, n: usize) -> bool {
    SHARED.get().is_none_or(|s| s.ways.sends(what, n))
}

fn send(inputs: &[INPUT]) {
    if let Some(shared) = SHARED.get() {
        shared.last_sent.store(now_ms(), Ordering::SeqCst);
    }
    unsafe {
        SendInput(inputs, std::mem::size_of::<INPUT>() as i32);
    }
}

/// Buttons and wheel sent without the mark, until they come back as raw input.
static SENT: Mutex<crate::core::guard::Unmarked> = Mutex::new(crate::core::guard::Unmarked::new());

/// A button or the wheel: without the mark, unless it goes to a window of our own, where a click of ours must never pass for the user's.
fn plain(mut i: INPUT) -> INPUT {
    let own = unsafe {
        let (mut p, mut pid) = (POINT::default(), 0);
        let _ = GetCursorPos(&mut p);
        GetWindowThreadProcessId(WindowFromPoint(p), Some(&mut pid));
        pid == GetCurrentProcessId()
    };
    if !own {
        unsafe {
            i.Anonymous.mi.dwExtraInfo = 0;
            SENT.lock().unwrap_or_else(|e| e.into_inner()).sent(i.Anonymous.mi.dwFlags.0 >> 1, now_ms());
        }
    }
    i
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
    plain(mouse(flags, 0, 0, 0))
}

const IMC_GETCONVERSIONMODE: usize = 1;
const IMC_SETOPENSTATUS: usize = 6;
const IMC_SETCONVERSIONMODE: usize = 2;
const IMC_GETOPENSTATUS: usize = 5;

/// A question to the input method of another program; it may hang as every program may.
fn ask_ime(ime: HWND, what: usize, value: isize) -> Option<isize> {
    let mut said = 0usize;
    let ok = unsafe { SendMessageTimeoutW(ime, WM_IME_CONTROL, WPARAM(what), LPARAM(value), SMTO_ABORTIFHUNG, 150, Some(&mut said)) };
    (ok.0 != 0).then_some(said as isize)
}

/// The window that has the keyboard now, also one inside of the window in front.
fn with_keyboard() -> HWND {
    unsafe {
        let front = GetForegroundWindow();
        let mut info = GUITHREADINFO { cbSize: std::mem::size_of::<GUITHREADINFO>() as u32, ..Default::default() };
        GetGUIThreadInfo(GetWindowThreadProcessId(front, None), &mut info).ok().map(|()| info.hwndFocus).filter(|h| !h.0.is_null()).unwrap_or(front)
    }
}

/// The text of an ordinary field of Windows (Edit, RichEdit; also Notepad's), asked by a message: faster than by UI Automation, and no program takes it
/// for a screen reader. `None`: it is another kind of field; `Some(None)`: it does not say, as a password does not.
fn plain_field() -> Option<Option<String>> {
    let field = with_keyboard();
    let class = class_of(field).to_lowercase();
    if !class.starts_with("edit") && !class.starts_with("richedit") {
        return None;
    }
    if unsafe { GetWindowLongPtrW(field, GWL_STYLE) } & ES_PASSWORD as isize != 0 {
        return Some(None);
    }
    let ask = |what: u32, n: usize, to: isize| { let mut said = 0usize; let ok = unsafe { SendMessageTimeoutW(field, what, WPARAM(n), LPARAM(to), SMTO_ABORTIFHUNG, 1000, Some(&mut said)) }; (ok.0 != 0).then_some(said) };
    Some(ask(WM_GETTEXTLENGTH, 0, 0).and_then(|n| {
        let mut text = vec![0u16; n + 1];
        ask(WM_GETTEXT, n + 1, text.as_mut_ptr() as isize).map(|n| String::from_utf16_lossy(&text[..n.min(text.len())]))
    }))
}

/// The input method of what has the keyboard now, whether it is on, and its mode.
fn input_method() -> Option<(HWND, bool, isize)> {
    unsafe {
        let ime = windows::Win32::UI::Input::Ime::ImmGetDefaultIMEWnd(with_keyboard());
        if ime.0.is_null() {
            return None;
        }
        Some((ime, ask_ime(ime, IMC_GETOPENSTATUS, 0)? != 0, ask_ime(ime, IMC_GETCONVERSIONMODE, 0)?))
    }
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
    release(&down());
}

/// The modifiers, Space and mouse buttons that are down now.
fn down() -> Vec<Held> {
    let down = |vk: u16| unsafe { GetAsyncKeyState(vk as i32) } as u16 & 0x8000 != 0;
    let buttons = [(VK_LBUTTON, Button::Left), (VK_RBUTTON, Button::Right), (VK_MBUTTON, Button::Middle)];
    let modifiers = [VK_LSHIFT, VK_RSHIFT, VK_LCONTROL, VK_RCONTROL, VK_LMENU, VK_RMENU, VK_LWIN, VK_RWIN, VK_SPACE];
    buttons.into_iter().filter(|(vk, _)| down(vk.0)).map(|(_, b)| Held::Button(b))
        .chain(modifiers.into_iter().filter(|vk| down(vk.0)).map(|vk| Held::Key(Key::Vk(vk.0)))).collect()
}

/// A pen or a finger of Windows' own making along these points.
fn contact(kind: POINTER_INPUT_TYPE, points: &[Point]) -> Result<(), String> {
    unsafe {
        let device = CreateSyntheticPointerDevice(kind, 1, POINTER_FEEDBACK_NONE).map_err(|e| format!("Windows gives none: {}", e.message()))?;
        let last = points.len().saturating_sub(1);
        let send = |p: Point, flags: POINTER_FLAGS| {
            let at = POINT { x: p.x, y: p.y };
            let pointer = POINTER_INFO { pointerType: kind, pointerId: 0, pointerFlags: flags, ptPixelLocation: at, ..Default::default() };
            let info = if kind == PT_PEN {
                POINTER_TYPE_INFO_0 { penInfo: POINTER_PEN_INFO { pointerInfo: pointer, penMask: PEN_MASK_PRESSURE, pressure: 512, ..Default::default() } }
            } else {
                let around = RECT { left: at.x - 2, top: at.y - 2, right: at.x + 2, bottom: at.y + 2 };
                POINTER_TYPE_INFO_0 { touchInfo: POINTER_TOUCH_INFO { pointerInfo: pointer, touchMask: TOUCH_MASK_CONTACTAREA | TOUCH_MASK_PRESSURE, rcContact: around, rcContactRaw: around, pressure: 512, ..Default::default() } }
            };
            InjectSyntheticPointerInput(device, &[POINTER_TYPE_INFO { r#type: kind, Anonymous: info }]).map_err(|e| e.message())
        };
        let on = POINTER_FLAG_INRANGE | POINTER_FLAG_INCONTACT;
        let mut result = Ok(());
        for (i, p) in points.iter().enumerate() {
            result = send(*p, on | if i == 0 { POINTER_FLAG_DOWN } else { POINTER_FLAG_UPDATE });
            if result.is_err() {
                break;
            }
            std::thread::sleep(Duration::from_millis(8));
        }
        if let Some(p) = points.get(last) {
            let up = send(*p, POINTER_FLAG_UP);
            result = result.and(up);
        }
        DestroySyntheticPointerDevice(device);
        result
    }
}

/// The fingers that are down. When this goes, whatever the reason, all of them are lifted and the device is given back.
struct Down { device: HSYNTHETICPOINTERDEVICE, at: Vec<Option<Point>> }
impl Down {
    fn send(&self, some: &[(usize, Point, POINTER_FLAGS)]) -> Result<(), String> {
        let all: Vec<POINTER_TYPE_INFO> = some.iter().map(|(id, p, flags)| {
            let around = RECT { left: p.x - 2, top: p.y - 2, right: p.x + 2, bottom: p.y + 2 };
            let pointer = POINTER_INFO { pointerType: PT_TOUCH, pointerId: *id as u32, pointerFlags: *flags, ptPixelLocation: POINT { x: p.x, y: p.y }, ..Default::default() };
            POINTER_TYPE_INFO { r#type: PT_TOUCH, Anonymous: POINTER_TYPE_INFO_0 { touchInfo: POINTER_TOUCH_INFO { pointerInfo: pointer, touchMask: TOUCH_MASK_CONTACTAREA | TOUCH_MASK_PRESSURE, rcContact: around, rcContactRaw: around, pressure: 512, ..Default::default() } } }
        }).collect();
        if all.is_empty() { return Ok(()); }
        unsafe { InjectSyntheticPointerInput(self.device, &all) }.map_err(|e| e.message())
    }
}
impl Drop for Down {
    fn drop(&mut self) {
        let up: Vec<_> = self.at.iter().enumerate().filter_map(|(i, p)| p.map(|p| (i, p, POINTER_FLAG_UP))).collect();
        // Refused together, one by one; and with the device Windows lifts whatever is left.
        if self.send(&up).is_err() { for one in &up { let _ = self.send(std::slice::from_ref(one)); } }
        unsafe { DestroySyntheticPointerDevice(self.device) };
    }
}

#[derive(Default)]
/// With the input method that is off for a moment, and the mode it had.
pub struct WinDesktop(crate::core::reads::Reads, Option<(isize, isize)>);

/// Whether a web engine shows something in this window.
fn web(hwnd: HWND) -> bool {
    unsafe extern "system" fn each(hwnd: HWND, found: LPARAM) -> BOOL {
        let is = crate::core::reads::web_class(&class_of(hwnd));
        if is {
            unsafe { *(found.0 as *mut bool) = true };
        }
        BOOL(!is as i32)
    }
    let mut found = crate::core::reads::web_class(&class_of(hwnd));
    if !found {
        let _ = unsafe { EnumChildWindows(Some(hwnd), Some(each), LPARAM(&mut found as *mut bool as isize)) };
    }
    found
}

/// The screens there are now.
pub fn monitors() -> Vec<Monitor> {
    unsafe extern "system" fn each(monitor: HMONITOR, _: HDC, _: *mut RECT, lparam: LPARAM) -> BOOL {
        let _ = report::guard(|| unsafe {
            let found = &mut *(lparam.0 as *mut Vec<Monitor>);
            let mut info = MONITORINFOEXW::default();
            info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
            if GetMonitorInfoW(monitor, &mut info.monitorInfo).as_bool() {
                let (mut dpi, mut same) = (96u32, 96u32);
                let _ = GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi, &mut same);
                let end = info.szDevice.iter().position(|c| *c == 0).unwrap_or(info.szDevice.len());
                found.push(Monitor { name: String::from_utf16_lossy(&info.szDevice[..end]), number: 0, bounds: rect_of(info.monitorInfo.rcMonitor), work: rect_of(info.monitorInfo.rcWork),
                    scale: (dpi as f64 / 96.0).clamp(1.0, 5.0), primary: info.monitorInfo.dwFlags & 1 != 0 });
            }
        });
        BOOL(1)
    }
    #[cfg(feature = "pretend-screens")]
    if let Some(all) = std::env::var("PKM_SCREENS").ok().and_then(|s| serde_json::from_str::<Vec<Value>>(&s).ok()) {
        return screens::numbered(all.iter().enumerate().map(|(i, m)| {
            let n = |k: &str| m[k].as_i64().unwrap_or(0) as i32;
            let bounds = Rect { x: n("x"), y: n("y"), width: n("width"), height: n("height") };
            Monitor { name: format!("pretend{i}"), number: 0, bounds, work: Rect { height: bounds.height - 40, ..bounds }, scale: m["scale"].as_f64().unwrap_or(1.0), primary: i == 0 }
        }).collect());
    }
    let mut found: Vec<Monitor> = Vec::new();
    unsafe {
        let _ = EnumDisplayMonitors(None, None, Some(each), LPARAM(&mut found as *mut Vec<Monitor> as isize));
    }
    screens::numbered(found)
}

/// A window without its shadow.
fn bounds_of(hwnd: HWND) -> Rect {
    let mut r = RECT::default();
    unsafe {
        if DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, &mut r as *mut _ as _, std::mem::size_of::<RECT>() as u32).is_err() || r.right <= r.left {
            let _ = GetWindowRect(hwnd, &mut r);
        }
    }
    rect_of(r)
}

/// The windows on the screen (not minimized, not on another virtual desktop), front to back, `keep`t ones only.
fn visible(keep: impl Fn(HWND) -> bool) -> Vec<HWND> {
    unsafe extern "system" fn each(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let _ = report::guard(|| unsafe {
            let found = &mut *(lparam.0 as *mut Vec<HWND>);
            let mut cloaked = 0u32;
            let _ = DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &mut cloaked as *mut _ as _, 4);
            if IsWindowVisible(hwnd).as_bool() && !IsIconic(hwnd).as_bool() && cloaked == 0 && process_of(hwnd) != GetCurrentProcessId() {
                found.push(hwnd);
            }
        });
        BOOL(1)
    }
    let mut found: Vec<HWND> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(each), LPARAM(&mut found as *mut Vec<HWND> as isize));
    }
    found.retain(|h| keep(*h));
    found
}

pub fn documents() -> Option<String> { known_folder(&windows::Win32::UI::Shell::FOLDERID_Documents) }
fn known_folder(id: &GUID) -> Option<String> {
    unsafe {
        let p = SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None).ok()?;
        let text = p.to_string().ok();
        CoTaskMemFree(Some(p.0 as _));
        text
    }
}

impl Shell for WinDesktop {
    fn program(&self, exe: &str) -> Option<String> {
        let mut buf = [0u16; 600];
        let text = |buf: &[u16], n: usize| String::from_utf16_lossy(&buf[..n.min(buf.len())]).trim_end_matches('\0').trim_matches('"').to_string();
        let key = HSTRING::from(format!(r"Software\Microsoft\Windows\CurrentVersion\App Paths\{exe}"));
        for root in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
            let mut size = (buf.len() * 2) as u32;
            if unsafe { RegGetValueW(root, &key, None, RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ, None, Some(buf.as_mut_ptr() as _), Some(&mut size)) }.is_ok() {
                let path = text(&buf, size as usize / 2);
                // An app of the Store has a link there that cannot be read, only started.
                if std::fs::symlink_metadata(&path).is_ok_and(|m| !m.is_dir()) {
                    return Some(path);
                }
            }
        }
        // Windows' own programs. Only its folders: not the current one, not PATH.
        let windows = known_folder(&FOLDERID_Windows)?;
        for folder in [format!(r"{windows}\System32"), windows, format!(r"{}\Microsoft\WindowsApps", known_folder(&FOLDERID_LocalAppData)?)] {
            let n = unsafe { SearchPathW(&HSTRING::from(folder), &HSTRING::from(exe), None, Some(&mut buf), None) } as usize;
            if n > 0 && n < buf.len() {
                return Some(text(&buf, n));
            }
        }
        None
    }

    fn handler(&self, kind: &str) -> Option<String> {
        let mut buf = [0u16; 600];
        let mut n = buf.len() as u32;
        let flags = if kind.starts_with('.') { ASSOCF_NONE } else { ASSOCF_IS_PROTOCOL };
        unsafe { AssocQueryStringW(flags, ASSOCSTR_EXECUTABLE, &HSTRING::from(kind), w!("open"), Some(PWSTR(buf.as_mut_ptr())), &mut n) }.ok().ok()?;
        let path = String::from_utf16_lossy(&buf[..(n as usize).saturating_sub(1).min(buf.len())]);
        // Without a program of its own Windows would ask which one.
        (!path.is_empty() && !path.to_lowercase().ends_with("openwith.exe")).then_some(path)
    }

    fn is_folder(&self, path: &str) -> Option<bool> {
        std::fs::metadata(path).or_else(|_| std::fs::symlink_metadata(path)).ok().map(|m| m.is_dir())
    }

    fn installed(&self, path: &str) -> bool {
        let path = path.to_lowercase();
        let own = known_folder(&FOLDERID_LocalAppData).into_iter().flat_map(|l| [format!(r"{l}\Programs"), format!(r"{l}\Microsoft\WindowsApps")]);
        [&FOLDERID_Windows, &FOLDERID_ProgramFiles, &FOLDERID_ProgramFilesX86].into_iter().filter_map(known_folder).chain(own)
            .any(|folder| path.starts_with(&format!(r"{}\", folder.to_lowercase())))
    }
}

/// The pixels of a part of the desktop.
static LEFT_OUT: AtomicBool = AtomicBool::new(false);
fn shoot(area: Rect) -> Result<Bgra, String> {
    let (w, h) = (area.width, area.height);
    unsafe {
        let screen = GetDC(None);
        let mem = CreateCompatibleDC(Some(screen));
        let bmp = CreateCompatibleBitmap(screen, w, h);
        let old = SelectObject(mem, bmp.into());
        let blit = BitBlt(mem, 0, 0, w, h, Some(screen), area.x, area.y, SRCCOPY | CAPTUREBLT);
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

impl Desktop for WinDesktop {
    fn monitors(&self) -> Vec<Monitor> {
        monitors()
    }

    fn capture(&mut self, area: Rect) -> Result<Bgra, String> {
        if input_desktop().as_deref() != Some("Default") {
            return Err("secure-desktop: Windows shows a secure screen (sign-in, UAC or lock); PKM waits".into());
        }
        if LEFT_OUT.load(Ordering::SeqCst) {
            return shoot(area);
        }
        let curtain = CURTAIN.get();
        unseen::picture(curtain.map(|c| c as &dyn Curtain), || shoot(area))?
    }

    fn refresh(&self, p: Point) -> u32 {
        let name = monitors().into_iter().find(|m| m.bounds.contains(p)).map(|m| m.name.encode_utf16().chain([0]).collect::<Vec<u16>>());
        let mut mode = DEVMODEW { dmSize: std::mem::size_of::<DEVMODEW>() as u16, ..Default::default() };
        let ok = unsafe { EnumDisplaySettingsW(name.map_or(PCWSTR::null(), |n| PCWSTR(n.as_ptr())), ENUM_CURRENT_SETTINGS, &mut mode) }.as_bool();
        // 0 and 1 mean: whatever the screen does by itself.
        if ok && mode.dmDisplayFrequency > 1 { mode.dmDisplayFrequency } else { 60 }
    }

    fn leave_out(&mut self, on: bool) {
        let Some(c) = CURTAIN.get() else { return };
        if on {
            // Where Windows cannot, each picture takes them off the screen for itself, as always.
            let can = c.exclude().is_ok();
            LEFT_OUT.store(can, Ordering::SeqCst);
            if can {
                return c.drawn();
            }
        }
        LEFT_OUT.store(false, Ordering::SeqCst);
        c.include();
    }

    fn capture_until(&mut self, area: Rect, pause: u64, enough: &mut dyn FnMut(&Bgra) -> bool) -> Result<Bgra, String> {
        let secure = || input_desktop().as_deref() != Some("Default");
        let words = || "secure-desktop: Windows shows a secure screen (sign-in, UAC or lock); PKM waits".to_string();
        if secure() {
            return Err(words());
        }
        let curtain = CURTAIN.get().filter(|_| !LEFT_OUT.load(Ordering::SeqCst));
        unseen::picture(curtain.map(|c| c as &dyn Curtain), || loop {
            let shot = shoot(area)?;
            if enough(&shot) {
                return Ok(shot);
            }
            std::thread::sleep(Duration::from_millis(pause));
            if secure() {
                return Err(words());
            }
        })?
    }

    fn front(&self) -> Option<Front> {
        let front = unsafe { GetAncestor(GetForegroundWindow(), GA_ROOT) };
        if front.0.is_null() {
            return None;
        }
        let id = front.0 as isize;
        let all = self.pieces();
        let group = pieces::group(&all, id);
        // Not among what is on the screen (just closing): itself.
        let area = if group.is_empty() { bounds_of(front) } else { pieces::area(&group) };
        Some(Front { id, rect: bounds_of(front), area, main: pieces::main(&all, id) })
    }

    fn areas(&self, pids: &[u32]) -> Vec<Rect> {
        visible(|h| pids.contains(&process_of(h))).into_iter().map(bounds_of).collect()
    }

    fn real_browsers(&self) -> Vec<u32> {
        let mut pids: Vec<u32> = visible(|h| unsafe { GetWindowTextLengthW(h) > 0 }).into_iter().map(process_of).collect();
        pids.sort_unstable();
        pids.dedup();
        pids.retain(|pid| crate::core::policy::from_real_browser(&command_line(*pid)));
        pids
    }

    fn copy_picture(&mut self, dib: &[u8]) -> Result<(), String> {
        // 8: CF_DIB.
        to_clipboard(None, 8, dib)
    }

    fn text_of(&self, window: isize) -> String {
        let mut buf = [0u16; 512];
        let n = unsafe { GetWindowTextW(HWND(window as _), &mut buf) };
        String::from_utf16_lossy(&buf[..n.max(0) as usize])
    }

    fn pieces(&self) -> Vec<pieces::Piece> {
        visible(|_| true).into_iter().map(|h| unsafe {
            let (style, more) = (GetWindowLongPtrW(h, GWL_STYLE) as u32, GetWindowLongPtrW(h, GWL_EXSTYLE) as u32);
            let (root, titled) = (GetAncestor(h, GA_ROOTOWNER), GetWindowTextLengthW(h) > 0);
            // Nothing of it is seen: it covers nothing.
            let mut alpha = 255u8;
            let mut how = LAYERED_WINDOW_ATTRIBUTES_FLAGS(0);
            let clear = more & WS_EX_LAYERED.0 != 0 && GetLayeredWindowAttributes(h, None, Some(&mut alpha), Some(&mut how)).is_ok() && how.contains(LWA_ALPHA) && alpha == 0;
            pieces::Piece { id: h.0 as isize, rect: bounds_of(h), pid: process_of(h), root: root.0 as isize, titled,
                usable: IsWindowEnabled(h).as_bool(), tip: class_of(h).to_lowercase().contains("tooltip"), alone: titled && root == h && style & WS_MINIMIZEBOX.0 != 0 || matches!(class_of(h).as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd" | "NotifyIconOverflowWindow"),
                through: more & WS_EX_TRANSPARENT.0 != 0 || clear }
        }).filter(|p| p.rect.width > 0 && p.rect.height > 0).collect()
    }

    fn version(&self, app: &str) -> String {
        self.windows().into_iter().find(|(_, w, _)| w.app.eq_ignore_ascii_case(app)).and_then(|(_, w, _)| version_of(w.pid)).unwrap_or_default()
    }

    fn info_of(&self, window: isize) -> Option<WindowInfo> { Some(window_info(HWND(window as _))).filter(|w| !w.app.is_empty()) }
    fn windows(&self) -> Vec<(isize, WindowInfo, Rect)> {
        visible(|h| unsafe { GetWindowTextLengthW(h) > 0 && GetAncestor(h, GA_ROOTOWNER) == h }).into_iter().map(|h| (h.0 as isize, window_info(h), bounds_of(h))).collect()
    }

    fn placed(&self, window: isize) -> Option<Placed> {
        let hwnd = HWND(window as _);
        unsafe {
            IsWindowVisible(hwnd).as_bool().then(|| Placed { rect: bounds_of(hwnd), maximized: IsZoomed(hwnd).as_bool(), minimized: IsIconic(hwnd).as_bool(),
                resizable: GetWindowLongPtrW(hwnd, GWL_STYLE) as u32 & WS_THICKFRAME.0 != 0 })
        }
    }

    fn set_place(&mut self, window: isize, to: Rect, size: bool) -> Result<Rect, String> {
        let hwnd = HWND(window as _);
        let flags = SWP_NOZORDER | SWP_NOOWNERZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS | if size { SET_WINDOW_POS_FLAGS(0) } else { SWP_NOSIZE };
        let mut frame = RECT::default();
        unsafe {
            GetWindowRect(hwnd, &mut frame).map_err(|e| e.to_string())?;
            // `to` is what shows; the window also has invisible edges to resize it, wider on a larger scale.
            let (now, frame) = (bounds_of(hwnd), rect_of(frame));
            if now == to {
                return Ok(now);
            }
            SetWindowPos(hwnd, None, to.x - (now.x - frame.x), to.y - (now.y - frame.y), to.width + frame.width - now.width, to.height + frame.height - now.height, flags).map_err(|e| e.to_string())?;
        }
        // The window's own program does it, and may answer with another size: until nothing changes any more.
        let (mut last, mut same) = (bounds_of(hwnd), 0);
        for _ in 0..25 {
            std::thread::sleep(Duration::from_millis(12));
            let now = bounds_of(hwnd);
            same = if now == last { same + 1 } else { 0 };
            last = now;
            if now == to && same >= 1 || now != to && same >= 8 {
                break;
            }
        }
        Ok(last)
    }

    fn set_maximized(&mut self, window: isize, on: bool) -> Result<(), String> {
        let hwnd = HWND(window as _);
        unsafe {
            let front = GetForegroundWindow();
            // Not SW_RESTORE: that would also activate it.
            let _ = ShowWindowAsync(hwnd, if on { SW_MAXIMIZE } else { SW_SHOWNOACTIVATE });
            for _ in 0..25 {
                std::thread::sleep(Duration::from_millis(12));
                if IsZoomed(hwnd).as_bool() == on {
                    break;
                }
            }
            // Its program still draws and places it.
            std::thread::sleep(Duration::from_millis(40));
            if IsZoomed(hwnd).as_bool() != on {
                return Err("Windows did not change its size".into());
            }
            // Maximizing activates; the window that was in front stays there.
            if on && !front.0.is_null() && front != hwnd && GetForegroundWindow() == hwnd {
                let _ = self.raise(front.0 as isize);
            }
        }
        Ok(())
    }

    /// The pointer is exactly at `p` before a button is pressed there: rounding in Windows, or a pointer that is slow to
    /// arrive, must not press beside a small target. A larger distance is the user's hand and stays.
    fn settle(&mut self, p: Point) {
        for _ in 0..4 {
            let at = self.cursor();
            if at == p {
                return;
            }
            std::thread::sleep(Duration::from_millis(4));
        }
        let at = self.cursor();
        if (at.x - p.x).abs() <= 3 && (at.y - p.y).abs() <= 3 {
            unsafe {
                let _ = SetCursorPos(p.x, p.y);
            }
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
            let mut w = window_info(if !focus.0.is_null() && GetAncestor(focus, GA_ROOT) == front { focus } else { front });
            // A bar or a menu has no title: it is called by its program's window.
            if w.title.is_empty() {
                w.title = window_info(GetAncestor(front, GA_ROOTOWNER)).title;
            }
            w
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

    fn reads(&self) -> &crate::core::reads::Reads {
        &self.0
    }

    fn stops_reading(&self) {
        self.0.end();
        UIA.lock().unwrap_or_else(|e| e.into_inner()).take();
    }

    fn may_ask_front(&self) -> bool {
        self.0.may(&self.foreground(), || web(unsafe { GetForegroundWindow() }))
    }

    fn with_windows(&self) -> Vec<u32> {
        unsafe extern "system" fn each(hwnd: HWND, found: LPARAM) -> BOOL {
            let found = unsafe { &mut *(found.0 as *mut Vec<u32>) };
            // Also the app in a store app's frame.
            for pid in [process_of(hwnd), framed_app(hwnd)] {
                if pid != 0 && !found.contains(&pid) {
                    found.push(pid);
                }
            }
            BOOL(1)
        }
        let mut found: Vec<u32> = Vec::new();
        let _ = unsafe { EnumWindows(Some(each), LPARAM(&mut found as *mut Vec<u32> as isize)) };
        found
    }

    fn element_at(&self, p: Point) -> Option<Element> {
        let root = unsafe { GetAncestor(WindowFromPoint(POINT { x: p.x, y: p.y }), GA_ROOT) };
        if !self.0.may(&self.window_at(p), || web(root)) {
            return None;
        }
        let uia = uia()?;
        unsafe {
            let e = uia.ElementFromPoint(POINT { x: p.x, y: p.y }).ok()?;
            // The overlay is no part of what the agent sees.
            let own = e.CurrentProcessId().is_ok_and(|pid| pid as u32 == GetCurrentProcessId());
            (!own).then(|| current_element(&e))
        }
    }

    fn above(&self, p: Point) -> Vec<Element> {
        let root = unsafe { GetAncestor(WindowFromPoint(POINT { x: p.x, y: p.y }), GA_ROOT) };
        let mut all = Vec::new();
        if !self.0.may(&self.window_at(p), || web(root)) {
            return all;
        }
        let Some(uia) = uia() else { return all };
        unsafe {
            // The raw view leaves nothing out; the control view may.
            let Ok(up) = uia.RawViewWalker() else { return all };
            let mut at = uia.ElementFromPoint(POINT { x: p.x, y: p.y }).ok();
            while let Some(e) = at.take().filter(|_| all.len() < 12) {
                if e.CurrentProcessId().is_ok_and(|pid| pid as u32 == GetCurrentProcessId()) {
                    break;
                }
                let is = current_element(&e);
                let last = is.role == "window";
                all.push(is);
                at = if last { None } else { up.GetParentElement(&e).ok() };
            }
        }
        all
    }

    fn press_element(&mut self, at: Point, role: &str, name: &str, id: &str) -> Result<(), String> {
        let hwnd = unsafe { GetAncestor(WindowFromPoint(POINT { x: at.x, y: at.y }), GA_ROOT) };
        if !self.0.may(&self.window_at(at), || web(hwnd)) {
            return Err("this window is not asked".into());
        }
        let kind = (50000..50041).find(|k| role_name(*k) == role).ok_or("Windows knows no such kind")?;
        let uia = uia().ok_or("Windows has no UI Automation")?;
        let said = |e: windows::core::Error| e.message();
        unsafe {
            let root = uia.ElementFromHandle(hwnd).map_err(said)?;
            let (what, is) = if id.is_empty() { (UIA_NamePropertyId, name) } else { (UIA_AutomationIdPropertyId, id) };
            let mut which = uia.CreatePropertyCondition(what, &VARIANT::from(is)).map_err(said)?;
            // Known by its tip only (`name_or_tip`).
            if id.is_empty() { which = uia.CreateOrCondition(&which, &uia.CreatePropertyCondition(UIA_HelpTextPropertyId, &VARIANT::from(is)).map_err(said)?).map_err(said)?; }
            let both = uia.CreateAndCondition(&uia.CreatePropertyCondition(UIA_ControlTypePropertyId, &VARIANT::from(kind)).map_err(said)?, &which).map_err(said)?;
            let e = below(&uia, &root, &window_info(hwnd).app, &both).into_iter().next().ok_or("it is not in the window")?;
            if e.CurrentIsPassword().map_or(true, |p| p.as_bool()) || !e.CurrentIsEnabled().is_ok_and(|b| b.as_bool()) || e.CurrentIsOffscreen().is_ok_and(|b| b.as_bool()) {
                return Err("it cannot be used now".into());
            }
            if let Ok(i) = e.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId) {
                i.Invoke().map_err(said)
            } else if let Ok(i) = e.GetCurrentPatternAs::<IUIAutomationSelectionItemPattern>(UIA_SelectionItemPatternId) {
                i.Select().map_err(said)
            } else if let Ok(i) = e.GetCurrentPatternAs::<IUIAutomationTogglePattern>(UIA_TogglePatternId) {
                i.Toggle().map_err(said)
            } else if let Ok(i) = e.GetCurrentPatternAs::<IUIAutomationExpandCollapsePattern>(UIA_ExpandCollapsePatternId) {
                i.Expand().map_err(said)
            } else {
                Err("it has no way to be used by its name".into())
            }
        }
    }

    fn focused(&self) -> Option<Element> {
        // The focus is in the window in front, whichever program that is.
        if !self.may_ask_front() {
            return None;
        }
        let uia = uia()?;
        unsafe { uia.GetFocusedElement() }.ok().map(|e| current_element(&e))
    }

    fn field_text(&self) -> Option<String> {
        // The window of the self-test is PKM's own, which is not read otherwise.
        let test = crate::core::policy::TEST.load(Ordering::SeqCst);
        if !self.may_ask_front() && (test == 0 || process_of(unsafe { GetForegroundWindow() }) != test) {
            return None;
        }
        if let Some(said) = plain_field() {
            return said;
        }
        unsafe {
            let e = uia()?.GetFocusedElement().ok()?;
            if e.CurrentIsPassword().map_or(true, |p| p.as_bool()) {
                return None;
            }
            // An editor's text first: the value of a long one may be cut.
            let text = e.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId).ok().and_then(|p| p.DocumentRange().ok()?.GetText(200_000).ok()).map(|t| t.to_string());
            text.or_else(|| e.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId).ok()?.CurrentValue().ok().map(|v| v.to_string()))
        }
    }

    fn texts(&self) -> Option<Vec<crate::core::Text>> {
        let front = unsafe { GetAncestor(GetForegroundWindow(), GA_ROOT) };
        if !self.may_ask_front() || self.0.is_mute(&window_info(front)) {
            return None;
        }
        unsafe {
            let uia = uia()?;
            let kind = |k: UIA_CONTROLTYPE_ID| uia.CreatePropertyCondition(UIA_ControlTypePropertyId, &VARIANT::from(k.0)).ok();
            let both = uia.CreateOrCondition(&kind(UIA_DocumentControlTypeId)?, &kind(UIA_EditControlTypeId)?).ok()?;
            let all = below(&uia, &uia.ElementFromHandle(front).ok()?, &window_info(front).app, &both);
            const MOST: i32 = 200_000;
            const LOOKS: [UIA_TEXTATTRIBUTE_ID; 8] = [UIA_FontNameAttributeId, UIA_FontSizeAttributeId, UIA_FontWeightAttributeId, UIA_IsItalicAttributeId, UIA_ForegroundColorAttributeId, UIA_BackgroundColorAttributeId, UIA_UnderlineStyleAttributeId, UIA_HorizontalTextAlignmentAttributeId];
            Some(all.into_iter().take(60).filter(|e| !e.CurrentIsPassword().map_or(true, |p| p.as_bool()) && !e.CurrentIsOffscreen().map_or(false, |o| o.as_bool())).map(|e| {
                let range = e.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId).ok().and_then(|p| p.DocumentRange().ok());
                let text = range.as_ref().and_then(|r| r.GetText(MOST).ok()).map(|t| t.to_string()).or_else(|| e.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId).ok()?.CurrentValue().ok().map(|v| v.to_string()));
                // A text that is longer than that is not known to its end.
                let text = text.filter(|t| t.encode_utf16().count() < MOST as usize);
                // An attribute that differs within the text comes as an object, not as a value.
                let look = range.and_then(|r| LOOKS.iter().map(|a| r.GetAttributeValue(*a).ok().and_then(|v| said(&v))).collect::<Option<Vec<_>>>()).map(|v| v.join("|"));
                crate::core::Text { role: role_name(e.CurrentControlType().map(|t| t.0).unwrap_or(0)).into(), name: e.CurrentName().map(|n| n.to_string()).unwrap_or_default().chars().take(200).collect(), rect: e.CurrentBoundingRectangle().map(rect_of).unwrap_or_default(), text, look, fixed: e.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId).ok().and_then(|p| p.CurrentIsReadOnly().ok()).map(|r| r.as_bool()) }
            }).collect())
        }
    }

    fn text_runs(&self) -> Option<Vec<crate::core::Run>> {
        const MOST: usize = 2000;
        let front = unsafe { GetAncestor(GetForegroundWindow(), GA_ROOT) };
        if !self.may_ask_front() || self.0.is_mute(&window_info(front)) {
            return None;
        }
        unsafe {
            let uia = uia()?;
            let kind = |k: UIA_CONTROLTYPE_ID| uia.CreatePropertyCondition(UIA_ControlTypePropertyId, &VARIANT::from(k.0)).ok();
            let both = uia.CreateOrCondition(&kind(UIA_DocumentControlTypeId)?, &kind(UIA_EditControlTypeId)?).ok()?;
            let all = below(&uia, &uia.ElementFromHandle(front).ok()?, &window_info(front).app, &both);
            let area = |e: &IUIAutomationElement| e.CurrentBoundingRectangle().map_or(0, |r| (r.right - r.left) as i64 * (r.bottom - r.top) as i64);
            let e = all.into_iter().take(60).filter(|e| !e.CurrentIsPassword().map_or(true, |p| p.as_bool()) && !e.CurrentIsOffscreen().map_or(false, |o| o.as_bool())).max_by_key(area)?;
            let whole = e.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId).ok()?.DocumentRange().ok()?;
            let part = whole.Clone().ok()?;
            part.MoveEndpointByRange(TextPatternRangeEndpoint_End, &whole, TextPatternRangeEndpoint_Start).ok()?;
            let mut out: Vec<crate::core::Run> = Vec::new();
            while out.len() < MOST && part.MoveEndpointByUnit(TextPatternRangeEndpoint_End, TextUnit_Format, 1).ok()? > 0 {
                let is = |a| part.GetAttributeValue(a).ok().and_then(|v| said(&v));
                // StyleId: 70001 to 70009 are headings, 70015 and 70016 lists; a bullet is told on its own by some.
                let style = is(UIA_StyleIdAttributeId).and_then(|s| s.parse::<i32>().ok()).and_then(|n| match n { 70001..=70011 => Some("heading"), 70015 | 70016 => Some("item"), _ => None });
                let bullet = is(UIA_BulletStyleAttributeId).and_then(|s| s.parse::<i32>().ok()).is_some_and(|n| n > 0);
                out.push(crate::core::Run {
                    text: part.GetText(20_000).map(|t| t.to_string().replace('\r', "\n")).unwrap_or_default(),
                    size: is(UIA_FontSizeAttributeId).and_then(|s| s.parse().ok()),
                    bold: is(UIA_FontWeightAttributeId).and_then(|s| s.parse::<f64>().ok()).map(|w| w >= 600.0),
                    italic: is(UIA_IsItalicAttributeId).map(|s| matches!(s.to_lowercase().as_str(), "true" | "-1" | "1")),
                    style: style.or(bullet.then_some("item")).map(String::from),
                });
                part.MoveEndpointByRange(TextPatternRangeEndpoint_Start, &part, TextPatternRangeEndpoint_End).ok()?;
            }
            Some(out)
        }
    }

    fn ui_tree(&self, max_nodes: usize, depth: usize) -> Option<Vec<Node>> {
        // The same window is asked about and read, also when another one comes to the front meanwhile.
        let front = unsafe { GetForegroundWindow() };
        let front = unsafe { GetAncestor(front, GA_ROOT) };
        (self.may_ask_front() && front == unsafe { GetAncestor(GetForegroundWindow(), GA_ROOT) }).then(|| {
            let mut ids = pieces::read(&self.pieces(), front.0 as isize);
            if ids.is_empty() {
                ids.push(front.0 as isize);
            }
            // Its other windows are asked only when they are the task's, too.
            let mine = |id: &isize| *id == front.0 as isize || self.0.may(&window_info(HWND(*id as _)), || web(HWND(*id as _)));
            // Some programs put the picture into one window and the buttons into another of the same name behind it (eDrawings): that one is read, and the program
            // is not taken for one that never answers.
            static TWINS: Mutex<Vec<(isize, isize)>> = Mutex::new(Vec::new());
            let known = TWINS.lock().unwrap_or_else(|e| e.into_inner()).iter().find(|t| t.0 == front.0 as isize && unsafe { IsWindowVisible(HWND(t.1 as _)) }.as_bool()).map(|t| t.1);
            if let Some(id) = known { return tree(HWND(id as _), max_nodes, depth); }
            let all: Vec<isize> = ids.clone();
            let mut slow = Vec::new();
            let own = pieces::joined(ids.into_iter().filter(mine).map(|id| {
                let w = window_info(HWND(id as _));
                if self.0.is_mute(&w) {
                    return Vec::new();
                }
                let from = std::time::Instant::now();
                let nodes = tree(HWND(id as _), max_nodes, depth);
                slow.push((w, from.elapsed().as_millis() as u64, nodes.clone()));
                nodes
            }).collect(), max_nodes);
            if own.len() < 3 {
                let this = window_info(front);
                let twin = self.pieces().into_iter().find(|p| !all.contains(&p.id) && p.usable && !this.title.is_empty() && { let w = window_info(HWND(p.id as _)); w.pid == this.pid && w.title == this.title } && mine(&p.id));
                if let Some(nodes) = twin.map(|p| (p.id, tree(HWND(p.id as _), max_nodes, depth))).filter(|t| t.1.len() > 2) {
                    TWINS.lock().unwrap_or_else(|e| e.into_inner()).push((front.0 as isize, nodes.0));
                    return nodes.1;
                }
            }
            for (w, ms, nodes) in &slow { self.0.took(w, *ms, nodes); }
            own
        })
    }

    fn tree_in(&self, windows: &[isize], max_nodes: usize, depth: usize) -> Vec<Node> {
        let may = |id: &isize| self.0.may(&window_info(HWND(*id as _)), || web(HWND(*id as _)));
        pieces::joined(windows.iter().filter(|id| may(id)).map(|id| {
            let w = window_info(HWND(*id as _));
            if self.0.is_mute(&w) {
                return Vec::new();
            }
            let from = std::time::Instant::now();
            let nodes = tree(HWND(*id as _), max_nodes, depth);
            self.0.took(&w, from.elapsed().as_millis() as u64, &nodes);
            nodes
        }).collect(), max_nodes)
    }

    fn about(&self, pid: u32) -> Option<Value> {
        let mut a = about_program(pid)?;
        if let Some(id) = programs::id_of(pid) { a["id"] = json!(id); }
        Some(a)
    }
    fn kin(&self, file: &str, pid: u32) -> bool {
        let Some(shown) = about_program(pid) else { return false };
        let own = about_file(file).unwrap_or_default();
        let eq = |a: &Value, b: &Value| a.as_str().zip(b.as_str()).is_some_and(|(a, b)| !a.trim().is_empty() && a.trim().eq_ignore_ascii_case(b.trim()));
        if eq(&own["maker"], &shown["maker"]) && (eq(&own["product"], &shown["product"]) || eq(&own["says"], &shown["says"])) { return true; }
        // It unpacked it into the folder for such things, and started it itself.
        let temp = std::env::temp_dir().to_string_lossy().trim_end_matches('\\').to_lowercase();
        shown["path"].as_str().is_some_and(|p| p.to_lowercase().starts_with(&temp)) && parent(pid).and_then(about_program).is_some_and(|p| p["path"].as_str().is_some_and(|p| p.eq_ignore_ascii_case(file)))
    }
    fn about_file(&self, path: &str) -> Option<Value> { about_file(path) }
    fn programs(&self) -> Vec<crate::core::programs::Program> { programs::list() }
    fn program_icon(&self, id: &str) -> Option<Bgra> { programs::icon(id) }
    fn picture_file(&self) -> Box<dyn FnOnce() -> Option<String> + Send> { Box::new(programs::picture) }
    fn at_work(&self) -> bool {
        unsafe {
            let front = GetAncestor(GetForegroundWindow(), GA_ROOT);
            if IsHungAppWindow(front).as_bool() { return true; }
            let mut c = CURSORINFO { cbSize: std::mem::size_of::<CURSORINFO>() as u32, ..Default::default() };
            if GetCursorInfo(&mut c).is_err() || process_of(GetAncestor(WindowFromPoint(c.ptScreenPos), GA_ROOT)) != process_of(front) { return false; }
            [IDC_WAIT, IDC_APPSTARTING].into_iter().any(|i| LoadCursorW(None, i).is_ok_and(|w| w == c.hCursor))
        }
    }
    fn clips(&self) -> u64 { unsafe { GetClipboardSequenceNumber() as u64 } }
    fn clipboard_picture(&self) -> Option<Vec<u8>> {
        from_clipboard()
    }
    fn program_file(&self) -> Option<crate::core::programs::Program> { programs::file() }

    fn root_at(&self, p: Point) -> isize {
        unsafe {
            let at = POINT { x: p.x, y: p.y };
            let mut hwnd = WindowFromPoint(at);
            if process_of(hwnd) == GetCurrentProcessId() && GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TRANSPARENT.0 != 0 {
                hwnd = ChildWindowFromPointEx(GetDesktopWindow(), at, CWP_SKIPINVISIBLE | CWP_SKIPDISABLED | CWP_SKIPTRANSPARENT);
            }
            GetAncestor(hwnd, GA_ROOT).0 as isize
        }
    }

    fn letters(&mut self, k: Key) {
        let letter = match k { Key::Vk(v) => (0x30..=0x5A).contains(&v), Key::Char(c) => c.is_ascii_alphanumeric() };
        if letter && self.composes() {
            if let Some((ime, _, mode)) = input_method() {
                self.1 = Some((ime.0 as isize, mode));
                ask_ime(ime, IMC_SETCONVERSIONMODE, 0);
            }
        }
    }
    fn letters_end(&mut self) {
        if let Some((ime, mode)) = self.1.take() {
            ask_ime(HWND(ime as _), IMC_SETCONVERSIONMODE, mode);
        }
    }
    fn composes(&self) -> bool {
        // On, and set to its own language (IME_CMODE_NATIVE).
        input_method().is_some_and(|(_, on, mode)| on && mode & 1 != 0)
    }
    fn writes(&mut self, caps: Option<bool>, native: Option<bool>) -> (bool, Option<bool>) {
        let method = input_method();
        let was = (unsafe { GetKeyState(VK_CAPITAL.0 as i32) } & 1 != 0, method.map(|(_, on, mode)| on && mode & 1 != 0));
        if caps.is_some_and(|c| c != was.0) {
            key_event(Key::Vk(VK_CAPITAL.0), true);
            key_event(Key::Vk(VK_CAPITAL.0), false);
        }
        if let (Some(on), Some((ime, _, mode))) = (native, method) {
            if on {
                ask_ime(ime, IMC_SETOPENSTATUS, 1);
            }
            ask_ime(ime, IMC_SETCONVERSIONMODE, if on { mode | 1 } else { mode & !1 });
        }
        was
    }
    fn taken(&self, keys: &[Key]) -> bool {
        let (mut with, mut key) = (HOT_KEY_MODIFIERS(0), 0u32);
        for k in keys {
            match k {
                Key::Vk(keys::VK_CONTROL) => with |= MOD_CONTROL,
                Key::Vk(keys::VK_SHIFT) => with |= MOD_SHIFT,
                Key::Vk(keys::VK_MENU) => with |= MOD_ALT,
                Key::Vk(v) => key = *v as u32,
                Key::Char(_) => return false,
            }
        }
        unsafe {
            // Asked by trying to own it for a moment.
            let owned = RegisterHotKey(None, 0x504B, with, key);
            if owned.is_ok() {
                let _ = UnregisterHotKey(None, 0x504B);
            }
            owned.is_err_and(|e| e.code() == ERROR_HOTKEY_ALREADY_REGISTERED.to_hresult())
        }
    }

    fn in_menu(&self) -> bool {
        unsafe {
            let mut info = GUITHREADINFO { cbSize: std::mem::size_of::<GUITHREADINFO>() as u32, ..Default::default() };
            let thread = GetWindowThreadProcessId(GetForegroundWindow(), None);
            GetGUIThreadInfo(thread, &mut info).is_ok() && (info.flags & (GUI_INMENUMODE | GUI_POPUPMENUMODE)).0 != 0
        }
    }

    fn pressed(&self) -> Vec<String> {
        down().iter().map(|h| match h {
            Held::Key(k) => format!("{k:?}"),
            Held::Button(b) => format!("{b:?}"),
        }).collect()
    }

    fn by_name(&mut self, p: Point, text: Option<&str>) -> Result<Option<String>, String> {
        if !may(Sent::Name, 0) {
            return Err("not by its name in this task".into());
        }
        // It counts when it worked.
        named(p, text).inspect(|_| drop(may(Sent::Name, 1)))
    }

    fn quietly(&mut self, way: &str, window: isize, points: &[Point], at: Rect) -> Result<(), String> {
        let middle = POINT { x: at.x + at.width / 2, y: at.y + at.height / 2 };
        let element = || unsafe { uia().ok_or("Windows has no UI Automation")?.ElementFromPoint(middle).map_err(|e| e.message()) };
        match way {
            "pen" => contact(PT_PEN, points),
            "touch" => contact(PT_TOUCH, points),
            "messages" => {
                let hwnd = HWND(window as _);
                for (i, p) in points.iter().enumerate() {
                    let mut c = POINT { x: p.x, y: p.y };
                    unsafe {
                        let _ = ScreenToClient(hwnd, &mut c);
                        let place = LPARAM(((c.y as u16 as u32) << 16 | c.x as u16 as u32) as isize);
                        if i == 0 {
                            PostMessageW(Some(hwnd), WM_LBUTTONDOWN, WPARAM(1), place).map_err(|e| e.message())?;
                        }
                        PostMessageW(Some(hwnd), WM_MOUSEMOVE, WPARAM(1), place).map_err(|e| e.message())?;
                        if i + 1 == points.len() {
                            PostMessageW(Some(hwnd), WM_LBUTTONUP, WPARAM(0), place).map_err(|e| e.message())?;
                        }
                    }
                }
                Ok(())
            }
            "element" => unsafe { element()?.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId).and_then(|p| p.Invoke()).map_err(|e| e.message()) },
            "field" => unsafe { element()?.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId).and_then(|p| p.SetValue(&windows::core::BSTR::from(crate::core::hands::QUIET))).map_err(|e| e.message()) },
            _ => Err(format!("unknown way {way}")),
        }
    }

    fn fingers(&mut self, all: &[crate::core::fingers::Finger], each: u64, stop: &dyn Fn() -> bool) -> Result<crate::core::fingers::Sent, String> {
        let began = std::time::Instant::now();
        let device = unsafe { CreateSyntheticPointerDevice(PT_TOUCH, all.len() as u32, POINTER_FEEDBACK_NONE) }.map_err(|e| format!("Windows gives none: {}", e.message()))?;
        let mut down = Down { device, at: vec![None; all.len()] };
        let mut sent = crate::core::fingers::Sent { points: vec![0; all.len()], ..Default::default() };
        let on = POINTER_FLAG_INRANGE | POINTER_FLAG_INCONTACT;
        for k in 0..all.iter().map(|f| f.way.len()).max().unwrap_or(0) {
            if stop() { sent.stopped = true; break; }
            let next = began + Duration::from_millis(each * (k as u64 + 1));
            // Every finger that is down has to be in each message; one that would leave its window goes up where it was.
            let mut some = Vec::new();
            for (i, f) in all.iter().enumerate() {
                match (f.way.get(k), down.at[i]) {
                    (Some(p), was) if (k == 0 || was.is_some()) && self.root_at(*p) == f.home => {
                        some.push((i, *p, on | if k == 0 { POINTER_FLAG_DOWN } else { POINTER_FLAG_UPDATE }));
                        down.at[i] = Some(*p);
                        sent.points[i] = k + 1;
                    }
                    (_, Some(was)) => { some.push((i, was, POINTER_FLAG_UP)); down.at[i] = None; }
                    _ => {}
                }
            }
            down.send(&some)?;
            std::thread::sleep(next.saturating_duration_since(std::time::Instant::now()));
        }
        drop(down);
        sent.ms = began.elapsed().as_millis() as u64;
        Ok(sent)
    }

    fn move_to(&mut self, p: Point) {
        if !may(Sent::Move, 1) {
            return;
        }
        let metric = |i| unsafe { GetSystemMetrics(i) };
        let desk = Rect { x: metric(SM_XVIRTUALSCREEN), y: metric(SM_YVIRTUALSCREEN), width: metric(SM_CXVIRTUALSCREEN), height: metric(SM_CYVIRTUALSCREEN) };
        let (x, y) = screens::absolute(p, desk);
        send(&[mouse(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK, x, y, 0)]);
    }

    fn dash(&mut self, from: Point, to: Option<Point>) {
        if !may(Sent::Press, 1) || !may(Sent::Move, 1 + to.is_some() as usize) {
            return;
        }
        let metric = |i| unsafe { GetSystemMetrics(i) };
        let desk = Rect { x: metric(SM_XVIRTUALSCREEN), y: metric(SM_YVIRTUALSCREEN), width: metric(SM_CXVIRTUALSCREEN), height: metric(SM_CYVIRTUALSCREEN) };
        let go = |p: Point| { let (x, y) = screens::absolute(p, desk); mouse(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK, x, y, 0) };
        // A press and a release say where they are: nothing is lost when Windows merges the movements between.
        let all: Vec<INPUT> = [go(from), button_event(Button::Left, true)].into_iter().chain(to.map(go)).chain([button_event(Button::Left, false)]).collect();
        send(&all);
    }

    fn button(&mut self, b: Button, down: bool) {
        // Letting go is always right.
        if down && !may(Sent::Press, 1) {
            return;
        }
        held::note(Held::Button(b), down);
        send(&[button_event(b, down)]);
    }

    fn wheel(&mut self, dx: i32, dy: i32) {
        if !may(Sent::Wheel, 1) {
            return;
        }
        if dy != 0 {
            send(&[plain(mouse(MOUSEEVENTF_WHEEL, 0, 0, dy))]);
        }
        if dx != 0 {
            send(&[plain(mouse(MOUSEEVENTF_HWHEEL, 0, 0, dx))]);
        }
    }

    fn key(&mut self, k: Key, down: bool) -> Result<(), String> {
        if down && !may(Sent::Key, 1) {
            return Err("no keys in this task".into());
        }
        held::note(Held::Key(k), down);
        key_event(k, down);
        Ok(())
    }

    fn text(&mut self, text: &str) {
        if !may(Sent::Character, text.chars().count()) {
            return;
        }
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

    fn show_page(&mut self, windows: &[isize], page: &str, title: &str) -> Option<isize> {
        let uia = &uia()?;
        windows.iter().copied().find(|w| {
            let shows = |found: &(Vec<IUIAutomationElement>, Vec<IUIAutomationElement>)| found.0.iter().any(|e| text_of(e).is_some_and(|v| crate::core::open::same_page(&v, page)));
            let Some(parts) = browser_parts(uia, HWND(*w as _)) else { return false };
            if shows(&parts) {
                return true;
            }
            // Which address another tab has is not known without going there; its name is, if PKM opened it before.
            let selection = |e: &IUIAutomationElement| unsafe { e.GetCurrentPatternAs::<IUIAutomationSelectionItemPattern>(UIA_SelectionItemPatternId) }.ok();
            let named: Vec<&IUIAutomationElement> = parts.1.iter().filter(|e| !title.is_empty() && unsafe { e.CurrentName() }.is_ok_and(|n| n.to_string().starts_with(title))).collect();
            let (&[tab], Some(before)) = (named.as_slice(), parts.1.iter().find(|e| selection(e).is_some_and(|s| unsafe { s.CurrentIsSelected() }.is_ok_and(|b| b.as_bool())))) else { return false };
            if selection(tab).is_none_or(|s| unsafe { s.Select() }.is_err()) {
                return false;
            }
            for _ in 0..10 {
                std::thread::sleep(Duration::from_millis(80));
                if shows(&parts) {
                    return true;
                }
            }
            // Another page by now: back to the tab that was there.
            let _ = selection(before).map(|s| unsafe { s.Select() });
            false
        })
    }

    fn small_windows(&self, pid: u32) -> Vec<isize> {
        unsafe extern "system" fn each(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let _ = report::guard(|| unsafe {
                let (pid, found) = &mut *(lparam.0 as *mut (u32, Vec<isize>));
                if process_of(hwnd) == *pid && IsWindowVisible(hwnd).as_bool() && IsIconic(hwnd).as_bool() && GetWindowTextLengthW(hwnd) > 0 {
                    found.push(hwnd.0 as isize);
                }
            });
            BOOL(1)
        }
        let mut search = (pid, Vec::new());
        unsafe {
            let _ = EnumWindows(Some(each), LPARAM(&mut search as *mut (u32, Vec<isize>) as isize));
        }
        search.1
    }

    fn minimized(&self) -> Vec<(isize, WindowInfo)> {
        self.with_windows().into_iter().flat_map(|pid| self.small_windows(pid)).map(|id| (id, window_info(HWND(id as _)))).collect()
    }

    fn page_area(&self, window: isize) -> Option<Rect> {
        // Of all tabs only the one in front has a visible one.
        unsafe extern "system" fn each(h: HWND, into: LPARAM) -> BOOL {
            let mut class = [0u16; 64];
            unsafe {
                let n = GetClassNameW(h, &mut class) as usize;
                let mut r = RECT::default();
                if IsWindowVisible(h).as_bool() && String::from_utf16_lossy(&class[..n]) == "Chrome_RenderWidgetHostHWND" && GetWindowRect(h, &mut r).is_ok() {
                    let (r, best) = (rect_of(r), &mut *(into.0 as *mut Option<Rect>));
                    if best.is_none_or(|b| (b.width as i64 * b.height as i64) < r.width as i64 * r.height as i64) {
                        *best = Some(r);
                    }
                }
            }
            true.into()
        }
        let mut best: Option<Rect> = None;
        unsafe {
            let _ = EnumChildWindows(Some(HWND(window as _)), Some(each), LPARAM(&mut best as *mut _ as isize));
        }
        best.filter(|r| r.width > 0 && r.height > 0)
    }

    fn put_above(&mut self, window: isize) {
        let hwnd = HWND(window as _);
        unsafe {
            if IsIconic(hwnd).as_bool() {
                let _ = ShowWindowAsync(hwnd, SW_SHOWNOACTIVATE);
            }
            // Among the ordinary windows on top, without the focus. Twice: Windows leaves a window of another program where it is
            // unless it was above all for a moment.
            for z in [HWND_TOPMOST, HWND_NOTOPMOST] {
                let _ = SetWindowPos(hwnd, Some(z), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
            }
        }
    }

    fn put_behind(&mut self, window: isize) {
        unsafe {
            let front = GetAncestor(GetForegroundWindow(), GA_ROOT);
            if !front.0.is_null() && front.0 as isize != window {
                let _ = SetWindowPos(HWND(window as _), Some(front), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
            }
        }
    }

    fn close_folder(&mut self, window: isize) -> Result<(), String> {
        let hwnd = HWND(window as _);
        // The number may belong to another window by now.
        if !crate::core::folders::is_folder(&window_info(hwnd)) {
            return Err("no folder window".into());
        }
        unsafe { PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0)) }.map_err(|e| e.to_string())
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
            // It does nothing in any program, so it is no key of a task whose way is given.
            const NO_KEY: u16 = 0xE8;
            let (down, up) = (KEYBD_EVENT_FLAGS(0), KEYEVENTF_KEYUP);
            send(&[keyboard(keys::VK_MENU, 0, down), keyboard(NO_KEY, 0, down), keyboard(NO_KEY, 0, up), keyboard(keys::VK_MENU, 0, up)]);
            if !SetForegroundWindow(hwnd).as_bool() {
                return Err(format!("Windows did not let PKM bring {} to the front", window_info(hwnd).title));
            }
        }
        Ok(())
    }

    fn start(&mut self, file: &str, argument: Option<&str>) -> Result<(), String> {
        let (file, argument) = (HSTRING::from(file), argument.map(HSTRING::from));
        com();
        let mut info = SHELLEXECUTEINFOW { cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32, fMask: SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI, lpVerb: w!("open"),
            lpFile: PCWSTR(file.as_ptr()), lpParameters: argument.as_ref().map_or(PCWSTR::null(), |a| PCWSTR(a.as_ptr())), nShow: SW_SHOWNORMAL.0, ..Default::default() };
        unsafe {
            // The program may bring its own window to the front.
            let _ = AllowSetForegroundWindow(u32::MAX);
            if by_the_desktop(&file, argument.as_ref()).is_ok() { return Ok(()) }
            ShellExecuteExW(&mut info).map_err(|e| format!("Windows did not open it: {}", e.message()))
        }
    }
}

/// Opened by the Windows desktop, as with his own double click. What this helper starts itself belongs to PKM (its job) and is ended together with it: then
/// FreeCAD was gone at the end of every task, with all that was not saved.
unsafe fn by_the_desktop(file: &HSTRING, argument: Option<&HSTRING>) -> windows::core::Result<()> {
    use windows::core::{Interface, BSTR};
    let windows: IShellWindows = CoCreateInstance(&ShellWindows, None, CLSCTX_ALL)?;
    let mut hwnd = 0;
    let desktop = windows.FindWindowSW(&VARIANT::from(0i32), &VARIANT::default(), SWC_DESKTOP, &mut hwnd, SWFO_NEEDDISPATCH)?;
    let browser: IShellBrowser = desktop.cast::<IServiceProvider>()?.QueryService(&SID_STopLevelBrowser)?;
    let back: IDispatch = browser.QueryActiveShellView()?.GetItemObject(SVGIO_BACKGROUND)?;
    let shell: IShellDispatch2 = back.cast::<IShellFolderViewDual>()?.Application()?.cast()?;
    let text = |t: &str| VARIANT::from(BSTR::from(t));
    shell.ShellExecute(&BSTR::from(file.to_string().as_str()), &argument.map_or_else(VARIANT::default, |a| text(&a.to_string())), &VARIANT::default(), &text("open"), &VARIANT::from(SW_SHOWNORMAL.0))
}

// ---- overlay ---------------------------------------------------------------------------------------------------------

type Done = Result<(), String>;

/// Work for the UI thread. All but `Do` answer: whether it worked, or what was asked.
enum Job {
    /// The frame around what the user shows (win/show.rs): its windows are this thread's, too.
    Run(Box<dyn FnOnce() + Send>),
    Do(Cmd),
    Show(Value, Sender<Done>),
    Panel(Value, Sender<Done>),
    Check(Value, Sender<Done>),
    MakeWay(Vec<Point>, Sender<()>),
    /// PKM's pointer goes there; the ms it takes.
    Point(Point, Option<u64>, Sender<u64>),
    /// Take the whole overlay off the screen, or put it back.
    Hide(bool, Sender<Done>),
    /// Its id, title and text; none: it goes.
    Notify(Option<(String, String, String)>, Sender<Done>),
    /// Where the list is, as Windows says it.
    Where(Sender<Value>),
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
    fn make_way(&self, targets: &[Point]) {
        let _ = self.ask(|reply| Job::MakeWay(targets.to_vec(), reply));
    }
    fn back(&self) {
        let _ = self.push(Job::Do(Cmd::Back));
    }
    fn opening(&self, on: bool) {
        let _ = self.push(Job::Do(Cmd::Opening(on)));
    }
    fn page(&self, at: Option<Rect>) {
        let _ = self.push(Job::Do(Cmd::Page(at)));
    }
    fn listed(&self) -> Value {
        self.ask(Job::Where).unwrap_or_else(|e| json!({ "shown": false, "why": e }))
    }
    fn picture(&self, picture: Option<crate::core::ink::Picture>) -> Result<(), String> {
        self.push(Job::Do(Cmd::Picture(picture.map(Arc::new))))
    }
    fn quiet(&self, on: bool) {
        let _ = self.push(Job::Do(Cmd::Quiet(on)));
    }
    fn held(&self) -> bool {
        HELD.load(Ordering::SeqCst)
    }
    fn places(&self, kept: &Value) {
        let _ = self.push(Job::Do(Cmd::Places(kept.clone())));
    }
    fn card(&self, card: &Value) -> Result<(), String> {
        self.ask(|reply| Job::Show(card.clone(), reply))?
    }
    fn check(&self, card: &Value) -> Result<(), String> {
        self.ask(|reply| Job::Check(card.clone(), reply))?
    }
    fn deadline(&self, id: &str, at: Option<u64>) {
        let _ = self.push(Job::Do(Cmd::Deadline(id.into(), at)));
    }
    fn hide_card(&self, id: &str) {
        let _ = self.push(Job::Do(Cmd::HideCard(id.into())));
    }
    fn screens(&self, _monitors: &[Monitor], agent: &str, _pointer: Point) {
        // The UI thread reads the screens and the pointer itself, whenever it draws.
        *lock(&AGENT) = agent.to_string();
        let _ = self.push(Job::Do(Cmd::Screen));
    }
    fn point(&self, p: Option<Point>, most: Option<u64>) -> u64 {
        match p {
            Some(p) => self.ask(|reply| Job::Point(p, most, reply)).unwrap_or(0),
            None => {
                let _ = self.push(Job::Do(Cmd::NoPointer));
                0
            }
        }
    }
    fn act(&self, act: Act, ms: u64) {
        let _ = self.push(Job::Do(Cmd::Act(act, ms)));
    }
    fn drag(&self, p: Point) {
        let _ = self.push(Job::Do(Cmd::Drag(p)));
    }
    fn target(&self, r: Option<Rect>) {
        let _ = self.push(Job::Do(Cmd::Target(r)));
    }
    fn notify(&self, note: Option<(&str, &str, &str)>) -> Result<(), String> {
        self.ask(|reply| Job::Notify(note.map(|(id, title, text)| (id.into(), title.into(), text.into())), reply))?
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
/// Whether the pointer is on a card or the task list now.
pub fn pointer_on_own() -> bool {
    let mut p = POINT::default();
    let at = unsafe { GetCursorPos(&mut p) }.is_ok();
    HELD.load(Ordering::SeqCst) || at && lock(&HITS).iter().any(|r| r.contains(Point { x: p.x, y: p.y }))
}

static HITS: Mutex<Vec<Rect>> = Mutex::new(Vec::new());
/// The windows that belong on the screen, also while they are hidden for a screen image.
static WANTED: [AtomicBool; Win::COUNT] = [const { AtomicBool::new(false) }; Win::COUNT];
static HIDDEN: AtomicBool = AtomicBool::new(false);
/// Keeps the overlay out of PKM's own pictures, and only out of those.
static CURTAIN: OnceLock<OverlayCurtain> = OnceLock::new();
/// The name of the screen the agent works on; empty: none yet.
static AGENT: Mutex<String> = Mutex::new(String::new());
/// The user drags the task list or a card.
static HELD: AtomicBool = AtomicBool::new(false);
/// Runs it on the thread of PKM's own windows.
fn on_ui(f: impl FnOnce() + Send + 'static) -> Result<(), String> {
    CURTAIN.get().ok_or("PKM's windows are not there")?.overlay.push(Job::Run(Box::new(f)))
}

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

/// Why nobody can see a window of ours that should be there; none: it is on the screen and in front.
fn unseen_why(h: HWND, clicks: bool) -> Option<String> {
    unsafe {
        if h.0.is_null() || !IsWindowVisible(h).as_bool() {
            return Some("its window is not shown".into());
        }
        let mut cloaked = 0u32;
        let _ = DwmGetWindowAttribute(h, DWMWA_CLOAKED, &mut cloaked as *mut _ as _, 4);
        if cloaked != 0 {
            return Some("it is on another virtual desktop".into());
        }
        let mut r = RECT::default();
        let _ = GetWindowRect(h, &mut r);
        let r = rect_of(r);
        if !monitors().iter().any(|m| m.bounds.contains(r.center())) {
            return Some(format!("it is outside of the screens, at {},{}", r.x, r.y));
        }
        // It takes clicks, so the window at its middle is this one, or one that covers it.
        let c = r.center();
        let over = WindowFromPoint(POINT { x: c.x, y: c.y });
        (clicks && over != h && process_of(over) != GetCurrentProcessId()).then(|| format!("a window of {} covers it", process_info(process_of(over)).0))
    }
}

/// Our windows come along to the virtual desktop the user is on.
fn to_this_desktop() {
    unsafe {
        com();
        let Ok(desktops) = CoCreateInstance::<_, IVirtualDesktopManager>(&VirtualDesktopManager, None, CLSCTX_INPROC_SERVER) else { return };
        let Ok(id) = desktops.GetWindowDesktopId(GetForegroundWindow()) else { return };
        for w in WINDOWS.iter().map(|w| HWND(w.load(Ordering::SeqCst) as _)).filter(|w| !w.0.is_null()) {
            let _ = desktops.MoveWindowToDesktop(w, &id);
        }
    }
}

/// Where the list is, checked with Windows; what hides it is put right once.
fn where_is() -> Value {
    let look = || view(|v| crate::listed(&v.whereabouts())).unwrap_or_else(|| json!({ "shown": false, "why": "the overlay is busy" }));
    let mut out = look();
    if out["shown"] != true {
        return out;
    }
    let float = out["look"] == "float";
    let win = hwnd(if float { Win::Strip } else { Win::Panel });
    if unseen_why(win, !float).is_some() {
        to_this_desktop();
        tell(apply(Cmd::Screen));
        unsafe {
            let _ = SetWindowPos(win, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
        out = look();
    }
    if let Some(why) = unseen_why(win, !float) {
        (out["shown"], out["why"]) = (json!(false), json!(why));
    }
    out
}

/// The screens now, which is the agent's, and which one the user looks at.
fn scene() -> Scene {
    let mut p = POINT::default();
    let pointer = unsafe { GetCursorPos(&mut p) }.is_ok().then_some(Point { x: p.x, y: p.y });
    Scene::of(&monitors(), &lock(&AGENT), pointer)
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
                Op::Place(Win::Say, r) => say::goes(hwnd(Win::Say), r, reveal(Win::Say)),
                Op::Place(w, r) => drop(SetWindowPos(hwnd(w), Some(HWND_TOPMOST), r.x, r.y, r.width, r.height, reveal(w))),
                Op::Move(w, p) => drop(SetWindowPos(hwnd(w), None, p.x, p.y, 0, 0, SWP_NOACTIVATE | SWP_NOSIZE | SWP_NOZORDER)),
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
    let ((ops, result), hits, held) = view(|v| (f(v), v.hits(), v.is_held())).ok_or("the overlay is busy")?;
    *lock(&HITS) = hits;
    HELD.store(held, Ordering::SeqCst);
    carry_out(&ops).map(|()| result)
}

fn apply(cmd: Cmd) -> Done {
    let scene = scene();
    change(|v| (v.apply(cmd, scene, now_ms()), ()))
}

/// The times and distances by which Windows itself tells one click from two, and a click from a drag, as the user set them.
pub fn mouse_times() -> serde_json::Value {
    let (mut hover, size) = (400u32, |i| unsafe { GetSystemMetrics(i) });
    let _ = unsafe { SystemParametersInfoW(SPI_GETMOUSEHOVERTIME, 0, Some(&mut hover as *mut _ as _), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0)) };
    serde_json::json!({ "doubleMs": unsafe { GetDoubleClickTime() }, "double": [size(SM_CXDOUBLECLK), size(SM_CYDOUBLECLK)], "drag": [size(SM_CXDRAG), size(SM_CYDRAG)], "hoverMs": hover })
}

/// Whether the user lets Windows animate.
fn motion() -> bool {
    let mut on = BOOL(1);
    let asked = unsafe { SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, Some(&mut on as *mut _ as _), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0)) };
    asked.is_err() || on.as_bool()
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

/// How the overlay stays out of PKM's pictures (core/unseen.rs says when).
struct OverlayCurtain {
    overlay: WinOverlay,
    /// Windows 10 before version 2004, and Wine: windows cannot be left out, only hidden.
    never: bool,
}

impl OverlayCurtain {
    fn all(affinity: WINDOW_DISPLAY_AFFINITY) -> Result<(), String> {
        let mut done = Ok(());
        for w in (0..Win::COUNT).filter_map(Win::at) {
            unsafe {
                let set = SetWindowDisplayAffinity(hwnd(w), affinity).map_err(|e| e.to_string());
                // Asked back: a window that only seems to agree would be in the picture.
                let mut now = 0u32;
                let is = GetWindowDisplayAffinity(hwnd(w), &mut now).is_ok() && now == affinity.0;
                done = done.and(set).and(if is { Ok(()) } else { Err(format!("Windows did not change {w:?}")) });
            }
        }
        done
    }
}

impl Curtain for OverlayCurtain {
    fn exclude(&self) -> Result<(), String> {
        if self.never { Err("this Windows cannot leave windows out of pictures".into()) } else { OverlayCurtain::all(WDA_EXCLUDEFROMCAPTURE) }
    }
    fn include(&self) {
        if !self.never {
            tell(OverlayCurtain::all(WDA_NONE));
        }
    }
    fn hide(&self) -> Result<(), String> {
        self.overlay.ask(|reply| Job::Hide(true, reply))?
    }
    fn show(&self) {
        let _ = self.overlay.push(Job::Hide(false, channel().0));
    }
    fn drawn(&self) {
        // The change takes part in the next frame, which is there after the one that is being made.
        unsafe {
            let _ = DwmFlush();
            let _ = DwmFlush();
        }
        if self.never {
            std::thread::sleep(Duration::from_millis(40));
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

/// A notification of Windows over the list takes every click that is meant for it, and nothing of ours can be above it: the list makes room.
fn told_over() {
    let Some((ours, was)) = view(|v| (v.hits(), v.under())) else { return };
    let over = ours.first().and_then(|r| [(2, 2), (1, 1), (3, 1), (1, 3), (3, 3)].iter().find_map(|(x, y)| unsafe {
        let h = GetAncestor(WindowFromPoint(POINT { x: r.x + r.width * x / 4, y: r.y + r.height * y / 4 }), GA_ROOT);
        (class_of(h) == "Windows.UI.Core.CoreWindow" && process_of(h) != GetCurrentProcessId()).then(|| bounds_of(h)).filter(|o| o.width * 2 < GetSystemMetrics(SM_CXSCREEN))
    }));
    // Where it was it may still be: then the list does not go back under it.
    let still = was.filter(|w| unsafe { let h = GetAncestor(WindowFromPoint(POINT { x: w.x + w.width / 2, y: w.y + w.height / 2 }), GA_ROOT); class_of(h) == "Windows.UI.Core.CoreWindow" && process_of(h) != GetCurrentProcessId() });
    let now = over.or(still);
    if now != was { tell(apply(Cmd::Under(now))); }
}

fn show_panel(content: Value) -> Done {
    apply(Cmd::Panel(content))?;
    told_over();
    let there = HIDDEN.load(Ordering::SeqCst) || unsafe { IsWindowVisible(hwnd(Win::Panel)).as_bool() || IsWindowVisible(hwnd(Win::Strip)).as_bool() };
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
        let ops = probe.apply(Cmd::Card(card), scene(), now_ms());
        let Some(&Op::Place(_, r)) = ops.first() else { return Err("the screen has no room for the card".into()) };
        let steps = probe.paint(Win::Card, r.width, r.height, now_ms());
        let scale = probe.screen_of(Win::Card).scale;
        let screen = GetDC(None);
        let mem = CreateCompatibleDC(Some(screen));
        let bmp = CreateCompatibleBitmap(screen, r.width, r.height);
        let old = SelectObject(mem, bmp.into());
        draw(mem, &steps, scale);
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
                Draw::Logo(r, icon) => {
                    let side = r.width.max(1);
                    let c = crate::core::overlay::DARK;
                    // COLORREF is red first, a bitmap blue first.
                    let data = crate::core::icons::on(icon, side, [(c >> 16) as u8, (c >> 8) as u8, c as u8]);
                    let info = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32, biWidth: side, biHeight: -side, biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() }, ..Default::default() };
                    SetDIBitsToDevice(hdc, r.x, r.y, side as u32, side as u32, 0, 0, 0, side as u32, data.as_ptr() as _, &info, DIB_RGB_COLORS);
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
        let (steps, scale) = view(|v| (v.paint(win, width, height, now_ms()), v.screen_of(win).scale)).unwrap_or((Vec::new(), 1.0));
        // In memory first: a card that is redrawn while it is dragged or counts down must not flicker. The frames have
        // nothing to draw: an empty sheet would cover their colour (WM_ERASEBKGND) with black.
        if let Some(sheet) = (!steps.is_empty()).then(|| Sheet::new(width, height)).flatten() {
            draw(sheet.dc, &steps, scale);
            unsafe {
                let _ = BitBlt(on.2, 0, 0, width, height, Some(sheet.dc), 0, 0, SRCCOPY);
            }
        } else {
            draw(on.2, &steps, scale);
        }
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

/// Whether the user did this with their own hand on a window of ours.
fn by_hand() -> bool {
    let tagged = unsafe { GetMessageExtraInfo() }.0 as usize == TAG;
    let source = source();
    let since_button = now_ms().saturating_sub(LAST_PHYSICAL_BUTTON.load(Ordering::SeqCst));
    if source != Source::default() {
        // That button event was this click's: it does not vouch for a message posted after it.
        LAST_PHYSICAL_BUTTON.store(0, Ordering::SeqCst);
    }
    physical_click(tagged, source, since_button)
}

/// What is at a place of one of our windows.
fn part(hwnd: HWND, at: Point) -> Option<(Win, String, String)> {
    let win = win_of(hwnd)?;
    view(|v| v.click(win, at)).flatten().map(|(card, id)| (win, card, id))
}

fn place_of_message(lparam: LPARAM) -> Point {
    Point { x: (lparam.0 & 0xFFFF) as i16 as i32, y: ((lparam.0 >> 16) & 0xFFFF) as i16 as i32 }
}

fn on_desktop(hwnd: HWND, at: Point) -> Point {
    let mut p = POINT { x: at.x, y: at.y };
    unsafe {
        let _ = ClientToScreen(hwnd, &mut p);
    }
    Point { x: p.x, y: p.y }
}

/// The task list was dragged, opened or scrolled: that is no takeover, and PKM keeps its place.
fn list_used(moved: bool) {
    let Some(shared) = SHARED.get() else { return };
    if moved {
        if let Some(place) = view(|v| v.place_value()) {
            shared.list_placed(place);
        }
    }
    shared.list_touched();
}

/// A button of ours was pressed and let go.
fn clicked(hwnd: HWND, at: Point) {
    if !by_hand() {
        return;
    }
    let (Some((_, card, id)), Some(shared)) = (part(hwnd, at), SHARED.get()) else { return };
    match id.as_str() {
        "drag" | "list" => {}
        "fold" => {
            tell(apply(Cmd::Fold));
            list_used(true);
        }
        "veil" => {
            tell(apply(Cmd::Veil));
            list_used(true);
        }
        "goal" => tell(apply(Cmd::Goal)),
        "list:up" | "list:down" => {
            tell(apply(Cmd::Wheel(Win::Panel, if id == "list:up" { -3 } else { 3 })));
            list_used(false);
        }
        "copy" => {
            let text = view(|v| v.copy_text()).unwrap_or_default();
            match copy(hwnd, &text) {
                Ok(()) => tell(apply(Cmd::Copied)),
                Err(e) => tell(Err(format!("copying: {e}"))),
            }
        }
        _ if id.starts_with("option:") || id.starts_with("scroll:") => tell(apply(Cmd::Pick(id))),
        _ => shared.overlay_click(&card, &id, view(|v| v.options()).unwrap_or_default()),
    }
}

/// Into the clipboard, after the user clicked *Copy*. PKM uses the clipboard for nothing else.
fn copy(hwnd: HWND, text: &str) -> Result<(), String> {
    // 13: CF_UNICODETEXT.
    to_clipboard(Some(hwnd), 13, &text.encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect::<Vec<u8>>())
}
/// The picture that was copied last, after the user clicked that it shall be taken from there.
fn from_clipboard() -> Option<Vec<u8>> {
    use windows::Win32::System::DataExchange::GetClipboardData;
    use windows::Win32::System::Memory::GlobalSize;
    unsafe {
        OpenClipboard(None).ok()?;
        // 8: CF_DIB; Windows makes one of whatever picture is there.
        let got = GetClipboardData(8).ok().and_then(|h| {
            let memory = windows::Win32::Foundation::HGLOBAL(h.0);
            let (from, n) = (GlobalLock(memory) as *const u8, GlobalSize(memory));
            let bytes = (!from.is_null() && n < 500_000_000).then(|| std::slice::from_raw_parts(from, n).to_vec());
            let _ = GlobalUnlock(memory);
            bytes
        });
        let _ = CloseClipboard();
        got
    }
}
fn to_clipboard(hwnd: Option<HWND>, format: u32, bytes: &[u8]) -> Result<(), String> {
    unsafe {
        OpenClipboard(hwnd).map_err(|e| e.to_string())?;
        let done = (|| {
            EmptyClipboard()?;
            let memory = GlobalAlloc(GMEM_MOVEABLE, bytes.len())?;
            let to = GlobalLock(memory) as *mut u8;
            if to.is_null() {
                return Err(windows::core::Error::from_thread());
            }
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), to, bytes.len());
            let _ = GlobalUnlock(memory);
            // The memory is the clipboard's now.
            SetClipboardData(format, Some(HANDLE(memory.0))).map(|_| ())
        })();
        let _ = CloseClipboard();
        done.map_err(|e: windows::core::Error| e.to_string())
    }
}

fn raw_input(lparam: LPARAM) {
    let Some(shared) = SHARED.get() else { return };
    // How long it waited until this thread took it.
    let waited = unsafe { GetTickCount().wrapping_sub(GetMessageTime() as u32) };
    HAPPENED.store(now_ms().saturating_sub(if waited < 10_000 { waited as u64 } else { 0 }), Ordering::SeqCst);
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
            let ours = m.ulExtraInformation as usize == TAG || !named && m.ulExtraInformation == 0 && SENT.lock().unwrap_or_else(|e| e.into_inner()).came(m.Anonymous.Anonymous.usButtonFlags as u32, now_ms());
            let from = InputFrom::raw(named, ours, source());
            if from == InputFrom::Ours {
                return;
            }
            let flags = m.Anonymous.Anonymous.usButtonFlags as u32;
            let mut p = POINT::default();
            let _ = GetCursorPos(&mut p);
            let over = shared.overlay.hit(Point { x: p.x, y: p.y }) || shared.overlay.held();
            let window = || Some(GetAncestor(WindowFromPoint(p), GA_ROOT).0 as isize);
            if from == InputFrom::Device && over && flags & 0x03FF != 0 {
                LAST_PHYSICAL_BUTTON.store(now_ms(), Ordering::SeqCst);
            }
            if m.lLastX != 0 || m.lLastY != 0 {
                shared.physical_move(m.lLastX, m.lLastY, over, from);
            }
            // Each button has a bit for down and one for up.
            if flags & 0x0155 != 0 {
                shared.physical_press(window(), over, from);
            }
            if flags & 0x02AA != 0 {
                shared.physical_release();
            }
            if flags & (RI_MOUSE_WHEEL as u32 | RI_MOUSE_HWHEEL as u32) != 0 {
                shared.physical_wheel(window(), over, from);
            }
            // Drawing comes after stopping.
            tell(change(|v| (v.pointed(Point { x: p.x, y: p.y }), ())));
        } else if raw.header.dwType == RIM_TYPEKEYBOARD.0 {
            let k = raw.data.keyboard;
            let from = InputFrom::raw(named, k.ExtraInformation as usize == TAG, source());
            if from == InputFrom::Ours || k.Flags as u32 & RI_KEY_BREAK as u32 != 0 {
                return;
            }
            let down = |vk: u16| GetAsyncKeyState(vk as i32) as u16 & 0x8000 != 0;
            shared.physical_key(k.VKey, down(keys::VK_CONTROL), down(keys::VK_MENU), Some(GetForegroundWindow().0 as isize), from);
        }
        shown(shared, raw);
    }
}

/// For what the user shows PKM (core/show.rs); nothing while he shows nothing. The last thing: what stops PKM comes before it.
unsafe fn shown(shared: &Shared, raw: &RAWINPUT) {
    use crate::core::show::Got;
    if !shared.show.on.load(Ordering::SeqCst) {
        return;
    }
    unsafe {
        if raw.header.dwType == RIM_TYPEMOUSE.0 {
            let m = raw.data.mouse;
            let flags = m.Anonymous.Anonymous.usButtonFlags as u32;
            let mut p = POINT::default();
            let _ = GetCursorPos(&mut p);
            let p = Point { x: p.x, y: p.y };
            if m.lLastX != 0 || m.lLastY != 0 {
                crate::show::input(shared, Got::Moved(p));
            }
            for (bit, b, down) in [(1, Button::Left, true), (2, Button::Left, false), (4, Button::Right, true), (8, Button::Right, false), (16, Button::Middle, true), (32, Button::Middle, false)] {
                if flags & bit != 0 {
                    // Whoever swapped the buttons presses the right one for the left.
                    let b = match b { Button::Left if GetSystemMetrics(SM_SWAPBUTTON) != 0 => Button::Right, Button::Right if GetSystemMetrics(SM_SWAPBUTTON) != 0 => Button::Left, b => b };
                    crate::show::input(shared, if down { Got::Down(b, p) } else { Got::Up(b, p) });
                }
            }
            if flags & (RI_MOUSE_WHEEL as u32 | RI_MOUSE_HWHEEL as u32) != 0 {
                crate::show::input(shared, Got::Wheel(p));
            }
        } else if raw.header.dwType == RIM_TYPEKEYBOARD.0 {
            let down = |vk: u16| GetAsyncKeyState(vk as i32) as u16 & 0x8000 != 0;
            crate::show::input(shared, Got::Key { vk: raw.data.keyboard.VKey, ctrl: down(keys::VK_CONTROL), alt: down(keys::VK_MENU), shift: down(keys::VK_SHIFT), win: down(keys::VK_LWIN) || down(0x5C) });
        }
    }
}

/// What a program says of itself in its file: `{exe, product, version, maker}`.
/// Who started this process.
fn parent(pid: u32) -> Option<u32> {
    use windows::Win32::System::Diagnostics::ToolHelp::*;
    unsafe {
        let all = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0).ok()?;
        let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut found = None;
        let mut more = Process32FirstW(all, &mut e).is_ok();
        while more {
            if e.th32ProcessID == pid { found = Some(e.th32ParentProcessID); break; }
            more = Process32NextW(all, &mut e).is_ok();
        }
        let _ = CloseHandle(all);
        found
    }
}
fn about_program(pid: u32) -> Option<Value> {
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut path = [0u16; 1024];
        let mut n = path.len() as u32;
        let found = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, windows::core::PWSTR(path.as_mut_ptr()), &mut n);
        let _ = CloseHandle(process);
        found.ok()?;
        about_file(&String::from_utf16_lossy(&path[..n as usize]))
    }
}
/// What a program file says of itself: its names, its maker and its version.
fn about_file(file: &str) -> Option<Value> {
    unsafe {
        let exe = file.rsplit(['\\', '/']).next().unwrap_or("").to_string();
        let mut out = json!({ "exe": exe, "path": file });
        let name: Vec<u16> = file.encode_utf16().chain([0]).collect();
        let size = GetFileVersionInfoSizeW(PCWSTR(name.as_ptr()), None);
        let mut data = vec![0u8; size as usize];
        if size == 0 || GetFileVersionInfoW(PCWSTR(name.as_ptr()), None, size, data.as_mut_ptr() as _).is_err() {
            return Some(out);
        }
        let read = |what: &str| -> Option<(*const u8, u32)> {
            let what: Vec<u16> = what.encode_utf16().chain([0]).collect();
            let (mut at, mut n) = (std::ptr::null_mut(), 0u32);
            (VerQueryValueW(data.as_ptr() as _, PCWSTR(what.as_ptr()), &mut at, &mut n).as_bool() && !at.is_null() && n > 0).then_some((at as *const u8, n))
        };
        if let Some((at, n)) = read("\\").filter(|(_, n)| *n as usize >= std::mem::size_of::<VS_FIXEDFILEINFO>()) {
            let _ = n;
            let v = &*(at as *const VS_FIXEDFILEINFO);
            out["version"] = json!(format!("{}.{}.{}.{}", v.dwProductVersionMS >> 16, v.dwProductVersionMS & 0xFFFF, v.dwProductVersionLS >> 16, v.dwProductVersionLS & 0xFFFF));
        }
        // In the first language the file has.
        let lang = read("\\VarFileInfo\\Translation").filter(|(_, n)| *n >= 4).map(|(at, _)| { let l = std::slice::from_raw_parts(at as *const u16, 2); format!("{:04x}{:04x}", l[0], l[1]) }).unwrap_or("040904b0".into());
        for (key, what) in [("product", "ProductName"), ("says", "FileDescription"), ("maker", "CompanyName")] {
            if let Some((at, n)) = read(&format!("\\StringFileInfo\\{lang}\\{what}")) {
                let t = String::from_utf16_lossy(std::slice::from_raw_parts(at as *const u16, n as usize));
                let t = t.trim_end_matches('\0').trim();
                if !t.is_empty() { out[key] = json!(t); }
            }
        }
        Some(out)
    }
}

/// A window was moved or resized by its frame.
unsafe extern "system" fn moves(_: HWINEVENTHOOK, _event: u32, hwnd: HWND, _object: i32, _child: i32, _thread: u32, _time: u32) {
    let done = report::guard(|| {
        let Some(shared) = SHARED.get() else { return };
        let hwnd = unsafe { GetAncestor(hwnd, GA_ROOT) };
        if !hwnd.0.is_null() {
            shared.window_moved(hwnd.0 as isize, &window_info(hwnd), bounds_of(hwnd), &monitors());
        }
    });
    if let Err(e) = done {
        overlay_failed(&e);
    }
}

unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    // A panic may not leave this function: it would end the process.
    report::guard(|| message(hwnd, msg, wparam, lparam)).unwrap_or_else(|e| {
        overlay_failed(&e);
        LRESULT(0)
    })
}

/// The icon of a notification that is shown, and its id.
static NOTE: Mutex<Option<String>> = Mutex::new(None);
static SINK: AtomicIsize = AtomicIsize::new(0);
const NOTE_MESSAGE: u32 = WM_APP + 9;

/// A notification of Windows: its sound, its quiet hours and its history. Its icon in the task bar is there only as long.
fn notify(note: Option<(String, String, String)>) -> Done {
    let mut data = NOTIFYICONDATAW { cbSize: std::mem::size_of::<NOTIFYICONDATAW>() as u32, hWnd: HWND(SINK.load(Ordering::SeqCst) as _), uID: 1, ..Default::default() };
    let mut shown = lock(&NOTE);
    unsafe {
        if shown.take().is_some() {
            // Without its icon it would stay where it is, on Windows 11 for as long as the mouse rests on it: emptied it goes.
            data.uFlags = NIF_INFO;
            let _ = Shell_NotifyIconW(NIM_MODIFY, &data);
            let _ = Shell_NotifyIconW(NIM_DELETE, &data);
        }
        let Some((id, title, text)) = note else { return Ok(()) };
        fn put(to: &mut [u16], text: &str) {
            let most = to.len() - 1;
            text.encode_utf16().take(most).enumerate().for_each(|(i, c)| to[i] = c);
        }
        put(&mut data.szInfoTitle, &title);
        put(&mut data.szInfo, &text);
        put(&mut data.szTip, "PKM Desktop Control");
        data.uFlags = NIF_INFO | NIF_ICON | NIF_MESSAGE | NIF_TIP;
        data.uCallbackMessage = NOTE_MESSAGE;
        data.hIcon = LoadIconW(None, IDI_INFORMATION).unwrap_or_default();
        data.dwInfoFlags = NIIF_INFO | NIIF_RESPECT_QUIET_TIME;
        if !Shell_NotifyIconW(NIM_ADD, &data).as_bool() {
            return Err("Windows did not take the notification".into());
        }
        *shown = Some(id);
    }
    Ok(())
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
        // A click on the notification, or on its icon.
        NOTE_MESSAGE => {
            if matches!(lparam.0 as u32 & 0xffff, NIN_BALLOONUSERCLICK | WM_LBUTTONUP) {
                if let (Some(shared), Some(id)) = (SHARED.get(), lock(&NOTE).clone()) {
                    shared.emit(json!({ "event": "notify", "note": id }));
                }
            }
            LRESULT(0)
        }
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
        WM_LBUTTONDOWN => {
            let at = place_of_message(lparam);
            // The list by its head, a card by everything that is no button. A press by hand only.
            if let Some((win, ..)) = part(hwnd, at).filter(|(_, _, id)| id == "drag") {
                if by_hand() {
                    PRESSED.with(|p| p.set(Some(on_desktop(hwnd, at))));
                    tell(apply(Cmd::Grab(win, on_desktop(hwnd, at))));
                    unsafe { SetCapture(hwnd) };
                }
            }
            LRESULT(0)
        }
        WM_MOUSEMOVE => {
            let at = place_of_message(lparam);
            if HELD.load(Ordering::SeqCst) {
                tell(apply(Cmd::DragTo(on_desktop(hwnd, at))));
            } else if win_of(hwnd) == Some(Win::Card) {
                tell(apply(Cmd::Hover(Some(at))));
                let mut leave = TRACKMOUSEEVENT { cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32, dwFlags: TME_LEAVE, hwndTrack: hwnd, dwHoverTime: 0 };
                unsafe {
                    let _ = TrackMouseEvent(&mut leave);
                }
            }
            LRESULT(0)
        }
        WM_MOUSELEAVE => {
            tell(apply(Cmd::Hover(None)));
            LRESULT(0)
        }
        WM_MOUSEWHEEL => {
            // Windows gives the wheel to the window under the pointer, also when it is not the active one.
            let lines = -(((wparam.0 >> 16) & 0xFFFF) as i16 as i32) * 3 / 120;
            if let Some(win) = win_of(hwnd).filter(|_| lines != 0 && by_hand()) {
                tell(apply(Cmd::Wheel(win, lines)));
                if win == Win::Panel {
                    list_used(false);
                }
            }
            LRESULT(0)
        }
        WM_LBUTTONUP => {
            let at = place_of_message(lparam);
            // Pressed and let go in one place, beside the buttons: meant for what is under the list.
            let through = HELD.load(Ordering::SeqCst) && win_of(hwnd) == Some(Win::Panel) && PRESSED.with(|p| p.get()).is_some_and(|p| (p.x - on_desktop(hwnd, at).x).abs() < 4 && (p.y - on_desktop(hwnd, at).y).abs() < 4);
            if through {
                tell(apply(Cmd::LetGo));
                unsafe {
                    let _ = ReleaseCapture();
                    let _ = ShowWindow(hwnd, SW_HIDE);
                    send(&[button_event(Button::Left, true), button_event(Button::Left, false)]);
                    // Windows looks for the window under the pointer when it hands the click on.
                    std::thread::sleep(Duration::from_millis(60));
                    let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                }
            } else if HELD.load(Ordering::SeqCst) {
                tell(apply(Cmd::Drop(on_desktop(hwnd, at))));
                unsafe {
                    let _ = ReleaseCapture();
                }
                list_used(win_of(hwnd) == Some(Win::Panel));
            } else {
                clicked(hwnd, at);
            }
            LRESULT(0)
        }
        // Another program took the mouse in the middle of a drag.
        WM_CAPTURECHANGED => {
            if HELD.load(Ordering::SeqCst) {
                tell(apply(Cmd::LetGo));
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
        // These bring their own transparency with every picture (`layer`).
        Win::Panel => (false, None, 0),
        Win::Pointer | Win::Mark | Win::Strip | Win::Away(_) => (true, None, 0),
        Win::Card => (false, None, 245),
        Win::Label => (true, None, 235),
        Win::Say => {
            WINDOWS[win.index()].store(say::create(instance)?.0 as isize, Ordering::SeqCst);
            return Ok(());
        }
    };
    let ex = WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED | if through { WS_EX_TRANSPARENT } else { WINDOW_EX_STYLE(0) };
    unsafe {
        let hwnd = CreateWindowExW(ex, CLASS, w!(""), WS_POPUP, 0, 0, 1, 1, None, None, Some(instance), None)
            .map_err(|e| format!("Windows did not create the overlay window {win:?}: {e}"))?;
        // A layered window without attributes stays invisible.
        if alpha > 0 {
            SetLayeredWindowAttributes(hwnd, COLORREF(0), alpha, LWA_ALPHA).map_err(|e| format!("Windows cannot show the overlay window {win:?}: {e}"))?;
        }
        // Only tried: the user's own screenshots show the overlay. It is left out while PKM takes a picture (`OverlayCurtain`).
        if let Err(e) = SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE) {
            if warnings.is_empty() {
                warnings.push(format!("{IN_IMAGES} (Windows 10 before version 2004?): {e}"));
            }
        }
        let _ = SetWindowDisplayAffinity(hwnd, WDA_NONE);
        if let Some(c) = color {
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, c as isize + 1);
        }
        WINDOWS[win.index()].store(hwnd.0 as isize, Ordering::SeqCst);
    }
    Ok(())
}

const IN_IMAGES: &str = "Windows cannot leave the overlay out of PKM's screen images, so it is hidden for a moment while one is taken";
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
        // Raw Input and session changes go to a hidden window of this thread.
        let sink = CreateWindowExW(WS_EX_TOOLWINDOW, CLASS, w!("PKM Desktop Control"), WS_POPUP, 0, 0, 0, 0, None, None, Some(instance), None)
            .map_err(|e| format!("Windows did not create the input window: {e}"))?;
        SINK.store(sink.0 as isize, Ordering::SeqCst);
        let devices = [
            RAWINPUTDEVICE { usUsagePage: 1, usUsage: 2, dwFlags: RIDEV_INPUTSINK, hwndTarget: sink },
            RAWINPUTDEVICE { usUsagePage: 1, usUsage: 6, dwFlags: RIDEV_INPUTSINK, hwndTarget: sink },
        ];
        let unwatched = RegisterRawInputDevices(&devices, std::mem::size_of::<RAWINPUTDEVICE>() as u32).err().map(|e| e.to_string());
        let hook = SetWinEventHook(EVENT_SYSTEM_MOVESIZEEND, EVENT_SYSTEM_MOVESIZEEND, None, Some(moves), 0, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS);
        if hook.is_invalid() {
            warnings.push("PKM is not told when it moves a window with the mouse".into());
        }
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
                Job::Do(cmd @ Cmd::Act(..)) => (None, report::guard(|| {
                    let motion = motion();
                    tell(change(|v| { v.motion = motion; (Vec::new(), ()) }).and_then(|()| apply(cmd)));
                }).map(Ok)),
                Job::Do(cmd) => (None, report::guard(|| tell(apply(cmd))).map(Ok)),
                Job::MakeWay(targets, reply) => (None, report::guard(|| {
                    let scene = scene();
                    tell(change(|v| (v.make_way(&targets, scene, now_ms()), ())));
                    let _ = reply.send(());
                }).map(Ok)),
                Job::Point(p, most, reply) => (None, report::guard(|| {
                    let (scene, motion) = (scene(), motion());
                    let _ = reply.send(change(|v| v.point(p, most, motion, scene, now_ms())).unwrap_or(0));
                }).map(Ok)),
                Job::Where(reply) => {
                    let _ = reply.send(report::guard(where_is).unwrap_or_else(|e| json!({ "shown": false, "why": e })));
                    continue;
                }
                Job::Run(f) => (None, report::guard(f).map(Ok)),
                Job::Show(card, reply) => (Some(reply), report::guard(|| show(card))),
                Job::Panel(content, reply) => (Some(reply), report::guard(|| show_panel(content))),
                Job::Check(card, reply) => (Some(reply), report::guard(|| check(card))),
                Job::Notify(note, reply) => (Some(reply), report::guard(|| notify(note))),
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
    let _ = CURTAIN.set(OverlayCurtain { overlay: overlay.clone(), never: started.warnings.iter().any(|w| w.starts_with(IN_IMAGES)) });
    let mut shared = common(Box::new(WinDesktop::default()), Box::new(overlay));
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
