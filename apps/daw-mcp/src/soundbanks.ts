import { lstat, readdir, realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const MAX_SCAN_DEPTH = 5;
const MAX_SCAN_FILES = 1000;

export function resolveDefaultSoundbanksDir(): string {
  const configured = process.env.OMP_SOUNDBANKS_DIR?.trim();
  if (configured) return path.resolve(configured);
  return process.platform === "win32" ? "D:\\MusicLibs" : path.join(os.homedir(), "Music", "OpenMusicLibs");
}

/** Scan local `.sfz` files relative to `dir` (depth 5, max 1000 entries, symlinks skipped). */
export async function scanLocalSfzSoundbanks(dir: string): Promise<string[]> {
  const files: string[] = [];

  async function scan(directory: string, depth: number): Promise<void> {
    if (files.length >= MAX_SCAN_FILES) return;
    try {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        if (files.length >= MAX_SCAN_FILES) return;
        if (entry.isSymbolicLink()) continue;
        const target = path.join(directory, entry.name);
        if (entry.isDirectory() && depth < MAX_SCAN_DEPTH) {
          await scan(target, depth + 1);
        } else if (entry.isFile()) {
          if (path.extname(entry.name).toLowerCase() !== ".sfz") continue;
          const info = await stat(target).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== "ENOENT") throw error;
            return null;
          });
          if (!info?.isFile()) continue;
          files.push(path.relative(dir, target).split(path.sep).join("/"));
        }
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
    }
  }

  await scan(dir, 0);
  return files.sort((a, b) => a.localeCompare(b));
}

function insideDir(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative !== "" && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

/**
 * Validate an externally supplied `.sfz` path: reject NUL/control characters, `..` segments
 * and non-`.sfz` extensions, then resolve symlinks with `realpath` and require the real file
 * to stay inside `soundbanksDir` (or `workspaceRoot` when provided).
 */
export async function resolveValidatedSfzPath(
  requested: string,
  soundbanksDir: string,
  workspaceRoot?: string,
): Promise<string> {
  if (typeof requested !== "string" || requested.trim() === "") {
    throw new Error("SFZ path must be a non-empty string");
  }
  if (/[\u0000-\u001f\u007f]/.test(requested)) {
    throw new Error("SFZ path contains invalid control characters");
  }
  const normalized = requested.replace(/\\/g, "/");
  if (normalized.split("/").some((segment) => segment === "..")) {
    throw new Error("SFZ path traversal is not allowed");
  }
  if (!/\.sfz$/i.test(normalized)) {
    throw new Error("SFZ path must end with .sfz");
  }

  const roots = [path.resolve(soundbanksDir)];
  if (workspaceRoot) roots.push(path.resolve(workspaceRoot));
  const resolvedRoots: string[] = [];
  for (const root of roots) {
    try {
      resolvedRoots.push(await realpath(root));
    } catch {
      resolvedRoots.push(root);
    }
  }

  const candidates = path.isAbsolute(requested)
    ? [path.resolve(requested)]
    : [path.resolve(soundbanksDir, requested), ...(workspaceRoot ? [path.resolve(workspaceRoot, requested)] : [])];

  for (const candidate of candidates) {
    let real: string;
    try {
      real = await realpath(candidate);
    } catch {
      continue;
    }
    if (!/\.sfz$/i.test(real)) continue;
    if (!resolvedRoots.some((root) => insideDir(root, real))) continue;
    const info = await lstat(real);
    if (!info.isFile()) continue;
    return real;
  }
  throw new Error("SFZ path is not an allowed local .sfz file");
}
