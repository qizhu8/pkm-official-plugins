# pkm.phone-notify — Phone notifications (Preview)

Optional plugin (suite **On your phone**). PKM pushes what needs you to your phone, and agents, programs and your
other machines can notify you — or people you invite — through one provider-neutral call. The push service today is
[Bark](https://github.com/Finb/Bark) (iPhone, iPad, Apple Watch; free public server `api.day.app` or your own
[bark-server](https://github.com/Finb/bark-server)); callers never see Bark, servers or keys.

## Set it up (users)

1. Install **[Bark - Custom Notifications](https://apps.apple.com/app/bark-custom-notifications/id1403753865)** (several apps are called Bark; PKM shows a QR code for this one) from the App Store on your iPhone and open it once (allow notifications; for critical alerts also
   allow "Critical Alerts" in Bark's settings).
2. In PKM: Plugin Marketplace › Available › PKM Official Plugins › **Phone notifications** › Install. PKM opens
   Plugins › Set up:
   - **Add your iPhone** — Settings › Phone notifications shows the QR code of the right app in the App Store. Once it is
     installed, click **Bark is installed: next** and scan the second code with the iPhone camera: Bark registers with
     its server and PKM adds the phone by itself, from any network. Or paste the phone's address (Bark: Server List ›
     api.day.app › Copy Address and Key).
   - **Let PKM use the device keys** — once, in Needs You (the keys live in PKM's credential broker).
   - **Send a test notification**.
3. Sources (Settings › Phone notifications › Sources) decide what may push: PKM's own (**PKM needs you** is on: one
   notification without details for everything on the Needs You page; with the Teams plugin on, a tap opens the chat where you can answer; approvals with details are off) and each program, agent or machine, which waits for your OK the first time it sends.

Your other machines: mark them **Mine** in Portal Connections (on both machines). A device bound on one is shared with
the others (end to end encrypted, see below); each can push to it, and the push names the machine (`[Windows] GitHub
Sync failed: notes`). Removing a device removes it everywhere.

People: **People › Invite** shows a QR code or link they can open anywhere (or paste the address they send you). They only install Bark and open the
invite; they deploy nothing. Per person: on/off, the highest level and quiet hours; which sources may notify them is set
on each source (Sources › Edit › May also notify).

## Sources → devices

Every producer of pushes is a **source** (Settings › Phone notifications › Sources), with its own on/off, level, group,
quiet hours (held, recorded in Activity, not pushed) and devices, and its last activity. Nothing pushes unless its
source is on.

PKM's own sources (each also has a minimum severity):

| Source | Events (topic) | Default |
| --- | --- | --- |
| Approvals waiting for you | `pkm.approval.changed` (pending; pushed only if still pending after *n* minutes, default 5 — you are probably away) | **off** (an optional source) |
| GitHub Sync failing or in conflict | `sync.failed`, `sync.conflict` (once per problem; the notification replaces the earlier one) | on |
| A plugin crashed or ran out of memory | `$kernel.plugin.crashed`, `$kernel.plugin.over-budget` | on (failures) |
| One of your machines is offline | Portal members marked Mine, offline ≥ 10 min (checked every 5 min; one machine sends it) | off |
| Actions finished or failed | `workflows.actions.run` | on (failures; finished with "At least: Everything") |
| Agent job status | `agent.session.message` kind `job-status` (Agent Bridge, PKM 5.1.23: a program reported a job to an agent session; failures recognised from the status line) | on (failures) |
| PKM Chat results | `chat.turn.completed` — only for Chats you asked for: "notify my phone when the result is ready" (per Chat on this page, or ask the Chat: its agent calls `phone_watch`), next result or every result; or every background task | on, but no Chat is watched |
| Desktop Control waits for you | `desktop.task.changed` (review, hand-over, permission), `desktop.task.ended` | on |

**Programs, agents, plugins and machines** are sources too: `pkm call phone_notify --as myserver` is the source
`program:myserver`, an MCP client `mcp:<name>`, a plugin `plugin:<id>`, another machine `peer:<Host ID>`. A source
appears on its first push and **waits until you allow it** (an approval in Needs You, or Allow on the
Sources page; Settings can allow or block new sources instead). Your own Mine machines are allowed at once. Per
source: mute, highest level, critical alerts (as in Settings, ask, allow, never), group, quiet hours, devices, and which
people it may also notify. Revoke forgets it (its next push asks again); Block refuses it.

**Where a tap leads.** Pushes about something that waits for you (*PKM needs you*, approvals) ask the Teams plugin
(`pkm.teams` `shows`) each time. If it is on and can be reached, and at least one of the requests has a button there, the link
is your chat in Teams, and the text says that the card can take a few minutes. If only the computer can answer, or Teams is
off, there is no link and the text says so. Which form of link this is and what is proven: README of `../teams`.

Every push says what happened, whether anything is at risk and what to do, in PKM's language (English or Chinese); its
`url` opens the place in PKM (`vscode://uone.personal-knowledge/open?url=pkm://phone/open/<view>`, a `pkm://` link, or
nothing — Settings). The same event is pushed once, also when several of your machines see it (claims over the Portal:
the first claim wins, on a tie the lower Host ID).

## For agents, programs and other machines: `phone_notify` / `pkm.notify.phone` v1

Provider-neutral: the contract does not change when another push service is added.

| Way | Call |
| --- | --- |
| Agents (MCP) | tool `phone_notify {title, body?, level?, group?, url?, recipient?, request_id?, approval?}`; `phone_watch {chat_id, title?, once?, off?}` ("tell my phone when this Chat's result is ready") |
| Programs on this machine | `pkm call phone_notify --json '{"title":"Build finished","body":"All tests pass."}' --request-id build-42 --as ci` |
| Plugins | `ctx.call("pkm.notify.phone", "send", {title, body, level?, group?, url?, recipient?, requestId?})`; `recipients`, `describe`, `watch {chatId, title?, once?}`, `unwatch {chatId}` |
| Another machine | Portal `mcp_call` of `phone_notify` (that machine's user grants it in Portal requests › grants) |

- `level`: `passive` (silent) · `active` (default) · `timeSensitive` (shows in Focus) · `critical` (rings when silenced).
  Critical from agents, programs and other machines asks the user each time by default (`approval-required` with an
  approval id; call again with the same `request_id` and `approval`), or is always allowed / never (Settings). PKM's own
  rules may use critical when a rule is set to it and "PKM's own rules may send critical alerts" is on.
- Each caller is a source (above): its first push is `refused` with `reason: source-pending` (and the approval id)
  while you decide; call again later with the same `request_id`. Muted: `source-muted`; blocked: `source-blocked`; in its
  quiet hours: `quiet-hours`.
- `recipient`: omitted or `me` — your devices that are on (those its source uses); else a person's name or id that its
  source may notify (`recipients` lists them). The person's highest level and the source's both apply.
- Result (also the MCP tool text): `{state: delivered | partial | refused | failed, requestId, recipient, level,
  devices: [{name, state, code?, message?}], reason?, message, retryAfterMs?, approval?, duplicate?}`. Reasons:
  `source-pending`, `source-blocked`, `source-muted`, `quiet-hours`, `unknown-recipient`, `level-not-allowed`,
  `critical-not-allowed`, `approval-required`, `policy-denied`, `rate-limited`, `no-devices`, `keys-locked`, `invalid`. `failed` carries the push service's message
  (keys redacted).
- Limits: 10 a minute per caller (burst 5), 20 a minute per device (burst 10), 6 a minute per rule (burst 3). A repeated
  `request_id` from the same caller within 24 hours returns the first receipt (`duplicate: true`) and sends nothing.
- Every allowed source's call also passes the kernel's decision point (`pkm.authorize`, action `phone.notify` /
  `phone.notify.critical`, resource = recipient): the user's deny rules win; decisions are audited (`audit.list`).
  Allowing a source is an approval with action `phone.source`, resource = the source id. Activity (Settings › Phone notifications) lists each push: time, rule or tool and caller, title,
  recipient, level, result — never keys or bodies.

`bark_push` is the owner's low-level tool for this machine's own devices (adds Bark's `sound`, `badge` and one `device`
by name); prefer `phone_notify`.

## Security and data

- **Keys**: Bark device keys and per-device encryption keys are kept in ONE credential of `pkm.credentials` (kind
  token, scoped to the Bark servers' hosts, requester `plugin:pkm.phone-notify`). The first use asks the user once.
  Never in the plugin's store, events, logs, Activity, the view or errors (Bark answers that quote a key are redacted).
- **Network**: only `api.day.app` by default; your own server is allowed when you save it (the egress consent names
  its host). The key goes in the JSON body (`POST <server>/push`), never in a URL.
- **End-to-end encryption** (optional, per device): AES-128/192/256 in CBC, ECB or GCM with the key you set in Bark ›
  Push encryption; a fresh IV per push (`iv`); `level` stays outside so the server can set the interruption level.
- **Pairing** (`src/pair.ts`): PKM claims a key on the Bark server and puts it in the code
  (`bark://addServer?address=<server>?device_key=<key>`); the Bark app registers its device token under that key and PKM
  polls `GET /register/<key>` every 3 s while the code is open (30 minutes). PKM listens on no port. The key is in
  memory only until the phone is added; a restart ends open codes. In Bark the phone then has a second server entry
  whose sample commands show that address; pushes are not affected.
- **My devices across your machines**: over the Portal's `plugin.call` (PKM 5.1.23), only between machines marked Mine
  on both sides; the device list merges last-writer-wins with removals as tombstones; keys are sealed for the receiving
  machine (X25519 + HKDF-SHA256 + AES-256-GCM to its sync key, kept in its keychain via `pkm.secrets`), so the Portal
  only carries ciphertext. Never through GitHub Sync or the Root. Each machine stores what it received in its own
  credential broker (one consent there too).
- Store keys: `config`, `rules` (PKM's sources), `src:<id>` other sources, `stat:<id>` their last activity, `watch:<chat>`,
  `chat:<chat>` (recent Chats), `vault` (credential id, domains), `t:<id>` devices and people, `tomb:<id>`, `inv:<token>`,
  `h:<time>` Activity (last 500), `dd:<scope>` request ids (24 h), `due:<approval>`, `off:<host>`, `syncDirty`,
  `syncedAt`. Removing the plugin keeps them (and the credential) unless you delete the devices first.

## Capabilities, tools, events

- Provides `pkm.notify.phone` v1 (`send`, `recipients`, `describe`), `pkm.phone-notify` v1 (the Settings page: `state`,
  `history`, `device.add|update|remove`, `invite.create|cancel`, `rules.set` (PKM's sources), `source.update|decide|remove`,
  `watch.set`, `config.set`, `server.set`, `test`, `sync.now`, `keys.check`; changes are the user's only), `pkm.setup` v1 (steps `phone`, `allow`, `test`).
- Tools: `phone_notify`, `phone_watch`, `bark_push` (MCP names claimed for first-party installs), `phone_sync` (internal, deferred;
  refused unless Portal stamped a Mine machine).
- Links: `pkm://phone/open/<plugin>/<view>` (or `shell/<page>`) opens that view; `pkm://phone/` this page.
- Publishes `phone-notify.changed`, `phone-notify.sent` (no secrets).
- Privileges: `approvals` (allowing new sources; critical alerts from sources). Requires `pkm.credentials`, `pkm.secrets`, `pkm.authorize`,
  `pkm.approvals`, `pkm.permissions`, `pkm.kernel`, `pkm.links`; optional `pkm.portal`, `pkm.settings`, `pkm.teams`.

## Future providers

The plugin talks to push services through one interface (`src/providers.ts`: deliver a push to one device with its
secret); devices carry their provider. Bark is the only one implemented. Candidates, not implemented:

- **ntfy** (ntfy.sh or self-hosted; Android and iPhone): `POST <server>/<topic>` with `Title`, `Priority` 1–5 (Bark
  passive/active/timeSensitive/critical ↔ 2/3/4/5), `Tags`, `Click`, `Actions`; optional token or basic auth; a random,
  unguessable topic per device; the invite would subscribe the app to it.
- **Pushover** (paid app, iOS/Android/desktop; user key + app token; priorities −2…2, emergency with retry/expire).
- **Gotify** (self-hosted, Android; app token; priority 0–10).

## Tests

`npm test` here: unit (Bark request and JSON, Bark's encryption vector and every mode as the app decrypts it, answers,
pasted addresses, rate limits, quiet hours, redaction, sealing, claims, rule texts) and the service with a fake Bark
server (delivery, dedupe, limits, redaction, critical gating, quiet hours, sources pending/allowed/muted/limited/revoked,
people through sources, consent, PKM's sources incl. watched Chats and agent job status, invite flow, My devices between
two machines). With `PKM_REPO` (a built PKM 5.1.23+ checkout: Portal `plugin.call`, `pkm call`):
`tests/kernel.e2e.test.mjs` — one kernel (consent; an MCP agent and `pkm call --as ci` as new sources allowed by
approval and on the Sources page, dedupe; critical approval; PKM's sources from events — GitHub Sync, agent job
status, a watched Chat — and quiet hours; invite) and two kernels as Mine peers (bind once, push from both, one push per
shared event, unbind everywhere; then a stranger's machine: pending source, allowed, notifying only its person, muted).
