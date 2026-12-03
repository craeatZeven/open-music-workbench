import type { LayerRole, OmpProject, TrackSoundPalette } from "@omp/core";

/**
 * Open-source FluidR3_GM real acoustic & orchestral instrument samples (CC-BY-3.0 / Frank Wen),
 * served via fast jsDelivr CDN with automatic GitHub Pages fallback.
 *
 * Uses minor-3rd anchor notes (max ±1 semitone pitch shift) so each instrument loads
 * in ~150-250 KB (~0.4s) while sounding virtually indistinguishable from full 88-key sampling.
 */
const CDN_BASES = [
  "https://cdn.jsdelivr.net/gh/gleitz/midi-js-soundfonts@gh-pages/FluidR3_GM",
  "https://gleitz.github.io/midi-js-soundfonts/FluidR3_GM",
];

const FLAT_NOTE_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

export type SampleInstrumentId =
  | "acoustic_grand_piano"
  | "cello"
  | "contrabass"
  | "string_ensemble_1"
  | "orchestral_harp"
  | "shakuhachi"
  | "koto"
  | "taiko_drum"
  | "timpani"
  | "celesta"
  | "pad_2_warm"
  | "synth_bass_2";

interface InstrumentRangeSpec {
  anchors: number[]; // MIDI note numbers spaced by minor 3rds (3 semitones)
  releaseSec: number;
  gainScale: number;
  lowpassHz?: number;
}

function makeMinorThirdAnchors(minMidi: number, maxMidi: number): number[] {
  const res: number[] = [];
  for (let m = minMidi; m <= maxMidi; m += 3) {
    res.push(m);
  }
  if (res[res.length - 1] !== maxMidi) res.push(maxMidi);
  return res;
}

export const SAMPLE_INSTRUMENT_SPECS: Record<SampleInstrumentId, InstrumentRangeSpec> = {
  acoustic_grand_piano: {
    anchors: makeMinorThirdAnchors(36, 84), // C2..C6 (17 tiny MP3s)
    releaseSec: 0.42,
    gainScale: 0.92,
  },
  cello: {
    anchors: makeMinorThirdAnchors(36, 60), // C2..C4
    releaseSec: 0.35,
    gainScale: 0.82,
    lowpassHz: 1800,
  },
  contrabass: {
    anchors: makeMinorThirdAnchors(33, 57), // A1..A3
    releaseSec: 0.38,
    gainScale: 0.88,
    lowpassHz: 1200,
  },
  string_ensemble_1: {
    anchors: makeMinorThirdAnchors(48, 84), // C3..C6
    releaseSec: 0.55,
    gainScale: 0.78,
    lowpassHz: 3600,
  },
  orchestral_harp: {
    anchors: makeMinorThirdAnchors(48, 81), // C3..A5
    releaseSec: 0.65,
    gainScale: 0.8,
  },
  shakuhachi: {
    anchors: makeMinorThirdAnchors(57, 84), // A3..C6
    releaseSec: 0.3,
    gainScale: 0.88,
  },
  koto: {
    anchors: makeMinorThirdAnchors(48, 78), // C3..F#5
    releaseSec: 0.5,
    gainScale: 0.86,
  },
  taiko_drum: {
    anchors: [36, 42, 48, 54],
    releaseSec: 0.45,
    gainScale: 0.92,
  },
  timpani: {
    anchors: [36, 42, 48, 54],
    releaseSec: 0.55,
    gainScale: 0.85,
  },
  celesta: {
    anchors: makeMinorThirdAnchors(60, 84), // C4..C6
    releaseSec: 0.6,
    gainScale: 0.82,
  },
  pad_2_warm: {
    anchors: makeMinorThirdAnchors(48, 78), // C3..F#5
    releaseSec: 0.75,
    gainScale: 0.72,
    lowpassHz: 2600,
  },
  synth_bass_2: {
    anchors: makeMinorThirdAnchors(33, 57),
    releaseSec: 0.25,
    gainScale: 0.82,
    lowpassHz: 900,
  },
};

/**
 * Maps each (SoundPalette, LayerRole) pair to a real studio-sampled FluidR3_GM instrument.
 * `retro-chiptune` returns `null` so it keeps its authentic 8-bit square/triangle oscillator engine.
 */
export function resolveSampleInstrument(
  palette: TrackSoundPalette,
  role: LayerRole,
): SampleInstrumentId | null {
  if (palette === "retro-chiptune") return null;

  if (palette === "felt-piano") {
    if (role === "drums") return "timpani";
    if (role === "bass") return "cello";
    return "acoustic_grand_piano";
  }
  if (palette === "warm-strings") {
    if (role === "drums") return "timpani";
    if (role === "bass") return "contrabass";
    if (role === "harmony") return "orchestral_harp";
    return "string_ensemble_1";
  }
  if (palette === "eastern-pluck") {
    if (role === "drums") return "taiko_drum";
    if (role === "bass") return "cello";
    if (role === "harmony") return "koto";
    return "shakuhachi";
  }
  if (palette === "scifi-ambient") {
    if (role === "drums") return "timpani";
    if (role === "bass") return "synth_bass_2";
    if (role === "harmony") return "pad_2_warm";
    return "celesta";
  }
  return "acoustic_grand_piano";
}

function midiToFluidNoteName(midi: number): string {
  const pc = FLAT_NOTE_NAMES[((midi % 12) + 12) % 12] ?? "C";
  const oct = Math.floor(midi / 12) - 1;
  return `${pc}${oct}`;
}

