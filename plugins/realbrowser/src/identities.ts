/**
 * Identities on disk, in the plugin's data dir:
 *
 *   identities/<id>/identity.json   the settings (no secrets: a proxy password is in pkm.secrets `proxy.<id>`)
 *   identities/<id>/profile/        Chromium's user-data-dir: cookies, storage, history, cache — nothing shared
 *
 * Ids are generated; names are what the user sees and may change. A "burn after use" identity is deleted (folder,
 * secret) when its window closes.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { validateEmulation } from "./emulation.js";
import { DEFAULT_AUDIO, PERMISSION_NAMES, type AudioPrefs, type Identity, type SitePermissionChoice } from "./model.js";
import { validateProxy } from "./proxy.js";

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_IDENTITIES = 200;
/** Chromium's per-profile lock files: never copied when cloning (a clone of a running profile would look locked). */
const LOCKS = new Set(["SingletonLock", "SingletonCookie", "SingletonSocket", "lockfile", "DevToolsActivePort"]);

export function validateName(name: unknown): string {
  if (typeof name !== "string" || !name.trim() || name.trim().length > 80 || /[\u0000-\u001f]/.test(name)) throw new Error("name must be 1-80 printable characters");
  return name.trim();
}

function validateAudio(a: Partial<AudioPrefs>): string[] {
  const problems: string[] = [];
  const perm = (v: unknown) => v === undefined || v === "ask" || v === "allow" || v === "block";
  if (!perm(a.microphone) || !perm(a.camera)) problems.push("microphone and camera are ask, allow or block");
  for (const d of [a.inputDevice, a.outputDevice]) if (d !== undefined && (typeof d !== "string" || d.length > 256 || /[\r\n]/.test(d))) problems.push("device names are one line of at most 256 characters");
  if (a.sites !== undefined) {
    if (!Array.isArray(a.sites) || a.sites.length > 200) problems.push("sites must be a list of at most 200 entries");
    else for (const s of a.sites) {
      try { if (new URL(s.origin).origin !== s.origin) throw new Error(); } catch { problems.push(`site ${String(s?.origin)} is not an origin (https://host[:port])`); }
      if (!perm(s.microphone) || !perm(s.camera)) problems.push("site permissions are ask, allow or block");
    }
  }
  return problems;
}

function validatePermissions(list: unknown): string[] {
  if (!Array.isArray(list) || list.length > 500) return ["permissions must be a list of at most 500 entries"];
  const problems: string[] = [];
  for (const p of list as SitePermissionChoice[]) {
    try { if (new URL(p.origin).origin !== p.origin) throw new Error(); } catch { problems.push(`permission origin ${String(p?.origin)} is not an origin (https://host[:port])`); }
    if (!PERMISSION_NAMES.includes(p?.name)) problems.push(`permission name is one of ${PERMISSION_NAMES.join(", ")}`);
    if (!["ask", "allow", "block"].includes(p?.setting)) problems.push("permission setting is ask, allow or block");
  }
  return problems;
}

export class IdentityStore {
  readonly dir: string;
  constructor(dataDir: string) { this.dir = path.join(dataDir, "identities"); }

  private file(id: string) { return path.join(this.dir, id, "identity.json"); }
  /** The Chromium profile of an identity for the program that opens it (or `program`): one each, never shared. */
  profileDir(id: string, program?: string): string {
    let i: Identity | null = null;
    try { i = JSON.parse(fs.readFileSync(this.file(id), "utf8")); } catch { /* being created */ }
    const p = program ?? i?.program;
    return path.join(this.dir, id, !p || !i?.profileOf || i.profileOf === p ? "profile" : `profile-${p}`);
  }
  /** Every profile folder there is, by folder name. */
  profiles(id: string): string[] { return fs.readdirSync(path.join(this.dir, id)).filter(n => n === "profile" || n.startsWith("profile-")); }

  list(): Identity[] {
    let names: string[];
    try { names = fs.readdirSync(this.dir); } catch { return []; }
    return names.filter(n => ID.test(n)).map(n => { try { return this.get(n); } catch { return null; } })
      .filter((i): i is Identity => !!i).sort((a, b) => a.createdAt - b.createdAt);
  }

  get(id: string): Identity {
    if (typeof id !== "string" || !ID.test(id)) throw new Error(`no identity ${String(id)}`);
    let text: string;
    try { text = fs.readFileSync(this.file(id), "utf8"); } catch { throw new Error(`no identity ${id}`); }
    return JSON.parse(text) as Identity;
  }

