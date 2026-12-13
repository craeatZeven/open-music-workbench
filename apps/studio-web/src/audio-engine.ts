import {
  getChordPreviewMidiNotes,
  g2pSyllable,
  type LayerRole,
  type OmpProject,
  type StudioSoundPalette,
  type TrackEq,
} from "@omp/core";
import {
  ensureProjectSamplesLoaded,
  loadSampleInstrument,
  parseGmInstrumentId,
  pickNearestSampleForMidi,
  preloadPaletteSamples,
  resolveSampleInstrument,
  SAMPLE_INSTRUMENT_MAP,
} from "./sample-bank.js";
import { resolveSf2SampleForNote } from "./sf2-loader.js";
import { resolveSfzSampleForNote } from "./sfz-loader.js";

export type SoundPalette = StudioSoundPalette;

export const SOUND_PALETTE_META: Record<
  SoundPalette,
  { icon: string; label: string; shortLabel: string; defaultReverb: number }
> = {
  "felt-piano": {
    icon: "🎹",
    label: "真实三角钢 · 大提琴",
    shortLabel: "真实钢琴",
    defaultReverb: 0.36,
  },
  "warm-strings": {
    icon: "🎻",
    label: "真实交响弦乐 · 竖琴",
    shortLabel: "交响弦乐",
    defaultReverb: 0.44,
  },
  "eastern-pluck": {
    icon: "⛩️",
    label: "真实尺八竹笛 · 古筝",
    shortLabel: "古风民乐",
    defaultReverb: 0.4,
  },
  "scifi-ambient": {
    icon: "🌌",
    label: "真实钢片琴 · 星空铺底",
    shortLabel: "科幻星空",
    defaultReverb: 0.52,
  },
  "retro-chiptune": {
    icon: "👾",
    label: "8-bit 复古 · 像素芯片",
    shortLabel: "8-bit 复古",
    defaultReverb: 0.1,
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
  onAudioError?: (message: string) => void;
  onSampleLoading?: (message: string | null) => void;
}

let activeCtx: AudioContext | null = null;
let activePlaybackId = 0;
let activeSessionMaster: GainNode | null = null;
let stopTimers: number[] = [];
let reverbIrRawCache: { sampleRate: number; left: Float32Array; right: Float32Array } | null = null;

/**
 * In-memory decoded AudioBuffer registry for user-imported external audio tracks
 * (WAV / MP3 / OGG / FLAC / M4A) plus cached waveform peaks for UI rendering.
 */
interface DecodedAudioTrackEntry {
  buffer: AudioBuffer;
  peaks: number[];
}

const audioTrackBuffers = new Map<string, DecodedAudioTrackEntry>();

export function computeWaveformPeaks(buffer: AudioBuffer, bucketCount = 64): number[] {
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;
  const total = ch0.length;
  const count = Math.max(8, bucketCount);
  const step = Math.max(1, Math.floor(total / count));
  const peaks: number[] = [];
  let globalMax = 0.001;
  for (let i = 0; i < count; i++) {
    const start = i * step;
    const end = Math.min(total, start + step);
    let maxVal = 0;
    for (let j = start; j < end; j += Math.max(1, Math.floor((end - start) / 48))) {
      const v = Math.max(Math.abs(ch0[j] ?? 0), Math.abs(ch1[j] ?? 0));
      if (v > maxVal) maxVal = v;
    }
    if (maxVal > globalMax) globalMax = maxVal;
    peaks.push(maxVal);
  }
  return peaks.map((p) => Math.max(0.06, Math.min(1, p / globalMax)));
}

export async function decodeAndRegisterAudioTrackFile(
  trackId: string,
  file: File,
): Promise<{ durationSec: number; peaks: number[]; sampleRate: number; channels: number }> {
  const arrayBuf = await file.arrayBuffer();
  const ctx = getAudioContext();
  const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
  const peaks = computeWaveformPeaks(decoded, 72);
  audioTrackBuffers.set(trackId, { buffer: decoded, peaks });
  return {
    durationSec: decoded.duration,
    peaks,
    sampleRate: decoded.sampleRate,
    channels: decoded.numberOfChannels,
  };
}

export function getAudioTrackWaveformPeaks(trackId: string): number[] | undefined {
  return audioTrackBuffers.get(trackId)?.peaks;
}

export function hasLoadedAudioTrackBuffer(trackId: string): boolean {
  return audioTrackBuffers.has(trackId);
}

export function removeAudioTrackBuffer(trackId: string): void {
  audioTrackBuffers.delete(trackId);
}

function getAudioContext(): AudioContext {
  const AudioCtxCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtxCtor) {
    throw new Error("当前浏览器不支持 Web Audio API。");
  }
  if (!activeCtx || activeCtx.state === "closed") {
    activeCtx = new AudioCtxCtor();
  }
  if (activeCtx.state === "suspended") {
    void activeCtx.resume().catch(() => {});
  }
  return activeCtx;
}

export function getSharedAudioContext(): AudioContext {
  return getAudioContext();
}

/**
 * Call synchronously inside click/tap handlers (especially before `await`) so mobile/desktop
 * browsers keep the singleton AudioContext unlocked and ready to play immediately.
 */
