import type { AllGenreId } from "./genres-catalog.js";
import type { LayerRole } from "./schema.js";

// Pure TypeScript implementation: no node:fs / Buffer imports so the browser bundle
// (apps/studio-web) can safely import the whole @omp/core entry point.

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_LOOKUP = (() => {
  const table = new Int16Array(128).fill(-1);
  for (let i = 0; i < BASE64_ALPHABET.length; i++) table[BASE64_ALPHABET.charCodeAt(i)] = i;
  return table;
})();

const MAX_SFZ_PATH_BYTES = 4096;
const SFZ_CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;
const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

function encodeBase64(bytes: Uint8Array): string {
  let output = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b1 = bytes[i]!;
    const b2 = i + 1 < bytes.length ? bytes[i + 1]! : undefined;
    const b3 = i + 2 < bytes.length ? bytes[i + 2]! : undefined;
    output += BASE64_ALPHABET[b1 >> 2];
    output += BASE64_ALPHABET[((b1 & 3) << 4) | ((b2 ?? 0) >> 4)];
    output += b2 === undefined ? "=" : BASE64_ALPHABET[((b2 & 15) << 2) | ((b3 ?? 0) >> 6)];
    output += b3 === undefined ? "=" : BASE64_ALPHABET[b3 & 63];
  }
  return output;
}

function decodeBase64(input: string): Uint8Array {
  if (typeof input !== "string") throw new Error("Invalid SFIZZ vst_chunk: expected base64 string");
  const clean = input.replace(/\s+/g, "");
  if (clean.length === 0 || clean.length % 4 !== 0) {
    throw new Error("Invalid SFIZZ vst_chunk: malformed base64 length");
  }
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  const output = new Uint8Array((clean.length / 4) * 3 - padding);
  let offset = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const isLast = i + 4 === clean.length;
    const c0 = clean[i]!;
    const c1 = clean[i + 1]!;
    const c2 = clean[i + 2]!;
    const c3 = clean[i + 3]!;
    const valueOf = (char: string): number => {
      const code = char.charCodeAt(0);
      const value = code < 128 ? BASE64_LOOKUP[code]! : -1;
      if (value < 0) throw new Error("Invalid SFIZZ vst_chunk: malformed base64 character");
      return value;
    };
    const v0 = valueOf(c0);
    const v1 = valueOf(c1);
    if (c2 === "=") {
      if (!isLast || c3 !== "=") throw new Error("Invalid SFIZZ vst_chunk: malformed base64 padding");
    } else if (c3 === "=") {
      if (!isLast) throw new Error("Invalid SFIZZ vst_chunk: malformed base64 padding");
    }
    const pad2 = c2 === "=";
    const pad3 = c3 === "=";
    const v2 = pad2 ? 0 : valueOf(c2);
    const v3 = pad2 || pad3 ? 0 : valueOf(c3);
    output[offset++] = ((v0 << 2) | (v1 >> 4)) & 0xff;
    if (!pad2) output[offset++] = (((v1 & 15) << 4) | (v2 >> 2)) & 0xff;
    if (!pad2 && !pad3) output[offset++] = (((v2 & 3) << 6) | v3) & 0xff;
  }
  return output.subarray(0, offset);
}

export function toPlatformAgnosticSfzPath(filePath: string): string {
  return filePath.replace(/\\/g, "/");
}

function validateSfzPathForChunk(sfzPath: string): string {
  if (typeof sfzPath !== "string" || sfzPath.trim() === "") {
    throw new Error("Invalid SFZ path: path must be a non-empty string");
  }
  if (SFZ_CONTROL_CHARACTERS.test(sfzPath)) {
    throw new Error("Invalid SFZ path: control characters are not allowed");
  }
  const normalized = toPlatformAgnosticSfzPath(sfzPath);
  if (!/\.sfz$/i.test(normalized)) {
    throw new Error("Invalid SFZ path: expected .sfz file extension");
  }
  if (utf8Encoder.encode(normalized).length > MAX_SFZ_PATH_BYTES) {
    throw new Error(`Invalid SFZ path: exceeds ${MAX_SFZ_PATH_BYTES} byte limit`);
  }
  return normalized;
}

interface ParsedSfizzChunk {
  bytes: Uint8Array;
  compSize: number;
  flags: number;
  version: bigint;
  strLen: number;
  pathStart: number;
  sfzPath: string;
}

