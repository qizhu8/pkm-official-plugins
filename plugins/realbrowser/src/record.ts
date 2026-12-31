/**
 * Recording what the user himself does in a window of this browser. He starts and ends it by his own click; an agent can do
 * neither, and as long as it runs no agent gets into this window (control.ts). Nothing is recorded in a tab that does not show the red frame.
 * It pauses itself on a page for signing in, for a code or for paying, and in a tab he hides from agents. What is recorded stays on
 * this computer, in one folder for each recording inside the browser's own folder, until he deletes it or the browser. It is private from its first
 * moment: no other account can read it, GitHub Sync never takes it, and it says so itself (`privacy`), before the first step is in it.
 *
 * Another plugin may add what he says meanwhile (`notes`) and pass on his spoken commands; they are the same functions as the
 * buttons. All times are on this computer's clock, in milliseconds since 1970.
 */
import type { PluginContext } from "@pkm/sdk";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { newTabPage } from "./acting.js";
import { control } from "./control.js";
import { Frames, type Frame } from "./frames.js";
import { command, putRight, Talk, type Deaf, type Heard, type Microphone } from "./hear.js";
import { type Both, listenAt, type Offer, Trying } from "./hear.js";
import { recordBar, type BarState } from "./recordbar.js";
import { changed, derive, fixedAgain, fixedIn, join, NEAR_MS, safeUrl, stepAt, type Derived, type Mark, type Note, type Pause, type Recording, type Step, type Why } from "./recordmodel.js";
import type { Identity } from "./model.js";
import type { Kind, Told } from "./trackpage.js";
import type { BrowserWindow, Download } from "./window.js";

const fail = (code: string, words: string) => Object.assign(new Error(words), { code });
const BAR = `(${recordBar.toString()})()`, SHOWN_MS = 30_000, LATE_MS = 60_000, BESIDE_MS = 10_000, MOST_STEPS = 500, SHOT_MS = 120, EDGE = 720;

interface Shot { data: string; at: number }
interface Tab {
  id: string; key: string | null; frames: Frames; kinds: Map<string, Kind>; marks: Map<string, { marks: Mark[]; secret: boolean }>; shots: Shot[];
  /** The page itself asked for the address that comes. */ asked: number; /** When the page itself opened a tab. */ opens: number; /** Since when it shows this page. */ page: number; since: number; opened: "before" | "step" | "user"; index: number; shown: boolean; /** A page for him alone was here, or he entered something secret: what follows in the address may tell of it. */ his: boolean; ready: Promise<void>; moves?: NodeJS.Timeout | null;
}
interface Live {
  rec: Recording; w: BrowserWindow; tabs: Map<string, Tab>; front: string; byUser: boolean; lang: "en" | "zh"; count: number; notes: number;
  /** The step that is not over, and how the page was before. */ open: { step: Step; tab: Tab; before: Mark[]; url: string } | null;
  /** The page's own numbers of steps. */ ids: Map<string, string>; /** The next one is left out, said then. */ skip: number | null; timer: NodeJS.Timeout; writing: NodeJS.Timeout | null; turn: Promise<unknown>; ended: boolean; /** Pictures that are being cut. */ cutting: Set<Promise<void>>;
  /** He turned the microphone on; it listens only while something is recorded. */ mic: boolean; talk: Talk | null; /** Said in the bar for a moment: why it does not listen. */ notice: { why: Deaf; until: number } | null; /** Another computer of his would listen: he is asked. */ offer: Offer | null; /** He tries his microphone. */ trying: Trying | null; /** His yes was given for a test. */ then?: "test";
}

/** In the page's own world of PKM: a part of a picture, as JPEG. */
async function around(data: string, [x, y, w, h]: number[]): Promise<string> {
  const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0)), image = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" })), W = Math.max(1, Math.round(image.width * w)), H = Math.max(1, Math.round(image.height * h));
  const canvas = new OffscreenCanvas(W, H);
  canvas.getContext("2d")!.drawImage(image, Math.round(image.width * x), Math.round(image.height * y), W, H, 0, 0, W, H);
  const out = new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: .7 })).arrayBuffer());
  let text = "";
  for (let i = 0; i < out.length; i += 8192) text += String.fromCharCode(...out.subarray(i, i + 8192));
  return btoa(text);
}

const WORDS = {
  en: { recording: "Recording", step: (n: number, name: string) => name ? `Step ${n}: ${name}` : `Step ${n}`, none: "Do it as you always do", weak: (n: number) => `Step ${n}: PKM may not find this again`, you: "Paused", "sign-in": "Not recorded: sign-in page", code: "Not recorded: page for a code", payment: "Not recorded: page for paying", check: "Not recorded: check for people", hidden: "Not recorded: you hide this tab from agents", pkm: "Not recorded: this is PKM",
    pause: ["Pause", "Record nothing until you go on"], resume: ["Go on", "Record again"], undo: ["Undo", "Take the last step out of the recording. The page stays as it is."], stop: ["Stop", "End the recording"], secret: "not recorded",
    micOff: ["Mic off", "Turn the microphone on and talk while you work. Your words are written down beside the step, on your own computers. The sound is not kept."], micOn: ["Mic on", "Turn the microphone off"], starting: "Getting ready to listen…",
    deaf: { none: "To talk here, install Voice: Plugins › Voice", setup: "Voice cannot listen yet: Settings › Voice", old: "To talk here, update Voice: Plugins", denied: "This computer does not let the browser use the microphone", "no-microphone": "No microphone was found", window: "This window cannot listen. Close it and open it again", failed: "Voice does not answer. Try again", gone: "Your other computer cannot be reached: listening stopped" }, use: "Use it", no: "No", away: "not reachable", last: (s: string) => `Last sentence: ${s} s`, test: ["Test", "Test the microphone: say one sentence, and see whether PKM hears you. The sound is not kept."], sayIt: (s: string) => `Say: “${s}”`, soon: (s: number) => `Getting ready… ${s} s, then talk`, other: (n: number, of: number) => `Other microphone (${n} of ${of})`, no_: "Cancel", talk: "Turn it on", again: "Try again", done: "Done", windows: ["Windows settings", "Opens the page of Windows where the microphone is allowed"] },
  zh: { recording: "正在记录", step: (n: number, name: string) => name ? `第 ${n} 步：${name}` : `第 ${n} 步`, none: "照常操作即可", weak: (n: number) => `第 ${n} 步：PKM 下次可能找不到它`, you: "已暂停", "sign-in": "登录页面，不记录", code: "验证码页面，不记录", payment: "付款页面，不记录", check: "人机验证，不记录", hidden: "您对智能体隐藏了这个标签页，不记录", pkm: "这是 PKM 自己的页面，不记录",
    pause: ["暂停", "暂停期间什么都不记录"], resume: ["继续", "继续记录"], undo: ["撤销", "从记录里去掉最后一步，网页保持不变"], stop: ["结束", "结束记录"], secret: "未记录",
    micOff: ["麦克风已关", "打开麦克风，边做边说。您的话会写在对应步骤旁边，只在您自己的电脑上处理，声音不保存。"], micOn: ["麦克风已开", "关闭麦克风"], starting: "正在准备听您说话…",
    deaf: { none: "要在这里说话，请先安装 Voice：插件 › Voice", setup: "Voice 还不能听：设置 › Voice", old: "要在这里说话，请更新 Voice：插件", denied: "这台电脑不允许浏览器使用麦克风", "no-microphone": "没有找到麦克风", window: "这个窗口不能听。请关闭后重新打开", failed: "Voice 没有回应，请重试", gone: "连不上您的另一台电脑，已停止听写" }, use: "使用", no: "不用", away: "连不上", last: (s: string) => `上一句：${s} 秒`, test: ["测试", "测试麦克风：说一句话，看看 PKM 能不能听到您。声音不保存。"], sayIt: (s: string) => `请说：“${s}”`, soon: (s: number) => `正在准备… ${s} 秒后再说`, other: (n: number, of: number) => `换一个麦克风（${n}/${of}）`, no_: "取消", talk: "打开麦克风", again: "再试一次", done: "完成", windows: ["Windows 设置", "打开 Windows 中允许使用麦克风的页面"] },
};

