// How he gives the picture that is to be drawn: found by the words he remembers, only free ones, shown with their source, and nothing asked anywhere before
// his click; from the clipboard; and every "no" leads back to the choice.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { drawPicture, findPictures, given, waysToGive, wikis } from "../dist/index.js";
import { landscape } from "./support/hills.mjs";
import { setup, skip } from "./support/session.mjs";

const HIS = "Liberty leads people", pic = landscape(3), COMMONS = "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a7/";
/** As Wikipedia and Commons answered for his words on 2026-12-31, shortened; `asked`: every address that was called. */
function wiki({ licence = "Public domain", down = false, none = false, file = `${COMMONS}Liberty.jpg/1280px-Liberty.jpg?utm_source=commons.wikimedia.org` } = {}) {
  const asked = [];
  return { asked, get: async url => {
    asked.push(String(url));
    if (down) throw new Error("no network");
    const u = new URL(url), json = v => ({ ok: true, json: async () => v });
    if (u.host.endsWith("wikipedia.org")) return json(none ? { batchcomplete: true } : { query: { pages: [{ title: "Statue of Liberty", index: 2, pageimage: "Statue.jpg" }, { title: "On Liberty (sign)", index: 3, pageimage: "Sign.svg" }, { title: "Liberty Leading the People", index: 1, pageimage: "La_Liberté.jpg" }] } });
    if (u.host === "commons.wikimedia.org") return json({ query: { pages: [{ title: "File:Statue.jpg", imageinfo: [{ mime: "image/jpeg", width: 900, height: 1200, thumburl: `${COMMONS}Statue.jpg/900px-Statue.jpg`, descriptionurl: "https://commons.wikimedia.org/wiki/File:Statue.jpg", extmetadata: { LicenseShortName: { value: "CC0" }, Artist: { value: "<a href='x'>Elcobbola</a>" } } }] },
      { title: "File:La Liberté.jpg", imageinfo: [{ mime: "image/jpeg", width: 10128, height: 8000, thumburl: file, thumbwidth: 1280, thumbheight: 1011, descriptionurl: "https://commons.wikimedia.org/wiki/File:La_Libert%C3%A9.jpg", extmetadata: { LicenseShortName: { value: licence }, Artist: { value: "<b>Eugène Delacroix</b> <span>Eugène Delacroix</span>" } } }] }] } });
    return { ok: true, arrayBuffer: async () => pic.png.buffer.slice(pic.png.byteOffset, pic.png.byteOffset + pic.png.length) };
  } };
}

test("his words, not quite the title: the painting comes first, with maker and source; what is not free or no picture is left out", async () => {
  const w = wiki(), all = await findPictures(HIS, "zh-hans", w.get);
  assert.deepEqual(all.map(f => [f.title, f.by, f.licence]), [["Liberty Leading the People", "Eugène Delacroix", "Public domain"], ["Statue of Liberty", "Elcobbola", "CC0"]]);
  assert.equal(new URL(w.asked[0]).host, "en.wikipedia.org", "English words, also in a Chinese PKM");
  assert.deepEqual((await findPictures(HIS, "en", wiki({ licence: "CC BY-SA 4.0" }).get)).map(f => f.title), ["Statue of Liberty"]);
  assert.deepEqual((await findPictures(HIS, "en", wiki({ file: "https://thumb.wikimedia.org.elsewhere.example/x.jpg" }).get)).map(f => f.title), ["Statue of Liberty"], "from Wikimedia only");
  assert.deepEqual([wikis("自由引导人民", "en"), wikis("Sternennacht", "de"), wikis("星月夜の絵", "en")], [["zh", "en"], ["de", "en"], ["ja", "en"]]);
  assert.deepEqual(await findPictures("  ", "en", () => assert.fail("nothing to look for")), []);
});

