import { writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm, stat, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ConcatRenderService, sourceVersionPrecedesCheckpoint } from "../src/main/services/concat-render";
import { OutputHistoryStore, registerCompletedRender } from "../src/main/services/output-history";
import { fileVersion } from "../src/main/services/file-version";
import { MediaProbe } from "../src/main/services/media-probe";
import { runProcess } from "../src/main/services/process-runner";
import { ProjectStore } from "../src/main/services/project-store";
import { RenderCheckpointStore } from "../src/main/services/render-checkpoint";
import { SourceService } from "../src/main/services/source-service";
import { mainRenderSelections } from "../src/shared/editing-rules";
import { requiresFfmpeg7 } from "./helpers/platform";

// Real FFmpeg renders a short clip; the final commit is what is under test.
let root = "";
beforeAll(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "concat-no-clobber-"));
});
afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

async function setupRender(name: string) {
  const dir = path.join(root, name);
  const store = new ProjectStore(path.join(dir, "app-data"));
  await store.initialize();
  const sources = new SourceService(store, new MediaProbe());
  const active = path.join(dir, "first.mp4");
  await runProcess("ffmpeg", [
    "-hide_banner",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=red:s=320x180:r=30",
    "-t",
    "1",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-y",
    active,
  ]);
  await sources.importSelected([active]);
  await sources.ensureMetadata(store.getProject().sources[0].id);
  const clipSelections = mainRenderSelections(store.getProject());
  const request = {
    outputToken: "test",
    orderedAssetIds: clipSelections.map((clip) => clip.assetId),
    clipSelections,
    transitionSeconds: 0.3,
    resolution: "360P",
    includeWatermark: false,
  } as never;
  return { dir, store, sources, request };
}

describe("concat final commit is no-clobber (R2-07)", () => {
  it.runIf(requiresFfmpeg7)(
    "an output created by another writer during FINALIZING is kept, and the render reports failure",
    async () => {
      const { dir, store, sources, request } = await setupRender("external-writer");
      const output = path.join(dir, "new-output.mp4");
      let inserted = false;
      const render = new ConcatRenderService(store, sources).render(request, output, undefined, (progress) => {
        // Synchronous callback right before finalization: simulate another process creating the file.
        if (progress.phase === "FINALIZING" && !inserted) {
          inserted = true;
          writeFileSync(output, "other writer's file", { flag: "wx" });
        }
      });
      await expect(render).rejects.toThrow(/已存在/);
      expect(inserted).toBe(true);
      expect((await readFile(output)).toString()).toBe("other writer's file");
    },
    60_000,
  );

  it.runIf(requiresFfmpeg7)(
    "an explicitly confirmed overwrite of an ordinary old output still replaces it",
    async () => {
      const { dir, store, sources, request } = await setupRender("confirmed-overwrite");
      const output = path.join(dir, "old-output.mp4");
      await writeFile(output, "old render");
      const result = await new ConcatRenderService(store, sources).render(request, output, undefined, () => undefined, {
        allowOverwrite: true,
      });
      expect(result.sizeBytes).toBeGreaterThan(0);
      expect((await readFile(output)).toString()).not.toBe("old render");
    },
    60_000,
  );
});

describe("concat preflight and post-publication safety", () => {
  it("rejects a stale request if the project selection changes while refreshing metadata", async () => {
    const { dir, store, sources, request } = await setupRender("changed-selection");
    const original = sources.ensureMetadata.bind(sources);
    vi.spyOn(sources, "ensureMetadata").mockImplementation(async (...args) => {
      const asset = await original(...args);
      await store.removeMainAsset(asset.id);
      return asset;
    });
    const output = path.join(dir, "stale.mp4");
    await expect(
      new ConcatRenderService(store, sources).render(request, output, undefined, () => undefined),
    ).rejects.toThrow(/保留片段不一致/);
  }, 60_000);

  it.runIf(requiresFfmpeg7)(
    "does not report the published output as failed if checkpoint cleanup fails",
    async () => {
      const { dir, store, sources, request } = await setupRender("post-publish-cleanup");
      const checkpoints = new RenderCheckpointStore(store.getRenderStateRoot());
      const cleanup = vi.spyOn(checkpoints, "complete").mockRejectedValue(new Error("cleanup denied"));
      const output = path.join(dir, "published.mp4");
      const service = new ConcatRenderService(
        store,
        sources,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        checkpoints,
      );
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      try {
        const result = await service.render(request, output, undefined, () => undefined);
        expect(cleanup).toHaveBeenCalledTimes(1);
        expect(result.sizeBytes).toBeGreaterThan(0);
        expect((await readFile(output)).byteLength).toBe(result.sizeBytes);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining("影片已完成"), expect.any(Error));
      } finally {
        warn.mockRestore();
        cleanup.mockRestore();
      }
    },
    60_000,
  );
});

