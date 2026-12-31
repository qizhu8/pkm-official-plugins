# Changelog

## 0.10.0-beta.17

- **A page that draws itself anew no longer loses the button** a desktop task is about to press. The same button is found again by its name and the words around it, and only when it is the only one like it: never the button of another row.

## 0.10.0-beta.16

- **What you say while you record stands at the right step, also when the computer was busy.** When it stood still for more than one and a half seconds, a sentence could land at the next step.
- **A file that never comes no longer holds up the next row.** While a page waited for its server, it answered nothing, and the next step could end with “the page is different here”. PKM now stops the old load first.

## 0.10.0-beta.15

- **Test your microphone in the bar of a recording** (Voice 0.4.0-beta.14). *Test*, say one sentence, and see how loud you are and what PKM hears. If something is wrong, the bar says what: the microphone, the
  computer that listens, or the text. With several microphones you choose there which one is used, also for the recording. On Windows a button opens the page where the microphone is allowed.
- When your other computer still loads its models, the bar says how many seconds to wait before you talk (Voice 0.4.0-beta.15).

## 0.10.0-beta.14

- **Talk while you record, also when this computer has no voice model.** With Voice 0.4.0-beta.14, the bar asks once whether another computer of yours may listen, and says where your voice goes. While it
  listens there, the microphone in the bar shows it (“→ name”); point at it for details. When that computer is gone, the bar says so and your steps go on.
- When no sound comes from the microphone for six seconds, the bar says so.

## 0.10.0-beta.13

- **Names you say while recording are written as they stand on the page.** "Jobs" was heard as "jokes" beside a page with *Jobs*. With Voice 0.4.0-beta.11, PKM compares what you said with the names on the page and
  with what you clicked in the ten seconds before and after, and puts a name right when it sounds like it. No model is asked.
- What was put right is underlined in *My steps*. Point at it to see what was heard; click it to put that back. What you wrote yourself is never changed.
- The last steps keep their pictures when you press *Stop* while the page is still busy.
- **A list of pages says why it stopped.** When PKM ended in the middle of a list, it could say that you had closed the window. Now it says that PKM ended.
- The names of the page are only used for that one sentence, in memory on this computer.

## 0.10.0-beta.12

- **Talk while you record your steps.** The red bar has a microphone. It is off until you click it; then your sentences stand beside the step you were doing, Chinese, English or both. PKM's Voice (0.4.0-beta.10) writes
  them down on your own computers. The sound is not kept, and the words are private like the steps. Without Voice, one line says what is missing.
- It never listens in a pause, on a sign-in page or after the end, and stops by itself when PKM falls silent. *Undo*, *not this one*, *pause* or *stop recording*, said alone, are the buttons.
- **A sign-in you made just now stays when a window opens again**, also on a very busy computer: the browser writes it down first, up to half a minute, and PKM tells you. On other computers it opens at once, as before.
- Said more simply: *Different each time*.

## 0.10.0-beta.11

- **Show PKM once what you do in your browser, and it repeats it with other values.** My browser › *My steps* › *Record what I do*. Only your click starts it. The
  page has a red frame and a small bar meanwhile: *Pause*, *Undo*, *Stop*. A browser that was by hand only is opened again for it; you are asked in one line.
- You then see your steps in words, with a picture of each, and fields for what changes: a name you searched, a date you chose. *Repeat* does them again, without a model.
- **It stops when something is different** and says at which step and why. It never says "done" without having seen the result of the last step.
- **Passwords, codes and cards are never recorded**, nor pages for signing in or paying. The recording pauses there and says so. When you repeat, you enter them yourself.
- What submits, sends, buys or deletes something is asked first, each time.
- No agent can start a recording, see the window meanwhile, or bother you about it. Recordings are private: they lie in that browser's own folder on this computer, until you delete them or the browser.
- **Keep it as a Recipe with one click.** What you typed and chose are its inputs: tick which are different each time and give them your own names. The Recipe is private, stands in Automation,
  and runs there with other values, without a model. Where something is yours (a password, a sign-in), it stops, and goes on at that step when you did it.
- Write a word of explanation at any step; it stays with the step, also in the Recipe. Each picture shows only what you pressed and what stands around it.
- What you say while you record can stand beside your steps, once Voice supports it. You can move and correct it.
- Click into a page right after an agent worked there: your click counts at once.
- Deleting a browser right after closing it could fail while it was still writing its last lines. PKM waits for that now, also before a window opens again.

