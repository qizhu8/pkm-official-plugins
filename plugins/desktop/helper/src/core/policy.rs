//! Which windows the agent may never touch: the user's block list (from PKM's settings) plus the helper's own fixed list
//! (Windows sign-in, UAC, credential prompts, the lock screen, this helper). And the app limit of a task ("Apps: only …"):
//! which programs it may use at all. The block list is asked first and wins.

use super::WindowInfo;

/// Always blocked, whatever the settings say (executable names, lower case).
pub const ALWAYS: &[&str] = &["consent.exe", "credentialuibroker.exe", "logonui.exe", "lockapp.exe", "pkm-desktop-helper.exe", "securityhealthsystray.exe"];

/// Whether `pattern` names this window: `name.exe` matches the executable; other words match the executable's name
/// without `.exe` exactly, or appear in the title. Case-insensitive.
pub fn matches(pattern: &str, w: &WindowInfo) -> bool {
    let p = pattern.trim().to_lowercase();
    if p.is_empty() {
        return false;
    }
    let app = w.app.to_lowercase();
    if p.ends_with(".exe") {
        return app == p;
    }
    app.trim_end_matches(".exe") == p || w.title.to_lowercase().contains(&p)
}

/// A sign-in, administrator or lock prompt of Windows: only the user can answer it, and nothing goes on before.
pub fn prompt(w: &WindowInfo) -> bool {
    ALWAYS.iter().take(4).any(|a| w.app.eq_ignore_ascii_case(a))
}

/// Why the agent may not act on this window (None: it may).
pub fn refusal(w: &WindowInfo, blocked: &[String], allowed: &[String]) -> Option<String> {
    if w.own {
        return Some("PKM's own controls are only for you".into());
    }
    let app = w.app.to_lowercase();
    if ALWAYS.contains(&app.as_str()) {
        return Some(format!("{} is a Windows security or sign-in window", w.app));
    }
    if w.elevated {
        return Some(format!("{} runs as administrator", if w.app.is_empty() { "this window" } else { &w.app }));
    }
    // Content of another program inside this window (it gets the input) is judged by its own name too.
    if let Some(inner) = &w.inner {
        let content = WindowInfo { app: inner.clone(), ..Default::default() };
        if let Some(why) = refusal(&content, blocked, allowed) {
            return Some(why);
        }
    }
    if allowed.iter().any(|p| matches(p, w)) {
        return None;
    }
    blocked.iter().find(|p| matches(p, w)).map(|p| format!("{} is blocked ({p})", if w.title.is_empty() { &w.app } else { &w.title }))
}

/// Windows' own programs that show a dialog for an app (file picker, print): they count as the app that owns the dialog.
const DIALOG_HOSTS: &[&str] = &["pickerhost.exe", "printdialog.exe"];
/// explorer.exe is also the taskbar, the desktop and the task switcher, which reach every app: naming it means folders.
const FOLDER_WINDOWS: &[&str] = &["cabinetwclass", "explorewclass"];

/// The desktop and the taskbars: they are on every screen, so being in front says nothing about where the work is.
pub fn everywhere(w: &WindowInfo) -> bool {
    w.own || matches!(w.class.to_lowercase().as_str(), "progman" | "workerw" | "shell_traywnd" | "shell_secondarytraywnd")
}

/// Parts of Windows that open where Windows wants (Start, search, notifications): they cannot be moved.
pub fn fixed(w: &WindowInfo) -> bool {
    everywhere(w) || matches!(w.app.to_lowercase().as_str(), "startmenuexperiencehost.exe" | "searchhost.exe" | "searchapp.exe" | "shellexperiencehost.exe" | "shellhost.exe" | "textinputhost.exe")
}

