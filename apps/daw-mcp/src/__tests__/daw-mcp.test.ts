import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { exportProjectToMidi, type OmpProject, type ReaperBridgeProjectSnapshot } from "@omp/core";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createDawMcpServer, ReaperClient, resolveDefaultBridgeDir, SafePaths, validateRequestId } from "../index.js";

// The installer is a directly executable, dependency-free JS module.
// @ts-expect-error Standalone installer has no TypeScript declaration.
import { installReaperBridge } from "../../reaper-bridge/install-reaper-bridge.mjs";

let workspace: string;
let bridge: string;
let outputRoot: string;
let cleanups: (() => Promise<unknown>)[];

beforeEach(async () => {
  workspace = await mkdtemp(path.join(process.cwd(), ".daw-mcp-test-"));
  bridge = path.join(workspace, "bridge");
  outputRoot = path.join(workspace, "out");
  cleanups = [];
});

afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
  await rm(workspace, { recursive: true, force: true });
});

function session(framing: "line" | "length" = "line", options: { soundbanksDir?: string } = {}) {
  const input = new PassThrough(), output = new PassThrough(), stderr = new PassThrough();
  const server = createDawMcpServer({
    input, output, stderr, bridgeDir: bridge, workspaceRoot: workspace, outputRoot, ...options,
  });
  const responses = new Map<number, any>();
  let bytes = Buffer.alloc(0);
  let id = 0;
  let logs = "";
  stderr.on("data", (chunk: Buffer) => { logs += chunk.toString(); });
  output.on("data", (chunk: Buffer) => {
    bytes = Buffer.concat([bytes, chunk]);
    while (bytes.length) {
      let body: Buffer;
      if (framing === "line") {
        const end = bytes.indexOf(10);
        if (end < 0) return;
        body = bytes.subarray(0, end);
        bytes = bytes.subarray(end + 1);
      } else {
        const end = bytes.indexOf("\r\n\r\n");
        if (end < 0) return;
        const header = bytes.subarray(0, end).toString();
        const size = Number(header.match(/^Content-Length: (\d+)$/)?.[1]);
        if (bytes.length < end + 4 + size) return;
        body = bytes.subarray(end + 4, end + 4 + size);
        bytes = bytes.subarray(end + 4 + size);
      }
      const message = JSON.parse(body.toString());
      responses.set(message.id, message);
    }
  });

  function send(message: object) {
    const body = Buffer.from(JSON.stringify(message));
    if (framing === "length") {
      const header = "Content-Length: " + body.length + "\r\n\r\n";
      input.write(header.slice(0, 8));
      input.write(header.slice(8));
      const split = body.indexOf(0xe4);
      const boundary = split >= 0 ? split + 1 : Math.floor(body.length / 2);
      input.write(body.subarray(0, boundary));
      input.write(body.subarray(boundary));
    } else {
      input.write(Buffer.concat([body, Buffer.from("\n")]));
    }
  }

  async function request(method: string, params?: object) {
    const current = ++id;
    send({ jsonrpc: "2.0", id: current, method, params });
    const deadline = Date.now() + 5000;
    while (!responses.has(current) && Date.now() < deadline) await delay(5);
    const response = responses.get(current);
    if (!response) throw new Error("No response for " + method);
    expect(response.jsonrpc).toBe("2.0");
    responses.delete(current);
    return response;
  }

  async function tool(name: string, args: object = {}) {
    const response = await request("tools/call", { name, arguments: args });
    expect(response.error).toBeUndefined();
    const data = JSON.parse(response.result.content[0].text);
    return { data, isError: response.result.isError === true };
  }

  async function call(name: string, args: object = {}) {
    const response = await tool(name, args);
    expect(response.isError, JSON.stringify(response.data)).toBe(false);
    return response.data;
  }

  cleanups.push(() => server.close());
  return { request, tool, call, send, responses, logs: () => logs };
}

function sineWav() {
  const rate = 48000;
  const samples = rate / 2;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index++) {
    wav.writeInt16LE(Math.round(8192 * Math.sin(2 * Math.PI * 440 * index / rate)), 44 + index * 2);
  }
  return wav;
}

