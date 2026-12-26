/* PKM UI kit 1.6 runtime — theme bridge, calls to the view's own plugin, i18n and the few behaviours the kit's
   components need (collapsible navigation panel, tabs, toasts, chart colors). See framework/ui-kit/README.md. */
(() => {
  const VERSION = "1.6.1";
  const root = document.documentElement;
  // The shell loads the kit only for its components (context menus, confirm): it owns the language, so the kit leaves
  // <html lang/dir> and the page alone there.
  const embedded = !!document.currentScript?.hasAttribute("data-pkm-shell");

  /* ── i18n ── Catalogs register themselves (ui/locales/<lang>.js: PKM.i18n.register("<lang>", {...})). Lookup:
     exact locale → base language → en → the key itself. {name} placeholders are replaced from vars. */
  const catalogs = Object.create(null);
  const normalize = tag => {
    const t = String(tag || "en").toLowerCase().replace(/_/g, "-");
    if (t === "zh" || t === "zh-cn" || t === "zh-sg" || t.startsWith("zh-hans")) return "zh-hans";
    if (t === "zh-tw" || t === "zh-hk" || t.startsWith("zh-hant")) return "zh-hant";
    return t;
  };
  let locale = normalize(navigator.language);   // until the shell posts the Settings › Language choice
  const chain = () => {
    if (embedded && root.lang) locale = normalize(root.lang); // the shell's language
    return [...new Set([locale, locale.split("-")[0], "en"])];
  };
  function t(key, vars) {
    let text;
    for (const lang of chain()) if (catalogs[lang] && Object.hasOwn(catalogs[lang], key)) { text = catalogs[lang][key]; break; }
    if (text === undefined) text = key;
    return vars ? String(text).replace(/\{(\w+)\}/g, (m, k) => (Object.hasOwn(vars, k) ? String(vars[k]) : m)) : String(text);
  }
  const ATTRS = [["data-i18n-title", "title"], ["data-i18n-placeholder", "placeholder"], ["data-i18n-aria-label", "aria-label"]];
  function apply(scope = document) {
    const vars = el => (el.dataset.i18nVars ? JSON.parse(el.dataset.i18nVars) : undefined);
    scope.querySelectorAll("[data-i18n]").forEach(el => { el.textContent = t(el.dataset.i18n, vars(el)); });
    for (const [data, attr] of ATTRS) scope.querySelectorAll(`[${data}]`).forEach(el => el.setAttribute(attr, t(el.getAttribute(data), vars(el))));
    if (embedded) return;
    root.lang = locale;
    root.dir = /^(ar|he|fa|ur)(-|$)/.test(locale) ? "rtl" : "ltr";
  }
  function setLocale(tag) {
    const next = normalize(tag);
    if (next === locale) return;
    locale = next; apply(); dispatchEvent(new CustomEvent("pkm:locale", { detail: { locale } }));
  }
  const i18n = {
    register(lang, dict) { catalogs[normalize(lang)] = { ...(catalogs[normalize(lang)] || {}), ...dict }; if (document.readyState !== "loading") apply(); },
    apply, t, setLocale,
    get locale() { return locale; },
  };

  // The kit's own strings.
  i18n.register("en", { "pkm.ui.collapse": "Collapse navigation", "pkm.ui.expand": "Expand navigation", "pkm.ui.close": "Close" });
  i18n.register("zh-hans", { "pkm.ui.collapse": "折叠导航", "pkm.ui.expand": "展开导航", "pkm.ui.close": "关闭" });
  i18n.register("es", { "pkm.ui.collapse": "Contraer la navegación", "pkm.ui.expand": "Expandir la navegación", "pkm.ui.close": "Cerrar" });
  i18n.register("ja", { "pkm.ui.collapse": "ナビゲーションを折りたたむ", "pkm.ui.expand": "ナビゲーションを展開", "pkm.ui.close": "閉じる" });
  i18n.register("ko", { "pkm.ui.collapse": "탐색 접기", "pkm.ui.expand": "탐색 펼치기", "pkm.ui.close": "닫기" });
  i18n.register("fr", { "pkm.ui.collapse": "Réduire la navigation", "pkm.ui.expand": "Développer la navigation", "pkm.ui.close": "Fermer" });
  i18n.register("de", { "pkm.ui.collapse": "Navigation einklappen", "pkm.ui.expand": "Navigation ausklappen", "pkm.ui.close": "Schließen" });
  i18n.register("pt-br", { "pkm.ui.collapse": "Recolher a navegação", "pkm.ui.expand": "Expandir a navegação", "pkm.ui.close": "Fechar" });
  i18n.register("it", { "pkm.ui.collapse": "Comprimi la navigazione", "pkm.ui.expand": "Espandi la navigazione", "pkm.ui.close": "Chiudi" });
  i18n.register("ru", { "pkm.ui.collapse": "Свернуть навигацию", "pkm.ui.expand": "Развернуть навигацию", "pkm.ui.close": "Закрыть" });
  i18n.register("ar", { "pkm.ui.collapse": "طي التنقل", "pkm.ui.expand": "توسيع التنقل", "pkm.ui.close": "إغلاق" });
  for (const [lang, collapse] of [["en", "Collapse {panel}"], ["zh-hans", "折叠：{panel}"], ["es", "Contraer: {panel}"], ["ja", "{panel}を折りたたむ"], ["ko", "{panel} 접기"],
    ["fr", "Réduire : {panel}"], ["de", "{panel} einklappen"], ["pt-br", "Recolher: {panel}"], ["it", "Comprimi: {panel}"], ["ru", "Свернуть: {panel}"], ["ar", "طي: {panel}"]])
    i18n.register(lang, { "pkm.ui.collapsePanel": collapse });
  for (const [lang, show] of [["en", "Show list"], ["zh-hans", "显示列表"], ["es", "Mostrar lista"], ["ja", "一覧を表示"], ["ko", "목록 표시"],
    ["fr", "Afficher la liste"], ["de", "Liste anzeigen"], ["pt-br", "Mostrar lista"], ["it", "Mostra elenco"], ["ru", "Показать список"], ["ar", "إظهار القائمة"]])
    i18n.register(lang, { "pkm.ui.showList": show });
  for (const [lang, more] of [["en", "More actions"], ["zh-hans", "更多操作"], ["es", "Más acciones"], ["ja", "その他の操作"], ["ko", "추가 작업"],
    ["fr", "Plus d’actions"], ["de", "Weitere Aktionen"], ["pt-br", "Mais ações"], ["it", "Altre azioni"], ["ru", "Другие действия"], ["ar", "مزيد من الإجراءات"]])
    i18n.register(lang, { "pkm.ui.more": more });
  for (const [lang, ok, cancel] of [["en", "OK", "Cancel"], ["zh-hans", "确定", "取消"], ["es", "Aceptar", "Cancelar"], ["ja", "OK", "キャンセル"],
    ["ko", "확인", "취소"], ["fr", "OK", "Annuler"], ["de", "OK", "Abbrechen"], ["pt-br", "OK", "Cancelar"], ["it", "OK", "Annulla"],
    ["ru", "ОК", "Отмена"], ["ar", "موافق", "إلغاء"]])
    i18n.register(lang, { "pkm.ui.ok": ok, "pkm.ui.cancel": cancel });
  for (const [lang, copied, title, hand, handMac] of [
    ["en", "Copied to the clipboard.", "Copy", "This page cannot reach the clipboard. Press Ctrl+C to copy the selected text.", "This page cannot reach the clipboard. Press ⌘C to copy the selected text."],
    ["zh-hans", "已复制到剪贴板。", "复制", "此页面无法访问剪贴板。请按 Ctrl+C 复制选中的文本。", "此页面无法访问剪贴板。请按 ⌘C 复制选中的文本。"],
    ["es", "Copiado al portapapeles.", "Copiar", "Esta página no puede acceder al portapapeles. Pulse Ctrl+C para copiar el texto seleccionado.", "Esta página no puede acceder al portapapeles. Pulse ⌘C para copiar el texto seleccionado."],
    ["ja", "クリップボードにコピーしました。", "コピー", "このページからクリップボードにアクセスできません。Ctrl+C を押して選択したテキストをコピーしてください。", "このページからクリップボードにアクセスできません。⌘C を押して選択したテキストをコピーしてください。"],
    ["ko", "클립보드에 복사했습니다.", "복사", "이 페이지에서 클립보드에 접근할 수 없습니다. Ctrl+C를 눌러 선택한 텍스트를 복사하세요.", "이 페이지에서 클립보드에 접근할 수 없습니다. ⌘C를 눌러 선택한 텍스트를 복사하세요."],
    ["fr", "Copié dans le presse-papiers.", "Copier", "Cette page n’a pas accès au presse-papiers. Appuyez sur Ctrl+C pour copier le texte sélectionné.", "Cette page n’a pas accès au presse-papiers. Appuyez sur ⌘C pour copier le texte sélectionné."],
    ["de", "In die Zwischenablage kopiert.", "Kopieren", "Diese Seite kann nicht auf die Zwischenablage zugreifen. Drücken Sie Strg+C, um den markierten Text zu kopieren.", "Diese Seite kann nicht auf die Zwischenablage zugreifen. Drücken Sie ⌘C, um den markierten Text zu kopieren."],
    ["pt-br", "Copiado para a área de transferência.", "Copiar", "Esta página não consegue acessar a área de transferência. Pressione Ctrl+C para copiar o texto selecionado.", "Esta página não consegue acessar a área de transferência. Pressione ⌘C para copiar o texto selecionado."],
    ["it", "Copiato negli appunti.", "Copia", "Questa pagina non può accedere agli appunti. Premi Ctrl+C per copiare il testo selezionato.", "Questa pagina non può accedere agli appunti. Premi ⌘C per copiare il testo selezionato."],
    ["ru", "Скопировано в буфер обмена.", "Копировать", "Эта страница не может обратиться к буферу обмена. Нажмите Ctrl+C, чтобы скопировать выделенный текст.", "Эта страница не может обратиться к буферу обмена. Нажмите ⌘C, чтобы скопировать выделенный текст."],
    ["ar", "تم النسخ إلى الحافظة.", "نسخ", "لا يمكن لهذه الصفحة الوصول إلى الحافظة. اضغط Ctrl+C لنسخ النص المحدد.", "لا يمكن لهذه الصفحة الوصول إلى الحافظة. اضغط ⌘C لنسخ النص المحدد."]])
    i18n.register(lang, { "pkm.ui.copied": copied, "pkm.ui.copyTitle": title, "pkm.ui.copyHand": hand, "pkm.ui.copyHandMac": handMac });


  // Long actions (1.3): busy buttons, steppers, progress strips, danger menus, long confirmation lists.
  for (const [lang, working, step, sec, min, sel, still, lost, cancel, all] of [
    ["en", "Working…", "Step {i}/{n}", "{n} s", "{m} min {s} s", "{n} of {total} selected", "Still working — this can take a while.", "The result is no longer available. Reload to see the current state.", "Cancel", "Select all"],
    ["zh-hans", "正在处理…", "第 {i}/{n} 步", "{n} 秒", "{m} 分 {s} 秒", "已选 {n}/{total}", "仍在处理，可能需要一些时间。", "结果已不可用。请刷新查看当前状态。", "取消", "全选"],
    ["es", "Trabajando…", "Paso {i}/{n}", "{n} s", "{m} min {s} s", "{n} de {total} seleccionados", "Sigue trabajando; puede tardar un poco.", "El resultado ya no está disponible. Recargue para ver el estado actual.", "Cancelar", "Seleccionar todo"],
    ["ja", "処理中…", "ステップ {i}/{n}", "{n} 秒", "{m} 分 {s} 秒", "{total} 件中 {n} 件を選択", "処理を続けています。時間がかかる場合があります。", "結果はもう利用できません。再読み込みして現在の状態を確認してください。", "キャンセル", "すべて選択"],
    ["ko", "작업 중…", "{i}/{n}단계", "{n}초", "{m}분 {s}초", "{total}개 중 {n}개 선택", "아직 작업 중입니다. 시간이 걸릴 수 있습니다.", "결과를 더 이상 사용할 수 없습니다. 새로 고쳐 현재 상태를 확인하세요.", "취소", "모두 선택"],
    ["fr", "En cours…", "Étape {i}/{n}", "{n} s", "{m} min {s} s", "{n} sur {total} sélectionnés", "Toujours en cours : cela peut prendre un moment.", "Le résultat n’est plus disponible. Rechargez pour voir l’état actuel.", "Annuler", "Tout sélectionner"],
    ["de", "Wird ausgeführt…", "Schritt {i}/{n}", "{n} s", "{m} min {s} s", "{n} von {total} ausgewählt", "Läuft noch – das kann etwas dauern.", "Das Ergebnis ist nicht mehr verfügbar. Neu laden, um den aktuellen Stand zu sehen.", "Abbrechen", "Alle auswählen"],
    ["pt-br", "Trabalhando…", "Etapa {i}/{n}", "{n} s", "{m} min {s} s", "{n} de {total} selecionados", "Ainda trabalhando — isso pode levar um tempo.", "O resultado não está mais disponível. Recarregue para ver o estado atual.", "Cancelar", "Selecionar tudo"],
    ["it", "In corso…", "Passo {i}/{n}", "{n} s", "{m} min {s} s", "{n} di {total} selezionati", "Ancora in corso: può richiedere un po’ di tempo.", "Il risultato non è più disponibile. Ricarica per vedere lo stato attuale.", "Annulla", "Seleziona tutto"],
    ["ru", "Выполняется…", "Шаг {i}/{n}", "{n} с", "{m} мин {s} с", "Выбрано {n} из {total}", "Всё ещё выполняется — это может занять время.", "Результат больше недоступен. Обновите, чтобы увидеть текущее состояние.", "Отмена", "Выбрать все"],
    ["ar", "جارٍ العمل…", "الخطوة {i}/{n}", "{n} ث", "{m} د {s} ث", "تم تحديد {n} من {total}", "لا يزال العمل جاريًا — قد يستغرق ذلك بعض الوقت.", "لم تعد النتيجة متاحة. أعد التحميل لعرض الحالة الحالية.", "إلغاء", "تحديد الكل"]])
    i18n.register(lang, { "pkm.ui.working": working, "pkm.ui.step": step, "pkm.ui.seconds": sec, "pkm.ui.minutes": min, "pkm.ui.selected": sel,
      "pkm.ui.stillWorking": still, "pkm.ui.lost": lost, "pkm.ui.cancelAction": cancel, "pkm.ui.selectAll": all });

  for (const [lang, rule, hint] of [
    ["en", "Always allow", "This exact operation runs without asking from now on (a rule in your kernel policy)"],
    ["zh-hans", "始终允许", "以后这个操作不再询问（内核策略中的一条规则）"],
    ["es", "Permitir siempre", "Esta operación exacta se ejecuta sin preguntar a partir de ahora (una regla de tu política del kernel)"],
    ["ja", "常に許可", "この操作は今後確認なしで実行されます（カーネルポリシーのルール）"],
    ["ko", "항상 허용", "이 작업은 이제 묻지 않고 실행됩니다(커널 정책 규칙)"],
    ["fr", "Toujours autoriser", "Cette opération s’exécute désormais sans demander (une règle de votre politique du noyau)"],
    ["de", "Immer erlauben", "Genau dieser Vorgang läuft ab jetzt ohne Nachfrage (eine Regel Ihrer Kernel-Richtlinie)"],
    ["pt-br", "Sempre permitir", "Esta operação passa a ser executada sem perguntar (uma regra da sua política do kernel)"],
    ["it", "Consenti sempre", "Questa operazione d’ora in poi viene eseguita senza chiedere (una regola della policy del kernel)"],
    ["ru", "Всегда разрешать", "Эта операция теперь выполняется без вопроса (правило политики ядра)"],
    ["ar", "السماح دائمًا", "تُنفَّذ هذه العملية من الآن دون سؤال (قاعدة في سياسة النواة)"]])
    i18n.register(lang, { "pkm.ui.approval.alwaysRule": rule, "pkm.ui.approval.alwaysRuleHint": hint });
  // Approval banners (1.4): an operation that waits for the user's permission, bound to its approval.
  for (const [lang, waiting, denied, expired, allow, deny, more, always, hint, again, details, failed] of [
    ["en", "{title}", "You said no: {title}", "Not decided in time: {title}", "Allow", "Deny", "More ways to allow", "Always allow for this plugin", "Its later requests of this kind are granted without asking", "Ask again", "Details in Needs You", "Could not decide: {error}"],
    ["zh-hans", "{title}", "你拒绝了：{title}", "未及时决定：{title}", "允许", "拒绝", "更多允许方式", "始终允许此插件", "它以后的同类请求不再询问", "重新询问", "在“待办”中查看详情", "无法决定：{error}"],
    ["es", "{title}", "Dijiste que no: {title}", "No se decidió a tiempo: {title}", "Permitir", "Denegar", "Más formas de permitir", "Permitir siempre para este complemento", "Sus solicitudes posteriores de este tipo se conceden sin preguntar", "Preguntar de nuevo", "Detalles en «Pendiente de ti»", "No se pudo decidir: {error}"],
    ["ja", "{title}", "拒否しました：{title}", "期限内に決定されませんでした：{title}", "許可", "拒否", "その他の許可方法", "このプラグインを常に許可", "同じ種類の今後の要求は確認なしで許可されます", "もう一度確認", "「対応待ち」で詳細を表示", "決定できませんでした：{error}"],
    ["ko", "{title}", "거부함: {title}", "시간 안에 결정되지 않음: {title}", "허용", "거부", "다른 허용 방법", "이 플러그인 항상 허용", "같은 종류의 이후 요청은 묻지 않고 허용됩니다", "다시 묻기", "‘확인 필요’에서 자세히 보기", "결정하지 못했습니다: {error}"],
    ["fr", "{title}", "Vous avez refusé : {title}", "Non décidé à temps : {title}", "Autoriser", "Refuser", "Autres façons d’autoriser", "Toujours autoriser ce plugin", "Ses demandes suivantes de ce type sont accordées sans demander", "Redemander", "Détails dans « En attente de vous »", "Décision impossible : {error}"],
    ["de", "{title}", "Abgelehnt: {title}", "Nicht rechtzeitig entschieden: {title}", "Erlauben", "Ablehnen", "Weitere Möglichkeiten zu erlauben", "Diesem Plugin immer erlauben", "Spätere Anfragen dieser Art werden ohne Nachfrage gewährt", "Erneut fragen", "Details unter „Wartet auf dich“", "Entscheidung nicht möglich: {error}"],
    ["pt-br", "{title}", "Você recusou: {title}", "Não decidido a tempo: {title}", "Permitir", "Negar", "Mais formas de permitir", "Sempre permitir para este plugin", "Os próximos pedidos deste tipo são concedidos sem perguntar", "Perguntar de novo", "Detalhes em “Esperando você”", "Não foi possível decidir: {error}"],
    ["it", "{title}", "Hai rifiutato: {title}", "Non deciso in tempo: {title}", "Consenti", "Nega", "Altri modi per consentire", "Consenti sempre a questo plugin", "Le sue richieste successive di questo tipo sono concesse senza chiedere", "Chiedi di nuovo", "Dettagli in «In attesa di te»", "Impossibile decidere: {error}"],
    ["ru", "{title}", "Вы отказали: {title}", "Не решено вовремя: {title}", "Разрешить", "Отклонить", "Другие способы разрешить", "Всегда разрешать этому плагину", "Его следующие запросы такого рода разрешаются без вопроса", "Спросить снова", "Подробности в «Ждёт вас»", "Не удалось решить: {error}"],
    ["ar", "{title}", "رفضت: {title}", "لم يُتخذ القرار في الوقت المناسب: {title}", "سماح", "رفض", "طرق أخرى للسماح", "السماح دائمًا لهذه الإضافة", "تُمنح طلباتها اللاحقة من هذا النوع دون سؤال", "اسأل مرة أخرى", "التفاصيل في «بانتظارك»", "تعذر القرار: {error}"]])
    i18n.register(lang, { "pkm.ui.approval.waiting": waiting, "pkm.ui.approval.denied": denied, "pkm.ui.approval.expired": expired, "pkm.ui.approval.allow": allow,
      "pkm.ui.approval.deny": deny, "pkm.ui.approval.more": more, "pkm.ui.approval.always": always, "pkm.ui.approval.alwaysHint": hint, "pkm.ui.approval.again": again,
      "pkm.ui.approval.details": details, "pkm.ui.approval.failed": failed });

  for (const [lang, unchanged] of [["en", "{n} unchanged lines"], ["zh-hans", "{n} 行未更改"], ["es", "{n} líneas sin cambios"], ["ja", "変更のない {n} 行"],
    ["ko", "변경되지 않은 {n}줄"], ["fr", "{n} lignes inchangées"], ["de", "{n} unveränderte Zeilen"], ["pt-br", "{n} linhas sem alterações"],
    ["it", "{n} righe invariate"], ["ru", "Строк без изменений: {n}"], ["ar", "{n} سطرًا دون تغيير"]])
    i18n.register(lang, { "pkm.ui.unchanged": unchanged });

  /* ── Theme ── Sandboxed views inherit nothing: the shell posts { type: "pkm.theme", kind, vars, locale? }. */
  addEventListener("message", event => {
    const m = event.data;
    if (event.source !== parent || m?.type !== "pkm.theme") return;
    for (const [k, v] of Object.entries(m.vars ?? {})) if (/^--(vscode|pkm)-[\w-]+$/.test(k)) root.style.setProperty(k, String(v));
    // The shell may post before <body> exists (the kit loads in <head>).
    const kind = () => {
      document.body.classList.remove("vscode-dark", "vscode-light", "vscode-high-contrast", "vscode-high-contrast-light");
      if (/^vscode-[a-z-]+$/.test(m.kind ?? "")) document.body.classList.add(m.kind);
    };
    document.body ? kind() : addEventListener("DOMContentLoaded", kind, { once: true });
    if (m.locale) setLocale(m.locale);
  });

  /* ── Visibility ── The shell keeps a visited view's frame, hidden, while another tab is shown, and posts
     { type: "pkm.visibility", visible, hiddenMs }. document.hidden / visibilityState then say so (polling that checks
     them pauses) and `visibilitychange` fires. PKM.onShow(fn) runs fn({ hiddenMs }) each time the view is shown
     again; a view that registers it refreshes its data itself, and the shell never reloads it for staleness. */
  let shellHidden = false;
  const proto = Document.prototype, nativeHidden = Object.getOwnPropertyDescriptor(proto, "hidden"),
    nativeState = Object.getOwnPropertyDescriptor(proto, "visibilityState");
  if (nativeHidden?.get && nativeState?.get) {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => shellHidden || nativeHidden.get.call(document) });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (shellHidden ? "hidden" : nativeState.get.call(document)) });
  }
  const showListeners = new Set();
  addEventListener("message", event => {
    const m = event.data;
    if (event.source !== parent || m?.type !== "pkm.visibility" || !m.visible === shellHidden) return;
    shellHidden = !m.visible;
    document.dispatchEvent(new Event("visibilitychange"));
    if (shellHidden) return;
    for (const fn of showListeners) { try { fn({ hiddenMs: Number(m.hiddenMs) || 0 }); } catch (error) { console.error(error); } }
  });
  function onShow(fn) {
    if (!showListeners.size) parent.postMessage({ type: "pkm.view.live" }, "*");
    showListeners.add(fn);
    return () => showListeners.delete(fn);
  }

  /* ── Calls ── A view talks only to its own plugin, through the shell. */
  let next = 1;
  const waiting = new Map();
  addEventListener("message", event => {
    const r = event.data;
    if (event.source !== parent || r?.type !== "pkm.reply" || !waiting.has(r.id)) return;
    const { resolve, reject } = waiting.get(r.id);
    waiting.delete(r.id);
    r.error ? reject(new Error(r.error)) : resolve(r.result);
  });
  function call(kind, name, args, extra) {
    return new Promise((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve, reject });
      parent.postMessage({ type: "pkm.call", id, kind, name, args, ...extra }, "*");
    });
  }

  /* ── Components ── */
  // .pkm-split: the .pkm-divider button collapses / restores the .pkm-nav panel; dragging the divider resizes it.
  // Narrow (below `data-narrow` px, default 600; e.g. in the side panel) the panel is a drawer over the content (.narrow):
  // closed, the divider is a bar with a "Show list" button above the content; open, its handle stands at the drawer's
  // outer edge. The drawer closes with the handle, Escape, a click beside it, and when an item is picked (`picks`).
  // `data-opener="<id>"` names the view's own button for the panel: the divider then shows only beside an open panel.
  const drawers = new WeakMap(); // split → closes its drawer
  const drawer = split => split.classList.contains("narrow") && !split.classList.contains("collapsed");
  const layers = () => [...document.querySelectorAll(".pkm-menu, .pkm-dialog, .pkm-popover, dialog[open]")].some(e => e.checkVisibility?.({ checkVisibilityCSS: true }));
  // Picked: a click or Enter / Space on an item row (.pkm-tree-item) of the panel's body — not a group or a row that
  // unfolds (aria-expanded), a control inside the row, a selection click (Ctrl, Shift), a row that opened a menu, or
  // anything in a [data-keep-list].
  function picks(event) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return false;
    const path = event.composedPath().filter(e => e instanceof Element), at = path.findIndex(e => e.matches(".pkm-tree-item"));
    if (at < 0 || path[at].hasAttribute("aria-expanded") || !path.slice(at).some(e => e.matches(".pkm-nav-body"))) return false;
    if (path.slice(0, at).some(e => e.matches("button, a, input, select, textarea, label, [role='button'], [role='checkbox']"))) return false;
    if (event.type === "keydown" && (at > 0 || (event.key !== "Enter" && event.key !== " "))) return false;
    return !path.some(e => e.matches("[data-keep-list]")) && !layers();
  }
  // On the window, as a view may have redrawn the list and lost the focus. A menu or dialog takes the Escape first.
  let layered = false;
  addEventListener("keydown", event => { if (event.key === "Escape") layered = layers(); }, true);
  addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || layered) return;
    for (const split of document.querySelectorAll(".pkm-split.narrow:not(.collapsed)")) drawers.get(split)?.(true);
  });
  function nav(split) {
    const button = split.querySelector(":scope > .pkm-divider > button");
    if (!button) return;
    // .end: the panel (.pkm-side) sits at the inline end, so it grows when the divider moves toward the start.
    const end = split.classList.contains("end"), panel = split.querySelector(end ? ":scope > .pkm-side" : ":scope > .pkm-nav");
    const opener = split.dataset.opener ? document.getElementById(split.dataset.opener) : null;
    let width = 0, auto = false, wasNarrow = null;
    // Becoming narrow closes the panel, becoming wide opens it again beside the content — unless the user chose otherwise.
    const fit = () => {
      if (end || !split.clientWidth) return;
      const narrow = split.clientWidth < (Number(split.dataset.narrow) || 600), collapsed = split.classList.contains("collapsed");
      if (narrow === wasNarrow) return;
      wasNarrow = narrow;
      split.classList.toggle("narrow", narrow);
      if (narrow && !collapsed) { split.classList.add("collapsed"); auto = true; }
      else if (!narrow && collapsed && auto) { split.classList.remove("collapsed"); auto = false; }
      paint();
    };
    const paint = () => {
      const collapsed = split.classList.contains("collapsed"), narrow = split.classList.contains("narrow"), bar = collapsed && narrow && !opener;
      split.style.gridTemplateColumns = !collapsed && !narrow && width ? (end ? `minmax(0, 1fr) 14px ${width}px` : `${width}px 14px minmax(0, 1fr)`) : "";
      // Points the way the panel moves: toward its edge to collapse, away from it to expand (mirrored in RTL).
      button.innerHTML = `<span class="codicon codicon-${bar ? "list-flat" : `chevron-${collapsed !== (root.dir === "rtl") !== end ? "right" : "left"}`}"></span>`;
      button.title = bar ? t("pkm.ui.showList") : opener ? t("pkm.ui.collapsePanel", { panel: panel?.getAttribute("aria-label") ?? "" })
        : t(collapsed ? "pkm.ui.expand" : "pkm.ui.collapse");
      if (bar) button.append(Object.assign(document.createElement("span"), { textContent: button.title }));
      button.setAttribute("aria-label", button.title);
      button.setAttribute("aria-expanded", String(!collapsed));
      if (opener && collapsed && document.activeElement === button) opener.focus();
    };
    button.addEventListener("click", () => { split.classList.toggle("collapsed"); auto = false; paint(); });
    // `focus`: the keyboard goes to the control that opens the panel again (always when it was in the panel).
    const shut = focus => {
      const inside = panel?.contains(document.activeElement);
      split.classList.add("collapsed"); auto = false; paint();
      if (focus || inside) (opener ?? button).focus({ preventScroll: true });
    };
    drawers.set(split, shut);
    split.addEventListener("pointerdown", event => {
      const own = [...split.children].filter(c => c.matches(".pkm-nav, .pkm-divider"));
      if (opener) own.push(opener); // its click closes the drawer
      if (drawer(split) && !own.some(c => c.contains(event.target)) && !event.target.closest?.(".pkm-menu, .pkm-dialog")) shut();
    });
    if (!end) panel?.addEventListener("click", event => { if (drawer(split) && picks(event)) shut(); });
    if (!end) panel?.addEventListener("keydown", event => {
      if (!split.classList.contains("narrow") || !picks(event)) return;
      event.preventDefault(); // else the key would press the button that gets the focus
      if (drawer(split)) shut();
    });
    button.parentElement.addEventListener("pointerdown", event => {
      if (event.target.closest("button") || split.classList.contains("collapsed") || split.classList.contains("narrow")) return;
      const start = event.clientX, from = panel.offsetWidth;
      const max = Math.max(180, split.clientWidth - 240);
      const move = m => { width = Math.round(Math.max(180, Math.min(max, from + ((root.dir === "rtl") !== end ? start - m.clientX : m.clientX - start)))); paint(); };
      addEventListener("pointermove", move);
      addEventListener("pointerup", () => removeEventListener("pointermove", move), { once: true });
      event.preventDefault();
    });
    addEventListener("pkm:locale", paint);
    paint();
    fit();
    if (typeof ResizeObserver === "function") new ResizeObserver(fit).observe(split);
  }
  // .pkm-tabs / .pkm-icon-tabs / .pkm-seg: one selected button; onChange(value) with the button's data-value.
  function tabs(container, onChange) {
    const pressed = container.classList.contains("pkm-seg") ? "aria-pressed" : "aria-selected";
    container.addEventListener("click", event => {
      const button = event.target.closest("button");
      if (!button || !container.contains(button) || button.getAttribute(pressed) === "true") return;
      container.querySelectorAll(":scope > button").forEach(b => b.setAttribute(pressed, String(b === button)));
      onChange?.(button.dataset.value);
    });
  }
  // .pkm-tree-group headers toggle the following siblings up to the next group of the same depth.
  function tree(list) {
    list.addEventListener("click", event => {
      const group = event.target.closest(".pkm-tree-group");
      if (!group || !list.contains(group)) return;
      const open = group.getAttribute("aria-expanded") !== "true";
      group.setAttribute("aria-expanded", String(open));
      const depth = Number(getComputedStyle(group).getPropertyValue("--d") || 0);
      for (let el = group.nextElementSibling; el; el = el.nextElementSibling) {
        if (el.classList.contains("pkm-tree-group") && Number(getComputedStyle(el).getPropertyValue("--d") || 0) <= depth) break;
        el.hidden = !open;
      }
    });
  }
  /* A tree to find and pick one entry (a template, a folder…): a search field and a .pkm-tree (role=tree). `nodes`:
     [{ id, label, hint?, meta?, icon?, title?, search?, pickable = true, open?, children? }] — a node that cannot be
     picked shows as a .pkm-tree-group header (click toggles), the others as .pkm-tree-item rows (click picks; a chevron
     toggles their children). Keys: Up / Down / Home / End move, Right opens or goes to the first child, Left closes or
     goes to the parent (mirrored in RTL), Enter / Space picks (a header toggles), a printable key types into the search
     field. Typing filters by label, hint, id and `search`: matches stay with their ancestors (opened) and their subtree.
     `current` is highlighted (aria-selected, .active) and its ancestors open; `shortcuts` (sections { label, ids, hint?(id) },
     one or a list) list some entries again above the tree (e.g. frequently used, recommended), hidden while filtering or
     when empty; `restLabel` names the tree below them. Callbacks: onPick(id,
     node), onToggle(id, open), onFocus(node) (hover or keyboard focus: show details), decorate(row, node) (add row
     buttons; clicks on buttons and links inside a row are left to the view). Texts come translated from the view.
     Returns { el, update({ nodes, current, shortcuts }), filter(text), focus(), get query }. */
  function treePicker(host, options = {}) {
    let { nodes = [], current = null, shortcuts = null } = options;
    const { placeholder = "", label = "", empty = "", restLabel = "", search = true, onPick, onToggle, onFocus, decorate } = options;
    const opened = new Map();
    let query = "", focusKey = null, index = new Map();
    const el = document.createElement("div");
    el.className = "pkm-treepick";
    const input = document.createElement("input");
    input.className = "pkm-input pkm-treepick-search"; input.type = "search"; input.placeholder = placeholder; input.setAttribute("aria-label", placeholder || label);
    input.autocomplete = "off"; input.spellcheck = false;
    const list = document.createElement("ul");
    list.className = "pkm-tree pkm-treepick-list"; list.setAttribute("role", "tree"); if (label) list.setAttribute("aria-label", label);
    const none = document.createElement("div");
    none.className = "pkm-treepick-empty pkm-muted"; none.hidden = true; none.textContent = empty;
    if (search) el.append(input);
    el.append(list, none);
    host.replaceChildren(el);

    function reindex() {
      index = new Map();
      const walk = (list, parent, depth) => { for (const node of list) { index.set(node.id, { node, parent, depth }); walk(node.children ?? [], node.id, depth + 1); } };
      walk(nodes, null, 0);
      for (let id = index.get(current)?.parent; id; id = index.get(id)?.parent) if (!opened.has(id)) opened.set(id, true);
    }
    const isOpen = node => opened.has(node.id) ? opened.get(node.id) : !!node.open;
    const words = () => query.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (node, w) => { const text = [node.label, node.hint, node.id, node.search].filter(Boolean).join(" ").toLowerCase(); return w.every(x => text.includes(x)); };
    function row(node, depth, key, { shortcut = false, open = false, hint = node.hint } = {}) {
      const kids = !shortcut && !!node.children?.length, pickable = node.pickable !== false;
      const li = document.createElement("li");
      li.className = pickable ? "pkm-tree-item" : "pkm-tree-group";
      li.style.setProperty("--d", String(depth));
      li.setAttribute("role", "treeitem"); li.setAttribute("aria-level", String(depth + 1)); li.tabIndex = -1;
      li.dataset.key = key; li.dataset.nodeId = node.id;
      if (kids || !pickable) li.setAttribute("aria-expanded", String(open));
      if (pickable) {
        const on = node.id === current;
        li.setAttribute("aria-selected", String(on)); li.classList.toggle("active", on);
        const twisty = document.createElement("span");
        twisty.className = `pkm-treepick-twisty codicon codicon-${kids ? (open ? "chevron-down" : document.documentElement.dir === "rtl" ? "chevron-left" : "chevron-right") : "blank"}`;
        if (kids) twisty.dataset.toggle = "";
        li.append(twisty);
      }
      const title = document.createElement("span");
      title.className = "pkm-title";
      if (node.icon) { const icon = document.createElement("span"); icon.className = `codicon codicon-${node.icon}`; title.append(icon); }
      title.append(document.createTextNode(node.label ?? node.id));
      li.append(title);
      if (node.meta) { const meta = document.createElement("span"); meta.className = pickable ? "pkm-treepick-badge" : "pkm-count"; meta.textContent = node.meta; li.append(meta); }
      if (pickable && hint) { const line = document.createElement("span"); line.className = "pkm-meta"; line.textContent = hint; li.append(line); }
      if (node.title) li.title = node.title;
      decorate?.(li, node);
      return li;
    }
    function render() {
      const w = words(), out = [], hadFocus = list.contains(document.activeElement);
      const divider = text => { const li = document.createElement("li"); li.className = "pkm-tree-divider"; li.setAttribute("role", "separator"); li.textContent = text; return li; };
      if (!w.length) {
        let any = false;
        [shortcuts ?? []].flat().forEach((section, n) => {
          const ids = (section.ids ?? []).filter(id => index.has(id));
          if (!ids.length) return;
          any = true;
          out.push(divider(section.label ?? ""), ...ids.map(id => row(index.get(id).node, 0, `s${n}:${id}`, { shortcut: true, hint: section.hint?.(id) || index.get(id).node.hint })));
        });
        if (any && nodes.length) out.push(divider(restLabel));
      }
      // Filtering: a node shows when it, an ancestor or a descendant matches; ancestors of a match open.
      const shown = new Set(), forced = new Set();
      if (w.length) {
        const visit = (node, ancestorMatched) => {
          const self = matches(node, w);
          let any = self || ancestorMatched;
          for (const child of node.children ?? []) if (visit(child, self || ancestorMatched)) { any = true; forced.add(node.id); }
          if (any) shown.add(node.id);
          return any;
        };
        nodes.forEach(node => visit(node, false));
      }
      const walk = (list, depth) => {
        for (const node of list) {
          if (w.length && !shown.has(node.id)) continue;
          const open = w.length ? forced.has(node.id) || isOpen(node) : isOpen(node);
          out.push(row(node, depth, node.id, { open }));
          if (node.children?.length && open) walk(node.children, depth + 1);
        }
      };
      walk(nodes, 0);
      list.replaceChildren(...out);
      none.hidden = !w.length || !!list.querySelector("[role=treeitem]");
      const rows = items();
      const target = rows.find(r => r.dataset.key === focusKey) ?? rows.find(r => r.dataset.nodeId === current) ?? rows[0];
      if (target) target.tabIndex = 0;
      if (hadFocus) target?.focus({ preventScroll: true });
    }
    const items = () => [...list.querySelectorAll("[role=treeitem]")];
    function focusRow(r, scroll = true) {
      if (!r) return;
      for (const other of items()) other.tabIndex = -1;
      r.tabIndex = 0; focusKey = r.dataset.key; r.focus({ preventScroll: !scroll });
      if (scroll) r.scrollIntoView?.({ block: "nearest" });
    }
    function toggle(id, open) {
      const entry = index.get(id);
      if (!entry?.node.children?.length && entry?.node.pickable !== false) return;
      const next = open ?? !isOpen(entry.node);
      opened.set(id, next); onToggle?.(id, next);
      render();
    }
    function pick(r) {
      const entry = index.get(r.dataset.nodeId);
      if (!entry) return;
      if (entry.node.pickable === false) { focusKey = r.dataset.key; toggle(entry.node.id); list.querySelector(`[data-key="${CSS.escape(focusKey)}"]`)?.focus(); return; }
      onPick?.(entry.node.id, entry.node);
    }
    list.addEventListener("click", event => {
      const r = event.target.closest("[role=treeitem]");
      if (!r || !list.contains(r)) return;
      if (event.target.closest("[data-toggle]")) { event.stopPropagation(); focusKey = r.dataset.key; toggle(r.dataset.nodeId); list.querySelector(`[data-key="${CSS.escape(focusKey)}"]`)?.focus(); return; }
      if (event.target.closest("button, a, input, select, textarea, .pkm-tree-act")) return;
      pick(r);
    });
    list.addEventListener("focusin", event => { const r = event.target.closest?.("[role=treeitem]"); if (r) { focusKey = r.dataset.key; onFocus?.(index.get(r.dataset.nodeId)?.node); } });
    list.addEventListener("mouseover", event => { const r = event.target.closest?.("[role=treeitem]"); if (r) onFocus?.(index.get(r.dataset.nodeId)?.node); });
    list.addEventListener("keydown", event => {
      const r = event.target.closest?.("[role=treeitem]");
      if (!r || event.target !== r) return;
      const rows = items(), at = rows.indexOf(r), entry = index.get(r.dataset.nodeId), rtl = document.documentElement.dir === "rtl";
      const key = rtl && event.key === "ArrowRight" ? "ArrowLeft" : rtl && event.key === "ArrowLeft" ? "ArrowRight" : event.key;
      const shortcut = /^s\d+:/.test(r.dataset.key), open = r.getAttribute("aria-expanded") === "true", kids = !shortcut && (entry?.node.children?.length || entry?.node.pickable === false);
      let handled = true;
      if (key === "ArrowDown") focusRow(rows[at + 1]);
      else if (key === "ArrowUp") { if (at > 0) focusRow(rows[at - 1]); else if (search) input.focus(); }
      else if (key === "Home") focusRow(rows[0]);
      else if (key === "End") focusRow(rows.at(-1));
      else if (key === "ArrowRight") { if (kids && !open) toggle(entry.node.id, true), focusRow(list.querySelector(`[data-key="${CSS.escape(r.dataset.key)}"]`)); else if (kids) focusRow(rows[at + 1]); }
      else if (key === "ArrowLeft") {
        if (kids && open) { toggle(entry.node.id, false); focusRow(list.querySelector(`[data-key="${CSS.escape(r.dataset.key)}"]`)); }
        else if (!shortcut && entry?.parent) focusRow(list.querySelector(`[data-key="${CSS.escape(entry.parent)}"]`));
      } else if (key === "Enter" || key === " ") pick(r);
      else if (search && key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) { input.focus(); input.value += key; filter(input.value); }
      else handled = false;
      if (handled) { event.preventDefault(); event.stopPropagation(); }
    });
    input.addEventListener("input", () => filter(input.value));
    input.addEventListener("keydown", event => {
      if (event.key === "ArrowDown") { event.preventDefault(); focusRow(items()[0]); }
      else if (event.key === "Enter") {
        event.preventDefault();
        const first = items().find(r => index.get(r.dataset.nodeId)?.node.pickable !== false && (!query || matches(index.get(r.dataset.nodeId).node, words())));
        if (first) pick(first);
      } else if (event.key === "Escape" && input.value) { event.preventDefault(); event.stopPropagation(); input.value = ""; filter(""); }
    });
    function filter(text) { query = String(text ?? ""); if (input.value !== query) input.value = query; render(); }
    reindex(); render();
    return {
      el,
      update(next = {}) {
        if (next.nodes) nodes = next.nodes;
        if (next.current !== undefined) current = next.current;
        if (next.shortcuts !== undefined) shortcuts = next.shortcuts;
        reindex(); render();
      },
      filter,
      /** Focus the current entry (else the search field). */
      focus() { const r = items().find(x => x.dataset.nodeId === current && !/^s\d+:/.test(x.dataset.key)); if (r) focusRow(r); else (search ? input : items()[0])?.focus(); },
      get query() { return query; },
    };
  }
  /* A .pkm-nav-dock (e.g. Trash at the bottom of a tree pane): its .pkm-dock-row opens and closes the .pkm-dock-panel
     above it (click, Enter, Space; Escape closes and returns focus to the row). Buttons inside the row act on their own.
     onToggle(open) follows every change, so the view renders the panel's content when it opens.
     Returns { open(value = toggle), get isOpen }. */
  function dock(el, { onToggle } = {}) {
    const row = el.querySelector(".pkm-dock-row"), panel = el.querySelector(".pkm-dock-panel");
    let isOpen = row?.getAttribute("aria-expanded") === "true";
    const open = (value = !isOpen) => {
      isOpen = !!value;
      row?.setAttribute("aria-expanded", String(isOpen));
      if (panel) panel.hidden = !isOpen;
      onToggle?.(isOpen);
    };
    row?.addEventListener("click", event => { if (!event.target.closest("button, a, input, select")) open(); });
    row?.addEventListener("keydown", event => { if ((event.key === "Enter" || event.key === " ") && event.target === row) { event.preventDefault(); open(); } });
    el.addEventListener("keydown", event => { if (event.key === "Escape" && isOpen) { event.stopPropagation(); open(false); row?.focus(); } });
    return { open, get isOpen() { return isOpen; } };
  }
  /* Multi-selection of the rows of a .pkm-tree / .pkm-list (`rows` selector, `key(row)` its identity). Ctrl/Cmd+click
     toggles a row, Shift+click selects the visible range from the last clicked row (Ctrl+Shift adds it); in select mode
     (the list gets .selecting and its .pkm-select-check boxes show) a plain click toggles. A .pkm-select-check in a
     .pkm-tree-group header selects every row of that group (tri-state). Keys: Space / Ctrl+Space toggle the focused
     row, Shift+Space and Shift+Arrow extend, Arrows move, Ctrl+A selects all visible rows, Escape leaves select mode.
     Handled clicks and keys stop in the capture phase, so the view's own row handlers (open, collapse) do not run.
     A non-empty selection is always in select mode; leaving it clears the selection. Call sync() after re-rendering
     the rows; onChange(keys, mode) follows every change.
     A list that has only some of its rows in the DOM (PKM.virtualList: pass its `selection`) says what the DOM cannot:
     keys() the shown rows in order, groupKeys(header) the rows of a group, focus(key) shows and focuses a row, and
     optionally keep(key) whether a selected row still exists (default: it is in keys()). ignore: a selector for parts of
     a row (the details of an opened one) whose clicks are not for the selection. */
  function multiSelect(list, { rows = "[data-key]", key = row => row.dataset.key, onChange, keys: listed, groupKeys: listedGroup, focus: focusKey, keep, ignore } = {}) {
    const selected = new Set();
    let mode = false, anchor = null;
    const all = () => [...list.querySelectorAll(rows)];
    const visible = () => all().filter(row => !row.hidden);
    const shownKeys = () => (listed ? listed() : visible().map(key));
    const groupRows = group => {
      const out = [];
      for (let el = group.nextElementSibling; el && !el.classList.contains("pkm-tree-group"); el = el.nextElementSibling) if (el.matches(rows)) out.push(el);
      return out;
    };
    const keysOf = group => (listedGroup ? listedGroup(group) : groupRows(group).map(key));
    function sync() {
      if (selected.size) {
        const present = keep ? null : new Set(listed ? listed() : all().map(key));
        for (const k of selected) if (!(keep ? keep(k) : present.has(k))) selected.delete(k);
      }
      if (!selected.size && !mode) anchor = null;
      list.classList.toggle("selecting", mode);
      for (const row of all()) {
        const on = selected.has(key(row)), box = row.querySelector(":scope > .pkm-select-check");
        if (row.getAttribute("aria-selected") !== String(on)) row.setAttribute("aria-selected", String(on));
        if (box) box.checked = on;
      }
      for (const group of list.querySelectorAll(".pkm-tree-group")) {
        const box = group.querySelector(":scope > .pkm-select-check");
        if (!box) continue;
        const keys = keysOf(group), n = keys.filter(k => selected.has(k)).length;
        box.checked = !!keys.length && n === keys.length; box.indeterminate = n > 0 && n < keys.length; box.disabled = !keys.length;
      }
    }
    const changed = () => { if (selected.size) mode = true; sync(); onChange?.([...selected], mode); };
    const toggle = row => { const k = key(row); selected.has(k) ? selected.delete(k) : selected.add(k); anchor = k; };
    function extend(row, add) {
      const keys = shownKeys(), to = keys.indexOf(typeof row === "string" ? row : key(row));
      let from = keys.indexOf(anchor);
      if (from < 0) { from = to; anchor = keys[to] ?? null; }
      if (!add) selected.clear();
      for (const k of keys.slice(Math.min(from, to), Math.max(from, to) + 1)) selected.add(k);
    }
    const api = {
      get mode() { return mode; },
      get keys() { return [...selected]; },
      has: k => selected.has(k),
      /** Enter or leave select mode (leaving clears the selection). */
      setMode(on) { mode = !!on; if (!mode) { selected.clear(); anchor = null; } changed(); },
      /** Select (or unselect) these keys. */
      set(keys, on = true) { for (const k of keys) on ? selected.add(k) : selected.delete(k); mode = mode || on; changed(); },
      /** Keys of the rows under a .pkm-tree-group header. */
      groupKeys: keysOf,
      sync,
    };
    list.addEventListener("click", event => {
      const box = event.target.closest(".pkm-select-check"), row = event.target.closest(rows), group = event.target.closest(".pkm-tree-group");
      if (box && group && !row) {
        event.stopPropagation();
        const keys = api.groupKeys(group);
        return api.set(keys, !keys.every(k => selected.has(k)));
      }
      if (!row || !list.contains(row) || (!box && (event.target.closest("button, a, input, select, textarea") || ignore && event.target.closest(ignore)))) return;
      const add = event.ctrlKey || event.metaKey;
      if (!box && !add && !event.shiftKey && !mode) return;
      event.stopPropagation();
      if (!box) event.preventDefault();
      if (event.shiftKey) extend(row, add); else toggle(row);
      mode = true; changed();
    }, true);
    list.addEventListener("keydown", event => {
      if (event.key === "Escape" && mode) { event.stopPropagation(); return api.setMode(false); }
      const row = event.target.closest(rows);
      if (!row || event.target !== row) return;
      const add = event.ctrlKey || event.metaKey;
      if ((event.key === "a" || event.key === "A") && add && (mode || listed)) {
        event.preventDefault(); event.stopPropagation();
        return api.set(shownKeys());
      }
      if (listed && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        if (!event.shiftKey) return;   // the list itself moves the focus, also over its headings
        const shown = listed(), next = shown[shown.indexOf(key(row)) + (event.key === "ArrowDown" ? 1 : -1)];
        event.preventDefault();
        if (next === undefined) return;
        if (anchor === null) anchor = key(row);
        focusKey?.(next); extend(next, add); mode = true; changed();
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const shown = visible(), next = shown[shown.indexOf(row) + (event.key === "ArrowDown" ? 1 : -1)];
        if (!next) return;
        event.preventDefault(); next.focus();
        if (event.shiftKey) { if (anchor === null) anchor = key(row); extend(next, add); mode = true; changed(); }
        return;
      }
      if (event.key !== " " || (!mode && !add && !event.shiftKey)) return;
      event.preventDefault(); event.stopPropagation();
      if (event.shiftKey) extend(row, add); else toggle(row);
      mode = true; changed();
    }, true);
    return api;
  }
  /* A long list of which only the visible rows (plus `overscan`) are in the DOM. items: a flat array; key(item) its
     identity; heading(item) marks group headings (the heading of the rows on screen stays pinned at the top).
     render(item) returns an element or its HTML; update(el, item) patches it in place (without it, changed HTML replaces
     the row). rowHeight (number or item => number) is only the first guess: rows are measured and may differ and change.
     The rows are in normal flow with gaps between them, so a pinned heading is the real row, not a copy.
     Position and focus follow the keys when items change. One row is the tab stop; the controls of the others are
     reached with the arrows first, so Tab leaves the list. scroller: the element that scrolls (default: host);
     insetBottom(): the height of what covers its end (a sticky footer). */
  function virtualList(host, { items = [], key = item => item.key, heading = () => false, rowHeight = 28, render, update, overscan = 8, label, role = "tree", scroller = host, insetBottom = () => 0, onActivate, onToggle, onRender } = {}) {
    const CONTROLS = "button, a[href], input, select, textarea, summary, [tabindex]";
    const itemRole = role === "tree" ? "treeitem" : "listitem";
    const guess = item => (typeof rowHeight === "function" ? rowHeight(item) : rowHeight);
    const body = document.createElement("div");
    body.className = "pkm-vlist-body";
    host.classList.add("pkm-vlist");
    if (scroller === host) host.classList.add("scrolls");
    host.append(body);
    // A sticky row stops at the scroller's padding; the heading belongs on its edge.
    if (scroller !== host) body.style.setProperty("--pkm-vlist-top", `-${getComputedStyle(scroller).paddingTop}`);
    const attr = (el, name, value) => { if (el.getAttribute(name) !== String(value)) el.setAttribute(name, value); };
    attr(body, "role", role);
    if (label) attr(body, "aria-label", label);
    const heights = new Map(), rows = new Map(), gaps = [];
    let list = [], keys = [], index = new Map(), offsets = [0], heads = [], place = [], current = null, painting = false, frame = 0, dead = false;

    function measureAll() {
      offsets = new Array(list.length + 1);
      offsets[0] = 0;
      for (let i = 0; i < list.length; i++) offsets[i + 1] = offsets[i] + (heights.get(keys[i]) ?? guess(list[i]));
    }
    function setModel(next) {
      list = [...next]; keys = list.map(item => String(key(item))); index = new Map(keys.map((k, i) => [k, i]));
      if (index.size !== keys.length) throw new Error("PKM.virtualList: two items have the same key");
      for (const k of heights.keys()) if (!index.has(k)) heights.delete(k);
      heads = new Array(list.length); place = new Array(list.length);
      const sizes = new Map();
      let head = -1;
      for (let i = 0; i < list.length; i++) {
        const isHead = !!heading(list[i]);
        if (isHead) head = i;
        heads[i] = head;
        const set = isHead ? "headings" : head, at = (sizes.get(set) ?? 0) + 1;
        sizes.set(set, at); place[i] = { set, at, isHead };
      }
      for (const p of place) p.size = sizes.get(p.set);
      measureAll();
    }
    // The part of the list on screen, in the list's own coordinates.
    const view = () => {
      const outer = scroller.getBoundingClientRect(), top = outer.top + scroller.clientTop - body.getBoundingClientRect().top;
      return { top, height: scroller.clientHeight };
    };
    function at(y) {
      let lo = 0, hi = list.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (offsets[mid] <= y) lo = mid; else hi = mid - 1; }
      return Math.max(0, lo);
    }
    const holder = () => { const el = document.activeElement; return el && body.contains(el) ? el.closest(".pkm-vlist-row") : null; };
    // Controls of rows other than the current one leave the tab order (tabindex kept in data-vtab).
    function tabStops(row, on) {
      attr(row.el, "tabindex", on ? 0 : -1);
      for (const el of row.el.querySelectorAll(CONTROLS)) {
        if (on) { if (el.dataset.vtab !== undefined) { el.dataset.vtab ? el.setAttribute("tabindex", el.dataset.vtab) : el.removeAttribute("tabindex"); delete el.dataset.vtab; } }
        else if (el.dataset.vtab === undefined) { el.dataset.vtab = el.getAttribute("tabindex") ?? ""; el.setAttribute("tabindex", "-1"); }
      }
    }
    function dress(row, i) {
      const p = place[i], el = row.el;
      if (!el.classList.contains("pkm-vlist-row")) el.classList.add("pkm-vlist-row");
      if (el.classList.contains("pkm-vlist-head") !== p.isHead) el.classList.toggle("pkm-vlist-head", p.isHead);
      attr(el, "data-key", keys[i]); attr(el, "role", itemRole);
      attr(el, "aria-setsize", p.size); attr(el, "aria-posinset", p.at);
      if (role === "tree") attr(el, "aria-level", p.isHead || heads[i] < 0 ? 1 : 2);
      tabStops(row, keys[i] === current);
    }
    const make = out => {
      if (typeof out !== "string") return out;
      const tpl = document.createElement("template");
      tpl.innerHTML = out.trim();
      return tpl.content.firstElementChild;
    };
    function patch(row, item) {
      row.item = item;
      if (update) return void update(row.el, item);
      const out = render(item);
      if (typeof out === "string" && out === row.html) return;
      const active = document.activeElement, inside = row.el.contains(active);
      const spot = inside ? [...row.el.querySelectorAll(CONTROLS)].indexOf(active) : -1;
      const el = make(out);
      if (el !== row.el) { sizes.unobserve(row.el); row.el.replaceWith(el); row.el = el; sizes.observe(el); }
      row.html = typeof out === "string" ? out : null;
      if (inside && !el.contains(document.activeElement)) row.refocus = [...el.querySelectorAll(CONTROLS)][spot] ?? el;
    }
    // Where the user is: the first row below the pinned heading, and how far it is scrolled.
    function anchor() {
      const { top } = view();
      if (top <= 0 || !list.length) return null;
      const head = heads[at(top)], pinned = head >= 0 ? offsets[head + 1] - offsets[head] : 0;
      const i = at(top + pinned);
      return { i, key: keys[i], delta: top - offsets[i] };
    }
    function restore(mark) {
      const i = mark && index.get(mark.key);
      if (i === undefined || i === null) return;
      const move = offsets[i] + mark.delta - view().top;
      if (Math.abs(move) >= 1) scroller.scrollTop += move;
    }
    function lay(wanted) {
      const active = document.activeElement, held = holder();
      const nodes = [];
      let end = 0, used = 0;
      const gap = height => {
        const el = gaps[used] ?? (gaps[used] = Object.assign(document.createElement("div"), { className: "pkm-vlist-gap" }));
        used++;
        attr(el, "role", "presentation");
        const px = `${height}px`;
        if (el.style.height !== px) el.style.height = px;
        nodes.push(el);
      };
      for (const i of wanted) {
        if (i > end) gap(offsets[i] - offsets[end]);
        nodes.push(rows.get(keys[i]).el);
        end = i + 1;
      }
      if (end < list.length) gap(offsets[list.length] - offsets[end]);
      const keepNodes = new Set(nodes);
      for (const el of [...body.children]) if (!keepNodes.has(el)) el.remove();
      let cursor = body.firstChild;
      for (const el of nodes) { if (el === cursor) cursor = cursor.nextSibling; else body.insertBefore(el, cursor); }
      if (held?.isConnected && document.activeElement !== active) active.focus({ preventScroll: true });
    }
    function paint(mark = anchor()) {
      if (dead || painting) return;
      painting = true;
      let fresh = false;
      try {
        for (let round = 0; round < 4; round++) {
          const { top, height } = view(), wanted = new Set();
          if (list.length) {
            const first = at(Math.max(0, top)), last = at(Math.max(0, top + height));
            if (heads[first] >= 0) wanted.add(heads[first]);
            for (let i = Math.max(0, first - overscan); i <= Math.min(list.length - 1, last + overscan); i++) wanted.add(i);
            if (index.has(current)) wanted.add(index.get(current));
          }
          const order = [...wanted].sort((a, b) => a - b), used = new Set(order.map(i => keys[i])), added = [];
          for (const [k, row] of rows) if (!used.has(k)) { sizes.unobserve(row.el); rows.delete(k); }
          for (const i of order) {
            if (rows.has(keys[i])) continue;
            const out = render(list[i]), row = { el: make(out), item: list[i], html: typeof out === "string" ? out : null };
            rows.set(keys[i], row); dress(row, i); added.push(row); sizes.observe(row.el);
          }
          fresh ||= added.length > 0;
          lay(order);
          if (!measure()) break;
          measureAll(); lay(order); restore(mark);
        }
      } finally { painting = false; }
      if (fresh) onRender?.();
    }
    function measure() {
      let changed = false;
      for (const [k, row] of rows) {
        const height = row.el.getBoundingClientRect().height, i = index.get(k);
        if (height && i !== undefined && Math.abs(height - (offsets[i + 1] - offsets[i])) > 0.1) { heights.set(k, height); changed = true; }
      }
      return changed;
    }
    const later = () => { if (!frame && !dead) frame = requestAnimationFrame(() => { frame = 0; const mark = anchor(); if (measure()) { measureAll(); lay([...rows.keys()].map(k => index.get(k)).sort((a, b) => a - b)); restore(mark); } paint(mark); }); };
    const sizes = new ResizeObserver(later);
    sizes.observe(scroller);

    function setCurrent(k) {
      if (k === current) return;
      const before = rows.get(current);
      current = k;
      if (before) tabStops(before, false);
      if (rows.has(k)) tabStops(rows.get(k), true);
    }
    // The row that takes the place of one that went away: next or previous in its group, then the heading, then any.
    function successor(i, oldKeys, oldHeads) {
      const head = oldHeads[i], same = j => j !== head && oldHeads[j] === head && index.has(oldKeys[j]);
      for (let j = i; j < oldKeys.length && oldHeads[j] === head; j++) if (same(j)) return oldKeys[j];
      for (let j = i - 1; j >= 0 && oldHeads[j] === head; j--) if (same(j)) return oldKeys[j];
      if (head >= 0 && index.has(oldKeys[head])) return oldKeys[head];
      for (let j = i; j < oldKeys.length; j++) if (index.has(oldKeys[j])) return oldKeys[j];
      for (let j = i - 1; j >= 0; j--) if (index.has(oldKeys[j])) return oldKeys[j];
      return keys[0] ?? null;
    }
    function setItems(next) {
      const mark = list.length ? anchor() : null, focused = !!holder();
      const oldKeys = keys, oldHeads = heads, oldIndex = index;
      setModel(next);
      if (mark && !index.has(mark.key)) {
        const k = successor(mark.i, oldKeys, oldHeads);
        mark.key = k; mark.delta = heads[index.get(k)] === index.get(k) ? 0 : mark.delta;
      }
      let moved = false;
      if (!index.has(current)) { current = oldIndex.has(current) ? successor(oldIndex.get(current), oldKeys, oldHeads) : keys[0] ?? null; moved = focused; }
      for (const [k, row] of rows) {
        const i = index.get(k);
        if (i === undefined) continue;
        if (row.item !== list[i]) patch(row, list[i]);
        dress(row, i);
      }
      settle(mark);
      if (moved && current !== null) rows.get(current)?.el.focus({ preventScroll: true });
    }
    function settle(mark) {
      // Rows that stay are measured before the gaps are laid, so that the marked row does not move even for one frame.
      if (measure()) measureAll();
      const order = [...rows.keys()].filter(k => index.has(k)).map(k => index.get(k)).sort((a, b) => a - b);
      for (const [k, row] of rows) if (!index.has(k)) { sizes.unobserve(row.el); rows.delete(k); }
      lay(order); restore(mark); paint(mark ?? null);
      for (const row of rows.values()) if (row.refocus) { row.refocus.focus({ preventScroll: true }); delete row.refocus; }
    }
    function refresh(which) {
      const mark = anchor();
      for (const k of which ?? [...rows.keys()]) {
        const row = rows.get(String(k)), i = index.get(String(k));
        if (row && i !== undefined) { patch(row, list[i]); dress(row, i); }
      }
      settle(mark);
    }
    function scrollTo(k, { align = "nearest" } = {}) {
      const i = index.get(String(k));
      if (i === undefined) return false;
      for (let round = 0; round < 4; round++) {
        const { top, height: whole } = view(), height = whole - insetBottom(), head = heads[i], pinned = head >= 0 && head !== i ? offsets[head + 1] - offsets[head] : 0;
        const start = offsets[i] - pinned, end = offsets[i + 1];
        const to = align === "start" || start < top || end - start > height ? start : end > top + height ? end - height : top;
        if (Math.abs(to - top) < 1) break;
        const before = scroller.scrollTop;
        scroller.scrollTop += to - top;
        paint(null);
        if (scroller.scrollTop === before) break;
      }
      paint();
      return true;
    }
    function focus(k) {
      if (!index.has(String(k))) return false;
      setCurrent(String(k)); scrollTo(k);
      rows.get(String(k))?.el.focus({ preventScroll: true });
      return true;
    }
    const onScroll = () => paint();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    body.addEventListener("focusin", event => { const row = event.target.closest(".pkm-vlist-row"); if (row) setCurrent(row.dataset.key); });
    body.addEventListener("keydown", event => {
      const row = event.target.closest?.(".pkm-vlist-row");
      if (!row || event.target !== row || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      const i = index.get(row.dataset.key), item = list[i], page = Math.max(1, Math.floor(scroller.clientHeight / guess(item)) - 1);
      const forward = root.dir === "rtl" ? "ArrowLeft" : "ArrowRight", back = root.dir === "rtl" ? "ArrowRight" : "ArrowLeft";
      const go = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: list.length - 1, PageDown: Math.min(list.length - 1, i + page), PageUp: Math.max(0, i - page) }[event.key];
      if (go !== undefined) { event.preventDefault(); if (go >= 0 && go < list.length) focus(keys[go]); return; }
      const open = row.getAttribute("aria-expanded");
      if (event.key === forward) { event.preventDefault(); if (open === "false") onToggle?.(item, true); else if (open === "true" && place[i].isHead && heads[i + 1] === i) focus(keys[i + 1]); return; }
      if (event.key === back) { event.preventDefault(); if (open === "true") onToggle?.(item, false); else if (heads[i] >= 0 && heads[i] !== i) focus(keys[heads[i]]); return; }
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onActivate?.(item, event); }
    });
    setModel(items); current = keys[0] ?? null; paint(null);
    return {
      setItems, refresh, scrollTo, focus,
      /** The row's element while it is in the DOM. */
      element: k => rows.get(String(k))?.el ?? null,
      get current() { return current; },
      get items() { return list; },
      /** Options for PKM.multiSelect(host, { ...list.selection, onChange }). */
      selection: {
        rows: ".pkm-vlist-row:not(.pkm-vlist-head)",
        keys: () => keys.filter((_, i) => !place[i].isHead),
        groupKeys: el => { const head = index.get(el.dataset.key); return keys.filter((_, i) => heads[i] === head && i !== head); },
        focus,
      },
      destroy() { dead = true; cancelAnimationFrame(frame); sizes.disconnect(); scroller.removeEventListener("scroll", onScroll); body.remove(); host.classList.remove("pkm-vlist", "scrolls"); rows.clear(); },
    };
  }
  // .pkm-flow: draw the links of a layered graph. edges = [{ from, to, loop? }] by the nodes' data-node; call after layout.
  function flow(container, edges) {
    let svg = container.querySelector(":scope > svg");
    if (!svg) { svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); container.prepend(svg); }
    const box = container.getBoundingClientRect(), rtl = root.dir === "rtl";
    const at = id => container.querySelector(`[data-node="${CSS.escape(id)}"]`)?.getBoundingClientRect();
    const x = (r, end) => (end !== rtl ? r.right : r.left) - box.left + container.scrollLeft;
    const y = r => r.top + r.height / 2 - box.top + container.scrollTop;
    svg.setAttribute("width", String(container.scrollWidth)); svg.setAttribute("height", String(container.scrollHeight));
    svg.innerHTML = edges.map(e => {
      const a = at(e.from), b = at(e.to);
      if (!a || !b) return "";
      const x1 = x(a, true), y1 = y(a), x2 = x(b, false), y2 = y(b), bend = (x2 - x1) / 2;
      return `<path class="${e.loop ? "loop" : ""}" d="M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}"/>`;
    }).join("");
  }
  function toast(text, { icon = "info", ms = 5000 } = {}) {
    document.querySelector(".pkm-toast")?.remove();
    const el = document.createElement("div");
    el.className = "pkm-toast"; el.setAttribute("role", "status");
    el.innerHTML = `<span class="codicon codicon-${icon}"></span><span></span>`;
    el.lastChild.textContent = text;
    document.body.append(el);
    setTimeout(() => el.remove(), ms);
    return el;
  }
  // Chart colors for any library (SVG, canvas, ForceGraph…): series palette, axis, grid, font.
  const chart = {
    theme() {
      const cs = getComputedStyle(root), v = n => cs.getPropertyValue(n).trim();
      return {
        palette: [1, 2, 3, 4, 5, 6, 7, 8].map(i => v(`--pkm-chart-${i}`)),
        status: { ok: v("--pkm-ok"), info: v("--pkm-info"), warn: v("--pkm-warn"), err: v("--pkm-err"), idle: v("--pkm-idle") },
        tiers: { short: v("--pkm-tier-short"), mid: v("--pkm-tier-mid"), long: v("--pkm-tier-long") },
        axis: v("--pkm-chart-axis"), grid: v("--pkm-chart-grid"), fg: v("--pkm-fg"), bg: v("--pkm-bg"),
        font: v("--pkm-font"), fontSize: v("--pkm-fs-xs"),
      };
    },
    /* Shares of a whole as a ring (.pkm-donut): segments [{ value, status, label }] (status: ok info warn err idle accent)
       and an optional centre figure { value, label }; each segment's title is its label (already translated). */
    donut(el, segments, center = {}) {
      const NS = "http://www.w3.org/2000/svg", total = segments.reduce((s, x) => s + Math.max(0, +x.value || 0), 0);
      el.classList.add("pkm-donut");
      const svg = document.createElementNS(NS, "svg");
      svg.setAttribute("viewBox", "0 0 42 42");
      svg.setAttribute("aria-hidden", "true");
      const ring = cls => { const c = document.createElementNS(NS, "circle"); c.setAttribute("cx", "21"); c.setAttribute("cy", "21"); c.setAttribute("r", "15.915"); if (cls) c.setAttribute("class", cls); return c; };
      svg.append(ring(""));
      let at = 0;
      for (const x of segments) {
        const share = total ? Math.max(0, +x.value || 0) / total * 100 : 0;
        if (!share) continue;
        const c = ring(x.status ?? "accent");
        c.setAttribute("stroke-dasharray", `${share} ${100 - share}`);
        c.setAttribute("stroke-dashoffset", String(-at));
        if (x.label) { const title = document.createElementNS(NS, "title"); title.textContent = x.label; c.append(title); }
        svg.append(c);
        at += share;
      }
      const label = document.createElement("span"), b = document.createElement("b"), small = document.createElement("small");
      b.textContent = center.value ?? "";
      small.textContent = center.label ?? "";
      label.append(b, small);
      el.replaceChildren(svg, label);
      return el;
    },
    /* A trend in a line (.pkm-spark): values oldest first (null = a gap), scaled to [0, max ?? the largest value]. Returns
       an <svg> to place anywhere; `status` colors it, `label` (translated) is its accessible name. */
    spark(values, { max, status, label } = {}) {
      const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg");
      svg.setAttribute("class", `pkm-spark${status ? ` ${status}` : ""}`);
      svg.setAttribute("viewBox", "0 0 100 24");
      svg.setAttribute("preserveAspectRatio", "none");
      if (label) { svg.setAttribute("role", "img"); svg.setAttribute("aria-label", label); } else svg.setAttribute("aria-hidden", "true");
      const nums = values.filter(v => Number.isFinite(v));
      // Without a fixed maximum, leave headroom so a flat series is a line, not a filled block.
      const top = Number.isFinite(max) && max > 0 ? Math.max(max, ...nums) : Math.max(...nums, 1e-9) * 1.25;
      const n = Math.max(values.length - 1, 1);
      const rtl = document.documentElement.dir === "rtl";
      let line = "", area = "", run = [];
      const flush = () => {
        if (!run.length) return;
        line += run.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join(" ") + " ";
        area += `M${run[0][0]} 24 ` + run.map(([x, y]) => `L${x} ${y}`).join(" ") + ` L${run[run.length - 1][0]} 24 Z `;
        run = [];
      };
      values.forEach((v, i) => {
        if (!Number.isFinite(v)) return flush();
        const x = +((rtl ? n - i : i) / n * 100).toFixed(2), y = +(23 - Math.min(v, top) / top * 21).toFixed(2);
        run.push([x, y]);
      });
      flush();
      for (const [cls, d] of [["area", area], ["line", line]]) {
        if (!d) continue;
        const path = document.createElementNS(NS, "path");
        path.setAttribute("class", cls);
        path.setAttribute("d", d.trim());
        svg.append(path);
      }
      return svg;
    },
  };

  /* ── 3D point cloud ── PKM.pointCloud(canvas, options) draws points in 3D on a 2D canvas inside a .pkm-cloud frame
     (the User Profile's memory cloud, the Research map). Drag rotates, Shift/right/middle drag pans, the wheel zooms;
     with the canvas focused, arrows rotate, + / − zoom, 0 resets and Escape clears the selection. A click selects
     (onSelect(id | null)). Colors come from PKM.chart.theme(); with prefers-reduced-motion nothing spins or animates.
     options: points [{ id, x, y, z, group }], look(point, theme) → { color, alpha, r, ring } | null (hidden),
     tooltip(point) → HTML | null, onSelect, links: "group" (faint lines inside a group), edges [[id, id]], spin,
     glow (default: up to 800 points). Returns { setPoints, setEdges, paint, select, fit, reset, setSpin, theme, projected },
     also kept as canvas.pkmCloud. */
  function pointCloud(canvas, o = {}) {
    const ctx = canvas.getContext("2d"), frame = canvas.parentElement;
    let points = [], edges = [], yaw = 0.6, pitch = -0.25, zoom = 1, pan = [0, 0], center = [0, 0, 0], unit = 1;
    let theme = chart.theme(), drag = null, raf = 0, hover = null, selected = null, spin = !!o.spin, tween = null, drawn = [];
    const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
    let tip = null;
    if (o.tooltip) { tip = document.createElement("div"); tip.className = "pkm-cloud-tip"; tip.hidden = true; frame.append(tip); }
    if (!canvas.hasAttribute("tabindex")) canvas.tabIndex = 0;
    if (o.points) points = o.points;
    if (o.edges) edges = o.edges;
    function project(n, w, h) {
      const px = (n.x - center[0]) * unit, py = (n.y - center[1]) * unit, pz = (n.z - center[2]) * unit;
      const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
      const x = px * cy - pz * sy, z1 = px * sy + pz * cy, y = py * cp - z1 * sp, z = py * sp + z1 * cp;
      const s = 600 / (600 + z) * zoom * Math.min(w, h) / 460;
      return { x: w / 2 + pan[0] + x * s, y: h / 2 + pan[1] + y * s, z, s };
    }
    const look = n => (o.look ? o.look(n, theme) : { color: theme.palette[0], alpha: 1, r: 3 });
    function paint() {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(draw);
    }
    function draw() {
      const dpr = devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      let moving = false;
      if (tween) {
        const k = Math.min(1, (performance.now() - tween.start) / 350), e = 1 - (1 - k) ** 3;
        center = tween.from.center.map((v, i) => v + (tween.to.center[i] - v) * e); unit = tween.from.unit + (tween.to.unit - tween.from.unit) * e;
        if (k >= 1) tween = null; else moving = true;
      }
      const pts = [], byId = new Map();
      for (const n of points) {
        const l = look(n);
        if (!l) continue;
        const q = { n, l, ...project(n, w, h) };
        if (q.z < -540) continue; // behind the viewer (a close-up fit)
        pts.push(q); byId.set(n.id, q);
      }
      ctx.strokeStyle = theme.grid; ctx.lineWidth = 1; ctx.globalAlpha = .5;
      if (o.links === "group") {
        const last = new Map();
        for (const q of pts) { const prev = last.get(q.n.group); if (prev) { ctx.beginPath(); ctx.moveTo(prev.x, prev.y); ctx.lineTo(q.x, q.y); ctx.stroke(); } last.set(q.n.group, q); }
      }
      for (const [a, b] of edges) {
        const p = byId.get(a), q = byId.get(b);
        if (p && q) { ctx.globalAlpha = .5 * Math.min(p.l.alpha, q.l.alpha); ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke(); }
      }
      pts.sort((a, b) => b.z - a.z);
      const glow = o.glow ?? pts.length <= 800;
      for (const q of pts) {
        const l = q.l, r = l.r * q.s * 1.4;
        q.r = r;
        ctx.globalAlpha = l.alpha; ctx.fillStyle = l.color; ctx.shadowColor = l.color; ctx.shadowBlur = glow ? r * 3 : 0;
        ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, Math.PI * 2); ctx.fill();
        ctx.shadowBlur = 0;
        if (l.ring) { ctx.globalAlpha = Math.max(.3, l.alpha); ctx.strokeStyle = l.ring; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(q.x, q.y, r + 3, 0, Math.PI * 2); ctx.stroke(); }
        if (selected === q.n.id || hover === q.n.id) { ctx.globalAlpha = 1; ctx.strokeStyle = theme.fg; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(q.x, q.y, r + 6, 0, Math.PI * 2); ctx.stroke(); }
      }
      ctx.globalAlpha = 1;
      drawn = pts;
      const spinning = spin && !drag && !reduced();
      if (spinning) yaw += .0025;
      if (spinning || moving) raf = requestAnimationFrame(draw);
    }
    function pick(event) {
      const rect = canvas.getBoundingClientRect(), x = event.clientX - rect.left, y = event.clientY - rect.top;
      let best = null, dist = Infinity;
      for (const q of drawn) { const d = Math.hypot(q.x - x, q.y - y); if (d < Math.max(8, q.r + 4) && d < dist) { best = q; dist = d; } }
      return best && { point: best.n, mx: x, my: y };
    }
    const choose = id => { selected = id; o.onSelect?.(id); paint(); };
    canvas.addEventListener("pointerdown", e => {
      drag = { x: e.clientX, y: e.clientY, moved: false, pan: e.shiftKey || e.button === 1 || e.button === 2 };
      canvas.setPointerCapture(e.pointerId); canvas.classList.add("dragging");
    });
    canvas.addEventListener("contextmenu", e => e.preventDefault());
    canvas.addEventListener("pointermove", e => {
      if (drag) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true;
        if (drag.pan) { pan[0] += dx; pan[1] += dy; }
        else { yaw += dx * .008; pitch = Math.max(-1.4, Math.min(1.4, pitch + dy * .008)); }
        drag.x = e.clientX; drag.y = e.clientY; paint();
        return;
      }
      const q = pick(e);
      hover = q?.point.id ?? null;
      if (tip) {
        const html = q ? o.tooltip(q.point) : null;
        tip.hidden = !html;
        if (html) {
          tip.innerHTML = html;
          // Pointer coordinates are physical (left/top) in either direction.
          tip.style.left = `${Math.max(4, Math.min(q.mx + 14, canvas.clientWidth - 290))}px`;
          tip.style.top = `${q.my + 14}px`;
        }
      }
      if (!spin || reduced()) paint();
    });
    canvas.addEventListener("pointerup", e => {
      const moved = drag?.moved; drag = null; canvas.classList.remove("dragging");
      if (!moved && e.button === 0) { const q = pick(e); choose(q ? q.point.id : null); }
      paint();
    });
    canvas.addEventListener("pointerleave", () => { hover = null; if (tip) tip.hidden = true; paint(); });
    canvas.addEventListener("wheel", e => { e.preventDefault(); zoom = Math.max(.2, Math.min(8, zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1))); paint(); }, { passive: false });
    canvas.addEventListener("keydown", e => {
      const step = { ArrowLeft: [-.1, 0], ArrowRight: [.1, 0], ArrowUp: [0, -.1], ArrowDown: [0, .1] }[e.key];
      if (step) { yaw += step[0]; pitch = Math.max(-1.4, Math.min(1.4, pitch + step[1])); }
      else if (e.key === "+" || e.key === "=") zoom = Math.min(8, zoom * 1.1);
      else if (e.key === "-") zoom = Math.max(.2, zoom / 1.1);
      else if (e.key === "0") api.reset();
      else if (e.key === "Escape" && selected !== null) choose(null);
      else return;
      e.preventDefault(); paint();
    });
    new ResizeObserver(paint).observe(canvas);
    addEventListener("message", e => { if (e.data?.type === "pkm.theme") setTimeout(() => { theme = chart.theme(); paint(); }); });
    const api = {
      setPoints(list) { points = list ?? []; paint(); },
      setEdges(list) { edges = list ?? []; paint(); },
      paint,
      select(id) { selected = id ?? null; paint(); },
      setSpin(on) { spin = !!on; paint(); },
      get theme() { return theme; },
      /** Center and scale the view on the points with these ids (all when omitted); animated unless reduced motion. */
      fit(ids) {
        const set = ids ? new Set(ids) : null, chosen = points.filter(n => !set || set.has(n.id));
        if (!chosen.length) return;
        const c = [0, 1, 2].map(i => chosen.reduce((s, n) => s + [n.x, n.y, n.z][i], 0) / chosen.length);
        const radius = Math.max(1e-6, ...chosen.map(n => Math.hypot(n.x - c[0], n.y - c[1], n.z - c[2])));
        const to = { center: c, unit: 190 / radius };
        zoom = 1; pan = [0, 0];
        if (reduced()) { center = to.center; unit = to.unit; tween = null; } else tween = { start: performance.now(), from: { center, unit }, to };
        paint();
      },
      reset() { yaw = .6; pitch = -.25; zoom = 1; pan = [0, 0]; paint(); },
      /** Where the points were drawn last (back to front): [{ id, x, y, r }] in CSS pixels of the canvas. */
      projected: () => drawn.map(q => ({ id: q.n.id, x: q.x, y: q.y, r: q.r })),
    };
    canvas.pkmCloud = api;
    return api;
  }

  /* ── Context menu ── PKM.menu.context(target, items, at?) opens a .pkm-menu.pkm-context at the pointer (or under the
     target for the keyboard); PKM.menu.bind(container, selector, build) wires right-click, Shift+F10 and the ContextMenu
     key for the elements matching selector. items: [{ label, icon, run, disabled, danger, checked, keys, items }, "-"].
     Labels are already translated. The browser's own menu stays wherever build returns nothing and in text fields. */
  const textField = el => el?.closest?.("input:not([type=checkbox]):not([type=radio]):not([type=button]), textarea, select, [contenteditable]:not([contenteditable=false])");
  let openMenus = [], menuOrigin = null, closeListeners = null, menuClosed = null;
  function closeMenus(level = 0, { focus = false } = {}) {
    for (const m of openMenus.splice(level)) m.remove();
    if (level) openMenus[level - 1]?.querySelector('[aria-expanded="true"]')?.setAttribute("aria-expanded", "false");
    if (!openMenus.length) {
      if (closeListeners) { closeListeners(); closeListeners = null; }
      if (menuClosed) { const fn = menuClosed; menuClosed = null; fn(); }
      if (focus && menuOrigin?.isConnected) menuOrigin.focus({ preventScroll: true });
      menuOrigin = null;
    }
  }
  const menuButtons = menu => [...menu.querySelectorAll(":scope > button:not(:disabled)")];
  function place(menu, x, y, flip) {
    // Mirror in RTL: the menu grows toward the start side (left) of the pointer. Clamp to the viewport.
    const r = menu.getBoundingClientRect(), w = innerWidth, h = innerHeight, rtl = root.dir === "rtl";
    let left = rtl ? x - r.width : x;
    if (left + r.width > w - 4) left = flip != null ? flip - r.width : w - 4 - r.width;
    if (left < 4) left = flip != null && rtl ? flip : 4;
    let top = y;
    if (top + r.height > h - 4) top = Math.max(4, h - 4 - r.height);
    menu.style.left = `${Math.round(Math.max(4, Math.min(left, w - 4 - r.width)))}px`;
    menu.style.top = `${Math.round(top)}px`;
  }
  function buildMenu(items, level) {
    const menu = document.createElement("div");
    menu.className = "pkm-menu pkm-context";
    menu.setAttribute("role", "menu");
    menu.tabIndex = -1;
    const visible = items.filter(Boolean).filter((it, i, all) => it !== "-" || (i > 0 && i < all.length - 1 && all[i - 1] !== "-"));
    for (const it of visible) {
      if (it === "-" || it.separator) { const hr = document.createElement("hr"); hr.setAttribute("role", "separator"); menu.append(hr); continue; }
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", it.checked !== undefined ? "menuitemcheckbox" : "menuitem");
      if (it.checked !== undefined) b.setAttribute("aria-checked", String(!!it.checked));
      if (it.danger) b.classList.add("danger");
      if (it.id) b.dataset.id = it.id;
      b.disabled = !!it.disabled;
      const icon = document.createElement("span");
      icon.className = `codicon codicon-${it.checked ? "check" : it.icon || "blank"}`;
      icon.setAttribute("aria-hidden", "true");
      const label = document.createElement("span");
      label.className = "pkm-title"; label.textContent = it.label;
      if (it.hint) {
        // An item that explains itself: the label, then one plain line under it.
        const text = document.createElement("span"), hint = document.createElement("span");
        text.className = "pkm-menu-text"; hint.className = "pkm-menu-hint"; hint.textContent = it.hint;
        text.append(label, hint);
        b.append(icon, text);
      } else b.append(icon, label);
      if (it.keys) { const k = document.createElement("kbd"); k.textContent = it.keys; b.append(k); }
      if (it.items?.length) {
        b.setAttribute("aria-haspopup", "menu"); b.setAttribute("aria-expanded", "false");
        const chevron = document.createElement("span");
        chevron.className = "codicon codicon-chevron-right pkm-sub"; chevron.setAttribute("aria-hidden", "true");
        b.append(chevron);
        const sub = () => openSub(b, it.items, level + 1);
        b.addEventListener("click", sub);
        b.addEventListener("pointerenter", sub);
      } else {
        b.addEventListener("pointerenter", () => closeMenus(level + 1));
        b.addEventListener("click", () => {
          closeMenus(0, { focus: true });
          Promise.resolve().then(() => it.run?.()).catch(error => toast(error?.message ?? String(error), { icon: "error" }));
        });
      }
      menu.append(b);
    }
    menu.addEventListener("keydown", event => menuKey(event, menu, level));
    menu.addEventListener("contextmenu", event => event.preventDefault());
    return menu;
  }
  function openSub(button, items, level) {
    button.dataset.subId ||= String(Math.random()).slice(2);
    if (openMenus[level] && openMenus[level].dataset.owner === button.dataset.subId) return openMenus[level];
    closeMenus(level);
    const sub = buildMenu(items, level);
    sub.dataset.owner = button.dataset.subId;
    document.body.append(sub);
    openMenus.push(sub);
    button.setAttribute("aria-expanded", "true");
    const r = button.getBoundingClientRect(), rtl = root.dir === "rtl";
    place(sub, rtl ? r.left + 2 : r.right - 2, r.top - 4, rtl ? r.right - 2 : r.left + 2);
    return sub;
  }
  function menuKey(event, menu, level) {
    const buttons = menuButtons(menu), i = buttons.indexOf(document.activeElement), rtl = root.dir === "rtl";
    const go = n => buttons[(n + buttons.length) % buttons.length]?.focus();
    const into = rtl ? "ArrowLeft" : "ArrowRight", back = rtl ? "ArrowRight" : "ArrowLeft";
    if (event.key === "ArrowDown") go(i + 1);
    else if (event.key === "ArrowUp") go(i < 0 ? -1 : i - 1);
    else if (event.key === "Home") go(0);
    else if (event.key === "End") go(-1);
    else if (event.key === into && buttons[i]?.getAttribute("aria-haspopup")) { buttons[i].click(); menuButtons(openMenus[level + 1])[0]?.focus(); }
    else if ((event.key === back || event.key === "Escape") && level > 0) { const owner = openMenus[level - 1].querySelector('[aria-expanded="true"]'); closeMenus(level); owner?.focus(); }
    else if (event.key === "Escape" || event.key === "Tab") closeMenus(0, { focus: true });
    else if (event.key.length === 1 && /\S/.test(event.key)) {
      // Type-ahead: the next item whose label starts with the letter.
      const k = event.key.toLocaleLowerCase(), order = [...buttons.slice(i + 1), ...buttons.slice(0, i + 1)];
      order.find(b => b.textContent.trim().toLocaleLowerCase().startsWith(k))?.focus();
    } else return;
    event.preventDefault(); event.stopPropagation();
  }
  function contextMenu(target, items, at, { className = "", focusFirst = false, onClose = null } = {}) {
    closeMenus();
    const list = (items ?? []).filter(Boolean);
    if (!list.some(it => it !== "-")) return null;
    menuOrigin = document.activeElement && document.activeElement !== document.body ? document.activeElement : target;
    const menu = buildMenu(list, 0);
    if (className) menu.classList.add(...className.split(/\s+/).filter(Boolean));
    menuClosed = onClose;
    document.body.append(menu);
    openMenus.push(menu);
    let x = at?.clientX ?? at?.x, y = at?.clientY ?? at?.y;
    const keyboard = x == null;
    if (keyboard) { const r = target.getBoundingClientRect(); x = root.dir === "rtl" ? r.right - 8 : r.left + 8; y = Math.min(r.bottom, r.top + 24); }
    place(menu, x, y);
    (keyboard || focusFirst ? menuButtons(menu)[0] : menu).focus({ preventScroll: true });
    const inside = event => event.target instanceof Node && openMenus.some(m => m.contains(event.target));
    const outside = event => { if (!inside(event)) closeMenus(); };
    const blur = () => closeMenus();
    addEventListener("pointerdown", outside, true);
    addEventListener("scroll", outside, true);
    addEventListener("blur", blur);
    addEventListener("resize", blur);
    closeListeners = () => {
      removeEventListener("pointerdown", outside, true); removeEventListener("scroll", outside, true);
      removeEventListener("blur", blur); removeEventListener("resize", blur);
    };
    return { element: menu, close: () => closeMenus() };
  }
  function bindMenu(container, selector, build) {
    const open = (el, event) => {
      const items = build(el, event);
      if (!items || !items.filter(Boolean).some(it => it !== "-")) return false;
      contextMenu(el, items, event.type === "contextmenu" ? event : undefined);
      return true;
    };
    const find = event => (selector ? event.target.closest?.(selector) : container);
    let byKey = 0;
    container.addEventListener("contextmenu", event => {
      // The ContextMenu key / Shift+F10 also fire a contextmenu event after the keydown that opened the menu.
      if (Date.now() - byKey < 400 && openMenus.length) { event.preventDefault(); return; }
      if (textField(event.target) || event.defaultPrevented) return;
      const el = find(event);
      if (!el || !container.contains(el)) return;
      if (open(el, event)) { event.preventDefault(); event.stopPropagation(); }
    });
    container.addEventListener("keydown", event => {
      if (!(event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) || textField(event.target)) return;
      const el = find(event);
      if (!el || !container.contains(el)) return;
      if (open(el, { type: "keydown" })) { byKey = Date.now(); event.preventDefault(); event.stopPropagation(); }
    });
    return container;
  }
  // The items of a row's own buttons (e.g. its .pkm-row-actions): label = visible text, else title / aria-label; the codicon,
  // disabled state; danger for .danger or a trash / close icon. Running an item clicks the button.
  function buttonItems(scope, selector = ".pkm-row-actions button, .pkm-btn") {
    return [...scope.querySelectorAll(selector)].filter(b => !b.hidden && b.closest("[hidden]") === null).map(b => {
      const icon = /codicon-([\w-]+)/.exec(b.querySelector(".codicon")?.className ?? "")?.[1];
      return { label: b.textContent.trim() || b.title || b.getAttribute("aria-label"), icon, disabled: b.disabled,
        danger: b.classList.contains("danger") || icon === "trash", run: () => b.click() };
    }).filter(it => it.label);
  }
  const menu = Object.freeze({ context: contextMenu, bind: bindMenu, buttons: buttonItems, close: () => closeMenus() });

  /* ── Toolbar overflow ── PKM.overflow(bar): buttons that do not fit on one line move, from the end, into a "…" button's
     menu (VS Code's toolbar). The bar keeps one line (`.pkm-overflow-bar`); its other items shrink first. */
  function overflow(bar, selector = ".pkm-btn") {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "pkm-btn icon pkm-overflow";
    more.hidden = true;
    more.setAttribute("aria-haspopup", "menu");
    more.innerHTML = '<span class="codicon codicon-ellipsis"></span>';
    bar.classList.add("pkm-overflow-bar");
    bar.append(more);
    const label = () => { more.title = t("pkm.ui.more"); more.setAttribute("aria-label", more.title); };
    const fits = () => bar.scrollWidth <= bar.clientWidth + 1;
    const fit = () => {
      if (!bar.clientWidth) return;
      const list = [...bar.querySelectorAll(selector)].filter(b => b !== more);
      for (const b of list) b.classList.remove("pkm-overflowed");
      more.hidden = true;
      if (fits()) return;
      more.hidden = false;
      for (const b of list.reverse()) { if (fits()) break; b.classList.add("pkm-overflowed"); }
    };
    let queued = 0;
    const later = () => { cancelAnimationFrame(queued); queued = requestAnimationFrame(fit); };
    more.addEventListener("click", () => contextMenu(more, buttonItems(bar, `${selector}.pkm-overflowed`)));
    if (typeof ResizeObserver === "function") new ResizeObserver(later).observe(bar);
    new MutationObserver(records => { if (records.some(r => r.target !== more)) later(); })
      .observe(bar, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden"] });
    addEventListener("pkm:locale", () => { label(); later(); });
    label(); fit();
    return { fit, more };
  }

  /* ── Shared context ── PKM.share(value): what this view shows now (e.g. { chatId }), for the other side-panel views of
     the same plugin; PKM.onShared(fn) gets what they share (the last value at once, if any). Through the shell. */
  const sharedListeners = new Set();
  let sharedValue;
  addEventListener("message", event => {
    if (event.source !== parent || event.data?.type !== "pkm.context") return;
    sharedValue = event.data.context;
    for (const fn of sharedListeners) fn(sharedValue);
  });
  const share = value => parent.postMessage({ type: "pkm.context", context: value }, "*");
  const onShared = fn => { sharedListeners.add(fn); if (sharedValue !== undefined) fn(sharedValue); return () => sharedListeners.delete(fn); };

  /* ── Confirm / prompt ── PKM.confirm({ title, message, ok, cancel, danger }) → Promise<boolean> and
     PKM.prompt({ title, message, value, placeholder, ok }) → Promise<string | null> on a .pkm-dialog (views cannot use
     window.confirm / prompt). Texts are already translated; ok / cancel default to the kit's "OK" / "Cancel". */
  function ask({ title, message = "", ok, cancel, danger = false, input = null } = {}) {
    return new Promise(resolve => {
      const back = document.createElement("div");
      back.className = "pkm-dialog";
      back.innerHTML = `<form class="pkm-dialog-box" role="${input ? "dialog" : "alertdialog"}" aria-modal="true"><h3></h3><p></p>${input ? '<input class="pkm-input">' : ""}<div class="pkm-dialog-actions"><button type="button" class="pkm-btn" data-r="0"></button><button type="submit" class="pkm-btn ${danger ? "danger" : "primary"}" data-r="1"></button></div></form>`;
      const form = back.firstChild, field = back.querySelector("input");
      form.setAttribute("aria-label", title ?? "");
      back.querySelector("h3").textContent = title ?? "";
      back.querySelector("p").textContent = message;
      if (!message) back.querySelector("p").remove();
      if (field) { field.value = input.value ?? ""; field.placeholder = input.placeholder ?? ""; field.setAttribute("aria-label", title ?? ""); }
      back.querySelector('[data-r="0"]').textContent = cancel ?? t("pkm.ui.cancel");
      back.querySelector('[data-r="1"]').textContent = ok ?? t("pkm.ui.ok");
      const origin = document.activeElement;
      const done = value => { back.remove(); origin?.focus?.({ preventScroll: true }); resolve(value); };
      form.addEventListener("submit", event => { event.preventDefault(); done(field ? field.value.trim() || null : true); });
      back.addEventListener("click", event => { if (event.target.closest('[data-r="0"]') || event.target === back) done(field ? null : false); });
      back.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); done(field ? null : false); } });
      document.body.append(back);
      if (field) { field.focus(); field.select(); } else back.querySelector(danger ? '[data-r="0"]' : '[data-r="1"]').focus();
    });
  }
  const confirmDialog = options => ask({ ...options, input: null });
  const promptDialog = ({ value, placeholder, ...options } = {}) => ask({ ...options, input: { value, placeholder } });

  /* ── Clipboard ── PKM.copy(text, { toast }) → Promise<boolean>. A view's frame is sandboxed, and a page served over plain
     HTTP on a LAN name is not a secure context (no navigator.clipboard), so a view never copies itself: it asks the shell,
     which copies with the host's clipboard (VS Code), else navigator.clipboard, else document.execCommand("copy") on a
     hidden text area while the click's user activation lasts, else shows the text selected in a dialog ("Press Ctrl+C").
     On success the view shows `toast` (already translated; default "Copied to the clipboard."; false: none);
     `manual: false` skips the dialog (when the view shows the text itself anyway). */
  /* ── Cached data ── PKM.cachedQuery(key, fetch, { render, topics, status, keep, onError, persist, maxAge }): stale-while-
     revalidate for a view's data. `render(data, { stale, at })` runs at once with the last known data (this frame's, else
     what the shell kept for this view: memory, then IndexedDB / the host, per Root and plugin version), then again only
     when the fresh answer differs. Concurrent loads of one key share one call. `topics` are kernel event topics
     (`knowledge.changed`, `pkm.board.*`) that make it load again, instead of polling; shown again after another tab, it
     loads again too. `status` is a .pkm-freshness element ("Updating…", "Updated 3 s ago"). `keep` (an element, default
     document.body) keeps scroll, focus, selection and typed input across a re-render (PKM.keep). `query.fresh()` always
     asks the plugin (confirm dialogs, actions that need the current state). */
  for (const [lang, updating, now, sec, min, hour, day, failed] of [
    ["en", "Updating…", "Updated just now", "Updated {n} s ago", "Updated {n} min ago", "Updated {n} h ago", "Updated {n} d ago", "Not updated: {reason}"],
    ["zh-hans", "正在更新…", "刚刚更新", "{n} 秒前更新", "{n} 分钟前更新", "{n} 小时前更新", "{n} 天前更新", "未能更新：{reason}"],
    ["es", "Actualizando…", "Actualizado ahora", "Actualizado hace {n} s", "Actualizado hace {n} min", "Actualizado hace {n} h", "Actualizado hace {n} d", "Sin actualizar: {reason}"],
    ["ja", "更新中…", "たった今更新", "{n} 秒前に更新", "{n} 分前に更新", "{n} 時間前に更新", "{n} 日前に更新", "更新できませんでした: {reason}"],
    ["ko", "업데이트 중…", "방금 업데이트됨", "{n}초 전 업데이트됨", "{n}분 전 업데이트됨", "{n}시간 전 업데이트됨", "{n}일 전 업데이트됨", "업데이트하지 못했습니다: {reason}"],
    ["fr", "Mise à jour…", "Mis à jour à l’instant", "Mis à jour il y a {n} s", "Mis à jour il y a {n} min", "Mis à jour il y a {n} h", "Mis à jour il y a {n} j", "Non mis à jour : {reason}"],
    ["de", "Wird aktualisiert…", "Gerade aktualisiert", "Vor {n} s aktualisiert", "Vor {n} min aktualisiert", "Vor {n} h aktualisiert", "Vor {n} T aktualisiert", "Nicht aktualisiert: {reason}"],
    ["pt-br", "Atualizando…", "Atualizado agora", "Atualizado há {n} s", "Atualizado há {n} min", "Atualizado há {n} h", "Atualizado há {n} d", "Não atualizado: {reason}"],
    ["it", "Aggiornamento…", "Aggiornato ora", "Aggiornato {n} s fa", "Aggiornato {n} min fa", "Aggiornato {n} h fa", "Aggiornato {n} g fa", "Non aggiornato: {reason}"],
    ["ru", "Обновление…", "Обновлено только что", "Обновлено {n} с назад", "Обновлено {n} мин назад", "Обновлено {n} ч назад", "Обновлено {n} дн. назад", "Не обновлено: {reason}"],
    ["ar", "جارٍ التحديث…", "تم التحديث الآن", "تم التحديث قبل {n} ث", "تم التحديث قبل {n} د", "تم التحديث قبل {n} س", "تم التحديث قبل {n} ي", "لم يتم التحديث: {reason}"]])
    i18n.register(lang, { "pkm.ui.fresh.updating": updating, "pkm.ui.fresh.now": now, "pkm.ui.fresh.sec": sec, "pkm.ui.fresh.min": min,
      "pkm.ui.fresh.hour": hour, "pkm.ui.fresh.day": day, "pkm.ui.fresh.failed": failed });

  const CACHE_MAX = 4 << 20;
  const viaShell = !embedded && parent !== window;
  let shellCache = viaShell;
  const cacheStore = {
    // An older shell without the cache answers with an error: the view still works, from its own memory only.
    get: key => shellCache ? call("cache", "", null, { op: "get", key }).catch(() => { shellCache = false; return null; }) : Promise.resolve(null),
    put: (key, value, at) => { if (shellCache) call("cache", "", null, { op: "put", key, value, at }).catch(() => {}); },
    drop: key => { if (shellCache) call("cache", "", null, { op: "drop", key }).catch(() => {}); },
    watch: topics => { if (viaShell && topics.length) call("cache", "", null, { op: "watch", topics }).catch(() => {}); },
  };
  const entries = new Map();
  const live = new Set();
  const topicMatch = (pattern, topic) => pattern === topic || (pattern.endsWith(".*") && topic.startsWith(pattern.slice(0, -1)));
  addEventListener("message", event => {
    const m = event.data;
    if (event.source !== parent || m?.type !== "pkm.cache.event" || typeof m.topic !== "string") return;
    for (const q of live) q.notify(m.topic);
  });
  const toJson = value => { try { return JSON.stringify(value) ?? null; } catch { return null; } };
  function entryOf(key) {
    let e = entries.get(key);
    if (!e) entries.set(key, e = { key, data: undefined, json: null, at: 0, fresh: false, loading: null, stored: null, queries: new Set() });
    return e;
  }
  function loadEntry(e, fetch, persist) {
    if (e.loading) return e.loading;
    e.loading = Promise.resolve().then(fetch).then(data => {
      const json = toJson(data), changed = json === null || json !== e.json;
      Object.assign(e, { data, json, at: Date.now(), fresh: true, loading: null });
      if (persist && json !== null && json.length <= CACHE_MAX) cacheStore.put(e.key, data, e.at);
      return { data, changed };
    }, error => { e.loading = null; throw error; });
    for (const q of e.queries) q.paint();
    return e.loading;
  }
  function age(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 10) return t("pkm.ui.fresh.now");
    if (s < 60) return t("pkm.ui.fresh.sec", { n: s });
    if (s < 3600) return t("pkm.ui.fresh.min", { n: Math.floor(s / 60) });
    if (s < 86400) return t("pkm.ui.fresh.hour", { n: Math.floor(s / 3600) });
    return t("pkm.ui.fresh.day", { n: Math.floor(s / 86400) });
  }
  let ticker = 0;
  const tick = () => { if (!document.hidden) for (const q of live) q.paint(); };
  addEventListener("pkm:locale", () => { for (const q of live) q.paint(); });
  function cachedQuery(key, fetch, o = {}) {
    key = String(key);
    const e = entryOf(key), persist = o.persist !== false, maxAge = Number(o.maxAge) || 7 * 86400_000;
    const topics = [...new Set((o.topics ?? []).map(String).filter(Boolean))];
    let shown = null, disposed = false, error = null, dirty = false, timer = 0, painted = false;
    const container = () => (o.keep === false ? null : typeof o.keep === "function" ? o.keep() : o.keep ?? document.body);
    const draw = stale => {
      if (disposed || !o.render) return;
      const run = () => o.render(e.data, { stale, at: e.at, query });
      if (painted && container()) keep(container(), run); else run();
      painted = true;
      shown = e.json;
    };
    const load = () => loadEntry(e, fetch, persist).then(({ data, changed }) => {
      error = null;
      for (const q of e.queries) q.settle(changed);
      return data;
    }, err => { error = err; query.paint(); throw err; });
    const query = {
      key,
      get data() { return e.data; },
      get at() { return e.at; },
      get busy() { return !!e.loading; },
      get error() { return error; },
      /** Load again (deduplicated); renders only when the answer changed. Resolves with the data (the last known on failure). */
      async refresh() {
        try { return await load(); } catch (err) {
          if (o.onError) o.onError(err, { cached: e.data !== undefined }); else if (e.data === undefined) throw err;
          return e.data;
        }
      },
      /** The plugin's answer to a call made now, never the cache nor a call already under way: for a confirmation or
       *  an action that needs the current state. Rejects when the call fails. */
      async fresh() {
        if (e.loading) await e.loading.catch(() => {});
        return load();
      },
      /** Forget the data (also what the shell kept), e.g. after the user deleted what it shows. */
      invalidate() { cacheStore.drop(key); e.fresh = false; return query.refresh(); },
      dispose() { disposed = true; live.delete(query); e.queries.delete(query); clearTimeout(timer); offShow(); if (!live.size) { clearInterval(ticker); ticker = 0; } },
      // internal: another query of this key loaded; an event arrived; repaint the status
      settle(changed) { if (!disposed && (changed || shown !== e.json)) draw(false); query.paint(); },
      stale() { if (!disposed && shown === null) draw(true); query.paint(); },
      notify(topic) {
        if (disposed || !topics.some(p => topicMatch(p, topic))) return;
        if (document.hidden) { dirty = true; return; }
        // Throttled: a burst of events (a Chat streaming) loads once, shortly after the first.
        if (!timer) timer = setTimeout(() => { timer = 0; query.refresh(); }, 250);
      },
      paint() {
        const el = o.status;
        if (!el || disposed) return;
        el.classList.add("pkm-freshness");
        const busy = !!e.loading, failed = !busy && error;
        el.classList.toggle("busy", busy);
        el.classList.toggle("err", !!failed);
        el.setAttribute("role", "status");
        const text = busy ? t("pkm.ui.fresh.updating") : failed ? t("pkm.ui.fresh.failed", { reason: String(error.message ?? error).slice(0, 200) }) : e.at ? age(Date.now() - e.at) : "";
        // The arrow only while updating: at rest it looks like a second refresh button.
        const icon = failed ? "warning" : busy ? "sync" : "";
        if (el.dataset.text !== text) {
          el.dataset.text = text;
          el.replaceChildren(...(icon ? [Object.assign(document.createElement("span"), { className: `codicon codicon-${icon}` })] : []), Object.assign(document.createElement("span"), { textContent: text }));
        }
        const when = e.at ? new Date(e.at).toLocaleString(locale) : "";
        // .compact (a crowded head): the icon only; the text is its tooltip.
        el.title = el.classList.contains("compact") ? [text, when].filter(Boolean).join(" · ") : when;
        if (el.classList.contains("compact")) el.setAttribute("aria-label", text); else el.removeAttribute("aria-label");
        el.hidden = !text;
      },
    };
    const offShow = onShow(() => { if (dirty || o.refreshOnShow !== false) { dirty = false; query.refresh(); } });
    e.queries.add(query);
    live.add(query);
    cacheStore.watch(topics);
    if (!ticker) ticker = setInterval(tick, 1000);
    // What is known now: this frame's data, else (in parallel with the call) what the shell kept.
    if (e.data !== undefined) draw(!e.fresh);
    else if (persist && !e.stored) {
      e.stored = cacheStore.get(key).then(kept => {
        if (!kept || e.data !== undefined || !(Date.now() - kept.at < maxAge)) return;
        Object.assign(e, { data: kept.value, json: toJson(kept.value), at: kept.at });
        for (const q of e.queries) q.stale();
      });
    }
    query.paint();
    query.ready = query.refresh();
    query.ready.catch(() => {});
    return query;
  }

  /* ── Keep the user's place ── PKM.keep(container, render): run render (which rebuilds the container's markup) and put
     back the scroll positions, the focused element (with its text selection) and what the user typed in fields that the
     new markup has again (found by id, data-key / data-id / name, else position). */
  const KEY_ATTRS = ["data-key", "data-id", "data-template", "data-open", "data-node", "data-board", "data-chat", "data-route", "name"];
  function pathOf(el, container) {
    const parts = [];
    for (let node = el; node && node !== container; node = node.parentElement) {
      if (node.id) { parts.unshift(`#${CSS.escape(node.id)}`); return { root: document, selector: parts.join(" > ") }; }
      const tag = node.localName, attr = KEY_ATTRS.find(a => node.hasAttribute(a));
      parts.unshift(attr ? `${tag}[${attr}="${CSS.escape(node.getAttribute(attr))}"]` : `${tag}:nth-child(${[...node.parentElement?.children ?? []].indexOf(node) + 1})`);
    }
    return inside(el, container) ? { root: container, selector: parts.length ? `:scope > ${parts.join(" > ")}` : null } : null;
  }
  const inside = (el, container) => el === container || container.contains(el);
  const find = p => { if (!p) return null; if (!p.selector) return p.root; try { return p.root.querySelector(p.selector); } catch { return null; } };
  const typed = el => el.matches("select") ? [...el.options].some(o => o.selected !== o.defaultSelected)
    : el.matches("input[type=checkbox], input[type=radio]") ? el.checked !== el.defaultChecked
      : el.matches("input:not([type=file]):not([type=hidden]), textarea") && el.value !== el.defaultValue;
  function keep(container, render) {
    container ??= document.body;
    const scrolls = [], values = [];
    for (const el of [container, ...container.querySelectorAll("*")]) if (el.scrollTop || el.scrollLeft) scrolls.push([pathOf(el, container), el.scrollTop, el.scrollLeft]);
    const page = document.scrollingElement, pageAt = page ? [page.scrollTop, page.scrollLeft] : null;
    for (const el of container.querySelectorAll("input, textarea, select")) if (typed(el)) values.push([pathOf(el, container), el.matches("select") ? [...el.options].map(o => o.selected) : el.matches("[type=checkbox], [type=radio]") ? el.checked : el.value]);
    const active = document.activeElement, focused = active && active !== container && container.contains(active) ? pathOf(active, container) : null;
    const range = focused && typeof active.selectionStart === "number" ? [active.selectionStart, active.selectionEnd, active.selectionDirection] : null;
    const result = render();
    for (const [p, value] of values) {
      const el = find(p);
      if (!el || typed(el)) continue;
      if (Array.isArray(value)) [...el.options].forEach((o, i) => { o.selected = !!value[i]; });
      else if (typeof value === "boolean") el.checked = value;
      else el.value = value;
    }
    for (const [p, top, left] of scrolls) { const el = find(p); if (el) { el.scrollTop = top; el.scrollLeft = left; } }
    if (page && pageAt) { page.scrollTop = pageAt[0]; page.scrollLeft = pageAt[1]; }
    if (focused && document.activeElement !== find(focused)) {
      const el = find(focused);
      if (el?.focus) { el.focus({ preventScroll: true }); if (range && typeof el.setSelectionRange === "function") try { el.setSelectionRange(...range); } catch { /* not a text field */ } }
    }
    return result;
  }

  const MAX_COPY = 1 << 20;
  function copyByCommand(text) {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.setAttribute("aria-hidden", "true");
    area.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;pointer-events:none";
    const origin = document.activeElement, selection = document.getSelection(), ranges = [];
    for (let i = 0; i < (selection?.rangeCount ?? 0); i++) ranges.push(selection.getRangeAt(i));
    document.body.append(area);
    area.focus({ preventScroll: true });
    area.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    area.remove();
    origin?.focus?.({ preventScroll: true });
    if (ranges.length) { selection.removeAllRanges(); for (const range of ranges) selection.addRange(range); }
    return ok;
  }
  // The last resort: the text selected in a dialog; resolves true once the user copied it (Ctrl+C / the menu).
  function copyByHand(text) {
    return new Promise(resolve => {
      const back = document.createElement("div");
      back.className = "pkm-dialog pkm-copy-dialog";
      back.innerHTML = '<div class="pkm-dialog-box" role="dialog" aria-modal="true"><h3></h3><p></p><textarea class="pkm-textarea" readonly rows="4"></textarea><div class="pkm-dialog-actions"><button type="button" class="pkm-btn primary"></button></div></div>';
      const box = back.firstChild, area = back.querySelector("textarea");
      const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
      back.querySelector("h3").textContent = t("pkm.ui.copyTitle");
      back.querySelector("p").textContent = t(mac ? "pkm.ui.copyHandMac" : "pkm.ui.copyHand");
      box.setAttribute("aria-label", t("pkm.ui.copyTitle"));
      area.value = text;
      area.setAttribute("aria-label", t("pkm.ui.copyTitle"));
      back.querySelector("button").textContent = t("pkm.ui.close");
      const origin = document.activeElement;
      let copied = false;
      const done = () => { document.removeEventListener("copy", onCopy, true); back.remove(); origin?.focus?.({ preventScroll: true }); resolve(copied); };
      const onCopy = () => { copied = true; setTimeout(done, 0); };
      document.addEventListener("copy", onCopy, true);
      back.addEventListener("click", event => { if (event.target === back || event.target.closest("button")) done(); });
      back.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); done(); } });
      document.body.append(back);
      area.focus();
      area.select();
    });
  }
  // Copy in this document: `via` first (the host's clipboard), then the clipboard API (secure contexts only), then the
  // copy command, then by hand. The copy command runs synchronously when the clipboard API is missing, inside the gesture.
  async function copyHere(text, via, manual = true) {
    if (typeof via === "function") { try { await via(text); return true; } catch { /* next */ } }
    if (window.isSecureContext && navigator.clipboard?.writeText) { try { await navigator.clipboard.writeText(text); return true; } catch { /* next */ } }
    if (copyByCommand(text)) return true;
    return manual ? copyByHand(text) : false;
  }
  async function copy(text, { toast: message, via, manual = true } = {}) {
    text = String(text ?? "");
    if (text.length > MAX_COPY) throw new Error("text too long to copy"); // i18n-ok: programming error
    const inShell = !embedded && parent !== window;
    const copied = inShell ? (await call("copy", "", undefined, { text, manual: manual !== false }))?.copied === true : await copyHere(text, via, manual !== false);
    if (copied && message !== false) toast(message ?? t("pkm.ui.copied"), { icon: "copy" });
    return copied;
  }


  /* ── Long actions (1.3) ── Anything that may take over 300 ms shows feedback within 100 ms: PKM.busy on the clicked
     button at once, then a PKM.longAction strip (phases, elapsed time, current item, bar, Cancel) fed by the plugin's
     operation events (SDK startOperation → PKM.operation). See README › Long actions. */
  const eventListeners = new Set();
  addEventListener("message", event => {
    const m = event.data;
    if (event.source !== parent || m?.type !== "pkm.event" || typeof m.topic !== "string") return;
    for (const entry of eventListeners) if (entry.match(m.topic)) { try { entry.fn(m.topic, m.payload); } catch (error) { console.error(error); } }
  });
  const topicsMatch = patterns => topic => patterns.some(p => p === topic || (p.endsWith(".*") && topic.startsWith(p.slice(0, -1))));
  /** Live events of the view's own plugin on these topics (patterns may end in `.*`); the shell relays them. Returns off(). */
  function events(topics, fn) {
    const list = [].concat(topics).map(String);
    const entry = { match: topicsMatch(list), fn };
    eventListeners.add(entry);
    if (!embedded) parent.postMessage({ type: "pkm.events.subscribe", topics: list }, "*");
    return () => eventListeners.delete(entry);
  }
  function elapsed(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    return s < 60 ? t("pkm.ui.seconds", { n: s }) : t("pkm.ui.minutes", { m: Math.floor(s / 60), s: String(s % 60).padStart(2, "0") });
  }
  /** The clicked button shows it works, at once: spinner, `label` (default "Working…"), disabled, aria-busy. Returns restore(). */
  function busy(button, { label } = {}) {
    if (!button || button.getAttribute("aria-busy") === "true") return () => {};
    const html = button.innerHTML, disabled = button.disabled;
    const text = button.querySelector(":scope > span:not(.codicon)") ?? (button.classList.contains("icon") ? null : button);
    let icon = button.querySelector(":scope > .codicon");
    if (!icon) { icon = document.createElement("span"); button.prepend(icon); }
    icon.className = "codicon codicon-loading";
    if (text && text !== button) text.textContent = label ?? t("pkm.ui.working");
    else if (text === button && label !== null) { const span = document.createElement("span"); span.textContent = label ?? t("pkm.ui.working"); button.replaceChildren(icon, span); }
    button.setAttribute("aria-busy", "true");
    button.disabled = true;
    return () => { if (!button.isConnected && !button.parentNode) return; button.innerHTML = html; button.disabled = disabled; button.removeAttribute("aria-busy"); };
  }
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  /* PKM.stepper(container, { steps: [{ id, label }], oneline, outcome(id) → label }): equal circles joined by lines with
     the label under each node. update(state): an operation snapshot { state, phase, phases: [{ id, state, startedAt,
     endedAt, outcome }], updatedAt, done, total } or a still picture { current: index, kind: "ok" | "info" | "warn" | "err" |
     "running", branch: { at: index, label } }. Narrow (≤ 440 px) it is "Step 4/8 · Fetch / Pull" with a mini bar. */
  function stepper(container, { steps = [], oneline = false, outcome, label: aria } = {}) {
    const wrap = el("div", "pkm-stepper-wrap"), list = el("ol", `pkm-stepper${oneline ? " oneline" : ""}`), compact = el("div", "pkm-stepper-compact");
    if (aria) list.setAttribute("aria-label", aria);
    const count = el("span", "pkm-step-count"), name = el("span", "pkm-title"), bar = el("span", "pkm-bar"), fill = el("i");
    bar.append(fill); compact.append(count, name, bar);
    wrap.append(list, compact);
    container?.append(wrap);
    let last = null, received = 0, ticker = 0;
    const items = steps.map(step => {
      const li = el("li", "pkm-step"), node = el("span", "pkm-step-node"), text = el("span", "pkm-step-label", step.label), time = el("span", "pkm-step-time");
      li.dataset.step = step.id; text.title = step.label;
      node.setAttribute("aria-hidden", "true");
      li.append(node, text, time);
      list.append(li);
      return { step, li, node, text, time };
    });
    list.style.setProperty("--pkm-steps", String(Math.max(1, steps.length)));
    const icons = { done: "check", current: "loading", failed: "error", skipped: "", pending: "", warn: "circle-filled" };
    const paint = () => {
      const s = last;
      if (!s) return;
      const phases = s.phases ?? steps.map((step, i) => ({ id: step.id, state: s.current === undefined || s.current < 0 ? "pending"
        : i < s.current ? "done" : i === s.current ? (s.kind === "err" ? "failed" : s.kind === "warn" ? "warn" : s.kind === "ok" ? "done" : "running")
        : s.branch && i > s.branch.at ? "skipped" : "pending",
        outcome: s.branch?.at === i ? s.branch.label : undefined }));
      const running = s.state ? s.state === "running" : s.kind === "running" || s.kind === "info";
      list.classList.toggle("running", running);
      list.classList.toggle("ok", s.state === "succeeded" || s.kind === "ok");
      const now = Date.now(), base = (s.updatedAt ?? now) + (now - received);
      let at = -1;
      items.forEach((item, i) => {
        const p = phases.find(x => x.id === item.step.id) ?? { state: "pending" };
        const cls = p.state === "running" ? "current" : p.state;
        item.li.className = `pkm-step ${cls}${p.outcome ? " branched" : ""}`;
        if (p.state === "running" || p.state === "failed" || p.state === "warn") at = i;
        if (p.state === "done" && at < i) at = Math.max(at, i);
        const icon = p.state === "running" && !running ? "circle-filled" : icons[p.state === "running" ? "current" : p.state] ?? "";
        item.node.innerHTML = icon ? `<span class="codicon codicon-${icon}"></span>` : "";
        item.li.setAttribute("aria-current", p.state === "running" ? "step" : "false");
        const ms = p.startedAt ? (p.endedAt ?? (p.state === "running" && running ? base : p.startedAt)) - p.startedAt : null;
        item.time.textContent = ms !== null && (p.state === "running" || p.state === "done" || p.state === "failed") && ms >= 0 ? elapsed(ms) : "";
        if (p.outcome) {
          const text = typeof outcome === "function" ? outcome(p.outcome) : p.outcome, chip = el("span", "pkm-step-outcome"), check = el("span", "codicon codicon-check");
          check.setAttribute("aria-hidden", "true");
          chip.append(check, el("span", "", text));
          item.time.replaceChildren(chip);
        }
      });
      const index = Math.max(0, at), current = items[index];
      const fraction = s.total ? Math.min(1, (s.done ?? 0) / s.total) : 0;
      count.textContent = t("pkm.ui.step", { i: index + 1, n: items.length });
      const ended = phases.find(p => p.outcome), result = ended && (typeof outcome === "function" ? outcome(ended.outcome) : ended.outcome);
      name.textContent = [current?.step.label, result].filter(Boolean).join(" · ");
      name.title = name.textContent;
      const all = phases.every(p => p.state === "done" || p.state === "skipped");
      fill.style.width = `${Math.round((all ? 1 : (index + fraction) / Math.max(1, items.length)) * 100)}%`;
      bar.classList.toggle("indeterminate", false);
      if (!running) { clearInterval(ticker); ticker = 0; } else if (!ticker) ticker = setInterval(() => { if (!wrap.isConnected) return; paint(); }, 1000);
    };
    return {
      el: wrap,
      update(state) { last = state; received = Date.now(); paint(); return this; },
      stop() { clearInterval(ticker); ticker = 0; },
    };
  }
  /* PKM.longAction(container, { title, steps, outcome, phaseLabel(id), onCancel, stepper: false }): a strip that says what
     runs and that it takes time. update(snapshot) follows an operation; finish({ ok, text, remedy }) shows the result. */
  function longAction(container, { title = "", steps = [], outcome, phaseLabel, onCancel, stepper: withStepper = true } = {}) {
    const box = el("div", "pkm-longaction"), head = el("div", "pkm-longaction-head"), icon = el("span", "codicon codicon-loading codicon-modifier-spin");
    const name = el("span", "pkm-longaction-title", title), meta = el("span", "pkm-longaction-meta"), bar = el("div", "pkm-bar indeterminate"), fill = el("i");
    const detail = el("div", "pkm-longaction-detail"), remedy = el("div", "pkm-longaction-remedy");
    box.setAttribute("role", "status"); box.setAttribute("aria-live", "polite");
    icon.setAttribute("aria-hidden", "true");
    bar.append(fill);
    head.append(icon, name, meta);
    let cancel = null;
    if (onCancel) {
      cancel = el("button", "pkm-btn icon");
      cancel.type = "button";
      cancel.innerHTML = '<span class="codicon codicon-debug-stop"></span>';
      cancel.title = t("pkm.ui.cancelAction"); cancel.setAttribute("aria-label", cancel.title);
      cancel.addEventListener("click", () => { cancel.disabled = true; onCancel(); });
      head.append(cancel);
    }
    remedy.hidden = true;
    box.append(head, bar, detail, remedy);
    const steps2 = withStepper && steps.length ? stepper(box, { steps, outcome, oneline: true }) : null;
    container?.append(box);
    let last = null, received = Date.now(), started = Date.now(), ended = false, ticker = 0;
    const paintMeta = () => {
      const s = last, now = Date.now();
      const ms = s ? s.elapsedMs + (now - received) : now - started;
      const parts = [];
      if (s?.total) parts.push(`${s.done ?? 0}/${s.total}`);
      parts.push(elapsed(ms));
      meta.textContent = parts.join(" · ");
      if (!s?.detail && ms > 10_000) detail.textContent = t("pkm.ui.stillWorking");
    };
    ticker = setInterval(() => { if (ended) return clearInterval(ticker); if (box.isConnected) paintMeta(); }, 1000);
    paintMeta();
    const api = {
      el: box,
      stepper: steps2,
      update(s) {
        if (ended || !s) return api;
        last = s; received = Date.now();
        const label = s.phase ? (phaseLabel?.(s.phase) ?? steps.find(x => x.id === s.phase)?.label) : null;
        name.textContent = label ? (title ? `${title} · ${label}` : label) : title;
        name.title = name.textContent;
        bar.classList.toggle("indeterminate", !s.total);
        fill.style.width = s.total ? `${Math.round(Math.min(1, (s.done ?? 0) / s.total) * 100)}%` : "";
        detail.textContent = s.detail ?? "";
        detail.title = s.detail ?? "";
        if (cancel) cancel.hidden = !s.cancellable;
        steps2?.update(s);
        paintMeta();
        if (s.state && s.state !== "running") api.finish({ ok: s.state === "succeeded", text: s.state === "succeeded" ? undefined : s.error?.message, remedy: s.error?.remedy });
        return api;
      },
      /** The end: `text` replaces the title (e.g. "Synced · 3 conflicts resolved · pushed abc123"); the time stays. */
      finish({ ok = true, text, remedy: fix, elapsedMs } = {}) {
        if (ended) return api;
        ended = true; clearInterval(ticker);
        if (elapsedMs !== undefined) meta.textContent = elapsed(elapsedMs); else if (!last) paintMeta();
        box.classList.add(ok ? "ok" : "err");
        box.setAttribute("role", ok ? "status" : "alert");
        icon.className = `codicon codicon-${ok ? "pass-filled" : "error"}`;
        if (text) { name.textContent = text; name.title = text; }
        bar.classList.remove("indeterminate"); bar.classList.add(ok ? "ok" : "err"); fill.style.width = "100%";
        if (ok) detail.textContent = "";
        if (fix) { remedy.textContent = fix; remedy.hidden = false; }
        if (cancel) cancel.remove();
        steps2?.stop();
        return api;
      },
      remove() { ended = true; clearInterval(ticker); steps2?.stop(); box.remove(); },
    };
    return api;
  }
  /* PKM.operation(id, { topic, get, onUpdate }): follow an operation the view's plugin started (it returned
     { operationId }). Updates come as live events on `topic`; when none came for a while (a dropped event, a reconnect)
     `get()` (the plugin's operations.get) is asked. Resolves with the final snapshot (null if the plugin lost it). */
  function operation(id, { topic, get, onUpdate, pollMs = 1500 } = {}) {
    let seq = -1, lastAt = Date.now(), finished = false, resolve;
    const promise = new Promise(r => { resolve = r; });
    const take = s => {
      if (finished || !s || s.id !== id || !(s.seq > seq)) return;
      seq = s.seq; lastAt = Date.now();
      try { onUpdate?.(s); } catch (error) { console.error(error); }
      if (s.state !== "running") end(s);
    };
    const off = topic ? events(topic, (_topic, payload) => take(payload)) : () => {};
    let asking = false;
    const timer = setInterval(async () => {
      if (finished || asking || !get || Date.now() - lastAt < pollMs) return;
      asking = true;
      try { const s = await get(); if (s === null) end(null); else take(s); } catch { /* next time */ } finally { asking = false; lastAt = Date.now(); }
    }, 250);
    function end(s) { if (finished) return; finished = true; clearInterval(timer); off(); resolve(s); }
    promise.stop = () => end(null);
    return promise;
  }
  /* PKM.dangerMenu(button, items | () => items): the button becomes a red "Danger Zone ▾" (chevron, aria-haspopup,
     aria-expanded) opening its items in red, each with a one-line `hint`; an item with `confirm: { title, message, ok }`
     asks first. Opens on click, Enter, Space and ArrowDown. Items: { label, hint, icon, run, disabled, confirm }. */
  // Registered before any menu's own outside-press listener, so it sees the menu still open.
  let pressedOpenMenu = null;
  addEventListener("pointerdown", event => { pressedOpenMenu = event.target?.closest?.('.pkm-danger-menu[aria-expanded="true"]') ?? null; }, true);
  function dangerMenu(button, items) {
    button.classList.add("pkm-btn", "danger", "pkm-danger-menu");
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    if (!button.querySelector(".pkm-chevron")) { const c = el("span", "codicon codicon-chevron-down pkm-chevron"); c.setAttribute("aria-hidden", "true"); button.append(c); }
    const open = keyboard => {
      if (button.getAttribute("aria-expanded") === "true") { closeMenus(0, { focus: true }); return; }
      // The press of this very click closed the open menu (it closes on any press outside it): keep it closed.
      if (pressedOpenMenu === button) { pressedOpenMenu = null; return; }
      const list = (typeof items === "function" ? items() : items).map(it => it === "-" ? it : { ...it, danger: true, run: async () => {
        if (it.confirm && !await confirmDialog({ ...it.confirm, danger: true })) return;
        return it.run?.();
      } });
      const r = button.getBoundingClientRect(), rtl = root.dir === "rtl";
      const opened = contextMenu(button, list, { x: rtl ? r.right : r.left, y: r.bottom + 2 }, { className: "danger", focusFirst: keyboard,
        onClose: () => button.setAttribute("aria-expanded", "false") });
      if (opened) button.setAttribute("aria-expanded", "true");
    };
    button.addEventListener("click", event => { event.stopPropagation(); open(event.detail === 0); });
    button.addEventListener("keydown", event => {
      if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") { event.preventDefault(); if (button.getAttribute("aria-expanded") !== "true") open(true); }
    });
    return { open: () => open(true), close: () => closeMenus() };
  }
  /* PKM.confirmList({ title, message, summary, groups: [{ label, meta, items: [{ id, label, checked }] }], warning, ok,
     cancel, danger }) → Promise<string[] | null>: a long list to confirm, summary first, groups collapsed with counts and
     checkboxes in a scrolling area, the actions always visible. Resolves the checked ids (null when cancelled). */
  function confirmList({ title = "", message = "", summary = "", groups = [], warning = "", ok, cancel, danger = true } = {}) {
    return new Promise(resolve => {
      const back = el("div", "pkm-dialog"), box = el("form", "pkm-dialog-box pkm-confirm-list");
      box.setAttribute("role", "alertdialog"); box.setAttribute("aria-modal", "true"); box.setAttribute("aria-label", title);
      box.append(el("h3", "", title));
      if (message) box.append(el("p", "", message));
      if (summary) { const s = el("div", "pkm-confirm-summary"); s.textContent = summary; box.append(s); }
      if (warning) { const w = el("div", "pkm-banner warn"); w.innerHTML = '<span class="codicon codicon-warning"></span><span></span>'; w.lastChild.textContent = warning; box.append(w); }
      const area = el("div", "pkm-confirm-groups"), boxes = [];
      for (const group of groups) {
        const details = el("details", "pkm-confirm-group"), head = el("summary"), all = el("input"), name = el("span", "pkm-title", group.label), meta = el("span", "pkm-meta", group.meta ?? String(group.items.length));
        all.type = "checkbox"; all.setAttribute("aria-label", group.label);
        head.append(all, name, meta);
        details.append(head);
        const mine = group.items.map(item => {
          const row = el("label"), check = el("input"), text = el("span", "", item.label);
          check.type = "checkbox"; check.checked = item.checked !== false; check.value = item.id;
          row.append(check, text); details.append(row);
          boxes.push(check);
          return check;
        });
        const sync = () => { const n = mine.filter(c => c.checked).length; all.checked = n === mine.length; all.indeterminate = n > 0 && n < mine.length; };
        all.addEventListener("click", event => event.stopPropagation());
        all.addEventListener("change", () => { for (const c of mine) c.checked = all.checked; sync(); count(); });
        for (const c of mine) c.addEventListener("change", () => { sync(); count(); });
        sync();
        area.append(details);
      }
      box.append(area);
      const actions = el("div", "pkm-dialog-actions"), counter = el("span", "pkm-confirm-count");
      const no = el("button", "pkm-btn", cancel ?? t("pkm.ui.cancel")), yes = el("button", `pkm-btn ${danger ? "danger" : "primary"}`, ok ?? t("pkm.ui.ok"));
      no.type = "button"; yes.type = "submit";
      actions.append(counter, no, yes);
      box.append(actions);
      function count() { const n = boxes.filter(c => c.checked).length; counter.textContent = t("pkm.ui.selected", { n, total: boxes.length }); yes.disabled = !n; }
      count();
      back.append(box);
      const origin = document.activeElement;
      const done = value => { back.remove(); origin?.focus?.({ preventScroll: true }); resolve(value); };
      box.addEventListener("submit", event => { event.preventDefault(); done(boxes.filter(c => c.checked).map(c => c.value)); });
      no.addEventListener("click", () => done(null));
      back.addEventListener("click", event => { if (event.target === back) done(null); });
      back.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); done(null); } });
      document.body.append(back);
      no.focus();
    });
  }

  /*
   * An item PKM cannot load (a Recipe, an Action, a note, a manifest …): `.pkm-invalid` card with what is wrong in plain
   * words, how to fix it, and buttons that do it. `actions`: [{ id, icon, label, primary, danger, disabled }] (labels
   * translated); a click calls `onAction(id, button)`. `off`: a disabled item (grey, not red).
   */
  function invalidItem({ title, path = "", problems = [], actions = [], icon = "error", off = false, tone = "err", onAction } = {}) {
    const card = document.createElement("article");
    card.className = `pkm-invalid${off ? " off" : ""}${tone === "warn" || tone === "info" ? ` ${tone}` : ""}`;
    const head = document.createElement("header");
    const mark = document.createElement("span"); mark.className = `codicon codicon-${icon}`;
    const name = document.createElement("span"); name.className = "pkm-title"; name.textContent = title ?? "";
    const where = document.createElement("span"); where.className = "pkm-meta"; where.textContent = path; where.title = path;
    head.append(mark, name, where);
    card.append(head);
    if (problems.length) {
      const list = document.createElement("ul");
      for (const problem of problems) {
        const item = document.createElement("li");
        item.append(document.createTextNode(problem.text ?? String(problem)));
        if (problem.fix) { const fix = document.createElement("span"); fix.className = "pkm-invalid-fix"; fix.textContent = problem.fix; item.append(fix); }
        list.append(item);
      }
      card.append(list);
    }
    if (actions.length) {
      const bar = document.createElement("div"); bar.className = "pkm-invalid-actions";
      for (const action of actions) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = `pkm-btn${action.primary ? " primary" : ""}${action.danger ? " danger" : ""}${action.iconOnly ? " icon" : ""}`;
        button.dataset.invalidAction = action.id;
        button.title = action.title ?? action.label;
        button.disabled = !!action.disabled;
        const glyph = document.createElement("span"); glyph.className = `codicon codicon-${action.icon}`;
        button.append(glyph);
        if (action.iconOnly) button.setAttribute("aria-label", action.label);
        else { const label = document.createElement("span"); label.textContent = action.label; button.append(label); }
        button.addEventListener("click", () => onAction?.(action.id, button));
        bar.append(button);
      }
      card.append(bar);
    }
    return card;
  }

  /** Line changes between two texts (longest common subsequence; very long texts: all removed, then all added). */
  function diffLines(before, after) {
    const a = String(before ?? "").split("\n"), b = String(after ?? "").split("\n");
    if (a.length * b.length > 4_000_000) return [...a.map(text => ({ op: "-", text })), ...b.map(text => ({ op: "+", text }))];
    const n = a.length, m = b.length, lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    const out = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) { out.push({ op: " ", text: a[i], from: i + 1, to: j + 1 }); i++; j++; }
      else if (lcs[i + 1][j] >= lcs[i][j + 1]) out.push({ op: "-", text: a[i++], from: i });
      else out.push({ op: "+", text: b[j++], to: j });
    }
    while (i < n) out.push({ op: "-", text: a[i++], from: i });
    while (j < m) out.push({ op: "+", text: b[j++], to: j });
    return out;
  }

  /**
   * One-column diff (`.pkm-diff.inline.wrap`): removed lines `.del`, added `.add`, unchanged runs longer than
   * 2 × `context` folded into a `.fold` row that opens them. `label` heads the column.
   */
  function lineDiff(before, after, { context = 3, label = "" } = {}) {
    const root = document.createElement("div"); root.className = "pkm-diff inline wrap";
    const side = document.createElement("div");
    if (label) { const header = document.createElement("header"); header.textContent = label; side.append(header); }
    const row = line => {
      const el = document.createElement("div");
      if (line.op === "+") el.className = "add"; else if (line.op === "-") el.className = "del";
      const no = document.createElement("span"); no.className = "no"; no.textContent = String(line.op === "+" ? line.to : line.from);
      const sign = document.createElement("span"); sign.className = "sign"; sign.textContent = line.op === " " ? "" : line.op;
      el.append(no, sign, document.createTextNode(line.text));
      return el;
    };
    const lines = diffLines(before, after);
    for (let k = 0; k < lines.length;) {
      if (lines[k].op !== " ") { side.append(row(lines[k++])); continue; }
      let end = k; while (end < lines.length && lines[end].op === " ") end++;
      const head = k === 0 ? 0 : context, tail = end === lines.length ? 0 : context;
      if (end - k > head + tail + 1) {
        for (let x = k; x < k + head; x++) side.append(row(lines[x]));
        const hidden = lines.slice(k + head, end - tail);
        const fold = document.createElement("div"); fold.className = "fold";
        const open = document.createElement("button"); open.type = "button"; open.textContent = t("pkm.ui.unchanged", { n: hidden.length });
        open.addEventListener("click", () => fold.replaceWith(...hidden.map(row)));
        fold.append(open); side.append(fold);
        for (let x = end - tail; x < end; x++) side.append(row(lines[x]));
      } else for (let x = k; x < end; x++) side.append(row(lines[x]));
      k = end;
    }
    root.append(side);
    return root;
  }

  /*
   * PKM.approvalBanner(container, { id, message, always, onDecided, onAskedAgain }) (1.4): the warning of an operation that waits
   * for the user's permission, bound to its global approval (Needs You lists the same one, with its VS Code
   * notice and attention dot). Pending: the plain title (or `message`) with Allow (▾ Always allow for this plugin), Deny
   * and Details; the decision is confirmed in the shell's own dialog. Allowed: the banner goes away and
   * `onDecided("approved")` runs (the plugin resumes by itself). Denied / expired: what happened and Ask again (a new
   * approval; `onAskedAgain(approval)`). Live: the shell relays the approval's changes. Returns { node, update, destroy }.
   */
  const approvalWatchers = new Map();
  const approvalReplies = new Map();
  addEventListener("message", event => {
    const m = event.data;
    if (event.source !== parent || !m || typeof m !== "object") return;
    if (m.type === "pkm.approval.state" && m.approval?.id) for (const fn of approvalWatchers.get(m.approval.id) ?? []) fn(m.approval);
    if (m.type === "pkm.approval.result" || m.type === "pkm.approval.again.result") {
      const key = `${m.type === "pkm.approval.result" ? "decide" : "again"}:${m.id}`;
      approvalReplies.get(key)?.(m);
      approvalReplies.delete(key);
    }
  });
  const askShell = (kind, id, extra) => new Promise(resolve => {
    approvalReplies.set(`${kind}:${id}`, resolve);
    parent.postMessage({ type: kind === "decide" ? "pkm.approval.decide" : "pkm.approval.again", id, ...extra }, "*");
  });
  function approvalBanner(container, { id, message = "", always = false, onDecided, onAskedAgain } = {}) {
    const node = el("div", "pkm-banner warn pkm-approval-banner");
    node.setAttribute("role", "status");
    let current = { id, state: "pending", title: "" }, text = message, busyNow = false, off = null;
    const button = (icon, label, cls, run, { iconOnly = false } = {}) => {
      const b = el("button", `pkm-btn${cls ? ` ${cls}` : ""}${iconOnly ? " icon" : ""}`);
      b.type = "button"; b.title = label; b.append(el("span", `codicon codicon-${icon}`));
      if (iconOnly) b.setAttribute("aria-label", label); else b.append(el("span", "", label));
      b.addEventListener("click", () => run(b));
      return b;
    };
    const decide = async (b, decision, grant) => {
      if (busyNow) return;
      busyNow = true;
      const restore = busy(b);
      const r = await askShell("decide", current.id, { decision, ...(grant === "always" && !permission() ? { always: true } : grant ? { grant } : {}) });
      busyNow = false; restore();
      if (r.error) { toast(t("pkm.ui.approval.failed", { error: r.error }), { icon: "error" }); return; }
      if (r.cancelled) return;
      if (r.state) onState({ state: r.state });
    };
    const again = async b => {
      if (busyNow) return;
      busyNow = true;
      const restore = busy(b);
      const r = await askShell("again", current.id, {});
      busyNow = false; restore();
      if (r.error) { toast(t("pkm.ui.approval.failed", { error: r.error }), { icon: "error" }); return; }
      if (r.approval?.id) { watch(r.approval.id); current = r.approval; paint(); onAskedAgain?.(r.approval); }
    };
    const details = () => parent.postMessage({ type: "pkm.open", route: "shell/approvals", surface: current.id }, "*");
    // A plugin's permission request: "Always allow" is for this plugin's requests of this kind (the kernel's grant scope).
    const permission = () => (current.detail?.permission?.scopes ?? []).includes("always");
    function paint() {
      const state = current.state ?? "pending";
      node.hidden = state === "approved";
      node.dataset.approval = current.id ?? "";
      node.dataset.state = state;
      if (node.hidden) { node.replaceChildren(); return; }
      const title = current.title || text;
      const denied = state === "denied" || state === "cancelled";
      // Classes a view added (its own hooks) stay: only the tone changes.
      node.classList.toggle("err", denied);
      node.classList.toggle("warn", !denied);
      const words = state === "pending" ? (text || t("pkm.ui.approval.waiting", { title }))
        : denied ? t("pkm.ui.approval.denied", { title }) : t("pkm.ui.approval.expired", { title });
      const body = el("span", "pkm-approval-text", words);
      const actions = el("span", "pkm-approval-actions");
      if (state === "pending") {
        const allow = button("check", t("pkm.ui.approval.allow"), "", b => decide(b, "approve"));
        allow.dataset.decision = "approve";
        if (permission() || always) {
          const more = button("chevron-down", t("pkm.ui.approval.more"), "", () => {
            const r = more.getBoundingClientRect();
            contextMenu(more, [{ id: "always", icon: "pass", label: t(permission() ? "pkm.ui.approval.always" : "pkm.ui.approval.alwaysRule"),
              hint: t(permission() ? "pkm.ui.approval.alwaysHint" : "pkm.ui.approval.alwaysRuleHint"),
              run: () => decide(allow, "approve", "always") }], { x: r.left, y: r.bottom });
          }, { iconOnly: true });
          more.dataset.more = current.id;
          actions.append(el("span", "pkm-btn-split"));
          actions.lastChild.append(allow, more);
        } else actions.append(allow);
        const deny = button("close", t("pkm.ui.approval.deny"), "", b => decide(b, "deny"));
        deny.dataset.decision = "deny";
        actions.append(deny);
      } else {
        const ask = button("refresh", t("pkm.ui.approval.again"), denied ? "" : "primary", again);
        ask.dataset.again = current.id;
        actions.append(ask);
      }
      const more = button("link-external", t("pkm.ui.approval.details"), "", details, { iconOnly: true });
      more.dataset.details = current.id;
      actions.append(more);
      node.replaceChildren(el("span", `codicon codicon-${denied ? "circle-slash" : "shield"}`), body, actions);
    }
    const onState = a => {
      const was = current.state;
      current = { ...current, ...a };
      paint();
      if (a.state && a.state !== was && a.state !== "pending") onDecided?.(a.state);
    };
    function watch(next) {
      off?.();
      const set = approvalWatchers.get(next) ?? new Set();
      set.add(onState);
      approvalWatchers.set(next, set);
      off = () => { set.delete(onState); if (!set.size) approvalWatchers.delete(next); };
      parent.postMessage({ type: "pkm.approval.watch", ids: [next] }, "*");
    }
    current.id = id;
    if (id) watch(id);
    paint();
    if (container) container.append(node);
    return {
      node,
      update({ id: next, message: words } = {}) {
        if (words !== undefined) text = words;
        if (next && next !== current.id) { current = { id: next, state: "pending", title: "" }; watch(next); }
        paint();
      },
      destroy() { off?.(); node.remove(); },
    };
  }

  /* The raised hand (.pkm-hand), as HTML: something waits for the user. Codicons have no hand. Decorative: say it in words too. */
  const HAND = `<svg class="pkm-hand" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 12.5V6.5a1.5 1.5 0 0 1 3 0V11M10 10.5v-6a1.5 1.5 0 0 1 3 0v6M13 10.5v-5a1.5 1.5 0 0 1 3 0V12M16 11V8a1.5 1.5 0 0 1 3 0v6.5a6.5 6.5 0 0 1-6.5 6.5c-2.6 0-4.2-1.2-5.4-3.2l-2.8-4.2a1.5 1.5 0 0 1 2.5-1.6l.2.5"/></svg>`;

  window.PKM = Object.freeze({
    hand: () => HAND,
    uiKit: VERSION, t, i18n, toast, cachedQuery, keep, chart, pointCloud, nav, tabs, tree, treePicker, dock, multiSelect, virtualList, flow, onShow, menu, overflow, share, onShared, confirm: confirmDialog, prompt: promptDialog,
    invalidItem, lineDiff, diffLines, approvalBanner,
    copy,
    // The web UI's address of a pkm:// link (`<origin>/#open=<link>`), when browser access is running; else null.
    webLink: url => call("weblink", "", null, { url: String(url) }).then(r => r?.url ?? null, () => null),
    call,
    events, busy, stepper, longAction, operation, dangerMenu, confirmList, elapsed,
    command: (name, args) => call("command", name, args),
    tool: (name, args) => call("tool", name, args),
    capability: (name, method, args) => call("capability", name, args, { method }),
    // A secret the view's own plugin issues (e.g. a worker token), straight to the host clipboard: the shell asks the
    // user with `confirm` ({ title, message, ok, cancel }, already translated), calls the capability, copies `field` of
    // the result and resolves with the rest ({ …, copied: true }). The view never sees the secret. Rejects "cancelled".
    copySecret: (name, method, args, { field = "token", confirm } = {}) => call("clipboard", name, args, { method, field, confirm }),
    // Stop ("stop") or restart ("restart") another plugin's process, or start it ("start"): the shell asks the user in
    // its own dialog and calls the kernel (plugins.stop / plugins.activate). A stopped plugin starts again on its next
    // call. Resolves { plugin, action } or rejects ("cancelled", or the kernel's refusal).
    lifecycle: (action, plugin) => call("lifecycle", String(plugin), null, { action: String(action) }),
  });

  const init = () => { if (embedded) return; apply(); document.querySelectorAll(".pkm-split").forEach(nav); document.querySelectorAll(".pkm-tree").forEach(tree); };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", init); else init();
})();
