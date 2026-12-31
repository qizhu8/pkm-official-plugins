# PKM Official Plugins — PKM plugins

A PKM plugin repository: the PKM Marketplace subscribes to it and installs, updates and rolls back its plugins.

- `plugins/<id>/` — one folder per plugin (manifest `pkm-plugin.json`, `package.json` depending on `@pkm/sdk`, `src/`, `ui/`, `tests/`, `CHANGELOG.md`).
- `pkm-repo.json` — publisher, artifact hosting and **suites** (named bundles that install and update together).
- `pkm-plugins.json` — the catalog (generated; do not edit by hand).
- `.github/workflows/release.yml` — builds, tests, publishes release assets and the catalog (no secrets).

Nothing is signed. PKM trusts this repository because the user subscribed to it: Plugin Marketplace › Sources › Add
(URL or `owner/name`; for a private repository pick the GitHub account to fetch it with). Each install shows the
plugin's privileges and permissions and asks the user's consent. Anyone who can push here can change what PKM installs,
so protect the repository (branch protection, reviewed merges).

## Install a suite (users)

A suite is a set of plugins that install and update together. PKM is already subscribed to this repository (it is the
built-in source "PKM Official Plugins"), so:

1. Open the **Plugin Marketplace** (the four-squares button at the bottom of the rail) › **Available**.
2. Under **PKM Official Plugins**, expand the suite (for example **Research**, **Retrieval models** or **Browser**) and click **Install suite**.
   You can also install one member on its own.
3. PKM shows what will be installed: every plugin with its version, the privileges and permissions it asks for, and
   where it comes from (repository, commit). Click **Install** to agree. Nothing is installed before you agree.
   The consent page says, per plugin and in plain words, what you get, what it needs (downloads with their size, time and
   CPU), what happens next and why it comes along (its suite, or the plugin that needs it).
4. PKM opens **Plugins › Set up**: what each plugin still needs, one step at a time, each started by your click (nothing
   is downloaded before): Retrieval models — a Python environment, a model (multilingual-e5-small about 490 MB, or base
   1.1 GB), then the first index with progress; Browser — Chrome or Edge already on this computer, or the pinned engine
   (about 210 MB). Steps show progress, can be stopped and resumed, and say what to do when they fail. Until then the
   plugin shows "Needs setup" (its card, a dot on the Plugins button and on its tab, a strip above its view).
5. When it is ready PKM shows where its views are (Research: Knowledge › Research › Map; Retrieval models: Settings ›
   Retrieval models, Retrieval learning, and the method in Settings › Router; Browser: Tools › Browser › My browser), its agent tools
   and settings. "Show me around" on its card (and Help › Guide) shows it again. New views carry a "Preview" badge until
   they are final; "Hide preview views" on the Plugin Marketplace page hides them.

Plugins declare this in their manifest's `setup` (what you get, steps with sizes, what changes, what stays at removal)
and implement the steps with the SDK's `setupProvider` (`pkm.setup` v1); see `plugins/retrieval-dense/src/setup.ts`.

**Installed** lists each plugin with "From PKM Official Plugins": turn it off or on, update it ("Update suite" updates
all members to one suite version), roll back to the version before, or remove it. Updates never install by themselves
unless you turn on auto-update for that plugin. Removing a plugin says what it removes (with sizes: model
packages, the index, the browser engine, identities) and what stays; it keeps what it stored in your Knowledge Root and,
unless you tick it, its data folder, so installing it again finds it.

From the command line (a local PKM client, e.g. `pkm-kernel` over its socket) the same steps are
`sources.catalog` → `sources.install {source: "pkm-official", suite: "research"}` → (repeat with the returned `consent`)
→ `plugins.disable|enable|uninstall {id}`.

## Suites

