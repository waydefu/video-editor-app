import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { ConcatRenderRequest } from "../src/shared/domain";
import { RenderCommandState } from "../src/main/services/render-command-state";
import { RenderCheckpointStore } from "../src/main/services/render-checkpoint";

const request: ConcatRenderRequest = {
  outputToken: "token",
  orderedAssetIds: ["a".repeat(64)],
  transitionSeconds: 0.3,
  resolution: "1080P",
  audioProcessing: {
    mode: "ORIGINAL_STEREO",
    preset: "NATURAL",
    codec: "AAC",
    bitrateKbps: 384,
    sampleRate: 48_000,
    surroundStrengthPercent: 65,
    lfeStrengthPercent: 45,
    lfeCutoffHz: 100,
    loudnessTargetLufs: -16,
    truePeakCeilingDb: -1.5,
  },
};

describe("RenderCommandState", () => {
  it("starts only a PC-prepared render and never exposes its output path in the remote snapshot", async () => {
    const state = new RenderCommandState("Project");
    const start = vi.fn(async () => ({
      jobId: "job",
      outputPath: "C:\\secret.mp4",
      sizeBytes: 1,
      expectedDurationMs: 1,
      transitionSeconds: 0.3 as const,
      resolution: "1080P" as const,
      purpose: "CONCAT" as const,
    }));
    state.setHandlers({ startPrepared: start, resumeCheckpoint: start, cancel: async () => undefined });
    await expect(state.startPrepared()).rejects.toThrow("尚未準備");
    state.prepare(request, "C:\\private\\output.mp4");
    expect(JSON.stringify(state.snapshot())).not.toContain("private");
    await state.startPrepared();
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
  });

  it("cooperatively pauses only at a safe boundary and resumes without aborting", async () => {
    const state = new RenderCommandState("Project");
    state.markStarting(request);
    state.requestPause();
    expect(state.snapshot().state).toBe("PAUSING");
    let passed = false;
    const waiting = state.waitAtSafeBoundary(undefined, "boundary").then(() => {
      passed = true;
    });
    await vi.waitFor(() => expect(state.snapshot().state).toBe("PAUSED"));
    expect(passed).toBe(false);
    state.resumeFromPause();
    await waiting;
    expect(passed).toBe(true);
    expect(state.snapshot().state).toBe("RUNNING");
  });

  it("keeps the completed safe-boundary segment resumable while paused", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "paused-checkpoint-"));
    try {
      const store = new RenderCheckpointStore(path.join(root, "state"));
      const outputPath = path.join(root, "output.mp4");
      const projectId = "aaaaaaaa-0001";
      const checkpoint = await store.create(
        projectId,
        "2026-09-14T00:00:00.000Z",
        "signature",
        "NORMAL",
        outputPath,
        request,
      );
      const segmentPath = path.join(checkpoint.workRoot, "segment-001.mp4");
      await writeFile(segmentPath, "completed segment");
      checkpoint.segments.push({
        id: "segment-001",
        level: 0,
        index: 0,
        status: "PENDING",
        outputPath: segmentPath,
        durationMs: 1_000,
        renderProfile: "NORMAL",
      });
      await store.completeSegment(checkpoint, checkpoint.segments[0]);

      const state = new RenderCommandState("Project");
      state.markStarting(request);
      state.requestPause();
      const waiting = state.waitAtSafeBoundary(undefined, "segment-001 已完成並寫入 checkpoint");
      await vi.waitFor(() => expect(state.snapshot().state).toBe("PAUSED"));

      const restored = await new RenderCheckpointStore(path.join(root, "state")).load(projectId);
      expect(restored?.segments).toEqual([
        expect.objectContaining({ id: "segment-001", status: "COMPLETED", sizeBytes: 17 }),
      ]);
      expect(await store.offer(projectId)).toMatchObject({ completedSegmentCount: 1, totalSegmentCount: 0 });
      state.resumeFromPause();
      await waiting;
      expect(state.snapshot().state).toBe("RUNNING");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects an already-aborted pause boundary without hanging", async () => {
    const state = new RenderCommandState("Project");
    state.markStarting(request);
    state.requestPause();
    const controller = new AbortController();
    controller.abort();
    await expect(state.waitAtSafeBoundary(controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("registers a safe-boundary waiter before notifying synchronous subscribers", async () => {
    const state = new RenderCommandState("Project");
    state.markStarting(request);
    state.requestPause();
    const unsubscribe = state.subscribe((snapshot) => {
      if (snapshot.state === "PAUSED") state.resumeFromPause();
    });
    try {
      await state.waitAtSafeBoundary();
      expect(state.snapshot().state).toBe("RUNNING");
    } finally {
      unsubscribe();
    }
  });

  it("can withdraw a pending pause before reaching a safe boundary", async () => {
    const state = new RenderCommandState("Project");
    const resume = vi.fn();
    state.setHandlers({ startPrepared: vi.fn(), resumeCheckpoint: resume, cancel: vi.fn() });
    state.markStarting(request);
    state.requestPause();
    await state.resumeCheckpoint();
    expect(state.snapshot().state).toBe("RUNNING");
    await expect(state.waitAtSafeBoundary()).resolves.toBeUndefined();
    expect(resume).not.toHaveBeenCalled();
  });

  it("R2-03: consumes the prepared request as preflight begins so the snapshot no longer offers Start", async () => {
    const state = new RenderCommandState("Project");
    let finish!: () => void;
    const start = vi.fn(
      () =>
        new Promise<never>((_resolve, reject) => {
          finish = () => reject(new Error("preflight stopped by test"));
        }),
    );
    state.setHandlers({ startPrepared: start, resumeCheckpoint: vi.fn(), cancel: vi.fn() });
    state.prepare(request, "C:\\private\\output.mp4");
    await state.startPrepared();

    expect(state.snapshot()).toMatchObject({ state: "PREFLIGHT", prepared: false });
    expect(state.getPrepared()).toBeUndefined();
    await expect(state.startPrepared()).rejects.toThrow("預檢");
    expect(start).toHaveBeenCalledTimes(1);
    expect(() => state.prepare(request, "C:\\private\\output.mp4")).toThrow("已有轉檔工作正在進行");
    finish();
  });

  it("R2-03: a failed preflight settles to FAILED and allows the PC to prepare again", async () => {
    const state = new RenderCommandState("Project");
    const start = vi.fn(async () => {
      throw new Error("磁碟空間不足");
    });
    state.setHandlers({ startPrepared: start, resumeCheckpoint: vi.fn(), cancel: vi.fn() });
    state.prepare(request, "C:\\private\\output.mp4");
    await state.startPrepared();
    await vi.waitFor(() => expect(state.snapshot().state).toBe("FAILED"));

    expect(state.snapshot()).toMatchObject({ prepared: false, latestError: "磁碟空間不足" });
    await vi.waitFor(() => expect(() => state.prepare(request, "C:\\private\\output.mp4")).not.toThrow());
    expect(state.snapshot()).toMatchObject({ state: "PREPARED", prepared: true });
  });

  it("R2-03: a preflight that settles without starting returns to IDLE rather than advertising PREPARED", async () => {
    const state = new RenderCommandState("Project");
    state.setHandlers({ startPrepared: async () => ({}) as never, resumeCheckpoint: vi.fn(), cancel: vi.fn() });
    state.prepare(request, "C:\\private\\output.mp4");
    await state.startPrepared();
    await vi.waitFor(() => expect(state.snapshot().state).toBe("IDLE"));

    expect(state.snapshot()).toMatchObject({ prepared: false });
    expect(state.getPrepared()).toBeUndefined();
  });
});

describe("remote launch preflight and private errors", () => {
  it("marks a checkpoint resume as PREFLIGHT until the checkpoint is read", async () => {
    const state = new RenderCommandState("Project");
    state.markFailed(new Error("previous render failed"));
    let resolveResume!: (value: never) => void;
    const resumeCheckpoint = vi.fn(() => new Promise<never>((resolve) => (resolveResume = resolve)));
    state.setHandlers({ startPrepared: vi.fn(), resumeCheckpoint, cancel: vi.fn() });
    await state.resumeCheckpoint();
    try {
      expect(state.snapshot()).toMatchObject({ state: "PREFLIGHT", prepared: false });
      await expect(state.resumeCheckpoint()).rejects.toThrow("預檢");
      expect(resumeCheckpoint).toHaveBeenCalledOnce();
    } finally {
      resolveResume({} as never);
    }
    await vi.waitFor(() => expect(state.snapshot().state).toBe("IDLE"));
  });

  it("recovers when a handler throws before returning a promise", async () => {
    const state = new RenderCommandState("Project");
    const startPrepared = vi.fn(() => {
      throw new Error("sync preflight fault");
    });
    state.setHandlers({ startPrepared, resumeCheckpoint: vi.fn(), cancel: vi.fn() });
    state.prepare(request, "out.mp4");
    await state.startPrepared();
    await vi.waitFor(() => expect(state.snapshot().state).toBe("FAILED"));
    await vi.waitFor(() => expect(() => state.prepare(request, "retry.mp4")).not.toThrow());
  });

  it("hides UNC and forward-slash Windows paths in errors sent over LAN", () => {
    const state = new RenderCommandState("Project");
    state.markFailed(new Error('failed "\\\\nas\\private\\secret.mp4" and "D:/secret/source.mp4"'));
    const error = state.snapshot().latestError;
    expect(error).not.toContain("nas");
    expect(error).not.toContain("secret");
    expect(error).toContain("[本機路徑已隱藏]");
  });
});
