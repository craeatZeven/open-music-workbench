import { createHash, randomUUID } from "node:crypto";
import { constants, createWriteStream } from "node:fs";
import { access, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { FetchLike } from "./asset-library.js";
import { resolveSafeSubpath } from "./security.js";

type SoundbankFormat = "sf2" | "sfz";
export type VocalEngine = "openutau" | "diffsinger";

export interface CuratedSoundbankEntry {
  readonly id: string;
  readonly name: string;
  readonly format: SoundbankFormat;
  readonly spdx: string;
  readonly sizeHint: string;
  readonly downloadUrl: string;
  readonly directDownloadable: boolean;
  readonly genres: readonly string[];
  readonly zhGuide: string;
}

export interface LocalSoundbankFile {
  relativePath: string;
  fileName: string;
  format: SoundbankFormat;
  sizeBytes: number;
  modifiedAt: string;
}

export interface VocalEngineStatus {
  installed: boolean;
  available: boolean;
  executablePath: string | null;
  zhGuide: string;
}

export const CURATED_DIRECT_SOUNDBANKS: readonly CuratedSoundbankEntry[] = [
  {
    id: "musescore-general-sf2",
    name: "MuseScore General",
    format: "sf2",
    spdx: "MIT",
    sizeHint: "约 206 MiB",
    downloadUrl: "https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/MuseScore_General.sf2",
    directDownloadable: true,
    genres: ["流行", "古典", "影视配乐"],
    zhGuide: "MuseScore 手册提供的完整 GM 音色库。再分发时保留原版权声明和许可文本。",
  },
  {
    id: "generaluser-gs-sf2",
    name: "GeneralUser GS",
    format: "sf2",
    spdx: "LicenseRef-GeneralUser-GS-2.0",
    sizeHint: "约 31 MiB",
    downloadUrl: "https://www.schristiancollins.com/generaluser",
    directDownloadable: false,
    genres: ["流行", "爵士", "游戏配乐"],
    zhGuide: "按作者页面下载并解压，将 .sf2 放进音源库目录。使用和再分发请阅读随附的许可及采样来源说明。",
  },
  {
    id: "fluidr3-gm-sf2",
    name: "FluidR3 GM",
    format: "sf2",
    spdx: "MIT",
    sizeHint: "约 142 MiB",
    downloadUrl: "https://media.githubusercontent.com/media/Jacalz/fluid-soundfont/master/original-files/FluidR3_GM.sf2",
    directDownloadable: true,
    genres: ["流行", "管弦", "游戏配乐"],
    zhGuide: "Frank Wen 的原版 FluidR3 GM。再分发时保留原版权声明和许可文本。",
  },
  {
    id: "salamander-piano-sfz-info",
    name: "Salamander Grand Piano v3",
    format: "sfz",
    spdx: "CC-BY-3.0",
    sizeHint: "约 1 GB",
    downloadUrl: "https://github.com/sfzinstruments/SalamanderGrandPiano",
    directDownloadable: false,
    genres: ["古典", "爵士", "抒情"],
    zhGuide: "下载完整音源后解压到音源库目录，保留 SFZ 与采样的目录结构，并按页面要求为 Alexander Holm 署名。",
  },
  {
    id: "vsco2-ce-sfz-info",
    name: "VS Chamber Orchestra 2 Community Edition",
    format: "sfz",
    spdx: "CC0-1.0",
    sizeHint: "数 GB",
    downloadUrl: "https://github.com/sgossner/VSCO-2-CE/releases/tag/1.1.0",
    directDownloadable: false,
    genres: ["管弦", "影视配乐", "游戏配乐"],
    zhGuide: "从发布页下载完整 SFZ 音源包，解压到音源库目录，保留 SFZ 与采样的相对路径。",
  },
];

export const ALLOWED_SOUNDBANK_HOSTS: ReadonlySet<string> = new Set([
  "github.com",
  "raw.githubusercontent.com",
  "media.githubusercontent.com",
  "objects.githubusercontent.com",
  "cdn.jsdelivr.net",
  "ftp.osuosl.org",
  "schristiancollins.com",
  "www.schristiancollins.com",
]);

const MAX_SCAN_DEPTH = 5;
const MAX_SCAN_FILES = 1000;
const MAX_DOWNLOAD_BYTES = 350 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export function resolveDefaultSoundbanksDir(): string {
  const configured = process.env.OMP_SOUNDBANKS_DIR?.trim();
  if (configured) return path.resolve(configured);
  return process.platform === "win32" ? "D:\\MusicLibs" : path.join(os.homedir(), "Music", "OpenMusicLibs");
}

export async function scanLocalSoundbanks(dir: string): Promise<LocalSoundbankFile[]> {
  const files: LocalSoundbankFile[] = [];

  async function scan(directory: string, depth: number): Promise<void> {
    if (files.length >= MAX_SCAN_FILES) return;
    try {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        if (files.length >= MAX_SCAN_FILES) return;
        if (entry.isSymbolicLink()) continue;
        const target = path.join(directory, entry.name);
        if (entry.isDirectory() && depth < MAX_SCAN_DEPTH) {
          await scan(target, depth + 1);
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          if (ext !== ".sf2" && ext !== ".sfz") continue;
          const info = await stat(target).catch((err: NodeJS.ErrnoException) => {
            if (err.code !== "ENOENT") throw err;
            return null;
          });
          if (!info?.isFile()) continue;
          files.push({
            relativePath: path.relative(dir, target).split(path.sep).join("/"),
            fileName: entry.name,
            format: ext === ".sf2" ? "sf2" : "sfz",
            sizeBytes: info.size,
            modifiedAt: info.mtime.toISOString(),
          });
        }
      }
    } catch (err) {
      const { code } = err as NodeJS.ErrnoException;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw err;
    }
  }

  await scan(dir, 0);
  return files.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

function validateDownloadUrl(url: URL): void {
  if (
    url.protocol !== "https:" || url.port || url.username || url.password ||
    !ALLOWED_SOUNDBANK_HOSTS.has(url.hostname)
  ) {
    throw new Error("音源下载地址未获 HTTPS 白名单授权。");
  }
}

async function fetchSoundbank(downloadUrl: string, fetchImpl: FetchLike, signal: AbortSignal) {
  let url = new URL(downloadUrl);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    validateDownloadUrl(url);
    const response = await fetchImpl(url.href, { redirect: "manual", signal });
    if (response.url) validateDownloadUrl(new URL(response.url));
    if (!REDIRECT_STATUSES.has(response.status)) return response;

    const location = response.headers?.get("location");
    await response.body?.cancel();
    if (!location) throw new Error("音源下载重定向缺少目标地址。");
    url = new URL(location, url);
  }
  throw new Error("音源下载重定向次数过多。");
}

