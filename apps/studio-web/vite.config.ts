import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "./",
  plugins: [react()],
  resolve: {
    alias: {
      "@omp/core": path.resolve(__dirname, "../../packages/core/src/index.ts"),
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    headers: {
      // Phase 4: Enable SharedArrayBuffer & AudioWorklet (Sfizz WASM ready) without blocking credentialless audio CDNs
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "credentialless",
    },
    proxy: {
      "/api": "http://127.0.0.1:4321",
      "/showcase": "http://127.0.0.1:4321",
    },
  },
  preview: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "credentialless",
    },
  },
});
