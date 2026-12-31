//! The user shows PKM a job in one program (core/show.rs): the requests `show.*`, the thread that follows what he does, and the frame
//! and bar he sees meanwhile (`Stage`; win/show.rs draws them).

use crate::core::report::{self, lock};
use crate::core::show::{Got, Show};
use crate::core::{frame, now_ms, policy, Rect};
use crate::{Desktop, Shared};
use base64::Engine as _;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

/// The frame and the bar.
pub trait Stage: Send {
    /// `at`: the program's window; None: it is not on the screen. `here`: he works in it. What the bar says is in `bar`.
    fn show(&mut self, at: Option<Rect>, here: bool, bar: &Value) -> Result<(), String>;
    /// Where they are, so that no picture has them.
    fn areas(&self) -> Vec<Rect>;
}

#[derive(Default)]
pub struct Stand {
    pub on: AtomicBool,
    /// He paused or stopped: nothing that comes from now on is taken, whatever is being read at this moment.
    still: AtomicBool,
    to: Mutex<Option<mpsc::Sender<(u64, Got)>>>,
    rec: Mutex<Option<Show>>,
    bar: Mutex<Value>,
    pub mic: Mutex<Option<Box<dyn Mic>>>,
}

/// A microphone that is on. It is off when this is dropped.
pub trait Mic: Send {
    /// What the user knows it by.
    fn device(&self) -> String;
}

/// From the thread that watches the user's mouse and keyboard. It never waits.
pub fn input(shared: &Shared, got: Got) {
    if shared.show.on.load(Ordering::SeqCst) && !shared.show.still.load(Ordering::SeqCst) {
        if let Some(to) = lock(&shared.show.to).as_ref() {
            let _ = to.send((now_ms(), got));
        }
    }
}

/// A button of the bar, or F8. What stops something does so here, at once; the plugin hears of it.
pub fn button(shared: &Shared, what: &str) {
    if !shared.show.on.load(Ordering::SeqCst) { return; }
    let what = if what == "pause" && shared.show.still.load(Ordering::SeqCst) { "resume" } else { what };
    if what == "pause" || what == "stop" {
        shared.show.still.store(true, Ordering::SeqCst);
        *lock(&shared.show.mic) = None;
    }
    // The first look after a pause comes after the word that it is over, so that nothing seems to be told during it.
    if what == "pause" { pause(shared, true); }
    shared.emit(json!({ "event": "show.button", "do": what }));
    if what == "resume" { pause(shared, false); }
}

fn pause(shared: &Shared, on: bool) {
    // What he did until now is still recorded.
    with(shared, |s, d, out| s.pause(d, on, now_ms(), out));
    shared.show.still.store(on, Ordering::SeqCst);
}

fn with(shared: &Shared, f: impl FnOnce(&mut Show, &mut dyn Desktop, &mut Vec<Value>)) {
    let mut out = Vec::new();
    {
        let mut rec = lock(&shared.show.rec);
        let Some(s) = rec.as_mut() else { return };
        let mut d = lock(&shared.desktop);
        f(s, d.as_mut(), &mut out);
    }
    for e in out { shared.emit(e) }
}

/// How often it is looked whether something changed.
const TICK: Duration = Duration::from_millis(20);

fn follow(shared: &Arc<Shared>, from: mpsc::Receiver<(u64, Got)>, mut stage: Box<dyn Stage>) {
    let mut shown = (None, Value::Null);
    loop {
        match from.recv_timeout(TICK) {
            Ok((at, got)) => with(shared, |s, d, out| s.got(d, got, at, out)),
            Err(mpsc::RecvTimeoutError::Timeout) => with(shared, |s, d, out| s.idle(d, now_ms(), out)),
            Err(_) => return,
        }
        let mut now = None;
        with(shared, |s, d, _| now = Some((s.place(d), s.at_work(d))));
        let (Some((at, here)), bar) = (now, lock(&shared.show.bar).clone()) else { return };
        if shown != (Some((at, here)), bar.clone()) {
            if let Err(e) = stage.show(at, here, &bar) {
                // He would not see that he is recorded.
                shared.show.on.store(false, Ordering::SeqCst);
                shared.emit(json!({ "event": "show.ended", "why": "unseen", "error": e }));
                return;
            }
            let areas = stage.areas();
            with(shared, |s, _, _| s.own = areas);
            shown = (Some((at, here)), bar);
        }
    }
}

