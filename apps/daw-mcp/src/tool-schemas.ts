import { ALL_GENRE_BLUEPRINTS, LayerRoleSchema, MusicalModeSchema, SectionKindSchema, type AllGenreId } from "@omp/core";
import { z } from "zod";

const name = z.string().min(1).max(300);
const file = z.string().min(1).max(4096);
const seed = z.number().int().min(0).max(0xffffffff).optional();
const index = z.number().int().min(0);
const bar = z.number().int().min(1).max(100000);
const selector = z.union([name, z.number().int().min(1)]);
const gain = z.number().min(0).max(4);
const technique = z.enum(["sequence", "inversion", "rhythmTransform", "antecedentConsequent", "secondaryDominant", "modalInterchange"]);
const form = z.object({
  kind: SectionKindSchema, name, bars: z.number().int().min(1).max(32),
  energy: z.number().min(0).max(1).optional(),
  activeRoles: z.array(LayerRoleSchema).max(4).optional(),
}).strict();

export const schemas = {
  daw_status: z.object({}).strict(),
  daw_read_project: z.object({}).strict(),
  daw_compose_genre: z.object({
    genre: z.enum(ALL_GENRE_BLUEPRINTS.map(({ id }) => id) as [AllGenreId, ...AllGenreId[]]),
    title: name.optional(), seed, tonic: z.string().regex(/^[A-G][#b]?$/).optional(), mode: MusicalModeSchema.optional(),
    bpm: z.number().min(20).max(300).optional(), withLyrics: z.boolean().optional(),
    theme: z.string().max(4000).optional(), lyrics: z.string().min(1).max(20000).optional(),
    form: z.array(form).min(1).max(16).optional(),
    overwrite: z.boolean().optional(),
    offlineOnly: z.boolean().optional(), outputDir: file.optional(),
  }).strict(),
  daw_apply_technique: z.object({
    technique, projectPath: file.optional(), sectionId: name.optional(), layerId: name.optional(), outputDir: file.optional(),
    target: z.enum(["auto", "reaper", "files"]).optional(),
    stepOffset: z.number().int().min(-24).max(24).optional(), repetitions: z.number().int().min(1).max(8).optional(),
    axisMidi: z.number().int().min(0).max(127).optional(), factor: z.number().min(0.125).max(8).optional(),
    targetDegree: z.enum(["ii", "iii", "IV", "V", "vi"]).optional(),
    flavor: z.enum(["auto", "ivm6", "iv", "bVI", "bVII", "IV", "I"]).optional(),
  }).strict(),
  daw_reharmonize_locked_melody: z.object({
    sectionId: name.optional(), sectionIds: z.array(name).min(1).max(32).optional(),
    style: z.enum(["bright-pop", "cinematic-epic", "emotional-minor", "jazz-lofi", "pentatonic-east"]).optional(),
  }).strict(),
  daw_audit_and_fix: z.object({ autoFix: z.boolean().optional() }).strict(),
  daw_deconstruct_reference: z.object({
    midiPath: file, composeOriginalToDaw: z.boolean().optional(), overwrite: z.boolean().optional(),
    title: name.optional(), seed, outputDir: file.optional(),
  }).strict(),
  daw_track_fx_and_mix: z.object({
    track: selector,
    action: z.enum(["list", "add", "set_enabled", "get_params", "set_param", "set_mixer", "load_sfz"]),
    name: name.optional(), fxIndex: index.optional(), paramIndex: index.optional(), sfzPath: file.optional(),
    enabled: z.boolean().optional(), value: z.number().min(0).max(1).optional(),
    volumeDb: z.number().min(-150).max(12).optional(), gain: gain.optional(), pan: z.number().min(-1).max(1).optional(),
    mute: z.boolean().optional(), solo: z.boolean().optional(),
    createSend: z.object({ track: selector, gain: gain.optional(), sidechain: z.boolean().optional(),
      createIfMissing: z.boolean().optional() }).strict().optional(),
  }).strict(),
  daw_transport: z.object({
    action: z.enum(["play", "stop", "pause", "goto_bar", "loop_bars"]),
    bar: bar.optional(), startBar: bar.optional(), endBar: bar.optional(),
  }).strict(),
  daw_export_bundle: z.object({ projectPath: file.optional(), outputDir: file.optional() }).strict(),
  daw_apply_genre_fx_chain: z.object({
    genre: z.enum(ALL_GENRE_BLUEPRINTS.map(({ id }) => id) as [AllGenreId, ...AllGenreId[]]),
    roles: z.array(LayerRoleSchema).min(1).max(4).optional(),
    skipExisting: z.boolean().optional(), includeReverbBus: z.boolean().optional(),
    autoLoadSfz: z.boolean().optional(),
    sfzOverrides: z.object({
      melody: file.optional(), harmony: file.optional(), bass: file.optional(), drums: file.optional(),
    }).strict().optional(),
  }).strict(),
  daw_render_and_qc: z.object({
    outputDir: file.optional(), fileName: name.optional(),
    bounds: z.enum(["project", "time_selection", "bars"]).optional(),
    startBar: bar.optional(), endBar: bar.optional(),
    sampleRate: z.union([z.literal(44100), z.literal(48000)]).optional(),
  }).strict(),
};

type JsonSchema = Record<string, unknown>;

export function jsonSchema(schema: z.ZodTypeAny): JsonSchema {
  if (schema instanceof z.ZodOptional) return jsonSchema(schema.unwrap());
  if (schema instanceof z.ZodObject) {
    const entries = Object.entries(schema.shape) as [string, z.ZodTypeAny][];
    return { type: "object", properties: Object.fromEntries(entries.map(([key, value]) => [key, jsonSchema(value)])),
      required: entries.filter(([, value]) => !value.isOptional()).map(([key]) => key), additionalProperties: false };
  }
  if (schema instanceof z.ZodEnum) return { type: "string", enum: schema.options };
  if (schema instanceof z.ZodBoolean) return { type: "boolean" };
  if (schema instanceof z.ZodLiteral) return { type: typeof schema.value, const: schema.value };
  if (schema instanceof z.ZodUnion) return { anyOf: schema.options.map(jsonSchema) };
  if (schema instanceof z.ZodArray) {
    const result: JsonSchema = { type: "array", items: jsonSchema(schema.element) };
    if (schema._def.minLength) result.minItems = schema._def.minLength.value;
    if (schema._def.maxLength) result.maxItems = schema._def.maxLength.value;
    return result;
  }
  if (schema instanceof z.ZodNumber) {
    const result: JsonSchema = { type: schema.isInt ? "integer" : "number" };
    if (schema.minValue !== null) result.minimum = schema.minValue;
    if (schema.maxValue !== null) result.maximum = schema.maxValue;
    return result;
  }
  if (schema instanceof z.ZodString) {
    const result: JsonSchema = { type: "string" };
    if (schema.minLength !== null) result.minLength = schema.minLength;
    if (schema.maxLength !== null) result.maxLength = schema.maxLength;
    for (const check of schema._def.checks) if (check.kind === "regex") result.pattern = check.regex.source;
    return result;
  }
  throw new Error("Schema is not supported by MCP");
}