export function unlockWebAudio(): void {
  try {
    const ctx = getAudioContext();
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
  } catch {
    // ignore if unsupported
  }
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Pure algorithmic stereo concert-hall impulse response (zero external audio files, 100% MIT).
 * Caches raw Float32Arrays (never cross-context AudioBuffers) so every AudioContext / OfflineAudioContext
 * gets a clean, owned AudioBuffer.
 */
function getProceduralReverbBuffer(ctx: BaseAudioContext): AudioBuffer {
  const durationSec = 2.2;
  const length = Math.floor(ctx.sampleRate * durationSec);
  if (!reverbIrRawCache || reverbIrRawCache.sampleRate !== ctx.sampleRate) {
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    for (let ch = 0; ch < 2; ch++) {
      const target = ch === 0 ? left : right;
      let lp = 0;
      let seed = ch === 0 ? 1337 : 7919;
      for (let i = 0; i < length; i++) {
        seed = (seed * 16807) % 2147483647;
        const white = (seed / 2147483647) * 2 - 1;
        lp = lp * 0.74 + white * 0.26;
        const env = Math.pow(1 - i / length, 2.7);
        target[i] = lp * env * 0.68;
      }
    }
    reverbIrRawCache = { sampleRate: ctx.sampleRate, left, right };
  }
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  buffer.getChannelData(0).set(reverbIrRawCache.left);
  buffer.getChannelData(1).set(reverbIrRawCache.right);
  return buffer;
}

function createMasterBus(
  ctx: BaseAudioContext,
  reverbMix: number,
  dest: AudioNode = ctx.destination,
): { input: GainNode; directToLimiter: AudioNode } {
  const now = ctx.currentTime;
  const input = ctx.createGain();
  input.gain.setValueAtTime(0.88, now);

  // Soft-knee limiter protects both live playback and offline WAV export from clipping
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.setValueAtTime(-6, now);
  limiter.knee.setValueAtTime(6, now);
  limiter.ratio.setValueAtTime(12, now);
  limiter.attack.setValueAtTime(0.003, now);
  limiter.release.setValueAtTime(0.14, now);
  limiter.connect(dest);

  const clampedWet = Math.max(0, Math.min(0.75, reverbMix));
  const dry = ctx.createGain();
  dry.gain.setValueAtTime(1 - clampedWet * 0.35, now);
  input.connect(dry).connect(limiter);

  if (clampedWet > 0.01) {
    const convolver = ctx.createConvolver();
    convolver.buffer = getProceduralReverbBuffer(ctx);
    const wetFilter = ctx.createBiquadFilter();
    wetFilter.type = "lowpass";
    wetFilter.frequency.setValueAtTime(2500, now);
    const wet = ctx.createGain();
    wet.gain.setValueAtTime(clampedWet * 0.6, now);
    input.connect(convolver).connect(wetFilter).connect(wet).connect(limiter);
  }

  return { input, directToLimiter: limiter };
}

const VOCAL_FORMANTS = {
  a: [730, 1090, 2440],
  e: [530, 1840, 2480],
  i: [270, 2290, 3010],
  o: [570, 840, 2410],
  u: [300, 870, 2240],
} as const;

type GuideVowel = keyof typeof VOCAL_FORMANTS;
const vocalBreathBuffers = new WeakMap<BaseAudioContext, AudioBuffer>();

function extractGuideVowel(phonetics?: string): GuideVowel | undefined {
  const normalized = phonetics?.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
  const vowels = normalized?.match(/[aeiou]+/)?.[0];
  if (!vowels) return undefined;
  // Pinyin finals such as "iang", "ue" and "uo" begin with a glide.
  return (vowels.match(/^[iu]([aeo])/)?.[1] ?? vowels[0]) as GuideVowel;
}

function getVocalBreathBuffer(ctx: BaseAudioContext): AudioBuffer {
  const cached = vocalBreathBuffers.get(ctx);
  if (cached) return cached;
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.045), ctx.sampleRate);
  const samples = buffer.getChannelData(0);
  let seed = 2047;
  for (let i = 0; i < samples.length; i++) {
    seed = (seed * 16807) % 2147483647;
    samples[i] = (seed / 2147483647) * 2 - 1;
  }
  vocalBreathBuffers.set(ctx, buffer);
  return buffer;
}

function scheduleVocalFormant(
  ctx: BaseAudioContext,
  dest: AudioNode,
  params: { midi: number; startTime: number; durationSec: number; peak: number; lyric?: string; phoneme?: string },
): void {
  const { midi, startTime, durationSec, peak, lyric, phoneme } = params;
  const lyricPhones = lyric ? g2pSyllable(lyric).diffSingerPhones.join(" ") : undefined;
  const vowel = extractGuideVowel(phoneme) ?? extractGuideVowel(lyricPhones) ?? "a";
  const noteEnd = startTime + durationSec;
  const releaseEnd = noteEnd + 0.075;
  const voice = ctx.createOscillator();
  voice.type = "sawtooth";
  voice.frequency.setValueAtTime(midiToFreq(midi), startTime);

  const glottalFilter = ctx.createBiquadFilter();
  glottalFilter.type = "lowpass";
  glottalFilter.frequency.setValueAtTime(3600, startTime);
  voice.connect(glottalFilter);

  const envelope = ctx.createGain();
  const attackEnd = startTime + Math.min(0.045, durationSec * 0.45);
  envelope.gain.setValueAtTime(0, startTime);
  envelope.gain.linearRampToValueAtTime(peak, attackEnd);
  envelope.gain.linearRampToValueAtTime(peak * 0.82, noteEnd);
  envelope.gain.linearRampToValueAtTime(0, releaseEnd);
  envelope.connect(dest);

  const bandwidths = [100, 170, 260];
  const formantGains = [0.8, 0.46, 0.23];
  VOCAL_FORMANTS[vowel].forEach((frequency, i) => {
    const resonator = ctx.createBiquadFilter();
    resonator.type = "bandpass";
    resonator.frequency.setValueAtTime(frequency, startTime);
    resonator.Q.setValueAtTime(frequency / bandwidths[i]!, startTime);
    const weight = ctx.createGain();
    weight.gain.setValueAtTime(formantGains[i]!, startTime);
    glottalFilter.connect(resonator).connect(weight).connect(envelope);
  });

  const vibratoStart = startTime + 0.14;
  if (noteEnd > vibratoStart) {
    const vibrato = ctx.createOscillator();
    vibrato.frequency.setValueAtTime(5.5, vibratoStart);
    const depth = ctx.createGain();
    depth.gain.setValueAtTime(0, vibratoStart);
    depth.gain.linearRampToValueAtTime(12, Math.min(noteEnd, vibratoStart + 0.11));
    vibrato.connect(depth).connect(voice.detune);
    vibrato.start(vibratoStart);
    vibrato.stop(releaseEnd);
  }

  const breath = ctx.createBufferSource();
  breath.buffer = getVocalBreathBuffer(ctx);
  const breathFilter = ctx.createBiquadFilter();
  breathFilter.type = "bandpass";
  breathFilter.frequency.setValueAtTime(1900, startTime);
  const breathGain = ctx.createGain();
  const breathDuration = Math.min(0.04, durationSec * 0.5);
  const consonantOnset = /^[b-df-hj-np-tv-z]/i.test((phoneme?.trim() || lyricPhones || "").trim());
  breathGain.gain.setValueAtTime(0, startTime);
  breathGain.gain.linearRampToValueAtTime(peak * (consonantOnset ? 0.075 : 0.035), startTime + breathDuration * 0.2);
  breathGain.gain.linearRampToValueAtTime(0, startTime + breathDuration);
  breath.connect(breathFilter).connect(breathGain).connect(dest);
  breath.start(startTime, 0, breathDuration);

  voice.start(startTime);
  voice.stop(releaseEnd);
}