/// Why a task limited to the programs `only` may not act on this window (None: it may, or there is no limit). Decided by
/// the executable; a window title never counts, and an unknown window is outside.
pub fn outside(w: &WindowInfo, only: &[String]) -> Option<String> {
    if only.is_empty() {
        return None;
    }
    let listed = |app: &str| only.iter().any(|p| p.to_lowercase() == app);
    let named = |app: &str, class: &str| {
        let app = app.to_lowercase();
        listed(&app) && (app != "explorer.exe" || FOLDER_WINDOWS.contains(&class.to_lowercase().as_str()))
    };
    let app = w.app.to_lowercase();
    // A frame whose app is not known (the Windows backend names the app inside it otherwise), or content nobody can name.
    let unknown = app.is_empty() || app == "applicationframehost.exe" || w.inner.as_deref() == Some("");
    let owned = |o: &super::Owner| (app == "explorer.exe" || DIALOG_HOSTS.contains(&app.as_str())) && named(&o.app, &o.class);
    if !unknown && (named(&w.app, &w.class) || w.owner.as_ref().is_some_and(owned)) {
        return None;
    }
    let what = if unknown {
        "a window of an unknown program"
    } else if app == "explorer.exe" && listed(&app) {
        "this part of Windows (taskbar, desktop or task switcher)"
    } else {
        &w.app
    };
    Some(format!("{what} is not one of the apps allowed for this task ({})", only.join(", ")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::Owner;

    #[test]
    fn the_app_limit_goes_by_the_executable_and_fails_closed() {
        let only = |names: &[&str]| names.iter().map(|n| n.to_string()).collect::<Vec<_>>();
        let part = |app: &str, class: &str, owner: Option<(&str, &str)>| WindowInfo { class: class.into(),
            owner: owner.map(|(a, c)| Owner { app: a.into(), class: c.into() }), ..w(app, "notepad.exe - Notepad") };
        let notepad = only(&["notepad.exe"]);
        assert!(outside(&w("chrome.exe", "x"), &[]).is_none(), "no limit");
        assert!(outside(&w("NOTEPAD.EXE", "Untitled"), &notepad).is_none());
        assert!(outside(&w("chrome.exe", "notepad.exe"), &notepad).is_some(), "the title does not count");
        assert!(outside(&w("notepad.exe.exe", ""), &notepad).is_some());
        assert!(outside(&WindowInfo::default(), &notepad).is_some(), "an unknown window");
        assert!(outside(&WindowInfo::default(), &only(&[""])).is_some());
        assert!(outside(&w("ApplicationFrameHost.exe", "Notepad"), &only(&["ApplicationFrameHost.exe"])).is_some(), "a frame is not an app");
        // Dialogs: Windows' file dialog counts as its owner; any other program does not, whoever owns its window.
        assert!(outside(&part("PickerHost.exe", "", Some(("notepad.exe", ""))), &notepad).is_none());
        assert!(outside(&part("PickerHost.exe", "", Some(("OUTLOOK.EXE", ""))), &notepad).is_some());
        assert!(outside(&part("PickerHost.exe", "", None), &notepad).is_some());
        assert!(outside(&part("chrome.exe", "#32770", Some(("notepad.exe", ""))), &notepad).is_some());
        // explorer.exe: folder windows and their menus and dialogs, not the taskbar, the desktop, Alt+Tab or Run.
        let explorer = only(&["explorer.exe"]);
        assert!(outside(&part("explorer.exe", "CabinetWClass", None), &explorer).is_none());
        assert!(outside(&part("explorer.exe", "#32768", Some(("explorer.exe", "CabinetWClass"))), &explorer).is_none());
        for class in ["Shell_TrayWnd", "Progman", "WorkerW", "XamlExplorerHostIslandWindow", "#32770", ""] {
            assert!(outside(&part("explorer.exe", class, None), &explorer).is_some(), "{class}");
        }
        assert!(outside(&part("explorer.exe", "#32770", Some(("explorer.exe", "Shell_TrayWnd"))), &explorer).is_some(), "Run");
    }

    #[test]
    fn a_blocked_program_inside_another_apps_window_is_blocked() {
        let mut host = w("notepad.exe", "Untitled");
        host.inner = Some("powershell.exe".into());
        assert!(refusal(&host, &["powershell.exe".into()], &[]).is_some());
        host.inner = Some("msedgewebview2.exe".into());
        assert!(refusal(&host, &["powershell.exe".into()], &[]).is_none());
    }

    fn w(app: &str, title: &str) -> WindowInfo {
        WindowInfo { app: app.into(), title: title.into(), ..Default::default() }
    }

    #[test]
    fn blocks_by_exe_or_title_and_allows_overrides() {
        let blocked = vec!["powershell.exe".to_string(), "1Password".to_string(), "WindowsTerminal".to_string()];
        assert!(refusal(&w("powershell.exe", "Windows PowerShell"), &blocked, &[]).is_some());
        assert!(refusal(&w("1Password.exe", "1Password"), &blocked, &[]).is_some());
        assert!(refusal(&w("WindowsTerminal.exe", "Ubuntu"), &blocked, &[]).is_some());
        assert!(refusal(&w("notepad.exe", "Untitled - Notepad"), &blocked, &[]).is_none());
        assert!(refusal(&w("powershell.exe", "x"), &blocked, &["powershell.exe".into()]).is_none(), "the user allowed it");
        assert!(refusal(&w("consent.exe", "User Account Control"), &[], &["consent.exe".into()]).is_some(), "UAC is never allowed");
        let mut admin = w("regedit.exe", "Registry Editor");
        admin.elevated = true;
        assert!(refusal(&admin, &[], &["regedit.exe".into()]).is_some());
        let mut own = w("pkm-desktop-helper.exe", "");
        own.own = true;
        assert!(refusal(&own, &[], &[]).is_some());
    }
}
