//! Names of the user's files and documents in a picture: they are covered before it leaves the computer, unless his task names them. A program shows them in
//! its title, on tabs, in a status bar, in a list of what was open last and in fields with a path. Nothing is read from the picture: the window's title and its
//! elements say what stands where. What they do not tell, such as text a program draws itself, cannot be covered.
use super::frame::Bgra;
use super::{Node, Rect};

/// Names nobody has given: a new, empty page.
const PLAIN: [&str; 34] = ["untitled", "unnamed", "new", "document", "book", "workbook", "presentation", "drawing", "sheet", "image", "home", "start", "inbox", "settings", "help",
    "无标题", "未命名", "新建", "文档", "工作簿", "演示文稿", "图像", "主页", "开始", "收件箱", "设置", "帮助", "new tab", "新标签页", "unbenannt", "sans titre", "sin título", "名称未設定", "無題"];
const KINDS: [&str; 62] = ["png", "jpg", "jpeg", "gif", "bmp", "webp", "tif", "tiff", "heic", "ico", "svg", "psd", "ai", "paint", "doc", "docx", "xls", "xlsx", "xlsm", "ppt", "pptx", "pdf", "txt", "md", "rtf",
    "odt", "ods", "odp", "csv", "tsv", "json", "xml", "html", "htm", "zip", "7z", "rar", "mp3", "mp4", "wav", "mov", "mkv", "one", "vsd", "vsdx", "log", "dwg", "dxf", "stl", "obj", "3mf", "step", "stp", "iges", "igs",
    "sldprt", "sldasm", "easm", "eprt", "edrw", "fcstd", "msg"];
const RECENT: [&str; 11] = ["recent", "last opened", "最近", "最近使用", "zuletzt", "récent", "reciente", "history", "历史记录", "pinned", "已固定"];
/// A thing with a name of its own; what holds others is not covered as a whole.
const SMALL: [&str; 13] = ["text", "button", "hyperlink", "list item", "tree item", "tab item", "menu item", "data item", "edit", "combo box", "status bar", "split button", "header item"];
const ENTRY: [&str; 7] = ["list item", "tree item", "menu item", "data item", "hyperlink", "button", "text"];

fn low(t: &str) -> String { t.trim().to_lowercase() }
/// Without the signs for "changed" and what is said about it in brackets.
fn bare(t: &str) -> String {
    let t = t.trim().trim_start_matches(['*', '•', '●', '[']).trim_end_matches(['*', '•', '●', ']']).trim();
    let t = t.split(" [").next().unwrap_or(t);
    let t = if t.ends_with(')') { t.rsplit_once(" (").map_or(t, |(a, _)| a) } else { t };
    t.trim().to_string()
}
fn plain(t: &str) -> bool {
    let t = low(t);
    let t = t.trim_end_matches(|c: char| c.is_ascii_digit() || c == ' ' || c == '-' || c == '_');
    t.is_empty() || PLAIN.contains(&t) || t.split_whitespace().all(|w| PLAIN.contains(&w) || w.chars().all(|c| c.is_ascii_digit()))
}
fn stem(t: &str) -> &str { t.rsplit_once('.').filter(|(a, b)| !a.trim().is_empty() && KINDS.contains(&low(b).as_str())).map_or(t, |(a, _)| a) }
/// It is or has the name of a file, or a path.
pub fn file_like(t: &str) -> bool {
    let b = t.as_bytes();
    let drive = (0..b.len().saturating_sub(2)).any(|i| b[i].is_ascii_alphabetic() && b[i + 1] == b':' && (b[i + 2] == b'\\' || b[i + 2] == b'/' && b.get(i + 3) != Some(&b'/')) && (i == 0 || !b[i - 1].is_ascii_alphanumeric()));
    drive || t.contains("\\\\") || t.contains("/home/") || t.contains("/Users/")
        || t.split(|c: char| c.is_whitespace() || "\"“”‘’',;()[]<>|*".contains(c)).any(|w| w.rsplit_once('.').is_some_and(|(a, e)| !a.trim_matches('.').is_empty() && KINDS.contains(&low(e.trim_end_matches(['.', ':'])).as_str())))
}
/// Whether this part of a title is the program: called like its file, or like what it says it is.
fn program(part: &str, app: &str, said: &[String]) -> bool {
    let flat = |t: &str| t.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect::<String>();
    let (p, a) = (flat(part), flat(app.trim_end_matches(".exe").trim_end_matches(".EXE")));
    if p.is_empty() { return true; }
    said.iter().any(|s| flat(s) == p) || a.chars().count() > 2 && (p.contains(&a) || a.contains(&p) && p.chars().count() > 3)
        || part.split_whitespace().map(flat).any(|w| w.chars().count() > 3 && a.contains(&w))
}
/// The parts of a title that are not the program. `sure`: the title names the program as well, so that the rest is what is open.
fn open_in(title: &str, app: &str, said: &[String]) -> (Vec<String>, bool) {
    let mut parts: Vec<&str> = vec![title];
    for by in [" - ", " – ", " — ", " | ", ": "] { parts = parts.into_iter().flat_map(|p| p.split(by)).collect(); }
    let all = parts.len();
    let mut rest: Vec<&str> = parts.iter().copied().filter(|p| !program(p, app, said)).collect();
    let mut sure = rest.len() < all;
    // It is called otherwise than its file: then the last part is the program, as nearly everywhere.
    if !sure && all > 1 {
        if rest.iter().any(|p| file_like(p) || p.trim().starts_with('[')) { rest.retain(|p| file_like(p) || p.trim().starts_with('[')); } else { rest.pop(); }
        sure = true;
    }
    (rest.into_iter().map(bare).filter(|p| !p.is_empty()).collect(), sure)
}

