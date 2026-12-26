//! The user's own chat in Microsoft Teams: read its new messages, write one answer there. Everything that is decided
//! about it, over a small trait, so it is tested on a copy of the real window's tree (`teams_sim.rs`). A process started
//! for this (`--teams <chat>`) can do nothing else: no screen, no mouse, no keyboard.
//!
//! - The window is known by the ids Teams gives its parts, never by words, which differ by language. A part that is
//!   missing, double or elsewhere than expected is `different`: nothing is done, nothing is guessed.
//! - Texts are fetched only from a chat whose id is the allowed one, and given on only if it still is afterwards.
//! - Teams' editor takes no text through UI Automation (the editor undoes `SetValue`). The answer comes in by Teams' own
//!   link that opens a chat with a prefilled message, and only the Send button is pressed (`Invoke`). The link brings
//!   Teams to the front, so all this happens only while nobody uses the computer, and ends when somebody does.

use serde_json::{json, Value};

/// One element. `name` is empty in an outline: nobody asked for texts yet.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Node {
    pub depth: usize,
    /// `Group`, `Text`, `Edit`, `ToolBar`, `Button`, `Document`, …
    pub kind: String,
    pub id: String,
    pub name: String,
    pub invoke: bool,
}

/// Teams as this module needs it.
pub trait Teams {
    /// The visible windows of the real Teams app.
    fn windows(&mut self) -> Vec<isize>;
    /// Every element of a window without its texts, in document order. Later indexes name elements of the last outline.
    fn outline(&mut self, window: isize) -> Result<Vec<Node>, String>;
    /// The element `index` and everything in it, with texts.
    fn texts(&mut self, index: usize) -> Result<Vec<Node>, String>;
    fn invoke(&mut self, index: usize) -> Result<(), String>;
    /// Opens a link of Teams' own scheme.
    fn open(&mut self, link: &str) -> Result<(), String>;
    /// Since the last input of the user, on this computer as a whole.
    fn idle_ms(&mut self) -> u64;
    /// The clock `idle_ms` is measured with.
    fn now_ms(&mut self) -> u64;
    fn sleep(&mut self, ms: u64);
    fn foreground(&mut self) -> isize;
    /// Puts a window back in front, if Windows allows it.
    fn restore(&mut self, window: isize);
    /// The sign-in name of the Windows user when it is an address: a suggestion for the Teams address.
    fn address(&mut self) -> Option<String>;
}

/// Every answer starts with it: tells ours from the user's words.
pub const MARK: &str = "PKM: ";
const MAX_TEXT: usize = 1000;
/// Windows takes links of about 2080 characters.
const MAX_LINK: usize = 2000;
const HEADER: &str = "chat-header-";
const PANE: &str = "message-pane-layout-";
const EDITOR: &str = "new-message-";
const MENU: &str = "sendMessageCommands-popup-";
const BODY: &str = "message-body-";
const CONTENT: &str = "content-";

