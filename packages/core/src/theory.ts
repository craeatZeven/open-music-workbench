import { Chord, Key, Midi, Note, Progression } from "tonal";
import type { ChordEvent, MusicalMode, NoteEvent, OmpProject, SectionSpec } from "./schema.js";

/**
 * Engineering-defined formal categories inspired by Liberal Music Theory (SoundQuest).
 * All labels & abbreviations are project-defined deterministic formalizations.
 */
export type ChordFunctionKind =
  | "Tonic"
  | "Subdominant"
  | "Dominant"
  | "SecondaryDominant"
  | "ModalInterchange"
  | "Chromatic";

export interface AnalyzedChord {
  chordId: string;
  symbol: string;
  sectionId: string;
  sectionName: string;
  keyLabel: string;
  romanNumeral: string;
  rootChroma: number;
  bassNote?: string;
  functionKind: ChordFunctionKind;
  functionSummary: string;
  referenceUrl: string;
  startTick: number;
  durationTicks: number;
}

export type ChordAxisRole =
  | "chord-tone"
  | "available-tension"
  | "avoid-note"
  | "chromatic-borrowed";

export type GravitationTendency = "stable" | "tension-color" | "strong-pull";

export interface AnalyzedNote {
  noteId: string;
  midi: number;
  pitchName: string;
  startTick: number;
  durationTicks: number;
  sectionId: string;
  keyLabel: string;
  activeChordSymbol: string | null;
  /** Axis 1: Scale degree relative to explicit section tonic (e.g. "1", "3", "#1", "b6") */
  keyScaleDegree: string;
  /** Axis 2: Interval degree relative to active chord root (e.g. "1", "3", "5", "7", "9", "4") */
  chordIntervalDegree: string;
  /** Formal 4-way classification against active chord & key */
  chordRole: ChordAxisRole;
  /** Qualitative 3-tier resolution tendency per ADR #4 */
  gravitation: GravitationTendency;
  resolutionHint?: string;
  explanation: string;
}

export interface ProjectTheoryAnalysis {
  chords: AnalyzedChord[];
  melodyNotes: AnalyzedNote[];
  /** Dual-axis theory analysis across all pitched layers (drums layer explicitly excluded per PRD 2.3) */
  pitchedLayerNotes: {
    bass: AnalyzedNote[];
    harmony: AnalyzedNote[];
    melody: AnalyzedNote[];
  };
  summaryStats: {
    totalChords: number;
    secondaryDominantCount: number;
    modalInterchangeCount: number;
    chordToneCount: number;
    tensionCount: number;
    avoidCount: number;
    chromaticCount: number;
  };
}

const DEGREE_LABELS_MAJOR: Record<number, string> = {
  0: "1",
  1: "b2",
  2: "2",
  3: "b3",
  4: "3",
  5: "4",
  6: "#4",
  7: "5",
  8: "b6",
  9: "6",
  10: "b7",
  11: "7",
};

const DEGREE_LABELS_MINOR: Record<number, string> = {
  0: "1",
  1: "b2",
  2: "2",
  3: "b3",
  4: "3",
  5: "4",
  6: "#4",
  7: "5",
  8: "b6",
  9: "6",
  10: "b7",
  11: "7",
};

const CHORD_DEGREE_LABELS: Record<number, string> = {
  0: "1",
  1: "b9",
  2: "9",
  3: "b3/#9",
  4: "3",
  5: "11/4",
  6: "#11/b5",
  7: "5",
  8: "b13/#5",
  9: "13/6",
  10: "b7",
  11: "maj7",
};

const SOUNDQUEST_REFS = {
  diatonic: "https://music-theory.aizcutei.com/",
  secondaryDominant: "https://music-theory.aizcutei.com/",
  modalInterchange: "https://music-theory.aizcutei.com/",
};

function getSectionRanges(sections: SectionSpec[], ppq: number) {
  let cursorTick = 0;
  const sorted = [...sections].sort((a, b) => a.startBar - b.startBar);
  return sorted.map((sec) => {
    const beatsPerBar = sec.timeSignature[0] * (4 / sec.timeSignature[1]);
    const barTicks = Math.round(ppq * beatsPerBar);
    const lengthTicks = sec.barCount * barTicks;
    const startTick = cursorTick;
    cursorTick += lengthTicks;
    return {
      section: sec,
      startTick,
      endTick: startTick + lengthTicks,
    };
  });
}

