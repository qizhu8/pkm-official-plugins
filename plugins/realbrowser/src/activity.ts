/**
 * What happens in an identity, for the user's inspector: pages visited (per tab, by the user or an agent), downloads,
 * and the recent network requests of an open window. History and downloads are kept in the identity's folder
 * (`activity.json`, at most 2000 visits and 200 downloads; deleted with the identity); the network log lives in
 * memory only, per window. Nothing leaves the machine: exports (HAR) happen only when the user clicks one.
 */
import fs from "node:fs";
import path from "node:path";

export interface Visit { at: number; url: string; title: string; tab: string; by: string; kind: "navigate" | "same-document" }
export interface DownloadEntry { guid: string; url: string; name: string; state: string; received: number; total: number; at: number; tab?: string; by: string; file?: string }
export interface NetEntry {
  id: string; tab: string; method: string; url: string; type: string; status: number | null; statusText?: string; mime: string;
  size: number; start: number; ms: number | null; failed?: string; fromCache?: boolean; by: string; protocol?: string; remote?: string;
  requestHeaders?: Record<string, string>; responseHeaders?: Record<string, string>; startedDateTime?: string;
}

const MAX_VISITS = 2000;
const MAX_DOWNLOADS = 200;
const MAX_NET = 1000;

export class IdentityLog {
  visits: Visit[] = [];
  downloads: DownloadEntry[] = [];
  private timer: NodeJS.Timeout | null = null;

  constructor(readonly file: string) {
    try {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      if (Array.isArray(data.visits)) this.visits = data.visits.slice(-MAX_VISITS);
      if (Array.isArray(data.downloads)) this.downloads = data.downloads.slice(-MAX_DOWNLOADS);
    } catch { /* none yet */ }
  }

  visit(v: Visit) {
    const last = [...this.visits].reverse().find(x => x.tab === v.tab);
    if (last && last.url === v.url && v.at - last.at < 1000) return; // the same load reported twice
    this.visits.push({ ...v, url: v.url.slice(0, 4096), title: v.title.slice(0, 500) });
    if (this.visits.length > MAX_VISITS) this.visits.splice(0, this.visits.length - MAX_VISITS);
    this.later();
  }

  /** A tab's title arrived after its visit was recorded. */
  title(tab: string, url: string, title: string) {
    for (let i = this.visits.length - 1, n = 0; i >= 0 && n < 50; i--, n++) {
      const v = this.visits[i];
      if (v.tab !== tab) continue;
      if (v.url === url && v.title !== title && title) { v.title = title.slice(0, 500); this.later(); }
      return;
    }
  }

  download(d: DownloadEntry) {
    const known = this.downloads.find(x => x.guid === d.guid);
    if (known) Object.assign(known, d); else this.downloads.push(d);
    if (this.downloads.length > MAX_DOWNLOADS) this.downloads.splice(0, this.downloads.length - MAX_DOWNLOADS);
    this.later();
  }

  clearHistory() { this.visits = []; this.later(); }
  clearDownloads() { this.downloads = []; this.later(); }

  private later() {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.flush(); }, 500);
    this.timer.unref?.();
  }

  flush() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    try {
      if (!fs.existsSync(path.dirname(this.file))) return; // the identity was deleted
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ visits: this.visits, downloads: this.downloads }) + "\n", { mode: 0o600 });
      fs.renameSync(tmp, this.file);
    } catch { /* the log never breaks browsing */ }
  }
}

/** The network log of one window: the latest requests of its pages, keyed by the CDP session and request id. */
export class NetworkLog {
  private entries = new Map<string, NetEntry>();

  list(): NetEntry[] { return [...this.entries.values()]; }
  clear(tab?: string) { for (const [k, e] of this.entries) if (!tab || e.tab === tab) this.entries.delete(k); }

  /** Feed a CDP Network.* event of a page session. */
  event(sessionId: string, tab: string, method: string, p: any, by: string) {
    const key = `${sessionId}:${p.requestId}`;
    switch (method) {
      case "Network.requestWillBeSent": {
        if (p.redirectResponse) {
          const prev = this.entries.get(key);
          if (prev) { this.entries.delete(key); this.entries.set(`${key}:${prev.start}`, { ...prev, status: p.redirectResponse.status, statusText: p.redirectResponse.statusText, ms: Math.round((p.timestamp ?? 0) * 1000) - prev.start }); }
        }
        const start = Math.round((p.timestamp ?? 0) * 1000);
        this.entries.set(key, { id: key, tab, method: p.request.method, url: String(p.request.url).slice(0, 4096), type: p.type ?? "Other", status: null, mime: "",
          size: 0, start, ms: null, by, requestHeaders: headers(p.request.headers), startedDateTime: new Date(Math.round((p.wallTime ?? Date.now() / 1000) * 1000)).toISOString() });
        while (this.entries.size > MAX_NET) this.entries.delete(this.entries.keys().next().value!);
        break;
      }
      case "Network.responseReceived": {
        const e = this.entries.get(key);
        if (!e) break;
        const r = p.response;
        Object.assign(e, { status: r.status, statusText: r.statusText, mime: r.mimeType ?? "", type: p.type ?? e.type, protocol: r.protocol, remote: r.remoteIPAddress ? `${r.remoteIPAddress}:${r.remotePort ?? ""}` : undefined,
          fromCache: !!(r.fromDiskCache || r.fromServiceWorker || r.fromPrefetchCache), responseHeaders: headers(r.headers) });
        break;
      }
      case "Network.loadingFinished": {
        const e = this.entries.get(key);
        if (e) Object.assign(e, { size: Math.round(p.encodedDataLength ?? 0), ms: Math.max(0, Math.round((p.timestamp ?? 0) * 1000) - e.start) });
        break;
      }
      case "Network.loadingFailed": {
        const e = this.entries.get(key);
        if (e) Object.assign(e, { failed: p.blockedReason ?? p.errorText ?? "failed", ms: Math.max(0, Math.round((p.timestamp ?? 0) * 1000) - e.start) });
        break;
      }
    }
  }
}

