import { Chord, Note } from "tonal";
import { getAllSectionTickBounds, getSectionTickBounds } from "./motif.js";
import {
  OmpProjectSchema,
  type ChordEvent,
  type NoteEvent,
  type OmpProject,
  type TrackLayer,
} from "./schema.js";
import { analyzeProjectTheory } from "./theory.js";

const FLAT_ROOTS = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] as const;

export type ReharmonizeStyle =
  | "bright-pop"
  | "cinematic-epic"
  | "emotional-minor"
  | "jazz-lofi"
  | "pentatonic-east";

export interface ReharmonizeResult {
  project: OmpProject;
  style: ReharmonizeStyle;
  sectionId: string;
  chordsSummary: string[];
  preservedMelodyCount: number;
  avoidBefore: number;
  avoidAfter: number;
}

export type OrchestralArticulation =
  | "legato"
  | "sustain"
  | "staccato"
  | "spiccato"
  | "marcato"
  | "pizzicato";

export interface NoteArticulationAssignment {
  noteId: string;
  startTick: number;
  durationTicks: number;
  midi: number;
  articulation: OrchestralArticulation;
  /** Standard orchestral keyswitch hint (C0..F0 range, MIDI 24..29) for DAW SFZ/Kontakt mapping */
  keyswitchMidi: number;
}

export interface MidiControlChangeEvent {
  tick: number;
  /** Standard MIDI CC number (1 = Modulation / Dynamics, 11 = Expression / Breath) */
  controller: 1 | 11 | 64;
  value: number;
}

export interface OrchestralExpressionPlan {
  layerId: string;
  articulations: NoteArticulationAssignment[];
  ccEvents: MidiControlChangeEvent[];
  phraseCount: number;
  breathWarnings: string[];
}

export interface ArrangementAuditIssue {
  id: string;
  severity: "error" | "warn" | "good";
  code:
    | "LOW_END_MUD_CLASH"
    | "AVOID_NOTE_CLASH"
    | "INSTRUMENT_RANGE_OVERFLOW"
    | "PHRASE_BREATH_WARNING"
    | "DYNAMIC_ARC_FLAT"
    | "MELODY_MONOTONE_OR_EMPTY"
    | "ARRANGEMENT_BALANCED";
  title: string;
  detail: string;
  suggestion?: string;
}

export interface ArrangementAuditReport {
  score: number;
  grade: "S" | "A" | "B" | "C";
  issues: ArrangementAuditIssue[];
  metrics: {
    lowEndClashCount: number;
    avoidNoteCount: number;
    rangeOverflowCount: number;
    melodyPitchSpanSemitones: number;
    sectionDensityContrastRatio: number;
  };
}

// ==================== 1. Locked-Melody Reharmonization ====================

interface CandidateChordTemplate {
  semitoneOffset: number;
  suffix: string;
  /** Preference weight in this style */
  weight: number;
}

