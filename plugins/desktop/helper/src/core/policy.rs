//! Which windows the agent may never touch: the user's block list (from PKM's settings) plus the helper's own fixed list
//! (Windows sign-in, UAC, credential prompts, the lock screen, this helper).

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
    if allowed.iter().any(|p| matches(p, w)) {
        return None;
    }
    blocked.iter().find(|p| matches(p, w)).map(|p| format!("{} is blocked ({p})", if w.title.is_empty() { &w.app } else { &w.title }))
}

#[cfg(test)]
mod tests {
    use super::*;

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
