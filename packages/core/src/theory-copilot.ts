import { auditArrangementQuality } from "./arrangement-craft.js";
import { getSectionTickBounds } from "./motif.js";
import type { MusicalMode, OmpProject } from "./schema.js";
import { analyzeProjectTheory } from "./theory.js";

export const LIBERAL_THEORY_REFERENCE_URL = "https://music-theory.aizcutei.com/";

export interface AntiParrotingGuardOptions {
  /** Optional textbook/reference excerpts that must NEVER be copied verbatim */
  forbiddenReferenceSnippets?: string[];
  /** Minimum contiguous CJK character match threshold that flags verbatim copying (default: 24) */
  maxVerbatimCjkChars?: number;
  /** Minimum contiguous Latin word match threshold that flags verbatim copying (default: 16) */
  maxVerbatimLatinWords?: number;
}

export interface AntiParrotingGuardResult {
  passed: boolean;
  violations: string[];
  sanitizedText: string;
  referenceUrl: string;
}

export interface TheoryCopilotExplanation {
  question: string;
  answer: string;
  groundedFacts: string[];
  genreTechniques: string[];
  guardResult: AntiParrotingGuardResult;
  referenceUrl: string;
}

const COPYRIGHT_COPY_MARKERS = [
  /©\s*soundquest/i,
  /all rights reserved/i,
  /未经授权禁止转载/,
  /节选自.*原文/,
  /版权所有.*自由派音乐理论/,
];

function normalizeForOverlap(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "")
    .trim();
}

function normalizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function hasLongContiguousSubstringOverlap(
  candidate: string,
  reference: string,
  minLen: number,
): boolean {
  if (candidate.length < minLen || reference.length < minLen) return false;
  for (let i = 0; i <= candidate.length - minLen; i += 4) {
    const window = candidate.slice(i, i + minLen);
    if (reference.includes(window)) return true;
  }
  return false;
}

function hasLongLatinWordOverlap(
  candidateWords: string[],
  referenceWords: string[],
  minWords: number,
): boolean {
  if (candidateWords.length < minWords || referenceWords.length < minWords) return false;
  const refJoined = ` ${referenceWords.join(" ")} `;
  for (let i = 0; i <= candidateWords.length - minWords; i += 2) {
    const phrase = ` ${candidateWords.slice(i, i + minWords).join(" ")} `;
    if (refJoined.includes(phrase)) return true;
  }
  return false;
}

/**
 * Anti-parroting guardrail per PRD §4 & Phase 3 Item 3:
 * Blocks verbatim copying of third-party theory textbooks (such as SoundQuest),
 * strips copyright copy markers, and ensures plain-language original synthesis with outbound attribution link.
 */
export function validateAntiParrotingGuard(
  candidateText: string,
  options?: AntiParrotingGuardOptions,
): AntiParrotingGuardResult {
  const violations: string[] = [];
  const trimmed = candidateText.trim();
  const maxCjk = options?.maxVerbatimCjkChars ?? 24;
  const maxWords = options?.maxVerbatimLatinWords ?? 16;

  if (!trimmed) {
    violations.push("EMPTY_EXPLANATION: 乐理解读输出为空。");
  }

  for (const marker of COPYRIGHT_COPY_MARKERS) {
    if (marker.test(trimmed)) {
      violations.push(`COPYRIGHT_MARKER_DETECTED: 检测到疑似搬运版权声明或原文摘录标记 (${marker.source})。`);
    }
  }

  const normCandidate = normalizeForOverlap(trimmed);
  const candWords = normalizeWords(trimmed);

  for (const snippet of options?.forbiddenReferenceSnippets ?? []) {
    const normRef = normalizeForOverlap(snippet);
    if (hasLongContiguousSubstringOverlap(normCandidate, normRef, maxCjk)) {
      violations.push(
        `VERBATIM_CJK_OVERLAP: 检测到超过 ${maxCjk} 字与外部教材原文连续雷同，已触发防复述拦截。`,
      );
      break;
    }
    const refWords = normalizeWords(snippet);
    if (hasLongLatinWordOverlap(candWords, refWords, maxWords)) {
      violations.push(
        `VERBATIM_LATIN_OVERLAP: 检测到超过 ${maxWords} 词与外部参考原文连续雷同，已触发防复述拦截。`,
      );
      break;
    }
  }

  const passed = violations.length === 0;
  const sanitizedText = passed
    ? trimmed
    : "已触发防复述版权护栏：请改用结合本曲实际和弦与旋律数据的原创通俗表达来解释乐理原理，完整理论体系请直接访问参考站阅读。";

  return {
    passed,
    violations,
    sanitizedText,
    referenceUrl: LIBERAL_THEORY_REFERENCE_URL,
  };
}

