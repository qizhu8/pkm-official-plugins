// Test fixture for the kernel end-to-end flow: a Teams-like connector providing pkm.channel. It posts through
// pkm.credentials `fill`, so it never holds the token. State lives in the store.
const graphOf = async ctx => (await ctx.store.get("config")).value ?? {};

export default {
  commands: {
    configure: async ({ credential, graph }, ctx) => { await ctx.store.commit({ changes: [{ key: "config", value: { credential, graph } }] }); return { ok: true }; },
    check: async (_p, ctx) => {
      const { credential, graph } = await graphOf(ctx);
      return ctx.call("pkm.credentials", "fill", { credential, target: { kind: "http", url: `${graph}/v1.0/me` }, purpose: "connect" });
    },
  },
  capabilities: {
    "pkm.channel": {
      async send(p, ctx) {
        const { credential, graph } = await graphOf(ctx);
        const r = await ctx.call("pkm.credentials", "fill", { credential, purpose: "send chat message", target: { kind: "http", method: "POST",
          url: `${graph}/v1.0/chats/${encodeURIComponent(p.channel)}/messages`, headers: { "content-type": "application/json" }, body: JSON.stringify({ body: { content: p.content } }) } });
        if (r.state !== "done") throw new Error(`credential not usable yet: ${r.state}`);
        const messageId = JSON.parse(r.body).id;
        await ctx.store.commit({ changes: [{ key: `sent:${p.idempotencyKey}`, value: messageId }] });
        return { messageId };
      },
      async status(p, ctx) {
        const id = (await ctx.store.get(`sent:${p.idempotencyKey}`)).value;
        return id ? { state: "sent", messageId: id } : { state: "not-sent" };
      },
    },
  },
};
