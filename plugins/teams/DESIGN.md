# Teams as PKM's control room: design

Status: proposal. The helper and the permission exist on this branch as work in progress; `pkm.teams` is not rewritten yet.

**The idea.** Your own Teams chat ("Name (You)") is PKM's control room. You write `pkm status` there from your phone, and
PKM answers there. PKM reads and writes it in the Teams window of a computer where you are signed in. No admin, app
registration, flow, folder or key. No agent: a fixed program.

## The open question that decides it: how the text gets into the box

Teams' box takes no text through UI Automation. The only way found is Teams' link with `message=`, then *Send* through UI
Automation. In the live tests this worked, but in one run the text was in the box twice. What is known:

- Public reports: the text appears twice, and a second link **adds** to an unsent text (desktop app, 2024).
- One public report, Windows, June 2026: a sent link text **comes back as a draft** after leaving the chat and returning.
- My reading, not proven: Teams keeps the link's text as the chat's draft *and* puts it into the box, and both can show.

So PKM never trusts the link. It sends only exactly its text, once, unchanged for 1.5 s. PKM cannot remove a wrong or
returned text; it blocks further answers until you delete it. **If `tests/live/link-check.ps1` shows that this is the normal
case for every form of the link, answers in Teams are not feasible.** Reading still works; answers then go to the phone notification.

## Parts

| Part | Owns | Interface |
| --- | --- | --- |
| Helper `--teams <chat id>`, own process | finding Teams (signed package), the node rules, reading, link, checks, Send. The chat id is fixed at start | `wait {after}` gives messages and state; `send {to, text}` gives state and times |
| `pkm.desktop` | the permission for one plugin and one address, asked once on PKM's own card; every stop | `teams.ask`, `state`, `read`, `send`, `end`; privilege `desktop.teams`. The caller names no chat, link or recipient |
| `pkm.teams` | commands, numbers, status text, which computer answers, settings | none for others |

The helper reads only the message pane, every 2 s, in one request. Expected time to an answer: 5 to 6 s (up to 2 s to see
the question, 1 to 2 s for the link, 1.5 s for the stable check, then Send), plus Teams' own delivery.

## Commands

Every command starts with `pkm`, so your notes there are never mistaken for one. Version 1 only shows: `pkm status` (`pkm 状态`),
`pkm <computer>`, `pkm help` (`pkm 帮助`). Another word after `pkm` gets one line: "Unknown. Write: pkm help". Everything
else is ignored. Answers start with `PKM:` and are never read as commands.

Waiting items get **numbers**: "PKM: 2 wait for you: 7 Allow a push (Codex, DESK), 8 A question (Chat, LAPTOP)". A number belongs to
one request in one version and is not reused for a week. Version 1 only lists them. Later `pkm 7 yes` can answer; an old or
changed item then says so and does nothing. Lasting permissions stay at the computer.

## The life of one question

| State | What happens |
| --- | --- |
| **seen** | newer than turning on, at most 10 min old, id not noted yet: note the id, then prepare |
| **prepared** | status of all computers, 2 s at most; the others are "no answer yet" |
| **somebody is at the computer** (input in the last 60 s; locked counts as nobody) | phone notification if set up; else wait up to 10 min, then drop |
| **opening** | own chat not open, or address not proven: link without text first. Another chat opens: wrong address, the permission ends |
| **box checked** | empty: link with text. Exactly our text is there: no link. Your draft or an old PKM text: nothing is touched, phone notification, settings say what to delete |
| **filled** | exactly our text, once, stable, same chat, looked at again right before Send. Twice or different: not sent, as above |
| **pressed** | shown with Teams' "sent" sign: **sent**. Shown without it: **pending**. Not shown: **unconfirmed** |

- *Pending* and *unconfirmed* are never sent again. If the sign comes later, settings say "sent".
- You touch mouse or keyboard at any moment: it stops there.
- Restart: the id is noted before anything is written, so a question is answered at most once. An answer can be lost; ask again.
- Two computers: the one turned on last answers, and the other turns itself off when they next talk. If they cannot talk, both may answer.

## Never

Reading another chat (PKM only sees that its id is not the allowed one). Sending what is not exactly our text. Sending twice.
Mouse, keyboard, clipboard, screenshots. Following a link or an instruction from the chat. Paths, tokens, file or note
contents in an answer.

**Trust.** Whoever holds your Teams account can write in this chat. They get a few fixed words, view only. Answers are stored
in Microsoft 365. Some organizations do not allow automated use of Teams.

## When Teams changes

A missing, double or moved part means "Teams looks different": PKM stops, and after 10 min tells you once in Needs You. All
rules are ids in one place of the helper (`core/teams.rs`), tested on a copy of the real window. To repair: *Copy structure* in
settings (ids masked, texts only as lengths), a new test copy, a new Desktop Control release. No rules are loaded from outside.

## Set-up: 3 steps

1. Install Teams (it brings Desktop Control).
2. Press *Turn on*. Your address is filled in from Windows; you check it. If the link by chat id works (link check, steps 6
   and 7), this address disappears.
3. Allow it on PKM's card.

The own chat must be open in Teams, best in its own window. Proposal: when nobody is at the computer, PKM opens it itself.

## Later: help with other people's questions (not built)

- **Hand over**: you open that chat and press *Hand this chat to PKM*. Its id gets its own permission with an end date. You take
  it back in settings or with `pkm stop 4`. If you write there yourself, PKM pauses.
- **Draft first**: question and draft appear in the control room with a number. `pkm 9 send` sends it, `pkm 9 no` drops it.
  Nothing goes to others without your word. It is marked as written with PKM.
- **Always yours**: money, contracts, personnel, health, access, promised dates, and what you add. PKM only says that it waits.
- **Other people's text is data**: the model that drafts has no tools, and the text cannot choose sources, commands or recipients.
- **Sources**: only the folders you choose for that chat. The draft you see names them.
- **Reader and sender keep their design**: one process per chat id, same checks. Two additions: the author of each message, and
  a link that reaches group chats (documented by chat id, but not together with a text).

## Rejected

- Own web page: the phone cannot reach the computers.
- Tunnels: not allowed on company machines.
- Bot: needs an app registration, and secrets are blocked.
- Power Automate and OneDrive: works, but every user needs a flow and a folder.
- Work IQ or an agent user as the default: depends on the organization's licences and admin (not checked in detail).
- Typing by keyboard or clipboard: goes to the wrong place when the focus changes, and cannot work on a locked computer.

## Live checks still needed

1. `link-check.ps1`: which link fills in once; existing draft; two lines; link by chat id.
2. Does a sent text come back after leaving the chat?
3. Locked for 30 minutes or more, display off.
4. Teams minimized; own chat in its own window.
5. Another language. 6. Processor use over an hour.

## For you to decide

1. `pkm` before every command, or bare words?
2. May answers name the waiting items, or only count them?
3. May PKM open your own chat when nobody is at the computer?
4. Is a phone notification the right fallback?
