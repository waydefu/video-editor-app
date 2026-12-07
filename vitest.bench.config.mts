import { defineConfig } from "vitest/config";

// Measurement harnesses (docs/quality/*). Deliberately NOT part of the default
// `vitest run` include set. Run with: npx vitest run --config vitest.bench.config.mts
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/bench/**/*.harness.ts", "tests/bench/**/*.harness.tsx"],
    testTimeout: 600_000,
    hookTimeout: 600_000,
    fileParallelism: false,
    pool: "forks",
    execArgv: ["--expose-gc"],
  },
});
