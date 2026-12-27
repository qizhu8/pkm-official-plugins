// Settings › Teams. Everything goes to the view's own plugin (`pkm.teams`), which decides; this page only shows it.
(() => {
  const $ = id => document.getElementById(id);
  const t = (key, vars) => PKM.t(key, vars);
  const call = (method, args = {}) => PKM.capability("pkm.teams", method, args);
  const fail = error => PKM.toast(error?.message ?? String(error), { icon: "error" });
  const seconds = ms => t("tm.seconds", { n: (ms / 1000).toFixed(ms < 9950 ? 1 : 0) });
  let state = null;

  const WINDOW = { ok: "ok", "": "starting", waking: "starting", changed: "starting", "not-open": "not-open", "no-teams": "no-teams", different: "different", failed: "failed" };
  function statusText(s) {
    if (s.asking) return t("tm.asking");
    if (s.on) return t(`tm.window.${WINDOW[s.window] ?? "failed"}`);
    if (!s.possible) return t(`tm.need.${s.access}`);
    return s.off ? t(`tm.off.${s.off}`, { name: s.other ?? "" }) : t("tm.off.text");
  }
  /** Why the last question was not answered in Teams, and what to do. Only while it matters. */
  function blockedText(s) {
    const l = s.last;
    if (!s.on || !l) return "";
    const why = l.end === "phone" ? l.why : l.end;
    const text = { "in-use": "in-use", dropped: "in-use", draft: "draft", leftover: "leftover", twice: "leftover", "text-differs": "leftover", unconfirmed: "unconfirmed", pending: "pending", lost: "lost", "cannot-leave": "cannot-leave" }[why] ?? (l.end === "sent" ? null : "not-written");
    if (!text && !l.left) return "";
    // Somebody was there: that is no problem when the phone got it.
    if (l.end === "phone" && text === "in-use") return "";
    return [t(`tm.blocked.${text ?? "leftover"}`), l.left && text !== "leftover" ? t("tm.blocked.leftover") : "", l.end === "phone" ? t("tm.blocked.phone") : l.phone === "asks" ? t("tm.blocked.phoneAsks") : ""].filter(Boolean).join(" ");
  }
  function facts(s) {
    const l = s.last, c = s.cost, out = [];
    if (l) {
      const end = l.end === "sent" ? "sent" : l.end === "phone" ? "phone" : ["pending", "unconfirmed"].includes(l.end) ? l.end : "not";
      out.push([t("tm.fact.last"), `${new Date(l.at).toLocaleString(document.documentElement.lang || undefined, { dateStyle: "medium", timeStyle: "short" })} · ${t(`tm.end.${end}`)}`]);
      if (l.totalMs && end !== "not") out.push([t("tm.fact.total"), seconds(l.totalMs)]);
      if (l.seenMs !== undefined) out.push([t("tm.fact.seen"), seconds(Math.max(0, l.seenMs))]);
      const wrote = l.times?.delivered ?? l.times?.shown;
      if (wrote) out.push([t("tm.fact.wrote"), seconds(wrote)]);
    }
    if (c?.reads) out.push([t("tm.fact.reads"), t("tm.fact.readsText", { n: c.reads, ms: Math.round(c.readMs / c.reads), cpu: (c.cpuMs / 1000).toFixed(1) })]);
    return out;
  }
  const LICENCE = "https://www.microsoft.com/licensing/guidance/Microsoft-365-Unattended-License";
  const SHORT = ["chat", "computer", "rules"];
  function notes(id, names) {
    $(id).replaceChildren(...names.map(name => {
      const li = document.createElement("li");
      li.append(t(`tm.note.${name}`));
      if (name === "rules") li.append(" ", Object.assign(document.createElement("a"), { href: LICENCE, target: "_blank", rel: "noreferrer", textContent: t("tm.note.licence") }));
      return li;
    }));
  }
  function render() {
    if (!state) return;
    const s = state, trouble = s.on && ["different", "failed"].includes(WINDOW[s.window]), waits = s.on && ["not-open", "no-teams"].includes(s.window);
    const [chip, tone] = s.asking ? ["asking", "warn"] : !s.on ? ["off", "idle"] : trouble ? ["problem", "err"] : waits ? ["waits", "warn"] : ["on", "ok"];
    $("chip").textContent = t(`tm.chip.${chip}`);
    $("chip").className = `pkm-chip ${tone}`;
    $("status").textContent = statusText(s);
    const blocked = blockedText(s);
    $("blocked").textContent = blocked;
    $("blocked").hidden = !blocked;
    $("try").hidden = !(s.on && s.window === "ok" && !s.last);
    $("on").hidden = s.on || s.asking || !s.possible;
    $("off").hidden = !s.on && !s.asking;
    $("buttons").hidden = $("on").hidden && $("off").hidden;
    $("old").hidden = !s.oldFolder;
    $("oldText").textContent = t("tm.old", { folder: s.oldFolder ?? "" });
    const more = ["front", s.phone ? "phone" : "noPhone", "stored", "update"];
    $("intro").hidden = s.on;
    // Before turning on: what to know. Afterwards it is in the details.
    $("before").hidden = s.on || s.access === "windows-only";
    notes("short", SHORT);
    notes("more", more);
    notes("all", [...SHORT, ...more]);
    const list = facts(s);
    $("details").hidden = !s.on;
    $("facts").hidden = !list.length;
    $("facts").replaceChildren(...list.map(([label, value]) => {
      const row = document.createElement("div");
      row.append(Object.assign(document.createElement("dt"), { textContent: label }), Object.assign(document.createElement("dd"), { textContent: value }));
      return row;
    }));
  }
  async function refresh() { try { state = await call("state"); } catch (error) { return fail(error); } render(); }
  async function act(button, method, args) {
    const restore = PKM.busy(button);
    try { state = await call(method, args); } catch (error) { fail(error); await refresh(); } finally { restore(); render(); }
  }
  $("on").onclick = () => act($("on"), "turn", { on: true });
  $("off").onclick = () => act($("off"), "turn", { on: false });
  $("oldDone").onclick = () => act($("oldDone"), "old.done");
  addEventListener("pkm:locale", render);
  PKM.events(["teams.*"], () => void refresh());
  PKM.onShow(() => void refresh());
  void refresh();
})();
