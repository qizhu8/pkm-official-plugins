/**
 * The accessibility tree as the model reads it: one short line per element that says something, with an id that stays the
 * same as long as the element is there. So a later look can say only what changed.
 *
 * `e12 btn "Send"` · `e7 edit "Name" ="Anna" focused` · `@120,340` only where two elements read the same (their place in
 * the window, to tell them apart; it is no target).
 */
import type { UiTree } from "@pkm/sdk/contracts/computer-v2";

type Node = UiTree["nodes"][number] & { at?: { x: number; y: number }; state?: string; automationId?: string };

export const ROLE: Record<string, string> = { button: "btn", "split button": "btn", "check box": "check", "radio button": "radio", "combo box": "combo", hyperlink: "link", "list item": "item", "menu item": "menu", "tree item": "item", "tab item": "tab",
  "data item": "cell", document: "doc", "tool bar": "bar", "header item": "head", "progress bar": "progress", "semantic zoom": "zoom" };
/** What can be used; the rest is shown only for its text. */
export const USABLE = new Set(["button", "split button", "check box", "combo box", "edit", "hyperlink", "list item", "menu item", "radio button", "slider", "spinner", "tab item", "tree item", "data item", "document", "calendar"]);
/** Never says anything the elements inside it do not say. */
const SILENT = new Set(["pane", "group", "custom", "window", "title bar", "scroll bar", "thumb", "separator", "menu bar", "tool bar", "list", "tree", "tab", "table", "data grid", "header", "app bar", "element", "image", "progress bar", "tool tip"]);
const MOST = 120;
const BROWSER = /^(msedge|chrome|firefox|brave|opera|vivaldi|arc|acrobat|acrord32)/i;
/** The buttons every window has, also one that is only a picture. */
const CAPTION = /^(minimi[sz]e|maximi[sz]e|restore( down)?|close|最小化|最大化|还原|向下还原|关闭)$/i;

const cut = (s: string, max: number) => { const all = [...s]; return all.length > max ? `${all.slice(0, max - 1).join("")}…` : s; };
/** A long value shows its beginning and its end: what was typed last is there. */
const middle = (s: string, max: number) => { const all = [...s]; return all.length > max ? `${all.slice(0, max * 0.6 | 0).join("")}…${all.slice(-(max * 0.4 | 0)).join("")}` : s; };
const flat = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

export interface Line { id: string; text: string; node: Node }

export class TreeView {
  /** Element → its id, while it is there. */
  private ids = new Map<string, string>();
  private next = 1;
  private shown: Line[] = [];
  private of = new Map<Node, string>();
  private more = false;
  private blind = false;

