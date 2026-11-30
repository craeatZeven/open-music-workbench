import React, { useEffect, useMemo, useState } from "react";
import {
  GENRE_RECIPES,
  THEORY_GLOSSARY,
  analyzeProjectTheory,
  applyRecipeToSection,
  createDefaultOmpProject,
  evaluateBomAndBadges,
  type AnalyzedNote,
  type AssetsLock,
  type BomEvaluationReport,
  type DrumMapTarget,
  type HandoffState,
  type LayerRole,
  type LicenseCategory,
  type OmpProject,
  type TheoryGlossaryCard,
} from "@omp/core";
import { playPreviewNote, playProjectWebPreview, stopWebPreview } from "./audio-engine.js";

type ActiveTab = "compose" | "bom" | "qc" | "showcase";

const LAYER_PITCH_ROWS: Record<LayerRole, number[]> = {
  melody: [81, 80, 79, 78, 77, 76, 75, 74, 73, 72, 71, 69, 67],
  harmony: [72, 71, 69, 68, 67, 65, 64, 62, 60, 59, 57, 55],
  bass: [52, 50, 48, 47, 45, 43, 41, 40, 38, 36],
  drums: [51, 49, 46, 42, 38, 36],
};

const DRUM_ROW_LABELS: Record<number, string> = {
  51: "Ride (51)",
  49: "Crash (49)",
  46: "OpenHH(46)",
  42: "ClosHH(42)",
  38: "Snare (38)",
  36: "Kick (36)",
};

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

