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

await app.inject({
  method: "POST",
  url: "/api/handoff/midi",
  headers: { host: "127.0.0.1:4321", "x-omp-token": sessionToken },
});

await app.inject({
  method: "POST",
  url: "/api/handoff/unfreeze-branch",
  headers: { host: "127.0.0.1:4321", "x-omp-token": sessionToken },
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

console.log("[Demo Initialized]", buildRes.json());
await app.close();
