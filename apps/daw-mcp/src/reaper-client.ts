import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export function validateRequestId(id: string): string {
  if (!/^[a-zA-Z0-9_-]{4,64}$/.test(id)) throw new Error("Invalid IPC request ID");
  return id;
}

function isAscii(value?: string): value is string {
  return typeof value === "string" && value.length > 0 && /^[\x20-\x7e]+$/.test(value);
}

export function resolveDefaultBridgeDir(): string {
  if (process.env.OMP_REAPER_BRIDGE_DIR) return path.resolve(process.env.OMP_REAPER_BRIDGE_DIR);
  if (process.platform === "win32") {
    const localApp = process.env.LOCALAPPDATA || path.join(homedir(), "AppData", "Local");
    if (isAscii(localApp)) return path.resolve(path.join(localApp, "OpenMusicWorkbench", "reaper-bridge"));
    const pub = process.env.PUBLIC;
    if (isAscii(pub)) return path.resolve(path.join(pub, "OpenMusicWorkbench", "reaper-bridge"));
    return path.resolve(path.join(localApp, "OpenMusicWorkbench", "reaper-bridge"));
  }
  return path.resolve(path.join(homedir(), ".local", "share", "open-music-workbench", "reaper-bridge"));
}

const TRANSIENT_CODES = new Set(["EBUSY", "EPERM", "EACCES"]);

async function readFileRetry(filename: string, retries = 3): Promise<string> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await readFile(filename, "utf8");
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt < retries && code && TRANSIENT_CODES.has(code)) {
        await delay(15 * (attempt + 1));
        continue;
      }
      throw error;
    }
  }
}

export class ReaperClient {
  readonly bridgeDir: string;

  constructor(options: { bridgeDir?: string; heartbeatMs?: number; makeId?: () => string } = {}) {
    this.options = options;
    this.bridgeDir = options.bridgeDir ? path.resolve(options.bridgeDir) : resolveDefaultBridgeDir();
  }

  private readonly options;

  async getStatus() {
    const statusFile = path.join(this.bridgeDir, "status.json");
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const status = JSON.parse(await readFileRetry(statusFile, 2));
        const ageMs = Date.now() - status.timestampMs;
        return { ...status, ageMs, bridgeDir: this.bridgeDir,
          connected: status.alive === true && typeof status.timestampMs === "number" && Number.isFinite(ageMs) && ageMs >= -1000 && ageMs <= (this.options.heartbeatMs ?? 5000) };
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (attempt === 0 && (code === "ENOENT" || (code && TRANSIENT_CODES.has(code)))) {
          await delay(25);
          continue;
        }
        return { connected: false, bridgeDir: this.bridgeDir };
      }
    }
    return { connected: false, bridgeDir: this.bridgeDir };
  }

  async sendCommand<T = unknown>(command: string, params: object = {}, timeoutMs = 8000): Promise<T> {
    const id = validateRequestId((this.options.makeId ?? randomUUID)());
    const requests = path.join(this.bridgeDir, "requests");
    const responses = path.join(this.bridgeDir, "responses");
    await Promise.all([mkdir(requests, { recursive: true }), mkdir(responses, { recursive: true })]);
    const temporary = path.join(requests, id + ".tmp");
    const request = path.join(requests, id + ".json");
    const response = path.join(responses, id + ".json");
    const expiresAtMs = Date.now() + Math.max(timeoutMs, 1000) + 2000;
    await writeFile(temporary, JSON.stringify({ id, command, params, expiresAtMs }), { flag: "wx" });
    try {
      await rename(temporary, request);
      const deadline = Date.now() + timeoutMs;
      do {
        let contents: string | undefined;
        try {
          contents = await readFileRetry(response, 2);
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code !== "ENOENT" && !(code && TRANSIENT_CODES.has(code))) throw error;
        }
        if (contents !== undefined) {
          const result = JSON.parse(contents);
          if (result.ok !== true) throw new Error(String(result.error ?? "Reaper command failed"));
          return result.data as T;
        }
        await delay(Math.min(25, Math.max(0, deadline - Date.now())));
      } while (Date.now() < deadline);
      throw new Error("Reaper command timed out: " + command);
    } finally {
      await Promise.allSettled([temporary, request, response].map((file) => rm(file, { force: true })));
    }
  }
}
