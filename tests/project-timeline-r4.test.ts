import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { ProjectStore, projectSubtitleSnapshotToken } from "../src/main/services/project-store";
import { mainRenderSelections, validateBgmTrack } from "../src/shared/editing-rules";
import type { BgmTrack, SourceAsset } from "../src/shared/domain";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function setup() {
  const root = await mkdtemp(path.join(os.tmpdir(), "sw-r4-timeline-"));
  roots.push(root);
  const store = new ProjectStore(root);
  await store.initialize();
  return { root, store };
}

function source(root: string, name: string, kind: SourceAsset["kind"] = "VIDEO"): SourceAsset {
  const sourcePath = path.join(root, name + (kind === "VIDEO" ? ".mp4" : ".jpg"));
  return {
    id: name,
    sourceIdentity: name,
    sourcePath,
    fileName: path.basename(sourcePath),
    extension: path.extname(sourcePath),
    kind,
    sizeBytes: 4,
    fileCreatedAt: "2026-01-01T00:00:00.000Z",
    fileModifiedAt: "2026-01-01T00:00:00.000Z",
    addedAt: "2026-01-01T00:00:00.000Z",
    addedOrder: 0,
    sourcePolicy: "READ_ONLY",
    previewPolicy: "DERIVED_CACHE_ONLY_NOT_MASTER",
    previewCacheKey: name,
    metadataState: "READY",
    mediaInfo: { durationMs: 12000, width: 100, height: 100 },
  };
}

it.each([true, false])(
  "restores top-level order with repeated hidden sources (repeat before other: %s)",
  async (repeatBefore) => {
    const { root, store } = await setup();
    const host = source(root, "a-host");
    const first = source(root, "b-first", "IMAGE");
    const second = source(root, "c-second", "IMAGE");
    const tail = source(root, "d-tail");
    await store.addAssets([host, first, second, tail]);
    await store.setSortMode("ADDED_ORDER");
    const order = store.getProject().timelineOrder;
    await store.addMediaInsertion(host.id, first.id, 2000);
    if (repeatBefore) await store.addMediaInsertion(host.id, first.id, 4000);
    await store.addMediaInsertion(host.id, second.id, 6000);
    if (!repeatBefore) await store.addMediaInsertion(host.id, first.id, 4000);
    const inserted = store.getProject().mediaInsertions;
    expect(inserted.find((item) => item.insertedAssetId === second.id)?.previousTimelineIndex).toBe(2);
    if (repeatBefore) {
      for (const item of inserted.filter((item) => item.insertedAssetId === first.id))
        await store.removeMediaInsertion(item.id);
      await store.removeMediaInsertion(inserted.find((item) => item.insertedAssetId === second.id)!.id);
    } else {
      await store.removeMediaInsertion(inserted.find((item) => item.insertedAssetId === second.id)!.id);
      for (const item of inserted.filter((item) => item.insertedAssetId === first.id))
        await store.removeMediaInsertion(item.id);
    }
    expect(store.getProject().timelineOrder).toEqual(order);
  },
);

it("persists changed photo duration for every Main insertion without a reopen-only timeline jump", async () => {
  const { root, store } = await setup();
  const host = source(root, "host");
  const photo = source(root, "photo", "IMAGE");
  await store.addAssets([host, photo]);
  await store.addMediaInsertion(host.id, photo.id, 2000);
  await store.addMediaInsertion(host.id, photo.id, 6000);
  const { project } = await store.setImageDuration(photo.id, 6000);
  expect(project.mediaInsertions.map((item) => item.sourceOutMs)).toEqual([6000, 6000]);
  const reopened = await new ProjectStore(root).initialize();
  expect(mainRenderSelections(reopened)).toEqual(mainRenderSelections(project));
});

