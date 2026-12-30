/**
 * PKM does a function he showed once more, with other values: no model, only the names, the keys and what was seen then. Before each step it
 * finds the thing by its name, after each it looks whether the same happened. Where something is missing or goes another way it stops there
 * and says so. What sends, buys, deletes or writes over something is asked before, each time. Only what a program reads at the end is proof.
 */
import { beside, filled, proofOf, thing, type Derived, type Look, type Mark, type Node, type Part, type Step, type Thing, type Window } from "./steps.js";

export type Act = Record<string, unknown>;
/** What it needs of a task (index.ts): only the windows of this program. */
export interface Hands {
  nodes(): Promise<Node[]>; windows(): Promise<Array<Window & { front?: boolean }>>; do(actions: Act[]): Promise<void>;
  /** The colours at these places of the screen now. */ colours(at: Array<[number, number]>): Promise<Array<number[] | null>>;
  /** He decides about a step that cannot be taken back. */ mayI(step: Step): Promise<boolean>;
  begins(step: Step): (error?: string) => void;
}
export interface Came { /** `done`: one step only, and nothing there tells whether it worked. */ state: "proven" | "done" | "differs" | "stopped"; step?: string; why?: string; saw?: string; /** The same for the manual, without his values: "QR <Number>". */ pattern?: string; /** Taken back afterwards: a program saw that all was as before. */ undone?: boolean }
/** For the page and the manual: which of its words, with what in them. */
export type Reason = { is: "missing" | "several" | "place" | "before" | "secret" | "unread" | "no" | "result" | "window" | "slider" | "none" | "ink"; name?: string };
export class Differs extends Error { constructor(readonly reason: Reason) { super(`${reason.is}${reason.name ? `: ${reason.name}` : ""}`); } }

const flat = (t: string | undefined) => (t ?? "").replace(/\s+/g, " ").trim(), low = (t: string | undefined) => flat(t).toLowerCase();
const center = (r: { x: number; y: number; width: number; height: number }) => ({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) });
const FIELD = /^(edit|document|combo box|spinner)$/;
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Why it cannot be done again at all, before anything is done. */
export function cannot(r: Derived, p: Part): { step: string; reason: Reason } | null {
  const steps = stepsOf(r, p);
  for (const s of steps) {
    if (s.do.what === "type" && s.do.unread) return { step: s.id, reason: { is: "unread" } };
    if (s.do.what === "drag" && s.do.out) return { step: s.id, reason: { is: "window" } };
  }
  return proofOf(steps) || inked(steps) ? null : { step: steps.at(-1)!.id, reason: { is: "none" } };
}
/** Something was drawn or rubbed out: that is seen on the picture itself. */
const inked = (steps: Step[]) => steps.findLast(s => s.target?.surface && s.do.what === "drag" && s.do.by);
const stepsOf = (r: Derived, p: Part) => p.steps.map(id => r.steps.find(s => s.id === id)!);

/** The same thing, now. `values` are in its name already. */
export function same(t: Thing, look: Look): Node | null {
  const nodes = look.nodes.filter(n => n.role === t.role && n.enabled !== false && n.rect.width > 0), one = (l: Node[]) => l.length === 1 ? l[0] : null;
  if (t.like) {
    const l = nodes.filter(n => low(n.name).includes(low(t.like)));
    if (l.length > 1) { const whole = one(l.filter(n => low(n.name) === low(t.like) || low(n.name).startsWith(`${low(t.like)} `))); if (whole) return whole; throw new Differs({ is: "several", name: t.like }); }
    return l[0] ?? null;
  }
  if (t.name) {
    const l = nodes.filter(n => flat(n.name) === flat(t.name)), its = t.id ? l.filter(n => n.automationId === t.id) : l, all = its.length ? its : l;
    if (all.length > 1) { if (t.nth !== undefined && t.of === all.length) return all[t.nth]; throw new Differs({ is: "several", name: t.name }); }
    // In another language it is called differently, but the program itself still calls it the same.
    return all[0] ?? (t.id ? one(nodes.filter(n => n.automationId === t.id)) : null);
  }
  if (t.id) return one(nodes.filter(n => n.automationId === t.id));
  if (t.near) return one(nodes.filter(n => !flat(n.name) && beside(n, look) === t.near));
  return t.nth !== undefined && FIELD.test(t.role) ? nodes.filter(n => !flat(n.name))[t.nth] ?? null : null;
}
/** Where to press: the middle of the thing; without a name beside its neighbour; else the same part of the window. */
export function spot(t: Thing, look: Look, at?: { x: number; y: number }): { x: number; y: number; node: Node | null } | null {
  const node = t.role || t.name || t.id ? same(t, look) : null;
  if (node) return at ? { x: Math.round(node.rect.x + at.x * node.rect.width), y: Math.round(node.rect.y + at.y * node.rect.height), node } : { ...center(node.rect), node };
  if (t.name || t.like || t.id) return null;
  if (t.beside) { const b = look.nodes.filter(n => flat(n.name) === t.beside!.name); if (b.length === 1) { const c = center(b[0].rect); return { x: c.x + t.beside.dx, y: c.y + t.beside.dy, node: null }; } }
  const w = look.windows.find(w => t.window ? flat(w.title) === flat(t.window) : w.main) ?? look.windows[0];
  return t.place && w ? { x: Math.round(w.rect.x + t.place.x * w.rect.width), y: Math.round(w.rect.y + t.place.y * w.rect.height), node: null } : null;
}

