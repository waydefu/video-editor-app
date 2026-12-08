import { configDefaults, defineConfig } from "vitest/config";
import { INTEGRATION_TEST_FILES } from "./tests/helpers/integration-files.mts";

// Plain `vitest run` / `npm test` still executes every test file exactly once: the
// three projects below partition tests/ (integration list + *.integration.test.ts,
// tests/renderer, everything else = unit). A test file not named in the integration
// list falls into "unit" and is NOT skipped. Measurement harnesses live in
// tests/bench (*.harness.ts) and use vitest.bench.config.mts instead.
const integrationInclude = [...INTEGRATION_TEST_FILES, "tests/**/*.integration.test.{ts,tsx}"];
const rendererInclude = ["tests/renderer/**/*.test.{ts,tsx}"];

export default defineConfig({
  test: {
    environment: "node",
    coverage: {
      reporter: ["text", "html"],
    },
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["tests/**/*.test.{ts,tsx}"],
          exclude: [...configDefaults.exclude, ...integrationInclude, ...rendererInclude],
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          include: integrationInclude,
          exclude: [...configDefaults.exclude, ...rendererInclude],
          // Real FFmpeg runs saturate the CPU. Run them after unit/renderer instead of alongside,
          // so jsdom tests get CPU headroom (see docs/quality/test-baseline.md for the timeouts' real cause).
          sequence: { groupOrder: 1 },
        },
      },
      {
        extends: true,
        test: {
          name: "renderer",
          include: rendererInclude,
        },
      },
    ],
  },
});
