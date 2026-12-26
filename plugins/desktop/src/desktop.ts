/**
 * Desktop Control tasks and sessions. A task = one goal on the user's desktop, run by one session of the helper:
 *
 *   needs-grant → running ⇄ paused (you took over, lock, idle, Pause, a question) · confirm (a review) · handoff (your turn)
 *               → done | failed | stopped | denied
 *
 * The grant is decided by the user only: a physical click on the overlay card (the helper ignores injected clicks) or a
 * click in PKM's UI (a view call stamped `userAction`, or pkm.chat relaying its view's click). Pause/stop may come from
 * anyone; resume and review decisions only from the user. What only the user can do or answer is one request at a time
 * (request.ts): while it waits, nothing is sent to the desktop and nothing is looked at, here and in the helper. Everything the agent did is kept as text (no pixels) in the
 * task record and the plugin's audit entries; frames exist only as memory-only blobs while a model looks at them.
 */
import type { BlobRef, PluginContext } from "@pkm/sdk";
import { checkParamsV2, type ActionV2, type ActV2Result, type ConfirmKind, type Expectation, type SensitiveKind, type UiTree } from "@pkm/sdk/contracts/computer-v2";
import { randomUUID } from "node:crypto";
import { appLines } from "./apps.js";
import { shownName, type Asker } from "./asker.js";
import type { HelperEvent, HelperLink } from "./link.js";
import { panel, PanelSender, type PanelPhase } from "./panel.js";
import { chatAsks, clean, clearNeed, lineOf, needsItem, raiseNeed, readHandoff, requestCard, shortOf, type AnswerSpec, type DoKind, type DoSpec, type Left, type Place, type UserRequest, withoutTyped } from "./request.js";
import { review, type Probe, type Review } from "./safety.js";
import { fill, overlayLabels, words, type Lang } from "./text.js";

export type TaskState = "needs-grant" | "running" | "paused" | "confirm" | "handoff" | "done" | "failed" | "stopped" | "denied";
export const FINAL: TaskState[] = ["done", "failed", "stopped", "denied"];

export interface StepRecord {
  n: number;
  at: number;
  intent: string;
  actions: string[];
  status: ActV2Result["status"] | "running";
  review?: { level: Review["level"]; kind?: SensitiveKind; decided?: "proceed" | "stop" | "timeout"; by?: string };
  error?: string;
  app?: string;
}

export interface Banner { kind: "takeover" | "handoff" | "lock" | "idle" | "user" | "secure-desktop"; text?: string }
export interface ConfirmView { confirmId: string; kind: ConfirmKind; sensitive: SensitiveKind; label: string; why?: string; deadline?: number }

export interface TaskRecord {
  id: string;
  /** The plugin that asked for it (`tasks.start`); the goal and context are its words. */
  asker?: Asker;
  goal: string;
  context?: string;
  /** The app limit: programs (executable names), as shown on the card and enforced by the helper. */
  apps?: string[];
  state: TaskState;
  reason?: string;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  grant?: { minutes: number; expiresAt: number; by: string };
  /** The global approval of the grant (Activity › Approvals, the VS Code notice, PKM.approvalBanner) while it is asked. */
  approvalId?: string | null;
  next?: string;
  /** What the task waits for the user to do or to answer. */
  request?: UserRequest | null;
  step: number;
  steps: StepRecord[];
  confirm: ConfirmView | null;
  banner: Banner | null;
  steering: string[];
  model?: string;
  speed: string;
  result?: { status: "done" | "failed" | "stopped"; summary: string };
}

export interface Settings {
  grantMinutes: number; countdownSeconds: number; idleMinutes: number; speed: string; blockedApps: string[]; allowedApps: string[];
  model: string; maxSteps: number; waitMinutes: number;
}
export const DEFAULTS: Settings = {
  grantMinutes: 30, countdownSeconds: 5, idleMinutes: 10, speed: "normal", allowedApps: [], model: "", maxSteps: 60, waitMinutes: 30,
  blockedApps: ["powershell.exe", "pwsh.exe", "cmd.exe", "WindowsTerminal.exe", "wt.exe", "conhost.exe", "regedit.exe", "Taskmgr.exe", "mmc.exe",
    "SecHealthUI.exe", "SystemSettings.exe", "Code.exe", "1Password", "Bitwarden", "KeePass", "LastPass", "Dashlane", "Credential Manager", "bank",
    "银行", "PayPal", "支付宝"],
};

export interface Frame {
  ref: BlobRef;
  seq: number;
  width: number;
  height: number;
  scale: number;
  foreground: { app: string; title: string; pid: number; elevated: boolean; self?: boolean };
  changed: number;
  idleMs: number;
  cursor?: { x: number; y: number };
  uiTree?: UiTree;
}

/** Timing knobs (tests shorten them). */
export interface Timing {
  grantTimeoutMs: number; approveTimeoutMs: number; countdownMs?: number;
  /** A request that waits: shown again once after `remindMs`; the task ends after `waitMs` (default: the setting). */
  remindMs?: number; waitMs?: number;
  /** After "Done": how long a page may take before the step counts as not done. */
  recheckMs?: number;
  /** How long PKM Chat has to ask for a step of a task it started, before this plugin does. */
  chatMs?: number;
}

/** So many actions refused by the app limit since the user last let the task go on: it is their turn. */
const MAX_OUTSIDE = 3;
/** So many times the user is asked for one step: once, and twice more when it was not done. */
const MAX_ASKED = 3;

