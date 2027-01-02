# Desktop Control (`pkm.desktop`, Preview)

PKM Chat uses your Windows computer's screens, mouse and keyboard to do a task while you watch, after you allowed this
task. Optional; Windows 10/11 (64-bit). Design: Phase 1 of "Skydive for PKM" (2026-12-22).

**You drive, PKM assists.** You see what it does and what comes next, you are called at once when it needs you, you take over at any
time, and without your answer nothing is sent, paid or deleted.

**A real job** (a person's own, in a web tool, 2026-12): 43 files uploaded, each with its own values, without an error; about 3 seconds
a row; no model and no credits for the repeated rows; a row that was different stopped by itself and asked. Done step by step with
the mouse, one of them had taken almost 2 minutes.

## What you see

1. In PKM Chat you ask for something on your computer ("reply to Anna's invoice mail with the total"). The agent calls
   `desktop_task`; a card appears under its reply and **the same question on your screen**: *Let PKM do this on your
   computer?* with the whole task, who asks (*Asked by the Chat “Invoices”*, *Asked by Linux (A6000-CG2)*), the apps, the
   screen, the model that sees the screen, and when PKM asks you again. *Allow* · *Don't allow*. Your click (on the screen or
   on the card) is the consent; nothing happens before it, and it is the **only question** before the task starts.
2. While it works, a purple frame marks the screen it works on, the **task list** says how to stop at once (*Press Esc twice
   to stop*) and what it does, and **PKM's pointer** (a purple arrow with "PKM") goes ahead to where it clicks or types. The
   real mouse goes there too; mouse and keyboard focus are shared, so you cannot work beside it.
3. **Move the mouse and PKM waits; leave it alone and PKM goes on. Esc twice stops.** (See *When you use the computer*.) Pause on
   the task list or Ctrl+Alt+P pauses it until you click Resume. Locking the PC pauses it; so does 10 minutes without you
   touching the computer.
4. **Reviews**: send, post, submit, pay, delete, install, security settings, starting a program that is not one of the ordinary
   installed ones, and any sensitive click the agent's stated intent does not explain wait for your click. No answer = not done.
5. **Never**: password fields, Windows sign-in / UAC / credential prompts and the lock screen are yours: a card says what to
   do (see *When it needs you*). Admin windows and apps on your block list are left alone: PKM works in another window.
   A **console inside a program** (Python, macros, a terminal pane) gets nothing typed into it before you allow it for this task and this program: what is typed there runs, and can do all you can. No answer is No.
6. When it ends, one line on the screen and the card in PKM Chat say what came of it. The card also shows the steps in words
   ("click Send", "type 29 characters", never what was typed) and what the task used. What the model was shown stays on this computer for three days (below).

## A task, or an agent without one

| | A task (`desktop_task`, `tasks.start`, a v2 session with a `goal`) | An agent that works step by step with you (a v2 session without a goal) |
|---|---|---|
| The card asks | *Let PKM do this on your computer?* No time to choose | *Let … use this computer until 07:00?* with the time |
| It ends | when the task is done, failed or stopped | at that time; two minutes before, a card offers more time with one click |
| Limits | 30 minutes of work (waiting for you does not count), 20 credits, 40 pictures, 200,000 tokens, 60 steps; all in Settings | the time |

At a limit PKM stops acting and asks: *Not finished yet. Done: …. Still to do: ….* with *Keep going* (the same amount again)
and *Stop*. Without an answer it ends with that summary. It never goes on without your click.

A permission is for one task. If the same Chat, machine or agent asks, the card offers *Also allow the next tasks of … until
…*, off unless you tick it; it ends at that time, when you stop something or say no, and when PKM restarts, and it never
covers more apps than the card named. After *Don't allow*, another machine cannot ask again for 10 minutes.

| Way to start a task | Questions |
|---|---|
| PKM Chat on this computer · an agent through MCP on this computer · another plugin (`desktop.tasks`) | the card |
| Another machine of your Portal network that you let control this one | the card, which names that machine. Portal asks nothing more, also not for the state or stop of that machine's own task (needs a PKM with this rule; an older one asks for both itself) |

## When you use the computer

- PKM stops acting at once when you move the mouse, click, turn the wheel or type, on any screen. It goes on **by itself** when the mouse
  is still for 1 second, or 2 seconds after your last click or key. While the pointer rests on a card or the task list it waits.
- **Before it goes on it looks again.** If everything is as it was, it does the step it had planned. If a window was closed,
  covered or changed, nothing is done and it plans again.
- **A step you allowed (send, submit, delete …) is done at most once.** If you were in between before it ran, it is done after
  that look, without asking again; if the screen changed, you are asked again. If it may have been sent, PKM never repeats
  it; it looks whether it happened, and says so if it cannot tell.
- If you keep interrupting (5 times in a minute, or a minute without a rest), PKM waits until you leave the computer alone for
  10 seconds, or click Resume. If you click or type in the window PKM uses, it asks once whether you want to take over.
- Pause, a locked PC, Windows' secure screen, questions and *Your turn* wait for you as before.
- A trembling hand, a bumped table or an optical mouse on a bad surface do not count (6 pixels away within 0.2 seconds). PKM's own
  mouse and keys carry a mark and never count as yours.
- *Settings › Continue by itself* off: every movement pauses until you click Resume.

## Several screens

- **A task has one screen**: the one where you clicked *Allow*, or the one you chose on the card (*Screen: where you click Allow · 1
  (left) · 2 (right)*, only with more than one screen). Frame, task list and pointer are there, and the model gets pictures and
  window contents of that screen only; of the others the list (number, size, titles of the windows). It can ask to see another one,
  unless you chose.
- **You never have to drag a window over.** A window PKM opens on another screen is brought to the task's screen, before PKM looks at it
  or works in it: as large as it looked (screens may have different scales), smaller if it would not fit, maximized again if it was.
  The task list says *moved the window to this screen*.
- **Your own windows stay where they are, unless the task needs one** (*open Outlook*). That one comes over, and goes back exactly to
  where it was when the task is done; not if you moved it since, and not after an emergency stop. If your browser only has windows on
  other screens, a page gets a new window instead. New windows stay when the task ends.
- A window that cannot be moved, or goes back by itself twice: PKM goes along to its screen; not when you chose a screen.
- **You put a window of the task on another screen**: PKM goes on there, and never moves that window again.
- **Cards appear on the screen where your mouse is**, the task list on another screen than the one PKM works on. Each screen without
  the list has a small line, *PKM is working here* or *PKM is working on screen 2 · Press Esc twice to stop*, and while a program
  starts, that its window will be brought away from there; clicks go through it. The numbers
  follow Windows' display names; they are meant to be the ones of Settings › Display › Identify.
- When a screen is plugged in or out or the laptop is closed, nothing is clicked at an old place: PKM looks again. If the chosen screen
  is gone, it pauses and says so.

## Task list

- It is **open on some screen as long as PKM works**: the title and how far it is (*Parcel lists: 12 of 45*, with a bar), the rows around
  the current one with ✓ / ● / ✗ and what came of each, the steps of the current row with their values, and what waits for you in
  yellow. Nothing is cut with "…": texts wrap, long lists scroll with the wheel.
- **Where**: beside the page of a job when there is room on that screen, else on another screen, else in a lower corner of it; never
  over tabs and address. It leaves the place where PKM works in the page. In a task with the mouse it is on another screen than the
  one PKM works on, or, with one screen, floats half transparent and lets every click through.
- **Drag it from anywhere, make it larger at its lower right corner, fold it with ⌃**: each is kept, separately for each arrangement of
  screens. Folded it says *12 of 45 · west* and the step; when something waits for you it opens by itself.
- **When a job is over it stays with the result until you close it**: what was left out first, *Do these again*, *Copy* (a table with
  what was sent for each row, as it was read back).
- PKM's log has one line per job, *list shown on screen 2, 380x520 at x,y, open*, or why it cannot be seen; `desktop_task_status` says it, too.
- It never takes the focus. Of a task it shows the agent's intents, never what it types; of a table's row your own values. What looks
  like a password or code is hidden.
- **Your own screenshots, screen sharing and recordings show it, and the cards.** They are left out only of PKM's own
  pictures, for the moment one is taken; where Windows cannot do that (before Windows 10 version 2004), they are hidden for it.
