import { createHash } from "node:crypto";
import type { OmpProject } from "@omp/core";

export interface ParsedWavInfo {
  sampleRate: number;
  numChannels: number;
  bitsPerSample: number;
  audioFormat: number; // 1 = PCM, 3 = IEEE Float
  frameCount: number;
  durationSeconds: number;
  fileSha256: string;
  pcmSha256: string;
  peakLinear: number;
  peakDbfs: number;
  dcOffset: number;
  /** Stereo L/R phase correlation in [-1, +1]; 1 for mono/in-phase, -1 for 180° inverted out-of-phase */
  monoPhaseCorrelation: number;
  monoSumSamples: Float64Array;
  waveformPeaks: number[];
}

export function sha256Hex(buf: Uint8Array): string {
  return createHash("sha256").update(buf).digest("hex");
}

/**
 * Computes both full-file SHA-256 and header-stripped raw PCM data chunk SHA-256
 * so metadata/BWF/LIST header edits do not break provenance tracking.
 */
export function computeAudioDualHashes(bytes: Uint8Array): {
  fileSha256: string;
  pcmSha256: string;
} {
  const fileSha256 = sha256Hex(bytes);
  const pcmSlice = extractWavDataChunk(bytes);
  const pcmSha256 = pcmSlice ? sha256Hex(pcmSlice) : fileSha256;
  return { fileSha256, pcmSha256 };
}

export function extractWavDataChunk(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riff = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
  const wave = String.fromCharCode(bytes[8]!, bytes[9]!, bytes[10]!, bytes[11]!);
  if (riff !== "RIFF" || wave !== "WAVE") return null;

  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const chunkId = String.fromCharCode(
      bytes[offset]!,
      bytes[offset + 1]!,
      bytes[offset + 2]!,
      bytes[offset + 3]!,
    );
    const chunkSize = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    if (chunkId === "data") {
      const safeEnd = Math.min(bytes.length, dataStart + chunkSize);
      return bytes.subarray(dataStart, safeEnd);
    }
    offset = dataStart + chunkSize + (chunkSize % 2);
  }
  return null;
}

