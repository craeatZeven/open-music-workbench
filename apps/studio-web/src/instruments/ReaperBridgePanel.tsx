import React, { useEffect, useRef, useState } from "react";
import type { ReharmonizeStyle } from "@omp/core";
import {
  REAPER_STYLE_OPTIONS,
  formatReaperStatusBadge,
  type ReaperBridgeStatus,
  type ReaperReharmonizeFeedback,
} from "../reaper-bridge-helpers.js";

export type ReaperBusyAction =
  | "push"
  | "pull"
  | "reharmonize"
  | "transport"
  | "export-rpp"
  | "export-musicxml";

export interface ReaperBridgePanelProps {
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
  onReharmonize: (style: ReharmonizeStyle) => void;
  onDismissReharmResult: () => void;
  onExportRpp: (target: "disk" | "download") => void;
  onExportMusicXml: (target: "disk" | "download") => void;
}

const REAPER_DOWNLOAD_URL = "https://www.reaper.fm/";
const FALLBACK_INSTALL_COMMAND = "pnpm --filter @omp/daw-mcp install:reaper";

export function ReaperBridgePanel(props: ReaperBridgePanelProps) {
  const { hasBackend, status, checking, busy, frozenPrompt, reharmResult } = props;
  const [style, setStyle] = useState<ReharmonizeStyle>("cinematic-epic");
  const [overwrite, setOverwrite] = useState(false);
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
            <button
              className="btn btn-primary"
              disabled={!online || working}
              title={liveTitle("只重配和声并回推 REAPER，旋律与歌词保持原样")}
              onClick={() => props.onReharmonize(style)}
            >
              {busy === "reharmonize" ? "⏳ 重配中…" : "锁旋律重配并回推 REAPER"}
            </button>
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
