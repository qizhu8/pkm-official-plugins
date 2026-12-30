// "With me": he shows PKM how something is done in a program and talks. While he does it, the steps as PKM understood them; afterwards the same to
// read through, and what of it goes into the user manual. The plugin records and keeps all of it (`pkm.desktop.record`).
(() => {
  const t = (key, vars) => PKM.t(key, vars), rec = (method, args = {}) => PKM.capability("pkm.desktop.record", method, { lang: document.documentElement.lang || "en", ...args });
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children.filter(Boolean)); return e; };
  const icon = (name, cls = "") => el("span", { className: `codicon codicon-${name} ${cls}`, ariaHidden: "true" }), words = error => error?.message ?? String(error);
  const day = at => new Date(at).toLocaleString(document.documentElement.lang || undefined, { dateStyle: "medium", timeStyle: "short" });
  const muted = text => el("span", { className: "pkm-muted", textContent: text });
  let host = null, state = null, windows = null, view = null, open = null, list = [], problem = "", ways = {}, was = null, wants = null;

  const button = (key, act, cls = "", vars) => { const b = el("button", { type: "button", className: `pkm-btn${cls}`, textContent: t(key, vars) }); b.onclick = () => during(b, act); return b; };
  const small = (name, key, act) => { const b = el("button", { type: "button", className: "pkm-btn icon", title: t(key) }, icon(name)); b.setAttribute("aria-label", t(key)); b.onclick = () => during(b, act); return b; };
  async function during(b, act) { const restore = PKM.busy(b); try { problem = ""; await act(); } catch (error) { problem = words(error); } finally { restore(); await refresh(); } }
  /** A field that is saved when he leaves it. */
  const field = (label, value, save, props = {}) => { const i = el("input", { className: "pkm-input dc-fill", value: value ?? "", placeholder: label, dir: "auto", maxLength: 300, ...props }); i.setAttribute("aria-label", label); i.onchange = () => during(i, () => save(i.value)); i.onkeydown = e => { if (e.key === "Enter") i.blur(); }; return i; };

  // ---- before ----
  function choose() {
    const rows = (windows ?? []).map(w => {
      const b = el("button", { type: "button", className: "dc-line dc-alone", disabled: !!w.elevated }, icon("window"), el("strong", { textContent: w.title || w.app, dir: "auto" }), el("span", { className: "dc-figure pkm-muted", textContent: w.elevated ? t("dc.show.admin") : w.app.replace(/\.exe$/i, "") }));
      b.onclick = () => during(b, async () => { await rec("start", { window: w.id, ...(wants ? { asked: wants } : {}) }); windows = null; wants = null; });
      return el("li", {}, b);
    });
    return el("section", { className: "dc-lines" }, el("p", { textContent: t("dc.show.which") }), rows.length ? el("ul", { className: "dc-list" }, ...rows) : el("p", { className: "pkm-muted", textContent: t("dc.show.none") }),
      el("p", { className: "pkm-muted", textContent: t("dc.show.promise") }), el("div", { className: "dc-row" }, button("dc.show.again", look), button("dc.show.cancel", () => { windows = null; wants = null; })));
  }
  /** From "With me": his program at once when only one of its windows is open, otherwise he picks. */
  async function withMe() {
    await look();
    const name = (host.program?.() ?? "").trim().toLowerCase().replace(/\.exe$/, ""), its = name ? windows.filter(w => !w.elevated && (w.app.toLowerCase().includes(name) || (w.title ?? "").toLowerCase().includes(name))) : [];
    if (its.length === 1) { await rec("start", { window: its[0].id }); windows = null; }
  }
  const look = async () => { windows = (await rec("windows")).windows; };
  const begin = () => [
    ...(state.asked ?? []).map(a => el("div", { className: "dc-row" }, icon("comment-discussion"), el("span", { textContent: t("dc.show.asked", { name: a.function, app: a.program.replace(/\.exe$/i, "") }), dir: "auto" }), button("dc.show.this", async () => { wants = a.id; await look(); }), button("dc.show.no", () => rec("asked.drop", { asked: a.id })))),
    ...(list.length ? [el("ul", { className: "dc-list" }, ...list.slice(0, 12).map(r => {
      const b = el("button", { type: "button", className: "dc-line dc-alone" }, icon("record"), el("strong", { textContent: r.title || r.program, dir: "auto" }), el("span", { className: "dc-figure pkm-muted", textContent: `${t("dc.show.steps", { n: r.steps })} · ${day(r.startedAt)}` }));
      b.onclick = () => during(b, () => { open = r.id; });
      return el("li", {}, b);
    }))] : [])];

  // ---- while he does it ----
  function live(r) {
    const steps = view?.id === r.id ? view.steps : [], first = Math.max(0, steps.length - 6);
    return [el("div", { className: "dc-row" }, icon(r.state === "paused" ? "debug-pause" : "record", r.state === "paused" ? "" : "dc-bad"), el("strong", { textContent: t(r.state === "paused" ? "dc.show.paused" : "dc.show.now", { app: r.program }) }), muted(t("dc.show.steps", { n: r.steps })),
      button(r.state === "paused" ? "dc.show.go" : "dc.pause", () => rec(r.state === "paused" ? "resume" : "pause")), button("dc.show.done", async () => { const id = r.id; await rec("stop"); open = id; }, " primary")),
      steps.length ? el("ol", { start: first + 1, className: "dc-show" }, ...steps.slice(first).map(s => el("li", {}, ...said(view, s)))) : el("p", { className: "pkm-muted", textContent: t("dc.show.do") }), muted(t("dc.show.bar"))];
  }
  function said(r, s) {
    const w = r.says[s.id];
    return [el("span", { textContent: w.text, dir: "auto" }), ...(w.after ? [el("span", { className: "pkm-muted", textContent: ` → ${w.after}`, dir: "auto" })] : []), ...r.notes.filter(n => n.step === s.id).map(n => el("div", { className: "dc-word" }, icon("comment"), el("span", { textContent: n.text, dir: "auto" })))];
  }

  // ---- afterwards ----
  function step(r, s, first) {
    const li = el("li", {}, ...said(r, s)), picture = s.picture && el("img", { className: "dc-cut", alt: "" });
    if (picture) void rec("picture", { id: r.id, step: s.id }).then(p => { if (p) picture.src = `data:${p.mime};base64,${p.data}`; }, () => undefined);
    const change = (method, args) => async () => { view = await rec(method, { id: r.id, ...args }); };
    const ask = r.questions.find(q => q.step === s.id && q.about === "unread");
    if (picture) li.append(el("div", { className: "dc-row" }, picture, field(t("dc.show.called"), s.target?.called, v => change("step", { step: s.id, called: v })())));
    if (ask) li.append(el("div", { className: "dc-row" }, icon("question", "dc-warn"), field(t("dc.show.typed"), "", v => v && change("step", { step: s.id, text: v })())));
    for (const w of r.warns.filter(w => !w.taken && r.notes.find(n => n.id === w.note)?.step === s.id)) li.append(el("div", { className: "dc-row" }, icon("warning", "dc-warn"), el("span", { textContent: t("dc.show.careful") }), button("dc.show.yes", change("caution", { note: w.note, take: true, kind: w.kind })), button("dc.show.no", change("caution", { note: w.note, take: false }))));
    if (r.warns.some(w => w.taken && r.notes.find(n => n.id === w.note)?.step === s.id)) li.append(el("div", { className: "dc-word" }, icon("warning", "dc-warn"), muted(t("dc.show.isCareful"))));
    li.append(el("span", { className: "dc-tools" }, ...(first ? (r.steps[0].id === s.id ? [] : [small("fold-up", "dc.show.join", change("cut", { step: s.id, on: false }))]) : [small("split-vertical", "dc.show.cut", change("cut", { step: s.id, on: true }))]), small("trash", "dc.show.remove", change("step", { step: s.id, remove: true }))));
    return li;
  }
  function part(r, p) {
    const steps = p.steps.map(id => r.steps.find(s => s.id === id)), way = ways[p.first], done = r.questions.find(q => q.about === "done" && q.part === p.first), change = (method, args) => async () => { view = await rec(method, { id: r.id, ...args }); };
    const write = replace => async () => {
      const see = replace ? null : await rec("preview", { id: r.id, first: p.first });
      if (see?.there) { ways[p.first] = see; return; }
      view = (await rec("keep", { id: r.id, first: p.first, ...(replace ? { replace } : {}) })).recording; delete ways[p.first];
      PKM.toast(t("dc.show.written", { name: p.name }), { icon: "book" });
    };
    const values = r.params.filter(x => p.steps.some(s => x.steps.includes(s)));
    return el("section", { className: "dc-group" }, field(t("dc.show.name"), p.name, v => change("part", { first: p.first, name: v })(), { className: "pkm-input dc-title" }),
      el("ol", { className: "dc-show" }, ...steps.map((s, i) => step(r, s, !i))),
      ...(values.length ? [el("div", { className: "dc-lines" }, el("h4", { textContent: t("dc.show.varies") }), ...values.map(x => { const c = el("input", { type: "checkbox", checked: x.ask, disabled: !!x.secret }); c.onchange = () => during(c, change("input", { was: x.was, ask: c.checked })); return el("label", { className: "dc-row" }, c, el("span", { textContent: x.secret ? x.key : `${x.key}: ${x.example}`, dir: "auto" })); }))] : []),
      el("label", { className: "dc-lines" }, el("h4", { textContent: t("dc.show.when") }), field(t(done ? "dc.show.seen.ask" : "dc.show.seen"), p.check, v => change("part", { first: p.first, check: v })())),
      ...(way?.there ? [el("div", { className: "dc-asks" }, el("strong", { textContent: t("dc.show.there", { name: p.name }) }), el("p", { className: "dc-said pkm-muted", textContent: way.there.text, dir: "auto" }), el("div", { className: "dc-row" }, button("dc.show.replace", write(way.there.digest), " primary"), button("dc.show.leave", () => { delete ways[p.first]; })))] : []),
      way?.there ? null : el("div", { className: "dc-row" }, ...(p.kept && !p.kept.old ? [icon("pass", "dc-ok"), el("span", { textContent: t("dc.show.in") }), button(way?.text ? "dc.show.fold" : "dc.show.open", async () => { if (way?.text) delete ways[p.first]; else ways[p.first] = { text: (await rec("preview", { id: r.id, first: p.first })).text }; })] : p.name ? [button(p.kept ? "dc.show.write.again" : "dc.show.write", write(), " primary")] : [muted(t("dc.show.first"))])), way?.text && !way.there ? el("p", { className: "dc-said pkm-muted", textContent: way.text, dir: "auto" }) : null);
  }
  function after(r) {
    const loose = r.notes.filter(n => !n.step);
    return [el("div", { className: "dc-head" }, el("div", {}, el("h3", { textContent: r.program.product ?? r.program.exe.replace(/\.exe$/i, ""), dir: "auto" }), muted([day(r.startedAt), t("dc.show.steps", { n: r.steps.length }), r.program.version].filter(Boolean).join(" · "))),
      button("dc.show.copy", async () => { await PKM.copy((await rec("copy", { id: r.id })).text); PKM.toast(t("dc.show.copied"), { icon: "copy" }); }), small("trash", "dc.show.delete", async () => { if (await PKM.confirm({ title: t("dc.show.sure"), ok: t("dc.jobs.delete"), danger: true })) { await rec("delete", { id: r.id }); open = null; } }), small("close", "dc.show.close", () => { open = null; })),
      ...(r.ended ? [el("p", { className: "dc-warn", textContent: t("dc.show.ended", { why: r.ended }) })] : []),
      r.steps.length ? el("p", { className: "pkm-muted", textContent: t("dc.show.read") }) : el("p", { textContent: t("dc.show.nothing") }), ...r.parts.map(p => part(r, p)),
      ...(loose.length ? [el("div", { className: "dc-lines" }, el("h4", { textContent: t("dc.show.loose") }), ...loose.map(n => el("p", { textContent: n.text, dir: "auto" })))] : [])];
  }

  function render() {
    if (!host || state?.possible !== true) return;
    const now = state.recording, body = now ? live(now) : windows ? [choose()] : open && view?.id === open ? after(view) : begin();
    if (problem) body.unshift(el("p", { className: "pkm-error", role: "alert", textContent: problem }));
    host.busy(!!(now || windows || open));
    PKM.keep(host.at, () => host.at.replaceChildren(...body));
  }
  let going = null, more = false;
  /** One at a time; what came meanwhile is asked for once more afterwards. */
  function refresh() {
    if (going) { more = true; return going; }
    return going = (async () => {
      do {
        more = false;
        try {
          state = await rec("state");
          if (state.possible !== true) continue;
          const live = state.recording?.id ?? null;
          // He ended it at the bar beside the program: here it is to be read.
          if (was && !live) open ??= was;
          was = live;
          if (!live) list = (await rec("list")).recordings;
          const id = live ?? open;
          view = id ? await rec("get", { id }).catch(() => null) : null;
          if (!live && open && !view) open = null;
        } catch (error) { state ??= { possible: false }; problem = words(error); }
      } while (more);
      going = null;
      host.button.hidden = state.possible !== true;
      host.changed(state.possible === true);
      render();
    })();
  }
  let soon = null;
  PKM.events(["desktop.show.changed"], () => { soon ??= setTimeout(() => { soon = null; if (host) void refresh(); }, 250); });
  addEventListener("pkm:locale", () => void (host && refresh()));
  /** `button`: "With me"; `program()`: which one he wrote; `changed(possible)`: whether it can be done on this computer; `busy(on)`: he is at it. */
  window.WithMe = { mount(at, options) { host = { at, ...options }; host.button.onclick = () => during(host.button, withMe); void refresh(); }, refresh: () => host && refresh() };
})();
