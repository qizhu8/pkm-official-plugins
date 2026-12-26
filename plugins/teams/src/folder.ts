/**
 * The way to Teams: files in a folder of the user's own OneDrive for Business. PKM writes a card to `Requests`; the
 * user's Power Automate flow posts it, waits, and writes what was tapped to `Answers`. Needs no address, port, account or
 * secret in PKM.
 *
 * An answer file is untrusted input: everyone who can write to that folder could have written it (programs of this
 * Windows user, people the folder is shared with, apps with access to the user's OneDrive). `answerOf` takes only the
 * exact form, and `answers.ts` only the random id of an open card, one of its choices, and the paired person.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { PluginContext, ProcessRun } from "@pkm/sdk";
import type { Answer, Cards, Person } from "./answers.js";
import { cardOf, tapOf } from "./card.js";
import type { Done, Job } from "./folder-helper.js";
import type { Lang, Request } from "./requests.js";

const HELPER = path.join(path.dirname(fileURLToPath(import.meta.url)), "folder-helper.js");
/** The folder of the user's OneDrive as it is called on disk (`OneDrive - Contoso`; `OneDrive` alone is a personal one). */
const BUSINESS = /^OneDrive - (?!Personal$)/i;
/** `C:\Users\me\OneDrive - Contoso\PKM cards` → `/PKM cards`: the same folder as Power Automate names it. Null: not one we can use. */
export function cloudPath(folder: string): string | null {
  const parts = folder.trim().replace(/[\\/]+$/, "").split(/[\\/]/), at = parts.findIndex(p => BUSINESS.test(p)), rest = parts.slice(at + 1);
  return at < 0 || !rest.length || rest.some(p => !p || p === "." || p === "..") ? null : `/${rest.join("/")}`;
}

export class FolderError extends Error {
  constructor(readonly reason: "other-computer" | "no-access" | "not-there" | "failed", message: string) { super(message); }
}

export interface Place { folder: string; sender: { id: string; name: string } }

/** Runs one job of the helper in PKM's sandbox with this folder only. */
export async function run(ctx: PluginContext, place: Place, job: Omit<Job, "folder" | "sender">, take = false): Promise<Done> {
  let r: ProcessRun;
  try {
    r = await ctx.call<ProcessRun>("pkm.process", "run", { argv: [process.execPath, HELPER], stdin: JSON.stringify({ folder: place.folder, sender: { ...place.sender, take }, ...job }),
      folders: [{ path: place.folder, access: "rw" }], limits: { timeoutMs: 20_000 } }, { deadlineMs: 25_000 });
  } catch (error) { throw new FolderError("failed", `the folder helper did not start: ${(error as Error).message}`); }
  let out: Done & { failed?: string };
  try { out = JSON.parse(r.stdout); } catch { throw new FolderError("failed", `the folder helper ended with ${r.exitCode ?? "a stop"}`); }
  if (out.failed) throw new FolderError(/EACCES|EPERM|EROFS/.test(out.failed) ? "no-access" : out.failed === "ENOENT" ? "not-there" : "failed", out.failed);
  if (out.other !== undefined) throw new FolderError("other-computer", out.other);
  return out;
}

export function folderCards(ctx: PluginContext, place: () => Promise<Place>, computer: string, lang: () => Lang): Cards {
  return {
    async post(id, request) { await run(ctx, await place(), { post: { id, text: cardText(id, request, computer, lang()) } }); },
    // The flow cannot change a card that waits for a tap. Without its file, a card that was not posted yet never will be;
    // a posted one stays as it is, and a tap on it changes nothing.
    async close(id) { await run(ctx, await place(), { remove: [id] }); },
  };
}
export const cardText = (id: string, request: Request, computer: string, lang: Lang) => JSON.stringify(cardOf(id, computer ? { ...request, from: `${request.from} · ${computer}` } : request, lang));

/**
 * The user's chat with the Flow bot, from the link to the card's message that the flow gives with every answer
 * (`messageLink`). Only the form Microsoft documents for a chat of two, and only when this user is one of them: whoever
 * could write an answer file must not choose what a tap on a notification opens.
 */
const CHAT = /^19:([0-9a-f-]{36})_([0-9a-f-]{36})@unq\.gbl\.spaces$/i;
export function chatOf(link: unknown, user: string): string | undefined {
  const m = typeof link === "string" && link.length < 2000 ? /^https:\/\/teams\.(?:microsoft\.com|cloud\.microsoft)\/l\/message\/([^/?#]+)\/\d+(?:[?#]|$)/i.exec(link) : null;
  let id = "";
  try { id = decodeURIComponent(m?.[1] ?? ""); } catch { /* not a link of ours */ }
  const people = CHAT.exec(id);
  return people && [people[1], people[2]].some(p => p.toLowerCase() === user.toLowerCase()) ? id : undefined;
}
/** Opens that chat; without one only the Teams app. See README › The link in a notification. */
export const chatUrl = (chat: string | undefined) => chat && CHAT.test(chat) ? `https://teams.microsoft.com/l/chat/${chat}/conversations` : "msteams://";

const GUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export interface Answered extends Answer { by: Person & { name: string; addresses: string[]; chat?: string } }
/** What the flow wrote (the output of "Post adaptive card and wait for a response"), or null when it is anything else. */
export function answerOf(text: string | null): Answered | null {
  let o: any;
  try { o = JSON.parse((text ?? "").replace(/^\ufeff/, "")); } catch { return null; }
  const who = o?.responder, tap = tapOf(o?.data);
  if (!tap || !/^[0-9a-f]{32}$/.test(tap.card) || !tap.choice || tap.choice.length > 100 || !who || typeof who !== "object" || !GUID.test(who.objectId) || !GUID.test(who.tenantId)) return null;
  const line = (v: unknown) => typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, "").trim().slice(0, 200) : "";
  const chat = chatOf(o.messageLink, who.objectId);
  return { ...tap, by: { ...(chat ? { chat } : {}), tenantId: who.tenantId.toLowerCase(), objectId: who.objectId.toLowerCase(), name: line(who.displayName),
    addresses: [...new Set([line(who.email), line(who.userPrincipalName)].filter(Boolean).map(a => a.toLowerCase()))] } };
}
