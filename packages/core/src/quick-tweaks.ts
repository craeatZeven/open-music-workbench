import { Chord, Note } from "tonal";
import {
  fixAvoidNotesInSection,
  runMusicAgentPrompt,
  type AgentActionResult,
  type StudioSoundPalette,
} from "./agent.js";
import {
  composeFullSongByGenre,
  matchGenreFromPrompt,
  type AllGenreId,
  type GenreBlueprint,
} from "./genres-catalog.js";
import {
  developSectionArrangement,
  generateMotifInSection,
  getAllSectionTickBounds,
  getSectionTickBounds,
  type MotifContour,
  type MotifDensity,
} from "./motif.js";
import {
  OmpProjectSchema,
  type ChordEvent,
  type MusicalMode,
  type NoteEvent,
  type OmpProject,
  type SectionSpec,
} from "./schema.js";
import { analyzeProjectTheory } from "./theory.js";

/**
 * Ordered modal brightness spectrum from darkest to brightest.
 */
export const MODAL_BRIGHTNESS_ORDER: MusicalMode[] = [
  "phrygian",
  "minor",
  "dorian",
  "mixolydian",
  "major",
  "lydian",
];

const MODE_PLAIN_COLOR: Record<MusicalMode, { plain: string; pro: string }> = {
  phrygian: {
    plain: "深邃幽暗，带着神秘与庄严的压迫感",
    pro: "Phrygian 弗里吉亚调式（特征音 b2 小二度），常用于教堂、暗黑奇幻与 Boss 序幕。",
  },
  minor: {
    plain: "温柔忧伤，像雨夜或回忆里的叹息",
    pro: "Natural Minor 自然小调（b3/b6/b7），营造克制抒情与叙事张力。",
  },
  dorian: {
    plain: "神秘中透着微光，像踏入未知的奇幻森林",
    pro: "Dorian 多利亚调式（小三度 + 明亮大六度，标志性 im7 → IV 进行），游戏探索原声首选。",
  },
  mixolydian: {
    plain: "开阔豪爽，带着远行与冒险的阳光感",
    pro: "Mixolydian 混合利底亚调式（大三度 + 降七度 b7），避免传统属七收束，富有旷野动感。",
  },
  major: {
    plain: "温暖明朗，像晴天微风拂过的小镇日常",
    pro: "Ionian 自然大调，结合 IVmaj7 / V / iiim7 / vim7 功能进行，明亮舒展。",
  },
  lydian: {
    plain: "澄澈空灵，带着仰望星空般的梦幻漂浮感",
    pro: "Lydian 利底亚调式（特征音 #4 增四度），电影与科幻配乐中制造悬浮奇迹感的核心色彩。",
  },
  "pentatonic-major": {
    plain: "清雅留白，带着东方山水与东方古风韵味",
    pro: "大调五声音阶（宫商角徵羽，无半音冲突），天然顺耳、极具东方器乐意境。",
  },
  "pentatonic-minor": {
    plain: "空灵沉静，带一点孤侠与古风苍凉感",
    pro: "小调五声音阶（羽调式五声），留白感强，适配竹林、古刹与静谧战斗前奏。",
  },
  "harmonic-minor": {
    plain: "戏剧张力拉满，带古典悲壮、探戈激情或金属史诗感",
    pro: "和声小调（Harmonic Minor，含升高导音 7 与增二度 b6→7），重金属、探戈、UK Drill 与魔王 Boss 战核心音阶。",
  },
  "phrygian-dominant": {
    plain: "强烈异域燃感，带着大漠、弗拉门戈与反派史诗气息",
    pro: "弗里吉亚属调式（Phrygian Dominant / Hijaz，含 b2→3 增二度），适合史诗反派、世界融合与交响金属。",
  },
  "miyako-bushi": {
    plain: "幽玄和风，带着京都古社、樱雪与日系器乐气韵",
    pro: "日本都节音阶（Miyako-bushi，1-b2-4-5-b6），靠小二度与四度悬置呈现纯正和风，禁用西式 V7→I 功能套路。",
  },
};

