import { Chord, Note } from "tonal";
import type { ChordEvent, MusicalMode, NoteEvent, OmpProject } from "./schema.js";
import { isMajorFamilyMode } from "./theory.js";

export type GenreWorkspaceMode = "soundtrack" | "pop-acg" | "electronic-lofi" | "all";

export interface TheoryGlossaryCard {
  termId: string;
  title: string;
  conciseSummary: string;
  usageTip: string;
  soundQuestRefUrl: string;
}

/**
 * Self-authored concise theory glossary cards (zero verbatim copying of copyrighted SoundQuest text,
 * paired with external reference links per PRD Section 2.3).
 */
export const THEORY_GLOSSARY: Record<string, TheoryGlossaryCard> = {
  Tonic: {
    termId: "Tonic",
    title: "主功能区 (Tonic · I / iii / vi)",
    conciseSummary: "调性引力场的回归中心。I 级最稳固，vi 与 iii 级兼具稳定感与柔和情绪阴影。",
    usageTip: "段落收束用 I，若想避免句号感过重、延续呼吸感可用 vi 或 Imaj7/5 替代。",
    soundQuestRefUrl: "https://music-theory.aizcutei.com/",
  },
  Subdominant: {
    termId: "Subdominant",
    title: "下属功能区 (Subdominant · IV / ii)",
    conciseSummary: "脱离主和弦静态平衡、向外打开视野的离心推进区。",
    usageTip: "现代流行常直接以 IVmaj7 作为副歌第一小节起点（如王道进行），瞬间营造开阔感。",
    soundQuestRefUrl: "https://music-theory.aizcutei.com/",
  },
  Dominant: {
    termId: "Dominant",
    title: "属功能区 (Dominant · V7 / vii°)",
    conciseSummary: "包含调内导音与三全音不稳定音程，产生向主和弦强烈收束的向心张力。",
    usageTip: "若觉得纯 V7 过于传统，可用 V7sus4 或 IV/V（分数属和弦）柔化棱角。",
    soundQuestRefUrl: "https://music-theory.aizcutei.com/",
  },
  SecondaryDominant: {
    termId: "SecondaryDominant",
    title: "副属和弦 (Secondary Dominant · V7/x)",
    conciseSummary: "临时借用目标顺阶和弦的属七和弦，在调内制造局部半音导音与瞬时推进高潮。",
    usageTip: "最常用的是 III7（V7/vi，丸之内进行核心）与 A7（C大调中的 V7/ii）。",
    soundQuestRefUrl: "https://music-theory.aizcutei.com/",
  },
  ModalInterchange: {
    termId: "ModalInterchange",
    title: "同主音调式借用 (Modal Interchange)",
    conciseSummary: "保持主音不变，从同主音小调（或其他平行调式）借入和弦，瞬间切换明暗冷暖滤镜。",
    usageTip: "大调副歌尾声插入 ivm6（如 C大调借 Fm6），利用 6→b6→5 半音下行带来强烈的余韵感。",
    soundQuestRefUrl: "https://music-theory.aizcutei.com/",
  },
  FourLayerArchitecture: {
    termId: "FourLayerArchitecture",
    title: "现代 DAW 四层编曲骨架",
    conciseSummary: "将现代流行与电子编曲解构为互不打架的四个频段/职责层：鼓律动、贝斯根音、上部和声铺底、主旋律焦点。",
    usageTip: "先立住鼓与贝斯的律动咬合，再用上部和声填充中频色彩，给主旋律留出呼吸空隙。",
    soundQuestRefUrl: "https://music-theory.aizcutei.com/",
  },
};

export interface GenreRecipe {
  id: string;
  name: string;
  genre: string;
  workspaceMode: Exclude<GenreWorkspaceMode, "all">;
  sceneTag: string;
  romanTemplate: string;
  description: string;
  /** Semitone offsets relative to section tonic (or major ref when tonicRelative !== true) */
  degreesSemitonesInMajor: Array<{ semitone: number; suffix: string; comment: string }>;
  tonicRelative?: boolean;
  recommendedTonic?: string;
  recommendedMode?: MusicalMode;
  recommendedTimeSignature?: [number, 2 | 4 | 8 | 16];
  recommendedBpm?: number;
  muteDrumsByDefault?: boolean;
  grooveStyle:
    | "pop-8beat"
    | "neosoul-sync"
    | "edm-four-floor"
    | "cinematic-half"
    | "piano-arpeggio"
    | "orchestral-pulse"
    | "ambient-drone"
    | "waltz-3-4"
    | "epic-6-8";
}

