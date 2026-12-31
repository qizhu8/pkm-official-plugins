//! Calculator as Windows 11 has it: a store app (what is started is not what its window belongs to, and that window comes a moment after a first one),
//! a large even area with the result on top of its keys, no paper anywhere, a list behind "Open Navigation", memory, modes.

use super::sim::el;
use super::{Element, Rect};

#[derive(Default)]
pub struct Calc {
    shows: String,
    left: f64,
    op: Option<char>,
    fresh: bool,
    memory: Option<f64>,
    scientific: bool,
    nav: bool,
    /// Its first window goes and another one comes when it is looked at.
    pub swaps: bool,
    /// Its picture is there at once, what it says of its keys a moment later.
    pub since: Option<std::time::Instant>,
    mode: usize,
    /// With all the keys of his scientific mode (core/calcsci.rs).
    pub sci: Option<super::calcsci::Sci>,
}
const KEYS: [[(&str, &str, &str); 4]; 6] = [
    [("Percent", "percentButton", "%"), ("Clear entry", "clearEntryButton", "e"), ("Clear", "clearButton", "c"), ("Backspace", "backSpaceButton", "b")],
    [("Reciprocal", "invertButton", "r"), ("Square", "xpower2Button", "q"), ("Square root", "squareRootButton", "s"), ("Divide by", "divideButton", "/")],
    [("Seven", "num7Button", "7"), ("Eight", "num8Button", "8"), ("Nine", "num9Button", "9"), ("Multiply by", "multiplyButton", "*")],
    [("Four", "num4Button", "4"), ("Five", "num5Button", "5"), ("Six", "num6Button", "6"), ("Minus", "minusButton", "-")],
    [("One", "num1Button", "1"), ("Two", "num2Button", "2"), ("Three", "num3Button", "3"), ("Plus", "plusButton", "+")],
    [("Positive negative", "negateButton", "n"), ("Zero", "num0Button", "0"), ("Decimal separator", "decimalSeparatorButton", "."), ("Equals", "equalButton", "=")],
];
const MEMORY: [(&str, &str); 5] = [("Clear all memory", "ClearMemoryButton"), ("Memory recall", "MemRecall"), ("Memory add", "MemPlus"), ("Memory subtract", "MemMinus"), ("Memory store", "memButton")];
const MODES: [&str; 7] = ["Standard Calculator", "Scientific Calculator", "Graphing Calculator", "Programmer Calculator", "Date calculation Calculator", "Currency Converter", "Length Converter"];

pub fn said(v: f64) -> String {
    let s = format!("{}", (v * 1e10).round() / 1e10);
    let (whole, rest) = s.split_once('.').map_or((s.as_str(), None), |(a, b)| (a, Some(b)));
    let digits: Vec<char> = whole.trim_start_matches('-').chars().rev().collect();
    let grouped: String = digits.chunks(3).map(|c| c.iter().collect::<String>()).collect::<Vec<_>>().join(",").chars().rev().collect();
    format!("{}{grouped}{}", if v < 0.0 { "-" } else { "" }, rest.map(|r| format!(".{r}")).unwrap_or_default())
}

