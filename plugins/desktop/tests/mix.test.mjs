// Colours of its own in programs PKM has never seen: each has another dialog. What counts is the palette afterwards.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fieldsOf, Mixer, ownColours } from "../dist/index.js";

const WISH = [[51, 102, 153], [200, 30, 40], [90, 80, 70]], rgbOf = t => [1, 3, 5].map(i => parseInt(t.slice(i, i + 2), 16)), hex = c => `#${c.map(v => v.toString(16).padStart(2, "0")).join("")}`;
/** `button`: how the dialog is opened, else by a double click. `fields(colour)`: what stands in it. `takes(values, colour)`: the new colour, or null when it stays open. */
function program({ button, fields, takes, adds, ok = "OK", breaks = 0 }) {
  const colours = [[255, 255, 255], [0, 0, 0], [255, 0, 0], [10, 20, 30], [0, 0, 255]].map((rgb, i) => ({ rgb, clicks: [[100 + i * 20, 50]] })), said = [];
  let open = null, focus = null;
  const all = () => [{ role: "button", name: "Pencil", at: { x: 5, y: 5 } }, { role: "edit", name: "Zoom", value: "100", at: { x: 9, y: 5 } }, ...(button ? [{ role: "button", name: button, at: { x: 30, y: 5 } }] : []), ...(open ? [...open.fields.map((f, i) => ({ ...f, at: { x: 300, y: 100 + i * 20 } })), ...(ok ? [{ role: "button", name: ok, at: { x: 300, y: 400 } }] : [])] : [])];
  const ends = () => { const c = takes(open.fields.map(f => f.value), open.was); if (!c) return; if (adds) colours.push({ rgb: c, clicks: [[100 + colours.length * 20, 50]] }); else open.at.rgb = c; open = null; };
  let count = 0; const does = a => {
    const hit = a.x === undefined ? null : all().find(e => e.at.x === a.x && e.at.y === a.y), square = colours.find(c => c.clicks[0][0] === a.x && c.clicks[0][1] === a.y);
    if (a.type === "double_click" && square && !button || a.type === "click" && hit && hit.name === button) { const at = square ?? colours[4]; open = { at, was: at.rgb, fields: fields(at.rgb).map(f => ({ ...f })) }; }
    else if (hit?.name === ok && open) ends(); else if (a.type === "triple_click") focus = open?.fields[(a.y - 100) / 20] ?? null; else if (a.type === "type" && focus) focus.value = a.text;
    else if (a.keys?.[0] === "ENTER" && open) ends(); else if (a.keys?.[0] === "ESC") open = null;
  };
  const link = { request: async (op, p) => { if (op === "paint.tools") return { colours: colours.map(c => ({ ...c })) }; said.push(...p.actions.map(a => a.type)); if (p.actions.some(a => a.type === "double_click") && ++count === breaks) { p.actions.forEach(does); return { status: "paused", reason: "he took the mouse" }; } p.actions.forEach(does); return { status: "completed" }; } };
  return { task: { link, timing: { dialogMs: 0 }, elements: async () => all() }, colours, said };
}
const HTML = c => [{ role: "spinner", name: "Hue:", value: "7" }, { role: "spinner", name: "Red:", value: String(c[0]) }, { role: "spinner", name: "Green:", value: String(c[1]) }, { role: "spinner", name: "Blue:", value: String(c[2]) }, { role: "edit", name: "HTML:", value: hex(c) }];
const mix = (p, known = null, wishes = WISH, takes = true) => { const m = new Mixer(p.task, [0, 0, 10, 10], undefined, takes), had = p.colours.map(c => ({ ...c })); return m.all(known, wishes.map((rgb, i) => ({ rgb, instead: 4 - i })), had, Date.now() + 20_000).then(r => ({ ...r, why: m.why })); };

test("a double click on a colour, and one field takes #rrggbb; known once, the next colours need no search", async () => {
  const p = program({ fields: HTML, takes: v => rgbOf(v[4]) }), r = await mix(p);
  assert.deepEqual([r.mixed, r.mix], [3, { hex: { role: "edit", name: "HTML", n: 0 }, hash: true, ok: { role: "button", name: "OK", n: 0 } }]);
  assert.deepEqual(WISH.map(c => r.colours.some(x => String(x.rgb) === String(c))), [true, true, true]); assert.ok(r.colours.some(c => String(c.rgb) === "255,255,255"));
  const again = program({ fields: HTML, takes: v => rgbOf(v[4]) }); assert.equal((await mix(again, r.mix)).mixed, 3); assert.equal(again.said.filter(t => t === "double_click").length, 3);
});

test("a button by its name, three numbers, and the colour comes to the others", async () => {
  const p = program({ button: "Edit colors", adds: true, fields: () => ["Red", "Green", "Blue"].map(name => ({ role: "edit", name, value: "0" })), takes: v => v.map(Number) }), r = await mix(p);
  assert.deepEqual([r.mixed, r.colours.length, r.mix.open.name, r.mix.rgb.map(s => s.name)], [3, 8, "Edit colors", ["Red", "Green", "Blue"]]);
});

