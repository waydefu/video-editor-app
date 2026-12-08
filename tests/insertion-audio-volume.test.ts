import { describe, expect, it } from "vitest";
import type { InsertionAudioPlan } from "../src/shared/domain";
import { rangeVolumeFilter } from "../src/main/services/insertion-audio-render";

type Range = InsertionAudioPlan["bgmRanges"][number];
const range = (memberVolumes?: Range["memberVolumes"]): Range => ({ volumePercent: 28, memberVolumes }) as Range;

describe("insertion BGM range volume", () => {
  it("uses a constant gain when every member shares one volume", () => {
    expect(rangeVolumeFilter(range())).toBe("volume=0.28");
    expect(
      rangeVolumeFilter(
        range([
          { offsetMs: 0, volumePercent: 28 },
          { offsetMs: 3_000, volumePercent: 28 },
        ]),
      ),
    ).toBe("volume=0.28");
  });

  it("ramps to each member's own volume where that member starts", () => {
    expect(
      rangeVolumeFilter(
        range([
          { offsetMs: 0, volumePercent: 28 },
          { offsetMs: 3_000, volumePercent: 28 },
          { offsetMs: 7_000, volumePercent: 60 },
          { offsetMs: 13_000, volumePercent: 10 },
        ]),
      ),
    ).toBe("volume='0.28+0.32*clip((t-7)/0.05,0,1)+-0.5*clip((t-13)/0.05,0,1)':eval=frame");
  });
});