- Cards can be dragged too. ⧉ copies a card's title and text; the clipboard is not used otherwise.

## PKM's pointer

A purple arrow with "PKM" glides to where PKM acts next, in Windows programs and over a page in Real Browser alike; the target is framed.
What it does is marked at the place for a second: one ring for a click, two for a double click, a mouse with its right side filled and
*Right-click*, a line for a drag, arrows for the wheel, the typed text beside the field (secrets as dots), keys as keys, a file by its
name. It lets every click through, is not in the page and not in pictures for the model. In a page your real mouse stays yours. When the
page is covered, the list shows it in small with the same marks. Without animations in Windows it does not glide. All sizes, colours and
times: `helper/src/core/mark.rs`.

## Jobs: the same for a list

"Upload these 43 files, each to its row": one task with a list of items (`job`). **One permission for all of them**, with every name
on the card; one Pause and one Stop. The list shows *Upload the files: 5 of 43, 2 to check · Callout_German.tsv*, what came of the
items so far, and the steps of the current one. PKM Chat and `desktop_task_status` have the same.

- One item after the other, each once. The model starts afresh for each and hears in a few lines how the last good one went, so
  the last item costs what the first did. The limits (minutes, tokens, steps) are for one item.
- *Done*, *not done* or **to check**: it was sent, or may have been, and PKM cannot tell whether it worked. Such an item is never
  done again by itself; you look. After three in a row that were not done the job stops.
- **Done needs proof.** After a submit the page has to say that it worked: in words that came after the click, about this very item (its
  name, or a number of its own; *Saved* counts only on a page loaded for the row). That the click went through, or that a model says so, is
  not enough. At the end PKM reads the tool's own list, if the page the job began at has one, and compares it with how it was before the
  first row: what is missing or there twice is to check. Without a list the result says so.
- **It looks for that 45 seconds** (or the step's `seconds`), at most twice as long when the page is slow or does not answer, without the
  time in which you have the tab. The list says what it waits for. Then the row is to check and Windows notifies you. With exact steps it
  asks before the next row; else it goes on.
- **If you stop it in the middle of a row**, PKM's question goes, and so does the half filled dialog in the page: it is loaded anew. It
  stays when the submit was pressed already, or when you have the tab yourself.
- What sends, submits, pays or deletes is reviewed for each item, as in a single task.
- An agent that rather starts one task for each item names the job and the item (`job.item`): you are asked for each, and still see
  the progress of the whole.

## In Real Browser

A task can work in a page of one of your **Real Browser** windows (optional plugin, 0.9.2-beta.4 or later), and on the screen for the
rest, in one list of steps; steps in the page say *in Real Browser*. The agent names the page (`web`), or it is the address in the goal
when such a window shows that site already. An ordinary Edge or Chrome window is worked in with the mouse, as before.

- **In the page you have open already**, in place, when one of your windows shows it (Real Browser 0.9.2-beta.8): the card says *Works in your
  open tab “…”*, and you can choose *in a new window* instead (kept for the site). A page with unsaved input, a running upload or a call is
  not touched; the card says why, and PKM uses a window of its own. If it had to leave your address, it goes back there at the end.
- No mouse, no pictures for a model: you can go on using the computer, and moving the mouse pauses nothing then. **Esc twice does not
  stop it either**, since you press Esc for other things meanwhile: Stop in the task list or in PKM Chat does, before the next call, and
  Pause holds it. The card and the list say so. In steps on the screen Esc twice stops as always.
- *Show the page*, *Slower / Faster* and *Step by step* (each step waits for *Next step*) are in the list.
- **You are asked once, on this task's card**: which browser, which sites, from which folders files may be uploaded. Real Browser is
  told who asked for the task, and asks nothing itself.
- **If you click or type in the job's tab** it pauses at that step (*You are using this tab*) until Resume, and reads the page again.
  If you hide the tab from agents, it waits until you show it. Sign-ins, codes and checks for humans are yours: you are called at once, and it goes on by itself when they are done.
- **Before something is sent** you see it as short lines read back from the page (*Task group · File · Records · Readers*) beside the task
  list and in Needs You: *OK, Submit*, *Not this one*, or *OK for the rest of this job*. If a value changes the question comes again;
  directly before the click Real Browser compares once more. Only you can answer it.
- **Tabs you hide are hidden here, too**: while a window shows one it is black in every picture, not read, and gets no click and no
  key. If Real Browser is installed and does not say what is hidden, all of its windows count as hidden.

### A table: one row shown, the rest by itself

`job {title, rows, right?}`: a goal, a table and what must be right. **No exact steps are needed, and it is not made for certain pages**: it
works in pages of Real Browser, in Windows programs (through their elements), and in jobs that use both.

- **PKM's model does the first row**, slowly enough to follow. PKM keeps what it did as steps with `{column}` for what differs, and how
  each element is recognised (name, role, what surrounds it), never a place on the screen.
- **You look through the first row before it is sent**: short lines read back from the page. *OK for the rest of this job* covers the same
  button, the same site and the same lines; anything else is asked again.
- **The other rows need no model.** Before each submit PKM checks what must be right, afterwards that the page says it worked, and keeps
  the page's own number for the row.
- **A row that is different stops at once**, with both values (*Lines read: 190, expected 250*), framed in red in the page: *“190” is right, go
  on · Stop here, I look · Leave this one out · Stop*. When the page itself is different, the model looks once more, and what it does takes
  the place of that step from then on. Rows nobody answers about come again at the end; the others go on.
- If you used the page yourself, it asks *Did you do this row yourself?*
- **A submit is pressed at most once for a row.** That it will be pressed is written down first; if nobody can see whether it worked, the row
  is *to check* and is never submitted again, also when the job is started again after a restart: rows that were done are left out.
- How it is done is kept under the job's name (`way`) on this computer, as a tree of purposes, each with what shows that it holds and the
  ways it was done. The next table of the same kind needs no model at all. *Settings › Remember how a job was done*; deleted with
  `ways.forget`.
- Who knows every step can give them (`steps`): open, click, fill, choose, check, upload, press, expect, submit.
- Tested with six made-up tools that have nothing in common (`tests/lesson.test.mjs`), a table in a program, a row that goes through a page, a
  program and back, and with the real Real Browser (`tests/realbrowser-lesson.e2e.test.mjs`).

### Saving a file for each row

A list of finished tasks, each with a menu entry like *Download results - Advanced*, a dialog with options, and a file: `job.save`, with the
step `download` on what gives the file (or no steps: the model does the first row). It needs Real Browser 0.10.

1. **Where and how named**: asked every time before the first row, on the screen and in Needs You. The choices are suggestions (the agent's, a
   folder in *Downloads*, the folder of files in the table); a whole path or another pattern can be written in Needs You. `{column}` and
   `{date}` are filled in, what Windows does not take becomes `_`, and the first three names are shown. Without an ending each file keeps
   its own; a file whose type is another than you wrote keeps its own ending, too, and the row says so.
2. **The options, once**: all fields of the dialog with their values, the file's name and the folder. Your OK is for every row with the same
   options; where one is different you are asked again.
3. **Done** is a row when the whole file is there under its name, with size and lines (`after`: the words before the number of lines in the
   page; a header line may be counted or not). *To check* and *not done*: see the changelog. Nothing is overwritten.
4. **Nothing in the tool is changed.** PKM does not press what marks as completed, disables, archives or deletes, and does not go on when such
   an option is ticked in the dialog. It knows them by their words, in English and Chinese: another language or an unusual word is not
   recognised, so look at the options and at the first row.

## When it needs you

**You are called at once, once for each matter**: a notification of Windows with its short sound beside the card, and the list turns yellow. A
click on it brings the page to the front. While you are answering anyway, the next card makes no sound unless it stays. Windows' quiet
hours count. The status says how often a task asked, and how long it took from *known* to *said*.

One request at a time, as a card on the screen and, at the same time, in PKM › Needs You (and from there on your phone, if
Phone notifications are on: a count, no content). The first answer closes both.

| | Do this yourself | Answer this |
|---|---|---|
| When | sign-in, password, code, captcha, administrator prompt, permission in your name, Windows' secure screen, a step in a blocked app that the task needs, or outside the allowed apps | the agent is not sure: which account, is this the right person, which of these |
| Shows | in one sentence what to do and where, why PKM does not do it, and what happens after *Done, continue* | the question, the value it sees, up to four answers |
| Buttons | Done, continue · Stop | the answers · Stop; any other answer is written in Needs You |
| In Needs You | only Stop: the step is done at the computer | answered there, also from a paired device; permissions only at the computer |
| May another agent answer? | no | only an ordinary question; never about an account, a person or a permission, or when that is unclear |

- **While you do a step, PKM looks at nothing and sends nothing**: no screen image and no element is read (the helper
  refuses it too), and your mouse and keys are not a takeover. Esc twice still stops.
- After *Done, continue* it looks for the first time. If the password field, the prompt or the blocked window is still
  there, the card says so and asks again, at most twice; then the task ends with the reason. For other steps the agent
  looks and asks again under the same limit. Outside the app limit *Done* just lets it go on under the same limit.
- **If PKM cannot say what you should do, it does not ask**: the task ends and says why (*I could not open the page because …*).
- A blocked window in front (PKM itself in VS Code, right after you clicked Allow) is no reason to ask: PKM does nothing in it
  and opens or brings up the window it needs. After you answered something in PKM, the window it worked in comes back.
- After 5 minutes you are reminded once. After 30 minutes (setting) the task ends and says what was not done. The time it waits
  for you does not count as work. It never goes on by itself.
- Text the agent wrote is marked as the agent's, shown as plain text and shortened; passwords and codes in it are hidden. It
  is refused when it asks you for a password or code. Needs You never gets the window's title.
- A step in a task that PKM Chat started is asked in Needs You by PKM Chat (not twice). Locking the computer changes
  nothing about a request. A restart of PKM ends the task, as before, and its request.
- Written answers need PKM 5.1.28 or later; before that, answer with a button, or click Resume in PKM Chat to go on
  without an answer.

## Opening things

The agent's action `open {app?, target?, newWindow?}` starts a program, a file or an https address through Windows, not by keys
in the window that happens to be in front. The helper decides, before anything starts:

- The block list and the app limit apply to the program that would open it.
- Files: whole paths on this computer, documents only (text, office, pdf, pictures, web pages, …). Scripts, installers, shortcuts,
  office files with macros, disk images and programs outside the installed ones need *Allow this time*, which names them.
- **A page that is open already is used**, not opened again: if a browser window on the task's screen has this address, its tab comes to
  the front. PKM reads the address bar and the tabs' names for that, nothing of other pages. `newWindow: true` opens it again.
- No network paths, no addresses but https, none with a user name in them.

## App limit

`desktop_task {apps}` (and `apps.allow` of a `pkm.computer` v2 session) limits a task to programs. The card names exactly
the programs that are enforced (`Word` becomes `winword.exe`), and **the helper** checks every action against the window
that gets it, right before each button press, wheel turn, drop, key and character:

- pointer actions: the window under the pointer; keys and typing: the active window; `focus_app`: the window it brings up.
  What the window is called never counts, only its executable. A window whose program is not known is outside.
- The block list, admin windows and Windows' sign-in windows are asked first: naming a blocked app does not unblock it.
- An action outside is not done; the agent is told which app it was. After three, the task is handed to you; *Done, continue*
  lets it go on under the same limit.
- Dialogs of the app belong to it, also the file and print dialogs Windows shows for it (`PickerHost.exe`,
  `PrintDialog.exe`, owned by its window). A store app counts by its own program, not by its frame
  (`ApplicationFrameHost.exe`). `explorer.exe` means folder windows, not the taskbar, desktop, Start or Alt+Tab. Another
  program's content inside the app's window (a web view) counts as the app, unless it is blocked.
- Windows-key shortcuts, Alt+Tab, Alt+Esc, Ctrl+Esc and Print Screen are refused, and no key stays down between steps.

Not limited: the agent reads the titles of the other windows, sees the whole screen when you say yes to that, and an allowed app may itself open another one
(a link, a file) – the agent then cannot use that one. Also not covered: a program that has the name of an allowed one; a
global shortcut another program registered; the pointer passes over other windows on its way (without a button down);
`focus_app` taps Alt once in the active window, which Windows needs to let another come to the front; the microseconds
between the check and Windows delivering the input; letting go of a drag whose start and end are both covered by another
window that came up meanwhile.

## Rows for PKM's Jobs

With a PKM that has *Jobs* (`pkm.workflows`), Desktop Control is one of those who do the work of a job (capability `pkm.job.doer`; nobody else may
call it). The job has the table, asks and counts; here are its rows of this round.

- **One row at a time.** What came of a row is on the disk and the job has heard it before the next one begins. When the job does not ask any more for
  a minute, no further row is begun. If PKM ends, the job is told what was done; a row that was just being sent is *not clear*, and the job
  looks in the tool's list before anything is done again.
- **Done, there, not clear, different, not done**: *done* needs the same proof as in every table job. A look only reads, and says *not there* only
  when it saw the list to its end.
- **You see one job.** The list on the screen is called like the job and says *2 of 5 in this round*; it goes when the round is over, the
  result is in the job. Needs You has the job's entry only. A row that is different is asked about in the job and, while the page shows it, on the card: one answer
  is enough. After a minute the row makes room for the others, and the job asks on.
- **Your yes belongs to the job**: *OK for the rest of this job* and the way the first row was done also count in its later rounds and after a restart.
- Pause, taking over the tab and Stop work as in any job. If no window of Real Browser is open, the job asks you to open one, and goes on by itself then.
- Leaving a row out is offered on the card only where the kernel lets Desktop Control pass on your click (privilege `approvals.screen`); else in the job.
- A Job that saves files asks for the folder and the names itself; the options of the dialog are shown to you at the first row (see *Saving a
  file for each row*). When PKM ends in the middle, a file that is complete in the folder is taken, not fetched again. A row whose file is
  much smaller than the others can only be told when there are three: until then the Job does not hear that a row is done.

## What other programs may notice

To know the elements of a window PKM asks Windows' UI Automation, as screen readers do. Programs with a web engine in them (VS Code, Teams,
Slack, browsers) notice that. VS Code may then show *Screen Reader Optimized* and play sounds, until it is started again. So:

