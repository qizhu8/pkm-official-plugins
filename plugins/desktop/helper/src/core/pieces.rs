//! Which windows make up the program in front, and what of the screen is theirs. Many programs are more than one window: bars that float
//! over a drawing, flyouts, menus, tips and dialogs are windows of their own. A click on such a bar makes the bar the window in front, so
//! "the window in front" alone may be a strip of 200 × 30 pixels.

use super::Rect;

/// A window that is on the screen now.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Piece {
    pub id: isize,
    pub rect: Rect,
    pub pid: u32,
    /// Its outermost owner; itself when it has none.
    pub root: isize,
    pub titled: bool,
    /// It could be a program's only window: no owner, a title, and a button to minimize it. The taskbar and the desktop count as such, too:
    /// they are the same process as File Explorer.
    pub alone: bool,
    /// A tip that names what the pointer rests on.
    pub tip: bool,
    /// It takes clicks: no dialog of its program is open that has to be answered first.
    pub usable: bool,
    /// Clicks go through it: what lies under it is seen and used as if it were not there (the overlays of graphics drivers).
    pub through: bool,
}

/// The windows of the program in front, front first: all that belong to the same outermost window (bars, menus, dialogs, also a dialog that
/// another process shows for it), and what the same process shows without a title. A second window of it that could stand alone (another
/// document, another browser window) is another one. `all`: what is on the screen, front first; `front`: the one Windows calls so.
pub fn group(all: &[Piece], front: isize) -> Vec<Piece> {
    let (Some(f), Some(main)) = (all.iter().find(|p| p.id == front), main_of(all, front)) else { return Vec::new() };
    let wide = main.rect.width.max(f.rect.width) * 2;
    all.iter().filter(|p| p.id == front || p.id == main.id || p.root == main.id || p.root == f.root || (p.pid == main.pid || p.pid == f.pid) && !p.alone)
        .filter(|p| p.id == front || p.id == main.id || p.rect.width < wide).copied().collect()
}

fn main_of(all: &[Piece], front: isize) -> Option<&Piece> {
    let f = all.iter().find(|p| p.id == front)?;
    let root = all.iter().find(|p| p.id == f.root).unwrap_or(f);
    // A bar nobody owns: its program's window is the next one of the same process.
    Some(if root.titled { root } else { all.iter().find(|p| p.pid == root.pid && p.alone).unwrap_or(root) })
}

/// The window the others of a group belong to.
pub fn main(all: &[Piece], front: isize) -> isize {
    main_of(all, front).map_or(front, |p| p.id)
}

/// Whose elements are read, the main window first: all of the group that can be used now, or that says something (a tip).
pub fn read(all: &[Piece], front: isize) -> Vec<isize> {
    let (group, main) = (group(all, front), main(all, front));
    let mut out: Vec<isize> = group.iter().filter(|p| p.id == main && (p.usable || p.id == front)).map(|p| p.id).collect();
    out.extend(group.iter().filter(|p| p.id != main && (p.usable || p.id == front)).map(|p| p.id).take(7));
    out
}

/// Several windows' elements as one tree, each only once: Windows also lists some windows below the one that owns them.
pub fn joined(trees: Vec<Vec<super::Node>>, most: usize) -> Vec<super::Node> {
    let mut out: Vec<super::Node> = Vec::new();
    let mut seen: std::collections::HashSet<(String, String, i32, i32, i32, i32)> = Default::default();
    for (n, tree) in trees.into_iter().enumerate() {
        // Where each of this window's elements is in the whole list.
        let mut at: Vec<Option<usize>> = Vec::new();
        for node in tree {
            let (e, parent) = (&node.element, node.parent.and_then(|p| at.get(p).copied().flatten()));
            let key = (e.role.clone(), e.name.clone(), e.rect.x, e.rect.y, e.rect.width, e.rect.height);
            if n > 0 && seen.contains(&key) {
                at.push(None);
                continue;
            }
            seen.insert(key);
            at.push(Some(out.len()));
            out.push(super::Node { parent, ..node });
        }
    }
    out.truncate(most);
    out
}

/// The part of the screen with all of them.
pub fn area(group: &[Piece]) -> Rect {
    group.iter().map(|p| p.rect).filter(|r| r.width > 0 && r.height > 0).reduce(|a, b| a.union(b)).unwrap_or_default()
}

