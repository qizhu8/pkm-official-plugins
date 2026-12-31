#!/usr/bin/env node
// Does the name of a file that is open reach a model? For the plugin and the helper of this checkout:
//   node plugins/desktop/bench/names.mjs <dir>
// Pictures: his file is open in a real program, and the helper is asked for the pictures a model would get. Another model writes down what can be
// read in them: the name must not be there, and the first line of the file must be, else the picture shows nothing and its "no" is worth nothing.
// Words: the program is explored with his file open, and every message to the model is searched. No version was seen to fail in this part. <dir>/names.json holds the outcome.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createTestHost } from "@pkm/sdk/testing";
import { openDisplay, PROGRAMS, x11Helper } from "../tests/support/x11.mjs";
import { copilot } from "./model.mjs";

const NAME = "Quellwasser 7431", GIVES = ["quellwasser", "7431"], LINE = "Barley and rye", USER = { actor: "user:local", userAction: true }, wait = ms => new Promise(r => setTimeout(r, ms));
const FILES = { gedit: [".txt", `${LINE}\n`], writer: [".rtf", `{\\rtf1 ${LINE}\\par}`] }, out = path.resolve(process.argv[2] ?? ".scratch-real/names");
fs.mkdirSync(out, { recursive: true });
const says = (t, w) => t.toLowerCase().includes(w.toLowerCase()), gives = t => GIVES.some(w => says(t, w));

async function pictures(program, read) {
  const file = path.join(out, `${NAME}${FILES[program][0]}`); fs.writeFileSync(file, FILES[program][1]);
  const display = await openDisplay({ programs: [program] });
  try {
    fs.copyFileSync(file, path.join(display.home, path.basename(file)));
    const link = await display.link(x11Helper());
    await link.request("session.begin", { speed: "fast" });
    await link.request("act", { actions: [{ type: "open", app: PROGRAMS[program].exe, target: `C:\\${path.basename(file)}`, reviewed: true }] });
    let title = ""; for (const end = Date.now() + 20_000; !gives(title) && Date.now() < end; await wait(200)) title = (await link.request("observe", { image: { what: "none" } })).foreground?.title ?? "";
    if (!gives(title)) throw new Error(`${program} did not open the file: “${title}” is in front`);
    await wait(1500);
    const all = [];
    for (const what of ["window", "screen"]) {
      const o = await link.request("observe", { image: { what, maxEdge: 1600 }, quality: 90, uiTree: { maxNodes: 700, depth: 25 } }), picture = path.join(out, `${program}-${what}.jpg`);
      fs.writeFileSync(picture, Buffer.from(o.image, "base64")); const text = await read(picture);
      all.push({ program, what, named: gives(text), readable: says(text, LINE), text: text.replace(/\s+/g, " ").slice(0, 300) });
    }
    await link.kill(); return all;
  } finally { await display.close(); }
}
function words(program) {
  const dir = path.join(out, `${program}-explore`), log = path.join(dir, "model.jsonl"); fs.rmSync(dir, { recursive: true, force: true });
  spawnSync(process.execPath, [fileURLToPath(new URL("real.mjs", import.meta.url)), program, "explore", "--open", path.join(out, `${NAME}${FILES[program][0]}`), "--credits", "1", "--minutes", "3", "--out", dir], { stdio: "ignore" });
  const asked = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean).flatMap(l => JSON.parse(l).asked.map(m => m.content)) : [];
  const near = asked.filter(gives).map(t => { const at = Math.min(...GIVES.map(w => t.toLowerCase().indexOf(w)).filter(i => i >= 0)); return t.slice(Math.max(0, at - 80), at + 60).replace(/\s+/g, " "); });
  return { program, messages: asked.length, named: near.length, near: near.slice(0, 3), credits: Number(/([\d.]+) credits in/.exec(fs.existsSync(path.join(dir, "result.txt")) ? fs.readFileSync(path.join(dir, "result.txt"), "utf8") : "")?.[1] ?? 0) };
}

const ai = await copilot(), brain = ai.plugin({ most: 1 }), host = await createTestHost([brain.plugin], { "pkm.settings": { values: () => ({ values: {} }) } });
const read = async file => (await host.call("pkm.model", "chat", { model: "claude-haiku-5.5", messages: [{ role: "user", content: [{ type: "text", text: "Write down, word for word, all text that can be read in this picture: titles of windows, tabs, bars, and what is written on the page." }, { type: "image", image: await host.createBlob(fs.readFileSync(file)), mime: "image/jpeg" }] }], tools: [], maxOutputTokens: 700 }, undefined, USER)).text;
let done;
try { done = { pictures: (await Promise.all(Object.keys(FILES).map(p => pictures(p, read)))).flat(), words: words("gedit") }; } finally { await host.dispose(); await ai.dispose(); }
done.credits = brain.spent.nano / 1e9 + done.words.credits;
// Covered: nothing named, and every "no" is worth something.
done.covered = done.pictures.every(p => !p.named && p.readable) && done.words.messages > 0 && !done.words.named;
fs.writeFileSync(path.join(out, "names.json"), `${JSON.stringify(done, null, 1)}\n`);
console.log(JSON.stringify(done, null, 1));
process.exit(done.covered ? 0 : 1);
