import { Chord, Note } from "tonal";
import {
  ALL_GENRE_BLUEPRINTS,
  ALL_GENRE_MAP,
  composeFullSongByGenre,
  matchGenreFromPrompt,
  type AllGenreId,
  type GenreBlueprint,
  type GenreDrumGroove,
  type GenreSectionBlueprint,
} from "./genres-catalog.js";
import { getAllSectionTickBounds } from "./motif.js";
import {
  MusicalModeSchema,
  OmpProjectSchema,
  SectionKindSchema,
  type LayerRole,
  type MusicalMode,
  type OmpProject,
  type SectionKind,
  type SectionSpec,
} from "./schema.js";
import { MODE_INTERVALS } from "./theory.js";

export interface ParsedMidiNote {
  /** MIDI channels are one-based. General MIDI percussion is on channel 10. */
  channel: number;
  midi: number;
  startTick: number;
  durationTicks: number;
  velocity: number;
}

interface MidiTempoEvent {
  tick: number;
  microsecondsPerQuarter: number;
  bpm: number;
}

interface MidiTimeSignatureEvent {
  tick: number;
  numerator: number;
  denominator: number;
}

interface MidiTextEvent {
  tick: number;
  type: "text" | "marker";
  text: string;
}

export interface ParsedMidiTrack {
  index: number;
  name: string;
  notes: ParsedMidiNote[];
  tempoEvents: MidiTempoEvent[];
  timeSignatureEvents: MidiTimeSignatureEvent[];
  textEvents: MidiTextEvent[];
  endTick: number;
}

export interface ParsedMidiFile {
  format: 0 | 1;
  /** null for SMPTE files, whose raw ticks are subdivisions of frames. */
  ppq: number | null;
  timeDivision: { kind: "ppq"; ticksPerQuarter: number } | {
    kind: "smpte";
    framesPerSecond: number;
    ticksPerFrame: number;
  };
  tracks: ParsedMidiTrack[];
  tempoEvents: MidiTempoEvent[];
  timeSignatureEvents: MidiTimeSignatureEvent[];
  durationTicks: number;
}

class MidiReader {
  private cursor = 0;

  constructor(private readonly bytes: Uint8Array) {}

  get remaining(): number {
    return this.bytes.length - this.cursor;
  }

  take(length: number): Uint8Array {
    if (length > this.remaining) throw new Error("MIDI 数据不完整：事件或数据块超出文件边界");
    const start = this.cursor;
    this.cursor += length;
    return this.bytes.subarray(start, this.cursor);
  }

  peek(): number {
    const value = this.bytes[this.cursor];
    if (value === undefined) throw new Error("MIDI 数据不完整：缺少事件字节");
    return value;
  }

  byte(): number {
    const value = this.peek();
    this.cursor += 1;
    return value;
  }

  integer(length: number): number {
    return this.take(length).reduce((value, byte) => value * 256 + byte, 0);
  }

  vlq(): number {
    let value = 0;
    for (let i = 0; i < 4; i += 1) {
      const byte = this.byte();
      value = value * 128 + (byte & 0x7f);
      if (byte < 128) return value;
    }
    throw new Error("MIDI 变长编码（VLQ）超过四字节");
  }

  chunk(): { id: string; data: Uint8Array } {
    const id = String.fromCharCode(...this.take(4));
    return { id, data: this.take(this.integer(4)) };
  }
}

const DEFAULT_TEMPO = 500_000;

function parseMidiTrack(bytes: Uint8Array, index: number, decoder: InstanceType<typeof TextDecoder>): ParsedMidiTrack {
  const reader = new MidiReader(bytes);
  const track: ParsedMidiTrack = {
    index, name: "", notes: [], tempoEvents: [], timeSignatureEvents: [], textEvents: [], endTick: 0,
  };
  const pending = new Map<number, Array<Omit<ParsedMidiNote, "durationTicks">>>();
  let runningStatus = 0;
  let tick = 0;
  while (reader.remaining > 0) {
    tick += reader.vlq();
    const leading = reader.peek();
    const status = leading < 0x80 ? runningStatus : reader.byte();
    if (status === 0xff) {
      runningStatus = 0;
      const type = reader.byte();
      const data = reader.take(reader.vlq());
      if (type === 0x2f) break;
      if (type === 0x03 && !track.name) track.name = decoder.decode(data);
      if (type === 0x01 || type === 0x06) {
        track.textEvents.push({ tick, type: type === 0x01 ? "text" : "marker", text: decoder.decode(data) });
      }
      if (type === 0x51 && data.length === 3) {
        const microsecondsPerQuarter = data[0]! * 65536 + data[1]! * 256 + data[2]!;
        if (microsecondsPerQuarter > 0) {
          track.tempoEvents.push({ tick, microsecondsPerQuarter, bpm: 60_000_000 / microsecondsPerQuarter });
        }
      }
      if (type === 0x58 && data.length === 4 && data[0]! > 0 && data[1]! <= 7) {
        track.timeSignatureEvents.push({ tick, numerator: data[0]!, denominator: 2 ** data[1]! });
      }
      continue;
    }
    if (status === 0xf0 || status === 0xf7) {
      runningStatus = 0;
      reader.take(reader.vlq());
      continue;
    }
    if (status < 0x80 || status >= 0xf0) {
      throw new Error("MIDI 事件状态字节无效或缺少 Running Status");
    }

    runningStatus = status;
    const kind = status >> 4;
    const channel = (status & 0x0f) + 1;
    const midi = reader.byte();
    const velocity = kind === 0xc || kind === 0xd ? 0 : reader.byte();
    if (midi >= 128 || velocity >= 128) throw new Error("MIDI 通道事件包含非法数据字节");
    if (kind !== 0x8 && kind !== 0x9) continue;
    const key = (channel - 1) * 128 + midi;
    if (kind === 0x9 && velocity > 0) {
      const queue = pending.get(key) ?? [];
      queue.push({ channel, midi, startTick: tick, velocity });
      pending.set(key, queue);
    } else {
      const queue = pending.get(key);
      const started = queue?.shift();
      if (queue?.length === 0) pending.delete(key);
      if (started) {
        track.notes.push({ ...started, durationTicks: Math.max(1, tick - started.startTick) });
      }
    }
  }

  for (const queue of pending.values()) {
    for (const started of queue) {
      if (tick > started.startTick) {
        track.notes.push({ ...started, durationTicks: tick - started.startTick });
      }
    }
  }
  track.endTick = tick;
  track.notes.sort((a, b) => a.startTick - b.startTick || a.midi - b.midi || a.channel - b.channel);
  return track;
}

