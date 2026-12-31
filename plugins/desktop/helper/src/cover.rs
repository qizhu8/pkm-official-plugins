//! The one way for a picture of the screen that a model may see: names of his files and documents are covered in it (core/cover.rs).
use crate::core::cover::{self, Found, Of, Titled};
use crate::core::frame::Bgra;
use crate::core::{pieces, policy, screens, Desktop, Node, Rect};
use crate::{lock, Shared};

fn titled(shared: &Shared, desktop: &dyn Desktop, p: &pieces::Piece, main: bool, monitors: &[screens::Monitor]) -> Titled {
    let info = desktop.windows().into_iter().find(|(id, ..)| *id == p.id).map(|w| w.1);
    let said = lock(&shared.said).entry(p.pid).or_insert_with(|| {
        if policy::blind(p.pid) { return Vec::new(); }
        desktop.about(p.pid).map(|a| ["product", "says"].iter().filter_map(|k| a[*k].as_str()).filter(|s| !s.trim().is_empty()).map(String::from).collect()).unwrap_or_default()
    }).clone();
    Titled { title: desktop.text_of(p.id), app: info.map(|i| i.app).unwrap_or_default(), said, rect: p.rect, scale: screens::of_window(monitors, p.rect).map_or(1.0, |m| m.scale), main }
}
/// What is left of `all` beside `hole`.
fn beside(all: Vec<Rect>, hole: Rect) -> Vec<Rect> { all.into_iter().flat_map(|r| pieces::without(r, hole)).collect() }
/// The window an element is in: the next one around it that is as large as one of the group. Windows lists some windows below the one that owns them.
fn window_of(nodes: &[Node], mut at: usize, group: &[pieces::Piece]) -> Option<isize> {
    for _ in 0..80 {
        let r = nodes.get(at)?.element.rect;
        let near = |p: &&pieces::Piece| [(p.rect.x, r.x), (p.rect.y, r.y), (p.rect.x + p.rect.width, r.x + r.width), (p.rect.y + p.rect.height, r.y + r.height)].iter().all(|(a, b)| (a - b).abs() <= 10);
        if let Some(p) = group.iter().find(near) { return Some(p.id); }
        at = nodes[at].parent?;
    }
    None
}

