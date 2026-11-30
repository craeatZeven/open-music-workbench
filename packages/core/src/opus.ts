export interface OggOpusHeaderInfo {
  version: number;
  channels: number;
  /** Pre-skip sample count at 48,000 Hz per RFC 7845 §5.1 */
  preSkipSamples: number;
  /** Equivalent pre-skip duration in seconds (`preSkipSamples / 48000`) */
  preSkipSeconds: number;
  inputSampleRate: number;
  outputGainDb: number;
  channelMappingFamily: number;
}

/**
 * Parses an Ogg-encapsulated Opus stream (`OpusHead` identification header, RFC 7845 §5.1)
 * to extract exact `preSkipSamples` (at 48 kHz) for zero-offset multitrack stem compensation.
 */
export function parseOggOpusHeader(bytes: Uint8Array): OggOpusHeaderInfo | null {
  if (bytes.byteLength < 47) return null;
  // Verify OggS capture pattern at stream start
  if (
    bytes[0] !== 0x4f || // 'O'
    bytes[1] !== 0x67 || // 'g'
    bytes[2] !== 0x67 || // 'g'
    bytes[3] !== 0x53 // 'S'
  ) {
    return null;
  }

  const searchLimit = Math.min(bytes.byteLength - 19, 4096);
  let headOffset = -1;
  for (let i = 26; i <= searchLimit; i++) {
    if (
      bytes[i] === 0x4f && // 'O'
      bytes[i + 1] === 0x70 && // 'p'
      bytes[i + 2] === 0x75 && // 'u'
      bytes[i + 3] === 0x73 && // 's'
      bytes[i + 4] === 0x48 && // 'H'
      bytes[i + 5] === 0x65 && // 'e'
      bytes[i + 6] === 0x61 && // 'a'
      bytes[i + 7] === 0x64 // 'd'
    ) {
      headOffset = i;
      break;
    }
  }

  if (headOffset < 0) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset + headOffset, 19);
  const version = view.getUint8(8);
  const channels = view.getUint8(9);
  const preSkipSamples = view.getUint16(10, true);
  const inputSampleRate = view.getUint32(12, true);
  const rawOutputGain = view.getInt16(16, true);
  const channelMappingFamily = view.getUint8(18);

  return {
    version,
    channels,
    preSkipSamples,
    preSkipSeconds: Number((preSkipSamples / 48000).toFixed(6)),
    inputSampleRate,
    outputGainDb: Number((rawOutputGain / 256).toFixed(4)),
    channelMappingFamily,
  };
}
