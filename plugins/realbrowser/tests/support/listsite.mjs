// Made-up sites for lists of pages, each by the first part of its name: what sites do that let everybody in, that ask, and that refuse. None is a real one's.
import http from "node:http";
import { atEnd } from "../../../../test-support/end.mjs";

const words = (n, name) => `<main><h1>${name} ${n}</h1><p>${`What ${name} offers on page ${n}, in plain words. `.repeat(30)}</p></main>`;
const CHECK = `<h1>Verify you are human</h1><script src="/cdn-cgi/challenge-platform/x.js"></script><p>This site needs to look at the security of your connection.</p>`;
const COOKIES = `<div id="OnetrustBox" role="dialog" aria-modal="true" aria-label="Cookies" style="position:fixed;inset:20% 10%;background:#fff"><p>We use cookies. Choose what we may do.</p><button onclick="this.closest('div').remove();fetch('/said?no')">Reject all</button><button onclick="this.closest('div').remove();fetch('/said?yes')">Accept all</button></div>`;

export async function listSite(t) {
  const asked = [], said = [], now = new Map(), most = new Map(), tries = new Map();
  const server = http.createServer((q, r) => {
    const host = q.headers.host.split(":")[0], name = host.split(".")[0].replace(/\d+$/, ""), u = new URL(q.url, "http://x"), n = u.pathname.slice(1) || "0", key = `${host}${u.pathname}`;
    r.setHeader("content-type", "text/html; charset=utf-8");
    if (/^\/(cdn-cgi|recaptcha|favicon|captcha)/.test(u.pathname)) { r.setHeader("content-type", "text/javascript"); return r.end(""); }
    if (u.pathname === "/said") { said.push(host); return r.end(); }
    if (u.pathname === "/robots.txt") { asked.push(`${host}/robots.txt`); if (name === "robots") { r.setHeader("content-type", "text/plain"); return r.end("User-agent: *\nDisallow: /not\nAllow: /not/this\n"); } if (name === "broken") { r.statusCode = 503; return r.end(); } r.statusCode = 404; return r.end("<h1>nothing</h1>"); }
    asked.push(key); tries.set(key, (tries.get(key) ?? 0) + 1);
    now.set(host, (now.get(host) ?? 0) + 1); most.set(host, Math.max(most.get(host) ?? 0, now.get(host)));
    r.on("close", () => now.set(host, now.get(host) - 1));
    const send = (body, status = 200, head = {}) => setTimeout(() => { r.writeHead(status, head); r.end(`<!doctype html><title>${name} ${n}</title>${body}`); }, 60);
    const passed = /\bpass=1\b/.test(q.headers.cookie ?? "");
    if (name === "cookie") return send(words(n, name) + COOKIES);
    if (name === "check") return passed ? send(words(n, name)) : send(`${CHECK}<button onclick="document.cookie='pass=1; path=/'; location.reload()">I am here</button>`, 403, { "cf-mitigated": "challenge" });
    if (name === "itself") return passed ? send(words(n, name)) : send(`${CHECK}<script>setTimeout(() => { document.cookie = "pass=1; path=/"; location.reload(); }, 1500)</script>`);
    if (name === "form") return send(`${words(n, name)}<form><input name="name"><textarea></textarea><div class="g-recaptcha" style="width:300px;height:80px"></div></form><div class="grecaptcha-badge" style="position:fixed;right:0;bottom:0;width:256px;height:60px"><iframe src="/captcha/anchor" width="256" height="60"></iframe></div>`);
    if (name === "no") return send(`<h1>Access Denied</h1><p>You don't have permission. Reference #18.2f3</p>`, 403, { server: "AkamaiGHost" });
    if (name === "busy") return tries.get(key) === 1 ? send("<p>Slowly, please.</p>", 429, { "retry-after": "1" }) : send(words(n, name));
    if (name === "login") return passed ? send(words(n, name)) : send(`<form onsubmit="document.cookie='pass=1; path=/'; location.href='/home'; return false"><input name="user"><input type="password"><button>Sign in</button></form>`);
    if (name === "gone") return send("<h1>Not found</h1>", 404);
    if (name === "file") return send("PK", 200, { "content-disposition": "attachment; filename=a.zip" });
    if (name === "hang") return;
    send(words(n, name));
  });
  await new Promise(r => server.listen(0, r));
  atEnd(t, () => { server.closeAllConnections(); server.close(); });
  const port = server.address().port;
  return { port, asked, said, most, url: (name, n = 0) => `http://${name}.localhost:${port}/${n}` };
}
