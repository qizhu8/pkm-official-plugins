/** Words on the Windows screen (overlay status bar and cards) and in task reports: English and Simplified Chinese. */

import type { DoKind, Left } from "./request.js";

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
  grantAsker: "Asked by the plugin {plugin}",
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
  idleTitle: "Are you still there? PKM paused",
  takeover: "You moved the mouse — PKM paused",
  /** What only the user can do or answer (request.ts). */
  ask: {
    feature: "Desktop Control", task: "Task", fromAgent: "A question from the agent", agentWrote: "The agent wrote:", whatToDo: "What to do",
    window: "the window “{title}”", thisApp: "this app", still: "Still waiting",
    done: "Done, continue", move: "Move card", stopTask: "Stop the task", answer: "Answer", yourAnswer: "Your answer (never a password or code)",
    until: "If nothing happens by {time}, the task ends.", notLooking: "Until you click Done, PKM neither looks at the screen nor does anything.",
    seen: "On the screen it sees:", seenLabel: "It sees", answerInPkm: "Answer in PKM › Needs You.", otherInPkm: "Another answer? Write it in PKM › Needs You.",
    noPlace: "This PKM cannot take a written answer. Click Stop, or Resume in PKM Chat to go on without one.",
    noSecrets: "Never write a password or code here.", atComputer: "Do this at the computer.",
    notAnswer: "This is not one of the possible answers.", stopped: "The task was stopped.", checking: "PKM looks whether it is done.", passedOn: "The answer went to the agent.",
    left: { password: "Not done yet: the password field is still there.", secure: "Not done yet: Windows still shows its secure screen.",
      admin: "Not done yet: the administrator window is still in front.", front: "Not done yet: the same window is still in front.",
      again: "Not done yet, says the agent after looking at the screen." } as Record<Left, string>,
    kinds: {
      "sign-in": { title: "Please sign in", short: "sign in", why: "PKM never signs in for you.", steps: ["Go to {place}.", "Sign in with your account, up to the page behind it."] },
      password: { title: "Please type your password", short: "type your password", why: "PKM never types or reads passwords.", steps: ["Go to {place}.", "Type your password and press Enter."] },
      code: { title: "Please enter the code", short: "enter the code", why: "PKM never types or reads sign-in codes.", steps: ["Get the code from your phone or your mail.", "Type it in {place} and confirm it."] },
      captcha: { title: "Please solve the captcha", short: "solve the captcha", why: "The page wants to know that you are a person.", steps: ["Solve the captcha in {place}."] },
      admin: { title: "This needs an administrator", short: "answer the administrator prompt", why: "Only you decide about administrator rights.", steps: ["Look at what asks for administrator rights: {place}.", "Allow it only if you expected it; else refuse.", "Close that window."] },
      consent: { title: "Please decide about a permission", short: "decide about a permission", why: "Only you may give a permission in your name.", steps: ["Read what is asked in {place}.", "Accept or refuse it."] },
      "secure-screen": { title: "Windows shows a secure screen", short: "finish the Windows prompt", why: "PKM cannot see it, and only you may answer it.", steps: ["Answer the Windows prompt, or sign in.", "Allow it only if you expected it."] },
      "blocked-app": { title: "PKM may not use this app", short: "do a step in a blocked app", why: "This app is on your block list, or belongs to Windows security.", steps: ["Do what is needed in {place} yourself.", "Then bring another window to the front."] },
      "app-limit": { title: "Outside the apps you allowed", short: "bring an allowed app to the front", why: "The agent was refused several times.", steps: ["Bring an app of this task to the front, or close {place}."] },
      other: { title: "Please do this step yourself", short: "do a step yourself", why: "The agent leaves this step to you.", steps: ["Do the step in {place}."] },
    } as Record<DoKind, { title: string; short: string; why: string; steps: string[] }>,
  },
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
  grantAsker: "由插件 {plugin} 请求",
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
  idleTitle: "你还在吗？PKM 已暂停",
  takeover: "你动了鼠标——PKM 已暂停",
  ask: {
    feature: "桌面操控", task: "任务", fromAgent: "智能体有一个问题", agentWrote: "智能体写道：", whatToDo: "要做什么",
    window: "窗口“{title}”", thisApp: "这个应用", still: "仍在等你",
    done: "已完成，继续", move: "移开卡片", stopTask: "停止任务", answer: "回答", yourAnswer: "你的回答（切勿填写密码或验证码）",
    until: "如果到 {time} 仍无操作，任务就会结束。", notLooking: "在你点“已完成”之前，PKM 不看屏幕，也不做任何操作。",
    seen: "它在屏幕上看到：", seenLabel: "它看到", answerInPkm: "请在 PKM 的“待办”中回答。", otherInPkm: "想给别的回答？请在 PKM 的“待办”中填写。",
    noPlace: "这个版本的 PKM 不能填写回答。请点“停止”，或在 PKM Chat 中点“继续”，不作回答。",
    noSecrets: "切勿在这里填写密码或验证码。", atComputer: "请在电脑上操作。",
    notAnswer: "这不是可选的回答。", stopped: "任务已停止。", checking: "PKM 正在确认是否已完成。", passedOn: "回答已交给智能体。",
    left: { password: "还没完成：密码框仍然在。", secure: "还没完成：Windows 仍显示安全屏幕。", admin: "还没完成：管理员窗口仍在最前面。",
      front: "还没完成：同一个窗口仍在最前面。", again: "智能体看了屏幕后认为还没完成。" },
    kinds: {
      "sign-in": { title: "请登录", short: "请登录", why: "PKM 从不替你登录。", steps: ["转到{place}。", "用你的账号登录，直到进入登录后的页面。"] },
      password: { title: "请输入你的密码", short: "请输入密码", why: "PKM 从不输入或读取密码。", steps: ["转到{place}。", "输入密码并按回车键。"] },
      code: { title: "请输入验证码", short: "请输入验证码", why: "PKM 从不输入或读取验证码。", steps: ["从手机或邮件中查看验证码。", "在{place}中输入并确认。"] },
      captcha: { title: "请完成人机验证", short: "请完成人机验证", why: "网页要确认你是真人。", steps: ["在{place}中完成人机验证。"] },
      admin: { title: "这一步需要管理员权限", short: "请处理管理员提示", why: "管理员权限只能由你决定。", steps: ["看清是谁在请求管理员权限：{place}。", "只有在你预料之中时才允许，否则拒绝。", "关闭那个窗口。"] },
      consent: { title: "请决定是否授权", short: "请决定是否授权", why: "只有你能以自己的名义授权。", steps: ["阅读{place}中请求的内容。", "接受或拒绝。"] },
      "secure-screen": { title: "Windows 显示了安全屏幕", short: "请处理 Windows 提示", why: "PKM 看不到它，也只有你能回答。", steps: ["回答 Windows 的提示，或登录。", "只有在你预料之中时才允许。"] },
      "blocked-app": { title: "PKM 不能使用这个应用", short: "请在被屏蔽的应用中操作", why: "这个应用在你的屏蔽列表中，或属于 Windows 安全功能。", steps: ["请自己在{place}中完成需要的操作。", "然后把别的窗口切到最前面。"] },
      "app-limit": { title: "超出了你允许的应用", short: "请把允许的应用切到最前面", why: "智能体已多次被拒绝。", steps: ["把这个任务的应用切到最前面，或关闭{place}。"] },
      other: { title: "请你自己完成这一步", short: "请自己完成一步", why: "智能体把这一步留给你。", steps: ["在{place}中完成这一步。"] },
    },
  },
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
