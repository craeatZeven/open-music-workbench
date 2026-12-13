import { Chord, Note } from "tonal";
import { fixAvoidNotesInSection, type StudioSoundPalette } from "./agent.js";
import { MODE_INTERVALS } from "./theory.js";
import {
  generateMotifInSection,
  getAllSectionTickBounds,
  type MotifContour,
  type MotifDensity,
} from "./motif.js";
import {
  OmpProjectSchema,
  type ChordEvent,
  type LayerRole,
  type MusicalMode,
  type NoteEvent,
  type OmpProject,
  type SectionKind,
  type SectionSpec,
  type TrackEq,
  type TrackLayer,
} from "./schema.js";

/**
 * All 16 Industry-Standard Music Genres (synthesized from DeepSeek music-industry craft handbooks).
 * Covers Modern/Rhythm (8) + Cinematic/Game/Ethnic/Classical/World (8).
 */
export type AllGenreId =
  | "pop-modern"
  | "rock-alt"
  | "metal-symphonic"
  | "edm-house-future"
  | "synthwave-cyber"
  | "hiphop-trap-drill"
  | "rnb-neosoul-funk"
  | "jazz-bossa-folk"
  | "film-epic-trailer"
  | "jrpg-boss"
  | "chiptune-retro"
  | "guofeng-pentatonic"
  | "japan-anime-ost"
  | "classical-neoclassical"
  | "ambient-postrock"
  | "celtic-tango-world";

export type GenreCategoryId = "modern-rhythm" | "cinematic-world";

export interface GenreChordDegree {
  semitone: number;
  suffix: string;
  comment: string;
}

export interface GenreSectionBlueprint {
  kind: SectionKind;
  name: string;
  bars: number;
  /** Target section energy 0..1 driving addition/subtraction and dynamics */
  energy: number;
  /** Which 4-layer roles sound in this section (DS Law #1: Energy comes from subtraction) */
  activeRoles: LayerRole[];
  /** Progression variant for harmonic arc */
  progressionVariant: "main" | "contrast" | "climax";
  /** Melody register shift in semitones (DS Law #5: Chorus lifts +3..+5 or +12) */
  melodyLiftSemitones: number;
  contour: MotifContour;
  density: MotifDensity;
  /** Whether to add crash / open-hat / ride intensity lift */
  chorusDrumLift?: boolean;
}

export interface GenreDrumLane {
  midi: number;
  steps: number[]; // 0 = rest, 0.01..1.0 = velocity fraction
}

export interface GenreDrumRoll {
  atStep: number;
  midi: number;
  subdivisions: number; // e.g. 2 (32nd notes inside a 16th slot)
  fromVel: number;
  toVel: number;
}

export interface GenreDrumGroove {
  grid: 16 | 12;
  /** 0..0.33 (DS Law #7: 0.33 strictly Jazz, 0.14-0.20 Boom-Bap/Neo-Soul, 0-0.06 Pop/Funk) */
  swing: number;
  lanes: GenreDrumLane[];
  rolls?: GenreDrumRoll[];
}

export type GenreBassStyle =
  | "pop-octave"
  | "rock-pick-8th"
  | "metal-chug-16th"
  | "edm-offbeat-sidechain"
  | "synthwave-16th-octave"
  | "trap-808-sub"
  | "funk-slap-16th"
  | "jazz-walking"
  | "bossa-anticipated"
  | "tango-marcato"
  | "orchestral-pedal"
  | "chiptune-triangle"
  | "celtic-6-8-drone"
  | "classical-alberti-root";

export type GenreHarmonyStyle =
  | "pop-syncopated"
  | "power-chords"
  | "supersaw-wide"
  | "synth-pad-arp"
  | "trap-sparse-bell"
  | "neosoul-rootless-9th"
  | "jazz-comping-rootless"
  | "bossa-clave-comp"
  | "spiccato-16th"
  | "chiptune-arp-16th"
  | "quartal-guofeng"
  | "alberti-classical"
  | "ambient-sustained"
  | "tango-habanera";

export interface GenreTrackMixSpec {
  /** e.g. "gm:distortion_guitar" or "synth:rock-kit" */
  instrumentId: string;
  label: string;
  pan: number;
  gain: number;
  reverbSend: number;
  eq: TrackEq;
}

export interface GenreBlueprint {
  id: AllGenreId;
  category: GenreCategoryId;
  icon: string;
  name: string;
  shortLabel: string;
  subgenres: string;
  bpmRange: [number, number];
  defaultBpm: number;
  timeSignature: [number, 2 | 4 | 8 | 16];
  swing: number;
  defaultTonic: string;
  defaultMode: MusicalMode;
  defaultPalette: StudioSoundPalette;
  defaultReverb: number;
  keywords: string[];
  form: GenreSectionBlueprint[];
  progressions: {
    main: GenreChordDegree[];
    contrast: GenreChordDegree[];
    climax: GenreChordDegree[];
  };
  drumGroove: GenreDrumGroove;
  bassStyle: GenreBassStyle;
  harmonyStyle: GenreHarmonyStyle;
  trackMix: Record<LayerRole, GenreTrackMixSpec>;
  craftSummary: string;
  antiPitfalls: [string, string];
  freeLibrariesHint: string;
}

/**
 * Orchestral Low Interval Limits (minimum MIDI note for the lower note of each interval).
 * Below C2 (36) only root, fifth, and octave are clean; prevents low-mid mud automatically.
 */
export const LOW_INTERVAL_LIMITS: Record<
  "m2" | "M2" | "m3" | "M3" | "P4" | "TT" | "P5" | "m6" | "M6" | "m7" | "M7" | "P8",
  { semitones: number; minLowerMidi: number; noteName: string }
> = {
  m2: { semitones: 1, minLowerMidi: 48, noteName: "C3" },
  M2: { semitones: 2, minLowerMidi: 48, noteName: "C3" },
  m3: { semitones: 3, minLowerMidi: 45, noteName: "A2" },
  M3: { semitones: 4, minLowerMidi: 43, noteName: "G2" },
  P4: { semitones: 5, minLowerMidi: 41, noteName: "F2" },
  TT: { semitones: 6, minLowerMidi: 42, noteName: "F#2" },
  P5: { semitones: 7, minLowerMidi: 40, noteName: "E2" },
  m6: { semitones: 8, minLowerMidi: 38, noteName: "D2" },
  M6: { semitones: 9, minLowerMidi: 36, noteName: "C2" },
  m7: { semitones: 10, minLowerMidi: 33, noteName: "A1" },
  M7: { semitones: 11, minLowerMidi: 31, noteName: "G1" },
  P8: { semitones: 12, minLowerMidi: 24, noteName: "C1" },
};

/**
 * Audience-perspective Symphony Orchestra Stage Panning (-1 left to +1 right).
 */
export const ORCHESTRAL_STAGE_PAN = {
  violin_1: -0.58,
  violin_2: -0.26,
  viola: 0.04,
  cello: 0.34,
  contrabass: 0.54,
  harp: -0.72,
  piano: -0.24,
  flute: -0.16,
  oboe: -0.04,
  clarinet: 0.1,
  bassoon: 0.22,
  french_horn: -0.18,
  trumpet: 0.3,
  trombone: 0.16,
  tuba: 0.36,
  timpani: -0.4,
  taiko: 0.0,
  cymbals: 0.5,
  choir: 0.08,
} as const;

/**
 * 16-point orchestral expression (CC11) & vibrato/dynamics (CC1) templates.
 */
export const ORCHESTRAL_CC_CURVES = {
  stringBreath: [40, 52, 66, 80, 94, 106, 112, 104, 92, 80, 70, 62, 56, 52, 48, 44],
  brassCrescendo: [24, 32, 44, 58, 72, 86, 100, 112, 120, 127, 127, 124, 118, 110, 96, 80],
  woodwindTaper: [88, 94, 100, 96, 90, 84, 76, 68, 60, 52, 44, 36, 28, 20, 14, 8],
  padSwell: [60, 66, 74, 82, 88, 92, 94, 92, 86, 78, 70, 64, 60, 58, 58, 60],
  choirBreath: [50, 62, 78, 90, 98, 102, 96, 84, 72, 62, 54, 48, 44, 40, 38, 42],
} as const;

/**
 * Ten Cross-Genre Anti-Mediocrity Laws distilled from professional production craft.
 */
export const CROSS_GENRE_PRODUCTION_LAWS: readonly string[] = [
  "能量来自减法：想让副歌或 Drop 更炸，先在主歌/桥段抽掉一轨，而不是无脑叠层。",
  "每首歌只有一个主角音色：金属=失真吉他、EDM=Supersaw、Trap=808、国风=笛/二胡，其余全部让位。",
  "低频主权唯一性：Kick、Sub 与 Bass 在 40–70Hz 必须错位或侧链避让，绝不同时满载互撞。",
  "120Hz 以下严格单声道：Kick / Snare / Sub Bass 永远居中（Pan = 0），保证低频凝聚不散。",
  "副歌抬升三件套：旋律抬高 3–5 半音或八度 + 声场拉宽 + 新增只属于副歌的声部。",
  "Ghost Note 决定律动真假：Pop 15 位轻军鼓、Funk 7/15 位鬼音、Drill 11 位切分是去 MIDI 味核心。",
  "Swing 不可一刀切：0.33 只属于爵士三连，0.14–0.20 属于 Boom-Bap/Neo-Soul，摇滚/金属/EDM 保持 0。",
  "严格遵守低音音程下限（Low Interval Limits）：C3 以下禁密集小二度/大二度，C2 以下只留根音与五度。",
  "混响必须分层而非全局同值：鼓 0.05–0.15、主奏 0.20–0.28、弦乐/Pad 0.32–0.55，立体景深自然立起。",
  "每 4–8 小节必须有一个音乐事件：加花、留白一拍、和声借用或配器切换，杜绝机械无限循环。",
] as const;

const PITCH_NAMES_SHARP = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

/**
 * Enforces Low Interval Limits on a chord voicing so dense 2nds/3rds never sit in muddy bass octaves.
 * Pure & deterministic: lifts offending upper chord tones by 1 octave cleanly.
 */
export function enforceLowIntervalLimit(midis: readonly number[]): number[] {
  if (midis.length <= 1) return [...midis];
  const sorted = [...midis].sort((a, b) => a - b);
  const limitsBySemitone = new Map<number, number>(
    Object.values(LOW_INTERVAL_LIMITS).map((entry) => [entry.semitones, entry.minLowerMidi]),
  );

  for (let i = 1; i < sorted.length; i += 1) {
    let safety = 0;
    while (safety < 3) {
      const lower = sorted[i - 1]!;
      const upper = sorted[i]!;
      const interval = upper - lower;
      const minLower = limitsBySemitone.get(interval);
      // Below C2(36): allow only P5(7) or >= P8(12)
      const muddyBelowC2 = lower < 36 && interval > 0 && interval < 12 && interval !== 7;
      const violatesLimit = minLower !== undefined && lower < minLower;
      if (!muddyBelowC2 && !violatesLimit) break;
      sorted[i] = Math.min(96, upper + 12);
      sorted.sort((a, b) => a - b);
      safety += 1;
    }
  }
  return Array.from(new Set(sorted)).sort((a, b) => a - b);
}

export interface LowIntervalViolation {
  layerId: string;
  startTick: number;
  lowerMidi: number;
  upperMidi: number;
  intervalSemitones: number;
  detail: string;
}

/**
 * Audits an OmpProject for low-register interval collisions (muddy chords below Low Interval Limits).
 */
export function auditLowIntervalLimits(project: OmpProject): LowIntervalViolation[] {
  const violations: LowIntervalViolation[] = [];
  const limitsBySemitone = new Map<number, { minLowerMidi: number; noteName: string }>(
    Object.values(LOW_INTERVAL_LIMITS).map((e) => [
      e.semitones,
      { minLowerMidi: e.minLowerMidi, noteName: e.noteName },
    ]),
  );

  for (const layer of project.layers) {
    if (layer.role === "drums" || layer.muted) continue;
    const byTick = new Map<number, number[]>();
    for (const n of layer.notes) {
      const bucket = byTick.get(n.startTick) ?? [];
      bucket.push(n.midi);
      byTick.set(n.startTick, bucket);
    }
    for (const [startTick, pitches] of byTick.entries()) {
      if (pitches.length < 2) continue;
      const sorted = Array.from(new Set(pitches)).sort((a, b) => a - b);
      for (let i = 1; i < sorted.length; i += 1) {
        const lower = sorted[i - 1]!;
        const upper = sorted[i]!;
        const interval = upper - lower;
        const limit = limitsBySemitone.get(interval);
        if (limit && lower < limit.minLowerMidi) {
          violations.push({
            layerId: layer.id,
            startTick,
            lowerMidi: lower,
            upperMidi: upper,
            intervalSemitones: interval,
            detail: `${layer.name} 在低音区（MIDI ${lower}/${upper}）出现 ${interval} 半音密集音程（建议下限 ${limit.noteName}）`,
          });
        }
      }
    }
  }
  return violations;
}

/**
 * Complete 16-Genre Blueprint Catalog covering all major world & modern music traditions.
 */
