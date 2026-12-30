/**
 * A recording as a Recipe of PKM (pkm.automation/v1): one step that does what he showed, with what is another one each time as its inputs. The Recipe carries
 * everything itself, so it can be renamed, copied, have older versions and be read: each step is a sentence, with what PKM needs for it beside. No picture and
 * nothing secret goes into it. Pure: no browser, no files.
 */
import { filled, slot, type Derived, type Param, type Step } from "./recordmodel.js";

export const ACTION = "repeat_shown_steps", LONGEST_S = 3600;
type Json = Record<string, any>;
/** One step as the Recipe has it. `how`: the step for the machine, as JSON; `note`: what he said at it. */
export interface Shown { say: string; how: string; note?: string }
/** What all steps need: the tabs, and the ids in addresses that follow from the rest. */
interface Way { tabs: Derived["tabs"]; params: Param[] }

const SECRET = /pass(word|wd|phrase)|secret|token|api_?key|credential|private_?key|cookie/i;
const slug = (text: string) => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+|_+$/g, "");
/** A name as an Action has it: two words at least, 41 letters at most. */
export function recipeName(title: string, host: string, taken: (name: string) => boolean): string {
  const words = slug(title).split("_").filter(Boolean), base = (words.length > 1 ? words : words.length ? ["repeat", ...words] : ["repeat", ...slug(host).split("_").filter(w => w && !/^(www|com|net|org|localhost)$/.test(w)).slice(0, 2), "steps"]).join("_").slice(0, 38).replace(/_[^_]*$/, m => m.length < 3 ? "" : m).replace(/_+$/, "");
  let name = /_/.test(base) ? base : `repeat_${base || "steps"}`;
  for (let n = 2, first = name; taken(name); n++) name = `${first}_${n}`;
  return name;
}

export interface Made { automation: Json; /** Name of the value → its name as an input. */ inputs: Record<string, string> }
/** `says`: each step as he reads it, in his language. */
export function recipeOf(r: Derived, o: { name: string; version: string; says: string[] }): Made {
  const ask = r.params.filter(p => p.ask && !p.secret), ids: Record<string, string> = {};
  for (const p of ask) {
    let id = slug(p.key).slice(0, 30).replace(/_+$/, "");
    if (!id || SECRET.test(id)) id = "value";
    for (let n = 2, first = id; Object.values(ids).includes(id) || r.params.some(q => q !== p && q.key === id); n++) id = `${first}_${n}`;
    ids[p.key] = id;
  }
  // What is the same each time stands there as it is; an id in an address stays open, because it follows from the others; a secret is his to enter.
  const params: Param[] = [...ask.map(p => ({ key: ids[p.key], example: "", from: p.from, steps: [] })), ...r.params.filter(p => !p.ask && (p.from === "address" || p.secret)).map(p => ({ key: p.key, example: p.example, from: p.from, steps: [], ...(p.secret ? { secret: true as const } : {}) }))];
  const put = <T>(v: T): T => filled(v, [], Object.fromEntries([...ask.map(p => [p.key, slot(ids[p.key])]), ...r.params.filter(p => !p.ask && p.from !== "address" && !p.secret).map(p => [p.key, p.example])]));
  const steps: Shown[] = r.steps.map((s, i) => {
    const { from: _f, to: _t, picture: _p, noPicture: _n, ...how } = put(s), said = r.notes.filter(n => n.step === s.id).map(n => n.text).join(" ").slice(0, 1000);
    return { say: words(o.says[i]) || `Step ${i + 1}`, how: JSON.stringify(how), ...(said ? { note: words(said) } : {}) };
  });
  const title = r.title.replace(/\s+/g, " ").trim().slice(0, 80) || o.name.replaceAll("_", " "), host = hosts(r)[0] ?? "the web", last = r.notes.filter(n => !n.step).map(n => n.text).join(" ").slice(0, 1000);
  return { inputs: ids, automation: { schema: "pkm.automation/v1",
    card: { name: o.name, title: { en: title }, version: o.version, when: `Use this for: ${title}. It does on ${host} what the user showed, in his browser “${r.identity}”.`.slice(0, 240), asks: [title],
      inputs: { type: "object", additionalProperties: false, required: ask.map(p => ids[p.key]), properties: Object.fromEntries(ask.map(p => [ids[p.key], { type: "string", minLength: 1, maxLength: 4000, title: p.key.slice(0, 80), description: { typed: "What he typed there", chosen: "What he chose there", row: "Which one of the list", address: "A part of the address", file: "The whole path of the file" }[p.from], ...(p.from === "file" ? { kind: "file" } : {}) }])) },
      output: { type: "object", additionalProperties: false, required: ["seen", "address"], properties: { seen: { type: "string", description: "What the page showed at the end" }, address: { type: "string", description: "Where it ended" } } },
      effects: effectsOf(r.steps), again: "ask", runs: { longest: LONGEST_S }, ...(ask.length ? { examples: [{ inputs: Object.fromEntries(ask.map(p => [ids[p.key], p.example])) }] } : {}) },
    steps: [{ id: "shown", title: title.slice(0, 80), use: `${ACTION}@1`, with: { browser: r.identity, steps, way: JSON.stringify({ tabs: put(r.tabs), params } satisfies Way), ...(ask.length ? { values: Object.fromEntries(ask.map(p => [ids[p.key], `$inputs.${ids[p.key]}`])) } : {}), ...(last ? { note: words(last) } : {}) } }],
    result: { seen: "$steps.shown.output.seen", address: "$steps.shown.output.address" } } };
}
/** `$…` at the beginning would be read as a value of the Recipe. */
const words = (t: unknown) => String(t ?? "").replace(/\s+/g, " ").trim().slice(0, 1000).replace(/^\$/, "$$$$");
const hosts = (r: Derived) => [...new Set(r.tabs.map(t => { try { return new URL(t.url.replace(/\{\{[^{}]*\}\}/g, "x")).host; } catch { return ""; } }).filter(Boolean))];
/** Said openly: what it sends, buys or deletes, beside that it does something in a page. Each such step is asked about anyway. */
function effectsOf(steps: Step[]): string[] { return [...new Set(["write-local", ...steps.flatMap(s => s.risk ? [{ delete: "delete", purchase: "pay" }[s.risk] ?? "send"] : [])])]; }

/** The steps back from a Recipe. Throws with words when they are not what was made here. */
export function shownSteps(p: { steps: Shown[]; way?: string }): { steps: Step[]; params: Param[]; tabs: Derived["tabs"] } {
  const steps = p.steps.map((s, i) => { try { const x = JSON.parse(s.how); if (x?.do?.tool && typeof x.tab === "string") return { ...x, id: String(x.id ?? `s${i + 1}`), from: 0, to: 0 } as Step; } catch { /* said below */ } throw new Error(`step ${i + 1} cannot be read`); });
  let way: Partial<Way> = {}; try { way = JSON.parse(p.way ?? "{}"); } catch { throw new Error("“way” cannot be read"); }
  return { steps, params: Array.isArray(way.params) ? way.params : [], tabs: Array.isArray(way.tabs) ? way.tabs : [] };
}
