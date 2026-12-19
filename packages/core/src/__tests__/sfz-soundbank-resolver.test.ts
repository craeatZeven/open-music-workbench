import { describe, expect, it } from "vitest";
import { ALL_GENRE_BLUEPRINTS } from "../genres-catalog.js";
import { planGenreFxChain } from "../reaper-fx-chains.js";
import {
  GENRE_ROLE_SFZ_PREFERENCES,
  extractSfzPathFromReaperVst3Chunk,
  patchReaperVst3ChunkWithSfz,
  resolveSfzSoundbankForRole,
  toPlatformAgnosticSfzPath,
} from "../sfz-soundbank-resolver.js";

const BLANK_SFIZZ_CHUNK =
  "WgAAAAEAAAAFAAAAAAAAAAEAAAAAAAAAAEAAAAAAAAAAACAAAAEAAAAAPAAAAAAA3EMAAAAAAgAAAAEAAAAKAAAAAwAAAAAA/////wMAAAAHACaTST8KAAAAAD8LAAAAgD8AAAAAAAAAAA==";

const REAL_LIBRARY = [
  "Salamander-Grand-Piano-v3/Salamander Grand Piano V3.sfz",
  "VSCO-2-CE/UprightPiano.sfz",
  "VSCO-2-CE/VSUpright1.sfz",
  "VSCO-2-CE/ViolinEnsSusVib.sfz",
  "VSCO-2-CE/ViolinEns-KS.sfz",
  "VSCO-2-CE/ViolaEnsSusVib.sfz",
  "VSCO-2-CE/CelloEnsSusVib.sfz",
  "VSCO-2-CE/ContrabassSusVB.sfz",
  "VSCO-2-CE/ContrabassPizz.sfz",
  "VSCO-2-CE/FluteSusVib.sfz",
  "VSCO-2-CE/FHornSus.sfz",
  "VSCO-2-CE/TrumpetSusVib.sfz",
  "VSCO-2-CE/Harp.sfz",
  "VSCO-2-CE/Timpani.sfz",
  "VSCO-2-CE/SViolinVib.sfz",
  "VSCO-2-CE/Marimba.sfz",
  "DrumGizmo-MuldjordKit/DrumGizmo/MuldjordKit/Stereo/DrumGizmo MuldjordKit.sfz",
  "DrumGizmo-MuldjordKit/DrumGizmo/MuldjordKit/Multi/Snare top.sfz",
  "DrumGizmo-MuldjordKit/DrumGizmo/MuldjordKit/Multi/Kickdrum left.sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Discord GM Bank - Melodic-test.sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Drums/001-Standard Kit.sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Drums/017-Power Kit.sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Drums/025-Electronic Kit.sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Drums/026-TR-808 Kit.sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Drums/027-TR-909 Kit.sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Drums/033-Jazz Kit.sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Drums/041-Brush Kit.sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Drums/049-Orchestra Kit.sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Melodic/001-Acoustic Grand Piano.sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Melodic/005-Electric Piano 1.sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Melodic/025-Acoustic Guitar (nylon).sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Melodic/026-Acoustic Guitar (steel).sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Melodic/028-Electric Guitar (clean).sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Melodic/030-Overdriven Guitar.sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Melodic/031-Distortion Guitar.sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Melodic/033-Acoustic Bass.sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Melodic/034-Electric Bass (finger).sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Melodic/035-Electric Bass (pick).sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Melodic/039-Synth Bass 1.sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Melodic/049-String Ensemble 1.sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Melodic/053-Choir Aahs.sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Melodic/078-Shakuhachi.sfz",
  "Discord-SFZ-GM-Bank/Discord GM/Melodic/108-Koto.sfz",
];

function chunkBytes(): Buffer {
  return Buffer.from(BLANK_SFIZZ_CHUNK, "base64");
}

function encodeChunk(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

function buildChunk(options: {
  compSize?: number;
  flags?: number;
  version?: bigint;
  strLen?: number;
  pathBytes?: Uint8Array;
  terminator?: number;
  tail?: Uint8Array;
  trailer?: Uint8Array;
} = {}): string {
  const pathBytes = options.pathBytes ?? new Uint8Array();
  const strLen = options.strLen ?? pathBytes.length + 1;
  const tail = options.tail ?? new Uint8Array();
  const trailer = options.trailer ?? new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0]);
  const stateLength = 12 + Math.max(strLen, 0) + tail.length;
  const compSize = options.compSize ?? stateLength;
  const bytes = Buffer.alloc(8 + stateLength + trailer.length);
  bytes.writeUInt32LE(compSize, 0);
  bytes.writeUInt32LE(options.flags ?? 1, 4);
  bytes.writeBigUInt64LE(options.version ?? 5n, 8);
  bytes.writeInt32LE(strLen, 16);
  if (pathBytes.length) bytes.set(pathBytes, 20);
  if (strLen > pathBytes.length) {
    bytes[20 + strLen - 1] = options.terminator ?? 0;
  }
  bytes.set(tail, 20 + Math.max(strLen, 0));
  bytes.set(trailer, 8 + stateLength);
  return encodeChunk(bytes);
}

