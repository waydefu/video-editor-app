import { mkdtemp, rename, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import type { MediaProbe } from "../src/main/services/media-probe";
import { ProjectStore } from "../src/main/services/project-store";
import { SourceService } from "../src/main/services/source-service";
import { projectSubtitleSnapshotToken } from "../src/shared/subtitle-snapshot-token";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

it("detects a same-size same-mtime replacement through cache identity, both review scopes, history, and named reopen", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "sw-r5-media-cross-"));
  roots.push(root);
  const store = new ProjectStore(path.join(root, "data"));
  await store.initialize();
  const file = path.join(root, "photo.jpg");
  const fixed = new Date("2026-01-01T00:00:00.000Z");
  await writeFile(file, "OLD!");
  await utimes(file, fixed, fixed);
  const sources = new SourceService(store, {} as MediaProbe);
  const result = await sources.importSelected([file]);
  const asset = result.project.sources[0];
  await store.setIntroSegments([
    {
      id: "intro",
      assetId: asset.id,
      fileName: asset.fileName,
      inMs: 0,
      outMs: 3000,
      origin: "MANUAL",
      score: 0,
      reasons: [],
    },
  ]);
  await store.setSubtitleCues([
    { id: "main", startMs: 1000, endMs: 2000, timelineScope: "MAIN", text: "A", reviewStatus: "CONFIRMED" },
    { id: "intro", startMs: 1000, endMs: 2000, timelineScope: "INTRO", text: "B", reviewStatus: "CONFIRMED" },
  ]);
  await store.saveProjectAs(path.join(root, "project.swproj"), "project");
  await store.setSourceAudioVolume(77);
  const reviewed = store.getProject();

  const replacement = path.join(root, "replacement.jpg");
  await writeFile(replacement, "NEW!");
  await utimes(replacement, fixed, fixed);
  await rename(replacement, file);
  const refreshed = await sources.refreshAsset(asset.id);
  expect(refreshed.sizeBytes).toBe(asset.sizeBytes);
  expect(refreshed.fileModifiedAt).toBe(asset.fileModifiedAt);
  expect(refreshed.previewCacheKey).not.toBe(asset.previewCacheKey);
  expect(refreshed.sourceFileVersion).not.toEqual(asset.sourceFileVersion);

  const expectInvalidated = (project: ReturnType<typeof store.getProject>) => {
    expect(project.sources[0].sourceFileVersion).toEqual(refreshed.sourceFileVersion);
    expect(project.sources[0].previewCacheKey).toBe(refreshed.previewCacheKey);
    expect(project.subtitleCues.map((cue) => cue.reviewStatus)).toEqual(["DRAFT", "DRAFT"]);
    expect(project.mainTimelineRevision).not.toBe(project.mainSubtitleReviewRevision);
    expect(project.introTimelineRevision).not.toBe(project.introSubtitleReviewRevision);
  };
  expectInvalidated(store.getProject());
  await expect(store.setSubtitleCues(reviewed.subtitleCues, projectSubtitleSnapshotToken(reviewed))).rejects.toThrow(
    /字幕|時間/,
  );
  expectInvalidated(await store.undo());
  expectInvalidated(await store.redo());
  expectInvalidated(await new ProjectStore(path.join(root, "data")).initialize());
});
