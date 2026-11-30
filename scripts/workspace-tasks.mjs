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
  runNode(tscBin, ["-p", "packages/core/tsconfig.json", "--noEmit"]);
  runNode(tscBin, ["-p", "packages/showcase-builder/tsconfig.json", "--noEmit"]);
  runNode(tscBin, ["-p", "apps/server/tsconfig.json", "--noEmit"]);
  runNode(tscBin, ["-p", "apps/studio-web/tsconfig.json", "--noEmit"]);
  console.log("[typecheck] All 4 workspace packages passed strict TypeScript check.");
} else if (mode === "build") {
  runNode(tscBin, ["-p", "packages/core/tsconfig.json"]);
  runNode(tscBin, ["-p", "packages/showcase-builder/tsconfig.json"]);
  runNode(tscBin, ["-p", "apps/server/tsconfig.json"]);
  runNode(tscBin, ["-p", "apps/studio-web/tsconfig.json", "--noEmit"]);
  runNode(viteBin, ["build", "apps/studio-web"]);
  console.log("[build] All workspace packages and studio-web production bundle built.");
} else {
  console.error(`Unknown task mode: ${mode}`);
  process.exit(1);
}
