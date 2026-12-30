/** A step as a sentence, and a function as the text of a manual. The program's own names stay as they are there. */
import { filled, proofOf, toolKind, slot, SLOT, type Derived, type Doing, type Mark, type Param, type Part, type Step, type Thing } from "./steps.js";

export type Tongue = "en" | "zh";
const L = {
  en: {
    click: (t: string) => `Click ${t}`, right: (t: string) => `Right-click ${t}`, middle: (t: string) => `Middle-click ${t}`, twice: (t: string) => `Double-click ${t}`,
    type: (x: string, t: string) => `Type ${x} into ${t}`, adds: (x: string, t: string) => `Add ${x} in ${t}`, clear: (t: string) => `Empty ${t}`, secret: (t: string) => `Enter ${t} yourself`, unread: (n: number) => `Type something (${n} keys; PKM could not read what)`,
    choose: (x: string, t: string) => `Choose ${x} in ${t}`, on: (t: string) => `Turn ${t} on`, off: (t: string) => `Turn ${t} off`, set: (x: string, t: string) => `Set ${t} to ${x}`, keys: (k: string) => `Press ${k}`,
    setFrom: (a: string, x: string, t: string) => `Set ${t} from ${a} to ${x}`, setPart: (n: number, t: string) => `Set ${t} to about ${n} % of its length`,
    region: (x: number, y: number) => { const v = y < .33 ? "upper" : y > .67 ? "lower" : "", h = x < .33 ? "left" : x > .67 ? "right" : ""; return v && h ? `the ${v} ${h}` : v ? v === "upper" ? "the top" : "the bottom" : h ? `the ${h}` : "the middle"; },
    works: { draw: (on: string, tool: string, way: string) => `Draw a line on ${on} with ${tool}, ${way}`, erase: (on: string, _t: string, way: string) => `Erase on ${on}, ${way}`, other: (on: string, tool: string, way: string) => `Drag on ${on}${tool ? ` with ${tool}` : ""}, ${way}`, click: (on: string, tool: string, at: string) => `Click on ${on}${tool ? ` with ${tool}` : ""}, in ${at}` },
    way: (a: string, b: string) => a === b ? `in ${a}` : `from ${a} to ${b}`, canvas: "the canvas", list: (x: string) => `the list of “${x}” opens`, listGone: (x: string) => `the list of “${x}” closes`,
    drag: (t: string, to: string) => `Drag ${t} onto ${to}`, by: (t: string, w: string) => `Drag ${t} ${w}`, out: (t: string) => `Drag ${t} out of the window`,
    row: (x: string) => `the entry with ${x}`, where: (x: number, y: number) => ` (${[y < .33 ? "top" : y > .67 ? "bottom" : "", x < .33 ? "left" : x > .67 ? "right" : ""].filter(Boolean).join(" ") || "middle"}, ${Math.round(x * 100)} % from the left and ${Math.round(y * 100)} % from the top)`,
    this: "this button", place: "this place", field: "this field", beside: { left: "left of", right: "right of", above: "above", below: "below", in: "in" }, in: (t: string, w: string) => `${t} in “${w}”`, nth: (t: string, n: number, of: number) => `${t} (number ${n} of ${of})`,
    to: { left: "to the left", right: "to the right", up: "up", down: "down" }, q: (x: string) => `“${x}”`,
    opened: (x: string) => `“${x}” opens`, closed: (x: string) => `“${x}” closes`, value: (x: string, v: string) => `“${x}” shows ${v}`, state: (x: string, v: string) => `“${x}” is ${v}`, new: (x: string) => `“${x}” appears`, gone: (x: string) => `“${x}” is gone`, title: (x: string) => `the window is called “${x}”`,
    slow: (s: number) => ` (after about ${s} s)`, states: { on: "on", off: "off", selected: "selected", expanded: "open", collapsed: "closed", enabled: "ready", mixed: "partly on" } as Record<string, string>, check: "Check: ", asks: "Ask before this step.", none: "not known how to see that it is done",
  },
  zh: {
    click: (t: string) => `点击${t}`, right: (t: string) => `右键点击${t}`, middle: (t: string) => `中键点击${t}`, twice: (t: string) => `双击${t}`,
    type: (x: string, t: string) => `在${t}中输入${x}`, adds: (x: string, t: string) => `在${t}中加上${x}`, clear: (t: string) => `清空${t}`, secret: (t: string) => `您自己输入${t}`, unread: (n: number) => `输入文字（按了 ${n} 下键，PKM 读不到内容）`,
    choose: (x: string, t: string) => `在${t}中选择${x}`, on: (t: string) => `勾选${t}`, off: (t: string) => `取消勾选${t}`, set: (x: string, t: string) => `把${t}调到${x}`, keys: (k: string) => `按 ${k}`,
    setFrom: (a: string, x: string, t: string) => `把${t}从 ${a} 调到 ${x}`, setPart: (n: number, t: string) => `把${t}调到大约 ${n}% 的位置`,
    region: (x: number, y: number) => `${x < .33 ? "左" : x > .67 ? "右" : ""}${y < .33 ? "上" : y > .67 ? "下" : ""}`.replace(/^(.)$/, "$1边") || "中间",
    works: { draw: (on: string, tool: string, way: string) => `用${tool}在${on}上画线，${way}`, erase: (on: string, _t: string, way: string) => `在${on}上擦除，${way}`, other: (on: string, tool: string, way: string) => `${tool ? `用${tool}` : ""}在${on}上拖动，${way}`, click: (on: string, tool: string, at: string) => `${tool ? `用${tool}` : ""}点击${on}的${at}` },
    way: (a: string, b: string) => a === b ? `就在${a}` : `从${a}到${b}`, canvas: "画布", list: (x: string) => `“${x}”的列表打开了`, listGone: (x: string) => `“${x}”的列表关闭了`,
    drag: (t: string, to: string) => `把${t}拖到${to}`, by: (t: string, w: string) => `把${t}${w}拖动`, out: (t: string) => `把${t}拖出窗口`,
    row: (x: string) => `含有${x}的那一项`, where: (x: number, y: number) => `（${`${x < .33 ? "左" : x > .67 ? "右" : ""}${y < .33 ? "上" : y > .67 ? "下" : ""}` || "中间"}，离左边 ${Math.round(x * 100)}%，离上边 ${Math.round(y * 100)}%）`,
    this: "这个按钮", place: "这个位置", field: "这个输入框", beside: { left: "左边", right: "右边", above: "上面", below: "下面", in: "里面" }, in: (t: string, w: string) => `“${w}”里的${t}`, nth: (t: string, n: number, of: number) => `${t}（${of} 个中的第 ${n} 个）`,
    to: { left: "向左", right: "向右", up: "向上", down: "向下" }, q: (x: string) => `“${x}”`,
    opened: (x: string) => `打开了“${x}”`, closed: (x: string) => `“${x}”关闭了`, value: (x: string, v: string) => `“${x}”显示 ${v}`, state: (x: string, v: string) => `“${x}”${v}`, new: (x: string) => `出现了“${x}”`, gone: (x: string) => `“${x}”不见了`, title: (x: string) => `窗口名变成“${x}”`,
    slow: (s: number) => `（大约 ${s} 秒后）`, states: { on: "已勾选", off: "没有勾选", selected: "已选中", expanded: "已展开", collapsed: "已收起", enabled: "可以用了", mixed: "部分勾选" } as Record<string, string>, check: "检查：", asks: "这一步之前要先问。", none: "还不知道怎样看出做好了",
  },
};
type Words = (typeof L)["en"];
/** How a changing value stands in the sentence: as `<Number>` in a manual, with what it was in the list of steps. */
export type Shown = (text: string) => string;