function rowLabel(midi: number, role: LayerRole): string {
  if (role === "drums") return DRUM_ROW_LABELS[midi] ?? `Drum ${midi}`;
  return `${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

const ROLE_COLORS: Record<string, string> = {
  "chord-tone": "#10b981",
  "available-tension": "#38bdf8",
  "avoid-note": "#f59e0b",
  "chromatic-borrowed": "#a855f7",
};

export function App() {
  const [tab, setTab] = useState<ActiveTab>("compose");
  const [activeLayerRole, setActiveLayerRole] = useState<LayerRole>("melody");
  const [selectedRecipeId, setSelectedRecipeId] = useState<string>(GENRE_RECIPES[0]!.id);
  const [selectedSectionId, setSelectedSectionId] = useState<string>("sec-intro");
  const [drumMapTarget, setDrumMapTarget] = useState<DrumMapTarget>("salamander-drumkit");
  const [activeGlossary, setActiveGlossary] = useState<TheoryGlossaryCard | null>(
    THEORY_GLOSSARY["FourLayerArchitecture"] ?? null,
  );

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
  const [nullTestReport, setNullTestReport] = useState<Record<string, any> | null>(null);
  const [ardourWatcher, setArdourWatcher] = useState<Record<string, any> | null>(null);
  const [showcaseUrl, setShowcaseUrl] = useState<string | null>(null);
  const [albumUrl, setAlbumUrl] = useState<string | null>(null);
  const [storageBaseUrl, setStorageBaseUrl] = useState<string>("");
  const [statusMsg, setStatusMsg] = useState<string>("正在连接本地 127.0.0.1 安全守护服务...");
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playTick, setPlayTick] = useState<number>(0);
  const [hoveredNote, setHoveredNote] = useState<AnalyzedNote | null>(null);

  const [newSampleTitle, setNewSampleTitle] = useState("");
  const [newSampleAuthor, setNewSampleAuthor] = useState("");
  const [newSampleUrl, setNewSampleUrl] = useState("https://freesound.org/");
  const [newSampleCategory, setNewSampleCategory] = useState<LicenseCategory>("Permissive-Attr");
  const [newSampleSpdx, setNewSampleSpdx] = useState("CC-BY-4.0");

  const theory = useMemo(() => analyzeProjectTheory(project), [project]);
  const activeLayerAnalysisMap = useMemo(() => {
    if (activeLayerRole === "drums") return new Map<string, AnalyzedNote>();
    const list = theory.pitchedLayerNotes[activeLayerRole] ?? [];
    return new Map(list.map((n) => [n.noteId, n]));
  }, [theory, activeLayerRole]);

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
          if (pd.project.sections?.[0]?.id) {
            setSelectedSectionId(pd.project.sections[0].id);
          }
        }
        if (bomRes.ok) {
          const bd = await bomRes.json();
          setLock(bd.lock);
          setBomReport(bd.report);
          setCreditsMd(bd.creditsMarkdown);
          if (bd.ardourWatcher) setArdourWatcher(bd.ardourWatcher);
        }
        if (regRes.ok) {
          const rd = await regRes.json();
          setRegistryEntries(rd.entries ?? []);
        }
        setStatusMsg("已连接本地沙箱守护服务 (127.0.0.1)");
      } catch {
        setStatusMsg("独立纯前端演示模式（启动 `pnpm dev` 可解锁磁盘保存、Ardour 桥接与展厅编译）");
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
      setStatusMsg("✅ 作曲域 4 层工程 project.omp.json 已原子保存");
    }
  }

  function handleApplyRecipe() {
    if (handoff.compositionFrozen) return;
    const updated = applyRecipeToSection(project, selectedSectionId, selectedRecipeId);
    void saveProjectToDisk(updated);
    setStatusMsg("✨ 已将所选流派和弦与四层编曲律动配方写入目标段落（保留主旋律）");
  }

  function toggleLayerMute(role: LayerRole) {
    const next: OmpProject = {
      ...project,
      layers: project.layers.map((l) => (l.role === role ? { ...l, muted: !l.muted } : l)),
    };
    void saveProjectToDisk(next);
  }

  function updateChordSymbol(chordId: string, symbol: string) {
    if (handoff.compositionFrozen) return;
    const next: OmpProject = {
      ...project,
      chords: project.chords.map((c) => (c.id === chordId ? { ...c, symbol } : c)),
    };
    void saveProjectToDisk(next);
  }

  function toggleLayerStep(midi: number, halfBarIdx: number) {
    if (handoff.compositionFrozen) return;
    const stepTicks = project.ppq * 2;
    const startTick = halfBarIdx * stepTicks;
    const layer = project.layers.find((l) => l.role === activeLayerRole)!;
    const existing = layer.notes.find(
      (n) => n.midi === midi && Math.abs(n.startTick - startTick) < 120,
    );

    let updatedNotes;
    if (existing) {
      updatedNotes = layer.notes.filter((n) => n.id !== existing.id);
    } else {
      playPreviewNote(midi, activeLayerRole);
      const keepPolyphony = activeLayerRole === "drums" || activeLayerRole === "harmony";
      updatedNotes = [
        ...(keepPolyphony
          ? layer.notes
          : layer.notes.filter((n) => Math.abs(n.startTick - startTick) >= 120)),
        {
          id: `${activeLayerRole.slice(0, 2)}-${crypto.randomUUID().slice(0, 8)}`,
          midi,
          startTick,
          durationTicks: activeLayerRole === "drums" ? project.ppq : stepTicks,
          velocity: 95,
        },
      ];
    }

    const next: OmpProject = {
      ...project,
      layers: project.layers.map((l) =>
        l.role === activeLayerRole ? { ...l, notes: updatedNotes } : l,
      ),
    };
    void saveProjectToDisk(next);
  }

  async function triggerMidiHandoff() {
    if (!token) return;
    const res = await fetch("/api/handoff/midi", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-OMP-Token": token },
      body: JSON.stringify({ drumMapTarget }),
    });
    if (res.ok) {
      const data = await res.json();
      setHandoff(data.handoff);
      setStatusMsg(`🚀 已单向增量导出至 ${data.midiRelativePath}（鼓键位：${data.drumMapTarget}，作曲域已冻结）`);
    }
  }

  async function generateArdourSeed() {
    if (!token) return;
    const res = await fetch("/api/handoff/ardour-seed", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-OMP-Token": token },
      body: JSON.stringify({ drumMapTarget }),
    });
    const data = await res.json();
    if (res.ok) {
      setStatusMsg(`🎛️ 已生成 Ardour 8 种子会话目录：${data.sessionRelativePath}（鼓键位：${drumMapTarget}，含 4 轨 MIDI 与 Sfizz/Surge XT LV2 节点）`);
    } else {
      setStatusMsg(`⚠️ 防覆盖拦截：${data.message || data.error}`);
    }
  }

  async function exportDawProjectFile() {
    if (!token) return;
    const res = await fetch("/api/handoff/dawproject", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-OMP-Token": token },
      body: JSON.stringify({ drumMapTarget }),
    });
    if (res.ok) {
      const data = await res.json();
      setStatusMsg(`📦 已导出商业 DAW 交换包 ${data.dawProjectRelativePath}（鼓键位：${drumMapTarget}，最高徽章档位：${data.eligibleBadgeCeiling}）`);
    }
  }

  async function collectArdourReadOnly() {
    if (!token) return;
    const res = await fetch("/api/daw/ardour/collect", {
      method: "POST",
      headers: { "X-OMP-Token": token },
    });
    if (res.ok) {
      const data = await res.json();
      if (data.lock && data.report) {
        setLock(data.lock);
        setBomReport(data.report);
      }
      if (data.watcher) setArdourWatcher(data.watcher);
      setStatusMsg(`🔍 Ardour 只读清单采集状态：${data.status}（发现插件 ${data.discoveredPluginCount ?? 0} 个）`);
    }
  }

  async function relativizeArdourPaths() {
    if (!token) return;
    const res = await fetch("/api/daw/ardour/relativize-paths", {
      method: "POST",
      headers: { "X-OMP-Token": token },
    });
    if (res.ok) {
      const data = await res.json();
      setStatusMsg(`🔧 已将 ${data.rewrittenCount ?? 0} 处硬编码绝对路径重写为会话相对路径`);
      await collectArdourReadOnly();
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
      setStatusMsg("🌿 已开启新作曲修订分支");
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
      setStatusMsg(data.qcReport.passed ? "✅ 母带与分轨质检全部通过！" : "⚠️ 质检发现阻断问题");
    }
  }

  async function runNullTestSelfCheck() {
    if (!token) return;
    const res = await fetch("/api/repro/null-test", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-OMP-Token": token },
      body: JSON.stringify({}),
    });
    if (res.ok) {
      const data = await res.json();
      setNullTestReport(data);
      setStatusMsg(
        data.reproduciblePassed
          ? `🥇 反相抵消验证通过（残差 RMS ${data.residualRmsDb} dBFS ≤ -60 dBFS）`
          : `⚠️ 反相抵消残差超标（${data.residualRmsDb} dBFS）`,
      );
    }
  }

  async function buildStaticShowcase() {
    if (!token) return;
    setStatusMsg("⏳ 正在编译多轨 Opus 同步混音开源展厅与自包含 ZIP 包...");
    const res = await fetch("/api/showcase/build", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-OMP-Token": token },
      body: JSON.stringify({ storageBaseUrl: storageBaseUrl.trim() || undefined }),
    });
    if (res.ok) {
      const data = await res.json();
      setShowcaseUrl(data.showcaseUrl);
      setAlbumUrl(data.albumUrl ?? "/showcase/album.html");
      setStatusMsg(`🎉 多轨同步展厅编译成功！徽章：${data.opennessBadge}（含 ${data.opusStemCount ?? 0} 条 Opus 同步分轨）`);
    }
  }

  const pitchRows = LAYER_PITCH_ROWS[activeLayerRole];
  const currentLayer = project.layers.find((l) => l.role === activeLayerRole)!;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div>
          <h1 style={{ fontSize: 20 }}>🎼 开源音乐工作台 · Open Music Workbench (Phase 2)</h1>
          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 3 }}>{statusMsg}</div>
        </div>
        <nav className="tabs">
          <button className={`tab-btn ${tab === "compose" ? "active" : ""}`} onClick={() => setTab("compose")}>
            1. 自由派 4 层编曲台
          </button>
          <button className={`tab-btn ${tab === "bom" ? "active" : ""}`} onClick={() => setTab("bom")}>
            2. Ardour 路由与 BOM ({bomReport?.opennessBadge ?? "..."})
          </button>
          <button className={`tab-btn ${tab === "qc" ? "active" : ""}`} onClick={() => setTab("qc")}>
            3. 质检与反相抵消验证
          </button>
          <button className={`tab-btn ${tab === "showcase" ? "active" : ""}`} onClick={() => setTab("showcase")}>
            4. 多轨 Opus 开源展厅
          </button>
        </nav>
      </header>

      {tab === "compose" && (
        <div className="panel">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <div className="row">
              <input
                className="input"
                value={project.title}
                disabled={handoff.compositionFrozen}
                onChange={(e) => void saveProjectToDisk({ ...project, title: e.target.value })}
              />
              <input
                className="input"
                type="number"
                style={{ width: 74 }}
                value={project.bpm}
                disabled={handoff.compositionFrozen}
                onChange={(e) =>
                  void saveProjectToDisk({ ...project, bpm: Number(e.target.value) || 120 })
                }
              />
              <select
                className="select"
                value={selectedSectionId}
                onChange={(e) => setSelectedSectionId(e.target.value)}
              >
                {project.sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    段落：{s.name} ({s.keyTonic} {s.keyMode})
                  </option>
                ))}
              </select>
              <select
                className="select"
                value={selectedRecipeId}
                onChange={(e) => setSelectedRecipeId(e.target.value)}
              >
                {GENRE_RECIPES.map((r) => (
                  <option key={r.id} value={r.id}>
                    配方：{r.name}
                  </option>
                ))}
              </select>
              <button
                className="btn"
                disabled={handoff.compositionFrozen}
                onClick={handleApplyRecipe}
              >
                ✨ 拖入流派配方
              </button>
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
                  ▶ 4 层试听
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
                  ⏹ 停止
                </button>
              )}
              <select
                className="select"
                value={drumMapTarget}
                onChange={(e) => setDrumMapTarget(e.target.value as DrumMapTarget)}
                title="选择导出至 DAW / MIDI 时的开源鼓组键位映射目标"
              >
                <option value="salamander-drumkit">鼓键位：Salamander SFZ</option>
                <option value="drumgizmo-crocell">鼓键位：DrumGizmo Crocell</option>
                <option value="gm-standard">鼓键位：GM 标准映射</option>
              </select>
              <button className="btn btn-primary" onClick={() => void generateArdourSeed()} disabled={!token}>
                🎛️ 生成 Ardour 8 种子会话
              </button>
              <button className="btn" onClick={() => void exportDawProjectFile()} disabled={!token}>
                📦 导出 .dawproject
              </button>
              <button className="btn" onClick={() => void triggerMidiHandoff()} disabled={!token}>
                📤 增量 MIDI (v{handoff.latestRevision + 1})
              </button>
              {handoff.compositionFrozen && (
                <button className="btn" onClick={() => void unfreezeNewBranch()}>
                  🌿 解冻新分支
                </button>
              )}
            </div>
          </div>

          <div>
            <h3 style={{ fontSize: 14, marginBottom: 8 }}>
              显式段落 × 和弦轨（悬停功能标签可弹出精炼乐理术语卡）
            </h3>
            <div className="chord-strip">
              {theory.chords.map((ch, idx) => {
                const active = isPlaying && playTick >= ch.startTick && playTick < ch.startTick + ch.durationTicks;
                return (
                  <div
                    key={ch.chordId}
                    className={`chord-box ${active ? "playing" : ""}`}
                    onMouseEnter={() => {
                      const card = THEORY_GLOSSARY[ch.functionKind];
                      if (card) setActiveGlossary(card);
                    }}
                  >
                    <div style={{ fontSize: 11, color: "var(--muted)" }}>
                      Bar {idx + 1} · {ch.sectionName}
                    </div>
                    <input
                      className="input"
                      style={{ fontWeight: 700, fontSize: 15, width: "100%" }}
                      value={project.chords[idx]?.symbol ?? ch.symbol}
                      disabled={handoff.compositionFrozen}
                      onChange={(e) => updateChordSymbol(ch.chordId, e.target.value)}
                    />
                    <div style={{ fontSize: 12, color: "var(--sky)", fontWeight: 600, textDecoration: "underline dotted", cursor: "help" }}>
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

          {activeGlossary && (
            <div className="alert" style={{ background: "#111c33", borderColor: "#2b4270" }}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <strong>📖 术语速查：{activeGlossary.title}</strong>
                <a href={activeGlossary.soundQuestRefUrl} target="_blank" rel="noopener noreferrer" style={{ color: "var(--sky)", fontSize: 12 }}>
                  查阅《自由派音乐理论》原站章节 ↗
                </a>
              </div>
              <div style={{ fontSize: 12, marginTop: 4 }}>{activeGlossary.conciseSummary}</div>
              <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>💡 编曲实战：{activeGlossary.usageTip}</div>
            </div>
          )}

          <div>
            <div className="row" style={{ justifyContent: "space-between", marginBottom: 10 }}>
              <div className="row">
                {project.layers.map((layer) => {
                  const icons: Record<LayerRole, string> = {
                    drums: "🥁",
                    bass: "🎸",
                    harmony: "🎹",
                    melody: "🎤",
                  };
                  const isSel = activeLayerRole === layer.role;
                  return (
                    <div key={layer.id} className="row" style={{ gap: 4 }}>
                      <button
                        className={`tab-btn ${isSel ? "active" : ""}`}
                        onClick={() => setActiveLayerRole(layer.role)}
                      >
                        {icons[layer.role]} {layer.name} ({layer.notes.length})
                      </button>
                      <button
                        className="btn"
                        style={{ padding: "6px 9px", fontSize: 11, opacity: layer.muted ? 0.55 : 1 }}
                        onClick={() => toggleLayerMute(layer.role)}
                      >
                        {layer.muted ? "🔇 已静音" : "🔊"}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="roll-grid-wrap">
              {pitchRows.map((midi) => (
                <div key={midi} className="roll-row">
                  <div className="pitch-label">{rowLabel(midi, activeLayerRole)}</div>
                  {Array.from({ length: 16 }).map((_, stepIdx) => {
                    const stepTick = stepIdx * project.ppq * 2;
                    const hit = currentLayer.notes.find(
                      (n) => n.midi === midi && Math.abs(n.startTick - stepTick) < 250,
                    );
                    const an = hit ? activeLayerAnalysisMap.get(hit.id) : undefined;
                    const bg =
                      activeLayerRole === "drums"
                        ? "#f59e0b"
                        : an
                          ? (ROLE_COLORS[an.chordRole] ?? "#38bdf8")
                          : "#38bdf8";
                    return (
                      <div
                        key={stepIdx}
                        className="grid-cell"
                        style={
                          hit
                            ? {
                                background: bg,
                                color: "#041019",
                                borderRadius: 4,
                                margin: "2px 1px",
                              }
                            : undefined
                        }
                        onClick={() => toggleLayerStep(midi, stepIdx)}
                        onMouseEnter={() => an && setHoveredNote(an)}
                      >
                        {hit ? (an ? `${an.keyScaleDegree}|${an.chordIntervalDegree}` : "●") : ""}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>

            <div className="alert" style={{ marginTop: 10, background: "#0d1526" }}>
              {activeLayerRole === "drums" ? (
                "🥁 打击乐层默认排除在音高乐理分析之外；生成 Ardour 会话时自动映射至 Salamander / DrumGizmo 开源鼓组键位。"
              ) : hoveredNote ? (
                <>
                  <strong>🎵 {hoveredNote.pitchName}</strong>（当拍和弦 <code>{hoveredNote.activeChordSymbol ?? "-"}</code>）｜
                  调主音级：<code>{hoveredNote.keyScaleDegree}</code> · 弦上度数：<code>{hoveredNote.chordIntervalDegree}</code> ·
                  倾向：<strong>{hoveredNote.gravitation}</strong> — {hoveredNote.explanation}
                </>
              ) : (
                "💡 切换上方 4 层轨道可分别编写「鼓 / 贝斯 / 上部和声 / 主旋律」；悬停音符查看双轴乐理分析。"
              )}
            </div>
          </div>
        </div>
      )}

      {tab === "bom" && lock && bomReport && (
        <div className="panel">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <div>
              <h2 style={{ fontSize: 17 }}>🛡️ Ardour 会话只读采集器与开源 BOM 污点传播</h2>
              <p style={{ fontSize: 12, color: "var(--muted)" }}>
                自动从 <code>daw/ardour-session/</code> 只读提取信号链插件（LV2 URI / VST3）与音频源，驱动 🥇 100% Reproducible 认证。
              </p>
            </div>
            <div className="row">
              {ardourWatcher && (
                <span className="pill" style={{ fontSize: 12 }}>
                  {ardourWatcher.active ? "🟢 防抖监听中" : "⚪ 监听未激活"} · 自动同步 {ardourWatcher.autoCollectCount ?? 0} 次
                  {ardourWatcher.skippedLockedCount ? ` · 避开半写锁 ${ardourWatcher.skippedLockedCount} 次` : ""}
                </span>
              )}
              <button className="btn btn-primary" disabled={!token} onClick={() => void collectArdourReadOnly()}>
                🔄 只读扫描 Ardour 会话更新 BOM
              </button>
              <span className="pill" style={{ fontSize: 13, padding: "6px 12px", color: bomReport.canPublishOpenStems ? "var(--emerald)" : "var(--rose)" }}>
                徽章：{bomReport.opennessBadge}
                {bomReport.requiresShareAlikeTag ? " · [ShareAlike]" : ""}
              </span>
            </div>
          </div>

          {(ardourWatcher?.lastParsedSummary?.hardcodedPathWarnings?.length ?? 0) > 0 && (
            <div className="alert alert-blocker" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
              <div>
                <strong>⚠️ 检测到 Ardour 会话含硬编码绝对盘符路径</strong>：{ardourWatcher?.lastParsedSummary?.hardcodedPathWarnings?.join(" ")}
              </div>
              <button className="btn" onClick={() => void relativizeArdourPaths()}>
                🔧 一键转为会话相对路径
              </button>
            </div>
          )}

          {(ardourWatcher?.lastParsedSummary?.routes?.length ?? 0) > 0 && (
            <div className="alert" style={{ background: "#0d1526" }}>
              <strong>🎛️ 已解析 Ardour 信号链路由 ({ardourWatcher?.lastParsedSummary?.routeCount ?? 0} 轨 · 多遍录音 Playlists 共 {ardourWatcher?.lastParsedSummary?.totalTakePlaylists ?? 0} 个)：</strong>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 6 }}>
                {(ardourWatcher?.lastParsedSummary?.routes ?? []).map((rt: any) => (
                  <span key={rt.id} className="pill" style={{ fontSize: 11 }}>
                    {rt.name} · 插件 [{rt.processorNames.join(", ") || "无"}]{rt.takePlaylistsCount > 0 ? ` · Takes×${rt.takePlaylistsCount}` : ""}
                  </span>
                ))}
              </div>
            </div>
          )}

          {bomReport.findings.map((f, i) => (
            <div key={i} className={`alert ${f.severity === "blocker" ? "alert-blocker" : ""}`}>
              <strong>[{f.severity.toUpperCase()}] {f.code}</strong> ({f.target})：{f.message}
            </div>
          ))}

          <table className="table">
            <thead>
              <tr><th>交付物</th><th>合法可选协议集合</th><th>当前选定协议</th><th>状态</th></tr>
            </thead>
            <tbody>
              {bomReport.deliverables.map((d) => (
                <tr key={d.deliverableId}>
                  <td>{d.label}</td>
                  <td><code>{d.allowedLicenses.join(", ") || "受限阻断"}</code></td>
                  <td><code>{d.chosenLicense ?? "-"}</code></td>
                  <td style={{ color: d.isCompliant ? "var(--emerald)" : "var(--rose)", fontWeight: 600 }}>
                    {d.isCompliant ? "✅ 合规" : "❌ 阻断"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div style={{ borderTop: "1px solid var(--border)", paddingTop: 14 }}>
            <h3 style={{ fontSize: 14, marginBottom: 8 }}>➕ 手动补充采样声明</h3>
            <div className="row">
              <input className="input" placeholder="采样标题" value={newSampleTitle} onChange={(e) => setNewSampleTitle(e.target.value)} />
              <input className="input" placeholder="原作者" value={newSampleAuthor} onChange={(e) => setNewSampleAuthor(e.target.value)} />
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
                <option value="Copyleft-SA">Copyleft-SA (CC-BY-SA-4.0)</option>
                <option value="Commercial-Mix-Only">Commercial-Mix-Only (拦截测试)</option>
              </select>
              <button className="btn btn-primary" onClick={addDeclarativeAsset}>登记至锁文件</button>
            </div>
          </div>

          <details>
            <summary style={{ cursor: "pointer", fontSize: 13, color: "var(--sky)" }}>
              📚 查看核验注册表 ({registryEntries.length} 条) 与 TASL CREDITS.md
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
              <h2 style={{ fontSize: 17 }}>🎚️ 母带质检与无头重渲染反相抵消验证 (Null Test)</h2>
              <p style={{ fontSize: 12, color: "var(--muted)" }}>
                本机 FFmpeg：{ffmpegAvailable ? `✅ ${ffmpegVersion}` : `⚠️ ${ffmpegVersion}`}
              </p>
            </div>
            <div className="row">
              <button className="btn btn-primary" disabled={!token} onClick={() => void runAudioQc()}>
                🔍 运行响度与分轨互相关质检
              </button>
              <button className="btn btn-emerald" disabled={!token} onClick={() => void runNullTestSelfCheck()}>
                🧪 运行分轨求和 vs 母带反相抵消验证 (Null Test)
              </button>
            </div>
          </div>

          {qcReport && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 12 }}>
              <div className="chord-box">
                <span style={{ fontSize: 12, color: "var(--muted)" }}>QC 结论</span>
                <strong style={{ fontSize: 18, color: qcReport.passed ? "var(--emerald)" : "var(--rose)" }}>
                  {qcReport.passed ? "✅ PASSED" : "❌ BLOCKED"}
                </strong>
                <span style={{ fontSize: 12 }}>互相关偏移：{qcReport.stemsCheck.alignmentOffsetSamples} smp</span>
              </div>
              <div className="chord-box">
                <span style={{ fontSize: 12, color: "var(--muted)" }}>Integrated LUFS / LRA</span>
                <strong style={{ fontSize: 18 }}>
                  {qcReport.masterInfo.integratedLufs ?? "-"} LUFS
                </strong>
                <span style={{ fontSize: 12 }}>LRA：{qcReport.masterInfo.lraLu ?? "-"} LU</span>
              </div>
              <div className="chord-box">
                <span style={{ fontSize: 12, color: "var(--muted)" }}>双重真峰值 (母带 / Opus)</span>
                <strong style={{ fontSize: 18 }}>{qcReport.masterInfo.truePeakDbtp ?? "-"} dBTP</strong>
                <span style={{ fontSize: 12 }}>Opus：{qcReport.opusPreview.truePeakDbtp ?? "-"} dBTP</span>
              </div>
              <div className="chord-box">
                <span style={{ fontSize: 12, color: "var(--muted)" }}>PLR & 瞬态响度峰值</span>
                <strong style={{ fontSize: 18 }}>PLR {qcReport.masterInfo.plrLu ?? "-"} LU</strong>
                <span style={{ fontSize: 12 }}>
                  M-Max：{qcReport.masterInfo.maxMomentaryLufs ?? "-"} · S-Max：{qcReport.masterInfo.maxShortTermLufs ?? "-"} LUFS
                </span>
              </div>
              <div className="chord-box">
                <span style={{ fontSize: 12, color: "var(--muted)" }}>单声道相位相关性 & DC 偏移</span>
                <strong
                  style={{
                    fontSize: 18,
                    color:
                      (qcReport.masterInfo.monoPhaseCorrelation ?? 1) < 0 ? "var(--rose)" : "var(--emerald)",
                  }}
                >
                  ρ = {qcReport.masterInfo.monoPhaseCorrelation ?? "-"}
                </strong>
                <span style={{ fontSize: 12 }}>DC Offset：{qcReport.masterInfo.dcOffset}</span>
              </div>
            </div>
          )}

          {qcReport && ((qcReport.blockers?.length ?? 0) > 0 || (qcReport.warnings?.length ?? 0) > 0) && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {(qcReport.blockers ?? []).map((b: string, idx: number) => (
                <div key={`b-${idx}`} className="alert alert-blocker">
                  ❌ <strong>[BLOCKER]</strong> {b}
                </div>
              ))}
              {(qcReport.warnings ?? []).map((w: string, idx: number) => (
                <div key={`w-${idx}`} className="alert">
                  ⚠️ <strong>[WARNING]</strong> {w}
                </div>
              ))}
            </div>
          )}

          {nullTestReport && (
            <div className="alert alert-ok">
              🧪 <strong>Null Test 反相抵消结果</strong>：残差 RMS = <code>{nullTestReport.residualRmsDb} dBFS</code> ·
              残差峰值 = <code>{nullTestReport.residualPeakDb} dBFS</code> ·
              阈值 <code>{nullTestReport.thresholdDb} dBFS</code> →
              <strong>{nullTestReport.reproduciblePassed ? " 🥇 通过可复现容差校验" : " ⚠️ 超出容差阈值"}</strong>
            </div>
          )}
        </div>
      )}

      {tab === "showcase" && (
        <div className="panel">
          <h2 style={{ fontSize: 17 }}>🌐 多轨 Opus 同步混音开源展厅与专辑索引编译</h2>
          <p style={{ fontSize: 13, color: "var(--muted)" }}>
            自动将所有公开分轨转码为 <code>160k Opus</code>（禁用 MP3 防编码延迟错位），编译支持按层实时 Solo / Mute 的静态混音试听台及多曲目专辑索引页。
          </p>
          <div className="row">
            <input
              className="input"
              style={{ minWidth: 340 }}
              placeholder="可选：S3 / Cloudflare R2 公共前缀 URL"
              value={storageBaseUrl}
              onChange={(e) => setStorageBaseUrl(e.target.value)}
            />
            <button className="btn btn-emerald" disabled={!token} onClick={() => void buildStaticShowcase()}>
              🚀 编译多轨同步展厅 + 专辑索引
            </button>
            {showcaseUrl && (
              <a className="btn btn-primary" href={showcaseUrl} target="_blank" rel="noopener noreferrer">
                ✨ 打开多轨同步开源展厅 ↗
              </a>
            )}
            {albumUrl && (
              <a className="btn" href={albumUrl} target="_blank" rel="noopener noreferrer">
                💿 打开多曲目专辑目录 ↗
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
