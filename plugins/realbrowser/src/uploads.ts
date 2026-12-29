/**
 * Files of the user's that an agent may give to a web page: by path, so that the browser itself reads them and their contents
 * never pass through PKM or the model. The user allows a folder for one site of one browser, for an hour.
 */
import path from "node:path";

/** Folders whose files are never for a web page, wherever they are. */
const PRIVATE = new Set([".ssh", ".gnupg", ".aws", ".azure", ".kube", ".docker", ".pkm", ".git", "appdata", "application data", "$recycle.bin", "system volume information", ".config", ".local", "keychains"]);
const ROOTS = { win32: /^[a-z]:\\(windows|programdata|program files( \(x86\))?)(\\|$)/i, posix: /^\/(etc|proc|sys|dev|root|boot|run|var)(\/|$)/ };

export type Checked = { ok: true; file: string; folder: string } | { ok: false; why: string };
/** An absolute path of a plain local file, or why not. `platform` is for the tests. */
export function checkUpload(value: unknown, platform: NodeJS.Platform = process.platform): Checked {
  const win = platform === "win32", p = win ? path.win32 : path.posix, no = (why: string): Checked => ({ ok: false, why });
  if (typeof value !== "string" || !value || value.length > 1000 || /[\0-\x1f]/.test(value)) return no("path: one absolute path");
  // A network path would hand the user's sign-in to that server; `\\?\` and `\\.\` name devices.
  if (/^[\\/]{2}/.test(value)) return no("path: network and device paths are not possible");
  if (!p.isAbsolute(value) || win && !/^[a-z]:[\\/]/i.test(value)) return no("path: one absolute path");
  const file = p.normalize(value), folder = p.dirname(file), parts = file.slice(p.parse(file).root.length).split(p.sep);
  if (value.split(win ? /[\\/]/ : /\//).includes("..")) return no("path: without ..");
  if (win && parts.some(x => /[:*?"<>|]/.test(x) || /[. ]$/.test(x) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(x))) return no("path: not the name of a file");
  if (folder === p.parse(file).root) return no("path: files directly on a drive are not possible");
  if ((win ? ROOTS.win32 : ROOTS.posix).test(file) || parts.slice(0, -1).some(x => PRIVATE.has(x.toLowerCase())) || /^(id_(rsa|dsa|ecdsa|ed25519)|\.env|\.netrc|\.npmrc|\.git-credentials)/i.test(parts.at(-1)!))
    return no("path: PKM never uploads from this folder");
  return { ok: true, file, folder };
}

/** Which folder of the user may go to which site, until when. Kept in memory only: it ends with the plugin. */
export class UploadFolders {
  private readonly until = new Map<string, number>();
  constructor(private readonly now: () => number = Date.now) {}
  private key = (identity: string, site: string, folder: string) => [identity, site, folder.toLowerCase()].join("\n");
  has(identity: string, site: string, folder: string) { return (this.until.get(this.key(identity, site, folder)) ?? 0) > this.now(); }
  allow(identity: string, site: string, folder: string, minutes: number) { this.until.set(this.key(identity, site, folder), this.now() + minutes * 60_000); }
  end(identity: string, site: string, folder: string) { this.until.delete(this.key(identity, site, folder)); }
  forget(identity: string) { for (const k of this.until.keys()) if (k.startsWith(`${identity}\n`)) this.until.delete(k); }
}
