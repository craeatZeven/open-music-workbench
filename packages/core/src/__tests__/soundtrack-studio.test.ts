import { describe, expect, it } from "vitest";
import {
  GENRE_RECIPES,
  MOTION_INSPIRATION_CARDS,
  addAudioTrackClip,
  addMidiTrackLayer,
  addProjectSection,
  analyzeProjectTheory,
  applyLlmMusicDirectorPlan,
  applyMotionCardToSection,
  applyRecipeToSection,
  buildMotionCardAuditionProject,
  buildMusicDirectorCliPrompt,
  buildPlainRecipeSummary,
  computeSectionContentHash,
  createDefaultOmpProject,
  decodeProjectFromShareToken,
  developSectionArrangement,
  diagnoseProjectForAgent,
  duplicateMidiTrackLayer,
  encodeProjectToShareToken,
  exportProjectToMidi,
  fixAvoidNotesInSection,
  generateMotifInSection,
  getModeScaleChromas,
  getPlayableScaleKeyboard,
  quickComposeFromIdea,
  regenerateSingleSection,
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
} from "../index.js";

describe("Soundtrack & Multi-Genre Studio Core (Modes, Recipes, Motif Spark & Development)", () => {
  it("supports Dorian, Lydian, Phrygian, and Pentatonic modes in theory & scale keyboard", () => {
    const dorianD = getModeScaleChromas("D", "dorian");
    // D E F G A B C -> chromas 2, 4, 5, 7, 9, 11, 0
    expect([...dorianD].sort((a, b) => a - b)).toEqual([0, 2, 4, 5, 7, 9, 11]);

    const lydianF = getModeScaleChromas("F", "lydian");
    // F G A B C D E -> includes B (#4 = chroma 11)
    expect(lydianF.has(11)).toBe(true);
    expect(lydianF.has(10)).toBe(false);

    const base = createDefaultOmpProject();
    const withDorian = applyRecipeToSection(base, "sec-intro", "soundtrack-fantasy-dorian", {
      applySceneMetadata: true,
    });
    const intro = withDorian.sections.find((s) => s.id === "sec-intro")!;
    expect(intro.keyTonic).toBe("D");
    expect(intro.keyMode).toBe("dorian");

    const analysis = analyzeProjectTheory(withDorian);
    // Second chord in D Dorian recipe is G (IV major characteristic Dorian chord)
    expect(analysis.chords[1]?.symbol).toBe("G");
    expect(analysis.chords[1]?.functionSummary).toContain("Dorian");

    const kbd = getPlayableScaleKeyboard(intro, 4);
    expect(kbd).toHaveLength(8);
    expect(kbd[0]?.key).toBe("A");
    expect(kbd[0]?.pitchName).toBe("D4");
  });

  it("applies 3/4 Waltz and 6/8 Epic soundtrack recipes cleanly with drum defaults", () => {
    const base = createDefaultOmpProject();
    const waltz = applyRecipeToSection(base, "sec-intro", "soundtrack-waltz-memories", {
      applySceneMetadata: true,
    });
    expect(waltz.sections[0]?.timeSignature).toEqual([3, 4]);
    expect(waltz.layers.find((l) => l.role === "drums")?.muted).toBe(true);
    expect(waltz.layers.find((l) => l.role === "harmony")?.notes.length).toBeGreaterThan(8);

    const epic = applyRecipeToSection(base, "sec-intro", "soundtrack-epic-orchestra", {
      applySceneMetadata: true,
    });
    expect(epic.sections[0]?.timeSignature).toEqual([6, 8]);
    expect(epic.layers.find((l) => l.role === "drums")?.muted).toBe(false);
    expect(GENRE_RECIPES.filter((r) => r.workspaceMode === "soundtrack").length).toBeGreaterThanOrEqual(6);
  });

  it("generates deterministic musical motifs anchored to section chords and develops arrangements", () => {
    const base = createDefaultOmpProject();
    const sparked = generateMotifInSection(base, "sec-intro", {
      contour: "arch",
      density: "lyrical",
      seed: 7,
      velocity: 86,
    });
    const introMelody = sparked.layers
      .find((l) => l.role === "melody")!
      .notes.filter((n) => n.startTick < 960 * 4 * 4);
    expect(introMelody.length).toBeGreaterThanOrEqual(6);

    // Same seed produces identical motif
    const sparkedRepeat = generateMotifInSection(base, "sec-intro", {
      contour: "arch",
      density: "lyrical",
      seed: 7,
      velocity: 86,
    });
    expect(
      sparkedRepeat.layers.find((l) => l.role === "melody")!.notes.map((n) => n.midi),
    ).toEqual(sparked.layers.find((l) => l.role === "melody")!.notes.map((n) => n.midi));

    // Development actions: arpeggiate harmony, lift octave, strip to quiet
    const arped = developSectionArrangement(sparked, "sec-intro", "arpeggiate-harmony");
    const introHarmony = arped.layers
      .find((l) => l.role === "harmony")!
      .notes.filter((n) => n.startTick < 960 * 4 * 4);
    expect(introHarmony.length).toBe(32); // 4 bars * 8 eighth-notes

    const lifted = developSectionArrangement(arped, "sec-intro", "lift-melody-octave");
    const firstBefore = introMelody[0]!.midi;
    const firstAfter = lifted.layers.find((l) => l.role === "melody")!.notes[0]!.midi;
    expect(firstAfter).toBe(firstBefore + 12);

    const quiet = developSectionArrangement(lifted, "sec-intro", "strip-to-quiet");
    expect(
      quiet.layers.find((l) => l.role === "drums")!.notes.filter((n) => n.startTick < 960 * 4 * 4),
    ).toHaveLength(0);
  });

  it("supports adding, updating (time signature/mode), and removing sections cleanly", () => {
    const base = createDefaultOmpProject();
    const added = addProjectSection(base, {
      name: "Outro",
      kind: "Outro",
      barCount: 4,
      keyTonic: "F",
      keyMode: "lydian",
      timeSignature: [3, 4],
    });
    expect(added.project.sections).toHaveLength(3);
    expect(added.project.sections[2]?.startBar).toBe(9);
    expect(added.project.chords.length).toBe(12);

    const edited = updateProjectSection(added.project, "sec-intro", {
      keyMode: "dorian",
      timeSignature: [3, 4],
    });
    expect(edited.sections[0]?.timeSignature).toEqual([3, 4]);
    // Intro shrank from 4*3840 (15360) to 4*2880 (11520), so Chorus first chord shifts by -3840
    expect(edited.chords[4]?.startTick).toBe(11520);

    const removed = removeProjectSection(edited, added.newSectionId);
    expect(removed.sections).toHaveLength(2);
    expect(removed.chords.length).toBe(8);
  });

  it("auditions and applies all 8 Game Soundtrack + 3 Multi-Genre Motion Cards cleanly", () => {
    const soundtrackCards = MOTION_INSPIRATION_CARDS.filter((c) => c.workspaceMode === "soundtrack");
    expect(soundtrackCards).toHaveLength(8);
    expect(MOTION_INSPIRATION_CARDS.length).toBe(11);

    for (const card of MOTION_INSPIRATION_CARDS) {
      const ex0 = buildMotionCardAuditionProject(card.id, 0);
      const ex1 = buildMotionCardAuditionProject(card.id, 1);
      expect(ex0.chords.length).toBe(4);
      const mel0 = ex0.layers.find((l) => l.role === "melody")!.notes;
      const mel1 = ex1.layers.find((l) => l.role === "melody")!.notes;
      expect(mel0.length).toBeGreaterThanOrEqual(4);
      expect(mel1.length).toBeGreaterThanOrEqual(4);
      // Distinct example variations should differ in pitch or timing
      const sig0 = mel0.map((n) => `${n.startTick}:${n.midi}`).join(",");
      const sig1 = mel1.map((n) => `${n.startTick}:${n.midi}`).join(",");
      expect(sig0).not.toBe(sig1);
    }

    // Verify Phrygian Dungeon card applies E phrygian and preserves second section
    const base = createDefaultOmpProject();
    const applied = applyMotionCardToSection(base, "sec-intro", "motion-dungeon-stealth", 0);
    expect(applied.sections[0]?.keyTonic).toBe("E");
    expect(applied.sections[0]?.keyMode).toBe("phrygian");
    expect(applied.chords[1]?.symbol).toBe("F"); // bII characteristic Phrygian chord
  });

  it("round-trips full OmpProject through compact URL share token (gzip + base64url)", async () => {
    const project = applyMotionCardToSection(
      createDefaultOmpProject({ title: "星海测试曲" }),
      "sec-intro",
      "motion-starlight-scifi",
      0,
    );
    const token = await encodeProjectToShareToken(project);
    expect(token.startsWith("gz:") || token.startsWith("raw:")).toBe(true);
    const restored = await decodeProjectFromShareToken(`#omp=${token}`);
    expect(restored).not.toBeNull();
    expect(restored?.title).toBe("星海测试曲");
    expect(restored?.sections[0]?.keyMode).toBe("lydian");
    expect(restored?.layers[3]?.notes.length).toBe(project.layers[3]?.notes.length);
    expect(await decodeProjectFromShareToken("#omp=gz:invalid!!!")).toBeNull();
  });

  it("diagnoses avoid-notes and executes natural-language 3-act soundtrack director prompts via Music Agent", () => {
    // 1. Insert a deliberate avoid-note (F5 = MIDI 77 over Cmaj7) and verify Agent detects & fixes it
    const base = createDefaultOmpProject();
    base.chords[0] = { id: "ch-c", symbol: "Cmaj7", startTick: 0, durationTicks: 3840 };
    base.layers = base.layers.map((l) =>
      l.role === "melody"
        ? { ...l, notes: [{ id: "avoid-1", midi: 77, startTick: 0, durationTicks: 960, velocity: 90 }] }
        : l,
    );

    const diags = diagnoseProjectForAgent(base, "sec-intro");
    expect(diags.some((d) => d.actionId === "fix-avoid-notes")).toBe(true);

    const fixed = fixAvoidNotesInSection(base, "sec-intro");
    expect(fixed.fixedCount).toBe(1);
    expect(fixed.project.layers.find((l) => l.role === "melody")!.notes[0]!.midi).toBe(76); // E5!

    // 2. Run 3-act Scene Director prompt ("深夜废弃教堂三段式配乐")
    const directed = runMusicAgentPrompt(
      base,
      "sec-intro",
      "帮我写一段深夜废弃教堂的 3 段式配乐，前面安静，最后推进高潮",
      5,
    );
    expect(directed.project.sections).toHaveLength(3);
    expect(directed.project.sections[0]?.keyMode).toBe("phrygian");
    expect(directed.recommendedPalette).toBe("warm-strings");
    expect(directed.project.layers.find((l) => l.role === "melody")!.notes.length).toBeGreaterThanOrEqual(12);

    // 3. Run 1-click diagnostic action (inject modal interchange)
    const cleanMajor = createDefaultOmpProject();
    cleanMajor.chords = cleanMajor.chords.map((c, idx) =>
      idx === 5 ? { ...c, symbol: "Fmaj7" } : c,
    );
    const withMi = runAgentDiagnosticAction(cleanMajor, "sec-intro", "inject-modal-interchange");
    expect(withMi.appliedSummary).toContain("Fm6");
  });

  it("builds context prompt and safely applies structured LLM Music Director plans", () => {
    const base = createDefaultOmpProject();
    const prompt = buildMusicDirectorCliPrompt(base, "sec-intro", "写一段空灵的绿径探索配乐");
    expect(prompt).toContain("Open Music Studio");
    expect(prompt).toContain("写一段空灵的绿径探索配乐");

    const applied = applyLlmMusicDirectorPlan(base, "sec-intro", {
      reply: "已为你写好两段绿径探索配乐，以 Em9 柔和钢琴铺底并搭配流动分解和弦。",
      appliedSummary: "生成两段绿径探索配乐",
      operation: "compose-sections",
      title: "绿径微光 (Greenpath Echo)",
      bpm: 86,
      recommendedPalette: "felt-piano",
      recommendedReverb: 0.62,
      sections: [
        {
          name: "幽径苏醒",
          kind: "Intro",
          barCount: 4,
          keyTonic: "E",
          keyMode: "dorian",
          chords: ["Em9", "Cmaj7", "Am9", "B7"],
          arrangementStyle: "quiet",
          melodyNotes: [
            { step: 0, pitch: "B4", durationSteps: 4, velocity: 74 },
            { step: 8, pitch: "E5", durationSteps: 4, velocity: 82 },
            { step: 16, pitch: "F#5", durationSteps: 4, velocity: 80 },
          ],
        },
        {
          name: "林间风起",
          kind: "Chorus",
          barCount: 4,
          keyTonic: "E",
          keyMode: "dorian",
          chords: ["Cmaj7", "D", "Em9", "Gmaj7"],
          arrangementStyle: "flowing",
          melodyContour: "arch",
          melodyDensity: "lyrical",
        },
      ],
    });

    expect(applied.project.title).toBe("绿径微光 (Greenpath Echo)");
    expect(applied.project.bpm).toBe(86);
    expect(applied.project.sections).toHaveLength(2);
    expect(applied.project.sections[0]?.keyTonic).toBe("E");
    expect(applied.project.sections[0]?.keyMode).toBe("dorian");
    expect(applied.project.chords.map((c) => c.symbol)).toEqual([
      "Em9",
      "Cmaj7",
      "Am9",
      "B7",
      "Cmaj7",
      "D",
      "Em9",
      "Gmaj7",
    ]);
    // Explicit notes in section 1 (B4=71, E5=76, F#5=78) + generated motif in section 2
    const melMidis = applied.project.layers.find((l) => l.role === "melody")!.notes.map((n) => n.midi);
    expect(melMidis).toContain(71);
    expect(melMidis).toContain(76);
    expect(melMidis).toContain(78);
    expect(melMidis.length).toBeGreaterThan(6);
  });

  it("supports Quick Mode one-click compose, sectionLocks protection, mood/energy shifts & 4-row recipe", () => {
    const base = createDefaultOmpProject();
    const composed = quickComposeFromIdea(base, "迷雾森林奇幻探索", 3);
    expect(composed.project.sections.length).toBeGreaterThanOrEqual(2);
    expect(composed.plainReason.length).toBeGreaterThan(10);

    // Lock section 0 (simulating Expert Mode hand-edit) and shift mood brighter
    const lockedId = composed.project.sections[0]!.id;
    const hashBefore = computeSectionContentHash(composed.project, lockedId);
    const shifted = shiftProjectMood(composed.project, "brighter", new Set([lockedId]), 7);
    expect(shifted.skippedLockedIds).toEqual([lockedId]);
    expect(computeSectionContentHash(shifted.project, lockedId)).toBe(hashBefore);
    expect(shifted.changedSectionIds.length).toBe(composed.project.sections.length - 1);

    // Shift energy calmer -> lowers BPM & mutes drums while preserving locked section notes
    const calmer = shiftProjectEnergy(shifted.project, "calmer", new Set([lockedId]));
    expect(calmer.project.bpm).toBeLessThan(shifted.project.bpm);
    expect(calmer.project.layers.find((l) => l.role === "drums")?.muted).toBe(true);
    expect(computeSectionContentHash(calmer.project, lockedId)).toBe(hashBefore);

    // Single section regeneration updates only the target section
    const targetSecId = composed.project.sections[1]!.id;
    const sec0Before = computeSectionContentHash(calmer.project, lockedId);
    const regened = regenerateSingleSection(calmer.project, targetSecId, 11);
    expect(computeSectionContentHash(regened.project, lockedId)).toBe(sec0Before);

    // 4-row transparent human recipe summary
    const rows = buildPlainRecipeSummary(regened.project, "柔和钢琴", 0.45, composed.autoFixedAvoidCount);
    expect(rows).toHaveLength(4);
    expect(rows.map((r) => r.key)).toEqual(["structure", "color", "ensemble", "polish"]);
    expect(rows[3]?.plainValue).toContain("零版权可商用");
  });

  it("supports unlimited MIDI tracks with independent instrument/gain/pan/solo & external audio track metadata", () => {
    const base = createDefaultOmpProject();
    expect(base.layers).toHaveLength(4);

    // Add 5th track (counter-melody flute) & duplicate to 6th track
    const added = addMidiTrackLayer(base, {
      name: "副旋律 · 东方竹笛",
      role: "melody",
      instrumentPalette: "eastern-pluck",
      gain: 0.9,
      pan: 0.25,
    });
    expect(added.project.layers).toHaveLength(5);
    const fifth = added.project.layers[4]!;
    expect(fifth.instrumentPalette).toBe("eastern-pluck");
    expect(fifth.pan).toBe(0.25);
    expect(fifth.midiChannel).not.toBe(10);

    const dup = duplicateMidiTrackLayer(added.project, fifth.id);
    expect(dup.project.layers).toHaveLength(6);

    // Update per-track solo & export 6-track Type-1 MIDI cleanly
    const soloed = updateMidiTrackLayer(dup.project, dup.newLayerId, {
      solo: true,
      instrumentPalette: "warm-strings",
    });
    expect(soloed.layers[5]?.solo).toBe(true);
    expect(soloed.layers[5]?.instrumentPalette).toBe("warm-strings");
    const midiBundle = exportProjectToMidi(soloed);
    expect(midiBundle.midiBytes.byteLength).toBeGreaterThan(100);

    // Remove duplicated track -> back to 5 tracks
    const trimmed = removeMidiTrackLayer(soloed, dup.newLayerId);
    expect(trimmed.layers).toHaveLength(5);

    // External audio track metadata CRUD
    const withAudio = addAudioTrackClip(trimmed, {
      name: "雨夜环境声",
      fileName: "rain-loop.wav",
      durationSec: 16.5,
      loop: true,
      gain: 0.6,
    });
    expect(withAudio.project.audioTracks).toHaveLength(1);
    const updatedAudio = updateAudioTrackClip(withAudio.project, withAudio.audioTrackId, {
      startSec: 2.0,
      pan: -0.2,
    });
    expect(updatedAudio.audioTracks?.[0]?.startSec).toBe(2.0);
    expect(updatedAudio.audioTracks?.[0]?.pan).toBe(-0.2);
    const removedAudio = removeAudioTrackClip(updatedAudio, withAudio.audioTrackId);
    expect(removedAudio.audioTracks).toHaveLength(0);
  });
});
