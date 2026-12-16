import { mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createDefaultOmpProject, getAllSectionTickBounds, parseReaperBridgeStateToProject, type OmpProject } from "@omp/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkbenchServer, type BridgeSnapshot } from "../index.js";

import { detectFfmpeg } from "../ffmpeg-qc.js";
import { encodeStereo16BitWav } from "../wav-utils.js";

const workspaceRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const offlineEndpoints = ["push", "pull", "reharmonize", "transport"].map((name) => "/api/daw/reaper/" + name);
const reaperApi = "/api/daw/reaper";
const fxEndpoint = reaperApi + "/apply-fx-chain";
const renderEndpoint = reaperApi + "/render-preview";
const exports = ["/api/handoff/reaper-rpp", "/api/handoff/musicxml"];

const liveSnapshot: BridgeSnapshot = {
  projectToken: "live-project-1", id: "live", title: "Live edit", bpm: 117,
  tracks: [
    {
      id: "melody", role: "melody", name: "Hand-edited vocal", roleExplicit: true, trackGuid: "{melody}",
      notes: [{ id: "edited", startTick: 240, durationTicks: 720, midi: 65, velocity: 83, lyric: "月" }],
    },
    { id: "bass", role: "bass", name: "Bass", roleExplicit: true, trackGuid: "{bass}", notes: [] },
    { id: "harmony", role: "harmony", name: "Harmony", roleExplicit: true, trackGuid: "{harmony}", notes: [] },
    {
      id: "piano", name: "Piano", roleExplicit: false, trackGuid: "{piano}",
      notes: [{ id: "piano-note", startTick: 0, durationTicks: 960, midi: 60, velocity: 70 }],
    },
    {
      id: "audio", role: "harmony", name: "Audio bed", roleExplicit: true,
      audioOnly: true, trackGuid: "{audio}", notes: [],
    },
  ],
};

type IpcRequest = { id: string; command: string; params: Record<string, unknown>; expiresAtMs: number };