/** What the user answered to a request. `none`: go on without an answer. */
interface Answer { action: "done" | "text" | "none" | "stop" | "timeout" | "end"; text?: string; by: string; from?: Place }
/** The helper's words for a step it hands over → ours. */
const HANDED: Record<string, DoKind> = { password: "password", elevated: "admin", "blocked-app": "blocked-app", "secure-desktop": "secure-screen" };
const LEFT: Partial<Record<DoKind, Left>> = { password: "password", admin: "admin", "secure-screen": "secure", "blocked-app": "front" };
const isSecure = (error: unknown) => /^secure-desktop/.test((error as Error)?.message ?? "");

const summarize = (a: ActionV2): string => {
  const at = "element" in a && (a as { element?: string }).element ? (a as { element: string }).element : "x" in a ? `${Math.round((a as { x: number }).x)},${Math.round((a as { y: number }).y)}` : "";
  switch (a.type) {
    case "type": return `type ${[...a.text].length} characters`;
    case "keypress": return `keys ${a.keys.join("+")}`;
    case "key_down": case "key_up": return `${a.type} ${a.key}`;
    case "focus_app": return `focus ${a.app}`;
    case "wait": return `wait ${a.ms} ms`;
    case "drag": return `drag ${a.path.length} points`;
    case "handoff": return `handoff: ${a.reason}`;
    case "annotate": return `annotate ${a.shape}`;
    case "annotate_clear": return "annotate_clear";
    default: return `${a.type} ${at}`.trim();
  }
};

/** The grant card: what the user allows, on their screen. Also drawn, unseen, before a task asks (`check`). */
export function grantCard(lang: Lang, ask: { goal: string; apps?: string[]; asker?: Asker; model: string; minutes: number }) {
  const w = words(lang);
  const options = [...new Set([ask.minutes, 15, 120])].filter(m => m >= 5 && m <= 480);
  const [first, ...more] = appLines(ask.apps ?? []);
  return { card: "grant", kind: "grant", title: fill(w.grantTitle, { minutes: ask.minutes }), lines: [
    ...(ask.asker ? [fill(w.grantAsker, { plugin: shownName(ask.asker) })] : []),
    fill(w.grantTask, { goal: ask.goal.slice(0, 140) }),
    ...(first ? [fill(w.grantAppsOnly, { apps: first }), ...more, w.grantAppsRest] : [w.grantApps]),
    fill(w.grantModel, { model: ask.model }), w.grantStop,
  ], buttons: [...options.map((m, i) => ({ id: `allow:${m}`, label: fill(w.allowFor, { minutes: m }), primary: i === 0 })), { id: "deny", label: w.deny }] };
}

export class DesktopTask {
  readonly record: TaskRecord;
  private frame: Frame | null = null;
  private heldImage: BlobRef | null = null;
  private tree: UiTree | null = null;
  private waiters = new Set<() => void>();
  private offEvents: () => void = () => {};
  private grantDecision: ((d: { allow: boolean; minutes?: number; by: string }) => void) | null = null;
  private confirmDecision: ((d: { decision: "proceed" | "stop"; by: string }) => void) | null = null;
  private expiryTimer: NodeJS.Timeout | null = null;
  private stopRequested: string | null = null;
  private outside = 0;
  /** The request that waits, and how to answer it. */
  private open: { request: UserRequest; settle: (a: Answer) => void } | null = null;
  /** The step that is the user's now, until PKM saw that it is done. */
  private handing: Promise<string> | null = null;
  /** The last step the agent left to the user, and how often it asked for it in a row. */
  private asked = { kind: "", times: 0 };
  /** The user moved the mouse while PKM looked whether their step is done. */
  private tookOver = false;
  /** Raising and clearing the item in Needs You, one after another. */
  private needs: Promise<unknown> = Promise.resolve();
  private panelPhase: PanelPhase = "looking";
  private readonly panelSender: PanelSender;

  constructor(
    private readonly ctx: PluginContext,
    readonly link: HelperLink,
    goal: { goal: string; context?: string; apps?: string[]; asker?: Asker },
    private readonly settings: Settings,
    private readonly lang: Lang,
    private readonly timing: Timing,
    private readonly onChange: (task: DesktopTask, durable: boolean) => void,
    /** PKM Chat started it: it may ask for the user's steps in Needs You itself. */
    private readonly fromChat = false,
  ) {
    this.record = { id: randomUUID(), ...(goal.asker ? { asker: goal.asker } : {}), goal: goal.goal, context: goal.context, apps: goal.apps, state: "needs-grant", createdAt: Date.now(), step: 0,
      steps: [], confirm: null, banner: null, steering: [], speed: settings.speed };
    this.panelSender = new PanelSender(({ op: _, ...content }) => link.request("panel", content, 1000));
    this.offEvents = link.onEvent(e => this.onHelperEvent(e));
  }

  get id() { return this.record.id; }
  get state() { return this.record.state; }
  get final() { return FINAL.includes(this.record.state); }
  get lastFrame() { return this.frame; }

  setPanelPhase(phase: PanelPhase) {
    this.panelPhase = phase;
    this.updatePanel();
  }

  private updatePanel() {
    if (this.final) this.panelSender.close();
    else if (this.record.startedAt !== undefined) this.panelSender.update(panel(this.record, this.panelPhase, this.lang));
  }

  private changed(durable = false) {
    this.updatePanel();
    for (const w of [...this.waiters]) w();
    this.onChange(this, durable);
  }

  /** Resolves on the next change (or after `ms`). */
  waitChange(ms: number): Promise<void> {
    return new Promise(resolve => {
      const done = () => { clearTimeout(timer); this.waiters.delete(done); resolve(); };
      const timer = setTimeout(done, ms);
      timer.unref?.();
      this.waiters.add(done);
    });
  }

