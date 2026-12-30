// Voice as Actions of a Recipe: the cards, a sound file of the PKM folder → text, a text → a sound file, and what is said when something is missing.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createTestHost } from "@pkm/sdk/testing";
import plugin, { speakText, toWav, transcribeAudio, useOptions } from "../dist/index.js";
import { loadPlugin } from "../../../test-support/pkm.mjs";
import { actionsOf, fits, needsActions } from "../../../test-support/automations.mjs";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function folder(files = {}) {
  const released = [];
  return { files, released, ctx: { blobs: { bytes: async b => files[b.$blob] ?? new Uint8Array(4), create: async () => ({ $blob: "on disk" }), release: async b => { released.push(b.$blob); } },
    call: async (_c, method, p) => {
      if (method === "info") return { root: "/home/me/knowledge" };
      if (method === "readBlob") { if (!files[p.path]) throw new Error("not-found"); return { $blob: p.path }; }
      if (method === "writeBlob") files[p.path] = p.blob;
      return {};
    } } };
}
const ears = { transcribe: async wav => ({ text: `heard ${wav.length}`, ms: 4210 }) };

test("a recording of the PKM folder becomes text; the card is right", { skip: needsActions }, async () => {
  const { transcribe_audio: card } = await actionsOf(here, plugin), f = folder({ "talks/a.wav": new Uint8Array(8) });
  for (const sound of ["talks/a.wav", "/home/me/knowledge/talks/a.wav"]) {
    const out = await transcribeAudio(f.ctx, ears, { sound });
    fits(card, out);
    assert.deepEqual(out, { text: "heard 8", seconds: 4.2 });
  }
  assert.equal(f.released.length, 2, "nothing stays in memory");
});
test("another folder, another format, no file, no model: each says what to do", async () => {
  const f = folder({ "a.wav": new Uint8Array(8) }), say = (sound, e = ears) => transcribeAudio(f.ctx, e, { sound });
  await assert.rejects(say("../secret.wav"), /^PkmCallError: input: .*PKM folder/);
  await assert.rejects(say("/etc/a.wav"), /input: .*PKM folder/);
  await assert.rejects(say("a.mp3"), /input: a\.mp3 is not a WAV file\.\nRepair: /);
  await assert.rejects(say("b.wav"), /input: There is no file b\.wav/);
  await assert.rejects(say("a.wav", { transcribe: async () => { throw Object.assign(new Error("x"), { reason: "needs-setup" }); } }), /missing-program: Voice cannot listen yet\.\nRepair: .*Settings › Voice/);
});
test("a text becomes a sound file: the same text the same file", { skip: needsActions }, async () => {
  const { speak_text: card } = await actionsOf(here, plugin), f = folder(), said = [];
  const make = async p => { said.push(p); return { blob: { $blob: "s" }, ms: 1400 }; };
  const a = await speakText(f.ctx, make, { text: "All is well.", voice: "" }), b = await speakText(f.ctx, make, { text: "All is well." });
  fits(card, a);
  assert.match(a.sound, /^\/home\/me\/knowledge\/automations\/\.files\/voice-[0-9a-f]{16}\.wav$/);
  const file = path.relative("/home/me/knowledge", a.sound);
  assert.deepEqual([a.sound, a.seconds, a.$changed, said[0]], [b.sound, 1.4, [file], { text: "All is well." }]);
  assert.deepEqual([f.files[file], f.released.slice(0, 2)], [{ $blob: "on disk" }, ["on disk", "s"]], "what is only in memory cannot become a file");
  await assert.rejects(speakText(f.ctx, async () => { throw Object.assign(new Error("x"), { reason: "no-voice" }); }, { text: "x" }), /missing-program: Voice cannot speak yet/);
});

test("a step of a Recipe is never heard: a file is made, whoever began it; past PKM's own question nobody gets one", async t => {
  const base = path.join(here, "tests/.scratch");
  fs.mkdirSync(base, { recursive: true });
  const root = fs.realpathSync(fs.mkdtempSync(path.join(base, "a-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const wav = toWav({ pcm: Buffer.alloc(32_000), rate: 16_000 }), played = [], events = [];
  let made = 0;
  fs.writeFileSync(path.join(root, "a.wav"), wav);
  useOptions({ joinMs: 30, machines: async () => [], host: { kind: "system", voices: async () => [{ id: "en-US", name: "Voice", langs: ["en-US"], kind: "system" }], speak: async () => { made++; return { pcm: Buffer.alloc(320, 1), rate: 16_000 }; },
    play: async s => { played.push(s); }, micInUse: async () => { events.push("microphone"); return false; }, stop() {} },
    engines: { "x-asr": { start: async () => {}, stop() {}, memory: async () => 1, read: async () => ({ text: "Hello.", ms: 5 }), listen: () => { events.push("listen"); return { push() {}, close() {} }; } } } });
  const calls = id => ({ manifest: { schema: "pkm.plugin/v3", id, name: id, version: "1.0.0", apiVersion: 3, runtime: "node", entry: "x.js", provides: { capabilities: { [`${id}.t`]: 1 } }, requires: { capabilities: { "pkm.speech": 1 } }, permissions: {}, files: {} },
    definition: { capabilities: { [`${id}.t`]: { run: ({ method, params }, ctx) => ctx.call("pkm.speech", method, params) } } } });
  const host = await createTestHost([await loadPlugin(here), calls("pkm.workflows"), calls("example.other")], {}, { root });
  t.after(() => host.dispose());
  const run = (from, method, params, more) => host.call(`${from}.t`, "run", { method, params }, undefined, more);
  const speak = "automations.speak_text", hear = "automations.transcribe_audio";
  for (const [who, more] of [["he", {}], ["a schedule", { actor: "kernel" }], ["an agent he allowed", { actor: "mcp:external/session-1" }]]) {
    const { sound } = await run("pkm.workflows", speak, { text: `Good morning, says ${who}.` }, more);
    assert.equal(fs.readFileSync(sound).subarray(0, 4).toString(), "RIFF", who);
    assert.equal((await run("pkm.workflows", hear, { sound: "a.wav" }, more)).text, "Hello.", who);
  }
  for (const actor of ["mcp:external/session-1", "agent:chat-1", "kernel"]) for (const [method, params] of [[speak, { text: "Hi." }], [hear, { sound: "a.wav" }], ["synthesize", { text: "Hi." }]]) {
    await assert.rejects(run("example.other", method, params, { actor }), /only when the user asked for it/, `${method} by ${actor}`);
    await assert.rejects(host.call("pkm.speech", method, params, undefined, { actor }), /only when the user asked for it/, `${method} by ${actor}`);
  }
  await assert.rejects(run("pkm.workflows", "synthesize", { text: "Hi." }, { actor: "kernel" }), /only when the user asked for it/, "only the two Actions are decided by PKM");
  await new Promise(r => setTimeout(r, 150));
  assert.deepEqual([made, played, events, host.published.filter(e => e.topic.startsWith("voice.")).length], [3, [], [], 0]);
});
