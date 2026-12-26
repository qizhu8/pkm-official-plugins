/**
 * One card per request and version, and each answer applied once. Knows neither Teams nor how a card gets there: `Cards`
 * is what the way to Teams has to do.
 *
 * A card has a random id that is used for one answer. PKM keeps what the card was about (request, version, the possible
 * answers); an answer only names the card and the choice, so it can never reach another request or a newer version. Every
 * step is stored before it is done, with an id that makes repeating it harmless: a restart loses and doubles nothing.
 */
import { randomBytes } from "node:crypto";
import type { PluginContext } from "@pkm/sdk";
import { attentionText, type AttentionText } from "@pkm/sdk/contracts/attention";
import { requestsOf, type Ended, type Lang, type Listed, type Request } from "./requests.js";

export type Outcome = "allowed" | "denied" | "answered" | "elsewhere" | "expired" | "withdrawn" | "changed" | "failed" | "unknown";
export interface Result { outcome: Outcome; /** For the user. */ text: string }

/** The way to Teams. Both are repeated after a failure, so the same id twice must be one card. */
export interface Cards {
  post(id: string, request: Request): Promise<void>;
  /** The request is over: say so on its card, without buttons, if the way there can. */
  close(id: string, result: Result, title: string): Promise<void>;
}
export interface Needs {
  list(params: { approvals: string[]; refs: string[] }): Promise<Listed>;
  answer(params: { key: string; version: string; action: string; text?: string; requestId: string }): Promise<Record<string, any>>;
}
/** A person as Microsoft names them. */
export interface Person { tenantId: string; objectId: string }
export interface Answer { card: string; choice: string; text?: string; by: Person }
/** `applied`: this answer decided the request. */
export interface Applied { applied: boolean; /** Absent: say nothing (not the owner, or no such card). */ result?: Result }

interface Card {
  key: string; version: string; approval?: string; ref?: string; title: string;
  choices: Array<{ id: string; label: string; text?: "required" | "optional" }>;
  at: number; until?: number;
  state: "sending" | "open" | "answering" | "closed";
  /** The answer being applied; the text only until it is. */
  answer?: { choice: string; text?: string; at: number };
  result?: Result;
  /** Its card does not say the result yet. */
  untold?: boolean;
}
export interface Options {
  store: PluginContext["store"]; needs: Needs; cards: Cards;
  /** The paired person; null: nobody may answer and nothing is sent. */
  owner(): Promise<Person | null>;
  lang?(): Lang;
  now?(): number;
  /** Not sent before it waited this long: what is answered at the computer meanwhile never becomes a card. */
  delayMs?: number;
  /** After this a card cannot be answered any more (the way to Teams stops waiting): a request that still waits gets a new one. */
  lifeMs?: number;
  log?: (message: string) => void;
}

const PREFIX = "card:", DAY = 86_400_000, KEEP_MS = 30 * DAY, MAX_TEXT = 4000;
/** More open cards than this would bury the chat; the next ones follow as these are answered. */
export const MAX_OPEN = 10;
const both = (en: string, zh: string): AttentionText => ({ en, "zh-hans": zh });
const SAY: Record<Outcome, AttentionText> = {
  allowed: both("Allowed", "已允许"), denied: both("Not allowed", "未允许"), answered: both("Answered", "已回答"),
  elsewhere: both("Already answered on your computer", "已在电脑上回答"), expired: both("Expired", "已过期"), withdrawn: both("No longer needed", "已不再需要"),
  changed: both("This changed after it was sent. Nothing was done.", "发送后内容有变化，未执行任何操作。"),
  failed: both("PKM could not do this. Please answer it on your computer.", "PKM 无法完成，请在电脑上回答。"),
  unknown: both("PKM does not know whether this arrived. Please check on your computer.", "PKM 不知道是否已生效，请在电脑上查看。"),
};
const NOTHING = both("Nothing changed.", "没有任何更改。"), CHOOSE = both("This is not one of the possible answers. Nothing changed.", "这不是可选的答复，没有任何更改。"),
  WRITE = both("Please write an answer first. Nothing changed.", "请先填写答复，没有任何更改。"), LONG = both(`An answer can have at most ${MAX_TEXT} characters. Nothing changed.`, `答复最多 ${MAX_TEXT} 个字符，没有任何更改。`),
  LATER = both("PKM could not take the answer yet. It tries again.", "PKM 暂时无法处理答复，会再次尝试。");

