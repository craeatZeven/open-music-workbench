import { z } from "zod";

export const OMP_SCHEMA_URL =
  "https://open-music-workbench.org/schemas/project.omp.v0.1.schema.json";
export const ASSETS_LOCK_SCHEMA_URL =
  "https://open-music-workbench.org/schemas/assets.lock.v0.1.schema.json";

export const SectionKindSchema = z.enum([
  "Intro",
  "Verse",
  "PreChorus",
  "Chorus",
  "Bridge",
  "Instrumental",
  "Outro",
]);
export type SectionKind = z.infer<typeof SectionKindSchema>;

export const MusicalModeSchema = z.enum([
  "major",
  "minor",
  "dorian",
  "lydian",
  "phrygian",
  "mixolydian",
  "pentatonic-major",
  "pentatonic-minor",
  "harmonic-minor",
  "phrygian-dominant",
  "miyako-bushi",
]);
export type MusicalMode = z.infer<typeof MusicalModeSchema>;

export const SectionSpecSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: SectionKindSchema,
  startBar: z.number().int().min(1),
  barCount: z.number().int().min(1),
  keyTonic: z.string().min(1),
  keyMode: MusicalModeSchema,
  timeSignature: z.tuple([z.number().int().min(1), z.union([z.literal(2), z.literal(4), z.literal(8), z.literal(16)])]),
});
export type SectionSpec = z.infer<typeof SectionSpecSchema>;

export const ChordEventSchema = z.object({
  id: z.string().min(1),
  symbol: z.string().min(1),
  startTick: z.number().int().min(0),
  durationTicks: z.number().int().min(1),
  comment: z.string().optional(),
});
export type ChordEvent = z.infer<typeof ChordEventSchema>;

export const LayerRoleSchema = z.enum(["drums", "bass", "harmony", "melody"]);
export type LayerRole = z.infer<typeof LayerRoleSchema>;

export const TrackSoundPaletteSchema = z.enum([
  "felt-piano",
  "warm-strings",
  "eastern-pluck",
  "scifi-ambient",
  "retro-chiptune",
]);
export type TrackSoundPalette = z.infer<typeof TrackSoundPaletteSchema>;

export const NoteEventSchema = z.object({
  id: z.string().min(1),
  midi: z.number().int().min(0).max(127),
  startTick: z.number().int().min(0),
  durationTicks: z.number().int().min(1),
  velocity: z.number().int().min(1).max(127),
  lyric: z.string().optional(),
  phoneme: z.string().optional(),
});
export type NoteEvent = z.infer<typeof NoteEventSchema>;

export const TrackEqSchema = z.object({
  /** High-pass filter cutoff in Hz (0 = bypass; e.g. 100–160Hz cuts low-end mud on upper tracks) */
  hpfHz: z.number().min(0).max(500).default(0),
  /** Low shelf gain in dB (~180Hz) */
  lowDb: z.number().min(-12).max(12).default(0),
  /** Mid peaking gain in dB (~1.2kHz) */
  midDb: z.number().min(-12).max(12).default(0),
  /** High shelf gain in dB (~6kHz) */
  highDb: z.number().min(-12).max(12).default(0),
});
export type TrackEq = z.infer<typeof TrackEqSchema>;

export const TrackLayerSchema = z.object({
  id: z.string().min(1),
  role: LayerRoleSchema,
  name: z.string().min(1),
  midiChannel: z.number().int().min(1).max(16),
  muted: z.boolean(),
  notes: z.array(NoteEventSchema),
  /** Optional per-track instrument override; inherits studio global palette when omitted */
  instrumentPalette: TrackSoundPaletteSchema.optional(),
  /** Optional fine-grained instrument ID (e.g. "gm:music_box" or "sf2:<bankId>:<presetIdx>") */
  instrumentId: z.string().min(1).optional(),
  /** Optional per-track channel strip gain (0.0 - 1.5, default 1.0) */
  gain: z.number().min(0).max(1.5).optional(),
  /** Optional per-track stereo pan (-1.0 left to +1.0 right, default 0) */
  pan: z.number().min(-1).max(1).optional(),
  /** Optional per-track high-pass filter & 3-band EQ channel strip */
  eq: TrackEqSchema.optional(),
  /** Optional per-track reverb depth send (0.0 dry to 1.0 hall) */
  reverbSend: z.number().min(0).max(1).optional(),
  /** Optional per-track solo flag */
  solo: z.boolean().optional(),
  /** Optional accent hex color for UI */
  color: z.string().optional(),
});
export type TrackLayer = z.infer<typeof TrackLayerSchema>;

