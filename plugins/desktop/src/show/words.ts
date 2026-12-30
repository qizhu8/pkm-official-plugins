/** A step as a sentence, and a function as the text of a manual. The program's own names stay as they are there. */
import { filled, proofOf, slot, SLOT, type Derived, type Doing, type Mark, type Param, type Part, type Step, type Thing } from "./steps.js";

export type Tongue = "en" | "zh";
const L = {
  en: {
    click: (t: string) => `Click ${t}`, right: (t: string) => `Right-click ${t}`, middle: (t: string) => `Middle-click ${t}`, twice: (t: string) => `Double-click ${t}`,
    type: (x: string, t: string) => `Type ${x} into ${t}`, adds: (x: string, t: string) => `Add ${x} in ${t}`, clear: (t: string) => `Empty ${t}`, secret: (t: string) => `Enter ${t} yourself`, unread: (n: number) => `Type something (${n} keys; PKM could not read what)`,
    choose: (x: string, t: string) => `Choose ${x} in ${t}`, on: (t: string) => `Turn ${t} on`, off: (t: string) => `Turn ${t} off`, set: (x: string, t: string) => `Set ${t} to ${x}`, keys: (k: string) => `Press ${k}`,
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
  switch (d.what) {
    case "click": return d.twice ? w.twice(t) : d.button === "right" ? w.right(t) : d.button === "middle" ? w.middle(t) : w.click(t);
    case "type": return d.secret ? w.secret(t) : d.unread ? w.unread(d.unread) : d.text ? (d.adds ? w.adds : w.type)(val(d.text), t) : w.clear(t);
    case "choose": return w.choose(val(d.option), t);
    case "check": return d.on ? w.on(t) : w.off(t);
    case "set": return w.set(val(d.value).replace(/^[“]|[”]$/g, ""), t);
    case "keys": return w.keys(d.keys.join("+"));
    case "drag": return d.out ? w.out(t) : d.to ? w.drag(t, named(d.to, w, v)) : w.by(t, [d.by && Math.abs(d.by.x) > .02 ? d.by.x > 0 ? w.to.right : w.to.left : "", d.by && Math.abs(d.by.y) > .02 ? d.by.y > 0 ? w.to.down : w.to.up : ""].filter(Boolean).join(lang === "zh" ? "、" : " and "));
  }
}
export function mark(m: Mark, lang: Tongue, v: Shown): string {
  const w = L[lang] as Words, name = short(v(m.name));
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
  const steps = p.steps.map(id => r.steps.find(s => s.id === id)!);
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