async function mockReaper() {
  const requests = path.join(bridge, "requests");
  const responses = path.join(bridge, "responses");
  await Promise.all([mkdir(requests, { recursive: true }), mkdir(responses, { recursive: true })]);
  let state: ReaperBridgeProjectSnapshot = { bpm: 120, title: "Untitled", tracks: [] };
  let stopped = false;
  const writes: { command: string; params: any }[] = [];
  const heartbeat = async () => writeFile(path.join(bridge, "status.json"), JSON.stringify({
    alive: true, timestampMs: Date.now(), reaperVersion: "mock", bpm: state.bpm, trackCount: state.tracks.length,
  }));
  await heartbeat();
  const run = (async () => {
    while (!stopped) {
      for (const file of await readdir(requests)) {
        if (!file.endsWith(".json")) continue;
        const { id, command, params } = JSON.parse(await readFile(path.join(requests, file), "utf8"));
        await rm(path.join(requests, file));
        let data: unknown = { action: params.action };
        if (command === "read_midi") data = state;
        else {
          writes.push({ command, params });
          if (command === "scan_fx") data = { plugins: ["VST3i: Sfizz", "VST3: Dragonfly Hall Reverb"] };
          if (command === "apply_fx_chain") data = { appliedTracks: [], skippedUntagged: [] };
          if (command === "render_audio") {
            const outputPath = path.join(params.outputDir, params.fileName);
            const wav = sineWav();
            await writeFile(outputPath, wav);
            data = { outputPath, sizeBytes: wav.length };
          }
          if (command === "sync_tracks") {
            let nextTracks: any[];
            if (params.appendTracks) {
              nextTracks = [
                ...state.tracks,
                ...params.tracks.map((track: any, i: number) => ({
                  ...track,
                  id: `${track.id}-appended-${i}`,
                  trackGuid: `{GUID-APP-${state.tracks.length + i}}`,
                  roleExplicit: true,
                })),
              ];
            } else {
              const tracks = new Map(state.tracks.map((track: any) => [track.trackGuid ?? track.id, track]));
              for (const track of params.tracks) {
                if (!params.onlyRoles || params.onlyRoles.includes(track.role)) {
                  const key = track.trackGuid ?? track.id;
                  const prev = tracks.get(key) as any;
                  tracks.set(key, {
                    ...track,
                    trackGuid: prev?.trackGuid ?? track.trackGuid ?? `{GUID-${track.id}}`,
                    roleExplicit: true,
                    notes: track.replaceRanges && prev ? [
                      ...prev.notes.filter((note: any) => !withinRanges(note, track.replaceRanges)),
                      ...track.notes.filter((note: any) => withinRanges(note, track.replaceRanges)),
                    ] : track.notes,
                  });
                }
              }
              nextTracks = [...tracks.values()];
            }
            const layout = params.appendTracks ? {} : {
              ...(params.title !== undefined ? { title: params.title } : {}),
              ...(params.bpm !== undefined ? { bpm: params.bpm } : {}),
              ...(params.timeSignature !== undefined ? { timeSignature: params.timeSignature } : {}),
              ...(params.markers !== undefined ? { markers: params.markers } : {}),
            };
            state = { ...state, ...layout, tracks: nextTracks };
            await heartbeat();
            data = { trackIds: params.tracks.map((track: { id: string }) => track.id) };
          }
        }
        const temporary = path.join(responses, id + ".tmp");
        await writeFile(temporary, JSON.stringify({ ok: true, data }));
        await rename(temporary, path.join(responses, id + ".json"));
      }
      await delay(5);
    }
  })();
  cleanups.push(async () => { stopped = true; await run; });
  return {
    state: () => state,
    setState: async (snapshot: ReaperBridgeProjectSnapshot) => { state = snapshot; await heartbeat(); },
    writes,
  };
}

it.each(["line", "length"] as const)("speaks MCP JSON-RPC over %s frames", async (mode) => {
  const rpc = session(mode);
  const protocolVersion = mode === "line" ? "2025-03-26" : "2024-11-05";
  const init = await rpc.request("initialize", { protocolVersion, clientInfo: { name: "音乐客户端" }, capabilities: {} });
  expect(init.result.protocolVersion).toBe(protocolVersion);
  rpc.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  expect((await rpc.request("ping")).result).toEqual({});
  const { result } = await rpc.request("tools/list");
  expect(result.tools.map(({ name }: { name: string }) => name)).toEqual([
    "daw_status", "daw_read_project", "daw_compose_genre", "daw_apply_technique", "daw_reharmonize_locked_melody",
    "daw_audit_and_fix", "daw_deconstruct_reference", "daw_track_fx_and_mix", "daw_transport", "daw_export_bundle",
    "daw_apply_genre_fx_chain", "daw_render_and_qc",
  ]);
  for (const tool of result.tools) {
    expect(tool.inputSchema.type).toBe("object");
    for (const entry of tool.inputSchema.required) expect(tool.inputSchema.properties).toHaveProperty(entry);
  }
  expect(result.tools[2].inputSchema.properties.genre.enum).toHaveLength(16);
  expect((await rpc.request("tools/call", { name: "unknown" })).error.code).toBe(-32602);
  expect((await rpc.request("tools/call", { name: "__proto__" })).error.code).toBe(-32602);
  expect((await rpc.tool("daw_compose_genre", { genre: "invalid" })).data.code).toBe("INVALID_ARGUMENTS");
  expect(rpc.responses.size).toBe(0);
  expect(rpc.logs()).toBe("");
});