| Suite | Plugins | Notes |
| --- | --- | --- |
| Research | pkm.research-map | moved out of PKM 5.1: the Map mode of Knowledge › Research (List \| Map; papers as a 3D map by topic and citations, a click opens the paper in Research); reads `<Root>/papers/`, keeps one cache file |
| Retrieval models | pkm.retrieval-dense, pkm.retrieval-adaptive | moved out of PKM 5.1: dense / hybrid search with a local embedding model (model packages, index generations) and the learned re-ranking (Settings › Retrieval learning). Without it PKM's router keeps keyword search (Exact + BM25, grep) |
| Browser | pkm.realbrowser | moved out of PKM 5.1: the real browser for you (Tools › Browser › My browser: identities, proxies, a browser inside PKM with tabs, bookmarks and an inspector of each identity (cookies, storage, history, network, permissions, what sites see, an activity timeline that shows what agents did); agents drive a window only with your grant and ask before new sites). What agents do in their own browser (pkm.browser, Tools › Browser › Agent activity) ships with PKM; until this suite is installed, My browser offers to install it |
| Desktop Control (Preview) | pkm.desktop | Windows: PKM Chat does a task with your screen, mouse and keyboard while you watch, only in a session you allow on the screen (consent shows the `desktop` privilege: a separate helper outside PKM's sandbox). Moving the mouse takes over; Esc twice stops; sends wait for a countdown, permanent deletes for your approval; frames are memory-only and never stored |
| Phone notifications (Preview) | pkm.phone-notify | Settings › Phone notifications: PKM events (approvals waiting, GitHub Sync failing, a plugin crashed, a machine offline, Actions, PKM Chat, Desktop Control) pushed to your iPhone through the Bark app (public api.day.app or your own bark-server); `phone_notify` / `pkm.notify.phone` for agents, programs (`pkm call`) and your other machines; invite people (they only install Bark); keys in the credential broker; My devices shared with your Mine machines over the Portal (PKM 5.1.23) |
| Teams (Preview) | pkm.teams | Work › Teams (before PKM 5.1.43: Settings › Teams): write `pkm` to yourself in Microsoft Teams and PKM answers how your computers are and what waits; choose chats, channels or threads to be told, get drafts, automatic answers or summaries; reads Teams' own data in a hidden browser, no screenshots, never touches your Teams window; off by default; needs Real Browser |
| Voice (Preview) | pkm.voice | Settings › Voice: PKM says in one sentence what needs you and what finished or failed, and reads replies and notes aloud; on the computer where you are (its own voice, through PKM on your computer, or an open PKM window). Talk: a voice call with a Chat or a Chatroom room on a page in your browser, the only place with a microphone. Optional downloads, chosen by language: voices (Chinese and English; or 31 others, among them Japanese, Korean, French, Spanish, German) and listening (Chinese and English; Japanese, Korean, Cantonese; 25 languages of Europe), 140 to 690 MB each; `pkm.speech` for other plugins |

Chatroom (pkm.chatroom, pkm.outbound) is a required part of PKM and ships in PKM's bundle (a plugin is hot-upgradable,
not necessarily optional); it is not published here.

See the PKM design note "plugin repositories" for the split between the PKM core and these optional suites.

## Develop and test (maintainers)

```sh
npm ci && npm run build          # every plugin: typecheck, bundle, pin
npm test                         # every plugin's test files side by side: unit tests on the SDK test host (@pkm/sdk/testing); needs nothing else
npm test -- teams voice          # these plugins, or one file (voice/tests/talk); `-- --changed`: what the changes since origin/main can break
PKM_REPO=/path/to/pkm npm test   # + the tests that need a real kernel or PKM's core plugins (skipped without PKM_REPO)
node /path/to/pkm/framework/tests/official.mjs realbrowser   # before publishing: check + every test incl. UI, a skipped test fails (PKM 5.1.30)
PKM_REPO=/path/to/pkm npm run check   # pkm-plugin check for every plugin in a throwaway kernel (scripts/check.mjs)
```

`PKM_REPO` is a built PKM checkout (`npm run build:framework` there): it supplies the kernel, the plugin host, PKM's
core plugins and its kernel test helpers (`test-support/pkm.mjs`). `npm test` (`scripts/test.mjs`, options at its top) gives every
file a private copy of that kernel (or of `PKM_KERNEL_BIN` / `PKM_KERNEL`), a temp folder of its own and at most 10 minutes. How tests
are written and run: `AGENTS.md`. PKM's own
integration and UI tests install these suites from a built checkout of this repository (`PKM_OFFICIAL_PLUGINS`).

The SDK is vendored (`vendor/pkm-sdk.tgz`, built with `npm pack` in PKM's `framework/sdk`; it carries the UI kit for
`pkm-plugin ui-kit | check-ui | check`). After updating it: `npm install ./vendor/pkm-sdk.tgz -D`.
1.103.1 is 1.103.0 with the `pin` of PKM's SDK 1.123: the same source gives the same bytes, and so the same digests in `pkm-plugin.json`, in every checkout, wherever its node_modules lies.

Release (CI does the same on `main`):

```sh
npx pkm-plugin catalog build .
npx pkm-plugin catalog verify .
```

A changed plugin needs a new version (and a `## <version>` section in its CHANGELOG.md): published versions are
immutable. Suites get a new version whenever a member's version changes.
