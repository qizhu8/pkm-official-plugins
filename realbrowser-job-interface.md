# Real Browser as a way to act for Desktop Control: the interface

Version 1, 2026-12-28. Real Browser (0.9.2-beta.4, part A) provides it, Desktop Control (0.6.0-beta.5, part B) calls it.
Desktop Control owns the job, its panel, its questions and its one permission. Real Browser shows nothing about jobs except its badge.

**Capability** `pkm.realbrowser.job`, major 1, in `provides.capabilities`. Every method is refused with `NOT_DESKTOP` unless the kernel
says the caller is `pkm.desktop` (`info.caller === "pkm.desktop"`; never an argument). It is no tool: agents do not see it.
Desktop Control requires it with `optional: true`.

Errors: a thrown `Error` whose message begins with its code: `CODE: words for a person`. Anything that can happen in normal work is
no error but a `status` in the reply. Deadlines: the caller's; a call answers within it, with `status: "timeout"` where it waits.

## Who asks, and one yes

| Method | Arguments | Reply |
|---|---|---|
| `windows` | `{}` | `{windows: [{window, browser, title, pid, hiddenShown, tabs: [{tab, url, title, active, hidden}]}]}`. All open windows, also those agents have no access to. Of a hidden tab `url` and `title` are `""`. |
| `begin` | `{job, title, windows: [window], sites: [host], folders: [path]}` | `{who: {actor, label}, windows: [{window, browser}], expiresAt}` |
| `allow` | `{job, by, at}` | `{until}` |

- `job`: the id of the Desktop Control task (uuid). `begin` is called **while the agent's own call is still running**; Real Browser takes who
  asks from the kernel (`info.origin ?? info.actor`) and keeps it for everything of this job (audit, activity, badge). Desktop
  Control sends no name. `begin` gives no access. Without `allow` it expires after 30 minutes.
- `allow` follows the user's click on Desktop Control's card, which names the browser, the sites and the folders. `by`:
  `user:screen` | `user:click` | `approval:<id>`. From then on the job may use tabs **it opened itself** in these windows, open these
  sites, and upload files that lie directly in these folders to these sites. Real Browser asks nothing for that. Nothing more: no other tabs, cookies,
  history, downloads. It ends with `end`, when `renew` stops coming, or when the user revokes access in My browser.
