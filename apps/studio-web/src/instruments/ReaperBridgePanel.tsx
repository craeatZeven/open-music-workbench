import React, { useEffect, useRef, useState } from "react";
import { ALL_GENRE_BLUEPRINTS, type AllGenreId, type ReharmonizeStyle } from "@omp/core";
import {
  MAX_REHARMONIZE_SECTION_IDS,
  REAPER_STYLE_OPTIONS,
  collectOpenPluginLinks,
  describeFxChainTracks,
  evaluateRenderLoudnessHealth,
  formatAudioDuration,
  formatReaperStatusBadge,
  toggleSectionSelection,
  type ReaperBridgeStatus,
  type ReaperFxChainResult,
  type ReaperReharmonizeFeedback,
  type ReaperRenderPreviewResult,
} from "../reaper-bridge-helpers.js";

export type ReaperBusyAction =
  | "push"
  | "pull"
  | "reharmonize"
  | "transport"
  | "apply-fx"
  | "render-preview"
  | "export-rpp"
  | "export-musicxml";

export interface ReaperBridgePanelProps {
  /** 工程发生整体替换（导入、重置、拉回）时递增，用以清空旧曲目局部选区与手选流派。 */
  projectEpoch: number;
  /** 当前工程的曲式段落，用于局部重配的多选筹码。 */
  sections: ReadonlyArray<{ id: string; name: string; kind: string; barCount: number }>;
  /** 由工程流派标签推断出的默认流派；用户手选后以手选为准。 */
  defaultGenreId: AllGenreId;
  fxChainResult: ReaperFxChainResult | null;
  renderPreview: ReaperRenderPreviewResult | null;
  /** 本地后端（含 Tauri 桌面内置后端）是否在线；false 即零后端纯浏览器模式。 */
  hasBackend: boolean;
  status: ReaperBridgeStatus | null;
  /** 正在检测 REAPER 桥接心跳（独立于写操作锁，不会打断正在进行的同步）。 */
  checking: boolean;
  /** 正在进行的 REAPER 写/同步/落盘操作。 */
  busy: ReaperBusyAction | null;
  /** 拉回时后端返回 COMPOSITION_FROZEN，需要用户明确确认后才解冻覆盖。 */
  frozenPrompt: boolean;
  reharmResult: ReaperReharmonizeFeedback | null;
  /** 下一次落盘将写入的 handoff/vN 目录号。 */
  nextRevision: number;
  onRefreshStatus: () => void;
  onTransport: (action: "play" | "stop" | "goto_bar") => void;
  onPush: (mode: "append" | "overwrite") => void;
  onPull: (unfreeze: boolean) => void;
  onDismissFrozenPrompt: () => void;
  /** sectionIds 省略表示全曲；非空时只原地修补所选段落。 */
  onReharmonize: (style: ReharmonizeStyle, sectionIds?: string[]) => void;
  onDismissReharmResult: () => void;
  onApplyFxChain: (genre: AllGenreId, includeReverbBus: boolean) => void;
  onDismissFxChainResult: () => void;
  onRenderPreview: (options: { bounds: "project" | "time_selection"; sampleRate: 44100 | 48000 }) => void;
  onDismissRenderPreview: () => void;
  onExportRpp: (target: "disk" | "download") => void;
  onExportMusicXml: (target: "disk" | "download") => void;
}

const REAPER_DOWNLOAD_URL = "https://www.reaper.fm/";
const FALLBACK_INSTALL_COMMAND = "pnpm --filter @omp/daw-mcp install:reaper";

