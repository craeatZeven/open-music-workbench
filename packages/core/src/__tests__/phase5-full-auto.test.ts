import { describe, expect, it } from "vitest";
import {
  ALL_GENRE_MAP,
  MODE_INTERVALS,
  OmpProjectSchema,
  analyzeReferenceMidi,
  analyzeReferenceProject,
  applyLlmMusicDirectorPlan,
  applyVocalMixDucking,
  buildMusicDirectorCliPrompt,
  composeFullSongByGenre,
  composeSongWithLyricsAndHook,
  createDefaultOmpProject,
  exportProjectToMidi,
  generateLyricsForSection,
  getAllSectionTickBounds,
  getModeScaleChromas,
  learnAndComposeOriginalFromReference,
  parseMidiBytesToTracks,
  prepareAutoVocalBundle,
  shapeChorusHookMelody,
  type MusicalMode,
  type NoteEvent,
  type OmpProject,
} from "../index.js";

const melody = (project: OmpProject) => project.layers.find((layer) => layer.role === "melody")!;
const pitches = (notes: NoteEvent[]) => notes.map((note) => note.midi);

function expectChorusHook(notes: NoteEvent[], tonic: string, mode: MusicalMode) {
  expect(notes.length).toBeGreaterThanOrEqual(12);
  const hook = pitches(notes.slice(0, 12));
  expect(hook.slice(4, 8)).toEqual(hook.slice(0, 4));
  expect(hook.slice(8, 11)).toEqual(hook.slice(0, 3));
  const scale = getModeScaleChromas(tonic, mode);
  const ascent = Array.from({ length: 12 }, (_, i) => hook[3]! + i + 1)
    .filter((pitch) => scale.has(pitch % 12));
  expect(hook[11]).toBe(ascent[1]);
  for (const [index, note] of notes.entries()) {
    expect(note.midi).toBeGreaterThanOrEqual(55);
    expect(note.midi).toBeLessThanOrEqual(84);
    if (index > 0) {
      const previous = notes[index - 1]!;
      expect(note.startTick).toBeGreaterThan(previous.startTick);
      expect(note.startTick).toBeGreaterThanOrEqual(previous.startTick + previous.durationTicks);
    }
  }
}

function vlq(delta: number): number[] {
  const bytes = [delta & 127];
  while ((delta >>= 7) > 0) bytes.unshift((delta & 127) | 128);
  return bytes;
}

function typeZeroMidi(events: number[][], division = [1, 224]): Uint8Array {
  const track = [...events.flat(), 0, 0xff, 0x2f, 0];
  return Uint8Array.from([
    0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, ...division,
    0x4d, 0x54, 0x72, 0x6b, 0, 0, track.length >> 8, track.length & 255, ...track,
  ]);
}

function assertSingingExports(bundle: { ustxText: string; dsJson: string }, noteCount: number) {
  expect(bundle.ustxText).toContain('ustx_version: "0.2"');
  expect(bundle.ustxText).toContain("resolution: 480");
  expect(bundle.ustxText.match(/^\s+tone:/gm)).toHaveLength(noteCount);
  expect(bundle.ustxText).not.toMatch(/^\s+lyric: -\s*$/m);
  const [segment] = JSON.parse(bundle.dsJson);
  const notes = segment.note_seq.split(" ");
  expect(notes.filter((note: string) => note !== "rest")).toHaveLength(noteCount);
  expect(segment.note_dur.split(" ")).toHaveLength(notes.length);
  expect(segment.note_slur.split(" ")).toHaveLength(notes.length);
  expect(segment.ph_seq).toContain("SP");
}