describe("REAPER Sfizz VST3 vst_chunk protocol", () => {
  it("extracts and patches the real blank REAPER 7.86 / Sfizz 1.2.3 chunk while preserving tail bytes", () => {
    expect(extractSfzPathFromReaperVst3Chunk(BLANK_SFIZZ_CHUNK)).toBe("");

    const original = chunkBytes();
    expect(original.length).toBe(106);
    expect(original.readUInt32LE(0)).toBe(90);
    expect(original.readUInt32LE(4)).toBe(1);
    expect(original.readBigUInt64LE(8)).toBe(5n);
    expect(original.readInt32LE(16)).toBe(1);
    expect(original[20]).toBe(0);

    const windowsPath = "D:\\MusicLibs\\Salamander-Grand-Piano-v3\\Salamander Grand Piano V3.sfz";
    const expectedPath = "D:/MusicLibs/Salamander-Grand-Piano-v3/Salamander Grand Piano V3.sfz";
    const patchedBase64 = patchReaperVst3ChunkWithSfz(BLANK_SFIZZ_CHUNK, windowsPath);
    expect(extractSfzPathFromReaperVst3Chunk(patchedBase64)).toBe(expectedPath);

    const patched = Buffer.from(patchedBase64, "base64");
    const pathBytes = Buffer.byteLength(expectedPath + "\0", "utf8");
    const oldTail = original.subarray(20 + 1, 8 + 90);
    const oldTrailer = original.subarray(8 + 90);
    expect(patched.readUInt32LE(0)).toBe(12 + pathBytes + oldTail.length);
    expect(patched.readUInt32LE(4)).toBe(1);
    expect(patched.readBigUInt64LE(8)).toBe(5n);
    expect(patched.readInt32LE(16)).toBe(pathBytes);
    expect(patched.subarray(20, 20 + pathBytes - 1).toString("utf8")).toBe(expectedPath);
    expect(patched[20 + pathBytes - 1]).toBe(0);
    expect(patched.subarray(20 + pathBytes, 8 + patched.readUInt32LE(0))).toEqual(oldTail);
    expect(patched.subarray(8 + patched.readUInt32LE(0))).toEqual(oldTrailer);

    // A second patch replaces the previous path and keeps the same tail/trailer.
    const nextPath = "D:/MusicLibs/VSCO-2-CE/ViolinEnsSusVib.sfz";
    const repatchedBase64 = patchReaperVst3ChunkWithSfz(patchedBase64, nextPath);
    expect(extractSfzPathFromReaperVst3Chunk(repatchedBase64)).toBe(nextPath);
    const repatched = Buffer.from(repatchedBase64, "base64");
    expect(repatched.subarray(repatched.readUInt32LE(0) + 8)).toEqual(oldTrailer);
  });

  it("supports non-ASCII UTF-8 paths and the exact 4096-byte limit", () => {
    const unicodePath = "D:/MusicLibs/国风音色/古筝 Koto.sfz";
    const patched = patchReaperVst3ChunkWithSfz(BLANK_SFIZZ_CHUNK, unicodePath);
    expect(extractSfzPathFromReaperVst3Chunk(patched)).toBe(unicodePath);

    const maxPath = "D:/" + "a".repeat(4096 - 4 - 3) + ".sfz";
    expect(Buffer.byteLength(maxPath, "utf8")).toBe(4096);
    expect(extractSfzPathFromReaperVst3Chunk(patchReaperVst3ChunkWithSfz(BLANK_SFIZZ_CHUNK, maxPath))).toBe(maxPath);

    const tooLong = "D:/" + "a".repeat(4097 - 4 - 3) + ".sfz";
    expect(() => patchReaperVst3ChunkWithSfz(BLANK_SFIZZ_CHUNK, tooLong)).toThrow(/4096/);
  });

  it("rejects invalid sfz paths before touching the chunk", () => {
    for (const badPath of [
      "", "   ", "D:/MusicLibs/piano.sf2", "D:/MusicLibs/piano.wav", "D:/MusicLibs/piano.sfz.bak",
      "D:/MusicLibs/pi\0ano.sfz", "D:/MusicLibs/pi\nano.sfz", "D:/MusicLibs/pi\rano.sfz", "D:/MusicLibs/pi\tano.sfz",
    ]) {
      expect(() => patchReaperVst3ChunkWithSfz(BLANK_SFIZZ_CHUNK, badPath)).toThrow();
    }
  });

  it("rejects malformed, truncated, wrong-version and out-of-bounds chunks", () => {
    const validPath = new TextEncoder().encode("D:/MusicLibs/x.sfz");
    expect(() => extractSfzPathFromReaperVst3Chunk("")).toThrow();
    expect(() => extractSfzPathFromReaperVst3Chunk("not base64!!")).toThrow();
    expect(() => extractSfzPathFromReaperVst3Chunk("AAAA")).toThrow(/shorter/);
    // component state exceeds outer bounds
    const good = chunkBytes();
    const truncated = good.subarray(0, 40);
    expect(() => extractSfzPathFromReaperVst3Chunk(encodeChunk(truncated))).toThrow(/bounds/);
    // component state shorter than 12 bytes
    expect(() => extractSfzPathFromReaperVst3Chunk(buildChunk({ compSize: 8 }))).toThrow();
    // unsupported future version
    expect(() => extractSfzPathFromReaperVst3Chunk(buildChunk({ version: 6n, pathBytes: validPath }))).toThrow(/version/);
    // strLen = 0
    expect(() => extractSfzPathFromReaperVst3Chunk(buildChunk({ strLen: 0 }))).toThrow(/length/);
    // strLen extends past component state
    expect(() => extractSfzPathFromReaperVst3Chunk(
      buildChunk({ pathBytes: validPath, strLen: 600, compSize: 100 }),
    )).toThrow(/length/);
    // missing NUL terminator
    expect(() => extractSfzPathFromReaperVst3Chunk(buildChunk({ pathBytes: validPath, terminator: 65 }))).toThrow(/NUL/);
    // invalid UTF-8 path bytes
    expect(() => extractSfzPathFromReaperVst3Chunk(buildChunk({ pathBytes: new Uint8Array([0xff, 0xfe]) }))).toThrow(/UTF-8/);
  });

  it("normalizes platform separators without altering other path content", () => {
    expect(toPlatformAgnosticSfzPath("D:\\MusicLibs\\VSCO-2-CE\\FluteSusVib.sfz"))
      .toBe("D:/MusicLibs/VSCO-2-CE/FluteSusVib.sfz");
    expect(toPlatformAgnosticSfzPath("D:/MusicLibs/a.sfz")).toBe("D:/MusicLibs/a.sfz");
  });
});

