// The page in a wide and a narrow pane, in both languages: what it says about where PKM speaks, nothing is cut off.
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { needsBrowser, openView, overflow } from "../../../test-support/view.mjs";

const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../ui");
const settings = { on: true, silent: false, needs: true, done: true, others: true, machines: true, quiet: { from: "22:00", to: "08:00" }, speed: 1, volume: 1, voice: "auto", where: "auto", chats: [{ id: "c1", title: "Weekly report of the retrieval research with a rather long title" }] };
const listening = { active: null, last: null, listen: { installed: false, available: true, megabytes: 190 } };
const STATES = {
  server: { settings, now: null, problem: null, needsClick: false, here: null, local: { installed: false, available: true, megabytes: 149 }, machines: [], sources: [{ id: "plugin:pkm.teams", label: "pkm.teams", state: "allowed" }, { id: "mcp:external", label: "external", state: "pending" }], call: listening, quietNow: false, microphone: "unknown", firstSoundMs: null },
  linked: { settings, now: { id: "v", text: "语气研究问：目标对吗？", kind: "announcement", index: 0, total: 1, paused: false, where: "machine:DESKTOP" }, problem: null, needsClick: false, here: null, local: { installed: true, available: true, megabytes: 149 }, machines: [{ hostId: "pc", alias: "DESKTOP", os: "win32", online: true }], sources: [], call: listening, quietNow: false, microphone: "unknown", firstSoundMs: 300 },
  windows: { settings: { ...settings, silent: true, chats: [] }, now: null, problem: null, needsClick: false, here: { voices: [{ name: "Huihui", langs: ["zh-CN"] }], problem: null }, local: { installed: false, available: true, megabytes: 146 }, machines: [], sources: [], call: listening, quietNow: false, microphone: "known", firstSoundMs: 700 },
};
async function shots(page, name, width, height = 1500) {
  if (!process.env.PKM_UI_SHOTS) return;
  await page.setViewportSize({ width, height });
  for (const kind of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: kind });
    // Colours of VS Code's Light Modern and Dark Modern.
    const [bg, fg, line, input, muted, button] = kind === "dark" ? ["#1f1f1f", "#cccccc", "#3c3c3c", "#313131", "#9d9d9d", "#313131"] : ["#ffffff", "#3b3b3b", "#cecece", "#ffffff", "#717171", "#e5e5e5"];
    const vars = Object.fromEntries(Object.entries({ [bg]: ["editor-background", "sideBar-background", "panel-background"], [fg]: ["foreground", "editor-foreground", "input-foreground", "dropdown-foreground", "button-secondaryForeground"], [line]: ["panel-border", "widget-border", "input-border", "dropdown-border"], [muted]: ["descriptionForeground"] }).flatMap(([c, names]) => names.map(n => [`--vscode-${n}`, c])).concat([["--vscode-input-background", input], ["--vscode-dropdown-background", input], ["--vscode-button-secondaryBackground", button], ["--vscode-editorWidget-background", kind === "dark" ? "#202020" : "#f8f8f8"]]));
    await page.evaluate(([k, v]) => window.postMessage({ type: "pkm.theme", kind: `vscode-${k}`, vars: v }, "*"), [kind, vars]);
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(process.env.PKM_UI_SHOTS, `${name}-${kind}.png`), fullPage: true });
  }
}
for (const [name, state, locale, width, where] of [["server", STATES.server, "en-US", 900, /open PKM window on your computer/], ["linked", STATES.linked, "zh-CN", 340, /在 DESKTOP 上说话/], ["windows", STATES.windows, "en-US", 340, /on this computer, also when no window is open/], ["off", { ...STATES.windows, settings: { ...settings, on: false } }, "zh-CN", 900, /在这台电脑上说话/]])
  test(`the page: ${name}, ${width} px`, { skip: needsBrowser }, async t => {
    const calls = [], page = await openView(t, ui, { width, locale, capability: (_c, method, args) => { calls.push([method, args]); return method === "chats" ? { chats: [{ id: "c1", title: "x" }, { id: "c2", title: "Diary" }] } : state; } });
    await page.waitForFunction(() => document.getElementById("where").textContent);
    assert.match(await page.locator("#where").innerText(), where);
    assert.equal(await overflow(page), 0);
    assert.equal(await page.locator("#machinesRow").isVisible(), !!state.here);
    if (name === "server") {
      await page.locator("#addChat").selectOption("c2");
      await page.locator("#needs").click();
      assert.deepEqual(calls.filter(c => c[0] === "set").map(c => c[1]), [{ chat: { id: "c2", title: "Diary", on: true } }, { needs: false }]);
    }
    await shots(page, name, width);
  });

const partners = { chats: [{ id: "c1", title: "Weekly report of the retrieval research with a rather long title" }], rooms: [{ id: "r1", name: "Design", members: [{ name: "Bob", agent: false }, { name: "Ada", agent: true }] }] };
for (const [width, locale] of [[900, "en-US"], [340, "zh-CN"]])
  test(`Talk, ${width} px: whom to call, and who answers aloud in a room; the address when PKM cannot open the browser`, { skip: needsBrowser }, async t => {
    const calls = [], page = await openView(t, ui, { width, locale, file: "talk.html", capability: (_c, method, args) => { calls.push([method, args]); return method === "call.partners" ? partners : method === "call.open" ? { url: "http://127.0.0.1:47880/#c=abc" } : { active: null, last: { name: "Diary", seconds: 75, usage: { input: 1200, output: 34 } }, listen: listening.listen }; } });
    await page.locator("#last", { hasText: "1:15" }).waitFor();
    assert.equal(await page.locator("#memberRow").isVisible(), false);
    await page.locator("#who").selectOption("room:r1");
    assert.equal(await page.locator("#member").inputValue(), "Ada", "an agent answers, not a person");
    await page.locator("#open").click();
    await page.locator("#link", { hasText: "47880" }).waitFor();
    const { look, ...asked } = calls.find(c => c[0] === "call.open")[1];
    assert.deepEqual([asked.target, look.kind], [{ kind: "room", id: "r1", member: "Ada" }, "vscode-dark"]);
    assert.equal(await overflow(page), 0);
    await shots(page, `talk-${width}`, width, 640);
  });
