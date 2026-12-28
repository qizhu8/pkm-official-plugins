// A web server that behaves like Teams on the web as far as PKM's code looks: a sign-in on another host, IndexedDB
// databases in the shape two open-source projects describe, and a page with a chat list. Every private thing in it is in
// SECRETS, so a test can say that none of them comes out. It has the real addresses, reached through the test's proxy, with a
// certificate of its own.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";

export const SECRETS = ["Alice", "Zhang", "Wei", "Contoso", "merger", "salary", "72000", "alice.zhang", "example.com", "fabrikam", "0f5cc6f1", "a1b2c3", "eyJ", "Falcon", "secretreaction", "1700000", "hush", "7421"];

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
    chats.push({ id: "48:notes", type: "Thread", lastMessageTimeUtc: now, chatTitle: { shortTitle: "Alice Zhang (You)" }, threadProperties: { threadType: "streamofnotes" } });
    for (const s of ["calllogs", "mentions", "threads"]) chats.push({ id: `48:${s}`, type: "Thread", threadProperties: {} });
    const c = await open(`Teams:conversation-manager:react-web-client:${tenant}:${user}:en-us`, { conversations: "id" });
    await put(c, "conversations", chats);
    const old = await open(`Teams:conversation-manager:react-web-client:${tenant}:${user}:de-de`, { conversations: "id" });
    await put(old, "conversations", chats.slice(0, 5).map(x => ({ ...x, lastMessageTimeUtc: 1.6e12 })));
    const f = await open(`Teams:conversation-folder-manager:react-web-client:${tenant}:${user}:en-us`, { folders: "id" });
    await put(f, "folders", [{ id: "a1b2c3~Favorites", name: "Project Falcon", folderType: "UserDefined", conversations: chats.slice(0, 2).map(x => ({ id: x.id })) }]);
    const m = await open(`Teams:replychain-manager:react-web-client:${tenant}:${user}:en-us`, { replychains: "replyChainId" });
    await put(m, "replychains", chats.slice(0, 12).map(x => ({ replyChainId: x.lastMessage?.id ?? "1", conversationId: x.id, messageMap: { [`8:orgid:${user}_7421`]: { id: "1", content: "the merger", creator: `8:orgid:${user}` } } })));
    localStorage.setItem("msal.token", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhbGljZSJ9.c2VjcmV0LXNpZ25hdHVyZQ");
    const tree = document.getElementById("tree");
    for (const x of chats.slice(0, 20)) {
      const e = document.createElement("div");
      e.setAttribute("role", "treeitem");
      e.setAttribute("data-tid", "chat-list-item");
      e.id = `menur${Math.random().toString(36).slice(2, 5)}`;
      e.innerHTML = `<span data-tid="chat-list-item-title" id="title-chat-list-item_${x.id}">Alice Zhang</span><span data-tid="falcon-7421-badge">3</span>`;
      e.onclick = () => { document.title = "OPENED"; void fetch("/opened", { method: "POST" }); };
      tree.append(e);
    }
    document.getElementById("app").hidden = false;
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
    if (req.url === "/opened" || req.url === "/favicon.ico") return res.end();
    html(`<button id="idna-me-control-avatar-trigger" aria-label="Profile, Alice Zhang, alice.zhang@example.com"></button><div id="app" data-tid="app-layout" hidden><div id="tree" role="tree"></div></div><script>(${page})(${server.chats})</script>`);
  });
  Object.assign(server, { signIn, chats });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const port = server.address().port, at = { host: "127.0.0.1", port };
  return {
    port, log, url: "https://teams.cloud.microsoft/", hosts: { "teams.cloud.microsoft": at, "login.microsoftonline.com": at, "evil.test": at },
    signIn: how => { server.signIn = how; },
    close: () => new Promise(r => { server.closeAllConnections(); server.close(r); }),
  };
}