function parseReaperVst3Chunk(chunkBase64: string): ParsedSfizzChunk {
  const bytes = decodeBase64(chunkBase64);
  if (bytes.length < 8) throw new Error("Invalid SFIZZ vst_chunk: shorter than 8-byte header");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const compSize = view.getUint32(0, true);
  const flags = view.getUint32(4, true);
  if (compSize < 12) throw new Error("Invalid SFIZZ vst_chunk: component state too short");
  if (8 + compSize > bytes.length) {
    throw new Error("Invalid SFIZZ vst_chunk: component state exceeds chunk bounds");
  }
  const stateOffset = 8;
  const version = view.getBigUint64(stateOffset, true);
  if (version > 5n) throw new Error(`Unsupported SFIZZ state version: ${version.toString()}`);
  const strLen = view.getInt32(stateOffset + 8, true);
  if (strLen < 1 || 12 + strLen > compSize) {
    throw new Error("Invalid SFIZZ vst_chunk: sfz path length out of bounds");
  }
  const pathStart = stateOffset + 12;
  const pathEnd = pathStart + strLen;
  if (bytes[pathEnd - 1] !== 0) {
    throw new Error("Invalid SFIZZ vst_chunk: sfz path is not NUL-terminated");
  }
  let sfzPath: string;
  try {
    sfzPath = utf8Decoder.decode(bytes.subarray(pathStart, pathEnd - 1));
  } catch {
    throw new Error("Invalid SFIZZ vst_chunk: sfz path is not valid UTF-8");
  }
  return { bytes, compSize, flags, version, strLen, pathStart, sfzPath };
}

/** Extract the current `sfzFile` path from a base64-encoded REAPER VST3 `vst_chunk` for Sfizz 1.2.x. */
export function extractSfzPathFromReaperVst3Chunk(chunkBase64: string): string {
  return parseReaperVst3Chunk(chunkBase64).sfzPath;
}

/**
 * Replace only the `sfzFile` field inside a base64-encoded REAPER VST3 `vst_chunk`,
 * preserving the state version, trailing Sfizz parameters/CC data, outer flags and the
 * REAPER IEditController trailer byte-for-byte.
 */
export function patchReaperVst3ChunkWithSfz(chunkBase64: string, sfzPath: string): string {
  const normalized = validateSfzPathForChunk(sfzPath);
  const parsed = parseReaperVst3Chunk(chunkBase64);
  const pathBytes = utf8Encoder.encode(normalized);
  const newStrLen = pathBytes.length + 1;
  const stateEnd = 8 + parsed.compSize;
  const tailState = parsed.bytes.subarray(parsed.pathStart + parsed.strLen, stateEnd);
  const trailer = parsed.bytes.subarray(stateEnd);
  const newCompSize = 12 + newStrLen + tailState.length;
  const output = new Uint8Array(8 + newCompSize + trailer.length);
  const view = new DataView(output.buffer);
  view.setUint32(0, newCompSize, true);
  view.setUint32(4, parsed.flags, true);
  output.set(parsed.bytes.subarray(8, 16), 8);
  view.setInt32(16, newStrLen, true);
  output.set(pathBytes, 20);
  output[20 + pathBytes.length] = 0;
  output.set(tailState, 20 + newStrLen);
  output.set(trailer, 8 + newCompSize);
  return encodeBase64(output);
}

export type GenreRoleSfzPreferences = Record<AllGenreId, Record<LayerRole, readonly string[]>>;

const SALAMANDER_PIANO = "Salamander Grand Piano V3.sfz";
const UPRIGHT_PIANO = "UprightPiano.sfz";
const VSCO_UPRIGHT = "VSUpright1.sfz";
const GM_ACOUSTIC_GRAND = "001-Acoustic Grand Piano.sfz";
const GM_ELECTRIC_PIANO = "005-Electric Piano 1.sfz";

const VSCO_VIOLIN_ENS = "ViolinEnsSusVib.sfz";
const VSCO_VIOLIN_SOLO = "SViolinVib.sfz";
const VSCO_VIOLA_ENS = "ViolaEnsSusVib.sfz";
const VSCO_CELLO_ENS = "CelloEnsSusVib.sfz";
const VSCO_CONTRABASS = "ContrabassSusVB.sfz";
const VSCO_CONTRABASS_PIZZ = "ContrabassPizz.sfz";
const VSCO_FLUTE = "FluteSusVib.sfz";
const VSCO_FHORN = "FHornSus.sfz";
const VSCO_TRUMPET = "TrumpetSusVib.sfz";
const VSCO_HARP = "Harp.sfz";
const VSCO_TIMPAHNI = "Timpani.sfz";
const VSCO_MARIMBA = "Marimba.sfz";

