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
    let has = |v: u16| chord.contains(&Key::Vk(v));
    let (ctrl, alt) = (has(keys::VK_CONTROL), has(keys::VK_MENU));
    let rest: Vec<_> = chord.iter().filter(|k| !keys::is_modifier(**k)).collect();
    if rest.is_empty() || alt && !ctrl { return true }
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
/// A button that changes the page it belongs to.
const CHANGES: [&str; 26] = ["cut", "paste", "delete", "clear", "erase", "undo", "redo", "bold", "italic", "underline", "save", "replace all", "remove", "insert", "format", "剪切", "粘贴", "删除", "清除", "撤销", "重做", "加粗", "保存", "全部替换", "插入", "移除"];
pub fn changes(e: &Element) -> bool { let n = low(&e.name.replace(['&', '_'], "")); matches!(e.role.as_str(), "button" | "menu item" | "check box" | "split button") && CHANGES.iter().any(|c| n == *c || n.starts_with(&format!("{c} ")) || !c.is_ascii() && n.starts_with(c)) }

/// For what has rules of its own: a drawing in PKM's window, a try of the mouse.
pub static OFF: std::sync::Mutex<Keep> = std::sync::Mutex::new(Keep { on: false, asks: false, before: Vec::new(), mine: Vec::new(), files: Vec::new(), last: Vec::new(), front: None });

impl Keep {
    pub fn begin(&mut self, on: bool, asks: bool, d: &dyn Desktop) {
        *self = Keep { on, asks, before: if on { d.windows().into_iter().filter(|(_, w, _)| !w.own).map(|(id, w, _)| Page { window: id, name: document(&w.title, &w.app) }).collect() } else { Vec::new() }, ..Default::default() };
    }
    /// The page that would be changed now, and why it may not be. None: it may.
    pub fn refuses(&mut self, d: &dyn Desktop) -> Option<String> {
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
            let his = !page.name.is_empty() && f.id == f.main && self.before.iter().any(|b| *b == page) && super::cover::file_like(&page.name);
            if !his { return None }
        }
        let say = |why: &str| Some(format!("HIS: {}\t{}\t{}\t{why}", page.window, w.app, page.name));
        if self.asks { return if known { None } else { say("asks") } }
        if is == Content::Empty { self.mine.push((page, text)); return None }
        // Saved under a name, it is still the same: its text is as PKM left it.
        if let Some(at) = self.mine.iter().position(|(p, t)| p.window == page.window && t.is_some() && *t == text) { self.mine[at].0 = page; return None }
        say("full")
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
    pub fn allow(&mut self, window: isize, name: &str) { self.asks = false; self.mine.push((Page { window, name: name.into() }, None)) }
    /// Whether this press would write over a file; `pressed`: the name of the button, none for Enter and a letter with Alt.
    pub fn overwrites(&self, d: &dyn Desktop, pressed: Option<&str>) -> Option<String> {
        if !self.on || pressed.is_some_and(|n| !says_yes(n)) { return None }
        let nodes = d.ui_tree(400, 16)?;
        if pressed.is_none() && nodes.len() > 200 { return None }
        let texts: Vec<String> = nodes.iter().filter(|n| matches!(n.element.role.as_str(), "text" | "window" | "pane" | "title bar" | "button" | "document" | "edit" | "group")).flat_map(|n| [Some(n.element.name.clone()), n.element.value.clone()]).flatten().filter(|t| !t.trim().is_empty()).collect();
        let file = replaces(&texts)?;
        let short = low(file.rsplit(['/', '\\']).next().unwrap_or(&file));
        if self.files.iter().any(|f| *f == short || f == "*") || self.mine.iter().any(|(p, _)| !p.name.is_empty() && low(&p.name) == short) { return None }
        Some(format!("REPLACE: {file}"))
    }
}
