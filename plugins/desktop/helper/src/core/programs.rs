//! The programs of this computer as Windows itself lists them, for the user to choose from. The list goes to the plugin on this computer and
//! nowhere else; a program is never guessed from a word.

use super::{policy, WindowInfo};
use serde_json::{json, Value};

/// One entry of the Start menu.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Program {
    /// What Windows starts it by: an application id of its list, or the whole path of a program the user picked as a file.
    pub id: String,
    /// In the user's language.
    pub name: String,
    pub exe: String,
    /// Its file; empty for an app of the Store.
    pub path: String,
    pub store: bool,
}

/// Why PKM never works in it, when that is so: `system` always, `blocked` by the settings.
pub fn never(exe: &str, blocked: &[String], allowed: &[String]) -> Option<&'static str> {
    if policy::ALWAYS.iter().any(|a| a.eq_ignore_ascii_case(exe)) { return Some("system"); }
    policy::refusal(&WindowInfo { app: exe.into(), ..Default::default() }, blocked, allowed).map(|_| "blocked")
}

pub fn told(p: &Program, blocked: &[String], allowed: &[String]) -> Value {
    json!({ "id": p.id, "name": p.name, "exe": p.exe, "path": p.path, "store": p.store, "never": never(&p.exe, blocked, allowed) })
}

/// The file an app of the Store runs: `<Application Id="App" Executable="PaintApp\mspaint.exe" …>` of its manifest.
pub fn executable(manifest: &str, app: &str) -> Option<String> {
    let mut rest = manifest;
    while let Some(i) = rest.find("<Application ") {
        let tag = &rest[i..];
        let end = tag.find('>')?;
        let attribute = |name: &str| {
            let at = tag[..end].find(&format!(" {name}=\""))? + name.len() + 3;
            tag[at..end].find('"').map(|n| &tag[at..at + n])
        };
        if attribute("Id") == Some(app) {
            return attribute("Executable").and_then(|e| e.rsplit(['\\', '/']).next()).filter(|e| !e.is_empty()).map(str::to_string);
        }
        rest = &tag[end..];
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_file_of_a_store_app_stands_in_its_manifest() {
        let m = r#"<Package><Applications><Application Id="Other" Executable="a\b.exe"/><Application Id="App" Executable="PaintApp\mspaint.exe" EntryPoint="x"><uap:VisualElements/></Application></Applications></Package>"#;
        assert_eq!(executable(m, "App").as_deref(), Some("mspaint.exe"));
        assert_eq!(executable(m, "Other").as_deref(), Some("b.exe"));
        assert_eq!(executable(m, "None"), None);
        assert_eq!(executable(r#"<Application Id="Web" StartPage="x.html">"#, "Web"), None);
    }
    #[test]
    fn what_is_never_worked_in() {
        let blocked = vec!["regedit.exe".to_string()];
        assert_eq!(never("LogonUI.exe", &blocked, &[]), Some("system"));
        assert_eq!(never("RegEdit.exe", &blocked, &[]), Some("blocked"));
        assert_eq!(never("mspaint.exe", &blocked, &[]), None);
    }
}
