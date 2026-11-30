import { describe, expect, it } from "vitest";
import {
  analyzeMelodyNote,
  analyzeProjectTheory,
  createDefaultOmpProject,
  evaluateBomAndBadges,
  exportProjectToMidi,
  generateCreditsMarkdown,
  type AssetsLock,
  type SectionSpec,
} from "../index.js";

const C_MAJOR_SECTION: SectionSpec = {
  id: "sec-test",
  name: "Verse",
  kind: "Verse",
  startBar: 1,
  barCount: 4,
  keyTonic: "C",
  keyMode: "major",
  timeSignature: [4, 4],
};

describe("Liberal Music Theory Deterministic Engine (Golden Fixtures)", () => {
  it("identifies diatonic functions, secondary dominants (V7/ii), and modal interchange (ivm6)", () => {
    const project = createDefaultOmpProject();
    const analysis = analyzeProjectTheory(project);

    expect(analysis.chords).toHaveLength(8);
    expect(analysis.chords[0]?.functionKind).toBe("Subdominant"); // Fmaj7
    expect(analysis.chords[1]?.functionKind).toBe("Dominant"); // G7
    expect(analysis.chords[2]?.functionKind).toBe("Tonic"); // Em7
    expect(analysis.chords[3]?.functionKind).toBe("SecondaryDominant"); // A7 -> V7/ii
    expect(analysis.chords[3]?.romanNumeral).toBe("V7/ii");
    expect(analysis.chords[5]?.functionKind).toBe("ModalInterchange"); // Fm6 -> ivm6
    expect(analysis.summaryStats.secondaryDominantCount).toBe(1);
    expect(analysis.summaryStats.modalInterchangeCount).toBe(1);
  });

  it("classifies melody notes on dual axes (key degree + chord role + 3-tier gravitation)", () => {
    const cmaj7 = { id: "c1", symbol: "Cmaj7", startTick: 0, durationTicks: 3840 };

    // 1. E5 (MIDI 76) over Cmaj7 -> stable chord-tone (3rd)
    const e5 = analyzeMelodyNote(
      { id: "n1", midi: 76, startTick: 0, durationTicks: 960, velocity: 90 },
      C_MAJOR_SECTION,
      cmaj7,
    );
    expect(e5.keyScaleDegree).toBe("3");
    expect(e5.chordIntervalDegree).toBe("3");
    expect(e5.chordRole).toBe("chord-tone");
    expect(e5.gravitation).toBe("stable");

    // 2. D5 (MIDI 74) over Cmaj7 -> available-tension (9th)
    const d5 = analyzeMelodyNote(
      { id: "n2", midi: 74, startTick: 0, durationTicks: 960, velocity: 90 },
      C_MAJOR_SECTION,
      cmaj7,
    );
    expect(d5.keyScaleDegree).toBe("2");
    expect(d5.chordRole).toBe("available-tension");
    expect(d5.gravitation).toBe("tension-color");

    // 3. F5 (MIDI 77) over Cmaj7 -> avoid-note (clashes half-step above E)
    const f5 = analyzeMelodyNote(
      { id: "n3", midi: 77, startTick: 0, durationTicks: 960, velocity: 90 },
      C_MAJOR_SECTION,
      cmaj7,
    );
    expect(f5.keyScaleDegree).toBe("4");
    expect(f5.chordRole).toBe("avoid-note");
    expect(f5.gravitation).toBe("strong-pull");
    expect(f5.resolutionHint).toContain("E5");

    // 4. C#5 (MIDI 73) over A7 in C major -> secondary dominant leading tone with upward pull to D5
    const a7 = { id: "c2", symbol: "A7", startTick: 0, durationTicks: 3840 };
    const cs5 = analyzeMelodyNote(
      { id: "n4", midi: 73, startTick: 0, durationTicks: 960, velocity: 95 },
      C_MAJOR_SECTION,
      a7,
    );
    expect(cs5.chordRole).toBe("chord-tone");
    expect(cs5.gravitation).toBe("strong-pull");
    expect(cs5.resolutionHint).toContain("D5");
  });
});

describe("Type-1 Standard MIDI Exporter (PPQ 960)", () => {
  it("exports valid MThd Format 1 with 5 tracks, markers, lyrics, and UUID map", () => {
    const project = createDefaultOmpProject();
    const { midiBytes, noteUuidMap } = exportProjectToMidi(project);

    const magic = new TextDecoder().decode(midiBytes.slice(0, 4));
    expect(magic).toBe("MThd");
    // Format = 1
    expect((midiBytes[8]! << 8) | midiBytes[9]!).toBe(1);
    // Tracks = 1 conductor + 4 layers = 5
    expect((midiBytes[10]! << 8) | midiBytes[11]!).toBe(5);
    // PPQ = 960
    expect((midiBytes[12]! << 8) | midiBytes[13]!).toBe(960);
    expect(noteUuidMap.length).toBe(13);
    expect(noteUuidMap[0]?.noteId).toBe("n-01");
    expect(noteUuidMap[0]?.lyric).toBe("晨");
  });
});

