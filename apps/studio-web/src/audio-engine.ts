import { getChordPreviewMidiNotes, type LayerRole, type OmpProject } from "@omp/core";

let activeCtx: AudioContext | null = null;
let stopTimers: number[] = [];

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

export function stopWebPreview(): void {
  for (const id of stopTimers) window.clearTimeout(id);
  stopTimers = [];
  if (activeCtx && activeCtx.state === "running") {
    void activeCtx.close();
    activeCtx = null;
  }
}

export function playPreviewNote(midi: number, role: LayerRole = "melody", durationSec = 0.3): void {
  const ctx = getAudioContext();
  const now = ctx.currentTime;

  if (role === "drums") {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const isKick = midi <= 37;
    osc.type = isKick ? "sine" : "triangle";
    osc.frequency.setValueAtTime(isKick ? 140 : midi === 38 ? 220 : 680, now);
    if (isKick) osc.frequency.exponentialRampToValueAtTime(48, now + 0.12);
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.18);
    return;
  }

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = role === "bass" ? "sawtooth" : role === "harmony" ? "sine" : "triangle";
  osc.frequency.setValueAtTime(midiToFreq(midi), now);
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(0.16, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0008, now + durationSec);
  osc.connect(gain).connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durationSec + 0.02);
}

/**
 * Pure WebAudio 4-Layer synthesized preview player (Drums, Bass, Upper Harmony, Lead Melody)
 * respecting per-layer Mute flags — 100% MIT/CC0 compliant per ADR #8.2.
 */
export function playProjectWebPreview(
  project: OmpProject,
  onTickUpdate?: (tick: number) => void,
  onEnded?: () => void,
): void {
  stopWebPreview();
  const ctx = getAudioContext();
  const startWall = ctx.currentTime + 0.05;
  const tickToSec = (tick: number) => (tick / project.ppq) * (60 / project.bpm);

  const drumsLayer = project.layers.find((l) => l.role === "drums");
  const bassLayer = project.layers.find((l) => l.role === "bass");
  const harmonyLayer = project.layers.find((l) => l.role === "harmony");
  const melodyLayer = project.layers.find((l) => l.role === "melody");

  // 1. Drums layer
  if (drumsLayer && !drumsLayer.muted) {
    for (const n of drumsLayer.notes) {
      const t0 = startWall + tickToSec(n.startTick);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const isKick = n.midi <= 37;
      osc.type = isKick ? "sine" : "triangle";
      osc.frequency.setValueAtTime(isKick ? 145 : n.midi <= 40 ? 210 : 750, t0);
      if (isKick) osc.frequency.exponentialRampToValueAtTime(45, t0 + 0.11);
      gain.gain.setValueAtTime((n.velocity / 127) * (isKick ? 0.25 : 0.1), t0);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + (isKick ? 0.16 : 0.09));
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.18);
    }
  }

  // 2. Bass layer
  if (bassLayer && !bassLayer.muted) {
    for (const n of bassLayer.notes) {
      const t0 = startWall + tickToSec(n.startTick);
      const dur = Math.max(0.1, tickToSec(n.durationTicks) * 0.9);
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(midiToFreq(n.midi), t0);
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(420, t0);
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime((n.velocity / 127) * 0.18, t0 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
      osc.connect(filter).connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    }
  }

  // 3. Upper Harmony layer (uses explicit harmony notes if present, otherwise chord track voicings)
  if (!harmonyLayer || !harmonyLayer.muted) {
    if (harmonyLayer && harmonyLayer.notes.length > 0) {
      for (const n of harmonyLayer.notes) {
        const t0 = startWall + tickToSec(n.startTick);
        const dur = Math.max(0.12, tickToSec(n.durationTicks) * 0.95);
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(midiToFreq(n.midi), t0);
        gain.gain.setValueAtTime(0.001, t0);
        gain.gain.linearRampToValueAtTime(0.065, t0 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + dur + 0.02);
      }
    } else {
      for (const ch of project.chords) {
        const midiList = getChordPreviewMidiNotes(ch.symbol);
        const t0 = startWall + tickToSec(ch.startTick);
        const dur = Math.max(0.15, tickToSec(ch.durationTicks) * 0.95);
        midiList.forEach((midi: number) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = "sine";
          osc.frequency.setValueAtTime(midiToFreq(midi), t0);
          gain.gain.setValueAtTime(0.001, t0);
          gain.gain.linearRampToValueAtTime(0.065, t0 + 0.03);
          gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
          osc.connect(gain).connect(ctx.destination);
          osc.start(t0);
          osc.stop(t0 + dur + 0.02);
        });
      }
    }
  }

  // 4. Lead Melody layer
  if (melodyLayer && !melodyLayer.muted) {
    for (const n of melodyLayer.notes) {
      const t0 = startWall + tickToSec(n.startTick);
      const dur = Math.max(0.1, tickToSec(n.durationTicks) * 0.92);
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(midiToFreq(n.midi), t0);
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(1850, t0);
      const peak = (n.velocity / 127) * 0.14;
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(peak, t0 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
      osc.connect(filter).connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    }
  }

  const totalTicks = project.sections.reduce((sum, s) => {
    const beats = s.timeSignature[0] * (4 / s.timeSignature[1]);
    return sum + Math.round(project.ppq * beats) * s.barCount;
  }, 0);
  const totalSec = tickToSec(totalTicks);

  const intervalId = window.setInterval(() => {
    if (!activeCtx) {
      window.clearInterval(intervalId);
      return;
    }
    const elapsed = Math.max(0, activeCtx.currentTime - startWall);
    const curTick = (elapsed / 60) * project.bpm * project.ppq;
    onTickUpdate?.(curTick);
    if (elapsed >= totalSec) {
      window.clearInterval(intervalId);
      stopWebPreview();
      onTickUpdate?.(0);
      onEnded?.();
    }
  }, 40);
  stopTimers.push(intervalId);
}
