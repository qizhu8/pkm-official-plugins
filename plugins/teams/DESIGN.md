# Teams for PKM: design

Status: the connection and the check are built (0.4.0-beta.1). Everything under *Next* waits for the check's result on a real
account. What is said about Teams' own data comes from two open-source projects and is not verified yet.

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
| `pkm.teams`, `src/check.ts` | the reads |

Real Browser names the sites itself. A plugin says `teams`, never an address, so the permission cannot grow by a plugin's update.

## Connection

| What is | What PKM does |
| --- | --- |
| the user presses Connect | card in Needs You; a yes makes the browser (Edge first: it signs in with the Windows work account) and opens it hidden |
| hidden, sign-in page for less than 15 s | waits: single sign-on passes by itself |
| hidden, sign-in page stays, just connecting | shows the window, once; hides it after 8 s in Teams |
| the same later (signed out) | says so on the page, with a button. No window from nowhere |
| signed in with a window, sign-in page again without | says so and stops: the hidden way does not work there |
| Teams without chats for 90 s | says so, with a button for the window; the check still works |
| the user opens the browser as a window | the hidden one makes room (one process per profile) and comes back when they close it |
| the browser goes away | again after 5 s, 30 s, then every 5 min |
| PKM restarts | goes on; nothing is asked again |

## The check

Counts, field names, kinds of values. The rules that keep private things out:

1. A value is never shown, only its kind. Words are shown only from a fixed list (`WORDS`).
2. A field's name is shown only when it looks like one and at least 5 % of the records have it. Where keys are data (ids beside words,
   very many keys, none common), only common or listed ones are named and the rest is counted.
3. The page's `localStorage` (sign-in tokens) is not opened.
4. The finished text is looked at again outside the page. Anything like an address, id, long number or non-Latin text stops it.

It answers: does a hidden start sign in by itself, and how fast; memory and processor time; can the list be made from the stored
data (title, kind, last message, read mark, language copies); do list lines carry the chat id; are new messages of unopened chats
stored.

## Next, after the check

1. **The list**: read only while the settings page is open, shown only there, never logged or given to anybody. Name, kind, last activity,
   search. A switch per chat, all off. Stored: id and name of the chosen ones.
2. **Only tell me**: a new message in a chosen chat becomes a PKM notice, with Bark if set up: who and in which chat, no text. From
   the stored data, without opening the chat, so nothing is marked as read. If only the preview is stored, that is what PKM has.
3. **The own chat** (`pkm status`) again, then drafts that the user sends. Commands and status text of 0.3.x are in the history, not in
   the code.
4. Desktop Control 0.6.0 loses `teams.*` and its helper mode, together with the first stable 0.4.0.

An agent will never speak as the user without their yes for that text, or a rule they made for that chat.

## Rejected

- The user's own Teams window: takes the front, needs an idle computer, link unreliable.
- Bot, Graph, Power Automate: secrets, app registration or licences the company does not allow or that take set-up.
- A general "run a script in a browser" permission: too broad; one site and one plugin is enough.
