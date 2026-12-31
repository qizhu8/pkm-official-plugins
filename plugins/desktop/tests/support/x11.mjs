// Real Linux programs under virtual displays: each display has its own screen, window manager, D-Bus session and home, so many run side
// by side and none sees the user's. The helper is the one of the tests with `--backend x11` (helper/src/x11.rs, feature `x11`).
//
// Needs no root. PKM_X11_TOOLS (default ~/.cache/pkm-x11) is a folder with `root/`, the unpacked packages of a distribution:
//   apt download xvfb openbox libobrender32v5 libobt2v5 libimlib2 libid3tag0 && for d in *.deb; do dpkg -x $d root; done
// A program sees the computer read-only and without the user's home, and writes only into the folder of its display (bubblewrap): a model
// that presses the wrong button cannot reach a file of his.
// Without it, or without a program, the tests that need them are skipped.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stdioLink } from "./sim.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), crate = path.resolve(here, "../../helper");
const chosen = process.env.PKM_X11_TOOLS ?? path.join(os.homedir(), ".cache/pkm-x11"), real = f => { try { return fs.realpathSync(f); } catch { return f; } };
export const toolsDir = real(chosen);
const root = path.join(toolsDir, "root"), libs = [path.join(root, "usr/lib/x86_64-linux-gnu"), path.join(root, "usr/lib")].join(":");
const first = files => files.find(f => fs.existsSync(f));
const tools = {
  screen: first([path.join(root, "usr/bin/Xvfb"), "/usr/bin/Xvfb"]),
  windows: first([path.join(root, "usr/bin/openbox"), "/usr/bin/openbox"]),
  bus: first(["/usr/bin/dbus-daemon"]),
  walls: first(["/usr/bin/bwrap", "/usr/local/bin/bwrap"]),
  elements: first(["/usr/libexec/at-spi-bus-launcher", "/usr/lib/at-spi2-core/at-spi-bus-launcher"]),
};

// Of the same distribution: `apt-cache depends --recurse … kolourpaint`, unpacked into kde/ (and libexec/kf5/kioslave5 linked into its usr/bin, else it cannot save), and meshlab/ and gimp/ in the same way. FreeCAD: its official AppImage, unpacked.
const kde = path.join(toolsDir, "kde/usr"), gimp = path.join(toolsDir, "gimp"), gimpLib = path.join(gimp, "usr/lib/x86_64-linux-gnu"), meshlab = path.join(toolsDir, "meshlab/usr"), freecad = real(path.join(toolsDir, "freecad")), office = path.join(toolsDir, "libreoffice/opt/libreoffice25.8/program");
/** What runs there. `exe`: as the plugin would know it on Windows; `at`: the file that must be there; `env`: only for it; `home`: files it finds in
 * its home; `large`: the class of its windows that fill the screen. */