## 0.10.0-beta.10

- **Read a list of pages.** My browser › *Lists*: paste many addresses or take them from a table, up to 2000. PKM opens each once, reads it and closes it. No page stops the others: one that wants to see a
  person or asks for a sign-in is put aside, with the other addresses of that site. Do it once and they go on by themselves, or leave them out.
- A table shows for each address: read, waits for you, refused, did not work; whether a cookie question was answered; and who protects the site (Cloudflare, Akamai, DataDome …). Save it as CSV.
- One page of a site at a time, at an even pace, as its robots.txt allows. A site that says no three times is left alone. PKM never does a check for you and hides nothing.
- Agents: `page_list`. You are asked once for the whole list. Everything of it stays in the browser's own private folder.
- The eye beside the address bar could stop following on a busy computer: PKM held on to a part of it that had ended. Mended.
- Opening a browser twice at the same moment could start it twice, and one of them failed ("open already"). After PKM was ended by force the same could be said of a browser that was gone. Both are mended.
- A page that can be read is no longer taken for a check because its contact form has a captcha.

## 0.10.0-beta.9

- **Answer cookie questions once.** My browser › Privacy › *Cookie questions*: *Only necessary*, *Allow all*, or *Ask me* as before. In pages that agents open or work in, PKM then presses the site's own
  button for you, looks whether the dialog is gone, and the result says what was chosen.
- Only in cookie dialogs: never another "Accept" (terms, age, newsletter, orders, subscriptions). If a dialog asks for more than cookies, or has no such button, it stays yours.
- In the browser PKM uses for searching you are asked once, in one line, how to answer. Pages you open yourself are left to you.
- Right after the browser had rested, a choice behind the eye could do nothing, because the menu took it for the state already set. Every click counts now.
- A country you had picked but not yet saved is no longer reset when something else of the browser changes.

## 0.10.0-beta.8

- **Your pages come back when a window opens again.** On Windows only the last window's pages did: PKM closed the windows one by one, and the browser takes that for
  your wish. PKM now ends the browser the way Windows does when you sign out, which saves all windows. Before it closes anything it waits until the browser has written
  down what is open; afterwards it compares, and opens by its address what is missing. If something still does not come back, PKM says so and shows you the addresses.
- As long as PKM has not seen on this computer that all pages come back, it says so *before* you choose. Private windows never come back; that is said too.
- **The eye beside the address bar always shows its choices.** After an update it could stay an empty white square. They no longer depend on a part of the
  browser that may be asleep, PKM hears your choice in two ways, and if it cannot answer, the menu says so and what to do.
- *By hand only* did not stand in that menu any more after the browser had rested, and the eye could disappear altogether. Both are mended.
- After an update of PKM with the browser open, the eye is renewed. Where that is not possible, one line on the browser's page tells you.
- An open browser no longer holds up *Update all* (PKM 5.1.59). An agent at work, a download, a recording and a window that is just opening again do.

## 0.10.0-beta.7

- **The switch is where you look for it: an eye at the browser.** Three states, by the same names everywhere: *Agents can help*, *Agents blind for this tab*,
  *By hand only (whole browser)*. Click the eye and choose. When the window has to open again for it, the list says so.
- A browser by hand only has the eye too, on Windows: closed and blue, at the right of its title bar. It belongs to PKM, not to the browser: sites still see a normal browser.
- In PKM the same eye stands beside each open browser in the list and above its page. The first time, one line tells you which state a browser is in and where to change it.
- After PKM was restarted, the eye comes back to a browser that stayed open.

## 0.10.0-beta.6

- **A browser you open yourself is a normal browser now: by hand only.** Nothing is connected to it. Until now every window was started so that it
  could be controlled, and such a browser says so to every site, also when nobody uses that. Checks for people then took you for a program.
- Agents cannot see or use such a window. When you let one in, PKM asks you once; the window closes and opens again with the same pages and
  sign-ins. *Continue by hand only* does the same the other way. Prefer it as before? Settings › Real Browser.
- **A check for people in a window that agents use**: they wait, and you are told in one line, with *Continue by hand only* beside it. PKM never
  answers such a check, and never hides from a site that a browser can be controlled.
- *Open in my usual browser* opens the page you see in the browser you use otherwise.
- "Pretend to be in" no longer takes away what the browser says about itself; some sites did not know it any more.
- Your browser's data is never opened by two programs at once, nor by an older version than before: PKM says what to update.

