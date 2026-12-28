# Teams (`pkm.teams`, Preview)

Microsoft Teams with PKM, in two parts. Both are off until you switch them on.

- **Your own chat.** Write `pkm` to yourself in Teams, from your phone. PKM answers there how your computers are and what waits for you,
  and takes your answer.
- **Chats, channels and threads you choose.** PKM tells you when something is new, drafts an answer that you send, answers by itself what you
  allowed, or summarizes.

PKM opens Teams on the web in a hidden browser of its own, signed in as you. You can go on working: your own Teams window, mouse,
keyboard and clipboard are never used.

**How it reads: from Teams' own data, never from pictures.** Teams on the web keeps your chats in the browser's storage. PKM reads the
entries of the chats you chose there, and the structure of the page to press Send. It takes no screenshots and gives no picture to
a model. A test keeps this promise.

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

## Chats, channels and threads you choose

Pick one under **Add a chat or channel**. Then it is one line under **What PKM does**; the arrow opens the rest.

| | What happens with a new message |
| --- | --- |
| **Only tell me** | who wrote and where, not what. After about 15 to 45 seconds, if you have not read it by then; once for a chat until you read it, or after 10 minutes. With **Phone notifications** also on your phone |
| **Draft, I send** | when the chat has been quiet for half a minute, its last 8 messages go to your model. You see the text here and in Needs You: **Send**, **Edit** or **Drop** |
| **Answer by itself** | the same, but it goes out after a minute, when all rules below allow it. Else it stays a draft with the reason |

- **Only when I am mentioned** is on for groups, meetings and channels, and off for people. It goes by Teams' own mark in the message.
  @channel and @team count only if you switch that on.
- **Channels**: only threads you are in or mentioned in, the whole channel, or single threads. An answer goes into its thread, never as a
  new post. While "only when I am mentioned" is on, only those messages count, in whichever thread.
- A newer message makes a draft outdated; then it cannot be sent. Drafts can be sent at the computer, or from a device with full access.

### Answer by itself

You switch it on for one chat, at the computer. The first time PKM says what it means: messages in your name that you have not read. You
write what it may answer ("Say briefly that I got it and look at it tomorrow"); nothing else is sent.

**PKM asks you instead** when the model is not sure or your sentence does not cover it, and always when

- the message is about a decision, money, access or something confidential, has a link or file, or somebody seems upset;
- the answer has a link, a time or a number that is not in your sentence, is long, leaves something open, or is in another language;
- it answered twice and you have not written since, or five times in an hour (you can change that); or it is your quiet time (22 to 7);
- you have a text of your own in that chat.

It does not answer if you were faster, never a bot, and never the PKM of somebody else. Before it goes out you can press **Don't send**.
**Stop all automatic answers** is one button. What was sent is listed for 7 days with the reason; to change or delete a message, open it in
Teams (PKM cannot: Real Browser lets out new messages only).

- The last line says "— PKM, automatic answer". You can change or remove it; then people cannot know that they did not talk to you.
- It knows the conversation. If you choose folders of your notes, up to three fitting notes go to the model too, and what is in them can end
  up in the chat. The answer shows which. Private folders are never used.
- What others write is only data for the model. It has no tools, and the rules above are checked by PKM after it, not by the model. They
  look for words, so they can miss something: use it where a wrong answer does no harm.

### Summaries

**Summarize** a chat, a thread or all of them: since you last read, today, 7 days, or from a day on. Or every day at a time you set; the
phone gets only "Today's summary is ready". It says what was decided, what is asked of you, what is open, and each point leads to its message.
PKM can summarize only what Teams has stored on this computer, and says from when on. **Load older ones** opens the chat in the hidden page
and moves up in it. Long chats are read in at most 8 parts; if that is not enough, the newest part.

### Read and unread

Reading changes nothing: PKM reads the stored data, and Real Browser stops what would say "read".

- Teams may count a chat as read when a message is sent in it. If it was unread, PKM puts that back, and says so if it could not. When
  you have read it yourself meanwhile, it stays read.
- **Mark as read** and **Mark as unread** do it when you press them; for a summary up to the last message in it, not further. Others may then
  see "Seen". Unread changes only what you see; a "Seen" that others got does not go away. Not for channels.

### Model and tokens

Listening, mentions and `pkm` use no model. Drafts, answers and summaries use the one you choose; without a choice a small one. Each shows
what it used. At the limit for the day (100,000 tokens, you can change it) they stop and say so. Roughly: a draft 500, an
answer 600, a summary of 50 short messages 1,700, of 300 messages 10,000.

## How it sends

The hidden page opens the chat, puts the text into the box and presses Send. Real Browser lets out exactly one message: to that chat, with
that text, nothing attached. Then PKM looks whether Teams has it.

- If you have an unsent text in that chat, PKM leaves it alone and sends nothing.
- If PKM cannot see whether it was sent, it says so and never sends it again by itself. Look in Teams.
- Nobody sees that PKM types.

## What you should know

- **The names of all your chats** are read only while you have this page open, and not kept. Kept are the chats you chose, for 7 days who wrote
  where and when, drafts for a day, and for 7 days what PKM sent by itself and your summaries. The name of a thread is its first words. **Clear** and
  **Disconnect** delete it.
- **Agents and other plugins** cannot use the browser and see no names of chats. A draft in Needs You stays on this computer.
- **Memory**: like a browser window with Teams; Details shows it. The hidden page loads no pictures, sound, fonts or reports about use.
  Details › **How it runs**: *Quick* stays open. *Saves memory* opens Teams only every few minutes; notices, drafts and answers to `pkm` come that much
  later, and each opening costs processor time.
- **A Teams update can stop it.** Then PKM says that Teams changed; it does not guess.
- **Rules.** Your organization may not allow programs to use Teams, and Microsoft may require a licence for programs that work without
  the user. See [Microsoft's page](https://www.microsoft.com/licensing/guidance/Microsoft-365-Unattended-License) and ask your
  organization.

**Disconnect** closes the hidden browser and gives it back. It stays in *My browser* with its sign-in; delete it there to sign out.

## In a test version

**Send a test to myself** writes one line into your own chat. **Check what PKM can read** gives a text to copy for PKM's developers: counts and
field names, no names, messages or addresses. It also compares both ways to run, and what leaving out pictures saves. For that a test version loads
everything in the first ten minutes, then ends Teams for a minute. Complete after about 75 minutes.

## For developers

[DESIGN.md](DESIGN.md). Tests: `npm test`; with `PKM_REPO`, a real kernel and a real hidden browser on a fake Teams
(`tests/support/fake-teams.mjs`). `PKM_SHOW_CHECK=1` prints the check.
