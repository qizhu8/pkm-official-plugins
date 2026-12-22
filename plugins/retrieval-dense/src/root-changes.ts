/**
 * `root.changed` → the corpus documents and folders an index must refresh. Only the Knowledge content areas count:
 * everything else on the Root (`packages/`, source checkouts, build output) never touches the index. A folder that
 * appeared, vanished or was summarized by the watcher (a burst of changes) is rescanned on its own through
 * `pkm.knowledge documents { under }`, never by rebuilding the whole corpus.
 */
export interface DocTarget { kind: string; path: string }
export interface FolderTarget { kind: string; area: string; path: string }
export interface RootChanges { documents: DocTarget[]; folders: FolderTarget[]; files: number }
interface PathChange { path?: unknown; directory?: unknown; exists?: unknown; changes?: unknown }

const KIND_OF: Record<string, string> = { notes: "note", skills: "skill", papers: "research", scripts: "script" };

/** Which corpus document a Root path belongs to, "folder" when the path is (or was) a folder to rescan, or null. */
export function documentFor(rootPath: string, change: { directory?: unknown; exists?: unknown } = {}): DocTarget | "folder" | null {
  const [area, ...rest] = rootPath.split("/");
  const kind = KIND_OF[area];
  if (!kind) return null;
  const rel = rest.join("/");
  if (!rel) return "folder";
  if (rest.some(part => part.startsWith("."))) {
    // Script identity sidecars (`.file.pkm.json`) belong to their Script; other hidden files are not content.
    const name = rest.at(-1)!, sidecar = /^\.(.+)\.pkm\.json$/.exec(name);
    return area === "scripts" && sidecar && rest.slice(0, -1).every(p => !p.startsWith(".")) ? { kind, path: [...rest.slice(0, -1), sidecar[1]].join("/") } : null;
  }
  if (change.directory === true) return area === "scripts" || !rest.some(isAssets) ? "folder" : null;
  // A Script path that is gone may have been a file or a folder: rescanning it as a folder covers both.
  if (area === "scripts") return change.exists === false ? "folder" : { kind, path: rel };
  // Resources live in `<doc>.assets/`; the Todo Board file there changes its Note.
  const assets = rest.findIndex(isAssets);
  if (assets >= 0) return kind === "note" && rest.at(-1) === "pkm-todo-board.json" && assets === rest.length - 2
    ? { kind, path: `${rest.slice(0, assets + 1).join("/").replace(/\.assets$/i, "")}.md` } : null;
  if (rel.toLowerCase().endsWith(".md")) return { kind, path: rel };
  return change.exists === false ? "folder" : null;
}

const isAssets = (part: string) => part === "_assets" || part.toLowerCase().endsWith(".assets");

/** Documents and folders a `root.changed` payload names, folders inside other named folders and documents inside them dropped. */
export function rootChanges(paths: PathChange[]): RootChanges {
  const documents = new Map<string, DocTarget>();
  const folders = new Map<string, FolderTarget>();
  let files = 0;
  for (const change of paths) {
    const rootPath = String(change?.path ?? "");
    const target = documentFor(rootPath, change ?? {});
    if (!target) continue;
    files += Number.isFinite(Number(change.changes)) && Number(change.changes) > 0 ? Number(change.changes) : 1;
    if (target === "folder") {
      const [area, ...rest] = rootPath.split("/");
      folders.set(rootPath, { kind: KIND_OF[area], area, path: rest.join("/") });
    } else documents.set(`${target.kind}:${target.path}`, target);
  }
  const all = [...folders.values()];
  const inside = (area: string, path: string, f: FolderTarget) => f.area === area && (f.path === "" || path.startsWith(`${f.path}/`));
  const kept = all.filter(f => !all.some(o => o !== f && inside(f.area, f.path, o)));
  const areaOf = (kind: string) => Object.keys(KIND_OF).find(a => KIND_OF[a] === kind)!;
  return { documents: [...documents.values()].filter(d => !kept.some(f => f.area === areaOf(d.kind) && (f.path === d.path || inside(f.area, d.path, f)))), folders: kept, files };
}

/** Whether an indexed document lives at or below `folder` (Scripts are keyed by identity: their legacy path URI says where). */
export function inFolder(document: { skill_id: string; content_type?: string; metadata?: Record<string, unknown> }, folder: FolderTarget): boolean {
  if (folder.kind === "script") {
    if (document.content_type !== "script") return false;
    if (!folder.path) return true;
    const uri = String(document.metadata?.legacy_uri ?? ""), base = `pkm://scripts/${folder.path.split("/").map(encodeURIComponent).join("/")}`;
    return uri === base || uri.startsWith(`${base}/`);
  }
  const prefix = `${folder.kind}:`;
  if (!document.skill_id.startsWith(prefix)) return false;
  // Keys drop `.md`: the Note `X` (X.md) is not inside the folder `X/`.
  const key = document.skill_id.slice(prefix.length);
  return !folder.path || key.startsWith(`${folder.path}/`);
}

/** Plain-language cause of an update, for Status (`building.cause`). */
export function causeOf(changes: RootChanges): { kind: "files" | "folder"; count: number; where: string } {
  const where = changes.folders.length === 1 && !changes.documents.length ? [changes.folders[0].area, changes.folders[0].path].filter(Boolean).join("/")
    : commonFolder([...changes.folders.map(f => [f.area, f.path].filter(Boolean).join("/")), ...changes.documents.map(d => `${Object.keys(KIND_OF).find(a => KIND_OF[a] === d.kind)}/${d.path}`)]);
  return { kind: changes.folders.length ? "folder" : "files", count: changes.files, where };
}

function commonFolder(paths: string[]): string {
  if (!paths.length) return "";
  let parts = paths[0].split("/").slice(0, -1);
  for (const p of paths.slice(1)) {
    const other = p.split("/");
    let i = 0;
    while (i < parts.length && parts[i] === other[i]) i++;
    parts = parts.slice(0, i);
  }
  return parts.join("/") || paths[0].split("/")[0];
}
