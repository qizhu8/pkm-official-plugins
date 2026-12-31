// What a program is for, in one line under its name: "Draws pictures · draw, fill, turn". A click edits it; what stands first is tried first.
const Purpose = (() => {
  const t = (key, vars) => PKM.t(key, vars);
  /** `text`: the line there is; none: a quiet "What is it for?". */
  return { line: (app, name, text) => {
    const b = Object.assign(document.createElement("button"), { type: "button", className: `dc-purpose${text ? "" : " bare"}`, textContent: text || t("dc.purpose.none"), dir: "auto" });
    Tip.set(b, t("dc.purpose.tip"));
    b.setAttribute("aria-label", text ? `${text}. ${t("dc.purpose.edit")}` : t("dc.purpose.none"));
    b.onclick = async () => {
      const said = await PKM.prompt({ title: t("dc.purpose.ask", { name }), value: text ?? "", ok: t("dc.tree.care.keep") });
      if (!said?.trim() || said.trim() === text) return;
      try { b.textContent = (await PKM.capability("pkm.desktop", "learn.purpose", { app, line: said })).purpose ?? said; b.classList.remove("bare"); } catch (error) { PKM.toast(error?.message ?? String(error), { icon: "error" }); }
    };
    return b;
  } };
})();
