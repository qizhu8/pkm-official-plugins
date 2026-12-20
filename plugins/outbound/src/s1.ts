/** Helpers over the S1 kernel interfaces (SDK 1.10): who is acting, and the kernel's approval record. */
import type { CallInfo } from "@pkm/sdk";
export type { Approval } from "@pkm/sdk";

/** Who is acting, as stamped by the kernel (clients `user:local`, plugins `plugin:<id>`, delegated `agent:<id>`). */
export function actorOf(call: CallInfo) {
  return {
    actor: call.actor ?? (call.caller ? `plugin:${call.caller}` : "user:local"),
    onBehalfOf: call.onBehalfOf ?? null,
    scopes: call.scopes ?? null,
  };
}