it("round-trips a human-edited melody without writing to its track", async () => {
  const reaper = await mockReaper();
  const rpc = session();
  expect(await rpc.call("daw_status")).toMatchObject({ connected: true, reaperVersion: "mock", bridgeDir: bridge });
  const composed = await rpc.call("daw_compose_genre", {
    genre: "pop-modern", withLyrics: true, theme: "雨后的归途", lyrics: "雨 后 回 家", bpm: 103, mode: "minor",
    form: [{ kind: "Verse", name: "主歌", bars: 2 }, { kind: "Chorus", name: "副歌", bars: 2 }],
  });
  expect(composed.destination).toBe("reaper");
  expect(composed.lyricCount).toBeGreaterThan(0);
  expect(composed.sections.map((section: { barCount: number; keyMode: string }) =>
    [section.barCount, section.keyMode])).toEqual([[2, "minor"], [2, "minor"]]);
  const original = reaper.state();
  const melody = original.tracks.find((track) => track.role === "melody")!;
  expect(melody.ccEvents?.map((cc) => cc.controller)).toEqual(expect.arrayContaining([1, 11]));
  const edited = melody.notes.map((note, i) => i < 3
    ? { ...note, midi: note.midi + 1, durationTicks: note.durationTicks + 10, velocity: 98 } : note);
  await reaper.setState({ ...original, tracks: original.tracks.map((track) => track === melody ? { ...track, notes: edited } : track) });
  const read = await rpc.call("daw_read_project");
  expect(read.noteCount).toBeGreaterThan(edited.length);
  expect(read.sections.slice(0, 2).map((section: { name: string }) => section.name)).toEqual(["主歌", "副歌"]);
  expect(read.chords.length).toBeGreaterThan(0);
  const result = await rpc.call("daw_reharmonize_locked_melody", { style: "jazz-lofi" });
  expect(result.melodyPreserved).toBe(true);
  const write = reaper.writes.at(-1)!;
  expect(write.command).toBe("sync_tracks");
  expect(write.params.onlyRoles).toEqual(["bass", "harmony"]);
  expect(write.params.preserveExistingFx).toBe(true);
  expect(write.params.tracks.map((track: { role: string }) => track.role)).not.toContain("melody");
  expect(reaper.state().tracks.find((track) => track.id === melody.id)!.notes).toEqual(edited);
  expect(reaper.state().tracks.find((track) => track.role === "harmony")!.notes)
    .not.toEqual(original.tracks.find((track) => track.role === "harmony")!.notes);
});

