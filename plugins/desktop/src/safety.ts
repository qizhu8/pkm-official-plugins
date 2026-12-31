/**
 * Which batches need the user's review before they run, decided before anything is sent to the helper:
 *   - `approve`: send, post, submit, pay, delete, install/uninstall, security settings, and any batch whose words look sensitive
 *     while its `intent` does not say so. It waits for the user's click; no answer means that nothing is done;
 *   - `ok`: everything else.
 * Password fields, admin windows and blocked apps are refused by the helper itself (a handoff), not reviewed here.
 * Rules are word lists in English and Chinese plus a few app-specific chords (Enter / Ctrl+Enter in a message box).
 */
import type { ActionV2, ConfirmKind, SensitiveKind } from "@pkm/sdk/contracts/computer-v2";

export interface Probe {
  window?: { app?: string; title?: string; elevated?: boolean; self?: boolean } | null;
  element?: { role?: string; name?: string; password?: boolean } | null;
}
export interface Review { level: "ok" | ConfirmKind; kind?: SensitiveKind; label?: string; why?: string; /** It is about starting `label`. */ open?: boolean }

const WORDS: Array<[SensitiveKind, RegExp]> = [
  ["delete-permanent", /\b(delete permanently|permanently delete|empty (the )?recycle bin|shred|erase all|wipe)\b|永久删除|彻底删除|清空回收站/i],
  ["payment", /\b(pay|pay now|buy|buy now|purchase|place (your )?order|checkout|check out|confirm (order|payment)|subscribe|transfer money|send money)\b|付款|支付|购买|下单|结账|转账|订阅/i],
  // It runs what somebody wrote, and that can do everything.
  ["unknown", /\b(run|execute)\b.{0,12}\b(macro|script)s?\b|(运行|执行).{0,6}(宏|脚本)/i],
  ["install", /\b(install|uninstall|remove program|run as administrator)\b|安装|卸载/i],
  ["security-settings", /\b(firewall|defender|bitlocker|uac|user account control|password settings|sign-in options|privacy (&|and) security)\b|防火墙|安全中心|隐私和安全|登录选项/i],
  ["send", /\b(send|send now|send message)\b|发送/i],
  ["post", /\b(post|publish|tweet|upload)\b|发布|发表|上传/i],
  ["submit", /\b(submit|save and send|sign and send|accept invitation|approve|merge)\b|提交|批准|合并/i],
  ["delete", /\b(delete|trash|move to (the )?recycle bin|discard)\b|删除|丢弃/i],
];

const LEVEL: Record<SensitiveKind, ConfirmKind> = {
  send: "approve", post: "approve", submit: "approve", delete: "approve",
  "delete-permanent": "approve", payment: "approve", install: "approve", "security-settings": "approve", unknown: "approve",
};
const RANK: SensitiveKind[] = ["delete-permanent", "payment", "install", "security-settings", "send", "post", "submit", "delete", "unknown"];

const MESSAGING = /outlook|olk|teams|ms-teams|slack|discord|telegram|whatsapp|signal|wechat|weixin|qq|dingtalk|lark|feishu|thunderbird|zoom|skype|mail/i;
const COMPOSE = /message|reply|compose|comment|chat|type a|write|消息|回复|评论|输入/i;

export function kindOf(text: string): SensitiveKind | null {
  for (const [kind, re] of WORDS) if (re.test(text)) return kind;
  return null;
}

/** The strongest sensitive kind among several (or null). */
function strongest(kinds: Array<SensitiveKind | null>): SensitiveKind | null {
  const found = kinds.filter((k): k is SensitiveKind => !!k);
  return found.length ? found.sort((a, b) => RANK.indexOf(a) - RANK.indexOf(b))[0] : null;
}

const POINTER_CLICK = new Set(["click", "double_click", "triple_click"]);

/** What the helper says about an `open`: whether it needs the user, and what would be started. */
export interface Opening { level: "ok" | "review" | "refused"; why?: string | null; app?: string; shown?: string }