const headers = (h: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (h && typeof h === "object") for (const [k, v] of Object.entries(h).slice(0, 100)) out[k] = String(v).slice(0, 8192);
  return out;
};

/** Headers that sign the user in: left out of exports unless the user asked to include them. */
export const SECRET_HEADER = /^(cookie|set-cookie|authorization|proxy-authorization|x-csrf-token|x-xsrf-token|x-api-key)$/i;

/** A HAR 1.2 log of network entries (no bodies). `secrets: false` removes cookies and authorization headers. */
export function toHar(entries: NetEntry[], opts: { secrets: boolean; creator: string; version: string; pages?: Array<{ id: string; title: string; startedDateTime: string }> }) {
  const list = (h: Record<string, string> | undefined) => Object.entries(h ?? {}).filter(([k]) => opts.secrets || !SECRET_HEADER.test(k)).map(([name, value]) => ({ name, value }));
  const query = (url: string) => { try { return [...new URL(url).searchParams].map(([name, value]) => ({ name, value })); } catch { return []; } };
  return {
    log: {
      version: "1.2", creator: { name: opts.creator, version: opts.version }, pages: opts.pages ?? [],
      entries: entries.map(e => ({
        startedDateTime: e.startedDateTime ?? new Date(e.start).toISOString(), time: e.ms ?? 0, pageref: e.tab,
        request: { method: e.method, url: e.url, httpVersion: e.protocol ?? "", headers: list(e.requestHeaders), queryString: query(e.url), cookies: [], headersSize: -1, bodySize: -1 },
        response: { status: e.status ?? 0, statusText: e.statusText ?? e.failed ?? "", httpVersion: e.protocol ?? "", headers: list(e.responseHeaders), cookies: [],
          content: { size: e.size, mimeType: e.mime }, redirectURL: e.responseHeaders?.location ?? e.responseHeaders?.Location ?? "", headersSize: -1, bodySize: e.size },
        cache: {}, timings: { send: 0, wait: e.ms ?? 0, receive: 0 }, ...(e.remote ? { serverIPAddress: e.remote.split(":")[0] } : {}),
        _resourceType: e.type, _initiator: e.by,
      })),
    },
  };
}

export type TimelineItem = { at: number; who: string; agent: boolean; kind: string; what: string; tab?: string; outcome?: string; url?: string };

/** One timeline of an identity: agent tool calls and user actions (audit), page visits and downloads. */
export function timeline(input: { audit: Array<{ at: number; actor: string; op: string; tab?: string; outcome: string; detail?: any }>; visits: Visit[]; downloads: DownloadEntry[] },
  filter: { who?: "all" | "agents" | "me"; tab?: string; limit?: number } = {}): TimelineItem[] {
  const agentActor = (a: string) => a !== "user" && !a.startsWith("user:") && a !== "system";
  const items: TimelineItem[] = [
    ...input.audit.map(a => ({ at: a.at, who: a.actor, agent: agentActor(a.actor), kind: a.op, what: a.detail?.site ?? a.detail?.url ?? a.detail?.error ?? "", tab: a.tab ?? a.detail?.tab, outcome: a.outcome })),
    ...input.visits.map(v => ({ at: v.at, who: v.by, agent: agentActor(v.by), kind: v.kind === "same-document" ? "visit.same" : "visit", what: v.title || v.url, url: v.url, tab: v.tab })),
    ...input.downloads.map(d => ({ at: d.at, who: d.by, agent: agentActor(d.by), kind: "download", what: d.name, url: d.url, tab: d.tab, outcome: d.state })),
  ].filter(i => (!filter.tab || i.tab === filter.tab) && (filter.who === "agents" ? i.agent : filter.who === "me" ? !i.agent && i.who !== "system" : true));
  return items.sort((a, b) => b.at - a.at).slice(0, Math.min(Math.max(filter.limit ?? 300, 1), 2000));
}
