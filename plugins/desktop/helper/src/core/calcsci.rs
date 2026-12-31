//! The scientific keys of core/calc11.rs, with the names and ids his Calculator has (run of 2026-12-31): 45 keys, two panels that open more, keys that
//! turn into others.

/// Name, id, the panel it stands in ("": always there).
pub const KEYS: [(&str, &str, &str); 45] = [
    ("Degrees toggle", "degButton", "Angle operators"), ("Scientific notation", "ftoeButton", "Angle operators"),
    ("Clear all memory", "ClearMemoryButton", "Memory controls"), ("Memory recall", "MemRecall", "Memory controls"), ("Memory add", "MemPlus", "Memory controls"), ("Memory subtract", "MemMinus", "Memory controls"), ("Memory store", "memButton", "Memory controls"),
    ("Trigonometry", "trigButton", "Scientific operator panels"), ("Functions", "funcButton", "Scientific operator panels"), ("Inverse function", "shiftButton", ""),
    ("Pi", "piButton", ""), ("Euler's number", "eulerButton", ""), ("Clear", "clearButton", "Display controls"), ("Backspace", "backSpaceButton", "Display controls"),
    ("Square", "xpower2Button", "Scientific functions"), ("Square root", "squareRootButton", "Scientific functions"), ("'X' to the exponent", "powerButton", "Scientific functions"), ("Ten to the exponent", "powerOf10Button", "Scientific functions"), ("Log", "logBase10Button", "Scientific functions"), ("Natural log", "logBaseEButton", "Scientific functions"),
    ("Reciprocal", "invertButton", ""), ("Absolute value", "absButton", ""), ("Exponential", "expButton", ""), ("Modulo", "modButton", ""), ("Left parenthesis", "openParenthesisButton", ""), ("Right parenthesis", "closeParenthesisButton", ""), ("Factorial", "factorialButton", ""),
    ("Divide by", "divideButton", "Standard operators"), ("Multiply by", "multiplyButton", "Standard operators"), ("Minus", "minusButton", "Standard operators"), ("Plus", "plusButton", "Standard operators"), ("Equals", "equalButton", "Standard operators"), ("Positive negative", "negateButton", ""),
    ("Zero", "num0Button", "Number pad"), ("One", "num1Button", "Number pad"), ("Two", "num2Button", "Number pad"), ("Three", "num3Button", "Number pad"), ("Four", "num4Button", "Number pad"), ("Five", "num5Button", "Number pad"), ("Six", "num6Button", "Number pad"), ("Seven", "num7Button", "Number pad"), ("Eight", "num8Button", "Number pad"), ("Nine", "num9Button", "Number pad"), ("Decimal separator", "decimalSeparatorButton", "Number pad"), ("Open history flyout", "HistoryButton", ""),
];
pub const TRIG: [&str; 6] = ["Sine", "Cosine", "Tangent", "Secant", "Cosecant", "Cotangent"];
pub const FUNC: [&str; 4] = ["Floor", "Ceiling", "Random", "Degrees minutes seconds"];

#[derive(Default)]
pub struct Sci {
    pub shows: String,
    fresh: bool,
    line: Vec<String>,
    memory: Option<f64>,
    angle: usize,
    exp: bool,
    pub inverse: bool,
    pub panel: &'static str,
    /// Built in on purpose: one key does nothing, two do something wrong, one comes late.
    pub faulty: bool,
    late: Option<(std::time::Instant, f64)>,
}
fn said(v: f64) -> String { if v.is_finite() { super::calc11::said(v) } else { "Invalid input".into() } }

