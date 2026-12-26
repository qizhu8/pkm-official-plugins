/**
 * pkm.teams on one computer. Either this computer sends (it has the OneDrive folder), or it hands its cards to another
 * computer of the user that does (`other`, over PKM's Portal). Only the way of the cards differs: which requests are sent
 * and how an answer is applied is `answers.ts` on the computer that has the request, in both cases.
 */
import { randomBytes } from "node:crypto";
import os from "node:os";
import { requestPermission, runDetached, type PluginContext } from "@pkm/sdk";
import { Answers, type Cards, type Needs, type Person } from "./answers.js";
import { cardOf } from "./card.js";
import { CARD_DAYS, flowPackage } from "./flow.js";
import { FLOW } from "./folder-helper.js";
import { answerOf, cardText, chatUrl, cloudPath, FolderError, folderCards, run, type Answered, type Place } from "./folder.js";
import { requestsOf, type Lang, type Listed, type Request } from "./requests.js";
import { emailOf, setUpTask } from "./setup-task.js";

export interface Owner extends Person { name: string; address: string; /** Their chat with the Flow bot, where the cards are. */ chat?: string }
export interface Config {
  on: boolean;
  /** This computer sends: the folder and the user's own address, as they typed it. */
  folder?: string; email?: string;
  /** The user allowed the folder and the flow's package is in it. */
  ready?: boolean;
  /** Another computer sends for this one. */
  other?: { hostId: string; alias: string };
  /** The person whose answers count, from the answer to the test card. */
  owner?: Owner;
  test?: { id: string; at: number; answeredAt?: number; /** Somebody with another address answered it: the user says who that is. */ by?: Owner };
  task?: { id: string; state: string; reason?: string };
  problem?: { reason: string; text: string };
}
/** A card this computer posts for another one, and its answer until that one took it. */
interface Relayed { host: string; at: number; answer?: { choice: string; text?: string } }
/** Nobody provides `pkm.desktop` (any more). */
const GONE = /no enabled|not enabled|no provider|not provided|not available/i;
const ENDED = ["done", "failed", "stopped", "denied"];
export class TeamsError extends Error { constructor(readonly reason: string, message: string) { super(message); } }

const MINUTE = 60_000, DAY = 86_400_000, TIMER = "look", RELAYED = "relayed:", MAX_RELAYED = 20, MAX_CARD = 28_000;
export const TOOL = "teams_relay";
/** Not sent before: what is answered at the computer at once never becomes a card. */
export const DELAY_MS = 30_000;
/** While a card is open: often at first, then every minute. The flow itself looks once a minute. */
const FAST_MS = 15_000, FAST_FOR = 30 * MINUTE, SLOW_MS = MINUTE;

export interface Options { now?: () => number; computer?: string }

export class Teams {
  readonly answers: Answers;
  readonly computer: string;
  private lang: Lang = "en";
  private looking: Promise<void> | null = null;
  private again = false;
  private ending: Promise<unknown> = Promise.resolve();
  private lastChange: number;
  private readonly now: () => number;

  constructor(readonly ctx: PluginContext, o: Options = {}) {
    this.now = o.now ?? Date.now;
    this.lastChange = this.now();
    this.computer = (o.computer ?? os.hostname()).slice(0, 40);
    const here = folderCards(ctx, () => this.place(), this.computer, () => this.lang);
    const there: Cards = {
      post: async (id, request) => { await this.ask("post", { id, card: cardText(id, request, this.computer, this.lang) }); },
      close: async id => { await this.ask("close", { id }); },
    };
    const cards = async () => (await this.config()).other ? there : here;
    const needs: Needs = { list: p => ctx.call("pkm.needs", "list", p), answer: p => ctx.call("pkm.needs", "answer", p, { deadlineMs: 65_000 }) };
    this.answers = new Answers({
      store: ctx.store, needs, delayMs: DELAY_MS, lifeMs: CARD_DAYS * DAY, lang: () => this.lang, now: this.now, log: m => ctx.log.info(m),
      owner: async () => { const c = await this.config(); return c.on ? c.owner ?? null : null; },
      cards: { post: async (id, r) => { await (await cards()).post(id, r); this.lastChange = this.now(); }, close: async (id, r, t) => (await cards()).close(id, r, t) },
    });
  }

  // ---- state ---------------------------------------------------------------------------------------------------------