/// `r` without `hole`.
pub(super) fn without(r: Rect, hole: Rect) -> Vec<Rect> {
    let Some(h) = r.intersect(hole) else { return vec![r] };
    [Rect { height: h.y - r.y, ..r }, Rect { y: h.y + h.height, height: r.y + r.height - h.y - h.height, ..r },
        Rect { y: h.y, height: h.height, width: h.x - r.x, ..r }, Rect { x: h.x + h.width, y: h.y, width: r.x + r.width - h.x - h.width, height: h.height }]
        .into_iter().filter(|p| p.width > 0 && p.height > 0).collect()
}

/// What of `region` is not to be seen: windows of others that lie over the group, and everything between its windows.
pub fn foreign(region: Rect, all: &[Piece], group: &[Piece]) -> Vec<Rect> {
    // From the front to the back: what nothing has covered yet.
    let (mut free, mut black) = (vec![region], Vec::new());
    for p in all.iter().filter(|p| !p.through) {
        let ours = group.iter().any(|g| g.id == p.id);
        let mut left = Vec::new();
        for f in free {
            if !ours {
                black.extend(f.intersect(p.rect));
            }
            left.extend(without(f, p.rect));
        }
        free = left;
    }
    black.extend(free);
    black
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn at(x: i32, y: i32, width: i32, height: i32) -> Rect {
        Rect { x, y, width, height }
    }
    fn piece(id: isize, rect: Rect, pid: u32, root: isize, titled: bool) -> Piece {
        Piece { id, rect, pid, root, titled, alone: titled && root == id, usable: true, tip: false, through: false }
    }
    fn ids(g: &[Piece]) -> Vec<isize> {
        g.iter().map(|p| p.id).collect()
    }

    #[test]
    fn whatever_part_of_a_program_is_in_front_all_of_it_belongs_together_and_no_second_document() {
        let main = piece(1, at(200, 100, 600, 500), 7, 1, true);
        let bar = piece(2, at(400, 150, 200, 30), 7, 1, false);
        let menu = piece(3, at(560, 180, 300, 80), 7, 3, false);
        let dialog = piece(4, at(700, 300, 300, 200), 9, 1, true);
        let second = piece(5, at(0, 0, 500, 500), 7, 5, true);
        let chat = piece(6, at(780, 60, 400, 640), 8, 6, true);
        let all = [dialog, menu, bar, main, second, chat];
        for front in [1, 2, 3, 4] {
            assert_eq!(ids(&group(&all, front)), [4, 3, 2, 1], "{front} in front");
            assert_eq!(super::main(&all, front), 1);
        }
        assert_eq!(ids(&group(&all, 6)), [6]);
        assert!(!ids(&group(&all, 5)).contains(&1), "another document of the same program");
        assert_eq!(area(&group(&all, 2)), at(200, 100, 800, 500));
    }

    #[test]
    fn the_elements_of_all_its_windows_are_read_and_with_a_dialog_only_what_can_be_used() {
        let main = piece(1, at(200, 100, 600, 500), 7, 1, true);
        let bar = piece(2, at(400, 150, 200, 30), 7, 1, false);
        let dialog = piece(4, at(700, 300, 300, 200), 7, 1, true);
        assert_eq!(read(&[bar, main], 2), [1, 2]);
        assert_eq!(read(&[dialog, Piece { usable: false, ..bar }, Piece { usable: false, ..main }], 4), [4]);
    }

    #[test]
    fn what_lies_over_it_or_between_its_windows_is_black_and_nothing_of_its_own() {
        let (main, dialog) = (piece(1, at(0, 0, 100, 100), 7, 1, true), piece(2, at(120, 50, 60, 100), 7, 1, true));
        let (note, behind) = (piece(3, at(80, 80, 60, 40), 8, 3, true), piece(4, at(90, 0, 200, 200), 9, 4, true));
        let driver = Piece { through: true, ..piece(5, at(0, 0, 4000, 4000), 10, 5, true) };
        let (all, group) = ([driver, note, dialog, main, behind], [dialog, main]);
        let region = area(&group);
        let black = foreign(region, &all, &group);
        for (x, y) in (region.x..region.x + region.width).flat_map(|x| (region.y..region.y + region.height).map(move |y| (x, y))) {
            let p = super::super::Point { x, y };
            let ours = !note.rect.contains(p) && (dialog.rect.contains(p) || main.rect.contains(p));
            assert_eq!(!black.iter().any(|r| r.contains(p)), ours, "{x},{y}");
        }
    }
}
