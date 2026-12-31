// A stand-in for Real Browser's web search: made-up pages of a made-up maker, others, and one that wants to give orders.
export function fakeWeb({ pages, allow = true, asks = 0 } = {}) {
  const state = { queries: [], read: [], asked: 0 };
  const plugin = { manifest: { schema: "pkm.plugin/v3", id: "pkm.realbrowser", name: "Web", description: "web", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.js", provides: { capabilities: { "pkm.realbrowser": 1 } }, requires: { capabilities: {} }, files: {} },
    definition: { capabilities: { "pkm.realbrowser": {
      web_search: ({ query }) => {
        if (state.asked++ < asks) return { status: "approval-required", approvalId: "a" };
        if (!allow) throw new Error("the user does not let you search the web");
        const all = [query].flat(); state.queries.push(...all);
        return { searches: all.map(q => ({ query: q, results: pages.filter(p => !p.only || p.only.test(q)).map(p => ({ kind: p.kind ?? "result", title: p.title, url: p.url, site: new URL(p.url).hostname, snippet: "" })) })), untrusted: "" };
      },
      read_pages: ({ urls }) => { state.read.push(...urls); return { pages: urls.map(u => { const p = pages.find(x => x.url === u); return p.status ? { url: u, status: p.status } : { url: u, status: "ok", title: p.title, text: p.text }; }), untrusted: "" }; },
    } } } };
  return { plugin, state };
}
