import { generateOrchestralExpressionForLayer } from "./arrangement-craft.js";
import { getAllSectionTickBounds } from "./motif.js";
import { analyzeReferenceProject } from "./reference-analyzer.js";
import {
  LayerRoleSchema,
  OMP_SCHEMA_URL,
  OmpProjectSchema,
  SectionKindSchema,
  SectionSpecSchema,
  TrackLayerSchema,
  type LayerRole,
  type NoteEvent,
  type OmpProject,
  type SectionKind,
  type SectionSpec,
  type TrackLayer,
} from "./schema.js";

/** Tick positions are absolute project positions at 960 ticks per quarter note. */
export interface ReaperBridgeNote extends Omit<NoteEvent, "id"> {
  id?: string;
  /** One-based MIDI channel. */
  channel?: number;
}

export interface ReaperBridgeCc {
  tick: number;
  controller: number;
  value: number;
  channel?: number;
}

export interface ReaperBridgeTrackSnapshot {
  id?: string;
  name: string;
  role?: LayerRole;
  midiChannel?: number;
  channel?: number;
  muted?: boolean;
  solo?: boolean;
  gain?: number;
  volume?: number;
  pan?: number;
  notes: readonly ReaperBridgeNote[];
  ccEvents?: readonly ReaperBridgeCc[];
}

export interface ReaperBridgeMarkerSnapshot {
  id?: string | number;
  sectionId?: string;
  name: string;
  startTick?: number;
  tick?: number;
  endTick?: number;
  /** Used for snapshots with a constant tempo when tick positions are unavailable. */
  positionSec?: number;
  endSec?: number;
  kind?: SectionKind;
}

export interface ReaperBridgeProjectSnapshot {
  id?: string;
  title?: string;
  artist?: string;
  bpm?: number;
  timeSignature?: readonly [number, number];
  ppq?: 960;
  totalBars?: number;
  endTick?: number;
  tracks: readonly ReaperBridgeTrackSnapshot[];
  markers?: readonly ReaperBridgeMarkerSnapshot[];
}

export interface ReaperRppOptions {
  includeExpressionCc?: boolean;
}

export interface ReaperRppBundle {
  rppText: string;
  trackCount: number;
  noteCount: number;
  markerCount: number;
}

function quoteRpp(value: string): string {
  const line = value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/gu, " ");
  // RPP accepts three delimiters and does not escape them with a backslash.
  if (!line.includes('"')) return `"${line}"`;
  if (!line.includes("'")) return `'${line}'`;
  return `\`${line.replaceAll("`", "\u02cb")}\``;
}

function guid(projectHash: string, category: number, index = 0): string {
  const suffix = index.toString(16).toUpperCase().padStart(12, "0");
  return `{${projectHash}-000${category}-4000-8000-${suffix}}`;
}

function midiHex(value: number): string {
  return value.toString(16).padStart(2, "0");
}

interface RppMidiEvent {
  tick: number;
  order: number;
  status: number;
  data1: number;
  data2: number;
}

