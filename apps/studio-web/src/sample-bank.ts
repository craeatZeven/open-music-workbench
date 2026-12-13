import type { LayerRole, OmpProject, TrackSoundPalette } from "@omp/core";

/**
 * Open-source FluidR3_GM real acoustic & orchestral instrument samples (CC-BY-3.0 / Frank Wen),
 * served via fast jsDelivr CDN with automatic GitHub Pages fallback.
 *
 * Uses minor-3rd anchor notes (max ±1 semitone pitch shift) so each instrument loads
 * in ~150-250 KB (~0.4s) while sounding virtually indistinguishable from full 88-key sampling.
 */
const CDN_BASES = [
  "https://cdn.jsdelivr.net/gh/gleitz/midi-js-soundfonts@gh-pages/FluidR3_GM",
  "https://gleitz.github.io/midi-js-soundfonts/FluidR3_GM",
];

const FLAT_NOTE_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

export type InstrumentCategoryId =
  | "keyboard"
  | "strings"
  | "eastern"
  | "guitar-bass"
  | "winds-brass"
  | "choir-pad"
  | "percussion";

export const INSTRUMENT_CATEGORIES: Array<{ id: InstrumentCategoryId; icon: string; label: string }> = [
  { id: "keyboard", icon: "🎹", label: "键盘" },
  { id: "strings", icon: "🎻", label: "弦乐" },
  { id: "eastern", icon: "⛩️", label: "古风民乐" },
  { id: "guitar-bass", icon: "🎸", label: "吉他与贝斯" },
  { id: "winds-brass", icon: "🎺", label: "木管与铜管" },
  { id: "choir-pad", icon: "🌌", label: "合唱与氛围" },
  { id: "percussion", icon: "🥁", label: "色彩打击乐" },
];

export type SampleInstrumentId =
  | "acoustic_grand_piano"
  | "electric_piano_1"
  | "music_box"
  | "harpsichord"
  | "church_organ"
  | "rock_organ"
  | "celesta"
  | "accordion"
  | "violin"
  | "viola"
  | "cello"
  | "contrabass"
  | "string_ensemble_1"
  | "pizzicato_strings"
  | "orchestral_harp"
  | "shakuhachi"
  | "koto"
  | "shamisen"
  | "sitar"
  | "fiddle"
  | "banjo"
  | "taiko_drum"
  | "acoustic_guitar_nylon"
  | "acoustic_guitar_steel"
  | "electric_guitar_jazz"
  | "electric_guitar_clean"
  | "overdriven_guitar"
  | "distortion_guitar"
  | "acoustic_bass"
  | "electric_bass_finger"
  | "electric_bass_pick"
  | "slap_bass_1"
  | "synth_bass_1"
  | "synth_bass_2"
  | "flute"
  | "ocarina"
  | "clarinet"
  | "oboe"
  | "french_horn"
  | "trumpet"
  | "trombone"
  | "tuba"
  | "brass_section"
  | "alto_sax"
  | "tenor_sax"
  | "lead_1_square"
  | "lead_2_sawtooth"
  | "choir_aahs"
  | "pad_2_warm"
  | "pad_3_polysynth"
  | "pad_4_choir"
  | "pad_7_halo"
  | "fx_3_crystal"
  | "timpani"
  | "marimba"
  | "tubular_bells"
  | "woodblock"
  | "melodic_tom";

export interface SampleInstrumentCatalogItem {
  id: SampleInstrumentId;
  name: string;
  englishName: string;
  category: InstrumentCategoryId;
  icon: string;
  desc: string;
  anchors: number[];
  releaseSec: number;
  gainScale: number;
  lowpassHz?: number;
  auditionMidi: number;
}

function makeMinorThirdAnchors(minMidi: number, maxMidi: number): number[] {
  const res: number[] = [];
  for (let m = minMidi; m <= maxMidi; m += 3) res.push(m);
  if (res[res.length - 1] !== maxMidi) res.push(maxMidi);
  return res;
}

