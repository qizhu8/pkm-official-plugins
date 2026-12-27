//! A pretend Teams for tests, built from the element tree of a real one (`fixtures/teams-own-chat.txt`: ids masked with
//! `#`, texts only as lengths). Time passes only when the code under test sleeps.
//!
//! The link that fills in a text behaves as the real one did (Teams 26351): from another page the text comes in once, about
//! a second later; with the chat open it may not come in at all or come in twice; a draft is left alone.

use super::teams::{Node, Teams};
use serde_json::{json, Value};

const TREE: &str = include_str!("../../fixtures/teams-own-chat.txt");

fn parse() -> Vec<Node> {
    TREE.lines().filter_map(|line| {
        let (depth, rest) = line.split_once(' ')?;
        let (kind, rest) = rest.split_once(" id=[")?;
        let (id, rest) = rest.split_once("] text=")?;
        let (len, patterns) = rest.split_once(' ').unwrap_or((rest, ""));
        let mut node = Node { depth: depth.parse().ok()?, kind: kind.into(), id: id.into(), name: "x".repeat(len.trim().parse().ok()?), invoke: false };
        node.invoke = patterns.split([',', ' ']).any(|p| p.trim() == "Invoke");
        Some(node)
    }).collect()
}

#[derive(Clone)]
struct Win {
    chat: String,
    messages: Vec<(u64, String)>,
    /// The last message was sent here and has no sign before this time.
    sending: u64,
    draft: String,
}

pub struct Sim {
    windows: Vec<Win>,
    front: isize,
    shown: Vec<Node>,
    /// The window of the last outline.
    looked: usize,
    now: u64,
    idle_from: u64,
    placeholder: String,
    /// Whether hints stay while something is written.
    hints_stay: bool,
    broken: String,
    /// What happens next at `opened`, `filled` or `pressed`: a `sim.*` request.
    then: Vec<(String, Value)>,
    /// The link does not fill the editor, or puts this in.
    fills: Option<String>,
    /// How often a text comes in when the chat was open already: 0 or 2.
    when_open: usize,
    /// The own chat while another page is shown: its messages and its draft stay.
    own: Option<Win>,
    /// Buttons missing in the app bar.
    missing: Vec<String>,
    /// Texts on their way into the own chat's editor.
    coming: Vec<(u64, String)>,
    quit: bool,
    pub log: Vec<Value>,
    locked: bool,
    /// Outlines and pane readings made.
    looks: (usize, usize),
    /// A message sent here gets the sign of a sent one after so long.
    delivery_ms: u64,
    /// The link puts its text in once more after so long.
    again_ms: Option<u64>,
}

const SECRET: &str = "what somebody else wrote";
/// A page of Teams without a chat.
const PAGE: &str = "page";
/// The masked ids of two buttons in the app bar, and the real ones.
const APPS: [(&str, &str, &str); 2] = [("#-#fc-#ef#-b#-#", "ef56c0de-36fc-4ef8-b417-3d82ba9d073c", "calendar"), ("#-c#e-#-#f#-#", "20c3440d-c67e-4420-9f80-0e50c39693df", "calls")];
const FILL_MS: u64 = 1_100;
const PLACE: &str = "Type a message";

impl Sim {
    pub fn new() -> Self {
        Sim {
            windows: vec![Win { chat: "48:notes".into(), messages: vec![], draft: String::new(), sending: 0 }], front: 77, shown: vec![], looked: 0,
            now: 1_000_000, idle_from: 0, placeholder: PLACE.into(), hints_stay: false, broken: String::new(), then: vec![],
            fills: None, when_open: 2, own: None, missing: vec![], coming: vec![], quit: false, log: vec![],
            locked: false, looks: (0, 0), delivery_ms: 300, again_ms: None,
        }
    }

