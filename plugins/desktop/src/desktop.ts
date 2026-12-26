import { panel, PanelSender, type PanelPhase } from "./panel.js";
/**
 * Desktop Control tasks and sessions. A task = one goal on the user's desktop, run by one session of the helper:
 *
 *   needs-grant → running ⇄ paused (you took over, lock, idle, Pause) · confirm (a review) · handoff (your turn)
 *               → done | failed | stopped | denied
 *
 * The grant is decided by the user only: a physical click on the overlay card (the helper ignores injected clicks) or a
 * click in PKM's UI (a view call stamped `userAction`, or pkm.chat relaying its view's click). Pause/stop may come from
 * anyone; resume and review decisions only from the user. Everything the agent did is kept as text (no pixels) in the
 * task record and the plugin's audit entries; frames exist only as memory-only blobs while a model looks at them.
 */
import type { BlobRef, PluginContext } from "@pkm/sdk";
import { checkParamsV2, type ActionV2, type ActV2Result, type ConfirmKind, type Expectation, type SensitiveKind, type UiTree } from "@pkm/sdk/contracts/computer-v2";
import { randomUUID } from "node:crypto";
import { appLines } from "./apps.js";
import type { HelperEvent, HelperLink } from "./link.js";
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
  model: string; maxSteps: number;
}
export const DEFAULTS: Settings = {
  grantMinutes: 30, countdownSeconds: 5, idleMinutes: 10, speed: "normal", allowedApps: [], model: "", maxSteps: 60,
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
export interface Timing { grantTimeoutMs: number; approveTimeoutMs: number; countdownMs?: number }

/** So many actions refused by the app limit since the user last let the task go on: it is their turn. */
const MAX_OUTSIDE = 3;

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
export function grantCard(lang: Lang, ask: { goal: string; apps?: string[]; model: string; minutes: number }) {
  const w = words(lang);
  const options = [...new Set([ask.minutes, 15, 120])].filter(m => m >= 5 && m <= 480);
  const [first, ...more] = appLines(ask.apps ?? []);
  return { card: "grant", kind: "grant", title: fill(w.grantTitle, { minutes: ask.minutes }), lines: [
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
  private panelPhase: PanelPhase = "looking";
  private readonly panelSender: PanelSender;

  constructor(
    private readonly ctx: PluginContext,
    readonly link: HelperLink,
    goal: { goal: string; context?: string; apps?: string[] },
    private readonly settings: Settings,
    private readonly lang: Lang,
    private readonly timing: Timing,
    private readonly onChange: (task: DesktopTask, durable: boolean) => void,
  ) {
    this.record = { id: randomUUID(), goal: goal.goal, context: goal.context, apps: goal.apps, state: "needs-grant", createdAt: Date.now(), step: 0,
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
    await this.link.request("card", grantCard(this.lang, { goal: this.record.goal, apps: limit, model, minutes }));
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
    this.expiryTimer = setTimeout(() => void this.end("stopped", "the time you allowed ended"), chosen * 60_000);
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
    const title = `Desktop Control wants to control this computer for ${minutes} min: ${goal}`.slice(0, 480);
    const a = await this.ctx.call<{ id: string }>("pkm.approvals", "request", {
      title, action: "desktop.grant", resource: this.record.id, arguments: { task: this.record.id, minutes }, operationId: `grant:${this.record.id}`,
      timeoutMs: Math.max(1000, this.timing.grantTimeoutMs),
      detail: {
        title: { en: title, "zh-hans": `桌面控制想要操控这台电脑 ${minutes} 分钟：${goal}`.slice(0, 480) },
        feature: { en: "Desktop Control", "zh-hans": "桌面控制" },
        action: { en: [fill(en.grantTask, { goal }), appsLine(en), fill(en.grantModel, { model }), en.grantStop].join(" · "),
          "zh-hans": [fill(zh.grantTask, { goal }), appsLine(zh), fill(zh.grantModel, { model }), zh.grantStop].join(" · ") },
        kind: "command", grant: "execute", target: { en: "this computer's screen, mouse and keyboard", "zh-hans": "这台电脑的屏幕、鼠标和键盘" },
        askedBy: { kind: "agent", name: model, names: { en: model, "zh-hans": model } }, task: { kind: "adhoc" }, minutes,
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
        }
        break;
      case "lock":
        if (!this.final && this.record.state !== "needs-grant") {
          this.confirmDecision?.({ decision: "stop", by: "user:lock" });
          this.setState("paused", { banner: { kind: "lock" }, reason: "lock" });
        }
        break;
      case "stop":
        void this.end("stopped", `you stopped it (${String(e.reason ?? "stop")})`);
        break;
      case "resume":
        void this.resume(`user:${String(e.by ?? "overlay")}`);
        break;
      case "card": {
        const card = String(e.card ?? ""), button = String(e.button ?? "");
        if (card === "grant") {
          if (button === "deny") this.decideGrant(false, undefined, "user:screen");
          else if (button.startsWith("allow:")) this.decideGrant(true, Number(button.slice(6)), "user:screen");
        } else if (card === "idle" && button === "resume") {
          void this.resume("user:screen");
        } else if (card === "handoff" && button === "resume") {
          void this.resume("user:screen");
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
    if (this.final || this.record.state === "paused") return;
    this.confirmDecision?.({ decision: "stop", by });
    await this.link.request("control", { action: "pause" }).catch(() => undefined);
    this.setState("paused", { banner: { kind: "user" }, reason: by });
  }

  /** Resume after a pause or a handoff: the user's decision only (callers check). */
  async resume(by: string) {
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
    this.setState(state, { reason, endedAt: Date.now(), confirm: null, banner: null,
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
    this.record.next = next?.trim() || undefined;
    const frame = this.frame;
    const bounds = frame ? { width: frame.width, height: frame.height } : undefined;
    const problems = checkParamsV2("act", { sessionId: this.id, actions, intent }, bounds);
    if (problems.length) return { status: "failed", results: [], reason: problems.join("; ") };
    if (this.record.state !== "running") return { status: "paused", results: [], reason: `the task is ${this.record.state}` };
    if (!frame) return { status: "failed", results: [], reason: "observe the screen first" };
    const resolved = this.resolve(actions);
    if (resolved.error) return { status: "failed", results: [], reason: resolved.error };
    const step: StepRecord = { n: ++this.record.step, at: Date.now(), intent, actions: actions.map(summarize), status: "running", app: frame.foreground.app };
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
      Object.assign(r, { status: "handoff", reason, handoff: { kind: "blocked-app", reason } });
    }
    const result: ActV2Result = { status: r.status, results: r.results ?? [], reason: r.reason ?? undefined, ...(r.handoff ? { handoff: r.handoff } : {}) };
    if (result.status === "handoff") {
      const w = words(this.lang);
      await this.link.request("card", { card: "handoff", kind: "handoff", title: w.handoffTitle, lines: [String(r.handoff?.reason ?? r.reason ?? "")],
        buttons: [{ id: "resume", label: w.resume, primary: true }] }).catch(() => undefined);
      await this.link.request("overlay", { state: "handoff" }).catch(() => undefined);
      this.setState("handoff", { banner: { kind: "handoff", text: String(r.handoff?.reason ?? r.reason ?? "") }, reason: String(r.handoff?.kind ?? "handoff") });
    } else if (result.status === "paused" && r.reason === "stopped") {
      await this.end("stopped", "you stopped it");
    }
    if (result.status === "completed" && expect?.length) {
      const failed = await this.check(expect);
      if (failed) return finish({ ...result, status: "failed", reason: `expectation: ${failed}` });
    }
    return finish(result);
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

  /** The task as the UI and tools see it (no pixels). */
  view(): TaskRecord {
    return JSON.parse(JSON.stringify(this.record));
  }
}
