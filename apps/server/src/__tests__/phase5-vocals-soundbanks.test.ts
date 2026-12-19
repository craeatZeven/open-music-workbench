import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDefaultOmpProject } from "@omp/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FetchLike } from "../asset-library.js";
import { createWorkbenchServer, type WorkbenchServerOptions } from "../server.js";
import { CURATED_DIRECT_SOUNDBANKS, downloadCuratedSoundbank } from "../soundbank-manager.js";
import { encodeStereo16BitWav } from "../wav-utils.js";

const workspaceRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const catalogEntry = CURATED_DIRECT_SOUNDBANKS.find((entry) => entry.id === "musescore-general-sf2")!;
const soundbankBytes = Buffer.from("mock SoundFont bytes");

describe("Phase 5 vocal rendering and local soundbank API", { timeout: 15_000 }, () => {
  let root: string;
  let songDir: string;
  let soundbanksDir: string;
  let server: Awaited<ReturnType<typeof createWorkbenchServer>> | undefined;
  const localHeaders = { host: "127.0.0.1:4321" };

  async function startServer(options: Partial<WorkbenchServerOptions> = {}) {
    server = await createWorkbenchServer({ workspaceRoot, songDir, soundbanksDir, ...options });
    return { app: server.app, headers: { ...localHeaders, "x-omp-token": server.sessionToken } };
  }

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "omp-phase5-"));
    songDir = path.join(root, "song");
    soundbanksDir = path.join(root, "soundbanks");
    for (const name of ["OMP_OPENUTAU_CLI", "OMP_DIFFSINGER_CLI", "Path", "PATH", "LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)"]) {
      vi.stubEnv(name, undefined);
    }
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await server?.app.close();
    server = undefined;
    await rm(root, { recursive: true, force: true });
  });

  it("reports engine availability and retains the local sandbox guards", async () => {
    const { app } = await startServer();
    const response = await app.inject({ url: "/api/vocals/engines", headers: localHeaders });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      openutau: { available: false, executablePath: null, zhGuide: expect.stringContaining("免费") },
      diffsinger: { available: false, executablePath: null, zhGuide: expect.stringContaining("免费") },
    });
    const badOrigin = await app.inject({
      url: "/api/soundbanks/local",
      headers: { ...localHeaders, origin: "https://example.com" },
    });
    expect(badOrigin.statusCode).toBe(403);
    for (const url of ["/api/vocals/render", "/api/soundbanks/download"]) {
      const missingToken = await app.inject({ method: "POST", url, headers: localHeaders });
      expect(missingToken.statusCode).toBe(401);
    }
  });

  it("writes both vocal projects and returns export-ready without external engines", async () => {
    const { app, headers } = await startServer();
    const response = await app.inject({ method: "POST", url: "/api/vocals/render", headers });
    expect(response.statusCode).toBe(200);
    const result = response.json();
    expect(result).toMatchObject({ ok: true, mode: "export-ready", boundCount: expect.any(Number) });
    expect(result.boundCount).toBeGreaterThan(0);
    expect(result).not.toHaveProperty("wavPath");
    expect(result.project.layers.find((layer: { role: string }) => layer.role === "melody").instrumentId)
      .toBe("synth:vocal-formant");
    expect(result.ustxPath).toMatch(/^exports\/vocals\/.+\.ustx$/);
    expect(result.dsPath).toMatch(/^exports\/vocals\/.+\.ds$/);
    expect(await readFile(path.join(songDir, result.ustxPath), "utf-8")).toContain("voice_parts:");
    const segments = JSON.parse(await readFile(path.join(songDir, result.dsPath), "utf-8"));
    expect(segments[0].ph_seq).toContain("ch en");
  });

  it("runs an injected vocal engine with the supplied project and publishes its WAV", async () => {
    const wav = encodeStereo16BitWav(new Float32Array([0, 0.25]), new Float32Array([0, 0.25]), 48000);
    const runner = vi.fn<NonNullable<WorkbenchServerOptions["vocalRenderRunner"]>>(async ({ inputPath, outputWavPath }) => {
      expect(inputPath).toMatch(/\.ds$/);
      expect(JSON.parse(await readFile(inputPath, "utf-8"))[0].ph_seq).toContain("y ue");
      await writeFile(outputWavPath, wav);
      return { ok: true };
    });
    const { app, headers } = await startServer({ vocalRenderRunner: runner });
    const project = createDefaultOmpProject();
    const melody = project.layers.find((layer) => layer.role === "melody")!;
    melody.notes[0]!.lyric = "月";

    const response = await app.inject({
      method: "POST", url: "/api/vocals/render", headers, payload: { project, engine: "diffsinger" },
    });
    expect(response.statusCode).toBe(200);
    const result = response.json();
    expect(result).toMatchObject({ ok: true, mode: "rendered", engine: "diffsinger" });
    expect(runner).toHaveBeenCalledOnce();
    expect(runner).toHaveBeenCalledWith(expect.objectContaining({ engine: "diffsinger" }));
    expect(await readFile(path.join(songDir, result.wavPath))).toEqual(Buffer.from(wav));
    expect(await readFile(path.join(songDir, result.ustxPath), "utf-8")).toContain("月");
    expect(await readdir(path.join(songDir, "exports", "vocals"))).toHaveLength(3);
  });

  it("keeps the exports available when the renderer fails after writing partial output", async () => {
    const { app, headers } = await startServer({
      vocalRenderRunner: async ({ outputWavPath }) => {
        await writeFile(outputWavPath, "partial");
        return { ok: false, message: "voicebank unavailable" };
      },
    });
    const response = await app.inject({ method: "POST", url: "/api/vocals/render", headers });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, mode: "export-ready", renderMessage: "voicebank unavailable" });
    expect(await readdir(path.join(songDir, "exports", "vocals"))).toHaveLength(2);
  });

  it("lists a missing library as empty and scans SF2/SFZ files up to five levels", async () => {
    const { app, headers } = await startServer();
    const missing = await app.inject({ url: "/api/soundbanks/local", headers });
    expect(missing.statusCode).toBe(200);
    expect(missing.json()).toMatchObject({ ok: true, soundbanksDir, files: [], catalog: CURATED_DIRECT_SOUNDBANKS });

    await mkdir(path.join(soundbanksDir, "one", "two", "three", "four", "five", "six"), { recursive: true });
    await writeFile(path.join(soundbanksDir, "root.SF2"), soundbankBytes);
    await writeFile(path.join(soundbanksDir, "one", "two", "three", "instrument.sfz"), "<region>");
    await writeFile(path.join(soundbanksDir, "one", "two", "three", "four", "level4.sfz"), "<region>");
    await writeFile(path.join(soundbanksDir, "one", "two", "three", "four", "five", "level5.sfz"), "<region>");
    await writeFile(path.join(soundbanksDir, "one", "two", "three", "four", "five", "six", "too-deep.sfz"), "<region>");
    await writeFile(path.join(soundbanksDir, "sample.wav"), "sample");
    const response = await app.inject({ url: "/api/soundbanks/local", headers });
    expect(response.json().files).toEqual([
      { relativePath: "one/two/three/four/five/level5.sfz", fileName: "level5.sfz", format: "sfz", sizeBytes: 8, modifiedAt: expect.any(String) },
      { relativePath: "one/two/three/four/level4.sfz", fileName: "level4.sfz", format: "sfz", sizeBytes: 8, modifiedAt: expect.any(String) },
      { relativePath: "one/two/three/instrument.sfz", fileName: "instrument.sfz", format: "sfz", sizeBytes: 8, modifiedAt: expect.any(String) },
      { relativePath: "root.SF2", fileName: "root.SF2", format: "sf2", sizeBytes: soundbankBytes.length, modifiedAt: expect.any(String) },
    ]);
  });

  it("downloads only curated direct IDs and computes SHA-256 from the stored bytes", async () => {
    const fetchImpl = vi.fn<FetchLike>(async () => new Response(soundbankBytes));
    const { app, headers } = await startServer({ soundbankFetchImpl: fetchImpl });
    for (const id of ["missing", "https://example.com/remote.sf2", "salamander-piano-sfz-info"]) {
      const rejected = await app.inject({ method: "POST", url: "/api/soundbanks/download", headers, payload: { id } });
      expect(rejected.statusCode).toBe(400);
    }
    expect(fetchImpl).not.toHaveBeenCalled();

    const downloaded = await app.inject({
      method: "POST", url: "/api/soundbanks/download", headers,
      payload: { id: catalogEntry.id, url: "https://example.com/unused.sf2" },
    });
    expect(downloaded.statusCode).toBe(200);
    const sha256 = createHash("sha256").update(soundbankBytes).digest("hex");
    const result = downloaded.json();
    expect(result).toMatchObject({ ok: true, entry: catalogEntry, sizeBytes: soundbankBytes.length, sha256 });
    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(catalogEntry.downloadUrl, expect.objectContaining({ redirect: "manual" }));
    expect(await readFile(path.join(soundbanksDir, result.relativePath))).toEqual(soundbankBytes);
  });

  it("follows allowed redirects and blocks unauthorized redirect URLs before sending a request", async () => {
    const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });
    const goodUrl = "https://raw.githubusercontent.com/example/soundbank/main/allowed.sf2";
    const fetchImpl = vi.fn<FetchLike>()
      .mockResolvedValueOnce(redirect(goodUrl))
      .mockResolvedValueOnce(new Response(soundbankBytes));
    const args = { id: catalogEntry.id, targetDir: soundbanksDir, fetchImpl };
    const result = await downloadCuratedSoundbank(args);
    expect(fetchImpl).toHaveBeenNthCalledWith(2, goodUrl, expect.objectContaining({ redirect: "manual" }));

    fetchImpl.mockClear();
    fetchImpl.mockResolvedValueOnce(redirect("https://example.com/outside.sf2"));
    await expect(downloadCuratedSoundbank(args)).rejects.toThrow("HTTPS 白名单");
    expect(fetchImpl).toHaveBeenCalledOnce();
    const unauthorizedResponse = new Response(soundbankBytes);
    Object.defineProperty(unauthorizedResponse, "url", { value: "http://github.com/file.sf2" });
    fetchImpl.mockResolvedValueOnce(unauthorizedResponse);
    await expect(downloadCuratedSoundbank(args)).rejects.toThrow("HTTPS 白名单");
    expect(await readFile(path.join(soundbanksDir, result.relativePath))).toEqual(soundbankBytes);
  });

  it("enforces the byte cap while streaming and removes the partial file", async () => {
    const fetchImpl: FetchLike = async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.enqueue(new Uint8Array([4, 5, 6]));
        controller.close();
      },
    }));
    await expect(downloadCuratedSoundbank({
      id: catalogEntry.id, targetDir: soundbanksDir, fetchImpl, maxBytes: 4,
    })).rejects.toThrow("4 字节限制");
    expect(await readdir(soundbanksDir)).toEqual([]);
  });

  it("streams allowed soundbanks and denies traversal, symlink escapes, and other file types", async () => {
    const { app, headers } = await startServer();
    await mkdir(path.join(soundbanksDir, "kits"), { recursive: true });
    await writeFile(path.join(soundbanksDir, "kits", "piano.sf2"), soundbankBytes);
    await writeFile(path.join(songDir, "outside.sf2"), "outside");
    await symlink(songDir, path.join(soundbanksDir, "linked"), "junction");
    const fetchFile = (relativePath: string) =>
      app.inject({ url: "/api/soundbanks/file?path=" + encodeURIComponent(relativePath), headers });

    const response = await fetchFile("kits/piano.sf2");
    expect(response.statusCode).toBe(200);
    expect(response.rawPayload).toEqual(soundbankBytes);
    expect(response.headers["content-type"]).toBe("application/octet-stream");
    for (const blocked of ["../song/outside.sf2", "kits\\..\\kits\\piano.sf2", "linked/outside.sf2", "piano.txt"]) {
      expect((await fetchFile(blocked)).statusCode).toBe(403);
    }
    expect((await fetchFile("missing.sf2")).statusCode).toBe(404);
  });
});
