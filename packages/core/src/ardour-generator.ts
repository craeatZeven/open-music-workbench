import { exportProjectToMidi, type DrumMapTarget } from "./midi.js";
import {
  applySpatialMixPreset,
  resolveEffectiveTrackMix,
  type SpatialMixPresetId,
} from "./mixing.js";
import type { OmpProject, TrackLayer } from "./schema.js";

export interface GeneratedFileEntry {
  /** Session-relative path inside `daw/ardour-session/` */
  relativePath: string;
  content: string | Uint8Array;
}

export interface ArdourSeedOptions {
  sampleRate?: number;
  drumMapTarget?: DrumMapTarget;
  /** Optional 3D spatial soundstage preset applied to initial Ardour mix parameters */
  spatialMixPreset?: SpatialMixPresetId;
  /** LV2 synth URI for melodic tracks (defaults to Surge XT / Sfizz open-source LV2 URIs) */
  melodicSynthLv2Uri?: string;
  drumSamplerLv2Uri?: string;
}

export interface ArdourSeedSessionBundle {
  sessionSlug: string;
  sessionFileRelativePath: string;
  files: GeneratedFileEntry[];
  directories: string[];
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function sanitizeSlug(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned || "omp-ardour-session";
}

function buildSingleLayerProject(project: OmpProject, layer: TrackLayer): OmpProject {
  return {
    ...project,
    layers: project.layers.map((l) =>
      l.id === layer.id ? l : { ...l, notes: [] },
    ),
  };
}

/**
 * Generates a complete, valid Ardour 8 (format version 7003) seed session directory structure:
 * - `<slug>.ardour` main XML with Sources, Playlists, Regions, Locations, TempoMap, Master Bus & 4 MIDI/Synth Routes
 * - `interchange/<slug>/midifiles/*.mid` with strictly session-relative `origin` paths (zero Windows drive letters)
 * - `interchange/<slug>/audiofiles/` & `peaks/` directory descriptors
 */
export function generateArdourSeedSession(
  project: OmpProject,
  options?: ArdourSeedOptions,
): ArdourSeedSessionBundle {
  const sampleRate = options?.sampleRate ?? 48000;
  const drumMapTarget = options?.drumMapTarget ?? "salamander-drumkit";
  const drumLv2 = options?.drumSamplerLv2Uri ?? "http://sfztools.github.io/sfizz";
  const melodicLv2 = options?.melodicSynthLv2Uri ?? "https://surge-synthesizer.github.io/lv2/surge-xt";

  const effectiveProject = options?.spatialMixPreset
    ? applySpatialMixPreset(project, options.spatialMixPreset).project
    : project;

  const slug = sanitizeSlug(effectiveProject.id);
  const interchangeAudioDir = `interchange/${slug}/audiofiles`;
  const interchangeMidiDir = `interchange/${slug}/midifiles`;
  const directories = [
    interchangeAudioDir,
    interchangeMidiDir,
    "peaks",
    "plugins",
  ];

  let nextId = 100;
  const allocId = () => nextId++;

  const totalTicks = project.sections.reduce((acc, s) => {
    const beats = s.timeSignature[0] * (4 / s.timeSignature[1]);
    return acc + Math.round(project.ppq * beats) * s.barCount;
  }, 0);
  const tickToSamples = (tick: number) =>
    Math.round(((tick / project.ppq) * (60 / project.bpm)) * sampleRate);
  const totalSamples = tickToSamples(totalTicks);

  const files: GeneratedFileEntry[] = [];
  const sourceXmlLines: string[] = [];
  const playlistXmlLines: string[] = [];
  const routeXmlLines: string[] = [];

  // Master Bus Route
  const masterRouteId = allocId();
  const masterPannerId = allocId();
  routeXmlLines.push(
    `    <Route id="${masterRouteId}" name="Master" default-type="audio" strict-io="0" active="1" denormal-protection="0" meter-point="MeterPostFader">`,
    `      <PresentationInfo order="0" flags="MasterOut,OrderSet" color="3909633791"/>`,
    `      <Processor id="${masterPannerId}" name="Master Out" active="1" type="main-outs"/>`,
    `    </Route>`,
  );

  effectiveProject.layers.forEach((layer, idx) => {
    const midiFileName = `0${idx + 1}-${layer.role}.mid`;
    const singleProj = buildSingleLayerProject(effectiveProject, layer);
    const { midiBytes } = exportProjectToMidi(singleProj, { drumMapTarget });

    files.push({
      relativePath: `${interchangeMidiDir}/${midiFileName}`,
      content: midiBytes,
    });

    const sourceId = allocId();
    const routeId = allocId();
    const playlistId = allocId();
    const regionId = allocId();
    const synthProcId = allocId();
    const ampProcId = allocId();
    const pannerId = allocId();

    const lv2Uri = layer.role === "drums" || layer.role === "harmony" ? drumLv2 : melodicLv2;
    const lv2Name = lv2Uri.includes("sfizz") ? "Sfizz" : "Surge XT";
    const mix = resolveEffectiveTrackMix(layer);
    // Ardour stereo panner range is 0.0 (Hard Left) .. 0.5 (Center) .. 1.0 (Hard Right)
    const ardourPanPos = Number(((mix.pan + 1) / 2).toFixed(3));
    const hasCustomEq =
      mix.eq.hpfHz >= 20 ||
      Math.abs(mix.eq.lowDb) >= 0.1 ||
      Math.abs(mix.eq.midDb) >= 0.1 ||
      Math.abs(mix.eq.highDb) >= 0.1;

    // Strictly relative origin filename (Ardour resolves inside interchange/<slug>/midifiles/)
    sourceXmlLines.push(
      `    <Source id="${sourceId}" name="${escapeXmlAttr(midiFileName)}" type="midi" flags="Writable,CanRename" channel="0" origin="${escapeXmlAttr(midiFileName)}"/>`,
    );

    playlistXmlLines.push(
      `    <Playlist id="${playlistId}" name="${escapeXmlAttr(layer.name)}.1" type="midi" orig-track-id="${routeId}" shared-with-ids="" frozen="0">`,
      `      <Region id="${regionId}" name="${escapeXmlAttr(layer.role)}" start="0" position="0" length="${totalSamples}" beat="0" length-beats="${totalTicks / effectiveProject.ppq}" type="midi" source-0="${sourceId}" master-source-0="${sourceId}" opaque="0"/>`,
      `    </Playlist>`,
    );

    const eqProcXml = hasCustomEq
      ? [
          `      <Processor id="${allocId()}" name="LSP Parametric Equalizer x8 Stereo" active="1" type="lv2" unique-id="http://lsp-plug.in/plugins/lv2/para_equalizer_x8_stereo" count="1" custom="0" omp-hpf-hz="${mix.eq.hpfHz}" omp-low-db="${mix.eq.lowDb}" omp-mid-db="${mix.eq.midDb}" omp-high-db="${mix.eq.highDb}"/>`,
        ]
      : [];

    routeXmlLines.push(
      `    <Route id="${routeId}" name="${escapeXmlAttr(layer.name)}" default-type="midi" strict-io="1" active="1" muted="${layer.muted ? 1 : 0}" soloed="${layer.solo ? 1 : 0}">`,
      `      <PresentationInfo order="${idx + 1}" flags="MidiTrack,OrderSet" color="2105376255"/>`,
      `      <Processor id="${synthProcId}" name="${escapeXmlAttr(lv2Name)}" active="1" type="lv2" unique-id="${escapeXmlAttr(lv2Uri)}" count="1" custom="0"/>`,
      ...eqProcXml,
      `      <Processor id="${ampProcId}" name="Amp" active="1" type="amp" gain="${mix.gain.toFixed(3)}"/>`,
      `      <Pannable id="${pannerId}"><Controllable name="pan-azimuth" value="${ardourPanPos}"/></Pannable>`,
      `      <Diskstream playlist="${escapeXmlAttr(layer.name)}.1" id="${allocId()}" name="${escapeXmlAttr(layer.name)}" speed="1"/>`,
      `    </Route>`,
    );
  });

  // Section Locations
  const locationXmlLines: string[] = [
    `    <Location id="${allocId()}" name="session" start="a0" end="a${totalSamples}" flags="IsSessionRange" locked="0"/>`,
  ];
  let secCursorTicks = 0;
  for (const sec of [...project.sections].sort((a, b) => a.startBar - b.startBar)) {
    const beats = sec.timeSignature[0] * (4 / sec.timeSignature[1]);
    const lenTicks = Math.round(project.ppq * beats) * sec.barCount;
    const startS = tickToSamples(secCursorTicks);
    const endS = tickToSamples(secCursorTicks + lenTicks);
    locationXmlLines.push(
      `    <Location id="${allocId()}" name="${escapeXmlAttr(`[${sec.kind}] ${sec.name} (${sec.keyTonic} ${sec.keyMode})`)}" start="a${startS}" end="a${endS}" flags="IsMark" locked="0"/>`,
    );
    secCursorTicks += lenTicks;
  }

  const firstSec = project.sections[0]!;
  const ardourXml = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<Session version="7003" name="${escapeXmlAttr(slug)}" sample-rate="${sampleRate}" end-is-free="0" id-counter="${allocId()}" name-counter="1" event-counter="0" vca-counter="1">`,
    `  <ProgramVersion created-with="Open Music Workbench 0.2.0" modified-with="Ardour 8.6-compatible"/>`,
    `  <Sources>`,
    ...sourceXmlLines,
    `  </Sources>`,
    `  <Regions/>`,
    `  <Selection/>`,
    `  <Locations>`,
    ...locationXmlLines,
    `  </Locations>`,
    `  <Bundles/>`,
    `  <VCAManager/>`,
    `  <Routes>`,
    ...routeXmlLines,
    `  </Routes>`,
    `  <Playlists>`,
    ...playlistXmlLines,
    `  </Playlists>`,
    `  <UnusedPlaylists/>`,
    `  <TempoMap superclocks-per-second="282240000">`,
    `    <Tempos>`,
    `      <Tempo npm="${project.bpm}" enpm="${project.bpm}" sclock="0" qn="0" bbt="1|1|0" locked-to-meter="0" continuing="0" active="1" note-type="4" beats-per-minute="${project.bpm}"/>`,
    `    </Tempos>`,
    `    <Meters>`,
    `      <Meter sclock="0" qn="0" bbt="1|1|0" note-value="${firstSec.timeSignature[1]}" divisions-per-bar="${firstSec.timeSignature[0]}"/>`,
    `    </Meters>`,
    `  </TempoMap>`,
    `</Session>`,
    "",
  ].join("\n");

  const sessionFileRelativePath = `${slug}.ardour`;
  files.unshift({
    relativePath: sessionFileRelativePath,
    content: ardourXml,
  });

  return {
    sessionSlug: slug,
    sessionFileRelativePath,
    files,
    directories,
  };
}