const DRUMGIZMO_MULDJORD = "DrumGizmo MuldjordKit.sfz";
const GM_STANDARD_KIT = "001-Standard Kit.sfz";
const GM_POWER_KIT = "017-Power Kit.sfz";
const GM_ELECTRONIC_KIT = "025-Electronic Kit.sfz";
const GM_TR808_KIT = "026-TR-808 Kit.sfz";
const GM_TR909_KIT = "027-TR-909 Kit.sfz";
const GM_JAZZ_KIT = "033-Jazz Kit.sfz";
const GM_BRUSH_KIT = "041-Brush Kit.sfz";
const GM_ORCHESTRA_KIT = "049-Orchestra Kit.sfz";

const GM_SHAKUHACHI = "078-Shakuhachi.sfz";
const GM_KOTO = "108-Koto.sfz";
const GM_EBASS_FINGER = "034-Electric Bass (finger).sfz";
const GM_EBASS_PICK = "035-Electric Bass (pick).sfz";
const GM_ACOUSTIC_BASS = "033-Acoustic Bass.sfz";
const GM_SYNTH_BASS = "039-Synth Bass 1.sfz";
const GM_GUITAR_NYLON = "025-Acoustic Guitar (nylon).sfz";
const GM_GUITAR_STEEL = "026-Acoustic Guitar (steel).sfz";
const GM_GUITAR_CLEAN = "028-Electric Guitar (clean).sfz";
const GM_GUITAR_OVERDRIVE = "030-Overdriven Guitar.sfz";
const GM_GUITAR_DISTORTION = "031-Distortion Guitar.sfz";
const GM_STRING_ENSEMBLE = "049-String Ensemble 1.sfz";
const GM_CHOIR_AAHS = "053-Choir Aahs.sfz";

/**
 * Ordered SFZ filename preferences for every genre × role combination.
 * Matches by path suffix / basename so both full relative paths (e.g.
 * `Salamander-Grand-Piano-v3/Salamander Grand Piano V3.sfz`) and basenames work.
 * All entries are real-sampled instruments that sound immediately without keyswitches.
 */
