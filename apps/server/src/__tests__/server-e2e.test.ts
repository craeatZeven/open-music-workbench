import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listZipEntries } from "@omp/showcase-builder";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  computeAudioDualHashes,
  createWorkbenchServer,
  encodeStereo16BitWav,
  parseWavBuffer,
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
  }, 30000);
});
