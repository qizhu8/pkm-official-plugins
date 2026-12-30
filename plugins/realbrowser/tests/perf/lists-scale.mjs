// How a few hundred addresses fare: node tests/perf/lists-scale.mjs [addresses] (own made-up sites, the usual pace). Prints time, results, his clicks, memory.
import fs from "node:fs";
import path from "node:path";
import { cachedEngine } from "../support/engine.mjs";
import { firstParty, pluginDir, scratchDir, startKernel } from "../support/kernel.mjs";
import { listSite } from "../support/listsite.mjs";
import { tapBrowser, until } from "../support/tap.mjs";

const N = Number(process.argv[2]) || 300, after = [], t = { after: f => after.push(f) }, site = await listSite(t), scratch = scratchDir("pkm-rb-scale-"), engine = await cachedEngine();
const k = await startKernel(path.join(scratch, "root"), [], { DISPLAY: "" });
await (await firstParty(k, scratch))(pluginDir);
const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 40_000 }), tap = tapBrowser(scratch, engine.executable);
const { id } = await rb("identities.create", { name: "Reads", engine: "system", systemBrowser: tap.path });
await rb("identities.update", { id, cookieAnswer: "necessary" });
// Of 100 addresses: 40 plain, 38 with a cookie question, 12 behind a check (3 of a site), 3 whose check passes by itself, 3 refused, 2 forms with a captcha, 2 gone. Four of a site.
const kinds = [...Array(40).fill("shop"), ...Array(38).fill("cookie"), ...Array(12).fill("check"), ...Array(3).fill("itself"), ...Array(3).fill("no"), ...Array(2).fill("form"), ...Array(2).fill("gone")];
const urls = Array.from({ length: N }, (_, n) => { const kind = kinds[(n * 37) % 100], per = kind === "check" ? 3 : 4; const nth = Math.floor(n / 100) * 100 + ((n * 37) % 100); return site.url(`${kind}${Math.floor(nth / per)}`, nth); });
const begun = Date.now(), list = (await rb("lists.create", { identity: id, text: urls.join("\n"), name: "Scale" })).id;
const get = async () => (await rb("lists.get", { identity: id, list, count: 2000 })), one = d => d.lists.find(l => l.id === list);
let shown = 0, most = 0;
const rss = () => { let sum = 0; const w = fs.readdirSync("/proc").filter(p => /^\d+$/.test(p)); for (const p of w) try { if (fs.readFileSync(`/proc/${p}/cmdline`, "utf8").includes(scratch)) sum += Number(/Pss:\s+(\d+)/.exec(fs.readFileSync(`/proc/${p}/smaps_rollup`, "utf8"))?.[1] ?? 0); } catch { /* gone */ } return Math.round(sum / 1024); };
await until(async () => { const d = one(await get()); if (Date.now() - shown > 30_000) { shown = Date.now(); most = Math.max(most, rss()); console.log(`${Math.round((Date.now() - begun) / 1000)} s: ${JSON.stringify(d.counts)}, about ${d.minutes} min more, ${rss()} MB`); } await new Promise(r => setTimeout(r, 1000)); return d.state === "done"; }, "done", 3_600_000);
const d = await get(), l = one(d);
console.log(`first pass: ${Math.round((Date.now() - begun) / 1000)} s for ${N} pages`, l.counts, "cookies answered", l.cookies, "guards", l.guards.map(g => `${g.name} ${g.pages}`).join(", "));
let clicks = 0;
const eyes = await tap.connect();
for (const x of d.rows.filter(x => x.state === "yours" && !x.behind)) { const { tab } = await rb("lists.visit", { list, n: x.n }); clicks += 2; await until(() => eyes.evaluate(tab, "document.querySelector('button').click(), 1"), "the page is there"); }
await until(async () => { const x = one(await get()); return x.state === "done" && !x.counts.yours; }, "all", 600_000);
const end = one(await get()), pages = site.asked.filter(x => !x.endsWith("robots.txt"));
console.log(`with his checks: ${clicks} clicks for ${N} pages (one to open, one in the page)`, end.counts, `pages opened ${pages.length}, of a host at most ${Math.max(...site.most.values())} at once, most memory ${most} MB`);
await k.stop();
for (const f of after) await f();
await until(() => { fs.rmSync(scratch, { recursive: true, force: true }); return true; }, "ended");
process.exit(0);
