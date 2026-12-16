import { describe, expect, it } from "vitest";
import { ALL_GENRE_BLUEPRINTS } from "../genres-catalog.js";
import { OPEN_PLUGIN_CATALOG, planGenreFxChain } from "../reaper-fx-chains.js";

describe("REAPER genre FX plans", () => {
  it("covers all 16 genres and four roles with stock fallbacks and licensed recommendations", () => {
    expect(ALL_GENRE_BLUEPRINTS).toHaveLength(16);
    for (const { id } of ALL_GENRE_BLUEPRINTS) {
      const plan = planGenreFxChain(id, { availablePlugins: [] });
      expect(plan.tracks.map(({ role }) => role)).toEqual(["melody", "harmony", "bass", "drums"]);
      for (const track of plan.tracks) {
        expect(track.instrumentCandidates.length).toBeGreaterThan(1);
        expect(track.instrumentCandidates.at(-1)).toBe("ReaSynth");
        expect(track.resolvedInstrument).toBe("ReaSynth");
        expect(track.resolvedFx).toEqual(["ReaEQ", "ReaComp", "ReaVerbate"]);
        expect(Number.isFinite(track.mixer.volumeDb)).toBe(true);
        expect(Math.abs(track.mixer.pan)).toBeLessThanOrEqual(1);
        expect(track.mixer.reverbSendGain).toBeGreaterThanOrEqual(0);
        expect(track.recommendedSoundbankHint).not.toBe("");
        expect(track.missingOpenPlugins.length).toBeGreaterThan(0);
      }
    }
    for (const entry of OPEN_PLUGIN_CATALOG) {
      expect(entry.spdxLicense).toMatch(/^(GPL|LGPL|BSD|LicenseRef-REAPER)/);
      expect(entry.downloadUrl).toMatch(/^https:\/\//);
    }
  });

  it("resolves discovered names case-insensitively and avoids matching effects or substrings as instruments", () => {
    const { tracks } = planGenreFxChain("pop-modern", {
      roles: ["melody"], availablePlugins: ["VST3i: SFIZZ", "VST3: Dragonfly Hall Reverb"],
    });
    expect(tracks).toHaveLength(1);
    expect(tracks[0]).toMatchObject({
      resolvedInstrument: "VST3i: SFIZZ", resolvedFx: ["ReaEQ", "ReaComp", "VST3: Dragonfly Hall Reverb"],
    });
    expect(tracks[0]!.missingOpenPlugins.map(({ displayName }) => displayName))
      .toEqual(["Surge XT", "LSP Parametric Equalizer"]);

    // Vitalizer and Surge XT Effects must NOT match Vital / Surge XT instruments.
    const edm = planGenreFxChain("edm-house-future", {
      roles: ["melody", "harmony"],
      availablePlugins: ["VST3: Vitalizer MK2", "VST3: Surge XT Effects", "VST3i: Surge XT"],
    });
    expect(edm.tracks[0]!.resolvedInstrument).toBe("ReaSynth");
    expect(edm.tracks[1]!.resolvedInstrument).toBe("VST3i: Surge XT");
    expect(OPEN_PLUGIN_CATALOG.find((p) => p.id === "drumgizmo")?.spdxLicense).toBe("LGPL-3.0-or-later");
    expect(OPEN_PLUGIN_CATALOG.find((p) => p.id === "vital")?.downloadUrl).toContain("github.com/mtytel/vital");
  });
});
