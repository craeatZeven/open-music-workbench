import React, { useMemo, useState } from "react";
import {
  QUICK_IDEA_PRESETS,
  buildPlainRecipeSummary,
  getAllSectionTickBounds,
  getProjectDurationSeconds,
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
  onChangeAgentEngine: (engine: "offline" | "agy" | "claude") => void;
  onRenameTitle: (title: string) => void;
  onGenerateIdea: (ideaText: string) => void;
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
  onOpenExpertMode: (focusSectionId?: string) => void;
}

const LAYER_SWITCH_META: Array<{ role: LayerRole; icon: string; label: string }> = [
  { role: "melody", icon: "🎼", label: "主旋律" },
  { role: "harmony", icon: "🎹", label: "和声伴奏" },
  { role: "bass", icon: "🎻", label: "低音" },
  { role: "drums", icon: "🥁", label: "轻打击" },
];

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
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
  const [showProTheory, setShowProTheory] = useState(false);

  const boundsList = useMemo(() => getAllSectionTickBounds(project), [project]);
  const totalTicks = boundsList[boundsList.length - 1]?.endTick ?? project.ppq * 16;
  const totalDurSec = getProjectDurationSeconds(project);
  const progressPct = totalTicks > 0 ? Math.max(0, Math.min(100, (playTick / totalTicks) * 100)) : 0;
  const currentSec = (playTick / project.ppq) * (60 / Math.max(20, project.bpm));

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

  const submitIdea = () => {
    const q = ideaInput.trim();
    if (!q || agentBusy || compositionFrozen) return;
    props.onGenerateIdea(q);
  };

  return (
    <div className="quick-wrap">
      {/* 1. HERO IDEA COMPOSER */}
      <section className="quick-hero">
        <div className="quick-hero-top">
          <div>
            <h1 className="quick-title">一句话写出可精修的完整配乐</h1>
            <p className="quick-sub">
              底层自动走标准作曲流程（曲式 → 调式和弦 → 四轨编曲 → 冲突柔化），满意直接导出无损 WAV，想微调随时进专业模式。
            </p>
          </div>
          {hasBackendToken && (
            <select
              className="select quick-engine-select"
              value={agentEngine}
              disabled={agentBusy}
              title="切换作曲大模型或内置极速引擎"
              onChange={(e) => props.onChangeAgentEngine(e.target.value as "offline" | "agy" | "claude")}
            >
              {cliProviders.some((p) => p.provider === "agy" && p.installed) && (
                <option value="agy">🧠 反重力 CLI (免 Key)</option>
              )}
              {cliProviders.some((p) => p.provider === "claude" && p.installed) && (
                <option value="claude">🟣 Claude CLI</option>
              )}
              <option value="offline">⚡ 内置极速引擎</option>
            </select>
          )}
        </div>

        <div className="quick-input-bar">
          <input
            className="quick-idea-input"
            value={ideaInput}
            disabled={agentBusy || compositionFrozen}
            placeholder="描述画面、情绪或用途，如“深夜雨中的独行钢琴”“奇幻森林探索 BGM”..."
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
            {agentBusy ? "⏳ 作曲中..." : "✨ 一键成曲"}
          </button>
        </div>

        <div className="quick-presets">
          <span className="quick-presets-label">没灵感？直接点一个场景：</span>
          {QUICK_IDEA_PRESETS.map((preset) => (
            <button
              key={preset.id}
              className="quick-preset-chip"
              disabled={agentBusy || compositionFrozen}
              onClick={() => {
                setIdeaInput(preset.prompt);
                props.onGenerateIdea(preset.prompt);
              }}
            >
              <span>{preset.icon}</span>
              <span>{preset.label}</span>
            </button>
          ))}
        </div>
      </section>

      {/* 2. RESULT PLAY CARD & SECTION TIMELINE */}
      <section className="quick-card">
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
              <span className="quick-license-pill">✓ 零版权可商用</span>
            </div>
            <div className="quick-progress-row">
              <div className="quick-progress-track">
                <div className="quick-progress-fill" style={{ width: `${progressPct}%` }} />
              </div>
              <span className="quick-time">
                {formatDuration(currentSec)} / {formatDuration(totalDurSec)}
              </span>
            </div>
          </div>

          <div className="row" style={{ gap: 6, flexShrink: 0 }}>
            <button
              className="btn"
              disabled={undoCount === 0 || compositionFrozen}
              onClick={props.onUndo}
              title="撤销上一步调整"
            >
              ↩ 撤销{undoCount > 0 ? ` (${undoCount})` : ""}
            </button>
          </div>
        </div>

        {lastPlainReason && <div className="quick-reason-banner">✨ {lastPlainReason}</div>}

        {lastSkippedLockedNotice && (
          <div className="quick-lock-notice">
            <span>
              🔒 有 {lastSkippedLockedNotice.count} 个段落你在专业模式里精修过，已自动保留。
            </span>
            <button className="quick-link-btn" onClick={lastSkippedLockedNotice.retryAction}>
              也重写它们
            </button>
          </div>
        )}

        {/* Section Cards (Jump Play + Single-Section Reroll + Hand-Edited Lock Badge) */}
        <div className="quick-sections-grid">
          {boundsList.map((b, idx) => {
            const playingThis = isPlaying && playTick >= b.startTick && playTick < b.endTick;
            const isLocked = lockedSectionIds.has(b.section.id);
            const secDurSec = (b.lengthTicks / project.ppq) * (60 / Math.max(20, project.bpm));
            return (
              <div
                key={b.section.id}
                className={`quick-sec-card ${playingThis ? "playing" : ""}`}
                onClick={() => props.onPlaySection(b.section.id)}
              >
                <div className="quick-sec-top">
                  <span className="quick-sec-idx">0{idx + 1}</span>
                  <strong className="quick-sec-name">{b.section.name}</strong>
                  <span className="quick-sec-dur">{Math.round(secDurSec)}s</span>
                </div>
                <div className="quick-sec-foot" onClick={(e) => e.stopPropagation()}>
                  {isLocked ? (
                    <button
                      className="quick-lock-badge"
                      title="此段在专业模式精修过，点击解除保护"
                      onClick={() => props.onUnlockSection(b.section.id)}
                    >
                      ✎ 已精修保留
                    </button>
                  ) : (
                    <span className="quick-sec-hint">点击跳播</span>
                  )}
                  <button
                    className="quick-sec-reroll"
                    disabled={compositionFrozen || agentBusy}
                    title="只重做这一段的旋律，保留其他段落"
                    onClick={() => props.onRegenerateSection(b.section.id)}
                  >
                    🎲 换这段
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* 3. STRICTLY 6 HUMAN-FRIENDLY TWEAK CONTROLS */}
        <div className="quick-tweaks-box">
          {/* Composer-layer tweaks (respect sectionLocks) */}
          <div className="quick-tweak-row">
            <span className="quick-tweak-label">微调方向</span>
            <div className="quick-tweak-controls">
              <button
                className="btn"
                disabled={compositionFrozen || agentBusy}
                onClick={() => props.onRerollAll(false)}
              >
                🎲 换一版
              </button>
              <div className="quick-pair">
                <button
                  className="btn"
                  disabled={compositionFrozen || agentBusy}
                  onClick={() => props.onShiftMood("brighter", false)}
                >
                  ☀ 更亮
                </button>
                <button
                  className="btn"
                  disabled={compositionFrozen || agentBusy}
                  onClick={() => props.onShiftMood("darker", false)}
                >
                  🌙 更暗
                </button>
              </div>
              <div className="quick-pair">
                <button
                  className="btn"
                  disabled={compositionFrozen || agentBusy}
                  onClick={() => props.onShiftEnergy("calmer", false)}
                >
                  🍃 更松
                </button>
                <button
                  className="btn"
                  disabled={compositionFrozen || agentBusy}
                  onClick={() => props.onShiftEnergy("intense", false)}
                >
                  🔥 更燃
                </button>
              </div>
            </div>
          </div>

          {/* Render-layer: 5 MIT Sound Palettes (zero note mutation, instant audition) */}
          <div className="quick-tweak-row">
            <span className="quick-tweak-label">更换音色</span>
            <div className="quick-palette-grid">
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
                title="浏览 36+ 种真实采样乐器或直接拖入外部 .sf2 免费音源"
                onClick={props.onOpenInstrumentHub}
              >
                <span>🎻</span>
                <span>36+乐器 / SF2</span>
              </button>
            </div>
          </div>

          {/* Render-layer: ALL MIDI instrument tracks + external audio tracks */}
          <div className="quick-tweak-row">
            <span className="quick-tweak-label">音轨开关</span>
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
                title="叠加人声干声、真实乐器或雨声环境音频（WAV / MP3 / OGG），导出 WAV 时一起混音"
                onClick={props.onImportAudioClick}
              >
                <span>＋</span>
                <span>叠一层音频</span>
              </button>
            </div>
          </div>
        </div>

        {/* 4. TRANSPARENT 4-ROW "创作单" (Proof of Standard Music Workflow) */}
        <div className="quick-recipe">
          <div className="quick-recipe-head">
            <span className="quick-recipe-title">📋 本曲标准作曲创作单</span>
            <button
              className="quick-link-btn"
              onClick={() => setShowProTheory((v) => !v)}
            >
              {showProTheory ? "收起乐理参数 ▴" : "为什么这样编？查看乐理参数 ▾"}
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
          </div>
        </div>

        {/* 5. DIRECT EXPORT ACTION BAR ("满意直接出，想精修一键钻进去") */}
        <div className="quick-export-bar">
          <div className="quick-export-primary">
            <button
              className="btn btn-play quick-export-btn"
              disabled={Boolean(wavExportProgress)}
              onClick={() => props.onExportWav(false)}
            >
              {wavExportProgress ? `⏳ ${wavExportProgress}` : "📥 直接导出音频 (.wav)"}
            </button>
            <button
              className="btn quick-export-btn"
              disabled={Boolean(wavExportProgress)}
              title="渲染两遍并回卷混响尾音，可直接放进游戏引擎或短视频无缝循环播放"
              onClick={() => props.onExportWav(true)}
            >
              🔁 导出无缝循环版 (.wav)
            </button>
            <button className="btn quick-export-btn" onClick={props.onCopyShareLink}>
              🔗 复制分享链接
            </button>
          </div>

          <button
            className="btn quick-expert-cta"
            onClick={() => props.onOpenExpertMode(project.sections[0]?.id)}
          >
            🎚️ 进入专业精修（改音符 / 和弦 / 换真音色） →
          </button>
        </div>
      </section>
    </div>
  );
}
