// Voice as Actions of a Recipe: the cards, a sound file of the PKM folder → text, a text → a sound file, and what is said when something is missing.
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import plugin, { speakText, transcribeAudio } from "../dist/index.js";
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
