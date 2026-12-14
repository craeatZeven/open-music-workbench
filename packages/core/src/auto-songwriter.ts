import { fixAvoidNotesInSection } from "./agent.js";
import { composeFullSongByGenre, matchGenreFromPrompt, type AllGenreId, type GenreBlueprint } from "./genres-catalog.js";
import { getAllSectionTickBounds } from "./motif.js";
import { OmpProjectSchema, type ChordEvent, type MusicalMode, type NoteEvent, type OmpProject, type SectionKind, type SectionSpec } from "./schema.js";
import { analyzeMelodyNote, getModeScaleChromas } from "./theory.js";
import { bindLyricsToMelodyNotes, exportProjectToDiffSingerDs, exportProjectToOpenUtauUstx, prepareAutoVocalBundle } from "./vocals.js";

export interface AutoSongwriterOptions extends NonNullable<Parameters<typeof composeFullSongByGenre>[3]> {
  genreId?: AllGenreId;
  lyrics?: string;
  enableVocalGuide?: boolean;
}

export interface SectionLyricsPlan {
  sectionId: string;
  sectionName: string;
  sectionKind: SectionKind;
  syllables: string[];
  syllableCount: number;
  lyrics: string;
}

export interface AutoSongResult {
  project: OmpProject;
  genre: GenreBlueprint;
  lyricsBySection: SectionLyricsPlan[];
  boundSyllableCount: number;
  ustxText: string;
  dsJson: string;
  summary: string;
}

const LYRIC_THEMES = {
  rain: {
    keywords: /夜雨|雨夜|下雨|细雨|\brain\b|\bstorm\b/i,
    zh: ["雨敲窗", "夜雨微凉", "一盏灯微亮", "雨声落满长巷", "我听夜雨落在窗", "我在长街等夜雨收场"],
    en: ["night rain", "rain on panes", "the lamps shine through the rain", "the drops roll down the pane", "we watch the streets fill up with rain"],
  },
  stars: {
    keywords: /星空|星河|星辰|银河|宇宙|\bstars?\b|galaxy|cosmic/i,
    zh: ["看星光", "星河正亮", "把梦交给星光", "抬头看满天星光", "星河照着我的方向", "我们追着星光去远方"],
    en: ["stars fly", "stars burn high", "the stars light up the sky", "our dreams glow way up high", "we reach for stars and learn to fly"],
  },
  rivers: {
    keywords: /江湖|古风|国风|侠客|wuxia|swordsman/i,
    zh: ["风过江", "仗剑过江", "独舟过夕阳", "一叶轻舟逐浪", "我借明月照归航", "江湖一梦落在水中央"],
    en: ["swords gleam", "sail down stream", "my boat slips through the stream", "a moon hangs like a dream", "the sword dips past the last sun beam"],
  },
  youth: {
    keywords: /青春|校园|盛夏|毕业|youth|summer|school/i,
    zh: ["追着光", "盛夏明亮", "风吹过操场", "我们并肩远望", "把年少写在风上", "那年笑声留在操场上"],
    en: ["run free", "we felt free", "we ran down to the sea", "your laugh was part of me", "we sang till we could not see"],
  },
  fire: {
    keywords: /热血|奋斗|战斗|燃烧|励志|fire|fight|battle|triumph|victory/i,
    zh: ["向前闯", "心火滚烫", "让火照前方", "迎着风再开场", "把心火烧成一道光", "我带着一身风雨去闯"],
    en: ["burn bright", "hold on tight", "our hearts burn through the night", "we stand and face the light", "we rise and set the sky a light"],
  },
  cyber: {
    keywords: /赛博|霓虹|未来都市|cyber|synthwave|neon/i,
    zh: ["霓虹亮", "光穿长巷", "雨映出霓虹光", "城中灯潮回荡", "我们穿过霓虹的浪", "回声跑过无人的长巷"],
    en: ["lights glow", "ne on glow", "the signs flash in a row", "we ride where lights run slow", "we race past grids of ne on glow"],
  },
  longing: {
    keywords: /思念|想念|离别|乡愁|重逢|故乡|longing|missing|miss you|homesick|heartbreak/i,
    zh: ["想念你", "你在哪里", "我还在等你", "把思念写给你", "风把那句话送给你", "我把旧日光阴唱给你"],
    en: ["miss you", "dream of you", "I still reach out for you", "the sky holds on to blue", "I hear your voice and make it through"],
  },
  adventure: {
    keywords: /冒险|旅行|启航|旅程|探索|远行|adventure|journey|explor|voyage/i,
    zh: ["再启航", "迎风启航", "愿随风去远方", "收好地图启航", "路在脚下越走越长", "我们越过山海去远方"],
    en: ["sail home", "back through foam", "the tides will lead us home", "the waves lift white with foam", "we sail where winds and wa ters roam"],
  },
  light: {
    keywords: /晨光|黎明|希望|daybreak|dawn|light|hope/i,
    zh: ["等天亮", "心向朝阳", "跟着风去远方", "新的一天开场", "我把心事交给晨光", "我们迎着天边第一束光"],
    en: ["first light", "we find light", "the sun comes in to sight", "the dawn is clear and bright", "we turn and watch the sky turn white"],
  },
};

