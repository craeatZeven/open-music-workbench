import { Note } from "tonal";
import { getAllSectionTickBounds } from "./motif.js";
import type { MusicalMode, NoteEvent, OmpProject, SectionSpec } from "./schema.js";

export interface MusicXmlExportOptions {
  layerId?: string;
}

export interface MusicXmlExportBundle {
  musicXml: string;
  noteCount: number;
  lyricCount: number;
  measureCount: number;
  layerId: string;
}

const XML_ENTITIES: Record<string, string> = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;", "\r": "&#13;",
};

function escapeXml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu, "\ufffd")
    .replace(/[&<>"'\r]/g, (character) => XML_ENTITIES[character]!);
}

const LETTER_FIFTHS: Record<string, number> = { C: 0, D: 2, E: 4, F: -1, G: 1, A: 3, B: 5 };
const MODE_SIGNATURES: Record<MusicalMode, { offset: number; mode?: string }> = {
  major: { offset: 0, mode: "major" },
  minor: { offset: -3, mode: "minor" },
  dorian: { offset: -2, mode: "dorian" },
  lydian: { offset: 1, mode: "lydian" },
  phrygian: { offset: -4, mode: "phrygian" },
  mixolydian: { offset: -1, mode: "mixolydian" },
  "pentatonic-major": { offset: 0, mode: "major" },
  "pentatonic-minor": { offset: -3, mode: "minor" },
  "harmonic-minor": { offset: -3, mode: "minor" },
  "phrygian-dominant": { offset: -4 },
  "miyako-bushi": { offset: -4 },
};

function keySignature(section: SectionSpec): { fifths: number; mode?: string } {
  const tonic = Note.get(section.keyTonic.replaceAll("♭", "b").replaceAll("♯", "#"));
  const { offset, mode } = MODE_SIGNATURES[section.keyMode];
  if (tonic.empty) return { fifths: 0, mode };
  const rawFifths = LETTER_FIFTHS[tonic.letter]! + 7 * tonic.alt + offset;
  let fifths = rawFifths % 12;
  if (fifths > 7) fifths -= 12;
  if (fifths < -7) fifths += 12;
  return { fifths, mode };
}

const SHARP_PITCHES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLAT_PITCHES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

function pitchXml(midi: number, fifths: number): string {
  const pitch = (fifths < 0 ? FLAT_PITCHES : SHARP_PITCHES)[midi % 12]!;
  const alter = pitch[1] === "#" ? 1 : pitch[1] === "b" ? -1 : 0;
  // MIDI notes 0–11 sound below MusicXML's written octave range.
  const octave = Math.max(0, Math.floor(midi / 12) - 1);
  return `<pitch><step>${pitch[0]}</step>${alter ? `<alter>${alter}</alter>` : ""}<octave>${octave}</octave></pitch>`;
}

const NOTE_TYPES = ["breve", "whole", "half", "quarter", "eighth", "16th", "32nd", "64th", "128th", "256th"];

function durationType(duration: number, divisions: number): string {
  for (const [index, type] of NOTE_TYPES.entries()) {
    const ticks = divisions * 8 / 2 ** index;
    if (duration === ticks) return `<type>${type}</type>`;
    if (duration === ticks * 1.5) return `<type>${type}</type><dot/>`;
    if (duration === ticks * 1.75) return `<type>${type}</type><dot/><dot/>`;
  }
  return "";
}

interface NoteSegment {
  note: NoteEvent;
  firstSection: SectionSpec;
  start: number;
  end: number;
}

interface Measure {
  section: SectionSpec;
  start: number;
  end: number;
  voices: Map<number, NoteSegment[]>;
}

function buildMeasures(project: OmpProject, notes: NoteEvent[]): Measure[] {
  const ranges = getAllSectionTickBounds(project);
  const last = ranges.at(-1)!;
  const end = notes.reduce((latest, note) => Math.max(latest, note.startTick + note.durationTicks), last.endTick);
  const measures: Measure[] = [];
  for (const range of ranges) {
    const limit = range === last ? end : range.endTick;
    for (let start = range.startTick; start < limit; start += range.barTicks) {
      measures.push({ section: range.section, start, end: start + range.barTicks, voices: new Map() });
    }
  }

  let firstMeasure = 0;
  const voiceEnds: number[] = [];
  for (const note of [...notes].sort((a, b) => a.startTick - b.startTick || a.midi - b.midi)) {
    const noteEnd = note.startTick + note.durationTicks;
    const available = voiceEnds.findIndex((endTick) => endTick <= note.startTick);
    const voice = available < 0 ? voiceEnds.length : available;
    voiceEnds[voice] = noteEnd;
    while (measures[firstMeasure]!.end <= note.startTick) firstMeasure += 1;
    const firstSection = measures[firstMeasure]!.section;
    for (let index = firstMeasure; index < measures.length; index += 1) {
      const measure = measures[index]!;
      if (measure.start >= noteEnd) break;
      const segments = measure.voices.get(voice) ?? [];
      segments.push({ note, firstSection, start: Math.max(note.startTick, measure.start), end: Math.min(noteEnd, measure.end) });
      measure.voices.set(voice, segments);
    }
  }
  return measures;
}

function restXml(duration: number, voice: number, divisions: number, wholeMeasure = false): string {
  const rest = wholeMeasure ? '<rest measure="yes"/>' : "<rest/>";
  const type = wholeMeasure ? "" : durationType(duration, divisions);
  return `      <note>${rest}<duration>${duration}</duration><voice>${voice}</voice>${type}</note>`;
}

function segmentXml(segment: NoteSegment, voice: number, divisions: number, fifths: number): string[] {
  const { note, start, end } = segment;
  const ties: string[] = [];
  if (start > note.startTick) ties.push("stop");
  if (end < note.startTick + note.durationTicks) ties.push("start");
  const tie = ties.map((type) => `<tie type="${type}"/>`).join("");
  const tied = ties.map((type) => `<tied type="${type}"/>`).join("");
  const notations = tied ? `<notations>${tied}</notations>` : "";
  const duration = end - start;
  let lyric = "";
  if (start === note.startTick && note.lyric) {
    const content = note.lyric === "-"
      ? "<extend/>"
      : `<syllabic>single</syllabic><text>${escapeXml(note.lyric)}</text>`;
    lyric = `<lyric number="1">${content}</lyric>`;
  }
  const xml = `      <note>${pitchXml(note.midi, fifths)}<duration>${duration}</duration>${tie}`
    + `<voice>${voice}</voice>${durationType(duration, divisions)}${notations}${lyric}</note>`;
  if (note.midi >= 12) return [xml];
  const shift = (type: "up" | "stop") => `      <direction><direction-type><octave-shift type="${type}" size="8"/></direction-type><voice>${voice}</voice></direction>`;
  return [shift("up"), xml, shift("stop")];
}

export function exportProjectToMusicXml(project: OmpProject, options?: MusicXmlExportOptions): MusicXmlExportBundle {
  const layer = options?.layerId === undefined
    ? project.layers.find((candidate) => candidate.role === "melody")
    : project.layers.find((candidate) => candidate.id === options.layerId);
  if (!layer) throw new Error(options?.layerId === undefined ? "Project has no melody layer" : `Unknown layer: ${options.layerId}`);

  const measures = buildMeasures(project, layer.notes);
  const keys = new Map(project.sections.map((section) => [section, keySignature(section)]));
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<score-partwise version="4.0">',
    `  <work><work-title>${escapeXml(project.title)}</work-title></work>`,
    `  <identification><creator type="composer">${escapeXml(project.artist)}</creator></identification>`,
    `  <part-list><score-part id="P1"><part-name>${escapeXml(layer.name)}</part-name></score-part></part-list>`,
    '  <part id="P1">',
  ];
  let previousSection: SectionSpec | undefined;
  for (const [index, measure] of measures.entries()) {
    lines.push(`    <measure number="${index + 1}">`);
    if (measure.section !== previousSection) {
      const { fifths, mode } = keys.get(measure.section)!;
      const [beats, beatType] = measure.section.timeSignature;
      const divisions = index === 0 ? `<divisions>${project.ppq}</divisions>` : "";
      const clef = index === 0 ? "<clef><sign>G</sign><line>2</line></clef>" : "";
      lines.push(`      <attributes>${divisions}<key><fifths>${fifths}</fifths>${mode ? `<mode>${mode}</mode>` : ""}</key>`
        + `<time><beats>${beats}</beats><beat-type>${beatType}</beat-type></time>${clef}</attributes>`);
      previousSection = measure.section;
    }
    if (index === 0) {
      lines.push("      <direction><direction-type><metronome><beat-unit>quarter</beat-unit>"
        + `<per-minute>${project.bpm}</per-minute></metronome></direction-type><sound tempo="${project.bpm}"/></direction>`);
    }

    const length = measure.end - measure.start;
    const voices = [...measure.voices.entries()].sort(([a], [b]) => a - b);
    if (voices.length === 0) lines.push(restXml(length, 1, project.ppq, true));
    for (const [indexInMeasure, [voice, segments]] of voices.entries()) {
      if (indexInMeasure > 0) lines.push(`      <backup><duration>${length}</duration></backup>`);
      let cursor = measure.start;
      for (const segment of segments) {
        if (segment.start > cursor) lines.push(restXml(segment.start - cursor, voice + 1, project.ppq));
        lines.push(...segmentXml(segment, voice + 1, project.ppq, keys.get(segment.firstSection)!.fifths));
        cursor = segment.end;
      }
      if (cursor < measure.end) lines.push(restXml(measure.end - cursor, voice + 1, project.ppq));
    }
    lines.push("    </measure>");
  }
  lines.push("  </part>", "</score-partwise>", "");
  return {
    musicXml: lines.join("\n"),
    noteCount: layer.notes.length,
    lyricCount: layer.notes.filter((note) => Boolean(note.lyric)).length,
    measureCount: measures.length,
    layerId: layer.id,
  };
}