#[derive(Debug, Clone, PartialEq)]
pub struct Chat {
    pub pane: usize,
    pub editor: usize,
    pub editor_id: String,
    pub send: Option<usize>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum View {
    /// Teams' page is not there yet; the first look only wakes its accessibility.
    Waking,
    /// No chat is open in this window.
    NoChat,
    /// Another chat. Its id serves to notice a change and goes nowhere.
    Other(String),
    Open(Chat),
    /// A chat is open, but not built as we know it.
    Different,
}

fn end_of(nodes: &[Node], start: usize) -> usize {
    nodes[start + 1..].iter().position(|n| n.depth <= nodes[start].depth).map_or(nodes.len(), |i| start + 1 + i)
}

/// What a window shows, from its outline.
pub fn view(nodes: &[Node], allowed: &str) -> View {
    let with = |prefix: &str| (0..nodes.len()).filter(|&i| nodes[i].id.starts_with(prefix)).collect::<Vec<_>>();
    if !nodes.iter().any(|n| n.kind == "Document" && n.id == "RootWebArea") {
        return View::Waking;
    }
    let (headers, panes, editors) = (with(HEADER), with(PANE), with(EDITOR));
    let header = match headers[..] {
        [] if panes.is_empty() && editors.is_empty() => return if nodes.len() < 40 { View::Waking } else { View::NoChat },
        [one] => one,
        _ => return View::Different,
    };
    let id = &nodes[header].id[HEADER.len()..];
    if id != allowed {
        return View::Other(id.into());
    }
    let ([pane], [editor]) = (&panes[..], &editors[..]) else { return View::Different };
    let (pane, editor) = (*pane, *editor);
    let end = end_of(nodes, pane);
    if nodes[pane].depth != nodes[header].depth || nodes[editor].kind != "Edit" || !(pane < editor && editor < end) {
        return View::Different;
    }
    View::Open(Chat { pane, editor, editor_id: nodes[editor].id.clone(), send: send_button(nodes, editor, end) })
}

/// The Send button has no id and its name depends on the language. It is alone in the last tool bar next to the editor,
/// right after the one with the menu of ways to send.
fn send_button(nodes: &[Node], editor: usize, end: usize) -> Option<usize> {
    let bars: Vec<usize> = (editor..end).filter(|&i| nodes[i].kind == "ToolBar" && nodes[i].depth == nodes[editor].depth).collect();
    let [.., menu, last] = bars[..] else { return None };
    let menus = nodes[menu..end_of(nodes, menu)].iter().filter(|n| n.id.starts_with(MENU)).count();
    let buttons: Vec<usize> = (last..end_of(nodes, last)).filter(|&i| nodes[i].kind == "Button").collect();
    match buttons[..] {
        [one] if menus == 1 && nodes[one].invoke && nodes[one].id.is_empty() => Some(one),
        _ => None,
    }
}

/// Characters nobody sees.
fn invisible(c: char) -> bool {
    matches!(c, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}' | '\u{fffc}')
}

/// A text without what editors and pages change freely: spaces, line ends, invisible characters.
fn bare(text: &str) -> String {
    text.chars().filter(|&c| !c.is_whitespace() && !invisible(c)).collect()
}

/// The names of the innermost texts in `nodes[0]`.
fn leaves(nodes: &[Node]) -> Vec<String> {
    (1..nodes.len())
        .filter(|&i| matches!(nodes[i].kind.as_str(), "Text" | "Hyperlink"))
        .filter(|&i| !nodes[i + 1..end_of(nodes, i)].iter().any(|n| n.kind == "Text" && !n.name.is_empty()))
        .map(|i| nodes[i].name.clone())
        .collect()
}

/// The texts of an editor nobody wrote in: its placeholder, which is also its name, and hints. None: something is in it.
fn empty_editor(nodes: &[Node]) -> Option<Vec<String>> {
    if nodes[1..].iter().any(|n| !matches!(n.kind.as_str(), "Text" | "Group")) {
        return None; // a picture, a link, a list
    }
    let texts = leaves(nodes);
    let placeholder = bare(&nodes[0].name);
    let blank = texts.iter().all(|t| bare(t).is_empty());
    (blank || !placeholder.is_empty() && bare(&texts[0]) == placeholder).then_some(texts)
}

/// What is written in the editor, without the hints it also shows when it is empty.
fn written(nodes: &[Node], hints: &[String]) -> String {
    let mut hints: Vec<String> = hints.iter().map(|h| bare(h)).collect();
    let mut out = String::new();
    for text in leaves(nodes).iter().map(|t| bare(t)) {
        match hints.iter().position(|h| *h == text) {
            Some(i) => { hints.remove(i); }
            None => out += &text,
        }
    }
    out
}

#[derive(Debug, Clone, PartialEq)]
pub struct Message {
    /// Teams names a message by the time it was sent (ms since 1970).
    pub id: u64,
    pub text: String,
}

/// The messages of a pane with texts, oldest first. None: not built as we know it.
fn messages(nodes: &[Node]) -> Option<Vec<Message>> {
    let mut out: Vec<Message> = Vec::new();
    for i in 0..nodes.len() {
        let Some(id) = nodes[i].id.strip_prefix(BODY) else { continue };
        let id: u64 = id.parse().ok()?;
        let content: Vec<usize> = (i..end_of(nodes, i)).filter(|&j| nodes[j].id.strip_prefix(CONTENT).is_some_and(|c| c.parse() == Ok(id))).collect();
        let [content] = content[..] else { return None };
        if out.iter().any(|m| m.id == id) {
            return None;
        }
        let part = &nodes[content..end_of(nodes, content)];
        let text = if part[0].name.trim().is_empty() { leaves(part).concat() } else { part[0].name.clone() };
        out.push(Message { id, text: text.trim().into() });
    }
    out.sort_by_key(|m| m.id);
    Some(out)
}

fn look(ui: &mut dyn Teams, w: isize, allowed: &str) -> View {
    ui.outline(w).map_or(View::NoChat, |n| view(&n, allowed))
}

/// Every Teams window that shows the allowed chat now, or why there is none.
fn own(ui: &mut dyn Teams, allowed: &str) -> Result<Vec<isize>, &'static str> {
    let windows = ui.windows();
    if windows.is_empty() {
        return Err("no-teams");
    }
    let (mut found, mut why) = (Vec::new(), "not-open");
    for w in windows {
        match look(ui, w, allowed) {
            View::Open(_) => found.push(w),
            View::Different => why = "different",
            View::Waking if why == "not-open" => why = "waking",
            _ => {}
        }
    }
    if found.is_empty() { Err(why) } else { Ok(found) }
}