export function parseWavBuffer(bytes: Uint8Array): ParsedWavInfo {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riff = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
  const wave = String.fromCharCode(bytes[8]!, bytes[9]!, bytes[10]!, bytes[11]!);
  if (riff !== "RIFF" || wave !== "WAVE") {
    throw new Error("Invalid RIFF/WAVE header");
  }

  let audioFormat = 1;
  let numChannels = 2;
  let sampleRate = 48000;
  let bitsPerSample = 16;
  let dataSlice: Uint8Array | null = null;

  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const chunkId = String.fromCharCode(
      bytes[offset]!,
      bytes[offset + 1]!,
      bytes[offset + 2]!,
      bytes[offset + 3]!,
    );
    const chunkSize = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (chunkId === "fmt " && start + 16 <= bytes.length) {
      audioFormat = view.getUint16(start, true);
      numChannels = view.getUint16(start + 2, true);
      sampleRate = view.getUint32(start + 4, true);
      bitsPerSample = view.getUint16(start + 14, true);
    } else if (chunkId === "data") {
      dataSlice = bytes.subarray(start, Math.min(bytes.length, start + chunkSize));
    }
    offset = start + chunkSize + (chunkSize % 2);
  }

  if (!dataSlice) {
    throw new Error("Missing data chunk in WAV file");
  }

  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const frameCount = Math.floor(dataSlice.byteLength / blockAlign);
  const dataView = new DataView(dataSlice.buffer, dataSlice.byteOffset, dataSlice.byteLength);

  const monoSumSamples = new Float64Array(frameCount);
  let peakLinear = 0;
  let sumForDc = 0;
  let sumLL = 0;
  let sumRR = 0;
  let sumLR = 0;
  const totalSamples = frameCount * numChannels;

  for (let i = 0; i < frameCount; i++) {
    let frameMono = 0;
    let ch0 = 0;
    let ch1 = 0;
    for (let ch = 0; ch < numChannels; ch++) {
      const pos = i * blockAlign + ch * bytesPerSample;
      let val = 0;
      if (audioFormat === 3 && bitsPerSample === 32) {
        val = dataView.getFloat32(pos, true);
      } else if (bitsPerSample === 16) {
        val = dataView.getInt16(pos, true) / 32768;
      } else if (bitsPerSample === 24) {
        const b0 = dataSlice[pos]!;
        const b1 = dataSlice[pos + 1]!;
        const b2 = dataSlice[pos + 2]!;
        const int24 = ((b2 << 24) | (b1 << 16) | (b0 << 8)) >> 8;
        val = int24 / 8388608;
      } else if (bitsPerSample === 32) {
        val = dataView.getInt32(pos, true) / 2147483648;
      }
      if (ch === 0) ch0 = val;
      else if (ch === 1) ch1 = val;
      const abs = Math.abs(val);
      if (abs > peakLinear) peakLinear = abs;
      sumForDc += val;
      frameMono += val;
    }
    if (numChannels >= 2) {
      sumLL += ch0 * ch0;
      sumRR += ch1 * ch1;
      sumLR += ch0 * ch1;
    }
    monoSumSamples[i] = frameMono / numChannels;
  }

  const peakDbfs = peakLinear > 0 ? 20 * Math.log10(peakLinear) : -120;
  const dcOffset = totalSamples > 0 ? sumForDc / totalSamples : 0;
  let monoPhaseCorrelation = 1;
  if (numChannels >= 2) {
    const denom = Math.sqrt(sumLL * sumRR);
    if (denom > 0) {
      monoPhaseCorrelation = Number(Math.max(-1, Math.min(1, sumLR / denom)).toFixed(4));
    } else if (sumLL > 0 || sumRR > 0) {
      monoPhaseCorrelation = 0;
    }
  }

  const bucketCount = 120;
  const waveformPeaks: number[] = [];
  const framesPerBucket = Math.max(1, Math.floor(frameCount / bucketCount));
  for (let b = 0; b < bucketCount; b++) {
    const startF = b * framesPerBucket;
    const endF = Math.min(frameCount, startF + framesPerBucket);
    let maxB = 0;
    for (let f = startF; f < endF; f++) {
      const a = Math.abs(monoSumSamples[f]!);
      if (a > maxB) maxB = a;
    }
    waveformPeaks.push(Number(maxB.toFixed(4)));
  }

  return {
    sampleRate,
    numChannels,
    bitsPerSample,
    audioFormat,
    frameCount,
    durationSeconds: frameCount / sampleRate,
    fileSha256: sha256Hex(bytes),
    pcmSha256: sha256Hex(dataSlice),
    peakLinear,
    peakDbfs,
    dcOffset,
    monoPhaseCorrelation,
    monoSumSamples,
    waveformPeaks,
  };
}

/**
 * Computes cross-correlation between summed stems and master across lag window [-maxLag, +maxLag]
 * to verify exact 0-sample alignment (catches DAW PDC bugs and trimmed silence).
 */
