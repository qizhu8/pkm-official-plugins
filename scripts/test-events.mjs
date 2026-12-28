// Reporter for scripts/test.mjs: one JSON line per event it needs, written as it happens.
import { inspect } from "node:util";

const wanted = { "test:dequeue": "start", "test:pass": "pass", "test:fail": "fail" };

export default async function* events(source) {
  for await (const { type, data } of source) {
    if (!wanted[type]) continue;
    const error = data.details?.error, cause = error?.cause ?? error;
    yield JSON.stringify({ is: wanted[type], at: Date.now(), name: data.name, nesting: data.nesting, ms: data.details?.duration_ms, suite: data.details?.type === "suite" || undefined,
      // `skip` is the reason, or an empty text without one.
      skip: data.skip === undefined || data.skip === false ? undefined : String(data.skip === true ? "" : data.skip),
      // A test that fails only because one inside it failed has nothing of its own to say.
      error: type === "test:fail" && error?.failureType !== "subtestsFailed" ? (typeof cause === "string" ? cause : inspect(cause, { depth: 5 })) : undefined }) + "\n";
  }
}
