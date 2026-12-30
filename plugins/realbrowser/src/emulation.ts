/**
 * Emulation of where an identity "is": Accept-Language and locale, time zone, geolocation and (optionally) the
 * User-Agent with its client hints. Pure builders: the window applies `targetCommands` to every page, frame and
 * worker it attaches to (new tabs included) and `launchEnv`/flags at start; `consistency` explains mismatches.
 */
import { COUNTRIES, country as countryOf, distanceKm } from "./countries.js";
import type { Emulation } from "./model.js";

export type Command = [method: string, params: Record<string, unknown>];

export function validTimezone(tz: string): boolean {
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; }
}

export function validLocale(tag: string): boolean {
  try { return Intl.getCanonicalLocales(tag).length === 1 && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(tag); } catch { return false; }
}

/** Problems with an emulation, as messages; empty = valid. */
export function validateEmulation(e: Emulation): string[] {
  const problems: string[] = [];
  if (e.country !== undefined && e.country !== "" && !countryOf(e.country)) problems.push(`unknown country ${e.country}`);
  if (e.locale && !validLocale(e.locale)) problems.push(`locale ${e.locale} is not a BCP 47 tag`);
  if (e.languages !== undefined) {
    if (!Array.isArray(e.languages) || e.languages.length > 10) problems.push("languages must be a list of at most 10 tags");
    else for (const l of e.languages) if (!validLocale(l)) problems.push(`language ${l} is not a BCP 47 tag`);
  }
  if (e.timezone && !validTimezone(e.timezone)) problems.push(`unknown time zone ${e.timezone}`);
  if (e.geolocation) {
    const { latitude, longitude, accuracy } = e.geolocation;
    if (!(typeof latitude === "number" && latitude >= -90 && latitude <= 90)) problems.push("latitude must be between -90 and 90");
    if (!(typeof longitude === "number" && longitude >= -180 && longitude <= 180)) problems.push("longitude must be between -180 and 180");
    if (accuracy !== undefined && !(typeof accuracy === "number" && accuracy > 0 && accuracy <= 100_000)) problems.push("accuracy must be 1-100000 m");
  }
  if (e.userAgent !== undefined && (typeof e.userAgent !== "string" || e.userAgent.length > 512 || /[\r\n]/.test(e.userAgent))) problems.push("userAgent must be one line of at most 512 characters");
  if (e.webrtc !== undefined && !["disable_non_proxied_udp", "default_public_interface_only", "default"].includes(e.webrtc)) problems.push("webrtc must be disable_non_proxied_udp, default_public_interface_only or default");
  return problems;
}

/** A preset for a country: its main language (plus English as a fallback), capital's time zone and location. */
export function presetFor(code: string): Emulation {
  const c = countryOf(code);
  if (!c) throw new Error(`unknown country ${code}`);
  const languages = [...new Set([...c.languages, c.languages[0].split("-")[0], "en"])];
  return { country: c.code, locale: c.languages[0], languages, timezone: c.timezones[0], geolocation: { latitude: c.lat, longitude: c.lon, accuracy: 100 } };
}

/** `["de-DE", "de", "en"]` → `de-DE,de,en`; Chromium adds the q-values itself (`de-DE,de;q=0.9,en;q=0.8`). */
export function acceptLanguage(languages: string[] | undefined): string {
  return (languages ?? []).join(",");
}

const BRANDS = (major: string) => [{ brand: "Chromium", version: major }, { brand: "Not_A Brand", version: "24" }];

/**
 * CDP commands for one attached target. `engineUserAgent` is the browser's own (Browser.getVersion) — needed because
 * `Network.setUserAgentOverride` also carries Accept-Language and must name some User-Agent.
 * `kind`: pages and frames get everything; workers only what applies to them.
 */
