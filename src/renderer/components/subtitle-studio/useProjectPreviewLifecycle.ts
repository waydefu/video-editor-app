import { useEffect } from "react";
import type { useStudioState } from "./useStudioState";
import { userErrorMessage } from "../../user-error";

type FromStudioState = ReturnType<typeof useStudioState>;

/** Loads the Proxy preview for the playing segment and resumes playback across segment hand-offs. */
export function useProjectPreviewLifecycle(
  ctx: Pick<
    FromStudioState,
    | "activeSourcePreview"
    | "continuePlaybackRef"
    | "handoffSegmentIdRef"
    | "setPreview"
    | "setPreviewError"
    | "setPreviewPlaying"
    | "sourceSelection"
    | "useIntroTimelinePreview"
    | "videoRef"
  >,
) {
  const {
    activeSourcePreview,
    continuePlaybackRef,
    handoffSegmentIdRef,
    setPreview,
    setPreviewError,
    setPreviewPlaying,
    sourceSelection,
    useIntroTimelinePreview,
    videoRef,
  } = ctx;
  useEffect(() => {
    if (!sourceSelection) {
      setPreview(undefined);
      if (!useIntroTimelinePreview) setPreviewError(undefined);
      return;
    }
    let active = true;
    let completed = false;
    setPreview(undefined);
    setPreviewError(undefined);
    const task =
      sourceSelection.asset.kind === "VIDEO"
        ? window.sourceApp.ensureClipPreview(
            sourceSelection.asset.id,
            sourceSelection.sourceStartMs,
            sourceSelection.sourceEndMs,
          )
        : window.sourceApp.ensurePreview(sourceSelection.asset.id, "IMAGE_PREVIEW");
    void task
      .then((result) => {
        if (!active) return;
        completed = true;
        setPreview(result);
      })
      .catch((reason: unknown) => {
        if (!active || (reason instanceof Error && reason.name === "AbortError")) return;
        setPreviewError(userErrorMessage(reason));
      });
    return () => {
      active = false;
      if (!completed) {
        if (sourceSelection.asset.kind === "VIDEO")
          void window.sourceApp.cancelClipPreview(
            sourceSelection.asset.id,
            sourceSelection.sourceStartMs,
            sourceSelection.sourceEndMs,
          );
        else void window.sourceApp.cancelPreview(sourceSelection.asset.id, "IMAGE_PREVIEW");
      }
    };
  }, [
    sourceSelection?.segmentId,
    sourceSelection?.asset.id,
    sourceSelection?.asset.kind,
    sourceSelection?.sourceStartMs,
    sourceSelection?.sourceEndMs,
    useIntroTimelinePreview,
  ]);

  useEffect(() => {
    if (
      !activeSourcePreview?.url ||
      sourceSelection?.asset.kind !== "VIDEO" ||
      !continuePlaybackRef.current ||
      useIntroTimelinePreview
    )
      return;
    let cancelled = false;
    let attempts = 0;
    let timer: number | undefined;
    const resume = () => {
      if (cancelled || !continuePlaybackRef.current) return;
      const player = videoRef.current;
      if (!player) {
        if (attempts++ < 40) timer = window.setTimeout(resume, 50);
        return;
      }
      player
        .play()
        .then(() => {
          continuePlaybackRef.current = false;
        })
        .catch(() => {
          if (attempts++ < 40) timer = window.setTimeout(resume, 100);
        });
    };
    timer = window.setTimeout(resume, 0);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [activeSourcePreview?.url, sourceSelection?.segmentId, sourceSelection?.asset.kind, useIntroTimelinePreview]);

  useEffect(() => {
    if (useIntroTimelinePreview || sourceSelection?.asset.kind !== "IMAGE" || !continuePlaybackRef.current) return;
    continuePlaybackRef.current = false;
    handoffSegmentIdRef.current = undefined;
    setPreviewPlaying(true);
  }, [sourceSelection?.segmentId, sourceSelection?.asset.kind, useIntroTimelinePreview]);
}
