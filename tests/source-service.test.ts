import { mkdir, mkdtemp, realpath, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fileVersion } from "../src/main/services/file-version";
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
  // The trim is the user's work: it survives and is fitted to the new length by the next probe.
  expect(refreshed.previewRange).toEqual({ inMs: 100, outMs: 1000 });
});

describe("user trims when the source file changes", () => {
  const info = (durationMs: number) => ({
    width: 640,
    height: 360,
    displayWidth: 640,
    displayHeight: 360,
    durationMs,
    rotationDegrees: 0,
  });

  async function trimmedVideo() {
    const { root, store } = await makeService();
    const sourcePath = path.join(root, "trimmed.mp4");
    await writeFile(sourcePath, "old bytes");
    const probe = new MediaProbe();
    const measure = vi.spyOn(probe, "probe").mockResolvedValue(info(10_000));
    const service = new SourceService(store, probe);
    const { id } = (await service.importSelected([sourcePath])).project.sources[0];
    await service.ensureMetadata(id);
    await store.setPreviewRange(id, 1_000, 9_000);
    await store.setSubtitleCues([
      { id: "cue", startMs: 0, endMs: 1_000, timelineScope: "MAIN", text: "A", reviewStatus: "CONFIRMED" },
    ]);
    return { sourcePath, store, service, id, measure };
  }

  it("keeps the trim, the metadata and the reviewed subtitles when only attributes changed", async () => {
    const { sourcePath, store, service, id, measure } = await trimmedVideo();
    // Same bytes, mtime and file id; only the change time moved, as after a permission or attribute change.
    const asset = store.getAsset(id)!;
    const version = asset.sourceFileVersion!;
    await store.updateAsset({ ...asset, sourceFileVersion: { ...version, ctimeMs: version.ctimeMs - 5_000 } });
    const refreshed = await service.ensureMetadata(id);
    expect(refreshed.previewRange).toEqual({ inMs: 1_000, outMs: 9_000 });
    expect(refreshed.metadataState).toBe("READY");
    expect(store.getProject().subtitleCues[0].reviewStatus).toBe("CONFIRMED");
    expect(measure).toHaveBeenCalledOnce();
    expect(refreshed.sourceFileVersion).toEqual(fileVersion(await stat(sourcePath)));
  });

  it("cuts the trim to a shorter replacement, in the undo history too", async () => {
    const { sourcePath, store, service, id, measure } = await trimmedVideo();
    await store.setMainExclusionRanges(id, [{ id: "cut", startMs: 6_000, endMs: 8_000 }]);
    await writeFile(sourcePath, "new and shorter footage");
    measure.mockResolvedValue(info(7_000));
    const refreshed = await service.ensureMetadata(id);
    expect(refreshed.previewRange).toEqual({ inMs: 1_000, outMs: 7_000 });
    expect(refreshed.mainExclusionRanges).toMatchObject([{ startMs: 6_000, endMs: 7_000 }]);
    expect((await store.undo()).sources[0].previewRange).toEqual({ inMs: 1_000, outMs: 7_000 });
  });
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

it("lists every picked file in order, also those already in the project under another id", async () => {
  const { root, store, service } = await makeService();
  const [first, second, moved, added] = ["first.mp4", "second.mp4", "moved.mp4", "added.jpg"].map((name) =>
    path.join(root, name),
  );
  await Promise.all([first, second, moved, added].map((file) => writeFile(file, "fixture")));
  const ids = (await service.importSelected([first, second])).addedAssetIds;
  await store.setSortMode("FILE_NAME");
  await store.copyTimelineAsset(ids[0]);
  await store.updateAsset({ ...store.getAsset(ids[1])!, sourcePath: await realpath(moved) });

  const result = await service.importSelected([moved, added, first, first]);

  expect(result.addedAssetIds).toHaveLength(1);
  expect(result.selectedAssetIds).toEqual([ids[1], result.addedAssetIds[0], ids[0]]);
});

it("maps the first location of a relinked clip to that clip when it is picked again", async () => {
  const { root, store, service } = await makeService();
  const [before, after] = ["before.mp4", "after.mp4"].map((name) => path.join(root, name));
  await Promise.all([before, after].map((file) => writeFile(file, "fixture")));
  const [id] = (await service.importSelected([before])).addedAssetIds;
  await store.updateAsset({ ...store.getAsset(id)!, sourcePath: await realpath(after) });

  const result = await service.importSelected([before]);

  expect(result.addedAssetIds).toEqual([]);
  expect(result.selectedAssetIds).toEqual([id]);
});