/// The texts of one part of the allowed chat and its editor's id. None when the window shows something else before or after.
fn part(ui: &mut dyn Teams, w: isize, allowed: &str, which: fn(&Chat) -> usize) -> Option<(Vec<Node>, String)> {
    let View::Open(before) = look(ui, w, allowed) else { return None };
    let texts = ui.texts(which(&before)).ok()?;
    let View::Open(after) = look(ui, w, allowed) else { return None };
    (before.editor_id == after.editor_id && !texts.is_empty()).then_some((texts, after.editor_id))
}

/// The messages newer than `after`. A long one comes without its text: it is a note of the user, not for us.
pub fn read(ui: &mut dyn Teams, allowed: &str, after: u64, max_text: usize) -> Value {
    let windows = match own(ui, allowed) {
        Ok(w) => w,
        Err(why) => return json!({ "state": why }),
    };
    let mut all: Vec<Message> = Vec::new();
    for w in windows {
        let Some((texts, _)) = part(ui, w, allowed, |c| c.pane) else { return json!({ "state": "changed" }) };
        let Some(found) = messages(&texts) else { return json!({ "state": "different" }) };
        all.extend(found.into_iter().filter(|m| m.id > after));
    }
    all.sort_by_key(|m| m.id);
    all.dedup_by_key(|m| m.id);
    let short = |m: &Message| m.text.chars().count() <= max_text;
    json!({ "state": "ok", "messages": all.iter().map(|m| if short(m) { json!({ "id": m.id, "text": m.text }) } else { json!({ "id": m.id }) }).collect::<Vec<_>>() })
}

fn percent(text: &str) -> String {
    text.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

pub fn address_ok(address: &str) -> bool {
    let Some((name, host)) = address.split_once('@') else { return false };
    let plain = |s: &str, more: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || more.contains(c));
    address.len() <= 200 && plain(name, "._%+'-") && host.contains('.') && host.split('.').all(|part| plain(part, "-"))
}

/// Only an answer of ours: its mark, short, plain text.
pub fn text_ok(text: &str) -> bool {
    text.starts_with(MARK) && text.chars().count() <= MAX_TEXT && !text.contains("://")
        && !text.chars().any(|c| c != '\n' && (c.is_control() || invisible(c)))
}

/// Teams' documented link to a chat with a person; `message` is put into its editor.
fn link(to: &str, message: Option<&str>) -> String {
    format!("msteams:/l/chat/0/0?users={}{}", percent(to), message.map(|m| format!("&message={}", percent(m))).unwrap_or_default())
}

/// How writing ended. `left`: our text is in the editor, not sent.
fn ended(state: &str, left: bool) -> Value {
    json!({ "state": state, "left": left })
}

pub struct Answer<'a> {
    /// The user's own address.
    pub to: &'a str,
    pub text: &'a str,
    /// How long nobody must have touched the computer.
    pub idle_ms: u64,
}

const STEP_MS: u64 = 500;
const OPEN_MS: u64 = 20_000;
const FILL_MS: u64 = 20_000;
const SENT_MS: u64 = 15_000;

/// Writes one answer into the allowed chat, if nobody uses the computer and nothing is in its editor.
pub fn send(ui: &mut dyn Teams, allowed: &str, a: &Answer) -> Value {
    if !address_ok(a.to) || !text_ok(a.text) || link(a.to, Some(a.text)).len() > MAX_LINK {
        return ended("refused", false);
    }
    if ui.idle_ms() < a.idle_ms {
        return ended("in-use", false);
    }
    if ui.windows().is_empty() {
        return ended("no-teams", false);
    }
    let front = ui.foreground();
    let quiet = ui.now_ms() - ui.idle_ms();
    let out = write(ui, allowed, a, quiet);
    if !touched(ui, quiet) && front != 0 && ui.foreground() != front {
        ui.restore(front);
    }
    out
}

/// Somebody moved the mouse or pressed a key after `quiet`, the time of the last input before we began.
fn touched(ui: &mut dyn Teams, quiet: u64) -> bool {
    const CLOCK_MS: u64 = 100;
    ui.now_ms() - ui.idle_ms() > quiet + CLOCK_MS
}

/// The other chats that are open, by window.
fn others(ui: &mut dyn Teams, allowed: &str) -> Vec<(isize, String)> {
    ui.windows().into_iter().filter_map(|w| match look(ui, w, allowed) { View::Other(id) => Some((w, id)), _ => None }).collect()
}

