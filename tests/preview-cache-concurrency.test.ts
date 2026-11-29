import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { PreviewCache } from "../src/main/services/preview-cache";
import type { SourceService } from "../src/main/services/source-service";
import type { ProjectStore } from "../src/main/services/project-store";
import type { SourceAsset } from "../src/shared/domain";

const control = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("../src/main/services/process-runner", () => ({
  runProcess: control.run,
  ProcessFailure: class extends Error {},
}));
function fakeProjectContext() {
  let generation = 0;
  return {
    getProjectContext: () => ({ projectId: "project", generation }),
    isCurrentProjectContext: (context: { generation: number }) => context.generation === generation,
    switchProject: () => {
      generation++;
    },
  };
}
let root: string | undefined;
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  control.run.mockReset();
});

it("independent concurrent requests for one thumbnail cannot consume each other's temporary file", async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "preview-concurrency-"));
  const asset = {
    id: "a".repeat(64),
    previewCacheKey: "b".repeat(64),
    kind: "IMAGE",
    sourcePath: path.join(root, "source.jpg"),
    sizeBytes: 4,
    fileModifiedAt: "2026-01-01T00:00:00.000Z",
  } as SourceAsset;
  await writeFile(asset.sourcePath, "data");
  asset.fileModifiedAt = (await stat(asset.sourcePath)).mtime.toISOString();
  let entered = 0;
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => (release = resolve));
  control.run.mockImplementation(async (_executable: string, args: string[]) => {
    entered++;
    if (entered === 2) release();
    await barrier;
    await writeFile(args.at(-1)!, Buffer.alloc(128));
    return { stdout: "", stderr: "" };
  });
  const store = { ...fakeProjectContext(), getAsset: () => asset } as unknown as ProjectStore;
  const sources = { refreshAsset: async () => asset } as unknown as SourceService;
  const cache = new PreviewCache(path.join(root, "cache"), store, sources);
  const results = await Promise.allSettled([cache.ensure(asset.id, "THUMBNAIL"), cache.ensure(asset.id, "THUMBNAIL")]);
  expect(results.map((result) => result.status)).toEqual(["fulfilled", "fulfilled"]);
  expect(await cache.resolveExisting(asset.id, "THUMBNAIL")).toContain("thumbnail.jpg");
});

it.each(["changed", "cancelled"])("does not publish a generation when its source %s during FFmpeg", async (mode) => {
  root = await mkdtemp(path.join(os.tmpdir(), "preview-generation-guard-"));
  const sourcePath = path.join(root, "source.jpg");
  await writeFile(sourcePath, "data");
  const sourceStat = await stat(sourcePath);
  const asset = {
    id: "a".repeat(64),
    previewCacheKey: "b".repeat(64),
    kind: "IMAGE",
    sourcePath,
    sizeBytes: sourceStat.size,
    fileModifiedAt: sourceStat.mtime.toISOString(),
  } as SourceAsset;
  const controller = new AbortController();
  control.run.mockImplementation(async (_executable: string, args: string[]) => {
    await writeFile(args.at(-1)!, Buffer.alloc(128));
    if (mode === "changed") await writeFile(sourcePath, "new source data");
    else controller.abort();
    return { stdout: "", stderr: "" };
  });
  const store = { ...fakeProjectContext(), getAsset: () => asset } as unknown as ProjectStore;
  const sources = { refreshAsset: async () => asset } as unknown as SourceService;
  const cache = new PreviewCache(path.join(root, "cache"), store, sources);
  await expect(cache.ensure(asset.id, "THUMBNAIL", controller.signal)).rejects.toThrow(
    mode === "changed" ? "來源已變更" : "取消",
  );
  await expect(cache.resolveExisting(asset.id, "THUMBNAIL")).rejects.toThrow("失效");
});

it("does not attach an updated asset's cache path to an older ensure result", async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "preview-result-path-"));
  const asset = { id: "a".repeat(64), previewCacheKey: "b".repeat(64) } as SourceAsset;
  const cache = new PreviewCache(
    path.join(root, "cache"),
    { ...fakeProjectContext(), getAsset: () => asset } as unknown as ProjectStore,
    {} as SourceService,
  );
  vi.spyOn(cache, "ensure").mockResolvedValue({
    assetId: asset.id,
    variant: "THUMBNAIL",
    cacheStatus: "HIT",
    url: `preview-media://cache/${asset.id}/thumbnail?key=${"c".repeat(64)}`,
  });
  vi.spyOn(cache, "resolveExisting").mockResolvedValue("new-cache.jpg");
  await expect(cache.ensureWithPath(asset.id, "THUMBNAIL")).rejects.toThrow("來源已變更");
});

it("does not run a queued preview after a project has been reopened with the same source ID", async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "preview-queue-epoch-"));
  const sourcePath = path.join(root, "source.jpg");
  await writeFile(sourcePath, "data");
  const asset = {
    id: "a".repeat(64),
    previewCacheKey: "b".repeat(64),
    kind: "IMAGE",
    sourcePath,
    sizeBytes: 4,
    fileModifiedAt: (await stat(sourcePath)).mtime.toISOString(),
  } as SourceAsset;
  const context = fakeProjectContext();
  const store = { ...context, getAsset: () => asset } as unknown as ProjectStore;
  const refreshAsset = vi.fn(async () => asset);
  const cache = new PreviewCache(path.join(root, "cache"), store, { refreshAsset } as unknown as SourceService);
  let entered = 0;
  let bothEntered!: () => void;
  let release!: () => void;
  const started = new Promise<void>((resolve) => {
    bothEntered = resolve;
  });
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  control.run.mockImplementation(async (_executable: string, args: string[]) => {
    if (++entered === 2) bothEntered();
    await barrier;
    await writeFile(args.at(-1)!, Buffer.alloc(128));
    return { stdout: "", stderr: "" };
  });
  const tasks = Promise.allSettled([
    cache.ensure(asset.id, "THUMBNAIL"),
    cache.ensure(asset.id, "THUMBNAIL"),
    cache.ensure(asset.id, "THUMBNAIL"),
  ]);
  await started;
  context.switchProject();
  release();
  expect((await tasks).map((result) => result.status)).toEqual(["rejected", "rejected", "rejected"]);
  expect(refreshAsset).toHaveBeenCalledTimes(2);
});
