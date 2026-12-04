import { Chord, Note } from "tonal";
import type { ChordEvent, MusicalMode, NoteEvent } from "./schema.js";
import { getModeScaleChromas, isMajorFamilyMode } from "./theory.js";

const PITCH_NAMES_FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] as const;
const PITCH_NAMES_SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

export interface NoteRangeBounds {
  minMidi?: number;
  maxMidi?: number;
}

export interface MelodicTechniqueResult {
  notes: NoteEvent[];
  degraded: boolean;
  clampedCount: number;
  warnings: string[];
}

export interface MelodicSequenceOptions extends NoteRangeBounds {
  /** Scale-degree shift when kind='diatonic', or semitone shift when kind='chromatic' */
  stepOffset: number;
  /** Number of transposed statements to generate (default: 2) */
  repetitions?: number;
  /** Whether to include the original statement first (default: true) */
  includeOriginal?: boolean;
  kind?: "diatonic" | "chromatic";
  keyTonic?: string;
  keyMode?: MusicalMode;
  /** Tick shift between successive statements; defaults to the motif's full span */
  timeOffsetTicks?: number;
  idPrefix?: string;
}

export interface MelodicInversionOptions extends NoteRangeBounds {
  kind?: "diatonic" | "chromatic";
  /** Pitch axis to mirror around; defaults to the first note's MIDI pitch */
  axisMidi?: number;
  keyTonic?: string;
  keyMode?: MusicalMode;
  idPrefix?: string;
}

export interface RhythmicScalingOptions {
  /** Anchor tick from which offsets are scaled; defaults to earliest note's startTick */
  anchorTick?: number;
  /** Minimum allowed duration in ticks (default: 120, i.e., 1/32 note at PPQ 960) */
  minDurationTicks?: number;
  /** Optional hard upper tick boundary; overflowing notes are truncated or dropped with warning */
  maxEndTick?: number;
  idPrefix?: string;
}

export interface RhythmicAugmentationOptions extends RhythmicScalingOptions {
  /** Expansion factor (> 1, default: 2) */
  factor?: number;
}

export interface RhythmicDiminutionOptions extends RhythmicScalingOptions {
  /** Compression factor (0 < factor < 1, default: 0.5) */
  factor?: number;
}

export interface AntecedentConsequentOptions extends NoteRangeBounds {
  keyTonic?: string;
  keyMode?: MusicalMode;
  /** Span of each half-phrase in ticks; defaults to the antecedent's total span */
  phraseLengthTicks?: number;
  /** 'parallel' echoes the antecedent head; 'contrasting' lifts & inverts the contour middle */
  consequentVariation?: "parallel" | "contrasting";
  /** If antecedent already ends on tonic (degree 1), nudges its cadence to open degree 2 or 5 (default: true) */
  enforceOpenAntecedentCadence?: boolean;
  idPrefix?: string;
}

export interface AntecedentConsequentResult {
  antecedent: NoteEvent[];
  consequent: NoteEvent[];
  combined: NoteEvent[];
  antecedentCadenceDegree: number | null;
  consequentCadenceDegree: number | null;
  degraded: boolean;
  clampedCount: number;
  warnings: string[];
}

export type SecondaryDominantTargetDegree = "ii" | "iii" | "IV" | "V" | "vi";

export interface SecondaryDominantOptions {
  keyTonic?: string;
  keyMode?: MusicalMode;
  /** Explicit target degree (e.g. 'ii' -> A7 in C major); if omitted, auto-detects from chords */
  targetDegree?: SecondaryDominantTargetDegree;
  /** Explicit index in chords to replace/split; if omitted, chooses the chord right before the target */
  chordIndex?: number;
  /** 'replace' swaps the chosen bar; 'split-half' keeps the first half and places V7/x in the second half */
  splitMode?: "replace" | "split-half";
}

export interface SecondaryDominantResult {
  chords: ChordEvent[];
  applied: boolean;
  degraded: boolean;
  secondaryDominantSymbol: string | null;
  targetDegree: SecondaryDominantTargetDegree | null;
  romanLabel: string | null;
  insertedIndex: number | null;
  warnings: string[];
}

export type ParallelBorrowFlavor = "auto" | "ivm6" | "iv" | "bVI" | "bVII" | "IV" | "I";

export interface ParallelModalInterchangeOptions {
  keyTonic?: string;
  keyMode?: MusicalMode;
  /** Borrowed chord color; 'auto' picks ivm6 for major-family and IV for minor-family */
  flavor?: ParallelBorrowFlavor;
  /** Explicit chord index to replace; defaults to penultimate bar (or last bar if length <= 1) */
  chordIndex?: number;
}

