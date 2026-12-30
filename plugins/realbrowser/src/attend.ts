/**
 * What only the user can do in a page: a check for people, consent, a sign-in, or what an agent asks him to do. He is told at once
 * (Needs You, and from there Windows and the phone), in one sentence, with a click that leads to the page; PKM waits, notices by
 * itself when it is done, and never does it for him. One matter is one request, answered anywhere is gone everywhere. Inside a job
 * of Desktop Control the job tells him instead (job.ts gives it the status).
 */
import type { PluginContext } from "@pkm/sdk";
import { attentionOf, type AttentionItem, type AttentionOwnerResult, type AttentionResponse } from "@pkm/sdk/contracts/attention";
import { randomUUID } from "node:crypto";

export type Need = "check" | "consent" | "login" | "mfa" | "payment" | "requested";
export interface Takeover { id: string; kind: Need; what: string; where: { window: string; tab: string; url: string }; since: string; waits: string }
interface Open { id: string; kind: Need; window: string; tab: string; url: string; en: string; zh: string; from: string; knownAt: number; notifiedAt?: number; other?: { id: string; name: string } }
export interface AttendHost {
  ctx(): PluginContext;
  /** Bring the page into view: true when it is in front now. */
  front(window: string, tab: string): Promise<boolean>;
  /** What still stands in the way there; null: nothing. "gone": the tab is closed. "unknown": it does not say now. */
  still(window: string, tab: string, kind: Need): Promise<Need | null | "gone" | "unknown">;
  over(window: string, tab: string, how: "noticed" | "user" | "other" | "gone"): void;
  other(id: string): void;
  /** This window for the user alone, without any control. */
  byHand(window: string): Promise<void>;
  /** Whether that is possible here: there is a screen, and the browser is his. */
  canByHand(window: string): boolean;
  audit(entry: { op: string; window: string; tab: string; outcome: string; detail?: unknown }): void;
}
const LOOK_MS = 1000, PREFIX = "pkm.realbrowser/handoff:";
const siteOf = (url: string) => { try { return new URL(url).host.replace(/^www\./, ""); } catch { return "this page"; } };

const WORDS: Record<Need, (site: string, reason: string, hand: boolean) => [string, string]> = {
  check: (s, _r, hand) => [`${s} wants to know that a person is here. Do it yourself${hand ? ", or continue by hand only" : ""}.`, `${s} 想确认操作的是真人。请您自己完成${hand ? "，或者改为只用手操作" : ""}。`],
  consent: s => [`Choose what ${s} may do with cookies. PKM can do that for you from now on: My browser › Privacy.`, `请选择 ${s} 的 Cookie 设置。以后可以让 PKM 代劳：我的浏览器 › 隐私。`],
  login: s => [`Sign in on ${s}.`, `请登录 ${s}。`],
  mfa: s => [`Enter the code or confirm the sign-in on ${s}.`, `请在 ${s} 输入验证码或确认登录。`],
  payment: s => [`${s} asks for a payment. Look at it and pay yourself, or close it.`, `${s} 要求付款。请自行查看并付款，或关闭页面。`],
  requested: (s, r) => [r ? `${s}: ${r}`.slice(0, 200) : `Something on ${s} needs you.`, r ? `${s}：${r}`.slice(0, 200) : `${s} 上有事需要你处理。`],
};

export class Attend {
  private readonly open = new Map<string, Open>();
  private timer: NodeJS.Timeout | null = null;
  private looking = false;
  constructor(private readonly host: AttendHost) {}

  find(window: string, tab: string): Takeover | null { const o = this.open.get(`${window}:${tab}`); return o ? this.view(o) : null; }
  private view(o: Open): Takeover { return { id: o.id, kind: o.kind, what: o.en, where: { window: o.window, tab: o.tab, url: o.url }, since: new Date(o.knownAt).toISOString(), waits: "until the user did it; nothing happens in this tab before that" }; }

