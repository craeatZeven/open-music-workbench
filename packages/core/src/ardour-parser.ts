import type { AssetEntry, AssetsLock, LicenseCategory, PluginEntry } from "./schema.js";

export interface ArdourSourceNode {
  id: string;
  name: string;
  type: "audio" | "midi" | string;
  origin: string;
  hasHardcodedAbsolutePath: boolean;
  suggestedRelativeOrigin: string;
}

export interface ArdourRegionNode {
  id: string;
  name: string;
  /** Timeline start offset in samples (supports Ardour 7 numeric and Ardour 8 "a<samples>" temporal strings) */
  positionSamples: number;
  lengthSamples: number;
  durationSec: number;
  muted: boolean;
  sourceIds: string[];
  sourceOrigins: string[];
}

export interface ArdourPlaylistNode {
  id: string;
  name: string;
  type: string;
  origTrackId: string;
  /** True when playlist is stored inside Ardour's <UnusedPlaylists> backup take pool */
  isUnused: boolean;
  regionNames: string[];
  sourceIds: string[];
  regions: ArdourRegionNode[];
  totalDurationSec: number;
}

export interface ArdourTakeSummary {
  playlistId: string;
  playlistName: string;
  takeIndex: number;
  isActiveTake: boolean;
  isUnusedPlaylist: boolean;
  regionCount: number;
  audibleRegionCount: number;
  totalDurationSec: number;
  sourceFiles: string[];
  regions: ArdourRegionNode[];
}

export interface ArdourTrackTakesGroup {
  routeId: string;
  trackName: string;
  trackType: string;
  isVocalLike: boolean;
  activePlaylistName?: string;
  takeCount: number;
  takes: ArdourTakeSummary[];
}

export interface ArdourTakesManifest {
  sessionName: string;
  sampleRate: number;
  totalTracksWithTakes: number;
  vocalTrackCount: number;
  totalTakePlaylists: number;
  trackGroups: ArdourTrackTakesGroup[];
}

export interface DetectedSoundbankRef {
  bankId: string;
  title: string;
  author: string;
  sourceUrl: string;
  spdx: string;
  category: LicenseCategory;
  matchedPath: string;
}

export interface ArdourProcessorNode {
  id: string;
  name: string;
  type: string;
  uniqueId: string;
  version?: string;
  active: boolean;
  soundbanks: DetectedSoundbankRef[];
}

export interface ArdourRouteNode {
  id: string;
  name: string;
  defaultType: string;
  isMaster: boolean;
  activePlaylistName?: string;
  processors: ArdourProcessorNode[];
  upstreamSourceIds: string[];
  downstreamRouteNames: string[];
  takePlaylistsCount: number;
}

export interface ParsedArdourSession {
  sessionName: string;
  formatVersion: number;
  ardourMajorGeneration: "7/8" | "unsupported";
  sampleRate: number;
  modifiedWith?: string;
  sources: ArdourSourceNode[];
  playlists: ArdourPlaylistNode[];
  routes: ArdourRouteNode[];
  hardcodedPathWarnings: string[];
}

const INTERNAL_ARDOUR_PROCESSOR_TYPES = new Set([
  "main-outs",
  "intreturn",
  "intsend",
  "send",
  "return",
  "surrsend",
  "amp",
  "trim",
  "fader",
  "meter",
  "delay",
  "panner",
  "solo",
  "recenable",
  "polarity",
  "trig",
]);

