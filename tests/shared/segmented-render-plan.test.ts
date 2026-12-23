import { describe, expect, it } from "vitest";
import {
  clipStartFrames,
  OUTPUT_FRAME_SECONDS,
  planRenderSegments,
  SEGMENT_PREROLL_FRAMES,
} from "../../src/shared/segmented-render-plan";

const T = OUTPUT_FRAME_SECONDS;

describe("segmented render plan", () => {
  it("starts each clip on the first frame that reaches its xfade offset", () => {
    // offsets 2.5 s and 5.0 s: 2.5 / T = 74.925 -> 75, 5.0 / T = 149.85 -> 150
    expect(clipStartFrames([3_000, 3_000, 3_000], 0.5)).toEqual([0, 75, 150]);
  });

  it("cuts inside clip bodies into contiguous segments", () => {
    const durations = [3_000, 4_200, 2_900, 5_100, 3_300, 4_000, 3_700, 2_800, 4_400];
    const clips = durations.map((durationMs, index) => ({ durationMs, cuttable: index !== 3 }));
    const plan = planRenderSegments(clips, 0.5, { maxClipsPerSegment: 3, targetSegmentFrames: 10_000 });
    const transitionFrames = Math.ceil(0.5 / T) + 1;
    expect(plan.segments[0]).toMatchObject({ startFrame: 0, firstClip: 0, seekFrames: 0, prerollFrames: 0 });
    expect(plan.segments.at(-1)!.endFrame).toBe(plan.totalFrames);
    expect(plan.segments.at(-1)!.lastClip).toBe(clips.length - 1);
    plan.segments.slice(1).forEach((segment, index) => {
      const previous = plan.segments[index];
      const clip = segment.firstClip;
      expect(previous.endFrame).toBe(segment.startFrame);
      expect(previous.lastClip).toBe(clip);
      expect(clips[clip].cuttable).toBe(true);
      // never inside a transition
      expect(segment.startFrame).toBeGreaterThanOrEqual(plan.clipStartFrames[clip] + transitionFrames);
      expect(segment.startFrame).toBeLessThan(plan.clipStartFrames[clip + 1]);
      // decode starts preroll frames before the cut, on a whole-microsecond (3-frame) boundary
      expect(segment.seekFrames + segment.prerollFrames).toBe(segment.startFrame - plan.clipStartFrames[clip]);
      expect(segment.prerollFrames).toBeLessThanOrEqual(SEGMENT_PREROLL_FRAMES);
      expect((segment.startFrame - segment.prerollFrames) % 3).toBe(0);
      expect(segment.firstClipLagSeconds).toBeGreaterThanOrEqual(0);
      expect(segment.firstClipLagSeconds).toBeLessThan(T);
    });
    // clip 3 cannot hold a cut, so the segment that reaches it grows by one clip
    expect(plan.segments.map((segment) => [segment.firstClip, segment.lastClip])).toEqual([
      [0, 2],
      [2, 4],
      [4, 6],
      [6, 8],
    ]);
  });

  it("ends a segment at an earlier clip instead of exceeding the clip limit", () => {
    const clips = [true, true, false, false, true, true, true].map((cuttable) => ({ durationMs: 4_000, cuttable }));
    const { segments } = planRenderSegments(clips, 0.5, { maxClipsPerSegment: 3, targetSegmentFrames: 100_000 });
    // Clips 2 and 3 hold no cut: the first segment stops at clip 1, the next one can only reach clip 4.
    expect(segments.map((segment) => [segment.firstClip, segment.lastClip])).toEqual([
      [0, 1],
      [1, 4],
      [4, 6],
    ]);
  });

  it("keeps one segment when nothing can be cut", () => {
    const clips = [3_000, 3_000, 3_000].map((durationMs) => ({ durationMs, cuttable: false }));
    expect(planRenderSegments(clips, 0.5, { maxClipsPerSegment: 2, targetSegmentFrames: 1 }).segments).toEqual([
      {
        startFrame: 0,
        // 8.0 s timeline: 8 / T = 239.76 -> the 239 frames that end inside it
        endFrame: 239,
        firstClip: 0,
        lastClip: 2,
        seekFrames: 0,
        prerollFrames: 0,
        firstClipLagSeconds: 0,
      },
    ]);
  });
});