const MODE_CHORD_TEMPLATES: Record<MusicalMode, Array<{ semitone: number; suffix: string }>> = {
  phrygian: [
    { semitone: 0, suffix: "m" },
    { semitone: 1, suffix: "maj7" },
    { semitone: 10, suffix: "m7" },
    { semitone: 0, suffix: "m" },
  ],
  minor: [
    { semitone: 0, suffix: "m9" },
    { semitone: 8, suffix: "maj7" },
    { semitone: 5, suffix: "m7" },
    { semitone: 7, suffix: "sus4" },
  ],
  dorian: [
    { semitone: 0, suffix: "m7" },
    { semitone: 5, suffix: "7" },
    { semitone: 10, suffix: "maj7" },
    { semitone: 0, suffix: "m9" },
  ],
  mixolydian: [
    { semitone: 0, suffix: "add9" },
    { semitone: 10, suffix: "maj7" },
    { semitone: 5, suffix: "add9" },
    { semitone: 0, suffix: "add9" },
  ],
  major: [
    { semitone: 5, suffix: "maj7" },
    { semitone: 7, suffix: "add9" },
    { semitone: 4, suffix: "m7" },
    { semitone: 9, suffix: "m9" },
  ],
  lydian: [
    { semitone: 0, suffix: "maj7" },
    { semitone: 2, suffix: "add9" },
    { semitone: 4, suffix: "m7" },
    { semitone: 0, suffix: "maj9" },
  ],
  "pentatonic-major": [
    { semitone: 0, suffix: "add9" },
    { semitone: 9, suffix: "m7" },
    { semitone: 5, suffix: "maj7" },
    { semitone: 7, suffix: "sus4" },
  ],
  "pentatonic-minor": [
    { semitone: 0, suffix: "m7" },
    { semitone: 10, suffix: "add9" },
    { semitone: 5, suffix: "m7" },
    { semitone: 0, suffix: "m9" },
  ],
  "harmonic-minor": [
    { semitone: 0, suffix: "m" },
    { semitone: 5, suffix: "m" },
    { semitone: 8, suffix: "maj7" },
    { semitone: 7, suffix: "7" },
  ],
  "phrygian-dominant": [
    { semitone: 0, suffix: "" },
    { semitone: 1, suffix: "" },
    { semitone: 10, suffix: "m" },
    { semitone: 0, suffix: "" },
  ],
  "miyako-bushi": [
    { semitone: 0, suffix: "sus4" },
    { semitone: 1, suffix: "maj7" },
    { semitone: 5, suffix: "sus2" },
    { semitone: 0, suffix: "sus4" },
  ],
};

const SHARP_NOTES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

/**
 * Deterministic lightweight hash of a section's musical contents (section meta, chords, and notes).
 * Used by sidecar `sectionLocks` so Quick Mode tweaks respect sections hand-edited in Expert Mode.
 */