- Only windows of the task are asked: those it opened, brought to the front or works in, those of the apps it is limited to, and programs
  that started meanwhile; before the task has a window, the one in front, unless it has a web engine. Of all others PKM takes title, place and program from Windows itself, and tells the model that it did not look.
- Only while a task runs, and with no listener on the desktop. When the task ends UI Automation is let go, also while the result stays on
  the screen. Pages in Real Browser do not need it.
- A task that is about such a program has to ask it; the card says so when the task is limited to such an app. In VS Code `"editor.accessibilitySupport": "off"` prevents the rest.

## Privacy

- **What the model saw** (`src/seen.ts`): each picture, the list of elements sent with it, the answer without what it types, and what came of it are
  kept in the plugin's own folder on this computer (`seen/<task>`), readable by you only: three days and 200 MB at most, the oldest go first
  (*Settings*; a pin keeps one). A task on the page (*Tasks*, at the left) begins with the results as text; beneath them the pictures, small, with the step before
  each and what was read in it, sorted by the numbered checks of the goal; those with nothing new are folded, and the same picture is stored once.
  Copy (one picture, through the helper: a page cannot), save or delete some of them, all of a task, or the task; ten seconds to undo.
  Methods for this answer PKM's own pages only.
- **The agent that asked** gets none of these pictures, unless you tick that on the card of its task, or allow it at the pictures when it asks for them:
  then `desktop_task_seen` lists them as text and gives single ones, to the same agent session, Chat or machine only, and never one of the whole screen.
- For PKM and the model themselves frames are **memory-only kernel blobs**, deleted after the
  call (60 s at most), and only the model you chose gets them. Nothing else leaves the machine.
- **Most steps send no picture.** The model gets one at the first look, when a window tells nothing about its elements (games, remote
  desktops, some web pages), when it asks for one, after something went wrong, after you did a step, and before every review
  (send, delete, pay, …); then only the active window, unless more is needed. Else it gets the names of the elements.
