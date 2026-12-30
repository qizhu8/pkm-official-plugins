// A page with a real Turnstile widget of the user's own, to look at with his own eyes in any browser: `node own-check.mjs <site key>`, then
// open http://localhost:8787 in it. It shows whether the check let him through, the error code if not, and whether the browser says that it
// can be controlled. The site key is public; the secret key is not needed and must not be given. How to make one (free): README.
// For a person only: nothing here answers the check, and it must not be used to try ways around it.
import http from "node:http";
const key = process.argv[2] ?? "";
if (!/^[0-9]x[\w-]{16,40}$/.test(key)) { console.error("usage: node own-check.mjs <site key>"); process.exit(2); }
const page = `<!doctype html><meta charset="utf-8"><title>My own check</title><style>body{font:18px/1.6 system-ui;margin:3em}b{font-size:1.3em}</style>
<h1>My own check</h1><div id="w"></div><p>Result: <b id="r">waiting for you …</b></p><p>This browser says it can be controlled: <b id="c"></b></p><p id="a"></p>
<script>const $ = i => document.getElementById(i); $("c").textContent = navigator.webdriver ? "yes" : "no"; $("a").textContent = navigator.userAgentData?.brands.map(b => b.brand + " " + b.version).join(", ") ?? navigator.userAgent;
function ready() { turnstile.render("#w", { sitekey: ${JSON.stringify(key)}, retry: "never", callback: () => $("r").textContent = "passed", "error-callback": c => { $("r").textContent = "failed, code " + c; return true; }, "expired-callback": () => $("r").textContent = "expired", "timeout-callback": () => $("r").textContent = "timed out" }); }</script>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js?onload=ready&render=explicit" async defer></script>`;
http.createServer((q, r) => { r.setHeader("content-type", "text/html; charset=utf-8"); r.end(page); }).listen(8787, "127.0.0.1", () => console.log("Open http://localhost:8787 in the browser you want to look at. End: Ctrl+C"));
