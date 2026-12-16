import { describe, expect, it } from "vitest";
import {
  OmpProjectSchema,
  analyzeProjectTheory,
  createDefaultOmpProject,
  exportProjectToMusicXml,
  generateOrchestralExpressionForLayer,
  generateReaperRppFromProject,
  parseReaperBridgeStateToProject,
  reharmonizeSectionForMelody,
  type OmpProject,
  type ReaperBridgeNote,
  type ReaperBridgeProjectSnapshot,
} from "../index.js";

function scoreProject(): OmpProject {
  const demo = createDefaultOmpProject({ bpm: 127.5, title: `唱<>&"'`, artist: "Artist & Co." });
  return OmpProjectSchema.parse({
    ...demo,
    sections: [
      { ...demo.sections[0], name: 'Intro "A"\r\n>\nTEMPO 300 4 4', barCount: 1, keyTonic: "D", timeSignature: [3, 4] },
      { ...demo.sections[1], startBar: 2, barCount: 2, keyTonic: "Db", timeSignature: [5, 8] },
    ],
    layers: [
      {
        id: "lead",
        role: "melody",
        name: `人声 "演唱" & O'Neil \`Guide\`\r\n>\n<TRACK injected`,
        midiChannel: 5,
        muted: true,
        solo: true,
        gain: 0.75,
        pan: -0.25,
        notes: [
          { id: "chinese", midi: 61, startTick: 2400, durationTicks: 720, velocity: 99, lyric: "唱" },
          { id: "japanese", midi: 64, startTick: 3120, durationTicks: 510, velocity: 85, lyric: "かな" },
          { id: "english", midi: 67, startTick: 3630, durationTicks: 480, velocity: 80, lyric: `sing<>&"'` },
          { id: "extension", midi: 69, startTick: 4110, durationTicks: 120, velocity: 72, lyric: "-" },
        ],
      },
      {
        id: "kit",
        role: "drums",
        name: "Kit",
        midiChannel: 10,
        muted: false,
        notes: [{ id: "kick", midi: 36, startTick: 0, durationTicks: 120, velocity: 108 }],
      },
      { id: "spare", role: "harmony", name: "Spare", midiChannel: 3, muted: false, notes: [] },
    ],
  });
}

function readRppMidi(source: string) {
  let tick = 0;
  return [...source.matchAll(/^\s*E (\d+) ([\da-f]{2}) ([\da-f]{2}) ([\da-f]{2})$/gm)]
    .map(([, delta, status, data1, data2]) => {
      tick += Number(delta);
      return { tick, status: Number.parseInt(status!, 16), data1: Number.parseInt(data1!, 16), data2: Number.parseInt(data2!, 16) };
    });
}

function expectMeasureLengths(musicXml: string, lengths: number[]) {
  const measures = [...musicXml.matchAll(/<measure number="\d+">([\s\S]*?)<\/measure>/g)];
  expect(measures).toHaveLength(lengths.length);
  for (const [index, [, measure]] of measures.entries()) {
    let cursor = 0;
    for (const [, element, duration] of measure!.matchAll(/<(note|backup)>[^\n]*?<duration>(\d+)<\/duration>/g)) {
      if (element === "backup") {
        expect(cursor).toBe(lengths[index]);
        expect(Number(duration)).toBe(lengths[index]);
        cursor -= Number(duration);
      } else {
        expect(Number(duration)).toBeGreaterThan(0);
        cursor += Number(duration);
      }
    }
    expect(cursor).toBe(lengths[index]);
  }
}