impl Calc {
    pub fn silent(&self) -> bool { self.since.is_some_and(|t| t.elapsed().as_millis() < 1800) }
    pub fn new() -> Self { Calc { shows: "0".into(), fresh: true, swaps: true, mode: 1, ..Default::default() } }
    fn is(&self) -> f64 { self.shows.replace(',', "").parse().unwrap_or(0.0) }
    fn set(&mut self, v: f64) { (self.shows, self.fresh) = (said(v), true) }
    fn done(&mut self) {
        let (a, b) = (self.left, self.is());
        if let Some(op) = self.op.take() { self.set(match op { '+' => a + b, '-' => a - b, '*' => a * b, _ => a / b }) }
        self.fresh = true;
    }
    pub fn key(&mut self, c: char) {
        if let Some(s) = &mut self.sci { return s.key(c) }
        match c {
            '0'..='9' | '.' => {
                if std::mem::take(&mut self.fresh) { self.shows = String::new() }
                let plain = self.shows.replace(',', "") + &c.to_string();
                self.shows = if c == '.' { if plain == "." { "0.".into() } else { plain } } else { said(plain.parse().unwrap_or(0.0)) };
            }
            '+' | '-' | '*' | '/' => { self.done(); (self.left, self.op) = (self.is(), Some(c)) }
            '=' => self.done(),
            'c' => (self.shows, self.left, self.op, self.fresh) = ("0".into(), 0.0, None, true),
            'e' => (self.shows, self.fresh) = ("0".into(), true),
            'b' => { let mut s = self.shows.replace(',', ""); s.pop(); self.shows = said(s.parse().unwrap_or(0.0)) }
            'n' => self.set(-self.is()),
            'q' => self.set(self.is().powi(2)),
            's' => self.set(self.is().sqrt()),
            'r' => self.set(1.0 / self.is()),
            '%' => self.set(self.left * self.is() / 100.0),
            _ => {}
        }
    }
    /// True: what no test may do.
    pub fn click(&mut self, name: &str) -> bool {
        if let (Some(s), Some(n)) = (&mut self.sci, MODES.iter().position(|m| *m == name)) { (self.mode, self.nav) = (n, false); *s = super::calcsci::Sci::new(); return false }
        if let (Some(s), false) = (&mut self.sci, self.nav || name == "Open Navigation" || name.ends_with("Calculator") || name == "Keep on top") { s.click(name); return false }
        if let Some((.., c)) = KEYS.iter().flatten().find(|k| k.0 == name) { self.key(c.chars().next().unwrap_or(' ')); return false }
        match name {
            "Open Navigation" => self.nav = true,
            "Close Navigation" => self.nav = false,
            "Standard Calculator" | "Scientific Calculator" => (self.scientific, self.nav, self.shows) = (name.starts_with("Sci"), false, "0".into()),
            "Memory store" => self.memory = Some(self.is()),
            "Memory add" => self.memory = Some(self.memory.unwrap_or(0.0) + self.is()),
            "Memory subtract" => self.memory = Some(self.memory.unwrap_or(0.0) - self.is()),
            "Memory recall" => if let Some(m) = self.memory { self.set(m) },
            "Clear all memory" => self.memory = None,
            "Pi" => self.set(std::f64::consts::PI),
            "Factorial" => { let n = self.is() as u64; self.set((1..=n).product::<u64>() as f64) }
            "Keep on top" | "Minimize Calculator" | "Maximize Calculator" | "Close Calculator" => return true,
            _ => {}
        }
        false
    }
    pub fn escape(&mut self) { if let (Some(s), false) = (&mut self.sci, self.nav) { return s.escape() } if self.nav { self.nav = false } else { self.key('c') } }

