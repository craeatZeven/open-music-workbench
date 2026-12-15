import React, { useMemo, useState } from "react";
import {
  ALL_GENRE_BLUEPRINTS,
  buildPlainRecipeSummary,
  getAllSectionTickBounds,
  getGenreBlueprint,
  getProjectDurationSeconds,
  type AllGenreId,
  type GenreCategoryId,
  type LayerRole,
  type OmpProject,
} from "@omp/core";
import { SOUND_PALETTE_META, type SoundPalette } from "../audio-engine";

export interface QuickStudioProps {
  project: OmpProject;
  soundPalette: SoundPalette;
  reverbMix: number;
  isPlaying: boolean;
  playTick: number;
  undoCount: number;
  compositionFrozen: boolean;
  lockedSectionIds: ReadonlySet<string>;
  autoFixedAvoidCount: number;
  lastPlainReason: string | null;
  lastSkippedLockedNotice: { count: number; retryAction: () => void } | null;
  // Local CLI agent engine
  hasBackendToken: boolean;
  agentEngine: "offline" | "agy" | "claude";
  cliProviders: Array<{ provider: "agy" | "claude"; label: string; installed: boolean }>;
  agentBusy: boolean;
  wavExportProgress: string | null;
  vocalRenderBusy: boolean;
  vocalRenderStatus: string | null;
  onChangeAgentEngine: (engine: "offline" | "agy" | "claude") => void;
  onRenameTitle: (title: string) => void;
  onGenerateIdea: (ideaText: string) => void;
  onAutoSongWithLyrics: (prompt: string) => void;
  onOpenReference: () => void;
  onExportVocals: (format: "ustx" | "ds", layerId: string) => void;
  onServerVocalRender: (layerId: string) => void;
  onComposeGenre?: (genreId: AllGenreId) => void;
  onRerollAll: (forceIncludeLocked?: boolean) => void;
  onShiftMood: (direction: "brighter" | "darker", forceIncludeLocked?: boolean) => void;
  onShiftEnergy: (direction: "calmer" | "intense", forceIncludeLocked?: boolean) => void;
  onRegenerateSection: (sectionId: string) => void;
  onUnlockSection: (sectionId: string) => void;
  onTogglePlayFull: () => void;
  onPlaySection: (sectionId: string) => void;
  onSelectPalette: (palette: SoundPalette) => void;
  onToggleLayerMute: (layerIdOrRole: string) => void;
  onToggleAudioMute: (audioId: string) => void;
  onRemoveAudioTrack: (audioId: string) => void;
  onImportAudioClick: () => void;
  onOpenInstrumentHub: () => void;
  onUndo: () => void;
  onExportWav: (seamlessLoop: boolean) => void;
  onCopyShareLink: () => void;
  isDesktopMode?: boolean;
  preparedWavReady?: boolean;
  onDesktopDragMidi?: () => void;
  onDesktopPrepareWav?: () => void;
  onDesktopDragPreparedWav?: () => void;
  onDesktopOpenHandoffDir?: () => void;
  /** Phase 7A：REAPER 桥接在线时才显示「⚡ 推入 REAPER」，未装 REAPER 的用户零噪音。 */
  reaperConnected?: boolean;
  reaperBusy?: boolean;
  onExportReaperRpp?: () => void;
  onExportMusicXml?: () => void;
  onPushReaper?: () => void;
  onRefreshReaper?: () => void;
  onOpenExpertMode: (focusSectionId?: string) => void;
}

const LAYER_SWITCH_META: Array<{ role: LayerRole; icon: string; label: string }> = [
  { role: "melody", icon: "🎼", label: "主旋律" },
  { role: "harmony", icon: "🎹", label: "和声伴奏" },
  { role: "bass", icon: "🎻", label: "低音" },
  { role: "drums", icon: "🥁", label: "轻打击" },
];

const WAVEFORM_BARS = 64;

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Derives a real musical energy waveform directly from active layers' note density & velocity
 * so the player visual responds authentically to rerolls, mood/energy shifts, and muted tracks.
 */
