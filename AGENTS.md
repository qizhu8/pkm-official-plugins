# Rules for agents in this repository

## Tests

- While building, run only what you changed: `npm test -- --changed` (against origin/main), or `npm test -- voice`, `npm test -- voice/tests/talk`. No full suites; `npm test` once, before you hand over. Build first: tests run `dist/`.
- Files run side by side (as many as a third of the cores, `PKM_TEST_JOBS=<n>`), and other agents test at the same time. So every test has its own port (`listen(0)`), temp folder (`fs.mkdtempSync` in `os.tmpdir()`) and kernel root, never a fixed name; give a kernel its variables (`startKernel(root, args, env)`), never change `process.env` in a test.
- Cases of a file that mostly wait and share nothing go in `describe(name, { concurrency: true }, …)`. If the plugin keeps state in its module, use another file instead.
- No fixed sleeps: wait for the condition (`until(…)`). A sleep is right only to show that something does NOT happen, just longer than the product's own interval, and beside other cases.
- A file that needs over a minute is a fault: find out why and split it. Never raise a limit, weaken or delete a check to get there.
- Stop what you start: `atEnd(t, () => kernel.stop())` (`test-support/end.mjs`; also `host.dispose()`, `server.close()`, the folder first of all, so it goes last). A process left behind fails the file.
- A test that fails only sometimes has a cause: find it, do not run it again until it passes.
- Never use the user's PKM, and never `pkill` / `killall`: end only processes you started, by their number.

## The user drives, PKM assists (fixed by the user, 2026-12-29; not to be changed)

Like Level 2 of automated driving. No feature, setting, plugin, agent or permission may weaken this; only the user himself can change
the rule, never an agent on his behalf.

1. **He sees it.** While PKM acts for him it shows what it does now, what comes next and with which values. Nothing works in silence.
2. **He is called at once.** A check for humans, a sign-in, something different from the plan, an unclear result, a step that submits, sends,
   pays or deletes: PKM notifies him immediately, says in one sentence what he has to do, and a click leads to that place. Waiting in silence is a bug.
3. **He takes over at any time.** When he touches it, PKM lets go at once; afterwards it looks again and goes on from there.
4. **No answer means a safe stop.** Nothing is submitted, sent, paid, deleted or guessed. Independent work may go on.
5. **PKM never raises its own autonomy.** More freedom ("OK for the rest", a time, allow everything) is his click, limited, visible and
   ended by one click. PKM never answers a check for humans and never works around one.
6. **It does not bother him needlessly.** What is safe and clear it does by itself; one matter is one notification.

