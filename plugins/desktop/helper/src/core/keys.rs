//! Key names (as models write them) to platform-neutral keys, and the chords the helper never sends.

/// A key: a Windows virtual-key code (the helper's platform), or one character typed as text.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Key {
    Vk(u16),
    Char(char),
}

pub const VK_BACK: u16 = 0x08;
pub const VK_TAB: u16 = 0x09;
pub const VK_RETURN: u16 = 0x0D;
pub const VK_SHIFT: u16 = 0x10;
pub const VK_CONTROL: u16 = 0x11;
pub const VK_MENU: u16 = 0x12;
pub const VK_PAUSE: u16 = 0x13;
pub const VK_CAPITAL: u16 = 0x14;
pub const VK_ESCAPE: u16 = 0x1B;
pub const VK_SPACE: u16 = 0x20;
pub const VK_PRIOR: u16 = 0x21;
pub const VK_NEXT: u16 = 0x22;
pub const VK_END: u16 = 0x23;
pub const VK_HOME: u16 = 0x24;
pub const VK_LEFT: u16 = 0x25;
pub const VK_UP: u16 = 0x26;
pub const VK_RIGHT: u16 = 0x27;
pub const VK_DOWN: u16 = 0x28;
pub const VK_SNAPSHOT: u16 = 0x2C;
pub const VK_INSERT: u16 = 0x2D;
pub const VK_DELETE: u16 = 0x2E;
pub const VK_LWIN: u16 = 0x5B;
pub const VK_APPS: u16 = 0x5D;
pub const VK_F1: u16 = 0x70;
/// Those of the number pad: they are the same on every keyboard layout, and work as shortcuts.
pub const VK_ADD: u16 = 0x6B;
pub const VK_SUBTRACT: u16 = 0x6D;
pub const VK_OEM_PLUS: u16 = 0xBB;
pub const VK_P: u16 = 0x50;
pub const VK_L: u16 = 0x4C;

/// Extended keys (need KEYEVENTF_EXTENDEDKEY on Windows).
#[cfg_attr(not(windows), allow(dead_code))]
pub fn extended(vk: u16) -> bool {
    matches!(vk, VK_PRIOR | VK_NEXT | VK_END | VK_HOME | VK_LEFT | VK_UP | VK_RIGHT | VK_DOWN | VK_INSERT | VK_DELETE | VK_LWIN | VK_APPS | VK_SNAPSHOT)
}

pub fn is_modifier(k: Key) -> bool {
    matches!(k, Key::Vk(VK_SHIFT | VK_CONTROL | VK_MENU | VK_LWIN))
}

/// Key names as they stand on a keyboard, for the user to read: `Ctrl`, `Shift`, `S`, `↓`.
pub fn caps(names: &[&str]) -> Vec<String> {
    names.iter().map(|n| match parse(n) {
        Some(Key::Vk(v)) => match v {
            VK_CONTROL => "Ctrl", VK_MENU => "Alt", VK_SHIFT => "Shift", VK_LWIN => "Win", VK_RETURN => "Enter", VK_TAB => "Tab", VK_ESCAPE => "Esc", VK_BACK => "Backspace",
            VK_DELETE => "Del", VK_INSERT => "Ins", VK_HOME => "Home", VK_END => "End", VK_PRIOR => "PgUp", VK_NEXT => "PgDn",
            VK_UP => "↑", VK_DOWN => "↓", VK_LEFT => "←", VK_RIGHT => "→", VK_SPACE => "Space",
            _ => return n.trim().to_uppercase(),
        }.into(),
        _ => n.trim().to_string(),
    }).collect()
}

