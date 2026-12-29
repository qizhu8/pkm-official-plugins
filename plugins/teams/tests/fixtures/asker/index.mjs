const answers = [], prompts = [];
let reply = "Sounds good, see you at [time]!";
export default {
  capabilities: {
    "pkm.asker": {
      approval: (p, ctx) => ctx.call("pkm.approvals", "request", p),
      ask: (p, ctx) => ctx.call("pkm.attention", "raise", { item: p }),
      state: () => ({ answers, prompts }),
      answers: (p, ctx) => ctx.call("pkm.teams", "answers", p),
      reply: p => { reply = p.text; return {}; },
    },
    "pkm.model": {
      describe: () => ({ kind: "openai-compatible", label: "Fake", configured: true, auth: "ok", embeddings: false }),
      models: () => ({ models: [{ id: "small", label: "Small", contextWindow: 1000, maxOutputTokens: 100, status: "active", capabilities: { tools: true, vision: true, reasoning: null }, pricing: { tier: "included" } }] }),
      chat: async (p, ctx) => { for (const m of p.messages) if (Array.isArray(m.content)) for (const part of m.content) if (part.type === "image") { const b = Buffer.from(await ctx.blobs.bytes(part.image)); Object.assign(part, { bytes: b.length, head: b.subarray(0, 4).toString("hex"), image: undefined }); }
        prompts.push(p); return { model: "small", text: reply, toolCalls: [], finishReason: "stop" }; },
    },
    "pkm.attention.owner": { respond: async (p, ctx) => { answers.push({ action: p.action, text: p.text, from: p.from.place }); await ctx.call("pkm.attention", "clear", { key: p.key }); return { state: "done" }; } },
  },
};
