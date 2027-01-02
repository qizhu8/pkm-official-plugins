/**
 * Desktop Control tasks and sessions. A task = one goal on the user's desktop, run by one session of the helper:
 *
 *   needs-grant → running ⇄ paused (you took over, lock, idle, Pause, a question) · confirm (a review) · handoff (your turn)
 *               → done | failed | stopped | denied
 *
 * There are two kinds. A **task** has a goal: the user allows it, and it ends when it is done; after an amount of work or
 * tokens it asks before it goes on (`MoreSpec`). A **session** (`pkm.computer` v2 without a goal) has none, so it is
 * allowed until a time.
 *
 * The permission is given by the user only: a physical click on the overlay card (the helper ignores injected clicks) or a
 * click in PKM's UI (a view call stamped `userAction`, or pkm.chat relaying its view's click). Pause/stop may come from
 * anyone; resume and review decisions only from the user. What only the user can do or answer is one request at a time
 * (request.ts): while it waits, nothing is sent to the desktop and nothing is looked at, here and in the helper. Everything the agent did is kept as text (no pixels) in the
 * task record and the plugin's audit entries; frames exist only as memory-only blobs while a model looks at them.
 */
import { forgetOpen, hiddenNames } from "./mask.js";
import type { BlobRef, PluginContext } from "@pkm/sdk";
import { checkParamsV2, type ActionV2, type ActV2Result, type ConfirmKind, type Expectation, type SensitiveKind, type UiTree } from "@pkm/sdk/contracts/computer-v2";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { shownName, type Asker } from "./asker.js";
import type { HelperEvent, HelperLink } from "./link.js";
import { Seen } from "./seen.js";
import { unread } from "./claims.js";
import { closes, inWords as checksInWords, open as openChecks, stands, textsOf, type Check, typedIn } from "./checks.js";
import { harmless } from "./tries.js";
import { saysSame } from "./guide.js";
import { summary as inOneLine, withHow, type Shown } from "./bar.js";
import type { doShown, One, Wanted } from "./show/one.js";
import type { Ahead } from "./loop.js";
import type { Doing } from "./bar.js";
import { Trail, type TrailData } from "./trail.js";
import { panel, result, PanelSender, type PanelPhase } from "./panel.js";
import { Untouched } from "./kept.js";
import { inWords, type Said, saidNow } from "./says.js";
import type { Measured } from "./stages.js";
import { canSay, chatAsks, clean, clearNeed, lineOf, moreWords, type MoreSpec, needsItem, raiseNeed, readHandoff, requestCard, shortOf, type AnswerSpec, type DoKind, type DoSpec, type Left, type Place, type UserRequest, withoutTyped } from "./request.js";
import { review, type Opening, type Probe, type Review } from "./safety.js";
import { misplaced } from "./tidy.js";
import { asksOnly, changes, drops, filesIn, kept, type Kept, means, names, over, staysOpen } from "./whose.js";
import { clock, fill, number, overlayLabels, words, type Lang } from "./text.js";
import { byName, describe, holds, MOST_ACTIONS, needsPlan, parts, patience, type Raw } from "./plan.js";
import type { TreeView } from "./tree.js";
import { forItem, IN_A_ROW, outcome as jobOutcome, whole, type ItemState, type Job } from "./job.js";
import type { Trace } from "./route.js";
import { NO_OTHER } from "./auto.js";
import { add, NO_LOOKS, NOTHING, total, used, weighed, type Source, type Usage, type Looks, type Used, type Spent } from "./usage.js";
import type { Who } from "./who.js";
import { Calls } from "./calls.js";
import { Watch } from "./watch.js";
import type { Review as Lines } from "./routine.js";
import { Blind, HIDDEN_TAB } from "./blind.js";
import type { Asked, Consent } from "./consent.js";
import { stopped, type Stop, type TabState, type Web } from "./web.js";
import { askWhere, compare } from "./saving.js";
import { byNames, wayLine, wentSo, type Given, type Told, type Way } from "./ways.js";

export type TaskState = "needs-grant" | "running" | "paused" | "confirm" | "handoff" | "done" | "failed" | "stopped" | "denied";
export const FINAL: TaskState[] = ["done", "failed", "stopped", "denied"];

export interface StepRecord {
  n: number;
  at: number;
  intent: string;
  actions: string[];
  /** A part of this step of the trail. */
  part?: string;
  status: ActV2Result["status"] | "running";
  review?: { level: Review["level"]; kind?: SensitiveKind | "save"; decided?: "proceed" | "stop" | "timeout"; by?: string };
  error?: string;
  app?: string;
  /** What the model needed to decide this step; `picture`: it saw one. */
  usage?: { tokens: number; picture: boolean; about: boolean };
  /** PKM brought its window from another screen. */
  moved?: boolean;
  /** Which item of the job it was for. */
  item?: number;
  /** Done in a page of Real Browser, without the mouse. */
  way?: "browser";
  /** Of a job: who chose it; `rule`: nobody had to be asked. */
  who?: "rule" | "model";
  /** Of a job: the purpose it belongs to (concept.ts). */
  node?: string;
}

export interface Banner { kind: "takeover" | "handoff" | "lock" | "idle" | "user" | "secure-desktop" | "limit" | "tab" | "hidden"; text?: string; /** It goes on by itself when the user leaves the computer alone. */ auto?: boolean }
export interface ConfirmView { confirmId: string; kind: ConfirmKind; sensitive: SensitiveKind; label: string; why?: string; deadline?: number;
  /** What is about to be sent, read back from the page; and whether one yes can cover the rest of the job. */
  lines?: Array<{ label: string; value: string }>; rest?: boolean; approvalId?: string | null }

/** A screen of the user's, as the helper lists it. */
export interface Display { id: string; number: number; place: string; x: number; y: number; width: number; height: number; scale: number; primary: boolean; current?: boolean; windows?: string[] }

export interface TaskRecord {
  id: string;
  kind: "task" | "session";
  /** The version of Desktop Control that did it. */
  plugin?: string;
  /** Who asked, as on the card. */
  who?: { name: string; kind: Who["kind"] };
  /** The plugin that asked for it (`tasks.start`); the goal and context are its words. */
  asker?: Asker;
  goal: string;
  /** Whoever asked does it itself, with the tools of own.ts: no model of PKM. */
  hands?: boolean;
  /** The items the goal is for, with what came of them. */
  job?: Job;
  /** It works in Real Browser now: the mouse and keyboard are the user's, and Esc twice does not stop it. */
  way?: "browser";
  /** The window of Real Browser this task may work in. */
  web?: { browser: string; sites: string[]; folders: string[]; open?: { title: string; why?: string }; in?: "open" | "window" };
  context?: string;
  /** The app limit: programs (executable names), as shown on the card and enforced by the helper. */
  apps?: string[];
  /** What they are called: file name → the name he knows. */
  appNames?: Record<string, string>;
  /** What Windows starts them by: for their icons. */ appEntries?: Record<string, string>;
  state: TaskState;
  reason?: string;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  /** The user's permission. A task's lasts until it ends; `until`: it came with "the next tasks too". */
  allowed?: { at: number; by: string; until?: number };
  /** A session's time (never on a task). */
  grant?: { minutes: number; expiresAt: number; by: string };
  /** It goes on by itself when the user leaves the computer alone (setting). */
  continues?: boolean;
  /** What the model used, and how much it may before PKM asks. */
  usage: Usage;
  /** Where the time at work went (ms). What the user needed for their part is not in it. */
  time?: Spent;
  /** Where the time to look went. */
  looks?: Looks;
  /** Where the model comes from, and which ones really answered as far as that is known. */
  source?: Source;
  answered?: string[];
  /** The same in words, for PKM's views; made when they ask. */
  used?: { en: Used; "zh-hans": Used };
  limits?: { tokens: number; minutes: number; steps: number; credits?: number; pictures?: number };
  /** What the caller knows of the program: a guide. It is kept for the next task in it. */
  given?: string;
  /** What has to be proven before the task is done (checks.ts). */
  checks?: Check[];
  /** The first place that was refused, and why: so that a failure explains itself. */
  refused?: { action: string; why: string; picture?: number[]; window?: string; scale?: number };
  /** Where the paper of a drawing program was. */
  paper?: { window?: number[]; scale?: number; paper?: number[] };
  /** The way that is given for it (ways.ts), and which one it went. */
  ways?: Given;
  /** What the caller allows at most; the settings do not raise it. */
  most?: { credits?: number; pictures?: number };
  /** What its last look could show: this program's window, or the whole screen. */
  sees?: { app: string; whole?: boolean };
  /** What was read on the way, written down at once: it is there however the task ends. */
  found?: Array<{ step: number; text: string }>;
  /** Whether the user lets this task look at the whole screen. */
  whole?: boolean;
  /** The global approval of the grant (Activity › Approvals, the VS Code notice, PKM.approvalBanner) while it is asked. */
  approvalId?: string | null;
  next?: string;
  /** Where the user sees the task list, or why not. */
  list?: string;
  /** What the current step waits for, with what is there now. */
  waiting?: string;
  /** What the task waits for the user to do or to answer. */
  request?: UserRequest | null;
  step: number;
  steps: StepRecord[];
  /** What he started meanwhile, in its order (line.ts). */
  line?: string[];
  /** What it does now, when no step says it (bar.ts). */
  doing?: Doing;
  /** It was done from the User manual and can be repeated without a model; `kept`: as this Recipe in Automation. */
  keeps?: true; kept?: string;
  /** It works out the parts; he was not asked yet. */
  thinks?: true;
  /** What was done and how: the bar and the page show it (trail.ts). */
  trail?: TrailData;
  /** What planning in stages and looking at each of them cost (stages.ts). */
  stages?: Measured;
  /** In one line, when it is over: how many steps, how they were done, what it cost, what was written into manuals. */
  how?: string;
  /** For the page: each step with how it was done. */
  shown?: Record<Lang, Shown[]>;
  /** "Let me show you" leads somewhere. */
  teaches?: boolean;
  confirm: ConfirmView | null;
  banner: Banner | null;
  steering: string[];
  /** What he said while it ran, for the page. */
  words?: Array<{ at: number; text: string; picture?: true }>;
  model?: string;
  speed: string;
  result?: { status: "done" | "partly" | "failed" | "stopped"; summary: string };
  /** What it brought, by the name of the part, as it was read in the program. */
  values?: Record<string, string>;
}

export interface Settings {
  grantMinutes: number; workMinutes: number; maxTokens: number; idleMinutes: number; continueByItself: boolean; showPage: "window" | "tab"; keepWays: boolean; keepSeen: boolean; speed: string; seenDays: number; seenMegabytes: number; blockedApps: string[]; allowedApps: string[];
  model: string; maxSteps: number; maxCredits: number; maxPictures: number; waitMinutes: number;
}
export const DEFAULTS: Settings = {
  grantMinutes: 30, workMinutes: 30, maxTokens: 200_000, idleMinutes: 10, speed: "normal", allowedApps: [], model: "", maxSteps: 60, maxCredits: 20, maxPictures: 40, waitMinutes: 30, continueByItself: true, showPage: "window", keepWays: true, keepSeen: true, seenDays: 3, seenMegabytes: 200,
  blockedApps: ["powershell.exe", "pwsh.exe", "cmd.exe", "WindowsTerminal.exe", "wt.exe", "conhost.exe", "regedit.exe", "Taskmgr.exe", "mmc.exe",
    "SecHealthUI.exe", "SystemSettings.exe", "Code.exe", "1Password", "Bitwarden", "KeePass", "LastPass", "Dashlane", "Credential Manager", "bank",
    "银行", "PayPal", "支付宝"],
};

export interface Frame {
  /** The picture; none when the model only gets the elements. */
  ref?: BlobRef;
  seq: number;
  /** Which of the last looks showed the same screen, by their `seq`. */
  like?: number[];
  width: number;
  height: number;
  scale: number;
  /** The window in front, as the helper counts them. */ frontId?: number;
  foreground: { app: string; title: string; pid: number; elevated: boolean; self?: boolean; /** Why PKM does nothing in it, and reads nothing there. */ refused?: string };
  screens?: Display[];
  /** The active window is on this screen, where the agent does not work. */
  elsewhere?: number;
  /** In front is no window of the task: PKM did not ask what is in it, and takes no picture of it by itself. */
  unread?: boolean;
  tookMs?: number;
  changed: number;
  idleMs: number;
  cursor?: { x: number; y: number };
  uiTree?: UiTree;
}

/** What a look at the screen brings: a picture of the active window, the whole screen, a part of the last picture, or none. */
/** What an action changed, judged in the helper (change.rs). */
export interface Change { nothing: boolean; /** Only what is under the pointer lights up. */ glow?: boolean; part?: number; place?: number[] | null; window?: "new" | "another" | null; title?: string | null; area?: number[]; pointer?: number[]; on?: { name?: string | null; role?: string | null; colour?: number[] }; /** PKM tried it a second time, by itself. */ again?: string }
/** Of an act: with what the screen says of it. */
export type Acted = ActV2Result & { change?: Change; /** What was typed and read back. */ notes?: string[] };

export interface Glance { what: "none" | "window" | "screen" | "area"; /** `area`: a part of the screen instead of the last picture. */ at?: number[]; x?: number; y?: number; width?: number; height?: number; maxEdge?: number }

/** Timing knobs (tests shorten them). */
export interface Timing { /** So often a model has to think of another way before it may say that there is none. */ back?: number;
  /** How long a picture he gave is drawn. */ drawS?: number; /** So long its own colours may take. */ coloursMs?: number; /** So long a dialog takes until all of it is there. */ dialogMs?: number; /** So long he is asked to show a part. */ showMs?: number; /** Before the next one that waits begins. */ lineMs?: number;
  /** So long it gathers what was found out before it is written. */ keepMs?: number;
  grantTimeoutMs: number; approveTimeoutMs?: number; /** They answered so short a time ago: no sound for the next question. */ thereMs?: number;
  /** A request that waits: shown again once after `remindMs`; the task ends after `waitMs` (default: the setting). */
  remindMs?: number; waitMs?: number;
  /** Off: a learning run goes straight to the closer look (its tests). */
  quick?: boolean;
  /** After "Done": how long a page may take before the step counts as not done. */
  recheckMs?: number;
  /** How long PKM waits for something to change after an action. */
  changeMs?: number;
  /** So long a small window that tells nothing may be the picture a program shows while it starts. */
  splashMs?: number;
  /** Off: the task begins with whatever is in front (tests of the app limit). */
  bring?: boolean;
  /** One minute of the settings and of a session. */
  minuteMs?: number;
  /** How long the screen says what came of a task. */
  noticeMs?: number;
  /** How long the card of a task that was not done stays when nobody clicks OK. */
  failedMs?: number;
  /** How long PKM Chat has to ask for a step of a task it started, before this plugin does. */
  chatMs?: number;
  /** How often it looks whether the user is done in a tab of the job, and whether a page still shows what they are asked about. */
  tabMs?: number;
  /** How long a step in a page is shown before it is done: at first, and later. */
  pace?: { follow: number; fast: number };
  /** How long (s) a page may take to say that a submit worked. */
  afterSubmitS?: number;
  /** How long the user has in the test of mouse and keyboard to do his part (hands.ts). */
  handsAskMs?: number;
  /** Tests: the user's word on the whole screen, given before. */
  wholeScreen?: boolean;
  /** A task whose caller does nothing ends after so long. */
  ownIdleMs?: number;
  /** How long (s) a file may take to begin, and may stand still. */
  fileS?: number;
  /** After so long without a question of the job how it goes, its rows are not gone on with. */
  unheardMs?: number;
  /** How long the tool's list may take to have the last rows. */
  listS?: number;
  /** How long a row that is different waits for the user before the others go on. */
  laterMs?: number;
  /** How often it is looked whether the list can be seen. */
  listMs?: number;
}

/** So many actions refused by the app limit since the user last let the task go on: it is their turn. */
const MAX_OUTSIDE = 3;
/** So often the model may try another way than the given one. */
const MAX_STRAYED = 5;
/** So many times in a row the agent tried to work in a window PKM never touches: it cannot do the task. */
const MAX_BLOCKED = 5;
/** So many times the user is asked for one step: once, and twice more when it was not done. */
const MAX_ASKED = 3;

/** What the user answered to a request. `none`: go on without an answer. */
interface Answer { action: "done" | "keep" | "text" | "none" | "stop" | "timeout" | "end"; text?: string; by: string; from?: Place }
/** The helper's words for a step it hands over → ours. */
const HANDED: Record<string, DoKind> = { password: "password", elevated: "admin", "secure-desktop": "secure-screen" };
const LEFT: Partial<Record<DoKind, Left>> = { password: "password", admin: "admin", "secure-screen": "secure" };
const isSecure = (error: unknown) => /^secure-desktop/.test((error as Error)?.message ?? "");

/** The action of our own agent that `pkm.computer` v2 does not have. */
export interface OpenAction { type: "open"; app?: string; target?: string; newWindow?: boolean }
export type Action = ActionV2 | OpenAction;

const summarize = (a: Action): string => {
  const at = "element" in a && (a as { element?: string }).element ? (a as { element: string }).element : "x" in a ? `${Math.round((a as { x: number }).x)},${Math.round((a as { y: number }).y)}` : "";
  switch (a.type) {
    case "type": return `type ${[...a.text].length} characters`;
    case "keypress": return `keys ${a.keys.join("+")}`;
    case "key_down": case "key_up": return `${a.type} ${a.key}`;
    case "focus_app": return `focus ${a.app}`;
    case "open": return `open ${[a.target, a.app].filter(Boolean).join(" in ")}`;
    case "wait": return `wait ${a.ms} ms`;
    case "drag": return `drag ${a.path.length} points`;
    case "handoff": return `handoff: ${a.reason}`;
    case "annotate": return `annotate ${a.shape}`;
    case "annotate_clear": return "annotate_clear";
    default: return `${a.type} ${at}`.trim();
  }
};

export interface GrantAsk {
  /** What the programs of the limit are called: file name → name. */
  names?: Record<string, string>;
  /** What Windows starts them by: for their icons. */ entries?: Record<string, string>;
  kind: "task" | "session";
  goal: string;
  web?: TaskRecord["web"];
  job?: Job;
  apps?: string[];
  who?: string;
  model: string;
  /** Copilot goes through VS Code, and could be used directly. */
  direct?: boolean;
  /** Its credits are reported: they are the limit, not the tokens. */
  credits?: boolean;
  /** Whoever asks does it itself. */
  hands?: boolean;
  ways?: Way[];
  settings: Pick<Settings, "grantMinutes" | "workMinutes" | "maxTokens" | "continueByItself"> & Partial<Pick<Settings, "maxCredits" | "maxPictures">>;
  most?: TaskRecord["most"];
  /** The parts it will be done in, and what is doubtful (loop.ts). */
  ahead?: Ahead | null;
  displays?: Display[];
  /** Offer to allow the next tasks of the same one too. */
  next?: { short: string; until: number };
  /** Offer that the same one may look at the pictures of this task: how it is called. */
  shows?: string;
  now?: number;
  minuteMs?: number;
}

/** Thinking that takes longer is said on the screen. */
const THINKS_MS = 700;
/** A promise and what fulfils it. */
function later<T>() {
  let resolve!: (value: T) => void;
  return { promise: new Promise<T>(r => { resolve = r; }), resolve };
}
/** Programs with a web engine in them, which notice that somebody asks what is in their windows (README, "What other programs may notice"). */
const WEB_APPS = /^(code( - insiders)?|vscodium|cursor|windsurf|chrome|msedge|brave|opera|vivaldi|firefox|slack|discord|ms-teams|teams|olk|notion|obsidian|figma|postman|spotify|signal|whatsapp|github ?desktop|github copilot|claude|chatgpt)\.exe$/i;
/** How to stop and what the mouse does, in one line. */
const stopLine = (s: Pick<Settings, "continueByItself">, w: ReturnType<typeof words>) => s.continueByItself ? w.grantStop : w.grantStopOnly;
const sessionTimes = (minutes: number) => [...new Set([minutes, 15, 60, 120])].filter(m => m >= 5 && m <= 480).sort((a, b) => a - b);

/**
 * The permission card: everything the user has to know before the click. A task is allowed until it ends; a session until a
 * time. Also drawn, unseen, before anybody is asked (`check`).
 */
