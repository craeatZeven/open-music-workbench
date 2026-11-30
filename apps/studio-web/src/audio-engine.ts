import { getChordPreviewMidiNotes, type LayerRole, type OmpProject } from "@omp/core";

export type SoundPalette = "soundtrack-warm" | "modern-synth";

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
  const durationSec = 2.1;
  const length = Math.floor(ctx.sampleRate * durationSec);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    let seed = ch === 0 ? 1337 : 7919;
    for (let i = 0; i < length; i++) {
      seed = (seed * 16807) % 2147483647;
      const white = (seed / 2147483647) * 2 - 1;
      // Gentle one-pole lowpass so hall tail sounds warm rather than hissy
      lp = lp * 0.72 + white * 0.28;
      const env = Math.pow(1 - i / length, 2.8);
      data[i] = lp * env * 0.65;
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
    wetFilter.frequency.setValueAtTime(2600, ctx.currentTime);
    const wet = ctx.createGain();
    wet.gain.setValueAtTime(clampedWet * 0.58, ctx.currentTime);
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
    if (palette === "soundtrack-warm") {
      // Soft orchestral timpani / gentle rim pulse
      osc.type = isKick ? "sine" : "triangle";
      osc.frequency.setValueAtTime(isKick ? 112 : isSnare ? 195 : 540, startTime);
      if (isKick) osc.frequency.exponentialRampToValueAtTime(52, startTime + 0.18);
      gain.gain.setValueAtTime(0.001, startTime);
      gain.gain.linearRampToValueAtTime(velNorm * (isKick ? 0.24 : 0.075), startTime + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0008, startTime + (isKick ? 0.34 : 0.12));
      osc.connect(gain).connect(dest);
      osc.start(startTime);
      osc.stop(startTime + (isKick ? 0.38 : 0.15));
    } else {
      osc.type = isKick ? "sine" : "triangle";
      osc.frequency.setValueAtTime(isKick ? 145 : isSnare ? 210 : 750, startTime);
      if (isKick) osc.frequency.exponentialRampToValueAtTime(45, startTime + 0.11);
      gain.gain.setValueAtTime(velNorm * (isKick ? 0.25 : 0.1), startTime);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + (isKick ? 0.16 : 0.09));
      osc.connect(gain).connect(dest);
      osc.start(startTime);
      osc.stop(startTime + 0.18);
    }
    return;
  }

  const freq = midiToFreq(midi);

  if (palette === "soundtrack-warm") {
    if (role === "bass") {
      // Warm bowed cello / drone sub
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
      const attack = Math.min(0.08, dur * 0.25);
      gain.gain.setValueAtTime(0.0008, startTime);
      gain.gain.linearRampToValueAtTime(peak, startTime + attack);
      gain.gain.exponentialRampToValueAtTime(0.0008, startTime + dur + 0.12);
      osc1.connect(filter);
      osc2.connect(filter);
      filter.connect(gain).connect(dest);
      osc1.start(startTime);
      osc2.start(startTime);
      osc1.stop(startTime + dur + 0.15);
      osc2.stop(startTime + dur + 0.15);
      return;
    }

    if (role === "harmony") {
      // Felt piano / soft string arpeggio voice
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc1.type = "triangle";
      osc2.type = "sine";
      osc1.frequency.setValueAtTime(freq, startTime);
      osc2.frequency.setValueAtTime(freq * 2, startTime);
      const harmGain = ctx.createGain();
      harmGain.gain.setValueAtTime(0.18, startTime);
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(1150 + velNorm * 950, startTime);
      filter.frequency.exponentialRampToValueAtTime(520, startTime + Math.min(1.2, dur));
      const peak = velNorm * 0.095;
      gain.gain.setValueAtTime(0.0008, startTime);
      gain.gain.linearRampToValueAtTime(peak, startTime + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0008, startTime + dur + 0.18);
      osc1.connect(filter);
      osc2.connect(harmGain).connect(filter);
      filter.connect(gain).connect(dest);
      osc1.start(startTime);
      osc2.start(startTime);
      osc1.stop(startTime + dur + 0.22);
      osc2.stop(startTime + dur + 0.22);
      return;
    }

    // Melody: expressive felt piano / celesta lead
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc1.type = "triangle";
    osc2.type = "sine";
    osc1.frequency.setValueAtTime(freq, startTime);
    osc2.frequency.setValueAtTime(freq * 2, startTime);
    const overtone = ctx.createGain();
    overtone.gain.setValueAtTime(0.24, startTime);
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(1600 + velNorm * 1400, startTime);
    filter.frequency.exponentialRampToValueAtTime(680, startTime + Math.min(1.4, dur));
    const peak = velNorm * 0.18;
    gain.gain.setValueAtTime(0.0008, startTime);
    gain.gain.linearRampToValueAtTime(peak, startTime + 0.014);
    gain.gain.exponentialRampToValueAtTime(0.0008, startTime + dur + 0.22);
    osc1.connect(filter);
    osc2.connect(overtone).connect(filter);
    filter.connect(gain).connect(dest);
    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(startTime + dur + 0.25);
    osc2.stop(startTime + dur + 0.25);
    return;
  }

  // Modern synth palette (Pop / ACG / Electronic)
  const osc = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  osc.type = role === "bass" ? "sawtooth" : role === "harmony" ? "sine" : "sawtooth";
  osc.frequency.setValueAtTime(freq, startTime);
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(role === "bass" ? 420 : role === "harmony" ? 1600 : 1950, startTime);
  const peak = velNorm * (role === "bass" ? 0.18 : role === "harmony" ? 0.075 : 0.14);
  gain.gain.setValueAtTime(0.001, startTime);
  gain.gain.linearRampToValueAtTime(peak, startTime + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.001, startTime + dur);
  osc.connect(filter).connect(gain).connect(dest);
  osc.start(startTime);
  osc.stop(startTime + dur + 0.02);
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
  durationSec = 0.45,
  options?: { velocity?: number; soundPalette?: SoundPalette; reverbMix?: number },
): void {
  const ctx = getAudioContext();
  const palette = options?.soundPalette ?? "soundtrack-warm";
  const reverbMix = options?.reverbMix ?? (palette === "soundtrack-warm" ? 0.36 : 0.08);
  const bus = createMasterBus(ctx, reverbMix);
  scheduleVoice(ctx, bus.input, {
    midi,
    role,
    startTime: ctx.currentTime,
    durationSec,
    velocity: options?.velocity ?? 92,
    palette,
  });
}

/**
 * Pure WebAudio 4-Layer synthesized preview player with algorithmic hall reverb,
 * warm soundtrack & modern synth palettes, section range playback, and seamless BGM looping.
 */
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
  const palette: SoundPalette = opts.soundPalette ?? "soundtrack-warm";
  const reverbMix = opts.reverbMix ?? (palette === "soundtrack-warm" ? 0.38 : 0.1);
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