export class Answers {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private readonly o: Options) {}

  private now = () => this.o.now?.() ?? Date.now();
  private say = (text: AttentionText) => attentionText(text, this.o.lang?.() ?? "en");
  private result = (outcome: Outcome, text?: AttentionText): Result => ({ outcome, text: this.say(text ?? SAY[outcome]) });
  /** One thing at a time: a list read before an answer must not be compared after it. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }
  private over = (card: Card, now = this.now()) => !!card.until && card.until <= now || !!this.o.lifeMs && card.at + this.o.lifeMs <= now;
  private put = (id: string, card: Card | null) => this.o.store.commit({ changes: [{ key: PREFIX + id, value: card }] });
  private async all(): Promise<Map<string, Card>> {
    const out = new Map<string, Card>();
    let after: string | undefined;
    do {
      const page = await this.o.store.list<Card>({ prefix: PREFIX, limit: 200, ...(after ? { after } : {}) });
      for (const e of page.entries) out.set(e.key.slice(PREFIX.length), e.value);
      after = page.next ?? undefined;
    } while (after);
    return out;
  }

  /**
   * Compares Needs You with the cards: finishes what a restart interrupted, closes what is over, sends what is new.
   * Returns when to look again although nothing changed (ms), or null.
   */
  sync(): Promise<number | null> {
    return this.inTurn(async () => {
      if (!await this.o.owner()) return null;
      const cards = await this.all(), now = this.now();
      let retry = false;
      for (const [id, card] of cards) if (card.state === "answering") { await this.apply(id, card); retry ||= card.state === "answering"; }

      const open = [...cards].filter(([, c]) => c.state !== "closed" && c.state !== "answering");
      const listed = await this.o.needs.list({ approvals: open.flatMap(([, c]) => c.approval ?? []), refs: open.flatMap(([, c]) => c.ref ?? []) });
      const requests = requestsOf(listed, this.o.lang?.() ?? "en"), current = new Map(requests.map(r => [r.key, r]));
      for (const [id, card] of open) {
        const same = current.get(card.key);
        if (same?.version === card.version && !this.over(card, now)) {
          if (card.state === "sending") retry = !await this.post(id, card, same) || retry;
        } else await this.close(id, card, same && same.version !== card.version ? this.result("changed", both("This changed. A new card follows.", "内容有变化，新的卡片随后发送。")) : this.ending(card, listed.ended));
      }

      const taken = new Set<string>();
      let count = 0;
      for (const c of cards.values()) {
        if (c.state !== "closed") count++;
        // An approval that expired and was asked again is the same request with the same version: it gets a new card.
        if (c.state !== "closed" || !["expired", "withdrawn"].includes(c.result!.outcome)) taken.add(`${c.key}\n${c.version}`);
      }
      let next: number | null = null;
      for (const r of requests) {
        if (taken.has(`${r.key}\n${r.version}`) || r.until && r.until <= now) continue;
        const due = r.since + (this.o.delayMs ?? 0);
        if (due > now) { next = Math.min(next ?? due, due); continue; }
        if (count >= MAX_OPEN) break;
        count++;
        const id = randomBytes(16).toString("hex");
        const card: Card = { key: r.key, version: r.version, ...(r.approval ? { approval: r.approval } : {}), ...(r.ref ? { ref: r.ref } : {}), title: r.title,
          choices: r.choices.map(c => ({ id: c.id, label: c.label, ...(c.text ? { text: c.text.required ? "required" as const : "optional" as const } : {}) })),
          at: now, ...(r.until ? { until: r.until } : {}), state: "sending" };
        await this.put(id, card);
        cards.set(id, card);
        retry = !await this.post(id, card, r) || retry;
      }
      for (const [id, card] of cards) {
        if (card.untold) { await this.tell(id, card); retry ||= !!card.untold; }
        else if (card.state === "closed" && card.at < now - KEEP_MS && current.get(card.key)?.version !== card.version) await this.put(id, null);
      }
      for (const c of cards.values()) if (c.state === "open") for (const end of [c.until, this.o.lifeMs && c.at + this.o.lifeMs]) if (end) next = Math.min(next ?? end, end);
      return retry ? Math.min(next ?? Infinity, now + 60_000) : next;
    });
  }

  /** Takes every open card back (sending is turned off). An answer that is being applied is finished later. */
  clear(): Promise<void> {
    return this.inTurn(async () => { for (const [id, card] of await this.all()) if (card.state === "sending" || card.state === "open") await this.close(id, card, this.result("withdrawn")); });
  }

  /** Cards that can still be answered or have something to tell. */
  open(): Promise<number> { return this.inTurn(async () => [...(await this.all()).values()].filter(c => c.state !== "closed" || c.untold).length); }

  /** What the user tapped. Applied at most once; anything else changes nothing and says why. */
  answer(a: Answer): Promise<Applied> {
    return this.inTurn(async () => {
      const owner = await this.o.owner(), same = (x: unknown, y: unknown) => !!x && String(x).toLowerCase() === String(y).toLowerCase();
      if (!owner || !same(owner.tenantId, a.by?.tenantId) || !same(owner.objectId, a.by?.objectId)) return { applied: false };
      const card = /^[0-9a-f]{32}$/.test(a.card) ? (await this.o.store.get<Card>(PREFIX + a.card)).value : null;
      if (!card) return { applied: false };
      const no = (text: AttentionText): Applied => ({ applied: false, result: { outcome: card.result?.outcome ?? "unknown", text: this.say(text) } });
      if (card.state === "closed") return no(`${card.result!.text}. ${this.say(NOTHING)}`.replace(/([.。])\. /, "$1 "));
      if (card.state === "answering") return no(LATER);
      const choice = card.choices.find(c => c.id === a.choice), text = a.text?.trim() ?? "";
      if (!choice) return no(CHOOSE);
      if (choice.text === "required" && !text) return no(WRITE);
      if (text.length > MAX_TEXT) return no(LONG);
      if (this.over(card)) { await this.close(a.card, card, this.result("expired")); return { applied: false, result: card.result! }; }
      Object.assign(card, { state: "answering", answer: { choice: choice.id, ...(choice.text && text ? { text } : {}), at: this.now() } });
      await this.put(a.card, card);
      const applied = await this.apply(a.card, card);
      return { applied, result: card.result ?? { outcome: "unknown", text: this.say(LATER) } };
    });
  }

  /** Gives the stored answer to PKM; the request id is the card's, so PKM takes it once however often this runs. */
  private async apply(id: string, card: Card): Promise<boolean> {
    const { choice, text, at } = card.answer!, action = choice.split(":")[0];
    let r: Record<string, any>;
    try { r = await this.o.needs.answer({ key: card.key, version: card.version, action: card.approval ? action : choice, ...(text ? { text } : {}), requestId: `teams-${id}` }); }
    catch (error) {
      const reason = (error as { reason?: string }).reason ?? "failed";
      this.o.log?.(`an answer was not taken: ${reason}`);
      // Refused for good, or PKM could not be asked for a day: it does not wait for ever.
      if (["own-request", "invalid"].includes(reason)) await this.close(id, card, this.result("failed"));
      else if (at < this.now() - DAY) await this.close(id, card, this.result("unknown"));
      return false;
    }
    const message = r.message as AttentionText | undefined;
    const [done, result]: [boolean, Result] = r.state === "done" ? [true, this.result(!card.approval ? "answered" : action === "approve" ? "allowed" : "denied", message)]
      : r.state === "stale" ? [false, this.result("changed")]
      : r.state === "gone" ? [false, this.ending(card, [{ approval: card.approval, ref: card.ref, reason: String(r.reason), decision: r.decision, answeredFrom: r.answeredFrom }])]
      : r.state === "failed" && r.unknown ? [false, this.result("unknown", message)] : [false, this.result("failed", message)];
    await this.close(id, card, result);
    return done;
  }

  private ending(card: Card, ended: Ended[] = []): Result {
    const e = ended.find(x => card.approval ? x.approval === card.approval : !!card.ref && x.ref === card.ref);
    if (this.over(card) || e?.reason === "expired") return this.result("expired");
    if (e?.reason !== "answered") return this.result("withdrawn");
    const what = e.decision === "approved" ? both("allowed", "已允许") : e.decision === "denied" ? both("not allowed", "未允许") : null;
    const where = e.answeredFrom?.place === "device" ? both(`Already answered on ${e.answeredFrom.name ?? "another device"}`, `已在${e.answeredFrom.name ?? "其他设备"}上回答`) : SAY.elsewhere;
    return { outcome: "elsewhere", text: this.say(where) + (what ? `: ${this.say(what)}` : "") };
  }

  private async post(id: string, card: Card, request: Request): Promise<boolean> {
    try { await this.o.cards.post(id, request); } catch (error) { this.o.log?.(`a card was not sent yet: ${(error as Error).message}`); return false; }
    card.state = "open";
    await this.put(id, card);
    return true;
  }
  private async close(id: string, card: Card, result: Result) {
    // Never on its card yet: nothing to change there.
    const shown = card.state !== "sending";
    delete card.answer;
    Object.assign(card, { state: "closed", result, ...(shown ? { untold: true } : {}) });
    await this.put(id, card);
    if (shown) await this.tell(id, card);
  }
  private async tell(id: string, card: Card) {
    try { await this.o.cards.close(id, card.result!, card.title); } catch (error) { this.o.log?.(`a card was not updated yet: ${(error as Error).message}`); return; }
    delete card.untold;
    await this.put(id, card);
  }
}
