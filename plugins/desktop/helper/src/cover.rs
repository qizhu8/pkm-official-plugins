//! The one way for a picture of the screen that a model may see: names of his files and documents are covered in it (core/cover.rs).
use crate::core::cover::{self, Found, Titled};
use crate::core::frame::Bgra;
use crate::core::{pieces, policy, screens, Desktop, Node, Rect};
use crate::{lock, Shared};

fn titled(shared: &Shared, desktop: &dyn Desktop, p: &pieces::Piece, monitors: &[screens::Monitor]) -> Titled {
    let info = desktop.windows().into_iter().find(|(id, ..)| *id == p.id).map(|w| w.1);
    let said = lock(&shared.said).entry(p.pid).or_insert_with(|| {
        if policy::blind(p.pid) { return Vec::new(); }
        desktop.about(p.pid).map(|a| ["product", "says"].iter().filter_map(|k| a[*k].as_str()).filter(|s| !s.trim().is_empty()).map(String::from).collect()).unwrap_or_default()
    }).clone();
    Titled { title: desktop.text_of(p.id), app: info.map(|i| i.app).unwrap_or_default(), said, rect: p.rect, scale: screens::of_window(monitors, p.rect).map_or(1.0, |m| m.scale), main: p.alone }
}
/// What is left of `all` beside `hole`.
fn beside(all: Vec<Rect>, hole: Rect) -> Vec<Rect> {
    all.into_iter().flat_map(|r| {
        let Some(h) = r.intersect(hole) else { return vec![r] };
        let (right, low) = (r.x + r.width, r.y + r.height);
        [Rect { height: h.y - r.y, ..r }, Rect { y: h.y + h.height, height: low - h.y - h.height, ..r }, Rect { y: h.y, height: h.height, width: h.x - r.x, ..r }, Rect { x: h.x + h.width, y: h.y, width: right - h.x - h.width, height: h.height }]
            .into_iter().filter(|r| r.width > 0 && r.height > 0).collect()
    }).collect()
}

/// In the window in front, with its dialogs: by its titles and elements.
pub fn found(shared: &Shared, desktop: &dyn Desktop, nodes: &[Node]) -> Found {
    let (all, monitors) = (desktop.pieces(), desktop.monitors());
    let group = desktop.front().map(|f| pieces::group(&all, f.id)).unwrap_or_default();
    let (task, hidden) = { let s = lock(&shared.session); (s.names.clone(), s.hidden.clone()) };
    let titles: Vec<Titled> = group.iter().filter(|p| p.titled && !p.tip).map(|p| titled(shared, desktop, p, &monitors)).collect();
    cover::find(&titles, nodes, &task, &hidden)
}
/// Covers them in `shot`, a picture of `area` of the screen. `nodes`: what was just read of the window in front. What stands behind another window is not touched.
pub fn hide(shared: &Shared, desktop: &dyn Desktop, shot: &mut Bgra, area: Rect, nodes: &[Node]) -> Vec<String> {
    let in_front = found(shared, desktop, nodes);
    let (all, monitors) = (desktop.pieces(), desktop.monitors());
    let group = desktop.front().map(|f| pieces::group(&all, f.id)).unwrap_or_default();
    let (task, hidden) = { let s = lock(&shared.session); (s.names.clone(), s.hidden.clone()) };
    let mut rects = in_front.rects;
    let mut above: Vec<Rect> = Vec::new();
    for p in all.iter().filter(|p| !p.through) {
        if p.rect.intersect(area).is_some() && p.titled && !group.iter().any(|g| g.id == p.id) {
            // Of others only the title is known.
            let it = cover::find(&[titled(shared, desktop, p, &monitors)], &[], &task, &hidden);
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