export function grantCard(lang: Lang, ask: GrantAsk) {
  const w = words(lang), { settings } = ask, now = ask.now ?? Date.now(), minute = ask.minuteMs ?? 60_000;
  const text = (t: string) => ({ style: "text", text: t }), note = (t: string) => ({ style: "note", text: t });
  const withIcons = (icons: string[], t: string) => ({ ...text(t), ...(icons.length ? { icons } : {}) });
  const screens = (ask.displays?.length ?? 0) > 1 ? [{ style: "choice", id: "screen", text: w.grantScreen, value: "auto", items: [{ id: "auto", label: w.grantScreenAuto },
    ...ask.displays!.map(d => ({ id: String(d.number), label: `${d.number}${w.places[d.place] ? ` (${w.places[d.place]})` : ""}` }))] }] : [];
  const icons = ask.apps?.flatMap(a => ask.entries?.[a] ?? []) ?? [];
  const apps = withIcons(icons, ask.apps?.length ? fill(w.grantAppsOnly, { apps: ask.apps.map(a => { const n = ask.names?.[a]; return n && n.toLowerCase() !== a.replace(/\.exe$/, "") ? `${n} (${a})` : a; }).join(", ") }) : w.grantApps);
  const noticing = ask.apps?.filter(a => WEB_APPS.test(a)) ?? [];
  const reads = noticing.length ? [note(fill(w.grantReader, { apps: noticing.join(", ") }) + (noticing.some(a => /^code/i.test(a)) ? w.grantReaderCode : ""))] : [];
  const doubt = ask.ahead?.doubt, parts = ask.ahead?.parts ?? [];
  const base = { card: "grant", kind: "grant", copy: w.copy, copied: w.copied, buttons: doubt ? doubt.buttons.map(({ id, label, main }) => ({ id: id === "stop" ? "deny" : `allow:${id}`, label, ...(main ? { primary: true } : {}) })) : [{ id: "allow", label: w.allow, primary: true }, ...(ask.ahead?.other ? [{ id: `allow:${ask.ahead.other.id}`, label: ask.ahead.other.label }] : []), { id: "deny", label: w.deny }] };
  if (ask.kind === "session") {
    const who = ask.who ?? "PKM";
    return { ...base, caption: words(lang).ask.feature, title: fill(w.sessionTitle, { who, time: clock(now + settings.grantMinutes * minute, lang) }), rows: [
      text(fill(w.sessionFor, { goal: ask.goal })), { style: "choice", id: "minutes", text: w.sessionUntil, value: String(settings.grantMinutes), items: sessionTimes(settings.grantMinutes).map(m => ({ id: String(m), label: clock(now + m * minute, lang) })) },
      apps, ...reads, ...screens, note(fill(w.grantModel, { model: ask.model })), note(w.sessionEnds), note(stopLine(ask.settings, w))] };
  }
  const web = ask.web ? [...webLines(ask.web, w).map(text), ...(ask.web.open && !ask.web.open.why ? [{ style: "choice", id: "page", text: w.web.pageIn, value: ask.web.in ?? "open", items: [{ id: "open", label: w.web.inOpen }, { id: "window", label: w.web.inWindow }] }] : [])] : [];
  if (ask.job?.steps || ask.job?.learn) {
    // The same steps for a table: all of it can be read, and no model looks at anything.
    const { items, steps, learn, right } = ask.job, columns = Object.keys(items[0]?.values ?? {}).filter(k => k !== "name"), before = items.filter(i => i.earlier).length;
    return { ...base, caption: ask.who ? fill(w.grantFrom, { who: ask.who }) : words(lang).ask.feature, title: w.grantTitle, rows: [text(ask.goal.slice(0, 600)),
      { style: "table", columns: [fill(w.web.rows, { n: items.length }), ...columns], rows: items.map(i => [i.name, ...columns.map(c => i.values![c])]) }, ...(before ? [note(fill(w.web.earlier, { n: before }))] : []),
      ...(right ? [text(fill(w.web.right, { right }))] : []), ...web, note(learn ? w.web.learns : w.web.noModel), ...(learn ? [note(fill(w.grantModel, { model: ask.model })), ...(ask.direct ? [note(w.grantDirect)] : [])] : []), ...(ask.job.save ? [text(w.save.card)] : learn || steps?.some(s => s.do === "submit") ? [note(w.web.reviews)] : []), note(w.web.stop)] };
  }
  // What will be done says the most; the rest in two lines. What the caller limits or whom it comes from needs all of it.
  if (ask.ahead && !ask.who && !ask.web && !ask.ways && !ask.job) return { ...base, caption: words(lang).ask.feature, title: w.grantTitle, rows: [{ style: "task", text: ask.goal }, ...parts.slice(0, 12).map((p, i) => text(`${i + 1}. ${p}`)), ...(parts.length > 12 ? [text("…")] : []), ...(doubt ? [text(doubt.text)] : []), ...(ask.ahead.choice ? [{ style: "choice", id: "way", ...ask.ahead.choice }] : []), ...(ask.ahead.note ? [note(ask.ahead.note)] : []), apps, ...reads, ...screens,
    note(fill(w.grantShort, { model: ask.model })), ...(ask.direct ? [note(w.grantDirect)] : []), note(fill(w.grantShortEnds, { minutes: settings.workMinutes, credits: Math.min(settings.maxCredits ?? DEFAULTS.maxCredits, ask.most?.credits ?? Infinity) }))] };
  return { ...base, caption: ask.who ? fill(w.grantFrom, { who: ask.who }) : words(lang).ask.feature, title: w.grantTitle, rows: [
    { style: "task", text: ask.job && ask.job.only === undefined ? whole(ask.goal, ask.job, lang) : ask.goal }, ...parts.slice(0, 12).map((p, i) => text(`${i + 1}. ${p}`)), ...(doubt ? [text(doubt.text)] : []), ...web, ...(ask.ways ? [text(fill(w.ways.card, { ways: ask.ways.map(o => w.ways.names[o]).join(w.ways.and) }))] : []), apps, ...reads, ...screens, ...(ask.hands ? [note(w.ownCard), note(w.ownEnds)] : [note(fill(w.grantModel, { model: ask.model })), ...(ask.direct ? [note(w.grantDirect)] : []),
    note(fill(ask.job && ask.job.only === undefined ? w.job.ends : ask.credits ? w.grantEndsCredits : w.grantEnds, { minutes: settings.workMinutes, credits: settings.maxCredits ?? DEFAULTS.maxCredits, pictures: settings.maxPictures ?? DEFAULTS.maxPictures, tokens: number(settings.maxTokens, lang) })), ...mostLine(ask.most, lang).map(note)]),
    ...(ask.next ? [{ style: "check", id: "next", value: false, text: fill(w.grantNext, { who: ask.next.short, time: clock(ask.next.until, lang) }) }] : []), ...(ask.shows && !ask.hands ? [{ style: "check", id: "shows", value: false, text: fill(w.grantShows, { who: ask.shows }) }] : []), note(stopLine(ask.settings, w)), ...(ask.web ? [note(w.web.stopMixed)] : [])] };
}

/** What the caller allows at most, for the card. */
function mostLine(most: TaskRecord["most"], lang: Lang): string[] {
  const w = words(lang), what = [...(most?.credits !== undefined ? [fill(w.used.credits, { n: number(most.credits, lang) })] : []), ...(most?.pictures !== undefined ? [fill(w.mostPictures, { n: most.pictures })] : [])];
  return what.length ? [fill(w.grantMost, { what: what.join(w.used.comma) })] : [];
}

interface Decision { allow: boolean; /** On a card with a doubt: what he chose. */ word?: string; /** How it is done, when the card offers several ways. */ way?: string; by: string; minutes?: number; screen?: number; next?: boolean; shows?: boolean; page?: "open" | "window" }

/** Where it works in Real Browser, and with which files. */
function webLines(web: NonNullable<TaskRecord["web"]>, w: ReturnType<typeof words>): string[] {
  const { browser, open } = web, sites = web.sites.join(", ");
  return [open && !open.why ? fill(w.web.whereOpen, { browser, sites, title: open.title }) : `${fill(w.web.where, { browser, sites })}${open?.why && open.why !== "hidden" ? ` ${fill(w.web.protects, { title: open.title, why: w.web.whyKept[open.why as keyof typeof w.web.whyKept] ?? w.web.whyKept.yours })}` : ""}`,
    ...(web.folders.length ? [fill(w.web.files, { folders: web.folders.join("; ") })] : [])];
}

/** An answer given in the job, as the place of that choice on the card about a row that is different (rows.ts). */
const ANSWER: Record<string, number> = { right: 0, leave: 2, again: -2 };

/** What a task gets from outside itself. */
export interface Around {
  /** In their open tab or apart from it: kept for this site. */
  keepPage?: (where: "open" | "window") => void;
  /** The user clicked "Do these again" on their screen: a new job for these rows. */
  again?: (names: string[]) => Promise<void> | void;
  displays?: Display[];
  /** What this computer takes without losing anything (hands.ts). */
  pace?: { pointUs?: number | null; characterUs?: number | null } | null;
  /** Where the user had the task list, by screen layout; and to keep it. */
  places?: Record<string, unknown>;
  keepPlace?: (layout: string, place: unknown) => void;
  who?: Who;
  /** The user allowed the next tasks of the same asker until then: this one is not asked about. */
  until?: number | null;
  /** They do so now, on this card. */
  allowNext?: (until: number) => void;
  /** The user said no on the card. */
  refused?: () => void;
  /** Whether what is written down before a submit is on the disk. */
  written?: () => Promise<boolean>;
  /** For a job of PKM's Jobs (doer.ts): the kernel's permission covers it, and what waits for the user is the job's own entry in Needs You. */
  job?: { allowed: boolean; /** A click on the card that leaves a row out counts there, too. Else only the job asks about that. */ vouched: boolean; /** What his "OK for the rest of this job" covers: it holds for all rounds of the job. */ rest: Set<string>; /** The row is over: whether the next one may begin. */ over(): Promise<boolean> };
}

interface LookOptions { /** `same`: what was read a moment ago stays; only the picture is added. */ uiTree?: boolean | "same"; maxEdge?: number; settleMs?: number; image?: Glance; screen?: number }

/** The user's word on what a page is about to send. */
export interface Sent { answer: "once" | "rest" | "no" | "denied" | "timeout" | "changed" | "end"; by: string; /** The kernel's review it was said to. */ approval?: string }

/** A review of a step the model decided without a picture: it has to look first, then say it again. */
export const NEEDS_PICTURE = "needs-picture";

/** The job's tab is closed, or Real Browser ended the job: looking again brings nothing. */
export class Gone extends Error {}

export class DesktopTask {
  readonly record: TaskRecord;
  private frame: Frame | null = null;
  private heldImage: BlobRef | null = null;
  private tree: UiTree | null = null;
  private waiters = new Set<() => void>();
  private offEvents: () => void = () => {};
  private grantDecision: ((d: Decision) => void) | null = null;
  private confirmDecision: ((d: { decision: "proceed" | "stop"; by: string }) => void) | null = null;
  private expiryTimers: NodeJS.Timeout[] = [];
  /** How long it has worked (waiting for the user does not count), and since when it works now. */
  private worked = 0;
  private working: number | null = null;
  private limits = { tokens: 0, ms: 0, steps: 0, nano: 0, pictures: 0 };
  /** The dearest call so far: the next one may be like it. */
  private dearest = 0;
  private ticks: NodeJS.Timeout | undefined;
  private blocked = 0;
  /** The last look: what the model saw of the screen. */
  private pictured = false;
  private notice: Promise<void> = Promise.resolve();
  private readonly minute: number;
  /** How long the overlay was out of PKM's own pictures, all of them. */
  private looks = { n: 0, ms: 0 };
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
  /** He shows a part that PKM could not do (show/one.ts): the task pauses meanwhile, and stays paused. */
  showOne?: (a: Wanted) => Promise<One | null>;
  /** What he showed, done in this task with other values. */
  doShown?: (a: Omit<Parameters<typeof doShown>[2], "taken">) => ReturnType<typeof doShown>;
  readonly trail = new Trail(() => { this.record.trail = this.trail.data(); this.changed(); });
  private panelPhase: PanelPhase = "looking";
  private readonly panelSender: PanelSender;

  constructor(
    private readonly ctx: PluginContext,
    readonly link: HelperLink,
    goal: { goal: string; context?: string; apps?: string[]; asker?: Asker; kind?: "task" | "session"; job?: Job; web?: TaskRecord["web"]; hands?: boolean; most?: TaskRecord["most"]; given?: string; checks?: Check[]; ways?: Way[] },
    private readonly settings: Settings,
    readonly lang: Lang,
    readonly timing: Timing,
    private readonly onChange: (task: DesktopTask, durable: boolean) => void,
    /** PKM Chat started it: it may ask for the user's steps in Needs You itself. */
    private readonly fromChat = false,
    private readonly around: Around = {},
  ) {
    this.minute = timing.minuteMs ?? 60_000;
    this.record = { id: randomUUID(), kind: goal.kind ?? "task", plugin: ctx.manifest?.version, ...(around.who ? { who: { name: around.who.name, kind: around.who.kind } } : {}), continues: settings.continueByItself, usage: { ...NOTHING }, ...(goal.asker ? { asker: goal.asker } : {}), goal: goal.goal, ...(goal.hands ? { hands: true } : {}), ...(goal.most ? { most: goal.most } : {}), ...(goal.given ? { given: goal.given } : {}), ...(goal.checks ? { checks: goal.checks } : {}), ...(goal.ways ? { ways: { only: goal.ways } } : {}), ...(goal.job ? { job: goal.job } : {}), ...(goal.web ? { web: goal.web } : {}), context: goal.context, apps: goal.apps, state: "needs-grant", createdAt: Date.now(), step: 0,
      steps: [], confirm: null, banner: null, steering: [], speed: settings.speed };
    if (timing.wholeScreen !== undefined) this.record.whole = timing.wholeScreen;
    this.seen = new Seen(ctx, settings.keepSeen !== false, { task: this.record.id, title: clean(goal.job?.title ?? goal.goal, 200), goal: goal.goal, at: this.record.createdAt, ...(around.who?.key ? { asker: around.who.key, askerName: around.who.name } : {}) });
    this.record.trail = this.trail.data();
    this.blind = new Blind(ctx, link);
    this.panelSender = new PanelSender(({ op: _, ...content }) => link.request("panel", content, 1000));
    this.offEvents = link.onEvent(e => this.onHelperEvent(e));
  }

  get id() { return this.record.id; }
  get state() { return this.record.state; }
  get final() { return FINAL.includes(this.record.state); }
  get lastFrame() { return this.frame; }
  /** What was read of the window in front the last time; null: nothing yet. */
  get read() { return this.tree?.nodes ?? null; }

  private phaseAt = Date.now();
  /** What goes on when no step says it: the bar shows it at once. Null: the steps speak again. */
  doing(d: Omit<Doing, "at"> | null) {
    const was = this.record.doing;
    if (d) this.record.doing = { ...d, at: was?.kind === d.kind && was.what === d.what ? was.at : Date.now() }; else delete this.record.doing;
    this.updatePanel();
  }
  setPanelPhase(phase: PanelPhase) {
    if (this.panelPhase !== phase) this.phaseAt = Date.now();
    this.panelPhase = phase;
    this.updatePanel();
  }

  private updatePanel() {
    if (this.final) { this.panelSender.close(); clearInterval(this.ticks); return; }
    if (this.record.startedAt === undefined) return;
    const icon = this.icon();
    this.panelSender.update({ ...panel(this.record, this.panelPhase, this.lang, this.watch ?? undefined, this.workedMs, this.phaseAt), ...(icon ? { icon } : {}) });
    // The time at the top goes on while the model thinks.
    if (!this.ticks) (this.ticks = setInterval(() => { if (this.record.state === "running") this.updatePanel(); }, 1000)).unref?.();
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
    const now = Date.now();
    if (this.working !== null) this.worked += now - this.working;
    this.working = state === "running" ? now : null;
    Object.assign(this.record, { state }, extra);
    this.changed(durable || FINAL.includes(state));
  }

  // ---- permission ---------------------------------------------------------------------------------------------------

  private get who(): string | undefined { return this.record.asker ? shownName(this.record.asker) : this.around.who?.name; }

  /** Names are looked up and parts worked out first: only when the question is there it can be answered. */
  private knows: () => void = () => undefined;
  readonly known: Promise<void> = new Promise(r => { this.knows = r; });
  /** A program whose manual is kept under another name than its file has: that name → the file. */
  opens?: Record<string, string>;
  /** By what Windows starts them: file name → its entry. */
  programs?: Record<string, string>;
  /** By what Windows starts a program of which only the file name is known: for its icon (programs.ts). */
  entryOf?: (exe: string) => Promise<string | null>;
  private readonly entries = new Map<string, string | null>();
  /** The icon of the program it works in now: the one in front when it is one of this task's, else the first of them. Looked up once; the bar gets it then. */
  private icon(): string | undefined {
    const front = this.frame?.foreground?.app?.toLowerCase(), its = this.record.apps?.map(a => a.toLowerCase()), exe = this.record.way === "browser" ? undefined : its?.length ? front && its.includes(front) ? front : its[0] : front;
    if (!exe) return undefined;
    if (this.record.appEntries?.[exe]) return this.record.appEntries[exe];
    if (!this.entries.has(exe)) {
      this.entries.set(exe, null);
      void this.entryOf?.(exe).then(id => { if (id) { this.entries.set(exe, id); this.updatePanel(); } }, () => undefined);
    }
    return this.entries.get(exe) ?? undefined;
  }

  /** Which programs are meant by the names of the limit (programs.ts); in words why not, when nobody could say. */
  which?: () => Promise<string | null>;
  /** A name in an action, as a program: `null` when there is none like it, with the nearest in words. */
  program?: (name: string) => Promise<{ exe: string } | { why: string }>;

  /** What will be done, when it is known before he is asked; and his word on what is doubtful, before the work begins. */
  ahead: Ahead | null = null;
  /** What it does, step by step, for the next time (route.ts). */
  trace: Trace | null = null;
  /** The words it is kept under, with {names} for its values. */
  kept?: { template: string; values: Record<string, string | number> };
  chose?: (word: string) => Promise<void>;
  /** What he clicked opens another question, or needs looking for: the card once more, with that. Null: all is settled and it can begin. */
  settles?: (word: string) => Promise<Ahead | null>;
  /** The way he took on the card. */
  takes?: (way: string) => void;
  waits(line: string[]) { if (this.final || String(this.record.line ?? []) === String(line)) return; if (line.length) this.record.line = line; else delete this.record.line; this.changed(); }
  /** Working out the parts, before he is asked. */
  thinks(on: boolean) {
    if (on) this.record.thinks = true; else delete this.record.thinks;
    clearTimeout(this.thinking); this.thinking = undefined;
    if (on) { this.thinking = setTimeout(() => { this.thinkingShown = true; const w = words(this.lang); void this.link.request("card", { card: "thinks", kind: "soon", caption: w.ask.feature, title: w.thinks, rows: [{ style: "text", text: clean(this.record.goal, 200) }, { style: "note", text: w.thinksFree }], buttons: [{ id: "stop", label: w.thinksStop }] }).catch(() => undefined); }, THINKS_MS); this.thinking.unref?.(); }
    else if (this.thinkingShown) { this.thinkingShown = false; void this.link.request("card.hide", { card: "thinks" }).catch(() => undefined); }
    this.changed();
  }
  private thinking?: NodeJS.Timeout;
  private thinkingShown = false;