describe("SPDX BOM Taint Propagation & Dual-Tier Badges", () => {
  const project = createDefaultOmpProject();

  it("awards 100% Reproducible + ShareAlike tag when Ardour + open plugins + CC-BY-SA drumkit are compliant", () => {
    const lock: AssetsLock = {
      $schema: "https://open-music-workbench.org/schemas/assets.lock.v0.1.schema.json",
      lockVersion: "0.1.0",
      chosenProjectLicenses: {
        master: "CC-BY-SA-4.0",
        composition: "CC0-1.0",
        defaultStem: "CC-BY-SA-4.0",
      },
      dawEngine: {
        name: "Ardour",
        version: "8.6",
        isOpenSourceDaw: true,
        sessionPath: "daw/ardour-session/demo.ardour",
      },
      assets: [
        {
          id: "asset-drum",
          relativePath: "assets/samples/salamander-snare.wav",
          title: "Salamander Drumkit Snare",
          author: "Alexander Holm",
          sourceUrl: "https://github.com/sfzinstruments/SalamanderDrumkit",
          spdx: "CC-BY-SA-3.0",
          category: "Copyleft-SA",
          fileSha256: "0123456789abcdef0123456789abcdef",
          modified: true,
          modificationNote: "EQ & envelope trim",
          licenseSnapshotAt: "2026-11-30T00:00:00Z",
        },
      ],
      plugins: [
        {
          id: "plug-sfizz",
          name: "Sfizz",
          format: "LV2",
          pluginKind: "open-sampler",
          spdx: "BSD-2-Clause",
          isOpenSource: true,
        },
      ],
      stems: [
        {
          id: "stem-drums",
          fileName: "01-drums.wav",
          layerRole: "drums",
          sourceAssetIds: ["asset-drum"],
          sourcePluginIds: ["plug-sfizz"],
          publishAsOpenStem: true,
          chosenLicense: "CC-BY-SA-4.0",
        },
        {
          id: "stem-melody",
          fileName: "04-melody.wav",
          layerRole: "melody",
          sourceAssetIds: [],
          sourcePluginIds: ["plug-sfizz"],
          publishAsOpenStem: true,
          chosenLicense: "CC0-1.0",
        },
      ],
    };

    const report = evaluateBomAndBadges(project, lock, []);
    expect(report.canPublishOpenStems).toBe(true);
    expect(report.opennessBadge).toBe("100% Reproducible");
    expect(report.theoryAnnotatedBadge).toBe(true);
    expect(report.requiresShareAlikeTag).toBe(true);

    const credits = generateCreditsMarkdown(project, lock, report, "特别感谢自由派音乐理论社区启发。");
    expect(credits).toContain("Alexander Holm");
    expect(credits).toContain("已修改：EQ & envelope trim");
    expect(credits).toContain("特别感谢自由派音乐理论社区启发");
  });

  it("blocks Open Stems when Commercial-Mix-Only sample or commercial ROMpler leaks into an open stem", () => {
    const badLock: AssetsLock = {
      $schema: "https://open-music-workbench.org/schemas/assets.lock.v0.1.schema.json",
      lockVersion: "0.1.0",
      chosenProjectLicenses: {
        master: "CC-BY-4.0",
        composition: "CC-BY-4.0",
      },
      assets: [
        {
          id: "splice-loop",
          relativePath: "assets/samples/splice-vocal-chop.wav",
          title: "Commercial Vocal Chop",
          author: "Splice Creator",
          sourceUrl: "https://splice.com/",
          spdx: "LicenseRef-Splice-RoyaltyFree",
          category: "Commercial-Mix-Only",
          fileSha256: "abcdef0123456789abcdef0123456789",
          modified: false,
          licenseSnapshotAt: "2026-11-30T00:00:00Z",
        },
      ],
      plugins: [
        {
          id: "kontakt-strings",
          name: "Kontakt Commercial Strings",
          format: "VST3",
          pluginKind: "commercial-sample-rompler",
          spdx: "LicenseRef-Proprietary",
          isOpenSource: false,
        },
      ],
      stems: [
        {
          id: "stem-vox",
          fileName: "04-vocal-chop.wav",
          layerRole: "vocal",
          sourceAssetIds: ["splice-loop"],
          sourcePluginIds: ["kontakt-strings"],
          publishAsOpenStem: true,
          chosenLicense: "CC-BY-4.0",
        },
      ],
    };

    const report = evaluateBomAndBadges(project, badLock, ["assets/samples/unregistered.wav"]);
    expect(report.canPublishOpenStems).toBe(false);
    expect(report.opennessBadge).toBe("None");
    const codes = report.findings.map((f) => f.code);
    expect(codes).toContain("UNREGISTERED_AUDIO_FILE");
    expect(codes).toContain("COMMERCIAL_SAMPLE_IN_OPEN_STEM");
    expect(codes).toContain("COMMERCIAL_ROMPLER_IN_OPEN_STEM");
  });
});