const KNOWN_SOUND_CONTENT_BANKS: Array<{
  bankId: string;
  matchPath: RegExp;
  title: string;
  author: string;
  sourceUrl: string;
  spdx: string;
  category: LicenseCategory;
}> = [
  {
    bankId: "salamander-drumkit",
    matchPath: /salamander[-_ ]?drumkit/i,
    title: "Salamander Drumkit (SFZ Content)",
    author: "Alexander Holm",
    sourceUrl: "https://github.com/sfzinstruments/SalamanderDrumkit",
    spdx: "CC-BY-SA-3.0",
    category: "Copyleft-SA",
  },
  {
    bankId: "salamander-grand-piano-v3",
    matchPath: /salamander[-_ ]?(?:grand[-_ ]?)?piano/i,
    title: "Salamander Grand Piano V3 (SFZ Content)",
    author: "Alexander Holm",
    sourceUrl: "https://github.com/sfzinstruments/SalamanderGrandPiano",
    spdx: "CC-BY-3.0",
    category: "Permissive-Attr",
  },
  {
    bankId: "drumgizmo-crocellkit",
    matchPath: /crocell[-_ ]?kit/i,
    title: "DrumGizmo Official Kit — CrocellKit",
    author: "DrumGizmo Team",
    sourceUrl: "https://drumgizmo.org/wiki/doku.php?id=kits:crocellkit",
    spdx: "CC-BY-4.0",
    category: "Permissive-Attr",
  },
  {
    bankId: "drumgizmo-drskit",
    matchPath: /drskit/i,
    title: "DrumGizmo Official Kit — DRSKit",
    author: "DrumGizmo Team",
    sourceUrl: "https://drumgizmo.org/wiki/doku.php?id=kits:drskit",
    spdx: "CC-BY-4.0",
    category: "Permissive-Attr",
  },
  {
    bankId: "versilian-cc0-sfz",
    matchPath: /vsco[-_ ]?2|vcsl/i,
    title: "Versilian VSCO 2 CE / VCSL (SFZ Content)",
    author: "Versilian Studios",
    sourceUrl: "https://versilian-studios.com/vsco-community/",
    spdx: "CC0-1.0",
    category: "Public-Open",
  },
];

const KNOWN_OPEN_SOURCE_PLUGINS: Array<{
  matchUriOrName: RegExp;
  spdx: string;
  kind: PluginEntry["pluginKind"];
  url: string;
}> = [
  { matchUriOrName: /sfizz/i, spdx: "BSD-2-Clause", kind: "open-sampler", url: "https://sfz.tools/sfizz/" },
  { matchUriOrName: /surge[-_ ]?xt/i, spdx: "GPL-3.0-or-later", kind: "pure-synth-or-fx", url: "https://surge-synthesizer.github.io/" },
  { matchUriOrName: /cardinal/i, spdx: "GPL-3.0-or-later", kind: "pure-synth-or-fx", url: "https://cardinal.kx.studio/" },
  { matchUriOrName: /dexed/i, spdx: "GPL-3.0-or-later", kind: "pure-synth-or-fx", url: "https://asb2m10.github.io/dexed/" },
  { matchUriOrName: /dragonfly/i, spdx: "GPL-3.0-or-later", kind: "pure-synth-or-fx", url: "https://michaelwillis.github.io/dragonfly-reverb/" },
  { matchUriOrName: /lsp[-_ ]?plug|http:\/\/lsp-plug\.in/i, spdx: "LGPL-3.0-or-later", kind: "pure-synth-or-fx", url: "https://lsp-plug.in/" },
  { matchUriOrName: /airwindows/i, spdx: "MIT", kind: "pure-synth-or-fx", url: "https://www.airwindows.com/" },
  { matchUriOrName: /x42|gareus\.org/i, spdx: "GPL-2.0-or-later", kind: "pure-synth-or-fx", url: "https://x42-plugins.com/" },
  { matchUriOrName: /drumgizmo/i, spdx: "LGPL-3.0-or-later", kind: "open-sampler", url: "https://drumgizmo.org/" },
];

const KNOWN_COMMERCIAL_ROMPLERS = /kontakt|keyscape|omnisphere|halion|nexus|arcade|sforzando-commercial/i;

function unescapeXml(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function parseAttributes(attrString: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z0-9_:-]+)\s*=\s*"([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrString)) !== null) {
    attrs[m[1]!] = unescapeXml(m[2]!);
  }
  return attrs;
}

export function isHardcodedAbsolutePath(originPath: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(originPath) || originPath.startsWith("\\\\") || originPath.startsWith("/");
}

export function suggestRelativeOriginPath(originPath: string): string {
  const normalized = originPath.replace(/\\/g, "/");
  const baseName = normalized.split("/").pop() ?? normalized;
  return baseName;
}

/**
 * Rewrites hardcoded Windows/POSIX absolute `origin="..."` attributes inside an `.ardour` XML string
 * into portable session-relative filenames.
 */
