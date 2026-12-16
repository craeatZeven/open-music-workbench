import {
  ALL_GENRE_MAP,
  OPEN_PLUGIN_CATALOG,
  exportProjectToMusicXml,
  generateReaperRppFromProject,
  type AllGenreId,
  type GenreFxChainPlan,
  type OmpProject,
  type OpenPluginCatalogEntry,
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

/** POST /api/daw/reaper/apply-fx-chain 的返回结构（纯浏览器模式下由本地 planGenreFxChain 生成）。 */
export interface ReaperFxChainResult {
  destination: "reaper" | "offline-plan";
  plan: GenreFxChainPlan;
  applied?: {
    appliedTracks?: unknown[];
    skippedUntagged?: string[];
    reverbBusName?: string;
    reverbFxLoaded?: string;
  };
}

/** POST /api/daw/reaper/render-preview 的 200 返回结构。 */
export interface ReaperRenderPreviewResult {
  ok: true;
  fileName: string;
  sizeBytes: number;
  relativePath: string;
  previewUrl: string;
  wavInfo: {
    sampleRate: number;
    numChannels: number;
    bitsPerSample: number;
    durationSeconds: number;
    peakDbfs: number;
  };
  qc: {
    ffmpegUsed: boolean;
    integratedLufs?: number | null;
    maxMomentaryLufs?: number | null;
    maxShortTermLufs?: number | null;
    lraLu?: number | null;
    truePeakDbtp?: number | null;
    plrLu?: number | null;
  };
}

export interface LoudnessHealthBadge {
  tone: "good" | "warn" | "danger" | "muted";
  summary: string;
  detail: string;
}

/** 从工程流派标签里精准匹配 16 流派 id；匹配不到时回落现代流行。 */
export function inferDefaultGenreId(project: OmpProject): AllGenreId {
  const matched = project.genreTags.find((tag) => Object.prototype.hasOwnProperty.call(ALL_GENRE_MAP, tag));
  return (matched as AllGenreId | undefined) ?? "pop-modern";
}

/**
 * 段落筹码多选：空数组表示「全曲」。
 * 失效 ID 会被剔除，结果按工程段落顺序排列；全部段落都选上时归一为 []（即全曲）。
 */
export const MAX_REHARMONIZE_SECTION_IDS = 32;

export function toggleSectionSelection(
  selected: readonly string[],
  sectionId: string,
  allSectionIds: readonly string[],
): string[] {
  const unique = [...new Set(allSectionIds)];
  const next = new Set(selected.filter((id) => unique.includes(id)));
  const removing = next.delete(sectionId);
  if (!removing) {
    if (next.size >= MAX_REHARMONIZE_SECTION_IDS && next.size + 1 < unique.length) {
      return unique.filter((id) => next.has(id));
    }
    next.add(sectionId);
  }
  const ordered = unique.filter((id) => next.has(id));
  return ordered.length === unique.length ? [] : ordered;
}

export function isValidFxChainResponse(data: Record<string, unknown>): boolean {
  const plan = data.plan as Record<string, unknown> | undefined;
  return Boolean(
    plan
    && typeof plan.genreId === "string"
    && Array.isArray(plan.tracks)
    && Array.isArray(plan.recommendedPlugins),
  );
}

export function isValidRenderPreviewResponse(data: Record<string, unknown>): boolean {
  const wav = data.wavInfo as Record<string, unknown> | undefined;
  const qc = data.qc as Record<string, unknown> | undefined;
  return Boolean(
    data.ok === true
    && typeof data.fileName === "string"
    && typeof data.previewUrl === "string"
    && typeof data.relativePath === "string"
    && wav
    && typeof wav.durationSeconds === "number"
    && typeof wav.sampleRate === "number"
    && qc
    && typeof qc.ffmpegUsed === "boolean",
  );
}

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function formatDb(value: number): string {
  return (Math.round(value * 10) / 10).toFixed(1);
}

/** 把渲染质检数据翻译成一句大白话体检结论。峰值优先，其次看整体响度。 */
export function evaluateRenderLoudnessHealth(preview: ReaperRenderPreviewResult): LoudnessHealthBadge {
  const truePeak = finiteOrNull(preview.qc.truePeakDbtp);
  const samplePeak = finiteOrNull(preview.wavInfo.peakDbfs);
  const lufs = finiteOrNull(preview.qc.integratedLufs);
  const peak = truePeak ?? samplePeak;

  if ((peak === null && lufs === null) || (peak !== null && peak <= -90)) {
    return {
      tone: "muted",
      summary: "几乎没有声音",
      detail: "没测到有效电平，请确认 REAPER 轨道已挂乐器、未静音，且渲染范围内有音符。",
    };
  }

  const peakLabel = truePeak !== null ? "真峰值" : "采样峰值";
  const peakText = peak === null ? "" : `${peakLabel} ${formatDb(peak)} ${truePeak !== null ? "dBTP" : "dBFS"}`;
  const noFfmpegNote = preview.qc.ffmpegUsed ? "" : "（未检测到 FFmpeg，仅按波形峰值判断，未测 LUFS）";

  if (peak !== null && peak > -0.3) {
    return {
      tone: "danger",
      summary: "有削波风险",
      detail: `${peakText}，已贴近或超过满刻度。建议把总线音量拉低 1–3 dB 再渲染。${noFfmpegNote}`,
    };
  }
  if (peak !== null && peak > -1) {
    return {
      tone: "warn",
      summary: "峰值偏紧",
      detail: `${peakText}，转 MP3 / 上传平台后可能爆音。建议留到 -1 dB 以下。${noFfmpegNote}`,
    };
  }
  if (lufs !== null && lufs > -9) {
    return {
      tone: "warn",
      summary: "整体偏响",
      detail: `整体响度 ${formatDb(lufs)} LUFS，听久会累，流媒体平台也会自动压低。可适当放松压缩或限制器。`,
    };
  }
  if (lufs !== null && lufs < -24) {
    return {
      tone: "warn",
      summary: "整体偏轻",
      detail: `整体响度 ${formatDb(lufs)} LUFS，和其他歌曲放在一起会显得小声。可提高总线增益后再渲染。`,
    };
  }
  return {
    tone: "good",
    summary: preview.qc.ffmpegUsed ? "响度与峰值安全" : "峰值安全",
    detail: [lufs !== null ? `整体响度 ${formatDb(lufs)} LUFS` : "", peakText].filter(Boolean).join("，") +
      `，可以放心试听交付。${noFfmpegNote}`,
  };
}

/** 秒数 → `m:ss`。 */
export function formatAudioDuration(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.round(seconds)) : 0;
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function findCatalogEntry(pluginName: string): OpenPluginCatalogEntry | undefined {
  const lower = pluginName.toLowerCase();
  return OPEN_PLUGIN_CATALOG.find((entry) =>
    entry.reaperMatchNames.some((query) => lower.includes(query.toLowerCase())),
  );
}

export interface FxPluginChip {
  label: string;
  fullName: string;
  /** open：已命中开源插件；builtin：REAPER 内置兜底；planned：离线配方推荐，尚未核实是否安装。 */
  tone: "open" | "builtin" | "planned";
}

export interface FxTrackRow {
  role: string;
  roleLabel: string;
  instrument: FxPluginChip;
  fx: FxPluginChip[];
  soundbankHint: string;
}

const ROLE_LABELS: Record<string, string> = { melody: "旋律", harmony: "和声", bass: "低音", drums: "鼓组" };

function toPluginChip(name: string, resolved: boolean): FxPluginChip {
  const entry = findCatalogEntry(name);
  return {
    label: entry?.displayName ?? name,
    fullName: name,
    tone: !resolved ? "planned" : !entry || entry.isReaperBuiltin ? "builtin" : "open",
  };
}

/** 把挂载结果 / 离线配方整理成每轨一张卡片所需的展示数据。 */
export function describeFxChainTracks(result: ReaperFxChainResult, includeReverbSlot: boolean): FxTrackRow[] {
  return result.plan.tracks.map((track) => {
    const resolvedFx = track.resolvedFx;
    return {
      role: track.role,
      roleLabel: ROLE_LABELS[track.role] ?? track.role,
      instrument: track.resolvedInstrument
        ? toPluginChip(track.resolvedInstrument, true)
        : toPluginChip(track.instrumentCandidates[0] ?? "ReaSynth", false),
      fx: track.fxChain.flatMap((slot, index) => {
        if (slot.slot === "reverb" && !includeReverbSlot) return [];
        const resolved = resolvedFx?.[index];
        const name = resolved ?? slot.candidates[0];
        return name ? [toPluginChip(name, Boolean(resolved))] : [];
      }),
      soundbankHint: track.recommendedSoundbankHint,
    };
  });
}

/** 需要给用户展示下载链接的开源插件：在线时为未安装项，离线配方时为全部推荐开源项。 */
export function collectOpenPluginLinks(result: ReaperFxChainResult): OpenPluginCatalogEntry[] {
  const source = result.destination === "reaper"
    ? result.plan.tracks.flatMap((track) => track.missingOpenPlugins)
    : result.plan.recommendedPlugins;
  const unique = new Map<string, OpenPluginCatalogEntry>();
  for (const entry of source) {
    if (!entry.isReaperBuiltin && !unique.has(entry.id)) unique.set(entry.id, entry);
  }
  return [...unique.values()];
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
