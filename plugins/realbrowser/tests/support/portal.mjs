// Pages that imitate big cloud portals, made for recording and repeating steps: a studio whose list and logs stand in frames of another
// site, and a data explorer made of web components. Each seed is another day: other ids, order of columns and rows, delays, sizes,
// one frame more, a banner. What really happened is told to the server (`did`), never read from the page.
import http from "node:http";

export const random = seed => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const WS = "0f8fad5b-d9cb-469f-a165-70867728950e";

/** In every page. `T(label, element)` is only for the test: where the user points. The page itself has no trace of it. */
const COMMON = `<script>
const C = __C__, R = (s => () => { s = s + 0x6d2b79f5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; })(C.seed * 7919 + location.pathname.length);
const labels = new Map(), T = (l, e) => (labels.set(l, e), e), uid = () => "ctl_" + Math.floor(R() * 1e9).toString(36) + Math.floor(R() * 1e6), late = (f, most = C.slow) => setTimeout(f, R() * most), did = what => fetch("/did", { method: "POST", body: JSON.stringify(what) });
const shuffle = l => { l = [...l]; for (let i = l.length; i > 1;) { const j = Math.floor(R() * i--); [l[i], l[j]] = [l[j], l[i]]; } return l; };
const h = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) k.startsWith("on") ? e[k] = v : k === "text" ? e.textContent = v : e.setAttribute(k, v); e.append(...kids); return e; };
const asks = new Map();
window.where = async (label, come) => {
  const e = labels.get(label), seen = e?.isConnected && e.getClientRects().length;
  if (seen) { let r = e.getBoundingClientRect(); const hit = (x, y) => { let q = document.elementFromPoint(x, y); while (q?.shadowRoot?.elementFromPoint(x, y) && q.shadowRoot.elementFromPoint(x, y) !== q) q = q.shadowRoot.elementFromPoint(x, y); return q; }; if (come || !e.contains(hit(r.left + Math.min(r.width / 2, 60), r.top + r.height / 2))) { e.scrollIntoView({ block: come ? "center" : "nearest", inline: "nearest" }); r = e.getBoundingClientRect(); } return { x: r.left + Math.min(r.width / 2, 60), y: r.top + r.height / 2 }; }
  for (const f of document.querySelectorAll("iframe")) {
    const id = Math.random(), got = await new Promise(done => { asks.set(id, done); f.contentWindow.postMessage({ where: label, id, come }, "*"); setTimeout(() => done(null), 400); });
    asks.delete(id);
    if (got) { const r = f.getBoundingClientRect(); return { x: got.x + r.left + f.clientLeft, y: got.y + r.top + f.clientTop }; }
  }
  return null;
};
addEventListener("message", async e => { if (e.data.where) e.source.postMessage({ at: await where(e.data.where, e.data.come), id: e.data.id }, "*"); else if (e.data.id) asks.get(e.data.id)?.(e.data.at); });
</script><style>body{font:14px/1.5 sans-serif;margin:0;color:#222}button,input,select{font:inherit;padding:4px 10px}[role=row]{display:flex;height:32px;align-items:center;border-bottom:1px solid #eee}[role=row]>*{flex:1;overflow:hidden;white-space:nowrap}h1,h2{margin:8px 12px}iframe{border:0;display:block}.nav button{border:0;background:none;padding:8px 14px}.tabs [role=tab]{display:inline-block;padding:6px 14px;cursor:pointer}[aria-selected=true]{border-bottom:2px solid #06c}[hidden]{display:none!important}</style>`;

