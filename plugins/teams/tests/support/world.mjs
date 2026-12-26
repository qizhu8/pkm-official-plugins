// A small PKM: `pkm.needs` as the kernel answers it (one decision wins, a version that changed is stale, the same request
// id is one answer), an in-memory store, and a way to Teams that remembers what it was given.
import { Answers } from "../../dist/index.js";

export const ME = { tenantId: "11111111-1111-1111-1111-111111111111", objectId: "22222222-2222-2222-2222-222222222222" };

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

export const approval = (id, more = {}) => ({ id, version: "v1", level: "tap", title: "Run a program", owner: "pkm.chat", action: "tools.invoke", resource: "pkm.chat/run", createdAt: 1000,
  detail: { kind: "command", arguments: { command: "npm test" } }, ...more });
export const question = (name, more = {}, ask = {}) => ({ key: `pkm.chat/${name}`, ref: `ref-${name}`, severity: "warn", reason: "A Chat asks", raisedAt: new Date(2000).toISOString(), requiresAction: true, ...more,
  ask: { version: "v1", kind: "question", title: "Which folder?", essence: "Which folder?", from: { name: "Fix the sync" }, context: [{ type: "text", text: "Which folder?" }],
    actions: [{ id: "choice-0", label: "notes", remote: "tap", style: "plain" }, { id: "answer", label: "Answer", remote: "tap", style: "plain", input: { kind: "text", label: "Your answer", required: true } },
      { id: "open", label: "Open the Chat", remote: "computer", style: "plain", link: "pkm://chats/x" }], ...ask } });

export function world({ owner = ME, delayMs = 0, now = 10_000 } = {}) {
  const w = { approvals: [], items: [], over: new Map(), decided: [], asked: 0, seen: new Map(), down: null, now, owner, posts: [], closes: [], cardsDown: false, logs: [] };
  const listed = key => key.startsWith("approval:") ? w.approvals.find(a => `approval:${a.id}` === key) : w.items.find(i => i.key === key);
  const nameOf = key => key.startsWith("approval:") ? { approval: key.slice(9) } : { ref: w.items.find(i => i.key === key)?.ref ?? w.refs.get(key) };
  w.refs = new Map();
  /** The request ends: answered here, on the computer, expired or taken back. */
  w.end = (key, how) => {
    const name = nameOf(key);
    if (name.ref) w.refs.set(key, name.ref);
    w.over.set(key, { ...name, ...how });
    w.approvals = w.approvals.filter(a => `approval:${a.id}` !== key);
    w.items = w.items.filter(i => i.key !== key);
  };
  w.needs = {
    list: async p => {
      w.asked++;
      if (w.down) throw w.down;
      return structuredClone({ approvals: w.approvals, items: w.items, ended: [...w.over.values()].filter(e => p.approvals.includes(e.approval) || p.refs.includes(e.ref)) });
    },
    answer: async p => {
      if (w.down) throw w.down;
      const first = w.seen.get(p.requestId);
      if (first) return first;
      const now = listed(p.key), version = now?.ask?.version ?? now?.version;
      let result;
      if (!now) { const e = w.over.get(p.key); result = { state: "gone", reason: e?.reason ?? "cleared", decision: e?.decision, answeredFrom: e?.answeredFrom }; }
      else if (version !== p.version) result = { state: "stale" };
      else {
        w.decided.push(p);
        w.end(p.key, { reason: "answered", answeredFrom: { place: "device", name: "Teams" }, ...(p.key.startsWith("approval:") ? { decision: p.action === "approve" ? "approved" : "denied" } : {}) });
        result = { state: "done" };
      }
      w.seen.set(p.requestId, result);
      if (w.lost) { const e = w.lost; w.lost = null; throw e; }
      return result;
    },
  };
  w.cards = {
    post: async (id, request) => { if (w.cardsDown) throw new Error("no way to Teams"); w.posts.push({ id, request }); if (w.crash) { const e = w.crash; w.crash = null; throw e; } },
    close: async (id, result, title) => { if (w.cardsDown) throw new Error("no way to Teams"); w.closes.push({ id, title, ...result }); },
  };
  w.store = memoryStore();
  /** PKM starts again: only the store is kept. */
  w.restart = () => { w.answers = new Answers({ store: w.store, needs: w.needs, cards: w.cards, owner: async () => w.owner, now: () => w.now, delayMs, log: m => w.logs.push(m) }); return w; };
  w.tap = (id, choice, more = {}) => w.answers.answer({ card: id, choice, by: ME, ...more });
  return w.restart();
}
