import { describe, expect, it, afterEach } from "vitest";
import {
  isTauriDesktop,
  uint8ArrayToBase64,
  getDesktopInfo,
  startNativeDawDragBytes,
} from "../desktop-bridge";

describe("desktop-bridge (Tauri v2 safe fallback)", () => {
  const originalWindow = (globalThis as Record<string, unknown>).window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = originalWindow;
    }
  });

  it("detects non-desktop environment safely without crashing", async () => {
    delete (globalThis as Record<string, unknown>).window;
    expect(isTauriDesktop()).toBe(false);
    expect(await getDesktopInfo()).toBeNull();
    await expect(
      startNativeDawDragBytes("demo.mid", new Uint8Array([0x4d, 0x54, 0x68, 0x64])),
    ).rejects.toThrow();
  });

  it("invokes Tauri core commands when __TAURI__ global is present", async () => {
    const calls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
    (globalThis as Record<string, unknown>).window = {
      __TAURI__: {
        core: {
          invoke: async (cmd: string, args?: Record<string, unknown>) => {
            calls.push({ cmd, args });
            if (cmd === "desktop_info") {
              return {
                appName: "Open Music Workbench",
                version: "0.4.0",
                platform: "windows",
                handoffDir: "C:\\Temp\\handoff",
                supportsNativeDrag: true,
              };
            }
            return { filePath: "C:\\Temp\\handoff\\song.mid", outcome: "dropped" };
          },
        },
      },
    };

    expect(isTauriDesktop()).toBe(true);
    const info = await getDesktopInfo();
    expect(info?.supportsNativeDrag).toBe(true);

    const dragRes = await startNativeDawDragBytes(
      "song.mid",
      new Uint8Array([0x4d, 0x54, 0x68, 0x64]),
    );
    expect(dragRes.outcome).toBe("dropped");
    expect(calls[1]?.cmd).toBe("start_daw_file_drag");
    expect(calls[1]?.args?.bytesBase64).toBe("TVRoZA==");
  });

  it("encodes large Uint8Array buffers cleanly in chunks without stack overflow", () => {
    const buf = new Uint8Array(120_000);
    for (let i = 0; i < buf.length; i += 1) {
      buf[i] = i & 0xff;
    }
    const b64 = uint8ArrayToBase64(buf);
    const decoded = Buffer.from(b64, "base64");
    expect(decoded.length).toBe(buf.length);
    expect(decoded[0]).toBe(0);
    expect(decoded[255]).toBe(255);
    expect(decoded[119_999]).toBe(119_999 & 0xff);
  });
});