## 0.10.0-beta.5

- **The web as steps of a Recipe** (PKM 5.1.56 and later, page Automation): *Search the web* and *Read a web page*. The same question to you, once, and the same
  limits as for agents.

## 0.10.0

- **Agents can search the web**, in a browser of its own named "Search", without your sign-ins (or one you choose). You are asked once for searching;
  each query is typed where you can read it, in one tab, slowly and with a limit per hour. Settings › Real Browser: the engine, the browser, the limit.
- They get a list with the real addresses; ads are marked and last. They then **read up to 6 pages at once**: text, price, currency, stock and
  seller as the page itself states them, with the time. Only reading: nothing is filled in, sent or bought.
- **What only you can do is told at once** in Needs You: a check for people, a cookie question, a sign-in, a code, a payment. *Show me* leads to the page. PKM never
  does it for you and never gets around it; it notices when you are done and goes on.
- **You are always asked before something is submitted, sent, bought or deleted**, and sign-ins, codes, payments and checks are always yours. The two
  settings that could switch this off are gone; what was switched off is on again, and PKM tells you once. For fewer questions: allow it for a task or
  a time on the question itself, or *OK for the rest* in a job.
- Click into the search tab and it is yours: PKM lets go at once.
- What you search for is only in that browser's own history. PKM's list says how many searches, not which.
- **Words below the visible part of a page are read too.** Some pages leave them undrawn until you scroll; agents saw nothing there.
- **A click that starts a download goes on at once** (it waited 15 seconds for a page), and the agent gets the file as a file it can save. The same for
  links that are marked as a download, files the page makes itself, and links inside a frame.
- An agent can **pick an entry of a menu or list by its words**. What it does (*Delete*) is still asked first, also in a list.
- A job says that it clicked only when the page itself shows that the button got the click.
- The button of a search field is no longer asked about. Reading a page no longer sends a picture unless the agent wants one.
- **Teams can look at a picture that stands in a message**, when you switched that on in Teams. The hidden page lets in exactly that one, only from
  Teams' own store; it is never written to disk. Never a picture of the page.
- The hidden page of Teams loads no pictures through the app's service worker either.
- A hidden browser could stay behind when PKM stopped while it was just being opened.

## 0.9.2

- **Agents can upload your files by their path.** The browser reads the file itself, as when you choose it: what is in it does not pass through
  PKM or the model. You allow a folder for one site, for an hour. Never from network paths, system folders, or folders for keys and programs' data.
- The hidden page of another plugin (Teams) is 1600 × 1200 now, not 780 × 493: an app hides buttons on a small one. A page that would start the
  program installed on your computer is not opened there.
- **The browser itself says who drives it**, in its frame and no longer over the page: "Agent Controlled" while a task runs and for a minute after
  it, "No Agent Attached" otherwise (an eye beside the address bar; the words around the tab). An agent does nothing until this is shown.
- **One click on the eye makes agents blind for that tab**: "Agent Blind". They get no title, address, text, picture, sound or cookies of it
  until you click again. Also in *My browser*.
- Where PKM's small extension may not run (a policy, a browser without a window), a small label at the bottom of the page says it. You can drag it.
- **One yes for a whole task** (PKM 5.1.44): what you allowed an agent there is not asked again here, has no 30 or 60 minutes, counts for
  that agent only, and stops at once when you pause or end it. *Stop agents* in My browser stops it for that browser.
- **Desktop Control can work through web pages**, for one job you allowed, in the tab that shows the page already; else in a window of its own
  beside yours, or in a tab behind it. It never takes the focus. You see what comes next: a frame and PKM's pointer on it, and before something is sent, frames around every value. The page does not
  see them. Your click or key there stops it.
- **A job can download**: each row's file goes into the folder you chose for this job, under the name you agreed to. Never over another file without
  your yes, never a program or script, and told when it is empty or a web page instead. What is in it is read by nobody; only size and number of lines.
- **What is open already is used first**, by jobs and by agents, so tabs no longer pile up. Not touched: a tab with something typed and not sent, a
  running download, a call, or one you hid. When a job had to open another address in your tab, yours comes back at its end.