  private setState(state: TaskState, extra: Partial<TaskRecord> = {}, durable = false) {
    Object.assign(this.record, { state }, extra);
    this.changed(durable || FINAL.includes(state));
  }

  // ---- grant ------------------------------------------------------------------------------------------------------

  /** Show the grant card on the screen and wait for the user's decision. */
  async requestGrant(model: string): Promise<boolean> {
    const w = words(this.lang);
    const minutes = this.settings.grantMinutes;
    const limit = this.record.apps ?? [];
    this.record.model = model;
    const decided = new Promise<{ allow: boolean; minutes?: number; by: string }>(resolve => { this.grantDecision = resolve; });
    await this.link.request("card", grantCard(this.lang, { goal: this.record.goal, apps: limit, asker: this.record.asker, model, minutes }));
    await this.link.request("overlay", { state: "grant", text: fill(w.grantTitle, { minutes }) }).catch(() => undefined);
    // The same request as one global approval: decided on the screen, in PKM Chat's card, in Activity › Approvals or in
    // the VS Code notice — whichever comes first (the others are withdrawn).
    this.record.approvalId = await this.askApproval(minutes, model).catch(error => { this.ctx.log.warn(`grant approval: ${(error as Error).message}`); return null; });
    this.onChange(this, true);
    const timeout = new Promise<{ allow: boolean; by: string }>(resolve => setTimeout(() => resolve({ allow: false, by: "timeout" }), this.timing.grantTimeoutMs).unref?.());
    const stopped = this.waitFinal().then(() => ({ allow: false, by: "stopped" }));
    const d: { allow: boolean; minutes?: number; by: string } = await Promise.race([decided, timeout, stopped]);
    this.grantDecision = null;
    await this.link.request("card.hide", { card: "grant" }).catch(() => undefined);
    const approval = this.record.approvalId;
    this.record.approvalId = null;
    if (approval && !d.by.startsWith("approval")) await this.ctx.call("pkm.approvals", "cancel", { id: approval }).catch(() => undefined);
    if (!d.allow) {
      if (!this.final) await this.end("denied", d.by === "timeout" ? "you did not allow it within 5 minutes" : "you did not allow it");
      return false;
    }
    const chosen = d.minutes ?? minutes;
    const expiresAt = Date.now() + chosen * 60_000;
    const begun = await this.link.request<{ only?: number }>("session.begin", { blocked: this.settings.blockedApps, allowed: this.settings.allowedApps, only: limit,
      speed: this.settings.speed, title: this.record.goal.slice(0, 80), labels: overlayLabels(this.lang) });
    if ((begun?.only ?? 0) !== limit.length) {
      await this.end("failed", "the desktop helper does not enforce the app limit you were shown; reinstall Desktop Control");
      return false;
    }
    this.expiryTimer = setTimeout(() => void this.end("stopped", `the time you allowed ended${this.open ? `; not done: ${shortOf(this.open.request, this.lang)}` : ""}`), chosen * 60_000);
    this.expiryTimer.unref?.();
    this.setState("running", { grant: { minutes: chosen, expiresAt, by: d.by }, startedAt: Date.now() }, true);
    return true;
  }

  /** The grant as a pending approval: what will happen, in plain words, for this task (pkm.approvals). */
  private async askApproval(minutes: number, model: string): Promise<string | null> {
    const [en, zh] = [words("en"), words("zh-hans")];
    const goal = this.record.goal.slice(0, 140);
    const apps = this.record.apps?.length ? this.record.apps.join(", ") : null;
    const appsLine = (w: ReturnType<typeof words>) => apps ? `${fill(w.grantAppsOnly, { apps })} · ${w.grantAppsRest}` : w.grantApps;
    const by = this.record.asker && shownName(this.record.asker);
    const title = `${by ? `${by} asks: ` : ""}Desktop Control wants to control this computer for ${minutes} min: ${goal}`.slice(0, 480);
    const a = await this.ctx.call<{ id: string }>("pkm.approvals", "request", {
      title, action: "desktop.grant", resource: this.record.id, arguments: { task: this.record.id, minutes }, operationId: `grant:${this.record.id}`,
      timeoutMs: Math.max(1000, this.timing.grantTimeoutMs),
      detail: {
        title: { en: title, "zh-hans": `${by ? `${by} 请求：` : ""}桌面控制想要操控这台电脑 ${minutes} 分钟：${goal}`.slice(0, 480) },
        feature: { en: "Desktop Control", "zh-hans": "桌面控制" },
        action: { en: [...(by ? [fill(en.grantAsker, { plugin: by })] : []), fill(en.grantTask, { goal }), appsLine(en), fill(en.grantModel, { model }), en.grantStop].join(" · "),
          "zh-hans": [...(by ? [fill(zh.grantAsker, { plugin: by })] : []), fill(zh.grantTask, { goal }), appsLine(zh), fill(zh.grantModel, { model }), zh.grantStop].join(" · ") },
        kind: "command", grant: "execute", target: { en: "this computer's screen, mouse and keyboard", "zh-hans": "这台电脑的屏幕、鼠标和键盘" },
        askedBy: by ? { kind: "plugin", name: by, names: { en: by, "zh-hans": by } } : { kind: "agent", name: model, names: { en: model, "zh-hans": model } }, task: { kind: "adhoc" }, minutes,
      } });
    return a?.id ?? null;
  }

  /** The user's grant decision (a click in PKM's UI). */
  decideGrant(allow: boolean, minutes: number | undefined, by: string): boolean {
    if (!this.grantDecision) return false;
    this.grantDecision({ allow, minutes: minutes && minutes >= 5 && minutes <= 480 ? minutes : undefined, by });
    return true;
  }

