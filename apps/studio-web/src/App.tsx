import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  GENRE_RECIPES,
  MOTION_INSPIRATION_CARDS,
  OmpProjectSchema,
  THEORY_GLOSSARY,
  addProjectSection,
  analyzeProjectTheory,
  applyMotionCardToSection,
  applyRecipeToSection,
  buildMotionCardAuditionProject,
  createDefaultOmpProject,
  decodeProjectFromShareToken,
  developSectionArrangement,
  encodeProjectToShareToken,
  evaluateBomAndBadges,
  exportProjectToMidi,
  exportToDawProject,
  generateMotifInSection,
  getAllSectionTickBounds,
  getModeScaleChromas,
  getPlayableScaleKeyboard,
  removeProjectSection,
  updateProjectSection,
  type AnalyzedNote,
  type AssetsLock,
  type BomEvaluationReport,
  type DrumMapTarget,
  type GenreWorkspaceMode,
  type HandoffState,
  type LayerRole,
  type LicenseCategory,
  type MotifContour,
  type MotifDensity,
  type MotionInspirationCard,
  type MusicalMode,
  type OmpProject,
  type SectionDevelopmentAction,
  type SectionKind,
  type TheoryGlossaryCard,
} from "@omp/core";
import {
  playPreviewNote,
  playProjectWebPreview,
  stopWebPreview,
  type SoundPalette,
} from "./audio-engine.js";

type ActiveTab = "compose" | "bom" | "qc" | "showcase";

const LAYER_PITCH_ROWS: Record<LayerRole, number[]> = {
  melody: [84, 83, 81, 80, 79, 78, 77, 76, 75, 74, 73, 72, 71, 69, 67, 65, 64, 62, 60],
  harmony: [76, 74, 72, 71, 69, 68, 67, 65, 64, 62, 60, 59, 57, 55],
  bass: [55, 53, 52, 50, 48, 47, 45, 43, 41, 40, 38, 36, 33],
  drums: [51, 49, 46, 42, 38, 36],
};

const DRUM_ROW_LABELS: Record<number, string> = {
  51: "Ride (51)",
  49: "Crash (49)",
  46: "OpenHH(46)",
  42: "Pulse (42)",
  38: "Snare (38)",
  36: "Timp/Kick",
};

const SOUNDTRACK_LAYER_LABELS: Record<LayerRole, { icon: string; name: string }> = {
  drums: { icon: "🥁", name: "定音鼓 / 脉冲打击乐" },
  bass: { icon: "🎻", name: "低音大提琴 / 持续音" },
  harmony: { icon: "🎹", name: "钢琴琶音 / 弦乐织体" },
  melody: { icon: "🎼", name: "主题动机 / 独奏旋律" },
};

const GENERAL_LAYER_LABELS: Record<LayerRole, { icon: string; name: string }> = {
  drums: { icon: "🥁", name: "鼓与律动" },
  bass: { icon: "🎸", name: "贝斯" },
  harmony: { icon: "🎹", name: "上部和声" },
  melody: { icon: "🎤", name: "主旋律" },
};

const MODE_LABELS: Record<MusicalMode, string> = {
  major: "大调 (Major · 明亮)",
  minor: "小调 (Minor · 抒情)",
  dorian: "Dorian (奇幻探索)",
  lydian: "Lydian (星空梦幻)",
  phrygian: "Phrygian (异域紧张)",
  mixolydian: "Mixolydian (开阔叙事)",
  "pentatonic-major": "五声大调 (清新治愈)",
  "pentatonic-minor": "五声小调 (东方雅韵)",
};

const TONIC_OPTIONS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const STANDALONE_DRAFT_KEY = "omp:standalone-draft:v1";

