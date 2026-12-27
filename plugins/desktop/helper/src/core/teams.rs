//! The user's own chat in Microsoft Teams: read its new messages, write one answer there. Everything that is decided
//! about it, over a small trait, so it is tested on a copy of the real window's tree (`teams_sim.rs`). A process started
//! for this (`--teams <chat>`) can do nothing else: no screen, no mouse, no keyboard.
//!
//! - The window is known by the ids Teams gives its parts, never by words, which differ by language. A part that is
//!   missing, double or elsewhere than expected is `different`: nothing is done, nothing is guessed.
//! - Texts are fetched only from a chat whose id is the allowed one, and given on only if it still is afterwards.
//! - Teams' editor takes no text through UI Automation (the editor undoes `SetValue`). The answer comes in by Teams' own
//!   link that opens a chat with a prefilled message, and only the Send button is pressed (`Invoke`). That link is reliable
//!   only from elsewhere: with the chat open the text comes in once, twice or not at all. So Teams goes to its Calendar page first.
//! - The link brings Teams to the front, so all this happens only while nobody uses the computer, and ends when somebody
//!   does.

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
    /// The id an element has now; an error when it is gone.
    fn id(&mut self, index: usize) -> Result<String, String>;
    fn invoke(&mut self, index: usize) -> Result<(), String>;
    /// Presses a button that may offer to be toggled instead of invoked.
    fn click(&mut self, index: usize) -> Result<(), String>;
    /// Opens a link of Teams' own scheme.
    fn open(&mut self, link: &str) -> Result<(), String>;
    /// Since the last input of the user, on this computer as a whole.
    fn idle_ms(&mut self) -> u64;
    /// The clock `idle_ms` is measured with.
    fn now_ms(&mut self) -> u64;
    fn sleep(&mut self, ms: u64);
    /// The user's session shows the lock screen.
    fn locked(&mut self) -> bool;
    fn foreground(&mut self) -> isize;
    /// Puts a window back in front, if Windows allows it.
    fn restore(&mut self, window: isize);
    /// Teams runs, perhaps without a window.
    fn running(&mut self) -> bool;
    /// What this process used of the processor since it started.
    fn cpu_ms(&mut self) -> u64;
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
/// Only the main window has the search box and the app bar.
const SEARCH: &str = "ms-searchux-input";
/// Pages of Teams without a chat, by the ids of these apps (their buttons in the app bar carry them): Calendar, Calls. Not
/// Activity: it opens other people's messages.
const PAGES: [&str; 2] = ["ef56c0de-36fc-4ef8-b417-3d82ba9d073c", "20c3440d-c67e-4420-9f80-0e50c39693df"];
const SIGN: &str = "read-status-icon-";
const CONTENT: &str = "content-";

#[derive(Debug, Clone, PartialEq)]
pub struct Chat {
    pub header: usize,
    pub pane: usize,
    pub send: Option<usize>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum View {
    /// Teams' page is not there yet; the first look only wakes its accessibility.
    Waking,
    /// No chat is open in this window.
    NoChat,
    /// Another chat.
    Other,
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
        return View::Other;
    }
    let ([pane], [editor]) = (&panes[..], &editors[..]) else { return View::Different };
    let (pane, editor) = (*pane, *editor);
    let end = end_of(nodes, pane);
    if nodes[pane].depth != nodes[header].depth || nodes[editor].kind != "Edit" || !(pane < editor && editor < end) {
        return View::Different;
    }
    View::Open(Chat { header, pane, send: send_button(nodes, editor, end) })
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
    /// Teams names a message by the time its server got it (ms since 1970). None: another kind of name, so not from there.
    pub id: Option<u64>,
    pub text: String,
    /// The little sign next to it that Teams shows once a message is sent.
    pub sent: bool,
}

/// The messages of a pane with texts. None: not built as we know it.
fn messages(nodes: &[Node]) -> Option<Vec<Message>> {
    let mut out: Vec<(&str, Message)> = Vec::new();
    for i in 0..nodes.len() {
        let Some(id) = nodes[i].id.strip_prefix(BODY) else { continue };
        let content: Vec<usize> = (i..end_of(nodes, i)).filter(|&j| nodes[j].id.strip_prefix(CONTENT) == Some(id)).collect();
        let [content] = content[..] else { return None };
        if out.iter().any(|(other, _)| *other == id) {
            return None;
        }
        let part = &nodes[content..end_of(nodes, content)];
        let text = if part[0].name.trim().is_empty() { leaves(part).concat() } else { part[0].name.clone() };
        let sent = nodes.iter().any(|n| n.id.strip_prefix(SIGN) == Some(id));
        out.push((id, Message { id: id.parse().ok(), text: text.trim().into(), sent }));
    }
    Some(out.into_iter().map(|(_, m)| m).collect())
}

