import { describe, expect, it } from "vitest";
import {
  createDefaultOmpProject,
  exportProjectToMidi,
  exportToDawProject,
  GENRE_RECIPES,
  THEORY_GLOSSARY,
  analyzeProjectTheory,
  applyRecipeToSection,
  evaluateBomAndBadges,
  generateArdourSeedSession,
  parseArdourSessionXml,
  parseOggOpusHeader,
  readUncompressedZipEntries,
  reconcileLockWithArdourSession,
  remapDrumMidiNote,
  rewriteHardcodedPathsInArdourXml,
  type AssetsLock,
} from "../index.js";

describe("P2-1: Ardour 7/8 Seed Generator, Drum Remapping & .dawproject Exporter", () => {
  it("remaps drum notes accurately across GM, Salamander, and DrumGizmo Crocell keymaps", () => {
    expect(remapDrumMidiNote(38, "gm-standard")).toBe(38);
    expect(remapDrumMidiNote(38, "salamander-drumkit")).toBe(40);
    expect(remapDrumMidiNote(36, "drumgizmo-crocell")).toBe(35);

    const proj = createDefaultOmpProject();
    proj.layers[0]!.notes.push({
      id: "drum-1",
      midi: 38,
      startTick: 0,
      durationTicks: 480,
      velocity: 100,
    });
    const { noteUuidMap } = exportProjectToMidi(proj, { drumMapTarget: "salamander-drumkit" });
    const drumNote = noteUuidMap.find((n) => n.noteId === "drum-1");
    expect(drumNote?.midi).toBe(40);
  });

  it("generates complete Ardour 8 (version 7003) directory tree with session-relative paths & LV2 URIs", () => {
    const proj = createDefaultOmpProject({ id: "my-ardour-song" });
    const bundle = generateArdourSeedSession(proj);

    expect(bundle.sessionFileRelativePath).toBe("my-ardour-song.ardour");
    expect(bundle.directories).toContain("interchange/my-ardour-song/midifiles");
    expect(bundle.directories).toContain("interchange/my-ardour-song/audiofiles");
    expect(bundle.files).toHaveLength(5); // 1 .ardour + 4 layer MIDI files

    const mainXml = bundle.files[0]!.content as string;
    expect(mainXml).toContain('<Session version="7003"');
    expect(mainXml).toContain('unique-id="http://sfztools.github.io/sfizz"');
    expect(mainXml).toContain('unique-id="https://surge-synthesizer.github.io/lv2/surge-xt"');
    expect(mainXml).toContain('origin="01-drums.mid"');
    // Must never contain hardcoded Windows drive letter paths
    expect(mainXml).not.toMatch(/[A-Z]:\\/);
  });

  it("exports valid .dawproject ZIP archive readable by standard ZIP parsers and caps badge at Open Stems", () => {
    const proj = createDefaultOmpProject();
    const exported = exportToDawProject(proj);

    expect(exported.eligibleBadgeCeiling).toBe("Open Stems");
    const names = readUncompressedZipEntries(exported.dawProjectBytes).map((e) => e.name);
    expect(names).toContain("metadata.xml");
    expect(names).toContain("project.xml");
    expect(names).toContain("audio/arrangement.mid");
  });
});

