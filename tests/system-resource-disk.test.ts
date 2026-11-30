import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { UNKNOWN_FREE_BYTES, captureSystemResources, diskSpaceFor } from "../src/main/services/system-resource";

describe("disk space probes", () => {
  it("uses the real directory-vs-file type instead of the extension, and falls back to the parent", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "disk-probe-"));
    try {
      const dotted = path.join(root, "folder.with.dots");
      await mkdir(dotted);
      const file = path.join(root, "noext");
      await writeFile(file, "x");
      expect(await diskSpaceFor(dotted)).toMatchObject({ freeBytes: expect.any(Number) });
      expect(await diskSpaceFor(file)).toMatchObject({ freeBytes: expect.any(Number) });
      expect(await diskSpaceFor(path.join(root, "out.mp4"))).toMatchObject({ capacityBytes: expect.any(Number) });
      // Parent of a not-yet-created output does not exist either: this volume is "unavailable".
      expect(await diskSpaceFor(path.join(root, "not-yet", "out.mp4"))).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("a failing volume probe no longer rejects the whole snapshot", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "disk-probe-"));
    try {
      const snapshot = await captureSystemResources(path.join(root, "missing-dir", "deeper", "out.mp4"), {
        tempPath: root,
      });
      expect(snapshot.outputDriveFreeBytes).toBe(UNKNOWN_FREE_BYTES);
      expect(snapshot.unavailableVolumes).toEqual(["OUTPUT"]);
      expect(snapshot.tempDriveFreeBytes).toBeLessThan(UNKNOWN_FREE_BYTES);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
