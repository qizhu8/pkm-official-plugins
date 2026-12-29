// The page itself: it changes only where something changed, never moves the focus, and keeps what is there while Teams is away.
import assert from "node:assert/strict";
import { test } from "node:test";
import { canShow, chats, chosen, drafts, openPages, sent, state, summaries } from "./support/page.mjs";

const skip = !canShow() && "needs PKM_REPO and PKM_PLAYWRIGHT";
/** `w.state` is what the plugin says; `calls` what the page asked. */
async function open(t, first, options) {
  const pages = await openPages(), w = { state: first, calls: [], answers: {} };
  t.after(() => pages.close());
  const p = await pages.page(async (method, args) => { w.calls.push([method, args]); if (w.answers[method]) return w.answers[method](args); return method === "chats" ? chats() : method === "models" ? { picked: "", used: "GPT-6 mini", inCredits: true, models: [{ id: "a/b", label: "GPT-6 mini (Copilot)" }] } : method === "find" ? { threads: [] } : method === "looked" || method === "seen" ? {} : w.state; }, options);
  t.after(() => assert.deepEqual(p.errors, []));
  Object.assign(w, p);
  /** Counts changes of the page from now on. */
  w.count = () => p.frame.evaluate(() => { window.muts = []; window.seer?.disconnect(); window.seer = new MutationObserver(l => window.muts.push(...l.map(m => `${m.type} ${(m.target.closest?.("[data-key]") ?? m.target.parentElement?.closest("[data-key]"))?.dataset.key ?? m.target.id ?? ""}`))); window.seer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true }); });
  w.muts = () => p.frame.evaluate(() => { window.muts.push(...window.seer.takeRecords().map(m => m.type)); return window.muts.splice(0); });
  /** The plugin says that something changed: until the page has asked, and has drawn what is different. */
  w.tell = () => p.frame.evaluate(async () => { const asked = window.asked; window.changed(); for (const end = Date.now() + 3000; window.asked === asked && Date.now() < end;) await new Promise(r => setTimeout(r, 5)); await new Promise(r => setTimeout(r, 25)); });
  return w;
}

test("a quiet Teams changes nothing on the page; a new message only its row", { skip, timeout: 60_000 }, async t => {
  const w = await open(t, state({ chosen, ...sent(), summaries: summaries() }), {});
  for (const tab of ["general", "auto", "summaries", "settings"]) {
    await w.frame.click(`#tab-${tab}`);
    await w.page.waitForTimeout(150);
    await w.count();
    // Two minutes of looks, and the memory goes up and down.
    for (let i = 0; i < 24; i++) { w.state = { ...w.state, memory: 0.7e9 + i * 1e6 }; await w.tell(); }
    assert.deepEqual(await w.muts(), [], tab);
  }
  await w.frame.click("#tab-auto");
  await w.page.waitForTimeout(150);
  await w.count();
  w.state = { ...w.state, chosen: w.state.chosen.map(c => c.id === "p" ? { ...c, fresh: 13 } : c) };
  await w.tell();
  const muts = (await w.muts()).filter(m => !/ updated$/.test(m));
  assert.ok(muts.length > 0 && muts.every(m => /sum:p/.test(m)), JSON.stringify(muts));
});