export const ALL_GENRE_BLUEPRINTS: GenreBlueprint[] = [
  // ==================== CATEGORY 1: MODERN & RHYTHM (8) ====================
  {
    id: "pop-modern",
    category: "modern-rhythm",
    icon: "🎤",
    name: "现代流行 / C-Pop / J-Pop",
    shortLabel: "现代流行",
    subgenres: "Western Pop · 华语抒情 · J-Pop 王道 · Dance-Pop",
    bpmRange: [72, 148],
    defaultBpm: 112,
    timeSignature: [4, 4],
    swing: 0.02,
    defaultTonic: "C",
    defaultMode: "major",
    defaultPalette: "felt-piano",
    defaultReverb: 0.24,
    keywords: ["流行", "pop", "c-pop", "cpop", "j-pop", "jpop", "华语", "抒情", "情歌", "ballad", "副歌", "王道", "青春"],
    form: [
      { kind: "Intro", name: "前奏 · 钢琴铺陈", bars: 2, energy: 0.35, activeRoles: ["harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "floating", density: "sparse" },
      { kind: "Verse", name: "主歌 · 贴耳叙事", bars: 4, energy: 0.48, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "arch", density: "lyrical" },
      { kind: "PreChorus", name: "导歌 · 情绪蓄力", bars: 2, energy: 0.68, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "contrast", melodyLiftSemitones: 2, contour: "ascending", density: "flowing" },
      { kind: "Chorus", name: "副歌 · 记忆点爆发", bars: 4, energy: 0.92, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "climax", melodyLiftSemitones: 5, contour: "arch", density: "flowing", chorusDrumLift: true },
      { kind: "Outro", name: "尾奏 · 余温留白", bars: 2, energy: 0.3, activeRoles: ["harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "descending", density: "sparse" },
    ],
    progressions: {
      main: [
        { semitone: 5, suffix: "maj7", comment: "IVmaj7 王道开阔起点" },
        { semitone: 7, suffix: "7", comment: "V7 属七推进" },
        { semitone: 4, suffix: "m7", comment: "iii7 温柔中转" },
        { semitone: 9, suffix: "m7", comment: "vi7 青春感伤落点" },
      ],
      contrast: [
        { semitone: 2, suffix: "m7", comment: "ii7 蓄力抬升" },
        { semitone: 7, suffix: "sus4", comment: "Vsus4 副歌前悬置" },
      ],
      climax: [
        { semitone: 5, suffix: "maj7", comment: "IVmaj7 副歌打开" },
        { semitone: 7, suffix: "7", comment: "V7 强推" },
        { semitone: 4, suffix: "7", comment: "V7/vi 副属离调点火" },
        { semitone: 9, suffix: "m9", comment: "vi9 情绪释放" },
      ],
    },
    drumGroove: {
      grid: 16,
      swing: 0.03,
      lanes: [
        { midi: 36, steps: [1, 0, 0, 0, 0, 0, 0.58, 0, 0.95, 0, 0, 0, 0, 0, 0, 0] },
        { midi: 38, steps: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0.95, 0, 0, 0.22] },
        { midi: 42, steps: [0.75, 0, 0.42, 0, 0.7, 0, 0.42, 0, 0.75, 0, 0.45, 0, 0.7, 0, 0.5, 0.22] },
        { midi: 46, steps: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.55, 0] },
      ],
    },
    bassStyle: "pop-octave",
    harmonyStyle: "pop-syncopated",
    trackMix: {
      melody: { instrumentId: "gm:acoustic_grand_piano", label: "流行主旋律钢琴", pan: -0.08, gain: 1.0, reverbSend: 0.22, eq: { hpfHz: 110, lowDb: -1, midDb: 1.5, highDb: 1.5 } },
      harmony: { instrumentId: "gm:electric_guitar_clean", label: "清音吉他/和声垫", pan: 0.52, gain: 0.8, reverbSend: 0.26, eq: { hpfHz: 140, lowDb: -2, midDb: 0, highDb: 1 } },
      bass: { instrumentId: "gm:electric_bass_finger", label: "指弹电贝斯", pan: 0, gain: 0.96, reverbSend: 0.03, eq: { hpfHz: 32, lowDb: 2, midDb: 0, highDb: -1 } },
      drums: { instrumentId: "synth:acoustic-kit", label: "流行鼓组", pan: 0, gain: 0.95, reverbSend: 0.12, eq: { hpfHz: 35, lowDb: 1.5, midDb: 0, highDb: 1.5 } },
    },
    craftSummary: "王道进行 + V7/vi 副属点火，主歌窄而贴耳、副歌高五度且声场拉开，末拍 Ghost 军鼓去呆板。",
    antiPitfalls: [
      "主歌与副歌混响/宽度相同会导致「听不出副歌」，必须主歌干窄、副歌宽湿。",
      "切忌钢琴+吉他+弦乐同时挤在 200–400Hz，中低频只留一个主角和声。",
    ],
    freeLibrariesHint: "Salamander Grand Piano (SFZ) + VSCO2 CE 弦乐 (CC0) + DrumGizmo",
  },
  {
    id: "rock-alt",
    category: "modern-rhythm",
    icon: "🎸",
    name: "摇滚 / 另类摇滚 (Rock)",
    shortLabel: "摇滚乐队",
    subgenres: "Pop-Rock · Alt-Rock · Indie Rock · Classic Rock",
    bpmRange: [100, 160],
    defaultBpm: 124,
    timeSignature: [4, 4],
    swing: 0,
    defaultTonic: "E",
    defaultMode: "minor",
    defaultPalette: "felt-piano",
    defaultReverb: 0.14,
    keywords: ["摇滚", "rock", "乐队", "band", "吉他", "失真", "朋克", "punk", "alt", "indie", "热血", "燃"],
    form: [
      { kind: "Intro", name: "前奏 · 清音吉他琶音", bars: 2, energy: 0.5, activeRoles: ["harmony", "bass"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "ascending", density: "lyrical" },
      { kind: "Verse", name: "主歌 · 哑音推弦律动", bars: 4, energy: 0.56, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "arch", density: "lyrical" },
      { kind: "Chorus", name: "副歌 · 强力和弦炸裂", bars: 4, energy: 0.92, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "climax", melodyLiftSemitones: 5, contour: "ascending", density: "flowing", chorusDrumLift: true },
      { kind: "Bridge", name: "桥段 · 抽空半速蓄力", bars: 2, energy: 0.42, activeRoles: ["harmony", "melody"], progressionVariant: "contrast", melodyLiftSemitones: 0, contour: "floating", density: "sparse" },
      { kind: "Outro", name: "尾奏 · 摇滚定格收束", bars: 2, energy: 0.85, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "climax", melodyLiftSemitones: 5, contour: "descending", density: "lyrical", chorusDrumLift: true },
    ],
    progressions: {
      main: [
        { semitone: 0, suffix: "m", comment: "i 摇滚强力根基" },
        { semitone: 8, suffix: "", comment: "bVI 史诗推升" },
        { semitone: 3, suffix: "", comment: "bIII 开放展开" },
        { semitone: 10, suffix: "", comment: "bVII 摇滚全音回推" },
      ],
      contrast: [
        { semitone: 5, suffix: "m7", comment: "iv7 另类软化一瞬间" },
        { semitone: 10, suffix: "", comment: "bVII 蓄力引爆" },
      ],
      climax: [
        { semitone: 0, suffix: "m", comment: "i 副歌冲锋" },
        { semitone: 8, suffix: "", comment: "bVI 大场面" },
        { semitone: 3, suffix: "", comment: "bIII 宽阔" },
        { semitone: 10, suffix: "sus4", comment: "bVIIsus4 强张力回环" },
      ],
    },
    drumGroove: {
      grid: 16,
      swing: 0,
      lanes: [
        { midi: 36, steps: [1, 0, 0, 0, 0, 0, 0, 0, 0.95, 0, 0, 0, 0, 0, 0.82, 0] },
        { midi: 38, steps: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0.96, 0, 0, 0] },
        { midi: 42, steps: [0.82, 0, 0.48, 0, 0.78, 0, 0.48, 0, 0.82, 0, 0.48, 0, 0.78, 0, 0.55, 0] },
        { midi: 46, steps: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.62, 0] },
      ],
    },
    bassStyle: "rock-pick-8th",
    harmonyStyle: "power-chords",
    trackMix: {
      melody: { instrumentId: "gm:overdriven_guitar", label: "过载主音吉他", pan: 0.18, gain: 0.96, reverbSend: 0.14, eq: { hpfHz: 120, lowDb: -1, midDb: 2, highDb: 1.5 } },
      harmony: { instrumentId: "gm:distortion_guitar", label: "失真强力和弦吉他", pan: -0.68, gain: 0.84, reverbSend: 0.08, eq: { hpfHz: 105, lowDb: -1.5, midDb: 1.5, highDb: 1 } },
      bass: { instrumentId: "gm:electric_bass_pick", label: "拨片电贝斯", pan: 0, gain: 1.0, reverbSend: 0.02, eq: { hpfHz: 40, lowDb: 2, midDb: 1, highDb: 0 } },
      drums: { instrumentId: "synth:rock-kit", label: "摇滚真鼓", pan: 0, gain: 1.0, reverbSend: 0.14, eq: { hpfHz: 42, lowDb: 2, midDb: 0.5, highDb: 2 } },
    },
    craftSummary: "纯正强力和弦（1-5-8 省略三音防互调失真）+ 拨片贝斯 8 分趋近线 + 副歌 Ride/Crash 推进。",
    antiPitfalls: [
      "失真吉他绝不能按满 maj7 或低音区三度，互调失真会让整段变成一团噪泥。",
      "失真吉他必须高通 100Hz+ 并偏置声像，把 40–90Hz 留给 Kick 和拨片贝斯。",
    ],
    freeLibrariesHint: "Guitarix (GPL) + Karoryfer Shinyguitar + DrumGizmo CrocellKit",
  },
  {
    id: "metal-symphonic",
    category: "modern-rhythm",
    icon: "⚡",
    name: "重金属 / 交响金属 (Metal)",
    shortLabel: "重金属",
    subgenres: "Heavy Metal · Symphonic Metal · Power Metal · Neoclassical Metal",
    bpmRange: [120, 190],
    defaultBpm: 142,
    timeSignature: [4, 4],
    swing: 0,
    defaultTonic: "E",
    defaultMode: "harmonic-minor",
    defaultPalette: "warm-strings",
    defaultReverb: 0.22,
    keywords: ["金属", "metal", "重金属", "交响金属", "双踩", "death", "thrash", "power metal", "核", "暗黑摇滚"],
    form: [
      { kind: "Intro", name: "交响序幕 · 弦乐压阵", bars: 2, energy: 0.62, activeRoles: ["harmony", "bass"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "ascending", density: "lyrical" },
      { kind: "Verse", name: "主歌 · 16分双踩推进", bars: 4, energy: 0.72, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "descending", density: "flowing" },
      { kind: "Chorus", name: "史诗副歌 · 交响全开", bars: 4, energy: 0.98, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "climax", melodyLiftSemitones: 7, contour: "ascending", density: "flowing", chorusDrumLift: true },
      { kind: "Bridge", name: "新古典过门 · 半速喘息", bars: 2, energy: 0.48, activeRoles: ["harmony", "melody"], progressionVariant: "contrast", melodyLiftSemitones: 0, contour: "arch", density: "lyrical" },
      { kind: "Outro", name: "终极金属收束", bars: 2, energy: 1.0, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "climax", melodyLiftSemitones: 7, contour: "descending", density: "flowing", chorusDrumLift: true },
    ],
    progressions: {
      main: [
        { semitone: 0, suffix: "m", comment: "i 金属主根" },
        { semitone: 10, suffix: "", comment: "bVII 安达卢西亚下行" },
        { semitone: 8, suffix: "", comment: "bVI 史诗张力" },
        { semitone: 7, suffix: "7", comment: "V7 和声小调导音尖峰" },
      ],
      contrast: [
        { semitone: 5, suffix: "m", comment: "iv 深沉过渡" },
        { semitone: 1, suffix: "", comment: "bII Phrygian 锋利刺点" },
      ],
      climax: [
        { semitone: 0, suffix: "m", comment: "i 史诗齐奏" },
        { semitone: 8, suffix: "", comment: "bVI 宽广拉升" },
        { semitone: 5, suffix: "m", comment: "iv 悲壮" },
        { semitone: 7, suffix: "7", comment: "V7 强属爆发" },
      ],
    },
    drumGroove: {
      grid: 16,
      swing: 0,
      lanes: [
        { midi: 36, steps: [0.94, 0.72, 0.9, 0.7, 0.94, 0.72, 0.9, 0.7, 0.94, 0.72, 0.9, 0.7, 0.94, 0.72, 0.9, 0.7] },
        { midi: 38, steps: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0] },
        { midi: 52, steps: [0.95, 0, 0, 0, 0, 0, 0, 0, 0.85, 0, 0, 0, 0, 0, 0, 0] },
      ],
    },
    bassStyle: "metal-chug-16th",
    harmonyStyle: "power-chords",
    trackMix: {
      melody: { instrumentId: "gm:overdriven_guitar", label: "新古典主音吉他", pan: 0.25, gain: 0.96, reverbSend: 0.16, eq: { hpfHz: 130, lowDb: -1, midDb: 2.5, highDb: 2 } },
      harmony: { instrumentId: "gm:distortion_guitar", label: "重失真节奏吉他", pan: -0.78, gain: 0.86, reverbSend: 0.06, eq: { hpfHz: 110, lowDb: -2, midDb: 1.5, highDb: 1.5 } },
      bass: { instrumentId: "gm:electric_bass_pick", label: "16分强推贝斯", pan: 0, gain: 1.0, reverbSend: 0.0, eq: { hpfHz: 42, lowDb: 2, midDb: 1.5, highDb: 0.5 } },
      drums: { instrumentId: "synth:rock-kit", label: "双踩金属鼓组", pan: 0, gain: 1.0, reverbSend: 0.1, eq: { hpfHz: 40, lowDb: 2, midDb: 0, highDb: 2.5 } },
    },
    craftSummary: "和声小调 V7 导音 + 16分双踩交替力度（0.94/0.72防机枪感）+ HPF 110Hz 金属清晰度生死线。",
    antiPitfalls: [
      "节奏吉他 HPF 必须切到 110Hz，但别把 200–500Hz 全挖空否则变成铁丝感。",
      "双踩与贝斯在 50–70Hz 必须错峰分频，否则副歌一开反而被压小声。",
    ],
    freeLibrariesHint: "Guitarix + VSCO2 CE 管弦合唱 (CC0) + DrumGizmo",
  },
  {
    id: "edm-house-future",
    category: "modern-rhythm",
    icon: "🎧",
    name: "电子舞曲 / House / Future Bass",
    shortLabel: "电音 EDM",
    subgenres: "Progressive House · Future Bass · Melodic Dubstep · Trance",
    bpmRange: [118, 150],
    defaultBpm: 124,
    timeSignature: [4, 4],
    swing: 0,
    defaultTonic: "A",
    defaultMode: "minor",
    defaultPalette: "scifi-ambient",
    defaultReverb: 0.22,
    keywords: ["电音", "edm", "house", "future bass", "dubstep", "电子", "舞曲", "夜店", "club", "trance", "drop", "蹦迪"],
    form: [
      { kind: "Intro", name: "Intro · 脉冲铺陈", bars: 2, energy: 0.4, activeRoles: ["drums", "harmony"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "floating", density: "sparse" },
      { kind: "PreChorus", name: "Build · 上升蓄能", bars: 2, energy: 0.72, activeRoles: ["drums", "harmony", "melody"], progressionVariant: "contrast", melodyLiftSemitones: 3, contour: "ascending", density: "flowing" },
      { kind: "Chorus", name: "Drop · 宽广 Supersaw 爆发", bars: 4, energy: 1.0, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "climax", melodyLiftSemitones: 5, contour: "arch", density: "flowing", chorusDrumLift: true },
      { kind: "Bridge", name: "Break · 抽空呼吸", bars: 2, energy: 0.34, activeRoles: ["harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "floating", density: "sparse" },
      { kind: "Outro", name: "Drop 2 / 淡出", bars: 4, energy: 0.95, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "climax", melodyLiftSemitones: 7, contour: "ascending", density: "flowing", chorusDrumLift: true },
    ],
    progressions: {
      main: [
        { semitone: 0, suffix: "m7", comment: "i7 电音小调蓄能" },
        { semitone: 8, suffix: "maj7", comment: "bVImaj7 打开声场" },
        { semitone: 3, suffix: "maj7", comment: "bIIImaj7 明亮上扬" },
        { semitone: 10, suffix: "add9", comment: "bVIIadd9 悬停推向 Drop" },
      ],
      contrast: [
        { semitone: 5, suffix: "m7", comment: "iv7 Build 拉升" },
        { semitone: 7, suffix: "sus4", comment: "Vsus4 爆发前静音蓄势" },
      ],
      climax: [
        { semitone: 8, suffix: "maj7", comment: "bVImaj7 史诗 Drop 起点" },
        { semitone: 10, suffix: "add9", comment: "bVIIadd9 冲刺" },
        { semitone: 0, suffix: "m9", comment: "i9 宽广七九和弦" },
        { semitone: 3, suffix: "maj7", comment: "bIIImaj7 释放" },
      ],
    },
    drumGroove: {
      grid: 16,
      swing: 0,
      lanes: [
        { midi: 36, steps: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] },
        { midi: 39, steps: [0, 0, 0, 0, 0.92, 0, 0, 0, 0, 0, 0, 0, 0.92, 0, 0, 0] },
        { midi: 46, steps: [0, 0, 0.65, 0, 0, 0, 0.65, 0, 0, 0, 0.65, 0, 0, 0, 0.65, 0] },
        { midi: 42, steps: [0, 0.28, 0, 0.28, 0, 0.28, 0, 0.28, 0, 0.28, 0, 0.28, 0, 0.28, 0, 0.28] },
      ],
    },
    bassStyle: "edm-offbeat-sidechain",
    harmonyStyle: "supersaw-wide",
    trackMix: {
      melody: { instrumentId: "gm:lead_2_sawtooth", label: "Saw 主音合成器", pan: -0.14, gain: 0.92, reverbSend: 0.24, eq: { hpfHz: 260, lowDb: -2, midDb: 1.5, highDb: 2 } },
      harmony: { instrumentId: "gm:pad_3_polysynth", label: "Supersaw 宽和弦", pan: 0.48, gain: 0.78, reverbSend: 0.2, eq: { hpfHz: 220, lowDb: -3, midDb: 0, highDb: 1.5 } },
      bass: { instrumentId: "gm:synth_bass_1", label: "侧链反拍 Sub Bass", pan: 0, gain: 1.0, reverbSend: 0.0, eq: { hpfHz: 24, lowDb: 3, midDb: -1, highDb: -2 } },
      drums: { instrumentId: "synth:808-kit", label: "四踩 House 鼓组", pan: 0, gain: 1.0, reverbSend: 0.12, eq: { hpfHz: 30, lowDb: 2.5, midDb: 0, highDb: 2 } },
    },
    craftSummary: "Four-on-the-Floor 四踩 + 反拍开镲 + 天然避让 Kick 的反拍侧链贝斯（步位 2/6/10/14）+ 宽广 Supersaw 7/9 和弦。",
    antiPitfalls: [
      "Sub Bass 不做侧链避让 Kick 会互相抵消 4–6dB，Drop 听起来完全不炸。",
      "Supersaw 低频不切 220Hz+ 会把中低频堵成一堵糊墙。",
    ],
    freeLibrariesHint: "Surge XT (GPL-3) + Vital (GPL-3) + Dexed",
  },
  {
    id: "synthwave-cyber",
    category: "modern-rhythm",
    icon: "🌆",
    name: "合成波 / 赛博朋克 (Synthwave)",
    shortLabel: "赛博复古",
    subgenres: "Outrun · Retrowave · Darksynth · Cyberpunk 80s",
    bpmRange: [90, 128],
    defaultBpm: 112,
    timeSignature: [4, 4],
    swing: 0,
    defaultTonic: "A",
    defaultMode: "minor",
    defaultPalette: "scifi-ambient",
    defaultReverb: 0.3,
    keywords: ["赛博", "cyberpunk", "synthwave", "合成波", "retrowave", "蒸汽波", "80s", "复古电子", "霓虹", "夜车", "outrun"],
    form: [
      { kind: "Intro", name: "霓虹引子 · 16分琶音", bars: 2, energy: 0.45, activeRoles: ["harmony", "bass"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "floating", density: "sparse" },
      { kind: "Verse", name: "夜驰主歌 · 16分模拟贝斯", bars: 4, energy: 0.62, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "arch", density: "lyrical" },
      { kind: "Chorus", name: "高潮 · Saw 主音冲刺", bars: 4, energy: 0.92, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "climax", melodyLiftSemitones: 5, contour: "ascending", density: "flowing", chorusDrumLift: true },
      { kind: "Bridge", name: "暗黑过桥 · 悬停长铺底", bars: 2, energy: 0.4, activeRoles: ["harmony", "melody"], progressionVariant: "contrast", melodyLiftSemitones: 0, contour: "descending", density: "sparse" },
      { kind: "Outro", name: "尾声 · 琶音远去", bars: 2, energy: 0.38, activeRoles: ["bass", "harmony"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "floating", density: "sparse" },
    ],
    progressions: {
      main: [
        { semitone: 0, suffix: "m", comment: "i 霓虹夜色" },
        { semitone: 8, suffix: "maj7", comment: "bVImaj7 80s 复古展开" },
        { semitone: 3, suffix: "maj7", comment: "bIIImaj7 辽阔公路" },
        { semitone: 10, suffix: "", comment: "bVII 追逐回环" },
      ],
      contrast: [
        { semitone: 5, suffix: "m9", comment: "iv9 赛博暗色" },
        { semitone: 10, suffix: "add9", comment: "bVIIadd9 蓄力" },
      ],
      climax: [
        { semitone: 0, suffix: "m", comment: "i 强推" },
        { semitone: 10, suffix: "", comment: "bVII 霓虹追逐" },
        { semitone: 8, suffix: "maj7", comment: "bVImaj7 释放" },
        { semitone: 10, suffix: "", comment: "bVII 推进" },
      ],
    },
    drumGroove: {
      grid: 16,
      swing: 0,
      lanes: [
        { midi: 36, steps: [1, 0, 0, 0, 0, 0, 0.85, 0, 1, 0, 0, 0, 0, 0, 0.8, 0] },
        { midi: 38, steps: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0] },
        { midi: 42, steps: [0.7, 0, 0.4, 0, 0.7, 0, 0.4, 0, 0.7, 0, 0.4, 0, 0.7, 0, 0.45, 0] },
        { midi: 45, steps: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.65, 0.75, 0.85] },
      ],
    },
    bassStyle: "synthwave-16th-octave",
    harmonyStyle: "synth-pad-arp",
    trackMix: {
      melody: { instrumentId: "gm:lead_2_sawtooth", label: "复古 Saw 主音", pan: 0.12, gain: 0.94, reverbSend: 0.28, eq: { hpfHz: 240, lowDb: -1, midDb: 1.5, highDb: 2 } },
      harmony: { instrumentId: "gm:pad_2_warm", label: "Juno 暖色合成垫", pan: -0.45, gain: 0.8, reverbSend: 0.34, eq: { hpfHz: 220, lowDb: -2, midDb: 0, highDb: 1 } },
      bass: { instrumentId: "gm:synth_bass_1", label: "16分八度模拟贝斯", pan: 0, gain: 1.0, reverbSend: 0.0, eq: { hpfHz: 30, lowDb: 2.5, midDb: 1, highDb: -1 } },
      drums: { instrumentId: "synth:rock-kit", label: "80s 门限军鼓组", pan: 0, gain: 0.96, reverbSend: 0.22, eq: { hpfHz: 35, lowDb: 2, midDb: 0, highDb: 1.5 } },
    },
    craftSummary: "16 分根音-八度泵动模拟贝斯 + 80s 门限军鼓 + Juno 暖色铺底与段尾 Tom 过门。",
    antiPitfalls: [
      "门限军鼓不可挂超长大厅混响，必须紧凑门限收尾，否则 80s 节奏变澡堂回声。",
      "16 分贝斯必须单声道居中，Pad 必须高通 220Hz+ 绝不与贝斯抢低频。",
    ],
    freeLibrariesHint: "OB-Xd (GPL-3) + TAL-NoiseMaker + Dexed + Surge XT",
  },
  {
    id: "hiphop-trap-drill",
    category: "modern-rhythm",
    icon: "🔥",
    name: "嘻哈 / Trap / UK Drill",
    shortLabel: "说唱 Trap",
    subgenres: "Trap · UK Drill · Boom Bap · Dark Hip-Hop",
    bpmRange: [88, 150],
    defaultBpm: 140,
    timeSignature: [4, 4],
    swing: 0.04,
    defaultTonic: "C",
    defaultMode: "harmonic-minor",
    defaultPalette: "scifi-ambient",
    defaultReverb: 0.2,
    keywords: ["说唱", "嘻哈", "hiphop", "hip-hop", "rap", "trap", "drill", "808", "beat", "boombap", "boom bap", "伴奏"],
    form: [
      { kind: "Intro", name: "Intro · 暗色钟琴 Loop", bars: 2, energy: 0.45, activeRoles: ["harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "descending", density: "sparse" },
      { kind: "Chorus", name: "Hook · 808 + 32分滚镲全开", bars: 4, energy: 0.92, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "climax", melodyLiftSemitones: 0, contour: "arch", density: "lyrical", chorusDrumLift: true },
      { kind: "Verse", name: "Verse · 撤掉主旋律留白说唱", bars: 4, energy: 0.64, activeRoles: ["drums", "bass", "harmony"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "floating", density: "sparse" },
      { kind: "Chorus", name: "Hook 2 · 高八度 808 推进", bars: 4, energy: 0.96, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "climax", melodyLiftSemitones: 12, contour: "arch", density: "lyrical", chorusDrumLift: true },
      { kind: "Outro", name: "Outro · 滤波渐隐", bars: 2, energy: 0.34, activeRoles: ["harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "descending", density: "sparse" },
    ],
    progressions: {
      main: [
        { semitone: 0, suffix: "m", comment: "i 暗黑 Trap 根基" },
        { semitone: 8, suffix: "maj7", comment: "bVImaj7 沉重滑落" },
        { semitone: 0, suffix: "m", comment: "i 压迫回落" },
        { semitone: 7, suffix: "7", comment: "V7 Drill 和声小调导音" },
      ],
      contrast: [
        { semitone: 8, suffix: "maj7", comment: "bVImaj7 悬空" },
        { semitone: 7, suffix: "7", comment: "V7 蓄势" },
      ],
      climax: [
        { semitone: 0, suffix: "m", comment: "i 主角 808 落点" },
        { semitone: 8, suffix: "maj7", comment: "bVImaj7 氛围" },
        { semitone: 3, suffix: "maj7", comment: "bIIImaj7 开阔对比" },
        { semitone: 7, suffix: "7", comment: "V7 杀伐感回环" },
      ],
    },
    drumGroove: {
      grid: 16,
      swing: 0.04,
      lanes: [
        { midi: 36, steps: [1, 0, 0, 0, 0, 0, 0.85, 0, 0, 0, 0.9, 0, 0, 0, 0, 0] },
        { midi: 39, steps: [0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0] },
        { midi: 38, steps: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.65, 0, 0, 0, 0] },
        { midi: 42, steps: [0.58, 0.3, 0.48, 0.3, 0.58, 0.3, 0.48, 0.3, 0.58, 0.3, 0.48, 0.3, 0.58, 0.3, 0.82, 0.65] },
      ],
      rolls: [{ atStep: 12, midi: 42, subdivisions: 2, fromVel: 0.52, toVel: 0.9 }],
    },
    bassStyle: "trap-808-sub",
    harmonyStyle: "trap-sparse-bell",
    trackMix: {
      melody: { instrumentId: "gm:music_box", label: "暗黑钟琴/Bell Hook", pan: -0.24, gain: 0.9, reverbSend: 0.24, eq: { hpfHz: 280, lowDb: -3, midDb: 0.5, highDb: -1 } },
      harmony: { instrumentId: "gm:pad_2_warm", label: "暗调氛围铺底", pan: 0.36, gain: 0.72, reverbSend: 0.28, eq: { hpfHz: 240, lowDb: -3, midDb: -1, highDb: -1 } },
      bass: { instrumentId: "gm:synth_bass_1", label: "808 Sub 贝斯", pan: 0, gain: 1.05, reverbSend: 0.0, eq: { hpfHz: 25, lowDb: 3.5, midDb: -1, highDb: -3 } },
      drums: { instrumentId: "synth:808-kit", label: "Trap 808 鼓组", pan: 0, gain: 1.0, reverbSend: 0.14, eq: { hpfHz: 35, lowDb: 2, midDb: 0, highDb: 1 } },
    },
    craftSummary: "140 BPM Half-time（Clap 落步 8 + Drill 步 11 切分）+ 32 分 Hi-Hat Roll + 主歌自动抽空主旋律留白给说唱。",
    antiPitfalls: [
      "Verse 必须撤掉 Hook 的主旋律 Loop，否则人声一进就会和中频乐器打架。",
      "Hi-Hat 全 16 分同力度且过亮是业余 Type Beat 标志，必须做强弱起伏与 8kHz 柔化。",
    ],
    freeLibrariesHint: "FluidR3_GM + Surge XT (808 Sub) + VCSL 打击乐",
  },
  {
    id: "rnb-neosoul-funk",
    category: "modern-rhythm",
    icon: "🎷",
    name: "R&B / Neo-Soul / Funk",
    shortLabel: "R&B 放克",
    subgenres: "Neo-Soul · Contemporary R&B · Funk · City Pop · Disco",
    bpmRange: [74, 122],
    defaultBpm: 98,
    timeSignature: [4, 4],
    swing: 0.14,
    defaultTonic: "D",
    defaultMode: "dorian",
    defaultPalette: "felt-piano",
    defaultReverb: 0.22,
    keywords: ["r&b", "rnb", "soul", "neosoul", "neo-soul", "funk", "放克", "disco", "city pop", "citypop", "都会", "律动", "丝滑", "灵魂"],
    form: [
      { kind: "Intro", name: "前奏 · Rhodes 暖色电钢", bars: 2, energy: 0.42, activeRoles: ["harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "floating", density: "sparse" },
      { kind: "Verse", name: "主歌 · 16分 Pocket 摇摆", bars: 4, energy: 0.56, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "arch", density: "lyrical" },
      { kind: "Chorus", name: "副歌 · 铜管切分与 Slap", bars: 4, energy: 0.88, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "climax", melodyLiftSemitones: 4, contour: "ascending", density: "flowing", chorusDrumLift: true },
      { kind: "Bridge", name: "Solo · 萨克斯即兴", bars: 4, energy: 0.72, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "contrast", melodyLiftSemitones: 5, contour: "arch", density: "flowing" },
      { kind: "Outro", name: "尾声 · 9/13 和弦渐柔", bars: 2, energy: 0.34, activeRoles: ["harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "descending", density: "sparse" },
    ],
    progressions: {
      main: [
        { semitone: 0, suffix: "m9", comment: "i9 Neo-Soul 丝滑主和弦" },
        { semitone: 5, suffix: "13", comment: "IV13 Dorian 明亮大六度色彩" },
        { semitone: 0, suffix: "m9", comment: "i9 回归微摇" },
        { semitone: 10, suffix: "maj9", comment: "bVIImaj9 都会悬浮" },
      ],
      contrast: [
        { semitone: 2, suffix: "m9", comment: "ii9 过渡" },
        { semitone: 7, suffix: "13", comment: "V13 属十三推力" },
        { semitone: 0, suffix: "m9", comment: "i9 顺滑落点" },
        { semitone: 5, suffix: "13", comment: "IV13 呼应" },
      ],
      climax: [
        { semitone: 5, suffix: "maj9", comment: "IVmaj9 都会暖色" },
        { semitone: 4, suffix: "7", comment: "III7 副属引燃" },
        { semitone: 0, suffix: "m9", comment: "i9 丝滑解决" },
        { semitone: 7, suffix: "13", comment: "V13 回环拉动" },
      ],
    },
    drumGroove: {
      grid: 16,
      swing: 0.14,
      lanes: [
        { midi: 36, steps: [1, 0, 0, 0, 0, 0, 0.8, 0, 0, 0, 0.85, 0, 0, 0, 0, 0] },
        { midi: 38, steps: [0, 0, 0, 0, 0.96, 0, 0, 0.2, 0, 0, 0, 0, 0.92, 0, 0, 0.22] },
        { midi: 42, steps: [0.82, 0.3, 0.55, 0.3, 0.78, 0.3, 0.55, 0.3, 0.82, 0.3, 0.55, 0.3, 0.78, 0.3, 0.6, 0.3] },
        { midi: 46, steps: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.55, 0] },
      ],
    },
    bassStyle: "funk-slap-16th",
    harmonyStyle: "neosoul-rootless-9th",
    trackMix: {
      melody: { instrumentId: "gm:brass_section", label: "放克铜管/主旋律", pan: 0.26, gain: 0.88, reverbSend: 0.24, eq: { hpfHz: 140, lowDb: -1, midDb: 1.5, highDb: 1 } },
      harmony: { instrumentId: "gm:electric_piano_1", label: "Rhodes 电钢琴", pan: -0.24, gain: 0.88, reverbSend: 0.2, eq: { hpfHz: 85, lowDb: -1, midDb: 0.5, highDb: 1 } },
      bass: { instrumentId: "gm:slap_bass_1", label: "Slap 切分贝斯", pan: 0, gain: 1.0, reverbSend: 0.03, eq: { hpfHz: 35, lowDb: 2.5, midDb: 1.5, highDb: 1 } },
      drums: { instrumentId: "synth:acoustic-kit", label: "Pocket 摇摆鼓组", pan: 0, gain: 0.95, reverbSend: 0.15, eq: { hpfHz: 38, lowDb: 1.5, midDb: 0.5, highDb: 1 } },
    },
    craftSummary: "16 分 Swing 0.14 Pocket + 步位 7/15 鬼音军鼓 + 去根音 9/13 延伸和弦 + 刻意留空的 Slap 贝斯。",
    antiPitfalls: [
      "完全量化到直拍会立刻丢失 Neo-Soul / Funk 灵魂，必须保留 Swing 与鬼音强弱差。",
      "Rhodes 与 Bass 同时在 200–300Hz 弹根音会糊，和弦声部用去根音 3-7-9 排列。",
    ],
    freeLibrariesHint: "FluidR3_GM Rhodes + VCSL 铜管 (CC0) + Salamander Piano",
  },
  {
    id: "jazz-bossa-folk",
    category: "modern-rhythm",
    icon: "☕",
    name: "爵士 / 波萨诺瓦 / 民谣",
    shortLabel: "爵士波萨",
    subgenres: "Medium Swing Jazz · Bossa Nova · Cafe Acoustic · Folk",
    bpmRange: [88, 150],
    defaultBpm: 124,
    timeSignature: [4, 4],
    swing: 0.33,
    defaultTonic: "F",
    defaultMode: "major",
    defaultPalette: "felt-piano",
    defaultReverb: 0.24,
    keywords: ["爵士", "jazz", "swing", "摇摆", "波萨", "bossa", "咖啡", "cafe", "民谣", "folk", "萨克斯", "sax", "木吉他", "酒馆"],
    form: [
      { kind: "Intro", name: "Intro · 钢琴 3-7 导音引子", bars: 2, energy: 0.4, activeRoles: ["harmony", "bass"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "floating", density: "sparse" },
      { kind: "Verse", name: "Head A · 萨克斯主旋律", bars: 4, energy: 0.62, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "arch", density: "lyrical" },
      { kind: "Bridge", name: "Bridge B · 三全音替代转折", bars: 4, energy: 0.74, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "contrast", melodyLiftSemitones: 3, contour: "ascending", density: "flowing" },
      { kind: "Chorus", name: "Head Out · 摇摆再现", bars: 4, energy: 0.8, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "climax", melodyLiftSemitones: 2, contour: "arch", density: "flowing", chorusDrumLift: true },
      { kind: "Outro", name: "Tag · 爵士 9/13 收尾", bars: 2, energy: 0.36, activeRoles: ["bass", "harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "descending", density: "sparse" },
    ],
    progressions: {
      main: [
        { semitone: 2, suffix: "m7", comment: "ii7 爵士核心起步" },
        { semitone: 7, suffix: "7", comment: "V7 属七导音引力" },
        { semitone: 0, suffix: "maj7", comment: "Imaj7 温暖落点" },
        { semitone: 9, suffix: "7", comment: "VI7 (V7/ii) 回环推进" },
      ],
      contrast: [
        { semitone: 5, suffix: "maj7", comment: "IVmaj7 开阔转折" },
        { semitone: 10, suffix: "7", comment: "bVII7 后门进行（Backdoor）" },
        { semitone: 4, suffix: "m7", comment: "iii7 顺滑" },
        { semitone: 1, suffix: "7", comment: "bII7 三全音替代（Tritone Sub）" },
      ],
      climax: [
        { semitone: 2, suffix: "m9", comment: "ii9 丰满色彩" },
        { semitone: 7, suffix: "13", comment: "V13 摇摆高点" },
        { semitone: 0, suffix: "maj9", comment: "Imaj9 舒展解决" },
        { semitone: 0, suffix: "maj9", comment: "Imaj9 余韵" },
      ],
    },
    drumGroove: {
      grid: 12,
      swing: 0.33,
      lanes: [
        { midi: 51, steps: [0.78, 0, 0, 0.68, 0, 0.58, 0.72, 0, 0, 0.78, 0, 0.56] },
        { midi: 44, steps: [0, 0, 0, 0.62, 0, 0, 0, 0, 0, 0.62, 0, 0] },
        { midi: 38, steps: [0, 0, 0, 0, 0, 0.26, 0, 0, 0, 0, 0.24, 0.32] },
        { midi: 36, steps: [0.3, 0, 0, 0, 0, 0, 0.26, 0, 0, 0, 0, 0] },
      ],
    },
    bassStyle: "jazz-walking",
    harmonyStyle: "jazz-comping-rootless",
    trackMix: {
      melody: { instrumentId: "gm:tenor_sax", label: "次中音萨克斯", pan: 0.2, gain: 0.94, reverbSend: 0.26, eq: { hpfHz: 145, lowDb: 0, midDb: 1.5, highDb: 0.5 } },
      harmony: { instrumentId: "gm:electric_guitar_jazz", label: "爵士空心吉他/电钢", pan: -0.34, gain: 0.82, reverbSend: 0.22, eq: { hpfHz: 110, lowDb: -1, midDb: 1, highDb: -0.5 } },
      bass: { instrumentId: "gm:acoustic_bass", label: "原声立式 Walking Bass", pan: 0, gain: 1.0, reverbSend: 0.08, eq: { hpfHz: 38, lowDb: 2, midDb: 1, highDb: -1 } },
      drums: { instrumentId: "synth:jazz-kit", label: "爵士 Ride 刷子鼓", pan: -0.16, gain: 0.88, reverbSend: 0.2, eq: { hpfHz: 45, lowDb: 0, midDb: 0, highDb: 1.5 } },
    },
    craftSummary: "正宗 12 格三连 Swing（0.33）Ride 律动 + 第 4 拍半音趋近 Walking Bass + 去根音 3-7-9 Comping + 三全音替代。",
    antiPitfalls: [
      "把爵士量化到 16 分直拍会瞬间变味，必须保持 2:1 三连 Ride 摇摆。",
      "立式贝斯已给根音，钢琴/吉他不要再弹原位根音，从 3 音/7 音起手才通透。",
    ],
    freeLibrariesHint: "FluidR3_GM Tenor Sax & Jazz Guitar + Salamander Piano + VCSL",
  },

  // ==================== CATEGORY 2: CINEMATIC, GAME, ETHNIC & WORLD (8) ====================
  {
    id: "film-epic-trailer",
    category: "cinematic-world",
    icon: "🎬",
    name: "好莱坞电影配乐 / 史诗预告片",
    shortLabel: "电影史诗",
    subgenres: "Film Score · Epic Trailer · Hybrid Orchestral",
    bpmRange: [64, 148],
    defaultBpm: 76,
    timeSignature: [4, 4],
    swing: 0,
    defaultTonic: "D",
    defaultMode: "minor",
    defaultPalette: "warm-strings",
    defaultReverb: 0.4,
    keywords: ["电影", "影视", "好莱坞", "预告片", "trailer", "史诗", "epic", "交响", "管弦", "orchestra", "大片", "战争", "英雄"],
    form: [
      { kind: "Intro", name: "Setup · 低弦持续音", bars: 2, energy: 0.2, activeRoles: ["bass", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "floating", density: "sparse" },
      { kind: "Verse", name: "Build · 16分弦乐 Ostinato", bars: 4, energy: 0.62, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "ascending", density: "lyrical" },
      { kind: "Chorus", name: "Climax · 圆号全奏 + 太鼓爆发", bars: 4, energy: 1.0, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "climax", melodyLiftSemitones: 12, contour: "ascending", density: "flowing", chorusDrumLift: true },
      { kind: "Outro", name: "Back-end Sting · 独奏余韵", bars: 2, energy: 0.25, activeRoles: ["harmony", "melody"], progressionVariant: "contrast", melodyLiftSemitones: 0, contour: "descending", density: "sparse" },
    ],
    progressions: {
      main: [
        { semitone: 0, suffix: "m", comment: "i 史诗序幕" },
        { semitone: 8, suffix: "", comment: "bVI 三度色彩转调（Chromatic Mediant）" },
        { semitone: 3, suffix: "", comment: "bIII 英雄号角展开" },
        { semitone: 10, suffix: "", comment: "bVII 悬置推进" },
      ],
      contrast: [
        { semitone: 8, suffix: "maj7", comment: "bVImaj7 辽阔余韵" },
        { semitone: 0, suffix: "m9", comment: "im9 悬念定格" },
      ],
      climax: [
        { semitone: 0, suffix: "m", comment: "i Braam 重击" },
        { semitone: 8, suffix: "", comment: "bVI 色彩爆发" },
        { semitone: 3, suffix: "", comment: "bIII 铜管全开" },
        { semitone: 7, suffix: "", comment: "V 强属推向顶点" },
      ],
    },
    drumGroove: {
      grid: 16,
      swing: 0,
      lanes: [
        { midi: 36, steps: [1, 0, 0, 0, 0.55, 0, 0, 0, 0.88, 0, 0, 0, 0.62, 0, 0.52, 0] },
        { midi: 42, steps: [0, 0, 0, 0, 0, 0, 0.58, 0, 0, 0, 0, 0, 0, 0, 0.7, 0] },
      ],
    },
    bassStyle: "orchestral-pedal",
    harmonyStyle: "spiccato-16th",
    trackMix: {
      melody: { instrumentId: "gm:french_horn", label: "史诗圆号主奏", pan: -0.18, gain: 0.96, reverbSend: 0.42, eq: { hpfHz: 90, lowDb: 0, midDb: 1.5, highDb: 1 } },
      harmony: { instrumentId: "gm:string_ensemble_1", label: "16分跳弓弦乐群", pan: -0.42, gain: 0.86, reverbSend: 0.34, eq: { hpfHz: 65, lowDb: -1.5, midDb: 1, highDb: 1.5 } },
      bass: { instrumentId: "gm:contrabass", label: "低音提琴 + 大号", pan: 0.36, gain: 1.0, reverbSend: 0.28, eq: { hpfHz: 28, lowDb: 2.5, midDb: -1, highDb: -2 } },
      drums: { instrumentId: "gm:taiko_drum", label: "史诗太鼓 + 定音鼓", pan: 0, gain: 0.96, reverbSend: 0.36, eq: { hpfHz: 28, lowDb: 2, midDb: 0, highDb: 0 } },
    },
    craftSummary: "三度色彩转调（i–bVI–bIII–V）+ 16 分弦乐 Spiccato 固定音型 + 真实音乐厅摆位与深度混响分层。",
    antiPitfalls: [
      "全曲一直 1.0 满能就没有史诗爆发感，必须遵循 Setup → Build → Climax 阶梯弧线。",
      "200–400Hz 最多只允许 2 个声部占据，低音区严格遵守 Low Interval Limits。",
    ],
    freeLibrariesHint: "VSCO2 CE (SFZ) + BBC SO Discover + Virtual Playing Orchestra (SFZ)",
  },
  {
    id: "jrpg-boss",
    category: "cinematic-world",
    icon: "⚔️",
    name: "JRPG 冒险 / 魂系 Boss 战",
    shortLabel: "Boss 战斗",
    subgenres: "JRPG Battle · Souls-like Boss · Fantasy Orchestra",
    bpmRange: [118, 176],
    defaultBpm: 152,
    timeSignature: [4, 4],
    swing: 0,
    defaultTonic: "D",
    defaultMode: "harmonic-minor",
    defaultPalette: "warm-strings",
    defaultReverb: 0.4,
    keywords: ["boss", "jrpg", "rpg", "魂系", "souls", "战斗", "battle", "魔王", "剑", "奇幻", "教堂", "宿命", "攻城"],
    form: [
      { kind: "Intro", name: "号角宣战 · 滚奏序幕", bars: 2, energy: 0.45, activeRoles: ["drums", "bass", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "ascending", density: "lyrical" },
      { kind: "Verse", name: "一阶段 · 16分弦乐急袭", bars: 4, energy: 0.76, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "arch", density: "flowing" },
      { kind: "Bridge", name: "喘息间奏 · 竖琴/独奏留白", bars: 2, energy: 0.46, activeRoles: ["harmony", "melody"], progressionVariant: "contrast", melodyLiftSemitones: 0, contour: "descending", density: "sparse" },
      { kind: "Chorus", name: "二阶段 · 全奏合唱宿命高潮", bars: 4, energy: 1.0, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "climax", melodyLiftSemitones: 12, contour: "ascending", density: "flowing", chorusDrumLift: true },
      { kind: "Outro", name: "无缝回环过渡", bars: 2, energy: 0.72, activeRoles: ["drums", "bass", "harmony"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "descending", density: "lyrical" },
    ],
    progressions: {
      main: [
        { semitone: 0, suffix: "m", comment: "i Boss 宿命压迫" },
        { semitone: 8, suffix: "", comment: "bVI 气势拉升" },
        { semitone: 10, suffix: "", comment: "bVII 史诗推进" },
        { semitone: 0, suffix: "m", comment: "i 重压回归" },
      ],
      contrast: [
        { semitone: 1, suffix: "", comment: "bII Phrygian 那不勒斯惊悚" },
        { semitone: 7, suffix: "7", comment: "V7 强属导音引爆二阶段" },
      ],
      climax: [
        { semitone: 0, suffix: "m", comment: "i 合唱全奏" },
        { semitone: 5, suffix: "m", comment: "iv 巴洛克模进" },
        { semitone: 8, suffix: "", comment: "bVI 顶点" },
        { semitone: 7, suffix: "7", comment: "V7 强属解决" },
      ],
    },
    drumGroove: {
      grid: 16,
      swing: 0,
      lanes: [
        { midi: 36, steps: [1, 0, 0, 0.52, 0, 0, 0.82, 0, 1, 0, 0, 0.52, 0, 0.62, 0, 0.72] },
        { midi: 38, steps: [0, 0, 0, 0, 0.9, 0, 0, 0, 0, 0, 0, 0, 0.92, 0, 0, 0] },
      ],
    },
    bassStyle: "orchestral-pedal",
    harmonyStyle: "spiccato-16th",
    trackMix: {
      melody: { instrumentId: "gm:trumpet", label: "英雄小号 + 合唱", pan: 0.26, gain: 0.94, reverbSend: 0.42, eq: { hpfHz: 110, lowDb: -1, midDb: 1.5, highDb: 1.5 } },
      harmony: { instrumentId: "gm:choir_aahs", label: "哥特圣咏合唱/弦乐", pan: -0.36, gain: 0.86, reverbSend: 0.5, eq: { hpfHz: 135, lowDb: -2, midDb: 1, highDb: 1 } },
      bass: { instrumentId: "gm:church_organ", label: "教堂管风琴低音", pan: 0, gain: 0.94, reverbSend: 0.44, eq: { hpfHz: 35, lowDb: 2, midDb: -1, highDb: -1 } },
      drums: { instrumentId: "gm:timpani", label: "定音鼓 + 战鼓", pan: -0.25, gain: 0.98, reverbSend: 0.34, eq: { hpfHz: 30, lowDb: 2.5, midDb: 0, highDb: 0 } },
    },
    craftSummary: "152 BPM 战鼓 16 分 + 强制 B 段能量回落 0.46 留呼吸 + 教堂管风琴/合唱与二阶段高八度爆发。",
    antiPitfalls: [
      "Boss 战最忌全曲 1.0 轰炸，没有中段回落留白玩家 20 秒就会听觉疲劳。",
      "合唱与弦乐垫音若落在同一八度必糊，必须上下八度错开。",
    ],
    freeLibrariesHint: "VSCO2 CE (SFZ) + Spitfire LABS Choir + Sonatina Orchestra",
  },
  {
    id: "chiptune-retro",
    category: "cinematic-world",
    icon: "👾",
    name: "8-bit / 16-bit 复古游戏芯片",
    shortLabel: "8-bit 芯片",
    subgenres: "NES 8-bit · GameBoy · SNES 16-bit · Pixel RPG",
    bpmRange: [120, 190],
    defaultBpm: 150,
    timeSignature: [4, 4],
    swing: 0,
    defaultTonic: "C",
    defaultMode: "major",
    defaultPalette: "retro-chiptune",
    defaultReverb: 0.06,
    keywords: ["8-bit", "8bit", "16-bit", "芯片", "chiptune", "像素", "pixel", "复古游戏", "红白机", "nes", "fc", "gameboy", "马里奥", "冒险岛"],
    form: [
      { kind: "Intro", name: "Intro · 快速分解琶音", bars: 2, energy: 0.45, activeRoles: ["harmony"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "ascending", density: "flowing" },
      { kind: "Verse", name: "A 段 · 像素主旋律", bars: 4, energy: 0.68, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "arch", density: "flowing" },
      { kind: "Bridge", name: "B 段 · 副属离调探索", bars: 4, energy: 0.62, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "contrast", melodyLiftSemitones: 0, contour: "descending", density: "lyrical" },
      { kind: "Chorus", name: "A' 段 · 高能像素冲刺", bars: 4, energy: 0.88, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "climax", melodyLiftSemitones: 2, contour: "ascending", density: "flowing", chorusDrumLift: true },
    ],
    progressions: {
      main: [
        { semitone: 0, suffix: "", comment: "I 经典冒险起点" },
        { semitone: 7, suffix: "", comment: "V 推进" },
        { semitone: 9, suffix: "m", comment: "vi 转折" },
        { semitone: 5, suffix: "", comment: "IV 回归动力" },
      ],
      contrast: [
        { semitone: 0, suffix: "", comment: "I 蓄力" },
        { semitone: 9, suffix: "7", comment: "V7/ii 16-bit 高级副属" },
        { semitone: 2, suffix: "m", comment: "ii 顺滑" },
        { semitone: 7, suffix: "7", comment: "V7 回 A 段" },
      ],
      climax: [
        { semitone: 9, suffix: "m", comment: "vi 四度循环起步" },
        { semitone: 2, suffix: "m", comment: "ii 下行" },
        { semitone: 7, suffix: "7", comment: "V7 冲刺" },
        { semitone: 0, suffix: "", comment: "I 通关感落点" },
      ],
    },
    drumGroove: {
      grid: 16,
      swing: 0,
      lanes: [
        { midi: 36, steps: [1, 0, 0, 0, 0, 0, 0, 0, 0.92, 0, 0, 0, 0, 0, 0, 0] },
        { midi: 38, steps: [0, 0, 0, 0, 0.78, 0, 0.5, 0, 0, 0, 0, 0, 0.72, 0, 0.82, 0] },
        { midi: 42, steps: [0.5, 0, 0.4, 0, 0.5, 0, 0.4, 0, 0.5, 0, 0.4, 0, 0.5, 0, 0.55, 0] },
      ],
    },
    bassStyle: "chiptune-triangle",
    harmonyStyle: "chiptune-arp-16th",
    trackMix: {
      melody: { instrumentId: "gm:lead_1_square", label: "Pulse 1 方波主旋律", pan: -0.1, gain: 0.94, reverbSend: 0.06, eq: { hpfHz: 140, lowDb: -1, midDb: 1, highDb: 0 } },
      harmony: { instrumentId: "gm:lead_2_sawtooth", label: "Pulse 2 假复音分解", pan: 0.14, gain: 0.72, reverbSend: 0.06, eq: { hpfHz: 180, lowDb: -2, midDb: 0, highDb: -1 } },
      bass: { instrumentId: "gm:synth_bass_1", label: "Triangle 三角波低音", pan: 0, gain: 0.96, reverbSend: 0.02, eq: { hpfHz: 40, lowDb: 2, midDb: 0, highDb: -2 } },
      drums: { instrumentId: "synth:808-kit", label: "Noise 像素打击", pan: 0.04, gain: 0.88, reverbSend: 0.04, eq: { hpfHz: 80, lowDb: 0, midDb: 1, highDb: 0 } },
    },
    craftSummary: "150 BPM NES 3通道哲学 + 16 分假复音分解和弦 + 极窄声场与干爽低混响（0.06）还原正宗红白机年代感。",
    antiPitfalls: [
      "切忌给 Chiptune 加超宽声场与大厅混响（>0.15），会瞬间失去复古芯片味。",
      "两路方波不可同八度齐奏，必须差八度或三度防相位抵消。",
    ],
    freeLibrariesHint: "Magical 8bit Plug 2 (YMCK) + Surge XT + Dexed (16-bit FM)",
  },
  {
    id: "guofeng-pentatonic",
    category: "cinematic-world",
    icon: "⛩️",
    name: "国风 / 民乐交响 (五声调式)",
    shortLabel: "国风民乐",
    subgenres: "宫商角徵羽五声 · 武侠江湖 · 民乐交响 · 敦煌古韵",
    bpmRange: [60, 128],
    defaultBpm: 78,
    timeSignature: [4, 4],
    swing: 0,
    defaultTonic: "A",
    defaultMode: "pentatonic-minor",
    defaultPalette: "eastern-pluck",
    defaultReverb: 0.34,
    keywords: ["国风", "古风", "五声", "民乐", "江湖", "武侠", "竹林", "古筝", "二胡", "琵琶", "笛子", "箫", "中国", "汉服", "敦煌", "山水"],
    form: [
      { kind: "Intro", name: "散板引子 · 箫筝留白", bars: 2, energy: 0.2, activeRoles: ["harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "floating", density: "sparse" },
      { kind: "Verse", name: "主题呈现 · 五声拨弦", bars: 4, energy: 0.42, activeRoles: ["bass", "harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "arch", density: "lyrical" },
      { kind: "Bridge", name: "加花变奏 · 支声华彩", bars: 4, energy: 0.62, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "contrast", melodyLiftSemitones: 0, contour: "ascending", density: "flowing" },
      { kind: "Chorus", name: "交响齐奏 · 堂鼓助阵", bars: 4, energy: 0.92, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "climax", melodyLiftSemitones: 12, contour: "arch", density: "flowing", chorusDrumLift: true },
      { kind: "Outro", name: "余韵尾声 · 泛音收束", bars: 2, energy: 0.18, activeRoles: ["harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "descending", density: "sparse" },
    ],
    progressions: {
      main: [
        { semitone: 0, suffix: "m7", comment: "羽调式主音沉静铺陈" },
        { semitone: 10, suffix: "sus2", comment: "bVIIsus2 四五度空灵留白" },
        { semitone: 5, suffix: "sus2", comment: "IVsus2 宫徵色彩交替" },
        { semitone: 0, suffix: "sus4", comment: "isus4 东方非功能回环" },
      ],
      contrast: [
        { semitone: 3, suffix: "add9", comment: "宫调明亮转折" },
        { semitone: 10, suffix: "sus2", comment: "商调苍凉留白" },
        { semitone: 5, suffix: "sus2", comment: "角/清乐过渡" },
        { semitone: 7, suffix: "sus4", comment: "徵调开放悬停" },
      ],
      climax: [
        { semitone: 0, suffix: "m7", comment: "羽调交响齐奏" },
        { semitone: 8, suffix: "maj7", comment: "bVImaj7 山水舒展" },
        { semitone: 10, suffix: "add9", comment: "bVIIadd9 燕乐闰音豪迈" },
        { semitone: 0, suffix: "m9", comment: "im9 气韵落点" },
      ],
    },
    drumGroove: {
      grid: 16,
      swing: 0,
      lanes: [
        { midi: 36, steps: [1, 0, 0.58, 0.52, 0, 0.68, 0, 0.55, 0.94, 0, 0.58, 0.52, 0.7, 0, 0.78, 0] },
        { midi: 37, steps: [0.75, 0, 0, 0, 0.65, 0, 0, 0, 0.75, 0, 0, 0, 0.65, 0, 0.55, 0] },
      ],
    },
    bassStyle: "orchestral-pedal",
    harmonyStyle: "quartal-guofeng",
    trackMix: {
      melody: { instrumentId: "gm:fiddle", label: "二胡/弓弦主奏", pan: -0.15, gain: 0.96, reverbSend: 0.34, eq: { hpfHz: 190, lowDb: -1, midDb: 1.5, highDb: 1 } },
      harmony: { instrumentId: "gm:koto", label: "古筝/拨弦点状伴奏", pan: 0.42, gain: 0.86, reverbSend: 0.34, eq: { hpfHz: 95, lowDb: -1, midDb: 0.5, highDb: 1.5 } },
      bass: { instrumentId: "gm:cello", label: "大提琴低音托底", pan: 0.28, gain: 0.9, reverbSend: 0.26, eq: { hpfHz: 40, lowDb: 1.5, midDb: 0, highDb: -1.5 } },
      drums: { instrumentId: "gm:taiko_drum", label: "堂鼓 + 梆子点子", pan: 0, gain: 0.92, reverbSend: 0.36, eq: { hpfHz: 32, lowDb: 2, midDb: 0, highDb: 0 } },
    },
    craftSummary: "纯五声调式 + 四五度叠置和声（sus2/sus4，彻底避开西式 V7→I 伴奏带味）+ 堂鼓点子与散板留白气韵。",
    antiPitfalls: [
      "国风最大禁忌是硬套西式 V7→I 功能和声，会立刻变成「广场舞新民乐伴奏带」。",
      "古筝拨弦与弦乐切忌同八度齐奏，必须八度错开并保留至少 10% 散板留白。",
    ],
    freeLibrariesHint: "FluidR3_GM (Koto/Shakuhachi/Fiddle) + Pianobook 免费民乐包 + VSCO2 CE",
  },
  {
    id: "japan-anime-ost",
    category: "cinematic-world",
    icon: "🌸",
    name: "日系和风 / 动漫情感原声",
    shortLabel: "日系和风",
    subgenres: "和风都节 (Miyako-bushi) · 久石让式抒情 · 动漫情感 OST",
    bpmRange: [64, 136],
    defaultBpm: 84,
    timeSignature: [4, 4],
    swing: 0,
    defaultTonic: "E",
    defaultMode: "miyako-bushi",
    defaultPalette: "eastern-pluck",
    defaultReverb: 0.34,
    keywords: ["和风", "日系", "日本", "动漫", "anime", "久石让", "宫崎骏", "京都", "樱花", "都节", "尺八", "三味线", "神社", "物哀", "二次元"],
    form: [
      { kind: "Intro", name: "前奏 · 钢琴与筝的「間」", bars: 2, energy: 0.22, activeRoles: ["harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "floating", density: "sparse" },
      { kind: "Verse", name: "A 段 · 尺八幽玄呈示", bars: 4, energy: 0.45, activeRoles: ["bass", "harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "arch", density: "lyrical" },
      { kind: "Chorus", name: "副歌 · 弦乐与祭典太鼓", bars: 4, energy: 0.8, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "climax", melodyLiftSemitones: 12, contour: "ascending", density: "flowing", chorusDrumLift: true },
      { kind: "Bridge", name: "间奏 · 静默留白（間 ma）", bars: 2, energy: 0.24, activeRoles: ["harmony"], progressionVariant: "contrast", melodyLiftSemitones: 0, contour: "floating", density: "sparse" },
      { kind: "Outro", name: "尾奏 · 筝音消散", bars: 2, energy: 0.16, activeRoles: ["harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "descending", density: "sparse" },
    ],
    progressions: {
      main: [
        { semitone: 0, suffix: "sus4", comment: "主音四度悬置" },
        { semitone: 1, suffix: "maj7", comment: "bIImaj7 都节标志性小二度幽玄" },
        { semitone: 5, suffix: "sus2", comment: "IVsus2 笙四度叠置" },
        { semitone: 0, suffix: "sus4", comment: "主音静谧回归" },
      ],
      contrast: [
        { semitone: 8, suffix: "maj7", comment: "bVImaj7 物哀色彩" },
        { semitone: 0, suffix: "sus4", comment: "主音留白" },
      ],
      climax: [
        { semitone: 5, suffix: "maj7", comment: "IVmaj7 动漫情感抬升" },
        { semitone: 1, suffix: "maj7", comment: "bIImaj7 和风碰撞" },
        { semitone: 8, suffix: "maj7", comment: "bVImaj7 樱雪漫天" },
        { semitone: 0, suffix: "sus4", comment: "主音悬停收束" },
      ],
    },
    drumGroove: {
      grid: 16,
      swing: 0,
      lanes: [
        { midi: 36, steps: [1, 0, 0.5, 0, 0.8, 0, 0.5, 0, 1, 0, 0.5, 0, 0.72, 0, 0.62, 0.5] },
        { midi: 37, steps: [0.75, 0, 0, 0, 0, 0, 0, 0, 0.75, 0, 0, 0, 0, 0, 0, 0] },
      ],
    },
    bassStyle: "orchestral-pedal",
    harmonyStyle: "quartal-guofeng",
    trackMix: {
      melody: { instrumentId: "gm:shakuhachi", label: "尺八主奏", pan: -0.22, gain: 0.96, reverbSend: 0.42, eq: { hpfHz: 170, lowDb: -1, midDb: 1, highDb: 1 } },
      harmony: { instrumentId: "gm:koto", label: "日本筝 (Koto)", pan: 0.34, gain: 0.86, reverbSend: 0.34, eq: { hpfHz: 90, lowDb: -1, midDb: 0.5, highDb: 1.5 } },
      bass: { instrumentId: "gm:string_ensemble_1", label: "弱音弦乐铺底", pan: 0.08, gain: 0.84, reverbSend: 0.36, eq: { hpfHz: 50, lowDb: 1, midDb: 0, highDb: -1 } },
      drums: { instrumentId: "gm:taiko_drum", label: "祭典太鼓 + 拍子木", pan: 0, gain: 0.88, reverbSend: 0.34, eq: { hpfHz: 32, lowDb: 1.5, midDb: 0, highDb: 0 } },
    },
    craftSummary: "正宗日本都节音阶（1-b2-4-5-b6）+ 持续低音与四度簇（笙和声）+ 强制「間 (ma)」留白间奏。",
    antiPitfalls: [
      "都节音阶绝不可硬配西洋 V7→I 终止式，否则变成「和风皮+西洋骨」。",
      "尺八与长笛切忌同高音区重叠，容易高频刺耳。",
    ],
    freeLibrariesHint: "FluidR3_GM (Shakuhachi/Koto/Shamisen) + Spitfire LABS Soft Piano",
  },
  {
    id: "classical-neoclassical",
    category: "cinematic-world",
    icon: "🎹",
    name: "古典室内乐 / 浪漫派 / 新古典",
    shortLabel: "古典新古典",
    subgenres: "Classical Chamber · Romantic Piano · Neo-Classical (Einaudi/Yiruma)",
    bpmRange: [50, 96],
    defaultBpm: 68,
    timeSignature: [4, 4],
    swing: 0,
    defaultTonic: "C",
    defaultMode: "major",
    defaultPalette: "felt-piano",
    defaultReverb: 0.28,
    keywords: ["古典", "classical", "室内乐", "浪漫", "肖邦", "莫扎特", "贝多芬", "钢琴独奏", "新古典", "neoclassical", "einaudi", "yiruma", "奏鸣曲", "夜曲"],
    form: [
      { kind: "Intro", name: "呈示部 · 阿尔贝蒂低音", bars: 4, energy: 0.32, activeRoles: ["bass", "harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "arch", density: "lyrical" },
      { kind: "Verse", name: "发展部 · 五度循环与对位", bars: 4, energy: 0.56, activeRoles: ["bass", "harmony", "melody"], progressionVariant: "contrast", melodyLiftSemitones: 0, contour: "ascending", density: "flowing" },
      { kind: "Chorus", name: "浪漫高潮 · 同主音小下属借用", bars: 4, energy: 0.86, activeRoles: ["bass", "harmony", "melody"], progressionVariant: "climax", melodyLiftSemitones: 12, contour: "arch", density: "flowing" },
      { kind: "Outro", name: "再现与尾声 · 渐弱收束", bars: 2, energy: 0.22, activeRoles: ["harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "descending", density: "sparse" },
    ],
    progressions: {
      main: [
        { semitone: 0, suffix: "", comment: "I 古典主和弦" },
        { semitone: 9, suffix: "m", comment: "vi 关系小调呼应" },
        { semitone: 5, suffix: "", comment: "IV 下属展开" },
        { semitone: 7, suffix: "7", comment: "V7 导音收束动力" },
      ],
      contrast: [
        { semitone: 9, suffix: "m", comment: "vi 五度循环模进" },
        { semitone: 2, suffix: "m7", comment: "ii7 级进" },
        { semitone: 7, suffix: "7", comment: "V7 半终止蓄力" },
        { semitone: 8, suffix: "maj7", comment: "bVImaj7 欺骗终止情绪下坠" },
      ],
      climax: [
        { semitone: 0, suffix: "", comment: "I 浪漫主和弦" },
        { semitone: 5, suffix: "", comment: "IV 情感舒展" },
        { semitone: 5, suffix: "m6", comment: "ivm6 浪漫派核心借用下属小和弦" },
        { semitone: 0, suffix: "maj7", comment: "Imaj7 温柔归宿" },
      ],
    },
    drumGroove: {
      grid: 16,
      swing: 0,
      lanes: [{ midi: 36, steps: [0.4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }],
    },
    bassStyle: "classical-alberti-root",
    harmonyStyle: "alberti-classical",
    trackMix: {
      melody: { instrumentId: "gm:violin", label: "独奏小提琴/右手旋律", pan: -0.38, gain: 0.94, reverbSend: 0.3, eq: { hpfHz: 75, lowDb: 0, midDb: 1, highDb: 1 } },
      harmony: { instrumentId: "gm:acoustic_grand_piano", label: "音乐会三角钢琴", pan: -0.14, gain: 0.88, reverbSend: 0.28, eq: { hpfHz: 35, lowDb: 0, midDb: 0, highDb: 0.5 } },
      bass: { instrumentId: "gm:cello", label: "室内乐大提琴", pan: 0.32, gain: 0.92, reverbSend: 0.28, eq: { hpfHz: 38, lowDb: 1.5, midDb: 0, highDb: -1 } },
      drums: { instrumentId: "gm:timpani", label: "静音（纯原声室内乐）", pan: 0, gain: 0.5, reverbSend: 0.28, eq: { hpfHz: 35, lowDb: 0, midDb: 0, highDb: 0 } },
    },
    craftSummary: "阿尔贝蒂分解低音（根-五-三-五）+ 浪漫派 IV→ivm6 小下属借用 + 统一室内乐厅混响与低音音程洁净校验。",
    antiPitfalls: [
      "室内乐各乐器必须共用同一个音乐厅混响空间，切忌每轨各自挂不同混响。",
      "钢琴左手 C2 以下叠三度必糊，只允许根音与五度支撑。",
    ],
    freeLibrariesHint: "Salamander Grand Piano (SFZ) + VSCO2 CE 室内弦乐 (CC0)",
  },
  {
    id: "ambient-postrock",
    category: "cinematic-world",
    icon: "🌌",
    name: "氛围音乐 / 后摇滚 / Lo-Fi 治愈",
    shortLabel: "氛围治愈",
    subgenres: "Ambient · Post-Rock · Lo-Fi Chill · New Age · Sci-Fi",
    bpmRange: [54, 92],
    defaultBpm: 72,
    timeSignature: [4, 4],
    swing: 0.14,
    defaultTonic: "F",
    defaultMode: "lydian",
    defaultPalette: "scifi-ambient",
    defaultReverb: 0.54,
    keywords: ["氛围", "ambient", "后摇", "post-rock", "postrock", "lofi", "lo-fi", "治愈", "冥想", "助眠", "雨夜", "星空", "深空", "科幻", "scifi", "new age", "安静", "独行"],
    form: [
      { kind: "Intro", name: "Drone · 星空长音建立", bars: 2, energy: 0.16, activeRoles: ["harmony"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "floating", density: "sparse" },
      { kind: "Verse", name: "动机浮现 · 轻呼吸留白", bars: 4, energy: 0.34, activeRoles: ["bass", "harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "floating", density: "sparse" },
      { kind: "Chorus", name: "Crescendo · 纹理层叠升腾", bars: 4, energy: 0.72, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "climax", melodyLiftSemitones: 12, contour: "ascending", density: "lyrical" },
      { kind: "Outro", name: "Decay · 逐层剥离残响", bars: 2, energy: 0.14, activeRoles: ["harmony", "melody"], progressionVariant: "contrast", melodyLiftSemitones: 0, contour: "descending", density: "sparse" },
    ],
    progressions: {
      main: [
        { semitone: 0, suffix: "maj7", comment: "Imaj7 失重星海" },
        { semitone: 2, suffix: "add9", comment: "IIadd9 Lydian #4 梦幻微光" },
        { semitone: 0, suffix: "maj9", comment: "Imaj9 缓慢呼吸" },
        { semitone: 5, suffix: "maj7", comment: "IVmaj7 无终止漂移" },
      ],
      contrast: [
        { semitone: 0, suffix: "sus2", comment: "Isus2 模糊大小调悬置" },
        { semitone: 7, suffix: "add9", comment: "Vadd9 远景消散" },
      ],
      climax: [
        { semitone: 0, suffix: "maj7", comment: "Imaj7 后摇层叠起步" },
        { semitone: 2, suffix: "add9", comment: "IIadd9 升腾" },
        { semitone: 4, suffix: "m9", comment: "iii9 宽广光晕" },
        { semitone: 0, suffix: "maj9", comment: "Imaj9 不解决的高潮" },
      ],
    },
    drumGroove: {
      grid: 16,
      swing: 0.14,
      lanes: [
        { midi: 36, steps: [0.78, 0, 0, 0.36, 0, 0, 0, 0, 0, 0.45, 0, 0, 0, 0, 0, 0] },
        { midi: 38, steps: [0, 0, 0, 0, 0.62, 0, 0, 0, 0, 0, 0, 0, 0.58, 0, 0, 0.3] },
        { midi: 42, steps: [0.42, 0, 0.32, 0, 0.42, 0, 0.32, 0, 0.42, 0, 0.32, 0, 0.42, 0, 0.36, 0] },
      ],
    },
    bassStyle: "orchestral-pedal",
    harmonyStyle: "ambient-sustained",
    trackMix: {
      melody: { instrumentId: "gm:celesta", label: "星光钢片琴/轻钢琴", pan: -0.22, gain: 0.9, reverbSend: 0.48, eq: { hpfHz: 140, lowDb: -1, midDb: 0, highDb: 1 } },
      harmony: { instrumentId: "gm:pad_7_halo", label: "极光 Halo 铺底", pan: 0.24, gain: 0.8, reverbSend: 0.62, eq: { hpfHz: 210, lowDb: -3, midDb: -1, highDb: 1 } },
      bass: { instrumentId: "gm:synth_bass_2", label: "深沉柔和低音", pan: 0, gain: 0.88, reverbSend: 0.16, eq: { hpfHz: 28, lowDb: 2, midDb: -1, highDb: -2 } },
      drums: { instrumentId: "synth:lofi-kit", label: "Lo-Fi 轻摇摆脉冲", pan: 0, gain: 0.72, reverbSend: 0.24, eq: { hpfHz: 45, lowDb: 0, midDb: -1, highDb: -2 } },
    },
    craftSummary: "Lydian #4 梦幻漂浮（禁用 V7→I）+ 分层 HPF 错频防雾化 + 稀疏呼吸动机靠混响长尾相连。",
    antiPitfalls: [
      "多层 Pad 全挤在 200–500Hz 会变成一团灰雾，每层必须用 HPF 阶梯切频。",
      "混响湿声超过 0.7 会丢失清晰事件感，必须保留至少 1 个偏干的主角音色。",
    ],
    freeLibrariesHint: "Spitfire LABS Soft Piano + Valhalla Supermassive (免费) + Vital",
  },
  {
    id: "celtic-tango-world",
    category: "cinematic-world",
    icon: "🪗",
    name: "阿根廷探戈 / 凯尔特 / 世界融合",
    shortLabel: "探戈世界",
    subgenres: "Argentine Tango · Celtic 6/8 Jig · Flamenco / World Fusion",
    bpmRange: [96, 134],
    defaultBpm: 116,
    timeSignature: [4, 4],
    swing: 0,
    defaultTonic: "A",
    defaultMode: "harmonic-minor",
    defaultPalette: "warm-strings",
    defaultReverb: 0.26,
    keywords: ["探戈", "tango", "凯尔特", "celtic", "世界", "world", "异域", "拉丁", "latin", "弗拉门戈", "flamenco", "手风琴", "小酒馆", "舞曲", "吉普赛"],
    form: [
      { kind: "Intro", name: "Intro · 手风琴与 Marcato 断奏", bars: 2, energy: 0.42, activeRoles: ["bass", "harmony"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "descending", density: "lyrical" },
      { kind: "Verse", name: "A 段 · 哈巴涅拉切分主题", bars: 4, energy: 0.64, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "arch", density: "flowing" },
      { kind: "Bridge", name: "间奏 · 降二级戏剧华彩", bars: 4, energy: 0.56, activeRoles: ["bass", "harmony", "melody"], progressionVariant: "contrast", melodyLiftSemitones: 0, contour: "descending", density: "lyrical" },
      { kind: "Chorus", name: "终段 · 激情全奏与断奏定格", bars: 4, energy: 0.94, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "climax", melodyLiftSemitones: 12, contour: "ascending", density: "flowing", chorusDrumLift: true },
    ],
    progressions: {
      main: [
        { semitone: 0, suffix: "m", comment: "i 探戈和声小调核心" },
        { semitone: 5, suffix: "m", comment: "iv 深情推进" },
        { semitone: 7, suffix: "7", comment: "V7 强烈导音拉扯" },
        { semitone: 0, suffix: "m", comment: "i 利落断奏回归" },
      ],
      contrast: [
        { semitone: 0, suffix: "m", comment: "i 屏息" },
        { semitone: 1, suffix: "", comment: "bII Phrygian 弗拉门戈戏剧张力" },
        { semitone: 8, suffix: "maj7", comment: "bVImaj7 热情舒展" },
        { semitone: 7, suffix: "7", comment: "V7 强回" },
      ],
      climax: [
        { semitone: 8, suffix: "", comment: "bVI 激情抬升" },
        { semitone: 1, suffix: "", comment: "bII 双降戏剧峰" },
        { semitone: 7, suffix: "7", comment: "V7 决绝张力" },
        { semitone: 0, suffix: "m", comment: "i Marcato 断奏落点" },
      ],
    },
    drumGroove: {
      grid: 16,
      swing: 0,
      lanes: [
        { midi: 36, steps: [1, 0, 0, 0.85, 0.72, 0, 0.68, 0, 1, 0, 0, 0.85, 0.72, 0, 0.68, 0] },
        { midi: 37, steps: [0.82, 0, 0, 0.7, 0, 0, 0.72, 0, 0.82, 0, 0, 0.7, 0, 0, 0.72, 0] },
      ],
    },
    bassStyle: "tango-marcato",
    harmonyStyle: "tango-habanera",
    trackMix: {
      melody: { instrumentId: "gm:accordion", label: "班多钮/手风琴主奏", pan: -0.18, gain: 0.96, reverbSend: 0.26, eq: { hpfHz: 120, lowDb: 0, midDb: 1.5, highDb: 1 } },
      harmony: { instrumentId: "gm:acoustic_guitar_nylon", label: "尼龙吉他/钢琴哈巴涅拉", pan: 0.34, gain: 0.86, reverbSend: 0.22, eq: { hpfHz: 95, lowDb: -1, midDb: 1, highDb: 1 } },
      bass: { instrumentId: "gm:acoustic_bass", label: "Marcato 断奏低音", pan: 0, gain: 1.0, reverbSend: 0.16, eq: { hpfHz: 36, lowDb: 2.5, midDb: 1, highDb: -1 } },
      drums: { instrumentId: "synth:acoustic-kit", label: "哈巴涅拉切分打击", pan: 0.1, gain: 0.86, reverbSend: 0.18, eq: { hpfHz: 55, lowDb: 1, midDb: 0.5, highDb: 1 } },
    },
    craftSummary: "正宗哈巴涅拉节奏细胞（0,3,4,6 / 8,11,12,14）+ 低音 40% 极短 Marcato 断奏 + 和声小调与 bII 戏剧撞色。",
    antiPitfalls: [
      "探戈低音如果拖成长音就会立刻丧失灵魂，必须保持 <=40% 时值利落断奏。",
      "手风琴与弦乐不要同时抢中频 500–1200Hz，用声像和休止错开呼吸。",
    ],
    freeLibrariesHint: "FluidR3_GM (Accordion/Fiddle/Nylon Guitar) + Pianobook 民族乐器包",
  },
];

export const ALL_GENRE_MAP: Record<AllGenreId, GenreBlueprint> = Object.fromEntries(
  ALL_GENRE_BLUEPRINTS.map((g) => [g.id, g]),
) as Record<AllGenreId, GenreBlueprint>;

export function getGenreBlueprint(id: string): GenreBlueprint | undefined {
  return ALL_GENRE_MAP[id as AllGenreId];
}

/**
 * Matches a Chinese or English natural-language prompt to the closest of the 16 industry genres.
 */
export function matchGenreFromPrompt(prompt: string): GenreBlueprint | null {
  const q = prompt.trim().toLowerCase();
  if (!q) return null;

  let best: { genre: GenreBlueprint; score: number } | null = null;
  for (const genre of ALL_GENRE_BLUEPRINTS) {
    let score = 0;
    for (const kw of genre.keywords) {
      const k = kw.toLowerCase();
      if (q.includes(k)) {
        // Longer, more specific keywords get stronger weight
        score += Math.max(2, k.length);
      }
    }
    if (score > 0 && (!best || score > best.score)) {
      best = { genre, score };
    }
  }
  return best?.genre ?? null;
}

function resolveChordSymbol(tonicChroma: number, deg: GenreChordDegree): string {
  const rootChroma = (tonicChroma + deg.semitone) % 12;
  const rootName = PITCH_NAMES_SHARP[rootChroma]!;
  return `${rootName}${deg.suffix}`;
}

function resolveModalChord(tonicChroma: number, degree: GenreChordDegree, mode: MusicalMode): string {
  const scale = MODE_INTERVALS[mode];
  const root = scale.reduce((nearest, semitone) =>
    Math.abs(semitone - degree.semitone) < Math.abs(nearest - degree.semitone) ? semitone : nearest);
  const symbol = resolveChordSymbol(tonicChroma, { ...degree, semitone: root });
  const chord = Chord.get(symbol);
  const fits = (offset: number) => scale.includes((root + offset) % 12);
  if (chord.notes.every((note) => scale.includes(((Note.chroma(note) ?? 0) - tonicChroma + 12) % 12))) {
    return symbol;
  }
  const suffix = fits(7) && fits(4) ? "" : fits(7) && fits(3) ? "m" : fits(6) && fits(3) ? "dim" : fits(7) ? "5" : "";
  return resolveChordSymbol(tonicChroma, { ...degree, semitone: root, suffix });
}

function getChordRootAndMidis(symbol: string, octave = 4): { rootName: string; rootMidi: number; chordMidis: number[] } {
  const parsed = Chord.get(symbol);
  const rootName = parsed.tonic || symbol.match(/^[A-G][b#]?/)?.[0] || "C";
  const rootMidi = Note.midi(`${rootName}2`) ?? 40;
  const notes = parsed.notes.length > 0 ? parsed.notes : [rootName];
  const rawMidis = notes.map((n, idx) => {
    const base = Note.midi(`${n}${octave}`) ?? 60 + idx * 4;
    return base;
  });
  return { rootName, rootMidi, chordMidis: enforceLowIntervalLimit(rawMidis) };
}

function buildSectionDrumNotes(
  genre: GenreBlueprint,
  sec: GenreSectionBlueprint,
  secId: string,
  secStartTick: number,
  barTicks: number,
  ppq: number,
  groove = genre.drumGroove,
): NoteEvent[] {
  if (!sec.activeRoles.includes("drums")) return [];
  const stepTicks = Math.round(barTicks / groove.grid);
  const notes: NoteEvent[] = [];
  const energyScale = 0.72 + sec.energy * 0.28;

  for (let b = 0; b < sec.bars; b += 1) {
    const barStart = secStartTick + b * barTicks;

    // Crash at section start or chorus downbeat (DS Law #5 & #8)
    if (sec.chorusDrumLift && (b === 0 || b % 4 === 0) && groove.grid === 16) {
      notes.push({
        id: `dr-${secId}-${b}-crash`,
        midi: 49,
        startTick: barStart,
        durationTicks: Math.round(ppq * 0.9),
        velocity: Math.min(127, Math.round(108 * energyScale)),
      });
    }

    for (const lane of groove.lanes) {
      for (let st = 0; st < groove.grid; st += 1) {
        const velFrac = lane.steps[st] ?? 0;
        if (velFrac <= 0) continue;

        // Apply authentic swing offset to off-beat steps (odd 16th/8th steps when grid=16)
        let swingOffset = 0;
        if (groove.grid === 16 && groove.swing > 0 && st % 2 === 1) {
          swingOffset = Math.round(stepTicks * groove.swing * 0.55);
        }

        const startTick = barStart + st * stepTicks + swingOffset;
        if (startTick >= barStart + barTicks) continue;

        // Deterministic micro-velocity variation to avoid robotic machine-gun feel
        const humanDelta = ((b * 7 + st * 3) % 5) - 2;
        const vel = Math.max(
          18,
          Math.min(127, Math.round(velFrac * 120 * energyScale) + humanDelta),
        );

        notes.push({
          id: `dr-${secId}-${b}-${lane.midi}-${st}`,
          midi: lane.midi,
          startTick,
          durationTicks: Math.max(120, Math.round(stepTicks * 0.85)),
          velocity: vel,
        });
      }
    }

    // Chorus Ride cymbal lift for Rock / Pop / Metal
    if (sec.chorusDrumLift && (genre.id === "rock-alt" || genre.id === "pop-modern")) {
      for (let q = 0; q < 4; q += 1) {
        notes.push({
          id: `dr-${secId}-${b}-ride-${q}`,
          midi: 51,
          startTick: barStart + Math.round(q * barTicks / 4),
          durationTicks: Math.round(ppq * 0.5),
          velocity: Math.round((q % 2 === 0 ? 84 : 68) * energyScale),
        });
      }
    }

    // Trap / Future Bass 32nd-note hi-hat rolls on even bars
    if (groove.rolls && (b % 2 === 1 || sec.chorusDrumLift)) {
      for (const roll of groove.rolls) {
        const subStepTicks = Math.max(60, Math.round(stepTicks / Math.max(2, roll.subdivisions)));
        const count = Math.max(2, roll.subdivisions * 2);
        for (let r = 0; r < count; r += 1) {
          const t = barStart + roll.atStep * stepTicks + r * subStepTicks;
          if (t >= barStart + barTicks) break;
          const frac = count > 1 ? r / (count - 1) : 1;
          const v = roll.fromVel + (roll.toVel - roll.fromVel) * frac;
          notes.push({
            id: `dr-${secId}-${b}-roll-${roll.atStep}-${r}`,
            midi: roll.midi,
            startTick: t,
            durationTicks: Math.max(60, Math.round(subStepTicks * 0.85)),
            velocity: Math.max(20, Math.min(127, Math.round(v * 120 * energyScale))),
          });
        }
      }
    }
  }

  return notes;
}

function buildSectionBassNotes(
  genre: GenreBlueprint,
  sec: GenreSectionBlueprint,
  secId: string,
  secStartTick: number,
  barTicks: number,
  ppq: number,
  barSymbols: string[],
): NoteEvent[] {
  if (!sec.activeRoles.includes("bass")) return [];
  const notes: NoteEvent[] = [];
  const eighth = Math.round(ppq / 2);
  const sixteenth = Math.round(ppq / 4);
  const velBase = Math.round(78 + sec.energy * 32);

  for (let b = 0; b < sec.bars; b += 1) {
    const barStart = secStartTick + b * barTicks;
    const symbol = barSymbols[b] ?? "C";
    const nextSymbol = barSymbols[(b + 1) % barSymbols.length] ?? symbol;
    const { rootMidi } = getChordRootAndMidis(symbol, 4);
    const { rootMidi: nextRootMidi } = getChordRootAndMidis(nextSymbol, 4);
    // Keep bass cleanly inside E1(28)..G2(43)
    const bassRoot = rootMidi < 28 ? rootMidi + 12 : rootMidi > 43 ? rootMidi - 12 : rootMidi;
    const nextRoot = nextRootMidi < 28 ? nextRootMidi + 12 : nextRootMidi > 43 ? nextRootMidi - 12 : nextRootMidi;
    const fifth = bassRoot + 7;
    const oct = bassRoot + 12;

    switch (genre.bassStyle) {
      case "edm-offbeat-sidechain": {
        // Off-beat 8th notes (steps 2, 6, 10, 14) naturally sidechained away from Four-on-the-Floor kick!
        for (let q = 0; q < 4; q += 1) {
          notes.push({
            id: `bs-${secId}-${b}-eb${q}`,
            midi: bassRoot,
            startTick: barStart + q * ppq + eighth,
            durationTicks: Math.round(eighth * 0.88),
            velocity: Math.min(127, velBase + 6),
          });
        }
        break;
      }
      case "synthwave-16th-octave": {
        // Classic 80s driving 16th-note root-octave pumping analog bass
        for (let s = 0; s < 16; s += 1) {
          const isOct = s % 4 === 2;
          notes.push({
            id: `bs-${secId}-${b}-sw${s}`,
            midi: isOct ? oct : bassRoot,
            startTick: barStart + s * sixteenth,
            durationTicks: Math.round(sixteenth * 0.82),
            velocity: s % 4 === 0 ? Math.min(127, velBase + 4) : Math.max(55, velBase - 14),
          });
        }
        break;
      }
      case "rock-pick-8th": {
        // Driving 8th-note pick bass with beat-4 chromatic/5th approach to next bar root
        for (let e = 0; e < 8; e += 1) {
          const m = e === 7 ? (nextRoot > bassRoot ? nextRoot - 1 : nextRoot + 1) : e === 6 ? fifth : bassRoot;
          notes.push({
            id: `bs-${secId}-${b}-rk${e}`,
            midi: m,
            startTick: barStart + e * eighth,
            durationTicks: Math.round(eighth * 0.86),
            velocity: e % 2 === 0 ? Math.min(127, velBase + 4) : Math.max(60, velBase - 10),
          });
        }
        break;
      }
      case "metal-chug-16th": {
        // Tight 16th palm-muted gallop matching double kick
        for (let s = 0; s < 16; s += 1) {
          const m = s >= 14 ? fifth : bassRoot;
          notes.push({
            id: `bs-${secId}-${b}-mt${s}`,
            midi: m,
            startTick: barStart + s * sixteenth,
            durationTicks: Math.round(sixteenth * 0.78),
            velocity: s % 4 === 0 ? Math.min(127, velBase + 8) : Math.max(62, velBase - 12),
          });
        }
        break;
      }
      case "trap-808-sub": {
        // Long sustained 808 sub notes placed on iconic Trap syncopated steps (0, 6, 10)
        const pattern = [
          { step: 0, durSteps: 5, pitch: bassRoot },
          { step: 6, durSteps: 4, pitch: bassRoot },
          { step: 10, durSteps: 5, pitch: sec.melodyLiftSemitones >= 12 ? oct : fifth },
        ];
        for (let p = 0; p < pattern.length; p += 1) {
          const hit = pattern[p]!;
          notes.push({
            id: `bs-${secId}-${b}-808-${p}`,
            midi: hit.pitch,
            startTick: barStart + hit.step * sixteenth,
            durationTicks: hit.durSteps * sixteenth - 40,
            velocity: Math.min(127, velBase + 10),
          });
        }
        break;
      }
      case "funk-slap-16th": {
        // Syncopated Funk slap/pop with deliberate 16th pocket rests
        const hits = [
          { step: 0, pitch: bassRoot, dur: 2, vel: velBase + 8 },
          { step: 3, pitch: oct, dur: 1, vel: velBase },
          { step: 6, pitch: fifth, dur: 2, vel: velBase + 2 },
          { step: 10, pitch: bassRoot, dur: 2, vel: velBase + 6 },
          { step: 14, pitch: oct, dur: 1, vel: velBase - 4 },
        ];
        for (let i = 0; i < hits.length; i += 1) {
          const h = hits[i]!;
          notes.push({
            id: `bs-${secId}-${b}-fk${i}`,
            midi: h.pitch,
            startTick: barStart + h.step * sixteenth,
            durationTicks: Math.max(100, h.dur * sixteenth - 40),
            velocity: Math.min(127, h.vel),
          });
        }
        break;
      }
      case "jazz-walking": {
        // Quarter-note Walking Bass: Root -> 3rd/5th -> 5th -> chromatic leading-tone approach into next bar!
        const parsed = Chord.get(symbol);
        const isMinor = parsed.quality === "Minor" || symbol.includes("m");
        const third = bassRoot + (isMinor ? 3 : 4);
        const approach = nextRoot > bassRoot ? nextRoot - 1 : nextRoot + 1;
        const walk = [bassRoot, third, fifth, approach];
        for (let q = 0; q < 4; q += 1) {
          notes.push({
            id: `bs-${secId}-${b}-wk${q}`,
            midi: walk[q]!,
            startTick: barStart + q * ppq,
            durationTicks: Math.round(ppq * 0.92),
            velocity: q === 0 || q === 2 ? velBase : velBase - 8,
          });
        }
        break;
      }
      case "tango-marcato": {
        // Iconic Argentine Tango staccatissimo marcato bass (<= 40% note gate!) + Habanera anticipation
        const hits = [
          { step: 0, pitch: bassRoot },
          { step: 3, pitch: fifth },
          { step: 4, pitch: bassRoot },
          { step: 6, pitch: fifth },
          { step: 8, pitch: bassRoot },
          { step: 11, pitch: fifth },
          { step: 12, pitch: bassRoot },
          { step: 14, pitch: nextRoot > bassRoot ? nextRoot - 1 : nextRoot + 1 },
        ];
        for (let i = 0; i < hits.length; i += 1) {
          const h = hits[i]!;
          notes.push({
            id: `bs-${secId}-${b}-tg${i}`,
            midi: h.pitch,
            startTick: barStart + h.step * sixteenth,
            durationTicks: Math.round(eighth * 0.4), // Strictly <= 40% gate!
            velocity: i % 4 === 0 ? Math.min(127, velBase + 10) : velBase - 4,
          });
        }
        break;
      }
      case "pop-octave": {
        // Verse root+5th; Chorus driving root-octave jump (step 0/3/6/10)
        if (sec.chorusDrumLift) {
          const steps = [0, 3, 6, 8, 10, 14];
          steps.forEach((st, idx) => {
            notes.push({
              id: `bs-${secId}-${b}-po${idx}`,
              midi: idx % 2 === 1 ? oct : bassRoot,
              startTick: barStart + st * sixteenth,
              durationTicks: Math.round(eighth * 0.9),
              velocity: idx % 2 === 0 ? velBase + 4 : velBase - 6,
            });
          });
        } else {
          notes.push(
            { id: `bs-${secId}-${b}-p0`, midi: bassRoot, startTick: barStart, durationTicks: ppq * 2 - 40, velocity: velBase },
            { id: `bs-${secId}-${b}-p1`, midi: fifth, startTick: barStart + ppq * 2, durationTicks: ppq - 40, velocity: velBase - 8 },
            { id: `bs-${secId}-${b}-p2`, midi: bassRoot, startTick: barStart + ppq * 3, durationTicks: ppq - 40, velocity: velBase - 6 },
          );
        }
        break;
      }
      case "chiptune-triangle": {
        for (let q = 0; q < 4; q += 1) {
          notes.push({
            id: `bs-${secId}-${b}-ch${q}`,
            midi: q % 2 === 0 ? bassRoot + 12 : fifth + 12,
            startTick: barStart + q * ppq,
            durationTicks: Math.round(ppq * 0.72),
            velocity: q === 0 ? velBase : velBase - 12,
          });
        }
        break;
      }
      case "classical-alberti-root":
      case "orchestral-pedal":
      default: {
        const halfBar = Math.round(barTicks / 2);
        notes.push(
          { id: `bs-${secId}-${b}-o0`, midi: bassRoot, startTick: barStart, durationTicks: halfBar - 40, velocity: velBase },
          { id: `bs-${secId}-${b}-o1`, midi: fifth, startTick: barStart + halfBar, durationTicks: barTicks - halfBar - 40, velocity: velBase - 8 },
        );
        break;
      }
    }
  }

  return notes;
}

function buildSectionHarmonyNotes(
  genre: GenreBlueprint,
  sec: GenreSectionBlueprint,
  secId: string,
  secStartTick: number,
  barTicks: number,
  ppq: number,
  barSymbols: string[],
): NoteEvent[] {
  if (!sec.activeRoles.includes("harmony")) return [];
  const notes: NoteEvent[] = [];
  const eighth = Math.round(ppq / 2);
  const sixteenth = Math.round(ppq / 4);
  const velBase = Math.round(64 + sec.energy * 28);

  for (let b = 0; b < sec.bars; b += 1) {
    const barStart = secStartTick + b * barTicks;
    const symbol = barSymbols[b] ?? "C";
    const { rootName, chordMidis } = getChordRootAndMidis(symbol, 4);
    const rootOct3 = Note.midi(`${rootName}3`) ?? 52;

    switch (genre.harmonyStyle) {
      case "power-chords": {
        // Authentic Rock/Metal Power Chord: Root + 5th + Octave (strictly omitting 3rd!)
        const pwr = enforceLowIntervalLimit([rootOct3, rootOct3 + 7, rootOct3 + 12]);
        const hits = sec.chorusDrumLift ? [0, 4, 8, 12] : [0, 3, 6, 8, 11, 14];
        hits.forEach((st, idx) => {
          pwr.forEach((m, mi) => {
            notes.push({
              id: `hm-${secId}-${b}-pw${idx}-${mi}`,
              midi: m,
              startTick: barStart + st * sixteenth,
              durationTicks: sec.chorusDrumLift ? ppq - 40 : Math.round(eighth * 0.85),
              velocity: idx % 2 === 0 ? Math.min(127, velBase + 8) : velBase - 6,
            });
          });
        });
        break;
      }
      case "spiccato-16th": {
        // Hollywood / JRPG 16th-note driving string spiccato ostinato with 4-tier dynamic pulse
        const pattern = [
          chordMidis[0]!,
          chordMidis[1] ?? chordMidis[0]! + 7,
          chordMidis[2] ?? chordMidis[0]! + 12,
          chordMidis[1] ?? chordMidis[0]! + 7,
        ];
        const dyn = [1.0, 0.72, 0.82, 0.75];
        for (let s = 0; s < 16; s += 1) {
          notes.push({
            id: `hm-${secId}-${b}-sp${s}`,
            midi: pattern[s % pattern.length]!,
            startTick: barStart + s * sixteenth,
            durationTicks: Math.round(sixteenth * 0.75),
            velocity: Math.max(40, Math.min(120, Math.round(velBase * dyn[s % 4]!))),
          });
        }
        break;
      }
      case "chiptune-arp-16th": {
        // Retro NES 16th pseudo-polyphony fast arpeggio [0, 3/4, 7, 12, 7, 3/4]
        const arp = [
          chordMidis[0]!,
          chordMidis[1] ?? chordMidis[0]! + 4,
          chordMidis[2] ?? chordMidis[0]! + 7,
          chordMidis[0]! + 12,
        ];
        for (let s = 0; s < 16; s += 1) {
          notes.push({
            id: `hm-${secId}-${b}-ca${s}`,
            midi: arp[s % arp.length]!,
            startTick: barStart + s * sixteenth,
            durationTicks: Math.round(sixteenth * 0.78),
            velocity: s % 4 === 0 ? velBase : velBase - 14,
          });
        }
        break;
      }
      case "quartal-guofeng": {
        // Quartal / Quintal East-Asian voicing (Root, 4th/5th, 9th/Octave — avoiding Western triad gravity)
        const r = Math.max(55, rootOct3 + 12);
        const quartal = enforceLowIntervalLimit([r, r + 5, r + 7, r + 12]);
        const steps = [0, 3, 6, 8, 12, 14];
        steps.forEach((st, idx) => {
          notes.push({
            id: `hm-${secId}-${b}-gf${idx}`,
            midi: quartal[idx % quartal.length]!,
            startTick: barStart + st * sixteenth,
            durationTicks: Math.round(ppq * 0.9),
            velocity: idx % 2 === 0 ? velBase : velBase - 12,
          });
        });
        break;
      }
      case "alberti-classical": {
        // Authentic Classical Alberti Bass: Root - 5th - 3rd - 5th in smooth 8ths/16ths
        const low = Math.max(48, rootOct3);
        const third = chordMidis[1] ? chordMidis[1]! - 12 : low + 4;
        const fifth = chordMidis[2] ? chordMidis[2]! - 12 : low + 7;
        const seq = [low, fifth, third < low ? third + 12 : third, fifth];
        for (let e = 0; e < 8; e += 1) {
          notes.push({
            id: `hm-${secId}-${b}-ab${e}`,
            midi: seq[e % 4]!,
            startTick: barStart + e * eighth,
            durationTicks: Math.round(eighth * 0.92),
            velocity: e % 4 === 0 ? velBase : velBase - 14,
          });
        }
        break;
      }
      case "jazz-comping-rootless":
      case "neosoul-rootless-9th": {
        // Rootless 3-7-9 spread voicing comping on syncopated jazz/neo-soul beats (0 and 6/10)
        const rootless = chordMidis.length >= 3 ? chordMidis.slice(1, 4) : chordMidis;
        const compSteps = genre.harmonyStyle === "jazz-comping-rootless" ? [0, 6, 11] : [0, 6, 12];
        compSteps.forEach((st, idx) => {
          rootless.forEach((m, mi) => {
            notes.push({
              id: `hm-${secId}-${b}-jc${idx}-${mi}`,
              midi: m,
              startTick: barStart + st * sixteenth,
              durationTicks: Math.round(ppq * 0.85),
              velocity: idx === 0 ? velBase : velBase - 10,
            });
          });
        });
        break;
      }
      case "tango-habanera": {
        // Argentine Tango 3+3+2 tresillo / Habanera comping stabs
        const stabs = [0, 6, 12];
        stabs.forEach((st, idx) => {
          chordMidis.slice(0, 3).forEach((m, mi) => {
            notes.push({
              id: `hm-${secId}-${b}-th${idx}-${mi}`,
              midi: m,
              startTick: barStart + st * sixteenth,
              durationTicks: Math.round(eighth * 0.72),
              velocity: idx === 0 ? velBase + 8 : velBase - 4,
            });
          });
        });
        break;
      }
      case "supersaw-wide":
      case "synth-pad-arp": {
        // Wide 7/9 upper voicings (omitting low mud, clean sidechain pump on beat off-hits in Drop)
        const spread = enforceLowIntervalLimit(
          chordMidis.map((m, idx) => (idx === 0 ? m : m + (idx >= 2 ? 12 : 0))),
        );
        if (sec.chorusDrumLift) {
          for (let q = 0; q < 4; q += 1) {
            spread.slice(0, 4).forEach((m, mi) => {
              notes.push({
                id: `hm-${secId}-${b}-sw${q}-${mi}`,
                midi: m,
                startTick: barStart + q * ppq + Math.round(sixteenth * 0.5),
                durationTicks: Math.round(ppq * 0.78),
                velocity: velBase,
              });
            });
          }
        } else {
          spread.slice(0, 4).forEach((m, mi) => {
            notes.push({
              id: `hm-${secId}-${b}-sp${mi}`,
              midi: m,
              startTick: barStart,
              durationTicks: barTicks - 60,
              velocity: velBase - 10,
            });
          });
        }
        break;
      }
      case "pop-syncopated": {
        const comp = sec.chorusDrumLift ? [0, 3, 6, 8, 12, 14] : [0, 6, 12];
        comp.forEach((st, idx) => {
          chordMidis.slice(0, 3).forEach((m, mi) => {
            notes.push({
              id: `hm-${secId}-${b}-pp${idx}-${mi}`,
              midi: m,
              startTick: barStart + st * sixteenth,
              durationTicks: Math.round(ppq * 0.8),
              velocity: idx === 0 ? velBase : velBase - 8,
            });
          });
        });
        break;
      }
      case "trap-sparse-bell":
      case "ambient-sustained":
      default: {
        chordMidis.slice(0, 4).forEach((m, mi) => {
          notes.push({
            id: `hm-${secId}-${b}-am${mi}`,
            midi: m,
            startTick: barStart,
            durationTicks: barTicks - 80,
            velocity: Math.max(48, velBase - 12),
          });
        });
        break;
      }
    }
  }

  return notes;
}

export interface ComposeByGenreResult {
  project: OmpProject;
  genre: GenreBlueprint;
  autoFixedAvoidCount: number;
  lowIntervalViolations: number;
  summary: string;
}

type GenreCompositionSection = GenreSectionBlueprint & { timeSignature?: SectionSpec["timeSignature"] };

/**
 * Generates a complete, multi-section, industry-authentic OmpProject for ANY of the 16 genres.
 * Pure & deterministic: never mutates `baseProject`.
 */
export function composeFullSongByGenre(
  baseProject: OmpProject,
  genreId: AllGenreId,
  seed = 17,
  options?: {
    title?: string;
    tonic?: string;
    bpm?: number;
    mode?: MusicalMode;
    form?: readonly GenreCompositionSection[];
    drumGroove?: GenreDrumGroove;
  },
): ComposeByGenreResult {
  const genre = ALL_GENRE_MAP[genreId] ?? ALL_GENRE_BLUEPRINTS[0]!;
  const ppq = baseProject.ppq;
  const tonic = options?.tonic ?? genre.defaultTonic;
  const mode = options?.mode ?? genre.defaultMode;
  const tonicChroma = Note.chroma(tonic) ?? 0;
  const bpm = options?.bpm ?? genre.defaultBpm;
  const form: readonly GenreCompositionSection[] = options?.form?.length ? options.form : genre.form;

  // 1. Build multi-section song structure (Intro -> Verse -> Pre/Build -> Chorus/Drop -> Bridge -> Outro)
  const sections: SectionSpec[] = [];
  let barCursor = 1;
  for (const [i, f] of form.entries()) {
    sections.push({
      id: `sec-${genre.id}-${i + 1}`,
      name: f.name,
      kind: f.kind,
      startBar: barCursor,
      barCount: f.bars,
      keyTonic: tonic,
      keyMode: mode,
      timeSignature: f.timeSignature ?? genre.timeSignature,
    });
    barCursor += f.bars;
  }

  // 2. Build chords, drums, bass, and harmony across every section
  const allChords: ChordEvent[] = [];
  const allDrums: NoteEvent[] = [];
  const allBass: NoteEvent[] = [];
  const allHarmony: NoteEvent[] = [];

  let tickCursor = 0;
  for (let i = 0; i < sections.length; i += 1) {
    const secSpec = sections[i]!;
    const formSpec = form[i]!;
    const beatsPerBar = secSpec.timeSignature[0] * (4 / secSpec.timeSignature[1]);
    const barTicks = Math.round(ppq * beatsPerBar);
    const prog = genre.progressions[formSpec.progressionVariant] ?? genre.progressions.main;
    const barSymbols: string[] = [];

    for (let b = 0; b < secSpec.barCount; b += 1) {
      const deg = prog[b % prog.length]!;
      const symbol = mode === genre.defaultMode
        ? resolveChordSymbol(tonicChroma, deg)
        : resolveModalChord(tonicChroma, deg, mode);
      barSymbols.push(symbol);
      allChords.push({
        id: `ch-${secSpec.id}-${b + 1}`,
        symbol,
        startTick: tickCursor + b * barTicks,
        durationTicks: barTicks,
        comment: `${genre.shortLabel} · ${deg.comment}`,
      });
    }

    allDrums.push(
      ...buildSectionDrumNotes(genre, formSpec, secSpec.id, tickCursor, barTicks, ppq, options?.drumGroove),
    );
    // The bass and comping patterns use the genre's meter. Fit them to the target bar.
    const templateBarTicks = Math.round(ppq * genre.timeSignature[0] * 4 / genre.timeSignature[1]);
    const fitMeter = (notes: NoteEvent[]) => {
      if (templateBarTicks === barTicks) return notes;
      const ratio = barTicks / templateBarTicks;
      return notes.map((note) => ({
        ...note,
        startTick: tickCursor + Math.round((note.startTick - tickCursor) * ratio),
        durationTicks: Math.max(1, Math.round(note.durationTicks * ratio)),
      }));
    };
    allBass.push(
      ...fitMeter(buildSectionBassNotes(genre, formSpec, secSpec.id, tickCursor, templateBarTicks, ppq, barSymbols)),
    );
    allHarmony.push(
      ...fitMeter(buildSectionHarmonyNotes(genre, formSpec, secSpec.id, tickCursor, templateBarTicks, ppq, barSymbols)),
    );

    tickCursor += secSpec.barCount * barTicks;
  }

  // 3. Assemble 4 core layers with authentic GM / Studio Drum instruments & 3D spatial mix
  const roleDefaults: Record<LayerRole, { id: string; ch: number; color: string }> = {
    melody: { id: "layer-melody", ch: 1, color: "#f59e0b" },
    harmony: { id: "layer-harmony", ch: 2, color: "#38bdf8" },
    bass: { id: "layer-bass", ch: 3, color: "#10b981" },
    drums: { id: "layer-drums", ch: 10, color: "#fb7185" },
  };

  const hasAnyDrums = form.some((s) => s.activeRoles.includes("drums"));
  const layers: TrackLayer[] = (["melody", "harmony", "bass", "drums"] as const).map((role) => {
    const mix = genre.trackMix[role];
    const def = roleDefaults[role];
    const notes =
      role === "drums"
        ? allDrums
        : role === "bass"
          ? allBass
          : role === "harmony"
            ? allHarmony
            : [];
    return {
      id: def.id,
      role,
      name: mix.label,
      midiChannel: def.ch,
      muted: role === "drums" ? !hasAnyDrums : false,
      notes,
      instrumentPalette: genre.defaultPalette,
      instrumentId: mix.instrumentId,
      gain: mix.gain,
      pan: mix.pan,
      reverbSend: mix.reverbSend,
      eq: { ...mix.eq },
      color: def.color,
    };
  });

  let working: OmpProject = {
    ...baseProject,
    title: options?.title?.trim() || `${genre.shortLabel} · ${tonic} 调演示曲`,
    description: `${genre.name}（${genre.subgenres}）· ${genre.craftSummary}`,
    genreTags: [genre.id, genre.shortLabel, ...genre.subgenres.split(" · ").slice(0, 2)],
    moodTags: [genre.category === "modern-rhythm" ? "现代律动" : "配乐与世界"],
    bpm,
    sections,
    chords: allChords,
    layers,
  };

  // 4. Generate authentic melody per active section with register lift & avoid-note resolution
  let autoFixedAvoidCount = 0;
  const boundsList = getAllSectionTickBounds(working);

  for (const [i, formSpec] of form.entries()) {
    const secSpec = sections[i]!;
    if (!formSpec.activeRoles.includes("melody")) continue;

    const vel = Math.max(58, Math.min(116, Math.round(68 + formSpec.energy * 38)));
    working = generateMotifInSection(working, secSpec.id, {
      contour: formSpec.contour,
      density: formSpec.density,
      seed: seed + i * 11,
      velocity: vel,
    });

    // Apply Chorus / Climax melody register lift (DS Law #5)
    if (formSpec.melodyLiftSemitones > 0) {
      const b = boundsList.find((x) => x.section.id === secSpec.id);
      if (b) {
        working = {
          ...working,
          layers: working.layers.map((l) => {
            if (l.role !== "melody") return l;
            return {
              ...l,
              notes: l.notes.map((n) => {
                if (n.startTick < b.startTick || n.startTick >= b.endTick) return n;
                const lifted = n.midi + formSpec.melodyLiftSemitones;
                return { ...n, midi: lifted > 88 ? lifted - 12 : lifted };
              }),
            };
          }),
        };
      }
    }

    const fixed = fixAvoidNotesInSection(working, secSpec.id);
    working = fixed.project;
    autoFixedAvoidCount += fixed.fixedCount;
  }

  const parsed = OmpProjectSchema.parse(working);
  const lowViolations = auditLowIntervalLimits(parsed).length;

  return {
    project: parsed,
    genre,
    autoFixedAvoidCount,
    lowIntervalViolations: lowViolations,
    summary: `已按「${genre.name}」行业编曲法则生成 ${sections.length} 段完整曲式（${bpm} BPM · ${tonic} ${mode}）`,
  };
}
