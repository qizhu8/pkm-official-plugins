# Teams (`pkm.teams`, Preview)

Microsoft Teams with PKM, in two parts. Both are off until you switch them on.

- **Your own chat.** Write `pkm` to yourself in Teams, from your phone. PKM answers there how your computers are and what waits for you,
  and takes your answer.
- **Chats, channels and threads you choose.** PKM tells you when something is new, drafts an answer that you send, answers what you
  allowed it to, or summarizes.

PKM opens Teams on the web in a hidden browser of its own, signed in as you. You can go on working: your own Teams window, mouse,
keyboard and clipboard are never used.

**How it reads: from Teams' own data, never from pictures.** Teams on the web keeps your chats in the browser's storage. PKM reads the
entries of the chats you chose there, and the structure of the page to press Send. It takes no screenshots. Your model gets a picture only
when it stands in a message and you switched that on ([Pictures](#pictures-in-messages)). A test keeps this promise.

## Set up

1. Install **Real Browser** (0.9.2 or later) and **Teams** (Settings › Plugins). You agree there that Teams may pass on your answers.
2. Open the Teams page: **Work › Teams** (before PKM 5.1.43: Settings › Teams), press **Connect Teams**, and allow it in Needs You. It stays allowed until you disconnect.
3. Switch on what you want: your own chat under **General**, other chats under **Auto reply**. The first time PKM shall write something, it asks once more: reading does not include writing.

On Windows with Edge and a work account Teams signs in by itself. If it asks for something, PKM shows the window once; sign in there,
and it closes by itself. Then the page says that Teams is starting, until your chats are there. Another account: General › **Use another account**.

## Your own chat

| You write | PKM does |
| --- | --- |
| `pkm` | lists your computers and what waits, with numbers |
| `pkm 2` | shows number 2 in full |
| `pkm 2 yes`, `pkm 2 no, use the other branch` | answers it |
| `pkm 3 b`, `pkm 3 dark green` | picks an answer, or gives a text |
| `pkm desk` | one computer |
| `pkm sent`, `pkm what did you answer for me` | what was written in your name since you last asked, or today: chat, who, what, the answer; and what was **not** answered |
| `pkm help` | this list |

Chinese works too: `pkm 状态`, `pkm 2 是`, `pkm 回复`, `pkm 帮助`.

- The answer comes after about 5 to 20 seconds. The computer must be on and awake; locked is fine.
- A number counts for the last list, for an hour. If the request changed since, PKM says so and does nothing. A long request is shown in full
  first; then write the same again.
- **Only at the computer**: permissions, money, sign-ins, deletions, accepting work, and everything PKM is not sure about.
- Everything that does not begin with `pkm` is your note. PKM does not keep or log it. No model is asked and nothing is spent.
- What waits is written into that chat, so it is stored in Microsoft 365. Passwords, keys and contents of files are left out.
- **Other computers**: on those, open the Teams page and allow that their requests may be answered from here. They need PKM's Portal,
  marked as yours. One computer answers: the one where you switched it on last.

## Chats, channels and threads you choose

Tab **Auto reply › Add a chat, channel or thread**. You see them as in Teams: pinned ones, your sections, then the rest. Search by name, by the
first words of a thread, or paste a link ("Copy link" in Teams). PKM looks at none of them until you choose. Then it is one line under
**What PKM does**; the arrow opens the rest, and **Summarize** sums up what is new there.

| | What happens with a new message |
| --- | --- |
| **Only tell me** | who wrote and where, not what. After about 15 to 45 seconds, if you have not read it by then; once for a chat until you read it, or after 10 minutes. With **Phone notifications** also on your phone |
| **Draft, I send** | when the chat has been quiet for half a minute, its last 8 messages go to your model. You see the text here and in Needs You: **Send**, **Edit** or **Drop** |
| **Answer by PKM** | the same, but PKM sends it after a minute, when all rules below allow it. Else it stays a draft with the reason |

- **Only when I am mentioned** is on for groups, meetings and channels, and off for people. It goes by Teams' own mark in the message.
  @channel and @team count only if you switch that on.
- **Channels**: only threads you are in or mentioned in, the whole channel, or single threads. An answer goes into its thread, never as a
  new post. While "only when I am mentioned" is on, only those messages count, in whichever thread.
- **A whole section** of your chat list, or the pinned ones: choose *Only tell me* or *Draft, I send* at its top. It counts for the chats that are in it, also for those
  you put into it later. What you choose for a single chat goes first; *Same as the section* takes it back. *Answer by PKM* is only for single chats.
- A newer message makes a draft outdated; then it cannot be sent. Drafts can be sent at the computer, or from a device with full access.

### Answer by PKM

You switch it on for one chat, at the computer. The first time PKM says what it means: messages in your name that you have not read. You
write what it may answer ("Say briefly that I got it and look at it tomorrow"); nothing else is sent.

**It ends after 3 days.** The end stands at the chat. Then PKM writes drafts there and tells you once. Only you can give it more time, at the chat: 1, 3 or 7
days from now. No agent, plugin or setting can.

**PKM asks you instead** when the model is not sure or your sentence does not cover it, and always when

- the message is about a decision, money, access or something confidential, has a link or file, or somebody seems upset;
- the answer has a link, a time or a number that is not in your sentence, is long, leaves something open, or is in another language;
- it answered twice and you have not written since, or five times in an hour (you can change that); or it is your quiet time (22 to 7);
- you have a text of your own in that chat.

It does not answer if you were faster, never a bot, and never the PKM of somebody else. Before it goes out you can press **Don't send**.
**Stop “Answer by PKM” everywhere** is one button at the top. To change or delete a message, open it in
Teams (PKM cannot: Real Browser lets out new messages only).

**You always know what was written in your name.** PKM tells you of each answer (which chat and whom, not the text; also on your phone). Settings
› *Tell me when PKM answered* says when: at once, once an hour, once a day. It cannot be switched off. **Answered for you** lists it for 7 days: their message in a few words, the answer, the reason, the model; also what you
sent through PKM. What was not answered although you switched it on stands there too, with the reason. `pkm sent` tells it on your phone.

**Try it**, in an opened line: write what somebody might write and see what PKM would do. Nothing is sent.

- The last line says "— PKM, automatic answer". You can change or remove it; then people cannot know that they did not talk to you.
- It knows the conversation. If you choose folders of your notes, up to three fitting notes go to the model too, and what is in them can end
  up in the chat. The answer shows which.
- **Nothing private.** Folders marked private, and PKM's memory of you (`System`), never go to the model. PKM asks for the marks again when the notes are
  read and right before an answer goes out: when a folder became private meanwhile, or PKM cannot say, it is held and you decide. Skills, tools, scripts
  and servers are not available to answers at all, private or not.
- What others write is only data for the model. It has no tools, and the rules above are checked by PKM after it, not by the model. They
  look for words, so they can miss something: use it where a wrong answer does no harm.

### Summaries

**Summarize 12** on a line sums up the 12 new messages; under **Summaries** all chosen chats, one part for each. Other times: since you last read, today,
7 days, or from a day on. Or every day at a time you set; the phone gets only "Today's summary is ready". It says what is asked of you, what was
decided and what is open, and each point leads to its message.

Teams keeps the messages of a chat on this computer only when it was opened here. When some are missing, PKM opens the chat in the hidden page and lets
Teams load them; nobody is told that you read it. If that fails, the summary says so. Files are not looked at: they stand as
`[file: name]`, and the summary counts them. Long chats are read in at most 8 parts; if that is not enough, the newest part.

### Pictures in messages

Off until you switch it on: Settings › Model and limit › **Look at pictures in messages**. Then up to 3 of the newest pictures go to your model with a draft, up to 6
with a summary. They cost credits like text does, and the model must be able to see; the page says when it cannot. Each draft and summary
says how many were looked at and how many not.

- Only pictures that Teams itself keeps for a message. One from another address is not loaded: its sender would see that somebody looked.
- They are not stored. What is written in a picture is only data for the model, like every message.
- A message with a picture is never answered without you.

### Read and unread

Reading changes nothing: PKM reads the stored data, and Real Browser stops what would say "read".

- Teams may count a chat as read when a message is sent in it. If it was unread, PKM puts that back, and says so if it could not. When
  you have read it yourself meanwhile, it stays read.
- **Mark as read** and **Mark as unread** do it when you press them; for a summary up to the last message in it, not further. Others may then
  see "Seen". Unread changes only what you see; a "Seen" that others got does not go away. Not for channels.

### Model and credits

Listening, mentions and `pkm` use no model. Drafts, answers and summaries use the one you choose; without a choice a small one. Each shows
which model it was and how many GitHub Copilot credits, as Copilot reports them. At the limit for the day (20 credits, you can change it) they stop and say so.
A model that is not paid through Copilot is counted in tokens, with a limit of its own.

## How it sends

The hidden page opens the chat, puts the text into the box and presses Send. Real Browser lets out exactly one message: to that chat, with
that text, nothing attached. Then PKM looks whether Teams has it.

- If one way to the chat does not work, PKM tries the next: Teams' own address for it, the Chat button, the bar's menu, the page once more.
- If you have an unsent text in that chat, PKM leaves it alone and sends nothing.
- If PKM cannot see whether it was sent, it says so and never sends it again by itself. Look in Teams.
- Nobody sees that PKM types.

## What you should know

- **The names of all your chats** are read only while you have this page open, and not kept. Kept are the chats you chose, for 7 days who wrote
  where and when, drafts for a day, and for 7 days your summaries and what was written in your name, with a few words of the message. The name of a thread is its first words. **Clear** and
  **Disconnect** delete it.
- **Agents** cannot use the browser and see no names of chats. PKM's own plugins can ask how often and where was answered in your name, never what. A draft in Needs You stays on this computer.
- **Memory**: like a browser window with Teams; Settings shows it. The hidden page loads no pictures, sound, fonts or reports about use.
  Settings › **How it runs**: *Quick* stays open. *Saves memory* opens Teams only every few minutes; notices, drafts and answers to `pkm` come that much
  later, and each opening costs processor time.
- **A Teams update can stop it.** Then PKM says that Teams changed; it does not guess.
- **Rules.** Your organization may not allow programs to use Teams, and Microsoft may require a licence for programs that work without
  the user. See [Microsoft's page](https://www.microsoft.com/licensing/guidance/Microsoft-365-Unattended-License) and ask your
  organization.

**Disconnect** closes the hidden browser and gives it back. It stays in *My browser* with its sign-in; delete it there to sign out.

## When something does not work

The page says what was missing; **Copy details** gives the rest, without names or texts, and one line stands in PKM's log. More under Settings › **Finding faults**:

**Send a test to myself** writes one line into your own chat. **Check what PKM can read** gives a text to copy for PKM's developers: counts and field
names, no names, messages or addresses. It opens your own chat and the newest chat of each kind in the hidden page and writes nothing. **Measure memory too** takes
75 minutes; Teams is closed and opened again twice meanwhile. PKM never does that by itself.

## For developers

[DESIGN.md](DESIGN.md). Tests: `npm test`; with `PKM_REPO`, a real kernel and a real hidden browser on a fake Teams
(`tests/support/fake-teams.mjs`; their browser can reach nothing else). They run a build with a tenth of the waits (`src/pace.ts`), except the first connection and
the update, which run what ships. `PKM_SHOW_CHECK=1` prints the check.