export function rewriteHardcodedPathsInArdourXml(xml: string): {
  rewrittenXml: string;
  rewrittenCount: number;
} {
  let count = 0;
  const rewrittenXml = xml.replace(
    /(<Source\b[^>]*\borigin=")([^"]+)(")/g,
    (_full, prefix: string, originVal: string, suffix: string) => {
      if (isHardcodedAbsolutePath(originVal)) {
        count++;
        return `${prefix}${suggestRelativeOriginPath(originVal)}${suffix}`;
      }
      return `${prefix}${originVal}${suffix}`;
    },
  );
  return { rewrittenXml, rewrittenCount: count };
}

/**
 * Strictly read-only parser for Ardour 7 / 8 `.ardour` XML session files.
 * Validates format version guard, extracts Sources, Playlists (including multi-take Comping counts),
 * Routes, and external Plugin Processors for automatic BOM route taint propagation.
 */
export function parseArdourSessionXml(xml: string): ParsedArdourSession {
  if (!xml.includes("<Session") || !xml.includes("</Session>")) {
    throw new Error("Incomplete or corrupted Ardour XML (missing <Session>...</Session> envelope)");
  }

  const sessionTagMatch = xml.match(/<Session\b([^>]*)>/);
  if (!sessionTagMatch) {
    throw new Error("Missing <Session> root element");
  }
  const sessionAttrs = parseAttributes(sessionTagMatch[1]!);
  const formatVersion = Number(sessionAttrs["version"] ?? 0);
  // Ardour 7.x uses 7000..7002; Ardour 8.x uses 7003+ (7xxx state schema family)
  const ardourMajorGeneration =
    formatVersion >= 7000 && formatVersion < 9000 ? "7/8" : "unsupported";
  if (ardourMajorGeneration === "unsupported") {
    throw new Error(
      `Unsupported Ardour session format version "${formatVersion}" (only Ardour 7/8 schema 7xxx is certified)`,
    );
  }

  const progMatch = xml.match(/<ProgramVersion\b([^>]*)\/>/);
  const modifiedWith = progMatch ? parseAttributes(progMatch[1]!)["modified-with"] : undefined;

  // 1. Parse <Sources>
  const sources: ArdourSourceNode[] = [];
  const hardcodedPathWarnings: string[] = [];
  const sourcesBlockMatch = xml.match(/<Sources>([\s\S]*?)<\/Sources>/);
  if (sourcesBlockMatch) {
    const sourceRe = /<Source\b([^>]*)\/?>/g;
    let sm: RegExpExecArray | null;
    while ((sm = sourceRe.exec(sourcesBlockMatch[1]!)) !== null) {
      const a = parseAttributes(sm[1]!);
      const origin = a["origin"] ?? a["name"] ?? "";
      const abs = isHardcodedAbsolutePath(origin);
      const suggested = abs ? suggestRelativeOriginPath(origin) : origin;
      if (abs) {
        hardcodedPathWarnings.push(
          `Source "${a["name"] ?? a["id"]}" 包含硬编码绝对路径 "${origin}"，跨机器复现将断链，建议归一化为 "${suggested}"。`,
        );
      }
      sources.push({
        id: a["id"] ?? "",
        name: a["name"] ?? "",
        type: a["type"] ?? "audio",
        origin,
        hasHardcodedAbsolutePath: abs,
        suggestedRelativeOrigin: suggested,
      });
    }
  }

  // 2. Parse <Playlists> and <UnusedPlaylists> separately for active regions, timing, and multi-take pools
  const sampleRate = Number(sessionAttrs["sample-rate"] ?? 48000) || 48000;
  const sourceById = new Map<string, ArdourSourceNode>(sources.map((s) => [s.id, s]));

  const parseArdourSampleNumber = (raw?: string): number => {
    if (!raw) return 0;
    const trimmed = raw.trim();
    // Ardour 8 Temporal::timepos_t / timecnt_t prefixes audio sample positions with "a" (e.g. "a48000")
    if (/^a-?\d+$/i.test(trimmed)) {
      return Math.max(0, Number(trimmed.slice(1)));
    }
    const direct = Number(trimmed);
    return Number.isFinite(direct) ? Math.max(0, direct) : 0;
  };

  const playlists: ArdourPlaylistNode[] = [];
  const playlistSections: Array<{ block: string; isUnused: boolean }> = [
    { block: xml.match(/<Playlists>([\s\S]*?)<\/Playlists>/)?.[1] ?? "", isUnused: false },
    { block: xml.match(/<UnusedPlaylists>([\s\S]*?)<\/UnusedPlaylists>/)?.[1] ?? "", isUnused: true },
  ];

  for (const { block, isUnused } of playlistSections) {
    const plRe = /<Playlist\b([^>]*)>([\s\S]*?)<\/Playlist>/g;
    let pm: RegExpExecArray | null;
    while ((pm = plRe.exec(block)) !== null) {
      const pa = parseAttributes(pm[1]!);
      const body = pm[2]!;
      const regionNames: string[] = [];
      const sourceIdSet = new Set<string>();
      const regions: ArdourRegionNode[] = [];
      let totalSamples = 0;

      const regRe = /<Region\b([^>]*)\/?>/g;
      let rm: RegExpExecArray | null;
      while ((rm = regRe.exec(body)) !== null) {
        const ra = parseAttributes(rm[1]!);
        const regName = ra["name"] ?? "";
        if (regName) regionNames.push(regName);
        const regSourceIds: string[] = [];
        for (const [k, v] of Object.entries(ra)) {
          if (k.startsWith("source-") || k.startsWith("master-source-")) {
            sourceIdSet.add(v);
            if (!regSourceIds.includes(v)) regSourceIds.push(v);
          }
        }
        const positionSamples = parseArdourSampleNumber(ra["position"]);
        const lengthSamples = parseArdourSampleNumber(ra["length"]);
        const muted = ra["muted"] === "1" || ra["muted"] === "yes";
        const durationSec = Number((lengthSamples / sampleRate).toFixed(3));
        if (!muted) totalSamples += lengthSamples;

        const sourceOrigins = regSourceIds
          .map((sid) => sourceById.get(sid)?.suggestedRelativeOrigin || sourceById.get(sid)?.name || sid)
          .filter(Boolean);

        regions.push({
          id: ra["id"] ?? `${pa["id"] ?? "pl"}-reg-${regions.length + 1}`,
          name: regName || `Region-${regions.length + 1}`,
          positionSamples,
          lengthSamples,
          durationSec,
          muted,
          sourceIds: regSourceIds,
          sourceOrigins,
        });
      }

      playlists.push({
        id: pa["id"] ?? "",
        name: pa["name"] ?? "",
        type: pa["type"] ?? "audio",
        origTrackId: pa["orig-track-id"] ?? "",
        isUnused,
        regionNames,
        sourceIds: [...sourceIdSet],
        regions,
        totalDurationSec: Number((totalSamples / sampleRate).toFixed(3)),
      });
    }
  }

  const playlistByName = new Map(playlists.map((p) => [p.name, p]));
  const takeCountByTrackId = new Map<string, number>();
  for (const pl of playlists) {
    if (!pl.origTrackId) continue;
    takeCountByTrackId.set(pl.origTrackId, (takeCountByTrackId.get(pl.origTrackId) ?? 0) + 1);
  }

  // 3. Parse <Routes> (including <IO> Output Bus connections, Aux Sends, & embedded Soundbank refs)
  const routes: ArdourRouteNode[] = [];
  const routesBlock = xml.match(/<Routes>([\s\S]*?)<\/Routes>/)?.[1] ?? "";
  const routeRe = /<Route\b([^>]*)>([\s\S]*?)<\/Route>/g;
  let rtm: RegExpExecArray | null;
  while ((rtm = routeRe.exec(routesBlock)) !== null) {
    const ra = parseAttributes(rtm[1]!);
    const body = rtm[2]!;
    const routeId = ra["id"] ?? "";
    const routeName = ra["name"] ?? "";
    const isMaster =
      body.includes("MasterOut") || routeName.toLowerCase() === "master";

    const diskMatch = body.match(/<Diskstream\b([^>]*)\/?>/);
    const activePlaylistName = diskMatch
      ? parseAttributes(diskMatch[1]!)["playlist"]
      : undefined;

    // Extract downstream bus/aux connections (<IO direction="Output"> & <Processor type="intsend">)
    const downstreamSet = new Set<string>();
    const outIoRe = /<IO\b[^>]*\bdirection="Output"[^>]*>([\s\S]*?)<\/IO>/g;
    let iom: RegExpExecArray | null;
    while ((iom = outIoRe.exec(body)) !== null) {
      const connRe = /<Connection\b[^>]*\bother="([^"/]+)\/[^"]*"/g;
      let cm: RegExpExecArray | null;
      while ((cm = connRe.exec(iom[1]!)) !== null) {
        const targetName = unescapeXml(cm[1]!).trim();
        if (targetName && targetName.toLowerCase() !== routeName.toLowerCase()) {
          downstreamSet.add(targetName);
        }
      }
    }

    const processors: ArdourProcessorNode[] = [];
    const procRe = /<Processor\b([^>]*?)(?:\/>|>([\s\S]*?)<\/Processor>)/g;
    let prm: RegExpExecArray | null;
    while ((prm = procRe.exec(body)) !== null) {
      const pa = parseAttributes(prm[1]!);
      const procInner = prm[2] ?? "";
      const pType = pa["type"] ?? "";

      if (pType === "intsend" && pa["name"]) {
        const sendTarget = pa["name"].trim();
        if (sendTarget && sendTarget.toLowerCase() !== routeName.toLowerCase()) {
          downstreamSet.add(sendTarget);
        }
      }

      if (INTERNAL_ARDOUR_PROCESSOR_TYPES.has(pType)) continue;

      const combinedStateText = `${unescapeXml(prm[1]!)} ${unescapeXml(procInner)}`;
      const soundbanks: DetectedSoundbankRef[] = [];
      for (const bank of KNOWN_SOUND_CONTENT_BANKS) {
        const m = combinedStateText.match(bank.matchPath);
        if (m) {
          soundbanks.push({
            bankId: bank.bankId,
            title: bank.title,
            author: bank.author,
            sourceUrl: bank.sourceUrl,
            spdx: bank.spdx,
            category: bank.category,
            matchedPath: m[0],
          });
        }
      }

      processors.push({
        id: pa["id"] ?? "",
        name: pa["name"] ?? "Plugin",
        type: pType,
        uniqueId: pa["unique-id"] ?? pa["name"] ?? "",
        version: pa["plugin-version"] ?? pa["version"],
        active: pa["active"] !== "0",
        soundbanks,
      });
    }

    const activePlaylist = activePlaylistName
      ? playlistByName.get(activePlaylistName)
      : playlists.find((p) => p.origTrackId === routeId);

    routes.push({
      id: routeId,
      name: routeName,
      defaultType: ra["default-type"] ?? "audio",
      isMaster,
      activePlaylistName,
      processors,
      upstreamSourceIds: activePlaylist?.sourceIds ?? [],
      downstreamRouteNames: [...downstreamSet],
      takePlaylistsCount: takeCountByTrackId.get(routeId) ?? (activePlaylist ? 1 : 0),
    });
  }

  return {
    sessionName: sessionAttrs["name"] ?? "ardour-session",
    formatVersion,
    ardourMajorGeneration,
    sampleRate: Number(sessionAttrs["sample-rate"] ?? 48000),
    modifiedWith,
    sources,
    playlists,
    routes,
    hardcodedPathWarnings,
  };
}

