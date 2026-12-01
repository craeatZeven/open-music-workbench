import { Chord, Midi, Note } from "tonal";
import {
  OMP_SCHEMA_URL,
  type ChordEvent,
  type MusicalMode,
  type NoteEvent,
  type OmpProject,
  type SectionKind,
  type SectionSpec,
} from "./schema.js";
import { MOTION_INSPIRATION_CARDS, applyRecipeToSection } from "./recipes.js";
import { MODE_INTERVALS, getModeScaleChromas, isMajorFamilyMode } from "./theory.js";

export type MotifContour = "ascending" | "arch" | "descending" | "floating";
export type MotifDensity = "sparse" | "lyrical" | "flowing";

export interface SectionTickBounds {
  section: SectionSpec;
  startTick: number;
  endTick: number;
  barTicks: number;
  lengthTicks: number;
}

export function getAllSectionTickBounds(project: OmpProject): SectionTickBounds[] {
  const sorted = [...project.sections].sort((a, b) => a.startBar - b.startBar);
  let cursor = 0;
  return sorted.map((section) => {
    const beatsPerBar = section.timeSignature[0] * (4 / section.timeSignature[1]);
    const barTicks = Math.round(project.ppq * beatsPerBar);
    const lengthTicks = barTicks * section.barCount;
    const startTick = cursor;
    cursor += lengthTicks;
    return {
      section,
      startTick,
      endTick: startTick + lengthTicks,
      barTicks,
      lengthTicks,
    };
  });
}

export function getSectionTickBounds(
  project: OmpProject,
  sectionId: string,
): SectionTickBounds {
  const all = getAllSectionTickBounds(project);
  return all.find((b) => b.section.id === sectionId) ?? all[0]!;
}

/**
 * Maps 8 home-row keys (A S D F G H J K) to safe playable MIDI notes in the section's tonic & mode
 * so beginners can tap out initial motif ideas directly on a computer keyboard.
 */
export function getPlayableScaleKeyboard(
  section: SectionSpec,
  baseOctave = 4,
): Array<{ key: string; midi: number; pitchName: string; degreeLabel: string }> {
  const keys = ["A", "S", "D", "F", "G", "H", "J", "K"];
  const tonicMidi = Note.midi(`${section.keyTonic}${baseOctave}`) ?? 60;
  const intervals = MODE_INTERVALS[section.keyMode];
  const degreeNames =
    intervals.length === 5
      ? ["1", "2", "3", "5", "6"]
      : ["1", "2", "3", "4", "5", "6", "7"];

  return keys.map((key, idx) => {
    const octaveShift = Math.floor(idx / intervals.length) * 12;
    const degIdx = idx % intervals.length;
    const midi = tonicMidi + intervals[degIdx]! + octaveShift;
    return {
      key,
      midi,
      pitchName: Midi.midiToNoteName(midi, { sharps: true }) || `MIDI-${midi}`,
      degreeLabel: degreeNames[degIdx] ?? `${degIdx + 1}`,
    };
  });
}

function getSafeScaleMidisInRange(
  tonic: string,
  mode: MusicalMode,
  minMidi: number,
  maxMidi: number,
): number[] {
  const chromas = getModeScaleChromas(tonic, mode);
  const res: number[] = [];
  for (let m = minMidi; m <= maxMidi; m++) {
    if (chromas.has(m % 12)) res.push(m);
  }
  return res;
}

