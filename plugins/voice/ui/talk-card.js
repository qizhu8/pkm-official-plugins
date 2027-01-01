// Whom to call, and the button: used by Talk, and by Settings › Voice where PKM does not list Talk. The call itself is a page in
// the user's browser (call.html): only there is a microphone.
window.TalkCard = (box, on = () => {}) => {
  const t = (key, vars) => PKM.t(key, vars), call = (method, args = {}) => PKM.capability("pkm.voice", method, args);
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  const option = (value, text) => el("option", { value, textContent: text });
  const whoText = el("span"), who = el("select", { id: "who", className: "pkm-select" }), memberText = el("span"), member = el("select", { id: "member", className: "pkm-select" }), memberRow = el("label", { id: "memberRow", hidden: true }, memberText, member);
  const openText = el("span"), open = el("button", { id: "open", className: "pkm-btn primary" }, el("span", { className: "codicon codicon-call-outgoing", ariaHidden: "true" }), openText), opened = el("span", { id: "opened", className: "pkm-muted", role: "status" });
  const link = el("span", { id: "link", className: "vm-text pkm-muted" }), copy = el("button", { id: "copy", className: "pkm-btn" }), linkRow = el("div", { id: "linkRow", className: "vm-do", hidden: true }, link, copy);
  box.append(el("div", { className: "pkm-form-row" }, el("label", {}, whoText, who), memberRow), el("div", { className: "vm-do" }, open, opened), linkRow);
  let list = null, wanted = "", url = "";

  function fill() {
    whoText.textContent = t("tk.who"); memberText.textContent = t("tk.member"); openText.textContent = t("tk.open"); copy.textContent = t("tk.copy");
    const before = wanted || who.value, group = (label, items) => items.length ? [Object.assign(el("optgroup", {}, ...items), { label })] : [];
    who.replaceChildren(...(list?.manager ? [option("manager:", t("tk.manager"))] : []), option("chat:", t("tk.new")), ...group(t("tk.chats"), (list?.chats ?? []).map(c => option(`chat:${c.id}`, c.title || c.id))), ...group(t("tk.rooms"), (list?.rooms ?? []).map(r => option(`room:${r.id}`, r.name))));
    if ([...who.options].some(o => o.value === before) && (before !== "chat:" || chosen)) { who.value = before; wanted = ""; }
    members();
  }
  let chosen = false;
  function members() {
    const room = list?.rooms.find(r => `room:${r.id}` === who.value), before = member.value;
    member.replaceChildren(...(room?.members ?? []).map(m => option(m.name, m.name)));
    const first = room?.members.find(m => m.name === before) ?? room?.members.find(m => m.agent) ?? room?.members[0];
    if (first) member.value = first.name;
    memberRow.hidden = !room?.members.length;
    on(list);
  }
  who.onchange = () => { chosen = true; members(); };
  open.onclick = async () => {
    const [kind, ...rest] = who.value.split(":"), id = rest.join(":"), restore = PKM.busy(open);
    opened.textContent = ""; linkRow.hidden = true;
    try {
      const target = { kind, ...(id ? { id } : {}), ...(kind === "room" && member.value ? { member: member.value } : {}) };
      let page = await VoiceModels.browse("call.open", { target });
      if (page.ask) {
        if (!await PKM.confirm({ title: t("tk.unasked.title"), message: t("tk.unasked.text", { name: page.name }), ok: t("tk.unasked.ok"), cancel: t("vo.cancel") })) return;
        page = await VoiceModels.browse("call.open", { target, askFirst: true });
      }
      url = page.url;
      opened.textContent = t(page.opened ? "tk.opened" : "tk.copyIt");
      linkRow.hidden = page.opened;
      link.textContent = url;
      if (page.opened) void arrival(url);
    } catch (error) { VoiceModels.oops(error); } finally { restore(); }
  };
  // From a remote window the way to this page can be dead, and the browser only shows an empty one: PKM knows that nobody came.
  async function arrival(mine) {
    for (let i = 0, told = false; i < 20; i++) {
      await new Promise(done => setTimeout(done, i ? 3000 : 6000));
      const state = await call("call.state").catch(() => null);
      if (url !== mine || !state) return;
      if (!state.unreached) { if (told) opened.textContent = t("tk.opened"); return; }
      if (!told) { told = true; opened.textContent = t("tk.unreached"); }
    }
  }
  copy.onclick = () => PKM.copy(url);
  addEventListener("pkm:locale", fill);
  fill();
  return { async load() { try { list = await call("call.partners"); } catch { list = { chats: [], rooms: [] }; } fill(); }, want(surface) { wanted = surface; chosen ||= !!surface; fill(); } };
};
