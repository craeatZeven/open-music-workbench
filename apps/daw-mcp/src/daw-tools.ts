import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { lstat, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  OPEN_PLUGIN_CATALOG, planGenreFxChain, ALL_GENRE_MAP, OmpProjectSchema, analyzeReferenceMidi, composeFullSongByGenre, composeSongWithLyricsAndHook,
  exportProjectToDiffSingerDs, exportProjectToMidi, exportProjectToMusicXml, exportProjectToOpenUtauUstx,
  generateOrchestralExpressionForLayer, generateReaperRppFromProject, getAllSectionTickBounds,
  learnAndComposeOriginalFromReference, parseReaperBridgeStateToProject, reharmonizeSectionForMelody,
  type LayerRole, type OmpProject, type ReaperBridgeProjectSnapshot, type ReaperBridgeTrackSnapshot,
} from "@omp/core";
import { z } from "zod";
import { accompaniment, applyTechnique, audit, melodySignature, musicSummary, repairArrangement } from "./project-operations.js";
import { ReaperClient } from "./reaper-client.js";
import { SafePaths } from "./safe-paths.js";
import { resolveDefaultSoundbanksDir, resolveValidatedSfzPath, scanLocalSfzSoundbanks } from "./soundbanks.js";
import { jsonSchema, schemas } from "./tool-schemas.js";

export interface DawToolOptions {
  bridgeDir?: string;
  workspaceRoot?: string;
  outputRoot?: string;
  soundbanksDir?: string;
}

const descriptions = {
  daw_apply_genre_fx_chain: "Plan and apply open-plugin chains to tagged REAPER tracks.",
  daw_render_and_qc: "Render a WAV in the output sandbox and measure loudness with FFmpeg when available.",
  daw_status: "Check the Reaper bridge heartbeat and find installation instructions.",
  daw_read_project: "Read live Reaper MIDI, arrangement, key, chords and theory audit.",
  daw_compose_genre: "Compose a song in one of 16 genres, with optional lyrics and custom form.",
  daw_apply_technique: "Apply a deterministic melody or harmony technique to a section.",
  daw_reharmonize_locked_melody: "Reharmonize live MIDI, updating only accompaniment and verifying the melody.",
  daw_audit_and_fix: "Audit avoid notes, low intervals and density, with optional accompaniment repairs.",
  daw_deconstruct_reference: "Analyze a MIDI reference and optionally compose an original song from its structure.",
  daw_track_fx_and_mix: "Control track FX and mixer. Track numbers are one-based and FX/parameter indices are zero-based.",
  daw_transport: "Control Reaper playback, cursor or an inclusive range of loop bars. Bars are one-based.",
  daw_export_bundle: "Export RPP, MIDI with expression, MusicXML with lyrics, OpenUTAU and DiffSinger.",
} satisfies Record<keyof typeof schemas, string>;

export class DawToolError extends Error {
  constructor(readonly code: string, message: string, readonly details?: unknown) {
    super(message);
  }
}

const MAX_INPUT_BYTES = 20 * 1024 * 1024;

type TickRange = { startTick: number; endTick: number };

type BridgeTrack = ReaperBridgeTrackSnapshot & {
  trackGuid?: string;
  audioOnly?: boolean;
  roleExplicit?: boolean;
  replaceRange?: TickRange;
  replaceRanges?: TickRange[];
};
type BridgeSnapshot = Omit<ReaperBridgeProjectSnapshot, "tracks"> & {
  projectToken?: string;
  tracks: readonly BridgeTrack[];
};

interface ProjectSource {
  project: OmpProject;
  snapshot?: BridgeSnapshot;
  capturedTracks?: Map<string, BridgeTrack>;
}

function emptyProject(): OmpProject {
  return parseReaperBridgeStateToProject({ title: "New Song", bpm: 120, tracks: [] });
}

const runFile = promisify(execFile);

