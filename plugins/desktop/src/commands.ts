/**
 * `type_commands`: lines for the command line of a program (FreeCAD, AutoCAD, a terminal), one after the other, as a person types them. A line counts as done
 * when the program waits for the next one; what it said to it is read, and an error ends it. No program is known by its name: how it waits is seen before the first line.
 */
import type { CallInfo } from "@pkm/sdk";
import type { DesktopTask } from "./desktop.js";
import type { DrawingHost } from "./drawing.js";
import { meant } from "./behavior.js";
import { commandsIn, packedCommands, type Found, kindOfError, started as startedIn } from "./gained.js";
import { Refusal } from "./own.js";
import { clean } from "./request.js";

/** How far it is, in the unit of its card; stops when he does not want it any more. */
export async function tells(host: DrawingHost, args: object, done: number, of: number, now: string): Promise<void> {
  const run = (args as { $run?: { id: string } }).$run; if (!run) return;
  const r = await host.ctx().call<{ stop?: boolean; gone?: boolean }>("pkm.workflows", "automations.progress", { run: run.id, done, of, now: now.slice(0, 120) }, { deadlineMs: 10_000 }).catch(() => null);
  if (r?.stop || r?.gone) throw new Not("stopped", "it was stopped");
}

export interface CommandArgs { program?: string; lines?: string[]; /** What the program must say to each line (regular expression); empty: anything. */ answers?: string[]; /** The way to the command line in the menus, for when it is not open. */ menu?: string[]; field?: string; wrong?: string; seconds?: number; /** Seconds to look at what came of each line. */ look?: number; title?: string; task?: string; more?: boolean }
export class Not extends Error { constructor(readonly code: string, message: string) { super(message); } }
interface Text { role: string; name: string; rect: number[]; text?: string | null }
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
/** A large program that was just opened shows its menus only after a while; the first time it may take a minute. */
const STARTS_MS = 90_000;
const WRONG = "\\b(error|exception|traceback|unknown command|invalid|not recognized)\\b|错误|未知命令|无效";

/** What is there before he types: `>>> `, `Command: `, `C:\>`. */
export const promptOf = (text: string) => text.replace(/[\r\n\u2029\u0000]+$/, "").split(/\r\n|[\r\n\u2029]/).at(-1)!.trimEnd();
/** What the program said since; null while it is still at work. */
export function answerOf(before: string, now: string, prompt: string): string | null {
  const flat = (s: string) => s.replace(/\r\n|[\r\u2029]/g, "\n").replace(/[\n\u0000]+$/, ""), a = flat(before), b = flat(now);
  if (b === a || b.split("\n").at(-1)!.trimEnd() !== prompt) return null;
  let same = 0; while (same < a.length && a[same] === b[same]) same++;
  return b.slice(same).split("\n").slice(0, -1).join("\n").trim();
}

/** In a run of Automation it goes on by itself: that may take longer than one call may. */
export async function followed<A extends object>(host: DrawingHost, args: A, does: (a: A) => Promise<Record<string, unknown>>): Promise<Record<string, unknown>> {
  const run = (args as { $run?: { id: string } }).$run;
  if (!run) return does(args);
  void does(args).then(out => host.finished(run.id, out)).catch(error => host.ctx().log.warn(`an Action: ${(error as Error).message}`));
  return { $goesOn: true };
}

/** A task of the caller's own, one that is open, or a new one; it is ended here only when it was begun here. */
export async function inProgram<T>(host: DrawingHost, a: { program?: string; task?: string; more?: boolean }, goal: string, info: CallInfo | null, does: (task: DesktopTask, found: Found) => Promise<T & { summary: string }>, action?: Found["action"]): Promise<T | Record<string, unknown>> {
  const program = clean(a.program, 120); let task: DesktopTask | null = null, started = false, from = Date.now(); const found: Found = { action: action ?? "fill_field", ok: false, ms: 0 };
  const keep = async (code?: string) => { if (action && task) await host.gains?.add(task, program, { ...found, ok: !code, ms: Date.now() - from, ...(code ? { code } : {}) }); };
  try {
    task = a.task ? host.find(a.task) : host.open();
    if (!task) {
      if (!program) throw new Not("input", "in which program?");
      task = await host.begin(goal, program, info); started = true;
      while (task.state === "needs-grant") await task.waitChange(1000);
      if (task.final) throw new Not("needs-ok", "the user did not allow it");
    }
    const mine = host.hands(task); if (mine && program) await mine.front(program);
    from = Date.now(); const r = await does(task, found); await keep();
    if (started && !a.more || !started && a.more === false && mine) await task.end("done", r.summary, r.summary);
    return r;
  } catch (error) {
    const e = error as Error, code = e instanceof Not ? e.code : e instanceof Refusal && /^(covered|needs-ok|input)$/.test(e.code) ? e.code : "different"; await keep(code);
    if (started && task && !task.final) await task.end("failed", e.message);
    return { summary: e.message, $failed: { code, message: e.message } };
  }
}

