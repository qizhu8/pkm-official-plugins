// How loud the microphone is: a bar, and a word once somebody talks. Speech is what stands out from the room: only then
// "too quiet" means something. Below about -50 dB PKM begins to mishear; loud is only what is squashed, for the browser
// itself lifts the tops of a normal voice to the limit (both measured, DESIGN.md).
window.MicLevel = (() => {
  const QUIET = -45, LOUD = -8, SPEECH_OVER_ROOM = 12, KEEP = 94, db = x => 20 * Math.log10(Math.max(x, 1e-6));
  /** `rms`: of each 32 ms, in dB. Null: nobody talks. */
  function judge(levels, clipped) {
    if (levels.length < 12) return null;
    const all = [...levels].sort((a, b) => a - b), room = all[Math.floor(all.length * 0.1)], speech = all[Math.floor(all.length * 0.9)];
    if (speech - room < SPEECH_OVER_ROOM || speech < -70) return null;
    return clipped > 3 && speech > LOUD ? "loud" : speech < QUIET ? "quiet" : "good";
  }
  /** `bar`: an element with `--level`. `word`: where the word goes. The last three seconds count. */
  function meter(bar, word, text) {
    let last = [], silent = 0, shown = 0;
    const clear = () => { last = []; silent = 0; shown = 0; bar.style.setProperty("--level", "0"); bar.dataset.word = ""; word.textContent = ""; };
    return { clear, /** Seconds without the smallest sound: a microphone that is switched off gives exact zeros. */ get silentFor() { return silent * 0.032; },
      add({ loud, rms }) {
        last.push({ rms: db(rms), clip: loud > 0.985 }); if (last.length > KEEP) last.shift();
        silent = loud < 1e-6 ? silent + 1 : 0;
        const now = Math.max(0, Math.min(1, (db(rms) + 65) / 55)); shown = Math.max(now, shown - 0.06);
        bar.style.setProperty("--level", shown.toFixed(3));
        const w = judge(last.map(l => l.rms), last.filter(l => l.clip).length) ?? ""; if (bar.dataset.word !== w) { bar.dataset.word = w; word.textContent = w ? text(w) : ""; }
      } };
  }
  return { meter, judge, db };
})();
