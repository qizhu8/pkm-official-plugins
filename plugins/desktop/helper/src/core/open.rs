//! What the action `open` may start: a program of this computer, a document, or an https address. Started by Windows, not
//! by keys in the window that happens to be active. Decided here from names and paths alone; what it would start is looked
//! up by the platform (`Shell`).

use super::{policy, WindowInfo};
use serde_json::Value;

/// What Windows knows about programs and files.
pub trait Shell {
    /// The full path of an installed program by its executable's name (`msedge.exe`).
    fn program(&self, exe: &str) -> Option<String>;
    /// The program that opens this address or this kind of file, by its full path. `kind`: `https` or `.html`.
    fn handler(&self, kind: &str) -> Option<String>;
    /// `Some(true)`: a folder; `None`: there is no such file.
    fn is_folder(&self, path: &str) -> Option<bool>;
    /// Whether programs in this folder were installed: Windows, Program Files, the user's own programs folder.
    fn installed(&self, path: &str) -> bool;
}

/// The programs the user chose himself from Windows' list, by the name of their file: started by exactly that entry, never by a guess. They come
/// with the task (`session.begin`), so nothing a model says gets here.
static CHOSEN: std::sync::RwLock<Vec<(String, String)>> = std::sync::RwLock::new(Vec::new());
pub fn choose(programs: &Value) {
    let ok = |id: &str| id.len() < 1000 && !id.contains(['"', '<', '>', '|']) && !id.chars().any(char::is_control) && (local(id) && extension(id) == "exe" || !id.contains([':', '/']));
    *CHOSEN.write().unwrap_or_else(|e| e.into_inner()) = programs.as_object().into_iter().flatten()
        .filter_map(|(exe, id)| Some((exe.to_lowercase(), id.as_str().filter(|id| ok(id))?.to_string()))).collect();
}
fn chosen(exe: &str) -> Option<String> {
    let all = CHOSEN.read().unwrap_or_else(|e| e.into_inner());
    all.iter().find(|(e, _)| *e == exe).map(|(_, id)| if local(id) { id.clone() } else { format!("shell:AppsFolder\\{id}") })
}