/// In the window in front, with its dialogs: by its titles and elements.
pub fn found(shared: &Shared, desktop: &dyn Desktop, nodes: &[Node]) -> Found {
    let all = desktop.pieces();
    let group = desktop.front().map(|f| pieces::group(&all, f.id)).unwrap_or_default();
    in_these(shared, desktop, &all, &group, nodes)
}
/// What the titles of all the other windows on the screens name: for the words, where nobody may tell it either.
pub fn elsewhere(shared: &Shared, desktop: &dyn Desktop) -> Vec<String> {
    let (all, monitors) = (desktop.pieces(), desktop.monitors());
    let group = desktop.front().map(|f| pieces::group(&all, f.id)).unwrap_or_default();
    let task = lock(&shared.session).names.clone();
    let others: Vec<Titled> = all.iter().filter(|p| p.titled && !p.tip && !group.iter().any(|g| g.id == p.id)).map(|p| titled(shared, desktop, p, p.alone, &monitors)).collect();
    cover::elsewhere(&others, &task)
}
fn in_these(shared: &Shared, desktop: &dyn Desktop, all: &[pieces::Piece], group: &[pieces::Piece], nodes: &[Node]) -> Found {
    let (task, hidden) = { let s = lock(&shared.session); (s.names.clone(), s.hidden.clone()) };
    let (monitors, front) = (desktop.monitors(), desktop.front().map(|f| f.id));
    let main = front.map(|f| pieces::main(all, f));
    let own: Vec<&pieces::Piece> = group.iter().filter(|p| p.titled && !p.tip).collect();
    let titles: Vec<Titled> = own.iter().map(|p| titled(shared, desktop, p, p.alone || main == Some(p.id), &monitors)).collect();
    let mut found = cover::find(&titles, nodes, &task, &hidden);
    // A dialog that lies over it is not covered with it. Not known in which window it is: then all of it is.
    found.rects = std::mem::take(&mut found.rects).into_iter().zip(&found.of).flat_map(|(r, of)| {
        let id = match of { Of::Window(i) => own.get(*i).map(|p| p.id), Of::Node(i) => window_of(nodes, *i, group) };
        // Its buttons are not known here: `behind` does it.
        if group.len() > 1 && matches!(of, Of::Window(i) if own.get(*i).is_some_and(|p| !p.usable && Some(p.id) == main && Some(p.id) != front)) { return Vec::new(); }
        let above = all.iter().take_while(|p| Some(p.id) != id).filter(|p| id.is_some() && !p.through && !p.tip);
        above.fold(vec![r], |left, p| beside(left, p.rect))
    }).collect();
    found.of.clear();
    found
}
/// The window behind a dialog that has to be answered first: its elements are not among those of the dialog.
fn behind(shared: &Shared, desktop: &dyn Desktop, all: &[pieces::Piece], group: &[pieces::Piece], area: Rect, nodes: &[Node]) -> Vec<Rect> {
    let Some(front) = desktop.front() else { return Vec::new() };
    let Some(main) = group.iter().find(|p| p.id == pieces::main(all, front.id)) else { return Vec::new() };
    if main.usable || main.id == front.id {
        if !nodes.is_empty() { *lock(&shared.behind) = Some((main.id, main.rect, nodes.to_vec())); }
        return Vec::new();
    }
    if main.rect.intersect(area).is_none() { return Vec::new(); }
    let kept = lock(&shared.behind).as_ref().filter(|(id, at, _)| *id == main.id && *at == main.rect).map(|k| k.2.clone());
    let its = kept.unwrap_or_else(|| { let n = desktop.tree_in(&[main.id], 700, 25); *lock(&shared.behind) = Some((main.id, main.rect, n.clone())); n });
    in_these(shared, desktop, all, std::slice::from_ref(main), &its).rects
}
/// Covers them in `shot`, a picture of `area` of the screen. `nodes`: what was just read of the window in front. What stands behind another window is not touched.
pub fn hide(shared: &Shared, desktop: &dyn Desktop, shot: &mut Bgra, area: Rect, nodes: &[Node]) -> Vec<String> {
    let in_front = found(shared, desktop, nodes);
    let (all, monitors) = (desktop.pieces(), desktop.monitors());
    let group = desktop.front().map(|f| pieces::group(&all, f.id)).unwrap_or_default();
    let (task, hidden) = { let s = lock(&shared.session); (s.names.clone(), s.hidden.clone()) };
    let mut rects = in_front.rects;
    rects.extend(behind(shared, desktop, &all, &group, area, nodes));
    let mut above: Vec<Rect> = Vec::new();
    for p in all.iter().filter(|p| !p.through) {
        if p.rect.intersect(area).is_some() && p.titled && !group.iter().any(|g| g.id == p.id) {
            // Of others only the title is known.
            let it = cover::find(&[titled(shared, desktop, p, p.alone, &monitors)], &[], &task, &hidden);
            rects.extend(above.iter().fold(it.rects, |r, a| beside(r, *a)));
        }
        above.push(p.rect);
    }
    for r in rects { cover::cover(shot, Rect { x: r.x - area.x, y: r.y - area.y, ..r }); }
    in_front.names
}

#[cfg(test)]
mod tests {
    /// A new way for a picture has to be looked at: does it show the screen, and may a model get it?
    #[test]
    fn no_picture_leaves_beside_the_cover() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let ways: Vec<(String, usize)> = ["main.rs", "tries.rs", "own.rs", "show.rs", "paint.rs", "core/hands.rs", "batch.rs"].iter().filter_map(|f| Some((f.to_string(), std::fs::read_to_string(root.join(f)).ok()?)))
            .map(|(f, t)| (f, t.matches("encode_jpeg(").count() + t.matches(" save(&").count())).collect();
        // main: the look (twice, smaller) and the sheet of a batch, both covered. tries: the sheet, its cells covered. own: covered.
        // show: the page he looks at himself. paint: the picture he gave, or his drawing. hands: PKM's own window.
        assert_eq!(ways.iter().map(|(f, n)| (f.as_str(), *n)).collect::<Vec<_>>(), [("main.rs", 3), ("tries.rs", 1), ("own.rs", 2), ("show.rs", 1), ("paint.rs", 1), ("core/hands.rs", 1)]);
    }
}