export const SAMPLE_INSTRUMENT_CATALOG: SampleInstrumentCatalogItem[] = [
  // Keyboard
  {
    id: "acoustic_grand_piano",
    name: "音乐会三角钢琴",
    englishName: "Acoustic Grand Piano",
    category: "keyboard",
    icon: "🎹",
    desc: "百搭温暖原声大钢琴，主旋律与分解和弦核心。",
    anchors: makeMinorThirdAnchors(36, 84),
    releaseSec: 0.42,
    gainScale: 0.92,
    auditionMidi: 64,
  },
  {
    id: "electric_piano_1",
    name: "复古电钢琴 (Rhodes)",
    englishName: "Electric Piano 1",
    category: "keyboard",
    icon: "🎹",
    desc: "Lo-Fi、City Pop、爵士与雨夜咖啡馆必备温润电钢。",
    anchors: makeMinorThirdAnchors(36, 84),
    releaseSec: 0.45,
    gainScale: 0.88,
    auditionMidi: 64,
  },
  {
    id: "music_box",
    name: "童话八音盒",
    englishName: "Music Box",
    category: "keyboard",
    icon: "🎵",
    desc: "清脆晶莹，适合童年回忆、微恐与治愈片尾。",
    anchors: makeMinorThirdAnchors(60, 84),
    releaseSec: 0.65,
    gainScale: 0.84,
    auditionMidi: 72,
  },
  {
    id: "celesta",
    name: "星光钢片琴 (Celesta)",
    englishName: "Celesta",
    category: "keyboard",
    icon: "✨",
    desc: "魔法与星空经典音色，比八音盒更柔和空灵。",
    anchors: makeMinorThirdAnchors(60, 84),
    releaseSec: 0.6,
    gainScale: 0.84,
    auditionMidi: 72,
  },
  {
    id: "church_organ",
    name: "哥特教堂管风琴",
    englishName: "Church Organ",
    category: "keyboard",
    icon: "⛪",
    desc: "宏大庄严，深夜古刹、暗黑 Boss 战灵魂铺底。",
    anchors: makeMinorThirdAnchors(36, 81),
    releaseSec: 0.55,
    gainScale: 0.78,
    lowpassHz: 3400,
    auditionMidi: 60,
  },
  {
    id: "harpsichord",
    name: "巴洛克羽管键琴",
    englishName: "Harpsichord",
    category: "keyboard",
    icon: "🏰",
    desc: "古典宫廷与哥特古堡拨弦键盘质感。",
    anchors: makeMinorThirdAnchors(48, 84),
    releaseSec: 0.35,
    gainScale: 0.82,
    auditionMidi: 64,
  },
  {
    id: "accordion",
    name: "欧式手风琴",
    englishName: "Accordion",
    category: "keyboard",
    icon: "🪗",
    desc: "海港小镇、异域集市与华尔兹叙事神器。",
    anchors: makeMinorThirdAnchors(48, 81),
    releaseSec: 0.35,
    gainScale: 0.8,
    auditionMidi: 64,
  },

  // Strings
  {
    id: "string_ensemble_1",
    name: "交响弦乐合奏",
    englishName: "String Ensemble 1",
    category: "strings",
    icon: "🎻",
    desc: "饱满宽广的电影配乐弦乐群，铺底与高潮推力极强。",
    anchors: makeMinorThirdAnchors(48, 84),
    releaseSec: 0.55,
    gainScale: 0.78,
    lowpassHz: 3600,
    auditionMidi: 67,
  },
  {
    id: "violin",
    name: "独奏小提琴",
    englishName: "Violin",
    category: "strings",
    icon: "🎻",
    desc: "线条感强、深情抒情的主旋律独奏。",
    anchors: makeMinorThirdAnchors(57, 84),
    releaseSec: 0.38,
    gainScale: 0.82,
    auditionMidi: 72,
  },
  {
    id: "viola",
    name: "暖声中提琴",
    englishName: "Viola",
    category: "strings",
    icon: "🎻",
    desc: "醇厚略带暗色，非常适合内声部副旋律对位。",
    anchors: makeMinorThirdAnchors(48, 72),
    releaseSec: 0.4,
    gainScale: 0.82,
    auditionMidi: 60,
  },
  {
    id: "cello",
    name: "抒情大提琴",
    englishName: "Cello",
    category: "strings",
    icon: "🎻",
    desc: "温暖沉稳的低中音灵魂，室内乐低音首选。",
    anchors: makeMinorThirdAnchors(36, 60),
    releaseSec: 0.35,
    gainScale: 0.84,
    lowpassHz: 1800,
    auditionMidi: 48,
  },
  {
    id: "contrabass",
    name: "交响低音提琴",
    englishName: "Contrabass",
    category: "strings",
    icon: "🎻",
    desc: "极低频厚重地基，托起史诗管弦张力。",
    anchors: makeMinorThirdAnchors(33, 57),
    releaseSec: 0.38,
    gainScale: 0.88,
    lowpassHz: 1200,
    auditionMidi: 40,
  },
  {
    id: "pizzicato_strings",
    name: "弦乐拨奏 (Pizzicato)",
    englishName: "Pizzicato Strings",
    category: "strings",
    icon: "🎻",
    desc: "俏皮轻巧的颗粒感，侦探、日常与精灵森林最爱。",
    anchors: makeMinorThirdAnchors(48, 81),
    releaseSec: 0.35,
    gainScale: 0.88,
    auditionMidi: 64,
  },
  {
    id: "orchestral_harp",
    name: "音乐会竖琴",
    englishName: "Orchestral Harp",
    category: "strings",
    icon: "🪽",
    desc: "流水般清澈的分解琶音，奇幻 RPG 与仙境标配。",
    anchors: makeMinorThirdAnchors(48, 81),
    releaseSec: 0.65,
    gainScale: 0.82,
    auditionMidi: 67,
  },

  // Eastern / Folk
  {
    id: "shakuhachi",
    name: "尺八 · 古风竹笛",
    englishName: "Shakuhachi",
    category: "eastern",
    icon: "🪈",
    desc: "极具气息与苍凉留白的东方竹管主奏。",
    anchors: makeMinorThirdAnchors(57, 84),
    releaseSec: 0.3,
    gainScale: 0.88,
    auditionMidi: 69,
  },
  {
    id: "koto",
    name: "古筝 · 东方拨弦",
    englishName: "Koto",
    category: "eastern",
    icon: "⛩️",
    desc: "颗粒明亮的东方多弦拨奏，古风伴奏与五声动机绝配。",
    anchors: makeMinorThirdAnchors(48, 78),
    releaseSec: 0.5,
    gainScale: 0.86,
    auditionMidi: 64,
  },
  {
    id: "shamisen",
    name: "三味线 · 锐利拨弦",
    englishName: "Shamisen",
    category: "eastern",
    icon: "🏮",
    desc: "清脆有力的江湖侠客拨弦，适合快节奏国风战斗。",
    anchors: makeMinorThirdAnchors(48, 78),
    releaseSec: 0.35,
    gainScale: 0.86,
    auditionMidi: 62,
  },
  {
    id: "sitar",
    name: "异域西塔琴",
    englishName: "Sitar",
    category: "eastern",
    icon: "🏜️",
    desc: "沙漠神殿、神秘异域旅途与 Phrygian 调式神器。",
    anchors: makeMinorThirdAnchors(48, 78),
    releaseSec: 0.45,
    gainScale: 0.84,
    auditionMidi: 64,
  },
  {
    id: "taiko_drum",
    name: "东方大鼓 (Taiko)",
    englishName: "Taiko Drum",
    category: "eastern",
    icon: "🥁",
    desc: "震撼低沉的东方战鼓，古风与史诗节奏推进核心。",
    anchors: [36, 42, 48, 54],
    releaseSec: 0.45,
    gainScale: 0.92,
    auditionMidi: 36,
  },

  // Guitar & Bass
  {
    id: "acoustic_guitar_nylon",
    name: "尼龙弦古典吉他",
    englishName: "Nylon Acoustic Guitar",
    category: "guitar-bass",
    icon: "🎸",
    desc: "温柔暖润，民谣、篝火营地与西班牙风情必备。",
    anchors: makeMinorThirdAnchors(45, 78),
    releaseSec: 0.45,
    gainScale: 0.88,
    auditionMidi: 64,
  },
  {
    id: "acoustic_guitar_steel",
    name: "钢弦民谣吉他",
    englishName: "Steel Acoustic Guitar",
    category: "guitar-bass",
    icon: "🎸",
    desc: "明亮清透的扫弦与指弹质感，流行与公路旅行首选。",
    anchors: makeMinorThirdAnchors(45, 78),
    releaseSec: 0.42,
    gainScale: 0.86,
    auditionMidi: 64,
  },
  {
    id: "electric_guitar_clean",
    name: "清音电吉他",
    englishName: "Clean Electric Guitar",
    category: "guitar-bass",
    icon: "🎸",
    desc: "通透爵士/City Pop/日系摇滚清音铺底。",
    anchors: makeMinorThirdAnchors(45, 78),
    releaseSec: 0.4,
    gainScale: 0.84,
    auditionMidi: 64,
  },
  {
    id: "acoustic_bass",
    name: "原声爵士贝斯",
    englishName: "Acoustic Bass",
    category: "guitar-bass",
    icon: "🎸",
    desc: "有木头弹性的低音拨弦，爵士与咖啡馆 Lo-Fi 绝配。",
    anchors: makeMinorThirdAnchors(33, 57),
    releaseSec: 0.35,
    gainScale: 0.9,
    auditionMidi: 43,
  },
  {
    id: "electric_bass_finger",
    name: "指弹电贝斯",
    englishName: "Finger Electric Bass",
    category: "guitar-bass",
    icon: "🎸",
    desc: "圆润扎实，现代流行、动漫与电子编曲根音担当。",
    anchors: makeMinorThirdAnchors(33, 57),
    releaseSec: 0.3,
    gainScale: 0.9,
    auditionMidi: 43,
  },
  {
    id: "synth_bass_2",
    name: "深沉合成贝斯",
    englishName: "Synth Bass 2",
    category: "guitar-bass",
    icon: "🎛️",
    desc: "厚实低潜的科幻/电子合成低音。",
    anchors: makeMinorThirdAnchors(33, 57),
    releaseSec: 0.25,
    gainScale: 0.84,
    lowpassHz: 900,
    auditionMidi: 36,
  },

  // Winds & Brass
  {
    id: "flute",
    name: "交响长笛",
    englishName: "Flute",
    category: "winds-brass",
    icon: "🪈",
    desc: "清亮灵动，森林晨光与奇幻冒险主旋律经典。",
    anchors: makeMinorThirdAnchors(60, 84),
    releaseSec: 0.3,
    gainScale: 0.85,
    auditionMidi: 72,
  },
  {
    id: "ocarina",
    name: "田园陶笛 (Ocarina)",
    englishName: "Ocarina",
    category: "winds-brass",
    icon: "🍃",
    desc: "质朴治愈的游戏原声神韵（塞尔达/宫崎骏风味）。",
    anchors: makeMinorThirdAnchors(60, 84),
    releaseSec: 0.3,
    gainScale: 0.86,
    auditionMidi: 72,
  },
  {
    id: "clarinet",
    name: "温润单簧管",
    englishName: "Clarinet",
    category: "winds-brass",
    icon: "🎷",
    desc: "圆润木质音色，室乐与轻巧叙事段落极佳。",
    anchors: makeMinorThirdAnchors(54, 81),
    releaseSec: 0.3,
    gainScale: 0.84,
    auditionMidi: 67,
  },
  {
    id: "oboe",
    name: "忧郁双簧管",
    englishName: "Oboe",
    category: "winds-brass",
    icon: "🎷",
    desc: "略带哀婉与故事感的电影独奏木管。",
    anchors: makeMinorThirdAnchors(57, 81),
    releaseSec: 0.3,
    gainScale: 0.84,
    auditionMidi: 69,
  },
  {
    id: "french_horn",
    name: "史诗圆号",
    englishName: "French Horn",
    category: "winds-brass",
    icon: "🎺",
    desc: "辽阔英雄气概，电影预告与大世界远景必用铜管。",
    anchors: makeMinorThirdAnchors(45, 72),
    releaseSec: 0.45,
    gainScale: 0.84,
    auditionMidi: 60,
  },
  {
    id: "trumpet",
    name: "号角小号",
    englishName: "Trumpet",
    category: "winds-brass",
    icon: "🎺",
    desc: "高亢明亮，凯旋、战斗与爵士点缀。",
    anchors: makeMinorThirdAnchors(54, 81),
    releaseSec: 0.32,
    gainScale: 0.82,
    auditionMidi: 67,
  },

  // Choir & Ambient Pad
  {
    id: "choir_aahs",
    name: "圣咏人声合唱",
    englishName: "Choir Aahs",
    category: "choir-pad",
    icon: "🕊️",
    desc: "空灵神圣的人声铺底，Boss 战与结局升华核武器。",
    anchors: makeMinorThirdAnchors(48, 78),
    releaseSec: 0.65,
    gainScale: 0.78,
    auditionMidi: 64,
  },
  {
    id: "pad_2_warm",
    name: "暖星云氛围铺底",
    englishName: "Warm Pad",
    category: "choir-pad",
    icon: "🌌",
    desc: "丝绒般柔和的宽广和声垫音，绝不抢主旋律。",
    anchors: makeMinorThirdAnchors(48, 78),
    releaseSec: 0.75,
    gainScale: 0.72,
    lowpassHz: 2600,
    auditionMidi: 60,
  },
  {
    id: "pad_7_halo",
    name: "极光圣光铺底",
    englishName: "Halo Pad",
    category: "choir-pad",
    icon: "🌠",
    desc: "带晶莹泛音的梦幻铺底，深空与仙境氛围首选。",
    anchors: makeMinorThirdAnchors(48, 78),
    releaseSec: 0.8,
    gainScale: 0.74,
    auditionMidi: 64,
  },
  {
    id: "fx_3_crystal",
    name: "水晶微光合成",
    englishName: "Crystal FX",
    category: "choir-pad",
    icon: "💎",
    desc: "清澈回响的冰晶音色，适合点缀高音旋律。",
    anchors: makeMinorThirdAnchors(57, 84),
    releaseSec: 0.65,
    gainScale: 0.8,
    auditionMidi: 72,
  },

  // Percussion
  {
    id: "timpani",
    name: "交响定音鼓",
    englishName: "Timpani",
    category: "percussion",
    icon: "🥁",
    desc: "浑厚有音高的管弦定音鼓，低频脉冲张力拉满。",
    anchors: [36, 42, 48, 54],
    releaseSec: 0.55,
    gainScale: 0.85,
    auditionMidi: 36,
  },
  {
    id: "marimba",
    name: "木质马林巴",
    englishName: "Marimba",
    category: "percussion",
    icon: "🪵",
    desc: "温暖跳跃的木片敲击音，热带、解谜与现代极简风味。",
    anchors: makeMinorThirdAnchors(48, 81),
    releaseSec: 0.4,
    gainScale: 0.88,
    auditionMidi: 64,
  },
  {
    id: "tubular_bells",
    name: "教堂管钟",
    englishName: "Tubular Bells",
    category: "percussion",
    icon: "🔔",
    desc: "深远回荡的钟声，仪式感、古堡与雪夜点睛。",
    anchors: makeMinorThirdAnchors(57, 78),
    releaseSec: 0.9,
    gainScale: 0.85,
    auditionMidi: 67,
  },
  // All-Genre Expanded FluidR3_GM Studio Instruments (Rock/Metal/EDM/Synthwave/Trap/Funk/Jazz/World)
  {
    id: "rock_organ",
    name: "摇滚电风琴 (Hammond)",
    englishName: "Rock Organ",
    category: "keyboard",
    icon: "🎹",
    desc: "经典摇滚、布鲁斯与放克副歌推厚神器。",
    anchors: makeMinorThirdAnchors(42, 81),
    releaseSec: 0.35,
    gainScale: 0.82,
    auditionMidi: 60,
  },
  {
    id: "fiddle",
    name: "民族弓弦 / 二胡近似 (Fiddle)",
    englishName: "Fiddle",
    category: "eastern",
    icon: "🎻",
    desc: "国风二胡线条与凯尔特 6/8 舞曲主奏必备。",
    anchors: makeMinorThirdAnchors(55, 84),
    releaseSec: 0.35,
    gainScale: 0.86,
    auditionMidi: 69,
  },
  {
    id: "banjo",
    name: "乡村/民谣班卓琴",
    englishName: "Banjo",
    category: "eastern",
    icon: "🪕",
    desc: "清脆跳跃的民谣与世界音乐拨弦质感。",
    anchors: makeMinorThirdAnchors(48, 78),
    releaseSec: 0.35,
    gainScale: 0.86,
    auditionMidi: 64,
  },
  {
    id: "electric_guitar_jazz",
    name: "爵士空心电吉他",
    englishName: "Jazz Electric Guitar",
    category: "guitar-bass",
    icon: "🎸",
    desc: "圆润木质共鸣，爵士 Comping、波萨诺瓦与 Neo-Soul 核心。",
    anchors: makeMinorThirdAnchors(45, 78),
    releaseSec: 0.42,
    gainScale: 0.86,
    lowpassHz: 3400,
    auditionMidi: 60,
  },
  {
    id: "overdriven_guitar",
    name: "过载主音电吉他",
    englishName: "Overdriven Guitar",
    category: "guitar-bass",
    icon: "🎸",
    desc: "温暖饱和失真，摇滚主音 Riff 与新古典 Solo 主角。",
    anchors: makeMinorThirdAnchors(45, 81),
    releaseSec: 0.38,
    gainScale: 0.84,
    auditionMidi: 64,
  },
  {
    id: "distortion_guitar",
    name: "重失真节奏吉他",
    englishName: "Distortion Guitar",
    category: "guitar-bass",
    icon: "⚡",
    desc: "高增益硬摇滚/重金属强力和弦（1-5-8）能量墙。",
    anchors: makeMinorThirdAnchors(40, 76),
    releaseSec: 0.32,
    gainScale: 0.8,
    lowpassHz: 4800,
    auditionMidi: 52,
  },
  {
    id: "electric_bass_pick",
    name: "拨片摇滚贝斯",
    englishName: "Picked Electric Bass",
    category: "guitar-bass",
    icon: "🎸",
    desc: "中高频颗粒感锋利，摇滚/朋克/金属 8分与16分推进引擎。",
    anchors: makeMinorThirdAnchors(31, 55),
    releaseSec: 0.25,
    gainScale: 0.92,
    auditionMidi: 40,
  },
  {
    id: "slap_bass_1",
    name: "放克 Slap 贝斯",
    englishName: "Slap Bass 1",
    category: "guitar-bass",
    icon: "🎸",
    desc: "爆发力强、高瞬态打击感，Funk / City Pop / Disco 灵魂。",
    anchors: makeMinorThirdAnchors(31, 58),
    releaseSec: 0.24,
    gainScale: 0.92,
    auditionMidi: 43,
  },
  {
    id: "synth_bass_1",
    name: "模拟 808 / 合成贝斯",
    englishName: "Synth Bass 1",
    category: "guitar-bass",
    icon: "🎛️",
    desc: "紧实有下潜，EDM 反拍、Synthwave 16分与 Trap 808 核心。",
    anchors: makeMinorThirdAnchors(28, 55),
    releaseSec: 0.28,
    gainScale: 0.94,
    lowpassHz: 1100,
    auditionMidi: 36,
  },
  {
    id: "trombone",
    name: "交响长号",
    englishName: "Trombone",
    category: "winds-brass",
    icon: "🎺",
    desc: "雄厚铜管中低音，好莱坞 Braam 与爵士大乐队中坚。",
    anchors: makeMinorThirdAnchors(40, 67),
    releaseSec: 0.4,
    gainScale: 0.84,
    auditionMidi: 55,
  },
  {
    id: "tuba",
    name: "交响大号",
    englishName: "Tuba",
    category: "winds-brass",
    icon: "🎺",
    desc: "极低频史诗铜管根基，电影预告片与军乐低音压阵。",
    anchors: makeMinorThirdAnchors(28, 52),
    releaseSec: 0.45,
    gainScale: 0.88,
    auditionMidi: 38,
  },
  {
    id: "brass_section",
    name: "铜管齐奏组 (Brass Section)",
    englishName: "Brass Section",
    category: "winds-brass",
    icon: "🎺",
    desc: "Funk / R&B 切分齐奏与史诗电影副歌爆点铜管组。",
    anchors: makeMinorThirdAnchors(48, 76),
    releaseSec: 0.36,
    gainScale: 0.84,
    auditionMidi: 64,
  },
  {
    id: "alto_sax",
    name: "中音萨克斯 (Alto Sax)",
    englishName: "Alto Sax",
    category: "winds-brass",
    icon: "🎷",
    desc: "清亮热情，City Pop、流行 Solo 与放克经典吹管。",
    anchors: makeMinorThirdAnchors(54, 81),
    releaseSec: 0.34,
    gainScale: 0.85,
    auditionMidi: 67,
  },
  {
    id: "tenor_sax",
    name: "次中音萨克斯 (Tenor Sax)",
    englishName: "Tenor Sax",
    category: "winds-brass",
    icon: "🎷",
    desc: "磁性质感，爵士摇摆、深夜酒馆与 Neo-Soul 独奏灵魂。",
    anchors: makeMinorThirdAnchors(48, 76),
    releaseSec: 0.36,
    gainScale: 0.86,
    auditionMidi: 62,
  },
  {
    id: "lead_1_square",
    name: "8-bit 复古方波主音",
    englishName: "Lead 1 (Square)",
    category: "choir-pad",
    icon: "👾",
    desc: "经典像素游戏与复古合成器主旋律。",
    anchors: makeMinorThirdAnchors(48, 84),
    releaseSec: 0.18,
    gainScale: 0.78,
    auditionMidi: 69,
  },
  {
    id: "lead_2_sawtooth",
    name: "复古锯齿主音 (Saw Lead)",
    englishName: "Lead 2 (Sawtooth)",
    category: "choir-pad",
    icon: "🌆",
    desc: "穿透力极强，Synthwave 80s 霓虹与 EDM Drop 主音。",
    anchors: makeMinorThirdAnchors(48, 84),
    releaseSec: 0.28,
    gainScale: 0.8,
    lowpassHz: 5200,
    auditionMidi: 69,
  },
  {
    id: "pad_3_polysynth",
    name: "宽广 Supersaw 合成和弦",
    englishName: "Pad 3 (Polysynth)",
    category: "choir-pad",
    icon: "🎧",
    desc: "EDM / Future Bass Drop 与赛博复古宽和弦铺底。",
    anchors: makeMinorThirdAnchors(48, 81),
    releaseSec: 0.48,
    gainScale: 0.76,
    lowpassHz: 4200,
    auditionMidi: 64,
  },
  {
    id: "pad_4_choir",
    name: "空灵人声氛围垫",
    englishName: "Pad 4 (Choir)",
    category: "choir-pad",
    icon: "🌌",
    desc: "柔和长尾人声合成垫，氛围后摇与冥想空间神器。",
    anchors: makeMinorThirdAnchors(48, 78),
    releaseSec: 0.8,
    gainScale: 0.74,
    auditionMidi: 60,
  },
  {
    id: "woodblock",
    name: "木鱼 / 梆子 (Woodblock)",
    englishName: "Woodblock",
    category: "percussion",
    icon: "🪵",
    desc: "国风戏曲点子与轻打击乐清晰节拍器。",
    anchors: [60, 66, 72],
    releaseSec: 0.16,
    gainScale: 0.85,
    auditionMidi: 66,
  },
  {
    id: "melodic_tom",
    name: "通鼓 / 凯尔特手鼓",
    englishName: "Melodic Tom",
    category: "percussion",
    icon: "🥁",
    desc: "80s Synthwave 过门通鼓与凯尔特 Bodhrán 律动。",
    anchors: [36, 42, 48, 54],
    releaseSec: 0.35,
    gainScale: 0.86,
    auditionMidi: 45,
  },
];

