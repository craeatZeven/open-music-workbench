import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { ReadableStream } from "node:stream/web";
import { AssetsLockSchema, type LicenseCategory } from "@omp/core";
import { sha256Hex } from "./wav-utils.js";

const AUDIO_EXTENSIONS = new Set([".wav", ".flac", ".ogg", ".opus", ".mp3", ".sf2", ".sfz"]);

export type IndexedAssetSourceKind = "local-scan" | "freesound-oauth2" | "registry-cache";

export interface IndexedAssetRecord {
  id: string;
  sha256: string;
  filePath: string;
  fileName: string;
  title: string;
  author: string;
  sourceUrl: string;
  sourceKind: IndexedAssetSourceKind;
  spdx: string;
  licenseCategory: LicenseCategory;
  bpm: number | null;
  musicalKey: string | null;
  durationSec: number | null;
  fileSizeBytes: number;
  tags: string[];
  projectRefs: string[];
  indexedAt: string;
}

export interface AssetLibrarySearchQuery {
  query?: string;
  licenseCategory?: LicenseCategory;
  spdx?: string;
  tag?: string;
  limit?: number;
}

export interface AssetLibraryStats {
  totalAssets: number;
  byCategory: Record<string, number>;
  bySourceKind: Record<string, number>;
  dbPath: string;
}

export interface FreesoundLicenseClassification {
  allowed: boolean;
  spdx: string;
  licenseCategory: LicenseCategory;
  reason: string;
}

export interface FreesoundSearchCandidate {
  id: number;
  name: string;
  username: string;
  url: string;
  licenseUrl: string;
  spdx: string;
  licenseCategory: LicenseCategory;
  allowed: boolean;
  durationSec: number;
  fileType: string;
  tags: string[];
  previewUrl?: string;
}

export type FetchLike = (
  input: string | URL,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string | URLSearchParams;
    redirect?: "manual";
    signal?: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  statusText?: string;
  url?: string;
  headers?: { get(name: string): string | null };
  body?: ReadableStream<Uint8Array> | null;
  json: () => Promise<unknown>;
  arrayBuffer: () => Promise<ArrayBuffer>;
  text?: () => Promise<string>;
}>;

/**
 * Classifies a Freesound license URL strictly per PRD §8.2 & open-audio-sources.yaml:
 * - Permits ONLY CC0-1.0 and CC-BY (3.0 / 4.0)
 * - Strictly rejects CC-BY-NC, Sampling+, and unknown licenses
 */
export function classifyFreesoundLicenseUrl(licenseUrl: string): FreesoundLicenseClassification {
  const lower = licenseUrl.trim().toLowerCase();
  if (lower.includes("creativecommons.org/publicdomain/zero/1.0")) {
    return {
      allowed: true,
      spdx: "CC0-1.0",
      licenseCategory: "Public-Open",
      reason: "CC0-1.0 公共领域，允许无限制用于开源音乐与分轨。",
    };
  }
  if (lower.includes("creativecommons.org/licenses/by-nc")) {
    return {
      allowed: false,
      spdx: "CC-BY-NC-4.0",
      licenseCategory: "Non-Free-NC",
      reason: "含非商用（NC）限制，违反自由文化开源音乐门禁，已自动拦截。",
    };
  }
  if (lower.includes("creativecommons.org/licenses/sampling+")) {
    return {
      allowed: false,
      spdx: "LicenseRef-CC-Sampling-Plus",
      licenseCategory: "Non-Free-NC",
      reason: "CC Sampling+ 属于已废弃非自由文化条款，已自动拦截。",
    };
  }
  if (lower.includes("creativecommons.org/licenses/by/4.0")) {
    return {
      allowed: true,
      spdx: "CC-BY-4.0",
      licenseCategory: "Permissive-Attr",
      reason: "CC-BY-4.0 允许商用与开源分轨（需在 CREDITS.md 保留 TASL 署名）。",
    };
  }
  if (lower.includes("creativecommons.org/licenses/by/3.0")) {
    return {
      allowed: true,
      spdx: "CC-BY-3.0",
      licenseCategory: "Permissive-Attr",
      reason: "CC-BY-3.0 允许商用与开源分轨（需在 CREDITS.md 保留 TASL 署名）。",
    };
  }
  return {
    allowed: false,
    spdx: "Unknown",
    licenseCategory: "Unknown",
    reason: `未能识别为经核验的 CC0/CC-BY 协议（${licenseUrl}），按 Default-Deny 拒绝。`,
  };
}

