// The models for listening or speaking, as a short list: languages first, then what one can do with it. Used in Settings ›
// Voice and in Talk. The plugin decides what is there and what is in use; a download is a step of PKM's Set up.
window.VoiceModels = (() => {
  const t = (key, vars) => PKM.t(key, vars), call = (method, args = {}) => PKM.capability("pkm.voice", method, args), setup = (method, args = {}) => PKM.capability("pkm.setup", method, args);
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  const button = (text, work, className = "pkm-btn") => { const b = el("button", { className, type: "button", textContent: text }); b.onclick = async () => { const done = PKM.busy(b); try { await work(); } catch (error) { oops(error); } finally { done(); } }; return b; };
  /** What the user reads when something fails: a sentence for what is known, else a general one. The exact error is for the console. */
  const KNOWN = [[/model is not here|no such model/i, "er.model"], [/PKM Chat is not there/, "er.noChat"], [/not there any more|not found/i, "er.gone"], [/You are in a call/, "er.inCall"], [/not set up|No voice is set up/i, "er.setup"], [/^Only you|only the user/i, "er.user"], [/timed? ?out|deadline|not running|disconnected|unavailable/i, "er.away"]];
  function plain(error) { const raw = error?.message ?? String(error); console.warn("[voice]", raw); return t(KNOWN.find(([p]) => p.test(raw))?.[1] ?? "er.other"); }
  const oops = error => PKM.toast(plain(error), { icon: "error" });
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
    } catch (error) { oops(error); } finally { asked = null; }
    clearTimeout(timer);
    if (Object.values(steps).some(x => x.state === "running")) timer = setTimeout(load, 700);
    for (const l of lists) l.paint();
  })();

  async function get(m) {
    if (m.limits && !await PKM.confirm({ title: t("vm.limits.title"), message: t("vm.limits.text", { name: m.name, licence: m.licence, url: m.licenceUrl }), ok: t("vm.limits.ok"), cancel: t("vo.cancel") })) return;
    // The page may be older than what is there: a part both models share came with the other one, or an update brought a new one.
    for (let i = 0, agreed = m.bytes; i < 3; i++) {
      await fresh();
      const now = state?.models.find(x => x.id === m.id);
      if (!now || now.installed) return;
      if (now.bytes > agreed + Math.max(20e6, agreed * 0.1)) {
        if (!await PKM.confirm({ title: t("vm.bigger.title"), message: t("vm.bigger.text", { n: now.megabytes, before: Math.round(agreed / 1e6) }), ok: t("vm.get", { n: now.megabytes }), cancel: t("vo.cancel") })) return;
        agreed = now.bytes;
      }
      try { await setup("run", { step: m.use, choice: m.id, confirmBytes: now.bytes }); break; } catch (error) { if (i === 2 || !/confirmBytes/.test(error?.message)) throw error; }
    }
    await load();
  }
  /** Not the answer to a question asked before now. */
  async function fresh() { await asked; await load(); }
  async function remove(m) {
    if (!await PKM.confirm({ title: t("vm.removeAsk", { names: short(m.languages) }), message: t("vo.local.removeText", { n: m.megabytes }), ok: t("vm.remove"), cancel: t("vo.cancel"), danger: true })) return;
    state = await call("models.remove", { id: m.id });
    await load();
  }
  const use = async m => {
    state = await call("models.use", { id: m.id });
    void load();
    if (m.use === "voice") { const hint = await sample(); if (hint) PKM.toast(hint); }
  };
  /** One short sentence, so that one hears what was just changed. The newest counts. Gives a hint when nothing may be said now. */
  let samples = 0;
  async function sample() {
    const n = ++samples;
    try { const r = await call("sample", { locale: PKM.i18n.locale }); return n !== samples ? null : r.hint ? t(`vo.sample.${r.hint}`) : r.ended === "nowhere" ? t("vo.nowhere") : ""; } catch (error) { return n === samples ? plain(error) : null; }
  }
  /** PKM's colors here, for a page in the browser. */
  function look() {
    const style = document.documentElement.style, vars = {};
    for (const name of style) if (/^--(vscode|pkm)-/.test(name)) vars[name] = style.getPropertyValue(name).trim();
    return { kind: [...document.body.classList].find(c => /^vscode-/.test(c)) ?? "vscode-dark", vars };
  }
  /** Opens the call page (or the microphone test) in the browser; in VS Code with the port forwarded. An older PKM cannot: then the user copies the address. */
  async function browse(method, args = {}) {
    const { url, ask, name } = await call(method, { ...args, look: look(), locale: PKM.i18n.locale });
    if (ask) return { ask, name };
    return { url, opened: await PKM.call("browser", "", undefined, { url }).then(r => r?.opened === true, () => false) };
  }
  /** PKM can speak now and the user was never told: one sentence, one click. */
  function offer(box) {
    lists.push({ paint() {
      box.hidden = !state?.offer;
      if (box.hidden || box.childElementCount && box.lang === PKM.i18n.locale) return;
      box.lang = PKM.i18n.locale;
      const answer = patch => async () => { await call("set", patch); if (patch.on) PKM.toast(t("vo.offer.done")); await fresh(); };
      box.replaceChildren(el("span", { className: "codicon codicon-unmute", ariaHidden: "true" }), el("span", { className: "vm-text", textContent: t("vo.offer") }), el("span", { className: "vm-do" }, button(t("vo.offer.yes"), answer({ on: true }), "pkm-btn primary"), button(t("vo.offer.no"), answer({ offer: false }))));
    } });
    lists.at(-1).paint();
  }

  function row(m, open) {
    const step = steps[m.use], other = step?.state === "running" && step.choice !== m.id, running = step?.state === "running" && step.choice === m.id, failed = step?.state === "failed" && step.choice === m.id && !m.installed;
    const actions = running ? [el("span", { className: "pkm-muted", role: "status", textContent: typeof step.detail === "string" ? step.detail : step.detail?.[PKM.i18n.locale] ?? step.detail?.en ?? t("ca.wait") }), button(t("vo.stop"), async () => { await setup("cancel", { step: m.use }); await load(); })]
      : !m.installed ? [button(failed ? t("vm.again", { n: m.megabytes }) : t("vm.get", { n: m.megabytes }), () => get(m))].map(b => Object.assign(b, { disabled: other, title: other ? t("vm.busy") : "" }))
      : [m.inUse ? el("span", { className: "pkm-chip ok", textContent: t("vm.inUse") }) : button(t("vm.use"), () => use(m)), ...(m.system ? [] : [button(t("vm.remove"), () => remove(m))])];
    const details = m.system ? [] : [el("details", { className: "vm-more", open: open.has(m.id) }, el("summary", { className: "pkm-muted", textContent: t("vm.details") }),
      el("p", { textContent: and(m.languages.map(name)) }), el("p", { textContent: t("vm.model", { name: m.name, by: m.by, n: m.megabytes }) }),
      el("p", {}, `${t("vm.licence")}: ${m.licence} · `, link(m.licenceUrl)), el("p", {}, `${t("vm.source")}: `, link(m.source)))];
    const item = el("li", {}, el("div", { className: "vm-text" }, el("strong", { textContent: m.system ? t("vm.system") : short(m.languages) }), ...(m.system ? [el("small", { className: "pkm-muted", textContent: m.languages.length ? short(m.languages) : "" })] : []),
      ...(m.rough ? [el("small", { className: "pkm-muted", textContent: t("vm.rough") })] : []),
      ...(failed ? [el("p", { className: "pkm-form-note err", role: "alert", textContent: t("vm.failed", { text: step.error?.code === "download" ? step.error.message?.[PKM.i18n.locale] ?? step.error.message?.en ?? "" : t("er.other") }) })] : []), ...details), el("div", { className: "vm-do" }, ...actions));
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
  return { mount, load, short, name, plain, oops, sample, browse, offer };
})();
