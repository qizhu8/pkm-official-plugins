//! What an action changed in the window of the task, judged here from two pictures that go nowhere: nothing at all, a small part, much of it, or
//! another window. A caret that blinks, what lights up under the pointer, and what moved without anybody's doing are no change.

use crate::core::frame::Bgra;
use crate::core::report::lock;
use crate::core::{now_ms, pieces, survey, Desktop, Rect};
use crate::Shared;
use serde_json::{json, Value};
use std::collections::HashSet;

pub struct Before {
    area: Rect,
    shot: Bgra,
    main: isize,
    title: String,
    windows: HashSet<isize>,
}

fn rect(r: Rect) -> Value {
    json!([r.x, r.y, r.width, r.height])
}
/// The window in front with all that belongs to it, others black.
fn shoot(desktop: &mut dyn Desktop, area: Rect) -> Result<Bgra, String> {
    let mut shot = desktop.capture(area)?;
    let all = desktop.pieces();
    let group = desktop.front().map(|f| pieces::group(&all, f.id)).unwrap_or_default();
    for r in pieces::foreign(area, &all, &group) {
        shot.black(Rect { x: r.x - area.x, y: r.y - area.y, ..r });
    }
    Ok(shot)
}

/// `{}`: before an action.
pub fn mark(shared: &Shared) -> Result<Value, String> {
    let mut desktop = lock(&shared.desktop);
    let front = desktop.front();
    let screen = front.and_then(|f| desktop.monitors().iter().filter_map(|m| m.bounds.intersect(f.area)).max_by_key(|r| r.width as i64 * r.height as i64));
    *lock(&shared.change) = match front.zip(screen) {
        Some((f, area)) => Some(Before { area, shot: shoot(desktop.as_mut(), area)?, main: f.main, title: desktop.foreground().title, windows: desktop.pieces().iter().map(|p| p.id).collect() }),
        None => None,
    };
    Ok(json!({}))
}

/// Where the two pictures are really different. A line of at most three pixels that is as high as a letter is a caret.
fn places(a: &Bgra, b: &Bgra, caret: i32) -> Vec<Rect> {
    let (all, _) = survey::different(a, b);
    all.into_iter().filter_map(|r| {
        let (mut x, mut y) = ((i32::MAX, i32::MIN), (i32::MAX, i32::MIN));
        for (cx, cy) in (r.y..(r.y + r.height).min(a.height as i32)).flat_map(|y| (r.x..(r.x + r.width).min(a.width as i32)).map(move |x| (x, y))) {
            let i = (cy as usize * a.width + cx as usize) * 4;
            if (0..3).any(|c| a.data[i + c].abs_diff(b.data[i + c]) > 6) {
                (x, y) = ((x.0.min(cx), x.1.max(cx)), (y.0.min(cy), y.1.max(cy)));
            }
        }
        let r = Rect { x: x.0, y: y.0, width: x.1.checked_sub(x.0)? + 1, height: y.1.checked_sub(y.0)? + 1 };
        (r.width > 0 && !(r.width <= 3 && r.height <= caret)).then_some(r)
    }).collect()
}

/// `{waitMs?}`: after it. Until something is different, at most so long; then until it stands still.
pub fn look(shared: &Shared, p: &Value) -> Result<Value, String> {
    let Some(before) = lock(&shared.change).take() else { return Ok(Value::Null) };
    let mut desktop = lock(&shared.desktop);
    let until = now_ms() + p["waitMs"].as_u64().unwrap_or(1000).min(5000);
    let area = before.area;
    let caret = 80;
    let mut last: Option<Bgra> = None;
    let mut restless: Vec<Rect> = Vec::new();
    loop {
        let front = desktop.front();
        let (title, new) = (desktop.foreground().title, desktop.pieces().iter().filter(|w| !w.tip && !before.windows.contains(&w.id)).count());
        if front.is_some_and(|f| f.main != before.main) || front.is_none() {
            // What another program shows is nobody's business.
            return Ok(json!({ "nothing": false, "window": "another", "title": if shared.may(&desktop.foreground()) { title } else { String::new() } }));
        }
        let now = shoot(desktop.as_mut(), area)?;
        let here = places(&before.shot, &now, caret);
        let moved = last.as_ref().map(|l| places(l, &now, caret)).unwrap_or_default();
        let late = now_ms() >= until;
        // What is still moving when the time is over does so by itself, if it is a small part.
        if late {
            restless.extend(moved.iter().copied());
        }
        let own: Vec<Rect> = here.iter().filter(|r| !restless.iter().any(|m| m.intersect(**r).is_some())).copied().collect();
        let part = own.iter().map(|r| r.width as f64 * r.height as f64).sum::<f64>() / (area.width as f64 * area.height as f64).max(1.0);
        if new > 0 || title != before.title || !own.is_empty() && last.is_some() && moved.is_empty() || late {
            let at = desktop.cursor();
            let under = desktop.element_at(at).filter(|_| desktop.may_ask_front());
            let glow = under.as_ref().map(|e| e.rect).filter(|r| r.width < 400 && r.height < 200).unwrap_or(Rect { x: at.x - 40, y: at.y - 30, width: 80, height: 60 });
            let out = |r: &Rect| Rect { x: r.x + area.x, y: r.y + area.y, ..*r };
            let away = own.iter().map(out).filter(|r| glow.intersect(*r) != Some(*r)).count();
            let nothing = new == 0 && title == before.title && away == 0;
            let place = own.iter().map(out).reduce(|a, b| a.union(b));
            let i = ((at.y - area.y).clamp(0, now.height as i32 - 1) as usize * now.width + (at.x - area.x).clamp(0, now.width as i32 - 1) as usize) * 4;
            return Ok(json!({ "nothing": nothing, "glow": nothing && !own.is_empty(), "part": part, "place": place.map(rect), "window": if new > 0 { json!("new") } else { Value::Null }, "title": (title != before.title || new > 0).then_some(title),
                "restless": !restless.is_empty(), "area": rect(area), "pointer": [at.x, at.y], "on": { "name": under.as_ref().map(|e| e.name.clone()), "role": under.as_ref().map(|e| e.role.clone()), "colour": [now.data[i + 2], now.data[i + 1], now.data[i]] } }));
        }
        last = Some(now);
        std::thread::sleep(std::time::Duration::from_millis(90));
    }
}
