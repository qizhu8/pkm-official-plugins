//! Programs that Windows' list does not have: a path the user typed or pasted, to an .exe or to the folder of a portable program. Which file of the
//! folder is meant is told by the files themselves: a program with windows says so in its head, and it has the name of its folder.

use super::programs::Program;

/// An .exe below the folder: where (`bin\x.exe`), how large, and whether it has windows; one without is for a console.
#[derive(Clone, Debug)]
pub struct Exe { pub at: String, pub size: u64, pub windows: bool }

/// As it was pasted: with quotes, as an address of a file, with `%USERPROFILE%`. None: it is no whole path of a local drive.
pub fn path_of(text: &str, var: impl Fn(&str) -> Option<String>) -> Option<String> {
    let mut t = text.trim().trim_matches(['"', '\'', '“', '”']).trim().to_string();
    if t.get(..8).is_some_and(|p| p.eq_ignore_ascii_case("file:///")) { t = t[8..].replace("%20", " "); }
    let mut out = String::new();
    let mut rest = t.as_str();
    while let Some(i) = rest.find('%') {
        let Some(n) = rest[i + 1..].find('%') else { break };
        out.push_str(&rest[..i]);
        match var(&rest[i + 1..i + 1 + n]) { Some(v) => out.push_str(&v), None => return None }
        rest = &rest[i + n + 2..];
    }
    out.push_str(rest);
    let out = out.replace('/', "\\").trim_end_matches('\\').to_string();
    super::open::is_local(&out).then_some(out)
}

/// Letters only, small: `FreeCAD_26.3-Windows-x86_64` begins with `freecad`.
fn letters(t: &str) -> String { t.chars().filter(|c| c.is_alphabetic()).flat_map(char::to_lowercase).collect() }

/// What a folder has to offer, what is meant most likely first; one alone when it is clear.
pub fn choose(folder: &str, mut all: Vec<Exe>) -> Vec<Program> {
    let name = |e: &Exe| e.at.rsplit('\\').next().unwrap_or("").to_string();
    let stem = |e: &Exe| { let n = name(e); letters(&n[..n.len().saturating_sub(4)]) };
    let deep = |e: &Exe| e.at.matches('\\').count();
    if all.iter().any(|e| e.windows) { all.retain(|e| e.windows); }
    let home = letters(folder.rsplit('\\').next().unwrap_or(""));
    // Its name says that it only serves another one.
    let serves = |e: &Exe| ["unins", "setup", "install", "crash", "updat", "report", "helper"].iter().any(|w| stem(e).contains(w));
    let fits = |e: &Exe| { let s = stem(e); s.chars().count() > 2 && (home.starts_with(&s) || home.contains(&s) || s.starts_with(&home) && !home.is_empty()) };
    // A small one that only starts the one of the same name below it is not the program.
    let copy = all.clone();
    all.retain(|e| !copy.iter().any(|o| deep(o) > deep(e) && name(o).eq_ignore_ascii_case(&name(e)) && o.size >= e.size));
    all.sort_by_key(|e| (!fits(e), serves(e), deep(e), std::cmp::Reverse(stem(e).chars().count().min(if fits(e) { 99 } else { 0 })), std::cmp::Reverse(e.size)));
    let clear = all.iter().filter(|e| fits(e) && !serves(e)).count() == 1 || all.len() == 1;
    all.into_iter().take(if clear { 1 } else { 6 }).map(|e| { let n = name(&e); let path = format!("{folder}\\{}", e.at); Program { id: path.clone(), name: n[..n.len() - 4].into(), exe: n, path, store: false } }).collect()
}

/// Whether a program has windows, by its head: `MZ`, at 0x3C the place of `PE`, and there its subsystem (2: windows, 3: console).
pub fn has_windows(head: &[u8]) -> bool {
    let word = |at: usize| Some(u16::from_le_bytes([*head.get(at)?, *head.get(at + 1)?]));
    let go = || { let pe = u32::from_le_bytes(head.get(0x3C..0x40)?.try_into().ok()?) as usize; (head.get(pe..pe + 4)? == b"PE\0\0").then(|| word(pe + 24 + 68)).flatten() };
    go() == Some(2)
}

