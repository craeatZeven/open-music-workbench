import { Note } from "tonal";
import { getSectionTickBounds } from "./motif.js";
import {
  OmpProjectSchema,
  VoicebankTermsSchema,
  type AssetEntry,
  type NoteEvent,
  type OmpProject,
  type VoicebankEngine,
  type VoicebankTerms,
} from "./schema.js";

export type VocalLanguage = "auto" | "zh" | "ja" | "en";

export interface LyricNoteBinding {
  noteId: string;
  layerId: string;
  startTick: number;
  midi: number;
  lyric: string;
  phoneme: string;
}

export interface BindLyricsResult {
  project: OmpProject;
  bindings: LyricNoteBinding[];
  boundCount: number;
  totalCandidateNotes: number;
}

export interface OpenUtauExportBundle {
  ustxText: string;
  noteCount: number;
  layerId: string;
}

export interface DiffSingerSegment {
  offset: number;
  text: string;
  ph_seq: string;
  note_seq: string;
  note_dur: string;
  note_slur: string;
  f0_timestep: string;
}

export interface DiffSingerExportBundle {
  dsJson: string;
  segments: DiffSingerSegment[];
  noteCount: number;
  layerId: string;
}

/**
 * Built-in zero-dependency singing lexicon covering high-frequency Chinese lyric characters
 * (plus full standard Japanese Hiragana/Katakana tables below). Unlisted Hanzi preserve their
 * literal syllable cleanly and users may always pass explicit pinyin/romaji directly.
 */
