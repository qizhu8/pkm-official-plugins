// S1 test host for the S1 plugins: the SDK's createTestHost (native S1 rules: privileges, delegation, approvals, the
// decision point with pkm.policy providers, UI hosts) plus a fake UI host offering host.auth.oauth, a pkm.secrets stub
// and a first-party plugin that issues delegation tokens for tests (clients cannot call pkm.actor).
import { definePlugin } from "@pkm/sdk";
import { createTestHost } from "@pkm/sdk/testing";

/** A first-party test plugin that issues delegation tokens (clients cannot call pkm.actor). */
const issuer = {
  manifest: { schema: "pkm.plugin/v3", id: "pkm.test-issuer", name: "token issuer", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "x.js",
    requires: { capabilities: { "pkm.actor": 1 } }, privileges: ["actor.delegate"], contributes: { commands: [{ id: "issue" }] } },
  definition: definePlugin({ commands: { issue: (p, ctx) => ctx.call("pkm.actor", "issue", p) } }),
};

/**
 * `oauth`: (method, params, count) → token result; defaults to fresh tokens valid for an hour.
 * Extra host API: decide(id, approve|deny), approvals(), setKernelRules(rules), oauthCalls, secretsOf(plugin),
 * issueToken({ agent, onBehalfOf, holder, scopes?, allow? }).
 */
export async function createS1Host(plugins, { oauth, stubs = {}, now = () => Date.now() } = {}) {
  const secrets = new Map();
  const oauthCalls = [];
  const token = (method, p) => { oauthCalls.push([method, p]); return oauth?.(method, p, oauthCalls.length) ?? { accessToken: `at-${oauthCalls.length}`, refreshToken: `rt-${oauthCalls.length}`, expiresAt: now() + 3_600_000, tokenType: "Bearer" }; };
  const host = await createTestHost([...plugins, issuer], {
    // The kernel keeps secrets per plugin; only pkm.credentials uses them here.
    "pkm.secrets": {
      get: p => ({ value: secrets.get(p.key) ?? null, backend: "file" }),
      set: p => { secrets.set(p.key, p.value); return { value: true, backend: "file" }; },
      delete: p => { secrets.delete(p.key); return { value: true, backend: "file" }; },
    },
    ...stubs,
  });
  await host.attachHost("test-ui", { "host.auth.oauth": { authorize: p => token("authorize", p), refresh: p => token("refresh", p) } }, { approvals: true });
  return Object.assign(host, {
    decide: (id, decision, note) => host.decideApproval(id, decision, note),
    setKernelRules: rules => host.setPolicyRules(rules),
    oauthCalls,
    secretsOf: plugin => (plugin === "pkm.credentials" ? Object.fromEntries(secrets) : {}),
    issueToken: claims => host.invoke("pkm.test-issuer", "issue", claims),
  });
}
