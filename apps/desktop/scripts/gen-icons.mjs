import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const iconsDir = path.resolve(__dirname, "../src-tauri/icons");
fs.mkdirSync(iconsDir, { recursive: true });

// Minimal zero-dependency CRC32 + RGBA PNG + Windows ICO generator
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Draws the warm-obsidian & studio-gold Open Music Workbench emblem
 * (rounded obsidian badge + warm gold vinyl/waveform ring + eighth-note glyph).
 */
function renderEmblemRgba(size) {
  const buf = Buffer.alloc(size * size * 4);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const maxR = size * 0.46;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = (y * size + x) * 4;
      const nx = (x - cx) / maxR;
      const ny = (y - cy) / maxR;

      // Squircle mask for modern desktop icon silhouette
      const sq = Math.pow(Math.abs(nx), 4) + Math.pow(Math.abs(ny), 4);
      if (sq > 1.05) {
        buf[idx + 3] = 0;
        continue;
      }

      const dist = Math.hypot(nx, ny);
      // Warm obsidian background with subtle studio glow
      let r = 20 + Math.round((1 - Math.min(1, dist)) * 18);
      let g = 18 + Math.round((1 - Math.min(1, dist)) * 15);
      let b = 22 + Math.round((1 - Math.min(1, dist)) * 14);

      // Gold outer bezel ring
      if (dist >= 0.78 && dist <= 0.88) {
        r = 228;
        g = 178;
        b = 88;
      }

      // Stylized warm gold 5-bar waveform / music emblem in center
      const barPositions = [-0.42, -0.21, 0, 0.21, 0.42];
      const barHeights = [0.22, 0.46, 0.62, 0.38, 0.28];
      for (let i = 0; i < barPositions.length; i += 1) {
        if (Math.abs(nx - barPositions[i]) < 0.068 && Math.abs(ny) < barHeights[i]) {
          r = 244;
          g = 198;
          b = 104;
        }
      }

      // Soft anti-aliased border alpha
      const alpha = sq > 0.92 ? Math.max(0, Math.round((1 - (sq - 0.92) / 0.13) * 255)) : 255;
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = alpha;
    }
  }
  return buf;
}

function wrapPngAsIco(pngBuffers) {
  const count = pngBuffers.length;
  const header = Buffer.alloc(6 + count * 16);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(count, 4);

  let offset = header.length;
  for (let i = 0; i < count; i += 1) {
    const { size, png } = pngBuffers[i];
    const entryOff = 6 + i * 16;
    header[entryOff] = size >= 256 ? 0 : size;
    header[entryOff + 1] = size >= 256 ? 0 : size;
    header[entryOff + 2] = 0;
    header[entryOff + 3] = 0;
    header.writeUInt16LE(1, entryOff + 4);
    header.writeUInt16LE(32, entryOff + 6);
    header.writeUInt32LE(png.length, entryOff + 8);
    header.writeUInt32LE(offset, entryOff + 12);
    offset += png.length;
  }

  return Buffer.concat([header, ...pngBuffers.map((p) => p.png)]);
}

const png32 = encodeRgbaPng(32, 32, renderEmblemRgba(32));
const png64 = encodeRgbaPng(64, 64, renderEmblemRgba(64));
const png128 = encodeRgbaPng(128, 128, renderEmblemRgba(128));
const png256 = encodeRgbaPng(256, 256, renderEmblemRgba(256));
const ico = wrapPngAsIco([
  { size: 32, png: png32 },
  { size: 64, png: png64 },
  { size: 128, png: png128 },
  { size: 256, png: png256 },
]);

fs.writeFileSync(path.join(iconsDir, "32x32.png"), png32);
fs.writeFileSync(path.join(iconsDir, "128x128.png"), png128);
fs.writeFileSync(path.join(iconsDir, "icon.png"), png256);
fs.writeFileSync(path.join(iconsDir, "drag-badge.png"), png64);
fs.writeFileSync(path.join(iconsDir, "icon.ico"), ico);
console.log(`[desktop-icons] Generated studio icons in ${iconsDir}`);
