//! A made-up program with states behind states: three groups in its window, three openers, panels that open panels, and one branch that goes very deep.
//! It says which button was pressed last, and how deep it was ever entered, in which order.

use super::sim::{el, win, SimDesktop};
use super::{Element, Rect};

pub const DEEP: &str = "Deep.exe";
#[derive(Default)]
pub struct Deep {
    path: Vec<String>,
    last: String,
    /// Every panel as it was opened.
    pub entered: Vec<String>,
}
/// What a panel has: its buttons, and what can be opened from it.
fn panel(path: &[String]) -> (Vec<String>, Vec<String>) {
    let name = path.last().map_or("", |s| s.as_str());
    if path.is_empty() { return (Vec::new(), ["Alpha", "Beta", "Gamma"].map(String::from).to_vec()) }
    let buttons = (1..=4).map(|n| format!("{name} {}", ["one", "two", "three", "four"][n - 1])).collect();
    let deeper = match path.len() { 1 => vec![format!("{name} more")], 2 if path[0] == "Beta" => vec!["Shaft 3".into()], n if n < 7 && path[0] == "Beta" => vec![format!("Shaft {}", n + 1)], _ => Vec::new() };
    (buttons, deeper)
}
impl Deep {
    pub fn elements(&self, w: Rect) -> Vec<Element> {
        let mut all = Vec::new();
        let mut put = |role: &str, name: &str, x: i32, y: i32, width: i32, state: Option<&'static str>, opens: bool| all.push(Element { state, opens, ..el(role, name, w.x + x, w.y + y, width, 24) });
        for (g, group) in ["Draw", "Edit", "Look"].iter().enumerate() {
            let y = 40 + g as i32 * 34;
            put("group", group, 8, y - 3, 460, None, false);
            for (i, n) in ["one", "two", "three", "four"].iter().enumerate() { put("button", &format!("{group} {n}"), 12 + i as i32 * 112, y, 106, None, false) }
        }
        for (i, n) in panel(&[]).1.iter().enumerate() { put("button", n, 12 + i as i32 * 112, 150, 106, Some(if self.path.first() == Some(n) { "expanded" } else { "collapsed" }), true) }
        put("text", &format!("Last: {}", if self.last.is_empty() { "nothing" } else { &self.last }), 12, 470, 300, None, false);
        for d in 1..=self.path.len() {
            let (buttons, deeper) = panel(&self.path[..d]);
            let y = 150 + d as i32 * 42;
            for (i, n) in buttons.iter().enumerate() { put("button", n, 12 + i as i32 * 112, y, 106, None, false) }
            for n in &deeper { put("button", n, 470, y, 110, Some(if self.path.get(d) == Some(n) { "expanded" } else { "collapsed" }), true) }
        }
        all
    }
    pub fn click(&mut self, name: &str) {
        for d in 0..=self.path.len() {
            if panel(&self.path[..d]).1.iter().any(|n| n == name) { self.path.truncate(d); self.path.push(name.into()); self.entered.push(name.into()); return }
        }
        if !name.starts_with("Last") { self.last = name.into() }
    }
    pub fn escape(&mut self) { if self.path.pop().is_none() { self.last.clear() } }
}
impl SimDesktop {
    pub fn deep_window(&mut self) { let r = Rect { x: 100, y: 60, width: 600, height: 500 }; let mut w = win(DEEP, "Deep", r, [240; 3], Vec::new()); w.elements = self.deep.as_ref().map(|d| d.elements(r)).unwrap_or_default(); self.windows.retain(|w| w.app != DEEP); self.windows.insert(0, w); }
    pub(super) fn deep_draw(&mut self) { if let (Some(d), Some(w)) = (&self.deep, self.windows.iter_mut().find(|w| w.app == DEEP)) { w.elements = d.elements(w.rect) } }
}
