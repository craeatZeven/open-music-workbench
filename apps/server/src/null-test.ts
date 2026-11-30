import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { extractWavDataChunk } from "./wav-utils.js";

const execFileAsync = promisify(execFile);

export interface ArdourBinaryStatus {
  available: boolean;
  binaryName: string | null;
  versionLine: string | null;
}

export interface NullTestResult {
  comparedAt: string;
  comparisonMode: "rerendered-master-vs-master" | "summed-stems-vs-master";
  thresholdDb: number;
  frameCountMatched: boolean;
  formatMatched: boolean;
  residualRmsDb: number;
  residualPeakDb: number;
  reproduciblePassed: boolean;
  ardourBinary: ArdourBinaryStatus;
  notes: string[];
}

interface DecodedChannels {
  sampleRate: number;
  numChannels: number;
  bitsPerSample: number;
  audioFormat: number;
  frameCount: number;
  channels: Float64Array[];
}

function decodeWavPerChannel(bytes: Uint8Array): DecodedChannels {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let audioFormat = 1;
  let numChannels = 2;
  let sampleRate = 48000;
  let bitsPerSample = 16;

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
      break;
    }
    offset = start + chunkSize + (chunkSize % 2);
  }

  const dataSlice = extractWavDataChunk(bytes);
  if (!dataSlice) throw new Error("Missing WAV data chunk for Null Test");

  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const frameCount = Math.floor(dataSlice.byteLength / blockAlign);
  const dv = new DataView(dataSlice.buffer, dataSlice.byteOffset, dataSlice.byteLength);

  const channels = Array.from({ length: numChannels }, () => new Float64Array(frameCount));
  for (let i = 0; i < frameCount; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const pos = i * blockAlign + ch * bytesPerSample;
      let val = 0;
      if (audioFormat === 3 && bitsPerSample === 32) {
        val = dv.getFloat32(pos, true);
      } else if (bitsPerSample === 16) {
        val = dv.getInt16(pos, true) / 32768;
      } else if (bitsPerSample === 24) {
        const b0 = dataSlice[pos]!;
        const b1 = dataSlice[pos + 1]!;
        const b2 = dataSlice[pos + 2]!;
        val = (((b2 << 24) | (b1 << 16) | (b0 << 8)) >> 8) / 8388608;
      } else if (bitsPerSample === 32) {
        val = dv.getInt32(pos, true) / 2147483648;
      }
      channels[ch]![i] = val;
    }
  }

  return { sampleRate, numChannels, bitsPerSample, audioFormat, frameCount, channels };
}

/**
 * Performs per-channel sample-by-sample Phase-Inversion Null Test (`ref + (-candidate)`).
 * Passes when format & frameCount match and residual RMS <= thresholdDb (default -60 dBFS).
 */
export function runPhaseInversionNullTest(
  referenceWavBytes: Uint8Array,
  candidateWavBytes: Uint8Array,
  options?: {
    thresholdDb?: number;
    comparisonMode?: NullTestResult["comparisonMode"];
    ardourBinary?: ArdourBinaryStatus;
  },
): NullTestResult {
  const thresholdDb = options?.thresholdDb ?? -60;
  const mode = options?.comparisonMode ?? "rerendered-master-vs-master";
  const ardourBinary = options?.ardourBinary ?? {
    available: false,
    binaryName: null,
    versionLine: null,
  };

  const ref = decodeWavPerChannel(referenceWavBytes);
  const cand = decodeWavPerChannel(candidateWavBytes);

  const formatMatched =
    ref.sampleRate === cand.sampleRate && ref.numChannels === cand.numChannels;
  const frameCountMatched = ref.frameCount === cand.frameCount;
  const notes: string[] = [];

  if (!formatMatched) {
    notes.push(
      `采样率或声道数不匹配 (${ref.sampleRate}Hz/${ref.numChannels}ch vs ${cand.sampleRate}Hz/${cand.numChannels}ch)。`,
    );
  }
  if (!frameCountMatched) {
    notes.push(`总采样帧数不匹配 (${ref.frameCount} vs ${cand.frameCount})。`);
  }

  const compareFrames = Math.min(ref.frameCount, cand.frameCount);
  const compareChannels = Math.min(ref.numChannels, cand.numChannels);
  let sumSq = 0;
  let peakDiff = 0;
  const totalCompared = Math.max(1, compareFrames * compareChannels);

  for (let ch = 0; ch < compareChannels; ch++) {
    const rArr = ref.channels[ch]!;
    const cArr = cand.channels[ch]!;
    for (let i = 0; i < compareFrames; i++) {
      const diff = rArr[i]! - cArr[i]!;
      sumSq += diff * diff;
      const a = Math.abs(diff);
      if (a > peakDiff) peakDiff = a;
    }
  }

  const rms = Math.sqrt(sumSq / totalCompared);
  const residualRmsDb = rms > 0 ? Number((20 * Math.log10(rms)).toFixed(2)) : -140;
  const residualPeakDb = peakDiff > 0 ? Number((20 * Math.log10(peakDiff)).toFixed(2)) : -140;

  const reproduciblePassed =
    formatMatched && frameCountMatched && residualRmsDb <= thresholdDb;

  if (reproduciblePassed) {
    notes.push(`反相抵消残差 RMS (${residualRmsDb} dBFS) 低于工程容差阈值 (${thresholdDb} dBFS)，复现验证通过。`);
  } else if (formatMatched && frameCountMatched) {
    notes.push(
      `反相抵消残差 RMS (${residualRmsDb} dBFS) 高于容差阈值 (${thresholdDb} dBFS)，疑似存在未固定随机种子调制、非线性母带处理或插件版本差异。`,
    );
  }

  return {
    comparedAt: new Date().toISOString(),
    comparisonMode: mode,
    thresholdDb,
    frameCountMatched,
    formatMatched,
    residualRmsDb,
    residualPeakDb,
    reproduciblePassed,
    ardourBinary,
    notes,
  };
}

export async function detectArdourBinary(): Promise<ArdourBinaryStatus> {
  const candidates = ["ardour8-lua", "ardour8", "ardour7", "ardour"];
  for (const bin of candidates) {
    try {
      const { stdout, stderr } = await execFileAsync(bin, ["--version"], { timeout: 5000 });
      const line = (stdout || stderr).split(/\r?\n/)[0]?.trim() ?? bin;
      return { available: true, binaryName: bin, versionLine: line };
    } catch {
      // continue
    }
  }
  return { available: false, binaryName: null, versionLine: null };
}

/**
 * Generates an Ardour 7/8 Lua headless export helper script (`headless-rerender.lua`)
 * ready for P2-6 real-machine verification once Ardour is installed on the host.
 */
export function generateArdourHeadlessLuaScript(outputWavAbsoluteOrRelPath: string): string {
  const safePath = outputWavAbsoluteOrRelPath.replace(/\\/g, "/");
  return [
    `-- Auto-generated by Open Music Workbench (Phase 2 Reproducibility Verifier)`,
    `-- Usage with Ardour Lua CLI: ardour8-lua <session-dir> headless-rerender.lua`,
    `ardour { ["type"] = "Snippet", name = "OMP Headless Null-Test Rerender" }`,
    `function factory () return function ()`,
    `  assert(Session, "Ardour Session handle must be loaded")`,
    `  local start_pos = Session:current_start_sample()`,
    `  local end_pos = Session:current_end_sample()`,
    `  print(string.format("[OMP-Repro] Exporting session range %d..%d to %s", start_pos, end_pos, "${safePath}"))`,
    `  Session:engine_audio_export("${safePath}")`,
    `end end`,
    "",
  ].join("\n");
}
