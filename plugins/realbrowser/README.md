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
  **consistency panel** (time zone, language, location vs country; exit country; WebRTC) including what a site in the
  active tab actually sees.
- **Cookies**: export/import JSON (CDP shape, also EditThisCookie/Cookie-Editor exports) and Netscape `cookies.txt`;
  clear. A closed identity is opened headless for a moment (cookie stores are encrypted per OS).
- **Audio**: speakers and microphone work normally; per identity: start muted, output/input device (Linux:
  `PULSE_SINK`/`PULSE_SOURCE`, plus Chromium's default capture device preference), microphone/camera defaults and
  per-site choices; mute a running window.
- **Engine**: Chrome for Testing 159.0.8154.112, pinned per platform (SHA-256 and size in `src/engine.ts`), downloaded
  from `storage.googleapis.com` **only after you confirm its size** (`engine.download {confirmBytes}` must equal the
  pinned size), verified, unpacked into the plugin's data (`engine/<version>-<platform>/`). Or use an installed
  Chrome/Edge/Chromium per identity (`engine: "system"`).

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

Tools › **Browser** (`ui/index.html`, `"preview": true` until approved): identities on the left (flag, proxy status,
running, agent badge); on the right the identity with Launch (optionally **Inside PKM**) / Close / Mute / Rename / Clone
/ Delete and six parts: Overview (facts, consistency, the **session list**: each tab with a small screenshot, its
handoff and a Show live button, and the window's recent agent actions), **Live view**, Network and location, Cookies,
Audio and devices, Agent access (grants with the new-sites choice, sites agents may open, agent audio, recordings,
activity).

**Live view** (`view.frame` / `view.input` / `view.navigate` / `view.tab`): the tab as a screencast (CDP
`Page.startScreencast`, JPEG, long-polled by the view: an answer as soon as a newer frame exists), the user's mouse,
wheel and keys sent back (`Input.dispatch*`), tabs, an address field, back / forward / reload. **Inside PKM** launches
the identity headless and shows it here: no separate window, so it works on a machine without a desktop (Remote-SSH)
and through the web UI. The screencast stops 10 s after the view stops asking. The engine download is offered with its size; nothing starts without a click.
11 locales; UI kit; `check-ui` clean.

## Agents (MCP)

Every tool is exposed by the kernel MCP gateway as `pkm_realbrowser__<tool>`. **Nothing works until the user grants
access** in the view: per identity or per window, 1–240 min (`maxGrantMinutes`), kinds `control` (always),
`audio`, `cookies`. While granted, every page shows a red badge ("A PKM agent may control this window"; "recording"
while audio is captured) and the view shows a robot icon; one click revokes. Without a grant a tool answers
`{ code: "ACCESS_REQUIRED", needs }` and the view gets `realbrowser.access.requested`. Every call is audited
(`audit.jsonl`, typed text and cookie values redacted).

| Tool | Arguments | Notes |
|---|---|---|
| `identities` | — | names, countries, proxy, current grants (no secrets) |
| `windows` | — | open windows; tabs only for granted windows |
| `open_window` | `identity, url?, audio?, headless?` | needs an identity grant (`audio` grant for `audio: true`) |
| `close_window` | `window` | |
| `tab` | `window, action: list\|new\|activate\|close, targetId?, url?` | |
| `navigate` | `window, tab?, url \| action: back\|forward\|reload` | takeover check after loading |
| `snapshot` | `window, tab?, what: snapshot\|accessibility\|text, screenshot?` | elements with `ref`s; PNG as MCP image + blob |
| `act` | `window, tab?, actions[], approval?` | `click`, `double_click`, `right_click`, `move` (x,y \| ref \| selector, `modifiers`), `drag` (path \| from/to), `scroll`/`wheel` (dx, dy), `type` (text, ref/selector, clear), `keypress` (keys, e.g. `["CTRL","L"]`), `wait` (ms), `navigate` (url) — CDP `Input.dispatchMouseEvent` / `dispatchKeyEvent` |
| `wait` | `window, tab?, selector? \| text? \| navigation? \| networkIdle?, timeoutMs` | |
| `read` | `window, tab?, what: text\|links, selector?` | |
| `upload` | `window, tab?, ref\|selector, files: [{name, base64 \| blob}]` | `DOM.setFileInputFiles` |
| `downloads` | `window, guid?` | while granted, downloads land in the window folder; `guid` → blob |
| `cookies_get` | `window, url?\|domain?, includeValues?` | values only with the `cookies` grant |
| `cookies_set` | `window, cookies[]` | `cookies` grant |
| `audio_capture` | `window, tab?, action: start\|read\|stop, format: wav\|webm, captureId` | `audio` grant + window opened with audio; `read` = chunk since last read; `stop` = recording (blob + MCP audio) |
| `audio_inject` | `window, tab?, base64 \| blob` (PCM WAV) | the agent microphone is live: heard at once while the page listens, otherwise when it opens the microphone; several calls play back to back; returns `listening`, `queuedSeconds` |
| `audio_say` | `window, tab?, text, voice?, lang?` | text-to-speech through an installed `pkm.speech` provider (`synthesize {text, format: "wav", voice?, lang?}` → `{blob \| base64}`), queued like `audio_inject`; `NO_SPEECH_PROVIDER` without one |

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

Errors are tool results with `isError` and `{error, code, needs? | hint?}`: `ACCESS_REQUIRED`, `NO_WINDOW`,
`INVALID_ARGUMENT`, `AUDIO_NOT_ENABLED`, `NO_SPEECH_PROVIDER`, `NO_ELEMENT`, `NOT_AVAILABLE`, `NO_DISPLAY`, `FAILED`.

Rules (as `pkm.browser`): submit/send/purchase/delete-like actions (`confirm` setting) return
`approval-required` until the user approves through the kernel decision point (`pkm.authorize`, action
`realbrowser.submit`, bound to the preview); login, MFA, captcha and payment pages (`takeover` setting) put the tab in
`handoff` until the user resumes it in the view. Agents never get saved passwords: only `http(s)`/`about:blank` are
navigable (no `chrome://`), snapshots mask password fields, there is no script evaluation tool.

`pkm.computer` v1 provider, environment `realbrowser`: `session.open {environment, profile: <identity id>}` opens a
tab in that identity's window (grant required), `observe`, `act`, `session.close`.

## Capabilities

- `pkm.realbrowser` v1 — the view's API, **user only** (`user:*` actors): `state`, `engine.status|download|remove`,
  `identities.create|update|rename|clone|delete|preset`, `proxy.parse|set|check`, `consistency`, `launch`, `close`,
  `mute`, `cookies.export|import|clear|count`, `grants.list|grant|revoke` (`grant {…, sites?: "ask" | "any" | [sites]}`),
  `sites.list|add|remove`, `sessions {identity?}` (windows, tabs with JPEG thumbnails, recent agent actions),
  `view.frame|input|navigate|tab`, `audit.list`, `recordings.list|get|delete`, `handoff.resume`, `portal.targets|open`,
  `cleanup.plan|purge`.
- `pkm.cleanup` v1 (multi) — `plan` → `{ items: [{ id: engine|identities|recordings, bytes, count? }] }`,
  `purge { items }`; the marketplace's uninstall dialog offers these separately, with sizes.

## Portal

On a machine without a desktop (Linux over Remote-SSH: no `DISPLAY`/`WAYLAND_DISPLAY`) the Browser view launches
identities **inside PKM** (headless, shown and used in the live view, which reaches you wherever the view does: the
VS Code window, the web UI). A headed `launch` there answers that it cannot show a window and names your
Portal-connected Windows/macOS PKMs; **Open on …** opens the Browser view there (`pkm.portal vscode.run
personalKnowledge.openEntry`), where you launch. Identities live on the machine that runs the browser.

## Settings

`ipEcho`, `engineMirror` (machine; the pinned SHA-256 still decides), `recordingRetentionDays` (7), `confirm`,
`takeover`, `maxGrantMinutes` (240).

## Data

```
<plugin data>/engine/<version>-<platform>/        the engine (+ .pkm-engine.json)
<plugin data>/identities/<id>/identity.json       settings (no secrets)
<plugin data>/identities/<id>/profile/            Chromium profile
<plugin data>/windows/<id>/{mic.wav,downloads,uploads}
<plugin data>/recordings/<id>.{wav,webm,json}     agent recordings (retention)
<plugin data>/audit.jsonl                         agent activity
```

## Build and test (inside this folder)

`npm run build` (tsc, esbuild → `dist/index.js`, `dist/launcher.js`, pin) · `npm test`. Unit tests
(`tests/unit.test.mjs`) need only Node and esbuild. End-to-end tests start a real kernel (`PKM_KERNEL_BIN`,
`PKM_PLUGIN_HOST`, `PKM_UI_SHELL`; default: this monorepo's builds) and the engine, downloaded once by the plugin's own
code into `$PKM_REALBROWSER_ENGINE_CACHE` (default `~/.cache/pkm-realbrowser-test`; Linux x64): `install` (consent and
cleanup), `browser` (proxy routing, emulation, cookies, MCP agent flow, new-site approvals, credential_fill), `audio` (tone capture; the live microphone: queued, live, text-to-speech through a fixture `pkm.speech` provider; no
fixed sleeps — every step waits for what the page or recording shows), `lifecycle` (one browser per identity, SIGKILL
of the kernel leaves no browser, cleanup at the next start),
`ui` (the view in the shell including the session list and the live view; `PKM_SCREENSHOTS=<dir>` saves screenshots;
needs Playwright). `PKM_TEST_SCRATCH=<dir>` puts the tests' scratch folders there instead of the OS temp dir.