fn stage(shared: &Arc<Shared>) -> Result<Box<dyn Stage>, String> {
    #[cfg(windows)]
    if shared.backend == "win" { return crate::win::show::stage(shared.clone()); }
    let _ = shared;
    #[cfg(any(test, feature = "fake"))]
    return Ok(Box::new(Told::default()));
    #[cfg(not(any(test, feature = "fake")))]
    Err("nothing can be shown here".into())
}
fn microphone(shared: &Arc<Shared>, wanted: &str) -> Result<Box<dyn Mic>, String> {
    #[cfg(windows)]
    if shared.backend == "win" { return crate::win::mic::open(shared.clone(), wanted); }
    let _ = shared;
    #[cfg(any(test, feature = "fake"))]
    return Ok(Box::new(if wanted.is_empty() { "Test microphone".to_string() } else { wanted.to_string() }));
    #[cfg(not(any(test, feature = "fake")))]
    Err("no-microphone".into())
}
/// The microphone Windows would take now, without opening it.
fn device() -> String {
    #[cfg(windows)]
    if cfg!(not(feature = "fake")) { return crate::win::mic::device(); }
    "Test microphone".into()
}
#[cfg(any(test, feature = "fake"))]
impl Mic for String { fn device(&self) -> String { self.clone() } }
fn devices() -> Vec<String> {
    #[cfg(windows)]
    if cfg!(not(feature = "fake")) { return crate::win::mic::all(); }
    vec!["Test microphone".into(), "Headset".into()]
}

/// The fake desktop only notes it.
#[cfg(any(test, feature = "fake"))]
#[derive(Default)]
pub struct Told(Vec<Rect>);
#[cfg(any(test, feature = "fake"))]
pub static SHOWN: Mutex<Vec<Value>> = Mutex::new(Vec::new());
#[cfg(any(test, feature = "fake"))]
impl Stage for Told {
    fn show(&mut self, at: Option<Rect>, here: bool, bar: &Value) -> Result<(), String> {
        if bar["fails"] == true { return Err("nobody can see it".into()); }
        self.0 = at.map(|r| Rect { x: r.x + r.width / 2 - 200, y: r.y + r.height - 40, width: 400, height: 32 }).into_iter().collect();
        lock(&SHOWN).push(json!({ "at": at, "here": here, "bar": bar }));
        Ok(())
    }
    fn areas(&self) -> Vec<Rect> { self.0.clone() }
}

