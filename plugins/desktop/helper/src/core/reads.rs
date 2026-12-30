//! Which windows PKM asks what is in them. Asking (UI Automation) is noticed by the other program: those with a web engine in
//! them (VS Code, Slack, Teams, browsers) then keep their own accessibility tree, some of them until they are started again. So
//! only windows of the task are asked: those it opened, brought to the front or works in, and programs that came up meanwhile.
//! Titles, places and processes of all others come from Windows itself. The backend asks here before each call.

use super::{policy, WindowInfo};
use std::sync::Mutex;

#[derive(Default)]
struct Task {
    /// The processes whose windows the task works in.
    own: Vec<u32>,
    /// Those with a window when the task began.
    there: Option<Vec<u32>>,
    only: Vec<String>,
    /// Windows that took long to say nothing: program, kind of window and title. They are not asked again while these are the same.
    mute: std::collections::HashSet<String>,
}

/// So long (ms) a window may take to say nothing before it is not asked again. One that names its buttons may take longer.
const PATIENCE: u64 = 300;
const PRESSED: [&str; 14] = ["button", "split button", "menu item", "tab item", "check box", "radio button", "list item", "tree item", "hyperlink", "combo box", "edit", "document", "data item", "slider"];
/// Every window has these, whatever is in it.
const FRAME: [&str; 14] = ["minimize", "maximize", "restore", "close", "system", "application", "最小化", "最大化", "还原", "向下还原", "关闭", "系统", "应用程序", "minimise"];
/// Whether the elements say what there is to press or to write in.
pub fn tells(nodes: &[super::Node]) -> bool {
    nodes.iter().map(|n| &n.element).filter(|e| PRESSED.contains(&e.role.as_str()) && !e.name.trim().is_empty() && !FRAME.contains(&e.name.trim().to_lowercase().as_str())).take(3).count() >= 3
}
/// The kind of a window: WPF puts a number that is new each time into the name of its class.
fn kind(w: &WindowInfo) -> String {
    format!("{}|{}|{}", w.app.to_lowercase(), w.class.split(";;").next().unwrap_or(""), w.title)
}

#[derive(Default)]
pub struct Reads(Mutex<Task>);

impl Reads {
    fn task(&self) -> std::sync::MutexGuard<'_, Task> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn begin(&self, there: Vec<u32>, only: &[String]) {
        *self.task() = Task { there: Some(there), only: only.to_vec(), ..Default::default() };
    }

    pub fn end(&self) {
        *self.task() = Task::default();
    }

    /// It said nothing before, and took long for it.
    pub fn is_mute(&self, w: &WindowInfo) -> bool {
        self.task().mute.contains(&kind(w))
    }
    pub fn took(&self, w: &WindowInfo, ms: u64, nodes: &[super::Node]) {
        if ms > PATIENCE && !tells(nodes) {
            self.task().mute.insert(kind(w));
        }
    }

    /// The task works in this window from now on.
    pub fn choose(&self, w: &WindowInfo) {
        let mut t = self.task();
        if !w.own && w.pid != 0 && !t.own.contains(&w.pid) {
            t.own.push(w.pid);
        }
    }

    /// `web`: whether it has a web engine in it. Before the task chose a window, one without may be asked: often it is the one.
    pub fn may(&self, w: &WindowInfo, web: impl FnOnce() -> bool) -> bool {
        if w.own || w.pid == 0 || policy::blind(w.pid) {
            return false;
        }
        let t = self.task();
        let Some(there) = &t.there else { return false };
        t.own.contains(&w.pid)
            || !there.contains(&w.pid)
            || !t.only.is_empty() && policy::outside(w, &t.only).is_none()
            || t.own.is_empty() && !web()
    }
}

/// Window classes of web engines: Chromium with Electron and WebView2, Chromium embedded in others, Firefox.
pub fn web_class(class: &str) -> bool {
    let c = class.to_ascii_lowercase();
    ["chrome_widgetwin", "chrome_renderwidgethost", "cefbrowserwindow", "mozilla"].iter().any(|p| c.starts_with(p))
}

/// Elements of a web engine, by the name of their framework. They are never asked for their text as a whole (the Text pattern):
/// for Chromium that is the surest sign of a program that reads for its user, and VS Code then says "Screen Reader Optimized".
pub fn web_framework(id: &str) -> bool {
    ["chrome", "gecko"].contains(&id.to_ascii_lowercase().as_str())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn w(app: &str, pid: u32) -> WindowInfo {
        WindowInfo { app: app.into(), title: "a window".into(), pid, ..Default::default() }
    }

    #[test]
    fn only_windows_of_the_task_are_asked() {
        let (r, code, notes, mail) = (Reads::default(), w("Code.exe", 1), w("notepad.exe", 2), w("OUTLOOK.EXE", 3));
        r.begin(vec![1, 2, 3], &[]);
        assert!(!r.may(&code, || true), "in front when the task begins, and a web engine");
        assert!(r.may(&notes, || false));
        r.choose(&notes);
        assert!(r.may(&notes, || false) && !r.may(&mail, || false) && !r.may(&code, || true));
        assert!(r.may(&w("calc.exe", 4), || true), "it came up during the task");
        r.choose(&code);
        assert!(r.may(&code, || true));
        r.begin(vec![1, 2, 3], &["OUTLOOK.EXE".into()]);
        assert!(r.may(&mail, || true) && !r.may(&code, || true), "the program the task is limited to");
        r.end();
        assert!(!r.may(&code, || true) && !r.may(&notes, || false), "nothing outside of a task");
    }

    #[test]
    fn web_engines_are_known() {
        for c in ["Chrome_WidgetWin_1", "Chrome_RenderWidgetHostHWND", "MozillaWindowClass", "CefBrowserWindow"] {
            assert!(web_class(c), "{c}");
        }
        for c in ["Notepad", "CabinetWClass", "ApplicationFrameWindow", "XLMAIN"] {
            assert!(!web_class(c), "{c}");
        }
        assert!(web_framework("Chrome") && !web_framework("Win32") && !web_framework("WPF"));
    }
}
