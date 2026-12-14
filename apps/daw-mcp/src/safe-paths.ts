import { lstat, mkdir, realpath } from "node:fs/promises";
import path from "node:path";

function inside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

const WINDOWS_RESERVED_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

function assertSafeRoot(root: string): string {
  const resolved = path.resolve(root);
  const parsed = path.parse(resolved);
  if (parsed.root.toLowerCase() === resolved.toLowerCase()) {
    throw new Error("Workspace root cannot be a filesystem root");
  }
  const normalized = resolved.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const forbidden = process.platform === "win32"
    ? [
        (process.env.WINDIR ?? "C:\\Windows").replace(/\\/g, "/").toLowerCase(),
        (process.env.PROGRAMFILES ?? "C:\\Program Files").replace(/\\/g, "/").toLowerCase(),
        (process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)").replace(/\\/g, "/").toLowerCase(),
      ]
    : ["/etc", "/usr", "/bin", "/sbin", "/system", "/var", "/proc", "/dev"];
  if (forbidden.some((dir) => normalized === dir || normalized.startsWith(dir + "/"))) {
    throw new Error("Workspace root cannot be a system directory");
  }
  return resolved;
}

function checkedAbsolute(root: string, input: string): string {
  if (input.includes("\0") || /^(?:[\\/]{2}|[A-Za-z]:[^\\/])/.test(input) ||
      (process.platform !== "win32" && (input.includes("\\") || /^[A-Za-z]:/.test(input)))) {
    throw new Error("Path is outside allowed roots");
  }
  for (const [index, segment] of input.split(/[\\/]/).entries()) {
    if (segment === ".." || (process.platform === "win32" && segment !== "." &&
        (WINDOWS_RESERVED_NAME.test(segment) ||
        (/[ .]$|[<>:"|?*]/.test(segment) && !(index === 0 && /^[A-Za-z]:$/.test(segment)))))) {
      throw new Error("Path is outside allowed roots");
    }
  }
  const candidate = path.resolve(root, input);
  if (!inside(root, candidate)) throw new Error("Path is outside allowed roots");
  return candidate;
}

async function checkComponents(root: string, candidate: string, canonicalRoot: string) {
  let current = root;
  for (const part of path.relative(root, candidate).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink() || !inside(canonicalRoot, await realpath(current))) {
        throw new Error("Path is outside allowed roots");
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}

export class SafePaths {
  readonly workspaceRoot: string;
  readonly outputRoot: string;

  constructor(workspaceRoot = process.env.OMP_DAW_WORKSPACE || process.cwd(), outputRoot?: string) {
    this.workspaceRoot = assertSafeRoot(workspaceRoot);
    const resolvedOutput = outputRoot ?? process.env.OMP_DAW_OUTPUT_DIR ?? path.join(this.workspaceRoot, "exports", "daw-mcp");
    this.outputRoot = assertSafeRoot(path.resolve(this.workspaceRoot, resolvedOutput));
  }

  async input(file: string, extensions: string[]) {
    const candidate = checkedAbsolute(this.workspaceRoot, file);
    if (!extensions.some((extension) => candidate.toLowerCase().endsWith(extension))) {
      throw new Error("Unsupported file extension");
    }
    const root = await realpath(this.workspaceRoot);
    await checkComponents(this.workspaceRoot, candidate, root);
    const resolved = await realpath(candidate);
    if (!inside(root, resolved) || !(await lstat(resolved)).isFile()) throw new Error("Invalid input file");
    return resolved;
  }

  validateOutput(directory: string) {
    return checkedAbsolute(this.outputRoot, directory);
  }

  async output(directory = ".") {
    const candidate = checkedAbsolute(this.outputRoot, directory);
    if (inside(this.workspaceRoot, this.outputRoot)) {
      await checkComponents(this.workspaceRoot, this.outputRoot, await realpath(this.workspaceRoot));
    }
    await mkdir(this.outputRoot, { recursive: true });
    const root = await realpath(this.outputRoot);
    await checkComponents(this.outputRoot, candidate, root);
    await mkdir(candidate, { recursive: true });
    const resolved = await realpath(candidate);
    if (!inside(root, resolved)) throw new Error("Path is outside allowed roots");
    return resolved;
  }
}