export function computeBestAlignmentOffsetSamples(
  masterMono: Float64Array,
  stemsMonoList: Float64Array[],
  maxLag = 256,
): { bestLagSamples: number; correlationScore: number; residualRmsDb: number } {
  const len = masterMono.length;
  if (len === 0 || stemsMonoList.length === 0) {
    return { bestLagSamples: 0, correlationScore: 0, residualRmsDb: 0 };
  }

  const sumMono = new Float64Array(len);
  for (const stem of stemsMonoList) {
    const n = Math.min(len, stem.length);
    for (let i = 0; i < n; i++) {
      sumMono[i]! += stem[i]!;
    }
  }

  // Subsample stride for fast correlation if track is long, while preserving exact sample lag window around peak
  const stride = len > 96000 ? Math.floor(len / 48000) : 1;
  let bestLag = 0;
  let bestDot = -Infinity;
  let masterEnergy = 0;
  let sumEnergy = 0;

  for (let i = maxLag; i < len - maxLag; i += stride) {
    masterEnergy += masterMono[i]! * masterMono[i]!;
    sumEnergy += sumMono[i]! * sumMono[i]!;
  }

  for (let lag = -maxLag; lag <= maxLag; lag++) {
    let dot = 0;
    for (let i = maxLag; i < len - maxLag; i += stride) {
      dot += masterMono[i]! * sumMono[i + lag]!;
    }
    if (dot > bestDot) {
      bestDot = dot;
      bestLag = lag;
    }
  }

  const denom = Math.sqrt(masterEnergy * sumEnergy);
  const correlationScore = denom > 0 ? bestDot / denom : 0;

  let residualSq = 0;
  for (let i = 0; i < len; i++) {
    const diff = masterMono[i]! - sumMono[i]!;
    residualSq += diff * diff;
  }
  const residualRms = Math.sqrt(residualSq / len);
  const residualRmsDb = residualRms > 0 ? 20 * Math.log10(residualRms) : -120;

  return {
    bestLagSamples: bestLag,
    correlationScore: Number(correlationScore.toFixed(5)),
    residualRmsDb: Number(residualRmsDb.toFixed(2)),
  };
}

export function encodeStereo16BitWav(
  left: Float32Array,
  right: Float32Array,
  sampleRate = 48000,
): Uint8Array {
  const frameCount = Math.min(left.length, right.length);
  const dataSize = frameCount * 4;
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
  view.setUint16(22, 2, true); // Stereo
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  let pos = 44;
  for (let i = 0; i < frameCount; i++) {
    const cl = Math.max(-0.98, Math.min(0.98, left[i]!));
    const cr = Math.max(-0.98, Math.min(0.98, right[i]!));
    view.setInt16(pos, Math.round(cl * 32767), true);
    view.setInt16(pos + 2, Math.round(cr * 32767), true);
    pos += 4;
  }

  return new Uint8Array(buf);
}

/**
 * Pure algorithmic synthesizer to render clean, zero-offset 48kHz stereo demo stems & master
 * directly from an OmpProject (100% Own-Original / zero external sample copyright risk per ADR #8.2).
 */