export const typeCommands = (host: DrawingHost, all: CommandArgs, info: CallInfo | null) => followed(host, all, args => inProgram(host, args, clean(args.title, 120) || `Commands in ${clean(args.program, 80)}`, info, async (task, found) => {
  const lines = (args.lines ?? []).map(String).filter(l => l.trim()), wrong = new RegExp(args.wrong || WRONG, "i"), from = Date.now(), said: string[] = [];
  if (!lines.length || lines.some(l => /[\r\n]/.test(l))) throw new Not("input", "lines: each a line of its own");
  const texts = async () => (await task.link.request<{ texts: Text[] | null }>("texts", {}, 20_000)).texts ?? [], want = clean(args.field, 200).toLowerCase();
  /** The field for commands: by its name, else the one text whose last line is a prompt. */
  const find = (all: Text[]) => want ? all.find(t => t.name.toLowerCase().includes(want)) : all.filter(t => t.text && /[>:$#\]]\s*$/.test(promptOf(t.text))).sort((a, b) => b.text!.length - a.text!.length)[0];
  let field: Text | undefined;
  const looks = async (ms: number) => { for (const end = Date.now() + ms; !(field = find(await texts())) && Date.now() < end;) await sleep(250); };
  const known = await host.gains?.knows(task, clean(args.program, 120)), menu = args.menu?.length ? args.menu : known?.line?.menu, mine = host.hands(task), starts = Math.max(STARTS_MS, 1.5 * (known?.starts?.longest ?? 0));
  await looks(menu?.length ? 900 : 5000);
  if (!field && menu?.length) {
    const step = task.begins(menu.join(" › "), "type_commands", false);
    for (const name of menu) {
      let at: { id?: string } | undefined; for (const end = Date.now() + (name === menu[0] ? starts : 1800); !(at = meant(await task.elements().catch(() => []), name, "menu item").at(-1) as { id?: string } | undefined) && Date.now() < end && !task.final;) await sleep(250);
      if (!at?.id) {
        // A message of the program in front of everything is the usual reason: he hears what it says, not only what was looked for.
        const says = clean((await task.elements().catch(() => [])).filter(e => e.role === "text" && e.name.trim().length > 12).map(e => e.name.trim()).slice(0, 3).join(" "), 240);
        throw new Not("not-there", `“${name}” is not in the menu${says ? `. The window says: “${says}”` : ""}`);
      }
      found.starts ??= startedIn(mine);
      const r = await task.act([{ type: "click", element: at.id }] as never, step.intent, undefined, undefined, false, { step }); if (r.status !== "completed") throw new Not(/denied/.test(r.status) ? "needs-ok" : "different", r.reason ?? r.status);
      await sleep(250);
    }
    task.stepEnds(step); await looks(4000);
  }
  if (!field) throw new Not("not-there", want ? `no field called “${args.field}”` : "no command line is open in this program");
  found.starts ??= startedIn(mine);
  const words = commandsIn(lines), prompt = promptOf(field.text ?? ""), now = async () => (await texts()).find(t => t.role === field!.role && t.name === field!.name && Math.abs(t.rect[0] - field!.rect[0]) < 4)?.text ?? "";
  const act = async (actions: Array<Record<string, unknown>>, step: ReturnType<DesktopTask["begins"]>) => { const r = await task.act(actions as never, step.intent, undefined, undefined, false, { step }); if (r.status !== "completed") throw new Not(/denied/.test(r.status) ? "needs-ok" : "different", r.reason ?? r.status); };
  const box = (await task.elements()).filter(e => e.at && /edit|document/.test(e.role) && e.name === field!.name).sort((a, b) => b.rect.width * b.rect.height - a.rect.width * a.rect.height)[0] as { id?: string } | undefined;
  if (!box?.id) throw new Not("not-there", "the command line cannot be clicked");
  found.line = { field: field.name, role: field.role, prompt: prompt.length <= 12 ? prompt : prompt.slice(-1), ...(menu?.length ? { menu } : {}) }; found.commands = [];
  for (const [i, line] of lines.entries()) {
    const begun = Date.now(), its = words[i].map(word => ({ word, ok: false, ms: 0, why: undefined as string | undefined })); found.commands.push(...its);
    await tells(host, args, i, lines.length, line);
    // Some write a note of their own a moment after they are done (FreeCAD): right into what is typed by then.
    let before = await now(); for (let same = 0, k = 0; same < 3 && k < 40; k++) { await sleep(110); const t = await now(); same = t === before ? same + 1 : 0; before = t; }
    // Entered only when it stands there as it should: a program that is still busy may take what is typed for something else.
    const step = task.begins(`${i + 1}/${lines.length}  ${line.slice(0, 90)}`, "type_commands", false), title = step.intent, stands = async () => { const last = promptOf(await now()); return last.replace(/\s+/g, " ").endsWith(line.trimEnd().replace(/\s+/g, " ")); };
    for (let go = 0; ; go++) {
      const r = await task.act([...(i === 0 && go === 0 ? [{ type: "click", element: box.id }, { type: "keypress", keys: ["CTRL", "END"] }] : []), { type: "type", text: line }] as never, title, undefined, undefined, false, { step });
      if (/denied/.test(r.status) || task.final) throw new Not("needs-ok", r.reason ?? r.status);
      let good = false; for (let k = 0; k < 10 && !(good = await stands()); k++) await sleep(60);
      if (good) break;
      if (go === 2) throw new Not("different", `line ${i + 1} does not stand there as it was typed: ${r.reason ?? promptOf(await now()).slice(0, 200)}`);
      await act([{ type: "keypress", keys: ["ESC"] }, { type: "keypress", keys: ["END"] }, { type: "keypress", keys: ["SHIFT", "HOME"] }, { type: "keypress", keys: ["DELETE"] }], step); await sleep(300);
    }
    const typed = await now(); await act([{ type: "keypress", keys: ["ENTER"] }], step);
    // The first one may only have closed a list of suggestions.
    for (let k = 0; k < 2; k++) { let same = true; for (let n = 0; n < 7 && same; n++) { await sleep(100); same = await now() === typed; } if (!same) break; await act([{ type: "keypress", keys: ["ENTER"] }], step); }
    let answer: string | null = null, quiet = 0; const must = args.answers?.[i] ? new RegExp(args.answers[i], "i") : null;
    for (const end = Date.now() + (args.seconds ?? 120) * 1000; (answer = answerOf(before, await now(), prompt)) === null || must && !must.test(answer) && !wrong.test(answer);) {
      // The prompt is there and not the answer: a little longer, then it is not done, whatever it looks like.
      if (answer === null) quiet = 0; else if (!quiet) quiet = Date.now(); else if (Date.now() - quiet > 6000) throw new Not("wrong", `line ${i + 1}, ${line.slice(0, 80)}: it did not say ${args.answers![i].slice(0, 80)}, but: ${answer.slice(-200)}`);
      if (Date.now() > end) throw new Not("slow", `line ${i + 1} is not done after ${args.seconds ?? 120} s: ${line.slice(0, 120)}`); await sleep(120); }
    const own = answer.startsWith(line) ? answer.slice(line.length).trim() : answer; said.push(own.slice(0, 2000));
    if (wrong.test(own)) { for (const x of its) x.why = kindOfError(own) ?? "wrong"; } else for (const x of its) { x.ok = true; x.ms = Date.now() - begun; }
    if (wrong.test(own)) throw new Not("wrong", `line ${i + 1}, ${line.slice(0, 80)}: ${own.slice(-300)}`);
    task.stepEnds(step);
    if (args.look) await sleep(Math.min(20, args.look) * 1000);
  }
  found.commands.push(...packedCommands(lines).map(word => ({ word, ok: true, ms: Date.now() - from })));
  return { summary: `${lines.length} commands done in ${Math.round((Date.now() - from) / 1000)} s`, done: said.length, asked: lines.length, said, seconds: Math.round((Date.now() - from) / 1000) };
}, "type_commands"));