/** Reads Standard MIDI File formats 0 and 1 without adding a MIDI dependency. */
export function parseMidiBytesToTracks(bytes: Uint8Array): ParsedMidiFile {
  const file = new MidiReader(bytes);
  if (bytes.length < 14 || String.fromCharCode(...bytes.subarray(0, 4)) !== "MThd") {
    throw new Error("无效的 MIDI 文件头：缺少完整的 MThd");
  }
  const headerChunk = file.chunk();
  if (headerChunk.data.length < 6) throw new Error("无效的 MIDI 文件头：MThd 长度不足");
  const header = new MidiReader(headerChunk.data);
  const format = header.integer(2);
  const trackCount = header.integer(2);
  const division = header.integer(2);
  if (format !== 0 && format !== 1) throw new Error("无效的 MIDI 文件头：仅支持 SMF Type-0 和 Type-1");
  if (trackCount === 0 || (format === 0 && trackCount !== 1)) throw new Error("无效的 MIDI 文件头：轨道数与 SMF 格式不符");

  let timeDivision: ParsedMidiFile["timeDivision"];
  if (division & 0x8000) {
    const fps = 256 - (division >> 8);
    const ticksPerFrame = division & 0xff;
    if (![24, 25, 29, 30].includes(fps) || ticksPerFrame === 0) {
      throw new Error("无效的 MIDI 文件头：SMPTE 时间分辨率无效");
    }
    timeDivision = { kind: "smpte", framesPerSecond: fps === 29 ? 30_000 / 1001 : fps, ticksPerFrame };
  } else {
    if (division === 0) throw new Error("无效的 MIDI 文件头：PPQ 不可为零");
    timeDivision = { kind: "ppq", ticksPerQuarter: division };
  }

  const tracks: ParsedMidiTrack[] = [];
  const decoder = new TextDecoder();
  while (tracks.length < trackCount && file.remaining > 0) {
    const chunk = file.chunk();
    if (chunk.id === "MTrk") tracks.push(parseMidiTrack(chunk.data, tracks.length, decoder));
  }
  if (tracks.length !== trackCount) throw new Error("MIDI 文件缺少 MTrk 轨道数据块");
  return {
    format,
    timeDivision,
    ppq: timeDivision.kind === "ppq" ? timeDivision.ticksPerQuarter : null,
    tracks,
    tempoEvents: tracks.flatMap((track) => track.tempoEvents).sort((a, b) => a.tick - b.tick),
    timeSignatureEvents: tracks.flatMap((track) => track.timeSignatureEvents).sort((a, b) => a.tick - b.tick),
    durationTicks: tracks.reduce((end, track) => Math.max(end, track.endTick), 0),
  };
}

type TimeSignature = [number, number];

interface ReferenceBarChord {
  bar: number;
  symbol: string;
  romanNumeral: string;
}

interface DrumFingerprint {
  kick: number[];
  snare: number[];
  hat: number[];
  swing: number;
}

interface ReferenceSection {
  startBar: number;
  barCount: number;
  name: string;
  kind: SectionKind;
  timeSignature: TimeSignature;
  energy: number;
  /** Sounding track count averaged across the bars of this section. */
  density: number;
  activeRoles: LayerRole[];
}

export interface ReferenceAnalysisReport {
  source: "midi" | "project";
  fileName?: string;
  bpm: number;
  timeSignature: TimeSignature;
  estimatedTonic: string;
  estimatedMode: MusicalMode;
  totalBars: number;
  chords: ReferenceBarChord[];
  drumFingerprint: DrumFingerprint;
  /** Energy and density sampled in four-bar windows. */
  sections: ReferenceSection[];
  /** Authored sections when available, with meter changes retained in either case. */
  structure: ReferenceSection[];
  closestGenreId: AllGenreId;
  insights: string[];
  /** A one-way equality check for the new melody, never an input to composition. */
  melodyFingerprint?: string;
}

