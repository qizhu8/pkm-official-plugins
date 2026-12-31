/**
 * Recording what the user does in one program that he chose. He starts and ends it by his own click; an agent can only ask for it
 * (`ask`). The helper follows that window and nothing else (helper core/show.rs); here its steps are kept with his words, on this
 * computer only, in one folder for each recording that no other account can read. No model sees any of it, and it goes nowhere until he
 * writes it into a user manual (manual.ts). Same buttons, words and rules as in Real Browser (its src/record.ts).
 */
import type { PluginContext } from "@pkm/sdk";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { HelperEvent, HelperLink } from "../link.js";
import { type Both, command, fixedAgain, fixedIn, join, listenAt, NEAR_MS, type Offer, putRight, stepAt, Talk, Test, type Tested, voice, warm, type Deaf, type Heard, type Note } from "./hear.js";
import { cutsOf, derive, Steps, type CautionKind, type Cut, type Derived, type Look, type Recording, type Told, type Tried, type Why } from "./steps.js";
import { report, trace, without, type Trace } from "./report.js";
import { how, outcome, stages, sentence, then, type Tongue } from "./words.js";

const fail = (code: string, words: string) => Object.assign(new Error(words), { code });
const LATE_MS = 60_000, BESIDE_MS = 10_000, MOST_STEPS = 500, WAITS_MS = 120_000, QUIET_MS = 6000;
const line = (t: unknown, most: number) => String(t ?? "").replace(/\s+/g, " ").trim().slice(0, most);

const WORDS = {
  en: { recording: "Recording", asked: (t: string) => `Show me: ${t}`, skip: ["Skip", "Not this one"], nobody: ["I don't know either", "PKM looks for it elsewhere and does not ask you again"], finished: ["Done", "That was it"], none: "Do it as usual. PKM watches and writes it down.", heard: (t: string) => `Heard: “${t}”`, quiet: (d: string) => d ? `No sound from ${d}. Right one?` : "I hear nothing. Is it the right microphone?", step: (n: number, t: string) => `Step ${n}: ${t}`, weak: (n: number) => `Step ${n}: PKM may not find this again`, unread: (n: number) => `Step ${n}: PKM could not read what you typed`, you: "Paused", locked: "Paused: the screen was locked", away: "Not recorded: another window",
    pause: ["Pause F8", "Record nothing until you go on (F8)"], resume: ["Go on F8", "Record again (F8)"], undo: ["Undo", "Take the last step out of the recording. The program stays as it is."], stop: ["Stop", "End the recording"],
    micOff: ["Mic off", "Turn the microphone on and talk while you work. Your words are written down beside the step, on your own computers. The sound is not kept."], micOn: ["Mic on", "Turn the microphone off"], starting: "Getting ready to listen…",
    deaf: { none: "To talk here, install Voice: Plugins › Voice", setup: "Voice cannot listen yet: Settings › Voice", old: "To talk here, update Voice: Plugins", denied: "Windows does not let PKM use the microphone: Settings › Privacy › Microphone", "no-microphone": "No microphone was found", window: "This computer cannot listen", failed: "Listening stopped. Click the microphone to try again", gone: "Your other computer cannot be reached: listening stopped" }, use: ["Use it", ""], no: ["No", ""], settings: ["Windows settings", "Open the microphone in Windows' settings"], away2: "not reachable", here: "this computer", last: (s: string) => `Last sentence: ${s} s`, wait: (s: number) => `Getting ready… ${s} s, then talk`, say: (x: string) => `Say: “${x}”`, test: ["Test", "Test the microphone"], next: ["Another microphone", ""], end: ["Skip", ""], close: ["Close", ""], again: ["Try again", ""] },
  zh: { recording: "正在记录", asked: (t: string) => `请演示：${t}`, skip: ["跳过", "这个先不演示"], nobody: ["我也不会", "PKM 会从别处找，不再问你"], finished: ["做完了", "就是这样"], none: "像平时一样做就行，PKM 会看着并记下来。", heard: (t: string) => `听到：“${t}”`, quiet: (d: string) => d ? `没有声音，选对了吗？${d}` : "没有听到声音。麦克风选对了吗？", step: (n: number, t: string) => `第 ${n} 步：${t}`, weak: (n: number) => `第 ${n} 步：PKM 下次可能找不到它`, unread: (n: number) => `第 ${n} 步：PKM 读不到你输入了什么`, you: "已暂停", locked: "已暂停：屏幕锁定过", away: "不记录：这是别的窗口",
    pause: ["暂停 F8", "暂停期间什么都不记录（F8）"], resume: ["继续 F8", "继续记录（F8）"], undo: ["撤销", "从记录里去掉最后一步，程序保持不变"], stop: ["结束", "结束记录"],
    micOff: ["麦克风已关", "打开麦克风，边做边说。你的话会写在对应步骤旁边，只在你自己的电脑上处理，声音不保存。"], micOn: ["麦克风已开", "关闭麦克风"], starting: "正在准备听你说话…",
    deaf: { none: "要在这里说话，请先安装 Voice：插件 › Voice", setup: "Voice 还不能听：设置 › Voice", old: "要在这里说话，请更新 Voice：插件", denied: "Windows 不允许 PKM 使用麦克风：设置 › 隐私 › 麦克风", "no-microphone": "没有找到麦克风", window: "这台电脑不能听", failed: "已停止听你说话。点麦克风可以重试", gone: "连不上你的另一台电脑，已停止听写" }, use: ["使用", ""], no: ["不用", ""], settings: ["Windows 设置", "打开 Windows 设置里的麦克风"], away2: "连不上", here: "这台电脑", last: (s: string) => `上一句：${s} 秒`, wait: (s: number) => `正在准备… ${s} 秒后再说`, say: (x: string) => `请说：“${x}”`, test: ["测试", "测试麦克风"], next: ["换一个麦克风", ""], end: ["跳过", ""], close: ["关闭", ""], again: ["再试一次", ""] },
};

export interface ShowHost {
  ctx(): PluginContext; /** Of this plugin. */ version: string;
  /** A helper that reaches the desktop. */ start(): Promise<HelperLink>;
  /** The program and its manual, when the file of this window is called quite differently: a viewer packed with one of his files. */ book?(exe: string, about: Record<string, string> | null): Promise<{ name: string; book: string } | null>;
  /** Why it cannot begin now: a task of PKM has the desktop, or a test. */ busy(): string | null;
}
/** Somebody would like to see how something is done: the explorer, when it is stuck. */
export interface Asked { id: string; program: string; function: string; why?: string; at: number; task?: string }

