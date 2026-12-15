import {
  exportProjectToMusicXml,
  generateReaperRppFromProject,
  type OmpProject,
  type ReharmonizeStyle,
  type TrackLayer,
} from "@omp/core";

/** GET /api/daw/reaper/status 的返回结构。 */
export interface ReaperBridgeStatus {
  connected: boolean;
  bridgeDir: string;
  installCommand: string;
  projectName?: string;
  bpm?: number;
  trackCount?: number;
  playing?: boolean;
  ageMs?: number;
}

/** 「锁旋律重配和声」成功后在面板里展示的精炼结果。 */
export interface ReaperReharmonizeFeedback {
  style: ReharmonizeStyle;
  styleLabel: string;
  sectionIds: string[];
  avoidBefore: number;
  avoidAfter: number;
  chordsSummary: string[];
  melodyPreserved: true;
  skippedUntagged: string[];
  appliedToProject: boolean;
  applyReason?: string;
}

export interface ReaperStyleOption {
  id: ReharmonizeStyle;
  label: string;
  scenario: string;
}

export const REAPER_STYLE_OPTIONS: readonly ReaperStyleOption[] = [
  { id: "bright-pop", label: "明亮流行", scenario: "适合治愈系、校园、轻快日常与短视频 BGM" },
  { id: "cinematic-epic", label: "电影史诗", scenario: "适合战斗、Boss 战、预告片与宏大叙事配乐" },
  { id: "emotional-minor", label: "深情小调", scenario: "适合抒情慢歌、离别回忆与催泪剧情" },
  { id: "jazz-lofi", label: "爵士 Lo-fi", scenario: "适合咖啡馆、学习直播与深夜放松氛围" },
  { id: "pentatonic-east", label: "东方五声", scenario: "适合古风、国风、江湖与禅意留白" },
];

export function getReaperStyleLabel(style: ReharmonizeStyle): string {
  return REAPER_STYLE_OPTIONS.find((option) => option.id === style)?.label ?? style;
}

function isPitchedLayer(layer: TrackLayer): boolean {
  return layer.role !== "drums";
}

/**
 * 选择最适合导出带歌词乐谱的轨道：
 * 含歌词的旋律轨 → 任意旋律轨 → 任意非鼓音高轨（优先有音符）→ 否则 null。
 */
export function pickMusicXmlLayerId(project: OmpProject): string | null {
  const melodies = project.layers.filter((layer) => layer.role === "melody");
  const lyricMelody = melodies.find((layer) => layer.notes.some((note) => Boolean(note.lyric)));
  if (lyricMelody) return lyricMelody.id;
  const firstMelody = melodies.find(() => true);
  if (firstMelody) return firstMelody.id;
  const pitched = project.layers.filter(isPitchedLayer);
  const withNotes = pitched.find((layer) => layer.notes.length > 0);
  if (withNotes) return withNotes.id;
  return pitched.find(() => true)?.id ?? null;
}

/** 生成跨平台安全的文件名主干：去掉非法字符、点号、控制字符、Windows 保留名，且不截断 UTF-16 代理对。 */
export function sanitizeExportStem(project: OmpProject, fallback = "open-music"): string {
  const clean = (raw: string) =>
    Array.from(
      raw
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u001f\u007f\\\/:*?"<>|\s.]+/g, "_")
        .replace(/^_+|_+$/g, ""),
    )
      .slice(0, 48)
      .join("")
      .replace(/^_+|_+$/g, "");
  let stem = clean(project.title || "") || clean(project.id || "") || fallback;
  const firstSegment = stem.split("_")[0] ?? stem;
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(stem) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(firstSegment)) {
    stem = `_${stem}`;
  }
  return stem;
}

const textEncoder = new TextEncoder();

export function buildBrowserRppExport(project: OmpProject): {
  fileName: string;
  bytes: Uint8Array;
  trackCount: number;
  noteCount: number;
  markerCount: number;
} {
  const { rppText, trackCount, noteCount, markerCount } = generateReaperRppFromProject(project, {
    includeExpressionCc: true,
  });
  return {
    fileName: `${sanitizeExportStem(project)}.rpp`,
    bytes: textEncoder.encode(rppText),
    trackCount,
    noteCount,
    markerCount,
  };
}

export function buildBrowserMusicXmlExport(
  project: OmpProject,
  layerId?: string,
): {
  fileName: string;
  bytes: Uint8Array;
  noteCount: number;
  lyricCount: number;
  measureCount: number;
  layerId: string;
} {
  const requested = layerId ? project.layers.find((layer) => layer.id === layerId) : undefined;
  const targetId = requested && isPitchedLayer(requested) ? requested.id : pickMusicXmlLayerId(project);
  if (!targetId) {
    throw new Error("当前工程没有可导出乐谱的音高轨（只有鼓组）。请先添加旋律或和声轨再导出 .musicxml。");
  }
  const bundle = exportProjectToMusicXml(project, { layerId: targetId });
  return {
    fileName: `${sanitizeExportStem(project)}.musicxml`,
    bytes: textEncoder.encode(bundle.musicXml),
    noteCount: bundle.noteCount,
    lyricCount: bundle.lyricCount,
    measureCount: bundle.measureCount,
    layerId: bundle.layerId,
  };
}

export function formatReaperStatusBadge(
  status: ReaperBridgeStatus | null,
  hasBackend: boolean,
): { tone: "online" | "offline" | "browser"; label: string; detail: string } {
  if (!hasBackend) {
    return {
      tone: "browser",
      label: "纯浏览器模式",
      detail: "纯浏览器模式（支持直接导出 .rpp / .musicxml）",
    };
  }
  if (status?.connected) {
    const parts = ["REAPER 已连接"];
    if (status.projectName) parts.push(status.projectName);
    if (typeof status.bpm === "number") parts.push(`${Math.round(status.bpm * 100) / 100} BPM`);
    if (typeof status.trackCount === "number") parts.push(`${status.trackCount} 轨`);
    return { tone: "online", label: "REAPER 已连接", detail: parts.join(" · ") };
  }
  const lag =
    status && typeof status.ageMs === "number" && Number.isFinite(status.ageMs)
      ? `（桥接心跳已中断 ${Math.max(1, Math.round(status.ageMs / 1000))} 秒）`
      : "";
  return {
    tone: "offline",
    label: "REAPER 未连接",
    detail: `REAPER 未连接${lag}。仍可直接导出 .rpp / .musicxml 手动打开。`,
  };
}