describe("P2-2: Ardour 7/8 Read-Only Parser, Takes Detection & Route Taint Reconciliation", () => {
  const SAMPLE_ARDOUR_8_XML = `<?xml version="1.0" encoding="UTF-8"?>
<Session version="7003" name="repro-test" sample-rate="48000">
  <ProgramVersion created-with="Ardour 8.6" modified-with="Ardour 8.6"/>
  <Sources>
    <Source id="201" name="kick.wav" type="audio" origin="D:\\Samples\\kick.wav"/>
    <Source id="202" name="vocal-take1.wav" type="audio" origin="vocal-take1.wav"/>
    <Source id="203" name="vocal-take2.wav" type="audio" origin="vocal-take2.wav"/>
  </Sources>
  <Routes>
    <Route id="300" name="Master" default-type="audio">
      <PresentationInfo order="0" flags="MasterOut"/>
      <Processor id="301" name="Dragonfly Hall Reverb" active="1" type="lv2" unique-id="urn:dragonfly:hall"/>
      <Processor id="302" name="Master Out" active="1" type="main-outs"/>
    </Route>
    <Route id="400" name="01 - Drums" default-type="audio">
      <Processor id="401" name="Sfizz" active="1" type="lv2" unique-id="http://sfztools.github.io/sfizz"/>
      <Diskstream playlist="Drums.1" id="402" name="Drums"/>
    </Route>
    <Route id="500" name="04 - Melody Vocal" default-type="audio">
      <Processor id="501" name="Kontakt 7" active="1" type="vst3" unique-id="kontakt7-uid"/>
      <Diskstream playlist="Vocal.2" id="502" name="Vocal"/>
    </Route>
  </Routes>
  <Playlists>
    <Playlist id="601" name="Drums.1" type="audio" orig-track-id="400">
      <Region id="701" name="kick-reg" source-0="201"/>
    </Playlist>
    <Playlist id="602" name="Vocal.2" type="audio" orig-track-id="500">
      <Region id="702" name="vox-best" source-0="203"/>
    </Playlist>
  </Playlists>
  <UnusedPlaylists>
    <Playlist id="603" name="Vocal.1" type="audio" orig-track-id="500">
      <Region id="703" name="vox-alt" source-0="202"/>
    </Playlist>
  </UnusedPlaylists>
</Session>`;

  it("enforces Ardour 7/8 version guard, flags Windows hardcoded paths, and counts multi-take playlists", () => {
    expect(() =>
      parseArdourSessionXml('<Session version="3001" name="old"></Session>'),
    ).toThrow(/Unsupported Ardour session format version/);

    const parsed = parseArdourSessionXml(SAMPLE_ARDOUR_8_XML);
    expect(parsed.ardourMajorGeneration).toBe("7/8");
    expect(parsed.hardcodedPathWarnings).toHaveLength(1);
    expect(parsed.sources[0]?.suggestedRelativeOrigin).toBe("kick.wav");

    const voxRoute = parsed.routes.find((r) => r.id === "500");
    expect(voxRoute?.takePlaylistsCount).toBe(2); // Active Vocal.2 + Unused Vocal.1!

    const { rewrittenXml, rewrittenCount } = rewriteHardcodedPathsInArdourXml(SAMPLE_ARDOUR_8_XML);
    expect(rewrittenCount).toBe(1);
    expect(rewrittenXml).toContain('origin="kick.wav"');
    expect(rewrittenXml).not.toContain("D:\\Samples\\kick.wav");
  });

  it("propagates discovered open plugins vs Kontakt commercial ROMpler into BOM lock and blocks tainted stem", () => {
    const parsed = parseArdourSessionXml(SAMPLE_ARDOUR_8_XML);
    const proj = createDefaultOmpProject();
    const baseLock: AssetsLock = {
      $schema: "https://open-music-workbench.org/schemas/assets.lock.v0.1.schema.json",
      lockVersion: "0.1.0",
      chosenProjectLicenses: { master: "CC-BY-4.0", composition: "CC0-1.0" },
      assets: [
        {
          id: "a-kick",
          relativePath: "assets/samples/kick.wav",
          title: "CC0 Kick",
          author: "Kenney",
          sourceUrl: "https://kenney.nl",
          spdx: "CC0-1.0",
          category: "Public-Open",
          fileSha256: "0123456789abcdef0123456789abcdef",
          modified: false,
          licenseSnapshotAt: "2026-11-30T00:00:00Z",
        },
        {
          id: "a-vox",
          relativePath: "assets/samples/vocal-take2.wav",
          title: "Own Vocal Take 2",
          author: "Artist",
          sourceUrl: "local",
          spdx: "CC0-1.0",
          category: "Own-Original",
          fileSha256: "fedcba9876543210fedcba9876543210",
          modified: false,
          licenseSnapshotAt: "2026-11-30T00:00:00Z",
        },
      ],
      plugins: [],
      stems: [
        { id: "s1", fileName: "01-drums.wav", layerRole: "drums", sourceAssetIds: [], sourcePluginIds: [], publishAsOpenStem: true, chosenLicense: "CC-BY-4.0" },
        { id: "s4", fileName: "04-melody.wav", layerRole: "melody", sourceAssetIds: [], sourcePluginIds: [], publishAsOpenStem: true, chosenLicense: "CC-BY-4.0" },
      ],
    };

    const rec = reconcileLockWithArdourSession(baseLock, parsed, "daw/ardour-session/repro-test.ardour");
    expect(rec.discoveredPluginCount).toBe(3); // Dragonfly + Sfizz + Kontakt 7

    const report = evaluateBomAndBadges(proj, rec.updatedLock, []);
    expect(report.opennessBadge).toBe("None");
    expect(report.findings.map((f) => f.code)).toContain("COMMERCIAL_ROMPLER_IN_OPEN_STEM");
  });
});