const STYLE_CHORD_PALETTES: Record<ReharmonizeStyle, CandidateChordTemplate[]> = {
  "bright-pop": [
    { semitoneOffset: 0, suffix: "maj7", weight: 1.2 },
    { semitoneOffset: 5, suffix: "maj7", weight: 1.18 },
    { semitoneOffset: 7, suffix: "7", weight: 1.12 },
    { semitoneOffset: 9, suffix: "m7", weight: 1.15 },
    { semitoneOffset: 2, suffix: "m7", weight: 1.05 },
    { semitoneOffset: 4, suffix: "m7", weight: 1.02 },
  ],
  "cinematic-epic": [
    { semitoneOffset: 0, suffix: "maj7", weight: 1.1 },
    { semitoneOffset: 8, suffix: "maj7", weight: 1.22 }, // bVI chromatic mediant
    { semitoneOffset: 10, suffix: "add9", weight: 1.18 }, // bVII heroic lift
    { semitoneOffset: 5, suffix: "m6", weight: 1.15 }, // ivm6 modal interchange
    { semitoneOffset: 9, suffix: "m9", weight: 1.12 },
    { semitoneOffset: 4, suffix: "maj7", weight: 1.02 }, // III chromatic mediant
  ],
  "emotional-minor": [
    { semitoneOffset: 9, suffix: "m7", weight: 1.22 },
    { semitoneOffset: 5, suffix: "m6", weight: 1.2 },
    { semitoneOffset: 2, suffix: "m9", weight: 1.14 },
    { semitoneOffset: 7, suffix: "sus4", weight: 1.08 },
    { semitoneOffset: 4, suffix: "7", weight: 1.1 }, // V7/vi
    { semitoneOffset: 0, suffix: "maj9", weight: 1.05 },
  ],
  "jazz-lofi": [
    { semitoneOffset: 2, suffix: "m9", weight: 1.2 },
    { semitoneOffset: 7, suffix: "13", weight: 1.16 },
    { semitoneOffset: 0, suffix: "maj9", weight: 1.2 },
    { semitoneOffset: 9, suffix: "m9", weight: 1.14 },
    { semitoneOffset: 5, suffix: "maj9", weight: 1.15 },
    { semitoneOffset: 4, suffix: "m7", weight: 1.06 },
  ],
  "pentatonic-east": [
    { semitoneOffset: 0, suffix: "sus2", weight: 1.24 },
    { semitoneOffset: 5, suffix: "sus2", weight: 1.18 },
    { semitoneOffset: 7, suffix: "sus4", weight: 1.15 },
    { semitoneOffset: 9, suffix: "m7", weight: 1.16 },
    { semitoneOffset: 2, suffix: "sus2", weight: 1.12 },
    { semitoneOffset: 10, suffix: "sus2", weight: 1.08 },
  ],
};

function buildChordSymbol(tonicChroma: number, template: CandidateChordTemplate): string {
  const rootIdx = ((tonicChroma + template.semitoneOffset) % 12 + 12) % 12;
  return `${FLAT_ROOTS[rootIdx]}${template.suffix}`;
}

function scoreChordAgainstMelodyBar(
  symbol: string,
  melodyNotes: readonly NoteEvent[],
  barStartTick: number,
  ppq: number,
  prevSymbol: string | null,
  styleWeight: number,
): number {
  const parsed = Chord.get(symbol);
  const chordChromas = new Set(
    parsed.notes.map((n) => Note.chroma(n)).filter((c): c is number => c !== undefined),
  );
  const rootChroma = Note.chroma(parsed.tonic || "C") ?? 0;

  let score = styleWeight * 2;
  if (prevSymbol && prevSymbol === symbol) {
    // Mild penalty for static identical consecutive bar
    score -= 1.1;
  }

  for (const n of melodyNotes) {
    const chroma = n.midi % 12;
    const isStrongBeat = (n.startTick - barStartTick) % (ppq * 2) < ppq * 0.25;
    const weight = (isStrongBeat ? 1.8 : 1.0) * Math.max(0.5, n.durationTicks / ppq);

    if (chordChromas.has(chroma)) {
      score += 3.0 * weight;
      continue;
    }

    // Check minor-2nd clash above any chord tone (classic avoid note!)
    let clashesHalfStepAbove = false;
    for (const cc of chordChromas) {
      if ((chroma - cc + 12) % 12 === 1) {
        clashesHalfStepAbove = true;
        break;
      }
    }
    if (clashesHalfStepAbove) {
      score -= 3.6 * weight;
    } else {
      // Available tension (e.g. 9th / 13th)
      const rel = (chroma - rootChroma + 12) % 12;
      if (rel === 2 || rel === 9 || rel === 7) {
        score += 1.4 * weight;
      }
    }
  }
  return score;
}

