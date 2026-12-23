import { mkdtemp, realpath, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MediaProbe } from "../src/main/services/media-probe";
import { MediaRelink } from "../src/main/services/media-relink";
import { ProjectStore } from "../src/main/services/project-store";
import { SourceService } from "../src/main/services/source-service";
import { mainRenderSelections } from "../src/shared/editing-rules";
import { buildTimelinePlan } from "../src/shared/timeline-plan";

let root: string;
let store: ProjectStore;
let sources: SourceService;
let ids: string[];
const clip = (id: string) => store.getProject().sources.find((asset) => asset.id === id)!;

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "sw-copies-")));
  const files = ["a.mp4", "b.mp4", "c.mp4"].map((name) => path.join(root, name));
  for (const file of files) await writeFile(file, `bytes of ${file}`);
  store = new ProjectStore(path.join(root, "data"));
  await store.initialize();
  const probe = new MediaProbe();
  vi.spyOn(probe, "probe").mockResolvedValue({
    width: 640,
    height: 360,
    displayWidth: 640,
    displayHeight: 360,
    rotationDegrees: 0,
    durationMs: 20_000,
  });
  sources = new SourceService(store, probe);
  await sources.importSelected(files);
  ids = ["a.mp4", "b.mp4", "c.mp4"].map((name) => store.getProject().sources.find((s) => s.fileName === name)!.id);
  for (const id of ids) await sources.ensureMetadata(id);
  await store.setSortMode("FILE_NAME");
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe("volume of a whole clip", () => {
  const whole = (endMs: number, startMs = 0) => [{ id: "v", startMs, endMs, volumePercent: 40 }];

  it("stays the volume of the whole clip when the clip is made shorter and longer again", async () => {
    const [a] = ids;
    await store.setPreviewRange(a, 2_000, 9_000);
    await store.setVolumeSegments(a, whole(9_000, 2_000));
    await store.setPreviewRange(a, 1_000, 15_000);
    expect(clip(a).volumeSegments).toMatchObject([{ startMs: 1_000, endMs: 15_000, volumePercent: 40 }]);
  });

  it("leaves a volume that was set for one part where it is", async () => {
    const [a] = ids;
    await store.setVolumeSegments(a, whole(5_000, 1_000));
    await store.setPreviewRange(a, 0, 15_000);
    expect(clip(a).volumeSegments).toMatchObject([{ startMs: 1_000, endMs: 5_000 }]);
  });
});

