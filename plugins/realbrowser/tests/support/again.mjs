// A browser that opens again: by hand only, with control, and back, with many pages. Used by pages.e2e.test.mjs and perf/pages-matrix.mjs.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { build } from "esbuild";
import { atEnd } from "../../../../test-support/end.mjs";
import { firstParty, pluginDir, scratchDir, startKernel } from "./kernel.mjs";
import { screen, until } from "./tap.mjs";

const { outputFiles } = await build({ entryPoints: [new URL("../../src/kept.ts", import.meta.url).pathname], bundle: true, write: false, format: "esm", platform: "node" });
export const kept = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);
const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function setup(t, executable, { preload = "", args = "", forget = false } = {}) {
  const display = await screen(t);
  if (!display) { t.skip("no Xvfb"); return null; }
  const scratch = scratchDir("pkm-rb-again-"), home = path.join(scratch, "home");
  fs.mkdirSync(home, { recursive: true });
  atEnd(t, () => until(() => { fs.rmSync(scratch, { recursive: true, force: true }); return true; }, "the browser ended"));
  const hits = new Set(), server = http.createServer((q, r) => { if (q.url.startsWith("/p")) hits.add(q.url); r.setHeader("content-type", "text/html"); r.setHeader("cache-control", "no-store"); r.end(`<title>${q.url}</title><textarea></textarea>`); });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  atEnd(t, () => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}`, k = await startKernel(path.join(scratch, "root"), [], { HOME: home, DISPLAY: display });
  atEnd(t, () => k.stop());
  await (await firstParty(k, scratch))(pluginDir);
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 60_000 });
  const program = path.join(scratch, "browser.sh");
  fs.writeFileSync(program, `#!/bin/bash\n${preload ? `export LD_PRELOAD="${preload}"\n` : ""}${forget ? 'for a; do shift; [ "$a" = --restore-last-session ] || set -- "$@" "$a"; done\n' : ""}exec "${executable}" --password-store=basic ${args} "$@"\n`, { mode: 0o755 });
  const data = path.join(scratch, "root/.pkm/kernel/data/pkm.realbrowser");
  /** A new browser of his, by hand only, with so many pages in so many windows. */
  const open = async (name, tabs, windows) => {
    const { id } = await rb("identities.create", { name, engine: "system", systemBrowser: program }), folder = path.join(data, "identities", id), want = Array.from({ length: windows }, (_, w) => Array.from({ length: tabs }, (_, i) => `${url}/p${name}-${w}-${i}`));
    await rb("open", { identity: id, url: want[0][0] });
    const profile = path.join(folder, fs.readdirSync(folder).find(f => f.startsWith("profile"))), more = args => spawn(program, [`--user-data-dir=${profile}`, ...args], { stdio: "ignore", env: { ...process.env, DISPLAY: display, HOME: home } });
    const loaded = list => until(() => list.every(u => hits.has(u.slice(url.length))), `${name} loaded`, 60_000);
    await loaded([want[0][0]]);
    if (tabs > 1) { more(want[0].slice(1)); await loaded(want[0]); }
    for (const list of want.slice(1)) { more(["--new-window", ...list]); await loaded(list); }
    atEnd(t, async () => { await rb("close", { identity: id }).catch(() => {}); });
    const all = want.flat(), me = async () => (await rb("state")).identities.find(i => i.id === id), noted = () => fs.existsSync(path.join(folder, "pages.json"));
    /** What is open, told by PKM (with control) or read in the browser's file (by hand). `lost`: not there. */
    const lost = async () => { const w = (await rb("state")).windows.find(x => x.identityId === id), have = w ? w.tabs.map(x => x.url) : kept.pagesOf(kept.openNow(profile) ?? []).map(p => p.url); return { lost: all.filter(u => !have.includes(u)), extra: have.filter(u => kept.isPage(u) && !all.includes(u)).length + Math.max(0, have.filter(u => all.includes(u)).length - all.length) }; };
    return { id, all, profile, folder, me, noted, lost, more,
      control: async () => { await rb("control", { identity: id }); return lost(); },
      hand: async () => { await rb("byhand", { identity: id }); await until(() => !noted() || JSON.parse(fs.readFileSync(path.join(folder, "pages.json"), "utf8")).missing, "compared", 40_000); await sleep(300); return lost(); } };
  };
  return { k, rb, url, hits, scratch, home, display, open, stderr: () => k.stderr() };
}