    /// `sim.<op>`: the test plays the user, Teams or Windows.
    pub fn sim(&mut self, op: &str, p: &Value) -> Result<Value, String> {
        let at = p["window"].as_u64().unwrap_or(0) as usize;
        let text = |key: &str| p[key].as_str().unwrap_or("").to_string();
        match op {
            "say" => {
                let chat = p["chat"].as_str().unwrap_or("48:notes");
                for w in self.windows.iter_mut().filter(|w| w.chat == chat) {
                    w.messages.push((p["at"].as_u64().ok_or("at")?, p["text"].as_str().unwrap_or("").into()));
                }
            }
            "show" => {
                if at >= self.windows.len() {
                    self.windows.push(Win { chat: PAGE.into(), messages: vec![], draft: String::new(), sending: 0 });
                }
                self.go(at, &text("chat"));
                if !text("draft").is_empty() {
                    self.windows[at].draft = text("draft");
                }
            }
            "whenOpen" => self.when_open = p["times"].as_u64().unwrap_or(0) as usize,
            "missing" => self.missing.push(text("app")),
            "draft" => match self.windows.iter_mut().chain(self.own.as_mut()).find(|w| w.chat == "48:notes") {
                Some(w) => w.draft = text("text"),
                None => self.own = Some(Win { chat: "48:notes".into(), messages: vec![], draft: text("text"), sending: 0 }),
            },
            "close" => self.windows.clear(),
            "touch" => self.idle_from = self.now,
            "idle" => { self.now += p["ms"].as_u64().unwrap_or(0) }
            "language" => self.placeholder = text("placeholder"),
            "hintsStay" => self.hints_stay = true,
            "break" => self.broken = text("what"),
            "then" => self.then.push((text("when"), p["do"].clone())),
            "fills" => self.fills = Some(text("text")),
            "lock" => self.locked = true,
            "delivery" => self.delivery_ms = p["ms"].as_u64().unwrap_or(0),
            "again" => self.again_ms = p["ms"].as_u64(),
            "quit" => { self.windows.clear(); self.quit = true }
            "log" => return Ok(json!({ "log": self.log, "front": self.front, "looks": [self.looks.0, self.looks.1], "drafts": self.windows.iter().map(|w| &w.draft).collect::<Vec<_>>(), "own": self.draft() })),
            _ => return Err(format!("unknown request: sim.{op}")),
        }
        Ok(json!({}))
    }

    /// A window goes to another chat or page. The own chat keeps what is in it.
    fn go(&mut self, at: usize, chat: &str) {
        if self.windows[at].chat == chat {
            return;
        }
        let new = if chat == "48:notes" { self.own.take() } else { Some(Win { chat: chat.into(), messages: vec![(5, SECRET.into())], draft: String::new(), sending: 0 }) }
            .unwrap_or(Win { chat: chat.into(), messages: vec![], draft: String::new(), sending: 0 });
        let old = std::mem::replace(&mut self.windows[at], new);
        if old.chat == "48:notes" {
            self.own = Some(old);
        }
    }

    /// What is in the editor of the own chat, shown or not.
    fn draft(&self) -> &str {
        self.windows.iter().chain(self.own.as_ref()).find(|w| w.chat == "48:notes").map_or("", |w| &w.draft)
    }

    fn happens(&mut self, when: &str) {
        let (now, later) = std::mem::take(&mut self.then).into_iter().partition(|(w, _)| w == when);
        self.then = later;
        let now: Vec<(String, Value)> = now;
        for (_, what) in now {
            let _ = self.sim(what["op"].as_str().unwrap_or(""), &what);
        }
    }

