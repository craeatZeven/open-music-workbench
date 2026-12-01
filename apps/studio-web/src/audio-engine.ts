import {
  getChordPreviewMidiNotes,
  type LayerRole,
  type OmpProject,
  type StudioSoundPalette,
} from "@omp/core";

export type SoundPalette = StudioSoundPalette;

export const SOUND_PALETTE_META: Record<
  SoundPalette,
  { icon: string; label: string; shortLabel: string; defaultReverb: number }
> = {
  "felt-piano": {
    icon: "🎹",
    label: "柔和三角钢 · 室内乐",
    shortLabel: "柔和钢琴",
    defaultReverb: 0.4,
  },
  "warm-strings": {
    icon: "🎻",
    label: "暖弦乐团 · 电影管弦",
    shortLabel: "暖弦管弦",
    defaultReverb: 0.48,
  },
  "eastern-pluck": {
    icon: "⛩️",
    label: "东方拨弦 · 古风竹笛",
    shortLabel: "东方拨弦",
    defaultReverb: 0.44,
  },
  "scifi-ambient": {
    icon: "🌌",
    label: "科幻氛围 · 星空铺底",
    shortLabel: "科幻氛围",
    defaultReverb: 0.56,
  },
  "retro-chiptune": {
    icon: "👾",
    label: "8-bit 复古 · 像素游戏",
    shortLabel: "8-bit 复古",
    defaultReverb: 0.12,
  },
};

export interface WebPreviewOptions {
  startTick?: number;
  endTick?: number;
  loop?: boolean;
  soundPalette?: SoundPalette;
  reverbMix?: number;
  onTickUpdate?: (tick: number) => void;
  onEnded?: () => void;
}

let activeCtx: AudioContext | null = null;
let stopTimers: number[] = [];
let reverbBufferCache: AudioBuffer | null = null;
let reverbCacheSampleRate = 0;

function getAudioContext(): AudioContext {
  if (!activeCtx || activeCtx.state === "closed") {
    activeCtx = new AudioContext();
  }
  if (activeCtx.state === "suspended") {
    void activeCtx.resume();
  }
  return activeCtx;
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Pure algorithmic stereo concert-hall impulse response (zero external audio files, 100% MIT).
 */
function getProceduralReverbBuffer(ctx: AudioContext): AudioBuffer {
  if (reverbBufferCache && reverbCacheSampleRate === ctx.sampleRate) {
    return reverbBufferCache;
  }
  const durationSec = 2.2;
  const length = Math.floor(ctx.sampleRate * durationSec);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    let seed = ch === 0 ? 1337 : 7919;
    for (let i = 0; i < length; i++) {
      seed = (seed * 16807) % 2147483647;
      const white = (seed / 2147483647) * 2 - 1;
      lp = lp * 0.74 + white * 0.26;
      const env = Math.pow(1 - i / length, 2.7);
      data[i] = lp * env * 0.68;
    }
  }
  reverbBufferCache = buffer;
  reverbCacheSampleRate = ctx.sampleRate;
  return buffer;
}

function createMasterBus(ctx: AudioContext, reverbMix: number): { input: GainNode } {
  const input = ctx.createGain();
  input.gain.setValueAtTime(0.92, ctx.currentTime);

  const clampedWet = Math.max(0, Math.min(0.75, reverbMix));
  const dry = ctx.createGain();
  dry.gain.setValueAtTime(1 - clampedWet * 0.35, ctx.currentTime);
  input.connect(dry).connect(ctx.destination);

  if (clampedWet > 0.01) {
    const convolver = ctx.createConvolver();
    convolver.buffer = getProceduralReverbBuffer(ctx);
    const wetFilter = ctx.createBiquadFilter();
    wetFilter.type = "lowpass";
    wetFilter.frequency.setValueAtTime(2500, ctx.currentTime);
    const wet = ctx.createGain();
    wet.gain.setValueAtTime(clampedWet * 0.6, ctx.currentTime);
    input.connect(convolver).connect(wetFilter).connect(wet).connect(ctx.destination);
  }

  return { input };
}

