import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import {
  createDefaultOmpProject,
  createVoicebankTermsSnapshot,
  evaluateBomAndBadges,
  generateCreditsMarkdown,
  type AssetsLock,
} from "@omp/core";
import { compileSingleTrackShowcase, listZipEntries } from "../index.js";

describe("Showcase Builder Voicebank-Custom Terms Snapshot & Dry-Stem Protection", () => {
  it("renders Reproducible (External Voicebank Required), embeds readable snapshot in LICENSES/ & HTML, and strips protected dry vocal stem from open-pack.zip", async () => {
    const project = createDefaultOmpProject({ id: "vb-showcase-demo", title: "星海协奏曲" });
    const snapshot = createVoicebankTermsSnapshot({
      voicebankName: "星海 DiffSinger 声库",
      engine: "DiffSinger",
      termsUrl: "https://example.org/xinghai/terms",
      allowsCommercial: true,
      requiresAttribution: true,
      attributionText: "Vocals: 星海 DiffSinger 声库",
      contentRestrictions: ["禁止 R-18 内容", "禁止政治敏感用途"],
      allowsDryStem: false,
      prohibitsAiTraining: true,
      snapshotText: "允许混音成品商用并须署名，未开放独立干声 CC0/CC-BY 公开，禁止用于 AI 训练。",
    });

    const lock: AssetsLock = {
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
        sessionPath: "daw/ardour-session/xinghai.ardour",
      },
      assets: [
        {
          id: "vb-xinghai",
          relativePath: "assets/voicebanks/xinghai.wav",
          title: "星海 DiffSinger 声库",
          author: "星海声库组",
          sourceUrl: "https://example.org/xinghai/terms",
          spdx: "LicenseRef-Voicebank-Custom",
          category: "Voicebank-Custom",
          fileSha256: "0123456789abcdef0123456789abcdef",
          modified: false,
          containsIdentifiableVocal: true,
          voicebankTerms: snapshot.terms,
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
          fileName: "01-inst.wav",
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
          sourceAssetIds: ["vb-xinghai"],
          sourcePluginIds: [],
          publishAsOpenStem: false,
        },
      ],
    };

    const bomReport = evaluateBomAndBadges(project, lock, []);
    expect(bomReport.opennessBadge).toBe("Reproducible (External Voicebank Required)");

    const creditsMarkdown = generateCreditsMarkdown(project, lock, bomReport);
    const built = await compileSingleTrackShowcase({
      project,
      lock,
      bomReport,
      creditsMarkdown,
      masterPreviewAudioFile: "audio/master-preview.opus",
      // Even if caller mistakenly passes the protected dry vocal stem file, showcase builder strips it!
      openStemFiles: [
        { fileName: "01-inst.wav", data: new Uint8Array([1, 2, 3, 4]) },
        { fileName: "02-vocal-dry.wav", data: new Uint8Array([5, 6, 7, 8]) },
      ],
    });

    // Showcase HTML surfaces badge, all 5 clauses, and readable snapshot
    expect(built.indexHtml).toContain("Reproducible (External Voicebank Required)");
    expect(built.indexHtml).toContain("虚拟歌手声库条款快照与干声保护");
    expect(built.indexHtml).toContain("星海 DiffSinger 声库");
    expect(built.indexHtml).toContain("禁止 R-18 内容");
    expect(built.indexHtml).toContain("默认保护拦截");
    expect(built.indexHtml).toContain("禁止用于 AI 训练");

    // open-pack.zip contains instrumental stem & LICENSES/voicebank snapshot, NEVER the protected dry vocal stem
    const openZipEntries = await listZipEntries(built.openPackageZipBytes);
    expect(openZipEntries).toContain("stems/01-inst.wav");
    expect(openZipEntries).not.toContain("stems/02-vocal-dry.wav");
    expect(openZipEntries).toContain("LICENSES/voicebank-vb-xinghai-terms.md");

    // Reproducible source archive generated for "Reproducible (External Voicebank Required)" with externalVoicebanks manifest
    expect(built.reproducibleSourceZipBytes).not.toBeNull();
    const reproZip = await JSZip.loadAsync(built.reproducibleSourceZipBytes!);
    const manifestText = await reproZip.file("reproducibility-manifest.json")!.async("string");
    const manifest = JSON.parse(manifestText) as {
      opennessBadge: string;
      externalVoicebanks: Array<{ assetId: string; dryStemPolicyStatus: string; termsSnapshotFile: string }>;
    };
    expect(manifest.opennessBadge).toBe("Reproducible (External Voicebank Required)");
    expect(manifest.externalVoicebanks).toHaveLength(1);
    expect(manifest.externalVoicebanks[0]?.dryStemPolicyStatus).toBe("blocked-default-deny");
    expect(manifest.externalVoicebanks[0]?.termsSnapshotFile).toBe(
      "LICENSES/voicebank-vb-xinghai-terms.md",
    );

    const snapshotInZip = await reproZip
      .file("LICENSES/voicebank-vb-xinghai-terms.md")!
      .async("string");
    expect(snapshotInZip).toContain("商用授权");
    expect(snapshotInZip).toContain("署名要求");
    expect(snapshotInZip).toContain("题材限制");
    expect(snapshotInZip).toContain("公开独立干声");
    expect(snapshotInZip).toContain("禁用于 AI 训练");
  });
});
