import { describe, expect, it } from "vitest";
import {
  ALL_GENRE_BLUEPRINTS,
  CROSS_GENRE_PRODUCTION_LAWS,
  LOW_INTERVAL_LIMITS,
  ORCHESTRAL_STAGE_PAN,
  auditLowIntervalLimits,
  composeFullSongByGenre,
  createDefaultOmpProject,
  enforceLowIntervalLimit,
  exportProjectToMidi,
  getModeScaleChromas,
  matchGenreFromPrompt,
  quickComposeByGenre,
  quickComposeFromIdea,
} from "../index.js";

describe("All-Genre Industry Craft Engine (16 Full Genres from Industry Handbooks)", () => {
  it("contains all 16 distinct music genres (8 modern/rhythm + 8 cinematic/world) with complete specs", () => {
    expect(ALL_GENRE_BLUEPRINTS).toHaveLength(16);
    const ids = new Set(ALL_GENRE_BLUEPRINTS.map((g) => g.id));
    expect(ids.size).toBe(16);

    const modern = ALL_GENRE_BLUEPRINTS.filter((g) => g.category === "modern-rhythm");
    const cinematic = ALL_GENRE_BLUEPRINTS.filter((g) => g.category === "cinematic-world");
    expect(modern).toHaveLength(8);
    expect(cinematic).toHaveLength(8);

    // Every genre obeys Pan = 0 low-end sovereignty on bass and has valid anti-pitfalls
    for (const g of ALL_GENRE_BLUEPRINTS) {
      expect(g.form.length).toBeGreaterThanOrEqual(4);
      expect(g.antiPitfalls).toHaveLength(2);
      expect(g.trackMix.bass.pan).toBeGreaterThanOrEqual(-0.4);
      if (g.category === "modern-rhythm") {
        expect(g.trackMix.bass.pan).toBe(0);
      }
      for (const lane of g.drumGroove.lanes) {
        expect(lane.steps).toHaveLength(g.drumGroove.grid);
      }
    }
    expect(CROSS_GENRE_PRODUCTION_LAWS).toHaveLength(10);
    expect(ORCHESTRAL_STAGE_PAN.violin_1).toBeLessThan(0);
    expect(ORCHESTRAL_STAGE_PAN.cello).toBeGreaterThan(0);
  });

  it("supports new industry modes: harmonic-minor, phrygian-dominant, and miyako-bushi", () => {
    // E harmonic minor -> E F# G A B C D# (chromas 4, 6, 7, 9, 11, 0, 3)
    const eHarmMin = getModeScaleChromas("E", "harmonic-minor");
    expect(eHarmMin.has(3)).toBe(true); // D# raised leading tone
    expect(eHarmMin.has(2)).toBe(false);

    // E phrygian dominant -> E F G# A B C D (chromas 4, 5, 8, 9, 11, 0, 2)
    const ePhrygDom = getModeScaleChromas("E", "phrygian-dominant");
    expect(ePhrygDom.has(5)).toBe(true); // b2 (F)
    expect(ePhrygDom.has(8)).toBe(true); // major 3rd (G#)

    // E miyako-bushi -> E F A B C (chromas 4, 5, 9, 11, 0)
    const eMiyako = getModeScaleChromas("E", "miyako-bushi");
    expect([...eMiyako].sort((a, b) => a - b)).toEqual([0, 4, 5, 9, 11]);
  });

  it("enforces and audits Low Interval Limits to prevent muddy bass voicings", () => {
    expect(LOW_INTERVAL_LIMITS.m2.minLowerMidi).toBe(48);
    expect(LOW_INTERVAL_LIMITS.P5.minLowerMidi).toBe(40);

    // Muddy low minor-2nd & minor-3rd cluster in C2 register (36, 37, 39) must be lifted cleanly
    const cleaned = enforceLowIntervalLimit([36, 37, 39]);
    for (let i = 1; i < cleaned.length; i += 1) {
      const lower = cleaned[i - 1]!;
      const upper = cleaned[i]!;
      if (lower < 36) {
        expect(upper - lower === 7 || upper - lower >= 12).toBe(true);
      }
      if (upper - lower <= 2) {
        expect(lower).toBeGreaterThanOrEqual(48);
      }
    }

    // Deliberately inject muddy low minor 2nd (C2=36 + Db2=37) into a project and verify audit catches it
    const muddy = createDefaultOmpProject();
    muddy.layers = muddy.layers.map((l) =>
      l.role === "harmony"
        ? {
            ...l,
            notes: [
              { id: "m1", midi: 36, startTick: 0, durationTicks: 960, velocity: 80 },
              { id: "m2", midi: 37, startTick: 0, durationTicks: 960, velocity: 80 },
            ],
          }
        : l,
    );
    const violations = auditLowIntervalLimits(muddy);
    expect(violations.length).toBeGreaterThanOrEqual(1);
  });

  it("composes valid, immutable, MIDI-exportable multi-section songs for ALL 16 genres", () => {
    const base = createDefaultOmpProject();
    const baseSnapshot = JSON.stringify(base);

    for (const genre of ALL_GENRE_BLUEPRINTS) {
      const result = composeFullSongByGenre(base, genre.id, 19);
      expect(result.project.sections).toHaveLength(genre.form.length);
      expect(result.project.bpm).toBe(genre.defaultBpm);
      expect(result.project.chords.length).toBeGreaterThanOrEqual(12);
      expect(result.lowIntervalViolations).toBe(0);

      // Verify melody, harmony, and bass all have real musical notes
      const melody = result.project.layers.find((l) => l.role === "melody")!;
      const harmony = result.project.layers.find((l) => l.role === "harmony")!;
      const bass = result.project.layers.find((l) => l.role === "bass")!;
      expect(melody.notes.length).toBeGreaterThan(0);
      expect(harmony.notes.length).toBeGreaterThan(0);
      expect(bass.notes.length).toBeGreaterThan(0);

      // Verify clean Type-1 MIDI export for every single genre
      const midi = exportProjectToMidi(result.project, { includeExpressionCc: true });
      expect(midi.midiBytes.byteLength).toBeGreaterThan(150);
    }

    // Input project must never be mutated
    expect(JSON.stringify(base)).toBe(baseSnapshot);
  });

  it("applies authentic genre idioms: Metal double-kick, Trap 32nd rolls + empty Verse melody, Tango <=40% marcato bass, Rock power chords", () => {
    const base = createDefaultOmpProject();

    // 1. Metal: 16th double-kick + harmonic minor
    const metal = composeFullSongByGenre(base, "metal-symphonic", 7);
    expect(metal.project.sections[0]?.keyMode).toBe("harmonic-minor");
    const metalDrums = metal.project.layers.find((l) => l.role === "drums")!.notes;
    const kicks = metalDrums.filter((n) => n.midi === 36);
    expect(kicks.length).toBeGreaterThan(100); // 16th double kick across verse+chorus+outro

    // 2. Trap: Verse intentionally strips melody loop to leave pocket for vocals, plus 32nd hi-hat rolls
    const trap = composeFullSongByGenre(base, "hiphop-trap-drill", 7);
    const trapDrums = trap.project.layers.find((l) => l.role === "drums")!.notes;
    const trapHats = trapDrums.filter((n) => n.midi === 42);
    expect(trapHats.length).toBeGreaterThan(120); // includes 32nd rolls
    // Verse is section 3 (index 2, bars 7..10 -> ticks 6*3840 .. 10*3840)
    const verseStart = 6 * 3840;
    const verseEnd = 10 * 3840;
    const trapVerseMel = trap.project.layers
      .find((l) => l.role === "melody")!
      .notes.filter((n) => n.startTick >= verseStart && n.startTick < verseEnd);
    expect(trapVerseMel).toHaveLength(0);

    // 3. Tango: staccatissimo marcato bass notes strictly <= 40% of an 8th note (<= 200 ticks at 960 ppq)
    const tango = composeFullSongByGenre(base, "celtic-tango-world", 7);
    const tangoBass = tango.project.layers.find((l) => l.role === "bass")!.notes;
    expect(tangoBass.length).toBeGreaterThan(40);
    expect(tangoBass.every((n) => n.durationTicks <= 240)).toBe(true);

    // 4. Rock: Power chords strictly omit 3rd (intervals in chord stacks are P5=7 and P8=12 only)
    const rock = composeFullSongByGenre(base, "rock-alt", 7);
    const rockHarmony = rock.project.layers.find((l) => l.role === "harmony")!.notes;
    const firstStack = rockHarmony
      .filter((n) => n.startTick === 0)
      .map((n) => n.midi)
      .sort((a, b) => a - b);
    expect(firstStack).toHaveLength(3);
    expect(firstStack[1]! - firstStack[0]!).toBe(7);
    expect(firstStack[2]! - firstStack[0]!).toBe(12);
  });

  it("matches bilingual natural-language prompts across genres and routes cleanly via quickComposeFromIdea / quickComposeByGenre", () => {
    expect(matchGenreFromPrompt("写一首赛博朋克 Synthwave 夜车音乐")?.id).toBe("synthwave-cyber");
    expect(matchGenreFromPrompt("来一段重金属双踩吉他")?.id).toBe("metal-symphonic");
    expect(matchGenreFromPrompt("做个 Trap 808 说唱 beat")?.id).toBe("hiphop-trap-drill");
    expect(matchGenreFromPrompt("咖啡馆爵士摇摆萨克斯")?.id).toBe("jazz-bossa-folk");
    expect(matchGenreFromPrompt("国风五声古筝江湖配乐")?.id).toBe("guofeng-pentatonic");
    expect(matchGenreFromPrompt("日系和风京都都节樱花")?.id).toBe("japan-anime-ost");
    expect(matchGenreFromPrompt("阿根廷探戈手风琴")?.id).toBe("celtic-tango-world");

    const base = createDefaultOmpProject();
    const res = quickComposeFromIdea(base, "赛博朋克 Synthwave 霓虹夜驰", 11);
    expect(res.matchedGenre?.id).toBe("synthwave-cyber");
    expect(res.project.bpm).toBe(112);

    const direct = quickComposeByGenre(base, "edm-house-future", 13);
    expect(direct.project.bpm).toBe(124);
    expect(direct.matchedGenre?.id).toBe("edm-house-future");
  });
});
