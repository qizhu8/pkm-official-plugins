// Tools › Desktop Control in Chromium: the shell around the page is a stand-in that answers its calls.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { known } from "../../dist/index.js";

const { chromium } = await import(process.env.PKM_PLAYWRIGHT ?? createRequire(import.meta.url).resolve("playwright"));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), ui = path.join(root, "ui");
export { root };
export const TABLE = { seed: 48213, drawings: [{ name: "basic", strokes: 4, arrived: 4, points: 532, lost: 0, largest: 0.4, mean: 0.02, seconds: 0.6 }, { name: "signature", strokes: 5, arrived: 5, points: 777, lost: 0, largest: 0, mean: 0, seconds: 2.1 }], at: 1798600000000, seconds: 96.4, done: true, pace: { pointUs: 500, characterUs: 0 }, long: { points: 10000, lost: 0, whole: true, seconds: 5.2 }, slow: { perSecond: 240 },
  text: { characters: 10000, wrong: 0, perSecond: 4200, tongues: [{ name: "en", right: 170, of: 170 }, { name: "th", right: 160, of: 161, at: 512, wanted: "น้ำใจ", got: "นำใจ" }, { name: "emoji", right: 90, of: 90 }], caps: { on: true, wrong: 0, of: 500, bad: [] }, method: { on: false, wrong: 0, of: 500, bad: [] } }, kinds: { of: 14, wrong: ["wheel sideways", "a key that repeats", "a shortcut with Ctrl and Shift"], taken: ["CTRL+SHIFT+F9"] }, across: { of: 400, lost: 0, whole: true }, dies: { wasDown: true, isDown: false }, pops: { ok: true, limit: 24, frame: 17, screen: false, small: 6, speed: 1600, hit: 48, of: 60, beside: 0, late: 7, see: 24, find: 2, click: 3, whole: 29 }, packet: { ok: true, opened: 3, of: 3, messages: 11, wrong: 0, click: 31, open: 28 },
  stop: { mouse: { tried: true, noticed: 9, ms: 12, doubtful: 6, down: [] }, esc: { tried: false } }, screens: [{ number: 1, scale: 1.5, hits: { of: 40, within1: 40 }, lost: 0, of: 1000 }, { number: 2, scale: 1, hits: { of: 40, within1: 38 }, lost: 3, of: 1000 }],
  quiet: [{ way: "pen", works: true, movesPointer: false, takesFocus: true }, { way: "touch", works: true, movesPointer: true, takesFocus: false }, { way: "messages", works: true, movesPointer: false }, { way: "element", works: true, movesPointer: false }, { way: "field", works: false }],
  fingers: { best: 10, rows: [{ n: 1, whole: 1, down: 0, rate: 120, takesFocus: false }, { n: 2, whole: 2, down: 0, rate: 240, takesFocus: false }, { n: 5, whole: 5, down: 0, rate: 610, takesFocus: true }, { n: 10, whole: 9, down: 0, rate: 1180, takesFocus: false }], stop: { stopped: true, down: 0, part: 0.3 } } };
export const ITEMS = Object.fromEntries([["screens", { ok: false }], ["across", { ok: true }], ["text", { ok: true, value: 4200, best: 4200 }], ["clicks", { ok: false }], ["basic", { ok: true, value: 0.6, best: 0.4, shot: true }], ["signature", { ok: true, value: 2.1, best: 2.1, shot: true }], ["slow", { ok: true, value: 240, best: 283 }], ["quiet", { ok: true }], ["fingers", { ok: true, value: 10, best: 10 }], ["stop", { ok: false }], ["solids", { ok: true, value: 5.5, best: 5.1, shot: true }], ["still", { ok: true, value: 12.9, best: 9.4, shot: true }], ["pops", { ok: true, value: 24, best: 24 }], ["packet", { ok: true, value: 59, best: 41 }]].map(([id, one]) => [id, { seconds: 4, ...one }]));
const ALL = Object.keys(ITEMS), AT = 1798654800000, only = (...ids) => Object.fromEntries(ids.map(id => [id, { ...ITEMS[id], ok: true }]));
export const RUNS = [{ id: "r5", at: AT, helper: "x", asked: ALL, done: true, seed: 48213, items: ITEMS }, { id: "r4", at: AT - 4e6, helper: "x", asked: ["still"], done: true, seed: 701, items: only("still") }, { id: "r3", at: AT - 9e7, helper: "x", asked: ALL, done: true, seed: 311, items: only(...ALL) },
  { id: "r2", at: AT - 9.4e7, helper: "x", asked: ALL, done: false, why: "stopped", seed: 90, items: only("screens", "across", "text") }, { id: "r1", at: AT - 2e8, helper: "x", asked: ALL.slice(0, 9), done: true, seed: 12, items: only(...ALL.slice(0, 9)) }];
