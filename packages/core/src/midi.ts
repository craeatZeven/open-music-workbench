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
export function exportProjectToMidi(project: OmpProject): MidiExportBundle {
  const ppq = project.ppq;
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
        data: [0x90 | channelIdx, note.midi & 0x7f, note.velocity & 0x7f],
      });
      // Note Off (order 0 at end tick so back-to-back repeated notes retrigger cleanly)
      trackEvents.push({
        tick: note.startTick + note.durationTicks,
        order: 0,
        data: [0x80 | channelIdx, note.midi & 0x7f, 0x00],
      });

      noteUuidMap.push({
        noteId: note.id,
        layerRole: layer.role,
        midiChannel: layer.midiChannel,
        midi: note.midi,
        startTick: note.startTick,
        durationTicks: note.durationTicks,
        lyric: note.lyric,
      });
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
