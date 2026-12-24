/**
 * Which PKM events reach the phone ("rules"), and the words they use: what happened, whether anything is at risk, and
 * what to do — in the user's language (English or Chinese), with a link that opens the place in PKM.
 */
import { type Level, isLevel, LEVEL_RANK } from "./bark.js";
import { type Window, validWindow } from "./limits.js";

export const SEVERITIES = ["info", "warn", "error"] as const;
export type Severity = (typeof SEVERITIES)[number];
const RANK: Record<Severity, number> = { info: 0, warn: 1, error: 2 };
export const severityAtLeast = (s: Severity, min: Severity) => RANK[s] >= RANK[min];

export const RULE_IDS = ["approvals", "sync", "plugins", "portal", "jobs", "chat", "desktop"] as const;
export type RuleId = (typeof RULE_IDS)[number];

export interface RuleSetting {
  enabled: boolean;
  level: Level;
  group: string;
  /** Hours this rule stays silent (it records "held" in Activity instead). */
  quiet: Window | null;
  minSeverity: Severity;
  /** "mine": every device of mine that is on; else one device id. */
  target: string;
  /** approvals: push only when it is still waiting after this many minutes (you are probably away). */
  delayMinutes?: number;
}

export const DEFAULT_RULES: Record<RuleId, RuleSetting> = {
  approvals: { enabled: false, level: "timeSensitive", group: "PKM approvals", quiet: null, minSeverity: "warn", target: "mine", delayMinutes: 5 },
  sync: { enabled: true, level: "active", group: "PKM GitHub Sync", quiet: null, minSeverity: "warn", target: "mine" },
  plugins: { enabled: true, level: "active", group: "PKM plugins", quiet: null, minSeverity: "error", target: "mine" },
  portal: { enabled: false, level: "active", group: "PKM Portal", quiet: null, minSeverity: "warn", target: "mine" },
  jobs: { enabled: true, level: "active", group: "PKM jobs", quiet: null, minSeverity: "warn", target: "mine" },
  chat: { enabled: true, level: "active", group: "PKM Chat", quiet: null, minSeverity: "warn", target: "mine" },
  desktop: { enabled: true, level: "timeSensitive", group: "PKM Desktop Control", quiet: null, minSeverity: "warn", target: "mine" },
};

/** A setting from the view, checked; unknown fields are dropped. */
export function checkRulePatch(id: string, patch: unknown, current: RuleSetting): RuleSetting {
  if (!(RULE_IDS as readonly string[]).includes(id)) throw new Error(`unknown rule ${id}`);
  const p = (patch ?? {}) as Partial<RuleSetting>;
  const next = { ...current };
  if (p.enabled !== undefined) next.enabled = p.enabled === true;
  if (p.level !== undefined) { if (!isLevel(p.level)) throw new Error("level: passive, active, timeSensitive or critical"); next.level = p.level; }
  if (p.group !== undefined) next.group = String(p.group).trim().slice(0, 64) || current.group;
  if (p.quiet !== undefined) { if (p.quiet !== null && !validWindow(p.quiet)) throw new Error("quiet: {from: \"HH:MM\", to: \"HH:MM\"} or null"); next.quiet = p.quiet; }
  if (p.minSeverity !== undefined) { if (!(SEVERITIES as readonly string[]).includes(p.minSeverity)) throw new Error("minSeverity: info, warn or error"); next.minSeverity = p.minSeverity; }
  if (p.target !== undefined) next.target = String(p.target).slice(0, 64) || "mine";
  if (p.delayMinutes !== undefined) {
    const d = Number(p.delayMinutes);
    if (!Number.isInteger(d) || d < 0 || d > 240) throw new Error("delayMinutes: 0-240");
    next.delayMinutes = d;
  }
  return next;
}

export type Lang = "en" | "zh";
export interface Text { en: string; zh: string }
const T = (en: string, zh: string): Text => ({ en, zh });