export async function downloadCuratedSoundbank(opts: {
  id: string;
  targetDir: string;
  fetchImpl?: FetchLike;
  maxBytes?: number;
}): Promise<{
  entry: CuratedSoundbankEntry;
  relativePath: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
}> {
  const entry = CURATED_DIRECT_SOUNDBANKS.find((item) => item.id === opts.id && item.directDownloadable);
  if (!entry) throw new Error("指定音源不在可直接下载的目录中。");
  const maxBytes = opts.maxBytes ?? MAX_DOWNLOAD_BYTES;
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) throw new RangeError("音源大小上限无效。");

  const fileName = entry.id + "." + entry.format;
  const targetPath = resolveSafeSubpath(opts.targetDir, fileName);
  const tmpPath = targetPath + "." + randomUUID() + ".tmp";
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5 * 60 * 1000)]);
  try {
    const response = await fetchSoundbank(entry.downloadUrl, opts.fetchImpl ?? globalThis.fetch, signal);
    if (!response.ok) throw new Error("音源下载失败，HTTP " + response.status + "。");
    const sizeError = "音源大小超过 " + maxBytes + " 字节限制。";
    if (Number(response.headers?.get("content-length")) > maxBytes) throw new Error(sizeError);

    await mkdir(opts.targetDir, { recursive: true });
    const source = response.body
      ? Readable.fromWeb(response.body)
      : [new Uint8Array(await response.arrayBuffer())];
    const hash = createHash("sha256");
    let sizeBytes = 0;
    const countAndHash = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        sizeBytes += chunk.length;
        if (sizeBytes > maxBytes) return callback(new Error(sizeError));
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    await pipeline(source, countAndHash, createWriteStream(tmpPath, { flags: "wx" }), { signal });
    if (sizeBytes === 0) throw new Error("下载的音源为空。");
    await rename(tmpPath, targetPath);
    return { entry, relativePath: fileName, fileName, sizeBytes, sha256: hash.digest("hex") };
  } finally {
    controller.abort();
    await rm(tmpPath, { force: true });
  }
}

