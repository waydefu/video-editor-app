// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConcatRenderModal } from "../../src/renderer/components/ConcatRenderModal";
import { ConfirmProvider } from "../../src/renderer/ui/ConfirmProvider";

// Characterization tests for the start / cancel / output-choice / estimate-error / resume-offer
// flows of ConcatRenderModal. They pin behavior so the modal can be modularized safely.

const asset = { id: "a", kind: "VIDEO", fileName: "測試.mp4", sourcePath: "C:/測試.mp4" } as never;
const mainClips = [{ assetId: "a", inMs: 0, outMs: 1000 }] as never;

function okEstimate() {
  const mode = {
    usesSegmentedPipeline: false,
    estimatedOutputBytes: 100 * 1024 ** 2,
    estimatedTemporaryBytes: 100 * 1024 ** 2,
    estimatedPeakRamBytes: 2 * 1024 ** 3,
    estimatedRenderTimeMs: 60_000,
    estimatedFreeAfterBytes: 10 * 1024 ** 3,
    maximumSimultaneousInputs: 4,
    intermediateJobCount: 0,
    warningLevel: "NONE",
    warnings: [] as string[],
    canRender: true,
  };
  return {
    outputPath: "C:/out.mp4",
    driveRoot: "C:/",
    currentFreeBytes: 20 * 1024 ** 3,
    estimatedOutputBytes: 100 * 1024 ** 2,
    estimatedTemporaryBytes: 100 * 1024 ** 2,
    estimatedRenderTimeMs: 60_000,
    estimatedFreeAfterBytes: 10 * 1024 ** 3,
    minimumReserveBytes: 1024 ** 3,
    canRender: true,
    currentAvailableRamBytes: 8 * 1024 ** 3,
    totalRamBytes: 16 * 1024 ** 3,
    modeEstimates: {
      lowMemory: { ...mode, lowMemorySegmented: true },
      normal: { ...mode, lowMemorySegmented: false },
    },
    workload: {
      visualInputCount: 1,
      insertedInputCount: 0,
      photoInputCount: 0,
      videoInputCount: 1,
      sourceDurationMs: 1000,
      weightedSourceFps: 30,
      weightedSourceWidth: 1920,
      weightedSourceHeight: 1080,
      transitionSeconds: 0.3,
    },
  };
}

function makeApi(overrides: Record<string, unknown> = {}) {
  return {
    onConcatProgress: vi.fn(() => () => undefined),
    ensurePreview: vi.fn(async () => ({ url: "preview-media://cache/x" })),
    prepareConcatOutput: vi.fn(async () => ({ token: "t", displayPath: "C:/out.mp4", automatic: true })),
    chooseConcatOutput: vi.fn(async () => ({ token: "t2", displayPath: "D:/picked.mp4", automatic: false })),
    getUserPreferences: vi.fn(async () => ({
      renderDefaults: {
        transitionSeconds: 0.3,
        resolution: "480P",
        videoCodec: "H265",
        includeWatermark: true,
        audioProtection: {},
        mainBgmScopes: { intro: true, main: false },
        youtubeHandoffMode: "CHROME_DRAG_DROP",
        introPreviewIncludeBgm: false,
        mainPreviewIncludeBgm: false,
        prependIntro: true,
        autoUpload: false,
        lowMemorySegmented: true,
        youtubeFullAutoUpload: false,
      },
      subtitleBurnInDefaults: { enabled: false, tracks: [] },
      subtitlePreviewStyle: {
        verticalPositionPercent: 82,
        fontSizePx: 28,
        textColor: "#FFFFFF",
        shadowEnabled: true,
        outlineWidthPx: 2,
      },
    })),
    updateUserPreferences: vi.fn(async () => ({})),
    getBackgroundJobs: vi.fn(async () => []),
    onBackgroundJobs: vi.fn(() => () => undefined),
    estimateConcatRender: vi.fn(async () => okEstimate()),
    startConcatRender: vi.fn(() => new Promise(() => {})),
    cancelConcatRender: vi.fn(async () => undefined),
    ...overrides,
  } as Record<string, ReturnType<typeof vi.fn>>;
}

function install(api: ReturnType<typeof makeApi>) {
  Object.defineProperty(window, "sourceApp", { configurable: true, value: api });
}

function renderMain(extra: Record<string, unknown> = {}) {
  return render(
    <ConfirmProvider>
      <ConcatRenderModal assets={[asset]} mainClips={mainClips} onClose={vi.fn()} {...extra} />
    </ConfirmProvider>,
  );
}

