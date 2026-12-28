// Replays a task against windows as UI Automation describes them (Edge, Notepad, a remote desktop; sizes and numbers of
// elements as those programs have, names made up), to count what the model is sent. The same script and the same windows
// for every version of the plugin; only what the plugin sends differs.
import { createTestHost } from "@pkm/sdk/testing";
import { manifest } from "./session.mjs";

const SCREEN = { width: 1920, height: 1080 };
let n = 0;
const el = (role, name, x, y, width, height, more = {}) => ({ role, name, rect: { x, y, width, height }, enabled: true, focused: false, password: false, ...more });
const row = (role, names, x, y, width, more) => names.map((name, i) => el(role, name, x + i * width, y, width - 4, 28, more));

const caption = title => [el("title bar", "", 0, 0, 1920, 32), el("image", "", 8, 8, 16, 16), ...row("button", ["Minimize", "Maximize", "Close"], 1780, 0, 46), el("text", title, 40, 6, 600, 20)];
/** Microsoft Edge around a page: tabs, toolbar, favorites. */
export const edge = (title, address, page) => ({ app: "msedge.exe", title: `${title} - Work - Microsoft​ Edge`, rect: { x: 0, y: 0, width: 1920, height: 1032 }, nodes: [
  ...caption(""), el("tab", "", 0, 0, 1700, 40), ...row("tab item", [title, "Invoices - SharePoint", "Mail - Yu Wang - Outlook", "Pull requests · qizhu8/pkm-official-plugins"], 60, 4, 240), el("button", "New Tab", 1030, 6, 28, 28),
  ...row("button", ["Close tab", "Close tab", "Close tab", "Close tab"], 270, 8, 240), el("tool bar", "App bar", 0, 40, 1920, 44), ...row("button", ["Back", "Forward", "Refresh", "Home"], 8, 44, 40), el("group", "", 180, 44, 1200, 32),
  el("edit", "Address and search bar", 200, 46, 1100, 28, { value: address }), ...row("button", ["View site information", "Read aloud this page (Ctrl+Shift+U)", "Add this page to favorites (Ctrl+D)", "Split screen", "Favorites", "Collections", "Browser essentials", "Profile 1 profile", "Settings and more (Alt+F)", "Copilot (Ctrl+Shift+.)"], 1310, 44, 44),
  el("tool bar", "Favorites bar", 0, 84, 1920, 32), ...row("button", ["Azure Portal", "Aether", "SharePoint", "Teams", "OneNote", "GitHub", "PKM docs", "Status page", "Travel", "Expenses", "HR portal", "Learning"], 8, 88, 130),
  el("pane", "", 0, 116, 1920, 916), el("document", title, 0, 116, 1920, 916, { page: true }), ...page.map(e => ({ ...e, inPage: true }))] });
export const notepad = (title, text, dialog = []) => ({ app: "notepad.exe", title: `${title} - Notepad`, rect: { x: 300, y: 120, width: 1100, height: 700 }, nodes: [
  ...caption(`${title} - Notepad`), el("tab", "", 300, 120, 600, 36), el("tab item", title, 310, 124, 200, 30), el("button", "Close Tab", 480, 128, 24, 24), el("button", "Add New Tab", 520, 126, 28, 28), el("menu bar", "", 300, 156, 1100, 30),
  ...row("menu item", ["File", "Edit", "View"], 310, 158, 60), ...row("button", ["Headings", "List", "Bold (Ctrl+B)", "Italic (Ctrl+I)", "Link (Ctrl+K)", "Clear formatting", "Copilot", "Settings"], 520, 158, 60), el("pane", "", 300, 190, 1100, 600),
  el("document", "Text editor", 304, 192, 1080, 580, { value: text, focused: !dialog.length }), el("scroll bar", "Vertical", 1384, 192, 14, 580), el("status bar", "", 300, 792, 1100, 26), ...row("text", ["Ln 3, Col 1", "128 characters", "Plain text", "100%", "Windows (CRLF)", "UTF-8"], 310, 794, 150), ...dialog] });
