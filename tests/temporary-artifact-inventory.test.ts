import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  deleteUnusedArtifacts,
  scanRegisteredTemporaryArtifacts,
} from "../src/main/services/temporary-artifact-inventory";
import type { TemporaryArtifactInventory } from "../src/shared/domain";

const roots: string[] = [];
afterEach(async () => Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))));

describe("bounded temporary artifact inventory", () => {
  it("scans only registered roots and named SceneryWalker/version siblings", async () => {
    const parent = await mkdtemp(path.join(os.tmpdir(), "scenerywalker-inventory-"));
    roots.push(parent);
    const configured = path.join(parent, "SceneryWalker");
    const cache = path.join(parent, "SceneryWalkerCache", "preview-cache");
    const quickbench = path.join(parent, "v080-quickbench");
    const unrelated = path.join(parent, "unrelated-data");
    await Promise.all([configured, cache, quickbench, unrelated].map((item) => mkdir(item, { recursive: true })));
    const current = path.join(configured, "required.mkv");
    await writeFile(current, "required");
    await writeFile(path.join(cache, "thumb.jpg"), "cache");
    await writeFile(path.join(quickbench, "probe.mkv"), "unknown");
    await writeFile(path.join(quickbench, "broken.partial.mkv"), "partial");
    await writeFile(path.join(unrelated, "private.bin"), "do not scan");
    const known: TemporaryArtifactInventory = {
      capturedAt: new Date().toISOString(),
      roots: [configured],
      items: [
        {
          artifactId: "required",
          artifactType: "COMPLETED_SEGMENT",
          path: current,
          drive: path.parse(current).root.toUpperCase(),
          sizeBytes: 8,
          status: "RESUME_REQUIRED",
          referencedByCurrentCheckpoint: true,
          safeToDelete: false,
          safeToMove: true,
          reason: "required",
        },
      ],
      totalBytes: 8,
      immediatelyReclaimableBytes: 0,
      movableBytes: 8,
    };

    const protectedSource = path.join(cache, "source.mp4");
    await writeFile(protectedSource, "source");
    const inventory = await scanRegisteredTemporaryArtifacts([configured], known, [protectedSource]);
    expect(inventory.roots).toEqual(
      expect.arrayContaining([configured, path.join(parent, "SceneryWalkerCache"), quickbench]),
    );
    expect(inventory.roots).not.toContain(unrelated);
    expect(inventory.items.find((item) => item.path.endsWith("thumb.jpg"))).toMatchObject({
      status: "REBUILDABLE_CACHE",
      safeToDelete: false,
    });
    expect(inventory.items.find((item) => item.path.endsWith("source.mp4"))).toMatchObject({
      status: "UNKNOWN",
      referencedByCurrentCheckpoint: true,
      safeToDelete: false,
    });
    expect(inventory.items.find((item) => item.path.endsWith("probe.mkv"))).toMatchObject({
      status: "UNKNOWN",
      safeToDelete: false,
    });
    expect(inventory.items.find((item) => item.path.endsWith("broken.partial.mkv"))).toMatchObject({
      status: "UNKNOWN",
      safeToDelete: false,
    });
    expect(inventory.items.find((item) => item.artifactId === "required")).toMatchObject({
      referencedByCurrentCheckpoint: true,
      safeToDelete: false,
    });
    expect(inventory.items.some((item) => item.path.includes("private.bin"))).toBe(false);
    expect(inventory.immediatelyReclaimableBytes).toBe(0);
  });

  it("offers and deletes only files of jobs that no render record mentions", async () => {
    const parent = await mkdtemp(path.join(os.tmpdir(), "scenerywalker-orphans-"));
    roots.push(parent);
    const temp = path.join(parent, "SceneryWalker");
    const state = path.join(parent, "render-state");
    const project = "11111111-1111-4111-8111-111111111111";
    const [resumable, finished, recent] = ["a", "b", "c"].map(
      (digit) => `${digit.repeat(8)}-1111-4111-8111-111111111111`,
    );
    const signatures = { kept: "A".repeat(64), old: "B".repeat(64) };
    const file = (...parts: string[]) => path.join(temp, ...parts);
    const files = {
      resumable: file(`.trip.${resumable}.resume`, "single-pass-1.mp4"),
      finished: file(`.trip.${finished}.resume`, "single-pass-1.mp4"),
      finishedPartial: file(`.trip.${finished}.resume`, ".trip.base.partial.mkv"),
      recent: file(`.trip.${recent}.resume`, "single-pass-1.mp4"),
      keptMaster: file("SceneryWalkerMasters", project, `${signatures.kept}.mkv`),
      oldMaster: file("SceneryWalkerMasters", project, `${signatures.old}.mkv`),
      unknown: file("holiday.mp4"),
    };
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    for (const [name, filePath] of Object.entries(files)) {
      await mkdir(path.dirname(filePath), { recursive: true });
      await writeFile(filePath, name);
      if (name !== "recent") await utimes(filePath, twoDaysAgo, twoDaysAgo);
    }
    await mkdir(state);
    const record = path.join(state, `${project}.v082.render-state.json`);
    await writeFile(record, JSON.stringify({ workRoot: path.dirname(files.resumable) }));
    await writeFile(
      path.join(state, `${project}.video-base-master.json`),
      JSON.stringify({ outputPath: files.keptMaster, pictureBaseSignature: signatures.kept }),
    );
    // A finished job is named by its marker, which must not keep its files alive.
    await writeFile(
      path.join(state, `${project}.v080-recovery-completed.json`),
      JSON.stringify({ completedCheckpointId: finished }),
    );
    const known = {
      capturedAt: "",
      roots: [],
      items: [],
      totalBytes: 0,
      immediatelyReclaimableBytes: 0,
      movableBytes: 0,
    };
    const scan = () => scanRegisteredTemporaryArtifacts([temp], known, [], state);
    const inventory = await scan();
    const removable = inventory.items.filter((item) => item.safeToDelete);
    const unused = [files.finished, files.finishedPartial, files.oldMaster];
    expect(removable.map((item) => item.path).sort()).toEqual([...unused].sort());

    // Every id is requested; only the proven ones go, and one changed since the scan stays.
    await writeFile(files.oldMaster, "written again");
    const result = await deleteUnusedArtifacts(
      inventory,
      inventory.items.map((item) => item.artifactId),
    );
    expect(result.completedArtifactIds).toHaveLength(2);
    const left = (await readdir(temp, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile());
    expect(left).toHaveLength(5);
    expect(await readdir(temp)).not.toContain(`.trip.${finished}.resume`);

    // Records that cannot be read prove nothing.
    await rm(state, { recursive: true });
    expect((await scan()).items.some((item) => item.safeToDelete)).toBe(false);
  });
});
