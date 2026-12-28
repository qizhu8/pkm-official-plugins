# Teams (`pkm.teams`, Preview)

Choose Microsoft Teams chats, and PKM tells you when something new is in them: who wrote and where, not what. On this computer and,
with **Phone notifications**, on your phone.

PKM opens Teams on the web in a hidden browser of its own, signed in as you. You can go on working: your own Teams window, mouse,
keyboard and clipboard are never used.

## Set up

1. Install **Real Browser** (0.9.1 or later) and **Teams** (Settings › Plugins).
2. Settings › Teams › **Connect Teams**, and allow it in Needs You. It stays allowed until you disconnect.
3. Switch on the chats PKM listens to. All are off at first. Search, or show only people, groups, meetings or channels.

On Windows with Edge and a work account Teams signs in by itself. If it asks for something, PKM shows the window once; sign in there,
and it closes by itself. The page shows which account it is. Another one: Details › **Use another account**.

For the phone, set up **Phone notifications**. The first time, it asks you whether Teams may send.

## How it tells you

- After about 15 to 45 seconds, and only if you have not read the message yourself by then.
- Once for a chat until you read it, or after 10 minutes. A busy group does not ring all the time.
- Your own messages are not news. Neither is what came more than 12 hours ago, while the computer slept.

## What you should know

- **The names of all your chats** are read only while you have this page open, shown only there, and not kept. Kept are the chats you
  switched on (id, name) and for 7 days who wrote where and when. No message text. **Clear** and **Disconnect** delete it.
- **Agents and other plugins** get none of it. They can see that something is new, not who or where.
- **It writes nothing and marks nothing as read.** Teams itself may open your last chat when it starts. PKM's page is hidden then,
  leaves that chat at once, and stops the message that would tell others "Seen".
- **The computer must be on and awake.** Locked is fine.
- **Memory**: like a browser window with Teams; Details shows it. If it grows far over what it needs, PKM starts it again, at most once in
  6 hours. If that does not help, PKM closes it and says so.
- **A Teams update can stop it.** Then the page says that Teams changed; PKM does not guess.
- **Rules.** Your organization may not allow programs to use Teams, and Microsoft may require a licence for programs that work without
  the user. See [Microsoft's page](https://www.microsoft.com/licensing/guidance/Microsoft-365-Unattended-License) and ask your
  organization.

**Disconnect** closes the hidden browser and gives it back. It stays in *My browser* with its sign-in; delete it there to sign out.

## In a test version

**Check what PKM can read** gives a text to copy for PKM's developers: counts, field names and kinds of values. No names, messages,
addresses or ids. It also has the memory at 1, 4, 10, 30 and 60 minutes. After an hour PKM ends Teams once for a minute, to see
what that saves. So press it about 70 minutes after connecting.

## For developers

[DESIGN.md](DESIGN.md). `src/service.ts`: the connection; `src/listen.ts`: the chosen chats; `src/read.ts` and `src/check.ts`: what runs
in the page. The browser is `pkm.realbrowser.app` of Real Browser. Tests: `npm test`; with `PKM_REPO`, a real kernel and a real hidden
browser on a fake Teams (`tests/support/fake-teams.mjs`). `PKM_SHOW_CHECK=1` prints the check.