/// The empty editors of the allowed chat, by window, with their hints.
fn empty_editors(ui: &mut dyn Teams, allowed: &str) -> Result<Vec<(isize, Vec<String>)>, &'static str> {
    own(ui, allowed)?.into_iter().map(|w| {
        let (texts, _) = part(ui, w, allowed, |c| c.editor).ok_or("changed")?;
        Ok((w, empty_editor(&texts).ok_or("draft")?))
    }).collect()
}

fn pane_messages(ui: &mut dyn Teams, w: isize, allowed: &str) -> Option<Vec<Message>> {
    part(ui, w, allowed, |c| c.pane).and_then(|(texts, _)| messages(&texts))
}

fn write(ui: &mut dyn Teams, allowed: &str, a: &Answer, quiet: u64) -> Value {
    // First the chat alone. If the address is not the user's own, somebody else's chat opens, and nothing is written there.
    let before = others(ui, allowed);
    if ui.open(&link(a.to, None)).is_err() {
        return ended("not-opened", false);
    }
    let until = ui.now_ms() + OPEN_MS;
    // Empty twice, a moment apart: a draft may come in after the chat itself.
    let mut last = Err("not-opened");
    let editors = loop {
        ui.sleep(STEP_MS * 2);
        if touched(ui, quiet) {
            return ended("in-use", false);
        }
        if others(ui, allowed).iter().any(|now| !before.contains(now)) {
            return ended("wrong-address", false);
        }
        let now = empty_editors(ui, allowed);
        match now {
            Ok(editors) if last.as_ref() == Ok(&editors) => break editors,
            Err(why) if ui.now_ms() >= until => return ended(if matches!(why, "not-open" | "waking") { "not-opened" } else { why }, false),
            _ if ui.now_ms() >= until => return ended("changed", false),
            now => last = now,
        }
    };
    let mut newest = 0;
    for (w, _) in &editors {
        let Some(messages) = pane_messages(ui, *w, allowed) else { return ended("different", false) };
        newest = newest.max(messages.last().map_or(0, |m| m.id));
    }
    if touched(ui, quiet) {
        return ended("in-use", false);
    }
    if ui.open(&link(a.to, Some(a.text))).is_err() {
        return ended("not-opened", false);
    }
    let ours = bare(a.text);
    let until = ui.now_ms() + FILL_MS;
    let mut left = false;
    let (window, editor) = 'filled: loop {
        ui.sleep(STEP_MS);
        for (w, hints) in &editors {
            let Some((texts, id)) = part(ui, *w, allowed, |c| c.editor) else { continue };
            let now = if empty_editor(&texts).is_some() { String::new() } else { written(&texts, hints) };
            left |= !now.is_empty();
            if now == ours {
                break 'filled (*w, id);
            }
        }
        if touched(ui, quiet) {
            return ended("in-use", left);
        }
        if ui.now_ms() >= until {
            return ended(if left { "text-differs" } else { "not-filled" }, left);
        }
    };
    // Right before Send: still this chat and the editor that held exactly our text a moment ago.
    let View::Open(chat) = look(ui, window, allowed) else { return ended("changed", true) };
    if chat.editor_id != editor {
        return ended("changed", true);
    }
    let Some(button) = chat.send else { return ended("different", true) };
    if touched(ui, quiet) {
        return ended("in-use", true);
    }
    if ui.invoke(button).is_err() {
        return ended("not-sent", true);
    }
    let until = ui.now_ms() + SENT_MS;
    loop {
        ui.sleep(STEP_MS);
        if pane_messages(ui, window, allowed).is_some_and(|all| all.iter().any(|m| m.id > newest && bare(&m.text) == ours)) {
            return ended("sent", false);
        }
        if ui.now_ms() >= until {
            return ended("unconfirmed", false);
        }
    }
}

/// One request of the plugin. `chat` was given when the process started and cannot be changed.
pub fn handle(ui: &mut dyn Teams, chat: &str, op: &str, p: &Value) -> Result<Value, String> {
    match op {
        "read" => Ok(read(ui, chat, p["after"].as_u64().ok_or("after is missing")?, p["maxText"].as_u64().unwrap_or(40).min(200) as usize)),
        "send" => Ok(send(ui, chat, &Answer { to: p["to"].as_str().unwrap_or(""), text: p["text"].as_str().unwrap_or(""), idle_ms: p["idleMs"].as_u64().unwrap_or(60_000).max(30_000) })),
        "idle" => Ok(json!({ "idleMs": ui.idle_ms() })),
        "address" => Ok(json!({ "address": ui.address().filter(|a| address_ok(a)) })),
        _ => Err(format!("unknown request: {op}")),
    }
}
