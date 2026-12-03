/**
 * Pure zero-dependency MIT SoundFont 2.04 (.sf2) RIFF binary parser & WebAudio sample zone player.
 * Allows users to drag-and-drop ANY free .sf2 soundfont directly into the browser (both local
 * and static GitHub Pages) and play/export it in both real-time WebAudio and 48kHz OfflineAudioContext WAV!
 */

export interface Sf2Zone {
  loKey: number;
  hiKey: number;
  loVel: number;
  hiVel: number;
  sampleIndex: number;
  rootKey: number;
  tuneCents: number;
  loopMode: number; // 0 = no loop, 1 = continuous loop, 3 = loop until release
  releaseSec: number;
}

export interface Sf2PresetInfo {
  presetIndex: number;
  bank: number;
  program: number;
  name: string;
  zones: Sf2Zone[];
}

export interface Sf2SampleHeader {
  name: string;
  start: number;
  end: number;
  startLoop: number;
  endLoop: number;
  sampleRate: number;
  originalPitch: number;
  pitchCorrection: number;
  sampleType: number;
}

export interface LoadedSf2Bank {
  id: string;
  name: string;
  fileName: string;
  presets: Sf2PresetInfo[];
  samples: Sf2SampleHeader[];
  pcmInt16: Int16Array;
}

const loadedSf2Banks = new Map<string, LoadedSf2Bank>();
const sf2AudioBufferCache = new Map<string, AudioBuffer>();

function readAscii(view: DataView, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length; i++) {
    const ch = view.getUint8(offset + i);
    if (ch === 0) break;
    out += String.fromCharCode(ch);
  }
  return out.trim();
}