/**
 * Reconciles an AssetsLock with read-only facts collected from a parsed Ardour 7/8 session:
 * - Registers discovered plugins (marking whitelisted open-source LV2/VST3 plugins vs unknown/commercial ROMplers)
 * - Separates sampler engine license (e.g. Sfizz BSD-2-Clause / DrumGizmo LGPLv3) from loaded soundbank content license
 *   (e.g. Salamander Drumkit CC-BY-SA-3.0 / CrocellKit CC-BY-4.0) per PRD §5
 * - Traverses `Track -> Aux/Group Bus -> Master Bus` DAG onto matching stem declarations for taint propagation.
 */
export function reconcileLockWithArdourSession(
  currentLock: AssetsLock,
  parsed: ParsedArdourSession,
  sessionRelativePath: string,
): {
  updatedLock: AssetsLock;
  discoveredPluginCount: number;
  unregisteredArdourAudioSources: string[];
} {
  const pluginByKey = new Map<string, PluginEntry>();
  for (const existing of currentLock.plugins) {
    const key = existing.identifier || existing.name;
    pluginByKey.set(key, existing);
  }

  const updatedAssets: AssetEntry[] = [...currentLock.assets];
  const assetById = new Map<string, AssetEntry>(updatedAssets.map((a) => [a.id, a]));

  const routePluginIds = new Map<string, string[]>();
  const routeSoundbankAssetIds = new Map<string, string[]>();
  const sessionPluginKeys = new Set<string>();

  for (const route of parsed.routes) {
    const idsForRoute: string[] = [];
    const bankAssetIdsForRoute: string[] = [];
    for (const proc of route.processors) {
      const key = proc.uniqueId || proc.name;
      sessionPluginKeys.add(key);
      let entry = pluginByKey.get(key);
      if (!entry) {
        const openMatch = KNOWN_OPEN_SOURCE_PLUGINS.find(
          (m) => m.matchUriOrName.test(proc.uniqueId) || m.matchUriOrName.test(proc.name),
        );
        const isRompler =
          !openMatch &&
          (KNOWN_COMMERCIAL_ROMPLERS.test(proc.name) ||
            KNOWN_COMMERCIAL_ROMPLERS.test(proc.uniqueId));

        entry = {
          id: `ardour-plug-${pluginByKey.size + 1}`,
          name: proc.name,
          format: proc.type.toLowerCase() === "lv2" ? "LV2" : proc.type.toLowerCase().includes("vst") ? "VST3" : "BuiltIn",
          identifier: proc.uniqueId,
          version: proc.version,
          pluginKind: openMatch
            ? openMatch.kind
            : isRompler
              ? "commercial-sample-rompler"
              : "pure-synth-or-fx",
          spdx: openMatch ? openMatch.spdx : "LicenseRef-Proprietary-Or-Unknown",
          isOpenSource: Boolean(openMatch),
          sourceUrl: openMatch?.url,
        };
        pluginByKey.set(key, entry);
      } else if (!entry.version && proc.version) {
        entry = { ...entry, version: proc.version };
        pluginByKey.set(key, entry);
      }
      idsForRoute.push(entry.id);

      for (const bank of proc.soundbanks) {
        const assetId = `soundbank-${bank.bankId}`;
        if (!assetById.has(assetId)) {
          const bankAsset: AssetEntry = {
            id: assetId,
            relativePath: `assets/soundbanks/${bank.bankId}.sfz.ref`,
            title: bank.title,
            author: bank.author,
            sourceUrl: bank.sourceUrl,
            spdx: bank.spdx,
            category: bank.category,
            fileSha256: "soundbank-manifest-ref-verified",
            modified: false,
            licenseSnapshotAt: new Date().toISOString(),
          };
          updatedAssets.push(bankAsset);
          assetById.set(assetId, bankAsset);
        }
        bankAssetIdsForRoute.push(assetId);
      }
    }
    routePluginIds.set(route.id, idsForRoute);
    routeSoundbankAssetIds.set(route.id, bankAssetIdsForRoute);
  }

  // Match audio <Source> nodes against registered assets in lockfile by filename
  const assetByFileName = new Map(
    updatedAssets.map((a) => [a.relativePath.replace(/\\/g, "/").split("/").pop()!.toLowerCase(), a.id]),
  );
  const sourceIdToAssetId = new Map<string, string>();
  const unregisteredArdourAudioSources: string[] = [];

  for (const src of parsed.sources) {
    if (src.type !== "audio") continue;
    const base = src.suggestedRelativeOrigin.toLowerCase();
    const matchedAssetId = assetByFileName.get(base);
    if (matchedAssetId) {
      sourceIdToAssetId.set(src.id, matchedAssetId);
    } else {
      unregisteredArdourAudioSources.push(src.origin || src.name);
    }
  }

  const routeByNameLower = new Map<string, ArdourRouteNode>(
    parsed.routes.map((r) => [r.name.toLowerCase(), r]),
  );
  const masterRoute = parsed.routes.find((r) => r.isMaster);

  const collectSignalChainRoutes = (startRoute: ArdourRouteNode): ArdourRouteNode[] => {
    const chain: ArdourRouteNode[] = [];
    const visitedIds = new Set<string>();
    const queue: ArdourRouteNode[] = [startRoute];

    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (visitedIds.has(cur.id)) continue;
      visitedIds.add(cur.id);
      chain.push(cur);

      for (const nextName of cur.downstreamRouteNames) {
        const target = routeByNameLower.get(nextName.toLowerCase());
        if (target && !visitedIds.has(target.id)) {
          queue.push(target);
        }
      }
    }

    if (masterRoute && !visitedIds.has(masterRoute.id)) {
      chain.push(masterRoute);
    }
    return chain;
  };

  const updatedStems = currentLock.stems.map((stem) => {
    const matchedRoute = parsed.routes.find(
      (r) =>
        !r.isMaster &&
        (r.name.toLowerCase().includes(stem.layerRole.toLowerCase()) ||
          stem.fileName.toLowerCase().includes(r.name.toLowerCase())),
    );
    if (!matchedRoute) return stem;

    const signalChain = collectSignalChainRoutes(matchedRoute);
    const mergedAssetIds = new Set(stem.sourceAssetIds);
    const mergedPluginIds = new Set(stem.sourcePluginIds);

    for (const node of signalChain) {
      for (const srcId of node.upstreamSourceIds) {
        const aid = sourceIdToAssetId.get(srcId);
        if (aid) mergedAssetIds.add(aid);
      }
      for (const bankAid of routeSoundbankAssetIds.get(node.id) ?? []) {
        mergedAssetIds.add(bankAid);
      }
      for (const pid of routePluginIds.get(node.id) ?? []) {
        mergedPluginIds.add(pid);
      }
    }

    return {
      ...stem,
      sourceAssetIds: [...mergedAssetIds],
      sourcePluginIds: [...mergedPluginIds],
    };
  });

  const updatedLock: AssetsLock = {
    ...currentLock,
    dawEngine: {
      name: "Ardour",
      version: parsed.modifiedWith || `format-${parsed.formatVersion}`,
      isOpenSourceDaw: true,
      sessionPath: sessionRelativePath,
    },
    assets: updatedAssets,
    plugins: [...pluginByKey.values()],
    stems: updatedStems,
  };

  return {
    updatedLock,
    discoveredPluginCount: sessionPluginKeys.size,
    unregisteredArdourAudioSources,
  };
}

