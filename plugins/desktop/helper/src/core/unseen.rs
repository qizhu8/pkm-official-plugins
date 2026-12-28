//! PKM's own pictures never show PKM's overlay; the user's screenshots, recordings and shared screens do. So the overlay
//! is left out only for the moment of a picture, and is back whatever happens in between.
//!
//! The order: leave out → let the compositor draw once without it → take the picture → put back. Where Windows cannot
//! leave windows out of pictures, they are off the screen for that moment. When neither works, no picture is taken.

pub trait Curtain {
    /// Keep the overlay out of pictures while the user still sees it; an error when not every window agreed.
    fn exclude(&self) -> Result<(), String>;
    fn include(&self);
    /// Take the overlay off the screen.
    fn hide(&self) -> Result<(), String>;
    fn show(&self);
    /// Wait until the screen is drawn as it was just asked for.
    fn drawn(&self);
}

struct Open<'a>(&'a dyn Curtain, bool);

impl Drop for Open<'_> {
    fn drop(&mut self) {
        if self.1 { self.0.show() } else { self.0.include() }
    }
}

/// Take a picture without the overlay in it. `None`: there is no overlay yet.
pub fn picture<T>(curtain: Option<&dyn Curtain>, take: impl FnOnce() -> T) -> Result<T, String> {
    let Some(c) = curtain else { return Ok(take()) };
    // Also when it fails half way, what was changed is put back.
    let mut open = Open(c, false);
    if let Err(why) = c.exclude() {
        c.include();
        open.1 = true;
        c.hide().map_err(|e| format!("no picture: PKM's own windows would be in it ({why}; {e})"))?;
    }
    c.drawn();
    let taken = take();
    drop(open);
    Ok(taken)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    #[derive(Default)]
    struct Log {
        steps: RefCell<Vec<&'static str>>,
        no_exclude: bool,
        no_hide: bool,
    }

    impl Log {
        fn add(&self, step: &'static str) {
            self.steps.borrow_mut().push(step);
        }
        fn all(&self) -> String {
            self.steps.borrow().join(" ")
        }
    }

    impl Curtain for Log {
        fn exclude(&self) -> Result<(), String> { self.add("exclude"); if self.no_exclude { Err("not all".into()) } else { Ok(()) } }
        fn include(&self) { self.add("include") }
        fn hide(&self) -> Result<(), String> { self.add("hide"); if self.no_hide { Err("stuck".into()) } else { Ok(()) } }
        fn show(&self) { self.add("show") }
        fn drawn(&self) { self.add("drawn") }
    }

    #[test]
    fn a_picture_is_taken_only_while_the_overlay_is_out_of_it() {
        let c = Log::default();
        assert_eq!(picture(Some(&c), || { c.add("picture"); 7 }), Ok(7));
        assert_eq!(c.all(), "exclude drawn picture include");
        let c = Log { no_exclude: true, ..Default::default() };
        picture(Some(&c), || c.add("picture")).unwrap();
        assert_eq!(c.all(), "exclude include hide drawn picture show");
        let c = Log { no_exclude: true, no_hide: true, ..Default::default() };
        assert!(picture(Some(&c), || c.add("picture")).is_err());
        assert_eq!(c.all(), "exclude include hide show", "no picture, and everything is back");
    }

    #[test]
    fn an_error_or_a_crash_in_the_middle_leaves_nothing_hidden() {
        let c = Log::default();
        assert_eq!(picture(Some(&c), || Err::<(), _>("capture failed")).unwrap(), Err("capture failed"));
        assert_eq!(c.all(), "exclude drawn include");
        for no_exclude in [false, true] {
            let c = Log { no_exclude, ..Default::default() };
            assert!(crate::core::report::guard(|| picture(Some(&c), || panic!("in the middle"))).is_err());
            assert!(c.all().ends_with(if no_exclude { "show" } else { "include" }), "{}", c.all());
        }
    }
}
