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

Local release:

```sh
npm ci && npm run build --workspaces && npm test --workspaces
npx pkm-plugin catalog build .
npx pkm-plugin catalog verify .
```

## Suites

| Suite | Plugins (to move here from the PKM repository) |
| --- | --- |
| Hello (pilot) | example.hello, example.hello-greeter |
| Research | pkm.environments, pkm.servers, pkm.data |
| Chatroom | pkm.chatroom, pkm.outbound |
| Retrieval models | embedding / rerank pkm.retrieval.backend providers (new) |
| Browser (published: pkm.realbrowser 0.2.0) | pkm.realbrowser (real browser); pkm.browser (agent browser) still ships with PKM — moving it here is a decision for later |

See the PKM design note "plugin repositories" for the split between the PKM core and these optional suites.