async function measureLoudness(filename: string) {
  try {
    const { stderr } = await runFile("ffmpeg", ["-nostdin", "-nostats", "-i", filename,
      "-af", "ebur128=peak=true:framelog=verbose", "-f", "null", "-"], { timeout: 120_000, windowsHide: true });
    const summary = stderr.slice(stderr.lastIndexOf("Summary:"));
    const parse = (pattern: RegExp) => {
      const value = Number(summary.match(pattern)?.[1]);
      return Number.isFinite(value) ? value : null;
    };
    return { ffmpegAvailable: true, integratedLufs: parse(/I:\s*(-?[\d.]+) LUFS/),
      lraLu: parse(/LRA:\s*(-?[\d.]+) LU/), truePeakDbtp: parse(/Peak:\s*(-?[\d.]+) dBFS/) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { ffmpegAvailable: false };
    throw error;
  }
}

export function createDawTools(options: DawToolOptions = {}) {
  const client = new ReaperClient({ bridgeDir: options.bridgeDir });
  const paths = new SafePaths(options.workspaceRoot, options.outputRoot);
  const soundbanksDir = path.resolve(options.soundbanksDir ?? resolveDefaultSoundbanksDir());

  async function validateSfzPath(requested: string): Promise<string> {
    try {
      return await resolveValidatedSfzPath(requested, soundbanksDir, options.workspaceRoot);
    } catch (error) {
      throw new DawToolError("INVALID_SFZ_PATH", error instanceof Error ? error.message : String(error));
    }
  }

  async function validateSfzOverrides(
    overrides: Partial<Record<LayerRole, string>> | undefined,
  ): Promise<Partial<Record<LayerRole, string>> | undefined> {
    if (!overrides) return undefined;
    const validated: Partial<Record<LayerRole, string>> = {};
    for (const role of ["melody", "harmony", "bass", "drums"] as const) {
      const requested = overrides[role];
      if (requested !== undefined) validated[role] = await validateSfzPath(requested);
    }
    return Object.keys(validated).length ? validated : undefined;
  }

  async function connected() {
    return (await client.getStatus()).connected === true;
  }

  async function onlineCommand<T>(command: string, params: object = {}, timeoutMs?: number): Promise<T> {
    if (!await connected()) throw new DawToolError("REAPER_OFFLINE", "Reaper bridge is offline");
    return client.sendCommand<T>(command, params, timeoutMs);
  }

  async function readBoundedFile(filename: string): Promise<Buffer> {
    const info = await stat(filename);
    if (info.size > MAX_INPUT_BYTES) {
      throw new DawToolError("FILE_TOO_LARGE", `Input file exceeds ${MAX_INPUT_BYTES} byte limit`);
    }
    return readFile(filename);
  }

  async function readLive(): Promise<ProjectSource> {
    const snapshot = await onlineCommand<BridgeSnapshot>("read_midi");
    const project = parseReaperBridgeStateToProject(snapshot);
    const capturedTracks = new Map<string, BridgeTrack>();
    const musicalTracks = snapshot.tracks.filter(
      (track) => !((track.role as string | undefined) === "fx-bus" && track.notes.length === 0),
    );
    musicalTracks.forEach((track, idx) => {
      const layer = project.layers[idx];
      if (layer) capturedTracks.set(layer.id, track);
    });
    return { snapshot, project, capturedTracks };
  }

  async function readProject(projectPath?: string): Promise<ProjectSource> {
    if (!projectPath) return readLive();
    const filename = await paths.input(projectPath, [".omp.json"]);
    return { project: OmpProjectSchema.parse(JSON.parse((await readBoundedFile(filename)).toString("utf8"))) };
  }

  async function sync(project: OmpProject, settings: {
    complete?: boolean; appendTracks?: boolean; trackIds?: readonly string[]; onlyRoles?: typeof accompaniment;
    snapshot?: BridgeSnapshot; capturedTracks?: Map<string, BridgeTrack>;
    replaceRange?: TickRange;
    replaceRanges?: TickRange[];
  } = {}) {
    const bounds = getAllSectionTickBounds(project);
    const captured = settings.capturedTracks
      ?? new Map(settings.snapshot?.tracks.map((track) => [track.id, track]));
    const skippedUntagged: string[] = [];
    const tracks: BridgeTrack[] = project.layers
      .filter((layer) => {
        if (settings.trackIds && !settings.trackIds.includes(layer.id)) return false;
        if (settings.onlyRoles && !settings.onlyRoles.includes(layer.role)) return false;
        const prior = captured.get(layer.id);
        if (prior?.audioOnly) return false;
        if (settings.onlyRoles && prior && prior.roleExplicit !== true) {
          skippedUntagged.push(prior.name || layer.id);
          return false;
        }
        return true;
      })
      .map((layer) => {
        const prior = captured.get(layer.id);
        const raw = new Map(prior?.notes.filter((note) => note.id !== undefined).map((note) => [note.id, note]));
        const notes = layer.notes.map((note) => ({ ...note, channel: raw.get(note.id)?.channel }));
        return { ...layer, notes, trackGuid: settings.appendTracks ? undefined : prior?.trackGuid,
          replaceRange: settings.replaceRange, replaceRanges: settings.replaceRanges,
          ccEvents: prior?.ccEvents ?? generateOrchestralExpressionForLayer(layer, project.ppq).ccEvents };
      });
    if (!tracks.length) return { trackIds: [], skippedUntagged };
    const layout = settings.complete ? {
      title: project.title, bpm: project.bpm, timeSignature: project.sections[0]?.timeSignature,
      meters: bounds.map(({ section, startTick }) => ({ startTick, timeSignature: section.timeSignature })),
      markers: bounds.map(({ section, startTick, endTick }) => ({
        sectionId: section.id, name: section.name, kind: section.kind, startTick, endTick,
      })),
    } : {};
    const synced = await onlineCommand<Record<string, unknown>>("sync_tracks", {
      ...layout, tracks, onlyRoles: settings.onlyRoles,
      appendTracks: settings.appendTracks === true,
      endTick: bounds.at(-1)?.endTick, preserveExistingFx: true,
      exactTracks: !settings.complete && !settings.appendTracks,
      expectedProject: settings.snapshot?.projectToken,
    });
    return skippedUntagged.length ? { ...synced, skippedUntagged } : synced;
  }

  async function writeArtifacts(
    project: OmpProject, outputDir: string | undefined, artifacts: Record<string, string | Uint8Array>,
  ) {
    const parent = await paths.output(outputDir);
    const slug = project.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "song";
    const directory = await mkdtemp(path.join(parent, slug + "-"));
    const files: Record<string, string> = {};
    for (const [extension, contents] of Object.entries(artifacts)) {
      const filename = path.join(directory, slug + extension);
      await writeFile(filename, contents, { flag: "wx" });
      files[extension] = filename;
    }
    return { directory, files };
  }

  async function saveDraft(project: OmpProject, outputDir?: string) {
    const { rppText } = generateReaperRppFromProject(project, { includeExpressionCc: true });
    const result = await writeArtifacts(project, outputDir, {
      ".rpp": rppText, ".omp.json": JSON.stringify(project, null, 2) + "\n",
    });
    return { destination: "files", ...result, rppPath: result.files[".rpp"], projectPath: result.files[".omp.json"] };
  }

  async function deliver(project: OmpProject, outputDir?: string, offlineOnly = false, overwrite = false) {
    if (outputDir !== undefined) paths.validateOutput(outputDir);
    if (!offlineOnly) {
      const status = await client.getStatus();
      if (status.connected === true) {
        const hasExistingTracks = typeof status.trackCount === "number" && status.trackCount > 0;
        if (!overwrite && hasExistingTracks) {
          return { destination: "reaper", mode: "append", sync: await sync(project, { complete: false, appendTracks: true }) };
        }
        return { destination: "reaper", mode: hasExistingTracks ? "overwrite" : "initial", sync: await sync(project, { complete: true }) };
      }
    }
    return saveDraft(project, outputDir);
  }

  function trackNotesKey(track?: BridgeTrack) {
    if (!track) return "";
    return JSON.stringify(
      track.notes.map(({ startTick, durationTicks, midi, velocity, lyric }) =>
        [startTick, durationTicks, midi, velocity, lyric ?? ""].join(":"),
      ).sort(),
    );
  }

  async function syncLocked(source: ProjectSource, project: OmpProject, trackIds?: string[], replaceRanges?: TickRange[]) {
    const signature = melodySignature(source.project);
    if (signature !== melodySignature(project)) throw new Error("Locked melody changed before sync");
    // Refuse to overwrite an accompaniment track when a human changed the live melody or accompaniment
    // while the analysis was in progress.
    const latest = await readLive();
    if (latest.snapshot?.projectToken !== source.snapshot?.projectToken || signature !== melodySignature(latest.project)) {
      throw new Error("Live melody changed during analysis. Retry with the latest project.");
    }
    for (const layer of project.layers) {
      if (!accompaniment.includes(layer.role)) continue;
      if (trackIds && !trackIds.includes(layer.id)) continue;
      const prior = source.capturedTracks?.get(layer.id);
      const current = latest.capturedTracks?.get(layer.id);
      if (prior?.audioOnly || current?.audioOnly) continue;
      if ((prior && prior.roleExplicit !== true) || (current && current.roleExplicit !== true)) continue;
      if (
        prior?.trackGuid !== current?.trackGuid
        || prior?.role !== current?.role
        || trackNotesKey(prior) !== trackNotesKey(current)
      ) {
        throw new Error("Live accompaniment tracks changed during analysis. Retry with the latest project.");
      }
    }
    const syncResult = await sync(project, {
      trackIds, replaceRanges, onlyRoles: accompaniment, snapshot: source.snapshot, capturedTracks: source.capturedTracks,
    });
    const after = await readLive();
    if (after.snapshot?.projectToken !== source.snapshot?.projectToken || signature !== melodySignature(after.project)) {
      throw new Error("Live melody changed while syncing accompaniment");
    }
    return syncResult;
  }

  const handlers = {
    async daw_status() {
      return { ...await client.getStatus(), installCommand: "pnpm --filter @omp/daw-mcp install:reaper" };
    },
    async daw_read_project() {
      const { project, snapshot } = await readLive();
      return { ...musicSummary(project), liveTrackCount: snapshot?.tracks.length, audit: audit(project) };
    },
    async daw_compose_genre(p: z.infer<typeof schemas.daw_compose_genre>) {
      const genre = ALL_GENRE_MAP[p.genre];
      const form = p.form?.map((section, i) => ({
        ...genre.form.find((entry) => entry.kind === section.kind) ?? genre.form[i % genre.form.length]!,
        ...section,
      }));
      const settings = { title: p.title, tonic: p.tonic, bpm: p.bpm, mode: p.mode, form,
        genreId: p.genre, lyrics: p.lyrics, enableVocalGuide: false };
      const base = { ...emptyProject(), id: randomUUID() };
      const useLyrics = p.withLyrics ?? Boolean(p.lyrics);
      const { project } = useLyrics
        ? composeSongWithLyricsAndHook(base, p.theme ?? genre.name, p.seed, settings)
        : composeFullSongByGenre(base, p.genre, p.seed, settings);
      return { ...musicSummary(project), genre: p.genre, ...await deliver(project, p.outputDir, p.offlineOnly, p.overwrite) };
    },
    async daw_apply_technique(p: z.infer<typeof schemas.daw_apply_technique>) {
      if (p.outputDir !== undefined) paths.validateOutput(p.outputDir);
      const source = await readProject(p.projectPath);
      const { project, ids, warnings, replaceRange } = applyTechnique(source.project, p);
      const target = p.target ?? "auto";
      const writeToReaper = target === "reaper" || (target === "auto" && !p.projectPath && await connected());
      const result = writeToReaper ? {
        destination: "reaper",
        sync: await sync(project, {
          trackIds: ids, snapshot: source.snapshot, capturedTracks: source.capturedTracks, replaceRange,
        }),
      } : await saveDraft(project, p.outputDir);
      return { ...musicSummary(project), technique: p.technique, warnings, ...result };
    },
    async daw_reharmonize_locked_melody(p: z.infer<typeof schemas.daw_reharmonize_locked_melody>) {
      const source = await readLive();
      const requested = new Set([...(p.sectionIds ?? []), ...(p.sectionId ? [p.sectionId] : [])]);
      const sections = source.project.sections.filter(({ id }) => !requested.size || requested.has(id));
      if (!sections.length || (requested.size && requested.size !== sections.length)) throw new Error("Section not found");
      if (requested.size && source.snapshot?.markers?.length) {
        const [num, den] = source.project.sections[0]?.timeSignature ?? [4, 4];
        const barTicks = source.project.ppq * num * 4 / den;
        const offGrid = source.snapshot.markers.some((m) => {
          const s = m.startTick ?? m.tick;
          const e = m.endTick;
          const badStart = typeof s === "number" && Number.isFinite(s) && Math.abs(s - Math.round(s / barTicks) * barTicks) > 1;
          const badEnd = typeof e === "number" && Number.isFinite(e) && Math.abs(e - Math.round(e / barTicks) * barTicks) > 1;
          return badStart || badEnd;
        });
        if (offGrid) {
          throw new DawToolError(
            "MIXED_METER_SECTION_PATCH",
            "Mixed time-signature regions detected; omit sectionIds to reharmonize the full project safely.",
          );
        }
      }
      const ranges = requested.size ? getAllSectionTickBounds(source.project)
        .filter(({ section }) => requested.has(section.id)).map(({ startTick, endTick }) => ({ startTick, endTick })) : undefined;
      const before = audit(source.project);
      let project = source.project;
      for (const section of sections) {
        project = reharmonizeSectionForMelody(project, section.id, p.style ?? "bright-pop").project;
      }
      const syncResult = await syncLocked(source, project, undefined, ranges);
      return { ...musicSummary(project), melodyPreserved: true, before, after: audit(project), sync: syncResult };
    },
    async daw_audit_and_fix(p: z.infer<typeof schemas.daw_audit_and_fix>) {
      const source = await readLive();
      const before = audit(source.project);
      if (!p.autoFix) return { before, fixed: false };
      const project = repairArrangement(source.project);
      const beforeById = new Map(source.project.layers.map((layer) => [layer.id, layer.notes]));
      const ids = project.layers.filter((layer) =>
        accompaniment.includes(layer.role) && JSON.stringify(layer.notes) !== JSON.stringify(beforeById.get(layer.id)))
        .map(({ id }) => id);
      const syncResult = ids.length ? await syncLocked(source, project, ids) : undefined;
      return { before, after: audit(project), fixed: ids.length > 0, melodyPreserved: true, sync: syncResult };
    },
    async daw_deconstruct_reference(p: z.infer<typeof schemas.daw_deconstruct_reference>) {
      if (p.outputDir !== undefined) paths.validateOutput(p.outputDir);
      const filename = await paths.input(p.midiPath, [".mid", ".midi"]);
      const report = analyzeReferenceMidi(await readBoundedFile(filename), path.basename(filename));
      if (!p.composeOriginalToDaw) return { report };
      const { project, appliedSummary, originalityNote } = learnAndComposeOriginalFromReference(
        { ...emptyProject(), id: randomUUID() }, report, p.seed, { title: p.title },
      );
      return { report, appliedSummary, originalityNote, composition: musicSummary(project),
        ...await deliver(project, p.outputDir, false, p.overwrite) };
    },
    async daw_apply_genre_fx_chain(p: z.infer<typeof schemas.daw_apply_genre_fx_chain>) {
      const autoLoadSfz = p.autoLoadSfz !== false;
      const sfzOverrides = await validateSfzOverrides(p.sfzOverrides);
      const availableSoundbanks = autoLoadSfz ? await scanLocalSfzSoundbanks(soundbanksDir).catch(() => []) : undefined;
      const planOptions = {
        roles: p.roles,
        ...(autoLoadSfz ? { availableSoundbanks, soundbanksDir } : {}),
        ...(autoLoadSfz && sfzOverrides ? { sfzOverrides } : {}),
      };
      if (!await connected()) {
        return { destination: "offline-plan", plan: planGenreFxChain(p.genre, planOptions) };
      }
      const { plugins, projectToken } = await client.sendCommand<{ plugins: string[]; projectToken?: string }>("scan_fx", {
        queries: OPEN_PLUGIN_CATALOG.flatMap(({ reaperMatchNames }) => reaperMatchNames),
      });
      const plan = planGenreFxChain(p.genre, { ...planOptions, availablePlugins: plugins });
      const useBus = p.includeReverbBus !== false;
      const applied = await client.sendCommand("apply_fx_chain", {
        ...(projectToken ? { expectedProject: projectToken } : {}),
        tracks: plan.tracks.map(({ role, instrumentCandidates, fxChain, mixer, resolvedSfzPath }) => ({
          role, instrumentCandidates, mixer,
          ...(autoLoadSfz && resolvedSfzPath ? { sfzPath: resolvedSfzPath } : {}),
          ...(autoLoadSfz && sfzOverrides?.[role] ? { forceReloadSfz: true } : {}),
          fxSlots: fxChain.filter(({ slot }) => !useBus || slot !== "reverb"),
        })),
        skipExisting: p.skipExisting, reverbBus: useBus ? plan.reverbBus : undefined,
      }, 90_000);
      return { destination: "reaper", plan, applied };
    },
    async daw_render_and_qc(p: z.infer<typeof schemas.daw_render_and_qc>) {
      const requested = p.fileName ?? ("render-" + randomUUID());
      const fileName = requested.replace(/\.wav$/i, "") + ".wav";
      if (!/^[A-Za-z0-9_-]+\.wav$/.test(fileName)) throw new Error("Invalid WAV file name");
      if (p.bounds === "bars" && (!p.startBar || !p.endBar || p.startBar > p.endBar)) {
        throw new Error("Specify a valid inclusive render bar range");
      }
      paths.validateOutput(p.outputDir ?? ".");
      if (!await connected()) throw new DawToolError("REAPER_OFFLINE", "Reaper bridge is offline");
      const outputDir = await paths.output(p.outputDir);
      const expected = paths.validateOutput(path.join(outputDir, fileName));
      await lstat(expected).then(() => { throw new Error("Render output already exists"); }, (error) => {
        if (error.code !== "ENOENT") throw error;
      });
      const rendered = await client.sendCommand<{ outputPath: string; sizeBytes: number }>("render_audio",
        { ...p, outputDir, fileName }, 300_000);
      if (path.relative(expected, paths.validateOutput(rendered.outputPath)) !== "") {
        throw new Error("Unexpected render output path");
      }
      await paths.output(p.outputDir);
      const info = await lstat(expected);
      if (!info.isFile() || info.size !== rendered.sizeBytes || info.size <= 44) throw new Error("Invalid rendered WAV");
      return { ...rendered, outputPath: expected, qc: await measureLoudness(expected) };
    },
    async daw_track_fx_and_mix(p: z.infer<typeof schemas.daw_track_fx_and_mix>) {
      if ((p.action === "add" && !p.name) ||
        (["set_enabled", "get_params", "set_param"].includes(p.action) && p.fxIndex === undefined) ||
        (p.action === "set_enabled" && p.enabled === undefined) ||
        (p.action === "set_param" && (p.paramIndex === undefined || p.value === undefined)) ||
        (p.action === "load_sfz" && !p.sfzPath) ||
        (p.action === "set_mixer" && p.gain !== undefined && p.volumeDb !== undefined)) {
        throw new DawToolError("INVALID_ARGUMENTS", "Missing or conflicting FX/mixer arguments");
      }
      const payload = p.action === "load_sfz"
        ? { ...p, sfzPath: await validateSfzPath(p.sfzPath!) }
        : p;
      return onlineCommand(
        p.action === "set_mixer" ? "set_mixer" : "manage_fx",
        payload,
        p.action === "load_sfz" ? 60_000 : undefined,
      );
    },
    async daw_transport(p: z.infer<typeof schemas.daw_transport>) {
      if ((p.action === "goto_bar" && p.bar === undefined) ||
        (p.action === "loop_bars" && (p.startBar === undefined || p.endBar === undefined || p.startBar > p.endBar))) {
        throw new DawToolError("INVALID_ARGUMENTS", "Specify a valid bar or inclusive loop range");
      }
      return onlineCommand("transport", p);
    },
    async daw_export_bundle(p: z.infer<typeof schemas.daw_export_bundle>) {
      if (p.outputDir !== undefined) paths.validateOutput(p.outputDir);
      const { project } = await readProject(p.projectPath);
      const rpp = generateReaperRppFromProject(project, { includeExpressionCc: true });
      const midi = exportProjectToMidi(project, { includeExpressionCc: true });
      const xml = exportProjectToMusicXml(project);
      const ustx = exportProjectToOpenUtauUstx(project);
      const ds = exportProjectToDiffSingerDs(project);
      return { ...await writeArtifacts(project, p.outputDir, {
        ".rpp": rpp.rppText, ".mid": midi.midiBytes, ".musicxml": xml.musicXml,
        ".ustx": ustx.ustxText, ".ds": ds.dsJson,
      }), stats: { trackCount: rpp.trackCount, noteCount: rpp.noteCount, measureCount: xml.measureCount,
        lyricCount: xml.lyricCount, midiBytes: midi.midiBytes.length, vocalNoteCount: ustx.noteCount,
        diffSingerSegments: ds.segments.length } };
    },
  };

  type Name = keyof typeof schemas;
  const names = Object.keys(schemas) as Name[];
  const list = names.map((name) => ({ name, description: descriptions[name], inputSchema: jsonSchema(schemas[name]) }));
  async function call(name: string, args: unknown) {
    if (!Object.hasOwn(schemas, name)) throw new DawToolError("UNKNOWN_TOOL", "Unknown tool: " + name);
    const key = name as Name;
    const parsed = schemas[key].safeParse(args);
    if (!parsed.success) throw new DawToolError("INVALID_ARGUMENTS", "Invalid tool arguments", parsed.error.issues);
    // Every handler is paired with its own input schema above.
    const handler = handlers[key] as (input: unknown) => Promise<unknown>;
    return handler(parsed.data);
  }
  return { list, call };
}
