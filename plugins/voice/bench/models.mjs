// Every model on the plugin's own engine process: errors, delay, memory. No sound is played.
//   node bench/models.mjs listen <kind> <model folder> <runtime folder> <manifest.json> <clips folder> [languages]
//     manifest: [{ set: "<language>", wav, ref, dur }]
//   node bench/models.mjs delay <kind> <model folder> <runtime folder> <manifest.json> <clips folder> [languages]
//     N clips of each language under 8 s, given as a microphone gives them: how long after the last word the text is there, with the
//     button and hands-free, when the first word is shown, and how much of one processor it takes
//   node bench/models.mjs speak <kind> <model folder> <runtime folder> <listen kind> <its folder> <manifest.json> [languages]
//     says the first sentences of each language and lets a recognizer write them down: whether words are understood, not how it sounds
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const { Engine, fromWav, resample } = await import(process.env.DIST ?? "../dist/index.js");
const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "../dist/engine.js"), [what, kind, dir, runtime, ...rest] = process.argv.slice(2), abs = p => path.resolve(p);
/** What is compared: characters for languages without spaces (and Korean, whose spaces are free), words for the others; no signs, no case. */
const units = (text, lang) => { const t = text.normalize("NFKC").toLowerCase().replace(/[\p{P}\p{S}]/gu, m => /['’-]/.test(m) ? "" : " "); return lang === "mixed" ? t.match(/\p{Script=Han}|[\p{Script=Latin}\p{N}'’-]+/gu)?.filter(w => !/^(?:[呃嗯啊哦呀诶哎唉]|u[hm]|er|mm|hmm|ah|eh|oh)$/.test(w)) ?? [] : /^(?:zh|ja|ko|yue)$/.test(lang) ? [...t.replace(/\s/g, "")] : t.trim().split(/\s+/); };
const distance = (a, b) => { let p = b.map((_, i) => i + 1); p.unshift(0); for (let i = 1; i <= a.length; i++) { const q = [i]; for (let j = 1; j <= b.length; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] !== b[j - 1])); p = q; } return p[b.length]; };
const mean = (a, q) => { const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.min(s.length - 1, Math.floor(s.length * q))]); };
const peak = pid => +/VmHWM:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/status`, "utf8"))[1] / 1024;
const load = file => { const w = fromWav(fs.readFileSync(file)); return w.rate === 16_000 ? w.pcm : resample(w, 16_000); };
const engine = paths => new Engine(script, () => paths, console.error, 4);
if (what === "listen") {
  const [manifest, clips, only] = rest, vad = abs(process.env.VAD), all = JSON.parse(fs.readFileSync(manifest, "utf8")).filter(c => !only || only.split(",").includes(c.set));
  const e = engine({ runtime: abs(runtime), vad, asr: { kind, dir: abs(dir) } }); await e.start(); const pid = e.pid;
  const out = {}, took = [], short = [], shown = [];
  for (const c of all) {
    // Without the silence detector: the whole clip at once, as a sentence is read in a call.
    const r = await e.read(load(path.join(clips, c.wav))), a = units(c.ref, c.set), b = units(r.text, c.set), o = out[c.set] ??= { wrong: 0, of: 0, lang: 0, n: 0 };
    o.wrong += distance(a, b); o.of += a.length; o.n++; o.lang += r.lang === c.set; took.push(r.ms / c.dur * 5); if (c.dur < 7) short.push(r.ms); shown.push({ set: c.set, ref: c.ref, text: r.text, lang: r.lang });
  }
  if (process.env.SHOW) fs.writeFileSync(process.env.SHOW, JSON.stringify(shown, null, 1));
  console.log(`${path.basename(dir)}: ready in ${e.readyMs} ms, peak ${Math.round(peak(pid))} MB; for 5 s of speech p50 ${mean(took, .5)} p90 ${mean(took, .9)} ms`);
  console.log(Object.entries(out).map(([l, o]) => `${l} ${(100 * o.wrong / o.of).toFixed(1)}%${o.lang ? ` (language ${Math.round(100 * o.lang / o.n)}%)` : ""}`).join(" | "));
  e.stop();
} else if (what === "delay") {
  const [manifest, clips, only = "en,zh"] = rest, all = JSON.parse(fs.readFileSync(manifest, "utf8")), n = +process.env.N || 8, wait = ms => new Promise(r => setTimeout(r, ms));
  const e = engine({ runtime: abs(runtime), vad: abs(process.env.VAD), asr: { kind, dir: abs(dir) } }); await e.start();
  const cpu = () => fs.readFileSync(`/proc/${e.pid}/stat`, "utf8").split(") ")[1].split(" ").slice(11, 13).reduce((a, b) => a + +b, 0) / 100, from = cpu(), began = performance.now(), shown = [], out = {};
  for (const mode of ["hold", "free"]) {
    const after = [], first = [], changes = [];
    for (const c of only.split(",").flatMap(l => all.filter(c => c.set === l && c.dur < 8).slice(0, n))) {
      const pcm = load(path.join(clips, c.wav)), loud = i => Math.abs(pcm.readInt16LE(i)) > top * 0.06; let top = 0, end = pcm.length - 2, start = 0;
      for (let i = 0; i < pcm.length; i += 2) top = Math.max(top, Math.abs(pcm.readInt16LE(i)));
      while (end > 0 && !loud(end)) end -= 2;
      while (start < end && !loud(start)) start += 2;
      const all = Buffer.concat([pcm.subarray(0, end), Buffer.alloc(mode === "hold" ? 5120 : 96_000)]);
      for (let i = end; i < all.length; i += 2) all.writeInt16LE(Math.round((Math.random() - 0.5) * 20), i);
      let done, text, seen = 0, count = 0, t0 = 0; const over = new Promise(r => { done = r; });
      const ear = e.listen(m => { if (m.ev === "partial" && m.text) { count++; seen ||= performance.now() - t0; } if (m.ev === "final") { text = m.text; done(performance.now()); } }, mode);
      if (mode === "hold") ear.hold(true);
      t0 = performance.now();
      let over_ = false; void over.then(() => { over_ = true; });
      for (let i = 0; i < all.length && !over_; i += 1024) { const at = t0 + (i + 1024) / 32 - performance.now(); if (at > 0) await wait(at); ear.push(all.subarray(i, i + 1024)); }
      if (mode === "hold") ear.hold(false);
      const at = await over; ear.close();
      after.push(at - t0 - end / 32); if (seen) first.push(seen - start / 32); changes.push(count / (c.dur || 1)); shown.push({ mode, set: c.set, ref: c.ref, text });
    }
    out[mode] = `text after the last word p50 ${mean(after, .5)} p90 ${mean(after, .9)} ms; first words after p50 ${mean(first, .5)} ms, ${(changes.reduce((a, b) => a + b, 0) / changes.length).toFixed(1)} updates a second`;
  }
  console.log(path.basename(dir), out, `${((cpu() - from) / (performance.now() - began) * 1000).toFixed(2)} processors, ${Math.round(peak(e.pid))} MB at most`);
  if (process.env.SHOW) fs.writeFileSync(process.env.SHOW, JSON.stringify(shown, null, 1));
  e.stop();
} else {
  const [earKind, earDir, manifest, only] = rest, vad = abs(process.env.VAD), all = JSON.parse(fs.readFileSync(manifest, "utf8")), langs = only.split(",");
  const v = engine({ runtime: abs(runtime), tts: { kind, dir: abs(dir) } }), ear = engine({ runtime: abs(runtime), vad, asr: { kind: earKind, dir: abs(earDir) } }); await v.start(); await ear.start();
  const pid = v.pid, shown = [], lines = [];
  for (const lang of langs) {
    let wrong = 0, of = 0; const first = [], made = [], length = [];
    for (const c of all.filter(c => c.set === lang).slice(0, +process.env.N || 20)) {
      const sounds = []; await v.say(c.ref, { lang, on: s => { if (!sounds.length) first.push(s.madeMs); sounds.push(s); made.push(s.madeMs); } });
      const last = made.at(-1), ms = sounds.reduce((n, s) => n + s.ms, 0); length.push(last / ms);
      const pcm = Buffer.concat(sounds.map(s => s.pcm)), rate = sounds[0].rate, r = await ear.read(resample({ pcm, rate }, 16_000)), a = units(c.ref, lang), b = units(r.text, lang);
      wrong += distance(a, b); of += a.length; shown.push({ lang, said: c.ref, heard: r.text });
    }
    lines.push(`${lang} ${(100 * wrong / of).toFixed(1)}%, first sound p50 ${mean(first, .5)} ms, speed ${(length.reduce((a, b) => a + b, 0) / length.length).toFixed(2)}`);
  }
  if (process.env.SHOW) fs.writeFileSync(process.env.SHOW, JSON.stringify(shown, null, 1));
  console.log(`${path.basename(dir)}: ready in ${v.readyMs} ms, peak ${Math.round(peak(pid))} MB`); console.log(lines.join("\n"));
  v.stop(); ear.stop();
}