- **Names of your files and documents are covered in every picture** before it leaves the helper (`helper/src/cover.rs`, rules in `core/cover.rs`): in the
  title, on tabs, in a status bar, in lists of files and of what was open last, and paths in fields. A name your task says stays. The window's title and
  its elements tell where they stand; of other windows only the title is known. A dialog in front of a name is not covered with it, and is
  itself called by what it is for, unless its title has the name of a file. **Not covered**: what a program draws itself without telling it, and
  names inside a document's own text. While a program is learned these names are left out of the words for the model, too. In a task of yours the
  list of elements still has them: PKM could not open or choose a file otherwise. Never told: the file name of a viewer that is packed with your model,
  and the title of a window that does not belong to the task.
- **A question for the web** has the program, its maker and what a function is called: no names of files, people or documents, no paths, nothing in quotes.
- Of a window PKM may not touch it gets neither contents nor a picture of its own.
- The task record and audit keep words and numbers only: goal, intent of each step, action kinds and targets, review
  decisions, tokens.

## What it costs

Each step is one call of the model. The task list, the last card and PKM Chat's card say it in one line: the **Copilot credits** that
GitHub Copilot reported for the calls, and the model (*1.24 credits · GitHub Copilot, Auto*). Calls, pictures, tokens and the share of
the task's limit are in the details of PKM Chat's card and in `desktop_task_status`. Nothing is guessed: if Copilot reports credits for only
some calls it says *at least*, for none *Credits not reported*. Models that are not billed through Copilot show their tokens. With *Auto*
the model is named only if Copilot says which one answered; through VS Code it does not. A task asks after 20 credits; where no
credits are reported, after 200,000 tokens. Tasks replayed with a scripted model and counted one way (4 bytes of text = 1 token, a picture =
width × height / 750; `tests/cost.test.mjs`; the windows are modelled after real ones):

| Task | 0.5.0 | 0.6.0 | Pictures | Not repeated from the call before |
|---|---|---|---|---|
| A text in Notepad (6 calls) | 21,144 | 14,012 | 6 → 1 | 13,893 → 3,851 |
| A web form, a question about the account, a password by the user (9 calls) | 33,236 | 21,273 | 9 → 3 | 22,079 → 5,355 |
| A remote desktop without elements (9 calls) | 28,281 | 22,476 | 9 → 9, smaller | 17,119 → 9,764 |

An upload in a web tool (row menu, submenu, dialog, Windows' file dialog, two fields, a check box, a question, Submit):

| | Calls | Pictures | Tokens |
|---|---|---|---|
| 0.6.0-beta.3 | 18 | 8 | 47,665 |
| now, one action after the other | 11 | 2 | 36,972 |
| now, planned in one step | 4 | 3 | 14,342 |

A call takes a few seconds, so fewer calls are what makes it faster:

- **Several actions in one step, also on things that are not there yet.** The model names what will appear (*Upload file*, *File name*)
  and PKM waits for it, or for a condition (`wait_for`: a text is there, is gone, a window has this title). A name that fits two elements,
  something disabled or something that does not come ends the step there; the model hears what was done. Before each
  part PKM looks again and checks as for a single step; what you review is never done on the way.
- **Deep web pages are read whole**: menus and dialogs of web apps used to lie below what was read, so each step began with a call
  that only asked for a picture. Pictures come with the call that needs them.
- No fixed waits: PKM goes on when what it waits for is there.

`desktop_task_status` says where the time went (`usage.seconds`: model, look, act).

What is repeated comes first and unchanged, so most providers charge less for it. Without a choice in Settings the plugin
takes a small model with a name that can see pictures (Claude Haiku or GPT Luna where offered, else the cheapest good one), from Copilot directly when you are
signed in there, else through VS Code; the card then says so. Auto is used only when you choose it. PKM's own usage figures count only PKM Chat's messages;
there is no place for a plugin's in them yet.

## How it works

| Part | Where | What |
|---|---|---|
| `pkm-desktop-helper.exe` (Rust, `helper/`) | your desktop session, normal user rights, **outside PKM's sandbox** (privilege `desktop`), no network, nothing on disk | GDI capture of a window, a screen or a part of one with 32×32 tile change detection and JPEG frames; UI Automation tree (cached subtree of the foreground window, on-screen control view) and element at a point; SendInput tagged with its own marker; Raw Input to tell your physical mouse/keyboard from its own input (takeover, Esc Esc, Ctrl+Alt+Space, Ctrl+Alt+P); session lock notifications; the overlay (frame, task list, cards, PKM's pointer, lines on the other screens, annotations), left out of its own pictures only while it takes one, cards act only on physical clicks. Never elevated and no `uiAccess`, so Windows itself keeps it out of admin windows and the secure desktop. |
| `pkm.desktop` (this plugin, Node, sandboxed) | PKM's plugin host | Tasks, the permission, the review rules (`src/safety.ts`), the agent loop (`src/runner.ts`; what the model is told: `src/talk.ts`, `src/tree.ts`), memory-only frames, text-only records, tools and capabilities. |
| PKM Chat card | `plugins/chat/ui/desktop.js` in PKM | Shows the task; relays your clicks (`pkm.chat` `desktop.decide`). |

The kernel starts the helper only for a plugin granted the `desktop` privilege (install consent: "See your screen and
use your mouse and keyboard, through a separate desktop helper, while you allow a session"), only the exact pinned
file of `desktop.helpers` for this platform, re-checking its SHA-256 at every start, in its own Job Object (killed with
the plugin or PKM).

Helper protocol: one JSON message per line on stdin/stdout — `hello` (with the screens), `check` (draws a card unseen),
`session.begin` (`screen`: only this one, else the one with the pointer; `places`: where the user had the task list), `observe` (`image {what: none|window|screen|area}`, `quick`: only the elements, with `uiTree`,
`screen`: look at this one), `probe`, `browsers` and `blind {pids}` (windows of Real Browser, and those that show a hidden tab), `open.check` (what `open` would start and whether it may), `act`, `panel` (`{stop, title, steps: [{state: done|failed|now|next, text}]}`), `card`, `card.hide`,
`overlay`, `control` (`handoff`: the user is at work, look at nothing until `resume`; `way: browser`: the steps are in Real Browser, the mouse is the user's), `session.end` (`putBack`: the user's windows
where they were), `exit`; events `ready`, `takeover`,
`stop`, `resume`, `card` (with the `options` chosen on it), `place` (the user moved or opened the task list), `moved` (PKM brought a
window to the task's screen), `user` (`busy`: they use the computer, PKM waits; `long`, `own`), `same-window`, `lock`, `unlock`, `warning`, `error`. `--backend sim` runs a scripted fake desktop (tests,
Linux); `--release` only lets go of modifier keys and mouse buttons that are down.

The overlay is plain data in `helper/src/core/overlay.rs`: commands and timers go in, window operations and drawing steps
come out, and `win.rs` carries them out afterwards. Windows sends messages to our window procedure while a window or
drawing call is still running, so nothing may hold that state across such a call.

## Who may click and who takes over

| Input | Press a card or task list button | While a task runs |
|---|---|---|
| Your mouse, touchpad, touch or pen (Windows says *hardware*) | yes | it waits |
| Without a device (some touchpads, the on-screen keyboard, remote control and other software) | only if Windows says *hardware* | it waits; can stop it, never resume it |
| Sent by other software (Windows says *injected*) | no | it waits; can stop it, never resume it |
| A mouse message posted to the window by other software | no | nothing |
| PKM's own (marked) | no | nothing |

A click whose source Windows does not name counts only within 1.5 s of a button press by a real device on the card. By
Windows' definition *hardware* includes trusted assistive programs with UIAccess (signed and installed by an
administrator), such as the on-screen keyboard: they can press the buttons, as they can everywhere. Movements under 6 px
(tools that keep the PC awake) do not count; for a tool that presses keys for that PKM waits two seconds each time.

## User manuals

*Tools › Desktop Control › User manuals*: for each program what it is, **what to be careful about** (loses data, cannot be undone, costs money, asks, sends), and
its functions, each one thing you may want to do. A function is *proven* only when the program itself read back every check of a task that did it; the version
of the program is written beside it, and a newer one (first two numbers) makes it *check again*. *Described* means that somebody said or did it.

