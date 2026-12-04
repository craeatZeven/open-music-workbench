import { generateOrchestralExpressionForLayer } from "./arrangement-craft.js";
import type { OmpProject } from "./schema.js";

export interface MidiNoteUuidMapEntry {
  noteId: string;
  layerRole: string;
  midiChannel: number;
  midi: number;
  startTick: number;
  durationTicks: number;
  lyric?: string;
}

export type DrumMapTarget = "gm-standard" | "salamander-drumkit" | "drumgizmo-crocell";

export interface MidiExportOptions {
  drumMapTarget?: DrumMapTarget;
  /** When true, injects orchestral CC1 (Modulation) & CC11 (Expression) phrase breathing curves */
  includeExpressionCc?: boolean;
}

const DRUM_MAP_OFFSETS: Record<DrumMapTarget, Record<number, number>> = {
  "gm-standard": {},
  // Salamander Drumkit maps alternative snare rim / ride / crash articulations on specific keys
  "salamander-drumkit": {
    36: 36, // Kick
    38: 40, // Electric/Acoustic Snare center articulation
    42: 42, // Closed HH
    46: 46, // Open HH
    49: 49, // Crash 1
    51: 51, // Ride 1
  },
  // DrumGizmo CrocellKit standard General/Crocell MIDI mapping adjustments
  "drumgizmo-crocell": {
    36: 35, // Primary Kick B0
    38: 38, // Snare center D1
    42: 42, // HiHat closed F#1
    46: 46, // HiHat open A#1
    49: 49, // Crash left C#2
    51: 51, // Ride D#2
  },
};

export function remapDrumMidiNote(midi: number, target: DrumMapTarget = "gm-standard"): number {
  const map = DRUM_MAP_OFFSETS[target];
  return map[midi] ?? midi;
}

export interface MidiExportBundle {
  midiBytes: Uint8Array;
  noteUuidMap: MidiNoteUuidMapEntry[];
}

function encodeVlq(value: number): number[] {
  let v = Math.max(0, Math.floor(value));
  const bytes = [v & 0x7f];
  while ((v >>= 7) > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
  }
  return bytes;
}

function uint16BE(v: number): number[] {
  return [(v >> 8) & 0xff, v & 0xff];
}

