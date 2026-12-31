//! Mouse and keys of a virtual display, by XTEST. A character the keyboard does not have gets a free key for as long as it is typed.

use crate::core::keys::{self, Key};
use crate::core::{Button, Point};
use std::time::Duration;
use x11rb::connection::{Connection, RequestConnection};
use x11rb::protocol::xproto::{ConnectionExt as _, BUTTON_PRESS_EVENT, BUTTON_RELEASE_EVENT, KEY_PRESS_EVENT, KEY_RELEASE_EVENT, MOTION_NOTIFY_EVENT};
use x11rb::protocol::xtest::ConnectionExt as _;
use x11rb::rust_connection::RustConnection;
use x11rb::wrapper::ConnectionExt as _;

const SHIFT: u32 = 0xFFE1;
/// How long a program may take to hear that a key means something else now.
const HEARD: Duration = Duration::from_millis(60);

pub struct Input {
    root: u32,
    first: u8,
    /// What each key means: without and with Shift.
    map: Vec<[u32; 2]>,
    per: usize,
    /// Keys that mean nothing on this keyboard, the one borrowed longest ago first.
    free: Vec<u8>,
    /// Where the pointer was sent last.
    at: std::cell::Cell<Point>,
    fault: Option<String>,
    typed: usize,
}

/// The X name of a character.
fn symbol(c: char) -> u32 {
    match c {
        '\n' => 0xFF0D,
        '\t' => 0xFF09,
        ' '..='~' | '\u{a0}'..='\u{ff}' => c as u32,
        _ => 0x0100_0000 | c as u32,
    }
}

fn named(vk: u16) -> Option<u32> {
    Some(match vk {
        keys::VK_BACK => 0xFF08,
        keys::VK_TAB => 0xFF09,
        keys::VK_RETURN => 0xFF0D,
        keys::VK_SHIFT => SHIFT,
        keys::VK_CONTROL => 0xFFE3,
        keys::VK_MENU => 0xFFE9,
        keys::VK_PAUSE => 0xFF13,
        keys::VK_CAPITAL => 0xFFE5,
        keys::VK_ESCAPE => 0xFF1B,
        keys::VK_SPACE => 0x20,
        keys::VK_PRIOR => 0xFF55,
        keys::VK_NEXT => 0xFF56,
        keys::VK_END => 0xFF57,
        keys::VK_HOME => 0xFF50,
        keys::VK_LEFT => 0xFF51,
        keys::VK_UP => 0xFF52,
        keys::VK_RIGHT => 0xFF53,
        keys::VK_DOWN => 0xFF54,
        keys::VK_SNAPSHOT => 0xFF61,
        keys::VK_INSERT => 0xFF63,
        keys::VK_DELETE => 0xFFFF,
        keys::VK_LWIN => 0xFFEB,
        keys::VK_APPS => 0xFF67,
        keys::VK_ADD => 0xFFAB,
        keys::VK_SUBTRACT => 0xFFAD,
        keys::VK_OEM_PLUS => '=' as u32,
        v if (keys::VK_F1..keys::VK_F1 + 24).contains(&v) => 0xFFBE + (v - keys::VK_F1) as u32,
        // Letters without Shift: what the key says.
        v if (0x30..=0x39).contains(&v) || (0x41..=0x5A).contains(&v) => (v as u8).to_ascii_lowercase() as u32,
        _ => return None,
    })
}

impl Input {
    pub fn new(x: &RustConnection, root: u32) -> Result<Input, String> {
        let said = |e: &dyn std::fmt::Display| format!("no keyboard: {e}");
        x.extension_information("XTEST").map_err(|e| said(&e))?.ok_or("this display has no XTEST")?;
        let (first, last) = (x.setup().min_keycode, x.setup().max_keycode);
        let r = x.get_keyboard_mapping(first, last - first + 1).map_err(|e| said(&e))?.reply().map_err(|e| said(&e))?;
        let per = r.keysyms_per_keycode as usize;
        let map: Vec<[u32; 2]> = r.keysyms.chunks(per).map(|k| [k[0], k.get(1).copied().unwrap_or(0)]).collect();
        let free = r.keysyms.chunks(per).enumerate().filter(|(_, k)| k.iter().all(|s| *s == 0)).map(|(i, _)| first + i as u8).collect();
        Ok(Input { root, first, map, per, free, at: Default::default(), fault: std::env::var("PKM_X11_FAULT").ok(), typed: 0 })
    }

    fn send(&self, x: &RustConnection, kind: u8, detail: u8, at: Point) {
        let _ = x.xtest_fake_input(kind, detail, 0, self.root, at.x as i16, at.y as i16, 0);
    }
    fn code(&mut self, symbol: u32) -> Option<(u8, bool)> {
        let at = |level: usize| self.map.iter().position(|k| k[level] == symbol);
        at(0).map(|i| (i, false)).or_else(|| at(1).map(|i| (i, true))).map(|(i, shift)| (self.first + i as u8, shift))
    }
    /// Gives these characters keys, as many as there are; how many.
    fn lend(&mut self, x: &RustConnection, all: &[char]) -> usize {
        let (mut lent, mut done) = (Vec::new(), 0);
        for c in all {
            let s = symbol(*c);
            if self.code(s).is_none() {
                if lent.len() >= self.free.len() {
                    break;
                }
                let key = self.free.remove(0);
                self.free.push(key);
                self.map[(key - self.first) as usize] = [s, s];
                let _ = x.change_keyboard_mapping(1, key, self.per as u8, &vec![s; self.per]);
                lent.push(key);
            }
            done += 1;
        }
        if !lent.is_empty() {
            let _ = x.sync();
            std::thread::sleep(HEARD);
        }
        done
    }

