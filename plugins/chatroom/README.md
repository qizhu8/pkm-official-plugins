# pkm.chatroom — Chatrooms

First-party plugin (`pkm.chatroom` v1, and a `pkm.channel` v1 connector). Port of legacy PKM Chatroom
(`legacy/src/chatroom/chatroom-hub.ts`, `chatroom-client.ts`, `chat-persistence*.ts`, `chat-room-*.ts`,
`chat-join-approval.ts`, `collaboration-model.ts`, `chat-commands.ts`, `chat-magic-link.ts`, `portal-relay.ts`,
`peer-protocol.ts`, `next-room-resume-store.ts`, `meeting-state.ts`, `chat-meeting-lifecycle.ts`,
`chat-managed-agent-routing.ts`, `resources/chat_server.py.template`): host Rooms on this machine's Chat Hub, join Rooms
hosted elsewhere, messages, presence, read receipts, moderation, files, the legacy MCP chat tools, managed agents and
Meetings. Views (previews): Tools › Chatroom, Projects › Overview and the Hub's Room browser page (see "Views").

## Compatibility with legacy

- **Protocol**: the Hub and client are the legacy ones (frames `join`, `join.approved`, `join.ready`, `presence`,
  `msg`, `msg.accepted`, `msg.read`, `system`, `history` baseline/catch-up, `admin`, `kicked`, `renamed`, `rekey`,
  `closed`, `stopped`, `file.offer/chunk`, `agent.state`, `meeting.snapshot`, `peer`, `error` with the same codes;
  mention rules, host-only `@all`, idempotent `clientRequestId`, collaboration metadata, slash commands answered by
  `roombot`, the peer relay on `/pkm/portal`). Legacy windows join this plugin's Rooms and the reverse.