export interface ParallelModalInterchangeResult {
  chords: ChordEvent[];
  applied: boolean;
  degraded: boolean;
  borrowedSymbol: string | null;
  borrowedFlavor: Exclude<ParallelBorrowFlavor, "auto"> | null;
  replacedIndex: number | null;
  warnings: string[];
}

// ==================== Internal Pure Helpers ====================

function normalizeRange(minMidi = 48, maxMidi = 84): { min: number; max: number; swapped: boolean } {
  const safeMin = Math.max(0, Math.min(127, Math.round(minMidi)));
  const safeMax = Math.max(0, Math.min(127, Math.round(maxMidi)));
  if (safeMin <= safeMax) {
    return { min: safeMin, max: safeMax, swapped: false };
  }
  return { min: safeMax, max: safeMin, swapped: true };
}

/**
 * Folds an out-of-range MIDI pitch into [min, max] by octaves when possible,
 * or clamps cleanly if the range is narrower than an octave.
 */
function foldMidiIntoRange(
  midi: number,
  min: number,
  max: number,
): { midi: number; adjusted: boolean } {
  let m = Math.round(midi);
  if (m >= min && m <= max) {
    return { midi: m, adjusted: false };
  }
  if (max - min >= 12) {
    while (m > max) m -= 12;
    while (m < min) m += 12;
  }
  if (m > max) m = max;
  if (m < min) m = min;
  return { midi: m, adjusted: true };
}

function buildFullScaleMidiLadder(tonic: string, mode: MusicalMode): number[] {
  const chromas = getModeScaleChromas(tonic, mode);
  const ladder: number[] = [];
  for (let m = 0; m <= 127; m += 1) {
    if (chromas.has(m % 12)) ladder.push(m);
  }
  return ladder;
}

