//! The keys and mouse buttons the helper holds down now. A batch may leave a key down for the next one (`key_down`), so
//! whatever ends the session or the helper lets go of these.

use super::keys::Key;
use super::report::lock;
use super::Button;
use std::sync::Mutex;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Held {
    Key(Key),
    Button(Button),
}

static HELD: Mutex<Vec<Held>> = Mutex::new(Vec::new());

pub fn note(what: Held, down: bool) {
    let mut held = lock(&HELD);
    held.retain(|h| *h != what);
    if down {
        held.push(what);
    }
}

/// Everything still down, last pressed first; the caller releases it. Never waits: also called while crashing.
pub fn take() -> Vec<Held> {
    HELD.try_lock().map(|mut held| std::mem::take(&mut *held)).unwrap_or_default().into_iter().rev().collect()
}
