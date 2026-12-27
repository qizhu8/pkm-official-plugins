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
const MAX_VISIT_BYTES = 1024 * 1024;
const MAX_DOWNLOADS = 200;
const MAX_NET = 1000;
const MAX_NET_BYTES = 4 * 1024 * 1024;

const SIGN_IN_HOST = /^(login|logon|signin|sign-in|auth|accounts?|sso|idp|oauth2?|id|sts|adfs)\d*\./i;
const SIGN_IN_PATH = /\/(oauth2?|authorize|saml2?|sign-?in|log-?in|logon|sso|adfs|kmsi|openid[^/]*)(\/|\.|$)/i;
const SIGN_IN_PARAMS = /[?&#](id_token|access_token|SAMLRequest|SAMLResponse|session_state)=|[?&#]code=[^&#]+&(?:[^#]*&)?state=|[?&#]state=[^&#]+&(?:[^#]*&)?code=/;
/** A step of signing in: its address carries one-time codes and account names. */
export function isSignIn(url: string): boolean {
  try { const u = new URL(url); return SIGN_IN_HOST.test(u.hostname) || SIGN_IN_PATH.test(u.pathname) || SIGN_IN_PARAMS.test(u.search + u.hash); } catch { return false; }
}
/** The address as the history keeps it: without the parameters of a sign-in. */
export function keptUrl(url: string): string {
  if (!isSignIn(url)) return url;
  const u = new URL(url);
  return `${u.origin}${u.pathname}`;
}
const host = (url: string) => { try { return new URL(url).host.replace(/^www\./, ""); } catch { return url.slice(0, 100); } };
/** What to call a visited page: its title, else its address without parameters. */
export function pageName(v: { url: string; title: string }): string {
  if (v.title && !/^[a-z][a-z0-9+.-]*:\/\//i.test(v.title) && !v.url.includes(v.title)) return v.title;
  try { const u = new URL(v.url); return u.host.replace(/^www\./, "") + (u.pathname === "/" ? "" : u.pathname.slice(0, 100)); } catch { return v.url.slice(0, 100); }
}

const visitSize = (v: Visit) => v.url.length + v.title.length + 120;

export class IdentityLog {
  visits: Visit[] = [];
  downloads: DownloadEntry[] = [];
  private timer: NodeJS.Timeout | null = null;
  private bytes = 0;

  constructor(readonly file: string) {
    try {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      if (Array.isArray(data.visits)) this.visits = data.visits.slice(-MAX_VISITS);
      if (Array.isArray(data.downloads)) this.downloads = data.downloads.slice(-MAX_DOWNLOADS);
    } catch { /* none yet */ }
    this.bytes = this.visits.reduce((n, v) => n + visitSize(v), 0);
  }

  visit(v: Visit) {
    const url = keptUrl(v.url).slice(0, 4096);
    const last = this.visits.findLast(x => x.tab === v.tab);
    if (last && last.url === url && v.at - last.at < 1000) return; // the same load reported twice
    this.visits.push({ ...v, url, title: v.title.slice(0, 500) });
    this.bytes += visitSize(this.visits.at(-1)!);
    while (this.visits.length > MAX_VISITS || this.bytes > MAX_VISIT_BYTES) this.bytes -= visitSize(this.visits.shift()!);
    this.later();
  }

  /** A tab's title arrived after its visit was recorded. */
  title(tab: string, url: string, title: string) {
    for (let i = this.visits.length - 1, n = 0; i >= 0 && n < 50; i--, n++) {
      const v = this.visits[i];
      if (v.tab !== tab) continue;
      if (v.url === keptUrl(url).slice(0, 4096) && v.title !== title && title) { this.bytes -= visitSize(v); v.title = title.slice(0, 500); this.bytes += visitSize(v); this.later(); }
      return;
    }
  }

  download(d: DownloadEntry) {
    const known = this.downloads.find(x => x.guid === d.guid);
    if (known) Object.assign(known, d); else this.downloads.push(d);
    if (this.downloads.length > MAX_DOWNLOADS) this.downloads.splice(0, this.downloads.length - MAX_DOWNLOADS);
    this.later();
  }

  clearHistory() { this.visits = []; this.bytes = 0; this.later(); }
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

/**
 * The network log of one window: the latest requests of its pages, keyed by the CDP session and request id; at most
 * 1000 of them and 4 MB. Fed only while the Network part of the inspector is open.
 */
export class NetworkLog {
  private entries = new Map<string, NetEntry>();
  private sizes = new Map<string, number>();
  bytes = 0;

  /** Count an entry again after it changed, and drop the oldest beyond the limits. */
  private weigh(key: string) {
    const e = this.entries.get(key)!;
    const size = 300 + e.url.length + [e.requestHeaders, e.responseHeaders].reduce((n, h) => n + Object.entries(h ?? {}).reduce((m, [k, v]) => m + k.length + v.length, 0), 0);
    this.bytes += size - (this.sizes.get(key) ?? 0);
    this.sizes.set(key, size);
    while (this.entries.size > MAX_NET || (this.bytes > MAX_NET_BYTES && this.entries.size > 1)) this.drop(this.entries.keys().next().value!);
  }
  private drop(key: string) {
    this.entries.delete(key);
    this.bytes -= this.sizes.get(key) ?? 0;
    this.sizes.delete(key);
  }

  list(): NetEntry[] { return [...this.entries.values()]; }
  clear(tab?: string) { for (const [k, e] of this.entries) if (!tab || e.tab === tab) this.drop(k); }

  /** Feed a CDP Network.* event of a page session. */
  event(sessionId: string, tab: string, method: string, p: any, by: string) {
    const key = `${sessionId}:${p.requestId}`;
    switch (method) {
      case "Network.requestWillBeSent": {
        if (p.redirectResponse) {
          const prev = this.entries.get(key);
          if (prev) { this.drop(key); this.entries.set(`${key}:${prev.start}`, { ...prev, status: p.redirectResponse.status, statusText: p.redirectResponse.statusText, ms: Math.round((p.timestamp ?? 0) * 1000) - prev.start }); this.weigh(`${key}:${prev.start}`); }
        }
        const start = Math.round((p.timestamp ?? 0) * 1000);
        this.entries.set(key, { id: key, tab, method: p.request.method, url: String(p.request.url).slice(0, 4096), type: p.type ?? "Other", status: null, mime: "",
          size: 0, start, ms: null, by, requestHeaders: headers(p.request.headers), startedDateTime: new Date(Math.round((p.wallTime ?? Date.now() / 1000) * 1000)).toISOString() });
        this.weigh(key);
        break;
      }
      case "Network.responseReceived": {
        const e = this.entries.get(key);
        if (!e) break;
        const r = p.response;
        Object.assign(e, { status: r.status, statusText: r.statusText, mime: r.mimeType ?? "", type: p.type ?? e.type, protocol: r.protocol, remote: r.remoteIPAddress ? `${r.remoteIPAddress}:${r.remotePort ?? ""}` : undefined,
          fromCache: !!(r.fromDiskCache || r.fromServiceWorker || r.fromPrefetchCache), responseHeaders: headers(r.headers) });
        this.weigh(key);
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

/** One row of the timeline. A visit has the pages it went through (`steps`, oldest first) when there were several. */
export interface TimelineItem { id: string; at: number; who: string; agent: boolean; kind: string; what: string; tab?: string; outcome?: string; url?: string;
  steps?: Array<{ at: number; what: string; url: string; signIn: boolean }> }

const REDIRECT_MS = 3000;
const SIGN_IN_MS = 10 * 60_000;
const VISIT_MS = 30 * 60_000;

/**
 * Visits as the user made them: one per site and stay. Pages of one site, the redirects on the way and the steps of a
 * sign-in belong to the visit they lead to, named after the last page that is not part of a sign-in.
 */
export function foldVisits(visits: Visit[]): Visit[][] {
  const open = new Map<string, { list: Visit[]; sites: Set<string> }>();
  const out: Visit[][] = [];
  for (const v of visits) {
    const key = `${v.tab}|${v.by}`, g = open.get(key), last = g?.list.at(-1), gap = last ? v.at - last.at : Infinity, site = host(v.url), signIn = isSignIn(v.url);
    const joins = g && last && (gap < REDIRECT_MS || (g.sites.has(site) && gap < VISIT_MS) || ((signIn || isSignIn(last.url)) && gap < SIGN_IN_MS));
    if (joins) { g.list.push(v); g.sites.add(site); }
    else { const list = [v]; out.push(list); open.set(key, { list, sites: new Set([site]) }); }
  }
  return out;
}

/** One timeline of an identity: agent tool calls and user actions (audit), visits and downloads, newest first. */
export function timeline(input: { audit: Array<{ at: number; actor: string; op: string; tab?: string; outcome: string; detail?: any }>; visits: Visit[]; downloads: DownloadEntry[] },
  filter: { who?: "all" | "agents" | "me"; tab?: string; limit?: number } = {}): TimelineItem[] {
  const agentActor = (a: string) => a !== "user" && !a.startsWith("user:") && a !== "system";
  const same = new Map<string, number>();
  const unique = (id: string) => { const n = same.get(id) ?? 0; same.set(id, n + 1); return n ? `${id}:${n}` : id; };
  const items: TimelineItem[] = [
    ...input.audit.map(a => ({ id: unique(`a:${a.at}:${a.op}`), at: a.at, who: a.actor, agent: agentActor(a.actor), kind: a.op, what: a.detail?.site ?? (a.detail?.url ? pageName({ url: String(a.detail.url), title: "" }) : a.detail?.error) ?? "", tab: a.tab ?? a.detail?.tab, outcome: a.outcome })),
    ...foldVisits(input.visits).map(list => {
      const main = list.findLast(v => !isSignIn(v.url)) ?? list.at(-1)!, last = list.at(-1)!;
      // The page's own title when any of its loads had one ("Microsoft Teams"), else the address without parameters.
      const named = list.findLast(v => host(v.url) === host(main.url) && !isSignIn(v.url) && pageName(v) === v.title) ?? main;
      return { id: unique(`v:${list[0].tab}:${list[0].at}`), at: last.at, who: last.by, agent: agentActor(last.by), kind: "visit", what: isSignIn(main.url) ? host(main.url) : pageName(named), url: keptUrl(main.url), tab: last.tab,
        ...(list.length > 1 ? { steps: list.slice(-100).map(v => ({ at: v.at, what: pageName({ ...v, url: keptUrl(v.url) }), url: keptUrl(v.url), signIn: isSignIn(v.url) })) } : {}) };
    }),
    ...input.downloads.map(d => ({ id: unique(`d:${d.guid}`), at: d.at, who: d.by, agent: agentActor(d.by), kind: "download", what: d.name, url: keptUrl(d.url), tab: d.tab, outcome: d.state })),
  ].filter(i => (!filter.tab || i.tab === filter.tab) && (filter.who === "agents" ? i.agent : filter.who === "me" ? !i.agent && i.who !== "system" : true));
  return items.sort((a, b) => b.at - a.at).slice(0, Math.min(Math.max(filter.limit ?? 300, 1), 2000));
}
