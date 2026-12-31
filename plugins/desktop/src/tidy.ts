/**
 * A model's actions in the exact form of `pkm.computer` v2. Models know several such tools and mix their forms: `key` for
 * `keys`, "CTRL+L" for two keys, a target on `type`. Refusing them costs a step each time; ignoring the target of a
 * `type` would put the text wherever the focus happens to be.
 */
import type { ActionV2 } from "@pkm/sdk/contracts/computer-v2";

type Raw = Record<string, unknown>;
const list = (v: unknown): string[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).map(String);
/** "CTRL+L" is two keys, "+" is one. */
const split = (name: string) => name.length > 1 && name.includes("+") ? name.split("+").map(k => k.trim() || "+") : [name];
const target = (a: Raw): Raw | null => typeof a.element === "string" && a.element ? { element: a.element } : typeof a.x === "number" && typeof a.y === "number" ? { x: a.x, y: a.y }
  : typeof a.name === "string" && a.name.trim() ? { name: a.name.trim(), ...(typeof a.role === "string" && a.role ? { role: a.role } : {}), ...(Number(a.seconds) > 0 ? { seconds: Number(a.seconds) } : {}) } : null;
const same = (a: Raw | null, b: Raw | null) => JSON.stringify(a) === JSON.stringify(b);

function one(a: Raw): Raw[] {
  const at = target(a);
  switch (a.type) {
    // Small models call it so, too.
    case "keys": case "key": case "press": case "keypress": {
      const press = { type: "keypress", keys: [...list(a.keys), ...list(a.keys === undefined ? a.key : undefined)].flatMap(split) };
      return at ? [{ type: "click", ...at }, press] : [press];
    }
    case "key_down": case "key_up": return [{ type: a.type, key: list(a.key ?? a.keys)[0] }];
    case "type": {
      const text = String(a.text ?? ""), enter = /\r?\n$/.test(text) && !/\n[\s\S]*\n/.test(text);
      const typed = [{ type: "type", text: enter ? text.replace(/\r?\n$/, "") : text }, ...(enter ? [{ type: "keypress", keys: ["ENTER"] }] : [])];
      return at ? [{ type: "click", ...at }, ...typed] : typed;
    }
    case "click": case "double_click": case "triple_click": case "move": case "scroll": case "annotate": {
      // An element id says more than coordinates; both together are refused.
      const { element: _element, x: _x, y: _y, name: _name, role: _role, seconds: _seconds, keys, ...rest } = a, held = a.type === "click" || a.type === "double_click" ? list(empty(keys) ? undefined : keys).flatMap(split) : [];
      // With Ctrl or Shift held: several things are chosen that way.
      if (held.length) return [...held.map(key => ({ type: "key_down", key })), { ...rest, ...at }, ...held.map(key => ({ type: "key_up", key })).reverse()];
      return [{ ...rest, ...at, ...(a.type === "scroll" ? { dx: Number(a.dx) || 0, dy: Number(a.dy) || 0 } : {}) }];
    }
    case "open": {
      const text = (v: unknown) => typeof v === "string" && v.trim() ? v.trim() : undefined;
      const what = text(a.target ?? a.url ?? a.path), bare = !!what && /^[\w .-]+(\.exe)?$/i.test(what) && (/\.exe$/i.test(what) || !/[.]/.test(what));
      // "notepad.exe" as a target is the program.
      const app = text(a.app) ?? (bare ? what : undefined), target = bare && (!text(a.app) || /\.exe$/i.test(what!)) ? undefined : what;
      return [{ type: "open", ...(app ? { app } : {}), ...(target ? { target } : {}), ...(a.newWindow === true ? { newWindow: true } : {}) }];
    }
    // Until something is there, or gone.
    case "wait_for": {
      const text = (v: unknown) => typeof v === "string" && v.trim() ? v.trim() : undefined;
      const name = text(a.name ?? a.text), window = text(a.window), role = text(a.role);
      return name || window ? [{ type: "wait_for", ...(name ? { name } : {}), ...(role ? { role } : {}), ...(window ? { window } : {}), ...(a.gone === true ? { gone: true } : {}), ...(Number(a.seconds) > 0 ? { seconds: Number(a.seconds) } : {}) }] : [];
    }
    case "wait": return [{ type: "wait", ms: Math.min(10_000, Math.max(0, Math.round(Number(a.ms ?? 500)) || 0)) }];
    default: return [a];
  }
}

