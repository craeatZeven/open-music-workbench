import { ALL_GENRE_MAP, type AllGenreId } from "./genres-catalog.js";
import type { LayerRole } from "./schema.js";
import { resolveSfzSoundbankForRole } from "./sfz-soundbank-resolver.js";

export interface OpenPluginCatalogEntry {
  id: string;
  displayName: string;
  category: "instrument" | "eq" | "compressor" | "reverb" | "delay" | "saturation";
  spdxLicense: string;
  downloadUrl: string;
  reaperMatchNames: string[];
  isReaperBuiltin?: boolean;
  notes: string;
}

export interface RoleFxChainPlan {
  role: LayerRole;
  instrumentCandidates: string[];
  fxChain: Array<{ slot: "eq" | "compressor" | "reverb" | "saturation"; candidates: string[]; purpose: string }>;
  mixer: { volumeDb: number; pan: number; reverbSendGain?: number };
  recommendedSoundbankHint: string;
  resolvedInstrument?: string;
  resolvedFx?: string[];
  resolvedSfzPath?: string;
  resolvedSfzLabel?: string;
  missingOpenPlugins: OpenPluginCatalogEntry[];
}

export interface GenreFxChainPlan {
  genreId: AllGenreId;
  genreName: string;
  summary: string;
  reverbBus: { trackName: string; candidates: string[]; volumeDb: number };
  tracks: RoleFxChainPlan[];
  recommendedPlugins: OpenPluginCatalogEntry[];
  complianceNotice: string;
}

function plugin(displayName: string, category: OpenPluginCatalogEntry["category"], spdxLicense: string,
  downloadUrl: string, notes: string, isReaperBuiltin?: boolean): OpenPluginCatalogEntry {
  return { id: displayName.toLowerCase().replaceAll(" ", "-"), displayName, category, spdxLicense,
    downloadUrl, notes, reaperMatchNames: [displayName], isReaperBuiltin };
}

function builtin(name: string, category: OpenPluginCatalogEntry["category"], notes = "Included with REAPER.") {
  return plugin(name, category, "LicenseRef-REAPER", "https://www.reaper.fm/download.php", notes, true);
}

const sfizz = plugin("Sfizz", "instrument", "BSD-2-Clause", "https://sfz.tools/sfizz/", "Load an SFZ library.");
const surge = plugin("Surge XT", "instrument", "GPL-3.0-or-later", "https://surge-synthesizer.github.io/", "Select a factory preset.");
const vital = plugin("Vital", "instrument", "GPL-3.0-or-later", "https://github.com/mtytel/vital", "GPLv3 open-source synth (use community Vitalium or build from source to avoid proprietary EULA binaries).");
const dexed = plugin("Dexed", "instrument", "GPL-3.0-only", "https://asb2m10.github.io/dexed/", "FM synthesizer.");
const drum = plugin("DrumGizmo", "instrument", "LGPL-3.0-or-later", "https://drumgizmo.org/", "Load an open drum kit.");
const hall = plugin("Dragonfly Hall Reverb", "reverb", "GPL-3.0-or-later", "https://michaelwillis.github.io/dragonfly-reverb/", "Hall ambience.");
const room = plugin("Dragonfly Room Reverb", "reverb", "GPL-3.0-or-later", "https://michaelwillis.github.io/dragonfly-reverb/", "Room ambience.");
const eq = plugin("LSP Parametric Equalizer", "eq", "LGPL-3.0-or-later", "https://lsp-plug.in/", "Additional REAPER name variants may include a channel suffix.");
eq.reaperMatchNames.push("LSP Parametric EQ", "LSP Para EQ");
const synth = builtin("ReaSynth", "instrument");
const sampler = builtin("ReaSamplOmatic5000", "instrument", "Load a sample to produce sound.");
const reaeq = builtin("ReaEQ", "eq");
const comp = builtin("ReaComp", "compressor");
const verb = builtin("ReaVerbate", "reverb");

export const OPEN_PLUGIN_CATALOG = [sfizz, surge, vital, dexed, drum, hall, room, eq, synth, sampler,
  reaeq, comp, verb, builtin("ReaDelay", "delay")];

