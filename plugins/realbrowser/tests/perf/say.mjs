// Spoken sentences for talk-real.mjs, made with Voice's own local voice: PARTS=<folder with its parts, also tts> node plugins/realbrowser/tests/perf/say.mjs <out.wav> "1500|zh|文字" "2500|en|Text" … (silence before it in ms, language, text), from the repository.
import fs from "node:fs"; import path from "node:path";
const V = path.resolve("plugins/voice"), D = process.env.PARTS, { Engine, toWav, resample } = await import(`${V}/dist/index.js`), [out, ...lines] = process.argv.slice(2);
const e = new Engine(`${V}/dist/engine.js`, () => ({ runtime: `${D}/runtime-2.0.4-linux-x64`, tts: { kind: "matcha", dir: `${D}/tts-matcha-zh-en-20251010` } }), l => console.error(l));
const parts = [], said = []; let ms = 0;
for (const line of lines) { const [gap, lang, text] = line.split("|"), s = []; await e.say(text, { lang, on: x => s.push(resample(x, 16000)) }); const quiet = Buffer.alloc(Number(gap) * 32), pcm = Buffer.concat(s); ms += Number(gap); said.push({ from: ms, to: ms + pcm.length / 32, text }); ms += pcm.length / 32; parts.push(quiet, pcm); }
parts.push(Buffer.alloc(32 * 60_000)); fs.writeFileSync(out, toWav({ rate: 16000, pcm: Buffer.concat(parts) })); fs.writeFileSync(`${out}.json`, JSON.stringify(said)); console.log(JSON.stringify(said, null, 1)); process.exit();