function scheduleVoice(
  ctx: BaseAudioContext,
  dest: AudioNode,
  params: {
    midi: number;
    role: LayerRole;
    startTime: number;
    durationSec: number;
    velocity: number;
    palette: SoundPalette;
    instrumentId?: string;
    lyric?: string;
    phoneme?: string;
  },
): void {
  const { midi, role, startTime, durationSec, velocity, palette, instrumentId } = params;
  const velNorm = Math.max(0.08, Math.min(1, velocity / 127));
  const dur = Math.max(0.09, durationSec);

  if (instrumentId === "synth:vocal-formant") {
    scheduleVocalFormant(ctx, dest, {
      midi,
      startTime,
      durationSec: Math.max(0.015, durationSec),
      peak: velNorm * 0.85,
      lyric: params.lyric,
      phoneme: params.phoneme,
    });
    return;
  }

  // 0. If track is bound to a user-loaded local SoundFont 2 (.sf2) preset, render its exact sample zone!
  if (instrumentId && instrumentId.startsWith("sf2:")) {
    const sf2Hit = resolveSf2SampleForNote(ctx, instrumentId, midi, velocity);
    if (sf2Hit) {
      const src = ctx.createBufferSource();
      src.buffer = sf2Hit.buffer;
      src.playbackRate.setValueAtTime(sf2Hit.playbackRate, startTime);
      if (sf2Hit.loop) {
        src.loop = true;
        src.loopStart = sf2Hit.loopStartSec;
        src.loopEnd = sf2Hit.loopEndSec;
      }

      const gain = ctx.createGain();
      const roleBalance = role === "harmony" ? 0.56 : role === "bass" ? 0.86 : 0.92;
      const peak = velNorm * roleBalance;
      const holdEnd = startTime + dur;
      const stopAt = sf2Hit.loop
        ? holdEnd + sf2Hit.releaseSec
        : Math.min(
            startTime + sf2Hit.buffer.duration / Math.max(0.2, sf2Hit.playbackRate),
            holdEnd + sf2Hit.releaseSec,
          );

      gain.gain.setValueAtTime(0.0008, startTime);
      gain.gain.linearRampToValueAtTime(peak, startTime + 0.008);
      gain.gain.setValueAtTime(peak, Math.max(startTime + 0.01, holdEnd));
      gain.gain.exponentialRampToValueAtTime(0.0008, Math.max(holdEnd + 0.04, stopAt));

      src.connect(gain).connect(dest);
      src.start(startTime);
      src.stop(Math.max(startTime + 0.12, stopAt + 0.03));
      return;
    }
  }

  // 0.5. Support user-loaded local SFZ (.sfz + .wav/.ogg/.flac) multi-velocity instruments (Phase 4)
  if (instrumentId?.startsWith("sfz:")) {
    const sfzHit = resolveSfzSampleForNote(instrumentId, midi, velocity);
    if (sfzHit) {
      const src = ctx.createBufferSource();
      src.buffer = sfzHit.buffer;
      src.playbackRate.setValueAtTime(sfzHit.playbackRate, startTime);
      if (sfzHit.loop) {
        src.loop = true;
      }

      const gain = ctx.createGain();
      const roleBalance = role === "harmony" ? 0.56 : role === "bass" ? 0.86 : 0.96;
      const peak = Math.min(1.2, velNorm * sfzHit.gainScale * roleBalance);
      const holdEnd = startTime + dur;
      const stopAt = sfzHit.loop
        ? holdEnd + sfzHit.releaseSec
        : Math.min(
            startTime + sfzHit.buffer.duration / Math.max(0.25, sfzHit.playbackRate),
            holdEnd + sfzHit.releaseSec,
          );

      gain.gain.setValueAtTime(0.0008, startTime);
      gain.gain.linearRampToValueAtTime(peak, startTime + 0.008);
      gain.gain.setValueAtTime(peak, Math.max(startTime + 0.01, holdEnd));
      gain.gain.exponentialRampToValueAtTime(0.0008, Math.max(holdEnd + 0.04, stopAt));

      src.connect(gain).connect(dest);
      src.start(startTime);
      src.stop(Math.max(startTime + 0.12, stopAt + 0.03));
      return;
    }
  }

  // 1. Prefer real studio-sampled FluidR3_GM acoustic/orchestral instruments whenever loaded!
  const sampleInst = resolveSampleInstrument(palette, role, instrumentId);
  if (sampleInst) {
    const sampleMidi =
      role === "drums" && !instrumentId
        ? midi <= 37
          ? 36
          : midi <= 40
            ? 42
            : 48
        : midi;
    const hit = pickNearestSampleForMidi(sampleInst, sampleMidi);
    if (hit) {
      const src = ctx.createBufferSource();
      src.buffer = hit.buffer;
      src.playbackRate.setValueAtTime(Math.pow(2, hit.semitoneDelta / 12), startTime);

      const gain = ctx.createGain();
      const roleBalance =
        role === "harmony" ? 0.52 : role === "bass" ? 0.84 : role === "drums" ? 0.65 : 0.94;
      const peak = velNorm * hit.spec.gainScale * roleBalance;
      const attack = role === "drums" ? 0.004 : sampleInst === "string_ensemble_1" || sampleInst === "pad_2_warm" ? 0.06 : 0.008;
      const holdEnd = startTime + dur;
      const stopAt = Math.min(
        startTime + hit.buffer.duration / Math.max(0.5, Math.pow(2, hit.semitoneDelta / 12)),
        holdEnd + hit.spec.releaseSec,
      );

      gain.gain.setValueAtTime(0.0008, startTime);
      gain.gain.linearRampToValueAtTime(peak, startTime + Math.min(attack, dur * 0.4));
      gain.gain.setValueAtTime(peak, Math.max(startTime + attack, holdEnd));
      gain.gain.exponentialRampToValueAtTime(0.0008, Math.max(holdEnd + 0.04, stopAt));

      if (hit.spec.lowpassHz || role === "harmony") {
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.setValueAtTime(
          hit.spec.lowpassHz ?? (role === "harmony" ? 3200 : 8000),
          startTime,
        );
        src.connect(lp).connect(gain).connect(dest);
      } else {
        src.connect(gain).connect(dest);
      }

      src.start(startTime);
      src.stop(Math.max(startTime + 0.12, stopAt + 0.03));
      return;
    }
  }

  if (role === "drums") {
    const kit = instrumentId?.startsWith("synth:") ? instrumentId.slice(6) : null;
    if (kit) {
      const is808 = kit === "808-kit";
      const isRock = kit === "rock-kit";
      const isJazz = kit === "jazz-kit";
      const isLofi = kit === "lofi-kit";

      // Cached short white-noise buffer helper (created safely on target BaseAudioContext)
      const makeNoiseSource = (durationSec: number) => {
        const len = Math.max(64, Math.floor(ctx.sampleRate * durationSec));
        const buf = ctx.createBuffer(1, len, ctx.sampleRate);
        const ch = buf.getChannelData(0);
        // Deterministic fast PRNG so offline WAV exports stay 100% reproducible
        let state = (midi * 9973 + Math.round(startTime * 1000)) | 1;
        for (let i = 0; i < len; i += 1) {
          state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
          ch[i] = (state / 0xffffffff) * 2 - 1;
        }
        const src = ctx.createBufferSource();
        src.buffer = buf;
        return src;
      };

      if (midi === 35 || midi === 36) {
        // Kick Drum: pitch-swept sine + transient click (808 deeper tail; rock tighter punch; jazz soft feather)
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        const startHz = isRock ? 168 : is808 ? 135 : isJazz ? 112 : 148;
        const endHz = is808 ? 38 : isRock ? 48 : isJazz ? 54 : 46;
        const decay = is808 ? 0.34 : isRock ? 0.16 : isJazz ? 0.18 : 0.22;
        osc.frequency.setValueAtTime(startHz, startTime);
        osc.frequency.exponentialRampToValueAtTime(endHz, startTime + (is808 ? 0.08 : 0.05));
        const peak = velNorm * (isJazz ? 0.22 : is808 ? 0.44 : 0.38);
        gain.gain.setValueAtTime(0.001, startTime);
        gain.gain.linearRampToValueAtTime(peak, startTime + 0.003);
        gain.gain.exponentialRampToValueAtTime(0.0008, startTime + decay);
        osc.connect(gain).connect(dest);
        osc.start(startTime);
        osc.stop(startTime + decay + 0.02);

        if (isRock || !isJazz) {
          // Subtle beater click transient
          const click = makeNoiseSource(0.02);
          const bp = ctx.createBiquadFilter();
          bp.type = "bandpass";
          bp.frequency.setValueAtTime(isRock ? 3800 : 2600, startTime);
          const cg = ctx.createGain();
          cg.gain.setValueAtTime(velNorm * (isRock ? 0.16 : 0.08), startTime);
          cg.gain.exponentialRampToValueAtTime(0.001, startTime + 0.018);
          click.connect(bp).connect(cg).connect(dest);
          click.start(startTime);
        }
        return;
      }

      if (midi === 37) {
        // Side-stick / Rimshot / Bossa Clave
        const osc = ctx.createOscillator();
        const bp = ctx.createBiquadFilter();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(920, startTime);
        osc.frequency.exponentialRampToValueAtTime(420, startTime + 0.035);
        bp.type = "bandpass";
        bp.frequency.setValueAtTime(1400, startTime);
        bp.Q.setValueAtTime(3.2, startTime);
        gain.gain.setValueAtTime(velNorm * 0.26, startTime);
        gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.055);
        osc.connect(bp).connect(gain).connect(dest);
        osc.start(startTime);
        osc.stop(startTime + 0.065);
        return;
      }

      if (midi === 38 || midi === 39 || midi === 40) {
        // Snare (38/40) or Multi-tap Hand Clap (39)
        const isClap = midi === 39;
        const decay = isClap ? 0.16 : isRock ? 0.17 : isJazz ? 0.12 : isLofi ? 0.14 : 0.18;
        const noise = makeNoiseSource(decay + 0.03);
        const filter = ctx.createBiquadFilter();
        filter.type = isClap ? "bandpass" : "highpass";
        filter.frequency.setValueAtTime(isClap ? 1500 : isLofi ? 1200 : 1700, startTime);
        if (isClap) filter.Q.setValueAtTime(1.4, startTime);
        const ng = ctx.createGain();
        if (isClap) {
          // 3-burst clap transient
          ng.gain.setValueAtTime(0.001, startTime);
          ng.gain.linearRampToValueAtTime(velNorm * 0.26, startTime + 0.003);
          ng.gain.linearRampToValueAtTime(velNorm * 0.08, startTime + 0.011);
          ng.gain.linearRampToValueAtTime(velNorm * 0.28, startTime + 0.018);
          ng.gain.linearRampToValueAtTime(velNorm * 0.1, startTime + 0.028);
          ng.gain.linearRampToValueAtTime(velNorm * 0.3, startTime + 0.035);
          ng.gain.exponentialRampToValueAtTime(0.0008, startTime + decay);
        } else {
          ng.gain.setValueAtTime(velNorm * (isJazz ? 0.14 : 0.28), startTime);
          ng.gain.exponentialRampToValueAtTime(0.0008, startTime + decay);
        }
        noise.connect(filter).connect(ng).connect(dest);
        noise.start(startTime);

        if (!isClap) {
          const body = ctx.createOscillator();
          const bg = ctx.createGain();
          body.type = "triangle";
          body.frequency.setValueAtTime(isRock ? 215 : 185, startTime);
          body.frequency.exponentialRampToValueAtTime(118, startTime + 0.07);
          bg.gain.setValueAtTime(velNorm * (isJazz ? 0.12 : 0.24), startTime);
          bg.gain.exponentialRampToValueAtTime(0.001, startTime + 0.1);
          body.connect(bg).connect(dest);
          body.start(startTime);
          body.stop(startTime + 0.11);
        }
        return;
      }

      if (midi === 42 || midi === 44 || midi === 46) {
        // Closed HH (42), Pedal HH (44), Open HH (46)
        const isOpen = midi === 46;
        const decay = isOpen ? 0.24 : midi === 44 ? 0.06 : 0.048;
        const noise = makeNoiseSource(decay + 0.02);
        const hp = ctx.createBiquadFilter();
        hp.type = "highpass";
        hp.frequency.setValueAtTime(isLofi ? 4800 : 6800, startTime);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(velNorm * (isOpen ? 0.17 : 0.14), startTime);
        gain.gain.exponentialRampToValueAtTime(0.0008, startTime + decay);
        noise.connect(hp).connect(gain).connect(dest);
        noise.start(startTime);
        return;
      }

      if (midi === 49 || midi === 51 || midi === 52 || midi === 53 || midi === 57) {
        // Ride (51/53) vs Crash/China (49/52/57)
        const isRide = midi === 51 || midi === 53;
        const decay = isRide ? 0.42 : 0.85;
        const noise = makeNoiseSource(decay + 0.05);
        const bp = ctx.createBiquadFilter();
        bp.type = isRide ? "bandpass" : "highpass";
        bp.frequency.setValueAtTime(isRide ? 5600 : 3600, startTime);
        if (isRide) bp.Q.setValueAtTime(1.8, startTime);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(velNorm * (isRide ? 0.14 : 0.2), startTime);
        gain.gain.exponentialRampToValueAtTime(0.0008, startTime + decay);
        noise.connect(bp).connect(gain).connect(dest);
        noise.start(startTime);

        if (isRide) {
          // Metallic jazz ride ping
          const ping = ctx.createOscillator();
          const pg = ctx.createGain();
          ping.type = "sine";
          ping.frequency.setValueAtTime(midi === 53 ? 1180 : 880, startTime);
          pg.gain.setValueAtTime(velNorm * 0.06, startTime);
          pg.gain.exponentialRampToValueAtTime(0.0008, startTime + 0.28);
          ping.connect(pg).connect(dest);
          ping.start(startTime);
          ping.stop(startTime + 0.3);
        }
        return;
      }

      // Toms & miscellaneous percussion (41, 43, 45, 47, 48, 50)
      const tomOsc = ctx.createOscillator();
      const tomGain = ctx.createGain();
      const baseHz = Math.max(70, Math.min(260, 75 + (midi - 41) * 18));
      tomOsc.type = "sine";
      tomOsc.frequency.setValueAtTime(baseHz * 1.45, startTime);
      tomOsc.frequency.exponentialRampToValueAtTime(baseHz, startTime + 0.14);
      tomGain.gain.setValueAtTime(velNorm * 0.28, startTime);
      tomGain.gain.exponentialRampToValueAtTime(0.0008, startTime + 0.24);
      tomOsc.connect(tomGain).connect(dest);
      tomOsc.start(startTime);
      tomOsc.stop(startTime + 0.26);
      return;
    }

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
  activePlaybackId += 1;
  for (const id of stopTimers) {
    window.clearTimeout(id);
    window.clearInterval(id);
  }
  stopTimers = [];
  if (activeSessionMaster && activeCtx) {
    try {
      const now = activeCtx.currentTime;
      activeSessionMaster.gain.cancelScheduledValues(now);
      activeSessionMaster.gain.setTargetAtTime(0.0001, now, 0.012);
      const oldNode = activeSessionMaster;
      window.setTimeout(() => {
        try {
          oldNode.disconnect();
        } catch {
          // already disconnected
        }
      }, 60);
    } catch {
      try {
        activeSessionMaster.disconnect();
      } catch {
        // ignore
      }
    }
    activeSessionMaster = null;
  }
}