describe("Phase 6 core DAW interoperability", () => {
  it("writes deterministic Reaper mixer settings, time signatures, safe markers and delta MIDI", () => {
    const project = scoreProject();
    const options = { includeExpressionCc: true };
    const bundle = generateReaperRppFromProject(project, options);
    expect(generateReaperRppFromProject(project, options)).toEqual(bundle);
    expect(bundle).toMatchObject({ trackCount: 3, noteCount: 5, markerCount: 4 });
    const { rppText } = bundle;
    expect(rppText).toMatch(/^<REAPER_PROJECT 0\.1 "7\.0"/);
    expect(rppText).toMatch(/^  TEMPO 127\.5 3 4$/m);
    expect(rppText).toMatch(/^    PT [\d.]+ 127\.5 1 524293 0 1 0$/m);
    expect(rppText.match(/^  MARKER \d+ /gm)).toHaveLength(4);
    expect(rppText).toContain(`'Intro "A" > TEMPO 300 4 4 [Start]' 0`);
    expect(rppText).toContain('"Chorus [End]" 0');
    expect(rppText.match(/^  <TRACK \{/gm)).toHaveLength(3);
    expect(rppText).toContain("    VOLPAN 0.75 -0.25 -1 -1 1");
    expect(rppText).toContain("    MUTESOLO 1 2 0");
    expect(rppText).toContain("NAME `人声 \"演唱\" & O'Neil ˋGuideˋ > <TRACK injected`");
    expect(rppText).not.toMatch(/^\s*(?:<TRACK injected|TEMPO 300 4 4)$/m);

    const sources = [...rppText.matchAll(/<SOURCE MIDI\n([\s\S]*?)\n      >/g)];
    expect(sources).toHaveLength(2);
    for (const [, source] of sources) {
      expect(source).toMatch(/^        HASDATA 1 960 QN/m);
      const eventLines = source!.match(/^        E .*$/gm)!;
      expect(readRppMidi(source!)).toHaveLength(eventLines.length);
      expect(eventLines.at(-1)).toMatch(/E \d+ b0 7b 00$/);
    }
    const lead = project.layers[0]!;
    const midi = readRppMidi(sources[0]![1]!);
    expect(midi.filter(({ status }) => status === 0x94)).toEqual(lead.notes.map((note) => ({
      tick: note.startTick, status: 0x94, data1: note.midi, data2: note.velocity,
    })));
    expect(midi.filter(({ status }) => status === 0x84)).toEqual(lead.notes.map((note) => ({
      tick: note.startTick + note.durationTicks, status: 0x84, data1: note.midi, data2: 0,
    })));
    expect(midi.filter(({ tick, status }) => tick === 3120 && status < 0xa0).map(({ status }) => status)).toEqual([0x84, 0x94]);
    expect(midi.filter(({ status }) => status === 0xb4)).toEqual(
      generateOrchestralExpressionForLayer(lead, project.ppq).ccEvents.map(({ tick, controller, value }) => ({
        tick, status: 0xb4, data1: controller, data2: value,
      })),
    );
    expect(readRppMidi(sources[1]![1]!).map(({ status }) => status)).toEqual([0x99, 0x89, 0xb0]);
    expect(generateReaperRppFromProject(project).rppText).not.toMatch(/ E \d+ b4 (01|0b) /);
  });

  it("reconstructs paired markers and regions while preserving hand-edited melody and input objects", () => {
    const base = createDefaultOmpProject({ title: "Base metadata", artist: "Original artist" });
    const edited = [
      { id: "edit-1", midi: 73, startTick: 71, durationTicks: 1157, velocity: 87, lyric: "手改" },
      { id: "edit-2", midi: 68, startTick: 2453, durationTicks: 377, velocity: 103, lyric: "かな" },
      { id: "edit-3", midi: 71, startTick: 6111, durationTicks: 200, velocity: 76, lyric: "here" },
    ];
    const snapshot = {
      bpm: 120,
      timeSignature: [6, 8],
      tracks: [
        { id: "edited-lead", name: "Drum Lead", role: "melody", midiChannel: 10, notes: edited },
        { name: "Track 2", midiChannel: 10, notes: [{ midi: 36, startTick: 0, durationTicks: 60, velocity: 109 }] },
        { name: "Cello arco", notes: [] },
      ],
      markers: [
        { id: 7, name: "Verse [Start]", tick: 0 },
        { id: 8, name: "Verse [End]", tick: 5760 },
        { id: 9, name: "Chorus", positionSec: 3, endSec: 4.5 },
      ],
    } satisfies ReaperBridgeProjectSnapshot;
    const before = structuredClone({ snapshot, base });
    const project = parseReaperBridgeStateToProject(snapshot, base);
    expect(OmpProjectSchema.parse(project)).toEqual(project);
    expect({ snapshot, base }).toEqual(before);
    expect(project.title).toBe("Base metadata");
    expect(project.artist).toBe("Original artist");
    expect(project.sections.map(({ name, kind, startBar, barCount, timeSignature }) => ({
      name, kind, startBar, barCount, timeSignature,
    }))).toEqual([
      { name: "Verse", kind: "Verse", startBar: 1, barCount: 2, timeSignature: [6, 8] },
      { name: "Chorus", kind: "Chorus", startBar: 3, barCount: 1, timeSignature: [6, 8] },
    ]);
    expect(project.layers.map(({ role }) => role)).toEqual(["melody", "drums", "bass", "harmony"]);
    expect(project.layers[0]?.notes).toEqual(edited);
    expect(project.layers[3]?.notes).toEqual([]);
    expect(analyzeProjectTheory(project).melodyNotes).toHaveLength(3);
    const reharmonized = reharmonizeSectionForMelody(project, project.sections[0]!.id, "bright-pop");
    expect(reharmonized.preservedMelodyCount).toBe(2);
    expect(reharmonized.project.layers[0]?.notes).toEqual(edited);
  });

  it("infers a key and bar chords with no markers and splits the project into four-bar sections", () => {
    const barTicks = 3840;
    const notes: ReaperBridgeNote[] = Array.from({ length: 9 }, (_, bar) =>
      [53, 57, 60].map((midi) => ({ midi, startTick: bar * barTicks, durationTicks: barTicks, velocity: 100 })),
    ).flat();
    const project = parseReaperBridgeStateToProject({
      tracks: [
        { name: "Piano", notes },
        {
          name: "主旋律",
          notes: Array.from({ length: 9 }, (_, bar) => [65, 67, 69, 70, 72, 74, 76, 77].map((midi, index) => ({
            midi, startTick: bar * barTicks + index * 480, durationTicks: 480, velocity: 96,
          }))).flat(),
        },
      ],
    });
    expect(project.sections.map(({ startBar, barCount, keyTonic, keyMode }) => [startBar, barCount, keyTonic, keyMode]))
      .toEqual([[1, 4, "F", "major"], [5, 4, "F", "major"], [9, 1, "F", "major"]]);
    expect(project.chords).toHaveLength(9);
    for (const [bar, chord] of project.chords.entries()) {
      expect(chord).toMatchObject({ symbol: expect.stringMatching(/^FM?$/), startTick: bar * barTicks, durationTicks: barTicks });
    }
  });

  it("exports valid MusicXML structure, tied pitches, safe lyrics and exact measure lengths", () => {
    const project = scoreProject();
    const result = exportProjectToMusicXml(project);
    const { musicXml } = result;
    expect(result).toMatchObject({ layerId: "lead", noteCount: 4, lyricCount: 4, measureCount: 3 });
    expect(musicXml).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>\n<score-partwise version="4\.0">/);
    expect(musicXml).toContain('<part id="P1">');
    expect(musicXml).toContain("<divisions>960</divisions><key><fifths>2</fifths>");
    expect(musicXml).toContain("<key><fifths>-5</fifths>");
    expect(musicXml).toContain("<time><beats>3</beats><beat-type>4</beat-type></time>");
    expect(musicXml).toContain("<time><beats>5</beats><beat-type>8</beat-type></time>");
    expect(musicXml).toContain('<sound tempo="127.5"/>');
    expect(musicXml).toContain('<rest measure="yes"/><duration>2400</duration>');
    expect(musicXml).toContain('<pitch><step>C</step><alter>1</alter><octave>4</octave></pitch><duration>480</duration><tie type="start"/>');
    expect(musicXml).toContain('<pitch><step>C</step><alter>1</alter><octave>4</octave></pitch><duration>240</duration><tie type="stop"/>');
    expect(musicXml.match(/<text>唱<\/text>/g)).toHaveLength(1);
    expect(musicXml).toContain('<lyric number="1"><syllabic>single</syllabic><text>かな</text></lyric>');
    expect(musicXml).toContain('<lyric number="1"><syllabic>single</syllabic><text>sing&lt;&gt;&amp;&quot;&apos;</text></lyric>');
    expect(musicXml).toContain('<lyric number="1"><extend/></lyric>');
    expect(musicXml).toContain("<work-title>唱&lt;&gt;&amp;&quot;&apos;</work-title>");
    expect(musicXml).toContain("<part-name>人声 &quot;演唱&quot; &amp; O&apos;Neil `Guide`&#13;\n&gt;\n&lt;TRACK injected</part-name>");
    expect(musicXml).not.toContain("<TRACK injected");
    expect(musicXml.trimEnd().endsWith("</score-partwise>")).toBe(true);
    expectMeasureLengths(musicXml, [2880, 2400, 2400]);
    expect(exportProjectToMusicXml(project, { layerId: "kit" })).toMatchObject({ layerId: "kit", noteCount: 1, lyricCount: 0 });
  });

  it("retains simultaneous notes and final-bar overflow in MusicXML", () => {
    const project = scoreProject();
    project.layers[0]!.notes.push({ id: "overlap", midi: 0, startTick: 2750, durationTicks: 5500, velocity: 80 });
    const result = exportProjectToMusicXml(project);
    expect(result).toMatchObject({ measureCount: 4, noteCount: 5 });
    expect(result.musicXml).toContain('<octave-shift type="up" size="8"/>');
    expect(result.musicXml).toContain("<voice>2</voice>");
    expect(result.musicXml).toContain("<backup><duration>2880</duration></backup>");
    expectMeasureLengths(result.musicXml, [2880, 2400, 2400, 2400]);
  });

  it("ignores utility fx-bus tracks and sanitizes unexpected role/channel fields from REAPER snapshots", () => {
    const project = parseReaperBridgeStateToProject({
      bpm: 116,
      tracks: [
        { id: "m1", name: "Lead", role: "melody", midiChannel: 1, notes: [{ midi: 64, startTick: 0, durationTicks: 960, velocity: 90 }] },
        { id: "bus-1", name: "OMP Reverb", role: "fx-bus" as unknown as "harmony", notes: [] },
        { id: "bad-role", name: "Custom Bass", role: "weird-ext" as unknown as "bass", midiChannel: 99, notes: [{ midi: 40, startTick: 0, durationTicks: 960, velocity: 85 }] },
      ],
    });
    expect(project.layers.some((l) => l.id === "bus-1")).toBe(false);
    const customBass = project.layers.find((l) => l.id === "bad-role");
    expect(customBass).toMatchObject({ role: "bass", midiChannel: 2 });
  });
});