#[derive(Debug, Clone, PartialEq)]
pub enum Verdict {
    Yes,
    /// Only after the user said "Allow this time"; why.
    Review(String),
    /// Never; why, in words for the agent.
    No(String),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Start {
    /// The program that will run, as an executable's name.
    pub app: String,
    /// What Windows is told to open, and with what.
    pub file: String,
    pub argument: Option<String>,
    /// For the user, whole: `C:\…\page.html in msedge.exe`.
    pub shown: String,
    pub verdict: Verdict,
}

/// Everyday names whose program is called something else.
const KNOWN: &[(&str, &str)] = &[("edge", "msedge.exe"), ("microsoft edge", "msedge.exe"), ("chrome", "chrome.exe"), ("google chrome", "chrome.exe"), ("firefox", "firefox.exe"), ("word", "winword.exe"),
    ("excel", "excel.exe"), ("powerpoint", "powerpnt.exe"), ("outlook", "outlook.exe"), ("onenote", "onenote.exe"), ("teams", "ms-teams.exe"), ("notepad", "notepad.exe"),
    ("paint", "mspaint.exe"), ("calculator", "calc.exe"), ("file explorer", "explorer.exe"), ("explorer", "explorer.exe")];
const DOCUMENTS: &[&str] = &["txt", "md", "log", "csv", "tsv", "json", "xml", "yaml", "yml", "html", "htm", "pdf", "rtf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "one", "vsdx",
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "tif", "tiff", "heic", "mp3", "wav", "m4a", "mp4", "mov", "mkv", "avi", "eml", "msg", "ics", "vcf", "epub", "tex", "zip"];
/// These run something, or can.
const RUNS: &[&str] = &["exe", "com", "scr", "pif", "msi", "msp", "msix", "msixbundle", "appx", "appxbundle", "appinstaller", "bat", "cmd", "ps1", "psm1", "vbs", "vbe", "js", "jse", "wsf", "wsh", "hta", "lnk", "url",
    "reg", "inf", "cpl", "msc", "jar", "py", "pyw", "sh", "docm", "xlsm", "xlam", "pptm", "dotm", "iso", "img", "vhd", "vhdx", "gadget", "application", "library-ms", "search-ms", "settingcontent-ms"];

/// Browsers that open a page in a window of its own when asked to; else it becomes a tab of a window that is there.
pub fn has_new_window(app: &str) -> bool {
    matches!(app, "msedge.exe" | "chrome.exe" | "brave.exe" | "firefox.exe")
}

/// Whether the browser's address bar shows this page. It leaves out `https://`, `www.` and the last slash, and writes local
/// files with slashes.
pub fn same_page(shown: &str, page: &str) -> bool {
    let plain = |text: &str| {
        let mut out = Vec::new();
        let bytes = text.trim().as_bytes();
        let mut i = 0;
        while i < bytes.len() {
            match (bytes[i], bytes.get(i + 1..i + 3).and_then(|h| std::str::from_utf8(h).ok()).and_then(|h| u8::from_str_radix(h, 16).ok())) {
                (b'%', Some(b)) => { out.push(b); i += 2; }
                (b'\\', _) => out.push(b'/'),
                (b, _) => out.push(b),
            }
            i += 1;
        }
        let text = String::from_utf8_lossy(&out).into_owned();
        let rest = ["https://", "http://", "file:///"].iter().find_map(|p| text.get(..p.len()).filter(|t| t.eq_ignore_ascii_case(p)).map(|_| &text[p.len()..])).unwrap_or(&text);
        let rest = rest.strip_prefix("www.").unwrap_or(rest).trim_end_matches('/');
        // The name of a site has no upper case; a path has.
        let (site, path) = rest.split_at(rest.find('/').unwrap_or(rest.len()));
        format!("{}{path}", site.to_lowercase())
    };
    !plain(page).is_empty() && plain(shown) == plain(page)
}

fn file_name(path: &str) -> &str {
    path.rsplit(['\\', '/']).next().unwrap_or("")
}

fn extension(path: &str) -> String {
    // Windows ignores dots and spaces at the end: `setup.exe. ` is setup.exe.
    let name = file_name(path).trim_end_matches(['.', ' ']);
    name.rsplit_once('.').map(|(_, e)| e.to_lowercase()).unwrap_or_default()
}

/// A path of a local drive, whole: `C:\…`. Network paths would send the user's sign-in to that machine.
fn local(path: &str) -> bool {
    let b = path.as_bytes();
    b.len() > 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && matches!(b[2], b'\\' | b'/') && !path[2..].contains([':', '*', '?', '"', '<', '>', '|']) && !path.split(['\\', '/']).any(|part| part == "..") && !path.chars().any(char::is_control)
}

fn address(text: &str) -> bool {
    text.get(..8).is_some_and(|p| p.eq_ignore_ascii_case("https://")) && text.len() > 11 && text.len() < 2000 && !text.chars().any(|c| c.is_whitespace() || c.is_control() || matches!(c, '"' | '<' | '>' | '\\' | '^' | '`'))
        // `https://bank.com@evil.example` goes to evil.example.
        && !text[8..].split(['/', '?', '#']).next().unwrap_or("").contains('@')
}

/// `{app?, target?, newWindow?}` → what would be started and whether it may be.
pub fn decide(a: &Value, shell: &dyn Shell, blocked: &[String], allowed: &[String], only: &[String]) -> Start {
    let text = |k: &str| a[k].as_str().unwrap_or("").trim().to_string();
    let (app, mut target) = (text("app"), text("target"));
    if let Some(path) = target.get(..8).filter(|p| p.eq_ignore_ascii_case("file:///")).map(|_| target[8..].replace("%20", " ").replace('/', "\\")) {
        target = path;
    }
    // A whole path to a program that is not there: many are apps of the Store now, which have no such file. Its name finds them.
    let mut app = app;
    let nowhere = |p: &str| local(p) && extension(p) == "exe" && shell.is_folder(p).is_none();
    if nowhere(&target) && (app.is_empty() || file_name(&app).eq_ignore_ascii_case(file_name(&target))) {
        app = file_name(&std::mem::take(&mut target)).to_string();
    } else if nowhere(&app) {
        app = file_name(&app).to_string();
    }
    // The path of a program that Windows installed and that is allowed by its name, or known by it, is that name said longer.
    let same = |p: &str| { let exe = KNOWN.iter().find(|(n, _)| *n == app.to_lowercase()).map_or(app.as_str(), |(_, e)| e); app.is_empty() || file_name(exe).trim_end_matches(".exe").eq_ignore_ascii_case(file_name(p).to_lowercase().trim_end_matches(".exe")) };
    if local(&target) && extension(&target) == "exe" && shell.installed(&target.replace('/', "\\")) && same(&target)
        && (only.iter().any(|o| o.eq_ignore_ascii_case(file_name(&target))) || KNOWN.iter().any(|(_, e)| e.eq_ignore_ascii_case(file_name(&target)))) {
        app = std::mem::take(&mut target);
    }
    let mut start = Start { app: String::new(), file: String::new(), argument: None, shown: String::new(), verdict: Verdict::Yes };
    let no = |mut s: Start, why: String| { s.verdict = Verdict::No(why); s };
    if app.is_empty() && target.is_empty() {
        return no(start, "open needs an app, a file or an https address".into());
    }
    let mut review: Option<String> = None;
    let mut folder = false;
    let entry = if target.is_empty() { chosen(&app.to_lowercase()) } else { None };
    if !target.is_empty() && !address(&target) {
        if target.contains("://") {
            return no(start, format!("only https addresses can be opened, not {target}"));
        }
        if !local(&target) {
            return no(start, format!("give the whole path on this computer (C:\\…), not {target}"));
        }
        target = target.replace('/', "\\");
        let ext = extension(&target);
        match shell.is_folder(&target) {
            None => return no(start, format!("there is no file {target}")),
            Some(true) => folder = true,
            Some(false) if RUNS.contains(&ext.as_str()) => review = Some(format!("{} can run a program", file_name(&target))),
            Some(false) if DOCUMENTS.contains(&ext.as_str()) => {}
            Some(false) => return no(start, format!("{} is not a document PKM may open", file_name(&target))),
        }
    }
    let runs = review.is_some();
    // The program: the named one, else what Windows opens this with.
    let program = if app.is_empty() {
        if folder { shell.program("explorer.exe") } else if runs { Some(target.clone()) } else if address(&target) { shell.handler("https") } else { shell.handler(&format!(".{}", extension(&target))) }
    } else if local(&app) {
        if shell.is_folder(&app) != Some(false) || extension(&app) != "exe" {
            return no(start, format!("there is no program {app}"));
        }
        if !shell.installed(&app) {
            review = Some(format!("{} is not one of the installed programs", file_name(&app)));
        }
        Some(app.replace('/', "\\"))
    } else {
        let name = app.to_lowercase();
        let exe = KNOWN.iter().find(|(n, _)| *n == name).map(|(_, e)| e.to_string()).unwrap_or_else(|| if name.ends_with(".exe") { name.clone() } else { format!("{name}.exe") });
        if exe.contains(['\\', '/', '"', ':', '*', '?', '<', '>', '|']) {
            return no(start, format!("{app} is not the name of a program"));
        }
        match if entry.is_some() { None } else { shell.program(&exe) } {
            None if entry.is_some() => Some(exe),
            Some(path) => {
                if !shell.installed(&path) {
                    review = Some(format!("{exe} is not one of the ordinary installed programs"));
                }
                Some(path)
            }
            None => return no(start, format!("the program {app} was not found on this computer")),
        }
    };
    start.app = program.as_deref().map(file_name).unwrap_or("").to_lowercase();
    let there = WindowInfo { app: start.app.clone(), class: if start.app == "explorer.exe" { "CabinetWClass".into() } else { String::new() }, ..Default::default() };
    start.shown = match (target.is_empty(), start.app.is_empty()) {
        (true, _) => program.clone().unwrap_or_default(),
        (_, true) => target.clone(),
        _ if runs && app.is_empty() => target.clone(),
        _ => format!("{target} in {}", start.app),
    };
    // The same rules as for its window once it is open.
    if let Some(why) = policy::refusal(&there, blocked, allowed).or_else(|| policy::outside(&there, only)) {
        return no(start, why);
    }
    let fresh = a["newWindow"] == true && has_new_window(&start.app);
    match (app.is_empty() && !fresh, program) {
        (false, Some(path)) => {
            let quoted = (!target.is_empty()).then(|| format!("\"{target}\""));
            start.argument = match (fresh, quoted) {
                (true, q) => Some(format!("{}new-window {}", if start.app == "firefox.exe" { "-" } else { "--" }, q.unwrap_or_default()).trim_end().into()),
                (false, q) => q,
            };
            start.file = entry.unwrap_or(path);
        }
        _ => start.file = target,
    }
    if let Some(why) = review {
        start.verdict = Verdict::Review(why);
    }
    start
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// A computer with Edge, Notepad, VS Code and something from Downloads.
    struct Pc;

    impl Shell for Pc {
        fn program(&self, exe: &str) -> Option<String> {
            Some(match exe {
                "msedge.exe" => r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                "notepad.exe" => r"C:\Windows\System32\notepad.exe",
                "explorer.exe" => r"C:\Windows\explorer.exe",
                "powershell.exe" => r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe",
                "code.exe" => r"C:\Users\me\AppData\Local\Programs\Microsoft VS Code\Code.exe",
                "game.exe" => r"D:\stuff\game.exe",
                _ => return None,
            }.into())
        }
        fn handler(&self, kind: &str) -> Option<String> {
            match kind { "https" | ".html" => self.program("msedge.exe"), ".txt" => self.program("notepad.exe"), ".md" => self.program("code.exe"), _ => None }
        }
        fn is_folder(&self, path: &str) -> Option<bool> {
            if path.contains("missing") { None } else { Some(path.ends_with("Documents")) }
        }
        fn installed(&self, path: &str) -> bool {
            path.starts_with(r"C:\Windows\") || path.starts_with(r"C:\Program Files") || path.contains(r"\AppData\Local\Programs\")
        }
    }

    fn ask(a: Value) -> Start {
        decide(&a, &Pc, &["code.exe".into(), "powershell.exe".into()], &[], &[])
    }

    #[test]
    fn the_address_bar_shows_a_page_in_its_own_way() {
        for (shown, page) in [("contoso.com/expenses", "https://www.contoso.com/expenses/"), ("Contoso.com", "https://contoso.com"), ("C:/Users/me/a b.html", r"C:\Users\me\a b.html"),
            ("file:///C:/Users/me/a%20b.html", r"C:\Users\me\a b.html"), ("contoso.com/q?x=1&y=%E4%BD%A0", "https://contoso.com/q?x=1&y=你")] {
            assert!(same_page(shown, page), "{shown} {page}");
        }
        for (shown, page) in [("contoso.com/a", "https://contoso.com/b"), ("contoso.com/A", "https://contoso.com/a"), ("contoso.com/?id=1", "https://contoso.com/?id=2"), ("", "https://contoso.com"), ("", "")] {
            assert!(!same_page(shown, page), "{shown} {page}");
        }
    }

    #[test]
    fn a_page_a_program_and_an_address_are_opened() {
        let page = r"C:\Users\someone\Local\pkm-desktop-test.html";
        let s = ask(json!({ "app": "Microsoft Edge", "target": page, "newWindow": true }));
        assert_eq!((s.app.as_str(), s.verdict.clone(), s.argument.as_deref()), ("msedge.exe", Verdict::Yes, Some(format!("--new-window \"{page}\"").as_str())));
        assert!(s.file.ends_with("msedge.exe") && s.shown == format!("{page} in msedge.exe"));
        let s = ask(json!({ "target": "file:///C:/Users/me/my%20page.html" }));
        assert_eq!((s.file.as_str(), s.argument, s.verdict), (r"C:\Users\me\my page.html", None, Verdict::Yes), "with the program Windows opens it with");
        assert_eq!(ask(json!({ "app": "notepad" })).verdict, Verdict::Yes);
        assert_eq!(ask(json!({ "target": "https://github.com/qizhu8" })).app, "msedge.exe");
        assert_eq!(ask(json!({ "target": r"C:\Users\me\Documents" })).app, "explorer.exe");
    }

    #[test]
    fn a_program_that_moved_into_the_store_is_found_by_its_name() {
        let go = |a: serde_json::Value| decide(&a, &Pc, &[], &[], &[]);
        for a in [json!({ "target": r"C:\missing\notepad.exe" }), json!({ "app": r"C:\missing\Notepad.exe" }), json!({ "app": "notepad.exe", "target": r"C:\missing\notepad.exe" })] {
            let s = go(a.clone());
            assert_eq!((s.app.as_str(), s.argument, s.verdict), ("notepad.exe", None, Verdict::Yes), "{a}");
        }
        assert!(matches!(go(json!({ "target": r"C:\missing\nobody.exe" })).verdict, Verdict::No(why) if why.contains("was not found")));
        assert!(matches!(go(json!({ "target": r"C:\missing\a.txt" })).verdict, Verdict::No(why) if why.contains("there is no file")));
    }

    #[test]
    fn the_block_list_and_the_app_limit_decide_about_what_is_started() {
        let no = |s: Start| matches!(s.verdict, Verdict::No(_));
        assert!(no(ask(json!({ "app": "powershell" }))) && no(ask(json!({ "app": "code.exe" }))));
        assert!(no(ask(json!({ "target": r"C:\a\readme.md" }))), "it would open in a blocked program");
        let limited = |a: Value| decide(&a, &Pc, &[], &[], &["notepad.exe".into()]);
        assert_eq!(limited(json!({ "app": "Notepad", "target": r"C:\a\b.txt" })).verdict, Verdict::Yes);
        assert!(no(limited(json!({ "target": "https://example.com" }))) && no(limited(json!({ "target": r"C:\a\b.pdf" }))), "also when nobody knows what would open it");
    }

    #[test]
    fn what_can_run_something_needs_the_user_and_odd_targets_are_refused() {
        for target in [r"C:\Users\me\Downloads\setup.exe", r"C:\a\b.PS1", r"C:\a\b.bat", r"C:\a\b.msi", r"C:\a\b.lnk", r"C:\a\report.docm", r"C:\a\setup.exe. "] {
            assert!(matches!(ask(json!({ "target": target })).verdict, Verdict::Review(_)), "{target}");
        }
        assert!(matches!(ask(json!({ "app": "game" })).verdict, Verdict::Review(_)), "not where programs are installed");
        assert!(matches!(ask(json!({ "app": r"D:\stuff\game.exe" })).verdict, Verdict::Review(_)));
        for a in [json!({}), json!({ "target": "http://example.com" }), json!({ "target": "javascript:alert(1)" }), json!({ "target": r"\\server\share\a.txt" }), json!({ "target": "//server/a.txt" }), json!({ "target": "notes.txt" }),
            json!({ "target": r"C:\missing.txt" }), json!({ "target": r"C:\a\b.xyz" }), json!({ "target": r"C:\a\b.txt:hidden" }), json!({ "app": r"C:\Program Files\..\stuff\game.exe" }), json!({ "target": "https://bank.com@evil.example/" }), json!({ "target": "https://a.com/\" --x" }),
            json!({ "app": "nothing" }), json!({ "app": "cmd /c calc" }), json!({ "app": "notepad", "target": "C:\\a\\\" --flag.txt" }), json!({ "target": "ms-settings:" })] {
            assert!(matches!(ask(a.clone()).verdict, Verdict::No(_)), "{a}");
        }
    }
}
