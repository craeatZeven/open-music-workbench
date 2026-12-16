import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ALL_GENRE_MAP,
  EXTRA_TRACK_PRESETS,
  GENRE_RECIPES,
  MOTION_INSPIRATION_CARDS,
  OmpProjectSchema,
  SPATIAL_MIX_PRESETS,
  THEORY_GLOSSARY,
  addAudioTrackClip,
  addMidiTrackLayer,
  addProjectSection,
  analyzeProjectTheory,
  applyMotionCardToSection,
  applyRecipeToSection,
  applySpatialMixPreset,
  auditArrangementQuality,
  bindLyricsToMelodyNotes,
  buildMotionCardAuditionProject,
  composeSongWithLyricsAndHook,
  computeSectionContentHash,
  createDefaultOmpProject,
  createVoicebankTermsSnapshot,
  decodeProjectFromShareToken,
  developSectionArrangement,
  diagnoseProjectForAgent,
  duplicateMidiTrackLayer,
  encodeProjectToShareToken,
  evaluateBomAndBadges,
  explainProjectMusicTheoryPlain,
  exportProjectToDiffSingerDs,
  exportProjectToMidi,
  exportProjectToOpenUtauUstx,
  exportToDawProject,
  generateMotifInSection,
  getAllSectionTickBounds,
  getModeScaleChromas,
  getPlayableScaleKeyboard,
  learnAndComposeOriginalFromReference,
  planGenreFxChain,
  quickComposeByGenre,
  quickComposeFromIdea,
  regenerateSingleSection,
  reharmonizeSectionForMelody,
  removeAudioTrackClip,
  removeMidiTrackLayer,
  removeProjectSection,
  runAgentDiagnosticAction,
  runMusicAgentPrompt,
  shiftProjectEnergy,
  shiftProjectMood,
  updateAudioTrackClip,
  updateMidiTrackLayer,
  updateProjectSection,
  type AgentDiagnosticActionId,
  type AllGenreId,
  type AnalyzedNote,
  type AssetsLock,
  type AudioTrackClip,
  type BomEvaluationReport,
  type DrumMapTarget,
  type ExtraTrackPreset,
  type GenreWorkspaceMode,
  type HandoffState,
  type LayerRole,
  type LicenseCategory,
  type MotifContour,
  type MotifDensity,
  type MotionInspirationCard,
  type MusicalMode,
  type OmpProject,
  type ReferenceAnalysisReport,
  type ReharmonizeStyle,
  type SectionDevelopmentAction,
  type SpatialMixPresetId,
  type TheoryCopilotExplanation,
  type TheoryGlossaryCard,
  type TrackLayer,
  type TrackSoundPalette,
} from "@omp/core";
import {
  SOUND_PALETTE_META,
  decodeAndRegisterAudioTrackFile,
  getAudioTrackWaveformPeaks,
  hasLoadedAudioTrackBuffer,
  playPreviewNote,
  playProjectWebPreview,
  removeAudioTrackBuffer,
  renderProjectToWavBytes,
  stopWebPreview,
  unlockWebAudio,
  type SoundPalette,
} from "./audio-engine.js";
import { InstrumentHubModal } from "./instruments/InstrumentHubModal.js";
import { OpenAudioSourceWall } from "./instruments/OpenAudioSourceWall.js";
import { ReferenceDeconstructorModal } from "./instruments/ReferenceDeconstructorModal.js";
import { ReaperBridgePanel, type ReaperBusyAction } from "./instruments/ReaperBridgePanel.js";
import { QuickStudio } from "./quick/QuickStudio.js";
import {
  buildBrowserMusicXmlExport,
  buildBrowserRppExport,
  formatReaperStatusBadge,
  formatAudioDuration,
  getReaperStyleLabel,
  inferDefaultGenreId,
  isValidFxChainResponse,
  isValidRenderPreviewResponse,
  pickMusicXmlLayerId,
  type ReaperBridgeStatus,
  type ReaperFxChainResult,
  type ReaperReharmonizeFeedback,
  type ReaperRenderPreviewResult,
} from "./reaper-bridge-helpers.js";
import { SAMPLE_INSTRUMENT_MAP, parseGmInstrumentId } from "./sample-bank.js";
import { getSf2PresetLabel, registerSf2File } from "./sf2-loader.js";
import { getSfzInstrumentLabel } from "./sfz-loader.js";
import {
  isTauriDesktop,
  openDesktopHandoffFolder,
  saveBytesToDesktopHandoff,
  startNativeDawDragBytes,
  startNativeDawDragPrepared,
  utf8StringToBytes,
} from "./desktop-bridge.js";

type ActiveTab = "compose" | "bom" | "qc" | "showcase";
type PlayScope = "full" | "section-loop" | "full-loop";
type StudioMode = "quick" | "expert";
const STUDIO_MODE_STORAGE_KEY = "omp:studio-mode:v1";

interface AgentChatMessage {
  id: string;
  role: "agent" | "user";
  text: string;
}

const LAYER_PITCH_ROWS: Record<LayerRole, number[]> = {
  melody: [84, 83, 81, 80, 79, 78, 77, 76, 75, 74, 73, 72, 71, 69, 67, 65, 64, 62, 60],
  harmony: [76, 74, 72, 71, 69, 68, 67, 65, 64, 62, 60, 59, 57, 55],
  bass: [55, 53, 52, 50, 48, 47, 45, 43, 41, 40, 38, 36, 33],
  drums: [51, 49, 46, 42, 38, 36],
};

const DRUM_ROW_LABELS: Record<number, string> = {
  51: "Ride",
  49: "Crash",
  46: "OpenHH",
  42: "Pulse",
  38: "Snare",
  36: "Timpani",
};

const SOUNDTRACK_LAYER_META: Record<LayerRole, { icon: string; name: string; color: string }> = {
  melody: { icon: "🎼", name: "旋律动机", color: "#10b981" },
  harmony: { icon: "🎹", name: "钢琴织体", color: "#38bdf8" },
  bass: { icon: "🎻", name: "低音大提琴", color: "#a855f7" },
  drums: { icon: "🥁", name: "定音鼓脉冲", color: "#f59e0b" },
};

const GENERAL_LAYER_META: Record<LayerRole, { icon: string; name: string; color: string }> = {
  melody: { icon: "🎤", name: "主旋律", color: "#10b981" },
  harmony: { icon: "🎹", name: "上部和声", color: "#38bdf8" },
  bass: { icon: "🎸", name: "贝斯", color: "#a855f7" },
  drums: { icon: "🥁", name: "鼓组律动", color: "#f59e0b" },
};

const DISPLAY_LAYER_ORDER: LayerRole[] = ["melody", "harmony", "bass", "drums"];

const MODE_LABELS: Record<MusicalMode, string> = {
  major: "明亮大调 (Major)",
  minor: "抒情小调 (Minor)",
  dorian: "奇幻探索 (Dorian)",
  lydian: "星空梦幻 (Lydian)",
  phrygian: "异域暗黑 (Phrygian)",
  mixolydian: "开阔叙事 (Mixolydian)",
  "pentatonic-major": "清新五声 (Major Pent)",
  "pentatonic-minor": "东方古风 (Minor Pent)",
  "harmonic-minor": "戏剧和声小调 (Harmonic Minor)",
  "phrygian-dominant": "异域弗里吉亚 (Phrygian Dom)",
  "miyako-bushi": "日系都节音阶 (Miyako-bushi)",
};

const SECTION_ACCENTS = ["#10b981", "#f59e0b", "#38bdf8", "#a855f7", "#f43f5e", "#fb923c"];
const TONIC_OPTIONS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const BLACK_KEY_CHROMAS = new Set([1, 3, 6, 8, 10]);
const STANDALONE_DRAFT_KEY = "omp:standalone-draft:v1";

const ROLE_NOTE_BG: Record<string, string> = {
  "chord-tone": "linear-gradient(90deg, #10b981, #059669)",
  "available-tension": "linear-gradient(90deg, #38bdf8, #0284c7)",
  "avoid-note": "linear-gradient(90deg, #f59e0b, #d97706)",
  "chromatic-borrowed": "linear-gradient(90deg, #a855f7, #7e22ce)",
};