  async config(): Promise<Config> { return (await this.ctx.store.get<Config>("config")).value ?? { on: false }; }
  private async set(patch: Partial<Config>): Promise<Config> {
    const next = { ...await this.config(), ...patch };
    for (const k of Object.keys(next) as Array<keyof Config>) if (next[k] === undefined) delete next[k];
    await this.ctx.store.commit({ changes: [{ key: "config", value: next }] });
    void this.ctx.publish("teams.changed", {}, { durable: false }).catch(() => undefined);
    return next;
  }
  /** This computer's name for the folder's one sender. */
  private async self(): Promise<{ id: string; name: string }> {
    let id = (await this.ctx.store.get<string>("computer")).value;
    if (!id) await this.ctx.store.commit({ changes: [{ key: "computer", value: id = randomBytes(8).toString("hex") }] });
    return { id, name: this.computer };
  }
  private async place(): Promise<Place> {
    const { folder } = await this.config();
    if (!folder) throw new TeamsError("not-set-up", "Teams is not set up");
    return { folder, sender: await this.self() };
  }
  private async readLang() {
    const v = await this.ctx.call<{ value: unknown }>("pkm.settings", "get", { key: "pkm.settings/uiLanguage", default: "auto" }, { deadlineMs: 3000 }).then(r => r.value, () => null);
    this.lang = typeof v === "string" && v.toLowerCase().startsWith("zh") ? "zh-hans" : "en";
  }

  /** For the settings page. `status`: `off`, `test` (waits for the tap on the test card), `confirm`, `on`, `paused`. */
  async state() {
    await this.checkDesktop();
    const c = await this.config();
    const status = c.on ? "on" : c.test?.by ? "confirm" : c.test && !c.test.answeredAt ? "test" : c.owner ? "paused" : "off";
    return { status, computer: this.computer, windows: process.platform === "win32", folder: c.folder ?? "", email: c.email ?? "", ready: c.ready === true, cloud: c.folder ? cloudPath(c.folder) : null, zip: c.folder ? c.folder + (c.folder.includes("\\") ? "\\" : "/") + FLOW : "", other: c.other ?? null,
      owner: c.owner ? { name: c.owner.name, address: c.owner.address } : null, by: c.test?.by ? { name: c.test.by.name, address: c.test.by.address } : null,
      testedAt: c.test?.answeredAt ?? null, task: c.task ?? null, problem: c.problem ?? null, open: c.on ? await this.answers.open() : 0 };
  }

  // ---- set up --------------------------------------------------------------------------------------------------------

  /** The folder and address, the user's permission for the folder, and what is in it. `approval`: it waits for that. */
  async prepare(p: { folder?: unknown; email?: unknown }): Promise<{ ready: true } | { ready: false; approval: string | null }> {
    const folder = String(p.folder ?? "").trim().replace(/[\\/]+$/, ""), email = emailOf(p.email);
    if (!cloudPath(folder)) throw new TeamsError("folder", "Choose a folder inside your work OneDrive, for example C:\\Users\\you\\OneDrive - Company\\PKM cards");
    if (!email) throw new TeamsError("email", "Enter your work e-mail address");
    const before = await this.config(), same = before.folder === folder && before.email?.toLowerCase() === email.toLowerCase();
    if (!same || before.other) { await this.stop(); await this.set({ on: false, folder, email, ready: undefined, other: undefined, owner: undefined, test: undefined, task: undefined, problem: undefined }); }
    for (let i = 0; ; i++) {
      const r = await requestPermission(this.ctx, { filesystem: [{ path: folder, access: "rw" }], reason: "PKM puts the cards for Microsoft Teams there and reads your answers from there.",
        want: { en: `read and change files in ${folder}`, "zh-hans": `读取并修改 ${folder} 中的文件` }, again: true }).catch((error: Error) => {
        throw /does not exist/.test(error.message) ? new TeamsError("folder", "This folder does not exist yet. Create it in your OneDrive first.") : error;
      });
      if (r.granted) break;
      if (!r.applying || i > 20) return { ready: false, approval: r.approval?.id ?? null };
      await new Promise(done => setTimeout(done, 250));
    }
    await run(this.ctx, await this.place(), { prepare: { flow: flowPackage(cloudPath(folder)!, email, new Date(this.now())).toString("base64") } }).catch(e => this.failed(e));
    await this.set({ ready: true, problem: undefined });
    return { ready: true };
  }