export function playPreviewNote(
  midi: number,
  role: LayerRole = "melody",
  durationSec = 0.5,
  options?: { velocity?: number; soundPalette?: SoundPalette; reverbMix?: number; instrumentId?: string },
): void {
  const ctx = getAudioContext();
  const palette = options?.soundPalette ?? "felt-piano";
  const reverbMix = options?.reverbMix ?? SOUND_PALETTE_META[palette].defaultReverb;
  const gmInst = parseGmInstrumentId(options?.instrumentId);
  const readyPromise = gmInst
    ? loadSampleInstrument(ctx, gmInst)
    : preloadPaletteSamples(ctx, palette);

  const trigger = () => {
    const bus = createMasterBus(ctx, reverbMix);
    scheduleVoice(ctx, bus.input, {
      midi,
      role,
      startTime: ctx.currentTime + 0.01,
      durationSec,
      velocity: options?.velocity ?? 90,
      palette,
      instrumentId: options?.instrumentId,
    });
  };
  if (ctx.state === "running") {
    void readyPromise.then(trigger).catch(trigger);
  } else {
    void ctx
      .resume()
      .then(() => readyPromise)
      .then(trigger)
      .catch(() => {});
  }
}

/**
 * Plays a short 3-note melodic phrase to audition any FluidR3_GM instrument or user-loaded .sf2 preset.
 */