export const GENRE_ROLE_SFZ_PREFERENCES: GenreRoleSfzPreferences = {
  "pop-modern": {
    melody: [SALAMANDER_PIANO, UPRIGHT_PIANO, GM_ACOUSTIC_GRAND, VSCO_VIOLIN_SOLO, VSCO_FLUTE, GM_GUITAR_STEEL],
    harmony: [SALAMANDER_PIANO, UPRIGHT_PIANO, GM_ACOUSTIC_GRAND, GM_STRING_ENSEMBLE, GM_CHOIR_AAHS, VSCO_VIOLA_ENS],
    bass: [GM_EBASS_FINGER, GM_EBASS_PICK, GM_ACOUSTIC_BASS, VSCO_CONTRABASS, GM_SYNTH_BASS],
    drums: [DRUMGIZMO_MULDJORD, GM_STANDARD_KIT, GM_POWER_KIT, GM_JAZZ_KIT],
  },
  "rock-alt": {
    melody: [GM_GUITAR_CLEAN, GM_GUITAR_OVERDRIVE, GM_GUITAR_DISTORTION, SALAMANDER_PIANO, VSCO_VIOLIN_SOLO],
    harmony: [GM_GUITAR_CLEAN, GM_GUITAR_OVERDRIVE, SALAMANDER_PIANO, GM_STRING_ENSEMBLE],
    bass: [GM_EBASS_PICK, GM_EBASS_FINGER, GM_ACOUSTIC_BASS],
    drums: [DRUMGIZMO_MULDJORD, GM_POWER_KIT, GM_STANDARD_KIT],
  },
  "metal-symphonic": {
    melody: [GM_GUITAR_DISTORTION, VSCO_VIOLIN_SOLO, VSCO_VIOLIN_ENS, GM_GUITAR_OVERDRIVE],
    harmony: [VSCO_VIOLIN_ENS, VSCO_VIOLA_ENS, VSCO_CELLO_ENS, GM_STRING_ENSEMBLE, GM_CHOIR_AAHS],
    bass: [GM_EBASS_FINGER, GM_EBASS_PICK, VSCO_CONTRABASS],
    drums: [DRUMGIZMO_MULDJORD, GM_POWER_KIT, GM_STANDARD_KIT],
  },
  "edm-house-future": {
    melody: [GM_ACOUSTIC_GRAND, GM_ELECTRIC_PIANO, VSCO_VIOLIN_SOLO, VSCO_FLUTE],
    harmony: [GM_ELECTRIC_PIANO, GM_ACOUSTIC_GRAND, GM_STRING_ENSEMBLE, GM_CHOIR_AAHS],
    bass: [GM_SYNTH_BASS, GM_EBASS_FINGER, GM_EBASS_PICK, GM_ACOUSTIC_BASS],
    drums: [GM_ELECTRONIC_KIT, GM_TR808_KIT, GM_TR909_KIT, DRUMGIZMO_MULDJORD, GM_STANDARD_KIT],
  },
  "synthwave-cyber": {
    melody: [VSCO_VIOLIN_SOLO, GM_ACOUSTIC_GRAND, GM_ELECTRIC_PIANO, GM_GUITAR_CLEAN],
    harmony: [GM_STRING_ENSEMBLE, GM_ELECTRIC_PIANO, GM_CHOIR_AAHS],
    bass: [GM_SYNTH_BASS, GM_EBASS_FINGER, GM_EBASS_PICK],
    drums: [GM_TR808_KIT, GM_TR909_KIT, GM_ELECTRONIC_KIT, GM_STANDARD_KIT],
  },
  "hiphop-trap-drill": {
    melody: [SALAMANDER_PIANO, GM_ELECTRIC_PIANO, GM_ACOUSTIC_GRAND, GM_CHOIR_AAHS],
    harmony: [GM_STRING_ENSEMBLE, GM_CHOIR_AAHS, GM_ELECTRIC_PIANO, SALAMANDER_PIANO],
    bass: [GM_SYNTH_BASS, GM_EBASS_FINGER, GM_ACOUSTIC_BASS],
    drums: [GM_TR808_KIT, GM_ELECTRONIC_KIT, GM_STANDARD_KIT, GM_TR909_KIT],
  },
  "rnb-neosoul-funk": {
    melody: [GM_ELECTRIC_PIANO, SALAMANDER_PIANO, VSCO_VIOLIN_SOLO, VSCO_FLUTE],
    harmony: [GM_ELECTRIC_PIANO, GM_STRING_ENSEMBLE, GM_CHOIR_AAHS, SALAMANDER_PIANO],
    bass: [GM_EBASS_FINGER, GM_EBASS_PICK, GM_ACOUSTIC_BASS],
    drums: [GM_JAZZ_KIT, GM_BRUSH_KIT, DRUMGIZMO_MULDJORD, GM_STANDARD_KIT],
  },
  "jazz-bossa-folk": {
    melody: [SALAMANDER_PIANO, UPRIGHT_PIANO, GM_GUITAR_NYLON, GM_GUITAR_STEEL, VSCO_FLUTE, VSCO_VIOLIN_SOLO],
    harmony: [UPRIGHT_PIANO, VSCO_UPRIGHT, SALAMANDER_PIANO, GM_ELECTRIC_PIANO, GM_GUITAR_NYLON, GM_STRING_ENSEMBLE],
    bass: [GM_ACOUSTIC_BASS, VSCO_CONTRABASS_PIZZ, VSCO_CONTRABASS, GM_EBASS_FINGER],
    drums: [GM_JAZZ_KIT, GM_BRUSH_KIT, DRUMGIZMO_MULDJORD, GM_STANDARD_KIT],
  },
  "film-epic-trailer": {
    melody: [VSCO_VIOLIN_ENS, VSCO_VIOLIN_SOLO, VSCO_FHORN, VSCO_TRUMPET, VSCO_CELLO_ENS],
    harmony: [VSCO_VIOLIN_ENS, VSCO_VIOLA_ENS, VSCO_CELLO_ENS, GM_CHOIR_AAHS, VSCO_FHORN],
    bass: [VSCO_CONTRABASS, VSCO_CELLO_ENS, VSCO_CONTRABASS_PIZZ, GM_EBASS_FINGER],
    drums: [DRUMGIZMO_MULDJORD, GM_ORCHESTRA_KIT, GM_POWER_KIT, VSCO_TIMPAHNI],
  },
  "jrpg-boss": {
    melody: [VSCO_VIOLIN_SOLO, VSCO_VIOLIN_ENS, VSCO_TRUMPET, VSCO_FLUTE, VSCO_HARP],
    harmony: [GM_STRING_ENSEMBLE, VSCO_VIOLIN_ENS, VSCO_VIOLA_ENS, VSCO_CELLO_ENS, GM_CHOIR_AAHS],
    bass: [VSCO_CONTRABASS, VSCO_CELLO_ENS, VSCO_CONTRABASS_PIZZ, GM_EBASS_FINGER],
    drums: [DRUMGIZMO_MULDJORD, GM_ORCHESTRA_KIT, GM_POWER_KIT, VSCO_TIMPAHNI],
  },
  "chiptune-retro": {
    melody: [GM_ELECTRIC_PIANO, VSCO_MARIMBA, VSCO_VIOLIN_SOLO, GM_ACOUSTIC_GRAND],
    harmony: [GM_STRING_ENSEMBLE, GM_ELECTRIC_PIANO, VSCO_MARIMBA],
    bass: [GM_SYNTH_BASS, GM_ACOUSTIC_BASS, GM_EBASS_FINGER],
    drums: [GM_TR808_KIT, GM_TR909_KIT, GM_ELECTRONIC_KIT, GM_STANDARD_KIT],
  },
  "guofeng-pentatonic": {
    melody: [GM_KOTO, GM_SHAKUHACHI, VSCO_FLUTE, VSCO_VIOLIN_SOLO, VSCO_HARP],
    harmony: [VSCO_HARP, GM_STRING_ENSEMBLE, VSCO_CELLO_ENS, VSCO_VIOLA_ENS, GM_CHOIR_AAHS],
    bass: [VSCO_CONTRABASS_PIZZ, VSCO_CONTRABASS, GM_ACOUSTIC_BASS, GM_EBASS_FINGER],
    drums: [DRUMGIZMO_MULDJORD, GM_STANDARD_KIT, GM_ORCHESTRA_KIT, GM_JAZZ_KIT],
  },
  "japan-anime-ost": {
    melody: [VSCO_VIOLIN_SOLO, VSCO_VIOLIN_ENS, VSCO_FLUTE, GM_KOTO, SALAMANDER_PIANO],
    harmony: [VSCO_VIOLIN_ENS, VSCO_VIOLA_ENS, VSCO_CELLO_ENS, GM_STRING_ENSEMBLE, SALAMANDER_PIANO],
    bass: [VSCO_CONTRABASS, VSCO_CELLO_ENS, GM_EBASS_FINGER, GM_EBASS_PICK],
    drums: [DRUMGIZMO_MULDJORD, GM_POWER_KIT, GM_STANDARD_KIT, GM_ORCHESTRA_KIT],
  },
  "classical-neoclassical": {
    melody: [SALAMANDER_PIANO, VSCO_VIOLIN_ENS, VSCO_VIOLIN_SOLO, VSCO_FLUTE, UPRIGHT_PIANO],
    harmony: [VSCO_VIOLIN_ENS, VSCO_VIOLA_ENS, VSCO_CELLO_ENS, GM_STRING_ENSEMBLE, GM_CHOIR_AAHS],
    bass: [VSCO_CONTRABASS, VSCO_CELLO_ENS, VSCO_CONTRABASS_PIZZ, UPRIGHT_PIANO],
    drums: [VSCO_TIMPAHNI, DRUMGIZMO_MULDJORD, GM_ORCHESTRA_KIT, GM_STANDARD_KIT],
  },
  "ambient-postrock": {
    melody: [GM_GUITAR_CLEAN, SALAMANDER_PIANO, GM_ELECTRIC_PIANO, VSCO_VIOLIN_SOLO],
    harmony: [GM_STRING_ENSEMBLE, GM_CHOIR_AAHS, VSCO_CELLO_ENS, VSCO_VIOLA_ENS, GM_ELECTRIC_PIANO],
    bass: [VSCO_CONTRABASS, GM_EBASS_FINGER, GM_ACOUSTIC_BASS, GM_SYNTH_BASS],
    drums: [DRUMGIZMO_MULDJORD, GM_STANDARD_KIT, GM_JAZZ_KIT, GM_ELECTRONIC_KIT],
  },
  "celtic-tango-world": {
    melody: [VSCO_VIOLIN_SOLO, VSCO_VIOLIN_ENS, GM_GUITAR_NYLON, GM_SHAKUHACHI, VSCO_FLUTE],
    harmony: [VSCO_HARP, GM_GUITAR_NYLON, GM_GUITAR_STEEL, VSCO_CELLO_ENS, VSCO_VIOLA_ENS],
    bass: [GM_ACOUSTIC_BASS, VSCO_CONTRABASS_PIZZ, VSCO_CONTRABASS, GM_EBASS_FINGER],
    drums: [DRUMGIZMO_MULDJORD, GM_JAZZ_KIT, GM_BRUSH_KIT, GM_STANDARD_KIT],
  },
};