const STUDIO = `<!doctype html><title>Studio</title>${COMMON}<div id=app></div><script>
const base = "/ws/${WS}", side = C.seed % 2, frame = src => h("iframe", { ...(C.seed % 3 ? { name: crypto.randomUUID() } : {}), title: C.section || "Jobs", src, style: "width:100%;height:" + (innerHeight - 130) + "px" });
const main = h("main", {}), nav = h("div", { class: "nav", role: "navigation", style: side ? "float:left;width:130px" : "" });
for (const n of side ? ["Home", "Data", "Jobs", "Models", "Endpoints"] : ["Home", "Jobs", "Endpoints", "Data", "Models"]) nav.append(T(n, h("button", { id: uid(), onclick: () => { history.pushState({}, "", base + "/" + n.toLowerCase()); show(n); } }, n)));
function show(n) { main.replaceChildren(h("h1", { text: n })); if (n !== "Jobs") { late(() => main.append(h("p", { text: "Nothing in " + n + " yet" }))); return; }
  late(() => { const src = C.other + "/list"; const f = frame(src); main.append(C.wrap ? (() => { const w = h("iframe", { title: "Shell", style: "width:100%;height:" + (innerHeight - 110) + "px", srcdoc: "<style>body{margin:0}</style>" }); w.onload = () => { const s = w.contentDocument.createElement("script"); s.textContent = "const asks=new Map();window.where=async (l,come)=>{const f=document.querySelector('iframe');const id=Math.random();const got=await new Promise(d=>{asks.set(id,d);f.contentWindow.postMessage({where:l,id,come},'*');setTimeout(()=>d(null),300)});const r=f.getBoundingClientRect();return got&&{x:got.x+r.left,y:got.y+r.top}};addEventListener('message',async e=>{if(e.data.where)e.source.postMessage({at:await where(e.data.where,e.data.come),id:e.data.id},'*');else if(e.data.id)asks.get(e.data.id)?.(e.data.at)})"; w.contentDocument.body.append(f, s); f.style.height = (innerHeight - 130) + "px"; }; return w; })() : f); }); }
app.append(h("header", { style: "background:#123;color:#fff;padding:8px 12px" }, "Example Studio"), ...(C.banner ? [h("div", { role: "status", style: "background:#fe9;padding:6px" }, "Planned work on Sunday " + C.seed)] : []), nav, main);
show("Home");
</script>`;

const LIST = `<!doctype html><title>Jobs</title>${COMMON}<div id=app></div><script>
const cols = shuffle(["Name", "Status", "Created", "Owner"]), all = shuffle(C.jobs), H = 32;
function list() {
  const box = T("filter", h("input", { id: uid(), placeholder: "Search jobs by name", type: "text", role: "searchbox" })), pane = h("div", { style: "height:" + Math.max(150, innerHeight - 140) + "px;overflow-y:auto;position:relative", role: "presentation" }), grid = h("div", { role: "grid", "aria-label": "All jobs" }), fill = h("div", { style: "position:relative" });
  let shown = [], timer; const count = h("span", {});
  const paint = () => { const from = Math.max(0, Math.floor(pane.scrollTop / H) - 2), rows = shown.slice(from, from + Math.ceil(pane.clientHeight / H) + 4);
    fill.style.height = shown.length * H + "px";
    fill.replaceChildren(...rows.map((j, i) => h("div", { role: "row", id: uid(), style: "position:absolute;left:0;right:0;top:" + (from + i) * H + "px" }, ...cols.map(c => c === "Name" ? h("div", { role: "gridcell" }, T("job " + j.name, h("a", { href: "/job/" + j.id, onclick: e => { e.preventDefault(); history.pushState({}, "", "/job/" + j.id); details(j); } }, j.name))) : c === "Status" ? h("div", { role: "gridcell", text: j.status }) : c === "Created" ? h("div", { role: "gridcell", text: Math.floor(R() * 50) + " min ago" }) : h("div", { role: "gridcell", text: j.owner }))))); };
  const load = () => { clearTimeout(timer); timer = setTimeout(() => { shown = all.filter(j => j.name.includes(box.value.trim())); count.textContent = shown.length + " jobs"; pane.scrollTop = 0; paint(); }, 100 + R() * C.slow * .6); };
  box.oninput = load; pane.onscroll = () => C.lazy ? setTimeout(paint, R() * 120) : paint();
  grid.append(h("div", { role: "row" }, ...cols.map(c => h("div", { role: "columnheader", text: c }))), pane); pane.append(fill);
  app.replaceChildren(h("h2", { text: "All jobs" }), h("div", { style: "padding:4px 12px" }, ...shuffle([box, h("button", { id: uid(), onclick: load }, "Refresh"), count])), grid); T("scroller", pane); load();
}
function details(j) {
  app.replaceChildren(h("p", { text: "Loading…" }));
  late(() => {
    const body = h("div", { role: "tabpanel" }), tabs = h("div", { role: "tablist", class: "tabs" });
    for (const n of C.tabs) tabs.append(T(n, h("div", { role: "tab", id: uid(), "aria-selected": "false", tabindex: 0, onclick: e => { for (const x of tabs.children) x.setAttribute("aria-selected", String(x === e.currentTarget)); body.replaceChildren(); late(() => n.startsWith("Outputs") || n === "Files" ? body.append(h("iframe", { src: "/files?job=" + encodeURIComponent(j.name), title: "Job files", style: "width:100%;height:" + (innerHeight - 160) + "px" })) : body.append(h("p", { text: n + " of " + j.name }))); } }, n)));
    app.replaceChildren(T("back", h("button", { "aria-label": "Back to jobs", onclick: list }, "‹")), h("h2", { text: j.name }), ...(C.banner ? [h("button", { "aria-label": "Copy name" }, "⧉")] : []), tabs, body);
    tabs.firstChild.click();
  });
}
list();
</script>`;