- Errors: `NO_WINDOW`, `BAD_FOLDER` (the rules for uploads that Real Browser has), `NO_JOB`, `OWNED` (a plugin's hidden browser).

- **With kernel 0.4.0** (`pkm.permissions` `task.*`, branch work/phone-approve): take your own `asker` in `begin` (`task.asker {}`; the token belongs to the
  plugin that asked for it, so mine is of no use to you). Directly before a reviewed click call `pkm.authorize check {action: "realbrowser.submit",
  resource: host, arguments: {url, actions: [{kind, label}], values: reviewed.shown}, asker, approval: reviewed.approval}`: the kernel uses up the user's yes and counts it. Any other
  answer than `allow` changes nothing for a click that comes with `reviewed` (the user allowed the job on Desktop Control's card, or the kernel is older).

## Holding it

| Method | Arguments | Reply |
|---|---|---|
| `open` | `{job, window, url}` | `{status: "ok", tab, url, title}` or `{status: "site", site}` |
| `renew` | `{job, ms}` (≤ 120000; called every 20 s, also while it waits or is paused) | `{until, tabs: [{tab, window, state}]}`; `state`: `ok` \| `hidden` \| `user` \| `closed` |
| `resume` | `{job, tab}` | `{state}`; the user clicked Resume: input of theirs before now is forgiven |
| `end` | `{job, keepTabs?: true}` | `{ended: true}`; also for a job that is gone. Tabs stay open unless `keepTabs: false`. |

- `open` makes a tab of the job's own, **in the background**: the active tab, the window's place and the focus stay. Only `http(s)`. `site`: the site was
  not in `begin`; nothing was opened. (`allowSite {job, site, by, at}` → `{}` after the user's yes.)
- `attach`/`detach` of the badge is Real Browser's own business, from `allow` to `end`.

## Working in the job's tab

Every method below takes `{job, tab}` and answers one of these first; then **nothing was done**:
`{status: "hidden"}` (the user made agents blind for this tab) · `{status: "user"}` (the user clicked or typed in this tab; until
`resume`) · `{status: "handoff", kind: "login"|"mfa"|"captcha"|"payment"}` (the user does it; ends by itself when the page is another) · `{status: "gone"}` (closed) ·
`{status: "ended", why}` (no `allow`, revoked, expired). The user's mouse passing over the page, scrolling and other tabs are not `user`.

| Method | Arguments | Reply when it was done |
|---|---|---|
| `see` | `{limit?: 1500}` | `{status: "ok", url, title, elements: [Element], text, truncated}`; `text`: the visible text, at most 20,000 characters, one line for each block or table row |
| `do` | `{actions: [Action], reviewed?}` | `{status, results: [{status: "done"\|"failed"\|"skipped", sent: "yes"\|"no"\|"unknown", error?}], url}`; `status`: `ok` \| `failed` \| `review` \| `changed` \| `site` |
| `upload` | `{ref, files: [path]}` | `{status: "ok", files: [{name, size}]}` \| `{status: "folder", folder}` \| `{status: "failed", error}` |
| `wait` | `{ms}` (≤ 30000) | `{status: "ok", changed: boolean}`: returns as soon as the page changed (DOM, address, network quiet after a load), else after `ms` |

```
Element = { ref, role, name, value?, checked?, disabled?, files?: [name], type?, in?: [{ role: "dialog"|"row"|"menu"|"form"|"group", name }] }
```
- `ref` is valid until the element goes away; never reused in this document. Password fields: `type: "password"`, no `value`.
- **`in`** is what surrounds it, nearest first. `row`: any `tr` / `[role=row]`; its `name` is the text of all its cells, one space between. A menu that was opened from a button has `in: [{role: "menu", …}]`
  and, when `aria-controls`/`aria-labelledby`/DOM ancestry says so, the row or button it belongs to.
- Also file inputs that are not visible but have a visible label or button, with the label's name and role `file`.

```
Action = { type: "click", ref } | { type: "fill", ref, text }   // replaces what is there; also date fields
       | { type: "choose", ref, option }                        // a <select> by its option's text
       | { type: "check", ref, on: boolean } | { type: "press", keys: ["Enter"] } | { type: "scroll", ref }
```
- An action is refused as `failed`, `sent: "no"`, when its element is gone, disabled or covered. The first `failed` ends the batch.
- `sent`: `no` before the first input event was handed to the browser, `yes` after the browser confirmed the last one, `unknown` when the
  connection broke, the tab was closed or the deadline passed in between. **Real Browser never repeats an action.**
- **Review.** Before a `click` or `press` that Real Browser classes as submit / send / purchase / delete, without `reviewed`:
  `{status: "review", index, kind, label}`; what was before it in the batch is done, it and the rest are not. Real Browser asks nobody.
  Desktop Control asks the user and calls `do` again with that one action and
  `reviewed: {id, approval?, by, at, label, values: [{ref, value}], shown: [{label, value}]}` (`shown`: the lines the user saw) (`value`: as `see` gave it: `value`, `checked` as `"true"`/`"false"`, or `files` joined by `", "`).
  **Directly before the click** Real Browser reads these elements and the button's name again; if one differs:
  `{status: "changed", index, now: [{ref, value}]}`, `sent: "no"`. `id` is used once: a second time → error `USED`.
- A link, redirect or form to a site that is not allowed is stopped: `{status: "site", site}`.

## Events

`realbrowser.job.changed` (durable: false) `{job, tab, state}` with the states of `renew`, plus `ended`. Desktop Control subscribes and also believes
every reply; a lost event only makes it later.

## Hidden tabs, for screenshots

| Method | Arguments | Reply |
|---|---|---|
| `blind` | `{}` | `{windows: [{pid, title, hidden: boolean}]}`: every browser window Real Browser has on the screen; `hidden`: the tab it shows now is hidden |

- `title`: the window's title as Windows shows it, for browsers with several windows in one process (empty when `hidden`: then Desktop Control treats every
  window of that `pid` as hidden). It must answer within 500 ms from memory, without asking the browser.
- Asked before and after each picture or element tree that may contain such a window. No answer, an error, or a `pid` missing here whose command line has
  a `--user-data-dir` `…/identities/<id>/profile` or `…/profile-<program>`: **blind**. Real Browser must keep that path.
- `realbrowser.blind.changed` (durable: false) `{}` whenever an answer of `blind` would differ.
