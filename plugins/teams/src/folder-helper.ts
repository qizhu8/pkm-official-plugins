/**
 * The part of pkm.teams that touches the user's OneDrive folder. PKM lets a plugin's child program, not the plugin, see
 * a folder the user allowed (`pkm.process`, `permissions.filesystem`), so this file runs as `node folder-helper.js` with
 * one JSON object on stdin and answers with one JSON object on stdout.
 *
 * It creates, reads and deletes only regular files with names of its own form in the two sub-folders and the two files
 * next to them; it never follows a link. What an answer file says is judged by the plugin, not here.
 */
import fs from "node:fs";
import path from "node:path";

export const REQUESTS = "Requests", ANSWERS = "Answers", SENDER = "PKM sender.json", FLOW = "PKM cards flow.zip";
/** An answer has at most 4000 characters of text (`\uXXXX` each at worst) and a few names. */
const MAX_ANSWER = 64 * 1024, MAX_READ = 50, ANSWER_NAME = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,150}\.json$/, CARD_NAME = /^[0-9a-f]{32}$/;

export interface Job {
  folder: string;
  /** This computer; a folder has one sender. `take`: the user chose this computer. */
  sender: { id: string; name: string; take?: boolean };
  /** Make the sub-folders and write the flow package (base64). */
  prepare?: { flow: string };
  post?: { id: string; text: string };
  /** Cards whose request file goes. */
  remove?: string[];
  read?: boolean;
  /** Answer files that were dealt with. */
  done?: string[];
}
export interface Done {
  /** Another computer sends the cards: nothing was done. */
  other?: string;
  answers?: Array<{ name: string; ageMs: number; /** Null: too large. */ text: string | null }>;
}

const isFile = (file: string) => { try { return fs.lstatSync(file).isFile(); } catch { return false; } };
/** A folder of ours: a link in its place could lead anywhere. */
function ours(dir: string, create = false): string {
  if (create) fs.mkdirSync(dir, { recursive: true });
  if (!fs.lstatSync(dir).isDirectory()) throw new Error(`${path.basename(dir)} is not a folder`);
  return dir;
}
function readSmall(file: string, max: number): string | null {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const buffer = Buffer.alloc(max + 1);
    let size = 0;
    for (let n: number; size <= max && (n = fs.readSync(fd, buffer, size, max + 1 - size, null)) > 0;) size += n;
    return size > max ? null : buffer.toString("utf8", 0, size);
  } finally { fs.closeSync(fd); }
}
function removeFile(file: string) { if (isFile(file)) fs.rmSync(file, { force: true }); }

function senderOf(file: string): { id: string; name: string } | null {
  if (!isFile(file)) return null;
  try {
    const s = JSON.parse(readSmall(file, 4096) ?? "");
    return typeof s?.id === "string" && typeof s.name === "string" ? { id: s.id, name: s.name.slice(0, 80) } : null;
  } catch { return null; }
}

export function work(job: Job): Done {
  const top = ours(job.folder), marker = path.join(top, SENDER), current = senderOf(marker);
  if (current && current.id !== job.sender.id && !job.sender.take) return { other: current.name };
  if (current?.id !== job.sender.id) { removeFile(marker); fs.writeFileSync(marker, JSON.stringify({ id: job.sender.id, name: job.sender.name })); }
  const requests = ours(path.join(top, REQUESTS), true), answers = ours(path.join(top, ANSWERS), true), out: Done = {};
  if (job.prepare) { removeFile(path.join(top, FLOW)); fs.writeFileSync(path.join(top, FLOW), Buffer.from(job.prepare.flow, "base64")); }
  if (job.post) {
    if (!CARD_NAME.test(job.post.id)) throw new Error("not a card id");
    const file = path.join(requests, `${job.post.id}.json`);
    // The same card again after an interruption: a file that is there was or will be seen, a second one would be a second card.
    if (!isFile(file)) fs.writeFileSync(file, job.post.text, { flag: "wx" });
    else if (readSmall(file, 64 * 1024) !== job.post.text) fs.writeFileSync(file, job.post.text);
  }
  for (const id of job.remove ?? []) if (CARD_NAME.test(id)) removeFile(path.join(requests, `${id}.json`));
  for (const name of job.done ?? []) if (ANSWER_NAME.test(name)) removeFile(path.join(answers, name));
  if (job.read) {
    out.answers = [];
    for (const e of fs.readdirSync(answers, { withFileTypes: true })) {
      if (out.answers.length >= MAX_READ) break;
      if (!e.isFile() || !ANSWER_NAME.test(e.name)) continue;
      const file = path.join(answers, e.name);
      // One file that OneDrive is still writing or cannot fetch now does not hold up the others.
      try { out.answers.push({ name: e.name, ageMs: Math.max(0, Date.now() - fs.statSync(file).mtimeMs), text: readSmall(file, MAX_ANSWER) }); } catch { /* the next look */ }
    }
  }
  return out;
}