Object.assign(TABLE, { at: AT, items: Object.fromEntries(ALL.map(id => [id, { ...ITEMS[id], at: AT, run: "r5" }])) });
TABLE.drawings.push({ name: "solids", strokes: 135, arrived: 135, points: 2755, lost: 0, largest: 0.5, mean: 0.02, seconds: 5.5 }, { name: "still", way: "sketch", bright: 86, lines: 78, strokes: 910, seconds: 12.9, planned: 100, ok: true });
export const JOBS = [{ name: "lists", title: "Parcel <b>lists</b>", steps: [{ purpose: "Open the list of the depot", ways: 1 }, { purpose: "Give it the file", holds: "Lines read: 250", ways: 2 }] }, { name: "rooms", title: "Rooms", steps: [{ purpose: "Fill in the request", ways: 1 }] }];
const task = (id, goal, state, more = {}) => ({ id, goal, state, createdAt: 1798600000000, steps: [], ...more });
export const PAST = [task("p1", "Send the three invoices to <i>someone@example.com</i>", "done", { result: { status: "done", summary: "All three invoices are sent." }, steps: [{ n: 1, intent: "Open the mail" }, { n: 2, intent: "Attach the files" }] }),
  task("p2", "Parcel lists", "done", { job: { title: "Parcel lists", items: [{ state: "done" }, { state: "check" }] } }), task("p3", "Tidy the desktop", "failed", { reason: "the folder is not there" }), task("p4", "d", "stopped"), task("p5", "e", "denied"), task("p6", "f", "done")];
