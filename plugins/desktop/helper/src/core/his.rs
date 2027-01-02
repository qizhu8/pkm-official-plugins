//! What is the user's stays as it is: a document that was there before the task, or has something in it that nobody of the task put there, is changed only when
//! the task names it or he said yes; a file that exists already is written over only so, too; and the keys go to the window they are meant for. Asked right
//! before each input, here, so that it holds for every way a task begins, also for an agent that steers by itself and for a kept way without a model.
//!
//! What cannot be told here (what the task's sentence names) is asked by the reason: `HIS: …`, `REPLACE: …`, `FRONT: …`. PKM answers it with `keep.allow`, or he does.

use super::keys::{self, Key};
use super::{Desktop, Element};

/// A document: the window it is in and what the window calls it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Page { pub window: isize, pub name: String }

#[derive(Default)]
pub struct Keep {
    pub on: bool,
    /// The task is a question: nothing is written for it, in no document.
    pub asks: bool,
    /// Windows that were open before it, with their documents.
    pub before: Vec<Page>,
    /// PKM may change them: they were empty when it came, or it was allowed. With their text after its last input.
    pub mine: Vec<(Page, Option<u64>)>,
    /// What PKM itself typed into pages in this task, the newest last.
    pub typed: Vec<String>,
    /// Of these the ones that were not empty when PKM came: his own unsaved text can be in them.
    pub shared: Vec<Page>,
    /// Windows whose unsaved text may be thrown away.
    pub drops: Vec<isize>,
    /// Windows in which the mouse may drag: a view that is turned.
    pub turns: Vec<isize>,
    /// He said no to that: nothing is clicked on the model there either.
    pub still: Vec<isize>,
    /// Whether one paints in this window, with its title then.
    paints: Vec<(isize, String, bool)>,
    /// Files that may be written over.
    pub files: Vec<String>,
    /// The windows there were when PKM last did something: a window of its own that came since is what it asked for.
    pub last: Vec<isize>,
    /// The window in front when that was over.
    pub front: Option<isize>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Content { /// No document: a calculator, a dialog, a list.
    None, Empty, Full, /// It does not tell.
    Unknown }

fn low(t: &str) -> String { t.trim().to_lowercase() }
fn hash(t: &str) -> u64 { use std::hash::{Hash, Hasher}; let mut h = std::collections::hash_map::DefaultHasher::new(); t.split_whitespace().collect::<Vec<_>>().join(" ").hash(&mut h); h.finish() }

/// What the title calls the document; "" for one nobody has named, and for a window that shows none.
pub fn document(title: &str, app: &str) -> String { super::cover::named(title, app).unwrap_or_default() }

/// What is in the page of the window in front.
pub fn content(d: &dyn Desktop) -> (Content, Option<u64>) {
    let Some(all) = d.texts() else { return (Content::Unknown, None) };
    let pages: Vec<_> = all.iter().filter(|t| t.fixed != Some(true) && (t.role == "document" || t.role == "edit" && t.rect.height > 60)).collect();
    if pages.is_empty() { return (Content::None, None) }
    let text: String = pages.iter().filter_map(|t| t.text.as_deref()).collect::<Vec<_>>().join("\n");
    let h = Some(hash(&text));
    if !text.trim().is_empty() { (Content::Full, h) } else if pages.iter().any(|t| t.text.is_none()) { (Content::Unknown, h) } else { (Content::Empty, h) }
}

/// These keys only go somewhere, open or close something, copy or choose: nothing is another thing after them.
pub fn quiet(chord: &[Key], in_page: bool) -> bool {
    // Larger, smaller, as it was: only the view. In a text the same keys can be a hyphen or a small letter.
    const VIEW: [Key; 7] = [Key::Vk(keys::VK_ADD), Key::Vk(keys::VK_OEM_PLUS), Key::Vk(0x6D), Key::Vk(0xBD), Key::Vk(0x30), Key::Char('+'), Key::Char('-')];
    let has = |v: u16| chord.contains(&Key::Vk(v));
    let (ctrl, alt) = (has(keys::VK_CONTROL), has(keys::VK_MENU));
    let rest: Vec<_> = chord.iter().filter(|k| !keys::is_modifier(**k)).collect();
    if rest.is_empty() || alt && !ctrl { return true }
    if ctrl && !in_page && rest.iter().all(|k| VIEW.contains(k)) { return true }
    rest.iter().all(|k| match k {
        Key::Vk(0x1B | 0x21..=0x28 | 0x70..=0x7B | 0x2C) => true,
        Key::Vk(keys::VK_TAB | keys::VK_RETURN) => !in_page || ctrl,
        // Choose all, copy, find, a new page, open, a new tab, print.
        Key::Vk(v) if ctrl => b"ACFNOTP".iter().any(|c| u16::from(*c) == *v),
        _ => false,
    })
}

const YES: [&str; 14] = ["replace", "overwrite", "yes", "ok", "save", "continue", "merge", "替换", "覆盖", "是", "确定", "保存", "继续", "ersetzen"];
const THERE: [&str; 14] = ["already exists", "already contains", "overwrite", "replace it", "replace the", "want to replace", "existing file", "已存在", "已经存在", "覆盖", "替换它", "是否替换", "bereits vorhanden", "existe déjà"];
/// A file in this question that would be written over: its name, when the question says it.
pub fn replaces(texts: &[String]) -> Option<String> {
    let all = texts.iter().filter(|t| t.len() < 600).cloned().collect::<Vec<_>>().join("\n");
    let l = all.to_lowercase();
    if !THERE.iter().any(|t| l.contains(t)) { return None }
    let quoted = all.split(['“', '”', '"', '«', '»', '‘', '’', '\'', '「', '」']).skip(1).step_by(2).map(str::trim).find(|t| !t.is_empty() && t.len() < 260);
    let named = || all.split([' ', '\n', '\t', '“', '”', '"', '\'']).map(|w| w.trim_matches(['.', ',', '?', '!', ':', ';', '(', ')'])).find(|w| super::cover::file_like(w)).map(str::to_string);
    Some(quoted.filter(|q| super::cover::file_like(q)).map(str::to_string).or_else(named).or(quoted.map(str::to_string)).unwrap_or_default())
}
pub fn says_yes(name: &str) -> bool { let n = low(&name.replace(['&', '_'], "")); YES.iter().any(|y| n == *y || n.starts_with(&format!("{y} ")) || n.starts_with(y) && !y.is_ascii()) }
const LOSES: [&str; 14] = ["don't save", "do not save", "without saving", "discard", "不保存", "放弃", "丢弃", "nicht speichern", "ohne speichern", "ohne zu speichern", "verwerfen", "ne pas enregistrer", "no guardar", "保存しない"];
/// A button that closes and throws away what was not saved.
pub fn discards(name: &str) -> bool { let n = low(&name.replace(['&', '_'], "").replace('’', "'")); n.len() < 80 && LOSES.iter().any(|w| n.contains(w)) }
fn says_no(name: &str) -> bool { let n = low(&name.replace(['&', '_'], "")); ["no", "nein", "non", "否"].contains(&n.as_str()) || n.starts_with("否(") || n.starts_with("否（") }
/// The question that belongs to a plain “No”.
fn saves(text: &str) -> bool { let t = low(text); t.len() < 600 && ["save", "保存", "speicher", "enregistrer", "guardar"].iter().any(|w| t.contains(w)) }
/// A field one types in: a search, a name, a number.
pub fn field(e: &Element) -> bool { matches!(e.role.as_str(), "combo box" | "spinner") || e.role == "edit" && e.rect.height <= 60 }
/// A button that changes the page it belongs to.
const CHANGES: [&str; 26] = ["cut", "paste", "delete", "clear", "erase", "undo", "redo", "bold", "italic", "underline", "save", "replace all", "remove", "insert", "format", "剪切", "粘贴", "删除", "清除", "撤销", "重做", "加粗", "保存", "全部替换", "插入", "移除"];
pub fn changes(e: &Element) -> bool { let n = low(&e.name.replace(['&', '_'], "")); matches!(e.role.as_str(), "button" | "menu item" | "check box" | "split button") && CHANGES.iter().any(|c| n == *c || n.starts_with(&format!("{c} ")) || !c.is_ascii() && n.starts_with(c)) }

/// What is dragged without changing the page.
const HANDLES: [&str; 12] = ["slider", "scroll bar", "title bar", "button", "tab item", "thumb", "split button", "spinner", "header item", "menu item", "check box", "combo box"];
/// What a paper is for Windows, when it is anything.
const PAPERS: [&str; 7] = ["", "pane", "custom", "image", "group", "window", "unknown"];
const PICTURES: [&str; 18] = ["png", "jpg", "jpeg", "jfif", "bmp", "dib", "gif", "tif", "tiff", "webp", "heic", "avif", "tga", "xcf", "kra", "ora", "psd", "pdn"];
const TOOLS: [&str; 15] = ["pencil", "brush", "eraser", "bucket", "flood fill", "铅笔", "画笔", "橡皮", "油漆桶", "填充", "bleistift", "pinsel", "radierer", "crayon", "gomme"];
fn colours(d: &mut dyn Desktop, window: isize) -> bool {
    let Some((.., rect)) = d.windows().into_iter().find(|(id, ..)| *id == window) else { return false };
    let Ok(b) = d.capture(rect) else { return false };
    let paper = super::paper::find(&b).map_or(super::Rect { x: 0, y: 0, width: 0, height: 0 }, |(r, _)| r);
    !super::paper::palette(&b, paper).is_empty()
}
fn tools(d: &dyn Desktop) -> bool {
    let Some(all) = d.ui_tree(600, 24) else { return false };
    let names: Vec<String> = all.iter().filter(|n| matches!(n.element.role.as_str(), "button" | "radio button" | "check box" | "list item" | "split button")).map(|n| low(&n.element.name)).collect();
    TOOLS.iter().filter(|t| names.iter().any(|n| n.contains(*t))).count() > 1
}
fn bare(d: &mut dyn Desktop, rect: super::Rect) -> bool { d.capture(rect).ok().is_some_and(|b| super::paper::find(&b).is_some_and(|(r, c)| blank(&b, r, c))) }
/// Nothing is on this paper; its edge may have a line of its own.
fn blank(b: &super::frame::Bgra, r: super::Rect, c: [u8; 3]) -> bool {
    let (w, h) = (b.width as i32, b.height as i32);
    (r.y.max(0) + 4..(r.y + r.height).min(h) - 4).all(|y| (r.x.max(0) + 4..(r.x + r.width).min(w) - 4).all(|x| {
        let i = ((y * w + x) * 4) as usize;
        (0..3).all(|k| b.data[i + 2 - k].abs_diff(c[k]) < 12)
    }))
}

/// For what has rules of its own: a drawing in PKM's window, a try of the mouse.
pub static OFF: std::sync::Mutex<Keep> = std::sync::Mutex::new(Keep { on: false, asks: false, before: Vec::new(), mine: Vec::new(), typed: Vec::new(), shared: Vec::new(), drops: Vec::new(), turns: Vec::new(), still: Vec::new(), paints: Vec::new(), files: Vec::new(), last: Vec::new(), front: None });

impl Keep {
    pub fn begin(&mut self, on: bool, asks: bool, d: &dyn Desktop) {
        *self = Keep { on, asks, before: if on { d.windows().into_iter().filter(|(_, w, _)| !w.own).map(|(id, w, _)| Page { window: id, name: document(&w.title, &w.app) }).collect() } else { Vec::new() }, ..Default::default() };
    }
    /// The page that would be changed now, and why it may not be. None: it may.
    /// `field`: it goes into a small field, not to the page.
    pub fn refuses(&mut self, d: &mut dyn Desktop, field: bool) -> Option<String> {
        if !self.on { return None }
        let f = d.front()?;
        let w = d.foreground();
        if w.own { return None }
        let page = Page { window: f.main, name: document(&w.title, &w.app) };
        let known = self.mine.iter().any(|(p, _)| *p == page);
        if known && !self.asks { return None }
        let (is, text) = content(d);
        // A dialog, a calculator: no document. A document that only its title tells of was there before.
        if is == Content::None || is == Content::Unknown {
            // With an ending or without: Windows hides it as a rule ("holiday - Paint"), and many a program never shows one. Wherever the keys go: Delete
            // works just in a tree or a list. Only a small field one types in is no page. In a folder window the name is a place, with a question of its own.
            let named = !page.name.is_empty() && f.id == f.main && self.before.contains(&page) && !w.app.eq_ignore_ascii_case("explorer.exe");
            let his = named && (!field || super::cover::file_like(&page.name) || self.paints(d, f.main, &w.title));
            if !his { return None }
        }
        let say = |why: &str| Some(format!("HIS: {}\t{}\t{}\t{why}", page.window, w.app, page.name));
        if self.asks { return if known { None } else { say("asks") } }
        if is == Content::Empty { self.mine.push((page, text)); return None }
        // Saved under a name, it is still the same: its text is as PKM left it.
        if let Some(at) = self.mine.iter().position(|(p, t)| p.window == page.window && t.is_some() && *t == text) { self.mine[at].0 = page; return None }
        // Some call a new page by its first words, and show those late: all that stands in it is what PKM typed there itself.
        if is == Content::Full && self.mine.iter().any(|(p, _)| p.window == page.window && !self.shared.contains(p)) && self.all_typed(d) { self.mine.push((page, text)); return None }
        say("full")
    }
    pub fn types(&mut self, text: &str) { if self.on { self.typed.push(text.into()); if self.typed.len() > 60 { self.typed.remove(0); } } }
    fn all_typed(&self, d: &dyn Desktop) -> bool {
        let plain = |t: &str| t.split_whitespace().collect::<String>();
        let Some(all) = d.texts() else { return false };
        let page: String = all.iter().filter(|t| t.fixed != Some(true) && (t.role == "document" || t.role == "edit" && t.rect.height > 60)).filter_map(|t| t.text.as_deref()).map(plain).collect();
        let typed: String = self.typed.iter().map(|t| plain(t)).collect();
        !page.is_empty() && typed.ends_with(&page)
    }
    /// Whether one paints in this program: colours stand in a row beside the page, or it has a pen and an eraser. A view of parts or maps has neither.
    fn paints(&mut self, d: &mut dyn Desktop, window: isize, title: &str) -> bool {
        if let Some((.., is)) = self.paints.iter().find(|(w, t, _)| *w == window && t == title) { return *is }
        let picture = document(title, "").rsplit_once('.').is_some_and(|(_, e)| PICTURES.contains(&low(e).as_str()));
        let is = picture || colours(d, window) || tools(d);
        self.paints.push((window, title.into(), is));
        is
    }
    /// A key that in a view only shows it otherwise (H, F, 3): a letter or a number alone, where nobody paints and nothing is written.
    pub fn shows(&mut self, d: &mut dyn Desktop, chord: &[Key]) -> bool {
        if !chord.iter().all(|k| matches!(k, Key::Char(_) | Key::Vk(0x30..=0x5A | 0x60..=0x69))) || !matches!(content(d).0, Content::None | Content::Unknown) { return false }
        let (Some(f), w) = (d.front(), d.foreground()) else { return false };
        d.focused().is_none_or(|e| PAPERS.contains(&e.role.as_str())) && !self.paints(d, f.main, &w.title)
    }
    /// The page a drag, a line or a dot that begins at `p` would change, and why it may not be. On a slider, a bar or a title it changes none.
    /// `click`: a click does so only on the bare paper of a picture, where a pen makes a dot and a bucket fills; in a text it puts the cursor there.
    pub fn marks(&mut self, d: &mut dyn Desktop, p: super::Point, click: bool) -> Option<String> {
        if !self.on { return None }
        let f = d.front()?;
        let (root, under) = (d.root_at(p), d.window_at(p));
        if under.own || d.element_at(p).is_some_and(|e| HANDLES.contains(&e.role.as_str()) || click && !PAPERS.contains(&e.role.as_str())) { return None }
        if root == f.id && f.id != f.main { return None }
        // Its window may lie behind: the button brings it to the front and marks it at once.
        let front = root == f.id || root == f.main;
        let Some((main, w, rect)) = d.windows().into_iter().find(|(id, ..)| *id == if front { f.main } else { root }) else { return None };
        let page = Page { window: main, name: document(&w.title, &w.app) };
        let known = self.mine.iter().any(|(m, _)| *m == page);
        if known || !self.before.contains(&page) { return None }
        let (is, text) = if front { content(d) } else { (Content::Unknown, None) };
        if click && matches!(is, Content::Full | Content::Empty) { return None }
        let empty = match is {
            Content::Full => false,
            Content::Empty => true,
            // A window that calls no document: a list, settings, a calculator.
            _ if page.name.is_empty() && !super::cover::untitled(&w.title, &w.app) => return None,
            // Nobody paints there: a part, a map. A click chooses, a drag turns it as a rule; in some programs it moves a part, so he is asked for that, once.
            Content::None | Content::Unknown if !self.paints(d, main, &w.title) => {
                if click && !self.still.contains(&main) || self.turns.contains(&main) || page.name.is_empty() && bare(d, rect) { return None }
                return Some(format!("HIS: {main}\t{}\t{}\tturn", w.app, page.name));
            }
            // Free is only a page without a name with nothing on it. One with a name is his also when it is white, with an ending or without: Windows hides
            // it as a rule. A picture larger than its window shows no paper at all, and an empty page always does.
            Content::None | Content::Unknown => page.name.is_empty() && bare(d, rect),
        };
        if empty && !self.asks { self.mine.push((page, text)); return None }
        Some(format!("HIS: {main}\t{}\t{}\t{}", w.app, page.name, if self.asks { "asks" } else { "drag" }))
    }
    /// After an input: what stands in PKM's page now.
    pub fn after(&mut self, d: &dyn Desktop) {
        if !self.on || self.mine.is_empty() { return }
        let (Some(f), w) = (d.front(), d.foreground()) else { return };
        if f.id != f.main { return }
        let name = document(&w.title, &w.app);
        if self.mine.iter().any(|(p, _)| p.window == f.main && p.name == name) {
            let (_, text) = content(d);
            if text.is_some() { self.mine.iter_mut().filter(|(p, _)| p.window == f.main && p.name == name).for_each(|(_, t)| *t = text) }
        }
    }
    /// He handed over the page that is in front.
    pub fn allow_front(&mut self, d: &dyn Desktop) { if let Some(f) = d.front() { let w = d.foreground(); self.allow(f.main, &document(&w.title, &w.app)) } }
    pub fn allow(&mut self, window: isize, name: &str) { self.asks = false; let page = Page { window, name: name.into() }; self.shared.push(page.clone()); self.mine.push((page, None)) }
    /// Whether this press would throw away text of his that was never saved; `pressed` as in `overwrites`. A page that was empty when PKM came is PKM's.
    pub fn loses(&self, d: &dyn Desktop, pressed: Option<&str>) -> Option<String> {
        if !self.on { return None }
        let w = d.foreground();
        if w.own { return None }
        let (main, dialog) = d.front().map(|f| (f.main, f.id != f.main))?;
        if self.drops.contains(&main) || !self.before.iter().any(|b| b.window == main) || pressed.is_some_and(|n| !discards(n) && !says_no(n)) { return None }
        if !pressed.is_some_and(discards) {
            let nodes = d.ui_tree(400, 16)?;
            let button = |n: &super::Node| matches!(n.element.role.as_str(), "button" | "menu item");
            let asks = nodes.iter().any(|n| button(n) && discards(&n.element.name)) || (dialog || nodes.len() <= 200) && nodes.iter().any(|n| button(n) && says_no(&n.element.name)) && nodes.iter().any(|n| !button(n) && saves(&n.element.name));
            if !asks { return None }
        }
        let title = d.windows().into_iter().find(|(id, ..)| *id == main).map_or(w.title.clone(), |(_, w, _)| w.title);
        let page = Page { window: main, name: document(&title, &w.app) };
        if self.mine.iter().any(|(p, _)| *p == page) && !self.shared.contains(&page) { return None }
        Some(format!("HIS: {main}\t{}\t{}\tdrop", w.app, page.name))
    }
    /// Whether this press would write over a file; `pressed`: the name of the button, none for Enter and a letter with Alt.
    pub fn overwrites(&self, d: &dyn Desktop, pressed: Option<&str>) -> Option<String> {
        if !self.on || pressed.is_some_and(|n| !says_yes(n)) { return None }
        let nodes = d.ui_tree(400, 16)?;
        if pressed.is_none() && nodes.len() > 200 && d.front().is_none_or(|f| f.id == f.main) { return None }
        let texts: Vec<String> = nodes.iter().filter(|n| matches!(n.element.role.as_str(), "text" | "window" | "pane" | "title bar" | "button" | "document" | "edit" | "group")).flat_map(|n| [Some(n.element.name.clone()), n.element.value.clone()]).flatten().filter(|t| !t.trim().is_empty()).collect();
        let file = replaces(&texts)?;
        let short = low(file.rsplit(['/', '\\']).next().unwrap_or(&file));
        if self.files.iter().any(|f| *f == short || f == "*") || self.mine.iter().any(|(p, _)| !p.name.is_empty() && low(&p.name) == short) { return None }
        Some(format!("REPLACE: {file}"))
    }
}

#[cfg(test)]
mod tests {
    use super::super::sim::{SimDesktop, SimWindow};
    use super::super::{Owner, Rect};
    use super::*;