function readFourCC(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

interface RawChunk {
  id: string;
  offset: number;
  size: number;
}

function scanSubChunks(view: DataView, start: number, end: number): RawChunk[] {
  const chunks: RawChunk[] = [];
  let pos = start;
  while (pos + 8 <= end) {
    const id = readFourCC(view, pos);
    const size = view.getUint32(pos + 4, true);
    const dataStart = pos + 8;
    const clampedSize = Math.min(size, Math.max(0, end - dataStart));
    chunks.push({ id, offset: dataStart, size: clampedSize });
    pos = dataStart + size + (size % 2);
  }
  return chunks;
}

function timecentsToSeconds(tc: number): number {
  const sec = Math.pow(2, tc / 1200);
  return Math.max(0.04, Math.min(3.0, sec));
}

/**
 * Parses a standard RIFF SoundFont 2.x (.sf2) binary into presets, key/velocity zones, and 16-bit PCM data.
 */
export function parseSoundFont2(bytes: Uint8Array, fileName = "custom.sf2"): LoadedSf2Bank {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 64 || readFourCC(view, 0) !== "RIFF" || readFourCC(view, 8) !== "sfbk") {
    throw new Error("不是有效的 SoundFont 2 (.sf2) 文件（缺少 RIFF/sfbk 文件头）。");
  }

  let bankName = fileName.replace(/\.sf2$/i, "");
  let pcmInt16: Int16Array | null = null;
  const pdtaMap = new Map<string, RawChunk>();

  const topChunks = scanSubChunks(view, 12, bytes.byteLength);
  for (const ch of topChunks) {
    if (ch.id !== "LIST" || ch.size < 4) continue;
    const listType = readFourCC(view, ch.offset);
    const subChunks = scanSubChunks(view, ch.offset + 4, ch.offset + ch.size);

    if (listType === "INFO") {
      const inam = subChunks.find((s) => s.id === "INAM");
      if (inam) {
        const parsedName = readAscii(view, inam.offset, inam.size);
        if (parsedName) bankName = parsedName;
      }
    } else if (listType === "sdta") {
      const smpl = subChunks.find((s) => s.id === "smpl");
      if (smpl) {
        const sampleCount = Math.floor(smpl.size / 2);
        const alignedBytes = bytes.slice(smpl.offset, smpl.offset + sampleCount * 2);
        pcmInt16 = new Int16Array(alignedBytes.buffer, alignedBytes.byteOffset, sampleCount);
      }
    } else if (listType === "pdta") {
      for (const s of subChunks) pdtaMap.set(s.id, s);
    }
  }

  if (!pcmInt16 || pcmInt16.length === 0) {
    throw new Error("SF2 文件中未找到音频采样数据（sdta/smpl）。");
  }

  const phdrChunk = pdtaMap.get("phdr");
  const pbagChunk = pdtaMap.get("pbag");
  const pgenChunk = pdtaMap.get("pgen");
  const instChunk = pdtaMap.get("inst");
  const ibagChunk = pdtaMap.get("ibag");
  const igenChunk = pdtaMap.get("igen");
  const shdrChunk = pdtaMap.get("shdr");

  if (!phdrChunk || !pbagChunk || !pgenChunk || !instChunk || !ibagChunk || !igenChunk || !shdrChunk) {
    throw new Error("SF2 文件缺少必需的预设表（pdta）。");
  }

  // 1. Parse Sample Headers (46 bytes each, last record is EOS)
  const shdrCount = Math.max(0, Math.floor(shdrChunk.size / 46) - 1);
  const samples: Sf2SampleHeader[] = [];
  for (let i = 0; i < shdrCount; i++) {
    const off = shdrChunk.offset + i * 46;
    samples.push({
      name: readAscii(view, off, 20),
      start: view.getUint32(off + 20, true),
      end: view.getUint32(off + 24, true),
      startLoop: view.getUint32(off + 28, true),
      endLoop: view.getUint32(off + 32, true),
      sampleRate: view.getUint32(off + 36, true) || 44100,
      originalPitch: view.getUint8(off + 40),
      pitchCorrection: view.getInt8(off + 41),
      sampleType: view.getUint16(off + 44, true),
    });
  }

  const parseBags = (bagChunk: RawChunk) => {
    const count = Math.floor(bagChunk.size / 4);
    const out: number[] = [];
    for (let i = 0; i < count; i++) {
      out.push(view.getUint16(bagChunk.offset + i * 4, true));
    }
    return out;
  };

  const parseGens = (genChunk: RawChunk) => {
    const count = Math.floor(genChunk.size / 4);
    const out: Array<{ op: number; u16: number; i16: number; lo: number; hi: number }> = [];
    for (let i = 0; i < count; i++) {
      const off = genChunk.offset + i * 4;
      out.push({
        op: view.getUint16(off, true),
        u16: view.getUint16(off + 2, true),
        i16: view.getInt16(off + 2, true),
        lo: view.getUint8(off + 2),
        hi: view.getUint8(off + 3),
      });
    }
    return out;
  };

  const pbags = parseBags(pbagChunk);
  const pgens = parseGens(pgenChunk);
  const ibags = parseBags(ibagChunk);
  const igens = parseGens(igenChunk);

  // 2. Parse Instruments (22 bytes each, last is EOI)
  const instCount = Math.max(0, Math.floor(instChunk.size / 22) - 1);
  const instZones: Sf2Zone[][] = [];

  for (let i = 0; i < instCount; i++) {
    const off = instChunk.offset + i * 22;
    const bagStart = view.getUint16(off + 20, true);
    const bagEnd = view.getUint16(off + 22 + 20, true);
    const zones: Sf2Zone[] = [];

    let globalLoKey = 0;
    let globalHiKey = 127;
    let globalLoVel = 0;
    let globalHiVel = 127;
    let globalLoopMode = 0;
    let globalReleaseSec = 0.35;
    let globalCoarse = 0;
    let globalFine = 0;
    let globalRootOverride = -1;

    for (let b = bagStart; b < bagEnd && b + 1 < ibags.length; b++) {
      const gStart = ibags[b]!;
      const gEnd = ibags[b + 1]!;
      let sampleIndex = -1;
      let loKey = globalLoKey;
      let hiKey = globalHiKey;
      let loVel = globalLoVel;
      let hiVel = globalHiVel;
      let loopMode = globalLoopMode;
      let releaseSec = globalReleaseSec;
      let coarse = globalCoarse;
      let fine = globalFine;
      let rootOverride = globalRootOverride;

      for (let g = gStart; g < gEnd && g < igens.length; g++) {
        const gen = igens[g]!;
        if (gen.op === 43) {
          loKey = gen.lo;
          hiKey = gen.hi;
        } else if (gen.op === 44) {
          loVel = gen.lo;
          hiVel = gen.hi;
        } else if (gen.op === 54) {
          loopMode = gen.u16 & 0x3;
        } else if (gen.op === 38) {
          releaseSec = timecentsToSeconds(gen.i16);
        } else if (gen.op === 51) {
          coarse = gen.i16;
        } else if (gen.op === 52) {
          fine = gen.i16;
        } else if (gen.op === 58 && gen.i16 >= 0 && gen.i16 <= 127) {
          rootOverride = gen.i16;
        } else if (gen.op === 53) {
          sampleIndex = gen.u16;
        }
      }

      if (sampleIndex < 0 && b === bagStart) {
        // Global instrument zone
        globalLoKey = loKey;
        globalHiKey = hiKey;
        globalLoVel = loVel;
        globalHiVel = hiVel;
        globalLoopMode = loopMode;
        globalReleaseSec = releaseSec;
        globalCoarse = coarse;
        globalFine = fine;
        globalRootOverride = rootOverride;
      } else if (sampleIndex >= 0 && sampleIndex < samples.length) {
        const sh = samples[sampleIndex]!;
        // Skip right-channel linked duplicate in mono zone selection to keep polyphony clean
        if (sh.sampleType === 2) continue;
        const rootKey =
          rootOverride >= 0
            ? rootOverride
            : sh.originalPitch >= 0 && sh.originalPitch <= 127
              ? sh.originalPitch
              : 60;
        zones.push({
          loKey,
          hiKey,
          loVel,
          hiVel,
          sampleIndex,
          rootKey,
          tuneCents: coarse * 100 + fine + sh.pitchCorrection,
          loopMode,
          releaseSec,
        });
      }
    }
    instZones.push(zones);
  }

  // 3. Parse Preset Headers (38 bytes each, last is EOP)
  const phdrCount = Math.max(0, Math.floor(phdrChunk.size / 38) - 1);
  const presets: Sf2PresetInfo[] = [];
  for (let i = 0; i < phdrCount; i++) {
    const off = phdrChunk.offset + i * 38;
    const name = readAscii(view, off, 20) || `Preset ${i + 1}`;
    const program = view.getUint16(off + 20, true);
    const bank = view.getUint16(off + 22, true);
    const bagStart = view.getUint16(off + 24, true);
    const bagEnd = view.getUint16(off + 38 + 24, true);
    const zones: Sf2Zone[] = [];

    for (let b = bagStart; b < bagEnd && b + 1 < pbags.length; b++) {
      const gStart = pbags[b]!;
      const gEnd = pbags[b + 1]!;
      let instIdx = -1;
      let pLoKey = 0;
      let pHiKey = 127;

      for (let g = gStart; g < gEnd && g < pgens.length; g++) {
        const gen = pgens[g]!;
        if (gen.op === 43) {
          pLoKey = gen.lo;
          pHiKey = gen.hi;
        } else if (gen.op === 41) {
          instIdx = gen.u16;
        }
      }

      if (instIdx >= 0 && instIdx < instZones.length) {
        for (const z of instZones[instIdx]!) {
          const lo = Math.max(z.loKey, pLoKey);
          const hi = Math.min(z.hiKey, pHiKey);
          if (lo <= hi) {
            zones.push({ ...z, loKey: lo, hiKey: hi });
          }
        }
      }
    }

    if (zones.length > 0) {
      presets.push({
        presetIndex: presets.length,
        bank,
        program,
        name,
        zones,
      });
    }
  }

  if (presets.length === 0) {
    throw new Error("SF2 文件中未解析到可演奏的预设乐器。");
  }

  const bankId = `bank-${Date.now().toString(36).slice(-5)}`;
  return {
    id: bankId,
    name: bankName,
    fileName,
    presets,
    samples,
    pcmInt16,
  };
}

