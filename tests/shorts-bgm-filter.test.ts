import { describe, expect, it } from "vitest";
import { buildInsertionAudioPostArguments } from "../src/main/services/insertion-audio-render";
import {
  DEFAULT_AUDIO_PROCESSING_OPTIONS,
  DEFAULT_AUDIO_PROTECTION_OPTIONS,
  type BgmTrack,
  type InsertionAudioPlan,
} from "../src/shared/domain";

const track: BgmTrack = {
  id: "song",
  sourcePath: "song.mp3",
  fileName: "song.mp3",
  sizeBytes: 1,
  durationMs: 2_000,
  sourceInMs: 0,
  sourceOutMs: 2_000,
  timelineInMs: 40_000,
  timelineOutMs: 50_000,
  fadeInMs: 0,
  fadeOutMs: 0,
  volumePercent: 35,
  sourcePolicy: "READ_ONLY",
  addedAt: "",
};

const plan: InsertionAudioPlan = {
  version: "insertion-audio-plan-v1",
  timelineDurationMs: 5_000,
  transitionMs: 300,
  items: [],
  sfxEvents: [],
  warnings: [],
  bgmRanges: [
    {
      id: "SHORTS:song",
      scope: "INTRO",
      bgmTrackId: "song",
      bgmTrackIndex: 1,
      bgmTrackName: "song.mp3",
      timelineStartMs: 0,
      timelineEndMs: 5_000,
      durationMs: 5_000,
      sourceInMs: 0,
      sourceSpanMs: 2_000,
      volumePercent: 40,
      memberVolumes: [{ offsetMs: 0, volumePercent: 40 }],
      fadeInMs: 180,
      fadeOutMs: 180,
      loopCrossfadeMs: 120,
      usesLoop: true,
      loopStrategy: "CROSSFADE",
      memberInstanceIds: [],
    },
  ],
};

describe("Shorts whole-track BGM filter graph", () => {
  it("starts at 0, loops, fades in/out at the chosen volume and ignores the page track's timeline position", () => {
    const post = buildInsertionAudioPostArguments({
      baseMasterPath: "base.mp4",
      outputPath: "out.mp4",
      durationMs: 5_000,
      baseHasAudio: true,
      plan,
      tracks: [track],
      audioProcessing: DEFAULT_AUDIO_PROCESSING_OPTIONS,
      audioProtection: DEFAULT_AUDIO_PROTECTION_OPTIONS,
      filterScriptPath: "f.txt",
    });
    expect(post.filterScript).toContain("adelay=0:all=1");
    expect(post.filterScript).not.toContain("adelay=40000");
    expect(post.filterScript).toContain("afade=t=in:st=0:d=0.18");
    expect(post.filterScript).toContain("afade=t=out:st=4.82:d=0.18");
    expect(post.filterScript).toContain("volume=0.4");
    expect(post.bgmInputCount).toBe(1);
  });
});
