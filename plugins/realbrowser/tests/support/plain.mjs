// What a web page can tell about the browser it is in: one page of our own, and the same as a frame of another site in it. No other
// site is asked. Used by plain.e2e.test.mjs and by tests/perf/plain-matrix.mjs.
import http from "node:http";

const PAGE = `<!doctype html><html><head><title>What a page sees</title></head><body><script>
const own = () => { const f = document.createElement("iframe"); document.body.append(f); const clean = new Set(Object.getOwnPropertyNames(f.contentWindow)); f.remove(); return Object.getOwnPropertyNames(window).filter(k => !clean.has(k) && !/^(own|look|PART|\\d+)$/.test(k)); };
async function look() {
  const n = navigator, o = Intl.DateTimeFormat().resolvedOptions(), tryIt = async f => { try { return await f(); } catch (e) { return "error: " + e.name; } };
  const gl = kind => tryIt(() => { const c = document.createElement("canvas").getContext(kind), d = c.getExtension("WEBGL_debug_renderer_info"); return c.getParameter(d.UNMASKED_RENDERER_WEBGL); });
  // Whether somebody listens to the console: an object is looked at only then.
  let heard = 0; console.debug(Object.defineProperty(new Error(), "stack", { get() { heard++; return ""; } }));
  const ice = await tryIt(() => new Promise(done => { const p = new RTCPeerConnection(), kinds = []; p.createDataChannel("x"); p.onicecandidate = e => { if (e.candidate?.candidate) kinds.push(e.candidate.type + "/" + e.candidate.protocol); else if (!e.candidate) { p.close(); done(kinds.sort().join(",") || "none"); } }; p.createOffer().then(x => p.setLocalDescription(x)); setTimeout(() => done(kinds.sort().join(",") || "none"), 2500); }));
  document.cookie = "look=1; SameSite=None; Secure"; const there = await (await fetch("/echo", { cache: "no-store" })).json(), hints = n.userAgentData ? await n.userAgentData.getHighEntropyValues(["fullVersionList", "platformVersion", "architecture"]) : null;
  return {
    webdriver: n.webdriver, userAgent: n.userAgent, brands: n.userAgentData?.brands.map(b => b.brand + " " + b.version).sort().join(", "), fullVersion: hints?.fullVersionList.map(b => b.brand + " " + b.version).sort().join(", "), platform: n.platform + " / " + hints?.platform,
    "header sec-ch-ua": there["sec-ch-ua"]?.split(", ").sort().join(", "), "header user-agent is the same": there["user-agent"] === n.userAgent, "header accept-language": there["accept-language"], languages: n.languages.join(","), locale: o.locale, "time zone": o.timeZone, "offset fits the time zone": -new Date().getTimezoneOffset() === (() => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: o.timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(new Date()).map(x => [x.type, x.value])); return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(Date.now() / 60000) * 60000) / 60000); })(), "clock differs by over 5 s": Math.abs(Date.now() - there.now) > 5000,
    cookies: n.cookieEnabled, "cookie comes back": /look=1/.test(there.cookie ?? ""), "local storage": await tryIt(() => { localStorage.x = 1; return localStorage.x === "1"; }), "storage access": await tryIt(() => document.hasStorageAccess()), "indexed db": await tryIt(() => new Promise((y, no) => { const r = indexedDB.open("x"); r.onsuccess = () => y(true); r.onerror = no; })),
    "chrome object": Object.keys(window.chrome ?? {}).sort().join(","), plugins: n.plugins.length, pdf: n.pdfViewerEnabled, webgl: await gl("webgl"), webgl2: await gl("webgl2"), webgpu: await tryIt(async () => { const a = await n.gpu?.requestAdapter(); return a ? a.info.vendor + " " + a.info.architecture : "none"; }), "web audio": await tryIt(() => new OfflineAudioContext(1, 64, 44100).startRendering().then(b => b.length)),
    webrtc: ice, notifications: Notification.permission, "permission says": await tryIt(() => n.permissions.query({ name: "notifications" }).then(r => r.state)), "console is listened to": heard > 0, "own globals": own().filter(k => k !== "PART").join(","), "foreign elements": [...document.querySelectorAll("*")].filter(e => !/^(HTML|HEAD|TITLE|BODY|SCRIPT|IFRAME)$/.test(e.tagName)).map(e => e.localName).join(","), "foreign attributes": [...document.documentElement.attributes].map(a => a.name).join(","),
    cores: n.hardwareConcurrency, memory: n.deviceMemory, "reduced motion": matchMedia("(prefers-reduced-motion: reduce)").matches, visible: document.visibilityState, "window bigger than page": outerHeight - innerHeight > 60, dpr: devicePixelRatio, "touch points": n.maxTouchPoints,
  };
}
const PART = window === top ? "page" : "frame";
(async () => { if (PART === "page") document.body.append(Object.assign(document.createElement("iframe"), { src: location.href.replace("127.0.0.1", "localhost") })); const r = await look(); await fetch("/seen", { method: "POST", body: JSON.stringify({ part: PART, id: new URLSearchParams(location.search).get("id"), r }) }); if (PART === "page") document.title = "seen"; })();
</script></body></html>`;

/** Serves the page; `seen(id)` waits for what it and its frame saw. */
export async function plainSite(t) {
  const got = new Map(), server = http.createServer((q, r) => {
    if (q.url === "/echo") { r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ ...q.headers, now: Date.now() })); return; }
    if (q.url === "/seen") { let b = ""; q.on("data", d => { b += d; }).on("end", () => { const { id, part, r: seen } = JSON.parse(b); got.set(id, { ...got.get(id), [part]: seen }); r.end(); }); return; }
    r.setHeader("content-type", "text/html; charset=utf-8"); r.end(q.url.startsWith("/look") ? PAGE : "<!doctype html><title>Other</title>");
  });
  await new Promise(r => server.listen(0, r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, look: id => `${url}/look?id=${id}`, seen: async (id, ms = 20_000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 50))) { const x = got.get(id); if (x?.page && x.frame) return x; } throw new Error(`nothing seen for ${id}: ${JSON.stringify(Object.keys(got.get(id) ?? {}))}`); } };
}
/** What differs, by property: `{ page: { webdriver: [plain, this] } }`. */
export const differs = (plain, is) => Object.fromEntries(["page", "frame"].map(p => [p, Object.fromEntries(Object.keys(plain[p]).filter(k => JSON.stringify(plain[p][k]) !== JSON.stringify(is[p][k])).map(k => [k, [plain[p][k], is[p][k]]]))]));
