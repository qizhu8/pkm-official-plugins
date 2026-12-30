/** The data model of an identity (an isolated browser profile with its own network location and emulation). */

export type ProxyScheme = "http" | "https" | "socks5";

export interface ProxyConfig {
  scheme: ProxyScheme;
  host: string;
  port: number;
  username?: string;
  /** The password lives in `pkm.secrets` (key `proxy.<identity id>`), never in identity.json. */
  hasPassword?: boolean;
}

export interface Geolocation { latitude: number; longitude: number; accuracy?: number }

export interface Emulation {
  /** ISO 3166 alpha-2 the identity claims to be in (drives the flag and the consistency check). */
  country?: string;
  /** `Intl` locale (navigator.language, number/date formats), e.g. "de-DE". */
  locale?: string;
  /** Accept-Language / navigator.languages, most preferred first. */
  languages?: string[];
  /** IANA time zone, e.g. "Europe/Berlin". */
  timezone?: string;
  geolocation?: Geolocation | null;
  /** Full User-Agent string; empty = the engine's own. */
  userAgent?: string;
  /** navigator.platform / Sec-CH-UA-Platform when a User-Agent is set ("Windows", "macOS", "Linux", "Android"). */
  uaPlatform?: string;
  /** WebRTC: never send UDP outside the proxy (default when a proxy is set). */
  webrtc?: "disable_non_proxied_udp" | "default_public_interface_only" | "default";
}

export type SitePermission = "ask" | "allow" | "block";

export interface AudioPrefs {
  /** Start windows muted (Chromium --mute-audio); the view can also mute a running window. */
  mute: boolean;
  /** Linux (PulseAudio/PipeWire): sink and source names for this identity's windows; elsewhere the OS default. */
  outputDevice?: string;
  inputDevice?: string;
  /** Defaults for sites asking for the microphone / camera. */
  microphone: SitePermission;
  camera: SitePermission;
  /** Per-site overrides, origin = "https://example.com". */
  sites: Array<{ origin: string; microphone?: SitePermission; camera?: SitePermission }>;
}

export interface Identity {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** "Burn after use": the profile and the identity are deleted when its window closes. */
  burn: boolean;
  proxy: ProxyConfig | null;
  emulation: Emulation;
  audio: AudioPrefs;
  /** `bundled` (Chromium for Testing in the plugin's data) or `system` (an installed Chrome/Edge/Chromium). */
  engine: "bundled" | "system";
  systemBrowser?: string;
  /** The program that opens it: edge, chrome, chromium, bundled (or other-…); without it, from the two above (programs.ts). */
  program?: string;
  /** Whose the folder `profile` is: the program that first opened it. The others have `profile-<program>`. */
  profileOf?: string;
  /** Per-site permission choices besides microphone and camera (geolocation, notifications, …), applied at launch. */
  permissions?: SitePermissionChoice[];
  /** Show the bookmarks bar under the address field (default true). */
  bookmarksBar?: boolean;
  /** His standing answer to cookie questions in pages that agents open or work in; missing: he is asked (consent.ts). */
  cookieAnswer?: "necessary" | "all";
  /** Last proxy check: exit IP and its country. */
  lastCheck?: { ok: boolean; ip?: string; country?: string; at: number; error?: string };
}

/** Permissions a site may ask for (Permissions API names) that the user can set per site. */
export const PERMISSION_NAMES = ["geolocation", "notifications", "camera", "microphone", "clipboard-read", "midi", "persistent-storage", "storage-access"] as const;
export type PermissionName = typeof PERMISSION_NAMES[number];
export interface SitePermissionChoice { origin: string; name: PermissionName; setting: SitePermission }

export const DEFAULT_AUDIO: AudioPrefs = { mute: false, microphone: "ask", camera: "ask", sites: [] };
