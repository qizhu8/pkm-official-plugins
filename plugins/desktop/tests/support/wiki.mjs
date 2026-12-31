// Wikipedia and Commons as they answered for "Liberty leads people"; the picture itself is made up (hills.mjs).
import { landscape } from "./hills.mjs";

export const pic = landscape(3);
const COMMONS = "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a7/";
/** As Wikipedia and Commons answered for his words on 2026-12-31, shortened; `asked`: every address that was called. */
export function wiki({ licence = "Public domain", down = false, none = false, file = `${COMMONS}Liberty.jpg/1280px-Liberty.jpg?utm_source=commons.wikimedia.org` } = {}) {
  const asked = [];
  return { asked, get: async url => {
    asked.push(String(url));
    if (down) throw new Error("no network");
    const u = new URL(url), json = v => ({ ok: true, json: async () => v });
    if (u.host.endsWith("wikipedia.org")) return json(none ? { batchcomplete: true } : { query: { pages: [{ title: "Statue of Liberty", index: 2, pageimage: "Statue.jpg" }, { title: "On Liberty (sign)", index: 3, pageimage: "Sign.svg" }, { title: "Liberty Leading the People", index: 1, pageimage: "La_Liberté.jpg" }] } });
    if (u.host === "commons.wikimedia.org") return json({ query: { pages: [{ title: "File:Statue.jpg", imageinfo: [{ mime: "image/jpeg", width: 900, height: 1200, thumburl: `${COMMONS}Statue.jpg/900px-Statue.jpg`, descriptionurl: "https://commons.wikimedia.org/wiki/File:Statue.jpg", extmetadata: { LicenseShortName: { value: "CC0" }, Artist: { value: "<a href='x'>Elcobbola</a>" } } }] },
      { title: "File:La Liberté.jpg", imageinfo: [{ mime: "image/jpeg", width: 10128, height: 8000, thumburl: file, thumbwidth: 1280, thumbheight: 1011, descriptionurl: "https://commons.wikimedia.org/wiki/File:La_Libert%C3%A9.jpg", extmetadata: { LicenseShortName: { value: licence }, Artist: { value: "<b>Eugène Delacroix</b> <span>Eugène Delacroix</span>" } } }] }] } });
    return { ok: true, arrayBuffer: async () => pic.png.buffer.slice(pic.png.byteOffset, pic.png.byteOffset + pic.png.length) };
  } };
}
