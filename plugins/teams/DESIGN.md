# Teams for PKM: design

Status: built for 0.5.0, writing and everything after it only against a fake Teams. Teams' data was seen on one real account by the check of 0.4.0;
marks with (?) are still guesses that the next check answers.

**What it is.** Teams on the web in a hidden browser that PKM owns (Real Browser, `pkm.realbrowser.app`), signed in as the user. A
fixed program, no agent, no Microsoft Graph, app registration or admin. It works while the user works: their Teams window, mouse,
keyboard, focus and clipboard are never used. This is a hard requirement, and why the way of 0.3.x (the user's own window through
Desktop Control) was given up.

**Method: read, never look.** Teams' stored data (IndexedDB) and the page's structure (ids, `data-tid`, roles). No screenshots anywhere in this
plugin; `pkm.realbrowser.app` has no way to take a picture of the page. A model sees a picture only when it stands in a message ("Pictures"). `tests/answers.test.mjs` keeps it.

**What it is not.** Not for bulk work. Nothing runs without the computer on, awake and signed in. A Teams update can stop it.

**Open: licence.** Microsoft calls a program that answers by itself through the user interface an
[unattended bot](https://www.microsoft.com/licensing/guidance/Microsoft-365-Unattended-License), which needs its own licence. Listening by
itself may count too; "Answer by PKM" is that case, so the note is in its confirmation. The hidden browser does not change that question. The note stays visible before connecting.

## Who owns what

| Part | Does |
| --- | --- |
| Real Browser, `src/apps.ts` | asks the user once; owns the browser, profile and sign-in; opens only Teams and Microsoft's sign-in pages; runs the plugin's reads in a world of their own; refuses results with a token in them; keeps agents out |
| `pkm.teams`, `src/service.ts` | connects, notices sign-outs, shows the account |
| `pkm.teams`, `src/listen.ts` | the chosen chats, what is new, who is told |
| `pkm.teams`, `src/draft.ts`, `src/rules.ts` | drafts and automatic answers; what may go out without the user |
| `pkm.teams`, `src/pictures.ts` | pictures of messages, for the model |
| `pkm.teams`, `src/summary.ts`, `src/model.ts`, `src/notes.ts` | summaries; the one way to a model, tokens; chosen notes |
| `pkm.teams`, `src/own.ts`, `status.ts`, `requests.ts`, `text.ts` | the own chat |
| `pkm.teams`, `src/write.ts` | sends one message, marks one chat, and proves it |
| `pkm.teams`, `src/read.ts`, `page.ts`, `check.ts` | what runs in the page |
| Real Browser, `gate.ts`, `lean.ts` | what leaves the page; what it does not load |

Real Browser names the sites itself. A plugin says `teams`, never an address, so the permission cannot grow by a plugin's update.

## Connection

| What is | What PKM does |
| --- | --- |
| the user presses Connect | card in Needs You; a yes makes the browser (Edge first: it signs in with the Windows work account) and opens it hidden |
| hidden, sign-in page for less than 15 s | waits: single sign-on passes by itself |
| hidden, sign-in page stays, just connecting | shows the window, once; hides it after 8 s in Teams |
| signed in, no chat stored yet | `starting`, with `signedIn` and the account, until the first real chat is there (Teams' own entries, `48:…`, come earlier and do not count) |
| the same later (signed out) | says so on the page, with a button. No window from nowhere |
| signed in with a window, sign-in page again without | says so and stops: the hidden way does not work there |
| Teams without chats for 3 min | says so, with a button for the window; the check still works |
| the user opens the browser as a window | the hidden one makes room (one process per profile) and comes back when they close it |
| the browser goes away | again after 5 s, 30 s, then every 5 min |
| PKM restarts | goes on; nothing is asked again |

## Memory

The 2.5 GB of the first check were a sum of working sets. An empty Edge here: 1,757 MB as such a sum, 326 MB private. So PKM counts
private memory (Windows: the counters Task Manager shows). Measured on Linux with Edge 159 and a heavy test page:

| Step | Effect |
| --- | --- |
| no pages for Edge's own extensions | 17 → 10 processes, about 50 MB less |
| minimized: the page counts as hidden | animations stop, 9.5 % → 0 % of a core; timers and storage go on |
| frozen | 0 %, but new messages stop coming in; not used |
| process limit, low-end mode, no GPU, no extensions at all, V8 for size | no difference worth it, or less security |
| garbage collection three minutes after the start | 10 to 15 MB on the test page (?) |

**Limit.** What the page needs is measured ten minutes after each start. Over 1.4 times of that (at least 1.5 GB, at most 3 GB) for three
minutes: one restart, at most once in 6 hours. Over it again within that time: closed, with a message and a button. No loop.

**Not loaded** (Real Browser, `lean.ts`): pictures, sound, fonts, reports about use; for the page and its workers. A heavy test page (80
pictures of 0.8 MB, a font, a sound, reports twice a second), minimized, Chromium on Linux, 40 s after it was ready:

| | private memory | its page | processor until then | processor then | loaded |
| --- | --- | --- | --- | --- | --- |
| everything | 236 MB | 76 MB | 1.6 s | 3.0 % | 49 MB |
| without | 230 MB | 67 MB | 1.2 s | 2.1 % | 0 MB |

So it saves traffic and processor time, little memory: a page nobody sees does not unpack its pictures. On the real Teams (?). Styles
stay: the list is measured with them. Calls and meetings: not cut out, because their files are not known; nothing here stands in the way of a
page for calls later.

**Two ways to run.** Quick stays open. Saves memory: open, wait until Teams has fetched what is new (20 s after its page is quiet), look, leave
an empty page; it stays open while something is under way or the user needs it (90 s). "Measure memory too" compares them, only when the user starts it: ten minutes with
everything, a minute with an empty page, then an hour as usual.

## Not seen by others

Teams opens the last chat when it starts. Three walls: the page is hidden before Teams is in it, and an app does not take messages on a
hidden page for read (?); the request that sets the read mark (`…/properties?name=consumptionhorizon`, known from two open-source
clients) is answered in the browser and never sent, from the page and all its workers; and PKM leaves the chat for the page *Calls*, or
*Calendar*. There is no documented address for these pages, so it presses their button in the page. The check counts the stopped marks.

## The chats

From `conversation-manager` › `conversations`, never by opening one. Names: Teams' title; the topic; team › channel; for people without
a title the last sender, the people Teams knows, or the line in the list (?). Everything is found by pattern (`conversations-3` too). When
the database, the store or the records are not as known for three minutes, PKM says "Teams changed" and stops.

**Channels.** Replies carry the id of their first post (`parentMessageId`, else the chain's id) (?). A chosen thread is an entry of its own,
`<channel>;messageid=<first post>`, as Teams names it when one replies.

**Mentions.** `properties.mentions` with the user's id, or of kind channel/team/everyone (?). If they cannot be read for three minutes, PKM
tells rather once too often.

**Listening.** One read of the chosen records every 15 s. New is: a later time than the last one, not one's own, not read by the user, still
so 12 s later. No text is taken out of the page.

Teams may not store messages of chats nobody opened here (?). Then only the newest one is known (it is in the list), and a mention before it is missed.

**Who gets what.**

| | all chats | chosen chats | who wrote where |
| --- | --- | --- | --- |
| the user's page, open, on this computer | yes | yes | yes, 7 days |
| kept on disk | no | id, name, kind, settings; of a thread its first words | sender, chat, time; 7 days |
| phone | no | no | sender and chat, if Phone notifications may |
| other plugins, agents, logs | no | no | only "something is new" and a number |

## The check

Only in test versions. Counts, field names, kinds of values: a value is never shown, a field's name only when at least 5 % of the records
have it, words only from a fixed list; `localStorage` is not opened; the finished text is looked at again and not shown when a line
looks like an address, an id, a long number or a name in another script.

## Writing

**The way to a chat.** On the user's account the first version found no Chat button: where chats and channels are one list, Teams' app Chat has another id
(`3b64df9d-…` instead of `86fcd49b-…`; several open-source programs name both). The hidden page was also only 780 × 493, where Teams moves buttons into a
menu; it is 1600 × 1200 now. `Writer.open` tries, the way that worked last first:

1. `address`: Teams' own route inside the open page, `location.hash = "#/l/chat/<id>/conversations"` (`channel`, `message` alike). Nothing is loaded again. Measured by
   others in hidden pages; never without the `#`: that page starts the installed Teams, and Real Browser stops it.
2. `button`: Chat in the left bar, by either id; then the chat's line, then the address again.
3. `label`: by its name in the bar, in 20 languages. 4. `more`: the bar's own menu.
5. `reload`: the whole page at that address. Takes as long as a start.

Whose chat is open is read from the ids in its header and at the Send button (`data-track-thread-id`). Without any id only the address counts, and Real
Browser compares the recipient of the message in any case.

**Messages that are not stored.** Teams keeps those of chats that were opened here (?). `load` compares the last message in the list with what is stored, opens the
chat, and goes up until the time or number that is needed. What cannot be had is `missing`: then no "nothing new". (The check of 0.5.0-beta.2 said "1 of the 20
newest chats has messages stored"; it had looked at 400 of 11,204 records.)

A permission of its own (`ask.write`), not part of the reading one. `write.ts`: open the chat, find exactly one box and one Send
button, compare what is in the box, let Real Browser type (`Input.insertText`), compare again, press, then look for the message in Teams' data. Any
part missing or twice: "Teams changed". Real Browser's gate lets out one message with exactly that text to exactly that chat or thread; typing and
synced drafts are answered in the browser. Not certain means `unknown`, and nothing is ever sent again by itself.

**Read marks.** All are stopped, "unread" too, except one that was announced (`mark.start`: chat, kind, message), once. It is made with Teams' own menu at
the chat's line, found by the entries' ids (?). For "read" the number is put back to the message the user saw, because Teams takes the newest. After
sending, a mark at or after our own message is ours and is put back; one before it is the user's. Since the hidden page believes its own marks, PKM
corrects what it reads there until the mark changes again.

## Answers

One draft for each place, when it is quiet for 30 s. "Answer by PKM" = the same draft with a clock. `decide` is the one place where this is decided, also for "Try it". The order matters: (1) `asks`: stopped, no instruction, quiet
hours, count, two in a row, words in the messages; (2) the model: `{do, text, why}`; (3) `mayNotSend`: fixed rules on its text; (4) after the wait everything again,
and nothing newer. Each step can only turn "send" into "ask". Messages are quoted JSON in the user's part of the prompt; the instruction is in the
system part. The gate would stop anything but plain text to that chat, whatever happens before it.

The word rules are a net with holes, in two languages. What limits the damage is the instruction, one chat, five an hour, two in a row, and the sign.

## The fixed rule

Set by the user, not to be changed: he is always told of an automatic answer, and every permission for one has an end that only his click moves.

- **Told.** `tell` is `now`, `hour` or `day`; anything else is refused at the call and lifted when it is stored (`draft.ts`, `all`), at every start. The answer
  and "still to be told" are one commit, so an end of PKM in between loses nothing. `day` needs no daily summary: 24 hours at the latest.
- **End.** `term: {from, until}` at the chat, 3 days, at most 7. `lasts` (`rules.ts`) is the one place that decides, from the clock, each time: no end, a longer
  one than can be given, or a clock before `from` is no permission. It is asked for the decision, when the wait is over, and once more right before Send is
  pressed (`Writer.send`, `may`), because opening a chat takes a while. Over: `howOf` says `draft` and `ended`; nothing has to be swept.
- **Old ones** got 3 days once. That this happened is stored apart (`terms`): an old record that comes back later gets nothing.
- **Only the user**: `extend`, `listen`, `begin`, `section`, `auto`, `noted` take calls from PKM's own window on this computer only. `until` is no parameter of any of them.

`tests/limits.test.mjs` tries to get around each of these.

## Sections

A rule belongs to a section of Teams' list (`folders`), not to its chats. Each look compares the section's ids with what is known; when they differ, all chats are read once and
the rules put on them (`Listener.follow`). `tell` or `draft` only. A chat's own choice, also "off", goes first; in two sections the first one in Teams' order counts.

## Pictures

Teams keeps a picture under an id (`…/objects/<id>/views/…`, in the message's text). Real Browser (`picture.start`) lets in exactly this one, from Teams' hosts, and gives its
bytes in a memory blob; the page itself still loads none. First by the address in the message, with the page's cookies; when that is refused, the chat is opened, so that Teams asks with its
own key (?). No key is ever read. PNG and JPEG up to 6 MB. Which of the two ways the real Teams needs is not known yet.

## Summaries

Messages are numbered; the model gives points with numbers; PKM makes name, time and link of them. A number that does not exist drops the point.
12,000 characters a part, 8 parts, then one call that joins them.

## The page

Tabs; each is a function that says what should be there, and `dom.js` changes only what is different. No background update moves the focus or the scroll position, no
status changes for a look, lists keep their order under the pointer. `teams.changed` is published only when the page would show something else. The names of all
chats stay in the page's memory until ten minutes after it was left, and nowhere else. While Teams is away nothing disappears; what is asked for waits and is done then.

## What is no text

Pictures, files, cards, recordings stand in the text as `[picture]`, `[file: name]` …, and as `parts` with their kind and Teams' id. A message with one is never answered
without the user.

## Next

1. After the user's check: the guesses above.
2. Desktop Control loses `teams.*` and its helper mode, on top of 0.6.0, after this is stable.

## Rejected

- The user's own Teams window: takes the front, needs an idle computer, link unreliable.
- Bot, Graph, Power Automate: secrets, app registration or licences the company does not allow or that take set-up.
- A general "run a script in a browser" permission: too broad; one site and one plugin is enough.
