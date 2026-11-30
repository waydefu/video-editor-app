// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useMountedRef } from "../../src/renderer/components/concat-render/use-mounted-ref";
import { useOutputTarget } from "../../src/renderer/components/concat-render/use-output-target";
import {
  useRenderEstimate,
  type RenderEstimateInputs,
} from "../../src/renderer/components/concat-render/use-render-estimate";
import { useRenderProgress } from "../../src/renderer/components/concat-render/use-render-progress";

function install(api: Record<string, unknown>) {
  Object.defineProperty(window, "sourceApp", { configurable: true, value: api });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("useMountedRef", () => {
  it("is true while mounted (also after StrictMode's simulated unmount) and false after unmount", () => {
    const view = renderHook(() => useMountedRef(), { wrapper: StrictMode });
    expect(view.result.current.current).toBe(true);
    view.unmount();
    expect(view.result.current.current).toBe(false);
  });
});

describe("useOutputTarget", () => {
  const setError = vi.fn();

  it("keeps a user-chosen output when an older automatic request resolves later", async () => {
    let resolveAuto: ((value: unknown) => void) | undefined;
    install({
      prepareConcatOutput: vi.fn(() => new Promise((resolve) => (resolveAuto = resolve))),
      chooseConcatOutput: vi.fn(async () => ({ token: "user", displayPath: "D:/x.mp4", automatic: false })),
    });
    const view = renderHook(() => useOutputTarget({ purpose: "CONCAT", setError }));
    void act(() => void view.result.current.prepareAutomaticOutput());
    await act(async () => {
      await view.result.current.chooseOutput();
    });
    expect(view.result.current.output?.token).toBe("user");
    await act(async () => {
      resolveAuto?.({ token: "auto", displayPath: "C:/a.mp4", automatic: true });
    });
    expect(view.result.current.output?.token).toBe("user");
  });

  it("keeps the existing error when a re-prepare fails with preserveExistingError", async () => {
    install({ prepareConcatOutput: vi.fn(async () => Promise.reject(new Error("boom"))) });
    const view = renderHook(() => useOutputTarget({ purpose: "INTRO", setError }));
    await act(async () => {
      await view.result.current.prepareAutomaticOutput(true);
    });
    expect(setError).not.toHaveBeenCalled();
    await act(async () => {
      await view.result.current.prepareAutomaticOutput();
    });
    expect(setError).toHaveBeenCalledWith("boom");
  });
});

describe("useRenderProgress", () => {
  it("stores snapshots and only ticks the displayed clock while the timing status is RUNNING", () => {
    vi.useFakeTimers();
    try {
      const view = renderHook(({ rendering }) => useRenderProgress(rendering), { initialProps: { rendering: true } });
      act(() => {
        view.result.current.receiveProgress({
          phase: "RENDERING",
          percent: 10,
          outTimeMs: 0,
          expectedDurationMs: 0,
          attemptElapsedMs: 1000,
          cumulativeElapsedMs: 5000,
          timingStatus: "RUNNING",
        } as never);
      });
      const initial = view.result.current.displayedAttemptElapsedMs!;
      expect(initial).toBeGreaterThanOrEqual(1000);
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(view.result.current.displayedAttemptElapsedMs!).toBeGreaterThan(initial);
      act(() => {
        view.result.current.receiveProgress({
          phase: "RENDERING",
          percent: 20,
          outTimeMs: 0,
          expectedDurationMs: 0,
          attemptElapsedMs: 4000,
          timingStatus: "FAILED",
        } as never);
      });
      expect(view.result.current.displayedAttemptElapsedMs).toBe(4000);
      expect(view.result.current.displayedCumulativeElapsedMs).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("seeds RUNNING progress from an adopted background job", () => {
    const view = renderHook(() => useRenderProgress(true));
    act(() => {
      view.result.current.adoptRunningJob({ id: "j", percent: 42, attemptElapsedMs: 2000 } as never);
    });
    expect(view.result.current.progress).toMatchObject({ phase: "RENDERING", percent: 42, timingStatus: "RUNNING" });
    act(() => {
      view.result.current.adoptRunningJob({ id: "j" } as never);
    });
    expect(view.result.current.progress).toMatchObject({ percent: 0, timingStatus: undefined });
  });
});

describe("useRenderEstimate", () => {
  const baseInputs = {
    isMain: true,
    highSpeedMode: false,
    lowMemorySegmented: true,
    maximumRenderRamGiB: 8,
    maximumRenderTempGiB: 100,
    tempLocations: [],
    tempLocationSelection: "AUTO",
    output: { token: "t", displayPath: "C:/o.mp4", automatic: true },
    prependIntro: false,
    renderItems: [{ assetId: "a", inMs: 0, outMs: 10, mediaInsertionId: undefined }],
    resolution: "1080P",
    resourceProfile: "LOW_DISK",
    totalEstimatedDurationMs: 1000,
    transitionSeconds: 0.3,
    videoCodec: "H264_QSV",
    renderTempRefreshKey: 0,
  } as unknown as RenderEstimateInputs;

  it("drops a late response for superseded inputs and reports only the latest estimate", async () => {
    const resolvers: Array<(value: unknown) => void> = [];
    install({ estimateConcatRender: vi.fn(() => new Promise((resolve) => resolvers.push(resolve))) });
    const view = renderHook(({ inputs }) => useRenderEstimate(inputs, vi.fn()), {
      initialProps: { inputs: baseInputs },
    });
    expect(view.result.current.estimateBusy).toBe(true);
    view.rerender({ inputs: { ...baseInputs, resolution: "480P" } });
    expect(resolvers).toHaveLength(2);
    await act(async () => {
      resolvers[1]!({ canRender: true, outputPath: "latest" });
    });
    await act(async () => {
      resolvers[0]!({ canRender: true, outputPath: "stale" });
    });
    expect(view.result.current.renderEstimate).toMatchObject({ outputPath: "latest" });
    expect(view.result.current.estimateBusy).toBe(false);
  });

  it("exposes the warning when the estimate cannot render, forwards hardware capabilities and clears on errors", async () => {
    const onHardware = vi.fn();
    const estimateConcatRender = vi
      .fn()
      .mockResolvedValueOnce({ canRender: false, warning: "空間不足", hardwareCapabilities: { nvenc: true } })
      .mockRejectedValueOnce(new Error("磁碟錯誤"));
    install({ estimateConcatRender });
    const view = renderHook(({ inputs }) => useRenderEstimate(inputs, onHardware), {
      initialProps: { inputs: baseInputs },
    });
    await waitFor(() => expect(view.result.current.estimateError).toBe("空間不足"));
    expect(onHardware).toHaveBeenCalledWith({ nvenc: true });
    view.rerender({ inputs: { ...baseInputs, resolution: "480P" } });
    await waitFor(() => expect(view.result.current.estimateError).toBe("磁碟錯誤"));
    expect(view.result.current.renderEstimate).toBeUndefined();
  });

  it("resets when there is no output or no positive duration", async () => {
    install({ estimateConcatRender: vi.fn(async () => ({ canRender: true })) });
    const view = renderHook(({ inputs }) => useRenderEstimate(inputs, vi.fn()), {
      initialProps: { inputs: baseInputs },
    });
    await waitFor(() => expect(view.result.current.renderEstimate).toBeDefined());
    view.rerender({ inputs: { ...baseInputs, totalEstimatedDurationMs: undefined } });
    expect(view.result.current.renderEstimate).toBeUndefined();
    expect(view.result.current.estimateBusy).toBe(false);
  });
});