export async function registerSf2File(file: File): Promise<LoadedSf2Bank> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const bank = parseSoundFont2(buf, file.name);
  loadedSf2Banks.set(bank.id, bank);
  return bank;
}

export function listLoadedSf2Banks(): LoadedSf2Bank[] {
  return [...loadedSf2Banks.values()];
}

export function removeLoadedSf2Bank(bankId: string): void {
  loadedSf2Banks.delete(bankId);
  for (const key of [...sf2AudioBufferCache.keys()]) {
    if (key.startsWith(`${bankId}:`)) sf2AudioBufferCache.delete(key);
  }
}

export function formatSf2InstrumentId(bankId: string, presetIndex: number): string {
  return `sf2:${bankId}:${presetIndex}`;
}

export function getSf2PresetLabel(instrumentId: string): string | null {
  if (!instrumentId.startsWith("sf2:")) return null;
  const [, bankId, idxStr] = instrumentId.split(":");
  const bank = bankId ? loadedSf2Banks.get(bankId) : undefined;
  const preset = bank?.presets[Number(idxStr)];
  if (!bank || !preset) return null;
  return `${preset.name} (${bank.name})`;
}

/**
 * Resolves a matching SF2 sample zone for `(instrumentId, midi, velocity)` and creates/caches
 * a WebAudio `AudioBuffer` ready for playback on either `AudioContext` or `OfflineAudioContext`.
 */