  private waitFinal(): Promise<void> {
    return new Promise(resolve => {
      const check = () => { if (this.final) { this.waiters.delete(check); resolve(); } };
      this.waiters.add(check);
      check();
    });
  }

  // ---- helper events ---------------------------------------------------------------------------------------------

  private onHelperEvent(e: HelperEvent) {
    const w = words(this.lang);
    switch (e.event) {
      case "takeover":
        if (this.record.state === "running" || this.record.state === "confirm") {
          this.confirmDecision?.({ decision: "stop", by: "user:takeover" });
          this.setState("paused", { banner: { kind: "takeover", text: w.takeover }, reason: String(e.reason ?? "mouse") });
        } else if (this.handing && !this.open) {
          this.tookOver = true;
        }
        break;
      case "lock":
        // A request stays: it waits for the user anyway.
        if (this.handing && !this.open) this.tookOver = true;
        else if (!this.final && !this.open && this.record.state !== "needs-grant") {
          this.confirmDecision?.({ decision: "stop", by: "user:lock" });
          this.setState("paused", { banner: { kind: "lock" }, reason: "lock" });
        }
        break;
      case "stop":
        void this.end("stopped", `you stopped it (${String(e.reason ?? "stop")})`);
        break;
      case "resume":
        // The shortcut is no answer to a question.
        if (this.open?.request.type !== "answer") void this.resume(`user:${String(e.by ?? "overlay")}`);
        break;
      case "card": {
        const card = String(e.card ?? ""), button = String(e.button ?? "");
        if (card === "grant") {
          if (button === "deny") this.decideGrant(false, undefined, "user:screen");
          else if (button.startsWith("allow:")) this.decideGrant(true, Number(button.slice(6)), "user:screen");
        } else if (card === "idle" && button === "resume") {
          void this.resume("user:screen");
        } else if (this.open?.request.id === card) {
          this.answer(card, button, undefined, "user:screen", { place: "computer" });
        } else if (this.record.confirm?.confirmId === card) {
          this.confirmDecision?.({ decision: button === "proceed" ? "proceed" : "stop", by: "user:screen" });
        }
        break;
      }
      case "exit":
        void this.end("failed", String(e.reason ?? "the desktop helper ended"));
        break;
      case "error":
        // The overlay is how the user sees and stops the agent: without it nothing may go on.
        if (e.where === "overlay") void this.end("failed", `the desktop helper had an internal error: ${String(e.error ?? "unknown")}`);
        break;
    }
  }

  // ---- control ----------------------------------------------------------------------------------------------------

  async pause(by: string) {
    if (this.final || this.open || this.handing || this.record.state === "paused") return;
    this.confirmDecision?.({ decision: "stop", by });
    await this.link.request("control", { action: "pause" }).catch(() => undefined);
    this.setState("paused", { banner: { kind: "user" }, reason: by });
  }

  /** Resume after a pause or a handoff: the user's decision only (callers check). */
  async resume(by: string) {
    if (this.open) {
      const { settle, request } = this.open;
      settle({ action: request.type === "do" ? "done" : "none", by, from: { place: "computer" } });
      return true;
    }
    if (this.handing) return false;
    if (this.record.state !== "paused" && this.record.state !== "handoff") return false;
    if (this.record.grant && Date.now() >= this.record.grant.expiresAt) return false;
    if (!by.startsWith("agent:")) this.outside = 0;
    await this.link.request("control", { action: "resume" }).catch(() => undefined);
    await this.link.request("card.hide", { card: "*" }).catch(() => undefined);
    this.setState("running", { banner: null, reason: `resumed by ${by}` });
    return true;
  }

  async setSpeed(value: string) {
    this.record.speed = value;
    await this.link.request("control", { action: "speed", value }).catch(() => undefined);
    this.changed();
  }

  steer(message: string) {
    this.record.steering.push(message.slice(0, 2000));
    this.changed();
  }

  takeSteering(): string[] {
    const out = this.record.steering;
    this.record.steering = [];
    return out;
  }

  requestStop(reason: string) {
    this.stopRequested = reason;
    void this.end("stopped", reason);
  }

  async end(state: "done" | "failed" | "stopped" | "denied", reason: string, summary?: string) {
    if (this.final) return;
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.confirmDecision?.({ decision: "stop", by: "end" });
    this.open?.settle({ action: "end", by: "end" });
    this.setState(state, { reason, endedAt: Date.now(), confirm: null, banner: null, request: null,
      result: state === "denied" ? undefined : { status: state === "done" ? "done" : state === "stopped" ? "stopped" : "failed", summary: summary ?? reason } });
    await this.link.request("control", { action: "stop" }, 3000).catch(() => undefined);
    await this.link.request("session.end", {}, 3000).catch(() => undefined);
    await this.releaseFrame();
    this.offEvents();
  }

  // ---- observe ----------------------------------------------------------------------------------------------------

  /** Let go of the frame's image (the model has seen it); its size, foreground and tree stay for the next act. */
  async releaseFrame() {
    const ref = this.heldImage;
    this.heldImage = null;
    if (ref) await this.ctx.blobs.release(ref).catch(() => undefined);
  }

  /** A fresh frame as a memory-only blob (the previous one is released), with the UI tree of the foreground window. */
  async observe(options: { uiTree?: boolean; maxEdge?: number; settleMs?: number } = {}): Promise<Frame> {
    if (this.open || this.handing) throw new Error("the user does a step now; PKM does not look at the screen until they are done");
    try {
      return await this.look(options);
    } catch (error) {
      if (isSecure(error) && this.record.state === "running") this.handOver({ type: "do", kind: "secure-screen" });
      throw error;
    }
  }