export async function auditionCustomInstrument(
  instrumentId: string,
  baseMidi?: number,
): Promise<void> {
  unlockWebAudio();
  const ctx = getAudioContext();
  if (ctx.state !== "running") {
    await ctx.resume();
  }
  const gmInst = parseGmInstrumentId(instrumentId);
  if (gmInst) {
    await loadSampleInstrument(ctx, gmInst);
  }
  const root =
    baseMidi ?? (gmInst ? SAMPLE_INSTRUMENT_MAP[gmInst].auditionMidi : 64);
  const phrase = [root, root + 4, root + 7, root + 12];
  const bus = createMasterBus(ctx, 0.34);
  const t0 = ctx.currentTime + 0.03;
  phrase.forEach((m, i) => {
    scheduleVoice(ctx, bus.input, {
      midi: Math.max(33, Math.min(88, m)),
      role: "melody",
      startTime: t0 + i * 0.22,
      durationSec: i === phrase.length - 1 ? 0.85 : 0.36,
      velocity: 92,
      palette: "felt-piano",
      instrumentId,
    });
  });
}

export function warmUpSoundPalette(palette: SoundPalette): void {
  try {
    const ctx = getAudioContext();
    void preloadPaletteSamples(ctx, palette);
  } catch {
    // ignore
  }
}

