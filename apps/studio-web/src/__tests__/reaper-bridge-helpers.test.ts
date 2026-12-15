import { describe, expect, it } from "vitest";
import { createDefaultOmpProject, type OmpProject, type TrackLayer } from "@omp/core";
import {
  REAPER_STYLE_OPTIONS,
  buildBrowserMusicXmlExport,
  buildBrowserRppExport,
  formatReaperStatusBadge,
  getReaperStyleLabel,
  pickMusicXmlLayerId,
  type ReaperBridgeStatus,
} from "../reaper-bridge-helpers.js";

const PPQ = 960;

function layer(
  id: string,
  role: TrackLayer["role"],
  options: { lyric?: boolean; withNotes?: boolean } = {},
): TrackLayer {
  const withNotes = options.withNotes ?? true;
  return {
    id,
    role,
    name: `轨道 ${id}`,
    midiChannel: role === "drums" ? 10 : 1,
    muted: false,
    notes: withNotes
      ? [
          {
            id: `${id}-n1`,
            midi: role === "drums" ? 36 : 72,
            startTick: 0,
            durationTicks: PPQ,
            velocity: 90,
            ...(options.lyric ? { lyric: "光" } : {}),
          },
        ]
      : [],
  };
}

function projectWith(layers: TrackLayer[], overrides: Partial<OmpProject> = {}): OmpProject {
  return { ...createDefaultOmpProject(), ...overrides, layers };
}

describe("pickMusicXmlLayerId", () => {
  it("优先选择含歌词的旋律轨", () => {
    const project = projectWith([
      layer("m-plain", "melody"),
      layer("m-lyric", "melody", { lyric: true }),
      layer("h", "harmony"),
    ]);
    expect(pickMusicXmlLayerId(project)).toBe("m-lyric");
  });

  it("没有歌词时退到第一条旋律轨", () => {
    const project = projectWith([layer("d", "drums"), layer("m1", "melody"), layer("m2", "melody")]);
    expect(pickMusicXmlLayerId(project)).toBe("m1");
  });

  it("没有旋律轨时回落到非鼓音高轨（优先有音符的）", () => {
    const project = projectWith([
      layer("d", "drums"),
      layer("b-empty", "bass", { withNotes: false }),
      layer("h", "harmony"),
    ]);
    expect(pickMusicXmlLayerId(project)).toBe("h");
  });

  it("只有鼓轨时返回 null", () => {
    expect(pickMusicXmlLayerId(projectWith([layer("d", "drums")]))).toBeNull();
  });

  it("默认示例曲目选中带歌词主旋律", () => {
    expect(pickMusicXmlLayerId(createDefaultOmpProject())).toBe("layer-melody");
  });
});