/** Answers the in-app confirm dialog by clicking its explicit verb button. */
async function answerConfirm(label: string) {
  const dialog = await screen.findByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: label }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
}

async function startButtonReady() {
  const button = await screen.findByRole("button", { name: "OK，開始輸出" });
  await waitFor(() => expect(button).not.toBeDisabled());
  return button;
}

const completedResult = {
  jobId: "job-1",
  outputPath: "C:/out.mp4",
  durationMs: 1000,
  expectedDurationMs: 1000,
  plannedDurationMs: 1000,
  cancelled: false,
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ConcatRenderModal estimate errors", () => {
  it("shows the estimate rejection as an alert and keeps start disabled", async () => {
    const api = makeApi({ estimateConcatRender: vi.fn(async () => Promise.reject(new Error("磁碟讀取失敗"))) });
    install(api);
    renderMain();
    expect(await screen.findByText(/⚠ 磁碟讀取失敗/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OK，開始輸出" })).toBeDisabled();
    expect(api.startConcatRender).not.toHaveBeenCalled();
  });

  it("shows the blocking warning when the estimate says canRender is false", async () => {
    const blocked = { ...okEstimate(), canRender: false, warning: "輸出磁碟空間不足" };
    const api = makeApi({ estimateConcatRender: vi.fn(async () => blocked) });
    install(api);
    renderMain();
    expect(await screen.findByText(/⚠ 輸出磁碟空間不足/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OK，開始輸出" })).toBeDisabled();
  });

  it("ignores an estimate response that arrives after unmount", async () => {
    let resolveEstimate: ((value: unknown) => void) | undefined;
    const api = makeApi({
      estimateConcatRender: vi.fn(() => new Promise((resolve) => (resolveEstimate = resolve))),
    });
    install(api);
    const view = renderMain();
    await waitFor(() => expect(api.estimateConcatRender).toHaveBeenCalled());
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    view.unmount();
    await act(async () => {
      resolveEstimate?.(okEstimate());
    });
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("re-checks the estimate right before starting and refuses to start when it cannot render", async () => {
    const api = makeApi();
    install(api);
    renderMain();
    const button = await startButtonReady();
    api.estimateConcatRender!.mockImplementationOnce(async () => ({ ...okEstimate(), canRender: false }));
    fireEvent.click(button);
    expect(await screen.findByText("磁碟空間不足，本次不會開始轉檔。")).toBeInTheDocument();
    expect(api.startConcatRender).not.toHaveBeenCalled();
  });

  it("asks for confirmation when the latest estimate carries warnings and aborts on cancel", async () => {
    const warned = okEstimate();
    warned.modeEstimates.lowMemory.warnings = ["可用記憶體偏低"];
    const api = makeApi();
    install(api);
    renderMain();
    const button = await startButtonReady();
    api.estimateConcatRender!.mockImplementationOnce(async () => warned);
    fireEvent.click(button);
    const dialog = await screen.findByRole("alertdialog", { name: "轉檔前提醒" });
    expect(within(dialog).getByText(/可用記憶體偏低/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "先返回" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(api.startConcatRender).not.toHaveBeenCalled();
  });
});

describe("ConcatRenderModal start / cancel", () => {
  it("sends the current request with the prepared output token and shows the completed result", async () => {
    const api = makeApi({ startConcatRender: vi.fn(async () => completedResult) });
    install(api);
    renderMain();
    fireEvent.click(await startButtonReady());
    expect(await screen.findByText("轉檔完成")).toBeInTheDocument();
    expect(screen.getByText("串連預覽已完成")).toBeInTheDocument();
    expect(api.startConcatRender).toHaveBeenCalledTimes(1);
    const request = (api.startConcatRender!.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(request).toMatchObject({
      outputToken: "t",
      orderedAssetIds: ["a"],
      clipSelections: [{ assetId: "a", inMs: 0, outMs: 1000 }],
      resolution: "480P",
      videoCodec: "H265",
      purpose: "CONCAT",
      prependIntro: false,
      resourceWarningAcknowledged: false,
    });
  });

  it("maps a cancellation rejection to the friendly message, re-prepares the output and re-enables start", async () => {
    const api = makeApi();
    api.startConcatRender!.mockImplementationOnce(() => Promise.reject(new Error("使用者取消")));
    install(api);
    renderMain();
    fireEvent.click(await startButtonReady());
    expect(await screen.findByText("已取消輸出；未留下不完整的輸出檔。")).toBeInTheDocument();
    await waitFor(() => expect(api.prepareConcatOutput).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole("button", { name: "OK，開始輸出" })).not.toBeDisabled());
  });

  it("shows a render failure verbatim and refreshes the resume offer", async () => {
    const getOffer = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValue({
      checkpointId: "cp-1",
      projectId: "p",
      outputPath: "E:/final.mp4",
      mode: "LOW_MEMORY",
      completedSegmentCount: 1,
      totalSegmentCount: 3,
      concatStatus: "FAILED",
      updatedAt: "2026-09-29T00:00:00Z",
    });
    const api = makeApi({ getConcatRenderResumeOffer: getOffer });
    api.startConcatRender!.mockImplementationOnce(() => Promise.reject(new Error("FFmpeg 崩潰")));
    install(api);
    renderMain();
    fireEvent.click(await startButtonReady());
    expect(await screen.findByText(/FFmpeg 崩潰/)).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "從上次進度繼續" })).toBeInTheDocument();
  });

  it("does not write state or re-prepare output when the render settles after unmount", async () => {
    let rejectRender: ((reason: unknown) => void) | undefined;
    const getOffer = vi.fn(async () => undefined);
    const api = makeApi({
      getConcatRenderResumeOffer: getOffer,
      startConcatRender: vi.fn(() => new Promise((_resolve, reject) => (rejectRender = reject))),
    });
    install(api);
    const view = renderMain();
    fireEvent.click(await startButtonReady());
    await waitFor(() => expect(api.startConcatRender).toHaveBeenCalled());
    const prepareCalls = api.prepareConcatOutput!.mock.calls.length;
    const offerCalls = getOffer.mock.calls.length;
    view.unmount();
    await act(async () => {
      rejectRender?.(new Error("late failure"));
    });
    expect(api.prepareConcatOutput).toHaveBeenCalledTimes(prepareCalls);
    expect(getOffer).toHaveBeenCalledTimes(offerCalls);
  });

  it("cancels a running render: shows the cancelling state and calls the IPC once", async () => {
    const api = makeApi();
    install(api);
    renderMain();
    fireEvent.click(await startButtonReady());
    const cancel = await screen.findByRole("button", { name: "取消輸出" });
    fireEvent.click(cancel);
    expect(await screen.findByRole("button", { name: "正在取消…" })).toBeDisabled();
    expect(api.cancelConcatRender).toHaveBeenCalledTimes(1);
  });

  it("reports a failed cancel and lets the user try again", async () => {
    const api = makeApi({ cancelConcatRender: vi.fn(async () => Promise.reject(new Error("無法取消"))) });
    install(api);
    renderMain();
    fireEvent.click(await startButtonReady());
    fireEvent.click(await screen.findByRole("button", { name: "取消輸出" }));
    expect(await screen.findByText("無法取消")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "取消輸出" })).not.toBeDisabled());
  });

  it("blocks start until the main start card is confirmed when an intro is prepended", async () => {
    const api = makeApi();
    install(api);
    renderMain({
      introClips: [{ id: "i1", assetId: "a", fileName: "測試.mp4", inMs: 0, outMs: 2000 }],
    });
    fireEvent.click(await startButtonReady());
    expect(await screen.findByText("請先確認 3–7 秒的正片開始提示頁設定，才會開始串連輸出。")).toBeInTheDocument();
    expect(api.startConcatRender).not.toHaveBeenCalled();
  });

  it("closes the main start card with Esc or X without turning the intro off or saving defaults", async () => {
    const api = makeApi();
    install(api);
    renderMain({
      introClips: [{ id: "i1", assetId: "a", fileName: "測試.mp4", inMs: 0, outMs: 2000 }],
    });
    fireEvent.click(await startButtonReady());
    let card = await screen.findByRole("dialog", { name: "正片開始提示頁設定" });
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "正片開始提示頁設定" })).toBeNull());
    fireEvent.click(await screen.findByRole("button", { name: "設定提示頁" }));
    card = await screen.findByRole("dialog", { name: "正片開始提示頁設定" });
    fireEvent.click(within(card).getByRole("button", { name: "關閉" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "正片開始提示頁設定" })).toBeNull());
    expect(api.updateUserPreferences).not.toHaveBeenCalledWith(
      expect.objectContaining({ renderDefaults: expect.objectContaining({ prependIntro: false }) }),
    );
    expect(screen.getByText(/目前會在正片前加入 1 段片頭/)).toBeInTheDocument();
  });

  it("refuses to enable subtitle burn-in without confirmed subtitles", async () => {
    install(makeApi());
    renderMain({ confirmedSubtitleCount: 0 });
    const toggle = await screen.findByLabelText("將字幕永久嵌入這次 MP4");
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(document.querySelector(".concat-error")).toHaveTextContent(
        "尚無已確認正片字幕；請先到「CC 字幕」確認並保存。",
      ),
    );
    expect(toggle).not.toBeChecked();
  });
});

