/** Words on the Windows screen (overlay status bar and cards) and in task reports: English and Simplified Chinese. */

import type { DoKind, Left } from "./request.js";

export type Lang = "en" | "zh-hans";

const EN = {
  panelStop: "Press Esc twice to stop",
  panelLooking: "Looking at the screen",
  panelChoosing: "Choosing the next step",
  panelDecision: "Waiting for your decision",
  panelPaused: "Paused. Click Resume to go on",
  panelYourTurn: "Your turn",
  /** Between a step and what came of it. */
  panelResult: ": ", panelCheck: "please check", panelNotDone: "not done",
  working: "PKM is working",
  paused: "PKM is paused",
  confirm: "PKM waits for you",
  handoff: "Your turn",
  pause: "Pause",
  resume: "Resume",
  stop: "Stop",
  hint: "Press Esc twice to stop",
  copy: "Copy", copied: "Copied",
  /** On the screens without the task list; {screen}: "2 (right)". */
  away: "PKM is working on screen {screen} · Press Esc twice to stop",
  /** While a program starts: its window may come up there first. */
  awayOpening: "PKM opens a window and brings it to screen {screen} · Press Esc twice to stop",
  awayPaused: "PKM waits on screen {screen} · Press Esc twice to stop",
  awayHere: "PKM is working here · Press Esc twice to stop",
  awayHerePaused: "PKM waits · Press Esc twice to stop",
  pointer: { right: "Right-click", middle: "Middle click", double: "Double-click", triple: "Triple click" }, places: { left: "left", middle: "middle", right: "right", top: "top", bottom: "bottom" } as Record<string, string>,

  allow: "Allow", deny: "Don't allow", allowOnce: "Allow this time",
  /** A task: allowed until it ends. */
  grantTitle: "Let PKM do this on your computer?",
  grantFrom: "Asked by {who}",
  grantApps: "Apps: any, except the ones you blocked",
  grantAppsOnly: "Apps: only {apps}. These may open others.",
  grantScreen: "Screen:", grantScreenAuto: "where you click Allow",
  grantReader: "PKM reads what is in {apps}. Such a program may then think that a screen reader is running, until it is restarted.", grantReaderCode: " In VS Code the setting “editor.accessibilitySupport: off” prevents that.",
  grantModel: "The model {model} gets pictures and texts from the screen. PKM does not store the pictures.",
  grantEnds: "It ends when the task is done. After {minutes} minutes of work or {tokens} tokens, PKM asks you before it goes on.",
  grantNext: "Also allow the next tasks of {who} until {time}",
  grantStop: "Move the mouse and PKM waits; leave it alone and PKM goes on. Esc twice stops.",
  /** With "Continue by itself" off. */
  grantStopOnly: "Esc twice stops. If you move the mouse, PKM pauses until you click Resume.",
  /** A session: no task that ends, so it has a time. */
  sessionTitle: "Let {who} use this computer until {time}?",
  sessionFor: "What for: {goal}",
  sessionUntil: "Until:",
  sessionEnds: "It ends at the time you choose. Two minutes before, PKM tells you.",
  soonTitle: "{who} stops using this computer at {time}",
  soonMore: "Until {time}", soonEnd: "Let it end",

  sendNow: "Do it now",
  approveTitle: "{label}?",
  openReview: "Open {what}?",
  idleTitle: "Are you still there?", idleText: "Nobody has used the mouse or keyboard for {minutes} minutes, so PKM paused. Click Resume to go on.",
  takeover: "You moved the mouse. PKM paused",
  /** Behind a step: PKM brought its window from another screen. */
  movedHere: " · moved the window to this screen",
  /** The user uses the computer: it goes on by itself. */
  waits: "PKM waits while you use the mouse or keyboard",
  waitsOwn: "The mouse is on a window of PKM. Move it away and PKM goes on",
  waitsLong: "You are using the computer. PKM goes on when you leave it alone for 10 seconds, or click Resume",
  yoursTitle: "Do you want to take over?", yoursText: "You are working in the window PKM uses. PKM waits. If you leave the computer alone for 10 seconds, it goes on.",
  yoursTake: "I take over", yoursGo: "PKM goes on",
  waiting: "PKM waits",
  over: { done: "Finished", stopped: "Stopped", failed: "Not finished" }, close: "Close",
  wentBack: "Your windows are back where they were.",
  screenGone: "The screen PKM worked on is gone. PKM paused",
  /** A task for each item of a list (job.ts). */
  job: {
    of: "{done} of {all}", check: "{n} to check", failed: "{n} not done", comma: ", ", each: "[each item]", items: "{n} items, one after the other:", more: "and {n} more",
    done: "{done} of {all} done.", toCheck: "Please check: {names}.", notDone: "Not done: {names}.", allListed: "All {n} are in the list, none twice.", notListed: "Not in the list: {names}.", listedTwice: "More than once in the list: {names}.", notVerified: "Sent, but not verified in a list: the page the job began at has none.", left: "{n} not begun.",
    ends: "It ends when all items are done. If one item needs more than {minutes} minutes or {tokens} tokens, PKM asks you before it goes on.",
    row: "Stopped: {n} items in a row did not work.",
  },
  /** The test of mouse and keyboard (hands.ts); `window`: what its own window says. */
  hands: {
    title: "Test of mouse and keyboard", begins: "Opening the test window…", stopped: "The test stopped because you used the mouse or keyboard. Start it again when you like.", busy: "A desktop task is running. Stop it first.",
    failed: {
      window: "PKM could not test: Windows closed its test window, and a second try in another way did not work either. Nothing on your computer was changed. Try again. If it happens again, click Copy result and paste it into PKM Chat: it says what Windows reported.",
      front: "PKM could not test: another window stayed in front of the test window. Close or minimize windows that are always on top, then test again.",
      input: "PKM stopped the test because something came between: another window, or a screen that changed. Test again when nothing else is open on that screen.",
      helper: "PKM could not test: its desktop program ended in the middle. Every key and button is let go. Try again. If it happens again, click Copy result and paste it into PKM Chat.",
    },
    window: { speed: "PKM tests mouse and keyboard in this window.\nPlease leave them alone for about 1 minute. Esc twice stops the test.", long: "One long line, without letting go", clicks: "Clicks, wheel and keys", text: "10,000 characters",
      screens: "Is the pointer exact on this screen?", quiet: "What works without your mouse?", stop: "How fast does it stop?",
      mouse: "Now you: move your mouse while PKM draws.\nPKM has to stop at once.", esc: "And once more: press Esc twice while PKM draws." },
  },
  /** Files a job saves (saving.ts). */
  save: {
    card: "It saves one file for each row and changes nothing in the tool. Before it begins PKM asks you for the folder and the file names. It never overwrites a file.",
    where: "Where should the {n} files go?", ownFolder: "For another folder, write its whole path.", badFolder: "PKM cannot save into “{folder}”. Choose a folder of your own on this computer, with its whole path.",
    names: "What should the {n} files be called?", asShown: "Like this: {pattern}", more: "… and {n} more", twice: "{n} would have the same name as another one: they get (2), (3) …", ending: "Each file keeps its own ending, such as .tsv.", ownNames: "For other names, write a pattern. You can use {columns}.",
    badColumn: "“{pattern}” uses a column that is not in the table.", badName: "“{pattern}” cannot be a file name.", there: "{n} of these files are in the folder already.", leaveOut: "Leave those out", again: "Save them again, with (2)", before: "was there before", allThere: "All of these files are in the folder already.",
    review: "Save the files with these options?", ok: "OK, save all with these options", small: "much smaller than the other files: {size}", gone: "“{name}” is not in the folder any more, or it was changed", file: "File", all: "{n} files are complete in {folder}.", lost: "Not in the folder any more: {names}.",
  },
  /** Pages in Real Browser, and the same steps for a table (rows.ts). */
  web: {
    onlySaves: "“{name}” would change something in the tool. This job only saves files, so PKM does not press it", wouldChange: "the option “{name}” is on and would change something in the tool. This job only saves files", noSave: "no folder was chosen for the files of this job",
    on: "on", off: "off", savedAs: "File name", inFolder: "Folder", noFolder: "PKM may not save into {folder}", fileFrom: "The file comes from another address: {site}. Is that right?", takeFrom: "Yes, also from {site}", wasThere: "“{name}” was there already and stays as it is", ownType: "the file has its own ending {type}",
    emptyFile: "the file is empty; it was not saved", webPage: "a web page came instead of the file; it was not saved", brokeOff: "the download broke off", noFile: "no file came", loading: "Saving {name}: {got}{all}", preparing: "Waiting for the file {name}", inPage: "it opened in the page instead of being saved: {url}", stalled: "the download did not go on",
    notThere: "“{name}” is not in the folder as it was saved", otherLines: "the file has {lines} lines, the page says {said}", twin: "the same content as the file of “{row}”", lines: "{n} lines",
    where: "Web pages: in Real Browser “{browser}”, in a page of its own, on {sites}.", whereOpen: "Works in your open tab “{title}”, in Real Browser “{browser}”, on {sites}.",
    protects: "Your page “{title}” stays as it is: {why}.", whyKept: { unsaved: "there is unsaved input", download: "a file is being sent or saved", playing: "something is playing", yours: "you or another task use it", hidden: "you hide it from agents" },
    pageIn: "Page:", inOpen: "in my open tab", inWindow: "in a new window", files: "Files it may upload: only from {folders}", rows: "{n} rows", earlier: "{n} of them were done in an earlier run and are left out.",
    noModel: "The same steps for each row. No model decides, no pictures are taken, and your mouse is not used. Where the page is different, PKM stops and asks you.",
    reviews: "Before it submits a row, PKM shows you what will be sent.", stop: "You can keep using the computer. To end the job click Stop in the task list or in PKM Chat; Esc does not stop it.",
    stopMixed: "While it works in Real Browser you can keep using the computer; then only Stop ends it, not Esc.", panelStop: "Only Stop ends this, not Esc",
    way: " · in Real Browser", waits: "Waiting for your OK",
    reviewTitle: "Is this right? “{button}”{item}", reviewFrom: "Read from the page just now: Real Browser “{browser}”, {site}. If something changes there, PKM asks again.",
    right: "Before each submit: {right}", tools: { show: "Show the page", slower: "Slower", faster: "Faster", step: "Step by step", nextStep: "Next step", bySelf: "Go on by itself" }, stepWaits: "Next: {what}. Click “Next step”",
    asks: "the page asks: “{text}”", pageAsks: "The page asks", notEntered: "Not done", colon: ": ", readBack: "Read what the page says", learns: "PKM's model does the first row and shows you what will be sent. The other rows are done in the same way, without a model; where a row is different, the model looks again.",
    reviewFromApp: "Read from the window just now: {app}. If something changes there, PKM asks again.",
    ok: "OK, {button}", notThis: "Not this one", rest: "OK for the rest of this job",
    using: "You are using this tab. Click Resume when PKM may go on.", hidden: "You hid this tab. PKM goes on when you show it again.",
    handoff: { login: "Please sign in, in the job's tab of Real Browser “{browser}”. PKM goes on by itself.", mfa: "Please enter the code, in the job's tab of Real Browser “{browser}”. PKM goes on by itself.", captcha: "Please solve the captcha, in the job's tab of Real Browser “{browser}”. PKM goes on by itself.",
      payment: "This page asks for payment details, in the job's tab of Real Browser “{browser}”. PKM does not fill them in; it goes on when the page is gone." } as Record<string, string>,
    gone: "the job's tab was closed", ended: "Real Browser ended the job's access",
    differs: "{row}: the page is different here.", unknown: "{row}: it was submitted, but PKM cannot see whether it worked. PKM will not submit it again.",
    skip: "Leave this one out", again: "Try again", next: "Go on with the next", stopJob: "Stop",
    notOk: "you said: not this one", noAnswer: "nobody answered", noSee: "the page does not show {label}", isNot: "{label}: {is}, expected {wanted}", was: "{label} (in the first row: “{was}”)",
    notWritten: "PKM could not write down that this row is being sent, so it was not sent. Is the disk full?", openBrowser: "Open {site} in a window of Real Browser. Then it goes on by itself.", oldBrowser: "This Real Browser cannot save files for a job yet. Please update it.", cut: "PKM ended in the moment it was sent",
    round: "{progress} in this round", unclearJob: "{row}: it was sent, but PKM cannot see whether it worked. Please say in the job how it went.",
    listLook: "Look in the tool's own list", listBefore: "Read the list before the first row", listAfter: "Look whether every row is in the list", notInList: "it is not in the list", twiceInList: "it is in the list {n} times", inList: "found in the list", notSent: "nothing was submitted for it", noList: "other rows went wrong, and there is no list to look in", unseen: "Nothing on the page says that this row was taken over", pressedAlready: "The submit of this row was pressed already", none: "“{name}” is not there", several: "“{name}” is there {n} times", disabled: "“{name}” cannot be used now", took: "{name}: {is}, expected {wanted}", expected: "“{what}” is not there", expectedGone: "“{what}” is still there", isValue: "{what}: {is}, expected {wanted}", look: "Stop here, I look", looks: "{row}: stopped for you. Take the time you need, then click Resume", yours: "{row}: did you do this row yourself?", yoursSeen: "In the page you clicked “{label}”", yoursYes: "Yes, next row", yoursNo: "No, go on", byUser: "done by you", wanted: "expected {wanted}", empty: "empty", waitsFor: "Waiting for “{what}: {wanted}” … now: {is}", waitsText: "Waiting for “{what}” …", unread: "the page could not be read for {n} seconds", isRight: "“{is}” is right, go on", planned: "{label} (planned: {wanted})", nobody: "{why}. Nobody answered; it comes again at the end", doAgain: "Do these again", leftOut: "Left out", result: "Result", why: "Why",
    site: "the page leads to {site}, which is not part of this job", changed: "the page changed three times while you were asked", refusedFile: "the page did not take the file ({why})",
    sends: "“{name}” sends something, and the step does not say so (do: submit)",
    done: { open: "Open {what}", start: "Open {what}", click: "Click “{name}”", fill: "Fill in “{name}”", choose: "Choose “{option}” in “{name}”", check: "Tick “{name}”", uncheck: "Untick “{name}”", upload: "Give the page {file}", press: "Press {key}", expect: "Check: “{what}”", submit: "Click “{name}”", download: "Save the file with “{name}”", at: "{step} ({in})" } as Record<string, string>,
  },
  /** What a task used (usage.ts). */
  used: {
    credits: "{n} credits", credit: "1 credit", atLeast: "At least {n} credits", atLeastOne: "At least 1 credit", notTold: "Credits not reported", tokens: "{about}{n} tokens", comma: ", ",
    byAuto: "{model} (chosen by Auto)", autoUnknown: "Auto: Copilot chooses the model. It does not say which one it was.",
    toldAll: "The credits are what GitHub Copilot reported for all {calls} model calls.", toldSome: "GitHub Copilot reported credits for {n} of {calls} model calls. The others are not counted.",
    toldNone: "GitHub Copilot reported no credits for these calls, and PKM does not guess them.",
    calls: "Steps: {steps}. Model calls: {calls}, {pictures} of them with a picture.", counts: "Tokens: {about}{input} in ({cached} of them cached), {output} out.",
    time: "Time: the model {model} s, looking {look} s, acting and waiting for pages {act} s.",
    share: "That is {share} % of what a task may use ({limit} tokens).",
  },
  about: "about ",
  endDone: "Done: {text}", endFailed: "Not done: {text}", endStopped: "Stopped: {text}",
  /** The limit of work or tokens is reached. */
  more: {
    title: "Not finished yet. Keep going?", why: { time: "PKM has worked for {n} minutes.", tokens: "PKM has used what one task may use ({n} tokens).", steps: "PKM has done {n} steps." } as Record<string, string>,
    done: "Done: {done}", nothing: "Done: nothing yet", left: "Still to do: {left}", rest: "the rest of the task", again: "“Keep going” gives the same amount again.", keep: "Keep going", short: "say whether PKM should keep going",
  },
  /** What only the user can do or answer (request.ts). */
  ask: {
    feature: "Desktop Control", task: "Task", fromAgent: "A question from PKM", agentWrote: "The agent wrote:", whatToDo: "What to do",
    window: "the window “{title}”", thisApp: "this app", still: "Still waiting",
    done: "Done, continue", stopTask: "Stop the task", answer: "Answer", yourAnswer: "Your answer (never a password or code)",
    after: "Then click “Done, continue”. PKM looks at the screen and goes on with the task.",
    until: "If nothing happens by {time}, the task ends.", notLooking: "Until then PKM does not look at the screen and does nothing.",
    seen: "On the screen it sees:", seenLabel: "It sees", answerInPkm: "Answer in PKM › Needs You. PKM then goes on.", otherInPkm: "PKM goes on when you answer. Another answer? Write it in PKM › Needs You.",
    noPlace: "This PKM cannot take a written answer. Click Stop, or Resume in PKM Chat to go on without one.",
    noSecrets: "Never write a password or code here.", atComputer: "Do this at the computer.",
    notAnswer: "This is not one of the possible answers.", stopped: "The task was stopped.", checking: "PKM looks whether it is done.", passedOn: "PKM has your answer.",
    left: { password: "Not done yet: the password field is still there.", secure: "Not done yet: Windows still shows its secure screen.",
      admin: "Not done yet: the administrator window is still in front.", front: "Not done yet: the same window is still in front.",
      again: "Not done yet, says the agent after looking at the screen." } as Record<Left, string>,
    kinds: {
      "sign-in": { title: "Sign in with your account in {place}.", short: "sign in", why: "PKM never signs in for you." },
      password: { title: "Type your password in {place} and press Enter.", short: "type your password", why: "PKM never types or reads passwords." },
      code: { title: "Type the code from your phone or mail in {place}.", short: "enter the code", why: "PKM never types or reads sign-in codes." },
      captcha: { title: "Solve the captcha in {place}.", short: "solve the captcha", why: "The page wants to know that you are a person." },
      admin: { title: "Answer the administrator prompt of Windows. Allow it only if you expected it.", short: "answer the administrator prompt", why: "Only you decide about administrator rights." },
      consent: { title: "Read what is asked in {place}, then accept or refuse it.", short: "decide about a permission", why: "Only you may give a permission in your name." },
      "secure-screen": { title: "Answer the Windows prompt, or sign in to Windows.", short: "finish the Windows prompt", why: "PKM cannot see this screen, and only you may answer it." },
      "blocked-app": { title: "Do this step in {app} yourself.", short: "do a step in {app}", why: "{app} is on the list of apps PKM never touches." },
      "app-limit": { title: "Bring an app of this task to the front, or close {place}.", short: "bring an allowed app to the front", why: "You limited this task to some apps, and another one is in the way." },
      other: { title: "Do this step yourself.", short: "do a step yourself", why: "PKM leaves this step to you." },
    } as Record<DoKind, { title: string; short: string; why: string }>,
  },
  sensitive: {
    send: "Send", post: "Post", submit: "Submit", delete: "Delete", "delete-permanent": "Delete permanently", payment: "Pay or buy",
    install: "Install or uninstall", "security-settings": "Change security settings", unknown: "Do something PKM cannot judge",
  } as Record<string, string>,
};