  /**
   * Lets Desktop Control make the flow. It asks the user on the screen before it does anything. `why`: it cannot; the
   * page then says so and shows the steps by hand.
   */
  async startDesktop(): Promise<{ started: true } | { started: false; why: "missing" | "old" | "busy" | "other"; text?: string }> {
    const { folder, email, ready } = await this.config();
    if (!folder || !email || !ready) throw new TeamsError("not-set-up", "Enter the folder and your address first");
    await this.stopDesktop();
    try {
      const { taskId } = await this.ctx.call<{ taskId: string }>("pkm.desktop", "tasks.start", setUpTask({ folder, email }), { deadlineMs: 60_000 });
      if (typeof taskId !== "string") return { started: false, why: "old" };
      await this.set({ task: { id: taskId, state: "needs-grant" } });
      return { started: true };
    } catch (error) {
      const text = (error as Error).message, reason = (error as { reason?: string }).reason;
      await this.set({ task: undefined });
      if (/has no method/.test(text) || reason === "privilege-required") return { started: false, why: "old" };
      if (GONE.test(text)) return { started: false, why: "missing" };
      if (/another desktop task/.test(text)) return { started: false, why: "busy" };
      return { started: false, why: "other", text: text.slice(0, 200) };
    }
  }
  /** Ends the set-up task, if one is running. */
  async stopDesktop() {
    const { task } = await this.config();
    if (!task || ENDED.includes(task.state)) return;
    await this.ctx.call("pkm.desktop", "tasks.stop", { taskId: task.id }, { deadlineMs: 10_000 }).catch(() => undefined);
    await this.desktopEnded(task.id, "stopped");
  }
  async desktopChanged(p: { taskId?: unknown; state?: unknown; reason?: unknown }) {
    const { task } = await this.config();
    if (!task || p.taskId !== task.id || typeof p.state !== "string" || ENDED.includes(task.state) || p.state === task.state) return;
    if (ENDED.includes(p.state)) await this.desktopEnded(task.id, p.state, typeof p.reason === "string" ? p.reason : undefined);
    else await this.set({ task: { id: task.id, state: p.state.slice(0, 40) } });
  }
  /** Only a task that reached its end sends the test card; anything else leaves Teams as it was before. */
  private desktopEnded(id: string, state: string, reason?: string): Promise<void> {
    // Two events and the settings page may tell it at the same moment: one test card.
    const next = this.ending.then(() => this.endDesktop(id, state, reason));
    this.ending = next.catch(() => undefined);
    return next;
  }
  private async endDesktop(id: string, state: string, reason?: string) {
    const c = await this.config();
    if (c.task?.id !== id || ENDED.includes(c.task.state)) return;
    await this.set({ task: { id, state, ...(reason && state === "failed" ? { reason: reason.slice(0, 200) } : {}) } });
    if (state === "done") await this.test();
  }
  /** After a restart of PKM or Desktop Control no event tells how the task ended. */
  private async checkDesktop() {
    const { task } = await this.config();
    if (!task || ENDED.includes(task.state)) return;
    const now = await this.ctx.call<{ task: { state: string; reason?: string } }>("pkm.desktop", "tasks.get", { taskId: task.id }, { deadlineMs: 5000 })
      .then(r => r.task, error => (error as { reason?: string }).reason === "not-yours" || GONE.test((error as Error).message) ? { state: "stopped" } : null);
    if (now) await this.desktopChanged({ taskId: task.id, ...now });
  }

  /** A card that only proves the way there and back, and who answers. */
  async test(): Promise<void> {
    const c = await this.config();
    if (c.other) throw new TeamsError("other", `Send the test card on ${c.other.alias}`);
    if (!c.ready) throw new TeamsError("not-set-up", "Set it up first");
    const place = await this.place(), id = randomBytes(16).toString("hex");
    await this.readLang();
    const zh = this.lang === "zh-hans";
    const request: Request = { key: "test", version: "1", title: zh ? "PKM 测试" : "PKM test", from: `PKM · ${this.computer}`, essence: zh ? "在手机上点按下面的按钮。" : "Tap the button on your phone.", facts: [],
      choices: [{ id: "works", label: zh ? "可以了" : "It works" }], since: this.now() };
    await this.set({ test: { id, at: this.now() }, problem: undefined });
    await run(this.ctx, place, { post: { id, text: JSON.stringify(cardOf(id, request, this.lang)) }, ...(c.test ? { remove: [c.test.id] } : {}) }).catch(e => this.failed(e));
    this.lastChange = this.now();
    await this.soon(FAST_MS);
  }
  async confirm(yes: boolean) {
    const by = (await this.config()).test?.by;
    if (!by) throw new TeamsError("nothing", "There is nothing to confirm");
    await this.set(yes ? { on: true, owner: by, test: { ...(await this.config()).test!, by: undefined } } : { test: undefined });
    await this.soon();
  }