function findNearestLadderIndex(midi: number, ladder: number[]): number {
  if (ladder.length === 0) return 0;
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < ladder.length; i += 1) {
    const dist = Math.abs(ladder[i]! - midi);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function shiftMidiDiatonically(
  midi: number,
  degreeDelta: number,
  ladder: number[],
): number {
  if (ladder.length === 0) return midi + degreeDelta * 2;
  const baseIdx = findNearestLadderIndex(midi, ladder);
  const targetIdx = baseIdx + Math.round(degreeDelta);
  if (targetIdx >= 0 && targetIdx < ladder.length) {
    return ladder[targetIdx]!;
  }
  // Extrapolate cleanly outside [0, 127] so caller's octave-folding detects out-of-range
  if (targetIdx < 0) {
    return ladder[0]! + targetIdx * 2;
  }
  return ladder[ladder.length - 1]! + (targetIdx - (ladder.length - 1)) * 2;
}

function sortNotesPure(notes: readonly NoteEvent[]): NoteEvent[] {
  return [...notes].sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
}

function computeSpanTicks(notes: readonly NoteEvent[]): { minStart: number; maxEnd: number; span: number } {
  let minStart = Infinity;
  let maxEnd = -Infinity;
  for (const n of notes) {
    if (n.startTick < minStart) minStart = n.startTick;
    const end = n.startTick + n.durationTicks;
    if (end > maxEnd) maxEnd = end;
  }
  if (!Number.isFinite(minStart) || !Number.isFinite(maxEnd)) {
    return { minStart: 0, maxEnd: 0, span: 0 };
  }
  return { minStart, maxEnd, span: Math.max(1, maxEnd - minStart) };
}

function formatPitchName(chroma: number, preferSharps = false): string {
  const idx = ((chroma % 12) + 12) % 12;
  return preferSharps ? PITCH_NAMES_SHARP[idx]! : PITCH_NAMES_FLAT[idx]!;
}

function parseChordRootChroma(symbol: string): number | null {
  const core = symbol.split("/")[0] || symbol;
  const parsed = Chord.get(core);
  const rootToken = parsed.tonic || core.match(/^[A-G][b#]?/)?.[0];
  if (!rootToken) return null;
  const c = Note.chroma(rootToken);
  return c === undefined ? null : c;
}

function getRelativeScaleDegreeNumber(midi: number, tonic: string, mode: MusicalMode): number {
  const tonicChroma = Note.chroma(tonic) ?? 0;
  const rel = ((midi % 12) - tonicChroma + 12) % 12;
  if (rel === 0) return 1;
  if (rel === 1 || rel === 2) return 2;
  if (rel === 3 || rel === 4) return 3;
  if (rel === 5 || rel === 6) return 4;
  if (rel === 7) return 5;
  if (rel === 8 || rel === 9) return 6;
  // Distinguish 5-note pentatonic scale degrees if needed
  if (mode === "pentatonic-major" || mode === "pentatonic-minor") {
    return rel >= 10 ? 7 : 6;
  }
  return 7;
}

// ==================== 1. 模进 (Melodic Sequence) ====================

/**
 * Generates a deterministic melodic sequence (diatonic or chromatic) from an input motif.
 * Never mutates input notes; gracefully octave-folds pitches that exceed [minMidi, maxMidi].
 */
export function applyMelodicSequence(
  notes: readonly NoteEvent[],
  options: MelodicSequenceOptions,
): MelodicTechniqueResult {
  const warnings: string[] = [];
  if (notes.length === 0) {
    return {
      notes: [],
      degraded: true,
      clampedCount: 0,
      warnings: ["输入动机为空，跳过模进生成。"],
    };
  }

  const range = normalizeRange(options.minMidi, options.maxMidi);
  if (range.swapped) {
    warnings.push(`音域上下限颠倒，已自动纠正为 [${range.min}, ${range.max}]。`);
  }

  const kind = options.kind ?? "diatonic";
  const keyTonic = options.keyTonic ?? "C";
  const keyMode: MusicalMode = options.keyMode ?? "major";
  const includeOriginal = options.includeOriginal !== false;
  const rawReps = options.repetitions ?? 2;
  const repetitions = Math.max(0, Math.floor(rawReps));
  if (rawReps < 0) {
    warnings.push("模进重复次数为负数，已降级为 0。");
  }

  const sorted = sortNotesPure(notes);
  const { span } = computeSpanTicks(sorted);
  const timeOffsetTicks =
    options.timeOffsetTicks !== undefined && options.timeOffsetTicks > 0
      ? Math.round(options.timeOffsetTicks)
      : span;
  const ladder = kind === "diatonic" ? buildFullScaleMidiLadder(keyTonic, keyMode) : [];
  const prefix = options.idPrefix ?? "seq";

  const out: NoteEvent[] = [];
  let clampedCount = 0;

  if (includeOriginal) {
    sorted.forEach((n, idx) => {
      const folded = foldMidiIntoRange(n.midi, range.min, range.max);
      if (folded.adjusted) clampedCount += 1;
      out.push({
        ...n,
        id: `${prefix}-0-${idx}-${n.id}`,
        midi: folded.midi,
      });
    });
  }

  for (let rep = 1; rep <= repetitions; rep += 1) {
    const tickShift = (includeOriginal ? rep : rep - 1) * timeOffsetTicks;
    const totalStep = options.stepOffset * rep;
    sorted.forEach((n, idx) => {
      const shiftedRaw =
        kind === "diatonic"
          ? shiftMidiDiatonically(n.midi, totalStep, ladder)
          : n.midi + totalStep;
      const folded = foldMidiIntoRange(shiftedRaw, range.min, range.max);
      if (folded.adjusted) clampedCount += 1;
      out.push({
        ...n,
        id: `${prefix}-${rep}-${idx}-${n.id}`,
        midi: folded.midi,
        startTick: n.startTick + tickShift,
      });
    });
  }

  if (clampedCount > 0) {
    warnings.push(
      `模进中有 ${clampedCount} 个音符超出设定音域 [${range.min}, ${range.max}]，已自动八度折返/限幅保护。`,
    );
  }

  return {
    notes: sortNotesPure(out),
    degraded: warnings.length > 0,
    clampedCount,
    warnings,
  };
}

// ==================== 2. 倒影 (Melodic Inversion) ====================

/**
 * Mirrors melodic intervals around an axis pitch (diatonic scale-degree mirror or exact chromatic mirror).
 * Pure & side-effect-free; out-of-range pitches are octave-folded/clamped into [minMidi, maxMidi].
 */
export function applyMelodicInversion(
  notes: readonly NoteEvent[],
  options: MelodicInversionOptions = {},
): MelodicTechniqueResult {
  const warnings: string[] = [];
  if (notes.length === 0) {
    return {
      notes: [],
      degraded: true,
      clampedCount: 0,
      warnings: ["输入音符为空，跳过倒影变换。"],
    };
  }

  const range = normalizeRange(options.minMidi, options.maxMidi);
  if (range.swapped) {
    warnings.push(`音域上下限颠倒，已自动纠正为 [${range.min}, ${range.max}]。`);
  }

  const sorted = sortNotesPure(notes);
  const kind = options.kind ?? "diatonic";
  const keyTonic = options.keyTonic ?? "C";
  const keyMode: MusicalMode = options.keyMode ?? "major";
  const axisMidi = options.axisMidi ?? sorted[0]!.midi;
  const ladder = kind === "diatonic" ? buildFullScaleMidiLadder(keyTonic, keyMode) : [];
  const axisIdx = kind === "diatonic" ? findNearestLadderIndex(axisMidi, ladder) : 0;
  const prefix = options.idPrefix ?? "inv";

  let clampedCount = 0;
  const out = sorted.map((n, idx) => {
    let rawMirrored: number;
    if (kind === "diatonic" && ladder.length > 0) {
      const noteIdx = findNearestLadderIndex(n.midi, ladder);
      const mirroredIdx = 2 * axisIdx - noteIdx;
      if (mirroredIdx >= 0 && mirroredIdx < ladder.length) {
        rawMirrored = ladder[mirroredIdx]!;
      } else if (mirroredIdx < 0) {
        rawMirrored = ladder[0]! + mirroredIdx * 2;
      } else {
        rawMirrored = ladder[ladder.length - 1]! + (mirroredIdx - (ladder.length - 1)) * 2;
      }
    } else {
      rawMirrored = 2 * axisMidi - n.midi;
    }

    const folded = foldMidiIntoRange(rawMirrored, range.min, range.max);
    if (folded.adjusted) clampedCount += 1;
    return {
      ...n,
      id: `${prefix}-${idx}-${n.id}`,
      midi: folded.midi,
    };
  });

  if (clampedCount > 0) {
    warnings.push(
      `倒影变换中有 ${clampedCount} 个音符超出设定音域 [${range.min}, ${range.max}]，已自动八度折返/限幅保护。`,
    );
  }

  return {
    notes: sortNotesPure(out),
    degraded: warnings.length > 0,
    clampedCount,
    warnings,
  };
}

// ==================== 3. 节奏扩充 / 紧缩 (Rhythmic Augmentation & Diminution) ====================

/**
 * Scales note onset offsets and durations around an anchor tick.
 * Enforces minimum duration floor and optional maxEndTick clipping with explicit warnings.
 */
export function applyRhythmicScaling(
  notes: readonly NoteEvent[],
  factor: number,
  options: RhythmicScalingOptions = {},
): MelodicTechniqueResult {
  const warnings: string[] = [];
  if (notes.length === 0) {
    return {
      notes: [],
      degraded: true,
      clampedCount: 0,
      warnings: ["输入音符为空，跳过节奏缩放。"],
    };
  }

  let safeFactor = factor;
  if (!Number.isFinite(safeFactor) || safeFactor <= 0) {
    safeFactor = 1;
    warnings.push("节奏缩放倍率非法（<= 0），已安全降级为 1.0。");
  }

  const sorted = sortNotesPure(notes);
  const anchorTick = options.anchorTick ?? sorted[0]!.startTick;
  const minDurationTicks = Math.max(1, Math.round(options.minDurationTicks ?? 120));
  const prefix = options.idPrefix ?? (safeFactor >= 1 ? "aug" : "dim");

  let clampedCount = 0;
  let clippedCount = 0;
  let droppedCount = 0;
  const out: NoteEvent[] = [];

  sorted.forEach((n, idx) => {
    const relStart = n.startTick - anchorTick;
    const nextStart = Math.max(0, Math.round(anchorTick + relStart * safeFactor));
    let nextDur = Math.round(n.durationTicks * safeFactor);

    if (nextDur < minDurationTicks) {
      nextDur = minDurationTicks;
      clampedCount += 1;
    }

    if (options.maxEndTick !== undefined) {
      if (nextStart >= options.maxEndTick) {
        droppedCount += 1;
        return;
      }
      if (nextStart + nextDur > options.maxEndTick) {
        nextDur = Math.max(1, options.maxEndTick - nextStart);
        clippedCount += 1;
      }
    }

    out.push({
      ...n,
      id: `${prefix}-${idx}-${n.id}`,
      startTick: nextStart,
      durationTicks: nextDur,
    });
  });

  if (clampedCount > 0) {
    warnings.push(
      `节奏紧缩中有 ${clampedCount} 个音符时值低于下限 ${minDurationTicks} ticks，已保底限幅。`,
    );
  }
  if (clippedCount > 0 || droppedCount > 0) {
    warnings.push(
      `节奏扩充超出边界 maxEndTick=${options.maxEndTick}：已裁剪 ${clippedCount} 个音符、丢弃 ${droppedCount} 个越界音符。`,
    );
  }

  return {
    notes: sortNotesPure(out),
    degraded: warnings.length > 0,
    clampedCount: clampedCount + clippedCount + droppedCount,
    warnings,
  };
}

/**
 * Rhythmic Augmentation (节奏扩充): expands note offsets & durations (default factor = 2).
 */
export function applyRhythmicAugmentation(
  notes: readonly NoteEvent[],
  options: RhythmicAugmentationOptions = {},
): MelodicTechniqueResult {
  const requested = options.factor ?? 2;
  const extraWarnings: string[] = [];
  let factor = requested;
  if (!Number.isFinite(factor) || factor <= 1) {
    factor = 2;
    extraWarnings.push(`节奏扩充倍率 ${requested} 须大于 1，已自动降级为 2.0。`);
  }
  const res = applyRhythmicScaling(notes, factor, {
    ...options,
    idPrefix: options.idPrefix ?? "aug",
  });
  return {
    ...res,
    degraded: res.degraded || extraWarnings.length > 0,
    warnings: [...extraWarnings, ...res.warnings],
  };
}

/**
 * Rhythmic Diminution (节奏紧缩): compresses note offsets & durations (default factor = 0.5).
 */
export function applyRhythmicDiminution(
  notes: readonly NoteEvent[],
  options: RhythmicDiminutionOptions = {},
): MelodicTechniqueResult {
  const requested = options.factor ?? 0.5;
  const extraWarnings: string[] = [];
  let factor = requested;
  if (!Number.isFinite(factor) || factor <= 0 || factor >= 1) {
    factor = 0.5;
    extraWarnings.push(`节奏紧缩倍率 ${requested} 须在 (0, 1) 之间，已自动降级为 0.5。`);
  }
  const res = applyRhythmicScaling(notes, factor, {
    ...options,
    idPrefix: options.idPrefix ?? "dim",
  });
  return {
    ...res,
    degraded: res.degraded || extraWarnings.length > 0,
    warnings: [...extraWarnings, ...res.warnings],
  };
}

// ==================== 4. 问答乐句 (Antecedent–Consequent Period) ====================

/**
 * Builds a deterministic Antecedent–Consequent (问句–答句) classical/pop musical period:
 * - Antecedent ends on an open cadence (scale degree 2 or 5 by default) creating forward expectation.
 * - Consequent echoes the opening motif (parallel or contrasting) and resolves its tail to tonic (degree 1).
 */
export function buildAntecedentConsequentPhrase(
  antecedentNotes: readonly NoteEvent[],
  options: AntecedentConsequentOptions = {},
): AntecedentConsequentResult {
  const warnings: string[] = [];
  if (antecedentNotes.length === 0) {
    return {
      antecedent: [],
      consequent: [],
      combined: [],
      antecedentCadenceDegree: null,
      consequentCadenceDegree: null,
      degraded: true,
      clampedCount: 0,
      warnings: ["问句输入为空，无法构建问答乐句。"],
    };
  }

  const range = normalizeRange(options.minMidi, options.maxMidi);
  if (range.swapped) {
    warnings.push(`音域上下限颠倒，已自动纠正为 [${range.min}, ${range.max}]。`);
  }

  const keyTonic = options.keyTonic ?? "C";
  const keyMode: MusicalMode = options.keyMode ?? "major";
  const variation = options.consequentVariation ?? "parallel";
  const enforceOpenCadence = options.enforceOpenAntecedentCadence !== false;
  const prefix = options.idPrefix ?? "period";

  const sorted = sortNotesPure(antecedentNotes);
  const { span } = computeSpanTicks(sorted);
  const phraseLengthTicks =
    options.phraseLengthTicks !== undefined && options.phraseLengthTicks > 0
      ? Math.round(options.phraseLengthTicks)
      : span;

  const ladder = buildFullScaleMidiLadder(keyTonic, keyMode);
  const tonicChroma = Note.chroma(keyTonic) ?? 0;

  let clampedCount = 0;

  // Build Antecedent (question): ensure open cadence if requested
  const antecedent: NoteEvent[] = sorted.map((n, idx) => {
    let targetMidi = n.midi;
    const isLast = idx === sorted.length - 1;
    if (isLast && enforceOpenCadence) {
      const deg = getRelativeScaleDegreeNumber(targetMidi, keyTonic, keyMode);
      if (deg === 1) {
        // Nudge tonic ending up 1 diatonic step (to degree 2 / half-cadence tension)
        targetMidi = shiftMidiDiatonically(targetMidi, 1, ladder);
      }
    }
    const folded = foldMidiIntoRange(targetMidi, range.min, range.max);
    if (folded.adjusted) clampedCount += 1;
    return {
      ...n,
      id: `${prefix}-ant-${idx}-${n.id}`,
      midi: folded.midi,
    };
  });

  if (sorted.length === 1) {
    warnings.push("问句仅包含 1 个音符，答句将直接以主音完满终止降级构建。");
  }

  // Helper to find the nearest tonic MIDI pitch inside [range.min, range.max]
  const findNearestTonicMidi = (refMidi: number): number => {
    const candidates: number[] = [];
    for (let m = range.min; m <= range.max; m += 1) {
      if (m % 12 === tonicChroma) candidates.push(m);
    }
    if (candidates.length === 0) {
      clampedCount += 1;
      return foldMidiIntoRange(refMidi, range.min, range.max).midi;
    }
    let best = candidates[0]!;
    let bestDist = Infinity;
    for (const c of candidates) {
      const d = Math.abs(c - refMidi);
      if (d < bestDist) {
        bestDist = d;
        best = c;
      }
    }
    return best;
  };

  // Build Consequent (answer): echo opening motif, shape penultimate approach, land squarely on tonic (degree 1)
  const lastIdx = antecedent.length - 1;
  const tonicTarget = findNearestTonicMidi(antecedent[lastIdx]!.midi);
  const splitIdx = Math.max(1, Math.ceil(antecedent.length / 2));

  const consequent: NoteEvent[] = antecedent.map((n, idx) => {
    let targetMidi = n.midi;
    if (idx === lastIdx) {
      targetMidi = tonicTarget;
    } else if (idx === lastIdx - 1 && antecedent.length >= 2) {
      // Penultimate leading/stepwise approach to tonic (scale degree 2 or 7 approaching 1)
      const approachStep = n.midi >= tonicTarget ? 1 : -1;
      targetMidi = shiftMidiDiatonically(tonicTarget, approachStep, ladder);
    } else if (variation === "contrasting" && idx >= splitIdx) {
      // Contrasting consequent gently shifts mid-phrase by +1 scale step before resolving down
      targetMidi = shiftMidiDiatonically(n.midi, 1, ladder);
    }

    const folded = foldMidiIntoRange(targetMidi, range.min, range.max);
    if (folded.adjusted) clampedCount += 1;
    return {
      ...n,
      id: `${prefix}-con-${idx}-${n.id}`,
      midi: folded.midi,
      startTick: n.startTick + phraseLengthTicks,
    };
  });

  if (clampedCount > 0) {
    warnings.push(
      `问答乐句构建中有 ${clampedCount} 个音符触发音域 [${range.min}, ${range.max}] 折返/限幅。`,
    );
  }

  const antLast = antecedent[antecedent.length - 1]!;
  const conLast = consequent[consequent.length - 1]!;

  return {
    antecedent,
    consequent,
    combined: sortNotesPure([...antecedent, ...consequent]),
    antecedentCadenceDegree: getRelativeScaleDegreeNumber(antLast.midi, keyTonic, keyMode),
    consequentCadenceDegree: getRelativeScaleDegreeNumber(conLast.midi, keyTonic, keyMode),
    degraded: warnings.length > 0,
    clampedCount,
    warnings,
  };
}

// ==================== 5. 副属和弦 (Secondary Dominant V7/x) ====================

const TARGET_DEGREE_SEMITONES: Record<SecondaryDominantTargetDegree, number> = {
  ii: 2,
  iii: 4,
  IV: 5,
  V: 7,
  vi: 9,
};

const SEMITONE_TO_TARGET_DEGREE: Record<number, SecondaryDominantTargetDegree> = {
  2: "ii",
  4: "iii",
  5: "IV",
  7: "V",
  9: "vi",
};

/**
 * Injects a deterministic Secondary Dominant (V7/x) chord resolving a perfect 5th down
 * into a diatonic target chord (ii, iii, IV, V, or vi).
 * Never mutates input chords; degrades gracefully with explicit warnings when no valid target exists.
 */
export function applySecondaryDominant(
  chords: readonly ChordEvent[],
  options: SecondaryDominantOptions = {},
): SecondaryDominantResult {
  const cloned = chords.map((c) => ({ ...c }));
  const warnings: string[] = [];

  if (cloned.length === 0) {
    return {
      chords: [],
      applied: false,
      degraded: true,
      secondaryDominantSymbol: null,
      targetDegree: null,
      romanLabel: null,
      insertedIndex: null,
      warnings: ["和弦进行为空，无法插入副属和弦（V7/x）。"],
    };
  }

  const keyTonic = options.keyTonic ?? "C";
  const keyMode: MusicalMode = options.keyMode ?? "major";
  const tonicChroma = Note.chroma(keyTonic) ?? 0;
  const diatonicChromas = getModeScaleChromas(keyTonic, keyMode);
  const splitMode = options.splitMode ?? "replace";

  // Resolve target degree & insertion index
  let chosenTargetDegree: SecondaryDominantTargetDegree | null = options.targetDegree ?? null;
  let insertIdx: number | null =
    options.chordIndex !== undefined ? Math.floor(options.chordIndex) : null;

  if (insertIdx !== null && (insertIdx < 0 || insertIdx >= cloned.length)) {
    return {
      chords: cloned,
      applied: false,
      degraded: true,
      secondaryDominantSymbol: null,
      targetDegree: null,
      romanLabel: null,
      insertedIndex: null,
      warnings: [`指定的和弦索引 ${options.chordIndex} 超出范围 [0, ${cloned.length - 1}]，已保持原进行不变。`],
    };
  }

  // If explicit targetDegree is requested, validate it exists in current mode's diatonic scale
  if (chosenTargetDegree) {
    const targetChroma = (tonicChroma + TARGET_DEGREE_SEMITONES[chosenTargetDegree]) % 12;
    if (!diatonicChromas.has(targetChroma)) {
      return {
        chords: cloned,
        applied: false,
        degraded: true,
        secondaryDominantSymbol: null,
        targetDegree: null,
        romanLabel: null,
        insertedIndex: null,
        warnings: [
          `目标级数 ${chosenTargetDegree} 不在 ${keyTonic} ${keyMode} 调内自然音级中，无合法副属和弦可插入，已降级保留原进行。`,
        ],
      };
    }
    if (insertIdx === null) {
      // Find a chord matching targetChroma and insert right before it (if possible)
      const matchIdx = cloned.findIndex((c, idx) => {
        if (idx === 0) return false;
        const rootC = parseChordRootChroma(c.symbol);
        return rootC === targetChroma;
      });
      if (matchIdx > 0) {
        insertIdx = matchIdx - 1;
      } else {
        insertIdx = Math.max(0, cloned.length - 1);
        warnings.push(
          `原进行中未找到后续 ${chosenTargetDegree} 级和弦，已降级写入索引 ${insertIdx} 作为过渡属七和弦。`,
        );
      }
    }
  } else {
    // Auto-detect a diatonic target chord (index >= 1) that can be preceded by a non-diatonic V7/x
    for (let idx = 1; idx < cloned.length; idx += 1) {
      const rootC = parseChordRootChroma(cloned[idx]!.symbol);
      if (rootC === null) continue;
      const rel = (rootC - tonicChroma + 12) % 12;
      const deg = SEMITONE_TO_TARGET_DEGREE[rel];
      if (deg && diatonicChromas.has(rootC)) {
        chosenTargetDegree = deg;
        if (insertIdx === null) insertIdx = idx - 1;
        break;
      }
    }

    if (!chosenTargetDegree) {
      return {
        chords: cloned,
        applied: false,
        degraded: true,
        secondaryDominantSymbol: null,
        targetDegree: null,
        romanLabel: null,
        insertedIndex: null,
        warnings: [
          `和弦进行中未检测到可供前置副属和弦解决的自然目标级数（ii/iii/IV/V/vi），已安全降级保留原进行。`,
        ],
      };
    }
  }

  const targetSemitone = TARGET_DEGREE_SEMITONES[chosenTargetDegree];
  const targetChroma = (tonicChroma + targetSemitone) % 12;
  // Secondary dominant root sits a perfect 5th (+7 semitones) above the target root
  const secDomRootChroma = (targetChroma + 7) % 12;
  const preferSharps = keyTonic.includes("#") || ["G", "D", "A", "E", "B"].includes(keyTonic);
  const secDomSymbol = `${formatPitchName(secDomRootChroma, preferSharps)}7`;
  const romanLabel = `V7/${chosenTargetDegree}`;

  const slotIdx = insertIdx ?? 0;
  const slot = cloned[slotIdx]!;

  if (splitMode === "split-half" && slot.durationTicks >= 480) {
    const firstHalf = Math.floor(slot.durationTicks / 2);
    const secondHalf = slot.durationTicks - firstHalf;
    const updatedSlot: ChordEvent = {
      ...slot,
      durationTicks: firstHalf,
    };
    const insertedChord: ChordEvent = {
      id: `${slot.id}-secdom`,
      symbol: secDomSymbol,
      startTick: slot.startTick + firstHalf,
      durationTicks: secondHalf,
      comment: `${romanLabel} 副属和弦（确定性技法库注入）`,
    };
    const nextChords = [
      ...cloned.slice(0, slotIdx),
      updatedSlot,
      insertedChord,
      ...cloned.slice(slotIdx + 1),
    ];
    return {
      chords: nextChords,
      applied: true,
      degraded: warnings.length > 0,
      secondaryDominantSymbol: secDomSymbol,
      targetDegree: chosenTargetDegree,
      romanLabel,
      insertedIndex: slotIdx + 1,
      warnings,
    };
  }

  if (splitMode === "split-half" && slot.durationTicks < 480) {
    warnings.push(`目标和弦时值仅 ${slot.durationTicks} ticks，过短无法切半，已自动降级为整拍替换。`);
  }

  cloned[slotIdx] = {
    ...slot,
    symbol: secDomSymbol,
    comment: `${romanLabel} 副属和弦（确定性技法库注入）`,
  };

  return {
    chords: cloned,
    applied: true,
    degraded: warnings.length > 0,
    secondaryDominantSymbol: secDomSymbol,
    targetDegree: chosenTargetDegree,
    romanLabel,
    insertedIndex: slotIdx,
    warnings,
  };
}

// ==================== 6. 同主音大小调借用 (Parallel Modal Interchange) ====================

const MAJOR_TO_MINOR_BORROWS: Record<"ivm6" | "iv" | "bVI" | "bVII", { semitone: number; suffix: string; label: string }> = {
  ivm6: { semitone: 5, suffix: "m6", label: "同主音小调 ivm6 感伤终止借用" },
  iv: { semitone: 5, suffix: "m7", label: "同主音小调 ivm7 下属借用" },
  bVI: { semitone: 8, suffix: "maj7", label: "同主音小调 bVImaj7 史诗宽广借用" },
  bVII: { semitone: 10, suffix: "7", label: "同主音小调 bVII7 流行/摇滚推进借用" },
};

const MINOR_TO_MAJOR_BORROWS: Record<"IV" | "I", { semitone: number; suffix: string; label: string }> = {
  IV: { semitone: 5, suffix: "maj7", label: "同主音大调 IVmaj7 明亮色彩借用" },
  I: { semitone: 0, suffix: "maj7", label: "同主音大调 Imaj7 皮卡迪三度明亮收束" },
};

/**
 * Injects a deterministic Parallel Modal Interchange chord (major <-> parallel minor borrowing).
 * Never mutates input chords; degrades gracefully when chords are empty, index is invalid,
 * or the requested flavor belongs to the current mode family rather than the parallel key.
 */
export function applyParallelModalInterchange(
  chords: readonly ChordEvent[],
  options: ParallelModalInterchangeOptions = {},
): ParallelModalInterchangeResult {
  const cloned = chords.map((c) => ({ ...c }));
  const warnings: string[] = [];

  if (cloned.length === 0) {
    return {
      chords: [],
      applied: false,
      degraded: true,
      borrowedSymbol: null,
      borrowedFlavor: null,
      replacedIndex: null,
      warnings: ["和弦进行为空，无法注入同主音大小调借用和弦。"],
    };
  }

  const keyTonic = options.keyTonic ?? "C";
  const keyMode: MusicalMode = options.keyMode ?? "major";
  const tonicChroma = Note.chroma(keyTonic) ?? 0;
  const majorFamily = isMajorFamilyMode(keyMode);

  const requestedFlavor = options.flavor ?? "auto";
  let resolvedFlavor: Exclude<ParallelBorrowFlavor, "auto">;

  if (requestedFlavor === "auto") {
    resolvedFlavor = majorFamily ? "ivm6" : "IV";
  } else if (majorFamily && (requestedFlavor === "IV" || requestedFlavor === "I")) {
    resolvedFlavor = "ivm6";
    warnings.push(
      `当前已处于大调族（${keyMode}），${requestedFlavor} 属于本调自然和弦而非异调借用，已自动降级为同主音小调借用 ivm6。`,
    );
  } else if (!majorFamily && (requestedFlavor === "ivm6" || requestedFlavor === "iv" || requestedFlavor === "bVI" || requestedFlavor === "bVII")) {
    resolvedFlavor = "IV";
    warnings.push(
      `当前已处于小调族（${keyMode}），${requestedFlavor} 属于本调自然和弦而非异调借用，已自动降级为同主音大调借用 IV。`,
    );
  } else {
    resolvedFlavor = requestedFlavor;
  }

  let targetIdx =
    options.chordIndex !== undefined
      ? Math.floor(options.chordIndex)
      : cloned.length >= 2
        ? cloned.length - 2
        : 0;

  if (targetIdx < 0 || targetIdx >= cloned.length) {
    return {
      chords: cloned,
      applied: false,
      degraded: true,
      borrowedSymbol: null,
      borrowedFlavor: null,
      replacedIndex: null,
      warnings: [`指定的和弦索引 ${options.chordIndex} 超出范围 [0, ${cloned.length - 1}]，已保持原进行不变。`],
    };
  }

  const spec =
    resolvedFlavor === "IV" || resolvedFlavor === "I"
      ? MINOR_TO_MAJOR_BORROWS[resolvedFlavor]
      : MAJOR_TO_MINOR_BORROWS[resolvedFlavor];

  const rootChroma = (tonicChroma + spec.semitone) % 12;
  const borrowedSymbol = `${formatPitchName(rootChroma, false)}${spec.suffix}`;

  const targetChord = cloned[targetIdx]!;
  cloned[targetIdx] = {
    ...targetChord,
    symbol: borrowedSymbol,
    comment: `${spec.label}（确定性技法库注入）`,
  };

  return {
    chords: cloned,
    applied: true,
    degraded: warnings.length > 0,
    borrowedSymbol,
    borrowedFlavor: resolvedFlavor,
    replacedIndex: targetIdx,
    warnings,
  };
}
