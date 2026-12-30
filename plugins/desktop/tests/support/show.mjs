// The user shows PKM something on the fake desktop: his hand (helper fake.rs `sim.hand`), a stand-in for the user manuals with the same
// rules as the real one (plugins/knowledge, manuals.ts), and one for Voice.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { setup } from "./session.mjs";

const plugin = (id, capability, methods, extra = {}) => ({ manifest: { schema: "pkm.plugin/v3", id, name: id, description: "stand-in", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.js", provides: { capabilities: { [capability]: 1 } }, requires: { capabilities: { "pkm.desktop.record": { major: 1, optional: true } } }, files: {}, ...extra }, definition: { capabilities: { [capability]: methods } } });
const digest = t => createHash("sha256").update(t.replace(/\s+/g, " ").trim()).digest("hex").slice(0, 16);

export function fakeManuals() {
  const manuals = new Map(), calls = [], tasks = new Map();
  const slug = t => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
  const get = id => manuals.get(id) ?? (() => { throw new Error("no such manual"); })();
  const methods = {
    find: ({ program }) => ({ manuals: [...manuals.values()].filter(m => m.match.some(x => x.toLowerCase() === String(program).toLowerCase())).map(m => ({ id: m.id, name: m.name, version: m.version })) }),
    function: ({ id, function: fn }) => { const f = get(id).functions.find(x => x.id === fn || x.title === fn); if (!f) throw new Error("no function"); return { manual: id, function: f.id, state: f.state, text: f.steps, digest: digest(f.steps) }; },
    learn: p => {
      calls.push(p);
      if (p.source !== "shown") throw new Error(`unknown source ${p.source}`);
      if (!p.id && manuals.has(slug(p.app.name)) === false) manuals.set(slug(p.app.name), { id: slug(p.app.name), name: p.app.name, match: p.app.match, functions: [], data: null });
      const m = get(p.id ?? slug(p.app.name)), id = slug(p.title), had = m.functions.find(f => f.id === id), done = f => ({ manual: m.id, function: f.id, state: f.state, digest: digest(f.steps), written: true });
      m.version = p.version ?? m.version;
      if (!had) { const f = { id, title: p.title, state: "described", steps: p.steps, cautions: p.cautions ?? [], from: p.steps }; m.functions.push(f); return done(f); }
      if (p.replace !== undefined) { if (digest(had.steps) !== p.replace) throw new Error("It was changed meanwhile."); had.steps = had.from = p.steps; }
      else if (had.steps === had.from) had.steps = had.from = p.steps; else had.steps += `\n\nAlso found:\n${p.steps}`;
      had.cautions = [...had.cautions, ...(p.cautions ?? []).filter(c => !had.cautions.some(x => x.text === c.text))];
      return done(had);
    },
    prove: p => { calls.push({ prove: p }); const f = get(p.id).functions.find(x => x.id === p.function), matched = digest(f.steps) === p.digest; if (matched) f.state = "proven"; return { state: f.state, matched }; },
    "data.get": ({ id }) => ({ data: get(id).data }), "data.set": ({ id, data }) => { get(id).data = data; return {}; },
  };
  return { manuals, calls, tasks, plugin: plugin("pkm.knowledge", "pkm.manuals", methods) };
}
/** Voice that hears what a test says: each piece of sound carries its words. It asks who turned the microphone on, as the real one does. */
export function fakeVoice({ put = () => null } = {}) {
  const state = { asked: [] };
  const definition = {
    status: () => ({ ready: true, transcribe: true }), put: a => put(a),
    transcribe: async (_a, context, call) => {
      const mine = await context.call("pkm.desktop.record", "listening", {});
      state.asked.push(mine);
      if (!mine.on) throw new Error("not-asked");
      for await (const c of call.input) {
        const t = Buffer.from(c).toString("utf8").replace(/\0+$/, "");
        if (!t) continue;
        state.asked.push(await context.call("pkm.desktop.record", "listening", {}));
        await call.stream.write(new TextEncoder().encode(`${JSON.stringify({ ev: "final", text: t, audioMs: 400 })}\n`));
      }
      return {};
    },
  };
  return { state, plugin: plugin("pkm.voice", "pkm.speech", definition) };
}

export async function show(t, { front = "labels.exe", plugins = [], manuals = fakeManuals(), wrap = l => l, ...more } = {}) {
  const told = [], e = await setup(t, [], { timing: { grantTimeoutMs: 20_000 }, plugins: [...(manuals ? [manuals.plugin] : []), ...plugins], wrap: l => { l.onEvent(x => told.push(x)); const w = wrap(l); return new Proxy(w, { get: (o, k) => k === "request" ? async (op, p, ms) => { if (op === "show.windows" && !w.scene) { w.scene = true; await o.request("sim.scene", front === "mspaint.exe" ? { show: "basics", starts: front } : { show: "littles", front }); } return o.request(op, p, ms); } : typeof o[k] === "function" ? o[k].bind(o) : o[k] }); }, ...more });
  const rec = (method, args = {}) => e.host.call("pkm.desktop.record", method, args);
  const h = (what, o = {}) => e.helper().request("sim.hand", { do: what, ...o }), wait = ms => h("wait", { ms });
  const begin = async (more = {}) => { const { windows } = await rec("windows"); await rec("start", { window: windows.find(w => w.app === front).id, ...more }); await wait(450); };
  const stop = async () => { await wait(300); const { id } = await rec("stop"); return id; };
  const folder = id => path.join(e.host.dataDir("pkm.desktop"), "shown", id);
  return { ...e, rec, h, wait, begin, stop, told, manuals, folder, says: async (id, lang = "en") => { const r = await rec("get", { id, lang }); return r.steps.map(s => `${r.says[s.id].text}${r.says[s.id].after ? ` → ${r.says[s.id].after}` : ""}`); }, say: text => h("sound", { data: Buffer.from(text).toString("base64") }), state: () => e.helper().request("sim.littles") };
}
export { fs, path };
