/**
 * Setup after install (SDK 1.74 `setupProvider`, manifest `setup`), in Plugins › Set up:
 *
 *   engine    which browser runs the windows: Chrome, Edge or Chromium already on this computer (then there is nothing to
 *             set up), or the pinned Chrome for Testing build (its size shown; downloaded, checked and unpacked only on
 *             the click)
 *   identity  (optional) a first browser, "Personal"
 *
 * A choice made here is kept (store key `setup.engine`) for browsers created afterwards; without one they use the
 * installed browser, else the downloaded engine.
 */
import { type Localized, type PluginContext, type SetupCheck, SetupError, type SetupFoundChoice, setupProvider } from "@pkm/sdk";
import fs from "node:fs";
import * as engine from "./engine.js";
import type { IdentityStore } from "./identities.js";
import { programForNew, programOfPath, programs, signsInByItself, used } from "./programs.js";

export interface EngineChoice { engine: "bundled" | "system"; systemBrowser?: string }
const KEY = "setup.engine";
const L = (en: string, zh: string): Localized => ({ en, "zh-hans": zh });
const KINDS = engine.BROWSER_NAMES;
const mb = (bytes: number) => `${Math.round(bytes / 1e6)} MB`;

export async function engineChoice(ctx: PluginContext): Promise<EngineChoice | null> {
  return (await ctx.store.get<EngineChoice>(KEY)).value ?? null;
}

/** The program of a new browser: what the user chose in the setup, else the installed browser, else the downloaded engine; for one
 *  that is meant to be separate (private, a country, a proxy) none that signs in by itself. */
export async function engineFor(ctx: PluginContext, separate = false): Promise<EngineChoice & { program: string }> {
  const chosen = await engineChoice(ctx), list = programs(ctx.dataDir);
  const mine = !chosen ? null : chosen.engine === "bundled" ? "bundled" : chosen.systemBrowser ? programOfPath(chosen.systemBrowser) : null;
  const program = mine && list.some(p => p.id === mine && p.path) && !(separate && signsInByItself(mine)) ? mine : programForNew(ctx.dataDir, separate);
  return { engine: program === "bundled" ? "bundled" : "system", program };
}

