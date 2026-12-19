import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, lstat, mkdir, open, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import YAML from "yaml";
import { z } from "zod";
import {
  ALL_GENRE_MAP,
  LayerRoleSchema,
  type AllGenreId,
  type LayerRole,
  AssetsLockSchema,
  HandoffStateSchema,
  OmpProjectSchema,
  analyzeProjectTheory,
  applyLlmMusicDirectorPlan,
  buildMusicDirectorCliPrompt,
  createDefaultOmpProject,
  evaluateBomAndBadges,
  explainProjectMusicTheoryPlain,
  exportProjectToMidi,
  exportProjectToMusicXml,
  exportToDawProject,
  generateArdourSeedSession,
  generateCreditsMarkdown,
  generateReaperRppFromProject,
  parseOggOpusHeader,
  prepareAutoVocalBundle,
  rewriteHardcodedPathsInArdourXml,
  type AssetsLock,
  type DrumMapTarget,
  type HandoffState,
  type LicenseCategory,
  type OmpProject,
} from "@omp/core";
import {
  LocalAssetLibraryStore,
  buildFreesoundOAuth2AuthorizeUrl,
  downloadFreesoundOriginalAsset,
  searchFreesoundSafeSamples,
  type FetchLike,
} from "./asset-library.js";
import {
  assertNoBundledPluginBinaries,
  compileAlbumShowcaseIndex,
  compileSingleTrackShowcase,
  type AlbumTrackSummary,
  type ReproducibleSourceFileEntry,
  type ShowcaseStemTrackInput,
} from "@omp/showcase-builder";
import {
  collectArdourSessionReadOnly,
  startDebouncedArdourWatcher,
  summarizeParsedArdourSession,
} from "./ardour-watcher.js";
import {
  detectLocalCliAgents,
  invokeLocalCliAgent,
  type CliAgentProvider,
  type CliAgentRunner,
} from "./cli-agent.js";
import {
  detectFfmpeg,
  measureEbur128WithFfmpeg,
  runReleaseQualityControl,
  transcodeToOpusPreview,
  type FullAudioQcReport,
} from "./ffmpeg-qc.js";
import {
  detectArdourBinary,
  generateArdourHeadlessLuaScript,
  runPhaseInversionNullTest,
} from "./null-test.js";
import {
  enforceLocalSandboxSecurity,
  generateSessionToken,
  resolveSafeSubpath,
} from "./security.js";
import {
  CURATED_DIRECT_SOUNDBANKS,
  detectVocalSynthEngines,
  downloadCuratedSoundbank,
  resolveDefaultSoundbanksDir,
  scanLocalSoundbanks,
  type VocalEngine,
} from "./soundbank-manager.js";
import {
  computeAudioDualHashes,
  encodeStereo16BitWav,
  parseWavBuffer,
  sha256Hex,
  synthesizeDemoReleaseFromProject,
} from "./wav-utils.js";

import {
  REAPER_PREVIEW_FILENAME,
  ReaperBridgeError,
  applyGenreFxChainToReaper,
  renderReaperPreviewAudio,
  resolveValidatedSfzOverride,
  scanReaperPlugins,
  WorkbenchReaperClient,
  pullProjectFromReaper,
  pushProjectToReaper,
  reharmonizeReaperProjectLocked,
  sendOnlineReaperCommand,
} from "./reaper-bridge.js";

export interface WorkbenchServerOptions {
  reaperBridgeDir?: string;
  reaperHeartbeatMs?: number;
  workspaceRoot: string;
  songDir: string;
  albumRootDir?: string;
  sessionToken?: string;
  ardourDebounceMs?: number;
  cliAgentRunner?: CliAgentRunner;
  /** Optional SQLite path for cross-project asset library index (defaults to songDir/build/asset-library.sqlite) */
  assetLibraryDbPath?: string;
  /** Optional injectable fetch for offline Freesound OAuth2 tests */
  freesoundFetchImpl?: FetchLike;
  soundbanksDir?: string;
  soundbankFetchImpl?: FetchLike;
  vocalRenderRunner?: (args: {
    engine: VocalEngine;
    inputPath: string;
    outputWavPath: string;
  }) => Promise<{ ok: boolean; message?: string }>;
}

const ALL_GENRE_IDS = Object.keys(ALL_GENRE_MAP) as [AllGenreId, ...AllGenreId[]];
const barNumber = z.number().int().min(1).max(100000);
const transportBody = z.object({
  action: z.enum(["play", "stop", "pause", "goto_bar", "loop_bars"]),
  bar: barNumber.optional(),
  startBar: barNumber.optional(),
  endBar: barNumber.optional(),
}).strict().refine(({ action, bar, startBar, endBar }) => {
  if (action === "goto_bar") return bar !== undefined;
  if (action === "loop_bars") return startBar !== undefined && endBar !== undefined && startBar <= endBar;
  return true;
}, "goto_bar requires bar and loop_bars requires an ordered startBar and endBar");

function parseRouteBody<T extends z.ZodTypeAny>(schema: T, body: unknown): z.output<T> {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw Object.assign(new Error(result.error.message), { statusCode: 400 });
  }
  return result.data;
}

function sendReaperError(error: Error, reply: FastifyReply, fallbackEndpoint?: string) {
  if (!(error instanceof ReaperBridgeError)) return reply.send(error);
  return reply.code(error.code === "SECTION_NOT_FOUND" ? 400 : 409).send({
    error: error.code,
    message: error.message,
    ...(error.details ?? {}),
    ...(error.code === "REAPER_OFFLINE" && fallbackEndpoint ? { fallbackEndpoint } : {}),
  });
}

let atomicSeq = 0;
const execFileAsync = promisify(execFile);
const soundbankFileTypes = new Map([
  [".sf2", "application/octet-stream"],
  [".sfz", "application/octet-stream"],
  [".wav", "audio/wav"],
  [".flac", "audio/flac"],
  [".ogg", "audio/ogg"],
]);

