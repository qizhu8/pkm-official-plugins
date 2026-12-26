//! Internal errors in words: a panic becomes one stderr line and the text of an error reply or event, instead of ending
//! the helper silently. Only the place and the kind of error are told, never what was on the screen or typed.

use std::any::Any;
use std::cell::RefCell;
use std::io::Write;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::{Mutex, MutexGuard};

thread_local! {
    static LAST: RefCell<Option<String>> = const { RefCell::new(None) };
}

/// A panic's message without data: Rust quotes values (a sliced text, a parse input) after a backtick or a quote, and
/// the error of an `unwrap` after its fixed words.
fn message(payload: &(dyn Any + Send)) -> String {
    if let Some(fixed) = payload.downcast_ref::<&'static str>() {
        return fixed.to_string();
    }
    let text = payload.downcast_ref::<String>().map_or("internal error", String::as_str);
    let unwrapped = "called `Result::unwrap()` on an `Err` value";
    if text.starts_with(unwrapped) {
        return unwrapped.into();
    }
    text.split(['`', '\'', '"', '\n']).next().unwrap_or("").chars().take(120).collect::<String>().trim_end().to_string()
}

pub fn stderr(line: &str) {
    let _ = writeln!(std::io::stderr(), "{line}");
}

pub fn install() {
    std::panic::set_hook(Box::new(|info| {
        let at = info.location().map_or("an unknown place".into(), |l| format!("{}:{}", l.file().replace('\\', "/"), l.line()));
        let text = format!("{} at {at}", message(info.payload()));
        stderr(&format!("internal error: {text}"));
        LAST.with(|last| if let Ok(mut last) = last.try_borrow_mut() { *last = Some(text) });
    }));
}

/// Run `f`; a panic in it is an error with its text and place.
pub fn guard<R>(f: impl FnOnce() -> R) -> Result<R, String> {
    catch_unwind(AssertUnwindSafe(f))
        .map_err(|_| LAST.with(|last| last.try_borrow_mut().ok().and_then(|mut l| l.take())).unwrap_or_else(|| "unknown error".into()))
}

/// Lock, also after a panic elsewhere left the lock poisoned: the values behind these locks are valid at any time.
pub fn lock<T: ?Sized>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_panic_is_told_with_its_place_and_without_data() {
        install();
        let secret = String::from("密码 hunter2");
        let sliced = guard(|| secret[..1].len()).unwrap_err();
        assert!(sliced.contains("src/core/report.rs:") && !sliced.contains("hunter2") && !sliced.contains('密'), "{sliced}");
        let parsed = guard(|| Err::<(), _>(secret.clone()).unwrap()).unwrap_err();
        assert!(parsed.starts_with("called `Result::unwrap()` on an `Err` value at src/core/report.rs:"), "{parsed}");
        let borrowed = guard(|| {
            let c = RefCell::new(1);
            let _first = c.borrow_mut();
            let _second = c.borrow_mut();
        }).unwrap_err();
        assert!(borrowed.contains("already borrowed") && borrowed.contains("report.rs:"), "{borrowed}");
        assert_eq!(guard(|| 7), Ok(7));
    }
}