function triggerBrowserDownload(fileName: string, data: Uint8Array | string, mimeType: string) {
  const blobPart: BlobPart =
    typeof data === "string"
      ? data
      : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  const blob = new Blob([blobPart], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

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
  const [workspaceMode, setWorkspaceMode] = useState<GenreWorkspaceMode>("soundtrack");
  const [activeLayerRole, setActiveLayerRole] = useState<LayerRole>("melody");
  const [selectedRecipeId, setSelectedRecipeId] = useState<string>("soundtrack-healing-piano");
  const [selectedSectionId, setSelectedSectionId] = useState<string>("sec-intro");
  const [drumMapTarget, setDrumMapTarget] = useState<DrumMapTarget>("salamander-drumkit");
  const [soundPalette, setSoundPalette] = useState<SoundPalette>("soundtrack-warm");
  const [reverbMix, setReverbMix] = useState<number>(0.38);

  // Fine-grid editing + Motif Spark controls
  const [gridSubdivision, setGridSubdivision] = useState<4 | 8 | 16>(8);
  const [noteLenSteps, setNoteLenSteps] = useState<number>(2);
  const [brushVelocity, setBrushVelocity] = useState<number>(88);
  const [motifContour, setMotifContour] = useState<MotifContour>("arch");
  const [motifDensity, setMotifDensity] = useState<MotifDensity>("lyrical");
  const [motifSeed, setMotifSeed] = useState<number>(1);
  const [pressedKey, setPressedKey] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<OmpProject[]>([]);
  const [auditioningCardId, setAuditioningCardId] = useState<string | null>(null);
  const [cardExampleIdxMap, setCardExampleIdxMap] = useState<Record<string, number>>({});
  const [showMotionWall, setShowMotionWall] = useState<boolean>(true);
  const importFileInputRef = useRef<HTMLInputElement | null>(null);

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
  const [playModeLabel, setPlayModeLabel] = useState<string>("");
  const [playTick, setPlayTick] = useState<number>(0);
  const [hoveredNote, setHoveredNote] = useState<AnalyzedNote | null>(null);

  const [newSampleTitle, setNewSampleTitle] = useState("");
  const [newSampleAuthor, setNewSampleAuthor] = useState("");
  const [newSampleUrl, setNewSampleUrl] = useState("https://freesound.org/");
  const [newSampleCategory, setNewSampleCategory] = useState<LicenseCategory>("Permissive-Attr");
  const [newSampleSpdx, setNewSampleSpdx] = useState("CC-BY-4.0");

  const theory = useMemo(() => analyzeProjectTheory(project), [project]);
  const sectionBoundsList = useMemo(() => getAllSectionTickBounds(project), [project]);
  const activeBounds = useMemo(
    () =>
      sectionBoundsList.find((b) => b.section.id === selectedSectionId) ?? sectionBoundsList[0]!,
    [sectionBoundsList, selectedSectionId],
  );
  const activeScaleChromas = useMemo(
    () => getModeScaleChromas(activeBounds.section.keyTonic, activeBounds.section.keyMode),
    [activeBounds],
  );
  const scaleKeyboard = useMemo(
    () => getPlayableScaleKeyboard(activeBounds.section, 4),
    [activeBounds],
  );
  const filteredRecipes = useMemo(
    () =>
      workspaceMode === "all"
        ? GENRE_RECIPES
        : GENRE_RECIPES.filter((r) => r.workspaceMode === workspaceMode),
    [workspaceMode],
  );
  const filteredMotionCards = useMemo(
    () =>
      workspaceMode === "all"
        ? MOTION_INSPIRATION_CARDS
        : MOTION_INSPIRATION_CARDS.filter((c) => c.workspaceMode === workspaceMode),
    [workspaceMode],
  );

  const activeLayerAnalysisMap = useMemo(() => {
    if (activeLayerRole === "drums") return new Map<string, AnalyzedNote>();
    const list = theory.pitchedLayerNotes[activeLayerRole] ?? [];
    return new Map(list.map((n) => [n.noteId, n]));
  }, [theory, activeLayerRole]);

  useEffect(() => {
    if (!filteredRecipes.some((r) => r.id === selectedRecipeId) && filteredRecipes[0]) {
      setSelectedRecipeId(filteredRecipes[0].id);
    }
  }, [filteredRecipes, selectedRecipeId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (tab !== "compose") return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const hit = scaleKeyboard.find((k) => k.key === e.key.toUpperCase());
      if (hit) {
        setPressedKey(hit.key);
        playPreviewNote(hit.midi, "melody", 0.55, {
          velocity: brushVelocity,
          soundPalette,
          reverbMix,
        });
        window.setTimeout(() => setPressedKey((cur) => (cur === hit.key ? null : cur)), 180);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [tab, scaleKeyboard, brushVelocity, soundPalette, reverbMix]);

  useEffect(() => {
    void (async () => {
      // 1. Check if opened from a shared URL hash (#omp=...)
      const sharedFromHash = window.location.hash
        ? await decodeProjectFromShareToken(window.location.hash)
        : null;
      if (sharedFromHash) {
        setProject(sharedFromHash);
        if (sharedFromHash.sections[0]?.id) {
          setSelectedSectionId(sharedFromHash.sections[0].id);
        }
      }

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
        if (projRes.ok && !sharedFromHash) {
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
        setStatusMsg(
          sharedFromHash
            ? `🎁 已载入分享曲目《${sharedFromHash.title}》（已连接本地沙箱服务，点击 ▶ 播放全曲 即可试听）`
            : "已连接本地沙箱守护服务 (127.0.0.1)",
        );
      } catch {
        if (!sharedFromHash) {
          try {
            const rawDraft = window.localStorage.getItem(STANDALONE_DRAFT_KEY);
            if (rawDraft) {
              const parsedDraft = OmpProjectSchema.parse(JSON.parse(rawDraft));
              setProject(parsedDraft);
              if (parsedDraft.sections[0]?.id) {
                setSelectedSectionId(parsedDraft.sections[0].id);
              }
            }
          } catch {
            // Ignore corrupt draft in localStorage
          }
        }
        setStatusMsg(
          sharedFromHash
            ? `🎁 纯网页在线模式 · 已载入好友分享曲目《${sharedFromHash.title}》（点 ▶ 播放全曲 即可收听与二创）`
            : "🌐 纯网页在线模式（草稿自动存浏览器，支持直接下载 MIDI / .dawproject / 复制分享链接）",
        );
      }
    })();
    return () => stopWebPreview();
  }, []);

  async function saveProjectToDisk(nextProject: OmpProject, options?: { skipHistory?: boolean }) {
    if (!options?.skipHistory) {
      setUndoStack((prev) => [...prev.slice(-19), project]);
    }
    setProject(nextProject);
    try {
      window.localStorage.setItem(STANDALONE_DRAFT_KEY, JSON.stringify(nextProject));
    } catch {
      // Ignore storage quota errors
    }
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

  async function handleCopyShareLink() {
    const shareToken = await encodeProjectToShareToken(project);
    const url = `${window.location.origin}${window.location.pathname}#omp=${shareToken}`;
    window.history.replaceState(null, "", `#omp=${shareToken}`);
    try {
      await navigator.clipboard.writeText(url);
      setStatusMsg("🔗 已复制曲目分享链接（含完整 4 层曲谱与调式），部署到公网后发给朋友打开就能直接听和改！");
    } catch {
      setStatusMsg("🔗 分享链接已更新到浏览器地址栏，直接复制当前网址发给朋友即可！");
    }
  }

  function handleBrowserMidiDownload() {
    const { midiBytes } = exportProjectToMidi(project, { drumMapTarget });
    const safeId = (project.id || "open-song").replace(/[^A-Za-z0-9_-]/g, "-");
    triggerBrowserDownload(`${safeId}-${drumMapTarget}.mid`, midiBytes, "audio/midi");
    setStatusMsg(`📥 已直接下载标准 Type-1 MIDI：${safeId}-${drumMapTarget}.mid（可在任意 DAW 打开）`);
  }

  function handleBrowserDawProjectDownload() {
    const { dawProjectBytes } = exportToDawProject(project, { drumMapTarget });
    const safeId = (project.id || "open-song").replace(/[^A-Za-z0-9_-]/g, "-");
    triggerBrowserDownload(`${safeId}.dawproject`, dawProjectBytes, "application/octet-stream");
    setStatusMsg(`📥 已直接下载通用 DAW 工程包：${safeId}.dawproject`);
  }

  function handleExportOmpJson() {
    const safeId = (project.id || "open-song").replace(/[^A-Za-z0-9_-]/g, "-");
    triggerBrowserDownload(
      `${safeId}.omp.json`,
      JSON.stringify(project, null, 2),
      "application/json;charset=utf-8",
    );
    setStatusMsg(`💾 已导出工程文件 ${safeId}.omp.json，可发给朋友点击「📂 导入工程」继续共创`);
  }

  async function handleImportOmpJson(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const imported = OmpProjectSchema.parse(JSON.parse(text));
      if (imported.sections[0]?.id) setSelectedSectionId(imported.sections[0].id);
      await saveProjectToDisk(imported);
      setStatusMsg(`📂 已成功导入曲目《${imported.title}》`);
    } catch (err) {
      setStatusMsg(`⚠️ 导入失败：文件不是合法的 project.omp.json (${(err as Error).message})`);
    } finally {
      e.target.value = "";
    }
  }

  function handleResetDemoDraft() {
    if (handoff.compositionFrozen) return;
    const fresh = createDefaultOmpProject();
    try {
      window.localStorage.removeItem(STANDALONE_DRAFT_KEY);
    } catch {
      // ignore
    }
    if (fresh.sections[0]?.id) setSelectedSectionId(fresh.sections[0].id);
    void saveProjectToDisk(fresh);
    setStatusMsg("🔄 已重置为初始示例工程");
  }

  function handleUndo() {
    if (undoStack.length === 0 || handoff.compositionFrozen) return;
    const prev = undoStack[undoStack.length - 1]!;
    setUndoStack((s) => s.slice(0, -1));
    void saveProjectToDisk(prev, { skipHistory: true });
    setStatusMsg("↩️ 已撤销上一步作曲修改");
  }

  function switchWorkspaceMode(nextMode: GenreWorkspaceMode) {
    setWorkspaceMode(nextMode);
    if (nextMode === "soundtrack") {
      setSoundPalette("soundtrack-warm");
      setReverbMix(0.38);
    } else if (nextMode === "pop-acg" || nextMode === "electronic-lofi") {
      setSoundPalette("modern-synth");
      setReverbMix(0.14);
    }
  }

  function startPlayback(mode: "full" | "section-loop" | "full-loop", targetProj = project) {
    setAuditioningCardId(null);
    const bounds = getAllSectionTickBounds(targetProj);
    const curSecBounds = bounds.find((b) => b.section.id === selectedSectionId) ?? bounds[0]!;
    setIsPlaying(true);
    setPlayModeLabel(
      mode === "section-loop"
        ? `循环段落：${curSecBounds.section.name}`
        : mode === "full-loop"
          ? "整曲 BGM 无缝循环"
          : "播放全曲",
    );
    playProjectWebPreview(targetProj, {
      startTick: mode === "section-loop" ? curSecBounds.startTick : 0,
      endTick: mode === "section-loop" ? curSecBounds.endTick : undefined,
      loop: mode !== "full",
      soundPalette,
      reverbMix,
      onTickUpdate: (t) => setPlayTick(t),
      onEnded: () => {
        setIsPlaying(false);
        setPlayModeLabel("");
      },
    });
  }

  function stopPlayback() {
    stopWebPreview();
    setIsPlaying(false);
    setAuditioningCardId(null);
    setPlayModeLabel("");
    setPlayTick(0);
  }

  function auditionMotionCard(card: MotionInspirationCard, explicitExampleIdx?: number) {
    const idx = explicitExampleIdx ?? (cardExampleIdxMap[card.id] ?? 0);
    if (auditioningCardId === card.id && explicitExampleIdx === undefined && isPlaying) {
      stopPlayback();
      return;
    }
    const ex = card.examples[idx % card.examples.length]!;
    const previewProj = buildMotionCardAuditionProject(card.id, idx);
    setAuditioningCardId(card.id);
    setIsPlaying(true);
    setPlayModeLabel(`试听灵感：${card.icon} ${card.title} · ${ex.label}`);
    setStatusMsg(
      `🎧 正在试听「${card.icon} ${card.title}」— ${ex.label}（不修改你当前工程；满意可直接点「✨ 设为本段起点」）`,
    );
    playProjectWebPreview(previewProj, {
      loop: true,
      soundPalette: card.soundPalette,
      reverbMix: card.recommendedReverb,
      onEnded: () => {
        setIsPlaying(false);
        setAuditioningCardId(null);
        setPlayModeLabel("");
      },
    });
  }

  function cycleAndAuditionMotionCard(card: MotionInspirationCard) {
    const nextIdx = ((cardExampleIdxMap[card.id] ?? 0) + 1) % card.examples.length;
    setCardExampleIdxMap((prev) => ({ ...prev, [card.id]: nextIdx }));
    auditionMotionCard(card, nextIdx);
  }

  function applyMotionCard(card: MotionInspirationCard) {
    if (handoff.compositionFrozen) return;
    const idx = cardExampleIdxMap[card.id] ?? 0;
    const ex = card.examples[idx % card.examples.length]!;
    const updated = applyMotionCardToSection(project, activeBounds.section.id, card.id, idx);
    setSoundPalette(card.soundPalette);
    setReverbMix(card.recommendedReverb);
    setSelectedRecipeId(card.recipeId);
    setMotifContour(ex.contour);
    setMotifDensity(ex.density);
    setActiveLayerRole("melody");
    void saveProjectToDisk(updated);
    setStatusMsg(
      `✨ 已将「${card.icon} ${card.title} (${ex.label})」写入段落「${activeBounds.section.name}」并同步调式/拍号/混响`,
    );
    startPlayback("section-loop", updated);
  }

  function handleApplyRecipe() {
    if (handoff.compositionFrozen) return;
    const updated = applyRecipeToSection(project, activeBounds.section.id, selectedRecipeId, {
      applySceneMetadata: true,
    });
    void saveProjectToDisk(updated);
    const rec = GENRE_RECIPES.find((r) => r.id === selectedRecipeId);
    setStatusMsg(
      `✨ 已套用「${rec?.name ?? selectedRecipeId}」到段落 ${activeBounds.section.name}（已自动配置调式/拍号与四层织体）`,
    );
  }

  function handleSparkMotif() {
    if (handoff.compositionFrozen) return;
    const nextSeed = motifSeed + 1;
    setMotifSeed(nextSeed);
    const updated = generateMotifInSection(project, activeBounds.section.id, {
      contour: motifContour,
      density: motifDensity,
      seed: nextSeed,
      velocity: brushVelocity,
    });
    void saveProjectToDisk(updated);
    setActiveLayerRole("melody");
    setStatusMsg(
      `🎲 已为段落「${activeBounds.section.name}」生成新主题动机（灵感 #${nextSeed}，已贴合当拍和弦核音与调式安全音）`,
    );
    startPlayback("section-loop", updated);
  }

  function handleDevelopSection(action: SectionDevelopmentAction, label: string) {
    if (handoff.compositionFrozen) return;
    const updated = developSectionArrangement(project, activeBounds.section.id, action);
    void saveProjectToDisk(updated);
    setStatusMsg(`🎬 已对段落「${activeBounds.section.name}」执行：${label}`);
  }

  function handleAddSection(kind: SectionKind, name: string) {
    if (handoff.compositionFrozen) return;
    const { project: updated, newSectionId } = addProjectSection(project, {
      name,
      kind,
      barCount: 4,
    });
    setSelectedSectionId(newSectionId);
    void saveProjectToDisk(updated);
    setStatusMsg(`➕ 已新增 4 小节段落「${name}」，可套用不同场景配方或抽简织体拉开层次`);
  }

  function handleUpdateActiveSection(
    patch: Partial<{
      keyTonic: string;
      keyMode: MusicalMode;
      timeSignature: [number, 2 | 4 | 8 | 16];
    }>,
  ) {
    if (handoff.compositionFrozen) return;
    const updated = updateProjectSection(project, activeBounds.section.id, patch);
    void saveProjectToDisk(updated);
  }

  function handleRemoveActiveSection() {
    if (handoff.compositionFrozen || project.sections.length <= 1) return;
    const updated = removeProjectSection(project, activeBounds.section.id);
    setSelectedSectionId(updated.sections[0]!.id);
    void saveProjectToDisk(updated);
    setStatusMsg("🗑️ 已删除当前段落并重排时间轴");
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

  const stepTicks = Math.round(project.ppq / (gridSubdivision / 4));
  const stepsPerBar = Math.max(1, Math.round(activeBounds.barTicks / stepTicks));
  const totalSectionSteps = Math.max(1, Math.round(activeBounds.lengthTicks / stepTicks));

  function toggleLayerCell(midi: number, stepIdx: number) {
    if (handoff.compositionFrozen) return;
    const cellStartTick = activeBounds.startTick + stepIdx * stepTicks;
    const cellEndTick = cellStartTick + stepTicks;
    const layer = project.layers.find((l) => l.role === activeLayerRole)!;
    const existing = layer.notes.find(
      (n) => n.midi === midi && n.startTick < cellEndTick && n.startTick + n.durationTicks > cellStartTick,
    );

    let updatedNotes;
    if (existing) {
      updatedNotes = layer.notes.filter((n) => n.id !== existing.id);
    } else {
      const durTicks =
        activeLayerRole === "drums"
          ? Math.min(stepTicks, Math.round(project.ppq / 2))
          : Math.min(noteLenSteps * stepTicks, activeBounds.endTick - cellStartTick);
      playPreviewNote(midi, activeLayerRole, (durTicks / project.ppq) * (60 / project.bpm), {
        velocity: brushVelocity,
        soundPalette,
        reverbMix,
      });
      const keepPolyphony = activeLayerRole === "drums" || activeLayerRole === "harmony";
      updatedNotes = [
        ...(keepPolyphony
          ? layer.notes
          : layer.notes.filter(
              (n) => !(n.startTick >= cellStartTick && n.startTick < cellStartTick + durTicks),
            )),
        {
          id: `${activeLayerRole.slice(0, 2)}-${crypto.randomUUID().slice(0, 8)}`,
          midi,
          startTick: cellStartTick,
          durationTicks: Math.max(stepTicks, durTicks),
          velocity: brushVelocity,
        },
      ].sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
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
  const activeSectionChords = theory.chords.filter(
    (c) => c.startTick >= activeBounds.startTick && c.startTick < activeBounds.endTick,
  );
  const layerMeta = workspaceMode === "soundtrack" ? SOUNDTRACK_LAYER_LABELS : GENERAL_LAYER_LABELS;
  const gridColTemplate = `78px repeat(${totalSectionSteps}, minmax(${gridSubdivision === 16 ? 24 : gridSubdivision === 8 ? 30 : 48}px, 1fr))`;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div>
          <h1 style={{ fontSize: 20 }}>🎼 开源音乐工作台 · Open Music Workbench</h1>
          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 3 }}>{statusMsg}</div>
        </div>
        <nav className="tabs">
          <button className={`tab-btn ${tab === "compose" ? "active" : ""}`} onClick={() => setTab("compose")}>
            1. 自由派作曲台 ({workspaceMode === "soundtrack" ? "配乐模式" : "多流派"})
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
          {/* 1. Multi-Genre Mode Switcher + Project Basics + Playback/Reverb */}
          <div className="row" style={{ justifyContent: "space-between", borderBottom: "1px solid var(--border)", paddingBottom: 12 }}>
            <div className="row" style={{ gap: 8 }}>
              <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 600 }}>创作流派模式：</span>
              {(
                [
                  { id: "soundtrack", label: "🎬 配乐与纯音乐 (当前主打)" },
                  { id: "pop-acg", label: "🎤 流行 / ACG" },
                  { id: "electronic-lofi", label: "🎛️ 电子 / Lo-fi" },
                  { id: "all", label: "🧭 全部流派" },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  className={`tab-btn ${workspaceMode === m.id ? "active" : ""}`}
                  style={{ padding: "5px 11px", fontSize: 12 }}
                  onClick={() => switchWorkspaceMode(m.id)}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <div className="row" style={{ gap: 8 }}>
              <select
                className="select"
                value={soundPalette}
                onChange={(e) => setSoundPalette(e.target.value as SoundPalette)}
                title="切换内置零侵权 WebAudio 预览音色风格"
              >
                <option value="soundtrack-warm">🎹 配乐柔化音色 (钢琴/弦乐/定音鼓)</option>
                <option value="modern-synth">⚡ 现代合成音色 (流行/电子)</option>
              </select>
              <label style={{ fontSize: 12, color: "var(--muted)", display: "inline-flex", alignItems: "center", gap: 6 }}>
                🏛️ 空间混响 {Math.round(reverbMix * 100)}%
                <input
                  type="range"
                  min={0}
                  max={70}
                  value={Math.round(reverbMix * 100)}
                  onChange={(e) => setReverbMix(Number(e.target.value) / 100)}
                  style={{ width: 76 }}
                />
              </label>
            </div>
          </div>

          <div className="row" style={{ justifyContent: "space-between" }}>
            <div className="row">
              <input
                className="input"
                style={{ minWidth: 200 }}
                value={project.title}
                disabled={handoff.compositionFrozen}
                onChange={(e) => void saveProjectToDisk({ ...project, title: e.target.value })}
              />
              <label style={{ fontSize: 12, color: "var(--muted)", display: "inline-flex", alignItems: "center", gap: 5 }}>
                BPM
                <input
                  className="input"
                  type="number"
                  style={{ width: 72 }}
                  value={project.bpm}
                  disabled={handoff.compositionFrozen}
                  onChange={(e) =>
                    void saveProjectToDisk({ ...project, bpm: Number(e.target.value) || 96 })
                  }
                />
              </label>
              {!isPlaying ? (
                <>
                  <button className="btn btn-emerald" onClick={() => startPlayback("full")}>
                    ▶ 播放全曲
                  </button>
                  <button className="btn" onClick={() => startPlayback("section-loop")}>
                    🔁 循环本段
                  </button>
                  <button className="btn" onClick={() => startPlayback("full-loop")}>
                    🔁 BGM 整曲循环
                  </button>
                </>
              ) : (
                <button className="btn" style={{ borderColor: "var(--rose)", color: "var(--rose)" }} onClick={stopPlayback}>
                  ⏹ 停止 ({playModeLabel})
                </button>
              )}
              <button
                className="btn"
                disabled={undoStack.length === 0 || handoff.compositionFrozen}
                onClick={handleUndo}
              >
                ↩️ 撤销 ({undoStack.length})
              </button>
            </div>

            <div className="row">
              <button className="btn btn-primary" onClick={() => void handleCopyShareLink()}>
                🔗 复制曲目分享链接
              </button>
              <button className="btn" onClick={handleBrowserMidiDownload}>
                📥 下载 .mid
              </button>
              <button className="btn" onClick={handleBrowserDawProjectDownload}>
                📥 下载 .dawproject
              </button>
              <button className="btn" onClick={handleExportOmpJson}>
                💾 导出 .omp.json
              </button>
              <button
                className="btn"
                disabled={handoff.compositionFrozen}
                onClick={() => importFileInputRef.current?.click()}
              >
                📂 导入工程
              </button>
              <input
                ref={importFileInputRef}
                type="file"
                accept=".json,.omp.json"
                style={{ display: "none" }}
                onChange={(e) => void handleImportOmpJson(e)}
              />
              {!token && (
                <button className="btn" onClick={handleResetDemoDraft}>
                  🔄 重置草稿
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
              {token && (
                <>
                  <button className="btn btn-primary" onClick={() => void generateArdourSeed()}>
                    🎛️ 生成 Ardour 8 种子会话
                  </button>
                  <button className="btn" onClick={() => void exportDawProjectFile()}>
                    📦 落盘 .dawproject
                  </button>
                  <button className="btn" onClick={() => void triggerMidiHandoff()}>
                    📤 落盘 MIDI (v{handoff.latestRevision + 1})
                  </button>
                </>
              )}
              {handoff.compositionFrozen && (
                <button className="btn" onClick={() => void unfreezeNewBranch()}>
                  🌿 解冻新分支
                </button>
              )}
            </div>
          </div>

          {/* 2. Visual Emotion & Motion Inspiration Card Wall (Audition Examples First!) */}
          <div style={{ background: "#0b1120", border: "1px solid #243854", borderRadius: 12, padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <div>
                <strong style={{ fontSize: 14 }}>🎮 情绪 × 旋律动态灵感卡片墙（Motion Cards · 点卡片直接听例子）</strong>
                <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
                  没灵感时先挑画面感：每张卡内置 3 版范例，点「▶ 试听例子」或「🎲 换个例子」即时试听（绝不覆盖当前工程），听中意了再一键「✨ 设为本段起点」。
                </div>
              </div>
              <button
                className="btn"
                style={{ fontSize: 12, padding: "5px 10px" }}
                onClick={() => setShowMotionWall((v) => !v)}
              >
                {showMotionWall ? "收起卡片墙" : `展开卡片墙 (${filteredMotionCards.length} 张)`}
              </button>
            </div>

            {showMotionWall && (
              <div className="motion-wall">
                {filteredMotionCards.map((card) => {
                  const exIdx = cardExampleIdxMap[card.id] ?? 0;
                  const ex = card.examples[exIdx % card.examples.length]!;
                  const isAuditioning = auditioningCardId === card.id && isPlaying;
                  return (
                    <div
                      key={card.id}
                      className={`motion-card ${isAuditioning ? "auditioning" : ""}`}
                      style={{ borderTop: `3px solid ${card.accentColor}` }}
                    >
                      <div>
                        <div style={{ fontSize: 14, fontWeight: 700, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                          <span>{card.icon} {card.title}</span>
                          {isAuditioning && <span style={{ fontSize: 11, color: "var(--emerald)" }}>● 试听中</span>}
                        </div>
                        <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                          {card.sceneSubtitle}
                        </div>
                        <div className="motion-tags" style={{ marginTop: 6 }}>
                          <span className="pill" style={{ color: card.accentColor }}>{card.emotionLabel}</span>
                          <span className="pill">{card.motionLabel}</span>
                        </div>
                        <div style={{ fontSize: 11, color: "#cbd5e1", marginTop: 6 }}>
                          当前范例 ({exIdx + 1}/{card.examples.length})：<strong>{ex.label}</strong>
                        </div>
                      </div>
                      <div className="motion-actions">
                        <button
                          className={`btn ${isAuditioning ? "" : "btn-emerald"}`}
                          style={{ padding: "5px 10px", fontSize: 12 }}
                          onClick={() => auditionMotionCard(card)}
                        >
                          {isAuditioning ? "⏹ 停止" : "▶ 试听例子"}
                        </button>
                        <button
                          className="btn"
                          style={{ padding: "5px 9px", fontSize: 12 }}
                          onClick={() => cycleAndAuditionMotionCard(card)}
                          title="切换到同场景的下一版旋律动机例子并立即试听"
                        >
                          🎲 换个例子
                        </button>
                        <button
                          className="btn btn-primary"
                          style={{ padding: "5px 10px", fontSize: 12 }}
                          disabled={handoff.compositionFrozen}
                          onClick={() => applyMotionCard(card)}
                        >
                          ✨ 设为本段起点
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 3. Section Narrative Strip + Mode / Time Signature Editor */}
          <div style={{ background: "#0b1120", border: "1px solid var(--border)", borderRadius: 12, padding: 12, display: "flex", flexDirection: "column", gap: 10 }}>
            <div className="section-strip">
              <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 600 }}>📖 曲式段落（点击切换编辑与循环区间）：</span>
              {sectionBoundsList.map((b) => (
                <button
                  key={b.section.id}
                  className={`section-pill ${b.section.id === activeBounds.section.id ? "active" : ""}`}
                  onClick={() => setSelectedSectionId(b.section.id)}
                >
                  <span>{b.section.name}</span>
                  <span style={{ fontSize: 11, color: "var(--muted)" }}>
                    {b.section.keyTonic} {b.section.keyMode} · {b.section.timeSignature[0]}/{b.section.timeSignature[1]} · {b.section.barCount}小节
                  </span>
                </button>
              ))}
              <button className="btn" style={{ padding: "5px 10px", fontSize: 12 }} disabled={handoff.compositionFrozen} onClick={() => handleAddSection("Instrumental", `展开段 ${project.sections.length + 1}`)}>
                + 新增展开段
              </button>
              <button className="btn" style={{ padding: "5px 10px", fontSize: 12 }} disabled={handoff.compositionFrozen} onClick={() => handleAddSection("Outro", "Outro 尾声")}>
                + 新增尾声
              </button>
            </div>

            <div className="row" style={{ fontSize: 12 }}>
              <span style={{ color: "var(--sky)", fontWeight: 600 }}>当前段落「{activeBounds.section.name}」设置：</span>
              <select
                className="select"
                value={activeBounds.section.keyTonic}
                disabled={handoff.compositionFrozen}
                onChange={(e) => handleUpdateActiveSection({ keyTonic: e.target.value })}
              >
                {TONIC_OPTIONS.map((t) => (
                  <option key={t} value={t}>主音：{t}</option>
                ))}
              </select>
              <select
                className="select"
                value={activeBounds.section.keyMode}
                disabled={handoff.compositionFrozen}
                onChange={(e) => handleUpdateActiveSection({ keyMode: e.target.value as MusicalMode })}
              >
                {(Object.keys(MODE_LABELS) as MusicalMode[]).map((m) => (
                  <option key={m} value={m}>调式：{MODE_LABELS[m]}</option>
                ))}
              </select>
              <select
                className="select"
                value={`${activeBounds.section.timeSignature[0]}/${activeBounds.section.timeSignature[1]}`}
                disabled={handoff.compositionFrozen}
                onChange={(e) => {
                  const [n, d] = e.target.value.split("/").map(Number);
                  handleUpdateActiveSection({
                    timeSignature: [n || 4, (d === 2 || d === 4 || d === 8 || d === 16 ? d : 4)],
                  });
                }}
              >
                <option value="4/4">拍号：4/4 (通用叙事)</option>
                <option value="3/4">拍号：3/4 (华尔兹/独奏)</option>
                <option value="6/8">拍号：6/8 (史诗/摇曳叙事)</option>
              </select>
              <select
                className="select"
                style={{ minWidth: 260 }}
                value={selectedRecipeId}
                onChange={(e) => setSelectedRecipeId(e.target.value)}
              >
                {filteredRecipes.map((r) => (
                  <option key={r.id} value={r.id}>
                    场景配方：{r.name}
                  </option>
                ))}
              </select>
              <button
                className="btn btn-primary"
                disabled={handoff.compositionFrozen}
                onClick={handleApplyRecipe}
              >
                ✨ 套用场景配方
              </button>
              {project.sections.length > 1 && (
                <button
                  className="btn"
                  style={{ fontSize: 12, color: "var(--rose)" }}
                  disabled={handoff.compositionFrozen}
                  onClick={handleRemoveActiveSection}
                >
                  删除本段
                </button>
              )}
            </div>
          </div>

          {/* 3. Motif Spark & Arrangement Development Studio */}
          <div className="motif-box">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <div>
                <strong style={{ fontSize: 14 }}>✨ 主题动机灵感工坊（Motif Spark）与配乐展开工具</strong>
                <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
                  零基础起手秘诀：先点「🎲 生成主题动机」或在下方用电脑键盘 <code>A~K</code> 随手敲 3~5 个安全音，再一键做「流动琶音 / 升八度进高潮 / 抽简静谧段」展开成整曲。
                </div>
              </div>
              <div className="row" style={{ gap: 8 }}>
                <select
                  className="select"
                  value={motifContour}
                  onChange={(e) => setMotifContour(e.target.value as MotifContour)}
                >
                  <option value="arch">轮廓：⌒ 拱形叙事</option>
                  <option value="ascending">轮廓：↗ 上行希望</option>
                  <option value="descending">轮廓：↘ 下行回忆</option>
                  <option value="floating">轮廓：〰 悬停呼吸</option>
                </select>
                <select
                  className="select"
                  value={motifDensity}
                  onChange={(e) => setMotifDensity(e.target.value as MotifDensity)}
                >
                  <option value="sparse">密度：稀疏长音</option>
                  <option value="lyrical">密度：抒情歌唱</option>
                  <option value="flowing">密度：流动织体</option>
                </select>
                <button
                  className="btn btn-emerald"
                  disabled={handoff.compositionFrozen}
                  onClick={handleSparkMotif}
                >
                  🎲 生成 / 换一句主题动机
                </button>
              </div>
            </div>

            <div className="row" style={{ justifyContent: "space-between" }}>
              <div className="kbd-strip">
                <span style={{ fontSize: 12, color: "var(--muted)" }}>🎹 本段安全音阶试弹 (按键盘 A~K)：</span>
                {scaleKeyboard.map((k) => (
                  <button
                    key={k.key}
                    className={`kbd-key ${pressedKey === k.key ? "pressed" : ""}`}
                    onClick={() => {
                      playPreviewNote(k.midi, "melody", 0.55, {
                        velocity: brushVelocity,
                        soundPalette,
                        reverbMix,
                      });
                    }}
                  >
                    <strong>{k.key}</strong>
                    <span style={{ color: "var(--emerald)", fontSize: 10 }}>{k.pitchName} ({k.degreeLabel})</span>
                  </button>
                ))}
              </div>
              <div className="row" style={{ gap: 6 }}>
                <button
                  className="btn"
                  style={{ fontSize: 12 }}
                  disabled={handoff.compositionFrozen}
                  onClick={() => handleDevelopSection("arpeggiate-harmony", "和声转 8 分流动琶音 (Ostinato)")}
                >
                  🎹 和声转流动琶音
                </button>
                <button
                  className="btn"
                  style={{ fontSize: 12 }}
                  disabled={handoff.compositionFrozen}
                  onClick={() => handleDevelopSection("lift-melody-octave", "旋律升高八度（推向高潮）")}
                >
                  ⬆️ 升八度(高潮)
                </button>
                <button
                  className="btn"
                  style={{ fontSize: 12 }}
                  disabled={handoff.compositionFrozen}
                  onClick={() => handleDevelopSection("strip-to-quiet", "抽简为静谧段（去鼓+柔化力度）")}
                >
                  🌙 抽简静谧段
                </button>
                <button
                  className="btn"
                  style={{ fontSize: 12 }}
                  disabled={handoff.compositionFrozen}
                  onClick={() => handleDevelopSection("swell-dynamics", "渐强呼吸起伏 (pp → ff)")}
                >
                  📈 渐强起伏
                </button>
              </div>
            </div>
          </div>

          {/* 4. Explicit Chord Strip for Active Section */}
          <div>
            <h3 style={{ fontSize: 14, marginBottom: 8 }}>
              当前段落「{activeBounds.section.name}」显式和弦轨（悬停功能标签查看术语速查）
            </h3>
            <div className="chord-strip">
              {activeSectionChords.map((ch, idx) => {
                const active = isPlaying && playTick >= ch.startTick && playTick < ch.startTick + ch.durationTicks;
                const rawChord = project.chords.find((c) => c.id === ch.chordId);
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
                      Bar {activeBounds.section.startBar + idx} · {ch.keyLabel}
                    </div>
                    <input
                      className="input"
                      style={{ fontWeight: 700, fontSize: 15, width: "100%" }}
                      value={rawChord?.symbol ?? ch.symbol}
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

          {/* 5. 4-Layer Fine-Grid Section Piano Roll */}
          <div>
            <div className="row" style={{ justifyContent: "space-between", marginBottom: 10 }}>
              <div className="row">
                {project.layers.map((layer) => {
                  const meta = layerMeta[layer.role];
                  const isSel = activeLayerRole === layer.role;
                  const secCount = layer.notes.filter(
                    (n) => n.startTick >= activeBounds.startTick && n.startTick < activeBounds.endTick,
                  ).length;
                  return (
                    <div key={layer.id} className="row" style={{ gap: 4 }}>
                      <button
                        className={`tab-btn ${isSel ? "active" : ""}`}
                        onClick={() => setActiveLayerRole(layer.role)}
                      >
                        {meta.icon} {meta.name} ({secCount}/{layer.notes.length})
                      </button>
                      <button
                        className="btn"
                        style={{ padding: "6px 9px", fontSize: 11, opacity: layer.muted ? 0.55 : 1 }}
                        onClick={() => toggleLayerMute(layer.role)}
                        title="静音/取消静音该声部（配乐常可先静鼓写纯钢琴/弦乐）"
                      >
                        {layer.muted ? "🔇 已静" : "🔊"}
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="row" style={{ gap: 8 }}>
                <select
                  className="select"
                  value={gridSubdivision}
                  onChange={(e) => setGridSubdivision(Number(e.target.value) as 4 | 8 | 16)}
                  title="切换钢琴卷帘时间精度"
                >
                  <option value={4}>网格：1/4 拍</option>
                  <option value={8}>网格：1/8 拍 (推荐)</option>
                  <option value={16}>网格：1/16 拍 (精细)</option>
                </select>
                <select
                  className="select"
                  value={noteLenSteps}
                  onChange={(e) => setNoteLenSteps(Number(e.target.value))}
                  title="新写入音符的默认时值"
                >
                  <option value={1}>音长：1 格</option>
                  <option value={2}>音长：2 格</option>
                  <option value={4}>音长：4 格</option>
                  <option value={8}>音长：8 格(长音)</option>
                </select>
                <select
                  className="select"
                  value={brushVelocity}
                  onChange={(e) => setBrushVelocity(Number(e.target.value))}
                  title="新写入音符的演奏强弱力度（配乐情绪起伏关键）"
                >
                  <option value={48}>力度：pp 轻柔 (48)</option>
                  <option value={72}>力度：mp 舒缓 (72)</option>
                  <option value={94}>力度：mf 饱满 (94)</option>
                  <option value={116}>力度：ff 爆发 (116)</option>
                </select>
              </div>
            </div>

            <div className="roll-grid-wrap">
              {/* Bar / Beat Header */}
              <div className="roll-header-row" style={{ gridTemplateColumns: gridColTemplate }}>
                <div className="pitch-label" style={{ fontSize: 10, color: "var(--sky)" }}>
                  {activeBounds.section.keyTonic} {activeBounds.section.keyMode}
                </div>
                {Array.from({ length: totalSectionSteps }).map((_, stepIdx) => {
                  const isBarStart = stepIdx % stepsPerBar === 0;
                  const barNum = activeBounds.section.startBar + Math.floor(stepIdx / stepsPerBar);
                  const stepTick = activeBounds.startTick + stepIdx * stepTicks;
                  const isPlayhead =
                    isPlaying && playTick >= stepTick && playTick < stepTick + stepTicks;
                  return (
                    <div
                      key={stepIdx}
                      className={`grid-cell ${isBarStart ? "bar-start" : ""} ${isPlayhead ? "playhead" : ""}`}
                      style={{ fontSize: 10, color: isBarStart ? "var(--sky)" : "var(--muted)", cursor: "default" }}
                    >
                      {isBarStart ? `B${barNum}` : stepIdx % Math.max(1, Math.round(project.ppq / stepTicks)) === 0 ? "·" : ""}
                    </div>
                  );
                })}
              </div>

              {pitchRows.map((midi) => {
                const inScale = activeLayerRole !== "drums" && activeScaleChromas.has(midi % 12);
                return (
                  <div key={midi} className="roll-row" style={{ gridTemplateColumns: gridColTemplate }}>
                    <div className={`pitch-label ${inScale ? "in-scale" : ""}`}>
                      <span>{rowLabel(midi, activeLayerRole)}</span>
                      {inScale && <span style={{ color: "var(--emerald)", fontSize: 9 }}>●</span>}
                    </div>
                    {Array.from({ length: totalSectionSteps }).map((_, stepIdx) => {
                      const cellStartTick = activeBounds.startTick + stepIdx * stepTicks;
                      const cellEndTick = cellStartTick + stepTicks;
                      const isBarStart = stepIdx % stepsPerBar === 0;
                      const isPlayhead =
                        isPlaying && playTick >= cellStartTick && playTick < cellEndTick;
                      const hit = currentLayer.notes.find(
                        (n) =>
                          n.midi === midi &&
                          n.startTick < cellEndTick &&
                          n.startTick + n.durationTicks > cellStartTick,
                      );
                      const isNoteHead =
                        Boolean(hit) && Math.abs(hit!.startTick - cellStartTick) < stepTicks * 0.5;
                      const an = hit ? activeLayerAnalysisMap.get(hit.id) : undefined;
                      const bg =
                        activeLayerRole === "drums"
                          ? "#f59e0b"
                          : an
                            ? (ROLE_COLORS[an.chordRole] ?? "#38bdf8")
                            : "#38bdf8";
                      const velOpacity = hit ? Math.max(0.45, Math.min(1, hit.velocity / 115)) : 1;
                      return (
                        <div
                          key={stepIdx}
                          className={`grid-cell ${isBarStart ? "bar-start" : ""} ${isPlayhead ? "playhead" : ""}`}
                          style={
                            hit
                              ? {
                                  background: bg,
                                  opacity: isNoteHead ? velOpacity : velOpacity * 0.68,
                                  color: "#041019",
                                  borderRadius: isNoteHead ? "4px 0 0 4px" : "0",
                                  margin: isNoteHead ? "2px 0 2px 1px" : "2px 0",
                                }
                              : undefined
                          }
                          onClick={() => toggleLayerCell(midi, stepIdx)}
                          onMouseEnter={() => an && setHoveredNote(an)}
                        >
                          {isNoteHead ? (an ? `${an.keyScaleDegree}|${an.chordIntervalDegree}` : "●") : ""}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>

            <div className="alert" style={{ marginTop: 10, background: "#0d1526" }}>
              {activeLayerRole === "drums" ? (
                "🥁 打击乐/定音鼓层可随时点击上方 🔊 静音做纯钢琴/弦乐曲；导出至 Ardour 时自动按所选开源鼓组映射键位。"
              ) : hoveredNote ? (
                <>
                  <strong>🎵 {hoveredNote.pitchName}</strong>（当拍和弦 <code>{hoveredNote.activeChordSymbol ?? "-"}</code>）｜
                  调内音级：<code>{hoveredNote.keyScaleDegree}</code> · 弦上度数：<code>{hoveredNote.chordIntervalDegree}</code> ·
                  倾向：<strong>{hoveredNote.gravitation}</strong> — {hoveredNote.explanation}
                </>
              ) : (
                "💡 左侧带绿点 ● 的行属于当前调式安全音，点格子可按所选「音长 & 力度」写入并试听，再次点击已写音符可删除。"
              )}
            </div>
          </div>
        </div>
      )}

      {tab === "bom" && !lock && (
        <div className="panel">
          <div className="alert">
            🌐 当前为**纯网页在线模式**：Tab 1 全部作曲、灵感卡片墙、键盘试弹、下载 MIDI/`.dawproject` 与曲目链接分享均可直接使用；如需本地 Ardour 会话只读监听、FFmpeg 响度质检与多轨 Opus 展厅编译，请在本机克隆仓库运行 <code>pnpm dev</code>。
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
