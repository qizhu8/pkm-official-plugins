//! Bringing a window to another screen: as large as it looked, wholly there, maximized again if it was. The order of the
//! steps is here and tested on the fake desktop; the backends only show, place and measure.

use super::screens::{self, Monitor};
use super::{Desktop, Rect};

/// A window as it is on the screen.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Placed {
    /// What shows of it, without its shadow. After `carry`: also of a maximized one its size when it is not maximized.
    pub rect: Rect,
    pub maximized: bool,
    pub minimized: bool,
    pub resizable: bool,
}

/// Puts a window at `to` inside `area`. Twice: on the way to a screen with another scale many programs change their own size.
/// One that still has another size (it does not become as small, or cannot be resized) is moved in as it is, so that it is
/// wholly there, or at least its upper left.
fn put(desktop: &mut dyn Desktop, id: isize, to: Rect, area: Rect, resizable: bool) -> Result<(), String> {
    for _ in 0..2 {
        if desktop.set_place(id, to, resizable)? == to {
            return Ok(());
        }
    }
    let now = desktop.placed(id).ok_or("the window is gone")?.rect;
    let along = |start: i32, length: i32, from: i32, room: i32| start.min(from + room - length).max(from);
    let want = Rect { x: along(to.x, now.width, area.x, area.width), y: along(to.y, now.height, area.y, area.height), ..now };
    desktop.set_place(id, want, false).map(|_| ())
}

/// Brings a window to the screen `to`: where it was and where it is. Nothing is activated that was not.
pub fn carry(desktop: &mut dyn Desktop, monitors: &[Monitor], id: isize, to: &Monitor) -> Result<(Placed, Placed), String> {
    let first = desktop.placed(id).filter(|p| !p.minimized).ok_or("the window is not on the screen")?;
    let from = screens::of_window(monitors, first.rect).ok_or("no screen is on")?;
    if first.maximized {
        desktop.set_maximized(id, false)?;
    }
    let normal = desktop.placed(id).ok_or("the window is gone")?;
    // As it is when not maximized; that may be on yet another screen.
    let own = screens::of_window(monitors, normal.rect).unwrap_or(from);
    let done = put(desktop, id, screens::fit(normal.rect, own, to, normal.resizable), to.work, normal.resizable);
    let there = |r: Rect| screens::of_window(monitors, r).is_some_and(|m| m.name == to.name);
    // Too large for that screen, and it cannot be made smaller: most of it would still be on the one beside it. Then it stays.
    let arrived = done.is_ok() && desktop.placed(id).is_some_and(|p| there(p.rect));
    if !arrived {
        let _ = desktop.set_place(id, normal.rect, normal.resizable);
    }
    if first.maximized {
        desktop.set_maximized(id, true)?;
    }
    done?;
    let now = desktop.placed(id).ok_or("the window is gone")?;
    if !arrived || !there(now.rect) {
        return Err("Windows did not move it".into());
    }
    Ok((Placed { maximized: first.maximized, ..normal }, now))
}

/// Puts a window that PKM moved back to where it was, if nobody touched it since (`left`: how PKM left it). Whether it is back.
pub fn put_back(desktop: &mut dyn Desktop, monitors: &[Monitor], id: isize, left: Placed, origin: Placed) -> bool {
    let near = |a: Rect, b: Rect| [(a.x, b.x), (a.y, b.y), (a.width, b.width), (a.height, b.height)].iter().all(|(a, b)| (a - b).abs() <= 2);
    let Some(now) = desktop.placed(id) else { return false };
    let there = screens::of_window(monitors, origin.rect).filter(|m| m.bounds.intersect(origin.rect).is_some());
    if now.minimized || now.maximized != left.maximized || !near(now.rect, left.rect) || there.is_none() {
        return false;
    }
    (|| {
        if now.maximized {
            desktop.set_maximized(id, false)?;
        }
        // Exactly as it was, also if it reached beyond the screen.
        for _ in 0..2 {
            desktop.set_place(id, origin.rect, origin.resizable)?;
        }
        if origin.maximized {
            desktop.set_maximized(id, true)?;
        }
        Ok::<(), String>(())
    })().is_ok()
}

#[cfg(test)]
mod tests {
    use super::super::screens::desks::{all, monitor};
    use super::super::sim::SimDesktop;
    use super::*;

    /// Notepad on `from` with that place inside its work area.
    fn desk(monitors: &[Monitor], from: &Monitor, at: (i32, i32), size: (i32, i32)) -> (SimDesktop, isize) {
        let mut d = SimDesktop::scene();
        d.monitors = monitors.to_vec();
        let id = d.find_windows("notepad")[0].0;
        d.own_size = true;
        d.windows.iter_mut().find(|w| w.id == id).unwrap().rect = Rect { x: from.work.x + at.0, y: from.work.y + at.1, width: size.0, height: size.1 };
        (d, id)
    }

