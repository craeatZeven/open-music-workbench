import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, realpath, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  OPEN_PLUGIN_CATALOG,
  planGenreFxChain,
  type AllGenreId,
  type LayerRole,
  generateOrchestralExpressionForLayer,
  getAllSectionTickBounds,
  parseReaperBridgeStateToProject,
  reharmonizeSectionForMelody,
  type OmpProject,
  type ReaperBridgeProjectSnapshot,
  type ReaperBridgeTrackSnapshot,
  type ReharmonizeStyle,
} from "@omp/core";
import { resolveDefaultSoundbanksDir, scanLocalSoundbanks } from "./soundbank-manager.js";

export function resolveDefaultReaperBridgeDir(): string {
  if (process.env.OMP_REAPER_BRIDGE_DIR) return path.resolve(process.env.OMP_REAPER_BRIDGE_DIR);
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA || path.join(homedir(), "AppData", "Local");
    const publicDir = process.env.PUBLIC;
    const base = /^[\x20-\x7e]+$/.test(local) || !publicDir || !/^[\x20-\x7e]+$/.test(publicDir)
      ? local : publicDir;
    return path.resolve(base, "OpenMusicWorkbench", "reaper-bridge");
  }
  return path.resolve(homedir(), ".local", "share", "open-music-workbench", "reaper-bridge");
}

type BridgeErrorCode = "REAPER_OFFLINE" | "REAPER_CONFLICT" | "SECTION_NOT_FOUND";

export class ReaperBridgeError extends Error {
  constructor(
    readonly code: BridgeErrorCode,
    message: string,
    readonly details?: { reaperModified?: boolean },
  ) {
    super(message);
  }
}

export type BridgeTrack = ReaperBridgeTrackSnapshot & {
  trackGuid?: string;
  audioOnly?: boolean;
  roleExplicit?: boolean;
};

export type BridgeSnapshot = Omit<ReaperBridgeProjectSnapshot, "tracks"> & {
  projectToken: string;
  tracks: readonly BridgeTrack[];
};

interface ReaperStatus {
  bridgeDir: string;
  connected: boolean;
  trackCount?: number;
}

function isTransient(error: unknown) {
  return ["EBUSY", "EPERM", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "");
}

async function retryFile<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= 3 || !isTransient(error)) throw error;
      await delay(15 * (attempt + 1));
    }
  }
}

export class WorkbenchReaperClient {
  readonly bridgeDir: string;

  constructor(private readonly options: { bridgeDir?: string; heartbeatMs?: number; makeId?: () => string } = {}) {
    this.bridgeDir = options.bridgeDir ? path.resolve(options.bridgeDir) : resolveDefaultReaperBridgeDir();
  }

  async getStatus(): Promise<ReaperStatus> {
    const statusFile = path.join(this.bridgeDir, "status.json");
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const raw = await retryFile(() => readFile(statusFile, "utf8"));
        const status = JSON.parse(raw);
        const ageMs = Date.now() - status.timestampMs;
        return {
          ...status, ageMs, bridgeDir: this.bridgeDir,
          connected: status.alive === true && typeof status.timestampMs === "number"
            && Number.isFinite(ageMs) && ageMs >= -1000 && ageMs <= (this.options.heartbeatMs ?? 5000),
        };
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (attempt === 0 && (code === "ENOENT" || isTransient(error))) {
          await delay(25);
          continue;
        }
        return { connected: false, bridgeDir: this.bridgeDir };
      }
    }
    return { connected: false, bridgeDir: this.bridgeDir };
  }

  async sendCommand<T = unknown>(command: string, params: object = {}, timeoutMs = 8000): Promise<T> {
    const id = (this.options.makeId ?? randomUUID)();
    if (!/^[a-zA-Z0-9_-]{4,64}$/.test(id)) throw new Error("Invalid IPC request ID");

    const requests = path.join(this.bridgeDir, "requests");
    const responses = path.join(this.bridgeDir, "responses");
    await Promise.all([requests, responses].map((dir) => retryFile(() => mkdir(dir, { recursive: true }))));
    const temporary = path.join(requests, id + ".tmp");
    const request = path.join(requests, id + ".json");
    const response = path.join(responses, id + ".json");
    const expiresAtMs = Date.now() + Math.max(timeoutMs, 1000) + 2000;

    const reservation = await retryFile(() => open(temporary, "wx"));
    let published = false;
    try {
      try {
        await reservation.writeFile(JSON.stringify({ id, command, params, expiresAtMs }));
      } finally {
        await reservation.close();
      }
      await retryFile(() => rename(temporary, request));
      published = true;
      const deadline = Date.now() + timeoutMs;
      do {
        let contents: string | undefined;
        try {
          contents = await retryFile(() => readFile(response, "utf8"));
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT" && !isTransient(error)) throw error;
        }
        if (contents !== undefined) {
          const result = JSON.parse(contents);
          if (result.ok !== true) {
            const message = String(result.error ?? "Reaper command failed");
            if (/Active (?:Reaper|REAPER) project changed|Target track disappeared before sync/.test(message)) {
              throw new ReaperBridgeError("REAPER_CONFLICT", message);
            }
            throw new Error(message);
          }
          return result.data as T;
        }
        await delay(Math.min(25, Math.max(0, deadline - Date.now())));
      } while (Date.now() < deadline);
      throw new Error("Reaper command timed out: " + command);
    } finally {
      const files = published ? [request, response] : [temporary];
      await Promise.allSettled(files.map((file) => retryFile(() => rm(file, { force: true }))));
    }
  }
}