const ROLE_FALLBACK_KEYWORDS: Record<LayerRole, readonly string[]> = {
  melody: ["piano", "violin", "flute", "guitar", "koto", "shakuhachi", "harp", "marimba", "cello", "trumpet", "horn"],
  harmony: ["string ensemble", "strings", "ensemble", "choir", "viola", "cello", "violin", "piano", "guitar", "harp", "pad"],
  bass: ["bass", "contrabass", "cello", "tuba", "bassoon"],
  drums: ["drum", "kit", "timpani", "percussion", "taiko"],
};

interface Candidate {
  original: string;
  lower: string;
}

function normalizeCandidatePath(input: string): string {
  return toPlatformAgnosticSfzPath(input).replace(/^\.\//, "").toLowerCase();
}

function isExcludedSfz(lowerPath: string): boolean {
  // `-test.sfz` debug copies and per-microphone `/Multi/` fragments are never auto-loaded.
  // `-KS.sfz` keyswitch patches do not produce sound without keyswitch articulation, so skip them too.
  if (lowerPath.endsWith("-test.sfz")) return true;
  if (/(^|\/)multi\//.test(lowerPath)) return true;
  if (lowerPath.endsWith("-ks.sfz")) return true;
  return false;
}

function matchesPreference(lowerPath: string, preference: string): boolean {
  const normalized = normalizeCandidatePath(preference);
  return lowerPath === normalized || lowerPath.endsWith("/" + normalized);
}

function basenameOf(lowerPath: string): string {
  const index = lowerPath.lastIndexOf("/");
  return index >= 0 ? lowerPath.slice(index + 1) : lowerPath;
}

function isAbsoluteAgnosticPath(value: string): boolean {
  return /^[A-Za-z]:\//.test(value) || value.startsWith("/");
}

function joinWithSoundbanksDir(soundbanksDir: string | undefined, sfzPath: string): string {
  const normalized = toPlatformAgnosticSfzPath(sfzPath);
  if (!soundbanksDir || isAbsoluteAgnosticPath(normalized)) return normalized;
  const base = toPlatformAgnosticSfzPath(soundbanksDir).replace(/\/+$/, "");
  return base + "/" + normalized.replace(/^\/+/, "");
}

/**
 * Resolve one role's SFZ soundbank from scanned relative paths (or an explicit override).
 * Returns a platform-agnostic path joined with `soundbanksDir` when the candidate was relative.
 */
export function resolveSfzSoundbankForRole(
  genreId: AllGenreId,
  role: LayerRole,
  availableSfzPaths: readonly string[] = [],
  soundbanksDir?: string,
  overridePath?: string,
): string | undefined {
  if (overridePath !== undefined && overridePath !== null && overridePath !== "") {
    const normalizedOverride = validateSfzPathForChunk(overridePath);
    return joinWithSoundbanksDir(soundbanksDir, normalizedOverride);
  }
  const candidates: Candidate[] = [...availableSfzPaths]
    .filter((item): item is string => typeof item === "string" && item.trim() !== "")
    .map((item) => ({ original: toPlatformAgnosticSfzPath(item), lower: normalizeCandidatePath(item) }))
    .filter(({ original, lower }) => original !== "" && lower.endsWith(".sfz") && !isExcludedSfz(lower))
    .sort((a, b) => a.lower.localeCompare(b.lower));

  const preferences = GENRE_ROLE_SFZ_PREFERENCES[genreId]?.[role] ?? [];
  for (const preference of preferences) {
    const hit = candidates.find(({ lower }) => matchesPreference(lower, preference));
    if (hit) return joinWithSoundbanksDir(soundbanksDir, hit.original);
  }
  const keywords = ROLE_FALLBACK_KEYWORDS[role] ?? [];
  for (const keyword of keywords) {
    const hit = candidates.find(({ lower }) => basenameOf(lower).includes(keyword));
    if (hit) return joinWithSoundbanksDir(soundbanksDir, hit.original);
  }
  return undefined;
}