describe("P2-3: 4-Layer Theory Analysis, Genre Recipes & Glossary", () => {
  it("applies Marunouchi recipe generating 4-layer drums/bass/harmony notes while keeping lead melody intact", () => {
    const base = createDefaultOmpProject();
    const originalMelodyCount = base.layers.find((l) => l.role === "melody")!.notes.length;

    const updated = applyRecipeToSection(base, "sec-intro", "marunouchi-urban");
    expect(updated.layers.find((l) => l.role === "drums")!.notes.length).toBeGreaterThan(0);
    expect(updated.layers.find((l) => l.role === "bass")!.notes.length).toBeGreaterThan(0);
    expect(updated.layers.find((l) => l.role === "harmony")!.notes.length).toBeGreaterThan(0);
    expect(updated.layers.find((l) => l.role === "melody")!.notes.length).toBe(originalMelodyCount);

    const analysis = analyzeProjectTheory(updated);
    expect(analysis.pitchedLayerNotes.bass.length).toBeGreaterThan(0);
    expect(analysis.pitchedLayerNotes.harmony.length).toBeGreaterThan(0);
    expect(GENRE_RECIPES.length).toBeGreaterThanOrEqual(4);
    expect(THEORY_GLOSSARY["SecondaryDominant"]?.soundQuestRefUrl).toContain("music-theory.aizcutei.com");
  });
});