export function generateReaperRppFromProject(
  project: OmpProject,
  options?: ReaperRppOptions,
): ReaperRppBundle {
  let hash = 2166136261;
  for (const character of project.id) {
    hash = Math.imul(hash ^ character.codePointAt(0)!, 16777619);
  }
  const projectHash = (hash >>> 0).toString(16).toUpperCase().padStart(8, "0");
  const ranges = getAllSectionTickBounds(project);
  const [numerator, denominator] = ranges[0]!.section.timeSignature;
  const seconds = (ticks: number) => (ticks * 60 / (project.bpm * project.ppq)).toFixed(12);
  const lines = [
    '<REAPER_PROJECT 0.1 "7.0" 0',
    `  TEMPO ${project.bpm} ${numerator} ${denominator}`,
    "  TIMELOCKMODE 1",
  ];

  const meterChanges = ranges.filter(({ section }, index) => {
    const previous = ranges[index - 1]?.section.timeSignature;
    return previous?.[0] !== section.timeSignature[0] || previous?.[1] !== section.timeSignature[1];
  });
  if (meterChanges.length > 1) {
    lines.push("  <TEMPOENVEX", `    EGUID ${guid(projectHash, 1)}`, "    ACT 1 -1", "    DEFSHAPE 1 -1 -1");
    for (const { section, startTick } of meterChanges) {
      const [num, den] = section.timeSignature;
      lines.push(`    PT ${seconds(startTick)} ${project.bpm} 1 ${num + 65536 * den} 0 1 0`);
    }
    lines.push("  >");
  }

  for (const [index, { section, startTick, endTick }] of ranges.entries()) {
    lines.push(`  MARKER ${index * 2 + 1} ${seconds(startTick)} ${quoteRpp(`${section.name} [Start]`)} 0`);
    lines.push(`  MARKER ${index * 2 + 2} ${seconds(endTick)} ${quoteRpp(`${section.name} [End]`)} 0`);
  }

  let noteCount = 0;
  for (const [index, layer] of project.layers.entries()) {
    const name = quoteRpp(layer.name);
    const trackGuid = guid(projectHash, 2, index);
    lines.push(
      `  <TRACK ${trackGuid}`,
      `    NAME ${name}`,
      `    VOLPAN ${layer.gain ?? 1} ${layer.pan ?? 0} -1 -1 1`,
      `    MUTESOLO ${Number(layer.muted)} ${layer.solo ? 2 : 0} 0`,
      `    TRACKID ${trackGuid}`,
    );
    if (layer.notes.length > 0) {
      const channel = layer.midiChannel - 1;
      const events: RppMidiEvent[] = [];
      for (const note of layer.notes) {
        events.push(
          { tick: note.startTick, order: 2, status: 0x90 | channel, data1: note.midi, data2: note.velocity },
          { tick: note.startTick + note.durationTicks, order: 0, status: 0x80 | channel, data1: note.midi, data2: 0 },
        );
      }
      if (options?.includeExpressionCc) {
        for (const cc of generateOrchestralExpressionForLayer(layer, project.ppq).ccEvents) {
          events.push({ tick: cc.tick, order: 1, status: 0xb0 | channel, data1: cc.controller, data2: cc.value });
        }
      }
      events.sort((a, b) => a.tick - b.tick || a.order - b.order);
      const sourceEnd = Math.max(ranges.at(-1)!.endTick, events.at(-1)!.tick);
      lines.push(
        "    <ITEM",
        "      POSITION 0",
        `      LENGTH ${seconds(sourceEnd)}`,
        "      LOOP 0",
        `      IGUID ${guid(projectHash, 3, index)}`,
        `      NAME ${name}`,
        `      GUID ${guid(projectHash, 4, index)}`,
        "      <SOURCE MIDI",
        `        HASDATA 1 ${project.ppq} QN`,
      );
      let previousTick = 0;
      for (const { tick, status, data1, data2 } of events) {
        lines.push(`        E ${tick - previousTick} ${midiHex(status)} ${midiHex(data1)} ${midiHex(data2)}`);
        previousTick = tick;
      }
      lines.push(`        E ${sourceEnd - previousTick} b0 7b 00`, "      >", "    >");
      noteCount += layer.notes.length;
    }
    lines.push("  >");
  }
  lines.push(">", "");
  return { rppText: lines.join("\n"), trackCount: project.layers.length, noteCount, markerCount: ranges.length * 2 };
}

const ROLE_CHANNELS: Record<LayerRole, number> = { drums: 10, bass: 2, harmony: 3, melody: 1 };

function trackRole(track: ReaperBridgeTrackSnapshot, channel?: number): LayerRole {
  const parsed = LayerRoleSchema.safeParse(track.role);
  if (parsed.success) return parsed.data;
  if (channel === 10 || /drum|perc|鼓/i.test(track.name)) return "drums";
  if (/bass|贝斯|808|cello|contrabass/i.test(track.name)) return "bass";
  if (/melody|vocal|lead|主旋律|人声/i.test(track.name)) return "melody";
  return "harmony";
}