function named(t: Thing | undefined, w: Words, v: Shown): string {
  if (!t) return w.place;
  const field = /^(edit|document|combo box|spinner)$/.test(t.role);
  let out: string;
  if (t.like) out = w.row(v(t.like));
  else if (t.name || t.near) out = w.q(v(t.name || t.near!));
  else if (t.called) out = `${w.q(t.called)}${t.place ? w.where(t.place.x, t.place.y) : ""}`;
  else if (t.beside) { const side = w.beside[t.beside.side], it = field ? w.field : t.role && t.role !== "text" ? w.this : w.place; out = w === L.zh ? `${it}（在“${t.beside.name}”的${side}）` : `${it} (${side} “${t.beside.name}”)`; }
  else out = `${field ? w.field : w.place}${t.place ? w.where(t.place.x, t.place.y) : ""}`;
  if (t.of && t.nth !== undefined) out = w.nth(out, t.nth + 1, t.of);
  return t.window ? w.in(out, v(t.window)) : out;
}
const short = (t: string) => t.length > 120 ? `${t.slice(0, 117)}…` : t;

export function sentence(s: Step, lang: Tongue, v: Shown, place = true): string {
  const w = L[lang] as Words, d: Doing = s.do, t = named(place ? s.target : s.target && { ...s.target, window: undefined }, w, v), val = (x: string) => { const y = short(v(x)); return new RegExp(`^${SLOT.source}$|^<.*>$`).test(y) ? ` ${y} `.trim() : w.q(y); };
  if (s.target?.surface && (d.what === "click" || d.what === "drag" && d.by)) {
    const on = /^(canvas|画布)$/i.test(s.target.name) ? w.canvas : w.q(s.target.name), tool = s.target.tool ? w.q(s.target.tool) : "", a = d.at ?? { x: .5, y: .5 };
    if (d.what === "click") return w.works.click(on, tool, w.region(a.x, a.y));
    const kind = tool ? toolKind(s.target.tool) : "other";
    return w.works[kind](on, tool, w.way(w.region(a.x, a.y), w.region(a.x + d.by!.x, a.y + d.by!.y)));
  }
  switch (d.what) {
    case "click": return d.twice ? w.twice(t) : d.button === "right" ? w.right(t) : d.button === "middle" ? w.middle(t) : w.click(t);
    case "type": return d.secret ? w.secret(t) : d.unread ? w.unread(d.unread) : d.text ? (d.adds ? w.adds : w.type)(val(d.text), t) : w.clear(t);
    case "choose": return w.choose(val(d.option), t);
    case "check": return d.on ? w.on(t) : w.off(t);
    case "set": if (!d.value) return w.setPart(Math.round((d.part ?? 0) * 100), t); else { const bare = (x: string) => val(x).replace(/^[“]|[”]$/g, ""); return d.from ? w.setFrom(bare(d.from), bare(d.value), t) : w.set(bare(d.value), t); }
    case "keys": return w.keys(d.keys.join("+"));
    case "drag": return d.out ? w.out(t) : d.to ? w.drag(t, named(d.to, w, v)) : w.by(t, [d.by && Math.abs(d.by.x) > .02 ? d.by.x > 0 ? w.to.right : w.to.left : "", d.by && Math.abs(d.by.y) > .02 ? d.by.y > 0 ? w.to.down : w.to.up : ""].filter(Boolean).join(lang === "zh" ? "、" : " and "));
  }
}
export function mark(m: Mark, lang: Tongue, v: Shown): string {
  const w = L[lang] as Words, name = short(v(m.name));
  if (m.popup) return m.kind === "closed" ? w.listGone(name) : w.list(name);
  return m.kind === "value" ? w.value(name, short(v(m.value ?? "")) || "—") : m.kind === "state" ? w.state(name, w.states[m.value ?? ""] ?? m.value ?? "") : w[m.kind](name);
}
/** What was different after a step, in one line: what matters most. */
export function outcome(s: Step, lang: Tongue, v: Shown): string {
  const own = (m: Mark) => m.kind === "value" && s.do.what === "type" || m.kind === "state" && s.do.what === "check" || m.kind === "value" && s.do.what === "set" || m.kind === "value" && s.do.what === "choose";
  const m = (s.after?.marks ?? []).filter(x => !own(x) && x.kind !== "gone").slice(0, 2), slow = s.after?.slow;
  return m.length ? m.map(x => mark(x, lang, v)).join(lang === "zh" ? "，" : ", ") + (slow ? (L[lang] as Words).slow(Math.round(slow / 1000)) : "") : "";
}