type ReaperClient = Pick<WorkbenchReaperClient, "getStatus" | "sendCommand">;

async function requireOnline(client: ReaperClient) {
  const status = await client.getStatus();
  if (!status.connected) throw new ReaperBridgeError("REAPER_OFFLINE", "Reaper bridge is offline");
  return status;
}

export async function sendOnlineReaperCommand(client: ReaperClient, command: string, params: object) {
  await requireOnline(client);
  return client.sendCommand(command, params);
}

export function computeMelodySignature(project: OmpProject): string {
  return JSON.stringify(project.layers.filter(({ role }) => role === "melody").map(({ id, notes }) => ({
    id,
    notes: notes.map(({ startTick, durationTicks, midi, velocity, lyric }) =>
      JSON.stringify([startTick, durationTicks, midi, velocity, lyric])).sort(),
  })).sort((a, b) => a.id.localeCompare(b.id)));
}

function computeTrackNotesSignature(track?: BridgeTrack): string {
  if (!track) return "";
  return JSON.stringify(
    track.notes.map(({ startTick, durationTicks, midi, velocity, lyric }) =>
      [startTick, durationTicks, midi, velocity, lyric ?? ""].join(":"),
    ).sort(),
  );
}

export async function pushProjectToReaper(
  client: ReaperClient,
  project: OmpProject,
  options: { mode?: "append" | "overwrite" } = {},
) {
  const status = await requireOnline(client);
  const bounds = getAllSectionTickBounds(project);
  const fullLayout = {
    title: project.title,
    bpm: project.bpm,
    timeSignature: project.sections[0]?.timeSignature,
    meters: bounds.map(({ section, startTick }) => ({ startTick, timeSignature: section.timeSignature })),
    markers: bounds.map(({ section, startTick, endTick }) => ({
      sectionId: section.id, name: section.name, kind: section.kind, startTick, endTick,
    })),
  };

  let resolvedMode: "initial" | "append" | "overwrite";
  let appendTracks: boolean;
  let expectedProject: string | undefined;
  let layout: Record<string, unknown> = {};

  if (options.mode === "overwrite") {
    resolvedMode = "overwrite";
    appendTracks = false;
    layout = fullLayout;
  } else if ((status.trackCount ?? 0) === 0) {
    // Verify live emptiness against the real project snapshot so a stale heartbeat never alters a nonempty project.
    const live = await client.sendCommand<BridgeSnapshot>("read_midi");
    appendTracks = true;
    expectedProject = live.projectToken;
    if (live.tracks.length === 0) {
      resolvedMode = "initial";
      layout = fullLayout;
    } else {
      resolvedMode = "append";
    }
  } else {
    resolvedMode = "append";
    appendTracks = true;
  }

  const tracks = project.layers.map((layer) => ({
    ...layer,
    ccEvents: generateOrchestralExpressionForLayer(layer, project.ppq).ccEvents,
  }));
  const sync = await client.sendCommand("sync_tracks", {
    ...layout,
    tracks,
    appendTracks,
    ...(expectedProject ? { expectedProject } : {}),
    preserveExistingFx: true,
    endTick: bounds.at(-1)?.endTick,
  });
  return { mode: resolvedMode, sync };
}

