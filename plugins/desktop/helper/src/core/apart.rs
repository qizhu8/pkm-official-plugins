//! A second program beside the helper that answers one JSON line with another (the test window, `--target`). When it does not, this
//! says all that is known about it: at which question, how it ended, its last error lines, and what it said instead of an answer.

use super::{now_ms, report::lock};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::Duration;

pub struct Apart {
    child: Child,
    to: Option<ChildStdin>,
    from: Receiver<String>,
    errors: Arc<Mutex<Vec<String>>>,
    began: u64,
    answers: usize,
    longest: Duration,
    /// What is known about it once it failed.
    pub failure: Option<Value>,
}

fn short(line: &str, n: usize) -> String {
    line.trim_end().chars().take(n).collect()
}

/// Lines, also when they are not in UTF-8.
fn lines(from: impl Read + Send + 'static, mut each: impl FnMut(String) -> bool + Send + 'static) {
    std::thread::spawn(move || {
        let (mut from, mut line) = (BufReader::new(from), Vec::new());
        while from.by_ref().take(1 << 24).read_until(b'\n', &mut line).is_ok_and(|n| n > 0) {
            if !each(String::from_utf8_lossy(&line).into_owned()) {
                break;
            }
            line.clear();
        }
    });
}

impl Apart {
    /// `longest`: so long it may take for one answer; the first may take longer, since a new program is often examined before it runs.
    pub fn start(mut command: Command, longest: Duration) -> Result<Apart, Value> {
        let began = now_ms();
        let failed = |e: String| json!({ "step": "start", "why": e, "ms": now_ms() - began });
        let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| failed(e.to_string()))?;
        let (to, out, err) = (child.stdin.take(), child.stdout.take(), child.stderr.take());
        let (say, from) = channel();
        let errors: Arc<Mutex<Vec<String>>> = Arc::default();
        if let Some(out) = out {
            lines(out, move |l| say.send(l).is_ok());
        }
        if let Some(err) = err {
            let errors = errors.clone();
            lines(err, move |l| {
                let mut e = lock(&errors);
                e.push(short(&l, 300));
                let more = e.len().saturating_sub(12);
                e.drain(..more);
                true
            });
        }
        Ok(Apart { child, to, from, errors, began, answers: 0, longest, failure: None })
    }

    pub fn id(&self) -> u32 {
        self.child.id()
    }

    /// Its answer, or in a few words why there is none; `failure` has the rest.
    pub fn ask(&mut self, ask: &Value) -> Result<Value, String> {
        let step = ask["op"].as_str().unwrap_or("").to_string();
        if self.failure.is_some() {
            return Err("it is gone".into());
        }
        let sent = self.to.as_mut().map_or(Err("no way in".into()), |to| writeln!(to, "{ask}").and_then(|()| to.flush()).map_err(|e| e.to_string()));
        let wait = if self.answers == 0 { self.longest * 3 } else { self.longest };
        let line = match sent {
            Ok(()) => self.from.recv_timeout(wait),
            // It ended before; what it said is still there.
            Err(_) => self.from.recv_timeout(Duration::from_millis(300)),
        };
        let why = match line {
            Ok(line) => match serde_json::from_str::<Value>(&line) {
                Ok(v) if v["error"].is_null() => {
                    self.answers += 1;
                    return Ok(v);
                }
                Ok(v) => return Err(self.fails(&step, v["error"].as_str().unwrap_or("an error"), None)),
                Err(_) => return Err(self.fails(&step, "it did not answer in the way expected", Some(short(&line, 300)))),
            },
            Err(RecvTimeoutError::Timeout) => format!("no answer within {} s", wait.as_secs_f64()),
            Err(RecvTimeoutError::Disconnected) => "it ended".into(),
        };
        Err(self.fails(&step, &why, None))
    }

    fn fails(&mut self, step: &str, why: &str, said: Option<String>) -> String {
        // How it ended is known a moment after its last line.
        let mut end = None;
        for _ in 0..40 {
            end = self.child.try_wait().ok().flatten();
            if end.is_some() {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        std::thread::sleep(Duration::from_millis(30));
        let errors = lock(&self.errors).clone();
        self.failure = Some(json!({ "step": step, "why": why, "ms": now_ms() - self.began, "answers": self.answers, "running": end.is_none(), "exitCode": end.and_then(|e| e.code()), "said": said, "errors": errors }));
        why.into()
    }
}

impl Drop for Apart {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn program(script: &str) -> Apart {
        let mut c = Command::new("sh");
        c.args(["-c", script]);
        Apart::start(c, Duration::from_millis(500)).unwrap()
    }
    fn asked(script: &str) -> Value {
        let mut a = program(script);
        assert!(a.ask(&json!({ "op": "place" })).is_err());
        let f = a.failure.clone().unwrap();
        assert!(a.ask(&json!({ "op": "take" })).is_err() && a.failure.as_ref() == Some(&f), "the first failure is the one that counts");
        f
    }

    #[test]
    fn one_that_ends_at_once_says_how_and_what_it_complained_about() {
        let f = asked("echo 'no window: 0x5' >&2; exit 5");
        assert_eq!((&f["step"], &f["exitCode"], &f["running"], &f["errors"]), (&json!("place"), &json!(5), &json!(false), &json!(["no window: 0x5"])), "{f}");
    }

    #[test]
    fn one_that_says_something_else_is_quoted() {
        let f = asked("printf 'hello \\377 there\\n'; sleep 5");
        assert_eq!((&f["said"], &f["running"]), (&json!("hello \u{fffd} there"), &json!(true)), "{f}");
    }

    #[test]
    fn one_that_hangs_is_given_up_and_one_that_is_only_slow_is_not() {
        let f = asked("sleep 30");
        assert_eq!((&f["why"], &f["running"]), (&json!("no answer within 1.5 s"), &json!(true)), "{f}");
        let mut slow = program("read a; sleep 1; echo '{\"n\":1}'; while read a; do echo '{\"n\":2}'; done");
        assert_eq!(slow.ask(&json!({ "op": "place" })).unwrap()["n"], 1);
        assert_eq!(slow.ask(&json!({ "op": "take" })).unwrap()["n"], 2);
    }

    #[test]
    fn an_error_it_names_itself_is_told() {
        assert_eq!(asked("read a; echo '{\"error\":\"no window: 0x5\"}'; sleep 5")["why"], "no window: 0x5");
    }

    #[test]
    fn a_program_that_does_not_start_is_told_too() {
        let Err(f) = Apart::start(Command::new("/nowhere/program"), Duration::from_millis(100)) else { panic!("started") };
        assert_eq!(f["step"], "start");
    }
}