function findSectionAtTick(
  ranges: ReturnType<typeof getSectionRanges>,
  tick: number,
): SectionSpec {
  for (const r of ranges) {
    if (tick >= r.startTick && tick < r.endTick) {
      return r.section;
    }
  }
  return ranges[ranges.length - 1]!.section;
}

export const MODE_INTERVALS: Record<MusicalMode, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  "pentatonic-major": [0, 2, 4, 7, 9],
  "pentatonic-minor": [0, 3, 5, 7, 10],
  "harmonic-minor": [0, 2, 3, 5, 7, 8, 11],
  "phrygian-dominant": [0, 1, 4, 5, 7, 8, 10],
  "miyako-bushi": [0, 1, 5, 7, 8],
};

export function isMajorFamilyMode(mode: MusicalMode): boolean {
  return (
    mode === "major" ||
    mode === "lydian" ||
    mode === "mixolydian" ||
    mode === "pentatonic-major"
  );
}

export function getModeScaleChromas(tonic: string, mode: MusicalMode): Set<number> {
  if (mode === "major" || mode === "minor") {
    const keyObj =
      mode === "major" ? Key.majorKey(tonic) : Key.minorKey(tonic).natural;
    const notes = "scale" in keyObj ? keyObj.scale : [];
    const chromas = new Set<number>();
    for (const n of notes) {
      const c = Note.chroma(n);
      if (c !== undefined) chromas.add(c);
    }
    if (chromas.size > 0) return chromas;
  }
  const tonicChroma = Note.chroma(tonic) ?? 0;
  return new Set(MODE_INTERVALS[mode].map((off) => (tonicChroma + off) % 12));
}

function getScaleChromaSet(tonic: string, mode: MusicalMode): Set<number> {
  return getModeScaleChromas(tonic, mode);
}

