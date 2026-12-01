import { Note } from "tonal";
import type { OmpProject } from "./schema.js";
import {
  addProjectSection,
  applyMotionCardToSection,
  developSectionArrangement,
  generateMotifInSection,
  getAllSectionTickBounds,
  getSectionTickBounds,
  type MotifContour,
  type MotifDensity,
} from "./motif.js";
import { MOTION_INSPIRATION_CARDS, applyRecipeToSection } from "./recipes.js";
import { analyzeProjectTheory, isMajorFamilyMode } from "./theory.js";

export type StudioSoundPalette =
  | "felt-piano"
  | "warm-strings"
  | "eastern-pluck"
  | "scifi-ambient"
  | "retro-chiptune";

export type AgentDiagnosticActionId =
  | "fix-avoid-notes"
  | "create-three-act-arc"
  | "inject-modal-interchange"
  | "spark-empty-melody"
  | "arpeggiate-active";

export interface AgentDiagnosticItem {
  id: string;
  severity: "tip" | "fix";
  badge: string;
  title: string;
  detail: string;
  actionId: AgentDiagnosticActionId;
  actionLabel: string;
}

export interface AgentActionResult {
  project: OmpProject;
  reply: string;
  appliedSummary: string;
  focusSectionId?: string;
  recommendedPalette?: StudioSoundPalette;
  recommendedReverb?: number;
  autoPlayMode?: "section-loop" | "full";
}

/**
 * Surgically resolves avoid-note half-step clashes in the active section's melody
 * by stepping each avoid-note down 1 semitone to the nearest stable chord tone.
 */
export function fixAvoidNotesInSection(
  project: OmpProject,
  sectionId: string,
): { project: OmpProject; fixedCount: number; fixedNotesSummary: string[] } {
  const bounds = getSectionTickBounds(project, sectionId);
  const analysis = analyzeProjectTheory(project);
  const avoidMap = new Map(
    analysis.melodyNotes
      .filter(
        (n) =>
          n.chordRole === "avoid-note" &&
          n.startTick >= bounds.startTick &&
          n.startTick < bounds.endTick,
      )
      .map((n) => [n.noteId, n]),
  );

  if (avoidMap.size === 0) {
    return { project, fixedCount: 0, fixedNotesSummary: [] };
  }

  const fixedNotesSummary: string[] = [];
  const next: OmpProject = {
    ...project,
    layers: project.layers.map((layer) => {
      if (layer.role !== "melody") return layer;
      return {
        ...layer,
        notes: layer.notes.map((n) => {
          const hit = avoidMap.get(n.id);
          if (!hit) return n;
          fixedNotesSummary.push(`${hit.pitchName} → 下行半音柔化`);
          return { ...n, midi: Math.max(48, n.midi - 1) };
        }),
      };
    }),
  };

  return { project: next, fixedCount: avoidMap.size, fixedNotesSummary };
}

/**
 * Injects a classic parallel-minor ivm6 modal interchange chord into bar 3 or 4 of a major-family section
 * to create cinematic bittersweet color.
 */
export function injectModalInterchangeInSection(
  project: OmpProject,
  sectionId: string,
): { project: OmpProject; chordSymbol: string } {
  const bounds = getSectionTickBounds(project, sectionId);
  const tonicChroma = Note.chroma(bounds.section.keyTonic) ?? 0;
  const ivChroma = (tonicChroma + 5) % 12;
  const pitchNames = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
  const ivRoot = pitchNames[ivChroma] ?? "F";
  const borrowedSymbol = `${ivRoot}m6`;

  const secChords = project.chords
    .filter((c) => c.startTick >= bounds.startTick && c.startTick < bounds.endTick)
    .sort((a, b) => a.startTick - b.startTick);
  const targetChord = secChords[Math.max(0, secChords.length - 2)] ?? secChords[0];
  if (!targetChord) return { project, chordSymbol: borrowedSymbol };

  const updated: OmpProject = {
    ...project,
    chords: project.chords.map((c) =>
      c.id === targetChord.id
        ? {
            ...c,
            symbol: borrowedSymbol,
            comment: `AI 配乐搭档借入同主音小调 ${borrowedSymbol} (ivm6)，营造电影回忆余韵`,
          }
        : c,
    ),
  };
  return { project: updated, chordSymbol: borrowedSymbol };
}

