import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const mode = process.argv[2] ?? "build";

const tscBin = path.join(rootDir, "node_modules", "typescript", "bin", "tsc");
const viteBin = path.join(rootDir, "apps", "studio-web", "node_modules", "vite", "bin", "vite.js");

function runNode(scriptPath, args) {
  execFileSync(process.execPath, [scriptPath, ...args], {
    cwd: rootDir,
    stdio: "inherit",
  });
}

if (mode === "typecheck") {
  // Emit fresh declarations for workspace libraries so downstream apps always typecheck against latest exports
  runNode(tscBin, ["-p", "packages/core/tsconfig.json", "--emitDeclarationOnly"]);
  runNode(tscBin, ["-p", "packages/showcase-builder/tsconfig.json", "--emitDeclarationOnly"]);
  runNode(tscBin, ["-p", "apps/server/tsconfig.json", "--noEmit"]);
  runNode(tscBin, ["-p", "apps/studio-web/tsconfig.json", "--noEmit"]);
  runNode(tscBin, ["-p", "apps/daw-mcp/tsconfig.json", "--noEmit"]);
  console.log("[typecheck] All 5 workspace packages passed strict TypeScript check.");
} else if (mode === "build") {
  runNode(tscBin, ["-p", "packages/core/tsconfig.json"]);
  runNode(tscBin, ["-p", "packages/showcase-builder/tsconfig.json"]);
  runNode(tscBin, ["-p", "apps/server/tsconfig.json"]);
  runNode(tscBin, ["-p", "apps/studio-web/tsconfig.json", "--noEmit"]);
  runNode(tscBin, ["-p", "apps/daw-mcp/tsconfig.json"]);
  runNode(viteBin, ["build", "apps/studio-web"]);
  console.log("[build] All 5 workspace packages and studio-web production bundle built.");
} else {
  console.error(`Unknown task mode: ${mode}`);
  process.exit(1);
}
