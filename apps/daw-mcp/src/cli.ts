#!/usr/bin/env node
import { createDawMcpServer } from "./mcp-server.js";

function parseCliArgs(argv: readonly string[]) {
  const options: { workspaceRoot?: string; outputRoot?: string; bridgeDir?: string } = {
    workspaceRoot: process.env.OMP_DAW_WORKSPACE || undefined,
    outputRoot: process.env.OMP_DAW_OUTPUT_DIR || undefined,
    bridgeDir: process.env.OMP_REAPER_BRIDGE_DIR || undefined,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--workspace" && next) {
      options.workspaceRoot = next;
      i += 1;
    } else if (arg === "--output" && next) {
      options.outputRoot = next;
      i += 1;
    } else if (arg === "--bridge-dir" && next) {
      options.bridgeDir = next;
      i += 1;
    }
  }
  return options;
}

createDawMcpServer(parseCliArgs(process.argv.slice(2)));
