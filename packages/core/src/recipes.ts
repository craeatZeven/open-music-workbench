import { Chord, Note } from "tonal";
import type { ChordEvent, NoteEvent, OmpProject } from "./schema.js";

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
  romanTemplate: string;
  description: string;
  degreesSemitonesInMajor: Array<{ semitone: number; suffix: string; comment: string }>;
  grooveStyle: "pop-8beat" | "neosoul-sync" | "edm-four-floor" | "cinematic-half";
}

export const GENRE_RECIPES: GenreRecipe[] = [
  {
    id: "jpop-royal-road",
    name: "王道进行 (Royal Road IV→V→iii→vi)",
    genre: "J-Pop / Anime Pop",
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
  {
    id: "cinematic-sdm",
    name: "黄昏借用收束 (Imaj7→I7→IVmaj7→ivm6)",
    genre: "BGM / Ballad / Game Soundtrack",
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
): OmpProject {
  const recipe = GENRE_RECIPES.find((r) => r.id === recipeId);
  if (!recipe) throw new Error(`Unknown recipe: ${recipeId}`);

  const sortedSections = [...project.sections].sort((a, b) => a.startBar - b.startBar);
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
  // If section is in minor, shift relative major reference +3 semitones so degrees map naturally
  const majorRefChroma =
    targetSec.keyMode === "minor" ? (tonicChroma + 3) % 12 : tonicChroma;

  const barTicks = Math.round(
    project.ppq * targetSec.timeSignature[0] * (4 / targetSec.timeSignature[1]),
  );

  const newChords: ChordEvent[] = [];
  const drumNotes: NoteEvent[] = [];
  const bassNotes: NoteEvent[] = [];
  const harmonyNotes: NoteEvent[] = [];

  for (let b = 0; b < targetSec.barCount; b++) {
    const step = recipe.degreesSemitonesInMajor[b % recipe.degreesSemitonesInMajor.length]!;
    const rootChroma = (majorRefChroma + step.semitone) % 12;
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

    // Build Drums Layer pattern for this bar (GM: 36 Kick, 38 Snare, 42 Closed HH)
    const beat = project.ppq;
    if (recipe.grooveStyle === "edm-four-floor") {
      for (let q = 0; q < 4; q++) {
        drumNotes.push({
          id: `dr-${sectionId}-${b}-k${q}`,
          midi: 36,
          startTick: barStart + q * beat,
          durationTicks: Math.round(beat * 0.5),
          velocity: 108,
        });
        drumNotes.push({
          id: `dr-${sectionId}-${b}-h${q}`,
          midi: 46,
          startTick: barStart + q * beat + Math.round(beat * 0.5),
          durationTicks: Math.round(beat * 0.4),
          velocity: 88,
        });
      }
    } else if (recipe.grooveStyle === "cinematic-half") {
      drumNotes.push(
        { id: `dr-${sectionId}-${b}-k0`, midi: 36, startTick: barStart, durationTicks: beat, velocity: 92 },
        { id: `dr-${sectionId}-${b}-s2`, midi: 38, startTick: barStart + beat * 2, durationTicks: beat, velocity: 84 },
      );
    } else {
      // pop-8beat or neosoul-sync
      drumNotes.push(
        { id: `dr-${sectionId}-${b}-k0`, midi: 36, startTick: barStart, durationTicks: Math.round(beat * 0.5), velocity: 102 },
        { id: `dr-${sectionId}-${b}-s1`, midi: 38, startTick: barStart + beat, durationTicks: Math.round(beat * 0.5), velocity: 96 },
        { id: `dr-${sectionId}-${b}-k2`, midi: 36, startTick: barStart + Math.round(beat * 2.5), durationTicks: Math.round(beat * 0.5), velocity: 94 },
        { id: `dr-${sectionId}-${b}-s3`, midi: 38, startTick: barStart + beat * 3, durationTicks: Math.round(beat * 0.5), velocity: 98 },
      );
      for (let e = 0; e < 8; e++) {
        drumNotes.push({
          id: `dr-${sectionId}-${b}-hh${e}`,
          midi: 42,
          startTick: barStart + Math.round(e * beat * 0.5),
          durationTicks: Math.round(beat * 0.35),
          velocity: e % 2 === 0 ? 82 : 64,
        });
      }
    }

    // Build Bass Layer (Root + 5th/Octave pulse in octave 2)
    const bassRootMidi = (Note.midi(`${rootName}2`) ?? 40);
    if (recipe.grooveStyle === "edm-four-floor") {
      for (let q = 0; q < 4; q++) {
        bassNotes.push({
          id: `bs-${sectionId}-${b}-${q}`,
          midi: bassRootMidi,
          startTick: barStart + q * beat + Math.round(beat * 0.5),
          durationTicks: Math.round(beat * 0.45),
          velocity: 98,
        });
      }
    } else {
      bassNotes.push(
        { id: `bs-${sectionId}-${b}-0`, midi: bassRootMidi, startTick: barStart, durationTicks: beat * 2, velocity: 96 },
        { id: `bs-${sectionId}-${b}-1`, midi: bassRootMidi + 7, startTick: barStart + beat * 2, durationTicks: beat, velocity: 88 },
        { id: `bs-${sectionId}-${b}-2`, midi: bassRootMidi + 12, startTick: barStart + beat * 3, durationTicks: beat, velocity: 90 },
      );
    }

    // Build Upper Harmony Layer (Chord shell voicings in octave 4)
    const parsedChord = Chord.get(symbol);
    const chordTones = parsedChord.notes.length ? parsedChord.notes.slice(0, 4) : [rootName];
    chordTones.forEach((nName, idx) => {
      const m = Note.midi(`${nName}4`) ?? 60 + idx * 4;
      harmonyNotes.push({
        id: `hm-${sectionId}-${b}-${idx}`,
        midi: m,
        startTick: barStart,
        durationTicks: barTicks - 60,
        velocity: 78,
      });
    });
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
    chords: [...keptChords, ...newChords].sort((a, b) => a.startTick - b.startTick),
    layers: project.layers.map((layer) => {
      if (layer.role === "drums") return { ...layer, notes: replaceRange(layer.notes, drumNotes) };
      if (layer.role === "bass") return { ...layer, notes: replaceRange(layer.notes, bassNotes) };
      if (layer.role === "harmony") return { ...layer, notes: replaceRange(layer.notes, harmonyNotes) };
      return layer; // Preserve user's Lead Melody untouched!
    }),
  };
}