function rowLabel(midi: number, role: LayerRole): string {
  if (role === "drums") return DRUM_ROW_LABELS[midi] ?? `D${midi}`;
  return `${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

function triggerBrowserDownload(fileName: string, data: Uint8Array | string, mimeType: string) {
  const blobPart: BlobPart =
    typeof data === "string"
      ? data
      : (data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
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

function formatSeconds(sec: number): string {
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const s = (safe % 60).toFixed(1).padStart(4, "0");
  return `${String(m).padStart(2, "0")}:${s}`;
}

export function App() {
  const [studioMode, setStudioMode] = useState<StudioMode>(() => {
    try {
      if (window.location.hash && window.location.hash.includes("omp=")) return "quick";
      const saved = window.localStorage.getItem(STUDIO_MODE_STORAGE_KEY);
      if (saved === "expert" || saved === "quick") return saved;
    } catch {
      // ignore
    }
    return "quick";
  });
  const [sectionLocks, setSectionLocks] = useState<Record<string, string>>({});
  const [autoFixedAvoidCount, setAutoFixedAvoidCount] = useState<number>(0);
  const [lastPlainReason, setLastPlainReason] = useState<string | null>(null);
  const [lastQuickIdea, setLastQuickIdea] = useState<string>("治愈温暖的三段式钢琴探索曲");
  const [lastSkippedLockedNotice, setLastSkippedLockedNotice] = useState<{
    count: number;
    retryAction: () => void;
  } | null>(null);
  const [wavExportProgress, setWavExportProgress] = useState<string | null>(null);

  const [tab, setTab] = useState<ActiveTab>("compose");
  const [workspaceMode, setWorkspaceMode] = useState<GenreWorkspaceMode>("soundtrack");
  const [canvasMode, setCanvasMode] = useState<"roll" | "cards">("roll");
  const [activeLayerId, setActiveLayerId] = useState<string>("layer-melody");
  const [selectedSectionId, setSelectedSectionId] = useState<string>("sec-intro");
  const [drumMapTarget, setDrumMapTarget] = useState<DrumMapTarget>("salamander-drumkit");
  const [soundPalette, setSoundPalette] = useState<SoundPalette>("felt-piano");
  const [reverbMix, setReverbMix] = useState<number>(0.4);
  const [playScope, setPlayScope] = useState<PlayScope>("section-loop");

  // Popovers & Collapsible drawers (progressive disclosure!)
  const [openMenu, setOpenMenu] = useState<
    "export" | "sound" | "section-gear" | "glossary" | "add-track" | null
  >(null);
  const [showKeyboard, setShowKeyboard] = useState<boolean>(false);
  const [instrumentHubOpen, setInstrumentHubOpen] = useState<boolean>(false);
  const [externalSf2BankId, setExternalSf2BankId] = useState<string>();
  const [referenceOpen, setReferenceOpen] = useState(false);
  const [vocalRenderBusy, setVocalRenderBusy] = useState(false);
  const [vocalRenderStatus, setVocalRenderStatus] = useState<{ project: OmpProject; message: string } | null>(null);
  const [audioWaveVersion, setAudioWaveVersion] = useState<number>(0);
  const [dragOverAudio, setDragOverAudio] = useState<boolean>(false);
  const audioFileInputRef = useRef<HTMLInputElement | null>(null);
  const relinkAudioIdRef = useRef<string | null>(null);

  // Fine-grid editing controls
  const [gridSubdivision, setGridSubdivision] = useState<4 | 8 | 16>(8);
  const [noteLenSteps, setNoteLenSteps] = useState<number>(2);
  const [brushVelocity, setBrushVelocity] = useState<number>(92);
  const [motifContour, setMotifContour] = useState<MotifContour>("arch");
  const [motifDensity, setMotifDensity] = useState<MotifDensity>("lyrical");
  const [motifSeed, setMotifSeed] = useState<number>(1);
  const [pressedKey, setPressedKey] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<OmpProject[]>([]);

  // Motion Card audition state
  const [auditioningCardId, setAuditioningCardId] = useState<string | null>(null);
  const [cardExampleIdxMap, setCardExampleIdxMap] = useState<Record<string, number>>({});

  // AI Music Agent Co-Pilot state
  const [agentTab, setAgentTab] = useState<"chat" | "tools">("chat");
  const [agentEngine, setAgentEngine] = useState<"offline" | "agy" | "claude">("offline");
  const [cliProviders, setCliProviders] = useState<
    Array<{ provider: "agy" | "claude"; label: string; installed: boolean; hint: string }>
  >([]);
  const [agentBusy, setAgentBusy] = useState<boolean>(false);
  const [agentInput, setAgentInput] = useState<string>("");
  const [agentSeed, setAgentSeed] = useState<number>(1);
  const [agentMessages, setAgentMessages] = useState<AgentChatMessage[]>([
    {
      id: "welcome",
      role: "agent",
      text: "你好！我是你的 AI 配乐搭档。直接在这里用自然语言告诉我你想做的画面、情绪或修改要求（比如“深夜废弃教堂三段式配乐”“再空灵一点”），我会直接写谱进卷帘，每步都可一键撤销。",
    },
  ]);
  const agentChatEndRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (agentTab === "chat") {
      agentChatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [agentMessages, agentTab]);

  const [activeGlossary, setActiveGlossary] = useState<TheoryGlossaryCard | null>(
    THEORY_GLOSSARY["FourLayerArchitecture"] ?? null,
  );

  // Toast feedback
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const importFileInputRef = useRef<HTMLInputElement | null>(null);

  // Backend / Project state
  const [token, setToken] = useState<string>("");
  const [reaperStatus, setReaperStatus] = useState<ReaperBridgeStatus | null>(null);
  const [reaperChecking, setReaperChecking] = useState<boolean>(false);
  const [reaperBusy, setReaperBusy] = useState<ReaperBusyAction | null>(null);
  const [reaperReharmResult, setReaperReharmResult] = useState<ReaperReharmonizeFeedback | null>(null);
  const [reaperPullFrozenPrompt, setReaperPullFrozenPrompt] = useState<boolean>(false);
  const [reaperFxChainResult, setReaperFxChainResult] = useState<ReaperFxChainResult | null>(null);
  const [reaperRenderPreview, setReaperRenderPreview] = useState<ReaperRenderPreviewResult | null>(null);
  const [reaperProjectEpoch, setReaperProjectEpoch] = useState<number>(0);
  const reaperProjectEpochRef = useRef<number>(0);
  const reaperActionSeqRef = useRef<number>(0);
  const reaperActionOwnerRef = useRef<number | null>(null);
  const reaperActionLockRef = useRef<ReaperBusyAction | null>(null);
  const reaperStatusSeqRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);
  const [ffmpegAvailable, setFfmpegAvailable] = useState<boolean>(false);
  const [ffmpegVersion, setFfmpegVersion] = useState<string>("");
  const [project, setProject] = useState<OmpProject>(() => createDefaultOmpProject());
  const projectRef = useRef<OmpProject>(project);
  projectRef.current = project;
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
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playTick, setPlayTick] = useState<number>(0);
  const [hoveredNote, setHoveredNote] = useState<AnalyzedNote | null>(null);
  const desktopMode = useMemo(() => isTauriDesktop(), []);
  const [preparedWavDragFile, setPreparedWavDragFile] = useState<{
    fileName: string;
    signature: string;
  } | null>(null);

  const [newSampleTitle, setNewSampleTitle] = useState("");
  const [newSampleAuthor, setNewSampleAuthor] = useState("");
  const [newSampleUrl, setNewSampleUrl] = useState("https://freesound.org/");
  const [newSampleCategory, setNewSampleCategory] = useState<LicenseCategory>("Permissive-Attr");
  const [newSampleSpdx, setNewSampleSpdx] = useState("CC-BY-4.0");
  const [vbAllowsCommercial, setVbAllowsCommercial] = useState(false);
  const [vbRequiresAttribution, setVbRequiresAttribution] = useState(true);
  const [vbContentRestrictions, setVbContentRestrictions] = useState("禁止 R-18/暴力血腥/政治敏感题材");
  const [vbAllowsDryStem, setVbAllowsDryStem] = useState(false);
  const [vbProhibitsAiTraining, setVbProhibitsAiTraining] = useState(true);
  const [vbSnapshotText, setVbSnapshotText] = useState("");
  const [lyricsDraft, setLyricsDraft] = useState<string>("月光落入森林");
  const [reharmStyle, setReharmStyle] = useState<ReharmonizeStyle>("cinematic-epic");
  const [activeSpatialPreset, setActiveSpatialPreset] = useState<SpatialMixPresetId | null>(null);
  const [theoryQuestion, setTheoryQuestion] = useState<string>("");
  const [theoryAnswer, setTheoryAnswer] = useState<TheoryCopilotExplanation | null>(null);
  const [libraryQuery, setLibraryQuery] = useState<string>("");
  const [libraryAssets, setLibraryAssets] = useState<Array<Record<string, any>>>([]);
  const [libraryStats, setLibraryStats] = useState<{ totalAssets: number; dbPath?: string } | null>(null);
  const [freesoundReady, setFreesoundReady] = useState<{ configuredForSearch: boolean; configuredForOriginalDownload: boolean } | null>(null);

  function showToast(msg: string) {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 3400);
  }

  const theory = useMemo(() => analyzeProjectTheory(project), [project]);
  const arrangementAudit = useMemo(() => auditArrangementQuality(project), [project]);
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
  const agentDiagnostics = useMemo(
    () => diagnoseProjectForAgent(project, activeBounds.section.id),
    [project, activeBounds],
  );

  const currentLayer: TrackLayer = useMemo(
    () =>
      project.layers.find((l) => l.id === activeLayerId) ??
      project.layers.find((l) => l.role === "melody") ??
      project.layers[0]!,
    [project.layers, activeLayerId],
  );
  const activeLayerRole: LayerRole = currentLayer.role;

  const activeLayerAnalysisMap = useMemo(() => {
    if (activeLayerRole === "drums") return new Map<string, AnalyzedNote>();
    const list = theory.pitchedLayerNotes[activeLayerRole] ?? [];
    return new Map(list.map((n) => [n.noteId, n]));
  }, [theory, activeLayerRole]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (tab !== "compose" || referenceOpen || e.defaultPrevented) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (target?.closest("input, textarea, select, button, summary")) return;
      if (e.key === " ") {
        e.preventDefault();
        if (isPlaying) stopPlayback();
        else startPlayback(playScope);
        return;
      }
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
  }, [tab, referenceOpen, isPlaying, playScope, scaleKeyboard, brushVelocity, soundPalette, reverbMix, project, selectedSectionId]);

  useEffect(() => {
    void (async () => {
      const sharedFromHash = window.location.hash
        ? await decodeProjectFromShareToken(window.location.hash)
        : null;
      if (sharedFromHash) {
        setProject(sharedFromHash);
        if (sharedFromHash.sections[0]?.id) setSelectedSectionId(sharedFromHash.sections[0].id);
      }

      try {
        if (window.location.hostname.endsWith(".github.io") || window.location.protocol === "file:") {
          throw new Error("Standalone mode");
        }
        const sesRes = await fetch("/api/session");
        if (!sesRes.ok) throw new Error("Backend offline");
        const ses = await sesRes.json();
        setToken(ses.sessionToken);
        setFfmpegAvailable(Boolean(ses.ffmpeg?.available));
        setFfmpegVersion(ses.ffmpeg?.versionLine ?? ses.ffmpeg?.installGuide ?? "");

        const [projRes, bomRes, regRes, cliRes] = await Promise.all([
          fetch("/api/project"),
          fetch("/api/bom"),
          fetch("/api/registry"),
          fetch("/api/agent/cli/status").catch(() => null),
        ]);
        if (cliRes && cliRes.ok) {
          const cd = await cliRes.json();
          if (Array.isArray(cd.providers)) setCliProviders(cd.providers);
          if (cd.defaultProvider === "agy" || cd.defaultProvider === "claude") {
            setAgentEngine(cd.defaultProvider);
          }
        }
        if (projRes.ok && !sharedFromHash) {
          const pd = await projRes.json();
          setProject(pd.project);
          setHandoff(pd.handoff);
          if (pd.project.sections?.[0]?.id) setSelectedSectionId(pd.project.sections[0].id);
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
        if (sharedFromHash) showToast(`🎁 已载入分享曲目《${sharedFromHash.title}》`);
      } catch {
        if (!sharedFromHash) {
          try {
            const rawDraft = window.localStorage.getItem(STANDALONE_DRAFT_KEY);
            if (rawDraft) {
              const parsedDraft = OmpProjectSchema.parse(JSON.parse(rawDraft));
              setProject(parsedDraft);
              if (parsedDraft.sections[0]?.id) setSelectedSectionId(parsedDraft.sections[0].id);
            }
          } catch {
            // ignore
          }
        }
        showToast(
          sharedFromHash
            ? `🎁 在线模式 · 已载入分享曲目《${sharedFromHash.title}》`
            : "🌐 纯网页在线模式已就绪（草稿自动存浏览器）",
        );
      }
    })();
    return () => stopWebPreview();
  }, []);

  async function saveProjectToDisk(nextProject: OmpProject, options?: { skipHistory?: boolean }) {
    if (reaperActionLockRef.current === "pull" || reaperActionLockRef.current === "reharmonize") {
      showToast("⏳ REAPER 双向同步进行中，请稍后再编辑或撤销");
      return;
    }
    const previous = projectRef.current;
    if (!options?.skipHistory) {
      setUndoStack((prev) => [...prev.slice(-19), previous]);
    }
    projectRef.current = nextProject;
    setProject(nextProject);
    try {
      window.localStorage.setItem(STANDALONE_DRAFT_KEY, JSON.stringify(nextProject));
    } catch {
      // ignore quota
    }
    if (!token) return;
    try {
      const res = await fetch("/api/project", {
        method: "PUT",
        headers: { "Content-Type": "application/json", "X-OMP-Token": token },
        body: JSON.stringify(nextProject),
      });
      if (!res.ok) {
        showToast(`⚠️ 工程保存到磁盘失败（HTTP ${res.status}）`);
      }
    } catch {
      showToast("⚠️ 无法连接本地服务，改动仅暂存于浏览器草稿");
    }
  }

  function handleUndo() {
    if (undoStack.length === 0 || handoff.compositionFrozen) return;
    if (reaperActionLockRef.current === "pull" || reaperActionLockRef.current === "reharmonize") {
      showToast("⏳ REAPER 双向同步进行中，请稍后再撤销");
      return;
    }
    const prev = undoStack[undoStack.length - 1]!;
    setUndoStack((s) => s.slice(0, -1));
    void saveProjectToDisk(prev, { skipHistory: true });
    showToast("↩️ 已撤销工作台上一步改动");
  }

  function startPlayback(
    mode: PlayScope,
    targetProj = project,
    overridePalette = soundPalette,
    overrideReverb = reverbMix,
    overrideSecId = selectedSectionId,
  ) {
    unlockWebAudio();
    setAuditioningCardId(null);
    const bounds = getAllSectionTickBounds(targetProj);
    const curSecBounds = bounds.find((b) => b.section.id === overrideSecId) ?? bounds[0]!;
    setIsPlaying(true);
    playProjectWebPreview(targetProj, {
      startTick: mode === "section-loop" ? curSecBounds.startTick : 0,
      endTick: mode === "section-loop" ? curSecBounds.endTick : undefined,
      loop: mode !== "full",
      soundPalette: overridePalette,
      reverbMix: overrideReverb,
      onTickUpdate: (t) => setPlayTick(t),
      onEnded: () => setIsPlaying(false),
      onAudioError: (msg) => showToast(`🔇 ${msg}`),
      onSampleLoading: (msg) => {
        if (msg) showToast(`🎻 ${msg}`);
      },
    });
  }

  function stopPlayback() {
    stopWebPreview();
    setIsPlaying(false);
    setAuditioningCardId(null);
    setPlayTick(0);
  }

  function resolvePaletteForCard(card: MotionInspirationCard): SoundPalette {
    if (card.id === "motion-eastern-bamboo") return "eastern-pluck";
    if (card.id === "motion-starlight-scifi") return "scifi-ambient";
    if (card.id === "motion-epic-boss" || card.id === "motion-dungeon-stealth") return "warm-strings";
    if (card.workspaceMode !== "soundtrack") return "retro-chiptune";
    return "felt-piano";
  }

  function auditionMotionCard(card: MotionInspirationCard, explicitExampleIdx?: number) {
    const idx = explicitExampleIdx ?? (cardExampleIdxMap[card.id] ?? 0);
    if (auditioningCardId === card.id && explicitExampleIdx === undefined && isPlaying) {
      stopPlayback();
      return;
    }
    const ex = card.examples[idx % card.examples.length]!;
    const previewProj = buildMotionCardAuditionProject(card.id, idx);
    const pal = resolvePaletteForCard(card);
    setAuditioningCardId(card.id);
    setIsPlaying(true);
    showToast(`🎧 正在试听：${card.icon} ${card.title}（${ex.label}）`);
    playProjectWebPreview(previewProj, {
      loop: true,
      soundPalette: pal,
      reverbMix: card.recommendedReverb,
      onEnded: () => {
        setIsPlaying(false);
        setAuditioningCardId(null);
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
    const pal = resolvePaletteForCard(card);
    const updated = applyMotionCardToSection(project, activeBounds.section.id, card.id, idx);
    setSoundPalette(pal);
    setReverbMix(card.recommendedReverb);
    setMotifContour(ex.contour);
    setMotifDensity(ex.density);
    const melLayer = updated.layers.find((l) => l.role === "melody");
    if (melLayer) setActiveLayerId(melLayer.id);
    setCanvasMode("roll");
    void saveProjectToDisk(updated);
    showToast(`✓ 已用「${card.title}」起手并切回卷帘`);
    startPlayback("section-loop", updated, pal, card.recommendedReverb, activeBounds.section.id);
  }

  // AI Music Agent Execution (Local CLI Antigravity/Claude OR Built-in Offline Engine)
  async function executeAgentPrompt(promptOverride?: string, forceOffline = false) {
    if (handoff.compositionFrozen || agentBusy) return;
    unlockWebAudio();
    const text = (promptOverride ?? agentInput).trim();
    if (!text) return;
    const nextSeed = agentSeed + 1;
    setAgentSeed(nextSeed);
    setAgentInput("");

    const applyActionResult = (
      result: ReturnType<typeof runMusicAgentPrompt>,
      userAlreadyAppended: boolean,
      engineBadge?: string,
    ) => {
      const nextPal = result.recommendedPalette ?? soundPalette;
      const nextRev = result.recommendedReverb ?? reverbMix;
      const nextSec = result.focusSectionId ?? activeBounds.section.id;

      if (result.recommendedPalette) setSoundPalette(result.recommendedPalette);
      if (result.recommendedReverb !== undefined) setReverbMix(result.recommendedReverb);
      if (result.focusSectionId) setSelectedSectionId(result.focusSectionId);
      setCanvasMode("roll");
      void saveProjectToDisk(result.project);

      const replyText = engineBadge ? `[${engineBadge}] ${result.reply}` : result.reply;
      setAgentMessages((prev) => [
        ...prev.slice(-10),
        ...(userAlreadyAppended ? [] : [{ id: `u-${Date.now()}`, role: "user" as const, text }]),
        { id: `a-${Date.now() + 1}`, role: "agent" as const, text: replyText },
      ]);
      showToast(`✨ AI 搭档：${result.appliedSummary}`);
      if (result.autoPlayMode) {
        startPlayback(result.autoPlayMode, result.project, nextPal, nextRev, nextSec);
      }
    };

    const useCli = !forceOffline && Boolean(token) && (agentEngine === "agy" || agentEngine === "claude");
    if (!useCli) {
      const result = runMusicAgentPrompt(project, activeBounds.section.id, text, nextSeed);
      applyActionResult(result, false);
      return;
    }

    // Local Antigravity (`agy`) / Claude CLI mode
    setAgentMessages((prev) => [...prev.slice(-10), { id: `u-${Date.now()}`, role: "user", text }]);
    setAgentBusy(true);
    try {
      const res = await fetch("/api/agent/cli", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-OMP-Token": token,
        },
        body: JSON.stringify({
          prompt: text,
          activeSectionId: activeBounds.section.id,
          provider: agentEngine,
          seed: nextSeed,
          project,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok && data.result) {
        const secs = typeof data.durationMs === "number" ? `${(data.durationMs / 1000).toFixed(1)}s` : "";
        const badge =
          agentEngine === "agy"
            ? `反重力 agy${secs ? ` · ${secs}` : ""}`
            : `Claude CLI${secs ? ` · ${secs}` : ""}`;
        applyActionResult(data.result, true, badge);
      } else {
        const errMsg = data?.message || "本机 CLI 调用失败，可切换「⚡ 离线极速」继续创作。";
        setAgentMessages((prev) => [
          ...prev.slice(-10),
          { id: `err-${Date.now()}`, role: "agent", text: `⚠️ ${errMsg}` },
        ]);
        showToast("⚠️ 本机 CLI 未就绪，请查看对话区提示");
      }
    } catch (err) {
      setAgentMessages((prev) => [
        ...prev.slice(-10),
        {
          id: `err-${Date.now()}`,
          role: "agent",
          text: `⚠️ 无法连接本机 CLI 桥接（${(err as Error).message}），已可切回「⚡ 离线极速」模式。`,
        },
      ]);
    } finally {
      setAgentBusy(false);
    }
  }

  function executeAgentDiagnostic(actionId: AgentDiagnosticActionId) {
    if (handoff.compositionFrozen) return;
    const nextSeed = agentSeed + 1;
    setAgentSeed(nextSeed);
    const res = runAgentDiagnosticAction(project, activeBounds.section.id, actionId, nextSeed);
    const nextSec = res.focusSectionId ?? activeBounds.section.id;
    if (res.focusSectionId) setSelectedSectionId(res.focusSectionId);
    setCanvasMode("roll");
    void saveProjectToDisk(res.project);
    setAgentMessages((prev) => [
      ...prev.slice(-8),
      { id: `a-${Date.now()}`, role: "agent", text: res.reply },
    ]);
    showToast(`✓ ${res.appliedSummary}`);
    if (res.autoPlayMode) {
      startPlayback(res.autoPlayMode, res.project, soundPalette, reverbMix, nextSec);
    }
  }

  const lockedSectionIds = useMemo(() => {
    const activeSet = new Set<string>();
    for (const sec of project.sections) {
      if (sectionLocks[sec.id]) activeSet.add(sec.id);
    }
    return activeSet;
  }, [project.sections, sectionLocks]);

  function switchStudioMode(nextMode: StudioMode) {
    setStudioMode(nextMode);
    setOpenMenu(null);
    if (nextMode === "expert") setTab("compose");
    try {
      window.localStorage.setItem(STUDIO_MODE_STORAGE_KEY, nextMode);
    } catch {
      // ignore
    }
  }

  function markSectionHandEdited(nextProject: OmpProject, sectionId: string) {
    if (studioMode !== "expert") return;
    const hash = computeSectionContentHash(nextProject, sectionId);
    if (!hash) return;
    setSectionLocks((prev) => ({ ...prev, [sectionId]: hash }));
  }

  async function handleExportWav(seamlessLoop: boolean) {
    if (wavExportProgress) return;
    setOpenMenu(null);
    setWavExportProgress(seamlessLoop ? "渲染无缝循环 WAV..." : "渲染立体声 WAV...");
    try {
      const { wavBytes, durationSec, peakDbfs } = await renderProjectToWavBytes(project, {
        soundPalette,
        reverbMix,
        seamlessLoop,
        onProgress: (stage) => setWavExportProgress(stage),
      });
      const safeTitle = (project.title || "open-music")
        .replace(/[\\/:*?"<>|\s]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 36);
      const palLabel = SOUND_PALETTE_META[soundPalette].shortLabel;
      const suffix = seamlessLoop ? "_seamless-loop" : "";
      const fileName = `${safeTitle || "open-music"}_${palLabel}_${Math.round(project.bpm)}bpm${suffix}.wav`;
      triggerBrowserDownload(fileName, wavBytes, "audio/wav");
      showToast(
        `📥 已导出 ${seamlessLoop ? "无缝循环 " : ""}WAV（${durationSec.toFixed(1)}s · 峰值 ${peakDbfs} dBFS）`,
      );
    } catch (err) {
      showToast(`⚠️ WAV 导出失败：${(err as Error).message}`);
    } finally {
      setWavExportProgress(null);
    }
  }

  async function handleQuickGenerateIdea(ideaText: string) {
    if (handoff.compositionFrozen || agentBusy) return;
    unlockWebAudio();
    const trimmed = ideaText.trim();
    if (!trimmed) return;
    setLastQuickIdea(trimmed);
    setLastSkippedLockedNotice(null);
    const nextSeed = agentSeed + 1;
    setAgentSeed(nextSeed);

    const useCli = Boolean(token) && (agentEngine === "agy" || agentEngine === "claude");
    if (useCli) {
      await executeAgentPrompt(trimmed, false);
      setSectionLocks({});
      setLastPlainReason(`已由 ${agentEngine === "agy" ? "反重力 CLI" : "Claude CLI"} 按标准流程生成新曲。`);
      return;
    }

    const res = quickComposeFromIdea(project, trimmed, nextSeed);
    const nextPal = res.recommendedPalette ?? soundPalette;
    const nextRev = res.recommendedReverb ?? reverbMix;
    if (res.recommendedPalette) setSoundPalette(res.recommendedPalette);
    if (res.recommendedReverb !== undefined) setReverbMix(res.recommendedReverb);
    if (res.focusSectionId) setSelectedSectionId(res.focusSectionId);
    setSectionLocks({});
    setAutoFixedAvoidCount(res.autoFixedAvoidCount);
    setLastPlainReason(res.plainReason);
    void saveProjectToDisk(res.project);
    showToast(`✨ 一键成曲完成：${res.appliedSummary}`);
    startPlayback("full", res.project, nextPal, nextRev, res.focusSectionId ?? res.project.sections[0]?.id);
  }

  function handleQuickComposeByGenre(genreId: AllGenreId) {
    if (handoff.compositionFrozen || agentBusy) return;
    unlockWebAudio();
    setLastSkippedLockedNotice(null);
    const nextSeed = agentSeed + 1;
    setAgentSeed(nextSeed);

    const res = quickComposeByGenre(project, genreId, nextSeed);
    const nextPal = res.recommendedPalette ?? soundPalette;
    const nextRev = res.recommendedReverb ?? reverbMix;
    if (res.recommendedPalette) setSoundPalette(res.recommendedPalette);
    if (res.recommendedReverb !== undefined) setReverbMix(res.recommendedReverb);
    if (res.focusSectionId) setSelectedSectionId(res.focusSectionId);
    setSectionLocks({});
    setAutoFixedAvoidCount(res.autoFixedAvoidCount);
    setLastPlainReason(res.plainReason);
    void saveProjectToDisk(res.project);
    showToast(`🎼 全流派行业模板就绪：${res.appliedSummary}`);
    startPlayback(
      "full",
      res.project,
      nextPal,
      nextRev,
      res.focusSectionId ?? res.project.sections[0]?.id,
    );
  }

  function applyQuickSong(nextProject: OmpProject, genreId: AllGenreId, seed: number, summary: string) {
    const genre = ALL_GENRE_MAP[genreId];
    const sectionId = nextProject.sections[0]?.id;
    setAgentSeed(seed);
    setLastSkippedLockedNotice(null);
    setSectionLocks({});
    setAutoFixedAvoidCount(0);
    setLastPlainReason(summary);
    setSoundPalette(genre.defaultPalette);
    setReverbMix(genre.defaultReverb);
    if (sectionId) setSelectedSectionId(sectionId);
    void saveProjectToDisk(nextProject).catch(() => showToast("已保存在浏览器，本机工程同步失败。"));
    setPlayTick(0);
    startPlayback("full", nextProject, genre.defaultPalette, genre.defaultReverb, sectionId);
    showToast(summary);
  }

  function handleQuickAutoSongWithLyrics(prompt: string) {
    if (handoff.compositionFrozen || agentBusy) return;
    unlockWebAudio();
    const seed = agentSeed + 1;
    try {
      const song = composeSongWithLyricsAndHook(project, prompt, seed, { enableVocalGuide: true });
      setLastQuickIdea(prompt);
      applyQuickSong(song.project, song.genre.id, seed, song.summary);
    } catch (err) {
      showToast(`写词导唱失败：${err instanceof Error ? err.message : "无法生成曲目。"}`);
    }
  }

  function handleApplyReferenceOriginal(report: ReferenceAnalysisReport) {
    if (handoff.compositionFrozen || agentBusy) return;
    unlockWebAudio();
    const seed = agentSeed + 1;
    try {
      const song = learnAndComposeOriginalFromReference(project, report, seed);
      setLastQuickIdea("");
      applyQuickSong(song.project, report.closestGenreId, seed, song.appliedSummary);
      setReferenceOpen(false);
    } catch (err) {
      return err instanceof Error ? err.message : "无法从这首参考曲生成新曲。";
    }
  }

  async function handleServerVocalRender(layerId: string) {
    if (!token || vocalRenderBusy) return;
    const vocalLayer = project.layers.find((layer) => layer.id === layerId);
    if (!vocalLayer) return;
    const vocalProject = {
      ...project,
      layers: [vocalLayer, ...project.layers.filter((layer) => layer.id !== layerId)],
    };
    setVocalRenderBusy(true);
    setVocalRenderStatus({ project, message: "正在生成本机导唱文件…" });
    try {
      const response = await fetch("/api/vocals/render", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-OMP-Token": token },
        body: JSON.stringify({ project: vocalProject }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error ?? `HTTP ${response.status}`);
      let syncedProject = project;
      if (!handoff.compositionFrozen && result.project) {
        const parsedSynced = OmpProjectSchema.safeParse(result.project);
        if (parsedSynced.success) {
          syncedProject = parsedSynced.data;
          void saveProjectToDisk(syncedProject);
        }
      }
      const message = result.mode === "rendered"
        ? `导唱已渲染到 ${result.wavPath}，同时保存了 .ustx 与 .ds。`
        : `已写入 exports/vocals/（.ustx 与 .ds）。${result.renderMessage ? " 渲染未完成：" + result.renderMessage : " 可用本机歌声引擎打开。"}`;
      setVocalRenderStatus({ project: syncedProject, message });
    } catch (err) {
      setVocalRenderStatus({
        project,
        message: `本机导唱失败：${err instanceof Error ? err.message : "无法连接服务。"} 可直接下载导唱工程。`,
      });
    } finally {
      setVocalRenderBusy(false);
    }
  }

  async function handleLoadLocalSf2(file: File) {
    const bank = await registerSf2File(file);
    setExternalSf2BankId(bank.id);
    setInstrumentHubOpen(true);
    showToast(`📦 已载入 SF2「${bank.name}」（${bank.presets.length} 个预设）`);
  }

  function handleQuickRerollAll(forceIncludeLocked = false) {
    if (handoff.compositionFrozen || agentBusy) return;
    const nextSeed = agentSeed + 1;
    setAgentSeed(nextSeed);

    if (!forceIncludeLocked && lockedSectionIds.size > 0) {
      // Regenerate every unlocked section while preserving Expert hand-edited sections
      let updated = project;
      let changedCount = 0;
      project.sections.forEach((sec, idx) => {
        if (lockedSectionIds.has(sec.id)) return;
        updated = regenerateSingleSection(updated, sec.id, nextSeed + idx * 5).project;
        changedCount += 1;
      });
      setLastSkippedLockedNotice({
        count: lockedSectionIds.size,
        retryAction: () => handleQuickRerollAll(true),
      });
      if (changedCount === 0) {
        showToast("🔒 所有段落均处于精修保护状态，点提示条可选择重写");
        return;
      }
      setLastPlainReason(`已为你换了一版全新旋律演绎（保留了 ${lockedSectionIds.size} 段你精修过的内容）。`);
      void saveProjectToDisk(updated);
      showToast("🎲 已换一版（精修段已保留）");
      startPlayback("full", updated);
      return;
    }

    setLastSkippedLockedNotice(null);
    const res = quickComposeFromIdea(project, lastQuickIdea, nextSeed);
    const nextPal = res.recommendedPalette ?? soundPalette;
    const nextRev = res.recommendedReverb ?? reverbMix;
    if (res.recommendedPalette) setSoundPalette(res.recommendedPalette);
    if (res.recommendedReverb !== undefined) setReverbMix(res.recommendedReverb);
    if (res.focusSectionId) setSelectedSectionId(res.focusSectionId);
    setSectionLocks({});
    setAutoFixedAvoidCount(res.autoFixedAvoidCount);
    setLastPlainReason(res.plainReason);
    void saveProjectToDisk(res.project);
    showToast("🎲 已重新生成一版完整曲目");
    startPlayback("full", res.project, nextPal, nextRev, res.focusSectionId ?? res.project.sections[0]?.id);
  }

  function handleQuickShiftMood(direction: "brighter" | "darker", forceIncludeLocked = false) {
    if (handoff.compositionFrozen || agentBusy) return;
    const nextSeed = agentSeed + 1;
    setAgentSeed(nextSeed);
    const locksToUse = forceIncludeLocked ? new Set<string>() : lockedSectionIds;
    const outcome = shiftProjectMood(project, direction, locksToUse, nextSeed);
    if (forceIncludeLocked) setSectionLocks({});

    if (outcome.skippedLockedIds.length > 0) {
      setLastSkippedLockedNotice({
        count: outcome.skippedLockedIds.length,
        retryAction: () => handleQuickShiftMood(direction, true),
      });
    } else {
      setLastSkippedLockedNotice(null);
    }

    if (outcome.changedSectionIds.length === 0) {
      showToast("🔒 段落处于精修保护状态，未改写音符");
      return;
    }
    setLastPlainReason(outcome.summary);
    void saveProjectToDisk(outcome.project);
    showToast(`🎨 ${outcome.summary}`);
    startPlayback("full", outcome.project);
  }

  function handleQuickShiftEnergy(direction: "calmer" | "intense", forceIncludeLocked = false) {
    if (handoff.compositionFrozen || agentBusy) return;
    const locksToUse = forceIncludeLocked ? new Set<string>() : lockedSectionIds;
    const outcome = shiftProjectEnergy(project, direction, locksToUse);
    if (forceIncludeLocked) setSectionLocks({});

    if (outcome.skippedLockedIds.length > 0) {
      setLastSkippedLockedNotice({
        count: outcome.skippedLockedIds.length,
        retryAction: () => handleQuickShiftEnergy(direction, true),
      });
    } else {
      setLastSkippedLockedNotice(null);
    }

    const nextRev = outcome.recommendedReverb ?? reverbMix;
    if (outcome.recommendedReverb !== undefined) setReverbMix(outcome.recommendedReverb);
    setLastPlainReason(outcome.summary);
    void saveProjectToDisk(outcome.project);
    showToast(`⚡ ${outcome.summary}`);
    startPlayback("full", outcome.project, soundPalette, nextRev);
  }

  function handleQuickRegenerateSection(sectionId: string) {
    if (handoff.compositionFrozen || agentBusy) return;
    const nextSeed = agentSeed + 1;
    setAgentSeed(nextSeed);
    const { project: updated, sectionName } = regenerateSingleSection(project, sectionId, nextSeed);
    setSectionLocks((prev) => {
      const copy = { ...prev };
      delete copy[sectionId];
      return copy;
    });
    setLastSkippedLockedNotice(null);
    setSelectedSectionId(sectionId);
    setLastPlainReason(`已单独重做「${sectionName}」的主旋律，其他段落原样保留。`);
    void saveProjectToDisk(updated);
    showToast(`🎲 已重做「${sectionName}」`);
    startPlayback("section-loop", updated, soundPalette, reverbMix, sectionId);
  }

  function handleQuickSelectPalette(nextPal: SoundPalette) {
    const nextRev = SOUND_PALETTE_META[nextPal].defaultReverb;
    setSoundPalette(nextPal);
    setReverbMix(nextRev);
    showToast(`🎹 已切换音色：${SOUND_PALETTE_META[nextPal].shortLabel}`);
    startPlayback("section-loop", project, nextPal, nextRev, project.sections[0]?.id);
  }

  function handleQuickPlaySection(sectionId: string) {
    setSelectedSectionId(sectionId);
    startPlayback("section-loop", project, soundPalette, reverbMix, sectionId);
  }

  function handleQuickDevelop(action: SectionDevelopmentAction, label: string) {
    if (handoff.compositionFrozen) return;
    const updated = developSectionArrangement(project, activeBounds.section.id, action);
    markSectionHandEdited(updated, activeBounds.section.id);
    void saveProjectToDisk(updated);
    showToast(`✓ ${label}`);
    startPlayback("section-loop", updated);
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
    markSectionHandEdited(updated, activeBounds.section.id);
    const melLayer = updated.layers.find((l) => l.role === "melody");
    if (melLayer) setActiveLayerId(melLayer.id);
    setCanvasMode("roll");
    void saveProjectToDisk(updated);
    showToast(`🎲 已换一句新旋律动机 (#${nextSeed})`);
    startPlayback("section-loop", updated);
  }

  function handleAddSection() {
    if (handoff.compositionFrozen) return;
    const { project: updated, newSectionId } = addProjectSection(project, {
      name: `新段落 ${project.sections.length + 1}`,
      kind: "Instrumental",
      barCount: 4,
    });
    setSelectedSectionId(newSectionId);
    setCanvasMode("cards"); // Empty section naturally shows Inspiration Cards!
    void saveProjectToDisk(updated);
    showToast("＋ 已新增空白段落，挑一张场景卡片起手吧");
  }

  function handleUpdateActiveSection(
    patch: Partial<{
      name: string;
      keyTonic: string;
      keyMode: MusicalMode;
      timeSignature: [number, 2 | 4 | 8 | 16];
    }>,
  ) {
    if (handoff.compositionFrozen) return;
    const updated = updateProjectSection(project, activeBounds.section.id, patch);
    markSectionHandEdited(updated, activeBounds.section.id);
    void saveProjectToDisk(updated);
  }

  function handleApplyRecipeFromGear(recipeId: string) {
    if (handoff.compositionFrozen) return;
    const updated = applyRecipeToSection(project, activeBounds.section.id, recipeId, {
      applySceneMetadata: true,
    });
    void saveProjectToDisk(updated);
    setOpenMenu(null);
    showToast("✨ 已将场景配方写入当前段落");
  }

  function handleRemoveActiveSection() {
    if (handoff.compositionFrozen || project.sections.length <= 1) return;
    const updated = removeProjectSection(project, activeBounds.section.id);
    setSelectedSectionId(updated.sections[0]!.id);
    setOpenMenu(null);
    void saveProjectToDisk(updated);
    showToast("🗑️ 已删除当前段落");
  }

  function toggleLayerMute(layerIdOrRole: string, e?: React.MouseEvent) {
    e?.stopPropagation();
    const target =
      project.layers.find((l) => l.id === layerIdOrRole) ??
      project.layers.find((l) => l.role === layerIdOrRole);
    if (!target) return;
    const next = updateMidiTrackLayer(project, target.id, { muted: !target.muted });
    void saveProjectToDisk(next);
  }

  function handleAddMidiTrack(preset: ExtraTrackPreset) {
    if (handoff.compositionFrozen) return;
    const { project: updated, newLayerId } = addMidiTrackLayer(project, {
      name: preset.name,
      role: preset.role,
      instrumentPalette: preset.instrumentPalette,
      color: preset.color,
      gain: preset.defaultGain,
      pan: preset.defaultPan,
    });
    setActiveLayerId(newLayerId);
    setOpenMenu(null);
    void saveProjectToDisk(updated);
    showToast(`＋ 已新增音轨「${preset.name}」（共 ${updated.layers.length} 条乐器轨）`);
  }

  function handleDuplicateMidiTrack(layerId: string, e?: React.MouseEvent) {
    e?.stopPropagation();
    if (handoff.compositionFrozen) return;
    const { project: updated, newLayerId } = duplicateMidiTrackLayer(project, layerId);
    setActiveLayerId(newLayerId);
    void saveProjectToDisk(updated);
    showToast(`⧉ 已复制音轨（共 ${updated.layers.length} 条乐器轨）`);
  }

  function handleRemoveMidiTrack(layerId: string, e?: React.MouseEvent) {
    e?.stopPropagation();
    if (handoff.compositionFrozen || project.layers.length <= 1) return;
    const target = project.layers.find((l) => l.id === layerId);
    const updated = removeMidiTrackLayer(project, layerId);
    if (activeLayerId === layerId) {
      setActiveLayerId(updated.layers[0]!.id);
    }
    void saveProjectToDisk(updated);
    showToast(`🗑️ 已删除音轨「${target?.name ?? layerId}」`);
  }

  function handleUpdateMidiTrack(
    layerId: string,
    patch: Partial<
      Pick<
        TrackLayer,
        "name" | "instrumentPalette" | "instrumentId" | "gain" | "pan" | "eq" | "reverbSend" | "muted" | "solo"
      >
    >,
  ) {
    const updated = updateMidiTrackLayer(project, layerId, patch);
    void saveProjectToDisk(updated);
  }

  function handleApplySpatialMix(presetId: SpatialMixPresetId) {
    const applied = applySpatialMixPreset(project, presetId);
    setUndoStack((prev) => [...prev.slice(-14), project]);
    setActiveSpatialPreset(presetId);
    setReverbMix(applied.recommendedReverb);
    void saveProjectToDisk(applied.project);
    showToast(
      `${applied.preset.icon} 已应用「${applied.preset.label}」三维声场（${applied.updatedTrackSummaries.length} 轨 Pan/Gain/HPF/EQ 已就位）`,
    );
  }

  function handleAskTheoryCopilot(customQuestion?: string) {
    const q = (customQuestion ?? theoryQuestion).trim() || "解读当前段落的调式、和弦与流派技法";
    setTheoryQuestion(q);
    const explained = explainProjectMusicTheoryPlain(project, q, activeBounds.section.id);
    setTheoryAnswer(explained);
  }

  async function handleScanAssetLibrary() {
    if (!token) return;
    const res = await fetch("/api/library/scan", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-OMP-Token": token },
      body: JSON.stringify({}),
    });
    if (res.ok) {
      const data = await res.json();
      setLibraryStats(data.stats ?? null);
      await handleSearchAssetLibrary(libraryQuery);
      showToast(`🗂️ SQLite 素材库已索引 ${data.scannedCount ?? 0} 个本地采样文件`);
    }
  }

  async function handleSearchAssetLibrary(qText: string) {
    if (!token) return;
    const qs = new URLSearchParams();
    if (qText.trim()) qs.set("q", qText.trim());
    const [res, fsRes] = await Promise.all([
      fetch(`/api/library/assets?${qs.toString()}`, { headers: { "X-OMP-Token": token } }),
      fetch("/api/library/freesound/status", { headers: { "X-OMP-Token": token } }),
    ]);
    if (res.ok) {
      const data = await res.json();
      setLibraryAssets(data.assets ?? []);
      setLibraryStats(data.stats ?? null);
    }
    if (fsRes.ok) {
      const fsData = await fsRes.json();
      setFreesoundReady({
        configuredForSearch: Boolean(fsData.configuredForSearch),
        configuredForOriginalDownload: Boolean(fsData.configuredForOriginalDownload),
      });
    }
  }

  async function handleImportAudioFiles(fileList: FileList | File[], relinkId?: string | null) {
    const files = Array.from(fileList).filter((f) =>
      f.type.startsWith("audio/") || /\.(wav|mp3|ogg|flac|m4a|aac|webm)$/i.test(f.name),
    );
    if (files.length === 0) {
      showToast("⚠️ 请选择音频文件（支持 WAV / MP3 / OGG / FLAC / M4A）");
      return;
    }

    let nextProject = project;
    for (const file of files) {
      try {
        if (relinkId) {
          const decoded = await decodeAndRegisterAudioTrackFile(relinkId, file);
          nextProject = updateAudioTrackClip(nextProject, relinkId, {});
          setAudioWaveVersion((v) => v + 1);
          showToast(`🔗 已重新关联音频「${file.name}」（${decoded.durationSec.toFixed(1)}s）`);
          break;
        }
        const cleanName = file.name.replace(/\.[^.]+$/, "").slice(0, 28) || "外部音频";
        const tentativeId = `audio-${(nextProject.audioTracks?.length ?? 0) + 1}-${Date.now().toString(36).slice(-4)}`;
        const decoded = await decodeAndRegisterAudioTrackFile(tentativeId, file);
        const isAmbientLike = /雨|rain|wind|风|海|sea|forest|环境|amb|noise|vinyl|黑胶/i.test(file.name);
        const added = addAudioTrackClip(nextProject, {
          id: tentativeId,
          name: cleanName,
          fileName: file.name,
          durationSec: Math.max(0.1, Math.round(decoded.durationSec * 10) / 10),
          startSec: 0,
          gain: isAmbientLike ? 0.55 : 0.9,
          loop: isAmbientLike,
        });
        nextProject = added.project;
        setAudioWaveVersion((v) => v + 1);
        showToast(
          `🎙️ 已导入音频轨「${cleanName}」（${decoded.durationSec.toFixed(1)}s${isAmbientLike ? " · 自动开启循环铺底" : ""}）`,
        );
      } catch (err) {
        showToast(`⚠️ 音频解码失败（${file.name}）：${(err as Error).message}`);
      }
    }
    if (nextProject !== project) {
      void saveProjectToDisk(nextProject);
    }
  }

  function handleUpdateAudioTrack(
    audioTrackId: string,
    patch: Partial<Pick<AudioTrackClip, "name" | "startSec" | "gain" | "pan" | "muted" | "solo" | "loop">>,
  ) {
    const updated = updateAudioTrackClip(project, audioTrackId, patch);
    void saveProjectToDisk(updated);
  }

  function handleRemoveAudioTrack(audioTrackId: string) {
    removeAudioTrackBuffer(audioTrackId);
    const updated = removeAudioTrackClip(project, audioTrackId);
    setAudioWaveVersion((v) => v + 1);
    void saveProjectToDisk(updated);
    showToast("🗑️ 已移除音频轨");
  }

  function triggerAudioFilePicker(relinkId?: string) {
    relinkAudioIdRef.current = relinkId ?? null;
    audioFileInputRef.current?.click();
  }

  function updateChordSymbol(chordId: string, symbol: string) {
    if (handoff.compositionFrozen) return;
    const next: OmpProject = {
      ...project,
      chords: project.chords.map((c) => (c.id === chordId ? { ...c, symbol } : c)),
    };
    markSectionHandEdited(next, activeBounds.section.id);
    void saveProjectToDisk(next);
  }

  const stepTicks = Math.round(project.ppq / (gridSubdivision / 4));
  const stepsPerBar = Math.max(1, Math.round(activeBounds.barTicks / stepTicks));
  const totalSectionSteps = Math.max(1, Math.round(activeBounds.lengthTicks / stepTicks));

  function toggleLayerCell(midi: number, stepIdx: number) {
    if (handoff.compositionFrozen) return;
    const cellStartTick = activeBounds.startTick + stepIdx * stepTicks;
    const cellEndTick = cellStartTick + stepTicks;
    const layer = currentLayer;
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
        soundPalette: layer.instrumentPalette ?? soundPalette,
        reverbMix,
        instrumentId: layer.instrumentId,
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
        l.id === layer.id ? { ...l, notes: updatedNotes } : l,
      ),
    };
    markSectionHandEdited(next, activeBounds.section.id);
    void saveProjectToDisk(next);
  }

  // Share & Export Actions
  async function handleCopyShareLink() {
    const shareToken = await encodeProjectToShareToken(project);
    const url = `${window.location.origin}${window.location.pathname}#omp=${shareToken}`;
    window.history.replaceState(null, "", `#omp=${shareToken}`);
    try {
      await navigator.clipboard.writeText(url);
      showToast("🔗 已复制曲目直链，发给朋友即可直接试听与二创");
    } catch {
      showToast("🔗 分享链接已写入地址栏，复制当前网址即可分享");
    }
  }

  function handleBrowserMidiDownload(includeExpressionCc = false) {
    const { midiBytes } = exportProjectToMidi(project, { drumMapTarget, includeExpressionCc });
    const safeId = (project.id || "open-song").replace(/[^A-Za-z0-9_-]/g, "-");
    const suffix = includeExpressionCc ? `${drumMapTarget}-cc1-cc11` : drumMapTarget;
    triggerBrowserDownload(`${safeId}-${suffix}.mid`, midiBytes, "audio/midi");
    setOpenMenu(null);
    showToast(
      includeExpressionCc
        ? `🎻 已下载管弦表情 MIDI（含 CC1/CC11 呼吸曲线）：${safeId}-${suffix}.mid`
        : `📥 已下载 MIDI：${safeId}-${suffix}.mid`,
    );
  }

  const currentWavSignature = useMemo(() => {
    const layerSig = project.layers
      .map((l) => `${l.id}:${l.muted ? 1 : 0}:${l.instrumentId ?? ""}:${l.notes.length}`)
      .join(",");
    return `${project.id}|${project.title}|${project.bpm}|${soundPalette}|${reverbMix.toFixed(2)}|${layerSig}`;
  }, [project, soundPalette, reverbMix]);

  const preparedWavReady = Boolean(
    preparedWavDragFile && preparedWavDragFile.signature === currentWavSignature,
  );

  function buildSafeProjectStem(): string {
    const clean = (project.title || project.id || "open-music")
      .replace(/[\\/:*?"<>|\s]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 36);
    return clean || "open-music";
  }

  async function handleDesktopDragMidi(includeExpressionCc = false) {
    if (!desktopMode) return;
    try {
      const { midiBytes } = exportProjectToMidi(project, { drumMapTarget, includeExpressionCc });
      const stem = buildSafeProjectStem();
      const suffix = includeExpressionCc ? "_cc1-cc11" : "";
      const fileName = `${stem}_${Math.round(project.bpm)}bpm${suffix}.mid`;
      const res = await startNativeDawDragBytes(fileName, midiBytes);
      if (res.outcome === "dropped") {
        showToast(`🧲 已拖入外部 DAW：${fileName}`);
      }
    } catch (err) {
      showToast(`⚠️ 原生拖出 MIDI 失败：${(err as Error).message}`);
    }
  }

  async function handleDesktopDragUstx() {
    if (!desktopMode) return;
    try {
      const targetLayer =
        project.layers.find((l) => l.id === activeLayerId && l.role === "melody") ??
        project.layers.find((l) => l.role === "melody");
      const { ustxText } = exportProjectToOpenUtauUstx(project, { layerId: targetLayer?.id });
      const fileName = `${buildSafeProjectStem()}.ustx`;
      const res = await startNativeDawDragBytes(fileName, utf8StringToBytes(ustxText));
      if (res.outcome === "dropped") {
        showToast(`🧲 已拖入 OpenUTAU：${fileName}`);
      }
    } catch (err) {
      showToast(`⚠️ 原生拖出 .ustx 失败：${(err as Error).message}`);
    }
  }

  async function handleDesktopDragDs() {
    if (!desktopMode) return;
    try {
      const targetLayer =
        project.layers.find((l) => l.id === activeLayerId && l.role === "melody") ??
        project.layers.find((l) => l.role === "melody");
      const { dsJson } = exportProjectToDiffSingerDs(project, { layerId: targetLayer?.id });
      const fileName = `${buildSafeProjectStem()}.ds`;
      const res = await startNativeDawDragBytes(fileName, utf8StringToBytes(dsJson));
      if (res.outcome === "dropped") {
        showToast(`🧲 已拖入 DiffSinger：${fileName}`);
      }
    } catch (err) {
      showToast(`⚠️ 原生拖出 .ds 失败：${(err as Error).message}`);
    }
  }

  async function handleDesktopPrepareWav(seamlessLoop = false) {
    if (!desktopMode || wavExportProgress) return;
    setWavExportProgress(seamlessLoop ? "准备无缝循环 WAV 拖出包..." : "准备 WAV 拖出包...");
    try {
      const { wavBytes, durationSec } = await renderProjectToWavBytes(project, {
        soundPalette,
        reverbMix,
        seamlessLoop,
        onProgress: (stage) => setWavExportProgress(stage),
      });
      const palLabel = SOUND_PALETTE_META[soundPalette].shortLabel;
      const suffix = seamlessLoop ? "_loop" : "";
      const fileName = `${buildSafeProjectStem()}_${palLabel}_${Math.round(project.bpm)}bpm${suffix}.wav`;
      await saveBytesToDesktopHandoff(fileName, wavBytes);
      setPreparedWavDragFile({ fileName, signature: currentWavSignature });
      showToast(`✅ WAV 已就绪（${durationSec.toFixed(1)}s），现在可直接按住拖进 DAW！`);
    } catch (err) {
      showToast(`⚠️ 准备 WAV 失败：${(err as Error).message}`);
    } finally {
      setWavExportProgress(null);
    }
  }

  async function handleDesktopDragPreparedWav() {
    if (!desktopMode || !preparedWavReady || !preparedWavDragFile) return;
    try {
      const res = await startNativeDawDragPrepared(preparedWavDragFile.fileName);
      if (res.outcome === "dropped") {
        showToast(`🧲 已拖入外部 DAW：${preparedWavDragFile.fileName}`);
      }
    } catch (err) {
      showToast(`⚠️ 原生拖出 WAV 失败：${(err as Error).message}`);
    }
  }

  async function handleDesktopOpenHandoffDir() {
    if (!desktopMode) return;
    try {
      const dir = await openDesktopHandoffFolder();
      showToast(`📂 已打开 DAW 交接目录：${dir}`);
    } catch (err) {
      showToast(`⚠️ 打开目录失败：${(err as Error).message}`);
    }
  }

  function handleLockedMelodyReharmonize() {
    if (handoff.compositionFrozen) return;
    const res = reharmonizeSectionForMelody(project, activeBounds.section.id, reharmStyle);
    setUndoStack((prev) => [...prev.slice(-14), project]);
    markSectionHandEdited(res.project, activeBounds.section.id);
    void saveProjectToDisk(res.project);
    showToast(
      `🎼 已锁定 ${res.preservedMelodyCount} 个主旋律音符，重配和声：${res.chordsSummary.join(" → ")}`,
    );
  }

  function handleBrowserDawProjectDownload() {
    const { dawProjectBytes } = exportToDawProject(project, { drumMapTarget });
    const safeId = (project.id || "open-song").replace(/[^A-Za-z0-9_-]/g, "-");
    triggerBrowserDownload(`${safeId}.dawproject`, dawProjectBytes, "application/octet-stream");
    setOpenMenu(null);
    showToast(`📥 已下载 ${safeId}.dawproject`);
  }

  // ==================== Phase 7A: REAPER 双 DAW 交接 ====================
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  function resetReaperContextForProjectSwap() {
    reaperProjectEpochRef.current += 1;
    setReaperProjectEpoch(reaperProjectEpochRef.current);
    setReaperFxChainResult(null);
    setReaperRenderPreview(null);
    setReaperReharmResult(null);
    setReaperPullFrozenPrompt(false);
  }

  function beginReaperAction(action: ReaperBusyAction): { owner: number; epoch: number } | null {
    if (reaperActionLockRef.current !== null) return null;
    const owner = ++reaperActionSeqRef.current;
    reaperActionOwnerRef.current = owner;
    reaperActionLockRef.current = action;
    setReaperBusy(action);
    return { owner, epoch: reaperProjectEpochRef.current };
  }

  function endReaperAction(owner: number) {
    if (reaperActionOwnerRef.current !== owner) return;
    reaperActionOwnerRef.current = null;
    reaperActionLockRef.current = null;
    if (mountedRef.current) setReaperBusy(null);
  }

  function pushUndoSnapshot(snapshot: OmpProject = projectRef.current) {
    setUndoStack((prev) => [...prev.slice(-19), snapshot]);
  }

  /** 把后端已落盘的工程（拉回 / 重配结果）同步到界面，不再回写后端。 */
  function applyServerProjectLocally(nextProject: OmpProject, nextHandoff?: HandoffState) {
    projectRef.current = nextProject;
    setProject(nextProject);
    if (nextHandoff) setHandoff(nextHandoff);
    try {
      window.localStorage.setItem(STANDALONE_DRAFT_KEY, JSON.stringify(nextProject));
    } catch {
      // ignore quota
    }
  }

  async function reaperPost(path: string, body: Record<string, unknown>) {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-OMP-Token": token },
      body: JSON.stringify(body),
    });
    let data: Record<string, any> = {};
    try {
      data = ((await res.json()) as Record<string, any> | null) ?? {};
    } catch {
      data = {};
    }
    return { res, data };
  }

  function reportReaperFailure(data: Record<string, any>, actionLabel: string) {
    if (data.error === "REAPER_OFFLINE") {
      setReaperStatus((prev) => (prev ? { ...prev, connected: false } : prev));
      showToast(`📴 REAPER 未连接：${actionLabel}未执行。可先用「导出 .rpp」手动打开。`);
      return;
    }
    if (data.error === "COMPOSITION_FROZEN") {
      showToast(`🧊 作曲区已冻结：${data.message || "请先解冻后再执行操作"}`);
      return;
    }
    if (data.error === "REAPER_RENDER_BUSY") {
      showToast("⏳ REAPER 正在渲染另一份音频，请稍候完成后再试");
      return;
    }
    if (data.error === "REAPER_CONFLICT") {
      showToast(
        data.reaperModified
          ? "⚠️ 同步期间检测到冲突：REAPER 伴奏可能已写入，本地曲目未改动，请在 REAPER 中核对或按 Ctrl+Z 撤销。"
          : `⚠️ 同步中途检测到 REAPER 工程发生变化，已中止且未改动本地曲目：${data.message || ""}`,
      );
      return;
    }
    showToast(`⚠️ ${actionLabel}失败：${data.message || data.error || "未知错误"}`);
  }

  async function refreshReaperStatus(options?: { silent?: boolean }) {
    if (!token) return;
    const seq = ++reaperStatusSeqRef.current;
    const silent = Boolean(options?.silent);
    if (!silent) setReaperChecking(true);
    try {
      const res = await fetch("/api/daw/reaper/status", { headers: { "X-OMP-Token": token } });
      if (!mountedRef.current || seq !== reaperStatusSeqRef.current) return;
      if (res.ok) {
        setReaperStatus((await res.json()) as ReaperBridgeStatus);
      } else {
        setReaperStatus((prev) => (prev ? { ...prev, connected: false } : prev));
      }
    } catch {
      if (!mountedRef.current || seq !== reaperStatusSeqRef.current) return;
      setReaperStatus((prev) => (prev ? { ...prev, connected: false } : prev));
    } finally {
      if (!silent && mountedRef.current && seq === reaperStatusSeqRef.current) setReaperChecking(false);
    }
  }

  async function handleReaperTransport(action: "play" | "stop" | "goto_bar") {
    if (!token) return;
    const ticket = beginReaperAction("transport");
    if (!ticket) return;
    try {
      const body = action === "goto_bar" ? { action, bar: 1 } : { action };
      const { res, data } = await reaperPost("/api/daw/reaper/transport", body);
      if (!mountedRef.current) return;
      if (res.ok) {
        showToast(
          action === "play" ? "▶ REAPER 开始播放" : action === "stop" ? "⏹ REAPER 已停止" : "⏮ REAPER 已回到第 1 小节",
        );
        void refreshReaperStatus({ silent: true });
      } else {
        reportReaperFailure(data, "走带控制");
      }
    } catch (err) {
      if (mountedRef.current) showToast(`⚠️ 走带控制失败：${(err as Error).message}`);
    } finally {
      endReaperAction(ticket.owner);
    }
  }

  async function handleReaperPush(mode: "append" | "overwrite") {
    if (!token) return;
    const ticket = beginReaperAction("push");
    if (!ticket) return;
    try {
      // 把前端当前最新曲目一并带上，未保存的微调也会立即进入 REAPER。
      const { res, data } = await reaperPost("/api/daw/reaper/push", { mode, project: projectRef.current });
      if (!mountedRef.current || ticket.epoch !== reaperProjectEpochRef.current) return;
      if (res.ok) {
        const appliedMode = data.mode as "initial" | "append" | "overwrite" | undefined;
        showToast(
          appliedMode === "initial"
            ? "⚡ 已初始化空 REAPER 工程（已写入速度、曲式标记与分轨）"
            : appliedMode === "overwrite"
              ? "⚡ 已覆盖推入 REAPER（匹配轨道与速度已更新，REAPER 内可 Ctrl+Z 撤销）"
              : "⚡ 已安全追加到 REAPER（原有轨道与 BPM 未改动）",
        );
        void refreshReaperStatus({ silent: true });
      } else {
        reportReaperFailure(data, "推入");
      }
    } catch (err) {
      if (mountedRef.current && ticket.epoch === reaperProjectEpochRef.current) {
        showToast(`⚠️ 推入 REAPER 失败：${(err as Error).message}`);
      }
    } finally {
      endReaperAction(ticket.owner);
    }
  }

  async function handleReaperPull(unfreeze: boolean) {
    if (!token) return;
    const ticket = beginReaperAction("pull");
    if (!ticket) return;
    try {
      const { res, data } = await reaperPost(
        "/api/daw/reaper/pull",
        unfreeze ? { applyToProject: true, unfreeze: true } : { applyToProject: true },
      );
      if (!mountedRef.current || ticket.epoch !== reaperProjectEpochRef.current) return;
      if (res.status === 409 && data.error === "COMPOSITION_FROZEN") {
        // 绝不静默覆盖：交给面板内联确认条，由用户明确点「解冻并拉回精修」。
        setReaperPullFrozenPrompt(true);
        showToast("🧊 当前作曲区已冻结，请在面板里确认是否解冻后拉回");
        return;
      }
      if (!res.ok) {
        reportReaperFailure(data, "从 REAPER 拉回");
        return;
      }
      setReaperPullFrozenPrompt(false);
      if (data.applied && data.project) {
        pushUndoSnapshot(projectRef.current);
        applyServerProjectLocally(data.project as OmpProject, data.handoff as HandoffState | undefined);
        resetReaperContextForProjectSwap();
        const summary = (data.summary ?? {}) as Record<string, any>;
        showToast(
          `📥 已拉回《${summary.title ?? (data.project as OmpProject).title}》：${summary.trackCount ?? "?"} 轨 · ${summary.noteCount ?? "?"} 音符 · ${summary.lyricCount ?? 0} 句歌词（工作台工程可 ↩️ 撤销）`,
        );
      } else {
        showToast("ℹ️ 已读取 REAPER 内容，但未应用到当前曲目");
      }
    } catch (err) {
      if (mountedRef.current && ticket.epoch === reaperProjectEpochRef.current) {
        showToast(`⚠️ 从 REAPER 拉回失败：${(err as Error).message}`);
      }
    } finally {
      endReaperAction(ticket.owner);
    }
  }

  async function handleReaperReharmonize(style: ReharmonizeStyle, sectionIds?: string[]) {
    if (!token) return;
    const ticket = beginReaperAction("reharmonize");
    if (!ticket) return;
    const partialCount = sectionIds?.length ?? 0;
    try {
      const { res, data } = await reaperPost("/api/daw/reaper/reharmonize", {
        style,
        applyToProject: true,
        ...(sectionIds && sectionIds.length > 0 ? { sectionIds } : {}),
      });
      if (!mountedRef.current || ticket.epoch !== reaperProjectEpochRef.current) return;
      if (!res.ok) {
        reportReaperFailure(data, "锁旋律重配和声");
        return;
      }
      const appliedToProject = Boolean(data.appliedToProject);
      if (appliedToProject && data.project) {
        pushUndoSnapshot(projectRef.current);
        applyServerProjectLocally(data.project as OmpProject);
      }
      const resultStyle = (data.style ?? style) as ReharmonizeStyle;
      setReaperReharmResult({
        style: resultStyle,
        styleLabel: getReaperStyleLabel(resultStyle),
        sectionIds: Array.isArray(data.sectionIds) ? (data.sectionIds as string[]) : [],
        avoidBefore: Number(data.avoidBefore ?? 0),
        avoidAfter: Number(data.avoidAfter ?? 0),
        chordsSummary: Array.isArray(data.chordsSummary) ? (data.chordsSummary as string[]) : [],
        melodyPreserved: true,
        skippedUntagged: Array.isArray(data.skippedUntagged) ? (data.skippedUntagged as string[]) : [],
        appliedToProject,
        applyReason: typeof data.applyReason === "string" ? data.applyReason : undefined,
      });
      showToast(
        appliedToProject
          ? `✨ 已按「${getReaperStyleLabel(resultStyle)}」重配${partialCount > 0 ? `选中 ${partialCount} 段` : "和声"}并回推 REAPER，旋律与歌词未改（工作台可 ↩️ 撤销，REAPER 内可 Ctrl+Z）`
          : `✨ 已回推 REAPER；本地曲目保持原样`,
      );
      void refreshReaperStatus({ silent: true });
    } catch (err) {
      if (mountedRef.current && ticket.epoch === reaperProjectEpochRef.current) {
        showToast(`⚠️ 锁旋律重配和声失败：${(err as Error).message}`);
      }
    } finally {
      endReaperAction(ticket.owner);
    }
  }

  async function handleReaperApplyFxChain(genre: AllGenreId, includeReverbBus: boolean) {
    const ticket = beginReaperAction("apply-fx");
    if (!ticket) return;
    try {
      // 纯浏览器或 REAPER 离线时按钮语义是「预览」：只在本地算配方，绝不发起可能改动 REAPER 的请求。
      if (!token || reaperStatus?.connected !== true) {
        setReaperFxChainResult({ destination: "offline-plan", plan: planGenreFxChain(genre) });
        showToast(`🎹 已生成「${ALL_GENRE_MAP[genre].shortLabel}」开源音色配方（未改动 REAPER）`);
        return;
      }
      const { res, data } = await reaperPost("/api/daw/reaper/apply-fx-chain", { genre, includeReverbBus });
      if (!mountedRef.current || ticket.epoch !== reaperProjectEpochRef.current) return;
      if (!res.ok) {
        reportReaperFailure(data, "挂载音色链");
        void refreshReaperStatus({ silent: true });
        return;
      }
      if (!isValidFxChainResponse(data)) {
        showToast("⚠️ 挂载音色链返回数据格式异常，请稍后重试");
        void refreshReaperStatus({ silent: true });
        return;
      }
      const result: ReaperFxChainResult = {
        destination: data.destination === "reaper" ? "reaper" : "offline-plan",
        plan: data.plan as ReaperFxChainResult["plan"],
        applied: data.applied as ReaperFxChainResult["applied"],
      };
      setReaperFxChainResult(result);
      if (result.destination === "reaper") {
        const appliedCount = result.applied?.appliedTracks?.length ?? 0;
        const skippedCount = result.applied?.skippedUntagged?.length ?? 0;
        showToast(
          appliedCount > 0
            ? `🎹 已为 ${appliedCount} 条轨道挂载「${ALL_GENRE_MAP[genre].shortLabel}」音色链${skippedCount > 0 ? `，跳过 ${skippedCount} 条未标记用户轨` : ""}（REAPER 内可 Ctrl+Z）`
            : "ℹ️ 没有轨道被挂载：请先把曲目「推入 REAPER」，或检查这些轨道是否已有音色链",
        );
      } else {
        setReaperStatus((prev) => (prev ? { ...prev, connected: false } : prev));
        showToast("📴 REAPER 已断开：本次只生成了音色配方，未挂载任何插件");
      }
      void refreshReaperStatus({ silent: true });
    } catch (err) {
      if (mountedRef.current && ticket.epoch === reaperProjectEpochRef.current) {
        showToast(`⚠️ 挂载音色链失败：${(err as Error).message}`);
        void refreshReaperStatus({ silent: true });
      }
    } finally {
      endReaperAction(ticket.owner);
    }
  }

  async function handleReaperRenderPreview(options: {
    bounds: "project" | "time_selection";
    sampleRate: 44100 | 48000;
  }) {
    if (!token) return;
    const ticket = beginReaperAction("render-preview");
    if (!ticket) return;
    try {
      const { res, data } = await reaperPost("/api/daw/reaper/render-preview", { ...options });
      if (!mountedRef.current || ticket.epoch !== reaperProjectEpochRef.current) return;
      if (!res.ok || !data.ok) {
        reportReaperFailure(data, "渲染 REAPER 成品");
        return;
      }
      if (!isValidRenderPreviewResponse(data)) {
        showToast("⚠️ 渲染结果数据不完整，请重试");
        return;
      }
      const preview = data as unknown as ReaperRenderPreviewResult;
      setReaperRenderPreview(preview);
      const lufs = preview.qc.integratedLufs;
      const loudness =
        typeof lufs === "number" && Number.isFinite(lufs)
          ? `${lufs.toFixed(1)} LUFS`
          : preview.qc.ffmpegUsed
            ? "未测得响度"
            : "未检测到 FFmpeg，仅测峰值";
      showToast(`🎧 成品已渲染：${formatAudioDuration(preview.wavInfo.durationSeconds)} · ${loudness}`);
    } catch (err) {
      if (mountedRef.current && ticket.epoch === reaperProjectEpochRef.current) {
        showToast(`⚠️ 渲染 REAPER 成品失败：${(err as Error).message}`);
      }
    } finally {
      endReaperAction(ticket.owner);
    }
  }

  function downloadReaperRpp() {
    try {
      const out = buildBrowserRppExport(projectRef.current);
      triggerBrowserDownload(out.fileName, out.bytes, "application/octet-stream");
      setOpenMenu(null);
      showToast(`🎛️ 已下载 ${out.fileName}（${out.trackCount} 轨 · ${out.noteCount} 音符 · ${out.markerCount} 个段落标记）`);
    } catch (err) {
      showToast(`⚠️ 导出 REAPER 工程失败：${(err as Error).message}`);
    }
  }

  function downloadMusicXml() {
    try {
      const out = buildBrowserMusicXmlExport(projectRef.current, activeLayerId);
      triggerBrowserDownload(out.fileName, out.bytes, "application/vnd.recordare.musicxml+xml");
      setOpenMenu(null);
      showToast(`🎼 已下载 ${out.fileName}（${out.noteCount} 音符 · ${out.lyricCount} 句歌词 · ${out.measureCount} 小节）`);
    } catch (err) {
      showToast(`⚠️ 导出乐谱失败：${(err as Error).message}`);
    }
  }

  async function handleReaperExportRpp(target: "disk" | "download") {
    if (target === "download" || !token) {
      downloadReaperRpp();
      return;
    }
    const ticket = beginReaperAction("export-rpp");
    if (!ticket) return;
    try {
      const { res, data } = await reaperPost("/api/handoff/reaper-rpp", {
        includeExpressionCc: true,
        project: projectRef.current,
      });
      if (!mountedRef.current || ticket.epoch !== reaperProjectEpochRef.current) return;
      if (res.ok) {
        showToast(`🎛️ 已落盘 ${data.rppRelativePath}（${data.trackCount} 轨 · ${data.noteCount} 音符）`);
      } else {
        showToast(`⚠️ 落盘 REAPER 工程失败：${data.message || data.error || "未知错误"}`);
      }
    } catch (err) {
      if (mountedRef.current && ticket.epoch === reaperProjectEpochRef.current) {
        showToast(`⚠️ 落盘 REAPER 工程失败：${(err as Error).message}`);
      }
    } finally {
      endReaperAction(ticket.owner);
    }
  }

  async function handleReaperExportMusicXml(target: "disk" | "download") {
    if (target === "download" || !token) {
      downloadMusicXml();
      return;
    }
    const currentProject = projectRef.current;
    const layerId = buildSafeMusicXmlLayerId(currentProject);
    if (!layerId) {
      showToast("⚠️ 当前工程没有可导出乐谱的音高轨，请先添加旋律或和声轨");
      return;
    }
    const ticket = beginReaperAction("export-musicxml");
    if (!ticket) return;
    try {
      const { res, data } = await reaperPost("/api/handoff/musicxml", {
        layerId,
        project: currentProject,
      });
      if (!mountedRef.current || ticket.epoch !== reaperProjectEpochRef.current) return;
      if (res.ok) {
        showToast(`🎼 已落盘 ${data.musicXmlRelativePath}（${data.noteCount} 音符 · ${data.lyricCount} 句歌词）`);
      } else {
        showToast(`⚠️ 落盘乐谱失败：${data.message || data.error || "未知错误"}`);
      }
    } catch (err) {
      if (mountedRef.current && ticket.epoch === reaperProjectEpochRef.current) {
        showToast(`⚠️ 落盘乐谱失败：${(err as Error).message}`);
      }
    } finally {
      endReaperAction(ticket.owner);
    }
  }

  /** 当前激活轨若是音高轨则优先，否则按「带歌词旋律 → 旋律 → 其他音高轨」自动选。 */
  function buildSafeMusicXmlLayerId(targetProject: OmpProject = projectRef.current): string | null {
    const active = targetProject.layers.find((l) => l.id === activeLayerId);
    return active && active.role !== "drums" ? active.id : pickMusicXmlLayerId(targetProject);
  }

  function extractBasename(filePath: string | undefined, fallback: string): string {
    if (!filePath) return fallback;
    const parts = filePath.split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] ?? fallback;
  }

  async function handleDesktopDragRpp() {
    if (!desktopMode) return;
    try {
      const out = buildBrowserRppExport(projectRef.current);
      const res = await startNativeDawDragBytes(out.fileName, out.bytes);
      if (res.outcome === "dropped") {
        showToast(`🧲 已拖出 ${extractBasename(res.filePath, out.fileName)}`);
      }
    } catch (err) {
      showToast(`⚠️ 原生拖出 .rpp 失败：${(err as Error).message}`);
    }
  }

  async function handleDesktopDragMusicXml() {
    if (!desktopMode) return;
    try {
      const out = buildBrowserMusicXmlExport(projectRef.current, activeLayerId);
      const res = await startNativeDawDragBytes(out.fileName, out.bytes);
      if (res.outcome === "dropped") {
        showToast(`🧲 已拖出 ${extractBasename(res.filePath, out.fileName)}`);
      }
    } catch (err) {
      showToast(`⚠️ 原生拖出 .musicxml 失败：${(err as Error).message}`);
    }
  }

  function openReaperStage() {
    setOpenMenu(null);
    const alreadyInStage2 = studioMode === "expert" && tab === "bom";
    switchStudioMode("expert");
    setTab("bom");
    if (alreadyInStage2) {
      void refreshReaperStatus();
    }
  }

  // token 就绪后检测一次；之后仅在进入 Stage 2 时刷新，不做后台轮询。
  useEffect(() => {
    if (!token) return;
    void refreshReaperStatus({ silent: true });
  }, [token]);

  useEffect(() => {
    if (!token || studioMode !== "expert" || tab !== "bom") return;
    void refreshReaperStatus({ silent: true });
  }, [tab, studioMode]);

  function handleBindLyricsToSection() {
    if (handoff.compositionFrozen) return;
    const trimmed = lyricsDraft.trim();
    if (!trimmed) {
      showToast("⚠️ 请先输入要绑定的中/日/拼音歌词");
      return;
    }
    const targetLayer =
      project.layers.find((l) => l.id === activeLayerId && l.role === "melody") ??
      project.layers.find((l) => l.role === "melody");
    let result = bindLyricsToMelodyNotes(project, trimmed, {
      sectionId: activeBounds.section.id,
      layerId: targetLayer?.id,
    });
    if (result.boundCount === 0) {
      result = bindLyricsToMelodyNotes(project, trimmed, {
        layerId: targetLayer?.id,
      });
    }
    if (result.boundCount === 0) {
      showToast("⚠️ 当前主旋律轨暂无音符可绑定歌词");
      return;
    }
    setUndoStack((prev) => [...prev.slice(-14), project]);
    markSectionHandEdited(result.project, activeBounds.section.id);
    void saveProjectToDisk(result.project);
    const preview = result.bindings
      .slice(0, 4)
      .map((b) => `${b.lyric}[${b.phoneme}]`)
      .join(" ");
    showToast(`🎤 已绑定 ${result.boundCount} 个音符歌词（UUID 保持不变）：${preview}`);
  }

  function handleBrowserUstxDownload(layerId?: string) {
    const targetLayer =
      project.layers.find((l) => l.id === layerId && l.role === "melody") ??
      project.layers.find((l) => l.id === activeLayerId && l.role === "melody") ??
      project.layers.find((l) => l.role === "melody");
    const { ustxText, noteCount } = exportProjectToOpenUtauUstx(project, {
      layerId: targetLayer?.id,
    });
    const safeId = (project.id || "open-song").replace(/[^A-Za-z0-9_-]/g, "-");
    triggerBrowserDownload(`${safeId}.ustx`, ustxText, "text/yaml;charset=utf-8");
    setOpenMenu(null);
    showToast(`🎤 已导出 OpenUTAU 工程 ${safeId}.ustx（${noteCount} 个音符）`);
  }

  function handleBrowserDsDownload(layerId?: string) {
    const targetLayer =
      project.layers.find((l) => l.id === layerId && l.role === "melody") ??
      project.layers.find((l) => l.id === activeLayerId && l.role === "melody") ??
      project.layers.find((l) => l.role === "melody");
    const { dsJson, noteCount } = exportProjectToDiffSingerDs(project, {
      layerId: targetLayer?.id,
    });
    const safeId = (project.id || "open-song").replace(/[^A-Za-z0-9_-]/g, "-");
    triggerBrowserDownload(`${safeId}.ds`, dsJson, "application/json;charset=utf-8");
    setOpenMenu(null);
    showToast(`🎤 已导出 DiffSinger 序列 ${safeId}.ds（${noteCount} 个音符 + G2P 音素）`);
  }

  function handleExportOmpJson() {
    const safeId = (project.id || "open-song").replace(/[^A-Za-z0-9_-]/g, "-");
    triggerBrowserDownload(
      `${safeId}.omp.json`,
      JSON.stringify(project, null, 2),
      "application/json;charset=utf-8",
    );
    setOpenMenu(null);
    showToast(`💾 已导出工程 ${safeId}.omp.json`);
  }

  async function handleImportOmpJson(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const imported = OmpProjectSchema.parse(JSON.parse(await file.text()));
      if (imported.sections[0]?.id) setSelectedSectionId(imported.sections[0].id);
      resetReaperContextForProjectSwap();
      await saveProjectToDisk(imported);
      setOpenMenu(null);
      showToast(`📂 已导入曲目《${imported.title}》`);
    } catch (err) {
      showToast(`⚠️ 导入失败：${(err as Error).message}`);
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
    resetReaperContextForProjectSwap();
    void saveProjectToDisk(fresh);
    setOpenMenu(null);
    showToast("🔄 已重置为初始示例工程");
  }

  // Local Server DAW/BOM/QC/Showcase Endpoints (Stages 2, 3, 4)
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
      setOpenMenu(null);
      showToast(`📤 已落盘 ${data.midiRelativePath}`);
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
    setOpenMenu(null);
    showToast(
      res.ok
        ? `🎛️ 已生成 Ardour 8 种子会话：${data.sessionRelativePath}`
        : `⚠️ 防覆盖保护：${data.message || data.error}`,
    );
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
      setOpenMenu(null);
      showToast(`📦 已落盘 ${data.dawProjectRelativePath}`);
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
      setOpenMenu(null);
      showToast("🌿 已解冻新作曲分支");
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
      showToast(`🔍 Ardour 只读扫描：${data.status}（插件 ${data.discoveredPluginCount ?? 0} 个）`);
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
      showToast(`🔧 已相对化 ${data.rewrittenCount ?? 0} 处路径`);
      await collectArdourReadOnly();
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
      showToast("🛡️ 版权锁文件与 BOM 报告已更新");
    }
  }

  function addDeclarativeAsset() {
    if (!lock || !newSampleTitle.trim()) return;
    const id = `asset-${Date.now().toString(36)}`;
    const isVoicebank = newSampleCategory === "Voicebank-Custom";
    const vbBundle = isVoicebank
      ? createVoicebankTermsSnapshot({
          voicebankName: newSampleTitle.trim(),
          engine: "OpenUTAU",
          termsUrl: newSampleUrl.trim() || undefined,
          allowsCommercial: vbAllowsCommercial,
          requiresAttribution: vbRequiresAttribution,
          contentRestrictions: vbContentRestrictions
            .split(/[，,;；\n]/)
            .map((s) => s.trim())
            .filter(Boolean),
          allowsDryStem: vbAllowsDryStem,
          prohibitsAiTraining: vbProhibitsAiTraining,
          snapshotText:
            vbSnapshotText.trim() ||
            `商用:${vbAllowsCommercial ? "允许" : "禁止/未明示"}；署名:${vbRequiresAttribution ? "必须" : "免署名"}；干声公开:${vbAllowsDryStem ? "明示允许" : "未明示(默认保护)"}；AI训练:${vbProhibitsAiTraining ? "禁止" : "允许"}`,
        })
      : undefined;

    const nextStems = isVoicebank
      ? [
          ...lock.stems,
          {
            id: `stem-vocal-${id}`,
            fileName: `vocal-${id}.wav`,
            layerRole: "vocal" as const,
            sourceAssetIds: [id],
            sourcePluginIds: [],
            publishAsOpenStem: vbAllowsDryStem,
            chosenLicense: vbAllowsDryStem ? "CC-BY-4.0" : undefined,
          },
        ]
      : lock.stems.map((s, idx) =>
          idx === 0 ? { ...s, sourceAssetIds: [...s.sourceAssetIds, id] } : s,
        );

    const nextLock: AssetsLock = {
      ...lock,
      assets: [
        ...lock.assets,
        {
          id,
          relativePath: isVoicebank ? `assets/voicebanks/${id}.wav` : `assets/samples/${id}.wav`,
          title: newSampleTitle.trim(),
          author: newSampleAuthor.trim() || "Community Creator",
          sourceUrl: newSampleUrl.trim() || "https://freesound.org/",
          spdx: isVoicebank ? "LicenseRef-Voicebank-Custom" : newSampleSpdx,
          category: newSampleCategory,
          fileSha256: "declared-external-snapshot-sha256",
          modified: !isVoicebank,
          modificationNote: isVoicebank ? undefined : "节拍裁剪与电平匹配",
          containsIdentifiableVocal: isVoicebank,
          voicebankTerms: vbBundle?.terms,
          licenseSnapshotAt: new Date().toISOString(),
          licenseSnapshotText: vbBundle?.snapshotMarkdown,
        },
      ],
      stems: nextStems,
    };
    setNewSampleTitle("");
    setVbSnapshotText("");
    void saveLockToDisk(nextLock);
  }

  async function runAudioQc() {
    if (!token) return;
    showToast("⏳ 正在执行母带响度与分轨互相关体检...");
    const res = await fetch("/api/qc/run", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-OMP-Token": token },
      body: JSON.stringify({ targetProfile: "bgm-dynamic (-16 LUFS)" }),
    });
    if (res.ok) {
      const data = await res.json();
      setQcReport(data.qcReport);
      showToast(data.qcReport.passed ? "✅ 母带与分轨体检全部通过" : "⚠️ 体检发现阻断项");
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
      showToast(
        data.reproduciblePassed
          ? `🥇 反相抵消通过（${data.residualRmsDb} dBFS）`
          : `⚠️ 反相抵消残差偏高（${data.residualRmsDb} dBFS）`,
      );
    }
  }

  async function buildStaticShowcase() {
    if (!token) return;
    showToast("⏳ 正在编译多轨 Opus 展厅与下载包...");
    const res = await fetch("/api/showcase/build", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-OMP-Token": token },
      body: JSON.stringify({ storageBaseUrl: storageBaseUrl.trim() || undefined }),
    });
    if (res.ok) {
      const data = await res.json();
      setShowcaseUrl(data.showcaseUrl);
      setAlbumUrl(data.albumUrl ?? "/showcase/album.html");
      showToast(`🎉 展厅编译成功 · ${data.opennessBadge} (${data.opusStemCount ?? 0} 轨 Opus)`);
    }
  }

  const pitchRows = LAYER_PITCH_ROWS[activeLayerRole];
  const activeSectionChords = theory.chords.filter(
    (c) => c.startTick >= activeBounds.startTick && c.startTick < activeBounds.endTick,
  );
  const layerMeta = workspaceMode === "soundtrack" ? SOUNDTRACK_LAYER_META : GENERAL_LAYER_META;
  const gridColTemplate = `74px repeat(${totalSectionSteps}, minmax(${gridSubdivision === 16 ? 18 : gridSubdivision === 8 ? 22 : 40}px, 1fr))`;
  const collapsedLayers = project.layers.filter((l) => l.id !== currentLayer.id);
  const audioTracks = project.audioTracks ?? [];
  const reaperBadge = formatReaperStatusBadge(reaperStatus, Boolean(token));
  const reaperPanel = (
    <ReaperBridgePanel
      projectEpoch={reaperProjectEpoch}
      hasBackend={Boolean(token)}
      status={reaperStatus}
      checking={reaperChecking}
      busy={reaperBusy}
      frozenPrompt={reaperPullFrozenPrompt}
      reharmResult={reaperReharmResult}
      sections={project.sections}
      defaultGenreId={inferDefaultGenreId(project)}
      fxChainResult={reaperFxChainResult}
      renderPreview={reaperRenderPreview}
      nextRevision={handoff.latestRevision + 1}
      onRefreshStatus={() => void refreshReaperStatus()}
      onTransport={(action) => void handleReaperTransport(action)}
      onPush={(mode) => void handleReaperPush(mode)}
      onPull={(unfreeze) => void handleReaperPull(unfreeze)}
      onDismissFrozenPrompt={() => setReaperPullFrozenPrompt(false)}
      onReharmonize={(style, sectionIds) => void handleReaperReharmonize(style, sectionIds)}
      onDismissReharmResult={() => setReaperReharmResult(null)}
      onApplyFxChain={(genre, includeReverbBus) => void handleReaperApplyFxChain(genre, includeReverbBus)}
      onDismissFxChainResult={() => setReaperFxChainResult(null)}
      onRenderPreview={(options) => void handleReaperRenderPreview(options)}
      onDismissRenderPreview={() => setReaperRenderPreview(null)}
      onExportRpp={(target) => void handleReaperExportRpp(target)}
      onExportMusicXml={(target) => void handleReaperExportMusicXml(target)}
    />
  );
  void audioWaveVersion;
  const liveSeconds = (playTick / project.ppq) * (60 / project.bpm);
  const playheadPctInSection =
    isPlaying && playTick >= activeBounds.startTick && playTick <= activeBounds.endTick
      ? ((playTick - activeBounds.startTick) / Math.max(1, activeBounds.lengthTicks)) * 100
      : null;

  return (
    <div className="studio-shell" onClick={() => openMenu && setOpenMenu(null)}>
      {/* Top Dual-Mode Header: Quick Studio ↔ Expert 4-Stage Workbench */}
      <header className="stage-bar">
        <div className="brand-wrap">
          <i className="brand-dot" />
          <span className="brand-title">Open Music Studio</span>
          <div className="mode-switch" title="在一键成曲与专业精修之间无缝切换，共享同一份乐谱与撤销栈">
            <button
              className={`mode-switch-btn ${studioMode === "quick" ? "active" : ""}`}
              onClick={() => switchStudioMode("quick")}
            >
              ✨ 一键成曲
            </button>
            <button
              className={`mode-switch-btn ${studioMode === "expert" ? "active" : ""}`}
              onClick={() => switchStudioMode("expert")}
            >
              🎚️ 专业精修
            </button>
          </div>
          {studioMode === "expert" && (
            <input
              className="song-title-input"
              value={project.title}
              disabled={handoff.compositionFrozen}
              onChange={(e) => void saveProjectToDisk({ ...project, title: e.target.value })}
              title="点击修改曲目名称"
            />
          )}
        </div>

        {studioMode === "expert" && (
          <nav className="stage-pills">
            <button
              className={`stage-btn ${tab === "compose" ? "active" : ""}`}
              onClick={() => setTab("compose")}
            >
              <i className="stage-num">1</i> 灵感与作曲
            </button>
            <button
              className={`stage-btn ${tab === "bom" ? "active" : ""}`}
              onClick={() => setTab("bom")}
            >
              <i className="stage-num">2</i> 真音色与版权
            </button>
            <button
              className={`stage-btn ${tab === "qc" ? "active" : ""}`}
              onClick={() => setTab("qc")}
            >
              <i className="stage-num">3</i> 母带体检
            </button>
            <button
              className={`stage-btn ${tab === "showcase" ? "active" : ""}`}
              onClick={() => setTab("showcase")}
            >
              <i className="stage-num">4</i> 作品展厅
            </button>
          </nav>
        )}

        <div className="row" onClick={(e) => e.stopPropagation()}>
          {desktopMode && (
            <div
              className="desktop-drag-pill"
              draggable
              title="按住直接拖拽到 Ardour / Reaper / FL Studio / Cubase / Ableton 音轨，或拖到桌面"
              onDragStart={(e) => {
                e.preventDefault();
                void handleDesktopDragMidi(false);
              }}
            >
              🧲 拖 MIDI 进 DAW
            </div>
          )}
          {token && studioMode === "expert" && (
            <button
              className={`reaper-pill ${reaperBadge.tone}`}
              title={`${reaperBadge.detail}\n点击前往「2 真音色与版权」双 DAW 交接区`}
              onClick={openReaperStage}
            >
              {reaperBadge.tone === "online" ? "🟢" : "⚪"} REAPER
            </button>
          )}
          <div className="pop-anchor">
            <button
              className="btn"
              onClick={() => setOpenMenu((m) => (m === "export" ? null : "export"))}
            >
              工程文件 ▾
            </button>
            {openMenu === "export" && (
              <div className="popover">
                {desktopMode && (
                  <div className="pop-section desktop-handoff-box">
                    <span className="pop-title">🧲 桌面版原生拖入 DAW（按住直接拖到音轨）</span>
                    <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
                      <div
                        className="desktop-drag-chip"
                        draggable
                        onDragStart={(e) => {
                          e.preventDefault();
                          void handleDesktopDragMidi(false);
                        }}
                      >
                        🧲 拖出标准 MIDI (.mid)
                      </div>
                      <div
                        className="desktop-drag-chip"
                        draggable
                        onDragStart={(e) => {
                          e.preventDefault();
                          void handleDesktopDragMidi(true);
                        }}
                      >
                        🎻 拖出管弦表情 (.mid)
                      </div>
                      <div
                        className="desktop-drag-chip"
                        draggable
                        onDragStart={(e) => {
                          e.preventDefault();
                          void handleDesktopDragUstx();
                        }}
                      >
                        🎤 拖出 OpenUTAU (.ustx)
                      </div>
                      <div
                        className="desktop-drag-chip"
                        draggable
                        onDragStart={(e) => {
                          e.preventDefault();
                          void handleDesktopDragDs();
                        }}
                      >
                        🎙️ 拖出 DiffSinger (.ds)
                      </div>
                      <div
                        className="desktop-drag-chip"
                        draggable
                        onDragStart={(e) => {
                          e.preventDefault();
                          void handleDesktopDragRpp();
                        }}
                      >
                        🎛️ 拖出 REAPER (.rpp)
                      </div>
                      <div
                        className="desktop-drag-chip"
                        draggable
                        onDragStart={(e) => {
                          e.preventDefault();
                          void handleDesktopDragMusicXml();
                        }}
                      >
                        🎼 拖出乐谱 (.musicxml)
                      </div>
                    </div>
                    <div className="row" style={{ gap: 6, marginTop: 4 }}>
                      {preparedWavReady ? (
                        <div
                          className="desktop-drag-chip ready"
                          draggable
                          style={{ flex: 1, justifyContent: "center" }}
                          onDragStart={(e) => {
                            e.preventDefault();
                            void handleDesktopDragPreparedWav();
                          }}
                        >
                          🧲 按住拖出 WAV 到 DAW
                        </div>
                      ) : (
                        <button
                          className="btn"
                          style={{ flex: 1 }}
                          disabled={Boolean(wavExportProgress)}
                          onClick={() => void handleDesktopPrepareWav(false)}
                        >
                          {wavExportProgress ? `⏳ ${wavExportProgress}` : "🎵 准备 WAV 拖出包"}
                        </button>
                      )}
                      <button
                        className="btn"
                        title="在资源管理器中打开本地 DAW 交接目录"
                        onClick={() => void handleDesktopOpenHandoffDir()}
                      >
                        📂 交接目录
                      </button>
                    </div>
                  </div>
                )}
                <div className="pop-section">
                  <span className="pop-title">直接导出立体声音频（48kHz 防削波）</span>
                  <button
                    className="btn btn-primary"
                    disabled={Boolean(wavExportProgress)}
                    onClick={() => void handleExportWav(false)}
                  >
                    {wavExportProgress ? `⏳ ${wavExportProgress}` : "📥 导出无损音频 (.wav)"}
                  </button>
                  <button
                    className="btn"
                    disabled={Boolean(wavExportProgress)}
                    onClick={() => void handleExportWav(true)}
                  >
                    🔁 导出无缝循环版 (.wav)
                  </button>
                </div>
                <div className="pop-section">
                  <span className="pop-title">导出乐谱与跨软件工程</span>
                  <button className="btn" onClick={() => handleBrowserMidiDownload(false)}>
                    📥 导出标准 MIDI (.mid)
                  </button>
                  <button className="btn" onClick={() => handleBrowserMidiDownload(true)}>
                    🎻 导出管弦表情 MIDI (含 CC1/CC11)
                  </button>
                  <button className="btn" onClick={handleBrowserDawProjectDownload}>
                    📥 导出通用工程 (.dawproject)
                  </button>
                  <button className="btn" onClick={downloadReaperRpp}>
                    🎛️ 导出 REAPER 工程 (.rpp)
                  </button>
                  <button className="btn" onClick={downloadMusicXml}>
                    🎼 导出带歌词乐谱 (.musicxml)
                  </button>
                </div>
                <div className="pop-section">
                  <span className="pop-title">虚拟歌手与歌词导出 (OpenUTAU / DiffSinger)</span>
                  <input
                    className="input"
                    type="text"
                    value={lyricsDraft}
                    disabled={handoff.compositionFrozen}
                    placeholder="输入中/日/拼音歌词（- 表示连音）"
                    onChange={(e) => setLyricsDraft(e.target.value)}
                  />
                  <button
                    className="btn"
                    disabled={handoff.compositionFrozen}
                    onClick={handleBindLyricsToSection}
                  >
                    🎤 绑定歌词到当前段旋律（UUID 对齐 + G2P）
                  </button>
                  <div className="row">
                    <button className="btn" style={{ flex: 1 }} onClick={() => handleBrowserUstxDownload()}>
                      📥 OpenUTAU (.ustx)
                    </button>
                    <button className="btn" style={{ flex: 1 }} onClick={() => handleBrowserDsDownload()}>
                      📥 DiffSinger (.ds)
                    </button>
                  </div>
                </div>
                <div className="pop-section">
                  <span className="pop-title">本工作台工程备份</span>
                  <div className="row">
                    <button className="btn" style={{ flex: 1 }} onClick={handleExportOmpJson}>
                      💾 另存为 .omp.json
                    </button>
                    <button
                      className="btn"
                      style={{ flex: 1 }}
                      disabled={handoff.compositionFrozen}
                      onClick={() => importFileInputRef.current?.click()}
                    >
                      📂 导入工程
                    </button>
                  </div>
                  <button className="btn" disabled={handoff.compositionFrozen} onClick={handleResetDemoDraft}>
                    🔄 重置为初始示例
                  </button>
                </div>
                <div className="pop-section">
                  <span className="pop-title">需要换真乐器音源？</span>
                  <button
                    className="btn"
                    style={{ justifyContent: "center" }}
                    onClick={() => {
                      setOpenMenu(null);
                      switchStudioMode("expert");
                      setTab("bom");
                    }}
                  >
                    前往「2 真音色与版权」联动 Ardour ↗
                  </button>
                </div>
              </div>
            )}
          </div>

          <input
            ref={importFileInputRef}
            type="file"
            accept=".json,.omp.json"
            style={{ display: "none" }}
            onChange={(e) => void handleImportOmpJson(e)}
          />
          <input
            ref={audioFileInputRef}
            type="file"
            accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a"
            multiple
            style={{ display: "none" }}
            onChange={(e) => {
              const files = e.target.files;
              if (files && files.length > 0) {
                void handleImportAudioFiles(files, relinkAudioIdRef.current);
              }
              relinkAudioIdRef.current = null;
              e.target.value = "";
            }}
          />

          <button className="btn btn-gold" onClick={() => void handleCopyShareLink()}>
            🔗 分享曲目
          </button>
        </div>
      </header>

      {/* ==================== QUICK MODE: ONE-CLICK STUDIO ==================== */}
      {studioMode === "quick" && (
        <QuickStudio
          project={project}
          soundPalette={soundPalette}
          reverbMix={reverbMix}
          isPlaying={isPlaying}
          playTick={playTick}
          undoCount={undoStack.length}
          compositionFrozen={handoff.compositionFrozen}
          lockedSectionIds={lockedSectionIds}
          autoFixedAvoidCount={autoFixedAvoidCount}
          lastPlainReason={lastPlainReason}
          lastSkippedLockedNotice={lastSkippedLockedNotice}
          hasBackendToken={Boolean(token)}
          agentEngine={agentEngine}
          cliProviders={cliProviders}
          agentBusy={agentBusy}
          wavExportProgress={wavExportProgress}
          onChangeAgentEngine={(eng) => setAgentEngine(eng)}
          onRenameTitle={(title) => void saveProjectToDisk({ ...project, title })}
          onGenerateIdea={(idea) => void handleQuickGenerateIdea(idea)}
          onAutoSongWithLyrics={handleQuickAutoSongWithLyrics}
          onOpenReference={() => setReferenceOpen(true)}
          onExportVocals={(format, layerId) => {
            if (format === "ustx") handleBrowserUstxDownload(layerId);
            else handleBrowserDsDownload(layerId);
          }}
          onServerVocalRender={(layerId) => void handleServerVocalRender(layerId)}
          vocalRenderBusy={vocalRenderBusy}
          vocalRenderStatus={vocalRenderStatus?.project === project ? vocalRenderStatus.message : null}
          onComposeGenre={(genreId) => handleQuickComposeByGenre(genreId)}
          onRerollAll={(force) => handleQuickRerollAll(force)}
          onShiftMood={(dir, force) => handleQuickShiftMood(dir, force)}
          onShiftEnergy={(dir, force) => handleQuickShiftEnergy(dir, force)}
          onRegenerateSection={(secId) => handleQuickRegenerateSection(secId)}
          onUnlockSection={(secId) => {
            setSectionLocks((prev) => {
              const copy = { ...prev };
              delete copy[secId];
              return copy;
            });
            showToast("🔓 已解除该段精修保护");
          }}
          onTogglePlayFull={() => {
            if (isPlaying) stopPlayback();
            else startPlayback("full");
          }}
          onPlaySection={(secId) => handleQuickPlaySection(secId)}
          onSelectPalette={(pal) => handleQuickSelectPalette(pal)}
          onToggleLayerMute={(layerIdOrRole) => toggleLayerMute(layerIdOrRole)}
          onToggleAudioMute={(audioId) => {
            const clip = audioTracks.find((a) => a.id === audioId);
            if (clip) handleUpdateAudioTrack(audioId, { muted: !clip.muted });
          }}
          onRemoveAudioTrack={(audioId) => handleRemoveAudioTrack(audioId)}
          onImportAudioClick={() => triggerAudioFilePicker()}
          onOpenInstrumentHub={() => setInstrumentHubOpen(true)}
          onUndo={handleUndo}
          onExportWav={(loop) => void handleExportWav(loop)}
          onCopyShareLink={() => void handleCopyShareLink()}
          isDesktopMode={desktopMode}
          preparedWavReady={preparedWavReady}
          onDesktopDragMidi={() => void handleDesktopDragMidi(false)}
          onDesktopPrepareWav={() => void handleDesktopPrepareWav(false)}
          onDesktopDragPreparedWav={() => void handleDesktopDragPreparedWav()}
          onDesktopOpenHandoffDir={() => void handleDesktopOpenHandoffDir()}
          reaperConnected={Boolean(token) && reaperStatus?.connected === true}
          reaperBusy={reaperBusy !== null}
          onExportReaperRpp={() => void handleReaperExportRpp("download")}
          onExportMusicXml={() => void handleReaperExportMusicXml("download")}
          onPushReaper={() => void handleReaperPush("append")}
          onRefreshReaper={() => void refreshReaperStatus({ silent: true })}
          onOpenExpertMode={(focusSecId) => {
            if (focusSecId) setSelectedSectionId(focusSecId);
            switchStudioMode("expert");
          }}
        />
      )}

      {/* ==================== STAGE 1: COMPOSE STUDIO + AI AGENT ==================== */}
      {studioMode === "expert" && tab === "compose" && (
        <div className="studio-frame">
          {/* Hardware Transport Bar */}
          <div className="transport-strip" onClick={(e) => e.stopPropagation()}>
            <div className="row">
              {!isPlaying ? (
                <button className="btn btn-play" onClick={() => startPlayback(playScope)}>
                  ▶ 试听
                </button>
              ) : (
                <button className="btn btn-stop" onClick={stopPlayback}>
                  ⏹ 停止
                </button>
              )}

              <div className="seg" title="选择试听范围">
                <button
                  className={playScope === "full" ? "active" : ""}
                  onClick={() => setPlayScope("full")}
                >
                  全曲
                </button>
                <button
                  className={playScope === "section-loop" ? "active" : ""}
                  onClick={() => setPlayScope("section-loop")}
                >
                  本段循环
                </button>
                <button
                  className={playScope === "full-loop" ? "active" : ""}
                  onClick={() => setPlayScope("full-loop")}
                >
                  BGM 无缝循环
                </button>
              </div>

              <div className="led-readout">
                <span>
                  <input
                    className="led-bpm-input"
                    type="number"
                    value={project.bpm}
                    disabled={handoff.compositionFrozen}
                    onChange={(e) =>
                      void saveProjectToDisk({ ...project, bpm: Number(e.target.value) || 96 })
                    }
                  />
                  BPM
                </span>
                <span className="led-sep">|</span>
                <span>
                  {activeBounds.section.keyTonic} {activeBounds.section.keyMode.toUpperCase()}
                </span>
                <span className="led-sep">|</span>
                <span>
                  {activeBounds.section.timeSignature[0]}/{activeBounds.section.timeSignature[1]}
                </span>
                <span className="led-sep">|</span>
                <span>{formatSeconds(liveSeconds)}</span>
              </div>

              <button
                className="btn"
                disabled={undoStack.length === 0 || handoff.compositionFrozen}
                onClick={handleUndo}
                title="撤销上一步作曲或 AI 修改"
              >
                ↩ 撤销 {undoStack.length > 0 ? `(${undoStack.length})` : ""}
              </button>
            </div>

            <div className="row">
              <button
                className={`btn ${canvasMode === "cards" ? "btn-active" : ""}`}
                onClick={() => setCanvasMode((m) => (m === "cards" ? "roll" : "cards"))}
              >
                {canvasMode === "cards"
                  ? "🎹 返回卷帘编辑"
                  : `💡 灵感卡片库 (${filteredMotionCards.length})`}
              </button>

              <div className="pop-anchor">
                <button
                  className="btn"
                  onClick={() => setOpenMenu((m) => (m === "sound" ? null : "sound"))}
                >
                  {SOUND_PALETTE_META[soundPalette].icon}{" "}
                  {SOUND_PALETTE_META[soundPalette].shortLabel} · 混响 {Math.round(reverbMix * 100)}% ▾
                </button>
                {openMenu === "sound" && (
                  <div className="popover">
                    <div className="pop-section">
                      <span className="pop-title">真实开源采样音源（FluidR3_GM · CC-BY-3.0，离线自动兜底）</span>
                      {(Object.keys(SOUND_PALETTE_META) as SoundPalette[]).map((pKey) => {
                        const info = SOUND_PALETTE_META[pKey];
                        return (
                          <button
                            key={pKey}
                            className={`btn ${soundPalette === pKey ? "btn-active" : ""}`}
                            style={{ justifyContent: "space-between" }}
                            onClick={() => {
                              setSoundPalette(pKey);
                              setReverbMix(info.defaultReverb);
                              playPreviewNote(69, "melody", 0.55, {
                                soundPalette: pKey,
                                reverbMix: info.defaultReverb,
                              });
                            }}
                          >
                            <span>
                              {info.icon} {info.label}
                            </span>
                            {soundPalette === pKey && <span style={{ color: "var(--gold)" }}>●</span>}
                          </button>
                        );
                      })}
                    </div>
                    <div className="pop-section">
                      <span className="pop-title">大厅空间混响：{Math.round(reverbMix * 100)}%</span>
                      <input
                        type="range"
                        min={0}
                        max={70}
                        value={Math.round(reverbMix * 100)}
                        onChange={(e) => setReverbMix(Number(e.target.value) / 100)}
                      />
                    </div>
                    <div className="pop-section">
                      <span className="pop-title">创作流派卡片筛选</span>
                      <div className="seg" style={{ width: "100%" }}>
                        {(
                          [
                            { id: "soundtrack", lbl: "配乐" },
                            { id: "pop-acg", lbl: "流行" },
                            { id: "electronic-lofi", lbl: "电子" },
                            { id: "all", lbl: "全部" },
                          ] as const
                        ).map((g) => (
                          <button
                            key={g.id}
                            style={{ flex: 1 }}
                            className={workspaceMode === g.id ? "active" : ""}
                            onClick={() => setWorkspaceMode(g.id)}
                          >
                            {g.lbl}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Studio Main Split: Left Canvas + Right AI Agent */}
          <div className="studio-split">
            <div className="canvas-pane">
              {/* Section Timeline Strip */}
              <div className="timeline-bar" onClick={(e) => e.stopPropagation()}>
                {sectionBoundsList.map((b, idx) => {
                  const isActive = b.section.id === activeBounds.section.id;
                  const accent = SECTION_ACCENTS[idx % SECTION_ACCENTS.length]!;
                  return (
                    <div key={b.section.id} className="pop-anchor">
                      <div
                        className={`sec-block ${isActive ? "active" : ""}`}
                        onClick={() => setSelectedSectionId(b.section.id)}
                      >
                        <span className="sec-accent" style={{ background: accent }} />
                        <span>{b.section.name}</span>
                        <span style={{ fontSize: 10.5, opacity: 0.7 }}>{b.section.barCount}小节</span>
                        {isActive && (
                          <button
                            className="gear-btn"
                            title="段落调式、拍号与配方设置"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenMenu((m) => (m === "section-gear" ? null : "section-gear"));
                            }}
                          >
                            ⚙
                          </button>
                        )}
                      </div>

                      {isActive && openMenu === "section-gear" && (
                        <div className="popover popover-left" style={{ minWidth: 290 }}>
                          <div className="pop-section">
                            <span className="pop-title">段落名称与乐理参数</span>
                            <input
                              className="input"
                              value={activeBounds.section.name}
                              disabled={handoff.compositionFrozen}
                              onChange={(e) => handleUpdateActiveSection({ name: e.target.value })}
                            />
                            <div className="row">
                              <select
                                className="select"
                                style={{ flex: 1 }}
                                value={activeBounds.section.keyTonic}
                                disabled={handoff.compositionFrozen}
                                onChange={(e) =>
                                  handleUpdateActiveSection({ keyTonic: e.target.value })
                                }
                              >
                                {TONIC_OPTIONS.map((t) => (
                                  <option key={t} value={t}>
                                    主音：{t}
                                  </option>
                                ))}
                              </select>
                              <select
                                className="select"
                                style={{ flex: 1 }}
                                value={`${activeBounds.section.timeSignature[0]}/${activeBounds.section.timeSignature[1]}`}
                                disabled={handoff.compositionFrozen}
                                onChange={(e) => {
                                  const [n, d] = e.target.value.split("/").map(Number);
                                  handleUpdateActiveSection({
                                    timeSignature: [
                                      n || 4,
                                      d === 2 || d === 4 || d === 8 || d === 16 ? d : 4,
                                    ],
                                  });
                                }}
                              >
                                <option value="4/4">4/4 通用拍</option>
                                <option value="3/4">3/4 华尔兹</option>
                                <option value="6/8">6/8 史诗拍</option>
                              </select>
                            </div>
                            <select
                              className="select"
                              value={activeBounds.section.keyMode}
                              disabled={handoff.compositionFrozen}
                              onChange={(e) =>
                                handleUpdateActiveSection({
                                  keyMode: e.target.value as MusicalMode,
                                })
                              }
                            >
                              {(Object.keys(MODE_LABELS) as MusicalMode[]).map((m) => (
                                <option key={m} value={m}>
                                  {MODE_LABELS[m]}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="pop-section">
                            <span className="pop-title">单独套用和声织体配方（保留旋律）</span>
                            <select
                              className="select"
                              defaultValue=""
                              disabled={handoff.compositionFrozen}
                              onChange={(e) => {
                                if (e.target.value) handleApplyRecipeFromGear(e.target.value);
                              }}
                            >
                              <option value="">选择配方一键写入...</option>
                              {filteredRecipes.map((r) => (
                                <option key={r.id} value={r.id}>
                                  {r.name}
                                </option>
                              ))}
                            </select>
                          </div>
                          {project.sections.length > 1 && (
                            <div className="pop-section">
                              <button
                                className="btn"
                                style={{ color: "var(--rose)" }}
                                disabled={handoff.compositionFrozen}
                                onClick={handleRemoveActiveSection}
                              >
                                🗑️ 删除当前段落
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                <button
                  className="btn"
                  style={{ padding: "5px 10px" }}
                  disabled={handoff.compositionFrozen}
                  onClick={handleAddSection}
                >
                  ＋ 新段落
                </button>
              </div>

              {/* VIEW A: INSPIRATION CARD WALL (Mutually Exclusive with Roll!) */}
              {canvasMode === "cards" ? (
                <div className="inspire-canvas">
                  <div className="row" style={{ justifyContent: "space-between" }}>
                    <div>
                      <h2 style={{ fontSize: 16 }}>
                        这一段「{activeBounds.section.name}」想要什么画面情绪？
                      </h2>
                      <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
                        先点「▶ 试听」感受画面（不改当前曲谱），听中意了再点「用这段」切回卷帘精修。
                      </div>
                    </div>
                    <div className="seg">
                      {(
                        [
                          { id: "soundtrack", lbl: "游戏配乐 (8)" },
                          { id: "pop-acg", lbl: "流行/ACG" },
                          { id: "electronic-lofi", lbl: "电子/Lo-fi" },
                          { id: "all", lbl: "全部 (11)" },
                        ] as const
                      ).map((g) => (
                        <button
                          key={g.id}
                          className={workspaceMode === g.id ? "active" : ""}
                          onClick={() => setWorkspaceMode(g.id)}
                        >
                          {g.lbl}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="motion-wall">
                    {filteredMotionCards.map((card) => {
                      const exIdx = cardExampleIdxMap[card.id] ?? 0;
                      const ex = card.examples[exIdx % card.examples.length]!;
                      const isAuditioning = auditioningCardId === card.id && isPlaying;
                      return (
                        <div
                          key={card.id}
                          className={`motion-card ${isAuditioning ? "auditioning" : ""}`}
                        >
                          <div>
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: 6,
                              }}
                            >
                              <span style={{ fontWeight: 700, fontSize: 13.5, display: "inline-flex", alignItems: "center", gap: 6 }}>
                                <i
                                  style={{
                                    width: 8,
                                    height: 8,
                                    borderRadius: "50%",
                                    background: card.accentColor,
                                    display: "inline-block",
                                  }}
                                />
                                {card.icon} {card.title}
                              </span>
                              {isAuditioning && (
                                <span style={{ fontSize: 10.5, color: "var(--emerald)", fontWeight: 700 }}>
                                  ● 试听中
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 4 }}>
                              {card.emotionLabel} · {card.motionLabel}
                            </div>
                            {isAuditioning && (
                              <div style={{ fontSize: 11, color: "#e2e8f0", marginTop: 5 }}>
                                {ex.label} ({exIdx + 1}/{card.examples.length})
                              </div>
                            )}
                          </div>

                          <div className="row" style={{ gap: 6 }}>
                            <button
                              className="btn"
                              style={{ flex: 1, justifyContent: "center" }}
                              onClick={() => auditionMotionCard(card)}
                            >
                              {isAuditioning ? "⏹ 停止" : "▶ 试听"}
                            </button>
                            <button
                              className="btn"
                              style={{ padding: "6px 9px" }}
                              onClick={() => cycleAndAuditionMotionCard(card)}
                              title="听这一场景的下一版动机例子"
                            >
                              🎲
                            </button>
                            <button
                              className={`btn ${isAuditioning ? "btn-gold" : ""}`}
                              disabled={handoff.compositionFrozen}
                              onClick={() => applyMotionCard(card)}
                            >
                              用这段
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                /* VIEW B: 4-TRACK STACKED PIANO ROLL CANVAS */
                <>
                  {/* Compact Chord Track aligned to section bars */}
                  <div
                    className="chord-lane"
                    style={{
                      gridTemplateColumns: `122px repeat(${Math.max(1, activeSectionChords.length)}, 1fr)`,
                    }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="chord-head pop-anchor">
                      <span>和弦轨</span>
                      <button
                        className="gear-btn"
                        title="查看自由派乐理术语速查"
                        onClick={() => setOpenMenu((m) => (m === "glossary" ? null : "glossary"))}
                      >
                        ⓘ
                      </button>
                      {openMenu === "glossary" && activeGlossary && (
                        <div className="popover popover-left" style={{ minWidth: 320 }}>
                          <strong style={{ fontSize: 13 }}>📖 {activeGlossary.title}</strong>
                          <div style={{ fontSize: 12, color: "#cbd5e1" }}>
                            {activeGlossary.conciseSummary}
                          </div>
                          <div style={{ fontSize: 11.5, color: "var(--muted)" }}>
                            💡 {activeGlossary.usageTip}
                          </div>
                          <a
                            href={activeGlossary.soundQuestRefUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ color: "var(--sky)", fontSize: 11.5 }}
                          >
                            查阅《自由派音乐理论》原站 ↗
                          </a>
                        </div>
                      )}
                    </div>
                    {activeSectionChords.map((ch) => {
                      const active =
                        isPlaying &&
                        playTick >= ch.startTick &&
                        playTick < ch.startTick + ch.durationTicks;
                      const rawChord = project.chords.find((c) => c.id === ch.chordId);
                      return (
                        <div
                          key={ch.chordId}
                          className={`chord-cell ${active ? "playing" : ""}`}
                          onMouseEnter={() => {
                            const card = THEORY_GLOSSARY[ch.functionKind];
                            if (card) setActiveGlossary(card);
                          }}
                        >
                          <input
                            className="chord-input"
                            value={rawChord?.symbol ?? ch.symbol}
                            disabled={handoff.compositionFrozen}
                            onChange={(e) => updateChordSymbol(ch.chordId, e.target.value)}
                          />
                          <span className="chord-badge" title={ch.functionSummary}>
                            {ch.romanNumeral}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {/* Active Track Expanded Piano Roll Header + Per-Track Mixer */}
                  <div className="active-track-bar" onClick={(e) => e.stopPropagation()}>
                    <div className="row" style={{ gap: 7, minWidth: 0 }}>
                      <span
                        className="track-color-dot"
                        style={{ background: currentLayer.color ?? layerMeta[activeLayerRole].color }}
                      />
                      <span>{layerMeta[activeLayerRole].icon}</span>
                      <input
                        className="track-name-input"
                        value={currentLayer.name}
                        disabled={handoff.compositionFrozen}
                        title="点击重命名此音轨"
                        onChange={(e) =>
                          handleUpdateMidiTrack(currentLayer.id, { name: e.target.value || currentLayer.name })
                        }
                      />
                      <select
                        className="track-mini-select"
                        value={currentLayer.instrumentPalette ?? ""}
                        title="为此音轨单独指定乐器音色（留空则跟随全局音色）"
                        onChange={(e) =>
                          handleUpdateMidiTrack(currentLayer.id, {
                            instrumentPalette: (e.target.value || undefined) as TrackSoundPalette | undefined,
                          })
                        }
                      >
                        <option value="">跟随全局 ({SOUND_PALETTE_META[soundPalette].shortLabel})</option>
                        {(Object.keys(SOUND_PALETTE_META) as SoundPalette[]).map((pKey) => (
                          <option key={pKey} value={pKey}>
                            {SOUND_PALETTE_META[pKey].icon} {SOUND_PALETTE_META[pKey].shortLabel}
                          </option>
                        ))}
                      </select>
                      <button
                        className="gear-btn mini-add-btn"
                        title="从 36+ 种内置真实乐器或外部 .sf2 文件为此音轨装配独立音源"
                        onClick={() => setInstrumentHubOpen(true)}
                      >
                        {currentLayer.instrumentId !== "synth:vocal-formant" && "🎻 "}
                        {(() => {
                          if (!currentLayer.instrumentId) return "56+乐器/SF2/SFZ";
                          if (currentLayer.instrumentId.startsWith("synth:")) {
                            const synthLabels: Record<string, string> = {
                              "synth:acoustic-kit": "🥁 流行原声鼓组",
                              "synth:rock-kit": "🥁 摇滚/金属双踩鼓",
                              "synth:808-kit": "🥁 EDM/Trap 808鼓",
                              "synth:jazz-kit": "🥁 爵士 Ride 刷子鼓",
                              "synth:lofi-kit": "🥁 Lo-Fi 复古鼓组",
                              "synth:vocal-formant": "🎤 元音共振峰导唱",
                            };
                            return synthLabels[currentLayer.instrumentId] ?? "🥁 合成鼓组";
                          }
                          const gm = parseGmInstrumentId(currentLayer.instrumentId);
                          if (gm) return SAMPLE_INSTRUMENT_MAP[gm].name;
                          return (
                            getSfzInstrumentLabel(currentLayer.instrumentId) ??
                            getSf2PresetLabel(currentLayer.instrumentId) ??
                            "自定义音源"
                          );
                        })()}
                      </button>
                    </div>

                    <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                      {hoveredNote && (
                        <span style={{ fontSize: 11, color: "#cbd5e1", maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          🎵 <strong>{hoveredNote.pitchName}</strong> {hoveredNote.explanation}
                        </span>
                      )}
                      <label className="track-slider-wrap" title="音轨音量">
                        <span>🔊</span>
                        <input
                          type="range"
                          min={0}
                          max={150}
                          value={Math.round((currentLayer.gain ?? 1) * 100)}
                          onChange={(e) =>
                            handleUpdateMidiTrack(currentLayer.id, { gain: Number(e.target.value) / 100 })
                          }
                        />
                      </label>
                      <label className="track-slider-wrap" title="左右声像 (Pan)">
                        <span>{Math.abs(currentLayer.pan ?? 0) < 0.05 ? "C" : (currentLayer.pan ?? 0) < 0 ? "L" : "R"}</span>
                        <input
                          type="range"
                          min={-100}
                          max={100}
                          value={Math.round((currentLayer.pan ?? 0) * 100)}
                          onChange={(e) =>
                            handleUpdateMidiTrack(currentLayer.id, { pan: Number(e.target.value) / 100 })
                          }
                        />
                      </label>
                      <button
                        className={`ms-btn ${currentLayer.solo ? "solo-on" : ""}`}
                        title="独奏此音轨 (Solo)"
                        onClick={() => handleUpdateMidiTrack(currentLayer.id, { solo: !currentLayer.solo })}
                      >
                        S
                      </button>
                      <button
                        className={`ms-btn ${currentLayer.muted ? "mute-on" : ""}`}
                        title="静音此音轨 (Mute)"
                        onClick={(e) => toggleLayerMute(currentLayer.id, e)}
                      >
                        M
                      </button>
                      <button
                        className="gear-btn"
                        disabled={handoff.compositionFrozen}
                        title="复制此音轨"
                        onClick={(e) => handleDuplicateMidiTrack(currentLayer.id, e)}
                      >
                        ⧉
                      </button>
                      {project.layers.length > 1 && (
                        <button
                          className="gear-btn"
                          disabled={handoff.compositionFrozen}
                          title="删除此音轨"
                          onClick={(e) => handleRemoveMidiTrack(currentLayer.id, e)}
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="roll-scroll">
                    <div className="roll-header-row" style={{ gridTemplateColumns: gridColTemplate }}>
                      <div className="piano-key" style={{ color: "var(--gold)", fontSize: 9.5 }}>
                        {activeBounds.section.keyTonic} {activeBounds.section.keyMode.slice(0, 6)}
                      </div>
                      {Array.from({ length: totalSectionSteps }).map((_, stepIdx) => {
                        const isBarStart = stepIdx % stepsPerBar === 0;
                        const barNum =
                          activeBounds.section.startBar + Math.floor(stepIdx / stepsPerBar);
                        const stepTick = activeBounds.startTick + stepIdx * stepTicks;
                        const isPh =
                          isPlaying && playTick >= stepTick && playTick < stepTick + stepTicks;
                        return (
                          <div
                            key={stepIdx}
                            className={`grid-cell ${isBarStart ? "bar-start" : ""} ${isPh ? "playhead" : ""}`}
                            style={{
                              fontSize: 10,
                              color: isBarStart ? "var(--gold)" : "#475569",
                              cursor: "default",
                            }}
                          >
                            {isBarStart ? `Bar ${barNum}` : ""}
                          </div>
                        );
                      })}
                    </div>

                    {pitchRows.map((midi) => {
                      const inScale =
                        activeLayerRole !== "drums" && activeScaleChromas.has(midi % 12);
                      const isBlack =
                        activeLayerRole !== "drums" && BLACK_KEY_CHROMAS.has(midi % 12);
                      return (
                        <div
                          key={midi}
                          className="roll-row"
                          style={{ gridTemplateColumns: gridColTemplate }}
                        >
                          <div
                            className={`piano-key ${isBlack ? "black-key" : ""} ${inScale ? "in-scale" : ""}`}
                          >
                            <span>{rowLabel(midi, activeLayerRole)}</span>
                            {inScale && <i className="safe-dot" />}
                          </div>
                          {Array.from({ length: totalSectionSteps }).map((_, stepIdx) => {
                            const cellStartTick = activeBounds.startTick + stepIdx * stepTicks;
                            const cellEndTick = cellStartTick + stepTicks;
                            const isBarStart = stepIdx % stepsPerBar === 0;
                            const isPh =
                              isPlaying && playTick >= cellStartTick && playTick < cellEndTick;
                            const hit = currentLayer.notes.find(
                              (n) =>
                                n.midi === midi &&
                                n.startTick < cellEndTick &&
                                n.startTick + n.durationTicks > cellStartTick,
                            );
                            const isHead =
                              Boolean(hit) &&
                              Math.abs(hit!.startTick - cellStartTick) < stepTicks * 0.5;
                            const an = hit ? activeLayerAnalysisMap.get(hit.id) : undefined;
                            const noteBg =
                              activeLayerRole === "drums"
                                ? "linear-gradient(90deg, #f59e0b, #d97706)"
                                : an
                                  ? (ROLE_NOTE_BG[an.chordRole] ?? ROLE_NOTE_BG["available-tension"])
                                  : ROLE_NOTE_BG["available-tension"];
                            const isAvoid = an?.chordRole === "avoid-note";
                            const velOpacity = hit
                              ? Math.max(0.45, Math.min(1, hit.velocity / 112))
                              : 1;
                            return (
                              <div
                                key={stepIdx}
                                className={`grid-cell ${isBarStart ? "bar-start" : ""} ${isPh ? "playhead" : ""}`}
                                onClick={() => toggleLayerCell(midi, stepIdx)}
                                onMouseEnter={() => setHoveredNote(an ?? null)}
                              >
                                {hit && (
                                  <div
                                    style={{
                                      width: "100%",
                                      height: 16,
                                      background: noteBg,
                                      opacity: isHead ? velOpacity : velOpacity * 0.7,
                                      borderRadius: isHead ? "4px 0 0 4px" : "0",
                                      marginLeft: isHead ? 1 : 0,
                                      outline: isAvoid ? "1px dashed #fde68a" : undefined,
                                      boxShadow: isHead
                                        ? "inset 0 1px 0 rgba(255,255,255,0.28)"
                                        : undefined,
                                    }}
                                  />
                                )}
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>

                  {/* Multi-Track Arrangement Dock + External Audio Tracks (Drag & Drop WAV/MP3/OGG) */}
                  <div
                    className={`mini-stack ${dragOverAudio ? "drag-over" : ""}`}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOverAudio(true);
                    }}
                    onDragLeave={() => setDragOverAudio(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragOverAudio(false);
                      if (e.dataTransfer.files?.length) {
                        void handleImportAudioFiles(e.dataTransfer.files);
                      }
                    }}
                  >
                    <div className="mini-dock-bar" onClick={(e) => e.stopPropagation()}>
                      <span className="mini-dock-title">
                        多轨混音编排（{project.layers.length} 乐器轨
                        {audioTracks.length > 0 ? ` · ${audioTracks.length} 音频轨` : ""} · 拖入 WAV/MP3 可直接叠轨）
                      </span>
                      <div className="row" style={{ gap: 6 }}>
                        <div className="pop-anchor">
                          <button
                            className="gear-btn mini-add-btn"
                            disabled={handoff.compositionFrozen}
                            onClick={() => setOpenMenu((m) => (m === "add-track" ? null : "add-track"))}
                          >
                            ＋ 新增乐器轨 ▾
                          </button>
                          {openMenu === "add-track" && (
                            <div className="popover popover-up" style={{ minWidth: 240 }}>
                              <span className="pop-title">选择要叠加的独立音轨</span>
                              {EXTRA_TRACK_PRESETS.map((preset) => (
                                <button
                                  key={preset.id}
                                  className="btn"
                                  style={{ justifyContent: "space-between", fontSize: 12 }}
                                  onClick={() => handleAddMidiTrack(preset)}
                                >
                                  <span>
                                    {preset.icon} {preset.name}
                                  </span>
                                  <span style={{ fontSize: 10.5, color: "var(--muted)" }}>
                                    {SOUND_PALETTE_META[preset.instrumentPalette].shortLabel}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                        <button
                          className="gear-btn mini-add-btn"
                          onClick={() => triggerAudioFilePicker()}
                          title="导入外部人声、真实乐器或雨声环境音频轨（WAV / MP3 / OGG）"
                        >
                          🎙️ 导入音频轨
                        </button>
                      </div>
                    </div>

                    <div className="mini-tracks-list">
                      {collapsedLayers.map((layer) => {
                        const meta = layerMeta[layer.role];
                        const trackColor = layer.color ?? meta.color;
                        const secNotes = layer.notes.filter(
                          (n) =>
                            n.startTick >= activeBounds.startTick &&
                            n.startTick < activeBounds.endTick,
                        );
                        const minMidi = Math.min(...LAYER_PITCH_ROWS[layer.role]);
                        const maxMidi = Math.max(...LAYER_PITCH_ROWS[layer.role]);
                        const palBadge = layer.instrumentPalette
                          ? SOUND_PALETTE_META[layer.instrumentPalette].icon
                          : "";
                        return (
                          <div
                            key={layer.id}
                            className="mini-track-row"
                            onClick={() => setActiveLayerId(layer.id)}
                            title={`点击展开编辑「${layer.name}」`}
                          >
                            <div className="mini-track-head" onClick={(e) => e.stopPropagation()}>
                              <span
                                className="mini-track-name"
                                style={{ opacity: layer.muted ? 0.45 : 1 }}
                                onClick={() => setActiveLayerId(layer.id)}
                              >
                                <i className="track-color-dot" style={{ background: trackColor }} />
                                {palBadge || meta.icon} {layer.name}
                              </span>
                              <div className="row" style={{ gap: 3, flexShrink: 0 }}>
                                <button
                                  className={`ms-btn xs ${layer.solo ? "solo-on" : ""}`}
                                  title="独奏 (Solo)"
                                  onClick={() => handleUpdateMidiTrack(layer.id, { solo: !layer.solo })}
                                >
                                  S
                                </button>
                                <button
                                  className={`ms-btn xs ${layer.muted ? "mute-on" : ""}`}
                                  title="静音 (Mute)"
                                  onClick={(e) => toggleLayerMute(layer.id, e)}
                                >
                                  M
                                </button>
                              </div>
                            </div>
                            <div className="mini-lane">
                              {secNotes.map((n) => {
                                const leftPct =
                                  ((n.startTick - activeBounds.startTick) /
                                    Math.max(1, activeBounds.lengthTicks)) *
                                  100;
                                const widthPct = Math.max(
                                  1.2,
                                  (Math.min(n.durationTicks, activeBounds.endTick - n.startTick) /
                                    Math.max(1, activeBounds.lengthTicks)) *
                                    100,
                                );
                                const yNorm =
                                  (n.midi - minMidi) / Math.max(1, maxMidi - minMidi);
                                const topPx = Math.round((1 - Math.max(0, Math.min(1, yNorm))) * 20 + 2);
                                return (
                                  <span
                                    key={n.id}
                                    className="mini-note-bar"
                                    style={{
                                      left: `${leftPct}%`,
                                      width: `${widthPct}%`,
                                      top: topPx,
                                      background: trackColor,
                                      opacity: layer.muted ? 0.2 : 0.85,
                                    }}
                                  />
                                );
                              })}
                              {playheadPctInSection !== null && (
                                <span
                                  className="mini-playhead"
                                  style={{ left: `${playheadPctInSection}%` }}
                                />
                              )}
                            </div>
                          </div>
                        );
                      })}

                      {/* External Imported Audio Tracks (WAV / MP3 / OGG) */}
                      {audioTracks.map((clip) => {
                        const loaded = hasLoadedAudioTrackBuffer(clip.id);
                        const peaks = getAudioTrackWaveformPeaks(clip.id) ?? [];
                        return (
                          <div key={clip.id} className="mini-track-row audio-track-row">
                            <div className="mini-track-head" onClick={(e) => e.stopPropagation()}>
                              <span
                                className="mini-track-name"
                                style={{ opacity: clip.muted ? 0.45 : 1 }}
                                title={`${clip.fileName} (${clip.durationSec}s)`}
                              >
                                <i className="track-color-dot" style={{ background: clip.color }} />
                                🎙️ {clip.name}
                              </span>
                              <div className="row" style={{ gap: 3, flexShrink: 0 }}>
                                <button
                                  className={`ms-btn xs ${clip.solo ? "solo-on" : ""}`}
                                  title="独奏此音频轨"
                                  onClick={() => handleUpdateAudioTrack(clip.id, { solo: !clip.solo })}
                                >
                                  S
                                </button>
                                <button
                                  className={`ms-btn xs ${clip.muted ? "mute-on" : ""}`}
                                  title="静音此音频轨"
                                  onClick={() => handleUpdateAudioTrack(clip.id, { muted: !clip.muted })}
                                >
                                  M
                                </button>
                              </div>
                            </div>
                            <div className="mini-lane audio-lane" onClick={(e) => e.stopPropagation()}>
                              {loaded ? (
                                <div className="audio-wave-bars" style={{ opacity: clip.muted ? 0.25 : 0.88 }}>
                                  {peaks.map((pk, idx) => (
                                    <span
                                      key={idx}
                                      className="audio-wave-bar"
                                      style={{
                                        height: `${Math.round(pk * 86)}%`,
                                        background: clip.color,
                                      }}
                                    />
                                  ))}
                                </div>
                              ) : (
                                <button
                                  className="audio-relink-btn"
                                  onClick={() => triggerAudioFilePicker(clip.id)}
                                >
                                  📂 重新关联本地音频文件 ({clip.fileName})
                                </button>
                              )}

                              <div className="audio-lane-controls">
                                <label title="在曲目中的起始偏移（秒）">
                                  起点
                                  <input
                                    type="number"
                                    min={0}
                                    step={0.5}
                                    value={clip.startSec}
                                    onChange={(e) =>
                                      handleUpdateAudioTrack(clip.id, {
                                        startSec: Math.max(0, Number(e.target.value) || 0),
                                      })
                                    }
                                  />
                                  s
                                </label>
                                <button
                                  className={`audio-loop-btn ${clip.loop ? "on" : ""}`}
                                  title="循环铺底（适合雨声/风声/黑胶底噪）"
                                  onClick={() => handleUpdateAudioTrack(clip.id, { loop: !clip.loop })}
                                >
                                  🔁 {clip.loop ? "循环" : "单次"}
                                </button>
                                <input
                                  type="range"
                                  className="audio-gain-mini"
                                  min={0}
                                  max={150}
                                  title={`音量 ${Math.round(clip.gain * 100)}%`}
                                  value={Math.round(clip.gain * 100)}
                                  onChange={(e) =>
                                    handleUpdateAudioTrack(clip.id, { gain: Number(e.target.value) / 100 })
                                  }
                                />
                                <button
                                  className="gear-btn"
                                  title="移除此音频轨"
                                  onClick={() => handleRemoveAudioTrack(clip.id)}
                                >
                                  ✕
                                </button>
                              </div>

                              {playheadPctInSection !== null && (
                                <span
                                  className="mini-playhead"
                                  style={{ left: `${playheadPctInSection}%` }}
                                />
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Compact Roll Brush Footer */}
                  <div className="roll-footer">
                    <div className="row" style={{ gap: 10 }}>
                      <div className="row" style={{ gap: 5 }}>
                        <span style={{ fontSize: 11, color: "var(--muted)" }}>力度</span>
                        <div className="seg">
                          {[
                            { v: 48, lbl: "pp" },
                            { v: 72, lbl: "mp" },
                            { v: 92, lbl: "mf" },
                            { v: 116, lbl: "ff" },
                          ].map((d) => (
                            <button
                              key={d.lbl}
                              className={brushVelocity === d.v ? "active" : ""}
                              onClick={() => setBrushVelocity(d.v)}
                            >
                              {d.lbl}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="row" style={{ gap: 5 }}>
                        <span style={{ fontSize: 11, color: "var(--muted)" }}>音长</span>
                        <div className="seg">
                          {[
                            { s: 1, lbl: "1格" },
                            { s: 2, lbl: "2格" },
                            { s: 4, lbl: "4格" },
                            { s: 8, lbl: "长音" },
                          ].map((l) => (
                            <button
                              key={l.s}
                              className={noteLenSteps === l.s ? "active" : ""}
                              onClick={() => setNoteLenSteps(l.s)}
                            >
                              {l.lbl}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="row" style={{ gap: 5 }}>
                        <span style={{ fontSize: 11, color: "var(--muted)" }}>精度</span>
                        <div className="seg">
                          {([4, 8, 16] as const).map((sub) => (
                            <button
                              key={sub}
                              className={gridSubdivision === sub ? "active" : ""}
                              onClick={() => setGridSubdivision(sub)}
                            >
                              1/{sub}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <button
                      className={`btn ${showKeyboard ? "btn-active" : ""}`}
                      style={{ padding: "4px 10px", fontSize: 11.5 }}
                      onClick={() => setShowKeyboard((v) => !v)}
                    >
                      ⌨ 试弹键盘 A~K {showKeyboard ? "▾" : "▴"}
                    </button>
                  </div>

                  {showKeyboard && (
                    <div className="kbd-drawer">
                      <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
                        本段安全音阶（直接按电脑键盘 A~K）：
                      </span>
                      {scaleKeyboard.map((k) => (
                        <button
                          key={k.key}
                          className={`kbd-key ${pressedKey === k.key ? "pressed" : ""}`}
                          onClick={() =>
                            playPreviewNote(k.midi, "melody", 0.55, {
                              velocity: brushVelocity,
                              soundPalette,
                              reverbMix,
                            })
                          }
                        >
                          <strong>{k.key}</strong>
                          <span style={{ color: "var(--emerald)", fontSize: 10 }}>
                            {k.pitchName}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* RIGHT SIDEBAR: AI MUSIC AGENT CO-PILOT */}
            <aside className="agent-pane">
              <div className="agent-header">
                <span style={{ display: "inline-flex", alignItems: "center", gap: 7, fontWeight: 700, fontSize: 13 }}>
                  <i className="spark-dot" /> AI 配乐搭档
                </span>
                <div className="seg" title="切换 AI 对话或诊断编曲工具">
                  <button
                    className={agentTab === "chat" ? "active" : ""}
                    onClick={() => setAgentTab("chat")}
                  >
                    💬 对话
                  </button>
                  <button
                    className={agentTab === "tools" ? "active" : ""}
                    onClick={() => setAgentTab("tools")}
                  >
                    ⚡ 诊断{agentDiagnostics.length > 0 ? ` (${agentDiagnostics.length})` : ""}
                  </button>
                </div>
              </div>

              {agentTab === "chat" ? (
                <>
                  {/* Compact 1-line top actionable diagnostic banner when available */}
                  {agentDiagnostics[0] && (
                    <div className={`agent-top-hint ${agentDiagnostics[0].severity === "fix" ? "fix" : ""}`}>
                      <span className="agent-top-hint-text" title={agentDiagnostics[0].detail}>
                        {agentDiagnostics[0].severity === "fix" ? "🩺 " : "💡 "}
                        {agentDiagnostics[0].title}
                      </span>
                      <button
                        className="agent-top-hint-btn"
                        disabled={handoff.compositionFrozen}
                        onClick={() => executeAgentDiagnostic(agentDiagnostics[0]!.actionId)}
                      >
                        一键处理
                      </button>
                    </div>
                  )}

                  {/* Spacious Scrollable Chat Conversation Log */}
                  <div className="agent-scroll">
                    {agentMessages.map((m) => (
                      <div key={m.id} className={`agent-bubble ${m.role}`}>
                        <div className="agent-bubble-meta">
                          {m.role === "user" ? "你" : "✦ AI 配乐搭档"}
                        </div>
                        <div>{m.text}</div>
                      </div>
                    ))}
                    {agentBusy && (
                      <div className="agent-bubble">
                        <div className="agent-bubble-meta">
                          ✦ {agentEngine === "agy" ? "反重力 CLI (agy)" : "Claude CLI"}
                        </div>
                        <div style={{ color: "#fbbf24" }}>
                          ⏳ 正在构思调式、和弦与旋律并写入卷帘...
                        </div>
                      </div>
                    )}
                    <div ref={agentChatEndRef} />
                  </div>
                </>
              ) : (
                <div className="agent-scroll">
                  {/* Live Theory & Arrangement Diagnostics */}
                  {agentDiagnostics.map((d) => (
                    <div key={d.id} className={`diag-card ${d.severity === "fix" ? "fix" : ""}`}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                        <strong style={{ color: d.severity === "fix" ? "#fbbf24" : "#e2e8f0" }}>
                          {d.severity === "fix" ? "🩺 " : "💡 "}
                          {d.title}
                        </strong>
                        <span className="pill" style={{ fontSize: 10, whiteSpace: "nowrap", flexShrink: 0 }}>{d.badge}</span>
                      </div>
                      <div style={{ fontSize: 11.5, color: "#cbd5e1" }}>{d.detail}</div>
                      <button
                        className="btn"
                        style={{
                          width: "100%",
                          justifyContent: "center",
                          borderColor: d.severity === "fix" ? "rgba(245,158,11,0.5)" : undefined,
                        }}
                        disabled={handoff.compositionFrozen}
                        onClick={() => executeAgentDiagnostic(d.actionId)}
                      >
                        {d.actionLabel}
                      </button>
                    </div>
                  ))}

                  {/* Staged Composition Refinement: Lock Melody -> Reharmonize */}
                  <div className="diag-card">
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <strong style={{ fontSize: 12 }}>🎼 锁旋律重配和声 · {activeBounds.section.name}</strong>
                      <span className="pill" style={{ fontSize: 10 }}>旋律 0 改动</span>
                    </div>
                    <div className="row" style={{ gap: 6 }}>
                      <select
                        className="select"
                        style={{ flex: 1, fontSize: 11.5 }}
                        value={reharmStyle}
                        disabled={handoff.compositionFrozen}
                        onChange={(e) => setReharmStyle(e.target.value as ReharmonizeStyle)}
                      >
                        <option value="bright-pop">明媚流行 (王道进行)</option>
                        <option value="cinematic-epic">影视史诗 (bVI / bVII 借用)</option>
                        <option value="emotional-minor">感伤小调 (ivm6 / V7/vi)</option>
                        <option value="jazz-lofi">爵士 Lo-fi (m9 / 13 延伸)</option>
                        <option value="pentatonic-east">国风空灵 (sus2 / 四五度)</option>
                      </select>
                      <button
                        className="btn btn-gold"
                        style={{ padding: "5px 10px", fontSize: 11.5 }}
                        disabled={handoff.compositionFrozen}
                        onClick={handleLockedMelodyReharmonize}
                      >
                        重配和声
                      </button>
                    </div>
                  </div>

                  {/* 3D Spatial Soundstage & Initial Mix Channel-Strip Presets */}
                  <div className="diag-card">
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <strong style={{ fontSize: 12 }}>🎧 三维声场与初混预设 (HPF + 3段EQ)</strong>
                      <span className="pill" style={{ fontSize: 10 }}>
                        {currentLayer.eq?.hpfHz ? `本轨 HPF ${currentLayer.eq.hpfHz}Hz` : "实时生效"}
                      </span>
                    </div>
                    <div className="quick-chips">
                      {(Object.keys(SPATIAL_MIX_PRESETS) as SpatialMixPresetId[]).map((pid) => {
                        const meta = SPATIAL_MIX_PRESETS[pid];
                        return (
                          <button
                            key={pid}
                            className={`q-chip ${activeSpatialPreset === pid ? "active" : ""}`}
                            title={meta.summary}
                            onClick={() => handleApplySpatialMix(pid)}
                          >
                            {meta.icon} {meta.label}
                          </button>
                        );
                      })}
                    </div>
                    <div style={{ fontSize: 11, color: "var(--muted)", lineHeight: 1.4 }}>
                      {activeSpatialPreset
                        ? SPATIAL_MIX_PRESETS[activeSpatialPreset].summary
                        : "一键为所有音轨自动排布立体声坐席、高通去低频泥浆与三段 EQ，实时试听、WAV 导出与 Ardour 种子会话同步生效。"}
                    </div>
                  </div>

                  {/* Anti-Parroting Music Theory Co-Pilot Q&A */}
                  <div className="diag-card">
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <strong style={{ fontSize: 12 }}>🎓 乐理副驾通俗解读（防复述护栏）</strong>
                      <span className="pill" style={{ fontSize: 10 }}>紧扣本曲</span>
                    </div>
                    <div className="row" style={{ gap: 6 }}>
                      <input
                        className="input"
                        style={{ flex: 1, fontSize: 11.5 }}
                        placeholder="问：为什么用副属和弦 / 避免音怎么修？"
                        value={theoryQuestion}
                        onChange={(e) => setTheoryQuestion(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleAskTheoryCopilot();
                          }
                        }}
                      />
                      <button
                        className="btn"
                        style={{ padding: "5px 10px", fontSize: 11.5 }}
                        onClick={() => handleAskTheoryCopilot()}
                      >
                        解读
                      </button>
                    </div>
                    <div className="quick-chips">
                      <button className="q-chip" onClick={() => handleAskTheoryCopilot("解读本段调式与和弦推进")}>
                        调式与和弦
                      </button>
                      <button className="q-chip" onClick={() => handleAskTheoryCopilot("为什么这里用副属和弦或借用和弦？")}>
                        副属/借用
                      </button>
                      <button className="q-chip" onClick={() => handleAskTheoryCopilot("怎么避免低频浑浊和避免音摩擦？")}>
                        避免音/低频
                      </button>
                    </div>
                    {theoryAnswer && (
                      <div
                        style={{
                          padding: "8px 10px",
                          borderRadius: 8,
                          background: "rgba(15, 23, 42, 0.55)",
                          border: "1px solid var(--border)",
                          fontSize: 11.5,
                          lineHeight: 1.5,
                          whiteSpace: "pre-wrap",
                          color: "#e6dfd3",
                        }}
                      >
                        {theoryAnswer.answer}
                      </div>
                    )}
                  </div>

                  {/* Objective Arrangement Quality Auto-Audit */}
                  <div className="diag-card">
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <strong style={{ fontSize: 12 }}>🩺 编曲好坏自动体检</strong>
                      <span
                        className="pill"
                        style={{
                          fontSize: 11,
                          color:
                            arrangementAudit.score >= 80
                              ? "var(--emerald)"
                              : arrangementAudit.score >= 65
                                ? "var(--gold)"
                                : "var(--rose)",
                        }}
                      >
                        {arrangementAudit.score} 分 · {arrangementAudit.grade} 级
                      </span>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      {arrangementAudit.issues.slice(0, 3).map((iss) => (
                        <div
                          key={iss.id}
                          style={{
                            fontSize: 11.5,
                            color: iss.severity === "good" ? "var(--emerald)" : "#cbd5e1",
                            lineHeight: 1.4,
                          }}
                        >
                          <strong>
                            {iss.severity === "error" ? "⛔ " : iss.severity === "warn" ? "⚠️ " : "✅ "}
                            {iss.title}
                          </strong>
                          <div style={{ color: "var(--muted)", fontSize: 11 }}>{iss.detail}</div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Compact Motif & Section Quick Controls */}
                  <div className="diag-card">
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <strong style={{ fontSize: 12 }}>本段快捷编曲 · {activeBounds.section.name}</strong>
                    </div>
                    <div className="row" style={{ gap: 5 }}>
                      <button
                        className="btn"
                        style={{ flex: 1, justifyContent: "center" }}
                        disabled={handoff.compositionFrozen}
                        onClick={handleSparkMotif}
                      >
                        🎲 换一句旋律
                      </button>
                      <div className="seg">
                        {(
                          [
                            { c: "arch", ic: "⌒" },
                            { c: "ascending", ic: "↗" },
                            { c: "descending", ic: "↘" },
                            { c: "floating", ic: "〰" },
                          ] as const
                        ).map((it) => (
                          <button
                            key={it.c}
                            className={motifContour === it.c ? "active" : ""}
                            onClick={() => setMotifContour(it.c)}
                            title={`轮廓：${it.c}`}
                          >
                            {it.ic}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="quick-chips">
                      <button
                        className="q-chip"
                        disabled={handoff.compositionFrozen}
                        onClick={() => handleQuickDevelop("arpeggiate-harmony", "和声转 8 分流动琶音")}
                      >
                        〰 更流动
                      </button>
                      <button
                        className="q-chip"
                        disabled={handoff.compositionFrozen}
                        onClick={() => handleQuickDevelop("lift-melody-octave", "旋律升高八度推向高潮")}
                      >
                        ⬆ 推高潮
                      </button>
                      <button
                        className="q-chip"
                        disabled={handoff.compositionFrozen}
                        onClick={() => handleQuickDevelop("strip-to-quiet", "抽简为静谧段落")}
                      >
                        🌙 安静抽简
                      </button>
                      <button
                        className="q-chip"
                        disabled={handoff.compositionFrozen}
                        onClick={() => handleQuickDevelop("swell-dynamics", "渐强呼吸起伏")}
                      >
                        📈 渐强
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Always-Pinned Natural-Language Director Chat Box */}
              <div className="agent-composer">
                <div className="quick-chips">
                  {[
                    "深夜废弃教堂三段式配乐",
                    "迷雾森林探索，再空灵一点",
                    "史诗 Boss 战 6/8 推进",
                    "加一段安静尾声",
                  ].map((promptSample) => (
                    <button
                      key={promptSample}
                      className="q-chip"
                      disabled={handoff.compositionFrozen || agentBusy}
                      onClick={() => {
                        setAgentTab("chat");
                        void executeAgentPrompt(promptSample);
                      }}
                    >
                      {promptSample}
                    </button>
                  ))}
                </div>
                <div className="agent-input-shell">
                  <textarea
                    className="agent-textarea"
                    rows={2}
                    placeholder={
                      agentEngine === "agy"
                        ? "💬 用自然语言告诉反重力（免 Key）：如“像空洞骑士那样带孤独感的 3 段探索曲”..."
                        : "💬 直接对话下达指令：如“古风竹林配乐”“把和声变流动”“再安静一点”..."
                    }
                    value={agentInput}
                    disabled={handoff.compositionFrozen || agentBusy}
                    onChange={(e) => setAgentInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        setAgentTab("chat");
                        void executeAgentPrompt();
                      }
                    }}
                  />
                  <div className="agent-composer-foot">
                    <select
                      className="select"
                      style={{ fontSize: 11, padding: "3px 7px", maxWidth: 175 }}
                      value={agentEngine}
                      disabled={agentBusy}
                      title="切换 AI 作曲引擎（本机模式支持反重力 agy CLI 免 Key 直连）"
                      onChange={(e) => setAgentEngine(e.target.value as "offline" | "agy" | "claude")}
                    >
                      {token && cliProviders.some((p) => p.provider === "agy" && p.installed) && (
                        <option value="agy">🧠 反重力 CLI (agy)</option>
                      )}
                      {token && cliProviders.some((p) => p.provider === "claude" && p.installed) && (
                        <option value="claude">🟣 Claude CLI</option>
                      )}
                      <option value="offline">⚡ 离线极速引擎</option>
                    </select>
                    <button
                      className="btn btn-gold"
                      style={{ padding: "5px 12px", fontSize: 12 }}
                      disabled={!agentInput.trim() || handoff.compositionFrozen || agentBusy}
                      onClick={() => {
                        setAgentTab("chat");
                        void executeAgentPrompt();
                      }}
                    >
                      {agentBusy ? "编曲中..." : "发送指令 ↵"}
                    </button>
                  </div>
                </div>
              </div>
            </aside>
          </div>
        </div>
      )}

      {/* ==================== STAGE 2: TRUE SOUND & LICENSE BOM ==================== */}
      {studioMode === "expert" && tab === "bom" && !(lock && bomReport) && (
        <div className="panel">
          <h2 style={{ fontSize: 17 }}>🛡️ 阶段 2 · 真音色筛选库与开源版权管家</h2>
          {reaperPanel}
          <OpenAudioSourceWall
            onOpenInstrumentHub={() => setInstrumentHubOpen(true)}
            hasBackendToken={Boolean(token)}
            sessionToken={token}
            onLoadLocalSf2={handleLoadLocalSf2}
          />
          {!token && (
            <div className="alert">
              🌐 纯网页模式可直接使用内置音色、导入 SF2 与完整 SFZ 音源包。扫描本机音源或联动 Ardour 时，请在本机运行 <code>pnpm dev</code>。
            </div>
          )}
        </div>
      )}

      {studioMode === "expert" && tab === "bom" && lock && bomReport && (
        <div className="panel">
          {reaperPanel}
          <OpenAudioSourceWall
            onOpenInstrumentHub={() => setInstrumentHubOpen(true)}
            hasBackendToken={Boolean(token)}
            sessionToken={token}
            onLoadLocalSf2={handleLoadLocalSf2}
          />
          <div className="row" style={{ justifyContent: "space-between", marginTop: 6 }}>
            <div>
              <h2 style={{ fontSize: 17 }}>🛡️ 阶段 2 · 真音色制作（Ardour）与开源版权管家</h2>
              <p style={{ fontSize: 12, color: "var(--muted)", marginTop: 3 }}>
                后台只读扫描 <code>daw/ardour-session/</code> 中的开源插件与采样库（VSCO 2 / Salamander / Surge XT），自动拦截商用侵权素材并生成署名表。
              </p>
            </div>
            <div className="row">
              {ardourWatcher && (
                <span className="pill">
                  {ardourWatcher.active ? "🟢 自动监听中" : "⚪ 未激活"} · 同步{" "}
                  {ardourWatcher.autoCollectCount ?? 0} 次
                </span>
              )}
              <button
                className="btn btn-primary"
                disabled={!token}
                onClick={() => void collectArdourReadOnly()}
              >
                🔄 扫描 Ardour 更新版权表
              </button>
              <span
                className="pill"
                style={{
                  fontSize: 12.5,
                  padding: "5px 12px",
                  color: bomReport.canPublishOpenStems ? "var(--emerald)" : "var(--rose)",
                }}
              >
                徽章：{bomReport.opennessBadge}
                {bomReport.requiresShareAlikeTag ? " · ShareAlike" : ""}
              </span>
            </div>
          </div>

          {/* Step 2A: Dedicated Ardour DAW Handoff Bar */}
          <div className="alert" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <div>
                <strong style={{ fontSize: 13 }}>🎛️ 第一步：把阶段 1 的乐谱交给本机开源 DAW（Ardour 8）换真音色</strong>
                <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 2 }}>
                  按所选鼓键位自动落盘分轨 MIDI 并生成可直接在 Ardour 8 打开的工程会话，不覆盖你之前的混音进度。
                </div>
              </div>
              {handoff.compositionFrozen && (
                <button className="btn" onClick={() => void unfreezeNewBranch()}>
                  🌿 解冻新作曲分支
                </button>
              )}
            </div>
            <div className="row" style={{ gap: 8 }}>
              <select
                className="select"
                value={drumMapTarget}
                onChange={(e) => setDrumMapTarget(e.target.value as DrumMapTarget)}
              >
                <option value="salamander-drumkit">鼓键位：Salamander SFZ</option>
                <option value="drumgizmo-crocell">鼓键位：DrumGizmo Crocell</option>
                <option value="gm-standard">鼓键位：GM 标准映射</option>
              </select>
              <button className="btn btn-primary" disabled={!token} onClick={() => void generateArdourSeed()}>
                🎛️ 生成 Ardour 8 种子会话
              </button>
              <button className="btn" disabled={!token} onClick={() => void triggerMidiHandoff()}>
                📤 落盘 MIDI (v{handoff.latestRevision + 1})
              </button>
              <button className="btn" disabled={!token} onClick={() => void exportDawProjectFile()}>
                📦 落盘 .dawproject
              </button>
            </div>
          </div>

          {(ardourWatcher?.lastParsedSummary?.hardcodedPathWarnings?.length ?? 0) > 0 && (
            <div
              className="alert alert-blocker"
              style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}
            >
              <div>
                <strong>⚠️ 检测到绝对盘符路径</strong>：
                {ardourWatcher?.lastParsedSummary?.hardcodedPathWarnings?.join(" ")}
              </div>
              <button className="btn" onClick={() => void relativizeArdourPaths()}>
                🔧 一键转为相对路径
              </button>
            </div>
          )}

          {(ardourWatcher?.lastParsedSummary?.routes?.length ?? 0) > 0 && (
            <div className="alert">
              <strong>
                🎛️ 已解析 Ardour 音轨 ({ardourWatcher?.lastParsedSummary?.routeCount ?? 0} 轨)：
              </strong>
              <div className="row" style={{ marginTop: 8 }}>
                {(ardourWatcher?.lastParsedSummary?.routes ?? []).map((rt: any) => (
                  <span key={rt.id} className="pill">
                    {rt.name} · [{rt.processorNames.join(", ") || "无插件"}]
                  </span>
                ))}
              </div>
            </div>
          )}

          {(ardourWatcher?.lastParsedSummary?.takesManifest?.trackGroups?.length ?? 0) > 0 && (
            <div className="alert" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <strong>
                  🎙️ Ardour 多遍实录干声 Takes 清单（
                  {ardourWatcher?.lastParsedSummary?.takesManifest?.totalTracksWithTakes ?? 0} 轨 ·{" "}
                  {ardourWatcher?.lastParsedSummary?.takesManifest?.totalTakePlaylists ?? 0} 遍 Playlist）
                </strong>
                <span className="pill" style={{ fontSize: 10.5 }}>
                  只读镜像 · 不回写 .ardour
                </span>
              </div>
              {((ardourWatcher?.lastParsedSummary?.takesManifest?.trackGroups ?? []) as any[]).map((grp: any) => (
                <div
                  key={grp.routeId}
                  style={{
                    padding: "8px 10px",
                    borderRadius: 8,
                    background: "rgba(15, 23, 42, 0.5)",
                    border: "1px solid var(--border)",
                    fontSize: 12,
                  }}
                >
                  <div className="row" style={{ justifyContent: "space-between", marginBottom: 4 }}>
                    <strong>
                      {grp.isVocalLike ? "🎤 " : "🎵 "}
                      {grp.trackName}
                    </strong>
                    <span className="pill" style={{ fontSize: 10.5 }}>
                      共 {grp.takeCount} 遍 Take
                    </span>
                  </div>
                  <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                    {(grp.takes as any[]).map((tk: any) => (
                      <span
                        key={tk.playlistId}
                        className="pill"
                        style={{
                          color: tk.isActiveTake ? "var(--emerald)" : "var(--muted)",
                          borderColor: tk.isActiveTake ? "rgba(52,195,143,0.45)" : undefined,
                        }}
                        title={tk.sourceFiles?.join(", ") || "无外部音频引用"}
                      >
                        {tk.isActiveTake ? "● 当前启用 · " : "○ 备用 · "}
                        {tk.playlistName} ({tk.audibleRegionCount}/{tk.regionCount} 切片 ·{" "}
                        {Number(tk.totalDurationSec ?? 0).toFixed(1)}s)
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {bomReport.findings.map((f, i) => (
            <div key={i} className={`alert ${f.severity === "blocker" ? "alert-blocker" : ""}`}>
              <strong>
                [{f.severity.toUpperCase()}] {f.code}
              </strong>{" "}
              ({f.target})：{f.message}
            </div>
          ))}

          <table className="table">
            <thead>
              <tr>
                <th>交付物</th>
                <th>合法可选协议</th>
                <th>当前协议</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {bomReport.deliverables.map((d) => (
                <tr key={d.deliverableId}>
                  <td>{d.label}</td>
                  <td>
                    <code>{d.allowedLicenses.join(", ") || "受限阻断"}</code>
                  </td>
                  <td>
                    <code>{d.chosenLicense ?? "-"}</code>
                  </td>
                  <td style={{ color: d.isCompliant ? "var(--emerald)" : "var(--rose)", fontWeight: 600 }}>
                    {d.isCompliant ? "✅ 合规" : "❌ 阻断"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {(bomReport.voicebankDisclosures?.length ?? 0) > 0 && (
            <div className="alert" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <strong>🎤 虚拟歌手声库结构化条款快照与干声保护 ({bomReport.voicebankDisclosures.length})</strong>
              {bomReport.voicebankDisclosures.map((vb) => (
                <div
                  key={vb.assetId}
                  style={{
                    padding: "8px 10px",
                    borderRadius: 8,
                    background: "rgba(15, 23, 42, 0.55)",
                    border: "1px solid var(--border)",
                    fontSize: 12,
                  }}
                >
                  <div className="row" style={{ justifyContent: "space-between" }}>
                    <strong>{vb.title}</strong>
                    <span
                      className="pill"
                      style={{
                        color:
                          vb.dryStemPolicyStatus === "allowed-explicit"
                            ? "var(--emerald)"
                            : "var(--gold)",
                      }}
                    >
                      {vb.dryStemPolicyStatus === "allowed-explicit"
                        ? "✅ 条款明示放行干声"
                        : "🛡️ 干声默认保护（拒绝按 CC 放出）"}
                    </span>
                  </div>
                  <div style={{ color: "var(--muted)", marginTop: 4 }}>
                    商用：{vb.allowsCommercial ? "允许" : "禁止/未明示"} · 署名：
                    {vb.requiresAttribution ? "必须" : "免署名"} · 题材限制：
                    {vb.contentRestrictions.length > 0 ? vb.contentRestrictions.join("；") : "无"} · AI 训练：
                    {vb.prohibitsAiTraining ? "禁止" : "允许"}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div style={{ borderTop: "1px solid var(--border)", paddingTop: 14 }}>
            <h3 style={{ fontSize: 13.5, marginBottom: 8 }}>➕ 手动登记外部采样 / 虚拟歌手声库声明</h3>
            <div className="row">
              <input
                className="input"
                placeholder={newSampleCategory === "Voicebank-Custom" ? "声库名称（如：小春六花 / DiffSinger 开源声库）" : "素材标题"}
                value={newSampleTitle}
                onChange={(e) => setNewSampleTitle(e.target.value)}
              />
              <input
                className="input"
                placeholder="原作者 / 版权方"
                value={newSampleAuthor}
                onChange={(e) => setNewSampleAuthor(e.target.value)}
              />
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
                  else if (cat === "Voicebank-Custom") setNewSampleSpdx("LicenseRef-Voicebank-Custom");
                }}
              >
                <option value="Public-Open">Public-Open (CC0-1.0)</option>
                <option value="Permissive-Attr">Permissive-Attr (CC-BY-4.0)</option>
                <option value="Copyleft-SA">Copyleft-SA (CC-BY-SA-4.0)</option>
                <option value="Commercial-Mix-Only">Commercial-Mix-Only (商用混音限单轨)</option>
                <option value="Voicebank-Custom">Voicebank-Custom (虚拟歌手声库 · 干声默认保护)</option>
              </select>
              <button className="btn btn-primary" onClick={addDeclarativeAsset}>
                登记至锁文件
              </button>
            </div>
            {newSampleCategory === "Voicebank-Custom" && (
              <div
                style={{
                  marginTop: 10,
                  padding: 10,
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                  background: "rgba(15, 23, 42, 0.45)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                  fontSize: 12,
                }}
              >
                <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
                  <label className="row" style={{ gap: 4 }}>
                    <input
                      type="checkbox"
                      checked={vbAllowsCommercial}
                      onChange={(e) => setVbAllowsCommercial(e.target.checked)}
                    />
                    允许商用
                  </label>
                  <label className="row" style={{ gap: 4 }}>
                    <input
                      type="checkbox"
                      checked={vbRequiresAttribution}
                      onChange={(e) => setVbRequiresAttribution(e.target.checked)}
                    />
                    必须署名
                  </label>
                  <label className="row" style={{ gap: 4 }}>
                    <input
                      type="checkbox"
                      checked={vbAllowsDryStem}
                      onChange={(e) => setVbAllowsDryStem(e.target.checked)}
                    />
                    条款明示允许公开独立干声（未勾选则默认拒绝）
                  </label>
                  <label className="row" style={{ gap: 4 }}>
                    <input
                      type="checkbox"
                      checked={vbProhibitsAiTraining}
                      onChange={(e) => setVbProhibitsAiTraining(e.target.checked)}
                    />
                    禁用于 AI 训练
                  </label>
                </div>
                <input
                  className="input"
                  placeholder="题材限制（用逗号分隔，如：禁止 R-18, 禁止政治敏感题材）"
                  value={vbContentRestrictions}
                  onChange={(e) => setVbContentRestrictions(e.target.value)}
                />
                <input
                  className="input"
                  placeholder="声库条款原文或摘要快照（写入 assets.lock.json 与 LICENSES/）"
                  value={vbSnapshotText}
                  onChange={(e) => setVbSnapshotText(e.target.value)}
                />
              </div>
            )}
          </div>

          <div style={{ borderTop: "1px solid var(--border)", paddingTop: 14 }}>
            <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
              <h3 style={{ fontSize: 13.5 }}>
                🗂️ 跨项目本地素材库索引 (SQLite) & Freesound 安全拉取
              </h3>
              <div className="row" style={{ gap: 6 }}>
                {libraryStats && (
                  <span className="pill" style={{ fontSize: 11 }}>
                    已入库 {libraryStats.totalAssets} 条
                  </span>
                )}
                {freesoundReady && (
                  <span className="pill" style={{ fontSize: 11 }}>
                    Freesound OAuth2：{freesoundReady.configuredForOriginalDownload ? "已就绪" : "待配置 Token"}
                  </span>
                )}
              </div>
            </div>
            <div className="row" style={{ gap: 8 }}>
              <input
                className="input"
                style={{ flex: 1 }}
                placeholder="按文件名、作者、标签或 SPDX（如 CC0 / CC-BY）检索跨项目采样..."
                value={libraryQuery}
                onChange={(e) => setLibraryQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleSearchAssetLibrary(libraryQuery);
                }}
              />
              <button className="btn" disabled={!token} onClick={() => void handleSearchAssetLibrary(libraryQuery)}>
                🔎 检索库
              </button>
              <button className="btn btn-primary" disabled={!token} onClick={() => void handleScanAssetLibrary()}>
                📥 扫描本曲素材入库
              </button>
            </div>
            {libraryAssets.length > 0 && (
              <div className="row" style={{ marginTop: 8, gap: 6, flexWrap: "wrap" }}>
                {libraryAssets.slice(0, 10).map((item) => (
                  <span key={String(item.id)} className="pill" title={String(item.filePath)}>
                    {String(item.title)} · <code>{String(item.spdx)}</code>
                  </span>
                ))}
              </div>
            )}
          </div>

          <details>
            <summary style={{ cursor: "pointer", fontSize: 12.5, color: "var(--sky)" }}>
              📚 查看开源音源注册表 ({registryEntries.length} 条) 与自动生成的 CREDITS.md
            </summary>
            <div className="row" style={{ marginTop: 10 }}>
              {registryEntries.map((entry, idx) => (
                <span key={idx} className="pill">
                  {String(entry.name)} ({String(entry.spdx)})
                </span>
              ))}
            </div>
            <pre
              style={{
                marginTop: 10,
                padding: 12,
                background: "#07090e",
                borderRadius: 8,
                fontSize: 11.5,
                overflowX: "auto",
              }}
            >
              {creditsMd}
            </pre>
          </details>
        </div>
      )}

      {/* ==================== STAGE 3: MASTERING QC & REPRODUCIBILITY ==================== */}
      {studioMode === "expert" && tab === "qc" && (
        <div className="panel">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <div>
              <h2 style={{ fontSize: 17 }}>🎚️ 阶段 3 · 母带体检与多设备兼容性核验</h2>
              <p style={{ fontSize: 12, color: "var(--muted)", marginTop: 3 }}>
                本机 FFmpeg：{ffmpegAvailable ? `✅ ${ffmpegVersion}` : `⚠️ ${ffmpegVersion || "需本机运行 pnpm dev 启用"}`}
              </p>
            </div>
            <div className="row">
              <button className="btn btn-primary" disabled={!token} onClick={() => void runAudioQc()}>
                🔍 运行母带全面体检 (-16 LUFS 配乐标准)
              </button>
              <button
                className="btn btn-emerald"
                disabled={!token}
                onClick={() => void runNullTestSelfCheck()}
              >
                🧪 反相抵消复现验证 (Null Test)
              </button>
            </div>
          </div>

          {qcReport && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 12 }}>
              <div className="metric-card">
                <span style={{ fontSize: 11.5, color: "var(--muted)" }}>体检结论</span>
                <strong style={{ fontSize: 18, color: qcReport.passed ? "var(--emerald)" : "var(--rose)" }}>
                  {qcReport.passed ? "✅ PASSED" : "❌ BLOCKED"}
                </strong>
                <span style={{ fontSize: 11.5 }}>分轨互相关偏移：{qcReport.stemsCheck.alignmentOffsetSamples} smp</span>
              </div>
              <div className="metric-card">
                <span style={{ fontSize: 11.5, color: "var(--muted)" }}>Integrated LUFS / LRA</span>
                <strong style={{ fontSize: 18 }}>{qcReport.masterInfo.integratedLufs ?? "-"} LUFS</strong>
                <span style={{ fontSize: 11.5 }}>动态范围 LRA：{qcReport.masterInfo.lraLu ?? "-"} LU</span>
              </div>
              <div className="metric-card">
                <span style={{ fontSize: 11.5, color: "var(--muted)" }}>双重真峰值 (母带 / Opus)</span>
                <strong style={{ fontSize: 18 }}>{qcReport.masterInfo.truePeakDbtp ?? "-"} dBTP</strong>
                <span style={{ fontSize: 11.5 }}>Opus 预览流：{qcReport.opusPreview.truePeakDbtp ?? "-"} dBTP</span>
              </div>
              <div className="metric-card">
                <span style={{ fontSize: 11.5, color: "var(--muted)" }}>PLR & 瞬态响度峰值</span>
                <strong style={{ fontSize: 18 }}>PLR {qcReport.masterInfo.plrLu ?? "-"} LU</strong>
                <span style={{ fontSize: 11.5 }}>
                  M-Max {qcReport.masterInfo.maxMomentaryLufs ?? "-"} / S-Max {qcReport.masterInfo.maxShortTermLufs ?? "-"}
                </span>
              </div>
              <div className="metric-card">
                <span style={{ fontSize: 11.5, color: "var(--muted)" }}>单声道相位相关性 & DC</span>
                <strong
                  style={{
                    fontSize: 18,
                    color: (qcReport.masterInfo.monoPhaseCorrelation ?? 1) < 0 ? "var(--rose)" : "var(--emerald)",
                  }}
                >
                  ρ = {qcReport.masterInfo.monoPhaseCorrelation ?? "-"}
                </strong>
                <span style={{ fontSize: 11.5 }}>DC Offset：{qcReport.masterInfo.dcOffset}</span>
              </div>
            </div>
          )}

          {qcReport && ((qcReport.blockers?.length ?? 0) > 0 || (qcReport.warnings?.length ?? 0) > 0) && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {(qcReport.blockers ?? []).map((b: string, idx: number) => (
                <div key={`b-${idx}`} className="alert alert-blocker">
                  ❌ <strong>[阻断]</strong> {b}
                </div>
              ))}
              {(qcReport.warnings ?? []).map((w: string, idx: number) => (
                <div key={`w-${idx}`} className="alert">
                  ⚠️ <strong>[提示]</strong> {w}
                </div>
              ))}
            </div>
          )}

          {nullTestReport && (
            <div className="alert alert-ok">
              🧪 <strong>Null Test 复现校验</strong>：残差 RMS = <code>{nullTestReport.residualRmsDb} dBFS</code> ·
              阈值 <code>{nullTestReport.thresholdDb} dBFS</code> →{" "}
              <strong>{nullTestReport.reproduciblePassed ? "🥇 通过" : "⚠️ 超标"}</strong>
            </div>
          )}
        </div>
      )}

      {/* ==================== STAGE 4: PUBLIC SHOWCASE & RELEASE ==================== */}
      {studioMode === "expert" && tab === "showcase" && (
        <div className="panel">
          <h2 style={{ fontSize: 17 }}>🌐 阶段 4 · 多轨 Opus 公开作品展厅与下载包编译</h2>
          <p style={{ fontSize: 12.5, color: "var(--muted)" }}>
            将成品自动转码为 <code>160k Opus</code>（带 RFC 7845 pre-skip 零偏移锁相），生成支持在线分轨 Solo/Mute、乐理解剖和 3 套合规 ZIP 下载包的纯静态作品集网页。
          </p>
          <div className="row">
            <input
              className="input"
              style={{ minWidth: 320 }}
              placeholder="可选：S3 / Cloudflare R2 / 国内 COS 公共前缀 URL"
              value={storageBaseUrl}
              onChange={(e) => setStorageBaseUrl(e.target.value)}
            />
            <button
              className="btn btn-gold"
              disabled={!token}
              onClick={() => void buildStaticShowcase()}
            >
              🚀 编译作品展厅 + 专辑目录
            </button>
            {showcaseUrl && (
              <a className="btn btn-primary" href={showcaseUrl} target="_blank" rel="noopener noreferrer">
                ✨ 打开单曲展厅 ↗
              </a>
            )}
            {albumUrl && (
              <a className="btn" href={albumUrl} target="_blank" rel="noopener noreferrer">
                💿 打开专辑目录 ↗
              </a>
            )}
          </div>
        </div>
      )}

      {/* 36+ Real Instruments & Local .sf2 SoundFont Hub */}
      {referenceOpen && (
        <ReferenceDeconstructorModal
          project={project}
          canApply={!handoff.compositionFrozen && !agentBusy}
          onClose={() => setReferenceOpen(false)}
          onApplyReferenceOriginal={handleApplyReferenceOriginal}
        />
      )}
      <InstrumentHubModal
        open={instrumentHubOpen}
        externalSf2BankId={externalSf2BankId}
        layers={project.layers}
        initialTargetLayerId={currentLayer.id}
        onClose={() => setInstrumentHubOpen(false)}
        onAssignInstrument={(layerId, instrumentId, displayName) => {
          handleUpdateMidiTrack(layerId, { instrumentId });
          showToast(
            instrumentId
              ? `🎻 已为音轨装配真实音源：${displayName}`
              : `✓ 已恢复跟随全局音色`,
          );
        }}
        onToast={showToast}
      />

      {/* Unified Floating Bottom Toast */}
      {toastMsg && <div className="toast">{toastMsg}</div>}
    </div>
  );
}
