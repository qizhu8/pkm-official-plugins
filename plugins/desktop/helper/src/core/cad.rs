//! A drawing program on the fake desktop: a welcome page to be closed, a help that is a detour, and tools that leave a row in its tree.

use super::sim::{el, win, SimDesktop};
use super::Rect;

#[derive(Clone, Default)]
pub struct Cad {
    welcome: bool,
    help: bool,
    pub made: Vec<String>,
    pub tools: Vec<String>,
}
pub const CAD: &str = "cad.exe";
impl SimDesktop {
    pub fn show_cad(&mut self, renamed: Option<(&str, &str)>) {
        self.windows.retain(|w| w.app != CAD);
        if !self.programs.iter().any(|p| p.exe == CAD) {
            let path = r"C:\Program Files\CAD\cad.exe".to_string();
            self.programs.push(super::programs::Program { id: path.clone(), name: "CAD".into(), exe: CAD.into(), path, store: false });
        }
        let tools = ["Disc", "Hole"].map(|t| renamed.filter(|r| r.0 == t).map_or(t, |r| r.1).to_string()).to_vec();
        self.cad = Some(Cad { welcome: true, tools, ..Default::default() });
    }
    /// It is started: whether it is this one.
    pub fn cad_start(&mut self, app: &str) -> bool {
        if self.cad.is_none() || !app.eq_ignore_ascii_case(CAD) { return false }
        self.windows.insert(0, win(CAD, "Unnamed - CAD", Rect { x: 100, y: 60, width: 900, height: 640 }, [240, 240, 240], Vec::new()));
        self.cad_draw();
        true
    }
    pub fn cad_click(&mut self, name: &str) {
        if self.windows.first().is_none_or(|w| w.app != CAD) { return }
        let Some(c) = self.cad.as_mut() else { return };
        match name {
            "Close welcome" => c.welcome = false,
            "Help" => c.help = true,
            "Close help" => c.help = false,
            t if c.tools.iter().any(|x| x == t) && !c.welcome && !c.help => c.made.push(t.into()),
            _ => return,
        }
        self.cad_draw();
    }
    fn cad_draw(&mut self) {
        let Some(c) = self.cad.clone() else { return };
        let Some(w) = self.windows.iter_mut().find(|w| w.app == CAD) else { return };
        let mut all = vec![el("menu item", "Help", 120, 90, 60, 24)];
        if c.welcome { all.push(el("button", "Close welcome", 400, 400, 140, 30)) } else if c.help { all.extend([el("text", "How to draw", 400, 200, 300, 30), el("button", "Close help", 400, 400, 140, 30)]) } else {
            all.extend(c.tools.iter().enumerate().map(|(i, t)| el("button", t, 120 + i as i32 * 90, 130, 80, 30)));
        }
        all.extend(c.made.iter().enumerate().map(|(i, t)| el("tree item", &format!("{t} feature"), 120, 200 + i as i32 * 30, 160, 24)));
        w.elements = all;
    }
}
