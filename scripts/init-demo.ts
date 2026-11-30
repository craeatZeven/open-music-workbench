import path from "node:path";
import { fileURLToPath } from "node:url";
import { createWorkbenchServer } from "../apps/server/src/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const workspaceRoot = path.resolve(__dirname, "..");
const demoSongDir = path.join(workspaceRoot, "examples", "demo-open-song");

const { app, sessionToken } = await createWorkbenchServer({
  workspaceRoot,
  songDir: demoSongDir,
});
await app.ready();

// 1. Re-synthesize 4-layer aligned master + stems WAVs from project.omp.json
await app.inject({
  method: "POST",
  url: "/api/demo/synthesize-release",
  headers: { host: "127.0.0.1:4321", "x-omp-token": sessionToken },
});

// 2. One-way versioned MIDI handoff (with Salamander Drumkit mapping)
await app.inject({
  method: "POST",
  url: "/api/handoff/midi",
  headers: {
    host: "127.0.0.1:4321",
    "x-omp-token": sessionToken,
    "content-type": "application/json",
  },
  payload: JSON.stringify({ drumMapTarget: "salamander-drumkit" }),
});

// 3. Seed Ardour 7/8 session (ignores 409 if already seeded) & collect read-only BOM
await app.inject({
  method: "POST",
  url: "/api/handoff/ardour-seed",
  headers: {
    host: "127.0.0.1:4321",
    "x-omp-token": sessionToken,
    "content-type": "application/json",
  },
  payload: JSON.stringify({ drumMapTarget: "salamander-drumkit" }),
});

await app.inject({
  method: "POST",
  url: "/api/daw/ardour/collect",
  headers: { host: "127.0.0.1:4321", "x-omp-token": sessionToken },
});

// 4. Unfreeze composition branch for interactive editing
await app.inject({
  method: "POST",
  url: "/api/handoff/unfreeze-branch",
  headers: { host: "127.0.0.1:4321", "x-omp-token": sessionToken },
});

// 5. Run Null Test + Compile Multitrack Opus Showcase & Album Index
const nullRes = await app.inject({
  method: "POST",
  url: "/api/repro/null-test",
  headers: {
    host: "127.0.0.1:4321",
    "x-omp-token": sessionToken,
    "content-type": "application/json",
  },
  payload: JSON.stringify({ thresholdDb: -60 }),
});

const buildRes = await app.inject({
  method: "POST",
  url: "/api/showcase/build",
  headers: {
    host: "127.0.0.1:4321",
    "x-omp-token": sessionToken,
    "content-type": "application/json",
  },
  payload: JSON.stringify({}),
});

console.log("[Demo Null Test]", nullRes.json());
console.log("[Demo Showcase Built]", buildRes.json());
await app.close();
