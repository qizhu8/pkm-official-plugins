/**
 * How a window of an identity is started: Chromium flags, environment and the profile preferences written before
 * launch. Pure (the unit tests check them); `window.ts` applies them.
 */
import path from "node:path";
import type { Identity, SitePermission } from "./model.js";

export interface LaunchOptions {
  /** Headless (tests, and cookie import/export of a closed identity); otherwise a normal browser window. */
  headless?: boolean;
  /** Port of this window's proxy bridge on 127.0.0.1 (set when the identity has a proxy). */
  bridgePort?: number;
  /** A hidden browser of another plugin (apps.ts): without the pages Edge's own extensions keep open (7 processes, about 50 MB). */
  plain?: boolean;
  /** The eye of PKM in the browser's frame (frame.ts). */
  eye?: boolean;
  /** Agent audio (only with the user's audio grant): auto-accept "share this tab" for tab audio capture. */
  tabCapture?: boolean;
  /** Agent microphone: the page's microphone is this WAV file (Chromium's fake capture device). */
  fakeMicFile?: string;
  /** Muted at start. */
  mute?: boolean;
  startUrl?: string;
  /** With the pages it had when it closed, and the sign-ins that last until then. */
  restore?: boolean;
  windowSize?: { width: number; height: number };
  /**
   * Linux: "basic" when no Secret Service (GNOME Keyring / KWallet) answers on D-Bus. Chromium would otherwise wait
   * for the D-Bus timeout (25 s) before the first request that touches cookies.
   */
  passwordStore?: "basic";
  /** Test-only extras from a local user call (e.g. --autoplay-policy). Never from agents. */
  extraArgs?: string[];
}

const ALLOWED_EXTRA = /^--(autoplay-policy=no-user-gesture-required|disable-gpu|window-position=\d+,\d+|force-device-scale-factor=[\d.]+)$/;

export function checkExtraArgs(args: unknown): string[] {
  if (args === undefined) return [];
  if (!Array.isArray(args) || args.some(a => typeof a !== "string" || !ALLOWED_EXTRA.test(a))) throw new Error("extraArgs may only hold --autoplay-policy=no-user-gesture-required, --disable-gpu, --window-position, --force-device-scale-factor");
  return args as string[];
}