async function atomicWriteFile(targetPath: string, data: string | Uint8Array): Promise<void> {
  await mkdir(path.dirname(targetPath), { recursive: true });
  atomicSeq += 1;
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${atomicSeq}.tmp`;
  await writeFile(tmpPath, data);
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await rename(tmpPath, targetPath);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (attempt < 3 && (code === "EPERM" || code === "EACCES" || code === "EBUSY")) {
        await new Promise((r) => setTimeout(r, 15 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

async function canonicalSubpath(root: string, target: string): Promise<string> {
  const actual = await realpath(target);
  return resolveSafeSubpath(root, path.relative(root, actual));
}

async function isRenderedWave(filePath: string): Promise<boolean> {
  const file = await open(filePath, "r");
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size <= 44) return false;
    const header = Buffer.alloc(12);
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    return bytesRead === 12 && header.toString("ascii", 0, 4) === "RIFF" && header.toString("ascii", 8) === "WAVE";
  } finally {
    await file.close();
  }
}

export async function initializeSongDirectoryIfNeeded(songDir: string): Promise<void> {
  await mkdir(path.join(songDir, "assets", "samples"), { recursive: true });
  await mkdir(path.join(songDir, "handoff"), { recursive: true });
  await mkdir(path.join(songDir, "release", "v1.0", "stems"), { recursive: true });
  await mkdir(path.join(songDir, "LICENSES"), { recursive: true });

  const ompPath = path.join(songDir, "project.omp.json");
  let project: OmpProject;
  if (!(await fileExists(ompPath))) {
    project = createDefaultOmpProject();
    await atomicWriteFile(ompPath, JSON.stringify(project, null, 2));
  } else {
    project = OmpProjectSchema.parse(JSON.parse(await readFile(ompPath, "utf-8")));
  }

  const lockPath = path.join(songDir, "assets.lock.json");
  if (!(await fileExists(lockPath))) {
    const initialLock: AssetsLock = {
      $schema: "https://open-music-workbench.org/schemas/assets.lock.v0.1.schema.json",
      lockVersion: "0.1.0",
      chosenProjectLicenses: {
        master: "CC-BY-4.0",
        composition: "CC0-1.0",
        defaultStem: "CC-BY-4.0",
      },
      dawEngine: {
        name: "Ardour",
        version: "8.6",
        isOpenSourceDaw: true,
        sessionPath: "daw/ardour-session/demo.ardour",
      },
      assets: [],
      plugins: [
        {
          id: "builtin-synth",
          name: "Open Music Workbench Pure Synth",
          format: "BuiltIn",
          pluginKind: "pure-synth-or-fx",
          spdx: "MIT",
          isOpenSource: true,
          sourceUrl: "https://github.com/open-music-workbench",
        },
      ],
      stems: [
        { id: "s-drums", fileName: "01-drums.wav", layerRole: "drums", sourceAssetIds: [], sourcePluginIds: ["builtin-synth"], publishAsOpenStem: true, chosenLicense: "CC-BY-4.0" },
        { id: "s-bass", fileName: "02-bass.wav", layerRole: "bass", sourceAssetIds: [], sourcePluginIds: ["builtin-synth"], publishAsOpenStem: true, chosenLicense: "CC-BY-4.0" },
        { id: "s-harmony", fileName: "03-harmony.wav", layerRole: "harmony", sourceAssetIds: [], sourcePluginIds: ["builtin-synth"], publishAsOpenStem: true, chosenLicense: "CC-BY-4.0" },
        { id: "s-melody", fileName: "04-melody.wav", layerRole: "melody", sourceAssetIds: [], sourcePluginIds: ["builtin-synth"], publishAsOpenStem: true, chosenLicense: "CC-BY-4.0" },
      ],
    };
    await atomicWriteFile(lockPath, JSON.stringify(initialLock, null, 2));
  }

  const handoffPath = path.join(songDir, "handoff.json");
  if (!(await fileExists(handoffPath))) {
    const initialHandoff: HandoffState = {
      currentStage: "composition",
      compositionFrozen: false,
      latestRevision: 0,
      exports: [],
    };
    await atomicWriteFile(handoffPath, JSON.stringify(initialHandoff, null, 2));
  }

  const masterPath = path.join(songDir, "release", "v1.0", "master.wav");
  if (!(await fileExists(masterPath))) {
    const synth = synthesizeDemoReleaseFromProject(project);
    await atomicWriteFile(masterPath, synth.masterWav);
    for (const s of synth.stems) {
      await atomicWriteFile(path.join(songDir, "release", "v1.0", "stems", s.fileName), s.wav);
    }
  }
}

async function scanSongSamples(songDir: string): Promise<
  Array<{ relativePath: string; fileSha256: string; pcmSha256: string; sizeBytes: number }>
> {
  const samplesDir = resolveSafeSubpath(songDir, "assets/samples");
  if (!(await fileExists(samplesDir))) return [];
  const entries = await readdir(samplesDir);
  const results = [];
  for (const name of entries.sort()) {
    if (!/\.(wav|flac|ogg|mp3)$/i.test(name)) continue;
    const full = path.join(samplesDir, name);
    const bytes = new Uint8Array(await readFile(full));
    const { fileSha256, pcmSha256 } = computeAudioDualHashes(bytes);
    results.push({
      relativePath: `assets/samples/${name}`,
      fileSha256,
      pcmSha256,
      sizeBytes: bytes.byteLength,
    });
  }
  return results;
}

async function collectAllUnregisteredAudioSources(
  songDir: string,
  lock: AssetsLock,
): Promise<{
  scannedSamples: Array<{ relativePath: string; fileSha256: string; pcmSha256: string; sizeBytes: number }>;
  unregistered: string[];
}> {
  const scannedSamples = await scanSongSamples(songDir);
  const registeredPaths = new Set(lock.assets.map((a) => a.relativePath));
  const unregSet = new Set(
    scannedSamples.map((s) => s.relativePath).filter((p) => !registeredPaths.has(p)),
  );

  try {
    const ardourRes = await collectArdourSessionReadOnly({ songDir, currentLock: lock });
    for (const src of ardourRes.unregisteredArdourAudioSources ?? []) {
      unregSet.add(src);
    }
  } catch {
    // Ignore corrupted/unsupported Ardour XML during general BOM read; surfaced on Ardour collect/watcher
  }

  return {
    scannedSamples,
    unregistered: [...unregSet],
  };
}

async function walkPortableArdourFiles(
  baseDir: string,
  relPrefix: string,
): Promise<ReproducibleSourceFileEntry[]> {
  const collected: ReproducibleSourceFileEntry[] = [];
  if (!(await fileExists(baseDir))) return collected;
  const entries = await readdir(baseDir, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (
      entry.name.endsWith(".pending") ||
      entry.name.endsWith(".lock") ||
      entry.name.endsWith(".bak") ||
      entry.name === "peaks" ||
      entry.name === "dead" ||
      entry.name === "export"
    ) {
      continue;
    }
    const childAbs = path.join(baseDir, entry.name);
    const childRel = `${relPrefix}/${entry.name}`;
    if (entry.isDirectory()) {
      collected.push(...(await walkPortableArdourFiles(childAbs, childRel)));
    } else if (entry.isFile()) {
      assertNoBundledPluginBinaries([childRel]);
      collected.push({
        relativePath: childRel,
        data: new Uint8Array(await readFile(childAbs)),
      });
    }
  }
  return collected;
}

async function collectReproducibleSourceFiles(
  songDir: string,
  lock: AssetsLock,
): Promise<ReproducibleSourceFileEntry[]> {
  const ardourDir = resolveSafeSubpath(songDir, "daw/ardour-session");
  const files = await walkPortableArdourFiles(ardourDir, "daw/ardour-session");

  const openCategories = new Set([
    "Own-Original",
    "Public-Open",
    "Permissive-Attr",
    "Copyleft-SA",
  ]);
  for (const asset of lock.assets) {
    if (!openCategories.has(asset.category)) continue;
    const safeAssetPath = resolveSafeSubpath(songDir, asset.relativePath);
    if (await fileExists(safeAssetPath)) {
      const normalizedRel = asset.relativePath.replace(/\\/g, "/");
      assertNoBundledPluginBinaries([normalizedRel]);
      files.push({
        relativePath: normalizedRel,
        data: new Uint8Array(await readFile(safeAssetPath)),
      });
    }
  }
  return files;
}

async function readCustomLicenseTexts(songDir: string): Promise<Record<string, string>> {
  const licensesDir = resolveSafeSubpath(songDir, "LICENSES");
  if (!(await fileExists(licensesDir))) return {};
  const map: Record<string, string> = {};
  const entries = await readdir(licensesDir);
  for (const name of entries.sort()) {
    if (!name.toLowerCase().endsWith(".txt")) continue;
    const key = name.slice(0, -4);
    map[key] = await readFile(path.join(licensesDir, name), "utf-8");
  }
  return map;
}

function resolveDefaultAlbumRoot(options: WorkbenchServerOptions): string | null {
  if (options.albumRootDir) {
    return path.resolve(options.albumRootDir);
  }
  const parentDir = path.resolve(path.dirname(options.songDir));
  const wsRoot = path.resolve(options.workspaceRoot);
  const rel = path.relative(wsRoot, parentDir);
  if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
    return parentDir;
  }
  return null;
}

async function discoverAlbumTracks(
  options: WorkbenchServerOptions,
  currentTrack: AlbumTrackSummary,
): Promise<AlbumTrackSummary[]> {
  const albumRoot = resolveDefaultAlbumRoot(options);
  if (!albumRoot || !(await fileExists(albumRoot))) {
    return [currentTrack];
  }

  const resolvedCurrentSongDir = path.resolve(options.songDir);
  const summaries: AlbumTrackSummary[] = [currentTrack];
  const entries = await readdir(albumRoot, { withFileTypes: true });

  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue;
    const candidateDir = path.resolve(albumRoot, entry.name);
    if (candidateDir === resolvedCurrentSongDir) continue;

    const ompPath = path.join(candidateDir, "project.omp.json");
    const lockPath = path.join(candidateDir, "assets.lock.json");
    if (!(await fileExists(ompPath)) || !(await fileExists(lockPath))) continue;

    try {
      const siblingProject = OmpProjectSchema.parse(JSON.parse(await readFile(ompPath, "utf-8")));
      if (summaries.some((t) => t.id === siblingProject.id)) continue;
      const siblingLock = AssetsLockSchema.parse(JSON.parse(await readFile(lockPath, "utf-8")));
      const siblingSamples = await scanSongSamples(candidateDir);
      const regPaths = new Set(siblingLock.assets.map((a) => a.relativePath));
      const unreg = siblingSamples.map((s) => s.relativePath).filter((p) => !regPaths.has(p));
      const siblingBom = evaluateBomAndBadges(siblingProject, siblingLock, unreg);

      summaries.push({
        id: siblingProject.id,
        title: siblingProject.title,
        artist: siblingProject.artist,
        bpm: siblingProject.bpm,
        genreTags: siblingProject.genreTags,
        opennessBadge: siblingBom.opennessBadge,
        theoryAnnotatedBadge: siblingBom.theoryAnnotatedBadge,
        requiresShareAlikeTag: siblingBom.requiresShareAlikeTag,
        masterLicense: siblingLock.chosenProjectLicenses.master,
        trackHref: `../${entry.name}/index.html`,
      });
    } catch {
      // Ignore malformed sibling directory
    }
  }

  return summaries;
}

export async function createWorkbenchServer(
  options: WorkbenchServerOptions,
): Promise<{ app: FastifyInstance; sessionToken: string }> {
  const sessionToken = options.sessionToken ?? generateSessionToken();
  const soundbanksDir = path.resolve(options.soundbanksDir ?? resolveDefaultSoundbanksDir());
  await initializeSongDirectoryIfNeeded(options.songDir);

  const app = Fastify({ logger: false });

  // Serialize live integration with the local writes that can change the composition or its freeze state.
  let songMutation: Promise<unknown> = Promise.resolve();
  function serializeSongMutation<T>(handler: (req: FastifyRequest, reply: FastifyReply) => Promise<T>) {
    return (req: FastifyRequest, reply: FastifyReply) => {
      const running = songMutation.then(() => handler(req, reply));
      songMutation = running.catch(() => undefined);
      return running;
    };
  }

  await app.register(cors, {
    origin: [/^http:\/\/127\.0\.0\.1(:\d+)?$/, /^http:\/\/localhost(:\d+)?$/],
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "X-OMP-Token"],
  });

  app.addHook("onRequest", async (req, reply) => {
    const ok = enforceLocalSandboxSecurity(req, reply, sessionToken);
    if (!ok) return reply;
  });

  // Phase 4: Cross-Origin Isolation headers (COOP/COEP) for AudioWorklet + SharedArrayBuffer / Sfizz WASM preview
  app.addHook("onSend", async (_req, reply, payload) => {
    if (!reply.hasHeader("Cross-Origin-Opener-Policy")) {
      reply.header("Cross-Origin-Opener-Policy", "same-origin");
    }
    if (!reply.hasHeader("Cross-Origin-Embedder-Policy")) {
      reply.header("Cross-Origin-Embedder-Policy", "credentialless");
    }
    return payload;
  });

  const showcaseDistDir = resolveSafeSubpath(options.songDir, "build/showcase-dist");
  await mkdir(showcaseDistDir, { recursive: true });
  await app.register(fastifyStatic, {
    root: showcaseDistDir,
    prefix: "/showcase/",
    decorateReply: false,
  });

  app.get("/api/session", async () => {
    const ffmpeg = await detectFfmpeg(options.workspaceRoot);
    return {
      sessionToken,
      songDir: options.songDir,
      ffmpeg,
    };
  });

  app.get("/api/registry", async () => {
    const regPath = path.join(options.workspaceRoot, "registry", "open-audio-sources.yaml");
    if (!(await fileExists(regPath))) return { entries: [] };
    const parsed = YAML.parse(await readFile(regPath, "utf-8"));
    return parsed;
  });

  app.get("/api/project", async () => {
    const ompPath = resolveSafeSubpath(options.songDir, "project.omp.json");
    const handoffPath = resolveSafeSubpath(options.songDir, "handoff.json");
    const project = OmpProjectSchema.parse(JSON.parse(await readFile(ompPath, "utf-8")));
    const handoff = HandoffStateSchema.parse(JSON.parse(await readFile(handoffPath, "utf-8")));
    const theory = analyzeProjectTheory(project);
    return { project, handoff, theory };
  });

  app.put("/api/project", serializeSongMutation(async (req) => {
    const project = OmpProjectSchema.parse(req.body);
    const ompPath = resolveSafeSubpath(options.songDir, "project.omp.json");
    await atomicWriteFile(ompPath, JSON.stringify(project, null, 2));
    const theory = analyzeProjectTheory(project);
    return { project, theory };
  }));

  app.get("/api/vocals/engines", async () => detectVocalSynthEngines());

  app.post("/api/vocals/render", async (req, reply) => {
    const body = req.body as { project?: unknown; engine?: unknown } | undefined;
    const requestedEngine = body?.engine;
    if (requestedEngine !== undefined && requestedEngine !== "openutau" && requestedEngine !== "diffsinger") {
      return reply.code(400).send({ ok: false, error: "不支持的导唱引擎。" });
    }

    let inputProject: unknown = body?.project;
    if (inputProject === undefined) {
      try {
        inputProject = JSON.parse(await readFile(resolveSafeSubpath(options.songDir, "project.omp.json"), "utf-8"));
      } catch {
        return reply.code(400).send({ ok: false, error: "当前工程 project.omp.json 无法读取或 JSON 格式无效。" });
      }
    }
    const parsed = OmpProjectSchema.safeParse(inputProject);
    if (!parsed.success) return reply.code(400).send({ ok: false, error: "导唱项目格式无效。" });

    let bundle: ReturnType<typeof prepareAutoVocalBundle>;
    try {
      bundle = prepareAutoVocalBundle(parsed.data);
    } catch (err) {
      return reply.code(400).send({ ok: false, error: (err as Error).message });
    }

    let canonicalVocals: string;
    try {
      const songRoot = await realpath(options.songDir);
      const exportsDir = resolveSafeSubpath(songRoot, "exports");
      await mkdir(exportsDir, { recursive: true });
      const canonicalExports = await canonicalSubpath(songRoot, exportsDir);
      const vocalsDir = resolveSafeSubpath(canonicalExports, "vocals");
      await mkdir(vocalsDir, { recursive: true });
      canonicalVocals = await canonicalSubpath(songRoot, vocalsDir);
    } catch (err) {
      return reply.code(403).send({ ok: false, error: (err as Error).message || "导唱输出目录越界或不可写。" });
    }
    const exportId = randomUUID();
    const ustxPath = "exports/vocals/" + exportId + ".ustx";
    const dsPath = "exports/vocals/" + exportId + ".ds";
    const ustxFile = resolveSafeSubpath(canonicalVocals, exportId + ".ustx");
    const dsFile = resolveSafeSubpath(canonicalVocals, exportId + ".ds");
    await atomicWriteFile(ustxFile, bundle.ustxText);
    await atomicWriteFile(dsFile, bundle.dsJson);

    const engines = await detectVocalSynthEngines();
    const { boundCount, project, summary } = bundle;
    const result = { ok: true, ustxPath, dsPath, boundCount, project, summary, engines };
    const renderRunner = options.vocalRenderRunner;
    const candidates: VocalEngine[] = requestedEngine
      ? [requestedEngine]
      : renderRunner ? ["openutau"] : ["openutau", "diffsinger"];

    const tempWav = resolveSafeSubpath(canonicalVocals, "." + exportId + ".render.wav");
    let renderMessage: string | undefined;
    for (const engine of candidates) {
      const executable = engines[engine].executablePath;
      if (!renderRunner && !executable) continue;
      const inputPath = engine === "openutau" ? ustxFile : dsFile;
      try {
        if (renderRunner) {
          const rendered = await renderRunner({ engine, inputPath, outputWavPath: tempWav });
          if (!rendered.ok) throw new Error(rendered.message ?? "导唱渲染未完成。");
        } else if (executable) {
          await execFileAsync(executable, ["render", inputPath, "--out", tempWav], {
            timeout: 5 * 60 * 1000,
            windowsHide: true,
          });
        }
        if (!(await isRenderedWave(tempWav))) throw new Error("导唱引擎未生成有效的 WAV。");
        const wavPath = "exports/vocals/" + exportId + ".wav";
        await rename(tempWav, resolveSafeSubpath(canonicalVocals, exportId + ".wav"));
        return { ...result, mode: "rendered", engine, wavPath };
      } catch (err) {
        renderMessage = (err as Error).message;
      } finally {
        await rm(tempWav, { force: true });
      }
    }
    return { ...result, mode: "export-ready", renderMessage };
  });

  app.get("/api/soundbanks/local", async () => ({
    ok: true,
    soundbanksDir,
    files: await scanLocalSoundbanks(soundbanksDir),
    catalog: CURATED_DIRECT_SOUNDBANKS,
  }));

  app.post("/api/soundbanks/download", async (req, reply) => {
    const id = (req.body as { id?: unknown } | undefined)?.id;
    if (typeof id !== "string" || !CURATED_DIRECT_SOUNDBANKS.some((entry) => entry.id === id && entry.directDownloadable)) {
      return reply.code(400).send({ ok: false, error: "指定音源不在可直接下载的目录中。" });
    }
    try {
      const download = await downloadCuratedSoundbank({ id, targetDir: soundbanksDir, fetchImpl: options.soundbankFetchImpl });
      return { ok: true, ...download };
    } catch (err) {
      return reply.code(502).send({ ok: false, error: (err as Error).message });
    }
  });

  app.get<{ Querystring: { path?: string } }>("/api/soundbanks/file", async (req, reply) => {
    const requestedPath = req.query.path;
    if (typeof requestedPath !== "string" || !requestedPath) {
      return reply.code(400).send({ ok: false, error: "请提供音源库内的文件路径。" });
    }
    const relativePath = requestedPath.replaceAll("\\", "/");
    const forbidden = { ok: false, error: "禁止访问音源库目录之外的路径。" };
    if (relativePath.startsWith("/") || /[:\x00-\x1f]/.test(relativePath) || relativePath.split("/").some((part) => part === "..")) {
      return reply.code(403).send(forbidden);
    }
    const contentType = soundbankFileTypes.get(path.extname(relativePath).toLowerCase());
    if (!contentType) return reply.code(403).send({ ok: false, error: "不支持的音源文件类型。" });

    let filePath: string;
    try {
      const libraryRoot = await realpath(soundbanksDir);
      filePath = await canonicalSubpath(libraryRoot, resolveSafeSubpath(libraryRoot, relativePath));
    } catch (err) {
      const { code } = err as NodeJS.ErrnoException;
      if (code === "ENOENT" || code === "ENOTDIR") return reply.code(404).send({ ok: false, error: "音源文件不存在。" });
      if (code && code !== "EACCES" && code !== "EPERM" && code !== "ELOOP") throw err;
      return reply.code(403).send(forbidden);
    }
    if (!soundbankFileTypes.has(path.extname(filePath).toLowerCase())) {
      return reply.code(403).send({ ok: false, error: "不支持的音源文件类型。" });
    }
    const notFound = { ok: false, error: "音源文件不存在。" };
    const file = await open(filePath, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0))
      .catch((err: NodeJS.ErrnoException) => {
        if (err.code === "ENOENT" || err.code === "ENOTDIR" || err.code === "EISDIR") return null;
        throw err;
      });
    if (!file) return reply.code(404).send(notFound);
    try {
      const info = await file.stat();
      if (!info.isFile()) {
        await file.close();
        return reply.code(404).send(notFound);
      }
      return reply.type(contentType).header("Content-Length", info.size).send(file.createReadStream());
    } catch (err) {
      await file.close();
      throw err;
    }
  });

  const reaper = new WorkbenchReaperClient({
    bridgeDir: options.reaperBridgeDir,
    heartbeatMs: options.reaperHeartbeatMs,
  });
  const songRoot = await realpath(options.songDir);
  const projectFile = resolveSafeSubpath(songRoot, "project.omp.json");
  const handoffFile = resolveSafeSubpath(songRoot, "handoff.json");
  const readSongProject = async () => OmpProjectSchema.parse(JSON.parse(
    await readFile(await canonicalSubpath(songRoot, projectFile), "utf8"),
  ));
  const readSongHandoff = async () => HandoffStateSchema.parse(JSON.parse(
    await readFile(await canonicalSubpath(songRoot, handoffFile), "utf8"),
  ));
  const saveSongProject = (project: OmpProject) => atomicWriteFile(projectFile, JSON.stringify(project, null, 2));

  async function writeHandoffExport(project: OmpProject, extension: "rpp" | "musicxml", contents: string) {
    const handoff = await readSongHandoff();
    const revDir = `v${handoff.latestRevision + 1}`;
    let directory = songRoot;
    for (const name of ["handoff", revDir]) {
      const next = resolveSafeSubpath(directory, name);
      try {
        await mkdir(next);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      directory = await canonicalSubpath(songRoot, next);
    }
    const stem = project.id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120) || "project";
    const safeStem = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(stem) ? `_${stem}` : stem;
    const basename = `${safeStem}.${extension}`;
    await atomicWriteFile(resolveSafeSubpath(directory, basename), contents);
    return { relativePath: `handoff/${revDir}/${basename}`, sizeBytes: Buffer.byteLength(contents) };
  }

  app.post("/api/handoff/reaper-rpp", serializeSongMutation(async (req) => {
    const body = parseRouteBody(z.object({
      includeExpressionCc: z.boolean().optional(),
      project: OmpProjectSchema.optional(),
    }).strict(), req.body === undefined ? {} : req.body);
    const project = body.project ?? await readSongProject();
    const { rppText, ...stats } = generateReaperRppFromProject(project, {
      includeExpressionCc: body.includeExpressionCc ?? true,
    });
    const { relativePath, sizeBytes } = await writeHandoffExport(project, "rpp", rppText);
    return { ok: true, rppRelativePath: relativePath, sizeBytes, ...stats };
  }));

  app.post("/api/handoff/musicxml", serializeSongMutation(async (req, reply) => {
    const body = parseRouteBody(z.object({
      layerId: z.string().min(1).optional(),
      project: OmpProjectSchema.optional(),
    }).strict(), req.body === undefined ? {} : req.body);
    const project = body.project ?? await readSongProject();
    let targetLayerId = body.layerId;
    if (targetLayerId !== undefined) {
      const target = project.layers.find(({ id }) => id === targetLayerId);
      if (!target || target.role === "drums") {
        return reply.code(400).send({ error: "NO_PITCHED_LAYER", message: "指定的轨道不存在或为鼓组轨，无法导出乐谱。" });
      }
    } else {
      const melodies = project.layers.filter(({ role }) => role === "melody");
      const pitched = project.layers.filter(({ role }) => role !== "drums");
      targetLayerId = melodies.find((l) => l.notes.some((n) => Boolean(n.lyric)))?.id
        ?? melodies[0]?.id
        ?? pitched.find((l) => l.notes.length > 0)?.id
        ?? pitched[0]?.id;
      if (!targetLayerId) {
        return reply.code(400).send({ error: "NO_PITCHED_LAYER", message: "当前工程没有可导出乐谱的音高轨（仅有鼓组）。" });
      }
    }
    const { musicXml, ...stats } = exportProjectToMusicXml(project, { layerId: targetLayerId });
    const { relativePath, sizeBytes } = await writeHandoffExport(project, "musicxml", musicXml);
    return { ok: true, musicXmlRelativePath: relativePath, sizeBytes, ...stats };
  }));

  app.get("/api/daw/reaper/status", async () => ({
    ...await reaper.getStatus(),
    installCommand: "pnpm --filter @omp/daw-mcp install:reaper",
  }));

  app.post("/api/daw/reaper/push", {
    errorHandler: (error, _req, reply) => sendReaperError(error, reply, "/api/handoff/reaper-rpp"),
  }, serializeSongMutation(async (req) => {
    const body = parseRouteBody(z.object({
      mode: z.enum(["append", "overwrite"]).optional(),
      project: OmpProjectSchema.optional(),
    }).strict(), req.body === undefined ? {} : req.body);
    const project = body.project ?? await readSongProject();
    return { ok: true, ...await pushProjectToReaper(reaper, project, { mode: body.mode }) };
  }));

  app.post("/api/daw/reaper/pull", {
    errorHandler: (error, _req, reply) => sendReaperError(error, reply),
  }, serializeSongMutation(async (req, reply) => {
    const body = parseRouteBody(z.object({
      applyToProject: z.boolean().optional(),
      unfreeze: z.boolean().optional(),
    }).strict(), req.body === undefined ? {} : req.body);
    let handoff = await readSongHandoff();
    const applied = body.applyToProject !== false;
    if (applied && handoff.compositionFrozen && !body.unfreeze) {
      return reply.code(409).send({
        error: "COMPOSITION_FROZEN",
        message: "作曲域当前处于冻结状态，确认需要拉回覆盖请先解冻或传 unfreeze: true。",
      });
    }
    const baseProject = await readSongProject();
    const { project, snapshot, summary } = await pullProjectFromReaper(reaper, { baseProject });
    if (applied) {
      const previousHandoff = handoff;
      if (body.unfreeze) {
        handoff = { ...handoff, compositionFrozen: false, currentStage: "composition" };
        await atomicWriteFile(handoffFile, JSON.stringify(handoff, null, 2));
      }
      try {
        await saveSongProject(project);
      } catch (error) {
        if (body.unfreeze) await atomicWriteFile(handoffFile, JSON.stringify(previousHandoff, null, 2));
        throw error;
      }
    }
    return { ok: true, applied, project, handoff, summary, liveTrackCount: snapshot.tracks.length };
  }));

  async function resolveReaperPreviewDir(create: boolean) {
    let directory = songRoot;
    for (const name of ["build", "reaper-previews"]) {
      const next = resolveSafeSubpath(directory, name);
      if (create) {
        await mkdir(next).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "EEXIST") throw error;
        });
      }
      directory = await canonicalSubpath(songRoot, next);
      if (directory !== next || !(await lstat(next)).isDirectory()) {
        throw new Error("Invalid preview directory");
      }
    }
    return directory;
  }

  async function resolveReaperPreviewFile(fileName: string) {
    const directory = await resolveReaperPreviewDir(false);
    const target = resolveSafeSubpath(directory, fileName);
    const actual = await canonicalSubpath(directory, target);
    if (actual !== target || !(await lstat(target)).isFile()) throw new Error("Invalid preview file");
    return actual;
  }

  let renderPreviewInFlight = false;

  app.get("/api/daw/reaper/plugins", async (req) => {
    const { genre } = parseRouteBody(z.object({ genre: z.enum(ALL_GENRE_IDS).optional() }), req.query);
    return scanReaperPlugins(reaper, { genre, soundbanksDir });
  });

  app.post("/api/daw/reaper/apply-fx-chain", {
    errorHandler: (error, req, reply) => {
      if (error instanceof ReaperBridgeError) return sendReaperError(error, reply);
      if ((error as { statusCode?: number }).statusCode === 400) return reply.code(400).send({ ok: false, error: error.message });
      req.log.error(error);
      return reply.code(500).send({ ok: false, error: "REAPER_FX_APPLY_FAILED", message: "挂载开源音色链失败，请检查 REAPER 连接状态。" });
    },
  }, serializeSongMutation(async (req) => {
    const { genre, ...settings } = parseRouteBody(z.object({
      genre: z.enum(ALL_GENRE_IDS),
      roles: z.array(LayerRoleSchema).optional(),
      skipExisting: z.boolean().optional(),
      includeReverbBus: z.boolean().optional(),
      autoLoadSfz: z.boolean().optional(),
      sfzOverrides: z.object({
        melody: z.string().min(1).max(4096).optional(),
        harmony: z.string().min(1).max(4096).optional(),
        bass: z.string().min(1).max(4096).optional(),
        drums: z.string().min(1).max(4096).optional(),
      }).strict().optional(),
    }).strict(), req.body);
    const sfzOverrides: Partial<Record<LayerRole, string>> = {};
    if (settings.sfzOverrides) {
      for (const role of ["melody", "harmony", "bass", "drums"] as const) {
        const requested = settings.sfzOverrides[role];
        if (requested === undefined) continue;
        try {
          sfzOverrides[role] = await resolveValidatedSfzOverride(requested, soundbanksDir);
        } catch (error) {
          throw Object.assign(new Error(error instanceof Error ? error.message : String(error)), { statusCode: 400 });
        }
      }
    }
    return {
      ok: true,
      ...await applyGenreFxChainToReaper(reaper, genre, {
        ...settings,
        soundbanksDir,
        ...(Object.keys(sfzOverrides).length ? { sfzOverrides } : {}),
      }),
    };
  }));

  app.post("/api/daw/reaper/render-preview", {
    errorHandler: (error, _req, reply) => sendReaperError(error, reply),
  }, async (req, reply) => {
    const { fileName: requestedName, ...settings } = parseRouteBody(z.object({
      bounds: z.enum(["project", "time_selection", "bars"]).optional(),
      startBar: barNumber.optional(),
      endBar: barNumber.optional(),
      sampleRate: z.union([z.literal(44100), z.literal(48000)]).optional(),
      fileName: z.string().min(1).max(80).optional(),
    }).strict().refine(({ bounds, startBar, endBar }) =>
      bounds !== "bars" || (startBar !== undefined && endBar !== undefined && startBar <= endBar),
    { message: "Invalid render bar range" }), req.body === undefined ? {} : req.body);
    if (renderPreviewInFlight) {
      return reply.code(409).send({
        error: "REAPER_RENDER_BUSY",
        message: "当前已有 REAPER 音频渲染正在进行中，请稍候完成后再试。",
      });
    }
    if (!(await reaper.getStatus()).connected) {
      throw new ReaperBridgeError("REAPER_OFFLINE", "Reaper bridge is offline");
    }
    let outputDir: string;
    try {
      outputDir = await resolveReaperPreviewDir(true);
    } catch {
      return reply.code(400).send({ ok: false, error: "Invalid preview directory" });
    }
    const suffix = randomUUID().slice(0, 8);
    const stem = requestedName?.replace(/\.wav$/i, "").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 71)
      || `reaper-preview-${Date.now()}`;
    const fileName = `${stem}-${suffix}.wav`;
    renderPreviewInFlight = true;
    try {
      const { sizeBytes } = await renderReaperPreviewAudio(reaper, { ...settings, outputDir, fileName });
      const filePath = await resolveReaperPreviewFile(fileName);
      const { sampleRate, numChannels, bitsPerSample, durationSeconds, peakDbfs } =
        parseWavBuffer(await readFile(filePath));
      const ffmpeg = await detectFfmpeg(options.workspaceRoot);
      const ebur128 = ffmpeg.available && ffmpeg.binaryPath
        ? await measureEbur128WithFfmpeg(ffmpeg.binaryPath, await resolveReaperPreviewFile(fileName))
        : null;
      return {
        ok: true, fileName, sizeBytes,
        relativePath: `build/reaper-previews/${fileName}`,
        previewUrl: `/api/daw/reaper/preview-audio/${fileName}`,
        wavInfo: { sampleRate, numChannels, bitsPerSample, durationSeconds, peakDbfs },
        qc: { ffmpegUsed: ebur128 !== null, ...ebur128 },
      };
    } catch (error) {
      if (error instanceof ReaperBridgeError) throw error;
      req.log.error(error);
      return reply.code(500).send({ ok: false, error: "Could not render or analyze preview" });
    } finally {
      renderPreviewInFlight = false;
    }
  });

  app.get<{ Params: { fileName: string } }>("/api/daw/reaper/preview-audio/:fileName", async (req, reply) => {
    const { fileName } = req.params;
    if (!REAPER_PREVIEW_FILENAME.test(fileName)) {
      return reply.code(400).send({ ok: false, error: "Invalid WAV filename" });
    }
    const notFound = { ok: false, error: "Preview audio not found" };
    const file = await resolveReaperPreviewFile(fileName).then((target) =>
      open(target, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0)),
    ).catch(() => null);
    if (!file) return reply.code(404).send(notFound);
    try {
      const info = await file.stat();
      if (!info.isFile()) {
        await file.close();
        return reply.code(404).send(notFound);
      }
      return reply.type("audio/wav").header("Content-Length", info.size)
        .header("Cache-Control", "no-store").send(file.createReadStream());
    } catch {
      await file.close();
      return reply.code(404).send(notFound);
    }
  });

  app.post("/api/daw/reaper/reharmonize", {
    errorHandler: (error, _req, reply) => sendReaperError(error, reply),
  }, serializeSongMutation(async (req, reply) => {
    const body = parseRouteBody(z.object({
      sectionId: z.string().min(1).optional(),
      sectionIds: z.array(z.string().min(1)).min(1).max(32).optional(),
      style: z.enum(["bright-pop", "cinematic-epic", "emotional-minor", "jazz-lofi", "pentatonic-east"]).optional(),
      applyToProject: z.boolean().optional(),
    }).strict(), req.body === undefined ? {} : req.body);
    const handoff = await readSongHandoff();
    const wantsApply = body.applyToProject !== false;
    if (wantsApply && handoff.compositionFrozen) {
      return reply.code(409).send({
        error: "COMPOSITION_FROZEN",
        message: "作曲域当前处于冻结状态：为避免 REAPER 与本地工程分叉，请先解冻或显式传 applyToProject: false。",
      });
    }
    const baseProject = await readSongProject();
    const result = await reharmonizeReaperProjectLocked(reaper, {
      sectionId: body.sectionId,
      sectionIds: body.sectionIds,
      style: body.style,
      baseProject,
    });
    const appliedToProject = wantsApply && !handoff.compositionFrozen;
    if (appliedToProject) await saveSongProject(result.project);
    const applyReason = !wantsApply ? "APPLY_DISABLED" : undefined;
    return { ok: true, ...result, appliedToProject, applyReason };
  }));

  app.post("/api/daw/reaper/transport", {
    errorHandler: (error, _req, reply) => sendReaperError(error, reply),
  }, async (req) => {
    const body = parseRouteBody(transportBody, req.body);
    const transport = await sendOnlineReaperCommand(reaper, "transport", body);
    return { ok: true, transport };
  });

  app.post("/api/handoff/midi", serializeSongMutation(async (req) => {
    const body = (req.body as { drumMapTarget?: DrumMapTarget } | undefined) ?? {};
    const ompPath = resolveSafeSubpath(options.songDir, "project.omp.json");
    const handoffPath = resolveSafeSubpath(options.songDir, "handoff.json");
    const rawOmp = await readFile(ompPath, "utf-8");
    const project = OmpProjectSchema.parse(JSON.parse(rawOmp));
    const handoff = HandoffStateSchema.parse(JSON.parse(await readFile(handoffPath, "utf-8")));

    const nextRev = handoff.latestRevision + 1;
    const revRelDir = `handoff/v${nextRev}`;
    const midiRelPath = `${revRelDir}/arrangement.mid`;
    const mapRelPath = `${revRelDir}/note-uuid-map.json`;

    const drumMapTarget: DrumMapTarget = body.drumMapTarget ?? "gm-standard";
    const { midiBytes, noteUuidMap } = exportProjectToMidi(project, { drumMapTarget });
    await atomicWriteFile(resolveSafeSubpath(options.songDir, midiRelPath), midiBytes);
    await atomicWriteFile(
      resolveSafeSubpath(options.songDir, mapRelPath),
      JSON.stringify(noteUuidMap, null, 2),
    );

    const updatedHandoff: HandoffState = {
      currentStage: "production",
      compositionFrozen: true,
      latestRevision: nextRev,
      exports: [
        ...handoff.exports,
        {
          revision: nextRev,
          exportedAt: new Date().toISOString(),
          midiRelativePath: midiRelPath,
          noteMapRelativePath: mapRelPath,
          projectSha256: sha256Hex(new TextEncoder().encode(rawOmp)),
        },
      ],
    };
    await atomicWriteFile(handoffPath, JSON.stringify(updatedHandoff, null, 2));
    return {
      handoff: updatedHandoff,
      midiRelativePath: midiRelPath,
      drumMapTarget,
      noteCount: noteUuidMap.length,
    };
  }));

  app.post("/api/handoff/unfreeze-branch", serializeSongMutation(async () => {
    const handoffPath = resolveSafeSubpath(options.songDir, "handoff.json");
    const handoff = HandoffStateSchema.parse(JSON.parse(await readFile(handoffPath, "utf-8")));
    handoff.compositionFrozen = false;
    handoff.currentStage = "composition";
    await atomicWriteFile(handoffPath, JSON.stringify(handoff, null, 2));
    return { handoff };
  }));

  app.post("/api/handoff/ardour-seed", serializeSongMutation(async (req, reply) => {
    const body = (req.body as { drumMapTarget?: DrumMapTarget } | undefined) ?? {};
    const ompPath = resolveSafeSubpath(options.songDir, "project.omp.json");
    const project = OmpProjectSchema.parse(JSON.parse(await readFile(ompPath, "utf-8")));

    const ardourRoot = resolveSafeSubpath(options.songDir, "daw/ardour-session");
    const seed = generateArdourSeedSession(project, {
      drumMapTarget: body.drumMapTarget ?? "salamander-drumkit",
    });

    const targetSessionFile = path.join(ardourRoot, seed.sessionFileRelativePath);
    if (await fileExists(targetSessionFile)) {
      return reply.code(409).send({
        error: "ARDOUR_SESSION_ALREADY_EXISTS",
        message: "检测到 daw/ardour-session/ 下已存在 Ardour 会话，严格执行单向交接不覆盖铁律（请使用增量 MIDI 导出）。",
      });
    }

    if (await fileExists(ardourRoot)) {
      const existingEntries = await readdir(ardourRoot);
      if (existingEntries.some((f) => f.endsWith(".pending") || f.endsWith(".lock"))) {
        return reply.code(409).send({
          error: "ARDOUR_SESSION_LOCKED",
          message: "检测到 Ardour 正在打开或保存会话 (.pending/.lock)，禁止写入。",
        });
      }
    }

    for (const dir of seed.directories) {
      await mkdir(resolveSafeSubpath(ardourRoot, dir), { recursive: true });
    }
    for (const file of seed.files) {
      await atomicWriteFile(resolveSafeSubpath(ardourRoot, file.relativePath), file.content);
    }

    const handoffPath = resolveSafeSubpath(options.songDir, "handoff.json");
    const handoff = HandoffStateSchema.parse(JSON.parse(await readFile(handoffPath, "utf-8")));
    handoff.currentStage = "production";
    handoff.compositionFrozen = true;
    await atomicWriteFile(handoffPath, JSON.stringify(handoff, null, 2));

    return {
      ok: true,
      sessionRelativePath: `daw/ardour-session/${seed.sessionFileRelativePath}`,
      fileCount: seed.files.length,
    };
  }));

  app.post("/api/handoff/dawproject", serializeSongMutation(async (req) => {
    const body = (req.body as { drumMapTarget?: DrumMapTarget } | undefined) ?? {};
    const ompPath = resolveSafeSubpath(options.songDir, "project.omp.json");
    const handoffPath = resolveSafeSubpath(options.songDir, "handoff.json");
    const project = OmpProjectSchema.parse(JSON.parse(await readFile(ompPath, "utf-8")));
    const handoff = HandoffStateSchema.parse(JSON.parse(await readFile(handoffPath, "utf-8")));

    const rev = Math.max(1, handoff.latestRevision + 1);
    const outRelPath = `handoff/v${rev}/${project.id}.dawproject`;
    const bundle = exportToDawProject(project, { drumMapTarget: body.drumMapTarget });
    await atomicWriteFile(resolveSafeSubpath(options.songDir, outRelPath), bundle.dawProjectBytes);

    return {
      ok: true,
      dawProjectRelativePath: outRelPath,
      eligibleBadgeCeiling: bundle.eligibleBadgeCeiling,
      sizeBytes: bundle.dawProjectBytes.byteLength,
    };
  }));

  let lastManualCollectSha256: string | undefined;

  const ardourWatcher = await startDebouncedArdourWatcher({
    songDir: options.songDir,
    debounceMs: options.ardourDebounceMs,
    readCurrentLock: async () => {
      const lockPath = resolveSafeSubpath(options.songDir, "assets.lock.json");
      return AssetsLockSchema.parse(JSON.parse(await readFile(lockPath, "utf-8")));
    },
    onCollected: async (collected) => {
      if (!collected.updatedLock) return;
      const ompPath = resolveSafeSubpath(options.songDir, "project.omp.json");
      const lockPath = resolveSafeSubpath(options.songDir, "assets.lock.json");
      const extraCreditsPath = resolveSafeSubpath(options.songDir, "CREDITS.extra.md");
      await atomicWriteFile(lockPath, JSON.stringify(collected.updatedLock, null, 2));

      const project = OmpProjectSchema.parse(JSON.parse(await readFile(ompPath, "utf-8")));
      const scannedSamples = await scanSongSamples(options.songDir);
      const registeredPaths = new Set(collected.updatedLock.assets.map((a) => a.relativePath));
      const unregistered = [
        ...new Set([
          ...scannedSamples.map((s) => s.relativePath).filter((p) => !registeredPaths.has(p)),
          ...(collected.unregisteredArdourAudioSources ?? []),
        ]),
      ];
      const extraMd = (await fileExists(extraCreditsPath))
        ? await readFile(extraCreditsPath, "utf-8")
        : undefined;
      const report = evaluateBomAndBadges(project, collected.updatedLock, unregistered);
      const creditsMarkdown = generateCreditsMarkdown(project, collected.updatedLock, report, extraMd);

      await atomicWriteFile(
        resolveSafeSubpath(options.songDir, "build/bom-report.json"),
        JSON.stringify(report, null, 2),
      );
      await atomicWriteFile(
        resolveSafeSubpath(options.songDir, "build/CREDITS.md"),
        creditsMarkdown,
      );
    },
  });

  app.addHook("onClose", async () => {
    await ardourWatcher.close();
  });

  app.get("/api/daw/ardour/watcher", async () => {
    return { watcher: ardourWatcher.getState() };
  });

  app.post("/api/daw/ardour/collect", async () => {
    const ompPath = resolveSafeSubpath(options.songDir, "project.omp.json");
    const lockPath = resolveSafeSubpath(options.songDir, "assets.lock.json");
    const project = OmpProjectSchema.parse(JSON.parse(await readFile(ompPath, "utf-8")));
    const currentLock = AssetsLockSchema.parse(JSON.parse(await readFile(lockPath, "utf-8")));

    const collected = await collectArdourSessionReadOnly({
      songDir: options.songDir,
      currentLock,
      previousSessionSha256: lastManualCollectSha256,
    });

    if (collected.status === "collected" && collected.updatedLock) {
      lastManualCollectSha256 = collected.sessionSha256 ?? undefined;
      ardourWatcher.syncSessionSha256(collected.sessionSha256, collected.parsed);
      await atomicWriteFile(lockPath, JSON.stringify(collected.updatedLock, null, 2));
      const scannedSamples = await scanSongSamples(options.songDir);
      const registeredPaths = new Set(collected.updatedLock.assets.map((a) => a.relativePath));
      const unregistered = [
        ...new Set([
          ...scannedSamples.map((s) => s.relativePath).filter((p) => !registeredPaths.has(p)),
          ...(collected.unregisteredArdourAudioSources ?? []),
        ]),
      ];
      const report = evaluateBomAndBadges(project, collected.updatedLock, unregistered);
      return {
        status: collected.status,
        sessionRelativePath: collected.sessionRelativePath,
        parsedSummary: collected.parsed
          ? summarizeParsedArdourSession(collected.parsed)
          : {
              formatVersion: 0,
              routeCount: 0,
              sourceCount: 0,
              totalTakePlaylists: 0,
              takesManifest: {
                sessionName: "",
                sampleRate: 48000,
                totalTracksWithTakes: 0,
                vocalTrackCount: 0,
                totalTakePlaylists: 0,
                trackGroups: [],
              },
              takeRecommendations: [],
              routes: [],
              hardcodedPathWarnings: [],
            },
        discoveredPluginCount: collected.discoveredPluginCount,
        unregisteredArdourAudioSources: collected.unregisteredArdourAudioSources,
        watcher: ardourWatcher.getState(),
        report,
        lock: collected.updatedLock,
      };
    }

    return { ...collected, watcher: ardourWatcher.getState() };
  });

  app.post("/api/daw/ardour/relativize-paths", async (_req, reply) => {
    const ardourDir = resolveSafeSubpath(options.songDir, "daw/ardour-session");
    if (!(await fileExists(ardourDir))) {
      return reply.code(404).send({ error: "No daw/ardour-session directory found" });
    }
    const entries = await readdir(ardourDir);
    if (entries.some((f) => f.endsWith(".pending") || f.endsWith(".lock"))) {
      return reply.code(409).send({ error: "Ardour session is currently locked/open" });
    }
    const ardourFile = entries.find((f) => f.endsWith(".ardour") && !f.endsWith(".bak"));
    if (!ardourFile) {
      return reply.code(404).send({ error: "No .ardour session file found" });
    }
    const full = path.join(ardourDir, ardourFile);
    const xml = await readFile(full, "utf-8");
    const { rewrittenXml, rewrittenCount } = rewriteHardcodedPathsInArdourXml(xml);
    if (rewrittenCount > 0) {
      await atomicWriteFile(full, rewrittenXml);
      lastManualCollectSha256 = undefined;
      ardourWatcher.syncSessionSha256(null);
    }
    return { ok: true, rewrittenCount };
  });

  app.get("/api/bom", async () => {
    const ompPath = resolveSafeSubpath(options.songDir, "project.omp.json");
    const lockPath = resolveSafeSubpath(options.songDir, "assets.lock.json");
    const extraCreditsPath = resolveSafeSubpath(options.songDir, "CREDITS.extra.md");

    const project = OmpProjectSchema.parse(JSON.parse(await readFile(ompPath, "utf-8")));
    const lock = AssetsLockSchema.parse(JSON.parse(await readFile(lockPath, "utf-8")));
    const { scannedSamples, unregistered } = await collectAllUnregisteredAudioSources(
      options.songDir,
      lock,
    );

    const extraMd = (await fileExists(extraCreditsPath))
      ? await readFile(extraCreditsPath, "utf-8")
      : undefined;

    const report = evaluateBomAndBadges(project, lock, unregistered);
    const creditsMarkdown = generateCreditsMarkdown(project, lock, report, extraMd);

    await atomicWriteFile(
      resolveSafeSubpath(options.songDir, "build/bom-report.json"),
      JSON.stringify(report, null, 2),
    );
    await atomicWriteFile(
      resolveSafeSubpath(options.songDir, "build/CREDITS.md"),
      creditsMarkdown,
    );

    return {
      lock,
      scannedSamples,
      unregistered,
      report,
      creditsMarkdown,
      ardourWatcher: ardourWatcher.getState(),
    };
  });

  app.put("/api/bom", async (req) => {
    const lock = AssetsLockSchema.parse(req.body);
    const lockPath = resolveSafeSubpath(options.songDir, "assets.lock.json");
    await atomicWriteFile(lockPath, JSON.stringify(lock, null, 2));

    const ompPath = resolveSafeSubpath(options.songDir, "project.omp.json");
    const project = OmpProjectSchema.parse(JSON.parse(await readFile(ompPath, "utf-8")));
    const { scannedSamples, unregistered } = await collectAllUnregisteredAudioSources(
      options.songDir,
      lock,
    );

    const report = evaluateBomAndBadges(project, lock, unregistered);
    const creditsMarkdown = generateCreditsMarkdown(project, lock, report);

    await atomicWriteFile(
      resolveSafeSubpath(options.songDir, "build/bom-report.json"),
      JSON.stringify(report, null, 2),
    );
    await atomicWriteFile(
      resolveSafeSubpath(options.songDir, "build/CREDITS.md"),
      creditsMarkdown,
    );
    for (const vb of report.voicebankDisclosures) {
      const safeAssetId = vb.assetId.replace(/[^A-Za-z0-9._-]+/g, "_");
      await atomicWriteFile(
        resolveSafeSubpath(options.songDir, `LICENSES/voicebank-${safeAssetId}-terms.md`),
        vb.readableSnapshotMarkdown,
      );
    }

    return { lock, scannedSamples, unregistered, report, creditsMarkdown };
  });

  app.post("/api/demo/synthesize-release", async () => {
    const ompPath = resolveSafeSubpath(options.songDir, "project.omp.json");
    const project = OmpProjectSchema.parse(JSON.parse(await readFile(ompPath, "utf-8")));
    const synth = synthesizeDemoReleaseFromProject(project);
    const relDir = resolveSafeSubpath(options.songDir, "release/v1.0");
    await atomicWriteFile(path.join(relDir, "master.wav"), synth.masterWav);
    for (const s of synth.stems) {
      await atomicWriteFile(path.join(relDir, "stems", s.fileName), s.wav);
    }
    return { ok: true, stemCount: synth.stems.length };
  });

  app.post("/api/qc/run", async (req) => {
    const body = (req.body as { targetProfile?: FullAudioQcReport["targetProfile"] } | undefined) ?? {};
    const releaseDir = resolveSafeSubpath(options.songDir, "release/v1.0");
    const opusPath = resolveSafeSubpath(options.songDir, "build/showcase-dist/audio/master-preview.opus");
    await mkdir(path.dirname(opusPath), { recursive: true });

    const qcReport = await runReleaseQualityControl({
      workspaceRoot: options.workspaceRoot,
      releaseDir,
      opusOutputPath: opusPath,
      targetProfile: body.targetProfile,
    });

    await atomicWriteFile(
      resolveSafeSubpath(options.songDir, "build/qc-report.json"),
      JSON.stringify(qcReport, null, 2),
    );

    return { qcReport };
  });

  app.post("/api/repro/null-test", async (req) => {
    const body = (req.body as { thresholdDb?: number } | undefined) ?? {};
    const thresholdDb = body.thresholdDb ?? -60;

    const masterPath = resolveSafeSubpath(options.songDir, "release/v1.0/master.wav");
    const rerenderPath = resolveSafeSubpath(options.songDir, "build/rerender-master.wav");
    const masterBytes = new Uint8Array(await readFile(masterPath));
    const ardourBinary = await detectArdourBinary();

    // Generate helper Lua script if Ardour session directory exists
    const ardourDir = resolveSafeSubpath(options.songDir, "daw/ardour-session");
    if (await fileExists(ardourDir)) {
      const luaScript = generateArdourHeadlessLuaScript("../../build/rerender-master.wav");
      await atomicWriteFile(path.join(ardourDir, "headless-rerender.lua"), luaScript);
    }

    let candidateBytes: Uint8Array;
    let comparisonMode: "rerendered-master-vs-master" | "summed-stems-vs-master" =
      "rerendered-master-vs-master";

    if (await fileExists(rerenderPath)) {
      candidateBytes = new Uint8Array(await readFile(rerenderPath));
    } else {
      comparisonMode = "summed-stems-vs-master";
      const stemsDir = resolveSafeSubpath(options.songDir, "release/v1.0/stems");
      const stemEntries = (await readdir(stemsDir)).filter((f) => f.toLowerCase().endsWith(".wav")).sort();
      const masterInfo = parseWavBuffer(masterBytes);
      const sumL = new Float32Array(masterInfo.frameCount);
      const sumR = new Float32Array(masterInfo.frameCount);

      for (const sf of stemEntries) {
        const sb = new Uint8Array(await readFile(path.join(stemsDir, sf)));
        const dv = new DataView(sb.buffer, sb.byteOffset, sb.byteLength);
        // Standard 44-byte 16-bit stereo header fast-path or mono fallback
        const parsed = parseWavBuffer(sb);
        if (parsed.bitsPerSample === 16 && parsed.numChannels === 2 && sb.byteLength >= 44 + parsed.frameCount * 4) {
          const dataOffset = sb.byteLength - parsed.frameCount * 4;
          for (let i = 0; i < Math.min(masterInfo.frameCount, parsed.frameCount); i++) {
            sumL[i]! += dv.getInt16(dataOffset + i * 4, true) / 32767;
            sumR[i]! += dv.getInt16(dataOffset + i * 4 + 2, true) / 32767;
          }
        } else {
          for (let i = 0; i < Math.min(masterInfo.frameCount, parsed.frameCount); i++) {
            sumL[i]! += parsed.monoSumSamples[i]!;
            sumR[i]! += parsed.monoSumSamples[i]!;
          }
        }
      }
      candidateBytes = encodeStereo16BitWav(sumL, sumR, masterInfo.sampleRate);
    }

    const result = runPhaseInversionNullTest(masterBytes, candidateBytes, {
      thresholdDb,
      comparisonMode,
      ardourBinary,
    });

    await atomicWriteFile(
      resolveSafeSubpath(options.songDir, "build/null-test-report.json"),
      JSON.stringify(result, null, 2),
    );

    return result;
  });

  app.post("/api/showcase/build", async (req) => {
    const body = (req.body as { storageBaseUrl?: string } | undefined) ?? {};
    const ompPath = resolveSafeSubpath(options.songDir, "project.omp.json");
    const lockPath = resolveSafeSubpath(options.songDir, "assets.lock.json");
    const project = OmpProjectSchema.parse(JSON.parse(await readFile(ompPath, "utf-8")));
    const lock = AssetsLockSchema.parse(JSON.parse(await readFile(lockPath, "utf-8")));

    const { unregistered } = await collectAllUnregisteredAudioSources(options.songDir, lock);

    const bomReport = evaluateBomAndBadges(project, lock, unregistered);
    const creditsMarkdown = generateCreditsMarkdown(project, lock, bomReport);

    const releaseDir = resolveSafeSubpath(options.songDir, "release/v1.0");
    const distDir = resolveSafeSubpath(options.songDir, "build/showcase-dist");
    const audioDir = path.join(distDir, "audio");
    const downloadsDir = path.join(distDir, "downloads");
    await mkdir(audioDir, { recursive: true });
    await mkdir(downloadsDir, { recursive: true });

    const opusPath = path.join(audioDir, "master-preview.opus");
    const qcReport = await runReleaseQualityControl({
      workspaceRoot: options.workspaceRoot,
      releaseDir,
      opusOutputPath: opusPath,
    });

    let masterPreviewFile = "audio/master-preview.opus";
    if (!qcReport.opusPreview.generated) {
      await copyFile(path.join(releaseDir, "master.wav"), path.join(audioDir, "master-preview.wav"));
      masterPreviewFile = "audio/master-preview.wav";
    }

    const openStemFiles: Array<{ fileName: string; data: Uint8Array }> = [];
    const stemPreviewTracks: ShowcaseStemTrackInput[] = [];
    const stemsOutDir = path.join(audioDir, "stems");
    await mkdir(stemsOutDir, { recursive: true });
    const ffmpeg = await detectFfmpeg(options.workspaceRoot);

    for (const stem of lock.stems) {
      if (!stem.publishAsOpenStem) continue;
      const stemPath = resolveSafeSubpath(options.songDir, `release/v1.0/stems/${stem.fileName}`);
      if (await fileExists(stemPath)) {
        const rawBytes = new Uint8Array(await readFile(stemPath));
        openStemFiles.push({
          fileName: stem.fileName,
          data: rawBytes,
        });
        const wavParsed = parseWavBuffer(rawBytes);
        const stemSlug = stem.fileName.replace(/\.wav$/i, "");
        let stemAudioRel = `audio/stems/${stemSlug}.opus`;
        let stemTp: number | null = null;
        let stemPreSkip: number | null = null;

        if (ffmpeg.available && ffmpeg.binaryPath) {
          const outOpus = path.join(stemsOutDir, `${stemSlug}.opus`);
          await transcodeToOpusPreview(ffmpeg.binaryPath, stemPath, outOpus);
          const opusHead = parseOggOpusHeader(new Uint8Array(await readFile(outOpus)));
          stemPreSkip = opusHead?.preSkipSamples ?? null;
          const ebu = await measureEbur128WithFfmpeg(ffmpeg.binaryPath, outOpus);
          stemTp = ebu.truePeakDbtp;
        } else {
          const outWav = path.join(stemsOutDir, `${stemSlug}.wav`);
          await copyFile(stemPath, outWav);
          stemAudioRel = `audio/stems/${stemSlug}.wav`;
        }

        stemPreviewTracks.push({
          id: stem.id,
          label: stem.fileName,
          layerRole: stem.layerRole,
          audioFile: stemAudioRel,
          waveformPeaks: wavParsed.waveformPeaks,
          truePeakDbtp: stemTp,
          preSkipSamples: stemPreSkip,
        });
      }
    }

    const masterRawBytes = new Uint8Array(await readFile(path.join(releaseDir, "master.wav")));
    const masterDualHash = computeAudioDualHashes(masterRawBytes);
    const reproducibleSourceFiles = await collectReproducibleSourceFiles(options.songDir, lock);
    const customLicenseTexts = await readCustomLicenseTexts(options.songDir);
    const qcReportJson = JSON.stringify(qcReport, null, 2);

    await atomicWriteFile(resolveSafeSubpath(options.songDir, "build/qc-report.json"), qcReportJson);
    await atomicWriteFile(
      resolveSafeSubpath(options.songDir, "build/bom-report.json"),
      JSON.stringify(bomReport, null, 2),
    );
    await atomicWriteFile(resolveSafeSubpath(options.songDir, "build/CREDITS.md"), creditsMarkdown);

    const built = await compileSingleTrackShowcase({
      project,
      lock,
      bomReport,
      qcSummary: {
        passed: qcReport.passed,
        integratedLufs: qcReport.masterInfo.integratedLufs,
        maxMomentaryLufs: qcReport.masterInfo.maxMomentaryLufs,
        maxShortTermLufs: qcReport.masterInfo.maxShortTermLufs,
        lraLu: qcReport.masterInfo.lraLu,
        plrLu: qcReport.masterInfo.plrLu,
        monoPhaseCorrelation: qcReport.masterInfo.monoPhaseCorrelation,
        masterTruePeakDbtp: qcReport.masterInfo.truePeakDbtp,
        previewTruePeakDbtp: qcReport.opusPreview.truePeakDbtp,
        stemAlignmentOffsetSamples: qcReport.stemsCheck.alignmentOffsetSamples,
        stemFrameCountConsistent: qcReport.stemsCheck.frameCountConsistent,
        warnings: qcReport.warnings,
      },
      qcReportJson,
      creditsMarkdown,
      customLicenseTexts,
      masterPreviewAudioFile: masterPreviewFile,
      masterAudioBytes: { fileName: "master.wav", data: masterRawBytes },
      masterPcmSha256: masterDualHash.pcmSha256,
      waveformPeaks: qcReport.waveformPeaks,
      stemPreviewTracks,
      openStemFiles,
      reproducibleSourceFiles,
      storageBaseUrl: body.storageBaseUrl,
    });

    for (const [safeSpdx, licenseContent] of Object.entries(built.reuseLicenseFiles)) {
      await atomicWriteFile(
        resolveSafeSubpath(options.songDir, `LICENSES/${safeSpdx}.txt`),
        licenseContent,
      );
    }
    for (const [snapFile, snapMd] of Object.entries(built.voicebankSnapshotFiles)) {
      await atomicWriteFile(
        resolveSafeSubpath(options.songDir, `LICENSES/${snapFile}`),
        snapMd,
      );
    }

    const currentTrackSummary: AlbumTrackSummary = {
      id: project.id,
      title: project.title,
      artist: project.artist,
      bpm: project.bpm,
      genreTags: project.genreTags,
      opennessBadge: bomReport.opennessBadge,
      theoryAnnotatedBadge: bomReport.theoryAnnotatedBadge,
      requiresShareAlikeTag: bomReport.requiresShareAlikeTag,
      masterLicense: lock.chosenProjectLicenses.master,
      trackHref: "index.html",
    };
    const albumTracks = await discoverAlbumTracks(options, currentTrackSummary);

    const albumHtml = compileAlbumShowcaseIndex({
      albumTitle: `${project.artist} · 开源音乐作品集`,
      tracks: albumTracks,
    });

    await atomicWriteFile(path.join(distDir, "index.html"), built.indexHtml);
    await atomicWriteFile(path.join(distDir, "album.html"), albumHtml);
    await atomicWriteFile(path.join(distDir, "showcase-data.json"), built.showcaseDataJson);
    await atomicWriteFile(
      path.join(downloadsDir, `${project.id}-master-pack.zip`),
      built.masterPackageZipBytes,
    );
    await atomicWriteFile(
      path.join(downloadsDir, `${project.id}-open-pack.zip`),
      built.openPackageZipBytes,
    );
    if (built.reproducibleSourceZipBytes) {
      await atomicWriteFile(
        path.join(downloadsDir, `${project.id}-reproducible-source.zip`),
        built.reproducibleSourceZipBytes,
      );
    }

    return {
      ok: true,
      showcaseUrl: "/showcase/index.html",
      albumUrl: "/showcase/album.html",
      opennessBadge: bomReport.opennessBadge,
      qcPassed: qcReport.passed,
      opusStemCount: stemPreviewTracks.length,
      albumTrackCount: albumTracks.length,
      reproducibleZipGenerated: Boolean(built.reproducibleSourceZipBytes),
      zipSizeBytes: built.openPackageZipBytes.byteLength,
    };
  });

  // ==================== LOCAL CLI AI MUSIC AGENT (ANTIGRAVITY `agy` / `claude`) ====================
  app.get("/api/agent/cli/status", async () => {
    const providers = await detectLocalCliAgents();
    const defaultProvider =
      providers.find((p) => p.provider === "agy" && p.installed)?.provider ??
      providers.find((p) => p.installed)?.provider ??
      null;
    return {
      ok: true,
      providers,
      defaultProvider,
    };
  });

  app.post("/api/agent/cli", async (req, reply) => {
    const body = (req.body as {
      prompt?: string;
      activeSectionId?: string;
      provider?: CliAgentProvider;
      model?: string;
      seed?: number;
      project?: unknown;
    } | undefined) ?? {};

    const userPrompt = (body.prompt ?? "").trim();
    if (!userPrompt) {
      return reply.code(400).send({ ok: false, errorCode: "invalid-request", message: "请输入作曲指令。" });
    }

    const provider: CliAgentProvider = body.provider === "claude" ? "claude" : "agy";
    const ompPath = resolveSafeSubpath(options.songDir, "project.omp.json");
    const project = body.project
      ? OmpProjectSchema.parse(body.project)
      : OmpProjectSchema.parse(JSON.parse(await readFile(ompPath, "utf-8")));
    const activeSectionId = body.activeSectionId || project.sections[0]!.id;

    const fullPrompt = buildMusicDirectorCliPrompt(project, activeSectionId, userPrompt);
    const runner: CliAgentRunner = options.cliAgentRunner ?? invokeLocalCliAgent;
    const cliResult = await runner({
      provider,
      prompt: fullPrompt,
      model: body.model,
    });

    if (!cliResult.ok) {
      return reply.code(200).send(cliResult);
    }

    const actionResult = applyLlmMusicDirectorPlan(
      project,
      activeSectionId,
      cliResult.plan,
      typeof body.seed === "number" ? body.seed : 1,
    );

    return {
      ok: true,
      provider: cliResult.provider,
      durationMs: cliResult.durationMs,
      plan: cliResult.plan,
      result: actionResult,
    };
  });

  const assetLibraryDbPath =
    options.assetLibraryDbPath ?? path.join(options.songDir, "build", "asset-library.sqlite");
  const assetLibrary = await LocalAssetLibraryStore.open(assetLibraryDbPath);
  app.addHook("onClose", async () => {
    assetLibrary.close();
  });

  // ==================== PHASE 3: GLOBAL LOCAL ASSET LIBRARY (SQLite) & FREESOUND OAUTH2 ====================
  app.get("/api/library/assets", async (req) => {
    const q = (req.query as Record<string, string | undefined>) ?? {};
    const assets = assetLibrary.searchAssets({
      query: q["q"],
      licenseCategory: q["category"] as LicenseCategory | undefined,
      spdx: q["spdx"],
      tag: q["tag"],
      limit: q["limit"] ? Number(q["limit"]) : 60,
    });
    return {
      ok: true,
      assets,
      stats: assetLibrary.getStats(),
    };
  });

  app.post("/api/library/scan", async (req) => {
    const body = (req.body as { projectRef?: string } | undefined) ?? {};
    const assetsDir = resolveSafeSubpath(options.songDir, "assets");
    const lockPath = resolveSafeSubpath(options.songDir, "assets.lock.json");
    const result = await assetLibrary.indexLocalDirectory(assetsDir, {
      projectRef: body.projectRef ?? path.basename(options.songDir),
      lockFilePath: lockPath,
    });
    return {
      ok: true,
      scannedCount: result.scannedCount,
      indexedAssets: result.indexedAssets,
      stats: assetLibrary.getStats(),
    };
  });

  app.get("/api/library/freesound/status", async () => {
    const clientId = process.env["FREESOUND_CLIENT_ID"]?.trim() || "";
    const hasOAuthToken = Boolean(process.env["FREESOUND_ACCESS_TOKEN"]?.trim());
    const hasApiKey = Boolean(process.env["FREESOUND_API_KEY"]?.trim());
    return {
      ok: true,
      configuredForSearch: hasOAuthToken || hasApiKey,
      configuredForOriginalDownload: hasOAuthToken,
      authorizeUrl: clientId
        ? buildFreesoundOAuth2AuthorizeUrl({ clientId, state: "omp-local" })
        : null,
      policyNote: "仅放行 CC0-1.0 与 CC-BY (3.0/4.0) 采样；自动拦截 CC-BY-NC / Sampling+。",
    };
  });

  app.post("/api/library/freesound/search", async (req, reply) => {
    const body = (req.body as { query?: string; apiToken?: string; pageSize?: number } | undefined) ?? {};
    const query = (body.query ?? "").trim();
    if (!query) {
      return reply.code(400).send({ ok: false, error: "MISSING_QUERY", message: "请输入检索关键词。" });
    }
    const tokenValue =
      body.apiToken?.trim() ||
      process.env["FREESOUND_ACCESS_TOKEN"]?.trim() ||
      process.env["FREESOUND_API_KEY"]?.trim() ||
      "";
    if (!tokenValue) {
      return reply.code(400).send({
        ok: false,
        error: "FREESOUND_TOKEN_NOT_CONFIGURED",
        message: "尚未配置 FREESOUND_ACCESS_TOKEN 或 FREESOUND_API_KEY。",
      });
    }
    const isOAuthBearer = Boolean(
      body.apiToken?.trim() ? false : process.env["FREESOUND_ACCESS_TOKEN"]?.trim(),
    );
    const result = await searchFreesoundSafeSamples({
      query,
      apiToken: tokenValue,
      isOAuthBearer,
      pageSize: body.pageSize,
      fetchImpl: options.freesoundFetchImpl,
    });
    return { ok: true, ...result };
  });

  app.post("/api/library/freesound/download", async (req, reply) => {
    const body = (req.body as { soundId?: number; oauthAccessToken?: string } | undefined) ?? {};
    const soundId = Number(body.soundId);
    if (!Number.isInteger(soundId) || soundId <= 0) {
      return reply.code(400).send({ ok: false, error: "INVALID_SOUND_ID", message: "请提供合法的 Freesound soundId。" });
    }
    const oauthToken =
      body.oauthAccessToken?.trim() || process.env["FREESOUND_ACCESS_TOKEN"]?.trim() || "";
    if (!oauthToken) {
      return reply.code(400).send({
        ok: false,
        error: "FREESOUND_OAUTH_TOKEN_REQUIRED",
        message: "下载 Freesound 原文件需要 OAuth2 Bearer Token（请配置 FREESOUND_ACCESS_TOKEN）。",
      });
    }
    try {
      const cacheDir = resolveSafeSubpath(options.songDir, "assets/freesound-cache");
      const downloaded = await downloadFreesoundOriginalAsset({
        soundId,
        oauthAccessToken: oauthToken,
        cacheDir,
        libraryStore: assetLibrary,
        projectRef: path.basename(options.songDir),
        fetchImpl: options.freesoundFetchImpl,
      });
      return {
        ok: true,
        record: downloaded.record,
        stats: assetLibrary.getStats(),
      };
    } catch (err) {
      const msg = (err as Error).message;
      const isRejected = msg.includes("FREESOUND_LICENSE_REJECTED");
      return reply.code(isRejected ? 403 : 502).send({
        ok: false,
        error: isRejected ? "FREESOUND_LICENSE_REJECTED" : "FREESOUND_DOWNLOAD_ERROR",
        message: msg,
      });
    }
  });

  // ==================== PHASE 3: ANTI-PARROTING THEORY CO-PILOT ====================
  app.post("/api/theory/explain", async (req) => {
    const body = (req.body as { question?: string; sectionId?: string; project?: unknown } | undefined) ?? {};
    const ompPath = resolveSafeSubpath(options.songDir, "project.omp.json");
    const project = body.project
      ? OmpProjectSchema.parse(body.project)
      : OmpProjectSchema.parse(JSON.parse(await readFile(ompPath, "utf-8")));
    const explanation = explainProjectMusicTheoryPlain(
      project,
      body.question ?? "",
      body.sectionId,
    );
    return { ok: true, explanation };
  });

  return { app, sessionToken };
}