    fn tree(&self, w: &Win, main: bool) -> Vec<Node> {
        if self.broken == "asleep" {
            return parse().into_iter().take(6).collect();
        }
        let mut nodes = parse();
        for (masked, id, name) in APPS {
            let button = nodes.iter().position(|n| n.id == masked).unwrap();
            if !main || self.missing.iter().any(|m| m == name) { nodes.remove(button); } else { nodes[button].id = id.into(); }
        }
        if !main {
            nodes.retain(|n| n.id != "ms-searchux-input");
        }
        if w.chat == PAGE {
            let part = |nodes: &[Node], id: &str| {
                let i = nodes.iter().position(|n| n.id.starts_with(id)).unwrap();
                i..nodes[i + 1..].iter().position(|n| n.depth <= nodes[i].depth).map_or(nodes.len(), |e| i + 1 + e)
            };
            for id in ["message-pane-layout-", "chat-header-"] {
                let gone = part(&nodes, id);
                nodes.drain(gone);
            }
            return nodes;
        }
        let mut number = 0;
        for n in nodes.iter_mut() {
            if n.id.starts_with("chat-header-") {
                n.id = format!("chat-header-{}", w.chat);
            } else if n.id == "timestamp-#" {
                number += 1;
            }
            n.id = n.id.replace('#', &number.to_string());
            if n.id.starts_with("new-message-") {
                n.name = self.placeholder.clone();
            }
        }
        // New messages after the last one, each a copy of its shape. Only the last one carries the sign.
        let last = nodes.iter().rposition(|n| n.id.starts_with("read-status-icon-")).unwrap();
        let mut sign = nodes.remove(last);
        let node = |depth: usize, kind: &str, id: String, name: &str| Node { depth, kind: kind.into(), id, name: name.into(), invoke: false };
        let new: Vec<Node> = w.messages.iter().flat_map(|(id, text)| [
            node(13, "Text", format!("timestamp-{id}"), "9:41"), node(13, "Text", String::new(), "Sam"),
            node(13, "Group", format!("message-body-{id}"), &format!("Sam {text} 9:41")), node(14, "Button", String::new(), "react"),
            node(14, "Group", format!("content-{id}"), text), node(15, "Text", String::new(), text),
        ]).collect();
        if let Some((id, _)) = w.messages.last() {
            sign.id = format!("read-status-icon-{id}");
        }
        let after = last + new.len();
        nodes.splice(last..last, new);
        if self.now >= w.sending {
            nodes.insert(after, sign);
        }
        let editor = nodes.iter().position(|n| n.id.starts_with("new-message-")).unwrap();
        let hints = [self.placeholder.as_str(), "for you", " "];
        let texts: Vec<&str> = if w.draft.is_empty() { hints.to_vec() } else {
            w.draft.split('\n').chain(if self.hints_stay { vec!["for you"] } else { vec![] }).collect()
        };
        nodes.splice(editor + 1..editor + 4, texts.into_iter().map(|t| node(11, "Text", String::new(), t)));
        let editor_id = nodes[editor].id.clone();
        match self.broken.as_str() {
            "no-header" => nodes.retain(|n| !n.id.starts_with("chat-header-")),
            "no-editor" => nodes.retain(|n| !n.id.starts_with("new-message-")),
            "no-send" => { nodes.remove(nodes.iter().rposition(|n| n.kind == "Button" && n.depth == 11).unwrap()); }
            "two-send" => { let i = nodes.iter().rposition(|n| n.kind == "Button" && n.depth == 11).unwrap(); nodes.insert(i, nodes[i].clone()); }
            "no-menu" => nodes.retain(|n| !n.id.starts_with("sendMessageCommands")),
            "two-headers" => { let i = nodes.iter().position(|n| n.id.starts_with("chat-header-")).unwrap(); nodes.insert(i, nodes[i].clone()); }
            "two-editors" => nodes.insert(editor, node(10, "Edit", editor_id, "")),
            "two-messages" => { let i = nodes.iter().position(|n| n.id.starts_with("message-body-")).unwrap(); let e = nodes[i..i + 3].to_vec(); nodes.splice(i..i, e); }
            "picture" => nodes.insert(editor + 1, node(11, "Image", String::new(), "")),
            _ => {}
        }
        nodes
    }
}

