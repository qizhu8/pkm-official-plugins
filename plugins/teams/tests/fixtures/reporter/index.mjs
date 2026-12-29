export default { capabilities: { "pkm.reporter": { answers: (p, ctx) => ctx.call("pkm.teams", "answers", p) } } };