export const GENRE_RECIPES: GenreRecipe[] = [
  {
    id: "soundtrack-healing-piano",
    name: "✨ 治愈钢琴 / 小镇日常 BGM",
    genre: "Soundtrack / Healing Piano / Daily BGM",
    workspaceMode: "soundtrack",
    sceneTag: "治愈钢琴 · 日常探索",
    romanTemplate: "IVmaj7 → V/IV → iiim7 → vim7",
    description: "以柔和 8 分音符钢琴分解琶音（Ostinato）托起温暖大调色彩，默认静鼓，适合治愈钢琴曲与游戏小镇日常 BGM。",
    degreesSemitonesInMajor: [
      { semitone: 5, suffix: "maj7", comment: "IVmaj7 晨光暖色起点" },
      { semitone: 7, suffix: "add9", comment: "Vadd9 清透推进" },
      { semitone: 4, suffix: "m7", comment: "iiim7 柔和微光" },
      { semitone: 9, suffix: "m9", comment: "vim9 温暖情绪落点" },
    ],
    recommendedTonic: "C",
    recommendedMode: "major",
    recommendedTimeSignature: [4, 4],
    recommendedBpm: 92,
    muteDrumsByDefault: true,
    grooveStyle: "piano-arpeggio",
  },
  {
    id: "soundtrack-fantasy-dorian",
    name: "🌲 奇幻探索 / 冒险原声 (Dorian)",
    genre: "Soundtrack / Fantasy RPG / Adventure",
    workspaceMode: "soundtrack",
    sceneTag: "奇幻探索 · 神秘冒险",
    romanTemplate: "im7 → IV → bVIImaj7 → im9",
    description: "采用多利亚调式（Dorian）标志性的 i → IV 大和弦明暗对比，配流动琶音与轻低音脉冲，极具奇幻游戏原声画面感。",
    tonicRelative: true,
    degreesSemitonesInMajor: [
      { semitone: 0, suffix: "m7", comment: "im7 神秘探索基底" },
      { semitone: 5, suffix: "", comment: "IV 大和弦（Dorian 特征自然6音），透出林间微光" },
      { semitone: 10, suffix: "maj7", comment: "bVIImaj7 开阔远景" },
      { semitone: 0, suffix: "m9", comment: "im9 回环悬念收束" },
    ],
    recommendedTonic: "D",
    recommendedMode: "dorian",
    recommendedTimeSignature: [4, 4],
    recommendedBpm: 104,
    muteDrumsByDefault: false,
    grooveStyle: "orchestral-pulse",
  },
  {
    id: "soundtrack-waltz-memories",
    name: "🌧️ 孤独华尔兹 / 怀旧独奏 (3/4 拍)",
    genre: "Soundtrack / Solo Piano Waltz / Film",
    workspaceMode: "soundtrack",
    sceneTag: "3/4 华尔兹 · 电影回忆",
    romanTemplate: "im → bVImaj7 → bIII → V7",
    description: "经典 3/4 三拍子「强-弱-弱」圆舞曲伴奏与自然小调回环，一秒进入久石让/欧洲电影配乐般的怀旧叙事。",
    tonicRelative: true,
    degreesSemitonesInMajor: [
      { semitone: 0, suffix: "m", comment: "im 独白起步" },
      { semitone: 8, suffix: "maj7", comment: "bVImaj7 温柔回忆铺开" },
      { semitone: 3, suffix: "maj7", comment: "bIIImaj7 短暂光亮" },
      { semitone: 7, suffix: "7", comment: "V7 导音拉回主小调" },
    ],
    recommendedTonic: "A",
    recommendedMode: "minor",
    recommendedTimeSignature: [3, 4],
    recommendedBpm: 108,
    muteDrumsByDefault: true,
    grooveStyle: "waltz-3-4",
  },
  {
    id: "soundtrack-epic-orchestra",
    name: "⚔️ 史诗管弦 / 战斗叙事 (6/8 拍)",
    genre: "Soundtrack / Epic Orchestral / Boss BGM",
    workspaceMode: "soundtrack",
    sceneTag: "史诗管弦 · 6/8 推进",
    romanTemplate: "im → bVI → bIII → bVII",
    description: "6/8 拍史诗行进律动叠加定音鼓低频脉冲与宽广和声，适合大场面剧情推进或 Boss 战配乐骨架。",
    tonicRelative: true,
    degreesSemitonesInMajor: [
      { semitone: 0, suffix: "m", comment: "im 史诗序幕压阵" },
      { semitone: 8, suffix: "", comment: "bVI 气势抬升" },
      { semitone: 3, suffix: "", comment: "bIII 英雄号角展开" },
      { semitone: 10, suffix: "", comment: "bVII 史诗全音推进回环" },
    ],
    recommendedTonic: "D",
    recommendedMode: "minor",
    recommendedTimeSignature: [6, 8],
    recommendedBpm: 122,
    muteDrumsByDefault: false,
    grooveStyle: "epic-6-8",
  },
  {
    id: "soundtrack-ambient-scifi",
    name: "🌌 科幻氛围 / 星空漂浮 (Lydian)",
    genre: "Soundtrack / Ambient / Sci-Fi Electronic",
    workspaceMode: "soundtrack",
    sceneTag: "科幻氛围 · 梦幻 Lydian",
    romanTemplate: "Imaj7 → II → Imaj9 → II/I",
    description: "用利底亚调式（Lydian）招牌的 I → II 漂浮和弦与极简持续长音（Drone），打造星空、深海与科幻场景空间感。",
    tonicRelative: true,
    degreesSemitonesInMajor: [
      { semitone: 0, suffix: "maj7", comment: "Imaj7 失重星海铺底" },
      { semitone: 2, suffix: "", comment: "II 大和弦（Lydian #4 梦境微光）" },
      { semitone: 0, suffix: "maj9", comment: "Imaj9 透明延伸呼吸" },
      { semitone: 7, suffix: "add9", comment: "Vadd9 远景悬浮" },
    ],
    recommendedTonic: "F",
    recommendedMode: "lydian",
    recommendedTimeSignature: [4, 4],
    recommendedBpm: 76,
    muteDrumsByDefault: true,
    grooveStyle: "ambient-drone",
  },
  {
    id: "soundtrack-eastern-pentatonic",
    name: "⛩️ 东方雅韵 / 古风纯音乐 (五声音阶)",
    genre: "Soundtrack / Eastern Pentatonic / Acoustic",
    workspaceMode: "soundtrack",
    sceneTag: "东方五声 · 流水拨弦",
    romanTemplate: "im7 → bVIIadd9 → bVImaj7 → bVII",
    description: "避开尖锐半音摩擦，以五声音阶安全音与流水拨弦琶音营造清雅古风与东方意境。",
    tonicRelative: true,
    degreesSemitonesInMajor: [
      { semitone: 0, suffix: "m7", comment: "羽调主和弦沉静铺陈" },
      { semitone: 10, suffix: "add9", comment: "bVIIadd9 留白过渡" },
      { semitone: 8, suffix: "maj7", comment: "bVImaj7 山水意境舒展" },
      { semitone: 10, suffix: "sus4", comment: "bVIIsus4 飘逸回转" },
    ],
    recommendedTonic: "A",
    recommendedMode: "pentatonic-minor",
    recommendedTimeSignature: [4, 4],
    recommendedBpm: 86,
    muteDrumsByDefault: true,
    grooveStyle: "piano-arpeggio",
  },
  {
    id: "soundtrack-dungeon-phrygian",
    name: "🕯️ 地下城潜行 / 悬疑解谜 (Phrygian)",
    genre: "Soundtrack / Dungeon / Stealth & Tension",
    workspaceMode: "soundtrack",
    sceneTag: "地下城潜行 · 悬疑压迫",
    romanTemplate: "im → bII → im → bVII",
    description: "利用弗里吉亚调式（Phrygian）招牌的 1 → b2 小二度半音摩擦与低音持续音（Drone），一秒营造潜行紧张与暗黑解谜感。",
    tonicRelative: true,
    degreesSemitonesInMajor: [
      { semitone: 0, suffix: "m", comment: "im 幽暗低频压阵" },
      { semitone: 1, suffix: "", comment: "bII（Phrygian 标志性 b2 紧张摩擦）" },
      { semitone: 0, suffix: "m", comment: "im 回落屏息" },
      { semitone: 10, suffix: "m", comment: "bviim 阴影潜行过渡" },
    ],
    recommendedTonic: "E",
    recommendedMode: "phrygian",
    recommendedTimeSignature: [4, 4],
    recommendedBpm: 84,
    muteDrumsByDefault: false,
    grooveStyle: "orchestral-pulse",
  },
  {
    id: "cinematic-sdm",
    name: "🌅 黄昏借用收束 (Imaj7→I7→IVmaj7→ivm6)",
    genre: "BGM / Ballad / Game Soundtrack",
    workspaceMode: "soundtrack",
    sceneTag: "感伤收束 · 同主音借用",
    romanTemplate: "Imaj7 → V7/IV → IVmaj7 → ivm6",
    description: "利用自然大调 5→#5→6→b6→5 的内声部半音线与同主音小调 ivm6 借用，塑造电影级叙事余韵。",
    degreesSemitonesInMajor: [
      { semitone: 0, suffix: "maj7", comment: "Imaj7 平静开篇" },
      { semitone: 0, suffix: "7", comment: "I7 (V7/IV) 推向下属区" },
      { semitone: 5, suffix: "maj7", comment: "IVmaj7 情感舒展" },
      { semitone: 5, suffix: "m6", comment: "ivm6 同主音小调借用收束" },
    ],
    grooveStyle: "cinematic-half",
  },
  {
    id: "jpop-royal-road",
    name: "王道进行 (Royal Road IV→V→iii→vi)",
    genre: "J-Pop / Anime Pop",
    workspaceMode: "pop-acg",
    sceneTag: "流行 / 二次元",
    romanTemplate: "IVmaj7 → V7 → iiim7 → vim7",
    description: "以 IVmaj7 开篇悬置主音，经属七与中音和弦落向小主六级，兼顾明亮推进与青春感伤。",
    degreesSemitonesInMajor: [
      { semitone: 5, suffix: "maj7", comment: "IVmaj7 开阔切入" },
      { semitone: 7, suffix: "7", comment: "V7 推进张力" },
      { semitone: 4, suffix: "m7", comment: "iiim7 柔和中转" },
      { semitone: 9, suffix: "m7", comment: "vim7 情绪落点" },
    ],
    grooveStyle: "pop-8beat",
  },
  {
    id: "marunouchi-urban",
    name: "丸之内都会进行 (IVmaj7→III7→vim7→I7)",
    genre: "City Pop / Neo-Soul / R&B",
    workspaceMode: "electronic-lofi",
    sceneTag: "都会 / Lo-fi",
    romanTemplate: "IVmaj7 → V7/vi → vim7 → V7/IV",
    description: "利用两个副属七和弦（III7 指向 vim7，I7 循环指向首小节 IVmaj7）形成无限循环的都会律动。",
    degreesSemitonesInMajor: [
      { semitone: 5, suffix: "maj7", comment: "IVmaj7 都会暖色起点" },
      { semitone: 4, suffix: "7", comment: "III7 (V7/vi) 副属半音引燃" },
      { semitone: 9, suffix: "m7", comment: "vim7 顺滑解决" },
      { semitone: 0, suffix: "7", comment: "I7 (V7/IV) 回环拉向下一轮 IVmaj7" },
    ],
    grooveStyle: "neosoul-sync",
  },
  {
    id: "edm-anthem",
    name: "电子圣歌推进 (vim→IV→I→V)",
    genre: "EDM / Synthwave / Pop Rock",
    workspaceMode: "electronic-lofi",
    sceneTag: "电子 / Synthwave",
    romanTemplate: "vim7 → IVadd9 → I → V",
    description: "小主六级蓄力起步，逐小节抬升明亮能量，适配 Four-on-the-Floor 底鼓与反拍贝斯。",
    degreesSemitonesInMajor: [
      { semitone: 9, suffix: "m7", comment: "vim7 蓄能铺垫" },
      { semitone: 5, suffix: "maj7", comment: "IVmaj7 打开声场" },
      { semitone: 0, suffix: "maj7", comment: "Imaj7 释放主音" },
      { semitone: 7, suffix: "7", comment: "V7 推向下一循环顶点" },
    ],
    grooveStyle: "edm-four-floor",
  },
];