impl Teams for Sim {
    fn windows(&mut self) -> Vec<isize> {
        (1..=self.windows.len() as isize).collect()
    }
    fn outline(&mut self, window: isize) -> Result<Vec<Node>, String> {
        self.looks.0 += 1;
        self.looked = window as usize - 1;
        self.shown = self.tree(&self.windows[self.looked].clone(), self.looked == 0);
        Ok(self.shown.iter().cloned().map(|n| Node { name: String::new(), ..n }).collect())
    }
    fn texts(&mut self, index: usize) -> Result<Vec<Node>, String> {
        // Elements stay usable after the outline: what they hold is what the window shows now.
        self.looks.1 += 1;
        let Some(win) = self.windows.get(self.looked).cloned() else { return Err("gone".into()) };
        // Texts of another chat would be a leak: it is seen in the log.
        if win.chat != "48:notes" {
            self.log.push(json!({ "leak": win.chat }));
        }
        let id = self.shown[index].id.clone();
        self.shown = self.tree(&win, self.looked == 0);
        let index = self.shown.iter().position(|n| n.id == id).ok_or("gone")?;
        let end = self.shown[index + 1..].iter().position(|n| n.depth <= self.shown[index].depth).map_or(self.shown.len(), |i| index + 1 + i);
        let out = self.shown[index..end].to_vec();
        self.happens("texts");
        Ok(out)
    }
    fn id(&mut self, index: usize) -> Result<String, String> {
        // Another chat has another header.
        match self.windows.get(self.looked) {
            Some(w) if self.shown[index].id == format!("chat-header-{}", w.chat) => Ok(self.shown[index].id.clone()),
            _ => Err("gone".into()),
        }
    }
    fn invoke(&mut self, index: usize) -> Result<(), String> {
        let button = &self.shown[index];
        self.log.push(json!({ "press": button.name.len(), "kind": button.kind, "chat": self.windows[self.looked].chat }));
        if self.broken == "press" {
            return Err("no".into());
        }
        let (id, delivered) = (self.now + 1_700_000_000_000, self.now + self.delivery_ms);
        let w = &mut self.windows[self.looked];
        let text = std::mem::take(&mut w.draft);
        if self.broken != "lost" {
            w.messages.push((id, text));
            w.sending = delivered;
        }
        self.happens("pressed");
        Ok(())
    }
    fn click(&mut self, index: usize) -> Result<(), String> {
        let id = &self.shown[index].id;
        let (_, _, name) = APPS.iter().find(|(_, real, _)| real == id).ok_or("not a page")?;
        self.log.push(json!({ "page": name }));
        if self.broken != "stuck" {
            self.go(self.looked, PAGE);
        }
        self.happens("away");
        Ok(())
    }
    fn open(&mut self, link: &str) -> Result<(), String> {
        self.log.push(json!({ "open": link }));
        if self.broken == "link" {
            return Err("no".into());
        }
        let to = link.strip_prefix("msteams:/l/chat/").and_then(|l| l.split_once('/')).map(|(chat, _)| chat.to_string()).ok_or("no chat")?;
        // Teams without a window opens one.
        if self.windows.is_empty() {
            self.windows.push(Win { chat: PAGE.into(), messages: vec![], draft: String::new(), sending: 0 });
        }
        // It acts in the main window.
        let at = 0;
        let was_open = self.windows[at].chat == to;
        self.go(at, &to);
        self.front = at as isize + 1;
        if let Some((_, message)) = link.split_once("?message=") {
            let mut bytes = Vec::new();
            let mut rest = message.bytes();
            while let Some(b) = rest.next() {
                bytes.push(if b == b'%' { u8::from_str_radix(&String::from_utf8_lossy(&[rest.next().unwrap(), rest.next().unwrap()]), 16).unwrap() } else { b });
            }
            if was_open {
                self.log.push(json!({ "wrong": "the chat was open" }));
            }
            if self.draft().is_empty() {
                let text = self.fills.clone().unwrap_or(String::from_utf8(bytes).unwrap());
                let at = self.now + FILL_MS;
                for _ in 0..if was_open { self.when_open } else { 1 } {
                    self.coming.push((at, text.clone()));
                }
                self.coming.extend(self.again_ms.map(|ms| (at + ms, text)));
            }
            self.happens("filled");
        } else {
            self.happens("opened");
        }
        Ok(())
    }
    fn idle_ms(&mut self) -> u64 {
        self.now - self.idle_from
    }
    fn now_ms(&mut self) -> u64 {
        self.now
    }
    fn sleep(&mut self, ms: u64) {
        self.now += ms;
        let now = self.now;
        let (due, later) = std::mem::take(&mut self.coming).into_iter().partition(|(at, _)| now >= *at);
        self.coming = later;
        let due: Vec<(u64, String)> = due;
        for (_, text) in due {
            // One draft: every window that shows the chat has it.
            for w in self.windows.iter_mut().chain(self.own.as_mut()).filter(|w| w.chat == "48:notes") {
                w.draft += &text;
            }
        }
    }
    fn locked(&mut self) -> bool {
        self.locked
    }
    fn foreground(&mut self) -> isize {
        self.front
    }
    fn restore(&mut self, window: isize) {
        self.front = window;
    }
    fn running(&mut self) -> bool {
        !self.quit
    }
    fn cpu_ms(&mut self) -> u64 {
        7
    }
}

#[cfg(test)]
mod tests {
    use super::super::teams::{view, Session, View};
    use super::*;

    const TEXT: &str = "PKM: 2 computers\nDESK: online, PKM 5.1.38\n书房: offline";

    fn wait(s: &mut Sim, session: &mut Session, p: Value) -> Value {
        let mut out = session.handle(s, "wait", &p).unwrap();
        out.as_object_mut().unwrap().remove("cost");
        out
    }
    fn read(s: &mut Sim, after: u64) -> Value {
        wait(s, &mut Session::new("48:notes"), json!({ "after": after, "maxText": 20 }))
    }
    fn answer(s: &mut Sim, session: &mut Session, text: &str) -> Value {
        session.handle(s, "send", &json!({ "text": text, "idleMs": 60000 })).unwrap()
    }
    fn words(r: &Value) -> String {
        format!("{}{}", r["state"].as_str().unwrap(), if r["left"] == true { ", left" } else { "" })
    }
    fn send(s: &mut Sim) -> String {
        send_text(s, TEXT)
    }
    fn send_text(s: &mut Sim, text: &str) -> String {
        words(&answer(s, &mut Session::new("48:notes"), text))
    }
    fn set(s: &mut Sim, op: &str, p: Value) {
        s.sim(op, &p).unwrap();
    }
    fn pressed(s: &Sim) -> usize {
        s.log.iter().filter(|l| l.get("press").is_some()).count()
    }
    fn opened(s: &Sim) -> usize {
        // With the chat open the link does the wrong thing: that never happens.
        assert!(!s.log.iter().any(|l| l.get("wrong").is_some()), "{:?}", s.log);
        s.log.iter().filter(|l| l.get("open").is_some()).count()
    }
    fn pages(s: &Sim) -> Vec<&str> {
        s.log.iter().filter_map(|l| l["page"].as_str()).collect()
    }
    /// A session that has read the chat before, as when a question came from it.
    fn known(s: &mut Sim) -> Session {
        let mut session = Session::new("48:notes");
        assert_eq!(wait(s, &mut session, json!({ "after": 1_800_000_000_000u64 }))["state"], "ok");
        session
    }