export const saveDialog = name => [el("window", "Save as", 420, 220, 900, 520), el("tool bar", "Address: Documents", 440, 250, 700, 30), ...row("tree item", ["Home", "Gallery", "Desktop", "Downloads", "Documents", "Pictures", "Music", "Videos", "This PC", "Network"], 430, 300, 80),
  ...["Invoices", "PKM", "Travel", "Budget 2026.xlsx", "Letter to Anna.docx", "Notes.txt", "Plan.txt", "Scan 001.pdf"].flatMap((f, i) => [el("list item", f, 620, 300 + i * 24, 600, 22), el("text", f, 640, 300 + i * 24, 300, 20), el("edit", "Name", 640, 300 + i * 24, 300, 20, { value: f }), el("edit", "Date modified", 960, 300 + i * 24, 150, 20, { value: "12/27/2026 6:12 PM" })]),
  el("edit", "File name:", 560, 620, 700, 26, { value: name, focused: true }), el("combo box", "Save as type:", 560, 652, 700, 26, { value: "Text documents (*.txt)" }), el("combo box", "Encoding:", 800, 690, 200, 26, { value: "UTF-8" }), el("button", "Save", 1060, 690, 90, 28), el("button", "Cancel", 1160, 690, 90, 28)];
export const remote = title => ({ app: "mstsc.exe", title, rect: { x: 100, y: 60, width: 1600, height: 940 }, nodes: [...caption(title), el("pane", "Input Capture Window", 100, 92, 1600, 908)] });
export { el, row };

/** The helper: `windows[i]` is what is there after i actions that worked. */
export function replayLink(windows) {
  let at = 0, seq = 0, listeners = [];
  const handlers = {
    hello: () => ({ version: "replay", interactive: true, displays: [{ id: "1", number: 1, place: "", x: 0, y: 0, ...SCREEN, scale: 1, primary: true }] }),
    "session.begin": ({ only }) => ({ only: only?.length ?? 0 }),
    observe: ({ image, maxEdge = 1366, uiTree }) => {
      const w = windows[Math.min(at, windows.length - 1)], what = image?.what ?? "screen", r = what === "window" ? w.rect : { x: 0, y: 0, ...SCREEN };
      const scale = Math.min(1, (image?.maxEdge ?? maxEdge) / Math.max(r.width, r.height)), snapshot = `s${++seq}`;
      const page = w.nodes.findIndex(e => e.page);
      const changed = handlers.last === at ? 0 : 0.2;
      handlers.last = at;
      return { seq, width: Math.round(r.width * scale), height: Math.round(r.height * scale), scale, foreground: { app: w.app, title: w.title, pid: 1, elevated: false }, changed, idleMs: 0, ...(what === "none" ? {} : { image: "/9j/" }),
        ...(uiTree ? { uiTree: { snapshot, window: w.title, truncated: false, nodes: [el("window", w.title, r.x, r.y, r.width, r.height), ...w.nodes].slice(0, uiTree.maxNodes).map(({ page: _p, inPage, ...e }, i) => ({ id: `e${i}@${snapshot}`, parent: i ? `e${inPage ? page + 1 : 0}@${snapshot}` : null, ...e,
          at: { x: e.rect.x + (e.rect.width >> 1), y: e.rect.y + (e.rect.height >> 1) }, rect: Object.fromEntries(Object.entries(e.rect).map(([k, v]) => [k, Math.round(v * scale)])) })) } } : {}) };
    },
    probe: ({ points }) => ({ targets: points.map(() => ({ window: {}, element: null })), focused: null, foreground: { app: windows[Math.min(at, windows.length - 1)].app, title: "" } }),
    act: ({ actions }) => {
      if (actions.some(a => a.type === "type" && a.text === "PASSWORD")) return { status: "handoff", results: [], reason: "this is a password field", handoff: { kind: "password", window: { app: "msedge.exe", title: "Sign in" } } };
      at++;
      return { status: "completed", results: [] };
    },
  };
  return { alive: true, request: async (op, params = {}) => handlers[op]?.(params) ?? {}, onEvent: l => { listeners.push(l); return () => { listeners = listeners.filter(x => x !== l); }; }, close: async () => {}, kill: async () => {},
    click: (card, button) => listeners.forEach(l => l({ event: "card", card, button })), advance: () => at++ };
}

const bytes = v => Buffer.byteLength(typeof v === "string" ? v : JSON.stringify(v ?? ""));
/** The one method for every version: bytes / 4 for text and tools, width × height / 750 for a picture. */
export function count(params, picture) {
  const text = params.messages.reduce((k, m) => k + 16 + (typeof m.content === "string" ? bytes(m.content) : m.content.reduce((j, p) => j + (p.type === "text" ? bytes(p.text) : 0), 0)) + (m.toolCalls ? bytes(m.toolCalls) : 0), 0);
  return { text: Math.ceil((text + bytes(params.tools)) / 4), picture: picture ? Math.ceil(picture.width * picture.height / 750) : 0 };
}
/** How much of this call begins like the one before: what a provider's cache can take. */
function repeated(before, now) {
  const flat = p => JSON.stringify(p.tools) + p.messages.map(m => `${m.role}:${typeof m.content === "string" ? m.content : m.content.filter(c => c.type === "text").map(c => c.text).join("")}${m.toolCalls ? JSON.stringify(m.toolCalls) : ""}`).join("\n");
  if (!before) return 0;
  const [a, b] = [flat(before), flat(now)];
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return Math.round(Buffer.byteLength(b.slice(0, i)) / 4);
}

