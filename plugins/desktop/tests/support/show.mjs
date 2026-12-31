// The user shows PKM something on the fake desktop: his hand (helper fake.rs `sim.hand`), and a stand-in for Voice.
import fs from "node:fs";
import path from "node:path";
import { setup } from "./session.mjs";

const plugin = (id, capability, methods, extra = {}) => ({ manifest: { schema: "pkm.plugin/v3", id, name: id, description: "stand-in", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.js", provides: { capabilities: { [capability]: 1 } }, requires: { capabilities: { "pkm.desktop.record": { major: 1, optional: true } } }, files: {}, ...extra }, definition: { capabilities: { [capability]: methods } } });

/** Some plugin that asks what is not its business. */
export const anyOther = plugin("pkm.other", "pkm.other", {});
/** Voice that hears what a test says: each piece of sound carries its words. It asks who turned the microphone on, as the real one does. */
export function fakeVoice({ put = () => null, there = null, silent = false, verdict, older = false } = {}) {
  const state = { asked: [], at: there ? null : "here", warm: 0, tries: 0 }, both = (en, zh) => ({ en, "zh-hans": zh }), OFFER = { at: "server", id: "m2", name: there, text: both(`Listen on ${there}? Your voice goes there.`, `在 ${there} 上听写吗？你的声音会传到那里。`), lines: [both("It is not kept.", "不保存。")] };
  const where = { ev: "where", at: "server", name: there, lines: OFFER.lines, ms: 640 }, line = x => new TextEncoder().encode(`${JSON.stringify(x)}\n`);
  const definition = {
    status: () => ({ ready: true, transcribe: !!state.at, ...(state.at ? { listensOn: { at: state.at, ...(state.at === "server" ? { name: there } : {}) } } : { offer: OFFER }) }), put: a => put(a), warm: () => { state.warm++; return {}; },
    listenAt: async (a, context) => { if (!(await context.call("pkm.desktop.record", "listening", {})).asked) throw new Error("not-asked"); if (a.id !== "m2") throw new Error("which?"); state.at = "server"; return {}; },
    try: async (_a, context, call) => {
      if (!(await context.call("pkm.desktop.record", "listening", {})).asked) throw new Error("not-asked");
      state.tries++;
      await call.stream.write(line({ ev: "say", text: both("I click Pencil and draw a line", "我点铅笔，然后画一条线") }));
      if (state.at === "server") { await call.stream.write(line(where)); await call.stream.write(line({ ev: "preparing", ms: 5000 })); }
      for await (const c of call.input) { const t = Buffer.from(c).toString("utf8").replace(/\0+$/, ""); if (!t) continue; await call.stream.write(line({ ev: "partial", text: t })); await call.stream.write(line({ ev: "verdict", ...(verdict?.() ?? { ok: true, text: both(`Heard you well · ${there ?? "here"} · 0.6 s`, `听得很清楚 · ${there ?? "这里"} · 0.6 秒`), heard: t }) })); break; }
      return {};
    },
    transcribe: async (_a, context, call) => {
      const mine = await context.call("pkm.desktop.record", "listening", {});
      state.asked.push(mine);
      if (!mine.on) throw new Error("not-asked");
      if (state.at === "server") await call.stream.write(line(where));
      if (silent) await call.stream.write(line({ ev: "silent", text: both("No sound comes from the microphone.", "麦克风没有声音。") }));
      for await (const c of call.input) {
        const t = Buffer.from(c).toString("utf8").replace(/\0+$/, "");
        if (!t) continue;
        state.asked.push(await context.call("pkm.desktop.record", "listening", {}));
        await call.stream.write(new TextEncoder().encode(`${JSON.stringify({ ev: "final", text: t, audioMs: 400 })}\n`));
      }
      return {};
    },
  };
  if (older) for (const m of ["try", "warm", "listenAt"]) delete definition[m];
  return { state, plugin: plugin("pkm.voice", "pkm.speech", definition) };
}

export async function show(t, { script = [], front = "labels.exe", plugins = [], wrap = l => l, ...more } = {}) {
  const told = [], e = await setup(t, script, { timing: { grantTimeoutMs: 20_000 }, plugins, wrap: l => { l.onEvent(x => told.push(x)); const w = wrap(l); return new Proxy(w, { get: (o, k) => k === "request" ? async (op, p, ms) => { if (op === "show.windows" && !w.scene) { w.scene = true; await o.request("sim.scene", front === "mspaint.exe" ? { show: "basics", starts: front } : { show: "littles", front }); } return o.request(op, p, ms); } : typeof o[k] === "function" ? o[k].bind(o) : o[k] }); }, ...more });
  const rec = (method, args = {}) => e.host.call("pkm.desktop.record", method, args);
  const h = (what, o = {}) => e.helper().request("sim.hand", { do: what, ...o }), wait = ms => h("wait", { ms });
  const begin = async (more = {}) => { const { windows } = await rec("windows"); await rec("start", { window: windows.find(w => w.app === front).id, ...more }); await wait(450); };
  const stop = async () => { await wait(300); const { id } = await rec("stop"); return id; };
  const folder = id => path.join(e.host.dataDir("pkm.desktop"), "shown", id);
  return { ...e, rec, h, wait, begin, stop, told, folder, says: async (id, lang = "en") => { const r = await rec("get", { id, lang }); return r.steps.map(s => `${r.says[s.id].text}${r.says[s.id].after ? ` → ${r.says[s.id].after}` : ""}`); }, say: text => h("sound", { data: Buffer.from(text).toString("base64") }), state: () => e.helper().request("sim.littles") };
}
export { fs, path };