const ZH_LYRIC_PINYIN: Record<string, string> = {
  一: "yi", 二: "er", 三: "san", 四: "si", 五: "wu", 六: "liu", 七: "qi", 八: "ba", 九: "jiu", 十: "shi",
  千: "qian", 万: "wan", 百: "bai", 无: "wu", 不: "bu", 是: "shi", 在: "zai", 有: "you", 的: "de", 了: "le",
  我: "wo", 你: "ni", 他: "ta", 她: "ta", 它: "ta", 们: "men", 自: "zi", 己: "ji", 谁: "shei", 什: "shen",
  么: "me", 这: "zhe", 那: "na", 里: "li", 去: "qu", 来: "lai", 回: "hui", 到: "dao", 看: "kan", 听: "ting",
  说: "shuo", 唱: "chang", 写: "xie", 走: "zou", 跑: "pao", 飞: "fei", 落: "luo", 开: "kai", 关: "guan", 停: "ting",
  留: "liu", 离: "li", 别: "bie", 散: "san", 聚: "ju", 等: "deng", 望: "wang", 寻: "xun", 找: "zhao", 遇: "yu",
  见: "jian", 忘: "wang", 记: "ji", 念: "nian", 想: "xiang", 爱: "ai", 恋: "lian", 痛: "tong", 哭: "ku", 笑: "xiao",
  泪: "lei", 梦: "meng", 醒: "xing", 眠: "mian", 醉: "zui", 愁: "chou", 伤: "shang", 悲: "bei", 喜: "xi", 欢: "huan",
  暖: "nuan", 冷: "leng", 寒: "han", 凉: "liang", 温: "wen", 柔: "rou", 静: "jing", 默: "mo", 孤: "gu", 独: "du",
  微: "wei", 轻: "qing", 远: "yuan", 近: "jin", 深: "shen", 浅: "qian", 长: "chang", 短: "duan", 高: "gao", 低: "di",
  明: "ming", 暗: "an", 亮: "liang", 黑: "hei", 白: "bai", 红: "hong", 蓝: "lan", 青: "qing", 绿: "lv", 金: "jin",
  银: "yin", 灰: "hui", 紫: "zi", 苍: "cang", 碧: "bi", 素: "su", 淡: "dan", 浓: "nong", 清: "qing", 浊: "zhuo",
  天: "tian", 空: "kong", 云: "yun", 风: "feng", 雨: "yu", 雪: "xue", 霜: "shuang", 雾: "wu", 露: "lu", 霞: "xia",
  日: "ri", 月: "yue", 星: "xing", 辰: "chen", 光: "guang", 影: "ying", 昼: "zhou", 夜: "ye", 晨: "chen", 暮: "mu",
  晓: "xiao", 昏: "hun", 晚: "wan", 朝: "zhao", 夕: "xi", 春: "chun", 夏: "xia", 秋: "qiu", 冬: "dong", 年: "nian",
  岁: "sui", 时: "shi", 刻: "ke", 秒: "miao", 分: "fen", 瞬: "shun", 间: "jian", 永: "yong", 恒: "heng", 久: "jiu",
  山: "shan", 水: "shui", 海: "hai", 河: "he", 江: "jiang", 湖: "hu", 溪: "xi", 浪: "lang", 潮: "chao", 岸: "an",
  林: "lin", 森: "sen", 树: "shu", 竹: "zhu", 花: "hua", 叶: "ye", 草: "cao", 枝: "zhi", 根: "gen", 尘: "chen",
  沙: "sha", 石: "shi", 路: "lu", 桥: "qiao", 城: "cheng", 街: "jie", 巷: "xiang", 窗: "chuang", 门: "men", 灯: "deng",
  火: "huo", 烟: "yan", 舟: "zhou", 船: "chuan", 帆: "fan", 钟: "zhong", 鼓: "gu", 琴: "qin", 弦: "xian", 笛: "di",
  声: "sheng", 音: "yin", 歌: "ge", 曲: "qu", 诗: "shi", 词: "ci", 纸: "zhi", 墨: "mo", 画: "hua", 书: "shu",
  心: "xin", 魂: "hun", 眼: "yan", 眸: "mou", 眉: "mei", 手: "shou", 指: "zhi", 怀: "huai", 胸: "xiong", 入: "ru",
  人: "ren", 世: "shi", 界: "jie", 归: "gui", 途: "tu", 旅: "lv", 客: "ke",
  起: "qi", 吹: "chui", 飘: "piao", 洒: "sa", 映: "ying", 照: "zhao", 闪: "shan", 烁: "shuo", 燃: "ran", 烧: "shao",
  融: "rong", 化: "hua", 沉: "chen", 浮: "fu", 摇: "yao", 曳: "ye", 旋: "xuan", 转: "zhuan", 追: "zhui", 随: "sui",
  守: "shou", 护: "hu", 抱: "bao", 牵: "qian", 放: "fang", 给: "gei", 与: "yu", 同: "tong", 行: "xing", 伴: "ban",
  如: "ru", 若: "ruo", 似: "si", 像: "xiang", 当: "dang", 又: "you", 再: "zai", 还: "hai", 也: "ye", 都: "dou",
  只: "zhi", 仍: "reng", 终: "zhong", 将: "jiang", 会: "hui", 能: "neng", 愿: "yuan", 请: "qing", 让: "rang", 把: "ba",
  向: "xiang", 往: "wang", 过: "guo", 穿: "chuan", 越: "yue", 满: "man", 尽: "jin", 寂: "ji",
  寞: "mo", 荒: "huang", 野: "ye", 庭: "ting", 院: "yuan", 古: "gu", 刹: "cha", 殿: "dian", 堂: "tang", 塔: "ta",
  边: "bian", 并: "bing", 操: "cao", 场: "chang", 成: "cheng", 出: "chu", 闯: "chuang", 带: "dai",
  荡: "dang", 道: "dao", 地: "di", 第: "di", 方: "fang", 跟: "gen", 滚: "gun", 航: "hang", 好: "hao",
  虹: "hong", 话: "hua", 肩: "jian", 剑: "jian", 交: "jiao", 脚: "jiao", 借: "jie", 旧: "jiu", 句: "ju",
  哪: "na", 霓: "ni", 启: "qi", 前: "qian", 敲: "qiao", 上: "shang", 少: "shao", 身: "shen", 盛: "sheng",
  事: "shi", 收: "shou", 束: "shu", 思: "si", 送: "song", 抬: "tai", 烫: "tang", 头: "tou", 图: "tu",
  下: "xia", 新: "xin", 央: "yang", 阳: "yang", 阴: "yin", 迎: "ying", 盏: "zhan", 仗: "zhang",
  着: "zhe", 正: "zheng", 中: "zhong", 逐: "zhu",
};

const JA_YOON_DIGRAPHS: Record<string, string> = {
  きゃ: "kya", きゅ: "kyu", きょ: "kyo", ぎゃ: "gya", ぎゅ: "gyu", ぎょ: "gyo",
  しゃ: "sha", しゅ: "shu", しょ: "sho", じゃ: "ja", じゅ: "ju", じょ: "jo",
  ちゃ: "cha", ちゅ: "chu", ちょ: "cho", にゃ: "nya", にゅ: "nyu", にょ: "nyo",
  ひゃ: "hya", ひゅ: "hyu", ひょ: "hyo", びゃ: "bya", びゅ: "byu", びょ: "byo",
  ぴゃ: "pya", ぴゅ: "pyu", ぴょ: "pyo", みゃ: "mya", みゅ: "myu", みょ: "myo",
  りゃ: "rya", りゅ: "ryu", りょ: "ryo",
};

