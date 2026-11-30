import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";

const fakeChildren = vi.hoisted(() => [] as unknown[]);
const capture = vi.hoisted(() => ({
  mode: "hang" as "hang" | "late",
  signals: [] as AbortSignal[],
  release: undefined as undefined | (() => void),
}));

vi.mock("node:child_process", async () => {
  const actual = await vi.importActual<typeof import("node:child_process")>("node:child_process");
  return {
    ...actual,
    spawn: () => {
      const child = Object.assign(new EventEmitter(), {
        pid: 4242,
        stdin: Object.assign(new EventEmitter(), { write: () => true, end: () => undefined }),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        kill: () => true,
      });
      fakeChildren.push(child);
      return child;
    },
  };
});

vi.mock("../src/main/services/system-resource", async () => {
  const actual = await vi.importActual<typeof import("../src/main/services/system-resource")>(
    "../src/main/services/system-resource",
  );
  return {
    ...actual,
    // Mimics a PowerShell probe that only ends when its signal aborts (or when released late).
    captureSystemResources: (_output: string, options: { signal?: AbortSignal }) =>
      new Promise((resolve) => {
        if (options.signal) capture.signals.push(options.signal);
        if (capture.mode === "late") capture.release = () => resolve({ capturedAt: "late" });
        else options.signal?.addEventListener("abort", () => resolve({ capturedAt: "aborted" }));
      }),
  };
});

import { runFfmpegWithProgress } from "../src/main/services/concat-render";

describe("runFfmpegWithProgress resource sampling", () => {
  it("does not wait for an in-flight resource sample when the child closes, and aborts it", async () => {
    capture.mode = "hang";
    capture.signals.length = 0;
    const onResourceSnapshot = vi.fn();
    const run = runFfmpegWithProgress("ffmpeg", [], 1000, undefined, () => undefined, {
      outputPath: "C:/out.mp4",
      onResourceSnapshot,
    });
    const child = fakeChildren.at(-1) as EventEmitter;
    expect(capture.signals).toHaveLength(1);
    child.emit("exit", 0);
    expect(capture.signals[0].aborted).toBe(true);
    child.emit("close", 0);
    await expect(run).resolves.toMatchObject({ cancelled: false });
    await new Promise((resolve) => setImmediate(resolve));
    expect(onResourceSnapshot).not.toHaveBeenCalled();
  });

  it("a sample that finishes after exit is a no-op, so no stale checkpoint callback runs", async () => {
    capture.mode = "late";
    capture.signals.length = 0;
    const onResourceSnapshot = vi.fn();
    const run = runFfmpegWithProgress("ffmpeg", [], 1000, undefined, () => undefined, {
      outputPath: "C:/out.mp4",
      onResourceSnapshot,
    });
    const child = fakeChildren.at(-1) as EventEmitter;
    child.emit("exit", 0);
    child.emit("close", 0);
    await expect(run).resolves.toMatchObject({ cancelled: false });
    capture.release?.();
    await new Promise((resolve) => setImmediate(resolve));
    expect(onResourceSnapshot).not.toHaveBeenCalled();
  });

  it("still awaits a telemetry callback that already started before the child closed", async () => {
    capture.mode = "late";
    let finishCallback!: () => void;
    const onResourceSnapshot = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishCallback = resolve;
        }),
    );
    const run = runFfmpegWithProgress("ffmpeg", [], 1000, undefined, () => undefined, {
      outputPath: "C:/out.mp4",
      onResourceSnapshot,
    });
    const child = fakeChildren.at(-1) as EventEmitter;
    capture.release?.();
    await new Promise((resolve) => setImmediate(resolve));
    expect(onResourceSnapshot).toHaveBeenCalledTimes(1);
    child.emit("exit", 0);
    child.emit("close", 0);
    let settled = false;
    void run.then(() => (settled = true));
    await new Promise((resolve) => setImmediate(resolve));
    expect(settled).toBe(false);
    finishCallback();
    await expect(run).resolves.toMatchObject({ cancelled: false });
  });
});