/// The .exe files of a folder and of the folders in it, two deep.
pub fn list(folder: &std::path::Path) -> Vec<Exe> {
    fn walk(at: &std::path::Path, before: &str, deep: u8, out: &mut Vec<Exe>) {
        let mut inner = Vec::new();
        for f in std::fs::read_dir(at).into_iter().flatten().flatten().take(5000) {
            let (Ok(kind), Ok(name)) = (f.file_type(), f.file_name().into_string()) else { continue };
            let rel = if before.is_empty() { name.clone() } else { format!("{before}\\{name}") };
            if kind.is_dir() { inner.push((f.path(), rel)) } else if name.to_lowercase().ends_with(".exe") && name.len() > 4 && out.len() < 1000 {
                use std::io::Read;
                let mut head = Vec::new();
                let _ = std::fs::File::open(f.path()).map(|f| f.take(4096).read_to_end(&mut head));
                out.push(Exe { at: rel, size: f.metadata().map_or(0, |m| m.len()), windows: has_windows(&head) });
            }
        }
        if deep > 0 { for (path, rel) in inner.into_iter().take(200) { walk(&path, &rel, deep - 1, out) } }
    }
    let mut out = Vec::new();
    walk(folder, "", 2, &mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn exe(at: &str, size: u64, windows: bool) -> Exe { Exe { at: at.into(), size, windows } }
    fn names(p: &[Program]) -> Vec<&str> { p.iter().map(|p| p.id.as_str()).collect() }

    #[test]
    fn a_pasted_path_is_read_as_it_was_meant() {
        let var = |n: &str| (n == "USERPROFILE").then(|| r"C:\Users\me".to_string());
        for t in [r#""C:\Users\me\FreeCAD_26.3""#, r"%USERPROFILE%\FreeCAD_26.3\", "file:///C:/Users/me/FreeCAD_26.3", r"  C:\Users\me\FreeCAD_26.3 "] {
            assert_eq!(path_of(t, var).as_deref(), Some(r"C:\Users\me\FreeCAD_26.3"), "{t}");
        }
        for t in ["Paint", r"\\server\share\x.exe", r"%NOBODY%\x", r"..\x.exe", "https://a.example/x.exe", ""] { assert_eq!(path_of(t, var), None, "{t}"); }
    }

    #[test]
    fn the_program_of_a_portable_folder_is_found_by_what_its_files_say() {
        // As FreeCAD 26.3 is: about a hundred files in bin, most of them for a console.
        let mut all: Vec<Exe> = (0..60).map(|i| exe(&format!(r"bin\tool{i}.exe"), 90_000, i % 9 == 0)).collect();
        all.extend([exe(r"bin\freecadcmd.exe", 80_000, false), exe(r"bin\freecad.exe", 200_000, true), exe(r"bin\python.exe", 100_000, false), exe(r"bin\pythonw.exe", 100_000, true), exe(r"bin\QtWebEngineProcess.exe", 700_000, true), exe("unins000.exe", 3_000_000, true)]);
        assert_eq!(names(&choose(r"C:\T\FreeCAD_26.3-Windows-x86_64", all.clone())), [r"C:\T\FreeCAD_26.3-Windows-x86_64\bin\freecad.exe"]);
        // A small starter at the top, of the same name: the program is the one below.
        all.push(exe("FreeCAD.exe", 20_000, true));
        assert_eq!(names(&choose(r"C:\T\FreeCAD_26.3", all)), [r"C:\T\FreeCAD_26.3\bin\freecad.exe"]);
        // Its folder has another name: it is asked which one, what only serves comes last.
        let few = vec![exe("unins000.exe", 9, true), exe("viewer.exe", 5, true), exe("editor.exe", 7, true)];
        assert_eq!(names(&choose(r"D:\new", few)), [r"D:\new\editor.exe", r"D:\new\viewer.exe", r"D:\new\unins000.exe"]);
        // Only for a console: better than nothing.
        assert_eq!(names(&choose(r"D:\x", vec![exe("y.exe", 1, false)])), [r"D:\x\y.exe"]);
        assert!(choose(r"D:\x", Vec::new()).is_empty());
    }

    #[test]
    fn windows_or_console_is_read_from_the_file() {
        let head = |kind: u8| { let mut h = vec![0u8; 512]; h[0x3C] = 0x80; h[0x80..0x84].copy_from_slice(b"PE\0\0"); h[0x80 + 92] = kind; h };
        assert!(has_windows(&head(2)) && !has_windows(&head(3)) && !has_windows(b"MZ") && !has_windows(&[]));
    }
}