// ---- what an action does not take ----

const AT = ["element", "x", "y", "name", "role", "seconds"];
/** What each type of action takes. Anything else is said to the model instead of being left out: it believes that it happened. */
export const TAKES: Record<string, readonly string[]> = {
  click: [...AT, "button", "keys"], double_click: [...AT, "keys"], triple_click: AT, move: AT, scroll: [...AT, "dx", "dy"], drag: ["path", "x", "y"], annotate: [...AT, "shape", "text", "ttlMs"],
  type: [...AT, "text"], keypress: [...AT, "keys", "key"], key_down: ["key", "keys"], key_up: ["key", "keys"], wait: ["ms"], wait_for: ["name", "text", "role", "window", "gone", "seconds"],
  open: ["app", "target", "url", "path", "newWindow"], focus_app: ["app"], annotate_clear: [], handoff: ["reason", "kind", "app", "steps"], submit: [...AT, "button", "shows"],
};
const CALLED: Record<string, string> = { keys: "keypress", key: "keypress", press: "keypress" };
/** In a table every action may say which values are the same for each row, and where the recorded steps go on. */
const ROWS = ["fixed", "resume"];
const HELD = /^(ctrl|control|shift|alt)$/i;
const empty = (v: unknown): boolean => v === undefined || v === null || v === "" || v === false || Array.isArray(v) && !v.length;
/** One line for the first action with something it does not take: what to send instead. Then nothing of the list is done. */
export function misplaced(actions: unknown): string | null {
  for (const [i, a] of (Array.isArray(actions) ? actions : []).entries()) {
    if (!a || typeof a !== "object") continue;
    const type = CALLED[a.type] ?? String(a.type), takes = TAKES[type];
    if (!takes) continue;
    const at = target(a) ?? {}, says = (what: string, ...send: Raw[]) => `actions[${i}]: a ${type} ${what}${send.length ? `; send ${send.map(x => JSON.stringify(x)).join(", ")}` : ""}. Nothing was done`;
    const held = type === "click" || type === "double_click" ? list(empty(a.keys) ? undefined : a.keys).flatMap(split) : [];
    if (held.some(k => !HELD.test(k))) return says("presses no keys", { type, ...at }, { type: "keypress", keys: held });
    for (const k of Object.keys(a)) {
      if (k === "type" || takes.includes(k) || ROWS.includes(k) || empty(a[k])) continue;
      if (k === "text" || k === "value") return type === "keypress" ? says("types nothing", { type: "keypress", keys: list(a.keys ?? a.key) }, { type: "type", text: String(a[k]) }) : AT.every(x => takes.includes(x)) && type !== "scroll" && type !== "move" ? says("types nothing", ...(type === "type" ? [] : [{ type, ...at }]), { type: "type", text: String(a[k]) }) : says(`takes no ${k}`);
      if (k === "keys" || k === "key") return says("presses no keys", { ...Object.fromEntries(Object.entries(a).filter(([x]) => x !== k)) }, { type: "keypress", keys: list(a[k]).flatMap(split) });
      if (k === "id" && takes.includes("element")) return says("takes no id", { type, element: String(a.id), ...(a.text ? { text: a.text } : {}) });
      return says(`takes no ${k}, only ${takes.join(", ")}`);
    }
  }
  return null;
}

export function tidyActions(actions: unknown): ActionV2[] {
  const out: Raw[] = [];
  for (const a of Array.isArray(actions) ? actions : []) {
    const next = a && typeof a === "object" ? one(a as Raw) : [a as Raw];
    const last = out[out.length - 1];
    // "click it, then type into it" is one click.
    if (next.length > 1 && next[0].type === "click" && last?.type === "click" && same(target(last), target(next[0]))) next.shift();
    out.push(...next);
  }
  return out as unknown as ActionV2[];
}