function buildVoiceLedAccompanimentForChords(
  chords: readonly ChordEvent[],
  ppq: number,
): { harmonyNotes: NoteEvent[]; bassNotes: NoteEvent[] } {
  const harmonyNotes: NoteEvent[] = [];
  const bassNotes: NoteEvent[] = [];
  let prevCenterMidi = 60;

  chords.forEach((ch, idx) => {
    const parsed = Chord.get(ch.symbol.split("/")[0] || ch.symbol);
    const rootName = parsed.tonic || "C";
    const rootChroma = Note.chroma(rootName) ?? 0;

    // Bass note firmly in C2..B2 (MIDI 36..47) — separated cleanly from harmony above E3 (MIDI 52)!
    const bassMidi = 36 + rootChroma;
    bassNotes.push({
      id: `reharm-bs-${idx}`,
      midi: bassMidi,
      startTick: ch.startTick,
      durationTicks: ch.durationTicks,
      velocity: 80,
    });

    // Voice-led upper harmony strictly in E3..G4 (MIDI 52..67) to prevent low-end mud clash
    const chordChromas = parsed.notes
      .map((n) => Note.chroma(n))
      .filter((c): c is number => c !== undefined)
      .slice(0, 4);
    const voiced: number[] = [];
    for (const c of chordChromas) {
      // Choose octave closest to prevCenterMidi while staying >= 53 (F3)
      let best = 60 + c;
      let bestDist = Infinity;
      for (const octBase of [48, 60, 72]) {
        const candidate = octBase + c;
        if (candidate < 53 || candidate > 71) continue;
        const d = Math.abs(candidate - prevCenterMidi);
        if (d < bestDist) {
          bestDist = d;
          best = candidate;
        }
      }
      if (!voiced.includes(best)) voiced.push(best);
    }
    if (voiced.length > 0) {
      prevCenterMidi = Math.round(voiced.reduce((a, b) => a + b, 0) / voiced.length);
    }

    voiced.sort((a, b) => a - b).forEach((m, vIdx) => {
      harmonyNotes.push({
        id: `reharm-hm-${idx}-${vIdx}`,
        midi: m,
        startTick: ch.startTick,
        durationTicks: Math.max(ppq, ch.durationTicks - Math.round(ppq * 0.08)),
        velocity: 66,
      });
    });
  });

  return { harmonyNotes, bassNotes };
}

/**
 * Staged Composition Refinement: Locks the active section's melody notes 100% untouched
 * and re-harmonizes each bar to best fit the melody under the requested harmonic style,
 * refreshing voice-led harmony & bass tracks cleanly.
 */