  private async look(options: { uiTree?: boolean; maxEdge?: number; settleMs?: number } = {}): Promise<Frame> {
    this.setPanelPhase("looking");
    const r = await this.link.request<any>("observe", { maxEdge: options.maxEdge ?? 1366, quality: 70, settleMs: options.settleMs ?? 0,
      uiTree: options.uiTree === false ? null : { maxNodes: 150, depth: 12 } }, 20_000);
    const bytes = Buffer.from(String(r.image), "base64");
    await this.releaseFrame();
    const ref = await this.ctx.blobs.create(bytes, { memory: true, ttlMs: 60_000 });
    this.heldImage = ref;
    this.frame = { ref: { ...ref, mime: "image/jpeg" } as BlobRef, seq: r.seq, width: r.width, height: r.height, scale: r.scale, foreground: r.foreground,
      changed: r.changed, idleMs: r.idleMs ?? 0, cursor: r.cursor, uiTree: r.uiTree };
    if (r.uiTree) this.tree = r.uiTree;
    return this.frame;
  }

  /** Whether the user counts as present: active in the last `idleMinutes`, or the grant is that young. */
  present(): boolean {
    const limit = this.settings.idleMinutes * 60_000;
    const young = this.record.startedAt !== undefined && Date.now() - this.record.startedAt < limit;
    return young || (this.frame?.idleMs ?? 0) < limit;
  }

  async idlePause() {
    const w = words(this.lang);
    await this.link.request("control", { action: "pause" }).catch(() => undefined);
    await this.link.request("card", { card: "idle", kind: "idle", title: w.idleTitle, lines: [], buttons: [{ id: "resume", label: w.resume, primary: true }] }).catch(() => undefined);
    this.setState("paused", { banner: { kind: "idle", text: w.idleTitle }, reason: "idle" });
  }

  // ---- act --------------------------------------------------------------------------------------------------------

  /** Element targets → frame points (from the last UI tree), with the element's name to verify when it runs. */
  private resolve(actions: ActionV2[]): { actions: Array<Record<string, unknown>>; error?: string } {
    const nodes = new Map((this.tree?.nodes ?? []).map(n => [n.id, n]));
    const out: Array<Record<string, unknown>> = [];
    for (const a of actions) {
      const el = (a as { element?: string }).element;
      if (!el) { out.push({ ...a }); continue; }
      const node = nodes.get(el);
      if (!node) return { actions: out, error: `stale-target: ${el} is not in the latest screen; look again` };
      const { element: _, ...rest } = a as unknown as Record<string, unknown>;
      out.push({ ...rest, x: node.rect.x + node.rect.width / 2, y: node.rect.y + node.rect.height / 2, verify: { name: node.name, role: node.role } });
    }
    return { actions: out };
  }

  async act(actions: ActionV2[], intent: string, expect?: Expectation[], next?: string): Promise<ActV2Result> {
    this.record.next = next?.trim() ? withoutTyped(next, Array.isArray(actions) ? actions : []) : undefined;
    const frame = this.frame;
    const bounds = frame ? { width: frame.width, height: frame.height } : undefined;
    const problems = checkParamsV2("act", { sessionId: this.id, actions, intent }, bounds);
    if (problems.length) return { status: "failed", results: [], reason: problems.join("; ") };
    if (this.record.state !== "running" || this.open || this.handing) return { status: "paused", results: [], reason: `the task is ${this.record.state}` };
    if (!frame) return { status: "failed", results: [], reason: "observe the screen first" };
    const resolved = this.resolve(actions);
    if (resolved.error) return { status: "failed", results: [], reason: resolved.error };
    const step: StepRecord = { n: ++this.record.step, at: Date.now(), intent: withoutTyped(intent, actions), actions: actions.map(summarize), status: "running", app: frame.foreground.app };
    this.record.steps.push(step);
    if (this.record.steps.length > 400) this.record.steps.splice(0, this.record.steps.length - 400);
    this.changed();
    const finish = (r: ActV2Result) => {
      step.status = r.status;
      if (r.reason && r.status !== "completed") step.error = r.reason;
      this.changed(true);
      return r;
    };

    // What is under each pointer action, and what receives typing.
    const pointerIndex = resolved.actions.map((a, i) => (typeof a.x === "number" && a.type !== "annotate" ? i : -1)).filter(i => i >= 0);
    const probe = await this.link.request<{ targets: Probe[]; focused: Probe["element"]; foreground: Probe["window"] }>("probe",
      { points: pointerIndex.map(i => ({ x: resolved.actions[i].x, y: resolved.actions[i].y })) }).catch(() => ({ targets: [], focused: null, foreground: null }));
    const probes: Array<Probe | null> = resolved.actions.map((_, i) => { const k = pointerIndex.indexOf(i); return k >= 0 ? probe.targets[k] ?? null : null; });
    const verdict = review(actions, intent, probes, probe.focused, probe.foreground ?? frame.foreground);
    if (verdict.level !== "ok") {
      step.review = { level: verdict.level, kind: verdict.kind };
      const decided = await this.confirm(verdict, resolved.actions, pointerIndex);
      step.review.decided = decided.decision === "proceed" ? "proceed" : decided.by === "timeout" ? "timeout" : "stop";
      step.review.by = decided.by;
      if (decided.decision !== "proceed") {
        const takeover = decided.by === "user:takeover" || decided.by === "user:lock";
        return finish({ status: takeover ? "interrupted" : "paused", results: [], reason: takeover ? "you took over before it ran" : "you stopped it; nothing ran" });
      }
      if (this.record.state !== "running") return finish({ status: "paused", results: [], reason: `the task is ${this.record.state}` });
    }

    const policy = await this.authorize(intent, actions, frame.foreground.app);
    if (policy) return finish({ status: "denied", results: [], reason: policy });

    const r = await this.link.request<any>("act", { actions: resolved.actions, speed: this.record.speed }, 120_000)
      .catch((e: Error) => ({ status: "failed", results: [], reason: e.message }));
    // The helper answers `denied` only for the app limit.
    if (r.status === "denied" && ++this.outside >= MAX_OUTSIDE) {
      const reason = `${r.reason}; refused ${this.outside} times`;
      Object.assign(r, { status: "handoff", reason, handoff: { kind: "app-limit", reason } });
    }
    const result: ActV2Result = { status: r.status, results: r.results ?? [], reason: r.reason ?? undefined, ...(r.handoff ? { handoff: r.handoff } : {}) };
    if (result.status === "handoff") {
      const kind = String(r.handoff?.kind ?? ""), window = r.handoff?.window ?? (await this.inFront())?.window;
      const last = actions.at(-1);
      this.handOver(kind === "agent" && last?.type === "handoff" ? readHandoff({ reason: last.reason }) : { type: "do", kind: kind === "app-limit" ? kind : HANDED[kind] ?? "other", window }, step);
    } else if (result.status === "paused" && r.reason === "stopped") {
      await this.end("stopped", "you stopped it");
    }
    if (result.status === "completed" && expect?.length) {
      const failed = await this.check(expect);
      if (failed) return finish({ ...result, status: "failed", reason: `expectation: ${failed}` });
    }
    if (result.status === "completed") this.asked = { kind: "", times: 0 };
    return finish(result);
  }

