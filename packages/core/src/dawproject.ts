import { exportProjectToMidi, type DrumMapTarget } from "./midi.js";
import type { OmpProject } from "./schema.js";

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Pure TypeScript zero-dependency PKZIP Store container writer
 * used to package `.dawproject` archives identically in Node & Browser.
 */
export function buildUncompressedZip(
  entries: Array<{ name: string; data: Uint8Array }>,
): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const checksum = crc32(entry.data);
    const size = entry.data.byteLength;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed: 2.0
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression method: 0 (STORE)
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x21, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, entry.data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory signature
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x21, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, localOffset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    localOffset += localHeader.byteLength + size;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.byteLength, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, localOffset, true);
  ev.setUint16(20, 0, true);

  const totalLen = localOffset + centralSize + eocd.byteLength;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const p of localParts) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  for (const p of centralParts) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  out.set(eocd, pos);
  return out;
}

export function readUncompressedZipEntries(
  zipBytes: Uint8Array,
): Array<{ name: string; size: number }> {
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const decoder = new TextDecoder();
  const entries: Array<{ name: string; size: number }> = [];
  let offset = 0;
  while (offset + 30 <= zipBytes.byteLength) {
    const sig = view.getUint32(offset, true);
    if (sig !== 0x04034b50) break;
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const name = decoder.decode(zipBytes.subarray(offset + 30, offset + 30 + nameLen));
    entries.push({ name, size: compSize });
    offset += 30 + nameLen + extraLen + compSize;
  }
  return entries;
}

export interface DawProjectExportBundle {
  dawProjectBytes: Uint8Array;
  /** Per ADR #8, .dawproject targets commercial hosts (Bitwig/Studio One/Cubase) and maps to Open Stems tier */
  eligibleBadgeCeiling: "Open Stems";
}

/**
 * Exports an OmpProject into an open `.dawproject` v1.0 ZIP container
 * (`metadata.xml` + `project.xml` + `audio/arrangement.mid`) for commercial DAW handoff.
 */
export function exportToDawProject(
  project: OmpProject,
  options?: { drumMapTarget?: DrumMapTarget },
): DawProjectExportBundle {
  const enc = new TextEncoder();
  const { midiBytes } = exportProjectToMidi(project, options);
  const firstSec = project.sections[0]!;

  const metadataXml = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<MetaData>`,
    `  <Title>${escapeXml(project.title)}</Title>`,
    `  <Artist>${escapeXml(project.artist)}</Artist>`,
    `  <Comment>${escapeXml(project.description || "Exported by Open Music Workbench (Open Stems tier)")}</Comment>`,
    `</MetaData>`,
  ].join("\n");

  const trackXml = project.layers
    .map(
      (layer, idx) =>
        `    <Track id="track-${idx + 1}" name="${escapeXml(layer.name)}" contentType="notes" loaded="true">` +
        `<Channel id="ch-${idx + 1}" role="regular" audioChannels="2" mute="${layer.muted}"/>` +
        `</Track>`,
    )
    .join("\n");

  const markerXml = (() => {
    let beatCursor = 0;
    return [...project.sections]
      .sort((a, b) => a.startBar - b.startBar)
      .map((sec, idx) => {
        const beats = sec.timeSignature[0] * (4 / sec.timeSignature[1]) * sec.barCount;
        const line = `      <Marker id="mk-${idx + 1}" time="${beatCursor}" name="${escapeXml(`[${sec.kind}] ${sec.name}`)}"/>`;
        beatCursor += beats;
        return line;
      })
      .join("\n");
  })();

  const projectXml = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<Project version="1.0">`,
    `  <Application name="Open Music Workbench" version="0.2.0"/>`,
    `  <Transport>`,
    `    <Tempo id="tempo-main" value="${project.bpm}" unit="bpm"/>`,
    `    <TimeSignature id="ts-main" numerator="${firstSec.timeSignature[0]}" denominator="${firstSec.timeSignature[1]}"/>`,
    `  </Transport>`,
    `  <Structure>`,
    trackXml,
    `  </Structure>`,
    `  <Arrangement id="arr-1" timeUnit="beats">`,
    `    <Markers>`,
    markerXml,
    `    </Markers>`,
    `    <Lanes>`,
    `      <ClipSlot track="track-4"><Clip time="0"><Audio file="audio/arrangement.mid"/></Clip></ClipSlot>`,
    `    </Lanes>`,
    `  </Arrangement>`,
    `</Project>`,
  ].join("\n");

  const dawProjectBytes = buildUncompressedZip([
    { name: "metadata.xml", data: enc.encode(metadataXml) },
    { name: "project.xml", data: enc.encode(projectXml) },
    { name: "audio/arrangement.mid", data: midiBytes },
  ]);

  return {
    dawProjectBytes,
    eligibleBadgeCeiling: "Open Stems",
  };
}