export const AudioTrackClipSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  fileName: z.string().min(1),
  durationSec: z.number().min(0.05),
  startSec: z.number().min(0).default(0),
  gain: z.number().min(0).max(1.5).default(0.85),
  pan: z.number().min(-1).max(1).default(0),
  muted: z.boolean().default(false),
  solo: z.boolean().default(false),
  loop: z.boolean().default(false),
  color: z.string().default("#f472b6"),
});
export type AudioTrackClip = z.infer<typeof AudioTrackClipSchema>;

export const OmpProjectSchema = z.object({
  $schema: z.string().default(OMP_SCHEMA_URL),
  ompVersion: z.literal("0.1.0"),
  id: z.string().min(1),
  title: z.string().min(1),
  artist: z.string().default("Open Music Creator"),
  description: z.string().default(""),
  genreTags: z.array(z.string()).default([]),
  moodTags: z.array(z.string()).default([]),
  bpm: z.number().min(20).max(300),
  ppq: z.literal(960),
  sections: z.array(SectionSpecSchema).min(1),
  chords: z.array(ChordEventSchema),
  layers: z.array(TrackLayerSchema).min(1),
  audioTracks: z.array(AudioTrackClipSchema).optional(),
});
export type OmpProject = z.infer<typeof OmpProjectSchema>;

export const LicenseCategorySchema = z.enum([
  "Own-Original",
  "Public-Open",
  "Permissive-Attr",
  "Copyleft-SA",
  "GPL-Content",
  "Non-Free-NC",
  "Non-Free-ND",
  "Commercial-Mix-Only",
  "Voicebank-Custom",
  "Unknown",
]);
export type LicenseCategory = z.infer<typeof LicenseCategorySchema>;

export const VoicebankEngineSchema = z.enum([
  "OpenUTAU",
  "DiffSinger",
  "UTAU",
  "SynthesizerV",
  "Other",
]);
export type VoicebankEngine = z.infer<typeof VoicebankEngineSchema>;

export const VoicebankTermsSchema = z.object({
  voicebankName: z.string().min(1).optional(),
  voicebankVersion: z.string().optional(),
  engine: VoicebankEngineSchema.optional(),
  termsUrl: z.string().optional(),
  capturedAt: z.string().optional(),
  /** 是否允许商用（未明示时默认拒绝） */
  allowsCommercial: z.boolean().optional(),
  /** 是否要求署名（未明示时默认要求署名） */
  requiresAttribution: z.boolean().optional(),
  /** 指定的署名文案/格式 */
  attributionText: z.string().optional(),
  /** 题材限制清单（如禁止政治/宗教/R-18/仇恨言论等） */
  contentRestrictions: z.array(z.string()).optional(),
  /** 是否明示允许公开独立人声干声（未明示时默认拒绝按 CC0/CC-BY 放出） */
  allowsDryStem: z.boolean().optional(),
  /** 是否禁用于 AI 训练或声纹克隆（未明示时默认 true = 禁止） */
  prohibitsAiTraining: z.boolean().optional(),
  /** 兼容旧版布尔字段（与 prohibitsAiTraining 互补） */
  allowsAiTraining: z.boolean().optional(),
  /** 可读条款原文或核心条款摘要快照 */
  snapshotText: z.string(),
  /** 自动渲染的结构化可读 Markdown 条款快照 */
  snapshotMarkdown: z.string().optional(),
});
export type VoicebankTerms = z.infer<typeof VoicebankTermsSchema>;

