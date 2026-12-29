const heard = [], job = (ctx, method, params) => ctx.call("pkm.realbrowser.job", method, params ?? {}, { deadlineMs: 30_000 });
const keep = event => { heard.push([event.topic, event.payload]); };
export default {
  events: { "realbrowser.job.changed": keep, "realbrowser.blind.changed": keep },
  tools: { begin: (p, ctx) => job(ctx, "begin", p) },
  capabilities: { "pkm.desktop": { job: ({ method, params }, ctx) => job(ctx, method, params), heard: () => ({ heard }) } },
};
