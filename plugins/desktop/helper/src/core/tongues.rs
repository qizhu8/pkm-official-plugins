//! What the typing test writes: a sentence of random words in each of many languages and scripts, others each run, and what of it arrived.

use super::hands::Dice;
use serde_json::{json, Value};

/// Its name (BCP 47, or `emoji`, `rare`, `code`), what is between two words, how a sentence ends, the words.
type Tongue = (&'static str, &'static str, &'static str, &'static str);
const ALL: [Tongue; 19] = [
    ("en", " ", "." , "the quick fox reads “nine” books, isn’t it ‘fine’ today – 0123456789 but tomorrow it rains"),
    ("zh-Hans", "", "。", "今天 我们 打开 窗口， 画 一条 直线， 然后 保存 文件 你好 世界！ 横平竖直 《说明》"),
    ("zh-Hant", "", "。", "今天 我們 打開 視窗， 畫 一條 直線， 然後 儲存 檔案 臺灣 體驗 「說明」 龍鳳"),
    ("ja", "", "。", "今日は 新しい 窓を 開いて、 カタカナと ひらがなを 書きます 東京 ｶﾅ がぎぐ 「説明」 ー"),
    ("ko", " ", ".", "오늘은 새 창을 열고 직선을 그린 다음 파일을 저장합니다 안녕하세요 값싼 닭"),
    ("es", " ", "?", "¿dónde está el niño mañana, señor? ¡qué pingüino más rápido! canción"),
    ("fr", " ", ".", "l’été, où êtes-vous ? «déjà vu» garçon Noël œuvre naïf ça château"),
    ("de", " ", ".", "Straße Öl über schöne Äpfel „größer“ Fußgänger Übung GROẞ 1.234,56 €"),
    ("pt", " ", ".", "não há coração às três irmãs avô pão amanhã informações"),
    ("ru", " ", ".", "сегодня мы откроем окно, подъезд ёлка «привет» щётка 25 рублей ₽"),
    ("ar", " ", ".", "اليوم نفتح نافذة جديدة، مرحباً بالعالم 123 ٤٥٦ شُكراً لماذا؟ (نعم)"),
    ("he", " ", ".", "היום נפתח חלון חדש, שלום עולם 789 בְּרֵאשִׁית תודה (כן)"),
    ("hi", " ", "।", "आज हम नई खिड़की खोलेंगे नमस्ते दुनिया क्षेत्र ज्ञान १२३ हिन्दी"),
    ("th", " ", "", "วันนี้ เราเปิดหน้าต่างใหม่ สวัสดี น้ำใจ ผู้ใหญ่ ที่นี่ ๔๕๖"),
    ("vi", " ", ".", "hôm nay chúng tôi mở cửa sổ mới, Tiếng Việt ưỡn nghiễn đường ngữ ở đâu"),
    ("el", " ", ".", "σήμερα ανοίγουμε ένα παράθυρο, γειά σου κόσμε Ώρα ΐ"),
    ("emoji", " ", "", "🙂 👨‍👩‍👧 🇩🇪 🇨🇳 👍🏽 ❤️ 1️⃣ 🏳️‍🌈 🧑🏿‍💻 ✓ ☎️"),
    ("rare", "", "", "𠮷 𠀋 𡈽 𩸽 𝒜 𝟘 𐍈 𓀀 é ẹ̈ ﷽ Ⅷ ㎞ ￥"),
    ("code", "\t", ";", "if(a<b&&c>=d) {x[i]*=0x1F} \"C:\\\\Temp\\\\*.txt\" `$HOME|~^` <a_href='#'>&amp;</a> 100%@#! //*?*/ a->b::<T>()"),
];

/// `n` characters, a sentence on each line, every language about as often; which language each line is.
pub fn text(seed: u64, n: usize) -> Vec<(&'static str, String)> {
    let mut dice = Dice::new(seed);
    let (mut lines, mut left, from) = (Vec::new(), n, dice.next(ALL.len() as i32) as usize);
    for k in 0.. {
        let (name, between, end, words) = ALL[(from + k) % ALL.len()];
        let words: Vec<&str> = words.split(' ').collect();
        // Not two of the same after each other: lost ones would not be seen.
        let (mut line, mut at) = (String::new(), dice.next(words.len() as i32) as usize);
        for i in 0..5 {
            line += if i > 0 { between } else { "" };
            line += words[at];
            at = (at + 1 + dice.next(words.len() as i32 - 1) as usize) % words.len();
        }
        line = format!("{line}{end}\n");
        let long = line.chars().count();
        if long > left {
            // Filled up with digits: half a sign would be another one.
            lines.push(("en", "0123456789".chars().cycle().take(left).collect()));
            break;
        }
        left -= long;
        lines.push((name, line));
    }
    lines
}