export function reharmonizeSectionForMelody(
  project: OmpProject,
  sectionId: string,
  style: ReharmonizeStyle,
  options?: { updateAccompaniment?: boolean },
): ReharmonizeResult {
  const bounds = getSectionTickBounds(project, sectionId);
  const { section, startTick, endTick, barTicks } = bounds;
  const tonicChroma = Note.chroma(section.keyTonic) ?? 0;

  const beforeAnalysis = analyzeProjectTheory(project);
  const avoidBefore = beforeAnalysis.melodyNotes.filter(
    (n) => n.sectionId === section.id && n.chordRole === "avoid-note",
  ).length;

  const melodyLayer = project.layers.find((l) => l.role === "melody");
  const sectionMelodyNotes = (melodyLayer?.notes ?? []).filter(
    (n) => n.startTick >= startTick && n.startTick < endTick,
  );

  const palette = STYLE_CHORD_PALETTES[style];
  const newSectionChords: ChordEvent[] = [];
  let prevSymbol: string | null = null;

  for (let bar = 0; bar < section.barCount; bar += 1) {
    const barStart = startTick + bar * barTicks;
    const barEnd = barStart + barTicks;
    const barMelody = sectionMelodyNotes.filter(
      (n) => n.startTick >= barStart && n.startTick < barEnd,
    );

    let bestSymbol = buildChordSymbol(tonicChroma, palette[bar % palette.length]!);
    let bestScore = -Infinity;

    for (let idx = 0; idx < palette.length; idx += 1) {
      const tpl = palette[idx]!;
      const sym = buildChordSymbol(tonicChroma, tpl);
      let s = scoreChordAgainstMelodyBar(sym, barMelody, barStart, project.ppq, prevSymbol, tpl.weight);
      // Favor tonic stability on the final bar of a phrase
      if (bar === section.barCount - 1 && tpl.semitoneOffset === 0) {
        s += 1.5;
      }
      // Slight tie-breaker diversity by bar index
      s += ((idx + bar) % 3) * 0.05;
      if (s > bestScore) {
        bestScore = s;
        bestSymbol = sym;
      }
    }

    newSectionChords.push({
      id: `reharm-${section.id}-b${bar + 1}`,
      symbol: bestSymbol,
      startTick: barStart,
      durationTicks: barTicks,
      comment: `锁旋律重配和声 (${style})`,
    });
    prevSymbol = bestSymbol;
  }

  const outsideChords = project.chords.filter(
    (c) => c.startTick < startTick || c.startTick >= endTick,
  );
  const mergedChords = [...outsideChords, ...newSectionChords].sort(
    (a, b) => a.startTick - b.startTick,
  );

  let nextLayers = project.layers;
  if (options?.updateAccompaniment !== false) {
    const { harmonyNotes, bassNotes } = buildVoiceLedAccompanimentForChords(
      newSectionChords,
      project.ppq,
    );
    nextLayers = project.layers.map((layer) => {
      if (layer.role === "harmony") {
        const kept = layer.notes.filter((n) => n.startTick < startTick || n.startTick >= endTick);
        return {
          ...layer,
          notes: [...kept, ...harmonyNotes].sort((a, b) => a.startTick - b.startTick || a.midi - b.midi),
        };
      }
      if (layer.role === "bass") {
        const kept = layer.notes.filter((n) => n.startTick < startTick || n.startTick >= endTick);
        return {
          ...layer,
          notes: [...kept, ...bassNotes].sort((a, b) => a.startTick - b.startTick || a.midi - b.midi),
        };
      }
      // Melody (and drums/extra tracks) are strictly untouched!
      return layer;
    });
  }

  const updatedProject = OmpProjectSchema.parse({
    ...project,
    chords: mergedChords,
    layers: nextLayers,
  });

  const afterAnalysis = analyzeProjectTheory(updatedProject);
  const avoidAfter = afterAnalysis.melodyNotes.filter(
    (n) => n.sectionId === section.id && n.chordRole === "avoid-note",
  ).length;

  return {
    project: updatedProject,
    style,
    sectionId: section.id,
    chordsSummary: newSectionChords.map((c) => c.symbol),
    preservedMelodyCount: sectionMelodyNotes.length,
    avoidBefore,
    avoidAfter,
  };
}

// ==================== 2. Orchestral Articulations & CC1/CC11 Expression Engine ====================

const ARTICULATION_KEYSWITCH_MIDI: Record<OrchestralArticulation, number> = {
  sustain: 24, // C0
  legato: 25, // C#0
  staccato: 26, // D0
  spiccato: 27, // D#0
  marcato: 28, // E0
  pizzicato: 29, // F0
};

function clampCc(v: number): number {
  return Math.max(0, Math.min(127, Math.round(v)));
}

/**
 * Generates deterministic orchestral articulation assignments (Legato / Sustain / Staccato /
 * Spiccato / Marcato / Pizzicato) and realistic MIDI CC1 (Modulation) + CC11 (Expression)
 * phrase breathing curves for a track layer.
 */
