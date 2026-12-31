// In the place of Voice: the same calls and events, but it only hears that somebody spoke, and says the next of its sentences for it. Like Voice it takes sound
// only while the user's microphone is on, needs two seconds at first, and has a sentence a little after its end.
const SAYS = ["先打开 jokes 页面。", "Search for the job by its name.", "点进去看 locks。", "Undo.", "And that is all.", "One more."];
let next = 0, mode = "here";
const LINES = [{ en: "This computer · Voice model not found", "zh-hans": "这台电脑 · 没有找到语音模型" }, { en: "A6000-CG2 · ready (Qwen3-ASR)", "zh-hans": "A6000-CG2 · 可以用（Qwen3-ASR）" }];
const GOES = { en: "Your voice goes from this computer to A6000-CG2, is written down there and not kept. Nothing goes to anybody else.", "zh-hans": "你的声音会从这台电脑传到 A6000-CG2，在那里写成文字，不保存。不会传给别人。" };
const wait = ms => new Promise(r => setTimeout(r, ms));
export default { capabilities: { "pkm.speech": {
  // For a test: nobody listens here, but another computer would.
  mode: p => { mode = p.mode; return {}; },
  status: () => ({ ready: true, languages: ["zh", "en"], local: true, transcribe: mode !== "offer", listens: ["zh", "en"], ...(mode === "offer" ? { offer: { at: "server", id: "srv", name: "A6000-CG2", text: GOES, lines: LINES } } : {}) }),
  listenAt: async (p, ctx) => { if (p.id !== "srv" || (await ctx.call("pkm.realbrowser.record", "listening", {})).asked !== true) throw new Error("not-asked"); mode = "there"; return { transcribe: true }; },
  // The step that comes after the sentence decides.
  put: ({ text, done }) => text.includes("locks") && done.includes("Outputs + logs") ? { text: text.replace("locks", "logs"), fixed: [{ was: "locks", now: "logs" }] } : { text, fixed: [] },
  async try(_p, ctx, call) {
    if ((await ctx.call("pkm.realbrowser.record", "listening", {})).asked !== true) throw new Error("not-asked");
    const say = e => call.stream.write(`${JSON.stringify(e)}\n`);
    await say({ ev: "say", text: { en: "I click Pencil and draw a line", "zh-hans": "我点铅笔，然后画一条线" } });
    let loud = 0, all = 0;
    for await (const chunk of call.input) {
      const b = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength); let sum = 0;
      for (let i = 0; i + 1 < b.length; i += 2) sum += Math.abs(b.readInt16LE(i));
      const level = Math.min(1, sum / (b.length / 2) / 6000); all += 100; if (level > .1) loud += 100;
      await say({ ev: "level", level });
      if (loud === 500) await say({ ev: "partial", text: "I click Pencil" });
      if (loud >= 1500) { await say({ ev: "verdict", ok: true, text: { en: "Heard you well · A6000-CG2 · 0.6 s", "zh-hans": "听得很清楚 · A6000-CG2 · 0.6 秒" }, heard: "I click Pencil and draw a line." }); return {}; }
      if (!loud && all >= 3000) { await say({ ev: "verdict", ok: false, broken: "microphone", text: { en: "The microphone is on, but silent. It is muted, or it is not the one you talk into.", "zh-hans": "麦克风已打开，但没有声音。" } }); return {}; }
    }
    return {};
  },
  async transcribe(_p, ctx, call) {
    if (!(await ctx.call("pkm.realbrowser.record", "listening", {})).on) throw new Error("PKM speaks and listens only when the user asked for it (not-asked)");
    if (mode === "there") await call.stream.write(`${JSON.stringify({ ev: "where", at: "server", name: "A6000-CG2", lines: LINES, ms: 540 })}\n`);
    if (mode === "there") for (let s = 2; s > 0; s--) { await call.stream.write(`${JSON.stringify({ ev: "preparing", ms: s * 1000 })}\n`); await wait(1000); }
    if (mode === "there") await call.stream.write(`${JSON.stringify({ ev: "prepared" })}\n`); else await wait(2000);
    const say = e => call.stream.write(`${JSON.stringify(e)}\n`);
    let spoke = 0, quiet = 0, said = false;
    const end = async () => { if (said) { const heard = SAYS[next++ % SAYS.length], { names } = await ctx.call("pkm.realbrowser.record", "listening", {}), put = heard.includes("jokes") && names.includes("Jobs"); await say({ ev: "final", ...(put ? { text: heard.replace("jokes", "Jobs"), heard, fixed: [{ was: "jokes", now: "Jobs" }] } : { text: heard }), audioMs: spoke, pauseMs: quiet, asrMs: 0 }); } spoke = quiet = 0; said = false; };
    for await (const chunk of call.input) for (let at = 0; at + 3200 <= chunk.length; at += 3200) {
      const b = Buffer.from(chunk.buffer, chunk.byteOffset + at, 3200); let sum = 0;
      for (let i = 0; i < 3200; i += 2) sum += Math.abs(b.readInt16LE(i));
      if (sum / 1600 > 400) { spoke += 100 + quiet; quiet = 0; if (!said && spoke >= 200) { said = true; await say({ ev: "start" }); } if (said) await say({ ev: "partial", text: SAYS[next % SAYS.length].slice(0, 2 + spoke / 100) }); }
      else if (said) { quiet += 100; if (quiet >= 600) await end(); } else spoke = 0;
    }
    await end();
    return { text: "" };
  },
} } };
