import { describe, expect, it } from "vitest";
import {
  SPATIAL_MIX_PRESETS,
  applySpatialMixPreset,
  createDefaultOmpProject,
  generateArdourSeedSession,
  parseArdourSessionXml,
  reconcileLockWithArdourSession,
  resolveEffectiveTrackMix,
  type AssetsLock,
} from "../index.js";

describe("3D Spatial Soundstage Mixing Presets, Per-Track HPF/3-Band EQ & Ardour Auto-Initial-Mix", () => {
  it("applies orchestral-seating & modern-pop presets purely without mutating notes, separating pan & HPF cleanly", () => {
    const base = createDefaultOmpProject();
    const notesBefore = JSON.stringify(base.layers.map((l) => l.notes));

    // 1. Orchestral seating: melody panned left, harmony spread, bass right-rear, upper tracks HPF >= 120Hz
    const orch = applySpatialMixPreset(base, "orchestral-seating");
    expect(orch.preset.id).toBe("orchestral-seating");
    expect(orch.recommendedReverb).toBe(SPATIAL_MIX_PRESETS["orchestral-seating"].recommendedReverb);
    expect(JSON.stringify(orch.project.layers.map((l) => l.notes))).toBe(notesBefore);

    const orchMelody = orch.project.layers.find((l) => l.role === "melody")!;
    const orchHarmony = orch.project.layers.find((l) => l.role === "harmony")!;
    const orchBass = orch.project.layers.find((l) => l.role === "bass")!;
    expect(orchMelody.pan).toBeLessThan(0);
    expect(orchBass.pan).toBeGreaterThan(0);
    expect(orchMelody.eq?.hpfHz).toBeGreaterThanOrEqual(120);
    expect(orchHarmony.eq?.hpfHz).toBeGreaterThanOrEqual(120);
    expect(orchBass.eq?.hpfHz).toBeLessThanOrEqual(40);

    // 2. Modern pop: melody, bass, drums locked center (pan=0); harmony pushed wide & mid-carved
    const pop = applySpatialMixPreset(base, "modern-pop");
    const popMelody = pop.project.layers.find((l) => l.role === "melody")!;
    const popBass = pop.project.layers.find((l) => l.role === "bass")!;
    const popDrums = pop.project.layers.find((l) => l.role === "drums")!;
    const popHarmony = pop.project.layers.find((l) => l.role === "harmony")!;
    expect(popMelody.pan).toBe(0);
    expect(popBass.pan).toBe(0);
    expect(popDrums.pan).toBe(0);
    expect(Math.abs(popHarmony.pan ?? 0)).toBeGreaterThanOrEqual(0.4);
    expect(popHarmony.eq?.midDb).toBeLessThan(0);

    // 3. resolveEffectiveTrackMix provides safe clamped defaults
    const resolved = resolveEffectiveTrackMix(base.layers[0]!);
    expect(resolved.gain).toBe(1);
    expect(resolved.pan).toBe(0);
    expect(resolved.eq.hpfHz).toBe(0);
  });

  it("embeds Amp gain, stereo Panner seating, and open-source LSP Parametric EQ LV2 into generated Ardour 8 seed XML", () => {
    const base = createDefaultOmpProject();
    const seed = generateArdourSeedSession(base, {
      spatialMixPreset: "orchestral-seating",
    });

    const ardourEntry = seed.files.find((f) => f.relativePath.endsWith(".ardour"))!;
    expect(ardourEntry).toBeDefined();
    const xml = String(ardourEntry.content);

    // Contains Amp gain, stereo panner azimuth, and open-source LSP EQ with HPF/3-band metadata
    expect(xml).toContain('type="amp" gain=');
    expect(xml).toContain('<Controllable name="pan-azimuth" value=');
    expect(xml).toContain("http://lsp-plug.in/plugins/lv2/para_equalizer_x8_stereo");
    expect(xml).toContain('omp-hpf-hz="140"');

    // Read-only Ardour parser & BOM reconciliation recognizes LSP EQ as 100% open-source (LGPL-3.0-or-later)
    const parsed = parseArdourSessionXml(xml);
    const dummyLock: AssetsLock = {
      $schema: "https://open-music-workbench.org/schemas/assets.lock.v0.1.schema.json",
      lockVersion: "0.1.0",
      chosenProjectLicenses: { master: "CC-BY-4.0", composition: "CC0-1.0" },
      assets: [],
      plugins: [],
      stems: [],
    };
    const reconciled = reconcileLockWithArdourSession(
      dummyLock,
      parsed,
      `daw/ardour-session/${seed.sessionFileRelativePath}`,
    );
    const lspEq = reconciled.updatedLock.plugins.find((p) =>
      p.identifier?.includes("lsp-plug.in"),
    );
    expect(lspEq).toBeDefined();
    expect(lspEq?.isOpenSource).toBe(true);
    expect(lspEq?.spdx).toBe("LGPL-3.0-or-later");
  });
});
