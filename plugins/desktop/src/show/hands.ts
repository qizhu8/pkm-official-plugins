/** What again.ts needs, out of a task that he allowed: its helper lets it reach only the windows of this one program. */
import type { DesktopTask } from "../desktop.js";
import type { Hands } from "./again.js";
import { filled, type Derived, type Node, type Step } from "./steps.js";
import { sentence, type Tongue } from "./words.js";

export function handsOf(task: DesktopTask, r: Derived, values: Record<string, string>, o: { lang: Tongue; taken: string; under?: string; ref?: { app: string; function: string }; name?: string }) {
  const says = (s: Step) => sentence(s, o.lang, t => filled(t, r.params, values));
  const own = async () => (await task.link.request<{ windows: Array<{ window?: number; app: string; title?: string; front?: boolean; minimized?: boolean; at?: number[] }> }>("own.windows", {}, 15_000)).windows.filter(x => x.window !== undefined);
  const hands: Hands = {
    nodes: async () => ((await task.link.request<{ uiTree?: { nodes: Array<Node & { on: Node["rect"] }> } }>("observe", { quick: true, uiTree: { maxNodes: 900, depth: 25, places: true } }, 20_000)).uiTree?.nodes ?? []).map(({ on, ...n }) => ({ ...n, rect: on })),
    windows: async () => (await own()).filter(x => x.at && !x.minimized).map(x => ({ id: x.window!, title: x.title ?? "", rect: { x: x.at![0], y: x.at![1], width: x.at![2], height: x.at![3] }, ...(x.front ? { front: true } : {}) })),
    do: async actions => {
      if (!await task.myTurn()) throw new Error(o.taken);
      const d = await task.acts<{ status: string; reason?: string; results?: Array<{ error?: string }> }>({ actions, speed: "normal", in: -1 }, 60_000);
      if (d.status === "interrupted" || d.status === "paused") throw new Error(o.taken);
      if (d.status !== "completed") throw new Error(d.results?.map(x => x.error).find(Boolean) ?? d.reason ?? d.status);
    },
    colours: async points => (await task.link.request<{ at: Array<number[] | null> }>("paper", { points }, 15_000)).at,
    // His yes to replacing a file is the answer to the program's question as well.
    mayI: async s => { const yes = await task.mayI({ level: "approve", kind: s.risk === "purchase" ? "payment" : s.risk === "overwrite" ? "unknown" : s.risk, label: says(s) }); if (yes && s.risk === "overwrite") await task.link.request("keep.allow", { file: "*" }, 5000); return yes; },
    begins: s => {
      const id = task.trail.begin({ words: says(s), how: "shown", ...(o.name ? { name: o.name } : {}), ...(o.ref ? { ref: o.ref } : {}), ...(o.under ? { under: o.under } : {}) });
      return error => task.trail.end(id, error ? { state: "failed", why: error } : { state: "done" });
    },
  };
  return { hands, own, says };
}
