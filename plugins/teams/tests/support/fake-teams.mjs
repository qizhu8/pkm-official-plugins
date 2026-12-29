// A web server that behaves like Teams on the web as far as PKM's code looks: a sign-in on another host, IndexedDB
// databases in the shape two open-source projects describe, and a page with a chat list. Every private thing in it is in
// SECRETS, so a test can say that none of them comes out. It has the real addresses, reached through the test's proxy, with a
// certificate of its own.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { deflateSync } from "node:zlib";

export const SECRETS = ["Alice", "Zhang", "Wei", "Contoso", "merger", "salary", "72000", "alice.zhang", "example.com", "fabrikam", "0f5cc6f1", "a1b2c3", "eyJ", "Falcon", "secretreaction", "1700000", "hush", "7421", "Kim", "Orion"];

/** A picture of 512 × 512 noisy points: about 500 kB. */
function picture(n) {
  const raw = Buffer.alloc(512 * (512 * 3 + 1)), chunk = (type, data) => { const b = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(b.length + 8); out.writeUInt32BE(data.length); b.copy(out, 4); out.writeUInt32BE(crc(b), b.length + 4); return out; };
  for (let i = 0, x = n + 1; i < raw.length; i++) { x = Math.imul(x, 1103515245) + 12345 >>> 0; raw[i] = i % (512 * 3 + 1) ? x >>> 17 : 0; }
  const head = Buffer.from([0, 0, 2, 0, 0, 0, 2, 0, 8, 2, 0, 0, 0]);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", deflateSync(raw, { level: 1 })), chunk("IEND", Buffer.alloc(0))]);
}
function crc(b) { let c = ~0; for (const x of b) { c ^= x; for (let i = 0; i < 8; i++) c = c >>> 1 ^ (c & 1 ? 0xedb88320 : 0); } return ~c >>> 0; }