/**
 * Builds a 3-act narrative contrast across sections:
 * Section 1 -> quiet solo/piano intro; Section 2 -> flowing arpeggio development; Section 3 -> lifted climax.
 */
export function createThreeActContrast(project: OmpProject): {
  project: OmpProject;
  focusSectionId: string;
} {
  let working = project;
  if (working.sections.length < 3) {
    const added = addProjectSection(working, {
      name: "高潮 · 情绪推进",
      kind: "Chorus",
      barCount: 4,
    });
    working = added.project;
    const baseRec = "soundtrack-healing-piano";
    working = applyRecipeToSection(working, added.newSectionId, baseRec, {
      applySceneMetadata: false,
    });
    working = generateMotifInSection(working, added.newSectionId, {
      contour: "ascending",
      density: "flowing",
      seed: 31,
      velocity: 96,
    });
  }

  const ordered = [...working.sections].sort((a, b) => a.startBar - b.startBar);
  const sec1 = ordered[0]!;
  const sec2 = ordered[1]!;
  const sec3 = ordered[ordered.length - 1]!;

  working = developSectionArrangement(working, sec1.id, "strip-to-quiet");
  working = developSectionArrangement(working, sec2.id, "arpeggiate-harmony");
  working = developSectionArrangement(working, sec3.id, "arpeggiate-harmony");
  working = developSectionArrangement(working, sec3.id, "lift-melody-octave");
  working = developSectionArrangement(working, sec3.id, "swell-dynamics");

  return { project: working, focusSectionId: sec2.id };
}

/**
 * Live Music Agent Diagnostics: inspects current OmpProject + Liberal Theory Analysis
 * and returns 1-3 concrete, plain-Chinese suggestions with 1-click executable fixes.
 */
export function diagnoseProjectForAgent(
  project: OmpProject,
  activeSectionId: string,
): AgentDiagnosticItem[] {
  const items: AgentDiagnosticItem[] = [];
  const bounds = getSectionTickBounds(project, activeSectionId);
  const analysis = analyzeProjectTheory(project);

  // 1. Avoid-note clash check in active section
  const avoidsInSec = analysis.melodyNotes.filter(
    (n) =>
      n.chordRole === "avoid-note" &&
      n.startTick >= bounds.startTick &&
      n.startTick < bounds.endTick,
  );
  if (avoidsInSec.length > 0) {
    const first = avoidsInSec[0]!;
    const barNum =
      bounds.section.startBar +
      Math.floor((first.startTick - bounds.startTick) / Math.max(1, bounds.barTicks));
    items.push({
      id: "diag-avoid",
      severity: "fix",
      badge: `Bar ${barNum}`,
      title: `发现 ${avoidsInSec.length} 处半音摩擦音`,
      detail: `${first.pitchName} 落在 ${first.activeChordSymbol ?? "当前和弦"} 上有轻微打架感（${first.resolutionHint ?? "下移半音更顺耳"}）。`,
      actionId: "fix-avoid-notes",
      actionLabel: "✨ 一键柔化修复",
    });
  }

  // 2. Empty melody check
  const secMelody = project.layers
    .find((l) => l.role === "melody")!
    .notes.filter((n) => n.startTick >= bounds.startTick && n.startTick < bounds.endTick);
  if (secMelody.length === 0) {
    items.push({
      id: "diag-empty-melody",
      severity: "tip",
      badge: bounds.section.name,
      title: "当前段落还没有主旋律动机",
      detail: "可以让搭档贴合现有和弦先生成一句 2 小节主题动机，再慢慢微调。",
      actionId: "spark-empty-melody",
      actionLabel: "🎲 贴合和弦生成动机",
    });
  }

  // 3. Static harmony check (if <= 4 notes per bar avg in harmony -> suggest flowing Ostinato arpeggio)
  const secHarmony = project.layers
    .find((l) => l.role === "harmony")!
    .notes.filter((n) => n.startTick >= bounds.startTick && n.startTick < bounds.endTick);
  const avgHarmonyPerBar = secHarmony.length / Math.max(1, bounds.section.barCount);
  if (avgHarmonyPerBar <= 4.2 && items.length < 2) {
    items.push({
      id: "diag-arp",
      severity: "tip",
      badge: "织体建议",
      title: "和声偏静态块状，可转为流动琶音",
      detail: "配乐里把长和弦拆成 8 分音符分解琶音（Ostinato），瞬间就有钢琴/游戏原声呼吸感。",
      actionId: "arpeggiate-active",
      actionLabel: "🎹 一键转流动琶音",
    });
  }

  // 4. Narrative contrast / 3-act check
  if (project.sections.length <= 2 && items.length < 3) {
    items.push({
      id: "diag-arc",
      severity: "tip",
      badge: "结构展开",
      title: "拉出「序章 → 展开 → 高潮」三段起伏",
      detail: "把第一段抽简成静谧引入、第二段流动琶音、再补一段升八度高潮，整曲叙事立刻立起来。",
      actionId: "create-three-act-arc",
      actionLabel: "🎬 一键生成三段起伏",
    });
  }

  // 5. Modal interchange color tip for major-family sections
  if (
    isMajorFamilyMode(bounds.section.keyMode) &&
    analysis.summaryStats.modalInterchangeCount === 0 &&
    items.length < 3
  ) {
    items.push({
      id: "diag-mi",
      severity: "tip",
      badge: "色彩加分",
      title: "大调顺阶略平，可加入同主音借用和弦",
      detail: "在段尾借入一个同主音小调 ivm6 和弦，能瞬间带出久石让/日系 RPG 的温柔回忆余韵。",
      actionId: "inject-modal-interchange",
      actionLabel: "🌅 加入回忆借用色",
    });
  }

  return items.slice(0, 3);
}