    fn key(names: &[&str]) -> Vec<Key> { names.iter().map(|n| keys::parse(n).unwrap()).collect() }
    fn button(name: &str) -> Element { Element { role: "button".into(), name: name.into(), rect: Rect { x: 10, y: 10, width: 80, height: 24 }, enabled: true, ..Default::default() } }
    /// Notepad alone in front, with this text in it.
    fn notepad(title: &str, text: &str) -> SimDesktop {
        let mut d = SimDesktop::scene();
        d.windows.retain(|w| w.app.eq_ignore_ascii_case("notepad.exe"));
        d.windows[0].title = title.into();
        for e in d.windows[0].elements.iter_mut().filter(|e| e.role == "document" || e.role == "edit") { e.value = Some(text.into()) }
        d.reads().begin(Vec::new(), &[]);
        d
    }
    fn asks(d: &mut SimDesktop, question: &str, buttons: &[&str]) {
        let main = &d.windows[0];
        let mut elements = vec![Element { role: "text".into(), name: question.into(), rect: Rect { x: 10, y: 40, width: 300, height: 24 }, enabled: true, ..Default::default() }];
        elements.extend(buttons.iter().map(|b| button(b)));
        let w = SimWindow { id: 990, app: main.app.clone(), title: "Notepad".into(), rect: Rect { x: 200, y: 200, width: 400, height: 160 }, elevated: false, elements, color: [240, 240, 240], class: "#32770".into(), owner: Some(Owner { app: main.app.clone(), class: String::new() }), shown: None, normal: None, resizable: false, least: (0, 0) };
        d.windows.insert(0, w);
    }