export function synthesizeDemoReleaseFromProject(
  project: OmpProject,
  sampleRate = 48000,
): {
  masterWav: Uint8Array;
  stems: Array<{ fileName: string; role: "drums" | "bass" | "harmony" | "melody"; wav: Uint8Array }>;
} {
  const totalTicks = project.sections.reduce((acc, s) => {
    const beats = s.timeSignature[0] * (4 / s.timeSignature[1]);
    return acc + Math.round(project.ppq * beats) * s.barCount;
  }, 0);
  // Cap demo synthesis length to max 20s so disk footprint stays tiny & snappy, or exact song duration
  const songSec = Math.min(24, (totalTicks / project.ppq) * (60 / project.bpm));
  const frames = Math.max(sampleRate, Math.floor(songSec * sampleRate));

  const drumsL = new Float32Array(frames);
  const drumsR = new Float32Array(frames);
  const bassL = new Float32Array(frames);
  const bassR = new Float32Array(frames);
  const harmL = new Float32Array(frames);
  const harmR = new Float32Array(frames);
  const melL = new Float32Array(frames);
  const melR = new Float32Array(frames);

  const tickToSample = (tick: number) =>
    Math.floor(((tick / project.ppq) * (60 / project.bpm)) * sampleRate);

  const midiToHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

  // 1. Synthesize Drums from explicit drums layer notes (or fallback beat groove when empty)
  const drumsNotes = project.layers.find((l) => l.role === "drums")?.notes ?? [];
  if (drumsNotes.length > 0) {
    for (const n of drumsNotes) {
      const startS = tickToSample(n.startTick);
      if (startS >= frames) continue;
      const vel = n.velocity / 127;
      const isKick = n.midi === 35 || n.midi === 36;
      const isSnare = n.midi === 38 || n.midi === 40;
      const durS = Math.min(frames - startS, Math.floor(sampleRate * (isKick ? 0.16 : isSnare ? 0.12 : 0.06)));
      for (let i = 0; i < durS; i++) {
        const tSec = i / sampleRate;
        let s = 0;
        if (isKick) {
          const env = Math.exp(-tSec * 22);
          const freq = 52 + 100 * Math.exp(-tSec * 40);
          s = Math.sin(2 * Math.PI * freq * tSec) * env * 0.22 * vel;
        } else if (isSnare) {
          const env = Math.exp(-tSec * 28);
          const body = Math.sin(2 * Math.PI * 195 * tSec);
          const buzz = Math.sin(2 * Math.PI * 1470 * tSec + Math.sin(2 * Math.PI * 310 * tSec));
          s = (0.65 * body + 0.35 * buzz) * env * 0.14 * vel;
        } else {
          const env = Math.exp(-tSec * 65);
          const metallic = Math.sin(2 * Math.PI * 4200 * tSec) + 0.6 * Math.sin(2 * Math.PI * 6350 * tSec);
          s = metallic * env * 0.05 * vel;
        }
        drumsL[startS + i]! += s;
        drumsR[startS + i]! += s;
      }
    }
  } else {
    const beatTicks = project.ppq;
    for (let t = 0; t < totalTicks; t += beatTicks) {
      const startS = tickToSample(t);
      if (startS >= frames) break;
      const isKick = (t / beatTicks) % 2 === 0;
      const durS = Math.min(frames - startS, Math.floor(sampleRate * 0.14));
      for (let i = 0; i < durS; i++) {
        const env = Math.exp((-i / sampleRate) * (isKick ? 22 : 45));
        const freq = isKick ? 55 + 95 * Math.exp((-i / sampleRate) * 40) : 320;
        const s = Math.sin(2 * Math.PI * freq * (i / sampleRate)) * env * (isKick ? 0.22 : 0.08);
        drumsL[startS + i]! += s;
        drumsR[startS + i]! += s;
      }
    }
  }

  // 2. Synthesize Bass & Harmony from explicit layer notes (or fallback from chord track when empty)
  const bassNotes = project.layers.find((l) => l.role === "bass")?.notes ?? [];
  const harmonyNotes = project.layers.find((l) => l.role === "harmony")?.notes ?? [];

  if (bassNotes.length > 0) {
    for (const n of bassNotes) {
      const startS = tickToSample(n.startTick);
      const endS = Math.min(frames, tickToSample(n.startTick + n.durationTicks));
      if (startS >= frames) continue;
      const hz = midiToHz(n.midi);
      const gain = (n.velocity / 127) * 0.2;
      for (let i = startS; i < endS; i++) {
        const rel = (i - startS) / sampleRate;
        const rem = (endS - i) / sampleRate;
        const env = Math.min(1, rel / 0.015) * Math.min(1, rem / 0.02) * Math.exp(-rel * 1.1);
        const bVal = (Math.sin(2 * Math.PI * hz * rel) + 0.15 * Math.sin(4 * Math.PI * hz * rel)) * env * gain;
        bassL[i]! += bVal;
        bassR[i]! += bVal;
      }
    }
  }

  if (harmonyNotes.length > 0) {
    harmonyNotes.forEach((n, idx) => {
      const startS = tickToSample(n.startTick);
      const endS = Math.min(frames, tickToSample(n.startTick + n.durationTicks));
      if (startS >= frames) return;
      const hz = midiToHz(n.midi);
      const gain = (n.velocity / 127) * 0.055;
      const panL = idx % 2 === 0 ? 1.05 : 0.92;
      const panR = idx % 2 === 0 ? 0.92 : 1.05;
      for (let i = startS; i < endS; i++) {
        const rel = (i - startS) / sampleRate;
        const rem = (endS - i) / sampleRate;
        const env = Math.min(1, rel / 0.04) * Math.min(1, rem / 0.04) * Math.exp(-rel * 0.65);
        const val = Math.sin(2 * Math.PI * hz * rel) * env * gain;
        harmL[i]! += val * panL;
        harmR[i]! += val * panR;
      }
    });
  }

  if (bassNotes.length === 0 || harmonyNotes.length === 0) {
    const rootMap: Record<string, number> = {
      C: 48, "C#": 49, Db: 49, D: 50, "D#": 51, Eb: 51, E: 52, F: 53,
      "F#": 54, Gb: 54, G: 55, "G#": 56, Ab: 56, A: 57, "A#": 58, Bb: 58, B: 59,
    };

    for (const ch of project.chords) {
      const startS = tickToSample(ch.startTick);
      const endS = Math.min(frames, tickToSample(ch.startTick + ch.durationTicks));
      if (startS >= frames) continue;
      const rootMatch = ch.symbol.match(/^[A-G][b#]?/)?.[0] ?? "C";
      const bassMidi = (rootMap[rootMatch] ?? 48) - 12;
      const isMinor = ch.symbol.includes("m") && !ch.symbol.includes("maj");
      const triad = [bassMidi + 12, bassMidi + 12 + (isMinor ? 3 : 4), bassMidi + 19];

      const bHz = midiToHz(bassMidi);
      const cHz0 = midiToHz(triad[0]!);
      const cHz1 = midiToHz(triad[1]!);
      const cHz2 = midiToHz(triad[2]!);

      for (let i = startS; i < endS; i++) {
        const rel = (i - startS) / sampleRate;
        if (bassNotes.length === 0) {
          const env = Math.min(1, rel / 0.015) * Math.exp(-rel * 1.1);
          const bVal = Math.sin(2 * Math.PI * bHz * rel) * env * 0.2;
          bassL[i]! += bVal;
          bassR[i]! += bVal;
        }
        if (harmonyNotes.length === 0) {
          const padEnv = Math.min(1, rel / 0.04) * Math.exp(-rel * 0.65);
          const hValL = (Math.sin(2 * Math.PI * cHz0 * rel) + Math.sin(2 * Math.PI * cHz1 * rel)) * padEnv * 0.08;
          const hValR = (Math.sin(2 * Math.PI * cHz1 * rel) + Math.sin(2 * Math.PI * cHz2 * rel)) * padEnv * 0.08;
          harmL[i]! += hValL;
          harmR[i]! += hValR;
        }
      }
    }
  }

  // 3. Synthesize Lead Melody from melody layer notes
  const melodyNotes = project.layers.find((l) => l.role === "melody")?.notes ?? [];
  for (const n of melodyNotes) {
    const startS = tickToSample(n.startTick);
    const endS = Math.min(frames, tickToSample(n.startTick + n.durationTicks));
    if (startS >= frames) continue;
    const hz = midiToHz(n.midi);
    const gain = (n.velocity / 127) * 0.22;
    for (let i = startS; i < endS; i++) {
      const rel = (i - startS) / sampleRate;
      const rem = (endS - i) / sampleRate;
      const env = Math.min(1, rel / 0.01) * Math.min(1, rem / 0.02) * Math.exp(-rel * 0.45);
      const val = (Math.sin(2 * Math.PI * hz * rel) + 0.25 * Math.sin(4 * Math.PI * hz * rel)) * env * gain;
      melL[i]! += val * 0.95;
      melR[i]! += val * 1.05;
    }
  }

  const masterL = new Float32Array(frames);
  const masterR = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    masterL[i] = drumsL[i]! + bassL[i]! + harmL[i]! + melL[i]!;
    masterR[i] = drumsR[i]! + bassR[i]! + harmR[i]! + melR[i]!;
  }

  return {
    masterWav: encodeStereo16BitWav(masterL, masterR, sampleRate),
    stems: [
      { fileName: "01-drums.wav", role: "drums", wav: encodeStereo16BitWav(drumsL, drumsR, sampleRate) },
      { fileName: "02-bass.wav", role: "bass", wav: encodeStereo16BitWav(bassL, bassR, sampleRate) },
      { fileName: "03-harmony.wav", role: "harmony", wav: encodeStereo16BitWav(harmL, harmR, sampleRate) },
      { fileName: "04-melody.wav", role: "melody", wav: encodeStereo16BitWav(melL, melR, sampleRate) },
    ],
  };
}
