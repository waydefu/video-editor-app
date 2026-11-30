import { describe, expect, it } from "vitest";
import type { ProjectManifest } from "../../src/shared/domain";
import { buildSubtitlePlaybackSegments } from "../../src/renderer/subtitle-playback";
import { buildTimelinePlan } from "../../src/shared/timeline-plan";

function projectWith(transition: 0.3 | 0.7): ProjectManifest {
  const sources = ["a", "b"].map((id) => ({
    id,
    kind: "VIDEO",
    fileName: `${id}.mp4`,
    sourcePath: `C:/${id}`,
    sizeBytes: 1,
    modifiedAt: "",
    addedAt: "",
    sourcePolicy: "READ_ONLY",
    mediaInfo: { durationMs: 10_000 },
  }));
  return {
    sources,
    timelineOrder: ["a", "b"],
    pendingAssetIds: [],
    excludedMainAssetIds: [],
    introSegments: [],
    mediaInsertions: [],
    timelineTransitionSeconds: transition,
  } as unknown as ProjectManifest;
}

describe("subtitle playback transition", () => {
  it("uses the project's committed transition, same as the canonical plan", () => {
    const project = projectWith(0.7);
    const segments = buildSubtitlePlaybackSegments(project, "MAIN");
    const plan = buildTimelinePlan(project, { transitionSeconds: project.timelineTransitionSeconds });
    expect(segments[1].projectStartMs).toBe(plan.clips[1].outputStartMs);
    expect(segments[1].projectStartMs).toBe(9_300);
  });
});
