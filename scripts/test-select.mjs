// Which test files a change can break (`npm test -- --changed`). Pure, so it can be tested.
import path from "node:path";

const isTest = f => /^(plugins\/[^/]+\/tests\/.*|scripts\/[^/]*)\.test\.mjs$/.test(f);
const pluginOf = f => /^plugins\/([^/]+)\//.exec(f)?.[1];
/** Every plugin builds and runs on these. */
const SHARED = /^(test-support\/|vendor\/|scripts\/test[^/]*$|package(-lock)?\.json$)/;
/** Read by people, not by tests. */
const PROSE = /\.md$/;

/** What a test file names outside its own plugin, as repository paths: `../../realbrowser/tests/support/engine.mjs`, `../realbrowser`. */
function namesElsewhere(file, text, plugins) {
  const own = pluginOf(file), out = new Set();
  for (const [, quoted] of text.matchAll(/["'`]((?:\.\.\/)+[^"'`\s]*)["'`]/g)) {
    const [first, ...rest] = quoted.replace(/^(\.\.\/)+/, "").split("/"), at = first === "plugins" ? rest : [first, ...rest];
    // One file of its test support imports others there.
    if (at[0] !== own && plugins.has(at[0])) out.add(path.posix.join("plugins", ...at).replace(/\/tests\/support\/.*/, "/tests/support"));
  }
  return [...out];
}

/** `changed`: repository paths; `tests`: every test file; `read(file)`: its text. */
export function selectChanged(changed, tests, read) {
  const relevant = changed.filter(f => !PROSE.test(f));
  if (relevant.some(f => SHARED.test(f) && !isTest(f))) return tests;
  const plugins = new Set(tests.map(pluginOf).filter(Boolean)), files = new Set(relevant.filter(isTest)), whole = new Set();
  for (const f of relevant) if (!isTest(f) && pluginOf(f)) whole.add(pluginOf(f));
  // Another plugin's test files are nobody's dependency; its code and test support may be.
  const others = relevant.filter(f => !isTest(f));
  return tests.filter(t => files.has(t) || whole.has(pluginOf(t))
    || others.length && namesElsewhere(t, read(t), plugins).some(name => others.some(f => f === name || f.startsWith(`${name}/`))));
}
