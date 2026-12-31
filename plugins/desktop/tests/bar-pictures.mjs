// The bar as the helper draws it, as pictures: PW=<node_modules with playwright-core> CHROME=<chrome> node tests/bar-pictures.mjs <folder>
import fs from "node:fs"; import path from "node:path"; import { createRequire } from "node:module";
import { grantCard, panel, Trail } from "../dist/index.js"; import { simHelper, stdioLink } from "./support/sim.mjs";
const { chromium } = createRequire(`${process.env.PW}/`)("playwright-core"), out = process.argv[2] ?? "bar"; fs.mkdirSync(out, { recursive: true });
const hex = c => `rgb(${c & 255},${c >> 8 & 255},${c >> 16 & 255})`, esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;"), SIGN = { Check: "✓", Cross: "✕", Play: "▶", Ring: "○", Dot: "●", Bang: "!", Up: "⌃", Down: "⌄", MouseMiddle: "🖱", Half: "◐" };
const draw = w => w ? `<div style="position:relative;width:${w.at[2] / w.scale}px;height:${w.at[3] / w.scale}px">${w.ink.filter(Boolean).map(i => { const [x, y, a, b] = i.at, at = `position:absolute;left:${x}px;top:${y}px;width:${a}px;height:${b}px;`;
  return i.is === "round" ? `<div style="${at}background:${hex(i.color)};opacity:${i.alpha};border-radius:${i.radius}px"></div>` : i.is === "icon" ? `<div style="${at}color:${hex(i.color)};font-size:${b}px;line-height:${b}px;text-align:center">${SIGN[i.icon] ?? "?"}</div>`
    : `<div style="${at}color:${hex(i.color)};font-size:${i.size}px;line-height:${b}px;font-weight:${i.bold ? 600 : 400};text-align:${i.center ? "center" : "left"};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(i.text)}</div>`; }).join("")}</div>` : "";
