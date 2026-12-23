import { describe, expect, it } from "vitest";
import {
  clipZoomSegments,
  imageDurationMs,
  mainRenderSelections,
  normalizeMainExclusionRanges,
  retainedRangesForAsset,
  syncBgmTimes,
  validateBgmTrack,
  validateImageDurationMs,
  validatePercent,
  validateSubtitleCues,
  validateZoomSegments,
} from "../src/shared/editing-rules";
import type { ProjectManifest, SourceAsset } from "../src/shared/domain";

const bgm = {
  id: "bgm",
  sourcePath: "C:\\Music\\track.mp3",
  fileName: "track.mp3",
  sizeBytes: 1,
  durationMs: 10_000,
  sourceInMs: 0,
  sourceOutMs: 5_000,
  timelineInMs: 0,
  timelineOutMs: 5_000,
  fadeInMs: 500,
  fadeOutMs: 500,
  volumePercent: 100,
  sourcePolicy: "READ_ONLY" as const,
  addedAt: "2026-01-01T00:00:00.000Z",
};

describe("editing validation rules", () => {
  it("accepts 0, 100, 200 and 300 percent but rejects values outside the fixed range", () => {
    expect([0, 100, 200, 300].map((value) => validatePercent(value))).toEqual([0, 100, 200, 300]);
    expect(() => validatePercent(-1)).toThrow();
    expect(() => validatePercent(300.1)).toThrow();
    expect(() => validatePercent(Number.NaN)).toThrow();
    expect(
      [0, 100, 200, 300].map((volumePercent) => validateBgmTrack({ ...bgm, volumePercent }).volumePercent),
    ).toEqual([0, 100, 200, 300]);
  });
  it("validates BGM source/timeline spans and fades", () => {
    expect(() => validateBgmTrack({ ...bgm, timelineOutMs: 4_000 })).toThrow(/長度必須|長度必須/);
    expect(() => validateBgmTrack({ ...bgm, fadeInMs: 3_000, fadeOutMs: 3_000 })).toThrow(/淡入/);
  });

  it("changes the linked music times together, so that the edited track can be saved", () => {
    const track = { ...bgm, sourceInMs: 1_000, sourceOutMs: 6_000, timelineInMs: 20_000, timelineOutMs: 25_000 };
    const edits = [
      [syncBgmTimes(track, "sourceInMs", 2_000), { sourceInMs: 2_000, timelineOutMs: 24_000 }],
      [syncBgmTimes(track, "sourceOutMs", 9_000), { sourceOutMs: 9_000, timelineOutMs: 28_000 }],
      [syncBgmTimes(track, "timelineInMs", 3_000), { timelineInMs: 3_000, timelineOutMs: 8_000 }],
      [syncBgmTimes(track, "timelineOutMs", 23_000), { timelineOutMs: 23_000, sourceOutMs: 4_000 }],
      // The song is 10 seconds long: 9 seconds are left after its IN point.
      [syncBgmTimes(track, "timelineOutMs", 60_000), { timelineOutMs: 29_000, sourceOutMs: 10_000 }],
    ] as const;
    for (const [patch, expected] of edits) {
      expect(patch).toEqual(expected);
      expect(() => validateBgmTrack({ ...track, ...patch })).not.toThrow();
    }
  });

  it("lets a half-typed music time pass without losing the other end", () => {
    const track = { ...bgm, timelineInMs: 20_000, timelineOutMs: 25_000 };
    const cleared = syncBgmTimes(track, "timelineOutMs", 2_000);
    expect(cleared).toEqual({ timelineOutMs: 2_000 });
    expect(syncBgmTimes({ ...track, ...cleared }, "timelineOutMs", 24_000)).toEqual({
      timelineOutMs: 24_000,
      sourceOutMs: 4_000,
    });
    const crossed = syncBgmTimes(track, "sourceInMs", 7_000);
    expect(crossed).toEqual({ sourceInMs: 7_000, timelineOutMs: 20_000 });
    expect(syncBgmTimes({ ...track, ...crossed }, "sourceOutMs", 9_000)).toMatchObject({ timelineOutMs: 22_000 });
  });
  it("sorts subtitle cues and rejects overlap or empty text", () => {
    const cues = validateSubtitleCues([
      { id: "b", startMs: 2000, endMs: 3000, text: "二" },
      { id: "a", startMs: 0, endMs: 1000, text: "一" },
    ]);
    expect(cues.map((cue) => cue.id)).toEqual(["a", "b"]);
    expect(() =>
      validateSubtitleCues([
        { id: "a", startMs: 0, endMs: 1000, text: "一" },
        { id: "b", startMs: 900, endMs: 2000, text: "二" },
      ]),
    ).toThrow(/不可重疊/);
    expect(
      validateSubtitleCues([
        { id: "a", startMs: 0, endMs: 1000, text: "既有", reviewStatus: "CONFIRMED" },
        { id: "b", startMs: 900, endMs: 2000, text: "待調整", reviewStatus: "DRAFT" },
      ]),
    ).toHaveLength(2);
    expect(() => validateSubtitleCues([{ id: "a", startMs: 0, endMs: 1000, text: " " }])).toThrow(/不可空白/);
  });
  it("rejects duplicate cue ids across scopes and invalid source anchors", () => {
    const cue = { id: "same", startMs: 0, endMs: 1000, text: "字幕" };
    expect(() => validateSubtitleCues([cue, { ...cue, timelineScope: "INTRO" }])).toThrow(/重複/);
    expect(() => validateSubtitleCues([{ ...cue, sourceInMs: Number.NaN }])).toThrow(/來源時間/);
    expect(() => validateSubtitleCues([{ ...cue, sourceInMs: 100, sourceOutMs: 50 }])).toThrow(/來源時間/);
  });
  it("accepts the 60-character line limit and safe per-cue positions", () => {
    expect(
      validateSubtitleCues([
        {
          id: "positioned",
          startMs: 0,
          endMs: 1_000,
          text: "字幕",
          lineWidthChars: 60,
          position: { xPercent: 25, yPercent: 75 },
        },
      ])[0],
    ).toMatchObject({ lineWidthChars: 60, position: { xPercent: 25, yPercent: 75 } });
    expect(() =>
      validateSubtitleCues([{ id: "wide", startMs: 0, endMs: 1_000, text: "字幕", lineWidthChars: 61 }]),
    ).toThrow(/6–60/);
    expect(() =>
      validateSubtitleCues([
        { id: "outside", startMs: 0, endMs: 1_000, text: "字幕", position: { xPercent: 96, yPercent: 75 } },
      ]),
    ).toThrow(/5–95/);
  });
  it("sorts and merges overlapping or adjacent Main exclusion ranges and subtracts them without placeholders", () => {
    const normalized = normalizeMainExclusionRanges(
      [
        { id: "b", startMs: 4_000, endMs: 5_000 },
        { id: "a", startMs: 1_000, endMs: 2_000 },
        { id: "adjacent", startMs: 2_000, endMs: 3_000 },
        { id: "overlap", startMs: 2_500, endMs: 4_500 },
      ],
      { inMs: 0, outMs: 6_000 },
    );
    expect(normalized).toEqual([{ id: "a", startMs: 1_000, endMs: 5_000 }]);
    const asset = { kind: "VIDEO", mediaInfo: { durationMs: 6_000 }, mainExclusionRanges: normalized } as SourceAsset;
    expect(retainedRangesForAsset(asset)).toEqual([
      { inMs: 0, outMs: 1_000 },
      { inMs: 5_000, outMs: 6_000 },
    ]);
    expect(() =>
      normalizeMainExclusionRanges([{ id: "bad", startMs: -1, endMs: 100 }], { inMs: 0, outMs: 6_000 }),
    ).toThrow(/目前 IN／OUT/);
  });
  it("uses five seconds for photos and accepts only the three-to-seven-second range", () => {
    const photo = { id: "photo", kind: "IMAGE", imageDurationMs: 5_000 } as SourceAsset;
    expect(imageDurationMs(photo)).toBe(5_000);
    expect(retainedRangesForAsset(photo)).toEqual([{ inMs: 0, outMs: 5_000 }]);
    expect([3_000, 5_000, 7_000].map(validateImageDurationMs)).toEqual([3_000, 5_000, 7_000]);
    expect(() => validateImageDurationMs(2_999)).toThrow(/3 秒到 7 秒/);
    expect(() => validateImageDurationMs(7_001)).toThrow(/3 秒到 7 秒/);
    expect(mainRenderSelections({ sources: [photo], timelineOrder: [photo.id] } as ProjectManifest)).toEqual([
      { assetId: photo.id, inMs: 0, outMs: 5_000 },
    ]);
  });
  it("validates non-overlapping local zoom ranges, centers, and clips them to a later IN/OUT", () => {
    const segments = validateZoomSegments(
      [
        { id: "plain", startMs: 1_000, endMs: 2_000, zoomPercent: 100, centerXPercent: 0, centerYPercent: 100 },
        { id: "detail", startMs: 3_000, endMs: 6_000, zoomPercent: 400, centerXPercent: 42.5, centerYPercent: 57.5 },
      ],
      { inMs: 0, outMs: 8_000 },
    );
    expect(segments.map((item) => item.zoomPercent)).toEqual([100, 400]);
    expect(() => validateZoomSegments([{ ...segments[0], zoomPercent: 99 }], { inMs: 0, outMs: 8_000 })).toThrow(
      /100% 到 400%/,
    );
    expect(() => validateZoomSegments([{ ...segments[0], centerXPercent: 101 }], { inMs: 0, outMs: 8_000 })).toThrow(
      /0% 到 100%/,
    );
    expect(() =>
      validateZoomSegments([segments[0], { ...segments[1], startMs: 1_900 }], { inMs: 0, outMs: 8_000 }),
    ).toThrow(/不可重疊/);
    expect(clipZoomSegments(segments, { inMs: 1_500, outMs: 5_000 })).toEqual({
      segments: [
        { ...segments[0], startMs: 1_500 },
        { ...segments[1], endMs: 5_000 },
      ],
      adjustedCount: 2,
    });
  });
});