describe("Phase 7 Reaper integration", () => {
  let temp: string;
  let songDir: string;
  let bridgeDir: string;
  let session: Awaited<ReturnType<typeof createWorkbenchServer>>;
  let stopBridge: (() => Promise<void>) | undefined;
  let requests: IpcRequest[];

  beforeEach(async () => {
    temp = await mkdtemp(path.join(os.tmpdir(), "omp-phase7-"));
    songDir = path.join(temp, "song");
    bridgeDir = path.join(temp, "bridge");
    session = await createWorkbenchServer({ workspaceRoot, songDir, reaperBridgeDir: bridgeDir, reaperHeartbeatMs: 30000 });
    requests = [];
  });

  afterEach(async () => {
    try {
      await stopBridge?.();
      await session?.app.close();
    } finally {
      stopBridge = undefined;
      await rm(temp, { recursive: true, force: true });
    }
  });

  async function startBridge(
    snapshotAtRead = (_read: number) => liveSnapshot,
    statusOverrides: Record<string, unknown> = {},
    respond?: (request: IpcRequest) => Promise<unknown>,
  ) {
    const requestDir = path.join(bridgeDir, "requests");
    const responseDir = path.join(bridgeDir, "responses");
    await Promise.all([requestDir, responseDir].map((dir) => mkdir(dir, { recursive: true })));
    await writeFile(path.join(bridgeDir, "status.json"), JSON.stringify({
      alive: true, timestampMs: Date.now(), projectName: "Live edit", bpm: 117, trackCount: 5, ...statusOverrides,
    }));
    let running = true;
    let reads = 0;
    const worker = (async () => {
      while (running) {
        for (const file of await readdir(requestDir)) {
          if (!file.endsWith(".json") || requests.some(({ id }) => id + ".json" === file)) continue;
          const request: IpcRequest = JSON.parse(await readFile(path.join(requestDir, file), "utf8"));
          requests.push(request);
          const data = request.command === "read_midi" ? snapshotAtRead(++reads)
            : request.command === "transport" ? { playState: request.params.action === "play" ? 1 : 0 }
              : await respond?.(request) ?? { trackIds: ["bass", "harmony"] };
          const response = path.join(responseDir, file);
          await writeFile(response + ".tmp", JSON.stringify({ ok: true, data }));
          await rename(response + ".tmp", response);
        }
        await delay(5);
      }
    })();
    stopBridge = async () => {
      running = false;
      await worker;
    };
  }

  function post(url: string, payload?: Record<string, unknown>, token: string | null = session.sessionToken) {
    return session.app.inject({
      method: "POST", url, payload,
      headers: { host: "localhost", ...(token === null ? {} : { "X-OMP-Token": token }) },
    });
  }

  function status() {
    return session.app.inject({ method: "GET", url: "/api/daw/reaper/status", headers: { host: "localhost" } });
  }

  async function diskProject(): Promise<OmpProject> {
    return JSON.parse(await readFile(path.join(songDir, "project.omp.json"), "utf8"));
  }

  it("requires the session token on every new POST endpoint", async () => {
    for (const url of [...exports, ...offlineEndpoints, fxEndpoint, renderEndpoint]) {
      expect((await post(url, undefined, null)).statusCode).toBe(401);
      expect((await post(url, undefined, "wrong")).statusCode).toBe(401);
    }
  });

  it("reports offline status and rejects all live commands with 409", async () => {
    const response = await status();
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      connected: false, installCommand: "pnpm --filter @omp/daw-mcp install:reaper",
    });
    for (const url of offlineEndpoints) {
      const result = await post(url, url.endsWith("transport") ? { action: "play" } : undefined);
      expect(result.statusCode).toBe(409);
      expect(result.json()).toMatchObject({ error: "REAPER_OFFLINE" });
      if (url.endsWith("push")) expect(result.json().fallbackEndpoint).toBe(exports[0]);
    }
    expect(await readdir(temp)).not.toContain("bridge");
  });

  it("exports versioned RPP and lyric MusicXML using a sanitized project ID", async () => {
    const project = createDefaultOmpProject();
    project.id = "../bad:project";
    const melody = project.layers.find(({ role }) => role === "melody")!;
    melody.notes[0]!.lyric = "月";
    const lyricCount = melody.notes.filter(({ lyric }) => lyric).length;
    await writeFile(path.join(songDir, "project.omp.json"), JSON.stringify(project));
    expect((await post("/api/handoff/midi")).statusCode).toBe(200);
    const rpp = await post(exports[0]!);
    expect(rpp.statusCode).toBe(200);
    const rppInfo = rpp.json();
    expect(rppInfo).toMatchObject({ ok: true, rppRelativePath: "handoff/v2/___bad_project.rpp" });
    const rppFile = await readFile(path.join(songDir, rppInfo.rppRelativePath), "utf8");
    expect(rppFile).toContain("<REAPER_PROJECT");
    expect(rppFile).toContain("<SOURCE MIDI");
    expect(rppInfo.sizeBytes).toBe(Buffer.byteLength(rppFile));
    expect(rppInfo.noteCount).toBeGreaterThan(0);
    const xml = await post(exports[1]!);
    expect(xml.statusCode).toBe(200);
    const xmlInfo = xml.json();
    expect(xmlInfo).toMatchObject({ ok: true, musicXmlRelativePath: "handoff/v2/___bad_project.musicxml", lyricCount });
    const xmlFile = await readFile(path.join(songDir, xmlInfo.musicXmlRelativePath), "utf8");
    expect(xmlFile).toContain("<score-partwise");
    expect(xmlFile).toContain("<text>月</text>");
    expect(xmlInfo.sizeBytes).toBe(Buffer.byteLength(xmlFile));

    // Exports can also use an unsaved client project snapshot directly (including a brand-new pitched layer).
    const unsaved = createDefaultOmpProject();
    unsaved.id = "unsaved-live-draft";
    unsaved.title = "Unsaved Client Title";
    unsaved.layers.push({
      id: "layer-new-lead",
      name: "New Lead",
      role: "melody",
      midiChannel: 5,
      muted: false,
      notes: [{ id: "nl-1", midi: 74, startTick: 0, durationTicks: 960, velocity: 92, lyric: "星" }],
    });
    const unsavedXml = await post(exports[1]!, { layerId: "layer-new-lead", project: unsaved });
    expect(unsavedXml.statusCode).toBe(200);
    expect(unsavedXml.json()).toMatchObject({
      ok: true,
      musicXmlRelativePath: "handoff/v2/unsaved-live-draft.musicxml",
      layerId: "layer-new-lead",
      lyricCount: 1,
    });

    expect((await post(exports[0]!, { includeExpressionCc: "true" })).statusCode).toBe(400);
    expect((await post(exports[1]!, { unexpected: true })).statusCode).toBe(400);
  });

  it("blocks versioned export writes through directory links outside the song", async () => {
    const outside = path.join(temp, "outside");
    await mkdir(outside);
    const handoffDir = path.join(songDir, "handoff");
    await mkdir(handoffDir, { recursive: true });
    await symlink(outside, path.join(handoffDir, "v1"), "junction");
    for (const url of exports) expect((await post(url)).statusCode).toBe(500);
    expect(await readdir(outside)).toEqual([]);
  });

  it("appends to a nonempty live project by default and sends arrangement data for overwrite", async () => {
    await startBridge();
    const response = await status();
    expect(response.json()).toMatchObject({ connected: true, projectName: "Live edit", bpm: 117, trackCount: 5 });

    const appended = await post(offlineEndpoints[0]!);
    expect(appended.statusCode).toBe(200);
    expect(appended.json()).toMatchObject({ ok: true, mode: "append" });
    expect(requests[0]).toMatchObject({
      command: "sync_tracks", params: { appendTracks: true, preserveExistingFx: true },
    });
    expect(requests[0]!.params).not.toHaveProperty("complete");
    expect(requests[0]!.params).not.toHaveProperty("bpm");
    expect(requests[0]!.params).not.toHaveProperty("markers");
    expect(requests[0]!.expiresAtMs).toBeGreaterThan(Date.now());

    const project = { ...createDefaultOmpProject(), bpm: 123 };
    const overwritten = await post(offlineEndpoints[0]!, { mode: "overwrite", project });
    expect(overwritten.statusCode).toBe(200);
    expect(overwritten.json()).toMatchObject({ ok: true, mode: "overwrite" });
    expect(requests[1]!.params).toMatchObject({
      appendTracks: false, preserveExistingFx: true, bpm: 123,
      markers: expect.any(Array), meters: expect.any(Array),
      tracks: expect.arrayContaining([expect.objectContaining({ ccEvents: expect.any(Array) })]),
    });
    expect(await readdir(path.join(bridgeDir, "requests"))).toEqual([]);
    expect(await readdir(path.join(bridgeDir, "responses"))).toEqual([]);
  });

  it("initializes a genuinely empty Reaper project safely and downgrades stale empty heartbeats to append", async () => {
    await startBridge(
      (read) => read === 1
        ? { projectToken: "empty-proj", id: "empty", title: "", bpm: 120, tracks: [] }
        : liveSnapshot,
      { trackCount: 0 },
    );
    const initialized = await post(offlineEndpoints[0]!);
    expect(initialized.statusCode).toBe(200);
    expect(initialized.json()).toMatchObject({ ok: true, mode: "initial" });
    expect(requests[0]!.command).toBe("read_midi");
    expect(requests[1]!.params).toMatchObject({
      appendTracks: true,
      expectedProject: "empty-proj",
      bpm: expect.any(Number),
      markers: expect.any(Array),
    });

    // Second push still sees stale status trackCount=0, but live read_midi now has tracks -> must downgrade to pure append.
    const downgraded = await post(offlineEndpoints[0]!);
    expect(downgraded.statusCode).toBe(200);
    expect(downgraded.json()).toMatchObject({ ok: true, mode: "append" });
    expect(requests[3]!.params).toMatchObject({ appendTracks: true, expectedProject: "live-project-1" });
    expect(requests[3]!.params).not.toHaveProperty("bpm");
    expect(requests[3]!.params).not.toHaveProperty("markers");
  });

  it("previews a frozen pull, preserves base metadata, and only saves once unfrozen", async () => {
    await startBridge();
    const original = await diskProject();
    original.artist = "Original Composer";
    original.genreTags = ["city-pop", "synthwave"];
    await writeFile(path.join(songDir, "project.omp.json"), JSON.stringify(original));
    expect((await post("/api/handoff/midi")).statusCode).toBe(200);
    const frozen = await post(offlineEndpoints[1]!);
    expect(frozen.statusCode).toBe(409);
    expect(frozen.json()).toMatchObject({ error: "COMPOSITION_FROZEN" });
    expect(requests).toHaveLength(0);
    const preview = await post(offlineEndpoints[1]!, { applyToProject: false });
    expect(preview.json()).toMatchObject({ applied: false, liveTrackCount: 5, summary: { lyricCount: 1 } });
    expect(await diskProject()).toEqual(original);

    const pulled = await post(offlineEndpoints[1]!, { unfreeze: true });
    expect(pulled.statusCode).toBe(200);
    expect(pulled.json()).toMatchObject({ applied: true, handoff: { compositionFrozen: false, currentStage: "composition" } });
    const disk = await diskProject();
    expect(disk).toEqual(pulled.json().project);
    expect(disk.id).toBe(original.id);
    expect(disk.artist).toBe("Original Composer");
    expect(disk.genreTags).toEqual(["city-pop", "synthwave"]);
    expect(disk.layers.find(({ role }) => role === "melody")!.notes).toEqual(liveSnapshot.tracks[0]!.notes);
    expect((await post(offlineEndpoints[1]!)).json().applied).toBe(true);
  });

  it("plans offline and uses scanned plugins when applying an online FX chain", async () => {
    const genre = "pop-modern";
    const getPlugins = (value: string) => session.app.inject({
      url: reaperApi + "/plugins?genre=" + value, headers: { host: "localhost" },
    });
    expect((await getPlugins("invalid")).statusCode).toBe(400);
    const offline = await getPlugins(genre);
    expect(offline.statusCode).toBe(200);
    expect(offline.json()).toMatchObject({
      connected: false, installedPlugins: [], catalog: expect.any(Array), plan: expect.any(Object),
    });
    expect((await post(fxEndpoint, { genre })).json()).toMatchObject({ ok: true, destination: "offline-plan" });
    const plugins = ["VST3i: Sfizz", "VST3: Dragonfly Hall Reverb"];
    await startBridge(undefined, {}, async ({ command }) =>
      command === "scan_fx" ? { plugins } : { appliedTracks: [] });
    const online = await getPlugins(genre);
    expect(online.statusCode).toBe(200);
    expect(online.json()).toMatchObject({ connected: true, installedPlugins: plugins });
    const applied = await post(fxEndpoint, { genre, roles: ["harmony"], skipExisting: true });
    expect(applied.statusCode).toBe(200);
    expect(applied.json()).toMatchObject({ ok: true, destination: "reaper", applied: { appliedTracks: [] } });
    expect(requests.map(({ command }) => command)).toEqual(["scan_fx", "scan_fx", "apply_fx_chain"]);
    expect(requests[2]!.params).toMatchObject({
      skipExisting: true, reverbBus: expect.any(Object), tracks: [{ role: "harmony" }],
    });
    const tracks = requests[2]!.params.tracks as { fxSlots: { slot: string }[] }[];
    expect(tracks[0]!.fxSlots.some(({ slot }) => slot === "reverb")).toBe(false);
  });

  it("rejects offline renders and preview-directory escapes", async () => {
    const offline = await post(renderEndpoint, {});
    expect(offline.statusCode).toBe(409);
    expect(offline.json().error).toBe("REAPER_OFFLINE");
    await startBridge();
    const outside = path.join(temp, "outside");
    await mkdir(outside);
    await symlink(outside, path.join(songDir, "build", "reaper-previews"), "junction");
    expect((await post(renderEndpoint, {})).statusCode).toBe(400);
    expect(await readdir(outside)).toEqual([]);
    expect(requests).toHaveLength(0);
  });

  it("renders and streams a stereo WAV with measured preview QC", async () => {
    const sampleRate = 44100;
    const tone = Float32Array.from({ length: sampleRate }, (_, i) => 0.25 * Math.sin(i * 2 * Math.PI * 440 / sampleRate));
    const wav = Buffer.from(encodeStereo16BitWav(tone, tone, sampleRate));
    await startBridge(undefined, {}, async ({ params }) => {
      const outputPath = path.join(String(params.outputDir), String(params.fileName));
      await writeFile(outputPath, wav, { flag: "wx" });
      return { outputPath, sizeBytes: wav.length, sampleRate, channels: 2, bounds: params.bounds };
    });
    expect((await post(renderEndpoint, { bounds: "bars", startBar: 3, endBar: 2 })).statusCode).toBe(400);
    const result = await post(renderEndpoint, { bounds: "bars", startBar: 1, endBar: 2, sampleRate });
    expect(result.statusCode).toBe(200);
    const body = result.json();
    expect(body).toMatchObject({
      ok: true, sizeBytes: wav.length,
      wavInfo: { sampleRate, numChannels: 2, bitsPerSample: 16, durationSeconds: 1, peakDbfs: expect.any(Number) },
    });
    if ((await detectFfmpeg(workspaceRoot)).available) {
      expect(body.qc).toMatchObject({
        ffmpegUsed: true, integratedLufs: expect.any(Number), lraLu: expect.any(Number),
        truePeakDbtp: expect.any(Number), plrLu: expect.any(Number),
      });
    } else {
      expect(body.qc.ffmpegUsed).toBe(false);
    }
    const headers = { host: "localhost" };
    const audio = await session.app.inject({ url: body.previewUrl, headers });
    expect(audio.statusCode).toBe(200);
    expect(audio.headers).toMatchObject({
      "content-type": "audio/wav", "content-length": String(wav.length), "cache-control": "no-store",
    });
    expect(audio.rawPayload).toEqual(wav);
    const invalid = await session.app.inject({ url: reaperApi + "/preview-audio/..%2Fx.wav", headers });
    expect([400, 404]).toContain(invalid.statusCode);
  });

  it("patches only selected section ranges while retaining the live melody", async () => {
    const untouchedNote = { id: "middle", startTick: 16000, durationTicks: 480, midi: 42, velocity: 80 };
    const snapshot = {
      ...liveSnapshot, totalBars: 12,
      tracks: liveSnapshot.tracks.map((track) => track.id === "bass" ? { ...track, notes: [untouchedNote] } : track),
    };
    await startBridge(() => snapshot);
    const base = parseReaperBridgeStateToProject(snapshot, await diskProject());
    const bounds = getAllSectionTickBounds(base);
    const selected = [bounds[0]!, bounds.at(-1)!];
    const ids = selected.map(({ section }) => section.id);
    const response = await post(offlineEndpoints[2]!, { sectionId: ids[0], sectionIds: ids });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ sectionIds: ids, melodyPreserved: true });
    const sync = requests.find(({ command }) => command === "sync_tracks")!;
    const tracks = sync.params.tracks as Record<string, unknown>[];
    expect(tracks).toHaveLength(2);
    for (const track of tracks) {
      expect(track).not.toHaveProperty("replaceRange");
      expect(track.replaceRanges).toEqual(selected.map(({ startTick, endTick }) => ({ startTick, endTick })));
    }
    const project = await diskProject();
    expect(project.layers.find(({ id }) => id === "melody")!.notes).toEqual(liveSnapshot.tracks[0]!.notes);
    expect(project.layers.find(({ id }) => id === "bass")!.notes
      .filter(({ startTick }) => startTick >= bounds[1]!.startTick && startTick < bounds[1]!.endTick))
      .toEqual([untouchedNote]);
    const invalid = await post(offlineEndpoints[2]!, { sectionIds: [ids[0], "nonexistent"] });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error).toBe("SECTION_NOT_FOUND");
    expect(requests.filter(({ command }) => command === "sync_tracks")).toHaveLength(1);
  });

  it("rejects partial section reharmonize when REAPER regions indicate mixed time signatures", async () => {
    const mixedMeterSnapshot: BridgeSnapshot = {
      ...liveSnapshot,
      totalBars: 8,
      markers: [
        { id: 1, sectionId: "sec-a", name: "A", kind: "Verse", startTick: 0, endTick: 7680 },
        { id: 2, sectionId: "sec-b", name: "B", kind: "Chorus", startTick: 7680, endTick: 16320 },
        { id: 3, sectionId: "sec-c", name: "C", kind: "Outro", startTick: 16320, endTick: 24000 },
      ],
    };
    await startBridge(() => mixedMeterSnapshot);
    const conflict = await post(offlineEndpoints[2]!, { sectionIds: ["sec-c"] });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error).toBe("REAPER_CONFLICT");
    expect(requests.filter(({ command }) => command === "sync_tracks")).toHaveLength(0);
  });

  it("round-trips a locked melody, preserves metadata, blocks frozen default reharmonize, and patches single section ranges", async () => {
    await startBridge();
    const base = await diskProject();
    const response = await post(offlineEndpoints[2]!, { style: "jazz-lofi" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      melodyPreserved: true, appliedToProject: true, reaperSynced: true, skippedUntagged: ["Piano"], style: "jazz-lofi",
    });
    expect(requests.map(({ command }) => command)).toEqual(["read_midi", "read_midi", "sync_tracks", "read_midi"]);
    expect(requests[2]!.params).toMatchObject({
      onlyRoles: ["bass", "harmony"], exactTracks: true, expectedProject: "live-project-1", preserveExistingFx: true,
      tracks: [
        { id: "bass", trackGuid: "{bass}", notes: expect.any(Array) },
        { id: "harmony", trackGuid: "{harmony}", notes: expect.any(Array) },
      ],
    });
    const disk = await diskProject();
    expect(disk.id).toBe(base.id);
    expect(disk.layers.find(({ id }) => id === "melody")!.notes).toEqual(liveSnapshot.tracks[0]!.notes);
    expect(disk.layers.find(({ id }) => id === "piano")!.notes).toEqual(liveSnapshot.tracks[3]!.notes);

    // Single-section reharmonize sends replaceRange so Lua patches in place instead of wiping items.
    const singleSectionId = disk.sections[0]!.id;
    const singleResp = await post(offlineEndpoints[2]!, { sectionId: singleSectionId, style: "bright-pop" });
    expect(singleResp.statusCode).toBe(200);
    const singleSync = requests.filter(({ command }) => command === "sync_tracks").at(-1)!;
    expect(singleSync.params.tracks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "bass", replaceRange: { startTick: 0, endTick: expect.any(Number) } }),
      ]),
    );

    // When frozen, default reharmonize refuses before touching Reaper; explicit applyToProject:false can still sync Reaper only.
    expect((await post("/api/handoff/midi")).statusCode).toBe(200);
    const reqCountBeforeFrozen = requests.length;
    const frozen = await post(offlineEndpoints[2]!);
    expect(frozen.statusCode).toBe(409);
    expect(frozen.json()).toMatchObject({ error: "COMPOSITION_FROZEN" });
    expect(requests.length).toBe(reqCountBeforeFrozen);
    expect(await diskProject()).toEqual(await diskProject());

    const reaperOnly = await post(offlineEndpoints[2]!, { applyToProject: false, style: "bright-pop" });
    expect(reaperOnly.statusCode).toBe(200);
    expect(reaperOnly.json()).toMatchObject({ appliedToProject: false, applyReason: "APPLY_DISABLED", reaperSynced: true });

    const missing = await post(offlineEndpoints[2]!, { sectionId: "missing", applyToProject: false });
    expect(missing.statusCode).toBe(400);
    expect(missing.json().error).toBe("SECTION_NOT_FOUND");
  });

  it.each([2, 3])("reports a melody conflict at snapshot %i without saving to disk", async (changedRead) => {
    await startBridge((read) => {
      if (read !== changedRead) return liveSnapshot;
      const changed = structuredClone(liveSnapshot);
      changed.tracks[0]!.notes[0]!.lyric = "手改";
      return changed;
    });
    const original = await diskProject();
    const result = await post(offlineEndpoints[2]!);
    expect(result.statusCode).toBe(409);
    expect(result.json().error).toBe("REAPER_CONFLICT");
    if (changedRead === 3) {
      expect(result.json().reaperModified).toBe(true);
    } else {
      expect(result.json().reaperModified).toBeUndefined();
    }
    expect(await diskProject()).toEqual(original);
    expect(requests.some(({ command }) => command === "sync_tracks")).toBe(changedRead === 3);
  });

  it("validates transport parameters and forwards play, stop and goto_bar", async () => {
    await startBridge();
    const url = offlineEndpoints[3]!;
    for (const payload of [
      { action: "goto_bar" }, { action: "goto_bar", bar: 0 }, { action: "loop_bars", startBar: 3, endBar: 2 },
      { action: "loop_bars", startBar: 1 }, { action: "play", extra: true },
    ]) {
      expect((await post(url, payload)).statusCode).toBe(400);
    }
    expect(requests).toHaveLength(0);
    const payloads = [{ action: "play" }, { action: "stop" }, { action: "goto_bar", bar: 2 }];
    for (const payload of payloads) {
      const response = await post(url, payload);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ ok: true, transport: { playState: expect.any(Number) } });
    }
    expect(requests.map(({ command, params }) => ({ command, params }))).toEqual(
      payloads.map((params) => ({ command: "transport", params })),
    );
  });
});