const roles = ["melody", "harmony", "bass", "drums"] as const satisfies readonly LayerRole[];
// Lead, harmony, bass, drums and shared ambience.
const profiles: Record<AllGenreId, readonly [OpenPluginCatalogEntry, OpenPluginCatalogEntry,
  OpenPluginCatalogEntry, OpenPluginCatalogEntry, OpenPluginCatalogEntry]> = {
  "pop-modern": [sfizz, dexed, surge, drum, hall],
  "rock-alt": [sfizz, surge, sfizz, drum, room],
  "metal-symphonic": [sfizz, sfizz, surge, drum, hall],
  "edm-house-future": [vital, surge, vital, sfizz, room],
  "synthwave-cyber": [surge, dexed, vital, sfizz, hall],
  "hiphop-trap-drill": [sfizz, dexed, vital, sfizz, room],
  "rnb-neosoul-funk": [dexed, sfizz, surge, drum, room],
  "jazz-bossa-folk": [sfizz, dexed, sfizz, drum, room],
  "film-epic-trailer": [sfizz, sfizz, surge, drum, hall],
  "jrpg-boss": [surge, sfizz, dexed, drum, hall],
  "chiptune-retro": [surge, dexed, surge, sfizz, room],
  "guofeng-pentatonic": [sfizz, sfizz, sfizz, drum, hall],
  "japan-anime-ost": [sfizz, surge, dexed, drum, hall],
  "classical-neoclassical": [sfizz, sfizz, sfizz, drum, hall],
  "ambient-postrock": [surge, sfizz, surge, drum, hall],
  "celtic-tango-world": [sfizz, sfizz, sfizz, drum, room],
};

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesPluginEntry(installedName: string, entry: OpenPluginCatalogEntry): boolean {
  const lower = installedName.toLowerCase();
  if (entry.category === "instrument" && /\b(effects?|fx)\b/i.test(lower)) {
    return false;
  }
  return entry.reaperMatchNames.some((query) => {
    const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegex(query.toLowerCase())}($|[^a-z0-9])`, "i");
    return pattern.test(lower);
  });
}

export function planGenreFxChain(genreId: AllGenreId,
  options?: {
    availablePlugins?: readonly string[];
    roles?: readonly LayerRole[];
    availableSoundbanks?: readonly string[];
    soundbanksDir?: string;
    sfzOverrides?: Partial<Record<LayerRole, string>>;
  }): GenreFxChainPlan {
  const genre = ALL_GENRE_MAP[genreId];
  const profile = profiles[genreId];
  const reverb = [profile[4], verb];
  const installed = options?.availablePlugins;
  const match = (entry: OpenPluginCatalogEntry) => {
    if (!installed?.length) return undefined;
    const hits = installed.filter((name) => matchesPluginEntry(name, entry));
    if (!hits.length) return undefined;
    if (entry.category === "instrument") {
      return hits.find((name) => /^(vst3?i|clapi|aui)\s*:/i.test(name)) ?? hits[0];
    }
    return hits[0];
  };
  const candidates = (entries: readonly OpenPluginCatalogEntry[]) => entries.flatMap((entry) => {
    const detected = match(entry);
    return detected ? [detected, ...entry.reaperMatchNames] : entry.reaperMatchNames;
  });
  const resolve = (entries: OpenPluginCatalogEntry[]) => entries.map(match).find(Boolean) ?? entries.at(-1)!.displayName;
  const recommended = new Set<OpenPluginCatalogEntry>();
  const tracks = roles.filter((role) => options?.roles?.includes(role) ?? true).map((role): RoleFxChainPlan => {
    const primary = profile[roles.indexOf(role)]!;
    const instruments = [...new Set([primary, primary === sfizz ? surge : sfizz,
      ...(role === "drums" ? [sampler] : []), synth])];
    const slots = [[eq, reaeq], [comp], reverb];
    const plugins = [...new Set([...instruments, ...slots.flat()])];
    plugins.forEach((entry) => recommended.add(entry));
    const mix = genre.trackMix[role];
    const resolveSfz = options?.availableSoundbanks !== undefined || options?.sfzOverrides !== undefined;
    const resolvedSfzPath = resolveSfz
      ? resolveSfzSoundbankForRole(
          genreId, role, options?.availableSoundbanks ?? [], options?.soundbanksDir, options?.sfzOverrides?.[role],
        )
      : undefined;
    const resolvedSfzLabel = resolvedSfzPath
      ? resolvedSfzPath.replace(/\\/g, "/").split("/").pop()!.replace(/\.sfz$/i, "")
      : undefined;
    return {
      role, instrumentCandidates: candidates(instruments),
      fxChain: [
        { slot: "eq", candidates: candidates(slots[0]!), purpose: "Shape the role's frequency balance." },
        { slot: "compressor", candidates: candidates(slots[1]!), purpose: "Control peaks." },
        { slot: "reverb", candidates: candidates(reverb), purpose: "Provide local ambience when routing without a bus." },
      ],
      mixer: { volumeDb: 20 * Math.log10(Math.max(mix.gain, 0.000001)), pan: mix.pan, reverbSendGain: mix.reverbSend },
      recommendedSoundbankHint: role === "drums"
        ? (primary === drum ? "Load the DrumGizmo Crocell kit." : "Try Salamander Drumkit in Sfizz.")
        : primary === sfizz
          ? (role === "harmony" && profile[4] === hall ? "Try VSCO 2 Community Edition strings in Sfizz."
            : role === "bass" ? "Try VSCO 2 Community Edition double bass in Sfizz."
            : "Try Salamander Grand Piano in Sfizz.")
          : `Select a ${role} factory preset in ${primary.displayName}.`,
      ...(installed && { resolvedInstrument: resolve(instruments), resolvedFx: slots.map(resolve) }),
      ...(resolvedSfzPath ? { resolvedSfzPath, resolvedSfzLabel } : {}),
      missingOpenPlugins: installed ? plugins.filter((entry) => !entry.isReaperBuiltin && !match(entry)) : [],
    };
  });
  return { genreId, genreName: genre.name, summary: genre.craftSummary,
    reverbBus: { trackName: "OMP Reverb", candidates: candidates(reverb), volumeDb: -6 },
    tracks, recommendedPlugins: [...recommended],
    complianceNotice: "The GPL does not generally apply to rendered audio merely because GPL software generated it. The project bundle never distributes plugin binaries. Sound libraries retain their own licenses." };
}