/** Where a push leads in PKM: a shell route or a plugin view, or a pkm:// link of another plugin. */
export interface Place { route?: string; link?: string }

/** What one event says on the phone. */
export interface Alert {
  rule: RuleId;
  severity: Severity;
  /** Same event seen twice (here or on another of your machines) → pushed once. */
  key: string;
  title: Text;
  body: Text;
  place: Place;
  /** Bark `id`: a newer alert about the same thing replaces the older notification on the phone. */
  replaces?: string;
}

const clip = (s: unknown, n = 160) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };

// ---- approvals -------------------------------------------------------------------------------------------------------

export interface ApprovalLike { id: string; state: string; title?: string; owner?: string; detail?: { askedBy?: { name?: string } } | null }

export function approvalAlert(a: ApprovalLike): Alert {
  const what = clip(a.title || a.id, 120), who = clip(a.detail?.askedBy?.name ?? a.owner ?? "", 60);
  return {
    rule: "approvals", severity: "warn", key: `approval:${a.id}`, replaces: `approval-${a.id}`.slice(0, 64),
    title: T(`Waiting for your approval: ${what}`, `等待你批准：${what}`),
    body: T(`${who ? `${who} asks. ` : ""}Nothing happens until you decide. Open PKM › Activity › Approvals to approve or deny.`,
      `${who ? `${who} 请求。` : ""}在你决定之前什么都不会发生。打开 PKM › 活动 › 审批 来批准或拒绝。`),
    place: { route: "shell/approvals" },
  };
}

// ---- GitHub Sync -----------------------------------------------------------------------------------------------------

export function syncAlert(topic: string, p: Record<string, unknown>): Alert | null {
  const target = clip(p.targetId, 60);
  if (topic === "sync.conflict") {
    const n = Number(p.choiceRequired ?? 0);
    return {
      rule: "sync", severity: "warn", key: `sync-conflict:${target}:${clip(p.conflictId, 80)}`, replaces: `sync-${target}`.slice(0, 64),
      title: T(`GitHub Sync: conflict in ${target}`, `GitHub 同步：${target} 有冲突`),
      body: T(`${n ? `${n} file(s) need your choice. ` : ""}Both versions are kept; nothing was overwritten. Open PKM › Settings › GitHub Sync to choose.`,
        `${n ? `有 ${n} 个文件需要你选择。` : ""}两个版本都已保留，没有覆盖任何内容。打开 PKM › 设置 › GitHub 同步 进行选择。`),
      place: { route: "pkm.github-sync/sync" },
    };
  }
  if (topic !== "sync.failed") return null;
  if (p.deferred === true) return null;
  const detail = clip(p.detail ?? p.errorCode ?? "", 140);
  const retry = typeof p.nextRetryAt === "string" || typeof p.nextRetryAt === "number";
  return {
    rule: "sync", severity: "error", key: `sync-failed:${target}:${clip(p.errorCode ?? p.status ?? "", 40)}`, replaces: `sync-${target}`.slice(0, 64),
    title: T(`GitHub Sync failed: ${target}`, `GitHub 同步失败：${target}`),
    body: T(`${detail ? `${detail}. ` : ""}Your files on this machine are unchanged.${retry ? " PKM retries by itself;" : ""} Open PKM › Settings › GitHub Sync to see what to do.`,
      `${detail ? `${detail}。` : ""}这台机器上的文件没有改动。${retry ? "PKM 会自动重试；" : ""}打开 PKM › 设置 › GitHub 同步 查看怎么处理。`),
    place: { route: "pkm.github-sync/sync" },
  };
}

// ---- plugins ---------------------------------------------------------------------------------------------------------

