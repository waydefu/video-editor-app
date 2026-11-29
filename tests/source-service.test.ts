import { mkdir, mkdtemp, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MediaProbe } from "../src/main/services/media-probe";
import { ProjectStore } from "../src/main/services/project-store";
import { SourceService } from "../src/main/services/source-service";

const tempRoots: string[] = [];

async function makeService() {
  const root = await mkdtemp(path.join(os.tmpdir(), "source-app-folder-"));
  tempRoots.push(root);
  const store = new ProjectStore(path.join(root, "app-data"));
  await store.initialize();
  return { root, store, service: new SourceService(store, new MediaProbe()) };
}

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("SourceService folder selection", () => {
  it("accepts JPG, PNG, HEIC and MOV case-insensitively and gives photos a five-second default", async () => {
    const { root, service } = await makeService();
    const paths = ["照片一.JPG", "照片二.pNg", "手機照片.HEIC", "手機影片.MOV"].map((name) => path.join(root, name));
    await Promise.all(paths.map((filePath) => writeFile(filePath, "fixture")));
    const result = await service.importSelected(paths);

    expect(result.addedCount).toBe(4);
    expect(result.unsupportedCount).toBe(0);
    expect(result.project.sources.filter((asset) => asset.kind === "IMAGE")).toHaveLength(3);
    expect(
      result.project.sources
        .filter((asset) => asset.kind === "IMAGE")
        .every((asset) => asset.imageDurationMs === 5_000),
    ).toBe(true);
    expect(result.project.sources.find((asset) => asset.extension === ".mov")?.kind).toBe("VIDEO");
  });

  it("discovers supported media recursively without probing the whole folder", async () => {
    const { root, service } = await makeService();
    const sourceFolder = path.join(root, "selected-source");
    const nested = path.join(sourceFolder, "nested");
    await mkdir(nested, { recursive: true });
    await writeFile(path.join(sourceFolder, "clip02.mp4"), "fixture");
    await writeFile(path.join(nested, "photo01.jpg"), "fixture");
    await writeFile(path.join(nested, "notes.txt"), "unsupported");

    const progress: string[] = [];
    const result = await service.importSelected([sourceFolder], undefined, (event) => {
      progress.push(event.phase);
    });

    expect(result.addedCount).toBe(2);
    expect(result.unsupportedCount).toBe(1);
    expect(result.project.sources.every((asset) => asset.metadataState === "PENDING")).toBe(true);
    expect(progress).toContain("DISCOVERING");
    expect(progress).toContain("ADDING");
  });

  it("honors cancellation before touching the manifest", async () => {
    const { root, store, service } = await makeService();
    const sourcePath = path.join(root, "clip.mp4");
    await writeFile(sourcePath, "fixture");
    const controller = new AbortController();
    controller.abort();

    await expect(service.importSelected([sourcePath], controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(store.getProject().sources).toHaveLength(0);
  });

  it("refreshes a stale previewer cache key without discarding unchanged metadata", async () => {
    const { root, store, service } = await makeService();
    const sourcePath = path.join(root, "unchanged.mov");
    await writeFile(sourcePath, "fixture");
    const imported = await service.importSelected([sourcePath]);
    const asset = imported.project.sources[0];
    const mediaInfo = {
      durationMs: 1_000,
      width: 640,
      height: 360,
      displayWidth: 640,
      displayHeight: 360,
      rotationDegrees: 0,
      videoCodec: "hevc",
    };
    await store.updateAsset({
      ...asset,
      sourceFileVersion: undefined,
      previewCacheKey: "0".repeat(64),
      metadataState: "READY",
      mediaInfo,
    });

    const refreshed = await service.refreshAsset(asset.id);
    expect(refreshed.previewCacheKey).not.toBe("0".repeat(64));
    expect(refreshed.metadataState).toBe("READY");
    expect(refreshed.sourceFileVersion).toMatchObject({ size: asset.sizeBytes });
    expect(refreshed.mediaInfo).toEqual(mediaInfo);
  });
});

it("imports remaining selected files if a selected file disappears and reports the missing file", async () => {
  const { root, service } = await makeService();
  const available = path.join(root, "available.mp4");
  const missing = path.join(root, "missing.mp4");
  await writeFile(available, "fixture");
  const result = await service.importSelected([missing, available]);
  expect(result.addedCount).toBe(1);
  expect(result.errors).toEqual([expect.stringContaining("missing.mp4")]);
});

it("discards metadata measured before a same-size and same-mtime file replacement", async () => {
  const { root, store, service } = await makeService();
  const sourcePath = path.join(root, "clip.mp4");
  await writeFile(sourcePath, "old bytes");
  const original = new Date("2026-01-01T00:00:00Z");
  await utimes(sourcePath, original, original);
  const asset = (await service.importSelected([sourcePath])).project.sources[0];
  const probe = new MediaProbe();
  vi.spyOn(probe, "probe").mockImplementation(async () => {
    const replacement = sourcePath + ".tmp";
    await writeFile(replacement, "new bytes");
    await utimes(replacement, original, original);
    await rename(replacement, sourcePath);
    expect((await stat(sourcePath)).mtime.toISOString()).toBe(asset.fileModifiedAt);
    return { width: 640, height: 360 };
  });
  await expect(new SourceService(store, probe).ensureMetadata(asset.id)).rejects.toThrow(/來源檔案.*變更/);
  expect(store.getAsset(asset.id)?.metadataState).toBe("PENDING");
});

it("invalidates persisted metadata and proxy key after a same-size, same-mtime replacement while closed", async () => {
  const { root, store, service } = await makeService();
  const sourcePath = path.join(root, "replace.mp4");
  await writeFile(sourcePath, "old bytes");
  const original = new Date("2026-01-01T00:00:00Z");
  await utimes(sourcePath, original, original);
  const asset = (await service.importSelected([sourcePath])).project.sources[0];
  await store.updateAsset({
    ...asset,
    metadataState: "READY",
    mediaInfo: {
      width: 640,
      height: 360,
      displayWidth: 640,
      displayHeight: 360,
      durationMs: 5_000,
      rotationDegrees: 0,
    },
    previewRange: { inMs: 100, outMs: 1000 },
  });
  const replacement = sourcePath + ".tmp";
  await writeFile(replacement, "new bytes");
  await utimes(replacement, original, original);
  await rename(replacement, sourcePath);

  const reopenedStore = new ProjectStore(path.join(root, "app-data"));
  await reopenedStore.initialize();
  const refreshed = await new SourceService(reopenedStore, new MediaProbe()).refreshAsset(asset.id);
  expect(refreshed.previewCacheKey).not.toBe(asset.previewCacheKey);
  expect(refreshed.metadataState).toBe("PENDING");
  expect(refreshed.mediaInfo).toBeUndefined();
  expect(refreshed.previewRange).toBeUndefined();
});

it("lets simultaneous refreshes adopt the same newly recorded file version", async () => {
  const { root, store, service } = await makeService();
  const sourcePath = path.join(root, "legacy.mp4");
  await writeFile(sourcePath, "legacy");
  const asset = (await service.importSelected([sourcePath])).project.sources[0];
  await store.updateAsset({ ...asset, sourceFileVersion: undefined });
  const results = await Promise.all([service.refreshAsset(asset.id), service.refreshAsset(asset.id)]);
  expect(results[0].sourceFileVersion).toEqual(results[1].sourceFileVersion);
  expect(results[0].previewCacheKey).toBe(results[1].previewCacheKey);
});