type LyricTheme = keyof typeof LYRIC_THEMES;
const GENRE_THEME: Partial<Record<AllGenreId, LyricTheme>> = {
  "rock-alt": "fire",
  "metal-symphonic": "fire",
  "edm-house-future": "light",
  "synthwave-cyber": "cyber",
  "hiphop-trap-drill": "fire",
  "rnb-neosoul-funk": "longing",
  "jazz-bossa-folk": "rain",
  "film-epic-trailer": "adventure",
  "jrpg-boss": "fire",
  "chiptune-retro": "adventure",
  "guofeng-pentatonic": "rivers",
  "japan-anime-ost": "youth",
  "classical-neoclassical": "rain",
  "ambient-postrock": "stars",
  "celtic-tango-world": "adventure",
};

const PHRASE_LENGTH: Record<SectionKind, number> = {
  Intro: 4, Verse: 7, PreChorus: 6, Chorus: 5, Bridge: 6, Instrumental: 4, Outro: 4,
};

export function generateLyricsForSection(
  themePrompt: string,
  genreId: AllGenreId,
  sectionKind: SectionKind,
  syllableCount: number,
  seed = 17,
): string[] {
  if (!Number.isFinite(syllableCount) || syllableCount < 1) return [];
  const count = Math.floor(syllableCount);
  const english = !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(themePrompt)
    && /[a-z]{2,}/i.test(themePrompt);
  const theme = Object.values(LYRIC_THEMES).find(({ keywords }) => keywords.test(themePrompt))
    ?? LYRIC_THEMES[GENRE_THEME[genreId] ?? "light"];
  const lines = english
    ? theme.en.map((line) => line.split(/[ -]/))
    : theme.zh.map((line) => [...line]);
  const width = PHRASE_LENGTH[sectionKind] + (genreId === "hiphop-trap-drill" ? 1 : 0);
  const rotation = Math.abs(Math.trunc(seed) || 0) % lines.length;
  const syllables: string[] = [];
  let previousLine: string[] | undefined;
  let phrase = 0;

  while (syllables.length < count) {
    const remaining = count - syllables.length;
    const target = Math.min(width, remaining);
    const ranked = [...lines.slice(rotation), ...lines.slice(0, rotation)]
      .filter((line) => line.length <= remaining)
      .sort((a, b) => {
        const penalty = (line: string[]) => Math.abs(line.length - target)
          + (remaining - line.length === 1 ? 2 : 0)
          + (line === previousLine && sectionKind !== "Chorus" ? 1.5 : 0);
        return penalty(a) - penalty(b);
      });
    if (!ranked.length) {
      syllables.push(syllables.length > 0 ? "-" : lines[0]!.at(-1)!);
      continue;
    }
    const lead = ranked[0]!;
    // Chorus repeats the same singable phrase; other sections alternate closely fitting lines.
    const variation = ranked.find((line) => line.length === lead.length && line !== lead);
    const line = sectionKind !== "Chorus" && phrase % 2 === 1 && variation ? variation : lead;
    syllables.push(...line);
    previousLine = line;
    phrase += 1;
  }

  return syllables;
}

const HOOK_NOTES = 4;
const HOOK_REPEATS = 3;
const HOOK_LENGTH = HOOK_NOTES * HOOK_REPEATS;
const LOW_MIDI = 55;
const HIGH_MIDI = 84;

function inVocalRange(midi: number): number {
  return Math.max(LOW_MIDI, Math.min(HIGH_MIDI, midi));
}