    #[test]
    fn going_and_copying_is_quiet_and_changing_is_not() {
        for k in [vec!["CTRL", "C"], vec!["CTRL", "A"], vec!["CTRL", "HOME"], vec!["ALT", "F4"], vec!["PAGEDOWN"], vec!["ESCAPE"]] { assert!(quiet(&key(&k), true), "{k:?}") }
        for k in [vec!["DELETE"], vec!["BACKSPACE"], vec!["CTRL", "V"], vec!["CTRL", "S"], vec!["CTRL", "Z"], vec!["ENTER"]] { assert!(!quiet(&key(&k), true), "{k:?}") }
        assert!(quiet(&key(&["ENTER"]), false));
        assert!(quiet(&key(&["CTRL", "PLUS"]), false) && quiet(&key(&["CTRL", "0"]), false) && !quiet(&key(&["CTRL", "PLUS"]), true));
    }
    #[test]
    fn a_question_whether_to_replace_tells_the_file() {
        let of = |t: &str| replaces(&[t.to_string()]);
        assert_eq!(of("A file named “list.txt” already exists. Do you want to replace it?").as_deref(), Some("list.txt"));
        assert_eq!(of("list.txt already exists.\nDo you want to replace it?").as_deref(), Some("list.txt"));
        assert_eq!(of("list.txt 已存在。\n要替换它吗?").as_deref(), Some("list.txt"));
        assert_eq!(of("Save changes to list.txt?"), None);
        assert!(says_yes("&Yes") && says_yes("Replace") && says_yes("是(Y)") && !says_yes("No") && !says_yes("Cancel"));
    }
    #[test]
    fn what_was_never_saved_is_not_thrown_away() {
        for (question, no) in [("Do you want to save changes to Untitled?", "Don't save"), ("Save changes before closing?", "Close without Saving"), ("Do you want to save changes?", "&No"), ("你想将更改保存到 无标题 吗?", "不保存(&N)"), ("Änderungen speichern?", "Nicht speichern")] {
            let mut d = notepad("*Untitled - Notepad", "his words");
            let mut k = Keep::default();
            k.begin(true, true, &d);
            asks(&mut d, question, &[no, "Cancel"]);
            assert!(k.loses(&d, Some(no)).is_some_and(|w| w.ends_with("\tdrop")), "{no}");
            assert!(k.loses(&d, None).is_some(), "by a key: {no}");
            assert_eq!(k.loses(&d, Some("Cancel")), None);
            k.drops.push(d.windows[1].id);
            assert_eq!(k.loses(&d, Some(no)), None, "he said yes");
        }
    }
    #[test]
    fn a_page_that_was_empty_is_pkms_and_one_he_let_it_use_is_not() {
        let mut d = notepad("Untitled - Notepad", "");
        let mut k = Keep::default();
        k.begin(true, false, &d);
        assert_eq!(k.refuses(&mut d, false), None);
        asks(&mut d, "Do you want to save changes?", &["Don't save", "Cancel"]);
        assert_eq!(k.loses(&d, Some("Don't save")), None);
        let mut d = notepad("*list.txt - Notepad", "his words");
        k.begin(true, false, &d);
        assert!(k.refuses(&mut d, false).is_some_and(|w| w.ends_with("list.txt\tfull")));
        k.allow_front(&d);
        assert_eq!(k.refuses(&mut d, false), None);
        asks(&mut d, "Do you want to save changes?", &["Don't save", "Cancel"]);
        assert!(k.loses(&d, Some("Don't save")).is_some(), "his own unsaved words may be in it");
    }
    #[test]
    fn a_new_page_that_is_called_by_its_first_words_stays_pkms_and_his_with_other_words_is_his() {
        let mut d = notepad("Untitled - Notepad", "");
        let mut k = Keep::default();
        k.begin(true, false, &d);
        assert_eq!(k.refuses(&mut d, false), None);
        k.types("Thursday");
        let at = d.windows[0].id;
        let mut named = |title: &str, text: &str| { let mut n = notepad(title, text); n.windows[0].id = at; n };
        // Its words are there only after PKM looked: what it saw then was less.
        assert_eq!(k.refuses(&mut named("*Thursday - Notepad", "Thursday"), false), None);
        assert!(k.refuses(&mut named("*Thursday plans - Notepad", "Thursday plans of his"), false).is_some());
    }
    #[test]
    fn the_mouse_marks_no_picture_of_his() {
        let mut d = notepad("his.png - Paint", "");
        d.windows[0].app = "mspaint.exe".into();
        let r = d.windows[0].rect;
        let at = super::super::Point { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        for e in d.windows[0].elements.iter_mut().filter(|e| e.role == "edit") { e.role = "pane".into() }
        let mut k = Keep::default();
        k.begin(true, false, &d);
        assert!(k.marks(&mut d, at, false).is_some_and(|w| w.ends_with("his.png\tdrag")));
        for e in d.windows[0].elements.iter_mut().filter(|e| e.role == "pane") { e.role = "slider".into() }
        assert_eq!(k.marks(&mut d, at, false), None, "a slider is only moved");
        for role in ["list item", "document", "edit"] {
            for e in d.windows[0].elements.iter_mut().filter(|e| e.rect.contains(at)) { e.role = role.into() }
            assert_eq!(k.marks(&mut d, at, true), None, "a click there marks nothing: {role}");
        }
        for e in d.windows[0].elements.iter_mut().filter(|e| e.rect.contains(at)) { e.role = "slider".into() }
        for e in d.windows[0].elements.iter_mut().filter(|e| e.role == "slider") { e.role = "pane".into() }
        // A photograph fills the window: no paper can be told apart in it.
        assert!(k.marks(&mut d, super::super::Point { x: at.x, y: r.y + 4 }, true).is_some_and(|w| w.ends_with("his.png\tdrag")));
        k.allow_front(&d);
        assert_eq!(k.marks(&mut d, at, false), None, "he said yes");
        // A view of a part: a click is free, a drag asks for turning, and that is kept by itself.
        d.windows[0].title = "Bracket - Viewer".into();
        k.begin(true, true, &d);
        assert_eq!(k.marks(&mut d, at, true), None);
        assert!(k.marks(&mut d, at, false).is_some_and(|w| w.ends_with("Bracket\tturn")));
        k.still.push(d.windows[0].id);
        assert!(k.marks(&mut d, at, true).is_some(), "after his No a click asks, too");
        k.turns.push(d.windows[0].id);
        assert_eq!(k.marks(&mut d, at, false), None);
        assert!(k.refuses(&mut d, false).is_some(), "Delete is no turning");
        // Its tree has the keys: Delete works just there.
        d.windows[0].elements.push(Element { role: "tree item".into(), name: "Bracket".into(), rect: Rect { x: r.x, y: r.y, width: 60, height: 20 }, enabled: true, ..Default::default() });
        d.focus = Some((d.windows[0].title.clone(), "Bracket".into()));
        assert_eq!(d.focused().map(|e| e.role), Some("tree item".into()));
        assert!(k.refuses(&mut d, false).is_some());
        assert_eq!(k.refuses(&mut d, true), None, "a search field of it is free");
        d.focus = None;
        d.windows[0].elements.extend([button("Pencil"), button("Eraser")]);
        // Without its ending, as Windows shows it.
        d.windows[0].title = "holiday - Paint".into();
        k.begin(true, false, &d);
        for click in [false, true] { assert!(k.marks(&mut d, at, click).is_some_and(|w| w.ends_with("holiday\tdrag")), "{click}") }
        assert!(k.refuses(&mut d, false).is_some_and(|w| w.ends_with("holiday\tfull")), "nor by a key");
        d.windows[0].title = "Untitled - Paint".into();
        k.begin(true, false, &d);
        for click in [false, true] { assert!(k.marks(&mut d, at, click).is_some_and(|w| w.ends_with("\t\tdrag")), "never saved, and something is on it: {click}") }
        d.windows[0].title = "Inbox - Paint".into();
        k.begin(true, false, &d);
        assert_eq!(k.marks(&mut d, at, true), None, "a place of the program is no page");
        d.windows[0].title = "his.png - Paint".into();
        k.begin(true, false, &d);
        d.windows[0].title = "new.png - Paint".into();
        assert_eq!(k.marks(&mut d, at, false), None, "it was not there before");
    }
}
