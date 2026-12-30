// "What it saw": the results of each task as text, and beneath them, as proof, the pictures that its model was sent: small, with the step before
// it and what was read there; those that show nothing new are folded. The user takes some of them along, or deletes them.
const Saw = (() => {
  const $ = id => document.getElementById(id), t = (key, vars) => PKM.t(key, vars);
  const call = (method, args = {}) => PKM.capability("pkm.desktop", method, args);
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children.filter(Boolean)); return e; };
  const button = (key, act, cls = "") => { const b = el("button", { type: "button", className: `pkm-btn${cls}`, textContent: t(key) }); b.onclick = () => act(b); return b; };
  const failed = error => PKM.toast(error?.message ?? String(error), { icon: "error" });
  const during = async (b, work) => { const restore = PKM.busy(b); try { return await work(); } catch (error) { failed(error); } finally { restore(); } };
  const language = () => document.documentElement.lang || undefined;
  const size = bytes => t("dc.saw.mb", { n: Math.max(0.1, bytes / 1e6).toLocaleString(language(), { maximumFractionDigits: 1, minimumFractionDigits: 1 }) });
  const when = at => new Date(at).toLocaleString(language(), { dateStyle: "medium", timeStyle: "short" });

  let runs = [], total = 0, first = true, undoing = null;
  /** What is open, and what is ticked: it stays while the list is drawn again. */
  const asked = new Set(), opened = new Set(), chosen = new Set(), bodies = new Map();

  /** The browser downloads it; in VS Code the system's Save window asks where. */
  function saveFile(name, blob) {
    if (PKM.saveFile) return PKM.saveFile({ name, blob });
    const link = el("a", { href: URL.createObjectURL(blob), download: name });
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  }

  // ---- one picture, large ----
  const large = $("large");
  let row = [], at = 0;
  function show(i) {
    at = i;
    const { task, look, src } = row[i], img = large.querySelector("img");
    large.querySelector("p").textContent = [`${i + 1} / ${row.length}`, look.step, look.read].filter(Boolean).join(" · ");
    img.alt = look.read ?? look.step ?? "";
    img.removeAttribute("src");
    void src().then(data => { if (row[at]?.look === look && row[at].task === task) img.src = data; }, failed);
    for (const b of large.querySelectorAll("button")) { const to = Number(b.dataset.to); b.disabled = !!to && !row[i + to]; b.title = t(to < 0 ? "dc.saw.before" : to > 0 ? "dc.saw.after" : "dc.saw.close"); b.setAttribute("aria-label", b.title); }
    if (!large.open) large.showModal();
  }
  for (const b of large.querySelectorAll("button")) b.onclick = () => { const to = Number(b.dataset.to); if (to) show(at + to); else large.close(); };
  large.onkeydown = e => { const to = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (to && row[at + to]) show(at + to); };
  large.onclick = e => { if (e.target === large) large.close(); };

  // ---- deleting, with ten seconds to think again ----
  async function remove(b, args, bytes) {
    await during(b, async () => {
      const { undo, ms } = await call("seen.delete", args);
      clearTimeout(undoing);
      const line = $("saw-undo");
      line.querySelector("span").textContent = t("dc.saw.deleted", { size: size(bytes) });
      line.hidden = false;
      undoing = setTimeout(() => { line.hidden = true; }, ms);
      line.querySelector("button").onclick = e => during(e.currentTarget, async () => { clearTimeout(undoing); line.hidden = true; await call("seen.undo", { undo }); for (const id of args.n ? [args.taskId] : [...bodies.keys()]) bodies.delete(id); changed(); });
      for (const id of args.tasks ?? []) { chosen.delete(id); bodies.delete(id); }
      if (args.n) bodies.delete(args.taskId);
      changed();
    });
  }
  /** The list of tasks may be another one, too. */
  const changed = () => document.dispatchEvent(new Event("dc:changed"));

  // ---- who else may see them ----
  /** Asked for by the agent, or only possible: the pictures are right below. */
  function share(run, n) {
    const who = run.askerName, set = on => b => during(b, async () => { await call("seen.share", { taskId: run.task, on }); bodies.delete(run.task); changed(); });
    if (run.shared) return el("p", { className: "pkm-muted" }, el("span", { textContent: `${t("dc.saw.shared", { who })} ` }), button("dc.saw.unshare", set(false)));
    if (!n) return null;
    const yes = button("dc.saw.share", set(true), run.asks ? " primary" : "");
    yes.textContent = t("dc.saw.share", { n, who });
    return run.asks ? el("div", { className: "dc-asks", role: "group" }, el("strong", { textContent: t("dc.saw.asks", { who, n }) }), el("div", { className: "dc-row" }, yes, button("dc.saw.noshare", set(false)))) : el("div", { className: "dc-row" }, yes);
  }

  // ---- a task ----
  async function body(run, box) {
    const { looks, checks, summary } = await call("seen.list", { taskId: run.task });
    const cache = new Map(), src = n => { if (!cache.has(n)) cache.set(n, call("seen.picture", { taskId: run.task, n }).then(r => `data:image/jpeg;base64,${r.data}`)); return cache.get(n); };
    // Those with nothing new belong to the one before; a picture without a number to the check before it.
    const tiles = [];
    let check = 0;
    for (const look of looks) {
      check = look.check ?? check;
      if (!look.picture) continue;
      const last = tiles.at(-1);
      if (last && (look.same || look.like)) { last.more.push(look); if (look.read && !last.read.includes(look.read)) last.read.push(look.read); if (look.check) last.check = look.check; continue; }
      tiles.push({ look, check, read: look.read ? [look.read] : [], more: [] });
    }
    const ticks = new Set(), bar = el("div", { className: "dc-bar dc-row", hidden: true }), count = el("span");
    const picked = () => [...ticks].flatMap(x => [x.look.n]).sort((a, b) => a - b);
    const shown = tiles.map(x => ({ task: run.task, look: { ...x.look, read: x.read.join(" · ") }, src: () => src(x.look.n) }));
    const tile = x => {
      const img = el("img", { alt: "", loading: "lazy" }), thumb = el("button", { type: "button", className: "dc-thumb" }, img), tick = el("input", { type: "checkbox" }), step = x.look.sheet ? t("dc.saw.sheet") : x.look.step ?? t("dc.saw.start");
      thumb.setAttribute("aria-label", t("dc.saw.large", { step }));
      tick.setAttribute("aria-label", t("dc.saw.tick", { step }));
      new IntersectionObserver((seen, eye) => { if (!seen.some(s => s.isIntersecting)) return; eye.disconnect(); void src(x.look.n).then(data => { img.src = data; }, () => img.remove()); }).observe(thumb);
      thumb.onclick = () => { row = shown; show(tiles.indexOf(x)); };
      tick.onchange = () => { if (tick.checked) ticks.add(x); else ticks.delete(x); bar.hidden = !ticks.size; count.textContent = t("dc.saw.chosen", { n: ticks.size }); };
      let more = null;
      if (x.more.length) more = button(x.more.length > 1 ? "dc.saw.like" : "dc.saw.like1", () => { row = [x.look, ...x.more].map(look => ({ task: run.task, look, src: () => src(look.n) })); show(1); }, " link");
      if (more) more.textContent = t(x.more.length > 1 ? "dc.saw.like" : "dc.saw.like1", { n: x.more.length });
      return el("figure", { className: "dc-tile" }, tick, thumb, el("figcaption", {}, el("strong", { textContent: step, dir: "auto" }), x.read.length ? el("span", { textContent: x.read.join(" · "), title: x.read.join(" · "), dir: "auto" }) : null, more));
    };
    const reads = n => [...new Set(looks.filter(l => l.check === n && l.read).map(l => l.read))].join("; ");
    const grid = some => el("div", { className: "dc-grid" }, ...some.map(tile)), words = looks.filter(l => !l.picture).length;
    bar.append(count, button("dc.saw.copy", b => during(b, async () => { await call("seen.copy", { taskId: run.task, n: picked() }); PKM.toast(t("dc.saw.copied"), { icon: "copy" }); })),
      button("dc.saw.save", b => during(b, async () => {
        const n = picked();
        if (n.length === 1) { const data = await (await fetch(await src(n[0]))).blob(); saveFile(`PKM ${n[0]}.jpg`, data); return; }
        const { name, html } = await call("seen.page", { taskId: run.task, n }); saveFile(name, new Blob([html], { type: "text/html" }));
      })),
      button("dc.saw.delete", b => remove(b, { taskId: run.task, n: [...ticks].flatMap(x => [x.look.n, ...x.more.map(l => l.n)]) }, [...ticks].flatMap(x => [x.look, ...x.more.filter(l => !l.same)]).reduce((sum, l) => sum + l.picture.bytes, 0))));
    const parts = checks.length ? [0, ...checks.map(c => c.n)].map(n => [n, tiles.filter(x => x.check === n)]).filter(([, some]) => some.length) : [[0, tiles]];
    box.replaceChildren(...[
      run.askerName ? share(run, looks.filter(l => l.picture && !l.whole).length) : null,
      summary ? el("p", { className: "dc-said", textContent: summary, dir: "auto" }) : null,
      checks.length ? el("dl", { className: "dc-checks" }, ...checks.flatMap(c => [el("dt", { textContent: c.n }), el("dd", { dir: "auto" }, el("div", { className: "pkm-muted", textContent: c.text }), el("div", { textContent: reads(c.n) || t("dc.saw.unread") }))])) : null,
      ...parts.filter(([, some]) => some.length).map(([n, some]) => el("section", {}, checks.length ? el("h4", { textContent: n ? `${n} · ${checks[n - 1].text}` : t("dc.saw.first"), dir: "auto" }) : null, grid(some))),
      tiles.length ? bar : el("p", { className: "pkm-muted", textContent: t("dc.saw.none") }),
      words ? el("p", { className: "pkm-muted", textContent: t("dc.saw.words", { n: words }) }) : null,
      el("div", { className: "dc-row" }, button("dc.saw.file", b => during(b, async () => { const { name, html } = await call("seen.page", { taskId: run.task }); saveFile(name, new Blob([html], { type: "text/html" })); }))),
    ].filter(Boolean));
  }

  function item(run) {
    const open = opened.has(run.task), tick = el("input", { type: "checkbox", checked: chosen.has(run.task), disabled: run.running });
    tick.setAttribute("aria-label", t("dc.saw.tick", { step: run.title }));
    tick.onchange = () => { if (tick.checked) chosen.add(run.task); else chosen.delete(run.task); buttons(); };
    const pin = el("button", { type: "button", className: "pkm-btn icon", title: t(run.keep ? "dc.saw.kept" : "dc.saw.keep") }, el("span", { className: `codicon codicon-${run.keep ? "pinned" : "pin"}` }));
    pin.setAttribute("aria-label", pin.title);
    pin.setAttribute("aria-pressed", String(!!run.keep));
    pin.onclick = () => during(pin, async () => { await call("seen.keep", { taskId: run.task, keep: !run.keep }); await refresh(); });
    const head = el("button", { type: "button", className: "dc-run-open" }, el("span", { className: "dc-goal", textContent: run.title, dir: "auto" }),
      el("span", { className: "pkm-muted" }, el("span", { className: "codicon codicon-chevron-right dc-turn", ariaHidden: "true" }), ` ${[t(run.pictures === 1 ? "dc.saw.size1" : "dc.saw.size", { n: run.pictures, size: size(run.bytes) }), run.running ? t("dc.state.running") : when(run.at), run.keep ? t("dc.saw.stays") : ""].filter(Boolean).join(" · ")}`));
    head.setAttribute("aria-expanded", String(open));
    const at = el("div", { className: "dc-run" }, el("div", { className: "dc-run-head" }, tick, head, pin));
    head.onclick = () => { if (opened.has(run.task)) opened.delete(run.task); else opened.add(run.task); render(); };
    if (open) {
      // The same one while the list is drawn again, but not while its task still adds to it.
      let box = bodies.get(run.task);
      if (!box || box.of !== run.bytes) {
        const now = box ?? el("div", { className: "dc-run-body" });
        now.of = run.bytes;
        bodies.set(run.task, box = now);
        void body(run, now).catch(error => now.replaceChildren(el("p", { className: "pkm-error", textContent: error?.message ?? String(error) })));
      }
      at.append(box);
    }
    return at;
  }
  function buttons() {
    const n = [...chosen].filter(id => runs.some(r => r.task === id)).length;
    for (const id of ["saw-pictures", "saw-tasks"]) $(id).hidden = !n;
    $("saw-all").hidden = !!n || runs.length < 2;
  }
  function render() {
    $("saw").hidden = !runs.length && $("saw-undo").hidden;
    $("saw-n").textContent = runs.length ? t(runs.length === 1 ? "dc.saw.total1" : "dc.saw.total", { n: runs.length, size: size(total) }) : "";
    if ($("saw").open) $("saw-runs").replaceChildren(...runs.map(item));
    buttons();
  }
  async function refresh() {
    try { ({ runs, bytes: total } = await call("seen.runs")); } catch { runs = []; total = 0; }
    if (first && runs.length) { first = false; opened.add(runs[0].task); }
    // Somebody asks for them: that is why the page was opened.
    for (const r of runs) if (r.asks && !asked.has(r.task)) { asked.add(r.task); opened.add(r.task); bodies.delete(r.task); $("saw").open = true; }
    render();
    return new Set(runs.map(r => r.task));
  }
  $("saw").addEventListener("toggle", render);
  const some = what => b => { const tasks = [...chosen]; return remove(b.currentTarget, { what, tasks }, runs.filter(r => tasks.includes(r.task)).reduce((sum, r) => sum + r.bytes, 0)); };
  $("saw-pictures").onclick = some("pictures");
  $("saw-tasks").onclick = some("run");
  $("saw-all").onclick = e => { const all = runs.filter(r => !r.keep && !r.running); return all.length ? remove(e.currentTarget, { what: "pictures", tasks: all.map(r => r.task) }, all.reduce((sum, r) => sum + r.bytes, 0)) : undefined; };
  addEventListener("pkm:locale", () => { bodies.clear(); render(); });
  return { refresh, open(task) { opened.add(task); $("saw").open = true; render(); $("saw-runs").children[runs.findIndex(r => r.task === task)]?.scrollIntoView({ block: "start" }); } };
})();
