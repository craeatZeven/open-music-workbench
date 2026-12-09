/**
 * Pure zero-dependency MIT SFZ 1.0/2.0 parser, multi-zone/multi-velocity sample matcher,
 * and AudioWorklet/COOP-COEP cross-origin isolation diagnostic (Phase 4 WASM SFZ foundation).
 * Enables local `.sfz` + `.wav/.ogg/.flac` open orchestral/piano libraries (VSCO 2 CE, VCSL,
 * Salamander Grand Piano, Virtual Playing Orchestra) to preview & export WAV right in the browser.
 */

export interface SfzRegion {
  sample: string;
  normalizedSamplePath: string;
  loKey: number;
  hiKey: number;
  rootKey: number;
  loVel: number;
  hiVel: number;
  tuneCents: number;
  volumeDb: number;
  pan: number;
  releaseSec: number;
  loopMode: "no_loop" | "one_shot" | "loop_continuous" | "loop_sustain";
  loopStart?: number;
  loopEnd?: number;
}

export interface ParsedSfzInstrument {
  name: string;
  defaultPath: string;
  regions: SfzRegion[];
  macros: Record<string, string>;
  uniqueSamplePaths: string[];
}

export interface LoadedSfzInstrument extends ParsedSfzInstrument {
  id: string;
  fileName: string;
  loadedSampleCount: number;
  missingSamplePaths: string[];
  buffersByPath: Map<string, AudioBuffer>;
}

export interface MatchedSfzZone {
  region: SfzRegion;
  playbackRate: number;
  gainScale: number;
  releaseSec: number;
}

export interface AudioWorkletIsolationStatus {
  crossOriginIsolated: boolean;
  hasSharedArrayBuffer: boolean;
  hasAudioWorklet: boolean;
  wasmSfizzReady: boolean;
  hint: string;
}

const loadedSfzInstruments = new Map<string, LoadedSfzInstrument>();

const NOTE_NAME_SEMITONES: Record<string, number> = {
  c: 0,
  "c#": 1,
  db: 1,
  d: 2,
  "d#": 3,
  eb: 3,
  e: 4,
  f: 5,
  "f#": 6,
  gb: 6,
  g: 7,
  "g#": 8,
  ab: 8,
  a: 9,
  "a#": 10,
  bb: 10,
  b: 11,
};

/**
 * Converts an SFZ key opcode value (either numeric MIDI "60" or pitch name "c4", "f#3", "bb5")
 * into a MIDI note number [0..127]. Follows standard SFZ convention where C4 = MIDI 60.
 */
