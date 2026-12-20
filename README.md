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
4. The suite's views appear at once (Research: Knowledge › Research Map; Retrieval models: Settings › Retrieval models
   and Retrieval learning; Browser: Tools › Browser). New views carry a "Preview" badge until they are final; "Hide preview views" on the Plugin
   Marketplace page hides them.

**Installed** lists each plugin with "From PKM Official Plugins": turn it off or on, update it ("Update suite" updates
all members to one suite version), roll back to the version before, or remove it. Updates never install by themselves
unless you turn on auto-update for that plugin. Removing a plugin keeps what it stored in your Knowledge Root and its
data folder, so installing it again finds it.

From the command line (a local PKM client, e.g. `pkm-kernel` over its socket) the same steps are
`sources.catalog` → `sources.install {source: "pkm-official", suite: "research"}` → (repeat with the returned `consent`)
→ `plugins.disable|enable|uninstall {id}`.

## Suites

| Suite | Plugins | Notes |
| --- | --- | --- |
| Hello (pilot) | example.hello, example.hello-greeter | template plugin and a plugin that depends on it |
| Research | pkm.research-map | moved out of PKM 5.1: Knowledge › Research Map (papers as a 3D map by topic and citations); reads `<Root>/papers/`, keeps one cache file |
| Retrieval models | pkm.retrieval-dense, pkm.retrieval-adaptive | moved out of PKM 5.1: dense / hybrid search with a local embedding model (model packages, index generations) and the learned re-ranking (Settings › Retrieval learning). Without it PKM's router keeps keyword search (Exact + BM25, grep) |
| Browser | pkm.realbrowser | moved out of PKM 5.1: the real browser (identities, proxies, live view and session lists inside PKM; agents drive a window only with your grant and ask before new sites). The agent browser pkm.browser ships with PKM |

Chatroom (pkm.chatroom, pkm.outbound) is a required part of PKM and ships in PKM's bundle (a plugin is hot-upgradable,
not necessarily optional); it is not published here.

See the PKM design note "plugin repositories" for the split between the PKM core and these optional suites.

## Develop and test (maintainers)

```sh
npm ci && npm run build          # every plugin: typecheck, bundle, pin
npm test                         # unit tests on the SDK test host (@pkm/sdk/testing); needs nothing else
PKM_REPO=/path/to/pkm npm test   # + the tests that need a real kernel or PKM's core plugins (skipped without PKM_REPO)
PKM_REPO=/path/to/pkm npm run check   # pkm-plugin check for every plugin in a throwaway kernel (scripts/check.mjs)
```

`PKM_REPO` is a built PKM checkout (`npm run build:framework` there): it supplies the kernel, the plugin host, PKM's
core plugins and its kernel test helpers (`test-support/pkm.mjs`). PKM's own
integration and UI tests install these suites from a built checkout of this repository (`PKM_OFFICIAL_PLUGINS`).

The SDK is vendored (`vendor/pkm-sdk.tgz`, built with `npm pack` in PKM's `framework/sdk`; it carries the UI kit for
`pkm-plugin ui-kit | check-ui | check`). After updating it: `npm install ./vendor/pkm-sdk.tgz -D`.

Release (CI does the same on `main`):

```sh
npx pkm-plugin catalog build .
npx pkm-plugin catalog verify .
```

A changed plugin needs a new version (and a `## <version>` section in its CHANGELOG.md): published versions are
immutable. Suites get a new version whenever a member's version changes.
