/**
 * The user's own chat ("Your name (You)", `48:notes`): `pkm` written there on the phone is answered there. Off until the user
 * switches it on. DESIGN.md, "The own chat".
 *
 * Only plain messages the user wrote after that count (`messages` in page.ts); PKM's own begin with `PKM:`. A message is noted
 * as seen before anything is done with it, so nothing is done twice, also after a restart. Its text is not kept.
 */
import type { PluginContext } from "@pkm/sdk";
import type { Message } from "./page.js";
import { answer, answerThere, numbersFor, otherComputers, thisComputer, type Outcome, type Reply, type Turn } from "./status.js";
import { commandOf, answeredLine, answeredText, computerText, helpText, itemText, MARK, nameOf, outcomeText, short, statusText, unknownText, type Answered, type Command, type Computer, type Lang, type Waiting } from "./text.js";
import type { Written } from "./write.js";

export const OWN = "48:notes";
/** Older ones are not answered any more; so many at most in that time. */
const LIFE_MS = 10 * 60_000, MOST = 15, OFFER_MS = 60 * 60_000;

/** `there`: other computers of the user may pass on answers for what waits here. */
interface Kept { on: boolean; since: number; /** The newest message seen. */ cursor: number; asking?: boolean; other?: string; there?: boolean; /** Asked last what was answered. */ toldAt?: number; last?: { at: number; end: string; why?: string; ms: number };
  /** What the last list offered, by number. `shown`: the user saw all of it. */
  offers?: { at: number; items: Record<string, { host: string; key: string; shown: boolean }> } }

export class OwnChat {
  private kept: Kept | null = null;
  private names: string[] = [];
  private answered: number[] = [];
  constructor(private readonly ctx: PluginContext, private readonly now: () => number, private readonly send: (text: string) => Promise<Written>, private readonly changed: () => void, private readonly answers: (since: number) => Promise<Answered> = async () => ({ sent: [], missed: [] })) {}

  private async all(): Promise<Kept> { return this.kept ??= (await this.ctx.store.get<Kept>("own")).value ?? { on: false, since: 0, cursor: 0 }; }
  private async save() { await this.ctx.store.commit({ changes: [{ key: "own", value: this.kept }] }); this.changed(); }
  async on() { return (await this.all()).on; }
  async asking() { return (await this.all()).asking === true; }
  /** `newest`: of the chat, so that nothing older counts, whatever the clocks say. */
  async turn(on: boolean, newest = 0) {
    const k = await this.all();
    this.kept = { ...k, on, asking: false, other: undefined, offers: undefined, ...(on ? { since: this.now(), cursor: Math.max(newest, k.on ? k.cursor : 0) || this.now(), last: undefined } : {}) };
    await this.save();
  }
  /** Waits for the permission to write. */
  async wait(yes: boolean) { const k = await this.all(); if (!!k.asking !== yes) { k.asking = yes; await this.save(); } }
  async allowThere(yes: boolean) { (await this.all()).there = yes; await this.save(); }
  async clear() { const k = await this.all(); this.kept = { on: false, since: 0, cursor: 0, ...(k.there ? { there: true } : {}) }; await this.save(); }
  async cursor() { return (await this.all()).cursor; }
  async state() { const k = await this.all(); return { ownChat: k.on, ownAsking: k.asking === true, ownOther: k.other ?? "", ownThere: k.there === true, ownLast: k.last ?? null }; }

  // ---- the user's other computers ---------------------------------------------------------------------------------------------

  async turnOf(): Promise<Turn> { const k = await this.all(); return { on: k.on, since: k.since }; }
  /** Only one computer answers: the one switched on last. */
  async heard(turn: Turn | null, name: string): Promise<boolean> {
    const k = await this.all();
    if (!k.on || !turn?.on || turn.since <= k.since) return false;
    await this.turn(false);
    this.kept!.other = name;
    await this.save();
    return true;
  }
  /** This computer, for another one of the user. */
  async here() { const k = await this.all(); return { v: 1, ...await this.turnOf(), here: await thisComputer(this.ctx, k.on || k.there === true) }; }
  /** An answer another one of the user's computers passes on. */
  async answerHere(r: Partial<Reply>): Promise<Outcome> {
    const k = await this.all();
    if (!k.on && !k.there) return "computer";
    if (![r.key, r.choice, r.id].every(v => typeof v === "string" && v && v.length <= 500) || r.text !== undefined && typeof r.text !== "string") return "failed";
    return answer(this.ctx, r as Reply);
  }

  // ---- what is written there --------------------------------------------------------------------------------------------------

