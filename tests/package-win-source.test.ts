import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runtimePackageIgnore } from "../scripts/package-runtime-filter.mjs";

describe("Windows packaging source reproducibility", () => {
  it("requires a checksum-verified explicit asset instead of machine-specific directories", async () => {
    const script = await readFile(path.join(process.cwd(), "scripts/package-win.mjs"), "utf8");
    expect(script).toContain("SCENERYWALKER_SHUTTER_MP3");
    expect(script).toContain("dunesShutterHash");
    expect(script).toContain("assets");
    expect(script).not.toContain("C:\\\\草漯");
    expect(script).not.toContain('path.join(\n    appRoot,\n    "release",');
  });
  it("packages only runtime roots, not developer credentials or arbitrary input files", () => {
    const ignored = (name: string) => runtimePackageIgnore.some((rule) => rule.test(name));
    for (const name of [
      "/.env",
      "/.env.local",
      "/api-credentials.json",
      "/assets/private-key.pem",
      "/.claude/settings.local.json",
      "/local-video.mp4",
      "/docs/report.md",
      "/dist/.env.production",
      "/dist-electron/private.key",
      "/dist-electron/subdir/private.pem",
      "/node_modules/sherpa-onnx-win-x64/sherpa-onnx.node",
    ]) {
      expect(ignored(name), name).toBe(true);
    }
    for (const name of [
      "",
      "/package.json",
      "/dist",
      "/dist/index.html",
      "/dist/assets/index.js",
      "/dist-electron",
      "/dist-electron/main/main.js",
      "/node_modules",
      "/node_modules/qrcode/package.json",
    ]) {
      expect(ignored(name), name).toBe(false);
    }
  });
});