function sectionKind(name: string): SectionKind {
  if (/前奏/.test(name)) return "Intro";
  if (/预副歌|导歌/.test(name)) return "PreChorus";
  if (/副歌|高潮/.test(name)) return "Chorus";
  if (/桥段/.test(name)) return "Bridge";
  if (/间奏/.test(name)) return "Instrumental";
  if (/尾奏/.test(name)) return "Outro";
  const label = name.replace(/([a-z])[-_ ]+(?=[a-z])/gi, "$1");
  return SectionKindSchema.options.find((kind) => label.toLowerCase().startsWith(kind.toLowerCase())) ?? "Verse";
}

function uniqueId(ids: Set<string>, requested: string): string {
  let id = requested;
  for (let index = 2; ids.has(id); index += 1) id = `${requested}-${index}`;
  ids.add(id);
  return id;
}

function isUtilityFxBus(track: ReaperBridgeTrackSnapshot): boolean {
  return (track.role as string | undefined) === "fx-bus" && track.notes.length === 0;
}

function snapshotLayers(snapshot: ReaperBridgeProjectSnapshot, baseProject?: OmpProject): TrackLayer[] {
  const ids = new Set<string>();
  const noteIds = new Set<string>();
  const baseLayers = new Map(baseProject?.layers.map((layer) => [layer.id, layer]));
  const layers = snapshot.tracks.filter((track) => !isUtilityFxBus(track)).map((track, index): TrackLayer => {
    const id = uniqueId(ids, track.id?.trim() || `reaper-track-${index + 1}`);
    const base = baseLayers.get(id);
    const rawChannel = track.midiChannel ?? track.channel ?? track.notes.find((note) => note.channel !== undefined)?.channel;
    const channel = typeof rawChannel === "number" && Number.isInteger(rawChannel) && rawChannel >= 1 && rawChannel <= 16
      ? rawChannel : undefined;
    const role = trackRole(track, channel);
    const gain = track.gain ?? track.volume ?? base?.gain;
    const pan = track.pan ?? base?.pan;
    return {
      ...base,
      id,
      role,
      name: track.name.trim() ? track.name : `Track ${index + 1}`,
      midiChannel: channel ?? base?.midiChannel ?? ROLE_CHANNELS[role],
      muted: track.muted ?? base?.muted ?? false,
      solo: track.solo ?? base?.solo,
      gain: gain === undefined ? undefined : Math.max(0, Math.min(1.5, gain)),
      pan: pan === undefined ? undefined : Math.max(-1, Math.min(1, pan)),
      notes: track.notes.map((note, noteIndex) => ({
        ...note,
        id: uniqueId(noteIds, note.id?.trim() || `${id}-note-${noteIndex + 1}`),
      })),
    };
  });
  for (const role of LayerRoleSchema.options) {
    if (!layers.some((layer) => layer.role === role)) {
      layers.push({ id: uniqueId(ids, `layer-${role}`), role, name: role, midiChannel: ROLE_CHANNELS[role], muted: false, notes: [] });
    }
  }
  return layers;
}

