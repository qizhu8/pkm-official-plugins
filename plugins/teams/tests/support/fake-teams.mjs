// A web server that behaves like Teams on the web as far as PKM's code looks: a sign-in on another host, IndexedDB
// databases in the shape two open-source projects describe, and a page with a chat list. Every private thing in it is in
// SECRETS, so a test can say that none of them comes out. It has the real addresses, reached through the test's proxy, with a
// certificate of its own.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";

export const SECRETS = ["Alice", "Zhang", "Wei", "Contoso", "merger", "salary", "72000", "alice.zhang", "example.com", "fabrikam", "0f5cc6f1", "a1b2c3", "eyJ", "Falcon", "secretreaction", "1700000", "hush", "7421", "Kim", "Orion"];

function page(big) {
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
    const now = Date.now(), chats = Array.from({ length: big }, (_, n) => chat(n + 1, now));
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
    await put(f, "folders", [{ id: "a1b2c3~Favorites", name: "Project Falcon", folderType: "UserDefined", conversations: chats.slice(0, 2).map(x => ({ id: x.id })) }]);
    const p = await open(`Teams:profiles:react-web-client:${tenant}:${user}:en-us`, { profiles: "mri" });
    await put(p, "profiles", [{ mri: `8:orgid:${guid(90)}`, displayName: "Kim Falcon", email: "kim@example.com", jobTitle: "Merger" }, ...[70, 71, 72].map(n => ({ mri: `8:orgid:${guid(n)}`, displayName: "Zhang Wei", email: "z@example.com" }))]);
    const m = await open(`Teams:replychain-manager:react-web-client:${tenant}:${user}:en-us`, { replychains: "replyChainId", "replychains-3": "replyChainId" });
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
    for (const id of ["20c3440d-c67e-4420-9f80-0e50c39693df", "ef56c0de-36fc-4ef8-b417-3d82ba9d073c"]) document.getElementById(id)?.addEventListener("click", () => { main.innerHTML = ""; document.getElementById("tree").innerHTML = ""; void fetch("/quiet?" + id.slice(0, 4), { method: "POST" }); });
    setTimeout(openChat, 300);
    // What happens in Teams meanwhile: the test says it, the page stores it.
    setInterval(async () => {
      for (const e of await (await fetch("/happens")).json()) {
        const x = chats.find(c => c.id.startsWith(e.id)), at = Date.now();
        Object.assign(x, { lastMessageTimeUtc: at, lastMessage: { ...x.lastMessage, id: String(at), imdisplayname: e.from, from: `8:orgid:${e.mine ? user : guid(77)}`, content: "<p>the salary</p>" }, ...(e.read ? { properties: { consumptionhorizon: `${at};${at};0` } } : {}) });
        const d = e.break ? null : c;
        if (d) await put(d, "conversations", [x]);
        else await put(c, "conversations", (await new Promise(r => { const q = c.transaction("conversations").objectStore("conversations").getAll(); q.onsuccess = () => r(q.result); })).map(y => ({ id: y.id, moved: true })));
      }
    }, 500);
  })();
}

/** `signIn`: "none" | "redirect" (through, at once) | "ask" (needs the user: a button) | "ask-hidden" (always without a window). */
export async function fakeTeams(dir, { signIn = "none", chats = 60 } = {}) {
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
    if (host !== "teams.cloud.microsoft") return html("elsewhere");
    if (req.url.startsWith("/?in=1")) { res.writeHead(302, { location: "/v2/", "set-cookie": "session=1; path=/" }); return res.end(); }
    if (server.signIn !== "none" && (!inside || server.signIn === "refuse")) { res.writeHead(302, { location: "https://login.microsoftonline.com/authorize" }); return res.end(); }
    if (req.url === "/happens") { const now = JSON.stringify(server.events); server.events = []; res.setHeader("content-type", "application/json"); log.pop(); return res.end(now); }
    if (req.url.endsWith(".js")) { res.setHeader("content-type", "text/javascript"); return res.end(req.url === "/worker.js" ? "onmessage = e => fetch(e.data, { method: 'PUT', body: '{}' })"
      : "addEventListener('install', () => skipWaiting()); addEventListener('activate', e => e.waitUntil(clients.claim())); addEventListener('fetch', e => { if (e.request.url.includes('viasw')) e.respondWith(fetch(e.request)); });"); }
    if (/^\/(opened|quiet|api|favicon)/.test(req.url)) return res.end("{}");
    html(`<button id="idna-me-control-avatar-trigger" aria-label="Profile, Alice Zhang, alice.zhang@example.com"></button><div id="app" data-tid="app-layout" hidden><button id="20c3440d-c67e-4420-9f80-0e50c39693df"></button><button id="ef56c0de-36fc-4ef8-b417-3d82ba9d073c"></button><div id="tree" role="tree"></div><div id="main"></div></div><script>(${page})(${server.chats})</script>`);
  });
  Object.assign(server, { signIn, chats, events: [] });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const port = server.address().port, at = { host: "127.0.0.1", port };
  return {
    port, log, url: "https://teams.cloud.microsoft/", hosts: { "teams.cloud.microsoft": at, "login.microsoftonline.com": at, "evil.test": at },
    /** A message in a chat, by the start of its id. `mine`, `read`; `break`: Teams stores everything otherwise. */
    happens: e => { server.events.push(e); },
    signIn: how => { server.signIn = how; },
    close: () => new Promise(r => { server.closeAllConnections(); server.close(r); }),
  };
}
