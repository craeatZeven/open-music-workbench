import {
  OmpProjectSchema,
  type LayerRole,
  type OmpProject,
  type TrackEq,
  type TrackLayer,
} from "./schema.js";

export type SpatialMixPresetId =
  | "orchestral-seating"
  | "modern-pop"
  | "eastern-chamber"
  | "intimate-lofi";

export interface SpatialMixPresetMeta {
  id: SpatialMixPresetId;
  icon: string;
  label: string;
  recommendedReverb: number;
  summary: string;
}

export interface EffectiveTrackMix {
  gain: number;
  pan: number;
  eq: TrackEq;
  reverbSend: number;
}

export interface SpatialMixApplyResult {
  project: OmpProject;
  preset: SpatialMixPresetMeta;
  recommendedReverb: number;
  updatedTrackSummaries: Array<{
    layerId: string;
    name: string;
    role: LayerRole;
    pan: number;
    gain: number;
    hpfHz: number;
  }>;
}

export const SPATIAL_MIX_PRESETS: Record<SpatialMixPresetId, SpatialMixPresetMeta> = {
  "orchestral-seating": {
    id: "orchestral-seating",
    icon: "🎻",
    label: "交响管弦坐席",
    recommendedReverb: 0.46,
    summary: "经典厅堂坐席：一提琴/主旋律偏左、和声弦乐镜像展开、大提琴/低音靠右后、打击乐居中深场，非低音轨 120–140Hz 高通去泥浆。",
  },
  "modern-pop": {
    id: "modern-pop",
    icon: "🎧",
    label: "现代流行声场",
    recommendedReverb: 0.28,
    summary: "底鼓/贝斯/主旋律严格居中锁稳，和声键盘与铺底轨左右镜像宽幅拉开，中频为旋律让位、高频提亮空气感。",
  },
  "eastern-chamber": {
    id: "eastern-chamber",
    icon: "⛩️",
    label: "国风室内乐雅集",
    recommendedReverb: 0.42,
    summary: "主奏笛箫微偏左前、古筝弹拨偏右呼应、大鼓低音沉稳托底，130–160Hz 清透高通保留东方乐器空间留白。",
  },
  "intimate-lofi": {
    id: "intimate-lofi",
    icon: "🌙",
    label: "深夜温暖近场",
    recommendedReverb: 0.24,
    summary: "柔和滚降 6kHz 高频毛刺、保留中低频暖度，适度立体声宽度与贴耳近场混响，耐听不刺耳。",
  },
};

const ZERO_EQ: TrackEq = { hpfHz: 0, lowDb: 0, midDb: 0, highDb: 0 };

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Number(v.toFixed(2))));
}

/**
 * Resolves a TrackLayer's normalized channel-strip mix settings (Gain, Pan, HPF + 3-Band EQ, Reverb Send)
 * with safe fallbacks so WebAudio playback, offline WAV export, and Ardour seed generation stay in sync.
 */
export function resolveEffectiveTrackMix(layer: TrackLayer): EffectiveTrackMix {
  return {
    gain: clamp(layer.gain ?? 1.0, 0, 1.5),
    pan: clamp(layer.pan ?? 0, -1, 1),
    eq: {
      hpfHz: Math.round(clamp(layer.eq?.hpfHz ?? ZERO_EQ.hpfHz, 0, 500)),
      lowDb: clamp(layer.eq?.lowDb ?? ZERO_EQ.lowDb, -12, 12),
      midDb: clamp(layer.eq?.midDb ?? ZERO_EQ.midDb, -12, 12),
      highDb: clamp(layer.eq?.highDb ?? ZERO_EQ.highDb, -12, 12),
    },
    reverbSend: clamp(layer.reverbSend ?? 0.35, 0, 1),
  };
}

