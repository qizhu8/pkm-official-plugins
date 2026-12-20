// Test fixture for the kernel end-to-end flow: an agent runtime holding agent:twin's delegation. `act` obtains a token
// from pkm.identity and runs the given steps with it; errors come back as values so a test sees refusals.
export default {
  commands: {
    async act({ grantId, steps }, ctx) {
      const { token } = await ctx.call("pkm.identity", "tokens.issue", { grantId });
      const out = [];
      for (const [cap, method, params, ref] of steps) {
        const resolved = ref ? { ...params, id: out[ref.from]?.message?.id } : params;
        out.push(await ctx.call(cap, method, resolved, { delegation: token }).catch(e => ({ error: e.message, outcome: e.outcome, reason: e.reason })));
      }
      return out;
    },
  },
};
