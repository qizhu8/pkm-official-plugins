// How many of 100 pages still need his click, with and without his standing answer: `node --test tests/perf/consent-clicks.mjs`. Pages of our own, mixed at random.
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { atEnd } from "../../../../test-support/end.mjs";
import { cookieSite, LANGUAGES, MIXED, PAGES } from "../support/cookiesite.mjs";
import { cachedEngine } from "../support/engine.mjs";
import { firstParty, pluginDir, scratchDir, startKernel } from "../support/kernel.mjs";
import { tapBrowser, until } from "../support/tap.mjs";

test("clicks", { timeout: 600_000 }, async t => {
  const scratch = scratchDir("pkm-clicks-"), site = await cookieSite(t), k = await startKernel(path.join(scratch, "root")); atEnd(t, () => until(() => { fs.rmSync(scratch, { recursive: true, force: true }); return true; }, "ended")); atEnd(t, () => k.stop());
  await (await firstParty(k, scratch))(pluginDir);
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 40_000 }), { id } = await rb("identities.create", { name: "R", engine: "system", systemBrowser: tapBrowser(scratch, (await cachedEngine()).executable).path }), w = await rb("launch", { identity: id, headless: true });
  await rb("grants.grant", { identityId: id, kinds: ["control"], minutes: 60, sites: "any" });
  let seed = 7; const random = () => (seed = seed * 16807 % 2147483647) / 2147483647, pick = l => l[Math.floor(random() * l.length)];
  const pages = Array.from({ length: 100 }, (_, n) => { const r = random(); return r < .25 ? [site.none(n), false] : r < .33 ? [site.page(pick(Object.keys(MIXED))), true] : r < .6 ? [site.language(Math.floor(random() * LANGUAGES.length)), true] : [site.page(pick(Object.keys(PAGES))), true]; });
  for (const answer of ["ask", "necessary", "all"]) {
    await rb("identities.update", { id, cookieAnswer: answer });
    const at = Date.now(), left = [...pages]; let his = 0, added = 0;
    await Promise.all(Array.from({ length: 6 }, async () => { for (let x; (x = left.shift());) {
      const s = Date.now(), r = JSON.parse((await k.call("tools.call", { name: "pkm.realbrowser/tab", actor: "mcp:external/x:1", arguments: { window: w.windowId, action: "new", url: x[0], another: true }, deadlineMs: 40_000 })).content[0].text);
      added += Date.now() - s; if (x[1] && !r.cookies?.closed) his++;
      await rb("view.tab", { window: w.windowId, action: "close", targetId: r.targetId }).catch(() => {});
    } }));
    console.log(`${answer}: ${his} of 100 pages need his click (${pages.filter(p => p[1]).length} ask about cookies); ${Math.round(added / 100)} ms a page, ${((Date.now() - at) / 1000).toFixed(0)} s in all`);
  }
});
