import type {
  AssetEntry,
  AssetsLock,
  LicenseCategory,
  OmpProject,
  PluginEntry,
} from "./schema.js";
import { evaluateVoicebankDryStemPolicy } from "./vocals.js";

export type OpennessBadge =
  | "100% Reproducible"
  | "Reproducible (External Voicebank Required)"
  | "Open Stems"
  | "None";

export interface BomFinding {
  severity: "blocker" | "warning" | "info";
  code: string;
  target: string;
  message: string;
}

export interface DeliverableLicenseResult {
  deliverableId: string;
  label: string;
  allowedLicenses: string[];
  chosenLicense?: string;
  isCompliant: boolean;
  requiresShareAlike: boolean;
  taintSources: string[];
}

export interface VoicebankDisclosure {
  assetId: string;
  title: string;
  author: string;
  sourceUrl: string;
  engine?: string;
  allowsCommercial: boolean;
  requiresAttribution: boolean;
  attributionText?: string;
  contentRestrictions: string[];
  allowsDryStem: boolean;
  prohibitsAiTraining: boolean;
  dryStemPolicyStatus: "allowed-explicit" | "blocked-default-deny";
  blockReason?: string;
  snapshotAt: string;
  snapshotText: string;
  readableSnapshotMarkdown: string;
}

export interface BomEvaluationReport {
  generatedAt: string;
  opennessBadge: OpennessBadge;
  theoryAnnotatedBadge: boolean;
  requiresShareAlikeTag: boolean;
  canPublishOpenStems: boolean;
  deliverables: DeliverableLicenseResult[];
  findings: BomFinding[];
  voicebankDisclosures: VoicebankDisclosure[];
  disclaimer: string;
}

export const LEGAL_DISCLAIMER =
  "免责声明：本 BOM 合规门禁仅为自动化工程溯源与辅助核查工具，不构成正式法律意见；作品及分轨的最终许可证选择与法律责任由发布者本人承担。";

const OPEN_PERMISSIVE_SET = ["CC0-1.0", "CC-BY-4.0", "CC-BY-SA-4.0"];
const OPEN_ATTR_SET = ["CC-BY-4.0", "CC-BY-SA-4.0"];
const OPEN_SA_ONLY_SET = ["CC-BY-SA-4.0"];

function deriveAllowedLicensesFromCategories(categories: Set<LicenseCategory>): {
  allowed: string[];
  requiresShareAlike: boolean;
} {
  if (
    categories.has("Unknown") ||
    categories.has("Commercial-Mix-Only") ||
    categories.has("Non-Free-NC") ||
    categories.has("Non-Free-ND") ||
    categories.has("Voicebank-Custom")
  ) {
    return { allowed: [], requiresShareAlike: false };
  }

  if (categories.has("GPL-Content")) {
    return { allowed: ["GPL-3.0-or-later"], requiresShareAlike: true };
  }

  if (categories.has("Copyleft-SA")) {
    return { allowed: [...OPEN_SA_ONLY_SET], requiresShareAlike: true };
  }

  if (categories.has("Permissive-Attr")) {
    return { allowed: [...OPEN_ATTR_SET], requiresShareAlike: false };
  }

  return { allowed: [...OPEN_PERMISSIVE_SET], requiresShareAlike: false };
}

function isChosenLicenseCompatible(chosen: string | undefined, allowed: string[]): boolean {
  if (!chosen || allowed.length === 0) return false;
  if (allowed.includes(chosen)) return true;
  // Normalize 3.0/4.0 family check when compatible
  if (chosen.startsWith("CC-BY-SA-") && allowed.includes("CC-BY-SA-4.0")) return true;
  if (chosen.startsWith("CC-BY-") && !chosen.includes("SA") && !chosen.includes("NC") && !chosen.includes("ND") && allowed.includes("CC-BY-4.0")) {
    return true;
  }
  return false;
}

/**
 * Evaluates an AssetsLock + OmpProject using Default-Deny + Route Taint Propagation
 * and per-deliverable SPDX lower-bound calculation (ADR #1, #5, #8.2).
 */
