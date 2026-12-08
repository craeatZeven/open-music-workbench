import {
  AudioTrackClipSchema,
  OmpProjectSchema,
  type AudioTrackClip,
  type LayerRole,
  type OmpProject,
  type TrackLayer,
  type TrackSoundPalette,
} from "./schema.js";

export interface ExtraTrackPreset {
  id: string;
  icon: string;
  name: string;
  role: LayerRole;
  instrumentPalette: TrackSoundPalette;
  color: string;
  defaultPan: number;
  defaultGain: number;
}

export const EXTRA_TRACK_PRESETS: ExtraTrackPreset[] = [
  {
    id: "counter-melody-flute",
    icon: "🪈",
    name: "副旋律 · 东方竹笛",
    role: "melody",
    instrumentPalette: "eastern-pluck",
    color: "#2dd4bf",
    defaultPan: 0.18,
    defaultGain: 0.9,
  },
  {
    id: "warm-strings-pad",
    icon: "🎻",
    name: "暖弦铺底 · 弦乐组",
    role: "harmony",
    instrumentPalette: "warm-strings",
    color: "#60a5fa",
    defaultPan: -0.22,
    defaultGain: 0.85,
  },
  {
    id: "scifi-shimmer-pad",
    icon: "🌌",
    name: "空灵氛围 · 星空铺底",
    role: "harmony",
    instrumentPalette: "scifi-ambient",
    color: "#818cf8",
    defaultPan: 0.22,
    defaultGain: 0.8,
  },
  {
    id: "piano-counter",
    icon: "🎹",
    name: "柔和钢琴 · 对位加花",
    role: "melody",
    instrumentPalette: "felt-piano",
    color: "#34d399",
    defaultPan: -0.15,
    defaultGain: 0.92,
  },
  {
    id: "sub-bass-layer",
    icon: "🎸",
    name: "深沉低音 · 合成贝斯",
    role: "bass",
    instrumentPalette: "scifi-ambient",
    color: "#c084fc",
    defaultPan: 0,
    defaultGain: 0.88,
  },
  {
    id: "extra-percussion",
    icon: "🥁",
    name: "额外打击 · 节奏点缀",
    role: "drums",
    instrumentPalette: "retro-chiptune",
    color: "#fbbf24",
    defaultPan: 0.12,
    defaultGain: 0.85,
  },
];

function pickNextMidiChannel(existingLayers: TrackLayer[], role: LayerRole): number {
  if (role === "drums") return 10;
  const used = new Set(existingLayers.map((l) => l.midiChannel));
  for (let ch = 1; ch <= 16; ch++) {
    if (ch === 10) continue;
    if (!used.has(ch)) return ch;
  }
  return ((existingLayers.length % 15) + 1 === 10 ? 11 : (existingLayers.length % 15) + 1);
}

/**
 * Adds a new independent MIDI instrument track layer to the project.
 */
export function addMidiTrackLayer(
  project: OmpProject,
  options?: {
    name?: string;
    role?: LayerRole;
    instrumentPalette?: TrackSoundPalette;
    color?: string;
    gain?: number;
    pan?: number;
  },
): { project: OmpProject; newLayerId: string } {
  const role: LayerRole = options?.role ?? "melody";
  const idx = project.layers.length + 1;
  const newLayerId = `layer-${role}-${idx}-${Date.now().toString(36).slice(-4)}`;
  const layer: TrackLayer = {
    id: newLayerId,
    role,
    name: options?.name?.trim() || `新音轨 ${idx}`,
    midiChannel: pickNextMidiChannel(project.layers, role),
    muted: false,
    notes: [],
    instrumentPalette: options?.instrumentPalette,
    gain: options?.gain ?? 1.0,
    pan: options?.pan ?? 0,
    solo: false,
    color: options?.color,
  };

  return {
    project: OmpProjectSchema.parse({
      ...project,
      layers: [...project.layers, layer],
    }),
    newLayerId,
  };
}

/**
 * Duplicates an existing MIDI track layer (with fresh unique note IDs).
 */
