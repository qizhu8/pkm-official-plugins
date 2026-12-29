// The settings page in a real browser, with the UI kit of a PKM checkout and a plugin that the test plays (`fake(method, args)`).
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../ui"), TYPE = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html; charset=utf-8", ".ttf": "font/ttf", ".woff2": "font/woff2" };
export const canShow = () => process.env.PKM_REPO && process.env.PKM_PLAYWRIGHT && fs.existsSync(process.env.PKM_PLAYWRIGHT);

export async function openPages() {
  const kit = path.join(process.env.PKM_REPO, "framework/ui-kit"), vendor = path.join(process.env.PKM_REPO, "framework/ui-shell/vendor"), { chromium } = await import(pathToFileURL(process.env.PKM_PLAYWRIGHT));
  const server = http.createServer((q, r) => {
    const p = decodeURIComponent(new URL(q.url, "http://x").pathname);
    if (p === "/two") { r.setHeader("content-type", TYPE[".html"]); return r.end('<textarea id="other">abc</textarea><iframe id="view" src="/index.html" style="width:900px;height:900px"></iframe>'); }
    let f = p.startsWith("/pkm-ui/") ? path.join(kit, p.slice(8)) : path.join(ui, p === "/" ? "index.html" : p);
    if (!fs.existsSync(f) && p.startsWith("/pkm-ui/")) f = [path.join(vendor, "pkm-ui", p.slice(8)), path.join(vendor, "codicons", path.basename(p))].find(x => fs.existsSync(x)) ?? f;
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
    r.setHeader("content-type", TYPE[path.extname(f)] ?? "application/octet-stream");
    // The kit talks to the shell; here to the test.
    r.end(f.endsWith("app.js") ? String(fs.readFileSync(f)).replace('PKM.capability("pkm.teams", method, args)', "window.fake(method, args).finally(() => { if (method === \"state\") window.asked = (window.asked ?? 0) + 1; })").replace('PKM.events(["teams.*"], ', "(window.changed = ").replace("PKM.onShow(back);", "window.back = back;") : fs.readFileSync(f));
  }).listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const browser = await chromium.launch();
  return {
    async page(fake, { width = 1000, height = 900, dark = false, lang = "en", at = "" } = {}) {
      const context = await browser.newContext({ viewport: { width, height }, colorScheme: dark ? "dark" : "light" }), page = await context.newPage(), errors = [];
      page.on("pageerror", e => errors.push(e.message));
      page.setDefaultTimeout(5000);
      await page.exposeFunction("fake", fake);
      await page.goto(`http://127.0.0.1:${server.address().port}/${at}`);
      const frame = at === "two" ? page.frame({ url: /index\.html/ }) : page;
      await frame.waitForSelector("#tabs button");
      if (lang !== "en" || dark !== undefined) await frame.evaluate(([l, d]) => { document.documentElement.lang = l; if (!d) { document.body.className = "vscode-light"; const v = { foreground: "#3b3b3b", descriptionForeground: "#6b6b6b", "editor-background": "#ffffff", "sideBar-background": "#f8f8f8", "panel-background": "#f8f8f8", "panel-border": "#d4d4d4", "widget-border": "#d4d4d4", "textLink-foreground": "#005fb8", "input-background": "#ffffff", "input-foreground": "#3b3b3b", "input-border": "#cecece", "button-background": "#005fb8", "button-foreground": "#ffffff", "button-secondaryBackground": "#e5e5e5", "button-secondaryForeground": "#3b3b3b", "list-hoverBackground": "#f2f2f2", "dropdown-background": "#ffffff", "editorWidget-background": "#f8f8f8" }; for (const [k, x] of Object.entries(v)) document.documentElement.style.setProperty(`--vscode-${k}`, x); } PKM.i18n.setLocale(l); }, [lang, dark]);
      await page.waitForTimeout(150);
      return { page, frame, errors, close: () => context.close() };
    },
    close: async () => { await browser.close(); server.close(); },
  };
}