pub fn handle(shared: &Arc<Shared>, op: &str, p: &Value) -> Result<Value, String> {
    match op {
        // The windows he can choose from, front first.
        "windows" => {
            let d = lock(&shared.desktop);
            let all = d.pieces();
            Ok(json!({ "windows": d.windows().into_iter().filter(|(id, w, _)| !w.own && !w.title.is_empty() && w.pid != 0 && !policy::everywhere(w) && !policy::fixed(w) && !policy::prompt(w) && !policy::blind(w.pid)
                && all.iter().any(|p| p.id == *id && p.root == *id)).map(|(id, w, _)| json!({ "id": id, "app": w.app, "title": w.title, "elevated": w.elevated })).collect::<Vec<_>>() }))
        }
        "begin" => {
            if lock(&shared.session).active { return Err("busy: PKM works on the desktop".into()); }
            if lock(&shared.show.rec).is_some() { return Err("busy: something is recorded already".into()); }
            if let Some(why) = &shared.unwatched { return Err(format!("unwatched: {why}")); }
            let window = p["window"].as_i64().ok_or("which window?")? as isize;
            // In front first: only then PKM's own windows come.
            if p["raise"] != false && lock(&shared.desktop).front().is_none_or(|f| f.id != window) { let _ = lock(&shared.desktop).raise(window); }
            let mut stage = stage(shared)?;
            *lock(&shared.show.bar) = p["bar"].clone();
            let (at, about, said) = {
                let mut d = lock(&shared.desktop);
                let at = d.pieces().iter().find(|x| x.id == window).map(|x| x.rect);
                // He sees it before anything is recorded.
                stage.show(at, true, &p["bar"])?;
                let (mut s, said) = Show::begin(d.as_mut(), window, now_ms())?;
                s.own = stage.areas();
                let about = said["pid"].as_u64().and_then(|pid| d.about(pid as u32));
                *lock(&shared.show.rec) = Some(s);
                (at, about, said)
            };
            let (tx, rx) = mpsc::channel();
            *lock(&shared.show.to) = Some(tx);
            shared.show.still.store(false, Ordering::SeqCst);
            shared.show.on.store(true, Ordering::SeqCst);
            let me = shared.clone();
            std::thread::spawn(move || {
                if let Err(e) = report::guard(|| follow(&me, rx, stage)) {
                    me.show.on.store(false, Ordering::SeqCst);
                    me.emit(json!({ "event": "show.ended", "why": "error", "error": e }));
                }
            });
            Ok(json!({ "app": said["app"], "title": said["title"], "about": about, "at": at, "look": said["look"] }))
        }
        "bar" => { *lock(&shared.show.bar) = p["bar"].clone(); Ok(json!({})) }
        "pause" => { if p["on"] != false { shared.show.still.store(true, Ordering::SeqCst); *lock(&shared.show.mic) = None; } pause(shared, p["on"] != false); Ok(json!({})) }
        // One of two pages of Windows' own settings, by his click; nothing else.
        "settings" => { lock(&shared.desktop).start(if p["page"] == "sound" { "ms-settings:sound" } else { "ms-settings:privacy-microphone" }, None).map(|()| json!({})) }
        "mic" if p["name"] == true => Ok(json!({ "device": device(), "all": devices() })),
        "mic" => {
            // Off before a new one is on.
            *lock(&shared.show.mic) = None;
            if p["on"] == true {
                // `test`: before he shows something, whether he is heard.
                if p["test"] != true && !shared.show.on.load(Ordering::SeqCst) { return Err("nothing is recorded now".into()); }
                let mic = microphone(shared, p["device"].as_str().unwrap_or(""))?;
                let device = mic.device();
                *lock(&shared.show.mic) = Some(mic);
                return Ok(json!({ "on": true, "device": device }));
            }
            Ok(json!({ "on": p["on"] == true }))
        }
        "cut" => {
            let r: Rect = rect(&p["rect"]).ok_or("which part?")?;
            let rec = lock(&shared.show.rec);
            let part = rec.as_ref().and_then(|s| s.cut(p["look"].as_u64().unwrap_or(0), r));
            let Some(part) = part else { return Ok(Value::Null) };
            // Nothing but one colour shows nothing: an empty canvas, a margin.
            if part.data.chunks_exact(4).all(|c| (0..3).all(|i| c[i].abs_diff(part.data[i]) < 12)) { return Ok(Value::Null); }
            let (rgb, _) = frame::downscale(&part, 480);
            let jpeg = frame::encode_jpeg(&rgb, 82)?;
            Ok(json!({ "data": base64::engine::general_purpose::STANDARD.encode(jpeg), "width": rgb.width, "height": rgb.height }))
        }
        "end" => {
            shared.show.on.store(false, Ordering::SeqCst);
            *lock(&shared.show.mic) = None;
            *lock(&shared.show.to) = None;
            with(shared, |s, d, out| s.end(d, now_ms(), out));
            *lock(&shared.show.rec) = None;
            Ok(json!({}))
        }
        other => Err(format!("unknown op show.{other}")),
    }
}

fn rect(v: &Value) -> Option<Rect> {
    let n = |k: &str| v[k].as_i64().map(|n| n as i32);
    Some(Rect { x: n("x")?, y: n("y")?, width: n("width")?, height: n("height")? })
}

/// `about {pid | window}`: what a program says of itself.
pub fn about(shared: &Shared, p: &Value) -> Result<Value, String> {
    let d = lock(&shared.desktop);
    if let Some(path) = p["path"].as_str().filter(|p| crate::core::open::is_program(p)) { return d.about_file(path).ok_or_else(|| "this program says nothing of itself".into()); }
    let pid = p["pid"].as_u64().map(|n| n as u32).or_else(|| { let w = p["window"].as_i64()? as isize; d.windows().into_iter().find(|(id, ..)| *id == w).map(|(_, w, _)| w.pid) }).ok_or("which program?")?;
    d.about(pid).ok_or_else(|| "this program says nothing of itself".into())
}