describe("ConcatRenderModal output choice", () => {
  it("shows the automatic location, then the user-chosen one after picking", async () => {
    const api = makeApi();
    install(api);
    renderMain();
    const picker = await screen.findByRole("button", { name: /目前為自動位置：C:\/out\.mp4/ });
    fireEvent.click(picker);
    expect(await screen.findByRole("button", { name: /目前已另外指定：D:\/picked\.mp4/ })).toBeInTheDocument();
    expect(api.chooseConcatOutput).toHaveBeenCalledWith(
      expect.stringMatching(/^SceneryWalker_preview_\d{8}_\d{4}\.mp4$/),
    );
  });

  it("keeps the current output when the picker is cancelled", async () => {
    const api = makeApi({ chooseConcatOutput: vi.fn(async () => null) });
    install(api);
    renderMain();
    fireEvent.click(await screen.findByRole("button", { name: /目前為自動位置/ }));
    await waitFor(() => expect(api.chooseConcatOutput).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: /目前為自動位置：C:\/out\.mp4/ })).toBeInTheDocument();
  });

  it("shows a picker error", async () => {
    const api = makeApi({ chooseConcatOutput: vi.fn(async () => Promise.reject(new Error("對話框失敗"))) });
    install(api);
    renderMain();
    fireEvent.click(await screen.findByRole("button", { name: /目前為自動位置/ }));
    expect(await screen.findByText("對話框失敗")).toBeInTheDocument();
  });

  it("lets a user's choice win over a late automatic-output response", async () => {
    let resolvePrepare: ((value: unknown) => void) | undefined;
    const api = makeApi({ prepareConcatOutput: vi.fn(() => new Promise((resolve) => (resolvePrepare = resolve))) });
    install(api);
    renderMain();
    fireEvent.click(await screen.findByRole("button", { name: /正在準備自動位置/ }));
    expect(await screen.findByRole("button", { name: /目前已另外指定：D:\/picked\.mp4/ })).toBeInTheDocument();
    await act(async () => {
      resolvePrepare?.({ token: "late", displayPath: "C:/late.mp4", automatic: true });
    });
    expect(screen.getByRole("button", { name: /目前已另外指定：D:\/picked\.mp4/ })).toBeInTheDocument();
  });

  it("shows a prepare error and regenerates the file name on demand", async () => {
    const api = makeApi();
    api.prepareConcatOutput!.mockImplementationOnce(() => Promise.reject(new Error("無法產生檔名")));
    install(api);
    renderMain();
    expect(await screen.findByText("無法產生檔名")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重新產生檔名" }));
    await waitFor(() => expect(api.prepareConcatOutput).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("button", { name: /目前為自動位置：C:\/out\.mp4/ })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("無法產生檔名")).not.toBeInTheDocument());
  });
});

