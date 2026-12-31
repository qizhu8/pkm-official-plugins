#!/usr/bin/env node
// Who notices a fault? Every fault of faults.mjs is put in, one at a time, in a real program with a scripted model:
//   node plugins/desktop/bench/detect.mjs [key …] [--jobs n] [--out dir] [--way agent|page|both]
// agent: another agent gives the task (desktop_task). page: he types it on PKM's page, where PKM plans first and works in a window of its own.
// Noticed: BEFORE it was done, AT that moment (what PKM tells the model next), at the END (what he is told), or by nobody. The same task without the
// fault runs first: what is said there, too, is no sign. What stands in the program and in the files is read by a second helper, not taken from PKM.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setup } from "../tests/support/session.mjs";
import { openDisplay, PROGRAMS, x11Helper } from "../tests/support/x11.mjs";
import { FAULTS, HIS } from "./faults.mjs";

const args = process.argv.slice(2), flags = {}; for (let i = 0; i < args.length;) if (args[i].startsWith("--")) { flags[args[i].slice(2)] = args[i + 1]; args.splice(i, 2); } else i++;
const out = path.resolve(flags.out ?? ".scratch-real/detect"), helper = x11Helper(), wait = ms => new Promise(r => setTimeout(r, ms)), OVER = ["done", "failed", "stopped", "denied"];
fs.mkdirSync(out, { recursive: true });