function computeProjectTotalTicks(project: OmpProject): number {
  return project.sections.reduce((sum, s) => {
    const beats = s.timeSignature[0] * (4 / s.timeSignature[1]);
    return sum + Math.round(project.ppq * beats) * s.barCount;
  }, 0);
}

function createChannelStrip(
  ctx: BaseAudioContext,
  dest: AudioNode,
  gainValue = 1.0,
  panValue = 0,
  eq?: TrackEq,
): AudioNode {
  const inputNode = ctx.createGain();
  inputNode.gain.setValueAtTime(1.0, ctx.currentTime);
  let tail: AudioNode = inputNode;

  // Per-track High-Pass Filter (cuts low-end mud on non-bass instruments)
  if (eq && eq.hpfHz >= 20 && typeof ctx.createBiquadFilter === "function") {
    const hpf = ctx.createBiquadFilter();
    hpf.type = "highpass";
    hpf.frequency.setValueAtTime(Math.min(500, eq.hpfHz), ctx.currentTime);
    hpf.Q.setValueAtTime(0.707, ctx.currentTime);
    tail.connect(hpf);
    tail = hpf;
  }

  // Per-track 3-Band Musical EQ (Low Shelf 180Hz / Mid Peaking 1.2kHz / High Shelf 6kHz)
  if (eq && typeof ctx.createBiquadFilter === "function") {
    if (Math.abs(eq.lowDb) >= 0.1) {
      const low = ctx.createBiquadFilter();
      low.type = "lowshelf";
      low.frequency.setValueAtTime(180, ctx.currentTime);
      low.gain.setValueAtTime(Math.max(-12, Math.min(12, eq.lowDb)), ctx.currentTime);
      tail.connect(low);
      tail = low;
    }
    if (Math.abs(eq.midDb) >= 0.1) {
      const mid = ctx.createBiquadFilter();
      mid.type = "peaking";
      mid.frequency.setValueAtTime(1200, ctx.currentTime);
      mid.Q.setValueAtTime(1.0, ctx.currentTime);
      mid.gain.setValueAtTime(Math.max(-12, Math.min(12, eq.midDb)), ctx.currentTime);
      tail.connect(mid);
      tail = mid;
    }
    if (Math.abs(eq.highDb) >= 0.1) {
      const high = ctx.createBiquadFilter();
      high.type = "highshelf";
      high.frequency.setValueAtTime(6000, ctx.currentTime);
      high.gain.setValueAtTime(Math.max(-12, Math.min(12, eq.highDb)), ctx.currentTime);
      tail.connect(high);
      tail = high;
    }
  }

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(Math.max(0, Math.min(1.5, gainValue)), ctx.currentTime);
  tail.connect(gain);

  if (typeof ctx.createStereoPanner === "function" && Math.abs(panValue) > 0.01) {
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(Math.max(-1, Math.min(1, panValue)), ctx.currentTime);
    gain.connect(panner).connect(dest);
  } else {
    gain.connect(dest);
  }
  return inputNode;
}

/**
 * Shared multi-track pass scheduler used by both real-time WebAudio preview and OfflineAudioContext WAV export.
 * Supports unlimited MIDI tracks (each with independent instrumentPalette / gain / pan / solo / mute)
 * plus imported external Audio Tracks (WAV/MP3/OGG with startSec / loop / gain / pan / solo / mute).
 */
