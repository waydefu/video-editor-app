import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SourceAsset } from "../src/shared/domain";
import { DEFAULT_AUDIO_PROTECTION_OPTIONS, DUNES_SHUTTER_EFFECT_SHA256 } from "../src/shared/domain";
import type { ConcatRenderService } from "../src/main/services/concat-render";
import { ProjectStore } from "../src/main/services/project-store";
import { SubtitlePreviewService } from "../src/main/services/subtitle-preview";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("subtitle Intro preview cache", () => {
  it("creates a 480P MP4 in App cache, reports progress, reuses a valid key, and never changes the source", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "subtitle-preview-"));
    roots.push(root);
    const sourcePath = path.join(root, "河內 MOV source.mov");
    await writeFile(sourcePath, "read-only-camera-bytes");
    const before = createHash("sha256")
      .update(await readFile(sourcePath))
      .digest("hex");
    const store = new ProjectStore(path.join(root, "app-data"));
    await store.initialize();
    const asset: SourceAsset = {
      id: "a".repeat(64),
      sourcePath,
      sourceIdentity: "b".repeat(64),
      fileName: path.basename(sourcePath),
      extension: ".mov",
      kind: "VIDEO",
      sizeBytes: 22,
      fileCreatedAt: new Date(0).toISOString(),
      fileModifiedAt: new Date(0).toISOString(),
      addedAt: new Date(0).toISOString(),
      addedOrder: 0,
      sourcePolicy: "READ_ONLY",
      previewPolicy: "DERIVED_CACHE_ONLY_NOT_MASTER",
      previewCacheKey: "c".repeat(64),
      metadataState: "READY",
      mediaInfo: { durationMs: 4_000, width: 1920, height: 1080, videoCodec: "hevc" },
    };
    await store.addAssets([asset]);
    await store.setIntroSegments([
      { id: "intro", assetId: asset.id, fileName: asset.fileName, inMs: 0, outMs: 3_000, score: 90, reasons: ["人物"] },
    ]);
    const render = vi.fn(async (request, outputPath: string, _signal, onProgress) => {
      expect(request).toMatchObject({ resolution: "480P", purpose: "INTRO" });
      onProgress({ phase: "RENDERING", percent: 50, outTimeMs: 1_500, expectedDurationMs: 3_000 });
      await writeFile(outputPath, "playable-mp4-proxy");
      return {
        jobId: "preview",
        outputPath,
        sizeBytes: 18,
        expectedDurationMs: 3_000,
        transitionSeconds: 0.3,
        resolution: "480P",
        purpose: "INTRO",
      };
    });
    const firstRoot = path.join(root, "temp-e", "cache", "subtitle-preview");
    const secondRoot = path.join(root, "temp-c", "cache", "subtitle-preview");
    let nextRoot = firstRoot;
    let audioProtection = DEFAULT_AUDIO_PROTECTION_OPTIONS;
    const service = new SubtitlePreviewService(
      path.join(root, "cache"),
      store,
      {
        render,
      } as unknown as ConcatRenderService,
      {
        readRoots: () => [firstRoot, secondRoot],
        chooseWriteRoot: async () => nextRoot,
      },
      () => audioProtection,
    );
    await service.initialize();
    const progress: number[] = [];
    const first = await service.ensureIntro480p(false, undefined, (item) => progress.push(item.percent));
    expect(first).toMatchObject({
      cacheStatus: "CREATED",
      durationMs: 3_000,
      bgmIncluded: false,
      sizeBytes: 18,
      url: expect.stringMatching(/^preview-media:\/\/subtitle\/[a-f0-9]{64}$/),
    });
    expect(progress).toContain(50);
    expect(first.outputPath).toContain(firstRoot);
    expect(await service.resolveExisting(first.cacheKey)).toMatch(/intro-subtitle-preview-480p\.mp4$/);
    nextRoot = secondRoot;
    const second = await service.ensureIntro480p();
    expect(second).toMatchObject({ cacheKey: first.cacheKey, cacheStatus: "HIT" });
    expect(render).toHaveBeenCalledTimes(1);
    const withBgm = await service.ensureIntro480p(true);
    expect(withBgm).toMatchObject({ cacheStatus: "CREATED", bgmIncluded: true });
    expect(withBgm.outputPath).toContain(secondRoot);
    expect(withBgm.cacheKey).not.toBe(first.cacheKey);
    expect(await service.resolveExisting(withBgm.cacheKey)).toMatch(/intro-bgm-subtitle-preview-480p\.mp4$/);
    expect(render).toHaveBeenLastCalledWith(
      expect.objectContaining({ includeBgm: true, audioProtection }),
      expect.any(String),
      undefined,
      expect.any(Function),
      { photoSound: undefined },
    );
    // The preview must sound like the export: another suppression setting is another preview.
    audioProtection = { ...DEFAULT_AUDIO_PROTECTION_OPTIONS, maxDuckingDb: 18 };
    const louderSuppression = await service.ensureIntro480p(true);
    expect(louderSuppression.cacheStatus).toBe("CREATED");
    expect(louderSuppression.cacheKey).not.toBe(withBgm.cacheKey);
    expect(render).toHaveBeenLastCalledWith(
      expect.objectContaining({ audioProtection }),
      expect.any(String),
      undefined,
      expect.any(Function),
      { photoSound: undefined },
    );
    expect(
      createHash("sha256")
        .update(await readFile(sourcePath))
        .digest("hex"),
    ).toBe(before);
    await rm(sourcePath);
    await expect(service.ensureIntro480p()).rejects.toThrow("片頭來源不存在：");
  });

  it("does not reuse a preview with a photo after its camera sound changed or appeared", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "subtitle-preview-"));
    roots.push(root);
    const store = new ProjectStore(path.join(root, "app-data"));
    await store.initialize();
    const add = async (id: string, kind: SourceAsset["kind"]) => {
      const sourcePath = path.join(root, kind === "IMAGE" ? "photo.jpg" : "clip.mp4");
      await writeFile(sourcePath, kind);
      await store.addAssets([
        {
          id: id.repeat(64),
          sourcePath,
          sourceIdentity: id.repeat(64),
          fileName: path.basename(sourcePath),
          extension: path.extname(sourcePath),
          kind,
          sizeBytes: 5,
          fileCreatedAt: new Date(0).toISOString(),
          fileModifiedAt: new Date(0).toISOString(),
          addedAt: new Date(0).toISOString(),
          addedOrder: 0,
          sourcePolicy: "READ_ONLY",
          previewPolicy: "DERIVED_CACHE_ONLY_NOT_MASTER",
          previewCacheKey: id.repeat(64),
          metadataState: "READY",
          mediaInfo: { durationMs: 4_000, width: 1920, height: 1080 },
        },
      ]);
    };
    await add("a", "IMAGE");
    await add("d", "VIDEO");
    const useInIntro = (id: string) =>
      store.setIntroSegments([
        { id, assetId: id.repeat(64), fileName: id, inMs: 0, outMs: 3_000, score: 90, reasons: [] },
      ]);
    const rendered: unknown[] = [];
    const render = async (
      _request: unknown,
      outputPath: string,
      _signal: unknown,
      _report: unknown,
      options: unknown,
    ) => {
      rendered.push(options);
      await writeFile(outputPath, "mp4");
      return { sizeBytes: 3, expectedDurationMs: 3_000 };
    };
    const keyWith = async (sha256?: string) => {
      const sound = { find: async () => (sha256 ? { path: "shutter", sha256 } : undefined) };
      const service = new SubtitlePreviewService(
        path.join(root, "cache"),
        store,
        { render } as unknown as ConcatRenderService,
        undefined,
        undefined,
        sound,
      );
      return (await service.ensureIntro480p()).cacheKey;
    };
    await useInIntro("a");
    const keys = [
      await keyWith(),
      await keyWith("ONE"),
      await keyWith("TWO"),
      await keyWith(DUNES_SHUTTER_EFFECT_SHA256),
    ];
    expect(new Set(keys).size).toBe(4);
    // The render gets the very file the key was made from, even when the choice changes meanwhile.
    expect(rendered.slice(0, 2)).toEqual([
      { photoSound: undefined },
      { photoSound: { path: "shutter", sha256: "ONE" } },
    ]);
    expect(await keyWith("ONE")).toBe(keys[1]);
    await store.setPhotoSoundDelay(500);
    expect(await keyWith("ONE")).not.toBe(keys[1]);
    await store.setPhotoSoundDelay(0);
    expect(await keyWith("ONE")).toBe(keys[1]);
    // Without a photo the sound does not matter.
    await useInIntro("d");
    expect(await keyWith()).toBe(await keyWith("ONE"));
  });
});