/** Runs `script` (each: (find) => tool call; `find(name)` is an element's id) and returns what the model was sent. */
export async function replay(createPlugin, { goal, windows, script, answers = {} }, plugin = manifest) {
  const link = replayLink(windows), calls = [];
  let i = 0, previous = null, size = null;
  const request = link.request;
  link.request = async (op, p) => { const r = await request(op, p); if (op === "observe" && r.image) size = { width: r.width, height: r.height }; return r; };
  const model = { manifest: { schema: "pkm.plugin/v3", id: "test.model", name: "Model", description: "scripted", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.js", provides: { capabilities: { "pkm.model": { major: 1, multi: true } } }, files: {} },
    definition: { capabilities: { "pkm.model": { describe: () => ({ kind: "other", label: "M", configured: true, auth: "ok", embeddings: false }), models: () => ({ models: [{ id: "m", label: "M", contextWindow: 1e5, maxOutputTokens: 4000, status: "active", capabilities: { tools: true, vision: true, reasoning: null }, pricing: { tier: "unknown" } }] }),
      chat: params => {
        const last = params.messages.at(-1), pictured = Array.isArray(last.content) && last.content.some(p => p.type === "image");
        const text = params.messages.filter(m => m.role === "user").map(m => typeof m.content === "string" ? m.content : m.content.filter(p => p.type === "text").map(p => p.text).join("\n")).join("\n").split("\n");
        const find = name => /e\d+(@s\d+)?/.exec(text.findLast(l => /^([+~] )?e\d/.test(l) && l.includes(`"${name}"`)) ?? "")?.[0] ?? (() => { throw new Error(`no ${name} in the list`); })();
        const said = params.messages.findLast(m => m.role === "tool")?.content ?? "";
        const again = /^not done: (this step is one the user reviews|x and y)/.test(said);
        const step = script[again ? i - 1 : i++] ?? (() => ({ name: "done", arguments: { status: "done", summary: "Finished." } }));
        const call = step(find), out = JSON.stringify(call.arguments);
        calls.push({ ...count(params, pictured ? size : null), output: Math.ceil(bytes(out) / 4), repeated: repeated(previous, params), tool: call.name });
        previous = JSON.parse(JSON.stringify(params));
        return { model: "m", text: "", toolCalls: [{ id: `c${calls.length}`, name: call.name, arguments: out }], finishReason: "tool_calls" };
      } } } } };
  const host = await createTestHost([{ manifest: plugin, definition: createPlugin({ lang: "en", link: async () => link, timing: { recheckMs: 1, noticeMs: 0 } }) }, model], { "pkm.settings": { values: () => ({ values: {} }) } });
  const { taskId } = await host.callTool("pkm.desktop", "desktop_task", { goal });
  const task = async () => (await host.call("pkm.desktop", "tasks.get", { taskId })).task;
  await host.call("pkm.desktop", "user.grant", { taskId, decision: "allow", minutes: 30 });
  let t, answered;
  for (let k = 0; k < 2000; k++) {
    t = await task();
    if (["done", "failed", "stopped", "denied"].includes(t.state)) break;
    if (t.request && t.request.id !== answered) { answered = t.request.id; if (t.request.type === "do") link.advance(); link.click(t.request.id, t.request.type === "do" ? "done" : answers.question ?? "choice-0"); }
    await new Promise(r => setTimeout(r, 5));
  }
  await host.dispose();
  const sum = k => calls.reduce((s, c) => s + c[k], 0);
  return { state: t.state, reason: t.reason, calls: calls.length, pictures: calls.filter(c => c.picture).length, text: sum("text"), picture: sum("picture"), output: sum("output"), total: sum("text") + sum("picture") + sum("output"), repeated: sum("repeated"), each: calls, task: t };
}

const act = (intent, actions, more = {}) => ({ name: "act", arguments: { intent, actions, ...more } });
const TEXT = "Dear Anna,\nthe invoice for November is attached. The total is 1,240 euros, due on 15 January.";
const form = (name = "", month = "Choose…", chosen = null) => [el("text", "Expense report", 400, 160, 300, 36), el("text", "All fields are needed.", 400, 200, 400, 20), el("text", "Name", 400, 240, 100, 20), el("edit", "Name", 400, 262, 500, 34, { value: name }), el("text", "Month", 400, 310, 100, 20),
  el("combo box", "Month", 400, 332, 500, 34, { value: month }), el("text", "Account", 400, 380, 100, 20), ...["someone@example.com", "other@example.org"].map((a, i) => el("radio button", a, 400, 404 + 30 * i, 500, 26, { state: chosen === i ? "selected" : undefined })), el("button", "Continue", 400, 480, 140, 36), el("hyperlink", "Privacy", 400, 560, 80, 20), el("hyperlink", "Help", 500, 560, 60, 20)];
const signIn = [el("text", "Sign in", 700, 300, 300, 40), el("text", "someone@example.com", 700, 350, 300, 20), el("edit", "Password", 700, 390, 400, 36, { password: true }), el("hyperlink", "Forgot my password", 700, 440, 200, 20), el("button", "Sign in", 1000, 480, 100, 36)];
const months = ["October", "November", "December"].map((m, i) => el("list item", m, 400, 366 + i * 28, 500, 28));

export const TASKS = {
  "text in Notepad": {
    goal: "Write a short letter to Anna into Notepad and save it as Letter.txt in Documents.",
    windows: [edge("Expense report", "contoso.com/expenses", form()), notepad("Untitled", ""), notepad("Untitled", TEXT), notepad("Untitled", `${TEXT}\n\nBest regards\nYu`), notepad("Untitled", TEXT, saveDialog("*.txt")), notepad("Letter", TEXT)],
    script: [() => act("Bring Notepad to the front", [{ type: "focus_app", app: "notepad.exe" }], { next: "Write the letter" }), f => act("Write the letter", [{ type: "click", element: f("Text editor") }, { type: "type", text: TEXT }]), () => act("Add the greeting", [{ type: "type", text: "\n\nBest regards\nYu" }]),
      () => act("Open the save dialog", [{ type: "keypress", keys: ["CTRL", "S"] }]), f => act("Name the file and save it", [{ type: "click", element: f("File name:") }, { type: "keypress", keys: ["CTRL", "A"] }, { type: "type", text: "Letter.txt" }, { type: "keypress", keys: ["ENTER"] }])],
  },
  "a form with an account question and a password": {
    goal: "Fill in the expense report on contoso.com/expenses: name Yu Wang, month December. Then continue and tell me the report number.",
    windows: [notepad("Untitled", ""), edge("Expense report", "contoso.com/expenses", form()), edge("Expense report", "contoso.com/expenses", form("Yu Wang")), edge("Expense report", "contoso.com/expenses", [...form("Yu Wang"), ...months]), edge("Expense report", "contoso.com/expenses", form("Yu Wang", "December")),
      edge("Expense report", "contoso.com/expenses", form("Yu Wang", "December", 0)), edge("Sign in to Contoso", "login.contoso.com", signIn), edge("Expense report", "contoso.com/expenses/done", [el("text", "Thank you. Your report has the number ER-20418.", 400, 200, 700, 30), el("button", "Print", 400, 260, 100, 36), el("button", "New report", 520, 260, 140, 36)])],
    script: [() => act("Bring Edge to the front", [{ type: "focus_app", app: "msedge.exe" }]), f => act("Write the name", [{ type: "click", element: f("Name") }, { type: "type", text: "Yu Wang" }]), f => act("Open the list of months", [{ type: "click", element: f("Month") }]), f => act("Choose December", [{ type: "click", element: f("December") }]),
      () => ({ name: "ask_user", arguments: { question: "Which account should I use?", seen: "someone@example.com", choices: ["someone@example.com", "other@example.org"], about: "account" } }), f => act("Choose the account", [{ type: "click", element: f("someone@example.com") }]), f => act("Go to the next page", [{ type: "click", element: f("Continue") }]),
      f => act("Fill in the password", [{ type: "click", element: f("Password") }, { type: "type", text: "PASSWORD" }])],
  },
  "a remote desktop (no elements)": {
    goal: "In the remote desktop window open the folder Reports and start the monthly report.",
    windows: Array.from({ length: 9 }, () => remote("build-07 - Remote Desktop Connection")),
    script: [[210, 300], [260, 340], [410, 220], [420, 260], [500, 300], [640, 420], [300, 500], [700, 520]].map(([x, y], i) => () => act(`Click item ${i + 1} on the way to the report`, [{ type: "double_click", x, y }])),
  },
};