test("in a language nobody told it: the three fields are found by what stands in them; and Enter where no button says OK", async () => {
  const p = program({ ok: null, fields: c => ["Sävy", ...["Punainen", "Vihreä", "Sininen"]].map((name, i) => ({ role: "spinner", name, value: i ? String(c[i - 1]) : "77" })), takes: v => v.slice(1).map(Number) }), r = await mix(p, null, [WISH[0]].concat([WISH[1]]));
  assert.equal(r.mixed, 2); assert.deepEqual(r.mix.rgb.map(s => s.name), ["Punainen", "Vihreä", "Sininen"]); assert.equal(r.mix.ok, undefined);
  assert.equal(fieldsOf([1, 2, 3].map(i => ({ role: "edit", name: `x${i}`, value: "9", at: { x: 1, y: i } })), [1, 2, 3]), null); assert.equal(fieldsOf(["R", "G", "B"].map((name, i) => ({ role: "edit", name, value: ["100", "40", "0"][i], at: { x: 1, y: i } })), [255, 102, 0]).most, 100);
});

test("no such dialog, or one that takes nothing: the palette stays, and it says why; no colour is claimed", async () => {
  const none = program({ fields: () => [], takes: () => null }), a = await mix(none); assert.deepEqual([a.mixed, a.mix, a.colours.length], [0, null, 5]); assert.match(a.why, /no way/);
  const deaf = program({ fields: HTML, takes: (_v, was) => was }), b = await mix(deaf); assert.deepEqual([b.mixed, b.mix], [0, null]); assert.match(b.why, /not seen/); assert.equal(String(deaf.colours[4].rgb), "0,0,255");
});

test("he takes the mouse in the middle: nothing is left open, and the palette is read as it is then", async () => {
  const p = program({ fields: HTML, takes: v => rgbOf(v[4]), breaks: 2 }), r = await mix(p); assert.equal(r.mixed, 1); assert.match(r.why, /took the mouse/); assert.equal((await p.task.elements()).some(e => e.role === "spinner"), false);
  assert.deepEqual(r.colours.map(c => String(c.rgb)), p.colours.map(c => String(c.rgb))); assert.ok(r.colours.some(c => String(c.rgb) === "51,102,153"));
});

test("in his own window no colour of his palette is taken; a program that puts new ones beside them may be used", async () => {
  const p = program({ fields: HTML, takes: v => rgbOf(v[4]) }), was = JSON.stringify(p.colours), r = await mix(p, null, WISH, false); assert.deepEqual([r.mixed, r.mix, JSON.stringify(p.colours) === was, p.said.includes("double_click")], [0, null, true, false]);
  const known = await mix(program({ fields: HTML, takes: v => rgbOf(v[4]) })), again = await mix(p, known.mix, WISH, false); assert.deepEqual([again.mixed, JSON.stringify(p.colours) === was], [0, true]);
  const adds = program({ button: "Edit colors", adds: true, fields: () => ["Red", "Green", "Blue"].map(name => ({ role: "edit", name, value: "0" })), takes: v => v.map(Number) }); assert.equal((await mix(adds, null, WISH, false)).mixed, 3);
});

// His Paint, 2027-01-01: it stood still while it looked for colours.
test("a dialog that never answers: after its time it is closed, nothing is pressed any more, and the picture is drawn with the palette", async () => {
  const sent = [], told = [], palette = Array.from({ length: 6 }, (_, i) => ({ rgb: [i * 40, 0, 0], clicks: [[i, 0]] }));
  let answer; const task = { timing: { coloursMs: 120, dialogMs: 0 }, doing: d => told.push(d && `${d.kind} ${d.n}/${d.of}`), myTurn: async () => true, elements: () => new Promise(ok => { answer = ok; }),
    link: { request: async (op, p) => { if (op === "paint.own") return { own: [{ rgb: [1, 2, 3], instead: 2 }, { rgb: [7, 8, 9], instead: 3 }] }; if (op === "paint.tools") return { colours: palette }; sent.push(p.actions); return { status: "completed" }; } } };
  const from = Date.now(), r = await ownColours(task, { picture: 1, canvas: [0, 0, 9, 9], colours: palette, most: 10, known: null, own: true });
  assert.ok(Date.now() - from < 1000); assert.deepEqual([r.colours.length, r.own], [6, { mixed: 0 }]);
  answer([{ role: "button", name: "Edit colors", at: { x: 1, y: 1 } }]); await new Promise(ok => setTimeout(ok, 50));
  assert.deepEqual(sent, [[{ type: "keypress", keys: ["ESC"] }]], "what comes late does nothing any more"); assert.equal(told.at(-1), null);
});
