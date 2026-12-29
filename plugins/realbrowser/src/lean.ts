/**
 * What the hidden page of a plugin's browser (apps.ts) does not load: nobody sees it. Stopped in the browser, for the page and its
 * workers, before it is sent. As a window for the user nothing of this applies.
 *
 * Only what is known to be for the eye or ear, or a report about use. A picture that its plugin asks for by name comes in all the same (picture.ts). Never scripts, styles (the app measures its list with them),
 * documents, or anything of the sign-in, the sync or the message box. Not here, because nothing tells them apart for certain: the
 * app's parts for calls and meetings (the check lists its script files), and maps, which load only when one is shown.
 */
export interface Skip { what: string; /** Kinds of requests as the browser calls them. */ types?: string[]; urls?: string[]; /** `ok`: answered as if it had arrived; else it fails like a missing file. */ answer: "fail" | "ok" }
export const LEAN: Skip[] = [
  // Avatars, pictures in messages, stickers, icons that are files. The app shows initials or an empty box.
  { what: "pictures", types: ["Image"], answer: "fail" },
  // Ring tones and notification sounds, videos in messages.
  { what: "sound and video", types: ["Media"], answer: "fail" },
  // The system's own letters do.
  { what: "fonts", types: ["Font"], answer: "fail" },
  // The same picture asked for by a script or by a service worker: Microsoft's addresses for profile pictures and picture previews.
  { what: "pictures", urls: ["*/profilepicture*", "*/mergedProfilePicture*", "*/views/imgo*", "*/views/imgpsh*"], answer: "fail" },
  // Reports about use (Microsoft's documented addresses for telemetry). They would be kept and sent again if they failed.
  { what: "reports about use", urls: ["https://*.events.data.microsoft.com/*", "https://browser.pipe.aria.microsoft.com/*"], answer: "ok" },
];
const like = (p: string) => new RegExp(`^${p.split("*").map(x => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`, "i");
const urls = LEAN.flatMap(s => (s.urls ?? []).map(u => ({ s, r: like(u) })));
export const leanPatterns = () => [...LEAN.flatMap(s => (s.types ?? []).map(resourceType => ({ urlPattern: "*", resourceType, requestStage: "Request" }))), ...LEAN.flatMap(s => (s.urls ?? []).map(urlPattern => ({ urlPattern, requestStage: "Request" })))];
/** `accept`: a service worker's request is always "XHR"; that it is for a picture stands in what it accepts. */
export const skipOf = (type: string, url: string, accept = ""): Skip | null => LEAN.find(s => s.types?.includes(/^image\//.test(accept) ? "Image" : type)) ?? urls.find(u => u.r.test(url))?.s ?? null;