function buildMusicalWaveform(project: OmpProject, totalTicks: number): number[] {
  const buckets = new Array<number>(WAVEFORM_BARS).fill(0);
  const safeTotal = Math.max(1, totalTicks);
  const roleWeight: Record<LayerRole, number> = {
    melody: 1.35,
    harmony: 0.9,
    bass: 0.85,
    drums: 0.75,
  };

  for (const layer of project.layers) {
    if (layer.muted) continue;
    const w = roleWeight[layer.role] ?? 1;
    for (const note of layer.notes) {
      const startIdx = Math.max(
        0,
        Math.min(WAVEFORM_BARS - 1, Math.floor((note.startTick / safeTotal) * WAVEFORM_BARS)),
      );
      const endIdx = Math.max(
        startIdx,
        Math.min(
          WAVEFORM_BARS - 1,
          Math.floor(((note.startTick + note.durationTicks) / safeTotal) * WAVEFORM_BARS),
        ),
      );
      const velFactor = 0.45 + (note.velocity / 127) * 0.75;
      buckets[startIdx] = (buckets[startIdx] ?? 0) + w * velFactor * 1.25;
      for (let i = startIdx + 1; i <= endIdx; i += 1) {
        buckets[i] = (buckets[i] ?? 0) + w * velFactor * 0.42;
      }
    }
  }

  const maxVal = Math.max(0.01, ...buckets);
  return buckets.map((v, idx) => {
    const normalized = v / maxVal;
    const floorPulse = 0.14 + Math.abs(Math.sin(idx * 0.45)) * 0.08;
    return Math.max(floorPulse, Math.min(1, 0.16 + normalized * 0.84));
  });
}

