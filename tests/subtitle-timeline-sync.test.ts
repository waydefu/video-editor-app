import { describe, expect, it } from "vitest";
import type { IntroSuggestion, ProjectManifest, SourceAsset, SubtitleCue } from "../src/shared/domain";
import { syncSubtitlesToTimeline } from "../src/shared/subtitle-timeline-sync";

function image(id: string): SourceAsset {
  return {
    id,
    sourcePath: `C:\\media\\${id}.jpg`,
    sourceIdentity: id,
    fileName: `${id}.jpg`,
    extension: ".jpg",
    kind: "IMAGE",
    sizeBytes: 1,
    fileCreatedAt: "2026-01-01T00:00:00.000Z",
    fileModifiedAt: "2026-01-01T00:00:00.000Z",
    addedAt: "2026-01-01T00:00:00.000Z",
    addedOrder: 0,
    sourcePolicy: "READ_ONLY",
    previewPolicy: "DERIVED_CACHE_ONLY_NOT_MASTER",
    previewCacheKey: id,
    metadataState: "READY",
    imageDurationMs: 5_000,
  };
}

function project(order: string[], cues: SubtitleCue[] = [], introSegments: IntroSuggestion[] = []): ProjectManifest {
  const sources = [image("a"), image("b"), image("c")];
  return {
    schemaVersion: 17,
    id: "sync",
    name: "字幕同步",
    sourcePolicy: "READ_ONLY",
    previewPolicy: "DERIVED_CACHE_ONLY_NOT_MASTER",
    previewerVersion: "preview-v5-orientation-planar-safe",
    sortMode: "MANUAL_ORDER",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    sources,
    timelineOrder: order,
    timelineTransitionSeconds: 0.3,
    pendingAssetIds: [],
    excludedMainAssetIds: [],
    recentMainRemovals: [],
    introSegments,
    introTargetDurationMs: 90_000,
    introSegmentMaxDurationMs: 15_000,
    colorSettings: { introPresetId: "NATURAL", applyToMain: false },
    introExcludedSegmentIds: [],
    recentIntroRemovals: [],
    placementDecisions: [],
    mediaInsertions: [],
    mainStartCue: { enabled: true, durationMs: 650 },
    photoSoundEffect: {
      id: "DUNES_CAMERA_SHUTTER_CLICK_14671",
      displayName: "x",
      sourceProject: "x",
      sourceUrl: "https://example.com/x",
      licenseUrl: "https://example.com/license",
      sha256: "0AC71ECABF302784F5FFB9483C2939C46B1784AA0D016A322CB6D1A0ECA07B93",
      volumePercent: 70,
    },
    bgmTracks: [],
    sourceAudioVolumePercent: 100,
    aiStoryContext: {
      topic: "",
      locations: [],
      people: [],
      storySummary: "",
      audiencePromise: "",
      subtitleLanguage: "zh",
    },
    subtitleCues: cues,
    timelineRevision: 1,
    subtitleTimelineRevision: 1,
    mainTimelineRevision: 1,
    introTimelineRevision: 1,
    mainSubtitleReviewRevision: 1,
    introSubtitleReviewRevision: 1,
    audioMixPolicy: "ORIGINAL_PLUS_BGM_LIMITED_0_95",
  };
}