/** For a manual: only what is different each time is open, by its name; what always was the same stands there. */
export const asks = (params: Param[]): Shown => t => filled(t, params, {}, p => !p.ask && !p.secret).replace(SLOT, (_, k: string) => `<${k}>`).replace(/>\*/g, ">…");
/** For the list of steps: with what he did then. */
export const then = (params: Param[]): Shown => t => filled(t.replace(/\}\}\*/g, "}}…"), params);

/** The text of one function: a numbered list, his words below a step, how to see that it is done. */
/** The same as `markdown`, step by step. */
export function parts(r: Derived, p: Part, lang: Tongue): { steps: string[]; check: string } {
  const w = L[lang] as Words, v = asks(r.params), md = (t: string) => t.replace(/([*_`\[\]|])/g, "\\$1").replace(/</g, "‹").replace(/>/g, "›"), warned = new Set(r.warns.filter(x => x.taken).map(x => x.note)), lines: string[] = [];
  // What it said before he moved it is of that day only.
  const steps = p.steps.map(id => r.steps.find(s => s.id === id)!).filter(s => !s.looked).map(s => s.do.what === "set" ? { ...s, do: { ...s.do, from: undefined } } : s);
  steps.forEach((s, i) => {
    const end = outcome(s, lang, v), stop = lang === "zh" ? "。" : ".", same = i > 0 && steps[i - 1].target?.window === s.target?.window;
    lines.push(`${md(sentence(s, lang, v, !same))}${stop}${end ? `${lang === "zh" ? "" : " "}${md(end[0].toUpperCase() + end.slice(1))}${stop}` : ""}${s.risk ? `${lang === "zh" ? "" : " "}${w.asks}` : ""}`);
    for (const n of r.notes) if (n.step === s.id && !warned.has(n.id)) lines[lines.length - 1] += `\n   ${md(n.text)}`;
  });
  const proof = proofOf(steps), check = p.check ?? (proof ? mark(proof.mark, lang, v) : w.none);
  return { steps: lines, check: `${md(check)}${/[.。!！]$/.test(check) ? "" : lang === "zh" ? "。" : "."}` };
}
export function markdown(r: Derived, p: Part, lang: Tongue): string {
  const { steps, check } = parts(r, p, lang);
  return [...steps.map((s, i) => `${i + 1}. ${s}`), "", `${(L[lang] as Words).check}${check}`].join("\n");
}
export { slot };

const HOW = {
  en: { name: (n: string, id: string) => `Found by its name “${n}” in what Windows tells about this window${id ? ` (the program calls it ${id})` : ""}, not by its place on the screen. `, near: (n: string) => `A field without a name of its own, found by the words “${n}” beside it. `, row: (n: string) => `The entry of the list that has “${n}” in it. `,
    surface: (n: string, id: string) => `Found as “${n}”${id ? ` (the program calls it ${id})` : ""}. The place is kept as a part of it, so it still fits when the window has another size. `, nameless: "It has no name. PKM keeps a very small picture of it and where it stands; after an update of the program it may not find it again. ", beside: (n: string) => `It has no name. PKM looks for “${n}” and presses beside it. `,
    click: "PKM presses its middle with the mouse.", drag: "PKM presses, moves the mouse along the same way, and lets go.", type: "PKM presses into it, takes out what stands there, and types.", set: "PKM presses it, then moves it with the arrow keys until it says the same.", keys: "PKM presses the same keys.", choose: "PKM opens it and presses the entry with that name.", secret: "PKM never types a password: this one is yours.", guess: " Before anything that cannot be taken back, PKM asks." },
  zh: { name: (n: string, id: string) => `按名字“${n}”找到它：名字来自 Windows 提供的窗口信息${id ? `（程序内部叫 ${id}）` : ""}，不靠屏幕上的位置。`, near: (n: string) => `这个输入框自己没有名字，靠旁边的文字“${n}”找到。`, row: (n: string) => `列表里含有“${n}”的那一项。`,
    surface: (n: string, id: string) => `按“${n}”找到它${id ? `（程序内部叫 ${id}）` : ""}。位置按它的比例记下，窗口大小变了也合适。`, nameless: "它没有名字。PKM 记下一张很小的图和它的位置；程序更新后可能找不到。", beside: (n: string) => `它没有名字。PKM 先找到“${n}”，再点它旁边。`,
    click: "PKM 用鼠标点它的中间。", drag: "PKM 按下鼠标，照同样的路线移动，再松开。", type: "PKM 点进去，清掉原来的内容，再输入。", set: "PKM 点它，再用方向键调到一样的数值。", keys: "PKM 按同样的键。", choose: "PKM 打开它，再点那个名字的选项。", secret: "PKM 从不输入密码：这一步由你来做。", guess: "做不能撤销的事之前，PKM 会先问。" },
};
/** How PKM finds the thing and what it does then, for somebody who asks: it says what again.ts really does. */
export function how(s: Step, lang: Tongue, v: Shown): string {
  const w = HOW[lang], t = s.target, d = s.do, id = t?.id ?? "";
  const finds = !t || d.what === "keys" ? "" : t.surface ? w.surface(t.name, id) : t.like ? w.row(v(t.like)) : t.name ? w.name(v(t.name), id) : t.near ? w.near(t.near) : t.beside ? w.beside(t.beside.name) : w.nameless;
  return finds + (d.what === "type" && d.secret ? w.secret : d.what === "check" ? w.click : w[d.what]) + (s.risk ? w.guess : "");
}

export type StageName = "where" | "use" | "result" | "undo" | "settings" | "limits";
/** How far a function is known (STAGES.md of the user manuals): open, said by him, or proven by a repeat that a program read back. */
export interface Stage { stage: StageName; state: "open" | "said" | "proven"; text?: string }
export function stages(r: Derived, p: Part, lang: Tongue): Stage[] {
  const v = asks(r.params), t = r.tried?.[p.first], seen = t?.state === "proven" && !t.old, steps = p.steps.map(id => r.steps.find(s => s.id === id)!).filter(s => !s.looked), { check } = parts(r, p, lang);
  const known = !!p.check || !!proofOf(steps), its = steps.filter(s => s.target && !s.target.surface && s.do.what === "click" && !s.target.window).slice(0, 3).map(s => s.target!.name), named = its.filter(Boolean);
  const where = its.length ? its.length === named.length ? named.map(v).join(" › ") : "" : steps[0]?.target ? v(steps[0].target.name || steps[0].target.near || "") : steps[0] ? sentence(steps[0], lang, v) : "";
  const took = p.undo ? r.steps.find(s => s.id === p.undo) : undefined, undo = r.undos?.[p.first] ?? (took ? sentence(took, lang, v) : t?.undone && !t.old ? "Ctrl+Z" : "");
  const is = (stage: StageName, text: string, proven = false): Stage => ({ stage, state: !text ? "open" : proven ? "proven" : "said", ...(text ? { text } : {}) });
  const warns = r.warns.filter(w => w.taken && p.steps.includes(r.notes.find(n => n.id === w.note)?.step ?? "")), final = warns.some(w => w.kind === "final");
  const others = steps.some(s => s.target?.surface) && !steps.some(s => s.do.what === "set") ? r.parts.filter(x => x !== p && !x.folded && x.steps.some(id => r.steps.find(s => s.id === id)?.do.what === "set")).map(x => x.name) : [];
  return [is("where", where, seen), is("use", steps.length ? String(steps.length) : "", seen), is("result", known ? check : "", seen), ...(undo === "-" || final ? [] : [is("undo", undo, seen && t!.undone === true)]),
    ...(others.length ? [is("settings", others.join(", "))] : []), ...(warns.length ? [is("limits", warns.map(w => w.text).join(" "))] : [])];
}
