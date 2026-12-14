import {
  analyzeProjectTheory, applyMelodicInversion, applyMelodicSequence, applyParallelModalInterchange,
  applyRhythmicScaling, applySecondaryDominant, auditArrangementQuality, auditLowIntervalLimits,
  buildAntecedentConsequentPhrase, enforceLowIntervalLimit, getAllSectionTickBounds,
  getChordPreviewMidiNotes, reharmonizeSectionForMelody, type LayerRole, type NoteEvent, type OmpProject,
} from "@omp/core";
import type { z } from "zod";
import type { schemas } from "./tool-schemas.js";

export const accompaniment: LayerRole[] = ["bass", "harmony"];

export function musicSummary(project: OmpProject) {
  return { id: project.id, title: project.title, bpm: project.bpm, sections: project.sections,
    chords: project.chords, trackCount: project.layers.length,
    noteCount: project.layers.reduce((total, layer) => total + layer.notes.length, 0),
    lyricCount: project.layers.reduce((total, layer) => total + layer.notes.filter((note) => note.lyric).length, 0) };
}

export function audit(project: OmpProject) {
  const theory = analyzeProjectTheory(project);
  return { theory: theory.summaryStats, melodyAvoidNotes: theory.melodyNotes.filter((note) => note.chordRole === "avoid-note").length,
    accompanimentAvoidNotes: [...theory.pitchedLayerNotes.bass, ...theory.pitchedLayerNotes.harmony]
      .filter((note) => note.chordRole === "avoid-note").length,
    lowIntervals: auditLowIntervalLimits(project), arrangement: auditArrangementQuality(project) };
}

export function melodySignature(project: OmpProject) {
  return JSON.stringify(project.layers.filter(({ role }) => role === "melody").map(({ id, notes }) => ({
    id, notes: notes.map(({ startTick, durationTicks, midi, velocity, lyric }) =>
      [startTick, durationTicks, midi, velocity, lyric ?? ""].join(":")).sort(),
  })).sort((a, b) => a.id.localeCompare(b.id)));
}