function uint32BE(v: number): number[] {
  return [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
}

interface RawMidiEvent {
  tick: number;
  order: number;
  data: number[];
}

function buildTrackChunk(events: RawMidiEvent[]): Uint8Array {
  const sorted = [...events].sort((a, b) => a.tick - b.tick || a.order - b.order);
  const body: number[] = [];
  let lastTick = 0;
  for (const ev of sorted) {
    const delta = Math.max(0, ev.tick - lastTick);
    lastTick = ev.tick;
    body.push(...encodeVlq(delta), ...ev.data);
  }
  // End of Track Meta Event (FF 2F 00)
  body.push(0x00, 0xff, 0x2f, 0x00);

  const header = [0x4d, 0x54, 0x72, 0x6b, ...uint32BE(body.length)];
  return Uint8Array.from([...header, ...body]);
}

function textMetaEvent(metaType: number, text: string): number[] {
  const utf8 = Array.from(new TextEncoder().encode(text));
  return [0xff, metaType, ...encodeVlq(utf8.length), ...utf8];
}

/**
 * Exports an OmpProject into a standard Type-1 MIDI file (PPQ 960)
 * containing Section Markers, Time Signatures, Tempo, Layer names, Lyric Meta Events (FF 05),
 * and a companion Note UUID mapping list for deterministic handoff tracking.
 */
export function exportProjectToMidi(
  project: OmpProject,
  options?: MidiExportOptions,
): MidiExportBundle {
  const ppq = project.ppq;
  const drumTarget = options?.drumMapTarget ?? "gm-standard";
  const mpqn = Math.round(60_000_000 / project.bpm);

  // Track 0: Conductor Track (Tempo + Section Time Signatures + Section & Chord Markers)
  const conductorEvents: RawMidiEvent[] = [
    {
      tick: 0,
      order: 0,
      data: textMetaEvent(0x03, `${project.title} - Conductor`),
    },
    {
      tick: 0,
      order: 1,
      data: [0xff, 0x51, 0x03, (mpqn >> 16) & 0xff, (mpqn >> 8) & 0xff, mpqn & 0xff],
    },
  ];

  let sectionTickCursor = 0;
  const sortedSections = [...project.sections].sort((a, b) => a.startBar - b.startBar);
  for (const sec of sortedSections) {
    const [num, den] = sec.timeSignature;
    const denPower = Math.round(Math.log2(den));
    conductorEvents.push({
      tick: sectionTickCursor,
      order: 2,
      data: [0xff, 0x58, 0x04, num, denPower, 24, 8],
    });
    conductorEvents.push({
      tick: sectionTickCursor,
      order: 3,
      data: textMetaEvent(0x06, `[${sec.kind}] ${sec.name} (${sec.keyTonic} ${sec.keyMode})`),
    });
    const beatsPerBar = num * (4 / den);
    sectionTickCursor += Math.round(ppq * beatsPerBar) * sec.barCount;
  }

  for (const ch of project.chords) {
    conductorEvents.push({
      tick: ch.startTick,
      order: 4,
      data: textMetaEvent(0x01, `Chord:${ch.symbol}`),
    });
  }

  const tracks: Uint8Array[] = [buildTrackChunk(conductorEvents)];
  const noteUuidMap: MidiNoteUuidMapEntry[] = [];

  for (const layer of project.layers) {
    const channelIdx = Math.min(15, Math.max(0, layer.midiChannel - 1));
    const trackEvents: RawMidiEvent[] = [
      {
        tick: 0,
        order: 0,
        data: textMetaEvent(0x03, `${layer.role.toUpperCase()} - ${layer.name}`),
      },
    ];

    for (const note of layer.notes) {
      const mappedMidi =
        layer.role === "drums" ? remapDrumMidiNote(note.midi, drumTarget) : note.midi;
      if (note.lyric) {
        // Lyric Meta Event (FF 05) per P2-4
        trackEvents.push({
          tick: note.startTick,
          order: 1,
          data: textMetaEvent(0x05, note.lyric),
        });
      }
      // Note On
      trackEvents.push({
        tick: note.startTick,
        order: 2,
        data: [0x90 | channelIdx, mappedMidi & 0x7f, note.velocity & 0x7f],
      });
      // Note Off (order 0 at end tick so back-to-back repeated notes retrigger cleanly)
      trackEvents.push({
        tick: note.startTick + note.durationTicks,
        order: 0,
        data: [0x80 | channelIdx, mappedMidi & 0x7f, 0x00],
      });

      noteUuidMap.push({
        noteId: note.id,
        layerRole: layer.role,
        midiChannel: layer.midiChannel,
        midi: mappedMidi,
        startTick: note.startTick,
        durationTicks: note.durationTicks,
        lyric: note.lyric,
      });
    }

    if (options?.includeExpressionCc && layer.role !== "drums" && layer.notes.length > 0) {
      const expr = generateOrchestralExpressionForLayer(layer, ppq);
      for (const cc of expr.ccEvents) {
        trackEvents.push({
          tick: cc.tick,
          order: 1,
          data: [0xb0 | channelIdx, cc.controller & 0x7f, cc.value & 0x7f],
        });
      }
    }

    tracks.push(buildTrackChunk(trackEvents));
  }

  const headerChunk = Uint8Array.from([
    0x4d, 0x54, 0x68, 0x64, // "MThd"
    ...uint32BE(6),
    ...uint16BE(1), // Format 1 (multi-track synchronous)
    ...uint16BE(tracks.length),
    ...uint16BE(ppq),
  ]);

  const totalBytes = headerChunk.length + tracks.reduce((sum, t) => sum + t.length, 0);
  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  merged.set(headerChunk, offset);
  offset += headerChunk.length;
  for (const t of tracks) {
    merged.set(t, offset);
    offset += t.length;
  }

  return {
    midiBytes: merged,
    noteUuidMap,
  };
}