export function browserSetup(deps: { store: () => IdentityStore; mirror: (ctx: PluginContext) => Promise<string | undefined> }) {
  const found = () => engine.systemBrowsers().map((b, i) => ({ ...b, id: i ? `system-${i + 1}` : "system" }));
  return setupProvider({
    engine: {
      async check(ctx): Promise<SetupCheck> {
        const s = engine.status(ctx.dataDir);
        const chosen = await engineChoice(ctx);
        const system = found();
        const choices: SetupFoundChoice[] = system.map((b, i) => ({ id: b.id, title: L(`Use ${KINDS[b.kind] ?? b.kind} on this computer`, `使用这台电脑上的 ${KINDS[b.kind] ?? b.kind}`),
          description: L(`${b.path} · nothing to download; it updates with your system`, `${b.path} · 无需下载；随系统更新`), recommended: i === 0 }));
        if (!system.length) choices.push({ id: "system", title: L("Use Chrome, Edge or Chromium on this computer", "使用这台电脑上的 Chrome、Edge 或 Chromium"),
          unavailable: L("None was found. Install one, or download the engine.", "没有找到。请安装一个，或下载引擎。") });
        choices.push({ id: "download", title: L(`Download ${s.name} ${s.version}`, `下载 ${s.name} ${s.version}`),
          description: L("A pinned build, checked against its SHA-256; separate from your own browser.", "固定版本，按 SHA-256 校验；与你自己的浏览器分开。"),
          ...(s.installed ? {} : { downloadBytes: s.downloadBytes, diskBytes: s.diskBytes }), recommended: !system.length,
          ...(s.supported ? {} : { unavailable: L(`No build for ${process.platform}-${process.arch}.`, `没有适用于 ${process.platform}-${process.arch} 的版本。`) }) });
        const d = s.download;
        if (d && ["downloading", "verifying", "unpacking"].includes(d.phase)) {
          const detail = d.phase === "downloading" ? L(`Downloading ${mb(d.received)} of ${mb(d.total)}`, `正在下载 ${mb(d.received)} / ${mb(d.total)}`)
            : d.phase === "verifying" ? L("Checking the SHA-256…", "正在校验 SHA-256…") : L("Unpacking…", "正在解压…");
          return { done: false, choices, choice: "download", running: { progress: d.phase === "downloading" ? d.received / Math.max(1, d.total) : null, detail } };
        }
        if (chosen?.engine === "system" && chosen.systemBrowser && fs.existsSync(chosen.systemBrowser))
          return { done: true, choices, choice: system.find(b => b.path === chosen.systemBrowser)?.id ?? null, detail: L(`Windows open with ${chosen.systemBrowser}`, `窗口使用 ${chosen.systemBrowser} 打开`) };
        if (s.installed) return { done: true, choices, choice: "download", detail: L(`${s.name} ${s.version} · ${mb(s.onDiskBytes)} on disk`, `${s.name} ${s.version} · 占用磁盘 ${mb(s.onDiskBytes)}`) };
        if (system.length) return { done: true, choices, choice: system[0].id, detail: L(`Windows open with ${KINDS[system[0].kind]}`, `窗口使用 ${KINDS[system[0].kind]} 打开`) };
        return { done: false, choices, ...(d?.phase === "failed" ? { problem: { message: d.error ?? "the download failed",
          remedy: L("Check the network (or set an engine mirror in the plugin's settings), then try again; or use a browser on this computer.",
            "检查网络（或在插件设置里设置引擎镜像）后重试；或使用这台电脑上的浏览器。") } } : {}) };
      },
      downloadBytes(choice, ctx) {
        const s = engine.status(ctx.dataDir);
        return choice === "download" && !s.installed ? s.downloadBytes : undefined;
      },
      async run({ choice, context, signal, report }) {
        const save = (value: EngineChoice) => context.store.commit({ changes: [{ key: KEY, value }] });
        if (choice === "download") {
          const s = engine.status(context.dataDir);
          if (!s.installed) {
            const tick = setInterval(() => {
              const d = engine.status(context.dataDir).download;
              if (!d) return;
              if (d.phase === "downloading") report(d.received, d.total, L(`Downloading ${mb(d.received)} of ${mb(d.total)}`, `正在下载 ${mb(d.received)} / ${mb(d.total)}`));
              else report(NaN, undefined, d.phase === "verifying" ? L("Checking the SHA-256…", "正在校验 SHA-256…") : L("Unpacking…", "正在解压…"));
            }, 400);
            try { await engine.download(context.dataDir, { confirmBytes: s.downloadBytes, mirror: await deps.mirror(context), signal }); }
            catch (error) {
              if (signal.aborted) throw error;
              throw new SetupError((error as Error).message, L("Check the network (or set an engine mirror in the plugin's settings), then try again; or use a browser on this computer.",
                "检查网络（或在插件设置里设置引擎镜像）后重试；或使用这台电脑上的浏览器。"));
            } finally { clearInterval(tick); }
          }
          await save({ engine: "bundled" });
          return;
        }
        const b = found().find(x => x.id === choice);
        if (!b) throw new SetupError(`no browser ${choice} on this computer`, L("Install Chrome, Edge or Chromium, or download the engine.", "安装 Chrome、Edge 或 Chromium，或下载引擎。"));
        await save({ engine: "system", systemBrowser: b.path });
        // Browsers that would wait for the missing engine use this browser instead.
        if (!engine.status(context.dataDir).installed)
          for (const i of deps.store().list()) if (i.engine !== "system" && !used(deps.store().profileDir(i.id))) deps.store().update(i.id, { engine: "system", systemBrowser: b.path, program: b.kind });
      },
    },
    identity: {
      check: () => {
        const n = deps.store().list().length;
        return { done: n > 0, ...(n ? { detail: L(`${n} ${n === 1 ? "browser" : "browsers"}`, `${n} 个浏览器`) } : {}) };
      },
      async run({ context }) {
        deps.store().create({ name: "Personal", ...await engineFor(context) });
      },
    },
  });
}
