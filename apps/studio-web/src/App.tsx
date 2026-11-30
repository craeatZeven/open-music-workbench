import React, { useEffect, useMemo, useState } from "react";
import {
  analyzeProjectTheory,
  createDefaultOmpProject,
  evaluateBomAndBadges,
  type AnalyzedNote,
  type AssetsLock,
  type BomEvaluationReport,
  type HandoffState,
  type LicenseCategory,
  type OmpProject,
} from "@omp/core";
import { playPreviewNote, playProjectWebPreview, stopWebPreview } from "./audio-engine.js";

type ActiveTab = "compose" | "bom" | "qc" | "showcase";

const PITCH_ROWS = [81, 80, 79, 78, 77, 76, 75, 74, 73, 72, 71, 69, 67]; // A5 down to G4
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

function midiLabel(m: number): string {
  return `${NOTE_NAMES[m % 12]}${Math.floor(m / 12) - 1}`;
}

const ROLE_COLORS: Record<string, string> = {
  "chord-tone": "#10b981",
  "available-tension": "#38bdf8",
  "avoid-note": "#f59e0b",
  "chromatic-borrowed": "#a855f7",
};

export function App() {
  const [tab, setTab] = useState<ActiveTab>("compose");
  const [token, setToken] = useState<string>("");
  const [ffmpegAvailable, setFfmpegAvailable] = useState<boolean>(false);
  const [ffmpegVersion, setFfmpegVersion] = useState<string>("");
  const [project, setProject] = useState<OmpProject>(() => createDefaultOmpProject());
  const [handoff, setHandoff] = useState<HandoffState>({
    currentStage: "composition",
    compositionFrozen: false,
    latestRevision: 0,
    exports: [],
  });
  const [lock, setLock] = useState<AssetsLock | null>(null);
  const [bomReport, setBomReport] = useState<BomEvaluationReport | null>(null);
  const [creditsMd, setCreditsMd] = useState<string>("");
  const [registryEntries, setRegistryEntries] = useState<Array<Record<string, unknown>>>([]);
  const [qcReport, setQcReport] = useState<Record<string, any> | null>(null);
  const [showcaseUrl, setShowcaseUrl] = useState<string | null>(null);
  const [storageBaseUrl, setStorageBaseUrl] = useState<string>("");
  const [statusMsg, setStatusMsg] = useState<string>("正在连接本地 127.0.0.1 安全守护服务...");
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playTick, setPlayTick] = useState<number>(0);
  const [hoveredNote, setHoveredNote] = useState<AnalyzedNote | null>(null);

  // New sample quick-register state
  const [newSampleTitle, setNewSampleTitle] = useState("");
  const [newSampleAuthor, setNewSampleAuthor] = useState("");
  const [newSampleUrl, setNewSampleUrl] = useState("https://freesound.org/");
  const [newSampleCategory, setNewSampleCategory] = useState<LicenseCategory>("Permissive-Attr");
  const [newSampleSpdx, setNewSampleSpdx] = useState("CC-BY-4.0");

  const theory = useMemo(() => analyzeProjectTheory(project), [project]);
  const noteAnalysisMap = useMemo(
    () => new Map(theory.melodyNotes.map((n) => [n.noteId, n])),
    [theory],
  );

  useEffect(() => {
    void (async () => {
      try {
        const sesRes = await fetch("/api/session");
        if (!sesRes.ok) throw new Error("Backend offline");
        const ses = await sesRes.json();
        setToken(ses.sessionToken);
        setFfmpegAvailable(Boolean(ses.ffmpeg?.available));
        setFfmpegVersion(ses.ffmpeg?.versionLine ?? ses.ffmpeg?.installGuide ?? "");

        const [projRes, bomRes, regRes] = await Promise.all([
          fetch("/api/project"),
          fetch("/api/bom"),
          fetch("/api/registry"),
        ]);
        if (projRes.ok) {
          const pd = await projRes.json();
          setProject(pd.project);
          setHandoff(pd.handoff);
        }
        if (bomRes.ok) {
          const bd = await bomRes.json();
          setLock(bd.lock);
          setBomReport(bd.report);
          setCreditsMd(bd.creditsMarkdown);
        }
        if (regRes.ok) {
          const rd = await regRes.json();
          setRegistryEntries(rd.entries ?? []);
        }
        setStatusMsg("已连接本地沙箱守护服务 (127.0.0.1)");
      } catch {
        setStatusMsg("独立纯前端演示模式（启动 `pnpm dev:server` 可解锁磁盘保存、FFmpeg 质检与展厅编译）");
      }
    })();
    return () => stopWebPreview();
  }, []);

  async function saveProjectToDisk(nextProject: OmpProject) {
    setProject(nextProject);
    if (!token) return;
    const res = await fetch("/api/project", {
      method: "PUT",
      headers: { "Content-Type": "application/json", "X-OMP-Token": token },
      body: JSON.stringify(nextProject),
    });
    if (res.ok) {
      setStatusMsg("✅ 作曲域 project.omp.json 已原子保存");
    }
  }

  function updateChordSymbol(chordId: string, symbol: string) {
    if (handoff.compositionFrozen) return;
    const next: OmpProject = {
      ...project,
      chords: project.chords.map((c) => (c.id === chordId ? { ...c, symbol } : c)),
    };
    void saveProjectToDisk(next);
  }

  function toggleMelodyStep(midi: number, halfBarIdx: number) {
    if (handoff.compositionFrozen) return;
    const stepTicks = project.ppq * 2; // Half-bar grid (16 steps across 8 bars)
    const startTick = halfBarIdx * stepTicks;
    const melodyLayer = project.layers.find((l) => l.role === "melody")!;
    const existing = melodyLayer.notes.find(
      (n) => n.midi === midi && Math.abs(n.startTick - startTick) < 120,
    );

    let updatedNotes;
    if (existing) {
      updatedNotes = melodyLayer.notes.filter((n) => n.id !== existing.id);
    } else {
      playPreviewNote(midi);
      updatedNotes = [
        ...melodyLayer.notes.filter((n) => Math.abs(n.startTick - startTick) >= 120),
        {
          id: `n-${crypto.randomUUID().slice(0, 8)}`,
          midi,
          startTick,
          durationTicks: stepTicks,
          velocity: 95,
        },
      ];
    }

    const next: OmpProject = {
      ...project,
      layers: project.layers.map((l) =>
        l.role === "melody" ? { ...l, notes: updatedNotes } : l,
      ),
    };
    void saveProjectToDisk(next);
  }

  async function triggerMidiHandoff() {
    if (!token) return;
    const res = await fetch("/api/handoff/midi", {
      method: "POST",
      headers: { "X-OMP-Token": token },
    });
    if (res.ok) {
      const data = await res.json();
      setHandoff(data.handoff);
      setStatusMsg(`🚀 已单向增量导出至 ${data.midiRelativePath}（共 ${data.noteCount} 颗 UUID 锚定音符，作曲域已冻结防双源冲突）`);
    }
  }

  async function unfreezeNewBranch() {
    if (!token) return;
    const res = await fetch("/api/handoff/unfreeze-branch", {
      method: "POST",
      headers: { "X-OMP-Token": token },
    });
    if (res.ok) {
      const data = await res.json();
      setHandoff(data.handoff);
      setStatusMsg("🌿 已开启新作曲修订分支，允许编辑和弦与音符");
    }
  }

  async function saveLockToDisk(nextLock: AssetsLock) {
    setLock(nextLock);
    if (!token) {
      setBomReport(evaluateBomAndBadges(project, nextLock, []));
      return;
    }
    const res = await fetch("/api/bom", {
      method: "PUT",
      headers: { "Content-Type": "application/json", "X-OMP-Token": token },
      body: JSON.stringify(nextLock),
    });
    if (res.ok) {
      const data = await res.json();
      setBomReport(data.report);
      setCreditsMd(data.creditsMarkdown);
      setStatusMsg("🛡️ assets.lock.json 与 BOM 合规报告已更新");
    }
  }

  function addDeclarativeAsset() {
    if (!lock || !newSampleTitle.trim()) return;
    const id = `asset-${Date.now().toString(36)}`;
    const nextLock: AssetsLock = {
      ...lock,
      assets: [
        ...lock.assets,
        {
          id,
          relativePath: `assets/samples/${id}.wav`,
          title: newSampleTitle.trim(),
          author: newSampleAuthor.trim() || "Community Creator",
          sourceUrl: newSampleUrl.trim() || "https://freesound.org/",
          spdx: newSampleSpdx,
          category: newSampleCategory,
          fileSha256: "declared-external-snapshot-sha256",
          modified: true,
          modificationNote: "节拍裁剪与电平匹配",
          licenseSnapshotAt: new Date().toISOString(),
        },
      ],
      stems: lock.stems.map((s, idx) =>
        idx === 0 ? { ...s, sourceAssetIds: [...s.sourceAssetIds, id] } : s,
      ),
    };
    setNewSampleTitle("");
    void saveLockToDisk(nextLock);
  }

  async function runAudioQc() {
    if (!token) return;
    setStatusMsg("⏳ 正在执行分轨互相关对齐与 FFmpeg ebur128 双真峰值质检...");
    const res = await fetch("/api/qc/run", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-OMP-Token": token },
      body: JSON.stringify({ targetProfile: "streaming-pop (-14 LUFS)" }),
    });
    if (res.ok) {
      const data = await res.json();
      setQcReport(data.qcReport);
      setStatusMsg(data.qcReport.passed ? "✅ 母带与分轨质检全部通过！" : "⚠️ 质检发现阻断问题，请查看报告");
    }
  }

  async function buildStaticShowcase() {
    if (!token) return;
    setStatusMsg("⏳ 正在编译单曲静态开源展厅与自包含 ZIP 下载包...");
    const res = await fetch("/api/showcase/build", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-OMP-Token": token },
      body: JSON.stringify({ storageBaseUrl: storageBaseUrl.trim() || undefined }),
    });
    if (res.ok) {
      const data = await res.json();
      setShowcaseUrl(data.showcaseUrl);
      setStatusMsg(`🎉 静态开源展厅编译成功！授予徽章：${data.opennessBadge}（ZIP 包 ${(data.zipSizeBytes / 1024).toFixed(1)} KB）`);
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div>
          <h1 style={{ fontSize: 20 }}>🎼 开源音乐工作台 · Open Music Workbench</h1>
          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 3 }}>
            {statusMsg}
          </div>
        </div>
        <nav className="tabs">
          <button className={`tab-btn ${tab === "compose" ? "active" : ""}`} onClick={() => setTab("compose")}>
            1. 自由派乐理编曲台
          </button>
          <button className={`tab-btn ${tab === "bom" ? "active" : ""}`} onClick={() => setTab("bom")}>
            2. 素材锁与开源 BOM ({bomReport?.opennessBadge ?? "..."})
          </button>
          <button className={`tab-btn ${tab === "qc" ? "active" : ""}`} onClick={() => setTab("qc")}>
            3. 母带与分轨质检 (Audio QC)
          </button>
          <button className={`tab-btn ${tab === "showcase" ? "active" : ""}`} onClick={() => setTab("showcase")}>
            4. 静态开源展厅发布
          </button>
        </nav>
      </header>

      {tab === "compose" && (
        <div className="panel">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <div className="row">
              <label style={{ fontSize: 13, color: "var(--muted)" }}>曲名</label>
              <input
                className="input"
                value={project.title}
                disabled={handoff.compositionFrozen}
                onChange={(e) => void saveProjectToDisk({ ...project, title: e.target.value })}
              />
              <label style={{ fontSize: 13, color: "var(--muted)" }}>BPM</label>
              <input
                className="input"
                type="number"
                style={{ width: 78 }}
                value={project.bpm}
                disabled={handoff.compositionFrozen}
                onChange={(e) =>
                  void saveProjectToDisk({ ...project, bpm: Number(e.target.value) || 120 })
                }
              />
              <span className="pill" style={{ color: "var(--sky)" }}>
                预览近似合成音色（100% MIT/CC0 零侵权）
              </span>
            </div>

            <div className="row">
              {!isPlaying ? (
                <button
                  className="btn btn-emerald"
                  onClick={() => {
                    setIsPlaying(true);
                    playProjectWebPreview(
                      project,
                      (t) => setPlayTick(t),
                      () => setIsPlaying(false),
                    );
                  }}
                >
                  ▶ 试听编曲草稿
                </button>
              ) : (
                <button
                  className="btn"
                  onClick={() => {
                    stopWebPreview();
                    setIsPlaying(false);
                    setPlayTick(0);
                  }}
                >
                  ⏹ 停止试听
                </button>
              )}

              <button className="btn btn-primary" onClick={() => void triggerMidiHandoff()} disabled={!token}>
                📤 单向导出 MIDI 交接 DAW (v{handoff.latestRevision + 1})
              </button>
              {handoff.compositionFrozen && (
                <button className="btn" onClick={() => void unfreezeNewBranch()}>
                  🌿 解冻新建修订分支
                </button>
              )}
            </div>
          </div>

          {handoff.compositionFrozen && (
            <div className="alert alert-ok">
              🔒 当前处于「制作域交接冻结态」（已导出至 <code>handoff/v{handoff.latestRevision}/arrangement.mid</code>），防止覆盖外部 DAW 工作。如需修改词曲请点击「解冻新建修订分支」。
            </div>
          )}

          <div>
            <h3 style={{ fontSize: 14, marginBottom: 8 }}>
              显式段落 × 和弦轨（副属和弦识别 {theory.summaryStats.secondaryDominantCount} 处 · 同主音借用 {theory.summaryStats.modalInterchangeCount} 处）
            </h3>
            <div className="chord-strip">
              {theory.chords.map((ch, idx) => {
                const active = isPlaying && playTick >= ch.startTick && playTick < ch.startTick + ch.durationTicks;
                return (
                  <div key={ch.chordId} className={`chord-box ${active ? "playing" : ""}`}>
                    <div style={{ fontSize: 11, color: "var(--muted)" }}>
                      Bar {idx + 1} · {ch.sectionName} ({ch.keyLabel})
                    </div>
                    <input
                      className="input"
                      style={{ fontWeight: 700, fontSize: 15, width: "100%" }}
                      value={project.chords[idx]?.symbol ?? ch.symbol}
                      disabled={handoff.compositionFrozen}
                      onChange={(e) => updateChordSymbol(ch.chordId, e.target.value)}
                    />
                    <div style={{ fontSize: 12, color: "var(--sky)", fontWeight: 600 }}>
                      {ch.romanNumeral} · {ch.functionKind}
                    </div>
                    <div style={{ fontSize: 11, color: "var(--muted)", lineHeight: 1.35 }}>
                      {ch.functionSummary}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
              <h3 style={{ fontSize: 14 }}>
                单条主旋律钢琴卷帘（点击格子增删音符 · 底层 Schema 已预留 4 层架构）
              </h3>
              <div className="row" style={{ fontSize: 12, color: "var(--muted)" }}>
                <span style={{ color: "#10b981" }}>● 核音 ({theory.summaryStats.chordToneCount})</span>
                <span style={{ color: "#38bdf8" }}>● 张力音 ({theory.summaryStats.tensionCount})</span>
                <span style={{ color: "#f59e0b" }}>● 避免音 ({theory.summaryStats.avoidCount})</span>
                <span style={{ color: "#a855f7" }}>● 离调音 ({theory.summaryStats.chromaticCount})</span>
              </div>
            </div>

            <div className="roll-grid-wrap">
              {PITCH_ROWS.map((midi) => {
                const melodyNotes = project.layers.find((l) => l.role === "melody")?.notes ?? [];
                return (
                  <div key={midi} className="roll-row">
                    <div className="pitch-label">{midiLabel(midi)}</div>
                    {Array.from({ length: 16 }).map((_, stepIdx) => {
                      const stepTick = stepIdx * project.ppq * 2;
                      const hit = melodyNotes.find(
                        (n) => n.midi === midi && Math.abs(n.startTick - stepTick) < 120,
                      );
                      const an = hit ? noteAnalysisMap.get(hit.id) : undefined;
                      return (
                        <div
                          key={stepIdx}
                          className="grid-cell"
                          style={
                            an
                              ? {
                                  background: ROLE_COLORS[an.chordRole] ?? "#38bdf8",
                                  color: "#041019",
                                  borderRadius: 4,
                                  margin: "2px 1px",
                                }
                              : undefined
                          }
                          onClick={() => toggleMelodyStep(midi, stepIdx)}
                          onMouseEnter={() => an && setHoveredNote(an)}
                        >
                          {an ? `${an.keyScaleDegree}|${an.chordIntervalDegree}` : ""}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>

            <div className="alert" style={{ marginTop: 10, background: "#0d1526" }}>
              {hoveredNote ? (
                <>
                  <strong>🎵 {hoveredNote.pitchName}</strong>（当拍和弦 <code>{hoveredNote.activeChordSymbol ?? "-"}</code>）｜
                  相对主音音级：<code>{hoveredNote.keyScaleDegree}</code> · 相对和弦度数：<code>{hoveredNote.chordIntervalDegree}</code> ·
                  解决倾向：<strong>{hoveredNote.gravitation}</strong> — {hoveredNote.explanation}
                  {hoveredNote.resolutionHint ? ` 【${hoveredNote.resolutionHint}】` : ""}
                </>
              ) : (
                "💡 鼠标悬停卷帘中的彩色音符格，即可查看「相对主音音级 × 相对和弦度数 × 三档定性倾向」双轴分析。"
              )}
            </div>
          </div>
        </div>
      )}

      {tab === "bom" && lock && bomReport && (
        <div className="panel">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <div>
              <h2 style={{ fontSize: 17 }}>🛡️ 声明式素材事实锁 (assets.lock.json) 与污点传播门禁</h2>
              <p style={{ fontSize: 12, color: "var(--muted)" }}>
                遵循 Default-Deny 默认拒绝原则；按母带、每条分轨与曲谱分别推导合法 SPDX 协议下界。
              </p>
            </div>
            <div className="row">
              <span className="pill" style={{ fontSize: 13, padding: "6px 12px", color: bomReport.canPublishOpenStems ? "var(--emerald)" : "var(--rose)" }}>
                当前评定徽章：{bomReport.opennessBadge}
                {bomReport.requiresShareAlikeTag ? " · [ShareAlike]" : ""}
              </span>
            </div>
          </div>

          <div className="row">
            <label style={{ fontSize: 13 }}>母带发布协议：</label>
            <select
              className="select"
              value={lock.chosenProjectLicenses.master}
              onChange={(e) =>
                void saveLockToDisk({
                  ...lock,
                  chosenProjectLicenses: { ...lock.chosenProjectLicenses, master: e.target.value },
                })
              }
            >
              <option value="CC0-1.0">CC0-1.0</option>
              <option value="CC-BY-4.0">CC-BY-4.0</option>
              <option value="CC-BY-SA-4.0">CC-BY-SA-4.0</option>
            </select>

            <label style={{ fontSize: 13 }}>词曲/MIDI 工程协议：</label>
            <select
              className="select"
              value={lock.chosenProjectLicenses.composition}
              onChange={(e) =>
                void saveLockToDisk({
                  ...lock,
                  chosenProjectLicenses: { ...lock.chosenProjectLicenses, composition: e.target.value },
                })
              }
            >
              <option value="CC0-1.0">CC0-1.0</option>
              <option value="CC-BY-4.0">CC-BY-4.0</option>
              <option value="CC-BY-SA-4.0">CC-BY-SA-4.0</option>
            </select>
          </div>

          {bomReport.findings.map((f, i) => (
            <div key={i} className={`alert ${f.severity === "blocker" ? "alert-blocker" : ""}`}>
              <strong>[{f.severity.toUpperCase()}] {f.code}</strong> ({f.target})：{f.message}
            </div>
          ))}

          <table className="table">
            <thead>
              <tr>
                <th>交付物</th>
                <th>合法可选协议集合</th>
                <th>当前选定协议</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {bomReport.deliverables.map((d) => (
                <tr key={d.deliverableId}>
                  <td>{d.label}</td>
                  <td><code>{d.allowedLicenses.join(", ") || "存在受限阻断"}</code></td>
                  <td><code>{d.chosenLicense ?? "-"}</code></td>
                  <td style={{ color: d.isCompliant ? "var(--emerald)" : "var(--rose)", fontWeight: 600 }}>
                    {d.isCompliant ? "✅ 合规" : "❌ 阻断"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div style={{ borderTop: "1px solid var(--border)", paddingTop: 14 }}>
            <h3 style={{ fontSize: 14, marginBottom: 8 }}>➕ 登记外部采样 / 测试商业采样拦截（自动关联至 01-drums.wav）</h3>
            <div className="row">
              <input className="input" placeholder="采样标题 (如 Freesound Shaker)" value={newSampleTitle} onChange={(e) => setNewSampleTitle(e.target.value)} />
              <input className="input" placeholder="原作者" value={newSampleAuthor} onChange={(e) => setNewSampleAuthor(e.target.value)} />
              <input className="input" placeholder="来源链接 URL" value={newSampleUrl} onChange={(e) => setNewSampleUrl(e.target.value)} />
              <select
                className="select"
                value={newSampleCategory}
                onChange={(e) => {
                  const cat = e.target.value as LicenseCategory;
                  setNewSampleCategory(cat);
                  if (cat === "Public-Open") setNewSampleSpdx("CC0-1.0");
                  else if (cat === "Permissive-Attr") setNewSampleSpdx("CC-BY-4.0");
                  else if (cat === "Copyleft-SA") setNewSampleSpdx("CC-BY-SA-4.0");
                  else if (cat === "Commercial-Mix-Only") setNewSampleSpdx("LicenseRef-Splice-RoyaltyFree");
                }}
              >
                <option value="Public-Open">Public-Open (CC0-1.0)</option>
                <option value="Permissive-Attr">Permissive-Attr (CC-BY-4.0)</option>
                <option value="Copyleft-SA">Copyleft-SA (CC-BY-SA-4.0 · 传染测试)</option>
                <option value="Commercial-Mix-Only">Commercial-Mix-Only (Splice 商业采样 · 阻断测试)</option>
              </select>
              <button className="btn btn-primary" onClick={addDeclarativeAsset}>登记至锁文件</button>
            </div>
          </div>

          <details>
            <summary style={{ cursor: "pointer", fontSize: 13, color: "var(--sky)" }}>
              📚 查看内置经核验的开源音源与插件注册表 ({registryEntries.length} 条) & 自动生成的 CREDITS.md
            </summary>
            <pre style={{ marginTop: 10, padding: 12, background: "#060911", borderRadius: 8, fontSize: 12, overflowX: "auto" }}>
              {creditsMd}
            </pre>
          </details>
        </div>
      )}

      {tab === "qc" && (
        <div className="panel">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <div>
              <h2 style={{ fontSize: 17 }}>🎚️ 母带与分轨自动化质检仪 (Audio QC)</h2>
              <p style={{ fontSize: 12, color: "var(--muted)" }}>
                本机 FFmpeg 状态：{ffmpegAvailable ? `✅ ${ffmpegVersion}` : `⚠️ ${ffmpegVersion}`}
              </p>
            </div>
            <div className="row">
              <button
                className="btn"
                disabled={!token}
                onClick={async () => {
                  await fetch("/api/demo/synthesize-release", {
                    method: "POST",
                    headers: { "X-OMP-Token": token },
                  });
                  setStatusMsg("🎹 已根据当前编曲重新合成零偏移演示母带与 4 条分轨至 release/v1.0/");
                }}
              >
                🎹 重新合成当前编曲演示母带/分轨
              </button>
              <button className="btn btn-primary" disabled={!token} onClick={() => void runAudioQc()}>
                🔍 运行互相关对齐与双真峰值质检
              </button>
            </div>
          </div>

          {qcReport && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
              <div className="chord-box">
                <span style={{ fontSize: 12, color: "var(--muted)" }}>质检结论</span>
                <strong style={{ fontSize: 18, color: qcReport.passed ? "var(--emerald)" : "var(--rose)" }}>
                  {qcReport.passed ? "✅ PASSED" : "❌ BLOCKED"}
                </strong>
                <span style={{ fontSize: 12 }}>分轨数量：{qcReport.stemsCheck.stemCount} 条</span>
              </div>
              <div className="chord-box">
                <span style={{ fontSize: 12, color: "var(--muted)" }}>综合响度 / 动态跨度</span>
                <strong style={{ fontSize: 18 }}>
                  {qcReport.masterInfo.integratedLufs != null ? `${qcReport.masterInfo.integratedLufs} LUFS` : "N/A"}
                </strong>
                <span style={{ fontSize: 12 }}>LRA：{qcReport.masterInfo.lraLu ?? "-"} LU</span>
              </div>
              <div className="chord-box">
                <span style={{ fontSize: 12, color: "var(--muted)" }}>无损母带 vs Opus 预览真峰值</span>
                <strong style={{ fontSize: 18 }}>
                  {qcReport.masterInfo.truePeakDbtp ?? qcReport.masterInfo.peakDbfs} dBTP
                </strong>
                <span style={{ fontSize: 12 }}>
                  Opus 二次实测：{qcReport.opusPreview.truePeakDbtp != null ? `${qcReport.opusPreview.truePeakDbtp} dBTP` : "未转码"}
                </span>
              </div>
              <div className="chord-box">
                <span style={{ fontSize: 12, color: "var(--muted)" }}>分轨求和 × 母带互相关偏移</span>
                <strong style={{ fontSize: 18, color: qcReport.stemsCheck.alignmentOffsetSamples === 0 ? "var(--emerald)" : "var(--rose)" }}>
                  {qcReport.stemsCheck.alignmentOffsetSamples} samples
                </strong>
                <span style={{ fontSize: 12 }}>相关系数：{qcReport.stemsCheck.correlationScore}</span>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === "showcase" && (
        <div className="panel">
          <h2 style={{ fontSize: 17 }}>🌐 零运维静态开源展厅编译器 (Pages + S3/R2 架构)</h2>
          <p style={{ fontSize: 13, color: "var(--muted)" }}>
            将当前通过质检与 BOM 门禁的单曲编译为纯静态网页（含 Opus 预览音频流、自由派乐理解剖交互时间轴、TASL 一键复制与内嵌 LICENSE/CREDITS 的下载包）。
          </p>
          <div className="row">
            <input
              className="input"
              style={{ minWidth: 340 }}
              placeholder="可选：S3 / Cloudflare R2 / 国内 COS 音频包公共前缀 URL（留空则使用本地相对路径）"
              value={storageBaseUrl}
              onChange={(e) => setStorageBaseUrl(e.target.value)}
            />
            <button className="btn btn-emerald" disabled={!token} onClick={() => void buildStaticShowcase()}>
              🚀 一键编译单曲静态展厅
            </button>
            {showcaseUrl && (
              <a className="btn btn-primary" href={showcaseUrl} target="_blank" rel="noopener noreferrer">
                ✨ 打开生成的静态开源展厅 ↗
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
