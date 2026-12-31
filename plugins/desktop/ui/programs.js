// Which program: one field with a list under it. Open ones first, then those with a User manual, then everything Windows has in its Start menu, by the
// name he knows. What he picks is that program itself, not a word. The list is asked for bit by bit while he types and stays on this computer.
(() => {
  const t = (key, vars) => PKM.t(key, vars), call = (method, args = {}) => PKM.capability("pkm.desktop", method, args), words = error => error?.message ?? String(error);
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children.filter(Boolean)); return e; };
  const mark = (name, cls = "") => el("span", { className: `codicon codicon-${name} ${cls}`, ariaHidden: "true" }), icons = new Map(), called = p => p.names?.[0] ?? p.name;
  const icon = id => { if (!icons.has(id)) icons.set(id, call("programs.icon", { id }).then(r => r.data, () => null)); return icons.get(id); };
  /** The sign of a program, the same everywhere: its icon as Windows has it; without one its first letter. */
  const letter = name => { const e = el("span", { className: "dc-letter" }); e.dataset.letter = [...name.trim()][0]?.toUpperCase() ?? "?"; return e; };
  const face = (p, name = p ? called(p) : "") => {
    const at = el("span", { className: "dc-icon", ariaHidden: "true" }, letter(name)), entry = p?.id || p?.path;
    if (entry) void icon(entry).then(data => { if (data) at.replaceChildren(el("img", { src: `data:image/png;base64,${data}`, alt: "", draggable: false })); });
    return at;
  };
  let input = null, box = null, list = null, note = null, chosen = null, found = [], at = -1, asked = 0, soon = null, quiet = false, missing = null, changed = () => undefined;
  const open = () => !box.hidden, close = () => { box.hidden = true; at = -1; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); };
  function pick(p) {
    if (p.never) return;
    chosen = p; input.value = called(p); note.hidden = true; close(); changed(p);
    // The manual of a program that is not at its place any more: this is where it is now.
    if (missing) { const m = missing; missing = null; void call("programs.bind", { app: m.app, program: p.id ? { id: p.id } : { window: p.window } }).then(m.then, error => { chosen = null; input.value = ""; missing = m; say(words(error)); }); }
  }
  function point(i) {
    const rows = [...list.querySelectorAll('[role="option"]')];
    at = rows.length && i !== null ? (i + rows.length) % rows.length : -1;
    rows.forEach((r, n) => { r.classList.toggle("on", n === at); r.setAttribute("aria-selected", String(n === at)); });
    if (at < 0) input.removeAttribute("aria-activedescendant");
    if (at >= 0) { rows[at].scrollIntoView({ block: "nearest" }); input.setAttribute("aria-activedescendant", rows[at].id); }
  }
  function draw(r) {
    const twice = p => r.programs.some(x => x !== p && called(x) === called(p));
    found = r.programs;
    list.replaceChildren(...(r.path && !found.length ? [el("li", { className: "dc-say", textContent: t("dc.which.path", { path: r.path }), dir: "auto" })] : []), ...(r.nearest ? [el("li", { className: "dc-say", textContent: found.length ? t("dc.which.nearest", { name: input.value }) : t("dc.which.none", { name: input.value }) })] : []), ...found.flatMap((p, i) => {
      const more = [p.never ? t(`dc.which.never.${p.never}`) : "", p.manual?.of ? t("dc.which.known", p.manual) : "", p.window !== undefined ? p.title || t("dc.which.open.head") : "", p.maker ?? "", p.store ? t("dc.which.store") : "", p.path || p.exe].filter(Boolean).join("\n");
      const li = el("li", { id: `which-${i}`, className: `${p.never ? "never" : ""}${p.window !== undefined ? " open" : ""}` }, face(p), el("span", {}, el("strong", { textContent: called(p), dir: "auto" }), p.packed ? el("span", { className: "dc-small", textContent: t("dc.which.packed") }) : p.inside ? el("span", { className: "dc-small", textContent: p.inside, dir: "auto" }) : twice(p) ? el("span", { className: "dc-small", textContent: p.path.split(/[\\/]/).at(-2) || p.exe, dir: "auto" }) : null), p.never ? mark("circle-slash") : p.manual?.of ? el("span", { className: "dc-small", textContent: `${p.manual.proven}/${p.manual.of}` }) : null);
      Tip.set(li, more);
      li.setAttribute("role", "option"); li.setAttribute("aria-disabled", String(!!p.never));
      li.onpointerdown = e => { e.preventDefault(); pick(p); };
      return [li];
    }), ...(r.more ? [Tip.set(el("li", { className: "dc-say", textContent: "…" }), t("dc.which.more", { n: r.more }))] : []));
    const file = el("li", { id: "which-file" }, mark("folder-opened"), el("span", { textContent: t("dc.which.file") }));
    file.setAttribute("role", "option");
    file.onpointerdown = e => { e.preventDefault(); void byFile(); };
    list.append(file);
    box.hidden = false; input.setAttribute("aria-expanded", "true");
    // What fits best is marked, so that Enter takes it; never the nearest of something else.
    const best = !chosen && input.value.trim() && !r.nearest ? found.findIndex(p => !p.never) : -1;
    point(best >= 0 ? best : null);
  }
  async function byFile() { close(); try { const { program } = await call("programs.file"); if (program) pick(program); } catch (error) { say(words(error)); } }
  const say = text => { note.textContent = text; note.hidden = !text; };
  /** Only the newest question counts. */
  async function ask() {
    const mine = ++asked;
    if (!found.length && box.hidden) { list.replaceChildren(el("li", { className: "dc-say", textContent: t("dc.which.looks") })); box.hidden = false; }
    try { const r = await call("programs.find", { q: chosen ? "" : input.value }); if (mine === asked && document.activeElement === input) draw(r); } catch (error) { if (mine === asked) { close(); say(words(error)); } }
  }
  function mount(field, options = {}) {
    input = field; changed = options.changed ?? changed;
    field.removeAttribute("list"); field.setAttribute("role", "combobox"); field.setAttribute("aria-autocomplete", "list"); field.setAttribute("aria-expanded", "false"); field.setAttribute("aria-controls", "which-list");
    list = el("ul", { id: "which-list", className: "dc-which" }); list.setAttribute("role", "listbox");
    box = el("div", { className: "dc-which-box", hidden: true }, list); note = el("p", { className: "dc-warn dc-which-note", role: "alert", hidden: true });
    const wrap = el("div", { className: "dc-which-field" });
    field.replaceWith(wrap); wrap.append(field, box, note);
    field.onfocus = () => { if (quiet) return; field.select(); void ask(); };
    field.onclick = () => { if (!open()) void ask(); };
    field.oninput = () => {
      // What was marked belongs to the word before: Enter must not take it.
      asked++; point(null); chosen = null; say(""); changed(null); clearTimeout(soon); soon = setTimeout(ask, 120);
    };
    field.onblur = () => { clearTimeout(soon); asked++; close(); };
    field.onkeydown = e => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (open()) point(at + (e.key === "ArrowDown" ? 1 : at < 0 ? 0 : -1)); else void ask(); }
      else if (e.key === "Escape" && open()) { e.preventDefault(); close(); }
      else if (e.key === "Enter" && open() && at >= 0) { e.preventDefault(); if (at < found.length) pick(found[at]); else void byFile(); }
    };
  }
  /** What he chose. A word that he only typed: taken when it is exactly one program's name, else he is asked "Do you mean this one?" here. */
  async function sure() {
    if (chosen?.other) {
      const p = chosen, asked = PKM.confirm({ title: t("dc.which.same", { name: called(p) }), message: `${p.other}\n${p.path || p.exe}`, ok: t("dc.which.yes"), cancel: t("dc.which.other") });
      document.querySelector(".pkm-dialog h3")?.prepend(face(p), " ");
      if (!await asked) { chosen = null; input.focus(); return null; }
      await call("programs.bind", { program: { id: p.id } });
      delete p.other;
    }
    if (chosen) return chosen;
    const name = input.value.trim();
    if (!name) { input.focus(); return null; }
    const { programs, nearest, path } = await call("programs.find", { q: name }), free = programs.filter(p => !p.never), low = s => s.trim().toLowerCase(), same = free.filter(p => [p.name, ...(p.names ?? [])].some(n => low(n) === low(name)));
    if (path) { if (free.length === 1) { pick(free[0]); return sure(); } if (!free.length) say(t("dc.which.path", { path })); else void ask(); return null; }
    if (!nearest && same.length && new Set(same.map(p => p.exe.toLowerCase())).size === 1) { pick(same[0]); return same[0]; }
    const best = free[0];
    if (!best) { say(t("dc.which.none", { name })); input.focus(); return null; }
    // The question gives the cursor back to the field: the list stays closed then.
    quiet = true;
    const asked = PKM.confirm({ title: t("dc.which.mean", { name, program: called(best) }), message: best.maker || best.path || best.exe, ok: t("dc.which.yes"), cancel: t("dc.which.other") });
    document.querySelector(".pkm-dialog h3")?.prepend(face(best), " ");
    const yes = await asked;
    setTimeout(() => { quiet = false; if (!yes) void ask(); });
    if (yes) {
      await call("programs.named", { program: best.id ? { id: best.id } : { window: best.window }, name, move: true });
      pick({ ...best, names: [...(best.names ?? []), name] });
      return chosen;
    }
    return null;
  }
  /** "Also called: …" of a manual, his own names for the program: seen and changed here. */
  function names(m) {
    const line = el("div", { className: "dc-row dc-names" }), show = () => {
      const edit = el("button", { type: "button", className: "pkm-btn icon", }, mark("edit"));
      Tip.set(edit, t("dc.which.names.edit"));
      edit.setAttribute("aria-label", t("dc.which.names.edit"));
      edit.onclick = change;
      line.replaceChildren(el("span", { className: "pkm-muted", textContent: m.names?.length ? t("dc.which.names", { names: m.names.join(", ") }) : t("dc.which.names.none"), dir: "auto" }), edit);
    };
    const change = () => {
      const i = el("input", { className: "pkm-input", value: (m.names ?? []).join(", "), maxLength: 400, dir: "auto" });
      i.setAttribute("aria-label", t("dc.which.names.edit"));
      const save = async move => {
        const names = i.value.split(/[,，、]/).map(n => n.trim()).filter(Boolean);
        try { await call("programs.names", { app: m.app, names, ...(move ? { move: true } : {}) }); m.names = names; show(); } catch (error) {
          if (!move && await PKM.confirm({ title: words(error), ok: t("dc.which.names.move") })) return save(true);
          if (move) PKM.toast(words(error), { icon: "error" });
          show();
        }
      };
      let done = false;
      i.onkeydown = e => { if (e.key === "Enter") i.blur(); else if (e.key === "Escape") { done = true; show(); } };
      i.onblur = () => { if (!done) { done = true; void save(false); } };
      line.replaceChildren(i); i.focus();
    };
    show();
    return line;
  }
  /** Chosen in another place (the dock): as if he had picked it here. One whose program is not known is looked up by its name. */
  const take = (p, name) => { chosen = p?.id ? p : null; input.value = chosen ? called(p) : name ?? ""; say(""); };
  /** The program of this manual is gone from its place: which one it is now is asked in the field, `then` when he has said it. */
  function lost(app, name, then) {
    if (!app) { if (missing) { missing = null; say(""); } return; }
    if (missing?.app === app) return;
    missing = { app, then }; chosen = null; input.value = ""; say(t("dc.which.gone", { name }));
  }
  /** A program that is let go over the dock. Its place is only told by VS Code's own list of files, or as text; of a file of Windows' Explorer a page learns only the name. */
  function drops(bar, begin) {
    const has = e => [...e.dataTransfer?.types ?? []].some(x => /^(Files|text\/uri-list|text\/plain|application\/vnd\.code\.uri-list)$/i.test(x));
    bar.ondragover = e => { if (!has(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; bar.classList.add("drop"); };
    bar.ondragleave = e => { if (!bar.contains(e.relatedTarget)) bar.classList.remove("drop"); };
    bar.ondrop = e => {
      if (!has(e)) return;
      e.preventDefault(); bar.classList.remove("drop");
      const of = kind => e.dataTransfer.getData(kind).split(/[\r\n]+/).map(x => x.trim()).find(x => x && !x.startsWith("#")) ?? "", uri = of("application/vnd.code.uri-list") || of("text/uri-list"), text = of("text/plain");
      const path = /^file:/i.test(uri) ? decodeURIComponent(new URL(uri).pathname).replace(/^\/(?=[A-Za-z]:)/, "").replaceAll("/", "\\") : /^"?[A-Za-z]:[\\/]/.test(text) ? text : "", name = e.dataTransfer.files?.[0]?.name ?? "";
      if (!path && !name) return;
      begin();
      if (path) { input.value = path; void ask(); } else say(t("dc.which.dropped", { name }));
    };
  }
  window.Chooser = { mount, drops, lost, face, sure, names, called, icon, take, get chosen() { return chosen; }, get id() { return chosen && (chosen.id ? { id: chosen.id } : { window: chosen.window }); } };
})();
