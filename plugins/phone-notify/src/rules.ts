/**
 * PKM's own sources (built-in producers of pushes: approvals, GitHub Sync, …), their settings, and the words their
 * pushes use: what happened, whether anything is at risk, and
 * what to do — in the user's language (English or Chinese), with a link that opens the place in PKM.
 */
import { type Level, isLevel, LEVEL_RANK } from "./bark.js";
import { type Window, validWindow } from "./limits.js";
import type { Way } from "./teams.js";

export const SEVERITIES = ["info", "warn", "error"] as const;
export type Severity = (typeof SEVERITIES)[number];
const RANK: Record<Severity, number> = { info: 0, warn: 1, error: 2 };
export const severityAtLeast = (s: Severity, min: Severity) => RANK[s] >= RANK[min];

export const RULE_IDS = ["needs", "approvals", "sync", "plugins", "portal", "jobs", "agentjobs", "chat", "desktop"] as const;
export type RuleId = (typeof RULE_IDS)[number];

export interface RuleSetting {
  enabled: boolean;
  level: Level;
  group: string;
  /** Hours this rule stays silent (it records "held" in Activity instead). */
  quiet: Window | null;
  minSeverity: Severity;
  /** Devices it pushes to (ids of My devices); empty: all that are on. */
  devices: string[];
  /** chat: "watched" — only Chats and tasks you asked for ("notify my phone when the result is ready"); "all". */
  scope?: "watched" | "all";
  /** needs, approvals: push only when it is still waiting after this many minutes (you are probably away). */
  delayMinutes?: number;
}

/** Every source is the user's choice; approvals are off until the user turns them on (then after 5 minutes). */
export const DEFAULT_RULES: Record<RuleId, RuleSetting> = {
  needs: { enabled: true, level: "timeSensitive", group: "PKM", quiet: null, minSeverity: "info", devices: [], delayMinutes: 2 },
  approvals: { enabled: false, level: "timeSensitive", group: "PKM approvals", quiet: null, minSeverity: "warn", devices: [], delayMinutes: 5 },
  sync: { enabled: true, level: "active", group: "PKM GitHub Sync", quiet: null, minSeverity: "warn", devices: [] },
  plugins: { enabled: true, level: "active", group: "PKM plugins", quiet: null, minSeverity: "error", devices: [] },
  portal: { enabled: false, level: "active", group: "PKM Portal", quiet: null, minSeverity: "warn", devices: [] },
  jobs: { enabled: true, level: "active", group: "PKM Actions", quiet: null, minSeverity: "warn", devices: [] },
  agentjobs: { enabled: true, level: "active", group: "PKM agent jobs", quiet: null, minSeverity: "warn", devices: [] },
  chat: { enabled: true, level: "active", group: "PKM Chat", quiet: null, minSeverity: "info", devices: [], scope: "watched" },
  desktop: { enabled: true, level: "timeSensitive", group: "PKM Desktop Control", quiet: null, minSeverity: "warn", devices: [] },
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
  if (p.devices !== undefined) {
    if (!Array.isArray(p.devices)) throw new Error("devices: device ids (empty: all)");
    next.devices = p.devices.filter((d): d is string => typeof d === "string").slice(0, 32);
  }
  if (p.scope !== undefined) { if (id !== "chat" || !["watched", "all"].includes(p.scope)) throw new Error("scope: watched or all (PKM Chat only)"); next.scope = p.scope; }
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
  /** A pager: no machine name in the title, no content; it says only that something waits. */
  plain?: boolean;
  /** The number on the app's icon. */
  badge?: number;
  /** PKM Chat: the Chat (session) it is about, for "notify my phone when the result is ready". */
  chat?: string;
}

const AT_COMPUTER = T("You can answer only at your computer.", "只能在电脑上处理。");
const IN_TEAMS = T("Tap to answer in Teams. The card can take a few minutes.", "点开在 Teams 里处理，卡片可能要等几分钟。");
const clip = (s: unknown, n = 160) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };

// ---- everything that waits for the user (Needs You) --------------------------------------------------------------------

/**
 * The pager: what waits is read in PKM, never sent through Bark's and Apple's servers. `way`: Teams is on (teams.ts); its
 * card comes a few minutes after the request, so the text does not say it is there.
 */
export function needsAlert(count: number, key: string, way: Way | null = null): Alert {
  const waits = count === 1 ? T("Something is waiting for your answer.", "有一件事在等你处理。") : T(`${count} things are waiting for your answer.`, `有 ${count} 件事在等你处理。`);
  const what = !way ? T("Open PKM › Needs You.", "请打开 PKM › 待办。")
    : !way.teams ? AT_COMPUTER
    : way.computer ? T(`Tap to answer ${way.teams} in Teams (cards can take a few minutes), the rest at your computer.`, `点开可在 Teams 里处理 ${way.teams} 件（卡片可能要等几分钟），其余在电脑上处理。`)
    : IN_TEAMS;
  return {
    rule: "needs", severity: "warn", key: `needs:${key}`, replaces: "pkm-needs-you", plain: true, badge: count,
    title: T("PKM needs you", "PKM 需要你"), body: T(`${waits.en} ${what.en}`, `${waits.zh}${what.zh}`), place: way?.teams ? { link: way.url } : {},
  };
}

