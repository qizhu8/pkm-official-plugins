//! The real Teams for `core::teams`: UI Automation patterns only. Nothing here sends input, takes the focus or looks at
//! the screen; opening Teams' link is what brings Teams to the front.

use super::{process_of, UIA};
use crate::core::teams::{Node, Teams};
use crate::report;
use windows::core::{w, BOOL, PCWSTR, PWSTR};
use windows::Win32::Foundation::*;
use windows::Win32::Storage::Packaging::Appx::GetPackageFamilyName;
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
use windows::Win32::System::ProcessStatus::K32EnumProcesses;
use windows::Win32::System::RemoteDesktop::*;
use windows::Win32::System::SystemInformation::GetTickCount64;
use windows::Win32::System::Threading::*;
use windows::Win32::UI::Accessibility::*;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
use windows::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC, SHELLEXECUTEINFOW};
use windows::Win32::UI::WindowsAndMessaging::*;

/// The package of the new Teams. The last part is derived from the certificate it is signed with, and Windows installs a
/// package only with a valid signature: no other program can carry this name.
const FAMILY: &str = "MSTeams_8wekyb3d8bbwe";
const MAX_NODES: usize = 20_000;

#[derive(Default)]
pub struct RealTeams {
    shown: Vec<IUIAutomationElement>,
}

fn is_teams(pid: u32) -> bool {
    unsafe {
        let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return false };
        let mut family = [0u16; 128];
        let mut size = family.len() as u32;
        let packaged = GetPackageFamilyName(process, &mut size, Some(PWSTR(family.as_mut_ptr()))) == ERROR_SUCCESS
            && String::from_utf16_lossy(&family[..(size as usize).saturating_sub(1)]) == FAMILY;
        let mut path = [0u16; 520];
        let mut size = path.len() as u32;
        let named = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(path.as_mut_ptr()), &mut size).is_ok()
            && String::from_utf16_lossy(&path[..size as usize]).to_lowercase().ends_with("\\ms-teams.exe");
        let _ = CloseHandle(process);
        packaged && named
    }
}

fn kind_name(id: i32) -> &'static str {
    const NAMES: [&str; 41] = ["Button", "Calendar", "CheckBox", "ComboBox", "Edit", "Hyperlink", "Image", "ListItem", "List", "Menu",
        "MenuBar", "MenuItem", "ProgressBar", "RadioButton", "ScrollBar", "Slider", "Spinner", "StatusBar", "Tab", "TabItem", "Text",
        "ToolBar", "ToolTip", "Tree", "TreeItem", "Custom", "Group", "Thumb", "DataGrid", "DataItem", "Document", "SplitButton", "Window",
        "Pane", "Header", "HeaderItem", "Table", "TitleBar", "Separator", "SemanticZoom", "AppBar"];
    NAMES.get((id - 50000).max(0) as usize).copied().unwrap_or("Element")
}

/// `root` and everything in it, in document order. Names only when asked for.
fn walk(root: &IUIAutomationElement, names: bool) -> windows::core::Result<Vec<(Node, IUIAutomationElement)>> {
    UIA.with(|uia| unsafe {
        let uia = uia.as_ref().ok_or(windows::core::Error::from(E_FAIL))?;
        let request = uia.CreateCacheRequest()?;
        for id in [UIA_ControlTypePropertyId, UIA_AutomationIdPropertyId, UIA_IsInvokePatternAvailablePropertyId] {
            request.AddProperty(id)?;
        }
        if names {
            request.AddProperty(UIA_NamePropertyId)?;
        }
        request.SetTreeScope(TreeScope_Subtree)?;
        request.SetTreeFilter(&uia.ControlViewCondition()?)?;
        let mut out = Vec::new();
        let mut stack = vec![(root.BuildUpdatedCache(&request)?, 0)];
        while let Some((e, depth)) = stack.pop() {
            let node = Node {
                depth,
                kind: kind_name(e.CachedControlType()?.0).into(),
                id: e.CachedAutomationId()?.to_string(),
                name: if names { e.CachedName()?.to_string() } else { String::new() },
                invoke: e.GetCachedPropertyValue(UIA_IsInvokePatternAvailablePropertyId).ok().and_then(|v| bool::try_from(&v).ok()).unwrap_or(false),
            };
            // No children is an error there, not an empty list.
            if let Ok(children) = e.GetCachedChildren() {
                for i in (0..children.Length()?).rev() {
                    stack.push((children.GetElement(i)?, depth + 1));
                }
            }
            out.push((node, e));
            if out.len() > MAX_NODES {
                return Err(E_BOUNDS.into());
            }
        }
        Ok(out)
    })
}

impl Teams for RealTeams {
    fn windows(&mut self) -> Vec<isize> {
        unsafe extern "system" fn each(hwnd: HWND, found: LPARAM) -> BOOL {
            let _ = report::guard(|| unsafe {
                if IsWindowVisible(hwnd).as_bool() && GetWindowTextLengthW(hwnd) > 0 && GetAncestor(hwnd, GA_ROOTOWNER) == hwnd && is_teams(process_of(hwnd)) {
                    (*(found.0 as *mut Vec<isize>)).push(hwnd.0 as isize);
                }
            });
            BOOL(1)
        }
        let mut found: Vec<isize> = Vec::new();
        unsafe {
            let _ = EnumWindows(Some(each), LPARAM(&mut found as *mut Vec<isize> as isize));
        }
        found.sort();
        found
    }