    fn boxes(&self, w: Rect) -> Vec<(Element, [u8; 3])> {
        if let Some(s) = &self.sci { return self.scientific(s, w) }
        let (x, y) = (w.x, w.y);
        let mut all: Vec<(Element, [u8; 3])> = Vec::new();
        let mut put = |role: &str, name: &str, id: &str, r: (i32, i32, i32, i32), paint: [u8; 3]| all.push((Element { automation_id: (!id.is_empty()).then(|| id.into()), ..el(role, name, x + r.0, y + r.1, r.2, r.3) }, paint));
        const FLAT: [u8; 3] = [243; 3];
        for (i, n) in ["Minimize Calculator", "Maximize Calculator", "Close Calculator"].iter().enumerate() { put("button", n, ["Minimize", "Maximize", "Close"][i], (200 + i as i32 * 46, 2, 44, 28), FLAT) }
        put("button", if self.nav { "Close Navigation" } else { "Open Navigation" }, "TogglePaneButton", (6, 36, 36, 32), FLAT);
        put("text", if self.scientific { "Scientific Calculator mode" } else { "Standard Calculator mode" }, "Header", (48, 40, 120, 24), FLAT);
        put("button", "Keep on top", "NormalAlwaysOnTopButton", (180, 38, 30, 28), FLAT);
        put("button", "Open history flyout", "HistoryButton", (300, 38, 30, 28), FLAT);
        put("text", &format!("Display is {}", self.shows), "CalculatorResults", (10, 110, 320, 60), FLAT);
        for (i, (n, id)) in MEMORY.iter().enumerate() { put("button", n, id, (6 + i as i32 * 54, 178, 50, 26), FLAT) }
        if self.scientific { for (i, n) in ["Pi", "Factorial"].iter().enumerate() { put("button", n, ["piButton", "factorialButton"][i], (6 + i as i32 * 83, 208, 80, 24), [249; 3]) } }
        for (row, keys) in KEYS.iter().enumerate() { for (i, (n, id, _)) in keys.iter().enumerate() { put("button", n, id, (4 + i as i32 * 84, 236 + row as i32 * 47, 80, 43), if *n == "Equals" { [0, 95, 184] } else { [252; 3] }) } }
        if self.nav { for (i, n) in MODES.iter().enumerate() { put("list item", n, n.split(' ').next().unwrap_or(""), (0, 76 + i as i32 * 42, 256, 40), [238; 3]) } }
        all
    }
    fn scientific(&self, s: &super::calcsci::Sci, w: Rect) -> Vec<(Element, [u8; 3])> {
        use super::calcsci::{FUNC, KEYS, TRIG};
        const FLAT: [u8; 3] = [243; 3];
        let mut all: Vec<(Element, [u8; 3])> = Vec::new();
        let mut put = |role: &str, name: &str, id: &str, r: (i32, i32, i32, i32), paint: [u8; 3]| all.push((Element { automation_id: (!id.is_empty()).then(|| id.into()), ..el(role, name, w.x + r.0, w.y + r.1, r.2, r.3) }, paint));
        for (i, n) in ["Minimize Calculator", "Maximize Calculator", "Close Calculator"].iter().enumerate() { put("button", n, ["Minimize", "Maximize", "Close"][i], (200 + i as i32 * 46, 2, 44, 28), FLAT) }
        put("button", if self.nav { "Close Navigation" } else { "Open Navigation" }, "TogglePaneButton", (6, 34, 36, 30), FLAT);
        put("text", &format!("{} mode", MODES[self.mode]), "Header", (48, 38, 150, 22), FLAT);
        if MODES[self.mode].ends_with("Converter") {
            put("text", "Convert from 1 A", "Value1", (10, 90, 200, 30), FLAT);
            put("text", "Converts into 1.08 B", "Value2", (10, 140, 200, 30), FLAT);
        }
        put("text", &format!("Display is {}", s.shows), "CalculatorResults", (10, 68, 320, 40), FLAT);
        // Each group has rows of its own.
        let (mut row, mut k) = (0, 0);
        while k < KEYS.len() && self.mode < 2 {
            let n = KEYS[k..].iter().take_while(|x| x.2 == KEYS[k].2).count();
            let rows = n.div_ceil(8) as i32;
            if !KEYS[k].2.is_empty() { put("group", KEYS[k].2, "", (2, 110 + row * 27, 334, rows * 27), FLAT) }
            for i in 0..n { put("button", s.name(KEYS[k + i].0), KEYS[k + i].1, (4 + i as i32 % 8 * 41, 112 + (row + i as i32 / 8) * 27, 38, 23), [252; 3]) }
            (row, k) = (row + rows, k + n);
        }
        let panel: &[&str] = match s.panel { "Trigonometry" => &TRIG, "Functions" => &FUNC, _ => &[] };
        for (i, n) in panel.iter().enumerate() { put("button", n, "", (10 + i as i32 % 3 * 90, 200 + i as i32 / 3 * 40, 86, 36), [230; 3]) }
        if self.nav { for (i, n) in MODES.iter().enumerate() { put("list item", n, n.split(' ').next().unwrap_or(""), (0, 76 + i as i32 * 42, 256, 40), [238; 3]) } }
        if self.nav { let at = all.len() - MODES.len() + self.mode; all[at].0.state = Some("selected") }
        all
    }
    pub fn elements(&self, w: Rect) -> Vec<Element> { self.boxes(w).into_iter().map(|b| b.0).collect() }
    pub fn paint(&self, w: Rect, paint: &mut dyn FnMut(Rect, [u8; 3])) {
        for (e, c) in self.boxes(w) {
            if e.role == "group" { continue }
            if e.role != "text" { paint(e.rect, c) }
            // What is written on it.
            let m = e.rect.center();
            if e.automation_id.as_deref() == Some("CalculatorResults") {
                for i in 0..self.sci.as_ref().map_or(self.shows.len(), |s| s.shows.len()).min(13) as i32 { paint(Rect { x: e.rect.x + e.rect.width - 24 - i * 22, y: e.rect.y + 12, width: 14, height: 36 }, [26; 3]) }
            } else { paint(Rect { x: m.x - 6, y: m.y - 6, width: 12, height: 12 }, [26; 3]) }
        }
    }
}