function page(big, heavy, o) {
  const HOUR = 3_600_000;
  const guid = n => `0f5cc6f1-1111-4222-8333-${String(n).padStart(12, "0")}`;
  const user = guid(1), tenant = guid(2);
  const open = (name, stores) => new Promise((resolve, reject) => {
    const r = indexedDB.open(name, 3);
    r.onupgradeneeded = () => { for (const [s, key] of Object.entries(stores)) r.result.createObjectStore(s, { keyPath: key }).createIndex("byTime", "lastMessageTimeUtc"); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  const put = (db, store, all) => new Promise(resolve => { const t = db.transaction(store, "readwrite"); for (const x of all) t.objectStore(store).put(x); t.oncomplete = resolve; });
  const chat = (n, now) => {
    const at = now - n * n * HOUR / 4, group = n % 3 === 0, channel = n % 7 === 0, meeting = n % 5 === 0;
    const id = channel ? `19:a1b2c3${n}@thread.tacv2` : meeting ? `19:meeting_a1b2c3${n}@thread.v2` : group ? `19:a1b2c3${n}@thread.v2` : `19:${guid(n + 10)}_${user}@unq.gbl.spaces`;
    return {
      id, type: "Thread", lastMessageTimeUtc: at, version: at,
      chatTitle: { shortTitle: channel ? "" : `Alice Zhang ${n}`, longTitle: `Alice Zhang ${n}, Wei` },
      threadProperties: { threadType: channel ? "topic" : meeting ? "meeting" : "chat", topic: channel || group ? `Contoso merger ${n}` : undefined, hidden: "false", isDeleted: n === 40, groupId: guid(n + 500) },
      properties: { consumptionhorizon: `${at - (n % 2 ? HOUR : 0)};${at};${at}`, consumptionHorizonBookmark: "" },
      members: [{ id: `8:orgid:${guid(n + 10)}`, role: "Admin", friendlyName: "Alice Zhang" }],
      // Keyed by data: people, words of the organization, ids.
      byPerson: { [`alice.zhang${n}@example.com`]: at, Alice: n, [`secretreaction${"abcdefghijklmnopqrstuvwxyz"[n % 26]}`]: 1 },
      lastMessage: { id: String(at), content: `<p>The salary is 72000, see https://fabrikam.example/${n}?code=hush</p>`, imdisplayname: "Wei Zhang", from: `8:orgid:${guid(n + 10)}`, messagetype: "RichText/Html", composetime: new Date(at).toISOString(), clumpId: null },
      token: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhbGljZSJ9.c2VjcmV0LXNpZ25hdHVyZQ",
    };
  };
  return (async () => {
    // The same after the page was loaded again: a server does not make its messages younger.
    const now = o.now, chats = Array.from({ length: big }, (_, n) => chat(n + 1, now));
    // A team (its first channel) and one of its channels; a person without a title; an old one with a name nowhere.
    chats.push({ id: "19:space1@thread.tacv2", type: "Space", lastMessageTimeUtc: 0, threadProperties: { threadType: "space", spaceThreadTopic: "Orion", topic: null, spaceId: "19:space1@thread.tacv2" }, properties: {}, members: undefined },
      { id: "19:space2@thread.tacv2", type: "Topic", lastMessageTimeUtc: now - 90 * HOUR, threadProperties: { threadType: "topic", topic: "Launch", spaceId: "19:space1@thread.tacv2" }, properties: {}, parentId: "19:space1@thread.tacv2" },
      { ...chat(4, now), chatTitle: undefined, lastMessage: undefined, members: [{ id: `8:orgid:${guid(90)}` }], id: `19:${guid(90)}_${user}@unq.gbl.spaces` },
      { ...chat(2, now), id: "19:nameless@thread.v2", chatTitle: undefined, threadProperties: { threadType: "chat" }, lastMessageTimeUtc: now - 9000 * HOUR, lastMessage: undefined, members: [{ id: `8:orgid:${guid(99)}` }, { id: `8:orgid:${guid(98)}` }, { id: `8:orgid:${guid(97)}` }] });
    chats.push({ id: "48:notes", type: "Thread", lastMessageTimeUtc: now, chatTitle: { shortTitle: "Alice Zhang (You)" }, threadProperties: { threadType: "streamofnotes" } });
    for (const s of ["calllogs", "mentions", "threads"]) chats.push({ id: `48:${s}`, type: "Thread", threadProperties: {} });
    const c = await open(`Teams:conversation-manager:react-web-client:${tenant}:${user}:en-us`, { conversations: "id" });
    await put(c, "conversations", chats);
    const old = await open(`Teams:conversation-manager:react-web-client:${tenant}:${user}:de-de`, { conversations: "id" });
    await put(old, "conversations", chats.slice(0, 5).map(x => ({ ...x, lastMessageTimeUtc: 1.6e12 })));
    const f = await open(`Teams:conversation-folder-manager:react-web-client:${tenant}:${user}:en-us`, { folders: "id" });
    await put(f, "folders", [{ id: "a1b2c3~Favorites", name: "Project Falcon", folderType: "UserDefined", createdTime: 1, conversations: chats.slice(0, 2).map(x => ({ id: x.id })) }, { id: "r~RecentChats", name: "RecentChats", folderType: "RecentChats", createdTime: 1, conversations: chats.slice(0, 5).map(x => ({ id: x.id })) }, ...o.sections]);
    const p = await open(`Teams:profiles:react-web-client:${tenant}:${user}:en-us`, { profiles: "mri" });
    await put(p, "profiles", [{ mri: `8:orgid:${guid(90)}`, displayName: "Kim Falcon", email: "kim@example.com", jobTitle: "Merger" }, ...[70, 71, 72].map(n => ({ mri: `8:orgid:${guid(n)}`, displayName: "Zhang Wei", email: "z@example.com" }))]);
    const m = await open(`Teams:replychain-manager:react-web-client:${tenant}:${user}:en-us`, { replychains: "replyChainId", "replychains-3": ["conversationId", "replyChainId"] });
    await put(m, "replychains-3", chats.slice(0, 12).map(x => ({ replyChainId: x.lastMessage?.id ?? "1", conversationId: x.id, messageMap: { [`8:orgid:${user}_7421`]: { id: "1", content: "the merger", creator: `8:orgid:${user}` } } })));
    localStorage.setItem("msal.token", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhbGljZSJ9.c2VjcmV0LXNpZ25hdHVyZQ");
    const tree = document.getElementById("tree");
    for (const x of chats.slice(0, 20)) {
      const e = document.createElement("div");
      e.setAttribute("role", "treeitem");
      e.setAttribute("data-tid", "chat-list-item");
      e.id = `menur${Math.random().toString(36).slice(2, 5)}`;
      e.innerHTML = `<span data-tid="chat-list-item-title" id="title-chat-list-item_${x.id}">Alice Zhang</span><span data-tid="falcon-7421-badge">3</span>`;
      e.onclick = () => { void fetch("/clicked", { method: "POST" }); };
      tree.append(e);
    }
    document.getElementById("app").hidden = false;
    // Teams opens the last chat by itself and marks it as read, from the page, from its worker and through its service worker.
    const mark = "/api/chatsvc/emea/v1/users/ME/conversations/19:a@thread.v2/properties?name=consumptionhorizon", main = document.getElementById("main");
    const openChat = () => {
      main.innerHTML = `<div id="chat-header-19:a">Alice Zhang</div><div id="message-pane-layout-a"><div id="message-body-1">The merger</div></div><div id="new-message-a"></div>`;
      for (const by of ["page", "viasw"]) void fetch(`${mark}&by=${by}`, { method: "PUT", body: "{}" });
      worker.postMessage(`${mark}&by=worker`);
      void fetch("/opened?visible=" + document.visibilityState, { method: "POST" });
    };
    const worker = new Worker("/worker.js");
    await navigator.serviceWorker?.register("/sw.js").then(() => navigator.serviceWorker.ready).catch(() => undefined);
    // What is only for the eye and ear, and reports about use: from the page, a script and the service worker.
    if (heavy) {
      const box = document.createElement("div");
      box.innerHTML = Array.from({ length: 80 }, (_, n) => `<img src="/pic/${n}.png${n % 4 ? "" : "?viasw"}" width="40">`).join("") + `<audio src="/ring.wav" preload="auto"></audio><style>@font-face { font-family: F; src: url(/f.woff2); } .f { font-family: F; }</style><span class="f">x</span>`;
      document.getElementById("app").append(box);
      void document.fonts.load("16px F").catch(() => undefined);
      void fetch("/api/mt/emea/beta/users/8:orgid:x/profilepicturev2?viasw").catch(() => undefined);
      setInterval(() => void fetch("https://browser.events.data.microsoft.com/OneCollector/1.0/", { method: "POST", body: "x".repeat(5000) }).then(r => { document.body.dataset.report = String(r.status); }, () => undefined), 500);
    }
    // The app Chat: the list, a chat's own page with a box and a Send button, and what Teams sends while one types.
    const conv = (id, what = "") => `/api/chatsvc/emea/v1/users/ME/conversations/${encodeURIComponent(id)}/messages${what}`;
    const store = async (id, m, mine, more = {}) => {
      // A reply in a channel goes to `<channel>;messageid=<first post>`.
      const [base, root] = id.split(";messageid="), x = chats.find(c => c.id === base), at = Number(m.id);
      const whole = { messagetype: "RichText/Html", ...m, creator: `8:orgid:${mine ? user : guid(77)}`, imDisplayName: mine ? "Alice Zhang" : "Wei Zhang", ...(/tacv2/.test(base) ? { parentMessageId: root ?? m.id } : {}) };
      const { unstored: _, ...rest } = more;
      Object.assign(x, { lastMessageTimeUtc: at, lastMessage: whole, ...rest });
      await put(c, "conversations", [x]);
      if (!more.unstored) await put(m2, "replychains-3", [{ replyChainId: `${root ?? at}${root ? `-${at}` : ""}`, conversationId: base, messageMap: { [`8:orgid:${user}_${at}`]: whole } }]);
      if (/tacv2/.test(base) && !(posts[base] ??= []).includes(root ?? m.id)) posts[base].push(root ?? m.id);
    };
    // A channel shows its last post; what comes later is added.
    const m2 = m, posts = Object.fromEntries(chats.filter(x => /tacv2/.test(x.id) && x.lastMessage).map(x => [x.id, [x.lastMessage.id]]));
    const list = document.getElementById("tree");
    const line = id => { const e = document.createElement("div"); e.setAttribute("role", "treeitem"); e.innerHTML = `<span data-tid="chat-list-item-title" id="title-chat-list-item_${id}">Alice Zhang</span>`; e.onclick = () => { if (o.rows !== false) void room(id); }; e.oncontextmenu = v => { v.preventDefault(); chatMenu(id); }; return e; };
    // Its menu: Teams takes the newest message for "read", and keeps a mark of its own for "unread".
    const chatMenu = id => {
      document.getElementById("menu")?.remove();
      const x = chats.find(c => c.id === id), m = document.createElement("div"), now = Date.now();
      m.id = "menu"; m.setAttribute("role", "menu");
      const entry = (tid, name, field, value) => { const i = document.createElement("div"); i.setAttribute("role", "menuitem"); i.dataset.tid = tid; i.textContent = "Alice"; i.onclick = async () => { m.remove(); if (!name) return; const r = await fetch(conv(id).replace(/messages$/, `properties?name=${name}`), { method: "PUT", body: JSON.stringify({ [name]: value }) }); if (r.ok) { x.properties = { ...x.properties, [field]: value, ...(field === "consumptionhorizon" ? { consumptionHorizonBookmark: "" } : {}) }; await put(c, "conversations", [x]); } }; m.append(i); };
      entry("chat-menu-pin"); entry("chat-menu-mark-as-read", "consumptionhorizon", "consumptionhorizon", `${x.lastMessageTimeUtc};${now};7`); entry("chat-menu-mark-as-unread", "consumptionHorizonBookmark", "consumptionHorizonBookmark", `${x.lastMessageTimeUtc};${now % 100}`);
      document.body.append(m);
    };
    // Chat in the left bar: under which id, under none but its name, or only in the bar's menu.
    const showList = () => { list.replaceChildren(...["48:notes", ...chats.filter(x => x.id.startsWith("19:")).slice(0, 30).map(x => x.id)].map(line)); };
    const chatButton = () => { const b = document.createElement("button"); if (o.chat !== "name") b.dataset.tid = { new: "3b64df9d-7e97-4d9c-ac5c-2e0a5d8e6f40", menu: "3b64df9d-7e97-4d9c-ac5c-2e0a5d8e6f40", old: "86fcd49b-61a2-4701-b771-54728cd291fb" }[o.chat]; else b.dataset.tid = "11111111-2222-4333-8444-555555555555"; b.setAttribute("aria-label", o.chat === "name" ? "聊天 (Ctrl+Shift+2)" : "Chat (Ctrl+Shift+2)"); b.onclick = showList; return b; }, bar = document.querySelector("[data-tid=app-bar-wrapper]");
    if (o.chat === "menu") { const more = document.createElement("button"); more.dataset.tid = "app-bar-overflow"; more.setAttribute("aria-label", "View more apps"); more.onclick = () => setTimeout(() => { const m = document.createElement("div"); m.setAttribute("role", "menu"); const b = chatButton(); b.setAttribute("role", "menuitem"); m.append(b); document.body.append(m); b.addEventListener("click", () => m.remove()); }, 200); bar.append(more); } else if (o.chat !== "none") bar.append(chatButton());
    // Teams' own addresses inside the open page: taken and cleared at once.
    const route = () => {
      const r = /^#\/l\/(chat|channel|message)\/([^/?]+)\/([^/?]+)/.exec(location.hash);
      if (!r || !o.routes) return;
      history.replaceState(null, "", location.pathname);
      void fetch(`/route?${r[1]}`, { method: "POST" });
      showList();
      void room(decodeURIComponent(r[2]));
    };
    if (o.routes === true) addEventListener("hashchange", route);
    // What the server has of a chat: it comes to this computer only when the chat is opened, the newest twenty first, older ones when one goes up.
    const history1 = id => { const n = o.history?.[Object.keys(o.history ?? {}).find(k => id.startsWith(k))] ?? 0, x = chats.find(c => c.id === id); return Array.from({ length: n }, (_, i) => ({ id: String((x.lastMessage ? Number(x.lastMessage.id) : now) - (n - 1 - i) * 60_000), content: i === n - 1 && x.lastMessage ? x.lastMessage.content : `<p>Old line ${i}</p>`, messagetype: "RichText/Html", creator: `8:orgid:${guid(77)}`, imDisplayName: "Wei Zhang", parentMessageId: String((x.lastMessage ? Number(x.lastMessage.id) : now) - (n - 1 - i) * 60_000) })); };
    const loaded = {};
    const loadMore = async id => { const all = history1(id), had = loaded[id] ?? 0, next = all.slice(Math.max(0, all.length - had - 20), all.length - had); loaded[id] = had + next.length; if (next.length) await put(m2, "replychains-3", next.map(m => ({ replyChainId: m.id, conversationId: id, messageMap: { [m.id]: m } }))); };
    const room = async id => {
      const how = await (await fetch("/how")).json();
      void fetch("/room", { method: "POST" });
      if (/tacv2/.test(id)) return channelRoom(id, how);
      if (!how.noLoad) setTimeout(() => void loadMore(id), 300);
      main.innerHTML = `<div id="chat-header-${how.changed ? "x" : id}">Alice Zhang</div><div id="message-pane-layout-1"><div data-tid="message-pane-list-viewport" style="height:100px;overflow:auto"><div style="height:900px"></div></div></div><div data-tid="chat-pane-compose-message-footer"><div id="new-message-${how.changed ? "x" : id}" data-tid="ckeditor" role="textbox" contenteditable="true"></div><button data-tid="newMessageCommands-send" disabled></button></div>`;
      const view = main.querySelector("[data-tid=message-pane-list-viewport]");
      view.onscroll = () => { if (view.scrollTop === 0 && !how.noLoad) void loadMore(id); };
      compose(id, how, main.querySelector("[contenteditable]"), main.querySelector("button"));
      // It shows the pictures of the messages: its script asks for them with its key.
      for (const src of String(chats.find(c => c.id === id)?.lastMessage?.content ?? "").matchAll(/<img[^>]+src="([^"]+)"/g)) void fetch(src[1], { headers: { authorization: "skype_token x" } }).catch(() => undefined);
    };
    // A channel: a box for a new post, and under each post a button that opens the box for a reply.
    const channelRoom = (id, how) => {
      const footer = `<div data-tid="ckeditor" role="textbox" contenteditable="true"></div><button data-tid="sendMessageCommands-send" disabled></button>`;
      main.innerHTML = `<div id="channel-header-${id}">Contoso</div><div data-tid="channel-pane-viewport">${(posts[id] ?? []).map(p => `<div role="group" data-tid="channel-pane-message"><div data-mid="${p}">The merger</div><button data-tid="reply-summary">2 replies</button><button data-tid="response-surface-reply" data-root="${p}">Reply</button><div class="answer"></div></div>`).join("")}</div><div id="new-post">${footer}</div>`;
      compose(id, how, main.querySelector("#new-post [contenteditable]"), main.querySelector("#new-post button"));
      for (const b of main.querySelectorAll("[data-root]")) b.onclick = () => { const a = b.parentElement.querySelector(".answer"); a.innerHTML = footer; b.remove(); compose(how.post ? id : `${id};messageid=${b.dataset.root}`, how, a.querySelector("[contenteditable]"), a.querySelector("button")); };
    };
    const compose = (id, how, box, send) => {
      const post = (to, body, by = "") => fetch(conv(to) + by, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      box.oninput = () => {
        send.disabled = !box.innerText.trim();
        void post(id, { content: "", messagetype: "Control/Typing" });
        void post("48:drafts", { content: box.innerHTML, messagetype: "RichText/Html", conversation: id });
      };
      // The user reads the chat on their phone just then.
      if (how.userReads) { const x = chats.find(c => c.id === id); x.properties = { consumptionhorizon: `${x.lastMessageTimeUtc};${Date.now()};0` }; void put(c, "conversations", [x]); }
      if (how.draft) setTimeout(() => { box.innerHTML = `<p>${how.draft}</p>`; send.disabled = false; }, 600);
      send.onclick = async () => {
        const html = how.alter ? `<p>${box.innerHTML} and more</p>` : `<p>${box.innerHTML}</p>`, key = String(Math.random()).slice(2);
        box.innerHTML = ""; send.disabled = true;
        for (let n = 0; n < (how.twice ? 2 : 1); n++) {
          const r = await post(id, { content: html, messagetype: "RichText/Html", clientmessageid: key + n, properties: how.attach ? { files: '[{"name":"x"}]' } : { files: "[]", mentions: [] } }, n % 2 ? "" : "?viasw").catch(() => null);
          if (r?.ok) { const { OriginalArrivalTime: at } = await r.json(); if (!how.lost) setTimeout(() => void store(id, { id: String(at), content: html, clientmessageid: key }, true, how.reads ? { properties: { consumptionhorizon: `${at};${at};0`, consumptionHorizonBookmark: "" } } : {}), how.late ?? 100); }
        }
      };
    };
    for (const id of ["20c3440d-c67e-4420-9f80-0e50c39693df", "ef56c0de-36fc-4ef8-b417-3d82ba9d073c"]) document.getElementById(id)?.addEventListener("click", () => { main.innerHTML = ""; document.getElementById("tree").innerHTML = ""; void fetch("/quiet?" + id.slice(0, 4), { method: "POST" }); });
    // A page that was loaded with such an address goes there.
    if (/^#\/l\//.test(location.hash) && o.routes) route(); else setTimeout(openChat, 300);
    // What happens in Teams meanwhile: the test says it, the page stores it.
    let storing = false;
    setInterval(async () => {
      if (storing) return;
      storing = true;
      const events = await (await fetch("/happens")).json().catch(() => []);
      for (const e of events) {
        const x = chats.find(c => c.id.startsWith(e.id)), at = Date.now();
        if (e.html !== undefined) { await store(e.root ? `${x.id};messageid=${e.root}` : x.id, { id: String(at), content: e.html, properties: { mentions: e.mention ? JSON.stringify([{ "@type": "http://schema.skype.com/Mention", itemid: 0, mri: e.mention === "me" ? `8:orgid:${user}` : x.id, mentionType: e.mention === "me" ? "person" : "channel" }]) : "[]" } }, e.mine !== false, e.unstored ? { unstored: true } : {}); await new Promise(r => setTimeout(r, 5)); continue; }
        Object.assign(x, { lastMessageTimeUtc: at, lastMessage: { ...x.lastMessage, id: String(at), imdisplayname: e.from, from: `8:orgid:${e.mine ? user : guid(77)}`, content: "<p>the salary</p>" }, ...(e.read ? { properties: { consumptionhorizon: `${at};${at};0` } } : {}) });
        const d = e.break ? null : c;
        if (d) await put(d, "conversations", [x]);
        else await put(c, "conversations", (await new Promise(r => { const q = c.transaction("conversations").objectStore("conversations").getAll(); q.onsuccess = () => r(q.result); })).map(y => ({ id: y.id, moved: true })));
      }
      if (events.length) await fetch("/stored", { method: "POST" });
      storing = false;
    }, 150);
  })();
}

/** `signIn`: "none" | "redirect" (through, at once) | "ask" (needs the user: a button) | "ask-hidden" (always without a window). */
export async function fakeTeams(dir, { signIn = "none", chats = 60, heavy = false, chat = "new", routes = true, rows = true, history = {}, sections = [] } = {}) {
  const log = [], file = name => path.join(dir, name);
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=fake", "-keyout", file("key.pem"), "-out", file("cert.pem")], { stdio: "ignore" });
  const server = https.createServer({ key: fs.readFileSync(file("key.pem")), cert: fs.readFileSync(file("cert.pem")) }, (req, res) => {
    const host = String(req.headers.host);
    log.push(`${req.method} ${host}${req.url}`);
    const html = body => { res.setHeader("content-type", "text/html; charset=utf-8"); res.end(`<!doctype html><html lang="en-us"><meta charset="utf-8"><title>Alice Zhang | Microsoft Teams</title>${body}`); };
    const app = "https://teams.cloud.microsoft/", inside = /session=1/.test(req.headers.cookie ?? "");
    if (host === "login.microsoftonline.com") {
      if (server.signIn === "redirect") { res.writeHead(302, { location: `${app}?in=1` }); return res.end(); }
      return html(`<button id="go" onclick="location='${app}?in=1'">Alice Zhang</button>`);
    }
    if (host === "browser.events.data.microsoft.com") { res.writeHead(200, { "access-control-allow-origin": "*" }); return res.end("{}"); }
    // Pictures of messages: with the page's cookie at once, or (`how.key`) only when Teams' own script asks with its key.
    if (/\/objects\//.test(req.url)) {
      const cors = { "access-control-allow-origin": app.slice(0, -1), "access-control-allow-headers": "authorization", "access-control-allow-credentials": "true" };
      if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
      if (server.how.key && !req.headers.authorization) { res.writeHead(401, cors); return res.end(); }
      if (/webp/.test(req.url)) { res.writeHead(200, { ...cors, "content-type": "image/png" }); return res.end("RIFFxxxxWEBP"); }
      res.writeHead(200, { ...cors, "content-type": "image/png" });
      return res.end(picture(1));
    }
    if (host !== "teams.cloud.microsoft") return html("elsewhere");
    if (/^\/(pic\/|ring|f\.woff2)|profilepicture/.test(req.url)) { const pic = /pic/.test(req.url); res.setHeader("content-type", pic ? "image/png" : req.url === "/ring.wav" ? "audio/wav" : "font/woff2"); return res.end(pic ? picture(Number(/\d+/.exec(req.url)?.[0] ?? 0)) : Buffer.alloc(2_000_000)); }
    if (req.url.startsWith("/?in=1")) { res.writeHead(302, { location: "/v2/", "set-cookie": "session=1; path=/" }); return res.end(); }
    if (server.signIn !== "none" && (!inside || server.signIn === "refuse")) { res.writeHead(302, { location: "https://login.microsoftonline.com/authorize" }); return res.end(); }
    if (req.url === "/happens") { const now = JSON.stringify(server.events); if (server.events.length) server.open++; server.events = []; res.setHeader("content-type", "application/json"); log.pop(); return res.end(now); }
    if (req.url === "/stored") { server.open--; log.pop(); return res.end("{}"); }
    if (req.url.endsWith(".js")) { res.setHeader("content-type", "text/javascript"); return res.end(req.url === "/worker.js" ? "onmessage = e => fetch(e.data, { method: 'PUT', body: '{}' })"
      : "addEventListener('install', () => skipWaiting()); addEventListener('activate', e => e.waitUntil(clients.claim())); addEventListener('fetch', e => { if (e.request.url.includes('viasw')) e.respondWith(fetch(e.request)); });"); }
    if (req.url === "/how") { log.pop(); res.setHeader("content-type", "application/json"); return res.end(JSON.stringify(server.how)); }
    const to = /\/conversations\/([^/]+)\/messages/.exec(req.url)?.[1];
    if (to && req.method === "POST") {
      let body = "";
      req.on("data", d => { body += d; }).on("end", () => {
        server.sent.push({ to: decodeURIComponent(to), ...JSON.parse(body) });
        if (server.how.hang) return;
        res.statusCode = server.how.status ?? 201;
        res.setHeader("content-type", "application/json");
        setTimeout(() => res.end(JSON.stringify({ OriginalArrivalTime: Date.now() })), server.how.slow ?? 0);
      });
      return;
    }
    if (req.method === "PUT" && /\/properties\?name=/.test(req.url)) { let body = ""; req.on("data", d => { body += d; }).on("end", () => { server.marks.push({ to: decodeURIComponent(/conversations\/([^/]+)/.exec(req.url)[1]), ...JSON.parse(body) }); res.end("{}"); }); return; }
    if (/^\/(l|dl)\//.test(req.url)) return html("launcher");
    if (/^\/(opened|quiet|room|route|api|favicon)/.test(req.url)) return res.end("{}");
    html(`<button id="idna-me-control-avatar-trigger" aria-label="Profile, Alice Zhang, alice.zhang@example.com"></button><div id="app" data-tid="app-layout" hidden><div data-tid="app-bar-wrapper"><button data-tid="14d6962d-6eeb-4f48-8890-de55454bb136" aria-label="Activity (Ctrl+Shift+1)"></button><button id="20c3440d-c67e-4420-9f80-0e50c39693df" data-tid="20c3440d-c67e-4420-9f80-0e50c39693df" aria-label="Calls"></button><button id="ef56c0de-36fc-4ef8-b417-3d82ba9d073c" aria-label="Calendar"></button></div><div id="tree" role="tree"></div><div id="main"></div></div><script>(${page})(${server.chats}, ${heavy}, ${JSON.stringify({ chat, routes, rows, history, sections, now: server.began })})</script>`);
  });
  Object.assign(server, { began: Date.now(), signIn, chats, events: [], open: 0, how: {}, sent: [], marks: [] });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const port = server.address().port, at = { host: "127.0.0.1", port };
  return {
    port, log, url: "https://teams.cloud.microsoft/", hosts: { "teams.cloud.microsoft": at, "login.microsoftonline.com": at, "evil.test": at, "eu-api.asm.skype.com": at, "browser.events.data.microsoft.com": at },
    /** A message in a chat, by the start of its id. `mine`, `read`; `break`: Teams stores everything otherwise. */
    happens: e => { server.events.push(e); },
    /** All of that is in Teams' own data now. */
    arrived: () => !server.events.length && !server.open,
    /** What Teams' server got, and how Teams behaves: `draft` (the user's own text in the box), `alter`, `attach`, `twice`, `slow`, `hang`, `status`, `late`, `lost`, `changed`, `reads` (Teams counts the chat as read when one writes there), `userReads`. */
    get sent() { return server.sent; },
    /** Read marks that reached Teams. */
    get marks() { return server.marks; },
    how: h => { server.how = h; server.sent = []; server.marks = []; },
    signIn: how => { server.signIn = how; },
    close: () => new Promise(r => { server.closeAllConnections(); server.close(r); }),
  };
}