export const AssetEntrySchema = z.object({
  id: z.string().min(1),
  relativePath: z.string().min(1),
  title: z.string().min(1),
  author: z.string().min(1),
  sourceUrl: z.string().min(1),
  spdx: z.string().min(1),
  category: LicenseCategorySchema,
  fileSha256: z.string().min(16),
  pcmSha256: z.string().optional(),
  modified: z.boolean(),
  modificationNote: z.string().optional(),
  containsIdentifiableVocal: z.boolean().optional(),
  voicebankTerms: VoicebankTermsSchema.optional(),
  licenseSnapshotAt: z.string(),
  licenseSnapshotText: z.string().optional(),
});
export type AssetEntry = z.infer<typeof AssetEntrySchema>;

export const PluginEntrySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  format: z.enum(["LV2", "VST3", "CLAP", "AU", "BuiltIn"]).default("LV2"),
  identifier: z.string().optional(),
  version: z.string().optional(),
  pluginKind: z.enum(["pure-synth-or-fx", "commercial-sample-rompler", "open-sampler"]),
  spdx: z.string().min(1),
  isOpenSource: z.boolean(),
  sourceUrl: z.string().optional(),
});
export type PluginEntry = z.infer<typeof PluginEntrySchema>;

export const StemDeclarationSchema = z.object({
  id: z.string().min(1),
  fileName: z.string().min(1),
  layerRole: z.enum(["drums", "bass", "harmony", "melody", "vocal", "fx", "bus"]),
  sourceAssetIds: z.array(z.string()),
  sourcePluginIds: z.array(z.string()),
  publishAsOpenStem: z.boolean(),
  chosenLicense: z.string().optional(),
});
export type StemDeclaration = z.infer<typeof StemDeclarationSchema>;

export const AssetsLockSchema = z.object({
  $schema: z.string().default(ASSETS_LOCK_SCHEMA_URL),
  lockVersion: z.literal("0.1.0"),
  chosenProjectLicenses: z.object({
    master: z.string().min(1),
    composition: z.string().min(1),
    defaultStem: z.string().optional(),
    dawSession: z.string().optional(),
  }),
  dawEngine: z
    .object({
      name: z.string(),
      version: z.string(),
      isOpenSourceDaw: z.boolean(),
      sessionPath: z.string().optional(),
    })
    .optional(),
  assets: z.array(AssetEntrySchema),
  plugins: z.array(PluginEntrySchema).default([]),
  stems: z.array(StemDeclarationSchema),
});
export type AssetsLock = z.infer<typeof AssetsLockSchema>;

export const HandoffStateSchema = z.object({
  currentStage: z.enum(["composition", "production", "release"]),
  compositionFrozen: z.boolean(),
  latestRevision: z.number().int().min(0),
  exports: z.array(
    z.object({
      revision: z.number().int().min(1),
      exportedAt: z.string(),
      midiRelativePath: z.string(),
      noteMapRelativePath: z.string(),
      projectSha256: z.string(),
    }),
  ),
});
export type HandoffState = z.infer<typeof HandoffStateSchema>;

