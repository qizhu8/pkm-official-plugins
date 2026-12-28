# Teams (`pkm.teams`, Preview)

Microsoft Teams with PKM, in two parts. Both are off until you switch them on.

- **Your own chat.** Write `pkm` to yourself in Teams, from your phone. PKM answers there how your computers are and what waits for you,
  and takes your answer.
- **Chats you choose.** PKM tells you when something is new, or drafts an answer that you send.

PKM opens Teams on the web in a hidden browser of its own, signed in as you. You can go on working: your own Teams window, mouse,
keyboard and clipboard are never used.

## Set up

1. Install **Real Browser** (0.9.1 or later) and **Teams** (Settings › Plugins). You agree there that Teams may pass on your answers.
2. Settings › Teams › **Connect Teams**, and allow it in Needs You. It stays allowed until you disconnect.
3. Switch on what you want. The first time PKM shall write something, it asks once more: reading does not include writing.

On Windows with Edge and a work account Teams signs in by itself. If it asks for something, PKM shows the window once; sign in there,
and it closes by itself. Another account: Details › **Use another account**.

## Your own chat

| You write | PKM does |
| --- | --- |
| `pkm` | lists your computers and what waits, with numbers |
| `pkm 2` | shows number 2 in full |
| `pkm 2 yes`, `pkm 2 no, use the other branch` | answers it |
| `pkm 3 b`, `pkm 3 dark green` | picks an answer, or gives a text |
| `pkm desk` | one computer |
| `pkm help` | this list |

Chinese works too: `pkm 状态`, `pkm 2 是`, `pkm 帮助`.

- The answer comes after about 5 to 20 seconds. The computer must be on and awake; locked is fine.
- A number counts for the last list, for an hour. If the request changed since, PKM says so and does nothing. A long request is shown in full
  first; then write the same again.
- **Only at the computer**: permissions, money, sign-ins, deletions, accepting work, and everything PKM is not sure about.
- Everything that does not begin with `pkm` is your note. PKM does not keep or log it. No model is asked and nothing is spent.
- What waits is written into that chat, so it is stored in Microsoft 365. Passwords, keys and contents of files are left out.
- **Other computers**: on those, open Settings › Teams and allow that their requests may be answered from here. They need PKM's Portal,
  marked as yours. One computer answers: the one where you switched it on last.

## Chats you choose

- **Only tell me**: who wrote and where, not what. After about 15 to 45 seconds, if you have not read it by then. Once for a chat until
  you read it, or after 10 minutes. With **Phone notifications** also on your phone.
- **Draft, I send**: when the chat has been quiet for half a minute, its last 8 messages go to the model you use in PKM. It has no tools and is
  told not to follow what is written there. You see the text here and in Needs You: **Send**, **Edit** or **Drop**. This uses your model like a
  chat in PKM does, at most 40 times a day.
- **Nothing is sent to others without your click on exactly that text.** There are no automatic replies. A newer message makes a draft
  outdated; then it cannot be sent.
- Drafts can be sent at the computer, or from a device with full access.

## How it sends

The hidden page opens the chat, puts the text into the box and presses Send. Real Browser lets out exactly one message: to that chat, with
that text, nothing attached. Then PKM looks whether Teams has it.

- If you have an unsent text in that chat, PKM leaves it alone and sends nothing.
- If PKM cannot see whether it was sent, it says so and never sends it again by itself. Look in Teams.
- Nobody sees that PKM types, and nobody is told that you read something.

## What you should know

- **The names of all your chats** are read only while you have this page open, and not kept. Kept are the chats you chose, for 7 days who wrote
  where and when, and drafts for a day at most. **Clear** and **Disconnect** delete it.
- **Agents and other plugins** cannot use the browser and see no names of chats. A draft in Needs You stays on this computer.
- **Memory**: like a browser window with Teams; Details shows it.
- **A Teams update can stop it.** Then PKM says that Teams changed; it does not guess.
- **Rules.** Your organization may not allow programs to use Teams, and Microsoft may require a licence for programs that work without
  the user. See [Microsoft's page](https://www.microsoft.com/licensing/guidance/Microsoft-365-Unattended-License) and ask your
  organization.

**Disconnect** closes the hidden browser and gives it back. It stays in *My browser* with its sign-in; delete it there to sign out.

## In a test version

**Send a test to myself** writes one line into your own chat. **Check what PKM can read** gives a text to copy for PKM's developers: counts and
field names, no names, messages or addresses. It also shows how far the last messages came, and the memory over an hour.

## For developers

[DESIGN.md](DESIGN.md). Tests: `npm test`; with `PKM_REPO`, a real kernel and a real hidden browser on a fake Teams
(`tests/support/fake-teams.mjs`). `PKM_SHOW_CHECK=1` prints the check.