export function parseSfzKeyNumber(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const trimmed = raw.trim().toLowerCase();
  if (/^-?\d+$/.test(trimmed)) {
    return Math.max(0, Math.min(127, Number(trimmed)));
  }
  const m = trimmed.match(/^([a-g][#b]?)(-?\d)$/);
  if (!m) return fallback;
  const semi = NOTE_NAME_SEMITONES[m[1]!];
  const octave = Number(m[2]);
  if (semi === undefined || !Number.isFinite(octave)) return fallback;
  return Math.max(0, Math.min(127, (octave + 1) * 12 + semi));
}

function parseNumber(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const n = Number(raw.trim());
  return Number.isFinite(n) ? n : fallback;
}

function normalizeRelativeSamplePath(defaultPath: string, sample: string): string {
  const cleanedDefault = defaultPath.replace(/\\/g, "/").replace(/^\/+/, "");
  const cleanedSample = sample.replace(/\\/g, "/").replace(/^\/+/, "");
  const combined =
    cleanedDefault && !cleanedSample.toLowerCase().startsWith(cleanedDefault.toLowerCase())
      ? `${cleanedDefault.replace(/\/+$/, "")}/${cleanedSample}`
      : cleanedSample;
  return combined.replace(/\/+/g, "/").trim();
}

function parseOpcodeMapFromBlock(blockText: string): Record<string, string> {
  const opcodes: Record<string, string> = {};
  // Match opcode=value pairs; value runs until next whitespace followed by valid opcode_name= or end of text.
  // This safely supports spaces inside `sample=Strings/Violin C4.wav`!
  const re = /([a-zA-Z0-9_]+)=([\s\S]*?)(?=(?:\s+[a-zA-Z0-9_]+=|$))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(blockText)) !== null) {
    const key = m[1]!.toLowerCase();
    const val = m[2]!.trim();
    opcodes[key] = val;
  }
  return opcodes;
}

/**
 * Pure SFZ 1.0/2.0 text parser supporting:
 * - `//` comments & `#define $VAR value` macro substitution
 * - `<control>` (`default_path`), `<global>`, `<master>`, `<group>`, `<region>` opcode inheritance
 * - Numeric & note-name key ranges (`key`, `lokey`, `hikey`, `pitch_keycenter`)
 * - Multi-velocity layers (`lovel`, `hivel`), `tune`, `volume`, `pan`, `ampeg_release`, `loop_mode`
 */
export function parseSfzText(sfzText: string, instrumentName = "SFZ Instrument"): ParsedSfzInstrument {
  const macros: Record<string, string> = {};
  const cleanedLines: string[] = [];

  for (const rawLine of sfzText.split(/\r?\n/)) {
    const noComment = rawLine.replace(/\/\/.*$/, "").trim();
    if (!noComment) continue;

    const defMatch = noComment.match(/^#define\s+(\$[A-Za-z0-9_]+)\s+(.+)$/);
    if (defMatch) {
      macros[defMatch[1]!] = defMatch[2]!.trim();
      continue;
    }

    let expanded = noComment;
    for (const [k, v] of Object.entries(macros)) {
      if (expanded.includes(k)) {
        expanded = expanded.split(k).join(v);
      }
    }
    cleanedLines.push(expanded);
  }

  const joined = cleanedLines.join("\n");
  const headerRe = /<(control|global|master|group|region)>/gi;
  const headers: Array<{ kind: string; index: number; bodyStart: number }> = [];
  let hm: RegExpExecArray | null;
  while ((hm = headerRe.exec(joined)) !== null) {
    headers.push({
      kind: hm[1]!.toLowerCase(),
      index: hm.index,
      bodyStart: hm.index + hm[0].length,
    });
  }

  let defaultPath = "";
  let globalOps: Record<string, string> = {};
  let masterOps: Record<string, string> = {};
  let groupOps: Record<string, string> = {};
  const regions: SfzRegion[] = [];

  for (let i = 0; i < headers.length; i += 1) {
    const h = headers[i]!;
    const bodyEnd = i + 1 < headers.length ? headers[i + 1]!.index : joined.length;
    const body = joined.slice(h.bodyStart, bodyEnd).trim();
    const ops = parseOpcodeMapFromBlock(body);

    if (h.kind === "control") {
      if (ops["default_path"]) {
        defaultPath = ops["default_path"];
      }
    } else if (h.kind === "global") {
      globalOps = { ...globalOps, ...ops };
      masterOps = {};
      groupOps = {};
    } else if (h.kind === "master") {
      masterOps = { ...ops };
      groupOps = {};
    } else if (h.kind === "group") {
      groupOps = { ...ops };
    } else if (h.kind === "region") {
      const merged = { ...globalOps, ...masterOps, ...groupOps, ...ops };
      const sample = merged["sample"];
      if (!sample) continue;

      const explicitKey = merged["key"] !== undefined ? parseSfzKeyNumber(merged["key"], 60) : undefined;
      const loKey = explicitKey ?? parseSfzKeyNumber(merged["lokey"], 0);
      const hiKey = explicitKey ?? parseSfzKeyNumber(merged["hikey"], 127);
      const rootKey =
        merged["pitch_keycenter"] !== undefined
          ? parseSfzKeyNumber(merged["pitch_keycenter"], explicitKey ?? loKey)
          : (explicitKey ?? Math.round((loKey + hiKey) / 2));

      const loVel = Math.max(0, Math.min(127, Math.round(parseNumber(merged["lovel"], 0))));
      const hiVel = Math.max(0, Math.min(127, Math.round(parseNumber(merged["hivel"], 127))));
      const tuneCents = parseNumber(merged["tune"], 0);
      const volumeDb = Math.max(-48, Math.min(24, parseNumber(merged["volume"], 0)));
      const pan = Math.max(-1, Math.min(1, parseNumber(merged["pan"], 0) / 100));
      const releaseSec = Math.max(0.04, Math.min(4.0, parseNumber(merged["ampeg_release"], 0.35)));
      const rawLoop = (merged["loop_mode"] ?? "no_loop").toLowerCase();
      const loopMode: SfzRegion["loopMode"] =
        rawLoop === "loop_continuous" || rawLoop === "loop_sustain" || rawLoop === "one_shot"
          ? rawLoop
          : "no_loop";

      regions.push({
        sample,
        normalizedSamplePath: normalizeRelativeSamplePath(defaultPath, sample),
        loKey: Math.min(loKey, hiKey),
        hiKey: Math.max(loKey, hiKey),
        rootKey,
        loVel: Math.min(loVel, hiVel),
        hiVel: Math.max(loVel, hiVel),
        tuneCents,
        volumeDb,
        pan,
        releaseSec,
        loopMode,
        loopStart: merged["loop_start"] !== undefined ? parseNumber(merged["loop_start"], 0) : undefined,
        loopEnd: merged["loop_end"] !== undefined ? parseNumber(merged["loop_end"], 0) : undefined,
      });
    }
  }

  const uniqueSamplePaths = [...new Set(regions.map((r) => r.normalizedSamplePath))];
  return {
    name: instrumentName,
    defaultPath,
    regions,
    macros,
    uniqueSamplePaths,
  };
}

/**
 * Matches the best SFZ region for a given (midi, velocity) pair, computing exact pitch playbackRate
 * and amplitude gainScale. Falls back smoothly to the nearest key/velocity zone for sparse SFZ maps.
 */
export function matchSfzRegion(
  parsed: Pick<ParsedSfzInstrument, "regions">,
  midi: number,
  velocity: number,
): MatchedSfzZone | null {
  if (parsed.regions.length === 0) return null;
  const clampedVel = Math.max(1, Math.min(127, Math.round(velocity)));

  // 1. Exact key + velocity match
  const exact = parsed.regions.filter(
    (r) => midi >= r.loKey && midi <= r.hiKey && clampedVel >= r.loVel && clampedVel <= r.hiVel,
  );
  let chosen: SfzRegion | undefined = exact[0];
  if (exact.length > 1) {
    // Prefer tightest rootKey distance
    chosen = [...exact].sort((a, b) => Math.abs(a.rootKey - midi) - Math.abs(b.rootKey - midi))[0];
  }

  // 2. Fallback: exact key, nearest velocity band
  if (!chosen) {
    const keyMatches = parsed.regions.filter((r) => midi >= r.loKey && midi <= r.hiKey);
    if (keyMatches.length > 0) {
      chosen = [...keyMatches].sort((a, b) => {
        const da = Math.min(Math.abs(clampedVel - a.loVel), Math.abs(clampedVel - a.hiVel));
        const db = Math.min(Math.abs(clampedVel - b.loVel), Math.abs(clampedVel - b.hiVel));
        return da - db;
      })[0];
    }
  }

  // 3. Fallback: nearest key zone across entire instrument
  if (!chosen) {
    chosen = [...parsed.regions].sort((a, b) => {
      const da = Math.min(Math.abs(midi - a.loKey), Math.abs(midi - a.hiKey), Math.abs(midi - a.rootKey));
      const db = Math.min(Math.abs(midi - b.loKey), Math.abs(midi - b.hiKey), Math.abs(midi - b.rootKey));
      return da - db;
    })[0];
  }

  if (!chosen) return null;

  const semitoneShift = midi - chosen.rootKey + chosen.tuneCents / 100;
  const playbackRate = Math.pow(2, semitoneShift / 12);
  const gainScale = Math.pow(10, chosen.volumeDb / 20);

  return {
    region: chosen,
    playbackRate,
    gainScale,
    releaseSec: chosen.releaseSec,
  };
}

export function formatSfzInstrumentId(bankId: string): string {
  return `sfz:${bankId}`;
}

export function parseSfzInstrumentId(instrumentId?: string): string | null {
  if (!instrumentId || !instrumentId.startsWith("sfz:")) return null;
  const id = instrumentId.slice(4).trim();
  return id || null;
}

export function listLoadedSfzInstruments(): LoadedSfzInstrument[] {
  return [...loadedSfzInstruments.values()];
}

export function removeLoadedSfzInstrument(bankId: string): void {
  loadedSfzInstruments.delete(bankId);
}

export function getSfzInstrumentLabel(instrumentId?: string): string | null {
  const bankId = parseSfzInstrumentId(instrumentId);
  if (!bankId) return null;
  const inst = loadedSfzInstruments.get(bankId);
  return inst ? `${inst.name} (SFZ)` : null;
}

/**
 * Registers a local SFZ folder (1+ `.sfz` file + companion `.wav`/`.ogg`/`.flac` samples)
 * directly in the browser for real-time WebAudio playback and offline 48kHz WAV rendering.
 */
export async function registerSfzFolderFiles(
  fileList: FileList | File[],
  ctx: BaseAudioContext,
): Promise<LoadedSfzInstrument[]> {
  const files = Array.from(fileList);
  const sfzFiles = files.filter((f) => /\.sfz$/i.test(f.name));
  if (sfzFiles.length === 0) {
    throw new Error("未找到 .sfz 定义文件，请同时选择 .sfz 文件及其配套音频目录。");
  }

  // Index companion audio files by normalized relative path and lowercase basename
  const audioByRelPath = new Map<string, File>();
  const audioByBaseName = new Map<string, File>();
  for (const f of files) {
    if (!/\.(wav|ogg|flac|mp3|aif|aiff)$/i.test(f.name)) continue;
    const rel = ((f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name)
      .replace(/\\/g, "/")
      .toLowerCase();
    audioByRelPath.set(rel, f);
    audioByBaseName.set(f.name.toLowerCase(), f);
  }

  const results: LoadedSfzInstrument[] = [];

  for (const sfzFile of sfzFiles) {
    const sfzText = await sfzFile.text();
    const cleanName = sfzFile.name.replace(/\.sfz$/i, "");
    const parsed = parseSfzText(sfzText, cleanName);

    const buffersByPath = new Map<string, AudioBuffer>();
    const missingSamplePaths: string[] = [];

    for (const samplePath of parsed.uniqueSamplePaths) {
      const lowerNorm = samplePath.toLowerCase();
      const baseName = lowerNorm.split("/").pop() ?? lowerNorm;

      let matchedFile: File | undefined;
      for (const [relKey, candidate] of audioByRelPath.entries()) {
        if (relKey === lowerNorm || relKey.endsWith(`/${lowerNorm}`)) {
          matchedFile = candidate;
          break;
        }
      }
      if (!matchedFile) {
        matchedFile = audioByBaseName.get(baseName);
      }

      if (!matchedFile) {
        missingSamplePaths.push(samplePath);
        continue;
      }

      try {
        const arr = await matchedFile.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arr.slice(0));
        buffersByPath.set(samplePath, decoded);
      } catch {
        missingSamplePaths.push(samplePath);
      }
    }

    const id = `sfz-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const loaded: LoadedSfzInstrument = {
      ...parsed,
      id,
      fileName: sfzFile.name,
      loadedSampleCount: buffersByPath.size,
      missingSamplePaths,
      buffersByPath,
    };
    loadedSfzInstruments.set(id, loaded);
    results.push(loaded);
  }

  return results;
}

/**
 * Resolves a decoded AudioBuffer + pitch playbackRate + gainScale for a loaded SFZ instrument.
 */
export function resolveSfzSampleForNote(
  instrumentId: string | undefined,
  midi: number,
  velocity: number,
): {
  buffer: AudioBuffer;
  playbackRate: number;
  gainScale: number;
  releaseSec: number;
  loop: boolean;
} | null {
  const bankId = parseSfzInstrumentId(instrumentId);
  if (!bankId) return null;
  const bank = loadedSfzInstruments.get(bankId);
  if (!bank) return null;

  const matched = matchSfzRegion(bank, midi, velocity);
  if (!matched) return null;

  const buffer = bank.buffersByPath.get(matched.region.normalizedSamplePath);
  if (!buffer) return null;

  return {
    buffer,
    playbackRate: matched.playbackRate,
    gainScale: matched.gainScale,
    releaseSec: matched.releaseSec,
    loop:
      matched.region.loopMode === "loop_continuous" ||
      matched.region.loopMode === "loop_sustain",
  };
}

/**
 * Inspects browser runtime readiness for Phase 4 Sfizz WebAssembly + AudioWorklet preview
 * (requires COOP: same-origin + COEP: credentialless/require-corp for SharedArrayBuffer).
 */
export function detectAudioWorkletIsolationReadiness(env?: {
  crossOriginIsolated?: boolean;
  hasSharedArrayBuffer?: boolean;
  hasAudioWorklet?: boolean;
}): AudioWorkletIsolationStatus {
  const crossOriginIsolated =
    env?.crossOriginIsolated ??
    Boolean(typeof globalThis !== "undefined" && (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated);
  const hasSharedArrayBuffer =
    env?.hasSharedArrayBuffer ?? typeof SharedArrayBuffer !== "undefined";
  const hasAudioWorklet =
    env?.hasAudioWorklet ??
    Boolean(typeof AudioWorkletNode !== "undefined");

  const wasmSfizzReady = crossOriginIsolated && hasSharedArrayBuffer && hasAudioWorklet;
  const hint = wasmSfizzReady
    ? "COOP/COEP 跨源隔离与 AudioWorklet 已就绪，支持 Sfizz WASM 实时多核渲染与零拷贝本地 SFZ 预览。"
    : "当前页面未处于跨源隔离环境（如静态托管未下发 COOP/COEP 头），已自动使用纯前端 WebAudio SFZ 多力度采样引擎预览。";

  return {
    crossOriginIsolated,
    hasSharedArrayBuffer,
    hasAudioWorklet,
    wasmSfizzReady,
    hint,
  };
}