export async function pullProjectFromReaper(
  client: ReaperClient,
  options: { baseProject?: OmpProject } = {},
) {
  await requireOnline(client);
  const snapshot = await client.sendCommand<BridgeSnapshot>("read_midi");
  const parsed = parseReaperBridgeStateToProject(snapshot, options.baseProject);
  const project: OmpProject = options.baseProject
    ? {
        ...parsed,
        // Keep the stable workbench project ID instead of overwriting it with the .rpp basename or "reaper-project".
        id: options.baseProject.id,
        ...(options.baseProject.audioTracks ? { audioTracks: options.baseProject.audioTracks } : {}),
      }
    : parsed;
  const musicalTracks = snapshot.tracks.filter(
    (track) => !((track.role as string | undefined) === "fx-bus" && track.notes.length === 0),
  );
  const capturedTracks = new Map(musicalTracks.map((track, index) => [project.layers[index]!.id, track]));
  const { id, title, bpm, sections, chords, layers } = project;
  const summary = {
    id, title, bpm, sections, chords, trackCount: layers.length,
    noteCount: layers.reduce((total, layer) => total + layer.notes.length, 0),
    lyricCount: layers.reduce((total, layer) => total + layer.notes.filter((note) => note.lyric).length, 0),
  };
  return { project, snapshot, capturedTracks, summary };
}

export async function reharmonizeReaperProjectLocked(
  client: ReaperClient,
  options: { sectionId?: string; sectionIds?: readonly string[]; style?: ReharmonizeStyle; baseProject?: OmpProject } = {},
) {
  const source = await pullProjectFromReaper(client, { baseProject: options.baseProject });
  const { snapshot, capturedTracks } = source;
  const signature = computeMelodySignature(source.project);
  const selectedIds = new Set(options.sectionIds);
  if (options.sectionId !== undefined) selectedIds.add(options.sectionId);
  const sections = selectedIds.size
    ? source.project.sections.filter(({ id }) => selectedIds.has(id))
    : source.project.sections;
  if (!sections.length || (selectedIds.size && sections.length !== selectedIds.size)) {
    throw new ReaperBridgeError("SECTION_NOT_FOUND", "Section not found");
  }

  if (selectedIds.size && snapshot.markers?.length) {
    const [num, den] = source.project.sections[0]?.timeSignature ?? [4, 4];
    const barTicks = source.project.ppq * num * 4 / den;
    const offGrid = snapshot.markers.some((m) => {
      const s = m.startTick ?? m.tick;
      const e = m.endTick;
      const badStart = typeof s === "number" && Number.isFinite(s) && Math.abs(s - Math.round(s / barTicks) * barTicks) > 1;
      const badEnd = typeof e === "number" && Number.isFinite(e) && Math.abs(e - Math.round(e / barTicks) * barTicks) > 1;
      return badStart || badEnd;
    });
    if (offGrid) {
      throw new ReaperBridgeError(
        "REAPER_CONFLICT",
        "检测到 REAPER 工程存在混合拍号区段偏移：为防止误删相邻段音符，请改用「全曲」重配。",
      );
    }
  }

  const style = options.style ?? "bright-pop";
  let project = source.project;
  let avoidBefore = 0;
  let avoidAfter = 0;
  const chordsSummary: string[] = [];
  for (const section of sections) {
    const result = reharmonizeSectionForMelody(project, section.id, style);
    project = result.project;
    avoidBefore += result.avoidBefore;
    avoidAfter += result.avoidAfter;
    chordsSummary.push(...result.chordsSummary);
  }

  const sectionBounds = getAllSectionTickBounds(project);
  const replaceRanges = sectionBounds
    .filter(({ section }) => selectedIds.has(section.id))
    .map(({ startTick, endTick }) => ({ startTick, endTick }));

  function verifyMelody(live: typeof source, message: string, reaperModified = false) {
    if (!snapshot.projectToken || live.snapshot.projectToken !== snapshot.projectToken
      || computeMelodySignature(live.project) !== signature) {
      throw new ReaperBridgeError("REAPER_CONFLICT", message, reaperModified ? { reaperModified: true } : undefined);
    }
  }

  verifyMelody({ ...source, project }, "Locked melody changed during reharmonization");
  const latest = await pullProjectFromReaper(client, { baseProject: options.baseProject });
  verifyMelody(latest, "Live project or melody changed before sync");

  const onlyRoles = ["bass", "harmony"];
  const skippedUntagged: string[] = [];
  const protectedIds = new Set<string>();
  const tracks = project.layers.filter((layer) => onlyRoles.includes(layer.role)).flatMap((layer) => {
    const prior = capturedTracks.get(layer.id);
    const current = latest.capturedTracks.get(layer.id);
    if ((prior && prior.roleExplicit !== true) || (current && current.roleExplicit !== true)) {
      protectedIds.add(layer.id);
      skippedUntagged.push((current ?? prior)?.name || layer.id);
      return [];
    }
    if (prior?.audioOnly || current?.audioOnly) {
      protectedIds.add(layer.id);
      return [];
    }
    if (
      prior?.trackGuid !== current?.trackGuid
      || prior?.role !== current?.role
      || computeTrackNotesSignature(prior) !== computeTrackNotesSignature(current)
    ) {
      throw new ReaperBridgeError("REAPER_CONFLICT", "Live accompaniment tracks changed before sync");
    }
    const raw = new Map(current?.notes.map((note) => [note.id, note]));
    return [{
      ...layer,
      notes: layer.notes.map((note) => ({ ...note, channel: raw.get(note.id)?.channel })),
      trackGuid: current?.trackGuid,
      ...(replaceRanges.length ? { replaceRanges } : {}),
      ...(replaceRanges.length === 1 ? { replaceRange: replaceRanges[0] } : {}),
      ccEvents: current?.ccEvents ?? generateOrchestralExpressionForLayer(layer, project.ppq).ccEvents,
    }];
  });
  const originalLayers = new Map(source.project.layers.map((layer) => [layer.id, layer]));
  project = {
    ...project,
    layers: project.layers.map((layer) => protectedIds.has(layer.id) ? originalLayers.get(layer.id)! : layer),
  };
  const reaperSynced = tracks.length > 0;
  const sync = reaperSynced ? await client.sendCommand("sync_tracks", {
    tracks, onlyRoles, exactTracks: true, expectedProject: snapshot.projectToken, preserveExistingFx: true,
    endTick: sectionBounds.at(-1)?.endTick,
  }) : { trackIds: [] };
  verifyMelody(
    await pullProjectFromReaper(client, { baseProject: options.baseProject }),
    "Live project or melody changed while syncing",
    reaperSynced,
  );
  return {
    project, style, sectionIds: sections.map(({ id }) => id), avoidBefore, avoidAfter,
    chordsSummary, melodyPreserved: true as const, skippedUntagged, sync, reaperSynced,
  };
}


