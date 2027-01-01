//! Which elements of a window are told to the model, from the accessibility tree a backend has read.
//!
//! Web pages nest deeply: between the browser's window and a menu of the page there are often 30 unnamed groups, and a menu
//! or dialog the page opens is usually its last element. So unnamed groups do not count as depth, and when there are too
//! many elements it is the middle that is left out, never the end.

use super::{Element, Node};

/// Controls that keep their whole program from answering when they are asked what is in them: program and automation id. Paint's empty list of own colours
/// does; others are found out by their silence, once, and the plugin keeps them for the next time.
static SILENT: std::sync::Mutex<Vec<(String, String)>> = std::sync::Mutex::new(Vec::new());
fn with_silent<T>(f: impl FnOnce(&mut Vec<(String, String)>) -> T) -> T {
    let mut all = SILENT.lock().unwrap_or_else(|e| e.into_inner());
    if all.is_empty() { all.push(("mspaint.exe".into(), "CustomColorGrid".into())); }
    f(&mut all)
}
pub fn silent() -> Vec<(String, String)> { with_silent(|all| all.clone()) }
pub fn keeps_silent(app: &str, id: &str) {
    with_silent(|all| if !app.is_empty() && !id.is_empty() && !all.iter().any(|(a, i)| a.eq_ignore_ascii_case(app) && i == id) { all.push((app.into(), id.into())); })
}

/// Looked at in all; a page with more on the screen is cut there.
const VISITED: usize = 4000;
/// Of what is kept, this part comes from the end.
const TAIL: usize = 3;

/// In reading order. `depth` counts named elements only.
pub fn pick<T>(root: T, max: usize, depth: usize, children: impl Fn(&T) -> Vec<T>, mut element: impl FnMut(&T) -> Element) -> Vec<Node> {
    let mut nodes: Vec<Node> = Vec::new();
    let mut stack: Vec<(T, Option<usize>, usize)> = vec![(root, None, 0)];
    let mut visited = 0;
    while let Some((e, parent, level)) = stack.pop() {
        visited += 1;
        // A long list has several elements in each row; who asks for many gets them.
        if visited > VISITED.max(max * 12) {
            break;
        }
        let found = element(&e);
        let group = parent.is_some() && matches!(found.role.as_str(), "pane" | "group" | "custom") && found.name.trim().is_empty();
        let (index, level) = if group { (parent, level) } else {
            nodes.push(Node { element: found, parent });
            (Some(nodes.len() - 1), level + 1)
        };
        if level <= depth {
            stack.extend(children(&e).into_iter().rev().map(|c| (c, index, level)));
        }
    }
    if nodes.len() <= max {
        return nodes;
    }
    // The beginning and the end; an element whose parent is left out belongs to the nearest one that is there.
    let tail = max / TAIL;
    let (head, from) = (max - tail, nodes.len() - tail);
    let kept = |i: usize| if i < head { Some(i) } else if i >= from { Some(i - from + head) } else { None };
    let parents: Vec<Option<usize>> = nodes.iter().map(|n| n.parent).collect();
    let nearest = |mut p: Option<usize>| loop {
        match p {
            Some(i) => match kept(i) { Some(k) => return Some(k), None => p = parents[i] },
            None => return None,
        }
    };
    nodes.into_iter().enumerate().filter(|(i, _)| kept(*i).is_some()).map(|(_, n)| Node { parent: nearest(n.parent), ..n }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `(role, name, children)`.
    #[derive(Clone)]
    struct E(&'static str, String, Vec<E>);

    fn read(root: &E, max: usize, depth: usize) -> Vec<(String, Option<usize>)> {
        pick(root.clone(), max, depth, |e| e.2.clone(), |e| Element { role: e.0.into(), name: e.1.clone(), ..Default::default() }).into_iter().map(|n| (n.element.name, n.parent)).collect()
    }
    fn e(role: &'static str, name: &str, children: Vec<E>) -> E {
        E(role, name.into(), children)
    }
    fn deep(levels: usize, inner: Vec<E>) -> E {
        (0..levels).fold(e("group", "", inner), |inner, _| e("group", "", vec![inner]))
    }

    #[test]
    fn a_menu_below_thirty_groups_is_there() {
        let page = e("window", "Edge", vec![e("button", "Back", vec![]), deep(9, vec![e("document", "Tasks", vec![deep(30, vec![e("button", "Row menu", vec![])]), deep(14, vec![e("menu item", "Upload", vec![])])])])]);
        let names: Vec<String> = read(&page, 400, 12).into_iter().map(|(n, _)| n).collect();
        assert_eq!(names, ["Edge", "Back", "Tasks", "Row menu", "Upload"], "in reading order");
        assert_eq!(read(&page, 400, 12)[4].1, Some(2), "its parent is the page");
        // Named elements inside each other still end somewhere.
        let tower = (0..40).fold(e("text", "x", vec![]), |inner, i| e("tree item", &format!("t{i}"), vec![inner]));
        assert_eq!(read(&tower, 400, 12).len(), 13);
    }

    #[test]
    fn of_too_many_elements_the_middle_is_left_out() {
        let rows: Vec<E> = (0..500).map(|i| e("list item", &format!("row {i}"), vec![e("text", &format!("cell {i}"), vec![])])).collect();
        let page = e("document", "Grid", rows.into_iter().chain([e("menu item", "Upload", vec![])]).collect());
        let all = read(&page, 90, 12);
        assert_eq!((all.len(), all[0].0.as_str(), all[1].0.as_str(), all[89].0.as_str()), (90, "Grid", "row 0", "Upload"));
        assert!(all.iter().skip(1).all(|(_, p)| p.is_some_and(|p| p < 90)) && all[89].1 == Some(0));
        assert_eq!(all[88], ("cell 499".into(), Some(87)));
    }
}