describe("Phase 5 automatic songwriting", () => {
  it("fits all note counts with themed Hanzi or English syllables without splitting phrases", () => {
    for (const count of [0, 1, 2, 4, 7, 13, 65]) {
      const chinese = generateLyricsForSection("江湖剑客", "guofeng-pentatonic", "Chorus", count, 42);
      const english = generateLyricsForSection("neon cyber city", "synthwave-cyber", "Verse", count, 42);
      expect(chinese).toHaveLength(count);
      expect(english).toHaveLength(count);
      expect(chinese.every((syllable) => /^(?:\p{Script=Han}|-)$/u.test(syllable))).toBe(true);
      expect(english.every((syllable) => /^(?:[a-z]+|-)$/i.test(syllable))).toBe(true);
    }
    expect(generateLyricsForSection("夜雨", "pop-modern", "Intro", 4).join("")).toMatch(/雨|窗/);
  });

  it("fits a triple four-note statement into the supplied phrase while preserving IDs", () => {
    const sparse = pitches(melody(createDefaultOmpProject()).notes.slice(0, 4)).map((_, i) => ({
      id: "motif-" + i,
      midi: [54, 81, 87, 100][i]!,
      startTick: 100 + i * 240,
      durationTicks: 300,
      velocity: 90,
    }));
    const original = structuredClone(sparse);
    const shaped = shapeChorusHookMelody([...sparse].reverse(), "C", "major", 7);
    expectChorusHook(shaped, "C", "major");
    expect(shaped.map((note) => note.id)).toEqual(expect.arrayContaining(sparse.map((note) => note.id)));
    expect(new Set(shaped.map((note) => note.id)).size).toBe(12);
    expect(shaped.at(-1)!.startTick + shaped.at(-1)!.durationTicks).toBeLessThanOrEqual(1120);
    expect(sparse).toEqual(original);
  });

  it("composes an immutable schema-valid song with timed hooks, UUID-bound lyrics and vocal exports", () => {
    const base = createDefaultOmpProject();
    const snapshot = structuredClone(base);
    const song = composeSongWithLyricsAndHook(base, "夜雨里的霓虹，赛博朋克 Synthwave", 28);
    expect(song.genre.id).toBe("synthwave-cyber");
    expect(OmpProjectSchema.safeParse(song.project).success).toBe(true);
    expect(base).toEqual(snapshot);
    const lead = melody(song.project);
    expect(lead.instrumentId).toBe("synth:vocal-formant");
    expect(song.boundSyllableCount).toBe(lead.notes.length);
    expect(lead.notes.every((note) => !!note.lyric && !!note.phoneme)).toBe(true);
    const bounds = getAllSectionTickBounds(song.project);
    for (const plan of song.lyricsBySection) {
      const section = bounds.find((item) => item.section.id === plan.sectionId)!;
      const sectionNotes = lead.notes.filter((note) => note.startTick >= section.startTick && note.startTick < section.endTick);
      expect(sectionNotes.map((note) => note.lyric)).toEqual(plan.syllables);
    }
    const raw = composeFullSongByGenre(base, song.genre.id, 28).project;
    expect(lead.notes.map((note) => note.id)).toEqual(expect.arrayContaining(melody(raw).notes.map((note) => note.id)));
    for (const { section, startTick, endTick, barTicks } of bounds.filter(({ section }) => section.kind === "Chorus")) {
      const notes = lead.notes.filter((note) => note.startTick >= startTick && note.startTick < endTick);
      expectChorusHook(notes, section.keyTonic, section.keyMode);
      expect(notes[11]!.startTick + notes[11]!.durationTicks).toBeLessThanOrEqual(startTick + 2 * barTicks);
    }
    assertSingingExports(song, lead.notes.length);

    const instrumentalGuide = composeSongWithLyricsAndHook(base, "远方的故事", 28, { enableVocalGuide: false });
    const pop = ALL_GENRE_MAP["pop-modern"].trackMix;
    expect(instrumentalGuide.genre.id).toBe("pop-modern");
    expect(melody(instrumentalGuide.project).instrumentId).toBe(pop.melody.instrumentId);
    expect(instrumentalGuide.project.layers.find((layer) => layer.role === "harmony")?.gain).toBe(pop.harmony.gain);
    assertSingingExports(instrumentalGuide, melody(instrumentalGuide.project).notes.length);
  });
});