const starred = (want: string) => new RegExp(`^${flat(want).split("*").map(x => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[^\\s]*")}$`, "i");
/** Whether what happened then has happened now. */
export function holds(m: Mark, before: Look, now: Look): boolean {
  const is = starred(m.name), count = (l: Look) => l.nodes.filter(n => (!m.role || n.role === m.role) && is.test(flat(n.name))).length, titled = (l: Look) => l.windows.some(w => is.test(flat(w.title)));
  const its = now.nodes.filter(n => (!m.role || n.role === m.role) && (is.test(flat(n.name)) || !flat(n.name) && is.test(beside(n, now))));
  switch (m.kind) {
    case "opened": return m.popup ? now.windows.some(w => flat(w.title) === m.popup) : titled(now);
    case "closed": return m.popup ? !now.windows.some(w => flat(w.title) === m.popup) : !titled(now);
    case "title": return titled(now);
    case "new": return count(now) > count(before);
    case "gone": return count(now) < count(before) || !count(now);
    case "value": return its.some(n => low(n.value) === low(m.value));
    case "state": return its.some(n => m.value === "enabled" ? n.enabled !== false : n.state === m.value);
  }
}
/** Without these the next step has nothing to stand on; the rest may be different (a clock, a number of rows). */
const MUST = /^(opened|closed)$/;

