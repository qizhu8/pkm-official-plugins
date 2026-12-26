// A control room on a small PKM: a store, a clock that moves only when something waits, a Teams chat that does what the
// test says, a phone, and other computers.
import { ControlRoom } from "../../dist/index.js";

export function memoryStore(data = new Map()) {
  return { data,
    get: async key => ({ value: data.has(key) ? structuredClone(data.get(key)) : null, version: 0 }),
    list: async ({ prefix = "", limit = 100, after } = {}) => {
      const keys = [...data.keys()].filter(k => k.startsWith(prefix) && (!after || k > after)).sort(), page = keys.slice(0, limit);
      return { entries: page.map(key => ({ key, value: structuredClone(data.get(key)) })), next: keys.length > limit ? page.at(-1) : null };
    },
    commit: async ({ changes = [] }) => { for (const { key, value } of changes) value === null ? data.delete(key) : data.set(key, structuredClone(value)); return { version: 1 }; },
  };
}
const gone = (message, reason) => Object.assign(new Error(message), { reason });

export function world({ data, now = 1_800_000_000_000 } = {}) {
  const w = { now, access: "off", desktop: true, old: false, windows: true, chat: "ok", messages: [], sends: [], opened: 0, pushes: [], phone: "delivered", ends: [], delivered: false, readError: null, items: [], peers: [], raised: new Map(), timers: new Map(), calls: [],
    /** What each writing ends with; the last one stays. */ results: ["sent"] };
  const desktop = {
    "teams.state": () => ({ supported: w.windows, access: w.windows ? w.access : "off" }),
    "teams.ask": () => { w.access = "asked"; return { access: "asked" }; },
    "teams.end": () => { w.access = "off"; w.ends.push(w.now); return {}; },
    "teams.read": p => {
      if (w.access !== "allowed") throw gone("not allowed", "not-allowed");
      if (w.readError) throw new Error(w.readError);
      const messages = w.chat === "ok" ? w.messages.filter(m => m.id > p.after) : [];
      if (!messages.length && p.known === w.chat) w.now += p.waitMs; else w.now += 1000;
      const delivered = w.delivered;
      w.delivered = false;
      return { state: w.chat, messages, ...(delivered ? { delivered } : {}), cost: { reads: 10, readMs: 120, cpuMs: 30 } };
    },
    "teams.open": () => { w.opened++; if (w.openResult) return { state: w.openResult }; w.chat = "ok"; return { state: "ok", left: false }; },
    "teams.send": p => {
      const r = w.results.length > 1 ? w.results.shift() : w.results[0];
      w.sends.push(p.text);
      w.now += 3000;
      if (r instanceof Error) throw r;
      const [state, left] = String(r).split(", ");
      if (state === "sent") w.messages.push({ id: w.now, text: p.text.slice(0, 40) });
      return { state, left: !!left, locked: false, times: { filled: 900, pressed: 2500, shown: 2700, delivered: 2900 } };
    },
  };
  const services = {
    "pkm.desktop": (m, p) => { if (!w.desktop) throw new Error("no enabled plugin provides pkm.desktop"); if (w.old) throw new Error(`capability pkm.desktop has no method ${m}`); return desktop[m](p); },
    "pkm.kernel": m => m === "info" ? { product: { version: "5.1.39" } } : { plugins: [{ id: "pkm.chat", name: "PKM Chat" }, { id: "pkm.browser", name: "Browser" }] },
    "pkm.monitor": m => m === "tasks" ? { tasks: [{ source: "execution", status: "running" }, { source: "timer", status: "scheduled" }] } : { cards: w.cards ?? [] },
    "pkm.sync": () => ({ targets: w.targets ?? [] }),
    "pkm.attention": (m, p) => { if (m === "list") return { items: w.items }; if (m === "raise") w.raised.set(p.item.key, p.item); else w.raised.delete(p.key); return {}; },
    "pkm.settings": () => ({ value: w.lang ?? "auto" }),
    "pkm.permissions": m => { w.revoked = m; return {}; },
    "pkm.notify.phone": (m, p) => {
      if (w.phone === "none") throw new Error("no enabled plugin provides pkm.notify.phone");
      if (m === "describe") return { ready: true };
      w.pushes.push(p);
      return w.phone === "delivered" ? { state: "delivered" } : { state: "refused", reason: w.phone };
    },
    "pkm.portal": async (m, p) => {
      if (m === "nodes.list") return { self: { hostId: "host-a", alias: "DESK" }, nodes: w.peers.map(x => ({ identity: { hostId: x.hostId, alias: x.alias, version: "5.1.38" }, presence: x.presence ?? "online", lastSeen: w.now - 3_600_000 })) };
      if (m === "trust.list") return { peerTrust: Object.fromEntries(w.peers.map(x => [x.hostId, { ownership: x.ownership ?? "mine" }])) };
      const peer = w.peers.find(x => x.hostId === p.node);
      return { result: { content: [{ text: JSON.stringify(await peer.answer(p.arguments)) }] } };
    },
  };
  const store = memoryStore(data);
  w.data = store.data;
  w.ctx = { id: "pkm.teams", dataDir: "/", store, publish: async () => {}, log: { info() {}, warn: m => (w.warned ??= []).push(m) },
    timers: { set: async (name, when) => { w.timers.set(name, when); }, cancel: async name => { w.timers.delete(name); } },
    call: async (cap, method, params = {}) => { w.calls.push(`${cap} ${method}`); return services[cap](method, params); } };
  w.start = () => (w.room = new ControlRoom(w.ctx, { manual: true, now: () => w.now, sleep: async ms => { w.now += ms; } }));
  w.on = async () => { w.start(); await w.room.migrate(); await w.room.turn(true); w.access = "allowed"; await w.room.check(); w.now += 1000; return w; };
  w.say = text => { w.now += 1; const id = w.now; w.messages.push({ id, text }); return id; };
  w.rounds = async n => { for (let i = 0; i < n; i++) await w.room.round(); };
  w.last = () => w.data.get("last");
  return w;
}
export const unknown = message => new Error(message);
