import { getChordPreviewMidiNotes, type OmpProject } from "@omp/core";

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

export function playPreviewNote(midi: number, durationSec = 0.35): void {
  const ctx = getAudioContext();
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "triangle";
  osc.frequency.setValueAtTime(midiToFreq(midi), now);
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(0.18, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0008, now + durationSec);
  osc.connect(gain).connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durationSec + 0.02);
}

/**
 * Pure WebAudio synthesized preview player (100% MIT/CC0 compliant per ADR #8.2 — zero SF2 copyright risk).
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

  // Schedule chords (warm electric-piano style pad)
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
      gain.gain.linearRampToValueAtTime(0.07, t0 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    });
  }

  // Schedule melody notes
  const melody = project.layers.find((l) => l.role === "melody");
  for (const n of melody?.notes ?? []) {
    const t0 = startWall + tickToSec(n.startTick);
    const dur = Math.max(0.1, tickToSec(n.durationTicks) * 0.92);
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(midiToFreq(n.midi), t0);
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(1800, t0);

    const peak = (n.velocity / 127) * 0.14;
    gain.gain.setValueAtTime(0.001, t0);
    gain.gain.linearRampToValueAtTime(peak, t0 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);

    osc.connect(filter).connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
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