- A page that opened another one with `window.open` could hang, and the new one stayed empty.
- The proxy no longer refuses its own browser now and then (Linux). A slow page is in the history once.
- When something on a page is not as the job expected, a red frame shows where, with both values beside it.
- What a page asks (*Are you sure?*) is answered No unless you said yes to it. Before a submit, each line you saw is compared with the page.
- **An update of this plugin keeps your open browsers**, with their tabs and sign-ins (from this version on). A browser with a proxy or another
  country's settings is opened again instead: you may have to sign in again there.
- What you allowed an agent here ends with its task in PKM, not after its minutes.
- Enter or Space on a button is asked about like a click on it.
- A job clicks only what holds still, so menus and dialogs that fade or slide in work; what moves away under a click does not pass it on to something else.
- An agent cannot open one of your browsers through `pkm.computer` any more without your permission.
- `cookies_get` and `downloads` no longer count as reading: they hand out sign-ins and files.

## 0.9.1

- **The memory shown is what the browser uses itself.** The number on Windows counted memory its processes share again for each
  process, several times too much, so hidden browsers could be restarted for nothing.
- The hidden browser of another plugin (Teams) draws nothing while nobody looks and has 7 processes fewer in Edge. Its limit follows what
  its page needs; it is restarted at most once in 6 hours, and closed with a message when that does not help.
- It loads no pictures, sound, fonts or reports about use. As a window for you everything is there.
- **Teams may write, if you allow it separately.** One message at a time leaves the hidden browser: to the chat and with the text that was
  announced, nothing attached. Marks for "read" and "unread" leave it only when you asked for one.
- *My browser* shows which browser belongs to another plugin.
- Requests to you say how long your yes lasts (PKM 5.1.41 or later).

## 0.9.0

- **A browser for another PKM plugin** (`pkm.realbrowser.app`), first for Teams. You allow it once. It runs without a window, opens
  only that app and Microsoft's sign-in, and only that plugin can read its page. Agents and other plugins cannot use it. Open it
  as a window at any time: the hidden one makes room and comes back when you close it.

## 0.8.1

- **Which program opens a browser is where you open it**: "Microsoft Edge ▾" under Open, in the header of an open one, in
  the list, and in New browser (chosen already). The menu has the installed ones by name and last the one PKM can
  download; the path stays in More › Details.
- **Each program has its own profile.** Programs encrypt cookies with a key of their own: in 0.8.0, "Opens with" let
  Chrome open a profile of Edge, which deletes Edge's sign-ins for good. Now switching says that sign-ins do not come along; the
  program before keeps its own, and switching back finds them. An open window is closed and opened again with its pages.
  Browsers from before keep their folder as it is, with the program that used it last; nothing is converted or deleted.
- **Edge on Windows signs in with your Windows account by itself**: New browser and Privacy say so. A browser that is meant to be
  separate (deleted when it closes, a country, a proxy) is no longer given Edge on Windows unless you pick it.
- Privacy shows the account the browser itself is signed in with, when it has one.
- **Before agents may use a browser, PKM says what that means**: every site it is signed in to, as you; with Edge on a work
  computer your company's sites and data too. On the Agents part, in the banner and in the approval.
- A program that is gone is not silently replaced by another one, unless the browser was never opened.

## 0.8.0

The page is a control panel now, made for somebody who opens it for the first time.

- **A browser is its own real window**, opened with the Edge or Chrome you have. PKM shows no picture of it: it says which
  page it shows and brings it to the front. The page is shown in PKM only where there is no window to look at: on a
  computer without a desktop, from a paired phone or computer, and for a browser you open without a window.
- **Nothing to set up** where Edge, Chrome or Chromium is installed (Edge first on Windows): no notice, nothing about an
  engine. The download is offered only where there is no browser at all.
- **One thing to do at a time**: an empty page has one button (New browser), which needs only a name; a closed browser
  has Open; an open one Show window and Close. The parts have words: Page, Privacy, Data, Agents, More.
- "Identity" is called a **browser** ("浏览器") everywhere you read it. No flag emoji (Windows shows them as letters).
- **No country unless you choose one.** It was offered right under the name without saying that it is a disguise. A
  browser that has one says "Pretends to be in: United States" with **Turn off**; languages it had written into the
  profile go too.
- **Agents**: a line says what they do now, with Take over, Hand back and Stop agents. Take over is new: agents wait.
- Deleting says what is lost: sign-ins, pages of history, bookmarks.
- **Hidden browsers mind their memory**: over 1.5 GB for 3 minutes and idle, one is restarted with the same pages,
  sign-ins and permissions, at most once an hour; one nobody used for an hour is closed, and its pages open again next
  time. Never while an agent works, a text is unsent, something plays or downloads, and never a private one. Your own windows are not touched. More › Details shows
  the memory and what PKM did.