/// For each language how many characters of how many are right; where one is not, what should stand there and what does.
pub fn compared(lines: &[(&'static str, String)], is: &str) -> Vec<Value> {
    let is: Vec<char> = is.replace("\r\n", "\n").replace('\r', "\n").chars().collect();
    let mut all: Vec<Value> = Vec::new();
    let (mut at, mut place) = (0, 0);
    for (i, (name, line)) in lines.iter().enumerate() {
        let want: Vec<char> = line.chars().collect();
        let same = want.iter().zip(&is[at.min(is.len())..]).take_while(|(a, b)| a == b).count();
        let k = all.iter().position(|v| v["name"] == *name).unwrap_or_else(|| { all.push(json!({ "name": name, "right": 0, "of": 0 })); all.len() - 1 });
        let add = |v: &mut Value, n: usize| *v = json!(v.as_u64().unwrap_or(0) + n as u64);
        add(&mut all[k]["of"], want.len());
        if same == want.len() {
            at += same;
            add(&mut all[k]["right"], same);
        } else {
            // On from where the next line begins, whatever became of this one.
            let next: Vec<char> = lines.get(i + 1).map(|l| l.1.chars().take(6).collect()).unwrap_or_default();
            let rest = &is[at.min(is.len())..];
            let ends = (!next.is_empty()).then(|| rest.windows(next.len()).position(|w| w == next)).flatten().unwrap_or(rest.len().min(want.len()));
            let had = &rest[..ends];
            let tail = want[same..].iter().rev().zip(had[same.min(ends)..].iter().rev()).take_while(|(a, b)| a == b).count();
            add(&mut all[k]["right"], same + tail);
            if all[k]["at"].is_null() {
                let part = |s: &[char]| s.iter().skip(same.saturating_sub(4)).take(14).collect::<String>();
                all[k]["at"] = json!(place + same + 1);
                all[k]["wanted"] = json!(part(&want));
                all[k]["got"] = json!(part(had));
            }
            at += ends;
        }
        place += want.len();
    }
    all
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_language_is_in_it_exactly_that_long_and_others_each_time() {
        for n in [500, 3000] {
            let lines = text(48213, n);
            assert_eq!(lines.iter().map(|l| l.1.chars().count()).sum::<usize>(), n);
            assert_eq!(lines, text(48213, n));
            assert_ne!(lines, text(48214, n));
        }
        let lines = text(3, 3000);
        assert!(ALL.iter().all(|(name, ..)| lines.iter().filter(|l| l.0 == *name).count() >= 3));
    }

    #[test]
    fn a_lost_sign_counts_for_its_language_only_and_is_shown_with_its_place() {
        let lines = text(48213, 1500);
        let whole: String = lines.iter().map(|l| l.1.as_str()).collect();
        let good = compared(&lines, &whole.replace('\n', "\r\n"));
        assert!(good.iter().all(|v| v["right"] == v["of"] && v["at"].is_null()), "{good:?}");
        let emoji = lines.iter().position(|l| l.0 == "emoji").unwrap();
        let before: usize = lines[..emoji].iter().map(|l| l.1.len()).sum();
        let first = whole[before..].chars().next().unwrap();
        let bad = compared(&lines, &format!("{}{}", &whole[..before], &whole[before + first.len_utf8()..]));
        for v in &bad {
            let is = v["right"] == v["of"];
            assert_eq!(is, v["name"] != "emoji", "{v}");
            if !is {
                assert_eq!(v["at"], whole[..before].chars().count() + 1);
                assert!(v["right"].as_u64().unwrap() + 1 >= v["of"].as_u64().unwrap() && v["wanted"] != v["got"], "{v}");
            }
        }
    }
}
