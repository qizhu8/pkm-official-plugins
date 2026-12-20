// A fake Teams connector: provides pkm.channel (multi-provider) and posts through pkm.credentials, so it never holds
// the token. `mode` makes the next send succeed, fail cleanly, or end with an unknown outcome.
import { definePlugin, PkmCallError } from "@pkm/sdk";

export function fakeTeams({ id = "example.teams", graph } = {}) {
  const state = { mode: "ok", sends: [], credential: null, delivered: new Map() };
  return {
    state,
    plugin: {
      manifest: { schema: "pkm.plugin/v3", id, name: "Teams (fake)", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "x.js",
        provides: { capabilities: { "pkm.channel": { major: 1, multi: true } } }, requires: { capabilities: { "pkm.credentials": 1 } },
        contributes: { commands: [{ id: "use-credential" }, { id: "check" }] } },
      definition: definePlugin({
        commands: {
          "use-credential": ({ id }) => { state.credential = id; return { ok: true }; },
          check: (_p, ctx) => ctx.call("pkm.credentials", "fill", { credential: state.credential, target: { kind: "http", url: `${graph}/v1.0/me` }, purpose: "connect" }),
        },
        capabilities: {
          "pkm.channel": {
            send: async (p, ctx) => {
              state.sends.push(p);
              if (state.mode === "fail") throw new PkmCallError("rejected", "Teams refused the message");
              if (state.mode === "unknown") { state.delivered.set(p.idempotencyKey, "msg-unknown"); throw new PkmCallError("dispatched-unresolved", "connection lost after posting"); }
              if (graph) {
                const r = await ctx.call("pkm.credentials", "fill", { credential: state.credential, purpose: "send chat message",
                  target: { kind: "http", method: "POST", url: `${graph}/v1.0/chats/${encodeURIComponent(p.channel)}/messages`, headers: { "content-type": "application/json" },
                    body: JSON.stringify({ body: { content: p.content } }) } });
                if (r.state !== "done") throw new PkmCallError("rejected", `credential not usable yet: ${r.state}`);
                if (r.status >= 300) throw new PkmCallError("failed", `Graph answered ${r.status}`);
              }
              const messageId = `msg-${state.sends.length}`;
              state.delivered.set(p.idempotencyKey, messageId);
              return { messageId };
            },
            status: p => (state.delivered.has(p.idempotencyKey) ? { state: "sent", messageId: state.delivered.get(p.idempotencyKey) } : { state: state.statusUnknown ? "unknown" : "not-sent" }),
          },
        },
      }),
    },
  };
}