  /** New messages that begin with "pkm". Everything answered goes into one message. */
  async take(list: Message[], newest: number): Promise<void> {
    const k = await this.all(), now = this.now(), fresh = list.filter(m => m.mine && m.id > k.cursor);
    const top = Math.max(newest, ...list.map(m => m.id));
    if (!k.on || top <= k.cursor) return;
    k.cursor = top;
    await this.ctx.store.commit({ changes: [{ key: "own", value: k }] });
    this.answered = this.answered.filter(at => at > now - LIFE_MS);
    const said = fresh.filter(m => m.id > now - LIFE_MS).map(m => ({ id: m.id, command: commandOf(m.text, this.names) })).filter(m => m.command !== null) as Array<{ id: number; command: Command }>;
    if (!said.length || this.answered.length >= MOST) return;
    this.answered.push(now);
    const { value } = await this.ctx.call<{ value?: unknown }>("pkm.settings", "get", { key: "pkm.settings/uiLanguage", default: "auto" }, { deadlineMs: 5000 }).catch(() => ({ value: "en" }));
    const lang: Lang = said.findLast(m => m.command.lang)?.command.lang ?? (/^zh/i.test(String(value)) ? "zh-hans" : "en");
    // Every answer counts, in its order; of the questions only the last one.
    const lines: string[] = [];
    let rest = "";
    for (const m of said) {
      const c = m.command;
      if (c.kind === "item") { const t = await this.item(c, m.id, lang); if (t.startsWith(MARK)) rest = t; else lines.push(t); }
      else rest = await this.tell(c, lang);
    }
    const text = lines.length ? MARK + lines.join("\n") + (rest ? `\n${rest.slice(MARK.length)}` : "") : rest;
    if (!(await this.all()).on || !text) return;
    const r = await this.send(text);
    k.last = { at: now, end: r.state, ...(r.why ? { why: r.why } : {}), ms: this.now() - said[0].id };
    await this.save();
  }

  /** All computers; null when another one took over meanwhile. */
  private async collect(): Promise<{ all: Computer[]; hosts: Map<Computer, string> } | null> {
    const [here, others] = await Promise.all([thisComputer(this.ctx, true), otherComputers(this.ctx, await this.turnOf())]);
    for (const p of others) if (await this.heard(p.turn, p.name)) return null;
    const mine: Computer = { state: "online", here }, all = [mine, ...others.map(p => p.computer)];
    this.names = all.map(nameOf);
    return { all, hosts: new Map([[mine, ""], ...others.map(p => [p.computer, p.hostId] as const)]) };
  }
  private async tell(c: Command, lang: Lang): Promise<string> {
    if (c.kind === "unknown") {
      // Names are known only after a first look.
      if (this.names.length) return unknownText(lang);
      await this.collect();
      return unknownText(lang);
    }
    const midnight = new Date(this.now()).setHours(0, 0, 0, 0);
    if (c.kind === "sent") {
      // Since the last time, or today: nothing is left out in between.
      const k = await this.all(), since = Math.min(midnight, k.toldAt ?? midnight), a = await this.answers(since);
      k.toldAt = this.now();
      await this.save();
      return answeredText(a, since, lang, this.now());
    }
    const found = await this.collect();
    if (!found) return "";
    const { all, hosts } = found, now = this.now();
    if (c.kind === "help") return helpText(this.names, lang);
    const one = c.kind === "computer" ? all.find(x => nameOf(x) === c.name) : undefined, listed = one ? [one] : all;
    const numbers = await numbersFor(this.ctx, all, now), k = await this.all();
    k.offers = { at: now, items: Object.fromEntries(listed.flatMap(x => x.state === "online" ? x.here.waiting.map(w => [numbers.get(w.key)!, { host: hosts.get(x) ?? "", key: w.key, shown: short(w) }]) : [])) };
    const text = one ? computerText(one, numbers, lang, now) : statusText(all, numbers, lang, now, await this.answers(midnight).then(a => answeredLine(a.sent.length, a.missed.length, lang)));
    // What did not fit into the message was not offered with all it says.
    for (const [n, o] of Object.entries(k.offers.items)) if (!new RegExp(`^${n} `, "m").test(text)) o.shown = false;
    await this.save();
    return text;
  }
  private async item(c: Extract<Command, { kind: "item" }>, id: number, lang: Lang): Promise<string> {
    const k = await this.all(), offer = k.offers && this.now() - k.offers.at < OFFER_MS ? k.offers.items[c.n] : undefined;
    if (!offer) return outcomeText(c.n, "none", lang);
    const found = await this.collect();
    if (!found) return "";
    const at = found.all.find(x => (found.hosts.get(x) ?? "") === offer.host), waits: Waiting | undefined = at?.state === "online" ? at.here.waiting.find(w => w.key === offer.key) : undefined;
    if (!waits) return outcomeText(c.n, at?.state !== "online" ? "failed" : at.here.waiting.some(w => w.key.slice(0, w.key.lastIndexOf("#")) === offer.key.slice(0, offer.key.lastIndexOf("#"))) ? "changed" : "gone", lang);
    const name = found.all.length > 1 ? nameOf(at!) : "";
    if (!c.word && !c.rest) {
      const t = itemText(waits, name, c.n, lang);
      offer.shown = t.whole;
      await this.save();
      return t.text;
    }
    if (!waits.choices.length) return outcomeText(c.n, "computer", lang);
    const texts = waits.choices.filter(x => x.text), choice = c.word ? waits.choices.find(x => x.word === c.word) : texts.length === 1 && texts[0].needsText ? texts[0] : undefined;
    // Words after an answer that takes none may change its meaning ("yes, but …").
    if (!choice || choice.needsText && !c.rest || !choice.text && c.rest) return outcomeText(c.n, "how", lang, "", waits);
    if (!offer.shown) {
      const t = itemText(waits, name, c.n, lang, choice.word);
      offer.shown = t.whole;
      await this.save();
      return t.text;
    }
    delete k.offers!.items[c.n];
    await this.save();
    const r: Reply = { key: offer.key.slice(offer.key.indexOf("/") + 1), choice: choice.id, ...(c.rest ? { text: c.rest } : {}), id: `own-${id}-${c.n}` };
    const outcome = offer.host ? await answerThere(this.ctx, offer.host, r) : await answer(this.ctx, r);
    return outcomeText(c.n, outcome, lang, choice.word);
  }
}