function snapToNearestMidi(target: number, candidates: number[]): number {
  let best = candidates[0] ?? target;
  let bestDist = Infinity;
  for (const c of candidates) {
    const d = Math.abs(c - target);
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best;
}

/**
 * Deterministic Motif Spark Generator:
 * Generates a musical 2-bar Motif (3-7 notes anchored on active chord tones & modal scale tones)
 * following the chosen melodic contour & density, then develops it cleanly across the section
 * via call-and-response / sequence so beginners never face a blank piano roll.
 */
export function generateMotifInSection(
  project: OmpProject,
  sectionId: string,
  options: {
    contour: MotifContour;
    density: MotifDensity;
    seed: number;
    velocity?: number;
  },
): OmpProject {
  const bounds = getSectionTickBounds(project, sectionId);
  const { section, startTick, endTick, barTicks } = bounds;
  const beat = project.ppq;
  const eighth = Math.round(beat / 2);
  const baseVel = options.velocity ?? 88;

  const scaleMidis = getSafeScaleMidisInRange(section.keyTonic, section.keyMode, 64, 83);
  if (scaleMidis.length === 0) return project;

  // Deterministic pseudo-random helper from seed
  let rng = Math.abs(Math.floor(options.seed * 9301 + 49297)) % 233280;
  const nextRand = () => {
    rng = (rng * 9301 + 49297) % 233280;
    return rng / 233280;
  };

  // Rhythmic templates in fractional bar offsets (works seamlessly on 4/4, 3/4, 6/8!)
  const rhythmVariants: Record<MotifDensity, Array<Array<{ frac: number; durFrac: number }>>> = {
    sparse: [
      [
        { frac: 0, durFrac: 0.5 },
        { frac: 0.5, durFrac: 0.5 },
      ],
      [
        { frac: 0, durFrac: 0.75 },
        { frac: 0.75, durFrac: 0.25 },
      ],
    ],
    lyrical: [
      [
        { frac: 0, durFrac: 0.375 },
        { frac: 0.375, durFrac: 0.125 },
        { frac: 0.5, durFrac: 0.5 },
      ],
      [
        { frac: 0, durFrac: 0.25 },
        { frac: 0.25, durFrac: 0.25 },
        { frac: 0.5, durFrac: 0.5 },
      ],
    ],
    flowing: [
      [
        { frac: 0, durFrac: 0.25 },
        { frac: 0.25, durFrac: 0.125 },
        { frac: 0.375, durFrac: 0.125 },
        { frac: 0.5, durFrac: 0.25 },
        { frac: 0.75, durFrac: 0.25 },
      ],
      [
        { frac: 0, durFrac: 0.125 },
        { frac: 0.125, durFrac: 0.125 },
        { frac: 0.25, durFrac: 0.25 },
        { frac: 0.5, durFrac: 0.375 },
        { frac: 0.875, durFrac: 0.125 },
      ],
    ],
  };

  const chosenVariantIdx = Math.floor(nextRand() * rhythmVariants[options.density].length);
  const barRhythm = rhythmVariants[options.density][chosenVariantIdx]!;

  // Build initial 2-bar motif contour indices inside scaleMidis
  const midIdx = Math.floor(scaleMidis.length * 0.45);
  const startOffset = Math.floor(nextRand() * 3) - 1;
  const contourStepOffsets: Record<MotifContour, number[]> = {
    ascending: [0, 1, 2, 3, 4, 3, 4, 5],
    arch: [0, 2, 3, 4, 3, 2, 1, 0],
    descending: [4, 3, 2, 1, 2, 1, 0, 0],
    floating: [2, 3, 2, 4, 3, 2, 3, 2],
  };
  const curve = contourStepOffsets[options.contour];

  const sectionChords = project.chords
    .filter((c) => c.startTick >= startTick && c.startTick < endTick)
    .sort((a, b) => a.startTick - b.startTick);

  const generated: NoteEvent[] = [];
  let motifStepCounter = 0;

  for (let b = 0; b < section.barCount; b++) {
    const barStart = startTick + b * barTicks;
    const activeChord = sectionChords.find(
      (c) => barStart >= c.startTick && barStart < c.startTick + c.durationTicks,
    );
    const chordChromas = new Set<number>();
    if (activeChord) {
      const [core] = activeChord.symbol.split("/");
      const parsed = Chord.get(core || activeChord.symbol);
      for (const n of parsed.notes) {
        const ch = Note.chroma(n);
        if (ch !== undefined) chordChromas.add(ch);
      }
    }
    const chordMidisInRange = scaleMidis.filter((m) => chordChromas.has(m % 12));
    // Every 2-bar phrase repeats the motif rhythm (bars 2-3 answer bars 0-1)
    const isPhraseEndingBar = b % 2 === 1;
    const slots = isPhraseEndingBar
      ? [
          barRhythm[0]!,
          { frac: 0.5, durFrac: 0.45 }, // breathing sustained note at end of 2-bar phrase
        ]
      : barRhythm;

    slots.forEach((slot, sIdx) => {
      const rawStep = Math.round((slot.frac * barTicks) / eighth) * eighth;
      const rawDur = Math.max(eighth, Math.round((slot.durFrac * barTicks) / eighth) * eighth);
      const safeDur = Math.min(rawDur, barTicks - rawStep);
      if (safeDur <= 0) return;

      const phraseLift = b >= 2 ? 1 : 0; // gentle lift in second phrase
      const curveVal = curve[motifStepCounter % curve.length]!;
      const scaleIdx = Math.max(
        0,
        Math.min(scaleMidis.length - 1, midIdx + startOffset + curveVal - 2 + phraseLift),
      );
      let midi = scaleMidis[scaleIdx]!;

      // Anchor downbeats & phrase endings on active chord tones so melody feels naturally glued to harmony
      if ((sIdx === 0 || isPhraseEndingBar) && chordMidisInRange.length > 0) {
        midi = snapToNearestMidi(midi, chordMidisInRange);
      }

      const vel = Math.max(
        36,
        Math.min(122, baseVel + (sIdx === 0 ? 6 : -4) + (b >= 2 ? 4 : 0)),
      );
      generated.push({
        id: `mt-${sectionId}-${b}-${sIdx}-${options.seed}`,
        midi,
        startTick: barStart + rawStep,
        durationTicks: safeDur,
        velocity: vel,
      });
      motifStepCounter += 1;
    });
  }

  return {
    ...project,
    layers: project.layers.map((layer) => {
      if (layer.role !== "melody") return layer;
      const kept = layer.notes.filter((n) => n.startTick < startTick || n.startTick >= endTick);
      return {
        ...layer,
        notes: [...kept, ...generated].sort((a, b) => a.startTick - b.startTick || a.midi - b.midi),
      };
    }),
  };
}

export type SectionDevelopmentAction =
  | "arpeggiate-harmony"
  | "lift-melody-octave"
  | "drop-melody-octave"
  | "strip-to-quiet"
  | "swell-dynamics";

/**
 * Soundtrack Arrangement Development helpers:
 * Transforms a section's existing notes to create narrative contrast (intro -> theme -> climax -> outro).
 */
export function developSectionArrangement(
  project: OmpProject,
  sectionId: string,
  action: SectionDevelopmentAction,
): OmpProject {
  const { startTick, endTick, barTicks } = getSectionTickBounds(project, sectionId);
  const eighth = Math.round(project.ppq / 2);

  if (action === "lift-melody-octave" || action === "drop-melody-octave") {
    const delta = action === "lift-melody-octave" ? 12 : -12;
    return {
      ...project,
      layers: project.layers.map((layer) => {
        if (layer.role !== "melody") return layer;
        return {
          ...layer,
          notes: layer.notes.map((n) => {
            if (n.startTick < startTick || n.startTick >= endTick) return n;
            const shifted = Math.max(48, Math.min(96, n.midi + delta));
            return {
              ...n,
              midi: shifted,
              velocity:
                delta > 0 ? Math.min(120, n.velocity + 10) : Math.max(48, n.velocity - 8),
            };
          }),
        };
      }),
    };
  }

  if (action === "strip-to-quiet") {
    return {
      ...project,
      layers: project.layers.map((layer) => {
        if (layer.role === "drums") {
          return {
            ...layer,
            notes: layer.notes.filter((n) => n.startTick < startTick || n.startTick >= endTick),
          };
        }
        return {
          ...layer,
          notes: layer.notes.map((n) =>
            n.startTick >= startTick && n.startTick < endTick
              ? { ...n, velocity: Math.max(42, Math.round(n.velocity * 0.72)) }
              : n,
          ),
        };
      }),
    };
  }

  if (action === "swell-dynamics") {
    const span = Math.max(1, endTick - startTick);
    return {
      ...project,
      layers: project.layers.map((layer) => ({
        ...layer,
        notes: layer.notes.map((n) => {
          if (n.startTick < startTick || n.startTick >= endTick) return n;
          const progress = (n.startTick - startTick) / span;
          const targetVel = Math.round(52 + progress * 64);
          return { ...n, velocity: Math.max(40, Math.min(120, targetVel)) };
        }),
      })),
    };
  }

  // arpeggiate-harmony: turn chord track in this section into flowing 8th-note Ostinato arpeggios
  const sectionChords = project.chords
    .filter((c) => c.startTick >= startTick && c.startTick < endTick)
    .sort((a, b) => a.startTick - b.startTick);
  if (sectionChords.length === 0) return project;

  const arpNotes: NoteEvent[] = [];
  sectionChords.forEach((ch, chIdx) => {
    const [core] = ch.symbol.split("/");
    const parsed = Chord.get(core || ch.symbol);
    const tones = (parsed.notes.length ? parsed.notes : ["C", "E", "G"]).slice(0, 4);
    const midis = tones.map((nName, idx) => Note.midi(`${nName}4`) ?? 60 + idx * 4);
    const pattern = [
      midis[0]!,
      midis[1] ?? midis[0]! + 4,
      midis[2] ?? midis[0]! + 7,
      midis[3] ?? midis[0]! + 12,
      midis[2] ?? midis[0]! + 7,
      midis[1] ?? midis[0]! + 4,
    ];
    const stepCount = Math.max(1, Math.floor(Math.min(ch.durationTicks, barTicks) / eighth));
    for (let st = 0; st < stepCount; st++) {
      arpNotes.push({
        id: `arp-${sectionId}-${chIdx}-${st}`,
        midi: pattern[st % pattern.length]!,
        startTick: ch.startTick + st * eighth,
        durationTicks: Math.round(eighth * 1.45),
        velocity: st % 4 === 0 ? 78 : 62,
      });
    }
  });

  return {
    ...project,
    layers: project.layers.map((layer) => {
      if (layer.role !== "harmony") return layer;
      const kept = layer.notes.filter((n) => n.startTick < startTick || n.startTick >= endTick);
      return {
        ...layer,
        notes: [...kept, ...arpNotes].sort((a, b) => a.startTick - b.startTick || a.midi - b.midi),
      };
    }),
  };
}

export function addProjectSection(
  project: OmpProject,
  params: {
    name: string;
    kind: SectionKind;
    barCount?: number;
    keyTonic?: string;
    keyMode?: MusicalMode;
    timeSignature?: [number, 2 | 4 | 8 | 16];
  },
): { project: OmpProject; newSectionId: string } {
  const allBounds = getAllSectionTickBounds(project);
  const last = allBounds[allBounds.length - 1]!;
  const newStartBar = last.section.startBar + last.section.barCount;
  const barCount = params.barCount ?? 4;
  const keyTonic = params.keyTonic ?? last.section.keyTonic;
  const keyMode = params.keyMode ?? last.section.keyMode;
  const timeSignature = params.timeSignature ?? last.section.timeSignature;
  const newSectionId = `sec-${Date.now().toString(36)}-${project.sections.length + 1}`;

  const newSec: SectionSpec = {
    id: newSectionId,
    name: params.name,
    kind: params.kind,
    startBar: newStartBar,
    barCount,
    keyTonic,
    keyMode,
    timeSignature,
  };

  const barTicks = Math.round(project.ppq * timeSignature[0] * (4 / timeSignature[1]));
  const defaultChordSym = isMajorFamilyMode(keyMode) ? `${keyTonic}maj7` : `${keyTonic}m7`;
  const newChords: ChordEvent[] = Array.from({ length: barCount }, (_, idx) => ({
    id: `ch-${newSectionId}-${idx + 1}`,
    symbol: defaultChordSym,
    startTick: last.endTick + idx * barTicks,
    durationTicks: barTicks,
    comment: `${params.name} 默认主和弦占位`,
  }));

  return {
    newSectionId,
    project: {
      ...project,
      sections: [...project.sections, newSec],
      chords: [...project.chords, ...newChords],
    },
  };
}

export function updateProjectSection(
  project: OmpProject,
  sectionId: string,
  patch: Partial<Pick<SectionSpec, "name" | "kind" | "keyTonic" | "keyMode" | "timeSignature">>,
): OmpProject {
  const oldBounds = getAllSectionTickBounds(project);
  const targetIdx = oldBounds.findIndex((b) => b.section.id === sectionId);
  if (targetIdx < 0) return project;

  const updatedSections = project.sections.map((s) =>
    s.id === sectionId ? { ...s, ...patch } : s,
  );
  const nextProjBase: OmpProject = { ...project, sections: updatedSections };
  const newBounds = getAllSectionTickBounds(nextProjBase);

  const oldTarget = oldBounds[targetIdx]!;
  const newTarget = newBounds[targetIdx]!;
  const deltaTicks = newTarget.lengthTicks - oldTarget.lengthTicks;

  if (deltaTicks === 0) {
    return nextProjBase;
  }

  // Re-time chords inside edited section & shift all subsequent chords/notes cleanly
  const updatedChords: ChordEvent[] = [];
  for (const ch of project.chords) {
    if (ch.startTick >= oldTarget.startTick && ch.startTick < oldTarget.endTick) {
      const barIdx = Math.min(
        newTarget.section.barCount - 1,
        Math.floor((ch.startTick - oldTarget.startTick) / Math.max(1, oldTarget.barTicks)),
      );
      updatedChords.push({
        ...ch,
        startTick: newTarget.startTick + barIdx * newTarget.barTicks,
        durationTicks: newTarget.barTicks,
      });
    } else if (ch.startTick >= oldTarget.endTick) {
      updatedChords.push({ ...ch, startTick: ch.startTick + deltaTicks });
    } else {
      updatedChords.push(ch);
    }
  }

  const updatedLayers = project.layers.map((layer) => ({
    ...layer,
    notes: layer.notes
      .filter((n) => !(n.startTick >= oldTarget.startTick && n.startTick < oldTarget.endTick && n.startTick - oldTarget.startTick >= newTarget.lengthTicks))
      .map((n) => (n.startTick >= oldTarget.endTick ? { ...n, startTick: n.startTick + deltaTicks } : n)),
  }));

  return {
    ...nextProjBase,
    chords: updatedChords.sort((a, b) => a.startTick - b.startTick),
    layers: updatedLayers,
  };
}

export function removeProjectSection(project: OmpProject, sectionId: string): OmpProject {
  if (project.sections.length <= 1) return project;
  const oldBounds = getAllSectionTickBounds(project);
  const target = oldBounds.find((b) => b.section.id === sectionId);
  if (!target) return project;

  const remaining = project.sections.filter((s) => s.id !== sectionId);
  let barCursor = 1;
  const renumbered = remaining.map((s) => {
    const next = { ...s, startBar: barCursor };
    barCursor += s.barCount;
    return next;
  });

  const shiftEvent = <T extends { startTick: number }>(list: T[]): T[] =>
    list
      .filter((e) => e.startTick < target.startTick || e.startTick >= target.endTick)
      .map((e) =>
        e.startTick >= target.endTick ? { ...e, startTick: e.startTick - target.lengthTicks } : e,
      );

  return {
    ...project,
    sections: renumbered,
    chords: shiftEvent(project.chords),
    layers: project.layers.map((l) => ({ ...l, notes: shiftEvent(l.notes) })),
  };
}

/**
 * Builds a self-contained 4-bar audition project for any Emotion/Motion Inspiration Card
 * so beginners can instantly listen to curated examples without altering their active song.
 */
export function buildMotionCardAuditionProject(
  cardId: string,
  exampleIndex = 0,
): OmpProject {
  const card = MOTION_INSPIRATION_CARDS.find((c) => c.id === cardId);
  if (!card) throw new Error(`Unknown motion card: ${cardId}`);
  const ex = card.examples[exampleIndex % card.examples.length]!;

  const skeleton: OmpProject = {
    $schema: OMP_SCHEMA_URL,
    ompVersion: "0.1.0",
    id: `audition-${card.id}-${exampleIndex}`,
    title: `${card.icon} ${card.title} (${ex.label})`,
    artist: "Open Music Workbench Audition",
    description: card.sceneSubtitle,
    genreTags: [card.workspaceMode],
    moodTags: [card.emotionLabel],
    bpm: 96,
    ppq: 960,
    sections: [
      {
        id: "sec-audition",
        name: card.title,
        kind: "Instrumental",
        startBar: 1,
        barCount: 4,
        keyTonic: "C",
        keyMode: "major",
        timeSignature: [4, 4],
      },
    ],
    chords: [],
    layers: [
      { id: "layer-drums", role: "drums", name: "Drums", midiChannel: 10, muted: false, notes: [] },
      { id: "layer-bass", role: "bass", name: "Bass", midiChannel: 2, muted: false, notes: [] },
      { id: "layer-harmony", role: "harmony", name: "Harmony", midiChannel: 3, muted: false, notes: [] },
      { id: "layer-melody", role: "melody", name: "Melody", midiChannel: 1, muted: false, notes: [] },
    ],
  };

  const withRecipe = applyRecipeToSection(skeleton, "sec-audition", card.recipeId, {
    applySceneMetadata: true,
  });
  return generateMotifInSection(withRecipe, "sec-audition", {
    contour: ex.contour,
    density: ex.density,
    seed: ex.seed,
    velocity: ex.velocity,
  });
}

/**
 * Applies a chosen Motion Inspiration Card's scene recipe + exact auditioned motif variation
 * directly into the user's target section in one click.
 */
export function applyMotionCardToSection(
  project: OmpProject,
  sectionId: string,
  cardId: string,
  exampleIndex = 0,
): OmpProject {
  const card = MOTION_INSPIRATION_CARDS.find((c) => c.id === cardId);
  if (!card) throw new Error(`Unknown motion card: ${cardId}`);
  const ex = card.examples[exampleIndex % card.examples.length]!;

  const withRecipe = applyRecipeToSection(project, sectionId, card.recipeId, {
    applySceneMetadata: true,
  });
  return generateMotifInSection(withRecipe, sectionId, {
    contour: ex.contour,
    density: ex.density,
    seed: ex.seed,
    velocity: ex.velocity,
  });
}

