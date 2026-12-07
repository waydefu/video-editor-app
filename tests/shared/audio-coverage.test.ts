import { describe, expect, it } from "vitest";
import { uncoveredIntervals } from "../../src/shared/audio-coverage";

describe("uncoveredIntervals", () => {
  const span = { startMs: 1_000, endMs: 6_000 };

  it("returns the whole span when nothing covers it", () => {
    expect(uncoveredIntervals(span, [], 1_000)).toEqual([span]);
    expect(uncoveredIntervals(span, [{ startMs: 0, endMs: 1_000 }], 1_000)).toEqual([span]);
  });

  it("returns nothing when the span is fully covered", () => {
    expect(uncoveredIntervals(span, [{ startMs: 0, endMs: 9_000 }], 1_000)).toEqual([]);
  });

  it("keeps only gaps that are long enough, across overlapping and unsorted coverage", () => {
    expect(
      uncoveredIntervals(
        span,
        [
          { startMs: 4_500, endMs: 5_500 },
          { startMs: 1_200, endMs: 2_000 },
          { startMs: 1_800, endMs: 3_000 },
        ],
        1_000,
      ),
    ).toEqual([{ startMs: 3_000, endMs: 4_500 }]);
  });

  it("drops a sub-minimum tail left after page BGM ends", () => {
    expect(uncoveredIntervals({ startMs: 300, endMs: 1_800 }, [{ startMs: 0, endMs: 1_500 }], 1_000)).toEqual([]);
  });
});