/** VS Code's own light colours. */
const LIGHT = { "--vscode-editor-background": "#ffffff", "--vscode-editorWidget-background": "#f8f8f8", "--vscode-foreground": "#3b3b3b", "--vscode-editor-foreground": "#3b3b3b", "--vscode-sideBar-background": "#f8f8f8", "--vscode-panel-border": "#e5e5e5", "--vscode-widget-border": "#e5e5e5", "--vscode-descriptionForeground": "#6b6b6b", "--vscode-focusBorder": "#005fb8", "--vscode-textLink-foreground": "#005fb8", "--vscode-button-background": "#005fb8", "--vscode-button-foreground": "#ffffff", "--vscode-button-secondaryBackground": "#e5e5e5", "--vscode-button-secondaryForeground": "#3b3b3b", "--vscode-input-background": "#ffffff", "--vscode-input-foreground": "#3b3b3b", "--vscode-input-border": "#cecece", "--vscode-list-hoverBackground": "#f2f2f2", "--vscode-list-activeSelectionBackground": "#e8e8e8", "--vscode-list-activeSelectionForeground": "#000000", "--vscode-badge-background": "#cccccc", "--vscode-badge-foreground": "#3b3b3b", "--vscode-charts-green": "#388a34", "--vscode-testing-iconPassed": "#388a34", "--vscode-errorForeground": "#c72e0f", "--vscode-editorWarning-foreground": "#bf8803" };
const SHELL = (lang, width, tall, dark) => `<!doctype html><meta charset="utf-8"><body style="margin:0"><iframe id="v" src="/ui/index.html" style="width:${width}px;height:${tall}px;border:0"></iframe><script>
  let jobs = ${JSON.stringify(JOBS)};
  window.calls = []; window.opened = []; window.copied = []; window.decided = [];
  window.page = { possible: true, windows: [] }; window.tasks = []; window.hands = { possible: true, budget: { screens: 10, text: 15, still: 30, clicks: 3 }, running: null, failed: null, table: ${JSON.stringify(TABLE)}, runs: ${JSON.stringify(RUNS)} }; window.refuse = null;
  addEventListener("message", e => { const m = e.data;
    if (m?.type === "pkm.approval.decide") decided.push([m.id, m.decision]);
    if (m?.type === "pkm.open") opened.push([m.route, m.surface]);
    if (m?.type !== "pkm.call") return;
    const text = JSON.stringify(m), args = m.args?.params ?? m.args?.args ?? m.args; let value = {}, error = null;
    const is = name => text.includes('"' + name + '"');
    if (/"programs\\.\\w+"/.test(text) && window.programs) { try { value = programs(/"(programs\\.\\w+)"/.exec(text)[1], args); calls.push(m); } catch (e) { error = e.message; } } else
    if (window.answers && Object.keys(answers).some(is)) { try { value = answers[Object.keys(answers).find(is)](args); calls.push(m); } catch (e) { error = e.message; } } else
    if (is("learn.get") && window.learned) value = learned; else if (is("learn.start") && window.started) { calls.push(m); value = started; } else
    if (is("pkm.desktop.record") && window.record) { try { value = record(m.args?.method ?? m.method, args); } catch (e) { error = e.message; } } else
    if (m.op === "copy" || m.kind === "copy" || m.action === "copy" || typeof (args?.text ?? m.text) === "string") { copied.push(args?.text ?? m.text); value = { copied: true }; } else if (is("hands.get")) value = hands; else if (is("picture.recipe")) value = { name: "draw_picture_in_program" }; else if (is("hands.run")) { const id = /"id":"(r\\d)"/.exec(text)[1], run = hands.runs.find(r => r.id === id); value = { ...run, table: hands.table }; } else if (is("hands.picture")) { const id = /"test":"(\\w+)"/.exec(text)[1]; value = { data: (window.shots ?? {})[id] ?? window.jpeg ?? "" }; } else if (is("hands.forget")) { calls.push(m); window.had = hands.runs; hands.runs = hands.runs.filter(r => !text.includes('"' + r.id + '"')); value = { ms: 10000 }; } else if (is("hands.back")) { calls.push(m); hands.runs = window.had; value = {}; } else if (is("page")) value = page; else if (is("tasks.list")) value = { tasks, line: window.line ?? [], held: window.held === true }; else if (is("seen.runs")) value = { runs: window.runs ?? [], bytes: (window.runs ?? []).reduce((n, r) => n + r.bytes, 0) }; else if (is("manuals.list")) value = { manuals: window.manuals ?? [] }; else if (is("manuals.page")) value = window.manual1; else if (is("programs.icon") && window.icons) value = { data: icons[/"id":"(i\\d+)"/.exec(text)?.[1]] ?? null }; else if (is("programs.find") && window.found) value = { programs: found }; else if (is("known.list")) value = { ...(window.dock ? { dock } : {}), trees: window.trees ?? [], attempts: window.tries ?? [] }; else if (is("tried.get")) { const id = /"id":"((?:learn|task):[^"]+)"/.exec(text)[1]; value = window.runsOf?.[id]; if (!value) error = "no such run"; } else if (is("tried.copy")) value = { text: "all of it" }; else if (is("tried.delete")) { calls.push(m); window.had = window.tries; window.tries = (window.tries ?? []).filter(a => !text.includes(a.id)); value = { undo: "u1", ms: 10000 }; } else if (is("tried.undo")) { calls.push(m); window.tries = window.had; value = {}; }
    else if (is("seen.list")) value = window.looks; else if (is("seen.delete")) { calls.push(m); const ids = /"tasks":(\\[[^\\]]*\\])/.exec(text); window.was = window.runs; if (ids) window.runs = window.runs.filter(r => !JSON.parse(ids[1]).includes(r.task)); value = { undo: "u1", ms: 10000 }; } else if (is("seen.undo")) { calls.push(m); window.runs = window.was; value = {}; } else if (is("seen.picture")) value = { data: window.jpeg }; else if (is("seen.page")) { calls.push(m); value = { name: "run.html", html: "<p>all of it</p>" }; } else if (is("ways.list")) value = { jobs }; else if (is("learn.get")) value = window.learn ?? { possible: false }; else if (is("learn.copy")) value = { text: "all of it" };
    else { calls.push(m); if (is("ways.forget")) { const n = /"name":"(lists|rooms)"/.exec(text)?.[1]; jobs = n ? jobs.filter(j => j.name !== n) : []; } if (refuse) error = refuse; }
    e.source.postMessage({ type: "pkm.reply", id: m.id, ok: !error, value, result: value, error: error ?? undefined }, "*"); });
  window.event = topic => v.contentWindow.postMessage({ type: "pkm.event", topic, event: { topic }, payload: {} }, "*");
  v.onload = () => v.contentWindow.postMessage({ type: "pkm.theme", kind: ${dark ? '"vscode-dark"' : '"vscode-light"'}, vars: ${JSON.stringify(dark ? {} : LIGHT)}, locale: ${JSON.stringify(lang)} }, "*");
</script>`;