    #[test]
    fn the_real_tree_is_understood() {
        let mut s = Sim::new();
        let nodes = s.outline(1).unwrap();
        assert!(nodes.len() > 400);
        let View::Open(chat) = view(&nodes, "48:notes") else { panic!("not the own chat") };
        let send = &s.shown[chat.send.unwrap()];
        assert_eq!((send.kind.as_str(), send.name.len()), ("Button", 4)); // "Send" on the English Teams
    }

    #[test]
    fn reads_only_newer_and_short_messages() {
        let mut s = Sim::new();
        set(&mut s, "say", json!({ "at": 1000, "text": "status" }));
        set(&mut s, "say", json!({ "at": 2000, "text": " 状态 " }));
        set(&mut s, "say", json!({ "at": 3000, "text": "a long private note of the user" }));
        assert_eq!(read(&mut s, 1000), json!({ "state": "ok", "messages": [{ "id": 2000, "text": "状态" }, { "id": 3000 }] }));
        // The same chat in two windows is one chat.
        set(&mut s, "show", json!({ "window": 1, "chat": "48:notes" }));
        set(&mut s, "say", json!({ "at": 4000, "text": "help" }));
        assert_eq!(read(&mut s, 3000)["messages"], json!([{ "id": 4000, "text": "help" }]));
    }

    #[test]
    fn another_chat_is_never_read() {
        let mut s = Sim::new();
        set(&mut s, "show", json!({ "chat": "19:abc@thread.v2" }));
        assert_eq!(read(&mut s, 0), json!({ "state": "not-open", "messages": [] }));
        // The user goes to another chat while the texts are fetched: they are thrown away.
        let mut s2 = Sim::new();
        set(&mut s2, "then", json!({ "when": "texts", "do": { "op": "show", "chat": "19:abc@thread.v2" } }));
        assert_eq!(read(&mut s2, 0), json!({ "state": "changed", "messages": [] }));
        assert!(s.log.is_empty() && s2.log.is_empty());
    }

    #[test]
    fn a_window_built_otherwise_stops_everything() {
        for what in ["no-header", "no-editor", "two-headers", "two-editors", "two-messages"] {
            let mut s = Sim::new();
            set(&mut s, "break", json!({ "what": what }));
            assert_eq!(read(&mut s, 0)["state"], "different", "{what}");
            assert_eq!(send(&mut s), "different", "{what}");
            assert_eq!((pressed(&s), opened(&s), pages(&s).len()), (0, (what != "two-messages") as usize, 0), "{what}");
        }
        for what in ["no-send", "two-send", "no-menu"] {
            let mut s = Sim::new();
            set(&mut s, "break", json!({ "what": what }));
            assert_eq!(read(&mut s, 0)["state"], "ok", "{what}");
            // Without a sure Send button nothing is put in either.
            assert_eq!(send(&mut s), "different", "{what}");
            assert_eq!((pressed(&s), opened(&s), s.windows[0].draft.as_str()), (0, 0, ""), "{what}");
        }
        let mut s = Sim::new();
        set(&mut s, "break", json!({ "what": "asleep" }));
        assert_eq!(read(&mut s, 0)["state"], "waking");
        set(&mut s, "quit", json!({}));
        assert_eq!(read(&mut s, 0)["state"], "no-teams");
        assert_eq!(send(&mut s), "no-teams");
    }

