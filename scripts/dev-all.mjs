import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const tsxCli = path.join(rootDir, "node_modules", "tsx", "dist", "cli.mjs");
const viteCli = path.join(rootDir, "apps", "studio-web", "node_modules", "vite", "bin", "vite.js");

const procs = [
  spawn(process.execPath, [tsxCli, "watch", "apps/server/src/cli.ts"], {
    cwd: rootDir,
    stdio: "inherit",
  }),
  spawn(process.execPath, [viteCli, "apps/studio-web"], {
    cwd: rootDir,
    stdio: "inherit",
  }),
];

function shutdown() {
  for (const p of procs) {
    if (!p.killed) p.kill();
  }
}

process.on("SIGINT", () => {
  shutdown();
  process.exit(0);
});
process.on("SIGTERM", () => {
  shutdown();
  process.exit(0);
});
