# pkm.realbrowser — Real Browser (optional)

A real, headed browser for **you**: privacy browsing, separate cookie identities, and "access from another country".
Agents may drive one of its windows only while you grant it. **Optional plugin**: listed in the Plugin Marketplace,
never installed, enabled or downloaded by itself. It still lives in this repository (the VS Code host lists it in
`pkm.optionalPlugins`, so it is not bundled); its catalog metadata (`package.json` `pkm`: optional, minKernel, platforms;
`CHANGELOG.md`) lets `pkm-plugin repo add-plugin --from plugins/real-browser` + `catalog build` publish it in the
official plugin source.

In PKM it is **Tools › Browser › My browser**, next to **Agent activity** (pkm.browser, part of PKM: the browser agents
use on their own, where you watch, take over and confirm). Until it is installed, My browser says what it is and offers
to install it.


## What it does

- **Identities** (`identities/<id>/profile` = Chromium user-data-dir): cookies, storage, history and cache are never
  shared. Create, clone (settings + cookies), rename, delete, wipe. **Private** identities ("burn after use") are
  deleted with their profile and proxy secret when their window closes.
- **Country simulation** per identity: proxy (HTTP, HTTPS, SOCKS5; user + password, the password in `pkm.secrets`
  `proxy.<id>`), Accept-Language / locale, time zone, geolocation, optional User-Agent with client hints, WebRTC IP
  policy. Applied by launch flags, profile preferences, `TZ`, and CDP on **every** page, frame and worker before it
  runs (`Target.setAutoAttach` + `waitForDebuggerOnStart`): `Network.setUserAgentOverride` (Accept-Language),
  `Emulation.setTimezoneOverride`, `Emulation.setLocaleOverride`, `Emulation.setGeolocationOverride`.
- **Proxy bridge**: Chromium talks to a loopback HTTP proxy of this plugin (`--proxy-server=http://127.0.0.1:<port>`),
  which opens every connection through the identity's real proxy with its credentials (Chromium supports neither
  credentials on the command line nor SOCKS5 authentication). Host names go to the upstream proxy (DNS at the exit);
  `--host-resolver-rules=MAP * ~NOTFOUND` makes any local resolution fail instead of leaking; WebRTC defaults to
  `disable_non_proxied_udp` when a proxy is set. On Linux the bridge only serves the same OS user (`/proc/net/tcp`).
- **Proxy check**: exit IP and country through the proxy (`ipEcho` setting, default `https://ipinfo.io/json`), and a
  **consistency list** (time zone, language, location vs country; exit country; WebRTC) including what a site in the
  active tab actually sees.
- **Cookies**: export/import JSON (CDP shape, also EditThisCookie/Cookie-Editor exports) and Netscape `cookies.txt`;
  clear. A closed identity is opened headless for a moment (cookie stores are encrypted per OS).