// ---- approvals -------------------------------------------------------------------------------------------------------

export interface ApprovalLike { id: string; state: string; title?: string; owner?: string; detail?: { askedBy?: { name?: string } } | null }

export function approvalAlert(a: ApprovalLike, way: Way | null = null): Alert {
  const what = clip(a.title || a.id, 120), who = clip(a.detail?.askedBy?.name ?? a.owner ?? "", 60);
  const how = !way ? T("Open PKM › Needs You to approve or deny.", "打开 PKM › 待办 来批准或拒绝。") : way.teams ? IN_TEAMS : AT_COMPUTER;
  return {
    rule: "approvals", severity: "warn", key: `approval:${a.id}`, replaces: `approval-${a.id}`.slice(0, 64),
    title: T(`Waiting for your approval: ${what}`, `等待你批准：${what}`),
    body: T(`${who ? `${who} asks. ` : ""}Nothing happens until you decide. ${how.en}`, `${who ? `${who} 请求。` : ""}在你决定之前什么都不会发生。${how.zh}`),
    // PKM itself does not open on a phone: no link instead of a dead one.
    place: way?.teams ? { link: way.url } : {},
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

// ---- Agent job status (Agent Bridge `agent.session.message`, kind job-status) -------------------------------------------

export function agentJobAlert(p: Record<string, unknown>): Alert | null {
  if (p.kind !== "job-status") return null;
  const c = (p.correlation ?? {}) as { system?: string; job_id?: string };
  const job = [clip(c.system, 40), clip(c.job_id, 60)].filter(Boolean).join(" ") || clip(p.requestId, 60);
  const status = clip(p.status ?? "", 140);
  const session = clip((p.session as { title?: string } | undefined)?.title ?? "", 80);
  const sender = clip((p.sender as { actor?: string; alias?: string } | undefined)?.alias ?? (p.sender as { actor?: string } | undefined)?.actor ?? "", 60);
  const severity: Severity = /\b(fail|failed|failure|error|crash|crashed|abort|aborted|oom|killed)\b/i.test(status) ? "error"
    : /\b(cancel|cancelled|canceled|stopped|timeout|timed out|blocked|waiting)\b/i.test(status) ? "warn" : "info";
  return {
    rule: "agentjobs", severity, key: `agentjob:${job}:${clip(p.requestId, 80)}`, replaces: `job-${job}`.replace(/\s+/g, "-").slice(0, 64),
    title: T(`Job ${job}: ${status || "status changed"}`, `作业 ${job}：${status || "状态已更新"}`),
    body: T(`${sender ? `${sender} reported it` : "Reported"}${session ? ` to the agent session “${session}”` : ""}; the session was told too. Open PKM › Agentify › Agent Sessions for details.`,
      `${sender ? `${sender} 报告` : "已报告"}${session ? `给智能体会话“${session}”` : ""}；会话也已收到。打开 PKM › Agentify › Agent 会话 查看详情。`),
    place: { route: "pkm.agent-sessions/sessions" },
  };
}

// ---- PKM Chat --------------------------------------------------------------------------------------------------------

export function chatAlert(p: Record<string, unknown>): Alert | null {
  const outcome = String(p.outcome ?? ""), session = clip(p.sessionId, 80), item = clip(p.workItemId, 80);
  const link = session ? `pkm://chats/${encodeURIComponent(session)}` : undefined;
  const place: Place = link ? { link } : { route: "pkm.chat/chat" };
  const key = `chat:${session}:${item}:${clip(p.attempt, 8)}:${outcome}`;
  const chat = String(p.sessionId ?? "");
  if (outcome === "blocked") {
    const why = clip((p.blocker as { reason?: unknown } | undefined)?.reason ?? p.blocker ?? "", 140);
    return { rule: "chat", severity: "warn", key, chat, title: T("PKM Chat needs you", "PKM Chat 需要你"),
      body: T(`A background task is waiting for you${why ? `: ${why}` : ""}. It does nothing more until you answer. Open the Chat to reply.`,
        `一个后台任务在等你${why ? `：${why}` : ""}。在你回复之前它不会继续。打开这个对话来回复。`), place };
  }
  if (outcome === "failed") return { rule: "chat", severity: "error", key, chat, title: T("PKM Chat task failed", "PKM Chat 任务失败"),
    body: T(`${clip(p.error ?? "", 140) || "It stopped with an error"}. Open the Chat to see what it did and try again.`,
      `${clip(p.error ?? "", 140) || "它因错误停止"}。打开这个对话查看它做了什么并重试。`), place };
  if (outcome === "succeeded") return { rule: "chat", severity: "info", key, chat, title: T("PKM Chat task finished", "PKM Chat 任务已完成"),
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