it("runs techniques, arrangement repair, FX, mixer, transport and reference composition", async () => {
  const reaper = await mockReaper();
  const rpc = session();
  const offline = await rpc.call("daw_compose_genre", { genre: "pop-modern", offlineOnly: true });
  const draft: OmpProject = JSON.parse(await readFile(offline.projectPath, "utf8"));
  const referencePath = path.join(workspace, "reference.mid");
  await writeFile(referencePath, exportProjectToMidi(draft).midiBytes);
  const reference = await rpc.call("daw_deconstruct_reference", { midiPath: "reference.mid", composeOriginalToDaw: true });
  expect(reference.destination).toBe("reaper");
  expect(reference.originalityNote).toBeTruthy();
  expect(reaper.state().tracks.some((track) => track.notes.length > 0)).toBe(true);
  // Stale disk projectPath must default to saving files rather than overwriting live Reaper (P1-3).
  const diskTechnique = await rpc.call("daw_apply_technique", { technique: "inversion", projectPath: offline.projectPath });
  expect(diskTechnique).toMatchObject({ technique: "inversion", destination: "files" });
  expect(diskTechnique.rppPath).toBeTruthy();
  // Live Reaper project techniques sync back with surgical section replaceRange (P1-4).
  for (const technique of ["sequence", "inversion", "rhythmTransform", "antecedentConsequent", "secondaryDominant", "modalInterchange"]) {
    const result = await rpc.call("daw_apply_technique", { technique });
    expect(result).toMatchObject({ technique, destination: "reaper" });
    const syncedTrack = reaper.writes.at(-1)?.params.tracks?.[0];
    if (syncedTrack) expect(syncedTrack.replaceRange).toMatchObject({ startTick: expect.any(Number), endTick: expect.any(Number) });
  }
  const snapshot = reaper.state();
  const harmony = snapshot.tracks.find((track) => track.role === "harmony")!;
  const muddy = [28, 29].map((midi) => ({ midi, startTick: 0, durationTicks: 600, velocity: 80 }));
  await reaper.setState({ ...snapshot, tracks: snapshot.tracks.map((track) => track === harmony ? { ...track, notes: muddy } : track) });
  const fixed = await rpc.call("daw_audit_and_fix", { autoFix: true });
  expect(fixed.before.lowIntervals.length).toBeGreaterThan(0);
  expect(fixed.after.lowIntervals.length).toBeLessThan(fixed.before.lowIntervals.length);
  await rpc.call("daw_track_fx_and_mix", { track: 1, action: "add", name: "VST: ReaEQ" });
  expect(reaper.writes.at(-1)?.command).toBe("manage_fx");
  await rpc.call("daw_track_fx_and_mix", { track: 2, action: "set_mixer", volumeDb: -6, pan: 0.15,
    createSend: { track: "Reverb Bus", createIfMissing: true } });
  expect(reaper.writes.at(-1)?.command).toBe("set_mixer");
  await rpc.call("daw_transport", { action: "loop_bars", startBar: 2, endBar: 5 });
  expect(reaper.writes.at(-1)).toMatchObject({ command: "transport", params: { startBar: 2, endBar: 5 } });
});

it("falls back offline and exports a complete bundle with lyrics and expression", async () => {
  const rpc = session();
  expect((await rpc.call("daw_status")).connected).toBe(false);
  const draft = await rpc.call("daw_compose_genre", { genre: "pop-modern", withLyrics: true, theme: "星空" });
  expect(draft.destination).toBe("files");
  expect(await readFile(draft.rppPath, "utf8")).toContain("<REAPER_PROJECT");
  const bundle = await rpc.call("daw_export_bundle", { projectPath: draft.projectPath });
  expect(Object.keys(bundle.files)).toEqual([".rpp", ".mid", ".musicxml", ".ustx", ".ds"]);
  for (const file of Object.values(bundle.files) as string[]) {
    expect(path.isAbsolute(file)).toBe(true);
    expect((await readFile(file)).length).toBeGreaterThan(0);
  }
  const xml = await readFile(bundle.files[".musicxml"], "utf8");
  expect(xml).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>/);
  expect(xml).toContain("<lyric");
  const midi = await readFile(bundle.files[".mid"]);
  expect(midi.subarray(0, 4).toString()).toBe("MThd");
  expect(midi.includes(Buffer.from([0xb0, 1]))).toBe(true);
  expect(midi.includes(Buffer.from([0xb0, 11]))).toBe(true);
});

it("dry runs and installs the startup hook idempotently", async () => {
  const reaperDir = path.join(workspace, "REAPER");
  const dry = await installReaperBridge({ reaperDir, dryRun: true });
  expect(dry.startupChanged).toBe(true);
  await expect(readdir(reaperDir)).rejects.toMatchObject({ code: "ENOENT" });
  await mkdir(path.dirname(dry.startup), { recursive: true });
  const original = "-- 原有启动脚本\r\nlocal custom = true\r\n";
  await writeFile(dry.startup, original);
  const noStartup = await installReaperBridge({ reaperDir, noStartup: true });
  expect(noStartup.startup).toBeNull();
  expect(await readFile(dry.startup, "utf8")).toBe(original);
  const first = await installReaperBridge({ reaperDir });
  const startup = await readFile(first.startup, "utf8");
  expect(startup.startsWith(original)).toBe(true);
  expect(startup.match(/BEGIN OMP_REAPER_BRIDGE/g)).toHaveLength(1);
  expect((await installReaperBridge({ reaperDir })).startupChanged).toBe(false);
  expect(await readFile(first.startup, "utf8")).toBe(startup);
  expect(await readFile(first.bridge, "utf8")).toContain("r.defer(loop)");

  if (process.platform === "win32") {
    const asciiDir = await mkdtemp(path.join(process.env.PUBLIC ?? "C:\\Windows\\Temp", "omp-ascii-mirror-"));
    cleanups.push(() => rm(asciiDir, { recursive: true, force: true }));
    const mirrored = await installReaperBridge({ reaperDir, asciiMirrorDir: asciiDir });
    expect(mirrored.asciiMirror).toBe(path.join(asciiDir, "omp_reaper_bridge.lua"));
    expect(await readFile(mirrored.asciiMirror, "utf8")).toContain("r.defer(loop)");
    expect(await readFile(mirrored.startup, "utf8")).toContain(mirrored.asciiMirror.replaceAll("\\", "/"));
  }
});