test("the focus stays where it is: in another frame, and with the caret in the middle of the instruction", { skip, timeout: 60_000 }, async t => {
  const w = await open(t, state({ chosen }), { at: "two" });
  await w.frame.click("#tab-auto");
  await w.frame.click('[data-key="more:p"]');
  const box = w.frame.locator('[data-key="instruction"]');
  await box.click();
  await box.press("Home");
  for (let i = 0; i < 4; i++) await box.press("ArrowRight");
  const caret = () => w.frame.evaluate(() => [document.activeElement.dataset.key, document.activeElement.selectionStart]);
  await box.pressSequentially("so ");
  const text = await box.inputValue(), at = await caret();
  w.state = { ...w.state, drafts: drafts(), ...sent(), chosen: chosen.map(c => ({ ...c, fresh: 5 })) };
  await w.tell();
  assert.deepEqual([await caret(), await box.inputValue()], [at, text], "typed text and caret");
  // Now the user writes elsewhere: activeElement of this frame is still the box.
  await w.page.click("#other");
  await w.page.keyboard.type("xy");
  w.state = { ...w.state, drafts: [], chosen: chosen.slice(0, 3) };
  await w.tell();
  await w.page.keyboard.type("z");
  assert.deepEqual([await w.page.inputValue("#other"), await w.page.evaluate(() => document.activeElement.id)], ["abcxyz", "other"]);
  const source = (await import("node:fs")).readFileSync(new URL("../ui/app.js", import.meta.url), "utf8");
  assert.deepEqual([(source.match(/\.focus\(|\.blur\(|scrollIntoView/g) ?? [])], [[".focus("]], "only for the arrow keys on the tabs");
});

test("an open choice, a search and an open line survive a break of Teams; nothing disappears", { skip, timeout: 60_000 }, async t => {
  const w = await open(t, state({ chosen }), {});
  await w.frame.click("#tab-auto");
  await w.frame.click('[data-key="add"]');
  await w.frame.waitForSelector('[data-key="r:x1"]');
  await w.frame.click('[data-key="more:p"]');
  await w.frame.fill('[data-key="search"]', "in");
  const rows = () => w.frame.$$eval('[data-key="adds"] li[data-key]', l => l.map(e => e.dataset.key));
  await w.page.waitForTimeout(700);
  assert.deepEqual((await rows()).sort(), ["r:x7", "r:x6", "r:x4"].filter(k => k !== "r:x4").sort());
  assert.equal((await rows())[0], "r:x7", "the beginning of a word before its middle");
  // The words of a section find all in it; one without a name or a time is there.
  await w.frame.fill('[data-key="search"]', "area one");
  await w.page.waitForTimeout(700);
  assert.deepEqual(await rows(), ["r:x2", "r:m", "r:x3", "r:x4"]);
  for (const phase of ["starting", "failed", "asleep", "on"]) {
    w.state = { ...w.state, phase, canList: phase === "on", nextLook: Date.now() + 60_000, every: 5 };
    await w.tell();
    assert.deepEqual([(await rows()).length, await w.frame.inputValue('[data-key="search"]'), await w.frame.locator('[data-key="instruction"]').count(), await w.frame.locator('[data-key="away"]').count()], [4, "area one", 1, phase === "starting" || phase === "failed" ? 1 : 0], phase);
    assert.equal(await w.frame.locator('[data-key="mode:x2"]').isDisabled(), false, "a mode can be chosen; it is done when Teams is back");
  }
  // Older than a year is behind a button, no time is not old.
  await w.frame.fill('[data-key="search"]', "");
  await w.page.waitForTimeout(100);
  assert.deepEqual([(await rows()).includes("r:x4"), (await rows()).includes("r:x9"), await w.frame.textContent('[data-key="old"]')], [true, false, "Older than a year (1)"]);
});

test("the list under the pointer keeps its order; new ones are counted", { skip, timeout: 60_000 }, async t => {
  const a = sent(), w = await open(t, state({ chosen, ...a }), {});
  await w.frame.click("#tab-auto");
  await w.frame.hover('[data-key="a:9"]');
  w.state = { ...w.state, sent: [{ ...a.sent[0], id: "10", at: Date.now(), name: "New" }, ...a.sent] };
  await w.tell();
  assert.deepEqual([await w.frame.locator('[data-key="a:10"]').count(), await w.frame.textContent('[data-key="answeredList:new"]')], [0, "1 new"]);
  await w.frame.hover("h2");
  await w.page.waitForTimeout(100);
  assert.equal(await w.frame.locator('[data-key="a:10"]').count(), 1);
});

test("a line's own button summarizes what is new; the result stands under it", { skip, timeout: 60_000 }, async t => {
  const w = await open(t, state({ chosen }), {});
  await w.frame.click("#tab-auto");
  assert.deepEqual([await w.frame.textContent('[data-key="sum:p"]'), await w.frame.locator('[data-key="sum:g"]').isDisabled(), await w.frame.getAttribute('[data-key="sum:g"]', "title")], [" Summarize 12", true, "Nothing new since you last read"]);
  assert.match(await w.frame.getAttribute('[data-key="sum:m"]', "aria-label"), /load the new messages/);
  w.answers.summarize = () => w.state = { ...w.state, summaries: summaries() };
  await w.frame.click('[data-key="sum:p"]');
  await w.frame.waitForSelector('[data-key="u:s1"]');
  assert.deepEqual(w.calls.find(c => c[0] === "summarize")[1], { id: "p", span: "new" });
  assert.match(await w.frame.textContent('[data-key="u:s1"]'), /Kim Falcon.*GPT-6 mini · 0\.38 credits · 12 messages/s);
  await w.frame.click('[data-key="close:s1"]');
  assert.equal(await w.frame.locator('[data-key="u:s1"]').count(), 0);
});

test("texts: the mode has one name, and nothing speaks of tokens for a Copilot model", { skip, timeout: 60_000 }, async t => {
  const w = await open(t, state({ chosen, drafts: drafts(), ...sent(), summaries: summaries() }), {});
  let all = "";
  for (const tab of ["general", "auto", "summaries", "settings"]) { await w.frame.click(`#tab-${tab}`); await w.page.waitForTimeout(150); all += await w.frame.textContent("#page"); }
  assert.match(all, /Answer by PKM/);
  assert.doesNotMatch(all, /by itself|token|tm\.|undefined|NaN|\{\w+\}/i);
});

test("signed in and starting: every tab says so, none looks empty or signed out; the chats come by themselves", { skip, timeout: 60_000 }, async t => {
  const w = await open(t, state({ phase: "starting", known: false, canList: false, signedIn: true, chosen: [] }), {});
  for (const tab of ["general", "auto", "summaries"]) {
    await w.frame.click(`#tab-${tab}`);
    const text = await w.frame.textContent("#page");
    assert.match(text, /You are signed in\. Teams is starting\./, tab);
    assert.doesNotMatch(text, /Not connected|Connect Teams|Nothing found|Choose chats|Sign in|Reading/, tab);
  }
  assert.equal(await w.frame.textContent("#chip"), "Starting");
  await w.frame.click("#tab-auto");
  assert.ok(!w.calls.some(c => c[0] === "chats"), "not asked for before they are there");
  w.state = { ...w.state, phase: "on", known: true, canList: true };
  await w.tell();
  await w.frame.waitForSelector('[data-key="r:x1"]');
});

test("the end of an automatic answer is seen, only a click moves it; what the update changed stands there until it was read", { skip, timeout: 60_000 }, async t => {
  const until = Date.now() + 2 * 86_400_000, kim = { ...chosen[0], until }, w = await open(t, state({ chosen: [kim], notice: { told: true, ends: true } }), {});
  await w.frame.click("#tab-auto");
  const notice = await w.frame.textContent('[data-key="notice"]');
  assert.match(notice, /always tells you when it answered for you\. This can no longer be switched off\..*Kim Falcon.*until \w+, \w+ \d+/s);
  w.answers.noted = () => w.state = { ...w.state, notice: { told: false, ends: false } };
  await w.frame.click('[data-key="noted"]');
  await w.frame.waitForSelector('[data-key="notice"]', { state: "detached" });
  await w.frame.click('[data-key="more:p"]');
  w.answers.extend = ({ days }) => w.state = { ...w.state, chosen: [{ ...kim, until: Date.now() + days * 86_400_000 }] };
  await w.frame.selectOption(`[data-key="until:${until}"]`, "7");
  await w.frame.waitForSelector(`[data-key="until:${until}"]`, { state: "detached" });
  assert.deepEqual(w.calls.filter(c => c[0] === "extend").map(c => c[1]), [{ id: "p", days: 7 }]);
  // Over: a draft now, and one button.
  w.state = { ...w.state, chosen: [{ ...kim, mode: "draft", ended: true, until: Date.now() - 1000 }] };
  await w.tell();
  assert.deepEqual([await w.frame.inputValue('[data-key="mode:p"]'), await w.frame.textContent('[data-key="extend:p"]')], ["draft", "Answer for 3 more days"]);
  await w.frame.click("#tab-settings");
  assert.deepEqual(await w.frame.$$eval('[data-key="tell"] option', l => l.map(o => o.value)), ["now", "hour", "day"], "there is no \u201cnever\u201d");
});

test("a section: one rule for its chats, never automatic answers; a chat can go its own way and back", { skip, timeout: 60_000 }, async t => {
  const w = await open(t, state({ chosen: [{ ...chosen[1], id: "x2", name: "Metrics", mode: "draft", section: "s" }, { ...chosen[1], id: "m", name: "Budget review", ruled: true }], sections: [{ id: "s", name: "Area one", pinned: false, mode: "draft", n: 4, off: [], left: 0 }] }), {});
  const options = key => w.frame.$$eval(`[data-key="${key}"] option`, l => l.map(o => o.value));
  await w.frame.click("#tab-auto");
  assert.deepEqual([await options("rule:s"), await w.frame.inputValue('[data-key="rule:s"]')], [["off", "tell", "draft"], "draft"]);
  assert.equal(await w.frame.locator('[data-key="c:x2"]').count(), 0, "under its section");
  await w.frame.click('[data-key="moreSec:s"]');
  assert.deepEqual([await w.frame.inputValue('[data-key="mode:x2"]'), await options("mode:m")], ["section", ["section", "off", "tell", "draft", "auto"]]);
  await w.frame.selectOption('[data-key="mode:m"]', "section");
  await w.frame.selectOption('[data-key="rule:s"]', "tell");
  await w.page.waitForTimeout(50);
  assert.deepEqual(w.calls.filter(c => ["listen", "section"].includes(c[0])), [["listen", { id: "m", mode: "section" }], ["section", { id: "s", mode: "tell" }]]);
});