export function applyTechnique(project: OmpProject, p: z.infer<typeof schemas.daw_apply_technique>) {
  const bounds = getAllSectionTickBounds(project);
  const target = p.sectionId ? bounds.find(({ section }) => section.id === p.sectionId) : bounds[0];
  if (!target) throw new Error("Section not found");
  const { section, startTick, endTick } = target;
  const inside = (event: { startTick: number }) => event.startTick >= startTick && event.startTick < endTick;
  const key = { keyTonic: section.keyTonic, keyMode: section.keyMode };
  if (p.technique === "secondaryDominant" || p.technique === "modalInterchange") {
    const chords = project.chords.filter(inside);
    const result = p.technique === "secondaryDominant"
      ? applySecondaryDominant(chords, { ...key, targetDegree: p.targetDegree })
      : applyParallelModalInterchange(chords, { ...key, flavor: p.flavor });
    if (!result.applied) return { project, ids: [], warnings: result.warnings };
    const updated = result.chords.filter((chord) => !chords.some((old) =>
      old.startTick === chord.startTick && old.durationTicks === chord.durationTicks && old.symbol === chord.symbol));
    const ids: string[] = [];
    const layers = project.layers.map((layer) => {
      if (!accompaniment.includes(layer.role)) return layer;
      ids.push(layer.id);
      const notes = layer.notes.flatMap((note) => {
        const chord = updated.find((candidate) => note.startTick >= candidate.startTick &&
          note.startTick < candidate.startTick + candidate.durationTicks);
        if (chord) return [];
        const next = updated.find((candidate) => candidate.startTick > note.startTick &&
          candidate.startTick < note.startTick + note.durationTicks);
        return [next ? { ...note, durationTicks: next.startTick - note.startTick } : note];
      });
      for (const chord of updated) {
        const pitches = getChordPreviewMidiNotes(chord.symbol);
        const voicing = layer.role === "bass" ? [pitches[0]!] : enforceLowIntervalLimit(pitches.map((pitch) => pitch < 48 ? pitch + 12 : pitch));
        for (const [i, midi] of voicing.entries()) {
          notes.push({ id: layer.id + "-" + chord.id + "-" + i, midi, startTick: chord.startTick,
            durationTicks: chord.durationTicks, velocity: 80 });
        }
      }
      return { ...layer, notes: notes.sort((a, b) => a.startTick - b.startTick || a.midi - b.midi) };
    });
    return { project: { ...project, layers, chords: [...project.chords.filter((chord) => !inside(chord)),
      ...result.chords].sort((a, b) => a.startTick - b.startTick) }, ids, warnings: result.warnings,
      replaceRange: { startTick, endTick } };
  }

  const layer = p.layerId ? project.layers.find(({ id, role }) => id === p.layerId && role === "melody")
    : project.layers.find(({ role, notes }) => role === "melody" && notes.some(inside));
  if (!layer) throw new Error("No melody track with notes in the selected section");
  const notes = layer.notes.filter(inside);
  if (!notes.length) throw new Error("No melody notes in the selected section");
  const idPrefix = layer.id + "-" + section.id + "-" + p.technique;
  let result: { notes: NoteEvent[]; warnings: string[] };
  switch (p.technique) {
    case "sequence":
      result = applyMelodicSequence(notes, { ...key, idPrefix, stepOffset: p.stepOffset ?? 2,
        repetitions: p.repetitions ?? 2, timeOffsetTicks: Math.max(1, Math.floor((endTick - startTick) / 2)),
        includeOriginal: false });
      break;
    case "inversion":
      result = applyMelodicInversion(notes, { ...key, idPrefix, axisMidi: p.axisMidi });
      break;
    case "rhythmTransform":
      result = applyRhythmicScaling(notes, p.factor ?? 0.5, { idPrefix, anchorTick: startTick, maxEndTick: endTick });
      break;
    case "antecedentConsequent": {
      const half = Math.floor((endTick - startTick) / 2);
      const antecedent = notes.filter((note) => note.startTick < startTick + half);
      const phrase = buildAntecedentConsequentPhrase(antecedent, { ...key, idPrefix, phraseLengthTicks: half });
      result = { notes: phrase.combined, warnings: phrase.warnings };
      break;
    }
  }
  const bounded = result.notes.filter((note) => inside(note)).map((note) =>
    ({ ...note, durationTicks: Math.min(note.durationTicks, endTick - note.startTick) }));
  if (!bounded.length) throw new Error("Technique produced no notes within the section");
  const layers = project.layers.map((track) => track.id === layer.id
    ? { ...track, notes: [...track.notes.filter((note) => !inside(note)), ...bounded].sort((a, b) => a.startTick - b.startTick) }
    : track);
  return { project: { ...project, layers }, ids: [layer.id], warnings: result.warnings,
    replaceRange: { startTick, endTick } };
}

export function repairArrangement(original: OmpProject): OmpProject {
  let project = original;
  for (const section of original.sections) {
    const result = reharmonizeSectionForMelody(project, section.id, "bright-pop");
    if (result.avoidAfter < result.avoidBefore) project = result.project;
  }
  const theory = analyzeProjectTheory(project);
  const avoids = new Set([...theory.pitchedLayerNotes.harmony, ...theory.pitchedLayerNotes.bass]
    .filter((note) => note.chordRole === "avoid-note").map(({ noteId }) => noteId));
  const withoutAvoids = { ...project, layers: project.layers.map((layer) => accompaniment.includes(layer.role)
    ? { ...layer, notes: layer.notes.filter((note) => !avoids.has(note.id)) } : layer) };
  const violations = auditLowIntervalLimits(withoutAvoids);
  return {
    ...withoutAvoids,
    layers: withoutAvoids.layers.map((layer) => {
      if (!accompaniment.includes(layer.role)) return layer;
      const ticks = new Set(violations.filter(({ layerId }) => layerId === layer.id).map(({ startTick }) => startTick));
      if (!ticks.size) return layer;
      const groups = new Map<number, NoteEvent[]>();
      for (const note of layer.notes) {
        if (!ticks.has(note.startTick)) continue;
        const group = groups.get(note.startTick) ?? [];
        group.push(note);
        groups.set(note.startTick, group);
      }
      const notes = layer.notes.filter((note) => !ticks.has(note.startTick));
      for (const group of groups.values()) {
        group.sort((a, b) => a.midi - b.midi);
        const pitches = enforceLowIntervalLimit(group.map(({ midi }) => midi));
        for (const [i, midi] of pitches.entries()) notes.push({ ...group[i]!, midi });
      }
      return { ...layer, notes: notes.sort((a, b) => a.startTick - b.startTick || a.midi - b.midi) };
    }),
  };
}