export function computeSectionContentHash(project: OmpProject, sectionId: string): string {
  const bounds = getAllSectionTickBounds(project).find((b) => b.section.id === sectionId);
  if (!bounds) return "";
  const chords = project.chords
    .filter((c) => c.startTick >= bounds.startTick && c.startTick < bounds.endTick)
    .map((c) => `${c.symbol}@${c.startTick}:${c.durationTicks}`);
  const notes = project.layers.map((l) =>
    l.notes
      .filter((n) => n.startTick >= bounds.startTick && n.startTick < bounds.endTick)
      .map((n) => `${l.role}:${n.midi}@${n.startTick}:${n.durationTicks}:${n.velocity}`)
      .join(","),
  );
  const raw = JSON.stringify({
    s: bounds.section,
    c: chords,
    n: notes,
  });
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/**
 * Estimates total playback duration of an `OmpProject` in seconds.
 */
export function getProjectDurationSeconds(project: OmpProject): number {
  const bounds = getAllSectionTickBounds(project);
  const totalTicks = bounds[bounds.length - 1]?.endTick ?? project.ppq * 16;
  return (totalTicks / project.ppq) * (60 / Math.max(20, project.bpm));
}

export interface QuickComposeResult extends AgentActionResult {
  autoFixedAvoidCount: number;
  plainReason: string;
  proReason: string;
  matchedGenre?: GenreBlueprint;
}

/**
 * Composes a complete multi-section song directly from one of the 16 industry GenreBlueprints.
 */
export function quickComposeByGenre(
  baseProject: OmpProject,
  genreId: AllGenreId,
  seed: number,
  options?: { title?: string },
): QuickComposeResult {
  const res = composeFullSongByGenre(baseProject, genreId, seed, options);
  const firstSec = res.project.sections[0];
  const modeDesc = firstSec ? MODE_PLAIN_COLOR[firstSec.keyMode] : MODE_PLAIN_COLOR.major;
  const plainReason = `已按「${res.genre.name}」行业法则生成 ${res.project.sections.length} 段曲式（${res.project.sections.map((s) => s.name).join(" → ")}）：${res.genre.craftSummary}`;
  const proReason = `${res.summary} · ${modeDesc.pro} · 避坑提示：${res.genre.antiPitfalls[0]}`;

  return {
    project: res.project,
    reply: plainReason,
    appliedSummary: `✨ ${res.genre.icon} ${res.genre.shortLabel}（${res.project.bpm} BPM · ${res.project.sections.length} 段）`,
    focusSectionId: res.project.sections[0]?.id,
    recommendedPalette: res.genre.defaultPalette,
    recommendedReverb: res.genre.defaultReverb,
    autoPlayMode: "full",
    autoFixedAvoidCount: res.autoFixedAvoidCount,
    plainReason,
    proReason,
    matchedGenre: res.genre,
  };
}

/**
 * Runs the standard 4-step composition workflow for a one-click idea prompt:
 * 1) Multi-section structure -> 2) Mode & chords -> 3) 4-layer melody/harmony/bass/pulse -> 4) Avoid-note cleanup.
 * Automatically routes explicit genre requests (Rock, Metal, EDM, Trap, Jazz, R&B, Synthwave, Tango, Guofeng, etc.)
 * through the 16-genre industry craft catalog while preserving 3-act scene director flows.
 */
export function quickComposeFromIdea(
  baseProject: OmpProject,
  ideaPrompt: string,
  seed: number,
): QuickComposeResult {
  const activeId = baseProject.sections[0]?.id ?? "sec-intro";
  const prompt = ideaPrompt.trim() || "治愈温暖的三段式钢琴探索曲";

  // Check if user requested one of the 16 explicit music genres (unless explicitly asking for legacy forest/church 3-act scenes)
  const isLegacyScene = /森林|教堂|废墟|新手村/.test(prompt);
  const matchedGenre = isLegacyScene ? null : matchGenreFromPrompt(prompt);
  if (matchedGenre) {
    const customTitle = prompt.length <= 16 ? prompt : `${matchedGenre.shortLabel} · ${prompt.slice(0, 10)}`;
    return quickComposeByGenre(baseProject, matchedGenre.id, seed, { title: customTitle });
  }

  // Encourage 3-act arc if the user gives a short scene prompt so one-click results feel complete
  const enrichedPrompt =
    prompt.length <= 18 && !/段|尾声|安静|燃|高潮|流动/.test(prompt)
      ? `${prompt} 三段式配乐`
      : prompt;

  const directed = runMusicAgentPrompt(baseProject, activeId, enrichedPrompt, seed);

  // Step 4 of standard pipeline: automatically soften any avoid-note half-step clashes across all sections
  let polished = directed.project;
  let totalFixed = 0;
  for (const sec of polished.sections) {
    const fixed = fixAvoidNotesInSection(polished, sec.id);
    polished = fixed.project;
    totalFixed += fixed.fixedCount;
  }

  const firstSec = polished.sections[0];
  const modeDesc = firstSec ? MODE_PLAIN_COLOR[firstSec.keyMode] : MODE_PLAIN_COLOR.major;
  const plainReason = `已按标准配乐流程生成 ${polished.sections.length} 个段落（${polished.sections.map((s) => s.name).join(" → ")}），色彩${modeDesc.plain}${totalFixed > 0 ? `，并自动柔化了 ${totalFixed} 处刺耳音` : ""}。`;
  const proReason = `${directed.reply}（主调：${firstSec?.keyTonic ?? "C"} ${firstSec?.keyMode ?? "major"}，BPM ${polished.bpm}，自动避免音修复 ${totalFixed} 处）`;

  return {
    ...directed,
    project: OmpProjectSchema.parse(polished),
    autoFixedAvoidCount: totalFixed,
    plainReason,
    proReason,
  };
}

function rebuildSectionForMode(
  project: OmpProject,
  sectionId: string,
  nextMode: MusicalMode,
  seed: number,
): OmpProject {
  const bounds = getSectionTickBounds(project, sectionId);
  const tonic = bounds.section.keyTonic;
  const tonicChroma = Note.chroma(tonic);
  const baseChroma = typeof tonicChroma === "number" && Number.isFinite(tonicChroma) ? tonicChroma : 0;
  const template = MODE_CHORD_TEMPLATES[nextMode] ?? MODE_CHORD_TEMPLATES.major;
  const ticksPerBar = bounds.barTicks;
  const eighthTicks = Math.round(project.ppq / 2);
  const stepsPerBar = Math.max(2, Math.round(ticksPerBar / eighthTicks));

  const newChords: ChordEvent[] = [];
  const newHarmony: NoteEvent[] = [];
  const newBass: NoteEvent[] = [];

  for (let bar = 0; bar < bounds.section.barCount; bar++) {
    const deg = template[bar % template.length]!;
    const rootPc = SHARP_NOTES[(baseChroma + deg.semitone) % 12] ?? "C";
    const symbol = `${rootPc}${deg.suffix}`;
    const barTick = bounds.startTick + bar * ticksPerBar;

    newChords.push({
      id: `ch-${sectionId}-m-${bar + 1}`,
      symbol,
      startTick: barTick,
      durationTicks: ticksPerBar,
      comment: `${nextMode} 色彩和弦`,
    });

    const parsed = Chord.get(symbol);
    const pcs = parsed.notes.length > 0 ? parsed.notes : [rootPc];
    const bassMidi = Math.max(33, Math.min(52, Note.midi(`${rootPc}2`) ?? 40));
    newBass.push({
      id: `qb-${sectionId}-${bar}`,
      midi: bassMidi,
      startTick: barTick,
      durationTicks: ticksPerBar,
      velocity: 78,
    });

    const voicing = pcs
      .slice(0, 4)
      .map((pc, idx) => Note.midi(`${pc}${idx === 0 ? 3 : 4}`) ?? 60 + idx * 3)
      .sort((a, b) => a - b);

    // Check if existing harmony in this section was flowing (multiple notes per bar)
    const oldHarmCount =
      project.layers
        .find((l) => l.role === "harmony")
        ?.notes.filter((n) => n.startTick >= bounds.startTick && n.startTick < bounds.endTick).length ?? 0;
    const isFlowing = oldHarmCount > bounds.section.barCount * 5;

    if (isFlowing) {
      for (let s = 0; s < stepsPerBar; s++) {
        newHarmony.push({
          id: `qh-${sectionId}-${bar}-${s}`,
          midi: voicing[s % voicing.length] ?? 60,
          startTick: barTick + s * eighthTicks,
          durationTicks: eighthTicks,
          velocity: 68 + (s % 2 === 0 ? 6 : 0),
        });
      }
    } else {
      voicing.forEach((midi, idx) => {
        newHarmony.push({
          id: `qh-${sectionId}-${bar}-${idx}`,
          midi,
          startTick: barTick,
          durationTicks: ticksPerBar,
          velocity: 66,
        });
      });
    }
  }

  let updated: OmpProject = {
    ...project,
    sections: project.sections.map((s) =>
      s.id === sectionId ? { ...s, keyMode: nextMode } : s,
    ),
    chords: [
      ...project.chords.filter((c) => c.startTick < bounds.startTick || c.startTick >= bounds.endTick),
      ...newChords,
    ].sort((a, b) => a.startTick - b.startTick),
    layers: project.layers.map((l) => {
      const outside = l.notes.filter((n) => n.startTick < bounds.startTick || n.startTick >= bounds.endTick);
      if (l.role === "harmony") return { ...l, notes: [...outside, ...newHarmony] };
      if (l.role === "bass") return { ...l, notes: [...outside, ...newBass] };
      return l;
    }),
  };

  const contour: MotifContour =
    nextMode === "lydian" || nextMode === "major"
      ? "ascending"
      : nextMode === "phrygian" || nextMode === "minor"
        ? "descending"
        : "arch";
  updated = generateMotifInSection(updated, sectionId, {
    contour,
    density: "lyrical",
    seed,
    velocity: 82,
  });
  return fixAvoidNotesInSection(updated, sectionId).project;
}

export interface QuickTweakOutcome {
  project: OmpProject;
  changedSectionIds: string[];
  skippedLockedIds: string[];
  summary: string;
  recommendedReverb?: number;
}

/**
 * Shifts the modal brightness of unlocked sections brighter or darker while respecting `lockedSectionIds`.
 */
export function shiftProjectMood(
  project: OmpProject,
  direction: "brighter" | "darker",
  lockedSectionIds: ReadonlySet<string>,
  seed = 1,
): QuickTweakOutcome {
  let updated = project;
  const changedSectionIds: string[] = [];
  const skippedLockedIds: string[] = [];
  let targetModeLabel = "";

  for (let i = 0; i < project.sections.length; i++) {
    const sec = project.sections[i]!;
    if (lockedSectionIds.has(sec.id)) {
      skippedLockedIds.push(sec.id);
      continue;
    }
    const curMode =
      sec.keyMode === "pentatonic-major"
        ? "major"
        : sec.keyMode === "pentatonic-minor"
          ? "minor"
          : sec.keyMode;
    const idx = Math.max(0, MODAL_BRIGHTNESS_ORDER.indexOf(curMode));
    const nextIdx =
      direction === "brighter"
        ? Math.min(MODAL_BRIGHTNESS_ORDER.length - 1, idx + 1)
        : Math.max(0, idx - 1);
    const nextMode = MODAL_BRIGHTNESS_ORDER[nextIdx]!;
    targetModeLabel = MODE_PLAIN_COLOR[nextMode].plain;
    updated = rebuildSectionForMode(updated, sec.id, nextMode, seed + i * 7);
    changedSectionIds.push(sec.id);
  }

  return {
    project: OmpProjectSchema.parse(updated),
    changedSectionIds,
    skippedLockedIds,
    summary:
      changedSectionIds.length === 0
        ? "所有段落均处于精修保护状态，未做改动"
        : direction === "brighter"
          ? `情绪调亮：${targetModeLabel}`
          : `情绪调暗：${targetModeLabel}`,
  };
}

/**
 * Adjusts overall energy (BPM + texture/dynamics + drum presence) on unlocked sections.
 */
export function shiftProjectEnergy(
  project: OmpProject,
  direction: "calmer" | "intense",
  lockedSectionIds: ReadonlySet<string>,
): QuickTweakOutcome {
  const bpmDelta = direction === "intense" ? 12 : -10;
  let updated: OmpProject = {
    ...project,
    bpm: Math.max(60, Math.min(168, Math.round(project.bpm + bpmDelta))),
    layers: project.layers.map((l) =>
      l.role === "drums" ? { ...l, muted: direction === "calmer" ? true : false } : l,
    ),
  };

  const changedSectionIds: string[] = [];
  const skippedLockedIds: string[] = [];

  for (const sec of updated.sections) {
    if (lockedSectionIds.has(sec.id)) {
      skippedLockedIds.push(sec.id);
      continue;
    }
    if (direction === "calmer") {
      updated = developSectionArrangement(updated, sec.id, "strip-to-quiet");
    } else {
      updated = developSectionArrangement(updated, sec.id, "arpeggiate-harmony");
      updated = developSectionArrangement(updated, sec.id, "swell-dynamics");
    }
    changedSectionIds.push(sec.id);
  }

  return {
    project: OmpProjectSchema.parse(updated),
    changedSectionIds,
    skippedLockedIds,
    recommendedReverb: direction === "calmer" ? 0.56 : 0.34,
    summary: direction === "calmer" ? "能量放松：节奏放缓、抽简伴奏更舒缓" : "能量推进：提速并转为流动推进织体",
  };
}

/**
 * Regenerates a single section's melody & phrasing cleanly without touching other sections.
 */
export function regenerateSingleSection(
  project: OmpProject,
  sectionId: string,
  seed: number,
): { project: OmpProject; sectionName: string } {
  const sec = project.sections.find((s) => s.id === sectionId) ?? project.sections[0]!;
  const contours: MotifContour[] = ["arch", "ascending", "floating", "descending"];
  const densities: MotifDensity[] = ["lyrical", "flowing", "sparse"];
  const contour = contours[Math.abs(seed) % contours.length]!;
  const density = densities[Math.abs(seed + 1) % densities.length]!;

  let updated = generateMotifInSection(project, sec.id, {
    contour,
    density,
    seed,
    velocity: 84,
  });
  updated = fixAvoidNotesInSection(updated, sec.id).project;
  return {
    project: OmpProjectSchema.parse(updated),
    sectionName: sec.name,
  };
}

export interface PlainRecipeRow {
  key: "structure" | "color" | "ensemble" | "polish";
  label: string;
  plainValue: string;
  proDetail: string;
}

/**
 * Builds the 4-row human-friendly "创作单" representing the underlying standard music pipeline.
 */
export function buildPlainRecipeSummary(
  project: OmpProject,
  paletteLabel: string,
  reverbMix: number,
  autoFixedAvoidCount = 0,
): PlainRecipeRow[] {
  const durSec = Math.round(getProjectDurationSeconds(project));
  const mins = Math.floor(durSec / 60);
  const secs = String(durSec % 60).padStart(2, "0");
  const secNames = project.sections.map((s) => s.name).join(" → ");
  const totalBars = project.sections.reduce((acc, s) => acc + s.barCount, 0);

  const firstSec: SectionSpec | undefined = project.sections[0];
  const modeInfo = firstSec ? MODE_PLAIN_COLOR[firstSec.keyMode] : MODE_PLAIN_COLOR.major;
  const chordPreview = project.chords
    .slice(0, 4)
    .map((c) => c.symbol)
    .join(" · ");

  const activeLayerNames: string[] = [];
  for (const role of ["melody", "harmony", "bass", "drums"] as const) {
    const l = project.layers.find((x) => x.role === role);
    if (l && !l.muted && l.notes.length > 0) {
      activeLayerNames.push(
        role === "melody" ? "主旋律" : role === "harmony" ? "和声伴奏" : role === "bass" ? "低音" : "轻打击",
      );
    }
  }

  const analysis = analyzeProjectTheory(project);
  const remainingAvoid = analysis.melodyNotes.filter((n) => n.chordRole === "avoid-note").length;
  const spaceDesc = reverbMix >= 0.55 ? "空旷大厅回声" : reverbMix >= 0.32 ? "柔和音乐厅混响" : "贴耳干爽质感";
  const polishPlain =
    remainingAvoid === 0
      ? autoFixedAvoidCount > 0
        ? `已自动柔化 ${autoFixedAvoidCount} 处冲突音 · ${spaceDesc} · ✓ 零版权可商用`
        : `旋律零刺耳冲突 · ${spaceDesc} · ✓ 零版权可商用`
      : `检测到 ${remainingAvoid} 处高张力音 · ${spaceDesc} · ✓ 零版权可商用`;

  return [
    {
      key: "structure",
      label: "结构",
      plainValue: `${secNames}（约 ${mins}:${secs}）`,
      proDetail: `共 ${project.sections.length} 段 / ${totalBars} 小节 · BPM ${project.bpm} · 拍号 ${firstSec?.timeSignature[0] ?? 4}/${firstSec?.timeSignature[1] ?? 4}`,
    },
    {
      key: "color",
      label: "色彩",
      plainValue: modeInfo.plain,
      proDetail: `主调 ${firstSec?.keyTonic ?? "C"} ${firstSec?.keyMode ?? "major"} · ${modeInfo.pro} 起手和弦：${chordPreview || "自由进行"}`,
    },
    {
      key: "ensemble",
      label: "编制",
      plainValue: `${paletteLabel} · ${activeLayerNames.join(" + ") || "静默"}`,
      proDetail: `四层标准编曲架构（旋律 / 和声 / 低音 / 打击），每轨独立可控并可导出多轨 MIDI`,
    },
    {
      key: "polish",
      label: "定妆",
      plainValue: polishPlain,
      proDetail: `混响干湿比 ${Math.round(reverbMix * 100)}% · 输出经防削波软限幅与 -1 dBFS 归一化 · MIT 零版权算法音源`,
    },
  ];
}

export const QUICK_IDEA_PRESETS: Array<{
  id: string;
  icon: string;
  label: string;
  prompt: string;
  paletteHint: StudioSoundPalette;
}> = [
  {
    id: "rainy-cafe",
    icon: "🌧️",
    label: "雨夜独行",
    prompt: "雨夜失落离别的温柔钢琴三段式配乐",
    paletteHint: "felt-piano",
  },
  {
    id: "misty-forest",
    icon: "🌲",
    label: "迷雾森林",
    prompt: "迷雾森林奇幻探索三段式配乐，空灵微光",
    paletteHint: "felt-piano",
  },
  {
    id: "eastern-bamboo",
    icon: "🏮",
    label: "古风竹林",
    prompt: "月夜古风竹林东方五声三段式配乐",
    paletteHint: "eastern-pluck",
  },
  {
    id: "abandoned-church",
    icon: "⛪",
    label: "深夜古刹",
    prompt: "深夜废弃教堂三段式配乐，前静后燃",
    paletteHint: "warm-strings",
  },
  {
    id: "epic-boss",
    icon: "⚔️",
    label: "史诗 Boss 战",
    prompt: "史诗 Boss 战 6/8 推进三段式战斗配乐",
    paletteHint: "warm-strings",
  },
  {
    id: "starry-scifi",
    icon: "🌌",
    label: "深空漫游",
    prompt: "深空星空漫游科幻氛围三段式配乐",
    paletteHint: "scifi-ambient",
  },
];
