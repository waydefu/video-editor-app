import { describe, expect, it, vi } from "vitest";
import type { SourceAsset } from "../src/shared/domain";
import { ClipSilenceDetector } from "../src/main/services/silence-detection";

const video = (): SourceAsset =>
  ({
    id: "a".repeat(64),
    sourcePath: "C:\\來源\\片段.mp4",
    fileName: "片段.mp4",
    kind: "VIDEO",
    previewCacheKey: "c".repeat(64),
    mediaInfo: { durationMs: 10_000, videoCodec: "h264", audioCodec: "aac" },
  }) as unknown as SourceAsset;

const deferred = () => {
  let resolve!: (value: { stdout: string; stderr: string }) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<{ stdout: string; stderr: string }>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe("silence detector sharing and cache", () => {
  it("one caller's cancel does not reject another caller sharing the measurement", async () => {
    const gate = deferred();
    const runner = vi.fn((_exe: string, _args: string[], _signal?: AbortSignal) => gate.promise);
    const detector = new ClipSilenceDetector("ffmpeg", runner as never);
    const first = new AbortController();
    const a = detector.isSilent(video(), 0, 2_000, first.signal);
    const b = detector.isSilent(video(), 0, 2_000);
    first.abort();
    await expect(a).rejects.toMatchObject({ name: "AbortError" });
    expect(runner.mock.calls[0][2]?.aborted).toBe(false);
    gate.resolve({ stdout: "", stderr: "max_volume: -70.0 dB" });
    await expect(b).resolves.toBe(true);
    expect(runner).toHaveBeenCalledTimes(1);
  });

  it("aborts the shared FFmpeg run only when every waiter aborted, and does not cache the abort", async () => {
    const gate = deferred();
    const runner = vi
      .fn()
      .mockImplementationOnce((_e: string, _a: string[], signal: AbortSignal) => {
        signal.addEventListener("abort", () => gate.reject(new DOMException("x", "AbortError")));
        return gate.promise;
      })
      .mockResolvedValueOnce({ stdout: "", stderr: "max_volume: -10.0 dB" });
    const detector = new ClipSilenceDetector("ffmpeg", runner as never);
    const one = new AbortController();
    const two = new AbortController();
    const a = detector.isSilent(video(), 0, 2_000, one.signal);
    const b = detector.isSilent(video(), 0, 2_000, two.signal);
    one.abort();
    await expect(a).rejects.toMatchObject({ name: "AbortError" });
    expect(runner.mock.calls[0][2].aborted).toBe(false);
    two.abort();
    await expect(b).rejects.toMatchObject({ name: "AbortError" });
    expect(runner.mock.calls[0][2].aborted).toBe(true);
    // A fresh request measures again instead of replaying the aborted promise.
    await expect(detector.isSilent(video(), 0, 2_000)).resolves.toBe(false);
    expect(runner).toHaveBeenCalledTimes(2);
  });

  it("bounds the result cache (LRU, 500 entries) and passes a deadline to the runner", async () => {
    const runner = vi.fn(async () => ({ stdout: "", stderr: "max_volume: -70.0 dB" }));
    const detector = new ClipSilenceDetector("ffmpeg", runner as never);
    for (let index = 0; index < 501; index += 1) await detector.isSilent(video(), index * 1_000, 1_000);
    expect(runner).toHaveBeenCalledTimes(501);
    expect((runner.mock.calls[0] as unknown[])[3]).toMatchObject({ timeoutMs: 120_000 });
    await detector.isSilent(video(), 500_000, 1_000); // newest: still cached
    expect(runner).toHaveBeenCalledTimes(501);
    await detector.isSilent(video(), 0, 1_000); // oldest: evicted
    expect(runner).toHaveBeenCalledTimes(502);
  });
});
