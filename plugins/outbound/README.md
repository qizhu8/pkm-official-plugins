# pkm.outbound — speaking externally on someone's behalf

First-party plugin (privilege `approvals`). Connectors (Teams, mail, …) deliver; this plugin decides whether and when.

- **Draft first.** `draft` records the message, who drafted it (`actor`, stamped by the kernel), for whom
  (`onBehalfOf`) and through which plugin. An agent needs a delegation with scope `draft` (or `send-as-user`); a plugin
  without delegation speaks as itself.
- **Sending needs an allow rule or an approval.** `send` asks the kernel decision point (`pkm.authorize.check`,
  action `outbound.send`, resource `<provider>/<channel>`, the exact message as arguments, and
  `details.actor/onBehalfOf/to/domains` for `pkm.policy` rules). `allow` (a kernel allow rule and no provider
  objection) → delivered; `approval-required` → `awaiting-approval` with a kernel approval bound to the message's
  arguments hash, delivered as soon as the user approves (consumed once); `deny` → `denied`. An agent needs scope
  `send-as-user`; the local user pressing send in a UI is their own approval (deny rules still apply).
- **Rate limits** per provider/channel (default 5 per minute, 60 per hour, 300 per day; `limits.set` by the user, per
  channel, per provider or for everything). A limited send stays as it was and is refused with `reason: "rate-limited"`.
- **Unknown outcomes are never resent.** The attempt is recorded (`sending`) before the connector is called. A
  `rejected` or `failed` reply means nothing went out (`failed`; it may be sent again, with a new authorization).
  Anything else (`dispatched-unresolved`, cancellation, crash) leaves `unknown`, and `send` is refused with
  `reason: "reconcile-first"` until `reconcile` (asks the connector by idempotency key) or the user's `resolve`.
- **Audit**: every step in the store (`audit:`, newest 5000) and as durable `pkm.outbound.<step>` events; message
  content stays out of the events.

States: `draft → awaiting-approval → sending → sent | unknown | failed`, plus `denied` and `discarded`.

## `pkm.outbound` v1

| Method | Meaning |
|---|---|
| `draft {provider, channel, to, subject?, content, operationId?, executionId?}` | `{message, duplicate}` |
| `send {id}` | `{message, approval?}` |
| `reconcile {id}` | `{message, reconciled}` |
| `resolve {id, outcome: sent \| not-sent}` | user only |
| `discard {id}` | the user or the drafting plugin |
| `get {id}`, `list {state?, provider?, limit?}`, `audit {message?}` | |
| `limits.get {provider?, channel?}`, `limits.set {provider?, channel?, perMinute?, perHour?, perDay?}` | `set`: user only |

## `pkm.channel` v1 (implemented by connectors)

Multi-provider: `provides: { "pkm.channel": { "major": 1, "multi": true } }`.

| Method | Meaning |
|---|---|
| `send {channel, to, subject?, content, idempotencyKey, actor, onBehalfOf}` | `{messageId}`. Fail so the caller sees `rejected` or `failed` only when nothing was sent; a repeated `idempotencyKey` must not post twice. |
| `status {channel, idempotencyKey}` | `{state: sent \| not-sent \| unknown, messageId?}` |

Connectors post with `pkm.credentials` `fill`, so they never hold the user's token (`tests/support/fake-teams.mjs`
shows the pattern).

## Tests

`tests/outbound.test.mjs` (this plugin) and `tests/flow.test.mjs` (identity → outbound → kernel decision point with
pkm.policy → approval → connector → pkm.credentials) run on `tests/support/s1-host.mjs`: `createTestHost` (S1
rules) with a fake UI host for `host.auth.oauth`, a `pkm.secrets` stub and a token-issuing test plugin. `framework/tests/s1-plugins.e2e.test.mjs` runs the flow on the real kernel.