describe("subtitle timeline synchronization", () => {
  it("moves Main cues with their photos after drag reordering", () => {
    const previous = project(
      ["a", "b"],
      [
        {
          id: "a-cue",
          startMs: 1_000,
          endMs: 2_000,
          text: "照片 A",
          timelineScope: "MAIN",
          reviewStatus: "CONFIRMED",
          position: { xPercent: 31, yPercent: 73 },
        },
        { id: "b-cue", startMs: 5_200, endMs: 6_200, text: "照片 B", timelineScope: "MAIN", reviewStatus: "CONFIRMED" },
      ],
    );
    const next = { ...structuredClone(previous), timelineOrder: ["b", "a"] };
    const result = syncSubtitlesToTimeline(previous, next, ["MAIN"]);
    expect(result.cues).toEqual([
      expect.objectContaining({
        id: "b-cue",
        startMs: 500,
        endMs: 1_500,
        sourceAssetId: "b",
        sourceInMs: 500,
        sourceOutMs: 1_500,
      }),
      expect.objectContaining({
        id: "a-cue",
        startMs: 5_700,
        endMs: 6_700,
        sourceAssetId: "a",
        sourceInMs: 1_000,
        sourceOutMs: 2_000,
        position: { xPercent: 31, yPercent: 73 },
      }),
    ]);
    expect(result.fullyMapped.MAIN).toBe(true);
  });

  it("shifts following subtitles when a new photo is inserted", () => {
    const previous = project(
      ["a", "b"],
      [
        {
          id: "b-cue",
          startMs: 5_200,
          endMs: 6_200,
          text: "照片 B",
          timelineScope: "MAIN",
          reviewStatus: "CONFIRMED",
          sourceAssetId: "b",
          sourceInMs: 500,
        },
      ],
    );
    const next = { ...structuredClone(previous), timelineOrder: ["a", "c", "b"] };
    const [cue] = syncSubtitlesToTimeline(previous, next, ["MAIN"]).cues;
    expect(cue).toMatchObject({ id: "b-cue", startMs: 9_900, endMs: 10_900 });
  });

  it("shifts following Main subtitles when a photo display duration changes", () => {
    const previous = project(
      ["a", "b"],
      [
        {
          id: "b-cue",
          startMs: 5_200,
          endMs: 6_200,
          text: "照片 B",
          timelineScope: "MAIN",
          reviewStatus: "CONFIRMED",
          sourceAssetId: "b",
          sourceInMs: 500,
        },
      ],
    );
    const next = structuredClone(previous);
    next.sources = next.sources.map((source) => (source.id === "a" ? { ...source, imageDurationMs: 7_000 } : source));
    const [cue] = syncSubtitlesToTimeline(previous, next, ["MAIN"]).cues;
    expect(cue).toMatchObject({ id: "b-cue", startMs: 7_200, endMs: 8_200, sourceAssetId: "b", sourceInMs: 500 });
  });

  it("uses the selected 0.3 to 0.7 second transition when recalculating", () => {
    const previous = project(
      ["a", "b"],
      [
        {
          id: "b-cue",
          startMs: 5_200,
          endMs: 6_200,
          text: "照片 B",
          timelineScope: "MAIN",
          reviewStatus: "CONFIRMED",
          sourceAssetId: "b",
          sourceInMs: 500,
        },
      ],
    );
    const next = { ...structuredClone(previous), timelineTransitionSeconds: 0.7 as const };
    const [cue] = syncSubtitlesToTimeline(previous, next, ["MAIN"], 0.3, 0.7).cues;
    expect(cue).toMatchObject({ startMs: 4_800, endMs: 5_800 });
  });

  it("keeps Intro cues attached to their stable segment after reordering", () => {
    const first = { id: "intro-a", assetId: "a", fileName: "a.jpg", inMs: 0, outMs: 5_000, score: 80, reasons: ["A"] };
    const second = { id: "intro-b", assetId: "b", fileName: "b.jpg", inMs: 0, outMs: 5_000, score: 70, reasons: ["B"] };
    const previous = project(
      [],
      [
        {
          id: "intro-cue",
          startMs: 5_100,
          endMs: 6_100,
          text: "片頭 B",
          timelineScope: "INTRO",
          reviewStatus: "CONFIRMED",
          sourceAssetId: "b",
          sourceInMs: 400,
        },
      ],
      [first, second],
    );
    const next = { ...structuredClone(previous), introSegments: [second, first] };
    const [cue] = syncSubtitlesToTimeline(previous, next, ["INTRO"]).cues;
    expect(cue).toMatchObject({ id: "intro-cue", startMs: 400, endMs: 1_400, sourceAssetId: "b" });
  });

  it("shifts following Intro subtitles when an earlier segment display duration changes", () => {
    const first = { id: "intro-a", assetId: "a", fileName: "a.jpg", inMs: 0, outMs: 5_000, score: 80, reasons: ["A"] };
    const second = { id: "intro-b", assetId: "b", fileName: "b.jpg", inMs: 0, outMs: 5_000, score: 70, reasons: ["B"] };
    const previous = project(
      [],
      [
        {
          id: "intro-cue",
          startMs: 5_100,
          endMs: 6_100,
          text: "片頭 B",
          timelineScope: "INTRO",
          reviewStatus: "CONFIRMED",
          sourceAssetId: "b",
          sourceInMs: 400,
        },
      ],
      [first, second],
    );
    const next = { ...structuredClone(previous), introSegments: [{ ...first, outMs: 3_000 }, second] };
    const [cue] = syncSubtitlesToTimeline(previous, next, ["INTRO"]).cues;
    expect(cue).toMatchObject({ id: "intro-cue", startMs: 3_100, endMs: 4_100, sourceAssetId: "b", sourceInMs: 400 });
  });
  it("does not confirm an Intro cue whose original source timestamp was trimmed away", () => {
    const segment = { id: "intro-a", assetId: "a", fileName: "a.jpg", inMs: 0, outMs: 5_000, score: 80, reasons: [] };
    const previous = project(
      [],
      [
        {
          id: "cue",
          startMs: 500,
          endMs: 1_500,
          text: "原來的畫面",
          timelineScope: "INTRO",
          reviewStatus: "CONFIRMED",
          sourceAssetId: "a",
          sourceInMs: 500,
        },
      ],
      [segment],
    );
    const next = { ...structuredClone(previous), introSegments: [{ ...segment, inMs: 2_000 }] };
    const result = syncSubtitlesToTimeline(previous, next, ["INTRO"]);
    expect(result.fullyMapped.INTRO).toBe(false);
    expect(result.cues[0]).toMatchObject({ reviewStatus: "DRAFT", startMs: 500, sourceInMs: 500 });
  });

  it("never remaps a stale explicit source anchor onto unrelated footage", () => {
    const previous = project(
      ["a", "b"],
      [
        {
          id: "cue",
          startMs: 500,
          endMs: 1_000,
          text: "removed footage",
          timelineScope: "MAIN",
          reviewStatus: "CONFIRMED",
          sourceAssetId: "missing",
          sourceInMs: 500,
        },
      ],
    );
    const next = { ...structuredClone(previous), timelineOrder: ["b", "a"] };
    const result = syncSubtitlesToTimeline(previous, next, ["MAIN"]);
    expect(result.fullyMapped.MAIN).toBe(false);
    expect(result.cues[0]).toMatchObject({ reviewStatus: "DRAFT", sourceAssetId: "missing", startMs: 500 });
  });

  it("normalizes confirmed overlaps even if a draft separates two confirmed cues", () => {
    const previous = project(
      ["a", "b"],
      [
        {
          id: "first",
          startMs: 4_300,
          endMs: 4_900,
          text: "a",
          sourceAssetId: "a",
          sourceInMs: 4_300,
          reviewStatus: "CONFIRMED",
        },
        {
          id: "draft",
          startMs: 4_500,
          endMs: 4_600,
          text: "draft",
          sourceAssetId: "a",
          sourceInMs: 4_500,
          reviewStatus: "DRAFT",
        },
        {
          id: "last",
          startMs: 5_000,
          endMs: 5_500,
          text: "b",
          sourceAssetId: "b",
          sourceInMs: 300,
          reviewStatus: "CONFIRMED",
        },
      ],
    );
    const next = { ...structuredClone(previous), timelineTransitionSeconds: 0.7 as const };
    const result = syncSubtitlesToTimeline(previous, next, ["MAIN"], 0.3, 0.7);
    const first = result.cues.find((cue) => cue.id === "first")!;
    const last = result.cues.find((cue) => cue.id === "last")!;
    expect(first.endMs).toBe(last.startMs);
    expect(first.sourceOutMs).toBe(first.sourceInMs! + first.endMs - first.startMs);
  });
  it("deduplicates repeated requested scopes rather than writing duplicate cue IDs", () => {
    const old = project(["a"], [{ id: "once", startMs: 100, endMs: 200, text: "字幕" }]);
    const result = syncSubtitlesToTimeline(old, old, ["MAIN", "MAIN"]);
    expect(result.cues.map((cue) => cue.id)).toEqual(["once"]);
  });
});