export function generateOrchestralExpressionForLayer(
  layer: TrackLayer,
  ppq: number,
  options?: {
    preferPizzicato?: boolean;
    maxWindPhraseBars?: number;
  },
): OrchestralExpressionPlan {
  const sorted = [...layer.notes].sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
  if (sorted.length === 0 || layer.role === "drums") {
    return {
      layerId: layer.id,
      articulations: [],
      ccEvents: [],
      phraseCount: 0,
      breathWarnings: [],
    };
  }

  const eighth = Math.round(ppq * 0.5);
  const half = Math.round(ppq * 2);
  const barTicks = ppq * 4;
  const maxPhraseTicks = Math.max(1, options?.maxWindPhraseBars ?? 4) * barTicks;

  const articulations: NoteArticulationAssignment[] = [];
  const phrases: NoteEvent[][] = [];
  let currentPhrase: NoteEvent[] = [];

  for (let i = 0; i < sorted.length; i += 1) {
    const n = sorted[i]!;
    const next = sorted[i + 1];
    const gapToNext = next ? next.startTick - (n.startTick + n.durationTicks) : Infinity;

    // Classify musical articulation deterministically from duration, gap & velocity
    let art: OrchestralArticulation;
    if (options?.preferPizzicato) {
      art = "pizzicato";
    } else if (n.durationTicks <= Math.round(eighth * 0.85)) {
      art = "spiccato";
    } else if (n.durationTicks <= eighth && gapToNext >= Math.round(eighth * 0.25)) {
      art = "staccato";
    } else if (n.velocity >= 106 && n.durationTicks <= ppq * 1.5) {
      art = "marcato";
    } else if (n.durationTicks >= half) {
      art = "sustain";
    } else if (gapToNext <= Math.round(ppq * 0.12)) {
      art = "legato";
    } else {
      art = "sustain";
    }

    articulations.push({
      noteId: n.id,
      startTick: n.startTick,
      durationTicks: n.durationTicks,
      midi: n.midi,
      articulation: art,
      keyswitchMidi: ARTICULATION_KEYSWITCH_MIDI[art],
    });

    // Segment continuous phrases (a rest >= 1 beat starts a new phrase)
    if (currentPhrase.length === 0) {
      currentPhrase.push(n);
    } else {
      const prev = currentPhrase[currentPhrase.length - 1]!;
      const restGap = n.startTick - (prev.startTick + prev.durationTicks);
      if (restGap >= ppq) {
        phrases.push(currentPhrase);
        currentPhrase = [n];
      } else {
        currentPhrase.push(n);
      }
    }
  }
  if (currentPhrase.length > 0) phrases.push(currentPhrase);

  const ccEvents: MidiControlChangeEvent[] = [];
  const breathWarnings: string[] = [];

  phrases.forEach((phrase, pIdx) => {
    const pStart = phrase[0]!.startTick;
    const pEnd = Math.max(...phrase.map((n) => n.startTick + n.durationTicks));
    const pSpan = Math.max(1, pEnd - pStart);
    const avgVel = phrase.reduce((acc, n) => acc + n.velocity, 0) / phrase.length;

    if (pSpan > maxPhraseTicks) {
      breathWarnings.push(
        `音轨「${layer.name}」第 ${pIdx + 1} 乐句连续时长 ${(pSpan / barTicks).toFixed(1)} 小节超过 ${options?.maxWindPhraseBars ?? 4} 小节无换气休止，建议在乐句中段留出 1 拍呼吸空隙。`,
      );
    }

    // Emit 5-point musical arch swell (Attack -> Rise -> Peak -> Taper -> Release) for CC1 & CC11
    const baseDyn = Math.max(46, Math.min(112, Math.round(avgVel * 0.92)));
    const shapePoints: Array<{ frac: number; cc1Scale: number; cc11Scale: number }> = [
      { frac: 0.0, cc1Scale: 0.72, cc11Scale: 0.78 },
      { frac: 0.25, cc1Scale: 0.94, cc11Scale: 0.96 },
      { frac: 0.55, cc1Scale: 1.08, cc11Scale: 1.06 },
      { frac: 0.82, cc1Scale: 0.9, cc11Scale: 0.94 },
      { frac: 0.98, cc1Scale: 0.68, cc11Scale: 0.72 },
    ];

    for (const pt of shapePoints) {
      const tick = Math.round(pStart + pSpan * pt.frac);
      ccEvents.push({
        tick,
        controller: 1,
        value: clampCc(baseDyn * pt.cc1Scale),
      });
      ccEvents.push({
        tick,
        controller: 11,
        value: clampCc(Math.min(122, baseDyn * pt.cc11Scale + 8)),
      });
    }
  });

  ccEvents.sort((a, b) => a.tick - b.tick || a.controller - b.controller);

  return {
    layerId: layer.id,
    articulations,
    ccEvents,
    phraseCount: phrases.length,
    breathWarnings,
  };
}

// ==================== 3. Arrangement Quality Auto-Audit ====================

