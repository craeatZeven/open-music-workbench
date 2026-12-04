import { describe, expect, it } from "vitest";
import {
  bindLyricsToMelodyNotes,
  createDefaultOmpProject,
  exportProjectToDiffSingerDs,
  exportProjectToMidi,
  exportProjectToOpenUtauUstx,
  g2pSyllable,
  tokenizeLyricsText,
} from "../index.js";

describe("Phase 3 Vocal Lyrics UUID Binding, G2P & OpenUTAU / DiffSinger Exporters", () => {
  it("tokenizes mixed Chinese Hanzi, Japanese Kana Yōon digraphs, Latin syllables, and slurs", () => {
    expect(tokenizeLyricsText("月光，落入森林！")).toEqual(["月", "光", "落", "入", "森", "林"]);
    expect(tokenizeLyricsText("しゃきょう サクラ - la")).toEqual([
      "しゃ",
      "きょ",
      "う",
      "サ",
      "ク",
      "ラ",
      "-",
      "la",
    ]);
  });

  it("performs deterministic Chinese/Japanese G2P conversion into romaji/pinyin and DiffSinger phones", () => {
    expect(g2pSyllable("月")).toEqual({ romajiOrPinyin: "yue", diffSingerPhones: ["y", "ue"] });
    expect(g2pSyllable("光")).toEqual({ romajiOrPinyin: "guang", diffSingerPhones: ["g", "uang"] });
    expect(g2pSyllable("しゃ")).toEqual({ romajiOrPinyin: "sha", diffSingerPhones: ["sh", "a"] });
    expect(g2pSyllable("サ")).toEqual({ romajiOrPinyin: "sa", diffSingerPhones: ["s", "a"] });
    expect(g2pSyllable("-")).toEqual({ romajiOrPinyin: "-", diffSingerPhones: ["-"] });
  });

  it("binds lyrics to melody notes by stable Note UUID without changing IDs or timing, and propagates to MIDI", () => {
    const project = createDefaultOmpProject();
    const melodyBefore = project.layers.find((l) => l.role === "melody")!;
    const originalIds = melodyBefore.notes.map((n) => n.id);
    const originalTicks = melodyBefore.notes.map((n) => n.startTick);

    const bound = bindLyricsToMelodyNotes(project, "月光落入森林");
    expect(bound.boundCount).toBe(Math.min(6, melodyBefore.notes.length));

    const melodyAfter = bound.project.layers.find((l) => l.role === "melody")!;
    expect(melodyAfter.notes.map((n) => n.id)).toEqual(originalIds);
    expect(melodyAfter.notes.map((n) => n.startTick)).toEqual(originalTicks);
    expect(melodyAfter.notes[0]?.lyric).toBe("月");
    expect(melodyAfter.notes[0]?.phoneme).toBe("y ue");
    expect(melodyAfter.notes[1]?.lyric).toBe("光");
    expect(melodyAfter.notes[1]?.phoneme).toBe("g uang");

    // Verify MIDI export picks up bound lyrics alongside stable UUID map
    const midiBundle = exportProjectToMidi(bound.project);
    expect(midiBundle.midiBytes.length).toBeGreaterThan(64);
    expect(midiBundle.noteUuidMap.some((entry) => entry.noteId === melodyAfter.notes[0]?.id)).toBe(true);
    // Standard MIDI lyric meta-event marker 0xFF 0x05 should appear in MIDI bytes
    let hasLyricMeta = false;
    for (let i = 0; i < midiBundle.midiBytes.length - 1; i += 1) {
      if (midiBundle.midiBytes[i] === 0xff && midiBundle.midiBytes[i + 1] === 0x05) {
        hasLyricMeta = true;
        break;
      }
    }
    expect(hasLyricMeta).toBe(true);
  });

  it("exports valid OpenUTAU .ustx YAML v0.2 with 960->480 PPQ scaling and lyrics", () => {
    const project = createDefaultOmpProject();
    const bound = bindLyricsToMelodyNotes(project, "月光落入森林");
    const melody = bound.project.layers.find((l) => l.role === "melody")!;
    const firstNote = [...melody.notes].sort((a, b) => a.startTick - b.startTick)[0]!;

    const { ustxText, noteCount, layerId } = exportProjectToOpenUtauUstx(bound.project);
    expect(layerId).toBe(melody.id);
    expect(noteCount).toBe(melody.notes.length);
    expect(ustxText).toContain('ustx_version: "0.2"');
    expect(ustxText).toContain("resolution: 480");
    expect(ustxText).toContain(`bpm: ${project.bpm}`);
    expect(ustxText).toContain(`position: ${Math.round((firstNote.startTick * 480) / project.ppq)}`);
    expect(ustxText).toContain(`duration: ${Math.max(60, Math.round((firstNote.durationTicks * 480) / project.ppq))}`);
    expect(ustxText).toContain(`tone: ${firstNote.midi}`);
    expect(ustxText).toContain('lyric: "月"');

    // Optional phoneme-as-lyric mode for Romaji/Pinyin voicebanks
    const pinyinMode = exportProjectToOpenUtauUstx(bound.project, { usePhonemeAsLyric: true });
    expect(pinyinMode.ustxText).toContain("lyric: yue");
  });

  it("exports valid DiffSinger .ds JSON with explicit SP/rest gaps, scientific pitches, phonemes, and slurs", () => {
    const base = createDefaultOmpProject();
    const melody = base.layers.find((l) => l.role === "melody")!;
    // Build a deterministic 3-note sequence with an initial rest gap and a slur on the 3rd note
    const customProject = {
      ...base,
      bpm: 120, // 1 quarter = 0.5s at PPQ 960
      layers: base.layers.map((l) =>
        l.id !== melody.id
          ? l
          : {
              ...l,
              notes: [
                { id: "v-1", midi: 60, startTick: 960, durationTicks: 960, velocity: 90 },
                { id: "v-2", midi: 62, startTick: 1920, durationTicks: 960, velocity: 90 },
                { id: "v-3", midi: 64, startTick: 2880, durationTicks: 960, velocity: 90 },
              ],
            },
      ),
    };

    const { project: withLyrics } = bindLyricsToMelodyNotes(customProject, "月 光 -");
    const { dsJson, segments, noteCount } = exportProjectToDiffSingerDs(withLyrics);
    expect(noteCount).toBe(3);

    const parsed = JSON.parse(dsJson) as typeof segments;
    expect(parsed).toHaveLength(1);
    const seg = parsed[0]!;
    expect(seg.note_seq).toBe("rest C4 D4 E4 rest");
    expect(seg.note_slur).toBe("0 0 0 1 0");
    expect(seg.note_dur).toBe("0.5000 0.5000 0.5000 0.5000 0.5000");
    expect(seg.text).toBe("SP 月 光 SP");
    expect(seg.ph_seq).toBe("SP y ue g uang SP");
    expect(seg.f0_timestep).toBe("0.005");
  });
});