const JA_HIRAGANA_MAP: Record<string, string> = {
  あ: "a", い: "i", う: "u", え: "e", お: "o",
  か: "ka", き: "ki", く: "ku", け: "ke", こ: "ko",
  さ: "sa", し: "shi", す: "su", せ: "se", そ: "so",
  た: "ta", ち: "chi", つ: "tsu", て: "te", と: "to",
  な: "na", に: "ni", ぬ: "nu", ね: "ne", の: "no",
  は: "ha", ひ: "hi", ふ: "fu", へ: "he", ほ: "ho",
  ま: "ma", み: "mi", む: "mu", め: "me", も: "mo",
  や: "ya", ゆ: "yu", よ: "yo",
  ら: "ra", り: "ri", る: "ru", れ: "re", ろ: "ro",
  わ: "wa", を: "o", ん: "n",
  が: "ga", ぎ: "gi", ぐ: "gu", げ: "ge", ご: "go",
  ざ: "za", じ: "ji", ず: "zu", ぜ: "ze", ぞ: "zo",
  だ: "da", ぢ: "ji", づ: "zu", で: "de", ど: "do",
  ば: "ba", び: "bi", ぶ: "bu", べ: "be", ぼ: "bo",
  ぱ: "pa", ぴ: "pi", ぷ: "pu", ぺ: "pe", ぽ: "po",
  ぁ: "a", ぃ: "i", ぅ: "u", ぇ: "e", ぉ: "o",
  っ: "cl", ー: "-",
};

const PINYIN_INITIALS = [
  "zh", "ch", "sh",
  "b", "p", "m", "f", "d", "t", "n", "l", "g", "k", "h",
  "j", "q", "x", "r", "z", "c", "s", "y", "w",
];

function katakanaToHiragana(str: string): string {
  let out = "";
  for (const ch of str) {
    const code = ch.charCodeAt(0);
    if (code >= 0x30a1 && code <= 0x30f6) {
      out += String.fromCharCode(code - 0x60);
    } else {
      out += ch;
    }
  }
  return out;
}

function isCjkHanzi(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return code >= 0x4e00 && code <= 0x9fff;
}

function isJapaneseKana(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (code >= 0x3041 && code <= 0x3096) || (code >= 0x30a1 && code <= 0x30f6) || ch === "ー";
}

/**
 * Splits mixed Chinese / Japanese / Latin lyrics into note-aligned singing syllables.
 * - Chinese Hanzi: 1 character = 1 syllable
 * - Japanese Kana: combines Yōon digraphs (e.g. しゃ / きょ / シャ) into 1 syllable
 * - Latin/Pinyin/English: split by whitespace or hyphen (preserving standalone `-` as slur/sustain)
 */