/** What is known of his microphone: whether he was heard with it, on which way; `chosen`: not the one Windows takes. */
interface MicIs { ok: boolean; device: string; on: string; chosen: string }

interface Live {
  rec: Recording; link: HelperLink; steps: Steps; lang: Tongue; byUser: boolean; ended: boolean; off: () => void;
  /** The next step is left out, said then. */ skip: number | null; mic: boolean; talk: Talk | null; sound: ((pcm: Buffer) => void) | null;
  notice: { why: Deaf; until: number } | null; /** What the offer was asked for. */ then?: "test"; /** Another computer of his would listen: he is asked. */ offer: Offer | null; writing: NodeJS.Timeout | null; cutting: Set<Promise<void>>; done(): Promise<void>; shown: string; traces: Trace[]; /** The last sentence, for a moment at the bar. */ heard: { text: string; until: number } | null; device: string; listened: { since: number; loudest: number; partials: number; sentences: number } | null;
}

export class Showing {
  private live: Live | null = null;
  private late: { rec: Recording; until: number } | null = null;
  /** A helper that showed him the windows to choose from. */
  private ready: { link: HelperLink; timer: NodeJS.Timeout } | null = null;
  private starting = false;
  private asked: Asked[] = [];
  constructor(private readonly host: ShowHost) {}

