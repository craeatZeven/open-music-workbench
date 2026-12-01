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
  extractMusicDirectorPlanFromCliOutput,
  initializeSongDirectoryIfNeeded,
  parseWavBuffer,
  runPhaseInversionNullTest,
  runReleaseQualityControl,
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
    expect(qc.masterInfo.monoPhaseCorrelation).toBeGreaterThan(0.5);
    if (qc.ffmpegUsed) {
      expect(qc.masterInfo.integratedLufs).not.toBeNull();
      expect(qc.masterInfo.maxMomentaryLufs).not.toBeNull();
      expect(qc.masterInfo.maxShortTermLufs).not.toBeNull();
      expect(qc.masterInfo.plrLu).not.toBeNull();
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

  it("auto-collects Ardour saves via debounced read-only watcher, skips mid-write locks, and relativizes hardcoded paths", async () => {
    const watchSongDir = await mkdtemp(path.join(os.tmpdir(), "omp-watcher-e2e-"));
    const watchSrv = await createWorkbenchServer({
      workspaceRoot,
      songDir: watchSongDir,
      ardourDebounceMs: 40,
    });
    await watchSrv.app.ready();

    try {
      const ompBefore = await readFile(path.join(watchSongDir, "project.omp.json"), "utf-8");
      const ardourDir = path.join(watchSongDir, "daw", "ardour-session");
      await mkdir(ardourDir, { recursive: true });

      // 1. Simulate mid-write state (.pending file + truncated XML without </Session>)
      const pendingFile = path.join(ardourDir, "live.ardour.pending");
      const sessionFile = path.join(ardourDir, "live.ardour");
      await writeFile(pendingFile, "saving...");
      await writeFile(sessionFile, '<?xml version="1.0"?><Session version="7003" name="live">');

      let midWatcher: { active: boolean; autoCollectCount: number; skippedLockedCount: number } | undefined;
      for (let i = 0; i < 25; i++) {
        await new Promise((r) => setTimeout(r, 50));
        const midStateRes = await watchSrv.app.inject({
          method: "GET",
          url: "/api/daw/ardour/watcher",
          headers: { host: "127.0.0.1:4321" },
        });
        expect(midStateRes.statusCode).toBe(200);
        midWatcher = midStateRes.json().watcher;
        if (midWatcher && midWatcher.skippedLockedCount >= 1) break;
      }
      expect(midWatcher?.active).toBe(true);
      expect(midWatcher?.autoCollectCount).toBe(0);
      expect(midWatcher?.skippedLockedCount).toBeGreaterThanOrEqual(1);

      // 2. Remove .pending and perform burst writes with complete Ardour 8 XML containing a hardcoded Windows path
      await rm(pendingFile, { force: true });
      const validArdourXml = `<?xml version="1.0" encoding="UTF-8"?>
<Session version="7003" name="live" sample-rate="48000">
  <ProgramVersion created-with="Ardour 8.6" modified-with="Ardour 8.6"/>
  <Sources>
    <Source id="201" name="mystery-riff.wav" type="audio" origin="C:\\Users\\Producer\\Desktop\\mystery-riff.wav"/>
  </Sources>
  <Routes>
    <Route id="300" name="Master" default-type="audio">
      <PresentationInfo order="0" flags="MasterOut"/>
      <Processor id="301" name="Dragonfly Hall" active="1" type="lv2" unique-id="urn:dragonfly:hall"/>
    </Route>
    <Route id="400" name="01 - Drums" default-type="audio">
      <Processor id="401" name="Sfizz" active="1" type="lv2" unique-id="http://sfztools.github.io/sfizz"/>
      <Diskstream playlist="Drums.1" id="402" name="Drums"/>
    </Route>
  </Routes>
  <Playlists>
    <Playlist id="501" name="Drums.1" type="audio" orig-track-id="400">
      <Region id="601" name="riff" source-0="201"/>
    </Playlist>
  </Playlists>
  <UnusedPlaylists/>
</Session>`;

      await writeFile(sessionFile, validArdourXml);
      await writeFile(sessionFile, validArdourXml); // redundant burst write

      // Poll up to 1s for debounced watcher auto-collection to settle
      let settledWatcher: any = null;
      for (let attempt = 0; attempt < 20; attempt++) {
        await new Promise((r) => setTimeout(r, 50));
        const stRes = await watchSrv.app.inject({
          method: "GET",
          url: "/api/daw/ardour/watcher",
          headers: { host: "127.0.0.1:4321" },
        });
        settledWatcher = stRes.json().watcher;
        if (settledWatcher.autoCollectCount >= 1) break;
      }

      expect(settledWatcher.autoCollectCount).toBe(1);
      expect(settledWatcher.lastParsedSummary.hardcodedPathWarnings).toHaveLength(1);

      // Composition SSoT must remain 100% untouched by watcher
      const ompAfter = await readFile(path.join(watchSongDir, "project.omp.json"), "utf-8");
      expect(ompAfter).toBe(ompBefore);

      // Unregistered audio source inside .ardour MUST block badge on GET /api/bom too!
      const bomRes = await watchSrv.app.inject({
        method: "GET",
        url: "/api/bom",
        headers: { host: "127.0.0.1:4321" },
      });
      expect(bomRes.json().report.opennessBadge).toBe("None");
      expect(bomRes.json().unregistered).toContain("C:\\Users\\Producer\\Desktop\\mystery-riff.wav");

      // Relativize hardcoded Windows path via endpoint
      const relRes = await watchSrv.app.inject({
        method: "POST",
        url: "/api/daw/ardour/relativize-paths",
        headers: { host: "127.0.0.1:4321", "x-omp-token": watchSrv.sessionToken },
      });
      expect(relRes.statusCode).toBe(200);
      expect(relRes.json().rewrittenCount).toBe(1);
      const rewrittenXml = await readFile(sessionFile, "utf-8");
      expect(rewrittenXml).toContain('origin="mystery-riff.wav"');
      expect(rewrittenXml).not.toContain("C:\\Users\\Producer");
    } finally {
      await watchSrv.app.close();
      await rm(watchSongDir, { recursive: true, force: true });
    }
  }, 30000);

  it("extracts FFmpeg Opus pre-skip samples and maps >4 arbitrary stems into layer bus groups in showcase", async () => {
    const multiStemDir = await mkdtemp(path.join(os.tmpdir(), "omp-6stem-e2e-"));
    const multiSrv = await createWorkbenchServer({
      workspaceRoot,
      songDir: multiStemDir,
    });
    await multiSrv.app.ready();

    try {
      // Create 6 aligned stems across 5 layer roles (including 2 drum stems grouped into drums bus)
      const frames = 24000; // 0.5s @ 48kHz
      const stemDefs = [
        { id: "st-1", fileName: "01-kick.wav", layerRole: "drums" as const, amp: 0.2 },
        { id: "st-2", fileName: "02-snare.wav", layerRole: "drums" as const, amp: 0.15 },
        { id: "st-3", fileName: "03-bass.wav", layerRole: "bass" as const, amp: 0.2 },
        { id: "st-4", fileName: "04-pad.wav", layerRole: "harmony" as const, amp: 0.15 },
        { id: "st-5", fileName: "05-lead.wav", layerRole: "melody" as const, amp: 0.15 },
        { id: "st-6", fileName: "06-vocal.wav", layerRole: "vocal" as const, amp: 0.1 },
      ];

      const masterL = new Float32Array(frames);
      const masterR = new Float32Array(frames);
      const stemsPath = path.join(multiStemDir, "release", "v1.0", "stems");
      await rm(stemsPath, { recursive: true, force: true });
      await mkdir(stemsPath, { recursive: true });

      for (let idx = 0; idx < stemDefs.length; idx++) {
        const def = stemDefs[idx]!;
        const l = new Float32Array(frames);
        const r = new Float32Array(frames);
        const freq = 110 * (idx + 1);
        for (let i = 0; i < frames; i++) {
          const v = Math.sin((2 * Math.PI * freq * i) / 48000) * def.amp;
          l[i] = v;
          r[i] = v;
          masterL[i]! += v;
          masterR[i]! += v;
        }
        await writeFile(path.join(stemsPath, def.fileName), encodeStereo16BitWav(l, r, 48000));
      }
      await writeFile(
        path.join(multiStemDir, "release", "v1.0", "master.wav"),
        encodeStereo16BitWav(masterL, masterR, 48000),
      );

      const rawLock = JSON.parse(await readFile(path.join(multiStemDir, "assets.lock.json"), "utf-8"));
      rawLock.stems = stemDefs.map((d) => ({
        id: d.id,
        fileName: d.fileName,
        layerRole: d.layerRole,
        sourceAssetIds: [],
        sourcePluginIds: ["builtin-synth"],
        publishAsOpenStem: true,
        chosenLicense: "CC-BY-4.0",
      }));

      const putBom = await multiSrv.app.inject({
        method: "PUT",
        url: "/api/bom",
        headers: {
          host: "127.0.0.1:4321",
          "x-omp-token": multiSrv.sessionToken,
          "content-type": "application/json",
        },
        payload: JSON.stringify(rawLock),
      });
      expect(putBom.statusCode).toBe(200);

      const buildRes = await multiSrv.app.inject({
        method: "POST",
        url: "/api/showcase/build",
        headers: {
          host: "127.0.0.1:4321",
          "x-omp-token": multiSrv.sessionToken,
          "content-type": "application/json",
        },
        payload: JSON.stringify({}),
      });
      expect(buildRes.statusCode).toBe(200);
      expect(buildRes.json().opusStemCount).toBe(6);
      expect(buildRes.json().qcPassed).toBe(true);

      const dataJson = JSON.parse(
        await readFile(path.join(multiStemDir, "build", "showcase-dist", "showcase-data.json"), "utf-8"),
      );
      expect(dataJson.stemTracks).toHaveLength(6);
      expect(dataJson.busGroups).toHaveLength(5);
      const drumBus = dataJson.busGroups.find((g: any) => g.role === "drums");
      expect(drumBus.stemIds).toEqual(["st-1", "st-2"]);

      const qcJson = JSON.parse(
        await readFile(path.join(multiStemDir, "build", "qc-report.json"), "utf-8"),
      );
      if (qcJson.ffmpegUsed) {
        expect(qcJson.opusPreview.preSkipSamples).toBeGreaterThan(0);
        expect(dataJson.stemTracks[0].preSkipSamples).toBeGreaterThan(0);
      }

      const html = await readFile(path.join(multiStemDir, "build", "showcase-dist", "index.html"), "utf-8");
      expect(html).toContain('id="busGroupBar"');
      expect(html).toContain("WebAudio 硬件时钟零偏移锁相");
    } finally {
      await multiSrv.app.close();
      await rm(multiStemDir, { recursive: true, force: true });
    }
  }, 45000);

  it("flags inverted stereo mono-phase cancellation in QC and remaps drum notes on /api/handoff/midi", async () => {
    const phaseDir = await mkdtemp(path.join(os.tmpdir(), "omp-phase-e2e-"));
    const phaseSrv = await createWorkbenchServer({
      workspaceRoot,
      songDir: phaseDir,
    });
    await phaseSrv.app.ready();

    try {
      // 1. Out-of-phase stereo signal (L = +sin, R = -sin) -> monoPhaseCorrelation === -1 -> QC warning
      const frames = 24000;
      const l = new Float32Array(frames);
      const r = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        const v = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.25;
        l[i] = v;
        r[i] = -v;
      }
      const invertedWav = encodeStereo16BitWav(l, r, 48000);
      expect(parseWavBuffer(invertedWav).monoPhaseCorrelation).toBe(-1);

      const relDir = path.join(phaseDir, "release", "v1.0");
      const stemsDir = path.join(relDir, "stems");
      await rm(stemsDir, { recursive: true, force: true });
      await mkdir(stemsDir, { recursive: true });
      await writeFile(path.join(relDir, "master.wav"), invertedWav);
      await writeFile(path.join(stemsDir, "01-inverted.wav"), invertedWav);

      const qc = await runReleaseQualityControl({
        workspaceRoot,
        releaseDir: relDir,
      });
      expect(qc.masterInfo.monoPhaseCorrelation).toBe(-1);
      expect(qc.warnings.some((w) => w.includes("单声道反相抵消风险"))).toBe(true);

      // 2. Verify /api/handoff/midi respects explicit drumMapTarget (Kick 36 -> 35 for DrumGizmo CrocellKit)
      const proj = createDefaultOmpProject();
      proj.layers = proj.layers.map((layer) =>
        layer.role === "drums"
          ? {
              ...layer,
              notes: [{ id: "dr-kick-test", midi: 36, startTick: 0, durationTicks: 480, velocity: 100 }],
            }
          : layer,
      );
      const putRes = await phaseSrv.app.inject({
        method: "PUT",
        url: "/api/project",
        headers: {
          host: "127.0.0.1:4321",
          "x-omp-token": phaseSrv.sessionToken,
          "content-type": "application/json",
        },
        payload: JSON.stringify(proj),
      });
      expect(putRes.statusCode).toBe(200);

      const midiRes = await phaseSrv.app.inject({
        method: "POST",
        url: "/api/handoff/midi",
        headers: {
          host: "127.0.0.1:4321",
          "x-omp-token": phaseSrv.sessionToken,
          "content-type": "application/json",
        },
        payload: JSON.stringify({ drumMapTarget: "drumgizmo-crocell" }),
      });
      expect(midiRes.statusCode).toBe(200);
      expect(midiRes.json().drumMapTarget).toBe("drumgizmo-crocell");

      const noteMap = JSON.parse(
        await readFile(path.join(phaseDir, "handoff", "v1", "note-uuid-map.json"), "utf-8"),
      );
      const kickEntry = noteMap.find((e: any) => e.noteId === "dr-kick-test");
      expect(kickEntry?.midi).toBe(35);
    } finally {
      await phaseSrv.app.close();
      await rm(phaseDir, { recursive: true, force: true });
    }
  }, 30000);

  it("extracts CLI JSON plans and runs /api/agent/cli with injected Antigravity runner", async () => {
    // 1. Verify parser handles wrapped `{ result: "```json ... ```" }` CLI envelope
    const wrapped = JSON.stringify({
      type: "result",
      result:
        '```json\n{"reply":"已改成夜晚雨景和弦","appliedSummary":"更新雨夜和弦","operation":"update-active-section","bpm":88,"recommendedPalette":"felt-piano","sections":[{"name":"雨夜序曲","chords":["Dm9","G13","Cmaj9","A7"],"arrangementStyle":"flowing"}]}\n```',
    });
    const parsed = extractMusicDirectorPlanFromCliOutput(wrapped);
    expect(parsed.operation).toBe("update-active-section");
    expect(parsed.bpm).toBe(88);

    // 2. Verify /api/agent/cli/status + /api/agent/cli full server flow with injected runner
    const cliDir = await mkdtemp(path.join(os.tmpdir(), "omp-cli-agent-"));
    await initializeSongDirectoryIfNeeded(cliDir);
    const cliSrv = await createWorkbenchServer({
      workspaceRoot,
      songDir: cliDir,
      cliAgentRunner: async (input) => {
        expect(input.provider).toBe("agy");
        expect(input.prompt).toContain("把当前段落改成爵士雨夜");
        return {
          ok: true,
          provider: input.provider,
          plan: parsed,
          durationMs: 420,
        };
      },
    });
    await cliSrv.app.ready();

    try {
      const statusRes = await cliSrv.app.inject({
        method: "GET",
        url: "/api/agent/cli/status",
        headers: { host: "127.0.0.1:4321" },
      });
      expect(statusRes.statusCode).toBe(200);
      expect(statusRes.json().ok).toBe(true);
      expect(Array.isArray(statusRes.json().providers)).toBe(true);

      const postRes = await cliSrv.app.inject({
        method: "POST",
        url: "/api/agent/cli",
        headers: {
          host: "127.0.0.1:4321",
          "x-omp-token": cliSrv.sessionToken,
          "content-type": "application/json",
        },
        payload: JSON.stringify({
          provider: "agy",
          prompt: "把当前段落改成爵士雨夜",
          activeSectionId: "sec-intro",
        }),
      });
      expect(postRes.statusCode, postRes.body).toBe(200);
      const body = postRes.json();
      expect(body.ok).toBe(true);
      expect(body.provider).toBe("agy");
      expect(body.result.project.bpm).toBe(88);
      expect(body.result.project.chords.slice(0, 4).map((c: any) => c.symbol)).toEqual([
        "Dm9",
        "G13",
        "Cmaj9",
        "A7",
      ]);
    } finally {
      await cliSrv.app.close();
      await rm(cliDir, { recursive: true, force: true });
    }
  });
});
