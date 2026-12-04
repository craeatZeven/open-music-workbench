import { describe, expect, it } from "vitest";
import {
  bindLyricsToMelodyNotes,
  createDefaultOmpProject,
  createVoicebankTermsSnapshot,
  evaluateBomAndBadges,
  evaluateVoicebankDryStemPolicy,
  exportProjectToDiffSingerDs,
  exportProjectToMidi,
  exportProjectToOpenUtauUstx,
  g2pSyllable,
  generateCreditsMarkdown,
  tokenizeLyricsText,
  type AssetsLock,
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

function buildArdourVoicebankLock(params: {
  voicebankTerms?: AssetsLock["assets"][number]["voicebankTerms"];
  publishVocalDryStem: boolean;
  vocalChosenLicense?: string;
}): AssetsLock {
  return {
    $schema: "https://open-music-workbench.org/schemas/assets.lock.v0.1.schema.json",
    lockVersion: "0.1.0",
    chosenProjectLicenses: {
      master: "CC-BY-4.0",
      composition: "CC0-1.0",
      defaultStem: "CC-BY-4.0",
    },
    dawEngine: {
      name: "Ardour",
      version: "8.6",
      isOpenSourceDaw: true,
      sessionPath: "daw/ardour-session/vocal-demo.ardour",
    },
    assets: [
      {
        id: "vb-xingchen-openutau",
        relativePath: "assets/voicebanks/demo-vocal.wav",
        title: "OpenUTAU Demo Singer",
        author: "Community Voicebank Studio",
        sourceUrl: "https://example.org/voicebank/terms",
        spdx: "LicenseRef-Voicebank-Custom",
        category: "Voicebank-Custom",
        fileSha256: "0123456789abcdef0123456789abcdef",
        modified: false,
        containsIdentifiableVocal: true,
        voicebankTerms: params.voicebankTerms,
        licenseSnapshotAt: "2026-12-04T08:00:00.000Z",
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
        id: "stem-inst",
        fileName: "01-instrumental.wav",
        layerRole: "harmony",
        sourceAssetIds: [],
        sourcePluginIds: ["plug-sfizz"],
        publishAsOpenStem: true,
        chosenLicense: "CC0-1.0",
      },
      {
        id: "stem-vocal-dry",
        fileName: "02-vocal-dry.wav",
        layerRole: "vocal",
        sourceAssetIds: ["vb-xingchen-openutau"],
        sourcePluginIds: [],
        publishAsOpenStem: params.publishVocalDryStem,
        chosenLicense: params.vocalChosenLicense,
      },
    ],
  };
}

describe("Phase 3 Voicebank-Custom Structured Terms Snapshot & Dry-Stem Default-Deny Protection", () => {
  const project = createDefaultOmpProject();

  it("creates a complete, human-readable structured terms snapshot with all 5 mandatory compliance fields and safe defaults", () => {
    const bundle = createVoicebankTermsSnapshot({
      voicebankName: "星尘测试声库 (DiffSinger)",
      voicebankVersion: "v1.2",
      engine: "DiffSinger",
      termsUrl: "https://example.org/vb-terms",
      capturedAt: "2026-12-04T08:00:00.000Z",
      allowsCommercial: true,
      requiresAttribution: true,
      attributionText: "Vocals by 星尘测试声库 (DiffSinger)",
      contentRestrictions: ["禁止 R-18/暴力血腥内容", "禁止用于政治与宗教宣传"],
      prohibitsAiTraining: true,
      snapshotText: "本声库允许个人及商用音乐成品发行，须明确署名，禁止用于 R-18/政治题材，禁止任何二次 AI 声纹训练。",
    });

    // All 5 structured clauses present & Default-Deny applied to omitted allowsDryStem
    expect(bundle.terms.allowsCommercial).toBe(true);
    expect(bundle.terms.requiresAttribution).toBe(true);
    expect(bundle.terms.attributionText).toBe("Vocals by 星尘测试声库 (DiffSinger)");
    expect(bundle.terms.contentRestrictions).toEqual([
      "禁止 R-18/暴力血腥内容",
      "禁止用于政治与宗教宣传",
    ]);
    expect(bundle.terms.allowsDryStem).toBe(false);
    expect(bundle.terms.prohibitsAiTraining).toBe(true);
    expect(bundle.terms.allowsAiTraining).toBe(false);
    expect(bundle.terms.snapshotText).toContain("禁止任何二次 AI 声纹训练");

    // Readable Markdown snapshot contains all 5 mandatory axes
    expect(bundle.snapshotMarkdown).toContain("商用授权");
    expect(bundle.snapshotMarkdown).toContain("署名要求");
    expect(bundle.snapshotMarkdown).toContain("题材限制");
    expect(bundle.snapshotMarkdown).toContain("公开独立干声");
    expect(bundle.snapshotMarkdown).toContain("禁用于 AI 训练");
    expect(bundle.snapshotMarkdown).toContain("默认保护策略拒绝以 CC0/CC-BY 放出");
    expect(bundle.snapshotMarkdown).toContain("禁止 R-18/暴力血腥内容");
    expect(bundle.snapshotFileName).toMatch(/^voicebank-.*-terms\.md$/);
  });

  it("default-denies publishing isolated vocal dry stem under CC0/CC-BY when terms do not explicitly allow dry stems", () => {
    // allowsDryStem omitted (unspecified) -> must be rejected!
    const unspecifiedLock = buildArdourVoicebankLock({
      voicebankTerms: {
        voicebankName: "Unspecified DryStem VB",
        engine: "OpenUTAU",
        allowsCommercial: true,
        requiresAttribution: true,
        contentRestrictions: ["禁止政治敏感题材"],
        prohibitsAiTraining: true,
        snapshotText: "允许商用并需署名，禁止 AI 训练，未提及可公开独立干声。",
      },
      publishVocalDryStem: true,
      vocalChosenLicense: "CC-BY-4.0",
    });

    const reportUnspecified = evaluateBomAndBadges(project, unspecifiedLock, []);
    expect(reportUnspecified.canPublishOpenStems).toBe(false);
    expect(reportUnspecified.opennessBadge).toBe("None");
    expect(reportUnspecified.findings.some((f) => f.code === "VOICEBANK_DRY_STEM_BLOCKED")).toBe(true);
    const vocalDeliverable = reportUnspecified.deliverables.find(
      (d) => d.deliverableId === "stem:stem-vocal-dry",
    );
    expect(vocalDeliverable?.allowedLicenses).toEqual([]);
    expect(vocalDeliverable?.isCompliant).toBe(false);
    expect(reportUnspecified.voicebankDisclosures[0]?.dryStemPolicyStatus).toBe(
      "blocked-default-deny",
    );

    // Missing voicebankTerms entirely -> blocked both for missing snapshot and dry stem
    const missingTermsLock = buildArdourVoicebankLock({
      voicebankTerms: undefined,
      publishVocalDryStem: true,
      vocalChosenLicense: "CC0-1.0",
    });
    const reportMissing = evaluateBomAndBadges(project, missingTermsLock, []);
    expect(reportMissing.canPublishOpenStems).toBe(false);
    expect(reportMissing.findings.map((f) => f.code)).toEqual(
      expect.arrayContaining(["VOICEBANK_TERMS_SNAPSHOT_MISSING", "VOICEBANK_DRY_STEM_BLOCKED"]),
    );

    // When creator respects default protection (publishAsOpenStem: false on vocal stem),
    // Ardour project still earns "Reproducible (External Voicebank Required)"
    const protectedLock = buildArdourVoicebankLock({
      voicebankTerms: createVoicebankTermsSnapshot({
        voicebankName: "Protected DryStem VB",
        engine: "OpenUTAU",
        allowsCommercial: true,
        requiresAttribution: true,
        contentRestrictions: ["禁止仇恨言论"],
        allowsDryStem: false,
        prohibitsAiTraining: true,
        snapshotText: "允许混音成品商用，需署名，禁止公开独立干声及用于 AI 训练。",
      }).terms,
      publishVocalDryStem: false,
    });
    const reportProtected = evaluateBomAndBadges(project, protectedLock, []);
    expect(reportProtected.canPublishOpenStems).toBe(true);
    expect(reportProtected.opennessBadge).toBe("Reproducible (External Voicebank Required)");
    expect(reportProtected.voicebankDisclosures).toHaveLength(1);
    expect(reportProtected.voicebankDisclosures[0]?.dryStemPolicyStatus).toBe("blocked-default-deny");
  });

  it("allows vocal dry stem under CC-BY when terms explicitly permit dry stem + commercial use, while preserving attribution & AI-training disclosures", () => {
    const explicitSnapshot = createVoicebankTermsSnapshot({
      voicebankName: "OpenVocal DiffSinger Pack",
      engine: "DiffSinger",
      allowsCommercial: true,
      requiresAttribution: true,
      attributionText: "Vocals: OpenVocal DiffSinger Pack",
      contentRestrictions: ["禁止违法及仇恨题材"],
      allowsDryStem: true,
      prohibitsAiTraining: true,
      snapshotText: "条款明示允许商用及公开独立人声干声（须保留署名），仍禁止将干声用于 AI 声纹再训练。",
    });

    const allowedLock = buildArdourVoicebankLock({
      voicebankTerms: explicitSnapshot.terms,
      publishVocalDryStem: true,
      vocalChosenLicense: "CC-BY-4.0",
    });

    const policy = evaluateVoicebankDryStemPolicy(allowedLock.assets[0]!);
    expect(policy.dryStemAllowed).toBe(true);
    expect(policy.dryStemPolicyStatus).toBe("allowed-explicit");

    const report = evaluateBomAndBadges(project, allowedLock, []);
    expect(report.canPublishOpenStems).toBe(true);
    expect(report.opennessBadge).toBe("Reproducible (External Voicebank Required)");
    expect(report.findings.some((f) => f.code === "VOICEBANK_DRY_STEM_BLOCKED")).toBe(false);
    expect(report.findings.some((f) => f.code === "VOICEBANK_DRY_STEM_CUSTOM_TERMS_NOTICE")).toBe(
      true,
    );

    const vocalDeliverable = report.deliverables.find(
      (d) => d.deliverableId === "stem:stem-vocal-dry",
    );
    expect(vocalDeliverable?.isCompliant).toBe(true);
    expect(vocalDeliverable?.allowedLicenses).toEqual(["CC-BY-4.0", "CC-BY-SA-4.0"]);

    // Attempting CC0-1.0 when requiresAttribution=true must still be rejected by license compatibility
    const cc0ViolationLock = buildArdourVoicebankLock({
      voicebankTerms: explicitSnapshot.terms,
      publishVocalDryStem: true,
      vocalChosenLicense: "CC0-1.0",
    });
    const cc0Report = evaluateBomAndBadges(project, cc0ViolationLock, []);
    expect(cc0Report.canPublishOpenStems).toBe(false);
    expect(cc0Report.findings.some((f) => f.code === "STEM_LICENSE_INCOMPATIBLE")).toBe(true);

    // CREDITS.md includes readable structured Voicebank-Custom snapshot section
    const credits = generateCreditsMarkdown(project, allowedLock, report);
    expect(credits).toContain("虚拟歌手声库结构化条款快照 (Voicebank-Custom)");
    expect(credits).toContain("OpenVocal DiffSinger Pack");
    expect(credits).toContain("明示允许");
    expect(credits).toContain("禁止违法及仇恨题材");
    expect(credits).toContain("Reproducible (External Voicebank Required)");
  });
});