/// The document a title names: none for a page without a name of its own, and when it only names a program.
pub fn named(title: &str, app: &str) -> Option<String> {
    let (parts, sure) = open_in(title, app, &[]);
    parts.into_iter().find(|p| !plain(p) && (sure || file_like(p)))
}

const PLACES: [&str; 13] = ["home", "start", "inbox", "settings", "help", "new tab", "主页", "开始", "收件箱", "设置", "帮助", "新标签页", ""];
/// A page that has no name yet: "Untitled", "无标题".
pub fn untitled(title: &str, app: &str) -> bool { let (parts, sure) = open_in(title, app, &[]); sure && parts.iter().any(|p| plain(p) && !PLACES.contains(&low(p).as_str())) }

/// A window whose title may name something.
pub struct Titled { pub title: String, pub app: String, pub said: Vec<String>, pub rect: Rect, pub scale: f64, /// A program's own window, no dialog.
    pub main: bool }
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Of { Window(usize), Node(usize) }
#[derive(Default, Debug)]
pub struct Found { /// On the screen.
    pub rects: Vec<Rect>, /// In which window each of them is: its number in `windows`, or an element of it.
    pub of: Vec<Of>, /// What was covered, for whoever sends words.
    pub names: Vec<String> }

/// `task`: the user's own words; what they name stays. `hidden`: names that are always his, such as that of a file that packs a viewer with a model of his.
pub fn find(windows: &[Titled], nodes: &[Node], task: &str, hidden: &[String]) -> Found {
    let task = low(task);
    let flat = |t: &str| t.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect::<String>();
    let hidden: Vec<String> = hidden.iter().map(|h| flat(h)).filter(|h| h.chars().count() > 1).collect();
    let his = |t: &str| { let t = flat(t); hidden.iter().any(|h| t.contains(h)) };
    let named = |t: &str| {
        let last = bare(t.rsplit(['\\', '/']).next().unwrap_or(t));
        // "Plan.docx · 3 pages": the name ends with its kind.
        let end = last.match_indices('.').find_map(|(i, _)| { let kind: String = last[i + 1..].chars().take_while(|c| c.is_alphanumeric()).collect(); (i > 0 && KINDS.contains(&low(&kind).as_str())).then_some(i) });
        let s = low(&last[..end.unwrap_or(last.len())]);
        s.chars().count() > 2 && task.contains(&s)
    };
    let mut out = Found::default();
    let mut titles: Vec<String> = Vec::new();
    // Every part, also "Untitled": where it stands on a tab, its neighbours are documents, too.
    let mut tabs: Vec<String> = Vec::new();
    for (at, w) in windows.iter().enumerate() {
        out.of.resize(out.rects.len(), Of::Window(at.saturating_sub(1)));
        if his(&w.title) {
            strip(w, nodes, std::slice::from_ref(&w.title), &mut out.rects);
            out.names.push(w.title.clone());
            continue;
        }
        let (parts, sure) = open_in(&w.title, &w.app, &w.said);
        // A window of its own that says nothing of a program: it may be called like what is open in it. Only the title goes, it may as well be the program in his language.
        if w.main && !sure && parts.iter().any(|p| !plain(p) && !named(p) && !file_like(p)) { strip(w, nodes, &parts, &mut out.rects); continue; }
        tabs.extend(parts.iter().map(|p| low(stem(p))));
        let private: Vec<String> = parts.into_iter().filter(|p| !plain(p) && !named(p) && (sure && w.main || file_like(p))).collect();
        if !private.is_empty() { strip(w, nodes, &private, &mut out.rects); }
        titles.extend(private);
    }
    out.of.resize(out.rects.len(), Of::Window(windows.len().saturating_sub(1)));
    let about = |t: &str| titles.iter().any(|n| { let (t, n) = (low(t), low(n)); let s = low(stem(&n)); if s.chars().count() < 4 { t == n || t == s } else { t.contains(&s) } });
    let within = |i: usize, role: &str| { let mut at = nodes[i].parent; let mut steps = 0; while let Some(p) = at { if nodes.get(p).is_none_or(|_| steps > 80) { break; } if nodes[p].element.role == role { return true; } at = nodes[p].parent; steps += 1; } false };
    // Tabs of documents: one is what the title names, or has a file's name. The tabs of a ribbon are none.
    let rows: Vec<Option<usize>> = nodes.iter().filter(|n| n.element.role == "tab item" && (file_like(&n.element.name) || tabs.contains(&low(stem(&bare(&n.element.name)))))).map(|n| n.parent).collect();
    // Lists of what was open last, and lists of files.
    let recent = |t: &str| { let t = low(t); t.chars().count() < 40 && RECENT.iter().any(|r| t.contains(r)) };
    let holders: Vec<usize> = (0..nodes.len()).filter(|&i| recent(&nodes[i].element.name) && !SMALL.contains(&nodes[i].element.role.as_str())).collect();
    let mut lists: Vec<usize> = Vec::new();
    for p in nodes.iter().filter(|n| matches!(n.element.role.as_str(), "list item" | "data item" | "tree item")).filter_map(|n| n.parent) {
        if lists.contains(&p) { continue; }
        let (mut files, mut all) = (0, 0);
        for n in nodes.iter().filter(|n| n.parent == Some(p) && ENTRY.contains(&n.element.role.as_str())) { all += 1; files += usize::from(file_like(&n.element.name)); }
        if files > 0 && files * 3 >= all { lists.push(p); }
    }
    let mut heading: Option<(Option<usize>, Rect)> = None;
    for (i, n) in nodes.iter().enumerate() {
        let e = &n.element;
        let word = format!("{} {}", e.name, if e.role == "document" || e.password { "" } else { e.value.as_deref().unwrap_or("") });
        if e.role == "text" || e.role == "group" || e.role == "header" { heading = if recent(&e.name) { Some((n.parent, e.rect)) } else if heading.is_some_and(|h| h.0 == n.parent && e.rect.y <= h.1.y) { None } else { heading }; }
        if !SMALL.contains(&e.role.as_str()) || e.rect.width < 4 || e.rect.height < 4 || word.trim().is_empty() || plain(&bare(&e.name)) && e.value.as_deref().unwrap_or("").is_empty() || recent(&e.name) { continue; }
        // A field of many lines is what he works on.
        let scale = windows.first().map_or(1.0, |w| w.scale);
        if e.role == "edit" && e.rect.height as f64 > 60.0 * scale { continue; }
        let entry = ENTRY.contains(&e.role.as_str());
        let after = heading.is_some_and(|(p, h)| entry && e.role != "text" && (n.parent == p || n.parent.is_some_and(|x| nodes[x].parent == p)) && e.rect.y >= h.y);
        let page = within(i, "document");
        let hit = his(&word) || e.role == "tab item" && rows.contains(&n.parent)
            || (if page { matches!(e.role.as_str(), "list item" | "tree item" | "tab item" | "menu item") } else { true }) && file_like(&word)
            || !page && about(&word)
            || entry && (after || n.parent.is_some_and(|p| lists.contains(&p)) || holders.iter().any(|&h| { let mut at = n.parent; let mut k = 0; while let Some(p) = at { if p == h { return true; } if k > 80 { break; } k += 1; at = nodes.get(p).and_then(|x| x.parent); } false }));
        if hit && (his(&word) || !named(&e.name) && !(e.name.trim().is_empty() && named(&word))) {
            // What a status bar says beside it stays; each of its parts is looked at by itself.
            let mut parts = vec![e.rect];
            if e.role == "status bar" { for c in nodes.iter().filter(|c| c.parent == Some(i) && c.element.role != "text" && !c.element.name.trim().is_empty()) { parts = parts.into_iter().flat_map(|r| super::pieces::without(r, c.element.rect)).collect(); } }
            out.of.extend(parts.iter().map(|_| Of::Node(i)));
            out.rects.extend(parts);
            out.names.push(if e.name.trim().is_empty() || e.role == "edit" { e.value.clone().unwrap_or_default() } else { e.name.clone() });
        }
    }
    out.names.extend(titles);
    out.names.retain(|n| !n.trim().is_empty() && !plain(&bare(n)));
    out.names.sort();
    out.names.dedup();
    out
}
/// What the titles of other windows name. One common word is left out: it would be missed on a button of the program that is learned.
pub fn elsewhere(windows: &[Titled], task: &str) -> Vec<String> {
    let task = low(task);
    let telling = |p: &str| p.split_whitespace().count() > 1 || p.chars().filter(|c| *c as u32 > 0x3040).count() > 3;
    let mut out: Vec<String> = windows.iter().flat_map(|w| { let (parts, sure) = open_in(&w.title, &w.app, &w.said); parts.into_iter().filter(move |p| file_like(p) || sure && telling(p)) })
        .filter(|p| { let s = low(stem(p)); !plain(p) && !(s.chars().count() > 2 && task.contains(&s)) }).collect();
    out.sort();
    out.dedup();
    out
}
/// The title of the window: beside its buttons and other things without a private name, all of it.
fn strip(w: &Titled, nodes: &[Node], names: &[String], out: &mut Vec<Rect>) {
    let px = |n: f64| (n * w.scale) as i32;
    let bar = Rect { height: px(32.0).min(w.rect.height), width: (w.rect.width - px(140.0)).max(w.rect.width / 2), ..w.rect };
    let has = |t: &str| names.iter().any(|n| low(t).contains(&low(n)));
    // The program tells where its title stands.
    let said: Vec<Rect> = nodes.iter().map(|n| &n.element).filter(|e| matches!(e.role.as_str(), "text" | "tab item") && has(&e.name) && e.rect.height > 4 && e.rect.y < w.rect.y + px(56.0)).map(|e| e.rect).collect();
    if !said.is_empty() { return out.extend(said); }
    let mut free = vec![(bar.x, bar.x + bar.width)];
    for e in nodes.iter().map(|n| &n.element).filter(|e| matches!(e.role.as_str(), "button" | "split button" | "menu item" | "tab item" | "edit" | "combo box" | "check box") && e.rect.intersect(bar).is_some() && !has(&e.name)) {
        let (a, b) = (e.rect.x, e.rect.x + e.rect.width);
        free = free.into_iter().flat_map(|(x, y)| [(x, y.min(a)), (x.max(b), y)]).filter(|(x, y)| y - x > 3).collect();
        free.sort();
        free.dedup();
    }
    out.extend(free.into_iter().map(|(x, y)| Rect { x, width: y - x, ..bar }));
}