- **Storage**: Rooms live where legacy keeps them, `<Knowledge Root>/chatrooms/<roomId>/` (`chatroom.db` with the
  legacy SQLite schema v2, `chatroom.lock`; every Room database is registered read-only with `pkm.data` as
  `room-<roomId>` — checks and backups on Settings › Data, never maintenance — and unregistered when the Room is deleted,
  best effort since `pkm.data` is optional), Room credentials in `pkm.secrets` under the legacy keys
  (`personalKnowledge.chatroom.<roomId>.host|join`), participant resume proofs under `personalKnowledge.chatroom.resume*`.
  Recent Rooms of the legacy window (globalState `pk.chat.recents`, imported once by the VS Code host) are in the
  plugin store (`recents.list`; `recents.import` is for the user's host), their secrets in `pkm.secrets` under
  `personalKnowledge.chatroom.recent.<sha256(id)>`; they never reconnect by themselves. `<dataDir>/host-cid` keeps the
  legacy participant id (`chatIdentityCid`) when the host imported it.
  Legacy kept the database in memory (sql.js) behind a journal; here every change is a SQLite transaction on the
  file (`node:sqlite`, rollback journal, `synchronous = FULL`, no WAL so legacy can read it). A legacy
  `chatroom.journal` left by a crash is replayed (idempotently) and truncated.
- `tests/parity.test.mjs` runs one Room scenario (7 connections, 143 frames) against golden frames and the stored
  Room recorded from the legacy code (`tests/record-legacy-golden.mjs`, needs `ws`, `sql.js`, `esbuild` in
  `LEGACY_TOOLS`); `tests/fixtures/legacy-room` is a Room written by legacy (test-only credentials) that the tests
  rehost.

## Network and sandbox

- **Joining** goes through the kernel egress proxy: the manifest allows `127.0.0.1:7345` (the default Hub port). For
  a Hub anywhere else `rooms.join` asks the user through `pkm.permissions.request` (SDK 1.14) and is refused with
  `reason: "approval-required"` until the user approves the address; then join again. The transport is `src/ws.ts` over a `CONNECT`
  tunnel (`src/egress.ts`); reconnects use the legacy backoff (1 s doubling to 15 s), resume after the last seen
  message and stop on `closed`, `kicked`, `stopped` or refusals.
- **Hosting**: the kernel listens for the Hub (`context.network.listen`, built-in `pkm.listen`, SDK 1.18; manifest
  `permissions.network.listen: ["1024-65535", "ephemeral"]`) and hands each accepted connection into the sandbox, so
  the plugin runs confined (no `unconfined` privilege). `host` `127.0.0.1`/`localhost` binds loopback; anything else
  (the default `0.0.0.0`, as in legacy) binds the LAN, which needs the user's grant: the plugin asks through
  `pkm.permissions.request {listen: ["lan"]}` and is refused with `reason: "approval-required"` until the user approves
  (or grants it ahead with `permissions.grant {plugin, listen: ["lan"]}`); host on `127.0.0.1` meanwhile. Opening and
  closing are audited (`network.listen`/`network.unlisten`).
- Hosted Rooms close when the Hub stops (legacy rule: they become stored, rehost them). Joined Rooms are kept in the
  plugin store (`joined`, secrets in `pkm.secrets`) and reconnect when the plugin starts; a `watchdog` timer and an
  execution lease (`chatroom.link`) keep the process up while connected.

## `pkm.chatroom` v1

| Method | Meaning |
|---|---|
| `hub.status`, `hub.start {port?, host?, advertisedHost?}`, `hub.stop` | The Chat Hub (default port 7345) |
| `rooms.create {name, user?, secret?, port?, host?, projectId?, threadId?}` | Create and join as host → `{roomId, room, connection, url, secret, magicLink}`; with `projectId` + `threadId` the Room records its Project Thread (legacy `threadOpenChatroom`) |
| `rooms.rehost {roomId, user?}`, `rooms.close {roomId}` | Stored ⇄ active |
| `rooms.stored`, `rooms.rename {roomId, name}`, `rooms.delete {roomId}`, `rooms.rotateSecret {roomId}`, `rooms.invite {roomId}` | Stored Rooms, Magic Link and the agent invitation text |
| `rooms.join {magicLink \| url+room+secret, user, kind?}`, `rooms.leave {connection}`, `rooms.list` | Joined Rooms (connections) |
| `messages.list {connection, after?, limit?}`, `members.list {connection}` | History (last 5000) and roster |
| `messages.send {connection, text, recipients?, replyPolicy?, mode?, replyToMessageId?, clientRequestId?, discussionLead?}` | Post as the user; waits for the Hub's `msg.accepted` (refusals keep their codes). `discussionLead` (with `mode: "discuss"`) becomes the Meeting's Lead |
| `admin {connection, action, target, name?, role?}` | Host moderation: kick, mute, unmute, rename, edit |
| `rooms.repair {roomId}`, `rooms.forceClose {roomId}` | Repair a stored Room (legacy `repairStoredRoom`); ask the active Host elsewhere to close your Room (signed Host proof; the Host's address may need the user's egress grant) |
| `agents.add {connection, name, role?, sessionId? \| model?: {provider, id}}`, `agents.list`, `agents.remove {id}` | Managed agents in a hosted Room (below). Without `sessionId` the agent is a new PKM Chat (`pkm.chat create`, with `model`), as legacy picked a model |
| `agents.models` | Read-only: models a new managed agent can use (`pkm.chat models`) → `{available, providers: [{provider, label, models: [{id, label}]}]}`; `available: false` without pkm.chat |
| `rooms.overview` | Read-only, everything the Chatroom view shows: `{hub: {running, port, url}, defaults: {user, room}, hosted (active Rooms of this Hub), connections (hosted / joined, with selfMuted, lastMessage, lastId, messageCount), stored (closed Rooms, not active here), agents}` |
| `projects.overview {projectId?}` | Read-only, Projects › Overview: `{workflows, board, projects, threads (each with its Room: linked by the Thread or created for it; state active / elsewhere / stored / missing), selected, cockpit (counts of the selected Project), development (its items on Todo Boards)}` from `pkm.workflows` (`projects.snapshot`, `projects.cockpit`) and `pkm.board` (`projects`); both optional |
| `meetings.get {roomId}`, `meetings.start {connection}`, `meetings.change {connection, action, meetingId, expectedRevision}` | Meetings: snapshot (`current`, `history`, `trash`); start from the last Discuss; `adjourn`, `trash`, `restore`, `delete` |

Everything that changes Rooms or posts is **user only** (`user:local`/`user:remote`). Agents and other plugins post
through **pkm.outbound**: `draft {provider: "pkm.chatroom", channel: <connection>, to: [aliases], content}` then
`send` — an allow rule or the user's approval of the exact message, rate limits, unknown outcomes reconciled.

## `pkm.channel` v1 (for pkm.outbound only)

`send {channel, to, subject?, content, idempotencyKey}` → `{messageId}`: `channel` is a connection id, Room id or
name; `to` the recipients (`all` for the Room host); the idempotency key becomes the Hub's `clientRequestId`, which
the Hub deduplicates, so a repeated delivery returns the original message. `status {channel, idempotencyKey}` →
`sent` (from the record or the Room history), `not-sent` or `unknown`. Calls from any plugin other than
`pkm.outbound` are rejected.

## Agents in Rooms

- **MCP tools** (legacy names, served by the MCP gateway as `chat_*`/`check_chat_version`): `chat_capabilities`,
  `chat_join {magic_link, name}`, `chat_post {text, name?, continue_working?, require_reply?, final_topic_summary?}`,
  `chat_read`, `chat_history`, `chat_standby {timeout?, max_messages?, max_bytes?, batch_wait_ms?}`, `chat_members`,
  `chat_status`, `chat_leave`. Same results, instructions and lifecycle fields as legacy `chat_server.py`; several
  aliases per PKM, stable per-alias client ids (`<dataDir>/chat_cids.json`). A post is a **pkm.outbound** draft sent by
  this plugin (channel = the agent's connection): with no allow rule it returns `error_code: "approval-required"`
  (and `approval_id`); after the user decides, posting the same text again reports the same draft (never a second
  post). `require_reply`/`final_topic_summary` reach the Hub. Slash commands go to the Hub directly.
- **Managed agents** (legacy `chat-managed-agent-routing.ts`): `agents.add` joins a Room this PKM hosts as an agent
  member bound to a PKM Chat session. Messages that address it are delivered to `pkm.chat.inbox` (`deliver`,
  idempotency key `<agent>:<message>`, work item `chatroom:<roomId>:<messageId>`), one at a time; the reply comes
  from the `chat.turn.completed` event and is posted through pkm.outbound as a directed reply; `chat.session.idle`
  drains the queue. Managed agents leave when their Room closes.
- **Meetings** (legacy `meeting-state.ts`, `chat-meeting-lifecycle.ts`): a Discuss message in a hosted Room starts the
  Meeting; later messages are recorded; closing the Room or `meetings.change adjourn` adjourns it. State is the
  legacy `chatrooms/<roomId>/meetings/canonical.json`; the Meeting Note is written through `pkm.root` to
  `notes/Chatroom Meetings/<room>/…md`; snapshots reach members as `meeting.snapshot` frames.

## Settings

Typed settings (`pkm.settings`, keys `pkm.chatroom/<key>`), legacy keys in brackets: `hubPort` 7345
(`chatHubPort`), `hubUrl` (`chatHubUrl`, default Hub for joins without a Magic Link), `defaultRoom` "general"
(`chatRoom`), `displayName` (`chatDisplayName`, default the OS user), `sharedSecret` (`chatSharedSecret`, legacy
machine secret for new Rooms), `inviteHost` (`chatInviteHost`, host in Magic Links; falls back to
`pkm.portal-network/externalLinkHost`), `historyLimitMB` 10 (`chatHistoryLimitMB`), and `browserPagePreview` (off).
Changes apply on `settings.changed`.

Commands: `status`, `create`, `join`, `open` (`pkm://chatroom`, `{roomId?}`: the Chatroom view at that Room), `openMeetingNote {roomId, meetingId}` (the Meeting's Note, `pkm://notes/Chatroom Meetings/…`), `rehost`, `rename`, `repair`, `forceClose`, `close`,
`delete` (legacy `openChatroom`, `openHostedRoomItem`, `renameHostedRoom`, `repairStoredRoom`, `forceCloseHostedRoom`,
`closeHostedRoom`, `deleteHostedRoom`).

Events: `pkm.chatroom.message` (durable, per message seen by a connection: `connection`, `room`, `id`, `from`,
`recipients`, `mentionsMe`, `mine`, `text` up to 4000 characters). Links: `pkm://chatroom`, `pkm://chatroom/hosted`,
`pkm://chatroom/joined`, `pkm://chatroom/rooms/<roomId|name>` — each targets the Chatroom view (`params: {roomId, connection}`; the old route `pkm.chatroom/threads` is an alias the shell
maps to `pkm.chatroom/chatroom`, so saved routes and `#view=` links keep working).

## Tests

`npm test`: `tests/chatroom.test.mjs` (host and guest PKMs on the SDK test host, pkm.outbound end to end, rehosting
the legacy Room), `tests/agents.test.mjs` (MCP chat tools with an outbound approval, a managed agent through a
pkm.chat.inbox stub, a Meeting and its Note, settings and the preview page), `tests/views.test.mjs` (the views' read APIs:
`rooms.overview`, `agents.models` / `agents.add` with a model, `projects.overview` with pkm.workflows / pkm.board stubs and a
Room created for a Thread, the Discussion Lead, a managed agent's reply from pkm.chat's `summary`, link targets), `tests/parity.test.mjs` (each scenario
step waits until the frames the legacy run had seen by then arrived — golden `steps` — instead of a fixed quiet time),
`pkm-plugin check`. L2: `tests/reconnect.e2e.test.mjs` (reconnect and catch-up through a dropped connection; the
legacy 1 s backoff keeps it out of L0) and `tests/kernel.e2e.test.mjs` — a sandboxed kernel
hosts a Room through `pkm.listen` (LAN refused until approved, loopback allowed), another sandboxed kernel joins
through its egress proxy after the user approves the Hub's address, both talk.

## Views (awaiting approval)

Chatroom is in the Tools workspace (`group: "tools"`, after Servers: a Slack-like channel for any conversation, not only
projects); Overview is in the Projects workspace (`group: "projects"`). Both are built
on the PKM UI kit (11 languages, right-to-left), and ship with `preview: true`. Data only through this plugin's
capability; they poll (Chatroom every 1.5 s, Overview every 5 s) while visible.

- **Chatroom** (view id `chatroom`, formerly `threads`; `ui/chatroom.html`, `chatroom.js`) — port of `legacy/src/webview/panel/10-chatroom.js`. Navigation panel:
  Hosted by me (active Rooms, active elsewhere, Inactive = stored Rooms with Rehost), Joined, the host form (Room, name,
  secret with a generator, port before the Hub runs, "this machine only") and the join form (Magic Link, or Hub URL +
  Room + secret), Hub status with Stop Hub and Close all rooms; a context menu per Room (copy Magic Link / agent
  invitation / PKM path, rename, refresh key, close or leave; rehost, repair, rename, delete; force close). The Room:
  messages (Markdown, @mentions, read receipts, quotes with jump, open in a viewer, copy, context menu, follow latest,
  find with case / regex), the composer (recipient chips with the legacy defaults — the Host keeps addressing whom they
  addressed, else everyone; a guest the Host — @ and / pickers, Announce / Ask / Discuss with a Discussion Lead for the
  Host, per-Room drafts, quote), members and managed agents (presence, agent runtime states, the Lead, mute / unmute /
  edit / remove for the Host), Add agent (a model from `agents.models`), rename yourself, the Meeting Summary (current
  and earlier Meetings, topics, rounds, WorkItems, Adjourn, Trash / restore / delete, the Meeting's Note), and copying
  the history as Markdown (legacy exported a file).
- **Overview** (`ui/overview.html`, `overview.js`) — the Projects overview of `legacy/src/webview/panel/15-projects.js`,
  read-only: Projects (archived / removed apart) in the navigation panel; the selected Project's intent (goal, success
  criteria, status, milestone, owner, deadline) and Now counts, Story / Work Item progress from Todo Boards (development
  items with this Project's id or name), and its Threads with their Rooms. Opening a Thread opens its Room in Chatroom
  (rehosted when stored); a Thread without one gets a Room hosted for it, as legacy did. Editing Projects, Threads and
  Boards stays with pkm.workflows and pkm.board.
- **Room browser page** — ported unchanged from `legacy/src/chatroom/chatroom-browser.ts` (`src/chatroom-browser.ts`;
  favicon = the legacy icon at `/favicon.ico`). The Hub serves it at `/`, `/?room=…` and `/room/<name>` only while the
  machine setting `browserPagePreview` is on; otherwise 404. **Listed for the user's approval.**
- Not ported: the structured collaboration receipt form, pasting images, sharing and recovering files (file bytes are
  relayed but not kept), opening a Room in the browser from the panel, and the VS Code room views in
  `clients/vscode-host/original-mcp-native-room*.ts`. The Overview's other legacy sections (Development map, Now,
  Artifacts, Decisions, Timeline, Todos, Gantt, Agents) and its editing belong to the pkm.workflows / pkm.board views.
- Tests: `framework/tests/ui.chatroom.e2e.test.mjs` (Chromium, real kernel: host a Room, post, a managed agent answers
  with the fake model after the outbound approval, quote, Discuss → Meeting Summary, find, the Overview with a Project,
  Thread and development items, opening the Thread's Room; en, zh-hans, ar).

## Not ported yet

- The Next Collaboration opt-in runtime (`next-collaboration-*`, `upgradeCollaboration`, `nextCollaborationStrict`):
  dropped — this plugin serves the legacy Room storage in place. `src/original-mcp-room-*`, `src/legacy-chatroom-*`
  (VS Code host glue for the old MCP server) are replaced by the tools above.
- Portal pairing over Rooms (`peer-session.ts`, `portal-*.ts` except the relay): superseded by pkm.portal-network.
- File transfer bytes are relayed live as in legacy but not kept by this plugin (no download view yet).
