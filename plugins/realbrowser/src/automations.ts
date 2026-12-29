/**
 * Reading the web as Actions (manifest `contributes.automations`, PKM 5.1.53): one search, or one page, as a step of a Recipe. The same
 * permission as `web_search` and `read_pages`: the user is asked once, sees the browser, and answers checks for people himself.
 */
import { PkmCallError } from "@pkm/sdk";
import type { Hit } from "./search.js";

/** What went wrong, as an Action says it: a code of pkm.automation/v1, one sentence, and what to do. PKM reads exactly this form. */
const failure = (code: string, message: string, repair?: string) => new PkmCallError("failed", `${code}: ${message}${repair ? `\nRepair: ${repair}` : ""}`);
const ASK = "Answer the question in Needs You, then go on from there.";
type Reply = { status?: string; reason?: string; hint?: string; searches?: Array<{ results?: Hit[]; error?: string }>; pages?: Array<{ status: string; url: string; finalUrl?: string; title?: string; text?: string; words?: string; error?: string }> };

/** What the search or the page answered instead: a question to the user, or a check only a person can pass. */
function stopped(r: Reply): void {
  if (r.status === "approval-required") throw failure("permission", "You have not yet allowed this in your browser.", ASK);
  if (r.status === "handoff") throw failure("permission", "The page asks for a person: a sign-in or a check for humans.", "Do it in your browser, then go on from there.");
}
const oneOf = async (work: Promise<unknown>): Promise<Reply> => {
  try { const r = await work as Reply; stopped(r); return r; }
  catch (error) {
    if (/^[a-z-]+: /.test((error as Error).message)) throw error;
    const e = error as { code?: string; message: string };
    throw failure(e.code === "ACCESS_DENIED" || e.code === "ACCESS_ENDED" ? "permission" : e.code === "INVALID_ARGUMENT" ? "input" : "network", e.message.slice(0, 400));
  }
};

export async function searchWeb(search: (p: object) => Promise<unknown>, p: { question: string; limit?: number; newer?: string }) {
  const r = await oneOf(search({ query: p.question, count: p.limit ?? 10, ...(p.newer && p.newer !== "any" ? { newerThan: p.newer } : {}) })), [answer] = r.searches ?? [];
  if (!answer || answer.error) throw failure("network", (answer?.error ?? "The search gave no answer.").slice(0, 400));
  const results = (answer.results ?? []).filter(h => h.kind !== "ad" && h.url).map(h => ({ title: h.title, link: h.url!, text: h.snippet, ...(h.date ? { date: h.date } : {}) }));
  return { results, found: results.length > 0 };
}

export async function readWebPage(read: (p: object) => Promise<unknown>, p: { address: string; longest?: number }) {
  const url = /^https?:\/\//i.test(p.address.trim()) ? p.address.trim() : `https://${p.address.trim()}`, r = await oneOf(read({ urls: [url], maxChars: p.longest ?? 20_000 })), [page] = r.pages ?? [];
  if (page) stopped(page as Reply);
  if (page && ["consent", "check", "login"].includes(page.status)) throw failure("permission", `The page first wants a person${page.words ? `: ${page.words.slice(0, 160)}` : "."}`, "Open it in your browser, do it there, then go on from there.");
  if (!page || page.status !== "ok") throw failure("network", `The page could not be read: ${(page?.error ?? "no answer").slice(0, 300)}`);
  return { text: page.text ?? "", title: page.title ?? "", address: page.finalUrl ?? page.url };
}