function scheduleProjectPass(
  ctx: BaseAudioContext,
  bus: { input: GainNode; directToLimiter: AudioNode },
  project: OmpProject,
  params: {
    passStartSec: number;
    rangeStart: number;
    rangeEnd: number;
    palette: SoundPalette;
  },
): void {
  const { passStartSec, rangeStart, rangeEnd, palette } = params;
  const tickToSec = (tick: number) => (tick / project.ppq) * (60 / project.bpm);
  const rangeStartSec = tickToSec(rangeStart);
  const rangeEndSec = tickToSec(rangeEnd);

  const anySolo =
    project.layers.some((l) => Boolean(l.solo)) ||
    (project.audioTracks ?? []).some((a) => Boolean(a.solo));

  let hasAudibleHarmonyNotes = false;
  let primaryHarmonyActive = false;

  // 1. Schedule ALL MIDI instrument tracks with per-track channel strips & instrument overrides
  for (const layer of project.layers) {
    const isAudible = anySolo ? Boolean(layer.solo) : !layer.muted;
    if (!isAudible) continue;

    const layerPalette: SoundPalette = layer.instrumentPalette ?? palette;
    const stripDest = createChannelStrip(
      ctx,
      bus.input,
      layer.gain ?? 1.0,
      layer.pan ?? 0,
      layer.eq,
    );

    if (layer.role === "harmony") {
      primaryHarmonyActive = true;
    }

    let scheduledInRange = 0;
    for (const n of layer.notes) {
      if (n.startTick < rangeStart || n.startTick >= rangeEnd) continue;
      scheduledInRange += 1;
      const t0 = passStartSec + tickToSec(n.startTick - rangeStart);
      const clippedTicks = Math.min(n.durationTicks, rangeEnd - n.startTick);
      scheduleVoice(ctx, stripDest, {
        midi: n.midi,
        role: layer.role,
        startTime: t0,
        durationSec: tickToSec(clippedTicks) * 0.94,
        velocity: n.velocity,
        palette: layerPalette,
        instrumentId: layer.instrumentId,
        lyric: n.lyric,
        phoneme: n.phoneme,
      });
    }

    if (layer.role === "harmony" && scheduledInRange > 0) {
      hasAudibleHarmonyNotes = true;
    }
  }

  // Fallback chord voicing if primary harmony track is active but has zero explicit notes
  if (primaryHarmonyActive && !hasAudibleHarmonyNotes) {
    const firstHarm = project.layers.find((l) => l.role === "harmony");
    const harmPalette: SoundPalette = firstHarm?.instrumentPalette ?? palette;
    const stripDest = createChannelStrip(
      ctx,
      bus.input,
      firstHarm?.gain ?? 1.0,
      firstHarm?.pan ?? 0,
      firstHarm?.eq,
    );
    for (const ch of project.chords) {
      if (ch.startTick < rangeStart || ch.startTick >= rangeEnd) continue;
      const midiList = getChordPreviewMidiNotes(ch.symbol);
      const t0 = passStartSec + tickToSec(ch.startTick - rangeStart);
      const dur = tickToSec(Math.min(ch.durationTicks, rangeEnd - ch.startTick)) * 0.94;
      midiList.forEach((midi: number) => {
        scheduleVoice(ctx, stripDest, {
          midi,
          role: "harmony",
          startTime: t0,
          durationSec: dur,
          velocity: 74,
          palette: harmPalette,
        });
      });
    }
  }

  // 2. Schedule imported external Audio Tracks (routed clean into master limiter)
  for (const clip of project.audioTracks ?? []) {
    const isAudible = anySolo ? Boolean(clip.solo) : !clip.muted;
    if (!isAudible) continue;
    const entry = audioTrackBuffers.get(clip.id);
    if (!entry) continue;

    const buffer = entry.buffer;
    if (buffer.duration <= 0.02) continue;

    const stripDest = createChannelStrip(ctx, bus.directToLimiter, clip.gain ?? 0.85, clip.pan ?? 0);
    const clipStart = Math.max(0, clip.startSec ?? 0);

    if (clip.loop) {
      if (rangeEndSec <= clipStart) continue;
      const playStartInSong = Math.max(rangeStartSec, clipStart);
      const playDur = rangeEndSec - playStartInSong;
      if (playDur <= 0.01) continue;
      const offsetInBuf = (playStartInSong - clipStart) % buffer.duration;
      const when = passStartSec + (playStartInSong - rangeStartSec);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.loopStart = 0;
      src.loopEnd = buffer.duration;
      src.connect(stripDest);
      src.start(when, offsetInBuf, playDur);
    } else {
      const ovStart = Math.max(rangeStartSec, clipStart);
      const ovEnd = Math.min(rangeEndSec, clipStart + buffer.duration);
      const playDur = ovEnd - ovStart;
      if (playDur <= 0.01) continue;
      const offsetInBuf = ovStart - clipStart;
      const when = passStartSec + (ovStart - rangeStartSec);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(stripDest);
      src.start(when, offsetInBuf, playDur);
    }
  }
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
  const myPlaybackId = activePlaybackId;

  let ctx: AudioContext;
  try {
    ctx = getAudioContext();
  } catch (err) {
    opts.onAudioError?.((err as Error).message);
    opts.onEnded?.();
    return;
  }

  const palette: SoundPalette = opts.soundPalette ?? "felt-piano";
  const reverbMix = opts.reverbMix ?? SOUND_PALETTE_META[palette].defaultReverb;

  const totalTicks = computeProjectTotalTicks(project);
  const rangeStart = Math.max(0, opts.startTick ?? 0);
  const rangeEnd = Math.min(totalTicks, opts.endTick ?? totalTicks);
  const rangeTicks = Math.max(project.ppq, rangeEnd - rangeStart);
  const tickToSec = (tick: number) => (tick / project.ppq) * (60 / project.bpm);
  const rangeSec = tickToSec(rangeTicks);

  const beginPlaying = async () => {
    if (activePlaybackId !== myPlaybackId) return;
    if (ctx.state !== "running") {
      opts.onAudioError?.("浏览器暂停了音频播放，请再点一次「▶ 试听」或检查标签页是否静音。");
      opts.onEnded?.();
      return;
    }

    // Load real FluidR3_GM acoustic/orchestral samples before scheduling (instant once cached)
    await ensureProjectSamplesLoaded(ctx, project, palette, (msg) => {
      opts.onSampleLoading?.(msg);
    });
    opts.onSampleLoading?.(null);
    if (activePlaybackId !== myPlaybackId) return;

    const sessionMaster = ctx.createGain();
    sessionMaster.gain.setValueAtTime(1.0, ctx.currentTime);
    sessionMaster.connect(ctx.destination);
    activeSessionMaster = sessionMaster;

    const bus = createMasterBus(ctx, reverbMix, sessionMaster);

    const schedulePass = (passWallStart: number) => {
      if (activePlaybackId !== myPlaybackId) return;
      scheduleProjectPass(ctx, bus, project, {
        passStartSec: passWallStart,
        rangeStart,
        rangeEnd,
        palette,
      });

      if (opts.loop) {
        const nextStart = passWallStart + rangeSec;
        const delayMs = Math.max(40, (nextStart - ctx.currentTime - 0.12) * 1000);
        const loopTimer = window.setTimeout(() => schedulePass(nextStart), delayMs);
        stopTimers.push(loopTimer);
      }
    };

    const firstStartWall = ctx.currentTime + 0.04;
    schedulePass(firstStartWall);

    const intervalId = window.setInterval(() => {
      if (activePlaybackId !== myPlaybackId) {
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
  };

  if (ctx.state === "running") {
    void beginPlaying();
  } else {
    void ctx
      .resume()
      .then(() => beginPlaying())
      .catch(() => {
        if (activePlaybackId !== myPlaybackId) return;
        opts.onAudioError?.("浏览器拦截了自动发声，请直接点击「▶ 试听」按钮即可发声。");
        opts.onEnded?.();
      });
  }
}

/**
 * Pure 16-bit PCM Stereo WAV encoder (zero external dependencies).
 */
export function encodeStereoPcm16Wav(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
): Uint8Array {
  const frames = Math.min(left.length, right.length);
  const dataSize = frames * 4;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);

  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 2, true); // stereo
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < frames; i++) {
    const l = Math.max(-1, Math.min(1, left[i] ?? 0));
    const r = Math.max(-1, Math.min(1, right[i] ?? 0));
    view.setInt16(offset, l < 0 ? Math.round(l * 0x8000) : Math.round(l * 0x7fff), true);
    view.setInt16(offset + 2, r < 0 ? Math.round(r * 0x8000) : Math.round(r * 0x7fff), true);
    offset += 4;
  }

  return new Uint8Array(buf);
}

