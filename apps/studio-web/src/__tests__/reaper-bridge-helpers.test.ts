import { describe, expect, it } from "vitest";
import { createDefaultOmpProject, planGenreFxChain, type OmpProject, type TrackLayer } from "@omp/core";
import {
  MAX_REHARMONIZE_SECTION_IDS,
  REAPER_STYLE_OPTIONS,
  buildBrowserMusicXmlExport,
  buildBrowserRppExport,
  collectOpenPluginLinks,
  describeFxChainTracks,
  evaluateRenderLoudnessHealth,
  formatAudioDuration,
  formatReaperStatusBadge,
  getReaperStyleLabel,
  inferDefaultGenreId,
  isValidFxChainResponse,
  isValidRenderPreviewResponse,
  pickMusicXmlLayerId,
  toggleSectionSelection,
  type ReaperBridgeStatus,
  type ReaperRenderPreviewResult,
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

describe("inferDefaultGenreId", () => {
  const withTags = (genreTags: string[]) => ({ ...createDefaultOmpProject(), genreTags });

  it("精准命中 16 流派 id，并跳过前面的无效标签", () => {
    expect(inferDefaultGenreId(withTags(["jrpg-boss"]))).toBe("jrpg-boss");
    expect(inferDefaultGenreId(withTags(["随手标签", "guofeng-pentatonic", "rock-alt"]))).toBe("guofeng-pentatonic");
  });

  it("无标签、无效标签、大小写不符或原型属性名都回落 pop-modern", () => {
    expect(inferDefaultGenreId(withTags([]))).toBe("pop-modern");
    expect(inferDefaultGenreId(withTags(["J-Pop", "Indie Electronic"]))).toBe("pop-modern");
    expect(inferDefaultGenreId(withTags(["JRPG-BOSS"]))).toBe("pop-modern");
    expect(inferDefaultGenreId(withTags(["toString", "constructor"]))).toBe("pop-modern");
  });
});

describe("toggleSectionSelection", () => {
  const all = ["intro", "verse", "chorus"];

  it("全曲 → 单选 → 多选（按工程顺序）→ 全选归一为全曲", () => {
    const single = toggleSectionSelection([], "chorus", all);
    expect(single).toEqual(["chorus"]);
    const multi = toggleSectionSelection(single, "intro", all);
    expect(multi).toEqual(["intro", "chorus"]);
    expect(toggleSectionSelection(multi, "verse", all)).toEqual([]);
  });

  it("反选移出段落，移出最后一段即回到全曲", () => {
    expect(toggleSectionSelection(["intro", "chorus"], "intro", all)).toEqual(["chorus"]);
    expect(toggleSectionSelection(["chorus"], "chorus", all)).toEqual([]);
  });

  it("剔除失效 ID，且不修改入参", () => {
    const selected = ["deleted", "verse"];
    expect(toggleSectionSelection(selected, "intro", all)).toEqual(["intro", "verse"]);
    expect(selected).toEqual(["deleted", "verse"]);
    expect(toggleSectionSelection(["verse"], "unknown", all)).toEqual(["verse"]);
  });
});

describe("evaluateRenderLoudnessHealth", () => {
  function preview(
    qc: ReaperRenderPreviewResult["qc"],
    peakDbfs = -6,
  ): ReaperRenderPreviewResult {
    return {
      ok: true,
      fileName: "demo.wav",
      sizeBytes: 1024,
      relativePath: "build/reaper-previews/demo.wav",
      previewUrl: "/api/daw/reaper/preview-audio/demo.wav",
      wavInfo: { sampleRate: 48000, numChannels: 2, bitsPerSample: 24, durationSeconds: 18, peakDbfs },
      qc,
    };
  }

  it("响度与真峰值都在安全区 → good", () => {
    const badge = evaluateRenderLoudnessHealth(preview({ ffmpegUsed: true, integratedLufs: -14.2, truePeakDbtp: -1.6 }));
    expect(badge.tone).toBe("good");
    expect(badge.summary).toBe("响度与峰值安全");
    expect(badge.detail).toContain("-14.2 LUFS");
  });

  it("真峰值高于 -1.0 dBTP → warn 偏紧，边界值不告警", () => {
    const tight = evaluateRenderLoudnessHealth(preview({ ffmpegUsed: true, integratedLufs: -14, truePeakDbtp: -0.7 }));
    expect(tight).toMatchObject({ tone: "warn", summary: "峰值偏紧" });
    expect(evaluateRenderLoudnessHealth(preview({ ffmpegUsed: true, integratedLufs: -14, truePeakDbtp: -1 })).tone).toBe("good");
    expect(evaluateRenderLoudnessHealth(preview({ ffmpegUsed: true, integratedLufs: -14, truePeakDbtp: -0.3 })).tone).toBe("warn");
  });

  it("真峰值高于 -0.3 dBTP → danger 削波", () => {
    const clipped = evaluateRenderLoudnessHealth(preview({ ffmpegUsed: true, integratedLufs: -8, truePeakDbtp: 0.4 }));
    expect(clipped).toMatchObject({ tone: "danger", summary: "有削波风险" });
    expect(clipped.detail).toContain("dBTP");
  });

  it("峰值安全但整体响度过响或过轻 → warn", () => {
    expect(evaluateRenderLoudnessHealth(preview({ ffmpegUsed: true, integratedLufs: -7, truePeakDbtp: -2 })).summary).toBe("整体偏响");
    expect(evaluateRenderLoudnessHealth(preview({ ffmpegUsed: true, integratedLufs: -30, truePeakDbtp: -12 })).summary).toBe("整体偏轻");
  });

  it("无 FFmpeg 时回落到 wavInfo.peakDbfs", () => {
    const safe = evaluateRenderLoudnessHealth(preview({ ffmpegUsed: false }, -6));
    expect(safe).toMatchObject({ tone: "good", summary: "峰值安全" });
    expect(safe.detail).toContain("dBFS");
    expect(safe.detail).toContain("未检测到 FFmpeg");
    expect(evaluateRenderLoudnessHealth(preview({ ffmpegUsed: false }, -0.8)).tone).toBe("warn");
    expect(evaluateRenderLoudnessHealth(preview({ ffmpegUsed: false }, 0)).tone).toBe("danger");
  });

  it("静音或无有效电平 → muted", () => {
    expect(evaluateRenderLoudnessHealth(preview({ ffmpegUsed: false }, Number.NEGATIVE_INFINITY)).tone).toBe("muted");
    expect(evaluateRenderLoudnessHealth(preview({ ffmpegUsed: true, truePeakDbtp: null }, -120)).tone).toBe("muted");
  });
});

describe("formatAudioDuration", () => {
  it("格式化为 m:ss 并处理进位与非法值", () => {
    expect(formatAudioDuration(18)).toBe("0:18");
    expect(formatAudioDuration(65)).toBe("1:05");
    expect(formatAudioDuration(59.6)).toBe("1:00");
    expect(formatAudioDuration(0)).toBe("0:00");
    expect(formatAudioDuration(-3)).toBe("0:00");
    expect(formatAudioDuration(Number.NaN)).toBe("0:00");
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

describe("Phase 7B 复核加固：32 段上限、配方展示与响应校验", () => {
  it("局部段落选择不超过 32 段上限，且满选仍可归一全曲", () => {
    const all35 = Array.from({ length: 35 }, (_, i) => `sec-${i + 1}`);
    const maxSelected = all35.slice(0, MAX_REHARMONIZE_SECTION_IDS);
    expect(toggleSectionSelection(maxSelected, "sec-33", all35)).toEqual(maxSelected);
    expect(toggleSectionSelection(maxSelected, "sec-1", all35)).toHaveLength(MAX_REHARMONIZE_SECTION_IDS - 1);
  });

  it("describeFxChainTracks 区分共享混响 Bus 与逐轨混响，collectOpenPluginLinks 正确去重", () => {
    const onlinePlan = planGenreFxChain("pop-modern", { availablePlugins: ["VST3i: Sfizz"] });
    const onlineResult = { destination: "reaper" as const, plan: onlinePlan };
    const withBus = describeFxChainTracks(onlineResult, false);
    const perTrack = describeFxChainTracks(onlineResult, true);
    expect(withBus[0]!.fx.length).toBeLessThan(perTrack[0]!.fx.length);
    expect(withBus[0]!.instrument.tone).toBe("open");

    const missingLinks = collectOpenPluginLinks(onlineResult);
    expect(missingLinks.every((p) => !p.isReaperBuiltin)).toBe(true);
    expect(missingLinks.some((p) => p.id === "sfizz")).toBe(false);

    const offlineLinks = collectOpenPluginLinks({ destination: "offline-plan", plan: planGenreFxChain("pop-modern") });
    expect(new Set(offlineLinks.map((p) => p.id)).size).toBe(offlineLinks.length);
    expect(offlineLinks.some((p) => p.id === "sfizz")).toBe(true);
  });

  it("响应守卫拒绝不完整的 2xx 返回体", () => {
    expect(isValidFxChainResponse({})).toBe(false);
    expect(isValidFxChainResponse({ plan: planGenreFxChain("pop-modern") })).toBe(true);
    expect(isValidRenderPreviewResponse({ ok: true })).toBe(false);
    expect(
      isValidRenderPreviewResponse({
        ok: true,
        fileName: "a.wav",
        previewUrl: "/api/daw/reaper/preview-audio/a.wav",
        relativePath: "build/reaper-previews/a.wav",
        wavInfo: { durationSeconds: 2, sampleRate: 48000 },
        qc: { ffmpegUsed: true },
      }),
    ).toBe(true);
  });
});