/// What a pane shows, with texts: its messages and its one editor.
struct Snap {
    nodes: Vec<Node>,
    editor: usize,
}

impl Snap {
    fn of(nodes: Vec<Node>) -> Option<Snap> {
        let editors: Vec<usize> = (0..nodes.len()).filter(|&i| nodes[i].id.starts_with(EDITOR)).collect();
        match editors[..] { [editor] => Some(Snap { nodes, editor }), _ => None }
    }
    fn editor(&self) -> &[Node] {
        &self.nodes[self.editor..end_of(&self.nodes, self.editor)]
    }
    /// What is written in the editor (`bare`), without `hints`. Empty: nothing.
    fn written(&self, hints: &[String]) -> String {
        if empty_editor(self.editor()).is_some() { String::new() } else { written(self.editor(), hints) }
    }
}

fn look(ui: &mut dyn Teams, w: isize, allowed: &str) -> View {
    ui.outline(w).map_or(View::NoChat, |n| view(&n, allowed))
}

/// The pane's texts, and only if the header next to it says before and after that this is the allowed chat.
fn texts(ui: &mut dyn Teams, chat: &Chat, allowed: &str) -> Option<Snap> {
    let ours = |ui: &mut dyn Teams| ui.id(chat.header).is_ok_and(|id| id.strip_prefix(HEADER) == Some(allowed));
    if !ours(ui) {
        return None;
    }
    let nodes = ui.texts(chat.pane).ok()?;
    if ours(ui) { Snap::of(nodes) } else { None }
}

fn percent(text: &str) -> String {
    text.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

/// Only an answer of ours: its mark, short, plain text.
pub fn text_ok(text: &str) -> bool {
    text.starts_with(MARK) && text.chars().count() <= MAX_TEXT && !text.contains("://")
        && !text.chars().any(|c| c != '\n' && (c.is_control() || invisible(c)))
}

/// Teams' link to a chat by its id; `message` is put into its editor when that is empty. Microsoft documents links by chat
/// id and links with a message, not both together. The form with an address (`chat/0/0?users=`) often put the text in twice.
fn link(chat: &str, message: Option<&str>) -> String {
    format!("msteams:/l/chat/{chat}/conversations{}", message.map(|m| format!("?message={}", percent(m))).unwrap_or_default())
}

const STEP_MS: u64 = 200;
const LEAVE_MS: u64 = 5_000;
const OPEN_MS: u64 = 15_000;
const FILL_MS: u64 = 15_000;
const SHOWN_MS: u64 = 15_000;
const DELIVERED_MS: u64 = 10_000;
/// A draft may come into a chat a moment after the chat itself.
const SETTLE_MS: u64 = 600;
/// Teams was seen putting a prefilled text in twice. It must stay the same for so long.
const STABLE_MS: u64 = 1_500;
/// How long the parts of a window found once are used again without looking at the whole window.
const KEEP_MS: u64 = 30_000;
const POLL_MS: u64 = 2_000;

/// An answer whose delivery is not known: the messages before it and its bare text.
struct Pending {
    before: Vec<u64>,
    text: String,
}

impl Pending {
    fn is(&self, m: &Message) -> bool {
        bare(&m.text) == self.text && m.id.is_none_or(|id| !self.before.contains(&id))
    }
    /// Shown is not delivered: Teams shows a message before its server has it.
    fn delivered(&self, all: &[Message]) -> bool {
        all.iter().any(|m| self.is(m) && m.id.is_some() && m.sent)
    }
}

/// One answer on its way.
struct Run {
    start: u64,
    /// The time of the last input before it began.
    quiet: u64,
    /// A text of ours is in the editor, not sent.
    left: bool,
    times: Value,
    locked: bool,
    /// The window that was in front before.
    front: isize,
}

impl Run {
    /// Nobody may use the computer for `idle_ms`; a locked one is not used by anybody.
    fn begin(ui: &mut dyn Teams, idle_ms: u64) -> Result<Run, &'static str> {
        let locked = ui.locked();
        if !locked && ui.idle_ms() < idle_ms {
            return Err("in-use");
        }
        // A link would start Teams: that is for the user.
        if ui.windows().is_empty() && !ui.running() {
            return Err("no-teams");
        }
        let start = ui.now_ms();
        Ok(Run { start, quiet: start - ui.idle_ms(), left: false, times: json!({}), locked, front: ui.foreground() })
    }
    /// Puts the old window back in front, unless somebody is there by now.
    fn end(self, ui: &mut dyn Teams, state: &str) -> Value {
        if !self.touched(ui) && self.front != 0 && ui.foreground() != self.front {
            ui.restore(self.front);
        }
        json!({ "state": state, "left": self.left, "locked": self.locked, "times": self.times })
    }
    /// Somebody moved the mouse or pressed a key since.
    fn touched(&self, ui: &mut dyn Teams) -> bool {
        const CLOCK_MS: u64 = 100;
        ui.now_ms() - ui.idle_ms() > self.quiet + CLOCK_MS
    }
    fn check(&self, ui: &mut dyn Teams) -> Result<(), &'static str> {
        if self.touched(ui) { Err("in-use") } else { Ok(()) }
    }
    fn time(&mut self, ui: &mut dyn Teams, step: &str) {
        self.times[step] = json!(ui.now_ms() - self.start);
    }
}

