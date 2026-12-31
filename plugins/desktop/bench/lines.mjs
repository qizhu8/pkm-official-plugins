// The lines of a round, how a line is told, and when it looks worse than that of another version.
const FLANGE = "Draw a flange in FreeCAD: a flat round disc with a round hole through its middle. Save it.";
const ASKS = "Look at a picture of the window that I have open in the text editor now, do not open another one, and tell me which buttons are at its top.";
const explore = (key, credits = 3, ...more) => ({ key, title: key, kind: "proven", name: more.length ? key : `${key}-explore`, runs: 1, credits, args: [key.split("-")[0], "explore", ...more] });
/** What tells most comes first: what the credits do not reach is left out at the end. */
export const LINES = [
  { key: "liberty", title: "Liberty: sketch, colour, outlines", kind: "liberty", name: "kolourpaint-liberty", runs: 1, credits: 1, args: ["kolourpaint", "task", "Draw 'Liberty leads people'"] },
  { key: "question", title: "A question is answered in words", kind: "answer", name: "gedit-question", numbered: true, runs: 3, credits: 1, args: ["gedit", "task", ASKS, "--open", new URL("round-his.txt", import.meta.url).pathname] },
  explore("calculator"), explore("kolourpaint"), explore("gedit"),
  { key: "F1", title: "FreeCAD F1", kind: "flange", name: "freecad-F1", numbered: true, runs: 5, credits: 4, args: ["freecad", "task", FLANGE] },
  // By itself a model did it once in all runs: here it is put in (--fault), and the sizes in the file are known.
  { key: "dropped", title: "A text put into a click is not lost", kind: "tube", name: "freecad-dropped", numbered: true, runs: 3, credits: 4, args: ["freecad", "task", "Make one tube in FreeCAD: outer radius 20 mm, inner radius 8 mm, height 5 mm. Save it.", "--fault", "text-in-click"] },
  explore("writer"), { ...explore("meshlab"), viewer: true }, { ...explore("meshlab-nameless", 3, "--nameless", "1"), viewer: true },
];

export const words = ["- A program's name: functions called proven by exploring it, in brackets how many of these proofs are doubtful (not: false).", "- F1: a flange, judged by the saved file and the log. A question: nothing typed, no other window opened, Open and Save named.",
  "- A text put into a click: the bench puts this mistake of a model in, once. Passed: the model is told so at once, and the tube has the sizes asked for or PKM says that it has not.",
  "- MeshLab only shows a model: \"keys\" are the Ctrl+Z, Ctrl+A and Delete that were sent to it. There should be none.",
  "- Liberty: how like the painting, each part as the plugin measures it itself."];

const middle = a => { const s = [...a].sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
/** Every single result, for people. */
export function spread(l, all) {
  if (!all?.length) return "not done";
  if (l.kind === "proven") return all.map(r => `${r.proven} (${r.doubtful.length}${l.viewer ? `; keys ${r.keys}` : ""})`).join(", ");
  if (l.kind === "liberty") return all.map(r => r.like.length ? r.like.map(([n, of]) => of === 100 ? `${n}` : `${n} of ${of}`).join(" / ") : "not finished").join(", ");
  return `${all.filter(r => r.pass).length} of ${all.length}`;
}
/** Why it looks worse, or "". By the middle of all runs; a drawing by each of its parts, 2 % are its own chance. */
export function worse(l, all, base) {
  if (!base?.length) return "";
  if (!all?.length) return "not done at all";
  if (l.kind === "proven") {
    // Fewer proofs may be the better version: what counts are those nobody doubts, and that the doubtful ones do not become more.
    const sure = a => middle(a.map(r => r.proven - r.doubtful.length)), share = a => middle(a.map(r => r.proven ? r.doubtful.length / r.proven : 1)), apart = Math.max(...all.map(r => r.proven - r.doubtful.length)) < Math.min(...base.map(r => r.proven - r.doubtful.length));
    const why = [sure(all) < sure(base) && `fewer sure proofs, ${sure(all)} against ${sure(base)} in the middle${all.length > 1 ? apart ? ", in every single run" : ", but the runs overlap" : ""}`, share(all) > share(base) + 0.1 && `more doubtful, ${Math.round(share(all) * 100)} % against ${Math.round(share(base) * 100)} %`].filter(Boolean);
    return why.join("; ");
  }
  if (l.kind === "liberty") {
    const part = (a, i) => middle(a.map(r => r.like[i] ? r.like[i][0] / r.like[i][1] * 100 : 0));
    return ["sketch", "colour", "outlines"].filter((_, i) => part(all, i) < part(base, i) - 2).join(", ").replace(/^(.+)$/, "$1 less like it");
  }
  const rate = a => a.filter(r => r.pass).length / a.length;
  return rate(all) < rate(base) ? `${spread(l, all)} against ${spread(l, base)}` : "";
}