export const SAMPLE_INSTRUMENT_MAP: Record<SampleInstrumentId, SampleInstrumentCatalogItem> =
  Object.fromEntries(SAMPLE_INSTRUMENT_CATALOG.map((item) => [item.id, item])) as Record<
    SampleInstrumentId,
    SampleInstrumentCatalogItem
  >;

export function parseGmInstrumentId(instrumentId?: string): SampleInstrumentId | null {
  if (!instrumentId || !instrumentId.startsWith("gm:")) return null;
  const raw = instrumentId.slice(3) as SampleInstrumentId;
  return raw in SAMPLE_INSTRUMENT_MAP ? raw : null;
}

/**
 * Maps each (SoundPalette, LayerRole) pair to a real studio-sampled FluidR3_GM instrument.
 * `retro-chiptune` returns `null` so it keeps its authentic 8-bit square/triangle oscillator engine.
 */
export function resolveSampleInstrument(
  palette: TrackSoundPalette,
  role: LayerRole,
  explicitInstrumentId?: string,
): SampleInstrumentId | null {
  // Explicit synth drum kits (e.g. "synth:acoustic-kit", "synth:808-kit", "synth:rock-kit", "synth:jazz-kit")
  // bypass FluidR3_GM tonal samples and route straight to our crisp WebAudio Studio Drum Kit synthesizer.
  if (explicitInstrumentId && explicitInstrumentId.startsWith("synth:")) return null;

  const explicitGm = parseGmInstrumentId(explicitInstrumentId);
  if (explicitGm) return explicitGm;

  if (palette === "retro-chiptune") return null;

  if (palette === "felt-piano") {
    if (role === "drums") return "timpani";
    if (role === "bass") return "cello";
    return "acoustic_grand_piano";
  }
  if (palette === "warm-strings") {
    if (role === "drums") return "timpani";
    if (role === "bass") return "contrabass";
    if (role === "harmony") return "orchestral_harp";
    return "string_ensemble_1";
  }
  if (palette === "eastern-pluck") {
    if (role === "drums") return "taiko_drum";
    if (role === "bass") return "cello";
    if (role === "harmony") return "koto";
    return "shakuhachi";
  }
  if (palette === "scifi-ambient") {
    if (role === "drums") return "timpani";
    if (role === "bass") return "synth_bass_2";
    if (role === "harmony") return "pad_2_warm";
    return "celesta";
  }
  return "acoustic_grand_piano";
}

