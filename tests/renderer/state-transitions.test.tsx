// @vitest-environment jsdom
// Executable form of docs/quality/state-transitions.md: late responses, cancellation,
// "no writes after unmount" and illegal transitions for the render modal and the subtitle workbench.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useBackgroundRenderAdoption } from "../../src/renderer/components/concat-render/use-background-render-adoption";
import { useMountedRef } from "../../src/renderer/components/concat-render/use-mounted-ref";
import { useRenderProgress } from "../../src/renderer/components/concat-render/use-render-progress";
import { useRenderStart } from "../../src/renderer/components/concat-render/use-render-start";
import { StandaloneSubtitleReview } from "../../src/renderer/components/StandaloneSubtitleReview";
import { useCuePersistence } from "../../src/renderer/components/subtitle-studio/useCuePersistence";
import type { BackgroundJobSnapshot, StandaloneSubtitleWorkspace, SubtitleCue } from "../../src/shared/domain";

vi.mock("../../src/renderer/ui/ConfirmProvider", () => ({ useConfirm: () => vi.fn(async () => true) }));

function install(api: Record<string, unknown>) {
  Object.defineProperty(window, "sourceApp", { configurable: true, value: api });
}

function deferred<T = unknown>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

let consoleError: { mock: { calls: unknown[][] } };
beforeEach(() => {
  consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  // No React act()/unmounted-update warnings may be emitted by any transition above.
  const warnings = consoleError.mock.calls
    .map((call) => String(call[0]))
    .filter((text) => /act\(|unmounted/.test(text));
  vi.restoreAllMocks();
  expect(warnings).toEqual([]);
});

describe("useRenderStart transitions", () => {
  function mountStart(settingsOverride: Record<string, unknown> = {}) {
    const setters = {
      setShowMainStartCard: vi.fn(),
      setError: vi.fn(),
      setRenderEstimate: vi.fn(),
      setEstimateError: vi.fn(),
      setRendering: vi.fn(),
      setCancelling: vi.fn(),
      setResult: vi.fn(),
      setProgress: vi.fn(),
      setResumeOffer: vi.fn(),
      setHistoryRefreshKey: vi.fn(),
      setUploadCountdownSeconds: vi.fn(),
      setAutoUploadStatus: vi.fn(),
      prepareAutomaticOutput: vi.fn(async () => undefined),
    };
    const settings = {
      isMain: false,
      isYoutubeEligible: false,
      prependIntro: false,
      transitionSeconds: 0.3,
      totalEstimatedDurationMs: undefined,
      resolution: "1080P",
      videoCodec: "H264_QSV",
      lowMemorySegmented: true,
      highSpeedMode: false,
      resourceProfile: "LOW_DISK",
      maximumRenderRamGiB: 8,
      maximumRenderTempGiB: 100,
      tempLocations: [],
      tempLocationSelection: "AUTO",
      renderItems: [],
      ...settingsOverride,
    };
    const view = renderHook(() => {
      const mountedRef = useMountedRef();
      return useRenderStart({
        mountedRef,
        output: { token: "out", displayPath: "C:/o.mp4", automatic: true },
        settings: settings as never,
        currentRenderRequest: () => ({ outputToken: "out" }) as never,
        mainStartCardConfirmed: true,
        autoUploadEnabled: false,
        ...setters,
      });
    });
    return { view, setters };
  }
  const completed = { expectedDurationMs: 1000, cancelled: false } as never;

  it("ignores a second startRender while the first is still in flight (illegal re-entry)", async () => {
    const run = deferred();
    const startConcatRender = vi.fn(() => run.promise);
    install({ startConcatRender, cancelConcatRender: vi.fn() });
    const { view, setters } = mountStart();
    let first: Promise<void> | undefined;
    act(() => {
      first = view.result.current.startRender();
    });
    await act(async () => {
      await view.result.current.startRender();
    });
    expect(startConcatRender).toHaveBeenCalledTimes(1);
    await act(async () => {
      run.resolve(completed);
      await first;
    });
    expect(setters.setRendering).toHaveBeenLastCalledWith(false);
    // Terminal state reached: a new start is accepted again.
    startConcatRender.mockResolvedValueOnce(completed as never);
    await act(async () => {
      await view.result.current.startRender();
    });
    expect(startConcatRender).toHaveBeenCalledTimes(2);
  });

  it("cancel during an in-flight render: cancelling is raised, then the cancelled rejection ends in a clean terminal state", async () => {
    const run = deferred();
    const cancelConcatRender = vi.fn(async () => undefined);
    const getConcatRenderResumeOffer = vi.fn(async () => undefined);
    install({
      startConcatRender: vi.fn(() => run.promise),
      cancelConcatRender,
      getConcatRenderResumeOffer,
    });
    const { view, setters } = mountStart();
    let started: Promise<void> | undefined;
    act(() => {
      started = view.result.current.startRender();
    });
    await act(async () => {
      await view.result.current.cancelRender();
    });
    expect(cancelConcatRender).toHaveBeenCalledOnce();
    expect(setters.setCancelling).toHaveBeenLastCalledWith(true);
    await act(async () => {
      run.reject(new Error("轉檔已取消"));
      await started;
    });
    expect(setters.setError).toHaveBeenLastCalledWith("已取消輸出；未留下不完整的輸出檔。");
    // Nothing was finished yet, so there is nothing to resume.
    expect(setters.setResumeOffer).toHaveBeenLastCalledWith(undefined);
    expect(setters.setRendering).toHaveBeenLastCalledWith(false);
    expect(setters.setCancelling).toHaveBeenLastCalledWith(false);
    expect(setters.setResult).not.toHaveBeenCalledWith(expect.objectContaining({ expectedDurationMs: 1000 }));
  });

  it("cancelling after finished segments offers to continue and says how to free the disk", async () => {
    const offer = { checkpointId: "cp", completedSegmentCount: 4, totalSegmentCount: 9 };
    install({
      startConcatRender: vi.fn(async () => Promise.reject(new Error("轉檔已取消"))),
      getConcatRenderResumeOffer: vi.fn(async () => offer),
    });
    const { view, setters } = mountStart();
    await act(async () => view.result.current.startRender());
    expect(setters.setResumeOffer).toHaveBeenLastCalledWith(offer);
    expect(setters.setError).toHaveBeenLastCalledWith(expect.stringContaining("保留 4 個完成片段"));
  });

  it("a failed cancel request surfaces the error and drops the cancelling flag", async () => {
    install({ cancelConcatRender: vi.fn(async () => Promise.reject(new Error("無法取消"))) });
    const { view, setters } = mountStart();
    await act(async () => {
      await view.result.current.cancelRender();
    });
    expect(setters.setError).toHaveBeenCalledWith("無法取消");
    expect(setters.setCancelling).toHaveBeenLastCalledWith(false);
  });

  it("writes nothing after unmount when the render finishes late", async () => {
    const run = deferred();
    install({ startConcatRender: vi.fn(() => run.promise) });
    const { view, setters } = mountStart();
    let started: Promise<void> | undefined;
    act(() => {
      started = view.result.current.startRender();
    });
    const callsBefore = {
      result: setters.setResult.mock.calls.length,
      history: setters.setHistoryRefreshKey.mock.calls.length,
      rendering: setters.setRendering.mock.calls.length,
    };
    view.unmount();
    await act(async () => {
      run.resolve(completed);
      await started;
    });
    expect(setters.setResult).toHaveBeenCalledTimes(callsBefore.result);
    expect(setters.setHistoryRefreshKey).toHaveBeenCalledTimes(callsBefore.history);
    expect(setters.setRendering).toHaveBeenCalledTimes(callsBefore.rendering);
  });

  it("writes nothing after unmount when the render fails late (no re-prepare of the output, no resume lookup)", async () => {
    const run = deferred();
    const getConcatRenderResumeOffer = vi.fn(async () => undefined);
    install({ startConcatRender: vi.fn(() => run.promise), getConcatRenderResumeOffer });
    const { view, setters } = mountStart();
    let started: Promise<void> | undefined;
    act(() => {
      started = view.result.current.startRender();
    });
    const errorCalls = setters.setError.mock.calls.length;
    view.unmount();
    await act(async () => {
      run.reject(new Error("ffmpeg 失敗"));
      await started;
    });
    expect(setters.setError).toHaveBeenCalledTimes(errorCalls);
    expect(getConcatRenderResumeOffer).not.toHaveBeenCalled();
    expect(setters.prepareAutomaticOutput).not.toHaveBeenCalled();
  });

  it("does not start a render when the modal is unmounted while the pre-flight estimate is pending", async () => {
    const estimate = deferred();
    const estimateConcatRender = vi.fn(() => estimate.promise);
    const startConcatRender = vi.fn(async () => completed);
    install({
      setTimelineTransitionSeconds: vi.fn(async () => undefined),
      estimateConcatRender,
      startConcatRender,
    });
    const { view, setters } = mountStart({ totalEstimatedDurationMs: 1000 });
    let started: Promise<void> | undefined;
    act(() => {
      started = view.result.current.startRender();
    });
    await waitFor(() => expect(estimateConcatRender).toHaveBeenCalled());
    view.unmount();
    await act(async () => {
      estimate.resolve({ canRender: true, modeEstimates: { lowDisk: { warnings: [] } } });
      await started;
    });
    expect(startConcatRender).not.toHaveBeenCalled();
    expect(setters.setRendering).not.toHaveBeenCalled();
  });

  it("does not start a render when the modal is unmounted while the transition-seconds write is pending", async () => {
    const write = deferred();
    const startConcatRender = vi.fn(async () => completed);
    install({ setTimelineTransitionSeconds: vi.fn(() => write.promise), startConcatRender });
    const { view } = mountStart();
    let started: Promise<void> | undefined;
    act(() => {
      started = view.result.current.startRender();
    });
    view.unmount();
    await act(async () => {
      write.resolve(undefined);
      await started;
    });
    expect(startConcatRender).not.toHaveBeenCalled();
  });
});

describe("useRenderProgress transitions", () => {
  it("keeps showing the last snapshot and stops the elapsed clock once a terminal timing status arrives", () => {
    vi.useFakeTimers();
    try {
      const view = renderHook(() => useRenderProgress(true));
      act(() =>
        view.result.current.receiveProgress({
          phase: "RENDERING",
          percent: 50,
          outTimeMs: 0,
          expectedDurationMs: 0,
          attemptElapsedMs: 1000,
          timingStatus: "RUNNING",
        }),
      );
      act(() =>
        view.result.current.receiveProgress({
          phase: "FINALIZING",
          percent: 100,
          outTimeMs: 0,
          expectedDurationMs: 0,
          attemptElapsedMs: 2000,
          timingStatus: "COMPLETED",
        }),
      );
      act(() => void vi.advanceTimersByTime(5000));
      expect(view.result.current.displayedAttemptElapsedMs).toBe(2000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears its interval on unmount (no tick after unmount)", () => {
    vi.useFakeTimers();
    try {
      const view = renderHook(() => useRenderProgress(true));
      act(() =>
        view.result.current.receiveProgress({
          phase: "RENDERING",
          percent: 1,
          outTimeMs: 0,
          expectedDurationMs: 0,
          attemptElapsedMs: 0,
          timingStatus: "RUNNING",
        }),
      );
      expect(vi.getTimerCount()).toBe(1);
      view.unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("useBackgroundRenderAdoption transitions", () => {
  const job = (over: Partial<BackgroundJobSnapshot>): BackgroundJobSnapshot =>
    ({ id: "job-1", kind: "CONCAT_RENDER", status: "RUNNING", ...over }) as BackgroundJobSnapshot;

  function mountAdoption(api: Record<string, unknown>) {
    install(api);
    const fns = {
      setRendering: vi.fn(),
      setError: vi.fn(),
      setBackgroundNotice: vi.fn(),
      setHistoryRefreshKey: vi.fn(),
      adoptRunningJob: vi.fn(),
    };
    const view = renderHook(() => {
      const mountedRef = useMountedRef();
      return useBackgroundRenderAdoption({ mountedRef, ...fns });
    });
    return { view, fns };
  }

  it("ignores a late job list that resolves after unmount", async () => {
    const jobs = deferred<BackgroundJobSnapshot[]>();
    const { view, fns } = mountAdoption({ getBackgroundJobs: () => jobs.promise });
    view.unmount();
    await act(async () => {
      jobs.resolve([job({})]);
      await jobs.promise;
    });
    expect(fns.setRendering).not.toHaveBeenCalled();
    expect(fns.adoptRunningJob).not.toHaveBeenCalled();
  });

  it("follows RUNNING -> COMPLETED once, ignores other jobs, RUNNING repeats and updates after the terminal state", async () => {
    let emit: (jobs: BackgroundJobSnapshot[]) => void = () => undefined;
    const { view, fns } = mountAdoption({
      getBackgroundJobs: async () => [job({})],
      onBackgroundJobs: (callback: typeof emit) => {
        emit = callback;
        return () => undefined;
      },
    });
    await waitFor(() => expect(view.result.current.monitoring).toBe(true));
    expect(fns.adoptRunningJob).toHaveBeenCalledOnce();
    act(() => emit([job({ percent: 30 }), job({ id: "other", status: "FAILED" })]));
    expect(fns.setRendering).toHaveBeenCalledTimes(1); // still RUNNING: no transition, other job ignored
    act(() => emit([job({ status: "COMPLETED" })]));
    expect(view.result.current.monitoring).toBe(false);
    expect(fns.setBackgroundNotice).toHaveBeenCalledWith("背景轉檔完成，成品已加入下方的輸出檔案庫。");
    expect(fns.setHistoryRefreshKey).toHaveBeenCalledOnce();
    // Terminal: a replayed or contradicting update must not fire a second transition.
    act(() => emit([job({ status: "FAILED", error: "late" })]));
    expect(fns.setError).not.toHaveBeenCalled();
    expect(fns.setHistoryRefreshKey).toHaveBeenCalledOnce();
  });

  it("does not react to background job updates after unmount", async () => {
    let emit: (jobs: BackgroundJobSnapshot[]) => void = () => undefined;
    const off = vi.fn();
    const { view, fns } = mountAdoption({
      getBackgroundJobs: async () => [job({})],
      onBackgroundJobs: (callback: typeof emit) => {
        emit = callback;
        return off;
      },
    });
    await waitFor(() => expect(view.result.current.monitoring).toBe(true));
    view.unmount();
    expect(off).toHaveBeenCalledOnce();
    const before = fns.setRendering.mock.calls.length;
    act(() => emit([job({ status: "FAILED", error: "x" })]));
    expect(fns.setRendering).toHaveBeenCalledTimes(before);
    expect(fns.setError).not.toHaveBeenCalled();
  });
});

describe("useCuePersistence transitions (subtitle workbench)", () => {
  const cueA: SubtitleCue = { id: "a", startMs: 0, endMs: 1000, text: "A" };
  function mountPersistence(refs: { latest: string; base: string; signature: string }) {
    const ctx = {
      busy: false,
      cues: [cueA],
      draftBaseSignatureRef: { current: refs.base },
      latestSubtitleSignatureRef: { current: refs.latest },
      localDirty: true,
      overlappingIds: new Set<string>(),
      savedSubtitleSignatureRef: { current: undefined as string | undefined },
      setBusy: vi.fn(),
      setCues: vi.fn(),
      setError: vi.fn(),
      setLocalDirty: vi.fn(),
      setNotice: vi.fn(),
      standaloneDraft: { dirty: false, busy: false },
      subtitleSignature: refs.signature,
      onProjectUpdated: vi.fn(),
      project: { subtitleCues: [cueA] },
    };
    const view = renderHook(() => useCuePersistence(ctx as never));
    return { view, ctx };
  }

  it("refuses to write over a newer background snapshot (a stale draft cannot SAVE)", async () => {
    const setSubtitleCues = vi.fn();
    install({ setSubtitleCues });
    const { view, ctx } = mountPersistence({ latest: "v2", base: "v1", signature: "v1" });
    await act(async () => {
      expect(await view.result.current.save()).toBe(false);
    });
    expect(setSubtitleCues).not.toHaveBeenCalled();
    expect(ctx.setBusy).not.toHaveBeenCalled();
    expect(ctx.setError).toHaveBeenCalledWith(expect.stringContaining("已有新版"));
  });

  it("rejects CONFIRMED on an overlapping cue before any write", async () => {
    const setSubtitleCues = vi.fn();
    install({ setSubtitleCues });
    const { view, ctx } = mountPersistence({ latest: "v1", base: "v1", signature: "v1" });
    ctx.overlappingIds.add("a");
    await act(async () => {
      expect(await view.result.current.setStatus("a", "CONFIRMED")).toBe(false);
    });
    expect(setSubtitleCues).not.toHaveBeenCalled();
    expect(ctx.setLocalDirty).not.toHaveBeenCalled();
  });

  it("a failed save keeps the draft dirty and releases busy", async () => {
    install({ setSubtitleCues: vi.fn(async () => Promise.reject(new Error("寫入失敗"))) });
    const { view, ctx } = mountPersistence({ latest: "v1", base: "v1", signature: "v1" });
    await act(async () => {
      expect(await view.result.current.save()).toBe(false);
    });
    expect(ctx.setError).toHaveBeenLastCalledWith("寫入失敗");
    expect(ctx.setLocalDirty).not.toHaveBeenCalledWith(false);
    expect(ctx.setBusy).toHaveBeenLastCalledWith(false);
  });
});

describe("StandaloneSubtitleReview transitions", () => {
  const cue = (id: string, text: string, startMs: number, endMs: number): SubtitleCue => ({ id, startMs, endMs, text });
  const workspace: StandaloneSubtitleWorkspace = {
    id: "ws-1",
    videoPath: "C:\\video.mp4",
    videoFingerprint: "sha256:test",
    videoDurationMs: 10_000,
    draftPath: "C:\\draft.json",
    cues: [cue("one", "第一句", 1_000, 2_500), cue("two", "第二句", 2_500, 4_000)],
    updatedAt: "2026-10-02T00:00:00.000Z",
  };
  function mountReview(api: Record<string, unknown>) {
    install(api);
    const onUpdated = vi.fn();
    const onError = vi.fn();
    const view = render(
      <StandaloneSubtitleReview
        workspace={workspace}
        videoUrl="source-media://x"
        onUpdated={onUpdated}
        onError={onError}
      />,
    );
    return { view, onUpdated, onError };
  }

  it("ignores a late evidence-frame response for a cue that is no longer selected", async () => {
    const frames = new Map<number, ReturnType<typeof deferred<{ url: string }>>>();
    const getSubtitleEvidenceFrame = vi.fn((_id: string, timeMs: number) => {
      const entry = deferred<{ url: string }>();
      frames.set(timeMs, entry);
      return entry.promise;
    });
    mountReview({ getSubtitleEvidenceFrame, saveStandaloneSubtitleWorkspace: vi.fn() });
    await waitFor(() => expect(frames.has(1_000)).toBe(true));
    fireEvent.click(screen.getAllByText("第二句")[0]!);
    await waitFor(() => expect(frames.has(2_500)).toBe(true));
    await act(async () => {
      frames.get(2_500)!.resolve({ url: "data:image/png;base64,NEW" });
    });
    await act(async () => {
      frames.get(1_000)!.resolve({ url: "data:image/png;base64,STALE" });
    });
    const images = Array.from(document.querySelectorAll("img")).map((img) => img.getAttribute("src"));
    expect(images).toContain("data:image/png;base64,NEW");
    expect(images).not.toContain("data:image/png;base64,STALE");
  });

  it("does not report an error when an evidence frame fails after unmount", async () => {
    const frame = deferred<{ url: string }>();
    const { view, onError } = mountReview({
      getSubtitleEvidenceFrame: vi.fn(() => frame.promise),
      saveStandaloneSubtitleWorkspace: vi.fn(),
    });
    view.unmount();
    await act(async () => {
      frame.reject(new Error("late failure"));
      await frame.promise.catch(() => undefined);
    });
    expect(onError).not.toHaveBeenCalled();
  });

  it("serialises writes: a second save while one is in flight is ignored", async () => {
    const write = deferred<StandaloneSubtitleWorkspace>();
    const saveStandaloneSubtitleWorkspace = vi.fn(() => write.promise);
    const { onUpdated } = mountReview({
      getSubtitleEvidenceFrame: vi.fn(async () => ({ url: "data:image/png;base64,x" })),
      saveStandaloneSubtitleWorkspace,
    });
    fireEvent.change(screen.getByRole("textbox", { name: "字幕文字" }), { target: { value: "改過" } });
    fireEvent.click(screen.getByRole("button", { name: "儲存草稿" }));
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    expect(saveStandaloneSubtitleWorkspace).toHaveBeenCalledTimes(1);
    await act(async () => {
      write.resolve({ ...workspace, cues: [{ ...workspace.cues[0]!, text: "改過" }, workspace.cues[1]!] });
    });
    expect(onUpdated).toHaveBeenCalledOnce();
  });
});
