//! Files that a task must not change: a copy from before, and the way back.

use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

/// Larger ones would take longer than they are worth; the task is told then that there is no copy.
const MOST: u64 = 512 * 1024 * 1024;
static N: AtomicU64 = AtomicU64::new(0);

fn folder() -> PathBuf { std::env::temp_dir().join(format!("pkm-kept-{}", std::process::id())) }
fn said(e: std::io::Error) -> String { e.to_string() }

/// `{path}`: `{kept}`, its number.
pub fn keep(p: &Value) -> Result<Value, String> {
    let path = p["path"].as_str().unwrap_or("");
    let m = fs::metadata(path).map_err(said)?;
    if !m.is_file() || m.len() > MOST { return Err("no copy of this is made".into()); }
    fs::create_dir_all(folder()).map_err(said)?;
    let n = N.fetch_add(1, Ordering::SeqCst) + 1;
    let copy = folder().join(n.to_string());
    fs::copy(path, &copy).map_err(said)?;
    // Not every system copies the time with it, and by the time it is told whether a file was written.
    if let (Ok(t), Ok(f)) = (m.modified(), fs::File::options().write(true).open(&copy)) { let _ = f.set_modified(t); }
    Ok(json!({ "kept": n }))
}
/// `{path, kept}`: `{same: true}`, or it was another one and is now as it was. What stood there stays beside the copy until this program ends.
pub fn back(p: &Value) -> Result<Value, String> {
    let (path, copy) = (p["path"].as_str().unwrap_or(""), folder().join(p["kept"].as_u64().unwrap_or(0).to_string()));
    let was = fs::read(&copy).map_err(said)?;
    let now = fs::read(path).ok();
    if now.as_deref() == Some(was.as_slice()) { return Ok(json!({ "same": true })); }
    if let Some(now) = now { let _ = fs::write(copy.with_extension("changed"), now); }
    fs::write(path, &was).map_err(said)?;
    if let (Ok(t), Ok(f)) = (fs::metadata(&copy).and_then(|m| m.modified()), fs::File::options().write(true).open(path)) { let _ = f.set_modified(t); }
    if fs::read(path).map_err(said)? == was { Ok(json!({ "back": true })) } else { Err("it is not as it was".into()) }
}
pub fn ends() { let _ = fs::remove_dir_all(folder()); }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_file_that_was_changed_or_deleted_is_as_it_was_again_and_one_that_was_not_stays_untouched() {
        let at = std::env::temp_dir().join(format!("pkm-kept-test-{}.txt", std::process::id()));
        let path = at.to_str().unwrap();
        fs::write(&at, b"mine").unwrap();
        let p = json!({ "path": path, "kept": keep(&json!({ "path": path })).unwrap()["kept"] });
        assert_eq!(back(&p).unwrap(), json!({ "same": true }));
        fs::write(&at, b"turned").unwrap();
        assert_eq!((back(&p).unwrap(), fs::read(&at).unwrap()), (json!({ "back": true }), b"mine".to_vec()));
        fs::remove_file(&at).unwrap();
        assert_eq!((back(&p).unwrap(), fs::read(&at).unwrap()), (json!({ "back": true }), b"mine".to_vec()));
        let _ = fs::remove_file(&at);
        assert!(keep(&json!({ "path": path })).is_err());
        ends();
    }
}
