import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
// vitest.config.mts imports the .mts list; tsconfig.tests.json cannot import .mts, so read it as text.
const INTEGRATION_TEST_FILES = [
  ...readFileSync(path.join(__dirname, "helpers", "integration-files.mts"), "utf8").matchAll(
    /^\s+"(tests\/[^"]+)",$/gm,
  ),
].map((match) => match[1]);

describe("test classification (vitest projects)", () => {
  it("lists only existing, unique, sorted non-renderer test files", () => {
    expect(INTEGRATION_TEST_FILES.length).toBeGreaterThan(50);
    expect(INTEGRATION_TEST_FILES).toEqual([...new Set(INTEGRATION_TEST_FILES)].sort());
    for (const file of INTEGRATION_TEST_FILES) {
      expect(file, file).toMatch(/^tests\/[^/]+\.test\.tsx?$/);
      expect(existsSync(path.join(root, file)), `${file} no longer exists; remove it from integration-files.mts`).toBe(
        true,
      );
    }
  });
});