export interface MotionInspirationExample {
  label: string;
  contour: "ascending" | "arch" | "descending" | "floating";
  density: "sparse" | "lyrical" | "flowing";
  seed: number;
  velocity: number;
}

export interface MotionInspirationCard {
  id: string;
  workspaceMode: Exclude<GenreWorkspaceMode, "all">;
  icon: string;
  title: string;
  sceneSubtitle: string;
  emotionLabel: string;
  motionLabel: string;
  recipeId: string;
  recommendedReverb: number;
  soundPalette: "soundtrack-warm" | "modern-synth";
  accentColor: string;
  examples: MotionInspirationExample[];
}

export const MOTION_INSPIRATION_CARDS: MotionInspirationCard[] = [
  {
    id: "motion-village-healing",
    workspaceMode: "soundtrack",
    icon: "🏡",
    title: "暖阳新手村 / 日常界面",
    sceneSubtitle: "治愈系小镇 · 钢琴流水琶音 · 无鼓留白",
    emotionLabel: "治愈 · 松弛 · 亲切",
    motionLabel: "⌒ 拱形轻摇",
    recipeId: "soundtrack-healing-piano",
    recommendedReverb: 0.38,
    soundPalette: "soundtrack-warm",
    accentColor: "#10b981",
    examples: [
      { label: "例1：晨光问候主题", contour: "arch", density: "lyrical", seed: 11, velocity: 82 },
      { label: "例2：小镇散步轻快句", contour: "ascending", density: "flowing", seed: 23, velocity: 86 },
      { label: "例3：午后窗边慢呼吸", contour: "floating", density: "sparse", seed: 37, velocity: 72 },
    ],
  },
  {
    id: "motion-mist-forest",
    workspaceMode: "soundtrack",
    icon: "🌲",
    title: "迷雾森林 / 野外探索",
    sceneSubtitle: "Dorian 神秘微光 · 探索脉动",
    emotionLabel: "神秘 · 好奇 · 微光",
    motionLabel: "〰 悬停盘旋",
    recipeId: "soundtrack-fantasy-dorian",
    recommendedReverb: 0.44,
    soundPalette: "soundtrack-warm",
    accentColor: "#38bdf8",
    examples: [
      { label: "例1：林间试探动机", contour: "floating", density: "lyrical", seed: 14, velocity: 84 },
      { label: "例2：发现遗迹上扬", contour: "ascending", density: "flowing", seed: 29, velocity: 90 },
      { label: "例3：古树深处回声", contour: "arch", density: "sparse", seed: 41, velocity: 76 },
    ],
  },
  {
    id: "motion-starlight-scifi",
    workspaceMode: "soundtrack",
    icon: "🌌",
    title: "星空遗迹 / 科幻深海",
    sceneSubtitle: "Lydian 梦幻光晕 · 失重长铺底",
    emotionLabel: "宏大孤独 · 梦幻失重",
    motionLabel: "☁️ 慢速漂浮",
    recipeId: "soundtrack-ambient-scifi",
    recommendedReverb: 0.56,
    soundPalette: "soundtrack-warm",
    accentColor: "#a855f7",
    examples: [
      { label: "例1：星海漂浮长音", contour: "floating", density: "sparse", seed: 7, velocity: 74 },
      { label: "例2：引力升空微光", contour: "ascending", density: "lyrical", seed: 19, velocity: 78 },
      { label: "例3：远古信号呼吸", contour: "arch", density: "sparse", seed: 53, velocity: 70 },
    ],
  },
  {
    id: "motion-ruins-waltz",
    workspaceMode: "soundtrack",
    icon: "🌧️",
    title: "废墟回忆 / 角色离别",
    sceneSubtitle: "3/4 拍孤独华尔兹 · 电影级独奏",
    emotionLabel: "怀旧 · 克制忧伤",
    motionLabel: "↘ 叹息下行",
    recipeId: "soundtrack-waltz-memories",
    recommendedReverb: 0.48,
    soundPalette: "soundtrack-warm",
    accentColor: "#60a5fa",
    examples: [
      { label: "例1：雨夜叹息独白", contour: "descending", density: "lyrical", seed: 13, velocity: 78 },
      { label: "例2：旋转八音盒回忆", contour: "arch", density: "flowing", seed: 31, velocity: 82 },
      { label: "例3：寂静余温尾韵", contour: "descending", density: "sparse", seed: 47, velocity: 68 },
    ],
  },
  {
    id: "motion-epic-boss",
    workspaceMode: "soundtrack",
    icon: "⚔️",
    title: "宿命 Boss 战 / 攻城高潮",
    sceneSubtitle: "6/8 史诗行进 · 定音鼓脉冲",
    emotionLabel: "史诗 · 压迫 · 燃",
    motionLabel: "⚡ 急促冲击爆发",
    recipeId: "soundtrack-epic-orchestra",
    recommendedReverb: 0.42,
    soundPalette: "soundtrack-warm",
    accentColor: "#f43f5e",
    examples: [
      { label: "例1：号角冲锋动机", contour: "ascending", density: "flowing", seed: 5, velocity: 106 },
      { label: "例2：宿命对峙拱形", contour: "arch", density: "lyrical", seed: 21, velocity: 102 },
      { label: "例3：重压回旋逼近", contour: "descending", density: "flowing", seed: 39, velocity: 108 },
    ],
  },
  {
    id: "motion-eastern-bamboo",
    workspaceMode: "soundtrack",
    icon: "⛩️",
    title: "东方古镇 / 仙侠山水",
    sceneSubtitle: "五声音阶 · 流水拨弦 · 零刺耳半音",
    emotionLabel: "清雅 · 飘逸 · 留白",
    motionLabel: "↗ 跳进后滑落",
    recipeId: "soundtrack-eastern-pentatonic",
    recommendedReverb: 0.46,
    soundPalette: "soundtrack-warm",
    accentColor: "#f59e0b",
    examples: [
      { label: "例1：竹林清风主题", contour: "arch", density: "lyrical", seed: 9, velocity: 82 },
      { label: "例2：轻舟流水行板", contour: "ascending", density: "flowing", seed: 27, velocity: 86 },
      { label: "例3：孤山远眺留白", contour: "descending", density: "sparse", seed: 43, velocity: 74 },
    ],
  },
  {
    id: "motion-dungeon-stealth",
    workspaceMode: "soundtrack",
    icon: "🕯️",
    title: "地下城潜行 / 悬疑解谜",
    sceneSubtitle: "Phrygian b2 暗黑摩擦 · 低频压迫",
    emotionLabel: "紧张 · 屏息 · 诡秘",
    motionLabel: "🔒 窄音程试探",
    recipeId: "soundtrack-dungeon-phrygian",
    recommendedReverb: 0.5,
    soundPalette: "soundtrack-warm",
    accentColor: "#fb7185",
    examples: [
      { label: "例1：暗道脚步试探", contour: "floating", density: "sparse", seed: 17, velocity: 80 },
      { label: "例2：机关逼近紧缩", contour: "descending", density: "flowing", seed: 33, velocity: 88 },
      { label: "例3：迷宫阴影低语", contour: "floating", density: "lyrical", seed: 51, velocity: 76 },
    ],
  },
  {
    id: "motion-ending-sunset",
    workspaceMode: "soundtrack",
    icon: "🌅",
    title: "通关结局 / 旅途归来",
    sceneSubtitle: "大调铺展 · ivm6 黄昏借用余韵",
    emotionLabel: "释怀 · 温暖 · 不舍",
    motionLabel: "↗ 宽阔上行收束",
    recipeId: "cinematic-sdm",
    recommendedReverb: 0.45,
    soundPalette: "soundtrack-warm",
    accentColor: "#fb923c",
    examples: [
      { label: "例1：夕阳归途主题", contour: "ascending", density: "lyrical", seed: 12, velocity: 88 },
      { label: "例2：字幕滚动舒展", contour: "arch", density: "sparse", seed: 26, velocity: 80 },
      { label: "例3：终章微笑告别", contour: "descending", density: "lyrical", seed: 44, velocity: 84 },
    ],
  },
  {
    id: "motion-jpop-youth",
    workspaceMode: "pop-acg",
    icon: "🎤",
    title: "青春动画 OP / 王道副歌",
    sceneSubtitle: "IV→V→iii→vi 王道推进 · 明亮抓耳",
    emotionLabel: "元气 · 憧憬 · 疾走感",
    motionLabel: "↗ 上行记忆 Hook",
    recipeId: "jpop-royal-road",
    recommendedReverb: 0.16,
    soundPalette: "modern-synth",
    accentColor: "#38bdf8",
    examples: [
      { label: "例1：王道副歌 Hook", contour: "ascending", density: "flowing", seed: 15, velocity: 96 },
      { label: "例2：校园晴空主歌", contour: "arch", density: "lyrical", seed: 28, velocity: 90 },
      { label: "例3：奔跑尾句抬升", contour: "ascending", density: "lyrical", seed: 42, velocity: 94 },
    ],
  },
  {
    id: "motion-citypop-night",
    workspaceMode: "electronic-lofi",
    icon: "🌃",
    title: "都会霓虹 / Lo-fi 夜晚",
    sceneSubtitle: "丸之内双副属循环 · 慵懒摇摆",
    emotionLabel: "都会 · 慵懒 · 微醺",
    motionLabel: "〰 切分律动盘旋",
    recipeId: "marunouchi-urban",
    recommendedReverb: 0.22,
    soundPalette: "modern-synth",
    accentColor: "#c084fc",
    examples: [
      { label: "例1：夜车霓虹动机", contour: "floating", density: "lyrical", seed: 18, velocity: 88 },
      { label: "例2：微醺都会滑步", contour: "descending", density: "flowing", seed: 34, velocity: 92 },
      { label: "例3：咖啡馆轻呼吸", contour: "arch", density: "sparse", seed: 49, velocity: 82 },
    ],
  },
  {
    id: "motion-synthwave-drive",
    workspaceMode: "electronic-lofi",
    icon: "⚡",
    title: "赛博疾驰 / 电子圣歌",
    sceneSubtitle: "四拍底鼓 · 反拍贝斯 · 能量抬升",
    emotionLabel: "高能 · 未来感 · 推进",
    motionLabel: "⚡ 脉冲爬升",
    recipeId: "edm-anthem",
    recommendedReverb: 0.2,
    soundPalette: "modern-synth",
    accentColor: "#22d3ee",
    examples: [
      { label: "例1：霓虹高速主音", contour: "ascending", density: "flowing", seed: 10, velocity: 102 },
      { label: "例2：赛博脉冲旋律", contour: "arch", density: "flowing", seed: 24, velocity: 98 },
      { label: "例3：星际巡航长音", contour: "floating", density: "lyrical", seed: 38, velocity: 92 },
    ],
  },
];