async function findExecutable(candidates: string[]): Promise<string | null> {
  for (const candidate of candidates) {
    try {
      if (process.platform === "win32" && !/\.(?:exe|com)$/i.test(candidate)) continue;
      if (!(await stat(candidate)).isFile()) continue;
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Missing or inaccessible binaries are treated as unavailable.
    }
  }
  return null;
}

export async function detectVocalSynthEngines(): Promise<Record<VocalEngine, VocalEngineStatus>> {
  const windows = process.platform === "win32";
  const pathDirs = (process.env.PATH ?? "").split(path.delimiter)
    .map((dir) => dir.trim().replace(/^"(.*)"$/, "$1"))
    .filter((dir) => path.isAbsolute(dir));
  const installDirs = [process.env.LOCALAPPDATA, process.env.ProgramFiles, process.env["ProgramFiles(x86)"]]
    .filter((dir): dir is string => Boolean(dir && path.isAbsolute(dir)))
    .flatMap((dir) => [path.join(dir, "OpenUtau"), path.join(dir, "Programs", "OpenUtau")]);
  const suffix = windows ? ".exe" : "";

  const detectCli = (envKey: string, dirs: string[], names: string[]) => {
    const override = process.env[envKey]?.trim().replace(/^"(.*)"$/, "$1");
    const candidates = dirs.flatMap((dir) => names.map((name) => path.join(dir, name + suffix)));
    if (override && path.isAbsolute(override)) candidates.unshift(override);
    return findExecutable(candidates);
  };

  const [openutauCli, diffsingerCli, openutauDesktop] = await Promise.all([
    detectCli("OMP_OPENUTAU_CLI", [...pathDirs, ...installDirs], ["openutau-cli", "OpenUtau.Cli"]),
    detectCli("OMP_DIFFSINGER_CLI", pathDirs, ["diffsinger-cli", "diffsinger"]),
    findExecutable([
      ...[...pathDirs, ...installDirs].map((dir) => path.join(dir, "OpenUtau" + suffix)),
      "/Applications/OpenUtau.app/Contents/MacOS/OpenUtau",
    ]),
  ]);

  return {
    openutau: {
      installed: Boolean(openutauCli || openutauDesktop),
      available: Boolean(openutauCli),
      executablePath: openutauCli,
      zhGuide: "在 https://github.com/openutau/OpenUtau/releases 免费下载桌面版并安装兼容声库，即可导入 .ustx 手动导出 WAV。自动渲染需安装支持 render <输入> --out <输出> 的 OpenUTAU CLI，并将绝对路径设为 OMP_OPENUTAU_CLI 或加入 PATH。",
    },
    diffsinger: {
      installed: Boolean(diffsingerCli),
      available: Boolean(diffsingerCli),
      executablePath: diffsingerCli,
      zhGuide: "在 https://github.com/openvpi/DiffSinger 按说明免费安装推理环境和兼容声库。自动渲染需将支持 render <输入> --out <输出> 的本地推理适配程序加入 PATH，或将其绝对路径设为 OMP_DIFFSINGER_CLI。",
    },
  };
}