/// Parse a key name: `CTRL`, `Alt`, `enter`, `F5`, `a`, `7`, `PageDown`, `ArrowLeft`, `Meta`/`Cmd`/`Win`, `+`, …
pub fn parse(name: &str) -> Option<Key> {
    let upper = name.trim().to_ascii_uppercase();
    let vk = match upper.as_str() {
        "CTRL" | "CONTROL" | "CTL" => VK_CONTROL,
        "ALT" | "OPTION" | "MENU" => VK_MENU,
        "SHIFT" => VK_SHIFT,
        "WIN" | "WINDOWS" | "META" | "CMD" | "COMMAND" | "SUPER" => VK_LWIN,
        "ENTER" | "RETURN" => VK_RETURN,
        "TAB" => VK_TAB,
        "ESC" | "ESCAPE" => VK_ESCAPE,
        "BACKSPACE" | "BACK" => VK_BACK,
        "DELETE" | "DEL" => VK_DELETE,
        "INSERT" | "INS" => VK_INSERT,
        "HOME" => VK_HOME,
        "END" => VK_END,
        "PAGEUP" | "PGUP" | "PAGE_UP" => VK_PRIOR,
        "PAGEDOWN" | "PGDN" | "PAGE_DOWN" => VK_NEXT,
        "UP" | "ARROWUP" | "ARROW_UP" => VK_UP,
        "DOWN" | "ARROWDOWN" | "ARROW_DOWN" => VK_DOWN,
        "LEFT" | "ARROWLEFT" | "ARROW_LEFT" => VK_LEFT,
        "RIGHT" | "ARROWRIGHT" | "ARROW_RIGHT" => VK_RIGHT,
        "SPACE" | "SPACEBAR" => VK_SPACE,
        "CAPSLOCK" => VK_CAPITAL,
        "PLUS" | "ADD" => VK_ADD,
        "MINUS" | "SUBTRACT" => VK_SUBTRACT,
        "EQUALS" => VK_OEM_PLUS,
        "PAUSE" => VK_PAUSE,
        "PRINTSCREEN" | "PRTSC" => VK_SNAPSHOT,
        "CONTEXTMENU" | "APPS" => VK_APPS,
        _ => {
            if let Some(n) = upper.strip_prefix('F').and_then(|n| n.parse::<u16>().ok()).filter(|n| (1..=24).contains(n)) {
                VK_F1 + n - 1
            } else {
                let mut chars = name.chars();
                return match (chars.next(), chars.next()) {
                    (Some(c), None) if c.is_ascii_alphanumeric() => Some(Key::Vk(c.to_ascii_uppercase() as u16)),
                    (Some(c), None) if !c.is_control() => Some(Key::Char(c)),
                    _ => None,
                };
            }
        }
    };
    Some(Key::Vk(vk))
}

/// Why a chord is never sent (None: allowed). The helper's own hotkeys, locking the PC and the secure attention
/// sequence are the user's.
pub fn forbidden(chord: &[Key]) -> Option<&'static str> {
    let has = |vk: u16| chord.contains(&Key::Vk(vk));
    if has(VK_CONTROL) && has(VK_MENU) && has(VK_DELETE) {
        return Some("Ctrl+Alt+Delete is only for you");
    }
    if has(VK_LWIN) && has(VK_L) {
        return Some("locking the PC is only for you");
    }
    if has(VK_CONTROL) && has(VK_MENU) && (has(VK_SPACE) || has(VK_P)) {
        return Some("Ctrl+Alt+Space and Ctrl+Alt+P are your stop and pause shortcuts");
    }
    None
}

/// The Windows key alone goes to Windows (it opens Start), whatever window is in front.
pub fn opens_start(chord: &[Key]) -> bool {
    chord == [Key::Vk(VK_LWIN)]
}

/// Why a task limited to some apps never sends this chord (None: it may): Windows itself takes these, whatever window is
/// in front, to switch to or start other apps.
pub fn leaves_the_app(chord: &[Key]) -> Option<&'static str> {
    let has = |vk: u16| chord.contains(&Key::Vk(vk));
    if has(VK_LWIN) {
        return Some("Windows-key shortcuts reach other apps; this task is limited to some");
    }
    if has(VK_MENU) && (has(VK_TAB) || has(VK_ESCAPE)) || has(VK_CONTROL) && has(VK_ESCAPE) {
        return Some("this shortcut switches to other apps; this task is limited to some (focus_app brings an allowed one to the front)");
    }
    has(VK_SNAPSHOT).then_some("Print Screen starts another app; this task is limited to some")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_names_of_plus_and_minus_are_keys_not_text() {
        assert_eq!((parse("Plus"), parse("MINUS"), parse("+")), (Some(Key::Vk(VK_ADD)), Some(Key::Vk(VK_SUBTRACT)), Some(Key::Char('+'))));
    }

    #[test]
    fn parses_common_names() {
        assert_eq!(parse("ctrl"), Some(Key::Vk(VK_CONTROL)));
        assert_eq!(parse("Cmd"), Some(Key::Vk(VK_LWIN)));
        assert_eq!(parse("F5"), Some(Key::Vk(VK_F1 + 4)));
        assert_eq!(parse("a"), Some(Key::Vk(b'A' as u16)));
        assert_eq!(parse("7"), Some(Key::Vk(b'7' as u16)));
        assert_eq!(parse("PageDown"), Some(Key::Vk(VK_NEXT)));
        assert_eq!(parse("+"), Some(Key::Char('+')));
        assert_eq!(parse("F25"), None);
        assert_eq!(parse("NOPE"), None);
        assert!(extended(VK_LEFT) && !extended(VK_RETURN));
    }

    #[test]
    fn refuses_the_users_chords() {
        let chord = |names: &[&str]| names.iter().map(|n| parse(n).unwrap()).collect::<Vec<_>>();
        assert!(forbidden(&chord(&["CTRL", "ALT", "DELETE"])).is_some());
        assert!(forbidden(&chord(&["WIN", "L"])).is_some());
        assert!(forbidden(&chord(&["CTRL", "ALT", "SPACE"])).is_some());
        assert!(forbidden(&chord(&["CTRL", "S"])).is_none());
    }
}