  /** Show the permission card on the screen and wait for the user's decision: the only question before it works. */
  async requestGrant(model: string, source?: Source, direct?: boolean): Promise<boolean> {
    const looking = this.which?.().catch((error: Error) => error.message);
    const no = await looking;
    if (this.final) return false;
    if (no) { await this.end("failed", no, no); return false; }
    const limit = this.record.apps ?? [], task = this.record.kind === "task";
    this.record.model = model;
    if (source) this.record.source = source;
    this.limits = this.more();
    if (task) this.record.limits = { tokens: this.settings.maxTokens, minutes: this.settings.workMinutes, steps: this.settings.maxSteps, ...this.shownLimits() };
    const nextUntil = Date.now() + this.settings.grantMinutes * this.minute;
    const next = task && this.around.who?.key && this.around.allowNext ? { short: this.around.who.short, until: nextUntil } : undefined;
    const asks = () => this.askGrant({ kind: this.record.kind, goal: this.record.goal, ...(this.record.appNames ? { names: this.record.appNames } : {}), ...(this.record.appEntries ? { entries: this.record.appEntries } : {}), hands: this.record.hands, ways: this.record.ways?.only, most: this.record.most, ...(task && this.ahead ? { ahead: this.ahead } : {}), direct, ...(source?.copilot ? { credits: true } : {}), job: this.record.job, web: this.record.web, apps: limit, who: this.who, model, settings: this.settings, displays: this.around.displays, next, ...(task && this.around.who?.key && this.settings.keepSeen !== false ? { shows: this.around.who.short } : {}), minuteMs: this.minute });
    let d = task && this.around.job?.allowed ? { allow: true, by: "permission" } as Decision : task && this.around.until ? { allow: true, by: "user:earlier" } as Decision : await asks();
    // What is still open is settled first, with the mouse still his: nothing stands still on his screen because PKM has yet to look for something.
    if (d.allow && d.way) this.takes?.(d.way);
    for (let next; d.allow && d.word && this.settles && !this.final; d = await asks(), d.allow && d.way && this.takes?.(d.way)) {
      this.thinks(true);
      try { next = await this.settles(d.word); } finally { this.thinks(false); }
      if (!next || this.final) break;
      this.ahead = next;
    }
    this.knows();
    if (!d.allow) {
      if (/^(user|approval):/.test(d.by)) this.around.refused?.();
      if (!this.final) await this.end("denied", d.by === "timeout" ? "you did not allow it within 5 minutes" : "you did not allow it");
      return false;
    }
    if (next && d.next) this.around.allowNext!(next.until);
    if (d.shows && this.around.who?.key) await this.seen.share();
    if (d.word) await this.chose?.(d.word);
    if (this.final) return false;
    const given = this.record.ways?.only ?? [];
    forgetOpen();
    const begun = await this.link.request<{ only?: number; ways?: number }>("session.begin", { blocked: this.settings.blockedApps, allowed: this.settings.allowedApps, only: limit, ...(given.length ? { ways: given } : {}), ...(this.programs ? { programs: this.programs } : {}),
      speed: this.settings.speed, title: this.record.goal.slice(0, 2000), keep: { asks: asksOnly(this.record.goal) }, hidden: hiddenNames(), continues: this.settings.continueByItself, labels: overlayLabels(this.lang), places: this.around.places ?? {}, ...(this.around.pace ? { pace: this.around.pace } : {}), ...(d.screen ? { screen: d.screen } : {}) });
    if ((begun?.only ?? 0) !== limit.length) {
      await this.end("failed", "the desktop helper does not enforce the app limit you were shown; reinstall Desktop Control");
      return false;
    }
    if ((begun?.ways ?? 0) !== given.length) {
      await this.end("failed", "the desktop helper does not enforce the way that was given; reinstall Desktop Control");
      return false;
    }
    if (this.web) await this.web.allow(d.by, this.record.job?.save?.folder);
    if (this.web && d.page) { this.web.plan.in = d.page; this.around.keepPage?.(d.page); }
    if (this.web && this.record.job) this.web.raise = at => this.link.request("page.seen", { ...at, above: true });
    if (this.web && this.record.job) this.web.hand = p => this.link.request("page.point", p, 3000);
    if (this.web && this.record.job) this.watch = new Watch(this.link, this.web, () => this.changed(), this.timing.pace);
    const allowed = { at: Date.now(), by: d.by, ...(this.around.until ? { until: this.around.until } : {}) };
    let grant: TaskRecord["grant"];
    if (!task) {
      const minutes = d.minutes ?? this.settings.grantMinutes;
      grant = { minutes, expiresAt: Date.now() + minutes * this.minute, by: d.by };
    }
    // Before anything is done: a copy of what has to stay as it is.
    if (this.record.kind === "task") await this.files.begin();
    this.goOn("", { allowed, ...(grant ? { grant } : {}), startedAt: Date.now() }, true);
    if (grant) this.scheduleEnd();
    const looks = setInterval(() => void this.listed(), this.timing.listMs ?? 4000);
    looks.unref?.();
    this.expiryTimers.push(looks);
    // A job of PKM's Jobs asked already.
    if (this.web && this.record.job?.save && !this.record.job.save.folder) return askWhere(this, this.web, this.lang);
    return true;
  }

  private async askGrant(ask: GrantAsk): Promise<Decision> {
    const decided = new Promise<Decision>(resolve => { this.grantDecision = resolve; });
    this.knows();
    const known = Date.now();
    await this.link.request("card", grantCard(this.lang, ask));
    // Their own task from PKM Chat: they are here and wait for the card.
    if (!this.fromChat) this.calls.waits("grant", `${words(this.lang).grantTitle} ${clean(ask.job?.title ?? ask.goal, 120)}`, known);
    // The same request as one global approval: decided on the screen, in PKM Chat's card, in Activity › Approvals or in
    // the VS Code notice — whichever comes first (the others are withdrawn).
    this.record.approvalId = await this.askJob(ask).catch(error => { this.ctx.log.warn(`grant approval: ${(error as Error).message}`); return null; });
    this.onChange(this, true);
    const timeout = new Promise<Decision>(resolve => setTimeout(() => resolve({ allow: false, by: "timeout" }), this.timing.grantTimeoutMs).unref?.());
    const stopped = this.waitFinal().then(() => ({ allow: false, by: "stopped" }));
    const d: Decision = await Promise.race([decided, timeout, stopped]);
    this.grantDecision = null;
    this.calls.over(d.by !== "timeout" && d.by !== "stopped");
    await this.link.request("card.hide", { card: "grant" }).catch(() => undefined);
    const approval = this.record.approvalId;
    this.record.approvalId = null;
    if (approval && this.grantAsked && d.by === "user:screen" && await this.consent!.answer(this.grantAsked, d.allow ? "once" : "deny")) return d;
    if (approval && !d.by.startsWith("approval")) await this.ctx.call("pkm.approvals", "cancel", { id: approval }).catch(() => undefined);
    return d;
  }

  /** A session has a time: told two minutes before, longer with one click, and over then. */
  private scheduleEnd() {
    this.expiryTimers.forEach(clearTimeout);
    const g = this.record.grant;
    if (!g) return;
    const later = (at: number, run: () => void) => { const t = setTimeout(run, Math.max(0, at - Date.now())); t.unref?.(); return t; };
    this.expiryTimers = [later(g.expiresAt - 2 * this.minute, () => void this.sayEnd()), later(g.expiresAt, () => void this.end("stopped", `the time you allowed ended${this.open ? `; not done: ${shortOf(this.open.request, this.lang)}` : ""}`))];
  }
  private async sayEnd() {
    const g = this.record.grant, w = words(this.lang);
    // An open question stays on the screen: it is what waits.
    if (!g || this.final || this.open || this.record.confirm) return;
    await this.link.request("card", { card: "soon", kind: "soon", caption: w.ask.feature, title: fill(w.soonTitle, { who: this.who ?? "PKM", time: clock(g.expiresAt, this.lang) }), rows: [],
      buttons: [{ id: "more", label: fill(w.soonMore, { time: clock(g.expiresAt + g.minutes * this.minute, this.lang) }), primary: true }, { id: "end", label: w.soonEnd }] }).catch(() => undefined);
  }
  /** The user's click: the same time again. */
  async extend(by: string) {
    const g = this.record.grant;
    if (!g || this.final) return false;
    this.record.grant = { ...g, expiresAt: g.expiresAt + g.minutes * this.minute };
    this.ctx.log.info?.(`desktop session ${this.id}: longer, by ${by}`);
    this.scheduleEnd();
    this.changed(true);
    await this.link.request("card.hide", { card: "soon" }).catch(() => undefined);
    return true;
  }

  /** A job on web pages is asked with its lines, so that the kernel knows what it covers: these sites, folders and submits. */
  private async askJob(ask: GrantAsk): Promise<string | null> {
    const job = this.record.job, web = this.record.web;
    if (!this.consent || !job?.steps || !web) return this.askApproval(ask);
    const n = job.items.filter(i => i.state === "open").length, submits = job.steps.filter(s => s.do === "submit");
    try {
      this.grantAsked = await this.consent.job(whole(this.record.goal, job, this.lang), [
        ...web.sites.map(site => ({ action: "realbrowser.navigate", resource: site })), ...web.sites.flatMap(site => web.folders.map(folder => ({ action: "realbrowser.upload", resource: site, with: { folder } }))),
        ...submits.map(s => ({ action: "realbrowser.submit", resource: web.sites[0], with: { kind: "submit", label: s.name }, times: n, askEach: true }))]);
    } catch (error) {
      this.ctx.log.warn(`asking for the whole job: ${(error as Error).message}`);
      return this.askApproval(ask);
    }
    // The user said yes to exactly this before: not a second question.
    if (this.grantAsked.state === "allowed") this.decideGrant(true, "permission");
    return this.grantAsked.approval ?? null;
  }

  /** The permission as a pending approval: what will happen, in plain words, for this task (pkm.approvals). */
  private async askApproval(ask: GrantAsk): Promise<string | null> {
    const [en, zh] = [words("en"), words("zh-hans")];
    const goal = (this.record.job && this.record.job.only === undefined ? whole(this.record.goal, this.record.job, "en") : this.record.goal).slice(0, 300), task = ask.kind === "task", minutes = this.settings.grantMinutes;
    const who = this.who, kind = this.around.who?.kind;
    const until = (lang: Lang) => clock(Date.now() + minutes * this.minute, lang);
    const title = (w: typeof en, lang: Lang) => (task ? `${w.grantTitle} ${goal}` : fill(w.sessionTitle, { who: who ?? "PKM", time: until(lang) })).slice(0, 480);
    const lines = (w: typeof en, lang: Lang) => [...(who && task ? [fill(w.grantFrom, { who })] : []), ...(task ? [] : [fill(w.sessionFor, { goal })]), ...(ask.ahead ? [ask.ahead.parts.length ? `${ask.ahead.parts.join(w.used.comma)}.` : "", ask.ahead.doubt?.text ?? ""].filter(Boolean) : []), this.record.apps?.length ? fill(w.grantAppsOnly, { apps: this.record.apps.join(", ") }) : w.grantApps,
      ...(this.record.web ? webLines(this.record.web, w) : []),
      ...(this.record.job?.learn ? [w.web.learns, w.web.reviews] : this.record.job?.steps ? [w.web.noModel, w.web.reviews] : [fill(w.grantModel, { model: ask.model })]), task ? [fill(ask.credits ? w.grantEndsCredits : w.grantEnds, { minutes: this.settings.workMinutes, credits: this.settings.maxCredits, pictures: this.settings.maxPictures, tokens: number(this.settings.maxTokens, lang) }), ...mostLine(this.record.most, lang)].join(" ") : w.sessionEnds, stopLine(this.settings, w)].join(lang === "en" ? " " : "");
    const by = this.record.asker ? "plugin" : kind === "machine" ? "remote" : "agent", name = who ?? ask.model;
    const a = await this.ctx.call<{ id: string }>("pkm.approvals", "request", {
      title: title(en, "en"), action: "desktop.grant", resource: this.record.id, arguments: { task: this.record.id, ...(task ? {} : { minutes }) }, operationId: `grant:${this.record.id}`,
      timeoutMs: Math.max(1000, this.timing.grantTimeoutMs),
      detail: {
        title: { en: title(en, "en"), "zh-hans": title(zh, "zh-hans") },
        feature: { en: "Desktop Control", "zh-hans": "桌面操控" },
        action: { en: lines(en, "en"), "zh-hans": lines(zh, "zh-hans") },
        kind: "command", grant: "execute", target: { en: "this computer's screen, mouse and keyboard", "zh-hans": "这台电脑的屏幕、鼠标和键盘" },
        // How long it lasts: a task until it ends, a session for a time.
        ...(task ? { lasts: "until-ended", endIn: { en: "the task list on your screen (it also ends when the task is done)", "zh-hans": "屏幕上的任务列表（任务完成时也会结束）" } } : { lasts: "minutes", lastsMinutes: minutes }),
        askedBy: { kind: by, name, names: { en: name, "zh-hans": name } }, task: { kind: "adhoc" },
      } });
    return a?.id ?? null;
  }