  async turn(on: boolean) {
    const c = await this.config();
    if (on && !c.owner) throw new TeamsError("not-set-up", "Set it up first");
    if (!on) await this.stop();
    await this.set({ on, test: on ? c.test : undefined, task: undefined, problem: undefined });
    if (on) await this.soon();
  }
  /** Takes back what is on its way; cards already in Teams stay there and do nothing any more. */
  private async stop() {
    await this.stopDesktop();
    const c = await this.config();
    await this.answers.clear();
    if (c.folder && !c.other) {
      const relayed = await this.relayed();
      await run(this.ctx, await this.place(), { remove: [...relayed.keys(), ...(c.test ? [c.test.id] : [])] }).catch(() => undefined);
      if (relayed.size) await this.ctx.store.commit({ changes: [...relayed.keys()].map(id => ({ key: RELAYED + id, value: null })) });
    }
  }
  /** This computer sends from now on, although another one did. */
  async take() { await run(this.ctx, await this.place(), {}, true).catch(e => this.failed(e)); await this.set({ problem: undefined }); await this.soon(); }

  /** Lets another of the user's computers send this one's cards. */
  async use(node: { hostId: string; alias: string }) {
    const hello = await this.ask<{ owner: Owner | null }>("hello", {}, node.hostId);
    if (!hello.owner) throw new TeamsError("other", `Turn on Teams on ${node.alias} first`);
    await this.stop();
    await this.set({ on: true, other: { hostId: node.hostId, alias: node.alias.slice(0, 80) }, owner: hello.owner, folder: undefined, email: undefined, ready: undefined, test: undefined, task: undefined, problem: undefined });
    await this.soon();
  }
  /** The user's own computers that are online. */
  async computers(): Promise<Array<{ hostId: string; alias: string }>> {
    try {
      const [nodes, trust] = await Promise.all([this.ctx.call<{ nodes: any[] }>("pkm.portal", "nodes.list", {}, { deadlineMs: 5000 }), this.ctx.call<{ peerTrust: Record<string, { ownership: string }> }>("pkm.portal", "trust.list", {}, { deadlineMs: 5000 })]);
      return nodes.nodes.map(n => ({ hostId: String(n.hostId ?? n.identity?.hostId ?? ""), alias: String(n.alias ?? n.identity?.alias ?? ""), online: n.presence === "online" }))
        .filter(n => n.hostId && n.online && trust.peerTrust?.[n.hostId]?.ownership === "mine").map(({ hostId, alias }) => ({ hostId, alias }));
    } catch { return []; }
  }

  // ---- looking -------------------------------------------------------------------------------------------------------

  soon = async (delayMs = 1500) => { await this.ctx.timers.set(TIMER, { delayMs }); };

  /** Reads answers, compares Needs You with the cards, and says when to look again. One at a time. */
  look(): Promise<void> {
    if (this.looking) { this.again = true; return this.looking; }
    // By itself, not for the call or event it was asked in: PKM takes a user's answer from this plugin only like that.
    return this.looking = runDetached(async () => {
      try { do { this.again = false; await this.lookOnce(); } while (this.again); } finally { this.looking = null; }
    });
  }
  private async lookOnce() {
    let c = await this.config();
    if (c.test && !c.test.answeredAt && c.test.at < this.now() - DAY) {
      // Nobody tapped it for a day: it does not wait for ever.
      await run(this.ctx, await this.place(), { remove: [c.test.id] }).catch(() => undefined);
      c = await this.set({ test: undefined });
    }
    const testing = !!c.test && !c.test.answeredAt;
    if (!c.on && !testing) return;
    let next: number | null = null, problem: Config["problem"];
    try {
      await this.readLang();
      if (c.other) await this.fetchAnswers(); else await this.readAnswers();
      next = await this.answers.sync();
    } catch (error) {
      problem = this.problemOf(error);
      this.ctx.log.warn(`looking failed: ${problem.reason}`);
      next = this.now() + MINUTE;
    }
    const after = await this.config();
    if (after.problem?.reason !== problem?.reason || after.problem?.text !== problem?.text) await this.set({ problem });
    const now = this.now(), waiting = (after.on ? await this.answers.open() : 0) || (await this.relayed()).size || after.test && !after.test.answeredAt;
    if (waiting) next = Math.min(next ?? Infinity, now + (now - this.lastChange < FAST_FOR ? FAST_MS : SLOW_MS));
    if (next !== null) await this.ctx.timers.set(TIMER, { delayMs: Math.max(1000, next - now) });
  }
  private problemOf(error: unknown): { reason: string; text: string } {
    if (error instanceof FolderError) return { reason: error.reason, text: error.message };
    const reason = (error as { reason?: string }).reason ?? "failed";
    return { reason, text: (error as Error).message.slice(0, 300) };
  }
  private async failed(error: unknown): Promise<never> { await this.set({ problem: this.problemOf(error) }); throw error; }

