import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  LLM_MUSIC_DIRECTOR_JSON_SCHEMA,
  LlmMusicDirectorPlanSchema,
  type LlmMusicDirectorPlan,
} from "@omp/core";

const execFileAsync = promisify(execFile);

export type CliAgentProvider = "agy" | "claude";

export interface CliProviderStatus {
  provider: CliAgentProvider;
  label: string;
  installed: boolean;
  executablePath?: string;
  signedIn?: boolean;
  hint: string;
}

export interface CliAgentInvokeInput {
  provider: CliAgentProvider;
  prompt: string;
  model?: string;
  timeoutMs?: number;
}

export interface CliAgentInvokeSuccess {
  ok: true;
  provider: CliAgentProvider;
  plan: LlmMusicDirectorPlan;
  durationMs: number;
  rawModel?: string;
}

export interface CliAgentInvokeFailure {
  ok: false;
  provider: CliAgentProvider;
  errorCode: "not-installed" | "not-signed-in" | "timeout" | "invalid-output" | "exec-failed";
  message: string;
  stderrSnippet?: string;
}

export type CliAgentInvokeResult = CliAgentInvokeSuccess | CliAgentInvokeFailure;

export type CliAgentRunner = (input: CliAgentInvokeInput) => Promise<CliAgentInvokeResult>;

let cachedSchemaFilePath: string | null = null;

async function ensureSchemaFile(): Promise<string> {
  if (cachedSchemaFilePath) return cachedSchemaFilePath;
  const schemaPath = path.join(os.tmpdir(), "omp-music-director-schema-v1.json");
  await writeFile(schemaPath, JSON.stringify(LLM_MUSIC_DIRECTOR_JSON_SCHEMA, null, 2), "utf-8");
  cachedSchemaFilePath = schemaPath;
  return schemaPath;
}

async function resolveExecutable(candidates: string[]): Promise<string | undefined> {
  const isWin = process.platform === "win32";
  const locator = isWin ? "where" : "which";
  for (const name of candidates) {
    try {
      const { stdout } = await execFileAsync(locator, [name], {
        timeout: 3000,
        windowsHide: true,
      });
      const lines = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length === 0) continue;
      if (isWin) {
        const preferred =
          lines.find((l) => l.toLowerCase().endsWith(".exe")) ??
          lines.find((l) => l.toLowerCase().endsWith(".cmd")) ??
          lines[0];
        if (preferred) return preferred;
      } else {
        return lines[0];
      }
    } catch {
      // Try next candidate
    }
  }
  return undefined;
}

/**
 * Checks whether local Antigravity (`agy`) and Claude (`claude`) CLIs are installed.
 */
export async function detectLocalCliAgents(): Promise<CliProviderStatus[]> {
  const [agyPath, claudePath] = await Promise.all([
    resolveExecutable(["agy"]),
    resolveExecutable(["claude"]),
  ]);

  return [
    {
      provider: "agy",
      label: "反重力 CLI (agy)",
      installed: Boolean(agyPath),
      executablePath: agyPath,
      hint: agyPath
        ? "使用本机反重力账号直连，免 API Key（首次使用前如提示未登录，在终端运行一次 `agy` 登录即可）"
        : "未检测到 agy 命令，请先安装 Antigravity CLI。",
    },
    {
      provider: "claude",
      label: "Claude CLI (claude)",
      installed: Boolean(claudePath),
      executablePath: claudePath,
      hint: claudePath
        ? "使用本机已登录的 Claude Code CLI 编曲，免额外配置 Key。"
        : "未检测到 claude 命令。",
    },
  ];
}

function tryParseJsonCandidate(text: string): unknown | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    // Try extracting ```json ... ``` fenced block
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenceMatch?.[1]) {
      try {
        return JSON.parse(fenceMatch[1].trim());
      } catch {
        // continue
      }
    }
    // Try extracting outermost {...}
    const firstBrace = trimmed.indexOf("{");
    const lastBrace = trimmed.lastIndexOf("}");
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
      } catch {
        // give up
      }
    }
  }
  return undefined;
}

/**
 * Extracts and Zod-validates an `LlmMusicDirectorPlan` from raw CLI stdout
 * (supporting direct JSON, `{ result }`, `{ structured_output }`, `{ response }`, or NDJSON).
 */
export function extractMusicDirectorPlanFromCliOutput(rawStdout: string): LlmMusicDirectorPlan {
  const tryValidate = (obj: unknown): LlmMusicDirectorPlan | null => {
    if (!obj || typeof obj !== "object") return null;
    const direct = LlmMusicDirectorPlanSchema.safeParse(obj);
    if (direct.success) return direct.data;

    const rec = obj as Record<string, unknown>;
    const nestedKeys = ["structured_output", "structuredOutput", "result", "response", "text", "output", "content"];
    for (const k of nestedKeys) {
      const val = rec[k];
      if (!val) continue;
      if (typeof val === "object") {
        const parsed = tryValidate(val);
        if (parsed) return parsed;
      } else if (typeof val === "string") {
        const inner = tryParseJsonCandidate(val);
        if (inner) {
          const parsed = tryValidate(inner);
          if (parsed) return parsed;
        }
      }
    }
    return null;
  };

  // 1. Try whole stdout
  const whole = tryParseJsonCandidate(rawStdout);
  if (whole) {
    const valid = tryValidate(whole);
    if (valid) return valid;
  }

  // 2. Try NDJSON lines from end to start
  const lines = rawStdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .reverse();
  for (const line of lines) {
    const parsedLine = tryParseJsonCandidate(line);
    if (parsedLine) {
      const valid = tryValidate(parsedLine);
      if (valid) return valid;
    }
  }

  throw new Error("CLI 输出未能解析为有效的编曲 JSON 方案。");
}

