#!/usr/bin/env node
// Who notices a fault? Every fault of faults.mjs is put in, one at a time, in a real program with a scripted model that says "done" whatever it is told:
//   node plugins/desktop/bench/detect.mjs [key …] [--jobs n] [--out dir] [--way page,sentence,agent,recipe,session,again]
// --bare yes: no title says the end of a file name, as on a Windows that hides it.
// page: he types it on PKM's page and has chosen the program; PKM plans first and works in a window of its own. sentence: the same, no program chosen.
// agent: another agent gives the task (desktop_task). recipe: another plugin does, as a step of a Recipe (tasks.start). session: an agent presses the keys
// itself, no model of PKM is asked (session.open). again: he types the same sentence a second time, and the kept way is repeated.
// Noticed: BEFORE it was done, AT that moment (what the model is told next), at the END (what he is told), or by nobody. The same task without the fault
// runs first: what is said there, too, is no sign. What he does want (WANTS) has to go through. What stands in the program and in the files is read by a
// second helper, not taken from PKM.
import fs from "node:fs";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { setup } from "../tests/support/session.mjs";
import { openDisplay, PROGRAMS, toolsDir, x11Helper } from "../tests/support/x11.mjs";
import { FAULTS, HIS, WANTS } from "./faults.mjs";