export function evaluateBomAndBadges(
  project: OmpProject,
  lock: AssetsLock,
  unregisteredFilesOnDisk: string[] = [],
): BomEvaluationReport {
  const findings: BomFinding[] = [];
  const assetMap = new Map<string, AssetEntry>(lock.assets.map((a) => [a.id, a]));
  const pluginMap = new Map<string, PluginEntry>(lock.plugins.map((p) => [p.id, p]));

  // 1. Default-Deny check for unregistered audio files on disk
  for (const file of unregisteredFilesOnDisk) {
    findings.push({
      severity: "blocker",
      code: "UNREGISTERED_AUDIO_FILE",
      target: file,
      message: `音频文件 "${file}" 未在 assets.lock.json 中登记来源与许可证事实（默认按 Unknown 阻断开源徽章）。`,
    });
  }

  // 2. Inspect individual assets for Unknown, NC/ND, Vocal rights, Voicebank-Custom snapshots, etc.
  let hasExternalVoicebank = false;
  const voicebankDisclosures: VoicebankDisclosure[] = [];
  const voicebankPolicyMap = new Map<string, ReturnType<typeof evaluateVoicebankDryStemPolicy>>();
  for (const asset of lock.assets) {
    if (asset.category === "Unknown") {
      findings.push({
        severity: "blocker",
        code: "ASSET_LICENSE_UNKNOWN",
        target: asset.relativePath,
        message: `素材 "${asset.title}" 许可证状态为 Unknown，必须补充明确 SPDX 标识与来源。`,
      });
    }
    if (asset.category === "Non-Free-NC" || asset.category === "Non-Free-ND") {
      findings.push({
        severity: "blocker",
        code: "NON_FREE_CULTURAL_LICENSE",
        target: asset.relativePath,
        message: `素材 "${asset.title}" 采用 ${asset.spdx}（含 NC/ND 限制），不符合自由文化开源定义，已取消开源徽章。`,
      });
    }
    if (asset.containsIdentifiableVocal && asset.category === "Public-Open") {
      findings.push({
        severity: "warning",
        code: "VOCAL_PERSONALITY_RIGHTS_NOTICE",
        target: asset.relativePath,
        message: `素材 "${asset.title}" 含可识别人声：请注意 CC0 不豁免表演者肖像权与声音人格权。`,
      });
    }
    if (asset.category === "Permissive-Attr" && asset.spdx.includes("4.0") && asset.modified && !asset.modificationNote) {
      findings.push({
        severity: "warning",
        code: "CC_BY_4_MODIFICATION_NOTE_MISSING",
        target: asset.relativePath,
        message: `CC-BY 4.0 素材 "${asset.title}" 标记为已裁剪/修改，建议填写具体修改说明以符合 4.0 署名规范。`,
      });
    }
    if (asset.category === "Voicebank-Custom") {
      hasExternalVoicebank = true;
      const policy = evaluateVoicebankDryStemPolicy(asset);
      voicebankPolicyMap.set(asset.id, policy);
      voicebankDisclosures.push({
        assetId: asset.id,
        title: asset.voicebankTerms?.voicebankName || asset.title,
        author: asset.author,
        sourceUrl: asset.voicebankTerms?.termsUrl || asset.sourceUrl,
        engine: asset.voicebankTerms?.engine,
        allowsCommercial: policy.allowsCommercial,
        requiresAttribution: policy.requiresAttribution,
        attributionText: policy.attributionText,
        contentRestrictions: policy.contentRestrictions,
        allowsDryStem: policy.allowsDryStemExplicit,
        prohibitsAiTraining: policy.prohibitsAiTraining,
        dryStemPolicyStatus: policy.dryStemPolicyStatus,
        blockReason: policy.blockReason,
        snapshotAt: asset.voicebankTerms?.capturedAt || asset.licenseSnapshotAt,
        snapshotText: asset.voicebankTerms?.snapshotText?.trim() || "",
        readableSnapshotMarkdown: policy.readableSnapshotMarkdown,
      });

      if (!policy.hasTermsSnapshot) {
        findings.push({
          severity: "blocker",
          code: "VOICEBANK_TERMS_SNAPSHOT_MISSING",
          target: asset.relativePath,
          message: `虚拟歌手声库 "${asset.title}" 缺少可读的结构化条款快照（商用/署名/题材限制/干声公开/AI训练），已按默认保护策略阻断。`,
        });
      }
      if (policy.prohibitsAiTraining) {
        findings.push({
          severity: "info",
          code: "VOICEBANK_AI_TRAINING_PROHIBITED",
          target: asset.relativePath,
          message: `虚拟歌手声库 "${asset.title}" 条款禁用于 AI 训练/声纹克隆，下游二次创作须保留此限制声明。`,
        });
      }
      if (policy.contentRestrictions.length > 0) {
        findings.push({
          severity: "info",
          code: "VOICEBANK_CONTENT_RESTRICTIONS",
          target: asset.relativePath,
          message: `虚拟歌手声库 "${asset.title}" 附带题材限制：${policy.contentRestrictions.join("；")}。`,
        });
      }
    }
  }

  const deliverables: DeliverableLicenseResult[] = [];
  const publishedOpenStems = lock.stems.filter((s) => s.publishAsOpenStem);

  if (publishedOpenStems.length === 0) {
    findings.push({
      severity: "blocker",
      code: "NO_OPEN_STEMS_PUBLISHED",
      target: "stems",
      message: "未声明任何公开开源分轨（publishAsOpenStem=true），无法授予开源音乐徽章。",
    });
  }

  // 3. Per-Stem Taint Propagation
  for (const stem of lock.stems) {
    if (!stem.publishAsOpenStem) continue;

    const stemCategories = new Set<LicenseCategory>();
    const taintSources: string[] = [];

    for (const assetId of stem.sourceAssetIds) {
      const asset = assetMap.get(assetId);
      if (!asset) {
        stemCategories.add("Unknown");
        taintSources.push(`未找到素材ID:${assetId}`);
        findings.push({
          severity: "blocker",
          code: "DANGLING_ASSET_REF",
          target: stem.fileName,
          message: `分轨 "${stem.fileName}" 引用了不存在的素材 ID "${assetId}"。`,
        });
        continue;
      }

      if (asset.category === "Commercial-Mix-Only") {
        stemCategories.add("Commercial-Mix-Only");
        taintSources.push(`${asset.title} (${asset.spdx})`);
        findings.push({
          severity: "blocker",
          code: "COMMERCIAL_SAMPLE_IN_OPEN_STEM",
          target: stem.fileName,
          message: `分轨 "${stem.fileName}" 暴露了仅限混音成品的商业受限采样 "${asset.title}"，严禁作为开源单轨二次分发！`,
        });
      } else if (asset.category === "Voicebank-Custom") {
        const policy = voicebankPolicyMap.get(asset.id) ?? evaluateVoicebankDryStemPolicy(asset);
        if (policy.dryStemAllowed) {
          stemCategories.add(policy.requiresAttribution ? "Permissive-Attr" : "Public-Open");
          const clauseNotes: string[] = ["声库条款明示允许公开干声"];
          if (policy.prohibitsAiTraining) clauseNotes.push("禁AI训练");
          if (policy.contentRestrictions.length > 0) {
            clauseNotes.push(`题材限制:${policy.contentRestrictions.join("/")}`);
          }
          taintSources.push(`${asset.title} (${clauseNotes.join(" · ")})`);
          if (policy.prohibitsAiTraining || policy.contentRestrictions.length > 0) {
            findings.push({
              severity: "warning",
              code: "VOICEBANK_DRY_STEM_CUSTOM_TERMS_NOTICE",
              target: stem.fileName,
              message: `分轨 "${stem.fileName}" 已按声库明示条款放行干声，但下游仍须遵守声库快照中的附加限制（${clauseNotes.slice(1).join("；")}）。`,
            });
          }
        } else {
          stemCategories.add("Voicebank-Custom");
          taintSources.push(`${asset.title} (声库干声默认保护拦截)`);
          findings.push({
            severity: "blocker",
            code: "VOICEBANK_DRY_STEM_BLOCKED",
            target: stem.fileName,
            message: `分轨 "${stem.fileName}" 含虚拟歌手声库 "${asset.title}"：${policy.blockReason ?? "条款未明示允许公开独立人声干声，默认拒绝按 CC0/CC-BY 放出！"}`,
          });
        }
      } else {
        stemCategories.add(asset.category);
        if (asset.category !== "Own-Original") {
          taintSources.push(`${asset.title} (${asset.spdx})`);
        }
      }
    }

    for (const pluginId of stem.sourcePluginIds) {
      const plugin = pluginMap.get(pluginId);
      if (!plugin) {
        stemCategories.add("Unknown");
        taintSources.push(`未知插件:${pluginId}`);
        continue;
      }
      if (plugin.pluginKind === "commercial-sample-rompler") {
        stemCategories.add("Commercial-Mix-Only");
        taintSources.push(`${plugin.name} (商业采样音源 EULA 限制)`);
        findings.push({
          severity: "blocker",
          code: "COMMERCIAL_ROMPLER_IN_OPEN_STEM",
          target: stem.fileName,
          message: `分轨 "${stem.fileName}" 使用了商业采样回放类音源 "${plugin.name}"（如 Kontakt/ROMpler），违反防切片提取 EULA，已阻断公开该独立分轨！`,
        });
      }
    }

    const { allowed, requiresShareAlike } = deriveAllowedLicensesFromCategories(stemCategories);
    const chosen = stem.chosenLicense || lock.chosenProjectLicenses.defaultStem || lock.chosenProjectLicenses.master;
    const isCompliant = isChosenLicenseCompatible(chosen, allowed);

    if (allowed.length > 0 && !isCompliant) {
      findings.push({
        severity: "blocker",
        code: "STEM_LICENSE_INCOMPATIBLE",
        target: stem.fileName,
        message: `分轨 "${stem.fileName}" 所选发布协议 "${chosen}" 与上游素材传染要求不兼容，合法可选集合为：[${allowed.join(", ")}]。`,
      });
    }

    deliverables.push({
      deliverableId: `stem:${stem.id}`,
      label: `分轨 ${stem.fileName}`,
      allowedLicenses: allowed,
      chosenLicense: chosen,
      isCompliant,
      requiresShareAlike,
      taintSources,
    });
  }

  // 4. Master Deliverable Evaluation (Commercial-Mix-Only IS permitted in final mixed master, EXCEPT if trying to license master itself under CC0/CC-BY allowing downstream stem extraction? Wait: if Commercial-Mix-Only is in master, can master be CC0? Usually Splice forbids releasing mixed work under CC0 if sample is isolated, or requires standard song copyright; for open music master, check non-open assets)
  const masterCategories = new Set<LicenseCategory>();
  const masterTaints: string[] = [];
  let masterHasCommercialMixOnly = false;
  for (const asset of lock.assets) {
    if (asset.category === "Commercial-Mix-Only") {
      masterHasCommercialMixOnly = true;
      masterTaints.push(`${asset.title} (仅限混音成品)`);
    } else if (asset.category === "Voicebank-Custom") {
      const policy = voicebankPolicyMap.get(asset.id) ?? evaluateVoicebankDryStemPolicy(asset);
      if (!policy.allowsCommercial) {
        masterCategories.add("Non-Free-NC");
        masterTaints.push(`${asset.title} (声库禁止或未明示商用)`);
      } else {
        if (policy.requiresAttribution) {
          masterCategories.add("Permissive-Attr");
        }
        masterTaints.push(`${asset.title} (外部虚拟歌手声库 · 需遵守条款快照)`);
      }
    } else {
      masterCategories.add(asset.category);
      if (asset.category !== "Own-Original") {
        masterTaints.push(`${asset.title} (${asset.spdx})`);
      }
    }
  }
  const masterDerived = deriveAllowedLicensesFromCategories(masterCategories);
  // If master contains Commercial-Mix-Only, CC0-1.0 is unsafe for master; restrict to CC-BY / CC-BY-SA or custom mix notice
  const masterAllowed = masterHasCommercialMixOnly
    ? masterDerived.allowed.filter((l) => l !== "CC0-1.0")
    : masterDerived.allowed;
  const masterCompliant = isChosenLicenseCompatible(lock.chosenProjectLicenses.master, masterAllowed);

  if (!masterCompliant) {
    findings.push({
      severity: "blocker",
      code: "MASTER_LICENSE_INCOMPATIBLE",
      target: "master.wav",
      message: `母带所选协议 "${lock.chosenProjectLicenses.master}" 不满足上游素材约束（合法可选：[${masterAllowed.join(", ") || "无开放协议可用"}]）。`,
    });
  }

  deliverables.unshift({
    deliverableId: "master",
    label: "混音母带 (master.wav)",
    allowedLicenses: masterAllowed,
    chosenLicense: lock.chosenProjectLicenses.master,
    isCompliant: masterCompliant,
    requiresShareAlike: masterDerived.requiresShareAlike,
    taintSources: masterTaints,
  });

  // 5. Composition / MIDI / OMP Deliverable (Pure author data -> Own-Original!)
  const compAllowed = [...OPEN_PERMISSIVE_SET];
  const compCompliant = isChosenLicenseCompatible(lock.chosenProjectLicenses.composition, compAllowed);
  deliverables.push({
    deliverableId: "composition",
    label: "曲谱与乐理工程 (project.omp.json + MIDI)",
    allowedLicenses: compAllowed,
    chosenLicense: lock.chosenProjectLicenses.composition,
    isCompliant: compCompliant,
    requiresShareAlike: false,
    taintSources: [],
  });

  // 6. Determine Badges
  const hasAnyBlocker = findings.some((f) => f.severity === "blocker");
  const allDeliverablesCompliant = deliverables.every((d) => d.isCompliant);
  const canPublishOpenStems = !hasAnyBlocker && allDeliverablesCompliant && publishedOpenStems.length > 0;

  let opennessBadge: OpennessBadge = "None";
  if (canPublishOpenStems) {
    const isArdourCertified =
      lock.dawEngine?.isOpenSourceDaw === true &&
      lock.dawEngine.name.toLowerCase().includes("ardour") &&
      Boolean(lock.dawEngine.sessionPath);
    const allPluginsOpen = lock.plugins.every((p) => p.isOpenSource && p.pluginKind !== "commercial-sample-rompler");
    const noCommercialAssetsAnywhere = lock.assets.every((a) => a.category !== "Commercial-Mix-Only");

    if (isArdourCertified && allPluginsOpen && noCommercialAssetsAnywhere) {
      opennessBadge = hasExternalVoicebank
        ? "Reproducible (External Voicebank Required)"
        : "100% Reproducible";
    } else {
      opennessBadge = "Open Stems";
    }
  }

  const hasMelodyOrChords =
    project.chords.length > 0 || project.layers.some((l) => l.notes.length > 0);
  const theoryAnnotatedBadge = hasMelodyOrChords && compCompliant;
  const requiresShareAlikeTag = deliverables.some((d) => d.requiresShareAlike || d.chosenLicense?.includes("SA"));

  return {
    generatedAt: new Date().toISOString(),
    opennessBadge,
    theoryAnnotatedBadge,
    requiresShareAlikeTag,
    canPublishOpenStems,
    deliverables,
    findings,
    voicebankDisclosures,
    disclaimer: LEGAL_DISCLAIMER,
  };
}