function looksLikeNotSignedIn(combinedOutput: string): boolean {
  const lower = combinedOutput.toLowerCase();
  return (
    lower.includes("please sign in") ||
    lower.includes("not signed in") ||
    lower.includes("not authenticated") ||
    lower.includes("login required") ||
    lower.includes("run `agy`") ||
    lower.includes("launch the cli without arguments to sign in")
  );
}

/**
 * Executes local `agy` (Antigravity CLI) or `claude` CLI in non-interactive headless JSON mode
 * without shell interpolation and without file-write permissions.
 */
export async function invokeLocalCliAgent(
  input: CliAgentInvokeInput,
): Promise<CliAgentInvokeResult> {
  const startedAt = Date.now();
  const timeoutMs = Math.max(10_000, Math.min(120_000, input.timeoutMs ?? 60_000));
  const exePath = await resolveExecutable([input.provider]);

  if (!exePath) {
    return {
      ok: false,
      provider: input.provider,
      errorCode: "not-installed",
      message:
        input.provider === "agy"
          ? "本机未找到 `agy` 命令，请先安装 Antigravity CLI。"
          : "本机未找到 `claude` 命令。",
    };
  }

  const schemaPath = await ensureSchemaFile();

  let cmd = exePath;
  let args: string[];
  if (input.provider === "agy") {
    args = [
      "--print",
      input.prompt,
      "--output-format",
      "json",
      "--json-schema",
      schemaPath,
      "--disable-slash-commands",
      "--effort",
      "low",
      "--print-timeout",
      `${Math.max(10, Math.floor(timeoutMs / 1000) - 3)}s`,
    ];
    if (input.model?.trim()) {
      args.push("--model", input.model.trim());
    }
  } else {
    // Claude CLI on Windows is often a .cmd shim; run via cmd.exe /c only for .cmd/.bat if needed
    const schemaStr = JSON.stringify(LLM_MUSIC_DIRECTOR_JSON_SCHEMA);
    const claudeArgs = [
      "-p",
      input.prompt,
      "--output-format",
      "json",
      "--json-schema",
      schemaStr,
    ];
    if (input.model?.trim()) {
      claudeArgs.push("--model", input.model.trim());
    }
    if (process.platform === "win32" && /\.(cmd|bat)$/i.test(exePath)) {
      cmd = "cmd.exe";
      args = ["/d", "/s", "/c", exePath, ...claudeArgs];
    } else {
      args = claudeArgs;
    }
  }

  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      cwd: os.tmpdir(),
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    });

    const combined = `${stdout}\n${stderr}`;
    if (looksLikeNotSignedIn(combined)) {
      return {
        ok: false,
        provider: input.provider,
        errorCode: "not-signed-in",
        message:
          input.provider === "agy"
            ? "反重力 CLI (`agy`) 尚未登录。请在终端运行一次 `agy` 完成账号登录后，再点发送即可免 Key 作曲！"
            : "Claude CLI 尚未登录，请先在终端运行 `claude` 完成登录。",
        stderrSnippet: stderr.trim().slice(0, 300) || undefined,
      };
    }

    try {
      const plan = extractMusicDirectorPlanFromCliOutput(stdout);
      return {
        ok: true,
        provider: input.provider,
        plan,
        durationMs: Date.now() - startedAt,
      };
    } catch (parseErr) {
      return {
        ok: false,
        provider: input.provider,
        errorCode: "invalid-output",
        message: `模型已回复，但输出格式不符合编曲 JSON 规范：${String((parseErr as Error).message)}`,
        stderrSnippet: (stdout || stderr).trim().slice(0, 300) || undefined,
      };
    }
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException & { stdout?: string; stderr?: string; killed?: boolean; signal?: string };
    const stdoutStr = typeof e.stdout === "string" ? e.stdout : "";
    const stderrStr = typeof e.stderr === "string" ? e.stderr : "";
    const combined = `${stdoutStr}\n${stderrStr}\n${e.message ?? ""}`;

    if (looksLikeNotSignedIn(combined)) {
      return {
        ok: false,
        provider: input.provider,
        errorCode: "not-signed-in",
        message:
          input.provider === "agy"
            ? "反重力 CLI (`agy`) 尚未登录。请在终端运行一次 `agy` 完成账号登录后，再点发送即可免 Key 作曲！"
            : "Claude CLI 尚未登录，请先在终端运行 `claude` 完成登录。",
        stderrSnippet: stderrStr.trim().slice(0, 300) || undefined,
      };
    }

    if (e.killed || e.signal === "SIGTERM" || combined.toLowerCase().includes("timed out")) {
      return {
        ok: false,
        provider: input.provider,
        errorCode: "timeout",
        message: `调用 ${input.provider} 超时（>${Math.round(timeoutMs / 1000)}秒），可重试或先切换「离线极速」模式。`,
        stderrSnippet: stderrStr.trim().slice(0, 300) || undefined,
      };
    }

    // Sometimes CLI exits non-zero after still writing valid JSON to stdout
    if (stdoutStr.trim()) {
      try {
        const plan = extractMusicDirectorPlanFromCliOutput(stdoutStr);
        return {
          ok: true,
          provider: input.provider,
          plan,
          durationMs: Date.now() - startedAt,
        };
      } catch {
        // fall through
      }
    }

    return {
      ok: false,
      provider: input.provider,
      errorCode: "exec-failed",
      message: `调用 ${input.provider} 失败：${(stderrStr || e.message || "未知错误").trim().slice(0, 200)}`,
      stderrSnippet: stderrStr.trim().slice(0, 300) || undefined,
    };
  }
}