const MODE_GENRE_GUIDE: Record<MusicalMode, { plainFeeling: string; genreTechniques: string[] }> = {
  major: {
    plainFeeling: "明朗、开阔、稳定，适合日常、青春、治愈或宏大收束。",
    genreTechniques: [
      "流行/日系动漫：常用 IVmaj7–V7–iiim7–vim7（王道进行）+ V7/ii 副属推进 + ivm6 感伤借用。",
      "主旋律落在和弦 3 音/9 音最通透，4 音遇到大三和弦 3 音时避免长拍停留。",
    ],
  },
  minor: {
    plainFeeling: "深沉、叙事、带克制张力，适合悬疑、抒情或史诗铺垫。",
    genreTechniques: [
      "影视/史诗：常用 i–bVI–bVII–i 宽广进行，或在句尾借用同主音大调 IVmaj7/Imaj7 制造破晓感。",
      "属和弦 V7 引入导音制造强烈回归主音的引力。",
    ],
  },
  dorian: {
    plainFeeling: "小调底色里透出一点清冷希望（大六度色彩），很适合冒险探索、民谣与奇幻配乐。",
    genreTechniques: [
      "奇幻/游戏探索：反复在 im7 ↔ IV7 之间呼吸摆动，突出大六度特色音。",
      "配器上用拨弦/木管点缀六度音，低音保持稳定持续踏板音（Pedal Point）。",
    ],
  },
  lydian: {
    plainFeeling: "飘浮、科幻、梦幻、像云端或星空（#4 增四度漂浮感）。",
    genreTechniques: [
      "科幻/奇幻：常用 Imaj7 ↔ II/I（低音保持主音踏板，上方滑向大二级和弦）营造失重感。",
      "旋律刻意轻触 #4 音后向上解决到 5 音，避免落回常规大调的稳定落差。",
    ],
  },
  phrygian: {
    plainFeeling: "神秘、紧绷、充满异域或 Boss 战压迫感（b2 小二度半音张力）。",
    genreTechniques: [
      "Boss 战/暗黑奇幻：在 im ↔ bIImaj7 之间反复拉扯，用 b2→1 下行半音做标志性动机。",
      "低音铜管与定音鼓做强切分节奏，中频留白突出半音摩擦感。",
    ],
  },
  mixolydian: {
    plainFeeling: "洒脱、阳光带一点摇滚/凯尔特民谣豪爽感（b7 降七音）。",
    genreTechniques: [
      "公路摇滚/冒险：常用 I–bVII–IV–I 推进，绕开传统 V7 导音的拘谨感。",
    ],
  },
  "pentatonic-major": {
    plainFeeling: "清澈、开阔、零尖锐半音冲突，天然贴近东方国风与民谣。",
    genreTechniques: [
      "国风/东亚器乐：优先用 sus2 / sus4 四五度空灵和声替代厚重三度和弦，善用长音留白与笛筝问答。",
    ],
  },
  "pentatonic-minor": {
    plainFeeling: "孤寂、冷峻或带布鲁斯韧性，适合古风江湖、独行夜色或暗调电子。",
    genreTechniques: [
      "江湖/独行氛围：低音以五度空壳托底，旋律用小三度跳进 + 偶发变音点缀情感转折。",
    ],
  },
  "harmonic-minor": {
    plainFeeling: "戏剧冲突强、悲壮且带古典/探戈/金属的锋利张力（升高 7 音导音 + 增二度）。",
    genreTechniques: [
      "重金属/探戈/Boss 战：使用 i–iv–V7–i 或 Andalusian i–bVII–bVI–V7，利用 V7 导音强化拉回主音的爆发力。",
    ],
  },
  "phrygian-dominant": {
    plainFeeling: "炽热异域、大漠史诗与弗拉门戈张力（b2 与大三度构成的增二度）。",
    genreTechniques: [
      "世界融合/史诗反派：主音持续低音（Pedal）上做 I ↔ bII 对峙，打击乐强调切分与留白。",
    ],
  },
  "miyako-bushi": {
    plainFeeling: "幽玄静谧、纯正日系和风与京都古社气质（1–b2–4–5–b6）。",
    genreTechniques: [
      "日系和风：禁用传统 V7→I 终止式，用持续低音与四五度叠置和声 + 留白「間 (ma)」营造气韵。",
    ],
  },
};