/**
 * Renders the full `OmpProject` offline via `OfflineAudioContext` using the exact same synth,
 * concert-hall reverb, and soft limiter as live preview, then peak-normalizes to -1 dBFS.
 *
 * When `seamlessLoop` is true, renders two back-to-back passes and extracts the second pass
 * so the reverb & release tail from pass 1 wraps seamlessly into beat 1 (ideal for game BGM).
 */
export async function renderProjectToWavBytes(
  project: OmpProject,
  options?: {
    soundPalette?: SoundPalette;
    reverbMix?: number;
    seamlessLoop?: boolean;
    sampleRate?: number;
    onProgress?: (label: string) => void;
  },
): Promise<{ wavBytes: Uint8Array; durationSec: number; peakDbfs: number }> {
  const sampleRate = options?.sampleRate ?? 48000;
  const palette: SoundPalette = options?.soundPalette ?? "felt-piano";
  const reverbMix = options?.reverbMix ?? SOUND_PALETTE_META[palette].defaultReverb;
  const seamlessLoop = Boolean(options?.seamlessLoop);

  const totalTicks = computeProjectTotalTicks(project);
  const rangeSec = Math.max(1, (totalTicks / project.ppq) * (60 / Math.max(20, project.bpm)));
  const tailSec = 2.8; // Covers 0.5s instrument release + 2.2s hall reverb tail + margin
  const renderSec = seamlessLoop ? rangeSec * 2 + 0.08 : rangeSec + tailSec;
  const totalFrames = Math.ceil(renderSec * sampleRate);

  options?.onProgress?.(seamlessLoop ? "正在离线渲染双遍无缝循环音频..." : "正在离线渲染立体声母带...");

  const offline = new OfflineAudioContext(2, totalFrames, sampleRate);
  await ensureProjectSamplesLoaded(offline, project, palette, (msg) => {
    options?.onProgress?.(msg);
  });
  options?.onProgress?.(seamlessLoop ? "正在离线渲染真实采样无缝循环音频..." : "正在离线渲染真实采样立体声母带...");
  const bus = createMasterBus(offline, reverbMix);

  scheduleProjectPass(offline, bus, project, {
    passStartSec: 0,
    rangeStart: 0,
    rangeEnd: totalTicks,
    palette,
  });

  if (seamlessLoop) {
    scheduleProjectPass(offline, bus, project, {
      passStartSec: rangeSec,
      rangeStart: 0,
      rangeEnd: totalTicks,
      palette,
    });
  }

  const rendered = await offline.startRendering();
  options?.onProgress?.("正在进行 -1 dBFS 防削波归一化与 WAV 封装...");

  const rawLeft = rendered.getChannelData(0);
  const rawRight = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : rawLeft;

  let outLeft: Float32Array;
  let outRight: Float32Array;

  if (seamlessLoop) {
    const startFrame = Math.floor(rangeSec * sampleRate);
    const loopFrames = Math.min(Math.floor(rangeSec * sampleRate), rawLeft.length - startFrame);
    outLeft = rawLeft.slice(startFrame, startFrame + loopFrames);
    outRight = rawRight.slice(startFrame, startFrame + loopFrames);
    // Tiny 3ms boundary micro-fade to guarantee zero sample discontinuity at loop point
    const microFade = Math.min(Math.floor(sampleRate * 0.003), Math.floor(loopFrames / 8));
    for (let i = 0; i < microFade; i++) {
      const g = i / microFade;
      outLeft[i] = (outLeft[i] ?? 0) * g;
      outRight[i] = (outRight[i] ?? 0) * g;
      const tailIdx = loopFrames - 1 - i;
      outLeft[tailIdx] = (outLeft[tailIdx] ?? 0) * g;
      outRight[tailIdx] = (outRight[tailIdx] ?? 0) * g;
    }
  } else {
    outLeft = rawLeft.slice();
    outRight = rawRight.slice();
    // 50ms linear fade-out at end of reverb tail to prevent any click
    const fadeFrames = Math.min(Math.floor(sampleRate * 0.05), outLeft.length);
    const startFade = outLeft.length - fadeFrames;
    for (let i = 0; i < fadeFrames; i++) {
      const g = 1 - i / fadeFrames;
      outLeft[startFade + i] = (outLeft[startFade + i] ?? 0) * g;
      outRight[startFade + i] = (outRight[startFade + i] ?? 0) * g;
    }
  }

  // Peak normalize to -1 dBFS (0.89125)
  let maxPeak = 0;
  for (let i = 0; i < outLeft.length; i++) {
    const a = Math.abs(outLeft[i] ?? 0);
    const b = Math.abs(outRight[i] ?? 0);
    if (a > maxPeak) maxPeak = a;
    if (b > maxPeak) maxPeak = b;
  }

  const targetPeak = 0.89125; // -1 dBFS
  if (maxPeak > 0.0001) {
    const gain = Math.min(4.0, targetPeak / maxPeak);
    for (let i = 0; i < outLeft.length; i++) {
      outLeft[i] = (outLeft[i] ?? 0) * gain;
      outRight[i] = (outRight[i] ?? 0) * gain;
    }
  }

  const finalPeak = maxPeak > 0.0001 ? Math.min(targetPeak, maxPeak * Math.min(4.0, targetPeak / maxPeak)) : 0;
  const peakDbfs = finalPeak > 0 ? Math.round(20 * Math.log10(finalPeak) * 10) / 10 : -96;
  const wavBytes = encodeStereoPcm16Wav(outLeft, outRight, sampleRate);

  return {
    wavBytes,
    durationSec: outLeft.length / sampleRate,
    peakDbfs,
  };
}