describe("using one file more than once", () => {
  it("repeats a clip with its settings; each copy is then edited on its own", async () => {
    const [a, b, c] = ids;
    await store.setPreviewRange(a, 2_000, 9_000);
    const { assetId: copy, project } = await store.copyTimelineAsset(a);
    expect(project.timelineOrder).toEqual([a, copy, b, c]);
    expect(clip(copy)).toMatchObject({ sourcePath: clip(a).sourcePath, previewRange: { inMs: 2_000, outMs: 9_000 } });

    await store.setPreviewRange(copy, 10_000, 15_000);
    expect(clip(a).previewRange).toEqual({ inMs: 2_000, outMs: 9_000 });
    expect(mainRenderSelections(store.getProject()).slice(0, 2)).toEqual([
      { assetId: a, inMs: 2_000, outMs: 9_000 },
      { assetId: copy, inMs: 10_000, outMs: 15_000 },
    ]);
    // Same file, so no second set of preview files.
    expect((await sources.refreshAsset(copy)).previewCacheKey).toBe((await sources.refreshAsset(a)).previewCacheKey);

    // Survives a restart, automatic sorting keeps copies together, and importing the file again adds nothing.
    const reopened = new ProjectStore(path.join(root, "data"));
    expect((await reopened.initialize()).timelineOrder).toEqual([a, copy, b, c]);
    expect((await store.setSortMode("SMART_SEQUENCE")).timelineOrder).toEqual([a, copy, b, c]);
    expect((await sources.importSelected([clip(a).sourcePath])).duplicateCount).toBe(1);

    expect((await store.removeMainAsset(a)).timelineOrder).toEqual([copy, b, c]);
  });

  it("cuts a clip in two and gives each half its own settings, insertions and subtitles", async () => {
    const [a, b, c] = ids;
    await store.setPreviewRange(a, 1_000, 19_000);
    await store.setVolumeSegments(a, [{ id: "v", startMs: 8_000, endMs: 12_000, volumePercent: 50 }]);
    await store.setMainExclusionRanges(a, [{ id: "x", startMs: 3_000, endMs: 4_000 }]);
    await store.addMediaInsertion(a, c, 15_000, { inMs: 0, outMs: 2_000 });
    const plan = buildTimelinePlan(store.getProject());
    const at = (sourceMs: number) => {
      const found = plan.clips.find((item) => item.assetId === a && sourceMs >= item.inMs && sourceMs < item.outMs)!;
      return found.outputStartMs + sourceMs - found.inMs;
    };
    await store.setSubtitleCues(
      [6_000, 13_000].map((sourceMs) => ({
        id: `cue-${sourceMs}`,
        startMs: at(sourceMs),
        endMs: at(sourceMs) + 900,
        timelineScope: "MAIN" as const,
        text: "字幕",
        reviewStatus: "CONFIRMED" as const,
      })),
    );

    const before = store.getProject();
    const { assetId: rest, project } = await store.copyTimelineAsset(a, 10_000);
    expect(project.timelineOrder).toEqual([a, rest, b]);
    expect(clip(a)).toMatchObject({
      previewRange: { inMs: 1_000, outMs: 10_000 },
      volumeSegments: [{ startMs: 8_000, endMs: 10_000 }],
      mainExclusionRanges: [{ id: "x" }],
    });
    expect(clip(rest)).toMatchObject({
      previewRange: { inMs: 10_000, outMs: 19_000 },
      volumeSegments: [{ startMs: 10_000, endMs: 12_000 }],
      mainExclusionRanges: [],
    });
    expect(project.mediaInsertions).toMatchObject([{ anchorVideoAssetId: rest, atMs: 15_000 }]);
    expect(project.subtitleCues).toMatchObject([
      { id: "cue-6000", sourceAssetId: a, sourceInMs: 6_000, reviewStatus: "CONFIRMED" },
      { id: "cue-13000", sourceAssetId: rest, sourceInMs: 13_000, reviewStatus: "CONFIRMED" },
    ]);

    // Moving the second half takes its subtitle along.
    const moved = await store.moveTimelineAsset(rest, 0);
    expect(moved.subtitleCues.map((cue) => cue.id)).toEqual(["cue-13000", "cue-6000"]);
    await store.undo();
    const undone = await store.undo();
    expect(undone.timelineOrder).toEqual(before.timelineOrder);
    expect(undone.sources).toHaveLength(3);
  });

  it("refuses a cut that would leave an unusable piece", async () => {
    const [a, b] = ids;
    await store.setPreviewRange(a, 5_000, 9_000);
    await expect(store.copyTimelineAsset(a, 4_000)).rejects.toThrow("分割點必須在");
    await expect(store.copyTimelineAsset(a, 5_200)).rejects.toThrow("太靠近片段的頭或尾");
    await store.addMediaInsertion(a, b, 7_000, { inMs: 0, outMs: 2_000 });
    await expect(store.copyTimelineAsset(a, 7_300)).rejects.toThrow("太近");
    expect(store.getProject().sources).toHaveLength(3);
  });

  it("finds all clips of a moved file with one choice, even when it was exported again", async () => {
    const [a, b] = ids;
    const { assetId: copy } = await store.copyTimelineAsset(a);
    const relink = new MediaRelink(store);
    await rename(clip(a).sourcePath, path.join(root, "gone"));
    expect(await relink.missing()).toHaveLength(1);
    const exported = path.join(root, "新版.mp4");
    await writeFile(exported, "a different and longer export");
    await expect(relink.relinkFile(a, clip(b).sourcePath, store.getProjectContext())).rejects.toThrow("另一個素材");
    const result = await relink.relinkFile(a, exported, store.getProjectContext());
    expect(result).toMatchObject({ relinkedCount: 2, missing: [] });
    expect([clip(a).sourcePath, clip(copy).sourcePath]).toEqual([exported, exported]);
  });
});