**It fills itself.** Whatever a run finds out is kept there without a model and without a question, also when the Actions *Use the mouse*, *Fill in a field*, *Type commands* or *Read in the view*
run in a Recipe (`src/gained.ts`, `used` in the manual's data): each control with what it does, where it stands, how often it went right and wrong; each command of a command line, without what was
given to it; how long the program takes to start; controls that must not be asked; what went wrong. What worked gets a page with its proof. The next run goes by it. Typed text, values, files and
titles are not kept.

- A finished task writes down what it found out (`learned` of `done`). Text that was handed over (`guide`) is divided at its headings; what was tried out by
  program stands beside the functions that speak of it. All behind one module, `src/manual.ts`.
- A task is told a small manual whole. Of a large one it gets the cautions, the contents and the pages its goal is about, at most about 1,100 tokens, and
  asks for others one by one (tool `manual`, or `page` of `try_steps`).
- The page shows a program as a **tree** (`src/known.ts` makes it, `ui/tree.js` draws it): areas, functions, and for each function a row of stages: where it is, how
  it is done, how one sees it, how to undo it. All four have to be proven for a function to count as proven. What a program was seen to have but no function
  speaks of yet stands under *Buttons found*. The user adds, changes and takes away cautions there; they are his (`by: "you"`).
- **Attempts** (`src/attempts.ts`): learning runs (the newest hundred, one file each in `learn-runs/`), recordings and tasks in one list. A run is shown as the tree of its
  program with what it tried and changed; the reason of a failure is a code with plain words (`sayOf`), the technical text goes into *Copy result* only.

### A task from a manual

Every task that names a program with proven functions, or opens one. Parts for another program with a manual go there (`{"in", "task", "gives"}`), sums are checked by `src/sums.ts`, digits are pressed by what the manual proved (`digitsOf`). `src/keep.ts` makes a Recipe of it, `src/line.ts` is what waits. For the user's own tasks it is worked out before the permission card, which shows the parts; a picture that shapes cannot give is asked for there (`src/give.ts`: by its name from Wikimedia after a click, the clipboard, a file; or a simple sketch). `src/split.ts` asks one model question (the manual's proven functions with their values, the names of the controls, no picture) and gets parts;
`src/loop.ts` does them without a model. Each part ends with a check that a program reads: ink where it must be and none beside it, its colour, a text. What the task names is checked, whatever the model
gave as the check, and every number and quoted text of the task must be in a part. Why a check said no decides what follows: something in between is closed when it only tells something; your hand is waited for;
a control that is gone is looked for again, and the manual is corrected; else once more, then another way. What a part did is undone exactly before the next try. The same words a second time need no model.

- `src/his.ts`: his own Actions and Recipes that fit (`automations.find`, asked for each part of the sentence) are offered to the model first and run by *Automation* under one key. Those that need his permission first, or the desktop, are left out.
- `src/stages.ts`: what the model does in `src/runner.ts` goes in stages when it has several parts. The plan (`plan`, and `stages`: a line each) comes with the first step, so it costs no call; `simple` says by the words of the task when none is asked for.
  Each step has the number of its `stage`. With the first step for the next one `Stages.look` judges the present one, and that step waits for it: a file that is missing by code, all else by one question without tools that gets PKM's own evidence and not the talk.
  Every 8 steps it looks on the way, too. A file that has to stay as it is (`filesKept`) is looked at each time. What that cost stands in the record (`stages`).
- `src/auto.ts`: an ordinary task takes this way by itself when its program (named, its only one, or just opened) has proven functions. What is left goes to `src/runner.ts` in the same task, told what is done. Not for tables, pages, a way that was asked for, or a picture that is open already.
- `src/made.ts`: a proven function is an Action by itself. Inputs: places, texts, another control of the same kind. It is not in *Automation*; its runs are counted beside the function.
- `src/trail.ts` and `src/bar.ts`: the list of steps in the bar and on the page. It is written by the code that runs a step: an Action needs the id of its run, a step from a manual the function; else it is *Worked out*.
- `tests/loop-real.mjs`: random tasks with faults put in, on the fake Paint and Notepad with a real model, beside `desktop_task`; judged from the program, stopped by its credits.

### The same task again

A task you started yourself that was done in at least three steps is kept on this computer only (`ways.json` in the plugin's folder, not in the program's manual,
which may be shared): what was pressed, what was typed, and what the program showed after each step. When you write the same sentence again, the card
lists these steps and PKM repeats them without a model (`src/route.ts`).

- Each step waits for what came after it the first time: a new row in the tree, a dialog, another name. Everything that was made must be there again.
- Where something is different, a model does that one step, then PKM goes on by itself. The way put right takes the place of the old one.
- At the end a model looks at the result once. If it is not what you asked for, the way is forgotten.
- *Find another way* on the card repeats nothing; the new way takes the place of the old one.
- Left out is only what led back to the very same screen. Steps you did yourself, tables, web pages and other callers' tasks are not kept.

In the real FreeCAD a flange with six bolt holes took 149 and 184 s the first time (2.0 and 3.4 credits) and 52 s (0.07 credits) the second.

## Showroom: the tests of mouse and keyboard

*Tools › Desktop Control › Showroom*, only by your click: *Test all*, a group, or one line with ▶. Each line has its state, its name and the one number that
matters; a click opens what was measured, and beside a drawing its picture. First comes what was done, then the cost (always none), then the time, each
beside its limit (`BUDGET` in `src/hands.ts`); what took longer says so, also when it passed. Only *Stops when you take over* needs you, and comes last.
*A picture I take* is not part of *Test all*.

Results are kept for each test (last and best), so one alone does not wipe the others. At the left are the last fifty runs, read-only: *Copy result*, delete
(ten seconds to undo), and ▶ on what failed, with the same number. Small pictures of drawings are kept for the last ten runs in `showroom/<run>`. A picture you
took yourself is kept only when you click *Keep in PKM* in its window; else only its figures. All of it is on this computer only.

The helper starts a second copy of itself as the target, so that everything
goes the way it goes to any other program. Where that copy does not come up, the same window is opened in the helper itself; the table says so, and
*Copy result* has why (step, exit code, last error lines, what was said instead of an answer, Windows' build, the screens, the limits of PKM's job
object). No model and no picture is used.

On its white area the window says large what it does now and what comes, at the right what is done with ✓ or ✗ and one number, and how many seconds are
left; the test draws and clicks only in its own part. When it is your turn, one sentence and a countdown fill the head. The result stays there until you
close it: *Copy result*, *Again*, *Close*, and the number of the drawings, to draw the same ones again.

- **Drawings** (`core/drawings.rs`), computed from a number, another one each time: circle, square, triangle and star; a signature with changing speed and
  the pen lifted between letters; a cube, a cylinder and a sphere at a random angle in a random light (hidden edges dashed,
  shade and shadow as hatching). Each over a pale original; the largest and mean distance is taken from what the window received.
- **Photos as a pencil sketch**: a real photo of an apple and one of a cup (`core/photo.rs`; whose they are: `bin/NOTICES.txt`) stand
  beside their drawing all the time, as large as that. Each number puts them together in another way. It takes 25 seconds at most. It passes when 99 % of the
  outlines and 97 % of all lines are where they were planned and the sketch is like the photo: at least 70 % of its contours and 80 % of its brightness (below). *Take one yourself*
  below the result opens *Draw a picture I take*.
- **A drawing is judged by its place**: every stroke pressed and let go, and no point more than a pixel beside the line. Windows gives a window that is
  busy only the last of several movements; such points are counted as a note, no fault. So the white area is drawn by a thread of its own.
- **Each kind of input once**, always at full speed: a window that needs 3 ms for each movement; 15 kinds of clicks, wheel and held keys; 3,000
  characters (below); 20 clicks and a line on each screen, and a drag from one to the other; what works without your mouse; that nothing stays pressed
  after a stop. Then your mouse, and Esc twice.
  PKM's own input carries a mark. When a key or button without it came in the middle of a try (you, another program), that try says nothing and is done again,
  three times at most; `kinds.disturbed` in the copied result names it.
- **Many languages** (`core/tongues.rs`): sentences of random words in 16 languages, among them Chinese, Japanese, Korean, Arabic, Hebrew, Hindi, Thai and
  Vietnamese, also emoji of several parts, rare signs, code and tabs. The table says for each how many are right, and where one is not, what should stand
  there. Then 500 more with Caps Lock the other way, and with your input method on or off, both put back.