/** A button whose name does not say what it does: then the intent does. */
const GENERAL = /^(ok|okay|yes|continue|confirm|next|done|finish|go|apply|save|是|好|确定|继续|确认|下一步|完成|应用|保存)\W*$/i;
/** “Upload file” in a menu: it opens a dialog or asks for the file; what uploads comes after it. */
const opensUpload = (e: Probe["element"]) => e?.role === "menu item" && /upload|上传/i.test(e.name ?? "") && kindOf((e.name ?? "").replace(/upload|上传/gi, "")) === null;

/**
 * Review one batch. `probes[i]` is what is under pointer action `i` (window and element); `focused` is the element
 * that receives typing and keys; `foreground` the active window. `middle`: more parts of the same step follow. Then the
 * intent, which is about all of them, counts only where the thing itself does not say what it does.
 */
export function review(actions: ActionV2[], intent: string, probes: Array<Probe | null>, focused: Probe["element"], foreground: Probe["window"], openings: Opening[] = [], middle = false): Review {
  const seen: SensitiveKind[] = [];
  const why: string[] = [];
  let opens = false, plain = true;
  actions.forEach((a, i) => {
    const p = probes[i];
    if (POINTER_CLICK.has(a.type)) plain &&= !!p?.element?.name?.trim() && !GENERAL.test(p.element.name.trim());
    else if (a.type === "keypress") plain &&= !a.keys.some(k => /^(enter|return)$/i.test(k));
    if (POINTER_CLICK.has(a.type) && opensUpload(p?.element)) opens = true;
    else if (POINTER_CLICK.has(a.type) && p?.element?.name) {
      const k = kindOf(p.element.name);
      // A "Delete" button in a file manager goes to the Recycle Bin; elsewhere a delete may be final.
      if (k) { seen.push(k); why.push(`${a.type} on “${p.element.name}”`); }
    }
    if (a.type === "keypress") {
      const keys = a.keys.map(k => k.toUpperCase());
      const has = (k: string) => keys.includes(k);
      const app = `${foreground?.app ?? ""} ${foreground?.title ?? ""}`;
      if (has("SHIFT") && (has("DELETE") || has("DEL"))) { seen.push("delete-permanent"); why.push("Shift+Delete"); }
      else if ((has("DELETE") || has("DEL")) && keys.length === 1 && /explorer|file explorer|文件资源管理器/i.test(app)) { seen.push("delete"); why.push("Delete in File Explorer"); }
      else if ((has("ENTER") || has("RETURN")) && MESSAGING.test(app) && (has("CTRL") || has("CONTROL") || COMPOSE.test(focused?.name ?? "") || focused?.role === "edit")) {
        seen.push("send"); why.push(`${keys.join("+")} in ${foreground?.app || foreground?.title}`);
      } else if ((has("CTRL") || has("CONTROL")) && (has("ENTER") || has("RETURN")) && /outlook|mail|thunderbird/i.test(app)) {
        seen.push("send"); why.push("Ctrl+Enter in mail");
      }
    }
  });
  // A program that is not an ordinary installed one, a script, an installer: only the user lets it start.
  const start = openings.find(o => o.level === "review");
  if (start) return { level: "approve", kind: "unknown", label: start.shown ?? intent, why: start.why ?? undefined, open: true };
  const declared = kindOf(intent);
  const found = strongest(seen);
  if (!found) {
    // The agent says it sends/pays/deletes: review it as it says, even if the screen did not show the words.
    if (declared && declared !== "submit" && declared !== "delete" && !((middle || opens && declared === "post") && plain)) return { level: LEVEL[declared], kind: declared, label: intent, why: "the intent says so" };
    return { level: "ok" };
  }
  // Words on the screen look sensitive but the intent does not say anything like it: ask, never auto-continue.
  if (!declared) return { level: "approve", kind: found, label: intent, why: `${why.join("; ")} — the intent does not say so` };
  const kind = strongest([found, declared]) ?? found;
  return { level: LEVEL[kind], kind, label: intent, why: why.join("; ") };
}
