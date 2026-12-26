//! A pretend Teams for tests, built from the element tree of a real one (`fixtures/teams-own-chat.txt`: ids masked with
//! `#`, texts only as lengths). Time passes only when the code under test sleeps.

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
    /// Which chat the link leads to.
    link_to: String,
    /// The link does not fill the editor, or puts this in.
    fills: Option<String>,
    address: Option<String>,
    pub log: Vec<Value>,
    locked: bool,
    /// Outlines and pane readings made.
    looks: (usize, usize),
    /// A message sent here gets the sign of a sent one after so long.
    delivery_ms: u64,
    /// The link puts its text in once more after so long.
    again_ms: Option<u64>,
    /// When that is, and the text.
    again: Option<(u64, String)>,
}

const SECRET: &str = "what somebody else wrote";
const PLACE: &str = "Type a message";

impl Sim {
    pub fn new() -> Self {
        Sim {
            windows: vec![Win { chat: "48:notes".into(), messages: vec![], draft: String::new(), sending: 0 }], front: 77, shown: vec![], looked: 0,
            now: 1_000_000, idle_from: 0, placeholder: PLACE.into(), hints_stay: false, broken: String::new(), then: vec![],
            link_to: "48:notes".into(), fills: None, address: Some("sam@contoso.com".into()), log: vec![],
            locked: false, looks: (0, 0), delivery_ms: 300, again_ms: None, again: None,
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
            "show" => match self.windows.get_mut(at) {
                Some(w) => *w = Win { chat: text("chat"), messages: vec![(5, SECRET.into())], draft: text("draft"), sending: 0 },
                None => self.windows.push(Win { chat: text("chat"), messages: vec![], draft: text("draft"), sending: 0 }),
            },
            "draft" => self.windows[at].draft = text("text"),
            "close" => self.windows.clear(),
            "touch" => self.idle_from = self.now,
            "idle" => { self.now += p["ms"].as_u64().unwrap_or(0) }
            "language" => self.placeholder = text("placeholder"),
            "hintsStay" => self.hints_stay = true,
            "break" => self.broken = text("what"),
            "then" => self.then.push((text("when"), p["do"].clone())),
            "linkTo" => self.link_to = text("chat"),
            "fills" => self.fills = Some(text("text")),
            "lock" => self.locked = true,
            "delivery" => self.delivery_ms = p["ms"].as_u64().unwrap_or(0),
            "again" => self.again_ms = p["ms"].as_u64(),
            "address" => self.address = p["address"].as_str().map(Into::into),
            "log" => return Ok(json!({ "log": self.log, "front": self.front, "looks": [self.looks.0, self.looks.1], "drafts": self.windows.iter().map(|w| &w.draft).collect::<Vec<_>>() })),
            _ => return Err(format!("unknown request: sim.{op}")),
        }
        Ok(json!({}))
    }

    fn happens(&mut self, when: &str) {
        let (now, later) = std::mem::take(&mut self.then).into_iter().partition(|(w, _)| w == when);
        self.then = later;
        let now: Vec<(String, Value)> = now;
        for (_, what) in now {
            let _ = self.sim(what["op"].as_str().unwrap_or(""), &what);
        }
    }