export function pluginAlert(topic: string, p: Record<string, unknown>, self: string): Alert | null {
  const plugin = clip(p.plugin, 80);
  if (!plugin || plugin === self) return null;
  if (topic === "$kernel.plugin.crashed") {
    const why = clip(p.reason ?? "", 120);
    return {
      rule: "plugins", severity: "error", key: `crashed:${plugin}:${clip(p.pid ?? "", 20)}`,
      title: T(`PKM plugin stopped unexpectedly: ${plugin}`, `PKM 插件意外停止：${plugin}`),
      body: T(`${why ? `${why}. ` : ""}PKM starts it again when it is next used; your data is kept. Open PKM › Settings › Status if it keeps happening.`,
        `${why ? `${why}。` : ""}下次使用时 PKM 会重新启动它；你的数据都在。如果反复出现，请打开 PKM › 设置 › 状态。`),
      place: { route: "pkm.service-monitor/status" },
    };
  }
  if (topic === "$kernel.plugin.over-budget") {
    return {
      rule: "plugins", severity: "warn", key: `over-budget:${plugin}:${Math.floor(Date.now() / 3_600_000)}`,
      title: T(`PKM plugin used too much memory: ${plugin}`, `PKM 插件内存超限：${plugin}`),
      body: T(`It used ${clip(p.rssMb, 10)} MB (limit ${clip(p.budgetMb, 10)} MB) and was stopped; it starts again on next use. Open PKM › Settings › Status.`,
        `它用了 ${clip(p.rssMb, 10)} MB（上限 ${clip(p.budgetMb, 10)} MB），已被停止；下次使用时会重新启动。打开 PKM › 设置 › 状态。`),
      place: { route: "pkm.service-monitor/status" },
    };
  }
  return null;
}

// ---- Portal ----------------------------------------------------------------------------------------------------------

export function peerOfflineAlert(peer: { hostId: string; alias: string }, since: number, minutes: number): Alert {
  return {
    rule: "portal", severity: "warn", key: `peer-offline:${peer.hostId}:${since}`, replaces: `peer-${peer.hostId}`.slice(0, 64),
    title: T(`${peer.alias} is offline`, `${peer.alias} 已离线`),
    body: T(`Your machine ${peer.alias} has not been reachable over the Portal for ${minutes} minutes. Requests to it wait; nothing is lost. Check that it is on and PKM runs there.`,
      `你的机器 ${peer.alias} 已有 ${minutes} 分钟无法通过 Portal 连接。发给它的请求会等待，不会丢失。请确认它已开机并且 PKM 在运行。`),
    place: { route: "pkm.portal-network/connections" },
  };
}

// ---- Actions and jobs ------------------------------------------------------------------------------------------------

export function actionAlert(p: Record<string, unknown>): Alert | null {
  const state = String(p.state ?? ""), action = clip(p.actionId, 80), run = clip(p.runId, 60);
  if (!["succeeded", "failed", "cancelled"].includes(state)) return null;
  const failed = state === "failed";
  return {
    rule: "jobs", severity: failed ? "error" : "info", key: `action:${run}:${state}`,
    title: failed ? T(`Action failed: ${action}`, `Action 失败：${action}`) : state === "cancelled" ? T(`Action stopped: ${action}`, `Action 已停止：${action}`) : T(`Action finished: ${action}`, `Action 已完成：${action}`),
    body: failed ? T("It stopped with an error; what it changed so far is listed in its run. Open PKM › Automation › Actions to see why and run it again.",
      "它因错误停止；已做的改动在它的运行记录里。打开 PKM › 自动化 › Actions 查看原因并重新运行。")
      : state === "cancelled" ? T("It was stopped before the end. Open PKM › Automation › Actions to see how far it got.", "它在结束前被停止。打开 PKM › 自动化 › Actions 查看进度。")
        : T("It finished. Open PKM › Automation › Actions for the result.", "已完成。打开 PKM › 自动化 › Actions 查看结果。"),
    place: { route: "pkm.workflows/actions" },
  };
}

// ---- PKM Chat --------------------------------------------------------------------------------------------------------

