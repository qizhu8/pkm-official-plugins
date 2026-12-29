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

  /** 2.8 GB instead of 2817 MB. */
  const size = (key, mb, more) => mb < 1000 ? t(key, { ...more, n: mb }) : t(`${key}Gb`, { ...more, n: (mb / 1000).toLocaleString(PKM.i18n.locale, { maximumFractionDigits: 1 }) });
  const say = text => typeof text === "string" ? text : text?.[PKM.i18n.locale] ?? text?.en ?? "";
  const lists = [];
  /** Why a natural voice cannot be fetched now, by model: said below its name until the user tries again. */
  const notes = {};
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
    delete notes[m.id];
    if (m.card) { const r = await call("card", { id: m.id }); if (!r.ok) { notes[m.id] = r.text; return paint(); } }
    if (m.limits && !await PKM.confirm({ title: t("vm.limits.title"), message: t("vm.limits.text", { name: m.name, licence: m.licence, url: m.licenceUrl }), ok: t("vm.limits.ok"), cancel: t("vo.cancel") })) return;
    // The page may be older than what is there: a part both models share came with the other one, or an update brought a new one.
    for (let i = 0, agreed = m.bytes; i < 3; i++) {
      await fresh();
      const now = state?.models.find(x => x.id === m.id);
      if (!now || now.installed) return;
      if (now.bytes > agreed + Math.max(20e6, agreed * 0.1)) {
        if (!await PKM.confirm({ title: t("vm.bigger.title"), message: t("vm.bigger.text", { n: now.megabytes, before: Math.round(agreed / 1e6) }), ok: size("vm.get", now.megabytes), cancel: t("vo.cancel") })) return;
        agreed = now.bytes;
      }
      try { await setup("run", { step: m.use, choice: m.id, confirmBytes: now.bytes }); break; } catch (error) { if (i === 2 || !/confirmBytes/.test(error?.message)) throw error; }
    }
    await load();
  }
  /** Not the answer to a question asked before now. */
  async function fresh() { await asked; await load(); }
  async function remove(m) {
    if (!await PKM.confirm({ title: t("vm.removeAsk", { names: better(m) ? t(`vm.better.${m.use}`) : m.card ? m.name : short(m.languages) }), message: size("vo.local.removeText", m.megabytes), ok: t("vm.remove"), cancel: t("vo.cancel"), danger: true })) return;
    state = await call("models.remove", { id: m.id });
    await load();
  }
  const use = async (m, on = true) => {
    state = await call("models.use", { id: m.id, ...(on ? {} : { on }) });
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

  const paint = () => { for (const l of lists) l.paint(); };
  /** One short sentence of this speaker. Before the download: what the model said once, recorded. */
  function hear(m, speaker, label) {
    const b = button("", async () => { const r = await call("hear", { id: m.id, speaker: speaker?.id, locale: PKM.i18n.locale }); if (r.hint) PKM.toast(t(`vo.sample.${r.hint}`)); else if (r.why) PKM.toast(t(`vm.why.${r.why}`)); else if (r.ended === "nowhere") PKM.toast(t("vo.click")); }, label ? "pkm-btn" : "pkm-btn vm-play");
    b.append(el("span", { className: "codicon codicon-play", ariaHidden: "true" }), ...(label ? [` ${t("vm.hear")}`] : []));
    if (!label) b.title = b.ariaLabel = t("vm.hearOne", { name: speaker.name });
    return b;
  }
  function speakers(m) {
    const group = `speaker-${m.id}`;
    return el("ul", { className: "vm-speakers", ariaLabel: t("vm.speakers") }, ...m.speakers.map(s => {
      const input = el("input", { type: "radio", name: group, checked: s.id === m.speaker });
      input.onchange = async () => { try { state = await call("speaker", { id: m.id, speaker: s.id }); } catch (error) { oops(error); } paint(); };
      return el("li", {}, el("label", {}, input, el("span", { textContent: s.name }), el("small", { className: "pkm-muted", textContent: say(s.sounds) })), hear(m, s));
    }));
  }
  /** The voices that need a graphics card, together under one name. */
  function natural(rows, open) {
    const there = rows.some(m => m.card.there), any = rows.some(m => m.installed);
    const item = el("li", {}, el("div", { className: "vm-text" }, el("strong", { textContent: t("vm.natural") }), el("small", { className: "pkm-muted", textContent: there || any ? t("vm.natural.text") : t("vm.natural.none", { n: Math.min(...rows.map(m => m.card.needGb)) }) }),
      ...(there || any ? [el("ul", { className: "vm-list vm-inner" }, ...rows.map(m => row(m, open)))] : [])));
    item.dataset.model = "natural";
    return item;
  }

  /** Works together with another one, and only on a graphics card. */
  const better = m => m.use !== "voice" && !!m.card;
  function row(m, open) {
    const step = steps[m.use], other = step?.state === "running" && step.choice !== m.id, running = step?.state === "running" && step.choice === m.id, failed = step?.state === "failed" && step.choice === m.id && !(m.installed && (!m.card || m.inUse));
    const actions = running ? [el("span", { className: "pkm-muted", role: "status", textContent: typeof step.detail === "string" ? step.detail : step.detail?.[PKM.i18n.locale] ?? step.detail?.en ?? t("ca.wait") }), button(t("vo.stop"), async () => { await setup("cancel", { step: m.use }); await load(); })]
      : !m.installed ? [button(size(failed ? "vm.again" : "vm.get", m.megabytes), () => get(m))].map(b => Object.assign(b, { disabled: other, title: other ? t("vm.busy") : "" }))
      : [m.inUse && m.use === "think" ? button(t("vm.stopUse"), () => use(m, false)) : m.inUse ? el("span", { className: "pkm-chip ok", textContent: t("vm.inUse") }) : button(t("vm.use"), () => use(m)), ...(m.system ? [] : [button(t("vm.remove"), () => remove(m))])];
    // Who speaks: at once for the voice in use, for the others with their details.
    const persons = m.installed && m.speakers?.length > 1 ? speakers(m) : null;
    const details = m.system ? [] : [el("details", { className: "vm-more", open: open.has(m.id) }, el("summary", { className: "pkm-muted", textContent: t("vm.details") }), ...(persons && !m.inUse ? [persons] : []),
      el("p", { textContent: and(m.languages.map(name)) }), el("p", { textContent: size("vm.model", m.megabytes, { name: m.name, by: m.by }) }), ...(m.card ? [el("p", { textContent: t("vm.card", { n: m.card.needGb }) })] : []),
      el("p", {}, `${t("vm.licence")}: ${m.licence} · `, link(m.licenceUrl)), el("p", {}, `${t("vm.source")}: `, link(m.source)))];
    const item = el("li", {}, el("div", { className: "vm-text" }, el("strong", { textContent: m.system ? t("vm.system") : better(m) ? t(`vm.better.${m.use}`) : m.card ? m.name.split(/ (?:\d|\()/)[0] : short(m.languages) }), ...(better(m) ? [...(m.inUse || !m.card.there || m.use !== "listen" ? [] : [el("span", {}, el("span", { className: "pkm-chip ok", textContent: t("vm.recommended") }))]), el("small", { className: "pkm-muted", textContent: t(`vm.better.${m.use}.text`) })] : m.card ? [el("small", { className: "pkm-muted", textContent: short(m.languages) })] : []), ...(m.system ? [el("small", { className: "pkm-muted", textContent: m.languages.length ? short(m.languages) : "" })] : []),
      ...(m.use === "think" && m.inUse ? [el("span", {}, el("span", { className: "pkm-chip ok", textContent: t("vm.inUse") }))] : []),
      ...(m.helps ? [el("small", { className: "pkm-muted", textContent: t("vm.helps") })] : []),
      ...(m.rough ? [el("small", { className: "pkm-muted", textContent: t("vm.rough") })] : []),
      ...(notes[m.id] ? [el("p", { className: "pkm-form-note warn", role: "alert", textContent: say(notes[m.id]) })] : []),
      ...(failed && m.card && step.error?.code === "card" ? [el("p", { className: "pkm-form-note err", role: "alert", textContent: say(step.error.message) })] : failed ? [el("p", { className: "pkm-form-note err", role: "alert", textContent: t("vm.failed", { text: step.error?.code === "download" ? step.error.message?.[PKM.i18n.locale] ?? step.error.message?.en ?? "" : t("er.other") }) })] : []), ...(persons && m.inUse ? [persons] : []), ...details), el("div", { className: "vm-do" }, ...(m.card && !better(m) && !m.installed && !running ? [hear(m, null, true)] : []), ...actions));
    item.dataset.model = m.id;
    return item;
  }
  /** `use`: "listen" or "voice". */
  function mount(box, use) {
    const list = { paint() {
      if (!state) return;
      const open = new Set([...box.querySelectorAll("li")].filter(l => l.querySelector(":scope > .vm-text > details")?.open).map(l => l.dataset.model)), rows = state.models.filter(m => m.use === use);
      if (use === "voice" && state.system) rows.unshift({ id: "system", system: true, use, installed: true, languages: state.system.languages, inUse: state.system.inUse });
      // What is here, or on its way, is seen at once; what else could be fetched is behind one line. While nothing is here the usual ones are seen.
      const step = steps[use], here = m => m.system || m.installed || step?.choice === m.id && (step.state === "running" || step.state === "failed"), some = rows.some(here), two = use === "listen" && rows.some(m => better(m) && m.inUse), seen = m => here(m) && !(two && m.installed && !m.inUse && !m.helps) || state.possible && (better(m) ? m.card.there : !some && !m.card), now = rows.filter(seen).sort((a, b) => better(b) - better(a)), rest = state.possible ? rows.filter(m => !seen(m) && !better(m)) : [];
      const more = () => {
        const cards = rest.filter(m => m.card), fold = el("details", { className: "vm-rest", open: list.more === true }, el("summary", { textContent: t(`vm.more.${use}`) }), el("ul", { className: "vm-list vm-inner" }, ...rest.filter(m => !m.card).map(m => row(m, open)), ...(cards.length ? [natural(cards, open)] : [])));
        fold.firstChild.onclick = () => { list.more = !fold.open; };
        return el("li", {}, fold);
      };
      box.replaceChildren(...now.map(m => row(m, open)), ...(rest.length ? [more()] : []), ...(state.possible || use === "write" || use === "think" ? [] : [el("li", { className: "pkm-muted", textContent: t("vo.local.none") })]));
    } };
    box.classList.add("vm-list");
    lists.push(list); list.paint();
  }
  /** Called with the state after every change. */
  const watch = on => { lists.push({ paint() { if (state) on(state); } }); };
  addEventListener("pkm:locale", () => { for (const l of lists) l.paint(); });
  return { mount, watch, load, short, name, plain, oops, sample, browse, offer };
})();
