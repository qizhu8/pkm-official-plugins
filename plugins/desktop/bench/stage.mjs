#!/usr/bin/env node
// The stage of the concert piece without a model: FreeCAD, KolourPaint, the calculator and Writer on one display, a drawing and a number go from one to
// the next, and what arrived is read from the files. About 40 s:  node plugins/desktop/bench/stage.mjs [--out dir]
// FreeCAD is only opened here. Exit 0: the picture and the number are in the saved sheet.
import fs from "node:fs"; import path from "node:path"; import { execFileSync } from "node:child_process"; import { openDisplay, x11Helper, PROGRAMS } from "../tests/support/x11.mjs"; const at = process.argv.indexOf("--out"), out = at > 0 ? path.resolve(process.argv[at + 1]) : null, wait = ms => new Promise(r => setTimeout(r, ms));
const four = ["freecad", "kolourpaint", "calculator", "writer"], VOLUME = 66758.8, d = await openDisplay({ programs: four, width: 1920, height: 1200 }), l = await d.link(x11Helper()); await l.request("session.begin", { speed: "fast" });
const see = async name => { const o = await l.request("observe", { image: { what: "screen", maxEdge: 1920 }, uiTree: { maxNodes: 900, depth: 30 } }); if (name && out) fs.writeFileSync(path.join(out, `${name}.jpg`), Buffer.from(o.image, "base64")); return o; };
let turn = ""; const send = a => l.request("act", { actions: a });
/** A step of the program whose turn it is: refused when another one has come to the front, then once more. */
const act = async (...a) => { for (let i = 0; ; i++) { const r = await send(a); if (r.status === "completed") return; if (i > 5 || !turn || !/not one of the apps/.test(r.reason ?? "")) { console.log("PROBLEM", JSON.stringify(a).slice(0, 110), r.status, r.reason); return; } console.log("REFUSED, again:", r.reason); await front(turn); } };
const until = async (what, so) => { for (const t = Date.now(); Date.now() - t < 12000; await wait(150)) { const o = await see(); if (o.foreground.app === turn && so(o)) return o; if (o.foreground.app !== turn) await send([{ type: "focus_app", app: turn }]); } throw new Error("not seen: " + what); };
// A program that was just opened comes to the front once more a moment later and takes the keys, also between a look and the next key (1 of 3 runs: Writer
// saved itself as sketch.png.odt). So each step may only work in its own program: the helper refuses the key, and the step is done again.
const front = async app => { turn = app; await l.request("session.begin", { speed: "fast", only: [app] }); for (let i = 0, n = 0; i < 30 && n < 3; i++) { if ((await see()).foreground.app === app) n++; else { n = 0; await send([{ type: "focus_app", app }]); } await wait(150); } }, mid = e => ({ x: Math.round(e.rect.x + e.rect.width / 2), y: Math.round(e.rect.y + e.rect.height / 2) });
let ok = false; if (out) fs.mkdirSync(out, { recursive: true });
try {
  for (const p of four) await act({ type: "open", app: PROGRAMS[p].exe, reviewed: true });
  await front("kolourpaint.exe"); await act({ type: "drag", path: [{ x: 200, y: 180 }, { x: 350, y: 300 }] }, { type: "keypress", keys: ["CTRL", "SHIFT", "S"] });
  await until("save dialog", o => /Save/.test(o.foreground.title) && o.uiTree.nodes.some(e => e.focused)); await act({ type: "keypress", keys: ["CTRL", "A"] }, { type: "type", text: path.join(d.home, "sketch.png") }, { type: "keypress", keys: ["ENTER"] });
  await until("sketch.png saved", () => fs.existsSync(path.join(d.home, "sketch.png"))); console.log("KolourPaint → sketch.png", fs.statSync(path.join(d.home, "sketch.png")).size, "bytes");
  await front("gnome-calculator.exe"); await act({ type: "type", text: `${VOLUME}*0.00785` }, { type: "keypress", keys: ["ENTER"] }); await wait(500); const c = (await l.request("texts", {})).texts.map(t => t.text); console.log("calculator shows", c);
  await front("soffice.bin"); await act({ type: "type", text: `Weight ${c.find(t => /\d/.test(t))} g\n` }, { type: "keypress", keys: ["ALT", "I"] }); const m = await until("Insert menu", o => o.uiTree.nodes.some(e => e.name === "Image...")); await act({ type: "click", ...mid(m.uiTree.nodes.find(e => e.name === "Image...")) });
  await until("picture dialog", o => /Image/.test(o.foreground.title)); await wait(600); await act({ type: "type", text: path.join(d.home, "sketch.png") }, { type: "keypress", keys: ["ENTER"] }); await until("Writer again", o => /Untitled/.test(o.foreground.title)); await wait(1200);
  await act({ type: "keypress", keys: ["ESC"] }, { type: "keypress", keys: ["CTRL", "S"] }); await until("save dialog", o => /Save/.test(o.foreground.title)); await wait(600); await act({ type: "keypress", keys: ["CTRL", "A"] }, { type: "type", text: path.join(d.home, "sheet.odt") }, { type: "keypress", keys: ["ENTER"] });
  await until("sheet.odt", () => fs.existsSync(path.join(d.home, "sheet.odt"))); await wait(1500);
  const list = execFileSync("unzip", ["-l", path.join(d.home, "sheet.odt")], { encoding: "utf8" }), text = execFileSync("unzip", ["-p", path.join(d.home, "sheet.odt"), "content.xml"], { encoding: "utf8" }).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(-80);
  const pictures = (list.match(/Pictures\/\S+/g) ?? []).length; ok = pictures === 1 && Math.abs(Number(/Weight ([\d.]+) g/.exec(text)?.[1]) - VOLUME * 0.00785) < 0.001; console.log("Writer → sheet.odt; pictures in it:", pictures, "| text:", text); await see("end");
  if (out) for (const f of ["sketch.png", "sheet.odt"]) fs.copyFileSync(path.join(d.home, f), path.join(out, f));
} catch (e) { console.log("BROKE", e.message, (await see("end")).foreground.title); }
await l.kill(); await d.close(); console.log(ok ? "THE STAGE STANDS" : "IT DOES NOT STAND"); process.exit(ok ? 0 : 1);
