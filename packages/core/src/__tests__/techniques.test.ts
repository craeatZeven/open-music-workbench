import { describe, expect, it } from "vitest";
import {
  analyzeProjectTheory,
  applyMelodicInversion,
  applyMelodicSequence,
  applyParallelModalInterchange,
  applyRhythmicAugmentation,
  applyRhythmicDiminution,
  applySecondaryDominant,
  buildAntecedentConsequentPhrase,
  createDefaultOmpProject,
  type ChordEvent,
  type NoteEvent,
} from "../index.js";

const C_MAJOR_MOTIF: NoteEvent[] = [
  { id: "m1", midi: 60, startTick: 0, durationTicks: 480, velocity: 90 }, // C4
  { id: "m2", midi: 64, startTick: 480, durationTicks: 480, velocity: 92 }, // E4
  { id: "m3", midi: 67, startTick: 960, durationTicks: 960, velocity: 96 }, // G4
];

describe("Deterministic Composition Techniques Library v1 (Pure & Side-Effect-Free)", () => {
  it("1. 模进 (Melodic Sequence): generates diatonic & chromatic sequences and gracefully folds out-of-range pitches", () => {
    const snapshot = JSON.stringify(C_MAJOR_MOTIF);

    // Diatonic ascending +1 scale degree in C major: [C4,E4,G4] -> [D4,F4,A4] -> [E4,G4,B4]
    const diatonic = applyMelodicSequence(C_MAJOR_MOTIF, {
      kind: "diatonic",
      keyTonic: "C",
      keyMode: "major",
      stepOffset: 1,
      repetitions: 2,
      minMidi: 48,
      maxMidi: 84,
    });
    expect(diatonic.degraded).toBe(false);
    expect(diatonic.clampedCount).toBe(0);
    expect(diatonic.notes.map((n) => n.midi)).toEqual([60, 64, 67, 62, 65, 69, 64, 67, 71]);
    expect(diatonic.notes[3]?.startTick).toBe(1920);
    expect(diatonic.notes[6]?.startTick).toBe(3840);
    // Input must remain completely unmutated
    expect(JSON.stringify(C_MAJOR_MOTIF)).toBe(snapshot);

    // Boundary degradation: range overflow triggers octave folding into [60, 72]
    const overflow = applyMelodicSequence(C_MAJOR_MOTIF, {
      kind: "chromatic",
      stepOffset: 10,
      repetitions: 2,
      minMidi: 60,
      maxMidi: 72,
    });
    expect(overflow.degraded).toBe(true);
    expect(overflow.clampedCount).toBeGreaterThan(0);
    expect(overflow.warnings.length).toBeGreaterThan(0);
    expect(overflow.notes.every((n) => n.midi >= 60 && n.midi <= 72)).toBe(true);

    // Boundary degradation: empty motif
    const empty = applyMelodicSequence([], { stepOffset: 1 });
    expect(empty.notes).toEqual([]);
    expect(empty.degraded).toBe(true);
  });

  it("2. 倒影 (Melodic Inversion): mirrors intervals diatonically & chromatically and folds out-of-range notes", () => {
    // Chromatic inversion around C4 (60): [60, 64 (+4), 67 (+7)] -> [60, 56 (-4), 53 (-7)]
    const chrom = applyMelodicInversion(C_MAJOR_MOTIF, {
      kind: "chromatic",
      axisMidi: 60,
      minMidi: 48,
      maxMidi: 84,
    });
    expect(chrom.degraded).toBe(false);
    expect(chrom.notes.map((n) => n.midi)).toEqual([60, 56, 53]);

    // Diatonic inversion around C4 (60) in C major: [C4, E4 (+2 deg), G4 (+4 deg)] -> [C4, A3 (-2 deg), F3 (-4 deg)]
    const diat = applyMelodicInversion(C_MAJOR_MOTIF, {
      kind: "diatonic",
      keyTonic: "C",
      keyMode: "major",
      axisMidi: 60,
      minMidi: 48,
      maxMidi: 84,
    });
    expect(diat.degraded).toBe(false);
    expect(diat.notes.map((n) => n.midi)).toEqual([60, 57, 53]);

    // Boundary degradation: narrow upper range forces octave-fold/clamp without crashing
    const highBounds = applyMelodicInversion(C_MAJOR_MOTIF, {
      kind: "chromatic",
      axisMidi: 60,
      minMidi: 60,
      maxMidi: 72,
    });
    expect(highBounds.degraded).toBe(true);
    expect(highBounds.clampedCount).toBe(2);
    expect(highBounds.notes.every((n) => n.midi >= 60 && n.midi <= 72)).toBe(true);
  });

  it("3. 节奏扩充/紧缩 (Rhythmic Augmentation & Diminution): scales timing cleanly and enforces min/max boundaries", () => {
    const aug = applyRhythmicAugmentation(C_MAJOR_MOTIF, { factor: 2 });
    expect(aug.degraded).toBe(false);
    expect(aug.notes.map((n) => [n.startTick, n.durationTicks])).toEqual([
      [0, 960],
      [960, 960],
      [1920, 1920],
    ]);

    const dim = applyRhythmicDiminution(C_MAJOR_MOTIF, { factor: 0.5 });
    expect(dim.degraded).toBe(false);
    expect(dim.notes.map((n) => [n.startTick, n.durationTicks])).toEqual([
      [0, 240],
      [240, 240],
      [480, 480],
    ]);

    // Boundary degradation: extreme diminution hits minDurationTicks floor
    const extremeDim = applyRhythmicDiminution(C_MAJOR_MOTIF, {
      factor: 0.05,
      minDurationTicks: 120,
    });
    expect(extremeDim.degraded).toBe(true);
    expect(extremeDim.notes.every((n) => n.durationTicks >= 120)).toBe(true);

    // Boundary degradation: augmentation clipped at maxEndTick
    const clippedAug = applyRhythmicAugmentation(C_MAJOR_MOTIF, {
      factor: 2,
      maxEndTick: 1800,
    });
    expect(clippedAug.degraded).toBe(true);
    expect(clippedAug.notes.length).toBe(2);
    expect(clippedAug.notes.every((n) => n.startTick + n.durationTicks <= 1800)).toBe(true);
  });

  it("4. 问答乐句 (Antecedent–Consequent): ensures open antecedent cadence, tonic consequent resolution, and range safety", () => {
    const closedInput: NoteEvent[] = [
      { id: "q1", midi: 64, startTick: 0, durationTicks: 480, velocity: 90 }, // E4
      { id: "q2", midi: 62, startTick: 480, durationTicks: 480, velocity: 88 }, // D4
      { id: "q3", midi: 60, startTick: 960, durationTicks: 960, velocity: 92 }, // C4 (tonic -> should open!)
    ];

    const period = buildAntecedentConsequentPhrase(closedInput, {
      keyTonic: "C",
      keyMode: "major",
      consequentVariation: "parallel",
      minMidi: 55,
      maxMidi: 79,
    });

    expect(period.degraded).toBe(false);
    expect(period.antecedent).toHaveLength(3);
    expect(period.consequent).toHaveLength(3);
    expect(period.combined).toHaveLength(6);
    // Antecedent nudged away from tonic (degree 1) to open cadence (degree 2)
    expect(period.antecedentCadenceDegree).not.toBe(1);
    // Consequent resolves conclusively to tonic (degree 1 -> C4)
    expect(period.consequentCadenceDegree).toBe(1);
    expect(period.consequent[2]!.midi % 12).toBe(0);
    expect(period.consequent[0]!.startTick).toBe(1920);

    // Boundary degradation: empty input & single-note input
    expect(buildAntecedentConsequentPhrase([], { keyTonic: "C", keyMode: "major" }).degraded).toBe(true);
    const single = buildAntecedentConsequentPhrase([closedInput[0]!], {
      keyTonic: "C",
      keyMode: "major",
      minMidi: 60,
      maxMidi: 72,
    });
    expect(single.degraded).toBe(true);
    expect(single.consequentCadenceDegree).toBe(1);
  });

  it("5. 副属和弦 (Secondary Dominant V7/x): injects valid V7/ii recognized by theory analyzer and degrades when no target exists", () => {
    const chords: ChordEvent[] = [
      { id: "c1", symbol: "Cmaj7", startTick: 0, durationTicks: 3840 },
      { id: "c2", symbol: "Fmaj7", startTick: 3840, durationTicks: 3840 },
      { id: "c3", symbol: "Dm7", startTick: 7680, durationTicks: 3840 },
      { id: "c4", symbol: "G7", startTick: 11520, durationTicks: 3840 },
    ];
    const origJson = JSON.stringify(chords);

    // Split-half mode right before Dm7 -> inserts A7 (V7/ii)
    const secDom = applySecondaryDominant(chords, {
      keyTonic: "C",
      keyMode: "major",
      targetDegree: "ii",
      splitMode: "split-half",
    });
    expect(secDom.applied).toBe(true);
    expect(secDom.degraded).toBe(false);
    expect(secDom.secondaryDominantSymbol).toBe("A7");
    expect(secDom.romanLabel).toBe("V7/ii");
    expect(secDom.chords.some((c) => c.symbol === "A7")).toBe(true);
    expect(JSON.stringify(chords)).toBe(origJson);

    // Verify full integration with analyzeProjectTheory
    const baseProj = createDefaultOmpProject();
    const analysis = analyzeProjectTheory({ ...baseProj, chords: secDom.chords });
    const a7Analyzed = analysis.chords.find((c) => c.symbol === "A7");
    expect(a7Analyzed?.functionKind).toBe("SecondaryDominant");
    expect(a7Analyzed?.romanNumeral).toBe("V7/ii");

    // Boundary degradation 1: empty chord list
    const emptyRes = applySecondaryDominant([], { keyTonic: "C", keyMode: "major" });
    expect(emptyRes.applied).toBe(false);
    expect(emptyRes.degraded).toBe(true);

    // Boundary degradation 2: target degree not diatonic in pentatonic-minor (iii = major 3rd absent)
    const invalidDeg = applySecondaryDominant(chords, {
      keyTonic: "C",
      keyMode: "pentatonic-minor",
      targetDegree: "iii",
    });
    expect(invalidDeg.applied).toBe(false);
    expect(invalidDeg.degraded).toBe(true);
    expect(invalidDeg.chords).toEqual(chords);

    // Boundary degradation 3: auto-detect on tonic-only progression finds no eligible secondary target
    const tonicOnly: ChordEvent[] = [
      { id: "t1", symbol: "Cmaj7", startTick: 0, durationTicks: 3840 },
      { id: "t2", symbol: "Cmaj7", startTick: 3840, durationTicks: 3840 },
    ];
    const noTarget = applySecondaryDominant(tonicOnly, { keyTonic: "C", keyMode: "major" });
    expect(noTarget.applied).toBe(false);
    expect(noTarget.degraded).toBe(true);
  });

  it("6. 同主音大小调借用 (Parallel Modal Interchange): injects ivm6/bVI/IV recognized by theory analyzer and degrades safely on empty or same-mode flavor", () => {
    const chords: ChordEvent[] = [
      { id: "p1", symbol: "Cmaj7", startTick: 0, durationTicks: 3840 },
      { id: "p2", symbol: "Am7", startTick: 3840, durationTicks: 3840 },
      { id: "p3", symbol: "Fmaj7", startTick: 7680, durationTicks: 3840 },
      { id: "p4", symbol: "G7", startTick: 11520, durationTicks: 3840 },
    ];

    // Major -> borrow ivm6 (Fm6) from parallel minor
    const majorBorrow = applyParallelModalInterchange(chords, {
      keyTonic: "C",
      keyMode: "major",
      flavor: "ivm6",
    });
    expect(majorBorrow.applied).toBe(true);
    expect(majorBorrow.degraded).toBe(false);
    expect(majorBorrow.borrowedSymbol).toBe("Fm6");
    expect(majorBorrow.replacedIndex).toBe(2);

    // Verify analyzeProjectTheory classifies Fm6 as ModalInterchange
    const baseProj = createDefaultOmpProject();
    const theory = analyzeProjectTheory({ ...baseProj, chords: majorBorrow.chords });
    expect(theory.chords[2]?.functionKind).toBe("ModalInterchange");

    // Boundary degradation 1: asking for ivm6 while already in C minor degrades to parallel-major borrow IV (Fmaj7)
    const sameFamilyDegraded = applyParallelModalInterchange(chords, {
      keyTonic: "C",
      keyMode: "minor",
      flavor: "ivm6",
    });
    expect(sameFamilyDegraded.applied).toBe(true);
    expect(sameFamilyDegraded.degraded).toBe(true);
    expect(sameFamilyDegraded.borrowedFlavor).toBe("IV");
    expect(sameFamilyDegraded.borrowedSymbol).toBe("Fmaj7");

    // Boundary degradation 2: empty chords & out-of-range chordIndex
    expect(applyParallelModalInterchange([], { keyTonic: "C", keyMode: "major" }).applied).toBe(false);
    const badIndex = applyParallelModalInterchange(chords, {
      keyTonic: "C",
      keyMode: "major",
      chordIndex: 99,
    });
    expect(badIndex.applied).toBe(false);
    expect(badIndex.degraded).toBe(true);
    expect(badIndex.chords).toEqual(chords);
  });
});
