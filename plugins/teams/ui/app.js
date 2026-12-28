// Settings › Teams. Everything goes to the view's own plugin (`pkm.teams`), which decides; this page only shows it.
(() => {
  const $ = id => document.getElementById(id);
  const t = (key, vars) => PKM.t(key, vars);
  const call = (method, args = {}) => PKM.capability("pkm.teams", method, args);
  const fail = error => PKM.toast(error?.message ?? String(error), { icon: "error" });
  const LICENCE = "https://www.microsoft.com/licensing/guidance/Microsoft-365-Unattended-License";
  const TONE = { off: "idle", asked: "warn", starting: "idle", on: "ok", asleep: "ok", "sign-in": "warn", window: "warn", refused: "err", "no-list": "err", changed: "err", stopped: "warn", failed: "err" };
  const KINDS = ["person", "group", "meeting", "channel"], ICON = { person: "account", group: "organization", meeting: "calendar", channel: "megaphone" };
  const YEAR = 365 * 86_400_000, PART = 50;
  let state = null, result = "";
  /** Every chat, only while this page is open: it is asked for when the page is shown and dropped when it is left. */
  let chats = null, loading = false, trouble = "", most = PART, old = false;
  const when = at => {
    const minutes = Math.round((at - Date.now()) / 60_000), of = new Intl.RelativeTimeFormat(document.documentElement.lang || undefined, { numeric: "auto", style: "short" });
    return minutes > -60 ? of.format(minutes, "minute") : minutes > -1440 ? of.format(Math.round(minutes / 60), "hour") : minutes > -43_200 ? of.format(Math.round(minutes / 1440), "day")
      : new Date(at).toLocaleDateString(document.documentElement.lang || undefined, { year: "numeric", month: "short", day: "numeric" });
  };
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  const icon = name => el("span", { className: `codicon codicon-${name}`, ariaHidden: "true" });

  const lang = () => document.documentElement.lang || undefined, day = at => new Date(at).toLocaleDateString(lang(), { dateStyle: "medium" });
  /** A text the plugin gives in both languages. */
  const said = v => v ? v[/^zh/i.test(lang() ?? "") ? "zh-hans" : "en"] ?? v.en : "";
  const tokens = u => t(u.about ? "tm.tokens.about" : "tm.tokens", { n: Number(u.tokens).toLocaleString(lang()), model: u.model || "?" });

  const name = c => c.name || t("tm.noName");
  function modeOf(c, mode) {
    const pick = el("select", { className: "pkm-select", ariaLabel: t("tm.mode.of", { name: name(c) }) }, ...["off", "tell", "draft", "auto"].map(m => el("option", { value: m, textContent: t(`tm.mode.${m}`) })));
    pick.value = mode;
    pick.onchange = () => void setMode(pick, c, mode);
    return pick;
  }
  const line = c => el("span", { className: "tm-line", title: name(c) }, icon(ICON[c.kind]), el("span", { className: "tm-name", textContent: name(c) }));
  const row = c => el("li", {}, line(c), el("span", { className: "tm-when pkm-muted", textContent: c.at ? when(c.at) : "" }), modeOf(c, "off"));
  const reason = why => t(`tm.why.${["draft", "changed", "no-line", "not-ready", "not-allowed", "stopped", "newer"].includes(why) ? why : "failed"}`);

  /** The own chat, and (on every computer of the user) whether answers from there count here. */
  function renderOwn() {
    const s = state, last = s.ownLast;
    $("ownRow").hidden = s.phase === "off" || s.phase === "asked";
    $("thereRow").hidden = !s.ownThere && !s.others || !$("ownRow").hidden && !s.ownOther;
    $("ownCard").hidden = $("ownRow").hidden && $("thereRow").hidden;
    $("ownOn").checked = s.ownChat || s.ownAsking;
    $("ownOn").disabled = !s.canList && !s.ownChat;
    $("there").checked = s.ownThere;
    $("ownText").textContent = t("tm.own.text");
    const say = s.ownAsking ? t("tm.is.asked") : s.ownOther && !s.ownChat ? t("tm.own.other", { name: s.ownOther }) : s.ownChat && last && last.end !== "sent" ? last.end === "unknown" ? t("tm.own.unknown") : t("tm.own.failed", { why: reason(last.why) }) : "";
    $("ownState").hidden = !say || $("ownRow").hidden;
    $("ownState").textContent = say;
  }

  // ---- drafts: what the user types here stays while the page is drawn again
  const typed = new Map();
  function renderDrafts() {
    const s = state, itself = s.chosen.some(c => c.mode === "auto"), say = s.drafting ? t("tm.drafting") : s.draftFailed ? t(`tm.draft.none.${["no-text", "limit"].includes(s.draftFailed.why) ? s.draftFailed.why : "model"}`, { name: s.draftFailed.name }) : "";
    $("draftCard").hidden = !s.drafts.length && !say && !itself;
    $("stop").hidden = !itself;
    $("stop").textContent = t(s.stopped ? "tm.auto.again" : "tm.auto.stop");
    $("stop").classList.toggle("danger", !s.stopped);
    const quiet = say || (itself && s.stopped ? t("tm.auto.stopped") : !s.drafts.length ? t("tm.drafts.none") : "");
    $("draftState").hidden = !quiet;
    $("draftState").textContent = quiet;
    if ($("drafts").contains(document.activeElement) && document.activeElement.tagName === "TEXTAREA" && s.drafts.some(d => d.id === document.activeElement.dataset.draft && d.state === "ready")) return;
    $("drafts").replaceChildren(...s.drafts.map(d => {
      const editing = typed.has(d.id) && d.state === "ready", busy = d.state === "sending";
      const box = editing ? el("textarea", { className: "pkm-textarea", value: typed.get(d.id), maxLength: 4000, ariaLabel: t("tm.draft.to", { name: d.name }) }) : el("p", { className: "tm-text", textContent: d.text });
      if (editing) { box.dataset.draft = d.id; box.oninput = () => typed.set(d.id, box.value); }
      const button = (key, cls, run) => { const b = el("button", { className: `pkm-btn ${cls}`.trim(), textContent: t(key), disabled: busy }); b.onclick = () => run(b); return b; };
      const note = d.state === "outdated" ? t("tm.draft.outdated") : d.state === "unknown" ? t("tm.draft.unknown") : busy ? t("tm.draft.sending") : d.state === "due" ? t("tm.auto.in", { n: Math.max(0, Math.round((d.goes - Date.now()) / 1000)) }) : d.asked && !d.why ? t("tm.auto.not", { why: said(d.asked) }) : d.why ? t("tm.draft.failed", { why: reason(d.why) }) : "";
      return el("div", { className: "tm-draft" }, el("strong", { textContent: t("tm.draft.to", { name: d.name }) }), box, note ? el("p", { className: d.state === "outdated" || busy ? "pkm-muted" : "", role: d.state === "due" ? null : "status", textContent: note }) : "", about(d),
        el("div", { className: "tm-row" }, ...(d.state === "ready" || busy ? [button("tm.draft.send", "primary", b => draftDo(b, "draft.send", { id: d.id, text: typed.get(d.id) ?? d.text })),
          ...(editing ? [] : [button("tm.draft.edit", "", () => { typed.set(d.id, d.text); renderDrafts(); document.querySelector(`textarea[data-draft="${d.id}"]`)?.focus(); })])] : []),
        ...(d.state === "due" ? [button("tm.auto.hold", "primary", b => draftDo(b, "draft.hold", { id: d.id })), button("tm.auto.now", "", b => draftDo(b, "draft.send", { id: d.id, text: d.text }))] : []),
        ...(d.state === "outdated" ? [button("tm.draft.renew", "primary", b => draftDo(b, "draft.renew", { id: d.id }))] : []), ...(d.state === "due" ? [] : [button("tm.draft.drop", "", b => draftDo(b, "draft.drop", { id: d.id }))])));
    }));
  }
  /** Under a text: why, from which notes, and what it cost. */
  const about = d => { const parts = [d.said && t("tm.because", { why: d.said }), d.notes?.length && t("tm.notes.used", { list: d.notes.join("; ") }), d.tokens && tokens(d)].filter(Boolean); return parts.length ? el("p", { className: "tm-small", textContent: parts.join(" · ") }) : ""; };
  function renderSent() {
    const s = state;
    $("sentBox").hidden = !s.sent.length;
    $("sentTitle").textContent = t("tm.sent", { n: s.sent.length });
    $("sent").replaceChildren(...s.sent.map(d => el("div", { className: "tm-draft" }, el("div", { className: "tm-row" }, el("strong", { className: "tm-grow", textContent: d.name }), el("span", { className: "tm-when pkm-muted", textContent: when(d.at) })), el("p", { className: "tm-text", textContent: d.text }), about(d),
      el("p", { className: "tm-small" }, el("a", { href: d.link, target: "_blank", rel: "noreferrer", textContent: t("tm.sent.open") })))));
  }

  // ---- summaries
  const sum = (button, args) => act(button, "summarize", args), spans = new Map(), opened = new Map();
  /** From when on, and the button. */
  function sumRow(id) {
    const span = el("select", { className: "pkm-select", ariaLabel: t("tm.sum.span") }, ...["read", "today", "week", "since"].map(v => el("option", { value: v, textContent: t(`tm.sum.${v}`) })));
    const from = el("input", { className: "pkm-input", type: "date", ariaLabel: t("tm.sum.since") }), go = el("button", { className: "pkm-btn", textContent: t(id ? "tm.sum" : "tm.sum.all"), disabled: !state.canList || !!state.summing });
    from.value = new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10);
    span.value = spans.get(id) ?? "read";
    from.hidden = span.value !== "since";
    span.onchange = () => { spans.set(id, span.value); from.hidden = span.value !== "since"; };
    go.onclick = () => void sum(go, { id, span: span.value === "since" ? new Date(`${from.value}T00:00`).getTime() : span.value });
    return [go, span, from];
  }
  function renderSums() {
    const s = state, say = s.summing ? t("tm.sum.busy") : s.sumFailed ? t(`tm.sum.${s.sumFailed}`) : "";
    $("sumCard").hidden = !s.summaries.length && !say;
    $("sumState").hidden = !say;
    $("sumState").textContent = say;
    $("sums").replaceChildren(...s.summaries.map((x, i) => {
      const button = (key, run) => { const b = el("button", { className: "pkm-btn", textContent: t(key), disabled: !!s.summing }); b.onclick = () => run(b); return b; };
      const kinds = [...new Set(x.points.map(p => p.kind))], limits = [x.since && t("tm.sum.from", { date: day(x.since) }), x.cut && t("tm.sum.cut")].filter(Boolean).join(" ");
      const point = p => el("li", {}, `${p.text} `, el("a", { href: p.link, target: "_blank", rel: "noreferrer", className: "tm-small", textContent: [x.chat ? "" : p.chat, p.who || t("tm.you"), when(p.at)].filter(Boolean).join(", ") }));
      const body = x.points.length ? kinds.flatMap(k => [el("strong", { textContent: t(`tm.point.${k}`) }), el("ul", { className: "tm-points" }, ...x.points.filter(p => p.kind === k).map(point))]) : [el("p", { textContent: t("tm.sum.empty") })];
      body.push(el("p", { className: "tm-small", textContent: [t("tm.sum.count", { n: x.messages }), limits, tokens(x)].filter(Boolean).join(" · ") }));
      const older = x.chat && x.since && s.chosen.some(c => c.id === x.chat) ? [button("tm.sum.older", b => sum(b, { id: x.chat, span: x.from || x.since - 14 * 86_400_000, older: true }))] : [];
      const chatsIn = Object.keys(x.last ?? {}).filter(id => !/;|@thread\.(tacv2|skype)$/.test(id)), marks = chatsIn.length ? [button("tm.mark.read", b => mark(b, { summary: x.id, as: "read" })), button("tm.mark.unread", b => mark(b, { summary: x.id, as: "unread" }))] : [];
      if (marks.length) body.push(el("p", { className: "tm-small", textContent: t("tm.mark.hint") }));
      body.push(el("div", { className: "tm-row" }, ...marks, ...older, button("tm.forget", b => act(b, "summaries", { drop: x.id }))));
      const box = el("details", { className: "pkm-details", open: opened.has(x.id) ? opened.get(x.id) : i === 0 }, el("summary", { textContent: `${x.chat ? x.name : t("tm.sum.title")} · ${when(x.at)}` }), el("div", { className: "tm-inside tm-stack" }, ...body));
      box.ontoggle = () => opened.set(x.id, box.open);
      return box;
    }));
  }
  async function mark(button, args) {
    const restore = PKM.busy(button);
    try { const { marks, ...now } = await call("mark", args); state = timed(now); PKM.toast(marks.failed || !marks.marked ? t("tm.mark.failed") : t("tm.mark.done"), { icon: marks.failed || !marks.marked ? "error" : "check" }); } catch (error) { fail(error); } finally { restore(); render(); }
  }
  async function draftDo(button, method, args) {
    const restore = PKM.busy(button);
    document.activeElement?.blur?.();
    try {
      const { result: r, ...now } = await call(method, args);
      Object.assign(state, timed(now));
      if (r?.state === "sent") PKM.toast(t("tm.draft.sent"), { icon: "check" });
      if (method !== "draft.send" || r?.state === "sent") typed.delete(args.id);
    } catch (error) { fail(error); } finally { restore(); render(); }
  }
  let models = null, asked = false;
  function renderSettings() {
    const s = state, use = s.chosen.length > 0;
    $("settings").hidden = !use;
    if (!use) return;
    if (!models && !asked) { asked = true; void call("models").then(m => { models = m; renderSettings(); }, () => { asked = false; }); }
    const set = (id, v) => { if (document.activeElement !== $(id)) $(id).value = v; };
    if (models && document.activeElement !== $("model")) {
      $("model").replaceChildren(el("option", { value: "", textContent: models.used && !models.picked ? t("tm.model.auto", { name: models.used }) : t("tm.model.pkm") }), ...models.models.map(m => el("option", { value: m.id, textContent: m.label })));
      $("model").value = models.picked;
    }
    set("limit", s.tokens.limit);
    $("used").textContent = t(s.tokens.full ? "tm.used.full" : "tm.used", { n: s.tokens.today.toLocaleString(lang()) });
    set("quietFrom", s.quiet[0]);
    set("quietTo", s.quiet[1]);
    set("daily", s.daily);
  }

  // ---- the chosen ones: a line each, and what else can be set opens under it
  let open = "", threads = null, folders = null;
  function threadPicker(c) {
    const list = el("div", { className: "tm-pick" }), search = el("input", { className: "pkm-input", type: "search", placeholder: t("tm.threads.search"), ariaLabel: t("tm.threads.search"), value: threads.words });
    const draw = () => {
      const found = threads.list.filter(x => x.title.toLowerCase().includes(threads.words.toLowerCase())).slice(0, 60);
      list.replaceChildren(...found.map(x => {
        const id = `${c.id};messageid=${x.root}`, i = el("input", { type: "checkbox", checked: state.chosen.some(y => y.id === id) });
        i.onchange = () => void act(null, "listen", { id, mode: i.checked ? "tell" : "off" });
        return el("label", { className: "tm-check" }, i, el("span", { className: "tm-grow", textContent: x.title || "…" }), el("span", { className: "tm-when pkm-muted", textContent: when(x.at) }));
      }), ...(found.length ? [] : [el("p", { className: "tm-small", textContent: t("tm.threads.none") })]));
    };
    search.oninput = () => { threads.words = search.value; draw(); };
    draw();
    return el("div", { className: "tm-field" }, el("span", { textContent: t("tm.threads") }), search, list);
  }
  function autoFields(c, field) {
    const a = c.auto, put = v => act(null, "listen", { id: c.id, auto: v }), waits = [...new Set([30, 60, 300, 900, a.waitSec])].sort((x, y) => x - y);
    const say = el("textarea", { className: "pkm-textarea", value: a.instruction, maxLength: 600, placeholder: t("tm.auto.example") }), sign = el("input", { className: "pkm-input", value: a.sign, maxLength: 80 }), most = el("input", { className: "pkm-input tm-num", type: "number", min: "1", max: "20", value: String(a.perHour) });
    const wait = el("select", { className: "pkm-select" }, ...waits.map(n => el("option", { value: String(n), textContent: n < 60 ? t("tm.seconds", { n }) : t("tm.minutes", { n: Math.round(n / 60) }) })));
    wait.value = String(a.waitSec);
    say.onchange = () => void put({ instruction: say.value });
    sign.onchange = () => void put({ sign: sign.value });
    wait.onchange = () => void put({ waitSec: Number(wait.value) });
    most.onchange = () => void put({ perHour: Number(most.value) });
    const pick = el("div", { className: "tm-pick" }, ...(folders ?? a.folders).map(f => {
      const i = el("input", { type: "checkbox", checked: a.folders.includes(f) });
      i.onchange = () => void put({ folders: i.checked ? [...a.folders, f] : a.folders.filter(x => x !== f) });
      return el("label", { className: "tm-check" }, i, el("span", { textContent: f }));
    })), b = el("button", { className: "pkm-btn", textContent: t("tm.auto.notes.pick") });
    b.onclick = async () => { const restore = PKM.busy(b); try { folders = (await call("folders")).folders; } catch (error) { fail(error); } finally { restore(); renderChosen(true); } };
    return [field("tm.auto.instruction", say, "tm.auto.instruction.hint"), el("div", { className: "tm-row" }, field("tm.auto.wait", wait), field("tm.auto.most", most)), field("tm.auto.sign", sign, "tm.auto.sign.hint"),
      el("div", { className: "tm-field" }, el("span", { textContent: t("tm.auto.notes") }), pick, folders ? "" : el("div", {}, b), el("small", { textContent: t("tm.auto.notes.hint") }))];
  }
  function panel(c) {
    const set = args => act(null, "listen", { id: c.id, ...args });
    const check = (key, value, args, off = false) => { const i = el("input", { type: "checkbox", checked: value, disabled: off }); i.onchange = () => void set(args(i.checked)); return el("label", { className: "tm-check" }, i, el("span", { textContent: t(key) })); };
    const field = (key, control, hint) => el("label", { className: "tm-field" }, el("span", { textContent: t(key) }), control, hint ? el("small", { textContent: t(hint) }) : "");
    const out = [check("tm.mention", c.mention, v => ({ mention: v }))];
    if (c.kind !== "person") out.push(check("tm.mention.all", c.all, v => ({ all: v }), !c.mention));
    if (c.kind === "channel" && !c.thread) {
      const scope = el("select", { className: "pkm-select" }, ...["mine", "all"].map(v => el("option", { value: v, textContent: t(`tm.scope.${v}`) }))), b = el("button", { className: "pkm-btn", textContent: t("tm.threads.show") });
      scope.value = c.scope;
      scope.onchange = () => void set({ scope: scope.value });
      b.onclick = async () => { const restore = PKM.busy(b); try { threads = { id: c.id, list: (await call("threads", { id: c.id })).threads, words: "" }; } catch (error) { fail(error); } finally { restore(); renderChosen(true); } };
      out.push(field("tm.scope", scope), threads?.id === c.id ? threadPicker(c) : el("div", {}, b));
    }
    if (c.mode === "auto") out.push(...autoFields(c, field));
    out.push(el("div", { className: "tm-row" }, ...sumRow(c.id)));
    if (c.kind !== "channel") {
      const as = v => { const b = el("button", { className: "pkm-btn", textContent: t(`tm.mark.${v}`), disabled: !state.canList }); b.onclick = () => mark(b, { id: c.id, as: v }); return b; };
      out.push(el("div", { className: "tm-row" }, as("read"), as("unread")), el("p", { className: "tm-small", textContent: t("tm.mark.hint") }));
    }
    return el("div", { className: "tm-panel" }, ...out);
  }
  function renderChosen(force = false) {
    const s = state, now = document.activeElement;
    $("chosenCard").hidden = !s.chosen.length;
    // What the user types there stays.
    if (!force && $("chosen").contains(now) && /^(TEXTAREA|INPUT)$/.test(now.tagName) && now.type !== "checkbox") return;
    if (!s.chosen.some(c => c.id === open)) open = "";
    const at = now?.closest?.("#chosen > li")?.dataset.id, part = now?.dataset?.part;
    $("chosen").replaceChildren(...s.chosen.toSorted((a, b) => a.name.localeCompare(b.name)).map(c => {
      const on = open === c.id, more = el("button", { className: "pkm-btn icon", ariaLabel: t("tm.more.of", { name: name(c) }), title: t("tm.more.of", { name: name(c) }), ariaExpanded: String(on) }, icon(on ? "chevron-down" : "chevron-right"));
      more.dataset.part = "more";
      more.onclick = () => { open = on ? "" : c.id; threads = null; renderChosen(true); };
      const li = el("li", {}, line(c), modeOf(c, c.mode), more, s.unrestored.includes(c.id) ? el("p", { className: "tm-small tm-wide", textContent: t("tm.mark.lost") }) : "", on ? panel(c) : "");
      li.dataset.id = c.id;
      return li;
    }));
    if (at && part) [...$("chosen").children].find(l => l.dataset.id === at)?.querySelector(`[data-part="${part}"]`)?.focus();
    $("sumAll").replaceChildren(...sumRow(""));
  }

  function renderList() {
    const s = state;
    $("chatCard").hidden = !s.canList;
    if ($("chatCard").hidden) return;
    const chosen = new Set(s.chosen.map(c => c.id)), words = $("search").value.trim().toLowerCase(), kind = $("kind").value;
    const fits = c => (!kind || c.kind === kind) && (!words || (c.name || "").toLowerCase().includes(words));
    const rest = (chats ?? []).filter(c => !chosen.has(c.id) && fits(c)), recent = rest.filter(c => c.at > Date.now() - YEAR), shown = old ? rest : recent;
    $("list").replaceChildren(...shown.slice(0, most).map(row));
    $("more").hidden = shown.length <= most;
    $("more").textContent = t("tm.more", { n: shown.length - most });
    $("old").hidden = old || shown.length > most || rest.length === recent.length;
    $("old").textContent = t("tm.older", { n: rest.length - recent.length });
    const say = loading && !chats ? t("tm.reading") : trouble || (chats && !shown.length && $("old").hidden ? t("tm.none") : "");
    $("listState").hidden = !say;
    $("listState").textContent = say;
  }
  async function load() {
    if (loading || !state?.canList) return;
    loading = true;
    renderList();
    try { chats = (await call("chats")).chats; trouble = ""; } catch (error) { trouble = error?.message ?? String(error); } finally { loading = false; }
    renderList();
  }
  async function setMode(pick, c, before) {
    const mode = pick.value, args = { id: c.id, mode };
    if (mode === "auto") {
      if (!state.agreed && !await PKM.confirm({ title: t("tm.auto.ask"), message: t("tm.auto.ask.text"), ok: t("tm.auto.ask.ok") })) { pick.value = before; return; }
      args.confirm = true;
      if (!c.auto) args.auto = { instruction: t("tm.auto.first") };
      open = c.id;
    }
    pick.blur();
    await act(null, "listen", args);
  }

  const size = bytes => bytes ? bytes >= 1e9 ? t("tm.gb", { n: (bytes / 1e9).toFixed(1) }) : t("tm.mb", { n: Math.round(bytes / 1e6) }) : "?";
  function render() {
    if (!state) return;
    const s = state, on = s.phase !== "off", missing = s.browser === "missing";
    $("chip").textContent = t(`tm.chip.${s.phase}`);
    $("chip").className = `pkm-chip ${TONE[s.phase] ?? "idle"}`;
    $("status").textContent = missing ? t("tm.missing") : s.phase === "off" && s.denied ? t("tm.denied") : s.why === "no-window" ? t("tm.noWindow") : s.phase === "stopped" ? t("tm.is.stopped", { size: size(s.needed) }) : s.phase === "asleep" ? t("tm.is.asleep", { time: new Date(s.nextLook).toLocaleTimeString(lang(), { timeStyle: "short" }), n: s.every }) : s.phase === "on" && !s.chosen.length ? t("tm.is.on.none") : t(s.phase === "sign-in" && s.open ? "tm.is.signing-in" : `tm.is.${s.phase}`);
    $("account").hidden = !s.account || !on;
    $("account").textContent = t("tm.account", { name: s.account });
    $("connect").hidden = on || missing;
    $("reopen").hidden = s.phase !== "stopped";
    $("show").hidden = !["sign-in", "refused", "no-list"].includes(s.phase) || s.why === "no-window";
    $("show").textContent = t(s.phase === "sign-in" && !s.open ? "tm.signIn" : "tm.show");
    $("end").hidden = !on;
    $("end").textContent = t(s.phase === "asked" ? "tm.cancel" : "tm.end");
    $("buttons").hidden = missing;
    $("own").hidden = on || missing || !s.own.length;
    $("own").replaceChildren(...s.own.map(b => {
      const button = Object.assign(document.createElement("button"), { className: "pkm-btn", textContent: t("tm.own", { name: b.name }) });
      button.onclick = () => act(button, "connect", { browser: b.id });
      return button;
    }));
    $("before").hidden = on;
    $("rules").replaceChildren(t("tm.note.rules"), " ", Object.assign(document.createElement("a"), { href: LICENCE, target: "_blank", rel: "noreferrer", textContent: t("tm.note.licence") }));
    renderOwn();
    renderDrafts();
    renderSums();
    renderSent();
    renderChosen();
    renderSettings();
    const r = s.test?.result;
    $("test").hidden = !s.canWrite;
    $("testState").hidden = !r && !(s.write === "asked" && !s.ownAsking);
    $("testState").textContent = r ? r.state === "sent" ? t("tm.test.sent") : r.state === "unknown" ? t("tm.own.unknown") : t("tm.test.failed", { why: reason(r.why) }) : t("tm.is.asked");
    $("newCard").hidden = !s.heard.length;
    $("news").replaceChildren(...s.heard.map(h => el("li", {}, icon(ICON[h.kind]), el("span", { className: "tm-grow", textContent: h.kind === "person" ? h.name || h.from : t("tm.news", { name: h.from || t("tm.somebody"), chat: h.name }) }), el("span", { className: "tm-when pkm-muted", textContent: when(h.at) }))));
    renderList();
    $("checkText").textContent = `${t("tm.check.text")}${s.wait ? ` ${t("tm.check.wait", { n: s.wait })}` : ""}`;
    $("checkCard").hidden = !s.canCheck && !result;
    $("check").disabled = !s.canCheck;
    $("resultBox").hidden = !result;
    $("result").textContent = result;
    $("details").hidden = !on || s.phase === "asked";
    if (document.activeElement !== $("runs")) { $("runs").replaceChildren(...[0, 2, 5, 10, 30].map(n => el("option", { value: String(n), textContent: n ? t("tm.runs.every", { n }) : t("tm.runs.open") }))); $("runs").value = String(s.every); }
    $("runsText").textContent = s.every ? t("tm.runs.late", { n: s.every }) : "";
    $("switch").hidden = s.phase !== "on";
    const list = [s.writeSince && [t("tm.fact.write"), t("tm.fact.allowedText", { date: day(s.writeSince) })], s.allowedAt && [t("tm.fact.allowed"), t("tm.fact.allowedText", { date: day(s.allowedAt) })], s.listMs !== null && [t("tm.fact.start"), t("tm.seconds", { n: (s.listMs / 1000).toFixed(1) })], s.memory && [t("tm.fact.memory"), size(s.memory)], s.uses && [t("tm.fact.browser"), s.uses]].filter(Boolean);
    $("facts").hidden = !list.length;
    $("facts").replaceChildren(...list.map(([label, value]) => {
      const row = document.createElement("div");
      row.append(Object.assign(document.createElement("dt"), { textContent: label }), Object.assign(document.createElement("dd"), { textContent: value }));
      return row;
    }));
  }
  /** When the answers with a clock go out, by the clock of this page. */
  const timed = s => { for (const d of s.drafts) d.goes = Date.now() + (d.left ?? 0) * 1000; return s; };
  async function refresh() {
    try { state = timed(await call("state")); } catch (error) { return fail(error); }
    render();
    if (!document.hidden && !chats && !trouble) void load();
  }
  function kinds() {
    const now = $("kind").value;
    $("kind").replaceChildren(el("option", { value: "", textContent: t("tm.kind.all") }), ...KINDS.map(k => el("option", { value: k, textContent: t(`tm.kind.${k}`) })));
    $("kind").value = now;
  }
  async function act(button, method, args) {
    const restore = button ? PKM.busy(button) : () => undefined;
    try { state = timed(await call(method, args)); } catch (error) { fail(error); await refresh(); } finally { restore(); render(); }
  }
  $("search").oninput = $("kind").onchange = () => { most = PART; renderList(); };
  $("more").onclick = () => { most += PART * 2; renderList(); };
  $("old").onclick = () => { old = true; renderList(); };
  $("ownOn").onchange = () => act($("ownOn"), "own", { on: $("ownOn").checked });
  $("there").onchange = () => act($("there"), "own", { there: $("there").checked });
  $("model").onchange = async () => { try { models = await call("model", { model: $("model").value }); } catch (error) { fail(error); } $("model").blur(); renderSettings(); };
  $("runs").onchange = () => { const every = Number($("runs").value); $("runs").blur(); void act(null, "runs", { every }); };
  $("limit").onchange = async () => { try { models = await call("model", { limit: Number($("limit").value) }); } catch (error) { fail(error); } };
  $("quietFrom").onchange = $("quietTo").onchange = () => { if ($("quietFrom").value && $("quietTo").value) void act(null, "auto", { from: $("quietFrom").value, to: $("quietTo").value }); };
  $("daily").onchange = () => void act(null, "summaries", { daily: $("daily").value });
  $("stop").onclick = () => act($("stop"), "auto", { stop: !state.stopped });
  $("sentForget").onclick = () => act($("sentForget"), "auto", { forget: true });
  setInterval(() => { if (!document.hidden && state?.drafts.some(d => d.state === "due")) renderDrafts(); }, 1000);
  $("test").onclick = () => act($("test"), "test");
  $("reopen").onclick = () => act($("reopen"), "reopen");
  $("forget").onclick = () => act($("forget"), "forget");
  $("connect").onclick = () => act($("connect"), "connect");
  $("end").onclick = () => { result = trouble = ""; chats = null; void act($("end"), "disconnect"); };
  $("show").onclick = () => act($("show"), "show");
  $("switch").onclick = () => act($("switch"), "show", { account: true });
  $("check").onclick = async () => {
    const restore = PKM.busy($("check"));
    try { result = (await call("check")).text; } catch (error) { result = ""; fail(error); } finally { restore(); render(); }
  };
  $("copy").onclick = () => PKM.copy(result, { toast: t("tm.copied") });
  addEventListener("pkm:locale", () => { kinds(); render(); });
  const looked = () => { if (!document.hidden && (state?.heard.length || state?.summaries.length)) void call("seen").catch(() => undefined); };
  PKM.events(["teams.*"], () => void refresh());
  PKM.onShow(() => { chats = null; trouble = ""; void refresh().then(looked); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) { chats = threads = null; old = false; most = PART; if (state) renderList(); } });
  kinds();
  void refresh().then(looked);
})();