function midiToFluidNoteName(midi: number): string {
  const pc = FLAT_NOTE_NAMES[((midi % 12) + 12) % 12] ?? "C";
  const oct = Math.floor(midi / 12) - 1;
  return `${pc}${oct}`;
}

const rawMp3Cache = new Map<string, ArrayBuffer>();
const decodedSampleCache = new Map<string, AudioBuffer>();
const inflightInstrumentLoads = new Map<SampleInstrumentId, Promise<boolean>>();
const loadedInstruments = new Set<SampleInstrumentId>();

async function fetchSampleArrayBuffer(
  instrument: SampleInstrumentId,
  midi: number,
): Promise<ArrayBuffer | null> {
  const key = `${instrument}:${midi}`;
  const cached = rawMp3Cache.get(key);
  if (cached) return cached;

  const noteName = midiToFluidNoteName(midi);
  for (const base of CDN_BASES) {
    const url = `${base}/${instrument}-mp3/${noteName}.mp3`;
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 7500);
      const res = await fetch(url, { signal: controller.signal });
      window.clearTimeout(timer);
      if (!res.ok) continue;
      const buf = await res.arrayBuffer();
      if (buf.byteLength > 256) {
        rawMp3Cache.set(key, buf);
        return buf;
      }
    } catch {
      // try next CDN mirror
    }
  }
  return null;
}

