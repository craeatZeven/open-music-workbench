import { mkdtemp, rm, mkdir, writeFile, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  LocalAssetLibraryStore,
  buildFreesoundOAuth2AuthorizeUrl,
  classifyFreesoundLicenseUrl,
  downloadFreesoundOriginalAsset,
  searchFreesoundSafeSamples,
  type FetchLike,
} from "../asset-library.js";
import { createWorkbenchServer } from "../server.js";

function createMockFreesoundFetch(): FetchLike {
  return async (input, init) => {
    const url = String(input);
    if (url.includes("/search/text/")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          results: [
            {
              id: 1001,
              name: "Rain Ambience 96bpm",
              username: "cc0_field",
              url: "https://freesound.org/s/1001/",
              license: "http://creativecommons.org/publicdomain/zero/1.0/",
              duration: 12.4,
              type: "wav",
              tags: ["rain", "ambient"],
            },
            {
              id: 1002,
              name: "Restricted NC Loop",
              username: "nc_user",
              url: "https://freesound.org/s/1002/",
              license: "https://creativecommons.org/licenses/by-nc/4.0/",
              duration: 4.0,
              type: "wav",
              tags: ["loop"],
            },
          ],
        }),
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    }
    if (url.includes("/sounds/1001/download/")) {
      expect(init?.headers?.["Authorization"]).toBe("Bearer mock-oauth-token");
      const bytes = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4, 5, 6, 7, 8]);
      return {
        ok: true,
        status: 200,
        json: async () => ({}),
        arrayBuffer: async () => bytes.buffer,
      };
    }
    if (url.includes("/sounds/1001/")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: 1001,
          name: "Rain Ambience 96bpm",
          username: "cc0_field",
          url: "https://freesound.org/s/1001/",
          license: "http://creativecommons.org/publicdomain/zero/1.0/",
          duration: 12.4,
          type: "wav",
          tags: ["rain", "ambient"],
        }),
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    }
    if (url.includes("/sounds/1002/")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: 1002,
          name: "Restricted NC Loop",
          username: "nc_user",
          url: "https://freesound.org/s/1002/",
          license: "https://creativecommons.org/licenses/by-nc/4.0/",
          duration: 4.0,
          type: "wav",
          tags: ["loop"],
        }),
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({}),
      arrayBuffer: async () => new ArrayBuffer(0),
    };
  };
}

