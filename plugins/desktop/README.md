# Desktop Control (`pkm.desktop`, Preview)

PKM Chat uses your Windows computer's screen, mouse and keyboard to do a task while you watch — only during a session you
allow, for a limited time. Optional; Windows 10/11 (64-bit). Design: Phase 1 of "Skydive for PKM" (2026-12-22).

## What you see

1. In PKM Chat you ask for something on your computer ("reply to Anna's invoice mail with the total"). The agent calls
   `desktop_task`; a card appears under its reply and **the same question on your screen**: *Let PKM control this
   computer for 30 min?* — Allow 30 min · 15 min · 120 min · Deny. Your click (on the screen or on the card) is the
   consent; nothing happens before it. A task limited to some apps says *Apps: only notepad.exe* (see *App limit*).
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

## App limit

`desktop_task {apps}` (and `apps.allow` of a `pkm.computer` v2 session) limits a task to programs. The card names exactly
the programs that are enforced (`Word` becomes `winword.exe`), and **the helper** checks every action against the window
that gets it, right before each button press, wheel turn, drop, key and character:

- pointer actions: the window under the pointer; keys and typing: the active window; `focus_app`: the window it brings up.
  What the window is called never counts, only its executable. A window whose program is not known is outside.
- The block list, admin windows and Windows' sign-in windows are asked first: naming a blocked app does not unblock it.
- An action outside is not done; the agent is told which app it was. After three, the task is handed to you; Resume lets
  it go on under the same limit.
- Dialogs of the app belong to it, also the file and print dialogs Windows shows for it (`PickerHost.exe`,
  `PrintDialog.exe`, owned by its window). A store app counts by its own program, not by its frame
  (`ApplicationFrameHost.exe`). `explorer.exe` means folder windows, not the taskbar, desktop, Start or Alt+Tab. Another
  program's content inside the app's window (a web view) counts as the app, unless it is blocked.
- Windows-key shortcuts, Alt+Tab, Alt+Esc, Ctrl+Esc and Print Screen are refused, and no key stays down between steps.

Not limited (the card says so): the agent still **sees** the whole screen, and an allowed app may itself open another one
(a link, a file) – the agent then cannot use that one. Also not covered: a program that has the name of an allowed one; a
global shortcut another program registered; the pointer passes over other windows on its way (without a button down);
`focus_app` taps Alt once in the active window, which Windows needs to let another come to the front; the microseconds
between the check and Windows delivering the input; letting go of a drag whose start and end are both covered by another
window that came up meanwhile.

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

Helper protocol: one JSON message per line on stdin/stdout — `hello`, `check` (draws a card unseen), `session.begin`,
`observe`, `probe`, `act`, `card`, `card.hide`, `overlay`, `control`, `session.end`, `exit`; events `ready`, `takeover`,
`stop`, `resume`, `card`, `lock`, `unlock`, `warning`, `error`. `--backend sim` runs a scripted fake desktop (tests,
Linux); `--release` only lets go of modifier keys and mouse buttons that are down.

The overlay is plain data in `helper/src/core/overlay.rs`: commands and timers go in, window operations and drawing steps
come out, and `win.rs` carries them out afterwards. Windows sends messages to our window procedure while a window or
drawing call is still running, so nothing may hold that state across such a call.

## Who may click and who takes over

| Input | Press a card or status bar button | While a task runs |
|---|---|---|
| Your mouse, touchpad, touch or pen (Windows says *hardware*) | yes | pauses it |
| Without a device (some touchpads, the on-screen keyboard, remote control and other software) | only if Windows says *hardware* | pauses or stops it, never resumes |
| Sent by other software (Windows says *injected*) | no | pauses or stops it, never resumes |
| A mouse message posted to the window by other software | no | nothing |
| PKM's own (marked) | no | nothing |

A click whose source Windows does not name counts only within 1.5 s of a button press by a real device on the card. By
Windows' definition *hardware* includes trusted assistive programs with UIAccess (signed and installed by an
administrator), such as the on-screen keyboard: they can press the buttons, as they can everywhere. Movements under 6 px
(tools that keep the PC awake) do not count; a tool that presses keys for that pauses the task.

## When it does not start or ends

Before you are asked, the plugin looks for a model that can see images, starts the helper and lets it draw the permission
card into memory. `desktop_status` runs the same check and lists each model source with why it cannot be used. If the
helper ends, the task and PKM's log (`[pkm.desktop] warn: …`) say at which step, the exit code and its last error lines:

> the desktop helper exited right after it started (hello): code 0xC0000005 (crashed: memory access error) — native error
> 0xC0000005 in user32.dll+0x1234

Code 1 usually means another program ended it, such as antivirus or Task Manager; 70 and 71 are the helper's own (its
overlay ended; it cannot use this desktop). Error lines name places in the code, never texts from your screen.

## Agent tools

| Tool | |
|---|---|
| `desktop_task {goal, context?, apps?}` | Start a task; returns at once with `taskId` (state `needs-grant`). One task at a time. |
| `desktop_task_status {taskId, waitSeconds?}` | State, step, what it waits for, last step, result; waits up to 100 s for a change. |
| `desktop_task_steer {taskId, message}` | Pass on what the user said; it resumes only a pause the agent made itself (`ask_user`). |
| `desktop_task_stop {taskId}` · `desktop_status` | Stop; whether it can run here (starts the helper and looks for a model), and what is missing. |

A machine that may start tasks here through PKM Portal needs `desktop_task_stop` in its granted tools too: Portal does not
yet add it to `desktop_task`.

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
password dialog, a UAC prompt, a browser that covers Notepad or takes the focus, file dialogs, the taskbar) and a
scripted vision model. What needs real Windows (capture, UI Automation, SendInput,
Raw Input, the overlay) is in `files/desktop-520/acceptance.md` of the PKM design notes.

**Run under Wine 9.22** (0.3.1, the shipped `win32-x64` program on a virtual screen; by hand, not part of `npm test`):
the cards and the status bar in English and Chinese, clicks on Allow and Stop, takeover by mouse, Esc Esc,
clicks, movement, keys and posted messages from another program (refused on the buttons; pausing the task), screen capture,
focus and typing in Notepad, errors put into the overlay on purpose, and a whole task on PKM 5.1.35's Windows kernel,
also with the helper ended by `taskkill`.

**Not run on real Windows yet**: everything above, and what Wine does not have: PKM's AppContainer, UI Automation trees
of real apps, touchpads, touch and pens, keeping the overlay out of screen images (Wine refuses it), UAC and the lock
screen, antivirus, several monitors and scaling.

**To watch on the first real run**: Windows must keep PKM's mark on the agent's own input. If it does not, the agent
pauses itself at its first step; the log then says "paused by … input without a device, … ms after its own input".


### Task bar

After you Allow a session, the helper receives a task bar with the emergency key
(press Esc twice), the short goal, up to three recent outcomes, the current intent
or phase, and the model's optional next-step intent. Earlier outcomes are counted;
long texts are shortened to one line. English and Simplified Chinese are supported.
Only intents are shown, never typed text, passwords, action parameters or screen contents.
Updates are coalesced to at most five per second without waiting for helper replies.
Older helpers that do not support `panel` still run the task normally. No panel
updates are sent after the task ends.