function scheduleVoice(
  ctx: AudioContext,
  dest: AudioNode,
  params: {
    midi: number;
    role: LayerRole;
    startTime: number;
    durationSec: number;
    velocity: number;
    palette: SoundPalette;
  },
): void {
  const { midi, role, startTime, durationSec, velocity, palette } = params;
  const velNorm = Math.max(0.08, Math.min(1, velocity / 127));
  const dur = Math.max(0.09, durationSec);

  if (role === "drums") {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const isKick = midi <= 37;
    const isSnare = midi >= 38 && midi <= 40;
    if (palette === "retro-chiptune") {
      osc.type = isKick ? "triangle" : "square";
      osc.frequency.setValueAtTime(isKick ? 160 : isSnare ? 320 : 1200, startTime);
      if (isKick) osc.frequency.exponentialRampToValueAtTime(42, startTime + 0.09);
      gain.gain.setValueAtTime(velNorm * (isKick ? 0.22 : 0.07), startTime);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + (isKick ? 0.11 : 0.055));
      osc.connect(gain).connect(dest);
      osc.start(startTime);
      osc.stop(startTime + 0.13);
    } else {
      // Soft orchestral timpani / gentle rim pulse
      osc.type = isKick ? "sine" : "triangle";
      osc.frequency.setValueAtTime(isKick ? 108 : isSnare ? 190 : 540, startTime);
      if (isKick) osc.frequency.exponentialRampToValueAtTime(50, startTime + 0.2);
      gain.gain.setValueAtTime(0.001, startTime);
      gain.gain.linearRampToValueAtTime(velNorm * (isKick ? 0.24 : 0.072), startTime + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0008, startTime + (isKick ? 0.36 : 0.12));
      osc.connect(gain).connect(dest);
      osc.start(startTime);
      osc.stop(startTime + (isKick ? 0.4 : 0.15));
    }
    return;
  }

  const freq = midiToFreq(midi);

  // 1. 8-bit Retro Chiptune
  if (palette === "retro-chiptune") {
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = role === "bass" ? "triangle" : "square";
    osc.frequency.setValueAtTime(freq, startTime);
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(role === "bass" ? 900 : 2800, startTime);
    const peak = velNorm * (role === "bass" ? 0.2 : role === "harmony" ? 0.055 : 0.11);
    gain.gain.setValueAtTime(0.001, startTime);
    gain.gain.linearRampToValueAtTime(peak, startTime + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + dur);
    osc.connect(filter).connect(gain).connect(dest);
    osc.start(startTime);
    osc.stop(startTime + dur + 0.02);
    return;
  }

  // 2. Eastern Pluck (Guzheng / Koto + Bamboo Flute lead)
  if (palette === "eastern-pluck") {
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    if (role === "melody") {
      // Soft bamboo flute breathy sine + gentle 3rd harmonic
      osc1.type = "sine";
      osc2.type = "triangle";
      osc1.frequency.setValueAtTime(freq, startTime);
      osc2.frequency.setValueAtTime(freq * 2, startTime);
      const o2Gain = ctx.createGain();
      o2Gain.gain.setValueAtTime(0.12, startTime);
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(2200, startTime);
      const peak = velNorm * 0.18;
      gain.gain.setValueAtTime(0.0008, startTime);
      gain.gain.linearRampToValueAtTime(peak, startTime + Math.min(0.065, dur * 0.3));
      gain.gain.exponentialRampToValueAtTime(0.0008, startTime + dur + 0.16);
      osc1.connect(filter);
      osc2.connect(o2Gain).connect(filter);
      filter.connect(gain).connect(dest);
      osc1.start(startTime);
      osc2.start(startTime);
      osc1.stop(startTime + dur + 0.2);
      osc2.stop(startTime + dur + 0.2);
      return;
    }
    // Plucked guzheng / pipa string decay
    osc1.type = "sawtooth";
    osc2.type = "triangle";
    osc1.frequency.setValueAtTime(freq, startTime);
    osc2.frequency.setValueAtTime(freq * 1.0015, startTime);
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(role === "bass" ? 780 : 3200, startTime);
    filter.frequency.exponentialRampToValueAtTime(role === "bass" ? 220 : 420, startTime + Math.min(0.55, dur));
    const peak = velNorm * (role === "bass" ? 0.16 : 0.095);
    gain.gain.setValueAtTime(0.001, startTime);
    gain.gain.linearRampToValueAtTime(peak, startTime + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0008, startTime + Math.min(1.6, dur + 0.35));
    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain).connect(dest);
    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(startTime + dur + 0.38);
    osc2.stop(startTime + dur + 0.38);
    return;
  }

  // 3. Warm Orchestral Strings (Bowed Ensemble)
  if (palette === "warm-strings") {
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc1.type = "sawtooth";
    osc2.type = "sawtooth";
    osc1.frequency.setValueAtTime(freq * 0.997, startTime);
    osc2.frequency.setValueAtTime(freq * 1.003, startTime);
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(
      role === "bass" ? 280 : role === "harmony" ? 950 : 1450 + velNorm * 650,
      startTime,
    );
    const peak = velNorm * (role === "bass" ? 0.15 : role === "harmony" ? 0.062 : 0.125);
    const attack = Math.min(0.11, dur * 0.35);
    gain.gain.setValueAtTime(0.0008, startTime);
    gain.gain.linearRampToValueAtTime(peak, startTime + attack);
    gain.gain.exponentialRampToValueAtTime(0.0008, startTime + dur + 0.28);
    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain).connect(dest);
    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(startTime + dur + 0.32);
    osc2.stop(startTime + dur + 0.32);
    return;
  }

  // 4. Sci-Fi Ambient Shimmer Pad
  if (palette === "scifi-ambient") {
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc1.type = "sine";
    osc2.type = "triangle";
    osc1.frequency.setValueAtTime(freq, startTime);
    osc2.frequency.setValueAtTime(role === "bass" ? freq * 0.5 : freq * 2.002, startTime);
    const o2Gain = ctx.createGain();
    o2Gain.gain.setValueAtTime(role === "bass" ? 0.35 : 0.22, startTime);
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(role === "bass" ? 260 : 1650, startTime);
    filter.frequency.linearRampToValueAtTime(role === "bass" ? 420 : 2400, startTime + dur * 0.6);
    const peak = velNorm * (role === "bass" ? 0.18 : role === "harmony" ? 0.07 : 0.14);
    const attack = Math.min(0.14, dur * 0.35);
    gain.gain.setValueAtTime(0.0008, startTime);
    gain.gain.linearRampToValueAtTime(peak, startTime + attack);
    gain.gain.exponentialRampToValueAtTime(0.0008, startTime + dur + 0.45);
    osc1.connect(filter);
    osc2.connect(o2Gain).connect(filter);
    filter.connect(gain).connect(dest);
    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(startTime + dur + 0.5);
    osc2.stop(startTime + dur + 0.5);
    return;
  }

  // 5. Default: Felt Grand Piano + Cello Bass
  if (role === "bass") {
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc1.type = "sawtooth";
    osc2.type = "sine";
    osc1.frequency.setValueAtTime(freq, startTime);
    osc2.frequency.setValueAtTime(freq * 1.002, startTime);
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(290 + velNorm * 160, startTime);
    const peak = velNorm * 0.16;
    const attack = Math.min(0.07, dur * 0.25);
    gain.gain.setValueAtTime(0.0008, startTime);
    gain.gain.linearRampToValueAtTime(peak, startTime + attack);
    gain.gain.exponentialRampToValueAtTime(0.0008, startTime + dur + 0.14);
    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain).connect(dest);
    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(startTime + dur + 0.18);
    osc2.stop(startTime + dur + 0.18);
    return;
  }

  const osc1 = ctx.createOscillator();
  const osc2 = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  osc1.type = "triangle";
  osc2.type = "sine";
  osc1.frequency.setValueAtTime(freq, startTime);
  osc2.frequency.setValueAtTime(freq * 2, startTime);
  const overtone = ctx.createGain();
  overtone.gain.setValueAtTime(role === "melody" ? 0.24 : 0.16, startTime);
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(
    (role === "melody" ? 1600 : 1150) + velNorm * 1200,
    startTime,
  );
  filter.frequency.exponentialRampToValueAtTime(560, startTime + Math.min(1.3, dur));
  const peak = velNorm * (role === "melody" ? 0.18 : 0.095);
  gain.gain.setValueAtTime(0.0008, startTime);
  gain.gain.linearRampToValueAtTime(peak, startTime + 0.014);
  gain.gain.exponentialRampToValueAtTime(0.0008, startTime + dur + 0.22);
  osc1.connect(filter);
  osc2.connect(overtone).connect(filter);
  filter.connect(gain).connect(dest);
  osc1.start(startTime);
  osc2.start(startTime);
  osc1.stop(startTime + dur + 0.26);
  osc2.stop(startTime + dur + 0.26);
}