const ROLE_PLAYABLE_RANGES: Record<string, { min: number; max: number; label: string }> = {
  bass: { min: 28, max: 60, label: "低音轨 (E1–C4)" },
  harmony: { min: 48, max: 84, label: "和声轨 (C3–C6)" },
  melody: { min: 55, max: 91, label: "主旋律轨 (G3–G6)" },
};

/**
 * Objective Arrangement Quality Audit:
 * Checks low-end mud clashes, avoid-note friction, playable instrument ranges,
 * orchestral phrase breathing, dynamic contrast across sections, and melodic vitality.
 */
export function auditArrangementQuality(project: OmpProject): ArrangementAuditReport {
  const issues: ArrangementAuditIssue[] = [];
  const theory = analyzeProjectTheory(project);
  const boundsList = getAllSectionTickBounds(project);

  let penalty = 0;

  // 1. Low-end mud clash check: harmony/melody dropping below E3 (MIDI 52) simultaneously with bass
  const bassNotes = project.layers
    .filter((l) => l.role === "bass" && !l.muted)
    .flatMap((l) => l.notes);
  const upperNotes = project.layers
    .filter((l) => (l.role === "harmony" || l.role === "melody") && !l.muted)
    .flatMap((l) => l.notes);

  let lowEndClashCount = 0;
  for (const un of upperNotes) {
    if (un.midi >= 52) continue;
    const overlapsBass = bassNotes.some(
      (bn) =>
        bn.startTick < un.startTick + un.durationTicks &&
        bn.startTick + bn.durationTicks > un.startTick &&
        Math.abs(un.midi - bn.midi) <= 11,
    );
    if (overlapsBass) lowEndClashCount += 1;
  }

  if (lowEndClashCount > 0) {
    penalty += Math.min(24, lowEndClashCount * 6);
    issues.push({
      id: "audit-low-end-mud",
      severity: lowEndClashCount >= 3 ? "error" : "warn",
      code: "LOW_END_MUD_CLASH",
      title: `低频频段打架 (${lowEndClashCount} 处)`,
      detail: `和声/旋律中有 ${lowEndClashCount} 个音符落入 E3 以下并与贝斯声部在八度内重叠，混音时容易发糊浑浊。`,
      suggestion: "建议将和声左手移高一个八度至 F3 以上，或在混音阶段为非低音乐器加 100Hz 高通滤波。",
    });
  }

  // 2. Avoid-note friction check
  const avoidNoteCount = theory.summaryStats.avoidCount;
  if (avoidNoteCount > 0) {
    penalty += Math.min(20, avoidNoteCount * 5);
    issues.push({
      id: "audit-avoid-notes",
      severity: avoidNoteCount >= 3 ? "error" : "warn",
      code: "AVOID_NOTE_CLASH",
      title: `旋律避免音摩擦 (${avoidNoteCount} 处)`,
      detail: `主旋律中有 ${avoidNoteCount} 个音符与当前和弦构成半音尖锐摩擦（Avoid Note）。`,
      suggestion: "可使用「柔化避免音」一键半音解决，或使用「锁旋律重配和声」改配更契合的和弦。",
    });
  }

  // 3. Playable instrument range & orchestral phrase breathing check
  let rangeOverflowCount = 0;
  for (const layer of project.layers) {
    if (layer.muted || layer.role === "drums") continue;
    const spec = ROLE_PLAYABLE_RANGES[layer.role];
    if (spec) {
      const badNotes = layer.notes.filter((n) => n.midi < spec.min || n.midi > spec.max);
      if (badNotes.length > 0) {
        rangeOverflowCount += badNotes.length;
        issues.push({
          id: `audit-range-${layer.id}`,
          severity: "warn",
          code: "INSTRUMENT_RANGE_OVERFLOW",
          title: `音轨「${layer.name}」音域越界 (${badNotes.length} 音)`,
          detail: `超出建议自然演奏音域 ${spec.label}，真乐器或管弦采样可能出现音色失真。`,
          suggestion: "建议将越界音符折返一个八度回到乐器黄金音区。",
        });
      }
    }

    if (layer.role === "melody") {
      const expr = generateOrchestralExpressionForLayer(layer, project.ppq);
      for (const bw of expr.breathWarnings) {
        penalty += 4;
        issues.push({
          id: `audit-breath-${layer.id}`,
          severity: "warn",
          code: "PHRASE_BREATH_WARNING",
          title: "旋律乐句缺少换气留白",
          detail: bw,
          suggestion: "在每 2–4 小节句尾留出 1–2 拍休止，模拟真实管弦与人声呼吸感。",
        });
      }
    }
  }
  if (rangeOverflowCount > 0) {
    penalty += Math.min(16, rangeOverflowCount * 4);
  }

  // 4. Melody vitality check
  const melodyNotes = project.layers
    .filter((l) => l.role === "melody" && !l.muted)
    .flatMap((l) => l.notes);
  const melodyPitchSpanSemitones =
    melodyNotes.length > 0
      ? Math.max(...melodyNotes.map((n) => n.midi)) - Math.min(...melodyNotes.map((n) => n.midi))
      : 0;

  if (melodyNotes.length === 0 || melodyPitchSpanSemitones < 3) {
    penalty += melodyNotes.length === 0 ? 18 : 10;
    issues.push({
      id: "audit-melody-vitality",
      severity: melodyNotes.length === 0 ? "error" : "warn",
      code: "MELODY_MONOTONE_OR_EMPTY",
      title: melodyNotes.length === 0 ? "主旋律轨为空" : "主旋律音高起伏偏平",
      detail:
        melodyNotes.length === 0
          ? "当前工程没有激活的主旋律音符，听众较难记住主题记忆点。"
          : `主旋律音域跨度仅 ${melodyPitchSpanSemitones} 个半音，缺少乐句高潮起伏。`,
      suggestion: "可尝试应用「模进」或「问答乐句」拉开旋律弧线。",
    });
  }

  // 5. Multi-section dynamic/density contrast check
  let sectionDensityContrastRatio = 1;
  if (boundsList.length >= 2) {
    const activeNotes = project.layers.filter((l) => !l.muted).flatMap((l) => l.notes);
    const densities = boundsList.map((b) => {
      const count = activeNotes.filter(
        (n) => n.startTick >= b.startTick && n.startTick < b.endTick,
      ).length;
      return count / Math.max(1, b.section.barCount);
    });
    const maxD = Math.max(...densities);
    const minD = Math.min(...densities);
    sectionDensityContrastRatio = maxD > 0 ? Number((maxD / Math.max(0.25, minD)).toFixed(2)) : 1;

    if (maxD > 0 && sectionDensityContrastRatio < 1.15) {
      penalty += 8;
      issues.push({
        id: "audit-flat-dynamics",
        severity: "warn",
        code: "DYNAMIC_ARC_FLAT",
        title: "段落间能量与织体对比偏平",
        detail: `各段落每小节平均音符密度几乎相同（对比比值 ${sectionDensityContrastRatio}x），全曲缺乏递进与高潮层次。`,
        suggestion: "建议主歌减少鼓组/高频铺底，副歌提高织体密度或叠加弦乐长音托底。",
      });
    }
  }

  const score = Math.max(0, Math.min(100, Math.round(100 - penalty)));
  const grade: ArrangementAuditReport["grade"] =
    score >= 90 ? "S" : score >= 78 ? "A" : score >= 62 ? "B" : "C";

  if (issues.length === 0) {
    issues.push({
      id: "audit-all-good",
      severity: "good",
      code: "ARRANGEMENT_BALANCED",
      title: "编曲结构与频段分工均衡",
      detail: "低频无冲突、旋律无尖锐避免音摩擦、乐器音域自然且段落有动态呼吸。",
    });
  }

  return {
    score,
    grade,
    issues,
    metrics: {
      lowEndClashCount,
      avoidNoteCount,
      rangeOverflowCount,
      melodyPitchSpanSemitones,
      sectionDensityContrastRatio,
    },
  };
}
