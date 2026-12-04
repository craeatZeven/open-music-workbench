import JSZip from "jszip";
import {
  analyzeProjectTheory,
  exportProjectToMidi,
  type AssetsLock,
  type BomEvaluationReport,
  type OmpProject,
} from "@omp/core";

export interface ShowcaseQcSummary {
  passed: boolean;
  integratedLufs?: number | null;
  maxMomentaryLufs?: number | null;
  maxShortTermLufs?: number | null;
  lraLu?: number | null;
  plrLu?: number | null;
  monoPhaseCorrelation?: number | null;
  masterTruePeakDbtp?: number | null;
  previewTruePeakDbtp?: number | null;
  stemAlignmentOffsetSamples: number;
  stemFrameCountConsistent: boolean;
  warnings: string[];
}

export interface ShowcaseStemTrackInput {
  id: string;
  label: string;
  layerRole: string;
  /** Relative or S3/R2 Opus (or WAV fallback) preview file — never MP3 */
  audioFile: string;
  waveformPeaks: number[];
  truePeakDbtp?: number | null;
  /** Exact Ogg OpusHead pre-skip samples at 48 kHz per RFC 7845 §5.1 */
  preSkipSamples?: number | null;
}

export interface ShowcaseBusGroup {
  role: string;
  label: string;
  stemIds: string[];
}

export interface ReproducibleSourceFileEntry {
  relativePath: string;
  data: Uint8Array | string;
}

export interface ShowcaseBuildInput {
  project: OmpProject;
  lock: AssetsLock;
  bomReport: BomEvaluationReport;
  qcSummary?: ShowcaseQcSummary;
  qcReportJson?: string;
  creditsMarkdown: string;
  licenseText?: string;
  customLicenseTexts?: Record<string, string>;
  masterPreviewAudioFile: string;
  masterAudioBytes?: { fileName: string; data: Uint8Array };
  masterPcmSha256?: string;
  waveformPeaks?: number[];
  stemPreviewTracks?: ShowcaseStemTrackInput[];
  openStemFiles?: Array<{ fileName: string; data: Uint8Array }>;
  reproducibleSourceFiles?: ReproducibleSourceFileEntry[];
  storageBaseUrl?: string;
}

export interface ShowcaseBuildArtifacts {
  indexHtml: string;
  showcaseDataJson: string;
  masterPackageZipBytes: Uint8Array;
  openPackageZipBytes: Uint8Array;
  reproducibleSourceZipBytes: Uint8Array | null;
  reuseLicenseFiles: Record<string, string>;
  voicebankSnapshotFiles: Record<string, string>;
}

export const PLUGIN_BINARY_EXTENSIONS = [
  ".dll",
  ".so",
  ".dylib",
  ".vst",
  ".vst3",
  ".clap",
  ".component",
  ".exe",
] as const;

/**
 * Enforces PRD §2.4 & §5 compliance rule: never bundle compiled plugin binaries
 * inside Open Music Packages or reproducible source archives (prevents GPL binary source obligations).
 */
export function assertNoBundledPluginBinaries(relativePaths: string[]): void {
  for (const rawPath of relativePaths) {
    const normalized = rawPath.replace(/\\/g, "/").toLowerCase();
    const hit = PLUGIN_BINARY_EXTENSIONS.find(
      (ext) => normalized.endsWith(ext) || normalized.includes(`${ext}/`),
    );
    if (hit) {
      throw new Error(
        `PLUGIN_BINARY_PROHIBITED: Refusing to bundle binary plugin/executable "${rawPath}" (${hit}). Record LV2 URI, version, and official sourceUrl in assets.lock.json instead.`,
      );
    }
  }
}

const CANONICAL_REUSE_LICENSE_HEADERS: Record<string, string> = {
  "CC0-1.0":
    "SPDX-License-Identifier: CC0-1.0\nCreative Commons Zero v1.0 Universal\nCanonical Full Text: https://creativecommons.org/publicdomain/zero/1.0/legalcode.txt\nSPDX Reference: https://spdx.org/licenses/CC0-1.0.html\n",
  "CC-BY-3.0":
    "SPDX-License-Identifier: CC-BY-3.0\nCreative Commons Attribution 3.0 Unported\nCanonical Full Text: https://creativecommons.org/licenses/by/3.0/legalcode\nSPDX Reference: https://spdx.org/licenses/CC-BY-3.0.html\n",
  "CC-BY-4.0":
    "SPDX-License-Identifier: CC-BY-4.0\nCreative Commons Attribution 4.0 International\nCanonical Full Text: https://creativecommons.org/licenses/by/4.0/legalcode.txt\nSPDX Reference: https://spdx.org/licenses/CC-BY-4.0.html\n",
  "CC-BY-SA-3.0":
    "SPDX-License-Identifier: CC-BY-SA-3.0\nCreative Commons Attribution Share Alike 3.0 Unported\nCanonical Full Text: https://creativecommons.org/licenses/by-sa/3.0/legalcode\nSPDX Reference: https://spdx.org/licenses/CC-BY-SA-3.0.html\n",
  "CC-BY-SA-4.0":
    "SPDX-License-Identifier: CC-BY-SA-4.0\nCreative Commons Attribution Share Alike 4.0 International\nCanonical Full Text: https://creativecommons.org/licenses/by-sa/4.0/legalcode.txt\nSPDX Reference: https://spdx.org/licenses/CC-BY-SA-4.0.html\n",
  MIT:
    "SPDX-License-Identifier: MIT\nMIT License\nSPDX Reference: https://spdx.org/licenses/MIT.html\n",
  "BSD-2-Clause":
    "SPDX-License-Identifier: BSD-2-Clause\nBSD 2-Clause \"Simplified\" License\nSPDX Reference: https://spdx.org/licenses/BSD-2-Clause.html\n",
  "GPL-3.0-or-later":
    "SPDX-License-Identifier: GPL-3.0-or-later\nGNU General Public License v3.0 or later\nCanonical Full Text: https://www.gnu.org/licenses/gpl-3.0.txt\n",
  "LGPL-3.0-or-later":
    "SPDX-License-Identifier: LGPL-3.0-or-later\nGNU Lesser General Public License v3.0 or later\nCanonical Full Text: https://www.gnu.org/licenses/lgpl-3.0.txt\n",
};