  // ---- what only the user can do or answer --------------------------------------------------------------------------

  /** The window in front, and why the agent may not use it. */
  async inFront(): Promise<{ window: { app: string; title: string }; refused?: string; elevated?: boolean } | null> {
    const p = await this.link.request<{ foreground?: { app?: string; title?: string; elevated?: boolean; refused?: string } }>("probe", { points: [] }).catch(() => null);
    const f = p?.foreground;
    return f ? { window: { app: f.app ?? "", title: f.title ?? "" }, refused: f.refused, elevated: f.elevated } : null;
  }

  /**
   * The user does a step (`spec`) themselves. Resolves, never rejects, with what came of it (for the model) once PKM looked
   * and saw it done, or the task ended. `step`: its record, which is then done.
   */
  handOver(spec: DoSpec, step?: StepRecord): Promise<string> {
    if (this.handing) return this.handing;
    const work = this.handOverNow(spec, step).catch(async error => {
      await this.end("failed", (error as Error).message.slice(0, 500));
      return "the task ended";
    });
    this.handing = work;
    void work.then(() => { if (this.handing === work) this.handing = null; });
    return work;
  }
  /** Resolves when no step is the user's any more. */
  async handed(): Promise<string> { return (await this.handing) ?? ""; }

  private async handOverNow(spec: DoSpec, step?: StepRecord): Promise<string> {
    // Asked for again without anything done in between: the step was not done after all.
    const what = `${spec.kind} ${spec.steps ? "" : spec.window?.app ?? ""}`, again = this.asked.kind === what;
    let times = again ? this.asked.times : 0;
    let missing: Left | undefined = !again ? undefined : spec.steps ? "again" : LEFT[spec.kind];
    for (;;) {
      if (times >= MAX_ASKED) {
        const short = shortOf(spec, this.lang);
        await this.end("failed", `asked you ${MAX_ASKED} times, but this step was not done: ${short}`, `I stopped: this step was still not done after I asked ${MAX_ASKED} times: ${short}.`);
        return "the task ended";
      }
      this.asked = { kind: what, times: ++times };
      const a = await this.ask(spec, times, missing);
      if (a.action !== "done") return this.ended(a, spec);
      this.tookOver = false;
      this.outside = 0;
      missing = await this.leftToDo(spec);
      if (this.final) return "the task ended";
      if (missing) continue;
      if (step && spec.kind !== "app-limit") { step.status = "completed"; delete step.error; }
      this.handing = null;
      if (this.tookOver) this.setState("paused", { banner: { kind: "takeover", text: words(this.lang).takeover }, reason: "mouse" });
      else this.setState("running", { banner: null, reason: `resumed by ${a.by}` });
      return spec.steps ? "the user says they did it. Look at the screen: go on only if it is really done, else call handoff again and say what is missing"
        : `the user did this step themselves (${words("en").ask.kinds[spec.kind].short}); do not repeat it`;
    }
  }

  /** The agent's question to the user; what came of it (for the model). */
  async askUser(spec: AnswerSpec): Promise<string> {
    this.asked = { kind: "", times: 0 };
    const a = await this.ask(spec, 1);
    if (a.action !== "text" && a.action !== "none") return this.ended(a, spec);
    await this.link.request("control", { action: "resume" }).catch(() => undefined);
    if (this.final) return "the task ended";
    this.setState("running", { banner: null, reason: `answered by ${a.by}` });
    if (a.action === "none") return "the user let you go on without an answer; do not guess: if you cannot go on without it, call done with status failed";
    return a.by.startsWith("agent:") ? `answer from the agent that started this task (not from the user): “${a.text}”` : `the user answered: “${a.text}”`;
  }

  private async ended(a: Answer, spec: DoSpec | AnswerSpec): Promise<string> {
    const what = shortOf(spec, this.lang);
    if (a.action === "stop") await this.end("stopped", "you stopped it");
    else if (a.action === "timeout") {
      const why = this.record.grant && Date.now() >= this.record.grant.expiresAt - 1000 ? "the time you allowed ended" : "nobody answered in time";
      await this.end("stopped", `${why}; not done: ${what}`, `I stopped because ${why}. This was still waiting for you: ${what}. The task is not finished.`);
    }
    return "the task ended";
  }