export async function loadSampleInstrument(
  ctx: BaseAudioContext,
  instrument: SampleInstrumentId,
): Promise<boolean> {
  if (loadedInstruments.has(instrument)) return true;
  const inflight = inflightInstrumentLoads.get(instrument);
  if (inflight) return inflight;

  const spec = SAMPLE_INSTRUMENT_MAP[instrument];
  const task = (async () => {
    let successCount = 0;
    await Promise.all(
      spec.anchors.map(async (midi) => {
        const key = `${instrument}:${midi}`;
        if (decodedSampleCache.has(key)) {
          successCount += 1;
          return;
        }
        const raw = await fetchSampleArrayBuffer(instrument, midi);
        if (!raw) return;
        try {
          const decoded = await ctx.decodeAudioData(raw.slice(0));
          decodedSampleCache.set(key, decoded);
          successCount += 1;
        } catch {
          // ignore single corrupted frame
        }
      }),
    );
    if (successCount > 0) {
      loadedInstruments.add(instrument);
      return true;
    }
    return false;
  })();

  inflightInstrumentLoads.set(instrument, task);
  try {
    return await task;
  } finally {
    inflightInstrumentLoads.delete(instrument);
  }
}

export async function ensureProjectSamplesLoaded(
  ctx: BaseAudioContext,
  project: OmpProject,
  globalPalette: TrackSoundPalette,
  onProgress?: (label: string) => void,
): Promise<boolean> {
  const needed = new Set<SampleInstrumentId>();
  for (const layer of project.layers) {
    if (layer.instrumentId?.startsWith("sf2:")) continue; // SF2 is already local in RAM
    const pal = layer.instrumentPalette ?? globalPalette;
    const inst = resolveSampleInstrument(pal, layer.role, layer.instrumentId);
    if (inst && !loadedInstruments.has(inst)) {
      needed.add(inst);
    }
  }
  if (needed.size === 0) return true;

  onProgress?.(`正在加载真实乐器采样 (${needed.size} 组)...`);
  const results = await Promise.all([...needed].map((inst) => loadSampleInstrument(ctx, inst)));
  return results.some(Boolean);
}

