//! A task in which the way is given: with the mouse, with keys, by the names of buttons and fields, or by a file, an address or a program's own
//! interface. The other ways are refused here, by the program, and counted; and what was really sent is counted where it is sent, so that nobody has to
//! believe it. In all other tasks the shortest way is right, and nothing is refused.

use serde_json::{json, Value};
use std::sync::atomic::{AtomicU64, AtomicU8, Ordering::SeqCst};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Way {
    Mouse,
    Keys,
    Names,
    Api,
}
const ALL: [(Way, &str); 4] = [(Way::Mouse, "mouse"), (Way::Keys, "keys"), (Way::Names, "names"), (Way::Api, "api")];

/// What is counted when it is sent.
#[derive(Debug, Clone, Copy)]
pub enum Sent {
    Move,
    Press,
    Wheel,
    Key,
    Character,
    Name,
    Open,
}
const SENT: [(&str, Way); 7] = [("moves", Way::Mouse), ("clicks", Way::Mouse), ("wheel", Way::Mouse), ("keys", Way::Keys), ("characters", Way::Keys), ("names", Way::Names), ("opened", Way::Api)];

/// Which way an action goes. None: it does nothing to a program, or only brings one to the front.
fn way_of(a: &Value) -> Vec<Way> {
    let held = a["hold"].as_array().is_some_and(|h| !h.is_empty()) || a["keys"].as_array().is_some_and(|k| !k.is_empty());
    match a["type"].as_str().unwrap_or("") {
        "click" | "double_click" | "triple_click" | "move" | "drag" | "scroll" | "path" | "strokes" => if held { vec![Way::Mouse, Way::Keys] } else { vec![Way::Mouse] },
        "type" | "keypress" | "key_down" | "key_up" | "hold_key" => vec![Way::Keys],
        "press_name" | "fill_name" | "press_element" => vec![Way::Names],
        "open" if a["target"].as_str().is_some_and(|t| !t.is_empty()) => vec![Way::Api],
        _ => Vec::new(),
    }
}

#[derive(Default)]
pub struct Ways {
    /// One bit for each that is allowed; 0: the task has no given way.
    only: AtomicU8,
    sent: [AtomicU64; 7],
    refused: [AtomicU64; 4],
    /// Programs that were started or brought to the front: no way of doing anything in them, but told.
    fronts: AtomicU64,
}

impl Ways {
    /// A task begins. How many of these ways are known: the plugin does not go on when one is missing.
    pub fn begin(&self, names: &[String]) -> usize {
        let bits = ALL.iter().enumerate().filter(|(_, (_, n))| names.iter().any(|x| x == n)).fold(0u8, |b, (i, _)| b | 1 << i);
        self.only.store(bits, SeqCst);
        self.sent.iter().chain(&self.refused).chain([&self.fronts]).for_each(|n| n.store(0, SeqCst));
        bits.count_ones() as usize
    }
    pub fn given(&self) -> bool {
        self.only.load(SeqCst) != 0
    }
    fn may(&self, w: Way) -> bool {
        let only = self.only.load(SeqCst);
        only == 0 || only & 1 << w as u8 != 0
    }
    /// Before a batch: the first action that would go another way, in words. Then nothing of the batch is done.
    pub fn refuses(&self, actions: &[Value]) -> Option<String> {
        let other: Vec<(&Value, Way)> = actions.iter().flat_map(|a| way_of(a).into_iter().map(move |w| (a, w))).filter(|(_, w)| !self.may(*w)).collect();
        for (_, w) in &other {
            self.refused[*w as usize].fetch_add(1, SeqCst);
        }
        let (a, w) = other.first()?;
        let name = |w: Way| ALL[w as usize].1;
        let only: Vec<&str> = ALL.iter().filter(|(w, _)| self.may(*w)).map(|x| x.1).collect();
        Some(format!("{} goes by {}, and this task may only be done by {}. Nothing of this step was done", a["type"].as_str().unwrap_or("?"), name(*w), only.join(", ")))
    }
    /// Where something is really sent: whether it may be. It is counted then, else as refused.
    pub fn sends(&self, what: Sent, n: usize) -> bool {
        let way = SENT[what as usize].1;
        if !self.may(way) {
            self.refused[way as usize].fetch_add(1, SeqCst);
            return false;
        }
        self.sent[what as usize].fetch_add(n as u64, SeqCst);
        true
    }
    /// After a batch: files and addresses that were opened, and programs that were only started or brought to the front.
    pub fn opened(&self, actions: &[Value], results: &[Value]) {
        for (a, _) in actions.iter().zip(results).filter(|(a, r)| r["status"] == "done" && (a["type"] == "open" || a["type"] == "focus_app")) {
            if way_of(a).is_empty() { self.fronts.fetch_add(1, SeqCst); } else { self.sends(Sent::Open, 1); }
        }
    }
    pub fn told(&self) -> Value {
        let counts = |names: &[&str], n: &[AtomicU64]| -> Value { names.iter().zip(n).map(|(k, n)| (k.to_string(), json!(n.load(SeqCst)))).collect::<serde_json::Map<_, _>>().into() };
        json!({ "only": ALL.iter().filter(|(w, _)| self.given() && self.may(*w)).map(|x| x.1).collect::<Vec<_>>(), "sent": counts(&SENT.map(|s| s.0), &self.sent), "refused": counts(&ALL.map(|a| a.1), &self.refused), "fronts": self.fronts.load(SeqCst) })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_given_way_goes_and_the_others_are_counted_also_where_they_are_sent() {
        let w = Ways::default();
        let (click, typed, held) = (json!({ "type": "click", "x": 1, "y": 1 }), json!({ "type": "type", "text": "a" }), json!({ "type": "click", "hold": ["CTRL"] }));
        assert!(w.refuses(&[click.clone(), typed.clone()]).is_none() && w.sends(Sent::Character, 3), "no way is given: nothing is refused");
        assert_eq!(w.begin(&["mouse".into(), "magic".into()]), 1, "one it does not know is missing");
        assert_eq!(w.told()["sent"]["characters"], 0, "each task from the beginning");
        assert!(w.refuses(&[click.clone(), json!({ "type": "open", "app": "mspaint" }), json!({ "type": "wait", "ms": 5 }), json!({ "type": "focus_app", "app": "Paint" })]).is_none());
        let why = w.refuses(&[click.clone(), typed]).unwrap();
        assert!(why.contains("type goes by keys") && why.contains("only be done by mouse"), "{why}");
        assert!(w.refuses(&[held]).is_some() && w.refuses(&[json!({ "type": "open", "app": "mspaint", "target": "C:\\a.png" })]).is_some() && w.refuses(&[json!({ "type": "press_name" })]).is_some());
        assert!(w.sends(Sent::Press, 1) && w.sends(Sent::Move, 40) && !w.sends(Sent::Key, 1), "and nothing slips through below");
        let done = json!({ "status": "done" });
        w.opened(&[json!({ "type": "open", "app": "mspaint" }), json!({ "type": "focus_app", "app": "Paint" })], &[done, json!({ "status": "failed" })]);
        let t = w.told();
        assert_eq!(t["fronts"], 1);
        assert_eq!((&t["only"], &t["sent"]["clicks"], &t["sent"]["moves"], &t["sent"]["keys"], &t["refused"]), (&json!(["mouse"]), &json!(1), &json!(40), &json!(0), &json!({ "mouse": 0, "keys": 3, "names": 1, "api": 1 })), "{t}");
    }
}
