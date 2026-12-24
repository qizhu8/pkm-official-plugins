// BrowserChrome.viewport — the page of a remote (CDP) browser tab in a view, shared by pkm.browser and Real Browser.
// One persistent <canvas>: frames are decoded off the DOM (createImageBitmap) and only their pixels are swapped in
// (no element is created or changed per frame). The canvas fills its host (ResizeObserver) at the device pixel ratio;
// the page is drawn "contain" (top-aligned, never above 1.5×) and pointer coordinates are mapped back through that
// rectangle into the page's CSS pixels.
// Input (when interactive): mouse (move coalesced per animation frame with `buttons` for drags, down/up with
// clickCount, wheel), keys through a hidden textarea that holds the focus (so IME, dead keys and paste work: IME text
// arrives as one `text` event at compositionend, shown in a small box at the pointer while composing), Ctrl/Cmd+C and X
// also to `onCopy`, Escape releases the focus (Shift+Escape sends Escape). Keys a capture-phase handler of an ancestor
// consumed (`defaultPrevented`: BrowserChrome.shortcuts in bc-strip.js) are not forwarded; `onShortcut(combo, e)`
// returning true consumes one too.
// Events (CDP modifiers: Alt 1, Ctrl 2, Meta 4, Shift 8):
//   { type: "mouse", action: "move"|"down"|"up"|"wheel", x, y, button, buttons, clickCount, modifiers, dx, dy }
//   { type: "key", action: "down"|"up", key, code, keyCode, modifiers, text?, repeat? }   { type: "text", text }
(() => {
  const BUTTONS = ["left", "middle", "right"];
  const modifiersOf = e => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
  const MOD_ONLY = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock", "OS"]);

  /** A shortcut name for a key event ("Ctrl+Shift+T", "Alt+ArrowLeft", "F5"), Cmd counting as Ctrl. */
  function comboOf(e) {
    const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
    return [(e.ctrlKey || e.metaKey) && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", key].filter(Boolean).join("+");
  }

  function viewport(host, opts = {}) {
    host.classList.add("bc-viewport");
    const canvas = document.createElement("canvas");
    canvas.className = "bc-canvas";
    canvas.setAttribute("role", "application");
    if (opts.label) canvas.setAttribute("aria-label", opts.label);
    const ime = document.createElement("textarea");
    ime.className = "bc-ime";
    ime.setAttribute("aria-hidden", "true");
    ime.autocomplete = "off";
    ime.spellcheck = false;
    ime.tabIndex = -1;
    host.append(canvas, ime);
    const g = canvas.getContext("2d", { alpha: true });

    let interactive = false, bitmap = null, display = { width: 1280, height: 800 }, rect = { x: 0, y: 0, w: 0, h: 0, scale: 1 };
    let css = { width: 0, height: 0 }, dpr = window.devicePixelRatio || 1, decoding = 0, drawn = 0, resizeTimer = 0, composing = false;

    function layout() {
      const scale = Math.min(css.width / display.width, css.height / display.height, 1.5) || 1;
      const w = display.width * scale, h = display.height * scale;
      rect = { x: Math.max(0, (css.width - w) / 2), y: 0, w, h, scale };
    }
    function paint() {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, canvas.width, canvas.height);
      if (!bitmap) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = "high";
      g.drawImage(bitmap, rect.x, rect.y, rect.w, rect.h);
    }
    function measure() {
      const box = host.getBoundingClientRect();
      const next = { width: Math.max(1, Math.floor(box.width)), height: Math.max(1, Math.floor(box.height)) };
      const ratio = window.devicePixelRatio || 1;
      if (next.width === css.width && next.height === css.height && ratio === dpr) return;
      css = next; dpr = ratio;
      canvas.width = Math.round(css.width * dpr);
      canvas.height = Math.round(css.height * dpr);
      layout(); paint();
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => opts.onResize?.({ width: css.width, height: css.height, dpr }), 150);
    }
    new ResizeObserver(measure).observe(host);
    matchMedia(`(resolution: ${dpr}dppx)`).addEventListener?.("change", measure);

    /** A frame: a Blob, an ImageBitmap or base64 JPEG/PNG data (`{ data, mime }`); `size` = the page's CSS size. */
    async function setFrame(source, size) {
      const ticket = ++decoding;
      let next;
      try {
        if (source instanceof ImageBitmap) next = source;
        else if (source instanceof Blob) next = await createImageBitmap(source);
        else {
          const bin = atob(source.data), bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          next = await createImageBitmap(new Blob([bytes], { type: source.mime || "image/jpeg" }));
        }
      } catch { return false; }
      if (ticket !== decoding) { next.close?.(); return false; }
      requestAnimationFrame(() => {
        if (ticket !== decoding) { next.close?.(); return; }
        const old = bitmap;
        bitmap = next;
        if (size?.width && size?.height && (size.width !== display.width || size.height !== display.height)) {
          display = { width: size.width, height: size.height };
          layout();
        }
        // The size of the picture on screen (also when the first frame already had the default size).
        canvas.dataset.size = `${display.width}x${display.height}`;
        paint();
        old?.close?.();
        canvas.dataset.frames = String(++drawn);
      });
      return true;
    }

    const toPage = e => {
      const box = canvas.getBoundingClientRect();
      const x = (e.clientX - box.left - rect.x) / rect.scale, y = (e.clientY - box.top - rect.y) / rect.scale;
      return { x: Math.round(Math.max(0, Math.min(display.width - 1, x))), y: Math.round(Math.max(0, Math.min(display.height - 1, y))),
        inside: x >= 0 && y >= 0 && x < display.width && y < display.height };
    };
    const emit = events => { if (interactive && events.length) opts.onInput?.(events); };

    // Moves and wheel turns are coalesced to one event per animation frame.
    let pendingMove = null, wheel = null, scheduled = false;
    const flush = () => {
      scheduled = false;
      const out = [];
      if (pendingMove) out.push(pendingMove);
      if (wheel) out.push(wheel);
      pendingMove = wheel = null;
      emit(out);
    };
    const later = () => { if (!scheduled) { scheduled = true; requestAnimationFrame(flush); } };
    const flushNow = () => { if (pendingMove || wheel) flush(); };

    // Mouse events (not pointer events): their `detail` is the click count a double click needs. While a button is held
    // the window follows the mouse, so a drag that leaves the picture still ends in the page.
    let held = false;
    const move = e => {
      const p = toPage(e);
      if (!p.inside && !e.buttons) return;
      pendingMove = { type: "mouse", action: "move", x: p.x, y: p.y, button: e.buttons & 1 ? "left" : e.buttons & 4 ? "middle" : e.buttons & 2 ? "right" : "none", buttons: e.buttons, modifiers: modifiersOf(e) };
      later();
    };
    const up = e => {
      window.removeEventListener("mousemove", move, true);
      window.removeEventListener("mouseup", up, true);
      held = false;
      if (!interactive) return;
      const p = toPage(e);
      flushNow();
      emit([{ type: "mouse", action: "up", x: p.x, y: p.y, button: BUTTONS[e.button] ?? "left", buttons: e.buttons, clickCount: Math.max(1, e.detail || 1), modifiers: modifiersOf(e) }]);
    };
    canvas.addEventListener("mousedown", e => {
      if (!interactive) return;
      const p = toPage(e);
      if (!p.inside) return;
      e.preventDefault();
      placeIme(e);
      ime.focus({ preventScroll: true });
      flushNow();
      emit([{ type: "mouse", action: "down", x: p.x, y: p.y, button: BUTTONS[e.button] ?? "left", buttons: e.buttons, clickCount: Math.max(1, e.detail || 1), modifiers: modifiersOf(e) }]);
      if (!held) { held = true; window.addEventListener("mousemove", move, true); window.addEventListener("mouseup", up, true); }
    });
    canvas.addEventListener("mousemove", e => { if (interactive && !held) move(e); });
    canvas.addEventListener("wheel", e => {
      if (!interactive) return;
      e.preventDefault();
      const p = toPage(e), unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? css.height : 1;
      wheel = { type: "mouse", action: "wheel", x: p.x, y: p.y, dx: (wheel?.dx ?? 0) + e.deltaX * unit, dy: (wheel?.dy ?? 0) + e.deltaY * unit, modifiers: modifiersOf(e) };
      later();
    }, { passive: false });
    canvas.addEventListener("contextmenu", e => { if (interactive) e.preventDefault(); });
    canvas.addEventListener("dblclick", e => { if (interactive) e.preventDefault(); });

    // The hidden field sits where the user clicked, so an IME shows its candidates there.
    function placeIme(e) {
      const box = host.getBoundingClientRect();
      ime.style.insetInlineStart = "auto";
      ime.style.left = `${Math.max(0, Math.min(box.width - 40, e.clientX - box.left))}px`;
      ime.style.top = `${Math.max(0, Math.min(box.height - 24, e.clientY - box.top))}px`;
    }

    ime.addEventListener("keydown", e => {
      if (!interactive || e.defaultPrevented) return;
      if (composing || e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape" && !e.shiftKey) { e.preventDefault(); release(); return; }
      if (MOD_ONLY.has(e.key)) {
        emit([{ type: "key", action: "down", key: e.key, code: e.code, keyCode: e.keyCode, modifiers: modifiersOf(e) }]);
        return;
      }
      const combo = comboOf(e);
      if (opts.onShortcut?.(combo, e)) { e.preventDefault(); e.stopPropagation(); return; }
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && !e.altKey && (e.key === "v" || e.key === "V")) return;   // the paste event brings the text
      if (ctrl && !e.altKey && /^[cCxX]$/.test(e.key)) opts.onCopy?.(/x/i.test(e.key));
      if (e.key === "Dead") return;   // the composed character comes as input
      e.preventDefault();
      e.stopPropagation();
      flushNow();
      const text = e.key === "Enter" ? "\r" : e.key.length === 1 && !ctrl ? e.key : undefined;
      const key = e.key === "Escape" ? "Escape" : e.key;
      emit([{ type: "key", action: "down", key, code: e.code, keyCode: e.keyCode, modifiers: modifiersOf(e), ...(text ? { text } : {}), ...(e.repeat ? { repeat: true } : {}) }]);
    });
    ime.addEventListener("keyup", e => {
      if (!interactive || e.defaultPrevented || composing || e.isComposing || e.keyCode === 229 || e.key === "Dead") return;
      if (e.key === "Escape" && !e.shiftKey) return;
      emit([{ type: "key", action: "up", key: e.key, code: e.code, keyCode: e.keyCode, modifiers: modifiersOf(e) }]);
    });
    ime.addEventListener("compositionstart", () => { composing = true; host.classList.add("bc-composing"); });
    ime.addEventListener("compositionend", e => {
      composing = false;
      host.classList.remove("bc-composing");
      if (e.data) emit([{ type: "text", text: e.data }]);
      ime.value = "";
    });
    ime.addEventListener("input", e => {
      if (composing || e.isComposing) return;
      if (ime.value) emit([{ type: "text", text: ime.value }]);
      ime.value = "";
    });
    ime.addEventListener("paste", e => {
      if (!interactive) return;
      e.preventDefault();
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (text) emit([{ type: "text", text }]);
    });
    ime.addEventListener("focus", () => { host.classList.add("bc-focused"); opts.onFocusChange?.(true); });
    ime.addEventListener("blur", () => { host.classList.remove("bc-focused"); opts.onFocusChange?.(false); });

    function release() {
      ime.blur();
      canvas.focus({ preventScroll: true });
    }
    canvas.tabIndex = 0;
    canvas.addEventListener("keydown", e => {
      // Focus on the canvas (Tab, or after Escape): Enter or a click gives the keys to the page again.
      if (interactive && e.key === "Enter") { e.preventDefault(); ime.focus({ preventScroll: true }); }
    });

    measure();
    return {
      canvas,
      setFrame,
      setCursor(cursor) { canvas.style.cursor = interactive ? (cursor || "default") : ""; },
      setInteractive(on) {
        interactive = !!on;
        host.classList.toggle("bc-interactive", interactive);
        if (!interactive) { if (document.activeElement === ime) release(); canvas.style.cursor = ""; }
      },
      focus() { if (interactive) ime.focus({ preventScroll: true }); else canvas.focus({ preventScroll: true }); },
      release,
      clear() { decoding++; bitmap?.close?.(); bitmap = null; paint(); },
      hasFocus: () => document.activeElement === ime,
      size: () => ({ ...css, dpr }),
      display: () => ({ ...display }),
      frames: () => drawn,
    };
  }

  window.BrowserChrome = Object.assign(window.BrowserChrome || {}, { viewport, comboOf });
})();