  private async readAnswers() {
    const place = await this.place(), { answers = [] } = await run(this.ctx, place, { read: true }), done: string[] = [];
    for (const a of answers) {
      const answer = answerOf(a.text);
      // Not an answer: perhaps OneDrive is still writing it; later it is of no use to anyone.
      if (answer ? await this.accept(answer) : a.text === null || a.ageMs > 10 * MINUTE) done.push(a.name);
    }
    // Only now: a stop before this reads them again, and an answer counts once.
    if (done.length) { this.lastChange = this.now(); await run(this.ctx, place, { done }); }
    const old = [...await this.relayed()].filter(([, r]) => r.at < this.now() - (CARD_DAYS + 1) * DAY).map(([id]) => id);
    if (old.length) { await run(this.ctx, place, { remove: old }); await this.ctx.store.commit({ changes: old.map(id => ({ key: RELAYED + id, value: null })) }); }
  }
  /** One answer; true: its file can go. */
  private async accept(a: Answered): Promise<boolean> {
    const c = await this.config();
    if (a.by.chat && c.owner && c.owner.chat !== a.by.chat && a.by.objectId === c.owner.objectId && a.by.tenantId === c.owner.tenantId) await this.set({ owner: { ...c.owner, chat: a.by.chat } });
    if (c.test?.id === a.card) { if (!c.test.answeredAt) await this.tested(c, a); return true; }
    const relayed = (await this.ctx.store.get<Relayed>(RELAYED + a.card)).value;
    if (!relayed) { await this.answers.answer(a); return true; }
    if (!relayed.answer && c.on && c.owner && a.by.objectId === c.owner.objectId && a.by.tenantId === c.owner.tenantId)
      await this.ctx.store.commit({ changes: [{ key: RELAYED + a.card, value: { ...relayed, answer: { choice: a.choice, ...(a.text ? { text: a.text.slice(0, 4000) } : {}) } } }] });
    return true;
  }
  private async tested(c: Config, a: Answered) {
    const by: Owner = { tenantId: a.by.tenantId, objectId: a.by.objectId, name: a.by.name, address: a.by.addresses[0] ?? "", ...(a.by.chat ? { chat: a.by.chat } : {}) }, test = { ...c.test!, answeredAt: this.now() };
    const known = c.owner && c.owner.objectId === by.objectId && c.owner.tenantId === by.tenantId;
    if (known) await this.set({ test });
    else if (a.by.addresses.includes(c.email!.toLowerCase())) await this.set({ test, owner: by, on: true });
    // The user typed one address and an account with another one answered: they say whether that is them.
    else await this.set({ test: { ...test, by } });
    await run(this.ctx, await this.place(), { remove: [test.id] });
  }

  /**
   * For a notification about `keys` (`approval:<id>` or the key of a question): which of them get a card that can answer
   * them, and what opens the chat they come to. `on: false` when Teams is off or its folder or computer is not there now.
   */
  async shows(keys: string[]): Promise<{ on: false } | { on: true; url: string; answerable: string[] }> {
    const c = await this.config();
    if (!c.on || !c.owner) return { on: false };
    let owner = c.owner;
    try {
      if (c.other) {
        const there = (await this.ask<{ owner: Owner | null }>("hello", {})).owner;
        if (there?.objectId !== owner.objectId || there.tenantId !== owner.tenantId) return { on: false };
        owner = there;
      } else await run(this.ctx, await this.place(), {});
      const listed = await this.ctx.call<Listed>("pkm.needs", "list", { approvals: [], refs: [] }), can = new Set(requestsOf(listed).filter(r => r.choices.length).map(r => r.key));
      return { on: true, url: chatUrl(owner.chat), answerable: keys.filter(k => can.has(k)) };
    } catch (error) {
      this.ctx.log.info(`not told as reachable: ${this.problemOf(error).reason}`);
      return { on: false };
    }
  }

