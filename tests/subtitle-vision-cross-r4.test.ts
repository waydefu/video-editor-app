import { expect, it, vi } from "vitest";
import {
  runSubtitleVisionDrafts,
  type SubtitleVisionCache,
  type SubtitleVisionDraft,
  type SubtitleVisionFrame,
  type SubtitleVisionProvider,
} from "../src/main/services/subtitle-vision-orchestrator";

const frame = (index: number): SubtitleVisionFrame => ({
  id: "frame-" + index,
  timestampMs: index * 2000,
  imageDataUrl: "data:image/jpeg;base64,AA==",
  fingerprint: "fingerprint-" + index,
  videoFingerprint: "video",
  videoDurationMs: 10000,
  contextRevision: "context",
  segmentType: "MAIN",
  context: { projectName: "test" },
});
const provider: SubtitleVisionProvider = {
  kind: "OPENAI",
  version: "fixture",
  analyzeBatch: vi.fn(async (frames: readonly SubtitleVisionFrame[]) => ({
    drafts: frames.map((item) => ({
      frameId: item.id,
      startMs: item.timestampMs,
      endMs: item.timestampMs + 1000,
      text: item.id,
      confidence: 1,
      provenance: ["VISIBLE"] as const as SubtitleVisionDraft["provenance"],
    })),
  })),
};
function cache(): SubtitleVisionCache {
  const entries = new Map<string, SubtitleVisionDraft[]>();
  return {
    get: async (key) => entries.get(key),
    set: async (key, value) => void entries.set(key, [...value]),
  };
}

it("retains input-frame order when a later frame is cached but earlier ones need analysis", async () => {
  const memory = cache();
  await runSubtitleVisionDrafts([frame(1)], provider, memory);
  const result = await runSubtitleVisionDrafts([frame(0), frame(1), frame(2)], provider, memory);
  expect(result.progress.cacheHits).toBe(1);
  expect(result.drafts.map((draft) => draft.frameId)).toEqual(["frame-0", "frame-1", "frame-2"]);
});

it.each([-1, NaN, 0.5, 3])(
  "rejects a malformed resume cursor (%s) despite a matching run signature",
  async (nextIndex) => {
    const frames = [frame(0), frame(1)];
    const prior = await runSubtitleVisionDrafts(frames, provider, cache());
    await expect(
      runSubtitleVisionDrafts(frames, provider, cache(), { resume: { ...prior, nextIndex } }),
    ).rejects.toThrow(/Resume/);
  },
);

it("rejects invalid persisted drafts and drafts not in the processed resume prefix", async () => {
  const frames = [frame(0), frame(1)];
  const prior = await runSubtitleVisionDrafts(frames, provider, cache());
  for (const resume of [
    { ...prior, drafts: [{ ...prior.drafts[0], startMs: -1 }] },
    { ...prior, drafts: [{ ...prior.drafts[0], frameId: "wrong" }] },
    { ...prior, nextIndex: 1, drafts: [prior.drafts[1]] },
  ])
    await expect(runSubtitleVisionDrafts(frames, provider, cache(), { resume })).rejects.toThrow();
});