/**
 * Executes a 1-click diagnostic action cleanly.
 */
export function runAgentDiagnosticAction(
  project: OmpProject,
  activeSectionId: string,
  actionId: AgentDiagnosticActionId,
  seed = 19,
): AgentActionResult {
  if (actionId === "fix-avoid-notes") {
    const res = fixAvoidNotesInSection(project, activeSectionId);
    return {
      project: res.project,
      reply:
        res.fixedCount > 0
          ? `已柔化 ${res.fixedCount} 处摩擦音（${res.fixedNotesSummary.slice(0, 3).join("、")}），现在旋律和和弦贴合得非常顺滑！`
          : "当前段落没有检测到刺耳摩擦音，和声已经很干净。",
      appliedSummary: `柔化 ${res.fixedCount} 处摩擦音`,
      autoPlayMode: "section-loop",
    };
  }
  if (actionId === "arpeggiate-active") {
    const updated = developSectionArrangement(project, activeSectionId, "arpeggiate-harmony");
    return {
      project: updated,
      reply: "已把当前段落的块状和弦拆成 8 分音符流动琶音（Ostinato），试听一下画面流动感。",
      appliedSummary: "和声转 8 分流动琶音",
      autoPlayMode: "section-loop",
    };
  }
  if (actionId === "inject-modal-interchange") {
    const res = injectModalInterchangeInSection(project, activeSectionId);
    const arped = developSectionArrangement(res.project, activeSectionId, "arpeggiate-harmony");
    return {
      project: arped,
      reply: `已在当前段落尾声借入同主音小调和弦 ${res.chordSymbol}（Modal Interchange），并同步刷新了流动伴奏！`,
      appliedSummary: `借入回忆和弦 ${res.chordSymbol}`,
      autoPlayMode: "section-loop",
    };
  }
  if (actionId === "create-three-act-arc") {
    const res = createThreeActContrast(project);
    return {
      project: res.project,
      focusSectionId: res.focusSectionId,
      reply: "已为你搭好「序章静谧引入 → 主体流动琶音 → 高潮升八度渐强」三段式叙事起伏，点全曲试听感受整体推进！",
      appliedSummary: "拉出三段式配乐起伏",
      autoPlayMode: "full",
    };
  }
  const sparked = generateMotifInSection(project, activeSectionId, {
    contour: "arch",
    density: "lyrical",
    seed,
    velocity: 86,
  });
  return {
    project: sparked,
    reply: "已贴合当前和弦核音写出一句拱形抒情动机，不满意可以随时点「换一句」或让我改情绪。",
    appliedSummary: "生成新主题动机",
    autoPlayMode: "section-loop",
  };
}