function monophonicNotes(notes: readonly NoteEvent[]): NoteEvent[] {
  const ordered = [...notes].sort((a, b) => a.startTick - b.startTick);
  const starts = ordered.map((note) => note.startTick);
  for (let i = 1; i < starts.length; i += 1) {
    starts[i] = Math.max(starts[i]!, starts[i - 1]! + 1);
  }
  return ordered.map((note, i) => ({
    ...note,
    startTick: starts[i]!,
    durationTicks: Math.min(note.durationTicks, (starts[i + 1] ?? Infinity) - starts[i]!),
    midi: inVocalRange(note.midi),
  }));
}

function hookScale(tonic: string, mode: MusicalMode): number[] {
  const chromas = getModeScaleChromas(tonic, mode);
  return Array.from({ length: HIGH_MIDI - LOW_MIDI + 1 }, (_, i) => LOW_MIDI + i)
    .filter((midi) => chromas.has(midi % 12));
}

/**
 * Develop a four-note motif into three statements within the supplied opening phrase.
 * Preserve the original note IDs and fit shorter phrases by adding the missing attacks.
 */
export function shapeChorusHookMelody(
  notes: readonly NoteEvent[],
  tonic: string,
  mode: MusicalMode,
  seed = 17,
): NoteEvent[] {
  const ordered = monophonicNotes(notes);
  if (!ordered.length) return ordered;

  const prototypes = Array.from({ length: HOOK_NOTES }, (_, i) => ordered[i % ordered.length]!);
  const spans = prototypes.map((note, i) =>
    Math.max(1, (prototypes[i + 1]?.startTick ?? note.startTick + note.durationTicks) - note.startTick));
  const unit = spans.reduce((sum, ticks) => sum + ticks, 0);
  const startTick = ordered[0]!.startTick;
  const last = ordered[ordered.length - 1]!;
  const endTick = Math.max(startTick + HOOK_LENGTH, ordered[HOOK_LENGTH]?.startTick ?? last.startTick + last.durationTicks);
  const duration = endTick - startTick;
  const scale = hookScale(tonic, mode);
  const preferHigher = (Math.trunc(seed) & 1) === 1;
  const degrees = prototypes.map((note, i) => {
    const limit = scale.length - (i === HOOK_NOTES - 1 ? 2 : 0);
    let best = 0;
    for (let degree = 1; degree < limit; degree += 1) {
      const diff = Math.abs(scale[degree]! - note.midi);
      const bestDiff = Math.abs(scale[best]! - note.midi);
      if (diff < bestDiff || (diff === bestDiff && preferHigher)) best = degree;
    }
    return best;
  });

  const usedIds = new Set(ordered.map((note) => note.id));
  const shaped: NoteEvent[] = [];
  let elapsed = 0;
  let cursor = startTick;
  for (let i = 0; i < HOOK_LENGTH; i += 1) {
    const slot = i % HOOK_NOTES;
    const prototype = prototypes[slot]!;
    const original = ordered[i];
    let id = original?.id ?? startTick + "-" + ordered[0]!.id + "-hook-" + (i + 1);
    if (!original) {
      while (usedIds.has(id)) id += "-";
      usedIds.add(id);
    }
    elapsed += spans[slot]!;
    const next = Math.min(endTick - (HOOK_LENGTH - i - 1),
      Math.max(cursor + 1, startTick + Math.round(duration * elapsed / (unit * HOOK_REPEATS))));
    const gate = Math.min(1, prototype.durationTicks / spans[slot]!);
    const degree = degrees[slot]! + (i === HOOK_LENGTH - 1 ? 2 : 0);
    shaped.push({
      ...original,
      id,
      startTick: cursor,
      midi: scale[degree]!,
      durationTicks: Math.max(1, Math.round((next - cursor) * gate)),
      velocity: prototype.velocity,
    });
    cursor = next;
  }
  return [...shaped, ...ordered.slice(HOOK_LENGTH)];
}

