// Drafts, summaries and the model on a clock, with a model, a phone and a chat that the test plays.
import { Drafts, Listener, Model, Pictures, Summaries } from "../../dist/index.js";

export const MINUTE = 60_000, CHAT = "19:p@unq.gbl.spaces", NOON = new Date(2027, 0, 12, 12).getTime();
export const AUTO = { instruction: "Say that I got it and look at it tomorrow.", folders: [], sign: "— PKM, automatic answer", waitSec: 60, perHour: 5 };
export const send = (text, more = {}) => JSON.stringify({ do: "send", text, why: "covered", ...more });

/** One chat, `list` of messages in it. `mode`: how the user wants it. `chosen`: the real Listener says that, with its ends. `w.before`: happens after the chat was opened, right before Send. */
export function desk({ mode = "draft", auto = AUTO, store = {}, chosen = false } = {}) {
  const w = { now: NOON, store, how: { mode, auto, mention: false, all: false, scope: "mine" }, list: [], out: [], prompts: [], text: "Yes, gladly.", result: null, has: true, read: 0, docs: [], hidden: [] };
  const models = [{ id: "big", label: "Big", status: "active", capabilities: { tools: true }, pricing: { tier: "included" } }, { id: "x-mini", label: "X mini", status: "active", capabilities: { tools: true, vision: true }, pricing: { tier: "included" } }];
  const ctx = {
    id: "pkm.teams", log: { warn() {} }, publish: async () => undefined,
    store: { get: async key => ({ value: structuredClone(w.store[key] ?? null) }), commit: async ({ changes }) => { for (const { key, value } of changes) w.store[key] = structuredClone(value); } },
    fanout: async (_c, method) => ({ results: [{ provider: "p", ok: true, value: method === "describe" ? { kind: "copilot", label: "P", configured: true, auth: "ok", embeddings: false } : { models } }] }),
    call: async (cap, method, p) => {
      if (cap === "pkm.model") { w.prompts.push(p); const text = typeof w.text === "function" ? w.text(p) : w.text; return { text, ...(w.usage ? { usage: w.usage } : {}) }; }
      if (cap === "pkm.attention") { if (method === "set") w.cards = p.items; else if (method === "raise" || !w.marks?.some(m => m[1] === p.key && m[0] === "clear")) (w.marks ??= []).push([method, p.item?.key ?? p.key]); return {}; }
      if (cap === "pkm.settings") return { value: "en" };
      if (cap === "pkm.knowledge") {
        if (method === "privacy.get") { if (w.noMarks) throw new Error("no answer"); return { private: { notes: w.hidden } }; }
        if (method === "folders.list") return { folders: [...new Set(w.docs.map(d => d.in))] };
        // Nothing else of PKM's knowledge is for answers.
        if (method !== "documents" || String(p.kinds) !== "note") throw new Error(`${method} is not for answers`);
        const documents = w.docs.filter(d => `notes/${d.in}` === p.under).map(d => ({ content_type: "note", metadata: { legacy_uri: `pkm://notes/${encodeURIComponent(d.in)}/${encodeURIComponent(d.title)}` }, ...d }));
        w.reading?.();
        return { documents, next: null };
      }
      throw new Error("not here");
    },
  };
  const last = () => w.list.at(-1), look = () => ({ id: CHAT, at: last()?.id ?? 0, read: w.read, mine: last()?.mine ?? false, from: "Kim" });
  w.start = () => {
    w.model = new Model(ctx, () => w.now, () => undefined);
    // Real Browser: `w.gives(ref)` is what it says about a picture, `w.asked` what it was asked for.
    const waits = new Map(), rb = (method, p) => method === "picture.start" ? ((w.asked ??= []).push(p), waits.set(p.ref, p), { id: p.ref }) : { state: "waiting", why: null, picture: null, ...w.gives?.(p.id, w.opened ?? 0), ...(p.end ? {} : { picture: null }) };
    const pictures = new Pictures({ now: () => w.now, sleep: async ms => { w.now += ms; }, browser: async (m, p) => rb(m, p), on: () => w.model.pictures(), sees: () => w.model.sees(), ready: async () => w.oldBrowser !== true, open: async (_c, work) => { w.opened = (w.opened ?? 0) + 1; await work(); } });
    const pics = { pictures: (c, l, m) => pictures.of(c, l, m) };
    if (chosen) w.l = new Listener(ctx, () => w.now, () => undefined);
    w.d = new Drafts(ctx, () => w.now, { ...pics, read: async () => ({ m: { ok: true, oldest: 1, newest: last() ? { id: last().id, mine: last().mine } : null, stored: 1, kept: { n: 1, newest: 1, oldest: 1 }, created: 0, list: w.missing ? [] : w.has ? w.list : w.list.map(m => ({ ...m, text: "" })) }, loaded: w.missing ?? { missing: false } }), push: async (title, body, id) => { (w.pushes ??= []).push(body.en); await w.pushing?.(); }, look: async () => look(),
      send: async (c, t, _newer, may) => { await w.before?.(); if (may && !await may()) return { state: "not-sent", why: "held" }; w.out.push(t); const r = w.result ?? { state: "sent", id: w.now }; if (r.state === "sent") w.list.push({ id: w.now, mine: true, from: "Sam", text: t }); return r; }, account: async () => "Sam · s@x", how: async c => w.l ? (await w.l.at(c))?.how ?? null : w.how }, w.model, () => undefined);
    w.sum = new Summaries(ctx, () => w.now, { ...pics, read: async (id, after) => ({ m: { ok: true, newest: null, stored: 1, oldest: w.list[0]?.id ?? 0, kept: { n: 1, newest: 1, oldest: 1 }, created: 0, tenant: "t", group: "g", list: (w.others?.[id] ?? w.list).filter(m => m.id > after) }, loaded: w.missing ?? { missing: false } }), newSince: async () => w.read, places: async () => w.places ?? [{ id: CHAT, name: "Kim", kind: "person", thread: false, read: w.read, at: w.list.at(-1)?.id ?? 0 }] }, w.model, () => undefined);
  };
  w.start();
  w.come = (text = "Did you get my mail?", more = {}) => { w.list.push({ id: w.now, mine: false, from: "Kim", text, ...more }); w.d.want({ chat: CHAT, name: "Kim", kind: "person", at: w.now }); };
  w.pass = async s => { for (let i = 0; i < s; i += 5) { w.now += 5000; const { make, fire } = await w.d.follow([look()]); if (fire) await w.d.fire(fire); else if (make) await w.d.make(make); } return (await w.d.state()).drafts; };
  return w;
}