const HOUR = 3_600_000, auto = { instruction: "Say briefly that I got the message and will answer later.", folders: ["Work"], sign: "— PKM, automatic answer", waitSec: 60, perHour: 5 };
export const chosen = [
  { id: "p", name: "Kim Falcon", kind: "person", thread: false, mode: "auto", until: Date.now() + 2.4 * 86_400_000, mention: false, all: false, scope: "all", auto, fresh: 12, unloaded: false },
  { id: "g", name: "Design weekly with a rather long name that does not fit on a narrow page", kind: "group", thread: false, mode: "tell", mention: true, all: false, scope: "all", fresh: 0, unloaded: false },
  { id: "19:c@thread.tacv2", name: "Orion › Launch", kind: "channel", thread: false, mode: "draft", mention: true, all: false, scope: "mine", fresh: 3, unloaded: false },
  { id: "19:c@thread.tacv2;messageid=5", name: "Orion › Launch › Who has the plan for May?", kind: "channel", thread: true, mode: "tell", mention: false, all: false, scope: "mine", fresh: 1, unloaded: false },
  { id: "m", name: "Budget review", kind: "meeting", thread: false, mode: "tell", mention: true, all: false, scope: "all", fresh: null, unloaded: true },
  { id: "q", name: "陈晓", kind: "person", thread: false, mode: "tell", mention: false, all: false, scope: "all", fresh: 0, unloaded: false }];
export function state(more = {}) {
  const now = Date.now();
  return { browser: "ok", phase: "on", why: "", denied: false, account: "Sam Lee · sam@contoso.example", own: [], open: false, uses: "Microsoft Teams", canCheck: true, canList: true, known: true, allowedAt: now - 90 * HOUR, listMs: 2000, memory: 0.78e9, needed: null, others: false, canWrite: true,
    write: "allowed", writeSince: now - 20 * HOUR, test: null, wait: 0, measured: false, every: 0, rare: false, nextLook: null, loading: "", details: "", unrestored: [], signedIn: true, notice: { told: false, ends: false }, sections: [], pictures: false, chosen: chosen.slice(0, 1), heard: [], ownChat: true, ownAsking: false, ownThere: false, ownOther: "", ownLast: null, drafts: [], drafting: false, draftFailed: null,
    sent: [], missed: [], tell: "now", agreed: true, stopped: false, quiet: ["22:00", "07:00"], summaries: [], summing: [], sumFailed: null, daily: "", usage: { tokens: 0, tokenLimit: 100000, credits: 1.42, creditLimit: 20, inCredits: true, full: false }, ...more };
}
export const used = { tokens: 640, about: false, model: "GPT-6 mini", credits: 0.38 };
export const chats = () => {
  const now = Date.now(), c = (id, name, kind, h, more = {}) => ({ id, name, kind, at: h ? now - h * HOUR : 0, unread: false, ...more });
  return { total: 9, threads: [{ id: "19:c@thread.tacv2;messageid=6", title: "Lunch menu", name: "Orion › Launch › Lunch menu", at: now - 9 * HOUR }], groups: [{ id: "f", name: "Favorites", pinned: true, ids: ["x1", "19:c@thread.tacv2"] }, { id: "s", name: "Area one", pinned: false, ids: ["x2", "m", "x3", "x4"] }],
    chats: [c("x1", "Alex Chen", "person", 1, { unread: true }), c("x2", "Metrics", "group", 5), c("x3", "Execution", "meeting", 0, { unread: true, count: 4 }), c("x4", "", "meeting", 0), c("m", "Budget review", "meeting", 30), c("x5", "Lunch", "group", 60), c("x6", "Main Things", "group", 70), c("x7", "In review", "group", 90), c("19:c@thread.tacv2", "Orion › Launch", "channel", 2), c("x8", "Orion › General", "channel", 100), c("x9", "Very old", "person", 9500), c("p", "Kim Falcon", "person", 3)] };
};
export const drafts = () => { const now = Date.now(); return [
  { id: "1", name: "Kim Falcon", kind: "person", who: "Kim Falcon", q: "Did you get my mail about the icons?", text: "Got it, thanks! I will answer later.\n— PKM, automatic answer", at: now, state: "due", due: now + 42_000, asked: null, said: "covered by the instruction", part: null, ...used },
  { id: "2", name: "Orion › Launch", kind: "channel", who: "Ada", q: "Sam, who has the plan?", text: "The plan is with Ada. Shall I ask her for the dates?", at: now - HOUR / 6, state: "ready", due: null, asked: null, part: null, ...used },
  { id: "3", name: "Kim Falcon", kind: "person", who: "Kim Falcon", q: "Can you approve the budget?", text: "I will look at the budget [when?].", at: now - HOUR, state: "ready", due: null, part: null, asked: { en: "it is about a decision, money or access", "zh-hans": "涉及决定、金钱或权限" }, said: "asks for an approval", notes: ["Work › Budget"], ...used }]; };
