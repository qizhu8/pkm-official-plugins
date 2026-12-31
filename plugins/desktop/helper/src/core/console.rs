//! A console inside a program (Python, macros, a terminal pane): what is typed there runs, and can do all the user can. It is known by what it shows,
//! never by the name of a program: what the field is called, or a prompt at the beginning of the line where the cursor stands.

use super::keys::{self, Key};
use super::Element;

const CALLED: [&str; 14] = ["console", "terminal", "interpreter", "repl", "command line", "command prompt", "command window", "immediate window", "powershell", "控制台", "终端", "命令行", "命令提示符", "解释器"];

/// Whether one of these stands there as a word of its own.
fn called(text: &str) -> bool {
    let low = text.to_lowercase();
    CALLED.iter().any(|w| low.match_indices(w).any(|(i, _)| {
        let edge = |c: Option<char>| c.is_none_or(|c| !c.is_ascii_alphanumeric());
        edge(low[..i].chars().last()) && edge(low[i + w.len()..].chars().next())
    }))
}
/// The line of a shell begins with where it is, one word, and then its sign: `me@here:~$`, `PS C:\>`, `C:\Users>`, `$`.
fn prompt(line: &str) -> bool {
    let l = line.trim_start();
    let digits = |s: &str, end: &str| s.find(end).is_some_and(|i| i > 0 && s[..i].chars().all(|c| c.is_ascii_digit()));
    if l.starts_with(">>>") || l == "..." || l.starts_with("... ") || l.strip_prefix("In [").is_some_and(|r| digits(r, "]:")) || l == "$" || l.starts_with("$ ") || l.starts_with("PS ") && l.contains('>') {
        return true;
    }
    let drive = l.as_bytes().first().is_some_and(u8::is_ascii_alphabetic) && l.get(1..3) == Some(":\\") && l.contains('>');
    let place = l.split_once(['$', '#', '%']).is_some_and(|(w, rest)| !w.is_empty() && !w.contains(char::is_whitespace) && (w.contains('@') || w.contains('~')) && (rest.is_empty() || rest.starts_with(' ')));
    drive || place
}
/// What it is called, when the field that gets the keys is a console.
pub fn is(field: &Element, text: Option<&str>) -> Option<String> {
    let writes = matches!(field.role.as_str(), "edit" | "document" | "pane" | "custom" | "text" | "group" | "window" | "list" | "");
    let text = text.or(field.value.as_deref()).unwrap_or("");
    let last = text.trim_end_matches(['\r', '\n']).rsplit(['\r', '\n', '\u{2029}']).next().unwrap_or("");
    let by_name = writes && (called(&field.name) || field.automation_id.as_deref().is_some_and(called));
    (by_name || prompt(last)).then(|| if field.name.trim().is_empty() { "console".into() } else { field.name.trim().chars().take(60).collect() })
}
/// Keys that only move, close or take back run nothing there.
pub fn harmless(chord: &[Key]) -> bool {
    let plain = chord.iter().filter(|k| !keys::is_modifier(**k)).collect::<Vec<_>>();
    plain.iter().all(|k| matches!(k, Key::Vk(keys::VK_ESCAPE | keys::VK_TAB | 0x21..=0x28)))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn field(role: &str, name: &str, id: &str) -> Element {
        Element { role: role.into(), name: name.into(), automation_id: (!id.is_empty()).then(|| id.into()), ..crate::core::sim::el(role, name, 0, 0, 300, 100) }
    }
    #[test]
    fn a_console_is_known_by_its_name_or_its_prompt_and_a_text_is_none() {
        for (name, id, text) in [("Python Console", "", ""), ("", "MainWindow.Python console.edit", ""), ("", "", "Python 3.11\n>>> "), ("", "", ">>> import os"), ("", "", ">>> for i in x:\n... "), ("", "", "In [12]: "), ("", "", "me@here:~/work$ ls"),
            ("", "", "PS C:\\Users\\me> "), ("", "", "C:\\Users\\me>dir"), ("", "", "$ "), ("Terminal 1, bash", "", ""), ("控制台", "", ""), ("Immediate Window", "", "")] {
            assert!(is(&field("edit", name, id), Some(text)).is_some(), "{name} {id} {text}");
        }
        for (name, text) in [("Text editor", "# Title\n"), ("Text editor", "It costs 5 $"), ("Text editor", "$5 for all"), ("Text editor", "> quoted"), ("Text editor", "a > b"), ("Shell thickness", "2 mm"), ("Name", "me@here.example"), ("Consolelike", ""), ("Search", "100 % of it"), ("Message", ">>> \nThanks for that"), ("Text editor", "…and so on ...")] {
            assert_eq!(is(&field("edit", name, ""), Some(text)), None, "{name} {text}");
        }
        assert_eq!(is(&field("menu item", "Python console", ""), Some("")), None, "opening it runs nothing");
        assert_eq!(is(&field("edit", "", ""), Some(">>> ")).as_deref(), Some("console"));
    }
}