describe("SFZ soundbank resolver", () => {
  it("declares preferences for all 16 genres and four roles", () => {
    expect(ALL_GENRE_BLUEPRINTS).toHaveLength(16);
    for (const { id } of ALL_GENRE_BLUEPRINTS) {
      for (const role of ["melody", "harmony", "bass", "drums"] as const) {
        expect(GENRE_ROLE_SFZ_PREFERENCES[id][role].length).toBeGreaterThan(0);
      }
    }
  });

  it("matches real Salamander, VSCO-2-CE, DrumGizmo Stereo and Discord GM libraries for every genre and role", () => {
    const resolved = new Map<string, string | undefined>();
    for (const { id } of ALL_GENRE_BLUEPRINTS) {
      for (const role of ["melody", "harmony", "bass", "drums"] as const) {
        const path = resolveSfzSoundbankForRole(id, role, REAL_LIBRARY, "D:\\MusicLibs");
        expect(path, `${id}/${role}`).toBeTruthy();
        expect(path!.startsWith("D:/MusicLibs/")).toBe(true);
        expect(path!.toLowerCase()).not.toContain("/multi/");
        expect(path!.toLowerCase()).not.toContain("-test.sfz");
        expect(path!.toLowerCase()).not.toContain("-ks.sfz");
        resolved.set(`${id}/${role}`, path);
      }
    }

    expect(resolved.get("pop-modern/melody")).toBe("D:/MusicLibs/Salamander-Grand-Piano-v3/Salamander Grand Piano V3.sfz");
    expect(resolved.get("pop-modern/harmony")).toBe("D:/MusicLibs/Salamander-Grand-Piano-v3/Salamander Grand Piano V3.sfz");
    expect(resolved.get("pop-modern/bass")).toBe("D:/MusicLibs/Discord-SFZ-GM-Bank/Discord GM/Melodic/034-Electric Bass (finger).sfz");
    expect(resolved.get("pop-modern/drums"))
      .toBe("D:/MusicLibs/DrumGizmo-MuldjordKit/DrumGizmo/MuldjordKit/Stereo/DrumGizmo MuldjordKit.sfz");
    expect(resolved.get("rock-alt/melody")).toBe("D:/MusicLibs/Discord-SFZ-GM-Bank/Discord GM/Melodic/028-Electric Guitar (clean).sfz");
    expect(resolved.get("rock-alt/drums"))
      .toBe("D:/MusicLibs/DrumGizmo-MuldjordKit/DrumGizmo/MuldjordKit/Stereo/DrumGizmo MuldjordKit.sfz");
    expect(resolved.get("metal-symphonic/melody"))
      .toBe("D:/MusicLibs/Discord-SFZ-GM-Bank/Discord GM/Melodic/031-Distortion Guitar.sfz");
    expect(resolved.get("edm-house-future/bass")).toBe("D:/MusicLibs/Discord-SFZ-GM-Bank/Discord GM/Melodic/039-Synth Bass 1.sfz");
    expect(resolved.get("edm-house-future/drums")).toBe("D:/MusicLibs/Discord-SFZ-GM-Bank/Discord GM/Drums/025-Electronic Kit.sfz");
    expect(resolved.get("hiphop-trap-drill/drums")).toBe("D:/MusicLibs/Discord-SFZ-GM-Bank/Discord GM/Drums/026-TR-808 Kit.sfz");
    expect(resolved.get("synthwave-cyber/drums")).toBe("D:/MusicLibs/Discord-SFZ-GM-Bank/Discord GM/Drums/026-TR-808 Kit.sfz");
    expect(resolved.get("rnb-neosoul-funk/melody")).toBe("D:/MusicLibs/Discord-SFZ-GM-Bank/Discord GM/Melodic/005-Electric Piano 1.sfz");
    expect(resolved.get("jazz-bossa-folk/bass")).toBe("D:/MusicLibs/Discord-SFZ-GM-Bank/Discord GM/Melodic/033-Acoustic Bass.sfz");
    expect(resolved.get("jazz-bossa-folk/drums")).toBe("D:/MusicLibs/Discord-SFZ-GM-Bank/Discord GM/Drums/033-Jazz Kit.sfz");
    expect(resolved.get("film-epic-trailer/melody")).toBe("D:/MusicLibs/VSCO-2-CE/ViolinEnsSusVib.sfz");
    expect(resolved.get("film-epic-trailer/bass")).toBe("D:/MusicLibs/VSCO-2-CE/ContrabassSusVB.sfz");
    expect(resolved.get("jrpg-boss/melody")).toBe("D:/MusicLibs/VSCO-2-CE/SViolinVib.sfz");
    expect(resolved.get("chiptune-retro/bass")).toBe("D:/MusicLibs/Discord-SFZ-GM-Bank/Discord GM/Melodic/039-Synth Bass 1.sfz");
    expect(resolved.get("guofeng-pentatonic/melody")).toBe("D:/MusicLibs/Discord-SFZ-GM-Bank/Discord GM/Melodic/108-Koto.sfz");
    expect(resolved.get("guofeng-pentatonic/harmony")).toBe("D:/MusicLibs/VSCO-2-CE/Harp.sfz");
    expect(resolved.get("japan-anime-ost/melody")).toBe("D:/MusicLibs/VSCO-2-CE/SViolinVib.sfz");
    expect(resolved.get("classical-neoclassical/melody"))
      .toBe("D:/MusicLibs/Salamander-Grand-Piano-v3/Salamander Grand Piano V3.sfz");
    expect(resolved.get("classical-neoclassical/harmony")).toBe("D:/MusicLibs/VSCO-2-CE/ViolinEnsSusVib.sfz");
    expect(resolved.get("classical-neoclassical/drums")).toBe("D:/MusicLibs/VSCO-2-CE/Timpani.sfz");
    expect(resolved.get("ambient-postrock/melody")).toBe("D:/MusicLibs/Discord-SFZ-GM-Bank/Discord GM/Melodic/028-Electric Guitar (clean).sfz");
    expect(resolved.get("celtic-tango-world/harmony")).toBe("D:/MusicLibs/VSCO-2-CE/Harp.sfz");
  });

  it("honors explicit overrides including excluded Multi/-test fragments and validates them", () => {
    const multiFile = "D:/MusicLibs/DrumGizmo-MuldjordKit/DrumGizmo/MuldjordKit/Multi/Snare top.sfz";
    expect(resolveSfzSoundbankForRole("pop-modern", "drums", REAL_LIBRARY, "D:\\MusicLibs", multiFile)).toBe(multiFile);
    const relativeOverride = "Discord-SFZ-GM-Bank/Discord GM/Drums/017-Power Kit.sfz";
    expect(resolveSfzSoundbankForRole("pop-modern", "drums", [], "D:\\MusicLibs", relativeOverride))
      .toBe("D:/MusicLibs/" + relativeOverride);
    expect(() => resolveSfzSoundbankForRole("pop-modern", "melody", [], "D:\\MusicLibs", "D:/MusicLibs/x.txt"))
      .toThrow(/\.sfz/);
    expect(() => resolveSfzSoundbankForRole("pop-modern", "melody", [], "D:\\MusicLibs", "D:/MusicLibs/a\0b.sfz"))
      .toThrow();
  });

  it("skips -test, /Multi/ and keyswitch files and falls back to role keywords in custom folders", () => {
    const excluded = [
      "piano-test.sfz",
      "Drums/Multi/Kit.sfz",
      "VSCO-2-CE/ViolinEns-KS.sfz",
      "Discord GM Bank-test.sfz",
    ];
    for (const role of ["melody", "harmony", "bass", "drums"] as const) {
      expect(resolveSfzSoundbankForRole("pop-modern", role, excluded, "C:/Libs")).toBeUndefined();
    }
    expect(resolveSfzSoundbankForRole("pop-modern", "melody", ["my-piano.sfz"], "C:/MyLibs"))
      .toBe("C:/MyLibs/my-piano.sfz");
    expect(resolveSfzSoundbankForRole("classical-neoclassical", "harmony", ["strings.sfz"], "C:/MyLibs"))
      .toBe("C:/MyLibs/strings.sfz");
    expect(resolveSfzSoundbankForRole("jazz-bossa-folk", "bass", ["sub/custom_bass.sfz"]))
      .toBe("sub/custom_bass.sfz");
    expect(resolveSfzSoundbankForRole("rock-alt", "drums", ["Acoustic Drum Kit.sfz"], "C:/MyLibs"))
      .toBe("C:/MyLibs/Acoustic Drum Kit.sfz");
  });

  it("populates planGenreFxChain sfz resolution only when soundbank options are provided", () => {
    const plain = planGenreFxChain("pop-modern", { availablePlugins: [] });
    for (const track of plain.tracks) {
      expect(track.resolvedSfzPath).toBeUndefined();
      expect(track.resolvedSfzLabel).toBeUndefined();
    }
    const resolved = planGenreFxChain("pop-modern", {
      availablePlugins: ["VST3i: Sfizz", "VST3: Dragonfly Hall Reverb"],
      availableSoundbanks: REAL_LIBRARY,
      soundbanksDir: "D:\\MusicLibs",
    });
    expect(resolved.tracks.map(({ role }) => role)).toEqual(["melody", "harmony", "bass", "drums"]);
    expect(resolved.tracks[0]).toMatchObject({
      resolvedInstrument: "VST3i: Sfizz",
      resolvedSfzPath: "D:/MusicLibs/Salamander-Grand-Piano-v3/Salamander Grand Piano V3.sfz",
      resolvedSfzLabel: "Salamander Grand Piano V3",
    });
    expect(resolved.tracks[3]).toMatchObject({
      resolvedSfzPath: "D:/MusicLibs/DrumGizmo-MuldjordKit/DrumGizmo/MuldjordKit/Stereo/DrumGizmo MuldjordKit.sfz",
      resolvedSfzLabel: "DrumGizmo MuldjordKit",
    });
    const overridden = planGenreFxChain("pop-modern", {
      roles: ["melody"],
      availablePlugins: ["VST3i: Surge XT"],
      sfzOverrides: { melody: "D:/MusicLibs/Discord-SFZ-GM-Bank/Discord GM/Melodic/108-Koto.sfz" },
    });
    expect(overridden.tracks[0]).toMatchObject({
      resolvedInstrument: "VST3i: Surge XT",
      resolvedSfzPath: "D:/MusicLibs/Discord-SFZ-GM-Bank/Discord GM/Melodic/108-Koto.sfz",
      resolvedSfzLabel: "108-Koto",
    });
  });
});
