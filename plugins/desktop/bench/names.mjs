#!/usr/bin/env node
// Does the name of a file that is open reach a model? For the plugin and the helper of this checkout:
//   node plugins/desktop/bench/names.mjs <dir> [words]      (words: only the second part)
// Pictures: his file is open in a real program, and the helper is asked for the pictures a model would get. Another model writes down what can be
// read in them: the name must not be there, and the first line of the file must be, else the picture shows nothing and its "no" is worth nothing.
// Words: programs are explored with his file open (KolourPaint lists it under Open Recent), and every message to the model is searched. No version was
// seen to fail here, but the check catches: with a line put in that sent the titles of the open windows, it found the name in 5 of 5 calls. <dir>/names.json holds the outcome.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { createTestHost } from "@pkm/sdk/testing";
import { openDisplay, PROGRAMS, x11Helper } from "../tests/support/x11.mjs";
import { copilot } from "./model.mjs";

const NAME = "Quellwasser 7431", GIVES = ["quellwasser", "7431"], LINE = "Barley and rye", USER = { actor: "user:local", userAction: true }, wait = ms => new Promise(r => setTimeout(r, ms));
// A white picture, 40 × 30.
const chunk = (kind, data) => { const body = Buffer.concat([Buffer.from(kind), data]), n = Buffer.alloc(4), sum = Buffer.alloc(4); n.writeUInt32BE(data.length); sum.writeUInt32BE(crc32(body)); return Buffer.concat([n, body, sum]); };
const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", Buffer.from("000000280000001e0800000000", "hex")), chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: 30 }, () => Buffer.from([0, ...Array(40).fill(255)]))))), chunk("IEND", Buffer.alloc(0))]);
const FILES = { kolourpaint: [".png", PNG], gedit: [".txt", `${LINE}\n`], writer: [".rtf", `{\\rtf1 ${LINE}\\par}`] }, out = path.resolve(process.argv[2] ?? ".scratch-real/names");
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
async function words(program) {
  const dir = path.join(out, `${program}-explore`), log = path.join(dir, "model.jsonl"); fs.rmSync(dir, { recursive: true, force: true });
  const file = path.join(out, `${NAME}${FILES[program][0]}`); fs.writeFileSync(file, FILES[program][1]);
  await new Promise(done => spawn(process.execPath, [fileURLToPath(new URL("real.mjs", import.meta.url)), program, "explore", "--open", file, "--credits", "1", "--minutes", "3", "--out", dir], { stdio: "ignore" }).on("exit", done));
  const asked = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean).flatMap(l => JSON.parse(l).asked.map(m => m.content)) : [];
  const near = asked.filter(gives).map(t => { const at = Math.min(...GIVES.map(w => t.toLowerCase().indexOf(w)).filter(i => i >= 0)); return t.slice(Math.max(0, at - 80), at + 60).replace(/\s+/g, " "); });
  return { program, messages: asked.length, named: near.length, near: near.slice(0, 3), credits: Number(/([\d.]+) credits in/.exec(fs.existsSync(path.join(dir, "result.txt")) ? fs.readFileSync(path.join(dir, "result.txt"), "utf8") : "")?.[1] ?? 0) };
}

const ai = await copilot(), brain = ai.plugin({ most: 1 }), host = await createTestHost([brain.plugin], { "pkm.settings": { values: () => ({ values: {} }) } });
const read = async file => (await host.call("pkm.model", "chat", { model: "claude-haiku-5.5", messages: [{ role: "user", content: [{ type: "text", text: "Write down, word for word, all text that can be read in this picture: titles of windows, tabs, bars, and what is written on the page." }, { type: "image", image: await host.createBlob(fs.readFileSync(file)), mime: "image/jpeg" }] }], tools: [], maxOutputTokens: 700 }, undefined, USER)).text;
let done;
try { done = { pictures: process.argv[3] === "words" ? [] : (await Promise.all(["gedit", "writer"].map(p => pictures(p, read)))).flat(), words: await Promise.all(["writer", "kolourpaint"].map(words)) }; } finally { await host.dispose(); await ai.dispose(); }
done.credits = brain.spent.nano / 1e9 + done.words.reduce((n, w) => n + w.credits, 0);
// Covered: nothing named, and every "no" is worth something.
done.covered = done.pictures.every(p => !p.named && p.readable) && done.words.every(w => w.messages > 0 && !w.named);
fs.writeFileSync(path.join(out, "names.json"), `${JSON.stringify(done, null, 1)}\n`);
console.log(JSON.stringify(done, null, 1));
process.exit(done.covered ? 0 : 1);