    pub fn key(&mut self, x: &RustConnection, k: Key, down: bool) -> Result<(), String> {
        let symbol = match k {
            Key::Vk(v) => named(v).ok_or("this keyboard has no such key")?,
            Key::Char(c) => {
                self.lend(x, &[c]);
                symbol(c)
            }
        };
        let (code, shift) = self.code(symbol).ok_or("this keyboard has no such key")?;
        let kind = if down { KEY_PRESS_EVENT } else { KEY_RELEASE_EVENT };
        let shift = if shift { self.code(SHIFT) } else { None };
        if let (Some((s, _)), true) = (shift, down) {
            self.send(x, KEY_PRESS_EVENT, s, Point::default());
        }
        self.send(x, kind, code, Point::default());
        if let (Some((s, _)), false) = (shift, down) {
            self.send(x, KEY_RELEASE_EVENT, s, Point::default());
        }
        x.sync().map_err(|e| e.to_string())
    }

    /// A fault to be put in once, for the test of who notices it (bench/detect.mjs): between the helper and the program, where it really happens.
    fn fault(&mut self, name: &str) -> bool {
        let is = self.fault.as_deref() == Some(name);
        if is {
            self.fault = None;
            self.mark(name);
        }
        is
    }
    fn mark(&self, name: &str) -> bool {
        if let Ok(dir) = std::env::var("PKM_X11_RUN") {
            let _ = std::fs::write(format!("{dir}/fault"), name);
        }
        true
    }

    pub fn text(&mut self, x: &RustConnection, text: &str) {
        let mut all: Vec<char> = text.chars().filter(|c| *c != '\r').collect();
        // Typed letter by letter or at once: the third one is lost, or the first eleven.
        all.retain(|_| {
            self.typed += 1;
            !match self.fault.as_deref() {
                Some("letter") => self.typed == 3 && self.fault("letter"),
                Some("nothing") => self.typed < 11 && self.mark("nothing") || self.typed == 11 && self.fault("nothing"),
                _ => false,
            }
        });
        let mut rest = &all[..];
        while !rest.is_empty() {
            let n = self.lend(x, rest);
            if n == 0 {
                return;
            }
            for c in &rest[..n] {
                let Some((code, shift)) = self.code(symbol(*c)) else { continue };
                let shift = if shift { self.code(SHIFT).map(|s| s.0) } else { None };
                shift.into_iter().for_each(|s| self.send(x, KEY_PRESS_EVENT, s, Point::default()));
                self.send(x, KEY_PRESS_EVENT, code, Point::default());
                self.send(x, KEY_RELEASE_EVENT, code, Point::default());
                shift.into_iter().for_each(|s| self.send(x, KEY_RELEASE_EVENT, s, Point::default()));
            }
            let _ = x.sync();
            rest = &rest[n..];
            if !rest.is_empty() {
                // The program looks up what a key means when it gets it: not before all of these arrived.
                std::thread::sleep(HEARD * 3);
            }
        }
    }

    pub fn move_to(&self, x: &RustConnection, p: Point) {
        self.at.set(p);
        self.send(x, MOTION_NOTIFY_EVENT, 0, p);
        let _ = x.sync();
    }

    pub fn button(&mut self, x: &RustConnection, b: Button, down: bool) {
        if down && self.fault("spot") {
            self.send(x, MOTION_NOTIFY_EVENT, 0, Point { x: self.at.get().x, y: self.at.get().y + 45 });
        }
        let n = match b { Button::Left => 1, Button::Middle => 2, Button::Right => 3 };
        self.send(x, if down { BUTTON_PRESS_EVENT } else { BUTTON_RELEASE_EVENT }, n, Point::default());
        let _ = x.sync();
    }

    /// Windows' numbers: 120 is one notch, up and to the right are positive.
    pub fn wheel(&self, x: &RustConnection, dx: i32, dy: i32) {
        for (by, more, less) in [(dy, 4, 5), (dx, 7, 6)] {
            for _ in 0..(by.abs() + 60) / 120 + (by != 0 && by.abs() < 60) as i32 {
                let n = if by > 0 { more } else { less };
                self.send(x, BUTTON_PRESS_EVENT, n, Point::default());
                self.send(x, BUTTON_RELEASE_EVENT, n, Point::default());
            }
        }
        let _ = x.sync();
    }

    /// The names of what is down now.
    pub fn pressed(&self, x: &RustConnection) -> Vec<String> {
        let keys = x.query_keymap().ok().and_then(|c| c.reply().ok()).map(|r| r.keys).unwrap_or_default();
        let mut out: Vec<String> = (self.first..=255).filter(|k| keys[*k as usize / 8] >> (k % 8) & 1 == 1).map(|k| format!("key {k}")).collect();
        let mask = x.query_pointer(self.root).ok().and_then(|c| c.reply().ok()).map_or(0, |r| u16::from(r.mask));
        out.extend([(8, "Left"), (9, "Middle"), (10, "Right")].iter().filter(|(bit, _)| mask >> bit & 1 == 1).map(|(_, n)| n.to_string()));
        out
    }
}