it("rejects filesystem escapes, invalid IPC ids and clears timed-out requests", async () => {
  const rpc = session();
  for (const outside of ["../../outside", "C:\\Windows\\System32"]) {
    expect((await rpc.tool("daw_export_bundle", { outputDir: outside })).data.message).toMatch(/allowed roots/);
    expect((await rpc.tool("daw_deconstruct_reference", { midiPath: outside + "/test.mid" })).data.message).toMatch(/allowed roots/);
  }
  await mkdir(outputRoot);
  await symlink(bridge, path.join(outputRoot, "linked"), "junction");
  const draft = await rpc.call("daw_compose_genre", { genre: "pop-modern", offlineOnly: true });
  expect((await rpc.tool("daw_export_bundle", { projectPath: draft.projectPath, outputDir: "linked" })).isError).toBe(true);
  expect(() => validateRequestId("../escape")).toThrow(/Invalid IPC request ID/);
  await expect(new ReaperClient({ bridgeDir: bridge, makeId: () => "../escape" }).sendCommand("read_midi"))
    .rejects.toThrow(/Invalid IPC request ID/);
  const client = new ReaperClient({ bridgeDir: bridge });
  await expect(client.sendCommand("read_midi", {}, 30)).rejects.toThrow(/timed out/);
  expect(await readdir(path.join(bridge, "requests"))).toEqual([]);
  expect(await readdir(path.join(bridge, "responses"))).toEqual([]);
  await writeFile(path.join(bridge, "status.json"), "invalid JSON");
  expect((await client.getStatus()).connected).toBe(false);
});