function snapshotSections(
  snapshot: ReaperBridgeProjectSnapshot,
  timeSignature: SectionSpec["timeSignature"],
  bpm: number,
  layers: TrackLayer[],
  baseProject?: OmpProject,
): SectionSpec[] {
  const barTicks = 960 * timeSignature[0] * 4 / timeSignature[1];
  const markers = (snapshot.markers ?? []).flatMap((marker) => {
    const start = marker.startTick ?? marker.tick ?? (marker.positionSec === undefined ? undefined : marker.positionSec * bpm * 16);
    if (start === undefined || !Number.isFinite(start)) return [];
    const end = marker.endTick ?? (marker.endSec === undefined ? undefined : marker.endSec * bpm * 16);
    const suffix = marker.name.match(/\s*(?:\[(start|end)\]|\((start|end)\)|:\s*(start|end))\s*$/i);
    return [{
      marker,
      name: (suffix ? marker.name.slice(0, suffix.index) : marker.name).trim(),
      isEnd: suffix?.slice(1).some((value) => value?.toLowerCase() === "end") ?? false,
      startBar: Math.max(0, Math.round(start / barTicks)),
      endBar: end !== undefined && end > start && Number.isFinite(end) ? Math.round(end / barTicks) : undefined,
    }];
  });

  let endTick = Number.isFinite(snapshot.endTick) ? snapshot.endTick! : 0;
  for (const layer of layers) {
    for (const note of layer.notes) endTick = Math.max(endTick, note.startTick + note.durationTicks);
  }
  const reportedBars = Number.isFinite(snapshot.totalBars) ? Math.ceil(snapshot.totalBars!) : 0;
  let totalBars = Math.max(1, Math.ceil(endTick / barTicks), reportedBars);
  const boundaries = new Set([0]);
  const starts = new Map<number, (typeof markers)[number]>();
  for (const marker of markers) {
    const { startBar, endBar, isEnd } = marker;
    totalBars = Math.max(totalBars, startBar + Number(!isEnd), endBar ?? 0);
    boundaries.add(startBar);
    if (!isEnd) starts.set(startBar, marker);
    if (endBar !== undefined) boundaries.add(endBar);
  }
  if (markers.length === 0) {
    for (let bar = 4; bar < totalBars; bar += 4) boundaries.add(bar);
  }

  const ids = new Set<string>();
  const bars = [...boundaries].filter((bar) => bar < totalBars).sort((a, b) => a - b);
  const baseSections = baseProject?.sections ?? [];
  const alignedWithBase = baseSections.length === bars.length;
  return bars.map((bar, index) => {
    const start = starts.get(bar);
    const baseMatch = alignedWithBase ? baseSections[index] : undefined;
    const name = start?.name || baseMatch?.name || `Section ${index + 1}`;
    const preferredId = start?.marker.sectionId?.trim()
      || (baseMatch && (!start?.name || start.name === baseMatch.name) ? baseMatch.id : undefined)
      || (start?.marker.id === undefined ? `reaper-section-${index + 1}` : `reaper-section-${start.marker.id}`);
    return {
      id: uniqueId(ids, preferredId),
      name,
      kind: start?.marker.kind ?? (start?.name ? sectionKind(start.name) : baseMatch?.kind ?? sectionKind(name)),
      startBar: bar + 1,
      barCount: (bars[index + 1] ?? totalBars) - bar,
      // The reference analyzer treats an empty tonic as an absent key hint.
      keyTonic: "",
      keyMode: "major",
      timeSignature,
    };
  });
}

export function parseReaperBridgeStateToProject(
  snapshot: ReaperBridgeProjectSnapshot,
  baseProject?: OmpProject,
): OmpProject {
  const bpm = Math.min(300, Math.max(20, snapshot.bpm ?? baseProject?.bpm ?? 120));
  const [beats, denominator] = snapshot.timeSignature ?? baseProject?.sections[0]?.timeSignature ?? [4, 4];
  const timeSignature = denominator === 1 ? [beats * 2, 2] : [beats, denominator];
  const meter = SectionSpecSchema.shape.timeSignature.parse(timeSignature);
  const layers = TrackLayerSchema.array().parse(snapshotLayers(snapshot, baseProject));
  const sections = snapshotSections(snapshot, meter, bpm, layers, baseProject);
  const draft: OmpProject = {
    $schema: OMP_SCHEMA_URL,
    artist: "Open Music Creator",
    description: "",
    genreTags: [],
    moodTags: [],
    ...baseProject,
    ompVersion: "0.1.0",
    id: snapshot.id?.trim() || baseProject?.id || "reaper-project",
    title: snapshot.title?.trim() ? snapshot.title : baseProject?.title ?? "Reaper Project",
    bpm,
    ppq: 960,
    layers,
    sections,
    chords: [],
  };
  const analysis = analyzeReferenceProject(draft);
  const barTicks = draft.ppq * meter[0] * 4 / meter[1];
  return OmpProjectSchema.parse({
    ...draft,
    artist: snapshot.artist ?? draft.artist,
    sections: sections.map((section) => ({
      ...section,
      keyTonic: analysis.estimatedTonic,
      keyMode: analysis.estimatedMode,
    })),
    chords: analysis.chords.map(({ bar, symbol }) => ({
      id: `reaper-chord-${bar}`,
      symbol,
      startTick: (bar - 1) * barTicks,
      durationTicks: barTicks,
    })),
  });
}
