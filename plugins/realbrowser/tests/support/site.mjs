// Local pages for the end-to-end tests (served on 127.0.0.1, reached as http://site.test/ through the test proxy).
import http from "node:http";

const page = (title, body, script = "") => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}<script>${script}</script></body></html>`;

const PAGES = {
  "/": page("Home", `<h1>Test site</h1>
    <label for="name">Name</label> <input id="name" name="name">
    <button id="go" type="button" onclick="document.getElementById('out').textContent = 'hello ' + document.getElementById('name').value">Greet</button>
    <div id="out">idle</div><div id="keys"></div><div id="ctx"></div>
    <a href="/submit.html">Send a message</a> <a href="/login.html">Sign in</a> <a id="away" href="http://away.test/">Elsewhere</a>`,
    `addEventListener("keydown", e => { if (e.ctrlKey || e.metaKey) document.getElementById("keys").textContent = (e.ctrlKey ? "ctrl+" : "") + e.key.toLowerCase(); });
     addEventListener("contextmenu", e => { e.preventDefault(); document.getElementById("ctx").textContent = "context " + e.button; });`),
  "/live.html": page("Live", `<input id="box" aria-label="box" style="position:fixed;left:0;top:0;width:100%;height:50%;font-size:40px"><div id="echo" style="position:fixed;top:60%">empty</div>`,
    `document.getElementById("box").oninput = e => { document.getElementById("echo").textContent = "typed " + e.target.value; };`),
  "/env.html": page("Env", `<pre id="env">…</pre>`,
    `document.getElementById("env").textContent = JSON.stringify({ tz: Intl.DateTimeFormat().resolvedOptions().timeZone, locale: Intl.DateTimeFormat().resolvedOptions().locale, languages: navigator.languages });`),
  // What a page's first script finds.
  "/early.html": `<!doctype html><html><head><script>document.title = "badge " + !!document.querySelector("pkm-badge")</script></head><body></body></html>`,
  "/submit.html": page("Send", `<form action="/sent" method="post"><textarea name="msg"></textarea><button id="send" type="submit">Send</button></form>`),
  "/login.html": page("Sign in", `<form action="/sent" method="post"><input name="user"><input id="password" name="password" type="password"><button type="submit">Sign in</button></form>`),
  "/upload.html": page("Upload", `<input id="f" type="file"><div id="out">none</div>`,
    `document.getElementById("f").onchange = async e => { const f = e.target.files[0]; document.getElementById("out").textContent = f.name + ":" + (await f.text()); };`),
  "/tone.html": page("Tone", `<div id="state">starting</div>`,
    `const ctx = new AudioContext(); const o = ctx.createOscillator(); o.frequency.value = 440; const g = ctx.createGain(); g.gain.value = 0.5;
     o.connect(g).connect(ctx.destination); o.start(); ctx.resume().then(() => { document.getElementById("state").textContent = ctx.state; });`),
  // Sets what the identity inspector shows: a cookie (also from the server), local and session storage, an IndexedDB
  // database, an icon; opens pages in new tabs (target=_blank and window.open).
  "/store.html": `<!doctype html><html><head><meta charset="utf-8"><title>Store</title><link rel="icon" type="image/png" href="/icon.png"></head><body>
    <a id="pop" href="/live.html" target="_blank" style="position:fixed;left:0;top:0;width:300px;height:80px;display:block">New tab link</a><h1 style="margin-top:100px">Store</h1> <button id="open" type="button" onclick="window.open('/env.html')">window.open</button>
    <div id="state">…</div><script>
      document.cookie = "visitor=ada-lovelace-1815; path=/; max-age=3600; samesite=lax";
      localStorage.setItem("theme", "dark"); localStorage.setItem("token", "s3cr3t-local-token");
      sessionStorage.setItem("cart", "3 items");
      const req = indexedDB.open("shop", 2); req.onupgradeneeded = () => req.result.createObjectStore("orders");
      req.onsuccess = () => { document.getElementById("state").textContent = "stored"; fetch("/cookie?set=server%3Done"); };
    </script></body></html>`,
  "/app-frame.html": page("Frame", "", `new Worker("/worker.js").onmessage = e => e.data.nested && parent.postMessage({ frame: e.data.nested }, "*");`),
  // Listens until stopped. Reads the microphone track frame by frame (insertable streams: no timers, no starving
  // ScriptProcessor) and shows the dominant tone of the latest 0.2 s that was not silence, and how much it heard.
  "/mic.html": page("Microphone", `<button id="rec" type="button">Record</button><div id="freq">none</div><div id="heard">0</div>`,
    `document.getElementById("rec").onclick = async () => {
       const out = document.getElementById("freq"), heard = document.getElementById("heard");
       try {
         const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
         const reader = new MediaStreamTrackProcessor({ track: stream.getAudioTracks()[0] }).readable.getReader();
         out.textContent = "listening";
         let recent = [], total = 0;
         for (;;) {
           const { value, done } = await reader.read();
           if (done) break;
           const rate = value.sampleRate, f = new Float32Array(value.numberOfFrames);
           value.copyTo(f, { planeIndex: 0, format: "f32-planar" }); value.close();
           if (!f.some(x => Math.abs(x) > 0.05)) continue;
           total += f.length; heard.textContent = String(Math.floor(total / rate * 10) / 10);
           recent.push(...f); if (recent.length > rate / 5) recent = recent.slice(-Math.floor(rate / 5));
           if (recent.length < rate / 5) continue;
           const strength = hz => { const k = 2 * Math.cos(2 * Math.PI * hz / rate); let s1 = 0, s2 = 0; for (const x of recent) { const s = x + k * s1 - s2; s2 = s1; s1 = s; } return s1 * s1 + s2 * s2 - k * s1 * s2; };
           out.textContent = "freq " + [440, 660, 880].map(hz => [hz, strength(hz)]).sort((a, b) => b[1] - a[1])[0][0];
         }
       } catch (e) { out.textContent = "error " + e.name; }
     };`),
};

// "/app.html": an app that starts only once everything it depends on answered (as Teams web does): a service worker, a
// shared worker, a dedicated worker with a worker of its own, and a cross-site iframe (localhost) that starts a worker.
// Each part writes how long it took; `document.title` becomes "started" at the end.
const APP = port => page("starting", `<pre id="parts"></pre>`, `
  const t0 = performance.now(), parts = window.parts = {}, seen = window.seen = {};
  const part = (name, start) => new Promise(done => start(v => { parts[name] = Math.round(performance.now() - t0); if (v?.lang) seen[name] = v; done(); }));
  Promise.all([
    part("dedicated", ok => { const w = new Worker("/worker.js"); w.onmessage = e => e.data.nested ? (parts.nested = Math.round(performance.now() - t0), seen.nested = e.data.nested) && dispatchEvent(new Event("nested")) : ok(e.data); }),
    part("nestedDone", ok => addEventListener("nested", () => ok(), { once: true })),
    part("shared", ok => { const w = new SharedWorker("/shared.js"); w.port.onmessage = e => ok(e.data); }),
    part("service", async ok => { await navigator.serviceWorker.register("/sw.js"); const r = await navigator.serviceWorker.ready; const c = new MessageChannel(); c.port1.onmessage = e => ok(e.data); r.active.postMessage("hi", [c.port2]); }),
    part("iframe", ok => { addEventListener("message", e => e.data.frame && ok(e.data.frame)); const f = document.createElement("iframe"); f.src = "http://localhost:${port}/app-frame.html"; document.body.append(f); }),
  ]).then(() => { document.title = "started"; });
  setInterval(() => { document.getElementById("parts").textContent = JSON.stringify({ parts, seen }); }, 100);`);
const SEES = `({ lang: navigator.languages.join(), tz: Intl.DateTimeFormat().resolvedOptions().timeZone })`;
const SCRIPTS = {
  "/worker.js": `postMessage(${SEES}); new Worker("/nested.js").onmessage = e => postMessage({ nested: e.data });`,
  "/nested.js": `postMessage(${SEES});`,
  "/shared.js": `onconnect = e => e.ports[0].postMessage(${SEES});`,
  "/sw.js": `oninstall = () => skipWaiting(); onactivate = e => e.waitUntil(clients.claim()); onmessage = e => e.ports[0].postMessage(${SEES});`,
};

// A 1×1 red PNG.
const ICON = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");

export async function startSite() {
  const posts = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/headers") { res.setHeader("content-type", "application/json"); return res.end(JSON.stringify(req.headers)); }
    if (url.pathname === "/cookie") {
      const set = url.searchParams.get("set");
      if (set) res.setHeader("set-cookie", `${set}; Path=/; Max-Age=3600`);
      res.setHeader("content-type", "text/plain");
      return res.end(`cookies: ${req.headers.cookie ?? ""}`);
    }
    if (url.pathname === "/icon.png") { res.setHeader("content-type", "image/png"); return res.end(ICON); }
    if (url.pathname === "/ip") { res.setHeader("content-type", "application/json"); return res.end(JSON.stringify({ ip: "198.51.100.9", country: "JP" })); }
    if (url.pathname === "/sent") {
      let body = "";
      req.on("data", d => { body += d; }).on("end", () => {
        if (req.method === "POST") posts.push(Object.fromEntries(new URLSearchParams(body)));
        res.setHeader("content-type", "text/html");
        res.end(page("Sent", "<p id='done'>sent</p>"));
      });
      return;
    }
    if (SCRIPTS[url.pathname]) { res.setHeader("content-type", "text/javascript"); return res.end(SCRIPTS[url.pathname]); }
    const body = url.pathname === "/app.html" ? APP(server.address().port) : PAGES[url.pathname];
    if (!body) { res.statusCode = 404; return res.end("not found"); }
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(body);
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  return { port, posts, url: p => `http://127.0.0.1:${port}${p}`, close: () => new Promise(r => { server.closeAllConnections(); server.close(() => r()); }) };
}
