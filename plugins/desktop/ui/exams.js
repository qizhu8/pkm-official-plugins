// Exams of a program: one small task for each of its pages (src/exams.ts). A tick on the row of the page, the task and both numbers in the hover, and one line
// at the end of learning. It hangs in tree.js (`mark`, `hint`) and in known.js (`line`, `item`).
const Exams = (() => {
  const t = (key, vars) => PKM.t(key, vars), zh = () => /^zh/i.test(document.documentElement.lang), task = x => zh() && x.task.zh || x.task.en;
  const words = x => x.state === "right" ? t("dc.exam.right", { task: task(x), got: x.got.join(" · ") }) : x.state === "wrong" ? t(x.got.length ? "dc.exam.wrong" : "dc.exam.wrong1", { task: task(x), want: x.want.join(" · "), got: x.got.join(" · ") }) : x.state === "none" ? t("dc.exam.none") : t("dc.exam.unclear", { task: task(x) });
  /** A program counts all of its pages: folded, it must not look passed when one below it was not. */
  const its = n => n.kind === "app" ? [...n.exams ?? [], ...n.children.flatMap(its)] : n.exams ?? [];
  /** Nothing where nothing can be said: neither passed nor failed is no sign. */
  function mark(n) {
    const xs = its(n).filter(x => x.state === "right" || x.state === "wrong");
    if (!xs.length) return null;
    const good = xs.filter(x => x.state === "right").length, bad = good < xs.length, m = Object.assign(document.createElement("span"), { className: `dc-mark dc-exam ${bad ? "dc-warn" : "dc-ok"}` });
    m.append(Object.assign(document.createElement("span"), { className: `codicon codicon-${bad ? "error" : "mortar-board"}`, ariaHidden: "true" }), ...(xs.length > 1 ? [t("dc.tree.of", { n: good, of: xs.length })] : []));
    m.setAttribute("role", "img"); m.setAttribute("aria-label", xs.length > 1 ? t("dc.exam.sum", { n: good, of: xs.length }) : t(bad ? "dc.exam.failed" : "dc.exam.passed"));
    return m;
  }
  const hint = n => { const xs = its(n); return xs.map(x => (xs.length > 1 ? `${x.page}: ` : "") + words(x)).join("\n"); };
  /** "2 of 3 pages passed their exam. Scientific: 14 wanted, 20 came." */
  function line(xs) {
    const sat = (xs ?? []).filter(x => x.state === "right" || x.state === "wrong");
    if (!sat.length) return null;
    const bad = sat.filter(x => x.state === "wrong"), p = Object.assign(document.createElement("p"), { className: "dc-exam-line", dir: "auto" });
    p.textContent = [t(sat.length === 1 ? bad.length ? "dc.exam.none1" : "dc.exam.all1" : "dc.exam.sum", { n: sat.length - bad.length, of: sat.length }), ...bad.slice(0, 3).map(x => `${x.page}: ${x.got.length ? t("dc.exam.both", { want: x.want.join(" · "), got: x.got.join(" · ") }) : task(x)}`)].join(" ");
    return Tip.set(p, ...sat.map(words));
  }
  /** For the "…" of a program or a page: once more, with other values. */
  const item = run => ({ label: t("dc.exam.again"), icon: "mortar-board", run });
  return { mark, hint, line, item };
})();
