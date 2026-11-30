import { execFile } from "node:child_process";
import { access, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { parseOggOpusHeader } from "@omp/core";
import {
  computeBestAlignmentOffsetSamples,
  parseWavBuffer,
  type ParsedWavInfo,
} from "./wav-utils.js";

const execFileAsync = promisify(execFile);

export interface FfmpegStatus {
  available: boolean;
  binaryPath: string | null;
  versionLine: string | null;
  installGuide: string;
}

export interface Ebur128Metrics {
  integratedLufs: number | null;
  maxMomentaryLufs: number | null;
  maxShortTermLufs: number | null;
  lraLu: number | null;
  truePeakDbtp: number | null;
  /** Peak-to-Loudness Ratio = True Peak (dBTP) - Integrated LUFS */
  plrLu: number | null;
}

export interface FullAudioQcReport {
  checkedAt: string;
  releaseDir: string;
  targetProfile: "streaming-pop (-14 LUFS)" | "bgm-dynamic (-16 LUFS)" | "broadcast (-23 LUFS)";
  passed: boolean;
  ffmpegUsed: boolean;
  masterInfo: {
    sampleRate: number;
    bitsPerSample: number;
    numChannels: number;
    frameCount: number;
    durationSeconds: number;
    peakDbfs: number;
    dcOffset: number;
    monoPhaseCorrelation: number;
    integratedLufs: number | null;
    maxMomentaryLufs: number | null;
    maxShortTermLufs: number | null;
    lraLu: number | null;
    truePeakDbtp: number | null;
    plrLu: number | null;
  };
  opusPreview: {
    generated: boolean;
    relativePath: string | null;
    truePeakDbtp: number | null;
    preSkipSamples: number | null;
  };
  stemsCheck: {
    stemCount: number;
    frameCountConsistent: boolean;
    formatConsistent: boolean;
    alignmentOffsetSamples: number;
    correlationScore: number;
    residualRmsDb: number;
    silentStems: string[];
  };
  waveformPeaks: number[];
  blockers: string[];
  warnings: string[];
}

export async function detectFfmpeg(workspaceRoot: string): Promise<FfmpegStatus> {
  const cachedExe = path.join(workspaceRoot, ".ffmpeg-cache", process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
  const candidates = [cachedExe, "ffmpeg"];

  for (const bin of candidates) {
    try {
      const { stdout } = await execFileAsync(bin, ["-version"], { timeout: 6000 });
      const firstLine = stdout.split(/\r?\n/)[0]?.trim() ?? "ffmpeg";
      return {
        available: true,
        binaryPath: bin,
        versionLine: firstLine,
        installGuide: "已检测到可用 FFmpeg。",
      };
    } catch {
      // try next candidate
    }
  }

  return {
    available: false,
    binaryPath: null,
    versionLine: null,
    installGuide:
      "未检测到系统 FFmpeg。可运行 `winget install Gyan.FFmpeg` 或将独立二进制放入项目 `.ffmpeg-cache/ffmpeg.exe`（遵循 ADR #7 不随源码仓打包分发 GPL 二进制）。",
  };
}

export async function measureEbur128WithFfmpeg(
  ffmpegBin: string,
  audioPath: string,
): Promise<Ebur128Metrics> {
  const { stderr } = await execFileAsync(
    ffmpegBin,
    ["-nostats", "-i", audioPath, "-af", "ebur128=peak=true", "-f", "null", "-"],
    { timeout: 30000, maxBuffer: 8 * 1024 * 1024 },
  );

  // Parse per-frame Momentary (M) & Short-term (S) loudness peaks before Summary block
  const summaryIdx = stderr.lastIndexOf("Summary:");
  const frameLog = summaryIdx >= 0 ? stderr.slice(0, summaryIdx) : stderr;
  const tail = summaryIdx >= 0 ? stderr.slice(summaryIdx) : stderr;

  let maxM = -Infinity;
  let maxS = -Infinity;
  const frameRe = /\bM:\s*([-\d.]+)\s+S:\s*([-\d.]+)/g;
  for (const m of frameLog.matchAll(frameRe)) {
    const mv = Number(m[1]);
    const sv = Number(m[2]);
    if (Number.isFinite(mv) && mv > -120 && mv > maxM) maxM = mv;
    if (Number.isFinite(sv) && sv > -120 && sv > maxS) maxS = sv;
  }

  const iMatch = tail.match(/I:\s*([-\d.]+)\s*LUFS/);
  const lraMatch = tail.match(/LRA:\s*([-\d.]+)\s*LU/);
  const tpMatch = tail.match(/Peak:\s*([-\d.]+)\s*dBFS/);

  const integratedLufs = iMatch ? Number(iMatch[1]) : null;
  const truePeakDbtp = tpMatch ? Number(tpMatch[1]) : null;
  const plrLu =
    integratedLufs != null && truePeakDbtp != null
      ? Number((truePeakDbtp - integratedLufs).toFixed(2))
      : null;

  return {
    integratedLufs,
    maxMomentaryLufs: Number.isFinite(maxM) ? Number(maxM.toFixed(1)) : null,
    maxShortTermLufs: Number.isFinite(maxS) ? Number(maxS.toFixed(1)) : null,
    lraLu: lraMatch ? Number(lraMatch[1]) : null,
    truePeakDbtp,
    plrLu,
  };
}

export async function transcodeToOpusPreview(
  ffmpegBin: string,
  inputWavPath: string,
  outputOpusPath: string,
): Promise<void> {
  await execFileAsync(
    ffmpegBin,
    ["-y", "-i", inputWavPath, "-c:a", "libopus", "-b:a", "160k", outputOpusPath],
    { timeout: 30000 },
  );
}

export async function runReleaseQualityControl(params: {
  workspaceRoot: string;
  releaseDir: string;
  opusOutputPath?: string;
  targetProfile?: FullAudioQcReport["targetProfile"];
}): Promise<FullAudioQcReport> {
  const blockers: string[] = [];
  const warnings: string[] = [];
  const profile = params.targetProfile ?? "streaming-pop (-14 LUFS)";

  const masterPath = path.join(params.releaseDir, "master.wav");
  try {
    await access(masterPath);
  } catch {
    throw new Error(`未找到母带文件：${masterPath}`);
  }

  const masterBytes = new Uint8Array(await readFile(masterPath));
  const masterWav = parseWavBuffer(masterBytes);

  if (masterWav.audioFormat === 3 && masterWav.peakDbfs > 0) {
    warnings.push(`32-bit 浮点母带峰值超过 0 dBFS (${masterWav.peakDbfs.toFixed(2)} dBFS)，转 24/16-bit 时将产生削波。`);
  }
  if (Math.abs(masterWav.dcOffset) > 0.005) {
    warnings.push(`检测到母带存在明显直流偏移 (DC Offset: ${masterWav.dcOffset.toFixed(4)})，建议添加高通滤波消除。`);
  }
  if (masterWav.numChannels >= 2 && masterWav.monoPhaseCorrelation < 0) {
    warnings.push(
      `检测到母带立体声左右声道存在单声道反相抵消风险 (Mono Phase Correlation: ${masterWav.monoPhaseCorrelation.toFixed(3)} < 0)，单声道回放时可能出现明显相位抵消。`,
    );
  }

  const stemsDir = path.join(params.releaseDir, "stems");
  const stemFiles: string[] = [];
  try {
    const entries = await readdir(stemsDir);
    for (const f of entries.sort()) {
      if (f.toLowerCase().endsWith(".wav")) {
        stemFiles.push(f);
      }
    }
  } catch {
    // No stems dir
  }

  const parsedStems: Array<{ name: string; info: ParsedWavInfo }> = [];
  for (const sf of stemFiles) {
    const sb = new Uint8Array(await readFile(path.join(stemsDir, sf)));
    parsedStems.push({ name: sf, info: parseWavBuffer(sb) });
  }

  let frameCountConsistent = true;
  let formatConsistent = true;
  const silentStems: string[] = [];

  if (parsedStems.length === 0) {
    blockers.push("release/v1.0/stems/ 下未找到任何分轨 WAV 文件。");
  }

  for (const st of parsedStems) {
    if (st.info.frameCount !== masterWav.frameCount) {
      frameCountConsistent = false;
      blockers.push(
        `分轨 "${st.name}" 总采样帧数 (${st.info.frameCount}) 与母带 (${masterWav.frameCount}) 不一致，疑似裁掉了曲首静音或混响尾音！`,
      );
    }
    if (
      st.info.sampleRate !== masterWav.sampleRate ||
      st.info.numChannels !== masterWav.numChannels
    ) {
      formatConsistent = false;
      blockers.push(
        `分轨 "${st.name}" 采样率/声道 (${st.info.sampleRate}Hz/${st.info.numChannels}ch) 与母带不一致。`,
      );
    }
    if (st.info.peakDbfs < -90) {
      silentStems.push(st.name);
      warnings.push(`分轨 "${st.name}" 峰值低于 -90 dBFS，疑似静音废轨。`);
    }
    if (st.info.numChannels >= 2 && st.info.monoPhaseCorrelation < -0.2) {
      warnings.push(
        `分轨 "${st.name}" 立体声相位相关性偏低 (${st.info.monoPhaseCorrelation.toFixed(3)})，存在单声道抵消隐患。`,
      );
    }
  }

  const alignment =
    parsedStems.length > 0 && frameCountConsistent
      ? computeBestAlignmentOffsetSamples(
          masterWav.monoSumSamples,
          parsedStems.map((s) => s.info.monoSumSamples),
        )
      : { bestLagSamples: 0, correlationScore: 0, residualRmsDb: 0 };

  if (parsedStems.length > 0 && frameCountConsistent && alignment.bestLagSamples !== 0) {
    blockers.push(
      `分轨求和与母带互相关检测发现 ${alignment.bestLagSamples} 个采样的时间偏移（非零点对齐），请检查 DAW 插件延迟补偿 (PDC) 或导出起点！`,
    );
  }

  const ffmpeg = await detectFfmpeg(params.workspaceRoot);
  let masterEbu: Ebur128Metrics = {
    integratedLufs: null,
    maxMomentaryLufs: null,
    maxShortTermLufs: null,
    lraLu: null,
    truePeakDbtp: null,
    plrLu: null,
  };
  let opusGenerated = false;
  let opusTp: number | null = null;
  let opusPreSkipSamples: number | null = null;
  let opusRelPath: string | null = null;

  if (ffmpeg.available && ffmpeg.binaryPath) {
    masterEbu = await measureEbur128WithFfmpeg(ffmpeg.binaryPath, masterPath);
    if (masterEbu.truePeakDbtp != null && masterEbu.truePeakDbtp > -1.0) {
      warnings.push(
        `无损母带真峰值偏高 (${masterEbu.truePeakDbtp.toFixed(2)} dBTP > -1.0 dBTP)，存在数字过载风险。`,
      );
    }
    if (masterEbu.plrLu != null && masterEbu.plrLu < 6) {
      warnings.push(
        `母带峰值响度比偏低 (PLR: ${masterEbu.plrLu.toFixed(1)} LU < 6 LU)，动态可能被过度限制压缩。`,
      );
    }
    if (masterEbu.integratedLufs != null) {
      const targetLufs = profile.includes("-14") ? -14 : profile.includes("-16") ? -16 : -23;
      if (Math.abs(masterEbu.integratedLufs - targetLufs) > 4.5) {
        warnings.push(
          `综合响度为 ${masterEbu.integratedLufs.toFixed(1)} LUFS，偏离参考档案 ${profile} 超过 4.5 LU（仅提示，不硬阻断）。`,
        );
      }
    }

    if (params.opusOutputPath) {
      await transcodeToOpusPreview(ffmpeg.binaryPath, masterPath, params.opusOutputPath);
      opusGenerated = true;
      opusRelPath = path.relative(params.workspaceRoot, params.opusOutputPath).replace(/\\/g, "/");
      const opusHeader = parseOggOpusHeader(new Uint8Array(await readFile(params.opusOutputPath)));
      opusPreSkipSamples = opusHeader?.preSkipSamples ?? null;
      const previewEbu = await measureEbur128WithFfmpeg(ffmpeg.binaryPath, params.opusOutputPath);
      opusTp = previewEbu.truePeakDbtp;
      if (opusTp != null && opusTp > -0.5) {
        warnings.push(
          `Opus 有损预览流二次真峰值检测发现采样间过载 (${opusTp.toFixed(2)} dBTP)，建议将母带限制器天花板下调至 -1.5 dBTP。`,
        );
      }
    }
  } else {
    warnings.push(ffmpeg.installGuide);
  }

  return {
    checkedAt: new Date().toISOString(),
    releaseDir: params.releaseDir,
    targetProfile: profile,
    passed: blockers.length === 0,
    ffmpegUsed: ffmpeg.available,
    masterInfo: {
      sampleRate: masterWav.sampleRate,
      bitsPerSample: masterWav.bitsPerSample,
      numChannels: masterWav.numChannels,
      frameCount: masterWav.frameCount,
      durationSeconds: Number(masterWav.durationSeconds.toFixed(3)),
      peakDbfs: Number(masterWav.peakDbfs.toFixed(2)),
      dcOffset: Number(masterWav.dcOffset.toFixed(6)),
      monoPhaseCorrelation: masterWav.monoPhaseCorrelation,
      integratedLufs: masterEbu.integratedLufs,
      maxMomentaryLufs: masterEbu.maxMomentaryLufs,
      maxShortTermLufs: masterEbu.maxShortTermLufs,
      lraLu: masterEbu.lraLu,
      truePeakDbtp: masterEbu.truePeakDbtp,
      plrLu: masterEbu.plrLu,
    },
    opusPreview: {
      generated: opusGenerated,
      relativePath: opusRelPath,
      truePeakDbtp: opusTp,
      preSkipSamples: opusPreSkipSamples,
    },
    stemsCheck: {
      stemCount: parsedStems.length,
      frameCountConsistent,
      formatConsistent,
      alignmentOffsetSamples: alignment.bestLagSamples,
      correlationScore: alignment.correlationScore,
      residualRmsDb: alignment.residualRmsDb,
      silentStems,
    },
    waveformPeaks: masterWav.waveformPeaks,
    blockers,
    warnings,
  };
}