const busy = (doing, more) => lang => ({ state: "running", goal: lang === "en" ? "Learn Microsoft Paint" : "学习画图", steps: [], usage: { calls: 0 }, limits: {}, trail: new Trail().data(), doing: { at: Date.now(), ...doing }, ...more });
const STATES = [["looks", busy({ kind: "look", n: 91 })], ["looks-long", busy({ kind: "look", n: 91, what: "View", at: Date.now() - 5e3 })], ["thinks", busy({ kind: "think", at: Date.now() - 6e3 })], ["tries", busy({ kind: "try", what: "Square root", n: 3, of: 12 })], ["plain", l => ({ ...busy({})(l), doing: undefined })]];
function record(lang, { ask, news } = {}) {
  const zh = lang !== "en", s = (en, cn) => zh ? cn : en, t = new Trail(), ref = f => ({ app: "mspaint", function: f }), paint = s("Paint", "画图");
  const [a, b, c] = t.plan([{ words: s("Open the picture", "打开图片"), how: "action", name: s("Open a file", "打开文件") }, { words: s("Select the middle", "选中中间部分"), how: "manual", name: `${paint} › ${s("Select", "选择")}`, ref: ref("select") }, { words: s("Crop the picture", "裁剪图片"), how: "action", name: s("Crop a picture", "裁剪图片") },
    { words: s("Write the date in the corner", "在角上写日期"), how: "hand", why: s("no Action for it yet", "还没有对应的 Action") }, { words: s("Make the weekly report", "生成周报"), how: "recipe", name: s("Weekly report", "周报") }]);
  const go = (id, b, e) => { t.begin(b, id); if (e) { t.steps.find(x => x.id === id).at -= e.ms; t.end(id, e); } };
  go(a, { words: s("Open the picture", "打开图片"), how: "action", name: s("Open a file", "打开文件"), run: "r1" }, { state: "done", saw: "beach.png, 1280 × 960", ms: 2000 });
  go(b, { words: s("Select the middle", "选中中间部分"), how: "manual", name: `${paint} › ${s("Select", "选择")}`, ref: ref("select") }, { state: "done", ms: 3000, nano: 1e8 });
  go(c, { words: s("Crop the picture", "裁剪图片"), how: "action", name: s("Crop a picture", "裁剪图片"), run: "r2" });
  t.turn(c, s("the keys did nothing, took the menu", "快捷键没有反应，改用菜单"));
  t.wrote([{ id: "1", at: news ? Date.now() : 1, what: "changed", app: "mspaint", appName: paint, function: { id: "crop", name: s("Crop", "裁剪") }, differences: [{ line: s("Step 1", "第 1 步"), was: "Ctrl+Shift+X", now: s("Image › Crop", "图像 › 裁剪") }], because: { kind: "task" } }]);
  if (ask) void t.ask(s("I can't find “Crop” in this Paint. How shall I go on?", "这个版本的画图里找不到“裁剪”。怎么继续？"), [{ id: "show", label: s("Let me show you", "我来示范"), main: true }, { id: "other", label: s("Another way", "换个办法") }, { id: "skip", label: s("Leave it out", "跳过这步") }]);
  return { state: "running", goal: s("Get the holiday pictures ready for the report", "把假期照片准备好放进周报"), steps: [], usage: { calls: 1, pictures: 0, input: 900, cached: 0, output: 100, about: false, copilotNanoAiu: 1e8, creditCalls: 1 }, source: { copilot: true, name: "GitHub Copilot", model: "Claude Haiku 5.5", routed: false }, limits: { tokens: 200000, credits: 20, pictures: 40 }, trail: t.data(), teaches: true };
}
const link = stdioLink(simHelper()), b = await chromium.launch({ executablePath: process.env.CHROME }), page = await b.newPage({ deviceScaleFactor: 1.5 }), all = [], wait = ms => new Promise(r => setTimeout(r, ms)); await link.ready;
const TWO = [{ x: 0, y: 0, width: 1920, height: 1080, name: "a" }, { x: 1920, y: 0, width: 1920, height: 1080, name: "b" }];
for (const [lang, screens] of [["en", 1], ["zh-hans", 1], ["en", 2], ["zh-hans", 2]]) {
  if (screens === 2) await link.request("sim.scene", { show: "screens", screens: TWO });
  const L = lang === "en" ? { pause: "Pause", stop: "Stop", resume: "Resume" } : { pause: "暂停", stop: "停止", resume: "继续" };
  await link.request("session.begin", { blocked: [], allowed: [], title: "", continues: false, labels: L });
  for (const [name, o, folded] of [["open", {}, false], ["question", { ask: true }, true], ["folded", {}, true], ["manual-changed", { news: true }, true], ...(screens === 1 ? STATES.map(([n, r]) => [n, { r }, n !== "plain"]) : [])]) {
    const { op: _, ...content } = panel(o.r ? o.r(lang) : record(lang, o), o.r ? "looking" : "choosing", lang, undefined, 11_000);
    await link.request("panel", content);
    const is = () => link.request("sim.state").then(s => s.overlay.where);
    if ((await is()).open === folded && !o.ask) { await link.request("sim.physical", { kind: "card", button: "fold" }); await wait(50); }
    const { panel: p, strip } = await link.request("sim.ink"); all.push([`${lang}, ${name}, ${screens} screen${screens > 1 ? "s" : ""}`, draw(p) + (screens === 1 ? draw(strip) : "")]);
    if (process.env.JSONS) fs.writeFileSync(path.join(out, `${lang}-${name}.json`), JSON.stringify({ p, strip }, null, 1));
  }
}
// The permission card with what will be done, and with what cannot be done.
for (const lang of ["en", "zh-hans"]) for (const [name, o] of [["parts", {}], ["needs a picture", { needs: true }]]) {
  const zh = lang !== "en", s = (en, cn) => zh ? cn : en, button = (id, label, main) => ({ id, label, ...(main ? { main } : {}) });
  await link.request("card", grantCard(lang, { kind: "task", goal: o.needs ? "In Paint: Draw a small picture of 'Liberty leads people'" : s("In Paint: draw a red rectangle and below it a blue line", "用画图画一个红色长方形，下面一条蓝线"), model: "Claude Haiku 5.5", apps: ["mspaint.exe"], names: { "mspaint.exe": s("Paint", "画图") }, settings: { grantMinutes: 30, workMinutes: 30, maxTokens: 200000, maxCredits: 20, maxPictures: 40, continueByItself: true },
    ahead: o.needs ? { parts: [], doubt: { text: s("I can only draw lines and shapes here. “Liberty leads people” needs a picture to go by.", "这里我只能画线条和形状。画“Liberty leads people”需要照着一张图。"), buttons: [button("give:find", s("Find “Liberty leads people”", "查找“Liberty leads people”"), true), button("own", s("My own picture", "用我的图")), button("sketch", s("Only a simple sketch", "只画个简单的")), button("stop", s("Cancel", "不画了"))] } }
      : { parts: [s("A red rectangle", "红色长方形"), s("A blue line below it", "下面一条蓝线")], doubt: null } }));
  await wait(250); all.push([`${lang}, card: ${name}`, draw((await link.request("sim.ink")).card)]);
}
await page.setViewportSize({ width: 1440, height: 400 });
await page.setContent(`<body style="background:#8a97a6;margin:16px;font-family:'Segoe UI','Noto Sans','Noto Sans CJK SC',sans-serif"><main style="display:flex;flex-wrap:wrap;gap:18px;align-items:flex-start">${all.map(([n, h]) => `<figure style="margin:0"><figcaption style="color:#fff;font-size:12px">${n}</figcaption>${h}</figure>`).join("")}</main>`);
await page.screenshot({ path: path.join(out, "bar.png"), fullPage: true }); await b.close(); await link.kill(); process.exit();