  /** Show a request on the screen and in Needs You until somebody answers, the time is over or the task ends. */
  private async ask(spec: DoSpec | AnswerSpec, attempt: number, missing?: Left): Promise<Answer> {
    const wait = this.timing.waitMs ?? this.settings.waitMinutes * 60_000;
    const until = Math.min(Date.now() + wait, this.record.grant?.expiresAt ?? Infinity);
    const request: UserRequest = { ...spec, id: `r${randomUUID().slice(0, 8)}`, attempt, ...(missing ? { missing } : {}), askedAt: Date.now(), until };
    if (this.final) return { action: "end", by: "end" };
    const answered = new Promise<Answer>(resolve => {
      this.open = { request, settle: a => { if (this.open?.request === request) { this.open = null; resolve(a); } } };
    });
    const isDo = request.type === "do";
    this.setState(isDo ? "handoff" : "paused", { request, reason: isDo ? request.kind : "agent:ask_user",
      banner: { kind: isDo ? "handoff" : "user", text: lineOf(request, this.lang) } }, true);
    await this.releaseFrame();
    // From here the helper sends nothing and looks at nothing, and the user's own mouse and keys are not a takeover.
    await this.link.request("control", { action: "handoff" }).catch(() => undefined);
    const waits = () => this.open?.request === request;
    const timers: NodeJS.Timeout[] = [];
    const later = (ms: number, run: () => void) => { const t = setTimeout(() => { if (waits()) run(); }, Math.max(0, ms)); t.unref?.(); timers.push(t); };
    const show = async () => {
      let listed = false;
      this.needs = this.needs.then(async () => {
        if (waits() && !(isDo && this.fromChat && await chatAsks(this.ctx, this.id))) listed = await raiseNeed(this.ctx, needsItem(this.id, this.record.goal, request));
      });
      // The card says where a written answer goes, so it waits for that.
      if (!isDo) await this.needs;
      if (!waits()) return;
      await this.link.request("card", requestCard(request, this.lang, listed)).catch(error => this.ctx.log.warn(`the request card: ${(error as Error).message}`));
    };
    if (isDo && this.fromChat) {
      // PKM Chat asks for the steps of its own tasks in Needs You: twice would be one too many.
      later(this.timing.chatMs ?? 6000, () => void show());
      await this.link.request("card", requestCard(request, this.lang)).catch(error => this.ctx.log.warn(`the request card: ${(error as Error).message}`));
    } else await show();
    later(this.timing.remindMs ?? 5 * 60_000, () => { request.reminded = true; this.changed(true); void show(); });
    later(until - Date.now(), () => this.open?.settle({ action: "timeout", by: "timeout" }));
    const a = await answered;
    timers.forEach(clearTimeout);
    this.record.request = null;
    this.changed();
    await this.link.request("card.hide", { card: request.id }).catch(() => undefined);
    this.needs = this.needs.then(() => clearNeed(this.ctx, this.id, ["done", "text", "none", "stop"].includes(a.action) ? a.from ?? { place: "computer" } : undefined));
    return a;
  }

  get request(): UserRequest | null { return this.open?.request ?? null; }

  /** An answer to the request `id`; false when it is not open any more or this is no answer to it. Callers check who answers. */
  answer(id: string, action: string, text: string | undefined, by: string, from?: Place): boolean {
    const open = this.open;
    if (!open || open.request.id !== id) return false;
    const r = open.request, choice = /^choice-(\d)$/.exec(action);
    if (action === "stop") open.settle({ action: "stop", by, from });
    else if (r.type === "do" && action === "done") open.settle({ action: "done", by, from });
    else if (r.type === "answer" && choice && r.choices[Number(choice[1])]) open.settle({ action: "text", text: r.choices[Number(choice[1])], by, from });
    else if (r.type === "answer" && action === "text" && clean(text, 2000)) open.settle({ action: "text", text: clean(text, 2000), by, from });
    else return false;
    return true;
  }

  /** After the user said "done": PKM looks for the first time. What is still there, or undefined when the way is free. */
  private async leftToDo(spec: DoSpec): Promise<Left | undefined> {
    await this.link.request("control", { action: "resume" }).catch(() => undefined);
    this.changed();
    const once = async (): Promise<Left | undefined> => {
      try {
        let frame = await this.look({ settleMs: 200 });
        const secret = spec.kind === "password" || spec.kind === "code" || spec.kind === "sign-in";
        const field = () => (frame.uiTree?.nodes ?? []).some(n => n.password && n.enabled !== false);
        // "Done" may have been clicked in PKM: then PKM is in front, and the window of the step behind it.
        if (secret && !field() && spec.window?.title && frame.foreground.title !== spec.window.title) {
          const r = await this.link.request<{ status?: string }>("act", { actions: [{ type: "focus_app", app: spec.window.title }], speed: this.record.speed }).catch(() => null);
          if (r?.status === "completed") frame = await this.look({ settleMs: 200 });
        }
        if (secret && field()) return "password";
        const at = await this.inFront();
        // Outside the app limit the agent is refused anyway; going on is the user's decision.
        if (at?.refused && spec.window && at.window.app === spec.window.app && spec.kind !== "password" && spec.kind !== "app-limit") return at.elevated ? "admin" : "front";
        return undefined;
      } catch (error) {
        if (isSecure(error)) return "secure";
        throw error;
      } finally {
        await this.releaseFrame();
      }
    };
    const left = await once();
    // The page behind a sign-in takes a moment to come.
    if (!left || this.final) return left;
    await new Promise(r => setTimeout(r, this.timing.recheckMs ?? 2000));
    return this.final ? left : once();
  }

