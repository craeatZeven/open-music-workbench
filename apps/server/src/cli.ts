import path from "node:path";
import { fileURLToPath } from "node:url";
import { createWorkbenchServer } from "./server.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const workspaceRoot = path.resolve(__dirname, "..", "..", "..");
const songDir = process.env.OMP_SONG_DIR
  ? path.resolve(process.env.OMP_SONG_DIR)
  : path.join(workspaceRoot, "examples", "demo-open-song");
const port = Number(process.env.OMP_PORT ?? 4321);

const { app, sessionToken } = await createWorkbenchServer({
  workspaceRoot,
  songDir,
});

// Strictly bind to 127.0.0.1 per Section 2.1 security baseline
await app.listen({ host: "127.0.0.1", port });
console.log(`[Open Music Workbench] Sandboxed Server listening on http://127.0.0.1:${port}`);
console.log(`[Open Music Workbench] Active Song Package: ${songDir}`);
console.log(`[Open Music Workbench] Session Token: ${sessionToken}`);