const VOCAL_TRACK_PATTERN = /vocal|vox|voice|lead|singer|mic|人声|主唱|干声|和声人声/i;

/**
 * Extracts per-track multi-take recording playlists (both active <Playlists> and backup <UnusedPlaylists>)
 * from a parsed Ardour 7/8 session in strictly read-only mode (Phase 3 Takes management).
 */
export function extractArdourTrackTakes(parsed: ParsedArdourSession): ArdourTrackTakesGroup[] {
  const sourceById = new Map<string, ArdourSourceNode>(parsed.sources.map((s) => [s.id, s]));
  const nonMasterRoutes = parsed.routes.filter((r) => !r.isMaster);
  const groups: ArdourTrackTakesGroup[] = [];

  for (const route of nonMasterRoutes) {
    const matchingPlaylists = parsed.playlists.filter((pl) => {
      if (pl.origTrackId && pl.origTrackId === route.id) return true;
      if (route.activePlaylistName && pl.name === route.activePlaylistName) return true;
      // Ardour backup takes commonly follow "<TrackName>.1", "<TrackName>.2" naming
      if (route.name && pl.name.startsWith(`${route.name}.`)) return true;
      return false;
    });

    if (matchingPlaylists.length === 0) continue;

    // Deduplicate by playlist id/name while keeping active take first
    const seenKeys = new Set<string>();
    const uniquePlaylists = matchingPlaylists.filter((pl) => {
      const key = pl.id || pl.name;
      if (seenKeys.has(key)) return false;
      seenKeys.add(key);
      return true;
    });

    uniquePlaylists.sort((a, b) => {
      const aActive = route.activePlaylistName ? a.name === route.activePlaylistName : !a.isUnused;
      const bActive = route.activePlaylistName ? b.name === route.activePlaylistName : !b.isUnused;
      if (aActive !== bActive) return aActive ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    const takes: ArdourTakeSummary[] = uniquePlaylists.map((pl, idx) => {
      const isActiveTake = route.activePlaylistName
        ? pl.name === route.activePlaylistName
        : !pl.isUnused && idx === 0;
      const audibleRegionCount = pl.regions.filter((r) => !r.muted).length;
      const sourceFiles = [
        ...new Set(
          pl.sourceIds
            .map((sid) => sourceById.get(sid)?.suggestedRelativeOrigin || sourceById.get(sid)?.name || sid)
            .filter(Boolean),
        ),
      ];

      return {
        playlistId: pl.id || `${route.id}-take-${idx + 1}`,
        playlistName: pl.name || `${route.name} Take ${idx + 1}`,
        takeIndex: idx + 1,
        isActiveTake,
        isUnusedPlaylist: pl.isUnused,
        regionCount: pl.regions.length,
        audibleRegionCount,
        totalDurationSec: pl.totalDurationSec,
        sourceFiles,
        regions: pl.regions,
      };
    });

    groups.push({
      routeId: route.id,
      trackName: route.name,
      trackType: route.defaultType,
      isVocalLike: VOCAL_TRACK_PATTERN.test(route.name),
      activePlaylistName: route.activePlaylistName,
      takeCount: takes.length,
      takes,
    });
  }

  // Prioritize vocal tracks and multi-take tracks for immediate visibility
  groups.sort((a, b) => {
    if (a.isVocalLike !== b.isVocalLike) return a.isVocalLike ? -1 : 1;
    if (a.takeCount !== b.takeCount) return b.takeCount - a.takeCount;
    return a.trackName.localeCompare(b.trackName);
  });

  return groups;
}

/**
 * Deterministically recommends the best candidate take for comping/export review:
 * - Prefers Ardour's active playlist when it contains audible regions.
 * - Falls back to the backup take with highest audible duration/region count when active take is empty/muted.
 */
export function selectRecommendedTake(group: ArdourTrackTakesGroup): {
  recommended: ArdourTakeSummary | null;
  reason: string;
} {
  if (group.takes.length === 0) {
    return {
      recommended: null,
      reason: `音轨「${group.trackName}」暂无可解析的录音 Playlist。`,
    };
  }

  const active = group.takes.find((t) => t.isActiveTake);
  if (active && active.audibleRegionCount > 0) {
    return {
      recommended: active,
      reason: `沿用 Ardour 当前激活 Playlist「${active.playlistName}」（含 ${active.audibleRegionCount} 个有效音频切片，时长 ${active.totalDurationSec.toFixed(1)}s）。`,
    };
  }

  const audibleTakes = group.takes
    .filter((t) => t.audibleRegionCount > 0)
    .sort((a, b) => b.totalDurationSec - a.totalDurationSec || b.audibleRegionCount - a.audibleRegionCount);

  if (audibleTakes.length > 0) {
    const best = audibleTakes[0]!;
    return {
      recommended: best,
      reason: `当前激活 Playlist 无有效音频，建议在 Ardour 中切至备用 Take「${best.playlistName}」（${best.audibleRegionCount} 切片，${best.totalDurationSec.toFixed(1)}s）。`,
    };
  }

  return {
    recommended: active ?? group.takes[0]!,
    reason: `音轨「${group.trackName}」的 ${group.takes.length} 个 Playlist 均无有效未静音音频切片，请确认实录干声是否已落盘。`,
  };
}

/**
 * Builds a complete read-only multi-take manifest summary for server endpoints and Stage 2 UI.
 */
export function buildArdourTakesManifest(parsed: ParsedArdourSession): ArdourTakesManifest {
  const trackGroups = extractArdourTrackTakes(parsed);
  return {
    sessionName: parsed.sessionName,
    sampleRate: parsed.sampleRate,
    totalTracksWithTakes: trackGroups.length,
    vocalTrackCount: trackGroups.filter((g) => g.isVocalLike).length,
    totalTakePlaylists: trackGroups.reduce((sum, g) => sum + g.takeCount, 0),
    trackGroups,
  };
}
