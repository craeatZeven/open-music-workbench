import { describe, expect, it } from "vitest";
import {
  detectAudioWorkletIsolationReadiness,
  formatSfzInstrumentId,
  matchSfzRegion,
  parseSfzInstrumentId,
  parseSfzKeyNumber,
  parseSfzText,
} from "../sfz-loader.js";

const SAMPLE_SALAMANDER_LIKE_SFZ = `
// Salamander-style multi-velocity SFZ fixture
#define $REL 0.45

<control>
default_path=Samples/Strings/

<global>
ampeg_release=$REL
loop_mode=loop_continuous

<group>
lovel=1 hivel=64 volume=-6
<region> lokey=c3 hikey=b3 pitch_keycenter=f#3 sample=Violin Soft F#3.wav
<region> lokey=c4 hikey=b4 pitch_keycenter=f#4 sample=Violin Soft F#4.wav

<group>
lovel=65 hivel=127 volume=0
<region> lokey=60 hikey=71 pitch_keycenter=66 tune=12 sample=Violin Forte F#4.wav
<region> key=c5 sample=Violin Forte C5.wav
`;

describe("Phase 4 Pure SFZ 1.0/2.0 Parser, Multi-Velocity Matcher & AudioWorklet COOP/COEP Readiness", () => {
  it("parses SFZ note names, #define macros, <control> default_path, spaces in sample paths, and hierarchical opcodes", () => {
    expect(parseSfzKeyNumber("c4", 0)).toBe(60);
    expect(parseSfzKeyNumber("f#3", 0)).toBe(54);
    expect(parseSfzKeyNumber("bb5", 0)).toBe(82);
    expect(parseSfzKeyNumber("72", 0)).toBe(72);

    const parsed = parseSfzText(SAMPLE_SALAMANDER_LIKE_SFZ, "VSCO Violin");
    expect(parsed.name).toBe("VSCO Violin");
    expect(parsed.defaultPath).toBe("Samples/Strings/");
    expect(parsed.macros["$REL"]).toBe("0.45");
    expect(parsed.regions).toHaveLength(4);
    expect(parsed.uniqueSamplePaths).toEqual([
      "Samples/Strings/Violin Soft F#3.wav",
      "Samples/Strings/Violin Soft F#4.wav",
      "Samples/Strings/Violin Forte F#4.wav",
      "Samples/Strings/Violin Forte C5.wav",
    ]);

    const r0 = parsed.regions[0]!;
    expect(r0.loKey).toBe(48); // c3
    expect(r0.hiKey).toBe(59); // b3
    expect(r0.rootKey).toBe(54); // f#3
    expect(r0.loVel).toBe(1);
    expect(r0.hiVel).toBe(64);
    expect(r0.releaseSec).toBe(0.45);
    expect(r0.loopMode).toBe("loop_continuous");
  });

  it("matches exact velocity layers, computes pitch playbackRate + gainScale, and falls back smoothly for out-of-range keys", () => {
    const parsed = parseSfzText(SAMPLE_SALAMANDER_LIKE_SFZ, "VSCO Violin");

    // Soft hit on F#4 (MIDI 66, vel 40) -> Violin Soft F#4 with -6dB gain & playbackRate 1.0
    const softHit = matchSfzRegion(parsed, 66, 40)!;
    expect(softHit.region.sample).toBe("Violin Soft F#4.wav");
    expect(softHit.playbackRate).toBeCloseTo(1.0, 5);
    expect(softHit.gainScale).toBeCloseTo(Math.pow(10, -6 / 20), 4);

    // Forte hit on F#4 (MIDI 66, vel 112) -> Violin Forte F#4 with +12 cents tune
    const forteHit = matchSfzRegion(parsed, 66, 112)!;
    expect(forteHit.region.sample).toBe("Violin Forte F#4.wav");
    expect(forteHit.playbackRate).toBeCloseTo(Math.pow(2, 12 / 1200), 5);
    expect(forteHit.gainScale).toBeCloseTo(1.0, 5);

    // Sparse key fallback (MIDI 84 above C5=72) -> picks nearest C5 zone shifted up 1 octave (2.0x)
    const highFallback = matchSfzRegion(parsed, 84, 100)!;
    expect(highFallback.region.sample).toBe("Violin Forte C5.wav");
    expect(highFallback.playbackRate).toBeCloseTo(2.0, 5);

    // ID helpers & AudioWorklet/COOP-COEP isolation detector
    const id = formatSfzInstrumentId("bank-1");
    expect(parseSfzInstrumentId(id)).toBe("bank-1");
    expect(parseSfzInstrumentId("gm:piano")).toBeNull();

    const ready = detectAudioWorkletIsolationReadiness({
      crossOriginIsolated: true,
      hasSharedArrayBuffer: true,
      hasAudioWorklet: true,
    });
    expect(ready.wasmSfizzReady).toBe(true);
    const fallback = detectAudioWorkletIsolationReadiness({
      crossOriginIsolated: false,
      hasSharedArrayBuffer: false,
      hasAudioWorklet: true,
    });
    expect(fallback.wasmSfizzReady).toBe(false);
  });
});