  /** Said once for each matter; the same again changes nothing. `other`: what the user can choose instead. */
  async needed(n: { window: string; tab: string; url: string; kind: Need; reason?: string; from: string; knownAt?: number; other?: { id: string; name: string } }): Promise<Takeover> {
    const key = `${n.window}:${n.tab}`, was = this.open.get(key);
    if (was?.kind === n.kind) return this.view(was);
    const [en, zh] = WORDS[n.kind](siteOf(n.url), (n.reason ?? "").replace(/\s+/g, " ").trim(), this.host.canByHand(n.window));
    const o: Open = { id: was?.id ?? randomUUID().slice(0, 13), kind: n.kind, window: n.window, tab: n.tab, url: n.url, en, zh, from: n.from, knownAt: n.knownAt ?? Date.now(), ...(n.other ? { other: n.other } : {}) };
    this.open.set(key, o);
    this.timer ??= setInterval(() => void this.look(), LOOK_MS);
    this.timer.unref?.();
    const site = siteOf(n.url);
    await attentionOf(this.host.ctx()).raise({ key: PREFIX + o.id, view: "pkm.realbrowser/browser", severity: "warn", requiresAction: true, reason: { en: en.slice(0, 200), "zh-hans": zh.slice(0, 200) },
      todo: { en: "PKM goes on by itself when it is done. If you do nothing, nothing happens there.", "zh-hans": "完成后 PKM 会自动继续。如果你不处理，那里不会发生任何事。" },
      ask: { kind: n.kind === "login" || n.kind === "mfa" ? "sign-in" : "continue", state: o.id, title: { en: `${site} needs you`, "zh-hans": `${site} 需要你处理` }, essence: { en, "zh-hans": zh }, from: { name: n.from }, canWait: false,
        actions: [{ id: "show", label: { en: "Show me", "zh-hans": "带我去" }, style: "plain", remote: "computer", detailsFirst: false }, ...(o.kind === "check" && this.host.canByHand(o.window) ? [{ id: "by-hand", label: { en: "By hand only (whole browser)", "zh-hans": "只用手操作（整个浏览器）" }, style: "plain" as const, remote: "computer" as const, detailsFirst: false }] : [{ id: "done", label: { en: "Done, go on", "zh-hans": "已完成，继续" }, style: "plain" as const, remote: "computer" as const, detailsFirst: false }]),
          ...(o.other ? [{ id: "other", label: { en: `Use ${o.other.name} instead`, "zh-hans": `改用 ${o.other.name}` }, style: "plain" as const, remote: "computer" as const, detailsFirst: false }] : [])] } } as AttentionItem).catch(() => undefined);
    o.notifiedAt = Date.now();
    this.host.audit({ op: "takeover", window: o.window, tab: o.tab, outcome: "asked", detail: { kind: o.kind, site, toldAfterMs: o.notifiedAt - o.knownAt } });
    this.tell(o, "needed");
    return this.view(o);
  }
  private tell(o: Open, state: "needed" | "done" | "gone") {
    void this.host.ctx().publish("realbrowser.takeover", { id: o.id, state, kind: o.kind, what: o.en, window: o.window, tab: o.tab, knownAt: o.knownAt, notifiedAt: o.notifiedAt }, { durable: false }).catch(() => undefined);
  }

  /** Whether he has done it: looked at, not asked. */
  private async look() {
    if (this.looking) return;
    this.looking = true;
    try {
      for (const o of [...this.open.values()]) {
        const now = await this.host.still(o.window, o.tab, o.kind).catch(() => "unknown" as const);
        if (now === "gone") await this.end(o.window, o.tab, "gone");
        else if (now === null) await this.end(o.window, o.tab, "noticed");
        // Another matter in the same page (first the check, then a sign-in): the same request, with the new words.
        else if (now !== "unknown" && now !== o.kind) await this.needed({ ...o, kind: now, knownAt: Date.now() });
      }
    } finally { this.looking = false; }
  }
  async end(window: string, tab: string, how: "noticed" | "user" | "other" | "gone") {
    const key = `${window}:${tab}`, o = this.open.get(key);
    if (!o) return;
    this.open.delete(key);
    if (!this.open.size && this.timer) { clearInterval(this.timer); this.timer = null; }
    this.host.audit({ op: "takeover", window, tab, outcome: how === "gone" ? "gone" : "done", detail: { kind: o.kind, how, afterMs: Date.now() - o.knownAt } });
    this.host.over(window, tab, how);
    this.tell(o, how === "gone" ? "gone" : "done");
    await attentionOf(this.host.ctx()).clear(PREFIX + o.id).catch(() => undefined);
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; this.open.clear(); }

  /** His answer in Needs You. */
  async respond(a: AttentionResponse): Promise<AttentionOwnerResult> {
    const o = [...this.open.values()].find(x => PREFIX + x.id === a.key);
    if (!o) return { state: "done", message: { en: "This is done already.", "zh-hans": "已经完成了。" } };
    if (a.action === "show") return await this.host.front(o.window, o.tab) ? { state: "done", open: true } : { state: "done", open: true, message: { en: "The page is in Tools › Browser › My browser.", "zh-hans": "页面在 工具 › 浏览器 › 我的浏览器 中。" } };
    if (a.action === "by-hand") {
      try { await this.host.byHand(o.window); } catch (error) { return { state: "done", message: { en: (error as Error).message.slice(0, 200), "zh-hans": (error as Error).message.slice(0, 200) } }; }
      await this.end(o.window, o.tab, "user");
    } else if (a.action === "other" && o.other) { this.host.other(o.other.id); await this.end(o.window, o.tab, "other"); }
    else await this.end(o.window, o.tab, "user");
    return { state: "done" };
  }
}