export interface ReaperFxChainScanOptions {
  genre?: AllGenreId;
  roles?: readonly LayerRole[];
  soundbanksDir?: string;
  autoLoadSfz?: boolean;
  sfzOverrides?: Partial<Record<LayerRole, string>>;
}

export async function resolveValidatedSfzOverride(requested: string, soundbanksDir: string): Promise<string> {
  if (typeof requested !== "string" || requested.trim() === "") {
    throw new Error("SFZ override path must be a non-empty string");
  }
  if (/[\u0000-\u001f\u007f]/.test(requested)) {
    throw new Error("SFZ override path contains invalid control characters");
  }
  const normalized = requested.replace(/\\/g, "/");
  if (normalized.split("/").some((segment) => segment === "..")) {
    throw new Error("SFZ override path traversal is not allowed");
  }
  if (!/\.sfz$/i.test(normalized)) throw new Error("SFZ override path must end with .sfz");
  const root = path.resolve(soundbanksDir);
  const canonicalRoot = await realpath(root).catch(() => root);
  const candidate = path.isAbsolute(requested) ? path.resolve(requested) : path.resolve(root, requested);
  let real: string;
  try {
    real = await realpath(candidate);
  } catch {
    throw new Error("SFZ override path does not exist");
  }
  if (!/\.sfz$/i.test(real)) throw new Error("SFZ override path must end with .sfz");
  const relative = path.relative(canonicalRoot, real);
  if (relative === "" || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
    throw new Error("SFZ override path is outside the soundbanks directory");
  }
  if (!(await lstat(real)).isFile()) throw new Error("SFZ override path is not a file");
  return real;
}

async function resolveFxChainSfzOptions(options: ReaperFxChainScanOptions) {
  if (options.autoLoadSfz === false) return undefined;
  const soundbanksDir = path.resolve(options.soundbanksDir ?? resolveDefaultSoundbanksDir());
  const sfzOverrides: Partial<Record<LayerRole, string>> = {};
  for (const role of ["melody", "harmony", "bass", "drums"] as const) {
    const requested = options.sfzOverrides?.[role];
    if (requested !== undefined) sfzOverrides[role] = await resolveValidatedSfzOverride(requested, soundbanksDir);
  }
  const files = await scanLocalSoundbanks(soundbanksDir).catch(() => []);
  const availableSoundbanks = files.filter(({ format }) => format === "sfz").map(({ relativePath }) => relativePath);
  return {
    availableSoundbanks,
    soundbanksDir,
    ...(Object.keys(sfzOverrides).length ? { sfzOverrides } : {}),
  };
}