    #[test]
    fn leaves_the_chat_writes_the_answer_and_puts_the_old_window_back() {
        for times in [0, 2] {
            let mut s = Sim::new();
            set(&mut s, "whenOpen", json!({ "times": times }));
            assert_eq!(send(&mut s), "sent");
            assert_eq!(s.windows[0].messages.last().unwrap().1, TEXT);
            assert_eq!((pressed(&s), opened(&s), pages(&s), s.front), (1, 1, vec!["calendar"], 77));
            let link = s.log[1]["open"].as_str().unwrap();
            assert!(link.starts_with("msteams:/l/chat/48:notes/conversations?message=PKM%3A%202%20computers%0ADESK") && link.is_ascii());
            // The chat stays open for reading, and the next answer goes the same way.
            assert_eq!(read(&mut s, 1_800_000_000_000)["state"], "ok");
            assert_eq!((send_text(&mut s, "PKM: later").as_str(), pressed(&s), opened(&s)), ("sent", 2, 2));
        }
    }

    #[test]
    fn the_pretend_link_fails_with_the_chat_open_as_the_real_one() {
        for (times, draft) in [(0, String::new()), (2, "PKM: xPKM: x".into())] {
            let mut s = Sim::new();
            set(&mut s, "whenOpen", json!({ "times": times }));
            s.open("msteams:/l/chat/48:notes/conversations?message=PKM%3A%20x").unwrap();
            s.sleep(2000);
            assert_eq!(s.draft(), draft);
        }
    }

    #[test]
    fn from_another_page_or_chat_one_link_is_enough() {
        for chat in ["page", "19:abc@thread.v2"] {
            let mut s = Sim::new();
            let mut session = known(&mut s);
            set(&mut s, "show", json!({ "chat": chat }));
            assert_eq!(words(&answer(&mut s, &mut session, TEXT)), "sent");
            assert_eq!((pressed(&s), opened(&s), pages(&s).len()), (1, 1, 0));
            // Without having seen the chat before: first the chat alone, then away and back with the text.
            let mut s = Sim::new();
            set(&mut s, "show", json!({ "chat": chat }));
            assert_eq!(send(&mut s), "sent");
            assert_eq!((pressed(&s), opened(&s), pages(&s)), (1, 2, vec!["calendar"]));
            assert_eq!(s.log[0]["open"], "msteams:/l/chat/48:notes/conversations");
            assert!(!s.log.iter().any(|l| l.get("leak").is_some()));
        }
    }

    #[test]
    fn no_way_out_of_the_chat_no_link() {
        let mut s = Sim::new();
        set(&mut s, "missing", json!({ "app": "calendar" }));
        assert_eq!((send(&mut s).as_str(), pages(&s)), ("sent", vec!["calls"]));
        let mut s = Sim::new();
        set(&mut s, "missing", json!({ "app": "calendar" }));
        set(&mut s, "missing", json!({ "app": "calls" }));
        assert_eq!((send(&mut s).as_str(), opened(&s), pages(&s).len(), s.draft()), ("cannot-leave", 0, 0, ""));
        // The button does nothing.
        let mut s = Sim::new();
        set(&mut s, "break", json!({ "what": "stuck" }));
        let start = s.now;
        assert_eq!((send(&mut s).as_str(), opened(&s), pages(&s).len()), ("cannot-leave", 0, 1));
        assert!(s.now - start < 7000);
    }

    #[test]
    fn the_chat_in_two_windows() {
        // Only in its own window: the main one shows another page, so there is nothing to leave.
        let mut s = Sim::new();
        set(&mut s, "show", json!({ "chat": "page" }));
        set(&mut s, "show", json!({ "window": 1, "chat": "48:notes" }));
        // Then both windows show it, with the same draft: not one box with our text, so not sent.
        assert_eq!((send(&mut s).as_str(), pressed(&s), opened(&s), pages(&s).len()), ("twice, left", 0, 1, 0));
    }

    #[test]
    fn other_languages_and_staying_hints() {
        let mut s = Sim::new();
        set(&mut s, "language", json!({ "placeholder": "键入消息" }));
        set(&mut s, "hintsStay", json!({}));
        assert_eq!(send(&mut s), "sent");
    }

    #[test]
    fn a_draft_is_never_touched() {
        let mut s = Sim::new();
        set(&mut s, "draft", json!({ "text": "buy milk" }));
        assert_eq!(send(&mut s), "draft");
        // One that shows up a moment after the chat, and a picture.
        let mut s2 = Sim::new();
        set(&mut s2, "show", json!({ "chat": "19:abc@thread.v2" }));
        set(&mut s2, "then", json!({ "when": "texts", "do": { "op": "draft", "text": "buy milk" } }));
        assert_eq!(send(&mut s2), "draft");
        let mut s3 = Sim::new();
        set(&mut s3, "break", json!({ "what": "picture" }));
        assert_eq!(send(&mut s3), "draft");
        assert_eq!((s.windows[0].draft.as_str(), s2.windows[0].draft.as_str()), ("buy milk", "buy milk"));
        assert_eq!((pressed(&s), opened(&s), opened(&s2), opened(&s3)), (0, 0, 1, 0));
        // One in the chat while another page is open: seen after the link, which leaves it alone.
        for (draft, state) in [("buy milk", "draft"), ("PKM: old", "text-differs, left")] {
            let mut s = Sim::new();
            let mut session = known(&mut s);
            set(&mut s, "show", json!({ "chat": "page" }));
            set(&mut s, "draft", json!({ "text": draft }));
            assert_eq!(words(&answer(&mut s, &mut session, TEXT)), state);
            assert_eq!((pressed(&s), opened(&s), s.draft()), (0, 1, draft));
        }
    }