export function ReaperBridgePanel(props: ReaperBridgePanelProps) {
  const { hasBackend, status, checking, busy, frozenPrompt, reharmResult, fxChainResult, renderPreview } = props;
  const [style, setStyle] = useState<ReharmonizeStyle>("cinematic-epic");
  const [overwrite, setOverwrite] = useState(false);
  const [selectedSections, setSelectedSections] = useState<string[]>([]);
  const [manualGenre, setManualGenre] = useState<AllGenreId | null>(null);
  const [reverbBus, setReverbBus] = useState(true);
  const [renderBounds, setRenderBounds] = useState<"project" | "time_selection">("project");
  const [sampleRate, setSampleRate] = useState<44100 | 48000>(48000);
  const [audioLoadError, setAudioLoadError] = useState(false);

  useEffect(() => {
    setSelectedSections([]);
    setManualGenre(null);
    setAudioLoadError(false);
  }, [props.projectEpoch]);

  useEffect(() => {
    setAudioLoadError(false);
  }, [renderPreview?.fileName]);

  const sectionIds = props.sections.map((section) => section.id);
  const sectionIdsKey = JSON.stringify(sectionIds);
  useEffect(() => {
    // 工程切换或段落被删后，清掉已失效的选择。
    const valid = JSON.parse(sectionIdsKey) as string[];
    setSelectedSections((prev) => {
      const kept = prev.filter((id) => valid.includes(id));
      if (kept.length === valid.length) return prev.length === 0 ? prev : [];
      return kept.length === prev.length ? prev : kept;
    });
  }, [sectionIdsKey]);
  const validSelection = selectedSections.filter((id) => sectionIds.includes(id));
  // 与 toggleSectionSelection 同一心智：全部段落都在选择里即等于全曲。
  const activeSections = validSelection.length === sectionIds.length ? [] : validSelection;
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const badge = formatReaperStatusBadge(status, hasBackend);
  const online = hasBackend && badge.tone === "online";
  const working = busy !== null;
  const offlineReason = "REAPER 未连接：请先按下方两步安装桥接脚本，并在 REAPER 中启动它";
  const liveTitle = (idle: string) => (online ? idle : offlineReason);
  const installCommand = status?.installCommand || FALLBACK_INSTALL_COMMAND;
  const selectedStyle = REAPER_STYLE_OPTIONS.find((option) => option.id === style);
  const genre = manualGenre ?? props.defaultGenreId;
  const fxLinks = fxChainResult ? collectOpenPluginLinks(fxChainResult) : [];
  const fxBusName = fxChainResult?.applied?.reverbBusName;
  const fxApplied = fxChainResult?.destination === "reaper";
  const fxSkipped = fxChainResult?.applied?.skippedUntagged ?? [];
  const renderHealth = renderPreview ? evaluateRenderLoudnessHealth(renderPreview) : null;
  const finite = (value: number | null | undefined): value is number =>
    typeof value === "number" && Number.isFinite(value);

  async function copyInstallCommand() {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(installCommand);
      setCopyState("copied");
      copyTimerRef.current = window.setTimeout(() => {
        setCopyState("idle");
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      setCopyState("failed");
    }
  }

  return (
    <section className="reaper-panel" aria-label="REAPER 双向协同">
      {/* ---- 连接状态头栏 ---- */}
      <header className="reaper-head">
        <div className="reaper-status" title={badge.detail}>
          <i className={`reaper-dot ${badge.tone}`} aria-hidden="true" />
          <strong className="reaper-status-text">
            {badge.tone === "online"
              ? badge.detail
              : badge.tone === "offline"
                ? "REAPER 未连接"
                : "纯浏览器模式（支持直接导出 .rpp / .musicxml）"}
          </strong>
        </div>
        <div className="reaper-head-actions">
          {online && (
            <div className="reaper-transport" role="group" aria-label="REAPER 走带">
              <button
                className="btn"
                disabled={working}
                onClick={() => props.onTransport("play")}
                title="让 REAPER 从当前位置开始播放"
              >
                ▶ 播放
              </button>
              <button
                className="btn"
                disabled={working}
                onClick={() => props.onTransport("stop")}
                title="停止 REAPER 走带"
              >
                ⏹ 停止
              </button>
              <button
                className="btn"
                disabled={working}
                onClick={() => props.onTransport("goto_bar")}
                title="把 REAPER 播放头移回第 1 小节"
              >
                ⏮ 回第1小节
              </button>
            </div>
          )}
          {hasBackend && (
            <button
              className="btn"
              disabled={checking || working}
              onClick={props.onRefreshStatus}
              title="重新读取 REAPER 桥接心跳"
            >
              {checking ? "⏳ 检测中…" : "🔄 检测连接"}
            </button>
          )}
        </div>
      </header>

      <p className="reaper-lead">
        <strong>🎛️ 双 DAW 交接：</strong>
        除 Ardour 外，也可以把乐谱交给 REAPER 精修 —— 本工作台保持「锁旋律歌词、只动和声」的安全边界，REAPER 里的改动可一键拉回。
      </p>

      {/* ---- 实时双向协同（仅本地后端可用） ---- */}
      {hasBackend && (
        <div className="reaper-live">
          <div className="reaper-live-row">
            <button
              className="btn btn-gold"
              disabled={!online || working}
              title={liveTitle("把当前（含未保存微调）的曲目推入 REAPER")}
              onClick={() => props.onPush(overwrite ? "overwrite" : "append")}
            >
              {busy === "push" ? "⏳ 推入中…" : "⚡ 推入 REAPER"}
            </button>
            <label
              className={`reaper-check ${overwrite ? "danger" : ""}`}
              title="默认安全追加：不覆盖 REAPER 里原有轨道与 BPM。勾选后才会覆盖。"
            >
              <input
                type="checkbox"
                checked={overwrite}
                disabled={!online || working}
                onChange={(e) => setOverwrite(e.target.checked)}
              />
              覆盖当前轨道（默认安全追加，不覆盖原轨与 BPM）
            </label>
          </div>

          <div className="reaper-live-row">
            <button
              className="btn btn-emerald"
              disabled={!online || working}
              title={liveTitle("把 REAPER 里的精修结果读回到本工作台")}
              onClick={() => props.onPull(false)}
            >
              {busy === "pull" ? "⏳ 拉回中…" : "📥 从 REAPER 拉回精修"}
            </button>
            <span className="reaper-hint">在 REAPER 里改完音符、力度或轨道后，一键读回并可撤销。</span>
          </div>

          {frozenPrompt && (
            <div className="reaper-frozen" role="region" aria-live="assertive" aria-label="作曲区已冻结确认">
              <div className="reaper-frozen-text">
                <strong>🧊 当前作曲区已冻结</strong>
                <span>拉回会覆盖你已冻结的作曲内容，不会静默执行。确认后将先解冻再拉回（工作台工程可 ↩️ 撤销，解冻状态需另行恢复）。</span>
              </div>
              <div className="row reaper-frozen-actions">
                <button
                  className="btn btn-emerald"
                  disabled={working}
                  onClick={() => props.onPull(true)}
                >
                  🌿 解冻并拉回精修
                </button>
                <button className="btn" disabled={working} onClick={props.onDismissFrozenPrompt}>
                  取消
                </button>
              </div>
            </div>
          )}

          <div className="reaper-live-row reaper-reharm">
            <span className="reaper-reharm-label">✨ 锁旋律重配和声</span>
            <select
              className="select"
              value={style}
              disabled={!online || working}
              title={selectedStyle ? `${selectedStyle.label}：${selectedStyle.scenario}` : undefined}
              onChange={(e) => setStyle(e.target.value as ReharmonizeStyle)}
            >
              {REAPER_STYLE_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label} · {option.scenario}
                </option>
              ))}
            </select>
            {props.sections.length > 1 && (
              <div className="reaper-section-chips" role="group" aria-label="重配范围">
                <button
                  type="button"
                  className={`reaper-section-chip ${activeSections.length === 0 ? "active" : ""}`}
                  aria-pressed={activeSections.length === 0}
                  disabled={!online || working}
                  onClick={() => setSelectedSections([])}
                >
                  全曲
                </button>
                {props.sections.map((section) => {
                  const active = activeSections.includes(section.id);
                  const atLimit = !active
                    && activeSections.length >= MAX_REHARMONIZE_SECTION_IDS
                    && activeSections.length + 1 < sectionIds.length;
                  return (
                    <button
                      key={section.id}
                      type="button"
                      className={`reaper-section-chip ${active ? "active" : ""}`}
                      aria-pressed={active}
                      disabled={!online || working || atLimit}
                      title={
                        atLimit
                          ? `单次局部重配最多勾选 ${MAX_REHARMONIZE_SECTION_IDS} 段，更多请直接点「全曲」`
                          : `${section.kind} · ${section.barCount} 小节`
                      }
                      onClick={() =>
                        setSelectedSections(toggleSectionSelection(activeSections, section.id, sectionIds))
                      }
                    >
                      {section.name}
                    </button>
                  );
                })}
              </div>
            )}
            <button
              className="btn btn-primary"
              disabled={!online || working}
              title={liveTitle("只重配和声并回推 REAPER，旋律与歌词保持原样")}
              onClick={() => props.onReharmonize(style, activeSections.length > 0 ? activeSections : undefined)}
            >
              {busy === "reharmonize"
                ? "⏳ 重配中…"
                : activeSections.length > 0
                  ? `重配选中 ${activeSections.length} 段（原地补丁）`
                  : "锁旋律重配并回推 REAPER"}
            </button>
            {activeSections.length > 0 && (
              <span className="reaper-hint">
                仅修改选中段伴奏，其它段手改音符保持不动
                {activeSections.length >= MAX_REHARMONIZE_SECTION_IDS
                  ? `（已达单次局部重配上限 ${MAX_REHARMONIZE_SECTION_IDS} 段，如需更多请选「全曲」）`
                  : "。"}
              </span>
            )}
          </div>

          {reharmResult && (
            <div className="reaper-result" role="status">
              <div className="reaper-result-main">
                <span className="reaper-result-chip ok">🔒 旋律与歌词 100% 锁定未改</span>
                <span className="reaper-result-chip">
                  {reharmResult.styleLabel} · 避免音 {reharmResult.avoidBefore} → {reharmResult.avoidAfter}
                </span>
                {reharmResult.skippedUntagged.length > 0 && (
                  <span
                    className="reaper-result-chip warn"
                    title={reharmResult.skippedUntagged.join("、")}
                  >
                    已跳过 {reharmResult.skippedUntagged.length} 条未标记用户轨
                  </span>
                )}
                {!reharmResult.appliedToProject && (
                  <span className="reaper-result-chip warn">
                    {reharmResult.applyReason === "COMPOSITION_FROZEN"
                      ? "作曲区已冻结：仅回推 REAPER，未改本地曲目"
                      : "仅回推 REAPER，未改本地曲目"}
                  </span>
                )}
                <button
                  className="reaper-result-close"
                  onClick={props.onDismissReharmResult}
                  aria-label="关闭结果条"
                  title="关闭"
                >
                  ✕
                </button>
              </div>
              {reharmResult.chordsSummary.length > 0 && (
                <div className="reaper-result-chords">
                  {reharmResult.chordsSummary.slice(0, 8).join(" → ")}
                  {reharmResult.chordsSummary.length > 8 ? " …" : ""}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ---- 流派开源音色与混音链（离线 / 纯浏览器下为配方预览） ---- */}
      <div className="reaper-pro-section">
        <div className="reaper-pro-row">
          <select
            className="select"
            aria-label="音色链流派"
            value={genre}
            disabled={working}
            onChange={(e) => setManualGenre(e.target.value as AllGenreId)}
          >
            {ALL_GENRE_BLUEPRINTS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.shortLabel}
              </option>
            ))}
          </select>
          <label className="reaper-check" title="各轨共用一条混响发送轨；取消勾选则每轨各挂一个混响。">
            <input
              type="checkbox"
              checked={reverbBus}
              disabled={working}
              onChange={(e) => setReverbBus(e.target.checked)}
            />
            共享混响 Bus
          </label>
          <button
            className={`btn ${online ? "btn-gold" : ""}`}
            disabled={working}
            title={
              online
                ? "按流派给 REAPER 里由工作台推入的四类轨道挂载乐器、效果器与混音参数"
                : "REAPER 未连接：只生成配方与免费插件链接，不会改动任何工程"
            }
            onClick={() => props.onApplyFxChain(genre, reverbBus)}
          >
            {busy === "apply-fx"
              ? online
                ? "⏳ 挂载中…"
                : "⏳ 生成中…"
              : online
                ? "🎹 自动挂载开源音色链"
                : "🎹 预览流派开源音色配方"}
          </button>
        </div>

        {fxChainResult && (
          <div className="reaper-fx-result" role="status">
            <div className="reaper-result-main">
              <span className={`reaper-result-chip ${fxApplied ? "ok" : "warn"}`}>
                {fxApplied ? "已挂载到 REAPER" : "离线配方 · 未改动 REAPER"}
              </span>
              <span className="reaper-result-chip">{fxChainResult.plan.genreName}</span>
              <button
                className="reaper-result-close"
                onClick={props.onDismissFxChainResult}
                aria-label="关闭音色链结果"
                title="关闭"
              >
                ✕
              </button>
            </div>
            <div className="reaper-fx-grid">
              {describeFxChainTracks(fxChainResult, fxApplied ? !fxBusName : !reverbBus).map((row) => (
                <div key={row.role} className="reaper-fx-card">
                  <strong>{row.roleLabel}</strong>
                  <span className={`reaper-fx-plugin ${row.instrument.tone}`} title={row.instrument.fullName}>
                    {row.instrument.label}
                  </span>
                  <div className="reaper-fx-slots">
                    {row.fx.map((chip, index) => (
                      <span key={`${index}-${chip.fullName}`} className={`reaper-fx-plugin ${chip.tone}`} title={chip.fullName}>
                        {chip.label}
                      </span>
                    ))}
                  </div>
                  <small>{row.soundbankHint}</small>
                </div>
              ))}
            </div>
            {(fxApplied ? Boolean(fxBusName) : reverbBus) && (
              <div className="reaper-fx-line">
                共享混响：
                {fxApplied
                  ? `${fxBusName}${fxChainResult.applied?.reverbFxLoaded ? ` · ${fxChainResult.applied.reverbFxLoaded}` : ""}`
                  : (fxChainResult.plan.reverbBus.candidates[0] ?? fxChainResult.plan.reverbBus.trackName)}
              </div>
            )}
            {fxLinks.length > 0 && (
              <div className="reaper-fx-line reaper-fx-links">
                <span>{fxApplied ? "尚未安装（免费开源）：" : "推荐的免费开源插件："}</span>
                {fxLinks.map((entry) => (
                  <a
                    key={entry.id}
                    href={entry.downloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={entry.spdxLicense}
                  >
                    {entry.displayName} ↗
                  </a>
                ))}
              </div>
            )}
            {fxSkipped.length > 0 && (
              <div className="reaper-fx-line warn" title={fxSkipped.join("、")}>
                已跳过 {fxSkipped.length} 条未标记用户轨，未改动它们。
              </div>
            )}
            <div className="reaper-fx-line fine" title={fxChainResult.plan.complianceNotice}>
              本项目不打包插件二进制；用 GPL 插件渲染出的音频不受 GPL 传染，音色库请遵循各自授权。
            </div>
          </div>
        )}
      </div>

      {/* ---- 成品渲染回听 + 响度体检（仅本地后端） ---- */}
      {hasBackend && (
        <div className="reaper-pro-section">
          <div className="reaper-pro-row">
            <select
              className="select"
              aria-label="渲染范围"
              value={renderBounds}
              disabled={!online || working}
              onChange={(e) => setRenderBounds(e.target.value as "project" | "time_selection")}
            >
              <option value="project">全曲</option>
              <option value="time_selection">REAPER 当前选区</option>
            </select>
            <select
              className="select"
              aria-label="采样率"
              value={sampleRate}
              disabled={!online || working}
              onChange={(e) => setSampleRate(e.target.value === "44100" ? 44100 : 48000)}
            >
              <option value={48000}>48 kHz</option>
              <option value={44100}>44.1 kHz</option>
            </select>
            {/* 禁用的 button 在部分浏览器里不触发原生 tooltip，说明挂在外层。 */}
            <span className="reaper-pro-action" title={liveTitle("让 REAPER 渲染 WAV，并回到这里试听与测响度")}>
              <button
                className="btn btn-emerald"
                disabled={!online || working}
                onClick={() => props.onRenderPreview({ bounds: renderBounds, sampleRate })}
              >
                {busy === "render-preview" ? "⏳ 渲染质检中…" : "🎧 渲染 REAPER 成品并质检"}
              </button>
            </span>
          </div>

          {renderPreview && renderHealth && (
            <div className="reaper-preview-box">
              <div className="reaper-result-main" role="status">
                <span className={`reaper-health ${renderHealth.tone}`}>{renderHealth.summary}</span>
                <span className="reaper-health-detail">{renderHealth.detail}</span>
                <button
                  className="reaper-result-close"
                  onClick={props.onDismissRenderPreview}
                  aria-label="关闭渲染结果"
                  title="关闭"
                >
                  ✕
                </button>
              </div>
              <audio
                key={renderPreview.fileName}
                controls
                preload="metadata"
                aria-label="REAPER 渲染成品试听"
                src={renderPreview.previewUrl}
                onError={() => setAudioLoadError(true)}
                onLoadedData={() => setAudioLoadError(false)}
              />
              {audioLoadError && (
                <span className="reaper-copy-hint" role="alert">
                  ⚠️ 预览音频加载失败（文件可能已被清理或服务已重启），请重新点击「渲染 REAPER 成品并质检」。
                </span>
              )}
              <div className="reaper-qc-chips" title={renderPreview.relativePath}>
                {finite(renderPreview.qc.integratedLufs) && (
                  <span>{renderPreview.qc.integratedLufs.toFixed(1)} LUFS</span>
                )}
                {finite(renderPreview.qc.truePeakDbtp) ? (
                  <span>True Peak {renderPreview.qc.truePeakDbtp.toFixed(1)} dBTP</span>
                ) : finite(renderPreview.wavInfo.peakDbfs) ? (
                  <span>Peak {renderPreview.wavInfo.peakDbfs.toFixed(1)} dBFS</span>
                ) : null}
                {finite(renderPreview.qc.lraLu) && <span>LRA {renderPreview.qc.lraLu.toFixed(1)} LU</span>}
                <span>{formatAudioDuration(renderPreview.wavInfo.durationSeconds)}</span>
                <span>{renderPreview.wavInfo.sampleRate / 1000} kHz</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ---- 零阻力导出 / 落盘（全模式可用） ---- */}
      <div className="reaper-export">
        <span className="reaper-export-label">不装 REAPER 也能用 · 直接得到文件</span>
        <div className="reaper-export-row">
          {hasBackend ? (
            <>
              <div className="reaper-btn-pair">
                <button
                  className="btn btn-primary"
                  disabled={working}
                  title={`落盘到 handoff/v${props.nextRevision}/ 并可在 REAPER 里直接打开`}
                  onClick={() => props.onExportRpp("disk")}
                >
                  {busy === "export-rpp" ? "⏳ 落盘中…" : "🎛️ 导出 / 落盘 REAPER (.rpp)"}
                </button>
                <button
                  className="btn"
                  disabled={working}
                  title="只下载到浏览器，不写入 handoff 目录"
                  onClick={() => props.onExportRpp("download")}
                >
                  ⬇ 下载
                </button>
              </div>
              <div className="reaper-btn-pair">
                <button
                  className="btn btn-primary"
                  disabled={working}
                  title={`落盘到 handoff/v${props.nextRevision}/（含歌词，可交给 MuseScore 等软件）`}
                  onClick={() => props.onExportMusicXml("disk")}
                >
                  {busy === "export-musicxml" ? "⏳ 落盘中…" : "🎼 导出 / 落盘带歌词乐谱 (.musicxml)"}
                </button>
                <button
                  className="btn"
                  disabled={working}
                  title="只下载到浏览器，不写入 handoff 目录"
                  onClick={() => props.onExportMusicXml("download")}
                >
                  ⬇ 下载
                </button>
              </div>
            </>
          ) : (
            <>
              <button className="btn btn-primary" onClick={() => props.onExportRpp("download")}>
                🎛️ 导出 REAPER (.rpp)
              </button>
              <button className="btn btn-primary" onClick={() => props.onExportMusicXml("download")}>
                🎼 导出带歌词乐谱 (.musicxml)
              </button>
            </>
          )}
        </div>
      </div>

      {/* ---- 离线引导（本地后端在线但 REAPER 未连接） ---- */}
      {hasBackend && !status?.connected && (
        <details className="reaper-guide">
          <summary>🧭 想要实时双向协同？两步接入 REAPER（免费评估版即可）</summary>
          <ol className="reaper-guide-steps">
            <li>
              <span>
                下载轻量级免费评估版 REAPER：
                <a href={REAPER_DOWNLOAD_URL} target="_blank" rel="noopener noreferrer">
                  www.reaper.fm ↗
                </a>
              </span>
            </li>
            <li>
              <span>在项目根目录运行下面这条命令安装桥接脚本，然后在 REAPER 的 Actions 里运行它：</span>
              <div className="reaper-cmd">
                <code>{installCommand}</code>
                <button className="btn" onClick={() => void copyInstallCommand()}>
                  {copyState === "copied" ? "✅ 已复制" : copyState === "failed" ? "⚠️ 请手动复制" : "📋 复制"}
                </button>
              </div>
              {copyState === "failed" && (
                <span className="reaper-copy-hint">
                  当前浏览器限制自动写入剪贴板，请直接选中上方命令按 Ctrl+C 复制。
                </span>
              )}
              {status?.bridgeDir && (
                <span className="reaper-bridge-dir">
                  当前桥接目录：<code>{status.bridgeDir}</code>
                </span>
              )}
            </li>
          </ol>
        </details>
      )}
    </section>
  );
}