export const PROGRAMS = {
  calculator: { exe: "gnome-calculator.exe", name: "Calculator", at: "/usr/bin/gnome-calculator", run: ["/usr/bin/gnome-calculator"] },
  gedit: { exe: "gedit.exe", name: "Text Editor", at: "/usr/bin/gedit", run: ["/usr/bin/gedit"], opens: ["txt", "md"] },
  kolourpaint: { exe: "kolourpaint.exe", name: "KolourPaint", at: path.join(kde, "bin/kolourpaint"), run: [path.join(kde, "bin/kolourpaint")], opens: ["png", "jpg", "bmp"], version: "19.12.3",
    env: { LD_LIBRARY_PATH: path.join(kde, "lib/x86_64-linux-gnu"), QT_PLUGIN_PATH: path.join(kde, "lib/x86_64-linux-gnu/qt5/plugins"), XDG_DATA_DIRS: `${kde}/share:/usr/share`, XDG_CONFIG_DIRS: path.join(toolsDir, "kde/etc/xdg") } },
  // The official build (the one of this distribution draws no menu bar). As on Windows, swriter.exe starts soffice.bin, whose windows these are.
  writer: { exe: "swriter.exe", name: "LibreOffice Writer", at: path.join(office, "soffice.bin"), run: [path.join(office, "soffice"), "--writer", "--norestore", "--nologo"], shows: "soffice.bin", opens: ["odt", "docx", "rtf"], version: "25.8.7",
    env: { SAL_USE_VCLPLUGIN: "gtk3" } },
  gimp: { exe: "gimp-2.10.exe", name: "GIMP", at: path.join(gimp, "usr/bin/gimp-2.10"), run: [path.join(gimp, "usr/bin/gimp-2.10"), "--no-splash"], opens: ["xcf"], version: "2.10.18", large: "Gimp*",
    env: { LD_LIBRARY_PATH: [path.join(gimp, "usr/lib"), gimpLib, path.join(gimpLib, "blas"), path.join(gimpLib, "lapack")].join(":"), GIMP2_DATADIR: path.join(gimp, "usr/share/gimp/2.0"), GIMP2_SYSCONFDIR: path.join(gimp, "etc/gimp/2.0"), GIMP2_PLUGINDIR: path.join(gimp, "usr/lib/gimp/2.0"), GTK_MODULES: "gail:atk-bridge", GTK_PATH: path.join(gimpLib, "gtk-2.0"),
      BABL_PATH: path.join(gimpLib, "babl-0.1"), GEGL_PATH: path.join(gimpLib, "gegl-0.4"), XDG_DATA_DIRS: `${gimp}/usr/share:/usr/share` } },
  // A viewer: a 3D view that is drawn, and a bar of icons. samples/flange.stl is a part of our own.
  meshlab: { exe: "meshlab.exe", name: "MeshLab", at: path.join(meshlab, "bin/meshlab"), run: [path.join(meshlab, "bin/meshlab"), "flange.stl"], opens: ["stl", "obj", "ply"], version: "2020.03", large: "[mM]esh[lL]ab*",
    env: { LD_LIBRARY_PATH: `${meshlab}/lib/x86_64-linux-gnu:${meshlab}/lib/x86_64-linux-gnu/meshlab:${meshlab}/lib/meshlab`, QT_PLUGIN_PATH: `${meshlab}/lib/x86_64-linux-gnu/qt5/plugins` }, home: { "flange.stl": path.join(toolsDir, "samples/flange.stl") } },
  freecad: { exe: "freecad.exe", name: "FreeCAD", at: path.join(freecad, "AppRun"), run: [path.join(freecad, "AppRun")], opens: ["fcstd", "step", "stl"], version: "26.3.0", large: "FreeCAD*", env: { FREECAD_QT_QPA_PLATFORM: "xcb" },
    home: { ".local/share/FreeCAD/v26-3/Mod/Eye/InitGui.py": path.join(here, "qt-eye.py") } },
};

/** Why programs cannot run here; false when they can. */
export function lacks(...programs) {
  if (process.platform !== "linux") return "real Linux programs: only on Linux";
  const tool = Object.entries(tools).find(([, f]) => !f)?.[0];
  if (tool) return `no virtual display here (${tool}; see tests/support/x11.mjs)`;
  const program = programs.find(p => !fs.existsSync(PROGRAMS[p].at));
  return program ? `${program} is not on this computer` : false;
}

let built;
/** Path of the helper that has this backend, or null (no cargo). */
export function x11Helper() {
  if (process.env.PKM_DESKTOP_X11_HELPER) return process.env.PKM_DESKTOP_X11_HELPER;
  // A folder of its own: the same crate without the feature is built beside it all the time.
  const target = path.join(process.env.CARGO_TARGET_DIR ?? path.join(crate, "target"), "x11"), bin = path.join(target, "debug/pkm-desktop-helper");
  built ??= spawnSync("cargo", ["build", "-q", "--features", "x11"], { cwd: crate, stdio: ["ignore", "inherit", "inherit"], env: { CARGO_PROFILE_DEV_OPT_LEVEL: "1", RUSTFLAGS: "-Awarnings", ...process.env, CARGO_TARGET_DIR: target } });
  return built.status === 0 ? bin : null;
}

const wait = ms => new Promise(r => setTimeout(r, ms));
/** Until `so()` gives something; it says what it waited for when that never comes. */
export async function until(so, what, ms = 20_000) {
  for (const end = Date.now() + ms; ;) {
    const r = await so();
    if (r) return r;
    if (Date.now() > end) throw new Error(`not within ${ms / 1000} s: ${what}`);
    await wait(25);
  }
}