export async function again(h: Hands, r: Derived, p: Part, values: Record<string, string>, { only, keep, elsewhere }: { only?: string; /** At another place of the canvas than he did it. */ elsewhere?: boolean; /** For a task: what was done stays. */ keep?: boolean } = {}): Promise<Came> {
  const put = <T>(v: T): T => typeof v === "string" ? filled(v, r.params, values) as T : Array.isArray(v) ? v.map(put) as T : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, put(x)])) as T : v;
  const main = flat(r.program.window), look = async (): Promise<Look> => {
    const [nodes, windows] = [await h.nodes(), await h.windows()], front = windows.find(w => w.front) ?? windows[0];
    return { event: "show.look", n: 0, at: Date.now(), done: true, secret: false, field: null, nodes, windows: windows.map(w => ({ ...w, main: windows.length === 1 || flat(w.title) === main || !windows.some(x => flat(x.title) === main) && w === front })) };
  };
  const steps = stepsOf(r, p).filter(s => only === undefined ? !s.looked : s.id === only).map(s => ({ ...s, do: put(s.do), ...(s.target ? { target: put(s.target) } : {}), ...(s.after ? { after: put(s.after) } : {}) }) as Step), draws = inked(steps), end = draws ? null : proofOf(steps);
  if (elsewhere) aside(steps);
  let back: (() => Promise<boolean>) | null = null;
  let saw = "", at = steps[0].id;
  try {
    for (const s of steps) {
      at = s.id;
      const over = h.begins(s);
      try {
        let now = await look();
        const find = async (t: Thing, inside?: { x: number; y: number }) => {
          for (const until = Date.now() + 4000; ; now = await look()) {
            const x = spot(t, now, inside);
            if (x) return x;
            if (Date.now() > until) throw new Differs({ is: "missing", name: t.name || t.like || t.near || t.beside?.name || t.id });
            await wait(250);
          }
        };
        const d = s.do, t = s.target, where = t && d.what !== "keys" ? await find(t, "at" in d ? d.at : undefined) : null;
        // A place that is only a part of the window is a guess: never for something that cannot be taken back.
        if (where && !where.node && s.risk) throw new Differs({ is: "place" });
        if (d.what === "type" && d.secret) throw new Differs({ is: "secret", name: t?.name || t?.near });
        if (s.risk && !await h.mayI(s)) return { state: "stopped", step: s.id, why: JSON.stringify({ is: "no" } satisfies Reason) };
        const before = s.risk ? await look() : now, here = s.risk && t && where ? await find(t, "at" in d ? d.at : undefined) : where, on = here && { x: here.x, y: here.y, space: "screen", ...(here.node?.name ? { verify: { name: here.node.name, role: here.node.role } } : {}) };
        const click = (more: Act = {}) => h.do([{ type: "click", ...on!, ...more }]);
        switch (d.what) {
          case "click": await (d.twice ? click({ type: "double_click" }) : click(d.button ? { button: d.button } : {})); break;
          case "check": if ((here!.node?.state === "on") !== d.on) await click(); break;
          case "keys": await h.do([{ type: "keypress", keys: d.keys.join("+").split("+").map(k => k.toUpperCase().replace(/^CONTROL$/, "CTRL").replace(/^ESCAPE$/, "ESC")) }]); break;
          case "type":
            if (on) await click();
            if (on && !d.adds) await h.do([{ type: "keypress", keys: ["CTRL", "A"] }]);
            await h.do([d.text ? { type: "type", text: d.text } : { type: "keypress", keys: ["DELETE"] }]);
            break;
          case "choose": {
            await click();
            const option = await (async () => { for (const until = Date.now() + 4000; ;) { const l = (await look()).nodes.filter(n => /^(list item|menu item|option|data item)$/.test(n.role) && flat(n.name) === flat(d.option)); if (l.length) return l[0]; if (Date.now() > until) throw new Differs({ is: "missing", name: d.option }); await wait(200); } })();
            await h.do([{ type: "click", ...center(option.rect), space: "screen", verify: { name: option.name, role: option.role } }]);
            break;
          }
          case "set": await slide(h, look, t!, d.value, on!); break;
          case "drag": {
            const places: Array<[number, number]> = [];
            const w = before.windows.find(x => t?.window ? flat(x.title) === flat(t.window) : x.main) ?? before.windows[0], of = t?.surface && here!.node ? here!.node.rect : w.rect, to = d.to ? await find(d.to) : { x: Math.round(here!.x + (d.by?.x ?? 0) * of.width), y: Math.round(here!.y + (d.by?.y ?? 0) * of.height) };
            for (let n = 2; n <= 10; n++) places.push([Math.round(here!.x + (to.x - here!.x) * n / 12), Math.round(here!.y + (to.y - here!.y) * n / 12)]);
            const was = s === draws ? await h.colours(places) : [];
            await h.do([{ type: "drag", path: Array.from({ length: 25 }, (_, n) => ({ x: Math.round(here!.x + (to.x - here!.x) * n / 24), y: Math.round(here!.y + (to.y - here!.y) * n / 24), space: "screen" })) }]);
            if (s === draws) {
              await wait(300);
              const is = await h.colours(places), other = is.filter((c, i) => c && was[i] && c.reduce((sum, v, k) => sum + Math.abs(v - was[i]![k]), 0) > 60).length;
              if (other < places.length * .6) throw new Differs({ is: "ink", name: `${other}/${places.length}` });
              saw = `${other} of ${places.length} places on the way have another colour than before`;
              back = async () => { const now = await h.colours(places); return now.every((c, i) => !c || !was[i] || c.reduce((sum, v, k) => sum + Math.abs(v - was[i]![k]), 0) <= 60); };
            }
          }
        }
        const marks = (s.after?.marks ?? []).filter(m => MUST.test(m.kind) || !!end && s === end.step && m === end.mark), until = Date.now() + Math.max(3000, (s.after?.slow ?? 0) * 3);
        for (let after = await look(); ; after = await look()) {
          const miss = marks.find(m => !holds(m, before, after));
          if (!miss) break;
          if (Date.now() > until) throw new Differs({ is: "result", name: miss.kind === "value" ? `${miss.name}: ${miss.value}` : miss.name });
          await wait(250);
        }
        if (end && s === end.step) {
          // It was so already: then this shows nothing.
          if (end.mark.kind !== "new" && end.mark.kind !== "gone" && holds(end.mark, before, before)) throw new Differs({ is: "before", name: end.mark.name });
          back = async () => !holds(end.mark, before, await look());
          saw = end.mark.value ? `${end.mark.name}: ${end.mark.value}` : end.mark.name;
        }
        over();
      } catch (error) { over((error as Error).message); throw error; }
    }
    const undone = back && !keep && only === undefined ? await takeBack(h, r, p, steps, back) : undefined;
    const mark = draws ? null : proofOf(stepsOf(r, p).filter(s => only === undefined || s.id === only))?.mark, open = (t: string) => t.replace(/\{\{([^{}]+)\}\}\*?/g, "<$1>");
    return saw ? { state: "proven", saw, pattern: mark ? open(mark.value ? `${mark.name}: ${mark.value}` : mark.name) : saw, ...(undone === undefined ? {} : { undone }) } : { state: "done" };
  } catch (error) {
    if (error instanceof Differs) return { state: "differs", step: at, why: JSON.stringify(error.reason) };
    return { state: "stopped", step: at, why: (error as Error).message };
  }
}