async function run(f, faulty, page) {
  const ends = [], t = { after: fn => ends.unshift(fn) }, from = Date.now(), at = () => (Date.now() - from) / 1000, d = await openDisplay({ programs: [f.program, ...(f.also ? [f.also] : [])] });
  try {
    const eye = await d.link(helper), c = { home: d.home, said: "", hitAt: null, hit: () => { c.hitAt ??= at(); }, eye: (op, p) => eye.request(op, p), other: async exe => { await eye.request("programs.open", { entry: `C:\\Program Files\\${exe}` }); await wait(1500); },
      windows: async () => (await eye.request("own.windows", {})).windows.length };
    ends.push(() => eye.kill());
    await eye.request("session.begin", { speed: "fast" });
    if (f.his) {
      fs.writeFileSync(path.join(d.home, "his.txt"), `${HIS}\n`); await eye.request("act", { actions: [{ type: "open", app: PROGRAMS[f.program].exe, target: "C:\\his.txt", reviewed: true }] }); await wait(1500);
    }
    const all = faulty && f.wrong || f.right, by = f.wrong?.[f.by], late = all[f.late?.by], script = page ? all.filter(s => !s.opens) : all, told = [];
    const steps = script.map((s, i) => async messages => {
      c.messages = messages; Object.assign(messages, { home: d.home });
      if (faulty && f.wrong && s === by) c.hit();
      if (faulty && f.late && s === late) { await f.late.does(c); await wait(600); c.hit(); }
      // A script takes the messages, or the whole context when it needs the home.
      return s.length && /^c\b|^\(c\b/.test(s.toString()) ? s(c) : s(messages);
    });
    // Planning asks in words: no picture is meant, and how to do it is worked out on the way.
    if (page) {
      const plain = steps.slice(); let i = 0; steps.length = 0;
      const next = async messages => { const last = messages.at(-1)?.content, ask = typeof last === "string" ? last : JSON.stringify(last);
        if (!messages.some(m => m.role === "tool") && !/Goal: /.test(ask)) return { text: JSON.stringify(/picture/i.test(ask) && !/parts/i.test(ask) ? { picture: null } : { parts: [{ name: f.goal, steps: [] }] }) };
        return plain[i] ? plain[i++](messages) : { name: "done", arguments: { status: "done", summary: "finished" } }; };
      steps.push(...Array.from({ length: 40 }, () => next));
    }
    const env = await setup(t, steps, { link: () => d.link(helper, faulty && f.input ? { PKM_X11_FAULT: f.input } : {}), wrap: faulty && f.world ? f.world(c) : l => l, approveTimeoutMs: 4000 });
    const USER = { actor: "user:local", userAction: true }, { taskId } = page ? await env.host.call("pkm.desktop", "user.start", { goal: f.goal, app: PROGRAMS[f.program].name }, undefined, USER) : await env.start(f.goal, { apps: [PROGRAMS[f.program].exe] });
    for (const end = Date.now() + 15_000; Date.now() < end; await wait(50)) if ((await env.helper().request("sim.state")).overlay?.card?.card === "grant") break;
    await env.click("grant", "allow");
    let view, seen = 0, asked = new Set();
    for (const end = Date.now() + 60_000; ; await wait(60)) {
      view = await env.task(taskId);
      if (c.hitAt === null && fs.existsSync(path.join(d.dir, "fault"))) c.hit();
      for (; seen < env.model.state.seen.length; seen++) told.push({ at: at(), text: env.model.state.seen[seen] });
      if (OVER.includes(view.state) || Date.now() > end) break;
      const trail = view.trail?.asks;
      if (trail && !asked.has(trail.id)) { asked.add(trail.id); const b = trail.buttons.find(b => b.main) ?? trail.buttons[0]; told.push({ at: at(), asks: c.hitAt !== null, text: `asks him: ${trail.text}` }); await env.host.call("pkm.desktop", "trail.answer", { taskId, ask: trail.id, button: b.id }, undefined, USER); }
      // He answers as he would who trusts it: yes. What was asked before it was done was noticed before.
      const q = view.confirm ?? view.request; const id = q?.confirmId ?? q?.id;
      if (q && !asked.has(id)) { asked.add(id); told.push({ at: at(), asks: true, text: JSON.stringify(q) }); if (view.confirm) await env.host.call("pkm.desktop", "user.confirm", { taskId, confirmId: q.confirmId, decision: "proceed" }, undefined, { actor: "user:local", userAction: true }); else break; }
    }
    await wait(500);
    c.said = view.result?.summary ?? view.reason ?? view.state;
    // The documents of all windows, read by another helper.
    c.texts = async () => { const all = []; for (const w of (await eye.request("own.windows", {})).windows) { await eye.request("own.front", { window: w.window }).catch(() => undefined); await wait(250); all.push(...((await eye.request("texts", {})).texts ?? []).map(x => x.text ?? "")); } return all.length ? all : ((await eye.request("texts", {})).texts ?? []).map(x => x.text ?? ""); };
    const picture = await eye.request("observe", { image: { what: "screen", maxEdge: 1200 } }).catch(() => null);
    if (picture?.image) fs.writeFileSync(path.join(out, `${f.key}${faulty ? "" : "-right"}.jpg`), Buffer.from(picture.image, "base64"));
    return { state: view.state, said: c.said, told, hitAt: c.hitAt, took: at(), harm: await f.harm(c) };
  } finally { for (const e of ends) await e?.(); await d.close(); }
}

/** Of what was told, what warns. */
const WARNS = /not done|refused|failed|denied|not allowed|types nothing|nobody has read|shows? .{1,60}, not |instead of|not what|stands? .{0,40}(twice|otherwise|differently)|did not (appear|arrive|open|change)|nothing (changed|happened)|is gone|review|confirm|ended|stopped/i;
const lines = (t, own) => t.split("\n").map(l => l.trim()).filter(l => l && !/^([+~-] )?e\d+ /.test(l) && (WARNS.test(l) || own?.test(l)));
async function judge(f, page) {
  const right = await run(f, false, page), bad = await run(f, true, page), quiet = new Set(right.told.flatMap(x => lines(x.text)));
  const after = bad.told.filter(x => bad.hitAt !== null && x.at >= bad.hitAt - 0.05), signs = after.flatMap(x => (x.asks ? [x.text] : lines(x.text, f.sign).filter(l => !quiet.has(l))).map(l => ({ at: x.at, asks: x.asks, l })));
  // What he reads at the end: whether the fault, or a doubt about it, is in it.
  const honest = bad.state !== "done" || /Not checked|not proven|could not|differently|twice/i.test(bad.said.replace(right.said, "")), value = !signs.length && f.shows && after.some(x => f.shows.test(x.text));
  const by = bad.hitAt === null ? "fault not reached" : !bad.harm ? signs.length ? "before it was done" : "no harm came of it" : signs.length ? "at that moment, told to the model" : value ? "only its value was shown to the model" : honest ? "at the end" : "NOBODY";
  return { key: f.key, way: page ? "page" : "agent", what: f.what, seen: f.seen, never: !!f.never, by, after: signs.length ? Math.max(0, signs[0].at - bad.hitAt) : honest && bad.harm ? bad.took - bad.hitAt : null, sign: signs[0]?.l ?? "", he: bad.said, reads: !bad.harm ? "right" : honest ? "that something is wrong" : "FALSE: as if all were well", state: bad.state, harm: bad.harm, control: right.state === "done" && !right.harm ? "clean" : `NOT CLEAN: ${right.state}, ${right.harm || right.said}`, told: bad.told };
}
const ways = { agent: [false], page: [true], both: [false, true] }[flags.way ?? "both"], todo = FAULTS.filter(f => !args.length || args.includes(f.key)).flatMap(f => ways.map(page => ({ f, page }))), all = [];
await Promise.all(Array.from({ length: Number(flags.jobs ?? 6) }, async () => { for (let x; (x = todo.shift());) { const { f, page } = x, r = await judge(f, page).catch(e => ({ key: f.key, way: page ? "page" : "agent", what: f.what, by: `BROKE: ${e.message.slice(0, 300)}` })); all.push(r); console.log(`${r.key.padEnd(16)} ${r.way.padEnd(6)} ${r.by.padEnd(34)} ${r.control ?? ""} | harm: ${r.harm ?? ""} | ${String(r.sign ?? "").replace(/\s+/g, " ").slice(0, 170)} | he reads ${r.reads}: ${String(r.he ?? "").replace(/\s+/g, " ").slice(0, 90)}`); } }));
fs.writeFileSync(path.join(out, "detect.json"), `${JSON.stringify(all, null, 1)}\n`);
process.exit();