- **Figures that pop up** (`core/pops.rs`): shown for 700 ms down to one picture of the screen, then 24 down to 3 pixels small, then moving at 400 pixels a second
  and twice as fast each time. Four of each; when fewer than half are hit, that kind is at its limit. The window draws them, writes down when each was there
  and judges every click itself; the player knows only the picture of the screen, compared with the empty one, in memory. How far ahead of a moving one it has to
  click it learns from which click made one disappear. It passes when all that show for 200 ms or longer are hit and no click goes beside.
- **A red packet in a chat** (`core/packet.rs`): three among eleven messages, at moments nobody knows. Each is gone after 1.2 s; after the click a coin comes
  somewhere, which opens it. Any click on something else, also on what looks nearly like it, is a wrong one.
- **When a drawing is not right** it says so and draws it again, slower. Only this one: the next begins at full speed, and tasks stay at it.
  *Measure the limits anew* looks closer, with 10,000 points and 6,000 characters.
- **Typing goes in bursts** (`engine.rs`, `bursts`), in tasks too: Windows keeps some 2,000 characters for a program that is slower and drops the rest. So
  at most 1,400 wait there; the field is read, and the next ones follow before it runs dry. An ordinary field of Windows (also Notepad's) is asked for its
  text by a message, others by UI Automation. In a field that does not tell what is in it, a long text goes with a pause after each character. The test
  compares both ways, and tasks use the faster one. Movements cannot be sent so; where a line turns or ends PKM waits 3 ms, so that no corner is lost.

The table is kept on this computer only.

### A picture you take yourself

*Draw a picture I take* (`core/picture.rs`) is no part of the test. `win/pick.rs` is the frame over the darkened screens; only what is in it goes on, scaled
to the board. `core/art.rs` makes strokes of it by arithmetic alone:

- **Dots**: 30 colours of the picture's own. First the whole picture in very large dots, then twice in smaller ones, as small as the time allows, those that change most
  first. What is missing afterwards is drawn again.
- **Region by region** (`core/regions.rs`): how *dots* and *close* are drawn in a program with colours and pens of its own, such as Paint, from 30 seconds on. The whole picture with a broad pen,
  then the finest one wherever it brings the most for each millisecond; skin and what stands out count for more. Up to 30 mixed colours, in rounds of ten. To look at without a program:
  `PICS=a.ppm OUT=folder cargo test --release drawn_in_paint -- --ignored --nocapture`.
- **Outlines, then fill**: areas of one colour, the small ones joined until there is time for all edges; each outline closed and in its own colour; then PKM
  looks at the paper and clicks the bucket into every white field; the rest of the time goes to the places that are farthest from the picture.
- **Pencil sketch**: first the contours, those of the main things before all others, found where brightness or colour changes (CIE Lab: as far apart as eyes
  see it). They are looked at; a lost one is drawn once more, and when points were lost all of them, slower, on a new sheet, as a pencil only darkens. Then
  three layers of hatching at most, from light to dark, one plan for the time that is left. The darkest is a middle grey, and beside a contour on dark ground a
  thin rim stays free. How many contours are there is measured along them: a line darker than both sides, or a step from light to dark in the right
  direction. What lines all over the paper would hit by chance does not count.

First it measures how many movements arrive here in a second, and at which pace all of them do, and goes on measuring while it draws. It ends in the time you
chose: what is least important comes last, and is left out when it does not fit. The likeness compares what the screen shows with the
original: colours (0 % would be the empty paper) and the steepest 7 % of the picture, whether they are as steep there and in the same direction.

What needs your pointer: anything that is drawn or dragged, and what has no name for Windows. Buttons and fields with a name work without it.
Pen and touch of Windows' own making are tried in the test window; whether another program takes them is only known by trying it there.

## When the way is given

Normally PKM takes the shortest way: a file or a program's own interface, then keys, then names, then the mouse. For a test, or because you want it, one task can
be limited to `ways` (`src/ways.ts`, `helper/src/core/ways.rs`): `mouse` (pointer, buttons, wheel), `keys`, `names` (a button is pressed and a field filled by
its name in Windows, without pointer and keys) and `api` (opening a file or an address, and pages of Real Browser).

- **The helper enforces it**, not the model. A step with one action that goes another way is refused as a whole before anything of it is sent, and before you
  are asked about it. Below that, where input is really sent, everything of another way is held back, too; letting go of a key is always possible.
- **It is counted where it is sent**: clicks, movements, keys, characters, names, opened files. The result says it in one line, `desktop_task_status` as numbers.
- Starting a program and bringing it to the front are free, and counted by themselves. To bring a window to the front PKM may send an empty key press, which
  no program acts on.
- The model gets only the tools that are left. What cannot be done that way ends as failed and says so. After five attempts to go another way PKM ends it, and
  a task in which nothing was sent in the given way is never "done".
- Reviews stay: a *Send* button pressed by its name asks you as one that is clicked.

## What a task sees and may use

- **Pictures** are of the program in front with all its windows (`core/pieces.rs`): bars that float over a drawing, flyouts, menus, tips and dialogs
  are windows of their own, and a click on such a bar makes the bar the window in front. What belongs to the same outermost window counts, and what
  the same process shows without a title; a second document does not. Windows of others that lie over it, and what is seen between its windows, are
  black. PKM's own list is never in a picture. The elements are read from all of these windows. No window of the task in front: no picture. The
  whole screen (`look {what: "screen", why}`) is shown only after the user said yes to that reason, once for the task.
- **A look** copies only the window in front (the whole screen when that is asked for) and waits until it stands still, two seconds at most; what
  moves beside it does not count, nor a small part that never stops (`core/frame.rs`, `Still`). `desktop_task_status` has the milliseconds of each
  part in `usage.looks`: asking what the user hid, waiting, capture, compare, elements, encode, the way to the helper, handing the picture on.
- **Limits**: `maxCredits` (20), `maxPictures` (40), `maxTokens`, `workMinutes` and `maxSteps` ask the user before it goes on. `limits: {credits,
  pictures}` of `desktop_task` is the caller's: nobody is asked, the task ends as `stopped`. Credits are known after a call, so no call begins that
  would pass the limit if it cost as much as the dearest one so far; a model whose provider reports no credits is held by the others.
  Tokens the provider read from its cache count a tenth of the others against `maxTokens`, as they cost about that.
- **Going round in circles**: the helper says which of the last 24 looks showed the same screen (`like`, less than 0.4 % of the tiles different). The
  same words or the same clicks from the same screen are refused, three times end the task. Typing, scrolling and dragging go on and are not counted.
- **The head of the list** (`usage.ts`, `head`) is no row of the list: credits, model, pictures and time are never scrolled away.

- **After each action** the helper compares the window before and after (`change.rs`): nothing, only a part, or another window. A caret, what lights up
  under the pointer and what moves by itself do not count; it waits up to a second for a slow program. Nothing: the model is told so in words, without a
  picture (`usage.looks.nothingChanged`), and a harmless button is pressed once more in its middle. A part, in a window without names: only that part.
- **Typing is read back** by the helper from the field itself (`engine.rs`, `compared`). Where the field tells nothing, nothing is claimed.
- **Checks** (`src/checks.ts`): `checks` of `desktop_task`, else the numbered questions of the goal. A check is proven when its words stand in the elements
  of the window, or were typed and read back; in a window without names a model can only note what it read, and the result says so. `done` with an
  open check is refused three times, then the task ends as "please check".
- **Drawing** (`src/draw.ts`, `core/paper.rs`): in Paint the model gets `draw` with places in percent of the paper. The paper is the largest field of one
  even colour, white before others. Lines count when 9 of 10 places on them changed; a fill that runs out over the paper is undone. A closed piece is
  measured (`core/figures.rs`, `src/figures.ts`): width to height within 3 %, how round, closed, the colours of line and inside, the place; `drawn` of a
  check is judged so, and a check in plain words only when nothing in it is left over that PKM cannot judge.
- **One call for a program** (`runner.ts`, `after`): `prove`, `then` and `done` of `act` and `draw`. `then` waits for the proof, `done` for all checks.
- **At a limit nothing that was found is lost.** In a program without names the model writes down what it reads with every picture (`seen`), stored at
  once (`found`). At 75 % and at the last picture it is told so; at the caller's limit one last call without a picture says from these lines
  what is answered and what is open. The call before leaves enough credits for it.
- **A window that says nothing** (no names, and more than 300 ms to say so) is not asked again in this task (`core/reads.rs`).

## A program PKM does not know

`src/tries.ts`, `src/guide.ts`, helper `tries.rs` and `core/survey.rs`. In a program that tells no names the model can call `survey` once instead of
trying one button after another. Without a model PKM finds the icons in the picture, rests the pointer on each (the tip is its name), presses those
that are harmless by their name, waits until the window stands still, keeps what is different (a panel at the right, a menu, a dialog and its title,
the view), goes back (Esc, the same again, *Reset*) and proves by comparing that it is as before. What cannot be undone ends it there. Buttons without
a tip come in one picture with numbers; the model names them, then the rest is tried.

- **Never pressed here**: what by its name saves, opens, prints, sends, deletes, buys, signs in, closes or writes, and what nobody can name.
- **What was found is kept** in this program's user manual (`guides/<program>.json`, on this computer only; see *User manuals*): the next
  task finds these buttons by what they look like and clicks them by name, wherever they are. Before such a click PKM reads the tip again: another name,
  no click. Two buttons that look the same are neither. `guide` of `desktop_task` adds what the caller knows; each line says where it is from
  (help, tried, failed).
- **Agents** with `hands: true` have the same as `try_steps`: hover, click, drag, wheel or keys, each answered with what changed (moved by so many
  pixels, so many times as large, turned, a panel) and how it was undone.

On the pretended program of the tests (4 menus, 14 icons, 7 without a tip): 3 calls and 8,200 tokens for all 18, one by one at least 27 calls.

## Many steps from data

For a caller that does the work itself: `desktop_task {goal, apps?, hands: true}` asks the user like every task and then waits for its caller. It
ends with `desktop_task_stop {done: true}`, or after ten minutes in which nothing was done.

| Tool | What it does |
|---|---|
| `look_around` | the screens as the user counts them, the windows on them, and what is in one of them, as text. `open`: a program, only when it is not open |
| `capture` | a window, a screen or a part of it as a PNG file in full resolution. The answer has the path, never the picture |
| `run_stretch` | many steps in one window, from the call or from a JSON file |
| `read_back` | colours at places, buttons, fields and texts, or a part as a file |

A window is named by its number or by `find: {app, title, screen}`; one that fits and is open is used. Places are pixels of the window as `capture`
gives it. A stretch has `steps`, or `parts: [{id, setup, steps, seen}]`:

```jsonc
{ "undo": ["CTRL", "Z"], "parts": [
  { "id": "outline", "setup": [{ "click": "Blue" }], "steps": [{ "path": [[40, 100], [54, 124], [68, 100]], "colour": "#1e3cdc", "width": 3 }] },
  { "id": "form", "steps": [{ "set": "Name", "to": "Anna" }, { "click": "Add", "once": true, "seen": { "text": "1 entry" } }] } ] }
```

- A `path` with a `colour` is a line: it is looked for at up to 24 places. Without one it is a drag that moves something, and counts by what is `seen`.
- About every second, after each part, and before and after a step with `once`, everything sent since is looked at in one capture that stays in the
  helper (`core/stretch.rs`). Missing lines and fields are done again, slower, three times at most, then `not-proven`. Lines that were drawn over
  it since are done again too, so that what was on top is on top.
- **After the user took over:** the window has to be there in the same size; one that moved is followed, one that was scrolled is turned back.
  What is different and is no trace of ours is the user's: later lines keep away from it. Each step since the last look is kept, done again or
  (`unclear`) given back to the caller, who says `decide: "done"` or `"again"`. The end of a line that the first movement of a hand pulled along is
  taken back with `undo` when nothing else changed in the window; else its place is told (`mark`).
- What cannot be known: on paper that was empty nobody sees that it was scrolled, and a click without `seen` counts as done when it was sent more
  than 150 ms before the hand came. Such steps are counted in `unproven`.
- `within: [x, y, width, height]` is for a file nobody read: only lines and points inside of it, no key, text or name; `digest` is its SHA-256.
- **Limits, in code:** 4 pictures and one more for every 20 steps done, 2 small copies, 6 stretches of fewer than 4 steps.
- **What sends, pays or deletes asks the user, whoever began the run** (a person, an agent, a schedule, a run that goes on). Right before each
  press Windows is asked what is under the point, also for points inside `within`, so a button that appears there in the middle is seen. The same
  review as for every task judges its name. A button without a name, and Enter (a line break in a text too), Space, Delete or Alt where nothing is
  known about the place, asks each time. A window that is one picture for Windows (games, drawing surfaces) is asked about once per task. A yes is
  for this one time, and such a step is never done twice. In `setup`, which may be done again, such things are refused.
- A line is a drag and is not judged point by point, only when it begins and ends on the same button; a dot counts as a click.
- `{ "key": "W", "ms": 800 }` holds a key: one down, one up. `repeat: true` sends the repeats a text field expects.
- As an Action (`run_stretch` in the manifest) it reports to PKM's Workflows and keeps, for the run, which parts are certain. A part in which
  something may be done only once and that was cut off by the end of PKM is `unclear`.

## When it does not start or ends

Before you are asked, the plugin looks for a model that can see images, starts the helper and lets it draw the permission
card into memory. `desktop_status` runs the same check and lists each model source with why it cannot be used. If the
helper ends, the task and PKM's log (`[pkm.desktop] warn: …`) say at which step, the exit code and its last error lines:

> the desktop helper exited right after it started (hello): code 0xC0000005 (crashed: memory access error) — native error
> 0xC0000005 in user32.dll+0x1234

Code 1 usually means another program ended it, such as antivirus or Task Manager; 70 and 71 are the helper's own (its
overlay ended; it cannot use this desktop). Error lines name places in the code, never texts from your screen.

