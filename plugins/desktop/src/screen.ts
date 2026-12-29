/**
 * Windows of programs as a table job uses them: the same "what is there" and "do this" as a page of Real Browser (web.ts), from
 * UI Automation. So one way of recording, finding and repairing serves both, and one row can go from a page to a window and back.
 */
import type { Action, DesktopTask } from "./desktop.js";
import type { Raw } from "./plan.js";
import type { Element, Page, Step } from "./routine.js";
import type { StepRecord } from "./desktop.js";
import { ROLE } from "./tree.js";
import type { Did, Reviewed, Stop, Uploaded, WebAction } from "./web.js";

export interface Node { id: string; role: string; name: string; value?: string; state?: string; rect?: { x: number; y: number; width: number; height: number }; parent?: string | null; enabled?: boolean; password?: boolean; automationId?: string }

const ROLES: Record<string, string> = { edit: "textbox", document: "textbox", "combo box": "combobox", "check box": "checkbox", "radio button": "radio", hyperlink: "link", "list item": "option", "menu item": "menuitem", "tree item": "treeitem", "tab item": "tab", "split button": "button", "data item": "cell", spinner: "spinbutton" };
/** The short names the model reads. */
const SHORT = Object.fromEntries(Object.entries(ROLE).map(([k, v]) => [v, k]));
const role = (r: string) => ROLES[r] ?? r;
const mapped = (r: unknown) => typeof r === "string" ? role(SHORT[r] ?? r) : undefined;
/** Automation ids that are only numbers, or made anew, tell nothing. */
const speaks = (id: string | undefined) => id && !/^\d+$|[0-9a-f]{8}-[0-9a-f]{4}/i.test(id) ? id : undefined;

/** One element as a page would tell it. `nodes`: all of its window. */
export function elementOf(n: Node, nodes: Node[], title: string): Element {
  const field = ["textbox", "combobox", "spinbutton"].includes(role(n.role)), r = n.rect;
  // The words to the left of a field, or right above it.
  const beside = !field || !r ? [] : nodes.filter(t => t.role === "text" && t.name.trim() && t.rect).flatMap(t => {
    const b = t.rect!, left = r.x - (b.x + b.width), level = Math.abs(b.y + b.height / 2 - (r.y + Math.min(r.height, 40) / 2)), above = r.y - (b.y + b.height);
    return left >= -4 && left < 260 && level < 16 ? [{ t, d: left }] : above >= -4 && above < 30 && Math.abs(b.x - r.x) < 40 ? [{ t, d: above + 300 }] : [];
  }).sort((a, b) => a.d - b.d);
  const near = beside[0]?.t.name.trim().replace(/\s*[:：]$/, ""), automation = speaks(n.automationId);
  return { ref: n.id, role: role(n.role), name: n.name.trim() || near || "", ...(automation ? { field: automation } : {}), ...(near ? { near } : {}), ...(n.password ? { type: "password" } : ["check box", "radio button"].includes(n.role) ? { checked: n.state === "on" || n.state === "selected" } : field ? { value: n.value ?? "" } : {}),
    ...(n.enabled === false ? { disabled: true } : {}), ...(title ? { in: [{ role: "dialog", name: title }] } : {}) };
}

export class Screen {
  constructor(private readonly task: DesktopTask, private readonly record: () => StepRecord | undefined) {}

  async see(): Promise<({ status: "ok" } & Page) | Stop> {
    const f = await this.task.observe({ uiTree: true, image: { what: "none" } }), nodes = (f.uiTree?.nodes ?? []) as unknown as Node[], w = f.foreground;
    // Not to be used, or not here: nothing is read, and nothing is found.
    return { status: "ok", url: `app://${w.app}`, title: w.title, elements: nodes.filter(n => n.role !== "text" && n.role !== "window").map(n => elementOf(n, nodes, w.title)), text: [w.title, ...nodes.filter(n => n.name.trim()).map(n => n.name.trim())].join("\n") };
  }

  private async act(actions: Action[], reviewed: boolean): Promise<Did | Stop> {
    const step = this.record(), r = await this.task.act(actions, step?.intent ?? "", undefined, this.task.record.next, true, { step, more: true, said: [], reviewed });
    if (r.status === "completed") return { status: "ok", results: [{ status: "done", sent: "yes" }] };
    // The user did it (a password, a prompt), or was in the way: look again.
    if (r.status === "handoff") { await this.task.handed(); return { status: "user" }; }
    const at = (r.results as Array<{ status: string; sent?: boolean }>).find(x => x.status !== "done"), no = !r.results.length || at?.sent === false && r.results[0] === at;
    return { status: "failed", results: [{ status: "failed", sent: no ? "no" : "unknown", error: r.reason }] };
  }