it("undo and redo do not discard technical metadata discovered after the user edit", async () => {
  const { root, store } = await setup();
  const video = { ...source(root, "video"), metadataState: "PENDING" as const, mediaInfo: undefined };
  await store.addAssets([video]);
  await store.setSourceAudioVolume(77);
  await store.patchSourceTechnical(
    store.getProjectContext(),
    video.id,
    { sourcePath: video.sourcePath },
    {
      metadataState: "READY",
      mediaInfo: { durationMs: 12000, width: 100, height: 100 },
    },
  );
  expect((await store.undo()).sources[0]).toMatchObject({ metadataState: "READY", mediaInfo: { durationMs: 12000 } });
  expect((await store.redo()).sourceAudioVolumePercent).toBe(77);
  await store.undo();
  expect((await store.undo()).sources).toHaveLength(0);
  expect((await store.redo()).sources[0]).toMatchObject({ metadataState: "READY", mediaInfo: { durationMs: 12000 } });
});

it("disabling a Main colour effect invalidates the Main review revision as enabling it does", async () => {
  const { store } = await setup();
  const applied = await store.setProjectColorSettings({ introPresetId: "WARM_GOLDEN", applyToMain: true });
  const removed = await store.setProjectColorSettings({ introPresetId: "WARM_GOLDEN", applyToMain: false });
  expect(removed.mainTimelineRevision).toBeGreaterThan(applied.mainTimelineRevision!);
  const unchanged = await store.setProjectColorSettings(removed.colorSettings);
  expect(unchanged.timelineRevision).toBe(removed.timelineRevision);
});

it("a divergent edit after undo cannot reuse a stale subtitle snapshot token", async () => {
  const { root, store } = await setup();
  const a = source(root, "a");
  const b = source(root, "b");
  const c = source(root, "c");
  await store.addAssets([a, b, c]);
  await store.moveTimelineAsset(c.id, 0);
  const stale = store.getProject();
  await store.undo();
  await store.moveTimelineAsset(b.id, 0);
  expect(store.getProject().timelineRevision).toBe(stale.timelineRevision);
  expect(store.getProject().timelineOrder).not.toEqual(stale.timelineOrder);
  await expect(
    store.setSubtitleCues([{ id: "cue", startMs: 0, endMs: 1000, text: "stale" }], projectSubtitleSnapshotToken(stale)),
  ).rejects.toThrow(/字幕|時間軸/);
});

function track(): BgmTrack {
  return {
    id: "bgm",
    sourceKind: "YOUTUBE_REFERENCE",
    resolutionStatus: "NEEDS_LOCAL_FILE",
    sourceUrl: "https://youtu.be/abcdefghijk",
    sourcePath: "",
    fileName: "bgm",
    sizeBytes: 0,
    durationMs: 0,
    sourceInMs: 0,
    sourceOutMs: 0,
    timelineInMs: 0,
    timelineOutMs: 0,
    fadeInMs: 0,
    fadeOutMs: 0,
    volumePercent: 100,
    sourcePolicy: "READ_ONLY",
    addedAt: "2026-01-01T00:00:00.000Z",
  };
}
it.each([NaN, Infinity, -1])("rejects invalid unresolved BGM reference timeline %s", (timelineInMs) => {
  expect(() => validateBgmTrack({ ...track(), timelineInMs })).toThrow(/配樂/);
});

it("restores original pending order after inserting and cancelling distinct later-imported materials", async () => {
  const { root, store } = await setup();
  const host = source(root, "host");
  const first = source(root, "first", "IMAGE");
  const second = source(root, "second", "IMAGE");
  const tail = source(root, "tail", "IMAGE");
  await store.addAssets([host]);
  await store.addAssets([first, second, tail]);
  const order = store.getProject().pendingAssetIds;
  await store.addMediaInsertion(host.id, first.id, 2000);
  await store.addMediaInsertion(host.id, first.id, 4000);
  await store.addMediaInsertion(host.id, second.id, 6000);
  const insertions = store.getProject().mediaInsertions;
  for (const insertion of insertions.filter((item) => item.insertedAssetId === first.id))
    await store.removeMediaInsertion(insertion.id);
  await store.removeMediaInsertion(insertions.find((item) => item.insertedAssetId === second.id)!.id);
  expect(store.getProject().pendingAssetIds).toEqual(order);
});
