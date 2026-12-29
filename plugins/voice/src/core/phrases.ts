/**
 * PKM's own few sentences, in ten languages; elsewhere in English. They promise nothing. What a language does not have
 * here is left to the screen (`leftOut`). No person who speaks them has read these translations yet, except zh and en.
 */
import type { Lang } from "./language.js";

interface Phrases { hello: string; loud: string; hold: string; rest: string; waits: string; failed: string; code: string; table: string; formula: string }
const P: Record<Lang, Phrases> = {
  en: { hello: "Hello, this is PKM. I will tell you like this when something needs you.", loud: "This is how loud I am.", hold: "Let me look.", rest: "The rest is on the screen.", waits: "This needs your click. It is waiting in Needs You.", failed: "That did not work. The reason is on the screen.", code: "There is code here.", table: "There is a table here.", formula: "There is a formula here." },
  zh: { hello: "你好，我是 PKM。有事需要你的时候，我会这样告诉你。", loud: "我现在的声音就是这么大。", hold: "我看一下。", rest: "其余的在屏幕上。", waits: "这一步需要你点一下。它在“需要你”里等着。", failed: "刚才没有成功。原因写在屏幕上。", code: "这里有一段代码。", table: "这里有一个表格。", formula: "这里有一个公式。" },
  ja: { hello: "こんにちは、PKM です。確認が必要なときは、このようにお知らせします。", loud: "今の音量はこのくらいです。", hold: "確認します。", rest: "続きは画面にあります。", waits: "これにはクリックが必要です。画面で待っています。", failed: "うまくいきませんでした。理由は画面にあります。", code: "ここにコードがあります。", table: "ここに表があります。", formula: "ここに数式があります。" },
  ko: { hello: "안녕하세요, PKM입니다. 확인이 필요할 때 이렇게 알려 드리겠습니다.", loud: "지금 제 목소리 크기는 이 정도입니다.", hold: "확인해 보겠습니다.", rest: "나머지는 화면에 있습니다.", waits: "직접 클릭해 주셔야 합니다. 화면에서 기다리고 있습니다.", failed: "잘되지 않았습니다. 이유는 화면에 있습니다.", code: "여기에 코드가 있습니다.", table: "여기에 표가 있습니다.", formula: "여기에 수식이 있습니다." },
  fr: { hello: "Bonjour, ici PKM. Je vous préviens ainsi quand quelque chose vous attend.", loud: "Voilà le volume de ma voix.", hold: "Je regarde.", rest: "La suite est à l’écran.", waits: "Il faut votre clic. La demande attend à l’écran.", failed: "Cela n’a pas marché. La raison est à l’écran.", code: "Il y a du code ici.", table: "Il y a un tableau ici.", formula: "Il y a une formule ici." },
  es: { hello: "Hola, soy PKM. Así le aviso cuando algo le espera.", loud: "Así de alto hablo.", hold: "Voy a mirar.", rest: "El resto está en la pantalla.", waits: "Esto necesita su clic. Está esperando en la pantalla.", failed: "No ha funcionado. El motivo está en la pantalla.", code: "Aquí hay código.", table: "Aquí hay una tabla.", formula: "Aquí hay una fórmula." },
  de: { hello: "Hallo, hier ist PKM. So melde ich mich, wenn etwas auf Sie wartet.", loud: "So laut bin ich.", hold: "Ich sehe nach.", rest: "Der Rest steht auf dem Bildschirm.", waits: "Das braucht Ihren Klick. Es wartet auf dem Bildschirm.", failed: "Das hat nicht geklappt. Der Grund steht auf dem Bildschirm.", code: "Hier steht Code.", table: "Hier steht eine Tabelle.", formula: "Hier steht eine Formel." },
  it: { hello: "Salve, sono PKM. La avviso così quando qualcosa la aspetta.", loud: "Questo è il volume della mia voce.", hold: "Controllo.", rest: "Il resto è sullo schermo.", waits: "Serve un suo clic. La richiesta è in attesa sullo schermo.", failed: "Non ha funzionato. Il motivo è sullo schermo.", code: "Qui c’è del codice.", table: "Qui c’è una tabella.", formula: "Qui c’è una formula." },
  pt: { hello: "Olá, aqui é o PKM. É assim que aviso quando algo espera por você.", loud: "Este é o volume da minha voz.", hold: "Vou ver.", rest: "O resto está na tela.", waits: "Isto precisa do seu clique. Está esperando na tela.", failed: "Não funcionou. O motivo está na tela.", code: "Aqui há código.", table: "Aqui há uma tabela.", formula: "Aqui há uma fórmula." },
  ru: { hello: "Здравствуйте, это PKM. Так я сообщаю, когда вас что-то ждёт.", loud: "Вот так громко я говорю.", hold: "Сейчас посмотрю.", rest: "Остальное на экране.", waits: "Здесь нужно ваше нажатие. Запрос ждёт на экране.", failed: "Не получилось. Причина на экране.", code: "Здесь код.", table: "Здесь таблица.", formula: "Здесь формула." },
};
export const PHRASED = Object.keys(P);
export const phrase = (key: keyof Phrases, lang: Lang): string => (P[lang] ?? P[lang === "yue" ? "zh" : "en"])[key];
/** "There is code here", only where PKM can say it in the language of the text. */
export const leftOut = (what: "code" | "table" | "formula", lang: Lang): string => P[lang === "yue" ? "zh" : lang]?.[what] ?? "";