  // ---- other computers -----------------------------------------------------------------------------------------------

  private async relayed(): Promise<Map<string, Relayed>> {
    return new Map((await this.ctx.store.list<Relayed>({ prefix: RELAYED, limit: 1000 })).entries.map(e => [e.key.slice(RELAYED.length), e.value]));
  }
  private async ask<T>(op: string, args: Record<string, unknown>, node?: string): Promise<T> {
    const target = node ?? (await this.config()).other!.hostId;
    const r = await this.ctx.call<{ result: { content?: Array<{ text?: string }> } }>("pkm.portal", "plugin.call", { node: target, tool: TOOL, arguments: { op, ...args }, waitMs: 30_000 }, { deadlineMs: 35_000 });
    const out = JSON.parse(r.result?.content?.[0]?.text ?? "null");
    if (!out || out.error) throw new TeamsError("other", out?.error ?? "no answer from the other computer");
    return out as T;
  }
  private async fetchAnswers() {
    const { owner, answers } = await this.ask<{ owner: Owner; answers: Array<{ card: string; choice: string; text?: string }> }>("answers", {});
    const c = await this.config();
    if (!c.on || !c.owner || owner?.objectId !== c.owner.objectId || owner.tenantId !== c.owner.tenantId) throw new TeamsError("other", `Teams on ${c.other?.alias} was set up again. Choose it again here.`);
    if (owner.chat !== c.owner.chat) await this.set({ owner: { ...c.owner, chat: owner.chat } });
    for (const a of answers) await this.answers.answer({ card: String(a.card), choice: String(a.choice), ...(typeof a.text === "string" ? { text: a.text } : {}), by: owner });
    if (answers.length) { this.lastChange = this.now(); await this.ask("done", { ids: answers.map(a => a.card) }); }
  }
  /** What another of the user's computers asks of this one (`host`: stamped by the Portal). */
  async relay(host: string, args: Record<string, any>): Promise<unknown> {
    const c = await this.config(), sends = c.on && !!c.owner && !!c.folder && !c.other;
    if (args.op === "hello") return { owner: sends ? c.owner : null };
    if (!sends) throw new TeamsError("other", `Teams is turned off on ${this.computer}`);
    const all = await this.relayed(), mine = (id: unknown): id is string => typeof id === "string" && all.get(id)?.host === host;
    switch (args.op) {
      case "post": {
        const { id, card } = args;
        if (typeof id !== "string" || !/^[0-9a-f]{32}$/.test(id) || typeof card !== "string" || Buffer.byteLength(card) > MAX_CARD || JSON.parse(card)?.type !== "AdaptiveCard") throw new TeamsError("other", "not a card");
        if (all.has(id) && !mine(id)) throw new TeamsError("other", "not a card");
        if (all.get(id)?.answer) return { ok: true };
        if (!all.has(id)) {
          if ([...all.values()].filter(r => r.host === host).length >= MAX_RELAYED) throw new TeamsError("other", "too many open cards");
          await this.ctx.store.commit({ changes: [{ key: RELAYED + id, value: { host, at: this.now() } }] });
        }
        await run(this.ctx, await this.place(), { post: { id, text: card } });
        this.lastChange = this.now();
        await this.soon(FAST_MS);
        return { ok: true };
      }
      case "close": case "done": {
        const ids = (args.op === "close" ? [args.id] : Array.isArray(args.ids) ? args.ids : []).filter(mine);
        if (ids.length) { await run(this.ctx, await this.place(), { remove: ids }); await this.ctx.store.commit({ changes: ids.map(id => ({ key: RELAYED + id, value: null })) }); }
        return { ok: true };
      }
      case "answers": return { owner: c.owner, answers: [...all].filter(([, r]) => r.host === host && r.answer).map(([card, r]) => ({ card, ...r.answer })) };
      default: throw new TeamsError("other", "unknown");
    }
  }
}
