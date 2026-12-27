// A busy page for the measurements (tests/perf): it logs objects (200/s), makes small requests (100/s), reads a busy
// WebSocket (200 messages/s), starts four workers, animates, and reports its own numbers with window.report().
import crypto from "node:crypto";
import http from "node:http";

const BUSY = `<!doctype html><html><head><meta charset="utf-8"><title>Busy</title><style>
  .b { position: absolute; width: 60px; height: 60px; border-radius: 8px; background: linear-gradient(#46f, #f4a); will-change: transform } #long { position: absolute; top: 500px; width: 100% }</style></head>
  <body><div id="flag" style="position:fixed;left:0;top:0;width:80px;height:80px;background:#f00;z-index:9"></div><div id="stage"></div><div id="long"></div><script>
  const q = new URLSearchParams(location.search), noisy = q.get("quiet") === null, animate = q.get("still") === null;
  const stage = document.getElementById("stage"), boxes = [];
  if (animate) for (let i = 0; i < 80; i++) { const d = document.createElement("div"); d.className = "b"; stage.append(d); boxes.push(d); }
  document.getElementById("long").innerHTML = Array.from({ length: 400 }, (_, i) => "<p>Line " + i + " " + "lorem ipsum dolor sit amet ".repeat(4) + "</p>").join("");
  let frames = [], long = [], last = 0, workers = [], got = 0, ws = 0;
  new PerformanceObserver(l => long.push(...l.getEntries().map(e => e.duration))).observe({ entryTypes: ["longtask"] });
  requestAnimationFrame(function tick(t) { if (last) frames.push(t - last); last = t; boxes.forEach((d, i) => { d.style.transform = "translate(" + (400 + 350 * Math.sin(t / 700 + i)) + "px," + (220 + 200 * Math.cos(t / 900 + i * 2)) + "px)"; }); requestAnimationFrame(tick); });
  for (let i = 0; i < 4; i++) { const at = performance.now(); new Worker("/w.js").onmessage = () => workers.push(performance.now() - at); }
  if (noisy) {
    let n = 0;
    setInterval(() => { for (let i = 0; i < 2; i++) console.log("event", { n: n++, user: { name: "Ada", roles: ["a", "b"] }, list: [1, 2, 3, { deep: { er: true } }] }); }, 10);
    setInterval(() => fetch("/small?" + n).then(r => r.text()).then(() => got++), 10);
    const s = new WebSocket("ws://" + location.host + "/ws"); s.onmessage = () => ws++;
  }
  let blue = false; addEventListener("mousedown", () => { blue = !blue; document.getElementById("flag").style.background = blue ? "#00f" : "#f00"; });
  window.start = () => { frames = []; long = []; got = ws = 0; window.t0 = performance.now(); };
  window.report = () => { const s = (performance.now() - t0) / 1000, f = [...frames].sort((a, b) => a - b), nav = performance.getEntriesByType("navigation")[0];
    return { fps: +(f.length / s).toFixed(1), p95: +(f[Math.floor(f.length * .95)] ?? 0).toFixed(1), longTasks: long.length, longMs: Math.round(long.reduce((a, b) => a + b, 0)), load: Math.round(nav.loadEventEnd), workers: workers.map(x => Math.round(x)), requests: Math.round(got / s), ws: Math.round(ws / s) }; };
  start(); setTimeout(() => start(), 2000);
  if (q.get("post") !== null) setTimeout(() => fetch("/report", { method: "POST", body: JSON.stringify(report()) }), 2000 + 1000 * q.get("post"));
</script></body></html>`;

export async function startBusySite() {
  let resolve;
  const site = { report: new Promise(r => { resolve = r; }) };
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, "http://x");
    if (pathname === "/report") { let b = ""; req.on("data", d => { b += d; }).on("end", () => { res.end("ok"); resolve(JSON.parse(b)); site.report = new Promise(r => { resolve = r; }); }); return; }
    if (pathname === "/w.js") { res.setHeader("content-type", "text/javascript"); return res.end("postMessage(1)"); }
    if (pathname === "/small") return res.end("x".repeat(300));
    if (pathname !== "/busy.html") { res.statusCode = 404; return res.end(); }
    res.setHeader("content-type", "text/html");
    res.end(BUSY);
  });
  server.on("upgrade", (req, socket) => {
    const accept = crypto.createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const text = Buffer.from("m".repeat(1000)), frame = Buffer.concat([Buffer.from([0x81, 126, text.length >> 8, text.length & 255]), text]);
    const timer = setInterval(() => { socket.write(frame); socket.write(frame); }, 10);
    socket.on("error", () => {}).on("close", () => clearInterval(timer));
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  site.url = p => `http://127.0.0.1:${server.address().port}${p}`;
  site.close = () => { server.closeAllConnections(); server.close(); };
  return site;
}