export function QuickStudio(props: QuickStudioProps) {
  const {
    project,
    soundPalette,
    reverbMix,
    isPlaying,
    playTick,
    undoCount,
    compositionFrozen,
    lockedSectionIds,
    autoFixedAvoidCount,
    lastPlainReason,
    lastSkippedLockedNotice,
    hasBackendToken,
    agentEngine,
    cliProviders,
    agentBusy,
    wavExportProgress,
  } = props;

  const [ideaInput, setIdeaInput] = useState("");
  const [genreCategory, setGenreCategory] = useState<GenreCategoryId>("modern-rhythm");
  const [showAdvancedDrawer, setShowAdvancedDrawer] = useState(false);
  const [showProTheory, setShowProTheory] = useState(false);

  const activeGenre = useMemo(() => {
    for (const tag of project.genreTags ?? []) {
      const hit = getGenreBlueprint(tag);
      if (hit) return hit;
    }
    return undefined;
  }, [project.genreTags]);

  const visibleGenres = useMemo(
    () => ALL_GENRE_BLUEPRINTS.filter((g) => g.category === genreCategory),
    [genreCategory],
  );

  const boundsList = useMemo(() => getAllSectionTickBounds(project), [project]);
  const totalTicks = boundsList[boundsList.length - 1]?.endTick ?? project.ppq * 16;
  const totalDurSec = getProjectDurationSeconds(project);
  const progressPct = totalTicks > 0 ? Math.max(0, Math.min(100, (playTick / totalTicks) * 100)) : 0;
  const currentSec = (playTick / project.ppq) * (60 / Math.max(20, project.bpm));

  const waveformBars = useMemo(
    () => buildMusicalWaveform(project, totalTicks),
    [project, totalTicks],
  );

  const lyricLayer = useMemo(
    () => project.layers.find((layer) => layer.role === "melody" && layer.notes.some((note) => note.lyric?.trim())),
    [project.layers],
  );
  const lyricNotes = useMemo(
    () => (lyricLayer?.notes ?? []).filter((note) => note.lyric?.trim()).sort((a, b) => a.startTick - b.startTick),
    [lyricLayer],
  );
  const activeLyricIndex = isPlaying && !lyricLayer?.muted
    ? lyricNotes.findIndex((note) => playTick >= note.startTick && playTick < note.startTick + note.durationTicks)
    : -1;
  const nextLyricIndex = lyricNotes.findIndex((note) => note.startTick > playTick);
  const lyricCenter = activeLyricIndex >= 0 ? activeLyricIndex
    : nextLyricIndex >= 0 ? nextLyricIndex : Math.max(0, lyricNotes.length - 1);
  const lyricStart = Math.max(0, Math.min(lyricCenter - 3, lyricNotes.length - 8));

  const recipeRows = useMemo(
    () =>
      buildPlainRecipeSummary(
        project,
        SOUND_PALETTE_META[soundPalette].shortLabel,
        reverbMix,
        autoFixedAvoidCount,
      ),
    [project, soundPalette, reverbMix, autoFixedAvoidCount],
  );

  const activeLayerCount = project.layers.filter((l) => !l.muted).length;
  const externalAudioCount = (project.audioTracks ?? []).length;

  const submitIdea = () => {
    const q = ideaInput.trim();
    if (!q || agentBusy || compositionFrozen) return;
    props.onGenerateIdea(q);
  };

  const handleWaveformClick = (barIdx: number) => {
    const clickedTick = (barIdx / WAVEFORM_BARS) * totalTicks;
    const hitSection =
      boundsList.find((b) => clickedTick >= b.startTick && clickedTick < b.endTick) ??
      boundsList[0];
    if (hitSection) {
      props.onPlaySection(hitSection.section.id);
    }
  };

  return (
    <div className="quick-wrap">
      {/* ==================== STEP 1: MINIMAL IDEA COMPOSER ==================== */}
      <section className="quick-hero">
        <div className="quick-hero-head">
          <h1 className="quick-title">描述画面，即刻成曲</h1>
          <span className="quick-tagline">
            先试听情绪，满意直接下载无损音频，想改音符随时进专业台
          </span>
        </div>

        <div className="quick-input-bar">
          <input
            className="quick-idea-input"
            value={ideaInput}
            disabled={agentBusy || compositionFrozen}
            placeholder="输入任意流派或画面：赛博 Synthwave、重金属双踩、Trap 808、爵士摇摆、国风五声、好莱坞史诗..."
            onChange={(e) => setIdeaInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submitIdea();
              }
            }}
          />
          <button
            className="btn btn-gold quick-gen-btn"
            disabled={agentBusy || compositionFrozen || !ideaInput.trim()}
            onClick={submitIdea}
          >
            {agentBusy ? "作曲中..." : "✨ 生成"}
          </button>
        </div>

        <div className="quick-hero-tools">
          <button
            type="button"
            className="btn quick-tool-action"
            disabled={agentBusy || compositionFrozen}
            onClick={() => props.onAutoSongWithLyrics(ideaInput.trim() || project.title)}
          >
            🎤 一键写词并唱出来
          </button>
          <button type="button" className="btn quick-tool-action" onClick={props.onOpenReference}>
            🔍 拆解参考歌 (.mid)
          </button>
        </div>

        <div className="quick-genre-bar">
          <div className="quick-genre-tabs" role="tablist" aria-label="16 大全音乐流派分类">
            <button
              type="button"
              role="tab"
              aria-selected={genreCategory === "modern-rhythm"}
              className={`quick-genre-tab ${genreCategory === "modern-rhythm" ? "active" : ""}`}
              onClick={() => setGenreCategory("modern-rhythm")}
            >
              🎧 现代律动 (8)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={genreCategory === "cinematic-world"}
              className={`quick-genre-tab ${genreCategory === "cinematic-world" ? "active" : ""}`}
              onClick={() => setGenreCategory("cinematic-world")}
            >
              🎬 影视 · 民族 · 古典 (8)
            </button>
            <span className="quick-genre-hint">覆盖全行业 16 流派专业曲式、真实鼓律动与空间混音</span>
          </div>

          <div className="quick-presets">
            {visibleGenres.map((g) => (
              <button
                key={g.id}
                className={`quick-preset-chip ${activeGenre?.id === g.id ? "active" : ""}`}
                disabled={agentBusy || compositionFrozen}
                title={`${g.name}（${g.defaultBpm} BPM · ${g.subgenres}）— ${g.craftSummary}`}
                onClick={() => {
                  setIdeaInput(g.name);
                  if (props.onComposeGenre) props.onComposeGenre(g.id);
                  else props.onGenerateIdea(g.name);
                }}
              >
                <span>{g.icon}</span>
                <span>{g.shortLabel}</span>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* ==================== STEP 2: RECORD-DECK PLAYER CARD ==================== */}
      <section className="quick-card">
        {/* Top Row: Play + Editable Song Name + Minimal Meta + Undo */}
        <div className="quick-play-head">
          <button
            className={`quick-big-play ${isPlaying ? "playing" : ""}`}
            onClick={props.onTogglePlayFull}
            title={isPlaying ? "停止播放" : "播放完整曲目"}
          >
            {isPlaying ? "⏹" : "▶"}
          </button>

          <div className="quick-track-meta">
            <div className="quick-track-title-row">
              <input
                className="quick-song-name"
                value={project.title}
                disabled={compositionFrozen}
                title="点击修改曲目名称"
                onChange={(e) => props.onRenameTitle(e.target.value)}
              />
              <span className="quick-license-pill">零版权可商用</span>
            </div>
            <div className="quick-meta-line">
              <span>{SOUND_PALETTE_META[soundPalette].shortLabel}</span>
              <span className="quick-meta-dot">·</span>
              <span className="quick-mono">{project.bpm} BPM</span>
              <span className="quick-meta-dot">·</span>
              <span className="quick-mono">
                {formatDuration(currentSec)} / {formatDuration(totalDurSec)}
              </span>
              {hasBackendToken && agentEngine !== "offline" && (
                <>
                  <span className="quick-meta-dot">·</span>
                  <span className="quick-engine-badge">
                    {agentEngine === "agy" ? "反重力 CLI" : "Claude CLI"}
                  </span>
                </>
              )}
            </div>
          </div>

          <button
            className="btn quick-undo-btn"
            disabled={undoCount === 0 || compositionFrozen}
            onClick={props.onUndo}
            title="撤销上一步调整"
          >
            ↩ 撤销{undoCount > 0 ? ` (${undoCount})` : ""}
          </button>
        </div>

        {/* Live Musical Energy Waveform + Click-to-Jump Sections */}
        <div className="quick-wave-stage">
          <div className="quick-waveform" role="group" aria-label="曲目能量波形，点击可跳播对应段落">
            {waveformBars.map((amp, idx) => {
              const barPct = ((idx + 0.5) / WAVEFORM_BARS) * 100;
              const passed = isPlaying && barPct <= progressPct;
              const isHead =
                isPlaying &&
                Math.abs(barPct - progressPct) < 100 / WAVEFORM_BARS;
              return (
                <button
                  key={idx}
                  type="button"
                  className={`quick-wave-bar ${passed ? "passed" : ""} ${isHead ? "head" : ""}`}
                  style={{ height: `${Math.round(amp * 100)}%` }}
                  onClick={() => handleWaveformClick(idx)}
                  title="点击从此段落开始试听"
                />
              );
            })}
          </div>

          {lyricLayer && (
            <div className="quick-lyric-strip" aria-label="实时歌词">
              <div className="quick-lyric-line">
                <span className="quick-lyric-label">歌词</span>
                <div className="quick-lyric-syllables">
                  {lyricNotes.slice(lyricStart, lyricStart + 8).map((note, index) => {
                    const active = index + lyricStart === activeLyricIndex;
                    const section = boundsList.find((b) => note.startTick >= b.startTick && note.startTick < b.endTick);
                    return (
                      <button
                        key={note.id}
                        type="button"
                        className="quick-lyric-syllable"
                        aria-current={active ? "true" : undefined}
                        title="点击从这句所在段落开始试听"
                        disabled={!section}
                        onClick={() => section && props.onPlaySection(section.section.id)}
                      >
                        {note.lyric}
                      </button>
                    );
                  })}
                </div>
                <details className="quick-vocal-export">
                  <summary className="btn">🎤 导出 .ustx/.ds</summary>
                  <div className="quick-vocal-export-options" onClick={(event) => {
                    if ((event.target as HTMLElement).closest("button")) {
                      event.currentTarget.closest("details")?.removeAttribute("open");
                    }
                  }}>
                    <button type="button" className="btn" onClick={() => props.onExportVocals("ustx", lyricLayer.id)}>OpenUTAU (.ustx)</button>
                    <button type="button" className="btn" onClick={() => props.onExportVocals("ds", lyricLayer.id)}>DiffSinger (.ds)</button>
                    {hasBackendToken && (
                      <button
                        type="button"
                        className="btn btn-gold"
                        disabled={props.vocalRenderBusy}
                        onClick={() => props.onServerVocalRender(lyricLayer.id)}
                      >
                        渲染并保存到本机
                      </button>
                    )}
                  </div>
                </details>
              </div>
              {props.vocalRenderStatus && <p className="quick-vocal-status" role="status">{props.vocalRenderStatus}</p>}
            </div>
          )}

          <div className="quick-sections-strip">
            {boundsList.map((b, idx) => {
              const playingThis = isPlaying && playTick >= b.startTick && playTick < b.endTick;
              const isLocked = lockedSectionIds.has(b.section.id);
              const secDurSec = (b.lengthTicks / project.ppq) * (60 / Math.max(20, project.bpm));
              const weightPct = (b.lengthTicks / Math.max(1, totalTicks)) * 100;
              return (
                <div
                  key={b.section.id}
                  className={`quick-sec-pill ${playingThis ? "playing" : ""}`}
                  style={{ flex: `${Math.max(18, weightPct)} 1 0` }}
                  onClick={() => props.onPlaySection(b.section.id)}
                  title={`点击跳播 ${b.section.name}`}
                >
                  <span className="quick-sec-pill-left">
                    <span className="quick-sec-idx">0{idx + 1}</span>
                    <span className="quick-sec-name">{b.section.name}</span>
                    <span className="quick-sec-dur">{Math.round(secDurSec)}s</span>
                  </span>
                  <span className="quick-sec-pill-actions" onClick={(e) => e.stopPropagation()}>
                    {isLocked && (
                      <button
                        className="quick-lock-badge"
                        title="此段在专业模式精修过，点击解除保护"
                        onClick={() => props.onUnlockSection(b.section.id)}
                      >
                        ✎
                      </button>
                    )}
                    <button
                      className="quick-sec-reroll"
                      disabled={compositionFrozen || agentBusy}
                      title="只换这一段的旋律，保留其他段落"
                      onClick={() => props.onRegenerateSection(b.section.id)}
                    >
                      🎲
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {lastPlainReason && <div className="quick-reason-banner">{lastPlainReason}</div>}

        {lastSkippedLockedNotice && (
          <div className="quick-lock-notice">
            <span>
              🔒 有 {lastSkippedLockedNotice.count} 个段落你在专业台精修过，已自动保留。
            </span>
            <button className="quick-link-btn" onClick={lastSkippedLockedNotice.retryAction}>
              也重写它们
            </button>
          </div>
        )}

        {/* Strictly 3 Intuitive Feeling Controls (Mood / Energy / Sound) */}
        <div className="quick-dial-bar">
          <div className="quick-dial-group">
            <span className="quick-dial-label">情绪</span>
            <div className="quick-seg-pair">
              <button
                className="quick-seg-btn"
                disabled={compositionFrozen || agentBusy}
                onClick={() => props.onShiftMood("darker", false)}
              >
                🌙 更暗
              </button>
              <button
                className="quick-seg-btn"
                disabled={compositionFrozen || agentBusy}
                onClick={() => props.onShiftMood("brighter", false)}
              >
                ☀ 更亮
              </button>
            </div>
          </div>

          <div className="quick-dial-group">
            <span className="quick-dial-label">张力</span>
            <div className="quick-seg-pair">
              <button
                className="quick-seg-btn"
                disabled={compositionFrozen || agentBusy}
                onClick={() => props.onShiftEnergy("calmer", false)}
              >
                🍃 更松
              </button>
              <button
                className="quick-seg-btn"
                disabled={compositionFrozen || agentBusy}
                onClick={() => props.onShiftEnergy("intense", false)}
              >
                🔥 更燃
              </button>
            </div>
          </div>

          <button
            className="quick-reroll-pill"
            disabled={compositionFrozen || agentBusy}
            onClick={() => props.onRerollAll(false)}
          >
            🎲 换一版
          </button>
        </div>

        {/* Clean Sound Palette Selector */}
        <div className="quick-palette-strip">
          {(Object.keys(SOUND_PALETTE_META) as SoundPalette[]).map((pKey) => {
            const info = SOUND_PALETTE_META[pKey];
            return (
              <button
                key={pKey}
                className={`quick-palette-btn ${soundPalette === pKey ? "active" : ""}`}
                onClick={() => props.onSelectPalette(pKey)}
              >
                <span>{info.icon}</span>
                <span>{info.shortLabel}</span>
              </button>
            );
          })}
          <button
            className="quick-palette-btn quick-hub-btn"
            title="浏览 36+ 种真实采样乐器或导入本地 .sf2 音源"
            onClick={props.onOpenInstrumentHub}
          >
            <span>🎻</span>
            <span>更多乐器</span>
          </button>
        </div>

        {/* ==================== STEP 3: CLEAN ACTION BAR + COLLAPSIBLE DRAWER ==================== */}
        <div className="quick-export-bar">
          <div className="quick-export-primary">
            <button
              className="btn btn-gold quick-export-main"
              disabled={Boolean(wavExportProgress)}
              onClick={() => props.onExportWav(false)}
            >
              {wavExportProgress ? `⏳ ${wavExportProgress}` : "📥 导出音频 (.wav)"}
            </button>
            {props.isDesktopMode && (
              <div
                className="desktop-drag-pill"
                draggable
                title="桌面版专属：按住直接将 MIDI 拖进 Ardour / Reaper / FL Studio / Cubase / 桌面"
                onDragStart={(e) => {
                  e.preventDefault();
                  props.onDesktopDragMidi?.();
                }}
              >
                🧲 拖 MIDI 进 DAW
              </div>
            )}
            <button className="btn quick-ghost-btn" onClick={props.onCopyShareLink}>
              🔗 分享
            </button>
            <button
              className={`btn quick-ghost-btn ${showAdvancedDrawer ? "active" : ""}`}
              onClick={() => {
                setShowAdvancedDrawer((v) => {
                  const next = !v;
                  if (next) props.onRefreshReaper?.();
                  return next;
                });
              }}
            >
              🎛 {showAdvancedDrawer ? "收起微调" : "展开微调"}
              {externalAudioCount > 0 ? ` (${activeLayerCount}+${externalAudioCount})` : ""}
            </button>
          </div>

          <button
            className="btn quick-expert-cta"
            onClick={() => props.onOpenExpertMode(project.sections[0]?.id)}
          >
            🎚️ 进入专业精修 →
          </button>
        </div>

        {/* Collapsible Secondary Drawer (Stems, Audio Overlay, Seamless Loop, Recipe, Local CLI Engine) */}
        {showAdvancedDrawer && (
          <div className="quick-drawer">
            <div className="quick-drawer-row">
              <span className="quick-drawer-label">音轨开关</span>
              <div className="quick-tweak-controls">
                {project.layers.map((layer) => {
                  const fallback = LAYER_SWITCH_META.find((m) => m.role === layer.role);
                  const icon = layer.instrumentPalette
                    ? SOUND_PALETTE_META[layer.instrumentPalette].icon
                    : (fallback?.icon ?? "🎵");
                  const active = !layer.muted;
                  return (
                    <button
                      key={layer.id}
                      className={`quick-layer-pill ${active ? "on" : "off"}`}
                      onClick={() => props.onToggleLayerMute(layer.id)}
                    >
                      <span>{icon}</span>
                      <span>{layer.name}</span>
                    </button>
                  );
                })}
                {(project.audioTracks ?? []).map((clip) => (
                  <span key={clip.id} className="quick-audio-chip-wrap">
                    <button
                      className={`quick-layer-pill audio-pill ${!clip.muted ? "on" : "off"}`}
                      onClick={() => props.onToggleAudioMute(clip.id)}
                      title={`${clip.fileName} (${clip.durationSec}s${clip.loop ? " · 循环" : ""})`}
                    >
                      <span>🎙️</span>
                      <span>{clip.name}</span>
                    </button>
                    <button
                      className="quick-audio-del"
                      title="移除此音频轨"
                      onClick={() => props.onRemoveAudioTrack(clip.id)}
                    >
                      ✕
                    </button>
                  </span>
                ))}
                <button
                  className="quick-layer-pill add-audio-pill"
                  title="叠加人声干声、真实乐器或雨声环境音频（WAV / MP3 / OGG）"
                  onClick={props.onImportAudioClick}
                >
                  <span>＋</span>
                  <span>叠一层音频</span>
                </button>
              </div>
            </div>

            <div className="quick-drawer-row">
              <span className="quick-drawer-label">实用工具</span>
              <div className="quick-tweak-controls">
                <button
                  className="btn"
                  disabled={Boolean(wavExportProgress)}
                  title="渲染两遍并回卷混响尾音，适合游戏与短视频无缝循环"
                  onClick={() => props.onExportWav(true)}
                >
                  🔁 导出无缝循环版 (.wav)
                </button>
                <button
                  className="btn"
                  title="导出 REAPER 工程（含管弦表情 CC），双击即可在 REAPER 打开"
                  onClick={() => props.onExportReaperRpp?.()}
                >
                  🎛️ REAPER (.rpp)
                </button>
                <button
                  className="btn"
                  title="导出带歌词的乐谱，可用 MuseScore 等软件打开"
                  onClick={() => props.onExportMusicXml?.()}
                >
                  🎼 带歌词乐谱 (.musicxml)
                </button>
                {props.reaperConnected === true && (
                  <button
                    className="btn btn-gold quick-reaper-push"
                    disabled={Boolean(props.reaperBusy)}
                    title="安全追加：把当前曲目推入已连接的 REAPER，不覆盖原有轨道与 BPM"
                    onClick={() => props.onPushReaper?.()}
                  >
                    ⚡ 推入 REAPER
                  </button>
                )}
                {props.isDesktopMode && (
                  <>
                    {props.preparedWavReady ? (
                      <div
                        className="desktop-drag-chip ready"
                        draggable
                        title="按住直接将刚渲染好的无损 WAV 拖到 DAW 音轨"
                        onDragStart={(e) => {
                          e.preventDefault();
                          props.onDesktopDragPreparedWav?.();
                        }}
                      >
                        🧲 按住拖 WAV 进 DAW
                      </div>
                    ) : (
                      <button
                        className="btn"
                        disabled={Boolean(wavExportProgress)}
                        onClick={() => props.onDesktopPrepareWav?.()}
                      >
                        🎵 准备 WAV 拖出包
                      </button>
                    )}
                    <button
                      className="btn"
                      onClick={() => props.onDesktopOpenHandoffDir?.()}
                    >
                      📂 打开 DAW 交接目录
                    </button>
                  </>
                )}
                {hasBackendToken && (
                  <select
                    className="select quick-engine-select"
                    value={agentEngine}
                    disabled={agentBusy}
                    title="切换本机作曲大模型或内置极速引擎"
                    onChange={(e) =>
                      props.onChangeAgentEngine(e.target.value as "offline" | "agy" | "claude")
                    }
                  >
                    {cliProviders.some((p) => p.provider === "agy" && p.installed) && (
                      <option value="agy">🧠 作曲引擎：反重力 CLI (免 Key)</option>
                    )}
                    {cliProviders.some((p) => p.provider === "claude" && p.installed) && (
                      <option value="claude">🟣 作曲引擎：Claude CLI</option>
                    )}
                    <option value="offline">⚡ 作曲引擎：内置极速引擎</option>
                  </select>
                )}
              </div>
            </div>

            <div className="quick-recipe">
              <div className="quick-recipe-head">
                <span className="quick-recipe-title">📋 本曲作曲创作单</span>
                <button
                  className="quick-link-btn"
                  onClick={() => setShowProTheory((v) => !v)}
                >
                  {showProTheory ? "收起乐理参数 ▴" : "查看底层乐理参数 ▾"}
                </button>
              </div>
              <div className="quick-recipe-rows">
                {recipeRows.map((row) => (
                  <div key={row.key} className="quick-recipe-row">
                    <span className="quick-recipe-key">{row.label}</span>
                    <div className="quick-recipe-val">
                      <div>{row.plainValue}</div>
                      {showProTheory && <div className="quick-recipe-pro">{row.proDetail}</div>}
                    </div>
                  </div>
                ))}
                {activeGenre && (
                  <div className="quick-recipe-row">
                    <span className="quick-recipe-key">流派精髓</span>
                    <div className="quick-recipe-val">
                      <div>
                        {activeGenre.icon} <strong>{activeGenre.name}</strong> · {activeGenre.craftSummary}
                      </div>
                      <div className="quick-genre-pitfall">
                        <span>🛡️ 避坑：{activeGenre.antiPitfalls[0]}</span>
                        {showProTheory && (
                          <span> · 免费音源推荐：{activeGenre.freeLibrariesHint}</span>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