export function tokenizeLyricsText(lyricsText: string): string[] {
  const tokens: string[] = [];
  const clean = lyricsText
    .replace(/[，。！？、；：“”‘’（）()【】\[\],.!?;:"']/g, " ")
    .trim();

  let i = 0;
  while (i < clean.length) {
    const ch = clean[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "-" || ch === "ー") {
      tokens.push("-");
      i += 1;
      continue;
    }
    if (isCjkHanzi(ch)) {
      tokens.push(ch);
      i += 1;
      continue;
    }
    if (isJapaneseKana(ch)) {
      const hira = katakanaToHiragana(ch);
      const next = i + 1 < clean.length ? katakanaToHiragana(clean[i + 1]!) : "";
      if (next && JA_YOON_DIGRAPHS[hira + next]) {
        tokens.push(clean.slice(i, i + 2));
        i += 2;
      } else {
        tokens.push(ch);
        i += 1;
      }
      continue;
    }
    // Latin / Pinyin / English word or syllable
    let j = i;
    while (j < clean.length && /[A-Za-z0-9']/.test(clean[j]!)) {
      j += 1;
    }
    if (j > i) {
      tokens.push(clean.slice(i, j));
      i = j;
    } else {
      i += 1;
    }
  }
  return tokens;
}

/**
 * Converts a single lyric token into a singing phoneme representation for OpenUTAU / DiffSinger.
 */
export function g2pSyllable(
  syllable: string,
  lang: VocalLanguage = "auto",
): { romajiOrPinyin: string; diffSingerPhones: string[] } {
  const trimmed = syllable.trim();
  if (!trimmed || trimmed === "-" || trimmed === "ー") {
    return { romajiOrPinyin: "-", diffSingerPhones: ["-"] };
  }

  // Japanese Kana check
  const hira = katakanaToHiragana(trimmed);
  if (JA_YOON_DIGRAPHS[hira]) {
    const romaji = JA_YOON_DIGRAPHS[hira]!;
    return { romajiOrPinyin: romaji, diffSingerPhones: splitRomajiOrPinyinPhones(romaji) };
  }
  if (JA_HIRAGANA_MAP[hira]) {
    const romaji = JA_HIRAGANA_MAP[hira]!;
    return { romajiOrPinyin: romaji, diffSingerPhones: splitRomajiOrPinyinPhones(romaji) };
  }

  // Chinese Hanzi lookup
  if ((lang === "auto" || lang === "zh") && isCjkHanzi(trimmed)) {
    const py = ZH_LYRIC_PINYIN[trimmed];
    if (py) {
      return { romajiOrPinyin: py, diffSingerPhones: splitRomajiOrPinyinPhones(py) };
    }
    // Fallback for unlisted Hanzi: keep character as literal syllable token
    return { romajiOrPinyin: trimmed, diffSingerPhones: [trimmed] };
  }

  // Explicit Latin / Pinyin / Romaji syllable
  const lower = trimmed.toLowerCase();
  return { romajiOrPinyin: lower, diffSingerPhones: splitRomajiOrPinyinPhones(lower) };
}

function splitRomajiOrPinyinPhones(syllable: string): string[] {
  if (syllable === "-" || syllable === "SP" || syllable === "AP" || syllable === "cl") {
    return [syllable];
  }
  const lower = syllable.toLowerCase();
  if (/^[aeiouüv]+$/.test(lower)) {
    return [lower];
  }
  for (const init of PINYIN_INITIALS) {
    if (lower.startsWith(init) && lower.length > init.length) {
      return [init, lower.slice(init.length)];
    }
  }
  return [lower];
}

function findVocalLayer(project: OmpProject, layerId?: string) {
  return (layerId ? project.layers.find((l) => l.id === layerId) : undefined)
    ?? project.layers.find((l) => l.role === "melody");
}

function resolveVocalLayer(project: OmpProject, layerId?: string) {
  return findVocalLayer(project, layerId) ?? project.layers[0]!;
}

/** Centers the vocal and opens space in unmuted harmony tracks. */
export function applyVocalMixDucking(project: OmpProject, vocalLayerId?: string): OmpProject {
  const vocal = findVocalLayer(project, vocalLayerId);
  if (!vocal) return project;

  return {
    ...project,
    layers: project.layers.map((layer) => {
      if (layer.id === vocal.id) {
        return {
          ...layer,
          pan: 0,
          gain: Math.max(1.02, layer.gain ?? 1),
          reverbSend: 0.22,
          eq: { hpfHz: 95, lowDb: -1, midDb: 2, highDb: 1.5 },
        };
      }
      if (layer.role !== "harmony" || layer.muted) return layer;
      const eq = layer.eq ?? { hpfHz: 0, lowDb: 0, midDb: 0, highDb: 0 };
      return {
        ...layer,
        gain: (layer.gain ?? 1) * 0.88,
        eq: { ...eq, midDb: Math.min(eq.midDb, -2.5) },
      };
    }),
  };
}

/** Completes missing vocal bindings in note order, then prepares both singing-engine exports. */
export function prepareAutoVocalBundle(
  project: OmpProject,
  options?: { layerId?: string; defaultLyrics?: string; useFormantGuide?: boolean },
): { project: OmpProject; ustxText: string; dsJson: string; boundCount: number; vocalLayerId: string; summary: string } {
  const vocal = findVocalLayer(project, options?.layerId);
  if (!vocal) throw new Error("无法准备导唱：项目没有可用的主旋律轨");

  const defaultSyllables = tokenizeLyricsText(options?.defaultLyrics ?? "");
  const sortedNotes = vocal.notes
    .map((note, index) => ({ note, index }))
    .sort((a, b) => a.note.startTick - b.note.startTick || a.note.midi - b.note.midi);
  const notes = [...vocal.notes];
  let syllableIndex = 0;
  for (const { note, index } of sortedNotes) {
    const existingLyric = note.lyric?.trim();
    const lyric = existingLyric ? note.lyric! : defaultSyllables[syllableIndex++] ?? "la";
    const phoneme = existingLyric && note.phoneme?.trim()
      ? note.phoneme
      : g2pSyllable(lyric).diffSingerPhones.join(" ");
    notes[index] = { ...note, lyric, phoneme };
  }

  const updated = OmpProjectSchema.parse(applyVocalMixDucking({
    ...project,
    layers: project.layers.map((layer) => layer.id === vocal.id ? {
      ...layer,
      notes,
      instrumentId: options?.useFormantGuide === false ? layer.instrumentId : "synth:vocal-formant",
    } : layer),
  }, vocal.id));
  const { ustxText } = exportProjectToOpenUtauUstx(updated, { layerId: vocal.id });
  const { dsJson } = exportProjectToDiffSingerDs(updated, { layerId: vocal.id });
  return {
    project: updated,
    ustxText,
    dsJson,
    boundCount: notes.length,
    vocalLayerId: vocal.id,
    summary: `已准备 ${notes.length} 个导唱音节、伴奏闪避和 OpenUTAU / DiffSinger 工程`,
  };
}

/**
 * Binds lyric syllables to melody notes by stable Note UUID (`note.id`), automatically populating
 * both `note.lyric` and G2P `note.phoneme` without altering note IDs or timing.
 */
export function bindLyricsToMelodyNotes(
  project: OmpProject,
  lyricsText: string,
  options?: {
    sectionId?: string;
    layerId?: string;
    lang?: VocalLanguage;
  },
): BindLyricsResult {
  const layer = resolveVocalLayer(project, options?.layerId);
  const lang = options?.lang ?? "auto";
  const tokens = tokenizeLyricsText(lyricsText);

  let rangeStart = 0;
  let rangeEnd = Number.MAX_SAFE_INTEGER;
  if (options?.sectionId) {
    const bounds = getSectionTickBounds(project, options.sectionId);
    rangeStart = bounds.startTick;
    rangeEnd = bounds.endTick;
  }

  const candidateNotes = [...layer.notes]
    .filter((n) => n.startTick >= rangeStart && n.startTick < rangeEnd)
    .sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);

  const bindingById = new Map<string, { lyric: string; phoneme: string }>();
  const bindings: LyricNoteBinding[] = [];

  candidateNotes.forEach((note, idx) => {
    const tok = tokens[idx];
    if (!tok) return;
    const g2p = g2pSyllable(tok, lang);
    const phonemeStr = g2p.diffSingerPhones.join(" ");
    bindingById.set(note.id, { lyric: tok, phoneme: phonemeStr });
    bindings.push({
      noteId: note.id,
      layerId: layer.id,
      startTick: note.startTick,
      midi: note.midi,
      lyric: tok,
      phoneme: phonemeStr,
    });
  });

  const updated: OmpProject = {
    ...project,
    layers: project.layers.map((l) => {
      if (l.id !== layer.id) return l;
      return {
        ...l,
        notes: l.notes.map((n): NoteEvent => {
          const hit = bindingById.get(n.id);
          if (!hit) return n;
          return {
            ...n,
            lyric: hit.lyric,
            phoneme: hit.phoneme,
          };
        }),
      };
    }),
  };

  return {
    project: OmpProjectSchema.parse(updated),
    bindings,
    boundCount: bindings.length,
    totalCandidateNotes: candidateNotes.length,
  };
}

function escapeYamlScalar(value: string): string {
  if (/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(value) && !/^(null|true|false|yes|no|on|off|y|n)$/i.test(value)) {
    return value;
  }
  return JSON.stringify(value);
}

/**
 * Exports the vocal/melody track of an `OmpProject` into a valid OpenUTAU `.ustx` (YAML v0.2) project file.
 * Scales PPQ 960 ticks cleanly to OpenUTAU's canonical 480 PPQ resolution.
 */
export function exportProjectToOpenUtauUstx(
  project: OmpProject,
  options?: {
    layerId?: string;
    voicebankHint?: string;
    usePhonemeAsLyric?: boolean;
  },
): OpenUtauExportBundle {
  const layer = resolveVocalLayer(project, options?.layerId);
  const firstSec = project.sections[0];
  const beatPerBar = firstSec?.timeSignature[0] ?? 4;
  const beatUnit = firstSec?.timeSignature[1] ?? 4;
  const scale = 480 / project.ppq; // OpenUTAU canonical resolution = 480 PPQ

  const sortedNotes = [...layer.notes].sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
  const lines: string[] = [
    `name: ${escapeYamlScalar(project.title)}`,
    `comment: "Exported from Open Music Workbench (OMP v${project.ompVersion})"`,
    `output_dir: Vocal`,
    `cache_dir: UCache`,
    `ustx_version: "0.2"`,
    `resolution: 480`,
    `bpm: ${Number(project.bpm.toFixed(2))}`,
    `beat_per_bar: ${beatPerBar}`,
    `beat_unit: ${beatUnit}`,
    `expressions:`,
    `  vel:`,
    `    name: velocity`,
    `    abbr: vel`,
    `    type: Numerical`,
    `    min: 0`,
    `    max: 200`,
    `    default_value: 100`,
    `    is_flag: false`,
    `tracks:`,
    `  - singer: ${escapeYamlScalar(options?.voicebankHint ?? "")}`,
    `    phonemizer: OpenUtau.Core.DefaultPhonemizer`,
    `    renderer_settings: {}`,
    `    track_name: ${escapeYamlScalar(layer.name)}`,
    `    track_color: Teal`,
    `    mute: ${layer.muted ? "true" : "false"}`,
    `    solo: ${layer.solo ? "true" : "false"}`,
    `    volume: 0`,
    `    pan: ${Math.round((layer.pan ?? 0) * 100)}`,
    `voice_parts:`,
    `  - name: ${escapeYamlScalar(layer.name)}`,
    `    comment: "UUID-bound lyrics from project.omp.json"`,
    `    track_no: 0`,
    `    position: 0`,
    `    notes:`,
  ];

  if (sortedNotes.length === 0) {
    lines[lines.length - 1] = "    notes: []";
  } else {
    for (const n of sortedNotes) {
      const pos480 = Math.max(0, Math.round(n.startTick * scale));
      const dur480 = Math.max(60, Math.round(n.durationTicks * scale));
      const rawLyric = n.lyric?.trim() || "a";
      const lyricForUstx = options?.usePhonemeAsLyric
        ? g2pSyllable(rawLyric).romajiOrPinyin
        : rawLyric;
      lines.push(`      - position: ${pos480}`);
      lines.push(`        duration: ${dur480}`);
      lines.push(`        tone: ${n.midi}`);
      lines.push(`        lyric: ${escapeYamlScalar(lyricForUstx)}`);
      lines.push(`        pitch:`);
      lines.push(`          data:`);
      lines.push(`            - {x: -40, y: 0, shape: io}`);
      lines.push(`            - {x: 40, y: 0, shape: io}`);
      lines.push(`          snap_first: true`);
      lines.push(`        vibrato: {length: 0, period: 175, depth: 25, in: 10, out: 10, shift: 0, drift: 0}`);
    }
  }

  return {
    ustxText: lines.join("\n") + "\n",
    noteCount: sortedNotes.length,
    layerId: layer.id,
  };
}

/**
 * Exports the vocal/melody track of an `OmpProject` into a standard DiffSinger `.ds` JSON sequence,
 * converting ticks to seconds, inserting explicit `rest` / `SP` silence gaps, and emitting G2P `ph_seq`.
 */
export function exportProjectToDiffSingerDs(
  project: OmpProject,
  options?: {
    layerId?: string;
    lang?: VocalLanguage;
  },
): DiffSingerExportBundle {
  const layer = resolveVocalLayer(project, options?.layerId);
  const lang = options?.lang ?? "auto";
  const tickToSec = (t: number) => (t / project.ppq) * (60 / Math.max(20, project.bpm));

  const sortedNotes = [...layer.notes].sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
  const textTokens: string[] = [];
  const phTokens: string[] = [];
  const noteSeq: string[] = [];
  const noteDur: string[] = [];
  const noteSlur: string[] = [];

  let cursorTick = 0;
  for (const n of sortedNotes) {
    if (n.startTick > cursorTick + 30) {
      const gapSec = tickToSec(n.startTick - cursorTick);
      textTokens.push("SP");
      phTokens.push("SP");
      noteSeq.push("rest");
      noteDur.push(gapSec.toFixed(4));
      noteSlur.push("0");
    }

    const durSec = Math.max(0.05, tickToSec(n.durationTicks));
    const pitchName = Note.fromMidi(n.midi) || "C4";
    const lyric = n.lyric?.trim() || "a";
    const isSlur =
      (lyric === "-" || lyric === "ー") &&
      noteSeq.length > 0 &&
      noteSeq[noteSeq.length - 1] !== "rest";
    const effectiveLyric = lyric === "-" || lyric === "ー" ? "a" : lyric;
    const phones = n.phoneme?.trim() && n.phoneme.trim() !== "-"
      ? n.phoneme.trim().split(/\s+/)
      : g2pSyllable(effectiveLyric, lang).diffSingerPhones;

    if (!isSlur) {
      textTokens.push(effectiveLyric);
      phTokens.push(...phones);
    }
    noteSeq.push(pitchName);
    noteDur.push(durSec.toFixed(4));
    noteSlur.push(isSlur ? "1" : "0");

    cursorTick = Math.max(cursorTick, n.startTick + n.durationTicks);
  }

  // Trailing breath/rest for natural DiffSinger release
  textTokens.push("SP");
  phTokens.push("SP");
  noteSeq.push("rest");
  noteDur.push("0.5000");
  noteSlur.push("0");

  const segment: DiffSingerSegment = {
    offset: 0,
    text: textTokens.join(" "),
    ph_seq: phTokens.join(" "),
    note_seq: noteSeq.join(" "),
    note_dur: noteDur.join(" "),
    note_slur: noteSlur.join(" "),
    f0_timestep: "0.005",
  };

  const segments = [segment];
  return {
    dsJson: JSON.stringify(segments, null, 2) + "\n",
    segments,
    noteCount: sortedNotes.length,
    layerId: layer.id,
  };
}

// ==================== Phase 3: Voicebank-Custom Terms Snapshot & Dry-Stem Protection ====================

export interface CreateVoicebankTermsSnapshotInput {
  voicebankName: string;
  voicebankVersion?: string;
  engine?: VoicebankEngine;
  termsUrl?: string;
  capturedAt?: string;
  /** 是否允许商用（未明示时默认 false） */
  allowsCommercial?: boolean;
  /** 是否要求署名（未明示时默认 true） */
  requiresAttribution?: boolean;
  /** 署名要求文案/格式 */
  attributionText?: string;
  /** 题材/内容限制条款列表 */
  contentRestrictions?: string[];
  /** 是否明示允许公开独立人声干声（未明示时默认 false = 拒绝） */
  allowsDryStem?: boolean;
  /** 是否禁用于 AI 训练 / 声纹克隆（未明示时默认 true = 禁止） */
  prohibitsAiTraining?: boolean;
  /** 兼容旧版字段 */
  allowsAiTraining?: boolean;
  /** 可读条款原文或核心条款摘要 */
  snapshotText: string;
}

export interface VoicebankTermsSnapshotBundle {
  terms: VoicebankTerms;
  snapshotMarkdown: string;
  snapshotFileName: string;
}

export interface VoicebankPolicyDecision {
  hasTermsSnapshot: boolean;
  allowsCommercial: boolean;
  requiresAttribution: boolean;
  attributionText?: string;
  contentRestrictions: string[];
  allowsDryStemExplicit: boolean;
  prohibitsAiTraining: boolean;
  dryStemAllowed: boolean;
  dryStemPolicyStatus: "allowed-explicit" | "blocked-default-deny";
  blockReason?: string;
  readableSnapshotMarkdown: string;
}

function resolveProhibitsAiTraining(terms?: VoicebankTerms): boolean {
  if (!terms) return true;
  if (typeof terms.prohibitsAiTraining === "boolean") return terms.prohibitsAiTraining;
  if (typeof terms.allowsAiTraining === "boolean") return !terms.allowsAiTraining;
  return true;
}

/**
 * Renders a human-readable structured Markdown terms snapshot for a Voicebank-Custom asset.
 * Always surfaces all 5 mandatory compliance axes:
 * 1. Commercial use (商用)
 * 2. Attribution (署名)
 * 3. Content/theme restrictions (题材限制)
 * 4. Dry vocal stem public release permission (是否允许公开干声)
 * 5. AI training prohibition (是否禁用于 AI 训练)
 */
export function formatVoicebankTermsSnapshotMarkdown(params: {
  voicebankName: string;
  author?: string;
  voicebankVersion?: string;
  engine?: string;
  termsUrl?: string;
  capturedAt?: string;
  allowsCommercial: boolean;
  requiresAttribution: boolean;
  attributionText?: string;
  contentRestrictions: string[];
  allowsDryStem: boolean;
  prohibitsAiTraining: boolean;
  snapshotText: string;
}): string {
  const commercialLabel = params.allowsCommercial
    ? "允许商用 (Commercial Permitted)"
    : "禁止或未明示商用 (Commercial Prohibited / Unspecified)";
  const attributionLabel = params.requiresAttribution
    ? `必须署名 (Attribution Required)${params.attributionText ? ` — ${params.attributionText}` : ""}`
    : "免署名 (No Attribution Required)";
  const restrictionsLabel =
    params.contentRestrictions.length > 0
      ? params.contentRestrictions.join("；")
      : "无额外题材限制（仍须遵守适用法律与公序良俗）";
  const dryStemLabel = params.allowsDryStem
    ? "条款明示允许公开独立人声干声 (Explicitly Permitted)"
    : "未明示允许或禁止公开独立人声干声 — 按默认保护策略拒绝以 CC0/CC-BY 放出 (Default-Deny Protected)";
  const aiTrainingLabel = params.prohibitsAiTraining
    ? "禁止用于 AI 训练、声纹克隆或模型微调 (AI Training Prohibited)"
    : "条款明示允许用于 AI 训练 (AI Training Permitted)";

  const lines: string[] = [
    `# 虚拟歌手声库条款快照：${params.voicebankName}`,
    "",
    `- **声库名称**：${params.voicebankName}${params.voicebankVersion ? ` (${params.voicebankVersion})` : ""}`,
  ];
  if (params.author) {
    lines.push(`- **声库作者/版权方**：${params.author}`);
  }
  if (params.engine) {
    lines.push(`- **兼容引擎**：${params.engine}`);
  }
  if (params.termsUrl) {
    lines.push(`- **条款来源链接**：${params.termsUrl}`);
  }
  if (params.capturedAt) {
    lines.push(`- **快照留存时间**：${params.capturedAt}`);
  }

  lines.push(
    "",
    "## 结构化授权条款核查表",
    "",
    "| 核查维度 | 条款结论 |",
    "| :--- | :--- |",
    `| 商用授权 (Commercial) | ${commercialLabel} |`,
    `| 署名要求 (Attribution) | ${attributionLabel} |`,
    `| 题材限制 (Content Restrictions) | ${restrictionsLabel} |`,
    `| 公开独立干声 (Dry Vocal Stem) | ${dryStemLabel} |`,
    `| 禁用于 AI 训练 (AI Training) | ${aiTrainingLabel} |`,
    "",
    "## 条款原文 / 摘要快照",
    "",
    params.snapshotText.trim() || "（未提供条款原文摘要）",
    "",
  );
  return lines.join("\n");
}

/**
 * Creates a validated, Default-Deny normalized `VoicebankTerms` snapshot object and readable Markdown document.
 * Any omitted permission defaults conservatively (`allowsCommercial: false`, `requiresAttribution: true`,
 * `allowsDryStem: false`, `prohibitsAiTraining: true`).
 */
export function createVoicebankTermsSnapshot(
  input: CreateVoicebankTermsSnapshotInput,
): VoicebankTermsSnapshotBundle {
  const capturedAt = input.capturedAt ?? new Date().toISOString();
  const allowsCommercial = input.allowsCommercial === true;
  const requiresAttribution = input.requiresAttribution !== false;
  const contentRestrictions = (input.contentRestrictions ?? [])
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  const allowsDryStem = input.allowsDryStem === true;
  const prohibitsAiTraining =
    typeof input.prohibitsAiTraining === "boolean"
      ? input.prohibitsAiTraining
      : typeof input.allowsAiTraining === "boolean"
        ? !input.allowsAiTraining
        : true;
  const snapshotText = input.snapshotText.trim();

  const snapshotMarkdown = formatVoicebankTermsSnapshotMarkdown({
    voicebankName: input.voicebankName,
    voicebankVersion: input.voicebankVersion,
    engine: input.engine,
    termsUrl: input.termsUrl,
    capturedAt,
    allowsCommercial,
    requiresAttribution,
    attributionText: input.attributionText?.trim() || undefined,
    contentRestrictions,
    allowsDryStem,
    prohibitsAiTraining,
    snapshotText,
  });

  const terms = VoicebankTermsSchema.parse({
    voicebankName: input.voicebankName.trim(),
    voicebankVersion: input.voicebankVersion?.trim() || undefined,
    engine: input.engine,
    termsUrl: input.termsUrl?.trim() || undefined,
    capturedAt,
    allowsCommercial,
    requiresAttribution,
    attributionText: input.attributionText?.trim() || undefined,
    contentRestrictions,
    allowsDryStem,
    prohibitsAiTraining,
    allowsAiTraining: !prohibitsAiTraining,
    snapshotText,
    snapshotMarkdown,
  });

  const slug = input.voicebankName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff_-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "voicebank";

  return {
    terms,
    snapshotMarkdown,
    snapshotFileName: `voicebank-${slug}-terms.md`,
  };
}

/**
 * Evaluates Default-Deny dry-stem release policy for a `Voicebank-Custom` asset.
 * Isolated vocal dry stems are ONLY allowed for CC0/CC-BY Open Stems when:
 * 1) A non-empty readable terms snapshot exists,
 * 2) `allowsDryStem === true` is explicitly declared, AND
 * 3) `allowsCommercial === true` (free-culture CC0/CC-BY permits commercial downstream use).
 */
export function evaluateVoicebankDryStemPolicy(
  asset: Pick<AssetEntry, "id" | "title" | "author" | "sourceUrl" | "licenseSnapshotAt" | "voicebankTerms">,
): VoicebankPolicyDecision {
  const terms = asset.voicebankTerms;
  const snapshotText = terms?.snapshotText?.trim() ?? "";
  const hasTermsSnapshot = Boolean(terms && snapshotText.length > 0);
  const allowsCommercial = terms?.allowsCommercial === true;
  const requiresAttribution = terms?.requiresAttribution !== false;
  const attributionText = terms?.attributionText?.trim() || undefined;
  const contentRestrictions = (terms?.contentRestrictions ?? [])
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  const allowsDryStemExplicit = terms?.allowsDryStem === true;
  const prohibitsAiTraining = resolveProhibitsAiTraining(terms);

  let dryStemAllowed = false;
  let blockReason: string | undefined;

  if (!hasTermsSnapshot) {
    blockReason = "缺少可读的声库结构化条款快照（商用/署名/题材/干声/AI训练），默认拒绝公开独立人声干声。";
  } else if (!allowsDryStemExplicit) {
    blockReason =
      "声库条款未明示允许公开独立人声干声（allowsDryStem 未开启），按默认保护策略拒绝以 CC0/CC-BY 放出独立干声。";
  } else if (!allowsCommercial) {
    blockReason =
      "声库条款未允许商用（allowsCommercial=false），无法以自由文化协议（CC0/CC-BY）公开独立人声干声。";
  } else {
    dryStemAllowed = true;
  }

  const readableSnapshotMarkdown =
    terms?.snapshotMarkdown?.trim() ||
    formatVoicebankTermsSnapshotMarkdown({
      voicebankName: terms?.voicebankName || asset.title,
      author: asset.author,
      voicebankVersion: terms?.voicebankVersion,
      engine: terms?.engine,
      termsUrl: terms?.termsUrl || asset.sourceUrl,
      capturedAt: terms?.capturedAt || asset.licenseSnapshotAt,
      allowsCommercial,
      requiresAttribution,
      attributionText,
      contentRestrictions,
      allowsDryStem: allowsDryStemExplicit,
      prohibitsAiTraining,
      snapshotText,
    });

  return {
    hasTermsSnapshot,
    allowsCommercial,
    requiresAttribution,
    attributionText,
    contentRestrictions,
    allowsDryStemExplicit,
    prohibitsAiTraining,
    dryStemAllowed,
    dryStemPolicyStatus: dryStemAllowed ? "allowed-explicit" : "blocked-default-deny",
    blockReason,
    readableSnapshotMarkdown,
  };
}