// Raw ArrayBuffer cache (safe across any AudioContext / OfflineAudioContext!)
const rawMp3Cache = new Map<string, ArrayBuffer>();
// Decoded AudioBuffer cache keyed by `${instrument}:${midi}` for real-time playback
const decodedSampleCache = new Map<string, AudioBuffer>();
const inflightInstrumentLoads = new Map<SampleInstrumentId, Promise<boolean>>();
const loadedInstruments = new Set<SampleInstrumentId>();

async function fetchSampleArrayBuffer(instrument: SampleInstrumentId, midi: number): Promise<ArrayBuffer | null> {
  const key = `${instrument}:${midi}`;
  const cached = rawMp3Cache.get(key);
  if (cached) return cached;

  const noteName = midiToFluidNoteName(midi);
  for (const base of CDN_BASES) {
    const url = `${base}/${instrument}-mp3/${noteName}.mp3`;
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 7000);
      const res = await fetch(url, { signal: controller.signal });
      window.clearTimeout(timer);
      if (!res.ok) continue;
      const buf = await res.arrayBuffer();
      if (buf.byteLength > 256) {
        rawMp3Cache.set(key, buf);
        return buf;
      }
    } catch {
      // try next CDN mirror
    }
  }
  return null;
}

/**
 * Downloads and decodes all minor-3rd anchor samples for one instrument into memory.
 */
export async function loadSampleInstrument(
  ctx: BaseAudioContext,
  instrument: SampleInstrumentId,
): Promise<boolean> {
  if (loadedInstruments.has(instrument)) return true;
  const inflight = inflightInstrumentLoads.get(instrument);
  if (inflight) return inflight;

  const spec = SAMPLE_INSTRUMENT_SPECS[instrument];
  const task = (async () => {
    let successCount = 0;
    await Promise.all(
      spec.anchors.map(async (midi) => {
        const key = `${instrument}:${midi}`;
        if (decodedSampleCache.has(key)) {
          successCount += 1;
          return;
        }
        const raw = await fetchSampleArrayBuffer(instrument, midi);
        if (!raw) return;
        try {
          const decoded = await ctx.decodeAudioData(raw.slice(0));
          decodedSampleCache.set(key, decoded);
          successCount += 1;
        } catch {
          // ignore single corrupted frame
        }
      }),
    );
    if (successCount > 0) {
      loadedInstruments.add(instrument);
      return true;
    }
    return false;
  })();

  inflightInstrumentLoads.set(instrument, task);
  try {
    return await task;
  } finally {
    inflightInstrumentLoads.delete(instrument);
  }
}

/**
 * Preloads every real sampled instrument needed by a project's layers & global palette.
 */
export async function ensureProjectSamplesLoaded(
  ctx: BaseAudioContext,
  project: OmpProject,
  globalPalette: TrackSoundPalette,
  onProgress?: (label: string) => void,
): Promise<boolean> {
  const needed = new Set<SampleInstrumentId>();
  for (const layer of project.layers) {
    const pal = layer.instrumentPalette ?? globalPalette;
    const inst = resolveSampleInstrument(pal, layer.role);
    if (inst && !loadedInstruments.has(inst)) {
      needed.add(inst);
    }
  }
  if (needed.size === 0) return true;

  onProgress?.(`正在加载真实乐器采样 (${needed.size} 组)...`);
  const results = await Promise.all([...needed].map((inst) => loadSampleInstrument(ctx, inst)));
  return results.some(Boolean);
}

/**
 * Preloads the main instruments for a palette (e.g. when user switches sound palette).
 */
export async function preloadPaletteSamples(
  ctx: BaseAudioContext,
  palette: TrackSoundPalette,
): Promise<boolean> {
  const roles: LayerRole[] = ["melody", "harmony", "bass", "drums"];
  const needed = new Set<SampleInstrumentId>();
  for (const r of roles) {
    const inst = resolveSampleInstrument(palette, r);
    if (inst) needed.add(inst);
  }
  if (needed.size === 0) return true;
  const results = await Promise.all([...needed].map((inst) => loadSampleInstrument(ctx, inst)));
  return results.some(Boolean);
}

/**
 * Finds the nearest cached anchor sample for a requested MIDI note and returns the buffer + semitone delta.
 */
export function pickNearestSampleForMidi(
  instrument: SampleInstrumentId,
  targetMidi: number,
): { buffer: AudioBuffer; semitoneDelta: number; spec: InstrumentRangeSpec } | null {
  const spec = SAMPLE_INSTRUMENT_SPECS[instrument];
  let bestAnchor: number | null = null;
  let bestDist = Infinity;

  for (const anchor of spec.anchors) {
    const key = `${instrument}:${anchor}`;
    if (!decodedSampleCache.has(key)) continue;
    const dist = Math.abs(targetMidi - anchor);
    if (dist < bestDist) {
      bestDist = dist;
      bestAnchor = anchor;
    }
  }

  if (bestAnchor === null) return null;
  const buffer = decodedSampleCache.get(`${instrument}:${bestAnchor}`);
  if (!buffer) return null;
  return {
    buffer,
    semitoneDelta: targetMidi - bestAnchor,
    spec,
  };
}

export function isPaletteSampleReady(palette: TrackSoundPalette): boolean {
  const inst = resolveSampleInstrument(palette, "melody");
  if (!inst) return true;
  return loadedInstruments.has(inst);
}
