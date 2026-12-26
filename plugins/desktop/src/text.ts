/** Words on the Windows screen (overlay status bar and cards) and in task reports: English and Simplified Chinese. */

export type Lang = "en" | "zh-hans";

const EN = {
  panelStop: "Press Esc twice to stop at once",
  panelLooking: "Looking at the screen",
  panelChoosing: "Choosing the next step",
  panelDecision: "Waiting for your decision",
  panelPaused: "Paused — click Resume to go on",
  panelYourTurn: "Your turn",
  panelEarlier: "+{n} earlier",
  working: "PKM is working",
  paused: "PKM paused",
  confirm: "PKM waits for you",
  handoff: "Your turn",
  pause: "Pause",
  resume: "Resume",
  stop: "Stop",
  hint: "Esc Esc to stop",
  grantTitle: "Let PKM control this computer for {minutes} min?",
  grantTask: "Task: {goal}",
  grantApps: "Apps: any except blocked ones (password managers, Windows Security, terminals…)",
  grantAppsOnly: "Apps: only {apps}",
  grantAppsRest: "It still sees the whole screen; these may open other apps",
  grantModel: "Screen images go only to {model} and are never stored",
  grantStop: "Stop any time: move the mouse, press Esc twice, or click Stop",
  allowFor: "Allow {minutes} min",
  deny: "Deny",
  countdownTitle: "{label} in {seconds} s",
  sendNow: "Do it now",
  approveTitle: "{label}?",
  allowOnce: "Allow once",
  handoffTitle: "Please do this yourself, then click Resume",
  idleTitle: "Are you still there? PKM paused",
  takeover: "You moved the mouse — PKM paused",
  sensitive: {
    send: "Send", post: "Post", submit: "Submit", delete: "Delete", "delete-permanent": "Delete permanently", payment: "Pay or buy",
    install: "Install or uninstall", "security-settings": "Change security settings", unknown: "Do something PKM could not classify",
  } as Record<string, string>,
};

const ZH: typeof EN = {
  panelStop: "连按两次 Esc，立即停止",
  panelLooking: "正在查看屏幕",
  panelChoosing: "正在选择下一步",
  panelDecision: "等待你决定",
  panelPaused: "已暂停，点击“继续”接着做",
  panelYourTurn: "该你了",
  panelEarlier: "+{n} 个更早步骤",
  working: "PKM 正在操作",
  paused: "PKM 已暂停",
  confirm: "PKM 在等你",
  handoff: "该你了",
  pause: "暂停",
  resume: "继续",
  stop: "停止",
  hint: "按两下 Esc 停止",
  grantTitle: "允许 PKM 操控这台电脑 {minutes} 分钟？",
  grantTask: "任务：{goal}",
  grantApps: "应用：除已屏蔽的以外都可以（密码管理器、Windows 安全中心、终端……）",
  grantAppsOnly: "应用：只限 {apps}",
  grantAppsRest: "它仍能看到整个屏幕；这些应用也可能打开别的应用",
  grantModel: "屏幕画面只发给 {model}，从不保存",
  grantStop: "随时停止：动鼠标、按两下 Esc，或点停止",
  allowFor: "允许 {minutes} 分钟",
  deny: "拒绝",
  countdownTitle: "{seconds} 秒后{label}",
  sendNow: "立即执行",
  approveTitle: "{label}？",
  allowOnce: "允许一次",
  handoffTitle: "请你自己完成这一步，然后点“继续”",
  idleTitle: "你还在吗？PKM 已暂停",
  takeover: "你动了鼠标——PKM 已暂停",
  sensitive: {
    send: "发送", post: "发布", submit: "提交", delete: "删除", "delete-permanent": "永久删除", payment: "付款或购买",
    install: "安装或卸载", "security-settings": "更改安全设置", unknown: "执行一个 PKM 无法判断的操作",
  },
};

export function systemLang(): Lang {
  const locale = (() => { try { return Intl.DateTimeFormat().resolvedOptions().locale; } catch { return "en"; } })();
  return /^zh/i.test(locale) ? "zh-hans" : "en";
}

export function words(lang: Lang) {
  return lang === "zh-hans" ? ZH : EN;
}

export function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
}

/** Labels the helper shows on its status bar. */
export function overlayLabels(lang: Lang) {
  const w = words(lang);
  return { working: w.working, paused: w.paused, confirm: w.confirm, handoff: w.handoff, pause: w.pause, resume: w.resume, stop: w.stop, hint: w.hint };
}
