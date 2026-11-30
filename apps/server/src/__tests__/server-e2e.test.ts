import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDefaultOmpProject } from "@omp/core";
import { assertNoBundledPluginBinaries, listZipEntries } from "@omp/showcase-builder";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  computeAudioDualHashes,
  createWorkbenchServer,
  encodeStereo16BitWav,
  initializeSongDirectoryIfNeeded,
  parseWavBuffer,
  runPhaseInversionNullTest,
} from "../index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const workspaceRoot = path.resolve(__dirname, "..", "..", "..", "..");

describe("Sandboxed Local Server + Audio QC + Static Showcase E2E", () => {
  let tmpSongDir = "";
  let sessionToken = "";
  let appInstance: Awaited<ReturnType<typeof createWorkbenchServer>>["app"];

  beforeAll(async () => {
    tmpSongDir = await mkdtemp(path.join(os.tmpdir(), "omp-e2e-song-"));
    const srv = await createWorkbenchServer({
      workspaceRoot,
      songDir: tmpSongDir,
    });
    appInstance = srv.app;
    sessionToken = srv.sessionToken;
    await appInstance.ready();
  });

  afterAll(async () => {
    await appInstance?.close();
    if (tmpSongDir) {
      await rm(tmpSongDir, { recursive: true, force: true });
    }
  });

  it("enforces DNS Rebinding Host header & X-OMP-Token session security", async () => {
    const badHost = await appInstance.inject({
      method: "GET",
      url: "/api/project",
      headers: { host: "evil-rebinding.attacker.com" },
    });
    expect(badHost.statusCode).toBe(403);

    const noTokenPut = await appInstance.inject({
      method: "POST",
      url: "/api/handoff/midi",
      headers: { host: "127.0.0.1:4321" },
    });
    expect(noTokenPut.statusCode).toBe(401);
  });

  it("keeps pcmSha256 identical even when extra RIFF metadata chunk is appended to WAV", () => {
    const l = new Float32Array([0, 0.25, -0.25, 0.5]);
    const r = new Float32Array([0, -0.25, 0.25, -0.5]);
    const cleanWav = encodeStereo16BitWav(l, r, 48000);

    // Append dummy JUNK chunk at tail and update RIFF size
    const extraChunk = new Uint8Array([
      0x4a, 0x55, 0x4e, 0x4b, // "JUNK"
      0x04, 0x00, 0x00, 0x00,
      0xde, 0xad, 0xbe, 0xef,
    ]);
    const taggedWav = new Uint8Array(cleanWav.length + extraChunk.length);
    taggedWav.set(cleanWav, 0);
    taggedWav.set(extraChunk, cleanWav.length);
    new DataView(taggedWav.buffer).setUint32(4, taggedWav.length - 8, true);

    const h1 = computeAudioDualHashes(cleanWav);
    const h2 = computeAudioDualHashes(taggedWav);
    expect(h1.fileSha256).not.toBe(h2.fileSha256);
    expect(h1.pcmSha256).toBe(h2.pcmSha256);
    expect(parseWavBuffer(cleanWav).frameCount).toBe(4);
  });

  it("completes full MVP closed-loop: Theory -> Versioned MIDI Handoff -> FFmpeg/CrossCorr QC -> Static Showcase + ZIP", async () => {
    // 1. Read initialized project & theory
    const projRes = await appInstance.inject({
      method: "GET",
      url: "/api/project",
      headers: { host: "127.0.0.1:4321" },
    });
    expect(projRes.statusCode).toBe(200);
    const projJson = projRes.json();
    expect(projJson.theory.chords).toHaveLength(8);

    // 2. One-way versioned MIDI handoff (freezes composition)
    const handoffRes = await appInstance.inject({
      method: "POST",
      url: "/api/handoff/midi",
      headers: { host: "127.0.0.1:4321", "x-omp-token": sessionToken },
    });
    expect(handoffRes.statusCode).toBe(200);
    expect(handoffRes.json().midiRelativePath).toBe("handoff/v1/arrangement.mid");
    expect(handoffRes.json().handoff.compositionFrozen).toBe(true);

    // 3. Run Audio QC (WAV 0-sample cross-correlation + FFmpeg ebur128 + Opus dual True Peak)
    const qcRes = await appInstance.inject({
      method: "POST",
      url: "/api/qc/run",
      headers: {
        host: "127.0.0.1:4321",
        "x-omp-token": sessionToken,
        "content-type": "application/json",
      },
      payload: JSON.stringify({ targetProfile: "streaming-pop (-14 LUFS)" }),
    });
    expect(qcRes.statusCode).toBe(200);
    const qc = qcRes.json().qcReport;
    expect(qc.passed).toBe(true);
    expect(qc.stemsCheck.frameCountConsistent).toBe(true);
    expect(qc.stemsCheck.alignmentOffsetSamples).toBe(0);
    if (qc.ffmpegUsed) {
      expect(qc.masterInfo.integratedLufs).not.toBeNull();
      expect(qc.opusPreview.generated).toBe(true);
      expect(qc.opusPreview.truePeakDbtp).not.toBeNull();
    }

    // 4. Compile Single-Track Static Showcase & verify generated HTML + ZIP contents
    const buildRes = await appInstance.inject({
      method: "POST",
      url: "/api/showcase/build",
      headers: {
        host: "127.0.0.1:4321",
        "x-omp-token": sessionToken,
        "content-type": "application/json",
      },
      payload: JSON.stringify({}),
    });
    expect(buildRes.statusCode).toBe(200);
    const buildJson = buildRes.json();
    expect(buildJson.opennessBadge).toBe("100% Reproducible");
    expect(buildJson.qcPassed).toBe(true);

    // Fetch static HTML via server
    const pageRes = await appInstance.inject({
      method: "GET",
      url: "/showcase/index.html",
      headers: { host: "127.0.0.1:4321" },
    });
    expect(pageRes.statusCode).toBe(200);
    expect(pageRes.body).toContain("自由派乐理解剖视图");
    expect(pageRes.body).toContain("100% Reproducible");

    // Fetch & inspect generated open-pack ZIP
    const zipRes = await appInstance.inject({
      method: "GET",
      url: "/showcase/downloads/demo-open-song-open-pack.zip",
      headers: { host: "127.0.0.1:4321" },
    });
    expect(zipRes.statusCode).toBe(200);
    const entries = await listZipEntries(new Uint8Array(zipRes.rawPayload));
    expect(entries).toContain("CREDITS.md");
    expect(entries).toContain("LICENSE.txt");
    expect(entries).toContain("handoff/arrangement.mid");
    expect(entries).toContain("stems/01-drums.wav");

    // 5. Verify Default-Deny blocks badge when an unregistered sample appears in assets/samples/
    await writeFile(path.join(tmpSongDir, "assets", "samples", "mystery-loop.wav"), encodeStereo16BitWav( new Float32Array(100), new Float32Array(100)));
    const bomAfterUnreg = await appInstance.inject({
      method: "GET",
      url: "/api/bom",
      headers: { host: "127.0.0.1:4321" },
    });
    expect(bomAfterUnreg.json().report.opennessBadge).toBe("None");
    expect(bomAfterUnreg.json().unregistered).toContain("assets/samples/mystery-loop.wav");
    await rm(path.join(tmpSongDir, "assets", "samples", "mystery-loop.wav"), { force: true });
  }, 30000);

  it("completes Phase 2 flow: Ardour Seed + Anti-Overwrite + Read-Only Collect + Multitrack Opus + Null Test", async () => {
    // 1. Seed Ardour 8 session directory
    const seedRes = await appInstance.inject({
      method: "POST",
      url: "/api/handoff/ardour-seed",
      headers: {
        host: "127.0.0.1:4321",
        "x-omp-token": sessionToken,
        "content-type": "application/json",
      },
      payload: JSON.stringify({ drumMapTarget: "salamander-drumkit" }),
    });
    expect(seedRes.statusCode).toBe(200);
    expect(seedRes.json().sessionRelativePath).toContain(".ardour");

    // 2. Second seed attempt MUST return 409 Conflict (never overwrite existing DAW session)
    const overwriteAttempt = await appInstance.inject({
      method: "POST",
      url: "/api/handoff/ardour-seed",
      headers: {
        host: "127.0.0.1:4321",
        "x-omp-token": sessionToken,
        "content-type": "application/json",
      },
      payload: JSON.stringify({}),
    });
    expect(overwriteAttempt.statusCode).toBe(409);
    expect(overwriteAttempt.json().error).toBe("ARDOUR_SESSION_ALREADY_EXISTS");

    // 3. Read-only Ardour session collection discovers Sfizz & Surge XT open LV2 plugins -> 100% Reproducible
    const collectRes = await appInstance.inject({
      method: "POST",
      url: "/api/daw/ardour/collect",
      headers: { host: "127.0.0.1:4321", "x-omp-token": sessionToken },
    });
    expect(collectRes.statusCode).toBe(200);
    expect(collectRes.json().status).toBe("collected");
    expect(collectRes.json().discoveredPluginCount).toBeGreaterThanOrEqual(2);
    expect(collectRes.json().report.opennessBadge).toBe("100% Reproducible");

    // Repeat scan with identical content SHA-256 returns "unchanged"
    const repeatCollect = await appInstance.inject({
      method: "POST",
      url: "/api/daw/ardour/collect",
      headers: { host: "127.0.0.1:4321", "x-omp-token": sessionToken },
    });
    expect(repeatCollect.json().status).toBe("unchanged");

    // 4. Export .dawproject open package
    const dawProjRes = await appInstance.inject({
      method: "POST",
      url: "/api/handoff/dawproject",
      headers: {
        host: "127.0.0.1:4321",
        "x-omp-token": sessionToken,
        "content-type": "application/json",
      },
      payload: JSON.stringify({}),
    });
    expect(dawProjRes.statusCode).toBe(200);
    expect(dawProjRes.json().eligibleBadgeCeiling).toBe("Open Stems");

    // 5. Phase-Inversion Null Test (both API endpoint & drifted signal rejection)
    const nullRes = await appInstance.inject({
      method: "POST",
      url: "/api/repro/null-test",
      headers: {
        host: "127.0.0.1:4321",
        "x-omp-token": sessionToken,
        "content-type": "application/json",
      },
      payload: JSON.stringify({ thresholdDb: -60 }),
    });
    expect(nullRes.statusCode).toBe(200);
    expect(nullRes.json().reproduciblePassed).toBe(true);
    expect(nullRes.json().residualRmsDb).toBeLessThanOrEqual(-60);

    // Direct unit check on drifted/tampered audio failing Null Test
    const refWav = encodeStereo16BitWav(new Float32Array([0.5, -0.5, 0.25]), new Float32Array([0.5, -0.5, 0.25]));
    const driftedWav = encodeStereo16BitWav(new Float32Array([0.5, -0.35, 0.25]), new Float32Array([0.5, -0.5, 0.25]));
    const failedNull = runPhaseInversionNullTest(refWav, driftedWav, { thresholdDb: -60 });
    expect(failedNull.reproduciblePassed).toBe(false);

    // 6. Multitrack Opus Showcase + Album Index verification
    const showcaseRes = await appInstance.inject({
      method: "POST",
      url: "/api/showcase/build",
      headers: {
        host: "127.0.0.1:4321",
        "x-omp-token": sessionToken,
        "content-type": "application/json",
      },
      payload: JSON.stringify({}),
    });
    expect(showcaseRes.statusCode).toBe(200);
    expect(showcaseRes.json().opusStemCount).toBe(4);
    expect(showcaseRes.json().reproducibleZipGenerated).toBe(true);

    const masterZipRes = await appInstance.inject({
      method: "GET",
      url: "/showcase/downloads/demo-open-song-master-pack.zip",
      headers: { host: "127.0.0.1:4321" },
    });
    expect(masterZipRes.statusCode).toBe(200);
    const masterZipEntries = await listZipEntries(new Uint8Array(masterZipRes.rawPayload));
    expect(masterZipEntries).toContain("master/master.wav");
    expect(masterZipEntries).toContain("LICENSES/CC-BY-4.0.txt");
    expect(masterZipEntries).toContain("CREDITS.md");

    const reproZipRes = await appInstance.inject({
      method: "GET",
      url: "/showcase/downloads/demo-open-song-reproducible-source.zip",
      headers: { host: "127.0.0.1:4321" },
    });
    expect(reproZipRes.statusCode).toBe(200);
    const reproEntries = await listZipEntries(new Uint8Array(reproZipRes.rawPayload));
    expect(reproEntries).toContain("daw/ardour-session/demo-open-song.ardour");
    expect(reproEntries).toContain("daw/ardour-session/interchange/demo-open-song/midifiles/01-drums.mid");
    expect(reproEntries).toContain("reproducibility-manifest.json");
    expect(reproEntries).toContain("LICENSES/CC-BY-4.0.txt");
    expect(reproEntries).toContain("LICENSES/CC0-1.0.txt");

    // Verify REUSE LICENSES/ also persisted to song directory
    const diskReuseCcBy = await readFile(path.join(tmpSongDir, "LICENSES", "CC-BY-4.0.txt"), "utf-8");
    expect(diskReuseCcBy).toContain("SPDX-License-Identifier: CC-BY-4.0");

    const albumRes = await appInstance.inject({
      method: "GET",
      url: "/showcase/album.html",
      headers: { host: "127.0.0.1:4321" },
    });
    expect(albumRes.statusCode).toBe(200);
    expect(albumRes.body).toContain("开源音乐作品集");
  }, 45000);

  it("enforces anti-plugin-binary packaging guard and aggregates multi-song album catalog", async () => {
    expect(() =>
      assertNoBundledPluginBinaries(["daw/ardour-session/plugins/surge-xt.vst3/Contents/x86_64-win/Surge XT.vst3"]),
    ).toThrow(/PLUGIN_BINARY_PROHIBITED/);
    expect(() => assertNoBundledPluginBinaries(["assets/sfizz.dll"])).toThrow(/PLUGIN_BINARY_PROHIBITED/);

    const tmpAlbumDir = await mkdtemp(path.join(os.tmpdir(), "omp-album-e2e-"));
    try {
      const songADir = path.join(tmpAlbumDir, "01-morning-breeze");
      const songBDir = path.join(tmpAlbumDir, "02-midnight-neon");
      await mkdir(songADir, { recursive: true });
      await mkdir(songBDir, { recursive: true });

      await initializeSongDirectoryIfNeeded(songADir);
      await initializeSongDirectoryIfNeeded(songBDir);

      // Customize Song B metadata so album catalog distinguishes both tracks
      const projB = createDefaultOmpProject({
        id: "midnight-neon",
        title: "Midnight Neon Groove",
        artist: "Open Studio Collective",
        bpm: 124,
      });
      await writeFile(path.join(songBDir, "project.omp.json"), JSON.stringify(projB, null, 2));

      const albumSrv = await createWorkbenchServer({
        workspaceRoot,
        songDir: songADir,
        albumRootDir: tmpAlbumDir,
      });
      await albumSrv.app.ready();

      const buildRes = await albumSrv.app.inject({
        method: "POST",
        url: "/api/showcase/build",
        headers: {
          host: "127.0.0.1:4321",
          "x-omp-token": albumSrv.sessionToken,
          "content-type": "application/json",
        },
        payload: JSON.stringify({}),
      });
      expect(buildRes.statusCode).toBe(200);
      expect(buildRes.json().albumTrackCount).toBe(2);

      const albumHtmlRes = await albumSrv.app.inject({
        method: "GET",
        url: "/showcase/album.html",
        headers: { host: "127.0.0.1:4321" },
      });
      expect(albumHtmlRes.statusCode).toBe(200);
      expect(albumHtmlRes.body).toContain("2 首曲目");
      expect(albumHtmlRes.body).toContain("Midnight Neon Groove");
      expect(albumHtmlRes.body).toContain("../02-midnight-neon/index.html");

      await albumSrv.app.close();
    } finally {
      await rm(tmpAlbumDir, { recursive: true, force: true });
    }
  }, 45000);
});