  /** The user's decision (a click in PKM's UI). `minutes`: only a session has them. */
  decideGrant(allow: boolean, by: string, more: { word?: string; way?: string; minutes?: number; screen?: number; next?: boolean; shows?: boolean } = {}): boolean {
    if (!this.grantDecision) return false;
    const { minutes, screen } = more;
    this.grantDecision({ allow, by, ...(more.word ? { word: more.word } : {}), ...(more.way ? { way: more.way } : {}), ...(minutes && minutes >= 5 && minutes <= 480 ? { minutes } : {}), ...(screen && this.around.displays?.some(d => d.number === screen) ? { screen } : {}), ...(more.next === true ? { next: true } : {}), ...(more.shows === true ? { shows: true } : {}) });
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
      // Until Resume: Pause on the screen or the keyboard, the screen that is gone, or "Continue by itself" is off.
      case "takeover":
        this.disturbed = true;
        if (this.record.state === "running" || this.record.state === "confirm" || this.waitsForUser) {
          this.confirmDecision?.({ decision: "stop", by: "user:takeover" });
          void this.hideYours();
          const own = e.reason === "overlay" || e.reason === "shortcut" || e.reason === "words";
          this.setState("paused", { banner: own ? { kind: "user" } : { kind: "takeover", text: e.reason === "screen-gone" ? w.screenGone : w.takeover }, reason: String(e.reason ?? "mouse") });
        } else if (this.handing && !this.open) {
          this.tookOver = true;
        }
        break;
      // He writes at the foot of the list. From then on everything waits (the helper stopped it already), until he sent it or left it empty.
      case "words":
        if (e.is === "said") void saidNow(this, e.text, e.picture).then(async s => { if (this.final) return; if (s) this.tells(s); await this.resume("user:says"); });
        else if (e.is === "ends" && this.record.reason === "words") void this.resume("user:says");
        break;
      // The user uses the computer, or left it alone again.
      case "user":
        this.userBusy = e.busy ? { long: e.long === true, own: e.own === true } : null;
        if (e.busy) {
          this.disturbed = true;
          if (this.record.state === "running" || this.waitsForUser) this.goOn("");
        } else {
          void this.hideYours();
          if (this.waitsForUser) this.goOn("the user left the computer alone");
        }
        break;
      // They click or type in the window PKM uses. Asked once.
      case "same-window":
        this.yours = true;
        void this.link.request("card", { card: "yours", kind: "idle", caption: w.ask.feature, title: w.yoursTitle, copy: w.copy, copied: w.copied, rows: [{ style: "text", text: w.yoursText }],
          buttons: [{ id: "go", label: w.yoursGo, primary: true }, { id: "take", label: w.yoursTake }] }).catch(() => undefined);
        break;
      case "lock":
        this.disturbed = true;
        // A request stays: it waits for the user anyway.
        if (this.handing && !this.open) this.tookOver = true;
        else if (!this.final && !this.open && this.record.state !== "needs-grant") {
          this.confirmDecision?.({ decision: "stop", by: "user:lock" });
          this.setState("paused", { banner: { kind: "lock" }, reason: "lock" });
        }
        break;
      case "moved": {
        const step = this.record.steps[this.record.steps.length - 1];
        if (step) { step.moved = true; this.changed(); }
        break;
      }
      case "stop":
        this.emergency = true;
        void this.end("stopped", `you stopped it (${String(e.reason ?? "stop")})`);
        break;
      case "tool":
        if (String(e.id).startsWith("ask:")) { if (this.trail.asks) this.trail.answered(this.trail.asks.id, String(e.id).slice(4)); break; }
        if (e.id === "teach") { this.onTeach?.(); break; }
        void this.watch?.clicked(String(e.id ?? ""), "user:screen");
        break;
      case "notify":
        void this.comesThere();
        break;
      case "place":
        this.around.keepPlace?.(String(e.layout ?? ""), e.place);
        break;
      case "resume":
        // The shortcut is no answer to a question, and touching the task list is no click on Done.
        if (!this.open || this.open.request.type === "do" && e.by !== "list") void this.resume(`user:${String(e.by ?? "overlay")}`);
        break;
      case "card": {
        const card = String(e.card ?? ""), button = String(e.button ?? "");
        if (card === "grant") {
          const o = (e.options ?? {}) as { way?: string; screen?: string; minutes?: string; next?: boolean; shows?: boolean; page?: string };
          if (button === "deny") this.decideGrant(false, "user:screen");
          else if (button === "allow" || button.startsWith("allow:")) this.decideGrant(true, "user:screen", { ...(button.length > 6 ? { word: button.slice(6) } : {}), minutes: Number(o.minutes) || undefined, screen: Number(o.screen) || undefined, next: o.next === true, shows: o.shows === true, ...(o.page === "open" || o.page === "window" ? { page: o.page } : {}), ...(o.way ? { way: o.way } : {}) });
        } else if (card === "thinks") {
          void this.link.request("card.hide", { card }).catch(() => undefined);
          void this.end("stopped", "you stopped it");
        } else if (card === "soon") {
          if (button === "more") void this.extend("user:screen");
          else void this.link.request("card.hide", { card }).catch(() => undefined);
        } else if (card === "ended") {
          void this.link.request("card.hide", { card }).catch(() => undefined);
        } else if (card === "yours") {
          void this.hideYours();
          if (button === "go") void this.resume("user:screen");
          else void this.pause("user:screen");
        } else if (card === "idle" && button === "resume") {
          void this.resume("user:screen");
        } else if (this.open?.request.id === card) {
          this.answer(card, button, undefined, "user:screen", { place: "computer" });
        } else if (this.record.confirm?.confirmId === card) {
          if (this.sendDecision) this.sendDecision({ answer: button === "proceed" ? "once" : button === "rest" ? "rest" : "no", by: "user:screen" });
          else this.confirmDecision?.({ decision: button === "proceed" ? "proceed" : "stop", by: "user:screen" });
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
    if (this.final || this.open || this.handing || this.record.state === "paused" && !this.waitsForUser) return;
    this.disturbed = true;
    this.confirmDecision?.({ decision: "stop", by });
    await this.link.request("control", { action: "pause" }).catch(() => undefined);
    this.setState("paused", { banner: { kind: "user" }, reason: by });
  }

  /** Resume after a pause or a handoff: the user's decision only (callers check). */
  async resume(by: string) {
    if (this.open) {
      const { settle, request } = this.open;
      settle({ action: request.type === "do" ? "done" : request.type === "more" ? "keep" : "none", by, from: { place: "computer" } });
      return true;
    }
    if (this.handing) return false;
    if (this.record.state !== "paused" && this.record.state !== "handoff") return false;
    if (this.record.grant && Date.now() >= this.record.grant.expiresAt) return false;
    if (!by.startsWith("agent:")) this.outside = this.blocked = 0;
    this.calls.over(!by.startsWith("agent:"));
    if (this.record.banner?.kind === "tab") await this.web?.resume().catch(() => undefined);
    await this.link.request("control", { action: "resume" }).catch(() => undefined);
    await this.link.request("card.hide", { card: "*" }).catch(() => undefined);
    this.goOn(`resumed by ${by}`);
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
  get dataDir(): string { return this.ctx.dataDir; }
  /** What has to stay as it is, by his words. */
  readonly files = new Untouched(this);
  /** Who works on it now, when it is not a model that reads what he says with its next look: it stops what it does. True: it takes care of it. */
  onSaid: ((s: Said) => boolean) | null = null;
  /** What is going on and may take long (a picture that is drawn): ended by a word of his. */
  saidNow = new AbortController();
  /** His words and his picture, from wherever they come. */
  tells(s: Said) {
    (this.record.words ??= []).push({ at: Date.now(), text: clean(s.text, 400), ...(s.file ? { picture: true as const } : {}) });
    if (s.file) this.record.context = [this.record.context, `A picture he gave: ${s.file}`].filter(Boolean).join("\n");
    // It answers what PKM asks just now; else whoever works on it hears it.
    if (this.open?.request.type === "answer") { this.open.settle({ action: "text", text: clean(inWords(s), 2000), by: "user:screen", from: { place: "computer" } }); this.changed(true); return; }
    const mine = this.onSaid?.(s);
    if (!mine) this.steer(inWords(s));
    // A question whose answer this is not is none any more.
    this.trail.unask();
    this.saidNow.abort(); this.saidNow = new AbortController();
    this.changed(true);
  }

  /** He is writing, or said something that nobody has read yet: nothing ends before that. */
  async hasSaid(): Promise<boolean> {
    while (!this.final && this.record.state === "paused" && this.record.reason === "words") await this.waitChange(1000);
    return !this.final && this.record.steering.length > 0;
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

  /** All of it is there, but something in it is not right: over, and its result says "partly". */
  partly = false;
  async end(state: "done" | "failed" | "stopped" | "denied", reason: string, summary?: string) {
    this.watch?.end();
    this.knows();
    if (this.final) return;
    const job = this.record.job, now = job?.items[this.item];
    // What was pressed stays in sight, for the user to look at.
    const half = state === "stopped" && !!now?.values && now.state === "working" && !now.sending && !now.pressed;
    if (job && now?.state === "working") {
      // In the middle of an item: what was done of it nobody knows here.
      Object.assign(now, { state: state === "done" ? "done" : job.steps ? now.sending ? "check" : "open" : job.learn ? this.submitted ? "check" : "open" : this.record.steps.some(s => s.item === this.item && s.status === "completed") ? "check" : job.only === undefined ? "open" : "failed", note: clean(summary ?? reason, 200) });
      if (job.only === undefined) summary = `${summary ?? reason} ${jobOutcome(job, this.lang)}`;
    }
    // Which way it went is said by the program, whatever the model says.
    const g = state === "denied" ? undefined : this.record.ways;
    if (g && state === "done" && !wentSo(g)) [state, summary] = ["failed", `${words(this.lang).ways.empty} ${summary ?? ""}`.trim()];
    const said = summary ?? reason, before = g && wayLine(g, this.lang);
    if (g) summary = `${said}\n\n${before}`;
    this.expiryTimers.forEach(clearTimeout);
    this.calls.over();
    // Not when they stopped it: then they are there.
    if (state === "failed" && now?.state === "check" && this.askedOf !== this.item) this.sayUnclear();
    this.trail.close();
    this.confirmDecision?.({ decision: "stop", by: "end" });
    this.sendDecision?.({ answer: "end", by: "end" });
    this.open?.settle({ action: "end", by: "end" });
    const line = inOneLine(this.record, this.lang, this.workedMs);
    if (line) this.record.how = line;
    this.setState(state, { reason, endedAt: Date.now(), confirm: null, banner: null, request: null,
      result: state === "denied" ? undefined : { status: state === "done" ? this.partly || job && job.only === undefined && job.items.some(i => i.state !== "done") ? "partly" : "done" : state === "stopped" ? "stopped" : "failed", summary: summary ?? reason } });
    await this.link.request("control", { action: "stop" }, 3000).catch(() => undefined);
    // Stopped in the middle of something: now nothing more is sent, and the count is whole.
    if (g && this.record.result) {
      await this.tellWays();
      const now = wayLine(g, this.lang);
      if (now !== before) { this.record.result.summary = `${said}\n\n${now}`; this.changed(true); }
    }
    // The user's own windows that PKM moved go back, when the task is over and not when somebody stopped it.
    const back = !this.emergency && (state !== "stopped" || reason.startsWith("not finished;"));
    // The folders it opened are closed, also when it failed or he stopped it; only after the emergency stop nothing moves any more.
    const ended = await this.link.request<{ putBack?: number; closed?: number }>("session.end", { ...(back ? { putBack: true } : {}), ...(this.emergency ? {} : { tidy: true }), ...(state === "done" && staysOpen(this.record.goal) ? { keepFront: true } : {}) }, 8000).catch(() => null);
    this.wentBack = (ended?.putBack ?? 0) > 0;
    // However it ended, also when he stopped it, and after its windows closed: some write only then.
    const { lost } = await this.files.look(), name = (p: string) => p.split("\\").at(-1)!, w = words(this.lang).stages;
    if (this.record.result && (this.files.back.size || lost.length)) {
      this.record.result.summary = [this.record.result.summary, this.files.back.size ? fill(w.back, { what: [...this.files.back].map(name).join(", ") }) : "", lost.length ? fill(w.harmed, { what: lost.join(", ") }) : ""].filter((x, i, a) => x && a.indexOf(x) === i).join("\n");
      if (lost.length && this.record.result.status === "done") this.record.result.status = "partly";
      this.changed(true);
    }
    this.closed = ended?.closed ?? 0;
    if (half) await this.web?.leaves().catch(error => this.ctx.log.warn(`closing the dialog of the stopped row: ${(error as Error).message}`));
    await this.web?.end();
    await this.releaseFrame();
    if (this.looks.n) this.ctx.log.info?.(`desktop task ${this.id}: ${this.looks.n} looks at the screen, ${Math.round(this.looks.ms / this.looks.n)} ms each`);
    if (this.record.startedAt !== undefined) this.notice = this.sayResult();
    void this.notice.then(() => this.offEvents());
  }

  /** What came of it, for some seconds on the screen; PKM Chat and the tools have it too. */
  private async sayResult() {
    const r = this.record, w = words(this.lang), text = clean(r.result?.summary ?? r.reason, 400);
    const line = fill(r.state === "done" ? w.endDone : r.state === "failed" ? w.endFailed : w.endStopped, { text });
    const items = r.job?.items.filter(i => i.values) ?? [], left = items.filter(i => i.state === "failed" || i.state === "open" && !!r.startedAt && (i.later || r.state !== "stopped"));
    const again = left.length && this.around.again ? this.around.again : undefined;
    const notice = this.timing.noticeMs ?? 8000;
    // What was not done is not gone before he has read it: it waits for his OK, or for the next task.
    const ms = notice && r.state === "failed" ? this.timing.failedMs ?? 30 * 60_000 : notice;
    // Of a job of PKM's Jobs the result is there, with all of its rows.
    if (!ms || !this.link.alive || this.around.job) return;
    if (items.length) {
      // The list stays with the result until the user closes it, or the next task has its own.
      await this.link.request("overlay", { state: "ended", text: r.state === "done" ? w.over.done : r.state === "stopped" ? w.over.stopped : w.over.failed }, 3000).catch(() => undefined);
      await this.link.request("panel.picture", {}, 3000).catch(() => undefined);
      const { op: _, ...content } = result(r, this.lang, left, !!again);
      if (await this.link.request("panel", content, 3000).then(() => true, e => { this.ctx.log.warn(`desktop task ${this.id}: the result could not be shown in the list: ${String(e?.message ?? e)}`); return false; })) {
        const how = await new Promise<string>(done => {
          this.closeList = () => done("close");
          const off = this.link.onEvent(e => { if (e.event === "exit" || e.event === "tool" && (e.id === "close" || e.id === "again")) { off(); done(String(e.id ?? "close")); } });
        });
        if (how === "again") void again?.(left.map(i => i.name));
        return;
      }
    }
    const shown = await this.link.request("card", { card: "ended", kind: "ended", copy: w.copy, copied: w.copied, caption: w.ask.feature, title: line, rows: [...(this.wentBack ? [w.wentBack] : []), ...(this.closed ? [fill(w.closed, { n: this.closed })] : []), ...(r.usage.calls ? [used(r, this.lang).line] : []), ...(r.how ? [r.how] : [])].map(text => ({ style: "note", text })),
      buttons: [{ id: "ok", label: "OK" }] }, 3000).then(() => true, () => false);
    if (shown) await new Promise<void>(done => { const t = setTimeout(done, ms); t.unref?.(); this.closeList = () => { clearTimeout(t); off(); done(); }; const off = this.link.onEvent(e => { if (e.event === "exit" || e.event === "card" && e.card === "ended") { clearTimeout(t); off(); done(); } }); });
    await this.link.request("card.hide", { card: "*" }, 2000).catch(() => undefined);
  }
  /** He clicked "Let me show you". */
  onTeach: (() => void) | null = null;
  /** The list of a job that is over goes. */
  closeList: () => void = () => undefined;
  /** Whether the user can see the list, asked again and again: written down when it changes. */
  private async listed() {
    const l = await this.link.request<{ shown: boolean; screen?: number; at?: number[]; look?: string; why?: string }>("list.where", {}, 3000).catch(() => null);
    if (!l || this.final) return;
    const where = l.at ? `screen ${l.screen}, ${l.at[2]}x${l.at[3]} at ${l.at[0]},${l.at[1]}, ${l.look === "line" ? "folded" : l.look === "strip" ? "out of the way for a moment" : "open"}` : "", said = l.shown ? `shown on ${where}` : `NOT shown: ${l.why ?? "?"}${where ? ` (${where})` : ""}`;
    if (said === this.saidList) return;
    this.saidList = said;
    this.record.list = l.shown ? `shown on screen ${l.screen}${l.look === "line" ? ", folded by the user" : ""}` : `not shown: ${l.why ?? "?"}`;
    if (l.shown) this.ctx.log.info?.(`desktop task ${this.id}: list ${said}`); else this.ctx.log.warn(`desktop task ${this.id}: list ${said}`);
  }
  private saidList = "";

  /** Resolves when the screen has said the result: the helper may end then. */
  said(): Promise<void> { return this.notice; }

  // ---- a job --------------------------------------------------------------------------------------------------------

  /** The item it works on; -1: no job. */
  private item = -1;
  /** The steps of the item it works on; all of them without a job. */
  get stepsNow(): StepRecord[] { return this.item < 0 ? this.record.steps : this.record.steps.filter(s => s.item === this.item); }
  private inARow = 0;
  /** The item the user was asked about last. */
  private askedOf = -1;

  /** The next item, with what the model is told about it; null when there is none (any more). */
  nextItem(): { goal: string; note: string } | null {
    const job = this.record.job;
    if (!job) return null;
    const i = job.only !== undefined ? this.item < 0 ? job.only : -1 : [job.items.findIndex(x => x.state === "open" && !x.later), job.items.findIndex(x => x.state === "open")].find(n => n >= 0) ?? -1;
    if (i < 0) return null;
    // How it went the last time it worked, in the words the user sees.
    const last = job.items.findLastIndex((x, k) => x.state === "done" && k !== i), steps = this.record.steps.filter(s => s.item === last && s.status === "completed").map(s => clean(s.intent, 120)).slice(-15);
    this.item = i;
    Object.assign(job.items[i], { state: "working" });
    this.callsBefore = this.record.usage.calls;
    delete job.items[i].note;
    // The limits are for one item.
    this.tokensBefore = weighed(this.record.usage);
    this.limits = this.more();
    if (this.record.limits) Object.assign(this.record.limits, this.shownLimits());
    this.record.next = undefined;
    this.changed(true);
    return { goal: job.only !== undefined ? this.record.goal : forItem(this.record.goal, job.items[i].name),
      note: `This is item ${i + 1} of ${job.items.length} of the job “${job.title}”. Do only this one.${steps.length ? `\nHow it went for the item before (names and places differ):\n${steps.map(s => `- ${s}`).join("\n")}` : ""}` };
  }

  private callsBefore = 0;
  /** After the last row: whether they are all in the tool's list (verify.ts). */
  verify: (() => Promise<void>) | null = null;
  private sayUnclear() { this.calls.tells(`check:${this.id}:${this.item}`, fill(words(this.lang).web[this.around.job ? "unclearJob" : "unknown"], { row: this.current!.name })); }
  /** Something was sent for this item, or may have been. */
  get submitted() { return !!this.current?.sending || !!this.current?.pressed || this.record.steps.some(s => s.item === this.item && s.review?.decided === "proceed" && s.review.kind !== "save" && (s.status === "completed" || /MAY HAVE BEEN SENT/.test(s.error ?? ""))); }
  /** What came of the item. Whether the job goes on. */
  async itemEnds(state: ItemState, note: string): Promise<boolean> {
    const job = this.record.job;
    if (!job || this.item < 0 || job.only !== undefined) return false;
    // What the user allowed was sent, or may have been: whatever the model says, that is no plain failure to be done again.
    if (state === "failed" && this.submitted) state = "check";
    Object.assign(job.items[this.item], { state, calls: (job.items[this.item].calls ?? 0) + this.record.usage.calls - this.callsBefore, ...(note ? { note: clean(note, 200) } : {}) });
    delete job.items[this.item].sending;
    if (state === "done") { delete job.items[this.item].differs; delete job.items[this.item].said; }
    delete job.items[this.item].saving;
    if (job.save) compare(this, this.lang, n => !this.around.job || !job.items[n].heard);
    this.inARow = state === "failed" ? this.inARow + 1 : 0;
    this.changed(true);
    // Asked about it they know already. A file to look at is no reason to call them: the job goes on, and says it in the end.
    if (state === "check" && !job.save && this.askedOf !== this.item) this.sayUnclear();
    if (this.around.job && !(await this.around.job.over())) return false;
    if (this.inARow < IN_A_ROW && job.items.some(i => i.state === "open")) return true;
    await this.verify?.().catch(error => this.ctx.log.warn(`looking in the tool's list: ${(error as Error).message}`));
    if (this.final) return false;
    if (job.checked?.how === "list" && job.checked.missing.length) this.calls.tells(`list:${this.id}`, fill(words(this.lang).job.notListed, { names: job.checked.missing.join("; ") }));
    const stopped = this.inARow >= IN_A_ROW ? `${fill(words(this.lang).job.row, { n: IN_A_ROW })} ` : "";
    await this.end(stopped ? "failed" : "done", stopped ? "several items in a row did not work" : "done", `${stopped}${jobOutcome(job, this.lang)}`);
    return false;
  }

  // ---- what it may use --------------------------------------------------------------------------------------------

  /** One call of the model. `answered`: the one that really answered, when the source says it. */
  spend(u: Usage, answered?: string) {
    if (answered && !this.record.answered?.includes(answered)) this.record.answered = [...this.record.answered ?? [], answered].slice(-4);
    this.record.usage = add(this.record.usage, u);
    this.spent = add(this.spent, u);
    this.dearest = Math.max(this.dearest, u.copilotNanoAiu ?? 0);
    this.changed();
  }
  private userBusy: { long: boolean; own: boolean } | null = null;
  /** It is PKM's turn: it works, or waits while the user still uses the computer. */
  private goOn(reason: string, extra: Partial<TaskRecord> = {}, durable = false) {
    const w = words(this.lang), b = this.userBusy;
    if (b) this.setState("paused", { ...extra, banner: { kind: "takeover", auto: true, text: b.own ? w.waitsOwn : b.long ? w.waitsLong : w.waits }, reason: "mouse" }, durable);
    else this.setState("running", { ...extra, banner: null, ...(reason ? { reason } : {}) }, durable);
  }
  /** Until it is PKM's turn. False: the task is over, or something else has to happen first. */
  async myTurn(): Promise<boolean> {
    while (!this.final && this.record.state !== "running" && !this.open && !this.handing) await this.waitChange(1000);
    return this.record.state === "running";
  }
  /** Something came in between since PKM last looked: what it plans is checked against the screen before it is done. */
  private disturbed = false;
  /** The card that asks whether the user takes over is on the screen. */
  private yours = false;
  private async hideYours() {
    if (!this.yours) return;
    this.yours = false;
    await this.link.request("card.hide", { card: "yours" }).catch(() => undefined);
  }
  /** Paused only while the user uses the computer. */
  get waitsForUser(): boolean { return this.record.state === "paused" && this.record.banner?.auto === true; }
  /** Esc twice, the shortcut or Stop on the screen: nothing moves any more. */
  private emergency = false;
  private wentBack = false;
  private closed = 0;
  private spent: Usage = { ...NOTHING };
  private tokensBefore = 0;
  /** What it may use from now on. */
  private more() {
    const u = this.record.usage;
    return { tokens: this.tokensBefore + this.settings.maxTokens, ms: this.workedMs + this.settings.workMinutes * this.minute, steps: this.record.step + this.settings.maxSteps,
      nano: (u.copilotNanoAiu ?? 0) + this.settings.maxCredits * 1e9, pictures: u.pictures + this.settings.maxPictures };
  }
  /** As the head of the list names them: the lower one counts. */
  private shownLimits() {
    const { most } = this.record;
    return { credits: Math.min(most?.credits ?? Infinity, Math.round(this.limits.nano / 1e7) / 100), pictures: Math.min(most?.pictures ?? Infinity, this.limits.pictures) };
  }
  get found() { return this.record.found ?? []; }
  finds(text: string) {
    if (this.found.at(-1)?.text === text) return;
    this.record.found = [...this.found, { step: this.record.step, text }].slice(-60);
    this.changed(true);
  }
  private told75 = false;
  /** What the model has to know about its limits now. `picture`: this message has one. */
  warnings(picture: boolean): string[] {
    const u = this.record.usage, most = this.shownLimits(), left = most.pictures - u.pictures - (picture ? 1 : 0), out: string[] = [];
    const part = Math.max((u.pictures + (picture ? 1 : 0)) / Math.max(1, most.pictures), (u.copilotNanoAiu ?? 0) / 1e9 / Math.max(0.001, most.credits));
    if (picture && left <= 0 && this.record.most?.pictures !== undefined) out.push("This is the last picture you get. Write down in seen, or in the summary of done, everything in it that the goal asks for.");
    // At his own limits he is asked whether to go on; a model that hears of them gives up instead.
    else if (this.record.most && part >= 0.75 && !this.told75) { this.told75 = true; out.push("Three quarters of what this task may use is used. Answer what you can now; leave out what is not needed for the goal."); }
    return out;
  }
  /** One more picture for the model: null, or the limit it would break. */
  noPicture(): MoreSpec | null {
    const { pictures } = this.record.usage, most = this.record.most?.pictures ?? Infinity;
    return pictures < Math.min(most, this.limits.pictures) ? null : this.asksFor("pictures", pictures, pictures >= most);
  }
  private asksFor(why: MoreSpec["why"], n: number, hard: boolean): MoreSpec {
    const done = this.record.steps.filter(s => s.status === "completed").map(s => clean(s.intent, 120)).slice(-6);
    return { type: "more", why, n, done, ...(hard ? { hard } : {}), ...(this.record.next ? { left: clean(this.record.next, 200) } : {}) };
  }
  /** The model wants to see more than the window it works in: only when the user says yes, once for the task. */
  async wholeScreen(why: string): Promise<boolean> {
    if (this.record.whole === undefined) {
      const w = words(this.lang);
      const said = await this.askUser({ type: "answer", own: true, question: w.wholeAsk, lines: [w.wholeWhy, `“${why}”`], choices: [w.wholeNo, w.wholeYes], userOnly: true, permission: true });
      if (this.final) return false;
      this.record.whole = said === `the user answered: “${w.wholeYes}”`;
      this.changed(true);
    }
    return this.record.whole;
  }
  /** Does `work` and counts its time as `what`. */
  async timed<T>(what: keyof Spent, work: Promise<T>): Promise<T> {
    const from = this.workedMs;
    try { return await work; } finally {
      const time = this.record.time ??= { model: 0, look: 0, act: 0 };
      time[what] += Math.max(0, this.workedMs - from);
    }
  }

  /** Without the time in which it waited for the user. */
  get workedMs() { return this.worked + (this.working === null ? 0 : Date.now() - this.working); }

  /** The first limit that is reached, with what was done and what is left. */
  reached(): MoreSpec | null {
    const tokens = weighed(this.record.usage), ms = this.workedMs, { step } = this.record;
    const nano = this.record.usage.copilotNanoAiu ?? 0, most = (this.record.most?.credits ?? Infinity) * 1e9, credits = Math.round(nano / 1e7) / 100;
    // The next call may cost as much as the dearest one, and one without a picture comes after it: the caller's limit is not passed by them.
    if (nano > 0 && nano + this.dearest * 1.5 > most) return this.asksFor("credits", credits, true);
    // Where every call says its credits, those are the limit he was told; tokens are for a model that says none.
    const told = !this.record.job && nano > 0 && (this.record.usage.creditCalls ?? 0) >= this.record.usage.calls;
    const why = tokens >= this.limits.tokens && !told ? "tokens" : ms >= this.limits.ms ? "time" : step >= this.limits.steps ? "steps" : nano >= this.limits.nano ? "credits" : null;
    return why && this.asksFor(why, why === "tokens" ? tokens : why === "time" ? Math.round(ms / this.minute) : why === "credits" ? credits : step, false);
  }

  /** "Not finished yet": nothing goes on without the user's click. Whether it does. */
  async askMore(spec: MoreSpec): Promise<boolean> {
    if (spec.hard) {
      const m = moreWords(spec, this.lang), w = words(this.lang).more;
      await this.end("stopped", `the caller's limit is reached: ${spec.why}`, [m.why, w.hard, ...(spec.said ? [`\n${spec.said}`] : [...(this.found.length ? [fill(w.found, { found: this.found.map(f => f.text).join("; ") })] : []), m.done, m.left])].join(this.lang === "en" ? " " : ""));
      return false;
    }
    const a = await this.ask(spec, 1);
    if (a.action === "keep") {
      this.tokensBefore = weighed(this.record.usage);
      this.limits = this.more();
      if (this.record.limits) Object.assign(this.record.limits, this.shownLimits());
        await this.link.request("control", { action: "resume", after: "answer" }).catch(() => undefined);
      if (this.final) return false;
      this.goOn(`goes on by ${a.by}`);
      return true;
    }
    if (a.action !== "end") {
      const m = moreWords(spec, this.lang), summary = [m.why, m.done, m.left].join(this.lang === "en" ? " " : "");
      await this.end("stopped", a.action === "stop" ? "not finished; you stopped it" : "not finished; nobody said whether to keep going", summary);
    }
    return false;
  }

  // ---- observe ----------------------------------------------------------------------------------------------------

  /** Let go of the frame's image (the model has seen it); its size, foreground and tree stay for the next act. */
  async releaseFrame() {
    const ref = this.heldImage;
    this.heldImage = null;
    this.jpeg = undefined;
    if (ref) await this.ctx.blobs.release(ref).catch(() => undefined);
  }

  /** A fresh frame as a memory-only blob (the previous one is released), with the UI tree of the foreground window. */
  async observe(options: LookOptions = {}): Promise<Frame> {
    if (this.open || this.handing) throw new Error("the user does a step now; PKM does not look at the screen until they are done");
    try {
      return await this.look(options);
    } catch (error) {
      if (isSecure(error) && this.record.state === "running") this.handOver({ type: "do", kind: "secure-screen" });
      throw error;
    }
  }

  /** The picture the model gets now is not of the screen: no place in it is one to click. */
  noPlaces() { this.pictured = false; }
  readonly seen: Seen;
  /** The picture of the last look, until the model has it. */
  jpeg: Buffer | undefined;
  private readonly blind: Blind;
  /** Right before a picture goes to the model: whether nothing in it was hidden by the user since it was taken. */
  async mayBeSeen(): Promise<boolean> {
    if (!(await this.blind.more())) return true;
    await this.releaseFrame();
    return false;
  }

  /** The user hid the tab the agent needs: it waits until they show it again. */
  async waitsHidden() {
    if (this.record.state !== "running") return;
    await this.link.request("control", { action: "pause" }).catch(() => undefined);
    const text = words(this.lang).web.hidden, mine: Banner = { kind: "hidden", text };
    this.setState("paused", { banner: mine, reason: "hidden" }, true);
    await this.link.request("overlay", { state: "paused", text }).catch(() => undefined);
    while (!this.final && (this.record.state as TaskState) === "paused" && this.record.banner === mine) {
      await this.waitChange(this.timing.tabMs ?? 2000);
      await this.blind.more().catch(() => undefined);
      if (this.final || this.record.banner !== mine || (await this.inFront())?.refused?.startsWith(HIDDEN_TAB)) continue;
      await this.link.request("control", { action: "resume" }).catch(() => undefined);
      this.goOn("the tab is shown again");
    }
  }

  private async look(options: LookOptions = {}): Promise<Frame> {
    // The user may hide a tab in the middle of it: then it is looked at again, and what was read is thrown away.
    for (let i = 0; i < 4; i++) {
      const from = performance.now(), looks = this.record.looks ??= { ...NO_LOOKS };
      await this.blind.more();
      looks.hidden += performance.now() - from;
      const frame = await this.lookOnce(options), then = performance.now(), more = await this.blind.more();
      looks.hidden += performance.now() - then;
      if (options.uiTree === "same") { looks.second++; looks.secondMs += performance.now() - from; }
      if (!more) return frame;
      await this.releaseFrame();
      this.tree = null;
    }
    throw new Error("what is hidden changes all the time; PKM does not look now");
  }

  private async lookOnce(options: LookOptions = {}): Promise<Frame> {
    this.setPanelPhase("looking");
    // What comes in between from now on is after this look.
    this.disturbed = this.userBusy !== null;
    const from = performance.now(), looks = this.record.looks ??= { ...NO_LOOKS };
    const r = await this.link.request<any>("observe", { maxEdge: options.maxEdge ?? 1366, quality: 70, settleMs: options.settleMs ?? 0, ...(options.image ? { image: options.image } : {}), ...(options.screen ? { screen: options.screen } : {}),
      uiTree: options.uiTree === false ? null : { maxNodes: 700, depth: 60, ...(options.uiTree === "same" ? { same: true } : {}) } }, 20_000);
    looks.n++;
    looks.pipe += Math.max(0, performance.now() - from - (r.tookMs ?? 0));
    for (const k of ["still", "capture", "compare", "elements", "encode"] as const) looks[k] += r.ms?.[k] ?? 0;
    await this.releaseFrame();
    let ref: BlobRef | undefined;
    if (r.image) {
      const at = performance.now();
      this.jpeg = Buffer.from(String(r.image), "base64");
      ref = { ...await this.ctx.blobs.create(this.jpeg, { memory: true, ttlMs: 60_000 }), mime: "image/jpeg" } as BlobRef;
      looks.store += performance.now() - at;
      this.heldImage = ref;
    }
    if (typeof r.tookMs === "number") { this.looks.n++; this.looks.ms += r.tookMs; }
    this.pictured = !!ref;
    const app = String(r.foreground?.app ?? "").replace(/\.exe$/i, "");
    if (ref && options.image?.what !== "none") this.record.sees = { app, ...(options.image?.what === "screen" || options.image?.what === "area" && this.record.sees?.whole ? { whole: true } : {}) };
    else if (app && !r.foreground?.refused && !this.record.sees?.whole) this.record.sees = { app };
    this.frame = { ref, seq: r.seq, like: r.like ?? [], width: r.width, height: r.height, scale: r.scale, foreground: r.foreground, frontId: r.frontId, screens: r.screens, elsewhere: r.elsewhere, tookMs: r.tookMs,
      changed: r.changed, idleMs: r.idleMs ?? 0, cursor: r.cursor, uiTree: r.uiTree, unread: r.uiTree?.unread === true };
    if (r.uiTree) this.tree = r.uiTree;
    return this.frame;
  }

  /** Only the window in front and its elements: quick, to see whether something is there now. */
  private async peek(view: TreeView): Promise<void> {
    this.disturbed = this.userBusy !== null;
    await this.blind.more();
    const r = await this.link.request<any>("observe", { quick: true, uiTree: { maxNodes: 700, depth: 60 } }, 20_000);
    this.pictured = false;
    this.frame = { ...this.frame!, ref: undefined, foreground: r.foreground, frontId: r.frontId, uiTree: r.uiTree, unread: r.uiTree?.unread === true };
    this.tree = r.uiTree;
    view.update(r.uiTree, r.foreground?.app);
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
    await this.link.request("card", { card: "idle", kind: "idle", caption: w.ask.feature, title: w.idleTitle, rows: [{ style: "text", text: fill(w.idleText, { minutes: this.settings.idleMinutes }) }], buttons: [{ id: "resume", label: w.resume, primary: true }] }).catch(() => undefined);
    this.setState("paused", { banner: { kind: "idle", text: w.idleTitle }, reason: "idle" });
    this.calls.waits(`idle:${this.id}`, w.idleTitle);
  }

  // ---- act --------------------------------------------------------------------------------------------------------

  /** Element targets → their middle on the desktop (from the last UI tree), with the element's name to verify when it runs. */
  /** Windows that never say what is in them. */
  private readonly bare = new Set<string>();
  /** How long a button is down in the next step, in ms; null: as always. */
  hold: number | null = null;
  private resolve(actions: Action[]): { actions: Array<Record<string, unknown>>; error?: string } {
    const nodes = new Map((this.tree?.nodes ?? []).map(n => [n.id, n]));
    const out: Array<Record<string, unknown>> = [];
    for (const a of actions) {
      const el = (a as { element?: string }).element;
      if (!el) { out.push({ ...a }); continue; }
      const node = nodes.get(el);
      if (!node) return { actions: out, error: `stale-target: ${el} is not in the latest screen; look again` };
      // A learned button has no name of its own that could be checked under the pointer.
      const mark = (node as { mark?: boolean }).mark === true;
      const { element: _, ...rest } = a as unknown as Record<string, unknown>;
      const at = (node as { at?: { x: number; y: number } }).at;
      if (mark && this.record.ways && !this.record.ways.only.includes("mouse")) return { actions: out, error: `“${node.name}” has no name for Windows, PKM only knows how it looks: without the mouse it cannot be used` };
      out.push({ ...rest, ...(at ? { ...at, space: "screen" } : { x: node.rect.x + node.rect.width / 2, y: node.rect.y + node.rect.height / 2 }), ...(mark ? {} : { verify: { name: node.name, role: node.role } }) });
    }
    if (this.hold !== null) for (const a of out) if (/click$/.test(String(a.type))) a.hold_ms = this.hold;
    return { actions: byNames(out, this.record.ways?.only) };
  }

  private strayed = 0;
  /** Another way than the given one: refused before the user is asked anything about it. Null: it may go on. */
  private async otherWay(actions: Array<Record<string, unknown>>): Promise<string | null> {
    if (!this.record.ways) return null;
    const r = await this.link.request<{ status: string; reason?: string }>("act", { actions, dry: true }, 10_000).catch(() => null);
    if (r?.status !== "other-way") return null;
    if (++this.strayed >= MAX_STRAYED) await this.tellWays().then(() => this.end("failed", "it kept trying another way than the given one", words(this.lang).ways.strayed));
    return r.reason ?? "another way";
  }
  /** What was sent until now, from the helper's own count. */
  async tellWays() {
    const g = this.record.ways;
    if (!g) return;
    g.told = await this.link.request<Told>("ways", {}, 3000).catch(() => g.told);
    g.pages = this.record.steps.filter(s => s.way === "browser" && s.status === "completed").length || undefined;
  }

  private telling() { return (this.tree?.nodes ?? []).filter(n => n.role !== "tool tip" && n.role !== "status bar"); }
  /** The window and everything in it that means something, to see whether it changed. Not the focus, tips and clocks. */
  private print(): string {
    const f = this.frame?.foreground;
    const time = (t: string | undefined) => (t ?? "").replace(/\b\d{1,2}:\d{2}(:\d{2})?\b|\b\d+ ?(s|sec|seconds?|min|minutes?) ago\b/gi, "");
    return JSON.stringify([f?.app, f?.title, this.telling().map(n => [n.role, time(n.name), time(n.value), (n as { state?: string }).state, n.enabled])]);
  }

  /**
   * A step of PKM's own loop: actions with the ids of the list (`view`), with names of things that only appear on the way, and
   * with conditions between them (plan.ts). One step for the user; what of it was done is told when it stops early.
   */
  async plan(actions: Raw[], intent: string, view: TreeView, expect?: Expectation[], next?: string): Promise<Acted> {
    try { return await this.planned(actions, intent, view, expect, next); } finally { await this.tellWays(); }
  }
  private async planned(actions: Raw[], intent: string, view: TreeView, expect?: Expectation[], next?: string): Promise<Acted> {
    if (actions.length > MOST_ACTIONS) return { status: "failed", results: [], reason: `at most ${MOST_ACTIONS} actions in one step` };
    const real = (list: Raw[]): { actions: Action[]; error?: string } => {
      let error: string | undefined;
      const out = list.map(a => {
        if (typeof a.element !== "string" || !a.element) return a;
        const node = view.find(a.element.split("@")[0]);
        if (!node) error ??= `stale-target: ${a.element} is not on the screen now; use an id of the elements that are there`;
        return node ? { ...a, element: node.id } : a;
      });
      return { actions: out as unknown as Action[], ...(error ? { error } : {}) };
    };
    if (!needsPlan(actions)) {
      const r = real(actions);
      return r.error ? { status: "failed", results: [], reason: r.error } : this.act(r.actions, intent, expect, next, true);
    }
    this.record.next = next?.trim() || undefined;
    const known = view.all, all = parts(actions), said = (a: Raw) => a.name !== undefined || a.type === "wait_for" || a.type === "wait" ? describe(a) : this.inWords(a as unknown as Action, view);
    let step: StepRecord | undefined, done = 0, came: Pick<Acted, "change" | "notes"> = {};
    /** It ends early: what was done, what was not and why. */
    const stop = (r: ActV2Result): ActV2Result => {
      const began = actions.slice(0, done).map(said), rest = actions.slice(done).map(said);
      if (!began.length || !r.reason) return r;
      if (step) {
        step.status = r.status;
        step.error = r.reason;
        // The part that is left is a step of its own, which the user reviews.
        if (r.reason.startsWith(NEEDS_PICTURE)) { step.status = "completed"; delete step.error; }
        this.changed(true);
      }
      return { ...r, reason: `${r.reason}\nOf this step is done: ${began.join("; ")}. Not done: ${rest.join("; ")}. Go on from there` };
    };
    for (const [i, part] of all.entries()) {
      const first = part[0], last = i === all.length - 1;
      if (first.type === "wait_for" || first.type === "wait") {
        if (step) step.actions.push(describe(first)); else step = this.newStep(intent, [describe(first)]);
        // No name will ever come in a window that tells none: until it stands still is what can be waited for.
        if (first.type === "wait_for" && !view.readable && first.name !== undefined) {
          await this.look({ settleMs: 150, image: { what: "none" } });
          if (this.tree) view.update(this.tree, this.frame?.foreground.app);
          if (!holds(first, this.tree?.nodes ?? [], this.frame?.foreground.title ?? "") && !last) return stop({ status: "failed", results: [], reason: `“${String(first.name)}” cannot be waited for: this window tells no names. It stands still now: look at it` });
          done++;
          continue;
        }
        const before = this.print(), ok = await this.until(view, first.type === "wait" ? Math.min(3, Number(first.ms) / 1000 || 1) : patience(first),
          () => first.type === "wait" ? this.print() !== before : holds(first, this.tree?.nodes ?? [], this.frame?.foreground.title ?? ""));
        if (this.record.state !== "running") return stop({ status: "paused", results: [], reason: `the task is ${this.record.state}` });
        if (!ok && first.type === "wait_for") return stop({ status: "failed", results: [], reason: `waited ${patience(first)} s: not true: ${describe(first).replace("wait until ", "")}` });
        done++;
        if (last && expect?.length) { const failed = await this.check(expect); if (failed) return stop({ status: "failed", results: [], reason: `expectation: ${failed}` }); }
        continue;
      }
      const named = typeof first.name === "string";
      let made: Acted;
      for (let tries = 0; ; tries++) {
        let target: string | null = null;
        if (named || i) {
          // After what was just done everything may be new.
          let found: ReturnType<typeof byName> = null;
          const look = () => { found = named ? byName(this.tree?.nodes ?? [], first.name, first.role, n => known.has(view.idOf(n) ?? "")) : { id: "" } as UiTree["nodes"][number]; return !!found && typeof found !== "string"; };
          const ok = !i && look() || await this.until(view, named ? patience(first) : 1, look, 0.4);
          if (this.record.state !== "running") return stop({ status: "paused", results: [], reason: `the task is ${this.record.state}` });
          if (!ok) {
            const off = (this.tree?.nodes ?? []).some(n => n.enabled === false && n.name.toLowerCase().includes(String(first.name).toLowerCase()));
            if (!view.readable && !found) return stop({ status: "failed", results: [], reason: `“${String(first.name)}” cannot be found by its name: this window does not tell what is in it. Use a picture and x, y, or a keyboard shortcut` });
            return stop({ status: "failed", results: [], reason: typeof found === "string" ? found : `“${String(first.name)}” did not appear within ${patience(first)} s${off ? " as something that can be used: it is disabled" : ""}` });
          }
          target = (found as unknown as { id: string }).id || null;
        }
        const { name: _name, role: _role, seconds: _seconds, ...rest } = first;
        const r = real([target ? rest : first, ...part.slice(1)]);
        if (r.error) return stop({ status: "failed", results: [], reason: r.error });
        if (target) (r.actions[0] as { element?: string }).element = target;
        made = await this.act(r.actions, intent, last ? expect : undefined, next, true, { step, more: !last, said: part.map(said) });
        step ??= made.status === "failed" && made.reason?.startsWith(NEEDS_PICTURE) ? undefined : this.record.steps.at(-1);
        // A menu that still slides into its place: once more where it is now.
        if (!(tries === 0 && named && made.status === "failed" && /^stale-target/.test(made.reason ?? ""))) break;
      }
      if (made.status !== "completed") return stop(made);
      came = { ...(made.change ? { change: made.change } : {}), notes: made.notes ?? came.notes };
      done += part.length;
    }
    if (step) { step.status = "completed"; this.changed(true); }
    return { status: "completed", results: [], ...came };
  }

  /** For the user and in the record: the element by its name instead of its id. */
  private inWords(a: Action, view?: TreeView): string {
    const id = (a as { element?: string }).element, name = clean((view?.find(id?.split("@")[0] ?? "") ?? this.tree?.nodes.find(n => n.id === id))?.name, 60);
    return id && name ? `${a.type} “${name}”` : summarize(a);
  }

  private newStep(intent: string, actions: string[]): StepRecord {
    const step: StepRecord = { n: ++this.record.step, at: Date.now(), intent, actions, status: "running", ...(this.trail.open ? { part: this.trail.open } : {}), ...(this.item >= 0 ? { item: this.item } : {}), app: this.frame?.foreground.app,
      ...(this.spent.calls ? { usage: { tokens: total(this.spent), picture: this.pictured, about: this.spent.about } } : {}) };
    this.spent = { ...NOTHING };
    this.record.steps.push(step);
    if (this.record.steps.length > 400) this.record.steps.splice(0, this.record.steps.length - 400);
    this.changed();
    return step;
  }

  /** Looks again and again until it is so; the time in which the user has the computer does not count. `dumb`: so many seconds are enough
   *  while the window tells nothing about what is in it; no name will ever come there. */
  private async until(view: TreeView, seconds: number, so: () => boolean, dumb = Infinity): Promise<boolean> {
    let left = seconds * 1000, silent = 0;
    for (;;) {
      if (!(await this.myTurn())) return false;
      const from = Date.now();
      try { await this.peek(view); } catch (error) {
        // Windows' secure screen is the user's; the screen that is gone, or a pause, too.
        if (isSecure(error)) this.handOver({ type: "do", kind: "secure-screen" });
        else if (this.record.state === "running") throw error;
        continue;
      }
      if (so()) return true;
      if (left <= 0 || silent >= dumb * 1000) return false;
      await new Promise(r => setTimeout(r, Math.min(120, left)));
      const took = Date.now() - from;
      left -= took;
      silent = view.readable ? 0 : silent + took;
    }
  }

  /** `ownAgent`: PKM's own loop, which may use `open` and works without pictures; then a review waits for one. */
  async act(actions: Action[], intent: string, expect?: Expectation[], next?: string, ownAgent = false, of: { step?: StepRecord; more?: boolean; /** A step of a known way: what came of it is compared with the last time (route.ts). */ repeat?: boolean; said?: string[]; /** The user said yes to exactly this, with its values. */ reviewed?: boolean; /** An Action of PKM opens the program it works in. */ opens?: true; /** What it changes is looked at. */ judge?: true } = {}): Promise<Acted> {
    this.record.next = next?.trim() ? withoutTyped(next, Array.isArray(actions) ? actions : []) : undefined;
    const frame = this.frame;
    const bounds = frame ? { width: frame.width, height: frame.height } : undefined;
    const known = (ownAgent || of.opens) && Array.isArray(actions) ? actions.filter(a => a?.type !== "open") : actions;
    // Places on the screen itself (the known way) are not those of a picture.
    const placed = Array.isArray(known) && known.some(a => (a as { space?: string })?.space === "screen");
    const problems = Array.isArray(known) && !known.length && actions.length ? [] : checkParamsV2("act", { sessionId: this.id, actions: known, intent }, placed ? undefined : bounds);
    if (problems.length) { this.refuses(actions, problems.join("; ")); return { status: "failed", results: [], reason: problems.join("; ") }; }
    // The user uses the computer just now: it waits for them, and looks whether the step is still right.
    if (this.waitsForUser) await this.myTurn();
    if (this.record.state !== "running" || this.open || this.handing) return { status: "paused", results: [], reason: `the task is ${this.record.state}` };
    if (!frame) return { status: "failed", results: [], reason: "observe the screen first" };
    if (NO_OTHER.test(this.record.goal) && (actions as Array<{ type: string }>).some(a => a.type === "open")) { const why = "the user said that nothing else is to be opened: work in the window that is there (focus_app)"; this.stepEnds(this.begins(intent, "open", false), why); return { status: "failed", results: [], reason: why }; }
    // Said in a field the action does not take, it would be dropped without a word: also from an agent that steers by itself.
    const lost = misplaced((actions as Array<{ title?: string; space?: string }>).map(({ title: _t, space, straight: _s, ...a }: { title?: string; space?: string; straight?: boolean }) => ({ ...a, ...(space && !(ownAgent && space === "screen") ? { space } : {}) })));
    if (lost) { this.refuses(actions, lost); return { status: "failed", results: [], reason: lost }; }
    for (const a of actions as Array<{ type: string; app?: string }>) if (a.type === "open" && a.app && !/[\\/]/.test(a.app) && this.program) {
      // Also one named by its file: Windows starts by that only what it has in its own list of paths, and many programs are not in it.
      const p = await this.program(a.app);
      if ("why" in p && /\.exe$/i.test(a.app)) continue;
      if ("why" in p) { this.stepEnds(this.begins(intent, `open ${a.app}`, false), p.why); return { status: "failed", results: [], reason: p.why }; }
      a.app = p.exe;
    }
    // What each action is about, as it is now: after his yes the window is read anew, with other ids.
    const planned = this.tree?.nodes ?? [];
    let resolved = this.resolve(actions);
    if (resolved.error) return { status: "failed", results: [], reason: resolved.error };
    const pointed = resolved.actions.some(a => (typeof a.x === "number" || Array.isArray(a.path)) && a.space !== "screen");
    if (ownAgent && pointed && !this.pictured) return { status: "failed", results: [], reason: `${NEEDS_PICTURE}: x and y are pixels of a picture, and you have none of the screen as it is now; the next message has one` };
    const said = of.said ?? actions.map(a => this.inWords(a));
    // The pointer rests on it: programs show a tip only after about half a second.
    if (ownAgent && resolved.actions.at(-1)?.type === "move") resolved.actions.push({ type: "wait", ms: 700 });
    // A part of a longer step belongs to it.
    const step = of.step ?? this.newStep(withoutTyped(intent, actions), said);
    if (of.step) step.actions = [...step.actions, ...said].slice(-30);
    this.changed();
    const finish = (r: ActV2Result) => {
      step.status = of.more && r.status === "completed" ? "running" : r.status;
      if (r.reason && r.status !== "completed") step.error = r.reason;
      this.changed(true);
      return r;
    };

    const strays = await this.otherWay(resolved.actions);
    if (strays) return this.final ? { status: "failed", results: [], reason: "the task ended" } : finish({ status: "denied", results: [], reason: strays });

    // What the model saw when it decided this step.
    const seen = this.print(), before = this.telling();
    /** After the user did something: whether everything is as the model saw it, and where the elements are now. */
    const asItWas = async (): Promise<boolean> => {
      if (!this.disturbed) return true;
      const pictured = this.pictured;
      const now = await this.look({ settleMs: 100, image: { what: "none" } }).catch(() => null);
      if (!now || this.record.steering.length || this.print() !== seen || (pointed || (this.tree?.nodes.length ?? 0) < 12) && now.changed > 0.01) return false;
      // The same elements in the same order: each has a new id in this look.
      const there = this.telling(), ids = new Map(before.map((n, i) => [n.id, there[i].id]));
      const again = this.resolve(actions.map(a => { const id = ids.get((a as { element?: string }).element ?? ""); return id ? { ...a, element: id } as Action : a; }));
      if (again.error) return false;
      this.pictured = pictured;
      resolved = { actions: again.actions.map((a, i) => ({ ...a, ...(resolved.actions[i].reviewed ? { reviewed: true } : {}) })) };
      return true;
    };
    const changedMeanwhile = (approved: boolean): ActV2Result => ({ status: "interrupted", results: [],
      reason: `the user used the computer before this step ran, and the screen is not as it was. NOTHING WAS SENT${approved ? "; what they allowed was for the screen before, they will be asked again" : ""}. Plan again from what you see now` });
    if (!(await asItWas())) return finish(changedMeanwhile(false));

    await this.blind.more();
    // What is under each pointer action, and what receives typing.
    const pointerIndex = resolved.actions.map((a, i) => (typeof a.x === "number" && a.type !== "annotate" ? i : -1)).filter(i => i >= 0);
    // What is there now is meant only as long as no step before brings another window there.
    const at = (so: (a: (typeof resolved.actions)[number]) => boolean) => { const i = resolved.actions.findIndex(so); return i < 0 ? Infinity : i; };
    const turns = at(a => a.type === "focus_app" || a.type === "open"), keys = at(a => a.type === "type" || a.type === "keypress"), stays = Math.min(turns, at(a => typeof a.x === "number"));
    const probe = await this.link.request<{ targets: Probe[]; focused: Probe["element"]; foreground: Probe["window"] }>("probe",
      { points: pointerIndex.map(i => ({ x: resolved.actions[i].x, y: resolved.actions[i].y, space: resolved.actions[i].space, ...(i > turns ? { later: true } : {}) })), keys: keys < stays }).catch(() => ({ targets: [], focused: null, foreground: null }));
    const probes: Array<Probe | null> = resolved.actions.map((_, i) => { const k = pointerIndex.indexOf(i); return k >= 0 ? probe.targets[k] ?? null : null; });
    const openings = await Promise.all(actions.flatMap(a => a.type === "open" ? [this.link.request<Opening>("open.check", { app: a.app, target: a.target }).catch((e: Error): Opening => ({ level: "refused", why: e.message }))] : []));
    const verdict = of.reviewed ? { level: "ok" as const, open: undefined } as unknown as Review : review(actions as ActionV2[], intent, probes, probe.focused, probe.foreground ?? frame.foreground, openings, of.more);
    if (verdict.level !== "ok" && ownAgent && !this.pictured && !verdict.open) {
      // Whoever sends, deletes or pays has seen the screen as it is now.
      if (!of.step) { this.record.steps.pop(); this.record.step--; } else step.actions = step.actions.slice(0, -actions.length);
      this.changed();
      return { status: "failed", results: [], reason: `${NEEDS_PICTURE}: this step is one the user reviews, so look at the picture in the next message first; if it is still right, say the same step again` };
    }
    this.spent = { ...NOTHING };
    if (verdict.level !== "ok") {
      step.review = { level: verdict.level, kind: verdict.kind };
      const decided = await this.confirm(verdict, resolved.actions, pointerIndex);
      if (decided.decision === "proceed" && !(await this.myTurn()) && this.final) return { status: "paused", results: [], reason: "the task ended" };
      step.review.decided = decided.decision === "proceed" ? "proceed" : decided.by === "timeout" ? "timeout" : "stop";
      step.review.by = decided.by;
      if (decided.decision !== "proceed") {
        const takeover = decided.by === "user:takeover" || decided.by === "user:lock";
        return finish({ status: takeover ? "interrupted" : "paused", results: [], reason: takeover ? "the user paused before it ran. NOTHING WAS SENT: when it goes on, look, and say the step again if it is still right" : "the user stopped it. Nothing was sent; do not do it unless they say so" });
      }
      if (this.record.state !== "running") return finish({ status: "paused", results: [], reason: `the task is ${this.record.state}` });
      if (verdict.open) for (const a of resolved.actions) if (a.type === "open") a.reviewed = true;
    }

    // A learned button is known by its look only. Its tip, when it has one, says whether it is that button.
    for (const [i, a] of resolved.actions.entries()) {
      const node = this.tree?.nodes.find(n => n.id === (actions[i] as { element?: string } | undefined)?.element) as { mark?: boolean; name: string } | undefined;
      if (!node?.mark || !/click/.test(String(a.type))) continue;
      await this.link.request("act", { actions: [{ type: "move", x: a.x, y: a.y, space: "screen" }], speed: this.record.speed }, 20_000).catch(() => undefined);
      await new Promise(r => setTimeout(r, 650));
      const { tip } = await this.link.request<{ tip?: string | null }>("tries.tip", {}, 5000).catch(() => ({ tip: null }));
      if (tip && !saysSame(tip, node.name)) return finish({ status: "failed", results: [], reason: `the button there is “${clean(tip, 80)}”, not “${node.name}”: nothing was pressed. The program looks different now; use what the tip says` });
    }

    const policy = await this.authorize(intent, actions, frame.foreground.app);
    if (policy) return finish({ status: "denied", results: [], reason: policy });

    const approved = verdict.level !== "ok" || !!of.reviewed;
    // What it changes is judged here, from two pictures that go nowhere.
    const judged = (ownAgent || of.judge) && !of.more && !of.repeat && resolved.actions.some(a => /click|drag|path|type|key|scroll/.test(String(a.type)));
    let r: any;
    for (;;) {
      // Before every try, also after the user's click on the card: is it still what was planned, and allowed?
      if (!(await this.myTurn())) return this.final ? { status: "paused", results: [], reason: "the task ended" } : finish({ status: "paused", results: [], reason: `the task is ${this.record.state}. NOTHING WAS SENT` });
      if (!(await asItWas())) return finish(changedMeanwhile(approved));
      if (judged) await this.link.request("change.mark", {}, 10_000).catch(() => undefined);
      // What he has seen before goes as quickly as the program takes it, unless he chose slow.
      r = await this.acts<any>({ actions: resolved.actions, speed: of.repeat && /^(normal|fast)$/.test(this.record.speed) ? "brisk" : this.record.speed }, 120_000)
        .catch((e: Error) => ({ status: "failed", results: null, reason: e.message }));
      if (r.status !== "interrupted" && !(r.status === "paused" && r.reason === "paused")) break;
      const at = (r.results ?? []).findIndex((x: { status: string }) => x.status !== "done");
      if ((r.results ?? []).length && !(at === 0 && r.results[0].sent === false)) {
        // Some of it is done: only the model can say what is left.
        const names = actions.map(summarize), sent = r.results[at]?.sent !== false;
        r.reason = `the user used the computer in the middle of this step. Done: ${names.slice(0, at).join("; ") || "nothing"}. ${sent ? `MAY HAVE BEEN SENT: ${names[at]}` : `NOT SENT: ${names[at]}`}${names.length > at + 1 ? `. Not begun: ${names.slice(at + 1).join("; ")}` : ""}. Look, and plan again`;
        if (sent && approved) r.reason += ". Never do again what the user allowed once: look whether it happened";
        break;
      }
      // Nothing of it was sent: once more when it is PKM's turn. The event about the user is here already, or comes now.
      this.disturbed = true;
      if (this.record.state === "running") await this.waitChange(300);
    }
    if (Array.isArray(r.results) && this.trace) {
      const nodes = planned;
      this.trace.did(of.step?.intent ?? intent, resolved.actions as never, actions.map(a => nodes.find(n => n.id === (a as { element?: string }).element)), r, { nodes, title: frame.foreground.title });
    }
    if (approved && r.status === "failed" && (r.results === null || (r.results as Array<{ status: string; sent?: boolean }>).some(x => x.status === "failed" && x.sent !== false)))
      r.reason = `${r.reason}. IT MAY HAVE BEEN SENT: never do it again; look whether it happened, and if you cannot tell, call done with status failed and say so`;
    // A window PKM never touches is in front: nothing for the user to do, the agent goes to the right one. If it never
    // does, it cannot do the task, and says so.
    if (r.status === "blocked") {
      r.status = "denied";
      if (++this.blocked >= MAX_BLOCKED) {
        finish({ status: "denied", results: r.results ?? [], reason: r.reason });
        await this.end("failed", `could not go on: ${r.reason}`, String(r.reason));
        return { status: "failed", results: [], reason: "the task ended" };
      }
    } else if (r.status === "denied" && ++this.outside >= MAX_OUTSIDE && await this.toItsApp()) {
      this.outside = 0;
      r.reason = `${r.reason}. PKM brought a program of this task to the front: look, and go on there`;
    } else if (r.status === "denied" && this.outside >= MAX_OUTSIDE) {
      const reason = `none of the programs of this task (${this.record.apps?.join(", ")}) could be brought to the front or opened, and ${clean(r.reason, 200)}`;
      finish({ status: "denied", results: r.results ?? [], reason });
      await this.end("failed", reason, reason);
      return { status: "failed", results: [], reason: "the task ended" };
    }
    if (r.status === "completed") this.blocked = 0;
    if (r.status === "completed" && actions.at(-1)?.type === "open" && !(actions.at(-1) as { target?: string }).target) await this.started();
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
    // Taken back, deleted or chosen to be replaced: what stood there before it need not stand there any more.
    if (actions.some(a => a.type === "keypress" && /^(ctrl\+(a|x|z)|delete|del|backspace)$/i.test(a.keys.join("+")))) { const from = actions.findIndex(a => a.type === "keypress" && /^(ctrl\+(a|x|z)|delete|del|backspace)$/i.test(a.keys.join("+"))); if (from >= 0) for (const t of this.intoPage) t.gone = true; }
    if (result.status === "completed") { this.undone = ""; if (actions.some(a => !/^(open|focus_app|wait|wait_for|move|scroll|annotate|annotate_clear)$/.test(a.type))) this.hands++; } else if (/^(failed|denied)$/.test(result.status)) this.undone = clean(withoutTyped(intent, actions), 120);
    const back: Acted = result, typed = (r.results ?? []).flatMap((x: any, i: number) => x?.typed ? [{ ...x.typed, text: String((actions[i] as { text?: string }).text ?? "") }] : []);
    const nodes = this.tree?.nodes ?? [];
    (r.results ?? []).forEach((x: any, i: number) => {
      const a = actions[i] as { type: string; text?: string }, before = actions[i - 1] as { element?: string } | undefined, into = nodes.find(n => n.id === before?.element);
      if (a?.type !== "type" || !a.text || x?.status !== "done" && x?.sent === false) return;
      this.entered.push(a.text);
      if ((x.typed as { page?: boolean } | undefined)?.page) this.intoPage.push({ text: a.text, window: this.frame?.frontId });
      if (into) this.fields.push({ role: into.role, name: into.name, rect: into.rect, text: a.text });
    });
    // "510" has a 10 in it, too: a field with one number holds that number or another one.
    for (const t of typed) if (t.same && unread(t.text, String(t.all ?? t.text))) Object.assign(t, { same: false, there: String(t.all) });
    if (result.status === "completed") {
      for (const t of typed) if (t.same) { this.stood.push(t.text, ...(t.all ? [String(t.all)] : [])); back.notes = [`PKM read it back: what was typed stands there exactly. The whole field is now: “${String(t.all ?? t.text).replace(/\n/g, " ⏎ ")}”`]; }
      const bad = typed.find((t: any) => !t.same);
      if (bad) return finish({ ...back, status: "failed", reason: unread(bad.text, String(bad.there)) ? `the field shows “${bad.there}”, not “${bad.text}”. Correct it: triple_click it, then type it again` : `it was typed, but something else stands there from character ${bad.at} on: “${bad.there}” instead of “${bad.wanted}”. Correct it and type it again` });
      if (judged) back.change = await this.changedBy(resolved.actions, actions, approved);
    } else if (result.reason && !/^(take|paused|stopped)/.test(result.reason)) this.refuses(actions, result.reason);
    return finish(back);
  }

  /**
   * A program that was started may show a picture of itself first: a small window that tells nothing. It is no program without names, and nothing is tried in
   * it: PKM waits until another window is there, or this one says something. One that stays as it is after that is what it seems to be.
   */
  private async started() {
    const all = this.screens, [w, h] = [Math.max(800, ...all.map(s => s.width)), Math.max(600, ...all.map(s => s.height))];
    for (const end = Date.now() + (this.timing.splashMs ?? 20_000); Date.now() < end && !this.final; await new Promise(r => setTimeout(r, 300))) {
      const at = (await this.link.request<{ window?: number[] }>("texts", {}, 5000).catch(() => null))?.window ?? [];
      if (!(at[2] > 0) || at[2] > w * .5 || at[3] > h * .5) return;
      const nodes = await this.elements().catch(() => []);
      if (nodes.filter(n => n.name.trim() && !/^(window|title bar|image|text)$/.test(n.role) && !/^(system|minimize|maximize|close|系统|最小化|最大化|关闭)$/i.test(n.name.trim())).length > 1) return;
    }
  }
  /** What was typed into a page, in which window; `gone`: a key after it may have taken it away on purpose. */
  readonly intoPage: Array<{ text: string; window?: number; gone?: true }> = [];
  /** Steps that did something, and the last one that could not be done. */
  private hands = 0;
  private undone = "";
  /**
   * What the task was to bring, as far as a program can look: the texts it typed stand in their page, once; the file it was to save has given the window its
   * name; something was done at all. What it cannot see is told as well: that is never "done" by the model's word alone.
   */
  async notSeen(): Promise<{ wrong: string[]; open: string[] }> {
    const wrong: string[] = [], open: string[] = [], goal = this.record.goal, flat = (t: string) => t.replace(/[\s\u00a0]+/g, " ").trim(), w = words(this.lang).his;
    open.push(...this.left);
    if (asksOnly(goal)) return { wrong, open };
    if (this.undone) open.push(this.undone);
    if (!this.hands && !this.stood.length && !this.record.ways && changes(goal) && !/^\W*(open|start|launch|show|bring|switch|go to|close|打开|启动|切换|显示|关闭)/i.test(goal)) wrong.push(w.nothing);
    const last = [...this.intoPage].reverse().find(t => !t.gone), files = /\b(save|store|export)\b|保存|另存|存为|导出/i.test(goal) ? filesIn(goal) : [];
    if (!last && !files.length) return { wrong, open };
    const [all, at] = await Promise.all([this.link.request<{ texts?: Array<{ text?: string | null }> | null }>("texts", {}, 8000).catch(() => null), this.link.request<{ frontId?: number; foreground?: { title?: string } }>("observe", { image: { what: "none" } }, 10_000).catch(() => null)]);
    const now = flat((all?.texts ?? []).map(t => t.text ?? "").join("\n")), title = at?.foreground?.title ?? "";
    if (last && at?.frontId === last.window && all?.texts?.length) {
      const mine = this.intoPage.filter(t => !t.gone && t.window === last.window).map(t => flat(t.text)).filter(t => t.length > 1), typed = new Map<string, number>();
      for (const t of mine) typed.set(t, (typed.get(t) ?? 0) + 1);
      for (const [t, n] of typed) {
        const there = now.split(t).length - 1, short = t.length > 60 ? `${t.slice(0, 60)}…` : t;
        if (!there) wrong.push(fill(w.missing, { text: short })); else if (there > n && t.length > 5 && mine.filter(o => o.includes(t)).length <= n) open.push(fill(w.often, { text: short, n: there }));
      }
    }
    for (const f of files) if (!names(title, f) || /^\W*[*●•]/.test(title)) wrong.push(fill(w.saved, { file: f }));
    return { wrong, open };
  }

  /** Typed and read back, word for word: it stands there, or stood there. */
  readonly stood: string[] = [];
  /** Everything that was typed, read back or not. */
  readonly entered: string[] = [];
  private fields: Array<{ role: string; name: string; rect: { x: number; y: number }; text: string }> = [];
  /** After a look: a field that shows another number now than was typed into it, for a program may correct it only when it is left. Told once. */
  corrected(): string[] {
    const nodes = this.tree?.nodes ?? [], out = this.fields.flatMap(f => {
      const n = nodes.find(n => n.role === f.role && n.name === f.name && Math.abs(n.rect.x - f.rect.x) < 4 && Math.abs(n.rect.y - f.rect.y) < 4), is = n?.value ? unread(f.text, n.value) : null;
      return is ? [`The field “${f.name || f.role}” shows ${is}, not ${f.text}.`] : [];
    });
    this.fields = [];
    return [...new Set(out)];
  }
  /** The first place that could not be used, with all that explains it. */
  private refuses(actions: Action[], why: string) {
    const a = Array.isArray(actions) ? actions.find(a => typeof (a as { x?: unknown })?.x === "number" || Array.isArray((a as { path?: unknown })?.path)) : undefined, f = this.frame;
    if (!a || this.record.refused || !/screen|outside|point|path|place|x, y|coordinate|stale/i.test(why)) return;
    const place = "x" in a ? `${(a as { x: number }).x}, ${(a as { y: number }).y}` : JSON.stringify((a as { path: unknown[] }).path).slice(0, 80);
    this.record.refused = { action: `${a.type} at ${place}`, why: clean(why, 300), ...(f ? { picture: [f.width, f.height], window: clean(f.foreground.title, 80), scale: f.scale } : {}) };
  }

  /** What came of it. Nothing at all: a harmless button is pressed once more, in its middle, since the first click may only have brought the window
   *  to the front or closed a menu. */
  private async changedBy(sent: Array<Record<string, unknown>>, actions: Action[], approved: boolean): Promise<Change | undefined> {
    const look = () => this.link.request<Change | null>("change.look", { waitMs: this.timing.changeMs ?? 1000 }, 15_000).catch(() => null);
    const change = await look() ?? undefined, name = clean(change?.on?.name, 80), only = sent.filter(a => a.type !== "wait");
    if (!change?.nothing || approved || only.length !== 1 || only[0].type !== "click" || only[0].button && only[0].button !== "left" || !name || !harmless(name) || !/^(button|split button|menu item|tab item|list item|hyperlink)$/.test(change.on?.role ?? "")) return change;
    const node = await this.elements().then(all => all.filter(n => n.name.trim() === name && n.role === change.on!.role)).catch(() => []);
    if (node.length !== 1 || !(await this.myTurn())) return change;
    const c = node[0].at ?? { x: node[0].rect.x + node[0].rect.width / 2, y: node[0].rect.y + node[0].rect.height / 2 };
    await this.link.request("change.mark", {}, 10_000).catch(() => undefined);
    const r = await this.link.request<{ status: string }>("act", { actions: [{ type: "click", x: c.x, y: c.y, space: "screen", verify: { name: node[0].name, role: node[0].role } }], speed: this.record.speed }, 20_000).catch(() => ({ status: "failed" }));
    return r.status === "completed" ? { ...(await look() ?? change), again: name } : change;
  }

  /** A look that needed no picture, because nothing had changed. */
  quietLook() { const looks = this.record.looks ??= { ...NO_LOOKS }; looks.quiet = (looks.quiet ?? 0) + 1; }

  /** What is in the window in front now, with places on the screen. */
  async elements(): Promise<Array<UiTree["nodes"][number] & { at?: { x: number; y: number } }>> {
    const look = () => this.link.request<any>("observe", { quick: true, uiTree: { maxNodes: 900, depth: 60 } }, 20_000);
    let r = await look();
    // Some say at first that there is nothing in their window (eDrawings, Paint just opened): asked again, until it is known that this one never says more.
    const bare = () => (r.uiTree?.nodes?.length ?? 0) < 3 && !this.final, key = () => `${r.foreground?.app}|${r.frontId}`;
    if (bare() && !this.bare.has(key())) { for (let i = 0; bare() && i < 8; i++) { await new Promise(ok => setTimeout(ok, 300)); r = await look(); } if (bare()) this.bare.add(key()); }
    if (r.uiTree) this.tree = r.uiTree;
    return r.uiTree?.nodes ?? [];
  }

  /** Looks for the words that prove a check; those of the caller without being asked. What was proven now, in words. */
  prove(n?: number, words?: string): string[] {
    const checks = this.record.checks ?? [], texts = [...textsOf(this.tree), ...this.stood], out: string[] = [];
    for (const c of openChecks(checks)) {
      const want = c.shows ?? (c.n === n ? words : undefined);
      const proof = want && stands(want, texts) ? want : want && c.n === n ? typedIn(want, this.stood) : undefined;
      if (!proof) continue;
      Object.assign(checks[c.n - 1], { proof, by: "code" });
      out.push(`check ${c.n} is proven: “${proof.slice(0, 120)}” stands there`);
    }
    if (out.length) this.changed(true);
    return out;
  }
  private warnedOf = "";
  /** Before something is closed: what was to be read there may be gone. Once for the same open checks. */
  closing(actions: Action[], view: TreeView): string | null {
    const open = openChecks(this.record.checks), key = `${this.frame?.foreground.app}|${open.map(c => c.n)}`;
    if (!open.length || this.warnedOf === key || !closes(actions, a => (a as { name?: string }).name ?? this.inWords(a, view))) return null;
    this.warnedOf = key;
    return `not done: before anything is closed, these checks are still open:\n${checksInWords(open)}\nIf one of them is about this window, read it here first and call check. If none is, say the same step again`;
  }

  /** The task works in its programs, whatever was in front when it was allowed (often VS Code, where the user clicked): the first of them comes
   *  to the front or is opened. Nobody is asked for that. False: none could be. */
  async toItsApp(): Promise<boolean> {
    const apps = this.record.apps;
    if (!apps?.length || this.record.job || this.web || this.timing.bring === false) return this.timing.bring !== false;
    if (!(await this.inFront())?.refused) return true;
    const does = async (action: Record<string, unknown>) => (await this.myTurn()) && (await this.link.request<{ status: string }>("act", { actions: [action], speed: this.record.speed }, 30_000).catch(() => null))?.status === "completed" && !(await this.inFront())?.refused;
    // In the order they were named: one of the user's own windows further down the list is not where the work begins.
    for (const app of apps) {
      if (await does({ type: "focus_app", app })) return true;
      const step = this.begins(fill(words(this.lang).opens, { app: app.replace(/\.exe$/i, "") }), "open", false);
      if (await does({ type: "open", app })) { this.stepEnds(step); return true; }
      // Not there, or called differently: no step of the task.
      this.record.steps = this.record.steps.filter(x => x !== step);
    }
    return false;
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
    if (this.trace) this.trace.spoiled = "the user did a part of it";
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
    // A card that cannot say what to do is no help: an honest end is.
    if (!canSay(spec)) {
      const reason = step?.error ?? step?.intent ?? shortOf(spec, "en");
      await this.end("failed", `could not do a step, and cannot say what you should do: ${reason}`, reason);
      return "the task ended";
    }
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
      this.outside = this.blocked = 0;
      missing = await this.leftToDo(spec);
      if (this.final) return "the task ended";
      if (missing) continue;
      if (step && spec.kind !== "app-limit") { step.status = "completed"; delete step.error; }
      this.handing = null;
      if (this.tookOver) this.setState("paused", { banner: { kind: "takeover", text: words(this.lang).takeover }, reason: "mouse" });
      else this.goOn(`resumed by ${a.by}`);
      return spec.steps ? "the user says they did it. Look at the screen: go on only if it is really done, else call handoff again and say what is missing"
        : `the user did this step themselves (${words("en").ask.kinds[spec.kind].short}); do not repeat it`;
    }
  }

  /** The agent's question to the user; what came of it (for the model). */
  async askUser(spec: AnswerSpec): Promise<string> {
    this.asked = { kind: "", times: 0 };
    const a = await this.ask(spec, 1);
    if (a.action !== "text" && a.action !== "none") return this.ended(a, spec);
    await this.link.request("control", { action: "resume", after: "answer" }).catch(() => undefined);
    if (this.final) return "the task ended";
    this.goOn(`answered by ${a.by}`);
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

  private lastAsk = "";
  /** What waits for the user is said at once (calls.ts). */
  private readonly calls = new Calls(() => this.link, "PKM", error => this.ctx.log.warn(`the notification: ${error.message}`), () => this.timing.thereMs);
  get timesAsked() { return this.calls.asked; }
  /** The user clicked the notification: where they are needed comes to the front. The card and the list are on top already. */
  private async comesThere() { if (this.web?.tab && this.wayNow === "browser") await this.web.show("user:notification").catch(() => undefined); }
  /** Show a request on the screen and in Needs You until somebody answers, the time is over or the task ends. */
  private async ask(spec: DoSpec | AnswerSpec | MoreSpec, attempt: number, missing?: Left): Promise<Answer> {
    const wait = this.timing.waitMs ?? this.settings.waitMinutes * 60_000;
    const until = Math.min(Date.now() + wait, this.record.grant?.expiresAt ?? Infinity);
    const request: UserRequest = { ...spec, id: `r${randomUUID().slice(0, 8)}`, attempt, ...(missing ? { missing } : {}), askedAt: Date.now(), until };
    if (this.final) return { action: "end", by: "end" };
    const answered = new Promise<Answer>(resolve => {
      this.open = { request, settle: a => { if (this.open?.request === request) { this.open = null; resolve(a); } } };
    });
    const isDo = request.type === "do";
    this.setState(isDo ? "handoff" : "paused", { request, reason: isDo ? request.kind : request.type === "more" ? `limit:${request.why}` : "agent:ask_user",
      banner: { kind: isDo ? "handoff" : request.type === "more" ? "limit" : "user", text: lineOf(request, this.lang) } }, true);
    await this.releaseFrame();
    // From here the helper sends nothing and looks at nothing, and the user's own mouse and keys are not a takeover.
    await this.link.request("control", { action: "handoff" }).catch(() => undefined);
    const waits = () => this.open?.request === request;
    const timers: NodeJS.Timeout[] = [];
    const later = (ms: number, run: () => void) => { const t = setTimeout(() => { if (waits()) run(); }, Math.max(0, ms)); t.unref?.(); timers.push(t); };
    const show = async () => {
      let listed = false;
      this.needs = this.needs.then(async () => {
        if (waits() && !this.around.job && !(isDo && this.fromChat && await chatAsks(this.ctx, this.id))) listed = await raiseNeed(this.ctx, needsItem(this.id, this.record.goal, request));
      });
      // The card says where a written answer goes, so it waits for that.
      if (!isDo) await this.needs;
      if (!waits()) return;
      await this.link.request("card", requestCard(request, this.lang, listed)).catch(error => this.ctx.log.warn(`the request card: ${(error as Error).message}`));
    };
    this.calls.waits(attempt > 1 ? this.lastAsk : this.lastAsk = request.id, lineOf(request, this.lang), request.askedAt);
    if (isDo && this.fromChat) {
      // PKM Chat asks for the steps of its own tasks in Needs You: twice would be one too many.
      later(this.timing.chatMs ?? 6000, () => void show());
      await this.link.request("card", requestCard(request, this.lang)).catch(error => this.ctx.log.warn(`the request card: ${(error as Error).message}`));
    } else await show();
    later(this.timing.remindMs ?? 5 * 60_000, () => { request.reminded = true; this.changed(true); void show(); });
    later(until - Date.now(), () => this.open?.settle({ action: "timeout", by: "timeout" }));
    const a = await answered;
    this.calls.over(a.action !== "timeout" && a.action !== "end" && a.by !== "page");
    timers.forEach(clearTimeout);
    this.record.request = null;
    this.changed();
    await this.link.request("card.hide", { card: request.id }).catch(() => undefined);
    if (!this.around.job) this.needs = this.needs.then(() => clearNeed(this.ctx, this.id, ["done", "keep", "text", "none", "stop"].includes(a.action) ? a.from ?? { place: "computer" } : undefined));
    return a;
  }

  /** A review of a step on the screen, as Needs You shows it. */
  private reviewing: UserRequest | null = null;
  get request(): UserRequest | null { return this.open?.request ?? this.reviewing; }

  /** An answer to the request `id`; false when it is not open any more or this is no answer to it. Callers check who answers. */
  answer(id: string, action: string, text: string | undefined, by: string, from?: Place): boolean {
    const open = this.open;
    if (this.reviewing?.id === id && ["choice-0", "choice-1", "stop"].includes(action)) {
      if (action === "stop") void this.end("stopped", "you stopped it");
      else this.confirmDecision?.({ decision: action === "choice-0" ? "proceed" : "stop", by });
      return true;
    }
    if (!open || open.request.id !== id) return false;
    const r = open.request, choice = /^choice-(\d)$/.exec(action);
    if (action === "stop") open.settle({ action: "stop", by, from });
    else if (r.type === "do" && action === "done") open.settle({ action: "done", by, from });
    else if (r.type === "more" && action === "keep") open.settle({ action: "keep", by, from });
    else if (r.type === "answer" && choice && r.choices[Number(choice[1])]) open.settle({ action: "text", text: r.choices[Number(choice[1])], by, from });
    else if (r.type === "answer" && action === "text" && clean(text, 2000)) open.settle({ action: "text", text: clean(text, 2000), by, from });
    else return false;
    return true;
  }

  /** After the user said "done": PKM looks for the first time. What is still there, or undefined when the way is free. */
  private async leftToDo(spec: DoSpec): Promise<Left | undefined> {
    await this.link.request("control", { action: "resume", after: "answer" }).catch(() => undefined);
    this.changed();
    while (this.userBusy && !this.final) await this.waitChange(200);
    const once = async (): Promise<Left | undefined> => {
      try {
        let frame = await this.look({ settleMs: 200, image: { what: "none" } });
        const secret = spec.kind === "password" || spec.kind === "code" || spec.kind === "sign-in";
        const field = () => (frame.uiTree?.nodes ?? []).some(n => n.password && n.enabled !== false);
        // "Done" may have been clicked in PKM: then PKM is in front, and the window of the step behind it.
        if (secret && !field() && spec.window?.title && frame.foreground.title !== spec.window.title) {
          const r = await this.link.request<{ status?: string }>("act", { actions: [{ type: "focus_app", app: spec.window.title }], speed: this.record.speed }).catch(() => null);
          if (r?.status === "completed") frame = await this.look({ settleMs: 200, image: { what: "none" } });
        }
        if (secret && field()) return "password";
        const at = await this.inFront();
        // Another window PKM never touches may stay in front: PKM goes to the one it needs.
        if (at?.refused && spec.kind === "admin" && spec.window && at.window.app === spec.window.app) return "admin";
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

  private async authorize(intent: string, actions: Action[], app: string): Promise<string | null> {
    try {
      const r = await this.ctx.call<{ decision: string; reasons?: string[] }>("pkm.authorize", "check", { action: "computer.act", resource: `desktop:${app || "screen"}`,
        readOnly: true, arguments: { intent, actions: actions.map(summarize) } }, { deadlineMs: 3000 });
      return r?.decision === "deny" ? `your rules deny it: ${(r.reasons ?? []).join("; ")}` : null;
    } catch {
      return null; // no pkm.authorize: nothing to add
    }
  }

  /** Show the review (overlay card + task state) and wait for the decision. */
  /** Consoles inside programs: by program, what he said. For this task only. */
  private readonly consoles = new Map<string, boolean>();
  /**
   * Actions for the helper. It types into no console (core/console.rs), for what is typed there runs and can do all he can; then he is asked, once for each
   * program and task, and No is what counts when he says nothing. After his Yes it goes on with the action that was refused; nothing before it is done again.
   */
  async acts<T extends { status: string; reason?: string; results?: Array<Record<string, unknown>> | null }>(p: { actions: Array<Record<string, unknown>> } & Record<string, unknown>, ms: number, asks = true, atOnce = false): Promise<T> {
    // The keys are meant for the window that was in front when it last looked.
    const front = this.frame?.frontId;
    let r = await this.link.request<T>("act", { ...(front === undefined || p.in !== undefined ? {} : { in: front }), ...p }, ms);
    for (let n = 0; n < 6 && r.status === "denied"; n++) {
      const his = kept(r.reason), console = his ? null : /^CONSOLE: (.*?): (.*)$/s.exec(r.reason ?? "");
      if (!his && !console) break;
      const at = Math.max(0, (r.results ?? []).findIndex(x => x.status !== "done")), yes = his ? await this.itsHis(his, asks, atOnce) : await this.consoleToo(console![1], console![2], asks);
      if (yes !== true) return { ...r, ...(yes.status ? { status: yes.status } : {}), reason: yes.why };
      if (this.final || !(await this.myTurn())) return { ...r, status: "paused", reason: "the task ended" };
      const rest = await this.link.request<T>("act", { ...p, actions: p.actions.slice(at) }, ms);
      r = { ...rest, results: [...(r.results ?? []).slice(0, at), ...(rest.results ?? [])] };
    }
    return r;
  }
  /** What is typed into a console runs, and can do everything he can: only when he said yes, once for this task. */
  private async consoleToo(app: string, name: string, asks: boolean): Promise<true | { why: string; status?: string }> {
    const key = app.toLowerCase(), w = words(this.lang).console, title = this.record.appNames?.[key] ?? app.replace(/\.exe$/i, "");
    let yes = this.consoles.get(key);
    if (yes === undefined && asks && !this.final) {
      const said = await this.confirm({ level: "approve", kind: "unknown", label: fill(w.ask, { app: title }), why: fill(w.why, { name: name === "console" ? w.name : name }), console: true }, [], []);
      // His hand came in between: that is no answer.
      if (said.by === "user:takeover" || said.by === "user:lock") return { status: "interrupted", why: "the user paused before it ran" };
      this.consoles.set(key, yes = said.decision === "proceed");
      if (yes) await this.link.request("console.allow", { app }, 5000);
    }
    return yes ? true : { why: "the user does not want anything typed into a console of this program: it can do everything they can. Use its buttons, menus and fields; if it cannot be done so, say that" };
  }

  /** How often something was stopped at this document or file: the first time the model is told how to go on without it; when it insists, he is asked. */
  private readonly stopped = new Map<string, number>();
  /** What he said no to, with what the model is told each time. */
  private readonly refused = new Map<string, string>();
  /** What was left out because of his No, for the answer. */
  private readonly left: string[] = [];
  /**
   * The next input would change a document that was there before the task, write over a file, or write something for a mere question. True: the task's own words
   * mean just that, or he said yes. The model is never the one who says so.
   */
  private async itsHis(k: Kept, asks: boolean, atOnce = false): Promise<true | { why: string; status?: string }> {
    const goal = this.record.goal, w = words(this.lang).his, name = k.is === "file" ? k.file : k.name, drop = k.is === "page" && !!k.drop, turn = k.is === "page" && !!k.turn, key = k.is === "file" ? `file ${name}` : `${drop ? "drop " : turn ? "turn " : ""}${k.window} ${name}`, n = this.stopped.get(key) ?? 0;
    const allow = () => this.link.request("keep.allow", k.is === "file" ? { file: k.file || "*" } : { window: k.window, name: k.name, ...(drop ? { drop } : turn ? { turn } : {}) }, 5000).then(() => true as const);
    if (k.is === "file" ? over(goal, k.file) : drop ? drops(goal) : !k.asks && !(turn && asksOnly(goal)) && means(goal, k.name)) return allow();
    const no = this.refused.get(key);
    if (no) return { why: no };
    this.stopped.set(key, n + 1);
    const shown = clean(name.split(/[\\/]/).at(-1) ?? "", 80) || (k.is === "page" ? k.app.replace(/\.exe$/i, "") : "");
    // A page of his: there is another way, and the model is told of it once.
    if (drop && !n && !atOnce) return { why: `NOT DONE: this would throw away text in “${shown}” that was never saved, and it was there before this task. Press Cancel and leave it open. Only if the task cannot be done otherwise, say the same step again: then the user is asked` };
    // To turn a part there is no other way to tell the model of: he is asked at once, also when the task is a question.
    if (k.is === "page" && !n && !atOnce && !turn) return { why: k.asks ? "NOT DONE: the user only asked something, so nothing is written, typed or changed in any document. Answer in words with done"
      : k.drag ? `NOT DONE: “${shown}” was there before this task, the task does not say that it is to be changed, and a click or a drag on it can draw in it or move something. Tools, colours and menus are free. To draw, work in a new, empty document (open with newWindow, or the program's New). To turn or move a view, use a button or a menu. Only if the task cannot be done otherwise, say the same step again: then the user is asked`
      : `NOT DONE: “${shown}” was there before this task and the task does not say that it is to be changed, so nothing in it is changed. Work in a new, empty document (open with newWindow, or the program's New). Only if the task cannot be done without changing this one, say the same step again: then the user is asked` };
    if (!asks || this.final) return { why: `NOT DONE: ${k.is === "file" ? `a file “${shown}” is there already, and only the user may let it be replaced` : `“${shown}” is the user's`}` };
    const said = await this.confirm({ level: "approve", kind: "unknown", label: fill(k.is === "file" ? w.file : drop ? w.drop : turn ? w.turn : k.asks ? w.asks : w.page, { name: shown }), why: k.is === "file" ? w.fileWhy : drop ? w.dropWhy : turn ? w.turnWhy : w.pageWhy, his: true }, [], []);
    if (said.by === "user:takeover" || said.by === "user:lock") return { why: "the user paused before it ran", status: "interrupted" };
    if (said.decision === "proceed") return allow();
    // Asked once for this task: his No stands as his Yes does.
    const why = turn ? `NOT DONE: the user does not want the mouse used in “${shown}”. Do not drag or click on what it shows; read what the window says, or say in done what could not be found out without it` : k.is === "file" ? `NOT DONE: the user does not want “${shown}” replaced. Close the question with its Cancel or No, and save under another name; tell them the name you took` : `NOT DONE: the user does not want “${shown}” changed. Do not try it again; work in a new document, or say that it cannot be done so`;
    this.refused.set(key, why);
    if (turn && k.is === "page") { this.left.push(fill(w.turnNo, { name: shown })); await this.link.request("keep.allow", { window: k.window, name: k.name, still: true }, 5000).catch(() => undefined); }
    return { why };
  }

  private async confirm(v: Review & { console?: true; his?: true }, actions: Array<Record<string, unknown>>, pointers: number[]): Promise<{ decision: "proceed" | "stop"; by: string }> {
    if (this.final) return { decision: "stop", by: "end" };
    const w = words(this.lang);
    const confirmId = `c${randomUUID().slice(0, 8)}`;
    const label = w.sensitive[v.kind ?? "unknown"] ?? v.kind ?? "";
    const wait = this.timing.approveTimeoutMs ?? this.settings.waitMinutes * 60_000, title = (l: Lang) => { const t = words(l), what = v.label ?? t.sensitive[v.kind ?? "unknown"] ?? ""; return v.console || v.his ? what : v.open ? fill(t.openReview, { what }) : fill(t.approveTitle, { label: t.sensitive[v.kind ?? "unknown"] ?? "" }); };
    const target = pointers.length ? actions[pointers[pointers.length - 1]] : null;
    const view: ConfirmView = { confirmId, kind: v.level as ConfirmKind, sensitive: v.kind ?? "unknown", label: v.label ?? label, why: v.why };
    const decided = new Promise<{ decision: "proceed" | "stop"; by: string }>(resolve => { this.confirmDecision = resolve; });
    // In Needs You, too: so it reaches a phone, and says there that only this computer can answer it.
    const asked: UserRequest = { type: "answer", question: `${title(this.lang)}${v.label ? ` ${v.label}` : ""}`.slice(0, 480), permission: true, userOnly: true, choices: [w.allowOnce, w.deny], id: confirmId, attempt: 1, askedAt: Date.now(), until: Date.now() + wait };
    this.reviewing = asked;
    this.setState("confirm", { confirm: view });
    await this.link.request("card", { card: confirmId, kind: v.level, copy: w.copy, copied: w.copied, caption: w.ask.feature, title: title(this.lang),
      rows: [...(v.open || v.console || v.his || !v.label ? [] : [{ style: "text", text: v.label }]), ...(v.why ? [{ style: "note", text: v.why }] : [])],
      buttons: v.console || v.his ? [{ id: "stop", label: v.his ? w.his.no : w.console.no, primary: true }, { id: "proceed", label: v.his ? w.his.yes : w.console.yes }] : [{ id: "proceed", label: w.allowOnce, primary: true }, { id: "stop", label: w.deny }],
      ...(target ? { near: { x: target.x, y: target.y } } : {}) }).catch(() => undefined);
    await this.link.request("overlay", { state: "confirm" }).catch(() => undefined);
    this.calls.waits(confirmId, asked.type === "answer" ? asked.question : "", asked.askedAt);
    if (!this.around.job) this.needs = this.needs.then(async () => { if (this.reviewing === asked) await raiseNeed(this.ctx, needsItem(this.id, this.record.goal, asked)); });
    const late = later<{ decision: "proceed" | "stop"; by: string }>();
    // No answer: nothing is sent, and the task stops where it is.
    const timer = setTimeout(() => late.resolve({ decision: "stop", by: "timeout" }), wait);
    timer.unref?.();
    const d = await Promise.race([decided, late.promise]);
    clearTimeout(timer);
    this.reviewing = null;
    this.calls.over(d.by !== "timeout");
    this.needs = this.needs.then(() => clearNeed(this.ctx, this.id, { place: "computer" }));
    this.confirmDecision = null;
    await this.link.request("card.hide", { card: confirmId }).catch(() => undefined);
    this.record.confirm = null;
    if (this.record.state === "confirm") {
      // Without the console, or his document, it goes on in another way.
      if (d.decision === "proceed" || (v.console || v.his) && !/^user:(takeover|lock)$/.test(d.by)) {
        await this.link.request("overlay", { state: "working" }).catch(() => undefined);
        this.goOn("");
      } else {
        await this.link.request("control", { action: "pause" }).catch(() => undefined);
        this.setState("paused", { banner: { kind: "user" }, reason: d.by === "timeout" ? "no decision" : "you stopped it" });
      }
    } else {
      this.changed();
    }
    return d;
  }

  // ---- in Real Browser ----------------------------------------------------------------------------------------------

  web?: Web;
  get showPage() { return this.settings.showPage !== "tab"; }
  get screens(): Display[] { return this.around.displays ?? []; }
  get oneScreen() { return (this.around.displays?.length ?? 1) < 2; }
  /** What the user sees of a job in a page (watch.ts). */
  watch: Watch | null = null;
  /** The kernel's permission for the whole task (0.4.0). */
  consent?: Consent | null;
  private grantAsked: Asked | null = null;
  /** The user decides about what a page is about to send. */
  private sendDecision: ((d: Sent) => void) | null = null;
  private sendAsked: Asked | null = null;
  private lastYes: string | undefined;
  /** What one yes of the user covers until the job ends: this button, on this site, with these lines. */
  private get rest() { return this.around.job?.rest ?? this.own_; }
  private readonly own_ = new Set<string>();

  /** `browser`: the next steps are in a page of Real Browser. The mouse is the user's: moving it pauses nothing. */
  async way(way: "browser" | "screen") {
    if (this.wayNow === way) return;
    this.wayNow = way;
    if (way === "browser") this.record.way = way; else delete this.record.way;
    // What the list says about stopping is right before it is so.
    this.changed();
    await this.link.request("control", { action: "way", value: way }).catch(() => undefined);
  }
  private wayNow: "browser" | "screen" = "screen";

  /** A call to Real Browser when it is PKM's turn. Null: something was in the way, and is over; look at the page again. */
  async inPage<T extends { status: string }>(call: (web: Web) => Promise<T | Stop>): Promise<T | null> {
    if (!(await this.myTurn())) return null;
    const r = await call(this.web!);
    if (!stopped(r)) return r;
    if (r.status === "gone" || r.status === "ended") throw new Gone(r.status === "gone" ? words("en").web.gone : `${words("en").web.ended}${r.why ? ` (${r.why})` : ""}`);
    await this.tabWaits(r);
    return null;
  }

  /**
   * A sign-in, a code, a check for humans or a payment in the job's page: theirs, and never PKM's. They are called at once; PKM sees
   * by itself when it is done, or they say so, and it reads the page anew.
   */
  private async pageNeedsThem(kind: string, text: string) {
    const spec: DoSpec = { type: "do", kind: ({ login: "sign-in", mfa: "code", captcha: "captcha" } as Record<string, DoSpec["kind"]>)[kind] ?? "other", steps: [text] };
    await this.web!.inView("task:handoff").catch(() => undefined);
    for (let attempt = 1; !this.final; attempt++) {
      let waits = true;
      const still = () => this.web!.see().then(p => p.status === "handoff", () => true);
      void (async () => {
        while (waits && !this.final) {
          await new Promise(r => setTimeout(r, this.timing.tabMs ?? 2000));
          if (waits && !(await still())) this.open?.settle({ action: "done", by: "page" });
        }
      })();
      const a = await this.ask(spec, attempt);
      waits = false;
      if (a.action !== "done") { await this.ended(a, spec); return; }
      if (await still()) continue;
      await this.link.request("control", { action: "resume", after: "answer" }).catch(() => undefined);
      this.goOn("the page is free again");
      return;
    }
  }

  /** The tab is the user's now: until Resume, until it is shown again, or until the page is another. */
  private async tabWaits(r: Stop) {
    const w = words(this.lang).web, { browser } = this.record.web!;
    const text = fill(r.status === "user" ? w.using : r.status === "hidden" ? w.hidden : w.handoff[(r as { kind?: string }).kind ?? ""] ?? w.handoff.login, { browser });
    if (this.record.state !== "running") return;
    if (r.status === "handoff") return this.pageNeedsThem((r as { kind?: string }).kind ?? "login", text);
    await this.link.request("control", { action: "pause" }).catch(() => undefined);
    if (r.status === "user") this.theirHand = true;
    this.setState("paused", { banner: { kind: r.status === "user" ? "tab" : "hidden", text }, reason: r.status === "user" ? "tab" : r.status }, true);
    await this.link.request("overlay", { state: "paused", text }).catch(() => undefined);
    const mine = this.record.banner;
    while (!this.final && (this.record.state as TaskState) === "paused" && this.record.banner === mine) {
      await this.waitChange(this.timing.tabMs ?? 2000);
      if (r.status === "user" || this.final || this.record.banner !== mine) continue;
      const state: string = r.status === "hidden" ? await this.web!.look().catch(() => "hidden" as TabState) : (await this.web!.see().then(p => p.status, () => "handoff"));
      if (state === r.status || state === "handoff") continue;
      await this.link.request("control", { action: "resume" }).catch(() => undefined);
      this.goOn("the tab is PKM's again");
    }
  }

  /** What Real Browser tells between two calls: the list shows it at once. */
  tabIs(state: TabState) {
    if ((state === "user" || state === "hidden") && this.wayNow === "browser" && this.record.state === "running") void this.tabWaits({ status: state });
    else this.changed();
  }

  /**
   * What is about to be sent, as short lines read from the page, and the user's word on it. One question, on the screen and in
   * Needs You; the first answer counts. `same`: whether the page still shows these lines; when it does not, the question is over.
   */
  async mayISend(r: Lines, step: StepRecord, same: () => Promise<boolean>): Promise<Sent> {
    const w = words(this.lang), all = w.web, now = this.record.job?.items[this.item], scope = JSON.stringify([r.site, r.button, r.scope ?? r.lines.map(l => l.label)]);
    const operation = { action: r.saves ? "desktop.download" : "desktop.submit", resource: r.site, readOnly: false, arguments: { job: this.record.job?.title ?? this.record.goal.slice(0, 200), ...(now ? { item: now.name } : {}), button: r.button, lines: r.lines }, task: `desktop:${this.id}` };
    const check = (more: Record<string, unknown>) => this.ctx.call<{ decision: string; reasons?: string[]; approval?: { id: string } }>("pkm.authorize", "check", { ...operation, ...more }, { deadlineMs: 10_000 });
    /** Written down by the kernel; its rules may still forbid it. */
    const said = async (answer: "once" | "rest", by: string, summary: string): Promise<Sent> => {
      const d = await check({ userGrant: { summary } });
      return d.decision === "allow" ? { answer, by } : { answer: "denied", by: (d.reasons ?? []).join("; ") };
    };
    step.review = { level: "approve", kind: r.saves ? "save" : "submit" };
    const app = r.app, line = { action: app ? "desktop.submit" : "realbrowser.submit", resource: r.site, with: { kind: "submit", label: r.button } };
    let asked: Asked | null = null;
    if (this.consent && !r.saves) {
      const items = this.record.job?.items;
      asked = await this.consent.review(line, r.lines, { ...(now ? { title: now.name, index: this.item + 1, of: items!.length } : {}), timeoutMs: this.timing.waitMs ?? this.settings.waitMinutes * 60_000 }).catch(error => { this.ctx.log.warn(`asking for the review: ${(error as Error).message}`); return null; });
      // A yes to one submit that was not used up yet would cover this one, too: then it is no yes to this.
      if (asked?.state === "allowed" && this.lastYes && !(await this.ctx.call<{ consumed?: boolean }>("pkm.approvals", "get", { id: this.lastYes }, { deadlineMs: 5000 }).then(a => a.consumed === true, () => false))) asked = null;
      // Not what they said yes to: asked for itself.
      if (r.other && asked?.state === "allowed") asked = null;
      if (asked?.state === "allowed") { step.review.decided = "proceed"; step.review.by = "user:rest-of-job"; return { answer: "rest", by: "user:rest-of-job" }; }
    }
    if (this.rest.has(scope) && !r.other) { step.review.decided = "proceed"; step.review.by = "user:rest-of-job"; if (asked?.approval) await this.ctx.call("pkm.approvals", "cancel", { id: asked.approval }).catch(() => undefined); return said("rest", "user:rest-of-job", `“${words("en").web.rest}”, clicked by the user in this job`); }
    const lines = r.lines.map(l => `${l.label}: ${l.value}`).join("; ").slice(0, 900), title = (l: Lang) => fill(r.saves ? words(l).save.review : words(l).web.reviewTitle, { button: r.button, item: now ? ` (${now.name})` : "" }).slice(0, 300);
    if (!asked) {
      const d = await check({ request: { title: title("en"), timeoutMs: this.timing.waitMs ?? this.settings.waitMinutes * 60_000,
        detail: { title: { en: title("en"), "zh-hans": title("zh-hans") }, feature: { en: "Desktop Control", "zh-hans": "桌面操控" }, action: { en: lines, "zh-hans": lines }, summary: lines, lines: r.lines, kind: "command", grant: "execute",
          target: { en: r.site, "zh-hans": r.site }, task: operation.task, askedBy: { kind: this.record.asker ? "plugin" : "agent", name: this.who ?? "PKM", names: { en: this.who ?? "PKM", "zh-hans": this.who ?? "PKM" } } } } });
      // The user's rule covers it, or forbids it.
      if (d.decision !== "approval-required") return d.decision === "allow" ? { answer: "once", by: "rule" } : { answer: "denied", by: (d.reasons ?? []).join("; ") };
      asked = { state: "asked", approval: d.approval?.id };
    }
    // Stopped while the question was prepared: it does not come up any more, here or in Needs You.
    if (this.final) {
      if (asked.approval) await this.ctx.call("pkm.approvals", "cancel", { id: asked.approval }).catch(() => undefined);
      return { answer: "end", by: "end" };
    }
    const known = Date.now(), confirmId = `c${randomUUID().slice(0, 8)}`, rest = !r.saves && !!this.record.job && this.record.job.items.some(i => i.state === "open");
    const answered = new Promise<Sent>(resolve => { this.sendDecision = resolve; });
    this.sendAsked = asked;
    this.setState("confirm", { confirm: { confirmId, kind: "approve", sensitive: "submit", label: title(this.lang), lines: r.lines, rest, approvalId: asked.approval ?? null } }, true);
    await this.link.request("card", { card: confirmId, kind: "approve", with: "list", copy: w.copy, copied: w.copied, caption: this.record.job ? `${this.record.job.title}${now ? ` · ${now.name}` : ""}` : w.ask.feature, title: fill(r.saves ? words(this.lang).save.review : all.reviewTitle, { button: r.button, item: "" }),
      rows: [...r.lines.map(l => ({ style: "pair", text: l.label, value: l.value })), { style: "note", text: app ? fill(all.reviewFromApp, { app }) : fill(all.reviewFrom, { browser: this.record.web?.browser ?? "", site: r.site }) }],
      buttons: [{ id: "proceed", label: fill(r.saves ? words(this.lang).save.ok : all.ok, { button: r.button }), primary: true }, { id: "no", label: all.notThis }, ...(rest ? [{ id: "rest", label: all.rest }] : [])] }).catch(error => this.ctx.log.warn(`the review card: ${(error as Error).message}`));
    await this.link.request("overlay", { state: "confirm" }).catch(() => undefined);
    // What they are asked about comes into view, without taking the focus from where they are.
    if (!r.app && this.watch) await this.web!.inView("task:review");
    this.calls.waits(confirmId, title(this.lang), known);
    const over = Date.now() + (this.timing.waitMs ?? this.settings.waitMinutes * 60_000);
    let a: Sent | null = null;
    while (!a) {
      a = await Promise.race([answered, new Promise<null>(r => { setTimeout(() => r(null), this.timing.tabMs ?? 2000).unref?.(); })]);
      if (!a && Date.now() > over) a = { answer: "timeout", by: "timeout" };
      // Somebody changed a value: what they would say yes to is gone.
      if (!a && !(await same().catch(() => true))) a = { answer: "changed", by: "page" };
    }
    this.sendDecision = null;
    this.calls.over(!["timeout", "changed", "end"].includes(a.answer));
    const approval = this.record.confirm?.approvalId, byApproval = a.by.startsWith("approval:");
    await this.link.request("card.hide", { card: confirmId }).catch(() => undefined);
    this.record.confirm = null;
    // Decided here: the same question in Needs You is over.
    const passedOn = !!asked.version && !byApproval && ["once", "rest", "no"].includes(a.answer) && a.by === "user:screen" && await this.consent!.answer(asked, a.answer === "no" ? "deny" : a.answer as "once" | "rest");
    if (approval && !byApproval && !passedOn) await this.ctx.call("pkm.approvals", "cancel", { id: approval }).catch(() => undefined);
    if (a.answer === "end" || this.final) return a;
    await this.link.request("overlay", { state: "working" }).catch(() => undefined);
    this.goOn("");
    step.review.decided = a.answer === "once" || a.answer === "rest" ? "proceed" : a.answer === "timeout" ? "timeout" : "stop";
    step.review.by = a.by;
    // Said yes to for all rows with these options.
    if (r.saves && a.answer === "once") this.rest.add(scope);
    if (a.answer !== "once" && a.answer !== "rest") return a;
    // Decided as the kernel's own request, here or in Needs You. Real Browser uses it up when it presses the button.
    if (asked.version && (passedOn || byApproval)) { this.lastYes = a.answer === "once" && passedOn ? asked.approval : undefined; return { ...a, approval: asked.approval }; }
    if (byApproval && !asked.version) {
      const used = await check({ approval });
      return used.decision === "allow" ? a : { answer: "denied", by: (used.reasons ?? []).join("; ") };
    }
    if (a.answer === "rest") this.rest.add(scope);
    return said(a.answer, a.by, a.answer === "rest" ? `“${words("en").web.rest}”, clicked by the user on the screen` : `“${fill(words("en").web.ok, { button: r.button })}”, clicked by the user on the screen for exactly these values`);
  }

  /** The user's answer to such a question, in PKM (`user:…`) or through the approval of the same question (`approval:…`). */
  async decideSend(confirmId: string, answer: "once" | "rest" | "no", by: string): Promise<boolean> {
    if (!this.sendDecision || this.record.confirm?.confirmId !== confirmId) return false;
    // A click in PKM decides the kernel's own request, while it is served.
    if (by.startsWith("user:") && this.sendAsked?.version && await this.consent!.clicked(this.sendAsked, answer === "no" ? "deny" : answer)) by = `approval:${by}`;
    this.sendDecision?.({ answer, by });
    return true;
  }

  /** A question of the job itself (not of a model), only for the user; the index of the answer, or null when the task ended. */
  async askRow(question: string, seen: string | undefined, choices: string[], laterMs?: number): Promise<number | null> {
    this.askedOf = this.item;
    const spec: AnswerSpec = { type: "answer", question: clean(question, 300), ...(seen ? { seen: clean(seen, 200) } : {}), choices, userOnly: true, own: true };
    // -1: nobody answered in that time, and there is other work.
    const t = laterMs === undefined ? undefined : setTimeout(() => this.open?.settle({ action: "none", by: "later" }), laterMs);
    t?.unref?.();
    const a = await this.ask(spec, 1);
    clearTimeout(t);
    if (a.action !== "text" && a.action !== "none") { await this.ended(a, spec); return null; }
    await this.link.request("control", { action: "resume", after: "answer" }).catch(() => undefined);
    if (this.final) return null;
    this.goOn(`answered by ${a.by}`);
    if (a.by === "later") return -1;
    // Said in the job (doer.ts), not on this card.
    this.jobSaid = a.by === "job";
    if (this.jobSaid) return ANSWER[a.text ?? ""] ?? ANSWER.again;
    const i = choices.indexOf(a.text ?? "");
    return i < 0 ? choices.length - 1 : i;
  }

  /** A question of the job before it begins, which may be answered in own words. Null: the task ended. */
  async askText(question: string, choices: string[], lines: string[]): Promise<string | null> {
    const spec: AnswerSpec = { type: "answer", question, choices, lines, userOnly: true, own: true }, a = await this.ask(spec, 1);
    if (a.action !== "text") { await this.ended(a, spec); return null; }
    await this.link.request("control", { action: "resume", after: "answer" }).catch(() => undefined);
    if (this.final) return null;
    this.goOn(`answered by ${a.by}`);
    return a.text ?? "";
  }
  /** What is in a file, as a number to compare; "" when it cannot be read. */
  async digest(folder: string, name: string): Promise<string> {
    const file = (/^[A-Za-z]:/.test(folder) ? path.win32 : path.posix).join(folder, name);
    return this.link.request<{ digest?: string | null }>("file.digest", { file }, 30_000).then(r => r?.digest ?? "", () => "");
  }

  /** Other items that can go on while this one waits for the user. */
  get othersLeft(): boolean { return !!this.record.job?.items.some((i, k) => k !== this.item && i.state === "open" && !i.later); }
  /** This one comes again after the others. */
  postpone(why: string): boolean {
    const item = this.current;
    if (!item) return false;
    Object.assign(item, { state: "open", later: true, note: clean(why, 200) });
    delete item.sending;
    this.changed(true);
    return true;
  }
  /** Which name the row's file is getting. */
  savingAs() { this.changed(true); }
  written(): Promise<boolean> { return this.around.written?.() ?? Promise.resolve(true); }
  /** A row that is different, and what the user said about it: a job of PKM's Jobs hears both. */
  differs(odd: { what: string; is: string; wanted: string } | null, why: string) {
    if (!this.current) return;
    Object.assign(this.current, { differs: odd ? { what: clean(odd.what, 60), is: clean(odd.is, 200), wanted: clean(odd.wanted, 200) } : { what: "", is: "", wanted: "" }, note: clean(why, 200) });
    delete this.current.said;
    this.changed(true);
  }
  answers(said: { choice: "right" | "leave"; is: string } | null) {
    if (!this.current || !said) return;
    this.current.said = said;
    this.changed(true);
  }
  /** The job's answer to a row that is different here. Whether it is still of use: the card may be open, about to open, or put aside. */
  answeredInJob(name: string, choice: string): boolean {
    const item = this.record.job?.items.find(i => i.name === name);
    if (!item?.differs || item.state === "done" || !["right", "leave", "again"].includes(choice)) return false;
    if (this.current === item) {
      if (this.open?.request.type === "answer") this.open.settle({ action: "text", text: choice, by: "job" }); else this.early = { name, choice, is: item.differs.is };
      return true;
    }
    if (!item.later || item.state !== "open") return false;
    // Put aside while the others go on: known when it comes again, or it does not come again.
    if (choice === "right" && item.differs.what) item.right = [...item.right ?? [], { what: item.differs.what, is: item.differs.is }];
    if (choice === "leave") { item.state = "failed"; delete item.later; }
    this.changed(true);
    return true;
  }
  private early: { name: string; choice: string; is: string } | null = null;
  /** The last answer about a row was given in the job, not here. */
  jobSaid = false;
  get ofJob() { return this.around.job; }
  /** Answered in the job before the card was there: as `askRow` says it. */
  answeredEarly(): number | null {
    const e = this.early;
    this.early = null;
    this.jobSaid = true;
    // Only about the difference he saw there.
    return e && e.name === this.current?.name && e.is === this.current.differs?.is ? ANSWER[e.choice] : null;
  }
  /** What a step waits for, after a few seconds: in the list. */
  waitsFor(text: string | null) {
    if ((this.record.waiting ?? null) === text) return;
    if (text) this.record.waiting = text; else delete this.record.waiting;
    this.changed();
  }

  /** The user used the job's tab in this row, or said that they look themselves: they may have done it. */
  theirHand = false;
  /** Stops at this row for as long as the user needs. False: the task is over. */
  async looksThemselves(text: string): Promise<boolean> {
    await this.link.request("control", { action: "pause" }).catch(() => undefined);
    this.setState("paused", { banner: { kind: "user", text }, reason: "user:looks" }, true);
    await this.link.request("overlay", { state: "paused", text }).catch(() => undefined);
    const ok = await this.myTurn();
    if (ok) await this.web?.resume().catch(() => undefined);
    this.theirHand = true;
    return ok;
  }

  /** The item it works on now, and that its submit is about to be pressed. */
  get current() { return this.record.job?.items[this.item]; }
  sending(on: boolean, lines?: Array<{ label: string; value: string }>) {
    const item = this.current;
    if (!item) return;
    // What was sent, as it was read back: to look through again afterwards.
    if (lines) item.sent = lines.map(({ label, value }) => ({ label, value }));
    if (on) item.sending = true; else delete item.sending;
    this.changed(true);
  }
  /** For own.ts: its words on the screen, a review as for every step, and that something changed. */
  said_(key: "ownLook" | "ownWork" | "ownWaits" | "trying", values: Record<string, string | number> = {}) { return fill(words(this.lang)[key], values); }
  async mayI(v: Review): Promise<boolean> { return (await this.confirm(v, [], [])).decision === "proceed"; }
  judged() { return words(this.lang).judged; }
  touch() { this.changed(); }
  /** Makes a step's record from outside of `act`. */
  begins(intent: string, action: string, inPage = true): StepRecord {
    const step = this.newStep(intent, [action]);
    if (inPage) step.way = "browser";
    delete step.app;
    this.changed();
    return step;
  }
  stepEnds(step: StepRecord, error?: string) {
    step.status = error ? "failed" : "completed";
    if (error) step.error = clean(error, 400);
    this.changed(true);
  }

  /** The user's review decision (a click in PKM's UI). */
  async decideConfirm(confirmId: string, decision: "proceed" | "stop", by: string): Promise<boolean> {
    if (this.sendDecision) return this.decideSend(confirmId, decision === "proceed" ? "once" : "no", by);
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
    const pictured = this.pictured;
    const frame = await this.observe({ uiTree: true, ...(this.record.kind === "task" ? { image: { what: "none" as const } } : {}) });
    this.pictured &&= pictured;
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
    return withUsed(JSON.parse(JSON.stringify(this.record)));
  }
}

/** A task as PKM's views get it: with what it used in words. */
export const withUsed = (r: TaskRecord): TaskRecord => ({ ...r, ...(r.usage?.calls && r.source ? { used: { en: used(r, "en"), "zh-hans": used(r, "zh-hans") } } : {}), ...(r.trail && !r.job ? { shown: { en: withHow(r, "en"), "zh-hans": withHow(r, "zh-hans") } } : {}) });