export function buildReuseLicenseTexts(
  spdxIds: Iterable<string>,
  customLicenseTexts?: Record<string, string>,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawId of spdxIds) {
    const id = rawId.trim();
    if (!id || id === "Unknown") continue;
    const safeName = id.replace(/[^A-Za-z0-9._+-]/g, "_");
    result[safeName] =
      customLicenseTexts?.[safeName] ??
      customLicenseTexts?.[id] ??
      CANONICAL_REUSE_LICENSE_HEADERS[id] ??
      `SPDX-License-Identifier: ${id}\nReference: https://spdx.org/licenses/${encodeURIComponent(id)}.html\n`;
  }
  return result;
}

export interface AlbumTrackSummary {
  id: string;
  title: string;
  artist: string;
  bpm: number;
  genreTags: string[];
  opennessBadge: string;
  theoryAnnotatedBadge: boolean;
  requiresShareAlikeTag: boolean;
  masterLicense: string;
  trackHref: string;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export async function listZipEntries(zipBytes: Uint8Array): Promise<string[]> {
  const loaded = await JSZip.loadAsync(zipBytes);
  return Object.keys(loaded.files);
}

/**
 * Compiles a static Album / Catalog Index HTML page listing multiple Open Music Showcase tracks.
 */
export function compileAlbumShowcaseIndex(params: {
  albumTitle: string;
  albumSubtitle?: string;
  tracks: AlbumTrackSummary[];
}): string {
  const cardsHtml = params.tracks
    .map(
      (t) => `<a class="track-card" data-badge="${escapeHtml(t.opennessBadge)}" data-theory="${t.theoryAnnotatedBadge ? "1" : "0"}" href="${escapeHtml(t.trackHref)}">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
          <div>
            <div style="font-size:18px;font-weight:700;color:#f8fafc">${escapeHtml(t.title)}</div>
            <div style="font-size:13px;color:#94a3b8">${escapeHtml(t.artist)} · ${t.bpm} BPM · ${escapeHtml(t.genreTags.join(" / ") || "Open Music")}</div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <span class="badge">${escapeHtml(t.opennessBadge)}</span>
            ${t.requiresShareAlikeTag ? `<span class="badge" style="color:#f59e0b">ShareAlike</span>` : ""}
            ${t.theoryAnnotatedBadge ? `<span class="badge" style="color:#a855f7">Theory Annotated</span>` : ""}
            <span class="badge">${escapeHtml(t.masterLicense)}</span>
          </div>
        </div>
      </a>`,
    )
    .join("\n");

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(params.albumTitle)} — 开源音乐专辑目录</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0b0f19; color: #f1f5f9; padding: 40px 20px; margin: 0; }
    .wrap { max-width: 960px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
    .filter-bar { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    .filter-btn { padding: 5px 12px; border-radius: 999px; border: 1px solid #263454; background: #131b2e; color: #cbd5e1; font-size: 12px; cursor: pointer; }
    .filter-btn.active { border-color: #38bdf8; color: #38bdf8; background: #19233c; }
    .track-card { display: block; text-decoration: none; background: #131b2e; border: 1px solid #263454; border-radius: 14px; padding: 20px; transition: 0.15s; }
    .track-card:hover { border-color: #38bdf8; transform: translateY(-2px); }
    .badge { padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; background: #19233c; border: 1px solid #263454; color: #38bdf8; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>💿 ${escapeHtml(params.albumTitle)} (${params.tracks.length} 首曲目)</h1>
    <p style="color:#94a3b8;margin-top:-8px">${escapeHtml(params.albumSubtitle || "零数据库静态开源音乐展厅 · 支持分轨 Opus 同步 Solo/Mute 与自由派乐理解剖")}</p>
    <div class="filter-bar" id="albumFilterBar">
      <button class="filter-btn active" data-filter="all">全部 (${params.tracks.length})</button>
      <button class="filter-btn" data-filter="100% Reproducible">🥇 100% Reproducible</button>
      <button class="filter-btn" data-filter="Open Stems">🥈 Open Stems</button>
      <button class="filter-btn" data-filter="theory">🎼 Theory Annotated</button>
    </div>
    <div id="albumTrackList" style="display:flex;flex-direction:column;gap:14px">
      ${cardsHtml}
    </div>
  </div>
  <script>
    const filterBtns = document.querySelectorAll('.filter-btn');
    const trackCards = document.querySelectorAll('.track-card');
    filterBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        filterBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const mode = btn.getAttribute('data-filter');
        trackCards.forEach(card => {
          const badge = card.getAttribute('data-badge') || '';
          const theory = card.getAttribute('data-theory');
          const show =
            mode === 'all' ||
            (mode === 'theory'
              ? theory === '1'
              : mode === '100% Reproducible'
                ? badge.includes('Reproducible')
                : badge === mode);
          card.style.display = show ? 'block' : 'none';
        });
      });
    });
  </script>
</body>
</html>`;
}

/**
 * Compiles a zero-database, Faircamp-inspired static Open Music Showcase page
 * featuring Multitrack Opus Solo/Mute Mixer, synchronized Liberal Music Theory anatomy view,
 * BOM transparency card, one-click TASL citation copy, and standardized self-contained
 * Master / Open Stems / 100% Reproducible Source ZIP archives with REUSE LICENSES/.
 */
export async function compileSingleTrackShowcase(
  input: ShowcaseBuildInput,
): Promise<ShowcaseBuildArtifacts> {
  const theory = analyzeProjectTheory(input.project);
  const { midiBytes, noteUuidMap } = exportProjectToMidi(input.project);

  // Enforce strict no-MP3 rule for multitrack preview (P1-6 / Module 4)
  for (const st of input.stemPreviewTracks ?? []) {
    if (st.audioFile.toLowerCase().endsWith(".mp3")) {
      throw new Error(`MP3 format is prohibited for multitrack stem sync (${st.audioFile}); use Opus or WAV.`);
    }
  }

  // Enforce strict no-plugin-binary rule across all packaged files (PRD §2.4 & §5)
  assertNoBundledPluginBinaries([
    ...(input.openStemFiles ?? []).map((f) => `stems/${f.fileName}`),
    ...(input.reproducibleSourceFiles ?? []).map((f) => f.relativePath),
  ]);

  const spdxSet = new Set<string>([
    input.lock.chosenProjectLicenses.master,
    input.lock.chosenProjectLicenses.composition,
  ]);
  if (input.lock.chosenProjectLicenses.defaultStem) {
    spdxSet.add(input.lock.chosenProjectLicenses.defaultStem);
  }
  for (const stem of input.lock.stems) {
    if (stem.publishAsOpenStem && stem.chosenLicense) {
      spdxSet.add(stem.chosenLicense);
    }
  }
  for (const asset of input.lock.assets) {
    if (asset.category !== "Commercial-Mix-Only" && asset.category !== "Unknown") {
      spdxSet.add(asset.spdx);
    }
  }
  const reuseLicenseFiles = buildReuseLicenseTexts(spdxSet, input.customLicenseTexts);

  // Build readable Markdown terms snapshot files for all Voicebank-Custom assets
  const voicebankDisclosures = input.bomReport.voicebankDisclosures ?? [];
  const voicebankSnapshotFiles: Record<string, string> = {};
  const blockedVoicebankAssetIds = new Set<string>();
  for (const vb of voicebankDisclosures) {
    const safeAssetId = vb.assetId.replace(/[^A-Za-z0-9._-]+/g, "_");
    voicebankSnapshotFiles[`voicebank-${safeAssetId}-terms.md`] = vb.readableSnapshotMarkdown;
    if (vb.dryStemPolicyStatus !== "allowed-explicit") {
      blockedVoicebankAssetIds.add(vb.assetId);
    }
  }

  const rootLicenseNotice =
    input.licenseText ||
    `Composition License: ${input.lock.chosenProjectLicenses.composition}\nMaster Audio License: ${input.lock.chosenProjectLicenses.master}\nOpenness Badge: ${input.bomReport.opennessBadge}\nSee LICENSES/ for SPDX license texts, Voicebank-Custom terms snapshots, and CREDITS.md for per-deliverable TASL attributions.\n`;

  const injectCommonComplianceDocs = (targetZip: JSZip, subsetSpdx?: string[]) => {
    targetZip.file("CREDITS.md", input.creditsMarkdown);
    targetZip.file("LICENSE.txt", rootLicenseNotice);
    const chosenMap = subsetSpdx
      ? buildReuseLicenseTexts(subsetSpdx, input.customLicenseTexts)
      : reuseLicenseFiles;
    for (const [safeSpdx, text] of Object.entries(chosenMap)) {
      targetZip.file(`LICENSES/${safeSpdx}.txt`, text);
    }
    for (const [snapFile, snapMd] of Object.entries(voicebankSnapshotFiles)) {
      targetZip.file(`LICENSES/${snapFile}`, snapMd);
    }
  };

  // 1. Master Self-Contained Archive (master-pack.zip)
  const masterZip = new JSZip();
  injectCommonComplianceDocs(masterZip, [input.lock.chosenProjectLicenses.master]);
  if (input.masterAudioBytes) {
    masterZip.file(`master/${input.masterAudioBytes.fileName}`, input.masterAudioBytes.data);
  }
  const masterPackageZipBytes = await masterZip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  // 2. Open Stems & Theory Archive (open-pack.zip)
  const zip = new JSZip();
  injectCommonComplianceDocs(zip);
  zip.file("project.omp.json", JSON.stringify(input.project, null, 2));
  zip.file("assets.lock.json", JSON.stringify(input.lock, null, 2));
  zip.file("handoff/arrangement.mid", midiBytes);
  zip.file("handoff/note-uuid-map.json", JSON.stringify(noteUuidMap, null, 2));

  // Enforce dry-stem default protection when packaging open-pack.zip
  const stemDeclByFile = new Map(input.lock.stems.map((s) => [s.fileName, s]));
  if (input.openStemFiles && input.bomReport.canPublishOpenStems) {
    for (const stem of input.openStemFiles) {
      const decl = stemDeclByFile.get(stem.fileName);
      if (decl && !decl.publishAsOpenStem) continue;
      if (decl && decl.sourceAssetIds.some((aid) => blockedVoicebankAssetIds.has(aid))) continue;
      zip.file(`stems/${stem.fileName}`, stem.data);
    }
  }

  const openPackageZipBytes = await zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  // 3. 100% Reproducible Source Archive (reproducible-source.zip)
  const isReproducibleTier =
    input.bomReport.opennessBadge === "100% Reproducible" ||
    input.bomReport.opennessBadge === "Reproducible (External Voicebank Required)";

  let reproducibleSourceZipBytes: Uint8Array | null = null;
  if (isReproducibleTier) {
    const reproZip = new JSZip();
    injectCommonComplianceDocs(reproZip);
    reproZip.file("project.omp.json", JSON.stringify(input.project, null, 2));
    reproZip.file("assets.lock.json", JSON.stringify(input.lock, null, 2));
    reproZip.file("build/bom-report.json", JSON.stringify(input.bomReport, null, 2));
    if (input.qcReportJson) {
      reproZip.file("build/qc-report.json", input.qcReportJson);
    }
    reproZip.file("handoff/arrangement.mid", midiBytes);
    reproZip.file("handoff/note-uuid-map.json", JSON.stringify(noteUuidMap, null, 2));

    for (const srcFile of input.reproducibleSourceFiles ?? []) {
      const cleanRel = srcFile.relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
      reproZip.file(cleanRel, srcFile.data);
    }

    const reproManifest = {
      manifestVersion: "0.1.0",
      generatedAt: new Date().toISOString(),
      projectId: input.project.id,
      opennessBadge: input.bomReport.opennessBadge,
      dawEngine: input.lock.dawEngine ?? null,
      requiredOpenPlugins: input.lock.plugins.map((p) => ({
        id: p.id,
        name: p.name,
        format: p.format,
        version: p.version ?? null,
        spdx: p.spdx,
        sourceUrl: p.sourceUrl ?? null,
        bundledBinaryIncluded: false,
      })),
      externalVoicebanks: voicebankDisclosures.map((vb) => {
        const safeAssetId = vb.assetId.replace(/[^A-Za-z0-9._-]+/g, "_");
        return {
          assetId: vb.assetId,
          title: vb.title,
          author: vb.author,
          engine: vb.engine ?? null,
          sourceUrl: vb.sourceUrl,
          allowsCommercial: vb.allowsCommercial,
          requiresAttribution: vb.requiresAttribution,
          contentRestrictions: vb.contentRestrictions,
          allowsDryStem: vb.allowsDryStem,
          prohibitsAiTraining: vb.prohibitsAiTraining,
          dryStemPolicyStatus: vb.dryStemPolicyStatus,
          termsSnapshotFile: `LICENSES/voicebank-${safeAssetId}-terms.md`,
        };
      }),
      verificationStandard: {
        method: "phase-inversion-null-test",
        nullTestThresholdDb: -60,
        masterPcmSha256: input.masterPcmSha256 ?? null,
      },
    };
    reproZip.file("reproducibility-manifest.json", JSON.stringify(reproManifest, null, 2));

    reproducibleSourceZipBytes = await reproZip.generateAsync({
      type: "uint8array",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    });
  }

  const basePrefix = input.storageBaseUrl
    ? input.storageBaseUrl.replace(/\/+$/, "") + "/"
    : "";
  const audioSrc = `${basePrefix}${input.masterPreviewAudioFile}`;
  const masterZipDownloadHref = `${basePrefix}downloads/${input.project.id}-master-pack.zip`;
  const zipDownloadHref = `${basePrefix}downloads/${input.project.id}-open-pack.zip`;
  const reproZipDownloadHref = `${basePrefix}downloads/${input.project.id}-reproducible-source.zip`;

  const ROLE_BUS_LABELS: Record<string, string> = {
    drums: "🥁 鼓组总线 (Drums)",
    bass: "🎸 贝斯总线 (Bass)",
    harmony: "🎹 和声总线 (Harmony)",
    melody: "🎵 旋律总线 (Melody)",
    vocal: "🎤 人声总线 (Vocal)",
    fx: "✨ 氛围音效 (FX)",
    bus: "🎚️ 编组总线 (Bus)",
  };

  const resolvedStemTracks = (input.stemPreviewTracks ?? []).map((st) => {
    const preSkipSamples = st.preSkipSamples ?? 0;
    return {
      ...st,
      preSkipSamples,
      preSkipSeconds: Number((preSkipSamples / 48000).toFixed(6)),
      resolvedUrl: `${basePrefix}${st.audioFile}`,
    };
  });

  const busGroupMap = new Map<string, ShowcaseBusGroup>();
  for (const st of resolvedStemTracks) {
    const role = st.layerRole || "bus";
    let grp = busGroupMap.get(role);
    if (!grp) {
      grp = {
        role,
        label: ROLE_BUS_LABELS[role] ?? `🎚️ ${role} 总线`,
        stemIds: [],
      };
      busGroupMap.set(role, grp);
    }
    grp.stemIds.push(st.id);
  }
  const busGroups = [...busGroupMap.values()];

  const totalTicks = input.project.sections.reduce((acc, s) => {
    const beats = s.timeSignature[0] * (4 / s.timeSignature[1]);
    return acc + Math.round(input.project.ppq * beats) * s.barCount;
  }, 0);
  const totalSeconds = (totalTicks / input.project.ppq) * (60 / input.project.bpm);

  const taslCopySnippet = `${input.project.title} by ${input.project.artist} — Licensed under ${input.lock.chosenProjectLicenses.master} (${input.bomReport.opennessBadge}).`;

  const payload = {
    project: input.project,
    theory,
    bomReport: input.bomReport,
    qcSummary: input.qcSummary ?? null,
    totalTicks,
    totalSeconds,
    waveformPeaks: input.waveformPeaks ?? [],
    busGroups,
    stemTracks: resolvedStemTracks,
    taslCopySnippet,
  };
  const showcaseDataJson = JSON.stringify(payload, null, 2);
  const safeInlineJson = JSON.stringify(payload).replace(/</g, "\\u003c");

  const badgeColor =
    input.bomReport.opennessBadge === "100% Reproducible"
      ? "#10b981"
      : input.bomReport.opennessBadge === "Reproducible (External Voicebank Required)"
        ? "#a855f7"
        : input.bomReport.opennessBadge === "Open Stems"
          ? "#38bdf8"
          : "#f59e0b";

  const voicebankDisclosureHtml =
    voicebankDisclosures.length > 0
      ? `<div style="margin-top:18px;padding:16px;border-radius:12px;background:var(--card-alt);border:1px solid var(--border)">
          <h3 style="font-size:15px;margin-bottom:8px">🎤 虚拟歌手声库条款快照与干声保护 (Voicebank-Custom)</h3>
          ${
            input.bomReport.opennessBadge === "Reproducible (External Voicebank Required)"
              ? `<p style="font-size:12.5px;color:#c084fc;margin-bottom:10px">ℹ️ 本作品评定为 <strong>Reproducible (External Voicebank Required)</strong>：伴奏工程与开源插件完全可复现，人声重渲染需由复现者自行按原条款安装外部虚拟歌手声库。</p>`
              : ""
          }
          <table>
            <thead>
              <tr><th>声库</th><th>商用</th><th>署名</th><th>题材限制</th><th>独立干声公开</th><th>禁 AI 训练</th></tr>
            </thead>
            <tbody>
              ${voicebankDisclosures
                .map(
                  (vb) => `<tr>
                    <td><strong>${escapeHtml(vb.title)}</strong>${vb.engine ? ` <span style="color:var(--muted)">(${escapeHtml(vb.engine)})</span>` : ""}</td>
                    <td>${vb.allowsCommercial ? "✅ 允许" : "⛔ 禁止/未明示"}</td>
                    <td>${vb.requiresAttribution ? escapeHtml(vb.attributionText || "必须署名") : "免署名"}</td>
                    <td>${escapeHtml(vb.contentRestrictions.length > 0 ? vb.contentRestrictions.join("；") : "无额外限制")}</td>
                    <td style="color:${vb.dryStemPolicyStatus === "allowed-explicit" ? "#10b981" : "#f59e0b"};font-weight:600">${vb.dryStemPolicyStatus === "allowed-explicit" ? "✅ 条款明示放行" : "🛡️ 默认保护拦截（不随 CC 干声放出）"}</td>
                    <td>${vb.prohibitsAiTraining ? "🛡️ 禁止用于 AI 训练" : "允许"}</td>
                  </tr>`,
                )
                .join("")}
            </tbody>
          </table>
          ${voicebankDisclosures
            .map(
              (vb) => `<details style="margin-top:10px">
                <summary style="cursor:pointer;font-size:12.5px;color:var(--sky)">📄 查看《${escapeHtml(vb.title)}》可读条款快照（抓取于 ${escapeHtml(vb.snapshotAt)}）</summary>
                <pre style="margin-top:8px;padding:12px;border-radius:8px;background:#090d16;color:var(--text);font-size:12px;white-space:pre-wrap;overflow-x:auto">${escapeHtml(vb.readableSnapshotMarkdown)}</pre>
              </details>`,
            )
            .join("")}
        </div>`
      : "";

  const indexHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(input.project.title)} — 开源音乐展厅</title>
  <style>
    :root {
      --bg: #0b0f19;
      --card: #131b2e;
      --card-alt: #19233c;
      --border: #263454;
      --text: #f1f5f9;
      --muted: #94a3b8;
      --emerald: #10b981;
      --sky: #38bdf8;
      --amber: #f59e0b;
      --violet: #a855f7;
      --rose: #f43f5e;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
      background: radial-gradient(circle at top right, #172554 0%, var(--bg) 55%);
      color: var(--text);
      line-height: 1.6;
      padding: 32px 20px 64px;
    }
    .container { max-width: 1080px; margin: 0 auto; display: flex; flex-direction: column; gap: 24px; }
    .card {
      background: rgba(19, 27, 46, 0.92);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 24px;
      box-shadow: 0 12px 32px rgba(0,0,0,0.35);
    }
    .hero { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 20px; align-items: flex-start; }
    h1 { font-size: 28px; font-weight: 700; letter-spacing: -0.02em; }
    .subtitle { color: var(--muted); font-size: 15px; margin-top: 4px; }
    .badges { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
    .badge {
      display: inline-flex; align-items: center; gap: 6px;
      padding: 4px 12px; border-radius: 999px; font-size: 12px; font-weight: 600;
      background: var(--card-alt); border: 1px solid var(--border);
    }
    .badge-primary { border-color: ${badgeColor}; color: ${badgeColor}; background: rgba(16,185,129,0.1); }
    .btn {
      display: inline-flex; align-items: center; gap: 8px;
      padding: 9px 16px; border-radius: 10px; font-weight: 600; font-size: 13px;
      text-decoration: none; cursor: pointer; border: 1px solid var(--border);
      background: var(--card-alt); color: var(--text); transition: 0.15s ease;
    }
    .btn:hover { border-color: var(--sky); }
    .btn-download { background: linear-gradient(135deg, #0284c7, #2563eb); border: none; }
    .bus-bar { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
    .bus-chip {
      display: inline-flex; align-items: center; gap: 6px;
      padding: 5px 10px; border-radius: 8px; background: #0f172a; border: 1px solid var(--border); font-size: 12px;
    }
    .stem-mixer { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
    .stem-row {
      display: grid; grid-template-columns: 220px 110px 1fr; gap: 12px; align-items: center;
      padding: 8px 12px; border-radius: 10px; background: var(--card-alt); border: 1px solid var(--border);
    }
    .sm-btn {
      padding: 3px 9px; border-radius: 6px; border: 1px solid var(--border);
      background: #0f172a; color: var(--muted); font-size: 12px; font-weight: 700; cursor: pointer;
    }
    .sm-btn.solo-on { background: var(--amber); color: #090d16; border-color: var(--amber); }
    .sm-btn.mute-on { background: var(--rose); color: #fff; border-color: var(--rose); }
    .section-strip { display: grid; grid-auto-flow: column; gap: 4px; margin-top: 10px; }
    .sec-block {
      background: var(--card-alt); border: 1px solid var(--border);
      border-radius: 8px; padding: 6px 10px; font-size: 12px; color: var(--muted);
    }
    .chord-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 10px; margin-top: 12px; }
    .chord-card {
      background: var(--card-alt); border: 1px solid var(--border); border-radius: 10px;
      padding: 10px 12px; cursor: pointer; transition: 0.15s;
    }
    .chord-card.active { border-color: var(--sky); box-shadow: 0 0 0 2px rgba(56,189,248,0.28); background: #1e293b; }
    .chord-sym { font-size: 17px; font-weight: 700; }
    .chord-roman { font-size: 12px; color: var(--sky); font-weight: 600; }
    .chord-fn { font-size: 11px; color: var(--muted); margin-top: 4px; }
    .roll-wrap { overflow-x: auto; margin-top: 14px; border: 1px solid var(--border); border-radius: 12px; background: #090d16; padding: 12px; }
    canvas.roll-canvas { display: block; width: 100%; height: 180px; }
    .legend { display: flex; flex-wrap: wrap; gap: 14px; font-size: 12px; color: var(--muted); margin-top: 10px; }
    .dot { width: 10px; height: 10px; border-radius: 50%; display: inline-block; margin-right: 5px; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
    th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-weight: 600; }
    .disclaimer { font-size: 12px; color: var(--muted); border-top: 1px solid var(--border); padding-top: 14px; margin-top: 12px; }
    #noteTooltip {
      min-height: 38px; margin-top: 10px; padding: 8px 12px; border-radius: 8px;
      background: var(--card-alt); font-size: 13px; color: var(--text);
    }
  </style>
</head>
<body>
  <div class="container">
    <section class="card hero">
      <div>
        <div style="margin-bottom:6px"><a href="album.html" style="color:var(--sky);font-size:13px;text-decoration:none">← 返回开源专辑目录</a></div>
        <h1>${escapeHtml(input.project.title)}</h1>
        <p class="subtitle">${escapeHtml(input.project.artist)} · ${input.project.bpm} BPM · ${escapeHtml(input.project.description)}</p>
        <div class="badges">
          <span class="badge badge-primary">🏅 开源等级：${escapeHtml(input.bomReport.opennessBadge)}</span>
          ${input.bomReport.requiresShareAlikeTag ? `<span class="badge" style="color:#f59e0b;border-color:#f59e0b">🔁 ShareAlike 相同方式共享</span>` : ""}
          ${input.bomReport.theoryAnnotatedBadge ? `<span class="badge" style="color:#a855f7;border-color:#a855f7">🎼 Theory Annotated 自由派乐理解剖</span>` : ""}
          <span class="badge">母带协议：${escapeHtml(input.lock.chosenProjectLicenses.master)}</span>
          ${
            input.qcSummary
              ? `<span class="badge">🎚️ QC：${input.qcSummary.integratedLufs != null ? `${input.qcSummary.integratedLufs.toFixed(1)} LUFS` : "PCM Verified"}${input.qcSummary.plrLu != null ? ` · PLR ${input.qcSummary.plrLu.toFixed(1)} LU` : ""} · 偏移 ${input.qcSummary.stemAlignmentOffsetSamples} smp</span>`
              : ""
          }
        </div>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <button class="btn" id="copyTaslBtn">📋 复制 TASL 署名</button>
        <a class="btn" href="${escapeHtml(masterZipDownloadHref)}" download>🎧 母带包 (.zip)</a>
        <a class="btn btn-download" href="${escapeHtml(zipDownloadHref)}" download>📦 开源分轨与 MIDI 包 (.zip)</a>
        ${
          reproducibleSourceZipBytes
            ? `<a class="btn" style="border-color:#10b981;color:#10b981" href="${escapeHtml(reproZipDownloadHref)}" download>🥇 可复现源码包 (.zip)</a>`
            : ""
        }
      </div>
    </section>

    <section class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
        <h2 style="font-size:17px">🎚️ 母带与多轨 Opus 同步混音试听台 (Solo / Mute)</h2>
        ${
          resolvedStemTracks.length > 0
            ? `<div style="display:flex;gap:8px">
                 <button class="btn" id="stemPlayToggle">▶ 同步播放全部分轨 (${resolvedStemTracks.length} 轨 Opus)</button>
                 <button class="btn" id="stemResetBtn">重置 Solo/Mute</button>
               </div>`
            : ""
        }
      </div>
      <div style="margin-top:10px">
        <div style="font-size:12px;color:var(--muted);margin-bottom:4px">混音母带参考流：</div>
        <audio id="masterAudio" controls preload="metadata" src="${escapeHtml(audioSrc)}" style="width:100%;height:38px"></audio>
      </div>
      <div id="syncEngineNotice" style="font-size:11px;color:var(--muted);margin-top:8px"></div>
      <div class="bus-bar" id="busGroupBar"></div>
      <div class="stem-mixer" id="stemMixer"></div>
      <div class="section-strip" id="sectionStrip"></div>
    </section>

    <section class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <h2 style="font-size:17px">🎼 自由派乐理解剖视图（点击和弦可跳转播放）</h2>
        <a href="https://music-theory.aizcutei.com/" target="_blank" rel="noopener noreferrer" style="color:var(--sky);font-size:13px">参考理论体系：《自由派音乐理论》(SoundQuest) ↗</a>
      </div>
      <div class="chord-grid" id="chordGrid"></div>
      <div class="roll-wrap">
        <canvas class="roll-canvas" id="melodyCanvas" width="980" height="180"></canvas>
      </div>
      <div class="legend">
        <span><i class="dot" style="background:#10b981"></i>和弦核音 (Chord Tone · 稳定)</span>
        <span><i class="dot" style="background:#38bdf8"></i>可用张力音 (Tension · 色彩)</span>
        <span><i class="dot" style="background:#f59e0b"></i>避免摩擦音 (Avoid · 强解决倾向)</span>
        <span><i class="dot" style="background:#a855f7"></i>离调/借用变化音 (Chromatic/Borrowed)</span>
      </div>
      <div id="noteTooltip">💡 移动鼠标悬停于上方旋律音符块，即可查看「调主音音级 × 当拍和弦度数 × 解决倾向」双轴分析。</div>
    </section>

    <section class="card">
      <h2 style="font-size:17px">🛡️ 开源音频 BOM 与许可证透明度清单</h2>
      <table>
        <thead>
          <tr><th>交付物</th><th>授予协议</th><th>ShareAlike</th><th>溯源与传染链</th></tr>
        </thead>
        <tbody>
          ${input.bomReport.deliverables
            .map(
              (d) => `<tr>
                <td>${escapeHtml(d.label)}</td>
                <td><code>${escapeHtml(d.chosenLicense ?? "-")}</code></td>
                <td>${d.requiresShareAlike ? "是" : "否"}</td>
                <td>${escapeHtml(d.taintSources.length ? d.taintSources.join("；") : "作者原创 (Own-Original)")}</td>
              </tr>`,
            )
            .join("")}
        </tbody>
      </table>
      ${voicebankDisclosureHtml}
      <p class="disclaimer">${escapeHtml(input.bomReport.disclaimer)}</p>
    </section>
  </div>

  <script id="showcase-data" type="application/json">${safeInlineJson}</script>
  <script>
    const data = JSON.parse(document.getElementById('showcase-data').textContent);
    const masterAudio = document.getElementById('masterAudio');
    const copyBtn = document.getElementById('copyTaslBtn');
    copyBtn.addEventListener('click', async () => {
      await navigator.clipboard.writeText(data.taslCopySnippet);
      copyBtn.textContent = '✅ 已复制署名文本';
      setTimeout(() => { copyBtn.textContent = '📋 复制 TASL 署名'; }, 2000);
    });

    // Multitrack Synchronized Opus Stem Mixer (WebAudio Hardware Clock + RFC 7845 pre-skip compensation + Bus Grouping + HTMLAudio Safari/file:// fallback)
    const busGroupBar = document.getElementById('busGroupBar');
    const stemMixer = document.getElementById('stemMixer');
    const syncNotice = document.getElementById('syncEngineNotice');
    const testAudio = document.createElement('audio');
    const opusNativeOk = Boolean(testAudio.canPlayType && testAudio.canPlayType('audio/ogg; codecs="opus"'));

    const busStates = (data.busGroups || []).map(grp => {
      const chip = document.createElement('div');
      chip.className = 'bus-chip';
      const lbl = document.createElement('span');
      lbl.textContent = grp.label + ' (' + grp.stemIds.length + ')';
      const sBtn = document.createElement('button');
      sBtn.className = 'sm-btn';
      sBtn.textContent = 'S';
      const mBtn = document.createElement('button');
      mBtn.className = 'sm-btn';
      mBtn.textContent = 'M';
      chip.appendChild(lbl);
      chip.appendChild(sBtn);
      chip.appendChild(mBtn);
      if (busGroupBar) busGroupBar.appendChild(chip);
      const bState = { role: grp.role, solo: false, muted: false, sBtn, mBtn };
      sBtn.addEventListener('click', () => {
        bState.solo = !bState.solo;
        sBtn.classList.toggle('solo-on', bState.solo);
        applyStemGains();
      });
      mBtn.addEventListener('click', () => {
        bState.muted = !bState.muted;
        mBtn.classList.toggle('mute-on', bState.muted);
        applyStemGains();
      });
      return bState;
    });
    const busByRole = new Map(busStates.map(b => [b.role, b]));

    const stemStates = (data.stemTracks || []).map(st => {
      const elAudio = new Audio(st.resolvedUrl);
      elAudio.preload = 'metadata';
      const row = document.createElement('div');
      row.className = 'stem-row';

      const titleDiv = document.createElement('div');
      titleDiv.style.fontSize = '13px';
      titleDiv.style.fontWeight = '600';
      const preSkipBadge = st.preSkipSamples > 0 ? ' · pre-skip ' + st.preSkipSamples + ' smp' : '';
      titleDiv.innerHTML = st.label + ' <span style="color:#94a3b8;font-weight:400;font-size:11px">[' + st.layerRole + preSkipBadge + ']</span>';

      const btnWrap = document.createElement('div');
      btnWrap.style.display = 'flex';
      btnWrap.style.gap = '6px';
      const soloBtn = document.createElement('button');
      soloBtn.className = 'sm-btn';
      soloBtn.textContent = 'S';
      const muteBtn = document.createElement('button');
      muteBtn.className = 'sm-btn';
      muteBtn.textContent = 'M';
      btnWrap.appendChild(soloBtn);
      btnWrap.appendChild(muteBtn);

      const waveCanvas = document.createElement('canvas');
      waveCanvas.width = 480;
      waveCanvas.height = 28;
      waveCanvas.style.width = '100%';
      waveCanvas.style.height = '28px';
      const wctx = waveCanvas.getContext('2d');
      const peaks = st.waveformPeaks || [];
      wctx.fillStyle = '#38bdf8';
      peaks.forEach((p, idx) => {
        const x = (idx / Math.max(1, peaks.length)) * waveCanvas.width;
        const h = Math.max(2, p * 26);
        wctx.fillRect(x, 14 - h / 2, 3, h);
      });

      row.appendChild(titleDiv);
      row.appendChild(btnWrap);
      row.appendChild(waveCanvas);
      stemMixer.appendChild(row);

      const state = {
        st,
        elAudio,
        decodedBuffer: null,
        gainNode: null,
        sourceNode: null,
        solo: false,
        muted: false,
        soloBtn,
        muteBtn,
      };
      soloBtn.addEventListener('click', () => {
        state.solo = !state.solo;
        soloBtn.classList.toggle('solo-on', state.solo);
        applyStemGains();
      });
      muteBtn.addEventListener('click', () => {
        state.muted = !state.muted;
        muteBtn.classList.toggle('mute-on', state.muted);
        applyStemGains();
      });
      return state;
    });

    let webAudioCtx = null;
    let webAudioReady = false;
    let webAudioFailed = false;
    let stemsPlaying = false;
    let playOffsetSec = 0;
    let playStartCtxTime = 0;

    if (syncNotice && stemStates.length > 0) {
      syncNotice.textContent = '⏱️ 同步引擎：WebAudio 硬件时钟零偏移锁相 + Ogg Opus pre-skip 自动补偿' +
        (opusNativeOk ? '' : '（当前浏览器将使用兼容解码回退）');
    }

    function isStemAudible(s) {
      const bus = busByRole.get(s.st.layerRole);
      if (s.muted || (bus && bus.muted)) return false;
      const anySolo = busStates.some(b => b.solo) || stemStates.some(x => x.solo);
      if (!anySolo) return true;
      return Boolean(s.solo || (bus && bus.solo));
    }

    function applyStemGains() {
      stemStates.forEach(s => {
        const audible = isStemAudible(s);
        s.elAudio.muted = !audible;
        if (s.gainNode && webAudioCtx) {
          s.gainNode.gain.setTargetAtTime(audible ? 1 : 0, webAudioCtx.currentTime, 0.008);
        }
      });
    }

    async function ensureWebAudioDecoded() {
      if (webAudioReady) return true;
      if (webAudioFailed) return false;
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx || window.location.protocol === 'file:') {
        webAudioFailed = true;
        return false;
      }
      try {
        webAudioCtx = webAudioCtx || new Ctx();
        if (webAudioCtx.state === 'suspended') await webAudioCtx.resume();
        await Promise.all(stemStates.map(async s => {
          const resp = await fetch(s.st.resolvedUrl);
          if (!resp.ok) throw new Error('HTTP ' + resp.status);
          const arr = await resp.arrayBuffer();
          s.decodedBuffer = await webAudioCtx.decodeAudioData(arr);
          s.gainNode = webAudioCtx.createGain();
          s.gainNode.gain.value = isStemAudible(s) ? 1 : 0;
          s.gainNode.connect(webAudioCtx.destination);
        }));
        webAudioReady = true;
        return true;
      } catch {
        webAudioFailed = true;
        return false;
      }
    }

    function stopWebAudioSources() {
      stemStates.forEach(s => {
        if (s.sourceNode) {
          try { s.sourceNode.onended = null; s.sourceNode.stop(); s.sourceNode.disconnect(); } catch {}
          s.sourceNode = null;
        }
      });
    }

    function startWebAudioAt(offsetSec) {
      stopWebAudioSources();
      const clampedOffset = Math.max(0, Math.min(offsetSec, Math.max(0, data.totalSeconds - 0.01)));
      const when = webAudioCtx.currentTime + 0.03;
      playOffsetSec = clampedOffset;
      playStartCtxTime = when;

      stemStates.forEach((s, idx) => {
        const src = webAudioCtx.createBufferSource();
        src.buffer = s.decodedBuffer;
        src.connect(s.gainNode);
        // Compensate OpusHead pre-skip only if decoder did not already trim container pre-skip
        const unTrimmedPreSkip =
          s.st.preSkipSeconds > 0 && (s.decodedBuffer.duration - data.totalSeconds) >= s.st.preSkipSeconds * 0.8
            ? s.st.preSkipSeconds
            : 0;
        const bufOffset = Math.min(s.decodedBuffer.duration - 0.005, clampedOffset + unTrimmedPreSkip);
        src.start(when, Math.max(0, bufOffset));
        if (idx === 0) {
          src.onended = () => {
            if (stemsPlaying) {
              stemsPlaying = false;
              playOffsetSec = 0;
              if (stemToggle) stemToggle.textContent = '▶ 同步播放全部分轨 (' + stemStates.length + ' 轨 Opus)';
            }
          };
        }
        s.sourceNode = src;
      });
      applyStemGains();
    }

    async function pauseAllStems() {
      if (!stemsPlaying) return;
      if (webAudioReady && webAudioCtx) {
        playOffsetSec = Math.max(0, playOffsetSec + (webAudioCtx.currentTime - playStartCtxTime));
        stopWebAudioSources();
      } else {
        playOffsetSec = stemStates[0] ? (stemStates[0].elAudio.currentTime || 0) : 0;
        stemStates.forEach(s => s.elAudio.pause());
      }
      stemsPlaying = false;
      if (stemToggle) {
        stemToggle.textContent = '▶ 同步播放全部分轨 (' + stemStates.length + ' 轨 Opus)';
      }
    }

    async function playStemsFrom(targetSec) {
      masterAudio.pause();
      const okWebAudio = await ensureWebAudioDecoded();
      if (okWebAudio) {
        if (webAudioCtx.state === 'suspended') await webAudioCtx.resume();
        startWebAudioAt(targetSec);
      } else {
        stemStates.forEach(s => { s.elAudio.currentTime = targetSec; });
        applyStemGains();
        await Promise.all(stemStates.map(s => s.elAudio.play().catch(() => {})));
      }
      stemsPlaying = true;
      if (stemToggle) stemToggle.textContent = '⏸ 暂停分轨同步混音';
      requestAnimationFrame(syncTick);
    }

    const stemToggle = document.getElementById('stemPlayToggle');
    const stemReset = document.getElementById('stemResetBtn');
    if (stemToggle && stemStates.length > 0) {
      stemToggle.addEventListener('click', async () => {
        if (!stemsPlaying) {
          await playStemsFrom(playOffsetSec);
        } else {
          await pauseAllStems();
        }
      });
      stemStates[0].elAudio.addEventListener('ended', () => {
        if (!webAudioReady) {
          stemsPlaying = false;
          playOffsetSec = 0;
          stemToggle.textContent = '▶ 同步播放全部分轨 (' + stemStates.length + ' 轨 Opus)';
        }
      });
    }
    if (stemReset) {
      stemReset.addEventListener('click', () => {
        busStates.forEach(b => {
          b.solo = false; b.muted = false;
          b.sBtn.classList.remove('solo-on');
          b.mBtn.classList.remove('mute-on');
        });
        stemStates.forEach(s => {
          s.solo = false; s.muted = false;
          s.soloBtn.classList.remove('solo-on');
          s.muteBtn.classList.remove('mute-on');
        });
        applyStemGains();
      });
    }

    const secStrip = document.getElementById('sectionStrip');
    data.project.sections.forEach(sec => {
      const div = document.createElement('div');
      div.className = 'sec-block';
      div.style.gridColumn = 'span ' + sec.barCount;
      div.textContent = sec.name + ' (' + sec.keyTonic + ' ' + sec.keyMode + ' · ' + sec.barCount + '小节)';
      secStrip.appendChild(div);
    });

    const chordGrid = document.getElementById('chordGrid');
    const chordEls = data.theory.chords.map(ch => {
      const el = document.createElement('div');
      el.className = 'chord-card';
      el.innerHTML = '<div class="chord-sym">' + ch.symbol + '</div>' +
        '<div class="chord-roman">' + ch.romanNumeral + ' · ' + ch.functionKind + '</div>' +
        '<div class="chord-fn">' + ch.functionSummary + '</div>';
      el.addEventListener('click', () => {
        const secTime = (ch.startTick / data.project.ppq) * (60 / data.project.bpm);
        if (stemsPlaying && stemStates.length > 0) {
          void playStemsFrom(secTime);
        } else {
          masterAudio.currentTime = secTime;
          masterAudio.play().catch(() => {});
        }
      });
      chordGrid.appendChild(el);
      return { el, ch };
    });

    const canvas = document.getElementById('melodyCanvas');
    const ctx = canvas.getContext('2d');
    const tooltip = document.getElementById('noteTooltip');
    const roleColors = {
      'chord-tone': '#10b981',
      'available-tension': '#38bdf8',
      'avoid-note': '#f59e0b',
      'chromatic-borrowed': '#a855f7'
    };
    const notes = data.theory.melodyNotes;
    const minMidi = notes.length ? Math.min(...notes.map(n => n.midi)) - 3 : 60;
    const maxMidi = notes.length ? Math.max(...notes.map(n => n.midi)) + 3 : 84;

    function drawRoll(playTick) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const total = Math.max(1, data.totalTicks);
      ctx.strokeStyle = '#1e293b';
      for (let t = 0; t <= total; t += data.project.ppq * 4) {
        const x = (t / total) * canvas.width;
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke();
      }
      const pitchSpan = Math.max(12, maxMidi - minMidi);
      notes.forEach(n => {
        const x = (n.startTick / total) * canvas.width;
        const w = Math.max(6, (n.durationTicks / total) * canvas.width - 2);
        const y = canvas.height - ((n.midi - minMidi + 1) / pitchSpan) * (canvas.height - 20) - 10;
        ctx.fillStyle = roleColors[n.chordRole] || '#38bdf8';
        ctx.beginPath();
        ctx.roundRect(x, y, w, 12, 4);
        ctx.fill();
      });
      if (playTick >= 0) {
        const px = (playTick / total) * canvas.width;
        ctx.strokeStyle = '#f43f5e';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, canvas.height); ctx.stroke();
        ctx.lineWidth = 1;
      }
    }

    canvas.addEventListener('mousemove', (e) => {
      const rect = canvas.getBoundingClientRect();
      const mx = (e.clientX - rect.left) * (canvas.width / rect.width);
      const my = (e.clientY - rect.top) * (canvas.height / rect.height);
      const total = Math.max(1, data.totalTicks);
      const pitchSpan = Math.max(12, maxMidi - minMidi);
      const hit = notes.find(n => {
        const x = (n.startTick / total) * canvas.width;
        const w = Math.max(6, (n.durationTicks / total) * canvas.width - 2);
        const y = canvas.height - ((n.midi - minMidi + 1) / pitchSpan) * (canvas.height - 20) - 10;
        return mx >= x && mx <= x + w && my >= y - 3 && my <= y + 15;
      });
      if (hit) {
        tooltip.textContent = '🎵 ' + hit.pitchName + ' (当拍和弦 ' + (hit.activeChordSymbol || '-') + ') | 调内音级: ' +
          hit.keyScaleDegree + ' · 弦上度数: ' + hit.chordIntervalDegree + ' · 倾向: ' + hit.gravitation +
          ' — ' + hit.explanation + (hit.resolutionHint ? ' [' + hit.resolutionHint + ']' : '');
      }
    });

    function getActiveTimeSec() {
      if (stemsPlaying && stemStates.length > 0) {
        if (webAudioReady && webAudioCtx) {
          return Math.max(0, playOffsetSec + (webAudioCtx.currentTime - playStartCtxTime));
        }
        const lead = stemStates[0].elAudio.currentTime;
        for (let i = 1; i < stemStates.length; i++) {
          if (Math.abs(stemStates[i].elAudio.currentTime - lead) > 0.025) {
            stemStates[i].elAudio.currentTime = lead;
          }
        }
        return lead;
      }
      return masterAudio.currentTime;
    }

    function syncTick() {
      const currentTick = (getActiveTimeSec() / 60) * data.project.bpm * data.project.ppq;
      chordEls.forEach(({ el, ch }) => {
        const active = currentTick >= ch.startTick && currentTick < ch.startTick + ch.durationTicks;
        el.classList.toggle('active', active);
      });
      drawRoll(currentTick);
      if (!masterAudio.paused || stemsPlaying) requestAnimationFrame(syncTick);
    }
    masterAudio.addEventListener('play', () => {
      if (stemsPlaying) {
        void pauseAllStems();
      }
      requestAnimationFrame(syncTick);
    });
    masterAudio.addEventListener('timeupdate', syncTick);
    drawRoll(0);
  </script>
</body>
</html>`;

  return {
    indexHtml,
    showcaseDataJson,
    masterPackageZipBytes,
    openPackageZipBytes,
    reproducibleSourceZipBytes,
    reuseLicenseFiles,
    voicebankSnapshotFiles,
  };
}
