# Teams (`pkm.teams`, Preview)

Write `pkm status` in your own Teams chat ("Your Name (You)"), from your phone. PKM answers there: how your computers are, what
runs, what is wrong and what waits for you. It only shows, it changes nothing.

No bot, app registration, flow or admin. PKM reads and writes that one chat in the Teams app where you are signed in, on a
Windows computer of yours.

## What you should know

- **It reads and writes only your own chat.** Of another open chat it sees only that it is not yours.
- **The computer must be on, not asleep, and Teams signed in.** Locked computers are not fully tested yet.
- **To answer, Teams comes to the front**, only when nobody used the computer for a minute or it is locked. It goes to
  Calendar and back to your own chat, which stays open. Then the old window comes back, if Windows allows it. Touch the
  mouse and it stops.
- ***Calendar* or *Calls* must be in Teams' left bar.** Teams takes PKM's text reliably only when it comes from another page.
- **A Teams update can stop it** until Desktop Control is updated. PKM then does nothing and tells you in Needs You.
- **Answers are stored in Microsoft 365**: names of computers and plugins, numbers, and of what waits a short title and who
  asks. No contents, paths, passwords or chat titles.
- **Whoever can write in your Teams account can ask.** They get the same few answers.
- **Rules.** Some organizations do not allow automated use of Teams, and Microsoft may require a licence for programs that work
  without the user. See [Microsoft's page](https://www.microsoft.com/licensing/guidance/Microsoft-365-Unattended-License) and ask
  your organization.

It is off until you turn it on.

## Set up

1. On your Windows computer, install **Desktop Control** and **Teams** (Settings › Plugins).
2. Settings › Teams › **Turn on**. Allow it once on the card in Needs You.
3. Leave your own chat in the main window, not in its own one. If it is not open, PKM opens it when nobody is there.

Then try it: write `pkm status` on your phone and leave the computer alone for a minute.

On your other computers install Teams too, connected by PKM Portal and marked as your own: then the answer has their tasks and
problems. Without it, it says only whether they are online. Only one computer answers, the one where you turned it on last.

## Commands

| You write | You get |
| --- | --- |
| `pkm` or `pkm status`, `pkm 状态` | all computers and what waits for you |
| `pkm <computer>` | one computer |
| `pkm help`, `pkm 帮助` | the commands |

Everything that does not start with `pkm` is your note and is ignored. What waits has a number, which stays the same while it
waits. Answering by number comes later; now you answer in PKM.

## When there is no answer in Teams

If you are at the computer, or something is in the way, you get a **phone notification** instead, if Phone notifications is set up
(allow Teams there the first time). It says only how many things wait, not which. Without it PKM waits up to 10 minutes for the
computer to be free. Settings › Teams says what was in the way:

| Settings say | Do |
| --- | --- |
| A draft of yours is in the box | send or delete it |
| An unsent text of PKM is in the box | delete it |
| The answer is shown, but maybe not sent | nothing; PKM never sends an answer twice |
| PKM could not leave your own chat | put *Calendar* or *Calls* back into Teams' left bar |
| Teams looks different | update Desktop Control |

*Details* shows how long the last answer took and what reading costs.

Turn off: Settings › Teams, or *Desktop Control: stop every session now*, or the emergency stop (Esc twice) while an agent uses
your screen.

## From 0.2.0

The cards through OneDrive and Power Automate are gone, and with them answering from the phone for now. After the update Teams is
off. PKM forgets its records and gives the folder back. You can delete the folder and the flow *PKM cards*.

## How it works, for developers

[DESIGN.md](DESIGN.md). `src/text.ts`: commands and answers; `src/status.ts`: the computers and the numbers; `src/service.ts`:
the life of one question. The window of Teams is only in Desktop Control (`teams.*` in its README).

Tests: `npm test` (needs `cargo`; with `PKM_REPO` also on real kernels). `tests/window.test.mjs` uses the real helper on a copy of a
real Teams window. `tests/live` has two checks for a real Windows computer; they use only your own chat.
