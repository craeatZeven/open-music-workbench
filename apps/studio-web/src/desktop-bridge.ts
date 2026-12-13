/**
 * Tauri v2 Desktop Bridge (zero-dependency via withGlobalTauri).
 * Safely degrades to no-op / browser mode when running in standard browsers or GitHub Pages.
 */

export interface DesktopInfo {
  appName: string;
  version: string;
  platform: string;
  handoffDir: string;
  supportsNativeDrag: boolean;
}

export interface DragFileOutcome {
  filePath: string;
  outcome: "dropped" | "cancelled" | string;
}

interface TauriGlobal {
  core?: {
    invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  };
}

function getTauriGlobal(): TauriGlobal | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { __TAURI__?: TauriGlobal; __TAURI_INTERNALS__?: unknown };
  if (w.__TAURI__?.core?.invoke) return w.__TAURI__;
  return null;
}

/**
 * Returns true strictly when running inside the Tauri v2 desktop container with native invoke ready.
 */
export function isTauriDesktop(): boolean {
  return getTauriGlobal() !== null;
}

/**
 * Chunk-safe Uint8Array -> base64 encoder (handles multi-megabyte WAV buffers without call-stack overflow).
 */
export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + CHUNK_SIZE));
    let bin = "";
    for (let j = 0; j < slice.length; j += 1) {
      bin += String.fromCharCode(slice[j]!);
    }
    parts.push(bin);
  }
  return btoa(parts.join(""));
}

export function utf8StringToBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export async function getDesktopInfo(): Promise<DesktopInfo | null> {
  const tauri = getTauriGlobal();
  if (!tauri?.core) return null;
  return tauri.core.invoke<DesktopInfo>("desktop_info");
}

export async function saveBytesToDesktopHandoff(
  fileName: string,
  bytes: Uint8Array,
): Promise<string> {
  const tauri = getTauriGlobal();
  if (!tauri?.core) {
    throw new Error("当前不是桌面版环境，无法写入本地 DAW 交接目录。");
  }
  return tauri.core.invoke<string>("save_file_to_handoff", {
    fileName,
    bytesBase64: uint8ArrayToBase64(bytes),
  });
}

export async function startNativeDawDragBytes(
  fileName: string,
  bytes: Uint8Array,
): Promise<DragFileOutcome> {
  const tauri = getTauriGlobal();
  if (!tauri?.core) {
    throw new Error("原生拖入 DAW 仅在桌面版 (.exe) 中可用。");
  }
  return tauri.core.invoke<DragFileOutcome>("start_daw_file_drag", {
    fileName,
    bytesBase64: uint8ArrayToBase64(bytes),
  });
}

export async function startNativeDawDragPrepared(fileName: string): Promise<DragFileOutcome> {
  const tauri = getTauriGlobal();
  if (!tauri?.core) {
    throw new Error("原生拖入 DAW 仅在桌面版 (.exe) 中可用。");
  }
  return tauri.core.invoke<DragFileOutcome>("start_daw_drag_by_name", {
    fileName,
  });
}

export async function openDesktopHandoffFolder(): Promise<string> {
  const tauri = getTauriGlobal();
  if (!tauri?.core) {
    throw new Error("当前不是桌面版环境。");
  }
  return tauri.core.invoke<string>("open_handoff_folder");
}