it("protects untagged tracks, avoids silent overwrite, handles duplicate ids and non-ASCII Windows paths", async () => {
  const reaper = await mockReaper();
  const rpc = session();
  // Seed live Reaper with an untagged user "Piano" track, a "Reverb Bus", and a tagged melody track.
  const pianoNotes = [{ midi: 60, startTick: 0, durationTicks: 960, velocity: 90 }];
  await reaper.setState({
    bpm: 96,
    title: "User Session",
    tracks: [
      { id: "{PIANO}", trackGuid: "{PIANO}", name: "Piano", roleExplicit: false, notes: pianoNotes } as any,
      { id: "{BUS}", trackGuid: "{BUS}", name: "Reverb Bus", roleExplicit: false, notes: [] } as any,
      { id: "lead-1", trackGuid: "{LEAD}", name: "Lead Vocal", role: "melody", roleExplicit: true,
        notes: [{ id: "n1", midi: 64, startTick: 0, durationTicks: 960, velocity: 88, lyric: "风" }] } as any,
      // Duplicate OMP_ID tracks with distinct GUIDs (P1-6)
      { id: "dup-harm", trackGuid: "{HARM-A}", name: "Strings A", role: "harmony", roleExplicit: true,
        notes: [{ midi: 28, startTick: 0, durationTicks: 480, velocity: 80 }, { midi: 29, startTick: 0, durationTicks: 480, velocity: 80 }] } as any,
      { id: "dup-harm", trackGuid: "{HARM-B}", name: "Strings B", role: "harmony", roleExplicit: true,
        notes: [{ midi: 31, startTick: 0, durationTicks: 480, velocity: 80 }, { midi: 32, startTick: 0, durationTicks: 480, velocity: 80 }] } as any,
    ],
  });
  // P1-1 & P1-6: reharmonize must never overwrite untagged "Piano" or "Reverb Bus", and duplicate IDs preserve distinct GUIDs.
  const reharm = await rpc.call("daw_reharmonize_locked_melody", { style: "bright-pop" });
  expect(reharm.melodyPreserved).toBe(true);
  const reharmWrite = reaper.writes.at(-1)!;
  const writtenGuids = reharmWrite.params.tracks.map((t: any) => t.trackGuid);
  expect(writtenGuids).not.toContain("{PIANO}");
  expect(writtenGuids).not.toContain("{BUS}");
  expect(writtenGuids).toContain("{HARM-A}");
  expect(writtenGuids).toContain("{HARM-B}");
  expect((reaper.state().tracks.find((t: any) => t.trackGuid === "{PIANO}") as any).notes).toEqual(pianoNotes);

  // P1-2: compose on non-empty Reaper project defaults to append mode and preserves existing BPM & tracks.
  const appended = await rpc.call("daw_compose_genre", { genre: "pop-modern", bpm: 140 });
  expect(appended.destination).toBe("reaper");
  expect(appended.mode).toBe("append");
  expect(reaper.state().bpm).toBe(96);
  expect(reaper.state().tracks.some((t: any) => t.trackGuid === "{PIANO}")).toBe(true);
  // Explicit overwrite: true updates BPM/layout intentionally.
  const overwritten = await rpc.call("daw_compose_genre", { genre: "pop-modern", bpm: 132, overwrite: true });
  expect(overwritten.mode).toBe("overwrite");
  expect(reaper.state().bpm).toBe(132);

  // P1-7: non-ASCII LOCALAPPDATA on Windows resolves to a pure-ASCII bridge directory.
  if (process.platform === "win32") {
    const prevBridge = process.env.OMP_REAPER_BRIDGE_DIR;
    const prevLocal = process.env.LOCALAPPDATA;
    const prevPublic = process.env.PUBLIC;
    try {
      delete process.env.OMP_REAPER_BRIDGE_DIR;
      process.env.PUBLIC = "C:\\Users\\Public";
      process.env.LOCALAPPDATA = "C:\\Users\\测试中文用户\\AppData\\Local";
      const resolved = resolveDefaultBridgeDir();
      expect(/^[\x20-\x7e]+$/.test(resolved)).toBe(true);
    } finally {
      if (prevBridge !== undefined) process.env.OMP_REAPER_BRIDGE_DIR = prevBridge;
      if (prevPublic !== undefined) process.env.PUBLIC = prevPublic;
      else delete process.env.PUBLIC;
      if (prevLocal !== undefined) process.env.LOCALAPPDATA = prevLocal;
    }
  }

  // P1-8: SafePaths rejects filesystem roots, system directories, and Windows reserved device names.
  expect(() => new SafePaths(path.parse(workspace).root)).toThrow(/filesystem root/);
  if (process.platform === "win32") {
    expect(() => new SafePaths("C:\\Windows")).toThrow(/system directory/);
    expect((await rpc.tool("daw_export_bundle", { outputDir: "con" })).isError).toBe(true);
  }
});

it("ships the six Lua commands, undo and heartbeat loop", async () => {
  const file = fileURLToPath(new URL("../../reaper-bridge/omp_reaper_bridge.lua", import.meta.url));
  const script = await readFile(file, "utf8");
  for (const command of ["get_state", "read_midi", "sync_tracks", "set_mixer", "manage_fx", "transport"]) {
    expect(script).toContain(command + " = " + command);
  }
  for (const api of [
    "Undo_BeginBlock", "Undo_EndBlock", "r.defer(loop)", "pcall(tick_loop)",
    "status.json", "roleExplicit", "appendTracks", "replaceRange", "expiresAtMs", "is_ascii",
  ]) {
    expect(script).toContain(api);
  }
  const syntax = spawnSync("luac", ["-p", file], { cwd: workspace, encoding: "utf8" });
  if ((syntax.error as NodeJS.ErrnoException | undefined)?.code !== "ENOENT") {
    expect(syntax.status, syntax.stderr).toBe(0);
  }
});

function withinRanges(note: { startTick: number }, ranges: { startTick: number; endTick: number }[]) {
  return ranges.some(({ startTick, endTick }) => note.startTick >= startTick && note.startTick < endTick);
}

it("plans open plugins offline and loads detected plugins through live IPC", async () => {
  const rpc = session();
  const args = { genre: "pop-modern", roles: ["melody"] };
  expect(await rpc.call("daw_apply_genre_fx_chain", args)).toMatchObject({ destination: "offline-plan" });
  const reaper = await mockReaper();
  const result = await rpc.call("daw_apply_genre_fx_chain", args);
  expect(result.destination).toBe("reaper");
  expect(result.plan.tracks[0].resolvedInstrument).toBe("VST3i: Sfizz");
  expect(reaper.writes.map(({ command }) => command)).toEqual(["scan_fx", "apply_fx_chain"]);
  expect(reaper.writes[1]!.params.tracks[0].instrumentCandidates[0]).toBe("VST3i: Sfizz");
});