  async do([a]: WebAction[], reviewed?: Reviewed): Promise<Did | Stop> {
    const element = "ref" in a ? { element: a.ref } : {}, go = (...list: unknown[]) => this.act(list as Action[], !!reviewed);
    switch (a.type) {
      case "fill": return go({ type: "click", ...element }, { type: "keypress", keys: ["CTRL", "A"] }, a.text ? { type: "type", text: a.text } : { type: "keypress", keys: ["DELETE"] });
      case "press": return go({ type: "keypress", keys: a.keys.map(k => k.toUpperCase()) });
      case "choose": {
        const first = await go({ type: "click", ...element });
        if (first.status !== "ok") return first;
        for (let i = 0; i < 20; i++) {
          const p = await this.see(), o = p.status === "ok" ? p.elements.filter(e => ["option", "menuitem", "listitem"].includes(e.role) && e.name.trim().toLowerCase() === a.option.trim().toLowerCase()) : [];
          if (o.length === 1) return go({ type: "click", element: o[0].ref });
          await new Promise(r => setTimeout(r, 100));
        }
        return { status: "failed", results: [{ status: "failed", sent: "unknown", error: `there is no option “${a.option}”` }] };
      }
      case "scroll": return go({ type: "scroll", ...element, dx: 0, dy: 400 });
      default: return go({ type: "click", ...element });
    }
  }

  async start(s: Step): Promise<Did | Stop> {
    return this.act([(s.focus ? { type: "focus_app", app: s.app } : { type: "open", ...(s.app ? { app: s.app } : {}), ...(s.target ? { target: s.target } : {}) }) as unknown as Action], false);
  }

  async upload(): Promise<Uploaded | Stop> { return { status: "failed", error: "a window takes no file by its path; type it into its field" }; }

  async wait(ms: number): Promise<{ status: "ok"; changed: boolean } | Stop> {
    const now = async () => { const p = await this.see(); return p.status === "ok" ? JSON.stringify([p.title, p.elements.map(({ ref: _, ...e }) => e), p.text]) : ""; };
    const before = await now(), until = Date.now() + ms;
    for (;;) {
      await new Promise(r => setTimeout(r, Math.min(120, ms)));
      if (await now() !== before) return { status: "ok", changed: true };
      if (Date.now() >= until) return { status: "ok", changed: false };
    }
  }
}

/** The model's actions on the screen as steps that can be repeated; null when one of them cannot (a drag, a place in a picture). */
export function stepsOf(actions: Raw[], node: (id: string) => Element | undefined): Step[] | null {
  const out: Step[] = [];
  const target = (a: Raw): Partial<Step> & { found?: Element } | null => {
    if (typeof a.name === "string") return { name: a.name, ...(mapped(a.role) ? { role: mapped(a.role) } : {}) };
    const e = typeof a.element === "string" ? node(a.element) : undefined;
    return e ? { name: e.name || e.near || e.field || e.role, found: e } : null;
  };
  for (const a of actions) {
    const last = out.at(-1), more = { at: "screen" as const, ...(a.fixed === true ? { fixed: true } : {}) };
    const add = (s: Partial<Step> & { found?: Element }) => { out.push({ ...more, ...s } as Step); return true; };
    const t = target(a);
    let ok = false;
    if (a.type === "click" && (!a.button || a.button === "left") && t) ok = add({ do: "click", ...t });
    else if (a.type === "submit" && t) ok = add({ do: "submit", ...t, shows: (a.shows ?? []) as Step["shows"] });
    else if (a.type === "keypress" && Array.isArray(a.keys)) {
      const keys = a.keys.map(String);
      if (keys.join("+").toUpperCase() === "CTRL+A" && last?.do === "click") ok = true;
      else ok = add({ do: "press", keys });
    } else if (a.type === "type" && typeof a.text === "string") {
      // Into the field that was clicked just before.
      if (t) ok = add({ do: "fill", ...t, with: a.text });
      else if (last?.do === "click" && last.at === "screen") { last.do = "fill"; last.with = a.text; if (a.fixed === true) last.fixed = true; ok = true; }
    } else if (a.type === "wait_for") ok = add({ do: "expect", ...(typeof a.name === "string" ? { name: a.name } : { text: String(a.window ?? "") }), ...(a.gone === true ? { gone: true } : {}), ...(Number(a.seconds) ? { seconds: Number(a.seconds) } : {}) });
    else if (a.type === "focus_app") ok = add({ do: "start", focus: true, app: String(a.app ?? "") });
    else if (a.type === "open") ok = add({ do: "start", ...(a.app ? { app: String(a.app) } : {}), ...(a.target ? { target: String(a.target) } : {}) });
    if (!ok) return null;
  }
  return out;
}