export async function scanReaperPlugins(
  client: ReaperClient,
  options?: ReaperFxChainScanOptions,
) {
  const { connected } = await client.getStatus();
  const scanResult = connected
    ? await client.sendCommand<{ plugins: string[]; projectToken?: string }>("scan_fx", {
      queries: OPEN_PLUGIN_CATALOG.flatMap(({ reaperMatchNames }) => reaperMatchNames),
    })
    : { plugins: [] as string[], projectToken: undefined };
  const installedPlugins = scanResult.plugins;
  const genre = options?.genre;
  const sfzOptions = genre ? await resolveFxChainSfzOptions(options ?? {}) : undefined;
  return {
    connected, installedPlugins, projectToken: scanResult.projectToken, catalog: OPEN_PLUGIN_CATALOG,
    ...(genre ? { plan: planGenreFxChain(genre, {
      roles: options?.roles,
      ...(connected ? { availablePlugins: installedPlugins } : {}),
      ...(sfzOptions ?? {}),
    }) } : {}),
  };
}

export async function applyGenreFxChainToReaper(
  client: ReaperClient,
  genre: AllGenreId,
  options?: {
    roles?: readonly LayerRole[];
    skipExisting?: boolean;
    includeReverbBus?: boolean;
    soundbanksDir?: string;
    autoLoadSfz?: boolean;
    sfzOverrides?: Partial<Record<LayerRole, string>>;
  },
) {
  const { connected, plan, projectToken } = await scanReaperPlugins(client, {
    genre,
    roles: options?.roles,
    soundbanksDir: options?.soundbanksDir,
    autoLoadSfz: options?.autoLoadSfz,
    sfzOverrides: options?.sfzOverrides,
  });
  if (!plan) throw new Error("Missing genre FX plan");
  if (!connected) return { destination: "offline-plan" as const, plan };
  const useBus = options?.includeReverbBus !== false;
  const autoLoadSfz = options?.autoLoadSfz !== false;
  const applied = await client.sendCommand("apply_fx_chain", {
    ...(projectToken ? { expectedProject: projectToken } : {}),
    tracks: plan.tracks.map(({ role, instrumentCandidates, fxChain, mixer, resolvedSfzPath }) => ({
      role, instrumentCandidates, mixer,
      ...(autoLoadSfz && resolvedSfzPath ? { sfzPath: resolvedSfzPath } : {}),
      ...(autoLoadSfz && options?.sfzOverrides?.[role] ? { forceReloadSfz: true } : {}),
      fxSlots: fxChain.filter(({ slot }) => !useBus || slot !== "reverb"),
    })),
    skipExisting: options?.skipExisting,
    ...(useBus ? { reverbBus: plan.reverbBus } : {}),
  }, 90_000);
  return { destination: "reaper" as const, plan, applied };
}

export const REAPER_PREVIEW_FILENAME = /^[A-Za-z0-9_-]{1,80}\.wav$/;

export async function renderReaperPreviewAudio(
  client: ReaperClient,
  options: {
    outputDir: string;
    fileName: string;
    bounds?: "project" | "time_selection" | "bars";
    startBar?: number;
    endBar?: number;
    sampleRate?: 44100 | 48000;
  },
) {
  const { fileName, bounds, startBar, endBar } = options;
  if (!REAPER_PREVIEW_FILENAME.test(fileName)) throw new Error("Invalid WAV filename");
  if (bounds === "bars" && (startBar === undefined || endBar === undefined
    || !Number.isInteger(startBar) || !Number.isInteger(endBar) || startBar < 1 || startBar > endBar)) {
    throw new Error("Invalid render bar range");
  }
  await requireOnline(client);
  const outputDir = path.resolve(options.outputDir);
  const outputPath = path.join(outputDir, fileName);
  await lstat(outputPath).then(() => { throw new Error("Render output already exists"); }, (error) => {
    if (error.code !== "ENOENT") throw error;
  });
  const rendered = await client.sendCommand<{
    outputPath: string; sizeBytes: number; sampleRate: number; channels: number; bounds: typeof bounds;
  }>("render_audio", { ...options, outputDir }, 300_000);
  // Lua joins the directory and filename with a forward slash on Windows.
  const luaOutput = outputDir + (outputDir.endsWith(path.sep) ? "" : "/") + fileName;
  if (rendered.outputPath !== outputPath && rendered.outputPath !== luaOutput) {
    throw new Error("Unexpected render output path");
  }
  const info = await lstat(outputPath);
  if (!info.isFile() || info.size <= 44 || info.size !== rendered.sizeBytes) {
    throw new Error("Invalid rendered WAV");
  }
  return { ...rendered, outputPath, fileName };
}
