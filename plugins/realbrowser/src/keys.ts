/** Pure helpers: key mapping and navigable URLs (same rules as pkm.browser; this plugin stays self-contained). */
export interface KeyEvent { key: string; code: string; keyCode: number; text?: string }

const MODIFIERS: Record<string, number> = { ALT: 1, OPTION: 1, CTRL: 2, CONTROL: 2, META: 4, CMD: 4, COMMAND: 4, SUPER: 4, WIN: 4, SHIFT: 8 };
const NAMED: Record<string, KeyEvent> = {
  ENTER: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" }, RETURN: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
  TAB: { key: "Tab", code: "Tab", keyCode: 9 }, ESCAPE: { key: "Escape", code: "Escape", keyCode: 27 }, ESC: { key: "Escape", code: "Escape", keyCode: 27 },
  BACKSPACE: { key: "Backspace", code: "Backspace", keyCode: 8 }, DELETE: { key: "Delete", code: "Delete", keyCode: 46 },
  SPACE: { key: " ", code: "Space", keyCode: 32, text: " " }, HOME: { key: "Home", code: "Home", keyCode: 36 }, END: { key: "End", code: "End", keyCode: 35 },
  PAGEUP: { key: "PageUp", code: "PageUp", keyCode: 33 }, PAGEDOWN: { key: "PageDown", code: "PageDown", keyCode: 34 },
  UP: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 }, DOWN: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  LEFT: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 }, RIGHT: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  ARROWUP: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 }, ARROWDOWN: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  ARROWLEFT: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 }, ARROWRIGHT: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
};

/** `["CTRL", "L"]` → modifier bitmask (CDP: Alt 1, Ctrl 2, Meta 4, Shift 8) and the keys to press. */
export function parseKeys(keys: string[]): { modifiers: number; keys: KeyEvent[] } {
  let modifiers = 0;
  const out: KeyEvent[] = [];
  for (const raw of keys) {
    const name = raw.trim().toUpperCase();
    if (MODIFIERS[name] !== undefined) { modifiers |= MODIFIERS[name]; continue; }
    if (NAMED[name]) { out.push(NAMED[name]); continue; }
    if (/^F([1-9]|1[0-2])$/.test(name)) { out.push({ key: name, code: name, keyCode: 111 + Number(name.slice(1)) }); continue; }
    if (raw.length === 1) {
      const upper = raw.toUpperCase();
      const code = /[A-Z]/.test(upper) ? `Key${upper}` : /[0-9]/.test(raw) ? `Digit${raw}` : "";
      out.push({ key: raw, code, keyCode: upper.charCodeAt(0), text: raw });
      continue;
    }
    throw new Error(`unknown key ${JSON.stringify(raw)}`);
  }
  if (!out.length && modifiers) throw new Error("keypress needs a key besides modifiers");
  return { modifiers, keys: out };
}

export const isEnter = (keys: string[]) => keys.some(k => /^(enter|return)$/i.test(k.trim()));

/** Only these schemes may be navigated to by automation (never chrome://, file:, javascript:). */
export const navigable = (url: string) => /^(https?:\/\/|about:blank$)/i.test(url);