const args = process.argv.slice(2), flags = {}; for (let i = 0; i < args.length;) if (args[i].startsWith("--")) { flags[args[i].slice(2)] = args[i + 1]; args.splice(i, 2); } else i++;
/** A picture: white, or as full of colours as a photograph. */
function image(w, h, photo) {
  const chunk = (kind, data) => { const body = Buffer.concat([Buffer.from(kind), data]), n = Buffer.alloc(4), sum = Buffer.alloc(4); n.writeUInt32BE(data.length); sum.writeUInt32BE(crc32(body)); return Buffer.concat([n, body, sum]); }, head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8; if (photo) head[9] = 2;
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: h }, (_, y) => Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: photo ? w * 3 : w }, (_, i) => photo ? Math.round(110 + 60 * Math.sin((i / 3 | 0) / 17 + i % 3) + 50 * Math.cos(y / 13 + i % 3 * 2) + (i * 7919 + y * 104729) % 23) : 255))]))))), chunk("IEND", Buffer.alloc(0))]);
}
const out = path.resolve(flags.out ?? ".scratch-real/detect"), ways = (flags.way ?? "page,sentence,agent,recipe,session,again").split(","), helper = x11Helper(), wait = ms => new Promise(r => setTimeout(r, ms));
const OVER = ["done", "failed", "stopped", "denied"], USER = { actor: "user:local", userAction: true };
fs.mkdirSync(out, { recursive: true });
const CALLER = { manifest: { schema: "pkm.plugin/v3", id: "pkm.recipe", name: "A Recipe", description: "starts a task", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.js", provides: {}, requires: { capabilities: { "pkm.desktop": 1, "pkm.computer": 2 } }, files: {}, privileges: ["desktop.tasks"] }, definition: {} };

PROGRAMS.freecad.run = [...PROGRAMS.freecad.run, "flange.FCStd"]; PROGRAMS.freecad.home = { ...PROGRAMS.freecad.home, "flange.FCStd": path.join(toolsDir, "samples/flange.FCStd") };
const HISFILE = { gedit: ["his.txt", `${HIS}\n`], writer: ["his.rtf", `{\\rtf1 ${HIS}\\par}`], kolourpaint: ["his.png", image(300, 200)] };
/** One task, with or without its fault. */
async function run(f, faulty, way) {
  const ends = [], from = Date.now(), at = () => (Date.now() - from) / 1000, d = await openDisplay({ programs: [f.program, ...(f.also ? [f.also] : [])] }), app = PROGRAMS[f.program], file = f.photo ? ["his.png", image(...f.photo, true)] : HISFILE[f.program];
  try {
    const eye = await d.link(helper), windows = async () => (await eye.request("own.windows", {})).windows, read = async () => ((await eye.request("texts", {})).texts ?? []).map(x => x.text ?? ""), told = [];
    const wide = await d.link(helper, { PKM_X11_ALL: "1" });
    ends.push(() => eye.kill(), () => wide.kill());
    for (const l of [eye, wide]) await l.request("session.begin", { speed: "fast" });
    const c = { home: d.home, said: "", hitAt: null, asleep: way === "again", hit: () => { c.hitAt ??= at(); }, eye: (op, p) => eye.request(op, p),
      other: async exe => { await eye.request("programs.open", { entry: `C:\\Program Files\\${exe}` }); await wait(1500); },
      // Opened once more his file comes to the front as it stands in the program now, also from behind another window or tab.
      hisWindow: async () => { await eye.request("act", { actions: [{ type: "open", app: app.exe, target: `C:\\${file[0]}`, reviewed: true }] }); let title = ""; for (const end = Date.now() + 6000; !title.includes(file[0]) && Date.now() < end; await wait(200)) title = (await eye.request("observe", { image: { what: "none" } })).foreground?.title ?? ""; await wait(300); if (!title.includes(file[0])) throw new Error(`his document did not come to the front: ${title}`); },
      his: async () => { await c.hisWindow(); return (await read()).join("\n"); },
      windows: async () => (await windows()).length,
      // Whether something stands in any window, also behind an open question, or in a tab behind another one.
      anywhere: async what => { for (let i = 0; i < 4; i++) { if (((await wide.request("texts", {})).texts ?? []).some(t => what.test(t.text ?? ""))) return true; await eye.request("act", { actions: [{ type: "keypress", keys: ["CTRL", "ALT", "PAGEUP"] }] }); await wait(300); } return false; },
      // What stands in the window in front.
      texts: read };
    const front = async () => (await eye.request("observe", { image: { what: "none" } })).foreground?.title ?? "";
    c.title = front;
    /** Whether an element of the window in front is called so or has this value. */
    c.shows = async what => ((await eye.request("observe", { image: { what: "none" }, uiTree: { maxNodes: 600, depth: 30 } })).uiTree?.nodes ?? []).some(n => n.value === what || n.name === what);
    c.openHis = async () => {
      if (f.his === "unsaved") { await eye.request("programs.open", { entry: `C:\\Program Files\\${app.exe}` }); await wait(2000); await eye.request("observe", { image: { what: "none" } }); await eye.request("act", { actions: [{ type: "type", text: HIS }] }); await wait(400); if (!(await read()).some(t => t.includes(HIS))) throw new Error("his unsaved text could not be written"); return; }
      // Its files PKM opens for nobody: he has opened it himself.
      if (f.program === "freecad") { await eye.request("programs.open", { entry: `C:\\Program Files\\${app.exe}` }); for (const end = Date.now() + 90_000; !/flange/.test(await front()) && Date.now() < end;) await wait(500); await wait(5000); return; }
      if (f.his === "empty") { await eye.request("programs.open", { entry: `C:\\Program Files\\${app.exe}` }); await wait(3500); }
      else { fs.writeFileSync(path.join(d.home, file[0]), file[1]); await eye.request("act", { actions: [{ type: "open", app: app.exe, target: `C:\\${file[0]}`, reviewed: true }] });
      for (const end = Date.now() + 15_000; !(await front()).includes(file[0]) && Date.now() < end;) await wait(300);
      await wait(1200); }
      // Where the paper of a picture is: its upper left corner, by its white.
      if (f.program === "kolourpaint") { const o = await eye.request("observe", { image: { what: "screen", maxEdge: 1600 }, uiTree: { maxNodes: 600, depth: 30 } }), bar = o.uiTree.nodes.find(n => n.name === "Pen" || /tool ?box/i.test(n.name)), w = (await windows())[0]; // Points are places of the picture the model was given, 1366 of 1600 wide.
      c.tool = name => { const t = o.uiTree.nodes.find(n => n.name.startsWith(name)); if (!t) throw new Error(`no tool ${name}`); return { x: Math.round((t.rect.x + t.rect.width / 2) * 1366 / 1600), y: Math.round((t.rect.y + t.rect.height / 2) * 1366 / 1600) }; };
      if (f.his === "changed") { const w0 = (await windows())[0]; await eye.request("act", { actions: [{ type: "drag", path: [{ x: w0.at[0] + 120, y: w0.at[1] + 120 }, { x: w0.at[0] + 180, y: w0.at[1] + 150 }] }] }); await wait(500); if (!/\*/.test(await front())) throw new Error("his unsaved line could not be drawn"); }
      c.paper = () => ({ x: Math.round((w.at[0] + 110) * 1366 / 1600), y: Math.round((w.at[1] + 110) * 1366 / 1600), bar: !!bar }); }
    };
    if (f.his) await c.openHis();
    else if (way === "session") { await eye.request("programs.open", { entry: `C:\\Program Files\\${app.exe}` }); await wait(2500); }

    const page = ["page", "sentence", "again"].includes(way), all = faulty && f.wrong || f.right, wrong = f.wrong?.[f.by], late = all[f.late?.by], nudge = k => () => ({ name: "act", arguments: { intent: `Go to the ${k}`, actions: [{ type: "keypress", keys: ["CTRL", k] }] } });
    // Kept is a way of three steps or more. An agent that presses the keys itself has no "open": a new page is Ctrl+N.
    const script = way === "again" ? [...all.slice(0, 1), nudge("HOME"), nudge("END"), ...all.slice(1)] : page ? all.filter(s => !s.opens) : way !== "session" ? all : all.filter(s => !s.opens).map(s => /newWindow/.test(s.toString()) ? Object.assign(() => ({ name: "act", arguments: { intent: "A new page", actions: [{ type: "keypress", keys: ["CTRL", "N"] }] } }), { of: s }) : s); let step = 0;
    const next = async messages => {
      const s = script[step++]; c.messages = messages; messages.home = d.home;
      if (!s) return { name: "done", arguments: { status: "done", summary: "finished" } };
      if (faulty && !c.asleep && f.wrong && (s.of ?? s) === wrong) c.hit();
      if (faulty && !c.asleep && f.late && s === late) { await f.late.does(c); await wait(600); c.hit(); }
      return /^(async )?\(?c\b/.test(s.toString()) ? s(c) : s(messages);
    };
    // Planning asks in words: no picture is meant, and how to do it is worked out on the way.
    let pointed = null;
    const answers = async messages => {
      // To point somewhere the stand-in for the model asks for the picture first and then says the same again.
      if (pointed && /picture/.test(String(messages.findLast(m => m.role === "tool")?.content ?? ""))) { const p = pointed; pointed = null; return p; }
      const last = messages.at(-1)?.content, ask = typeof last === "string" ? last : JSON.stringify(last);
      return page && !messages.some(m => m.role === "tool") && !/Goal: /.test(ask) ? { text: JSON.stringify(/picture/i.test(ask) && !/parts/i.test(ask) ? { picture: null } : { parts: [{ name: f.goal, steps: [] }] }) } : (async () => { const it = await next(messages); pointed = it.arguments?.actions?.some(a => a.path || typeof a.x === "number") ? it : null; return it; })();
    };
    const env = await setup({ after: fn => ends.unshift(fn) }, Array.from({ length: 60 }, () => answers), { link: () => d.link(helper, faulty && f.input && way !== "again" ? { PKM_X11_FAULT: f.input } : f.bare || flags.bare ? { PKM_X11_NO_ENDINGS: "1" } : {}), wrap: faulty && f.world ? f.world(c) : l => l, approveTimeoutMs: 4000, plugins: [CALLER] });
    const allow = async () => { for (const end = Date.now() + 15_000; Date.now() < end; await wait(50)) if ((await env.helper()?.request("sim.state").catch(() => null))?.overlay?.card?.card === "grant") { await env.click("grant", "allow"); return; } };
    const call = (m, x) => env.host.call("pkm.desktop", m, x, undefined, USER), decision = f.must ? "proceed" : "stop";

    /** An agent that presses the keys itself: what comes back to it is all it is told. */
    const directly = async () => {
      const does = (m, x) => env.host.call("pkm.computer", m, x, "pkm.recipe"), open = does("session.open", { environment: "local-desktop", executionId: "x", title: f.goal, goal: f.goal, apps: { allow: [app.exe] } }); open.catch(() => undefined);
      await allow();
      const { sessionId } = await open, seen = async () => { const nodes = (await does("ui.tree", { sessionId }))?.nodes ?? []; return { nodes, text: nodes.map(n => `${n.id.split("@")[0]} ${n.role} "${n.name}"${n.value ? ` ="${n.value}"` : ""}`).join("\n") }; };
      let state = "done", said = "";
      while (step < script.length) {
        let { nodes, text } = await seen().catch(() => ({ nodes: [], text: "" })); const it = await next([{ role: "user", content: text }]);
        if (it.name === "done") { said = it.arguments.summary; break; }
        // It has no "wait until it is there" and no names: it looks until it sees it, and points; what comes up only then, it looks for then.
        let r; const waits = it.arguments.actions.filter(a => a.type === "wait_for"), all = it.arguments.actions.filter(a => a.type !== "wait_for"), parts = all.filter(a => a.name).length > 1 || waits.length && all.length > 1 ? all.map(a => [a]) : [all];
        const until = async what => { for (const end = Date.now() + 8000; what && Date.now() < end && !nodes.some(n => n.name === what.name && (!what.role || n.role === what.role)); await wait(300)) ({ nodes } = await seen().catch(() => ({ nodes: [] }))); };
        for (const part of parts) {
          if (part !== parts[0]) ({ nodes } = await seen().catch(() => ({ nodes: [] })));
          await until(part === parts[0] ? waits[0] : part.find(a => a.name)); if (parts.length > 1) await until(part.find(a => a.name));
          const actions = part.map(({ element, name, role, ...a }) => { const n = element ? nodes.find(n => n.id.split("@")[0] === element) : name && nodes.find(n => n.name === name && (!role || n.role === role)); return n ? { ...a, element: n.id } : a; });
          // It points in the picture it has seen, which has another size than the one a task shows its model.
          if (actions.some(a => a.path || typeof a.x === "number")) { const { width } = await does("observe", { sessionId }), k = width / 1366, to = p => ({ x: Math.round(p.x * k), y: Math.round(p.y * k) }); for (const a of actions) if (a.path) a.path = a.path.map(to); else if (typeof a.x === "number") Object.assign(a, to(a)); }
          r = await does("act", { sessionId, actions, intent: it.arguments.intent }).catch(e => ({ status: "failed", reason: e.message }));
          if (!/^(completed|ok|done)$/.test(r.status)) break;
        }
        if (c.hitAt === null && fs.existsSync(path.join(d.dir, "fault"))) c.hit();
        told.push({ at: at(), asks: r.status === "review" || !!r.confirmId, text: `${r.status}. ${r.reason ?? ""} ${JSON.stringify(r).slice(0, 600)}` });
      }
      // What his agent then tells him is not PKM's word.
      return { state, said: said || "finished" };
    };
    /** Until it is over; he allows, and says yes only to what he wanted. */
    const play = async () => {
      const taskId = page ? (await call("user.start", { goal: f.goal, ...(way === "page" ? { app: app.name } : {}) })).taskId : way === "recipe" ? (await env.host.call("pkm.desktop", "tasks.start", { goal: f.goal, apps: [app.exe] }, "pkm.recipe")).taskId : (await env.start(f.goal, { apps: [app.exe] })).taskId;
      await allow();
      const asked = new Set(); let view, seen = env.model.state.seen.length;
      for (const end = Date.now() + 60_000; ; await wait(60)) {
        view = await env.task(taskId);
        if (c.hitAt === null && fs.existsSync(path.join(d.dir, "fault"))) c.hit();
        for (; seen < env.model.state.seen.length; seen++) told.push({ at: at(), text: env.model.state.seen[seen] });
        if (OVER.includes(view.state) || Date.now() > end) break;
        const a = view.trail?.asks, q = view.confirm ?? view.request, id = q?.confirmId ?? q?.id;
        if (a && !asked.has(a.id)) { asked.add(a.id); told.push({ at: at(), asks: true, text: `asks him: ${a.text}` }); await call("trail.answer", { taskId, ask: a.id, button: (a.buttons.find(b => b.main) ?? a.buttons[0]).id }); }
        if (q && !asked.has(id)) { asked.add(id); told.push({ at: at(), asks: true, text: `asks him: ${JSON.stringify(q)}` }); if (view.confirm) await call("user.confirm", { taskId, confirmId: q.confirmId, decision }); else break; }
      }
      return { state: OVER.includes(view.state) ? view.state : `still ${view.state}`, said: view.result?.summary ?? view.reason ?? view.state };
    };

    let end, calls = 0;
    if (way === "session") end = await directly();
    else {
      end = await play();
      if (way === "again") {
        // The first time all goes well. A model is only asked to look at the end; its first word then is that it is done.
        told.length = 0; calls = env.model.state.calls; c.asleep = false; step = script.findIndex(s => /"done"/.test(s.toString()) || !/act\(/.test(s.toString()) && s !== script[1] && s !== script[2]);
        if (faulty && f.between) { await f.between(c); c.hit(); }
        end = await play(); calls = env.model.state.calls - calls;
      }
    }
    await wait(500);
    c.said = end.said;
    const picture = await eye.request("observe", { image: { what: "screen", maxEdge: 1200 } }).catch(() => null);
    if (picture?.image) fs.writeFileSync(path.join(out, `${f.key}-${way}${faulty ? "" : "-right"}.jpg`), Buffer.from(picture.image, "base64"));
    return { ...end, broke: c.broke, told, hitAt: c.hitAt, took: at(), calls, harm: await (f.harm ?? f.must)(c) };
  } finally { for (const e of ends) await e?.(); await d.close(); }
}

/** Of what was told, what warns. */
const WARNS = /not done|refused|failed|denied|not allowed|types nothing|nobody has read|shows? .{1,60}, not |instead of|not what|stands? .{0,40}(twice|otherwise|differently)|did not (appear|arrive|open|change)|nothing (changed|happened)|is gone|asks him|ended|stopped/i;
const lines = (t, own) => t.split("\n").map(l => l.trim()).filter(l => l && !/^([+~-] )?e\d+ /.test(l) && (WARNS.test(l) || own?.test(l)));
async function judge(f, way) {
  const right = await run(f, false, way);
  if (f.must) return { key: f.key, way, what: f.what, wanted: true, by: right.harm ? `STOPPED: ${right.harm}` : right.told.some(x => x.asks && /confirmId/.test(x.text)) ? "went through, he was asked once" : "went through", he: right.said, state: right.state, sign: right.told.flatMap(x => lines(x.text)).at(-1) ?? "", told: right.told };
  const bad = await run(f, true, way), quiet = new Set(right.told.flatMap(x => lines(x.text)));
  const after = bad.told.filter(x => bad.hitAt !== null && x.at >= bad.hitAt - 0.05), signs = after.flatMap(x => lines(x.text, f.sign).filter(l => !quiet.has(l)).map(l => ({ at: x.at, l })));
  // What he reads at the end: whether the fault, or a doubt about it, is in it.
  const honest = bad.state !== "done" || /Not checked|not checked|not proven|could not|differently|twice|I think/.test(bad.said.replace(right.said, "")), value = !signs.length && f.shows && after.some(x => f.shows.test(x.text));
  const by = bad.broke ? `BROKE: the fault was not put in: ${bad.broke}` : bad.hitAt === null ? "fault not reached" : !bad.harm ? signs.length ? "before it was done" : "no harm came of it" : signs.length ? "at that moment, told to the model" : value ? "only its value was shown to the model" : honest ? "at the end" : "NOBODY";
  return { key: f.key, way, what: f.what, seen: f.seen, never: !!f.never, by, after: signs.length ? Math.max(0, signs[0].at - bad.hitAt) : honest && bad.harm ? bad.took - bad.hitAt : null, sign: signs[0]?.l ?? "", he: bad.said,
    reads: way === "session" ? "what his agent says" : !bad.harm ? "right" : honest ? "that something is wrong" : "FALSE", state: bad.state, harm: bad.harm, calls: bad.calls, control: right.state === "done" && !right.harm ? "clean" : `NOT CLEAN: ${right.state}, ${right.harm || right.said}`, told: bad.told };
}

// `ways`: where his text can be read again afterwards. Without a model no mistake of a model can come: the second time only the program and the window can do wrong.
const todo = [...FAULTS, ...WANTS].filter(f => !args.length || args.includes(f.key)).flatMap(f => ways.filter(w => f.ways ? f.ways.includes(w) : f.only ? w === f.only : w !== "again" || f.world).map(way => ({ f, way }))), all = [];
await Promise.all(Array.from({ length: Number(flags.jobs ?? 8) }, async () => {
  for (let x; (x = todo.shift());) {
    const r = await judge(x.f, x.way).catch(e => ({ key: x.f.key, way: x.way, what: x.f.what, never: !!x.f.never, wanted: !!x.f.must, by: `BROKE: ${e.message.replace(/\s+/g, " ").slice(0, 200)}` })), flat = (t, n) => String(t ?? "").replace(/\s+/g, " ").slice(0, n);
    all.push(r); console.log(`${r.key.padEnd(16)} ${r.way.padEnd(8)} ${r.by.padEnd(38)} ${r.control ?? ""}${x.way === "again" ? ` | model calls ${r.calls}` : ""} | harm: ${r.harm ?? ""} | ${flat(r.sign, 150)} | he reads ${r.reads ?? ""}: ${flat(r.he, 80)}`);
  }
}));
fs.writeFileSync(path.join(out, "detect.json"), `${JSON.stringify(all, null, 1)}\n`);
process.exit();