const PITCH_NAMES_SHARP = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

/**
 * Deterministically applies a 4-bar genre chord + 4-layer groove/bass/harmony arrangement recipe
 * onto a target section in `project.omp.json` while preserving user melody notes outside overwritten range
 * or keeping existing melody intact!
 */
export function applyRecipeToSection(
  project: OmpProject,
  sectionId: string,
  recipeId: string,
  options?: { applySceneMetadata?: boolean },
): OmpProject {
  const recipe = GENRE_RECIPES.find((r) => r.id === recipeId);
  if (!recipe) throw new Error(`Unknown recipe: ${recipeId}`);

  const applyMeta = options?.applySceneMetadata ?? false;
  const workingSections = project.sections.map((s) => {
    if (s.id !== sectionId || !applyMeta) return s;
    return {
      ...s,
      keyTonic: recipe.recommendedTonic ?? s.keyTonic,
      keyMode: recipe.recommendedMode ?? s.keyMode,
      timeSignature: recipe.recommendedTimeSignature ?? s.timeSignature,
    };
  });

  const sortedSections = [...workingSections].sort((a, b) => a.startBar - b.startBar);
  let secStartTick = 0;
  let targetSec = sortedSections[0]!;
  let secLengthTicks = 0;

  for (const s of sortedSections) {
    const beats = s.timeSignature[0] * (4 / s.timeSignature[1]);
    const len = Math.round(project.ppq * beats) * s.barCount;
    if (s.id === sectionId) {
      targetSec = s;
      secLengthTicks = len;
      break;
    }
    secStartTick += len;
  }
  const secEndTick = secStartTick + secLengthTicks;

  const tonicChroma = Note.chroma(targetSec.keyTonic) ?? 0;
  const refChroma = recipe.tonicRelative
    ? tonicChroma
    : !isMajorFamilyMode(targetSec.keyMode)
      ? (tonicChroma + 3) % 12
      : tonicChroma;

  const barTicks = Math.round(
    project.ppq * targetSec.timeSignature[0] * (4 / targetSec.timeSignature[1]),
  );

  const newChords: ChordEvent[] = [];
  const drumNotes: NoteEvent[] = [];
  const bassNotes: NoteEvent[] = [];
  const harmonyNotes: NoteEvent[] = [];

  for (let b = 0; b < targetSec.barCount; b++) {
    const step = recipe.degreesSemitonesInMajor[b % recipe.degreesSemitonesInMajor.length]!;
    const rootChroma = (refChroma + step.semitone) % 12;
    const rootName = PITCH_NAMES_SHARP[rootChroma]!;
    const symbol = `${rootName}${step.suffix}`;
    const barStart = secStartTick + b * barTicks;

    newChords.push({
      id: `ch-${sectionId}-${b + 1}`,
      symbol,
      startTick: barStart,
      durationTicks: barTicks,
      comment: `${recipe.name} · ${step.comment}`,
    });

    const beat = project.ppq;
    const eighth = Math.round(beat / 2);
    const parsedChord = Chord.get(symbol);
    const chordTones = parsedChord.notes.length ? parsedChord.notes.slice(0, 4) : [rootName];
    const harmonyMidis = chordTones.map((nName, idx) => Note.midi(`${nName}4`) ?? 60 + idx * 4);
    const bassRootMidi = Note.midi(`${rootName}2`) ?? 40;

    // 1. Drums / Pulse pattern
    if (recipe.grooveStyle === "edm-four-floor") {
      for (let q = 0; q < 4; q++) {
        drumNotes.push({
          id: `dr-${sectionId}-${b}-k${q}`,
          midi: 36,
          startTick: barStart + q * beat,
          durationTicks: eighth,
          velocity: 108,
        });
        drumNotes.push({
          id: `dr-${sectionId}-${b}-h${q}`,
          midi: 46,
          startTick: barStart + q * beat + eighth,
          durationTicks: Math.round(beat * 0.4),
          velocity: 88,
        });
      }
    } else if (recipe.grooveStyle === "cinematic-half") {
      drumNotes.push(
        { id: `dr-${sectionId}-${b}-k0`, midi: 36, startTick: barStart, durationTicks: beat, velocity: 92 },
        { id: `dr-${sectionId}-${b}-s2`, midi: 38, startTick: barStart + Math.min(beat * 2, barTicks - eighth), durationTicks: beat, velocity: 84 },
      );
    } else if (recipe.grooveStyle === "orchestral-pulse") {
      drumNotes.push(
        { id: `dr-${sectionId}-${b}-t0`, midi: 36, startTick: barStart, durationTicks: beat, velocity: 88 },
        { id: `dr-${sectionId}-${b}-t2`, midi: 36, startTick: barStart + Math.round(barTicks * 0.5), durationTicks: eighth, velocity: 72 },
        { id: `dr-${sectionId}-${b}-t3`, midi: 42, startTick: barStart + Math.round(barTicks * 0.75), durationTicks: eighth, velocity: 58 },
      );
    } else if (recipe.grooveStyle === "epic-6-8") {
      // 6/8 feel: strong accents on 1 and 4 (dotted-quarter pulse)
      const halfBar = Math.round(barTicks / 2);
      drumNotes.push(
        { id: `dr-${sectionId}-${b}-e0`, midi: 36, startTick: barStart, durationTicks: eighth * 2, velocity: 108 },
        { id: `dr-${sectionId}-${b}-e2`, midi: 42, startTick: barStart + eighth * 2, durationTicks: eighth, velocity: 72 },
        { id: `dr-${sectionId}-${b}-e3`, midi: 38, startTick: barStart + halfBar, durationTicks: eighth * 2, velocity: 96 },
        { id: `dr-${sectionId}-${b}-e5`, midi: 36, startTick: barStart + halfBar + eighth * 2, durationTicks: eighth, velocity: 84 },
      );
    } else if (recipe.grooveStyle === "waltz-3-4") {
      drumNotes.push(
        { id: `dr-${sectionId}-${b}-w0`, midi: 36, startTick: barStart, durationTicks: beat, velocity: 68 },
      );
    } else if (recipe.grooveStyle === "piano-arpeggio" || recipe.grooveStyle === "ambient-drone") {
      // Gentle sparse pulse (layer can be muted for pure solo piano/ambient)
      drumNotes.push(
        { id: `dr-${sectionId}-${b}-p0`, midi: 36, startTick: barStart, durationTicks: beat, velocity: 56 },
      );
    } else {
      // pop-8beat or neosoul-sync
      drumNotes.push(
        { id: `dr-${sectionId}-${b}-k0`, midi: 36, startTick: barStart, durationTicks: eighth, velocity: 102 },
        { id: `dr-${sectionId}-${b}-s1`, midi: 38, startTick: barStart + beat, durationTicks: eighth, velocity: 96 },
        { id: `dr-${sectionId}-${b}-k2`, midi: 36, startTick: barStart + Math.round(beat * 2.5), durationTicks: eighth, velocity: 94 },
        { id: `dr-${sectionId}-${b}-s3`, midi: 38, startTick: barStart + beat * 3, durationTicks: eighth, velocity: 98 },
      );
      for (let e = 0; e < 8; e++) {
        drumNotes.push({
          id: `dr-${sectionId}-${b}-hh${e}`,
          midi: 42,
          startTick: barStart + e * eighth,
          durationTicks: Math.round(beat * 0.35),
          velocity: e % 2 === 0 ? 82 : 64,
        });
      }
    }

    // 2. Bass / Cello Drone Layer
    if (recipe.grooveStyle === "edm-four-floor") {
      for (let q = 0; q < 4; q++) {
        bassNotes.push({
          id: `bs-${sectionId}-${b}-${q}`,
          midi: bassRootMidi,
          startTick: barStart + q * beat + eighth,
          durationTicks: Math.round(beat * 0.45),
          velocity: 98,
        });
      }
    } else if (recipe.grooveStyle === "ambient-drone") {
      bassNotes.push({
        id: `bs-${sectionId}-${b}-0`,
        midi: bassRootMidi,
        startTick: barStart,
        durationTicks: barTicks - 60,
        velocity: 74,
      });
    } else if (recipe.grooveStyle === "waltz-3-4") {
      bassNotes.push({
        id: `bs-${sectionId}-${b}-0`,
        midi: bassRootMidi,
        startTick: barStart,
        durationTicks: Math.min(barTicks - 60, beat * 3 - 60),
        velocity: 82,
      });
    } else if (recipe.grooveStyle === "epic-6-8") {
      const halfBar = Math.round(barTicks / 2);
      bassNotes.push(
        { id: `bs-${sectionId}-${b}-0`, midi: bassRootMidi, startTick: barStart, durationTicks: halfBar - 40, velocity: 102 },
        { id: `bs-${sectionId}-${b}-1`, midi: bassRootMidi + 7, startTick: barStart + halfBar, durationTicks: barTicks - halfBar - 40, velocity: 92 },
      );
    } else if (recipe.grooveStyle === "piano-arpeggio" || recipe.grooveStyle === "orchestral-pulse") {
      const halfBar = Math.round(barTicks / 2);
      bassNotes.push(
        { id: `bs-${sectionId}-${b}-0`, midi: bassRootMidi, startTick: barStart, durationTicks: halfBar - 40, velocity: 82 },
        { id: `bs-${sectionId}-${b}-1`, midi: bassRootMidi + 7, startTick: barStart + halfBar, durationTicks: barTicks - halfBar - 40, velocity: 76 },
      );
    } else {
      bassNotes.push(
        { id: `bs-${sectionId}-${b}-0`, midi: bassRootMidi, startTick: barStart, durationTicks: beat * 2, velocity: 96 },
        { id: `bs-${sectionId}-${b}-1`, midi: bassRootMidi + 7, startTick: barStart + beat * 2, durationTicks: beat, velocity: 88 },
        { id: `bs-${sectionId}-${b}-2`, midi: bassRootMidi + 12, startTick: barStart + beat * 3, durationTicks: beat, velocity: 90 },
      );
    }

    // 3. Upper Harmony / Piano Ostinato / Pad Layer
    if (recipe.grooveStyle === "piano-arpeggio" || recipe.grooveStyle === "orchestral-pulse") {
      const arpPattern = [
        harmonyMidis[0]!,
        harmonyMidis[1] ?? harmonyMidis[0]! + 4,
        harmonyMidis[2] ?? harmonyMidis[0]! + 7,
        harmonyMidis[1] ?? harmonyMidis[0]! + 4,
        (harmonyMidis[3] ?? harmonyMidis[0]! + 12),
        harmonyMidis[2] ?? harmonyMidis[0]! + 7,
        harmonyMidis[1] ?? harmonyMidis[0]! + 4,
        harmonyMidis[2] ?? harmonyMidis[0]! + 7,
      ];
      const stepsInBar = Math.max(1, Math.floor(barTicks / eighth));
      for (let st = 0; st < stepsInBar; st++) {
        harmonyNotes.push({
          id: `hm-${sectionId}-${b}-a${st}`,
          midi: arpPattern[st % arpPattern.length]!,
          startTick: barStart + st * eighth,
          durationTicks: Math.round(eighth * 1.4),
          velocity: st % 4 === 0 ? 78 : 64,
        });
      }
    } else if (recipe.grooveStyle === "waltz-3-4") {
      // Classic Oom-Pah-Pah waltz accompaniment on beats 2 & 3
      const beatCount = Math.max(1, Math.floor(barTicks / beat));
      for (let q = 1; q < beatCount; q++) {
        harmonyMidis.slice(0, 3).forEach((m, idx) => {
          harmonyNotes.push({
            id: `hm-${sectionId}-${b}-w${q}-${idx}`,
            midi: m,
            startTick: barStart + q * beat,
            durationTicks: Math.round(beat * 0.85),
            velocity: q === 1 ? 74 : 64,
          });
        });
      }
    } else if (recipe.grooveStyle === "epic-6-8") {
      const stepsInBar = Math.max(1, Math.floor(barTicks / eighth));
      for (let st = 0; st < stepsInBar; st++) {
        const m = harmonyMidis[st % harmonyMidis.length]!;
        harmonyNotes.push({
          id: `hm-${sectionId}-${b}-e${st}`,
          midi: m,
          startTick: barStart + st * eighth,
          durationTicks: Math.round(eighth * 0.9),
          velocity: st % 3 === 0 ? 88 : 68,
        });
      }
    } else {
      harmonyMidis.forEach((m, idx) => {
        harmonyNotes.push({
          id: `hm-${sectionId}-${b}-${idx}`,
          midi: m,
          startTick: barStart,
          durationTicks: barTicks - 60,
          velocity: recipe.grooveStyle === "ambient-drone" ? 66 : 78,
        });
      });
    }
  }

  const keptChords = project.chords.filter(
    (c) => c.startTick < secStartTick || c.startTick >= secEndTick,
  );

  const replaceRange = (existing: NoteEvent[], fresh: NoteEvent[]) => [
    ...existing.filter((n) => n.startTick < secStartTick || n.startTick >= secEndTick),
    ...fresh,
  ];

  return {
    ...project,
    bpm: applyMeta && recipe.recommendedBpm ? recipe.recommendedBpm : project.bpm,
    sections: workingSections,
    chords: [...keptChords, ...newChords].sort((a, b) => a.startTick - b.startTick),
    layers: project.layers.map((layer) => {
      if (layer.role === "drums") {
        return {
          ...layer,
          muted:
            applyMeta && recipe.muteDrumsByDefault !== undefined
              ? recipe.muteDrumsByDefault
              : layer.muted,
          notes: replaceRange(layer.notes, drumNotes),
        };
      }
      if (layer.role === "bass") return { ...layer, notes: replaceRange(layer.notes, bassNotes) };
      if (layer.role === "harmony") return { ...layer, notes: replaceRange(layer.notes, harmonyNotes) };
      return layer; // Preserve user's Lead Melody untouched!
    }),
  };
}