export interface RecordHost {
  ctx(): PluginContext;
  /** Of the browser he works in. */ microphone(w: BrowserWindow): Microphone;
  /** The browsers, and the folder of each. */ identities(): string[]; folder(identity: string): string; /** Opens the page of Windows where a microphone is allowed. */ privacy?(): void;
  audit(entry: { actor: string; op: string; identity?: string; window?: string; outcome: string; detail?: unknown }): void;
}

export class Recorder {
  private live: Live | null = null;
  /** Ended a moment ago: what was said then still comes. */
  private late: { rec: Recording; until: number } | null = null;
  constructor(private readonly host: RecordHost) {}

  /** Of each browser its own. */
  get roots() { return this.host.identities().map(i => path.join(this.host.folder(i), "shown")); }
  private folder(id: unknown) {
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) throw fail("NO_RECORDING", "no such recording");
    const now = [this.live, this.late].find(x => x?.rec.id === id);
    const root = now ? path.join(this.host.folder(now.rec.identityId), "shown") : this.roots.find(r => fs.existsSync(path.join(r, id)));
    if (!root) throw fail("NO_RECORDING", "no such recording");
    return path.join(root, id);
  }
  on(w: BrowserWindow) { return this.live?.w === w; }
  records(identity: string) { return this.live?.w.identity.id === identity; }

  // ---- begin and end --------------------------------------------------------------------------------------------------------

  /** Refused before a window is closed and opened again for it. */
  ready(i: Identity) {
    if (this.live) throw fail("RECORDING", "one recording at a time: end the other one first");
    if (i.burn) throw fail("PRIVATE", "this browser forgets everything when it closes, so nothing is recorded in it");
  }
  async start(w: BrowserWindow, p: { title?: unknown; lang?: unknown }) {
    this.ready(w.identity);
    const s = control.state(w.id);
    if ([...s.tabs.values()].some(t => t.busy)) throw fail("BUSY", "PKM is working in this browser; stop it first");
    const front = await w.visibleTab(), at = Date.now();
    if (!front) throw fail("NO_TAB", "this window has no tab");
    // The browser's own page for a new tab cannot show the red frame; nothing of his is in it.
    if (newTabPage(w.tabs.get(front)?.url ?? "")) await w.cdp.send("Page.navigate", { url: "about:blank" }, w.tabs.get(front)?.sessionId ?? undefined, 5000).catch(() => undefined);
    const rec: Recording = { schema: "pkm.realbrowser.record/v1", privacy: "private", id: randomUUID(), title: String(p.title ?? "").replace(/\s+/g, " ").trim().slice(0, 120), clock: "epoch-ms", browser: w.engineUserAgent.match(/(?:Edg|Chrome)\/[\d.]+/)?.[0] ?? "", identity: w.identity.name, identityId: w.identity.id, size: { width: 0, height: 0, dpr: 1 }, startedAt: at, tabs: [], pauses: [], steps: [], notes: [] };
    const live: Live = this.live = { rec, w, tabs: new Map(), front, byUser: false, lang: /^zh/i.test(String(p.lang ?? "")) ? "zh" : "en", count: 0, notes: 0, open: null, ids: new Map(), skip: null, cutting: new Set(), mic: false, talk: null, notice: null, offer: null, trying: null, timer: setInterval(() => { for (const t of this.live?.tabs.values() ?? []) void t.frames.mend(); void this.show(); }, SHOWN_MS / 10), writing: null, turn: Promise.resolve(), ended: false };
    live.timer.unref?.();
    // From here on the window is his alone.
    control.keep(w.id, true);
    try {
      fs.mkdirSync(this.folder(rec.id), { recursive: true, mode: 0o700 });
      this.write(rec);
      const first = this.follow(front, "before");
      await first.ready;
      if (!first.shown) throw fail("NOT_SHOWN", "this page cannot show that it is recorded; open a web page first");
      this.keyOf(first);
      const size = await first.frames.run<Recording["size"]>(first.frames.top!, "({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio })").catch(() => null);
      if (size) rec.size = size;
      for (const id of w.tabs.keys()) if (id !== front) this.follow(id, "before");
    } catch (error) { await this.end("not begun"); fs.rmSync(this.folder(rec.id), { recursive: true, force: true }); throw error; }
    this.note("record.start", {});
    this.told();
    return this.status();
  }

  /** `why` when it was not he who ended it. */
  async stop(why?: string) {
    const live = this.live;
    if (!live) throw fail("NOT_RECORDING", "nothing is recorded now");
    // What the last step did is looked at once more.
    await Promise.race([this.settle(live), new Promise(r => setTimeout(r, 1500))]);
    await this.end(why);
    this.write(live.rec);
    this.note("record.stop", { steps: live.rec.steps.length, ...(why ? { why } : {}) }, live);
    return { id: live.rec.id, steps: live.rec.steps.length };
  }
  private async settle(live: Live) {
    if (live.talk) this.known = await this.look(live);
    const tab = live.open?.tab;
    if (tab) await Promise.all([...tab.frames.all.values()].map(async f => { const n = await tab.frames.track<{ marks: Mark[]; secret: boolean }>(f, "now").catch(() => null); if (n) tab.marks.set(f.id, n); }));
    this.close(live);
  }
  private async end(why?: string) {
    const live = this.live;
    if (!live || live.ended) return;
    live.ended = true;
    clearInterval(live.timer);
    if (live.writing) clearTimeout(live.writing);
    this.close(live);
    this.pausedFor(live, null);
    live.rec.endedAt = Date.now();
    if (why) live.rec.ended = why;
    this.live = null;
    this.late = { rec: live.rec, until: Date.now() + LATE_MS };
    this.listens(live);
    control.keep(live.w.id, false);
    const tabs = [...live.tabs.values()];
    await Promise.all(tabs.map(t => this.quiet(t)));
    // Nothing is recorded any more; only the last pictures are still cut, by a page that may be busy with what he pressed.
    let late: NodeJS.Timeout | undefined;
    await Promise.race([Promise.all(live.cutting), new Promise(r => { late = setTimeout(r, why ? 2500 : 10_000); })]);
    clearTimeout(late);
    for (const s of live.rec.steps) if (!s.picture) s.noPicture ??= "none";
    await Promise.all(tabs.map(t => t.frames.close()));
    this.told();
  }
  private async quiet(t: Tab) {
    await Promise.all([...t.frames.all.values()].map(f => t.frames.run(f, `__pkmTrack.record(false), globalThis.__pkmBar?.hide()`, 1500).catch(() => undefined)));
  }
  private async leave(t: Tab) { await this.quiet(t); await t.frames.close(); }
  /** The window, or this version of the plugin, is going. */
  async gone(w: BrowserWindow | null, why: string) { if (this.live && (!w || this.live.w === w)) await this.stop(why).catch(() => undefined); }

  // ---- his buttons, and the same said aloud ---------------------------------------------------------------------------------

  private running() { if (!this.live) throw fail("NOT_RECORDING", "nothing is recorded now"); return this.live; }
  async pause() { const l = this.running(); if (!l.byUser) { l.byUser = true; this.close(l); await this.switch(); } return this.status(); }
  async resume() { const l = this.running(); if (l.byUser) { l.byUser = false; await this.switch(); } return this.status(); }
  /** The microphone on or off, by his click only. Off until then; off while nothing is recorded. */
  async mic(on?: unknown) {
    const l = this.running();
    l.mic = typeof on === "boolean" ? on : !l.mic;
    l.notice = null; l.offer = null; l.then = undefined; l.trying?.end(); await l.trying?.closed; l.trying = null;
    this.listens(l);
    await this.show();
    this.told();
    return this.status();
  }
  /** His answer to "another computer of yours would listen": asked once, Voice keeps the yes. */
  async there(yes?: unknown) {
    const l = this.running(), offer = l.offer;
    l.offer = null; if (yes !== true) l.then = undefined;
    if (offer && yes === true) {
      this.askedAt = Date.now();
      try { await listenAt(this.host.ctx(), offer); if (l.then === "test") { l.then = undefined; this.askedAt = 0; return await this.test(); } l.mic = true; this.listens(l); } catch { l.notice = { why: "gone", until: Date.now() + 9000 }; }
      this.askedAt = 0;
    }
    await this.show();
    this.told();
    return this.status();
  }
  /** "Test the microphone": what he says is not written into the recording, and its sound is not kept. */
  async test(what: unknown = "start") {
    const l = this.running(), was = l.trying;
    if (what === "windows") { this.host.privacy?.(); return this.status(); }
    if (what === "next" && was && was.microphones.names.length > 1) { const { names, now } = was.microphones; this.choose(l, names[(names.indexOf(now) + 1) % names.length]); }
    was?.end();
    l.trying = null; l.notice = null; l.offer = null;
    if (what !== "end") {
      l.mic = false; this.listens(l);
      const t: Trying = l.trying = new Trying(this.host.ctx(), this.host.microphone(l.w), this.chosen(l), () => {
        if (this.live !== l || l.trying !== t) return;
        if (t.offer) { l.offer = t.offer; l.then = "test"; l.trying = null; }
        this.speaks(l);
      });
      void (was?.closed ?? Promise.resolve()).then(() => l.trying === t ? t.start() : undefined).catch(() => undefined);
    }
    await this.show();
    this.told();
    return this.status();
  }
  /** Of this browser, by its name. Empty: the usual one. */
  private chosen(l: Live) { try { return String(JSON.parse(fs.readFileSync(path.join(this.host.folder(l.w.identity.id), "microphone.json"), "utf8")).name ?? ""); } catch { return ""; } }
  private choose(l: Live, name: string) { try { fs.writeFileSync(path.join(this.host.folder(l.w.identity.id), "microphone.json"), JSON.stringify({ name }), { mode: 0o600 }); } catch { /* the usual one the next time */ } }
  private askedAt = 0;
  /** He clicked yes just now: Voice asks before it believes that. */
  asked() { return Date.now() - this.askedAt < 10_000 || this.live?.trying?.state === "saying"; }
  /** Whether it listens now (for Voice, which hears only what he asked for). */
  hears() { return !!this.live?.talk || this.understood.size > 0; }
  /**
   * What stands on the page he works on now, and what the steps of the last seconds are called: Voice asks for it with each sentence, to know "Jobs" when it
   * sounded like "jokes". Out of the page and into this one answer; it is kept nowhere, only the last answer in memory until his last sentence is understood.
   */
  async names(): Promise<string[]> {
    const l = this.live;
    if (l?.talk) this.known = await this.look(l);
    return this.hears() ? this.known : [];
  }
  private known: string[] = [];
  private async look(l: Live): Promise<string[]> {
    const tab = l.tabs.get(l.front), since = Date.now() - 10_000, near = l.rec.steps.filter(s => s.to > since).flatMap(s => [s.target?.name, s.target?.near]);
    const seen = tab ? await Promise.all([...tab.frames.all.values()].map(f => Promise.race([tab.frames.track<string[]>(f, "names").catch(() => []), new Promise<string[]>(r => setTimeout(() => r([]), 400).unref())]))) : [];
    return [...new Set([...near, ...seen.flat()].filter((n): n is string => !!n))].slice(0, 600);
  }
  private listens(live: Live) {
    if (live.trying && (live.ended || this.why(live))) { live.trying.end(); live.trying = null; }
    const should = live.mic && !live.ended && !this.why(live);
    if (!should) { const t = live.talk; live.talk = null; if (t) { t.off(Math.min(Date.now(), live.rec.pauses.at(-1)?.to === undefined ? live.rec.pauses.at(-1)?.from ?? Infinity : Infinity)); this.last(t); } return; }
    if (live.talk) return;
    const talk: Talk = live.talk = new Talk(this.host.ctx(), this.host.microphone(live.w), {
      heard: h => this.heard(live, h), changed: () => { if (this.live === live && live.talk === talk) this.speaks(live); },
      deaf: why => { if (live.talk !== talk) return; live.talk = null; live.mic = false; live.offer = talk.offer; if (!talk.offer) live.notice = { why, until: Date.now() + 9000 }; if (this.live === live) { void this.show(); this.told(); setTimeout(() => { if (this.live === live) void this.show(); }, 9100).unref?.(); } },
    }, this.chosen(live));
    void talk.start().catch(() => undefined);
  }
  /** What was said last is still being understood. */
  private readonly understood = new Set<Promise<void>>();
  private last(t: Talk) { const p: Promise<void> = t.done.finally(() => { this.understood.delete(p); if (!this.hears()) { this.known = []; this.compared.clear(); } this.told(); }); this.understood.add(p); }
  private showing: NodeJS.Timeout | null = null;
  private speaks(live: Live) { this.showing ??= setTimeout(() => { this.showing = null; if (this.live === live) void this.show(); }, 200); }
  private heard(live: Live, h: Heard) {
    const what = this.live === live ? command(h.heard ?? h.text) : null;
    if (what) { void ({ pause: () => this.pause(), undo: () => this.undo(), drop: () => this.drop(h.from), stop: () => this.stop() })[what]().catch(() => undefined); return; }
    try { this.addNote({ recording: live.rec.id, ...h }); this.beside(live.rec); } catch { /* the recording is over for long */ }
  }
  /** What he did within ten seconds of a sentence says what he may have said: "jocks" beside a click on Jobs. Tried again when a step comes after it. */
  private beside(rec: Recording) {
    for (const n of rec.notes.slice(-6)) {
      const done = [...new Set(rec.steps.filter(s => s.from < n.to + BESIDE_MS && s.to > n.from - BESIDE_MS).map(s => s.target?.name ?? "").filter(Boolean))], key = JSON.stringify([rec.id, n.id, done]), said = n.text;
      if (n.own || !done.length || this.compared.has(key)) continue;
      this.compared.add(key);
      const p: Promise<void> = putRight(this.host.ctx(), said, done, this.known).then(r => { if (r && n.text === said && !n.own && rec.notes.includes(n) && fixedAgain(n, r.text, r.fixed)) this.keep(rec); }).finally(() => { this.comparing.delete(p); this.told(); });
      this.comparing.add(p);
    }
  }
  private readonly compared = new Set<string>();
  private readonly comparing = new Set<Promise<void>>();
  /** The last step out of the recording. The page stays as it is. */
  async undo() { const l = this.running(), s = l.rec.steps.at(-1); if (s) this.remove(l.rec, s.id); await this.show(); this.told(); return { ...this.status(), removed: s?.id ?? null }; }
  /** "Not this one": the step nearest to when it was said; if there is none yet, the one that comes right after. */
  async drop(at = Date.now()) {
    const l = this.running(), s = stepAt(l.rec.steps, at);
    if (s) this.remove(l.rec, s.id); else l.skip = at;
    await this.show();
    this.told();
    return { ...this.status(), removed: s?.id ?? null };
  }

  status() {
    const l = this.live;
    // `writing`: the recording that still gets what was said at its end.
    if (!l) return { recording: null, writing: (this.understood.size || this.comparing.size) && this.late ? this.late.rec.id : null, now: Date.now(), clock: "epoch-ms" as const };
    const s = l.rec.steps.at(-1), why = this.why(l);
    return { recording: { id: l.rec.id, window: l.w.id, title: l.rec.title, state: why ? "paused" as const : "recording" as const, ...(why ? { why } : {}), startedAt: l.rec.startedAt, steps: l.rec.steps.length, notes: l.rec.notes.length, mic: l.talk?.state === "on" ? "on" as const : l.talk ? "starting" as const : "off" as const, ...(l.notice && l.notice.until > Date.now() ? { deaf: l.notice.why } : {}), ...(l.offer ? { offer: l.offer } : {}), ...(l.trying ? { trying: { state: l.trying.state, words: l.trying.words, microphones: l.trying.microphones, ...(l.trying.result ? { result: l.trying.result } : {}) } } : {}), ...(l.talk?.place ? { place: l.talk.place } : {}), ...(l.talk?.silent ? { silent: l.talk.silent } : {}),
      ...(s ? { last: { id: s.id, from: s.from, to: s.to, what: s.do.tool === "act" ? s.do.action.type : s.do.tool, name: s.target?.name ?? "" } } : {}) }, now: Date.now(), clock: "epoch-ms" as const };
  }

  // ---- what he says ---------------------------------------------------------------------------------------------------------

  /** A sentence, with when it was said. Also a moment after the end: to understand it takes time. */
  addNote(p: { recording?: unknown; from?: unknown; to?: unknown; text?: unknown; heard?: unknown; fixed?: unknown }) {
    const rec = this.live?.rec ?? (this.late && this.late.until > Date.now() ? this.late.rec : null), from = Number(p.from), to = Number(p.to), text = String(p.text ?? "").replace(/\s+/g, " ").trim().slice(0, 2000);
    if (!rec || p.recording !== undefined && p.recording !== rec.id) throw fail("NOT_RECORDING", "this is not recorded now");
    if (!text || !(from > 0) || !(to >= from)) throw fail("INVALID_ARGUMENT", "from, to (milliseconds since 1970) and text are needed");
    // Said before, after, or while nothing was to be recorded: perhaps a password read aloud.
    if (from < rec.startedAt - NEAR_MS || rec.endedAt && from > rec.endedAt || rec.pauses.some(x => from < (x.to ?? Infinity) && to > x.from)) return { kept: false as const };
    const fixed = fixedIn(text, p.heard, p.fixed), note: Note = { id: `n${1 + Math.max(0, ...rec.notes.map(n => Number(n.id.slice(1))))}`, from, to, text, ...(fixed.length ? { fixed } : {}) };
    if (rec.notes.length < 2000) rec.notes.push(note);
    rec.notes.sort((a, b) => a.from - b.from);
    join(rec.notes, rec.steps);
    this.keep(rec);
    this.told();
    return { kept: true as const, id: note.id, step: note.step ?? null };
  }
  /** He says where a sentence belongs, or what it is, or that it goes. */
  setNote(id: unknown, note: unknown, p: { step?: unknown; text?: unknown; remove?: unknown; heard?: unknown }) {
    return this.edit(id, rec => {
      const n = rec.notes.find(x => x.id === note);
      if (!n) throw fail("NOT_FOUND", "no such sentence");
      if (p.remove === true) { rec.notes = rec.notes.filter(x => x !== n); return; }
      // The word as it was heard, instead of the name.
      const back = p.heard === undefined ? null : n.fixed?.find(f => f.at === p.heard);
      if (p.heard !== undefined && !back) throw fail("NOT_FOUND", "no such word");
      if (back) { n.own = true; n.text = n.text.slice(0, back.at) + back.was + n.text.slice(back.at + back.now.length); n.fixed = n.fixed!.filter(f => f !== back).map(f => f.at > back.at ? { ...f, at: f.at + back.was.length - back.now.length } : f); }
      if (typeof p.text === "string" && p.text.trim() && p.text.trim() !== n.text) { n.text = p.text.trim().slice(0, 2000); n.own = true; delete n.fixed; }
      if (!n.fixed?.length) delete n.fixed;
      if (p.step === null) { n.chosen = true; delete n.step; }
      else if (p.step !== undefined) { if (!rec.steps.some(s => s.id === p.step)) throw fail("NOT_FOUND", "no such step"); n.chosen = true; n.step = String(p.step); }
    });
  }

  // ---- tabs and frames ------------------------------------------------------------------------------------------------------

  private follow(id: string, opened: Tab["opened"]): Tab {
    const live = this.live!, old = live.tabs.get(id);
    if (old) return old;
    const frames = new Frames(live.w, id, BAR), t: Tab = { id, key: null, frames, kinds: new Map(), marks: new Map(), shots: [], asked: 0, opens: 0, since: Date.now(), page: Date.now(), opened, index: -1, shown: false, his: false, ready: Promise.resolve() };
    live.tabs.set(id, t);
    frames.onSay = (f, payload) => { if (this.live === live && live.tabs.get(id) === t) this.said(live, t, f, payload); };
    frames.onFrame = f => { t.kinds.delete(f.id); t.marks.delete(f.id); if (f.id === id) void this.bar(live, t).then(() => { for (const x of frames.all.values()) void this.listen(live, t, x); }); else void this.listen(live, t, f); };
    frames.onEvent = e => { if (this.live === live) this.event(live, t, e); };
    t.ready = frames.open().then(async () => {
      await this.bar(live, t);
      await Promise.all([...frames.all.values()].map(f => this.listen(live, t, f)));
      await frames.send("Page.startScreencast", { format: "jpeg", quality: 55, maxWidth: EDGE, maxHeight: EDGE, everyNthFrame: 1 }).catch(() => undefined);
      void this.placed(t);
    });
    t.ready.catch(() => { if (live.tabs.get(id) === t) live.tabs.delete(id); });
    return t;
  }
  private address(t: Tab, url: string) { const safe = safeUrl(url); return t.his ? safe.replace(/\?[^#]*/, "").replace(/#(?!!?\/).*|(#[^?]*)\?.*/, "$1") : safe; }
  private keyOf(t: Tab): string {
    const live = this.live!;
    if (!t.key) { t.key = `t${live.rec.tabs.length + 1}`; live.rec.tabs.push({ key: t.key, url: t.kinds.size ? "" : this.address(t, live.w.tabs.get(t.id)?.url ?? ""), opened: t.opened }); }
    return t.key;
  }
  private listen(live: Live, t: Tab, f: Frame) { return t.frames.track(f, "record", t.shown && !live.byUser && !live.ended && !control.isHidden(live.w.id, t.id)).catch(() => undefined); }
  private async placed(t: Tab) { const h = await t.frames.send<{ currentIndex: number }>("Page.getNavigationHistory").catch(() => null); const was = t.index; if (h) t.index = h.currentIndex; return h ? h.currentIndex - was : 0; }

  /** A tab came. */
  tab(w: BrowserWindow, id: string) {
    const live = this.live;
    if (!live || live.w !== w || live.tabs.has(id)) return;
    const s = live.rec.steps.at(-1), now = Date.now(), from = [...live.tabs.values()].find(t => now - t.opens < 5000), byPage = !!from && s?.do.tool === "act" && s.tab === from.key && !w.isNew(id);
    if (from) from.opens = 0;
    const t = this.follow(id, byPage ? "step" : "user");
    if (byPage && s && !s.opens) s.opens = this.keyOf(t);
    else if (!byPage && !live.byUser) this.add(live, t, { from: now, to: now, do: { tool: "tab", action: "new" } }, [], false);
    void t.ready.then(() => this.show()).catch(() => undefined);
  }
  /** Tabs went, or another one is in front. */
  tabs(w: BrowserWindow) {
    const live = this.live;
    if (!live || live.w !== w) return;
    for (const [id, t] of live.tabs) if (!w.tabs.has(id)) {
      const s = live.rec.steps.at(-1), now = Date.now();
      // A page that closes itself was asked to by what he did in it.
      if (t.key && !live.byUser && ![...t.kinds.values()].includes("pkm") && !(s && s.tab === t.key && now - s.to < 1500)) this.add(live, t, { from: now, to: now, do: { tool: "tab", action: "close" } }, [], false);
      live.tabs.delete(id);
      void t.frames.close();
    }
    const front = w.activeTarget;
    if (front && live.tabs.has(front) && front !== live.front) { live.front = front; this.pausedFor(live, this.why(live)); this.listens(live); }
  }
  /** He hides a tab from agents, or shows it again: hidden, nothing of it is recorded. */
  async hidden(w: BrowserWindow) { if (this.live?.w === w) await this.switch(); }

  /** PKM's own page in front is no pause: what he says there still belongs to his steps. */
  private why(live: Live): Why | null { const why = this.whyIn(live, live.tabs.get(live.front)); return why === "pkm" ? null : why; }
  private whyIn(live: Live, t: Tab | undefined): Why | "pkm" | null {
    if (live.byUser) return "you";
    if (!t) return null;
    if (control.isHidden(live.w.id, t.id)) return "hidden";
    for (const [f, kind] of t.kinds) if (t.frames.all.has(f)) return kind;
    return null;
  }
  private pausedFor(live: Live, why: Why | null) {
    const open = live.rec.pauses.at(-1), now = Date.now();
    if (open && open.to === undefined) { if (open.why === why) return; open.to = now; }
    if (why) live.rec.pauses.push({ from: now, why } satisfies Pause);
  }
  private async switch() {
    const live = this.live;
    if (!live) return;
    this.pausedFor(live, this.why(live));
    this.listens(live);
    await this.show();
    await Promise.all([...live.tabs.values()].flatMap(t => [...t.frames.all.values()].map(f => this.listen(live, t, f))));
    this.keep(live.rec);
    this.told();
  }

  /** Something else is in the page now: the bar may have to step aside. */
  private soon(live: Live, t: Tab) { t.moves ??= setTimeout(() => { t.moves = null; if (this.live === live) { void this.bar(live, t); void t.frames.mend(); } }, 150); }
  private async show() { const live = this.live; if (live) await Promise.all([...live.tabs.values()].map(t => this.bar(live, t))); }
  private async bar(live: Live, t: Tab) {
    const top = t.frames.top, L = WORDS[live.lang];
    if (!top || live.ended) return;
    const why = this.whyIn(live, t), n = live.rec.steps.length, s = live.rec.steps.at(-1), name = s ? s.target?.name || s.target?.near || (s.do.tool === "navigate" ? s.do.url ?? "" : "") : "", button = (what: "pause" | "resume" | "undo" | "stop") => ({ do: what, text: L[what][0], title: L[what][1] }), hears = live.talk?.state === "on", words = live.talk?.words ?? "";
    const say = (x: Both) => live.lang === "zh" ? x["zh-hans"] : x.en, place = live.talk?.place, silent = live.talk?.silent;
    if (live.offer && !why) {
      const { text, lines } = live.offer, more = lines.map(say).join("\n");
      const r = await t.frames.run<{ seen: boolean } | null>(top, `(${BAR})?.show(${JSON.stringify({ state: "recording", words: "", more: `${say(text)}\n${more}`, asks: true, buttons: [{ do: "there", text: L.use, title: more, on: true }, { do: "alone", text: L.no, title: more }, button("stop")], until: Date.now() + SHOWN_MS, taken: await this.taken(t) } satisfies BarState)}) ?? null`).catch(() => null);
      if (!!r !== t.shown) { t.shown = !!r; await Promise.all([...t.frames.all.values()].map(f => this.listen(live, t, f))); }
      return;
    }
    if (live.trying && !why) {
      const x = live.trying, v = x.result, { names, now } = x.microphones, other = names.length > 1 ? [{ do: "next", text: L.other(names.indexOf(now) + 1, names.length), title: now }] : [];
      const text = x.state === "saying" ? x.words ? `“${x.words}”` : x.soon ? L.soon(x.soon) : x.say ? L.sayIt(say(x.say)) : L.starting : v ? `${v.ok ? "✓" : "✗"} ${v.text ? say(v.text) : L.deaf[v.deaf ?? "failed"]}` : L.starting;
      const next: BarState = { state: "recording", words: "", more: text, asks: true, ...(x.state === "saying" ? { level: x.level } : {}), until: Date.now() + SHOWN_MS, taken: await this.taken(t),
        buttons: x.state === "saying" ? [...other, { do: "end", text: L.no_, title: L.test[1] }] : [...(v?.ok ? [{ do: "mic", text: L.talk, title: L.micOff[1], on: true }] : [{ do: "test", text: L.again, title: L.test[1], on: true }]), ...other, ...(this.host.privacy && (v?.deaf === "denied" || v?.broken === "microphone") ? [{ do: "windows", text: L.windows[0], title: L.windows[1] }] : []), { do: "end", text: L.done, title: "" }] };
      const r = await t.frames.run<{ seen: boolean } | null>(top, `(${BAR})?.show(${JSON.stringify(next)}) ?? null`).catch(() => null);
      if (!!r !== t.shown) { t.shown = !!r; await Promise.all([...t.frames.all.values()].map(f => this.listen(live, t, f))); }
      return;
    }
    const sign = place ? place.at === "server" ? ` → ${place.name}` : place.at === "nowhere" ? ` · ${place.name} ${L.away}` : ` → ${say({ en: "this computer", "zh-hans": "这台电脑" })}` : "", about = place ? [...place.lines.map(say), place.ms ? L.last((place.ms / 1000).toFixed(1)) : ""].filter(Boolean).join("\n") : "";
    const mic = hears ? { do: "mic", text: `${L.micOn[0]}${sign}`, title: about ? `${L.micOn[1]}\n${about}` : L.micOn[1], on: true } : { do: "mic", text: L.micOff[0], title: L.micOff[1] }, notice = live.notice && live.notice.until > Date.now() ? L.deaf[live.notice.why] : live.talk?.state === "starting" ? L.starting : words ? `“${words.length > 34 ? `…${words.slice(/[\u3400-\u9fff]/.test(words) ? -17 : -33)}` : words}”` : live.talk?.soon ? L.soon(live.talk.soon) : silent ? say(silent) : "";
    const state: BarState = { state: why ? "paused" : "recording", words: why ? L[why] : L.recording, more: notice ? notice : why && why !== "you" ? "" : s ? (s.weak ? L.weak(n) : L.step(n, name.length > 40 ? `${name.slice(0, 39)}…` : name)) : why ? "" : L.none,
      buttons: [mic, ...(!hears && !live.talk && !why ? [{ do: "test", text: L.test[0], title: L.test[1] }] : []), ...(why === "you" ? [button("resume")] : [button("pause")]), ...(n ? [button("undo")] : []), button("stop")], until: Date.now() + SHOWN_MS, taken: await this.taken(t), ...(live.talk ? { wide: true } : {}) };
    const r = await t.frames.run<{ seen: boolean } | null>(top, `(${BAR})?.show(${JSON.stringify(state)}) ?? null`).catch(() => null);
    const shown = !!r;
    if (shown !== t.shown) { t.shown = shown; await Promise.all([...t.frames.all.values()].map(f => this.listen(live, t, f))); }
  }

  /** Places of the bar that would cover something to press in a frame. */
  private async taken(t: Tab): Promise<number[]> {
    const kids = [...t.frames.all.values()].filter(f => f.parent);
    if (!t.frames.top || !kids.length) return [];
    const spots = await t.frames.run<number[][] | undefined>(t.frames.top, "globalThis.__pkmBar?.spots()").catch(() => undefined), out = new Set<number>();
    if (spots?.length && spots[0][2]) await Promise.all(kids.map(async f => { const at = await t.frames.corner(f); if (at) (await t.frames.track<boolean[]>(f, "takes", spots.map(([x, y, w, h]) => [x - at.x, y - at.y, w, h]))).forEach((yes, i) => { if (yes) out.add(i); }); }).map(p => p.catch(() => undefined)));
    return [...out];
  }

  // ---- what happens ---------------------------------------------------------------------------------------------------------

  private said(live: Live, t: Tab, f: Frame, payload: string) {
    let m: Told | { t: "bar"; do: string };
    try { m = JSON.parse(payload); } catch { return; }
    if (m.t === "bar") {
      if (f.id !== t.id) return;
      const what = { pause: () => this.pause(), resume: () => this.resume(), undo: () => this.undo(), stop: () => this.stop(), mic: () => this.mic(), there: () => this.there(true), alone: () => this.there(false), test: () => this.test(), next: () => this.test("next"), end: () => this.test("end"), windows: () => this.test("windows") }[m.do];
      void what?.().catch(() => undefined);
      return;
    }
    if (m.t === "kind") {
      if (m.kind) { t.kinds.set(f.id, m.kind); if (m.kind !== "pkm") t.his = true; else for (const s of live.rec.steps.filter(s => s.tab === t.key && s.from >= t.page - 1500)) this.remove(live.rec, s.id); } else t.kinds.delete(f.id);
      this.pausedFor(live, this.why(live));
      this.listens(live);
      void this.bar(live, t);
      return;
    }
    if (m.t === "marks") { t.marks.set(f.id, { marks: m.marks, secret: m.secret }); if (f.parent) this.soon(live, t); return; }
    if (this.whyIn(live, t)) return;
    const id = m.t === "user" ? "" : `${f.id} ${m.id}`;
    if (m.t === "more") {
      const s = live.rec.steps.find(s => s.id === live.ids.get(id));
      if (!s) return;
      s.to = Math.max(s.to, m.to);
      if (m.do) s.do = m.do;
      this.keep(live.rec);
      return;
    }
    if (m.t !== "step") return;
    if (live.front !== t.id) live.front = t.id;
    if (m.drop) { const s = live.ids.get(`${f.id} ${m.drop}`); if (s && live.rec.steps.at(-1)?.id === s) this.remove(live.rec, s); }
    t.marks.set(f.id, { marks: m.marks, secret: m.secret });
    const step = this.add(live, t, { from: m.from, to: m.to, do: m.do, ...(f.name.length ? { frame: f.name } : {}), ...(m.target ? { target: m.target } : {}), ...(m.makes ? { makes: m.makes } : {}), ...(m.risk ? { risk: m.risk } : {}), ...(m.weak ? { weak: m.weak } : {}) }, [...t.marks].flatMap(([id, x]) => t.frames.all.has(id) ? x.marks : []), [...t.marks.values()].some(x => x.secret));
    if (m.do.tool === "act" && m.do.action.type === "type" && m.do.action.secret) t.his = true;
    if (step) { live.ids.set(id, step.id); this.picture(live, t, f, step, m.box, m.view); }
  }

  private add(live: Live, t: Tab, s: Omit<Step, "id" | "tab">, before: Mark[], secret: boolean): Step | null {
    this.close(live);
    if (live.skip !== null && s.from >= live.skip - NEAR_MS && s.from <= live.skip + NEAR_MS) { live.skip = null; return null; }
    if (live.rec.steps.length >= MOST_STEPS) return null;
    const step: Step = { id: `s${++live.count}`, tab: this.keyOf(t), ...s, to: Math.max(s.from, s.to), ...(secret ? { noPicture: "secret" as const } : {}) };
    live.rec.steps.push(step);
    // In order of when they happened: what a frame says may come a little later than another's.
    live.rec.steps.sort((a, b) => a.from - b.from);
    live.open = { step, tab: t, before, url: live.w.tabs.get(t.id)?.url ?? "" };
    join(live.rec.notes, live.rec.steps);
    if (live.mic) this.beside(live.rec);
    this.keep(live.rec);
    void this.show();
    void t.frames.mend();
    this.told();
    return step;
  }
  /** The next one begins: what the last one changed is known now. */
  private close(live: Live) {
    const o = live.open;
    live.open = null;
    if (!o || !live.rec.steps.includes(o.step)) return;
    const to = o.step.opens ? [...live.tabs.values()].find(t => t.key === o.step.opens) ?? o.tab : o.tab, info = live.w.tabs.get(to.id);
    if (![null, "you"].includes(this.whyIn(live, to))) return;
    const now = [...to.marks].flatMap(([id, x]) => to.frames.all.has(id) ? x.marks : []), marks = changed(o.before, now), gone = to === o.tab ? changed(now, o.before, 40).filter(m => m.kind === "dialog").slice(0, 2) : [], url = info && info.url !== o.url ? this.address(to, info.url) : "", title = info && !/^(https?:|about:)/.test(info.title) && !info.url.includes(info.title) ? info.title.slice(0, 160) : "";
    if (marks.length || gone.length || url) o.step.after = { ...(url ? { url, ...(title ? { title } : {}) } : {}), marks, ...(gone.length ? { gone } : {}) };
  }

  private event(live: Live, t: Tab, e: { method: string; params: any; sessionId?: string }) {
    const p = e.params;
    if (e.method === "Page.windowOpen" || e.method === "Page.frameRequestedNavigation" && p.disposition && p.disposition !== "currentTab") { t.opens = Date.now(); return; }
    if (e.sessionId !== t.frames.session) return;
    if (e.method === "Page.screencastFrame") {
      t.shots.push({ data: p.data, at: Math.round((p.metadata?.timestamp ?? Date.now() / 1000) * 1000) });
      if (t.shots.length > 4) t.shots.shift();
      setTimeout(() => void t.frames.send("Page.screencastFrameAck", { sessionId: p.sessionId }).catch(() => undefined), SHOT_MS).unref?.();
      return;
    }
    if (p?.frameId !== t.id && p?.frame?.id !== t.id) return;
    switch (e.method) {
      case "Page.frameRequestedNavigation": t.asked = Date.now(); break;
      case "Page.frameStartedNavigating": {
        const past = String(p.navigationType).startsWith("history"), s = live.rec.steps.at(-1), now = Date.now(), url = safeUrl(String(p.url ?? ""));
        const byPage = now - t.asked < 10_000 || t.opened === "step" && now - t.since < 4000 || past && s?.tab === t.key && now - s!.to < 1500 || p.navigationType === "sameDocument";
        t.asked = 0;
        if (byPage || live.byUser || !/^https?:/.test(url) || control.isHidden(live.w.id, t.id)) break;
        // He opened it himself: an address, a bookmark, back, again. From here on the address is his own again.
        t.his = false;
        const step = this.add(live, t, { from: now, to: now, do: past ? { tool: "navigate", action: "back" } : p.navigationType === "reload" ? { tool: "navigate", action: "reload" } : { tool: "navigate", url } }, [], false);
        if (past && step) setTimeout(() => void this.placed(t).then(by => { if (by > 0) step.do = { tool: "navigate", action: "forward" }; }), 400).unref?.();
        break;
      }
      case "Page.frameNavigated": t.page = Date.now(); t.shots = []; setTimeout(() => void this.placed(t), 600).unref?.(); break;
    }
  }
  download(w: BrowserWindow, d: Download, frame: string | null) {
    const live = this.live, s = live?.w === w ? live.rec.steps.at(-1) : null;
    if (!live || !s || frame === null || live.byUser || Date.now() - s.to > 15_000) return;
    s.download = String(d.suggestedFilename).slice(0, 200);
    this.keep(live.rec);
  }

  /**
   * What he pressed and what stands around it, right before: from what the browser showed anyway, so nothing flickers. The rest of the page is cut off
   * before it is written anywhere.
   */
  private picture(live: Live, t: Tab, f: Frame, step: Step, box?: [number, number, number, number], own?: [number, number]) {
    if (step.noPicture) return;
    const shot = t.shots.filter(s => s.at <= step.from + 30).at(-1) ?? t.shots[0], none = () => { step.noPicture = "none"; };
    if (!shot || !box) return none();
    const file = `${step.id}.jpg`, work = (async () => {
      const top = t.frames.top!, [at, view] = f === top || !f.parent ? [{ x: 0, y: 0 }, own!] : await Promise.all([t.frames.corner(f), t.frames.run<[number, number]>(top, "[innerWidth, innerHeight]")]);
      if (!at || !view) return none();
      const b = [(at.x + box[0]) / view[0], (at.y + box[1]) / view[1], box[2] / view[0], box[3] / view[1]], span = (from: number, size: number, least: number) => { const w = Math.min(1, Math.max(least, size + .12)), a = Math.min(1 - w, Math.max(0, from + size / 2 - w / 2)); return [a, w]; };
      const [x, w] = span(b[0], b[2], .5), [y, h] = span(b[1], b[3], .35);
      // The page he goes to can be loading just now: any of its documents can cut.
      for (let n = 0; n < 12; n++) {
        const cut = await t.frames.run<string>(t.frames.top!, `(${around.toString()})(${JSON.stringify(shot.data)}, ${JSON.stringify([x, y, w, h])})`, 3000).catch(() => null);
        if (!cut) { await new Promise(r => setTimeout(r, 250)); continue; }
        if (!live.rec.steps.includes(step)) return;
        fs.writeFileSync(path.join(this.folder(live.rec.id), file), Buffer.from(cut, "base64"), { mode: 0o600 });
        delete step.noPicture;
        step.picture = { file, box: [(b[0] - x) / w, (b[1] - y) / h, b[2] / w, b[3] / h].map(v => Math.round(v * 1000) / 1000) as [number, number, number, number] };
        return;
      }
      none();
    })().catch(none).finally(() => { live.cutting.delete(work); this.keep(live.rec); });
    live.cutting.add(work);
  }

  // ---- kept -----------------------------------------------------------------------------------------------------------------

  private remove(rec: Recording, id: string) {
    const s = rec.steps.find(x => x.id === id);
    if (!s) return;
    rec.steps = rec.steps.filter(x => x !== s);
    if (s.picture) fs.rmSync(path.join(this.folder(rec.id), s.picture.file), { force: true });
    if (this.live?.open?.step === s) this.live.open = null;
    join(rec.notes, rec.steps);
    this.keep(rec);
  }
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
  private edit(id: unknown, fn: (rec: Recording) => void): Derived { const rec = this.read(id); if (rec.recipe) rec.recipe.old = true; fn(rec); this.keep(rec); return derive(rec); }

  list() {
    const ids = this.roots.flatMap(r => { try { return fs.readdirSync(r); } catch { return []; } });
    return ids.flatMap(id => { try { const r = this.read(id); return [{ id: r.id, title: r.title, identity: r.identity, identityId: r.identityId, startedAt: r.startedAt, endedAt: r.endedAt ?? null, steps: r.steps.length, site: r.tabs[0]?.url ? new URL(r.tabs[0].url).host : "" }]; } catch { return []; } }).sort((a, b) => b.startedAt - a.startedAt);
  }
  get(id: unknown): Derived { return derive(this.read(id)); }
  picturesOf(id: unknown, step: unknown): Buffer | null { const s = this.read(id).steps.find(x => x.id === step); return s?.picture ? fs.readFileSync(path.join(this.folder(id), path.basename(s.picture.file))) : null; }
  removeStep(id: unknown, step: unknown) { return this.edit(id, rec => { this.remove(rec, String(step)); delete rec.tried; }); }
  rename(id: unknown, title: unknown) { return this.edit(id, rec => { rec.title = String(title ?? "").replace(/\s+/g, " ").trim().slice(0, 120); }); }
  delete(id: unknown) {
    if (this.live?.rec.id === id) throw fail("RECORDING", "end the recording first");
    fs.rmSync(this.folder(id), { recursive: true, force: true });
    if (this.late?.rec.id === id) this.late = null;
    return { deleted: true };
  }
  /** What a value is called, and whether it is different each time. */
  input(id: unknown, was: unknown, p: { name?: unknown; ask?: unknown; value?: unknown }) {
    return this.edit(id, rec => {
      if (!derive(rec).params.some(x => x.was === was)) throw fail("NOT_FOUND", "no such value");
      const inputs = rec.inputs ??= {}, one = inputs[String(was)] ??= {};
      if (typeof p.name === "string") { if (p.name.trim()) one.name = p.name.replace(/\s+/g, " ").trim().slice(0, 60); else delete one.name; }
      if (typeof p.ask === "boolean") one.ask = p.ask;
      if (typeof p.value === "string") { if (p.value.trim()) one.value = p.value.slice(0, 4000); else delete one.value; }
      delete rec.tried;
    });
  }
  /** Another address in a step that opens one. (Words and choices are values: `input`, so that they are the same wherever they stand.) */
  change(id: unknown, step: unknown, value: unknown) {
    return this.edit(id, rec => {
      const s = rec.steps.find(x => x.id === step), url = safeUrl(String(value ?? "").trim());
      if (!s) throw fail("NOT_FOUND", "no such step");
      if (s.do.tool !== "navigate" || !s.do.url) throw fail("INVALID_ARGUMENT", "this step opens no address");
      if (!/^https?:/.test(url)) throw fail("INVALID_ARGUMENT", "an address begins with https://");
      s.do.url = url; delete s.after;
      delete rec.tried;
    });
  }
  /** He writes something at a step, or at none. */
  say(id: unknown, step: unknown, text: unknown) {
    return this.edit(id, rec => {
      const s = rec.steps.find(x => x.id === step), t = String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 2000), at = s?.to ?? rec.endedAt ?? Date.now();
      if (step !== undefined && step !== null && !s) throw fail("NOT_FOUND", "no such step");
      if (!t) throw fail("INVALID_ARGUMENT", "text is needed");
      rec.notes.push({ id: `n${1 + Math.max(0, ...rec.notes.map(n => Number(n.id.slice(1))))}`, from: at, to: at, text: t, chosen: true, ...(s ? { step: s.id } : {}) });
    });
  }
  /** It ran to its end; with other values, that is what counts. */
  tried(id: unknown, values: Record<string, string>) { const rec = this.read(id), d = derive(rec), changed = d.params.filter(p => p.ask && values[p.key] !== undefined && values[p.key] !== p.example).map(p => p.key); if (changed.length || !d.params.some(p => p.ask)) { rec.tried = { at: Date.now(), changed }; this.keep(rec); } }
  madeRecipe(id: unknown, name: string) { return this.edit(id, rec => { rec.recipe = { name, at: Date.now() }; }); }
  /** PKM ended in the middle of one: it is kept as far as it came. */
  sweep() { for (const { id, endedAt } of this.list()) if (endedAt === null) { const r = this.read(id); r.endedAt = r.steps.at(-1)?.to ?? r.startedAt; r.ended = "PKM ended"; this.write(r); } }

  private note(op: string, detail: unknown, live = this.live!) { this.host.audit({ actor: "user:local", op, identity: live.w.identity.id, window: live.w.id, outcome: "done", detail }); }
  private told() { const s = this.status().recording; void this.host.ctx().publish("realbrowser.record.changed", s ? { id: s.id, state: s.state, steps: s.steps } : { id: null, state: "none", steps: 0 }, { durable: false }).catch(() => undefined); }
}