    fn tree(&self, w: &Win) -> Vec<Node> {
        if self.broken == "asleep" {
            return parse().into_iter().take(6).collect();
        }
        let mut nodes = parse();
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
        self.shown = self.tree(&self.windows[self.looked].clone());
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
        self.shown = self.tree(&win);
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
    fn open(&mut self, link: &str) -> Result<(), String> {
        self.log.push(json!({ "open": link }));
        if self.broken == "link" {
            return Err("no".into());
        }
        let to = self.link_to.clone();
        // An own window of that chat comes forward; else the main window goes there.
        let at = self.windows.iter().position(|w| w.chat == to).unwrap_or(0);
        if self.windows[at].chat != to {
            self.windows[at] = Win { chat: to, messages: vec![], draft: String::new(), sending: 0 };
        }
        self.front = at as isize + 1;
        if let Some((_, message)) = link.split_once("&message=") {
            let mut bytes = Vec::new();
            let mut rest = message.bytes();
            while let Some(b) = rest.next() {
                bytes.push(if b == b'%' { u8::from_str_radix(&String::from_utf8_lossy(&[rest.next().unwrap(), rest.next().unwrap()]), 16).unwrap() } else { b });
            }
            // As the real one may do: what is there stays.
            let text = self.fills.clone().unwrap_or(String::from_utf8(bytes).unwrap());
            self.windows[at].draft += &text;
            self.again = self.again_ms.map(|ms| (self.now + ms, text));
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
        if self.again.as_ref().is_some_and(|(at, _)| self.now >= *at) {
            self.windows[0].draft += &self.again.take().unwrap().1;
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
    fn address(&mut self) -> Option<String> {
        self.address.clone()
    }
}

#[cfg(test)]
mod tests {
    use super::super::teams::{view, Session, View};
    use super::*;

    const TEXT: &str = "PKM: 2 computers\nDESK: online, PKM 5.1.38\n书房: offline";

    fn wait(s: &mut Sim, session: &mut Session, p: Value) -> Value {
        let mut out = session.handle(s, "wait", &p).unwrap();
        out.as_object_mut().unwrap().remove("readMs");
        out
    }
    fn read(s: &mut Sim, after: u64) -> Value {
        wait(s, &mut Session::new("48:notes"), json!({ "after": after, "maxText": 20 }))
    }
    fn answer(s: &mut Sim, session: &mut Session, text: &str, known: bool) -> Value {
        session.handle(s, "send", &json!({ "to": "sam@contoso.com", "text": text, "idleMs": 60000, "known": known })).unwrap()
    }
    fn words(r: &Value) -> String {
        format!("{}{}", r["state"].as_str().unwrap(), if r["left"] == true { ", left" } else { "" })
    }
    fn send(s: &mut Sim) -> String {
        send_text(s, TEXT)
    }
    fn send_text(s: &mut Sim, text: &str) -> String {
        words(&answer(s, &mut Session::new("48:notes"), text, false))
    }
    fn set(s: &mut Sim, op: &str, p: Value) {
        s.sim(op, &p).unwrap();
    }
    fn pressed(s: &Sim) -> usize {
        s.log.iter().filter(|l| l.get("press").is_some()).count()
    }
    fn opened(s: &Sim) -> usize {
        s.log.iter().filter(|l| l.get("open").is_some()).count()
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
            assert_eq!((pressed(&s), opened(&s)), (0, 1), "{what}");
        }
        for what in ["no-send", "two-send", "no-menu"] {
            let mut s = Sim::new();
            set(&mut s, "break", json!({ "what": what }));
            assert_eq!(read(&mut s, 0)["state"], "ok", "{what}");
            assert_eq!(send(&mut s), "different, left", "{what}");
            assert_eq!(pressed(&s), 0, "{what}");
        }
        let mut s = Sim::new();
        set(&mut s, "break", json!({ "what": "asleep" }));
        assert_eq!(read(&mut s, 0)["state"], "waking");
        set(&mut s, "close", json!({}));
        assert_eq!(read(&mut s, 0)["state"], "no-teams");
        assert_eq!(send(&mut s), "no-teams");
    }

    #[test]
    fn writes_the_answer_and_puts_the_old_window_back() {
        let mut s = Sim::new();
        set(&mut s, "show", json!({ "chat": "19:abc@thread.v2" }));
        assert_eq!(send(&mut s), "sent");
        assert_eq!(s.windows[0].messages.last().unwrap().1, TEXT);
        assert_eq!((pressed(&s), opened(&s), s.front), (1, 2, 77));
        assert_eq!(s.log[0]["open"], "msteams:/l/chat/0/0?users=sam%40contoso.com");
        let link = s.log[1]["open"].as_str().unwrap();
        assert!(link.starts_with("msteams:/l/chat/0/0?users=sam%40contoso.com&message=PKM%3A%202%20computers%0ADESK") && link.is_ascii());
        assert!(!s.log.iter().any(|l| l.get("leak").is_some()));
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
        assert_eq!((pressed(&s), opened(&s), opened(&s2), opened(&s3)), (0, 1, 1, 1));
    }

    #[test]
    fn a_wrong_address_opens_somebody_elses_chat_and_nothing_is_written_there() {
        let mut s = Sim::new();
        set(&mut s, "linkTo", json!({ "chat": "19:other@unq.gbl.spaces" }));
        assert_eq!(send(&mut s), "wrong-address");
        assert_eq!((pressed(&s), opened(&s), s.windows[0].draft.as_str()), (0, 1, ""));
    }

    #[test]
    fn the_chat_changes_between_check_and_send() {
        let mut s = Sim::new();
        set(&mut s, "then", json!({ "when": "filled", "do": { "op": "then", "when": "texts", "do": { "op": "show", "chat": "19:abc@thread.v2", "draft": TEXT } } }));
        assert_eq!(send(&mut s), "not-filled");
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
        assert_eq!(send(&mut s), "not-filled");
    }

    #[test]
    fn somebody_at_the_computer_stops_it() {
        let mut s = Sim::new();
        set(&mut s, "touch", json!({}));
        set(&mut s, "idle", json!({ "ms": 59_000 }));
        assert_eq!(send(&mut s), "in-use");
        assert!(s.log.is_empty());
        for (when, state, links) in [("opened", "in-use", 1), ("filled", "in-use, left", 2)] {
            let mut s = Sim::new();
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
        set(&mut s, "break", json!({ "what": "link" }));
        assert_eq!(send(&mut s), "not-opened");
    }

    #[test]
    fn only_our_text_to_a_plain_address() {
        let mut s = Sim::new();
        for text in ["hello", "PKM: see https://x.y", "PKM: a\u{202e}b", "PKM: a\u{7}b", &format!("PKM: {}", "x".repeat(1000)), &format!("PKM: {}", "汉".repeat(400))] {
            assert_eq!(send_text(&mut s, text), "refused");
        }
        for to in ["", "sam", "sam@contoso.com,eve@evil.com", "sam@contoso.com&message=x", "sam@contoso", "a b@c.de", "@c.de"] {
            assert_eq!(Session::new("48:notes").handle(&mut s, "send", &json!({ "to": to, "text": TEXT })).unwrap()["state"], "refused", "{to}");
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
            assert_eq!((send_text(&mut s, "PKM: later").as_str(), pressed(&s), opened(&s)), ("leftover, left", 0, 3));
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
        assert_eq!(words(&answer(&mut s, &mut Session::new("48:notes"), TEXT, true)), "sent");
        assert_eq!((pressed(&s), opened(&s), s.windows[0].messages.last().unwrap().1.as_str()), (1, 0, TEXT));
    }

    #[test]
    fn shown_is_not_delivered() {
        let mut s = Sim::new();
        let mut session = Session::new("48:notes");
        set(&mut s, "delivery", json!({ "ms": 60_000 }));
        let r = answer(&mut s, &mut session, TEXT, false);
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
        let r = answer(&mut s, &mut Session::new("48:notes"), TEXT, true);
        assert_eq!((words(&r).as_str(), opened(&s), r["locked"].as_bool()), ("sent", 1, Some(true)));
        assert!(r["times"]["delivered"].as_u64().unwrap() < 3000, "{r}");
    }
}