/// One process, one chat.
pub struct Session {
    allowed: String,
    /// The only Teams window, with the parts of its last outline, and when that was.
    kept: Option<(isize, Chat, u64)>,
    pending: Option<Pending>,
    /// What an empty editor of this chat shows, from the last time one was seen.
    hints: Option<Vec<String>>,
    /// Looks at the chat made while waiting, and how long Teams took to answer them.
    reads: u64,
    read_ms: u64,
}

impl Session {
    pub fn new(chat: &str) -> Self {
        Session { allowed: chat.into(), kept: None, pending: None, hints: None, reads: 0, read_ms: 0 }
    }

    /// The allowed chat in every window that shows it, or why there is none. Cheap while nothing changes: one request for
    /// the pane.
    fn snaps(&mut self, ui: &mut dyn Teams) -> Result<Vec<(isize, Snap)>, &'static str> {
        let windows = ui.windows();
        if let Some((w, chat, at)) = self.kept.take() {
            if windows == [w] && ui.now_ms() < at + KEEP_MS {
                if let Some(snap) = texts(ui, &chat, &self.allowed) {
                    self.learn(&snap);
                    self.kept = Some((w, chat, at));
                    return Ok(vec![(w, snap)]);
                }
            }
        }
        if windows.is_empty() {
            return Err("no-teams");
        }
        let only = windows.len() == 1;
        let (mut found, mut why) = (Vec::new(), "not-open");
        for w in windows {
            match look(ui, w, &self.allowed) {
                View::Open(chat) => {
                    // The user went on in the middle of it: the next look will say where to.
                    let Some(snap) = texts(ui, &chat, &self.allowed) else { return Err("changed") };
                    self.learn(&snap);
                    found.push((w, snap));
                    if only {
                        self.kept = Some((w, chat, ui.now_ms()));
                    }
                }
                View::Different => why = "different",
                View::Waking if why == "not-open" => why = "waking",
                _ => {}
            }
        }
        if found.is_empty() { Err(why) } else { Ok(found) }
    }

    fn learn(&mut self, snap: &Snap) {
        if let Some(hints) = empty_editor(snap.editor()) {
            // Right after opening an editor may show nothing yet.
            if self.hints.is_none() || hints.iter().any(|h| !bare(h).is_empty()) {
                self.hints = Some(hints);
            }
        }
    }

    /// The messages newer than `after`. A long one comes without its text: it is a note of the user, not for us.
    fn read(&mut self, ui: &mut dyn Teams, after: u64, max_text: usize) -> Value {
        let snaps = match self.snaps(ui) {
            Ok(s) => s,
            Err(why) => return json!({ "state": why, "messages": [] }),
        };
        let mut all: Vec<Message> = Vec::new();
        for (_, snap) in &snaps {
            let Some(found) = messages(&snap.nodes) else { return json!({ "state": "different", "messages": [] }) };
            all.extend(found);
        }
        let mut out = json!({ "state": "ok" });
        if self.pending.as_ref().is_some_and(|p| p.delivered(&all)) {
            self.pending = None;
            out["delivered"] = json!(true);
        }
        let mut new: Vec<(u64, &str)> = all.iter().filter_map(|m| m.id.filter(|id| *id > after).map(|id| (id, m.text.as_str()))).collect();
        new.sort();
        new.dedup_by_key(|m| m.0);
        out["messages"] = new.iter().map(|(id, text)| if text.chars().count() <= max_text { json!({ "id": id, "text": text }) } else { json!({ "id": id }) }).collect();
        out
    }

    /// Reads until there is something new, the state is no longer `known`, or the time is over.
    fn wait(&mut self, ui: &mut dyn Teams, after: u64, max_text: usize, known: &str, wait_ms: u64) -> Value {
        let until = ui.now_ms() + wait_ms;
        loop {
            let began = ui.now_ms();
            let mut out = self.read(ui, after, max_text);
            self.reads += 1;
            self.read_ms += ui.now_ms() - began;
            // Changing right now: not worth telling.
            let same = out["state"] == known || out["state"] == "changed";
            if !same || out["messages"] != json!([]) || out["delivered"] == true || ui.now_ms() + POLL_MS > until {
                out["cost"] = json!({ "reads": self.reads, "readMs": self.read_ms, "cpuMs": ui.cpu_ms() });
                return out;
            }
            ui.sleep(POLL_MS);
        }
    }

    /// Writes one answer into the allowed chat, if nobody uses the computer and nothing else is in its editor.
    fn send(&mut self, ui: &mut dyn Teams, text: &str, idle_ms: u64) -> Value {
        if !text_ok(text) || link(&self.allowed, Some(text)).len() > MAX_LINK {
            return json!({ "state": "refused", "left": false });
        }
        match Run::begin(ui, idle_ms) {
            Err(why) => json!({ "state": why, "left": false }),
            Ok(mut run) => {
                let (Ok(state) | Err(state)) = self.write(ui, text, &mut run);
                run.end(ui, state)
            }
        }
    }

    /// Shows the allowed chat in Teams, for reading, if nobody uses the computer.
    fn open(&mut self, ui: &mut dyn Teams, idle_ms: u64) -> Value {
        match Run::begin(ui, idle_ms) {
            Err(why) => json!({ "state": why, "left": false }),
            Ok(mut run) => {
                // The link is only for a window that shows something else.
                let state = match self.snaps(ui) {
                    Ok(_) => "ok",
                    Err(_) => match self.open_chat(ui, "", &mut run) {
                        Ok(_) | Err("draft" | "leftover") => "ok",
                        Err(why) => why,
                    },
                };
                run.left = false;
                run.end(ui, state)
            }
        }
    }

    fn write(&mut self, ui: &mut dyn Teams, text: &str, run: &mut Run) -> Result<&'static str, &'static str> {
        let ours = bare(text);
        // Is our text there already, left from an earlier try? Or a draft of the user, which ends it here?
        let there = match self.boxes(ui, &ours) {
            Ok(there) => there,
            Err("draft" | "leftover" | "changed") => self.settled(ui, &ours, run)?,
            // Another page is open. A draft in the chat will show after the link, which leaves it alone.
            Err("not-open") if self.hints.is_some() => false,
            // It cannot be said what is open, or how an empty box looks: first the chat alone, then the same as when it was open.
            Err(_) => {
                let there = self.open_chat(ui, &ours, run)?;
                run.time(ui, "opened");
                there
            }
        };
        if let Ok(snaps) = self.snaps(ui) {
            for (w, snap) in snaps {
                messages(&snap.nodes).ok_or("different")?;
                if !matches!(look(ui, w, &self.allowed), View::Open(chat) if chat.send.is_some()) {
                    return Err("different");
                }
            }
            self.kept = None;
        }
        // A text that is there already only needs to be sent.
        if !there {
            self.leave(ui, run)?;
            run.time(ui, "away");
            self.fill(ui, text, run)?;
        }
        let window = self.filled(ui, &ours, run)?;
        run.time(ui, "filled");
        let before = self.press(ui, window, &ours, run)?;
        run.left = false;
        run.time(ui, "pressed");
        let sent = Pending { before, text: ours };
        let mut until = ui.now_ms() + SHOWN_MS;
        let mut shown = false;
        loop {
            ui.sleep(STEP_MS);
            let all: Vec<Message> = self.snaps(ui).unwrap_or_default().iter().filter_map(|(_, s)| messages(&s.nodes)).flatten().collect();
            if !shown && all.iter().any(|m| sent.is(m)) {
                shown = true;
                until = ui.now_ms() + DELIVERED_MS;
                run.time(ui, "shown");
            }
            if sent.delivered(&all) {
                run.time(ui, "delivered");
                return Ok("sent");
            }
            if ui.now_ms() >= until {
                self.pending = Some(sent);
                return Ok(if shown { "pending" } else { "unconfirmed" });
            }
        }
    }

    /// How a text gets into the empty editor. The one place to change when Teams changes this. Only from another page (`leave`).
    fn fill(&self, ui: &mut dyn Teams, text: &str, run: &mut Run) -> Result<(), &'static str> {
        run.check(ui)?;
        ui.open(&link(&self.allowed, Some(text))).map_err(|_| "not-opened")?;
        // From now on it may come in, also when nobody looks any more.
        run.left = true;
        Ok(())
    }

    /// Teams' main window goes to a page without a chat, unless it shows something else than the own chat already.
    fn leave(&mut self, ui: &mut dyn Teams, run: &mut Run) -> Result<(), &'static str> {
        self.kept = None;
        let until = ui.now_ms() + LEAVE_MS;
        let mut pressed = false;
        loop {
            run.check(ui)?;
            let windows: Vec<(isize, Vec<Node>)> = ui.windows().into_iter().filter_map(|w| Some((w, ui.outline(w).ok()?))).collect();
            // The link acts in the main window. If none can be told from the others, none may show the chat.
            let main = |nodes: &[Node]| nodes.iter().any(|n| n.id == SEARCH);
            let any = windows.iter().any(|(_, nodes)| main(nodes));
            let there = windows.iter().find(|(_, nodes)| (main(nodes) || !any) && matches!(view(nodes, &self.allowed), View::Open(_) | View::Different));
            let Some((w, _)) = there else { return Ok(()) };
            if !pressed {
                let nodes = ui.outline(*w).map_err(|_| "changed")?;
                let button = |id: &str| {
                    let found: Vec<usize> = (0..nodes.len()).filter(|&i| nodes[i].kind == "Button" && nodes[i].id == id).collect();
                    match found[..] { [one] => Some(one), _ => None }
                };
                let page = PAGES.iter().find_map(|id| button(id)).ok_or("cannot-leave")?;
                ui.click(page).map_err(|_| "cannot-leave")?;
                pressed = true;
            } else if ui.now_ms() >= until {
                return Err("cannot-leave");
            }
            ui.sleep(STEP_MS);
        }
    }

    /// Opens the chat alone, without a text.
    fn open_chat(&mut self, ui: &mut dyn Teams, ours: &str, run: &mut Run) -> Result<bool, &'static str> {
        ui.open(&link(&self.allowed, None)).map_err(|_| "not-opened")?;
        ui.sleep(STEP_MS);
        self.settled(ui, ours, run)
    }

    /// `boxes`, once nothing changes in them any more.
    fn settled(&mut self, ui: &mut dyn Teams, ours: &str, run: &mut Run) -> Result<bool, &'static str> {
        let until = ui.now_ms() + OPEN_MS;
        let mut since: Option<(Result<bool, &'static str>, u64)> = None;
        loop {
            run.check(ui)?;
            let now = self.boxes(ui, ours);
            let at = match since.take() { Some((first, at)) if first == now => at, _ => ui.now_ms() };
            let settled = ui.now_ms() >= at + SETTLE_MS;
            match &now {
                Ok(_) | Err("draft" | "leftover") if settled => {
                    run.left = now == Err("leftover");
                    return now;
                }
                _ if ui.now_ms() >= until => return Err(match now { Err("not-open" | "waking" | "no-teams") => "not-opened", Err(why) => why, Ok(_) => "changed" }),
                // The window may still be on its way to the chat.
                _ => since = Some((now, at)),
            }
            ui.sleep(STEP_MS);
        }
    }

    /// Waits until our text is in exactly one editor, once, and nothing changes it any more.
    fn filled(&mut self, ui: &mut dyn Teams, ours: &str, run: &mut Run) -> Result<isize, &'static str> {
        let until = ui.now_ms() + FILL_MS;
        let mut since: Option<(Vec<(isize, String)>, u64)> = None;
        loop {
            ui.sleep(STEP_MS);
            let snaps = self.snaps(ui);
            let hints = self.hints.clone().unwrap_or_default();
            let open = snaps.is_ok();
            let now: Vec<(isize, String)> = snaps.unwrap_or_default().iter().map(|(w, snap)| (*w, snap.written(&hints))).filter(|(_, text)| !text.is_empty()).collect();
            run.check(ui)?;
            let late = ui.now_ms() >= until;
            if now.is_empty() {
                since = None;
                if late {
                    // The chat is there and its box is empty: nothing came in.
                    run.left = !open;
                    return Err(if open { "not-filled" } else { "changed" });
                }
                continue;
            }
            let at = match since.take() { Some((first, at)) if first == now => at, _ => ui.now_ms() };
            if ui.now_ms() >= at + STABLE_MS {
                return match &now[..] {
                    [(w, text)] if text == ours => Ok(*w),
                    [(_, text)] => {
                        let why = other_text(text, ours);
                        // The link leaves a draft alone: then nothing of ours is there.
                        run.left = why != "draft";
                        Err(why)
                    }
                    // The same chat in two windows, and both got it.
                    _ => Err("twice"),
                };
            }
            if late {
                return Err("changed");
            }
            since = Some((now, at));
        }
    }

    /// Send, right after a last look at the whole window: still this chat, still exactly our text in its editor. Gives the
    /// messages there were before.
    fn press(&mut self, ui: &mut dyn Teams, w: isize, ours: &str, run: &Run) -> Result<Vec<u64>, &'static str> {
        self.kept = None;
        let View::Open(chat) = look(ui, w, &self.allowed) else { return Err("changed") };
        let button = chat.send.ok_or("different")?;
        let snap = texts(ui, &chat, &self.allowed).ok_or("changed")?;
        let text = snap.written(self.hints.as_deref().unwrap_or_default());
        if text != ours {
            return Err(other_text(&text, ours));
        }
        let before = messages(&snap.nodes).ok_or("different")?.iter().filter_map(|m| m.id).collect();
        run.check(ui)?;
        ui.invoke(button).map_err(|_| "not-sent")?;
        Ok(before)
    }

    /// Whether exactly our text is in the box of the allowed chat; an error when something else is, or it is not open.
    fn boxes(&mut self, ui: &mut dyn Teams, ours: &str) -> Result<bool, &'static str> {
        let mut there = false;
        for (_, snap) in self.snaps(ui)? {
            if empty_editor(snap.editor()).is_none() {
                let text = snap.written(self.hints.as_deref().unwrap_or_default());
                if text != ours {
                    return Err(if text.starts_with(bare(MARK).as_str()) { "leftover" } else { "draft" });
                }
                there = true;
            }
        }
        Ok(there)
    }

    /// One request of the plugin.
    pub fn handle(&mut self, ui: &mut dyn Teams, op: &str, p: &Value) -> Result<Value, String> {
        match op {
            "wait" => Ok(self.wait(ui, p["after"].as_u64().ok_or("after is missing")?, p["maxText"].as_u64().unwrap_or(40).min(200) as usize,
                p["known"].as_str().unwrap_or(""), p["waitMs"].as_u64().unwrap_or(0).min(60_000))),
            "send" => Ok(self.send(ui, p["text"].as_str().unwrap_or(""), idle_of(p))),
            "open" => Ok(self.open(ui, idle_of(p))),
            _ => Err(format!("unknown request: {op}")),
        }
    }
}

/// How long nobody must have touched the computer.
fn idle_of(p: &Value) -> u64 {
    p["idleMs"].as_u64().unwrap_or(60_000).max(30_000)
}

/// Why a text is not ours: the prefilled one twice in a row, another one of PKM or with ours in it, or the user's own.
fn other_text(text: &str, ours: &str) -> &'static str {
    if text.len() == 2 * ours.len() && text.strip_prefix(ours) == Some(ours) {
        "twice"
    } else if text.contains(bare(MARK).as_str()) || text.is_empty() {
        "text-differs"
    } else {
        "draft"
    }
}