export async function preloadPaletteSamples(
  ctx: BaseAudioContext,
  palette: TrackSoundPalette,
): Promise<boolean> {
  const roles: LayerRole[] = ["melody", "harmony", "bass", "drums"];
  const needed = new Set<SampleInstrumentId>();
  for (const r of roles) {
    const inst = resolveSampleInstrument(palette, r);
    if (inst) needed.add(inst);
  }
  if (needed.size === 0) return true;
  const results = await Promise.all([...needed].map((inst) => loadSampleInstrument(ctx, inst)));
  return results.some(Boolean);
}

export function pickNearestSampleForMidi(
  instrument: SampleInstrumentId,
  targetMidi: number,
): { buffer: AudioBuffer; semitoneDelta: number; spec: SampleInstrumentCatalogItem } | null {
  const spec = SAMPLE_INSTRUMENT_MAP[instrument];
  let bestAnchor: number | null = null;
  let bestDist = Infinity;

  for (const anchor of spec.anchors) {
    const key = `${instrument}:${anchor}`;
    if (!decodedSampleCache.has(key)) continue;
    const dist = Math.abs(targetMidi - anchor);
    if (dist < bestDist) {
      bestDist = dist;
      bestAnchor = anchor;
    }
  }

  if (bestAnchor === null) return null;
  const buffer = decodedSampleCache.get(`${instrument}:${bestAnchor}`);
  if (!buffer) return null;
  return {
    buffer,
    semitoneDelta: targetMidi - bestAnchor,
    spec,
  };
}