export function duplicateMidiTrackLayer(
  project: OmpProject,
  layerId: string,
): { project: OmpProject; newLayerId: string } {
  const source = project.layers.find((l) => l.id === layerId) ?? project.layers[0]!;
  const suffix = Date.now().toString(36).slice(-4);
  const newLayerId = `${source.id}-copy-${suffix}`;
  const clone: TrackLayer = {
    ...source,
    id: newLayerId,
    name: `${source.name} (副本)`,
    midiChannel: pickNextMidiChannel(project.layers, source.role),
    solo: false,
    notes: source.notes.map((n, i) => ({ ...n, id: `${n.id}-c${suffix}-${i}` })),
  };
  return {
    project: OmpProjectSchema.parse({
      ...project,
      layers: [...project.layers, clone],
    }),
    newLayerId,
  };
}

/**
 * Removes a MIDI track layer by ID (always keeps at least 1 track).
 */
export function removeMidiTrackLayer(project: OmpProject, layerId: string): OmpProject {
  if (project.layers.length <= 1) return project;
  const nextLayers = project.layers.filter((l) => l.id !== layerId);
  if (nextLayers.length === 0) return project;
  return OmpProjectSchema.parse({
    ...project,
    layers: nextLayers,
  });
}

/**
 * Updates per-track metadata or mixer settings (`name`, `instrumentPalette`, `gain`, `pan`, `muted`, `solo`).
 */
export function updateMidiTrackLayer(
  project: OmpProject,
  layerId: string,
  patch: Partial<
    Pick<
      TrackLayer,
      | "name"
      | "instrumentPalette"
      | "instrumentId"
      | "gain"
      | "pan"
      | "eq"
      | "reverbSend"
      | "muted"
      | "solo"
      | "color"
    >
  >,
): OmpProject {
  return OmpProjectSchema.parse({
    ...project,
    layers: project.layers.map((l) => {
      if (l.id !== layerId) return l;
      const merged: TrackLayer = { ...l, ...patch };
      if ("instrumentPalette" in patch && patch.instrumentPalette === undefined) {
        delete merged.instrumentPalette;
      }
      if ("instrumentId" in patch && patch.instrumentId === undefined) {
        delete merged.instrumentId;
      }
      return merged;
    }),
  });
}

/**
 * Adds an external audio track clip metadata entry to the project.
 */
export function addAudioTrackClip(
  project: OmpProject,
  input: Omit<AudioTrackClip, "id" | "startSec" | "gain" | "pan" | "muted" | "solo" | "loop" | "color"> &
    Partial<Pick<AudioTrackClip, "id" | "startSec" | "gain" | "pan" | "muted" | "solo" | "loop" | "color">>,
): { project: OmpProject; audioTrackId: string } {
  const existing = project.audioTracks ?? [];
  const audioTrackId = input.id ?? `audio-${existing.length + 1}-${Date.now().toString(36).slice(-4)}`;
  const clip = AudioTrackClipSchema.parse({
    id: audioTrackId,
    name: input.name,
    fileName: input.fileName,
    durationSec: input.durationSec,
    startSec: input.startSec ?? 0,
    gain: input.gain ?? 0.85,
    pan: input.pan ?? 0,
    muted: input.muted ?? false,
    solo: input.solo ?? false,
    loop: input.loop ?? false,
    color: input.color ?? "#f472b6",
  });
  return {
    project: OmpProjectSchema.parse({
      ...project,
      audioTracks: [...existing, clip],
    }),
    audioTrackId,
  };
}

/**
 * Updates an external audio track's mixer/timing settings.
 */
export function updateAudioTrackClip(
  project: OmpProject,
  audioTrackId: string,
  patch: Partial<Pick<AudioTrackClip, "name" | "startSec" | "gain" | "pan" | "muted" | "solo" | "loop">>,
): OmpProject {
  const existing = project.audioTracks ?? [];
  return OmpProjectSchema.parse({
    ...project,
    audioTracks: existing.map((a) => (a.id === audioTrackId ? { ...a, ...patch } : a)),
  });
}

/**
 * Removes an external audio track clip metadata entry.
 */
export function removeAudioTrackClip(project: OmpProject, audioTrackId: string): OmpProject {
  const existing = project.audioTracks ?? [];
  return OmpProjectSchema.parse({
    ...project,
    audioTracks: existing.filter((a) => a.id !== audioTrackId),
  });
}