describe("P2-2b & P2-4b: Bus DAG Taint Propagation, Soundbank Separation & Ogg Opus Pre-Skip", () => {
  it("propagates intermediate Aux/Group Bus plugins and separates Sfizz BSD engine from Salamander Drumkit CC-BY-SA content", () => {
    const busAndSoundbankXml = `<?xml version="1.0" encoding="UTF-8"?>
<Session version="7003" name="bus-taint-test" sample-rate="48000">
  <ProgramVersion created-with="Ardour 8.6" modified-with="Ardour 8.6"/>
  <Sources/>
  <Routes>
    <Route id="10" name="Master" default-type="audio">
      <PresentationInfo order="0" flags="MasterOut"/>
      <Processor id="11" name="Master Out" active="1" type="main-outs"/>
    </Route>
    <Route id="20" name="Drum Bus" default-type="audio">
      <Processor id="21" name="LSP Stereo Compressor" active="1" type="lv2" unique-id="http://lsp-plug.in/plugins/lv2/comp_stereo" plugin-version="1.2.14"/>
    </Route>
    <Route id="30" name="01 - Drums" default-type="midi">
      <IO name="01 - Drums" id="31" direction="Output" default-type="audio">
        <Port type="audio" name="01 - Drums/audio_out 1">
          <Connection other="Drum Bus/audio_in 1"/>
        </Port>
      </IO>
      <Processor id="32" name="Sfizz" active="1" type="lv2" unique-id="http://sfztools.github.io/sfizz" plugin-version="1.2.3">
        <lv2 state-dir="state1" sfz-file="SalamanderDrumkit/ALL.sfz"/>
      </Processor>
      <Processor id="33" name="Drum Bus" active="1" type="intsend"/>
      <Diskstream playlist="Drums.1" id="34" name="Drums"/>
    </Route>
  </Routes>
  <Playlists>
    <Playlist id="40" name="Drums.1" type="midi" orig-track-id="30"/>
  </Playlists>
  <UnusedPlaylists/>
</Session>`;

    const parsed = parseArdourSessionXml(busAndSoundbankXml);
    const drumRoute = parsed.routes.find((r) => r.id === "30")!;
    expect(drumRoute.downstreamRouteNames).toContain("Drum Bus");
    expect(drumRoute.processors).toHaveLength(1); // internal "intsend" excluded from external plugins!
    expect(drumRoute.processors[0]?.version).toBe("1.2.3");
    expect(drumRoute.processors[0]?.soundbanks[0]?.bankId).toBe("salamander-drumkit");

    const proj = createDefaultOmpProject();
    const baseLock: AssetsLock = {
      $schema: "https://open-music-workbench.org/schemas/assets.lock.v0.1.schema.json",
      lockVersion: "0.1.0",
      chosenProjectLicenses: { master: "CC-BY-4.0", composition: "CC0-1.0" },
      assets: [],
      plugins: [],
      stems: [
        {
          id: "s-drums",
          fileName: "01-drums.wav",
          layerRole: "drums",
          sourceAssetIds: [],
          sourcePluginIds: [],
          publishAsOpenStem: true,
          chosenLicense: "CC-BY-4.0",
        },
      ],
    };

    const rec = reconcileLockWithArdourSession(baseLock, parsed, "daw/ardour-session/bus-taint-test.ardour");
    // Both Sfizz (track) AND LSP Stereo Compressor (intermediate Drum Bus) must propagate onto s-drums
    expect(rec.updatedLock.stems[0]?.sourcePluginIds).toHaveLength(2);
    // Salamander Drumkit SFZ content (CC-BY-SA-3.0) auto-registered & linked onto s-drums
    expect(rec.updatedLock.stems[0]?.sourceAssetIds).toContain("soundbank-salamander-drumkit");

    // With CC-BY-4.0 chosen, ShareAlike lower-bound blocks compliance
    const blockedReport = evaluateBomAndBadges(proj, rec.updatedLock, []);
    expect(blockedReport.opennessBadge).toBe("None");
    expect(blockedReport.findings.map((f) => f.code)).toContain("STEM_LICENSE_INCOMPATIBLE");

    // Upgrading master & drum stem to CC-BY-SA-4.0 satisfies ShareAlike and earns 100% Reproducible!
    const saLock: AssetsLock = {
      ...rec.updatedLock,
      chosenProjectLicenses: { master: "CC-BY-SA-4.0", composition: "CC0-1.0" },
      stems: rec.updatedLock.stems.map((s) => ({ ...s, chosenLicense: "CC-BY-SA-4.0" })),
    };
    const passedReport = evaluateBomAndBadges(proj, saLock, []);
    expect(passedReport.opennessBadge).toBe("100% Reproducible");
    expect(passedReport.requiresShareAlikeTag).toBe(true);
  });

  it("parses RFC 7845 Ogg OpusHead pre-skip sample count and rejects non-Ogg streams", () => {
    expect(parseOggOpusHeader(new Uint8Array([0x49, 0x44, 0x33, 0x04]))).toBeNull();

    const fakeOggOpus = new Uint8Array(64);
    // "OggS" at 0..3
    fakeOggOpus.set([0x4f, 0x67, 0x67, 0x53], 0);
    // "OpusHead" at offset 28
    fakeOggOpus.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64], 28);
    const dv = new DataView(fakeOggOpus.buffer, 28, 19);
    dv.setUint8(8, 1); // version 1
    dv.setUint8(9, 2); // stereo
    dv.setUint16(10, 312, true); // 312 samples pre-skip at 48kHz
    dv.setUint32(12, 48000, true); // 48000 Hz input rate
    dv.setInt16(16, 0, true); // 0 dB gain
    dv.setUint8(18, 0); // mapping family 0

    const parsed = parseOggOpusHeader(fakeOggOpus);
    expect(parsed).not.toBeNull();
    expect(parsed?.preSkipSamples).toBe(312);
    expect(parsed?.preSkipSeconds).toBe(0.0065);
    expect(parsed?.channels).toBe(2);
    expect(parsed?.inputSampleRate).toBe(48000);
  });
});