export const sent = () => { const now = Date.now(); return { sent: [{ id: "9", name: "Kim Falcon", by: "auto", who: "Kim Falcon", q: "Are you there?", at: now - 2 * HOUR, text: "Got it, thanks!\n— PKM, automatic answer", said: "covered", link: "https://teams.microsoft.com/l/x", notes: [], ...used }, { id: "8", name: "Orion › Launch", by: "you", who: "Ada", q: "When is it done?", at: now - 3 * HOUR, text: "Tomorrow.", said: "", link: "https://teams.microsoft.com/l/x", notes: [], ...used }],
  missed: [{ name: "Budget review", kind: "meeting", at: now - HOUR, basis: 1, who: "Bo", q: "Sam, is this right?", state: "failed", why: "changed", part: { en: "the message box was not there", "zh-hans": "没有找到输入框" }, link: "https://teams.microsoft.com/l/x" }] }; };
export const summaries = () => { const now = Date.now(), p = (kind, text, who, h) => ({ kind, text, who, at: now - h * HOUR, link: "https://teams.microsoft.com/l/x" }); return [
  { id: "s2", chat: "", at: now - HOUR / 4, daily: true, ...used, credits: 1.1, blocks: [
    { chat: "g", name: "Design weekly with a rather long name that does not fit on a narrow page", kind: "group", thread: false, from: now - 24 * HOUR, messages: 48, last: 5, points: [p("asked", "Send Ada the two icons.", "Ada", 2), p("decided", "The new colours go live with the May release.", "Ada", 3), p("open", "Who tests on Android?", "Wei", 1)], parts: 5 },
    { chat: "19:c@thread.tacv2;messageid=5", name: "Orion › Launch › Who has the plan for May?", kind: "channel", thread: true, from: now - 24 * HOUR, messages: 6, last: 5, points: [p("news", "The plan is with Ada.", "Kim", 4)] },
    { chat: "m", name: "Budget review", kind: "meeting", thread: false, from: now - 24 * HOUR, messages: 0, last: 0, points: [], missing: { why: "changed", part: { en: "the chat did not open", "zh-hans": "聊天没有打开" }, details: "load (meeting): not-loaded" } },
    { chat: "q", name: "陈晓", kind: "person", thread: false, from: now - 24 * HOUR, messages: 3, last: 4, points: [] }] },
  { id: "s1", chat: "p", at: now - HOUR, ...used, blocks: [{ chat: "p", name: "Kim Falcon", kind: "person", thread: false, from: now - 26 * HOUR, messages: 12, last: 5, since: now - 20 * HOUR, points: [p("asked", "Look at the mail about the icons.", "Kim Falcon", 2), p("news", "Kim is away on Friday.", "Kim Falcon", 3)] }] }]; };