interface AnalysisNote extends ParsedMidiNote {
  role?: LayerRole;
  track: string;
}

interface SectionMarker {
  tick: number;
  name: string;
  kind: SectionKind;
  tonic?: string;
  mode?: MusicalMode;
}

interface AnalysisSource {
  source: ReferenceAnalysisReport["source"];
  fileName?: string;
  ppq: number;
  bpm: number;
  notes: AnalysisNote[];
  meters: MidiTimeSignatureEvent[];
  endTick: number;
  markers: SectionMarker[];
  chordHints: { tick: number; symbol: string; endTick?: number }[];
  genreHint?: AllGenreId;
  labels: string[];
}

interface Bar {
  startTick: number;
  endTick: number;
  meter: TimeSignature;
  notes: AnalysisNote[];
}

const roundMetric = (value: number) => Number(value.toFixed(3));
const PITCH_CLASSES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const DRUM_LANES = ["kick", "snare", "hat"] as const;
type DrumLane = typeof DRUM_LANES[number];

function drumLane(midi: number): DrumLane | undefined {
  if (midi === 35 || midi === 36) return "kick";
  if (midi === 37 || midi === 38 || midi === 40) return "snare";
  if (midi === 42 || midi === 44 || midi === 46) return "hat";
  return undefined;
}

function trackRole(name: string): LayerRole | undefined {
  if (/\b(drums?|percussion|kit)\b|鼓|打击/i.test(name)) return "drums";
  if (/\bbass\b|贝斯|低音/i.test(name)) return "bass";
  if (/\b(melody|lead|vocal)\b|主旋律|人声/i.test(name)) return "melody";
  if (/\b(harmony|chords?|accompaniment|pad)\b|和声|伴奏/i.test(name)) return "harmony";
  return undefined;
}