export function launchArgs(identity: Identity, userDataDir: string, o: LaunchOptions = {}): string[] {
  const e = identity.emulation;
  const args = [
    "--remote-debugging-pipe", `--user-data-dir=${userDataDir}`, "--no-first-run", "--no-default-browser-check",
    // Chromium for Testing would otherwise nag about being a test build and offer to sync.
    "--disable-sync",
    // A page that stays hidden may run its timers only once a minute; an app that is listened to there would lag. Once a second stays.
    `--disable-features=ChromeWhatsNewUI,ChromeLabs,MediaRouter,DialMediaRouteProvider${o.plain ? ",IntensiveWakeUpThrottling" : ""}`,
  ];
  if (o.headless) args.push("--headless=new", "--hide-scrollbars");
  // Nobody sees or hears it: no moving pictures either. Large: without a size it is 780 × 493, and an app hides its buttons in a menu then.
  if (o.plain) args.push("--disable-component-extensions-with-background-pages", "--force-prefers-reduced-motion", ...(o.windowSize ? [] : ["--window-size=1600,1200"]));
  if (o.eye) args.push("--enable-unsafe-extension-debugging"); // lets the DevTools pipe, and only it, load our own extension
  if (o.passwordStore) args.push(`--password-store=${o.passwordStore}`);
  if (e.locale) args.push(`--lang=${e.locale}`);
  if (e.userAgent) args.push(`--user-agent=${e.userAgent}`);
  if (o.bridgePort) {
    args.push(`--proxy-server=http://127.0.0.1:${o.bridgePort}`,
      // Loopback is not proxied by default; everything else is, and nothing is resolved locally: the bridge hands
      // names to the identity's proxy, so DNS happens at the exit.
      "--proxy-bypass-list=<-loopback>",
      `--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1`);
  }
  const webrtc = e.webrtc ?? (identity.proxy ? "disable_non_proxied_udp" : "default");
  if (webrtc !== "default") args.push(`--force-webrtc-ip-handling-policy=${webrtc}`, `--webrtc-ip-handling-policy=${webrtc}`);
  if (o.plain || (o.mute ?? identity.audio.mute)) args.push("--mute-audio");
  if (o.tabCapture) args.push("--auto-accept-this-tab-capture");
  if (o.fakeMicFile) args.push("--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${o.fakeMicFile}`);
  if (o.windowSize) args.push(`--window-size=${o.windowSize.width},${o.windowSize.height}`);
  args.push(...(o.extraArgs ?? []));
  if (o.restore) args.push("--restore-last-session"); else args.push(o.startUrl ?? "about:blank");
  return args;
}

/** Environment of the browser process: time zone and UI language (covers workers and what CDP overrides miss). */
export function launchEnv(identity: Identity, platform: NodeJS.Platform = process.platform): Record<string, string> {
  const env: Record<string, string> = {};
  const e = identity.emulation;
  if (e.timezone) env.TZ = e.timezone;
  if (e.locale && platform === "linux") env.LANGUAGE = e.locale.replace("-", "_");
  if (platform === "linux") {
    if (identity.audio.outputDevice) env.PULSE_SINK = identity.audio.outputDevice;
    if (identity.audio.inputDevice) env.PULSE_SOURCE = identity.audio.inputDevice;
  }
  return env;
}

const SETTING: Record<SitePermission, number> = { ask: 3, allow: 1, block: 2 };

/**
 * Chromium profile preferences (`<profile>/Default/Preferences`) merged in before every launch: Accept-Language,
 * WebRTC IP policy, microphone/camera defaults and per-site exceptions.
 */
export function preferencesPatch(identity: Identity): Record<string, unknown> {
  const e = identity.emulation;
  const a = identity.audio;
  const webrtc = e.webrtc ?? (identity.proxy ? "disable_non_proxied_udp" : "default");
  const exceptions = (kind: "microphone" | "camera") => Object.fromEntries(a.sites.filter(s => s[kind] && s[kind] !== "ask")
    .map(s => [`${s.origin},*`, { setting: SETTING[s[kind]!], last_modified: "0" }]));
  return {
    intl: { ...(e.languages?.length || e.locale ? { accept_languages: (e.languages?.length ? e.languages : [e.locale!]).join(",") } : {}) },
    webrtc: { ip_handling_policy: webrtc, multiple_routes_enabled: webrtc === "default", nonproxied_udp_enabled: webrtc !== "disable_non_proxied_udp" },
    profile: {
      default_content_setting_values: { media_stream_mic: SETTING[a.microphone], media_stream_camera: SETTING[a.camera] },
      content_settings: { exceptions: { media_stream_mic: exceptions("microphone"), media_stream_camera: exceptions("camera") } },
    },
    ...(a.inputDevice ? { media: { default_audio_capture_device: a.inputDevice } } : {}),
  };
}

/** Deep merge for preferences (objects merge, everything else replaces). */
export function mergePrefs(base: any, patch: any): any {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return patch;
  const out: any = base && typeof base === "object" && !Array.isArray(base) ? { ...base } : {};
  for (const [k, v] of Object.entries(patch)) out[k] = v && typeof v === "object" && !Array.isArray(v) ? mergePrefs(out[k], v) : v;
  return out;
}

export const preferencesFile = (userDataDir: string) => path.join(userDataDir, "Default", "Preferences");

/** Whether a Secret Service answers on the user's session bus (`busctl --user list`); Linux only. */
export function linuxSecretService(list: (cmd: string, args: string[]) => string | null): boolean {
  const out = list("busctl", ["--user", "--no-pager", "--no-legend", "list"]);
  return !!out && /\borg\.freedesktop\.secrets\b|\borg\.kde\.kwalletd/.test(out);
}

/** Whether this machine can show a browser window (a Linux PKM over Remote-SSH usually cannot). */
export function hasDisplay(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): boolean {
  return platform !== "linux" || !!(env.DISPLAY || env.WAYLAND_DISPLAY);
}
