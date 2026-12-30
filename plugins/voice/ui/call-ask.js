// What PKM's manager read back and would send: the same words with Send and Do not send, and the seconds that are left. And the
// countdown before what he said goes to the manager. Only shown here; everything is decided in PKM.
window.CallAsk = (send, t) => {
  const $ = id => document.getElementById(id);
  let until = 0, goes = 0, timer = null;
  const left = at => Math.max(0, Math.ceil((at - Date.now()) / 1000));
  function tick() {
    $("askIn").textContent = until ? t("ca.ask.in", { n: left(until) }) : t("ca.ask.first");
    $("pendingIn").hidden = !goes; $("pendingIn").textContent = goes ? String(left(goes)) : "";
    if (!until && !goes) { clearInterval(timer); timer = null; } else timer ??= setInterval(tick, 200);
  }
  $("askSend").onclick = () => send({ t: "decide", send: true });
  $("askDrop").onclick = () => send({ t: "decide", send: false });
  $("done").onclick = () => send({ t: "done" });
  return {
    ask(a) {
      $("ask").hidden = !a;
      until = a?.forMs ? Date.now() + a.forMs : 0;
      if (a) $("askItems").replaceChildren(...a.items.map(i => {
        const li = document.createElement("li"), to = document.createElement("strong"), words = document.createElement("div");
        to.textContent = t(i.task ? "ca.ask.task" : "ca.ask.to", { name: i.to }); words.textContent = i.words;
        li.append(to, words);
        if (i.heard) { const heard = document.createElement("small"); heard.className = "pkm-muted"; heard.textContent = t("ca.ask.heard", { text: i.heard }); li.append(heard); }
        return li;
      }));
      tick();
    },
    /** `ms`: it goes to the manager then; without it he is still talking. */
    pending(m, joins) {
      $("pending").hidden = !m.text; $("pendingText").textContent = m.text ? t(joins ? "ca.collected" : "ca.pending", { text: m.text }) : "";
      $("done").hidden = !joins || !m.text;
      goes = joins && m.text && m.ms ? Date.now() + m.ms : 0;
      tick();
    },
  };
};