/** A virtual display. `nameless`: buttons say no name, as in a program that draws its bars itself. `close()` ends all that runs on it and removes its folder; it is ended as well when this process dies. */
export async function openDisplay({ programs = Object.keys(PROGRAMS), width = 1600, height = 1000, nameless = false } = {}) {
  const why = lacks();
  if (why) throw new Error(why);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "x-")), at = f => path.join(dir, f), home = at("home"), run = at("run");
  for (const d of [home, run, at("tmp")]) fs.mkdirSync(d, { mode: 0o700 });
  const keeper = spawn(process.execPath, [path.join(here, "x11-keeper.mjs"), dir], { stdio: ["pipe", "ignore", "inherit"], detached: true });
  const ended = new Promise(r => keeper.on("exit", r)), close = async () => { keeper.stdin.end(); await ended; };
  try {
    // Only what a program needs is told to it: nothing of the user's session.
    const env = {
      PATH: "/usr/local/bin:/usr/bin:/bin", LANG: "C.UTF-8", USER: process.env.USER ?? "user", HOME: home, TMPDIR: at("tmp"), XDG_RUNTIME_DIR: run, PKM_X11_RUN: dir,
      DBUS_SESSION_BUS_ADDRESS: `unix:path=${run}/bus`, GSETTINGS_BACKEND: "memory", QT_LINUX_ACCESSIBILITY_ALWAYS_ON: "1", QT_ACCESSIBILITY: "1", LIBGL_ALWAYS_SOFTWARE: "1", __GLX_VENDOR_LIBRARY_NAME: "mesa",
    };
    const log = fs.openSync(at("log"), "a"), begin = (file, args, more = {}, stdio = ["ignore", log, log]) => spawn(file, args, { env: { ...env, ...more }, cwd: home, stdio });
    // The server itself takes the next free number.
    const screen = begin(tools.screen, ["-displayfd", "3", "-screen", "0", `${width}x${height}x24`, "-nolisten", "tcp", "-noreset", "+extension", "GLX"], {}, ["ignore", log, log, "pipe"]);
    let number = "";
    screen.stdio[3].on("data", d => { number += d; });
    // No services of the desktop: they would start its file manager and portals, and a program waits for them.
    fs.writeFileSync(at("bus.conf"), `<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN" "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd"><busconfig><type>session</type><listen>unix:path=${run}/bus</listen><auth>EXTERNAL</auth><policy context="default"><allow send_destination="*" eavesdrop="true"/><allow eavesdrop="true"/><allow own="*"/></policy></busconfig>`);
    begin(tools.bus, ["--nofork", "--nosyslog", `--config-file=${at("bus.conf")}`]);
    env.DISPLAY = `:${(await until(() => /^\d+\n/.exec(number), "the virtual display"))[0].trim()}`;
    await until(() => fs.existsSync(`${run}/bus`), "the session bus");
    begin(tools.elements, ["--launch-immediately"]);
    // One desktop, and no keys of its own: those are the programs'.
    const rules = first([path.join(root, "etc/xdg/openbox/rc.xml"), "/etc/xdg/openbox/rc.xml"]);
    fs.writeFileSync(at("rc.xml"), fs.readFileSync(rules, "utf8").replace(/<keyboard>[\s\S]*<\/keyboard>/, "").replace(/(<desktops>[\s\S]*?<number>)\d+/, "$11")
      // As large as the screen, title bar and all, where a program makes its window as large as that itself.
      .replace("</applications>", `${programs.flatMap(p => PROGRAMS[p].large ? [`<application class="${PROGRAMS[p].large}" type="normal"><maximized>yes</maximized></application>`] : []).join("")}</applications>`));
    begin(tools.windows, ["--sm-disable", "--config-file", at("rc.xml")], { LD_LIBRARY_PATH: libs, XDG_DATA_DIRS: `${root}/usr/share:/usr/share` });
    for (const [to, from] of programs.flatMap(p => Object.entries(PROGRAMS[p].home ?? {}))) { fs.mkdirSync(path.dirname(path.join(home, to)), { recursive: true }); fs.copyFileSync(from, path.join(home, to)); }
    // One /tmp for all programs of the display: a second start finds the first one there (LibreOffice).
    const sockets = "/tmp/.X11-unix", walls = [tools.walls, "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--bind", at("tmp"), "/tmp", "--ro-bind", sockets, sockets, "--tmpfs", os.homedir(), "--bind", dir, dir, "--chdir", home, "--"];
    const listed = programs.map(p => PROGRAMS[p]).filter(p => fs.existsSync(p.at)).map(({ at: _, home: __, large: ___, env: own = {}, ...p }) => ({ ...p, run: [...walls.slice(0, -1), ...Object.entries(own).flatMap(([k, v]) => ["--setenv", k, v]), "--", ...p.run] }));
    return {
      dir, home, env, close, log: () => fs.readFileSync(at("log"), "utf8"), listed: () => listed,
      /** The helper on this display, as the plugin's link. `more`: only for this one. */
      link: async (bin, more = {}) => { const l = stdioLink(bin, [], { backend: "x11", env: { ...env, ...more, PKM_DESKTOP_X11_PROGRAMS: JSON.stringify(listed), ...(nameless ? { PKM_DESKTOP_X11_NAMELESS: "1" } : {}) } }); await l.ready; return l; },
    };
  } catch (error) { await close(); throw error; }
}
