import { mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkbenchServer } from "../index.js";
import { applyGenreFxChainToReaper, scanReaperPlugins } from "../reaper-bridge.js";
import { scanLocalSoundbanks } from "../soundbank-manager.js";

const workspaceRoot = fileURLToPath(new URL("../../../../", import.meta.url));

type IpcRequest = { id: string; command: string; params: Record<string, any>; expiresAtMs: number };

const LIBRARY_FILES = [
  "Salamander-Grand-Piano-v3/Salamander Grand Piano V3.sfz",
  "VSCO-2-CE/ViolinEnsSusVib.sfz",
  "VSCO-2-CE/ViolaEnsSusVib.sfz",
  "VSCO-2-CE/ViolinEnsSusVib-KS.sfz",
  "VSCO-2-CE/Timpani.sfz",
  "DrumGizmo-MuldjordKit/DrumGizmo/MuldjordKit/Stereo/DrumGizmo MuldjordKit.sfz",
  "DrumGizmo-MuldjordKit/DrumGizmo/MuldjordKit/Multi/Snare top.sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Melodic/001-Acoustic Grand Piano.sfz",
];

describe("Phase 8 Sfizz SFZ autoload", () => {
  let temp: string;
  let songDir: string;
  let bridgeDir: string;
  let soundbanksDir: string;
  let outsideDir: string;
  let outsideFile: string;
  let session: Awaited<ReturnType<typeof createWorkbenchServer>>;
  let stopBridge: (() => Promise<void>) | undefined;
  let requests: IpcRequest[];

  beforeEach(async () => {
    temp = await mkdtemp(path.join(os.tmpdir(), "omp-phase8-"));
    songDir = path.join(temp, "song");
    bridgeDir = path.join(temp, "bridge");
    soundbanksDir = path.join(temp, "soundbanks");
    outsideDir = path.join(temp, "outside");
    outsideFile = path.join(outsideDir, "evil.sfz");
    await mkdir(songDir, { recursive: true });
    await mkdir(soundbanksDir, { recursive: true });
    await mkdir(outsideDir, { recursive: true });
    await writeFile(outsideFile, "<region>");
    for (const relative of LIBRARY_FILES) {
      const full = path.join(soundbanksDir, ...relative.split("/"));
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, "<region>");
    }
    await symlink(outsideDir, path.join(soundbanksDir, "linked"), "junction");
    await writeFile(path.join(soundbanksDir, "VSCO-2-CE", "notes.txt"), "not a soundbank");
    session = await createWorkbenchServer({
      workspaceRoot, songDir, reaperBridgeDir: bridgeDir, reaperHeartbeatMs: 30000, soundbanksDir,
    });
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

  async function startBridge() {
    const requestDir = path.join(bridgeDir, "requests");
    const responseDir = path.join(bridgeDir, "responses");
    await Promise.all([requestDir, responseDir].map((dir) => mkdir(dir, { recursive: true })));
    await writeFile(path.join(bridgeDir, "status.json"), JSON.stringify({
      alive: true, timestampMs: Date.now(), projectName: "Sfizz", bpm: 120, trackCount: 4,
    }));
    let running = true;
    const worker = (async () => {
      while (running) {
        for (const file of await readdir(requestDir)) {
          if (!file.endsWith(".json") || requests.some(({ id }) => id + ".json" === file)) continue;
          const request: IpcRequest = JSON.parse(await readFile(path.join(requestDir, file), "utf8"));
          requests.push(request);
          const data = request.command === "scan_fx"
            ? { plugins: ["VST3i: Sfizz", "VST3: Dragonfly Hall Reverb"], projectToken: "sfz-token" }
            : request.command === "apply_fx_chain"
              ? { appliedTracks: [], skippedUntagged: [] }
              : {};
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

  function post(url: string, payload?: Record<string, unknown>) {
    return session.app.inject({
      method: "POST", url, payload,
      headers: { host: "localhost", "X-OMP-Token": session.sessionToken },
    });
  }

  it("scans depth-4 DrumGizmo Stereo SFZ files while skipping symlink escapes", async () => {
    const files = await scanLocalSoundbanks(soundbanksDir);
    const relativePaths = files.map(({ relativePath }) => relativePath);
    expect(relativePaths).toContain("DrumGizmo-MuldjordKit/DrumGizmo/MuldjordKit/Stereo/DrumGizmo MuldjordKit.sfz");
    expect(relativePaths).toContain("DrumGizmo-MuldjordKit/DrumGizmo/MuldjordKit/Multi/Snare top.sfz");
    expect(relativePaths.some((item) => item.startsWith("linked/"))).toBe(false);
    expect(relativePaths).not.toContain("outside/evil.sfz");

    const listed = await session.app.inject({ url: "/api/soundbanks/local", headers: { host: "localhost" } });
    expect(listed.statusCode).toBe(200);
    expect(listed.json().files.map(({ relativePath }: { relativePath: string }) => relativePath))
      .toContain("DrumGizmo-MuldjordKit/DrumGizmo/MuldjordKit/Stereo/DrumGizmo MuldjordKit.sfz");
  });

  it("resolves SFZ paths through scanReaperPlugins and applyGenreFxChainToReaper", async () => {
    const calls: { command: string; params: Record<string, any> }[] = [];
    const client = {
      getStatus: async () => ({ connected: true, bridgeDir: "", ageMs: 0 }),
      sendCommand: async (command: string, params: Record<string, any> = {}) => {
        calls.push({ command, params });
        return command === "scan_fx"
          ? { plugins: ["VST3i: Sfizz", "VST3: Dragonfly Hall Reverb"], projectToken: "tok-1" }
          : { appliedTracks: [] };
      },
    } as unknown as Parameters<typeof applyGenreFxChainToReaper>[0];
    const normalizedDir = soundbanksDir.replace(/\\/g, "/");

    const scanned = await scanReaperPlugins(client, {
      genre: "pop-modern", roles: ["melody", "drums"], soundbanksDir,
    });
    expect(scanned.plan?.tracks[0]).toMatchObject({
      resolvedSfzPath: `${normalizedDir}/Salamander-Grand-Piano-v3/Salamander Grand Piano V3.sfz`,
      resolvedSfzLabel: "Salamander Grand Piano V3",
    });
    expect(scanned.plan?.tracks[1]?.resolvedSfzPath)
      .toBe(`${normalizedDir}/DrumGizmo-MuldjordKit/DrumGizmo/MuldjordKit/Stereo/DrumGizmo MuldjordKit.sfz`);

    calls.length = 0;
    const applied = await applyGenreFxChainToReaper(client, "classical-neoclassical", {
      roles: ["harmony", "drums"], soundbanksDir,
    });
    expect(applied.destination).toBe("reaper");
    expect(applied.plan.tracks[0]?.resolvedSfzPath).toBe(`${normalizedDir}/VSCO-2-CE/ViolinEnsSusVib.sfz`);
    expect(applied.plan.tracks[1]?.resolvedSfzPath).toBe(`${normalizedDir}/VSCO-2-CE/Timpani.sfz`);
    expect(calls.map(({ command }) => command)).toEqual(["scan_fx", "apply_fx_chain"]);
    expect(calls[1]!.params).toMatchObject({ expectedProject: "tok-1" });
    expect(calls[1]!.params.tracks[0].sfzPath).toBe(`${normalizedDir}/VSCO-2-CE/ViolinEnsSusVib.sfz`);
    expect(calls[1]!.params.tracks[1].sfzPath).toBe(`${normalizedDir}/VSCO-2-CE/Timpani.sfz`);

    calls.length = 0;
    const overridden = await applyGenreFxChainToReaper(client, "pop-modern", {
      roles: ["melody"], soundbanksDir, sfzOverrides: { melody: "VSCO-2-CE/ViolaEnsSusVib.sfz" },
    });
    expect(overridden.plan.tracks[0]?.resolvedSfzPath?.replace(/\\/g, "/"))
      .toBe(`${normalizedDir}/VSCO-2-CE/ViolaEnsSusVib.sfz`);
    expect(calls[1]!.params.tracks[0].sfzPath.replace(/\\/g, "/"))
      .toBe(`${normalizedDir}/VSCO-2-CE/ViolaEnsSusVib.sfz`);

    calls.length = 0;
    const disabled = await applyGenreFxChainToReaper(client, "pop-modern", {
      roles: ["melody"], soundbanksDir, autoLoadSfz: false,
    });
    expect(disabled.plan.tracks[0]?.resolvedSfzPath).toBeUndefined();
    expect(calls[1]!.params.tracks[0]).not.toHaveProperty("sfzPath");

    await expect(applyGenreFxChainToReaper(client, "pop-modern", {
      roles: ["melody"], soundbanksDir, sfzOverrides: { melody: "../outside/evil.sfz" },
    })).rejects.toThrow();
  });

  it("passes validated SFZ paths through the HTTP FX-chain routes and rejects escapes", async () => {
    await startBridge();
    const normalizedDir = soundbanksDir.replace(/\\/g, "/");

    const plugins = await session.app.inject({
      url: "/api/daw/reaper/plugins?genre=classical-neoclassical", headers: { host: "localhost" },
    });
    expect(plugins.statusCode).toBe(200);
    expect(plugins.json().plan.tracks.find((track: { role: string }) => track.role === "harmony")?.resolvedSfzPath)
      .toBe(`${normalizedDir}/VSCO-2-CE/ViolinEnsSusVib.sfz`);

    const applied = await post("/api/daw/reaper/apply-fx-chain", {
      genre: "pop-modern", roles: ["melody", "drums"],
    });
    expect(applied.statusCode).toBe(200);
    const applyRequest = requests.find(({ command }) => command === "apply_fx_chain")!;
    const tracks = applyRequest.params.tracks as Record<string, any>[];
    expect(tracks[0]!.sfzPath).toBe(`${normalizedDir}/Salamander-Grand-Piano-v3/Salamander Grand Piano V3.sfz`);
    expect(tracks[1]!.sfzPath).toBe(
      `${normalizedDir}/DrumGizmo-MuldjordKit/DrumGizmo/MuldjordKit/Stereo/DrumGizmo MuldjordKit.sfz`,
    );
    expect(tracks[1]!.sfzPath).not.toContain("/Multi/");

    const overridden = await post("/api/daw/reaper/apply-fx-chain", {
      genre: "pop-modern", roles: ["melody"], sfzOverrides: { melody: "VSCO-2-CE/ViolaEnsSusVib.sfz" },
    });
    expect(overridden.statusCode).toBe(200);
    const overrideRequest = requests.filter(({ command }) => command === "apply_fx_chain").at(-1)!;
    expect(overrideRequest.params.tracks[0].sfzPath.replace(/\\/g, "/"))
      .toBe(`${normalizedDir}/VSCO-2-CE/ViolaEnsSusVib.sfz`);
    expect(overridden.json().plan.tracks[0].resolvedSfzPath.replace(/\\/g, "/"))
      .toBe(`${normalizedDir}/VSCO-2-CE/ViolaEnsSusVib.sfz`);

    const disabled = await post("/api/daw/reaper/apply-fx-chain", {
      genre: "pop-modern", roles: ["melody"], autoLoadSfz: false,
    });
    expect(disabled.statusCode).toBe(200);
    const disabledRequest = requests.filter(({ command }) => command === "apply_fx_chain").at(-1)!;
    expect(disabledRequest.params.tracks[0]).not.toHaveProperty("sfzPath");

    const appliesBefore = requests.filter(({ command }) => command === "apply_fx_chain").length;
    for (const override of [
      outsideFile,
      "linked/evil.sfz",
      "../outside/evil.sfz",
      "VSCO-2-CE/ViolinEnsSusVib.sfz.bak",
      "VSCO-2-CE/notes.txt",
      path.join(soundbanksDir, "VSCO-2-CE", "missing.sfz"),
    ]) {
      const rejected = await post("/api/daw/reaper/apply-fx-chain", {
        genre: "pop-modern", roles: ["melody"], sfzOverrides: { melody: override },
      });
      expect(rejected.statusCode, override).toBe(400);
    }
    expect(requests.filter(({ command }) => command === "apply_fx_chain").length).toBe(appliesBefore);
  });
});
