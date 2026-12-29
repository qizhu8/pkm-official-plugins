// The whole connection on a clock, with a browser plugin that the test plays.
import { Connection } from "../../dist/index.js";

export const MINUTE = 60_000, LIST = () => ({ page: true, lines: 3, chats: 3, account: "Sam", open: 0, left: "" });

export function world({ store = {}, installed = true } = {}) {
  const w = { messages: () => ({ ok: true, newest: null, stored: 0, oldest: 0, kept: { n: 0, newest: 0, oldest: 0 }, created: 0, list: [], threads: [] }), now: 1_800_000_000_000, calls: [], timers: new Set(), store: structuredClone(store), b: { access: "off", browser: { id: "b", name: "Microsoft Teams" }, window: "closed", page: null }, list: { page: false, lines: 0, chats: 0, account: "", open: 0, left: "" }, looks: [], chats: [], report: null, memory: 0.7e9, cpu: 0, pushes: [], raised: [] };
  const state = ({ memory } = {}) => ({ ...w.b, ...(memory && w.b.window !== "closed" ? { memory: { bytes: w.memory, commit: null, rough: false, processes: [{ type: "renderer", bytes: w.memory }] }, cpuSeconds: w.cpu } : {}), ...(w.b.window === "closed" ? {} : { since: w.since }) });
  const browser = {
    /** `w.read`: something happens right after the state was read. */
    state: p => { const now = state(p); w.read?.(); return now; },
    browsers: () => ({ browsers: [{ id: "a", name: "Work" }, { id: "t", name: "My Teams" }] }),
    ask: () => { w.b.access = "asked"; return { access: "asked" }; },
    open: (p = {}) => { w.opened = p; if (w.b.window === "hidden" && w.b.page === "loading") { w.b.page = "app"; w.cpu += 18; w.memory = p.full ? 1.4e9 : 0.9e9; } if (w.b.window !== "hidden") { w.since = w.now; Object.assign(w.b, { window: w.broken ? "closed" : "hidden", page: w.lands ?? "app", forSignIn: false }); } },
    show: () => { if (w.noDisplay) throw Object.assign(new Error("no display"), { reason: "NO_DISPLAY" }); w.since = w.now; Object.assign(w.b, { window: "yours", page: "sign-in", forSignIn: true }); },
    end: () => { w.b = { access: "off", browser: null, window: "closed", page: null }; },
    rest: () => { w.b.page = "loading"; w.memory = 0.3e9; },
    "ask.write": () => ({ write: w.b.write = "allowed" }),
    run: ({ script, args }) => ({ result: /size of the page/.test(script) ? ["bar: not found"] : args[0]?.apps ? { chatApp: 0, lines: 0, line: 0, headers: 0, whose: "unknown", boxes: 0, sends: 0, panes: 0, replies: 0, box: "none", did: false, found: 0 } : args[0]?.mode && !("app" in args[0]) ? w.messages(args[0]) : /chat-header/.test(script) && /account/.test(script) && !/databases: \[/.test(script) ? w.list : /with a read mark/.test(script) ? w.report
      : w.odd ? { ok: false, why: w.odd } : { ok: true, total: 5, names: {}, chats: args[0] ? [] : w.chats, groups: args[0] && !args[1] ? undefined : w.groups ?? [], looks: w.looks.filter(l => args[0]?.includes(l.id)) } }),
  };
  const ctx = {
    id: "pkm.teams", dataDir: "/", log: { warn: m => w.calls.push(`log ${m}`) },
    providers: async () => ({ providers: installed ? [{}] : [] }),
    publish: async () => undefined,
    call: async (capability, method, params) => {
      if (capability === "pkm.attention") { if (method === "raise") w.raised.push(params.item); else if (method === "clear" && w.raised.length && w.raised.at(-1) !== "cleared") w.raised.push("cleared"); return {}; }
      if (capability === "pkm.notify.phone") { w.pushes.push(params); return { state: "delivered" }; }
      if (capability === "pkm.settings") return { value: "auto" };
      if (method !== "state" && method !== "run") w.calls.push(method); return browser[method](params); },
    timers: { set: async name => { w.timers.add(name); }, cancel: async name => { w.timers.delete(name); } },
    store: {
      get: async key => ({ value: structuredClone(w.store[key] ?? null) }),
      list: async () => ({ entries: Object.keys(w.store).map(key => ({ key })) }),
      commit: async ({ changes }) => { for (const { key, value } of changes) if (value === null) delete w.store[key]; else w.store[key] = structuredClone(value); },
    },
  };
  w.ctx = ctx;
  w.fresh = () => { w.c = new Connection(ctx, { now: () => w.now, manual: true, platform: "win32", sleep: async ms => { w.now += ms; } }); return w.c; };
  w.fresh();
  /** Seconds pass, with a look every second. */
  w.run = async seconds => { for (let i = 0; i < seconds; i++) { w.now += 1000; await w.c.step(); } return (await w.c.state()).phase; };
  w.count = name => w.calls.filter(c => c === name).length;
  w.connected = async () => { await w.c.connect(); w.b.access = "allowed"; await w.run(2); return w; };
  return w;
}
