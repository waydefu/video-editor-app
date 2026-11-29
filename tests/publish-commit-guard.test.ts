import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { ProjectStore } from "../src/main/services/project-store";
import type { AiPublishAssets } from "../src/shared/domain";

it("validates the saved AI publication snapshot after earlier queued edits, before writing", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "publish-guard-"));
  try {
    const store = new ProjectStore(root);
    const project = await store.initialize();
    const captured = project.mainTimelineRevision ?? project.timelineRevision;
    const assets: AiPublishAssets = {
      schemaVersion: 1,
      topicSnapshot: { topic: "test", locations: [], storySummary: "test", audiencePromise: "", capturedAt: "" },
      titles: [{ id: "t", text: "test", reason: "test", charCount: 4 }],
      description: "test",
      englishSummary: "",
      hashtags: ["#test"],
      thumbnails: [],
      chapters: [],
      provider: "LOCAL_FALLBACK",
      analyzerVersion: "test",
      generatedAt: "",
      mainTimelineRevision: captured,
      stale: false,
      userEdited: false,
      warnings: [],
    };
    const earlier = store.setProjectColorSettings({ introPresetId: "WARM_GOLDEN", applyToMain: true });
    const queued = store.setAiPublishAssets(assets, (current) => {
      if ((current.mainTimelineRevision ?? current.timelineRevision) !== captured) throw new Error("stale generation");
    });
    await expect(queued).rejects.toThrow("stale generation");
    const current = await earlier;
    expect(store.getProject().aiPublishAssets).toBeUndefined();
    const revised = { ...assets, mainTimelineRevision: current.mainTimelineRevision ?? current.timelineRevision };
    await expect(store.setAiPublishAssets(revised, () => undefined)).resolves.toMatchObject({
      aiPublishAssets: revised,
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