    #[test]
    fn opens_the_own_chat_when_nobody_is_there() {
        let mut s = Sim::new();
        let open = |s: &mut Sim| Session::new("48:notes").handle(s, "open", &json!({ "idleMs": 60000 })).unwrap()["state"].as_str().unwrap().to_string();
        set(&mut s, "show", json!({ "chat": "19:abc@thread.v2" }));
        assert_eq!((open(&mut s).as_str(), s.windows[0].chat.as_str(), s.front, opened(&s)), ("ok", "48:notes", 77, 1));
        assert_eq!(s.log[0]["open"], "msteams:/l/chat/48:notes/conversations");
        // Teams without a window has one then; a Teams that does not run is not started.
        set(&mut s, "close", json!({}));
        assert_eq!((open(&mut s).as_str(), s.windows.len()), ("ok", 1));
        set(&mut s, "touch", json!({}));
        assert_eq!((open(&mut s).as_str(), opened(&s)), ("in-use", 2));
        set(&mut s, "idle", json!({ "ms": 60_000 }));
        set(&mut s, "quit", json!({}));
        assert_eq!((open(&mut s).as_str(), opened(&s)), ("no-teams", 2));
    }

    #[test]
    fn the_chat_changes_between_check_and_send() {
        let mut s = Sim::new();
        set(&mut s, "then", json!({ "when": "filled", "do": { "op": "then", "when": "texts", "do": { "op": "show", "chat": "19:abc@thread.v2", "draft": TEXT } } }));
        assert_eq!(send(&mut s), "changed, left");
        assert_eq!(pressed(&s), 0);
        assert!(!s.log.iter().any(|l| l.get("leak").is_some()));
    }

    #[test]
    fn text_that_is_not_exactly_ours_stays_unsent() {
        for other in [format!("buy milk{TEXT}"), format!("{TEXT} and more"), "PKM: 2 computers".into()] {
            let mut s = Sim::new();
            set(&mut s, "fills", json!({ "text": other }));
            assert_eq!(send(&mut s), "text-differs, left");
            assert_eq!((pressed(&s), s.windows[0].draft.clone()), (0, other));
        }
        let mut s = Sim::new();
        set(&mut s, "fills", json!({ "text": "" }));
        assert_eq!((send(&mut s).as_str(), s.draft()), ("not-filled", ""));
    }

    #[test]
    fn somebody_at_the_computer_stops_it() {
        let mut s = Sim::new();
        set(&mut s, "touch", json!({}));
        set(&mut s, "idle", json!({ "ms": 59_000 }));
        assert_eq!(send(&mut s), "in-use");
        assert!(s.log.is_empty());
        for (when, state, links) in [("opened", "in-use", 1), ("away", "in-use", 1), ("filled", "in-use, left", 2)] {
            let mut s = Sim::new();
            set(&mut s, "show", json!({ "chat": "19:abc@thread.v2" }));
            set(&mut s, "then", json!({ "when": when, "do": { "op": "touch" } }));
            assert_eq!((send(&mut s).as_str(), pressed(&s), opened(&s)), (state, 0, links));
            assert_ne!(s.front, 77); // whoever is there now decides what is in front
        }
    }

    #[test]
    fn an_answer_that_is_not_seen_is_unconfirmed() {
        let mut s = Sim::new();
        set(&mut s, "break", json!({ "what": "lost" }));
        assert_eq!((send(&mut s).as_str(), pressed(&s)), ("unconfirmed", 1));
        set(&mut s, "break", json!({ "what": "press" }));
        assert_eq!(send(&mut s), "not-sent, left");
        set(&mut s, "show", json!({ "chat": "19:abc@thread.v2" }));
        set(&mut s, "break", json!({ "what": "link" }));
        assert_eq!(send(&mut s), "not-opened");
    }