describe("ConcatRenderModal resume offer", () => {
  const offer = {
    checkpointId: "cp-1",
    projectId: "p",
    outputPath: "E:/final.mp4",
    mode: "LOW_MEMORY",
    completedSegmentCount: 5,
    totalSegmentCount: 8,
    concatStatus: "FAILED",
    updatedAt: "2026-09-29T00:00:00Z",
  };

  it("shows segment counts and the failure reason", async () => {
    install(makeApi({ getConcatRenderResumeOffer: vi.fn(async () => offer) }));
    renderMain();
    expect(await screen.findByText("偵測到上一次未完成的轉檔")).toBeInTheDocument();
    expect(screen.getByText(/實體存在 5\/8 個片段/)).toBeInTheDocument();
    expect(screen.getByText(/上次在分段或最終串連時失敗/)).toBeInTheDocument();
  });

  it("discards the old progress after confirmation and hides the offer", async () => {
    const discard = vi.fn(async () => undefined);
    install(makeApi({ getConcatRenderResumeOffer: vi.fn(async () => offer), discardConcatRenderResume: discard }));
    renderMain();
    fireEvent.click(await screen.findByRole("button", { name: "捨棄舊進度" }));
    await answerConfirm("捨棄進度");
    await waitFor(() => expect(discard).toHaveBeenCalledWith("cp-1"));
    await waitFor(() => expect(screen.queryByText("偵測到上一次未完成的轉檔")).not.toBeInTheDocument());
  });

  it("keeps the offer when the user declines the discard confirmation", async () => {
    const discard = vi.fn(async () => undefined);
    install(makeApi({ getConcatRenderResumeOffer: vi.fn(async () => offer), discardConcatRenderResume: discard }));
    renderMain();
    fireEvent.click(await screen.findByRole("button", { name: "捨棄舊進度" }));
    await answerConfirm("保留");
    expect(discard).not.toHaveBeenCalled();
    expect(screen.getByText("偵測到上一次未完成的轉檔")).toBeInTheDocument();
  });

  it("surfaces a discard failure and keeps the offer", async () => {
    install(
      makeApi({
        getConcatRenderResumeOffer: vi.fn(async () => offer),
        discardConcatRenderResume: vi.fn(async () => Promise.reject(new Error("刪除失敗"))),
      }),
    );
    renderMain();
    fireEvent.click(await screen.findByRole("button", { name: "捨棄舊進度" }));
    await answerConfirm("捨棄進度");
    expect(await screen.findByText("刪除失敗")).toBeInTheDocument();
    expect(screen.getByText("偵測到上一次未完成的轉檔")).toBeInTheDocument();
  });

  it("disables discarding a protected legacy recovery", async () => {
    install(
      makeApi({
        getConcatRenderResumeOffer: vi.fn(async () => ({ ...offer, legacyRecoveryProtected: true })),
        discardConcatRenderResume: vi.fn(),
      }),
    );
    renderMain();
    expect(await screen.findByRole("button", { name: "捨棄舊進度" })).toBeDisabled();
  });

  it("resumes directly when no analysis API exists, showing the result and clearing the offer", async () => {
    const resume = vi.fn(async () => completedResult);
    install(makeApi({ getConcatRenderResumeOffer: vi.fn(async () => offer), resumeConcatRender: resume }));
    renderMain();
    fireEvent.click(await screen.findByRole("button", { name: "從上次進度繼續" }));
    await answerConfirm("繼續轉檔");
    expect(await screen.findByText("轉檔完成")).toBeInTheDocument();
    expect(resume).toHaveBeenCalledWith("cp-1");
    expect(screen.queryByText("偵測到上一次未完成的轉檔")).not.toBeInTheDocument();
  });

  it("does not resume when the user declines the confirmation", async () => {
    const resume = vi.fn(async () => completedResult);
    install(makeApi({ getConcatRenderResumeOffer: vi.fn(async () => offer), resumeConcatRender: resume }));
    renderMain();
    fireEvent.click(await screen.findByRole("button", { name: "從上次進度繼續" }));
    await answerConfirm("先返回");
    expect(resume).not.toHaveBeenCalled();
  });

  it("shows the resume error and refreshes the offer when resuming fails", async () => {
    const getOffer = vi.fn(async () => offer);
    const resume = vi.fn(async () => Promise.reject(new Error("續轉失敗")));
    install(makeApi({ getConcatRenderResumeOffer: getOffer, resumeConcatRender: resume }));
    renderMain();
    fireEvent.click(await screen.findByRole("button", { name: "從上次進度繼續" }));
    await answerConfirm("繼續轉檔");
    expect(await screen.findByText("續轉失敗")).toBeInTheDocument();
    expect(getOffer).toHaveBeenCalledTimes(2);
  });

  it("shows the resume-lookup error when the offer cannot be read", async () => {
    install(makeApi({ getConcatRenderResumeOffer: vi.fn(async () => Promise.reject(new Error("讀取續轉失敗"))) }));
    renderMain();
    expect(await screen.findByText("讀取續轉失敗")).toBeInTheDocument();
  });

  it("does not show a late resume offer after unmount", async () => {
    let resolveOffer: ((value: unknown) => void) | undefined;
    install(makeApi({ getConcatRenderResumeOffer: vi.fn(() => new Promise((resolve) => (resolveOffer = resolve))) }));
    const view = renderMain();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    view.unmount();
    await act(async () => {
      resolveOffer?.(offer);
    });
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
