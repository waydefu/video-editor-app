import { useRef } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type {
  ConcatRenderEstimate,
  ConcatRenderProgress,
  ConcatRenderRequest,
  ConcatRenderResult,
  OutputSelection,
  RenderResumeOffer,
} from "../../../shared/domain";
import {
  buildEstimateRequest,
  cancelledWithProgressMessage,
  renderFailureMessage,
  replaceResumePrompt,
  resourceWarningPrompt,
  selectedModeEstimate,
} from "./render-plan";
import type { RenderRequestSettings } from "./render-plan";
import { userErrorMessage } from "../../user-error";
import { useConfirm } from "../../ui/ConfirmProvider";

/**
 * Starting and cancelling a render. `startRender` is guarded by a synchronous re-entry flag
 * (`startRenderInFlightRef`) because it awaits IPC before `rendering` becomes true, so a double
 * click would otherwise start two renders. After unmount nothing is written and no output is re-prepared.
 */
export function useRenderStart({
  mountedRef,
  output,
  settings,
  currentRenderRequest,
  mainStartCardConfirmed,
  autoUploadEnabled,
  resumeOffer,
  setShowMainStartCard,
  setError,
  setRenderEstimate,
  setEstimateError,
  setRendering,
  setCancelling,
  setResult,
  setProgress,
  setResumeOffer,
  setHistoryRefreshKey,
  setUploadCountdownSeconds,
  setAutoUploadStatus,
  prepareAutomaticOutput,
}: {
  mountedRef: MutableRefObject<boolean>;
  output: OutputSelection | undefined;
  settings: RenderRequestSettings;
  currentRenderRequest: (resourceWarningAcknowledged?: boolean) => ConcatRenderRequest;
  mainStartCardConfirmed: boolean;
  autoUploadEnabled: boolean;
  resumeOffer?: RenderResumeOffer;
  setShowMainStartCard: Dispatch<SetStateAction<boolean>>;
  setError: Dispatch<SetStateAction<string | undefined>>;
  setRenderEstimate: Dispatch<SetStateAction<ConcatRenderEstimate | undefined>>;
  setEstimateError: Dispatch<SetStateAction<string | undefined>>;
  setRendering: Dispatch<SetStateAction<boolean>>;
  setCancelling: Dispatch<SetStateAction<boolean>>;
  setResult: Dispatch<SetStateAction<ConcatRenderResult | undefined>>;
  setProgress: Dispatch<SetStateAction<ConcatRenderProgress | undefined>>;
  setResumeOffer: Dispatch<SetStateAction<RenderResumeOffer | undefined>>;
  setHistoryRefreshKey: Dispatch<SetStateAction<number>>;
  setUploadCountdownSeconds: Dispatch<SetStateAction<number | undefined>>;
  setAutoUploadStatus: Dispatch<SetStateAction<"DISABLED" | "ARMED" | "COUNTING" | "CANCELLED" | "OPENED">>;
  prepareAutomaticOutput: (preserveExistingError?: boolean) => Promise<void>;
}) {
  const confirm = useConfirm();
  const {
    isMain,
    isYoutubeEligible,
    prependIntro,
    transitionSeconds,
    totalEstimatedDurationMs,
    resolution,
    videoCodec,
    lowMemorySegmented,
    highSpeedMode,
    resourceProfile,
    maximumRenderRamGiB,
    maximumRenderTempGiB,
    tempLocations,
    tempLocationSelection,
    renderItems,
  } = settings;
  // Synchronous re-entry guard: startRender awaits IPC before setRendering(true) takes effect.
  const startRenderInFlightRef = useRef(false);

  const startRender = async () => {
    if (startRenderInFlightRef.current) return;
    startRenderInFlightRef.current = true;
    try {
      await startRenderUnguarded();
    } finally {
      startRenderInFlightRef.current = false;
    }
  };

  const startRenderUnguarded = async () => {
    if (!output) return;
    if (isMain && prependIntro && !mainStartCardConfirmed) {
      setError("請先確認 3–7 秒的正片開始提示頁設定，才會開始串連輸出。");
      setShowMainStartCard(true);
      return;
    }
    if (resumeOffer && resumeOffer.completedSegmentCount > 0) {
      const proceed = await confirm({
        title: "還有未完成的輸出",
        message: replaceResumePrompt(resumeOffer),
        confirmLabel: "開始輸出",
        cancelLabel: "先返回",
      });
      if (!proceed || !mountedRef.current) return;
    }
    if (window.sourceApp.setTimelineTransitionSeconds) {
      try {
        await window.sourceApp.setTimelineTransitionSeconds(transitionSeconds);
      } catch (reason) {
        if (!mountedRef.current) return;
        setError(userErrorMessage(reason));
        return;
      }
    }
    // The modal may have closed while the pre-flight IPC was pending; never start a render nobody can see.
    if (!mountedRef.current) return;
    let resourceWarningAcknowledged = false;
    if (window.sourceApp.estimateConcatRender && totalEstimatedDurationMs !== undefined) {
      try {
        const latestEstimate = await window.sourceApp.estimateConcatRender(
          buildEstimateRequest({
            outputToken: output.token,
            expectedDurationMs: totalEstimatedDurationMs,
            resolution,
            videoCodec,
            lowMemorySegmented,
            highSpeedMode,
            resourceProfile,
            maximumRenderRamGiB,
            maximumRenderTempGiB,
            tempLocations,
            tempLocationSelection,
            renderItems,
            transitionSeconds,
            generatesStartCard: isMain && prependIntro,
          }),
        );
        if (!mountedRef.current) return;
        setRenderEstimate(latestEstimate);
        setEstimateError(latestEstimate.canRender ? undefined : latestEstimate.warning);
        if (!latestEstimate.canRender) {
          setError(latestEstimate.warning ?? "磁碟空間不足，本次不會開始轉檔。");
          return;
        }
        const selectedMode = selectedModeEstimate(latestEstimate, resourceProfile);
        if (selectedMode.warnings.length) {
          resourceWarningAcknowledged = await confirm({
            title: "轉檔前提醒",
            message: resourceWarningPrompt(selectedMode.warnings),
            confirmLabel: "繼續轉檔",
            cancelLabel: "先返回",
          });
          if (!resourceWarningAcknowledged || !mountedRef.current) return;
        }
      } catch (reason) {
        if (!mountedRef.current) return;
        const message = userErrorMessage(reason);
        setEstimateError(message);
        setError(message);
        return;
      }
    }
    setRendering(true);
    setCancelling(false);
    setResult(undefined);
    setError(undefined);
    setProgress({
      phase: "PREPARING",
      percent: 0,
      outTimeMs: 0,
      expectedDurationMs: 0,
    });
    try {
      const completed = await window.sourceApp.startConcatRender(currentRenderRequest(resourceWarningAcknowledged));
      if (!mountedRef.current) return;
      setResult(completed);
      // A cancel during the final join still returns a playable file while the finished segments are kept.
      setResumeOffer(
        completed.cancelled ? await window.sourceApp.getConcatRenderResumeOffer?.().catch(() => undefined) : undefined,
      );
      if (!mountedRef.current) return;
      setHistoryRefreshKey((value) => value + 1);
      if (isYoutubeEligible && autoUploadEnabled && !completed.cancelled && !completed.historyWarning) {
        setUploadCountdownSeconds(60);
        setAutoUploadStatus("COUNTING");
      } else {
        setUploadCountdownSeconds(undefined);
        setAutoUploadStatus("DISABLED");
      }
      setProgress((current) => ({
        ...current,
        phase: "FINALIZING",
        percent: 100,
        outTimeMs: completed.expectedDurationMs,
        expectedDurationMs: completed.expectedDurationMs,
      }));
    } catch (reason) {
      const failure = renderFailureMessage(reason);
      if (!mountedRef.current) return;
      setError(failure.message);
      if (window.sourceApp.getConcatRenderResumeOffer) {
        try {
          const offer = await window.sourceApp.getConcatRenderResumeOffer();
          setResumeOffer(offer);
          if (failure.cancelled && offer?.completedSegmentCount) setError(cancelledWithProgressMessage(offer));
        } catch {
          // A failed resume lookup must not mask the render error or skip the cleanup below.
        }
      }
      await prepareAutomaticOutput(true);
    } finally {
      if (mountedRef.current) {
        setRendering(false);
        setCancelling(false);
      }
    }
  };

  const cancelRender = async () => {
    setCancelling(true);
    try {
      await window.sourceApp.cancelConcatRender();
    } catch (reason) {
      setError(userErrorMessage(reason));
      setCancelling(false);
    }
  };

  return { startRender, cancelRender };
}
