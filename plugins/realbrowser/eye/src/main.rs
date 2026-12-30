// The eye at a browser that only the user uses (../../src/eye.ts). Started as `pkm-eye <profile folder> <pid> <en|zh> <what is said about opening again>`.
//
// It is a window of its own beside the browser's, at the free place in its title bar, and follows it. It looks where the browser's windows
// are and asks them what is free there (WM_NCHITTEST, as the mouse does); it reads nothing in them, sends no input and changes nothing. Asked by PKM, on the user's click, it ends the browser as Windows does at sign-off (WM_ENDSESSION):
// the browser saves all its windows then, and closes none of them one by one, of which only the last would come back.
//
//   out:  `pid <n>` the browser found · `eye <x> <y> <w> <h>` drawn there · `eye none` · `control` the user lets agents help · `ends` the browser was asked to end
//   in:   `end` the browser shall end · `error <words>` it did not work: shown · end of input: PKM is gone, and the eye goes too, because it could do nothing any more
#![cfg_attr(windows, windows_subsystem = "windows")]

mod draw;
#[cfg(windows)]
mod win;

#[cfg(windows)]
fn main() { win::run(); }
#[cfg(not(windows))]
fn main() { eprintln!("pkm-eye is for Windows"); std::process::exit(2); }