    #[test]
    fn a_window_comes_whole_to_every_screen_and_goes_back_exactly() {
        for (name, monitors) in all() {
            for from in &monitors {
                for to in monitors.iter().filter(|m| m.name != from.name) {
                    for maximized in [false, true] {
                        let (mut d, id) = desk(&monitors, from, (90, 60), (800, 600));
                        if maximized {
                            d.set_maximized(id, true).unwrap();
                        }
                        let front = d.front().unwrap().id;
                        let before = d.placed(id).unwrap();
                        let (origin, left) = carry(&mut d, &monitors, id, to).unwrap();
                        let what = format!("{name}: {} to {}", from.name, to.name);
                        assert_eq!(to.work.intersect(left.rect), Some(left.rect), "{what}");
                        assert_eq!(left.maximized, maximized, "{what}");
                        if maximized {
                            assert_eq!(left.rect, to.work, "{what}: maximized there");
                        } else {
                            let looks = |w: i32, m: &Monitor| w as f64 / m.scale;
                            assert!((looks(left.rect.width, to) - looks(800, from)).abs() <= 1.0 || left.rect.width == to.work.width, "{what}: as large as it looked: {left:?}");
                        }
                        assert_eq!(d.front().unwrap().id, front, "{what}: nothing else is activated");
                        assert!(put_back(&mut d, &monitors, id, left, origin), "{what}");
                        assert_eq!(d.placed(id).unwrap(), before, "{what}");
                        d.set_maximized(id, false).unwrap();
                        assert_eq!(d.placed(id).unwrap().rect, Rect { x: from.work.x + 90, y: from.work.y + 60, width: 800, height: 600 }, "{what}: also its size when not maximized");
                    }
                }
            }
        }
    }

    #[test]
    fn a_window_larger_than_the_screen_is_made_smaller_or_shows_its_upper_left() {
        let monitors = screens::numbered(vec![monitor("a1", 0, 0, 3840, 2160, 1.0), monitor("a2", -1366, -200, 1366, 768, 1.0)]);
        let (mut d, id) = desk(&monitors, &monitors[0], (100, 100), (3000, 1800));
        let (_, now) = carry(&mut d, &monitors, id, &monitors[1]).unwrap();
        assert_eq!(now.rect, monitors[1].work);
        // One with a smallest size that is still too large, and a dialog that cannot be resized.
        for fixed in [false, true] {
            let (mut d, id) = desk(&monitors, &monitors[0], (100, 100), (3000, 1800));
            let w = d.windows.iter_mut().find(|w| w.id == id).unwrap();
            if fixed { w.resizable = false } else { w.least = (1500, 500) }
            let moved = carry(&mut d, &monitors, id, &monitors[1]);
            if fixed {
                assert!(moved.is_err(), "most of it would be on the other screen");
                assert_eq!(d.placed(id).unwrap().rect, Rect { x: 100, y: 100, width: 3000, height: 1800 }, "it stays where it was");
            } else {
                assert_eq!(moved.unwrap().1.rect, Rect { x: -1366, y: -200, width: 1500, height: 720 });
            }
        }
        // It would fit beside the edge only by its own size: moved in.
        let (mut d, id) = desk(&monitors, &monitors[0], (3240, 1500), (600, 400));
        d.windows.iter_mut().find(|w| w.id == id).unwrap().least = (900, 500);
        let (_, now) = carry(&mut d, &monitors, id, &monitors[1]).unwrap();
        assert_eq!(monitors[1].work.intersect(now.rect), Some(now.rect), "{now:?}");
    }

    #[test]
    fn what_cannot_be_moved_says_so_and_what_the_user_touched_stays() {
        let monitors = all().remove(1).1;
        let (mut d, id) = desk(&monitors, &monitors[0], (90, 60), (800, 600));
        d.fixed.push("notepad.exe".into());
        assert!(carry(&mut d, &monitors, id, &monitors[1]).is_err());
        d.fixed.clear();
        let (origin, left) = carry(&mut d, &monitors, id, &monitors[1]).unwrap();
        d.place("notepad.exe", 2000, 300);
        assert!(!put_back(&mut d, &monitors, id, left, origin), "the user moved it");
        let (origin, left) = carry(&mut d, &monitors, id, &monitors[0]).unwrap();
        assert!(!put_back(&mut d, &monitors[..1], id, left, origin), "its screen is gone");
        assert!(!put_back(&mut d, &monitors, 12345, left, origin), "it is closed");
    }
}