- Fixed: closing a window could finish before its permissions ended; Ctrl+D right after a page changed could bookmark the
  page before.
- Removed: the session list and its small screenshots (`sessions`).

| Before | Now |
|---|---|
| Launch | Open |
| "Inside PKM" next to Launch | "…" › Open here, without a window (by itself on a computer without a desktop) |
| New private identity (flame) | New browser › More options › Delete everything when it closes |
| Mute, Rename, Clone, Delete (icons) | "…" menu |
| Overview: facts, engine | More › Details |
| Overview: consistency | Privacy › Does it fit together? (with a country or a proxy) |
| Overview: tabs with screenshots | Page › tabs (own window), the tab strip (shown here) |
| Overview: recent agent actions | the line above the parts; Agents › What they did |
| Browse (monitor icon) | Page |
| Bookmarks bar, manager, Fit (icons) | "…" in the address row; the manager also in the "…" menu |
| Network and location | Privacy |
| Activity and data: activity, history, downloads, cookies, storage, network | Data |
| Activity and data: permissions, what websites see | Privacy |
| Activity and data: audio devices | More › Sound devices |
| Audio and devices | More › Sound and camera |
| Agent access | Agents (audio, cookies, any site: Allow more) |
| Engine at the bottom of the list | More › Details, only when it was downloaded |
| Show it here anyway (own window) | only from another device |

## 0.7.3

- **Web apps that wait for a worker start again** (Teams stayed at its loading picture). Since 0.6.0 a page's own
  workers, its service worker and its frames from other sites were paused by PKM's DevTools connection and never let go.
  Now nothing is paused unless the identity has a language, time zone, location or User-Agent of its own (or agent audio)
  that must apply first; then every frame and worker, also a worker's own, gets it and runs on.
- **A window nobody looks at costs an attached pipe, nothing more.** PKM no longer listens to the pages' network, console
  and page events all the time. The console part had no reader and made the pages keep every object they logged: the busy
  test page grew the browser from 400 to 970 MB in 10 minutes, now it stays at 365 MB. No longer recorded in the
  background: network requests (**recording starts when you open Network** and ends when you leave it), sound and loading
  marks and page icons (only while the page is shown here). History, downloads and agents' actions are recorded as before.
- **Your own window is not mirrored.** Browse says which page it shows, with **Show that window** and **Show it here
  anyway** (for this window, until it closes). It never gets another page size from PKM any more (Fit had laid the page out in a corner of the window).
- The live view of a window without a screen: at most 20 pictures a second, each one shown (many were replaced before
  they were drawn), sharp when the page rests, none while nothing changes; keys no longer wait for the page. It stops at
  once when another part or another page of PKM shows.
- **Inspector**: closed until you open it; ✕ in its header, the toolbar button, the divider's button or (narrow) Escape
  close it, and it stays closed. The divider's button had closed it for three seconds, a dragged one left its empty
  space, and no choice was ever remembered, because the view has no storage; now the plugin keeps it. 320 px or the width you
  drag, at most a third of the pane.
- It no longer redraws while nothing happens; new entries come in place, keeping scroll position, selection and open rows.
- **Activity**: a visit is one row; its redirects and sign-in steps are inside. Addresses of sign-in pages are kept without their parameters (one-time codes, account names).
- History (2000 visits, 1 MB) and the network log (1000 requests, 4 MB) are also bounded by size.
- PKM SDK 1.103.

## 0.7.2

- Cookie values, stored site data and network exports with secrets can be shown, copied and exported only on the computer PKM runs on, not from a paired browser or phone.
- Texts name the page where you decide by its new name, Needs You (待办), as in PKM 5.1.29.

## 0.7.1

- Chromium and the small helper programs (the Linux secret service check, `pactl`) start through `@pkm/sdk/process`
  (SDK 1.94): in a Windows AppContainer Node's own pipes for a child hang `spawn` for ever (libuv before 1.53); there
  the SDK gives the child pipes in the container's own namespace. No change elsewhere. Needs PKM SDK 1.94.

## 0.7.0

