// The models for listening or speaking, as a short list: languages first, then what one can do with it. Used in Settings ›
// Voice and in Talk. The plugin decides what is there and what is in use; a download is a step of PKM's Set up.
window.VoiceModels = (() => {
  const t = (key, vars) => PKM.t(key, vars), call = (method, args = {}) => PKM.capability("pkm.voice", method, args), setup = (method, args = {}) => PKM.capability("pkm.setup", method, args);
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  const button = (text, work, className = "pkm-btn") => { const b = el("button", { className, type: "button", textContent: text }); b.onclick = async () => { const done = PKM.busy(b); try { await work(); } catch (error) { PKM.toast(error?.message ?? String(error), { icon: "error" }); } finally { done(); } }; return b; };
  const link = href => el("a", { href, target: "_blank", rel: "noreferrer", textContent: href.replace(/^https:\/\//, "") });
  function name(code) { try { return new Intl.DisplayNames([PKM.i18n.locale], { type: "language" }).of(code) ?? code; } catch { return code; } }
  const and = names => new Intl.ListFormat(PKM.i18n.locale, { type: "conjunction" }).format(names);
  /** The first few by name, the rest as a number. */
  const short = (codes, most = 5) => codes.length > most + 1 ? t("vm.more", { names: codes.slice(0, most).map(name).join(t("vm.comma")), n: codes.length - most }) : and(codes.map(name));

  const lists = [];
  let state = null, steps = {}, timer = null, asked = null;
  const load = () => asked ??= (async () => {
    try {
      const [m, s] = await Promise.all([call("models"), setup("status").catch(() => null)]);
      state = m; steps = Object.fromEntries((s?.steps ?? []).map(x => [x.id, x]));
    } catch (error) { PKM.toast(error.message, { icon: "error" }); } finally { asked = null; }
    clearTimeout(timer);
    if (Object.values(steps).some(x => x.state === "running")) timer = setTimeout(load, 700);
    for (const l of lists) l.paint();
  })();

  async function get(m) {
    if (m.limits && !await PKM.confirm({ title: t("vm.limits.title"), message: t("vm.limits.text", { name: m.name, licence: m.licence, url: m.licenceUrl }), ok: t("vm.limits.ok"), cancel: t("vo.cancel") })) return;
    await setup("run", { step: m.use, choice: m.id, confirmBytes: m.bytes });
    await load();
  }
  async function remove(m) {
    if (!await PKM.confirm({ title: t("vm.removeAsk", { names: short(m.languages) }), message: t("vo.local.removeText", { n: m.megabytes }), ok: t("vm.remove"), cancel: t("vo.cancel"), danger: true })) return;
    state = await call("models.remove", { id: m.id });
    await load();
  }
  const use = async id => { state = await call("models.use", { id }); await load(); };

  function row(m, open) {
    const step = steps[m.use], running = step?.state === "running" && step.choice === m.id, failed = step?.state === "failed" && step.choice === m.id && !m.installed;
    const actions = running ? [el("span", { className: "pkm-muted", role: "status", textContent: typeof step.detail === "string" ? step.detail : step.detail?.[PKM.i18n.locale] ?? step.detail?.en ?? t("ca.wait") }), button(t("vo.stop"), async () => { await setup("cancel", { step: m.use }); await load(); })]
      : !m.installed ? [button(failed ? t("vm.again", { n: m.megabytes }) : t("vm.get", { n: m.megabytes }), () => get(m))]
      : [m.inUse ? el("span", { className: "pkm-chip ok", textContent: t("vm.inUse") }) : button(t("vm.use"), () => use(m.id)), ...(m.system ? [] : [button(t("vm.remove"), () => remove(m))])];
    const details = m.system ? [] : [el("details", { className: "vm-more", open: open.has(m.id) }, el("summary", { className: "pkm-muted", textContent: t("vm.details") }),
      el("p", { textContent: and(m.languages.map(name)) }), el("p", { textContent: t("vm.model", { name: m.name, by: m.by, n: m.megabytes }) }),
      el("p", {}, `${t("vm.licence")}: ${m.licence} · `, link(m.licenceUrl)), el("p", {}, `${t("vm.source")}: `, link(m.source)))];
    const item = el("li", {}, el("div", { className: "vm-text" }, el("strong", { textContent: m.system ? t("vm.system") : short(m.languages) }), ...(m.system ? [el("small", { className: "pkm-muted", textContent: m.languages.length ? short(m.languages) : "" })] : []),
      ...(failed ? [el("p", { className: "pkm-form-note err", role: "alert", textContent: t("vm.failed", { text: typeof step.error?.message === "string" ? step.error.message : step.error?.message?.en ?? "" }) })] : []), ...details), el("div", { className: "vm-do" }, ...actions));
    item.dataset.model = m.id;
    return item;
  }
  /** `use`: "listen" or "voice". `on`: called with the state after every change. */
  function mount(box, use, on) {
    const list = { paint() {
      if (!state) return;
      const open = new Set([...box.querySelectorAll("li")].filter(l => l.querySelector("details")?.open).map(l => l.dataset.model)), rows = state.models.filter(m => m.use === use);
      if (use === "voice" && state.system) rows.unshift({ id: "system", system: true, use, installed: true, languages: state.system.languages, inUse: state.system.inUse });
      box.replaceChildren(...(state.possible ? rows : rows.filter(m => m.system)).map(m => row(m, open)), ...(state.possible ? [] : [el("li", { className: "pkm-muted", textContent: t("vo.local.none") })]));
      on?.(state);
    } };
    box.classList.add("vm-list");
    lists.push(list); list.paint();
  }
  addEventListener("pkm:locale", () => { for (const l of lists) l.paint(); });
  return { mount, load, short, name };
})();