export function chatAlert(p: Record<string, unknown>): Alert | null {
  const outcome = String(p.outcome ?? ""), session = clip(p.sessionId, 80), item = clip(p.workItemId, 80);
  const link = session ? `pkm://chats/${encodeURIComponent(session)}` : undefined;
  const place: Place = link ? { link } : { route: "pkm.chat/chat" };
  const key = `chat:${session}:${item}:${clip(p.attempt, 8)}:${outcome}`;
  if (outcome === "blocked") {
    const why = clip((p.blocker as { reason?: unknown } | undefined)?.reason ?? p.blocker ?? "", 140);
    return { rule: "chat", severity: "warn", key, title: T("PKM Chat needs you", "PKM Chat 需要你"),
      body: T(`A background task is waiting for you${why ? `: ${why}` : ""}. It does nothing more until you answer. Open the Chat to reply.`,
        `一个后台任务在等你${why ? `：${why}` : ""}。在你回复之前它不会继续。打开这个对话来回复。`), place };
  }
  if (outcome === "failed") return { rule: "chat", severity: "error", key, title: T("PKM Chat task failed", "PKM Chat 任务失败"),
    body: T(`${clip(p.error ?? "", 140) || "It stopped with an error"}. Open the Chat to see what it did and try again.`,
      `${clip(p.error ?? "", 140) || "它因错误停止"}。打开这个对话查看它做了什么并重试。`), place };
  if (outcome === "succeeded") return { rule: "chat", severity: "info", key, title: T("PKM Chat task finished", "PKM Chat 任务已完成"),
    body: T("A background task finished. Open the Chat for the result.", "一个后台任务已完成。打开这个对话查看结果。"), place };
  return null;
}

// ---- Desktop Control -------------------------------------------------------------------------------------------------

export function desktopAlert(topic: string, p: Record<string, unknown>): Alert | null {
  const state = String(p.state ?? ""), task = clip(p.taskId, 60);
  const place: Place = { route: "shell/activity" };
  if (topic === "desktop.task.changed" && (state === "confirm" || state === "handoff" || state === "needs-grant")) {
    const text = state === "confirm" ? T("Desktop Control waits for your review", "桌面操控在等你确认")
      : state === "handoff" ? T("Desktop Control handed the task to you", "桌面操控把任务交给了你") : T("Desktop Control asks to use your screen", "桌面操控请求使用你的屏幕");
    return { rule: "desktop", severity: "warn", key: `desktop:${task}:${state}:${clip(p.step, 8)}`, replaces: `desktop-${task}`.slice(0, 64), title: text,
      body: T("Nothing is sent, deleted or typed until you decide at your computer. Go to the computer to continue or stop it.",
        "在你在电脑前做出决定之前，不会发送、删除或输入任何内容。请到电脑前继续或停止它。"), place };
  }
  if (topic === "desktop.task.ended" && (state === "failed" || state === "done")) {
    const failed = state === "failed";
    return { rule: "desktop", severity: failed ? "error" : "info", key: `desktop:${task}:${state}`, replaces: `desktop-${task}`.slice(0, 64),
      title: failed ? T("Desktop Control task failed", "桌面操控任务失败") : T("Desktop Control task finished", "桌面操控任务已完成"),
      body: failed ? T(`${clip(p.reason ?? "", 140) || "It stopped"}. Your screen is yours again. Open PKM Chat to see what it did.`,
        `${clip(p.reason ?? "", 140) || "它已停止"}。屏幕已交还给你。打开 PKM Chat 查看它做了什么。`)
        : T("The task is done and your screen is yours again. Open PKM Chat for the summary.", "任务已完成，屏幕已交还给你。打开 PKM Chat 查看总结。"),
      place };
  }
  return null;
}

/** The level a rule push gets: the rule's level, never critical when PKM's own critical alerts are off. */
export function ruleLevel(setting: RuleSetting, allowCritical: boolean): Level {
  return setting.level === "critical" && !allowCritical ? "timeSensitive" : setting.level;
}

export const levelAtMost = (level: Level, max: Level): Level => LEVEL_RANK[level] <= LEVEL_RANK[max] ? level : max;
