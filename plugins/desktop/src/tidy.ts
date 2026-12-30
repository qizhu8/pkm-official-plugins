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
      const { element: _element, x: _x, y: _y, name: _name, role: _role, seconds: _seconds, ...rest } = a;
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
