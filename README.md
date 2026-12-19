# PKM Official Plugins — PKM plugins

A PKM plugin repository: the PKM Marketplace subscribes to it and installs, updates and rolls back its plugins.

- `plugins/<id>/` — one folder per plugin (manifest `pkm-plugin.json`, `package.json` depending on `@pkm/sdk`, `src/`, `ui/`, `tests/`, `CHANGELOG.md`).
- `pkm-repo.json` — publisher, signing key ids, artifact hosting and **suites** (named bundles that install and update together).
- `pkm-plugins.json` + `pkm-plugins.sig` — the signed catalog (generated; do not edit by hand).
- `.github/workflows/release.yml` — builds, tests, signs with the `PKM_SIGNING_KEY` Actions secret, publishes release assets and the catalog.

Subscribe in PKM: Plugin Marketplace › Sources › Add (URL of this repository), compare the key fingerprint, confirm.

Local release:

```sh
npm ci && npm run build --workspaces && npm test --workspaces
for d in plugins/*/; do npx pkm-plugin sign "$d" --key ~/.pkm/keys/qizhu8.key --key-id <key id>; done
npx pkm-plugin catalog build . && npx pkm-plugin catalog sign . --key ~/.pkm/keys/qizhu8.key --key-id <key id>
npx pkm-plugin catalog verify .
```

## Suites (planned)

| Suite | Plugins (to move here from the PKM repository) |
| --- | --- |
| Hello (pilot) | example.hello, example.hello-greeter |
| Research | pkm.environments, pkm.servers, pkm.data |
| Chatroom | pkm.chatroom, pkm.outbound |
| Retrieval models | embedding / rerank pkm.retrieval.backend providers (new) |
| Browser | pkm.browser (agent browser), pkm.realbrowser (real browser; GitHub Releases artifacts) |

See the PKM design note "plugin repositories" for the split between the PKM core and these optional suites.