describe("buildBrowserRppExport", () => {
  it("生成合法 UTF-8 字节与 .rpp 文件名", () => {
    const out = buildBrowserRppExport(createDefaultOmpProject());
    expect(out.fileName.endsWith(".rpp")).toBe(true);
    expect(out.trackCount).toBeGreaterThan(0);
    expect(out.noteCount).toBeGreaterThan(0);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(out.bytes);
    expect(text.startsWith("<REAPER_PROJECT")).toBe(true);
    expect(Array.from(new TextEncoder().encode(text))).toEqual(Array.from(out.bytes));
  });

  it("清洗文件名中的非法字符与 Windows 保留名", () => {
    const dirty = buildBrowserRppExport({ ...createDefaultOmpProject(), title: '晨光/序曲: "Demo"?*' });
    expect(dirty.fileName).toMatch(/^[^\\/:*?"<>|\s]+\.rpp$/);
    expect(dirty.fileName).toContain("晨光");

    const reserved = buildBrowserRppExport({ ...createDefaultOmpProject(), title: "CON" });
    expect(reserved.fileName).toBe("_CON.rpp");

    const dottedReserved = buildBrowserRppExport({ ...createDefaultOmpProject(), title: "CON.demo" });
    expect(dottedReserved.fileName).toBe("_CON_demo.rpp");

    const multiDot = buildBrowserRppExport({ ...createDefaultOmpProject(), title: "A..B" });
    expect(multiDot.fileName).toBe("A_B.rpp");

    const emojiTitle = buildBrowserRppExport({ ...createDefaultOmpProject(), title: "🎵".repeat(60) });
    expect(emojiTitle.fileName.endsWith(".rpp")).toBe(true);
    expect(Array.from(emojiTitle.fileName.slice(0, -4)).length).toBe(48);
    expect(() => new TextDecoder("utf-8", { fatal: true }).decode(new TextEncoder().encode(emojiTitle.fileName))).not.toThrow();

    const emptyish = buildBrowserRppExport({ ...createDefaultOmpProject(), id: "fallback-id", title: "///" });
    expect(emptyish.fileName).toBe("fallback-id.rpp");
  });
});

describe("buildBrowserMusicXmlExport", () => {
  it("导出带歌词乐谱并保持 UTF-8 歌词", () => {
    const out = buildBrowserMusicXmlExport(createDefaultOmpProject());
    expect(out.fileName.endsWith(".musicxml")).toBe(true);
    expect(out.layerId).toBe("layer-melody");
    expect(out.noteCount).toBe(13);
    expect(out.lyricCount).toBe(13);
    expect(out.measureCount).toBeGreaterThan(0);
    const xml = new TextDecoder("utf-8", { fatal: true }).decode(out.bytes);
    expect(xml).toContain("<score-partwise");
    expect(xml).toContain("<text>晨</text>");
  });

  it("指定的是鼓轨或不存在的轨时安全回落到可用音高轨", () => {
    const project = createDefaultOmpProject();
    expect(buildBrowserMusicXmlExport(project, "layer-drums").layerId).toBe("layer-melody");
    expect(buildBrowserMusicXmlExport(project, "no-such-layer").layerId).toBe("layer-melody");
    expect(buildBrowserMusicXmlExport(project, "layer-harmony").layerId).toBe("layer-harmony");
  });

  it("没有任何音高轨时抛出清晰的中文错误", () => {
    const drumsOnly = projectWith([layer("d", "drums")]);
    expect(() => buildBrowserMusicXmlExport(drumsOnly)).toThrowError(/没有可导出乐谱的音高轨/);
  });
});

describe("formatReaperStatusBadge", () => {
  const base: ReaperBridgeStatus = {
    connected: true,
    bridgeDir: "C:/reaper/bridge",
    installCommand: "pnpm --filter @omp/daw-mcp install:reaper",
    projectName: "晨光序曲",
    bpm: 116,
    trackCount: 4,
  };

  it("已连接 → online，详情含工程名 / BPM / 轨数", () => {
    const badge = formatReaperStatusBadge(base, true);
    expect(badge.tone).toBe("online");
    expect(badge.label).toBe("REAPER 已连接");
    expect(badge.detail).toBe("REAPER 已连接 · 晨光序曲 · 116 BPM · 4 轨");
  });

  it("后端在线但未连接 → offline", () => {
    const badge = formatReaperStatusBadge({ ...base, connected: false, ageMs: 12_400 }, true);
    expect(badge.tone).toBe("offline");
    expect(badge.label).toBe("REAPER 未连接");
    expect(badge.detail).toContain("12 秒");
    expect(formatReaperStatusBadge(null, true).tone).toBe("offline");
  });

  it("零后端 → browser，无论 status 如何", () => {
    const badge = formatReaperStatusBadge(base, false);
    expect(badge.tone).toBe("browser");
    expect(badge.detail).toBe("纯浏览器模式（支持直接导出 .rpp / .musicxml）");
    expect(formatReaperStatusBadge(null, false).tone).toBe("browser");
  });
});

describe("重配风格选项", () => {
  it("覆盖后端支持的 5 种风格并提供中文标签与场景", () => {
    expect(REAPER_STYLE_OPTIONS.map((o) => o.id).sort()).toEqual(
      ["bright-pop", "cinematic-epic", "emotional-minor", "jazz-lofi", "pentatonic-east"].sort(),
    );
    for (const option of REAPER_STYLE_OPTIONS) {
      expect(option.label.length).toBeGreaterThan(0);
      expect(option.scenario.length).toBeGreaterThan(0);
    }
    expect(getReaperStyleLabel("jazz-lofi")).toBe("爵士 Lo-fi");
  });
});
