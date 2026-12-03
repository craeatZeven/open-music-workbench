import { describe, expect, it } from "vitest";
import { parseSoundFont2 } from "../sf2-loader.js";

function chunk(fourCC: string, payload: Uint8Array): Uint8Array {
  const pad = payload.byteLength % 2;
  const out = new Uint8Array(8 + payload.byteLength + pad);
  for (let i = 0; i < 4; i++) out[i] = fourCC.charCodeAt(i);
  new DataView(out.buffer).setUint32(4, payload.byteLength, true);
  out.set(payload, 8);
  return out;
}

function listChunk(listType: string, children: Uint8Array[]): Uint8Array {
  const total = 4 + children.reduce((s, c) => s + c.byteLength, 0);
  const body = new Uint8Array(total);
  for (let i = 0; i < 4; i++) body[i] = listType.charCodeAt(i);
  let pos = 4;
  for (const c of children) {
    body.set(c, pos);
    pos += c.byteLength;
  }
  return chunk("LIST", body);
}

function asciiBytes(str: string, fixedLen?: number): Uint8Array {
  const len = fixedLen ?? str.length + 1;
  const out = new Uint8Array(len);
  for (let i = 0; i < Math.min(str.length, len); i++) out[i] = str.charCodeAt(i);
  return out;
}

function buildMinimalValidSf2(): Uint8Array {
  // INFO -> INAM
  const infoList = listChunk("INFO", [chunk("INAM", asciiBytes("Test Grand Bank"))]);

  // sdta -> smpl (64 samples of a sine wave)
  const sampleCount = 64;
  const pcm = new Int16Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    pcm[i] = Math.round(Math.sin((i / sampleCount) * Math.PI * 2) * 16000);
  }
  const sdtaList = listChunk("sdta", [chunk("smpl", new Uint8Array(pcm.buffer))]);

  // phdr: 1 preset + EOP (2 * 38 bytes)
  const phdr = new Uint8Array(76);
  phdr.set(asciiBytes("Bamboo Erhu", 20), 0);
  const phdrView = new DataView(phdr.buffer);
  phdrView.setUint16(20, 0, true); // program 0
  phdrView.setUint16(22, 0, true); // bank 0
  phdrView.setUint16(24, 0, true); // pbagNdx 0
  phdr.set(asciiBytes("EOP", 20), 38);
  phdrView.setUint16(38 + 24, 1, true); // end pbagNdx 1

  // pbag: 2 records (0 -> gen 0, sentinel -> gen 1)
  const pbag = new Uint8Array(8);
  const pbagView = new DataView(pbag.buffer);
  pbagView.setUint16(0, 0, true);
  pbagView.setUint16(4, 1, true);

  // pgen: 1 generator (op 41 = instrument 0)
  const pgen = new Uint8Array(4);
  const pgenView = new DataView(pgen.buffer);
  pgenView.setUint16(0, 41, true);
  pgenView.setUint16(2, 0, true);

  // inst: 1 instrument + EOI (2 * 22 bytes)
  const inst = new Uint8Array(44);
  inst.set(asciiBytes("ErhuInst", 20), 0);
  const instView = new DataView(inst.buffer);
  instView.setUint16(20, 0, true);
  inst.set(asciiBytes("EOI", 20), 22);
  instView.setUint16(22 + 20, 1, true);

  // ibag: 2 records (0 -> gen 0, sentinel -> gen 3)
  const ibag = new Uint8Array(8);
  const ibagView = new DataView(ibag.buffer);
  ibagView.setUint16(0, 0, true);
  ibagView.setUint16(4, 3, true);

  // igen: op 43 (keyRange 48..84), op 54 (loopMode 1), op 53 (sampleID 0)
  const igen = new Uint8Array(12);
  const igenView = new DataView(igen.buffer);
  igenView.setUint16(0, 43, true);
  igenView.setUint8(2, 48);
  igenView.setUint8(3, 84);
  igenView.setUint16(4, 54, true);
  igenView.setUint16(6, 1, true);
  igenView.setUint16(8, 53, true);
  igenView.setUint16(10, 0, true);

  // shdr: 1 sample + EOS (2 * 46 bytes)
  const shdr = new Uint8Array(92);
  shdr.set(asciiBytes("ErhuC4", 20), 0);
  const shdrView = new DataView(shdr.buffer);
  shdrView.setUint32(20, 0, true); // start
  shdrView.setUint32(24, 64, true); // end
  shdrView.setUint32(28, 8, true); // startLoop
  shdrView.setUint32(32, 56, true); // endLoop
  shdrView.setUint32(36, 44100, true); // sampleRate
  shdrView.setUint8(40, 60); // originalPitch C4
  shdrView.setInt8(41, 0); // pitchCorrection
  shdrView.setUint16(44, 1, true); // monoSample
  shdr.set(asciiBytes("EOS", 20), 46);

  const pdtaList = listChunk("pdta", [
    chunk("phdr", phdr),
    chunk("pbag", pbag),
    chunk("pgen", pgen),
    chunk("inst", inst),
    chunk("ibag", ibag),
    chunk("igen", igen),
    chunk("shdr", shdr),
  ]);

  const bodyLen = 4 + infoList.byteLength + sdtaList.byteLength + pdtaList.byteLength;
  const riff = new Uint8Array(8 + bodyLen);
  riff.set(asciiBytes("RIFF", 4), 0);
  new DataView(riff.buffer).setUint32(4, bodyLen, true);
  riff.set(asciiBytes("sfbk", 4), 8);
  let pos = 12;
  riff.set(infoList, pos);
  pos += infoList.byteLength;
  riff.set(sdtaList, pos);
  pos += sdtaList.byteLength;
  riff.set(pdtaList, pos);
  return riff;
}

describe("SoundFont 2.04 (.sf2) pure binary parser", () => {
  it("parses INAM metadata, presets, key ranges, loop mode, and 16-bit PCM samples", () => {
    const sf2Bytes = buildMinimalValidSf2();
    const bank = parseSoundFont2(sf2Bytes, "bamboo-erhu.sf2");

    expect(bank.name).toBe("Test Grand Bank");
    expect(bank.presets).toHaveLength(1);
    expect(bank.presets[0]?.name).toBe("Bamboo Erhu");
    expect(bank.presets[0]?.zones).toHaveLength(1);
    const zone = bank.presets[0]!.zones[0]!;
    expect(zone.loKey).toBe(48);
    expect(zone.hiKey).toBe(84);
    expect(zone.rootKey).toBe(60);
    expect(zone.loopMode).toBe(1);
    expect(bank.samples).toHaveLength(1);
    expect(bank.samples[0]?.sampleRate).toBe(44100);
    expect(bank.pcmInt16.length).toBe(64);
  });

  it("rejects non-SF2 invalid binaries cleanly", () => {
    expect(() => parseSoundFont2(new Uint8Array([1, 2, 3, 4]), "bad.sf2")).toThrow(/SoundFont 2/);
  });
});
