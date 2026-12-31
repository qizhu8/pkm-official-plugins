/**
 * "Copy result": what is needed to see why a step was read wrongly, from what the helper told: what lay under the pointer, what changed, and
 * when. No picture, no text he typed (only how many letters), nothing of a field that PKM may not read. It leaves this computer only when he
 * pastes it somewhere.
 */
import type { Derived, Node, Told } from "./steps.js";

export type Trace = Record<string, unknown>;
const thing = (n?: Node | null) => n ? { role: n.role, name: FIELD.test(n.role) && n.name === n.value ? "" : n.name.slice(0, 80), ...(n.automationId ? { id: n.automationId } : {}), at: [n.rect.x, n.rect.y, n.rect.width, n.rect.height] } : null;
const FIELD = /^(edit|document|combo box|spinner)$/;

/** One line for each thing the helper told; `since`: the beginning of the recording. */
export function trace(e: Told, since: number): Trace {
  const t = e.at - since;
  switch (e.event) {
    case "show.look": return { t, look: e.n, ...(e.done ? {} : { moving: true }), ...(e.secret ? { secret: true } : {}), things: e.nodes.length, named: e.nodes.filter(n => n.name.trim()).length, windows: e.windows.map(w => w.title.slice(0, 80)), ...(e.field ? { field: { ...thing(e.field), letters: e.field.password ? 0 : (e.field.text ?? e.field.value ?? "").length } } : {}) };
    case "show.press": return { t, press: e.button, ...(e.count > 1 ? { count: e.count } : {}), p: [e.p.x, e.p.y], ...(e.end ? { end: [e.end.x, e.end.y] } : {}), over: thing(e.over ?? e.hover ?? e.live), look: e.look, ms: e.to - e.at };
    case "show.typed": return { t, typed: e.secret ? "hidden" : e.n, field: thing(e.field) };
    case "show.key": return { t, keys: e.keys.join("+"), focus: thing(e.focus) };
    case "show.wheel": return { t, wheel: [e.p.x, e.p.y] };
  }
}

/** A step he took out leaves nothing here either. */
export function without(all: Trace[], s: { from: number; to: number }, since: number): Trace[] {
  // What it left behind (where the cursor stands) is told until he does the next thing.
  const next = all.find(x => !x.windows && !x.mic && Number(x.t) > s.to - since), until = next ? Number(next.t) : Infinity;
  return all.filter(x => !!x.mic || Number(x.t) < s.from - since || Number(x.t) >= until);
}

/** As one text to paste. `says`: the sentences as he sees them. */
export function report(r: Derived, says: Record<string, { text: string; after: string }>, traces: Trace[], about: Record<string, unknown>): string {
  const typed = [...r.steps.flatMap(s => s.do.what === "type" && s.do.text ? [s.do.text] : []), ...r.params.filter(x => x.from === "typed").map(x => x.example)].filter(x => x.length > 2).sort((a, b) => b.length - a.length), hide = (t: string) => typed.reduce((x, w) => x.split(w).join(`(${w.length} letters)`), t);
  const when = (ms: number) => `${((ms - r.startedAt) / 1000).toFixed(1)}s`;
  const lines = [`PKM, shown by the user · ${JSON.stringify(about)}`, `program ${JSON.stringify(r.program)}`, `${r.steps.length} steps, ${r.notes.length} sentences, ${((r.endedAt ?? r.startedAt) - r.startedAt) / 1000}s${r.ended ? `, ended: ${r.ended}` : ""}, pauses ${r.pauses.length}`, `microphone: ${traces.filter(x => x.mic).map(x => JSON.stringify(x)).join(" ") || "never on"}`, "",
    ...r.parts.flatMap(p => [`## ${p.name || "(no name)"}${p.kept ? ` · in the manual: ${p.kept.state}` : ""}${p.check ? ` · check: ${p.check}` : ""}`, ...p.steps.flatMap(id => {
      const s = r.steps.find(x => x.id === id)!, w = says[id];
      return [`- ${id} ${when(s.from)} ${w?.text ?? ""}${w?.after ? ` → ${w.after}` : ""}${s.weak ? ` [${s.weak}]` : ""}${s.risk ? ` [${s.risk}]` : ""}`, ...r.notes.filter(n => n.step === id).map(n => `    said ${when(n.from)}: ${n.text}`)];
    })]),
    ...r.notes.filter(n => !n.step).map(n => `said ${when(n.from)}, at no step: ${n.text}`), "", "questions:", JSON.stringify(r.questions), "steps:", ...r.steps.map(({ picture: _, ...s }) => JSON.stringify({ ...s, from: s.from - r.startedAt, to: s.to - r.startedAt })), "told by the helper:", ...traces.filter(x => !x.mic).map(x => JSON.stringify(x))];
  // The title of a program's main window is mostly the name of a file or a person; the program itself stands above.
  return hide(lines.join("\n")).replace(/"(window|windows)":("(?:[^"\\]|\\.)*"|\[[^\]]*\])/g, (_, key, v) => `"${key}":${v.replace(/"(?:[^"\\]|\\.)*[ ][-–—][ ](?:[^"\\]|\\.)*"/g, '"‹title›"')}`);
}