export function resolveSf2SampleForNote(
  ctx: BaseAudioContext,
  instrumentId: string,
  midi: number,
  velocity: number,
): {
  buffer: AudioBuffer;
  playbackRate: number;
  loop: boolean;
  loopStartSec: number;
  loopEndSec: number;
  releaseSec: number;
} | null {
  if (!instrumentId.startsWith("sf2:")) return null;
  const [, bankId, idxStr] = instrumentId.split(":");
  if (!bankId) return null;
  const bank = loadedSf2Banks.get(bankId);
  if (!bank) return null;
  const preset = bank.presets[Number(idxStr)];
  if (!preset || preset.zones.length === 0) return null;

  let chosen =
    preset.zones.find(
      (z) => midi >= z.loKey && midi <= z.hiKey && velocity >= z.loVel && velocity <= z.hiVel,
    ) ?? preset.zones.find((z) => midi >= z.loKey && midi <= z.hiKey);

  if (!chosen) {
    // Pick zone with nearest key range
    let bestDist = Infinity;
    for (const z of preset.zones) {
      const dist = midi < z.loKey ? z.loKey - midi : midi > z.hiKey ? midi - z.hiKey : 0;
      if (dist < bestDist) {
        bestDist = dist;
        chosen = z;
      }
    }
  }
  if (!chosen) return null;

  const sh = bank.samples[chosen.sampleIndex];
  if (!sh || sh.end <= sh.start) return null;

  const cacheKey = `${bankId}:${chosen.sampleIndex}`;
  let audioBuf = sf2AudioBufferCache.get(cacheKey);
  if (!audioBuf) {
    const start = Math.max(0, Math.min(bank.pcmInt16.length, sh.start));
    const end = Math.max(start + 1, Math.min(bank.pcmInt16.length, sh.end));
    const length = end - start;
    const sampleRate = Math.max(8000, Math.min(96000, sh.sampleRate || 44100));
    audioBuf = ctx.createBuffer(1, length, sampleRate);
    const chData = audioBuf.getChannelData(0);
    for (let i = 0; i < length; i++) {
      chData[i] = (bank.pcmInt16[start + i] ?? 0) / 32768;
    }
    sf2AudioBufferCache.set(cacheKey, audioBuf);
  }

  const centsDiff = (midi - chosen.rootKey) * 100 + chosen.tuneCents;
  const playbackRate = Math.max(0.12, Math.min(8, Math.pow(2, centsDiff / 1200)));
  const sr = sh.sampleRate || 44100;
  const loop = (chosen.loopMode === 1 || chosen.loopMode === 3) && sh.endLoop > sh.startLoop + 16;
  const loopStartSec = loop ? Math.max(0, (sh.startLoop - sh.start) / sr) : 0;
  const loopEndSec = loop ? Math.max(loopStartSec + 0.005, (sh.endLoop - sh.start) / sr) : 0;

  return {
    buffer: audioBuf,
    playbackRate,
    loop,
    loopStartSec,
    loopEndSec,
    releaseSec: chosen.releaseSec,
  };
}