export function targetCommands(e: Emulation, engineUserAgent: string, kind: "page" | "iframe" | "worker" = "page"): Command[] {
  const out: Command[] = [];
  const languages = e.languages?.length ? e.languages : e.locale ? [e.locale] : [];
  const userAgent = e.userAgent || engineUserAgent;
  // Languages alone stand in the profile and the start options (flags.ts), which is enough for pages, frames and workers. This command
  // would take the browser's own client hints away: a Chrome that no longer says that it is one.
  if (e.userAgent) {
    const major = /Chrome\/(\d+)/.exec(userAgent)?.[1] ?? "0";
    const params: Record<string, unknown> = { userAgent };
    if (languages.length) params.acceptLanguage = acceptLanguage(languages);
    if (e.uaPlatform) {
      params.platform = ({ Windows: "Win32", macOS: "MacIntel", Linux: "Linux x86_64", Android: "Linux armv8l" } as Record<string, string>)[e.uaPlatform] ?? e.uaPlatform;
      params.userAgentMetadata = { brands: BRANDS(major), fullVersion: /Chrome\/([\d.]+)/.exec(userAgent)?.[1] ?? major, platform: e.uaPlatform,
        platformVersion: "", architecture: "x86", model: "", mobile: e.uaPlatform === "Android" };
    }
    out.push(["Network.setUserAgentOverride", params]);
  }
  if (e.timezone) out.push(["Emulation.setTimezoneOverride", { timezoneId: e.timezone }]);
  if (kind === "worker") return out;
  if (e.locale) out.push(["Emulation.setLocaleOverride", { locale: e.locale }]);
  if (e.geolocation) out.push(["Emulation.setGeolocationOverride", { latitude: e.geolocation.latitude, longitude: e.geolocation.longitude, accuracy: e.geolocation.accuracy ?? 100 }]);
  return out;
}

/** `detail`: the value checked; `note`: why there is nothing to compare (a code the view translates). */
export interface Check { id: "timezone" | "language" | "geolocation" | "exit" | "webrtc"; status: "ok" | "warn" | "unknown"; detail?: string;
  note?: "no-country" | "machine-timezone" | "machine-language" | "geo-off" | "no-proxy" | "run-check" }

/**
 * Do time zone, language, location and the proxy's exit country tell the same story? Each check is `ok`, `warn`
 * (inconsistent: sites can notice) or `unknown` (nothing to compare). `exitCountry` comes from the proxy check.
 */
export function consistency(e: Emulation, opts: { exitCountry?: string | null; proxy: boolean }): Check[] {
  const c = countryOf(e.country);
  const checks: Check[] = [];
  if (!c) {
    checks.push({ id: "timezone", status: "unknown", note: "no-country" });
  } else {
    checks.push(e.timezone ? { id: "timezone", status: c.timezones.includes(e.timezone) ? "ok" : "warn", detail: e.timezone }
      : { id: "timezone", status: "warn", note: "machine-timezone" });
    const primary = (e.languages?.[0] ?? e.locale ?? "");
    const lang = primary.split("-")[0];
    checks.push(primary ? { id: "language", status: c.languages.some(l => l === primary || l.split("-")[0] === lang) ? "ok" : "warn", detail: primary }
      : { id: "language", status: "warn", note: "machine-language" });
    if (e.geolocation) {
      const km = Math.round(distanceKm({ lat: e.geolocation.latitude, lon: e.geolocation.longitude }, c));
      checks.push({ id: "geolocation", status: km <= c.radiusKm ? "ok" : "warn", detail: `${km} km` });
    } else checks.push({ id: "geolocation", status: "unknown", note: "geo-off" });
  }
  if (!opts.proxy) checks.push({ id: "exit", status: c ? "warn" : "unknown", note: "no-proxy" });
  else if (!opts.exitCountry) checks.push({ id: "exit", status: "unknown", note: "run-check" });
  else checks.push({ id: "exit", status: !c || opts.exitCountry.toUpperCase() === c.code ? "ok" : "warn", detail: opts.exitCountry.toUpperCase() });
  const webrtc = e.webrtc ?? (opts.proxy ? "disable_non_proxied_udp" : "default");
  checks.push({ id: "webrtc", status: !opts.proxy || webrtc === "disable_non_proxied_udp" ? "ok" : "warn", detail: webrtc });
  return checks;
}

/** Every known country code (the view lists them). */
export const countryCodes = () => COUNTRIES.map(c => c.code);