/** All of it a little nearer to the middle of the canvas, so that it stays inside. */
function aside(steps: Step[]): void {
  const at = steps.map(s => s.target?.surface && "at" in s.do ? s.do : null).filter(d => d?.at) as Array<{ at: { x: number; y: number } }>;
  if (!at.length) return;
  const dx = at[0].at.x > .5 ? -.07 : .07, dy = at[0].at.y > .5 ? -.07 : .07;
  for (const d of at) d.at = { x: Math.min(.98, Math.max(.02, d.at.x + dx)), y: Math.min(.98, Math.max(.02, d.at.y + dy)) };
}
/**
 * The way he took it back, else Ctrl+Z where something was drawn: the last thing done there is PKM's own, so nothing of his is touched. Not
 * tried where he did not show it and nothing tells whether there is anything to take back.
 */
async function takeBack(h: Hands, r: Derived, p: Part, steps: Step[], back: () => Promise<boolean>): Promise<boolean | undefined> {
  const drawn = steps.filter(s => s.target?.surface && (s.do.what === "drag" || s.do.what === "click")).length;
  if (r.undos?.[p.first] === "-" || !p.undo && !drawn) return undefined;
  // Long enough that he sees what came.
  await wait(1200);
  for (let n = 0; n < Math.max(1, drawn); n++) { await h.do([{ type: "keypress", keys: ["CTRL", "Z"] }]); await wait(200); }
  for (const until = Date.now() + 1500; ; await wait(200)) { if (await back()) return true; if (Date.now() > until) return false; }
}

/** With the arrow keys, until it says the number. */
async function slide(h: Hands, look: () => Promise<Look>, t: Thing, want: string, on: Act) {
  const read = async () => Number(same(t, await look())?.value?.replace(/[^\d.-]/g, "")), to = Number(want.replace(/[^\d.-]/g, ""));
  if (!Number.isFinite(to)) throw new Differs({ is: "slider", name: t.name });
  let now = await read();
  if (now !== to) await h.do([{ type: "click", ...on }]);
  now = await read();
  // One press of a key first: how far it goes is different in each program.
  for (let step = 0, n = 0; n < 12 && now !== to; n++) {
    const far = Math.abs(to - now), times = step ? Math.max(1, Math.min(100, Math.floor(far / step))) : 1;
    await h.do(Array.from({ length: times }, () => ({ type: "keypress", keys: [to > now ? "RIGHT" : "LEFT"] })));
    const next = await read();
    if (next === now && !step) return track(h, look, t, to);
    if (!Number.isFinite(next) || Math.abs(to - next) >= far) throw new Differs({ is: "slider", name: t.name });
    step = Math.abs(next - now) / times;
    now = next;
  }
  if (now !== to) throw new Differs({ is: "slider", name: t.name });
}
/** Where the arrow keys do nothing: a press on its track, nearer each time. */
async function track(h: Hands, look: () => Promise<Look>, t: Thing, to: number) {
  let low = 0, high = 1;
  for (let n = 0; n < 9; n++) {
    const at = (low + high) / 2, r = same(t, await look())?.rect;
    if (!r) break;
    const tall = r.height > r.width;
    await h.do([{ type: "click", space: "screen", x: Math.round(r.x + (tall ? .5 : at) * r.width), y: Math.round(r.y + (tall ? 1 - at : .5) * r.height) }]);
    await wait(120);
    const now = Number(same(t, await look())?.value?.replace(/[^\d.-]/g, ""));
    if (now === to) return;
    if (now < to) low = at; else high = at;
  }
  throw new Differs({ is: "slider", name: t.name });
}