/** A task that asks him; `clicks`: what he answers, one after the other; `run`: gets what he gave. */
async function asked(t, w, clicks, run) {
  // The task itself only waits, so that its window and its permission are there.
  let over;
  const env = await setup(t, [() => new Promise(r => { over = () => r({ name: "done", arguments: { status: "done", summary: "x" } }); })]), questions = [], answers = [...clicks], ctx = { dataDir: env.host.dataDir("pkm.desktop"), log: { warn: () => undefined } };
  const { taskId } = await env.start("Draw it");
  const scene = await env.helper().request("sim.scene", { show: "atelier", seed: 11 });
  await env.click("grant", "allow");
  await env.until(taskId, x => x.state === "running" && env.model.state.sent.length);
  const task = { link: env.helper(), trail: { ask: async (text, buttons) => { questions.push([text, buttons.map(b => b.id)]); const a = answers.shift(); assert.ok(a === null || buttons.some(b => b.id === a), `${a} is one of the buttons`); return a; } } };
  const got = await given(ctx, task, "give:find", HIS, "en", { get: w.get, more: [{ id: "shapes", label: "Only a simple sketch" }, { id: "give:no", label: "Cancel" }] });
  try { await run({ env, got, questions, scene, ctx }); } finally { over?.(); }
}
test("found, shown, taken: a file on this computer, private, with its source", { skip, timeout: 60_000 }, t => { const w = wiki(); return asked(t, w, ["next", "yes"], ({ got, questions }) => {
  assert.deepEqual(questions, [["“Liberty Leading the People”, Eugène Delacroix. Wikimedia Commons, free to use. This one?", ["yes", "next", "other"]], ["“Statue of Liberty”, Elcobbola. Wikimedia Commons, free to use. This one?", ["yes", "other"]]]);
  assert.deepEqual([got.title, got.source], ["Statue of Liberty", "https://commons.wikimedia.org/wiki/File:Statue.jpg"]);
  assert.ok(fs.readFileSync(got.picture).equals(pic.png));
  assert.equal(fs.statSync(got.picture).mode & 0o77, 0);
  assert.ok(w.asked.every(u => !/Draw/.test(u)), "only the words for the picture go out");
}); });
test("no network, nothing in the clipboard: said, and he chooses once more; another button goes back to who asked", { skip, timeout: 60_000 }, t => asked(t, wiki({ down: true }), ["give:clip", "shapes"], ({ got, questions }) => {
  assert.deepEqual(questions.map(q => q[0]), ["Wikipedia could not be reached.", "There is no picture in the clipboard. Copy one, then click again."]);
  assert.deepEqual(got, { button: "shapes" });
}));
test("nothing found; then from the clipboard, and that is what is drawn", { skip, timeout: 60_000 }, t => asked(t, wiki({ none: true }), ["give:no"], async ({ env, got, questions, scene, ctx }) => {
  assert.deepEqual([questions[0][0], got], [`I found no free picture of “${HIS}”.`, null]);
  const w = 200, h = 120, head = Buffer.alloc(40), px = Buffer.alloc(w * h * 4);
  head.writeInt32LE(40, 0); head.writeInt32LE(w, 4); head.writeInt32LE(-h, 8); head.writeInt16LE(1, 12); head.writeInt16LE(32, 14);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set(x < w / 2 ? [45, 40, 230, 0] : [150, 60, 30, 0], (y * w + x) * 4);
  await env.helper().request("sim.scene", { show: "copied", dib: Buffer.concat([head, px]).toString("base64") });
  const g = await given(ctx, { link: env.helper(), trail: {} }, "give:clip", HIS, "en"), r = await drawPicture({ link: env.helper(), myTurn: async () => true, elements: async () => { throw new Error("no names needed"); } }, { picture: g.picture, seconds: 5 });
  assert.ok(r.ok, r.why);
  assert.ok(scene.names.length > 3);
  const paper = await env.helper().request("sim.atelier", { across: 20, down: 5 }), [left, right] = [paper[2 * 20 + 5], paper[2 * 20 + 14]];
  assert.ok(left[0] > left[2] + 60 && right[2] > right[0] + 60, `${left} | ${right}`);
}));
test("the ways are buttons for a question that has others beside them", () => {
  assert.deepEqual(waysToGive(HIS, "en").map(b => [b.id, b.label, !!b.main]), [["give:find", `Find “${HIS}”`, true], ["give:clip", "From the clipboard", false], ["give:file", "Choose a file", false]]);
  assert.equal(waysToGive("", "zh-hans").length, 2);
});
