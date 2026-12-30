/**
 * Functions that run in a page and answer its cookie question the way the user chose once for all (consent.ts). Each is sent as its own text, so
 * everything it needs stands in it. It presses only what is a cookie dialog's own button, by the consent tool's official function or button, else by
 * its whole words; never another "Accept": terms, age, newsletter, purchase, subscription.
 */
export type Choice = "necessary" | "all";
export interface Pressed { /** The consent tool, when it is a known one. */ tool: string | null; /** The words on the button; null: its official function. */ button: string | null; /** It only opened the settings: one more look. */ more?: boolean }
export interface Look { /** A cookie dialog is there. */ seen: boolean; words: string; /** One is on its way: its tool is here, its dialog not yet. */ coming?: boolean; /** It asks for something else in the same breath: his. */ mixed?: boolean; pressed: Pressed | null }

/** In the page's own world: the official functions of consent tools. `press` false: only a look. */
export function consentTool(choice: Choice, press: boolean): Look {
  const w = window as any, out: Look = { seen: false, words: "", pressed: null }, f = (o: any, k: string) => typeof o?.[k] === "function";
  const shown = (e: Element | null | undefined): boolean => {
    if (!e) return false;
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    if (s.display === "none" || s.visibility === "hidden" || Number(s.opacity) < .05) return false;
    return r.width > 20 && r.height > 20 && r.bottom > 0 && r.top < innerHeight + 400 || [...(e.shadowRoot ?? e).children].slice(0, 40).some(shown);
  };
  const at = (q: string) => [...document.querySelectorAll(q)].find(shown), all = choice === "all";
  const tools: Array<{ name: string; here: boolean; dialog: string; done?: () => boolean; answer?: () => void }> = [
    { name: "OneTrust", here: !!w.OneTrust || !!document.getElementById("onetrust-consent-sdk"), dialog: "#onetrust-banner-sdk, #onetrust-pc-sdk", done: () => f(w.OneTrust, "IsAlertBoxClosed") && w.OneTrust.IsAlertBoxClosed(),
      ...(f(w.OneTrust, "AllowAll") && f(w.OneTrust, "RejectAll") ? { answer: () => all ? w.OneTrust.AllowAll() : w.OneTrust.RejectAll() } : {}) },
    { name: "Cookiebot", here: !!w.Cookiebot, dialog: "#CybotCookiebotDialog", done: () => !!w.Cookiebot.hasResponse, ...(f(w.Cookiebot, "submitCustomConsent") ? { answer: () => { w.Cookiebot.submitCustomConsent(all, all, all); if (f(w.Cookiebot, "hide")) w.Cookiebot.hide(); } } : {}) },
    { name: "Didomi", here: !!w.Didomi, dialog: "#didomi-host, #didomi-notice, #didomi-popup", done: () => f(w.Didomi, "shouldConsentBeCollected") && !w.Didomi.shouldConsentBeCollected(), ...(f(w.Didomi, "setUserAgreeToAll") && f(w.Didomi, "setUserDisagreeToAll") ? { answer: () => all ? w.Didomi.setUserAgreeToAll() : w.Didomi.setUserDisagreeToAll() } : {}) },
    { name: "Usercentrics", here: !!w.UC_UI || !!w.__ucCmp, dialog: "#usercentrics-root, #usercentrics-cmp-ui", ...(f(w.__ucCmp, "acceptAllConsents") && f(w.__ucCmp, "denyAllConsents") ? { answer: () => void Promise.resolve(all ? w.__ucCmp.acceptAllConsents() : w.__ucCmp.denyAllConsents()).then(() => w.__ucCmp.closeCmp?.()) }
      : f(w.UC_UI, "acceptAllConsents") && f(w.UC_UI, "denyAllConsents") ? { answer: () => void Promise.resolve(all ? w.UC_UI.acceptAllConsents() : w.UC_UI.denyAllConsents()).then(() => w.UC_UI.closeCMP?.()) } : {}) },
    { name: "Quantcast Choice", here: !!document.querySelector("#qc-cmp2-container"), dialog: "#qc-cmp2-ui" },
    { name: "Sourcepoint", here: !!w._sp_, dialog: "[id^=sp_message_container], [id^=sp_message_iframe]" },
    { name: "TrustArc", here: !!w.truste || !!document.querySelector("#consent_blackbar, #teconsent"), dialog: "#truste-consent-track, #consent_blackbar iframe, .truste_box_overlay, iframe[src*='consent-pref.trustarc.com']" },
  ];
  for (const t of tools) {
    if (!t.here) continue;
    const e = at(t.dialog);
    let done = false; try { done = !!t.done?.(); } catch { /* not ready */ }
    if (!e) { if (!done) out.coming = true; continue; }
    out.seen = true;
    out.words = ((e as HTMLElement).innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
    if (press && t.answer) try { t.answer(); out.pressed = { tool: t.name, button: null }; } catch { /* its button then */ }
    return out;
  }
  // The industry's common interface only says whether something is shown; it answers nothing.
  if (!out.coming && f(w, "__tcfapi")) try { w.__tcfapi("ping", 2, (p: any) => { if (p?.gdprApplies !== false && p?.displayStatus !== "disabled" && /^(stub|loading)$/.test(p?.cmpStatus ?? "")) out.coming = true; }); } catch { /* a broken one */ }
  return out;
}

/** In a world of its own, in every frame: the dialog itself and its button. `step` 1: the settings are open. `press` false: only a look. */
export function consentDialog(choice: Choice, step: 0 | 1, press: boolean): Look {
  const flat = (t: string | null | undefined) => (t ?? "").replace(/[\u200b\u00ad]/g, "").replace(/\s+/g, " ").trim(), out: Look = { seen: false, words: "", pressed: null };
  if (innerWidth < 40 || innerHeight < 20) return out;
  const any = (...l: string[]) => new RegExp(`^(?:${l.join("|")})[\\s.!›»→]*$`, "iu"), C = "(?:cookies?|cookie[ -]?dateien|クッキー|쿠키|куки)";
  const NECESSARY = any(
    `(?:reject|decline|deny|refuse|disable|disagree)(?: to)?(?: (?:all|them|everything))?(?: (?:optional|non[- ]?(?:essential|necessary)|unnecessary|additional|other))?(?: ${C})?(?: and (?:close|continue))?`, `(?:i |i do )?(?:disagree|do not (?:accept|agree|consent|allow)|don['’]t (?:accept|agree|allow))(?: .{0,20})?`,
    `(?:accept |allow |use |only |just )*(?:the )?(?:strictly |absolutely )?(?:necessary|essential|required)(?: ${C})?(?: only)?`, "continue without (?:accepting|agreeing|consent(?:ing)?|cookies)", "no,? thanks?", "do not sell or share my personal information",
    `(?:alle |alles )?(?:${C} )?(?:ablehnen|verweigern)`, `(?:nur |ausschließlich )?(?:technisch |unbedingt )?(?:notwendige|erforderliche|essen[tz]ielle)(?: ${C})?(?: (?:akzeptieren|zulassen|erlauben|verwenden|annehmen))?`, "(?:weiter|fortfahren) ohne (?:einwilligung|zustimmung|zu akzeptieren|annahme)", "nicht (?:zustimmen|einverstanden|akzeptieren)", `akzeptiere nur (?:notwendige|erforderliche)(?: ${C})?`,
    `(?:tout |je )?refuse[rz]?(?: tout| tous)?(?: les)?(?: ${C})?`, "continuer sans (?:accepter|consentir)", `(?:accepter |autoriser )?(?:uniquement|seulement)(?: les)?(?: ${C})? (?:nécessaires|essentiels|obligatoires)`, `${C} (?:nécessaires|essentiels) (?:uniquement|seulement)`,
    `(?:rechazar|denegar)(?: tod[oa]s?)?(?: las)?(?: ${C})?`, `(?:aceptar |permitir )?(?:s[oó]lo|solamente|únicamente)(?: las)?(?: ${C})? (?:necesarias|esenciales|obligatorias)`, "continuar sin aceptar",
    `(?:rejeitar|recusar)(?: tudo| todos)?(?: os)?(?: ${C})?`, `(?:aceitar |permitir )?(?:apenas|somente|só)(?: os)?(?: ${C})? (?:necessários|essenciais|obrigatórios)`, "continuar sem aceitar",
    `(?:rifiuta|rifiuto|rifiutare|nega)(?: tutt[oi])?(?: i)?(?: ${C})?`, `(?:accetta |consenti )?(?:solo|soltanto)(?: i)?(?: ${C})? (?:necessari|essenziali|tecnici)`, "continua senza accettare",
    "(?:отклонить|запретить|отказаться)(?: все| от всех)?(?: файлы)?(?: cookie)?", "(?:принять |разрешить )?только (?:необходимые|обязательные)(?: файлы)?(?: cookie)?",
    "(?:すべて|全て)?(?:の ?(?:cookie|クッキー) ?)?を?(?:拒否|却下)(?:する|します)?", "(?:同意|許可)し(?:ない|ません)", "(?:必須|必要|最低限)(?:な|の)? ?(?:cookie|クッキー)? ?のみ(?:を?(?:許可|受け入れる|同意)(?:する)?)?",
    "(?:全部|一律|我)?(?:拒绝|拒絕)(?:全部|所有|可选|非必要)?的? ?(?:cookies?)?", "(?:仅|僅|只)(?:使用|接受|允许|允許|保留)?(?:必要|必需|基本)的? ?(?:cookies?)?", "不同意",
    "(?:모두|전체|모든 쿠키)? ?(?:거부|거절)(?:하기|합니다)?", "필수(?: 쿠키)?만(?: (?:허용|동의|수락)(?:하기)?)?", "동의(?:하지 않(?:음|습니다)| 안 ?함)",
    "رفض(?: الكل| الجميع| جميع ملفات تعريف الارتباط)?", "(?:قبول |السماح ب)?(?:ملفات تعريف الارتباط )?(?:الضرورية|الأساسية) فقط",
    `(?:alles |alle ${C} )?(?:weigeren|afwijzen)`, `alleen (?:noodzakelijke|functionele)(?: ${C})?`, `(?:odrzuć|odrzucam)(?: wszystkie)?(?: ${C})?`, `tylko niezbędne(?: ${C})?`, "nie zgadzam się");
  const ALL = any(
    `(?:yes,? )?(?:i )?(?:accept|allow|agree|consent|enable)(?: to)?(?: (?:all|everything))?(?: (?:the|optional))?(?: ${C})?(?: (?:and|&) (?:continue|close|proceed))?`, "ok(?:ay)?", "got it", "(?:i )?underst(?:and|ood)", "that['’]s (?:ok|fine)",
    `(?:alle |allen |alles )?(?:${C} )?(?:akzeptieren|zulassen|erlauben|annehmen|zustimmen)(?: und .{1,20})?`, "(?:ich )?(?:stimme(?: allen)? zu|bin einverstanden|akzeptiere(?: alle)?)", "einverstanden", "verstanden",
    `(?:tout |j['’])?accepte[rz]?(?: tout| tous)?(?: les)?(?: ${C})?(?: et .{1,20})?`, `(?:tout )?autoriser(?: tout| tous)?(?: les)?(?: ${C})?`, "d['’]accord", "(?:j['’]ai )?compris",
    `(?:aceptar|acepto|permitir)(?: tod[oa]s?)?(?: las)?(?: ${C})?(?: y .{1,20})?`, "(?:estoy )?de acuerdo", "entendido", `(?:aceitar|aceito|permitir|concordo|concordar)(?: tudo| todos)?(?: os)?(?: ${C})?(?: e .{1,20})?`, "entendi",
    `(?:accetta|accetto|accettare|consenti|acconsento)(?: tutt[oi])?(?: i)?(?: ${C})?(?: e .{1,20})?`, "ho capito", "va bene", "(?:принять|разрешить|принимаю|согласиться|(?:я )?согласен)(?: все| со всеми)?(?: файлы)?(?: cookie)?(?: и .{1,20})?", "понятно", "хорошо",
    "(?:すべて|全て)?(?:の ?(?:cookie|クッキー) ?)?(?:を|に)?(?:同意|許可|承諾|承認)(?:する|します)?", "(?:すべて|全て)?(?:の ?(?:cookie|クッキー) ?)?を?受け入れ(?:る|ます)", "了解(?:しました)?",
    "(?:全部|我)?(?:接受|同意|允许|允許)(?:全部|所有|并继续|並繼續)?的? ?(?:cookies?)?", "(?:我)?知道了", "好的?", "确定|確定", "(?:모두|전체|모든 쿠키)? ?(?:동의|수락|허용)(?:하기|합니다|함)?", "확인", "알겠습니다",
    "(?:قبول|أوافق(?: على)?|موافق|السماح ب?)(?: ?الكل| الجميع| جميع ملفات تعريف الارتباط| ملفات تعريف الارتباط)?", "حسن[ًا]*", "فهمت", `(?:alles |alle ${C} )?(?:accepteren|toestaan)`, "(?:ik ga )?akkoord", `(?:za)?akceptuj[eę]?(?: wszystkie)?(?: ${C})?`, "zgadzam się", "rozumiem");
  const SETTINGS = any(`(?:manage|customi[sz]e|change|set|adjust|review|choose|show|view|more)?(?: my| your| the)?(?: ${C})?(?: |^)?(?:settings|preferences|options|choices|details|purposes)`, "customi[sz]e", "manage", "learn more (?:and|&) customi[sz]e", "let me choose", "personali[sz]e",
    `(?:${C}[ -]?)?(?:einstellungen|optionen|auswahl)(?: (?:anpassen|verwalten|ändern|anzeigen|treffen))?`, "(?:individuell )?anpassen", "mehr optionen", `(?:gérer|personnaliser|paramétrer|configurer|modifier)(?: (?:mes|les|vos))?(?: (?:choix|préférences|${C}|paramètres))?`, "paramètres(?: des cookies)?", "plus d['’]options",
    `(?:configurar|gestionar|personalizar|administrar)(?: .{1,24})?`, "(?:más )?opciones", `configuración(?: de ${C})?`, "(?:gerenciar|definições|configurações|personalizar)(?: .{1,24})?", "(?:gestisci|personalizza|impostazioni|preferenze|scopri di più e personalizza)(?: .{1,24})?", "(?:настроить|настройки|управление|параметры)(?: .{1,24})?",
    ".{0,8}(?:設定|カスタマイズ|オプション).{0,8}", "(?:管理|自定义|自訂|更多|修改|查看)?(?:cookies? ?)?(?:设置|設定|选项|選項|偏好)(?:管理)?", "(?:管理|自定义|自訂)(?: ?cookies?)?", ".{0,6}(?:설정|관리|옵션).{0,6}", "(?:إدارة|تخصيص|إعدادات|خيارات).{0,24}", "(?:instellingen|voorkeuren)(?: .{1,16})?", "(?:ustawienia|zarządzaj|dostosuj)(?: .{1,24})?");
  const SAVE = any(`(?:save|confirm|submit|apply|accept|allow)(?: (?:and|&) (?:close|exit|continue))?(?: my| your| the)?(?: (?:current|selected))?(?: ?(?:selections?|choices?|preferences|settings|selected))?(?: ${C})?(?: (?:and|&) (?:close|exit|continue))?`, "(?:auswahl|einstellungen|ausgewählte)(?: (?:speichern|bestätigen|erlauben|akzeptieren|übernehmen))(?: .{1,20})?", "speichern(?: .{1,20})?",
    "(?:enregistrer|confirmer|valider|sauvegarder)(?: .{1,24})?", "(?:guardar|confirmar)(?: .{1,24})?", "(?:salvar|guardar|confirmar)(?: .{1,24})?", "(?:salva|conferma)(?: .{1,24})?", "(?:сохранить|подтвердить)(?: .{1,24})?", ".{0,10}(?:保存|確定|確認)(?:する)?", "(?:保存|确认|確認|提交)(?:我的)?(?:选择|選擇|设置|設定|偏好)?", "(?:선택 ?(?:항목)? ?)?(?:저장|확인)(?:하기)?", "(?:حفظ|تأكيد).{0,24}", "(?:opslaan|bevestigen)(?: .{1,24})?", "(?:zapisz|potwierdź)(?: .{1,24})?");
  const COOKIE = /cookie|クッキー|쿠키|куки|ملفات تعريف الارتباط|store and\/or access information|traceurs|tracking technolog|(?:we|wir|nous) (?:and|und|et) (?:our|unsere|nos)(?: \d+)? (?:partners?|partner|partenaires)/i;
  // Another matter in the same dialog. "Privacy policy" and "terms" as links are not: only when the button agrees to them.
  const OTHER = /(?:accept|agree|agreeing|consent)[^.]{0,50}\b(?:terms|conditions|licen[cs]e|agreement|rules)\b|(?:nutzungsbedingungen|agb)[^.]{0,40}(?:zu|akzeptier)|(?:akzeptier|stimm)[^.]{0,50}(?:nutzungsbedingungen|\bagb\b)|(?:accept)[^.]{0,50}(?:conditions (?:générales|d['’]utilisation))|(?:acept|aceit)[^.]{0,50}(?:términos|termos|condiciones)|(?:accett)[^.]{0,50}(?:termini|condizioni)|услови[яй]|利用規約に|用户协议|服务条款|이용약관|(?:must be|are you|i am|over|at least|older than|sind sie|mindestens|über|älter als|avez|avoir|plus de|mayor(?:es)? de|maior(?:es)? de|maggior[ei] di|старше|满|已满)[^.]{0,20}\b(?:16|18|21)\b|\b(?:18|21) ?\+|(?:18|20) ?(?:歳以上|岁以上|세 이상)|of legal age|volljährig|age verification|newsletter|mailing list|% off|place (?:your|the) order/i;
  const COSTS = /subscri|abonn|abo\b|suscri|assin|buy|pay|purchase|kauf|bezahl|achet|compra|acquist|купить|оплат|購入|购买|支付|구매|결제|[€$£¥₽₩]|sign ?up|sign ?in|log ?in|register|anmelden|registrier|newsletter|download|install|order|bestell/i;
  const shown = (e: Element) => { const r = e.getBoundingClientRect(); if (r.width < 4 || r.height < 4) return false; for (let x: Element | null = e; x; x = x.parentElement ?? ((x.getRootNode() as ShadowRoot).host ?? null)) { const s = getComputedStyle(x); if (s.display === "none" || s.visibility === "hidden" && x === e || Number(s.opacity) < .05) return false; } return true; };
  const roots: Array<Document | ShadowRoot> = [document], held = new Set<Element>();
  for (let i = 0; i < roots.length && i < 60; i++) for (const e of roots[i].querySelectorAll("*")) { const s = e.shadowRoot; if (s) { roots.push(s); held.add(e); } }
  const words = (e: Element) => flat((e as HTMLElement).innerText || (e as HTMLInputElement).value || e.getAttribute("aria-label") || e.getAttribute("title"));
  const inside = (e: Element | ShadowRoot) => [...e.querySelectorAll<HTMLElement>("button, [role=button], input[type=button], input[type=submit], a, [onclick], .cmpboxbtn")].filter(b => {
    if (b.tagName === "A") { const h = b.getAttribute("href") ?? ""; if (h && !/^(#|javascript:|about:blank)/i.test(h) && !b.matches("[role=button]")) return false; }
    return !b.matches(":disabled, [aria-disabled=true]") && shown(b);
  }).filter((b, _, l) => !l.some(x => x !== b && b.contains(x)));

  // Buttons of consent tools, by the names they give them. A pair: only what is necessary, all.
  const OWN: Array<[string, string, string, string]> = [
    ["OneTrust", "#onetrust-banner-sdk, #onetrust-pc-sdk", "#onetrust-reject-all-handler, .ot-pc-refuse-all-handler", "#onetrust-accept-btn-handler, #accept-recommended-btn-handler"],
    ["Cookiebot", "#CybotCookiebotDialog", "#CybotCookiebotDialogBodyButtonDecline, #CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll", "#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll, #CybotCookiebotDialogBodyButtonAccept"],
    ["Didomi", "#didomi-host", "#didomi-notice-disagree-button, .didomi-continue-without-agreeing", "#didomi-notice-agree-button"],
    ["Usercentrics", "[data-testid=uc-default-wall], [data-testid=uc-banner], #uc-main-dialog, #uc-cmp-container", "[data-testid=uc-deny-all-button], #deny", "[data-testid=uc-accept-all-button], #accept"],
    ["Sourcepoint", "[class*=message-container], [id^=sp_message], .message", ".sp_choice_type_13, .sp_choice_type_REJECT_ALL", ".sp_choice_type_11, .sp_choice_type_ACCEPT_ALL"],
    ["TrustArc", "#truste-consent-track, #consent_blackbar, .mainContent, .pdynamicbutton", "#truste-consent-required, .rejectAll, .required", "#truste-consent-button, .acceptAll, .call"],
    ["Quantcast Choice", "#qc-cmp2-ui", "#disagree-btn, .qc-cmp2-close-disagree", "#accept-btn"],
    ["CookieYes", ".cky-consent-container, .cky-modal", ".cky-btn-reject", ".cky-btn-accept"], ["iubenda", "#iubenda-cs-banner", ".iubenda-cs-reject-btn", ".iubenda-cs-accept-btn"], ["Klaro", ".klaro .cookie-notice, .klaro .cookie-modal", ".cm-btn-decline, .cn-decline", ".cm-btn-accept-all, .cm-btn-success"],
    ["Osano", ".osano-cm-dialog", ".osano-cm-denyAll, .osano-cm-deny", ".osano-cm-accept-all, .osano-cm-accept"], ["Complianz", ".cmplz-cookiebanner", ".cmplz-deny", ".cmplz-accept"], ["consentmanager", "#cmpbox, #cmpwrapper, .cmpbox", ".cmpboxbtnno, .cmpboxbtnreject", ".cmpboxbtnyes"], ["Google", ".fc-consent-root .fc-dialog", ".fc-cta-do-not-consent", ".fc-cta-consent"],
  ];
  const click = (b: HTMLElement, tool: string | null, more = false) => { const said = words(b).slice(0, 80); if (press) b.click(); out.pressed = { tool, button: said, ...(more ? { more } : {}) }; return out; };
  for (const [name, dialog, no, yes] of OWN) for (const root of roots) {
    const box = [...root.querySelectorAll(dialog)].find(shown);
    if (!box) continue;
    const b = [...box.querySelectorAll<HTMLElement>(choice === "all" ? yes : no)].find(shown);
    if (!b || COSTS.test(words(b))) continue;
    out.seen = true; out.words = words(box).slice(0, 160);
    return press ? click(b, name) : out;
  }

  const own = (e: Element) => e.matches("[role=dialog], [role=alertdialog], [aria-modal=true], dialog[open]") || /^(fixed|sticky)$/.test(getComputedStyle(e).position) || /cookie|consent|gdpr|\bcmp\b|ccpa|privacy-?(?:banner|notice|wall)/i.test(`${e.id} ${typeof e.className === "string" ? e.className : ""}`);
  const about = (e: Element) => { const t = words(e); return t.length > 12 && t.length < 9000 && COOKIE.test(t) ? t : ""; };
  const boxes: Element[] = [];
  for (const root of roots) {
    for (const e of root.querySelectorAll("div, section, aside, form, dialog, footer, header, article, [role=dialog], [role=alertdialog]")) if (own(e) && shown(e)) boxes.push(e);
    if (root !== document && own((root as ShadowRoot).host)) boxes.push(...root.children);
  }
  // A whole page, or a frame, that is nothing but the question.
  const body = document.body, page = body ? words(body) : "", alone = !!body && (window !== top || /^consent\./.test(location.hostname) || page.length < 1500 && !document.querySelector("article, main p, [itemprop]")) && page.length < (window !== top ? 9000 : 4000);
  if (alone) boxes.push(body);
  const found = boxes.map(e => ({ e, t: about(e), b: [] as HTMLElement[] })).filter(x => x.t).map(x => ({ ...x, b: inside(x.e) })).filter(x => x.b.some(b => { const s = words(b); return !!s && (NECESSARY.test(s) || ALL.test(s) || SETTINGS.test(s) || step === 1 && SAVE.test(s)); }))
    // The smallest one with the most of its buttons.
    .sort((a, b) => b.b.filter(x => NECESSARY.test(words(x)) || ALL.test(words(x))).length - a.b.filter(x => NECESSARY.test(words(x)) || ALL.test(words(x))).length || a.t.length - b.t.length);
  for (const { e, t, b } of found) {
    const fields = [...e.querySelectorAll("input")].filter(i => /^(text|email|password|tel|number|date)$/.test(i.type) && shown(i));
    if (e !== body && fields.some(i => i.type !== "text") || e === body && fields.length) continue;
    out.seen = true; out.words = t.slice(0, 160);
    if (OTHER.test(t)) { out.mixed = true; return out; }
    if (!press) return out;
    const free = b.filter(x => !COSTS.test(words(x))), say = (re: RegExp, not?: RegExp) => free.find(x => { const s = words(x); return !!s && s.length < 70 && re.test(s) && !not?.test(s); });
    const no = say(NECESSARY), yes = say(ALL, NECESSARY);
    if (choice === "all") { if (yes) return click(yes, null); if (step === 0) return out; }
    if (choice === "necessary" && no) return click(no, null);
    if (choice === "necessary" && step === 1) {
      // Everything that can be off is off, then his choice is saved.
      const on = [...e.querySelectorAll<HTMLElement>("input[type=checkbox], [role=switch], [role=checkbox]")].filter(x => x.tagName === "INPUT" ? (x as HTMLInputElement).checked && !(x as HTMLInputElement).disabled : x.getAttribute("aria-checked") === "true" && x.getAttribute("aria-disabled") !== "true" && !x.matches(":disabled"));
      for (const x of on.slice(0, 200)) x.click();
      const left = on.filter(x => x.isConnected && (x.tagName === "INPUT" ? (x as HTMLInputElement).checked : x.getAttribute("aria-checked") === "true")), save = say(SAVE, ALL) ?? say(SAVE);
      return save && !left.length && !/^(?:accept|allow)(?: all)?$/i.test(words(save)) ? click(save, null) : out;
    }
    // A dialog that only says yes or "settings": the way to no leads through them.
    const settings = choice === "necessary" && step === 0 ? say(SETTINGS, ALL) : null;
    return settings ? click(settings, null, true) : out;
  }
  return out;
}