    #[test]
    fn only_our_text() {
        let mut s = Sim::new();
        for text in ["hello", "PKM: see https://x.y", "PKM: a\u{202e}b", "PKM: a\u{7}b", &format!("PKM: {}", "x".repeat(1000)), &format!("PKM: {}", "汉".repeat(400))] {
            assert_eq!(send_text(&mut s, text), "refused");
        }
        assert!(s.log.is_empty());
    }
    #[test]
    fn a_text_put_in_twice_is_never_sent() {
        // The real Teams did it once; how much later the second one comes is not known.
        for ms in [0, 200, 500, 1000, 1400] {
            let mut s = Sim::new();
            set(&mut s, "again", json!({ "ms": ms }));
            assert_eq!((send(&mut s).as_str(), pressed(&s)), ("twice, left", 0), "{ms}");
            // It cannot be taken out again. The next answer does not add to it.
            assert_eq!((send_text(&mut s, "PKM: later").as_str(), pressed(&s), opened(&s)), ("leftover, left", 0, 1));
        }
        // Later than anybody waits: the answer is sent once, and what is left then is not added to.
        for ms in [2000, 3000] {
            let mut s = Sim::new();
            set(&mut s, "again", json!({ "ms": ms }));
            assert_eq!(send(&mut s), "sent", "{ms}");
            s.sleep(3000);
            assert_eq!((s.windows[0].messages.last().unwrap().1.as_str(), s.windows[0].draft.as_str()), (TEXT, TEXT));
            assert_eq!((send_text(&mut s, "PKM: later").as_str(), pressed(&s)), ("leftover, left", 1));
        }
    }

    #[test]
    fn the_same_text_left_there_is_sent_without_another_link() {
        let mut s = Sim::new();
        set(&mut s, "draft", json!({ "text": TEXT }));
        assert_eq!(words(&answer(&mut s, &mut Session::new("48:notes"), TEXT)), "sent");
        assert_eq!((pressed(&s), opened(&s), s.windows[0].messages.last().unwrap().1.as_str()), (1, 0, TEXT));
    }

    #[test]
    fn shown_is_not_delivered() {
        let mut s = Sim::new();
        let mut session = Session::new("48:notes");
        set(&mut s, "delivery", json!({ "ms": 60_000 }));
        let r = answer(&mut s, &mut session, TEXT);
        assert_eq!((words(&r).as_str(), r["times"]["delivered"].is_null(), r["times"]["shown"].is_u64()), ("pending", true, true));
        let mut look = |s: &mut Sim, wait_ms: u64| wait(s, &mut session, json!({ "after": 1_800_000_000_000u64, "known": "ok", "waitMs": wait_ms }))["delivered"].clone();
        assert_eq!(look(&mut s, 0), Value::Null);
        // It is told once, when it arrived, and never sent again.
        assert_eq!((look(&mut s, 60_000), look(&mut s, 0), pressed(&s)), (json!(true), Value::Null, 1));
    }

    #[test]
    fn waiting_is_cheap_and_tells_news_at_once() {
        let mut s = Sim::new();
        let mut session = Session::new("48:notes");
        let nothing = json!({ "state": "ok", "messages": [] });
        let ask = json!({ "after": 1000, "known": "ok", "waitMs": 20_000 });
        assert_eq!(wait(&mut s, &mut session, json!({ "after": 1000, "waitMs": 20_000 })), nothing);
        let (outlines, start) = (s.looks.0, s.now);
        assert_eq!(wait(&mut s, &mut session, ask.clone()), nothing);
        assert_eq!((s.now - start, s.looks.0 - outlines), (20_000, 0), "the whole window is not read again");
        set(&mut s, "then", json!({ "when": "texts", "do": { "op": "say", "at": 3000, "text": "status" } }));
        let start = s.now;
        assert_eq!(wait(&mut s, &mut session, ask.clone())["messages"][0]["id"], 3000);
        assert!(s.now - start <= 2000);
        set(&mut s, "show", json!({ "chat": "19:abc@thread.v2" }));
        assert_eq!(wait(&mut s, &mut session, ask)["state"], "not-open");
        assert!(s.log.is_empty());
    }

    #[test]
    fn quick_when_the_chat_is_open_and_at_once_when_locked() {
        let mut s = Sim::new();
        set(&mut s, "touch", json!({}));
        set(&mut s, "lock", json!({}));
        let r = answer(&mut s, &mut Session::new("48:notes"), TEXT);
        assert_eq!((words(&r).as_str(), opened(&s), r["locked"].as_bool()), ("sent", 1, Some(true)));
        assert!(r["times"]["delivered"].as_u64().unwrap() < 4000, "{r}");
    }
}
