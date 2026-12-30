// The eye of a browser that is by hand only (eye/, a Windows program), at a window that answers like a browser's on Windows, under Wine. Build
// both first: `node scripts/build-eye.mjs`, and `cargo xwin build --release --example pretend --target x86_64-pc-windows-msvc` in eye/. Then
// `WINE=wine64 PRETEND=<pretend.exe> XT=<program that moves and clicks: move x y | click x y | key name> [SHOT=<program: file>] node tests/perf/eye-wine.mjs [en|zh]`.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const { WINE = "wine64", PRETEND, XT, SHOT } = process.env, lang = process.argv[2] ?? "en", sleep = ms => new Promise(r => setTimeout(r, ms));
const profile = `C:\\pretend ${Date.now()}`, browser = spawn(WINE, [PRETEND, profile], { stdio: ["pipe", "pipe", "inherit"] });
const eye = spawn(WINE, [fileURLToPath(new URL("../../bin/win32-x64/pkm-eye.exe", import.meta.url)), profile, "0", lang, "It opens again. Save first."], { stdio: ["pipe", "pipe", "inherit"] }), said = [];
let ended = null; eye.on("exit", code => { ended = code; }); eye.stdout.on("data", d => said.push(...String(d).split(/\r?\n/).filter(Boolean)));
const at = () => { const l = said.filter(x => x.startsWith("eye ")).at(-1); return l && l !== "eye none" ? l.split(" ").slice(1).map(Number) : null; };
const until = async (f, what, ms = 8000) => { for (const end = Date.now() + ms; !f(); await sleep(30)) if (Date.now() > end) throw new Error(`${what}: ${said.slice(-4).join(" | ")}`); };
const answers = []; browser.stdout.on("data", d => answers.push(...String(d).trim().split(/\r?\n/)));
const who = async (x, y) => { answers.length = 0; tell(`who ${x} ${y}`); await until(() => answers.length, "who"); return answers[0]; };
const tell = l => browser.stdin.write(`${l}\n`), hand = (...a) => execFileSync(XT, a.map(String)), shot = n => { if (SHOT) execFileSync(SHOT, [`${lang}-${n}.png`]); };
/** Its right end is 8 beside the minimise button, which begins 138 from the window's right edge. */
const right = r => at() && at()[0] + at()[2] === r - 138 - 8;
try {
  await until(() => at() && right(1100) && at()[2] > 60, "with its words beside the buttons", 20_000);
  const wide = at()[2]; assert.equal(at()[1], 80 + 17 - 12); await sleep(400); shot("words");
  tell("tabs 2000"); await until(() => right(1100) && at()[2] === 24, "tabs everywhere: only the eye, in the place that stays free"); await sleep(300); shot("full-of-tabs");
  tell("tabs 260"); await until(() => at()[2] === wide, "words again");
  let was = Date.now(); tell("at 180 160 1000 560"); await until(() => right(1180) && at()[1] === 165, "it follows"); console.log("follows after", Date.now() - was, "ms");
  tell("at 180 160 700 560"); await until(() => right(880), "smaller");
  // (A maximised window of Windows reaches a little over the screen, and so do the buttons of this one.)
  tell("max"); await until(() => at()?.[1] < 20 && (right(1400) || right(1404)), "maximised"); await sleep(300); shot("max");
  tell("full"); await until(() => !at(), "the whole screen for a page: gone"); tell("restore"); await until(() => at(), "back");
  tell("min"); await until(() => !at(), "minimised: gone"); tell("restore"); await until(() => at(), "back");
  tell("at 100 80 1000 560"); await until(() => right(1100), "back");
  const [x, y] = at(); assert.equal(await who(x + 12, y + 12), "who PkmBrowserEye");
  tell("cover"); await sleep(1200); shot("covered"); assert.equal(await who(x + 12, y + 12), "who Other", "under what covers the browser");
  tell("uncover"); await sleep(900); assert.equal(await who(x + 12, y + 12), "who PkmBrowserEye"); hand("move", 20, 500); await sleep(200);
  hand("move", x + 12, y + 12); await sleep(1300); shot("tip");
  hand("click", x + 12, y + 12); await sleep(700); shot("menu"); hand("key", "Escape"); await sleep(400);
  assert.ok(!said.includes("control"), "nothing happens without his choice");
  hand("click", x + 12, y + 12); await sleep(500); hand("key", "Down"); hand("key", "Return"); await until(() => said.includes("control"), "agents may help"); await sleep(400); shot("busy");
  hand("click", x + 12, y + 12); await sleep(300); hand("key", "Down"); hand("key", "Return"); await sleep(300); assert.equal(said.filter(l => l === "control").length, 1, "once");
  eye.stdin.write("error The browser is still open.\n"); await sleep(900); shot("error"); hand("key", "Return"); await until(() => at()?.[2] === wide, "as before");
  if (lang === "zh") eye.stdin.end(); else { eye.stdin.write("end\n"); await until(() => said.includes("ends"), "asked to end"); }
  await until(() => ended !== null, lang === "zh" ? "PKM gone: it goes" : "browser gone: it goes"); assert.equal(ended, 0);
  console.log("ok");
} finally { eye.kill(); browser.kill(); }