    fn outline(&mut self, window: isize) -> Result<Vec<Node>, String> {
        self.shown.clear();
        let hwnd = HWND(window as _);
        // The window's number may belong to another program by now.
        if !is_teams(process_of(hwnd)) {
            return Err("the window is gone".into());
        }
        let root = UIA.with(|uia| uia.as_ref().ok_or("no UI Automation".to_string()).and_then(|uia| unsafe { uia.ElementFromHandle(hwnd) }.map_err(|e| e.message())))?;
        let (nodes, elements) = walk(&root, false).map_err(|e| e.message())?.into_iter().unzip();
        self.shown = elements;
        Ok(nodes)
    }

    fn texts(&mut self, index: usize) -> Result<Vec<Node>, String> {
        let root = self.shown.get(index).ok_or("no such element")?;
        Ok(walk(root, true).map_err(|e| e.message())?.into_iter().map(|(node, _)| node).collect())
    }

    fn id(&mut self, index: usize) -> Result<String, String> {
        let e = self.shown.get(index).ok_or("no such element")?;
        unsafe { e.CurrentAutomationId() }.map(|id| id.to_string()).map_err(|e| e.message())
    }

    fn invoke(&mut self, index: usize) -> Result<(), String> {
        let button = self.shown.get(index).ok_or("no such element")?;
        unsafe {
            button.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId).and_then(|p| p.Invoke()).map_err(|e| e.message())
        }
    }

    fn click(&mut self, index: usize) -> Result<(), String> {
        let button = self.shown.get(index).ok_or("no such element")?;
        unsafe {
            // Teams' app bar offers only Toggle in some versions. Never both: that could be two presses.
            match button.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId) {
                Ok(p) => p.Invoke(),
                Err(_) => button.GetCurrentPatternAs::<IUIAutomationTogglePattern>(UIA_TogglePatternId).and_then(|p| p.Toggle()),
            }.map_err(|e| e.message())
        }
    }

    fn open(&mut self, link: &str) -> Result<(), String> {
        let link: Vec<u16> = link.encode_utf16().chain([0]).collect();
        // The shell wants a single-threaded apartment; ours is not.
        std::thread::spawn(move || unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let mut info = SHELLEXECUTEINFOW {
                cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
                fMask: SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
                lpVerb: w!("open"),
                lpFile: PCWSTR(link.as_ptr()),
                nShow: SW_SHOWNORMAL.0,
                ..Default::default()
            };
            let done = ShellExecuteExW(&mut info).map_err(|e| e.message());
            CoUninitialize();
            done
        }).join().unwrap_or_else(|_| Err("the link could not be opened".into()))
    }

    fn idle_ms(&mut self) -> u64 {
        let mut last = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
        unsafe {
            // Not known: as if somebody were there.
            if !GetLastInputInfo(&mut last).as_bool() { 0 } else { (GetTickCount64() as u32).wrapping_sub(last.dwTime) as u64 }
        }
    }

    fn now_ms(&mut self) -> u64 {
        // The clock wraps after 49 days without a restart; both values must be from the same one.
        unsafe { GetTickCount64() }
    }

    fn locked(&mut self) -> bool {
        unsafe {
            let (mut data, mut size) = (PWSTR::null(), 0u32);
            if WTSQuerySessionInformationW(None, WTS_CURRENT_SESSION, WTSSessionInfoEx, &mut data, &mut size).is_err() || data.is_null() {
                return false;
            }
            let info = &*(data.0 as *const WTSINFOEXW);
            let locked = size as usize >= std::mem::size_of::<WTSINFOEXW>() && info.Level == 1 && info.Data.WTSInfoExLevel1.SessionFlags == WTS_SESSIONSTATE_LOCK as i32;
            WTSFreeMemory(data.0 as _);
            locked
        }
    }

    fn sleep(&mut self, ms: u64) {
        std::thread::sleep(std::time::Duration::from_millis(ms));
    }

    fn foreground(&mut self) -> isize {
        unsafe { GetForegroundWindow().0 as isize }
    }

    fn restore(&mut self, window: isize) {
        unsafe {
            let _ = SetForegroundWindow(HWND(window as _));
        }
    }

    fn running(&mut self) -> bool {
        let mut ids = vec![0u32; 4096];
        let mut used = 0u32;
        unsafe {
            if K32EnumProcesses(ids.as_mut_ptr(), (ids.len() * 4) as u32, &mut used).as_bool() {
                return ids[..used as usize / 4].iter().any(|&pid| is_teams(pid));
            }
        }
        false
    }

    fn cpu_ms(&mut self) -> u64 {
        let (mut start, mut end, mut kernel, mut user) = Default::default();
        unsafe {
            if GetProcessTimes(GetCurrentProcess(), &mut start, &mut end, &mut kernel, &mut user).is_err() {
                return 0;
            }
        }
        let ms = |t: FILETIME| (((t.dwHighDateTime as u64) << 32) | t.dwLowDateTime as u64) / 10_000;
        ms(kernel) + ms(user)
    }
}