function computePresetTrackMix(
  presetId: SpatialMixPresetId,
  role: LayerRole,
  roleIndex: number,
): EffectiveTrackMix {
  const altSign = roleIndex % 2 === 0 ? -1 : 1;

  if (presetId === "orchestral-seating") {
    switch (role) {
      case "melody":
        return {
          gain: roleIndex === 0 ? 1.06 : 0.94,
          pan: roleIndex === 0 ? -0.34 : clamp(altSign * 0.26, -0.75, 0.75),
          eq: { hpfHz: 140, lowDb: -1.5, midDb: 1.0, highDb: 1.8 },
          reverbSend: 0.42,
        };
      case "harmony":
        return {
          gain: 0.88,
          pan: clamp((roleIndex % 2 === 0 ? 0.32 : -0.44) + Math.floor(roleIndex / 2) * 0.1 * altSign, -0.75, 0.75),
          eq: { hpfHz: 120, lowDb: -2.0, midDb: -0.8, highDb: 0.6 },
          reverbSend: 0.48,
        };
      case "bass":
        return {
          gain: 0.96,
          pan: roleIndex === 0 ? 0.22 : 0.0,
          eq: { hpfHz: 32, lowDb: 1.5, midDb: -1.0, highDb: -1.5 },
          reverbSend: 0.24,
        };
      case "drums":
        return {
          gain: 0.92,
          pan: roleIndex === 0 ? 0.0 : clamp(altSign * 0.2, -0.5, 0.5),
          eq: { hpfHz: 30, lowDb: 1.2, midDb: -1.2, highDb: 1.0 },
          reverbSend: 0.52,
        };
    }
  }

  if (presetId === "modern-pop") {
    switch (role) {
      case "melody":
        return {
          gain: roleIndex === 0 ? 1.08 : 0.92,
          pan: roleIndex === 0 ? 0.0 : clamp(altSign * 0.34, -0.75, 0.75),
          eq: { hpfHz: 130, lowDb: -2.0, midDb: 1.5, highDb: 2.2 },
          reverbSend: 0.28,
        };
      case "harmony":
        return {
          gain: 0.82,
          pan: clamp(altSign * (0.44 + Math.floor(roleIndex / 2) * 0.18), -0.82, 0.82),
          eq: { hpfHz: 135, lowDb: -2.5, midDb: -1.5, highDb: 0.8 },
          reverbSend: 0.34,
        };
      case "bass":
        return {
          gain: 1.0,
          pan: 0.0,
          eq: { hpfHz: 30, lowDb: 2.0, midDb: -1.5, highDb: -1.0 },
          reverbSend: 0.08,
        };
      case "drums":
        return {
          gain: 0.98,
          pan: 0.0,
          eq: { hpfHz: 28, lowDb: 1.5, midDb: -1.0, highDb: 2.0 },
          reverbSend: 0.16,
        };
    }
  }

  if (presetId === "eastern-chamber") {
    switch (role) {
      case "melody":
        return {
          gain: roleIndex === 0 ? 1.06 : 0.94,
          pan: roleIndex === 0 ? -0.14 : 0.28,
          eq: { hpfHz: 160, lowDb: -2.0, midDb: 1.2, highDb: 2.0 },
          reverbSend: 0.44,
        };
      case "harmony":
        return {
          gain: 0.9,
          pan: clamp((roleIndex % 2 === 0 ? 0.36 : -0.38), -0.7, 0.7),
          eq: { hpfHz: 130, lowDb: -1.5, midDb: 0.5, highDb: 2.2 },
          reverbSend: 0.4,
        };
      case "bass":
        return {
          gain: 0.92,
          pan: 0.0,
          eq: { hpfHz: 35, lowDb: 1.0, midDb: -1.5, highDb: -1.0 },
          reverbSend: 0.32,
        };
      case "drums":
        return {
          gain: 0.9,
          pan: -0.18,
          eq: { hpfHz: 35, lowDb: 1.5, midDb: -0.8, highDb: 1.2 },
          reverbSend: 0.48,
        };
    }
  }

  // intimate-lofi
  switch (role) {
    case "melody":
      return {
        gain: 1.02,
        pan: roleIndex === 0 ? -0.06 : 0.24,
        eq: { hpfHz: 120, lowDb: 0.8, midDb: 0.5, highDb: -2.2 },
        reverbSend: 0.26,
      };
    case "harmony":
      return {
        gain: 0.86,
        pan: clamp(altSign * 0.34, -0.65, 0.65),
        eq: { hpfHz: 110, lowDb: 0.5, midDb: -0.8, highDb: -3.0 },
        reverbSend: 0.3,
      };
    case "bass":
      return {
        gain: 0.96,
        pan: 0.0,
        eq: { hpfHz: 32, lowDb: 1.6, midDb: -1.0, highDb: -2.5 },
        reverbSend: 0.1,
      };
    case "drums":
      return {
        gain: 0.88,
        pan: 0.0,
        eq: { hpfHz: 35, lowDb: 1.0, midDb: -0.5, highDb: -2.4 },
        reverbSend: 0.2,
      };
  }
}

/**
 * Pure, side-effect-free 3D Spatial Soundstage & Initial Mix preset applier.
 * Sets per-track stereo seating (Pan), Gain staging, HPF + 3-Band EQ, and Reverb Send
 * without modifying any musical notes, chords, or lyrics.
 */
export function applySpatialMixPreset(
  project: OmpProject,
  presetId: SpatialMixPresetId,
): SpatialMixApplyResult {
  const preset = SPATIAL_MIX_PRESETS[presetId];
  const roleCounters: Record<LayerRole, number> = {
    drums: 0,
    bass: 0,
    harmony: 0,
    melody: 0,
  };

  const updatedTrackSummaries: SpatialMixApplyResult["updatedTrackSummaries"] = [];

  const nextLayers = project.layers.map((layer) => {
    const idx = roleCounters[layer.role];
    roleCounters[layer.role] = idx + 1;
    const mix = computePresetTrackMix(presetId, layer.role, idx);
    updatedTrackSummaries.push({
      layerId: layer.id,
      name: layer.name,
      role: layer.role,
      pan: mix.pan,
      gain: mix.gain,
      hpfHz: mix.eq.hpfHz,
    });
    return {
      ...layer,
      gain: mix.gain,
      pan: mix.pan,
      eq: mix.eq,
      reverbSend: mix.reverbSend,
    };
  });

  const nextProject = OmpProjectSchema.parse({
    ...project,
    layers: nextLayers,
  });

  return {
    project: nextProject,
    preset,
    recommendedReverb: preset.recommendedReverb,
    updatedTrackSummaries,
  };
}