/// Fills it with the colour most of it has: nothing else in the picture moves, and nobody takes the place for something to press.
pub fn cover(shot: &mut Bgra, at: Rect) {
    let whole = Rect { x: 0, y: 0, width: shot.width as i32, height: shot.height as i32 };
    let Some(r) = whole.intersect(at) else { return };
    let mut count: std::collections::HashMap<[u8; 3], u32> = std::collections::HashMap::new();
    let row = |y: i32| (y as usize * whole.width as usize + r.x as usize) * 4..(y as usize * whole.width as usize + (r.x + r.width) as usize) * 4;
    for y in r.y..r.y + r.height { for p in shot.data[row(y)].chunks_exact(4) { *count.entry([p[0], p[1], p[2]]).or_default() += 1; } }
    let Some((c, _)) = count.into_iter().max_by_key(|(c, n)| (*n, *c)) else { return };
    for y in r.y..r.y + r.height { shot.data[row(y)].chunks_exact_mut(4).for_each(|p| p.copy_from_slice(&[c[0], c[1], c[2], 255])); }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::Element;
    fn n(role: &str, name: &str, r: [i32; 4], parent: usize) -> Node { Node { element: Element { role: role.into(), name: name.into(), rect: Rect { x: r[0], y: r[1], width: r[2], height: r[3] }, enabled: true, ..Default::default() }, parent: Some(parent) } }
    fn root(title: &str) -> Node { Node { parent: None, ..n("window", title, [0, 0, 900, 600], 0) } }
    fn win(title: &str, app: &str) -> Vec<Titled> { vec![Titled { title: title.into(), app: app.into(), said: vec![], rect: Rect { x: 0, y: 0, width: 900, height: 600 }, scale: 1.0, main: true }] }
    fn names(title: &str, app: &str, nodes: Vec<Node>, task: &str) -> Vec<String> { find(&win(title, app), &nodes, task, &[]).names }

    #[test]
    fn a_title_is_the_document_and_the_program() {
        for (title, app, is) in [("Blue Heron.docx - Word", "WINWORD.EXE", vec!["Blue Heron.docx"]), ("*Blue Heron - Notepad", "notepad.exe", vec!["Blue Heron"]), ("eDrawings Viewer - [Blue Heron.EASM]", "a7.exe", vec!["Blue Heron.EASM"]),
            ("蓝鹭 - 记事本", "notepad.exe", vec!["蓝鹭"]), ("Untitled - Paint", "mspaint.exe", vec![]), ("无标题 - 画图", "mspaint.exe", vec![]), ("Calculator", "CalculatorApp.exe", vec![]), ("Save As", "mspaint.exe", vec![]), ("Document1 - Word", "WINWORD.EXE", vec![]), ("Untitled Document 1 - gedit", "gedit.exe", vec![])] {
            assert_eq!(names(title, app, vec![root(title)], ""), is.iter().map(|s| s.to_string()).collect::<Vec<_>>(), "{title}");
        }
        assert!(names("Blue Heron.docx - Word", "WINWORD.EXE", vec![], "Write a line below the text of Blue Heron").is_empty(), "his task names it");
    }
    #[test]
    fn tabs_status_recent_and_paths_are_found_and_the_tools_stay() {
        let nodes = vec![root("Untitled - Notepad"), n("tab", "", [0, 0, 500, 30], 0), n("tab item", "Untitled", [0, 0, 100, 30], 1), n("tab item", "Letter to Anna", [100, 0, 100, 30], 1),
            n("tab", "", [0, 30, 500, 30], 0), n("tab item", "Insert", [0, 30, 50, 30], 4), n("button", "Export as PDF", [0, 60, 50, 20], 0), n("status bar", "C:\\Users\\x\\heron.txt", [0, 580, 900, 20], 0),
            n("list", "Recent files", [0, 100, 300, 200], 0), n("list item", "Heron plan", [0, 100, 300, 20], 8), n("button", "Open", [0, 320, 50, 20], 0), n("document", "Text", [0, 340, 900, 200], 0), n("text", "see report.pdf", [0, 350, 200, 20], 11)];
        assert_eq!(names("Untitled - Notepad", "notepad.exe", nodes, ""), ["C:\\Users\\x\\heron.txt", "Heron plan", "Letter to Anna"]);
    }
    #[test]
    fn a_list_of_files_is_covered_as_a_whole_and_a_heading_says_what_follows() {
        let nodes = vec![root("Open"), n("list", "Items", [0, 0, 300, 90], 0), n("list item", "a.docx", [0, 0, 300, 20], 1), n("list item", "Heron", [0, 20, 300, 20], 1), n("text", "最近使用的文件", [0, 100, 300, 20], 0), n("hyperlink", "Tax", [0, 120, 300, 20], 0), n("text", "Templates", [300, 90, 300, 20], 0), n("hyperlink", "Blank", [300, 120, 300, 20], 0)];
        assert_eq!(names("Open", "mspaint.exe", nodes, ""), ["Heron", "Tax", "a.docx"]);
    }
    #[test]
    fn the_title_is_covered_beside_its_buttons() {
        let f = find(&win("Heron - Paint", "mspaint.exe"), &[root("Heron - Paint"), n("button", "Undo", [40, 4, 30, 24], 0)], "", &[]);
        assert_eq!(f.rects.iter().map(|r| (r.x, r.width)).collect::<Vec<_>>(), [(0, 40), (70, 690)]);
    }
    #[test]
    fn titles_of_other_windows_are_known_by_what_they_name() {
        let all: Vec<Titled> = [("Tax 2026.xlsx - Excel", "EXCEL.EXE"), ("Letter to Anna - Notepad", "notepad.exe"), ("给安娜的信 - 记事本", "notepad.exe"), ("Layers - Notepad", "notepad.exe"), ("Task Manager", "Taskmgr.exe"), ("Untitled - Paint", "mspaint.exe"), ("Trip plan - Word", "WINWORD.EXE")].iter().flat_map(|(t, a)| win(t, a)).collect();
        assert_eq!(elsewhere(&all, "Print the trip plan"), ["Letter to Anna", "Tax 2026.xlsx", "给安娜的信"]);
    }
    #[test]
    fn a_packed_viewer_is_called_like_his_drawing() {
        // Its file, its title and a line in it have the name; also when his task says it, for he chose it as a program.
        for title in ["Blue_Heron 7", "Blue Heron 7 - Viewer", "Viewer - Blue Heron 7"] {
            let f = find(&win(title, "Blue Heron 7.exe"), &[root(title), n("text", "Parts of Blue Heron 7", [0, 200, 90, 20], 0)], "Learn Blue Heron 7", &["blue heron 7".into()]);
            assert_eq!((f.rects.len(), f.names.len()), (2, 2), "{title}");
        }
        // Nobody knows whether this is the program in his language: the title goes, its name is no secret elsewhere.
        let f = find(&win("计算器", "calc.exe"), &[root("计算器")], "", &[]);
        assert_eq!((f.rects.len(), f.names.len()), (1, 0));
    }
    #[test]
    fn a_dialog_is_called_like_what_it_is_for() {
        let dialog = |title: &str| vec![Titled { main: false, ..win(title, "kolourpaint.exe").remove(0) }];
        assert!(find(&dialog("Document Properties — KolourPaint"), &[], "", &[]).rects.is_empty());
        assert_eq!(find(&dialog("Properties of heron.png — KolourPaint"), &[], "", &[]).names, ["Properties of heron.png"]);
    }
    #[test]
    fn a_status_bar_keeps_what_else_it_says() {
        let nodes = [root("Untitled - gedit"), n("status bar", "Saving “/home/x/heron.txt”", [0, 580, 900, 20], 0), n("button", "Tab Width: 8", [600, 580, 100, 20], 1), n("button", "heron.txt", [700, 580, 100, 20], 1)];
        let f = find(&win("Untitled - gedit", "gedit.exe"), &nodes, "", &[]);
        assert!(!f.rects.iter().any(|r| r.contains(crate::core::Point { x: 650, y: 590 })));
        for x in [50, 750, 850] { assert!(f.rects.iter().any(|r| r.contains(crate::core::Point { x, y: 590 })), "{x}"); }
        assert_eq!(f.rects.len(), f.of.len());
    }
    #[test]
    fn filled_with_the_colour_around() {
        let mut b = Bgra { width: 10, height: 4, data: [[9, 9, 9, 255]; 40].concat() };
        b.data[4 * 12..4 * 14].copy_from_slice(&[0, 0, 0, 255, 0, 0, 0, 255]);
        cover(&mut b, Rect { x: 0, y: 1, width: 9, height: 2 });
        assert!(b.data.chunks(4).all(|p| p == [9, 9, 9, 255]));
    }
}