  /** Take over a new look. Returns the lines of what is there now. */
  update(tree: UiTree | undefined, app = ""): Line[] {
    const nodes = (tree?.nodes ?? []) as Node[];
    const byId = new Map(nodes.map(n => [n.id, n]));
    const useful = nodes.filter(n => {
      const name = flat(n.name);
      if (n.password || USABLE.has(n.role)) return !!name || n.role === "edit" || n.role === "document" || n.role === "combo box";
      if (SILENT.has(n.role)) return n.role === "image" && name.length > 3 && !/^(icon|image|logo)$/i.test(name);
      // A text that only repeats the element it is in.
      const parent = n.parent ? byId.get(n.parent) : undefined;
      return !!name && flat(parent?.name) !== name;
    });
    this.more = !!tree?.truncated || useful.length > MOST;
    // A page that is drawn (a map, a canvas, a scanned file) says nothing, although the browser around it does.
    const pages = BROWSER.test(app) ? nodes.filter(n => n.role === "document" && !flat(n.value)) : [];
    const within = (n: Node, page: Node) => { for (let p = n.parent; p; p = byId.get(p)?.parent ?? null) if (p === page.id) return true; return false; };
    this.blind = pages.length > 0 && pages.every(page => useful.filter(n => n !== page && within(n, page)).length < 2);
    // Buttons nobody named (icons only): the list does not tell which is which.
    const page = nodes.filter(n => pages.some(p => within(n, p)) && USABLE.has(n.role)), mute = page.filter(n => !flat(n.name) && !["edit", "document", "combo box"].includes(n.role)).length;
    this.blind ||= mute >= 4 && mute > page.length / 2;
    const used = new Map<string, number>(), ids = new Map<string, string>();
    const same = new Map<string, number>();
    for (const n of useful) { const k = `${n.role}|${flat(n.name)}`; same.set(k, (same.get(k) ?? 0) + 1); }
    const all = useful.map(n => {
      const name = flat(n.name), base = `${n.role}|${n.automationId ?? ""}|${n.role === "document" ? "" : name}`;
      const nth = used.get(base) ?? 0;
      used.set(base, nth + 1);
      const key = `${base}|${nth}`, id = this.ids.get(key) ?? `e${this.next++}`;
      ids.set(key, id);
      const flags = [n.password ? "password" : "", n.state ?? "", n.focused ? "focused" : "", n.enabled === false ? "disabled" : ""].filter(Boolean).join(" ");
      const value = n.password ? "" : flat(n.value) && flat(n.value) !== name ? ` ="${middle(flat((n.value ?? "").trimEnd().replace(/\r\n|[\r\n]/g, " ⏎ ")), 100)}"` : "";
      const twice = (same.get(`${n.role}|${name}`) ?? 0) > 1 || !name;
      const place = twice && n.rect ? ` @${Math.round(n.rect.x + n.rect.width / 2)},${Math.round(n.rect.y + n.rect.height / 2)}` : "";
      return { id, node: n, text: `${id} ${ROLE[n.role] ?? n.role}${name ? ` "${cut(name, 80)}"` : ""}${value}${flags ? ` ${flags}` : ""}${place}` };
    });
    // Too many: what is new, has the focus or can be used in the page stays, the browser's own buttons and mere text go first.
    const old = this.ids, inPage = new Set(pages.length ? useful.filter(n => pages.some(p => n === p || within(n, p))) : useful);
    const known = new Set(old.values());
    const worth = (l: Line) => (known.size && !known.has(l.id) ? 8 : 0) + (l.node.focused ? 8 : 0) + (inPage.has(l.node) ? 3 : 0) + (USABLE.has(l.node.role) ? 2 : 0);
    const kept = all.length > MOST ? new Set([...all].sort((a, b) => worth(b) - worth(a)).slice(0, MOST)) : null;
    this.shown = kept ? all.filter(l => kept.has(l)) : all;
    this.ids = ids;
    this.of = new Map(all.map(l => [l.node, l.id]));
    return this.shown;
  }

  get lines(): Line[] { return this.shown; }
  /** The ids of everything that is there, also what the list left out. */
  get all(): Set<string> { return new Set(this.of.values()); }
  idOf(n: UiTree["nodes"][number]): string | undefined { return this.of.get(n as Node); }
  /** The element is there now: its node, for the helper. */
  find(id: string): Node | undefined { for (const [node, own] of this.of) if (own === id) return node; return undefined; }

  /** Whether the elements say enough to work without a picture: some can be used and have a name. */
  get readable(): boolean {
    return !this.blind && this.shown.filter(l => USABLE.has(l.node.role) && (flat(l.node.name) || flat(l.node.value)) && !CAPTION.test(flat(l.node.name))).length >= 2;
  }

  full(): string {
    return [...this.shown.map(l => l.text), ...(this.more ? ["(more elements are not listed; scroll, or look)"] : [])].join("\n") || "(this window tells nothing about its elements)";
  }

  /** What changed since `before` (the lines the model has), or null when most of it did: then all of it is shorter. */
  since(before: Line[]): string | null {
    const old = new Map(before.map(l => [l.id, l.text])), now = new Map(this.shown.map(l => [l.id, l.text]));
    const bare = (t: string) => t.replace(/ @-?\d+,-?\d+$/, "");
    const lines = [...this.shown.filter(l => !old.has(l.id)).map(l => `+ ${l.text}`), ...this.shown.filter(l => old.has(l.id) && bare(old.get(l.id)!) !== bare(l.text)).map(l => `~ ${l.text}`)];
    const gone = before.filter(l => !now.has(l.id)).map(l => l.id);
    if (gone.length) lines.push(`- ${gone.join(" ")}`);
    if (!lines.length) return "(no element changed)";
    return lines.join("\n").length > this.full().length * 0.7 ? null : lines.join("\n");
  }
}