  private get root() { return path.join(this.host.ctx().dataDir, "shown"); }
  private folder(id: unknown) {
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) throw fail("NO_RECORDING", "no such recording");
    return path.join(this.root, id);
  }
  /** Something is recorded, or about to be: no task gets the desktop. */
  /** The task that waits meanwhile for what he shows (one.ts). */ forTask: string | null = null;
  /** How he ended what he was asked for without showing it. */ said: "skip" | "nobody" | null = null;
  /** Whether he talked the last time. */ talks = false;
  get now() { return !!this.live || this.starting; }

  // ---- begin and end ---------------------------------------------------------------------------------------------------------------

  private async helper(): Promise<HelperLink> {
    const r = this.ready;
    this.ready = null;
    if (r) { clearTimeout(r.timer); if (r.link.alive) return r.link; }
    return this.host.start();
  }
  /** The windows he can choose from. */
  async windows() {
    this.free();
    const link = await this.helper();
    const timer = setTimeout(() => { if (this.ready?.link === link) { this.ready = null; void link.close().catch(() => undefined); } }, WAITS_MS);
    timer.unref?.();
    this.ready = { link, timer };
    return link.request<{ windows: Array<{ id: number; app: string; title: string; elevated: boolean }> }>("show.windows", {}, 10_000);
  }
  /** He wants to show something in a program that is not open: it is started, and he gets its windows. `entry`: what Windows starts it by. */
  async open(p: { entry: string; exe: string; name: string; blocked: string[]; allowed: string[] }, ms = 20_000) {
    const same = (w: { app: string }) => w.app.toLowerCase() === p.exe.toLowerCase(), first = (await this.windows()).windows, before = new Set(first.map(w => w.id));
    if (first.some(same)) return { windows: first.filter(same) };
    const { link } = this.ready!;
    await link.request("programs.open", { entry: p.entry, blocked: p.blocked, allowed: p.allowed }, 10_000).catch((e: Error) => { throw fail(/^(\w+):/.exec(e.message)?.[1].toUpperCase() ?? "FAILED", e.message.replace(/^\w+: /, "")); });
    for (const end = Date.now() + ms; ; await new Promise(r => setTimeout(r, 250))) {
      const all = (await this.windows()).windows, its = all.filter(same);
      // A first picture while it loads is a window too: the one that is still there a moment later counts.
      if (its.length) { await new Promise(r => setTimeout(r, 600)); const now = (await this.windows()).windows.filter(same); if (now.length) return { windows: now }; }
      // Its window belongs to a program of another name: he says whether that is it.
      if (Date.now() > end) { const others = all.filter(w => !before.has(w.id)); if (others.length) return { windows: others, unsure: true }; throw fail("NO_WINDOW", `${p.name} opened no window`); }
    }
  }
  private free() {
    if (this.live || this.starting) throw fail("RECORDING", "one recording at a time: end the other one first");
    const why = this.host.busy();
    if (why) throw fail("BUSY", why);
  }

  async start(p: { window?: unknown; title?: unknown; lang?: unknown; asked?: unknown; talk?: unknown }) {
    this.free();
    if (typeof p.window !== "number") throw fail("INVALID_ARGUMENT", "which window?");
    this.starting = true;
    this.said = null;
    let link: HelperLink | null = null;
    try {
      link = await this.helper();
      const lang: Tongue = /^zh/i.test(String(p.lang ?? "")) ? "zh" : "en", asked = this.asked.find(a => a.id === p.asked), at = Date.now();
      const rec: Recording = { schema: "pkm.desktop.record/v1", privacy: "private", id: randomUUID(), plugin: this.host.version, title: line(p.title, 120), clock: "epoch-ms", program: { exe: "", window: "" }, lang, startedAt: at, pauses: [], steps: [], notes: [],
        ...(asked ? { asked: { id: asked.id, function: asked.function, ...(asked.why ? { why: asked.why } : {}) } } : {}) };
      const steps = new Steps(), live: Live = { rec, link, steps, lang, byUser: false, ended: false, off: () => undefined, skip: null, mic: false, talk: null, sound: null, notice: null, offer: null, writing: null, cutting: new Set(), done: await this.holds(), shown: "", traces: [], heard: null, device: "", listened: null };
      live.off = link.onEvent(e => { if (this.live === live) this.event(live, e); });
      fs.mkdirSync(this.folder(rec.id), { recursive: true, mode: 0o700 });
      this.live = live;
      try {
        const r = await link.request<{ app: string; title: string; about: Record<string, string> | null; look: Look }>("show.begin", { window: p.window, bar: this.bar(live) }, 15_000);
        const other = await this.host.book?.(r.app, r.about).catch(() => null);
        rec.program = { exe: r.app, ...(other ? { product: other.name, book: other.book } : r.about?.product ? { product: r.about.product } : {}), ...(r.about?.version ? { version: r.about.version } : {}), ...(r.about?.maker ? { maker: r.about.maker } : {}), window: r.title };
        steps.add(r.look);
        live.traces.push(trace(r.look, at));
      } catch (error) {
        this.live = null; live.off(); await live.done();
        fs.rmSync(this.folder(rec.id), { recursive: true, force: true });
        const why = (error as Error).message;
        throw fail(/^(\w+):/.exec(why)?.[1].toUpperCase() ?? "FAILED", why.replace(/^\w+: /, ""));
      }
      this.write(rec);
      this.mics(live, "asked", { talk: typeof p.talk === "boolean" ? p.talk : null });
      this.talks = p.talk === true;
      if (p.talk === true) { live.mic = true; this.listens(live); this.show(live); }
      this.told();
      return this.status();
    } catch (error) { await link?.close().catch(() => undefined); throw error; } finally { this.starting = false; }
  }
  /** Something runs that would be lost: an update of PKM waits for it. */
  private async holds(): Promise<() => Promise<void>> {
    const { executions } = this.host.ctx(), made = await executions.create({ kind: "desktop-show", start: true, leaseMs: 60_000, title: { en: "You show PKM how to do something", "zh-hans": "你正在演示给 PKM" } } as never).catch(() => null);
    if (!made) return async () => undefined;
    const beat = setInterval(() => void executions.heartbeat(made.execution.id, made.lease!.epoch, { leaseMs: 60_000 }).catch(() => undefined), 20_000);
    beat.unref?.();
    return async () => { clearInterval(beat); await executions.update(made.execution.id, made.lease!.epoch, { state: "succeeded", result: {} }).then(() => undefined, () => undefined); };
  }

  /** `why` when it was not he who ended it. */
  async stop(why?: string) {
    const live = this.live;
    if (!live || live.ended) throw fail("NOT_RECORDING", "nothing is recorded now");
    // What the last step did is looked at once more; nothing he does from here on counts.
    live.ended = true;
    // He talked and nothing was understood: the microphone is tested before the next one.
    if (live.listened && !live.listened.sentences && Date.now() - live.listened.since > 8000) void this.micIs({ ok: false });
    this.listens(live);
    if (live.link.alive) await live.link.request("show.end", {}, 8000).catch(() => undefined);
    live.steps.rest();
    live.rec.steps = live.steps.steps;
    await Promise.race([Promise.all(live.cutting), new Promise(r => setTimeout(r, 1500).unref?.())]);
    if (live.writing) clearTimeout(live.writing);
    const { rec } = live, last = rec.pauses.at(-1);
    rec.endedAt = Date.now();
    if (last && last.to === undefined) last.to = rec.endedAt;
    if (why) rec.ended = why;
    join(rec.notes, rec.steps);
    this.live = null;
    this.late = { rec, until: Date.now() + LATE_MS };
    live.off();
    this.write(rec);
    fs.writeFileSync(path.join(this.folder(rec.id), "told.json"), JSON.stringify(live.traces), { mode: 0o600 });
    await live.link.close().catch(() => undefined);
    await live.done();
    // Done as asked; it is taken from the list when it is in the manual.
    this.told();
    return { id: rec.id, steps: rec.steps.length };
  }
  /** The plugin is going, or its settings. */
  async gone(why: string) { if (this.live) await this.stop(why).catch(() => undefined); const r = this.ready; this.ready = null; if (r) { clearTimeout(r.timer); await r.link.close().catch(() => undefined); } }

  // ---- what the helper tells -------------------------------------------------------------------------------------------------------

  private event(live: Live, e: HelperEvent) {
    if (e.event === "show.sound") { if (typeof e.data === "string") live.sound?.(Buffer.from(e.data, "base64")); return; }
    if (e.event === "show.button") { void this.button(live, String(e.do)).catch(() => undefined); return; }
    if (live.ended && e.event !== "show.look" && e.event !== "show.typed") return;
    if (e.event === "show.mic") { live.talk?.fails(String(e.why ?? "failed")); return; }
    if (e.event === "show.ended" || e.event === "exit" || e.event === "error" && e.where === "overlay") { void this.stop(e.event === "show.ended" && e.why === "closed" ? "the program was closed" : `PKM could not go on: ${line(e.error ?? e.reason ?? e.why, 200)}`).catch(() => undefined); return; }
    if (e.event === "lock") { if (!live.byUser) void this.pause("locked").catch(() => undefined); return; }
    if (!/^show\.(look|press|typed|key|wheel)$/.test(e.event)) return;
    // Of a program that is busy with itself only so much.
    if (live.traces.length < 1500) live.traces.push(trace(e as unknown as Told, live.rec.startedAt));
    const n = live.steps.steps.length, was = live.steps.steps.at(-1)?.id;
    const cut = live.steps.add(e as unknown as Told), last = live.steps.steps.at(-1);
    if (last && last.id !== was && e.event !== "show.look") {
      if (live.skip !== null && last.from >= live.skip - NEAR_MS) { live.skip = null; live.steps.remove(last.id); live.traces = without(live.traces, last, live.rec.startedAt); }
      else if (n >= MOST_STEPS) { void this.stop("too many steps").catch(() => undefined); return; }
      else if (cut) this.cut(live, cut);
    }
    live.rec.steps = live.steps.steps;
    join(live.rec.notes, live.rec.steps);
    this.beside(live.rec);
    this.keep(live.rec);
    this.show(live);
    if (live.steps.steps.length !== n) this.told();
  }
  private cut(live: Live, c: Cut) {
    const p: Promise<void> = live.link.request<{ data: string; width: number; height: number } | null>("show.cut", { look: c.look, rect: { x: Math.round(c.rect.x), y: Math.round(c.rect.y), width: Math.round(c.rect.width), height: Math.round(c.rect.height) } }, 5000).then(r => {
      const s = live.steps.steps.find(x => x.id === c.step);
      if (!r || !s) return;
      fs.writeFileSync(path.join(this.folder(live.rec.id), `${s.id}.jpg`), Buffer.from(r.data, "base64"), { mode: 0o600 });
      s.picture = { file: `${s.id}.jpg`, width: r.width, height: r.height };
      this.keep(live.rec);
    }).catch(() => undefined).finally(() => { live.cutting.delete(p); });
    live.cutting.add(p);
  }

  // ---- his buttons, and the same said aloud ----------------------------------------------------------------------------------------

  private async button(live: Live, what: string) {
    if (what === "skip" || what === "nobody") { this.said = what; live.steps.steps.length = 0; await this.stop(); return; }
    // The helper paused or stopped already; here it is written down.
    if (what === "pause") this.paused(live, "you");
    else if (what === "resume") this.paused(live, null);
    else if (what === "undo") await this.undo();
    else if (what === "mic") await this.mic();
    else if (what === "use" || what === "no") await this.there(what === "use");
    else if (what === "test" || what === "again" || what === "next") await this.tries({ next: what === "next" });
    else if (what === "end" || what === "close") await this.tried();
    else if (what === "settings") await this.settings(live.notice?.why === "denied" ? "microphone" : "sound");
    else if (what === "stop") await this.stop();
  }
  private paused(live: Live, why: Why | null) {
    const open = live.rec.pauses.at(-1), at = Date.now();
    if (open && open.to === undefined) open.to = at;
    if (why) { live.rec.pauses.push({ from: at, why }); live.steps.rest(); }
    live.byUser = !!why;
    this.listens(live);
    this.show(live);
    this.keep(live.rec);
    this.told();
  }
  private running() { if (!this.live || this.live.ended) throw fail("NOT_RECORDING", "nothing is recorded now"); return this.live; }
  async pause(why: Why = "you") { const l = this.running(); if (!l.byUser) { await l.link.request("show.pause", { on: true }, 5000); this.paused(l, why); } return this.status(); }
  async resume() { const l = this.running(); if (l.byUser) { await l.link.request("show.pause", { on: false }, 5000); this.paused(l, null); } return this.status(); }
  async undo() { const l = this.running(), s = l.steps.steps.at(-1); if (s) this.remove(l, s.id); return { ...this.status(), removed: s?.id ?? null }; }
  async drop(at = Date.now()) { const l = this.running(), s = stepAt(l.steps.steps, at); if (s) this.remove(l, s.id); else l.skip = at; return { ...this.status(), removed: s?.id ?? null }; }
  private remove(l: Live, id: string) { const s = l.steps.steps.find(x => x.id === id); l.steps.remove(id); if (s) l.traces = without(l.traces, s, l.rec.startedAt); this.unpicture(l.rec, s?.picture?.file); l.rec.steps = l.steps.steps; join(l.rec.notes, l.rec.steps); this.keep(l.rec); this.show(l); this.told(); }
  /** By his click only. Off until then, and off while nothing is recorded. */
  async mic(on?: unknown) {
    const l = this.running();
    l.mic = typeof on === "boolean" ? on : !l.mic;
    l.notice = null; l.offer = null;
    this.listens(l); this.show(l); this.told();
    return this.status();
  }
  /** His answer to "another computer of yours would listen": asked once, Voice keeps the yes. */
  async there(yes?: unknown) {
    const l = this.running(), offer = l.offer;
    l.offer = null;
    if (offer && yes === true) { if (await this.use(offer)) { l.mic = true; this.listens(l); } else l.notice = { why: "gone", until: Date.now() + 9000 }; }
    this.show(l); this.told();
    return this.status();
  }
  private async use(offer: Offer) { this.askedAt = Date.now(); try { await listenAt(this.host.ctx(), offer); return true; } catch { return false; } finally { this.askedAt = 0; } }
  private askedAt = 0;
  /** Voice asks: he clicked a moment ago, or tests his microphone. */
  clicked() { return !!this.test || Date.now() - this.askedAt < 20_000; }

  // ---- before he talks ----
  private test: Test | null = null;
  private tested: Tested | null = null;
  /** What the question "Talk while you show it?" has to know. The models get ready meanwhile. `test`: try the microphone first, because nobody knows yet whether it works this way. */
  async talk(yes?: unknown): Promise<{ why?: Deaf; offer?: Offer; on?: string; test: boolean }> {
    const ctx = this.host.ctx();
    let v = await voice(ctx);
    if (yes === true && v.offer && await this.use(v.offer)) v = await voice(ctx);
    if (v.transcribe) warm(ctx);
    const kept = await this.kept(), { device = "", all = [] } = v.transcribe ? await (this.ready?.link.alive ? this.ready.link : (await this.windows(), this.ready!.link)).request<{ device?: string; all?: string[] }>("show.mic", { name: true }, 5000).catch(() => ({ device: "", all: [] })) : {}, now = kept.chosen && all.includes(kept.chosen) ? kept.chosen : device;
    return { ...(v.why ? { why: v.why } : {}), ...(v.offer ? { offer: v.offer } : {}), ...(v.on ? { on: v.on } : {}), test: v.transcribe && !(kept.ok && kept.device === now && kept.on === (v.on ?? "")) };
  }
  /** Says at once that it began; how it goes stands in `state`, and in the bar while something is recorded. `next`: another microphone; `name`: this one. */
  async tries(a: { lang?: unknown; next?: boolean; name?: unknown } = {}) {
    const live = this.live && !this.live.ended ? this.live : null, all = this.tested?.all ?? [], name = typeof a.name === "string" ? a.name : a.next && all.length > 1 ? all[(all.indexOf(this.tested!.device) + 1) % all.length] : null;
    await this.closeTest();
    if (name !== null) await this.micIs({ chosen: name, ok: false });
    if (live) { const was = live.talk; live.mic = false; live.notice = null; live.offer = null; this.listens(live); await was?.closed; } else { this.free(); await this.windows(); }
    const link = live?.link ?? this.ready!.link, zh = live ? live.lang === "zh" : /^zh/i.test(String(a.lang ?? "")), kept = await this.kept();
    let sound: ((pcm: Buffer) => void) | null = null, device = "", names: string[] = [], last = 0;
    const off = link.onEvent(e => { if (e.event === "show.sound" && typeof e.data === "string") sound?.(Buffer.from(e.data, "base64")); }), told = () => { if (live) this.show(live); this.told(); };
    const t = this.test = new Test(this.host.ctx(), zh, { device: () => device, all: () => names,
      open: async s => {
        sound = s;
        try {
          names = (await link.request<{ all?: string[] }>("show.mic", { name: true }, 5000).catch(() => ({ all: [] }))).all ?? [];
          device = String((await link.request<{ device?: string }>("show.mic", { on: true, test: true, device: kept.chosen }, 8000)).device ?? ""); return "on";
        } catch (e) { return WORDS[zh ? "zh" : "en"].deaf[/no-microphone/.test((e as Error).message) ? "no-microphone" : "failed"]; }
      },
      close: async () => { sound = null; if (link.alive && (!live || !live.sound)) await link.request("show.mic", { on: false, test: true }, 3000).catch(() => undefined); } }, often => { if (!often || Date.now() - last > 150) { last = Date.now(); told(); } });
    this.tested = t.is;
    void t.run().then(async r => {
      if (this.test !== t) return;
      if (r.verdict) await this.micIs({ ok: r.verdict.ok, device: r.device, on: r.on ?? "" });
      this.test = null;
      // While something is recorded, it goes on with the microphone that was heard.
      if (live && this.live === live && !live.ended && (r.verdict?.ok || r.none)) { live.mic = true; this.listens(live); setTimeout(() => { if (this.tested === r) { this.tested = null; told(); } }, r.none ? 0 : 2500).unref?.(); }
    }).finally(() => { off(); told(); });
  }
  private async closeTest() { const t = this.test; this.test = null; this.tested = null; await t?.end(); }
  async tried() { await this.closeTest(); if (this.live) this.show(this.live); this.told(); }
  private async kept() { return { ok: false, device: "", on: "", chosen: "", ...(await this.host.ctx().store.get<Partial<MicIs>>("mic").catch(() => null))?.value } as MicIs; }
  private async micIs(is: Partial<MicIs>) { const value = { ...await this.kept(), ...is }; await this.host.ctx().store.commit({ changes: [{ key: "mic", value }] }).catch(() => undefined); }
  /** Only these two pages of Windows' settings. */
  async settings(what?: unknown) { const l = this.live?.link ?? (await this.windows(), this.ready!.link); await l.request("show.settings", { page: what === "sound" ? "sound" : "microphone" }, 8000); }
  /** A line for "Copy result": whether he could talk, and why not. Never what he said. */
  private mics(live: Live, mic: string, more: Record<string, unknown> = {}) { live.traces.push({ t: Date.now() - live.rec.startedAt, mic, ...more }); }
  private listens(live: Live) {
    const should = live.mic && !live.ended && !live.byUser;
    if (!should) { const t = live.talk; live.talk = null; if (t) { this.mics(live, "off", { ...live.listened, since: undefined, ms: live.listened ? Date.now() - live.listened.since : 0, spoke: t.voiced.parts.length }); const p = live.rec.pauses.at(-1); t.off(p && p.to === undefined ? p.from : Date.now()); this.last(t); } return; }
    if (live.talk) return;
    this.mics(live, "opens");
    live.listened = null;
    let pieces = 0;
    const talk: Talk = live.talk = new Talk(this.host.ctx(), {
      open: async sound => {
        live.sound = pcm => {
          sound(pcm);
          if (live.listened) live.listened.loudest = Math.max(live.listened.loudest, Math.round(talk.voiced.level * 100) / 100);
          if (pieces++ % 2 === 0 && live.talk === talk) this.show(live);
        };
        try { live.device = String((await live.link.request<{ device?: string }>("show.mic", { on: true, device: (await this.kept()).chosen }, 8000)).device ?? ""); live.listened = { since: Date.now(), loudest: 0, partials: 0, sentences: 0 }; this.mics(live, "on", { device: live.device }); return "on"; } catch (e) { live.sound = null; return (e as Error).message; } },
      close: async () => { live.sound = null; if (live.link.alive) await live.link.request("show.mic", { on: false }, 3000).catch(() => undefined); },
    }, {
      heard: h => { if (live.listened) live.listened.sentences++; live.heard = { text: h.text, until: Date.now() + 5000 }; this.mics(live, "heard", { words: h.text.length, from: h.from - live.rec.startedAt }); this.heard(live, h); }, changed: () => { if (talk.words && live.listened) live.listened.partials++; if (this.live === live && live.talk === talk) this.show(live); },
      deaf: why => { this.mics(live, "deaf", { why, device: live.device }); if (live.talk !== talk) return; live.talk = null; live.mic = false; live.offer = talk.offer; if (!talk.offer) live.notice = { why, until: Date.now() + 9000 }; if (this.live === live) { this.show(live); this.told(); setTimeout(() => { if (this.live === live) this.show(live); }, 9100).unref?.(); } },
    });
    void talk.start().catch(() => undefined);
  }

  // ---- what he says ----------------------------------------------------------------------------------------------------------------

  private readonly understood = new Set<Promise<void>>();
  private readonly comparing = new Set<Promise<void>>();
  private readonly compared = new Set<string>();
  private known: string[] = [];
  private last(t: Talk) { const p: Promise<void> = t.done.finally(() => { this.understood.delete(p); if (!this.hears()) { this.known = []; this.compared.clear(); } this.told(); }); this.understood.add(p); }
  /** Whether it listens now: Voice asks, and hears only what he asked for. */
  hears() { return !!this.live?.talk || this.understood.size > 0; }
  /** What stands in the window he works in: for words that were heard wrong. In memory only, for this one sentence. */
  names(): string[] { if (this.live?.talk) this.known = this.live.steps.names(); return this.hears() ? this.known : []; }
  private heard(live: Live, h: Heard) {
    const what = this.live === live ? command(h.heard ?? h.text) : null;
    if (what) { void ({ pause: () => this.pause(), undo: () => this.undo(), drop: () => this.drop(h.from), stop: () => this.stop() })[what]().catch(() => undefined); return; }
    try { this.addNote({ recording: live.rec.id, ...h }); this.beside(live.rec); } catch { /* over for long */ }
  }
  private beside(rec: Recording) {
    for (const n of rec.notes.slice(-6)) {
      const done = [...new Set(rec.steps.filter(s => s.from < n.to + BESIDE_MS && s.to > n.from - BESIDE_MS).map(s => s.target?.name ?? "").filter(Boolean))], key = JSON.stringify([rec.id, n.id, done]), said = n.text;
      if (n.own || !done.length || this.compared.has(key)) continue;
      this.compared.add(key);
      const p: Promise<void> = putRight(this.host.ctx(), said, done, this.known).then(r => { if (r && n.text === said && !n.own && rec.notes.includes(n) && fixedAgain(n, r.text, r.fixed)) this.keep(rec); }).finally(() => { this.comparing.delete(p); this.told(); });
      this.comparing.add(p);
    }
  }
  /** A sentence, with when it was said. Also a moment after the end: to understand it takes time. */
  addNote(p: { recording?: unknown; from?: unknown; to?: unknown; text?: unknown; heard?: unknown; fixed?: unknown }) {
    const rec = this.live?.rec ?? (this.late && this.late.until > Date.now() ? this.late.rec : null), from = Number(p.from), to = Number(p.to), text = line(p.text, 2000);
    if (!rec || p.recording !== undefined && p.recording !== rec.id) throw fail("NOT_RECORDING", "this is not recorded now");
    if (!text || !(from > 0) || !(to >= from)) throw fail("INVALID_ARGUMENT", "from, to (milliseconds since 1970) and text are needed");
    // Said before, after, or in a pause: perhaps a password read aloud.
    if (from < rec.startedAt - NEAR_MS || rec.endedAt && from > rec.endedAt || rec.pauses.some(x => from < (x.to ?? Infinity) && to > x.from)) return { kept: false as const };
    const fixed = fixedIn(text, p.heard, p.fixed), note: Note = { id: this.nextNote(rec), from, to, text, ...(fixed.length ? { fixed } : {}) };
    if (rec.notes.length < 2000) rec.notes.push(note);
    rec.notes.sort((a, b) => a.from - b.from);
    join(rec.notes, rec.steps);
    this.keep(rec); this.told();
    return { kept: true as const, id: note.id, step: note.step ?? null };
  }
  private nextNote = (rec: Recording) => `n${1 + Math.max(0, ...rec.notes.map(n => Number(n.id.slice(1))))}`;

  // ---- the bar ----------------------------------------------------------------------------------------------------------------------

  private bar(live: Live) {
    const L = WORDS[live.lang], { rec } = live, s = rec.steps.at(-1), n = rec.steps.length, paused = live.byUser, talk = live.talk, words = talk?.words ?? "";
    const say = (x: Both) => live.lang === "zh" ? x["zh-hans"] : x.en, place = talk?.place, silent = talk?.silent;
    const button = (what: "pause" | "resume" | "undo" | "stop" | "skip" | "nobody" | "use" | "no" | "settings" | "test" | "next" | "end" | "close" | "again") => ({ do: what, text: L[what][0], title: L[what][1] });
    if (live.offer && !paused) return { state: "recording", words: L.recording, away: L.away, wide: false, more: "", below: [say(live.offer.text), ...live.offer.lines.map(say)].slice(0, 2), buttons: [{ ...button("use"), on: true }, button("no"), button("stop")] };
    if (this.tested && !paused) {
      const x = this.tested, v = x.verdict, short = (w: string) => w.length > 44 ? `…${w.slice(-43)}` : w, more = v ? v.text : x.wait ? L.wait(x.wait) : x.words ? `“${short(x.words)}”` : x.say ? L.say(x.say) : L.starting;
      return { state: "recording", words: v ? v.ok ? "✓" : "✕" : L.test[1], away: L.away, wide: true, more, buttons: [...(v ? [] : [{ do: "level", text: x.on ? `→ ${x.on}` : "", title: x.device, on: true, level: Math.ceil(Math.sqrt(x.level) * 5) / 5 }]), ...(v && !v.ok ? [button("again")] : []), ...(x.all.length > 1 && !v?.ok ? [{ ...button("next"), title: x.device }] : []), ...(v?.broken === "microphone" ? [button("settings")] : []), button(v ? "close" : "end"), button("stop")] };
    }
    const sign = place ? place.at === "server" ? ` → ${place.name}` : place.at === "nowhere" ? ` · ${place.name} ${L.away2}` : ` → ${L.here}` : "", about = place ? [...place.lines.map(say), place.ms ? L.last((place.ms / 1000).toFixed(1)) : ""].filter(Boolean).join("\n") : "";
    // No sound at all: Windows is the one to ask.
    const mute = !!silent || !!live.notice && live.notice.until > Date.now() && /^(denied|no-microphone)$/.test(live.notice.why);
    const said = s ? sentence(s, live.lang, t => then(derive(rec).params)(t)) : "", notice = live.notice && live.notice.until > Date.now() ? L.deaf[live.notice.why] : talk?.state === "starting" ? L.starting : talk?.preparing ? L.wait(Math.ceil(talk.preparing / 1000)) : silent ? say(silent) : words ? `“${words.length > 34 ? `…${words.slice(-33)}` : words}”` : live.heard && live.heard.until > Date.now() ? L.heard(live.heard.text.length > 34 ? `${live.heard.text.slice(0, 33)}…` : live.heard.text)
      : talk?.state === "on" && live.listened && Date.now() - live.listened.since > QUIET_MS && !talk.voiced.parts.length && !live.listened.partials ? L.quiet(live.device) : "";
    return { state: paused ? "paused" : "recording", words: paused ? L[rec.pauses.at(-1)?.why ?? "you"] : rec.asked ? L.asked(rec.asked.function) : L.recording, away: L.away, wide: !!talk,
      more: notice || (s ? s.weak === "unread" ? L.unread(n) : s.weak ? L.weak(n) : L.step(n, said.length > 44 ? `${said.slice(0, 43)}…` : said) : paused ? "" : L.none),
      buttons: [talk?.state === "on" ? { do: "mic", text: `${L.micOn[0]}${sign}`, title: about ? `${L.micOn[1]}\n${about}` : L.micOn[1], on: true, level: Math.ceil(Math.sqrt(talk.voiced.level) * 5) / 5 } : { do: "mic", text: L.micOff[0], title: L.micOff[1] }, ...(mute ? [button("settings")] : []), ...(mute || !n && !rec.asked && !paused ? [button("test")] : []), ...(rec.asked && !paused ? [] : [button(paused ? "resume" : "pause")]), ...(n ? [button("undo")] : rec.asked ? [button("skip"), button("nobody")] : []), { ...button("stop"), ...(rec.asked ? { text: L.finished[0], title: L.finished[1] } : {}) }] };
  }
  private show(live: Live) {
    if (live.ended || this.live !== live) return;
    const bar = this.bar(live), text = JSON.stringify(bar);
    if (text === live.shown) return;
    live.shown = text;
    void live.link.request("show.bar", { bar }, 5000).catch(() => undefined);
  }

  status() {
    const l = this.live;
    const test = this.tested ? { test: structuredClone(this.tested) } : {};
    if (!l) return { ...test, recording: null, writing: (this.understood.size || this.comparing.size) && this.late ? this.late.rec.id : null, now: Date.now(), clock: "epoch-ms" as const };
    const s = l.rec.steps.at(-1), why = l.byUser ? l.rec.pauses.at(-1)?.why ?? "you" : null;
    return { recording: { id: l.rec.id, title: l.rec.title, program: l.rec.program.product ?? l.rec.program.exe, state: why ? "paused" as const : "recording" as const, ...(why ? { why } : {}), startedAt: l.rec.startedAt, steps: l.rec.steps.length, notes: l.rec.notes.length, ...(l.device ? { device: l.device } : {}), ...(l.talk?.words ? { words: l.talk.words } : {}), ...(l.offer ? { offer: l.offer } : {}), ...(l.talk?.place?.at === "server" ? { on: l.talk.place.name } : {}), mic: l.talk?.state === "on" ? "on" as const : l.talk ? "starting" as const : "off" as const,
      ...(s ? { last: { id: s.id, from: s.from, to: s.to, name: s.target?.name ?? "" } } : {}) }, now: Date.now(), clock: "epoch-ms" as const };
  }

  // ---- what is kept, and what he changes in it ---------------------------------------------------------------------------------------

  private keep(rec: Recording) {
    const live = this.live;
    if (live?.rec !== rec) { this.write(rec); return; }
    live.writing ??= setTimeout(() => { live.writing = null; this.write(rec); }, 300);
  }
  private write(rec: Recording) {
    const file = path.join(this.folder(rec.id), "recording.json"), tmp = `${file}.tmp`;
    if (!fs.existsSync(path.dirname(file))) return;
    fs.writeFileSync(tmp, JSON.stringify(rec, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }
  private read(id: unknown): Recording {
    for (const x of [this.live, this.late]) if (x && x.rec.id === id) return x.rec;
    try { return JSON.parse(fs.readFileSync(path.join(this.folder(id), "recording.json"), "utf8")); } catch { throw fail("NO_RECORDING", "no such recording"); }
  }
  private unpicture(rec: Recording, file?: string) { if (file) fs.rmSync(path.join(this.folder(rec.id), path.basename(file)), { force: true }); }
  /** `text`: what stands in the manual is another one now. */
  edit(id: unknown, fn: (rec: Recording) => void, text = true): Derived {
    if (this.live?.rec.id === id) throw fail("RECORDING", "end the recording first");
    const rec = this.read(id);
    fn(rec);
    if (text) for (const k of [...Object.values(rec.kept ?? {}), ...Object.values(rec.tried ?? {})]) k.old = true;
    this.write(rec); this.told();
    return derive(rec);
  }
  get(id: unknown): Derived { return derive(this.read(id)); }
  /** For the page: each step as a sentence, too. */
  view(id: unknown, lang: Tongue) {
    const r = this.get(id), v = then(r.params);
    return { ...r, says: Object.fromEntries(r.steps.map(s => [s.id, { text: sentence(s, lang, v), after: outcome(s, lang, v), how: how(s, lang, v) }])), stages: Object.fromEntries(r.parts.filter(p => !p.folded).map(p => [p.first, stages(r, p, lang)])) };
  }
  private toldOf(id: unknown): Trace[] { try { return JSON.parse(fs.readFileSync(path.join(this.folder(id), "told.json"), "utf8")); } catch { return []; } }
  /** "Copy result". */
  copy(id: unknown, lang: Tongue, about: Record<string, unknown>): string {
    const v = this.view(id, lang);
    return report(v, v.says, this.toldOf(id), about);
  }
  list() {
    let ids: string[] = [];
    try { ids = fs.readdirSync(this.root); } catch { /* none yet */ }
    return ids.flatMap(id => { try { const r = this.read(id), d = derive(r); return [{ id: r.id, ...(r.plugin ? { plugin: r.plugin } : {}), title: r.title || d.parts.map(p => p.name).filter(Boolean).join(", "), program: r.program.product ?? r.program.exe, exe: r.program.exe, startedAt: r.startedAt, endedAt: r.endedAt ?? null, steps: r.steps.length, kept: d.parts.filter(p => p.kept && !p.kept.old).length, of: d.parts.length }]; } catch { return []; } }).sort((a, b) => b.startedAt - a.startedAt);
  }
  picture(id: unknown, step: unknown): Buffer | null { const s = this.read(id).steps.find(x => x.id === step); return s?.picture ? fs.readFileSync(path.join(this.folder(id), path.basename(s.picture.file))) : null; }
  rename(id: unknown, title: unknown) { return this.edit(id, r => { r.title = line(title, 120); }, false); }
  /** A step goes, or is called something, or gets the text PKM could not read. */
  step(id: unknown, step: unknown, p: { remove?: unknown; called?: unknown; text?: unknown }) {
    return this.edit(id, r => {
      const s = r.steps.find(x => x.id === step);
      if (!s) throw fail("NOT_FOUND", "no such step");
      if (p.remove === true) {
        const i = r.steps.indexOf(s), next = r.steps[i + 1]?.id;
        // What belonged to the first step of a function belongs to the one after it.
        const moves = (o?: Record<string, unknown>) => { if (o && o[s.id] !== undefined) { if (next && o[next] === undefined) o[next] = o[s.id]; delete o[s.id]; } };
        [r.names, r.checks, r.kept, r.tried].forEach(o => moves(o as Record<string, unknown> | undefined));
        if (r.cuts) r.cuts = r.cuts.map(c => c === s.id ? next ?? "" : c).filter(Boolean);
        r.steps.splice(i, 1); this.unpicture(r, s.picture?.file);
        fs.writeFileSync(path.join(this.folder(id), "told.json"), JSON.stringify(without(this.toldOf(id), s, r.startedAt)), { mode: 0o600 });
        join(r.notes, r.steps);
        return;
      }
      if (typeof p.called === "string" && s.target && !s.target.name) { const c = line(p.called, 60); if (c) s.target.called = c; else delete s.target.called; }
      if (typeof p.text === "string" && s.do.what === "type" && !s.do.secret) { s.do = { what: "type", text: p.text.slice(0, 20_000) }; if (s.weak === "unread") delete s.weak; }
    });
  }
  note(id: unknown, note: unknown, p: { step?: unknown; text?: unknown; remove?: unknown; heard?: unknown }) {
    return this.edit(id, r => {
      if (note === undefined) {
        const s = r.steps.find(x => x.id === p.step), text = line(p.text, 2000);
        if (!s || !text) throw fail("INVALID_ARGUMENT", "a step and what you want to say");
        r.notes.push({ id: this.nextNote(r), from: s.to, to: s.to, text, step: s.id, chosen: true, own: true });
        r.notes.sort((a, b) => a.from - b.from);
        return;
      }
      const n = r.notes.find(x => x.id === note);
      if (!n) throw fail("NOT_FOUND", "no such sentence");
      if (p.remove === true) { r.notes = r.notes.filter(x => x !== n); return; }
      const back = p.heard === undefined ? null : n.fixed?.find(f => f.at === p.heard);
      if (p.heard !== undefined && !back) throw fail("NOT_FOUND", "no such word");
      if (back) { n.own = true; n.text = n.text.slice(0, back.at) + back.was + n.text.slice(back.at + back.now.length); n.fixed = n.fixed!.filter(f => f !== back).map(f => f.at > back.at ? { ...f, at: f.at + back.was.length - back.now.length } : f); }
      if (typeof p.text === "string" && p.text.trim() && p.text.trim() !== n.text) { n.text = p.text.trim().slice(0, 2000); n.own = true; delete n.fixed; }
      if (!n.fixed?.length) delete n.fixed;
      if (p.step === null) { n.chosen = true; delete n.step; }
      else if (p.step !== undefined) { if (!r.steps.some(s => s.id === p.step)) throw fail("NOT_FOUND", "no such step"); n.chosen = true; n.step = String(p.step); }
    });
  }
  /** A new function begins at this step, or no longer. */
  cutAt(id: unknown, step: unknown, on: unknown) {
    return this.edit(id, r => {
      const i = r.steps.findIndex(s => s.id === step);
      if (i < 1) throw fail("NOT_FOUND", "a function begins at a later step");
      const cuts = new Set(r.cuts ?? cutsOf(r));
      if (on === false) cuts.delete(String(step)); else cuts.add(String(step));
      r.cuts = r.steps.filter(s => cuts.has(s.id)).map(s => s.id);
    });
  }
  /** What a function is called, and how one sees that it is done; both by its first step. */
  part(id: unknown, first: unknown, p: { name?: unknown; check?: unknown }) {
    return this.edit(id, r => {
      if (!derive(r).parts.some(x => x.first === first)) throw fail("NOT_FOUND", "no such function");
      const put = (key: "names" | "checks", v: unknown, most: number) => { if (typeof v !== "string") return; const o = r[key] ??= {}, t = line(v, most); if (t) o[String(first)] = t; else delete o[String(first)]; };
      put("names", p.name, 120); put("checks", p.check, 300);
    });
  }
  /** `take: false`: this is no caution. */
  caution(id: unknown, note: unknown, p: { take?: unknown; kind?: unknown; text?: unknown }) {
    return this.edit(id, r => {
      const w = derive(r).warns.find(x => x.note === note), all = r.cautions ??= {};
      if (p.take === false) { all[String(note)] = null; return; }
      if (!w) { delete all[String(note)]; return; }
      all[String(note)] = { kind: ["loses", "final", "costs", "asks", "sends", ""].includes(String(p.kind)) ? p.kind as CautionKind | "" : w.kind, text: line(p.text, 400) || w.text };
    });
  }
  input(id: unknown, was: unknown, p: { name?: unknown; ask?: unknown }) {
    return this.edit(id, r => {
      if (!derive(r).params.some(x => x.was === was)) throw fail("NOT_FOUND", "no such value");
      const one = (r.inputs ??= {})[String(was)] ??= {};
      if (typeof p.name === "string") { const n = line(p.name, 60); if (n) one.name = n; else delete one.name; }
      if (typeof p.ask === "boolean") one.ask = p.ask;
    });
  }
  /** How it is taken back, in his words; "-": it cannot be, or there is nothing to take back. */
  undoIs(id: unknown, first: unknown, text: unknown) { return this.edit(id, r => { const t = line(text, 200), all = r.undos ??= {}; if (t) all[String(first)] = t; else delete all[String(first)]; }, false); }
  /** He does not want to answer that. */
  skip(id: unknown, question: unknown) { return this.edit(id, r => { r.skipped = [...new Set([...r.skipped ?? [], String(question)])]; }, false); }
  /** What came of it when PKM did this function again (again.ts). */
  triedIs(id: unknown, first: string, tried: Tried) { this.edit(id, r => { (r.tried ??= {})[first] = tried; }, false); this.told(); }
  delete(id: unknown) {
    if (this.live?.rec.id === id) throw fail("RECORDING", "end the recording first");
    fs.rmSync(this.folder(id), { recursive: true, force: true });
    if (this.late?.rec.id === id) this.late = null;
    this.told();
    return { deleted: true };
  }
  /** Deleted, and what it returns puts it back; `forget` is the end of it. */
  away(id: unknown): { back: () => void; forget: () => void } {
    if (this.live?.rec.id === id) throw fail("RECORDING", "end the recording first");
    const from = this.folder(id), to = path.join(this.host.ctx().dataDir, "shown-gone", path.basename(from));
    fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
    fs.rmSync(to, { recursive: true, force: true });
    fs.renameSync(from, to);
    if (this.late?.rec.id === id) this.late = null;
    this.told();
    return { back: () => { fs.renameSync(to, from); this.told(); }, forget: () => fs.rmSync(to, { recursive: true, force: true }) };
  }
  /** Left by a PKM that ended in the middle: what is there stays. */
  sweep() { fs.rmSync(path.join(this.host.ctx().dataDir, "shown-gone"), { recursive: true, force: true }); for (const { id, endedAt } of this.list()) if (endedAt === null && this.live?.rec.id !== id) { const r = this.read(id); r.endedAt = r.steps.at(-1)?.to ?? r.startedAt; r.ended = "PKM ended"; this.write(r); } }

  // ---- asked for ---------------------------------------------------------------------------------------------------------------------

  /** "Show me this one": he sees it on the page, and only his click begins it. */
  ask(a: { program: string; function: string; why?: string; task?: string }): { asked: string } {
    const there = this.asked.find(x => x.program.toLowerCase() === a.program.toLowerCase() && x.function === a.function);
    if (there) return { asked: there.id };
    const one: Asked = { id: randomUUID(), program: line(a.program, 120), function: line(a.function, 120), ...(a.why ? { why: line(a.why, 300) } : {}), ...(a.task ? { task: a.task } : {}), at: Date.now() };
    this.asked = [...this.asked, one].slice(-20);
    this.told();
    return { asked: one.id };
  }
  asks() { return this.asked; }
  answered(id: unknown) { this.asked = this.asked.filter(a => a.id !== id); this.told(); }

  private told() { const s = this.status().recording; void this.host.ctx().publish("desktop.show.changed", s ? { id: s.id, state: s.state, steps: s.steps } : { id: null, state: "none", steps: 0 }, { durable: false }).catch(() => undefined); }
}
