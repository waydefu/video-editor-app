import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RenderCheckpointStore } from "../src/main/services/render-checkpoint";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const projectId = "81234567-abcd-4def-8123-0123456789ab";

describe("video base master publication", () => {
  it("replaces an existing master with the new one and consumes the source", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "master-replace-"));
    roots.push(root);
    const store = new RenderCheckpointStore(path.join(root, "state"));
    const first = path.join(root, "first.mkv");
    await writeFile(first, "old-master");
    const saved = await store.saveVideoBaseMaster(projectId, "SIG", first, 1_000, "H264", "360P");
    const second = path.join(root, "second.mkv");
    await writeFile(second, "new-master-bytes");
    const replaced = await store.saveVideoBaseMaster(projectId, "SIG", second, 1_000, "H264", "360P");
    expect(replaced.outputPath).toBe(saved.outputPath);
    expect(await readFile(replaced.outputPath, "utf8")).toBe("new-master-bytes");
    expect(replaced.sizeBytes).toBe("new-master-bytes".length);
    await expect(stat(second)).rejects.toMatchObject({ code: "ENOENT" });
    expect((await readdir(path.dirname(replaced.outputPath))).filter((name) => name.endsWith(".partial"))).toEqual([]);
  });

  it("keeps the previous master when publishing the new one fails", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "master-keep-"));
    roots.push(root);
    const store = new RenderCheckpointStore(path.join(root, "state"));
    const first = path.join(root, "first.mkv");
    await writeFile(first, "old-master");
    const saved = await store.saveVideoBaseMaster(projectId, "SIG", first, 1_000, "H264", "360P");
    await expect(
      store.saveVideoBaseMaster(projectId, "SIG", path.join(root, "missing.mkv"), 1_000, "H264", "360P"),
    ).rejects.toThrow();
    expect(await readFile(saved.outputPath, "utf8")).toBe("old-master");
  });
});