impl Sci {
    pub fn new() -> Self { Sci { shows: "0".into(), fresh: true, ..Default::default() } }
    fn is(&self) -> f64 { self.shows.replace(',', "").parse().unwrap_or(0.0) }
    fn set(&mut self, v: f64) { (self.shows, self.fresh) = (said(v), true) }
    /// What the keys are called now.
    pub fn name(&self, key: &'static str) -> &'static str {
        match (key, self.inverse, self.angle) {
            ("Degrees toggle", _, 1) => "Radians toggle", ("Degrees toggle", _, 2) => "Gradians toggle",
            ("Square", true, _) => "Cube", ("Square root", true, _) => "Cube root", ("Ten to the exponent", true, _) => "Two to the exponent", ("Natural log", true, _) => "'e' to the exponent",
            _ => key,
        }
    }
    fn sum(line: &[String], at: &mut usize) -> f64 {
        let mut v = Self::product(line, at);
        while let Some(op) = line.get(*at).filter(|o| ["+", "-"].contains(&o.as_str())).cloned() { *at += 1; let r = Self::product(line, at); v = if op == "+" { v + r } else { v - r } }
        v
    }
    fn product(line: &[String], at: &mut usize) -> f64 {
        let mut v = Self::power(line, at);
        while let Some(op) = line.get(*at).filter(|o| ["*", "/", "mod"].contains(&o.as_str())).cloned() { *at += 1; let r = Self::power(line, at); v = match op.as_str() { "*" => v * r, "/" => v / r, _ => v.rem_euclid(r) } }
        v
    }
    fn power(line: &[String], at: &mut usize) -> f64 {
        let v = if line.get(*at).is_some_and(|t| t == "(") { *at += 1; let v = Self::sum(line, at); *at += 1; v } else { let v = line.get(*at).and_then(|t| t.parse().ok()).unwrap_or(0.0); *at += 1; v };
        if line.get(*at).is_some_and(|t| t == "^") { *at += 1; return v.powf(Self::power(line, at)) }
        v
    }
    fn close(&mut self) { if !self.line.last().is_some_and(|t| t == ")") { let v = self.is(); self.line.push(v.to_string()) } }
    fn op(&mut self, op: &str) { self.close(); self.line.push(op.into()); self.fresh = true }
    pub fn escape(&mut self) { if self.panel.is_empty() { *self = Sci { memory: self.memory, angle: self.angle, inverse: self.inverse, faulty: self.faulty, ..Sci::new() } } else { self.panel = "" } }
    pub fn key(&mut self, c: char) {
        match c {
            '0'..='9' | '.' => {
                if self.exp { self.exp = false; let v = self.is() * 10f64.powi(c.to_digit(10).unwrap_or(0) as i32); return self.set(v) }
                if std::mem::take(&mut self.fresh) { self.shows = String::new() }
                let plain = self.shows.replace(',', "") + &c.to_string();
                self.shows = if c == '.' || plain.contains('.') { if plain == "." { "0.".into() } else { plain } } else { said(plain.parse().unwrap_or(0.0)) };
            }
            '+' | '-' | '*' | '/' | '^' => self.op(&c.to_string()),
            '=' => { self.close(); let line = std::mem::take(&mut self.line); self.set(Self::sum(&line, &mut 0)) }
            _ => {}
        }
    }
    fn turn(&self, v: f64) -> f64 { match self.angle { 0 => v.to_radians(), 1 => v, _ => v * std::f64::consts::PI / 200.0 } }
    /// What was asked for a moment ago stands there now.
    pub fn catch_up(&mut self) { if self.late.is_some_and(|(at, _)| at.elapsed().as_millis() >= 130) { let v = self.late.take().unwrap().1; self.set(v) } }
    pub fn comes(&self) -> Option<String> { self.late.filter(|(at, _)| at.elapsed().as_millis() >= 130).map(|(_, v)| said(v)) }
    pub fn click(&mut self, name: &str) {
        let v = self.is();
        if self.faulty {
            match name { "Log" => return, "Square root" => return self.set(v), "Reciprocal" => return self.set(v * v), "Natural log" => { self.late = Some((std::time::Instant::now(), v.ln())); return } _ => {} }
        }
        if let Some(n) = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"].iter().position(|n| *n == name) { return self.key((b'0' + n as u8) as char) }
        let one = |s: &mut Self, r: f64| { s.set(r); s.panel = "" };
        match name {
            "Decimal separator" => self.key('.'), "Plus" => self.key('+'), "Minus" => self.key('-'), "Multiply by" => self.key('*'), "Divide by" => self.key('/'), "Equals" => self.key('='),
            "'X' to the exponent" => self.op("^"), "Modulo" => self.op("mod"), "Left parenthesis" => { self.line.push("(".into()); self.fresh = true } "Right parenthesis" => { self.close(); self.line.push(")".into()) }
            "Clear" => { let p = self.panel; self.panel = ""; self.escape(); self.panel = p }
            "Backspace" => { let mut s = self.shows.replace(',', ""); s.pop(); self.shows = said(s.parse().unwrap_or(0.0)) }
            "Pi" => self.set(std::f64::consts::PI), "Euler's number" => self.set(std::f64::consts::E), "Exponential" => self.exp = true,
            "Square" => self.set(v * v), "Cube" => self.set(v * v * v), "Square root" => self.set(v.sqrt()), "Cube root" => self.set(v.cbrt()), "Ten to the exponent" => self.set(10f64.powf(v)), "Two to the exponent" => self.set(2f64.powf(v)),
            "Log" => self.set(v.log10()), "Natural log" => self.set(v.ln()), "'e' to the exponent" => self.set(v.exp()), "Reciprocal" => self.set(1.0 / v), "Absolute value" => self.set(v.abs()), "Positive negative" => self.set(-v),
            "Factorial" => self.set((1..=v as u64).product::<u64>() as f64),
            "Memory store" => self.memory = Some(v), "Memory add" => { self.memory = Some(self.memory.unwrap_or(0.0) + v); self.fresh = true } "Memory subtract" => { self.memory = Some(self.memory.unwrap_or(0.0) - v); self.fresh = true }
            "Memory recall" => if let Some(m) = self.memory { self.set(m) }, "Clear all memory" => self.memory = None,
            "Degrees toggle" | "Radians toggle" | "Gradians toggle" => self.angle = (self.angle + 1) % 3,
            "Inverse function" => self.inverse = !self.inverse,
            "Scientific notation" => self.shows = if self.shows.contains('e') { said(v) } else { format!("{v:e}").replace('e', ".e+") },
            "Trigonometry" => self.panel = if self.panel.is_empty() { "Trigonometry" } else { "" }, "Functions" => self.panel = if self.panel.is_empty() { "Functions" } else { "" },
            "Sine" => { let r = self.turn(v).sin(); one(self, r) } "Cosine" => { let r = self.turn(v).cos(); one(self, r) } "Tangent" => { let r = self.turn(v).tan(); one(self, r) }
            "Secant" => { let r = 1.0 / self.turn(v).cos(); one(self, r) } "Cosecant" => { let r = 1.0 / self.turn(v).sin(); one(self, r) } "Cotangent" => { let r = 1.0 / self.turn(v).tan(); one(self, r) }
            "Floor" => one(self, v.floor()), "Ceiling" => one(self, v.ceil()), "Random" => one(self, 0.4711), "Degrees minutes seconds" => one(self, v.trunc() + v.fract() * 0.6),
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn it_calculates_as_a_scientific_calculator_does() {
        let run = |keys: &[&str]| { let mut s = Sci::new(); keys.iter().for_each(|k| s.click(k)); s.shows };
        assert_eq!(run(&["Two", "Plus", "Three", "Multiply by", "Four", "Equals"]), "14");
        assert_eq!(run(&["Left parenthesis", "Two", "Plus", "Three", "Right parenthesis", "Multiply by", "Four", "Equals"]), "20");
        assert_eq!(run(&["Two", "'X' to the exponent", "One", "Zero", "Equals"]), "1,024");
        assert_eq!(run(&["Nine", "Zero", "Sine"]), "1");
        assert_eq!(run(&["Two", "Inverse function", "Cube"]), "8");
        assert_eq!(run(&["Five", "Factorial"]), "120");
        assert_eq!(run(&["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Zero"]), "1,234,567,890");
        assert_eq!(run(&["One", "Zero", "Modulo", "Four", "Equals"]), "2");
    }
}