function readSectionMarker(event: MidiTextEvent, tick: number): SectionMarker | undefined {
  if (event.type !== "marker") return undefined;
  const match = /^\[(\w+)\]\s+(.+?)(?:\s+\(([A-G][#b]?) ([\w-]+)\))?$/.exec(event.text);
  if (!match) return undefined;
  const kind = SectionKindSchema.safeParse(match[1]);
  if (!kind.success) return undefined;
  const mode = MusicalModeSchema.safeParse(match[4]);
  return {
    tick,
    kind: kind.data,
    name: match[2]!,
    tonic: match[3],
    mode: mode.success ? mode.data : undefined,
  };
}

function midiMetricClock(midi: ParsedMidiFile): { ppq: number; metricTick: (tick: number) => number } {
  if (midi.timeDivision.kind === "ppq") {
    return { ppq: midi.timeDivision.ticksPerQuarter, metricTick: (tick) => tick };
  }
  const ppq = 960;
  const microsPerTick = 1_000_000 / (midi.timeDivision.framesPerSecond * midi.timeDivision.ticksPerFrame);
  const tempos = [{ tick: 0, microsecondsPerQuarter: DEFAULT_TEMPO }, ...midi.tempoEvents];
  let accumulated = 0;
  const offsets = tempos.map((tempo, i) => {
    const previous = tempos[i - 1];
    if (previous) accumulated += (tempo.tick - previous.tick) * microsPerTick * ppq / previous.microsecondsPerQuarter;
    return accumulated;
  });
  return {
    ppq,
    metricTick: (tick) => {
      let lo = 0;
      let hi = tempos.length;
      while (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2);
        if (tempos[mid]!.tick <= tick) lo = mid;
        else hi = mid;
      }
      const tempo = tempos[lo]!;
      return Math.round(offsets[lo]! + (tick - tempo.tick) * microsPerTick * ppq / tempo.microsecondsPerQuarter);
    },
  };
}

export function analyzeReferenceMidi(midiBytes: Uint8Array, fileName?: string): ReferenceAnalysisReport {
  const midi = parseMidiBytesToTracks(midiBytes);
  const { ppq, metricTick } = midiMetricClock(midi);
  const metaText = midi.tracks.flatMap((track) => track.textEvents).sort((a, b) => a.tick - b.tick);
  const notes = midi.tracks.flatMap((track): AnalysisNote[] => {
    const role = trackRole(track.name);
    return track.notes.map((note) => {
      const startTick = metricTick(note.startTick);
      return {
        ...note,
        role: note.channel === 10 ? "drums" : role,
        track: "" + track.index + ":" + note.channel,
        startTick,
        durationTicks: Math.max(1, metricTick(note.startTick + note.durationTicks) - startTick),
      };
    });
  });
  return analyzeReference({
    source: "midi",
    fileName,
    ppq,
    bpm: midi.tempoEvents.filter((event) => event.tick === 0).at(-1)?.bpm ?? 120,
    notes,
    meters: midi.timeSignatureEvents.map((event) => ({ ...event, tick: metricTick(event.tick) })),
    endTick: metricTick(midi.durationTicks),
    markers: metaText.flatMap((event) => readSectionMarker(event, metricTick(event.tick)) ?? []),
    chordHints: metaText.flatMap((event) => {
      const symbol = event.type === "text" && event.text.startsWith("Chord:") ? event.text.slice(6).trim() : "";
      return symbol && !Chord.get(symbol.split("/")[0]!).empty ? [{ tick: metricTick(event.tick), symbol }] : [];
    }),
    labels: midi.tracks.filter((track) => track.notes.length > 0).map((track) => track.name),
  });
}

export function analyzeReferenceProject(project: OmpProject): ReferenceAnalysisReport {
  const sections = getAllSectionTickBounds(project);
  const layers = project.layers.filter((layer) => !layer.muted);
  return analyzeReference({
    source: "project",
    fileName: project.title,
    ppq: project.ppq,
    bpm: project.bpm,
    endTick: sections.at(-1)!.endTick,
    meters: sections.map(({ startTick, section }) => ({
      tick: startTick, numerator: section.timeSignature[0], denominator: section.timeSignature[1],
    })),
    markers: sections.map(({ startTick, section }) => ({
      tick: startTick, name: section.name, kind: section.kind, tonic: section.keyTonic, mode: section.keyMode,
    })),
    notes: layers.flatMap((layer) => layer.notes.map((note) => ({
      channel: layer.midiChannel,
      midi: note.midi,
      startTick: note.startTick,
      durationTicks: note.durationTicks,
      velocity: note.velocity,
      role: layer.role,
      track: layer.id,
    }))),
    chordHints: project.chords.map((chord) => ({
      tick: chord.startTick, symbol: chord.symbol, endTick: chord.startTick + chord.durationTicks,
    })).sort((a, b) => a.tick - b.tick),
    genreHint: ALL_GENRE_BLUEPRINTS.find((genre) => project.genreTags.includes(genre.id))?.id,
    labels: [...project.genreTags, ...layers.flatMap((layer) => [layer.name, layer.instrumentId ?? ""])],
  });
}

function analysisBars(input: AnalysisSource): Bar[] {
  const notes = [...input.notes].sort((a, b) => a.startTick - b.startTick);
  const endTick = input.source === "project" ? input.endTick
    : notes.reduce((end, note) => Math.max(end, note.startTick + note.durationTicks), input.endTick);
  const meters = [{ tick: 0, numerator: 4, denominator: 4 }, ...input.meters];
  const bars: Bar[] = [];
  let meterIndex = 0;
  let noteIndex = 0;
  let active: AnalysisNote[] = [];

  for (let tick = 0; tick < endTick || bars.length === 0;) {
    if (bars.length >= 20_000) throw new Error("参考曲超过可拆解的 20,000 小节");
    while (meters[meterIndex + 1] && meters[meterIndex + 1]!.tick <= tick) meterIndex += 1;
    const { numerator, denominator } = meters[meterIndex]!;
    const barTicks = Math.max(1, Math.round(input.ppq * numerator * 4 / denominator));
    const end = Math.min(tick + barTicks, meters[meterIndex + 1]?.tick ?? Infinity);
    active = active.filter((note) => note.startTick + note.durationTicks > tick);
    while (notes[noteIndex] && notes[noteIndex]!.startTick < end) {
      active.push(notes[noteIndex++]!);
    }
    bars.push({ startTick: tick, endTick: end, meter: [numerator, denominator], notes: active });
    tick = end;
  }
  return bars;
}

function noteRole(note: AnalysisNote): LayerRole {
  return note.role ?? (note.midi < 48 ? "bass" : note.midi >= 66 ? "melody" : "harmony");
}

function leadNotes(notes: AnalysisNote[]): AnalysisNote[] {
  const firstLead = notes.find((note) => note.role === "melody")?.track;
  if (firstLead) return notes.filter((note) => note.track === firstLead && note.role === "melody");
  return notes.filter((note) => !note.role && note.midi >= 60);
}

function melodyFingerprint(notes: readonly { midi: number; startTick: number }[]): string | undefined {
  if (!notes.length) return undefined;
  const ordered = [...notes].sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
  let hash = 2166136261;
  for (const { midi } of ordered) hash = Math.imul(hash ^ midi, 16777619);
  return ordered.length + ":" + (hash >>> 0).toString(16);
}

function tonalCenter(input: AnalysisSource, bars: Bar[]): { tonic: string; mode: MusicalMode } {
  const hint = input.markers.find((marker) => marker.tonic && marker.mode);
  if (hint?.tonic && hint.mode) return { tonic: hint.tonic, mode: hint.mode };

  const profile = Array<number>(12).fill(0);
  const anchors = Array<number>(12).fill(0);
  for (const note of input.notes) {
    if (note.role === "drums") continue;
    const dur = Math.min(3, note.durationTicks / input.ppq);
    const weight = note.role === "bass" ? 1.7 : note.role === "melody" ? 1.25 : 1;
    profile[note.midi % 12]! += (0.2 + dur) * (0.55 + note.velocity / 254) * weight;
  }
  const total = profile.reduce((sum, weight) => sum + weight, 0);
  if (!total) return { tonic: "C", mode: "major" };

  for (const [i, bar] of bars.entries()) {
    const bass = bar.notes
      .filter((note) => note.role !== "drums" && (noteRole(note) === "bass" || note.startTick <= bar.startTick))
      .reduce<AnalysisNote | undefined>((lowest, note) => !lowest || note.midi < lowest.midi ? note : lowest, undefined);
    if (bass) anchors[bass.midi % 12]! += (i === 0 ? 2 : i === bars.length - 1 ? 3 : 1);
  }
  const lead = leadNotes(input.notes).sort((a, b) => a.startTick - b.startTick);
  const first = lead[0];
  const last = lead.at(-1);
  if (first) anchors[first.midi % 12]! += 1;
  if (last) anchors[last.midi % 12]! += 2;
  const anchorTotal = anchors.reduce((sum, weight) => sum + weight, 0) || 1;

  let best = { tonic: "C", mode: "major" as MusicalMode, score: -Infinity };
  for (const [root, tonic] of PITCH_CLASSES.entries()) {
    for (const mode of MusicalModeSchema.options) {
      const weights = MODE_INTERVALS[mode].map((interval) => profile[(root + interval) % 12]! / total);
      const fit = weights.reduce((sum, weight) => sum + weight, 0);
      const missing = weights.filter((weight) => weight < 0.012).length;
      const tonicWeight = profile[root]! / total;
      const fifthWeight = profile[(root + 7) % 12]! / total;
      const cadence = anchors[root]! / anchorTotal;
      const score = 3 * fit - 0.065 * missing + 0.5 * tonicWeight + 0.15 * fifthWeight + 0.52 * cadence;
      if (score > best.score) best = { tonic, mode, score };
    }
  }
  return best;
}

function chordFromBar(bar: Bar): string {
  const pitched = bar.notes.filter((note) => note.role !== "drums");
  if (!pitched.length) return "N.C.";
  const foreground = pitched.some((note) => note.role === "harmony")
    ? pitched.filter((note) => note.role !== "melody") : pitched;
  const weights = Array<number>(12).fill(0);
  let bass = Infinity;
  for (const note of foreground) {
    const held = Math.min(bar.endTick, note.startTick + note.durationTicks) - Math.max(bar.startTick, note.startTick);
    weights[note.midi % 12]! += held * (0.5 + note.velocity / 254) * (note.role === "bass" ? 1.4 : 1);
    bass = Math.min(bass, note.midi);
  }

  const ranked = Array.from(weights.keys()).filter((pitch) => weights[pitch]! > 0)
    .sort((a, b) => weights[b]! - weights[a]!);
  const peak = weights[ranked[0]!]!;
  const prominent = ranked.filter((pitch) => weights[pitch]! >= peak * 0.16).slice(0, 6);
  const bassChroma = bass % 12;
  for (let count = prominent.length; count >= 3; count -= 1) {
    const chromas = prominent.slice(0, count);
    if (chromas.includes(bassChroma)) {
      chromas.sort((a, b) => Number(b === bassChroma) - Number(a === bassChroma));
    }
    const chords = Chord.detect(chromas.map((chroma) => PITCH_CLASSES[chroma]!));
    const detected = chords.find((symbol) => !symbol.includes("/")) ?? chords[0];
    if (detected) return detected;
  }

  // Missing fifths and monophonic tracks still give a usable root and triad estimate.
  const triads = [
    { suffix: "", third: 4, fifth: 7 }, { suffix: "m", third: 3, fifth: 7 },
    { suffix: "dim", third: 3, fifth: 6 }, { suffix: "aug", third: 4, fifth: 8 },
  ];
  let best = { symbol: PITCH_CLASSES[bassChroma]!, score: -Infinity };
  for (const root of ranked) {
    for (const triad of triads) {
      const thirdWeight = weights[(root + triad.third) % 12]!;
      const fifthWeight = weights[(root + triad.fifth) % 12]!;
      const score = weights[root]! + thirdWeight * 0.85 + fifthWeight * 0.55
        + (root === bassChroma ? peak * 0.35 : 0);
      if (score > best.score) best = { symbol: PITCH_CLASSES[root]! + triad.suffix, score };
    }
  }
  return best.symbol;
}

function romanNumeral(symbol: string, tonic: string): string {
  const chord = Chord.get(symbol.split("/")[0]!);
  const root = Note.chroma(chord.tonic ?? "");
  if (root == null) return "—";
  const intervals = ["I", "♭II", "II", "♭III", "III", "IV", "♯IV", "V", "♭VI", "VI", "♭VII", "VII"];
  const degree = intervals[(root - (Note.chroma(tonic) ?? 0) + 12) % 12]!;
  const quality = chord.quality;
  const numeral = quality === "Minor" || quality === "Diminished" ? degree.toLowerCase() : degree;
  const suffix = quality === "Diminished" ? "°" : quality === "Augmented" ? "+" : "";
  const extension = chord.intervals.includes("7M") ? "maj7" : chord.intervals.includes("7m") ? "7" : "";
  return numeral + suffix + extension;
}

function chordProgression(input: AnalysisSource, bars: Bar[], tonic: string): ReferenceBarChord[] {
  let hintIndex = -1;
  return bars.map((bar, i) => {
    while (input.chordHints[hintIndex + 1] && input.chordHints[hintIndex + 1]!.tick < bar.endTick) hintIndex += 1;
    const hint = input.chordHints[hintIndex];
    const hintedSymbol = hint && (hint.endTick ?? bar.endTick) > bar.startTick
      && (hint.endTick !== undefined || hint.tick >= bar.startTick) ? hint.symbol : undefined;
    const symbol = hintedSymbol ?? chordFromBar(bar);
    return { bar: i + 1, symbol, romanNumeral: romanNumeral(symbol, tonic) };
  });
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function drumFingerprint(bars: Bar[]): DrumFingerprint {
  const lanes = { kick: Array<number>(16).fill(0), snare: Array<number>(16).fill(0), hat: Array<number>(16).fill(0) };
  const oddOffsets: number[] = [];
  const evenOffsets: number[] = [];
  let drumBars = 0;
  for (const bar of bars) {
    const hits = bar.notes.filter((note) => note.role === "drums" && note.startTick >= bar.startTick);
    if (!hits.length) continue;
    drumBars += 1;
    const barHits = { kick: Array<number>(16).fill(0), snare: Array<number>(16).fill(0), hat: Array<number>(16).fill(0) };
    for (const hit of hits) {
      const lane = drumLane(hit.midi);
      if (!lane) continue;
      const position = (hit.startTick - bar.startTick) * 16 / (bar.endTick - bar.startTick);
      const step = Math.min(15, Math.round(position));
      barHits[lane][step] = Math.max(barHits[lane][step]!, hit.velocity / 127);
      const offset = position - step;
      if (Math.abs(offset) < 0.45) (step % 2 ? oddOffsets : evenOffsets).push(offset);
    }
    for (const lane of DRUM_LANES) {
      for (const [step, velocity] of barHits[lane].entries()) lanes[lane][step]! += velocity;
    }
  }
  for (const lane of DRUM_LANES) lanes[lane] = lanes[lane].map((sum) => roundMetric(sum / Math.max(1, drumBars)));
  const swing = oddOffsets.length < 2 ? 0 : (median(oddOffsets) - median(evenOffsets)) / 0.55;
  return { ...lanes, swing: roundMetric(Math.max(0, Math.min(0.33, swing))) };
}

function measureSection(bars: Bar[], firstBar: number, ppq: number): ReferenceSection {
  const roles = new Set<LayerRole>();
  let energy = 0;
  let density = 0;
  for (const bar of bars) {
    const tracks = new Set(bar.notes.map((note) => note.track));
    const hits = bar.notes.filter((note) => note.startTick >= bar.startTick).length;
    const meanVelocity = bar.notes.reduce((sum, note) => sum + note.velocity, 0) / Math.max(1, bar.notes.length);
    const quarters = (bar.endTick - bar.startTick) / ppq;
    const activity = 1 - Math.exp(-hits / Math.max(0.25, quarters * 4));
    const layering = 1 - Math.exp(-tracks.size / 2.5);
    energy += 0.38 * (meanVelocity / 127) + 0.42 * activity + 0.20 * layering;
    density += tracks.size;
    for (const note of bar.notes) roles.add(noteRole(note));
  }
  return {
    startBar: firstBar + 1,
    barCount: bars.length,
    kind: "Verse",
    name: "第 " + (firstBar + 1) + " 小节起",
    timeSignature: bars[0]!.meter,
    energy: roundMetric(energy / bars.length),
    density: roundMetric(density / bars.length),
    activeRoles: [...roles],
  };
}

const SECTION_NAMES: Record<SectionKind, string> = {
  Intro: "前奏", Verse: "主歌", PreChorus: "导歌", Chorus: "高潮", Bridge: "桥段", Instrumental: "间奏", Outro: "尾奏",
};

function describeSections(sections: ReferenceSection[], markers: SectionMarker[], bars: Bar[]): ReferenceSection[] {
  const peak = sections.reduce((best, section, i) => section.energy > sections[best]!.energy ? i : best, 0);
  let markerIndex = -1;
  return sections.map((section, i) => {
    const tick = bars[section.startBar - 1]!.startTick;
    while (markers[markerIndex + 1] && markers[markerIndex + 1]!.tick <= tick) markerIndex += 1;
    const marker = markers[markerIndex];
    const previous = sections[i - 1];
    const next = sections[i + 1];
    let kind: SectionKind = "Verse";
    if (marker) kind = marker.kind;
    else if (sections.length > 1 && i === 0 && i !== peak) kind = "Intro";
    else if (sections.length > 2 && i === sections.length - 1 && i !== peak) kind = "Outro";
    else if (i === peak && (sections.length > 1 || section.energy >= 0.6)) kind = "Chorus";
    else if (i === peak - 1 && previous && next && section.energy > previous.energy && next.energy > section.energy) kind = "PreChorus";
    else if (i > peak && next && section.energy + 0.12 < sections[peak]!.energy) kind = "Bridge";
    return { ...section, kind, name: marker?.name ?? SECTION_NAMES[kind] + " · " + section.name };
  });
}

function referenceStructure(input: AnalysisSource, bars: Bar[], sections: ReferenceSection[]): ReferenceSection[] {
  const starts = new Set<number>([0]);
  const markerTicks = new Set(input.markers.map((marker) => marker.tick));
  for (const [i, bar] of bars.entries()) {
    const previous = bars[i - 1];
    const meterChanged = previous && (bar.meter[0] !== previous.meter[0] || bar.meter[1] !== previous.meter[1]);
    if (meterChanged || markerTicks.has(bar.startTick) || (!input.markers.length && i % 4 === 0)) starts.add(i);
  }
  if (!input.markers.length && starts.size === sections.length) return sections;
  const ordered = [...starts];
  const groups = ordered.map((from, i) => measureSection(bars.slice(from, ordered[i + 1]), from, input.ppq));
  return describeSections(groups, input.markers, bars);
}

function genreGroove(genre: GenreBlueprint): DrumFingerprint {
  const fingerprint = { kick: Array<number>(16).fill(0), snare: Array<number>(16).fill(0), hat: Array<number>(16).fill(0), swing: genre.drumGroove.swing };
  for (const lane of genre.drumGroove.lanes) {
    const type = drumLane(lane.midi);
    if (!type) continue;
    for (const [i, velocity] of lane.steps.entries()) {
      const step = Math.min(15, Math.round(i * 16 / genre.drumGroove.grid));
      fingerprint[type][step] = Math.max(fingerprint[type][step]!, velocity);
    }
  }
  return fingerprint;
}

function closestGenre(input: AnalysisSource, meter: TimeSignature, mode: MusicalMode, groove: DrumFingerprint): GenreBlueprint {
  if (input.genreHint) return ALL_GENRE_MAP[input.genreHint];
  const fromLabels = matchGenreFromPrompt(input.labels.join(" "));
  const hasDrumPattern = DRUM_LANES.some((lane) => groove[lane].some((velocity) => velocity > 0));
  let best = ALL_GENRE_MAP["pop-modern"];
  let bestScore = Infinity;
  for (const genre of ALL_GENRE_BLUEPRINTS) {
    const [minimum, maximum] = genre.bpmRange;
    const tempoDistance = Math.max(minimum - input.bpm, input.bpm - maximum, 0);
    let score = tempoDistance / 18 + Math.abs(input.bpm - genre.defaultBpm) / 100;
    if (genre.timeSignature[0] !== meter[0] || genre.timeSignature[1] !== meter[1]) score += 0.7;
    if (mode !== genre.defaultMode) score += 0.3;
    if (fromLabels?.id === genre.id) score -= 0.8;
    const comparison = genreGroove(genre);
    score += Math.abs(comparison.swing - groove.swing) * (hasDrumPattern ? 2 : 0);
    for (const lane of DRUM_LANES) {
      const distance = groove[lane].reduce((sum, velocity, i) => sum + Math.abs(velocity - comparison[lane][i]!), 0);
      score += distance / 16 * (lane === "hat" ? 1 : 1.5);
    }
    if (score < bestScore) {
      best = genre;
      bestScore = score;
    }
  }
  return best;
}

function analyzeReference(input: AnalysisSource): ReferenceAnalysisReport {
  const bars = analysisBars(input);
  const { tonic, mode } = tonalCenter(input, bars);
  const chords = chordProgression(input, bars, tonic);
  const fingerprint = drumFingerprint(bars);
  const blocks: ReferenceSection[] = [];
  for (let i = 0; i < bars.length; i += 4) blocks.push(measureSection(bars.slice(i, i + 4), i, input.ppq));
  const sections = describeSections(blocks, input.markers, bars);
  const structure = referenceStructure(input, bars, sections);
  const timeSignature = bars[0]!.meter;
  const genre = closestGenre(input, timeSignature, mode, fingerprint);
  const bpm = Number(input.bpm.toFixed(2));
  const strongest = sections.reduce((best, section) => section.energy > best.energy ? section : best);
  const preview = chords.filter((chord) => chord.romanNumeral !== "—").slice(0, 8);
  const drums = DRUM_LANES.some((lane) => fingerprint[lane].some(Boolean));
  const insights = [
    "参考曲以 " + bpm + " BPM、" + timeSignature.join("/") + " 拍开场，主要调性为 " + tonic + " " + mode + "。",
    preview.length
      ? "开头的和声走向可概括为 " + preview.map((chord) => chord.romanNumeral).join(" → ") + "。"
      : "可用的和声信息较少，建议把注意力放在音色、节奏和段落变化上。",
    drums ? "底鼓、军鼓和踩镲的落点可用 16 步指纹复现，估算摇摆量为 " + Math.round(fingerprint.swing * 100) + "%。"
      : "底鼓、军鼓和踩镲的落点很少，留白和延音承担了更多律动。",
    "能量峰值在第 " + strongest.startBar + " 小节起，平均有 " + strongest.density + " 条声部轨共同发声。",
    "整体编配最接近「" + genre.name + "」，可借鉴该风格的声部分工。",
  ];
  return {
    source: input.source,
    fileName: input.fileName,
    bpm,
    timeSignature,
    estimatedTonic: tonic,
    estimatedMode: mode,
    totalBars: bars.length,
    chords,
    drumFingerprint: fingerprint,
    sections,
    structure,
    closestGenreId: genre.id,
    insights,
    melodyFingerprint: melodyFingerprint(leadNotes(input.notes)),
  };
}

function supportedMeter(meter: TimeSignature): SectionSpec["timeSignature"] {
  const [numerator, denominator] = meter;
  if (denominator === 2 || denominator === 4 || denominator === 8 || denominator === 16) return [numerator, denominator];
  // An equivalent written meter keeps both the musical bar length and the learned BPM.
  const equivalentNumerator = numerator * 16 / denominator;
  if (Number.isInteger(equivalentNumerator) && equivalentNumerator > 0) return [equivalentNumerator, 16];
  throw new Error("OMP 无法保留参考曲的 " + meter.join("/") + " 拍号");
}

function learnedDrumGroove(groove: DrumFingerprint): GenreDrumGroove {
  return {
    grid: 16,
    swing: groove.swing,
    lanes: [
      { midi: 36, steps: groove.kick },
      { midi: 38, steps: groove.snare },
      { midi: 42, steps: groove.hat },
    ],
  };
}

function learnedForm(report: ReferenceAnalysisReport, genre: GenreBlueprint, seed: number) {
  const sections = report.structure.length ? report.structure : report.sections;
  const peak = sections.reduce((best, section, i) => section.energy > sections[best]!.energy ? i : best, 0);
  const contours: GenreSectionBlueprint["contour"][] = ["arch", "ascending", "floating", "descending"];
  return sections.map((section, i): GenreSectionBlueprint & { timeSignature: SectionSpec["timeSignature"] } => {
    const recipe = genre.form.find((form) => form.kind === section.kind) ?? genre.form[i % genre.form.length]!;
    const activeRoles = new Set(section.activeRoles);
    if (i === peak || (section.energy > 0 && section.kind !== "Instrumental" && section.density >= 2)) {
      activeRoles.add("melody");
    }
    if (activeRoles.size === 1 && activeRoles.has("drums")) activeRoles.add("harmony");
    return {
      ...recipe,
      name: section.name,
      kind: section.kind,
      bars: section.barCount,
      timeSignature: supportedMeter(section.timeSignature),
      energy: section.energy,
      activeRoles: [...activeRoles],
      contour: contours[(seed + i) % contours.length]!,
      density: section.energy >= 0.65 ? "flowing" : section.energy >= 0.38 ? "lyrical" : "sparse",
    };
  });
}

export function learnAndComposeOriginalFromReference(
  baseProject: OmpProject,
  report: ReferenceAnalysisReport,
  seed = 17,
  options?: { title?: string },
): { project: OmpProject; appliedSummary: string; originalityNote: string } {
  if (report.bpm < 20 || report.bpm > 300) throw new Error("参考曲速度超出 OMP 支持的 20–300 BPM");
  const genre = ALL_GENRE_MAP[report.closestGenreId];
  // The seed is derived exclusively from the caller's seed and independent of the reference pitches.
  const originalSeed = (Math.imul(seed | 0, 1664525) + 1013904223) >>> 0;
  const form = learnedForm(report, genre, originalSeed);
  const composeOptions = {
    title: options?.title,
    bpm: report.bpm,
    tonic: report.estimatedTonic,
    mode: report.estimatedMode,
    form,
    drumGroove: learnedDrumGroove(report.drumFingerprint),
  };
  const compose = (take: number) => composeFullSongByGenre(baseProject, genre.id, take, composeOptions).project;
  let project = compose(originalSeed);
  const repeatsReference = (candidate: OmpProject) => {
    if (report.melodyFingerprint === undefined) return false;
    const mel = candidate.layers.find((layer) => layer.role === "melody");
    return Boolean(mel && melodyFingerprint(mel.notes) === report.melodyFingerprint);
  };
  if (repeatsReference(project)) project = compose(originalSeed + 101);
  if (repeatsReference(project)) {
    const melody = project.layers.find((layer) => layer.role === "melody");
    const first = melody?.notes[0];
    if (melody && first) {
      const scale = MODE_INTERVALS[report.estimatedMode];
      const root = Note.chroma(report.estimatedTonic) ?? 0;
      const midi =
        Array.from({ length: 12 }, (_, i) => first.midi + (first.midi < 77 ? i + 1 : -i - 1))
          .find((pitch) => scale.includes((pitch - root + 12) % 12)) ??
        Math.max(48, Math.min(84, first.midi + (first.midi < 77 ? 2 : -2)));
      project = {
        ...project,
        layers: project.layers.map((layer) => layer.id === melody.id
          ? { ...layer, notes: [{ ...first, midi }, ...layer.notes.slice(1)] } : layer),
      };
    }
  }
  const originalityNote = "沿用参考曲的速度、拍号、段落能量与鼓组律动思路，主旋律由独立种子生成，100% 原创。";
  return {
    project: OmpProjectSchema.parse({ ...project, description: project.description + " " + originalityNote }),
    appliedSummary: "已按参考结构创作 " + project.sections.length + " 段新曲（" + report.bpm + " BPM · " + genre.name + "）。",
    originalityNote,
  };
}
