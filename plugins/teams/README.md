# Teams (`pkm.teams`, Preview)

PKM opens Microsoft Teams on the web in a hidden browser of its own, signed in as you. You can go on working: your own Teams
window, mouse, keyboard and clipboard are never used.

**This version only connects and checks what PKM can read.** It listens to no chat, writes nothing and opens no chat. Next comes
the list of your chats, where you switch on the ones PKM listens to.

## Set up

1. Install **Real Browser** (0.9.0 or later) and **Teams** (Settings › Plugins).
2. Settings › Teams › **Connect Teams**, and allow it once in Needs You.

On Windows with Edge and a work account this should be all: Edge signs in by itself. If Teams asks for something, PKM shows the
window once; sign in there, and it closes by itself. Then the page shows which account it is. Another one: Details › **Use another
account**, change it in the window and close the window.

Then press **Check what PKM can read** and **Copy**, and send the text to PKM's developers. It has counts, field names and kinds of
values, such as "text 3–80". It has no names, messages, addresses or ids; PKM looks at it once more and does not show it if a line
looks like one.

## What you should know

- **What it can see**: the Teams page as you would see it. Only this plugin can read it, only while Teams itself is shown (not on a
  sign-in page). Agents and other plugins cannot use this browser, and nobody gets its cookies or passwords.
- **The computer must be on and awake.** Locked is fine.
- **It needs memory**, like a browser window with Teams. Settings › Teams › Details shows how much.
- **Rules.** Your organization may not allow programs to use Teams, and Microsoft may require a licence for programs that work
  without the user. See [Microsoft's page](https://www.microsoft.com/licensing/guidance/Microsoft-365-Unattended-License) and ask
  your organization.

**Disconnect** closes the hidden browser and gives it back. It stays in *My browser* with its sign-in; delete it there to sign out.

## From 0.3.x

`pkm status` in your own chat is gone in this version: it needed your own Teams window. It comes back through the hidden browser.
After the update Teams is off, and its old records are deleted.

## For developers

[DESIGN.md](DESIGN.md). `src/service.ts`: the connection; `src/check.ts`: what runs in the page, reads only. The browser is
`pkm.realbrowser.app` of Real Browser. Tests: `npm test`; with `PKM_REPO`, a real kernel and a real hidden browser on a fake Teams
(`tests/support/fake-teams.mjs`). `PKM_SHOW_CHECK=1` prints the check. The control room of 0.3.x is in the history (`bfd1a44`).
