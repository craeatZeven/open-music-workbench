import { copyFile, mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import YAML from "yaml";
import {
  AssetsLockSchema,
  HandoffStateSchema,
  OmpProjectSchema,
  analyzeProjectTheory,
  createDefaultOmpProject,
  evaluateBomAndBadges,
  exportProjectToMidi,
  generateCreditsMarkdown,
  type AssetsLock,
  type HandoffState,
  type OmpProject,
} from "@omp/core";
import { compileSingleTrackShowcase } from "@omp/showcase-builder";
import { detectFfmpeg, runReleaseQualityControl, type FullAudioQcReport } from "./ffmpeg-qc.js";
import {
  enforceLocalSandboxSecurity,
  generateSessionToken,
  resolveSafeSubpath,
} from "./security.js";
import {
  computeAudioDualHashes,
  sha256Hex,
  synthesizeDemoReleaseFromProject,
} from "./wav-utils.js";

export interface WorkbenchServerOptions {
  workspaceRoot: string;
  songDir: string;
  sessionToken?: string;
}

async function atomicWriteFile(targetPath: string, data: string | Uint8Array): Promise<void> {
  await mkdir(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmpPath, data);
  await rename(tmpPath, targetPath);
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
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

export async function createWorkbenchServer(
  options: WorkbenchServerOptions,
): Promise<{ app: FastifyInstance; sessionToken: string }> {
  const sessionToken = options.sessionToken ?? generateSessionToken();
  await initializeSongDirectoryIfNeeded(options.songDir);

  const app = Fastify({ logger: false });

  await app.register(cors, {
    origin: [/^http:\/\/127\.0\.0\.1(:\d+)?$/, /^http:\/\/localhost(:\d+)?$/],
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "X-OMP-Token"],
  });

  app.addHook("onRequest", async (req, reply) => {
    const ok = enforceLocalSandboxSecurity(req, reply, sessionToken);
    if (!ok) return reply;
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

  app.put("/api/project", async (req) => {
    const project = OmpProjectSchema.parse(req.body);
    const ompPath = resolveSafeSubpath(options.songDir, "project.omp.json");
    await atomicWriteFile(ompPath, JSON.stringify(project, null, 2));
    const theory = analyzeProjectTheory(project);
    return { project, theory };
  });

  app.post("/api/handoff/midi", async () => {
    const ompPath = resolveSafeSubpath(options.songDir, "project.omp.json");
    const handoffPath = resolveSafeSubpath(options.songDir, "handoff.json");
    const rawOmp = await readFile(ompPath, "utf-8");
    const project = OmpProjectSchema.parse(JSON.parse(rawOmp));
    const handoff = HandoffStateSchema.parse(JSON.parse(await readFile(handoffPath, "utf-8")));

    const nextRev = handoff.latestRevision + 1;
    const revRelDir = `handoff/v${nextRev}`;
    const midiRelPath = `${revRelDir}/arrangement.mid`;
    const mapRelPath = `${revRelDir}/note-uuid-map.json`;

    const { midiBytes, noteUuidMap } = exportProjectToMidi(project);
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
    return { handoff: updatedHandoff, midiRelativePath: midiRelPath, noteCount: noteUuidMap.length };
  });

  app.post("/api/handoff/unfreeze-branch", async () => {
    const handoffPath = resolveSafeSubpath(options.songDir, "handoff.json");
    const handoff = HandoffStateSchema.parse(JSON.parse(await readFile(handoffPath, "utf-8")));
    handoff.compositionFrozen = false;
    handoff.currentStage = "composition";
    await atomicWriteFile(handoffPath, JSON.stringify(handoff, null, 2));
    return { handoff };
  });

  app.get("/api/bom", async () => {
    const ompPath = resolveSafeSubpath(options.songDir, "project.omp.json");
    const lockPath = resolveSafeSubpath(options.songDir, "assets.lock.json");
    const extraCreditsPath = resolveSafeSubpath(options.songDir, "CREDITS.extra.md");

    const project = OmpProjectSchema.parse(JSON.parse(await readFile(ompPath, "utf-8")));
    const lock = AssetsLockSchema.parse(JSON.parse(await readFile(lockPath, "utf-8")));
    const scannedSamples = await scanSongSamples(options.songDir);
    const registeredPaths = new Set(lock.assets.map((a) => a.relativePath));
    const unregistered = scannedSamples
      .map((s) => s.relativePath)
      .filter((p) => !registeredPaths.has(p));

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

    return { lock, scannedSamples, unregistered, report, creditsMarkdown };
  });

  app.put("/api/bom", async (req) => {
    const lock = AssetsLockSchema.parse(req.body);
    const lockPath = resolveSafeSubpath(options.songDir, "assets.lock.json");
    await atomicWriteFile(lockPath, JSON.stringify(lock, null, 2));

    const ompPath = resolveSafeSubpath(options.songDir, "project.omp.json");
    const project = OmpProjectSchema.parse(JSON.parse(await readFile(ompPath, "utf-8")));
    const scannedSamples = await scanSongSamples(options.songDir);
    const registeredPaths = new Set(lock.assets.map((a) => a.relativePath));
    const unregistered = scannedSamples
      .map((s) => s.relativePath)
      .filter((p) => !registeredPaths.has(p));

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

  app.post("/api/showcase/build", async (req) => {
    const body = (req.body as { storageBaseUrl?: string } | undefined) ?? {};
    const ompPath = resolveSafeSubpath(options.songDir, "project.omp.json");
    const lockPath = resolveSafeSubpath(options.songDir, "assets.lock.json");
    const project = OmpProjectSchema.parse(JSON.parse(await readFile(ompPath, "utf-8")));
    const lock = AssetsLockSchema.parse(JSON.parse(await readFile(lockPath, "utf-8")));

    const scannedSamples = await scanSongSamples(options.songDir);
    const registeredPaths = new Set(lock.assets.map((a) => a.relativePath));
    const unregistered = scannedSamples
      .map((s) => s.relativePath)
      .filter((p) => !registeredPaths.has(p));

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
    for (const stem of lock.stems) {
      if (!stem.publishAsOpenStem) continue;
      const stemPath = resolveSafeSubpath(options.songDir, `release/v1.0/stems/${stem.fileName}`);
      if (await fileExists(stemPath)) {
        openStemFiles.push({
          fileName: stem.fileName,
          data: new Uint8Array(await readFile(stemPath)),
        });
      }
    }

    const built = await compileSingleTrackShowcase({
      project,
      lock,
      bomReport,
      qcSummary: {
        passed: qcReport.passed,
        integratedLufs: qcReport.masterInfo.integratedLufs,
        lraLu: qcReport.masterInfo.lraLu,
        masterTruePeakDbtp: qcReport.masterInfo.truePeakDbtp,
        previewTruePeakDbtp: qcReport.opusPreview.truePeakDbtp,
        stemAlignmentOffsetSamples: qcReport.stemsCheck.alignmentOffsetSamples,
        stemFrameCountConsistent: qcReport.stemsCheck.frameCountConsistent,
        warnings: qcReport.warnings,
      },
      creditsMarkdown,
      masterPreviewAudioFile: masterPreviewFile,
      waveformPeaks: qcReport.waveformPeaks,
      openStemFiles,
      storageBaseUrl: body.storageBaseUrl,
    });

    await atomicWriteFile(path.join(distDir, "index.html"), built.indexHtml);
    await atomicWriteFile(path.join(distDir, "showcase-data.json"), built.showcaseDataJson);
    await atomicWriteFile(
      path.join(downloadsDir, `${project.id}-open-pack.zip`),
      built.openPackageZipBytes,
    );

    return {
      ok: true,
      showcaseUrl: "/showcase/index.html",
      opennessBadge: bomReport.opennessBadge,
      qcPassed: qcReport.passed,
      zipSizeBytes: built.openPackageZipBytes.byteLength,
    };
  });

  return { app, sessionToken };
}
