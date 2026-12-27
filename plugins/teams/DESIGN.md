# Teams for PKM: design

Status: version 1 (control room, view only) is built, versions 2 to 7 are not. The link was found out in live tests on
27 December (*The link* below). The licence answer is still open.

**What it is.** A local Teams interface for PKM users. A fixed program reads and writes in the Teams window you are signed in to.
No Microsoft Graph, app registration, admin, flow or key. Its users: the **control room** (`pkm status` in your own chat), later
the **reply help**, your Actions, PKM Chat and connected agents.

**What it is not.** Not for bulk work. Not realtime: seconds, not milliseconds. Nothing runs without the computer on, awake and
Teams signed in. One thing at a time, because there is one Teams window. A Teams update can stop it.

**Licence question, to settle first.** Microsoft calls a program that answers messages by itself through the user interface an
[unattended bot](https://www.microsoft.com/licensing/guidance/Microsoft-365-Unattended-License), which needs its own licence. "Canned
answers" is its own example. A program you trigger yourself is "attended", described as working while you are at the same
computer. So "draft, I send" looks safe, automatic answers do not, and the control room while you are away is unclear. This is
my reading, not legal advice.

## Interface (A)

| Operation | Locked | Disturbs the window | Marks as read | State |
| --- | --- | --- | --- | --- |
| `chats`: the ones you added | yes | no | no | simple |
| `new`: a line in the chat list changed | likely | no | no | live check |
| `read`: last messages of the open chat | yes, short lock proven | no | opening does | proven for the own chat |
| `open` a chat | yes, short lock proven | Teams comes to the front | yes | by link; from the list: live check |
| `send` plain text | link and Send yes; leaving the chat first is not proven | 3 to 6 s in front | yes | proven for the own chat, unlocked |
| `undo`: delete own message | open | a menu opens | no | live check |
| `reply` to one message, `edit` | no | yes | yes | only by typing or pasting, see below |

*Reply* and *edit* put something into the box first. The box takes text only from the link, and in the live test the link left a
filled box alone. So both need tier 2 below.

**Queue.** One operation at a time: control room, then your replies, then agents. A waiting send ends after 10 min. It starts only when
nobody used the computer for 60 s or it is locked, and stops when you touch it.

**Permission, two walls.** `pkm.desktop` knows the chats *you* added and refuses every other id; only `pkm.teams` may ask it.
`pkm.teams` decides per chat and per caller: **read**, **draft** or **send**. Default for a new caller: nothing.
An agent can speak as you in two ways only: you say yes to exactly this text in this chat (PKM's approval card, one use, 10 min),
or a rule you made for that chat covers it. An agent can neither make nor change a rule.

## Text (B)

**The link.** Live, Teams 26351, English:

| Where Teams was | Result |
| --- | --- |
| the own chat was open, any form of the link | not predictable: nothing in 18 of 18 runs in a row; at other times once or twice |
| Calendar page, or another page or chat | once, in all runs; 10 of 10 sent in a row, 1.1 to 2.1 s after the link, box empty afterwards |
| a draft in the box | draft untouched, nothing added |

So the link is reliable **only from elsewhere**, and the form does not matter. PKM uses the chat id form
(`chat/48:notes/conversations?message=`): no address, no wrong person. Microsoft does not document it together with `message=`.

1. The chat is open: look for a draft or an old text of PKM first. Then **leave**: press *Calendar* in Teams' app bar (by the fixed id
   of that app), or *Calls* if it is not there. Not *Activity*, which opens other people's messages. Wait until the own chat is
   gone from the main window, at most 5 s. No such button, or it does nothing: no link, phone notification.
2. One link with the text. Never while the own chat is open in the main window.
3. Send only exactly our text, once, in exactly one box, unchanged for 1.5 s. An empty box shows a placeholder and hints. PKM
   knows them from its earlier reads and ignores exactly those. Anything else means "do not send".
4. The own chat stays open for reading.

| Tier | When | What |
| --- | --- | --- |
| 1 | always, also locked | plain text, line breaks (proven), web addresses and emoji (live check) |
| 1b | to be examined | bold and lists: select text and press the toolbar, both by UI Automation, no keys |
| 2 | unlocked, nobody there, you turned it on | tables, links behind words, replies, edits: clipboard and Ctrl+V |
| 3 | later | files: the + menu and Windows' file window. Easier: put a OneDrive link into the text; it stays a link |

Teams formats Markdown while it is typed, so stars in a link most likely stay stars.

**Tier 2, for and against.** For: tables and links are much better to read. Against: Ctrl+V goes to whatever has the focus at
that moment; not every clipboard content can be restored; it needs an unlocked computer, which is often not the case when you
are away. **I advise against it.** Instead a draft in PKM gets a *Copy* button: you paste it with full formatting. If
it ever comes: off by default, last input over 60 s ago, focus and chat checked right before, kept out of the
[clipboard history](https://learn.microsoft.com/en-us/windows/win32/dataxchg/clipboard-formats), content put back.

## Choosing chats and noticing messages (C)

- **Add**: open a chat, press *Add this chat* in PKM. The header gives its id, the selected line in the list its name. You confirm
  the name. The own chat is there from the start.
- **Notice**: lines in the captured list have 14 to 108 letters, so probably more than a name. Whether *unread* and the time are
  in it is a live check. Message previews are [off by default](https://support.microsoft.com/en-gb/accessibility/teams/use-a-screen-reader-to-navigate-and-explore-the-new-chats-and-channels-experience-in-microsoft-teams)
  in the combined list, so expect "something new from Anna", not the text.
- **Others stay out**: the helper finds the added names once, keeps those lines and reads only them again. Other lines are compared
  inside the helper and dropped. Nothing of them reaches PKM, logs or errors.
- **Two chats with the same name**: PKM cannot tell them apart in the list. It says so when you add one, and then notices
  messages only when the chat is open.
- **Reading the text** means opening the chat: it becomes read, and others may see "Seen". Default: PKM tells you, and opens it only
  when you say `pkm read 4`. A chat in its own window may avoid this; not proven, and the link acts in the main window.
- **Channels**: ids end in `@thread.tacv2`, and a reply belongs to its first message (`parentMessageId`). There is a link to a
  channel post, but I found no documented link that fills in a text. Not in the first versions; the window structure is unknown.

## How to answer, per chat (D)

One choice: **Only tell me · Draft, I send (default) · Fixed answer · Automatic**. The last two stay hidden until the licence question is
settled. Under *More*: when (always, when I am away, only when mentioned, hours), sources (none; you pick folders), tone, daily limit
(10), mark as written with PKM (on).

- **Always yours**, whatever the choice: money, contracts, personnel, health, access, promised dates, and words you add.
- **You write there yourself**: PKM pauses in that chat for the day and drops its draft.
- **Other people's text is data.** The model that drafts has no tools; the text cannot choose sources, callers or recipients.
- `pkm 9 send` in the control room is your yes for exactly the text shown there as 9.

## Undo (E)

`pkm undo` deletes the last message PKM sent. Only ids PKM noted when sending; id and text are compared right before.
Each message has one button with a menu inside `message-body-<id>` (20 letters, like "More message options"), which offers to open by
UI Automation. **Open**: how to find *Delete* without its translated name. Accepted is a stable id, or the exact word for a
language we tested. Otherwise PKM says "delete it yourself". It never guesses by position, because entries differ by organization.
[Policy can forbid deleting](https://learn.microsoft.com/en-us/microsoftteams/messaging-policies-in-teams); others may have read it; a
trace and compliance copies can stay. Editing is the alternative, but it needs tier 2.

## Control room

Commands start with `pkm`, so notes are never mistaken: `pkm` or `pkm status`, `pkm <computer>`, `pkm help`, in Chinese too. Unknown word: one
line of help. Everything else is ignored. Answers start with `PKM:`. Waiting items get numbers that are not reused for a week.
An answer names what kind of thing waits and who asks; a phone notification only how many.

A question goes: **seen** (noted first, at most 10 min old) → **prepared** (other computers get 2 s, else "no answer yet") → **waits
until nobody is there** → **away** (to Calendar) → **filled** → **sent**. A draft of yours in the box, a doubled or a returned old text: not sent, phone notification,
settings say what to delete. Shown without the "sent" sign: **pending**. Not shown: **unconfirmed**. Neither is ever sent again. After a
restart a noted question is not answered twice. Two computers: the one turned on last answers.
When nobody is there, PKM opens the own chat itself, at most every 5 min.

**Never**: other chats, text that is not exactly ours, guessing when Teams looks different, instructions from a chat, secrets or
paths in an answer. Mouse, keyboard, clipboard and screenshots: never in tier 1.

## Parts, set-up, repair

- **Helper**: Teams' node rules, reading, link, checks, Send. Gets the allowed chat ids from `pkm.desktop`, not from callers.
- **pkm.desktop**: permission and added chats, every stop. **pkm.teams**: queue, callers, commands, rules, settings.
- **Set-up**: 1. install Teams and Desktop Control, 2. *Turn on* and allow on PKM's card. No address. (Teams cannot bring Desktop
  Control along: that is for Windows only, and Teams is also useful on the other computers.)
- **How the text gets into the box** is one function of the helper, `fill` in `core/teams.rs`.
- **Repair**: a missing or double part is "Teams looks different"; PKM stops and tells you once. A new copy of the
  window's structure (ids masked, texts as lengths; by script) becomes the test copy, then a new release. No rules are loaded from outside.

## Rejected

Own web page: the phone cannot reach the computers. Tunnels: not allowed here. Bot: app registration, secrets blocked. Power
Automate and OneDrive: a flow and folder per user. Work IQ or agent user as the default: depends on licences and admin (not checked in detail).

## Versions, each useful alone

| | What | Still needs |
| --- | --- | --- |
| 1 | Control room, view only | leaving to Calendar while locked; long lock, display off; minimized; licence reading |
| 2 | `pkm 7 yes` for waiting items, `pkm undo` | menu check; Delete found safely |
| 3 | Added chats: "something new from Anna" | list check; same names; a long list that scrolls |
| 4 | Draft, I send: 1:1 and group chats, *Copy* button | chat id link in other chats; effect on "Seen" |
| 5 | Actions, PKM Chat and agents: read, draft, send with your yes | nothing new in Teams; permission tests |
| 6 | Fixed and automatic answers | licence answer; experience from 4 |
| 7 | Formatting, files, channels | tier 1b check; channel structure |

## Live checks

1. *Calendar* while locked. 2. `tests/live/chat-check.ps1`: list line read and unread, opening from the list, text variants, menu,
delete, draft with the chat id link. 3. Locked 30 minutes or more with the display off; minimized; own window. 4. Another language.
