//! The icons of programs, for the bar and the cards on the screen: by what Windows starts a program by. Looked up before something is drawn, never while.

use super::frame::Bgra;
use std::collections::HashMap;
use std::sync::{Arc, RwLock};

static ALL: RwLock<Option<HashMap<String, Option<Arc<Bgra>>>>> = RwLock::new(None);

/// Those that are not known yet are asked for; one that Windows does not have is not asked for again. `look`: None: not now.
pub fn load(entries: &[String], look: impl Fn(&str) -> Option<Option<Bgra>>) {
    for id in entries.iter().filter(|id| !id.is_empty()).take(20) {
        let known = ALL.read().unwrap_or_else(|e| e.into_inner()).as_ref().is_some_and(|a| a.contains_key(id));
        if !known {
            let Some(found) = look(id) else { continue };
            let icon = found.map(|mut b| { opaque(&mut b); Arc::new(b) });
            ALL.write().unwrap_or_else(|e| e.into_inner()).get_or_insert_default().insert(id.clone(), icon);
        }
    }
}
pub fn get(entry: &str) -> Option<Arc<Bgra>> {
    ALL.read().unwrap_or_else(|e| e.into_inner()).as_ref()?.get(entry)?.clone()
}

/// Icons of old programs have no transparency at all: nothing of them would be seen.
fn opaque(b: &mut Bgra) {
    if b.data.chunks_exact(4).all(|p| p[3] == 0) { b.data.chunks_exact_mut(4).for_each(|p| p[3] = 255) }
}

/// As `side` × `side` px: blue, green, red (each with its part of the light already) and how much of it covers what is behind.
pub fn sized(b: &Bgra, side: i32) -> Vec<[f32; 4]> {
    let n = side.max(1) as usize;
    let span = |i: usize, of: usize| (i * of / n, ((i + 1) * of).div_ceil(n).max(i * of / n + 1).min(of));
    (0..n * n).map(|i| {
        let ((left, right), (top, bottom)) = (span(i % n, b.width), span(i / n, b.height));
        let (mut sum, mut count) = ([0f32; 4], 0f32);
        for y in top..bottom { for x in left..right {
            let p = &b.data[(y * b.width + x) * 4..][..4];
            for c in 0..4 { sum[c] += p[c] as f32 }
            count += 1.0;
        } }
        sum.map(|v| v / count.max(1.0))
    }).collect()
}

/// On an even background, as Windows takes it: blue, green, red, nothing.
pub fn on(b: &Bgra, side: i32, behind: [u8; 3]) -> Vec<u8> {
    sized(b, side).into_iter().flat_map(|p| { let rest = 1.0 - p[3] / 255.0; let f = |c: usize| (p[c] + behind[c] as f32 * rest).round().clamp(0.0, 255.0) as u8; [f(0), f(1), f(2), 0] }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_icon_is_asked_for_once_and_lies_on_what_is_behind_it() {
        let asked = std::cell::Cell::new(0);
        // Its left half is red, the rest shows what is behind.
        let red = || { asked.set(asked.get() + 1); Some(Bgra { width: 4, height: 4, data: (0..16).flat_map(|i| if i % 4 < 2 { [0, 0, 200, 255] } else { [0, 0, 0, 0] }).collect() }) };
        for _ in 0..3 { load(&["test!Red".into(), "".into()], |_| Some(red())); }
        load(&["test!None".into()], |_| Some(None));
        load(&["test!Later".into()], |_| None);
        load(&["test!Later".into()], |_| Some(red()));
        assert!(get("test!Later").is_some(), "the desktop was busy the first time");
        assert_eq!(asked.get(), 2);
        assert!(get("test!None").is_none() && get("test!Other").is_none());
        let out = on(&get("test!Red").unwrap(), 2, [10, 20, 30]);
        assert_eq!(out, [0, 0, 200, 0, 10, 20, 30, 0, 0, 0, 200, 0, 10, 20, 30, 0]);
        // Larger than it is, too.
        assert_eq!(on(&get("test!Red").unwrap(), 9, [0; 3]).len(), 9 * 9 * 4);
        let mut old = Bgra { width: 1, height: 1, data: vec![1, 2, 3, 0] };
        opaque(&mut old);
        assert_eq!(old.data[3], 255);
    }
}