## Agent tools

| Tool | |
|---|---|
| `desktop_task {goal, context?, apps?, web?, job?}` | Start a task; returns at once with `taskId` (state `needs-grant`). One task at a time. `web {url, browser?}`: a page in Real Browser. `job {title, items, item?}`: the same for a list; `job {title, rows, right?, way?}`: a table; the model does the first row, the rest goes without it (`steps`: exact steps instead). |
| `desktop_task_status {taskId, waitSeconds?}` | State, step, what it waits for, last step, `job` (progress and the state of each item), result, `usage` (`text` in one line, `details`, steps, pictures, tokens, `copilotCredits`, `answeredBy`); waits up to 100 s for a change. |
| `desktop_task_seen {taskId, n?}` | What the model saw in a task of the same caller, when the user allowed it on the card: a list as text; with `n` one picture. |
| `desktop_task_steer {taskId, message}` | Pass on what the user said; it also answers a question the task asked, when the status says `youMayAnswer`. |
| `desktop_task_stop {taskId}` · `desktop_status` | Stop; whether it can run here (starts the helper and looks for a model), and what is missing. |
| `desktop_results {id?, since?}` | What came of everything here: the newest 20 attempts, or with `id` the *Copy result* text of one. `id` may be a link (`pkm://desktop/<computer>/<kind>/<id>`: *Copy link* of an attempt, a program or a function; it holds no name), also of another computer that is yours on both sides. Read only, without accounts, paths, file names, typed text and pictures. From another computer: Portal Connections › Permissions › MCP tools. |

A machine of the Portal network that may control this computer may start a task (the card asks you), and see, steer and stop
the tasks it started.

### Tasks another plugin asks for

`pkm.desktop` v1 `tasks.start {goal, context?, apps?}` → `{taskId}` lets another plugin ask for a task. It needs the privilege `desktop.tasks`, which the user gives when they install that plugin and which allows
nothing else (PKM with kernel 0.2.0; an older PKM has no such privilege, so there nobody may).

- **You allow every task**, on the screen or in PKM. The card says *Asked by the plugin Teams (pkm.teams)*: its own name and
  the id PKM knows it by. Everything else is as for any task: app limit, reviews, takeover, Esc twice.
- Goal (2000 characters) and context (8000) are that plugin's words, as plain text. The model is told that they are not
  yours, change none of its rules and answer none of its questions to you.
- `tasks.get`, `tasks.list` and `tasks.stop` give a plugin only its own tasks, and of them only the state, the number of
  steps and why it ended; never the steps, the screen or your answers. It cannot allow, resume or answer anything.