export function createDefaultOmpProject(params?: {
  id?: string;
  title?: string;
  artist?: string;
  bpm?: number;
}): OmpProject {
  const ppq = 960;
  const barTicks = ppq * 4;
  return {
    $schema: OMP_SCHEMA_URL,
    ompVersion: "0.1.0",
    id: params?.id ?? "demo-open-song",
    title: params?.title ?? "晨光序曲 (Morning Gravitation)",
    artist: params?.artist ?? "Open Music Studio",
    description: "基于自由派乐理四层架构与开放协议构建的开源示例曲目",
    genreTags: ["J-Pop", "Indie Electronic"],
    moodTags: ["Uplifting", "Bright"],
    bpm: params?.bpm ?? 116,
    ppq,
    sections: [
      {
        id: "sec-intro",
        name: "Intro",
        kind: "Intro",
        startBar: 1,
        barCount: 4,
        keyTonic: "C",
        keyMode: "major",
        timeSignature: [4, 4],
      },
      {
        id: "sec-chorus",
        name: "Chorus",
        kind: "Chorus",
        startBar: 5,
        barCount: 4,
        keyTonic: "C",
        keyMode: "major",
        timeSignature: [4, 4],
      },
    ],
    chords: [
      { id: "ch-1", symbol: "Fmaj7", startTick: 0, durationTicks: barTicks, comment: "IVmaj7 流行顺阶暖色起点（王道进行变体）" },
      { id: "ch-2", symbol: "G7", startTick: barTicks, durationTicks: barTicks, comment: "V7 属七张力推进" },
      { id: "ch-3", symbol: "Em7", startTick: barTicks * 2, durationTicks: barTicks, comment: "iiim7 中音和弦柔和承接" },
      { id: "ch-4", symbol: "A7", startTick: barTicks * 3, durationTicks: barTicks, comment: "V7/ii 副属离调，制造向 Dm7 的强引力" },
      { id: "ch-5", symbol: "Dm7", startTick: barTicks * 4, durationTicks: barTicks, comment: "iim7 下属功能稳固承接" },
      { id: "ch-6", symbol: "Fm6", startTick: barTicks * 5, durationTicks: barTicks, comment: "ivm6 同主音小调借用（Modal Interchange），营造黄昏感伤色彩" },
      { id: "ch-7", symbol: "Cmaj7/G", startTick: barTicks * 6, durationTicks: barTicks, comment: "Imaj7/5 转位延续低音线条" },
      { id: "ch-8", symbol: "Cmaj9", startTick: barTicks * 7, durationTicks: barTicks, comment: "Imaj9 富含 9 度透明张力的主和弦收束" },
    ],
    layers: [
      { id: "layer-drums", role: "drums", name: "01 - Drums & Groove", midiChannel: 10, muted: false, notes: [] },
      { id: "layer-bass", role: "bass", name: "02 - Bass", midiChannel: 2, muted: false, notes: [] },
      { id: "layer-harmony", role: "harmony", name: "03 - Upper Harmony", midiChannel: 3, muted: false, notes: [] },
      {
        id: "layer-melody",
        role: "melody",
        name: "04 - Lead Melody",
        midiChannel: 1,
        muted: false,
        notes: [
          { id: "n-01", midi: 76, startTick: 0, durationTicks: ppq * 2, velocity: 96, lyric: "晨" },
          { id: "n-02", midi: 79, startTick: ppq * 2, durationTicks: ppq * 2, velocity: 92, lyric: "光" },
          { id: "n-03", midi: 77, startTick: barTicks, durationTicks: ppq * 2, velocity: 98, lyric: "穿" },
          { id: "n-04", midi: 74, startTick: barTicks + ppq * 2, durationTicks: ppq * 2, velocity: 90, lyric: "越" },
          { id: "n-05", midi: 79, startTick: barTicks * 2, durationTicks: ppq * 2, velocity: 94, lyric: "云" },
          { id: "n-06", midi: 76, startTick: barTicks * 2 + ppq * 2, durationTicks: ppq * 2, velocity: 88, lyric: "海" },
          { id: "n-07", midi: 73, startTick: barTicks * 3, durationTicks: ppq * 3, velocity: 102, lyric: "闪" },
          { id: "n-08", midi: 74, startTick: barTicks * 4, durationTicks: ppq * 2, velocity: 95, lyric: "耀" },
          { id: "n-09", midi: 77, startTick: barTicks * 4 + ppq * 2, durationTicks: ppq * 2, velocity: 92, lyric: "在" },
          { id: "n-10", midi: 80, startTick: barTicks * 5, durationTicks: ppq * 3, velocity: 104, lyric: "天" },
          { id: "n-11", midi: 79, startTick: barTicks * 6, durationTicks: ppq * 2, velocity: 96, lyric: "际" },
          { id: "n-12", midi: 76, startTick: barTicks * 6 + ppq * 2, durationTicks: ppq * 2, velocity: 92, lyric: "归" },
          { id: "n-13", midi: 74, startTick: barTicks * 7, durationTicks: barTicks, velocity: 94, lyric: "航" },
        ],
      },
    ],
  };
}