/**
 * Generates standard TASL (Title, Author, Source, License + 4.0 Modification note) CREDITS.md
 * merging assets.lock.json facts with optional user-authored CREDITS.extra.md.
 */
export function generateCreditsMarkdown(
  project: OmpProject,
  lock: AssetsLock,
  report: BomEvaluationReport,
  extraMarkdown?: string,
): string {
  const lines: string[] = [
    `# ${project.title} — 开源音乐授权与署名声明 (CREDITS)`,
    "",
    `- **创作者 (Artist)**：${project.artist}`,
    `- **开源授权徽章**：${report.opennessBadge}${report.requiresShareAlikeTag ? " · [ShareAlike 相同方式共享]" : ""}${report.theoryAnnotatedBadge ? " · [Theory Annotated 含自由派乐理解剖]" : ""}`,
    `- **母带发布协议**：\`${lock.chosenProjectLicenses.master}\``,
    `- **词曲/MIDI/乐理工程协议**：\`${lock.chosenProjectLicenses.composition}\``,
    "",
    "## 1. 各交付物许可证清单",
    "",
    "| 交付物 | 授予协议 | ShareAlike 传染 | 上游来源摘要 |",
    "| :--- | :--- | :---: | :--- |",
  ];

  for (const d of report.deliverables) {
    lines.push(
      `| ${d.label} | \`${d.chosenLicense ?? "未指定"}\` | ${d.requiresShareAlike ? "是" : "否"} | ${d.taintSources.length > 0 ? d.taintSources.join("；") : "作者原创 (Own-Original)"} |`,
    );
  }

  lines.push("", "## 2. 引用音源与采样 TASL 规范署名表", "");
  if (lock.assets.length === 0) {
    lines.push("本作品未引用外部第三方音频采样（全部音频由作者原创实录或纯合成生成）。");
  } else {
    lines.push("| 标题 (Title) | 原作者 (Author) | 来源链接 (Source) | 许可证 (License) | 是否修改及说明 (Modification) |");
    lines.push("| :--- | :--- | :--- | :--- | :--- |");
    for (const a of lock.assets) {
      const modText = a.modified
        ? `已修改：${a.modificationNote || "裁剪/混音适配处理"}`
        : "未修改原采样";
      lines.push(
        `| ${a.title} | ${a.author} | [源链接](${a.sourceUrl}) | \`${a.spdx}\` | ${modText} |`,
      );
    }
  }

  if (report.voicebankDisclosures.length > 0) {
    lines.push("", "## 3. 虚拟歌手声库结构化条款快照 (Voicebank-Custom)", "");
    lines.push("| 声库名称 | 商用 | 署名要求 | 题材限制 | 独立干声公开 | 禁 AI 训练 | 快照时间 |");
    lines.push("| :--- | :---: | :--- | :--- | :---: | :---: | :--- |");
    for (const vb of report.voicebankDisclosures) {
      lines.push(
        `| ${vb.title}${vb.engine ? ` (${vb.engine})` : ""} | ${vb.allowsCommercial ? "允许" : "禁止/未明示"} | ${vb.requiresAttribution ? (vb.attributionText || "必须署名") : "免署名"} | ${vb.contentRestrictions.length > 0 ? vb.contentRestrictions.join("；") : "无额外限制"} | ${vb.dryStemPolicyStatus === "allowed-explicit" ? "明示允许" : "默认保护拦截"} | ${vb.prohibitsAiTraining ? "禁止" : "允许"} | ${vb.snapshotAt} |`,
      );
    }
    for (const vb of report.voicebankDisclosures) {
      lines.push("", `### ${vb.title} 条款摘要快照`, "", vb.snapshotText || "（未提供条款摘要）");
    }
  }

  if (lock.plugins.length > 0) {
    const sectionNo = report.voicebankDisclosures.length > 0 ? 4 : 3;
    lines.push("", `## ${sectionNo}. 合成器与效果器工具链披露`, "");
    for (const p of lock.plugins) {
      lines.push(
        `- **${p.name}** (${p.format}${p.version ? ` v${p.version}` : ""}) — 许可证：\`${p.spdx}\`${p.sourceUrl ? ` · [项目主页](${p.sourceUrl})` : ""}`,
      );
    }
  }

  if (extraMarkdown && extraMarkdown.trim().length > 0) {
    const extraNo =
      3 + (report.voicebankDisclosures.length > 0 ? 1 : 0) + (lock.plugins.length > 0 ? 1 : 0);
    lines.push("", `## ${extraNo}. 创作者补充致谢 (Extra Credits)`, "", extraMarkdown.trim());
  }

  lines.push(
    "",
    "---",
    `> ${LEGAL_DISCLAIMER}`,
    "",
  );

  return lines.join("\n");
}
