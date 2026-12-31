// Learning a program on the fake desktop with a scripted model.
import assert from "node:assert/strict";
import { setup } from "./session.mjs";

export const USER = { actor: "user:local", userAction: true };
export const text = functions => () => ({ text: `Here:\n${JSON.stringify({ about: "A program to draw.", functions })}` });
export const key = (messages, name) => { const all = messages.map(m => typeof m.content === "string" ? m.content : "").join("\n"), l = all.split("\n").find(x => x.includes(` "${name}"`) && /^k\d+ /.test(x)); assert.ok(l, `${name} is in the list`); return l.split(" ")[0]; };
/** A model of a script: an answer that needs a control nobody has seen yet comes when it is there; after the last one it has no more ideas. */
export function patient(script) {
  let at = 0;
  return Array.from({ length: 60 }, () => async m => {
    if (at >= script.length) return { text: '{"functions":[]}' };
    // What comes after the learning, for a task: the learning itself has no more ideas then.
    if (typeof script[at] !== "function") return JSON.stringify(m).includes('\\"functions\\"') ? { text: '{"functions":[]}' } : script[at++];
    try { const a = await script[at](m); at++; return a; } catch (e) { if (!/ is in the list$/.test(e.message)) throw e; if (process.env.SHOW) console.log("waits:", e.message); return { text: '{"functions":[]}' }; }
  });
}
export async function learn(t, app, script, { limit = 10, usage, scene = {}, during, plugins, more = {}, ms = 60_000 } = {}) {
  const env = await setup(t, patient(script), { usage, ...(plugins ? { plugins } : {}), ...more }), call = (m, a = {}) => env.host.call("pkm.desktop", m, a, undefined, USER);
  const { taskId } = await call("learn.start", { app, limit });
  await env.helper().request("sim.scene", { show: "basics", ...scene });
  await env.click("grant", "allow");
  await during?.({ ...env, call, taskId });
  const end = Date.now() + ms;
  for (;;) { const s = (await call("learn.get")).session; if (["done", "failed", "stopped"].includes(s.state)) return { ...env, call, taskId, s, of: Object.fromEntries(s.items.map(i => [i.name, i.state])), basics: (await env.helper().request("sim.state")).basics }; if (Date.now() > end) throw new Error(JSON.stringify(s)); await new Promise(r => setTimeout(r, 50)); }
}
export const DRAG = { drag: [[.2, .3], [.5, .6]] };