const FILES = `<!doctype html><title>Files</title>${COMMON}<div style="display:flex"><ul id=tree role=tree style="width:230px;list-style:none;padding:8px;margin:0"></ul><div id=view style="flex:1;min-width:0"></div></div><script>
const job = new URLSearchParams(location.search).get("job"), state = { job, file: null, lines: "All lines", wrap: false };
const folder = (name, files) => { const kids = h("ul", { role: "group", hidden: "", style: "list-style:none;padding-left:18px" }), li = h("li", { role: "treeitem", "aria-expanded": "false", "aria-label": name }); const label = T(name, h("div", { style: "cursor:pointer;padding:3px" }, "▸ " + name)); label.onclick = () => { const on = kids.hidden; li.setAttribute("aria-expanded", String(on)); if (!on) { kids.hidden = true; return; } late(() => { kids.replaceChildren(...files.map(f => { const x = T(f, h("div", { role: "treeitem", id: uid(), tabindex: 0, style: "cursor:pointer;padding:3px" }, f)); x.onclick = () => open(f); return x; })); kids.hidden = false; }, C.slow / 2); }; li.append(label, kids); return li; };
function open(f) { view.replaceChildren("…"); late(() => { state.file = f; const pre = h("pre", { style: "height:160px;overflow:auto;background:#f6f6f6", text: "log of " + job + "\\nstep 1 ok\\nstep 2 ok" }), pick = T("lines", h("select", { id: uid(), onchange: () => { state.lines = pick.selectedOptions[0].text; did(state); } }, ...["All lines", "Last 100 lines", "Last 1000 lines"].map(o => h("option", {}, o)))), wrap = T("wrap", h("input", { type: "checkbox", id: "w" + uid(), onchange: () => { state.wrap = wrap.checked; did(state); } }));
  const label = h("label", { for: wrap.id }, "Wrap lines"); view.replaceChildren(h("h3", { text: f }), h("div", {}, ...shuffle([h("label", {}, "Show ", pick), h("span", {}, wrap, label)])), pre); did(state); }); }
tree.append(...shuffle([folder("system_logs", ["lifecycler.log"]), folder("user_logs", ["std_log.txt", "std_log_process_1.txt"]), folder("outputs", ["model.bin"])]));
</script>`;

