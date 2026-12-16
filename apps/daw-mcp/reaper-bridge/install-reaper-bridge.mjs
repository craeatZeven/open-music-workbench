import { copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const begin = "-- BEGIN OMP_REAPER_BRIDGE";
const end = "-- END OMP_REAPER_BRIDGE";

function isAsciiPath(value) {
  return typeof value === "string" && value.length > 0 && /^[\x20-\x7e]+$/.test(value);
}

function luaQuote(value) {
  return JSON.stringify(value.replaceAll("\\", "/"));
}

export async function installReaperBridge({ reaperDir, dryRun = false, noStartup = false, asciiMirrorDir } = {}) {
  const resourceDir = path.resolve(reaperDir ?? (
    process.platform === "win32" ? path.join(process.env.APPDATA ?? path.join(homedir(), "AppData", "Roaming"), "REAPER") :
    process.platform === "darwin" ? path.join(homedir(), "Library", "Application Support", "REAPER") :
    path.join(process.env.XDG_CONFIG_HOME ?? path.join(homedir(), ".config"), "REAPER")
  ));
  const scripts = path.join(resourceDir, "Scripts");
  const bridge = path.join(scripts, "OpenMusicWorkbench", "omp_reaper_bridge.lua");
  const startup = path.join(scripts, "__startup.lua");

  // Windows Lua dofile() uses ANSI fopen(), which fails on UTF-8 non-ASCII usernames (e.g. C:\Users\中文).
  // Mirror the bridge script to a pure-ASCII directory when needed and load that mirror from __startup.lua.
  let asciiMirror = null;
  if (process.platform === "win32" && !isAsciiPath(bridge)) {
    const mirrorBase = asciiMirrorDir
      ? path.resolve(asciiMirrorDir)
      : (!reaperDir && isAsciiPath(process.env.PUBLIC)
        ? path.resolve(process.env.PUBLIC, "OpenMusicWorkbench", "scripts")
        : null);
    if (mirrorBase && isAsciiPath(mirrorBase)) {
      asciiMirror = path.join(mirrorBase, "omp_reaper_bridge.lua");
    }
  }

  let prior = "";
  let updated = "";
  if (!noStartup) {
    try { prior = await readFile(startup, "utf8"); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    const newline = prior.includes("\r\n") ? "\r\n" : "\n";
    const loaderLine = asciiMirror
      ? `dofile(${luaQuote(asciiMirror)})`
      : 'dofile(reaper.GetResourcePath() .. "/Scripts/OpenMusicWorkbench/omp_reaper_bridge.lua")';
    const block = [begin, loaderLine, end].join(newline);
    const existing = /^-- BEGIN OMP_REAPER_BRIDGE\r?\n[\s\S]*?^-- END OMP_REAPER_BRIDGE(?=\r?$)/m;
    if ((prior.includes(begin) || prior.includes(end)) && !existing.test(prior)) {
      throw new Error("启动脚本中的 OMP 标记不完整");
    }
    updated = existing.test(prior) ? prior.replace(existing, () => block)
      : prior + (prior && !prior.endsWith("\n") ? newline : "") + block + newline;
  }
  const startupChanged = !noStartup && prior !== updated;
  if (!dryRun) {
    const source = fileURLToPath(new URL("./omp_reaper_bridge.lua", import.meta.url));
    await mkdir(path.dirname(bridge), { recursive: true });
    await copyFile(source, bridge);
    if (asciiMirror) {
      await mkdir(path.dirname(asciiMirror), { recursive: true });
      await copyFile(source, asciiMirror);
    }
    if (startupChanged) {
      const temporary = startup + ".omp.tmp";
      await writeFile(temporary, updated, "utf8");
      await rename(temporary, startup);
    }
  }
  return { resourceDir, bridge, asciiMirror, startup: noStartup ? null : startup, startupChanged, dryRun };
}

const entryPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
const modulePath = path.resolve(fileURLToPath(import.meta.url));
const isMain = Boolean(entryPath) && (process.platform === "win32"
  ? entryPath.toLowerCase() === modulePath.toLowerCase()
  : entryPath === modulePath);
if (isMain) {
  const options = {};
  let json = false;
  try {
    for (let i = 2; i < process.argv.length; i++) {
      const arg = process.argv[i];
      if (arg === "--dry-run") options.dryRun = true;
      else if (arg === "--no-startup") options.noStartup = true;
      else if (arg === "--json") json = true;
      else if (arg === "--reaper-dir" && process.argv[i + 1] && !process.argv[i + 1].startsWith("--")) options.reaperDir = process.argv[++i];
      else throw new Error("无效参数 " + arg);
    }
    const result = await installReaperBridge(options);
    if (json) console.log(JSON.stringify(result));
    else {
      console.log((result.dryRun ? "将安装桥接脚本到 " : "桥接脚本已安装到 ") + result.bridge);
      if (result.asciiMirror) console.log((result.dryRun ? "将镜像纯 ASCII 路径到 " : "已镜像纯 ASCII 路径到 ") + result.asciiMirror);
      if (result.startupChanged) console.log((result.dryRun ? "将更新 " : "已更新 ") + result.startup);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
