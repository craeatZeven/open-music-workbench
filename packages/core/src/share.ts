import { OmpProjectSchema, type OmpProject } from "./schema.js";

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  const b64 =
    typeof btoa === "function"
      ? btoa(binary)
      : Buffer.from(bytes).toString("base64");
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const padded =
    b64url.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (b64url.length % 4)) % 4);
  if (typeof atob === "function") {
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }
  return new Uint8Array(Buffer.from(padded, "base64"));
}

async function gzipBytes(input: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === "undefined") return null;
  const cs = new CompressionStream("gzip");
  const writer = cs.writable.getWriter();
  await writer.write(new Uint8Array(input));
  await writer.close();
  const chunks: Uint8Array[] = [];
  const reader = cs.readable.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  const total = chunks.reduce((s, c) => s + c.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

async function gunzipBytes(input: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("DecompressionStream is unavailable in this environment");
  }
  const ds = new DecompressionStream("gzip");
  const writer = ds.writable.getWriter();
  await writer.write(new Uint8Array(input));
  await writer.close();
  const chunks: Uint8Array[] = [];
  const reader = ds.readable.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  const total = chunks.reduce((s, c) => s + c.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/**
 * Encodes an OmpProject into a compact URL-hash-safe token (`gz:<b64url>` or `raw:<b64url>`)
 * so users can share songs via pure static URLs with zero backend database.
 */
export async function encodeProjectToShareToken(project: OmpProject): Promise<string> {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(project));
  const compressed = await gzipBytes(jsonBytes).catch(() => null);
  if (compressed && compressed.byteLength < jsonBytes.byteLength) {
    return `gz:${bytesToBase64Url(compressed)}`;
  }
  return `raw:${bytesToBase64Url(jsonBytes)}`;
}

/**
 * Decodes and schema-validates an OmpProject from either a full URL hash (`#omp=...`)
 * or raw token (`gz:...` / `raw:...`). Returns null if absent or malformed.
 */
export async function decodeProjectFromShareToken(
  hashOrToken: string,
): Promise<OmpProject | null> {
  const trimmed = hashOrToken.trim();
  const match = trimmed.match(/(?:^#?omp=)?(gz|raw):([A-Za-z0-9\-_]+)/);
  if (!match) return null;
  const [, mode, payload] = match;
  if (!payload) return null;
  try {
    const rawBytes = base64UrlToBytes(payload);
    const jsonBytes = mode === "gz" ? await gunzipBytes(rawBytes) : rawBytes;
    const text = new TextDecoder().decode(jsonBytes);
    return OmpProjectSchema.parse(JSON.parse(text));
  } catch {
    return null;
  }
}
