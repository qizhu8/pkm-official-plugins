# Teams for PKM: design

Status: connection, chat list and "only tell me" are built (0.5.0). Teams' data was seen on one real account by the check of 0.4.0;
marks with (?) are still guesses that the next check answers.

**What it is.** Teams on the web in a hidden browser that PKM owns (Real Browser, `pkm.realbrowser.app`), signed in as the user. A
fixed program, no agent, no Microsoft Graph, app registration or admin. It works while the user works: their Teams window, mouse,
keyboard, focus and clipboard are never used. This is a hard requirement, and why the way of 0.3.x (the user's own window through
Desktop Control) was given up.

**What it is not.** Not for bulk work. Nothing runs without the computer on, awake and signed in. A Teams update can stop it.

**Open: licence.** Microsoft calls a program that answers by itself through the user interface an
[unattended bot](https://www.microsoft.com/licensing/guidance/Microsoft-365-Unattended-License), which needs its own licence. Listening by
itself may count too. The hidden browser does not change that question. The note stays visible before connecting.

## Who owns what

| Part | Does |
| --- | --- |
| Real Browser, `src/apps.ts` | asks the user once; owns the browser, profile and sign-in; opens only Teams and Microsoft's sign-in pages; runs the plugin's reads in a world of their own; refuses results with a token in them; keeps agents out |
| `pkm.teams`, `src/service.ts` | connects, notices sign-outs, shows the account |
| `pkm.teams`, `src/listen.ts` | the chosen chats, what is new, who is told |
| `pkm.teams`, `src/read.ts`, `src/check.ts` | what runs in the page |

Real Browser names the sites itself. A plugin says `teams`, never an address, so the permission cannot grow by a plugin's update.

## Connection

| What is | What PKM does |
| --- | --- |
| the user presses Connect | card in Needs You; a yes makes the browser (Edge first: it signs in with the Windows work account) and opens it hidden |
| hidden, sign-in page for less than 15 s | waits: single sign-on passes by itself |
| hidden, sign-in page stays, just connecting | shows the window, once; hides it after 8 s in Teams |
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

**If it stays above 1 GB** (?): open Teams only every few minutes, look, and leave an empty page. The check measures what that saves
and what coming back costs. Then this is a setting of `rest` and `open`, nothing new.

## Not seen by others

Teams opens the last chat when it starts. Three walls: the page is hidden before Teams is in it, and an app does not take messages on a
hidden page for read (?); the request that sets the read mark (`…/properties?name=consumptionhorizon`, known from two open-source
clients) is answered in the browser and never sent, from the page and all its workers; and PKM leaves the chat for the page *Calls*, or
*Calendar*. There is no documented address for these pages, so it presses their button in the page. The check counts the stopped marks.

## The chats

From `conversation-manager` › `conversations`, never by opening one. Names: Teams' title; the topic; team › channel; for people without
a title the last sender, the people Teams knows, or the line in the list (?). Everything is found by pattern (`conversations-3` too). When
the database, the store or the records are not as known for three minutes, PKM says "Teams changed" and stops.

**Listening.** One read of the chosen records every 15 s. New is: a later time than the last one, not one's own, not read by the user, still
so 12 s later. No text is taken out of the page.

**Who gets what.**

| | all chats | chosen chats | who wrote where |
| --- | --- | --- | --- |
| the user's page, open, on this computer | yes | yes | yes, 7 days |
| kept on disk | no | id, name, kind | sender, chat, time; 7 days |
| phone | no | no | sender and chat, if Phone notifications may |
| other plugins, agents, logs | no | no | only "something is new" and a number |

## The check

Only in test versions. Counts, field names, kinds of values: a value is never shown, a field's name only when at least 5 % of the records
have it, words only from a fixed list; `localStorage` is not opened; the finished text is looked at again and not shown when a line
looks like an address, an id, a long number or a name in another script.

## Next

1. The own chat (`pkm status`), then drafts that the user sends. Commands and status text of 0.3.x are in the history (`bfd1a44`).
2. Desktop Control 0.6.0 loses `teams.*` and its helper mode.

An agent will never speak as the user without their yes for that text, or a rule they made for that chat.

## Rejected

- The user's own Teams window: takes the front, needs an idle computer, link unreliable.
- Bot, Graph, Power Automate: secrets, app registration or licences the company does not allow or that take set-up.
- A general "run a script in a browser" permission: too broad; one site and one plugin is enough.