/**
 * Generates a copyright-safe, project-grounded plain-language music theory explanation
 * for the user's current OmpProject and question, passing every answer through the anti-parroting guard.
 */
export function explainProjectMusicTheoryPlain(
  project: OmpProject,
  question: string,
  sectionId?: string,
  guardOptions?: AntiParrotingGuardOptions,
): TheoryCopilotExplanation {
  const q = question.trim() || "解读当前曲目的调式、和弦与编曲技法";
  const bounds = getSectionTickBounds(project, sectionId ?? project.sections[0]?.id ?? "");
  const sec = bounds.section;
  const theory = analyzeProjectTheory(project);
  const audit = auditArrangementQuality(project);

  const secChords = theory.chords.filter((c) => c.sectionId === sec.id);
  const secDomChords = theory.chords.filter((c) => c.functionKind === "SecondaryDominant");
  const modalChords = theory.chords.filter((c) => c.functionKind === "ModalInterchange");
  const modeInfo = MODE_GENRE_GUIDE[sec.keyMode] ?? MODE_GENRE_GUIDE.major;

  const groundedFacts: string[] = [
    `当前段落「${sec.name}」为 ${sec.keyTonic} ${sec.keyMode}，速度 ${project.bpm} BPM，共 ${sec.barCount} 小节。`,
    secChords.length > 0
      ? `本段和弦走向：${secChords.map((c) => `${c.symbol}(${c.romanNumeral})`).join(" → ")}。`
      : "本段暂未写入显式和弦卡片。",
    `全曲双轴分析：核音 ${theory.summaryStats.chordToneCount} 个、可用张力音 ${theory.summaryStats.tensionCount} 个、避免音 ${theory.summaryStats.avoidCount} 个。`,
    `编曲客观体检：${audit.score} 分（${audit.grade} 级），低频冲突 ${audit.metrics.lowEndClashCount} 处。`,
  ];

  const paragraphs: string[] = [];

  if (/副属|v7|推进|引力|a7|e7|d7/i.test(q)) {
    if (secDomChords.length > 0) {
      paragraphs.push(
        `你的曲目里出现了 ${secDomChords.length} 个副属和弦（如 ${secDomChords.map((c) => `${c.symbol} [${c.romanNumeral}]`).join("、")}）。通俗讲，它是临时借用下一个目标和弦的“专属属七和弦”，靠临时升高出来的半音导音把听众耳朵“拽”向下一拍，制造强烈的推进感。`,
      );
    } else {
      paragraphs.push(
        `当前段落「${sec.name}」（${sec.keyTonic} ${sec.keyMode}）还没有副属和弦。如果想在进入 ii 级或 vi 级和弦前加强推进感，可以在它前一拍插入对应的属七和弦（例如 C 大调去 Dm7 前加 A7，去 Am7 前加 E7）。`,
      );
    }
  } else if (/借用|同主音|感伤|fm6|bvi|bvii|色彩/i.test(q)) {
    if (modalChords.length > 0) {
      paragraphs.push(
        `曲中检测到了 ${modalChords.length} 处同主音调式借用（如 ${modalChords.map((c) => `${c.symbol} [${c.romanNumeral}]`).join("、")}）。通俗讲，就是在保持主音 ${sec.keyTonic} 不变的前提下，临时从同名小调/大调借一个“带色滤镜”的和弦，一瞬间把情绪从明亮拉向微酸或宏大，再自然回到主和弦。`,
      );
    } else {
      paragraphs.push(
        `当前「${sec.name}」全部使用本调自然和弦。如果你想增加电影感或黄昏微酸色彩，可以在倒数第二小节把 IV 级换成同主音小调的 ivm6 或 bVImaj7。`,
      );
    }
  } else if (/避免|刺耳|不和谐|旋律|音符/i.test(q)) {
    paragraphs.push(
      `全曲目前有 ${theory.summaryStats.avoidCount} 个避免音（Avoid Note）和 ${theory.summaryStats.tensionCount} 个可用张力音。所谓“避免音”，并不是绝对不能用，而是它刚好卡在当前和弦核音上方小二度（半音）位置，长拍停住会和伴奏打架；实操上只要把它当短经过音，或者向下走半音落到稳定核音，听感就会立刻顺滑。`,
    );
  } else if (/混音|低频|浑浊|打架|声场|管弦/i.test(q)) {
    paragraphs.push(
      `当前编曲体检 ${audit.score} 分（低频冲突 ${audit.metrics.lowEndClashCount} 处）。想让多乐器清晰不打架，核心是“编曲分音区 + 混音分声场”：贝斯/大提琴守在 C2–B2 且偏居中稳固，钢琴/弦乐和声尽量抬到 F3 以上并挂 120–140Hz 高通滤波切掉低频泥浆，再按管弦坐席或流行镜像拉开左右声像。`,
    );
  } else {
    paragraphs.push(
      `当前段落「${sec.name}」采用 ${sec.keyTonic} ${sec.keyMode}（${project.bpm} BPM）：${modeInfo.plainFeeling}`,
    );
    if (secChords.length > 0) {
      paragraphs.push(
        `本段和弦走向为 ${secChords.map((c) => `${c.symbol}(${c.romanNumeral})`).join(" → ")}，共检测到副属和弦 ${secDomChords.length} 处、同主音借用 ${modalChords.length} 处；主旋律含 ${theory.summaryStats.chordToneCount} 个和弦核音与 ${theory.summaryStats.tensionCount} 个张力色彩音。`,
      );
    }
  }

  paragraphs.push(`流派实操要点：${modeInfo.genreTechniques.join(" ")}`);
  paragraphs.push(`延伸阅读：《自由派音乐理论》参考站 ${LIBERAL_THEORY_REFERENCE_URL}`);

  const rawAnswer = paragraphs.join("\n");
  const guardResult = validateAntiParrotingGuard(rawAnswer, guardOptions);

  return {
    question: q,
    answer: guardResult.sanitizedText,
    groundedFacts,
    genreTechniques: modeInfo.genreTechniques,
    guardResult,
    referenceUrl: LIBERAL_THEORY_REFERENCE_URL,
  };
}

/**
 * Hardened system prompt template for optional LLM CLI theory explanations,
 * enforcing anti-parroting rules and project-grounded plain-language synthesis.
 */
export function buildSafeTheoryCopilotSystemPrompt(project: OmpProject): string {
  const theory = analyzeProjectTheory(project);
  return [
    "你是 Open Music Workbench 的乐理副驾，负责用通俗中文解读用户当前曲目的和声、调式与流派技法。",
    "【防复述版权护栏（硬性要求）】",
    "1. 严禁逐字抄录或大段复述《自由派音乐理论》(SoundQuest) 或任何第三方教材原文；所有解释必须用你自己的大白话重新组织。",
    "2. 必须紧扣用户当前工程的真实调式、和弦符号与音符分析事实回答，禁止空泛背书。",
    `3. 如需引导深入系统学习，请只附上外链 ${LIBERAL_THEORY_REFERENCE_URL}，不要搬运原站段落。`,
    `【当前工程事实摘要】曲名：《${project.title}》，BPM=${project.bpm}，段落数=${project.sections.length}，和弦=${theory.chords.map((c) => `${c.symbol}(${c.romanNumeral})`).join(" | ")}，避免音=${theory.summaryStats.avoidCount}。`,
  ].join("\n");
}