describe("Phase 5 MIDI reference analysis and original composition", () => {
  const base = createDefaultOmpProject();
  const reference = composeFullSongByGenre(base, "rnb-neosoul-funk", 11, {
    tonic: "D",
    mode: "dorian",
    bpm: 93.5,
    form: [
      { kind: "Intro", name: "前奏", bars: 2, energy: 0.2, activeRoles: ["harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "floating", density: "sparse", timeSignature: [6, 8] },
      { kind: "Chorus", name: "高潮", bars: 4, energy: 0.95, activeRoles: ["drums", "bass", "harmony", "melody"], progressionVariant: "climax", melodyLiftSemitones: 0, contour: "arch", density: "flowing", timeSignature: [6, 8] },
      { kind: "Outro", name: "尾奏", bars: 2, energy: 0.3, activeRoles: ["harmony", "melody"], progressionVariant: "main", melodyLiftSemitones: 0, contour: "descending", density: "sparse", timeSignature: [3, 4] },
    ],
  }).project;

  it("reads real exported Type-1 tracks and extracts tempo, meter, harmony, groove and energy", () => {
    const { midiBytes } = exportProjectToMidi(reference, { includeExpressionCc: true });
    const parsed = parseMidiBytesToTracks(midiBytes);
    expect(parsed.format).toBe(1);
    expect(parsed.ppq).toBe(reference.ppq);
    expect(parsed.tracks).toHaveLength(reference.layers.length + 1);
    expect(parsed.tracks[0]?.name).toContain("Conductor");
    expect(parsed.tempoEvents[0]?.bpm).toBeCloseTo(93.5, 2);
    expect(parsed.timeSignatureEvents.map(({ numerator, denominator }) => [numerator, denominator]))
      .toEqual([[6, 8], [6, 8], [3, 4]]);
    expect(parsed.tracks.flatMap((track) => track.notes).some((note) => note.channel === 10 && note.midi === 36)).toBe(true);

    const report = analyzeReferenceMidi(midiBytes, "round-trip.mid");
    expect(report.fileName).toBe("round-trip.mid");
    expect(report.bpm).toBe(93.5);
    expect(report.timeSignature).toEqual([6, 8]);
    expect([report.estimatedTonic, report.estimatedMode]).toEqual(["D", "dorian"]);
    expect(report.chords.map((chord) => chord.symbol)).toEqual(reference.chords.map((chord) => chord.symbol));
    expect(report.chords.every((chord) => chord.romanNumeral !== "—")).toBe(true);
    expect(report.totalBars).toBe(8);
    expect(report.sections.map((section) => section.barCount)).toEqual([4, 4]);
    for (const lane of ["kick", "snare", "hat"] as const) {
      expect(report.drumFingerprint[lane]).toHaveLength(16);
      expect(Math.max(...report.drumFingerprint[lane])).toBeGreaterThan(0);
      expect(report.drumFingerprint[lane].every((velocity) => velocity >= 0 && velocity <= 1)).toBe(true);
    }
    expect(report.drumFingerprint.swing).toBeGreaterThan(0);
    expect(report.structure[1]!.energy).toBeGreaterThan(report.structure[0]!.energy);
    expect(report.structure[1]!.density).toBeGreaterThan(report.structure[0]!.density);
    expect(report.insights.length).toBeGreaterThan(3);
  });

  it("handles Type-0 running status, VLQ, drum channel detection and chord inference without metadata", () => {
    const bytes = typeZeroMidi([
      [0, 0xff, 0x03, 4, 0x54, 0x65, 0x73, 0x74],
      [0, 0xf0, 2, 1, 0xf7],
      [0, 0x90, 60, 100], [0, 64, 80], [0, 67, 83],
      [0, 0x99, 36, 100], [...vlq(90), 36, 0],
      [...vlq(390), 0x90, 60, 0], [0, 64, 0], [0, 67, 0],
      [0, 0x80, 61, 0],
    ]);
    const parsed = parseMidiBytesToTracks(bytes);
    expect(parsed.format).toBe(0);
    expect(parsed.tracks[0]?.name).toBe("Test");
    expect(parsed.tracks[0]?.notes.map(({ midi, durationTicks }) => [midi, durationTicks]))
      .toEqual([[36, 90], [60, 480], [64, 480], [67, 480]]);
    const report = analyzeReferenceMidi(bytes);
    expect(report.bpm).toBe(120);
    expect(report.chords[0]).toEqual({ bar: 1, symbol: "CM", romanNumeral: "I" });
    expect(report.drumFingerprint.kick[0]).toBeCloseTo(100 / 127);
    expect(() => parseMidiBytesToTracks(Uint8Array.of(17, 4, 0xff))).toThrow(/MThd/);
    expect(() => parseMidiBytesToTracks(typeZeroMidi([[0, 64, 100]]))).toThrow(/Running Status/);
  });

  it("estimates all eleven scale profiles from MIDI notes without key metadata", () => {
    for (const [mode, intervals] of Object.entries(MODE_INTERVALS)) {
      const events = [[0, 0x91, 36, 115]];
      for (const interval of intervals) {
        events.push([0, 0x90, 60 + interval, 100], [...vlq(240), 60 + interval, 0]);
      }
      events.push([0, 0x90, 72, 115], [...vlq(480), 72, 0], [0, 0x81, 36, 0]);
      const report = analyzeReferenceMidi(typeZeroMidi(events));
      expect([report.estimatedTonic, report.estimatedMode], mode).toEqual(["C", mode]);
    }
  });

  it("converts SMPTE ticks to musical time before estimating the structure", () => {
    const bytes = typeZeroMidi([
      [0, 0x90, 60, 100], [...vlq(1000), 60, 0],
    ], [231, 40]); // 25 frames/sec and 40 ticks/frame
    const parsed = parseMidiBytesToTracks(bytes);
    expect(parsed.timeDivision).toEqual({ kind: "smpte", framesPerSecond: 25, ticksPerFrame: 40 });
    expect(parsed.ppq).toBeNull();
    expect(analyzeReferenceMidi(bytes).totalBars).toBe(1);
  });

  it("inherits reference structure and mixed meters while independently generating the main melody", () => {
    const input = structuredClone(base);
    const report = analyzeReferenceProject(reference);
    expect(report.closestGenreId).toBe("rnb-neosoul-funk");
    const original = learnAndComposeOriginalFromReference(base, report, 11, { title: "独立创作" });
    expect(base).toEqual(input);
    expect(OmpProjectSchema.safeParse(original.project).success).toBe(true);
    expect(original.project.title).toBe("独立创作");
    expect(original.project.bpm).toBe(reference.bpm);
    expect(original.project.sections.map(({ barCount, timeSignature, kind, keyTonic, keyMode }) =>
      [barCount, timeSignature, kind, keyTonic, keyMode])).toEqual(
      reference.sections.map(({ barCount, timeSignature, kind, keyTonic, keyMode }) =>
        [barCount, timeSignature, kind, keyTonic, keyMode]),
    );
    expect(pitches(melody(original.project).notes).length).toBeGreaterThan(0);
    expect(pitches(melody(original.project).notes)).not.toEqual(pitches(melody(reference).notes));
    expect(original.project.description).toContain("100% 原创");
    expect(original.originalityNote).toContain("独立种子");
    expect(learnAndComposeOriginalFromReference(base, report, 11, { title: "独立创作" })).toEqual(original);
  });
});

describe("Phase 5 vocal guide and music director lyrics", () => {
  it("preserves manual vocal bindings, fills gaps and ducks active harmony without changing the input", () => {
    const base = createDefaultOmpProject();
    const input = OmpProjectSchema.parse({
      ...base,
      layers: [
        ...base.layers.map((layer) => layer.role === "melody" ? {
          ...layer,
          instrumentId: "gm:flute",
          pan: -0.5,
          notes: layer.notes.slice(0, 5).map((note, i) => ({
            ...note,
            lyric: i === 0 ? "光" : i === 4 ? "静" : undefined,
            phoneme: i === 0 ? "custom" : undefined,
          })),
        } : layer.role === "harmony" ? { ...layer, gain: 0.75, eq: { midDb: -5 } } : layer),
        { id: "muted-harmony", role: "harmony", name: "Muted harmony", midiChannel: 8, muted: true, notes: [], gain: 0.8 },
        { id: "bright-harmony", role: "harmony", name: "Bright harmony", midiChannel: 9, muted: false, notes: [] },
      ],
    });
    const snapshot = structuredClone(input);
    const ducked = applyVocalMixDucking(input);
    expect(input).toEqual(snapshot);
    expect(melody(ducked)).toMatchObject({ gain: 1.02, pan: 0, reverbSend: 0.22, eq: { hpfHz: 95, lowDb: -1, midDb: 2, highDb: 1.5 } });
    expect(ducked.layers.find(({ id }) => id === "layer-harmony")).toMatchObject({ gain: 0.75 * 0.88, eq: { midDb: -5 } });
    expect(ducked.layers.find(({ id }) => id === "bright-harmony")).toMatchObject({ gain: 0.88, eq: { midDb: -2.5 } });
    expect(ducked.layers.find(({ id }) => id === "muted-harmony")).toBe(input.layers.find(({ id }) => id === "muted-harmony"));

    const bundle = prepareAutoVocalBundle(input, { defaultLyrics: "月 -" });
    const lead = melody(bundle.project);
    expect(input).toEqual(snapshot);
    expect(lead.instrumentId).toBe("synth:vocal-formant");
    expect(bundle.vocalLayerId).toBe(lead.id);
    expect(lead.notes.map((note) => note.id)).toEqual(melody(input).notes.map((note) => note.id));
    expect(lead.notes.map((note) => [note.lyric, note.phoneme])).toEqual([
      ["光", "custom"], ["月", "y ue"], ["-", "-"], ["la", "l a"], ["静", "j ing"],
    ]);
    expect(bundle.boundCount).toBe(5);
    expect(bundle.ustxText).toContain('lyric: "-"');
    assertSingingExports(bundle, 5);
    expect(melody(prepareAutoVocalBundle(input, { useFormantGuide: false }).project).instrumentId).toBe("gm:flute");
  });

  it.each(["compose-sections", "update-active-section", "append-section"] as const)(
    "binds section lyrics after %s generates its melody",
    (operation) => {
      const base = createDefaultOmpProject();
      const activeId = base.sections[0]!.id;
      expect(buildMusicDirectorCliPrompt(base, activeId, "为这段旋律写歌词")).toContain("lyrics");
      const result = applyLlmMusicDirectorPlan(base, activeId, {
        operation,
        reply: "配好了歌词",
        appliedSummary: "写入歌词",
        sections: [{
          name: "月光",
          ...(operation !== "append-section" ? { melodyNotes: [{ step: 0, pitch: "C5" }, { step: 2, pitch: "E5" }] } : {}),
          lyrics: "月 光",
        }],
      });
      const bounds = getAllSectionTickBounds(result.project).find(({ section }) => section.id === result.focusSectionId)!;
      const [first, second] = melody(result.project).notes
        .filter((note) => note.startTick >= bounds.startTick && note.startTick < bounds.endTick);
      expect(first).toMatchObject({ lyric: "月", phoneme: "y ue" });
      expect(second).toMatchObject({ lyric: "光", phoneme: "g uang" });
    },
  );
});
