import { mkdtemp, rm, link, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { ProjectStore } from "../src/main/services/project-store";
import type { BgmTrack, SourceAsset } from "../src/shared/domain";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function setup() {
  const root = await mkdtemp(path.join(os.tmpdir(), "sw-r5-workflow-"));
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
function intro(asset: SourceAsset) {
  return {
    id: "intro",
    assetId: asset.id,
    fileName: asset.fileName,
    inMs: 0,
    outMs: 3000,
    origin: "MANUAL" as const,
    score: 0,
    reasons: [],
  };
}

it("removing a selected BGM track clears both Main and Intro references immediately, and undo restores them", async () => {
  const { root, store } = await setup();
  const host = source(root, "host");
  const photo = source(root, "photo", "IMAGE");
  await store.addAssets([host, photo]);
  await store.addBgmTracks([track()]);
  await store.addMediaInsertion(host.id, photo.id, 2000);
  await store.setIntroSegments([intro(photo)]);
  const insertionId = store.getProject().mediaInsertions[0].id;
  await store.setInsertionAudio("MAIN", insertionId, {
    ...store.getProject().mediaInsertions[0].insertionAudio!,
    bgmTrackId: "bgm",
  });
  await store.setInsertionAudio("INTRO", "intro", {
    ...store.getProject().introSegments[0].insertionAudio!,
    bgmTrackId: "bgm",
  });
  const removed = await store.removeBgmTrack("bgm");
  expect(removed.mediaInsertions[0].insertionAudio?.bgmTrackId).toBeUndefined();
  expect(removed.introSegments[0].insertionAudio?.bgmTrackId).toBeUndefined();
  const restored = await store.undo();
  expect(restored.mediaInsertions[0].insertionAudio?.bgmTrackId).toBe("bgm");
  expect(restored.introSegments[0].insertionAudio?.bgmTrackId).toBe("bgm");
  const redone = await store.redo();
  const reopened = await new ProjectStore(root).initialize();
  expect(reopened.mediaInsertions).toEqual(redone.mediaInsertions);
  expect(reopened.introSegments).toEqual(redone.introSegments);
});

it("rejects stale Save As queued behind a project switch without creating a misnamed empty project", async () => {
  const { root, store } = await setup();
  await store.addAssets([source(root, "old")]);
  const filePath = path.join(root, "stale.swproj");
  const switching = store.newProject();
  const saving = store.saveProjectAs(filePath, "stale");
  const rejected = expect(saving).rejects.toThrow(/專案已切換/);
  await switching;
  await rejected;
  await expect(readFile(filePath)).rejects.toMatchObject({ code: "ENOENT" });
  expect(store.getProjectFileState().filePath).toBeUndefined();
});

it("rejects an import that makes an active project file an alias of a source", async () => {
  const { root, store } = await setup();
  const file = path.join(root, "project.swproj");
  await store.saveProjectAs(file, "project");
  const sourceAlias = source(root, "alias", "IMAGE");
  await link(file, sourceAlias.sourcePath);
  const before = await readFile(file, "utf8");
  await expect(store.addAssets([sourceAlias])).rejects.toThrow(/同一檔案/);
  expect(await readFile(file, "utf8")).toBe(before);
  expect(store.getProject().sources).toHaveLength(0);
});

it("loads valid legacy insertion entries even when the old array has an empty slot", async () => {
  const { root, store } = await setup();
  const host = source(root, "host");
  const photo = source(root, "photo", "IMAGE");
  await store.addAssets([host, photo]);
  await store.addMediaInsertion(host.id, photo.id, 2000);
  const current = store.getProject();
  const external = path.join(root, "legacy.swproj");
  await writeFile(
    external,
    JSON.stringify({ ...current, schemaVersion: 20, mediaInsertions: [null, ...current.mediaInsertions] }),
  );
  const loaded = await store.openProject(external);
  expect(loaded.project.mediaInsertions).toEqual(current.mediaInsertions);
  expect(loaded.project.timelineOrder).toEqual(current.timelineOrder);
});

it("invalidates affected subtitle review after source refresh and cannot resurrect it from undo or redo", async () => {
  const { root, store } = await setup();
  const a = source(root, "a");
  const b = source(root, "b");
  await store.addAssets([a, b]);
  await store.setSortMode("ADDED_ORDER");
  await store.setIntroSegments([intro(b)]);
  await store.setSubtitleCues([
    { id: "main", startMs: 12000, endMs: 13000, timelineScope: "MAIN", text: "正片", reviewStatus: "CONFIRMED" },
    { id: "intro", startMs: 1000, endMs: 2000, timelineScope: "INTRO", text: "片頭", reviewStatus: "CONFIRMED" },
  ]);
  await store.setSourceAudioVolume(75);
  await store.patchSourceTechnical(
    store.getProjectContext(),
    a.id,
    { sourcePath: a.sourcePath },
    {
      fileModifiedAt: "2026-01-02T00:00:00.000Z",
      mediaInfo: undefined,
      metadataState: "PENDING",
    },
  );
  const expectReview = (project: ReturnType<typeof store.getProject>) => {
    expect(project.subtitleCues.find((cue) => cue.id === "main")?.reviewStatus).toBe("DRAFT");
    expect(project.subtitleCues.find((cue) => cue.id === "intro")?.reviewStatus).toBe("CONFIRMED");
    expect(project.mainSubtitleReviewRevision).not.toBe(project.mainTimelineRevision);
    expect(project.introSubtitleReviewRevision).toBe(project.introTimelineRevision);
  };
  expectReview(store.getProject());
  expectReview(await store.undo());
  expectReview(await store.redo());
  expectReview(await new ProjectStore(root).initialize());
});

it("keeps video insertion placement and trim across restart while refreshed metadata is still pending", async () => {
  const { root, store } = await setup();
  const a = source(root, "a-host");
  const b = source(root, "b-insert");
  await store.addAssets([a, b]);
  await store.addMediaInsertion(a.id, b.id, 2000, { inMs: 1000, outMs: 5000 });
  await store.patchSourceTechnical(
    store.getProjectContext(),
    b.id,
    { sourcePath: b.sourcePath },
    {
      mediaInfo: undefined,
      fileModifiedAt: "2026-01-02T00:00:00.000Z",
      metadataState: "PENDING",
    },
  );
  const pending = store.getProject();
  expect(pending.mediaInsertions).toHaveLength(1);
  const restarted = new ProjectStore(root);
  const reopened = await restarted.initialize();
  expect(reopened.timelineOrder).toEqual(pending.timelineOrder);
  expect(reopened.pendingAssetIds).toEqual(pending.pendingAssetIds);
  expect(reopened.mediaInsertions).toEqual(pending.mediaInsertions);
  await restarted.patchSourceTechnical(
    restarted.getProjectContext(),
    b.id,
    { sourcePath: b.sourcePath },
    {
      mediaInfo: { durationMs: 12000 },
      metadataState: "READY",
    },
  );
  expect(restarted.getProject().mediaInsertions).toEqual(pending.mediaInsertions);
});
