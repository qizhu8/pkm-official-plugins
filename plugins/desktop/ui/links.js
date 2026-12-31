// Links to an attempt or to a place in the User manuals (src/links.ts), and what a link of another of his computers shows: the text of it, only to read.
const Links = (() => {
  const t = (key, vars) => PKM.t(key, vars), call = (method, args = {}) => PKM.capability("pkm.desktop", method, args), words = error => error?.message ?? String(error);
  const copy = async id => PKM.copy((await call("link.of", { id })).url, { toast: t("dc.link.copied") });
  /** For a menu. */
  const item = id => ({ label: t("dc.tree.link"), icon: "link", run: async () => { try { await copy(id); } catch (error) { PKM.toast(words(error), { icon: "error" }); } } });

  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children.filter(Boolean)); return e; };
  let shown = null;
  async function read(url, name) {
    shown?.close();
    const box = el("dialog", { className: "dc-far" }), body = el("div", { className: "dc-far-body", tabIndex: 0 }, el("p", { className: "pkm-muted", textContent: t(name ? "dc.link.reading" : "dc.tree.reading", { name }) }));
    const button = (key, does, cls = "") => { const b = el("button", { type: "button", className: `pkm-btn${cls}`, textContent: t(key) }); b.onclick = does; return b; };
    const copyIt = button("dc.learn.copy", () => PKM.copy(text), " primary"), again = button("dc.link.again", () => void load()), close = button("dc.link.close", () => box.close());
    let text = "";
    box.setAttribute("aria-label", name ? t("dc.link.on", { name }) : t("dc.link.one"));
    box.append(el("h3", { textContent: name ? t("dc.link.on", { name }) : t("dc.link.one"), dir: "auto" }), body, el("div", { className: "dc-row" }, copyIt, again, close));
    box.addEventListener("close", () => { box.remove(); if (shown === box) shown = null; });
    const load = async () => {
      copyIt.hidden = again.hidden = true;
      try { ({ text } = await call("link.read", { url })); body.replaceChildren(el("pre", { textContent: text, dir: "auto" })); copyIt.hidden = false; }
      catch (error) { body.replaceChildren(el("p", { className: "dc-bad", role: "alert", textContent: words(error) })); again.hidden = false; }
    };
    document.body.append(box); shown = box; box.showModal();
    await load();
  }
  window.addEventListener("message", event => {
    const m = event.data;
    if (event.source !== parent || m?.type !== "pkm.navigate") return;
    if (typeof m.params?.open === "string") { shown?.close(); void api.opens?.(m.params.open); }
    else if (typeof m.params?.far === "string") void read(m.params.far, String(m.params.name ?? ""));
  });
  const api = { copy, item, read, /** Set by the page: opens one of this computer. */ opens: null };
  return api;
})();