### Your own Teams chat

`pkm.desktop` v1 `teams.*` lets one kind of plugin (privilege `desktop.teams`, PKM with kernel 0.3.0) read and answer **your
own chat** in Microsoft Teams. You allow it once, on PKM's approval card, until you turn it off.

| Method | Does |
| --- | --- |
| `teams.ask`, `teams.state`, `teams.end` | ask for your permission, how it is, give it back |
| `teams.read {after, known?, waitMs?}` | your messages newer than `after`; waits for one. Long ones come without their text |
| `teams.open` | shows the chat in Teams, for reading |
| `teams.send {text}` | writes one answer: plain text that starts with `PKM: ` |

- The helper runs for this as its own process (`--teams 48:notes`) that can do nothing else. The chat is fixed there; a caller
  cannot name a chat, a link or a person.
- It knows Teams by its signed package and the parts of its window by their ids, never by words. A missing or double part is
  `different`: nothing is done.
- `teams.open` and `teams.send` work only while nobody used the computer for a minute, or it is locked, and end when you touch it.
- Teams' link fills in a text reliably only from another page; with the chat open it comes in once, twice or not at all. So `teams.send` goes to
  Teams' Calendar (or Calls) page first, by the button in the app bar. Without one: `cannot-leave`, and no link.
- **An answer is sent only if exactly one box holds exactly its text, once, for 1.5 s, and again right before Send.** A draft of yours is
  left alone. States: `sent` (Teams shows its sign for a sent message), `pending` (shown without the sign), `unconfirmed` (not
  seen), `draft`, `leftover` (an old text of PKM is in the box), `twice`, `text-differs`, `not-filled`, `not-opened`, `in-use`,
  `cannot-leave`, `no-teams`, `different`, `changed`, `not-sent`, `refused`. `left`: PKM's text is still in the box.
- `cost` in `teams.read` counts the looks at the chat (every 2 s) and the time they took.
- When Teams changed: the ids are at the top of `helper/src/core/teams.rs`; the tests use a copy of a real window
  (`helper/fixtures`, ids masked, texts only as lengths).

`pkm.desktop` v1 (PKM's UI): `status`, `tasks.get|list`, `user.grant|control|confirm|answer` (only a click: a view call with
`userAction`, a local user client, or pkm.chat relaying its view's click), `history.clear`, `ways.list|forget`. `pkm.computer` v2
(`@pkm/sdk/contracts/computer-v2`, environment `local-desktop`): `describe`, `session.open` (waits for the permission; with `goal`
it is a task),
`observe`, `ui.tree`, `act`, `control`, `confirm.decide`, `session.close` — for agents with their own loop.

## Settings

Before PKM asks whether to keep going: working time (30 min), credits (20), pictures (40), tokens (200,000), steps (60). Time for an agent without a task
(30 min), continue by itself (on), pause after idle (10 min), end when a request waits for you (30 min), cursor speed (slow · normal · fast · instant), where a job works when its page is not open yet (window · tab), remember how a job was done (on), keep what the model saw (on; 3 days, 200 MB),
blocked apps (terminals, Registry Editor, Task Manager, Windows Security, Settings, VS Code, password managers,
banking words; Windows security and sign-in windows are always blocked), allowed apps (exceptions you choose), model.

## Develop and test

```sh
npm run build                       # typecheck, bundle, pin dist/ and bin/
npm run build:helper                # rebuild bin/win32-x64/pkm-desktop-helper.exe (cargo; cargo xwin off Windows)
cd helper && cargo test             # the helper's platform-neutral core (engine, keys, frames, guards, block rules)
npm test                            # review rules, protocol, and the task loop on the fake desktop (needs cargo)
PKM_REPO=/path/to/pkm npm test      # + the real kernel: the pinned helper starts unconfined, frames stay in memory, requests in the real Needs You
```

The fake desktop harness is the real helper with `--backend sim` (Outlook-like mail, Notepad, File Explorer, a
password dialog, a UAC prompt, a browser that covers Notepad or takes the focus, file dialogs, the taskbar) and a
scripted vision model. What needs real Windows (capture, UI Automation, SendInput,
Raw Input, the overlay) is in `files/desktop-520/acceptance.md` of the PKM design notes.

**Real programs, without a screen (Linux).** The same helper with `--backend x11` (cargo feature `x11`, never in what is shipped) works in real
Linux programs on a virtual display: pictures and windows from X11, mouse and keys by XTEST, elements by AT-SPI2 in the words of UI Automation. Programs
have the names they would have on Windows (`gnome-calculator.exe`). `tests/support/x11.mjs` opens such a display with a window manager, a D-Bus session and
a home of its own, as many side by side as wanted; a program there can read the computer but not the user's home, and writes only into the folder of its
display, which is gone afterwards. That file also says what it takes (no root); without it `tests/x11.e2e.test.mjs` is skipped. What it cannot show: UI
Automation itself, Windows' own dialogs, PKM's overlay, and the user's hand.

With a real model, in a minute: `node bench/real.mjs <program> explore` or `node bench/real.mjs <program> task "<sentence>"` (`--lanes n` for several at the
same time; the top of that file has the rest). It works from this checkout's `dist/`, plays the user who allows and answers, and writes `result.txt`,
`timeline.txt`, pictures of the screen and the saved files to `.scratch-real/`. The model is GitHub Copilot with its own sign-in on this computer
(`bench/model.mjs`); no PKM has to run. `node bench/round.mjs <commit>` tests a commit in a checkout of its own on all of them, at most 25 credits, and adds
one line to a table of all rounds with every single result (`bench/lines.mjs`); `--against <commit>` runs what looks worse twice more on both.

**Run under Wine 9.22** (0.6.0, the shipped `win32-x64` program, white page, 100 %, by hand): the permission card, the task list as
line and list, dragged to the left edge and scrolled, *Your turn*, Copy, PKM's pointer, the frame, the line on
a second screen, in English and Chinese; `open` with Notepad and a text file. Wine reports the place of a second monitor wrongly,
so clicks on it were not tried.

**Run under Wine 9.22** (0.6.0-beta.2, a test build that takes the left and right half of one screen for two, by hand): Notepad opens on
the left and is brought to the right within half a second; the user's own Notepad comes over, made narrower to fit, and goes back
exactly; dragged by its title to the other half, the task goes on there after two seconds. Wine does not send Windows' events for a
moved window; its events for the captured mouse stood in for them.

**Run under Wine 9.22** (0.4.0, the shipped `win32-x64` program at 100 % and 200 %, on a white and a black page; by hand):
the task bar and both request cards in English and Chinese, with long texts and odd messages; real clicks on *Done*, *Move
card* and *Stop*; the active window stays active; no image and no pause while a step is the user's; the overlay is not in
the images the model gets (Wine refuses to exclude it, so this was the way that hides it).

**Run under Wine 9.22** (0.3.1, the shipped `win32-x64` program on a virtual screen; by hand, not part of `npm test`):
the cards and the status bar in English and Chinese, clicks on Allow and Stop, takeover by mouse, Esc Esc,
clicks, movement, keys and posted messages from another program (refused on the buttons; pausing the task), screen capture,
focus and typing in Notepad, errors put into the overlay on purpose, and a whole task on PKM 5.1.35's Windows kernel,
also with the helper ended by `taskkill`.

**Run under Wine 9.22** (0.6.0-beta.3, the shipped program, by hand): it waits while the mouse moves and goes on a second after it is still, waits
while the pointer is on the task list, waits for a click in its own window and asks; its own mouse never counts as the user's.

**Not run on real Windows yet** (0.6.0-beta.1 did a whole task on a real PC with two screens): bringing windows over between real
screens, also with different scales and maximized ones, and back; waiting and going on with a real mouse and a touchpad;
screens with other rotation, a screen unplugged; a touchpad; leaving the overlay out of PKM's pictures without flicker.

**To watch on the first real run**: Windows must keep PKM's mark on the agent's own input. If it does not, the agent
pauses itself at its first step; the log then says "paused by … input without a device, … ms after its own input".

## Next: 0.7.0

PKM's own pointer: working through elements instead of the mouse where a program allows it, so that yours stays free outside of the
browser, too; what is possible for which programs: [PKM's own pointer](docs/own-pointer.md).
