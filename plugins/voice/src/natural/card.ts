/**
 * Whether this computer has a graphics card that can speak without stuttering, and which one. Asked before the download,
 * before each start, and while the voice rests, so that PKM never sits on a card that others use.
 *
 * NVIDIA's own tool tells how busy a card is and what is free. For other cards only our program can look (Vulkan), and it
 * knows the memory but not how busy the card is; then the first sound shows whether it is fast enough.
 */
import type { PluginContext } from "@pkm/sdk";

export interface Card { /** PCI address without the domain, e.g. "41:00.0"; "" when unknown. */ id: string; name: string; freeMb: number; totalMb: number; /** 0 to 100; null: not known. */ busy: number | null; /** Its place in the program's list. */ index?: number }
export type CardProblem = "none" | "small" | "full" | "busy";
export interface Verdict { card?: Card; problem?: CardProblem; /** What the best card has: free, or all of it when that is already too little. */ haveMb?: number; needMb: number; /** There is a card, but nothing here can look into it yet. */ unknown?: true }

/** Another program works on the card: PKM would be slow, and so would the other. */
export const BUSY = 40;
/** Some room for what else is on the screen. */
const SPARE_MB = 400;
export const pci = (id: string) => /([0-9a-f]{2}:[0-9a-f]{2}\.[0-9a-f])$/i.exec(id.trim())?.[1].toLowerCase() ?? "";

export function judge(cards: Card[], needMb: number): Verdict {
  const need = needMb + SPARE_MB, most = (f: (c: Card) => number, of = cards) => Math.max(0, ...of.map(f));
  if (!cards.length) return { problem: "none", needMb: need };
  const large = cards.filter(c => c.totalMb >= need), roomy = large.filter(c => c.freeMb >= need), calm = roomy.filter(c => (c.busy ?? 0) < BUSY);
  if (!large.length) return { problem: "small", haveMb: most(c => c.totalMb), needMb: need };
  if (!roomy.length) return { problem: "full", haveMb: most(c => c.freeMb), needMb: need };
  if (!calm.length) return { problem: "busy", needMb: need };
  return { card: calm.sort((a, b) => (a.busy ?? 0) - (b.busy ?? 0) || b.freeMb - a.freeMb)[0], needMb: need };
}

/** `pkm.permissions`: is there a card, and may this plugin's programs use it? Only Linux hides it; elsewhere nothing has to be asked. */
export async function permitted(ctx: PluginContext, platform = process.platform): Promise<{ available: boolean; granted: boolean }> {
  if (platform !== "linux") return { available: true, granted: true };
  try {
    const gpu = (await ctx.call<any>("pkm.permissions", "list", {}, { deadlineMs: 5000 })).devices?.gpu;
    return { available: gpu?.available === true, granted: gpu?.granted === true };
  } catch { return { available: false, granted: false }; }
}
/** The user's click on this voice is the yes; without a click PKM's kernel refuses. */
export async function ask(ctx: PluginContext, listens = false): Promise<boolean> {
  try { return (await ctx.call<any>("pkm.permissions", "request", { devices: ["gpu"], reason: listens ? "Understand you better with the graphics card" : "Speak with a natural voice on the graphics card" })).granted === true; } catch { return false; }
}

export function parseSmi(text: string): Card[] {
  return text.split("\n").flatMap(line => {
    const [id, name, free, total, busy] = line.split(",").map(x => x.trim());
    return total && Number(total) > 0 ? [{ id: pci(id), name, freeMb: Number(free) || 0, totalMb: Number(total), busy: /^\d+$/.test(busy ?? "") ? Number(busy) : null }] : [];
  });
}
/** So long an answer about the card counts, for everybody who asks: one process for all of them. */
const CARD_MS = 10_000;
export const cardMs = () => Number(process.env.PKM_VOICE_CARD_MS) || CARD_MS;
/** Set by the programs: one of them works now, or did a moment ago. "Busy" is the mean of about a second, so that is ours. */
export const ours = { work: () => false };
const answers = new WeakMap<PluginContext, { at: number; cards: Promise<Card[] | null> }>();
/** What NVIDIA's tool says; null where it is not there. `click`: he just asked, perhaps after he closed another program. */
export function nvidia(ctx: PluginContext, click = false): Promise<Card[] | null> {
  const last = click ? undefined : answers.get(ctx);
  if (last && Date.now() - last.at < cardMs()) return last.cards;
  const mine = ours.work(), cards = look(ctx).then(all => mine ? all?.map(c => ({ ...c, busy: 0 })) ?? null : all);
  answers.set(ctx, { at: Date.now(), cards });
  return cards;
}
async function look(ctx: PluginContext, platform = process.platform): Promise<Card[] | null> {
  const tool = process.env.PKM_VOICE_SMI ?? (platform === "win32" ? `${process.env.SystemRoot ?? "C:\\Windows"}\\System32\\nvidia-smi.exe` : "nvidia-smi");
  try {
    const r = await ctx.call<{ exitCode: number | null; stdout: string }>("pkm.process", "run", { argv: [tool, "--query-gpu=pci.bus_id,name,memory.free,memory.total,utilization.gpu", "--format=csv,noheader,nounits"], limits: { timeoutMs: 8000 } }, { deadlineMs: 10_000 });
    const cards = r.exitCode === 0 ? parseSmi(r.stdout) : [];
    return cards.length ? cards : null;
  } catch { return null; }
}
/** The cards our program can use, with what NVIDIA's tool knows about them. */
export function together(program: Array<{ index: number; name: string; id: string; own: boolean; freeMb: number; totalMb: number }>, smi: Card[] | null): Card[] {
  // A card without memory of its own (part of the processor) is too slow for this.
  return program.filter(d => d.own).map((d): Card => {
    const same = smi?.find(c => c.id && c.id === pci(d.id)) ?? smi?.find(c => !pci(d.id) && c.name === d.name);
    return { id: pci(d.id), name: d.name, freeMb: same ? Math.min(same.freeMb, d.freeMb || same.freeMb) : d.freeMb, totalMb: d.totalMb, busy: same?.busy ?? null, index: d.index };
  });
}