const EXPLORER = `<!doctype html><title>Data Explorer</title>${COMMON}<data-explorer></data-explorer><script>
const css = "button,input,select,textarea{font:inherit;padding:4px 10px}[role=treeitem]{cursor:pointer;padding:3px 6px}.r{display:block;margin:6px 0}td,th{padding:4px 12px;text-align:left}dialog{min-width:380px}ul{list-style:none;padding-left:14px;margin:0}";
class Box extends HTMLElement { constructor() { super(); this.r = this.attachShadow({ mode: "open" }); this.r.append(h("style", { text: css })); } }
customElements.define("data-tree", class extends Box { connectedCallback() { const ul = h("ul", { role: "tree", "aria-label": "Databases" }); this.r.append(ul); late(() => { for (const db of shuffle(C.dbs)) { const kids = h("ul", { role: "group", hidden: "" }); const it = T("db " + db.name, h("div", { role: "treeitem", id: uid(), "aria-expanded": "false" }, db.name)); it.onclick = () => late(() => { kids.hidden = !kids.hidden; it.setAttribute("aria-expanded", String(!kids.hidden)); }, 300); for (const c of db.containers) kids.append(T("container " + c, h("div", { role: "treeitem", id: uid(), onclick: () => this.dispatchEvent(new CustomEvent("open", { bubbles: true, composed: true, detail: { db: db.name, c } })) }, c))); ul.append(h("li", { role: "none" }, it, kids)); } }); } });
customElements.define("data-explorer", class extends Box { connectedCallback() {
  const tree = document.createElement("data-tree"), main = h("div", { style: "flex:1;padding:8px" }), bar = h("div", { role: "toolbar", style: "display:flex;gap:6px;padding:6px;background:#eee" });
  this.r.append(bar, h("div", { style: "display:flex" }, h("div", { style: "width:220px" }, tree), main));
  bar.append(...shuffle(["Settings", "Help"]).map(n => h("button", { id: uid() }, n)));
  tree.addEventListener("open", e => { const { db, c } = e.detail; main.replaceChildren(h("p", { text: "Loading…" })); late(() => this.items(main, db, c)); });
}
items(main, db, c) {
  const rows = h("tbody", {}), paint = list => rows.replaceChildren(...list.map(i => { const tr = h("tr", { id: uid() }, ...cols.map(k => h("td", { text: k === "id" ? i.id : k === "owner" ? i.owner : "…" }))); T("item " + i.id, tr.children[cols.indexOf("id")]); tr.oncontextmenu = e => { e.preventDefault(); menu(e, i); }; tr.ondblclick = () => open(i); return tr; })), cols = shuffle(["id", "owner", "etag"]);
  const open = i => { view.replaceChildren(h("h3", { text: "Item " + i.id })); did({ opened: i.id, c }); }, view = h("div", { role: "region", "aria-label": "Item" });
  const menu = (e, i) => { document.querySelector("[role=menu]")?.remove(); const m = h("div", { role: "menu", style: "position:fixed;background:#fff;border:1px solid #888;left:" + Math.min(e.clientX, innerWidth - 170) + "px;top:" + Math.min(e.clientY, innerHeight - 120) + "px" }, ...shuffle(["Copy link", "Open in new tab", "Delete item"]).map(n => T("menu " + n, h("div", { role: "menuitem", id: uid(), style: "padding:5px 16px;cursor:pointer", onclick: () => { m.remove(); did({ menu: n, item: i.id }); if (n === "Open in new tab") window.open("/item/" + c + "/" + i.id); } }, n)))); document.body.append(m); };
  // An editor: what is typed goes from a tiny field into lines of its own.
  const lines = h("div", { style: "white-space:pre;font-family:monospace;min-height:24px;border:1px solid #888;padding:4px;cursor:text" }), hear = h("textarea", { "aria-label": "Query editor", style: "position:absolute;width:1px;height:1px;padding:0;border:0;opacity:.01" }), ed = T("editor", h("div", { class: "monaco-editor", style: "position:relative" }, lines, hear));
  hear.oninput = () => { lines.textContent += hear.value; hear.value = ""; }; ed.onmousedown = e => { e.preventDefault(); hear.focus(); };
  hear.onkeydown = e => { if (e.key === "Backspace") lines.textContent = lines.textContent.slice(0, -1); };
  const run = T("Run query", h("button", { id: uid(), onclick: () => { rows.replaceChildren(); late(() => { const q = lines.textContent.match(/'([^']*)'/)?.[1] ?? ""; did({ query: lines.textContent, c }); paint(C.items.filter(i => i.owner.includes(q))); count.textContent = "Results for " + (q || "all"); }); } }, "Run query")), count = h("div", { role: "status" });
  main.replaceChildren(h("h2", { text: c }), h("div", {}, ...shuffle([run, T("New item", h("button", { id: uid(), onclick: () => this.dialog(db, c) }, "New item"))])), ed, count, h("table", {}, h("thead", {}, h("tr", {}, ...cols.map(k => h("th", { text: k })))), rows), view);
  paint(C.items);
}
dialog(db, c) {
  const id = T("item id", h("input", { id: uid(), name: "itemId" })), note = T("note", h("textarea", { id: uid(), rows: 2 })), key = T("access key", h("input", { id: uid(), type: "password" })), when = T("expires", h("input", { id: uid(), type: "date" })), size = T("size", h("select", {}, ...["Small", "Medium", "Large"].map(o => h("option", {}, o)))), row = (l, f) => h("div", { class: "r" }, h("label", { for: f.id }, l), " ", f);
  let owner = ""; const pick = T("owner", h("button", { type: "button", id: uid(), role: "combobox", "aria-haspopup": "listbox", "aria-expanded": "false", "aria-label": "Owner" }, "Choose an owner"));
  pick.onclick = () => { const l = h("div", { role: "listbox", "aria-label": "Owner", style: "position:fixed;z-index:9;background:#fff;border:1px solid #888;max-height:110px;overflow:auto;left:" + pick.getBoundingClientRect().left + "px;top:" + Math.max(4, Math.min(pick.getBoundingClientRect().bottom, innerHeight - 124)) + "px" }); pick.setAttribute("aria-expanded", "true"); d.append(l); late(() => l.append(...shuffle(C.owners).map(o => T("owner " + o, h("div", { role: "option", id: uid(), style: "padding:4px 12px;cursor:pointer", onclick: () => { owner = o; pick.textContent = o; pick.setAttribute("aria-expanded", "false"); l.remove(); } }, o)))), 400); };
  const extra = Array.from({ length: 3 }, (_, i) => row(["Partition", "Tag", "Region"][i], h("input", { id: uid() })));
  const d = h("dialog", { "aria-label": "New item" }, h("h2", { text: "New item in " + c }), h("form", { method: "dialog" }, ...shuffle([row("Item id", id), h("div", { class: "r" }, "Owner ", pick), row("Note", note), row("Access key", key), row("Expires", when), h("div", { class: "r" }, h("label", {}, "Size ", size)), ...extra]), h("div", {}, ...shuffle([T("Save", h("button", { type: "submit", id: uid() }, "Save")), T("Cancel", h("button", { type: "button", onclick: () => d.remove() }, "Cancel"))]))));
  d.querySelector("form").onsubmit = () => { did({ saved: { db, c, id: id.value, owner, note: note.value, key: key.value, when: when.value, size: size.value } }); const say = h("div", { role: "status", text: "Saved " + id.value }); this.r.append(say); };
  this.r.append(d); d.showModal();
} });
</script>`;