describe("concat output identity handoff", () => {
  it("rejects source continuity when ctime changed despite identical restored mtime and size", () => {
    const oldTime = Date.parse("2025-01-01T00:00:00Z");
    const version = { dev: 1, ino: 2, size: 100, mtimeMs: oldTime, ctimeMs: oldTime, birthtimeMs: oldTime };
    const checkpointTime = "2025-01-02T00:00:00Z";
    expect(sourceVersionPrecedesCheckpoint(version, checkpointTime)).toBe(true);
    expect(sourceVersionPrecedesCheckpoint({ ...version, ctimeMs: oldTime + 2 * 86400000 }, checkpointTime)).toBe(
      false,
    );
  });

  it.runIf(requiresFfmpeg7)(
    "refuses publication when a source changes during rendering",
    async () => {
      const { dir, store, sources, request } = await setupRender("changed-source");
      const output = path.join(dir, "existing.mp4");
      await writeFile(output, "original");
      let changed = false;
      const render = new ConcatRenderService(store, sources).render(
        request,
        output,
        undefined,
        (progress) => {
          if (progress.phase === "FINALIZING" && progress.percent === 99 && !changed) {
            changed = true;
            writeFileSync(store.getProject().sources[0].sourcePath, "replacement");
          }
        },
        { allowOverwrite: true },
      );
      await expect(render).rejects.toThrow(/來源素材已變更/);
      expect(changed).toBe(true);
      expect(await readFile(output, "utf8")).toBe("original");
    },
    60_000,
  );

  it.runIf(requiresFfmpeg7)(
    "does not publish or overwrite with a partial changed after successful media-probe validation",
    async () => {
      const { dir, store, sources, request } = await setupRender("changed-validated-partial");
      const output = path.join(dir, "existing.mp4");
      await writeFile(output, "existing render");
      const original = MediaProbe.prototype.probe;
      let changedPath: string | undefined;
      const probe = vi.spyOn(MediaProbe.prototype, "probe").mockImplementation(async function (
        this: MediaProbe,
        input,
      ) {
        const result = await original.call(this, input);
        if (input.endsWith(".final-audio.partial.mp4") && !changedPath) {
          changedPath = input;
          await writeFile(input, "invalid replacement");
        }
        return result;
      });
      try {
        await expect(
          new ConcatRenderService(store, sources).render(request, output, undefined, () => undefined, {
            allowOverwrite: true,
          }),
        ).rejects.toThrow(/變更/);
        expect(changedPath).toBeDefined();
        expect(await readFile(changedPath!, "utf8")).toBe("invalid replacement");
        expect(await readFile(output, "utf8")).toBe("existing render");
      } finally {
        probe.mockRestore();
      }
    },
    60_000,
  );

  it.runIf(requiresFfmpeg7)(
    "passes the exact committed file identity and does not trust a later same-size replacement in history",
    async () => {
      const { dir, store, sources, request } = await setupRender("output-identity");
      const output = path.join(dir, "published.mp4");
      const result = await new ConcatRenderService(store, sources).render(request, output, undefined, () => undefined);
      expect(result.outputFileVersion).toEqual(fileVersion(await stat(output)));
      const replacement = path.join(dir, "other.mp4");
      const differentBytes = Buffer.alloc(result.sizeBytes, 1);
      await writeFile(replacement, differentBytes);
      await rename(replacement, output);
      const history = new OutputHistoryStore(path.join(dir, "app-data"));
      await history.initialize();
      const registered = await registerCompletedRender(history, result);
      expect(registered.historyWarning).toContain("成品檔案身分");
      expect((await history.snapshot()).outputs[0].identityState).toBe("UNVERIFIED");
      await expect(history.getForUpload(result.jobId)).rejects.toThrow(/尚未確認/);
      expect(await readFile(output)).toEqual(differentBytes);
    },
    60_000,
  );
});
