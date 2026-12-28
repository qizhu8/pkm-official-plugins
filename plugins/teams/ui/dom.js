// Brings the page to what `next` says by changing only what is different: a node that is the same stays the same node, with its focus, caret,
// scroll position, selection and open menu. Nothing here calls focus(), blur() or scrolls.
// Children with `data-key` keep their node when the order changes; others are matched by their place and kind.
(() => {
  const EVENTS = ["onclick", "onchange", "oninput", "ontoggle", "onkeydown"];
  const same = (a, b) => a.nodeType === b.nodeType && a.nodeName === b.nodeName && (a.nodeType !== 1 || a.dataset.key === b.dataset.key && a.type === b.type);
  function sync(a, b) {
    if (a.nodeType !== 1) { if (a.data !== b.data) a.data = b.data; return; }
    for (const { name, value } of [...b.attributes]) if (name !== "open" && a.getAttribute(name) !== value) a.setAttribute(name, value);
    for (const { name } of [...a.attributes]) if (name !== "open" && !b.hasAttribute(name)) a.removeAttribute(name);
    for (const e of EVENTS) if (a[e] !== b[e]) a[e] = b[e];
    // Without children of its own given: the page cares for them itself.
    if (!b.dataset.own) patch(a, [...b.childNodes]);
    // What the user typed or is choosing stays; `held` is what was last known of it. It is put in later, when it is free again.
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(a.nodeName)) {
      const box = a.type === "checkbox", now = box ? a.checked : a.value, next = box ? b.checked : b.value;
      if (now !== next && (a.held === undefined || now === a.held) && a !== document.activeElement) { if (box) a.checked = next; else a.value = next; a.held = next; }
      else if (now === next) a.held = next;
    }
  }
  /** `next`: nodes, texts, lists of them; null, false and "" are left out. */
  function patch(host, next) {
    const want = [next].flat(9).filter(n => n !== null && n !== undefined && n !== false && n !== "").map(n => typeof n === "object" ? n : document.createTextNode(String(n)));
    const old = [...host.childNodes], used = new Set(), keyed = new Map(old.filter(n => n.dataset?.key).map(n => [n.dataset.key, n]));
    const kept = want.map(w => {
      const key = w.dataset?.key, found = key ? keyed.get(key) : old.find(o => !used.has(o) && !o.dataset?.key && same(o, w));
      if (!found || used.has(found) || !same(found, w)) { if (/^(INPUT|TEXTAREA|SELECT)$/.test(w.nodeName)) w.held = w.type === "checkbox" ? w.checked : w.value; return w; }
      used.add(found);
      sync(found, w);
      return found;
    });
    for (const o of old) if (!used.has(o)) o.remove();
    // Moves only what is out of place.
    kept.forEach((n, i) => { if (host.childNodes[i] !== n) host.insertBefore(n, host.childNodes[i] ?? null); });
  }
  window.PATCH = patch;
})();
