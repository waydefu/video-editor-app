import { describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ProjectManifest, SourceAsset } from "../src/shared/domain";
import { AiPublishAssetsService, selectPublishVisualCandidates } from "../src/main/services/ai-publish-assets";

vi.mock("../src/main/services/thumbnail-render", () => ({ renderThumbnail: vi.fn(async () => undefined) }));

function source(id: string, fileName: string): SourceAsset {
  return {
    id: id.repeat(64),
    sourcePath: `C:\\Media\\${fileName}`,
    sourceIdentity: `${id}i`.repeat(64).slice(0, 64),
    fileName,
    extension: ".mp4",
    kind: "VIDEO",
    sizeBytes: 100,
    fileCreatedAt: "2026-09-01T00:00:00.000Z",
    fileModifiedAt: "2026-09-01T00:00:00.000Z",
    addedAt: "2026-09-01T00:00:00.000Z",
    addedOrder: 0,
    sourcePolicy: "READ_ONLY",
    previewPolicy: "DERIVED_CACHE_ONLY_NOT_MASTER",
    previewCacheKey: `${id}c`.repeat(64).slice(0, 64),
    metadataState: "READY",
    mediaInfo: { durationMs: 30_000, width: 1920, height: 1080 },
  };
}

function projectFixture() {
  const introA = source("a", "片頭人物.mp4");
  const introB = source("b", "片頭景觀.mp4");
  const main = source("c", "正片內容.mp4");
  const project: ProjectManifest = {
    schemaVersion: 16,
    id: "publish-selection",
    name: "AI 發布候選",
    sourcePolicy: "READ_ONLY",
    previewPolicy: "DERIVED_CACHE_ONLY_NOT_MASTER",
    previewerVersion: "preview-v5-orientation-planar-safe",
    sortMode: "MANUAL_ORDER",
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    sources: [introA, introB, main],
    timelineOrder: [main.id],
    timelineTransitionSeconds: 0.3,
    pendingAssetIds: [],
    excludedMainAssetIds: [],
    recentMainRemovals: [],
    introSegments: [
      {
        id: "intro-a",
        assetId: introA.id,
        fileName: introA.fileName,
        inMs: 2_000,
        outMs: 8_000,
        score: 90,
        reasons: ["人物"],
      },
      {
        id: "intro-b",
        assetId: introB.id,
        fileName: introB.fileName,
        inMs: 10_000,
        outMs: 16_000,
        score: 88,
        reasons: ["景觀"],
      },
    ],
    introTargetDurationMs: 12_000,
    introSegmentMaxDurationMs: 15_000,
    introExcludedSegmentIds: [],
    recentIntroRemovals: [],
    placementDecisions: [],
    mediaInsertions: [],
    colorSettings: { introPresetId: "NATURAL", applyToMain: false },
    mainStartCue: { enabled: true, durationMs: 650 },
    photoSoundEffect: {
      id: "DUNES_CAMERA_SHUTTER_CLICK_14671",
      displayName: "相機快門效果音（SFX）",
      sourceProject: "licensed",
      sourceUrl: "",
      licenseUrl: "",
      sha256: "0AC71ECABF302784F5FFB9483C2939C46B1784AA0D016A322CB6D1A0ECA07B93",
      volumePercent: 70,
    },
    aiStoryContext: {
      topic: "",
      locations: [],
      people: [],
      storySummary: "",
      audiencePromise: "",
      subtitleLanguage: "zh",
    },
    bgmTracks: [],
    sourceAudioVolumePercent: 100,
    subtitleCues: [],
    timelineRevision: 1,
    subtitleTimelineRevision: 1,
    audioMixPolicy: "ORIGINAL_PLUS_BGM_LIMITED_0_95",
  };
  return { project, introA, introB, main };
}
describe("AI publish visual candidate selection", () => {
  it("prioritizes the selected Intro time ranges before Main timeline frames", () => {
    const { project, introA, introB, main } = projectFixture();
    expect(selectPublishVisualCandidates(project)).toEqual([
      expect.objectContaining({ candidateId: "thumbnail-1", assetId: introA.id, sourceTimeMs: 5_000, origin: "INTRO" }),
      expect.objectContaining({
        candidateId: "thumbnail-2",
        assetId: introB.id,
        sourceTimeMs: 13_000,
        origin: "INTRO",
      }),
      expect.objectContaining({ candidateId: "thumbnail-3", assetId: main.id, sourceTimeMs: 15_000, origin: "MAIN" }),
    ]);
  });
  it.each(["persist failure", "cancel", "intro revision change"] as const)(
    "does not fallback or commit stale provider results: %s",
    async (failure) => {
      const root = await mkdtemp(path.join(os.tmpdir(), "ai-publish-service-"));
      try {
        const { project } = projectFixture();
        project.mainTimelineRevision = 1;
        project.introTimelineRevision = 1;
        const controller = new AbortController();
        const current = structuredClone(project);
        const context = { projectId: project.id, generation: 1 };
        const store = {
          getProject: () => structuredClone(current),
          getProjectContext: () => context,
          isCurrentProjectContext: () => true,
          getAsset: () => undefined,
          setAiPublishAssets: vi.fn(async (_assets: any, check: (p: ProjectManifest) => void) => {
            check(current);
            throw new Error("disk failure");
          }),
        };
        const codex = {
          generatePublishAssets: vi.fn(async () => {
            if (failure === "cancel") controller.abort();
            if (failure === "intro revision change") current.introTimelineRevision = 2;
            return {
              model: "fake-codex-for-test",
              draft: {
                titles: [],
                description: "",
                englishSummary: "",
                hashtags: [],
                thumbnails: [],
                chapters: [],
                warnings: [],
              },
            };
          }),
        };
        const openAi = {
          generatePublishAssets: vi.fn(async () => {
            throw new Error("must not call");
          }),
        };
        const settings = {
          getSnapshot: () => ({ accounts: [] }),
          getRuntimeGeminiReview: () => ({ enabled: false, model: "gemini-test" }),
        };
        const previews = { cacheRoot: root, ensure: vi.fn(async () => ({ url: "preview" })) };
        const service = new AiPublishAssetsService(
          store as never,
          {} as never,
          previews as never,
          {} as never,
          settings as never,
          openAi as never,
          codex as never,
        );
        const promise = service.generate(
          { topic: { topic: "test", locations: [], storySummary: "", audiencePromise: "", capturedAt: "" } },
          controller.signal,
        );
        if (failure === "persist failure") {
          await expect(promise).rejects.toThrow("disk failure");
          expect(store.setAiPublishAssets).toHaveBeenCalledOnce();
        } else {
          await expect(promise).rejects.toThrow();
          expect(store.setAiPublishAssets).not.toHaveBeenCalled();
        }
        expect(openAi.generatePublishAssets).not.toHaveBeenCalled();
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  );
});