  private write(identity: Identity) {
    const file = this.file(identity.id);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(identity, null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  /** Check and normalize the editable parts of an identity. */
  static check(patch: Partial<Identity>): void {
    const problems: string[] = [];
    if (patch.name !== undefined) validateName(patch.name);
    if (patch.proxy !== undefined && patch.proxy !== null) problems.push(...validateProxy(patch.proxy));
    if (patch.emulation !== undefined) problems.push(...validateEmulation(patch.emulation ?? {}));
    if (patch.audio !== undefined) problems.push(...validateAudio(patch.audio ?? {}));
    if (patch.permissions !== undefined) problems.push(...validatePermissions(patch.permissions));
    if (patch.bookmarksBar !== undefined && typeof patch.bookmarksBar !== "boolean") problems.push("bookmarksBar is true or false");
    if (patch.engine !== undefined && patch.engine !== "bundled" && patch.engine !== "system") problems.push("engine is bundled or system");
    if (patch.systemBrowser !== undefined && (typeof patch.systemBrowser !== "string" || patch.systemBrowser.length > 1024)) problems.push("systemBrowser must be a path");
    for (const key of ["program", "profileOf"] as const) if (patch[key] !== undefined && !/^[a-z][a-z0-9-]{0,40}$/.test(String(patch[key]))) problems.push(`${key} must be a program id`);
    if (problems.length) throw new Error(problems.join("; "));
  }

  create(spec: Partial<Identity> & { name: string }): Identity {
    if (this.list().length >= MAX_IDENTITIES) throw new Error(`at most ${MAX_IDENTITIES} identities`);
    IdentityStore.check(spec);
    const now = Date.now();
    const identity: Identity = {
      id: randomUUID().slice(0, 8) + "-" + now.toString(36), name: validateName(spec.name), createdAt: now, updatedAt: now,
      burn: !!spec.burn, proxy: spec.proxy ? { ...spec.proxy, hasPassword: !!spec.proxy.hasPassword } : null, emulation: { ...(spec.emulation ?? {}) },
      audio: { ...DEFAULT_AUDIO, ...(spec.audio ?? {}) }, engine: spec.engine ?? "bundled", ...(spec.systemBrowser ? { systemBrowser: spec.systemBrowser } : {}),
      ...(spec.program ? { program: spec.program } : {}), ...(spec.profileOf ? { profileOf: spec.profileOf } : {}),
      ...(spec.cookieAnswer === "necessary" || spec.cookieAnswer === "all" ? { cookieAnswer: spec.cookieAnswer } : {}),
    };
    fs.mkdirSync(this.profileDir(identity.id), { recursive: true, mode: 0o700 });
    this.write(identity);
    return identity;
  }

  update(id: string, patch: Partial<Identity>): Identity {
    const current = this.get(id);
    IdentityStore.check(patch);
    const next: Identity = {
      ...current,
      ...(patch.name !== undefined ? { name: validateName(patch.name) } : {}),
      ...(patch.burn !== undefined ? { burn: !!patch.burn } : {}),
      ...(patch.proxy !== undefined ? { proxy: patch.proxy ? { ...patch.proxy, hasPassword: patch.proxy.hasPassword ?? current.proxy?.hasPassword ?? false } : null } : {}),
      ...(patch.emulation !== undefined ? { emulation: { ...(patch.emulation ?? {}) } } : {}),
      ...(patch.audio !== undefined ? { audio: { ...current.audio, ...patch.audio } } : {}),
      ...(patch.engine !== undefined ? { engine: patch.engine } : {}),
      ...(patch.permissions !== undefined ? { permissions: patch.permissions.map(({ origin, name, setting }) => ({ origin, name, setting })) } : {}),
      ...(patch.bookmarksBar !== undefined ? { bookmarksBar: patch.bookmarksBar } : {}),
      ...("cookieAnswer" in patch ? { cookieAnswer: patch.cookieAnswer === "necessary" || patch.cookieAnswer === "all" ? patch.cookieAnswer : undefined } : {}),
      ...(patch.systemBrowser !== undefined ? { systemBrowser: patch.systemBrowser } : {}),
      ...(patch.program !== undefined ? { program: patch.program } : {}),
      ...(patch.profileOf !== undefined ? { profileOf: patch.profileOf } : {}),
      ...(patch.lastCheck !== undefined ? { lastCheck: patch.lastCheck } : {}),
      id, updatedAt: Date.now(),
    };
    this.write(next);
    return next;
  }

  rename(id: string, name: string): Identity { return this.update(id, { name }); }

  /** A new identity with the same settings and a copy of the profile (cookies included), never "burn after use". */
  clone(id: string, name?: string): Identity {
    const source = this.get(id);
    const copy = this.create({ ...source, name: name ?? `${source.name} (copy)`, burn: false, lastCheck: undefined });
    for (const name of this.profiles(id)) fs.cpSync(path.join(this.dir, id, name), path.join(this.dir, copy.id, name), { recursive: true, force: true, filter: src => !LOCKS.has(path.basename(src)) });
    const marks = path.join(this.dir, id, "bookmarks.json");
    if (fs.existsSync(marks)) fs.copyFileSync(marks, path.join(this.dir, copy.id, "bookmarks.json"));
    return copy;
  }

  delete(id: string): void {
    this.get(id);
    // A browser that was just closed may write its last lines meanwhile.
    fs.rmSync(path.join(this.dir, id), { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  }

  /** The identity's own folder (settings, bookmarks, activity), next to its profile. */
  folder(id: string) { return path.join(this.dir, id); }

  /** Remove everything a profile stores about sites (keep the identity's settings). */
  wipeProfile(id: string): void {
    this.get(id);
    for (const name of this.profiles(id)) fs.rmSync(path.join(this.dir, id, name), { recursive: true, force: true });
    fs.mkdirSync(this.profileDir(id), { recursive: true, mode: 0o700 });
  }
}

/** Bytes under a directory (symlinks not followed); 0 when it does not exist. */
export function dirSize(dir: string): number {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop()!;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile()) { try { total += fs.statSync(p).size; } catch { /* gone */ } }
    }
  }
  return total;
}
