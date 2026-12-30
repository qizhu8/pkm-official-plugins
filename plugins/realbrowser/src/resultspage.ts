/**
 * What `web_search` and `read_pages` read in a page: search results by the structure every engine shares (a linked heading, the
 * address, some words), what stands in the way (a check, a consent page), and the facts a page states about itself. Each function
 * runs in the page, in a world of its own, and is self-contained. Nothing here clicks or answers anything.
 */
export type Kind = "result" | "ad" | "shop" | "video" | "answer";
export interface Found { title: string; href: string; shown: string; snippet: string; kind: Kind; price?: string }
export interface Results { found: Found[]; how: "structure" | "links"; nothing: boolean; arriving: boolean }

export function readResults(max: number): Results {
  const flat = (t: string | null | undefined) => (t ?? "").replace(/\s+/g, " ").trim(), shown = (e: Element) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
  const words = (e: Element) => flat((e as HTMLElement).innerText), OUT = "header, nav, footer, form, [role=navigation], [role=search], [role=banner], [role=contentinfo], [role=dialog], [aria-modal=true]";
  const outer = (a: HTMLAnchorElement) => { if (!/^https?:$/.test(a.protocol)) return false; return a.hostname !== location.hostname || /^\/(url|aclk|aclick|ck\/a|l\/|y\.js)/.test(a.pathname); };
  const AD = /^(ad|ads|advert(isement)?|sponsored|promoted|anzeigen?|gesponsert|werbung|annonces?|sponsoris[ée]e?s?|commandit[ée]|patrocinad[oa]s?|anuncios?|sponsorizzat[oi]|annunci?o?|реклама|広告|スポンサー|광고|스폰서|广告|廣告|赞助|贊助|推广|إعلان|إعلانات|ممول)( ?[·:•])?$/i;
  const PRICE = /(?:[$€£¥￥₩₹]|US\$|CN¥|EUR|USD|GBP|CHF)\s?\d[\d.,' ]*|\d[\d.,' ]*\s?(?:€|£|¥|元|円|원|EUR|USD|GBP|CHF|kr|zł)/;
  /** "$ 219 . 99", as some pages put it together from pieces. */
  const price = (t: string) => flat(t).replace(/^([$€£¥￥₩₹]) /, "$1").replace(/(\d) ?([.,]) ?(?=\d)/g, "$1$2");
  const small = (e: Element) => [...e.querySelectorAll("span, div, b, em, label, strong, p, h1, h2, h3")].some(x => { const t = x.childElementCount > 2 ? "" : flat(x.textContent); return t.length > 1 && t.length < 24 && AD.test(t); });
  const isAd = (block: Element, a: HTMLAnchorElement) => /^\/(aclk|aclick|y\.js)/.test(a.pathname) || /googleadservices|doubleclick/.test(a.hostname) || !!block.closest("[data-text-ad], [data-testid=ad], [data-layout=ad], #tads, #tadsb, #bottomads, .b_ad, .b_adTop, .b_adBottom") || small(block)
    || (() => { for (let p = block.parentElement, n = 0; p && p !== document.body && n < 5; p = p.parentElement, n++) { if (AD.test(flat(p.getAttribute("aria-label")).slice(0, 23)) || /^(ads|sponsored|gesponserte|werbe)/i.test(flat(p.getAttribute("aria-label")))) return true; const h = p.querySelector(":scope > h1, :scope > h2, :scope > h3, :scope > :first-child > h2"); if (h && AD.test(flat(h.textContent))) return true; } return false; })();
  const link = (h: Element) => (h.querySelector("a[href]") ?? h.closest("a[href]")) as HTMLAnchorElement | null;
  const heads = [...document.querySelectorAll("h2, h3, [role=heading]")].filter(h => { const a = link(h); return a && outer(a) && shown(h) && words(h) && !h.closest(OUT); });
  const many = (e: Element) => heads.reduce((n, h) => n + (e.contains(h) ? 1 : 0), 0);
  const blockOf = (h: Element) => { let b: Element = link(h)!.contains(h) ? link(h)! : h; for (let p = b.parentElement, n = 0; p && n < 10 && !/^(BODY|MAIN|OL|UL)$/.test(p.tagName) && p.getAttribute("role") !== "main" && many(p) === 1; p = p.parentElement, n++) { b = p; if (/^(LI|ARTICLE)$/.test(p.tagName)) break; } return b; };
  /** The longest piece of text in a block that is not its title or address. */
  const snippetOf = (b: Element, title: string, address: string) => {
    let best = "";
    for (const e of [b, ...b.querySelectorAll("*")]) {
      if ([...e.children].some(c => !/^(inline|contents|none)/.test(getComputedStyle(c).display)) || !shown(e) || e.closest("cite, h2, h3, button, [role=heading]")) continue;
      const t = words(e);
      if (t.length > best.length && t !== title && t !== address && !title.includes(t) && !/^https?:\/\/\S+$|^[›»]|^\S+ [›»] /.test(t)) best = t;
    }
    return best.slice(0, 600);
  };
  const addressOf = (b: Element) => flat(b.querySelector("cite")?.textContent) || [...b.querySelectorAll("span, div, a")].map(e => e.childElementCount > 1 ? "" : flat(e.textContent)).find(t => /^(https?:\/\/)?([\w-]+\.)+[a-z]{2,}(\s*[›»/].*)?$/i.test(t)) || "";
  const arriving = document.readyState === "loading", found: Found[] = [], seen = new Set<string>();
  // Ads have a number of their own: a row of them never takes the place of the results.
  const full = (kind: Kind) => found.filter(f => (f.kind === "ad") === (kind === "ad")).length >= (kind === "ad" ? 8 : max * 2);
  for (const h of heads) {
    const a = link(h)!, b = blockOf(h), title = words(h), key = `${a.href} ${title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const shownAddress = addressOf(b), ad = isAd(b, a), video = /(^|\.)(youtube\.com|youtu\.be|vimeo\.com|dailymotion\.com|bilibili\.com|tiktok\.com)$/.test(a.hostname) || [...b.querySelectorAll("span, div")].some(e => !e.childElementCount && /^\d{1,2}:\d{2}(:\d{2})?$/.test(flat(e.textContent)));
    const kind = ad ? "ad" : video ? "video" : "result", cost = ad ? PRICE.exec(words(b).replace(title, ""))?.[0] : undefined;
    if (!full(kind)) found.push({ title, href: a.href, shown: shownAddress, snippet: snippetOf(b, title, shownAddress), kind, ...(cost ? { price: price(cost) } : {}) });
  }
  const own = [...document.querySelectorAll('#b_topw .answer_container, .b_ans .b_focusTextLarge, .b_ans .b_focusTextMedium, .b_ans.b_top .rwrl, [data-testid="zci"], [data-testid="about"], .module--about, .zci, .xpdopen, .kno-rdesc, [data-attrid="wa:/description"], [data-answer]')].find(e => shown(e) && words(e).length > 1 && !(e.matches(".answer_container") && heads.some(h => e.contains(h))));
  // Goods: cards with a price and one link, several beside each other.
  const cards = [...document.querySelectorAll("a[href]")].filter(x => { const a = x as HTMLAnchorElement; return outer(a) && shown(a) && !a.closest(OUT) && !own?.contains(a) && !heads.some(h => h.contains(a) || a.contains(h) || a.closest("li, article")?.contains(h)); }).flatMap(x => {
    let c: Element = x;
    for (let p = x.parentElement, n = 0; p && n < 6 && !PRICE.test(words(c)); p = p.parentElement, n++) c = p;
    const cost = PRICE.exec(words(c))?.[0], links = new Set([...c.querySelectorAll("a[href]")].map(a => (a as HTMLAnchorElement).href));
    return cost && links.size <= 2 && words(c).length < 400 && !heads.some(h => c.contains(h)) ? [{ a: x as HTMLAnchorElement, c, cost }] : [];
  }).filter((x, i, l) => l.findIndex(y => y.c === x.c || y.a.href === x.a.href) === i);
  if (cards.length >= 2) for (const { a, c, cost } of cards.slice(0, max)) {
    const title = flat(a.getAttribute("aria-label")) || flat(a.getAttribute("title")) || words(a).replace(cost, "").trim() || flat(c.querySelector("img[alt]")?.getAttribute("alt"));
    const ad = isAd(c, a);
    if (title && !full(ad ? "ad" : "shop") && !seen.has(`${a.href} ${title}`)) { seen.add(`${a.href} ${title}`); found.push({ title: title.slice(0, 200), href: a.href, shown: addressOf(c), snippet: words(c).slice(0, 300), kind: ad ? "ad" : "shop", price: price(cost) }); }
  }
  // What the engine answers itself, without its buttons and the list of its sources.
  const said = (e: Element) => { const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT), t: string[] = []; for (let n = w.nextNode(); n; n = w.nextNode()) { const p = n.parentElement!; if (shown(p) && !p.closest("button, [role=button], [role=group], [role=listitem], [role=list], script, style")) t.push(n.nodeValue!); } return flat(t.join(" ")).replace(/ ([.,;:!?)])/g, "$1") || words(e); };
  if (own) { const a = [...own.querySelectorAll("a[href]")].find(x => outer(x as HTMLAnchorElement)) as HTMLAnchorElement | undefined; found.unshift({ title: "", href: a?.href ?? "", shown: "", snippet: said(own).slice(0, 800), kind: "answer" }); }
  const nothing = /no results (found )?for|did not match any|there are no results|no results found|keine ergebnisse|keine treffer|aucun r[ée]sultat|no se han encontrado resultados|nessun risultato|nenhum resultado|没有找到|未找到|一致する情報は|見つかりません|검색결과가 없습니다|ничего не найдено/i.test(words(document.body).slice(0, 4000));
  if (found.some(f => f.kind !== "answer") || nothing) return { found, how: "structure", nothing: nothing && !found.length, arriving };
  // The page is built in another way: its links out, and the words around them.
  const plain = [...document.querySelectorAll("a[href]")].filter(x => outer(x as HTMLAnchorElement) && shown(x) && !x.closest(OUT) && words(x).length >= 12) as HTMLAnchorElement[];
  for (const a of plain) {
    if (found.length >= max * 2) break;
    if (seen.has(a.href)) continue;
    seen.add(a.href);
    let b: Element = a;
    for (let p = a.parentElement, n = 0; p && n < 5 && p !== document.body && plain.filter(o => p!.contains(o) && o.href !== a.href).length === 0; p = p.parentElement, n++) b = p;
    const title = words(a).slice(0, 200);
    found.push({ title, href: a.href, shown: addressOf(b), snippet: words(b).replace(title, "").trim().slice(0, 400), kind: isAd(b, a) ? "ad" : "result" });
  }
  return { found, how: "links", nothing: false, arriving };
}

/** Where to type the query. */
export function searchBox(): { x: number; y: number; width: number; height: number; value: string } | null {
  const e = [...document.querySelectorAll('input[name=q], textarea[name=q], input[type=search], [role=searchbox], input[name=query]')].find(x => { const r = x.getBoundingClientRect(); return r.width > 60 && r.height > 10 && getComputedStyle(x).visibility !== "hidden" && !(x as HTMLInputElement).disabled; }) as HTMLInputElement | undefined;
  if (!e) return null;
  e.scrollIntoView({ block: "nearest", behavior: "instant" });
  e.focus();
  e.select?.();
  const r = e.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height, value: e.value ?? "" };
}

/** What only the user can do here: a check for people, a question about consent that covers the page, a sign-in, a refusal. */
export function stopsHere(): { kind: "check" | "consent" | "login" | "blocked"; words: string } | null {
  const flat = (t: string) => t.replace(/\s+/g, " ").trim(), text = flat(document.body?.innerText ?? ""), line = (re: RegExp) => { const m = re.exec(text); return m ? flat(text.slice(Math.max(0, m.index - 20), m.index + 160)) : ""; };
  const visible = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 20 && r.height > 20 && getComputedStyle(e).visibility !== "hidden"; };
  const CHECK = /unusual traffic|not a robot|are (you )?(a )?human|verify (that )?you('re| are) (a )?human|human verification|you are not a (ro)?bot|performing security verification|one last step|solve the (challenge|captcha)|bots use duckduckgo|select all (squares|images)|complete the (following )?(challenge|security check)|checking your browser|kein roboter|bist du ein mensch|sind sie ein mensch|êtes-vous humain|确认您是真人|人机验证|机器人/i;
  const covers = (e: Element) => { const r = e.getBoundingClientRect(), w = Math.min(r.right, innerWidth) - Math.max(r.left, 0), h = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0); return w > 0 && h > 0 && w * h > innerWidth * innerHeight * .35; };
  // One that only sits in a corner, or belongs to a form further down a page that can be read, stops nobody from reading.
  const inTheWay = (e: Element) => visible(e) && !e.closest(".grecaptcha-badge") && (text.length < 800 || covers(e) || !e.closest("form"));
  if ([...document.querySelectorAll('iframe[src*="captcha"], iframe[src*="turnstile"], iframe[src*="arkose"], .g-recaptcha, .h-captcha, .cf-turnstile, #px-captcha, [data-testid="anomaly-modal"], .anomaly-modal__title, #b_captcha')].some(inTheWay) || /^\/sorry\b/.test(location.pathname) || text.length < 6000 && CHECK.test(text)) return { kind: "check", words: line(CHECK) };
  const buttons = (e: Element) => [...e.querySelectorAll("button, [role=button], input[type=submit], a")].map(b => flat((b as HTMLElement).innerText || (b as HTMLInputElement).value || "")), YES = /^(accept|agree|allow|i agree|got it|alle akzeptieren|akzeptieren|zustimmen|einverstanden|tout accepter|accepter|aceptar|accetta|aceitar|принять|同意|接受|동의)/i, ASKS = /cookie|consent|privacy|datenschutz|confidentialit|privacidad|before you continue|bevor sie|隐私|プライバシー/i;
  if (/^consent\./.test(location.hostname)) return { kind: "consent", words: text.slice(0, 160) };
  for (const e of document.querySelectorAll("[role=dialog], [aria-modal=true], dialog[open], form, div, section")) {
    if (!/^(fixed|absolute)$/.test(getComputedStyle(e).position) && !e.matches("[role=dialog], [aria-modal=true], dialog[open]") || !visible(e) || !covers(e)) continue;
    const t = flat((e as HTMLElement).innerText);
    if (t.length < 4000 && ASKS.test(t) && buttons(e).some(b => YES.test(b))) return { kind: "consent", words: t.slice(0, 160) };
  }
  if (text.length < 1500 && ASKS.test(text) && buttons(document.body).some(b => YES.test(b)) && !document.querySelector("article, main p, [itemprop]")) return { kind: "consent", words: text.slice(0, 160) };
  if (text.length < 3000 && [...document.querySelectorAll("input[type=password]")].some(visible)) return { kind: "login", words: text.slice(0, 160) };
  if (text.length < 800 && /access denied|403 forbidden|request blocked|you have been blocked|pardon our interruption|zugriff verweigert/i.test(text)) return { kind: "blocked", words: text.slice(0, 160) };
  return null;
}

/** Who looks after the door of this page, by what the page itself carries. With what its answer said (`guardSaid`). */
export function guardIn(): string[] {
  const has = (q: string) => !!document.querySelector(q), src = (...parts: string[]) => has(parts.flatMap(p => [`script[src*="${p}"]`, `iframe[src*="${p}"]`]).join()), text = (document.body?.innerText ?? "").slice(0, 3000), out: string[] = [];
  const is = (name: string, yes: boolean) => { if (yes) out.push(name); };
  is("Cloudflare", src("challenges.cloudflare.com", "/cdn-cgi/challenge-platform/") || has("#challenge-form, .cf-turnstile, #cf-error-details") || /\bCloudflare\b[^]*\bRay ID\b|\bRay ID\b[^]*\bCloudflare\b/i.test(text));
  is("DataDome", src("captcha-delivery.com", "datadome.co", "ddcaptcha"));
  is("Akamai", src("/akam/", "/_sec/cp_challenge") || has("#sec-if-cpt-container") || /access denied[^]*reference #[\da-f.]+/i.test(text) || /errors\.edgesuite\.net/.test(text));
  is("PerimeterX", src("perimeterx.net", "px-cdn.net", "px-cloud.net", "px-client.net") || has("#px-captcha"));
  is("Imperva", src("_Incapsula_Resource") || /\bincapsula incident id\b/i.test(text));
  is("AWS WAF", src("awswaf.com") || has("#awswaf-captcha, awswaf-captcha"));
  is("Arkose", src("arkoselabs.com", "funcaptcha.com"));
  is("GeeTest", src("geetest.com") || has(".geetest_panel, .geetest_holder"));
  is("hCaptcha", src("hcaptcha.com") || has(".h-captcha"));
  is("reCAPTCHA", src("google.com/recaptcha", "gstatic.com/recaptcha", "recaptcha.net") || has(".g-recaptcha, .grecaptcha-badge"));
  return out;
}
/** The same by the answer's own headers. A `server` only counts when the page was held back: half the web stands behind one. */
export function guardSaid(headers: Record<string, string>, held: boolean): string[] {
  const h = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)])), out: string[] = [], server = h.get("server") ?? "";
  if (h.has("cf-mitigated") || held && /cloudflare/i.test(server)) out.push("Cloudflare");
  if (h.has("x-datadome") || h.has("x-dd-b")) out.push("DataDome");
  if (held && /AkamaiGHost/i.test(server)) out.push("Akamai");
  if (h.has("x-iinfo")) out.push("Imperva");
  if (h.has("x-amzn-waf-action")) out.push("AWS WAF");
  return out;
}

export interface Offer { name?: string; brand?: string; price?: string; lowPrice?: string; highPrice?: string; currency?: string; availability?: string; condition?: string; seller?: string; validUntil?: string; shipping?: string; rating?: string; ratings?: string; id?: string }
export interface PageRead { url: string; title: string; language: string; text: string; cut: boolean; products: Offer[]; published?: string; modified?: string; author?: string; description?: string; /** `main`: the first one that belongs to the page's own heading. */ prices: Array<{ text: string; near: string; old?: boolean; main?: boolean }>; ready: boolean }

/** The words of the page itself, and the facts it states in its own data. */
export function readPage(max: number): PageRead {
  const flat = (t: unknown) => String(t ?? "").replace(/\s+/g, " ").trim(), one = (v: any): any => Array.isArray(v) ? v[0] : v, str = (v: any): string | undefined => { const x = one(v), s = flat(x && typeof x === "object" ? x.name ?? x["@id"] ?? x["@value"] : x); return s ? s.slice(0, 300) : undefined; };
  const shown = (e: Element) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden", meta = (...names: string[]) => { for (const n of names) { const c = flat(document.querySelector(`meta[property="${n}"], meta[name="${n}"], meta[itemprop="${n}"]`)?.getAttribute("content")); if (c) return c.slice(0, 300); } return undefined; };
  const STOCK: Record<string, string> = { instock: "in stock", instoreonly: "in the shop only", limitedavailability: "few left", onlineonly: "online only", preorder: "pre-order", presale: "pre-order", backorder: "back order", outofstock: "sold out", soldout: "sold out", discontinued: "discontinued" };
  const stock = (v: any) => { const s = str(v); return s ? STOCK[s.replace(/^.*\//, "").replace(/[\s_-]/g, "").toLowerCase()] ?? s : undefined; };
  const clean = (o: Offer) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "")) as Offer;
  const products: Offer[] = []; let article: any = null;
  const walk = (x: any, depth = 0): void => {
    if (!x || typeof x !== "object" || depth > 6 || products.length > 20) return;
    if (Array.isArray(x)) { for (const y of x.slice(0, 50)) walk(y, depth + 1); return; }
    const types = [x["@type"]].flat().map(t => String(t).replace(/^.*[/:]/, ""));
    if (types.some(t => /^(Product|ProductModel|ProductGroup|Vehicle|Book|SoftwareApplication|Offer|AggregateOffer)$/.test(t))) {
      const isOffer = types.some(t => /Offer$/.test(t)), offers = isOffer ? [x] : [x.offers].flat().flatMap((o: any) => o?.offers && !o.lowPrice && !o.price ? [o.offers].flat() : [o]).filter(Boolean), r = one(x.aggregateRating);
      const base: Offer = { name: str(x.name ?? x.itemOffered), brand: str(x.brand), id: str(x.gtin13 ?? x.gtin ?? x.sku ?? x.mpn), rating: r ? str(r.ratingValue) : undefined, ratings: r ? str(r.reviewCount ?? r.ratingCount) : undefined };
      for (const o of (offers.length ? offers : [{}]).slice(0, 10)) {
        const p = one(o.priceSpecification) ?? {}, ship = one(o.shippingDetails)?.shippingRate;
        products.push(clean({ ...base, price: str(o.price ?? p.price), lowPrice: str(o.lowPrice), highPrice: str(o.highPrice), currency: str(o.priceCurrency ?? p.priceCurrency), availability: stock(o.availability), condition: str(o.itemCondition)?.replace(/^.*\//, "").replace(/Condition$/, "").toLowerCase(), seller: str(o.seller ?? o.offeredBy), validUntil: str(o.priceValidUntil), shipping: ship ? flat(`${str(ship.value) ?? ""} ${str(ship.currency) ?? ""}`) : undefined }));
      }
      if (x.hasVariant) walk(x.hasVariant, depth + 1);
      return;
    }
    if (types.some(t => /(Article|BlogPosting|Report|WebPage)$/.test(t)) && (x.datePublished || x.dateModified)) article ??= x;
    for (const k of ["@graph", "mainEntity", "itemListElement", "item"]) if (x[k]) walk(x[k], depth + 1);
  };
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) { try { walk(JSON.parse((s.textContent ?? "").replace(/[\u0000-\u001f]+/g, " "))); } catch { /* broken data says nothing */ } }
  if (!products.length) for (const e of document.querySelectorAll('[itemtype*="schema.org/Product"]')) {
    const v = (n: string) => { const x = e.querySelector(`[itemprop="${n}"]`); return x ? flat(x.getAttribute("content") ?? x.getAttribute("href") ?? (x as HTMLElement).innerText) || undefined : undefined; };
    products.push(clean({ name: v("name"), brand: v("brand"), price: v("price"), lowPrice: v("lowPrice"), highPrice: v("highPrice"), currency: v("priceCurrency"), availability: stock(v("availability")), seller: v("seller"), rating: v("ratingValue"), ratings: v("reviewCount") ?? v("ratingCount") }));
  }
  if (!products.length && meta("product:price:amount", "og:price:amount")) products.push(clean({ name: meta("og:title"), price: meta("product:price:amount", "og:price:amount"), currency: meta("product:price:currency", "og:price:currency"), availability: stock(meta("product:availability", "og:availability")) }));
  // What a person sees: the biggest prices, so that the page's data can be compared with it.
  const PRICE = /(?:[$€£¥￥₩₹]|US\$|CN¥|EUR|USD|GBP|CHF)\s?\d[\d.,'\u00a0 ]*\d|(?:[$€£¥￥₩₹])\s?\d|\d[\d.,'\u00a0 ]*\s?(?:€|£|¥|元|円|원|EUR|USD|GBP|CHF|kr\b|zł)/;
  const seen = [...document.querySelectorAll("body *")].filter(e => { const t = e.childElementCount > 4 ? "" : flat(e.textContent); return t.length > 1 && t.length < 40 && PRICE.test(t) && shown(e) && ![...e.children].some(c => PRICE.test(flat(c.textContent))); })
    .map(e => ({ e, size: parseFloat(getComputedStyle(e).fontSize), text: flat(PRICE.exec(flat(e.textContent))![0]), old: !!e.closest("s, del, strike") || [e, e.parentElement].some(x => x && getComputedStyle(x).textDecorationLine.includes("line-through")) }))
;
  let own = null as Element | null;
  for (let p: Element | null = document.querySelector("h1"); p && p !== document.documentElement && !own; p = p.parentElement) own = seen.find(x => !x.old && p!.contains(x.e))?.e ?? null;
  const prices = seen.sort((a, b) => Number(b.e === own) - Number(a.e === own) || b.size - a.size).filter((p, i, l) => l.findIndex(q => q.text === p.text) === i).slice(0, 5)
    .map(({ e, text, old }) => { let near = ""; for (let p = e.parentElement, n = 0; p && n < 4 && near.length < text.length + 12; p = p.parentElement, n++) near = flat((p as HTMLElement).innerText).slice(0, 120); return { text, near, ...(e === own ? { main: true } : {}), ...(old ? { old } : {}) }; });
  const SKIP = /^(NAV|FOOTER|ASIDE|SCRIPT|STYLE|NOSCRIPT|TEMPLATE|SVG|FORM|IFRAME|BUTTON|SELECT|DIALOG)$/i, parts: string[] = []; let size = 0, left = 20_000;
  const read = (e: Element) => {
    if (size > max || left-- < 0 || SKIP.test(e.tagName) || e.tagName === "HEADER" && !e.closest("main, article") || /^(navigation|banner|contentinfo|complementary|dialog|search)$/.test(e.getAttribute("role") ?? "") || e.getAttribute("aria-hidden") === "true") return;
    const s = getComputedStyle(e);
    if (s.display === "none" || s.visibility === "hidden") return;
    if (e.tagName === "TR" || ![...e.children].some(c => !/^(inline|contents|none)/.test(getComputedStyle(c).display))) { const t = e.tagName === "TR" ? [...e.children].map(c => flat((c as HTMLElement).innerText)).filter(Boolean).join(" | ") : flat((e as HTMLElement).innerText); if (t) { parts.push(/^H[1-6]$/.test(e.tagName) ? `# ${t}` : t); size += t.length + 1; } return; }
    for (const n of e.childNodes) if (n.nodeType === 1) read(n as Element); else if (n.nodeType === 3) { const t = flat((n as Text).data); if (t.length > 2) { parts.push(t); size += t.length + 1; } }
  };
  const all = flat(document.body?.innerText).length, root = [...document.querySelectorAll("main, [role=main], article")].find(e => flat((e as HTMLElement).innerText).length > all * .3) ?? document.body;
  if (root) read(root);
  const text = parts.join("\n");
  return { url: location.href, title: (flat(document.title) || flat(document.querySelector("h1")?.textContent)).slice(0, 300), language: document.documentElement.lang.slice(0, 20), text: text.slice(0, max), cut: text.length > max, products: products.filter(p => Object.keys(p).length > 1 || p.name).slice(0, 12), prices,
    ...((v => v ? { published: v } : {})(str(article?.datePublished) ?? meta("article:published_time", "datePublished", "date") ?? (document.querySelector("article time[datetime], time[datetime][pubdate]")?.getAttribute("datetime") ?? undefined))),
    ...((v => v ? { modified: v } : {})(str(article?.dateModified) ?? meta("article:modified_time", "dateModified"))), ...((v => v ? { author: v } : {})(str(article?.author) ?? meta("author"))), ...((v => v ? { description: v } : {})(meta("description", "og:description"))), ready: document.readyState === "complete" };
}
