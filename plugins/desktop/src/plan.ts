/**
 * Several actions in one answer of the model, also on things that only appear on the way: a menu, its submenu, the dialog it
 * opens. Such a target is given by its name, and waited for. So a row menu > submenu > dialog > file > fields is one call of
 * the model instead of ten.
 *
 * Nothing is relaxed for it: PKM looks again before each part, and each part goes the same way as a step alone (what is under
 * the pointer, the review, the user's rules, the helper's checks). A step the user reviews is never done in the middle.
 */
import type { UiTree } from "@pkm/sdk/contracts/computer-v2";
import { ROLE, USABLE } from "./tree.js";

type Node = UiTree["nodes"][number];
export type Raw = Record<string, unknown> & { type?: string };

export const MOST_ACTIONS = 15;
/** Seconds to wait for a target or a condition, unless the model says otherwise. */
const WAIT = 10, LONGEST = 120;

const flat = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
/** Names are cut in the list the model reads. */
const wanted = (s: unknown) => flat(s).replace(/…$/, "");
const isRole = (n: Node, role: unknown) => !flat(role) || n.role === flat(role) || (ROLE[n.role] ?? n.role) === flat(role) || flat(role) === "menu item" && n.role === "menu item";

/** Parts that can be sent at once: a new one begins where something has to be looked for. */
export function parts(actions: Raw[]): Raw[][] {
  const out: Raw[][] = [];
  for (const a of actions) {
    const waits = a.type === "wait_for" || a.type === "wait" || typeof a.name === "string";
    if (!out.length || waits || out.at(-1)!.some(b => b.type === "wait_for" || b.type === "wait")) out.push([a]);
    else out.at(-1)!.push(a);
  }
  return out;
}

export const needsPlan = (actions: Raw[]) => actions.some(a => a.type === "wait_for" || a.type === "wait" || typeof a.name === "string");

/**
 * The element with this name: the whole name before a part of it, what can be used before mere text, and of several the one
 * that was not there before (`known`). A sentence when it cannot be told which one.
 */
export function byName(nodes: Node[], name: unknown, role: unknown, known: (n: Node) => boolean): Node | string | null {
  const text = wanted(name);
  if (!text) return "a name must not be empty";
  const rank = (n: Node) => {
    const own = flat(n.name);
    const how = own === text ? 0 : own.startsWith(text) ? 1 : own.includes(text) ? 2 : 9;
    return how === 9 ? 99 : (USABLE.has(n.role) ? 0 : 10) + how;
  };
  const found = nodes.filter(n => isRole(n, role) && rank(n) < 99 && n.enabled !== false);
  const best = Math.min(...found.map(rank));
  let same = found.filter(n => rank(n) === best);
  if (same.length > 1) { const fresh = same.filter(n => !known(n)); if (fresh.length) same = fresh; }
  return same.length > 1 ? `${same.length} elements are named “${String(name)}”: use the id of the right one, or its role` : same[0] ?? null;
}

/** Whether what `wait_for` waits for is so. */
export function holds(a: Raw, nodes: Node[], window: string): boolean {
  const is = (typeof a.window !== "string" || flat(window).includes(wanted(a.window)))
    && (typeof a.name !== "string" || nodes.some(n => isRole(n, a.role) && n.enabled !== false && (flat(n.name).includes(wanted(a.name)) || flat(n.value).includes(wanted(a.name)))));
  return a.gone === true ? !is : is;
}

export const patience = (a: Raw) => Math.min(LONGEST, Math.max(1, Number(a.seconds) || WAIT));

/** In words, for the task list and the model. */
export function describe(a: Raw): string {
  const what = typeof a.name === "string" ? `“${a.name}”` : typeof a.window === "string" ? `the window “${a.window}”` : "a moment";
  return a.type === "wait_for" ? `wait until ${what} is ${a.gone === true ? "gone" : "there"}` : a.type === "wait" ? "wait a moment" : `${a.type} ${what}`;
}