/** `before`: what is there when the page opens. */
export async function shown(t, { lang = "en", width = 760, before = "", tall = 1160, dark = false } = {}) {
  const server = http.createServer((q, r) => {
    const url = new URL(q.url, "http://x");
    if (!url.pathname.startsWith("/ui/")) { r.setHeader("content-type", "text/html"); r.end(SHELL(lang, width, tall, dark).replace("  addEventListener", `${before}\n  addEventListener`)); return; }
    const file = path.join(ui, url.pathname.slice(4));
    r.setHeader("content-type", { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".ttf": "font/ttf" }[path.extname(file)] ?? "application/octet-stream");
    if (!fs.existsSync(file)) { r.statusCode = 404; r.end(); return; }
    r.end(fs.readFileSync(file));
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: width + 10, height: tall + 10 } }), errors = [];
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); });
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const view = page.frameLocator("#v");
  await view.locator("#parts").waitFor({ state: "attached" });
  await page.waitForTimeout(150);
  const picture = async name => { if (process.env.PKM_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.PKM_SCREENSHOTS, `${name}-${lang}-${width}.png`) }); };
  const fits = async () => assert.deepEqual(await view.locator("body").evaluate(b => [...b.querySelectorAll("*")].filter(e => !e.closest(".pkm-nav, .dc-dock") && e.getBoundingClientRect().right > innerWidth + 1 && getComputedStyle(e).display !== "none").map(e => e.id || e.className)), [], "nothing is cut off");
  const tab = name => view.locator(`#parts [data-value="${name}"]`).click();
  /** One entry of the list at the side, the same for every tab; on a narrow page behind its button. "now": the tab once more, away from what is open. */
  const beside = async key => {
    if (key === "now") return view.locator('#parts [aria-selected="true"]').click();
    const which = /^(job:|sheets|mspaint)/.test(key) ? "programs" : "attempts";
    if (!await view.locator("#known-pages").isVisible()) await view.locator(".pkm-divider > button").click();
    await view.locator(`#known-pages [data-value="${which}"]`).click();
    await view.locator(`#known-list [data-key="${key}"], #known-list [data-key="task:${key}"], #known-list [data-key="room:${key}"]`).first().click();
  };
  return { page, view, errors, picture, fits, set: code => page.evaluate(code), tab, beside, calls: async (re, n = 0) => { if (n) await page.waitForFunction(([re, n]) => window.calls.filter(c => new RegExp(re).test(JSON.stringify(c))).length >= n, [re, n]); return page.evaluate(re => window.calls.map(c => JSON.stringify(c)).filter(c => new RegExp(re).test(c)), re); } };
}
/** With real end pictures of drawings when a folder of them is named, for the pictures of this page. */
export const SHOTS = process.env.PKM_SHOTS ? `window.shots = ${JSON.stringify(Object.fromEntries(["basic", "signature", "solids", "still"].map(id => [id, fs.readFileSync(path.join(process.env.PKM_SHOTS, `${id}.jpg`)).toString("base64")])))};` : 'window.jpeg = "/9j/";';
export const set = (e, code) => e.page.evaluate(code);

export const MANUALS = [{ app: "sheets", title: "Sheets", version: "16.2.1.0", at: 1798600000000, about: "Tables with formulas and charts.", described: 4, proven: 2, of: 5, cautions: [{ kind: "loses", text: "Sorting one column alone mixes up the rows <b>for good</b>" }, { kind: "asks", text: "Closing asks whether to save" }],
  entries: [{ id: "sort", title: "Sort a table", area: "Data", at: 1, state: "proven", proven: { at: 1798600000000, version: "16.2.1.0" } }, { id: "filter", title: "Show only some rows", area: "Data", at: 1, state: "again", proven: { at: 1790000000000, version: "16.0.1.0" } }, { id: "chart", title: "Make a chart from the marked cells", area: "Charts", at: 1, state: "described" }, { id: "colour", title: "Change the colour of a line", area: "Charts", at: 1, state: "new" }, { id: "save-as", title: "Save as PDF", area: "", at: 1, state: "proven", proven: { at: 1798600000000 } }, { id: "how-it-behaves", title: "How it behaves", area: "", at: 1, state: "described", facts: "behaves" }] },
  { app: "viewer", at: 1, described: 0, proven: 0, of: 0, cautions: [], entries: [{ id: "buttons", title: "Buttons", area: "", at: 1, state: "described", facts: "buttons" }] }];
export const PAGE = { id: "sort", title: "Sort a table", area: "Data", how: "Click any cell of the table.\nData > Sort, choose the column, OK.", cautions: [{ kind: "final", text: "after saving the old order is gone" }], unknown: ["whether it keeps merged cells"], from: "task", state: "proven", proof: { at: 1798600000000, version: "16.2.1.0", saw: "the first row: Anna" }, buttons: [{ name: "Sort", does: { what: "dialog", title: "Sort", back: "Esc" } }] };
/** The same programs as the page gets them: made by the plugin's own code. */
export const TREES = MANUALS.map(m => ({ ...known.knownTree(m.app, m.title ?? m.app, null, m), tried: 0, learned: 0, at: m.at, app: m.app, version: m.version, names: [], mine: false, told: true }));
