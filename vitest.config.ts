import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@omp/core": path.resolve(__dirname, "packages/core/src/index.ts"),
      "@omp/showcase-builder": path.resolve(__dirname, "packages/showcase-builder/src/index.ts"),
    },
  },
  test: {
    include: ["packages/**/src/__tests__/*.test.ts", "apps/**/src/__tests__/*.test.ts"],
  },
});
