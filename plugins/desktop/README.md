# Desktop Control (`pkm.desktop`, Preview)

PKM Chat uses your Windows computer's screen, mouse and keyboard to do a task while you watch — only during a session you
allow, for a limited time. Optional; Windows 10/11 (64-bit). Design: Phase 1 of "Skydive for PKM" (2026-12-22).

## What you see

1. In PKM Chat you ask for something on your computer ("reply to Anna's invoice mail with the total"). The agent calls
   `desktop_task`; a card appears under its reply and **the same question on your screen**: *Let PKM control this
   computer for 30 min?* — Allow 30 min · 15 min · 120 min · Deny. Your click (on the screen or on the card) is the
   consent; nothing happens before it.
2. While it works, a purple frame marks the screen edge and a status bar at the top says *PKM is working · <task>* with
   Pause and Stop. The agent's cursor has a halo; the element it is about to click is outlined first.
3. **You always win**: move the mouse, click or type and it pauses at once (*You moved the mouse — PKM paused*); only
   you resume it (Resume on the screen or the card, or Ctrl+Alt+P). Esc twice or Ctrl+Alt+Space stops it. Locking the
   PC pauses it; so does 10 minutes without you touching the computer.
4. **Reviews**: send / post / submit / delete (to the Recycle Bin) wait for a 5 s countdown with Stop and Do it now.
   Permanent delete, payment, install/uninstall, security settings, and any sensitive click the agent's stated intent
   does not explain wait for *Allow once* (never continue by themselves; no answer in 2 minutes = not done).
5. **Never**: password fields, Windows sign-in / UAC / credential prompts, the lock screen, admin windows and apps on
   your block list are handed to you (*Please do this yourself, then click Resume*).
6. The card shows the action timeline in words ("click Send", "type 29 characters" — never what was typed) and the
   result. Screen images are never stored.

## Privacy

- Frames exist in the helper's memory, then as **memory-only kernel blobs** (never written to disk, deleted after the
  model call, at most 60 s) on their way to the model you chose (Settings › Desktop Control › Model; default Copilot
  through VS Code, else another model that can see images). Nothing else leaves the machine.
- The task record and audit keep words only: goal, intent of each step, action kinds and targets, review decisions.

## How it works

| Part | Where | What |
|---|---|---|
| `pkm-desktop-helper.exe` (Rust, `helper/`) | your desktop session, normal user rights, **outside PKM's sandbox** (privilege `desktop`), no network, nothing on disk | GDI capture of the primary monitor with 32×32 tile change detection and JPEG frames; UI Automation tree (cached subtree of the foreground window, on-screen control view) and element at a point; SendInput tagged with its own marker; Raw Input to tell your physical mouse/keyboard from its own input (takeover, Esc Esc, Ctrl+Alt+Space, Ctrl+Alt+P); session lock notifications; the overlay (edge frame, status bar, cards, halo, target box, annotations), every window `WDA_EXCLUDEFROMCAPTURE`, cards act only on physical clicks. Never elevated and no `uiAccess`, so Windows itself keeps it out of admin windows and the secure desktop. |
| `pkm.desktop` (this plugin, Node, sandboxed) | PKM's plugin host | Tasks, the grant, the review rules (`src/safety.ts`), the agent loop (`src/runner.ts`), memory-only frames, text-only records, tools and capabilities. |
| PKM Chat card | `plugins/chat/ui/desktop.js` in PKM | Shows the task; relays your clicks (`pkm.chat` `desktop.decide`). |

The kernel starts the helper only for a plugin granted the `desktop` privilege (install consent: "See your screen and
use your mouse and keyboard, through a separate desktop helper, while you allow a session"), only the exact pinned
file of `desktop.helpers` for this platform, re-checking its SHA-256 at every start, in its own Job Object (killed with
the plugin or PKM).

Helper protocol: one JSON message per line on stdin/stdout — `hello`, `session.begin`, `observe`, `probe`, `act`,
`card`, `card.hide`, `overlay`, `control`, `session.end`, `exit`; events `ready`, `takeover`, `stop`, `resume`,
`card`, `lock`, `unlock`. `--backend sim` runs a scripted fake desktop (tests, Linux).

## Agent tools

| Tool | |
|---|---|
| `desktop_task {goal, context?, apps?}` | Start a task; returns at once with `taskId` (state `needs-grant`). One task at a time. |
| `desktop_task_status {taskId, waitSeconds?}` | State, step, what it waits for, last step, result; waits up to 100 s for a change. |
| `desktop_task_steer {taskId, message}` | Pass on what the user said; it resumes only a pause the agent made itself (`ask_user`). |
| `desktop_task_stop {taskId}` · `desktop_status` | Stop; whether it can run here. |

`pkm.desktop` v1 (PKM's UI): `status`, `tasks.get|list`, `user.grant|control|confirm` (only a click: a view call with
`userAction`, a local user client, or pkm.chat relaying its view's click), `history.clear`. `pkm.computer` v2
(`@pkm/sdk/contracts/computer-v2`, environment `local-desktop`): `describe`, `session.open` (waits for the grant),
`observe`, `ui.tree`, `act`, `control`, `confirm.decide`, `session.close` — for agents with their own loop.

## Settings

Session length (30 min), countdown (5 s), pause after idle (10 min), cursor speed (slow · normal · fast · instant),
blocked apps (terminals, Registry Editor, Task Manager, Windows Security, Settings, VS Code, password managers,
banking words; Windows security and sign-in windows are always blocked), allowed apps (exceptions you choose), model,
most steps per task (60).

## Develop and test

```sh
npm run build                       # typecheck, bundle, pin dist/ and bin/
npm run build:helper                # rebuild bin/win32-x64/pkm-desktop-helper.exe (cargo; cargo xwin off Windows)
cd helper && cargo test             # the helper's platform-neutral core (engine, keys, frames, guards, block rules)
npm test                            # review rules, protocol, and the task loop on the fake desktop (needs cargo)
PKM_REPO=/path/to/pkm npm test      # + the real kernel: the pinned helper starts unconfined, frames stay in memory
```

The fake desktop harness is the real helper with `--backend sim` (Outlook-like mail, Notepad, File Explorer, a
password dialog, a UAC prompt) and a scripted vision model. What needs real Windows (capture, UI Automation, SendInput,
Raw Input, the overlay) is in `files/desktop-520/acceptance.md` of the PKM design notes.
