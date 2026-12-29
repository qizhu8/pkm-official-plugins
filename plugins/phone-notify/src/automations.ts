/** A push to the user's own phone as an Action (manifest `contributes.automations`, PKM 5.1.53). Never to other people; the source is allowed once, as for every plugin. */
import { PkmCallError } from "@pkm/sdk";
import type { Receipt } from "./model.js";

/** What went wrong, as an Action says it: a code of pkm.automation/v1, one sentence, and what to do. PKM reads exactly this form. */
const failure = (code: string, message: string, repair?: string) => new PkmCallError("failed", `${code}: ${message}${repair ? `\nRepair: ${repair}` : ""}`);

export async function notifyMe(send: (p: Record<string, unknown>) => Promise<Receipt>, p: { title: string; text?: string; link?: string }): Promise<{ devices: number }> {
  const r = await send({ title: p.title, body: p.text ?? "", ...(p.link ? { url: p.link } : {}) });
  if (r.state === "delivered" || r.state === "partial") return { devices: r.devices.filter(d => d.state === "delivered").length };
  if (r.reason === "source-pending" || r.reason === "approval-required") throw failure("permission", "You have not yet allowed Recipes to notify your phone.", "Answer the question in Needs You, then go on from there.");
  if (r.reason === "source-blocked" || r.reason === "source-muted") throw failure("permission", r.message.slice(0, 300), "Change it in Settings › Phone notifications.");
  if (r.reason === "no-devices" || r.reason === "keys-locked" || r.reason === "keys-unavailable") throw failure("missing-program", r.message.slice(0, 300), "Look at Settings › Phone notifications.");
  // Not at this hour, or too many: he wanted that, so the Recipe goes on.
  if (r.reason === "quiet-hours" || r.reason === "rate-limited") return { devices: 0 };
  throw failure("network", r.message.slice(0, 300));
}