/**
 * Offline Semantic Music Director & Iterative Co-Pilot:
 * Understands natural Chinese/English game soundtrack prompts, plans multi-act scenes
 * or performs surgical edits on the active section, always returning an educational summary.
 */
export function runMusicAgentPrompt(
  project: OmpProject,
  activeSectionId: string,
  rawPrompt: string,
  seed = 1,
): AgentActionResult {
  const text = rawPrompt.trim();
  const lower = text.toLowerCase();

  // 1. Detect multi-act scene director request (e.g. "废弃教堂", "森林", "Boss战", "星空", "古风", "新手村", "雨夜", "8bit")
  const sceneMatchers: Array<{
    keywords: string[];
    cardId: string;
    palette: StudioSoundPalette;
    reverb: number;
    title: string;
    introName: string;
    midName: string;
    climaxName: string;
    reason: string;
  }> = [
    {
      keywords: ["教堂", "废弃", "地下城", "潜行", "悬疑", "诡异", "暗黑", "dungeon", "stealth", "church"],
      cardId: "motion-dungeon-stealth",
      palette: "warm-strings",
      reverb: 0.56,
      title: "深夜废弃教堂 · 潜行配乐",
      introName: "序章 · 寂静回廊",
      midName: "探索 · 阴影低语",
      climaxName: "高潮 · 压迫逼近",
      reason: "采用 Phrygian 调式的 1→b2 暗黑半音摩擦 + 大厅长混响，前段抽简成稀疏弦乐，后段加入低频脉冲推高紧张感。",
    },
    {
      keywords: ["森林", "迷雾", "奇幻", "冒险", "野外", "rpg", "探索", "forest", "dorian"],
      cardId: "motion-mist-forest",
      palette: "felt-piano",
      reverb: 0.45,
      title: "迷雾森林 · 奇幻探索",
      introName: "序章 · 林间晨雾",
      midName: "探索 · 奇幻微光",
      climaxName: "高潮 · 远古遗迹",
      reason: "用 Dorian 调式标志性的小主→四大和弦营造“神秘中透着微光”的森林画面，中段用流动钢琴琶音带出探索步伐。",
    },
    {
      keywords: ["boss", "战斗", "史诗", "攻城", "燃", "紧张", "epic", "battle"],
      cardId: "motion-epic-boss",
      palette: "warm-strings",
      reverb: 0.44,
      title: "宿命之战 · 史诗管弦",
      introName: "序章 · 战前压阵",
      midName: "对峙 · 6/8 推进",
      climaxName: "高潮 · 宿命爆发",
      reason: "切到 6/8 史诗行进拍配定音鼓脉冲与宽广小调进行，高潮段旋律整体升高八度并渐强至 ff。",
    },
    {
      keywords: ["星空", "科幻", "深海", "宇宙", "太空", "空灵", "梦幻", "ambient", "scifi", "space"],
      cardId: "motion-starlight-scifi",
      palette: "scifi-ambient",
      reverb: 0.58,
      title: "星海遗迹 · 科幻氛围",
      introName: "序章 · 失重星海",
      midName: "漫游 · 光晕漂浮",
      climaxName: "升空 · 星轨回响",
      reason: "选用 Lydian 升四度梦幻调式配 58% 空间混响与科幻铺底音色，保留极简稀疏长音营造失重漂浮感。",
    },
    {
      keywords: ["古风", "东方", "仙侠", "竹林", "古镇", "武侠", "山水", "五声", "eastern"],
      cardId: "motion-eastern-bamboo",
      palette: "eastern-pluck",
      reverb: 0.46,
      title: "竹林古镇 · 东方雅韵",
      introName: "序章 · 清风拂竹",
      midName: "漫步 · 流水拨弦",
      climaxName: "登高 · 山水舒展",
      reason: "以五声音阶彻底规避尖锐半音，搭配东方拨弦流水音色与 8 分分解织体，自然呈现清雅山水意境。",
    },
    {
      keywords: ["华尔兹", "雨", "悲伤", "离别", "回忆", "孤独", "废墟", "waltz", "sad"],
      cardId: "motion-ruins-waltz",
      palette: "felt-piano",
      reverb: 0.5,
      title: "雨夜废墟 · 孤独华尔兹",
      introName: "序章 · 孤灯独白",
      midName: "回忆 · 三拍摇曳",
      climaxName: "余温 · 深情倾诉",
      reason: "使用 3/4 华尔兹圆舞曲拍号与柔和三角钢音色，下行叹息轮廓配大厅混响，克制又有电影叙事感。",
    },
    {
      keywords: ["新手村", "治愈", "日常", "温暖", "小镇", "阳光", "清晨", "village", "healing"],
      cardId: "motion-village-healing",
      palette: "felt-piano",
      reverb: 0.38,
      title: "暖阳新手村 · 日常 BGM",
      introName: "序章 · 晨光苏醒",
      midName: "漫步 · 小镇日常",
      climaxName: "欢聚 · 暖阳高照",
      reason: "大调暖色和弦配无鼓 8 分钢琴分解琶音，拱形轻摇旋律极适合作为游戏主界面或小镇无缝循环 BGM。",
    },
    {
      keywords: ["8bit", "8-bit", "像素", "复古", "红白机", "chiptune", "retro"],
      cardId: "motion-mist-forest",
      palette: "retro-chiptune",
      reverb: 0.12,
      title: "像素冒险 · 8-bit 复古 BGM",
      introName: "序章 · 启程画面",
      midName: "关卡 · 像素疾走",
      climaxName: "冲刺 · 终局乐章",
      reason: "切换至经典 8-bit 复古方波/三角波音色，调低混响保持像素清晰度，配清晰律动适合独立像素游戏。",
    },
  ];

  const wantsMultiAct =
    text.includes("三段") ||
    text.includes("整首") ||
    text.includes("高潮") ||
    text.includes("写一段") ||
    text.includes("配乐") ||
    text.includes("场景");

  const matchedScene = sceneMatchers.find((m) =>
    m.keywords.some((kw) => lower.includes(kw)),
  );

  if (matchedScene && (wantsMultiAct || text.length >= 6)) {
    const card = MOTION_INSPIRATION_CARDS.find((c) => c.id === matchedScene.cardId)!;
    let working: OmpProject = {
      ...project,
      title: matchedScene.title,
      sections: [
        {
          id: "sec-act1",
          name: matchedScene.introName,
          kind: "Intro",
          startBar: 1,
          barCount: 4,
          keyTonic: "C",
          keyMode: "major",
          timeSignature: [4, 4],
        },
        {
          id: "sec-act2",
          name: matchedScene.midName,
          kind: "Instrumental",
          startBar: 5,
          barCount: 4,
          keyTonic: "C",
          keyMode: "major",
          timeSignature: [4, 4],
        },
        {
          id: "sec-act3",
          name: matchedScene.climaxName,
          kind: "Chorus",
          startBar: 9,
          barCount: 4,
          keyTonic: "C",
          keyMode: "major",
          timeSignature: [4, 4],
        },
      ],
      chords: [],
      layers: project.layers.map((l) => ({ ...l, notes: [] })),
    };

    // Build all 3 acts with progressive orchestration contrast
    working = applyMotionCardToSection(working, "sec-act1", card.id, 2);
    working = developSectionArrangement(working, "sec-act1", "strip-to-quiet");

    working = applyMotionCardToSection(working, "sec-act2", card.id, 0);
    working = developSectionArrangement(working, "sec-act2", "arpeggiate-harmony");

    working = applyMotionCardToSection(working, "sec-act3", card.id, 1);
    working = developSectionArrangement(working, "sec-act3", "lift-melody-octave");
    working = developSectionArrangement(working, "sec-act3", "swell-dynamics");

    return {
      project: working,
      focusSectionId: "sec-act2",
      recommendedPalette: matchedScene.palette,
      recommendedReverb: matchedScene.reverb,
      appliedSummary: `已导演生成 3 段式「${matchedScene.title}」`,
      reply: `已为你规划并写入 3 段式配乐《${matchedScene.title}》（${matchedScene.introName} → ${matchedScene.midName} → ${matchedScene.climaxName}）。${matchedScene.reason}`,
      autoPlayMode: "full",
    };
  }

  // 2. Surgical iterative commands on the active section
  if (lower.includes("柔化") || lower.includes("刺耳") || lower.includes("修复") || lower.includes("打架")) {
    return runAgentDiagnosticAction(project, activeSectionId, "fix-avoid-notes", seed);
  }
  if (lower.includes("琶音") || lower.includes("流动") || lower.includes("分解")) {
    return runAgentDiagnosticAction(project, activeSectionId, "arpeggiate-active", seed);
  }
  if (lower.includes("借用") || lower.includes("回忆") || lower.includes("fm6") || lower.includes("不舍")) {
    return runAgentDiagnosticAction(project, activeSectionId, "inject-modal-interchange", seed);
  }
  if (lower.includes("三段") || lower.includes("起伏") || lower.includes("层次")) {
    return runAgentDiagnosticAction(project, activeSectionId, "create-three-act-arc", seed);
  }
  if (lower.includes("安静") || lower.includes("轻") || lower.includes("抽简") || lower.includes("去鼓")) {
    const updated = developSectionArrangement(project, activeSectionId, "strip-to-quiet");
    return {
      project: updated,
      reply: "已清空当前段落的打击乐并柔化所有声部力度，瞬间留出安静的呼吸空间。",
      appliedSummary: "当前段抽简为静谧织体",
      recommendedReverb: 0.48,
      autoPlayMode: "section-loop",
    };
  }
  if (lower.includes("高潮") || lower.includes("八度") || lower.includes("燃") || lower.includes("爆发")) {
    let updated = developSectionArrangement(project, activeSectionId, "lift-melody-octave");
    updated = developSectionArrangement(updated, activeSectionId, "swell-dynamics");
    return {
      project: updated,
      reply: "已把当前段落主旋律升高一个八度并加上渐强起伏，情绪张力立刻推到高潮！",
      appliedSummary: "旋律升八度并渐强推向高潮",
      autoPlayMode: "section-loop",
    };
  }
  if (lower.includes("尾声") || lower.includes("收尾") || lower.includes("结局") || lower.includes("outro")) {
    const added = addProjectSection(project, {
      name: "尾声 · 余韵收束",
      kind: "Outro",
      barCount: 4,
    });
    let updated = applyRecipeToSection(added.project, added.newSectionId, "cinematic-sdm", {
      applySceneMetadata: false,
    });
    updated = generateMotifInSection(updated, added.newSectionId, {
      contour: "descending",
      density: "sparse",
      seed: seed + 17,
      velocity: 68,
    });
    updated = developSectionArrangement(updated, added.newSectionId, "strip-to-quiet");
    return {
      project: updated,
      focusSectionId: added.newSectionId,
      reply: "已在曲尾新增 4 小节「尾声 · 余韵收束」，采用下行稀疏动机与同主音借用和弦安静淡出。",
      appliedSummary: "新增 4 小节安静尾声",
      recommendedReverb: 0.52,
      autoPlayMode: "section-loop",
    };
  }

  // Default: interpret desired mood/contour and spark a fresh motif for the active section
  const contour: MotifContour = lower.includes("下") || lower.includes("悲")
    ? "descending"
    : lower.includes("上") || lower.includes("希望") || lower.includes("亮")
      ? "ascending"
      : lower.includes("悬") || lower.includes("空") || lower.includes("漂")
        ? "floating"
        : "arch";
  const density: MotifDensity = lower.includes("疏") || lower.includes("慢") || lower.includes("长")
    ? "sparse"
    : lower.includes("密") || lower.includes("快") || lower.includes("流")
      ? "flowing"
      : "lyrical";

  const updated = generateMotifInSection(project, activeSectionId, {
    contour,
    density,
    seed: seed + 7,
    velocity: 84,
  });
  const sec = getAllSectionTickBounds(updated).find((b) => b.section.id === activeSectionId)?.section;
  return {
    project: updated,
    reply: `已根据你的方向「${text || "新灵感"}」为段落「${sec?.name ?? "当前段"}」重新生成了一句贴合和弦的旋律动机（轮廓：${contour} / 密度：${density}），试听看看感觉如何！`,
    appliedSummary: "按指令重写本段旋律动机",
    autoPlayMode: "section-loop",
  };
}
