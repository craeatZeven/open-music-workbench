import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import {
  parseArdourSessionXml,
  reconcileLockWithArdourSession,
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
