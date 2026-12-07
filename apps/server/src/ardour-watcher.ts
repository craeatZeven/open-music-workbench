import { watch, type FSWatcher } from "node:fs";
import { mkdir, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import {
  buildArdourTakesManifest,
  parseArdourSessionXml,
  reconcileLockWithArdourSession,
  selectRecommendedTake,
  type ArdourTakesManifest,
  type AssetsLock,
  type ParsedArdourSession,
} from "@omp/core";
import { resolveSafeSubpath } from "./security.js";
import { sha256Hex } from "./wav-utils.js";

export interface ArdourReadOnlyCollectionResult {
  status: "collected" | "unchanged" | "skipped-locked" | "no-session";
  sessionRelativePath: string | null;
  sessionSha256: string | null;
  parsed?: ParsedArdourSession;
  updatedLock?: AssetsLock;
  discoveredPluginCount?: number;
  unregisteredArdourAudioSources?: string[];
  reason?: string;
}

/**
 * Strictly read-only Ardour session manifest collector:
 * - Skips collection safely if Ardour is mid-write (`.pending`, `.lock`, or incomplete XML)
 * - Uses content SHA-256 deduplication so unchanged saves do not trigger redundant work
 */
export async function collectArdourSessionReadOnly(params: {
  songDir: string;
  currentLock: AssetsLock;
  previousSessionSha256?: string;
}): Promise<ArdourReadOnlyCollectionResult> {
  const ardourDir = resolveSafeSubpath(params.songDir, "daw/ardour-session");
  let entries: string[];
  try {
    entries = await readdir(ardourDir);
  } catch {
    return { status: "no-session", sessionRelativePath: null, sessionSha256: null };
  }

  // Guard against mid-save / transient lock artifacts (P0-1e)
  if (entries.some((f) => f.endsWith(".pending") || f.endsWith(".lock"))) {
    return {
      status: "skipped-locked",
      sessionRelativePath: null,
      sessionSha256: null,
      reason: "检测到 Ardour 正在写入临时文件 (.pending / .lock)，已跳过半写态读取。",
    };
  }

  const ardourFile = entries.find((f) => f.endsWith(".ardour") && !f.endsWith(".bak"));
  if (!ardourFile) {
    return { status: "no-session", sessionRelativePath: null, sessionSha256: null };
  }

  const fullPath = path.join(ardourDir, ardourFile);
  const rawBytes = new Uint8Array(await readFile(fullPath));
  const sessionSha256 = sha256Hex(rawBytes);

  if (params.previousSessionSha256 && params.previousSessionSha256 === sessionSha256) {
    return {
      status: "unchanged",
      sessionRelativePath: `daw/ardour-session/${ardourFile}`,
      sessionSha256,
    };
  }

  const xmlText = new TextDecoder().decode(rawBytes);
  if (!xmlText.trimEnd().endsWith("</Session>")) {
    return {
      status: "skipped-locked",
      sessionRelativePath: `daw/ardour-session/${ardourFile}`,
      sessionSha256,
      reason: "Ardour 会话文件尚未完整落盘（缺少闭合 </Session>），等待下次稳定读取。",
    };
  }

  const parsed = parseArdourSessionXml(xmlText);
  const sessionRelativePath = `daw/ardour-session/${ardourFile}`;
  const reconciled = reconcileLockWithArdourSession(
    params.currentLock,
    parsed,
    sessionRelativePath,
  );

  return {
    status: "collected",
    sessionRelativePath,
    sessionSha256,
    parsed,
    updatedLock: reconciled.updatedLock,
    discoveredPluginCount: reconciled.discoveredPluginCount,
    unregisteredArdourAudioSources: reconciled.unregisteredArdourAudioSources,
  };
}

export interface ArdourParsedSummary {
  sessionName: string;
  formatVersion: number;
  modifiedWith?: string;
  routeCount: number;
  sourceCount: number;
  totalTakePlaylists: number;
  takesManifest: ArdourTakesManifest;
  takeRecommendations: Array<{
    routeId: string;
    trackName: string;
    recommendedPlaylistName: string | null;
    reason: string;
  }>;
  routes: Array<{
    id: string;
    name: string;
    isMaster: boolean;
    takePlaylistsCount: number;
    processorNames: string[];
    downstreamRouteNames: string[];
  }>;
  hardcodedPathWarnings: string[];
}

export function summarizeParsedArdourSession(parsed: ParsedArdourSession): ArdourParsedSummary {
  const takesManifest = buildArdourTakesManifest(parsed);
  const takeRecommendations = takesManifest.trackGroups.map((group) => {
    const rec = selectRecommendedTake(group);
    return {
      routeId: group.routeId,
      trackName: group.trackName,
      recommendedPlaylistName: rec.recommended?.playlistName ?? null,
      reason: rec.reason,
    };
  });
  return {
    sessionName: parsed.sessionName,
    formatVersion: parsed.formatVersion,
    modifiedWith: parsed.modifiedWith,
    routeCount: parsed.routes.length,
    sourceCount: parsed.sources.length,
    totalTakePlaylists: parsed.routes.reduce((sum, r) => sum + r.takePlaylistsCount, 0),
    takesManifest,
    takeRecommendations,
    routes: parsed.routes.map((r) => ({
      id: r.id,
      name: r.name,
      isMaster: r.isMaster,
      takePlaylistsCount: r.takePlaylistsCount,
      processorNames: r.processors.map((p) => p.name),
      downstreamRouteNames: r.downstreamRouteNames,
    })),
    hardcodedPathWarnings: parsed.hardcodedPathWarnings,
  };
}

export interface ArdourWatcherState {
  active: boolean;
  watchedDirectory: string;
  debounceMs: number;
  autoCollectCount: number;
  skippedLockedCount: number;
  unchangedCount: number;
  lastStatus: ArdourReadOnlyCollectionResult["status"] | "idle" | "error";
  lastSessionSha256: string | null;
  lastCollectedAt: string | null;
  lastError: string | null;
  lastParsedSummary: ArdourParsedSummary | null;
}

export interface DebouncedArdourWatcher {
  getState: () => ArdourWatcherState;
  syncSessionSha256: (sha256: string | null, parsed?: ParsedArdourSession) => void;
  triggerCheckNow: () => Promise<void>;
  close: () => Promise<void>;
}

const MAX_LOCKED_RETRIES = 5;

/**
 * Starts a debounced, strictly read-only filesystem watcher over `<songDir>/daw`
 * (PRD §2.2 & §7 Phase 2):
 * - Coalesces bursty DAW save events via `debounceMs`
 * - Safely skips transient `.pending` / `.lock` / incomplete XML states and retries once unlocked
 * - Deduplicates via content SHA-256 so redundant saves do not rewrite BOM reports
 * - Never writes to `daw/` or `project.omp.json` (Composition SSoT remains untouched)
 */
export async function startDebouncedArdourWatcher(params: {
  songDir: string;
  debounceMs?: number;
  readCurrentLock: () => Promise<AssetsLock>;
  onCollected: (result: ArdourReadOnlyCollectionResult) => Promise<void>;
}): Promise<DebouncedArdourWatcher> {
  const debounceMs = Math.max(30, params.debounceMs ?? 250);
  const dawRootDir = resolveSafeSubpath(params.songDir, "daw");
  await mkdir(dawRootDir, { recursive: true });

  const state: ArdourWatcherState = {
    active: false,
    watchedDirectory: "daw/ardour-session",
    debounceMs,
    autoCollectCount: 0,
    skippedLockedCount: 0,
    unchangedCount: 0,
    lastStatus: "idle",
    lastSessionSha256: null,
    lastCollectedAt: null,
    lastError: null,
    lastParsedSummary: null,
  };

  let closed = false;
  let fsWatcher: FSWatcher | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<void> | null = null;
  let rerunRequested = false;
  let lockedRetryCount = 0;

  const scheduleFlush = (delay = debounceMs) => {
    if (closed) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void runSerializedFlush();
    }, delay);
    debounceTimer.unref?.();
  };

  const executeSingleCheck = async (): Promise<void> => {
    if (closed) return;
    try {
      const currentLock = await params.readCurrentLock();
      const res = await collectArdourSessionReadOnly({
        songDir: params.songDir,
        currentLock,
        previousSessionSha256: state.lastSessionSha256 ?? undefined,
      });
      state.lastStatus = res.status;
      state.lastError = null;

      if (res.status === "collected" && res.updatedLock) {
        lockedRetryCount = 0;
        state.lastSessionSha256 = res.sessionSha256;
        state.autoCollectCount += 1;
        state.lastCollectedAt = new Date().toISOString();
        if (res.parsed) {
          state.lastParsedSummary = summarizeParsedArdourSession(res.parsed);
        }
        await params.onCollected(res);
      } else if (res.status === "skipped-locked") {
        state.skippedLockedCount += 1;
        if (lockedRetryCount < MAX_LOCKED_RETRIES && !closed) {
          lockedRetryCount += 1;
          scheduleFlush(debounceMs);
        }
      } else {
        lockedRetryCount = 0;
        if (res.status === "unchanged") {
          state.unchangedCount += 1;
        }
      }
    } catch (err) {
      state.lastStatus = "error";
      state.lastError = err instanceof Error ? err.message : String(err);
    }
  };

  const runSerializedFlush = async (): Promise<void> => {
    if (closed) return;
    if (inFlight) {
      rerunRequested = true;
      return inFlight;
    }
    inFlight = (async () => {
      do {
        rerunRequested = false;
        await executeSingleCheck();
      } while (rerunRequested && !closed);
    })().finally(() => {
      inFlight = null;
    });
    return inFlight;
  };

  const shouldReactToFilename = (filename: string | Buffer | null): boolean => {
    if (!filename) return true;
    const norm = String(filename).replace(/\\/g, "/").toLowerCase();
    // Ignore high-frequency peak/waveform cache and backup files
    if (
      norm.includes("/peaks/") ||
      norm.endsWith(".peak") ||
      norm.endsWith(".bak") ||
      norm.endsWith(".tmp")
    ) {
      return false;
    }
    return (
      norm.includes("ardour-session") ||
      norm.endsWith(".ardour") ||
      norm.endsWith(".pending") ||
      norm.endsWith(".lock")
    );
  };

  try {
    fsWatcher = watch(dawRootDir, { recursive: true, persistent: false }, (_event, filename) => {
      if (shouldReactToFilename(filename)) {
        scheduleFlush();
      }
    });
    state.active = true;
  } catch {
    try {
      fsWatcher = watch(dawRootDir, { persistent: false }, (_event, filename) => {
        if (shouldReactToFilename(filename)) {
          scheduleFlush();
        }
      });
      state.active = true;
    } catch (err) {
      state.active = false;
      state.lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    getState: () => ({ ...state }),
    syncSessionSha256: (sha256: string | null, parsed?: ParsedArdourSession) => {
      state.lastSessionSha256 = sha256;
      lockedRetryCount = 0;
      if (parsed) {
        state.lastParsedSummary = summarizeParsedArdourSession(parsed);
      }
    },
    triggerCheckNow: async () => {
      await runSerializedFlush();
    },
    close: async () => {
      closed = true;
      state.active = false;
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      if (fsWatcher) {
        fsWatcher.close();
        fsWatcher = null;
      }
      if (inFlight) {
        await inFlight;
      }
    },
  };
}