function classifyChordInSection(
  chordEvent: ChordEvent,
  section: SectionSpec,
): AnalyzedChord {
  const [coreSymbolRaw, slashBass] = chordEvent.symbol.split("/");
  const coreSymbol = coreSymbolRaw || chordEvent.symbol;
  const parsed = Chord.get(coreSymbol);
  const tonicChroma = Note.chroma(section.keyTonic) ?? 0;
  const rootNote = parsed.tonic || coreSymbol.match(/^[A-G][b#]?/)?.[0] || "C";
  const rootChroma = Note.chroma(rootNote) ?? 0;
  const relSemitone = (rootChroma - tonicChroma + 12) % 12;

  const rawRoman =
    Progression.toRomanNumerals(section.keyTonic, [chordEvent.symbol])[0] ||
    chordEvent.symbol;

  const chordChromas = parsed.notes
    .map((n) => Note.chroma(n))
    .filter((c): c is number => c !== undefined);

  const diatonicChromas = getScaleChromaSet(section.keyTonic, section.keyMode);
  const majorFamily = isMajorFamilyMode(section.keyMode);
  const parallelMode: MusicalMode = majorFamily ? "minor" : "major";
  const parallelChromas = getScaleChromaSet(section.keyTonic, parallelMode);

  const allInDiatonic =
    chordChromas.length > 0 && chordChromas.every((c) => diatonicChromas.has(c));
  const allInParallel =
    chordChromas.length > 0 && chordChromas.every((c) => parallelChromas.has(c));

  const isDomQuality =
    parsed.quality === "Major" &&
    (coreSymbol.includes("7") && !coreSymbol.includes("maj7") && !coreSymbol.includes("M7"));

  let functionKind: ChordFunctionKind = "Chromatic";
  let romanNumeral = rawRoman;
  let functionSummary = "变化和弦色彩扩展";
  let referenceUrl = SOUNDQUEST_REFS.diatonic;

  // Check Secondary Dominant first (non-diatonic dominant 7th resolving a P5 down to a diatonic triad)
  if (!allInDiatonic && isDomQuality) {
    const targetChroma = (rootChroma + 5) % 12;
    if (diatonicChromas.has(targetChroma) && relSemitone !== 7) {
      const targetDegreeMap: Record<number, string> = {
        2: "ii",
        4: "iii",
        5: "IV",
        7: "V",
        9: "vi",
      };
      const targetDeg = targetDegreeMap[targetChroma === tonicChroma ? 0 : (targetChroma - tonicChroma + 12) % 12];
      if (targetDeg) {
        functionKind = "SecondaryDominant";
        romanNumeral = `V7/${targetDeg}${slashBass ? `/${slashBass}` : ""}`;
        functionSummary = `副属和弦（Secondary Dominant），临时导音指向 ${targetDeg} 级制造强引力推进`;
        referenceUrl = SOUNDQUEST_REFS.secondaryDominant;
      }
    }
  }

  if (functionKind === "Chromatic") {
    if (allInDiatonic) {
      if (majorFamily) {
        if (relSemitone === 0 || relSemitone === 4 || relSemitone === 9) {
          functionKind = "Tonic";
          functionSummary =
            relSemitone === 0
              ? "主功能和弦（Tonic），确立调中心稳定感"
              : "主功能代理和弦（iii / vi），提供柔和色彩延续";
        } else if (relSemitone === 2 || relSemitone === 5) {
          functionKind = "Subdominant";
          functionSummary =
            section.keyMode === "lydian" && relSemitone === 2
              ? "Lydian 特征 II 大和弦（含 #4 升四度），营造漂浮奇幻的光晕色彩"
              : "下属功能和弦（Subdominant），展开情绪与外拓空间";
        } else {
          functionKind = "Dominant";
          functionSummary = "属功能和弦（Dominant），提供回归主和弦的解决张力";
        }
      } else {
        if (relSemitone === 0 || relSemitone === 3 || relSemitone === 8) {
          functionKind = "Tonic";
          functionSummary = "小调/调式主功能区和弦，塑造稳定或深邃基底";
        } else if (relSemitone === 2 || relSemitone === 5) {
          functionKind = "Subdominant";
          functionSummary =
            section.keyMode === "dorian" && relSemitone === 5
              ? "Dorian 特征 IV 大和弦（含自然 6 音），赋予奇幻冒险的微光感"
              : "小调下属功能和弦，推动段落发展";
        } else {
          functionKind = "Dominant";
          functionSummary =
            section.keyMode === "phrygian" && relSemitone === 1
              ? "Phrygian 特征 bII 和弦（含 b2 音），制造强烈异域与史诗压迫感"
              : "小调属功能区和弦，驱动和声向主音收束";
        }
      }
    } else if (majorFamily && relSemitone === 5 && coreSymbol.includes("m")) {
      functionKind = "ModalInterchange";
      romanNumeral = `ivm${coreSymbol.replace(/^[A-G][b#]?m/, "")}`;
      functionSummary = "同主音小调借用（Subdominant Minor ivm），经典的温柔/感伤半音下行收束色彩";
      referenceUrl = SOUNDQUEST_REFS.modalInterchange;
    } else if (allInParallel) {
      functionKind = "ModalInterchange";
      functionSummary = `同主音${parallelMode === "minor" ? "小调" : "大调"}借用和弦（Modal Interchange），打破顺阶单调感`;
      referenceUrl = SOUNDQUEST_REFS.modalInterchange;
    } else if (!majorFamily && relSemitone === 7 && parsed.quality === "Major") {
      functionKind = "Dominant";
      romanNumeral = "V7";
      functionSummary = "和声小调属和弦（升高导音），强化向小调主音的引力";
    }
  }

  return {
    chordId: chordEvent.id,
    symbol: chordEvent.symbol,
    sectionId: section.id,
    sectionName: section.name,
    keyLabel: `${section.keyTonic} ${section.keyMode}`,
    romanNumeral,
    rootChroma,
    bassNote: slashBass,
    functionKind,
    functionSummary,
    referenceUrl,
    startTick: chordEvent.startTick,
    durationTicks: chordEvent.durationTicks,
  };
}

export function analyzeMelodyNote(
  note: NoteEvent,
  section: SectionSpec,
  activeChordEvent: ChordEvent | undefined,
): AnalyzedNote {
  const pitchName = Midi.midiToNoteName(note.midi, { sharps: true }) || `MIDI-${note.midi}`;
  const noteChroma = note.midi % 12;
  const tonicChroma = Note.chroma(section.keyTonic) ?? 0;
  const keyRelSemitone = (noteChroma - tonicChroma + 12) % 12;
  const keyScaleDegree =
    section.keyMode === "major"
      ? DEGREE_LABELS_MAJOR[keyRelSemitone]!
      : DEGREE_LABELS_MINOR[keyRelSemitone]!;

  const diatonicSet = getScaleChromaSet(section.keyTonic, section.keyMode);
  const isDiatonic = diatonicSet.has(noteChroma);

  if (!activeChordEvent) {
    const gravitation: GravitationTendency =
      keyRelSemitone === 0 || keyRelSemitone === 7
        ? "stable"
        : isDiatonic
          ? "tension-color"
          : "strong-pull";
    return {
      noteId: note.id,
      midi: note.midi,
      pitchName,
      startTick: note.startTick,
      durationTicks: note.durationTicks,
      sectionId: section.id,
      keyLabel: `${section.keyTonic} ${section.keyMode}`,
      activeChordSymbol: null,
      keyScaleDegree,
      chordIntervalDegree: "-",
      chordRole: isDiatonic ? "available-tension" : "chromatic-borrowed",
      gravitation,
      explanation: `无显式当拍和弦；相对 ${section.keyTonic} ${section.keyMode} 为 ${keyScaleDegree} 级音`,
    };
  }

  const [coreSymbolRaw] = activeChordEvent.symbol.split("/");
  const parsedChord = Chord.get(coreSymbolRaw || activeChordEvent.symbol);
  const rootNote =
    parsedChord.tonic || activeChordEvent.symbol.match(/^[A-G][b#]?/)?.[0] || section.keyTonic;
  const chordRootChroma = Note.chroma(rootNote) ?? tonicChroma;
  const chordRelSemitone = (noteChroma - chordRootChroma + 12) % 12;

  const chordChromas = new Set<number>(
    parsedChord.notes
      .map((n) => Note.chroma(n))
      .filter((c): c is number => c !== undefined),
  );
  // Ensure triad shell chromas are present if symbol is custom
  if (chordChromas.size === 0) {
    chordChromas.add(chordRootChroma);
  }

  let chordIntervalDegree = CHORD_DEGREE_LABELS[chordRelSemitone] ?? "?";
  let chordRole: ChordAxisRole;
  let gravitation: GravitationTendency;
  let resolutionHint: string | undefined;
  let explanation: string;

  const isChordTone = chordChromas.has(noteChroma);
  // Check minor-9th / flat-2nd clash above any core triad/shell tone (1, 3, 5)
  const coreTriadOffsets = [0, 3, 4, 7].filter((off) =>
    chordChromas.has((chordRootChroma + off) % 12),
  );
  const clashesHalfStepAboveChordTone =
    !isChordTone &&
    coreTriadOffsets.some(
      (off) => (noteChroma - ((chordRootChroma + off) % 12) + 12) % 12 === 1,
    );

  const isSusChord = activeChordEvent.symbol.includes("sus");
  const isDominant7 =
    parsedChord.quality === "Major" &&
    activeChordEvent.symbol.includes("7") &&
    !activeChordEvent.symbol.includes("maj7") &&
    !activeChordEvent.symbol.includes("M7");

  if (isChordTone) {
    chordRole = "chord-tone";
    if (chordRelSemitone === 0 || chordRelSemitone === 7) {
      gravitation = "stable";
      chordIntervalDegree = chordRelSemitone === 0 ? "1" : "5";
      explanation = `当拍和弦 ${activeChordEvent.symbol} 的稳定骨干核音（${chordIntervalDegree} 度），调内音级 ${keyScaleDegree}`;
    } else if (chordRelSemitone === 3 || chordRelSemitone === 4) {
      chordIntervalDegree = chordRelSemitone === 4 ? "3" : "b3";
      // If this 3rd is a non-diatonic leading tone of a secondary dominant, highlight its strong pull!
      if (!isDiatonic) {
        gravitation = "strong-pull";
        const targetPitch = Midi.midiToNoteName(note.midi + 1, { sharps: true }) ?? "";
        resolutionHint = `半音上行解决至 ${targetPitch}`;
        explanation = `副属/借用和弦的特征三音（调外变化音 ${keyScaleDegree}），具强烈向 ${targetPitch} 倾向的导音引力`;
      } else {
        gravitation = "stable";
        explanation = `决定 ${activeChordEvent.symbol} 明暗色彩的三度核音（${chordIntervalDegree}），调内音级 ${keyScaleDegree}`;
      }
    } else {
      // 6th / 7th / 9th explicitly spelled in chord symbol
      gravitation = "tension-color";
      explanation = `和弦显式延伸音（${chordIntervalDegree}），赋予现代流行透明色彩`;
    }
  } else if (
    clashesHalfStepAboveChordTone &&
    !isSusChord &&
    // Over Dominant 7th, b9 / b13 are stylistic altered tensions unless diatonic natural 4 clashing with 3rd
    (!isDominant7 || chordRelSemitone === 5)
  ) {
    chordRole = "avoid-note";
    gravitation = "strong-pull";
    const targetPitch = Midi.midiToNoteName(note.midi - 1, { sharps: true }) ?? "";
    resolutionHint = `建议下行半音解决至和弦音 ${targetPitch}`;
    explanation = `与 ${activeChordEvent.symbol} 内部核音形成小九度/半音摩擦（${chordIntervalDegree}），长时值驻留易浑浊，适合作为经过音下行解决至 ${targetPitch}`;
  } else if (isDiatonic) {
    chordRole = "available-tension";
    gravitation = keyRelSemitone === 11 ? "strong-pull" : "tension-color";
    if (keyRelSemitone === 11) {
      const targetPitch = Midi.midiToNoteName(note.midi + 1, { sharps: true }) ?? "";
      resolutionHint = `导音可上行回归主音 ${targetPitch}`;
    }
    explanation = `可用顺阶张力音（弦上 ${chordIntervalDegree} / 调内 ${keyScaleDegree} 级），悬浮于和弦骨架之上增加情绪张力`;
  } else {
    chordRole = "chromatic-borrowed";
    gravitation = "strong-pull";
    const downTarget = Midi.midiToNoteName(note.midi - 1, { sharps: true }) ?? "";
    const upTarget = Midi.midiToNoteName(note.midi + 1, { sharps: true }) ?? "";
    resolutionHint = `邻接半音解决至 ${downTarget} 或 ${upTarget}`;
    explanation = `调外/借用色彩音（弦上 ${chordIntervalDegree} / 相对主音 ${keyScaleDegree}），制造瞬间离调刺激感`;
  }

  return {
    noteId: note.id,
    midi: note.midi,
    pitchName,
    startTick: note.startTick,
    durationTicks: note.durationTicks,
    sectionId: section.id,
    keyLabel: `${section.keyTonic} ${section.keyMode}`,
    activeChordSymbol: activeChordEvent.symbol,
    keyScaleDegree,
    chordIntervalDegree,
    chordRole,
    gravitation,
    resolutionHint,
    explanation,
  };
}

export function getChordPreviewMidiNotes(symbol: string): number[] {
  const [coreSym] = symbol.split("/");
  const parsed = Chord.get(coreSym || symbol);
  const noteNames = parsed.notes.length ? parsed.notes : ["C", "E", "G"];
  return noteNames.map((n, idx) => Note.midi(`${n}${idx === 0 ? 3 : 4}`) ?? 60);
}

export function analyzeProjectTheory(project: OmpProject): ProjectTheoryAnalysis {
  const sectionRanges = getSectionRanges(project.sections, project.ppq);
  const sortedChords = [...project.chords].sort((a, b) => a.startTick - b.startTick);

  const analyzedChords = sortedChords.map((ch) => {
    const sec = findSectionAtTick(sectionRanges, ch.startTick);
    return classifyChordInSection(ch, sec);
  });

  const analyzeRole = (role: "bass" | "harmony" | "melody"): AnalyzedNote[] => {
    const allRoleNotes = project.layers.filter((l) => l.role === role).flatMap((l) => l.notes);
    const sorted = [...allRoleNotes].sort(
      (a, b) => a.startTick - b.startTick || a.midi - b.midi,
    );
    return sorted.map((note) => {
      const sec = findSectionAtTick(sectionRanges, note.startTick);
      const activeChord = sortedChords.find(
        (ch) => note.startTick >= ch.startTick && note.startTick < ch.startTick + ch.durationTicks,
      );
      return analyzeMelodyNote(note, sec, activeChord);
    });
  };

  const analyzedBassNotes = analyzeRole("bass");
  const analyzedHarmonyNotes = analyzeRole("harmony");
  const analyzedMelodyNotes = analyzeRole("melody");

  return {
    chords: analyzedChords,
    melodyNotes: analyzedMelodyNotes,
    pitchedLayerNotes: {
      bass: analyzedBassNotes,
      harmony: analyzedHarmonyNotes,
      melody: analyzedMelodyNotes,
    },
    summaryStats: {
      totalChords: analyzedChords.length,
      secondaryDominantCount: analyzedChords.filter((c) => c.functionKind === "SecondaryDominant").length,
      modalInterchangeCount: analyzedChords.filter((c) => c.functionKind === "ModalInterchange").length,
      chordToneCount: analyzedMelodyNotes.filter((n) => n.chordRole === "chord-tone").length,
      tensionCount: analyzedMelodyNotes.filter((n) => n.chordRole === "available-tension").length,
      avoidCount: analyzedMelodyNotes.filter((n) => n.chordRole === "avoid-note").length,
      chromaticCount: analyzedMelodyNotes.filter((n) => n.chordRole === "chromatic-borrowed").length,
    },
  };
}