describe("Phase 3 SQLite Local Asset Library Index & Freesound OAuth2 Safe Connector", () => {
  it("indexes cross-project local audio in SQLite with SHA-256 dedup, lockfile license enrichment, and Default-Deny for unknown files", async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "omp-lib-test-"));
    const dbPath = path.join(tmpRoot, "library.sqlite");
    const store = await LocalAssetLibraryStore.open(dbPath);
    try {
      const projA = path.join(tmpRoot, "song-a");
      const projB = path.join(tmpRoot, "song-b");
      await mkdir(path.join(projA, "assets/samples"), { recursive: true });
      await mkdir(path.join(projB, "assets/samples"), { recursive: true });

      const sharedWavBytes = new Uint8Array([82, 73, 70, 70, 10, 20, 30, 40]);
      const unknownWavBytes = new Uint8Array([82, 73, 70, 70, 99, 88, 77, 66]);
      await writeFile(path.join(projA, "assets/samples/piano_120bpm_C.wav"), sharedWavBytes);
      await writeFile(path.join(projB, "assets/samples/piano_copy.wav"), sharedWavBytes);
      await writeFile(path.join(projA, "assets/samples/mystery_drum.wav"), unknownWavBytes);

      await writeFile(
        path.join(projA, "assets.lock.json"),
        JSON.stringify({
          $schema: "https://open-music-workbench.org/schemas/assets.lock.v0.1.schema.json",
          lockVersion: "0.1.0",
          chosenProjectLicenses: { master: "CC-BY-4.0", composition: "CC0-1.0" },
          assets: [
            {
              id: "a1",
              relativePath: "assets/samples/piano_120bpm_C.wav",
              title: "Felt Piano Loop",
              author: "Open Pianist",
              sourceUrl: "https://example.org/piano",
              spdx: "CC0-1.0",
              category: "Public-Open",
              fileSha256: "0123456789abcdef0123456789abcdef",
              modified: false,
              licenseSnapshotAt: "2026-12-08T00:00:00Z",
            },
          ],
          plugins: [],
          stems: [],
        }),
      );

      await store.indexLocalDirectory(path.join(projA, "assets"), {
        projectRef: "song-a",
        lockFilePath: path.join(projA, "assets.lock.json"),
      });
      await store.indexLocalDirectory(path.join(projB, "assets"), {
        projectRef: "song-b",
      });

      const stats = store.getStats();
      // Shared SHA-256 deduplicated across song-a & song-b -> 2 unique records total
      expect(stats.totalAssets).toBe(2);
      expect(stats.byCategory["Public-Open"]).toBe(1);
      expect(stats.byCategory["Unknown"]).toBe(1);

      const cc0Hits = store.searchAssets({ spdx: "CC0-1.0" });
      expect(cc0Hits).toHaveLength(1);
      expect(cc0Hits[0]?.projectRefs.sort()).toEqual(["song-a", "song-b"]);
      expect(cc0Hits[0]?.bpm).toBe(120);
      expect(cc0Hits[0]?.musicalKey).toBe("C");

      const unknownHits = store.searchAssets({ query: "mystery" });
      expect(unknownHits).toHaveLength(1);
      expect(unknownHits[0]?.licenseCategory).toBe("Unknown");
    } finally {
      store.close();
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it("enforces CC0/CC-BY-only Freesound OAuth2 search & original download, blocking CC-BY-NC and indexing downloaded files in SQLite", async () => {
    expect(classifyFreesoundLicenseUrl("http://creativecommons.org/publicdomain/zero/1.0/").allowed).toBe(true);
    expect(classifyFreesoundLicenseUrl("https://creativecommons.org/licenses/by/4.0/").spdx).toBe("CC-BY-4.0");
    expect(classifyFreesoundLicenseUrl("https://creativecommons.org/licenses/by-nc/4.0/").allowed).toBe(false);

    const authUrl = buildFreesoundOAuth2AuthorizeUrl({ clientId: "cid-123", state: "st-9" });
    expect(authUrl).toContain("https://freesound.org/apiv2/oauth2/authorize/");
    expect(authUrl).toContain("client_id=cid-123");

    const mockFetch = createMockFreesoundFetch();
    const searched = await searchFreesoundSafeSamples({
      query: "rain",
      apiToken: "mock-token",
      fetchImpl: mockFetch,
    });
    expect(searched.candidates).toHaveLength(1);
    expect(searched.candidates[0]?.spdx).toBe("CC0-1.0");
    expect(searched.rejectedCount).toBe(1);

    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "omp-fs-test-"));
    const store = await LocalAssetLibraryStore.open(path.join(tmpRoot, "fs.sqlite"));
    try {
      const cacheDir = path.join(tmpRoot, "freesound-cache");
      const dl = await downloadFreesoundOriginalAsset({
        soundId: 1001,
        oauthAccessToken: "mock-oauth-token",
        cacheDir,
        libraryStore: store,
        projectRef: "rain-song",
        fetchImpl: mockFetch,
      });
      expect(dl.record.spdx).toBe("CC0-1.0");
      expect(dl.record.sourceKind).toBe("freesound-oauth2");
      const snap = await readFile(dl.licenseSnapshotPath, "utf-8");
      expect(snap).toContain("SPDX-License-Identifier: CC0-1.0");

      // CC-BY-NC sound MUST be rejected before download
      await expect(
        downloadFreesoundOriginalAsset({
          soundId: 1002,
          oauthAccessToken: "mock-oauth-token",
          cacheDir,
          libraryStore: store,
          fetchImpl: mockFetch,
        }),
      ).rejects.toThrow(/FREESOUND_LICENSE_REJECTED/);
    } finally {
      store.close();
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it("exposes /api/library/* and /api/theory/explain endpoints cleanly through sandboxed workbench server", async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "omp-srv-lib-"));
    const songDir = path.join(tmpRoot, "demo-song");
    const { app, sessionToken } = await createWorkbenchServer({
      workspaceRoot: tmpRoot,
      songDir,
      freesoundFetchImpl: createMockFreesoundFetch(),
    });
    const headers = { "x-omp-token": sessionToken };

    try {
      // 1. Theory Co-Pilot endpoint
      const thRes = await app.inject({
        method: "POST",
        url: "/api/theory/explain",
        headers,
        payload: { question: "为什么这里用 A7 副属和弦？" },
      });
      expect(thRes.statusCode).toBe(200);
      const thBody = thRes.json();
      expect(thBody.ok).toBe(true);
      expect(thBody.explanation.guardResult.passed).toBe(true);
      expect(thBody.explanation.answer).toContain("A7");

      // 2. Freesound download via OAuth2 -> CC0 allowed & indexed in SQLite
      const dlOk = await app.inject({
        method: "POST",
        url: "/api/library/freesound/download",
        headers,
        payload: { soundId: 1001, oauthAccessToken: "mock-oauth-token" },
      });
      expect(dlOk.statusCode).toBe(200);
      expect(dlOk.json().record.spdx).toBe("CC0-1.0");

      // 3. Freesound download via OAuth2 -> CC-BY-NC rejected with HTTP 403
      const dlBad = await app.inject({
        method: "POST",
        url: "/api/library/freesound/download",
        headers,
        payload: { soundId: 1002, oauthAccessToken: "mock-oauth-token" },
      });
      expect(dlBad.statusCode).toBe(403);
      expect(dlBad.json().error).toBe("FREESOUND_LICENSE_REJECTED");

      // 4. Query SQLite asset library endpoint
      const listRes = await app.inject({
        method: "GET",
        url: "/api/library/assets?q=rain",
        headers,
      });
      expect(listRes.statusCode).toBe(200);
      expect(listRes.json().assets).toHaveLength(1);
    } finally {
      await app.close();
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