  private async authorize(intent: string, actions: ActionV2[], app: string): Promise<string | null> {
    try {
      const r = await this.ctx.call<{ decision: string; reasons?: string[] }>("pkm.authorize", "check", { action: "computer.act", resource: `desktop:${app || "screen"}`,
        readOnly: true, arguments: { intent, actions: actions.map(summarize) } }, { deadlineMs: 3000 });
      return r?.decision === "deny" ? `your rules deny it: ${(r.reasons ?? []).join("; ")}` : null;
    } catch {
      return null; // no pkm.authorize: nothing to add
    }
  }

  /** Show the review (overlay card + task state) and wait for the decision. */
  private async confirm(v: Review, actions: Array<Record<string, unknown>>, pointers: number[]): Promise<{ decision: "proceed" | "stop"; by: string }> {
    const w = words(this.lang);
    const confirmId = `c${randomUUID().slice(0, 8)}`;
    const label = w.sensitive[v.kind ?? "unknown"] ?? v.kind ?? "";
    const countdown = v.level === "countdown";
    const ms = this.timing.countdownMs ?? this.settings.countdownSeconds * 1000;
    const deadline = countdown ? Date.now() + ms : undefined;
    const target = pointers.length ? actions[pointers[pointers.length - 1]] : null;
    const view: ConfirmView = { confirmId, kind: v.level as ConfirmKind, sensitive: v.kind ?? "unknown", label: v.label ?? label, why: v.why, deadline };
    const decided = new Promise<{ decision: "proceed" | "stop"; by: string }>(resolve => { this.confirmDecision = resolve; });
    await this.link.request("card", { card: confirmId, kind: v.level, deadline,
      title: countdown ? fill(w.countdownTitle, { label, seconds: Math.round(ms / 1000) }) : fill(w.approveTitle, { label }),
      lines: [v.label ?? "", ...(v.why ? [v.why] : [])].filter(Boolean).slice(0, 3),
      buttons: countdown ? [{ id: "stop", label: w.stop }, { id: "proceed", label: w.sendNow, primary: true }]
        : [{ id: "proceed", label: w.allowOnce, primary: true }, { id: "stop", label: w.deny }],
      ...(target ? { near: { x: target.x, y: target.y } } : {}) }).catch(() => undefined);
    await this.link.request("overlay", { state: "confirm" }).catch(() => undefined);
    this.setState("confirm", { confirm: view });
    const limit = countdown ? ms : this.timing.approveTimeoutMs;
    const timer = new Promise<{ decision: "proceed" | "stop"; by: string }>(resolve =>
      setTimeout(() => resolve(countdown ? { decision: "proceed", by: "countdown" } : { decision: "stop", by: "timeout" }), limit).unref?.());
    const d = await Promise.race([decided, timer]);
    this.confirmDecision = null;
    await this.link.request("card.hide", { card: confirmId }).catch(() => undefined);
    this.record.confirm = null;
    if (this.record.state === "confirm") {
      if (d.decision === "proceed") {
        await this.link.request("overlay", { state: "working" }).catch(() => undefined);
        this.setState("running");
      } else {
        await this.link.request("control", { action: "pause" }).catch(() => undefined);
        this.setState("paused", { banner: { kind: "user" }, reason: d.by === "timeout" ? "no decision" : "you stopped it" });
      }
    } else {
      this.changed();
    }
    return d;
  }

  /** The user's review decision (a click in PKM's UI). */
  decideConfirm(confirmId: string, decision: "proceed" | "stop", by: string): boolean {
    if (!this.confirmDecision || this.record.confirm?.confirmId !== confirmId) return false;
    this.confirmDecision({ decision, by });
    return true;
  }

  /** Expectations after a batch; the first that does not hold, in words (null: all hold). */
  private async check(expect: Expectation[]): Promise<string | null> {
    for (const e of expect) {
      if ("settleMs" in e) await new Promise(r => setTimeout(r, Math.min(Math.max(e.settleMs, 0), 3000)));
    }
    const needsFrame = expect.some(e => !("settleMs" in e));
    if (!needsFrame) return null;
    const before = this.frame?.seq;
    const frame = await this.observe({ uiTree: true });
    for (const e of expect) {
      if ("windowTitle" in e && !frame.foreground.title.toLowerCase().includes(e.windowTitle.toLowerCase())) return `the window is “${frame.foreground.title}”, not “${e.windowTitle}”`;
      if ("screenChanges" in e && frame.changed < 0.002 && before !== undefined) return "the screen did not change";
      if ("focusName" in e && !(frame.uiTree?.nodes ?? []).some(n => n.focused && n.name.toLowerCase().includes(e.focusName.toLowerCase()))) return `“${e.focusName}” does not have the focus`;
      if ("elementAppears" in e && !(frame.uiTree?.nodes ?? []).some(n => n.name.toLowerCase().includes(e.elementAppears.name.toLowerCase())
        && (!e.elementAppears.role || n.role === e.elementAppears.role))) return `“${e.elementAppears.name}” did not appear`;
    }
    return null;
  }

  /** A step of the user's in the task's record. */
  noteStep(intent: string, action: string): StepRecord {
    const step: StepRecord = { n: ++this.record.step, at: Date.now(), intent, actions: [action], status: "handoff" };
    this.record.steps.push(step);
    return step;
  }

  /** The task as the UI and tools see it (no pixels). */
  view(): TaskRecord {
    return JSON.parse(JSON.stringify(this.record));
  }
}
