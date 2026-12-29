// What a test started ends in reverse order: the browser before its kernel, the folder last. `t.after` alone runs its
// hooks in the order they were made, and one that throws (a folder a kernel still writes to) skips the rest, so the kernel
// goes on and keeps the file open until it is killed.
const ends = new WeakMap();

/** Runs `stop` when the test `t` ends, after everything registered later, whatever else fails. */
export function atEnd(t, stop) {
  let stops = ends.get(t);
  if (!stops) {
    ends.set(t, stops = []);
    t.after(async () => {
      const errors = [];
      for (const s of stops.toReversed()) try { await s(); } catch (error) { errors.push(error); }
      if (errors.length) throw errors[0];
    });
  }
  stops.push(stop);
}