it("rejects unsafe render paths and measures a real WAV when FFmpeg is installed", async () => {
  const rpc = session();
  const reaper = await mockReaper();
  expect((await rpc.tool("daw_render_and_qc", { outputDir: "../outside" })).isError).toBe(true);
  expect((await rpc.tool("daw_render_and_qc", { fileName: "../outside.wav" })).isError).toBe(true);
  expect(reaper.writes).toEqual([]);
  const rendered = await rpc.call("daw_render_and_qc", { fileName: "tone.wav" });
  expect(path.basename(rendered.outputPath)).toBe("tone.wav");
  expect(rendered.sizeBytes).toBe(sineWav().length);
  expect(await readFile(rendered.outputPath)).toEqual(sineWav());
  if (rendered.qc.ffmpegAvailable) {
    expect(rendered.qc.integratedLufs).toBeGreaterThan(-20);
    expect(rendered.qc.lraLu).toBe(0);
    expect(rendered.qc.truePeakDbtp).toBeCloseTo(-12, 0);
  } else {
    expect(rendered.qc).toEqual({ ffmpegAvailable: false });
  }
});

async function setupTestSoundbanks() {
  const soundbanksDir = path.join(workspace, "soundbanks");
  const files = [
    "Salamander-Grand-Piano-v3/Salamander Grand Piano V3.sfz",
    "Discord-SFZ-GM-Bank/Discord GM/Melodic/034-Electric Bass (finger).sfz",
    "DrumGizmo-MuldjordKit/DrumGizmo/MuldjordKit/Stereo/DrumGizmo MuldjordKit.sfz",
    "DrumGizmo-MuldjordKit/DrumGizmo/MuldjordKit/Multi/Snare top.sfz",
    "VSCO-2-CE/ViolinEnsSusVib.sfz",
    "custom.sfz",
  ];
  for (const relative of files) {
    const full = path.join(soundbanksDir, ...relative.split("/"));
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, "<region>");
  }
  return soundbanksDir;
}

async function createOutsideSfz() {
  const outsideRoot = await mkdtemp(path.join(process.cwd(), ".daw-mcp-outside-"));
  cleanups.push(() => rm(outsideRoot, { recursive: true, force: true }));
  const outsideFile = path.join(outsideRoot, "evil.sfz");
  await writeFile(outsideFile, "<region>");
  return outsideFile;
}

it("auto-loads local SFZ soundbanks for genre FX chains, honors overrides and skip flags", async () => {
  const soundbanksDir = await setupTestSoundbanks();
  const reaper = await mockReaper();
  const rpc = session("line", { soundbanksDir });
  const result = await rpc.call("daw_apply_genre_fx_chain", { genre: "pop-modern", roles: ["melody", "drums"] });
  expect(result.destination).toBe("reaper");
  const [melody, drums] = result.plan.tracks;
  expect(melody.resolvedSfzPath.replace(/\\/g, "/"))
    .toBe(path.join(soundbanksDir, "Salamander-Grand-Piano-v3", "Salamander Grand Piano V3.sfz").replace(/\\/g, "/"));
  expect(melody.resolvedSfzLabel).toBe("Salamander Grand Piano V3");
  expect(drums.resolvedSfzPath.replace(/\\/g, "/")).toContain("/Stereo/DrumGizmo MuldjordKit.sfz");
  expect(drums.resolvedSfzPath).not.toContain("/Multi/");
  const appliedWrite = reaper.writes.at(-1)!;
  expect(appliedWrite.command).toBe("apply_fx_chain");
  expect(appliedWrite.params.tracks[0].sfzPath).toBe(melody.resolvedSfzPath);
  expect(appliedWrite.params.tracks[1].sfzPath).toBe(drums.resolvedSfzPath);

  const overridden = await rpc.call("daw_apply_genre_fx_chain", {
    genre: "pop-modern", roles: ["melody"], sfzOverrides: { melody: "custom.sfz" },
  });
  expect(overridden.plan.tracks[0].resolvedSfzPath.replace(/\\/g, "/").endsWith("/custom.sfz")).toBe(true);
  expect(overridden.plan.tracks[0].resolvedSfzLabel).toBe("custom");
  expect(reaper.writes.at(-1)!.params.tracks[0].sfzPath).toBe(overridden.plan.tracks[0].resolvedSfzPath);

  const disabled = await rpc.call("daw_apply_genre_fx_chain", {
    genre: "pop-modern", roles: ["melody"], autoLoadSfz: false,
  });
  expect(disabled.plan.tracks[0].resolvedSfzPath).toBeUndefined();
  expect(reaper.writes.at(-1)!.params.tracks[0]).not.toHaveProperty("sfzPath");

  const outsideFile = await createOutsideSfz();
  const writesBefore = reaper.writes.length;
  for (const sfzOverrides of [
    { melody: outsideFile },
    { melody: "../outside.sfz" },
    { melody: "custom.txt" },
    { melody: path.join(soundbanksDir, "missing.sfz") },
  ]) {
    const rejected = await rpc.tool("daw_apply_genre_fx_chain", {
      genre: "pop-modern", roles: ["melody"], sfzOverrides,
    });
    expect(rejected.isError).toBe(true);
    expect(rejected.data.code).toBe("INVALID_SFZ_PATH");
  }
  expect(reaper.writes.length).toBe(writesBefore);
});