export function stopWebPreview(): void {
  for (const id of stopTimers) {
    window.clearTimeout(id);
    window.clearInterval(id);
  }
  stopTimers = [];
  if (activeCtx && activeCtx.state === "running") {
    void activeCtx.close();
    activeCtx = null;
  }
}

export function playPreviewNote(
  midi: number,
  role: LayerRole = "melody",
  durationSec = 0.5,
  options?: { velocity?: number; soundPalette?: SoundPalette; reverbMix?: number },
): void {
  const ctx = getAudioContext();
  const palette = options?.soundPalette ?? "felt-piano";
  const reverbMix = options?.reverbMix ?? SOUND_PALETTE_META[palette].defaultReverb;
  const bus = createMasterBus(ctx, reverbMix);
  scheduleVoice(ctx, bus.input, {
    midi,
    role,
    startTime: ctx.currentTime,
    durationSec,
    velocity: options?.velocity ?? 90,
    palette,
  });
}

export function playProjectWebPreview(
  project: OmpProject,
  onTickUpdateOrOptions?: ((tick: number) => void) | WebPreviewOptions,
  legacyOnEnded?: () => void,
): void {
  const opts: WebPreviewOptions =
    typeof onTickUpdateOrOptions === "function"
      ? { onTickUpdate: onTickUpdateOrOptions, onEnded: legacyOnEnded }
      : (onTickUpdateOrOptions ?? {});

  stopWebPreview();
  const ctx = getAudioContext();
  const palette: SoundPalette = opts.soundPalette ?? "felt-piano";
  const reverbMix = opts.reverbMix ?? SOUND_PALETTE_META[palette].defaultReverb;
  const bus = createMasterBus(ctx, reverbMix);

  const totalTicks = project.sections.reduce((sum, s) => {
    const beats = s.timeSignature[0] * (4 / s.timeSignature[1]);
    return sum + Math.round(project.ppq * beats) * s.barCount;
  }, 0);

  const rangeStart = Math.max(0, opts.startTick ?? 0);
  const rangeEnd = Math.min(totalTicks, opts.endTick ?? totalTicks);
  const rangeTicks = Math.max(project.ppq, rangeEnd - rangeStart);
  const tickToSec = (tick: number) => (tick / project.ppq) * (60 / project.bpm);
  const rangeSec = tickToSec(rangeTicks);

  const drumsLayer = project.layers.find((l) => l.role === "drums");
  const bassLayer = project.layers.find((l) => l.role === "bass");
  const harmonyLayer = project.layers.find((l) => l.role === "harmony");
  const melodyLayer = project.layers.find((l) => l.role === "melody");

  const schedulePass = (passWallStart: number) => {
    if (!activeCtx || activeCtx !== ctx) return;

    const scheduleLayerNotes = (layer: typeof drumsLayer, role: LayerRole) => {
      if (!layer || layer.muted) return;
      for (const n of layer.notes) {
        if (n.startTick < rangeStart || n.startTick >= rangeEnd) continue;
        const t0 = passWallStart + tickToSec(n.startTick - rangeStart);
        const clippedTicks = Math.min(n.durationTicks, rangeEnd - n.startTick);
        scheduleVoice(ctx, bus.input, {
          midi: n.midi,
          role,
          startTime: t0,
          durationSec: tickToSec(clippedTicks) * 0.94,
          velocity: n.velocity,
          palette,
        });
      }
    };

    scheduleLayerNotes(drumsLayer, "drums");
    scheduleLayerNotes(bassLayer, "bass");
    scheduleLayerNotes(melodyLayer, "melody");

    if (!harmonyLayer || !harmonyLayer.muted) {
      const explicitHarmony = (harmonyLayer?.notes ?? []).filter(
        (n) => n.startTick >= rangeStart && n.startTick < rangeEnd,
      );
      if (explicitHarmony.length > 0) {
        scheduleLayerNotes(harmonyLayer, "harmony");
      } else {
        for (const ch of project.chords) {
          if (ch.startTick < rangeStart || ch.startTick >= rangeEnd) continue;
          const midiList = getChordPreviewMidiNotes(ch.symbol);
          const t0 = passWallStart + tickToSec(ch.startTick - rangeStart);
          const dur = tickToSec(Math.min(ch.durationTicks, rangeEnd - ch.startTick)) * 0.94;
          midiList.forEach((midi: number) => {
            scheduleVoice(ctx, bus.input, {
              midi,
              role: "harmony",
              startTime: t0,
              durationSec: dur,
              velocity: 74,
              palette,
            });
          });
        }
      }
    }

    if (opts.loop) {
      const nextStart = passWallStart + rangeSec;
      const delayMs = Math.max(40, (nextStart - ctx.currentTime - 0.12) * 1000);
      const loopTimer = window.setTimeout(() => schedulePass(nextStart), delayMs);
      stopTimers.push(loopTimer);
    }
  };

  const firstStartWall = ctx.currentTime + 0.05;
  schedulePass(firstStartWall);

  const intervalId = window.setInterval(() => {
    if (!activeCtx || activeCtx !== ctx) {
      window.clearInterval(intervalId);
      return;
    }
    const elapsed = Math.max(0, ctx.currentTime - firstStartWall);
    if (opts.loop) {
      const modElapsed = elapsed % rangeSec;
      const curTick = rangeStart + (modElapsed / 60) * project.bpm * project.ppq;
      opts.onTickUpdate?.(curTick);
    } else {
      const curTick = rangeStart + (elapsed / 60) * project.bpm * project.ppq;
      opts.onTickUpdate?.(curTick);
      if (elapsed >= rangeSec + 0.25) {
        window.clearInterval(intervalId);
        stopWebPreview();
        opts.onTickUpdate?.(rangeStart);
        opts.onEnded?.();
      }
    }
  }, 36);
  stopTimers.push(intervalId);
}
