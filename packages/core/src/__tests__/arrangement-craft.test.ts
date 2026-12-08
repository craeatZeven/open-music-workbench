import { describe, expect, it } from "vitest";
import {
  auditArrangementQuality,
  createDefaultOmpProject,
  exportProjectToMidi,
  generateOrchestralExpressionForLayer,
  reharmonizeSectionForMelody,
} from "../index.js";

describe("Staged Composition Refinement, Orchestral Expression (CC1/CC11) & Arrangement Quality Audit", () => {
  it("reharmonizes a section under different styles while keeping every melody note 100% locked and voice-leading accompaniment above low-end mud", () => {
    const project = createDefaultOmpProject();
    const melodyBefore = project.layers.find((l) => l.role === "melody")!;
    const melodySnapshot = JSON.stringify(melodyBefore.notes);

    const cinematic = reharmonizeSectionForMelody(project, "sec-intro", "cinematic-epic");
    const melodyAfter = cinematic.project.layers.find((l) => l.role === "melody")!;

    // Strict melody lock invariant
    expect(JSON.stringify(melodyAfter.notes)).toBe(melodySnapshot);
    expect(cinematic.preservedMelodyCount).toBeGreaterThan(0);
    expect(cinematic.chordsSummary).toHaveLength(4);

    // Voice-led harmony strictly stays >= F3 (MIDI 53) while bass anchors C2..B2 (MIDI 36..47)
    const harmony = cinematic.project.layers.find((l) => l.role === "harmony")!;
    const bass = cinematic.project.layers.find((l) => l.role === "bass")!;
    expect(harmony.notes.length).toBeGreaterThan(0);
    expect(harmony.notes.every((n) => n.midi >= 53)).toBe(true);
    expect(bass.notes.length).toBeGreaterThan(0);
    expect(bass.notes.every((n) => n.midi >= 36 && n.midi <= 47)).toBe(true);

    // Pentatonic East style produces open sus2/sus4/m7 harmonic colors without touching melody
    const east = reharmonizeSectionForMelody(project, "sec-intro", "pentatonic-east");
    expect(JSON.stringify(east.project.layers.find((l) => l.role === "melody")!.notes)).toBe(
      melodySnapshot,
    );
    expect(east.chordsSummary.some((c) => c.includes("sus") || c.includes("m7"))).toBe(true);
  });

  it("assigns orchestral articulations, emits CC1/CC11 phrase swells + breath warnings, and writes CC events into MIDI when requested", () => {
    const project = createDefaultOmpProject();
    const melody = project.layers.find((l) => l.role === "melody")!;
    const customLayer = {
      ...melody,
      notes: [
        // Short detached spiccato note
        { id: "o1", midi: 67, startTick: 0, durationTicks: 240, velocity: 84 },
        // Accented marcato note
        { id: "o2", midi: 71, startTick: 480, durationTicks: 960, velocity: 112 },
        // Connected legato note
        { id: "o3", midi: 72, startTick: 1440, durationTicks: 960, velocity: 90 },
        // Long sustain note
        { id: "o4", midi: 74, startTick: 2400, durationTicks: 2400, velocity: 88 },
      ],
    };

    const plan = generateOrchestralExpressionForLayer(customLayer, project.ppq);
    expect(plan.articulations.map((a) => a.articulation)).toEqual([
      "spiccato",
      "marcato",
      "legato",
      "sustain",
    ]);
    expect(plan.phraseCount).toBe(1);
    expect(plan.ccEvents.some((e) => e.controller === 1)).toBe(true);
    expect(plan.ccEvents.some((e) => e.controller === 11)).toBe(true);

    // Verify MIDI export injects CC1 (0xB0 0x01) and CC11 (0xB0 0x0B) when includeExpressionCc=true
    const withCc = exportProjectToMidi(project, { includeExpressionCc: true });
    const withoutCc = exportProjectToMidi(project, { includeExpressionCc: false });
    expect(withCc.midiBytes.length).toBeGreaterThan(withoutCc.midiBytes.length);

    let hasCc1 = false;
    let hasCc11 = false;
    for (let i = 0; i < withCc.midiBytes.length - 2; i += 1) {
      if ((withCc.midiBytes[i]! & 0xf0) === 0xb0 && withCc.midiBytes[i + 1] === 0x01) hasCc1 = true;
      if ((withCc.midiBytes[i]! & 0xf0) === 0xb0 && withCc.midiBytes[i + 1] === 0x0b) hasCc11 = true;
    }
    expect(hasCc1).toBe(true);
    expect(hasCc11).toBe(true);
  });

  it("audits arrangement quality objectively: flags low-end mud clashes & out-of-range notes and rewards clean separation", () => {
    const base = createDefaultOmpProject();
    // Create a clean reharmonized baseline
    const clean = reharmonizeSectionForMelody(
      reharmonizeSectionForMelody(base, "sec-intro", "bright-pop").project,
      "sec-chorus",
      "cinematic-epic",
    ).project;
    const cleanAudit = auditArrangementQuality(clean);
    expect(cleanAudit.metrics.lowEndClashCount).toBe(0);
    expect(cleanAudit.score).toBeGreaterThanOrEqual(70);

    // Inject intentional low-end mud clash (harmony notes in C3 colliding with C2 bass) + extreme melody range
    const muddy = {
      ...clean,
      layers: clean.layers.map((l) => {
        if (l.role === "harmony") {
          return {
            ...l,
            notes: [
              { id: "mud-1", midi: 45, startTick: 0, durationTicks: 1920, velocity: 90 },
              { id: "mud-2", midi: 43, startTick: 3840, durationTicks: 1920, velocity: 90 },
              { id: "mud-3", midi: 41, startTick: 7680, durationTicks: 1920, velocity: 90 },
            ],
          };
        }
        if (l.role === "melody") {
          return {
            ...l,
            notes: [...l.notes, { id: "hi-1", midi: 102, startTick: 0, durationTicks: 480, velocity: 90 }],
          };
        }
        return l;
      }),
    };

    const muddyAudit = auditArrangementQuality(muddy);
    expect(muddyAudit.metrics.lowEndClashCount).toBeGreaterThanOrEqual(2);
    expect(muddyAudit.metrics.rangeOverflowCount).toBeGreaterThanOrEqual(1);
    expect(muddyAudit.issues.some((i) => i.code === "LOW_END_MUD_CLASH")).toBe(true);
    expect(muddyAudit.issues.some((i) => i.code === "INSTRUMENT_RANGE_OVERFLOW")).toBe(true);
    expect(muddyAudit.score).toBeLessThan(cleanAudit.score);
  });
});