it("loads an SFZ through daw_track_fx_and_mix load_sfz and blocks path escapes", async () => {
  const soundbanksDir = await setupTestSoundbanks();
  const reaper = await mockReaper();
  const rpc = session("line", { soundbanksDir });
  await rpc.call("daw_track_fx_and_mix", { track: 1, action: "load_sfz", sfzPath: "custom.sfz" });
  const write = reaper.writes.at(-1)!;
  expect(write.command).toBe("manage_fx");
  expect(write.params).toMatchObject({ track: 1, action: "load_sfz" });
  expect(path.resolve(write.params.sfzPath)).toBe(path.resolve(soundbanksDir, "custom.sfz"));

  await rpc.call("daw_track_fx_and_mix", { track: 2, action: "load_sfz", sfzPath: "custom.sfz", fxIndex: 0 });
  expect(reaper.writes.at(-1)!.params).toMatchObject({ track: 2, action: "load_sfz", fxIndex: 0 });

  const missing = await rpc.tool("daw_track_fx_and_mix", { track: 1, action: "load_sfz" });
  expect(missing.isError).toBe(true);
  expect(missing.data.code).toBe("INVALID_ARGUMENTS");

  const outsideFile = await createOutsideSfz();
  const writesBefore = reaper.writes.length;
  for (const sfzPath of [outsideFile, "../outside.sfz", "custom.wav", path.join(soundbanksDir, "missing.sfz")]) {
    const rejected = await rpc.tool("daw_track_fx_and_mix", { track: 1, action: "load_sfz", sfzPath });
    expect(rejected.isError).toBe(true);
    expect(rejected.data.code).toBe("INVALID_SFZ_PATH");
  }
  expect(reaper.writes.length).toBe(writesBefore);
});

it("ships Sfizz vst_chunk autoload helpers in the Lua bridge", async () => {
  const file = fileURLToPath(new URL("../../reaper-bridge/omp_reaper_bridge.lua", import.meta.url));
  const script = await readFile(file, "utf8");
  for (const token of [
    "string.pack", "string.unpack", "base64_encode", "base64_decode",
    "extract_sfizz_sfz_path", "patch_sfizz_vst3_chunk", "load_sfizz_sfz",
    "vst_chunk", "load_sfz", "sfzStatus", "preserved", "forceReloadSfz",
  ]) {
    expect(script).toContain(token);
  }
});

it("patches noncontiguous sections and preserves the melody and intervening sections", async () => {
  const reaper = await mockReaper();
  const rpc = session();
  await rpc.call("daw_compose_genre", { genre: "pop-modern", seed: 19 });
  const before = reaper.state();
  const { parseReaperBridgeStateToProject, getAllSectionTickBounds } = await import("@omp/core");
  const project = parseReaperBridgeStateToProject(before);
  const all = getAllSectionTickBounds(project);
  const targets = [all[0]!, all[2]!];
  const ranges = targets.map(({ startTick, endTick }) => ({ startTick, endTick }));
  const result = await rpc.call("daw_reharmonize_locked_melody", { sectionIds: targets.map(({ section }) => section.id) });
  expect(result.melodyPreserved).toBe(true);
  const written = reaper.writes.at(-1)!.params.tracks;
  expect(written.length).toBeGreaterThan(0);
  for (const track of written) {
    expect(track.role).not.toBe("melody");
    expect(track.replaceRanges).toEqual(ranges);
  }
  for (const track of before.tracks) {
    const after = reaper.state().tracks.find(({ id }) => id === track.id)!;
    if (track.role === "melody") expect(after).toEqual(track);
    else expect(after.notes.filter((note) => !withinRanges(note, ranges)))
      .toEqual(track.notes.filter((note) => !withinRanges(note, ranges)));
  }
});