- Access an agent needs (use an identity, its audio, its cookies) is asked as one global approval instead of "ask them
  to grant access in PKM › Tools › Browser": "<agent> wants to use your browser identity “Work” for 30 min". Activity ›
  Approvals, the VS Code notice and the Browser view (a banner above everything, Allow / Deny / Details) show it;
  allowed, the grant is made for that time and the agent's next call goes through; a "no" is not asked again for
  10 minutes. Tool errors carry the approval (`needs.approvalId`).
- UI kit 1.4 (PKM SDK 1.91).

## 0.6.0

- **Browse** (the live view) is a browser that fills the pane: the page is laid out at the pane's size and pixel ratio
  (Fit; headed windows keep their size, letterboxed), drawn on one canvas without flicker, resized with the pane,
  narrow or wide; **Full panel** keeps only the tabs and the page. Keys, IME text, paste, drags and double-clicks reach
  the page; Escape gives the keys back to PKM.
- **Tabs**: a tab strip with titles, icons, loading and sound indicators; new (+, Ctrl+T), close (×, Ctrl+W), switch
  (click, Ctrl+Tab, Ctrl+1…9), reorder by drag, reopen closed (Ctrl+Shift+T), duplicate, close others. Links that open
  a new window (`target=_blank`, `window.open`) open as tabs in front instead of getting lost. Only the active tab streams.
- **Bookmarks** per identity and a folder shared by all identities: the star (Ctrl+D), the bookmarks bar (Ctrl+Shift+B,
  folders, drag, right-click menu, » for the rest), and a manager (search, edit, HTML import / export, import from Chrome
  or Edge on this computer after you pick the file).
- **Inspector** of each identity, beside the page and as the part **Activity and data**: an activity timeline (agents'
  calls — who, what, which tab — next to your own browsing), cookies (masked values, reveal / copy, add / edit / delete,
  filter, import / export with a confirmation, clear site data), storage (localStorage, sessionStorage, IndexedDB per
  site), history, downloads, the network log (HAR export after a confirmation, cookies left out unless ticked),
  permissions per site (location, notifications, camera, microphone…), what websites see (the emulation in effect and
  what a page reads, compared), audio devices. Nothing leaves the machine.
- Agents: tools take `tabId`; `tab` lists each tab's place, loading and sound state and moves tabs; the tab an agent
  drives shows a robot in your tab strip. New read-only tool `bookmarks` ("open my X bookmark"; needs a grant).
- The Cookies part became part of the inspector. New strings in English and Simplified Chinese (other languages show
  English for them for now).

## 0.5.0

- One Browser tab in Tools (PKM 5.1.x with the Browser section): this view is its **My browser** sub-tab, next to
  **Agent activity** (the browser agents use for you, part of PKM). The view is titled "My browser" in every UI language;
  links to the view (`pkm.realbrowser/browser`) keep working. Texts that point to it say Tools › Browser › My browser.
- UI kit refreshed with SDK 1.82 (views follow their pane's width).

## 0.4.1

- UI kit refreshed with SDK 1.76 (status dots and flow-node states; no change in behaviour).

## 0.4.0

- Set up after install (Plugins › Set up): use Chrome, Edge or Chromium already on this computer (nothing to download) or
  download the pinned engine with its size, progress and Stop; optionally create a first identity. New identities use
  the chosen engine.
- The consent page says what you get, where the windows open, what agents may do and what happens next.

## 0.3.0

- The Browser view (live view and session lists) is final: no "Preview" badge. Asking before new sites stays the default.

## 0.2.0

- Live view: see and use a window's tabs inside PKM (screencast, mouse, keys, address field); "Inside PKM" opens an
  identity without a separate window, also on a machine without a desktop (Remote-SSH).
- Session list: each open tab with a small screenshot and the window's recent agent actions.
- New sites need you: an agent opening a site the window does not show (typed, linked, redirected) asks first; grants
  can allow any site or list sites up front; you see and remove the sites agents may open.
- Agents can sign in with a saved credential (`credential_fill` through the Credentials plugin; never shown to them).
- The agent microphone is live (heard at once while a page listens); `audio_say` speaks text through a speech plugin.
- After PKM was killed, the next start removes what windows left (private identities, microphone and upload files).

## 0.1.0

First release: an optional real browser for the user — isolated identities, proxies and country emulation, cookies,
audio — that agents may drive only while the user grants a window (`pkm.computer` environment `realbrowser`).
Listed in the Plugin Marketplace (official source); never bundled or installed by default.