const ZH: typeof EN = {
  panelStop: "连按两次 Esc 停止",
  panelLooking: "正在查看屏幕",
  panelChoosing: "正在选择下一步",
  panelDecision: "等待你决定",
  panelPaused: "已暂停，点“继续”接着做",
  panelYourTurn: "该你了",
  panelResult: "：", panelCheck: "请检查", panelNotDone: "没有完成",
  working: "PKM 正在操作",
  paused: "PKM 已暂停",
  confirm: "PKM 在等你",
  handoff: "该你了",
  pause: "暂停",
  resume: "继续",
  stop: "停止",
  hint: "连按两次 Esc 停止",
  copy: "复制", copied: "已复制",
  away: "PKM 正在屏幕 {screen} 上操作 · 连按两次 Esc 停止",
  awayOpening: "PKM 正在打开窗口，会把它移到屏幕 {screen} · 连按两次 Esc 停止",
  awayPaused: "PKM 在屏幕 {screen} 上等你 · 连按两次 Esc 停止",
  awayHere: "PKM 正在这里操作 · 连按两次 Esc 停止",
  awayHerePaused: "PKM 在等你 · 连按两次 Esc 停止",
  pointer: { right: "右键单击", middle: "中键单击", double: "双击", triple: "三击" }, places: { left: "左", middle: "中", right: "右", top: "上", bottom: "下" },

  allow: "允许", deny: "不允许", allowOnce: "只允许这次",
  grantTitle: "让 PKM 在你的电脑上做这件事？",
  grantFrom: "请求方：{who}",
  grantApps: "应用：除了你屏蔽的，都可以用",
  grantAppsOnly: "应用：只用 {apps}。这些应用可能会打开别的应用。",
  grantScreen: "屏幕：", grantScreenAuto: "你点“允许”的那块",
  grantReader: "PKM 会读取 {apps} 里的内容。这类程序可能会以为有屏幕阅读器在运行，重新启动它就恢复。", grantReaderCode: "在 VS Code 里，把“editor.accessibilitySupport”设为 off 就不会这样。",
  grantModel: "模型 {model} 会收到屏幕上的画面和文字。PKM 不保存画面。",
  grantEnds: "任务完成就结束。操作满 {minutes} 分钟或用满 {tokens} 个 token 时，PKM 会先问你再继续。",
  grantNext: "{time} 之前，{who}的后续任务也允许",
  grantStop: "你动鼠标，PKM 就等着；你不动了，PKM 就继续。连按两次 Esc 停止。",
  grantStopOnly: "连按两次 Esc 停止。你一动鼠标，PKM 就暂停，点“继续”才接着做。",
  sessionTitle: "让{who}使用这台电脑到 {time}？",
  sessionFor: "用途：{goal}",
  sessionUntil: "到：",
  sessionEnds: "到你选的时间就结束。提前两分钟，PKM 会告诉你。",
  soonTitle: "{who}到 {time} 就不再使用这台电脑",
  soonMore: "延长到 {time}", soonEnd: "到时结束",

  sendNow: "立即执行",
  approveTitle: "{label}？",
  openReview: "打开 {what}？",
  idleTitle: "你还在吗？", idleText: "已有 {minutes} 分钟没人用鼠标或键盘，PKM 先暂停了。点“继续”接着做。",
  takeover: "你动了鼠标，PKM 已暂停",
  movedHere: " · 已把窗口移到这块屏幕",
  waits: "你在用鼠标或键盘，PKM 先等着",
  waitsOwn: "鼠标停在 PKM 的窗口上。移开它，PKM 就继续",
  waitsLong: "你正在用电脑。你停下 10 秒，或点“继续”，PKM 就接着做",
  yoursTitle: "你要自己来吗？", yoursText: "你正在操作 PKM 使用的窗口，PKM 先等着。你停下 10 秒，它就继续。",
  yoursTake: "我自己来", yoursGo: "让 PKM 继续",
  waiting: "PKM 在等",
  over: { done: "已完成", stopped: "已停止", failed: "没有做完" }, close: "关闭",
  wentBack: "你的窗口已回到原来的位置。",
  screenGone: "PKM 使用的屏幕不见了，PKM 已暂停",
  job: {
    of: "{done} / {all}", check: "{n} 项待检查", failed: "{n} 项没有完成", comma: "，", each: "［每一项］", items: "共 {n} 项，逐一进行：", more: "还有 {n} 项",
    done: "{all} 项中完成了 {done} 项。", toCheck: "请检查：{names}。", notDone: "没有完成：{names}。", allListed: "这 {n} 项都在列表里，没有重复。", notListed: "列表里没有：{names}。", listedTwice: "列表里不止一次：{names}。", notVerified: "已提交，但没有在列表中核对：任务开始的页面上没有列表。", left: "还有 {n} 项没有开始。",
    ends: "全部完成就结束。某一项操作超过 {minutes} 分钟或用满 {tokens} 个 token 时，PKM 会先问你再继续。",
    row: "已停止：连续 {n} 项没有成功。",
  },
  hands: {
    title: "鼠标键盘测试", begins: "正在打开测试窗口……", stopped: "你动了鼠标或键盘，测试已停止。随时可以重新开始。", busy: "有桌面任务正在运行，请先停止它。",
    failed: {
      window: "没能测试：测试窗口被 Windows 关掉了，换了一种方式再试也没成功。你的电脑没有任何改动。请再试一次；如果还是这样，点“复制结果”，粘贴到 PKM Chat 里，里面写着 Windows 报告的原因。",
      front: "没能测试：另一个窗口一直挡在测试窗口前面。请关闭或最小化总在最前的窗口，再测一次。",
      input: "测试中途停了：有别的窗口插进来，或者屏幕有变化。等那块屏幕上没有别的窗口时再测一次。",
      helper: "没能测试：PKM 的桌面程序中途退出了，按住的键和鼠标都已松开。请再试一次；如果还是这样，点“复制结果”，粘贴到 PKM Chat 里。",
    },
    window: { speed: "PKM 正在这个窗口里测试鼠标和键盘。\n大约 1 分钟，请先别动它们。连按两次 Esc 可以停止。", long: "一笔画很长的线，中间不松手", clicks: "点击、滚轮和按键", text: "输入 10,000 个字符",
      screens: "在这块屏幕上点得准不准？", quiet: "哪些操作不用占你的鼠标？", stop: "停下来有多快？",
      mouse: "现在请你动手：PKM 画线时，动一下鼠标。\nPKM 应该马上停下。", esc: "再来一次：PKM 画线时，连按两次 Esc。" },
  },
  save: {
    card: "每一行保存一个文件，不改动工具里的任何内容。开始前 PKM 会问你保存到哪个文件夹、文件怎么命名。不会覆盖已有的文件。",
    where: "这 {n} 个文件保存到哪里？", ownFolder: "想用别的文件夹，请填写完整路径。", badFolder: "PKM 不能保存到“{folder}”。请选这台电脑上你自己的文件夹，并写完整路径。",
    names: "这 {n} 个文件怎么命名？", asShown: "就这样：{pattern}", more: "……还有 {n} 个", twice: "有 {n} 个会和别的文件重名，会加上 (2)、(3)……", ending: "每个文件保留自己的扩展名，例如 .tsv。", ownNames: "想用别的名字，请填写格式。可以用 {columns}。",
    badColumn: "“{pattern}”用了表格里没有的列。", badName: "“{pattern}”不能用作文件名。", there: "其中 {n} 个文件已经在文件夹里了。", leaveOut: "跳过这些", again: "再保存一份，加上 (2)", before: "之前就有了", allThere: "这些文件都已经在文件夹里了。",
    review: "按这些选项保存文件吗？", ok: "好，全部按这些选项保存", small: "比其他文件小很多：{size}", gone: "“{name}”不在文件夹里了，或者被改动过", file: "文件", all: "{n} 个文件已完整保存到 {folder}。", lost: "已不在文件夹里：{names}。",
  },
  web: {
    onlySaves: "“{name}”会改动工具里的内容。这个任务只保存文件，所以 PKM 不会点它", wouldChange: "选项“{name}”已勾选，会改动工具里的内容。这个任务只保存文件", noSave: "还没有选好保存文件的文件夹",
    on: "已勾选", off: "未勾选", savedAs: "文件名", inFolder: "文件夹", noFolder: "PKM 不能保存到 {folder}", fileFrom: "文件来自另一个网址：{site}。对吗？", takeFrom: "对，也可以从 {site} 下载", wasThere: "已经有“{name}”了，保持不变", ownType: "文件保留自己的扩展名 {type}",
    emptyFile: "文件是空的，没有保存", webPage: "收到的是网页，不是文件，没有保存", brokeOff: "下载中断了", noFile: "没有收到文件", loading: "正在保存 {name}：{got}{all}", preparing: "正在等文件 {name}", inPage: "文件在网页里打开了，没有下载：{url}", stalled: "下载停住了",
    notThere: "文件夹里的“{name}”和保存时不一样", otherLines: "文件有 {lines} 行，网页上写的是 {said} 行", twin: "内容和“{row}”的文件相同", lines: "{n} 行",
    where: "网页：在真实浏览器“{browser}”中单独的页面里，网站 {sites}。", whereOpen: "在你已打开的标签页“{title}”里做（真实浏览器“{browser}”，网站 {sites}）。",
    protects: "你的页面“{title}”保持不变：{why}。", whyKept: { unsaved: "里面有还没保存的内容", download: "正在上传或下载文件", playing: "正在播放", yours: "你或另一个任务正在用它", hidden: "你对智能体隐藏了它" },
    pageIn: "页面：", inOpen: "用我已打开的标签页", inWindow: "用新窗口", files: "可以上传的文件：只有 {folders} 里的", rows: "共 {n} 行", earlier: "其中 {n} 行之前已经做过，这次不做。",
    noModel: "每一行做同样的步骤。不由模型决定，不截取画面，也不用你的鼠标。页面有不同时，PKM 停下来问你。",
    reviews: "提交每一行之前，PKM 都给你看将要发送的内容。", stop: "你可以照常使用电脑。要结束任务，请点任务列表或 PKM Chat 里的“停止”；按 Esc 不会停止它。",
    stopMixed: "它在真实浏览器中工作时，你可以照常使用电脑；这时只有“停止”能结束它，Esc 不能。", panelStop: "只有“停止”能结束，Esc 不能",
    way: " · 在真实浏览器中", waits: "等你确认",
    reviewTitle: "这样对吗？“{button}”{item}", reviewFrom: "刚从页面上读到：真实浏览器“{browser}”，{site}。如果那里有变化，PKM 会重新问你。",
    right: "每次提交前要核对：{right}", tools: { show: "显示页面", slower: "慢一点", faster: "快一点", step: "一步一步来", nextStep: "下一步", bySelf: "自动继续" }, stepWaits: "接下来：{what}。点“下一步”",
    asks: "页面在问：“{text}”", pageAsks: "页面还会问", notEntered: "没有做到", colon: "：", readBack: "读取页面的反馈", learns: "第一行由 PKM 的模型来做，并给你看将要提交的内容。其他行照同样的做法完成，不再用模型；哪一行不一样，模型再来看。",
    reviewFromApp: "刚从窗口读取：{app}。如果那里有变化，PKM 会再问你。",
    ok: "确认，{button}", notThis: "这一个不要", rest: "本次任务剩下的都可以",
    using: "你正在使用这个标签页。可以继续时请点“继续”。", hidden: "你隐藏了这个标签页。重新显示后 PKM 会继续。",
    handoff: { login: "请在真实浏览器“{browser}”的任务标签页里登录，之后 PKM 自己继续。", mfa: "请在真实浏览器“{browser}”的任务标签页里输入验证码，之后 PKM 自己继续。", captcha: "请在真实浏览器“{browser}”的任务标签页里完成人机验证，之后 PKM 自己继续。",
      payment: "真实浏览器“{browser}”的任务标签页要填写付款信息。PKM 不会填写；离开这个页面后它会继续。" } as Record<string, string>,
    gone: "任务的标签页被关闭了", ended: "真实浏览器结束了这个任务的权限",
    differs: "{row}：这里的页面不一样。", unknown: "{row}：已经提交，但 PKM 看不出是否成功。PKM 不会再提交一次。",
    skip: "跳过这一个", again: "再试一次", next: "继续下一个", stopJob: "停止",
    notOk: "你选择了不要这一个", noAnswer: "没有人回答", noSee: "页面上没有显示 {label}", isNot: "{label}：{is}，应为 {wanted}", was: "{label}（第一行是“{was}”）",
    notWritten: "PKM 没能记下这一行正在提交，所以没有提交。磁盘满了吗？", openBrowser: "请在真实浏览器的窗口里打开 {site}，之后会自动继续。", oldBrowser: "这个版本的真实浏览器还不能为任务保存文件，请先更新。", cut: "正要提交时 PKM 结束了",
    round: "这一轮 {progress}", unclearJob: "{row}：已经提交，但 PKM 看不出是否成功。请在任务里说明结果。",
    listLook: "查看这个工具自己的列表", listBefore: "第一行之前先读一遍列表", listAfter: "核对每一行是否都在列表里", notInList: "列表里没有它", twiceInList: "列表里有 {n} 次", inList: "在列表里找到了", notSent: "它没有提交", noList: "其他行出了问题，又没有列表可以核对", unseen: "页面上没有任何内容表明这一行已被接收", pressedAlready: "这一行已经提交过", none: "没有找到“{name}”", several: "“{name}”有 {n} 个", disabled: "“{name}”现在不能用", took: "“{name}”显示的是“{is}”，不是“{wanted}”", expected: "没有出现“{what}”", expectedGone: "“{what}”还在", isValue: "{what}：{is}，应为 {wanted}", look: "停在这里，我看看", looks: "{row}：已为你停下。慢慢看，看完点“继续”", yours: "{row}：这一行是你自己做的吗？", yoursSeen: "你在页面里点过“{label}”", yoursYes: "是，做下一行", yoursNo: "不是，继续", byUser: "由你完成", wanted: "应为 {wanted}", empty: "空", waitsFor: "正在等“{what}：{wanted}”……现在：{is}", waitsText: "正在等“{what}”……", unread: "有 {n} 秒读不到页面", isRight: "{is} 没错，继续", planned: "{label}（原计划：{wanted}）", nobody: "{why}。没有人回答，最后再处理", doAgain: "把这些再做一遍", leftOut: "跳过的", result: "结果", why: "原因",
    site: "页面要转到 {site}，它不属于这个任务", changed: "问你的时候页面变了三次", refusedFile: "页面没有接受这个文件（{why}）",
    sends: "“{name}”会发送内容，但这个步骤没有说明（do: submit）",
    done: { open: "打开 {what}", start: "打开 {what}", click: "点击“{name}”", fill: "填写“{name}”", choose: "在“{name}”中选择“{option}”", check: "勾选“{name}”", uncheck: "取消勾选“{name}”", upload: "把 {file} 交给页面", press: "按 {key}", expect: "检查：“{what}”", submit: "点击“{name}”", download: "用“{name}”保存文件", at: "{step}（{in}）" } as Record<string, string>,
  },
  used: {
    credits: "{n} credits", credit: "1 credit", atLeast: "至少 {n} credits", atLeastOne: "至少 1 credit", notTold: "没有报告 credits", tokens: "{about}{n} 个 token", comma: "，",
    byAuto: "{model}（由 Auto 选择）", autoUnknown: "Auto：由 Copilot 选择模型，它没有说明用了哪一个。",
    toldAll: "credits 是 GitHub Copilot 对全部 {calls} 次模型调用报告的数字。", toldSome: "{calls} 次模型调用中，GitHub Copilot 报告了 {n} 次的 credits，其余没有计入。",
    toldNone: "GitHub Copilot 没有报告这些调用的 credits，PKM 不作猜测。",
    calls: "步骤：{steps}。模型调用：{calls} 次，其中 {pictures} 次带画面。", counts: "Token：{about}输入 {input}（其中 {cached} 来自缓存），输出 {output}。",
    time: "用时：模型 {model} 秒，查看 {look} 秒，操作和等待页面 {act} 秒。",
    share: "占一个任务可用量的 {share}%（{limit} 个 token）。",
  },
  about: "约 ",
  endDone: "已完成：{text}", endFailed: "没有完成：{text}", endStopped: "已停止：{text}",
  more: {
    title: "还没做完，继续吗？", why: { time: "PKM 已操作了 {n} 分钟。", tokens: "PKM 已用满一个任务可用的量（{n} 个 token）。", steps: "PKM 已做了 {n} 步。" },
    done: "已完成：{done}", nothing: "已完成：还没有", left: "还要做：{left}", rest: "任务的其余部分", again: "点“继续”，再给同样多。", keep: "继续", short: "请决定 PKM 是否继续",
  },
  ask: {
    feature: "桌面操控", task: "任务", fromAgent: "PKM 有一个问题", agentWrote: "智能体写道：", whatToDo: "要做什么",
    window: "窗口“{title}”", thisApp: "这个应用", still: "仍在等你",
    done: "已完成，继续", stopTask: "停止任务", answer: "回答", yourAnswer: "你的回答（切勿填写密码或验证码）",
    after: "做完后点“已完成，继续”。PKM 会看一下屏幕，然后接着做任务。",
    until: "如果到 {time} 仍没有动静，任务就会结束。", notLooking: "在那之前，PKM 不看屏幕，也不做任何操作。",
    seen: "它在屏幕上看到：", seenLabel: "它看到", answerInPkm: "请在 PKM 的“待办”中回答，PKM 随后继续。", otherInPkm: "你回答后，PKM 就继续。想给别的回答？请在 PKM 的“待办”中填写。",
    noPlace: "这个版本的 PKM 不能填写回答。请点“停止”，或在 PKM Chat 中点“继续”，不作回答。",
    noSecrets: "切勿在这里填写密码或验证码。", atComputer: "请在电脑上操作。",
    notAnswer: "这不是可选的回答。", stopped: "任务已停止。", checking: "PKM 正在确认是否已完成。", passedOn: "PKM 收到了你的回答。",
    left: { password: "还没完成：密码框仍然在。", secure: "还没完成：Windows 仍显示安全屏幕。", admin: "还没完成：管理员窗口仍在最前面。",
      front: "还没完成：同一个窗口仍在最前面。", again: "智能体看了屏幕后认为还没完成。" },
    kinds: {
      "sign-in": { title: "请在{place}中用你的账号登录。", short: "请登录", why: "PKM 从不替你登录。" },
      password: { title: "请在{place}中输入你的密码，然后按回车键。", short: "请输入密码", why: "PKM 从不输入或读取密码。" },
      code: { title: "请把手机或邮件里的验证码输入到{place}。", short: "请输入验证码", why: "PKM 从不输入或读取验证码。" },
      captcha: { title: "请在{place}中完成人机验证。", short: "请完成人机验证", why: "网页要确认你是真人。" },
      admin: { title: "请回答 Windows 的管理员提示。只有在你预料之中时才允许。", short: "请处理管理员提示", why: "管理员权限只能由你决定。" },
      consent: { title: "请看清{place}中请求的内容，然后接受或拒绝。", short: "请决定是否授权", why: "只有你能以自己的名义授权。" },
      "secure-screen": { title: "请回答 Windows 的提示，或登录 Windows。", short: "请处理 Windows 提示", why: "PKM 看不到这个屏幕，也只有你能回答。" },
      "blocked-app": { title: "请自己在{app}中完成这一步。", short: "请在{app}中操作", why: "{app}在 PKM 从不触碰的应用列表中。" },
      "app-limit": { title: "请把这个任务的应用切到最前面，或关闭{place}。", short: "请把允许的应用切到最前面", why: "你把这个任务限定在几个应用里，现在有别的应用挡住了。" },
      other: { title: "请自己完成这一步。", short: "请自己完成一步", why: "PKM 把这一步留给你。" },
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

/** Labels the helper shows on the task list and the other screens. */
export function overlayLabels(lang: Lang) {
  const w = words(lang);
  return { working: w.working, paused: w.paused, waiting: w.waiting, confirm: w.confirm, handoff: w.handoff, close: w.close, pause: w.pause, resume: w.resume, stop: w.stop, hint: w.hint, away: w.away, awayOpening: w.awayOpening, awayPaused: w.awayPaused, awayHere: w.awayHere, awayHerePaused: w.awayHerePaused, places: w.places, pointer: w.pointer };
}

export const number = (n: number, lang: Lang) => Math.round(n).toLocaleString(lang === "en" ? "en-US" : "zh-CN");
export const clock = (at: number, lang: Lang) => new Date(at).toLocaleTimeString(lang === "en" ? "en-GB" : "zh-CN", { hour: "2-digit", minute: "2-digit" });