/** A phrase must use the same pitch on each repeat, even when it crosses a chord change. */
function reconcileHookPitches(
  notes: readonly NoteEvent[],
  section: SectionSpec,
  chords: readonly ChordEvent[],
): NoteEvent[] {
  if (notes.length < HOOK_LENGTH) return [...notes];
  const scale = hookScale(section.keyTonic, section.keyMode);
  const pitches: number[] = [];
  for (let slot = 0; slot < HOOK_NOTES; slot += 1) {
    const repeats = [notes[slot]!, notes[slot + HOOK_NOTES]!, notes[slot + 2 * HOOK_NOTES]!];
    const active = repeats.map((note) => chords.find((chord) =>
      chord.startTick <= note.startTick && note.startTick < chord.startTick + chord.durationTicks));
    let bestScore = Infinity;
    for (const [degree, midi] of scale.entries()) {
      const tail = slot === HOOK_NOTES - 1 ? scale[degree + 2] : midi;
      if (tail === undefined) continue;
      const candidate = [midi, midi, tail];
      const score = repeats.reduce((sum, note, i) => {
        const pitch = candidate[i]!;
        const analysis = analyzeMelodyNote({ ...note, midi: pitch }, section, active[i]);
        return sum + Math.abs(note.midi - pitch) + (analysis.chordRole === "avoid-note" ? 10 : 0);
      }, 0);
      if (score < bestScore) {
        bestScore = score;
        pitches[slot] = midi;
        pitches[slot + HOOK_NOTES] = midi;
        pitches[slot + 2 * HOOK_NOTES] = tail;
      }
    }
  }
  return notes.map((note, i) => i < HOOK_LENGTH ? { ...note, midi: pitches[i]! } : note);
}

export function composeSongWithLyricsAndHook(
  baseProject: OmpProject,
  prompt: string,
  seed = 17,
  options?: AutoSongwriterOptions,
): AutoSongResult {
  const genreId = options?.genreId ?? matchGenreFromPrompt(prompt)?.id ?? "pop-modern";
  const arranged = composeFullSongByGenre(baseProject, genreId, seed, options);
  let project = arranged.project;
  const leadId = project.layers.find((layer) => layer.role === "melody")!.id;
  const lyricsBySection: SectionLyricsPlan[] = [];

  for (const [index, { section, startTick, endTick, barTicks }] of getAllSectionTickBounds(project).entries()) {
    const inSection = (note: NoteEvent) => note.startTick >= startTick && note.startTick < endTick;
    const editLead = (edit: (notes: NoteEvent[]) => NoteEvent[]): OmpProject => ({
      ...project,
      layers: project.layers.map((layer) => layer.id === leadId
        ? { ...layer, notes: [...layer.notes.filter((note) => !inSection(note)), ...edit(layer.notes.filter(inSection))]
          .sort((a, b) => a.startTick - b.startTick) }
        : layer),
    });
    if (section.kind === "Chorus") {
      const hookEnd = Math.min(endTick, startTick + 2 * barTicks);
      project = editLead((notes) => {
        const opening = notes.filter((note) => note.startTick < hookEnd)
          .map((note) => ({ ...note, durationTicks: Math.min(note.durationTicks, hookEnd - note.startTick) }));
        const hook = shapeChorusHookMelody(opening, section.keyTonic, section.keyMode, seed + index);
        return monophonicNotes([...hook, ...notes.filter((note) => note.startTick >= hookEnd)]);
      });
      const fixed = fixAvoidNotesInSection(project, section.id);
      project = fixed.project;
      if (fixed.fixedCount > 0) {
        project = editLead((notes) => reconcileHookPitches(monophonicNotes(notes), section, project.chords));
      }
    }

    const sectionNotes = project.layers.find((layer) => layer.id === leadId)!.notes.filter(inSection);
    if (!sectionNotes.length) continue;
    const syllables = generateLyricsForSection(prompt, genreId, section.kind, sectionNotes.length, seed + index);
    lyricsBySection.push({
      sectionId: section.id,
      sectionName: section.name,
      sectionKind: section.kind,
      syllables,
      syllableCount: syllables.length,
      lyrics: syllables.join(" "),
    });
  }

  const lyrics = options?.lyrics ?? lyricsBySection.map((plan) => plan.lyrics).join(" ");
  const { project: withLyrics, boundCount: boundSyllableCount } = bindLyricsToMelodyNotes(project, lyrics, { layerId: leadId });
  project = withLyrics;
  let ustxText: string;
  let dsJson: string;
  if (options?.enableVocalGuide !== false) {
    ({ project, ustxText, dsJson } = prepareAutoVocalBundle(project, { layerId: leadId }));
  } else {
    ({ ustxText } = exportProjectToOpenUtauUstx(project, { layerId: leadId }));
    ({ dsJson } = exportProjectToDiffSingerDs(project, { layerId: leadId }));
  }
  return {
    project: OmpProjectSchema.parse(project),
    genre: arranged.genre,
    lyricsBySection,
    boundSyllableCount,
    ustxText,
    dsJson,
    summary: arranged.summary + "，已编排副歌四音钩子并绑定 " + boundSyllableCount + " 个音节。",
  };
}
