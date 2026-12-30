export default { capabilities: { "pkm.voice": { record: ({ method, params }, ctx) => ctx.call("pkm.realbrowser.record", method, params ?? {}, { deadlineMs: 10_000 }) } } };