function inferTagsAndMetadataFromFileName(fileName: string): {
  tags: string[];
  bpm: number | null;
  musicalKey: string | null;
} {
  const stem = fileName.replace(/\.[^.]+$/, "");
  const bpmMatch = stem.match(/\b(\d{2,3})\s*bpm\b/i) ?? stem.match(/[_-](\d{2,3})bpm/i);
  const bpm = bpmMatch ? Number(bpmMatch[1]) : null;
  const keyMatch = stem.match(/(?:^|[_ -])([A-G][#b]?(?:m|maj|min)?)(?:$|[_ -])/);
  const musicalKey = keyMatch ? keyMatch[1]! : null;

  const tags = stem
    .toLowerCase()
    .split(/[^a-z0-9\u4e00-\u9fff]+/i)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !/^\d+$/.test(t));

  return {
    tags: [...new Set(tags)].slice(0, 10),
    bpm: bpm && bpm >= 40 && bpm <= 240 ? bpm : null,
    musicalKey,
  };
}

function safeParseJsonArray(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function rowToIndexedAsset(row: Record<string, unknown>): IndexedAssetRecord {
  return {
    id: String(row["id"] ?? ""),
    sha256: String(row["sha256"] ?? ""),
    filePath: String(row["file_path"] ?? ""),
    fileName: String(row["file_name"] ?? ""),
    title: String(row["title"] ?? ""),
    author: String(row["author"] ?? ""),
    sourceUrl: String(row["source_url"] ?? ""),
    sourceKind: (String(row["source_kind"] ?? "local-scan") as IndexedAssetSourceKind),
    spdx: String(row["spdx"] ?? "Unknown"),
    licenseCategory: (String(row["license_category"] ?? "Unknown") as LicenseCategory),
    bpm: typeof row["bpm"] === "number" ? row["bpm"] : null,
    musicalKey: typeof row["musical_key"] === "string" ? row["musical_key"] : null,
    durationSec: typeof row["duration_sec"] === "number" ? row["duration_sec"] : null,
    fileSizeBytes: typeof row["file_size_bytes"] === "number" ? row["file_size_bytes"] : 0,
    tags: safeParseJsonArray(row["tags"]),
    projectRefs: safeParseJsonArray(row["project_refs"]),
    indexedAt: String(row["indexed_at"] ?? ""),
  };
}

/**
 * Cross-project SQLite local sample & soundfont library backed by Node.js built-in `node:sqlite`
 * (zero native addons / zero external npm dependencies).
 */
export class LocalAssetLibraryStore {
  private readonly db: DatabaseSync;
  public readonly dbPath: string;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS indexed_assets (
        id TEXT PRIMARY KEY,
        sha256 TEXT NOT NULL UNIQUE,
        file_path TEXT NOT NULL,
        file_name TEXT NOT NULL,
        title TEXT NOT NULL,
        author TEXT NOT NULL,
        source_url TEXT NOT NULL,
        source_kind TEXT NOT NULL,
        spdx TEXT NOT NULL,
        license_category TEXT NOT NULL,
        bpm REAL,
        musical_key TEXT,
        duration_sec REAL,
        file_size_bytes INTEGER NOT NULL DEFAULT 0,
        tags TEXT NOT NULL DEFAULT '[]',
        project_refs TEXT NOT NULL DEFAULT '[]',
        indexed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_assets_category ON indexed_assets(license_category);
      CREATE INDEX IF NOT EXISTS idx_assets_spdx ON indexed_assets(spdx);
      CREATE INDEX IF NOT EXISTS idx_assets_filename ON indexed_assets(file_name);
    `);
  }

  public static async open(dbPath: string): Promise<LocalAssetLibraryStore> {
    if (dbPath !== ":memory:") {
      await mkdir(path.dirname(dbPath), { recursive: true });
    }
    return new LocalAssetLibraryStore(dbPath);
  }

  public upsertAsset(record: Omit<IndexedAssetRecord, "indexedAt"> & { indexedAt?: string }): IndexedAssetRecord {
    const now = record.indexedAt ?? new Date().toISOString();
    const existingRow = this.db
      .prepare("SELECT * FROM indexed_assets WHERE sha256 = ?")
      .get(record.sha256);

    const existing = existingRow ? rowToIndexedAsset(existingRow) : null;
    const mergedTags = [...new Set([...(existing?.tags ?? []), ...record.tags])];
    const mergedRefs = [...new Set([...(existing?.projectRefs ?? []), ...record.projectRefs])];

    // Preserve verified license metadata when re-indexing an identical SHA-256 file without lockfile context
    const effectiveCategory =
      record.licenseCategory === "Unknown" && existing && existing.licenseCategory !== "Unknown"
        ? existing.licenseCategory
        : record.licenseCategory;
    const effectiveSpdx =
      record.spdx === "Unknown" && existing && existing.spdx !== "Unknown"
        ? existing.spdx
        : record.spdx;

    const finalId = existing?.id || record.id;

    this.db
      .prepare(
        `INSERT INTO indexed_assets (
          id, sha256, file_path, file_name, title, author, source_url, source_kind,
          spdx, license_category, bpm, musical_key, duration_sec, file_size_bytes,
          tags, project_refs, indexed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(sha256) DO UPDATE SET
          file_path = excluded.file_path,
          file_name = excluded.file_name,
          title = excluded.title,
          author = excluded.author,
          source_url = excluded.source_url,
          source_kind = excluded.source_kind,
          spdx = excluded.spdx,
          license_category = excluded.license_category,
          bpm = COALESCE(excluded.bpm, indexed_assets.bpm),
          musical_key = COALESCE(excluded.musical_key, indexed_assets.musical_key),
          duration_sec = COALESCE(excluded.duration_sec, indexed_assets.duration_sec),
          file_size_bytes = excluded.file_size_bytes,
          tags = excluded.tags,
          project_refs = excluded.project_refs,
          indexed_at = excluded.indexed_at`,
      )
      .run(
        finalId,
        record.sha256,
        record.filePath,
        record.fileName,
        record.title,
        record.author,
        record.sourceUrl,
        record.sourceKind,
        effectiveSpdx,
        effectiveCategory,
        record.bpm,
        record.musicalKey,
        record.durationSec,
        record.fileSizeBytes,
        JSON.stringify(mergedTags),
        JSON.stringify(mergedRefs),
        now,
      );

    return {
      ...record,
      id: finalId,
      spdx: effectiveSpdx,
      licenseCategory: effectiveCategory,
      tags: mergedTags,
      projectRefs: mergedRefs,
      indexedAt: now,
    };
  }

  /**
   * Recursively indexes local audio/soundfont files across a song or shared sample folder,
   * automatically enriching license metadata from any sibling `assets.lock.json` while keeping
   * unregistered files strictly `Unknown` per Default-Deny.
   */
  public async indexLocalDirectory(
    dirPath: string,
    options?: { projectRef?: string; lockFilePath?: string },
  ): Promise<{ scannedCount: number; indexedAssets: IndexedAssetRecord[] }> {
    const lockFactsByBaseName = new Map<
      string,
      { title: string; author: string; sourceUrl: string; spdx: string; category: LicenseCategory }
    >();

    const candidateLockPath = options?.lockFilePath ?? path.join(dirPath, "assets.lock.json");
    try {
      const rawLock = await readFile(candidateLockPath, "utf-8");
      const lock = AssetsLockSchema.parse(JSON.parse(rawLock));
      for (const a of lock.assets) {
        const base = a.relativePath.replace(/\\/g, "/").split("/").pop()?.toLowerCase();
        if (base) {
          lockFactsByBaseName.set(base, {
            title: a.title,
            author: a.author,
            sourceUrl: a.sourceUrl,
            spdx: a.spdx,
            category: a.category,
          });
        }
      }
    } catch {
      // No lockfile in directory — default all unverified files to Unknown
    }

    const foundFiles: string[] = [];
    const walk = async (cur: string) => {
      let entries;
      try {
        entries = await readdir(cur, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        if (ent.name === "node_modules" || ent.name === ".git" || ent.name === "build" || ent.name === "dist") {
          continue;
        }
        const full = path.join(cur, ent.name);
        if (ent.isDirectory()) {
          await walk(full);
        } else if (ent.isFile()) {
          const ext = path.extname(ent.name).toLowerCase();
          if (AUDIO_EXTENSIONS.has(ext)) {
            foundFiles.push(full);
          }
        }
      }
    };
    await walk(dirPath);

    const indexedAssets: IndexedAssetRecord[] = [];
    for (const fullPath of foundFiles.sort()) {
      const bytes = new Uint8Array(await readFile(fullPath));
      const info = await stat(fullPath);
      const digest = sha256Hex(bytes);
      const fileName = path.basename(fullPath);
      const lockFact = lockFactsByBaseName.get(fileName.toLowerCase());
      const inferred = inferTagsAndMetadataFromFileName(fileName);

      const saved = this.upsertAsset({
        id: `lib-${digest.slice(0, 12)}`,
        sha256: digest,
        filePath: fullPath.replace(/\\/g, "/"),
        fileName,
        title: lockFact?.title ?? fileName.replace(/\.[^.]+$/, ""),
        author: lockFact?.author ?? "Unknown Local Author",
        sourceUrl: lockFact?.sourceUrl ?? `local://${fileName}`,
        sourceKind: "local-scan",
        spdx: lockFact?.spdx ?? "Unknown",
        licenseCategory: lockFact?.category ?? "Unknown",
        bpm: inferred.bpm,
        musicalKey: inferred.musicalKey,
        durationSec: null,
        fileSizeBytes: info.size,
        tags: inferred.tags,
        projectRefs: options?.projectRef ? [options.projectRef] : [],
      });
      indexedAssets.push(saved);
    }

    return {
      scannedCount: foundFiles.length,
      indexedAssets,
    };
  }

  public searchAssets(query: AssetLibrarySearchQuery = {}): IndexedAssetRecord[] {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (query.licenseCategory) {
      clauses.push("license_category = ?");
      params.push(query.licenseCategory);
    }
    if (query.spdx) {
      clauses.push("spdx = ?");
      params.push(query.spdx);
    }
    if (query.tag && query.tag.trim()) {
      clauses.push("LOWER(tags) LIKE ?");
      params.push(`%${query.tag.trim().toLowerCase()}%`);
    }
    if (query.query && query.query.trim()) {
      const pattern = `%${query.query.trim().toLowerCase()}%`;
      clauses.push(
        "(LOWER(title) LIKE ? OR LOWER(file_name) LIKE ? OR LOWER(author) LIKE ? OR LOWER(tags) LIKE ? OR LOWER(spdx) LIKE ?)",
      );
      params.push(pattern, pattern, pattern, pattern, pattern);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.max(1, Math.min(200, Math.floor(query.limit ?? 50)));
    params.push(limit);

    const rows = this.db
      .prepare(`SELECT * FROM indexed_assets ${whereSql} ORDER BY indexed_at DESC LIMIT ?`)
      .all(...params);
    return rows.map(rowToIndexedAsset);
  }

  public getStats(): AssetLibraryStats {
    const totalRow = this.db.prepare("SELECT COUNT(*) AS cnt FROM indexed_assets").get();
    const catRows = this.db
      .prepare("SELECT license_category, COUNT(*) AS cnt FROM indexed_assets GROUP BY license_category")
      .all();
    const kindRows = this.db
      .prepare("SELECT source_kind, COUNT(*) AS cnt FROM indexed_assets GROUP BY source_kind")
      .all();

    const byCategory: Record<string, number> = {};
    for (const r of catRows) {
      byCategory[String(r["license_category"])] = Number(r["cnt"] ?? 0);
    }
    const bySourceKind: Record<string, number> = {};
    for (const r of kindRows) {
      bySourceKind[String(r["source_kind"])] = Number(r["cnt"] ?? 0);
    }

    return {
      totalAssets: Number(totalRow?.["cnt"] ?? 0),
      byCategory,
      bySourceKind,
      dbPath: this.dbPath,
    };
  }

  public close(): void {
    this.db.close();
  }
}

// ==================== Freesound API v2 OAuth2 Connector (Safe CC0 / CC-BY Only) ====================

export function buildFreesoundOAuth2AuthorizeUrl(params: {
  clientId: string;
  state: string;
  redirectUri?: string;
}): string {
  const qs = new URLSearchParams({
    client_id: params.clientId,
    response_type: "code",
    state: params.state,
  });
  if (params.redirectUri) {
    qs.set("redirect_uri", params.redirectUri);
  }
  return `https://freesound.org/apiv2/oauth2/authorize/?${qs.toString()}`;
}

export async function exchangeFreesoundOAuth2Code(params: {
  clientId: string;
  clientSecret: string;
  code: string;
  fetchImpl?: FetchLike;
}): Promise<{ accessToken: string; refreshToken?: string; expiresInSec: number }> {
  const fetchFn: FetchLike = params.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  const body = new URLSearchParams({
    client_id: params.clientId,
    client_secret: params.clientSecret,
    grant_type: "authorization_code",
    code: params.code,
  });

  const resp = await fetchFn("https://freesound.org/apiv2/oauth2/access_token/", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!resp.ok) {
    throw new Error(`FREESOUND_OAUTH_FAILED: HTTP ${resp.status}`);
  }
  const data = (await resp.json()) as Record<string, unknown>;
  const accessToken = String(data["access_token"] ?? "");
  if (!accessToken) {
    throw new Error("FREESOUND_OAUTH_INVALID_RESPONSE: missing access_token");
  }
  return {
    accessToken,
    refreshToken: typeof data["refresh_token"] === "string" ? data["refresh_token"] : undefined,
    expiresInSec: Number(data["expires_in"] ?? 86400),
  };
}

export async function searchFreesoundSafeSamples(params: {
  query: string;
  apiToken: string;
  isOAuthBearer?: boolean;
  pageSize?: number;
  fetchImpl?: FetchLike;
}): Promise<{ candidates: FreesoundSearchCandidate[]; rejectedCount: number }> {
  const fetchFn: FetchLike = params.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  const qs = new URLSearchParams({
    query: params.query.trim(),
    filter: 'license:("Creative Commons 0" OR "Attribution")',
    fields: "id,name,username,url,license,duration,type,tags,previews",
    page_size: String(Math.max(1, Math.min(30, params.pageSize ?? 12))),
  });

  const authHeader = params.isOAuthBearer
    ? `Bearer ${params.apiToken}`
    : `Token ${params.apiToken}`;

  const resp = await fetchFn(`https://freesound.org/apiv2/search/text/?${qs.toString()}`, {
    method: "GET",
    headers: { Authorization: authHeader },
  });
  if (!resp.ok) {
    throw new Error(`FREESOUND_SEARCH_FAILED: HTTP ${resp.status}`);
  }

  const payload = (await resp.json()) as { results?: Array<Record<string, unknown>> };
  const rawResults = Array.isArray(payload.results) ? payload.results : [];

  const candidates: FreesoundSearchCandidate[] = [];
  let rejectedCount = 0;

  for (const r of rawResults) {
    const licenseUrl = String(r["license"] ?? "");
    const cls = classifyFreesoundLicenseUrl(licenseUrl);
    if (!cls.allowed) {
      rejectedCount += 1;
      continue;
    }
    const previews = (r["previews"] ?? {}) as Record<string, unknown>;
    candidates.push({
      id: Number(r["id"] ?? 0),
      name: String(r["name"] ?? `freesound-${r["id"]}`),
      username: String(r["username"] ?? "Freesound Author"),
      url: String(r["url"] ?? `https://freesound.org/s/${r["id"]}/`),
      licenseUrl,
      spdx: cls.spdx,
      licenseCategory: cls.licenseCategory,
      allowed: true,
      durationSec: Number(r["duration"] ?? 0),
      fileType: String(r["type"] ?? "wav"),
      tags: Array.isArray(r["tags"]) ? r["tags"].map(String) : [],
      previewUrl:
        typeof previews["preview-hq-ogg"] === "string"
          ? previews["preview-hq-ogg"]
          : typeof previews["preview-hq-mp3"] === "string"
            ? previews["preview-hq-mp3"]
            : undefined,
    });
  }

  return { candidates, rejectedCount };
}

/**
 * Downloads a verified CC0 / CC-BY original sample from Freesound using an OAuth2 Bearer token,
 * writes the original audio + LICENSE snapshot into `cacheDir`, and indexes it in SQLite.
 * Strictly blocks CC-BY-NC / Sampling+ BEFORE downloading.
 */
export async function downloadFreesoundOriginalAsset(params: {
  soundId: number;
  oauthAccessToken: string;
  cacheDir: string;
  libraryStore: LocalAssetLibraryStore;
  projectRef?: string;
  fetchImpl?: FetchLike;
}): Promise<{
  record: IndexedAssetRecord;
  audioFilePath: string;
  licenseSnapshotPath: string;
}> {
  const fetchFn: FetchLike = params.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  const headers = { Authorization: `Bearer ${params.oauthAccessToken}` };

  // 1. Fetch sound metadata first to enforce CC0 / CC-BY license guardrail before download
  const metaResp = await fetchFn(
    `https://freesound.org/apiv2/sounds/${params.soundId}/?fields=id,name,username,url,license,duration,type,tags`,
    { method: "GET", headers },
  );
  if (!metaResp.ok) {
    throw new Error(`FREESOUND_META_FAILED: HTTP ${metaResp.status}`);
  }
  const meta = (await metaResp.json()) as Record<string, unknown>;
  const licenseUrl = String(meta["license"] ?? "");
  const cls = classifyFreesoundLicenseUrl(licenseUrl);
  if (!cls.allowed) {
    throw new Error(`FREESOUND_LICENSE_REJECTED: ${cls.reason}`);
  }

  // 2. Download original high-resolution file (OAuth2 required by Freesound API v2)
  const dlResp = await fetchFn(`https://freesound.org/apiv2/sounds/${params.soundId}/download/`, {
    method: "GET",
    headers,
  });
  if (!dlResp.ok) {
    throw new Error(`FREESOUND_DOWNLOAD_FAILED: HTTP ${dlResp.status}`);
  }
  const audioBytes = new Uint8Array(await dlResp.arrayBuffer());
  const digest = sha256Hex(audioBytes);

  const rawName = String(meta["name"] ?? `freesound-${params.soundId}`);
  const safeBase = rawName.replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]+/g, "-").replace(/^-+|-+$/g, "") || `sound-${params.soundId}`;
  const ext = String(meta["type"] ?? "wav").replace(/[^a-z0-9]/gi, "").toLowerCase() || "wav";
  const fileName = `fs-${params.soundId}-${safeBase}.${ext}`;

  await mkdir(params.cacheDir, { recursive: true });
  const audioFilePath = path.join(params.cacheDir, fileName);
  const licenseSnapshotPath = path.join(params.cacheDir, `fs-${params.soundId}-LICENSE.txt`);

  const snapshotText = [
    `Title: ${rawName}`,
    `Author: ${String(meta["username"] ?? "Freesound Creator")}`,
    `Source: ${String(meta["url"] ?? `https://freesound.org/s/${params.soundId}/`)}`,
    `SPDX-License-Identifier: ${cls.spdx}`,
    `License-URL: ${licenseUrl}`,
    `SHA256: ${digest}`,
    `Captured-At: ${new Date().toISOString()}`,
  ].join("\n") + "\n";

  await writeFile(audioFilePath, audioBytes);
  await writeFile(licenseSnapshotPath, snapshotText, "utf-8");

  const tags = Array.isArray(meta["tags"]) ? meta["tags"].map(String) : [];
  const record = params.libraryStore.upsertAsset({
    id: `fs-${params.soundId}`,
    sha256: digest,
    filePath: audioFilePath.replace(/\\/g, "/"),
    fileName,
    title: rawName,
    author: String(meta["username"] ?? "Freesound Creator"),
    sourceUrl: String(meta["url"] ?? `https://freesound.org/s/${params.soundId}/`),
    sourceKind: "freesound-oauth2",
    spdx: cls.spdx,
    licenseCategory: cls.licenseCategory,
    bpm: null,
    musicalKey: null,
    durationSec: Number(meta["duration"] ?? 0) || null,
    fileSizeBytes: audioBytes.byteLength,
    tags,
    projectRefs: params.projectRef ? [params.projectRef] : [],
  });

  return { record, audioFilePath, licenseSnapshotPath };
}