const ITEM = `<!doctype html><title>Item</title>${COMMON}<h1 id=t></h1><div id=b></div><script>const [, , c, id] = location.pathname.split("/"); t.textContent = "Item " + id; late(() => b.append(T("Download", h("a", { href: "/get/" + id + ".json", download: "" }, "Download"))));</script>`;
const LOGIN = `<!doctype html><title>Sign in</title>${COMMON}<h1>Sign in</h1><form action="/ws/${WS}/home" method="get"><input name="u" id="u" autocomplete="username" placeholder="Email"><input type="password" name="p" id="p"><button id="go">Sign in</button></form><script>T("user", u); T("password", p); T("Sign in", go);</script>`;

export async function portal(t) {
  const site = { seed: 1, slow: 600, jobs: [], login: false, tabs: ["Overview", "Metrics", "Outputs + logs", "Code"], did: [], items: [], change: {} };
  const server = http.createServer((q, r) => {
    const url = new URL(q.url, "http://x"), port = server.address().port, rnd = random(site.seed);
    if (url.pathname === "/did") { let b = ""; q.on("data", d => { b += d; }).on("end", () => { site.did.push(JSON.parse(b)); r.end(); }); return; }
    if (url.pathname.startsWith("/get/")) { r.setHeader("content-disposition", `attachment; filename="${url.pathname.slice(5)}"`); r.end("{}"); return; }
    if (site.login && !url.pathname.startsWith("/login") && !url.search.includes("p=") && !/^\/(list|files)/.test(url.pathname)) { r.writeHead(302, { location: "/login?state=abcdefghijklmnop" }); r.end(); return; }
    if (url.search.includes("p=")) site.login = false;
    const config = { seed: site.seed, slow: site.slow, other: `http://localhost:${port}`, wrap: site.seed % 4 === 3, banner: rnd() < .5, lazy: rnd() < .5, tabs: site.seed % 2 ? site.tabs : [site.tabs[0], ...site.tabs.slice(1).reverse()], jobs: site.jobs, items: site.items, dbs: site.dbs, owners: site.owners, ...site.change };
    const page = url.pathname.startsWith("/ws/") ? STUDIO : url.pathname === "/list" || url.pathname.startsWith("/job/") ? LIST : url.pathname === "/files" ? FILES : url.pathname.startsWith("/item/") ? ITEM : url.pathname.startsWith("/login") ? LOGIN : EXPLORER;
    r.setHeader("content-type", "text/html; charset=utf-8");
    r.end(page.replace("__C__", () => JSON.stringify(config).replace(/</g, "\\u003c")));
  });
  await new Promise(r => server.listen(0, r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  site.url = `http://127.0.0.1:${server.address().port}`;
  site.home = `${site.url}/ws/${WS}/home`;
  const people = ["Ada Berg", "Bo Chen", "Cleo Dunn", "Dev Patel", "Eve Olsen", "Finn Roth", "Gita Rao", "Hugo Lind"], rnd = random(4711);
  const kinds = ["train", "eval", "score", "tune"], states = ["Completed", "Failed", "Running"];
  site.jobs = Array.from({ length: 400 }, (_, i) => ({ id: `job_${(i * 7919 + 13).toString(36)}_x${i}`, name: `${kinds[i % 4]}-${String(1000 + i * 7)}`, status: states[Math.floor(rnd() * 3)], owner: people[Math.floor(rnd() * 8)] }));
  site.owners = people;
  site.items = people.map((owner, i) => ({ id: `item-${100 + i * 11}`, owner }));
  site.dbs = [{ name: "Orders", containers: ["orders-live", "orders-old"] }, { name: "People", containers: ["profiles", "devices"] }, { name: "Metrics", containers: ["daily"] }];
  return site;
}

/** The user in front of the browser: a real mouse and keys, sent past PKM. */
export function person(eyes, until) {
  const me = { tab: null };
  const send = async (method, params) => eyes.send(method, params, await eyes.session(me.tab)), sleep = ms => new Promise(r => setTimeout(r, ms));
  const mouse = (type, p, more = {}) => send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, ...more });
  me.where = async label => {
    let last = null;
    return until(async () => { const p = await eyes.evaluate(me.tab, `where(${JSON.stringify(label)}).then(p => p && (p.x < 2 || p.y < 2 || p.x > innerWidth - 2 || p.y > innerHeight - 2) ? where(${JSON.stringify(label)}, true) : p)`), still = p && last && Math.abs(p.x - last.x) < 1 && Math.abs(p.y - last.y) < 1; last = p; if (!still) await sleep(40); return still && p; }, `“${label}” in the page`, 15_000);
  };
  me.there = label => eyes.evaluate(me.tab, `window.where?.(${JSON.stringify(label)})`);
  me.press = async (p, { button = "left", count = 1, bar = false } = {}) => {
    // PKM's bar is in the way: he draws it aside.
    if (!bar && await eyes.evaluate(me.tab, `document.elementFromPoint(${p.x}, ${p.y})?.localName === "pkm-record"`)) { const y = p.y > 200 ? p.y - 120 : p.y + 120; await mouse("mousePressed", p, { button: "left", clickCount: 1, buttons: 1 }); await sleep(60); for (const k of [.2, .4, .6, .8, 1]) { await mouse("mouseMoved", { x: p.x, y: p.y + (y - p.y) * k }, { button: "left", buttons: 1 }); await sleep(20); } await mouse("mouseReleased", { x: p.x, y }, { button: "left", clickCount: 1 }); }
    await mouse("mouseMoved", p); for (let n = 1; n <= count; n++) { await mouse("mousePressed", p, { button, clickCount: n, buttons: button === "right" ? 2 : 1 }); await sleep(15); await mouse("mouseReleased", p, { button, clickCount: n }); } };
  me.click = async (label, how) => me.press(await me.where(label), how);
  me.key = async (key, code = key, keyCode = 0, modifiers = 0) => { for (const type of ["rawKeyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: keyCode, modifiers }); };
  me.type = async text => { for (const ch of text) { await send("Input.dispatchKeyEvent", { type: "keyDown", key: ch, text: ch, unmodifiedText: ch }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: ch }); } };
  me.enter = async (label, text) => { await me.click(label); await me.type(text); };
  me.wheel = async (label, dy) => { const p = await me.where(label); await mouse("mouseWheel", p, { deltaX: 0, deltaY: dy }); };
  return me;
}