- **Audio**: speakers and microphone work normally; per identity: start muted, output/input device (Linux:
  `PULSE_SINK`/`PULSE_SOURCE`, plus Chromium's default capture device preference), microphone/camera defaults and
  per-site choices; mute a running window.
- **Engine**: Chrome for Testing 159.0.8154.112, pinned per platform (SHA-256 and size in `src/engine.ts`), downloaded
  from `storage.googleapis.com` **only after you confirm its size** (`engine.download {confirmBytes}` must equal the
  pinned size), verified, unpacked into the plugin's data (`engine/<version>-<platform>/`). It is for computers without
  a browser: where Edge, Chrome or Chromium is installed (`systemBrowsers()`: Edge first on Windows, else Chrome first)
  new identities use it, and there is nothing to set up.
- **Programs and profiles** (`src/programs.ts`): an identity has a `program` (`edge`, `chrome`, `chromium`, `bundled`), chosen at
  creation and changed with `identities.program {id, program, reopen?}`. Every program has its own profile folder: `profile` belongs to
  `profileOf`, the others are `profile-<program>`. They are never shared: each program encrypts its cookies with its own key and
  drops the ones it cannot read (Edge 159 → Chrome 159 → Edge on a Linux key store: signed out in both; on Windows
  Chrome's app-bound encryption ties the key to the program). Profiles from before 0.8.1 get their owner noted once, from the
  version that opened them last (`Last Version`).
- **Edge and the Windows account**: on Windows Edge signs a new profile in with the Windows account ("implicit
  sign-in", at work the company account). Only machine-wide policies turn it off (`ImplicitSignInEnabled`, `BrowserSignin`,
  `AADWebSiteSSOUsingThisProfileEnabled`: "Per Profile: No"); there is no documented flag, so PKM offers no switch, says it, and does not
  suggest Edge for a browser meant to be separate. Chrome does the like only when a policy says so (`CloudAPAuthEnabled`, off when unset).

## By hand, and checks for people

Chromium tells every page `navigator.webdriver = true` once it is started with `--remote-debugging-pipe`, also when nobody is connected
(`content/child/runtime_features.cc`: `kRemoteDebuggingPipe` → `EnableAutomationControlled`). Checks for people act on it: Cloudflare's own
documentation says that automated browsers are not supported for its challenges. So a person alone in his window was taken for a program.
(Seen once, on Windows: a site whose check failed in a window with control showed none at all in one by hand only. That fits; it proves nothing about
that site's reasons.)

**A browser the user opens himself is started by hand only** (`src/byhand.ts`, `open`, setting `ownByHand`): the program with its profile
folder and, if he set one, his proxy; no pipe or port, no connection, script, extension or emulation. PKM knows its process and
whether it runs, nothing of what is in it. Agents cannot see or use it (`BY_HAND`); Desktop Control gets it as hidden. When he lets an agent in
(`open_window` asks him, *Allow agents*, *Agents can help* = `control`) it is asked to end, never by force (Windows: as at sign-out, `WM_ENDSESSION`, by the
eye's program; Linux and macOS: a request to end), and started with control and `--restore-last-session`: the same pages, and sign-ins that last until the browser closes (the browser writes
them down up to half a minute late, and when it ends. On a very busy computer that last write can be cut off and the newest sign-in is gone, 3 of 90 in our tests; so there PKM waits for the
browser's own next write first, `signInsWritten` in `src/kept.ts`, and says so. After it 48 of 48 were kept, and on a computer with time to spare 104 of 104 without waiting). *By hand only (whole browser)* (`byhand`) is the way
back; agents' access ends with it. Started with control from the beginning: browsers that pretend to be somewhere else, that use the agents'
sound, that an agent may use already, those of other plugins, those without a window, and the Search browser.

**No page is lost when a window opens again** (`src/kept.ts`).

- Asked to close, window after window, a browser keeps only the last one for "continue where you left off" (Chromium's `SessionService::WindowClosing`; 3 of 6 pages came back). Asked to end, it
  saves them all. So that is how it is ended. Where the eye's program is not there (Windows on ARM), its windows are closed, and the end of its session file, "closed, closed", is taken off again.
- Before: PKM waits until the browser's session file has been quiet for 3 seconds (at most 25). With control it writes down all addresses itself. From by hand only it reads them from
  that file, on his click only and after the browser ended (on Windows nobody can read it before).
- After: it compares. What is missing is opened by its address, a missing window as a window. What still is missing, or cannot be known (an encrypted file), is said on the browser's page, with the
  addresses. They stand in `pages.json` beside the profile, for his account only, until all are back.
- `restores.json` remembers whether all came back by themselves, per program. Until that was seen, on Windows, the choice says that pages may not come back.
- Private windows are never in that file, never come back, and that is said. What was typed into a page may be lost: said too.

Measured with Chrome 159 and Edge 159 on Linux, both directions twice, 1, 5 and 20 pages in 1 and 2 windows: 0 of 624 lost; on a disk made slow 0 of 360; with company policies for
the start page (`RestoreOnStartup` 1, 4, 5) 0 of 264 (`tests/perf/pages-matrix.mjs`). Windows Chrome 120 under Wine: 0 of 152, with both ways to close. Edge on Windows: not measured here.

**The switch is an eye, at the browser and in PKM**, with three states by the same names everywhere (`src/modes.ts`, `ui/locales`): *Agents can help*,
*Agents blind for this tab*, *By hand only (whole browser)*. A click on it shows the three; one more changes it. What closes the window for a moment says so in that list.

- With control: the eye beside the address bar, of our small extension (`extension/menu.html`).
- By hand only, on Windows: a closed blue eye at the right of the title bar, with the words when there is room (`eye/`, `src/eye.ts`). It is a small program of its own with a
  small window of its own. It asks Windows where the browser's windows are and, as the mouse does, which place in the title bar is free. It reads nothing in the browser,
  sends it nothing, and no page can tell. It ignores clicks made by programs. It goes when the browser or PKM goes. If PKM starts again meanwhile, so does the eye.
- By hand only, on macOS and Linux: only in PKM, in the list and above the browser's page.

Not chosen for by hand only: our eye as an ordinary extension. Measured, it changes none of the 39 properties below, but he would have to install it himself in every
profile. An entry of the taskbar shows no state, and a shortcut is found by nobody.

**What PKM does not do, not as an option either:** it does not hide that a browser is or can be controlled, does not change what a browser says
about itself to look like another, and does not answer, click or pass on checks for people, by program or through a service. Such a check asks
whether a person is there. An answer by a program would be a lie to the site, would cost the user the trust of it, and is exactly what he must be
able to rely on PKM not to do. In a window with control a check makes the agents wait, and he is told: do it yourself, or continue by hand only.

**Measured** with a page of our own (`tests/perf/plain-matrix.mjs`; Chrome 159, Edge 159, Chrome for Testing 159 on Linux), as a page and as a frame of
another site in it, 39 properties each, against the same program started without PKM. (Not compared: graphics, this computer had none.)

| Started as | What a page sees differently |
|---|---|
| by hand only | nothing |
| with control, as every window was until 0.10.0-beta.5 | `webdriver` is true |
| only `--remote-debugging-pipe`, nobody connected | `webdriver` is true |
| pipe, and attached / `Page.enable` / `Runtime.enable` / a script in a world of its own | no more than with the pipe alone |
| PKM's other start options, without the pipe | nothing |
| pretend to be in a country | language, time zone, `webdriver`; until 0.10.0-beta.5 also no client hints at all |
| another user agent | the user agent; client hints only when a platform is given |
| WebRTC only through a proxy | no local WebRTC addresses |
| inside PKM, without a window | `webdriver`, and "HeadlessChrome" in the user agent |

Not in the table, because a page cannot tell: Chrome for Testing names itself "Chromium", without "Google Chrome", also by hand. Prefer an
installed browser. What a check really decides also depends on the network and the address; no page of ours can show that. A widget of
your own can (free, about five minutes; Cloudflare's dummy keys always pass or always fail by design and prove nothing):

1. Open <https://dash.cloudflare.com/?to=/:account/turnstile> and sign in, or sign up with an address and a password. No card is needed.
2. **Add widget**. Widget name: `my own check`. Region, when asked: Rest of World.
3. **Hostname management**: add `localhost`, without `http://` and without a port.
4. **Widget mode**: Managed. **Pre-clearance**: No. Then **Create**.
5. Copy the **site key** (it begins with `0x`). It is public. Leave the secret key where it is: it is not needed.
6. `node plugins/realbrowser/tests/perf/own-check.mjs <site key>`, and open `http://localhost:8787` in each browser you want to compare.

## Cookie questions, answered once for all

*My browser › Privacy › Cookie questions*: **Ask me** (the default, nothing is pressed), **Only necessary** or **Allow all**, for each browser. It is the user's own answer, given in
advance; he sees it and changes it at any time, no agent can. For the browser PKM made for searching it is offered once, in one line in Needs You. (`identity.cookieAnswer`,
`src/consent.ts`, `src/consentpage.ts`.)

- **Where**: in pages that agents open or work in (`read_pages`, `web_search`, `tab`, `open_window`, `navigate`, `act`). Never in pages he opens himself, never by hand only.
- **How**, without a model: consent tools by their official functions where they are there (OneTrust, Cookiebot, Didomi, Usercentrics) or by their own buttons (also Sourcepoint, TrustArc, Quantcast Choice,
  CookieYes, iubenda, Klaro, Osano, Complianz, consentmanager, Google); else by the button's whole words in PKM's languages. In frames of other sites and in open shadow roots. A dialog that only offers yes or
  *Settings*: the settings are opened, what can be switched off is, and that is saved.
- **Only in a cookie dialog.** Not pressed: terms, age, newsletter, orders, permissions, and any button that names a price, a subscription or a sign-in. When a dialog asks for cookies and something else in
  one breath, or has no such answer (a mere *Got it* with "only necessary"; pay or accept), nothing is pressed and it is his: `answered: null` with `why`.
- **Afterwards it is looked whether the dialog is gone.** The result says it: `cookies: { answered, by, pressed?, closed }`. PKM's own list says that a question was answered, not on which page.

Tested on pages of our own, built after the tools' documentation; the real tools were not loaded, and sites change them. Of 100 such pages 82 needed his click; with "only necessary" 6 do, with "allow all" 5
(`tests/perf/consent-clicks.mjs`), for half a second more a page.

## Lists of pages: none stops the others

*My browser › Lists › Read a list of pages*: up to 2000 addresses, pasted or from a CSV or text file. Agents: `page_list`. Each page is opened once, behind, read (text, products, prices, dates, as
`read_pages`) and closed. (`src/pagelist.ts`, `src/robots.ts`.)

| Result | What it means |
| --- | --- |
| Read | its text is kept; a cookie question was answered as he chose (above), a check that lets the browser in by itself within 10 s counts as read |
| Waits for you | the page wants to see a person, a sign-in, or an answer about cookies he has not given |
| Refused | the site says no (401, 403, 451, "access denied"), its robots.txt says no, or it asked for a pause twice |
| Did not work | 404, no answer, a file |

- **A check never stops the list, and is never done by PKM.** The page is put aside, and with it the other addresses of that host, *unopened*. He opens one, does it himself, PKM notices, reads the page, closes
  it, and the others go on. Or he leaves them out: nothing waits for him. When the list is done he is told once, in one line that asks nothing.
- When a site does not let a person in either, because the window can be controlled (above): *By hand only*, do it there, *Agents can help*, then *Read it once more*. Whether the site accepts that is its decision.
- **So that few checks come up:** always the same browser with its own cookies; one page of a site at a time, at least 3 s between two (more when robots.txt asks for it), three sites at once; what a robots.txt
  forbids is not opened (rules for `PKM`, else for everybody); no page with a check is loaded again; a host that said no three times is left alone; `Retry-After` is kept to.
- **Who protects them** is recognised by what the page and its answer carry (Cloudflare, DataDome, Akamai, PerimeterX, Imperva, AWS WAF, Arkose, GeeTest, hCaptcha, reCAPTCHA) and stands in the table: whom to ask
  for permission. PKM does not call itself another browser or crawler to get in.
- **Access.** An agent asks once for the whole list; the yes holds for exactly these addresses, none of this computer or its network. It sees its own lists, and others only in a browser he lets it use. *Stop
  agents* ends it, and then only he lets it go on. Closing the browser, *By hand only* or a restart of PKM pause it; what is read stays.
- **Private.** Everything is in the browser's own folder under `.pkm` (`identities/<id>/lists/<list>`), for this user only, never where notes are shared, gone with the list or the browser. PKM's own list of what agents did names no
  address.

Measured with 300 addresses of our own made-up sites (`tests/perf/lists-scale.mjs`): 187 s, 114 cookie questions answered, 36 pages behind a check put aside; at most 631 MB, never two pages of a host at once.
His clicks: 150 when each page asks him, 28 with the list (one to open and one in the page, for 14 sites), none when he leaves them out. Real sites are slower and were not tried.

## Recording his own steps

*My steps › Record what I do* writes down what the user does in one browser, and repeats it with other values, without a model
(`src/record.ts`, `src/trackpage.ts` in the page, `src/recordbar.ts`; `src/repeats.ts`, `src/replay.ts`).

- **Only his click begins it** (`record.start`, `user:*` only; no agent and no plugin). It takes control: a browser that was by hand only is asked about in one
  line and opened again with the same pages; *By hand only* ends the recording and keeps what there is. Agents are out of this window
  meanwhile and are not asked about either (`USER_RECORDS`).
- **He sees it**: a red frame and a bar with *Pause*, *Undo* and *Stop* in the page, out of the page's reach. A tab that cannot show them is not recorded.
- **A step** has its start and end (milliseconds since 1970, one clock for everything), the call an agent would make for it (`act`, `navigate`, `tab`, `upload`), the element by
  several names (role and name, label, test id, the words around it, its row and column, its place among equals), its frames (also of other
  sites) and shadow roots, what was different afterwards, and one small picture of what he pressed and what stands around it; the rest of the page is cut off before anything is written. Ids in addresses and the values he entered become parameters: `{{Job name}}`.
- **Never recorded**: what is typed into fields for passwords, codes and cards (the step says only "you enter this yourself"), pages for signing in, for a code, for
  paying or with a check for people (it pauses and says so), tabs he hides from agents, PKM's own pages, other windows, and tokens in addresses. A page that
  shows a secret gets no picture.
- **Private from the first moment**: `privacy: "private"`, in the browser's own folder (`identities/<id>/shown/<recording>`), readable for his account only, never in GitHub Sync's set, gone with the recording or the browser. PKM's list of what was done names no title.
- **What he says meanwhile** belongs to `notes: [{ from, to, text, step? }]`; there is no speech model here. Another plugin of PKM's Voice can add to it through `pkm.realbrowser.record`.
  Each sentence goes to its step by itself; he can move, correct and remove it afterwards. Nothing said during a pause is kept. He can also write something at a step himself.
- **Repeating** finds each element by its names, waits for the thing itself instead of a time, and looks whether the step did what it did then. When something differs it stops,
  says at which step and why, and he chooses: try again from there, or do it himself and go on. What submits, sends, buys or deletes is asked each time, also by its words alone
  (*Create*, *Save*, *Deploy*), whatever the recording says.

- **He may talk meanwhile** (`src/hear.ts`, `extension/mic.*`). The microphone in the bar is off until his click; an agent and a plugin cannot turn it on. It is the one of the browser he works in, in a page of PKM's own
  extension that exists only while it listens: off means that this page is gone. Sound goes through memory to Voice (`pkm.speech` › `transcribe`, on his own computers) and is written nowhere; no event and no log has the
  words. It is off in a pause, on pages that are not recorded (signing in, codes, paying), after the end, and by itself ten seconds after PKM fell silent. When a sentence began is told by the sound itself, also when the
  model needs its time. It lands at the step he was at: the one he was doing, else the one he does while he speaks or right after, else the one just before. *Undo*, *not this one*, *pause*, *stop recording* (撤销, 这步不要, 暂停,
  结束记录), said alone, are the buttons. Voice takes this sound because `pkm.realbrowser.record` › `listening` says that he turned the microphone on. Real models with spoken, mixed sentences: `tests/perf/talk-real.mjs`
  (5 of 5 at the right step, times within 0.1 s; single words can be misheard, the pencil corrects them).
- **Names of the page that were heard wrong are put right**, by program. With each sentence Voice asks `listening` what stands on the page he works on (`names`: what can be used there and short texts that stand alone,
  nothing on a page for him alone); that is held in memory for this sentence and written nowhere. Then, also for a step that comes later, what he did within ten seconds counts (`pkm.speech` › `put`). The note
  gets `fixed: [{ was, now, at }]`: *My steps* underlines it, shows what was heard, and one click takes that back. How often it is right and wrong: `tests/perf/words.mjs`, numbers in Voice's DESIGN.md.
- **What changes each time** is found by the program: what he typed, chose, or picked in a list by its name. He ticks which of these are really different each time, gives them his own names,
  and sets what the others always are. Ids in addresses follow from the rest and are not asked.
- **A Recipe with one click** (*Keep as a Recipe*, `src/recipe.ts`): a private Recipe of PKM's Automation (`automations/<name>/automation.json`) with one step, `repeat_shown_steps`, whose steps are sentences
  he can read, with the machine's part beside each. It carries everything itself: no picture, no secret. My steps says whether it was already repeated with another value. Kept again after a change, it is the
  next version of the same Recipe.
- **`repeat_shown_steps`** (an Action of this plugin) runs in the browser it was shown in, in a tab of its own, without a model. Done is only what was seen. What is his (a password, a sign-in, a check for people)
  stops it with `permission`; he does it in the page, and *Go on* continues at that step in the same tab. When the page is different: `changed`, with *Go on from this step* and *I did this step*. A browser
  that is by hand only is not opened again behind his back. What submits, sends, buys or deletes is asked at that step; the Recipe's card names these effects.

Not yet: dragging is recorded and left to him; a page in another language than the one it was recorded in is not recognized.
Many random days of it, on pages that imitate big portals: `FROM=1 COUNT=30 node --test tests/perf/record-seeds.mjs`.

## Privileges and trust

`privileges: ["process", "unconfined", "approvals"]`. The browser is *you* browsing, not a plugin fetching: it must
not go through the kernel egress allowlist, and it is a GUI app. So the plugin runs unconfined (privilege
`unconfined`). It is installed from the official plugin source; the install consent lists these privileges and the
user grants them (there are no signatures: the trust is the official source plus that consent). Chromium keeps its own sandbox. CDP goes over
`--remote-debugging-pipe` (never a debugging port), relayed by `dist/launcher.js` through `pkm.process`; each window
is a kernel execution (lease heartbeat), so idle reaping never closes your browser.

**Lifecycle.** One browser per identity: launching a running identity (even twice at once) returns its window. A
window ends with its browser, `close`, the plugin or the kernel; when PKM is killed (no shutdown code runs) the
launcher's pipe closes and the browser goes down with it. The next activation removes what such windows left: private
identities (profile and proxy secret), the agent microphone and upload files, partial recordings.

## Views

Tools › Browser › **My browser** (`ui/index.html`). The user reads "browser" (浏览器); "identity" is the word of the code and
of the agents' tools. The list on the left; on the right the chosen one, with one main action: **Open** when it is
closed, **Show window** when it is open in its own window (the page's title and address, its other tabs, no picture), the
page itself (below) where there is no window to look at: a computer without a desktop, a browser opened without a window
("…" menu), a window seen from a paired device. **Close** and a "…" menu (open here, mute, rename, duplicate, bookmarks,
delete) are at the top; below them, when it applies, "Pretends to be in: …" with **Turn off**, and what agents do with
**Take over** / **Hand back** (`handoff.take|resume`: while the user has it every agent call answers `handoff`) and **Stop agents**.
- **Page**. **Privacy**: the country to pretend to be in (none by default; details folded), the proxy, whether they fit
  together, what websites see, site permissions. **Data**: activity, history, downloads, cookies, site storage, network.
  **Agents**: allow them for a time (pages only; more on request), the sites they may open, recordings, what they did.
  **More**: details (memory, contents, which browser opens it), sound and camera, sound devices.
- The panel of these lists (`#inspector`) is one element that moves to where it is opened; closed boxes load nothing.

**Hidden browsers** (`src/memory.ts`) are looked at every 30 s: one over 1.5 GB (its whole process tree) for 3 minutes and
idle for 2 is restarted with the same profile, window id, grants, pages and session cookies, at most once an hour; one that nobody looked at,
no agent used and none may use for an hour is closed, and its pages come back when it is opened. Not while an agent call
runs, a tab waits for the user, a text is unsent, something plays, records or downloads; never a private one. The user's own
windows are only measured. `sessionStorage` does not survive a restart, and tab ids change.

**The page, shown here** (`view.frame` / `view.input` / `view.navigate` / `view.tab` / `view.fit` / `view.selection`) is a browser:
- The page fills the pane under the tab strip, the address row and the bookmarks bar, drawn on one canvas
  (`ui/bc-viewport.js`: frames decoded off the DOM, so no flicker; letterboxed only when not fitted). **Fit** (default
  for windows shown inside PKM) lays the pages out at the pane's CSS size and pixel ratio
  (`Emulation.setDeviceMetricsOverride`, screen at least 1920×1080) and restarts the screencast at that size when the
  pane is resized; a headed window keeps its own size. **Full panel** hides the header, parts and toolbars (the tabs
  and the page stay; a button brings them back).
- Mouse (drags carry the held button, double-clicks), wheel, keys (down/up), IME text (one text event at
  `compositionend`) and paste go to the page while it has the focus; **Escape** gives the keys back to PKM
  (Shift+Escape sends Escape); Ctrl+C / X also copy the page's selection.
- **Tabs** (`ui/bc-strip.js`): title, icon (fetched by the browser itself through the identity's proxy and handed to
  the view as `data:`; the view never loads anything from the web), loading spinner, sound indicator, the agent
  driving it (robot; amber line while its call runs); new (+, Ctrl+T), close (×, middle click, Ctrl+W), switch (click,
  Ctrl+Tab, Ctrl+1…9), reorder by drag (Ctrl+Shift+←/→), reopen closed (Ctrl+Shift+T, at its old place), duplicate,
  close others. Pages opened with `target=_blank` / `window.open` become tabs next to their opener, in front. Only
  the active tab streams frames. Some keys are the host browser's own (Ctrl+T / W in Chrome's window): use the buttons there.
- **Bookmarks** per identity, plus a folder **Shared by all identities**: the ☆ in the address field (Ctrl+D: add,
  edit, move, remove), the bar (Ctrl+Shift+B; folders open as menus; » when they do not fit; drag to reorder or into a
  folder; right-click: open, open in new tab, edit, add folder, delete), and the manager (search, edit, folders,
  import / export the HTML bookmark file every browser reads, import from Chrome / Edge / Chromium / Brave on this
  computer: PKM lists their profiles' `Bookmarks` files and reads only the one you pick, after saying how many it holds).
- The **inspector** beside the page, also the **Activity and data** part. Beside the page it is closed until you open it
  (toolbar); ✕ in its header, the toolbar, the divider's button or, in a narrow pane where it floats over the page, Escape
  close it. 320 px or the width you drag, at most a third of the pane; choice and width are kept (`layout.json`). Closed,
  it loads nothing; open, only what changed is drawn:
  - **Activity**: one timeline per identity — agents' tool calls (who, what, which tab, outcome), your own
    browsing (one row per visit; its redirects and sign-in steps open on a click), downloads and data actions —
    filtered by who (all / agents / me) and tab.
  - **Cookies**: domain, name, value (masked; reveal shows one, copy goes through PKM's secret clipboard with a
    confirmation, both audited), path, expiry, HttpOnly / Secure / SameSite, size; filter; add, edit (keeping the
    value), delete; import (shows the count and sites first) / export JSON or `cookies.txt` (after a confirmation);
    clear site data (cookies, storage, caches, service workers of one site); clear all.
  - **Storage** of the open sites: localStorage / sessionStorage (count, size; keys listed, values masked until
    revealed), IndexedDB databases, space used per kind; clear.
  - **History** (per tab, who), **Downloads** (who; a window shown inside PKM keeps its files while open: save a
    copy), **Network** (recorded only while it is open; the latest 1000 requests, at most 4 MB: method, status, type, size, time, who, address;
    filter; HAR export after a confirmation, without cookies and authorization headers unless ticked).
  - **Permissions** per site (location, notifications, camera, microphone, clipboard, MIDI, storage): your choice
    (ask / allow / block, applied at once and at every launch) and what the open pages see.
  - **What websites see**: the emulation in effect (proxy and exit, country, languages, time zone, location, WebRTC,
    page size, User-Agent) and what a site reads now (in an isolated world the page cannot see: time zone, languages,
    User-Agent and client hints, screen, window, hardware, WebGL, a canvas hash, the automation flag, permissions),
    each compared with the identity's settings.
  - **Audio devices**: the identity's devices and choices, this computer's speakers and microphones (PulseAudio /
    PipeWire), the devices a page sees.
  Addresses of sign-in pages are kept without their parameters.
  Nothing leaves the machine: history, downloads and the network log stay in PKM; exports happen only on a click.
A browser without a window (headless) is shown here, so it works on a machine without
a desktop (Remote-SSH) and through the web UI. At most 20 pictures a second, a sharp one at rest, none while nothing
changes; they stop at once when another part or page of PKM shows (`view.stop`), else 5 s after the view stops asking.
**The user's own window** is not mirrored: `window.current` says what it shows, `window.front` brings it to the front; only
a paired device can look at it here, and it never gets another page size. The engine
download is offered with its size; nothing starts without a click.
11 locales; UI kit; `check-ui` clean.

### What a window costs

A window nobody looks at and no agent drives has its tabs attached over the pipe and nothing else: no DevTools domain is
enabled, no frame or worker is attached or paused. `src/window.ts` gives more only while somebody needs it (`hold` /
`release`): page events for the live view, agents and muting; network events for the open Network part and for agents that
wait for network idle. An identity with an emulation has every frame and worker paused for the moment it takes to apply
it. `node tests/perf/attach.mjs` (what each kind of attachment costs), `window.mjs` (CPU and memory through PKM) and
`live.mjs` (the live view) measure it.

## Agents (MCP)

Every tool is exposed by the kernel MCP gateway as `pkm_realbrowser__<tool>`. **Nothing works until the user grants
access** in the view: per identity or per window, 1–240 min (`maxGrantMinutes`), kinds `control` (always),
`audio`, `cookies`. While granted, the window says "Agent Controlled" or "Agents can help" (below) and the view shows a robot icon; one click revokes. Without a grant a tool answers
`{ code: "ACCESS_REQUIRED", needs }` and the view gets `realbrowser.access.requested`. Every call is audited
(`audit.jsonl`, typed text and cookie values redacted).

| Tool | Arguments | Notes |
|---|---|---|
| `identities` | — | names, countries, proxy, current grants (no secrets) |
| `windows` | — | open windows; tabs only for granted windows (`targetId` = tabId, url, title, index, active, loading, audible, the agent driving it) |
| `bookmarks` | `identity \| window, query?, limit?` | read only: the identity's bookmarks and the shared ones (title, url, folder) — "open my X bookmark"; needs a grant for the identity |
| `open_window` | `identity, url?, audio?, headless?` | needs an identity grant (`audio` grant for `audio: true`) |
| `close_window` | `window` | |
| `tab` | `window, action: list\|new\|activate\|close\|move, tabId?, url?, index?` | the tab an agent drives shows in the user's tab strip |
| `navigate` | `window, tabId?, url \| action: back\|forward\|reload` | takeover check after loading |
| `snapshot` | `window, tabId?, what: snapshot\|accessibility\|text, screenshot?` | elements with `ref`s; `screenshot: true`: PNG as MCP image + blob |
| `act` | `window, tabId?, actions[], approval?` | `click`, `double_click`, `right_click`, `move` (x,y \| ref \| selector, `modifiers`), `drag` (path \| from/to), `scroll`/`wheel` (dx, dy), `type` (text, ref/selector, clear), `choose` (ref/selector of a menu, its button or a list; option: the words of the entry), `keypress` (keys, e.g. `["CTRL","L"]`), `wait` (ms), `navigate` (url) — CDP `Input.dispatchMouseEvent` / `dispatchKeyEvent` |
| `wait` | `window, tabId?, selector? \| text? \| navigation? \| networkIdle?, timeoutMs` | |
| `read` | `window, tabId?, what: text\|links, selector?` | |
| `upload` | `window, tabId?, ref\|selector, files: [{path}]` or `[{name, base64 \| blob}]`, `approval?` | `DOM.setFileInputFiles`; `path`: a file of the user's, its folder allowed for that site for an hour (`uploads.ts`) |
| `downloads` | `window, guid?` | while granted, downloads land in the window folder; `guid` → the file as a blob, also in `structuredContent` (for `save_download`) |
| `cookies_get` | `window, url?\|domain?, includeValues?` | values only with the `cookies` grant |
| `cookies_set` | `window, cookies[]` | `cookies` grant |
| `audio_capture` | `window, tabId?, action: start\|read\|stop, format: wav\|webm, captureId` | `audio` grant + window opened with audio; `read` = chunk since last read; `stop` = recording (blob + MCP audio) |
| `audio_inject` | `window, tabId?, base64 \| blob` (PCM WAV) | the agent microphone is live: heard at once while the page listens, otherwise when it opens the microphone; several calls play back to back; returns `listening`, `queuedSeconds` |
| `audio_say` | `window, tabId?, text, voice?, lang?` | text-to-speech through an installed `pkm.speech` provider (`synthesize {text, format: "wav", voice?, lang?}` → `{blob \| base64}`), queued like `audio_inject`; `NO_SPEECH_PROVIDER` without one |

**Who drives it, and hidden tabs.** `src/control.ts` is the only place that knows: a call of an agent counts from its start until a
minute after its end, a job of another PKM plugin while it renews, a recording while it runs. `src/acting.ts` stands before every DevTools
command of an agent: access, tab not hidden, "Agent Controlled" shown and read back; else nothing is sent (`LABEL_NOT_SHOWN`).
The label is in the browser's frame, by our extension (`extension/`: may group tabs, cannot read pages; loaded for each run over the
DevTools pipe), or in the page where that cannot run. It is renewed every 10 s and runs out after 30 s without PKM. A page can draw a
false label or cover the one in the page: *My browser* shows the same state from the same source, and counts.
The eye hides a tab: every agent call on it answers `TAB_HIDDEN`, one under way gives nothing, lists say "hidden by the user". Only the
user ends it. Tabs opened from it start hidden. Pages of the browser itself (`chrome://…`) are not for agents either (`BROWSER_PAGE`).
**Permissions of PKM's** (kernel 0.4.0, `src/permission.ts`): every call asks the kernel (`pkm.authorize`) for `realbrowser.access` {kind} on the
browser's name, `realbrowser.navigate` on the host or site, `realbrowser.upload` {folder}, `realbrowser.submit`. Nothing of a permission is
kept here; `pkm.permission.changed` stops running calls. `ACCESS_REQUIRED` names the missing `line`. With an older PKM only the grants here count.
**Web search** (`web_search`, `read_pages`; `src/search.ts`, `src/engines.ts`, `src/resultspage.ts`): a visible browser, one tab, a person's pace, a limit
per hour. The engine is the user's choice (DuckDuckGo, Bing, Google, or an own address with `{query}`). **Some engines do not want automatic queries in their
terms: the user decides whether to use them.** Nothing hides what the browser is. A check for people, a sign-in, or a cookie question without a standing answer (above) ends the search and is
the user's (`src/attend.ts`); no other engine is tried unless he says so. (Tried by hand in December 2026, from a server: DuckDuckGo and Bing answered; Google showed its check at the first query.) Results are read by structure (a linked heading, an address, some words), then by links with the
words around them; a page that cannot be read is the error `RESULTS_NOT_READABLE`, never an empty list. The one yes is `realbrowser.search` on `web`: any query,
and pages on hosts a search found. Another host asks (an address can carry something out); addresses of this computer and its network are refused.
Queries are not in PKM's audit; answers are kept 10 minutes in memory for the same agent.

**The user drives** (framework/CONTRACTS.md): `Attend` raises one `pkm.attention` item per matter within a second, notices by itself when it is done, and publishes
`realbrowser.takeover` {id, state, kind, what, window, tab, knownAt, notifiedAt}. In a job of Desktop Control the job tells the user; it gets `handoff` and, when done, `done`.

**Jobs of Desktop Control** (`pkm.realbrowser.job` v1, `src/job.ts`, `src/jobpage.ts`): tabs the job opened itself, on the sites and with
the folders it named; no other access. `blind` answers from memory which browser windows show a hidden tab.
`open` with `where: "open"` goes on in a tab that shows the page (`src/pages.ts`: same address, else same page with another query; the one in
front, the one of the last job, the latest). A tab with the user's own work in it is `protected`; text that a page's own framework writes back
into its fields' attributes cannot be told from what the page came with. In a tab or window on the screen a job clicks inside the page, because a real mouse press would take the focus; in a tab of its own behind his
it uses the real mouse. `point` draws frames and PKM's pointer in DevTools' overlay (`src/highlight.ts`), so neither the page nor `see` has them.
`picture` is a small JPEG for this computer's screen, kept nowhere. A review's lines are compared with the page before the click.

`sent` of a click is proof, not hope: `yes` only when the element itself got its click, `no` when it was gone or the click fell elsewhere (that one is
stopped), `unknown` when it was pressed but replaced before the click, or the page showed nothing: look before pressing again.
Downloads (`src/fetching.ts`): `expect {tab, folder, name}` before the click, `got {expect}` until it is saved. The file belongs to the job when its
tab, a frame in it or a tab it opened started it; it is written into this plugin's folder and moved by `src/saver.ts` (a `pkm.process` child).
Folders come only with `allow {saveTo}`, the user's choice. `begin {look: true}`: a job that can only look.

**Updates**: when this plugin is replaced while PKM runs, `letGo` / `adopt` (`src/window.ts`) hand the running browser's pipe to the new version;
nothing an agent was allowed goes along.

Other PKM plugins: `pkm.realbrowser.control` v1 `attach {window, job, ms}` / `detach {window, job}`, `hidden` (process and place of
windows that show a hidden tab).

**New sites need the user.** An agent may stay on the sites the window shows and on sites approved for the identity
(per identity, in memory like grants). `navigate`, `tab new`, `open_window url` to another site, and links, redirects
and forms that lead there during `act` (main-frame document requests are answered `204 No Content` in the browser:
nothing is sent, the page stays) return `{status: "approval-required", code: "APPROVAL_REQUIRED", blocked: {site, url},
approvalId, hint}` through the kernel decision point (action `realbrowser.navigate`, resource the site, approval bound
to the site); once approved, `navigate` with `approval`. A refused approval is no receipt: the agent is asked again.
New tabs a page opens on an unknown site during an agent's batch are closed and reported. A grant may say
`sites: "any"` (no asking) or list sites approved up front; the user also adds and removes sites (`sites.*`). The site
is the registrable domain (two labels, three for `xx.co.uk`-style domains), the host for IP addresses.

**Credentials.** `act` action `credential_fill {ref | selector | x, y, credentialRef: "<credential id>[#field]"}` asks the
Credentials plugin (`pkm.credentials` `inject`, scoped to the page's host and the acting agent; the broker asks the
user on first use: `approval-required` with its approval id) and types the value into the field. The value is never in
a result, the audit or a snapshot.

Tools that act on a tab take `tabId` (the `targetId` of `windows` / `tab list`; `tab` is the older name); without it
the window's active tab. Every call is recorded with its identity and tab: the user sees it on the tab and in the
identity's activity timeline.

Errors are tool results with `isError` and `{error, code, needs? | hint?}`: `ACCESS_REQUIRED`, `NO_WINDOW`,
`INVALID_ARGUMENT`, `AUDIO_NOT_ENABLED`, `NO_SPEECH_PROVIDER`, `NO_ELEMENT`, `NOT_AVAILABLE`, `NO_DISPLAY`, `FAILED`.

Rules (as `pkm.browser`): submit/send/purchase/delete-like actions (always; no setting switches it off) return
`approval-required` until the user approves through the kernel decision point (`pkm.authorize`, action
`realbrowser.submit`, bound to the preview); login, MFA, captcha and payment pages (always) put the tab in
`handoff` until the user resumes it in the view. Agents never get saved passwords: only `http(s)`/`about:blank` are
navigable (no `chrome://`), snapshots mask password fields, there is no script evaluation tool.

`pkm.computer` v1 provider, environment `realbrowser`: `session.open {environment, profile: <identity id>}` opens a
tab in that identity's window (grant required), `observe`, `act`, `session.close`.

## Capabilities

- `pkm.realbrowser` v1 — the view's API, **user only** (`user:*` actors): `state`, `engine.status|download|remove`,
  `identities.create|update|program|rename|clone|delete|preset`, `proxy.parse|set|check`, `consistency`, `launch`, `close`,
  `mute`, `cookies.export|import|clear|count`, `pages.get|open|done`, `grants.list|grant|revoke` (`grant {…, sites?: "ask" | "any" | [sites]}`),
  `sites.list|add|remove`, `layout.set`, `identities.holds`, `window.current|front|memory|restart`,
  `view.frame|input|navigate|tab|fit|selection|stop`, `cookies.list|value|set|delete|preview`, `site.clear`,
  `storage.summary|items|value|clear`, `history.list|clear`, `downloads.list|get|clear`, `network.list|stop|clear|har`,
  `permissions.list|set`, `inspect.emulation`, `audio.devices`, `activity.list`,
  `bookmarks.get|add|update|remove|move|search|export|import|sources|importBrowser`, `audit.list`, `recordings.list|get|delete`, `handoff.take|resume`, `portal.targets|open`,
  `cleanup.plan|purge`,
  `record.start|state|pause|resume|undo|stop|list|get|picture|rename|step.remove|note|input|step.address|recipe|delete|replay|run|run.stop` (`start` and `replay` take a `window` or an `identity`).
- `pkm.realbrowser.app` v1 (`src/apps.ts`): for other plugins of PKM (`pkm.*`), each for one browser and one site of the list in the
  code (`teams`). `ask {site, browser?}` puts a card in Needs You (action `realbrowser.app`); without `browser` one is made after
  the yes, with Edge where it is installed. `state {memory?}` (`memory`: private memory by process, `readMarksStopped`, `stopped`: closed for its memory), `browsers` (names, to choose), `open` (hidden, kept open), `show` (as a
  window), `close`, `rest` (an empty page until `open`), `end`, `run {script, args, timeoutMs}`: the text of a function, in an isolated world of the page, only while the app
  is shown; at most 400 kB of plain data, refused with a token in it. `open` takes `full` (also what
  `lean.ts` leaves out) and `measure` (count what the page loads). Writing is a second permission (`ask.write`, action `realbrowser.app.write`; `end.write`):
  `write.start {to, text}` lets out one message with exactly this text to exactly this chat, `write.type`, `write.clear`, `write.state {id, end?}`;
  `mark.start {to, kind, message}` and `mark.state` one read or unread mark; `wake {on}` counts the page as shown for a moment. Event `realbrowser.app.changed {plugin}`. Pages outside the
  site and its sign-in are stopped before a request; requests that mark something as read or unread, and everything the app would send as a message, are answered here and not sent, also those of
  workers; the window is minimized, so its page counts as hidden, except while its picture is shown in PKM; new tabs are closed; agents, grants and `pkm.computer` are refused.
- `pkm.realbrowser.record` v1: only for `pkm.voice`, and only when the user himself speaks. `listening {}` → `{on}` (his microphone in the bar is on), `status {}` → `{recording: {id, state, why?, steps, last?} | null, now, clock}`;
  `note {recording?, from, to, text}` → `{kept, id?, step?}` (until a minute after the end); his spoken commands `pause`, `resume`, `undo`, `drop {at?}` ("not this one"), `stop`:
  the same functions as the buttons. There is no `start`. Event `realbrowser.record.changed {id, state, steps}`.
- `pkm.cleanup` v1 (multi) — `plan` → `{ items: [{ id: engine|identities|recordings, bytes, count? }] }`,
  `purge { items }`; the marketplace's uninstall dialog offers these separately, with sizes.

## Portal

On a machine without a desktop (Linux over Remote-SSH: no `DISPLAY`/`WAYLAND_DISPLAY`) Open shows the pages in PKM
(headless, used in the live view, which reaches you wherever the view does: the VS Code window, the web UI). A headed `launch` there answers that it cannot show a window and names your
Portal-connected Windows/macOS PKMs; **Open on …** opens the Browser view there (`pkm.portal vscode.run
personalKnowledge.openEntry`), where you launch. Identities live on the machine that runs the browser.

## Settings

`ipEcho`, `engineMirror` (machine; the pinned SHA-256 still decides), `recordingRetentionDays` (7),
`maxGrantMinutes` (240), and for web search `searchEngine`, `searchAddress`, `searchBrowser`, `searchesPerHour` (60).

## Data

```
<plugin data>/engine/<version>-<platform>/        the engine (+ .pkm-engine.json)
<plugin data>/identities/<id>/identity.json       settings (no secrets)
<plugin data>/identities/<id>/profile/            Chromium profile of the program that opened it first
<plugin data>/identities/<id>/profile-<program>/  the profile of another program it was switched to
<plugin data>/identities/<id>/bookmarks.json      the identity's bookmarks
<plugin data>/identities/<id>/activity.json       pages visited and downloads (2000 / 200 newest)
<plugin data>/layout.json                         the view: inspector open or closed, its width
<plugin data>/bookmarks-shared.json               bookmarks shared by all identities
<plugin data>/windows/<id>/{mic.wav,downloads,uploads}
<plugin data>/recordings/<id>.{wav,webm,json}     agent recordings (retention)
<plugin data>/identities/<id>/shown/<recording>/{recording.json,*.jpg}   his own recorded steps and their pictures, until he deletes them
<plugin data>/audit.jsonl                         agent activity
```

## Build and test (inside this folder)

`npm run build` (tsc, esbuild → `dist/index.js`, `dist/launcher.js`, pin) · `npm test`. The eye for Windows (`eye/`, Rust) is built with `node scripts/build-eye.mjs` into
`bin/win32-x64/` and tried under Wine with `tests/perf/eye-wine.mjs`, at a window that answers like a browser's. Unit tests
(`tests/unit.test.mjs`) need only Node and esbuild. End-to-end tests start a real kernel (`PKM_KERNEL_BIN`,
`PKM_PLUGIN_HOST`, `PKM_UI_SHELL`; default: this monorepo's builds) and the engine, downloaded once by the plugin's own
code into `$PKM_REALBROWSER_ENGINE_CACHE` (default `~/.cache/pkm-realbrowser-test`; Linux x64): `install` (consent and
cleanup), `browser` (an app that waits for a service, shared, dedicated and nested worker and a cross-site frame, with and
without an emulation; a hidden browser restarted for its memory; one profile per program, also for a browser from 0.8.0; no DevTools domain enabled for an unwatched window; proxy routing, emulation, cookies, MCP agent flow, new-site approvals, credential_fill), `audio` (tone capture; the live microphone: queued, live, text-to-speech through a fixture `pkm.speech` provider; no
fixed sleeps — every step waits for what the page or recording shows), `apps` (a plugin's browser: one site, one yes, reads, limits after a restart, agents refused), `lifecycle` (one browser per identity, SIGKILL
of the kernel leaves no browser, cleanup at the next start),
`ui` (My browser as its user meets it: nothing to set up with Edge, a name and one click, the own window in words, agents,
turning a country off, every part at 340 px, delete, a paired device; which program opens it, switching, what Edge does by itself; a computer without a desktop or browser; uninstall; `PKM_SCREENSHOTS=<dir>` saves screenshots;
needs Playwright), `inspector` (against local pages that set cookies, storage and an IndexedDB database: the fitted
page wide / narrow / full panel, no blank frames, keys, IME text and Escape; tabs: +, Ctrl+T, target=_blank,
Ctrl+1, drag, Ctrl+W, Ctrl+Shift+T; an MCP agent's call on a tab shown on it and in the timeline; bookmarks: Ctrl+D, bar,
Ctrl+Shift+B, manager, HTML import / export, shared folder, the agent tool; every inspector part; en and zh-hans; the inspector's panel: closed by default, each way to close it, remembered,
narrow, no redraw while idle; the user's own window not mirrored, no pictures while nobody looks: `support/spy.mjs` logs
what the browser is told). `PKM_TEST_SCRATCH=<dir>` puts the tests' scratch folders there instead of the OS temp dir.
